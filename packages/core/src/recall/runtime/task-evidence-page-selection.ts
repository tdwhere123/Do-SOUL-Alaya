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
  type DeliveryStageTimingsMs,
  type FieldSnapshot,
  type FieldValue,
  type InformationIndex,
  type PackAnytimeBounds,
  type PackCandidatePassage,
  type PackSelectionResult,
  type QueryInterpretation,
  type RecallMemberIndexLine,
  type TaskDeliveryReceipt
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import { sourceFactKey } from "../conditional-field/engine/binding-environment.js";
import type { FieldEngineState } from "../conditional-field/engine/field-engine.js";
import { verifyDecodedDeliveryEvidence } from "../observation/delivery-receipt-verifier.js";
import {
  computeVersionedIntervalUnionBytes,
  selectJointIntervalUnionPack
} from "../observation/interval-union-pack-selector.js";
import type { PassageItemEnrichment } from "./passage-match-enrichment.js";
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

const SELECTION_BY_ORIGIN = new WeakMap<FieldEngineState, Readonly<{
  ordered_values: Readonly<{ size: number; at(index: number): FieldValue | undefined }>;
  diagnostics: TaskSelectionDiagnostics;
}>>();
const SELECTION_BY_INDEX = new WeakMap<InformationIndex, TaskSelectionDiagnostics>();

export function recordIndexTaskSelection(index: InformationIndex, originState: FieldEngineState): void {
  const cached = SELECTION_BY_ORIGIN.get(originState);
  if (cached !== undefined) SELECTION_BY_INDEX.set(index, cached.diagnostics);
}

function getIndexTaskSelection(index: InformationIndex): TaskSelectionDiagnostics | undefined {
  return SELECTION_BY_INDEX.get(index);
}

/** Selects and reorders source candidates for Page 1 using selectJointIntervalUnionPack when mode === "select". */
export function selectTaskEvidencePageOrder(params: Readonly<{
  originState: FieldEngineState;
  state: FieldEngineState;
  input: ConditionalFieldRecallRequest;
  interpretation: QueryInterpretation;
  snapshot: FieldSnapshot;
  baseOrderedValues: Readonly<{ size: number; at(index: number): FieldValue | undefined }> | undefined;
  cost: RequestCostLedger;
}>): Readonly<{ size: number; at(index: number): FieldValue | undefined }> | undefined {
  const { originState, state, input, interpretation, snapshot, baseOrderedValues, cost } = params;
  if (input.task_evidence?.mode !== "select" || input.continuation != null || input.payload_continuation !== undefined) {
    return baseOrderedValues;
  }
  const existing = SELECTION_BY_ORIGIN.get(originState);
  if (existing !== undefined) return existing.ordered_values;

  const startedAt = performance.now();
  const allValues = materializeOrderedValues(baseOrderedValues, snapshot);
  const meter = new SourceSemanticResourceLedger({
    work_units: Math.max(0, state.remaining_exploration + state.remaining_reserve),
    memory_bytes: Math.max(0, state.remaining_memory_bytes)
  });
  const infos = buildCandidateInfos(allValues, state, input, meter, cost);
  if (infos.length === 0) {
    const emptyDiag: TaskSelectionDiagnostics = { candidate_count: 0, selected_roots: [], select_ms: Math.max(0, performance.now() - startedAt) };
    const result = { ordered_values: arrayAccessor(allValues), diagnostics: emptyDiag };
    SELECTION_BY_ORIGIN.set(originState, result);
    return result.ordered_values;
  }

  const infoById = new Map(infos.map((i) => [i.candidate.candidate_id, i]));
  const budget = deliveryBudgetOf(input);
  const maxSlots = Math.max(1, input.budget.page_budget);
  const fitPack = (selected: readonly PackCandidatePassage[]): boolean =>
    checkRealEncoderFit(selected, infoById, input, interpretation, budget);
  const incumbentIds = buildValidIncumbentIds(infos, maxSlots, budget.max_total_tokens, fitPack);

  const workBeforeSelect = meter.work;
  let selection: PackSelectionResult;
  try {
    selection = selectJointIntervalUnionPack({
      candidates: infos.map((i) => i.candidate),
      max_slots: maxSlots,
      max_source_bytes: budget.max_total_tokens,
      ...(incumbentIds.length === 0 ? {} : { incumbent_candidate_ids: incumbentIds }),
      task_context: {
        contract: input.task_evidence.contract,
        observations: input.task_evidence.observations,
        ...(input.task_evidence.equality_edges === undefined ? {} : { equality_edges: input.task_evidence.equality_edges }),
        ...(input.task_evidence.difference_edges === undefined ? {} : { difference_edges: input.task_evidence.difference_edges }),
        ...(input.task_evidence.guard_constraints === undefined ? {} : { guard_constraints: input.task_evidence.guard_constraints }),
        ...(input.task_evidence.scope_certificate === undefined ? {} : { scope_certificate: input.task_evidence.scope_certificate })
      },
      fit_pack: fitPack,
      meter,
      ...(input.cancelled === true ? { cancelled: () => true } : {})
    });
  } finally {
    const selectWork = Math.max(0, workBeforeSelect - meter.work);
    if (selectWork > 0) cost.add("index", { budget_work: selectWork });
  }

  const selectedSet = new Set(selection.selected_candidate_ids.map((id) => infoById.get(id)!.value));
  const selectedFirst = selection.selected_candidate_ids.map((id) => infoById.get(id)!.value);
  const reordered = [...selectedFirst, ...allValues.filter((v) => !selectedSet.has(v))];
  const diagnostics: TaskSelectionDiagnostics = {
    ...(selection.anytime_bounds === undefined ? {} : { anytime_bounds: selection.anytime_bounds }),
    candidate_count: infos.length,
    selected_roots: selection.selected_roots,
    select_ms: Math.max(0, performance.now() - startedAt)
  };
  const outcome = { ordered_values: arrayAccessor(reordered), diagnostics };
  SELECTION_BY_ORIGIN.set(originState, outcome);
  return outcome.ordered_values;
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
    delivery_id: deliveryId,
    index: framedIndex,
    results,
    active_constraints: governance?.constraints ?? input.governance?.constraints ?? [],
    active_constraints_count: governance?.total_count ?? input.governance?.total_count ?? null,
    active_constraints_completeness: governance?.completeness ?? input.governance?.completeness ?? "incomplete",
    degradation_reason: null,
    ...(memberIndex === undefined || memberIndex.length === 0 ? {} : { member_index: memberIndex })
  });
  const passage = input.response_view === "passage"
    ? projectPassageRecallResponse(wire, {
        ...(params.continuityByLabel === undefined ? {} : { continuityByLabel: params.continuityByLabel }),
        ...(params.directoryAttributionByLabel === undefined ? {} : { directoryAttributionByLabel: params.directoryAttributionByLabel }),
        ...(params.passageEnrichment === undefined ? {} : { enrichmentByEntryKey: params.passageEnrichment })
      })
    : undefined;
  const encodeMs = Math.max(0, performance.now() - encodeStartedAt) + (actual?.phases.payload.inclusive_ms ?? 0);

  const sel = getIndexTaskSelection(params.selectionIndex ?? index) ?? (params.priorReceipt === undefined ? undefined : {
    ...(params.priorReceipt.anytime_bounds === undefined ? {} : { anytime_bounds: params.priorReceipt.anytime_bounds }),
    candidate_count: params.priorReceipt.candidate_count,
    selected_roots: params.priorReceipt.selected_roots,
    select_ms: params.priorReceipt.stage_timings_ms.select_ms
  });
  const sourceRoots = index.entries.flatMap((e) => (e.target.kind === "source_evidence" ? [e.target.root_id] : []));
  const stageTimingsMs: DeliveryStageTimingsMs = {
    compile_ms: actual?.phases.compile.inclusive_ms ?? 0,
    acquire_ms: actual?.phases.acquire?.inclusive_ms ?? 0,
    observe_ms: actual?.phases.observe.inclusive_ms ?? 0,
    select_ms: sel?.select_ms ?? 0,
    encode_ms: encodeMs,
    verify_ms: 0,
    total_ms: 0
  };
  const workSpent = actual === undefined ? 0 : Object.values(actual.phases).reduce((sum, ph) => sum + (ph?.budget_work ?? 0), 0);
  return verifyDecodedDeliveryEvidence({
    wire: passage ?? wire,
    ...(passage === undefined ? {} : { companion_wire: wire }),
    workspace_id: input.workspace_id,
    request_digest: params.requestDigest,
    snapshot_id: index.snapshot_id,
    program_kind: params.programKind,
    selector_mode: input.task_evidence.mode,
    ...(sel?.anytime_bounds === undefined ? {} : { anytime_bounds: sel.anytime_bounds }),
    candidate_count: sel?.candidate_count ?? index.entries.length,
    selected_roots: sel?.selected_roots ?? [...new Set(sourceRoots)],
    task_evidence: input.task_evidence,
    stage_timings_ms: stageTimingsMs,
    resource_vector: {
      max_encoded_bytes: budget.max_encoded_bytes,
      max_total_tokens: budget.max_total_tokens,
      max_total_tokens_unit: "utf8_bytes",
      page_budget: input.budget.page_budget,
      work_units_spent: Math.max(0, Math.trunc(workSpent)),
      memory_bytes_spent: Math.max(0, Math.trunc(actual?.charged_retained_bytes ?? 0)),
      native_bytes_read: Math.max(0, Math.trunc(actual?.native_bytes ?? 0)),
      provider_calls: 0,
      garden_enqueue: 0,
      open_actions_taken: input.task_evidence.session?.steps_taken ?? 0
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
    let preview = state.source_facts?.get(sourceFactKey(t))?.content ?? "";
    let startByte = range?.start_byte ?? 0;
    let contentComplete = true;
    let originalComplete = true;
    let retainedExtent: "body" | "excerpt" | "gist" = "body";

    if (input.readers.sourceRoot !== undefined) {
      try {
        const byteLimit = range !== undefined ? Math.max(1, range.end_byte - range.start_byte) : Math.min(65_536, budget.max_encoded_bytes);
        const page = input.readers.sourceRoot({
          purpose: "payload",
          workspaceId: input.workspace_id,
          rootKind: t.root_kind,
          rootId: t.root_id,
          revision: t.source_version,
          digest: t.content_digest,
          evidenceObjectId: t.evidence_object_id,
          offset: startByte,
          byteLimit,
          nativeByteLimit: meter.bytes,
          workLimit: meter.work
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
        }
      } catch (err) {
        if (!(err instanceof SourceSemanticResourceExhausted)) throw err;
        break;
      }
    }

    const endByte = startByte + Buffer.byteLength(preview, "utf8");
    infos.push({
      candidate: {
        candidate_id: candidateId,
        root_id: t.root_id,
        source_version: t.source_version,
        content_digest: t.content_digest,
        intervals: [{
          workspace_id: t.workspace_id, root_id: t.root_id,
          source_version: t.source_version, content_digest: t.content_digest,
          start_byte: startByte, end_byte: endByte
        }],
        unlocked_component_ids: [],
        obligation_ids: [],
        access_position: accessPos
      },
      value,
      preview,
      start_byte: startByte,
      end_byte: endByte,
      retained_extent: retainedExtent,
      content_complete: contentComplete,
      original_complete: originalComplete
    });
    accessPos += 1;
  }
  return infos;
}

function buildValidIncumbentIds(
  infos: readonly CandidatePayloadInfo[],
  maxSlots: number,
  maxBytes: number,
  fitPack: (selected: readonly PackCandidatePassage[]) => boolean
): string[] {
  const picked: CandidatePayloadInfo[] = [];
  const roots = new Set<string>();
  for (const info of infos) {
    if (picked.length >= maxSlots) break;
    if (roots.has(info.candidate.root_id)) continue;
    const next = [...picked, info];
    const cands = next.map((x) => x.candidate);
    if (computeVersionedIntervalUnionBytes(cands) > maxBytes || !fitPack(cands)) break;
    picked.push(info);
    roots.add(info.candidate.root_id);
  }
  return picked.map((x) => x.candidate.candidate_id);
}

function checkRealEncoderFit(
  selected: readonly PackCandidatePassage[],
  infoById: ReadonlyMap<string, CandidatePayloadInfo>,
  input: ConditionalFieldRecallRequest,
  interpretation: QueryInterpretation,
  budget: Readonly<{ max_total_tokens: number; max_encoded_bytes: number }>
): boolean {
  if (selected.length === 0) return true;
  const entries = selected.map((c) => {
    const info = infoById.get(c.candidate_id)!;
    const t = info.value.state.target;
    if (t.kind !== "source_evidence") throw new CoreError("VALIDATION", "expected source_evidence target");
    const baseEntry = sourceIndexEntry({
      workspace_id: t.workspace_id,
      root_kind: t.root_kind,
      root_id: t.root_id,
      source_version: t.source_version,
      content_digest: t.content_digest,
      evidence_object_id: t.evidence_object_id,
      association_milligrades: info.value.milligrades ?? 1000,
      hypothesis_id: info.value.state.hypothesis_id,
      program_state: info.value.state.program_state,
      time_state: info.value.state.time_state,
      output_binding: info.value.state.binding_context
    });
    return {
      ...baseEntry,
      target: sourceRecallTarget({
        workspace_id: t.workspace_id,
        root_kind: t.root_kind,
        root_id: t.root_id,
        source_version: t.source_version,
        content_digest: t.content_digest,
        evidence_object_id: t.evidence_object_id,
        span: {
          content_start: info.start_byte,
          content_end: info.end_byte,
          retained_extent: info.retained_extent,
          content_complete: info.content_complete,
          original_complete: info.original_complete
        }
      })
    };
  });
  const previews = new Map<string, string>();
  entries.forEach((entry, i) => {
    previews.set(indexEntryCacheKey(entry), infoById.get(selected[i]!.candidate_id)!.preview);
  });
  const trialIndex: InformationIndex = {
    schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
    query_id: interpretation.query_id,
    snapshot_id: interpretation.snapshot_id,
    result_version: ORDINARY_NATIVE_FIELD_RESULT_VERSION,
    as_of: input.as_of,
    entries,
    completeness: {
      schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
      logical_index: "partial",
      observed_coverage: "partial",
      transport: "partial",
      payload: "complete",
      representation: "complete"
    },
    continuation: null,
    representation: {
      schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
      policy: "construct_index_then_page_then_payload",
      page_budget: entries.length,
      identity_tie_break: "serialization",
      ...(entries.length > 1 ? { disclosure_codec: "page_delta" as const } : {})
    }
  };
  const encoded = encodeIndexResults(trialIndex, previews, budget.max_total_tokens, {});
  if (encoded.length !== entries.length) return false;
  for (let i = 0; i < encoded.length; i += 1) {
    const row = encoded[i]!;
    const info = infoById.get(selected[i]!.candidate_id)!;
    if (row.payload_available !== true || row.target.kind !== "source_evidence" || row.target.span === undefined) return false;
    if (row.target.span.content_start > info.start_byte || row.target.span.content_end < info.end_byte) return false;
  }
  const wire = encodeRecallPageResponse({
    delivery_id: "delivery_pack_fit",
    index: frameEncodedIndex(trialIndex, encoded),
    results: encoded,
    active_constraints: input.governance?.constraints ?? [],
    active_constraints_count: input.governance?.total_count ?? null,
    active_constraints_completeness: input.governance?.completeness ?? "incomplete",
    degradation_reason: null
  });
  if (Buffer.byteLength(JSON.stringify(wire), "utf8") > budget.max_encoded_bytes) return false;
  if (input.response_view === "passage") {
    return Buffer.byteLength(JSON.stringify(projectPassageRecallResponse(wire)), "utf8") <= budget.max_encoded_bytes;
  }
  return true;
}

function materializeOrderedValues(
  baseOrderedValues: Readonly<{ size: number; at(index: number): FieldValue | undefined }> | undefined,
  snapshot: FieldSnapshot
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
