import {
  assertRecallProductUpdateCompatibility,
  encodeIndexResults, frameEncodedIndex,
  attachIncurredExecutionReceipt,
  CoreError,
  isRecallFramingResourceInterruption,
  prepareRecallAcknowledgmentPreviews,
  recallFramingInterruption,
  recordRecallFinalizationCost,
  resumeRecallFinalization,
  verifyFinalRecallDelivery,
  type AsyncSideEffectAuditEventLogPort,
  type AsyncSideEffectAuditNotifierPort,
  type ConditionalFieldRecallResult,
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
  SourceSemanticResourceExhausted,
  TaskObjectSurfaceSchema,
  UsageReportSchema,
  indexEntryCacheKey,
  type projectPassageRecallResponse,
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
  type SourceSemanticResourceLedger,
  type SoulReportContextUsageRequest,
  type TaskDeliveryReceipt,
  type UsageProofRecord,
  type UsageReport
} from "@do-soul/alaya-protocol";
import { throwIfAborted } from "@do-soul/alaya-engine-gateway";
import { requireUsageDeliveryScope } from "../../trust/state.js";
import {
  sourceMetadataForRecallResult,
  type RecallMcpHonestyDiagnostics
} from "./recall-result.js";
import {
  buildRecallPolicy,
  buildRecallResponse,
  buildSourceTargetPayloadContinuation,
  dedupeDeliveredObjectIdentities,
  prepareFinalPassageResponse,
  prepareFinalStandardResponse,
  uniqueObjectIds
} from "./recall-usage-recall-support.js";
import { runProductionBoundRecall } from "./recall-bound-service.js";
import type { RecallDeliveryLabelStore } from "./recall-delivery-label-store.js";
import { recallSessionScopeKey, resolveDaemonCallerTaskEvidence } from "./recall-task-evidence-binding.js";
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
      readonly proposal_admission_cost?: Readonly<{ work_units: number; memory_bytes: number; native_bytes: number }>;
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
      readonly prepared_preview_keys?: ConditionalFieldRecallResult["prepared_preview_keys"];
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
        }>,
        verifiedDelivery?: VerifiedRecallDelivery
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
    try {
      return await executeRecall(params, request, context);
    } catch (error) {
      if (isRecallFramingResourceInterruption(error)) {
        throw new AlayaError("RESOURCE_EXHAUSTED", "Recall exhausted its allowance before issuing the page", { cause: error });
      }
      throw error;
    }
  }) as RecallHandler;
}

type RecallHandlerParams = Parameters<typeof createRecallHandler>[0];
type VerifiedRecallDelivery = NonNullable<Parameters<NonNullable<ConditionalFieldRecallResult["acknowledge_delivery"]>>[4]>;
type RecallServiceResult = Awaited<ReturnType<RecallUsageHandlerDependencies["recallService"]["recall"]>>;

async function executeRecall(
  params: RecallHandlerParams,
  request: SoulMemorySearchRequest,
  context: RecallUsageToolCallContext
): Promise<SoulMemorySearchResponseWire | SoulMemorySearchCompactResponse | SoulRecallPassageResponse> {
  const recallStartedAt = Date.now();
  if (request.response_view === "compact" && request.include_issued_spans === true) {
    throw new AlayaError("VALIDATION", 'include_issued_spans is only supported on "full" and "passage" response_view');
  }
  const sessionKey = recallSessionScopeKey(context);
  const resolvedRequest = resolveRecallContinuation(
    resolveRecallPayloadContinuation(
      request,
      context.workspaceId,
      sessionKey,
      params.deliveryLabelStore
    ),
    context.workspaceId,
    sessionKey,
    params.deliveryLabelStore
  );
  const taskSurface = buildTaskSurface(resolvedRequest, params.generateId);
  const resolvedEvidenceBundle = await resolveDaemonCallerTaskEvidence({
    request: resolvedRequest, workspaceId: context.workspaceId, sessionKey, now: params.now,
    fieldSource: params.deps.fieldSource, deliveryLabelStore: params.deliveryLabelStore
  });
  const resolvedTaskEvidence = resolvedEvidenceBundle?.taskEvidence;
  const requestForPolicy = resolvedEvidenceBundle?.policyMaxSourceBytes === undefined || resolvedRequest.task_evidence === undefined
    ? resolvedRequest
    : {
        ...resolvedRequest,
        task_evidence: { ...resolvedRequest.task_evidence, max_source_bytes: resolvedEvidenceBundle.policyMaxSourceBytes }
      };
  const policyOverride = buildRecallPolicy(requestForPolicy, taskSurface.runtime_id, params.generateId());
  const recallResult = await runProductionBoundRecall({
    deps: params.deps, request: resolvedRequest, context, taskSurface, policyOverride, now: params.now,
    ...(resolvedEvidenceBundle === undefined ? {} : { resolvedTaskEvidence, proposalAdmissionCost: {
      work_units: resolvedEvidenceBundle.workUnitsSpent, memory_bytes: resolvedEvidenceBundle.retainedMemoryBytes,
      native_bytes: resolvedEvidenceBundle.nativeBytesRead
    } })
  });
  const { priorWork: priorWorkUnits, meter: verificationMeter, taskPrior: basePriorReceipt } =
    resumeRecallFinalization(recallResult.execution_receipt, undefined, { takeTaskPrior: resolvedTaskEvidence !== undefined });
  let finalizationRecorded = false;
  try {
    throwIfAborted(context.abortSignal);
    const deliveryId = recallResult.issued_delivery_id === undefined
      ? `delivery_${params.generateId()}` : `delivery_${recallResult.issued_delivery_id}`;
    const baseWire = encodeRecallHandlerWire(recallResult, policyOverride, verificationMeter, deliveryId);
    const index = baseWire.index!;
    assertRecallProductUpdateCompatibility(request, index.product_updates);
    const compileBudget = recallResult.execution_receipt?.compile_input.view?.delivery_budget;
    const mergedPriorReceipt = resolvedEvidenceBundle === undefined || (
      resolvedEvidenceBundle.nativeBytesRead === 0 && resolvedEvidenceBundle.workUnitsSpent === 0 && resolvedEvidenceBundle.memoryBytesSpent === 0
    )
      ? basePriorReceipt
      : {
          request_digest: basePriorReceipt?.request_digest ?? "final_delivery",
          program_kind: basePriorReceipt?.program_kind ?? "native_query",
          selector_mode: basePriorReceipt?.selector_mode ?? resolvedTaskEvidence!.mode,
          candidate_count: basePriorReceipt?.candidate_count ?? baseWire.results.length,
          selected_roots: basePriorReceipt?.selected_roots ?? [],
          ...(basePriorReceipt?.anytime_bounds === undefined ? {} : { anytime_bounds: basePriorReceipt.anytime_bounds }),
          ...(basePriorReceipt?.stage_timings_ms === undefined ? {} : { stage_timings_ms: basePriorReceipt.stage_timings_ms }),
          resource_vector: {
            wire_bytes: basePriorReceipt?.resource_vector?.wire_bytes ?? 0,
            max_encoded_bytes: compileBudget?.max_encoded_bytes ?? 1_000_000,
            max_total_tokens: compileBudget?.max_total_tokens ?? policyOverride.fine_assessment.budgets.max_total_tokens,
            max_total_tokens_unit: "utf8_bytes" as const,
            delivered_slot_count: basePriorReceipt?.resource_vector?.delivered_slot_count ?? baseWire.results.length,
            interval_union_bytes: basePriorReceipt?.resource_vector?.interval_union_bytes ?? 0,
            page_budget: request.max_results,
            work_units_spent: priorWorkUnits,
            memory_bytes_spent: (basePriorReceipt?.resource_vector?.memory_bytes_spent ?? 0) + resolvedEvidenceBundle.memoryBytesSpent,
            native_bytes_read: (basePriorReceipt?.resource_vector?.native_bytes_read ?? 0) + resolvedEvidenceBundle.nativeBytesRead,
            provider_calls: recallResult.provider_calls ?? null,
            garden_enqueue: 0 as const,
            open_actions_taken: basePriorReceipt?.resource_vector?.open_actions_taken ?? 0
          }
        };
    const includeIssuedSpans = request.include_issued_spans === true;
    const verifiedDeliveries = new WeakMap<TaskDeliveryReceipt, VerifiedRecallDelivery>();
    const buildReceipt = (
      payload: SoulMemorySearchResponseWire | SoulRecallPassageResponse | SoulMemorySearchCompactResponse,
      companionWire: SoulMemorySearchResponseWire,
      companionProjectionOptions?: ProjectPassageRecallOptions
    ) => {
      let verifiedSession: VerifiedRecallDelivery["verified_session"];
      const verification = verifyFinalRecallDelivery({
        payload,
        companionWire,
        ...(companionProjectionOptions === undefined ? {} : { companionProjectionOptions }),
        workspaceId: context.workspaceId,
        snapshotId: index.snapshot_id,
        taskEvidence: resolvedTaskEvidence!,
        priorReceipt: mergedPriorReceipt,
        verifiedScopeCertificate: recallResult.execution_receipt?.verified_scope_certificate,
        verifiedSession: recallResult.execution_receipt?.verified_session,
        verifiedNavigationGains: recallResult.execution_receipt?.verified_navigation_gains,
        captureVerifiedSession: (session) => { verifiedSession = session; },
        maxEncodedBytes: compileBudget?.max_encoded_bytes ?? 1_000_000,
        maxTotalTokens: compileBudget?.max_total_tokens ?? policyOverride.fine_assessment.budgets.max_total_tokens,
        pageBudget: request.max_results,
        providerCalls: recallResult.provider_calls ?? null,
        priorWorkUnits,
        meter: verificationMeter,
        expectIssuedSpanOverlay: includeIssuedSpans
      });
      if (verification.status === "fit") {
        const { receipt } = verification;
        verifiedDeliveries.set(receipt, { task_delivery_receipt: receipt, verified_session: verifiedSession });
      }
      return verification;
    };
    const preparedPassage = request.response_view === "passage"
      ? prepareFinalPassageResponse({
          baseWire, recallResult, policyOverride,
          workspaceId: context.workspaceId, includeIssuedSpans, verificationMeter,
          ...(resolvedTaskEvidence === undefined ? {} : { buildReceipt })
        })
      : undefined;
    const preparedStandard = preparedPassage === undefined
      ? prepareFinalStandardResponse({
          baseWire, recallResult,
          isCompact: request.response_view === "compact",
          workspaceId: context.workspaceId, includeIssuedSpans, verificationMeter,
          maxEncodedBytes: compileBudget?.max_encoded_bytes ?? 1_000_000,
          ...(resolvedTaskEvidence === undefined ? {} : { buildReceipt })
        })
      : undefined;
    const response = preparedPassage?.wire ?? preparedStandard!.wire;
    const finalEnvelope = preparedPassage !== undefined
      ? (preparedPassage.receipt === undefined ? preparedPassage.passage : { ...preparedPassage.passage, task_delivery_receipt: preparedPassage.receipt })
      : preparedStandard!.envelope;
    const finalReceipt = finalEnvelope.task_delivery_receipt;
    const verifiedDelivery = finalReceipt === undefined ? undefined : verifiedDeliveries.get(finalReceipt);
    if (finalReceipt !== undefined && verifiedDelivery === undefined) {
      throw new CoreError("CONFLICT", "Recall selected a task receipt without its final verification");
    }
    throwIfAborted(context.abortSignal);
    const deliveryRows = response.results.length + recallResult.active_constraints.length;
    verificationMeter.charge(1 + deliveryRows, 192 + deliveryRows * 64, "recall public delivery record");
    const ackPreviews = recallResult.acknowledge_delivery === undefined ? undefined :
      prepareRecallAcknowledgmentPreviews(recallResult.index, response.results, verificationMeter, recallResult.prepared_preview_keys);
    const delivery = buildRecallDelivery(params, context, response.results, { ...recallResult, index }, deliveryId);
    recordRecallFinalizationCost(recallResult.execution_receipt, priorWorkUnits, verificationMeter.spentWork, verificationMeter.spentBytes);
    finalizationRecorded = true;
    await recallResult.acknowledge_delivery?.(
      index,
      ackPreviews!,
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
          },
      verifiedDelivery
    );
    const replayed = recallResult.issued_delivery_id === undefined ? null
      : await params.deps.trustStateRecorder.findDeliveryById(delivery.deliveryId);
    if (replayed === null) {
      throwIfAborted(context.abortSignal);
      if (recallResult.acknowledge_delivery === undefined) await params.deps.trustStateRecorder.recordDelivery(delivery.record);
      else await params.deps.trustStateRecorder.recordDelivery(delivery.record, {
          expected_snapshot_id: index.snapshot_id,
          onSnapshotChecked: () => recordDeliveryPinCost(recallResult)
        });
    }
    throwIfAborted(context.abortSignal);
    const recordedContinuation = response.index?.continuation;
    params.deliveryLabelStore?.record({
      workspaceId: context.workspaceId,
      sessionKey,
      deliveryId: delivery.deliveryId,
      asOf: response.index?.as_of ?? response.results[0]?.time_state ?? params.now(),
      results: response.results,
      ...(preparedPassage === undefined ? {} : { passageItems: preparedPassage.passage.items }),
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
    if (error instanceof SourceSemanticResourceExhausted) {
      error = recallFramingInterruption(error.constraints?.memory === undefined ? "work" : "memory", undefined, error);
    }
    if (!finalizationRecorded) recordRecallFinalizationCost(recallResult.execution_receipt, priorWorkUnits,
      verificationMeter.spentWork, verificationMeter.spentBytes);
    throw recallResult.execution_receipt === undefined ? error : attachIncurredExecutionReceipt(error, recallResult.execution_receipt);
  }
}

function resolveRecallContinuation(
  request: SoulMemorySearchRequest,
  workspaceId: string,
  sessionKey: string,
  deliveryLabelStore?: RecallDeliveryLabelStore
): SoulMemorySearchRequest {
  if (typeof request.continuation !== "string") return request;
  const resolved =
    deliveryLabelStore?.resolveContinuation(workspaceId, request.continuation, sessionKey) ??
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
  sessionKey: string,
  deliveryLabelStore?: RecallDeliveryLabelStore
): SoulMemorySearchRequest {
  const cont = request.payload_continuation;
  if (cont === undefined || !("delivery_id" in cont)) return request;
  const resolved =
    deliveryLabelStore?.resolve(workspaceId, cont.delivery_id, cont.label, sessionKey) ??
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

function encodeRecallHandlerWire(recallResult: RecallServiceResult, policy: RecallPolicy, meter: SourceSemanticResourceLedger, deliveryId: string) {
  const index = recallResult.index;
  if (index === undefined) throw new Error("conditional-field Recall requires an authoritative index");
  const before = meter.bytes;
  const scratch = 128 + index.entries.length * 80;
  meter.charge(1 + index.entries.length, scratch, "MCP recall encoding inputs");
  try {
    const previews = new Map(index.entries.flatMap((entry, offset) => {
      const candidate = recallResult.candidates[offset];
      // Older in-process producers lack availability metadata; retain their text
      // contract. Current producers distinguish unavailable payload explicitly.
      return candidate === undefined || candidate.payload_available === false ? []
        : [[indexEntryCacheKey(entry), candidate.content_preview] as const];
    }));
    const maxTotalTokens = policy.fine_assessment.budgets.max_total_tokens;
    const metadata = sourceMetadataForRecallResult(recallResult, meter);
    const results = encodeIndexResults(index, previews, maxTotalTokens, metadata, undefined, undefined, { meter });
    const framed = frameEncodedIndex(index, results, meter);
    const intermediate = before - meter.bytes;
    const beforeWire = meter.bytes;
    const ownedIndex = recallResult.execution_receipt?.actual !== undefined &&
      recallResult.prepared_preview_keys?.entries === index.entries ? index : undefined;
    let wire;
    try { wire = buildRecallResponse(deliveryId, results, { ...recallResult, index: framed }, false, meter, ownedIndex); }
    catch (error) {
      if (!(error instanceof SourceSemanticResourceExhausted) || recallResult.member_index === undefined) throw error;
      meter.bytes = beforeWire;
      wire = buildRecallResponse(deliveryId, results, { ...recallResult, index: framed, member_index: undefined }, false, meter, ownedIndex);
    }
    const strings = results.reduce((sum, row, i) => sum + row.selection_reason.length * 2 +
      (row.payload_available && row.content_preview !== recallResult.candidates[i]?.content_preview ? row.content_preview.length * 2 : 0), 0);
    meter.bytes += Math.max(0, intermediate - strings);
    return wire;
  } catch (error) {
    meter.bytes = before;
    throw error;
  }
}

function buildRecallDelivery(
  params: RecallHandlerParams,
  context: RecallUsageToolCallContext,
  results: SoulMemorySearchResponseWire["results"],
  recallResult: RecallServiceResult,
  deliveryId: string
) {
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
