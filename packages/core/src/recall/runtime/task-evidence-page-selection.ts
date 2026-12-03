import { performance } from "node:perf_hooks";
import {
  CONDITIONAL_FIELD_SCHEMA_VERSION,
  ORDINARY_NATIVE_FIELD_RESULT_VERSION,
  SourceSemanticResourceExhausted,
  SourceSemanticResourceLedger,
  indexEntryCacheKey,
  sourceIndexEntry,
  sourceRecallTarget,
  type BoundedActiveConstraintsResult,
  type Continuation,
  type DeliveryStageTimingsMs,
  type FieldSnapshot,
  type FieldValue,
  type InformationIndex,
  type PackAnytimeBounds,
  type PackCandidatePassage,
  type PhysicalByteInterval,
  type ProjectPassageRecallOptions,
  type QueryInterpretation,
  type RecallMemberIndexLine,
  type RecallTaskEvidenceContext,
  type SoulMemorySearchResponseWire,
  type SourceExposureDescriptor,
  type TaskDeliveryReceipt
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import { sourceFactKey } from "../conditional-field/engine/binding-environment.js";
import type { FieldEngineState } from "../conditional-field/engine/field-engine.js";
import { interpretationIdentity } from "../conditional-field/query/compile-query.js";
import { verifyDecodedDeliveryWithPlan } from "../observation/delivery-receipt-verifier.js";
import type { NavigationGainProof } from "../observation/task-navigation-settlement.js";
import { mergeVersionedPhysicalIntervals, versionedPinKey } from "../observation/physical-interval-coverage.js";
import { collectCandidateObligationIds, initializeTaskObservationSession } from "../observation/task-observation-loop.js";
import { computeVersionedIntervalUnionBytes, selectJointIntervalUnionPack } from "../observation/interval-union-pack-selector.js";
import { sliceExposuresToDeliveredIntervals } from "../observation/pack-score-evaluation.js";
import { reduceTaskEvidence } from "../observation/task-evidence-reducer.js";
import { preparedDeliveryId } from "./index-continuation.js";
import { captureIndexPassageEnrichment } from "./recall-index-commit.js";
import { sourceMetadataFrom } from "./index-payload.js";
import type { PassageItemEnrichment } from "./passage-match-enrichment.js";
import { RecallEnvelopeFraming, withRecallScratch } from "./recall-envelope-framing.js";
import { projectCompactRecallWithinAllowance, projectRecallPassageWithinAllowance } from "./recall-final-projection.js";
import { encodeIndexResults, encodeRecallAssembly, encodeRecallPageResponse, frameEncodedIndex } from "./recall-page-encoding.js";
import { deliveryBudgetOf } from "./recall-page-fit.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import { spentRecallRequestWork, type RequestActualCost, type RequestCostLedger } from "./request-cost-ledger.js";
import { sumPreparedProviderCalls } from "./task-evidence-loop-repack.js";
import { buildAttributionExposuresFromInfos } from "./task-repack-candidates.js";
import { createRecallVerificationMeter, finalRecallDeliveryVerification, withRecallVerificationMeter,
  type FinalRecallDeliveryVerification, type RecallTaskDeliveryPrior } from "./task-evidence-loop-verify.js";
import { slotWindowKey, taskWitnessRanges, witnessSlotVariants, type SelectedTaskWitnessWindow } from "./task-witness-windows.js";
import { admitTaskDeliveryRetention } from "./task-delivery-retention.js";

type TaskSelectionDiagnostics = Readonly<{
  anytime_bounds?: PackAnytimeBounds;
  candidate_count: number;
  selected_roots: readonly string[];
  evaluated_pins?: readonly string[];
  select_ms: number;
}>;

type CandidatePayloadInfo = Readonly<{
  candidate: PackCandidatePassage;
  value: FieldValue;
  preview: string;
  start_byte: number;
  end_byte: number;
  retained_extent: "body" | "excerpt" | "gist";
  content_complete: boolean;
  original_complete: boolean;
  usable_coverage: boolean;
  witness_window?: boolean;
  metadata?: RecallSourceMetadata;
}>;

type CommittedSpan = Readonly<{
  root_id: string;
  source_version: string;
  content_digest: string;
  start_byte: number;
  end_byte: number;
}>;

type CachedTaskSelection = Readonly<{
  ordered_values: Readonly<{ size: number; at(index: number): FieldValue | undefined }>;
  diagnostics: TaskSelectionDiagnostics;
  selected_candidate_ids: readonly string[];
  committed_spans: ReadonlyMap<string, CommittedSpan>;
  witness_windows?: ReadonlyMap<string, SelectedTaskWitnessWindow>;
  attribution_exposures?: readonly SourceExposureDescriptor[];
  task_evidence: RecallTaskEvidenceContext;
  is_passage?: boolean;
}>;

const SELECTION_BY_ORIGIN = new WeakMap<FieldEngineState, CachedTaskSelection>();
const SELECTION_BY_INDEX = new WeakMap<InformationIndex, TaskSelectionDiagnostics>();

/** Attaches and reconciles cached task selection diagnostics against the committed InformationIndex. */
export function recordIndexTaskSelection(index: InformationIndex, originState: FieldEngineState): void {
  const cached = SELECTION_BY_ORIGIN.get(originState);
  if (cached !== undefined) SELECTION_BY_INDEX.set(index, reconcileCommittedSelection(index, cached));
}

/** Records updated selection diagnostics produced by bounded multi-step continuation packing. */
export function recordSelectionDiagnostics(index: InformationIndex, diagnostics: TaskSelectionDiagnostics): void {
  SELECTION_BY_INDEX.set(index, diagnostics);
}

/** Reads cached selection diagnostics attached to an InformationIndex, if any. */
export function readSelectionDiagnostics(index: InformationIndex): TaskSelectionDiagnostics | undefined {
  return SELECTION_BY_INDEX.get(index);
}

export function selectedTaskWitnessWindows(originState: FieldEngineState): ReadonlyMap<string, SelectedTaskWitnessWindow> | undefined {
  return SELECTION_BY_ORIGIN.get(originState)?.witness_windows;
}

function reconcileCommittedSelection(index: InformationIndex, cached: CachedTaskSelection): TaskSelectionDiagnostics {
  const { diagnostics, committed_spans, selected_candidate_ids, task_evidence } = cached;
  const committedRoots = [...new Set(index.entries.flatMap((e) => (e.target.kind === "source_evidence" ? [e.target.root_id] : [])))];
  const committedSourceEntries = index.entries.filter((e) => e.target.kind === "source_evidence");
  const allIntact = committedSourceEntries.length === selected_candidate_ids.length && selected_candidate_ids.every((id) => {
    const span = committed_spans.get(id);
    if (span === undefined) return false;
    return committedSourceEntries.some((e) => {
      if (e.target.kind !== "source_evidence" || e.target.span === undefined) return false;
      const t = e.target;
      return t.root_id === span.root_id && t.source_version === span.source_version && t.content_digest === span.content_digest &&
        t.span!.content_start <= span.start_byte && t.span!.content_end >= span.end_byte;
    });
  });
  const enrichment = cached.is_passage ? captureIndexPassageEnrichment(index) : undefined;
  const committedIntervals: PhysicalByteInterval[] = committedSourceEntries.flatMap((e) => {
    if (e.target.kind !== "source_evidence" || e.target.span === undefined || e.target.span.content_end <= e.target.span.content_start) return [];
    const t = e.target;
    const pin = {
      workspace_id: t.workspace_id, root_id: t.root_id, source_version: t.source_version,
      content_digest: t.content_digest
    };
    const extra = enrichment?.[indexEntryCacheKey(e)]?.extra_fragments ?? [];
    return [{ ...pin, start_byte: t.span!.content_start, end_byte: t.span!.content_end },
      ...extra.map((f) => ({ ...pin, start_byte: f.start_byte, end_byte: f.end_byte }))];
  });
  const actualRanges = mergeVersionedPhysicalIntervals(committedIntervals);
  const requiredRanges = taskWitnessRanges(task_evidence, committedIntervals[0]?.workspace_id ?? "").ranges;
  const evaluatedPins = diagnostics.evaluated_pins?.filter((pin) => {
    const actual = actualRanges.get(pin);
    return actual !== undefined && (requiredRanges.get(pin) ?? []).every((r) =>
      actual.some((a) => a.start_byte <= r.start_byte && a.end_byte >= r.end_byte));
  });
  const reconciledDiagnostics = {
    ...diagnostics, selected_roots: committedRoots, ...(evaluatedPins === undefined ? {} : { evaluated_pins: evaluatedPins })
  };
  if (allIntact && committedRoots.length === diagnostics.selected_roots.length) return reconciledDiagnostics;
  const committedExposures = sliceExposuresToDeliveredIntervals(cached.attribution_exposures, committedIntervals, committedIntervals[0]?.workspace_id ?? "");
  const reduction = reduceTaskEvidence({
    contract: task_evidence.contract,
    observations: task_evidence.observations,
    equality_edges: task_evidence.equality_edges ?? [],
    difference_edges: task_evidence.difference_edges ?? [],
    guard_constraints: task_evidence.guard_constraints ?? [],
    ...(task_evidence.scope_certificate === undefined ? {} : { scope_certificate: task_evidence.scope_certificate }),
    ...(committedExposures === undefined ? {} : { exposures: committedExposures }),
    delivered_intervals: committedIntervals
  });
  const rawMin = reduction.semantic_status === "model_conflict" ? 0 : reduction.observed_count_bounds.min;
  const recomputedL = task_evidence.contract.objective.kind === "at_least_k"
    ? Math.min(rawMin, task_evidence.contract.objective.threshold_k)
    : rawMin;
  const orig = diagnostics.anytime_bounds;
  return {
    ...reconciledDiagnostics,
    ...(orig === undefined ? {} : {
      anytime_bounds: {
        ...orig,
        lower_bound_L: recomputedL,
        upper_bound_U: Math.max(recomputedL, orig.upper_bound_U),
        stop_reason: "budget_interrupted",
        encoder_fit_verified: false
      }
    })
  };
}

/** Selects and reorders source candidates for Page 1 using selectJointIntervalUnionPack when mode === "select". */
export function selectTaskEvidencePageOrder(params: Readonly<{
  originState: FieldEngineState;
  state: FieldEngineState;
  input: ConditionalFieldRecallRequest;
  interpretation: QueryInterpretation;
  snapshot: FieldSnapshot;
  baseOrderedValues: Readonly<{ size: number; at(index: number): FieldValue | undefined }> | undefined;
  meter: SourceSemanticResourceLedger;
  cost: RequestCostLedger;
  requestDigest: string;
  reserveWorkForFraming: number;
  reserveMemoryBytes?: number;
}>): Readonly<{ size: number; at(index: number): FieldValue | undefined }> | undefined {
  const { originState, state, input, interpretation, snapshot, baseOrderedValues, meter, cost } = params;
  const task = input.task_evidence;
  if (task?.mode !== "select" || input.continuation != null || input.payload_continuation !== undefined) {
    return baseOrderedValues;
  }
  const hasSelectionTargets =
    task.observations.length > 0 ||
    (task.equality_edges?.length ?? 0) > 0 ||
    (task.difference_edges?.length ?? 0) > 0 ||
    (task.guard_constraints?.length ?? 0) > 0 ||
    task.scope_certificate?.status === "exhausted_under_contract" ||
    (task.contract.declared_scope.authorized_inventory_pins?.length ?? 0) > 0;
  if (!hasSelectionTargets) {
    return baseOrderedValues;
  }
  const existing = SELECTION_BY_ORIGIN.get(originState);
  if (existing !== undefined) return existing.ordered_values;

  const startedAt = performance.now();
  const estimatedValuesCount = baseOrderedValues?.size ?? snapshot.values.length;
  const minOutcomeBytes = estimatedValuesCount * 8 + 128;
  const childMeter = new SourceSemanticResourceLedger({
    work_units: Math.max(0, meter.work - params.reserveWorkForFraming),
    memory_bytes: Math.max(0, meter.bytes - (params.reserveMemoryBytes ?? 32_768))
  });
  if (childMeter.bytes < minOutcomeBytes || meter.bytes < minOutcomeBytes) {
    return baseOrderedValues;
  }
  const allValues = materializeOrderedValues(baseOrderedValues, snapshot);
  let cachedOutcomeBytes = 0;
  let selectorMeter: SourceSemanticResourceLedger | undefined;
  try {
    const { infos, remainingCandidateBytes } = buildCandidateInfos(allValues, state, input, childMeter, cost);
    if (infos.length === 0) {
      const emptyOutcomeBytes = allValues.length * 8 + 128;
      if (childMeter.bytes < emptyOutcomeBytes || meter.bytes < emptyOutcomeBytes) {
        return baseOrderedValues;
      }
      cachedOutcomeBytes = emptyOutcomeBytes;
      const diagnostics: TaskSelectionDiagnostics = { candidate_count: 0, selected_roots: [], select_ms: Math.max(0, performance.now() - startedAt) };
      const emptyOutcome: CachedTaskSelection = {
        ordered_values: arrayAccessor(allValues), diagnostics,
        selected_candidate_ids: [], committed_spans: new Map(), task_evidence: task
      };
      SELECTION_BY_ORIGIN.set(originState, emptyOutcome);
      return emptyOutcome.ordered_values;
    }
    const infoById = new Map(infos.map((i) => [i.candidate.candidate_id, i]));
    const budget = deliveryBudgetOf(input);
    const maxSlots = Math.max(1, input.budget.page_budget);
    const fitPack = (selected: readonly PackCandidatePassage[], packMeter: SourceSemanticResourceLedger): boolean =>
      checkRealEncoderFit(selected, infoById, input, interpretation, budget, params.requestDigest, allValues.length, packMeter);
    const incumbentIds = buildValidIncumbentIds(infos, maxSlots, budget.max_total_tokens);
    selectorMeter = new SourceSemanticResourceLedger({
      work_units: Math.min(childMeter.work, 36_000),
      memory_bytes: remainingCandidateBytes
    });
    const attributionExposures = buildAttributionExposuresFromInfos(infos, input.workspace_id);
    const selection = selectJointIntervalUnionPack({
      candidates: infos.map((i) => i.candidate),
      max_slots: maxSlots,
      max_source_bytes: budget.max_total_tokens,
      ...(incumbentIds.length === 0 ? {} : { incumbent_candidate_ids: incumbentIds }),
      task_context: {
        contract: task.contract,
        observations: task.observations,
        ...(task.equality_edges === undefined ? {} : { equality_edges: task.equality_edges }),
        ...(task.difference_edges === undefined ? {} : { difference_edges: task.difference_edges }),
        ...(task.guard_constraints === undefined ? {} : { guard_constraints: task.guard_constraints }),
        ...(task.scope_certificate === undefined ? {} : { scope_certificate: task.scope_certificate }),
        ...(attributionExposures.length === 0 ? {} : { attribution_exposures: attributionExposures })
      },
      fit_pack: fitPack,
      meter: selectorMeter,
      ...(input.cancelled === true ? { cancelled: () => true } : {})
    });
    const selectedSet = new Set(selection.selected_candidate_ids.map((id) => infoById.get(id)!.value));
    const selectedFirst = selection.selected_candidate_ids.map((id) => infoById.get(id)!.value);
    const reordered = [...selectedFirst, ...allValues.filter((v) => !selectedSet.has(v))];
    const committedSpans = new Map<string, CommittedSpan>();
    const witnessWindows = new Map<string, SelectedTaskWitnessWindow>();
    let witnessWindowBytes = 0;
    for (const id of selection.selected_candidate_ids) {
      const info = infoById.get(id);
      if (info === undefined) continue;
      committedSpans.set(id, {
        root_id: info.candidate.root_id,
        source_version: info.candidate.source_version,
        content_digest: info.candidate.content_digest,
        start_byte: info.start_byte,
        end_byte: info.end_byte
      });
      if (info.witness_window === true) {
        const key = versionedPinKey(info.candidate, input.workspace_id);
        const window = {
          preview: info.preview,
          span: {
            content_start: info.start_byte, content_end: info.end_byte, retained_extent: info.retained_extent,
            content_complete: info.content_complete, original_complete: info.original_complete
          },
          ...(info.metadata === undefined ? {} : { metadata: info.metadata })
        };
        witnessWindows.set(key, window);
        witnessWindowBytes += Buffer.byteLength(key, "utf8") + candidatePayloadBytes(info) + 64;
      }
    }
    const evaluatedPins = [...new Set(
      infos
        .filter((i) => i.usable_coverage)
        .map((i) => versionedPinKey(i.candidate, input.workspace_id))
    )];
    const evaluatedPinsUtf8Bytes = evaluatedPins.reduce((sum, pin) => sum + Buffer.byteLength(pin, "utf8"), 0);
    const outcomeBytes = reordered.length * 8 + committedSpans.size * 96 + witnessWindowBytes + evaluatedPinsUtf8Bytes + 128;
    if (childMeter.bytes < outcomeBytes || meter.bytes < outcomeBytes) {
      return baseOrderedValues;
    }
    cachedOutcomeBytes = outcomeBytes;
    const diagnostics: TaskSelectionDiagnostics = {
      ...(selection.anytime_bounds === undefined ? {} : { anytime_bounds: selection.anytime_bounds }),
      candidate_count: infos.filter((info) => info.witness_window !== true).length,
      selected_roots: selection.selected_roots,
      evaluated_pins: evaluatedPins,
      select_ms: Math.max(0, performance.now() - startedAt)
    };
    const outcome: CachedTaskSelection = {
      ordered_values: arrayAccessor(reordered), diagnostics,
      selected_candidate_ids: selection.selected_candidate_ids, committed_spans: committedSpans, task_evidence: task,
      ...(attributionExposures.length === 0 ? {} : { attribution_exposures: attributionExposures }),
      ...(witnessWindows.size === 0 ? {} : { witness_windows: witnessWindows }), is_passage: input.response_view === "passage"
    };
    SELECTION_BY_ORIGIN.set(originState, outcome);
    return outcome.ordered_values;
  } finally {
    if (selectorMeter !== undefined) {
      const selectorWork = Math.min(childMeter.work, selectorMeter.spentWork);
      if (selectorWork > 0) childMeter.charge(selectorWork, 0, "task-evidence interval selection");
    }
    const spentWork = Math.min(meter.work, childMeter.spentWork);
    if (spentWork > 0 || cachedOutcomeBytes > 0) meter.charge(spentWork, cachedOutcomeBytes, "task-evidence selection");
  }
}

/** Verifies the final encoded wire/passage response and builds TaskDeliveryReceipt. */
export function verifyTaskDeliveryForExecution(params: Readonly<{
  input: ConditionalFieldRecallRequest;
  index: InformationIndex;
  selectionIndex?: InformationIndex;
  priorReceipt?: RecallTaskDeliveryPrior;
  previews: ReadonlyMap<string, string>;
  metadata: Readonly<Record<string, RecallSourceMetadata>>;
  governance?: BoundedActiveConstraintsResult;
  deliveryId?: string;
  memberIndex?: readonly RecallMemberIndexLine[];
  passageEnrichment?: Readonly<Record<string, PassageItemEnrichment>>;
  continuityByLabel?: Readonly<Record<string, import("@do-soul/alaya-protocol").PassageContinuity>>;
  directoryAttributionByLabel?: Readonly<Record<string, import("@do-soul/alaya-protocol").PassageDirectoryAttribution>>;
  actual?: RequestActualCost;
  authoritativeBudgetWork?: number;
  verificationMeter?: SourceSemanticResourceLedger;
  requestDigest: string;
  programKind: string;
  verifiedScopeCertificate?: import("@do-soul/alaya-protocol").ScopeCertificate;
  verifiedSession?: RecallTaskEvidenceContext["session"];
  verifiedNavigationGains?: NavigationGainProof;
  priorDeliveryRetainedBytes?: number;
}>): ReturnType<typeof verifyTaskPage> | Readonly<{ status: "interrupted"; resource: "work" | "memory"; receipt?: never; cause: SourceSemanticResourceExhausted }> | undefined {
  const { input, actual } = params;
  if (input.task_evidence === undefined) return undefined;
  const effectiveTaskEvidence: RecallTaskEvidenceContext = {
    ...input.task_evidence,
    ...(params.verifiedScopeCertificate === undefined ? {} : { scope_certificate: params.verifiedScopeCertificate }),
    ...(params.verifiedSession === undefined ? {} : { session: params.verifiedSession })
  };

  const encodeStartedAt = performance.now();
  const workUnitsSpent = params.authoritativeBudgetWork
    ?? spentRecallRequestWork(actual, params.priorReceipt?.resource_vector.work_units_spent);
  const pool = params.verificationMeter ?? createRecallVerificationMeter(input.budget, workUnitsSpent, actual?.retained_bytes_current);
  try {
    const verified = withRecallScratch(pool, () => verifyTaskPage(params, effectiveTaskEvidence, pool, workUnitsSpent, encodeStartedAt));
    if (verified.status === "fit") pool.bytes -= verified.retainedBytes - (params.priorDeliveryRetainedBytes ?? 0);
    return verified;
  } catch (error) {
    if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
    return { status: "interrupted", resource: error.constraints?.memory === undefined ? "work" : "memory", cause: error };
  }
}

function verifyTaskPage(params: Parameters<typeof verifyTaskDeliveryForExecution>[0],
  effectiveTaskEvidence: RecallTaskEvidenceContext, pool: SourceSemanticResourceLedger, workUnitsSpent: number,
  encodeStartedAt: number): Exclude<FinalRecallDeliveryVerification, { status: "fit" }> | Readonly<{
    status: "fit"; receipt: TaskDeliveryReceipt; session: RecallTaskEvidenceContext["session"]; retainedBytes: number;
  }> {
  const { input, index, previews, metadata, governance, memberIndex, actual } = params;
  const budget = deliveryBudgetOf(input);
  const deliveryId = params.deliveryId !== undefined
    ? (params.deliveryId.startsWith("delivery_") ? params.deliveryId : `delivery_${params.deliveryId}`)
    : `delivery_${params.requestDigest.slice(0, 16)}`;
  const wire = encodeRecallAssembly(index, previews, metadata, budget.max_total_tokens, deliveryId,
    governance ?? input.governance, memberIndex, pool);
  const projectionOpts: ProjectPassageRecallOptions = {
    ...(params.continuityByLabel === undefined ? {} : { continuityByLabel: params.continuityByLabel }),
    ...(params.directoryAttributionByLabel === undefined ? {} : { directoryAttributionByLabel: params.directoryAttributionByLabel }),
    ...(params.passageEnrichment === undefined ? {} : { enrichmentByEntryKey: params.passageEnrichment })
  };
  const passage = input.response_view === "passage" ? projectRecallPassageWithinAllowance(wire, projectionOpts, pool) : undefined;
  const compact = input.response_view === "compact" ? projectCompactRecallWithinAllowance(wire, pool) : undefined;
  const deliveredPayload = compact ?? passage ?? wire;
  const encodeMs = Math.max(0, performance.now() - encodeStartedAt) + (actual?.phases.payload.inclusive_ms ?? 0);
  const sel = SELECTION_BY_INDEX.get(params.selectionIndex ?? index) ?? (params.priorReceipt === undefined ? undefined : {
    ...(params.priorReceipt.anytime_bounds === undefined ? {} : { anytime_bounds: params.priorReceipt.anytime_bounds }),
    candidate_count: params.priorReceipt.candidate_count, selected_roots: params.priorReceipt.selected_roots, select_ms: params.priorReceipt.stage_timings_ms.select_ms
  });
  pool.charge(1 + index.entries.length, 80 + index.entries.length * 32, "recall delivery roots and timings");
  const sourceRoots = sel?.selected_roots ?? [...new Set(index.entries.flatMap((e) => (e.target.kind === "source_evidence" ? [e.target.root_id] : [])))];
  const stageTimingsMs: DeliveryStageTimingsMs = {
    compile_ms: actual?.phases.compile.inclusive_ms ?? 0, acquire_ms: actual?.phases.acquire?.inclusive_ms ?? 0,
    observe_ms: actual?.phases.observe.inclusive_ms ?? 0, select_ms: sel?.select_ms ?? 0, encode_ms: encodeMs, verify_ms: 0, total_ms: 0
  };
  const verified = withRecallVerificationMeter(pool, (meter) => verifyDecodedDeliveryWithPlan({
    wire: passage ?? wire,
    ...(passage === undefined ? {} : { companion_wire: wire }),
    companion_projection_options: projectionOpts,
    workspace_id: input.workspace_id, request_digest: params.requestDigest, snapshot_id: index.snapshot_id,
    program_kind: params.programKind, selector_mode: effectiveTaskEvidence.mode,
    ...(sel?.anytime_bounds === undefined ? {} : { anytime_bounds: sel.anytime_bounds }),
    candidate_count: sel?.candidate_count ?? index.entries.length, selected_roots: sourceRoots,
    task_evidence: effectiveTaskEvidence, stage_timings_ms: stageTimingsMs,
    navigation_gain_proof: params.verifiedNavigationGains,
    ...(params.verifiedScopeCertificate?.status === "exhausted_under_contract"
      && params.verifiedScopeCertificate.closure_basis === "complete_authorized_inventory"
      ? { container_manifest_verified: true }
      : {}),
    meter,
    envelope: deliveredPayload,
    resource_vector: {
      wire_bytes: 0,
      max_encoded_bytes: budget.max_encoded_bytes, max_total_tokens: budget.max_total_tokens, max_total_tokens_unit: "utf8_bytes",
      page_budget: input.budget.page_budget, work_units_spent: Math.max(0, Math.trunc(workUnitsSpent)) + pool.spentWork,
      memory_bytes_spent: Math.max(0, Math.trunc(actual?.charged_retained_bytes ?? 0)), native_bytes_read: Math.max(0, Math.trunc(actual?.native_bytes ?? 0)),
      provider_calls: sumPreparedProviderCalls(input.prepared_query),
      garden_enqueue: 0, open_actions_taken: effectiveTaskEvidence.session?.steps_taken ?? 0
    }
  }));
  const result = finalRecallDeliveryVerification(verified);
  if (result.status !== "fit") return result;
  const retention = admitTaskDeliveryRetention(pool,
    { task_delivery_receipt: result.receipt, verified_session: verified.verified_session },
    params.priorDeliveryRetainedBytes === undefined ? undefined : {
      task_delivery_receipt: params.priorReceipt, verified_session: params.verifiedSession
    });
  return { ...result, session: verified.verified_session, retainedBytes: retention.retained };
}

export function buildTaskDeliveryReceiptForExecution(params: Parameters<typeof verifyTaskDeliveryForExecution>[0]): TaskDeliveryReceipt | undefined {
  return verifyTaskDeliveryForExecution(params)?.receipt;
}

function candidatePayloadBytes(info: Pick<CandidatePayloadInfo, "preview" | "metadata">): number {
  return Buffer.byteLength(info.preview, "utf8")
    + (info.metadata === undefined ? 0 : Buffer.byteLength(JSON.stringify(info.metadata), "utf8")) + 128;
}

function buildCandidateInfos(
  allValues: readonly FieldValue[],
  state: FieldEngineState,
  input: ConditionalFieldRecallRequest,
  meter: SourceSemanticResourceLedger,
  cost: RequestCostLedger
): Readonly<{ infos: CandidatePayloadInfo[]; remainingCandidateBytes: number }> {
  const budget = deliveryBudgetOf(input);
  const task = input.task_evidence!;
  const { pins, operands } = taskWitnessRanges(task, input.workspace_id);
  const referencedRootIds = new Set([...pins.values(), ...(task.contract.declared_scope.authorized_inventory_pins ?? [])].map((pin) => pin.root_id));
  const maxRankedCandidates = Math.min(64, Math.max(48, input.budget.page_budget * 2));
  const infos: CandidatePayloadInfo[] = [];
  let remainingCandidateBytes = Math.max(0, meter.bytes - allValues.length * 8);
  let acceptingSourceRank = 0;
  let accessPos = 0;
  for (const value of allValues) {
    if (!value.accepting || value.state.target.kind !== "source_evidence") continue;
    const t = value.state.target;
    const rank = acceptingSourceRank;
    acceptingSourceRank += 1;
    if (rank >= maxRankedCandidates && !referencedRootIds.has(t.root_id)) continue;
    const candidateId = `cand-${accessPos}`;
    const range = input.readers.sourceRootPayloadRange?.(t);
    const facts = state.source_facts?.get(sourceFactKey(t));
    const reuseFacts = facts?.content !== undefined && range === undefined;
    let preview = facts?.content ?? "";
    let startByte = range?.start_byte ?? (reuseFacts ? (facts.content_start ?? 0) : 0);
    let contentComplete = reuseFacts ? (facts.content_complete ?? true) : true;
    let originalComplete = reuseFacts ? (facts.original_complete ?? true) : true;
    let retainedExtent: "body" | "excerpt" | "gist" = reuseFacts ? (facts.retained_extent ?? "body") : "body";
    let candMeta = facts === undefined ? undefined : sourceMetadataFrom(facts, input.as_of, t.root_kind);
    let calledSourceRoot = false;
    let sourceRootUsablePage = false;

    if (input.readers.sourceRoot !== undefined && !reuseFacts) {
      if (remainingCandidateBytes <= 128) break;
      calledSourceRoot = true;
      try {
        const isReferenced = referencedRootIds.has(t.root_id);
        const rawByteLimit = range !== undefined
          ? Math.max(1, range.end_byte - range.start_byte)
          : Math.min(isReferenced ? 16_384 : 8_192, budget.max_total_tokens, budget.max_encoded_bytes);
        const byteLimit = Math.min(rawByteLimit, remainingCandidateBytes - 128);
        const page = input.readers.sourceRoot({
          purpose: "payload", workspaceId: input.workspace_id, rootKind: t.root_kind, rootId: t.root_id,
          revision: t.source_version, digest: t.content_digest, evidenceObjectId: t.evidence_object_id,
          offset: startByte, byteLimit, nativeByteLimit: remainingCandidateBytes - 128, workLimit: meter.work
        });
        const work = Math.max(1, page.nativeWork ?? page.rowsRead);
        cost.add("payload", { native_visits: work, native_rows: page.rowsRead, native_bytes: page.bytesRead });
        meter.charge(work, 0, "task-evidence candidate read");
        if (!page.unavailable && page.row?.content !== undefined && page.row.workspace_id === t.workspace_id
          && page.row.root_id === t.root_id && page.row.revision === t.source_version && page.row.digest === t.content_digest) {
          preview = page.row.content;
          startByte = page.row.content_start ?? startByte;
          contentComplete = page.resourceLimited !== true && page.row.content_complete !== false;
          originalComplete = page.row.original_complete ?? true;
          retainedExtent = page.row.retained_extent === "excerpt" || page.row.retained_extent === "gist" ? page.row.retained_extent : "body";
          candMeta = { ...candMeta, ...sourceMetadataFrom(page.row, input.as_of, t.root_kind) };
          sourceRootUsablePage = page.resourceLimited !== true && page.row !== null;
        }
      } catch (err) {
        if (!(err instanceof SourceSemanticResourceExhausted)) throw err;
        break;
      }
    }
    const infoBytes = candidatePayloadBytes({ preview, ...(candMeta === undefined ? {} : { metadata: candMeta }) });
    if (infoBytes > remainingCandidateBytes) {
      if (remainingCandidateBytes <= 128) break;
      continue;
    }
    remainingCandidateBytes -= infoBytes;
    const endByte = startByte + Buffer.byteLength(preview, "utf8");
    const usableCoverage = reuseFacts
      ? endByte > startByte
      : (calledSourceRoot ? (sourceRootUsablePage && endByte > startByte) : false);
    const intervals = [{ workspace_id: t.workspace_id, root_id: t.root_id, source_version: t.source_version, content_digest: t.content_digest, start_byte: startByte, end_byte: endByte }];
    const obligationIds = collectCandidateObligationIds({
      intervals, workspaceId: input.workspace_id, taskEvidence: task
    });
    const info: CandidatePayloadInfo = {
      candidate: {
        candidate_id: candidateId, root_id: t.root_id, source_version: t.source_version, content_digest: t.content_digest,
        intervals, unlocked_component_ids: [], obligation_ids: obligationIds, access_position: rank * 2
      },
      value, preview, start_byte: startByte, end_byte: endByte, retained_extent: retainedExtent,
      content_complete: contentComplete, original_complete: originalComplete, usable_coverage: usableCoverage,
      ...(candMeta === undefined ? {} : { metadata: candMeta })
    };
    infos.push(info);
    const required = operands.get(versionedPinKey(t));
    if (usableCoverage && required !== undefined) {
      const witnessBase = { ...info, entry: sourceIndexEntry({ ...t, association_milligrades: value.milligrades ?? 1000 }) };
      const seen = new Set([slotWindowKey(witnessBase, false)]);
      for (const window of witnessSlotVariants(witnessBase, required, false)) {
        const key = slotWindowKey(window, false);
        if (seen.has(key)) continue;
        const windowBytes = candidatePayloadBytes(window);
        if (windowBytes > remainingCandidateBytes) break;
        seen.add(key);
        remainingCandidateBytes -= windowBytes;
        const windowIntervals = [{ ...intervals[0]!, start_byte: window.start_byte, end_byte: window.end_byte }];
        infos.push({
          ...info, preview: window.preview, start_byte: window.start_byte, end_byte: window.end_byte,
          content_complete: window.content_complete, witness_window: true,
          candidate: { ...info.candidate, candidate_id: `${candidateId}-witness-${seen.size}`, intervals: windowIntervals, access_position: rank * 2 + 1,
            obligation_ids: collectCandidateObligationIds({ intervals: windowIntervals, workspaceId: input.workspace_id, taskEvidence: task }) }
        });
      }
    }
    accessPos += 1;
  }
  return { infos, remainingCandidateBytes };
}

function buildValidIncumbentIds(
  infos: readonly CandidatePayloadInfo[], maxSlots: number, maxBytes: number
): string[] {
  const picked: CandidatePayloadInfo[] = [];
  const roots = new Set<string>();
  for (const info of infos) {
    if (picked.length >= maxSlots) break;
    if (roots.has(info.candidate.root_id)) continue;
    const next = [...picked, info];
    const cands = next.map((x) => x.candidate);
    if (computeVersionedIntervalUnionBytes(cands) > maxBytes) break;
    picked.push(info);
    roots.add(info.candidate.root_id);
  }
  return picked.map((x) => x.candidate.candidate_id);
}

function checkRealEncoderFit(
  selected: readonly PackCandidatePassage[], infoById: ReadonlyMap<string, CandidatePayloadInfo>,
  input: ConditionalFieldRecallRequest, interpretation: QueryInterpretation,
  budget: Readonly<{ max_total_tokens: number; max_encoded_bytes: number }>,
  requestDigest: string, totalValues: number, packMeter: SourceSemanticResourceLedger
): boolean {
  if (selected.length === 0) return true;
  return withRecallScratch(packMeter, () => checkTrialEncoderFit(selected, infoById, input, interpretation,
    budget, requestDigest, totalValues, packMeter));
}

function checkTrialEncoderFit(
  selected: readonly PackCandidatePassage[], infoById: ReadonlyMap<string, CandidatePayloadInfo>,
  input: ConditionalFieldRecallRequest, interpretation: QueryInterpretation,
  budget: Readonly<{ max_total_tokens: number; max_encoded_bytes: number }>,
  requestDigest: string, totalValues: number, packMeter: SourceSemanticResourceLedger
): boolean {
  packMeter.charge(1, 384 + selected.length * 448, "recall selector trial index");
  const entries = selected.map((c) => {
    const info = infoById.get(c.candidate_id)!;
    const t = info.value.state.target;
    if (t.kind !== "source_evidence") throw new CoreError("VALIDATION", "expected source_evidence target");
    const baseEntry = sourceIndexEntry({
      workspace_id: t.workspace_id, root_kind: t.root_kind, root_id: t.root_id, source_version: t.source_version,
      content_digest: t.content_digest, evidence_object_id: t.evidence_object_id,
      association_milligrades: info.value.milligrades ?? 1000, hypothesis_id: info.value.state.hypothesis_id,
      program_state: info.value.state.program_state, time_state: info.value.state.time_state, output_binding: info.value.state.binding_context
    });
    return {
      ...baseEntry,
      target: sourceRecallTarget({
        workspace_id: t.workspace_id, root_kind: t.root_kind, root_id: t.root_id, source_version: t.source_version,
        content_digest: t.content_digest, evidence_object_id: t.evidence_object_id,
        span: { content_start: info.start_byte, content_end: info.end_byte, retained_extent: info.retained_extent, content_complete: info.content_complete, original_complete: info.original_complete }
      })
    };
  });
  const previews = new Map<string, string>();
  const trialMetadata: Record<string, RecallSourceMetadata> = {};
  entries.forEach((entry, i) => {
    const info = infoById.get(selected[i]!.candidate_id)!;
    const key = indexEntryCacheKey(entry);
    previews.set(key, info.preview);
    if (info.metadata !== undefined) trialMetadata[key] = info.metadata;
  });
  const trialContinuation: Continuation | null = entries.some((e) => e.target.kind === "source_evidence") ? {
    schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, continuation_id: "00000000-0000-4000-8000-000000000000",
    capability: `cap_${"0".repeat(32)}`, query_id: interpretation.query_id, snapshot_id: interpretation.snapshot_id,
    result_version: ORDINARY_NATIVE_FIELD_RESULT_VERSION, expires_at: input.expires_at, cursor: `p${totalValues}r1`,
    interpretation_id: interpretationIdentity({ interpretation_clock: input.interpretation_clock }),
    interpretation_clock: input.interpretation_clock,
    ...(input.authorized_scopes === undefined ? {} : { authorized_scopes: input.authorized_scopes }),
    ...(input.enumeration_policy === undefined ? {} : { enumeration_policy: input.enumeration_policy }),
    ...(input.result_kind_view === undefined ? {} : { result_kind_view: input.result_kind_view }),
    ...(input.protocol_version === undefined ? {} : { protocol_version: input.protocol_version }),
    ...(input.supported_result_kinds === undefined ? {} : { supported_result_kinds: input.supported_result_kinds }),
    ...(input.cap_contracts === undefined ? {} : { cap_contracts: input.cap_contracts }),
    ...(input.claim_demands === undefined ? {} : { claim_demands: input.claim_demands })
  } : null;
  const trialIndex: InformationIndex = {
    schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, query_id: interpretation.query_id, snapshot_id: interpretation.snapshot_id,
    result_version: ORDINARY_NATIVE_FIELD_RESULT_VERSION, as_of: input.as_of, entries,
    completeness: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, logical_index: "partial", observed_coverage: "partial", transport: "partial", payload: "complete", representation: "complete" },
    continuation: trialContinuation,
    representation: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, policy: "construct_index_then_page_then_payload", page_budget: entries.length, identity_tie_break: "serialization", ...(entries.length > 1 ? { disclosure_codec: "page_delta" as const } : {}) }
  };
  const framing = new RecallEnvelopeFraming(packMeter);
  const encoded = encodeIndexResults(trialIndex, previews, budget.max_total_tokens, trialMetadata, undefined, undefined,
    { dependency_byte_limit: 0, meter: packMeter });
  if (encoded.length !== entries.length) return false;
  for (let i = 0; i < encoded.length; i += 1) {
    const row = encoded[i]!;
    const info = infoById.get(selected[i]!.candidate_id)!;
    if (row.payload_available !== true || row.target.kind !== "source_evidence" || row.target.span === undefined) return false;
    if (row.target.span.content_start > info.start_byte || row.target.span.content_end < info.end_byte) return false;
  }
  const framed = frameEncodedIndex(trialIndex, encoded, packMeter);
  const wire = encodeRecallPageResponse({
    delivery_id: `delivery_${preparedDeliveryId(requestDigest, framed)}`, index: framed, results: encoded,
    active_constraints: input.governance?.constraints ?? [],
    active_constraints_count: input.governance?.total_count ?? null,
    active_constraints_completeness: input.governance?.completeness ?? "incomplete",
    degradation_reason: null
  }, packMeter);
  const passage = input.response_view === "passage" ? projectRecallPassageWithinAllowance(wire, undefined, packMeter) : undefined;
  const compact = input.response_view === "compact" ? projectCompactRecallWithinAllowance(wire, packMeter) : undefined;
  const targetPayload = compact ?? passage ?? wire;
  const worstCaseAnytime = {
    lower_bound_L: selected.length,
    upper_bound_U: Math.max(selected.length, totalValues),
    stop_reason: "budget_interrupted" as const,
    frontier_summary: { unsplit_nodes: totalValues, pruned_by_upper_bound: totalValues, pruned_by_shared_dominance: 0, max_frontier_ub: totalValues },
    encoder_fit_verified: false
  };
  const sessionStub = input.task_evidence === undefined ? undefined : initializeTaskObservationSession({
    maxObservationSteps: input.task_evidence.max_observation_steps,
    remainingWorkUnits: 0,
    finalizationReserve: 1,
    cancelled: false
  });
  const trial = input.task_evidence === undefined ? undefined : withRecallVerificationMeter(packMeter, (meter) => verifyDecodedDeliveryWithPlan({
    wire: passage ?? wire,
    ...(passage === undefined ? {} : { companion_wire: wire }),
    workspace_id: input.workspace_id,
    request_digest: requestDigest,
    snapshot_id: framed.snapshot_id,
    program_kind: input.enumeration_policy ?? "native_query",
    selector_mode: input.task_evidence!.mode,
    anytime_bounds: worstCaseAnytime,
    candidate_count: totalValues,
    selected_roots: selected.map((c) => c.root_id),
    task_evidence: { ...input.task_evidence!, ...(sessionStub === undefined ? {} : { session: sessionStub }) },
    stage_timings_ms: { compile_ms: 99999, acquire_ms: 99999, observe_ms: 99999, select_ms: 99999, encode_ms: 99999, verify_ms: 99999, total_ms: 599994 },
    meter,
    sizing_only: true,
    envelope: targetPayload,
    resource_vector: {
      wire_bytes: 0,
      max_encoded_bytes: budget.max_encoded_bytes, max_total_tokens: budget.max_total_tokens, max_total_tokens_unit: "utf8_bytes",
      page_budget: input.budget.page_budget, work_units_spent: 999999, memory_bytes_spent: 9999999, native_bytes_read: 9999999,
      provider_calls: 99, garden_enqueue: 0, open_actions_taken: 0
    }
  }));
  if (trial?.verification_refusal !== undefined) throw trial.verification_refusal;
  return trial?.receipt.within_wire_budget ?? framing.measure(targetPayload) <= budget.max_encoded_bytes;
}

/** Measures serialized TaskDeliveryReceipt overhead so page fitting reserves receipt headroom. */
export function measureTaskDeliveryReceiptOverhead(
  input: Pick<ConditionalFieldRecallRequest, "workspace_id" | "enumeration_policy" | "task_evidence" | "budget" | "response_view">,
  wire: SoulMemorySearchResponseWire,
  requestDigest: string,
  meter?: SourceSemanticResourceLedger
): number {
  if (input.task_evidence === undefined) return 0;
  const budget = deliveryBudgetOf(input);
  const receiptMeter = createRecallVerificationMeter(meter === undefined ? input.budget : {
    work_units: meter.work, memory_bytes: meter.bytes
  });
  try {
    receiptMeter.charge(1 + wire.results.length, 128 + wire.results.length * 8, "recall receipt headroom inputs");
    const verified = verifyDecodedDeliveryWithPlan({
      wire,
      workspace_id: input.workspace_id,
      request_digest: requestDigest,
      snapshot_id: wire.index?.snapshot_id ?? "snap_unknown",
      program_kind: input.enumeration_policy ?? "native_query",
      selector_mode: input.task_evidence.mode,
      anytime_bounds: {
        lower_bound_L: wire.results.length, upper_bound_U: Math.max(2, wire.results.length), stop_reason: "budget_interrupted",
        frontier_summary: { unsplit_nodes: 2, pruned_by_upper_bound: 2, pruned_by_shared_dominance: 0, max_frontier_ub: 2 },
        encoder_fit_verified: false
      },
      candidate_count: Math.max(2, wire.results.length),
      selected_roots: wire.results.flatMap((r) => (r.target.kind === "source_evidence" ? [r.target.root_id] : [])),
      task_evidence: {
        ...input.task_evidence,
        session: initializeTaskObservationSession({
          maxObservationSteps: input.task_evidence.max_observation_steps,
          remainingWorkUnits: 0,
          finalizationReserve: 1,
          cancelled: false
        })
      },
      stage_timings_ms: { compile_ms: 10, acquire_ms: 10, observe_ms: 10, select_ms: 10, encode_ms: 10, verify_ms: 10, total_ms: 60 },
      meter: receiptMeter,
      envelope: wire,
      resource_vector: {
        wire_bytes: 0,
        max_encoded_bytes: budget.max_encoded_bytes, max_total_tokens: budget.max_total_tokens, max_total_tokens_unit: "utf8_bytes",
        page_budget: input.budget.page_budget, work_units_spent: 100, memory_bytes_spent: 4096, native_bytes_read: 4096,
        provider_calls: 0, garden_enqueue: 0, open_actions_taken: 0
      }
    });
    if (verified.verification_refusal !== undefined) {
      throw verified.verification_refusal;
    }
    const baseBytes = new RecallEnvelopeFraming(receiptMeter).measure(wire);
    return Math.max(0, verified.receipt.resource_vector.wire_bytes - baseBytes);
  } finally {
    meter?.charge(receiptMeter.spentWork, 0, "receipt headroom measurement");
    if (meter !== undefined) meter.spentBytes += receiptMeter.spentBytes;
  }
}

function materializeOrderedValues(
  baseOrderedValues: Readonly<{ size: number; at(index: number): FieldValue | undefined }> | undefined, snapshot: FieldSnapshot
): FieldValue[] {
  if (baseOrderedValues === undefined) return [...snapshot.values];
  const out: FieldValue[] = [];
  for (let i = 0; i < baseOrderedValues.size; i += 1) {
    const val = baseOrderedValues.at(i);
    if (val !== undefined) out.push(val);
  }
  return out;
}

function arrayAccessor(values: readonly FieldValue[]): Readonly<{ size: number; at(index: number): FieldValue | undefined }> {
  return { size: values.length, at: (index) => values[index] };
}
