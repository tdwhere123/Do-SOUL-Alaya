import { performance } from "node:perf_hooks";
import {
  CONDITIONAL_FIELD_SCHEMA_VERSION,
  ORDINARY_NATIVE_FIELD_RESULT_VERSION,
  SourceSemanticResourceExhausted,
  SourceSemanticResourceLedger,
  indexEntryCacheKey,
  projectPassageRecallResponse,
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
  type SourceExposureDescriptor,
  type TaskDeliveryReceipt
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import { sourceFactKey } from "../conditional-field/engine/binding-environment.js";
import type { FieldEngineState } from "../conditional-field/engine/field-engine.js";
import { interpretationIdentity } from "../conditional-field/query/compile-query.js";
import { verifyDecodedDeliveryEvidence } from "../observation/delivery-receipt-verifier.js";
import { computeVersionedIntervalUnionBytes, selectJointIntervalUnionPack } from "../observation/interval-union-pack-selector.js";
import { reduceTaskEvidence } from "../observation/task-evidence-reducer.js";
import { preparedDeliveryId } from "./index-continuation.js";
import { sourceMetadataFrom } from "./index-payload.js";
import type { PassageItemEnrichment } from "./passage-match-enrichment.js";
import { RecallEnvelopeFraming } from "./recall-envelope-framing.js";
import { encodeIndexResults, encodeRecallPageResponse, frameEncodedIndex } from "./recall-page-encoding.js";
import { deliveryBudgetOf } from "./recall-page-fit.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import type { RequestActualCost, RequestCostLedger } from "./request-cost-ledger.js";

type TaskSelectionDiagnostics = Readonly<{
  anytime_bounds?: PackAnytimeBounds;
  candidate_count: number;
  selected_roots: readonly string[];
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
  metadata?: RecallSourceMetadata;
}>;

type CachedTaskSelection = Readonly<{
  ordered_values: Readonly<{ size: number; at(index: number): FieldValue | undefined }>;
  diagnostics: TaskSelectionDiagnostics;
  selected_candidate_ids: readonly string[];
  infos: readonly CandidatePayloadInfo[];
  task_evidence: RecallTaskEvidenceContext;
}>;

const SELECTION_BY_ORIGIN = new WeakMap<FieldEngineState, CachedTaskSelection>();
const SELECTION_BY_INDEX = new WeakMap<InformationIndex, TaskSelectionDiagnostics>();

/** Attaches and reconciles cached task selection diagnostics against the committed InformationIndex. */
export function recordIndexTaskSelection(index: InformationIndex, originState: FieldEngineState): void {
  const cached = SELECTION_BY_ORIGIN.get(originState);
  if (cached !== undefined) SELECTION_BY_INDEX.set(index, reconcileCommittedSelection(index, cached));
}

function reconcileCommittedSelection(index: InformationIndex, cached: CachedTaskSelection): TaskSelectionDiagnostics {
  const { diagnostics, infos, selected_candidate_ids, task_evidence } = cached;
  const infoById = new Map(infos.map((i) => [i.candidate.candidate_id, i]));
  const committedRoots = [...new Set(index.entries.flatMap((e) => (e.target.kind === "source_evidence" ? [e.target.root_id] : [])))];
  const committedSourceEntries = index.entries.filter((e) => e.target.kind === "source_evidence");
  const allIntact = committedSourceEntries.length === selected_candidate_ids.length && selected_candidate_ids.every((id) => {
    const info = infoById.get(id);
    if (info === undefined) return false;
    return committedSourceEntries.some((e) => {
      if (e.target.kind !== "source_evidence" || e.target.span === undefined) return false;
      const t = e.target;
      const cand = info.candidate;
      return t.root_id === cand.root_id && t.source_version === cand.source_version && t.content_digest === cand.content_digest &&
        t.span!.content_start <= info.start_byte && t.span!.content_end >= info.end_byte;
    });
  });
  if (allIntact && committedRoots.length === diagnostics.selected_roots.length) {
    return { ...diagnostics, selected_roots: committedRoots };
  }
  const committedIntervals: PhysicalByteInterval[] = committedSourceEntries.flatMap((e) => {
    if (e.target.kind !== "source_evidence" || e.target.span === undefined || e.target.span.content_end <= e.target.span.content_start) return [];
    const t = e.target;
    return [{
      workspace_id: t.workspace_id, root_id: t.root_id, source_version: t.source_version,
      content_digest: t.content_digest, start_byte: t.span!.content_start, end_byte: t.span!.content_end
    }];
  });
  const reduction = reduceTaskEvidence({
    contract: task_evidence.contract,
    observations: task_evidence.observations,
    equality_edges: task_evidence.equality_edges ?? [],
    difference_edges: task_evidence.difference_edges ?? [],
    guard_constraints: task_evidence.guard_constraints ?? [],
    ...(task_evidence.scope_certificate === undefined ? {} : { scope_certificate: task_evidence.scope_certificate }),
    delivered_intervals: committedIntervals
  });
  const rawMin = reduction.semantic_status === "model_conflict" ? 0 : reduction.observed_count_bounds.min;
  const recomputedL = task_evidence.contract.objective.kind === "at_least_k"
    ? Math.min(rawMin, task_evidence.contract.objective.threshold_k)
    : rawMin;
  const orig = diagnostics.anytime_bounds;
  return {
    ...diagnostics,
    selected_roots: committedRoots,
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
}>): Readonly<{ size: number; at(index: number): FieldValue | undefined }> | undefined {
  const { originState, state, input, interpretation, snapshot, baseOrderedValues, meter, cost } = params;
  if (input.task_evidence?.mode !== "select" || input.continuation != null || input.payload_continuation !== undefined) {
    return baseOrderedValues;
  }
  const existing = SELECTION_BY_ORIGIN.get(originState);
  if (existing !== undefined) return existing.ordered_values;

  const startedAt = performance.now();
  const allValues = materializeOrderedValues(baseOrderedValues, snapshot);
  const childMeter = new SourceSemanticResourceLedger({
    work_units: Math.max(0, meter.work - params.reserveWorkForFraming),
    memory_bytes: Math.max(0, meter.bytes)
  });
  try {
    const infos = buildCandidateInfos(allValues, state, input, childMeter, cost);
    if (infos.length === 0) {
      const diagnostics: TaskSelectionDiagnostics = { candidate_count: 0, selected_roots: [], select_ms: Math.max(0, performance.now() - startedAt) };
      const emptyOutcome: CachedTaskSelection = {
        ordered_values: arrayAccessor(allValues), diagnostics,
        selected_candidate_ids: [], infos: [], task_evidence: input.task_evidence
      };
      SELECTION_BY_ORIGIN.set(originState, emptyOutcome);
      return emptyOutcome.ordered_values;
    }
    const infoById = new Map(infos.map((i) => [i.candidate.candidate_id, i]));
    const budget = deliveryBudgetOf(input);
    const maxSlots = Math.max(1, input.budget.page_budget);
    const exposures: SourceExposureDescriptor[] = infos.flatMap((info) => {
      const t = info.value.state.target;
      return t.kind !== "source_evidence" || info.end_byte <= info.start_byte ? [] : [{
        workspace_id: t.workspace_id, root_id: t.root_id, source_version: t.source_version,
        content_digest: t.content_digest, start_byte: info.start_byte, end_byte: info.end_byte, text: info.preview
      }];
    });
    const fitPack = (selected: readonly PackCandidatePassage[], packMeter: SourceSemanticResourceLedger): boolean =>
      checkRealEncoderFit(selected, infoById, input, interpretation, budget, params.requestDigest, allValues.length, packMeter);
    const incumbentIds = buildValidIncumbentIds(infos, maxSlots, budget.max_total_tokens);
    const selection = selectJointIntervalUnionPack({
      candidates: infos.map((i) => i.candidate),
      max_slots: maxSlots,
      max_source_bytes: budget.max_total_tokens,
      ...(incumbentIds.length === 0 ? {} : { incumbent_candidate_ids: incumbentIds }),
      task_context: {
        contract: input.task_evidence.contract,
        observations: input.task_evidence.observations,
        ...(exposures.length === 0 ? {} : { exposures }),
        ...(input.task_evidence.equality_edges === undefined ? {} : { equality_edges: input.task_evidence.equality_edges }),
        ...(input.task_evidence.difference_edges === undefined ? {} : { difference_edges: input.task_evidence.difference_edges }),
        ...(input.task_evidence.guard_constraints === undefined ? {} : { guard_constraints: input.task_evidence.guard_constraints }),
        ...(input.task_evidence.scope_certificate === undefined ? {} : { scope_certificate: input.task_evidence.scope_certificate })
      },
      fit_pack: fitPack,
      meter: childMeter,
      ...(input.cancelled === true ? { cancelled: () => true } : {})
    });
    const cachedInfos = infos.map((info) => {
      const win = selection.projected_windows?.[info.candidate.candidate_id];
      if (win === undefined || win.fragments.length === 0) return info;
      const winStart = win.fragments[0]!.start_byte, winEnd = win.fragments[win.fragments.length - 1]!.end_byte;
      if (winStart <= info.start_byte && winEnd >= info.end_byte) return info;
      const preview = winStart >= info.start_byte && winEnd <= info.end_byte
        ? Buffer.from(info.preview, "utf8").subarray(winStart - info.start_byte, winEnd - info.start_byte).toString("utf8")
        : win.text;
      return { ...info, start_byte: winStart, end_byte: winEnd, preview, content_complete: false };
    });
    const selectedSet = new Set(selection.selected_candidate_ids.map((id) => infoById.get(id)!.value));
    const selectedFirst = selection.selected_candidate_ids.map((id) => infoById.get(id)!.value);
    const reordered = [...selectedFirst, ...allValues.filter((v) => !selectedSet.has(v))];
    const outcome: CachedTaskSelection = {
      ordered_values: arrayAccessor(reordered),
      diagnostics: {
        ...(selection.anytime_bounds === undefined ? {} : { anytime_bounds: selection.anytime_bounds }),
        candidate_count: infos.length, selected_roots: selection.selected_roots, select_ms: Math.max(0, performance.now() - startedAt)
      },
      selected_candidate_ids: selection.selected_candidate_ids, infos: cachedInfos, task_evidence: input.task_evidence
    };
    SELECTION_BY_ORIGIN.set(originState, outcome);
    return outcome.ordered_values;
  } finally {
    const spentWork = Math.min(meter.work, childMeter.spentWork);
    const spentBytes = Math.min(meter.bytes, childMeter.spentBytes);
    if (spentWork > 0 || spentBytes > 0) meter.charge(spentWork, spentBytes, "task-evidence selection");
  }
}

/** Verifies the final encoded wire/passage response and builds TaskDeliveryReceipt. */
export function buildTaskDeliveryReceiptForExecution(params: Readonly<{
  input: ConditionalFieldRecallRequest;
  index: InformationIndex;
  selectionIndex?: InformationIndex;
  priorReceipt?: TaskDeliveryReceipt;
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
  requestDigest: string;
  programKind: string;
}>): TaskDeliveryReceipt | undefined {
  const { input, index, previews, metadata, governance, memberIndex, actual } = params;
  if (input.task_evidence === undefined) return undefined;

  const encodeStartedAt = performance.now();
  const budget = deliveryBudgetOf(input);
  const deliveryId = params.deliveryId !== undefined
    ? (params.deliveryId.startsWith("delivery_") ? params.deliveryId : `delivery_${params.deliveryId}`)
    : `delivery_${params.requestDigest.slice(0, 16)}`;
  const results = encodeIndexResults(index, previews, budget.max_total_tokens, metadata);
  const framedIndex = frameEncodedIndex(index, results);
  const wire = encodeRecallPageResponse({
    delivery_id: deliveryId, index: framedIndex, results,
    active_constraints: governance?.constraints ?? input.governance?.constraints ?? [],
    active_constraints_count: governance?.total_count ?? input.governance?.total_count ?? null,
    active_constraints_completeness: governance?.completeness ?? input.governance?.completeness ?? "incomplete",
    degradation_reason: null, ...(memberIndex === undefined || memberIndex.length === 0 ? {} : { member_index: memberIndex })
  });
  const projectionOpts: ProjectPassageRecallOptions = {
    ...(params.continuityByLabel === undefined ? {} : { continuityByLabel: params.continuityByLabel }),
    ...(params.directoryAttributionByLabel === undefined ? {} : { directoryAttributionByLabel: params.directoryAttributionByLabel }),
    ...(params.passageEnrichment === undefined ? {} : { enrichmentByEntryKey: params.passageEnrichment })
  };
  const passage = input.response_view === "passage"
    ? projectPassageRecallResponse(wire, projectionOpts)
    : undefined;
  const encodeMs = Math.max(0, performance.now() - encodeStartedAt) + (actual?.phases.payload.inclusive_ms ?? 0);
  const sel = SELECTION_BY_INDEX.get(params.selectionIndex ?? index) ?? (params.priorReceipt === undefined ? undefined : {
    ...(params.priorReceipt.anytime_bounds === undefined ? {} : { anytime_bounds: params.priorReceipt.anytime_bounds }),
    candidate_count: params.priorReceipt.candidate_count, selected_roots: params.priorReceipt.selected_roots, select_ms: params.priorReceipt.stage_timings_ms.select_ms
  });
  const sourceRoots = [...new Set(index.entries.flatMap((e) => (e.target.kind === "source_evidence" ? [e.target.root_id] : [])))];
  const stageTimingsMs: DeliveryStageTimingsMs = {
    compile_ms: actual?.phases.compile.inclusive_ms ?? 0, acquire_ms: actual?.phases.acquire?.inclusive_ms ?? 0,
    observe_ms: actual?.phases.observe.inclusive_ms ?? 0, select_ms: sel?.select_ms ?? 0, encode_ms: encodeMs, verify_ms: 0, total_ms: 0
  };
  const fallbackPhaseWork = actual === undefined ? 0 : Object.values(actual.phases).reduce((sum, ph) => sum + (ph?.budget_work ?? 0), 0);
  const workUnitsSpent = params.authoritativeBudgetWork ?? params.priorReceipt?.resource_vector.work_units_spent ?? fallbackPhaseWork;
  return verifyDecodedDeliveryEvidence({
    wire: passage ?? wire,
    ...(passage === undefined ? {} : { companion_wire: wire, companion_projection_options: projectionOpts }),
    workspace_id: input.workspace_id, request_digest: params.requestDigest, snapshot_id: index.snapshot_id,
    program_kind: params.programKind, selector_mode: input.task_evidence.mode,
    ...(sel?.anytime_bounds === undefined ? {} : { anytime_bounds: sel.anytime_bounds }),
    candidate_count: sel?.candidate_count ?? index.entries.length, selected_roots: sel?.selected_roots ?? sourceRoots,
    task_evidence: input.task_evidence, stage_timings_ms: stageTimingsMs,
    resource_vector: {
      max_encoded_bytes: budget.max_encoded_bytes, max_total_tokens: budget.max_total_tokens, max_total_tokens_unit: "utf8_bytes",
      page_budget: input.budget.page_budget, work_units_spent: Math.max(0, Math.trunc(workUnitsSpent)),
      memory_bytes_spent: Math.max(0, Math.trunc(actual?.charged_retained_bytes ?? 0)), native_bytes_read: Math.max(0, Math.trunc(actual?.native_bytes ?? 0)),
      provider_calls: input.prepared_query?.receipt.external_api_attempts === null ? null : Math.max(0, input.prepared_query?.receipt.external_api_attempts ?? 0),
      garden_enqueue: 0, open_actions_taken: input.task_evidence.session?.steps_taken ?? 0
    }
  });
}

function buildCandidateInfos(
  allValues: readonly FieldValue[],
  state: FieldEngineState,
  input: ConditionalFieldRecallRequest,
  meter: SourceSemanticResourceLedger,
  cost: RequestCostLedger
): CandidatePayloadInfo[] {
  const budget = deliveryBudgetOf(input);
  const infos: CandidatePayloadInfo[] = [];
  let accessPos = 0;
  for (const value of allValues) {
    if (!value.accepting || value.state.target.kind !== "source_evidence") continue;
    const t = value.state.target;
    const candidateId = `cand-${accessPos}`;
    const range = input.readers.sourceRootPayloadRange?.(t);
    const facts = state.source_facts?.get(sourceFactKey(t));
    let preview = facts?.content ?? "";
    let startByte = range?.start_byte ?? 0;
    let contentComplete = true;
    let originalComplete = true;
    let retainedExtent: "body" | "excerpt" | "gist" = "body";
    let candMeta = facts === undefined ? undefined : sourceMetadataFrom(facts, input.as_of, t.root_kind);

    if (input.readers.sourceRoot !== undefined) {
      try {
        const byteLimit = range !== undefined ? Math.max(1, range.end_byte - range.start_byte) : Math.min(65_536, budget.max_encoded_bytes);
        const page = input.readers.sourceRoot({
          purpose: "payload", workspaceId: input.workspace_id, rootKind: t.root_kind, rootId: t.root_id,
          revision: t.source_version, digest: t.content_digest, evidenceObjectId: t.evidence_object_id,
          offset: startByte, byteLimit, nativeByteLimit: meter.bytes, workLimit: meter.work
        });
        const work = Math.max(1, page.nativeWork ?? page.rowsRead);
        cost.add("payload", { native_visits: work, native_rows: page.rowsRead, native_bytes: page.bytesRead });
        meter.charge(work, 0, "task-evidence candidate read");
        if (!page.unavailable && page.row?.content !== undefined) {
          preview = page.row.content;
          startByte = page.row.content_start ?? startByte;
          contentComplete = page.resourceLimited !== true && page.row.content_complete !== false;
          originalComplete = page.row.original_complete ?? true;
          retainedExtent = page.row.retained_extent === "excerpt" || page.row.retained_extent === "gist" ? page.row.retained_extent : "body";
          candMeta = { ...candMeta, ...sourceMetadataFrom(page.row, input.as_of, t.root_kind) };
        }
      } catch (err) {
        if (!(err instanceof SourceSemanticResourceExhausted)) throw err;
        break;
      }
    }
    const endByte = startByte + Buffer.byteLength(preview, "utf8");
    infos.push({
      candidate: {
        candidate_id: candidateId, root_id: t.root_id, source_version: t.source_version, content_digest: t.content_digest,
        intervals: [{ workspace_id: t.workspace_id, root_id: t.root_id, source_version: t.source_version, content_digest: t.content_digest, start_byte: startByte, end_byte: endByte }],
        unlocked_component_ids: [], obligation_ids: [], access_position: accessPos
      },
      value, preview, start_byte: startByte, end_byte: endByte, retained_extent: retainedExtent,
      content_complete: contentComplete, original_complete: originalComplete,
      ...(candMeta === undefined ? {} : { metadata: candMeta })
    });
    accessPos += 1;
  }
  return infos;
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
  const entries = selected.map((c) => {
    const info = infoById.get(c.candidate_id)!;
    const t = info.value.state.target;
    if (t.kind !== "source_evidence") throw new CoreError("VALIDATION", "expected source_evidence target");
    const spanStart = c.intervals[0]!.start_byte, spanEnd = c.intervals[c.intervals.length - 1]!.end_byte;
    const narrowed = spanStart > info.start_byte || spanEnd < info.end_byte;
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
        span: { content_start: spanStart, content_end: spanEnd, retained_extent: info.retained_extent, content_complete: narrowed ? false : info.content_complete, original_complete: info.original_complete }
      })
    };
  });
  const previews = new Map<string, string>();
  const trialMetadata: Record<string, RecallSourceMetadata> = {};
  entries.forEach((entry, i) => {
    const c = selected[i]!;
    const info = infoById.get(c.candidate_id)!;
    const spanStart = c.intervals[0]!.start_byte, spanEnd = c.intervals[c.intervals.length - 1]!.end_byte;
    const preview = (spanStart > info.start_byte || spanEnd < info.end_byte) && spanStart >= info.start_byte && spanEnd <= info.end_byte
      ? Buffer.from(info.preview, "utf8").subarray(spanStart - info.start_byte, spanEnd - info.start_byte).toString("utf8")
      : info.preview;
    const key = indexEntryCacheKey(entry);
    previews.set(key, preview);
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
  framing.begin();
  entries.forEach(() => framing.entry());
  const encoded = encodeIndexResults(trialIndex, previews, budget.max_total_tokens, trialMetadata, undefined, undefined, { dependency_byte_limit: 0 });
  if (encoded.length !== entries.length) return false;
  for (let i = 0; i < encoded.length; i += 1) {
    const row = encoded[i]!;
    const c = selected[i]!;
    const spanStart = c.intervals[0]!.start_byte, spanEnd = c.intervals[c.intervals.length - 1]!.end_byte;
    if (row.payload_available !== true || row.target.kind !== "source_evidence" || row.target.span === undefined) return false;
    if (row.target.span.content_start > spanStart || row.target.span.content_end < spanEnd) return false;
  }
  const framed = frameEncodedIndex(trialIndex, encoded);
  framing.enterCodec();
  const wire = encodeRecallPageResponse({
    delivery_id: `delivery_${preparedDeliveryId(requestDigest, framed)}`, index: framed, results: encoded,
    active_constraints: input.governance?.constraints ?? [],
    active_constraints_count: input.governance?.total_count ?? null,
    active_constraints_completeness: input.governance?.completeness ?? "incomplete",
    degradation_reason: null
  });
  const wireBytes = framing.measure(wire);
  if (wireBytes > budget.max_encoded_bytes) return false;
  if (input.response_view !== "passage") return true;
  framing.enterCodec();
  const passage = projectPassageRecallResponse(wire);
  return framing.measure(passage) - wireBytes <= budget.max_encoded_bytes;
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
