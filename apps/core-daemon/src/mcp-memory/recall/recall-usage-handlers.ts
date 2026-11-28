import {
  assertRecallProductUpdateCompatibility,
  bindCallerTaskEvidence,
  encodeIndexResults, encodeRecallPageResponse, frameEncodedIndex, passageEnrichmentRowCharge,
  verifyFinalRecallDeliveryReceipt,
  type AsyncSideEffectAuditEventLogPort,
  type AsyncSideEffectAuditNotifierPort,
  type EventPublisher,
  type SourceTargetOpenPort
} from "@do-soul/alaya-core";
import {
  AlayaError,
  CONDITIONAL_FIELD_SCHEMA_VERSION,
  SNAPSHOT_PIN_NATIVE_WORK,
  ControlPlaneObjectKind,
  RetentionPolicy,
  SoulReportContextUsageResponseSchema,
  TaskObjectSurfaceSchema,
  UsageReportSchema,
  indexEntryCacheKey,
  projectCompactRecallResponse,
  projectPassageRecallResponse,
  renderPassageRecallText,
  type ContextDeliveryRecord,
  type MemoryEntry,
  type PassageContinuity,
  type PassageDirectoryAttribution,
  type ProjectPassageRecallOptions,
  type RecallCandidate,
  type RecallPolicy,
  type SoulActiveConstraint,
  type SoulMemorySearchCompactResponse,
  type SoulMemorySearchDegradationReason,
  type SoulMemorySearchRequest,
  type SoulMemorySearchResponse,
  type SoulMemorySearchResponseWire,
  type SoulRecallHostContext,
  type SoulRecallPassageResponse,
  type SoulReportContextUsageRequest,
  type TaskDeliveryReceipt,
  type UsageProofRecord,
  type UsageReport
} from "@do-soul/alaya-protocol";
import { throwIfAborted } from "@do-soul/alaya-engine-gateway";
import { requireUsageDeliveryScope } from "../../trust/state.js";
import {
  sourceMetadataForRecallResult,
  resolveMcpDegradationReason,
  selectRecallMcpHonestyDiagnostics,
  type RecallMcpHonestyDiagnostics
} from "./recall-result.js";
import {
  buildRecallPolicy,
  buildSourceTargetPayloadContinuation,
  dedupeDeliveredObjectIdentities,
  uniqueObjectIds
} from "./recall-usage-recall-support.js";
import { runProductionBoundRecall } from "./recall-bound-service.js";
import type { RecallDeliveryLabelStore } from "./recall-delivery-label-store.js";
import { ToolNotFoundError } from "../tool/mcp-tool-error.js";
import {
  emitContextUsageReportedTelemetry,
  emitRecallDeliveredTelemetry
} from "./recall-usage-telemetry.js";
import {
  resolveUsageState,
  resolveUsedObjectIdentities,
  resolveUsedObjectIds,
  validateReportedRecallHits,
  validateUsageStateConsistency
} from "./recall-usage-support.js";

export interface RecallUsageToolCallContext {
  readonly workspaceId: string;
  readonly runId: string | null;
  readonly agentTarget: string;
  readonly sessionId: string;
  readonly surfaceId?: string | null;
  readonly abortSignal?: AbortSignal;
}

export interface RecallUsageHandlerDependencies {
  readonly eventPublisher?: Pick<EventPublisher, "appendManyWithMutation">;
  readonly recallService: {
    recall(params: {
      readonly abortSignal?: AbortSignal;
      readonly defer_delivery?: boolean;
      readonly taskSurface: ReturnType<typeof TaskObjectSurfaceSchema.parse>;
      readonly workspaceId: string;
      readonly strategy: "chat" | "analyze" | "build" | "govern";
      readonly runId?: string | null;
      readonly policyOverride?: Readonly<RecallPolicy>;
      readonly timeFilter?: Readonly<{
        readonly since?: string | null;
        readonly until?: string | null;
        readonly field?: "created_at" | "last_used_at";
      }>;
      readonly hostContext?: Readonly<SoulRecallHostContext>;
      readonly activeConstraintsCap?: number | null;
      readonly pageBudget?: number;
      readonly supports_source_evidence?: boolean;
      readonly supports_product_updates?: boolean;
      readonly response_view?: "full" | "compact" | "passage";
      readonly queryText?: string;
      readonly interpretationClock?: string;
      readonly since?: string;
      readonly until?: string;
      readonly continuation?: import("@do-soul/alaya-protocol").Continuation | null;
      readonly enumeration_policy?: import("@do-soul/alaya-protocol").EnumerationPolicy;
      readonly result_kind_view?: import("@do-soul/alaya-protocol").ResultKindView;
      readonly interpretation_proposal?: import("@do-soul/alaya-protocol").QueryInterpretationProposal;
      readonly payload_continuation?: import("@do-soul/alaya-protocol").PayloadContinuationRequest;
      readonly task_evidence?: import("@do-soul/alaya-protocol").RecallTaskEvidenceContext;
    }): Promise<Readonly<{
      readonly candidates: readonly Readonly<RecallCandidate>[];
      readonly active_constraints: readonly Readonly<SoulActiveConstraint>[];
      readonly active_constraints_count: number | null;
      readonly active_constraints_completeness?: "complete" | "incomplete";
      readonly total_scanned: number;
      readonly coarse_filter_count: number;
      readonly fine_assessment_count: number;
      readonly degradation_reason?: SoulMemorySearchDegradationReason | null;
      readonly diagnostics?: RecallMcpHonestyDiagnostics | null;
      readonly index: import("@do-soul/alaya-protocol").InformationIndex;
      readonly provider_calls?: number | null;
      readonly garden_enqueue?: 0;
      readonly issued_delivery_id?: string;
      readonly member_index?: readonly import("@do-soul/alaya-protocol").RecallMemberIndexLine[];
      readonly passage_enrichment?: NonNullable<Parameters<typeof projectPassageRecallResponse>[1]>["enrichmentByEntryKey"];
      readonly continuity_by_label?: Readonly<Record<string, PassageContinuity>>;
      readonly directory_attribution_by_label?: Readonly<Record<string, PassageDirectoryAttribution>>;
      readonly execution_receipt?: import("@do-soul/alaya-core").ConditionalFieldExecutionReceipt;
      readonly acknowledge_delivery?: (
        index: import("@do-soul/alaya-protocol").InformationIndex,
        previews: ReadonlyMap<string, string>,
        passageEnrichment?: NonNullable<Parameters<typeof projectPassageRecallResponse>[1]>["enrichmentByEntryKey"] | null,
        passageProjection?: Readonly<{
          readonly include_directory: boolean;
          readonly include_continuity: boolean;
          readonly include_attribution: boolean;
          readonly delivery_id?: string;
          readonly degradation_reason?: SoulMemorySearchDegradationReason | null;
        }>
      ) => Promise<void>;
      readonly discard_delivery?: () => Promise<void>;
    }>>;
  };
  readonly trustStateRecorder: {
    recordDelivery(input: Omit<ContextDeliveryRecord, "audit_event_id">,
      condition?: Readonly<{ expected_snapshot_id: string; onSnapshotChecked?: () => void }>): Promise<ContextDeliveryRecord>;
    recordUsage(
      input: Omit<UsageProofRecord, "audit_event_id">,
      options?: Readonly<{
        readonly expectedWorkspaceId?: string;
        readonly expectedAgentTarget?: string;
        readonly expectedRunId?: string | null;
      }>
    ): Promise<UsageProofRecord>;
    findDeliveryById(deliveryId: string): Promise<Readonly<ContextDeliveryRecord> | null>;
  };
  readonly memoryService: {
    findByIdScoped(
      objectId: string,
      workspaceId: string
    ): Promise<Readonly<MemoryEntry> | null>;
    findByIdsScoped?(
      objectIds: readonly string[],
      workspaceId: string
    ): Promise<readonly Readonly<MemoryEntry>[]>;
  };
  readonly evidenceService?: {
    findByIdScoped?(
      objectId: string,
      workspaceId: string
    ): Promise<Readonly<{
      readonly object_id: string;
      readonly object_kind: string;
      readonly workspace_id: string;
      readonly lifecycle_state: string;
      readonly evidence_health_state: string;
    }> | null>;
  };
  readonly fieldSource?: SourceTargetOpenPort;
  readonly asyncSideEffectAudit?: {
    readonly eventLogRepo: AsyncSideEffectAuditEventLogPort;
    readonly runtimeNotifier?: AsyncSideEffectAuditNotifierPort;
  };
}

export type WarnPort = (message: string, meta: Record<string, unknown>) => void;

export interface RecallHandler {
  (
    request: SoulMemorySearchRequest & { readonly response_view: "compact" },
    context: RecallUsageToolCallContext
  ): Promise<SoulMemorySearchCompactResponse>;
  (
    request: SoulMemorySearchRequest & { readonly response_view: "passage" },
    context: RecallUsageToolCallContext
  ): Promise<SoulRecallPassageResponse>;
  (
    request: SoulMemorySearchRequest,
    context: RecallUsageToolCallContext
  ): Promise<SoulMemorySearchResponseWire>;
}

export function createRecallHandler(params: Readonly<{
  readonly deps: RecallUsageHandlerDependencies;
  readonly now: () => string;
  readonly warn: WarnPort;
  readonly generateId: () => string;
  readonly deliveryLabelStore?: RecallDeliveryLabelStore;
}>): RecallHandler {
  return (async function recall(
    request: SoulMemorySearchRequest,
    context: RecallUsageToolCallContext
  ) {
    return await executeRecall(params, request, context);
  }) as RecallHandler;
}

type RecallHandlerParams = Parameters<typeof createRecallHandler>[0];
type RecallServiceResult = Awaited<ReturnType<RecallUsageHandlerDependencies["recallService"]["recall"]>>;
type RecallSearchResult = SoulMemorySearchResponse["results"][number];

async function executeRecall(
  params: RecallHandlerParams,
  request: SoulMemorySearchRequest,
  context: RecallUsageToolCallContext
): Promise<SoulMemorySearchResponseWire | SoulMemorySearchCompactResponse | SoulRecallPassageResponse> {
  const recallStartedAt = Date.now();
  const resolvedRequest = resolveRecallContinuation(
    resolveRecallPayloadContinuation(
      request,
      context.workspaceId,
      params.deliveryLabelStore
    ),
    context.workspaceId,
    params.deliveryLabelStore
  );
  const taskSurface = buildTaskSurface(resolvedRequest, params.generateId);
  const policyOverride = buildRecallPolicy(resolvedRequest, taskSurface.runtime_id, params.generateId());
  const recallResult = await runProductionBoundRecall({
    deps: params.deps,
    request: resolvedRequest,
    context,
    taskSurface,
    policyOverride,
    now: params.now
  });
  try {
    throwIfAborted(context.abortSignal);
    const encoded = encodeRecallHandlerResults(recallResult, policyOverride);
    assertRecallProductUpdateCompatibility(request, encoded.index.product_updates);
    const delivery = buildRecallDelivery(params, context, encoded.results, { ...recallResult, index: encoded.index });
    const compileBudget = recallResult.execution_receipt?.compile_input.view?.delivery_budget;
    const buildReceipt = (
      payload: SoulMemorySearchResponseWire | SoulRecallPassageResponse | SoulMemorySearchCompactResponse,
      companionWire: SoulMemorySearchResponseWire,
      companionProjectionOptions?: ProjectPassageRecallOptions
    ) => verifyFinalRecallDeliveryReceipt({
      payload,
      companionWire,
      ...(companionProjectionOptions === undefined ? {} : { companionProjectionOptions }),
      workspaceId: context.workspaceId,
      snapshotId: encoded.index.snapshot_id,
      taskEvidence: bindCallerTaskEvidence(request.task_evidence!),
      priorReceipt: recallResult.execution_receipt?.task_delivery_receipt,
      verifiedScopeCertificate: recallResult.execution_receipt?.verified_scope_certificate,
      verifiedSession: recallResult.execution_receipt?.verified_session,
      maxEncodedBytes: compileBudget?.max_encoded_bytes ?? 1_000_000,
      maxTotalTokens: compileBudget?.max_total_tokens ?? policyOverride.fine_assessment.budgets.max_total_tokens,
      pageBudget: request.max_results,
      providerCalls: recallResult.provider_calls ?? null
    });
    const preparedPassage = request.response_view === "passage"
      ? prepareFinalPassageResponse({
          deliveryId: delivery.deliveryId, encodedResults: encoded.results, encodedIndex: encoded.index,
          recallResult, explainabilityPartial: encoded.explainabilityPartial, policyOverride,
          ...(request.task_evidence === undefined ? {} : { buildReceipt })
        })
      : undefined;
    const preparedStandard = preparedPassage === undefined
      ? prepareFinalStandardResponse({
          deliveryId: delivery.deliveryId, encodedResults: encoded.results, encodedIndex: encoded.index,
          recallResult, explainabilityPartial: encoded.explainabilityPartial,
          isCompact: request.response_view === "compact",
          maxEncodedBytes: compileBudget?.max_encoded_bytes ?? 1_000_000,
          ...(request.task_evidence === undefined ? {} : { buildReceipt })
        })
      : undefined;
    const response = preparedPassage?.wire ?? preparedStandard!.wire;
    const finalEnvelope = preparedPassage !== undefined
      ? (preparedPassage.receipt === undefined ? preparedPassage.passage : { ...preparedPassage.passage, task_delivery_receipt: preparedPassage.receipt })
      : preparedStandard!.envelope;
    throwIfAborted(context.abortSignal);
    await recallResult.acknowledge_delivery?.(
      encoded.index,
      new Map(encoded.index.entries.flatMap((entry, offset) => {
        const result = encoded.results[offset];
        return result?.payload_available !== true ? [] : [[indexEntryCacheKey(entry), result.content_preview] as const];
      })),
      preparedPassage === undefined ? undefined : (preparedPassage.enrichment ?? null),
      preparedPassage === undefined
        ? undefined
        : {
            include_directory: preparedPassage.includeDirectory,
            include_continuity: preparedPassage.includeContinuity,
            include_attribution: preparedPassage.includeAttribution,
            delivery_id: delivery.deliveryId,
            ...(preparedPassage.wire.degradation_reason === null
              ? {}
              : { degradation_reason: preparedPassage.wire.degradation_reason })
          }
    );
    const replayed = recallResult.issued_delivery_id === undefined ? null
      : await params.deps.trustStateRecorder.findDeliveryById(delivery.deliveryId);
    if (replayed === null) {
      throwIfAborted(context.abortSignal);
      if (recallResult.acknowledge_delivery === undefined) await params.deps.trustStateRecorder.recordDelivery(delivery.record);
      else await params.deps.trustStateRecorder.recordDelivery(delivery.record, {
          expected_snapshot_id: encoded.index.snapshot_id,
          onSnapshotChecked: () => recordDeliveryPinCost(recallResult)
        });
    }
    const recordedContinuation = response.index?.continuation;
    params.deliveryLabelStore?.record({
      workspaceId: context.workspaceId,
      deliveryId: delivery.deliveryId,
      asOf: response.index?.as_of ?? response.results[0]?.time_state ?? params.now(),
      results: response.results,
      ...(response.member_index === undefined ? {} : { memberIndex: response.member_index }),
      ...(recordedContinuation === undefined ? {} : { continuation: recordedContinuation })
    });
    await emitRecallDeliveredTelemetry(params, {
      deliveryId: delivery.deliveryId,
      query: request.query,
      pointerCount: delivery.deliveredObjectIds.length,
      latencyMs: Date.now() - recallStartedAt,
      context
    });
    return finalEnvelope;
  } catch (error) {
    try { await recallResult.discard_delivery?.(); } catch { /* Preserve the original delivery failure. */ }
    throw error;
  }
}

function resolveRecallContinuation(
  request: SoulMemorySearchRequest,
  workspaceId: string,
  deliveryLabelStore?: RecallDeliveryLabelStore
): SoulMemorySearchRequest {
  if (typeof request.continuation !== "string") return request;
  const resolved =
    deliveryLabelStore?.resolveContinuation(workspaceId, request.continuation) ??
    ({ status: "delivery_not_found" } as const);
  if (resolved.status === "delivery_not_found") {
    throw new ToolNotFoundError(`Recall delivery not found or expired: ${request.continuation}`);
  }
  if (resolved.status === "no_continuation") {
    throw new ToolNotFoundError(`Recall delivery has no continuation: ${request.continuation}`);
  }
  return {
    ...request,
    continuation: resolved.continuation
  };
}

function resolveRecallPayloadContinuation(
  request: SoulMemorySearchRequest,
  workspaceId: string,
  deliveryLabelStore?: RecallDeliveryLabelStore
): SoulMemorySearchRequest {
  const cont = request.payload_continuation;
  if (cont === undefined || !("delivery_id" in cont)) return request;
  const resolved =
    deliveryLabelStore?.resolve(workspaceId, cont.delivery_id, cont.label) ??
    ({ status: "delivery_not_found" } as const);
  if (resolved.status === "delivery_not_found") {
    throw new ToolNotFoundError(`Recall delivery not found or expired: ${cont.delivery_id}`);
  }
  if (resolved.status === "label_not_found") {
    throw new ToolNotFoundError(`Recall label not found in delivery ${cont.delivery_id}: ${cont.label}`);
  }
  const { delivery_id: _deliveryId, label: _label, ...rest } = cont;
  return {
    ...request,
    payload_continuation: buildSourceTargetPayloadContinuation(rest, resolved.sourceTarget, workspaceId)
  };
}

function recordDeliveryPinCost(result: RecallServiceResult): void {
  const receipt = result.execution_receipt;
  if (receipt === undefined) return;
  const actual = receipt.actual;
  if (actual === undefined) return;
  Object.assign(receipt, { actual: { ...actual, native_visits: actual.native_visits + SNAPSHOT_PIN_NATIVE_WORK,
    phases: { ...actual.phases, index: { ...actual.phases.index,
      native_visits: actual.phases.index.native_visits + SNAPSHOT_PIN_NATIVE_WORK } } } });
}

function buildTaskSurface(request: SoulMemorySearchRequest, generateId: () => string) {
  return TaskObjectSurfaceSchema.parse({
    runtime_id: generateId(),
    object_kind: ControlPlaneObjectKind.TASK_OBJECT_SURFACE,
    task_surface_ref: null,
    expires_at: null,
    derived_from: null,
    retention_policy: RetentionPolicy.SESSION_ONLY,
    surface_kind: "mcp_memory_tool",
    display_name: request.query,
    context_refs: []
  });
}

function encodeRecallHandlerResults(recallResult: RecallServiceResult, policy: RecallPolicy) {
  const index = recallResult.index;
  if (index === undefined) throw new Error("conditional-field Recall requires an authoritative index");
  const previews = new Map(index.entries.flatMap((entry, offset) => {
    const candidate = recallResult.candidates[offset];
    // Older in-process producers lack availability metadata; retain their text
    // contract. Current producers distinguish unavailable payload explicitly.
    return candidate === undefined || candidate.payload_available === false ? []
      : [[indexEntryCacheKey(entry), candidate.content_preview] as const];
  }));
  const maxTotalTokens = policy.fine_assessment.budgets.max_total_tokens;
  const metadata = sourceMetadataForRecallResult(recallResult);
  const results = encodeIndexResults(index, previews, maxTotalTokens, metadata);
  return {
    index: frameEncodedIndex(index, results),
    results,
    explainabilityPartial: false
  };
}

function buildRecallDelivery(
  params: RecallHandlerParams,
  context: RecallUsageToolCallContext,
  results: readonly RecallSearchResult[],
  recallResult: RecallServiceResult
) {
  const deliveryId = recallResult.issued_delivery_id === undefined
    ? `delivery_${params.generateId()}`
    : `delivery_${recallResult.issued_delivery_id}`;
  const deliveredObjects = dedupeDeliveredObjectIdentities([
    ...results.map((result) => ({
      ...(result.object_id === undefined ? {} : { object_id: result.object_id }),
      object_kind: result.object_kind,
      target: result.target
    })),
    ...recallResult.active_constraints.map((constraint) => ({
      object_id: constraint.object_id,
      object_kind: constraint.object_kind
    }))
  ]);
  const deliveredObjectIds = uniqueObjectIds(deliveredObjects);
  const deliveredMemoryObjectIds = uniqueObjectIds(
    deliveredObjects.filter((object) => object.object_kind === "memory_entry")
  );
  return {
    deliveryId,
    deliveredObjectIds,
    deliveredMemoryObjectIds,
    record: {
      delivery_id: deliveryId,
      agent_target: context.agentTarget,
      workspace_id: context.workspaceId,
      run_id: recallDeliveryRunId(context),
      delivered_object_ids: deliveredObjectIds,
      delivered_objects: deliveredObjects,
      witness_exposures: witnessExposures(recallResult.index),
      delivered_at: params.now()
    }
  };
}

function recallDeliveryRunId(context: RecallUsageToolCallContext): string | null {
  // Local tools generate a fresh invocation ID on every command. Their runless
  // deliveries are bound to the workspace and agent by the opaque delivery ID.
  return context.runId ?? (context.sessionId.startsWith("tools-cli-") ? null : context.sessionId);
}

function buildRecallResponse(
  deliveryId: string,
  results: readonly RecallSearchResult[],
  recallResult: RecallServiceResult,
  explainabilityPartial: boolean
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
  });
}

function filterPassageEnrichment(
  enrichment: RecallServiceResult["passage_enrichment"],
  includeFragments: boolean,
  includeOpenAt: boolean
): RecallServiceResult["passage_enrichment"] {
  if (enrichment === undefined || (!includeFragments && !includeOpenAt)) return undefined;
  const filtered: Record<string, NonNullable<RecallServiceResult["passage_enrichment"]>[string]> = {};
  for (const [key, item] of Object.entries(enrichment)) {
    const next = {
      ...(includeOpenAt && item.open_at !== undefined ? { open_at: item.open_at } : {}),
      ...(includeFragments && item.extra_fragments !== undefined && item.extra_fragments.length > 0
        ? { extra_fragments: item.extra_fragments }
        : {})
    };
    if (next.open_at !== undefined || next.extra_fragments !== undefined) {
      filtered[key] = next;
    }
  }
  return Object.keys(filtered).length === 0 ? undefined : filtered;
}

function prepareFinalPassageResponse(input: Readonly<{
  readonly deliveryId: string;
  readonly encodedResults: readonly RecallSearchResult[];
  readonly encodedIndex: NonNullable<RecallServiceResult["index"]>;
  readonly recallResult: RecallServiceResult;
  readonly explainabilityPartial: boolean;
  readonly policyOverride: RecallPolicy;
  readonly buildReceipt?: (
    payload: SoulRecallPassageResponse,
    companionWire: SoulMemorySearchResponseWire,
    companionProjectionOptions?: ProjectPassageRecallOptions
  ) => TaskDeliveryReceipt;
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
  const { deliveryId, encodedResults, encodedIndex, recallResult, explainabilityPartial, policyOverride, buildReceipt } = input;
  const compileBudget = recallResult.execution_receipt?.compile_input.view?.delivery_budget;
  const maxTotalTokens = compileBudget?.max_total_tokens ?? policyOverride.fine_assessment.budgets.max_total_tokens;
  const maxEncodedBytes = compileBudget?.max_encoded_bytes ?? 1_000_000;
  const baseUsedRowBytes = encodedResults.reduce((sum, row) => sum + row.budget_state.token_estimate, 0);
  const remainingRowBytes = Math.max(0, maxTotalTokens - baseUsedRowBytes);

  const wireWithoutDir = buildRecallResponse(deliveryId, encodedResults, { ...recallResult, index: encodedIndex, member_index: undefined }, explainabilityPartial);
  const wireWithDir = buildRecallResponse(deliveryId, encodedResults, { ...recallResult, index: encodedIndex }, explainabilityPartial);

  const measure = (opts: Readonly<{
    readonly includeDirectory: boolean;
    readonly includeContinuity: boolean;
    readonly includeAttribution: boolean;
    readonly includeOpenAt: boolean;
    readonly includeFragments: boolean;
  }>): Readonly<{
    readonly wire: SoulMemorySearchResponseWire;
    readonly passage: SoulRecallPassageResponse;
    readonly projectionOptions: ProjectPassageRecallOptions;
    readonly receipt?: TaskDeliveryReceipt;
    readonly enrichment: RecallServiceResult["passage_enrichment"];
    readonly jsonBytes: number;
    readonly textBytes: number;
  }> | undefined => {
    try {
      const wire = opts.includeDirectory ? wireWithDir : wireWithoutDir;
      const enrichment = filterPassageEnrichment(recallResult.passage_enrichment, opts.includeFragments, opts.includeOpenAt);
      const projectionOptions: ProjectPassageRecallOptions = {
        ...(opts.includeContinuity && recallResult.continuity_by_label !== undefined
          ? { continuityByLabel: recallResult.continuity_by_label } : {}),
        ...(opts.includeAttribution && recallResult.directory_attribution_by_label !== undefined
          ? { directoryAttributionByLabel: recallResult.directory_attribution_by_label } : {}),
        ...(enrichment === undefined ? {} : { enrichmentByEntryKey: enrichment })
      };
      const passage = projectPassageRecallResponse(wire, projectionOptions);
      const receipt = buildReceipt?.(passage, wire, projectionOptions);
      if (receipt !== undefined && !receipt.within_wire_budget) return undefined;
      const measuredEnvelope = receipt === undefined ? passage : { ...passage, task_delivery_receipt: receipt };
      const jsonBytes = Buffer.byteLength(JSON.stringify(measuredEnvelope), "utf8");
      const textBytes = Buffer.byteLength(renderPassageRecallText(measuredEnvelope), "utf8");
      if (jsonBytes > maxEncodedBytes || textBytes > maxEncodedBytes) return undefined;
      if (enrichment !== undefined) {
        const enrichRowCharge = passageEnrichmentRowCharge({
          enrichment,
          jsonBytes: Buffer.byteLength(JSON.stringify(passage), "utf8"),
          projectBaselineJsonBytes: (addressOnlyEnrichment) => {
            const baselinePassage = projectPassageRecallResponse(wire, {
              ...(opts.includeContinuity && recallResult.continuity_by_label !== undefined
                ? { continuityByLabel: recallResult.continuity_by_label } : {}),
              ...(opts.includeAttribution && recallResult.directory_attribution_by_label !== undefined
                ? { directoryAttributionByLabel: recallResult.directory_attribution_by_label } : {}),
              ...(addressOnlyEnrichment === undefined ? {} : { enrichmentByEntryKey: addressOnlyEnrichment })
            });
            return Buffer.byteLength(JSON.stringify(baselinePassage), "utf8");
          }
        });
        if (enrichRowCharge > remainingRowBytes) return undefined;
      }
      return {
        wire, passage, projectionOptions,
        ...(receipt === undefined ? {} : { receipt }),
        enrichment, jsonBytes, textBytes
      };
    } catch {
      return undefined;
    }
  };

  const ladder: readonly Parameters<typeof measure>[0][] = [
    { includeDirectory: true, includeContinuity: true, includeAttribution: true, includeOpenAt: true, includeFragments: true },
    { includeDirectory: true, includeContinuity: true, includeAttribution: true, includeOpenAt: true, includeFragments: false },
    { includeDirectory: true, includeContinuity: true, includeAttribution: true, includeOpenAt: false, includeFragments: false },
    { includeDirectory: true, includeContinuity: false, includeAttribution: false, includeOpenAt: false, includeFragments: false },
    { includeDirectory: false, includeContinuity: false, includeAttribution: false, includeOpenAt: false, includeFragments: false }
  ];
  for (const step of ladder) {
    const measured = measure(step);
    if (measured !== undefined) {
      return {
        wire: measured.wire,
        passage: measured.passage,
        projectionOptions: measured.projectionOptions,
        ...(measured.receipt === undefined ? {} : { receipt: measured.receipt }),
        includeDirectory: step.includeDirectory,
        includeContinuity: step.includeContinuity,
        includeAttribution: step.includeAttribution,
        enrichment: measured.enrichment
      };
    }
  }
  // Never acknowledge, record, or return an oversized or unprojectable base passage.
  throw new AlayaError("CONFLICT", "Recall passage output budget cannot carry its required public envelope");
}

function prepareFinalStandardResponse(input: Readonly<{
  deliveryId: string; encodedResults: readonly RecallSearchResult[];
  encodedIndex: NonNullable<RecallServiceResult["index"]>; recallResult: RecallServiceResult;
  explainabilityPartial: boolean; isCompact: boolean; maxEncodedBytes: number;
  buildReceipt?: (payload: SoulMemorySearchResponseWire | SoulMemorySearchCompactResponse, companionWire: SoulMemorySearchResponseWire) => TaskDeliveryReceipt;
}>): Readonly<{ wire: SoulMemorySearchResponseWire; envelope: SoulMemorySearchResponseWire | SoulMemorySearchCompactResponse }> {
  const { deliveryId, encodedResults, encodedIndex, recallResult, explainabilityPartial, isCompact, maxEncodedBytes, buildReceipt } = input;
  for (const includeDirectory of recallResult.member_index !== undefined ? [true, false] : [true]) {
    const candidate = includeDirectory ? recallResult : { ...recallResult, member_index: undefined };
    const wire = buildRecallResponse(deliveryId, encodedResults, { ...candidate, index: encodedIndex }, explainabilityPartial);
    const basePayload = isCompact ? projectCompactRecallResponse(wire) : wire;
    if (buildReceipt === undefined) return { wire, envelope: basePayload };
    const receipt = buildReceipt(basePayload, wire);
    const envelope = { ...basePayload, task_delivery_receipt: receipt };
    if (receipt.within_wire_budget && Buffer.byteLength(JSON.stringify(envelope), "utf8") <= maxEncodedBytes) return { wire, envelope };
  }
  throw new AlayaError("CONFLICT", "Recall output budget cannot carry its required public envelope");
}

export function createReportContextUsageHandler(params: Readonly<{
  readonly deps: RecallUsageHandlerDependencies;
  readonly now: () => string;
  readonly warn: WarnPort;
}>) {
  const { deps } = params;

  return async function reportContextUsage(
    request: SoulReportContextUsageRequest,
    context: RecallUsageToolCallContext
  ) {
    const reportedAt = params.now();
    validateUsageStateConsistency(request);
    const { delivery_id, delivered_objects, per_anchor_usage, witness_reports, reason } = request;
    const scope = {
      expectedWorkspaceId: context.workspaceId,
      expectedAgentTarget: context.agentTarget,
      expectedRunId: recallDeliveryRunId(context)
    };
    const linkedDelivery = requireUsageDeliveryScope(
      delivery_id, await deps.trustStateRecorder.findDeliveryById(delivery_id), scope
    );
    await validateReportedRecallHits(deps, request, context.workspaceId, linkedDelivery);
    throwIfAborted(context.abortSignal);
    const usageState = resolveUsageState(request);
    await deps.trustStateRecorder.recordUsage({
      delivery_id,
      usage_state: usageState,
      used_object_ids: resolveUsedObjectIds(request),
      ...(witness_reports === undefined ? {} : { witness_reports }),
      ...(delivered_objects === undefined || delivered_objects.length === 0
        ? {}
        : { used_objects: resolveUsedObjectIdentities(request) }),
      trust_mode: "automatic",
      ...(per_anchor_usage === undefined ? {} : { per_anchor_usage }),
      reason: reason ?? null,
      reported_at: reportedAt
    }, scope);
    throwIfAborted(context.abortSignal);
    await emitContextUsageReportedTelemetry(params, {
      deliveryId: delivery_id,
      usageState,
      occurredAt: reportedAt,
      context,
      linkedDelivery
    });
    return SoulReportContextUsageResponseSchema.parse({ delivery_id, status: "recorded" });
  };
}

export function usageReportsFromContextUsage(
  request: SoulReportContextUsageRequest
): readonly UsageReport[] {
  const reportedUse = request.usage_state === "used"
    ? "used"
    : request.usage_state === "skipped"
      ? "unused"
      : "unknown";
  const reports: UsageReport[] = [
    UsageReportSchema.parse({
      schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
      grain: "output",
      exposure: "exposed",
      reported_use: reportedUse,
      output_id: request.delivery_id
    })
  ];
  for (const objectId of request.used_object_ids ?? []) {
    reports.push(UsageReportSchema.parse({
      schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
      grain: "object",
      exposure: "exposed",
      reported_use: "used",
      object_id: objectId,
      output_id: request.delivery_id
    }));
  }
  return [...reports, ...(request.witness_reports ?? [])];
}

function witnessExposures(index: RecallServiceResult["index"]): readonly UsageReport[] {
  if (index?.interpretation_id === undefined || index.as_of === undefined) return [];
  const forest = new Map((index.explanations ?? []).map((node) => [node.derivation_id, node]));
  const roots = new Set(index.entries.flatMap((entry) => entry.explanation_ids));
  for (const update of index.product_updates ?? []) {
    if (update.update_kind === "proof" && update.previous_revision !== undefined
      && forest.has(update.revision)) roots.add(update.revision);
  }
  const pending = [...roots];
  const visited = new Set<string>();
  const witnesses = new Set<string>();
  while (pending.length > 0) {
    const id = pending.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const node = forest.get(id);
    if (node === undefined) continue;
    witnesses.add(node.witness_id ?? node.derivation_id);
    pending.push(...node.children);
  }
  return [...witnesses].map((witness_id) => UsageReportSchema.parse({
    schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, grain: "witness", exposure: "exposed",
    reported_use: "missing", witness_id, query_id: index.query_id, snapshot_id: index.snapshot_id,
    interpretation_id: index.interpretation_id, as_of: index.as_of
  }));
}

export function createGardenTaskPayloadFingerprint(
  input: Readonly<{
    readonly kind: string;
    readonly workspaceId: string;
    readonly role: string;
    readonly tier: string;
    readonly payloadJson: string;
  }>
): string {
  return `${input.kind}:${input.workspaceId}:${input.role}:${input.tier}:${input.payloadJson}`;
}
