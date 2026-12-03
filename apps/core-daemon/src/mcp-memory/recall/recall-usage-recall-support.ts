import {
  AlayaError,
  PayloadContinuationRequestSchema,
  SourceSemanticResourceExhausted,
  sameRecallTarget,
  type PayloadContinuationRequest,
  type ProjectPassageRecallOptions,
  type RecallPolicy,
  type RecallTargetRef,
  type SoulContextObjectIdentity,
  type SoulMemorySearchCompactResponse,
  type SoulMemorySearchRequest,
  type SoulMemorySearchResponse,
  type SoulMemorySearchResponseWire,
  type SoulRecallPassageResponse,
  type SourceSemanticResourceLedger,
  type SourceDeliveredSpan,
  type SourceOpenTarget,
  type TaskDeliveryReceipt
} from "@do-soul/alaya-protocol";
import {
  buildMemorySearchRecallPolicy,
  CoreError,
  createRecallVerificationMeter,
  encodeRecallPageResponse,
  measureRecallSurfaceEnvelope,
  measurePassageEnrichmentWithinAllowance,
  projectCompactRecallWithinAllowance,
  projectRecallPassageWithinAllowance,
  recallFramingInterruption,
  recallWireWithoutDirectory,
  resolveRecallPolicyFiltersFromSearchRequest,
  type FinalRecallDeliveryVerification
} from "@do-soul/alaya-core";
import { resolveMcpDegradationReason, selectRecallMcpHonestyDiagnostics } from "./recall-result.js";
import { attachWireIssuedSpans, buildPassageSpanIssuer } from "./recall-task-evidence-binding.js";
import type { RecallUsageHandlerDependencies } from "./recall-usage-handlers.js";

type RecallServiceResult = Awaited<ReturnType<RecallUsageHandlerDependencies["recallService"]["recall"]>>;
type RecallSearchResult = SoulMemorySearchResponse["results"][number];

export type DeliveredObjectIdentity = SoulContextObjectIdentity;

export function dedupeDeliveredObjectIdentities(
  objects: readonly DeliveredObjectIdentity[]
): readonly DeliveredObjectIdentity[] {
  const byKey = new Map<string, DeliveredObjectIdentity>();
  for (const object of objects) {
    const key = object.object_id !== undefined && object.object_id.length > 0
      ? `${object.object_kind}\0id\0${object.object_id}`
      : `${object.object_kind}\0target\0${JSON.stringify(object.target ?? null)}`;
    const existing = byKey.get(key);
    if (existing === undefined || (existing.target === undefined && object.target !== undefined)) {
      byKey.set(key, object);
    }
  }
  return Object.freeze([...byKey.values()]);
}

export function uniqueObjectIds(
  objects: readonly { readonly object_id?: string }[]
): readonly string[] {
  return Object.freeze([...new Set(objects.flatMap((object) =>
    object.object_id === undefined ? [] : [object.object_id]
  ))]);
}

export function sameDeliveredTarget(
  left: RecallTargetRef | undefined,
  right: RecallTargetRef | undefined
): boolean {
  if (left === undefined || right === undefined) return false;
  return sameRecallTarget(left, right);
}

export function buildRecallPolicy(
  request: SoulMemorySearchRequest,
  taskSurfaceId: string,
  policyId: string,
  deliveryPath?: "legacy" | "canonical"
): RecallPolicy {
  const filters = resolveRecallPolicyFiltersFromSearchRequest(request);
  const sourceCap = request.task_evidence?.max_source_bytes;
  const deliveryCap = request.task_evidence?.max_delivery_bytes;
  const effectiveMaxTotalTokens = sourceCap !== undefined && deliveryCap !== undefined
    ? Math.min(sourceCap, deliveryCap)
    : deliveryCap ?? sourceCap;
  return buildMemorySearchRecallPolicy({
    runtimeId: policyId,
    taskSurfaceId,
    maxResults: request.max_results,
    responseView: request.response_view,
    filters,
    ...(effectiveMaxTotalTokens === undefined ? {} : { maxTotalTokens: effectiveMaxTotalTokens }),
    ...(deliveryPath === undefined ? {} : { deliveryPath })
  });
}

/** Binds trusted context.workspaceId to a compact SourceOpenTarget continuation (§29). */
export function buildSourceTargetPayloadContinuation(
  rest: Readonly<{
    readonly schema_version: 1;
    readonly purpose: "payload_expansion";
    readonly span?: SourceDeliveredSpan;
    readonly start_offset?: number;
    readonly end_offset?: number;
    readonly byte_budget?: number;
    readonly dependency?: PayloadContinuationRequest["dependency"];
  }>,
  sourceTarget: SourceOpenTarget,
  workspaceId: string
): PayloadContinuationRequest {
  const { span, ...continuationRest } = rest;
  return PayloadContinuationRequestSchema.parse({
    ...continuationRest,
    target: {
      kind: "source_evidence",
      workspace_id: workspaceId,
      root_kind: sourceTarget.root_kind,
      root_id: sourceTarget.root_id,
      source_version: sourceTarget.source_version,
      content_digest: sourceTarget.content_digest,
      evidence_object_id: sourceTarget.evidence_object_id ?? null,
      ...(span === undefined ? {} : { span })
    }
  });
}

/** Binds trusted context.workspaceId when expanding a compact source_target continuation (§29). */
export function normalizeRecallPayloadContinuation(
  payloadContinuation: SoulMemorySearchRequest["payload_continuation"],
  workspaceId: string
): PayloadContinuationRequest | undefined {
  if (payloadContinuation === undefined) return undefined;
  if ("target" in payloadContinuation) {
    return PayloadContinuationRequestSchema.parse(payloadContinuation);
  }
  if ("delivery_id" in payloadContinuation) {
    throw new AlayaError(
      "VALIDATION",
      "delivery_id payload_continuation must be resolved via RecallDeliveryLabelStore before recall execution"
    );
  }
  const { source_target, ...rest } = payloadContinuation;
  return buildSourceTargetPayloadContinuation(rest, source_target, workspaceId);
}

export function buildRecallResponse(
  deliveryId: string,
  results: readonly RecallSearchResult[],
  recallResult: RecallServiceResult,
  explainabilityPartial: boolean,
  meter: SourceSemanticResourceLedger,
  ownedIndex?: RecallServiceResult["index"]
): SoulMemorySearchResponseWire {
  const honestyDiagnostics = selectRecallMcpHonestyDiagnostics(recallResult.diagnostics);
  return encodeRecallPageResponse({
    delivery_id: deliveryId,
    results,
    active_constraints: recallResult.active_constraints,
    active_constraints_count: recallResult.active_constraints_count,
    ...(recallResult.active_constraints_completeness === undefined ? {} : {
      active_constraints_completeness: recallResult.active_constraints_completeness
    }),
    degradation_reason: resolveMcpDegradationReason(
      {
        degradation_reason: recallResult.degradation_reason,
        diagnostics: honestyDiagnostics
      },
      explainabilityPartial
    ),
    index: recallResult.index,
    ...(recallResult.member_index === undefined ? {} : { member_index: recallResult.member_index })
  }, meter, ownedIndex);
}

type RecallWirePreparation = Readonly<{ baseWire: SoulMemorySearchResponseWire }> | Readonly<{
  deliveryId: string; encodedResults: readonly RecallSearchResult[];
  encodedIndex: RecallServiceResult["index"]; explainabilityPartial: boolean;
}>;

function recallWireForDirectory(input: RecallWirePreparation & { recallResult: RecallServiceResult },
  withDirectory: boolean, meter: SourceSemanticResourceLedger): SoulMemorySearchResponseWire {
  if ("baseWire" in input) {
    return withDirectory ? input.baseWire : recallWireWithoutDirectory(input.baseWire, meter);
  }
  return buildRecallResponse(input.deliveryId, input.encodedResults, {
    ...input.recallResult, index: input.encodedIndex, member_index: withDirectory ? input.recallResult.member_index : undefined
  }, input.explainabilityPartial, meter);
}

function filterPassageEnrichment(
  enrichment: RecallServiceResult["passage_enrichment"],
  includeFragments: boolean,
  includeOpenAt: boolean,
  meter: SourceSemanticResourceLedger
): RecallServiceResult["passage_enrichment"] {
  if (enrichment === undefined || (!includeFragments && !includeOpenAt)) return undefined;
  if (includeFragments && includeOpenAt) return enrichment;
  meter.charge(1, 40, "recall filtered passage enrichment");
  const filtered: Record<string, NonNullable<RecallServiceResult["passage_enrichment"]>[string]> = {};
  let kept = false;
  for (const key in enrichment) {
    if (!Object.hasOwn(enrichment, key)) continue;
    meter.charge(1, 0, "recall passage enrichment filter row");
    const item = enrichment[key]!;
    const openAt = includeOpenAt ? item.open_at : undefined;
    const fragments = includeFragments ? item.extra_fragments : undefined;
    if (openAt === undefined && !fragments?.length) continue;
    meter.charge(0, 64, "recall filtered passage enrichment row");
    filtered[key] = openAt !== undefined ? { open_at: openAt } : { extra_fragments: fragments };
    kept = true;
  }
  if (!kept) meter.bytes += 40;
  return kept ? filtered : undefined;
}

function issuedSpansFit(view: "page" | "passage", fits: boolean): void {
  if (fits) return;
  throw new CoreError("VALIDATION", `Requested issued_spans exceed max_encoded_bytes for the selected recall ${view}; omit include_issued_spans or reduce max_results`);
}

export function prepareFinalPassageResponse(input: RecallWirePreparation & Readonly<{
  readonly recallResult: RecallServiceResult;
  readonly policyOverride: RecallPolicy;
  readonly workspaceId: string;
  readonly includeIssuedSpans: boolean;
  readonly verificationMeter?: SourceSemanticResourceLedger;
  readonly buildReceipt?: (
    payload: SoulRecallPassageResponse,
    companionWire: SoulMemorySearchResponseWire,
    companionProjectionOptions?: ProjectPassageRecallOptions
  ) => FinalRecallDeliveryVerification;
}>): Readonly<{
  readonly wire: SoulMemorySearchResponseWire;
  readonly passage: SoulRecallPassageResponse;
  readonly projectionOptions: ProjectPassageRecallOptions;
  readonly receipt?: TaskDeliveryReceipt;
  readonly includeDirectory: boolean;
  readonly includeContinuity: boolean;
  readonly includeAttribution: boolean;
  readonly enrichment: RecallServiceResult["passage_enrichment"];
}> {
  const { recallResult, policyOverride, workspaceId, includeIssuedSpans, buildReceipt } = input;
  const meter = input.verificationMeter ?? createRecallVerificationMeter(undefined);
  const compileBudget = recallResult.execution_receipt?.compile_input.view?.delivery_budget;
  const maxTotalTokens = compileBudget?.max_total_tokens ?? policyOverride.fine_assessment.budgets.max_total_tokens;
  const maxEncodedBytes = compileBudget?.max_encoded_bytes ?? 1_000_000;
  const results = "baseWire" in input ? input.baseWire.results : input.encodedResults;
  const baseUsedRowBytes = results.reduce((sum, row) => sum + row.budget_state.token_estimate, 0);
  const remainingRowBytes = Math.max(0, maxTotalTokens - baseUsedRowBytes);

  let interrupted: ReturnType<typeof recallFramingInterruption> | undefined;
  const attemptedVariants = new Set<string>();
  const hasContinuity = Object.keys(recallResult.continuity_by_label ?? {}).length > 0;
  const hasAttribution = Object.keys(recallResult.directory_attribution_by_label ?? {}).length > 0;
  let hasOpenAt = false;
  let hasFragments = false;
  for (const key in recallResult.passage_enrichment) {
    const item = recallResult.passage_enrichment[key]!;
    hasOpenAt ||= item.open_at !== undefined;
    hasFragments ||= (item.extra_fragments?.length ?? 0) > 0;
  }

  const measureBase = (opts: Readonly<{
    readonly includeDirectory: boolean;
    readonly includeContinuity: boolean;
    readonly includeAttribution: boolean;
    readonly includeOpenAt: boolean;
    readonly includeFragments: boolean;
  }>): Readonly<{
    readonly wire: SoulMemorySearchResponseWire;
    readonly passage: SoulRecallPassageResponse;
    readonly baseProjectionOptions: ProjectPassageRecallOptions;
    readonly receipt?: TaskDeliveryReceipt;
    readonly enrichment: RecallServiceResult["passage_enrichment"];
  }> | undefined => {
    const withDirectory = opts.includeDirectory && recallResult.member_index !== undefined;
    const variant = [withDirectory, hasContinuity && opts.includeContinuity, withDirectory && hasAttribution && opts.includeAttribution,
      hasOpenAt && opts.includeOpenAt, hasFragments && opts.includeFragments].join(",");
    if (attemptedVariants.has(variant)) return undefined;
    attemptedVariants.add(variant);
    const available = meter.bytes;
    let fits = false;
    try {
      const wire = recallWireForDirectory(input, withDirectory, meter);
      const enrichment = filterPassageEnrichment(recallResult.passage_enrichment, opts.includeFragments, opts.includeOpenAt, meter);
      const baseProjectionOptions: ProjectPassageRecallOptions = {
        ...(opts.includeContinuity && recallResult.continuity_by_label !== undefined
          ? { continuityByLabel: recallResult.continuity_by_label } : {}),
        ...(opts.includeAttribution && recallResult.directory_attribution_by_label !== undefined
          ? { directoryAttributionByLabel: recallResult.directory_attribution_by_label } : {}),
        ...(enrichment === undefined ? {} : { enrichmentByEntryKey: enrichment })
      };
      const passage = projectRecallPassageWithinAllowance(wire, baseProjectionOptions, meter);
      const verification = buildReceipt?.(passage, wire, baseProjectionOptions);
      if (verification !== undefined && verification.status !== "fit") {
        if (verification.status === "interrupted") interrupted = recallFramingInterruption(verification.resource, undefined, verification.cause);
        return undefined;
      }
      const receipt = verification?.receipt;
      const measured = receipt === undefined ? measureRecallSurfaceEnvelope(passage, meter, { passage, maxEncodedBytes }) : undefined;
      if (measured !== undefined && (measured.jsonBytes > maxEncodedBytes || measured.textBytes > maxEncodedBytes)) return undefined;
      if (receipt === undefined && enrichment !== undefined) {
        const enrichRowCharge = measurePassageEnrichmentWithinAllowance(passage, wire, enrichment, meter);
        if (enrichRowCharge > remainingRowBytes) return undefined;
      }
      fits = true;
      return { wire, passage, baseProjectionOptions, ...(receipt === undefined ? {} : { receipt }), enrichment };
    } catch (error) {
      if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
      interrupted = recallFramingInterruption(error.constraints?.memory === undefined ? "work" : "memory", undefined, error);
      return undefined;
    } finally { if (!fits) meter.bytes = available; }
  };

  const ladder: readonly Parameters<typeof measureBase>[0][] = [
    { includeDirectory: true, includeContinuity: true, includeAttribution: true, includeOpenAt: true, includeFragments: true },
    { includeDirectory: true, includeContinuity: true, includeAttribution: true, includeOpenAt: true, includeFragments: false },
    { includeDirectory: true, includeContinuity: true, includeAttribution: true, includeOpenAt: false, includeFragments: false },
    { includeDirectory: true, includeContinuity: false, includeAttribution: false, includeOpenAt: false, includeFragments: false },
    { includeDirectory: false, includeContinuity: false, includeAttribution: false, includeOpenAt: false, includeFragments: false }
  ];
  for (const step of ladder) {
    const measured = measureBase(step);
    if (measured !== undefined) {
      if (!includeIssuedSpans) {
        return {
          wire: measured.wire,
          passage: measured.passage,
          projectionOptions: measured.baseProjectionOptions,
          ...(measured.receipt === undefined ? {} : { receipt: measured.receipt }),
          includeDirectory: step.includeDirectory,
          includeContinuity: step.includeContinuity,
          includeAttribution: step.includeAttribution,
          enrichment: measured.enrichment
        };
      }
      const projectionOptions: ProjectPassageRecallOptions = {
        ...measured.baseProjectionOptions,
        issueFragmentSpans: buildPassageSpanIssuer(workspaceId)
      };
      const { passageWithSpans, receiptWithSpans } = materializeIssuedSpans(() => {
        const passageWithSpans = projectRecallPassageWithinAllowance(measured.wire, projectionOptions, meter, measured.passage);
        const verification = buildReceipt?.(passageWithSpans, measured.wire, projectionOptions);
        if (verification?.status === "interrupted") throw recallFramingInterruption(verification.resource, undefined, verification.cause);
        const measuredWithSpans = verification === undefined ? measureRecallSurfaceEnvelope(passageWithSpans, meter,
          { passage: passageWithSpans, maxEncodedBytes }) : undefined;
        issuedSpansFit("passage", measuredWithSpans === undefined ? verification?.status === "fit"
          : measuredWithSpans.jsonBytes <= maxEncodedBytes && measuredWithSpans.textBytes <= maxEncodedBytes);
        return { passageWithSpans, receiptWithSpans: verification?.receipt };
      });
      return {
        wire: measured.wire,
        passage: passageWithSpans,
        projectionOptions,
        ...(receiptWithSpans === undefined ? {} : { receipt: receiptWithSpans }),
        includeDirectory: step.includeDirectory,
        includeContinuity: step.includeContinuity,
        includeAttribution: step.includeAttribution,
        enrichment: measured.enrichment
      };
    }
  }
  if (interrupted !== undefined) throw interrupted;
  // Never acknowledge, record, or return an oversized or unprojectable base passage.
  throw new CoreError("CONFLICT", "Recall passage output budget cannot carry its required public envelope");
}

export function prepareFinalStandardResponse(input: RecallWirePreparation & Readonly<{
  recallResult: RecallServiceResult;
  isCompact: boolean; workspaceId: string; includeIssuedSpans: boolean; maxEncodedBytes: number;
  verificationMeter?: SourceSemanticResourceLedger;
  buildReceipt?: (payload: SoulMemorySearchResponseWire | SoulMemorySearchCompactResponse, companionWire: SoulMemorySearchResponseWire) => FinalRecallDeliveryVerification;
}>): Readonly<{ wire: SoulMemorySearchResponseWire; envelope: SoulMemorySearchResponseWire | SoulMemorySearchCompactResponse }> {
  const { recallResult, isCompact, workspaceId, includeIssuedSpans, maxEncodedBytes, buildReceipt } = input;
  const meter = input.verificationMeter ?? createRecallVerificationMeter(undefined);
  let interrupted: ReturnType<typeof recallFramingInterruption> | undefined;
  for (const includeDirectory of recallResult.member_index !== undefined ? [true, false] : [true]) {
    let baseWire: SoulMemorySearchResponseWire;
    let baseEnvelope;
    const available = meter.bytes;
    let fits = false;
    try {
      baseWire = recallWireForDirectory(input, includeDirectory, meter);
      const basePayload = isCompact ? projectCompactRecallWithinAllowance(baseWire, meter) : baseWire;
      const verification = buildReceipt?.(basePayload, baseWire);
      if (verification?.status === "interrupted") { interrupted = recallFramingInterruption(verification.resource, undefined, verification.cause); continue; }
      if (verification?.status === "overflow") continue;
      if (verification === undefined && measureRecallSurfaceEnvelope(basePayload, meter).jsonBytes > maxEncodedBytes) continue;
      baseEnvelope = verification === undefined ? basePayload : { ...basePayload, task_delivery_receipt: verification.receipt };
      fits = true;
    } catch (error) {
      if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
      interrupted = recallFramingInterruption(error.constraints?.memory === undefined ? "work" : "memory", undefined, error);
      continue;
    } finally { if (!fits) meter.bytes = available; }
    if (!includeIssuedSpans || isCompact) return { wire: baseWire, envelope: baseEnvelope };
    return materializeIssuedSpans(() => {
      const wire = attachWireIssuedSpans(baseWire, workspaceId, meter);
      const verification = buildReceipt?.(wire, wire);
      if (verification?.status === "interrupted") throw recallFramingInterruption(verification.resource, undefined, verification.cause);
      issuedSpansFit("page", verification === undefined ? measureRecallSurfaceEnvelope(wire, meter).jsonBytes <= maxEncodedBytes
        : verification.status === "fit");
      return { wire, envelope: verification === undefined ? wire : { ...wire, task_delivery_receipt: verification.receipt } };
    });
  }
  if (interrupted !== undefined) throw interrupted;
  throw new CoreError("CONFLICT", "Recall output budget cannot carry its required public envelope");
}

function materializeIssuedSpans<T>(issue: () => T): T {
  try { return issue(); }
  catch (error) {
    if (error instanceof SourceSemanticResourceExhausted) {
      throw recallFramingInterruption(error.constraints?.memory === undefined ? "work" : "memory", undefined, error);
    }
    throw error;
  }
}
