import { performance } from "node:perf_hooks";
import {
  SourceSemanticResourceLedger,
  indexEntryCacheKey,
  projectPassageRecallResponse,
  renderPassageRecallText,
  sourceRecallTarget,
  type BoundedActiveConstraintsResult,
  type DeliveryStageTimingsMs,
  type IndexEntry,
  type InformationIndex,
  type PackCandidatePassage,
  type ProjectPassageRecallOptions,
  type RecallTaskEvidenceContext,
  type ScopeInventoryPin,
  type SoulMemorySearchResponseWire,
  type SoulRecallPassageResponse,
  type TaskDeliveryReceipt
} from "@do-soul/alaya-protocol";
import type { ObserverMemberIndexSurface } from "../conditional-field/observers/observe-ports.js";
import { computeVersionedIntervalUnionBytes, selectJointIntervalUnionPack } from "../observation/interval-union-pack-selector.js";
import { collectCandidateObligationIds } from "../observation/task-observation-loop.js";
import { passageEnrichmentRowCharge } from "./passage-match-budget.js";
import type { PassageItemEnrichment } from "./passage-match-enrichment.js";
import { captureIndexPassageEnrichment, captureIndexPreviews, captureIndexSourceMetadata, previewPreparedIndexContinuation } from "./recall-index-commit.js";
import { encodeIndexResults, encodeRecallPageResponse, frameEncodedIndex } from "./recall-page-encoding.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import type { RequestActualCost, RequestCostLedger } from "./request-cost-ledger.js";
import { availableLoopWork, type PoolSlot } from "./task-observation-actions.js";

type RepackCandidateAssembly = ReturnType<typeof assembleCandidateIndex>;

type RepackWithAcquiredParams = Readonly<{
  input: ConditionalFieldRecallRequest;
  baseTask: RecallTaskEvidenceContext;
  originIndex: InformationIndex;
  baseIndex: InformationIndex;
  pool: Readonly<{ byRoot: Map<string, PoolSlot>; nonSourceEntries: IndexEntry[] }>;
  incumbentRoots: readonly string[];
  budget: Readonly<{ max_total_tokens: number; max_encoded_bytes: number }>;
  nonSourceEntries: readonly IndexEntry[];
  cost: RequestCostLedger;
  finalizationReserve: number;
  manifestPins?: readonly ScopeInventoryPin[];
  addedRootIds: readonly string[];
  newlyCoveredBytes: number;
  trialAcquiredRootIds: ReadonlySet<string>;
  fitCandidate: (trial: RepackCandidateAssembly, selectedRootIds: readonly string[], extraWorkOverride?: number) => boolean;
}>;

/** Verifies encoded wire rows preserve every planned source entry without omission or span truncation. */
export function wirePreservesPlannedEntries(idx: InformationIndex, wire: SoulMemorySearchResponseWire): boolean {
  if (wire.results.length !== idx.entries.length) return false;
  for (let i = 0; i < idx.entries.length; i += 1) {
    const entry = idx.entries[i]!;
    if (entry.target.kind !== "source_evidence") continue;
    const row = wire.results[i];
    if (row?.payload_available !== true || row.target.kind !== "source_evidence" || row.target.span === undefined) {
      return false;
    }
    if (entry.target.span !== undefined) {
      if (
        row.target.span.content_start > entry.target.span.content_start ||
        row.target.span.content_end < entry.target.span.content_end
      ) {
        return false;
      }
    }
  }
  return true;
}

/** Repacks the candidate pool with newly observed slices while honoring work, token, and wire limits. */
export function repackWithAcquiredCandidates(params: RepackWithAcquiredParams) {
  const {
    input, baseTask, originIndex, baseIndex, pool, incumbentRoots, budget, nonSourceEntries, cost, finalizationReserve,
    manifestPins, addedRootIds, newlyCoveredBytes, trialAcquiredRootIds, fitCandidate
  } = params;
  const maxSourceSlots = Math.max(0, input.budget.page_budget - nonSourceEntries.length);
  const remainingWork = Math.max(0, Math.min(64_000, availableLoopWork(input, cost, finalizationReserve)));
  const selectorWork = addedRootIds.length > 0
    ? (remainingWork >= 3 ? Math.min(4_000, remainingWork - 1) : 0)
    : (remainingWork >= 2 ? Math.min(4_000, remainingWork) : 0);
  if (maxSourceSlots === 0 || (selectorWork < 2 && !(addedRootIds.length > 0 || newlyCoveredBytes > 0))) {
    const fallbackRoots = maxSourceSlots === 0 ? ([] as string[]) : [...incumbentRoots];
    return {
      selectedRootIds: fallbackRoots,
      assembled: assembleCandidateIndex(originIndex, baseIndex, pool, fallbackRoots, nonSourceEntries),
      diagnostics: { candidate_count: pool.byRoot.size, selected_roots: fallbackRoots, select_ms: 0 },
      spentWork: 0,
      retainIncumbentBackup: maxSourceSlots > 0
    };
  }
  const { candidates, byCandId, candByRoot, trimmedSlotByRoot, trimmedCandByRoot } = buildRepackCandidates(
    input, baseTask, baseIndex, pool, budget.max_total_tokens, trialAcquiredRootIds, manifestPins
  );
  const startedAt = performance.now();
  let spentWork = 0;
  let selection: ReturnType<typeof selectJointIntervalUnionPack> | undefined;
  let selectedRootIds: string[] = [];
  const selectedSlotByRoot = new Map<string, PoolSlot>();
  if (selectorWork >= 2) {
    const incumbentIds = incumbentRoots.flatMap((r) => { const c = candByRoot.get(r); return c === undefined ? [] : [c.candidate_id]; });
    const repackMeter = new SourceSemanticResourceLedger({
      work_units: selectorWork,
      memory_bytes: Math.max(1024, Math.min(budget.max_encoded_bytes * 4, input.budget.memory_bytes))
    });
    selection = runRepackSelection({
      candidates, byCandId, maxSourceSlots, budget, incumbentIds, baseTask, repackMeter,
      originIndex, baseIndex, pool, nonSourceEntries, fitCandidate
    });
    if (repackMeter.spentWork > 0) {
      cost.add("index", { budget_work: repackMeter.spentWork });
      cost.addFieldBudgetWork(repackMeter.spentWork);
      spentWork += repackMeter.spentWork;
    }
    selectedRootIds = selection.selected_candidate_ids.flatMap((id) => {
      const slot = byCandId.get(id);
      const t = slot?.entry.target;
      if (t?.kind !== "source_evidence") return [];
      selectedSlotByRoot.set(t.root_id, slot!);
      return [t.root_id];
    });
  }
  const incremental = tryIncrementalRepackFallback({
    input, originIndex, baseIndex, pool, incumbentRoots, budget, nonSourceEntries, cost, finalizationReserve,
    addedRootIds, newlyCoveredBytes, maxSourceSlots, selectorWork, selection, selectedRootIds,
    selectedSlotByRoot, candByRoot, trimmedSlotByRoot, trimmedCandByRoot, fitCandidate, startedAt
  });
  if (incremental !== undefined) {
    return { ...incremental, spentWork: spentWork + incremental.extraWork };
  }
  const retainIncumbentBackup = selection === undefined || (selection.used_incumbent_fallback && selectedRootIds.length === 0 && incumbentRoots.length > 0);
  const finalRoots = selection === undefined ? [...incumbentRoots] : selectedRootIds;
  return {
    selectedRootIds: finalRoots,
    assembled: assembleCandidateIndex(originIndex, baseIndex, pool, finalRoots, nonSourceEntries, selectedSlotByRoot),
    diagnostics: { ...(selection?.anytime_bounds === undefined ? {} : { anytime_bounds: selection.anytime_bounds }), candidate_count: candidates.length, selected_roots: finalRoots, select_ms: Math.max(0, performance.now() - startedAt) },
    spentWork, retainIncumbentBackup
  };
}

function buildTrimmedRepackView(
  slot: PoolSlot,
  pos: number,
  input: ConditionalFieldRecallRequest,
  baseTask: RecallTaskEvidenceContext,
  baseIndex: InformationIndex,
  maxTotalTokens: number,
  trialAcquiredRootIds: ReadonlySet<string>,
  manifestPins: readonly ScopeInventoryPin[] | undefined
): Readonly<{ cand: PackCandidatePassage; slot: PoolSlot }> | undefined {
  if (slot.end_byte - slot.start_byte <= 0) return undefined;
  const singleIndex: InformationIndex = { ...baseIndex, entries: [slot.entry], representation: { ...baseIndex.representation, page_budget: 1 } };
  const slotKey = indexEntryCacheKey(slot.entry);
  const singleMetadata = slot.metadata === undefined ? {} : { [slotKey]: slot.metadata };
  const encoded = encodeIndexResults(singleIndex, new Map([[slotKey, slot.preview]]), maxTotalTokens, singleMetadata);
  const first = encoded[0];
  if (first?.payload_available !== true || first.target.kind !== "source_evidence" || first.target.span === undefined) return undefined;
  const encodedEnd = first.target.span.content_end;
  if (encodedEnd >= slot.end_byte || encodedEnd <= slot.start_byte) return undefined;
  const t = slot.entry.target as Extract<IndexEntry["target"], { kind: "source_evidence" }>;
  const trimmedExtra = slot.extra_fragments?.filter((f) => f.end_byte <= encodedEnd);
  const trimmedSlot: PoolSlot = {
    entry: {
      ...slot.entry,
      target: sourceRecallTarget({
        ...t,
        span: { content_start: slot.start_byte, content_end: encodedEnd, retained_extent: slot.retained_extent, content_complete: false, original_complete: slot.original_complete }
      })
    },
    preview: first.content_preview, start_byte: slot.start_byte, end_byte: encodedEnd,
    retained_extent: slot.retained_extent, content_complete: false, original_complete: slot.original_complete,
    ...(slot.metadata === undefined ? {} : { metadata: slot.metadata }),
    ...(trimmedExtra !== undefined && trimmedExtra.length > 0 ? { extra_fragments: trimmedExtra } : {})
  };
  const intervals = [{ workspace_id: t.workspace_id, root_id: t.root_id, source_version: t.source_version, content_digest: t.content_digest, start_byte: slot.start_byte, end_byte: encodedEnd }];
  const obligations = collectCandidateObligationIds({ intervals, workspaceId: input.workspace_id, taskEvidence: baseTask, ...(manifestPins === undefined ? {} : { manifestPins }) });
  const cand: PackCandidatePassage = {
    candidate_id: `cand-loop-${pos}-fit`, root_id: t.root_id, source_version: t.source_version, content_digest: t.content_digest,
    intervals, unlocked_component_ids: [], access_position: pos,
    obligation_ids: obligations.length === 0 && trialAcquiredRootIds.has(t.root_id) ? [`acquired:${t.root_id}`] : obligations
  };
  return { cand, slot: trimmedSlot };
}

function buildRepackCandidates(
  input: ConditionalFieldRecallRequest,
  baseTask: RecallTaskEvidenceContext,
  baseIndex: InformationIndex,
  pool: Readonly<{ byRoot: Map<string, PoolSlot> }>,
  maxTotalTokens: number,
  trialAcquiredRootIds: ReadonlySet<string>,
  manifestPins: readonly ScopeInventoryPin[] | undefined
) {
  const byCandId = new Map<string, PoolSlot>();
  const candByRoot = new Map<string, PackCandidatePassage>();
  const trimmedSlotByRoot = new Map<string, PoolSlot>();
  const trimmedCandByRoot = new Map<string, PackCandidatePassage>();
  const candidates: PackCandidatePassage[] = [];
  let pos = 0;
  for (const slot of pool.byRoot.values()) {
    const t = slot.entry.target as Extract<IndexEntry["target"], { kind: "source_evidence" }>;
    const intervals = [{ workspace_id: t.workspace_id, root_id: t.root_id, source_version: t.source_version, content_digest: t.content_digest, start_byte: slot.start_byte, end_byte: slot.end_byte }];
    const baseObligations = collectCandidateObligationIds({ intervals, workspaceId: input.workspace_id, taskEvidence: baseTask, ...(manifestPins === undefined ? {} : { manifestPins }) });
    const cand: PackCandidatePassage = {
      candidate_id: `cand-loop-${pos}`, root_id: t.root_id, source_version: t.source_version, content_digest: t.content_digest,
      intervals, unlocked_component_ids: [], access_position: pos,
      obligation_ids: baseObligations.length === 0 && trialAcquiredRootIds.has(t.root_id) ? [`acquired:${t.root_id}`] : baseObligations
    };
    candidates.push(cand);
    byCandId.set(cand.candidate_id, slot);
    candByRoot.set(t.root_id, cand);
    const trimmed = buildTrimmedRepackView(slot, pos, input, baseTask, baseIndex, maxTotalTokens, trialAcquiredRootIds, manifestPins);
    if (trimmed !== undefined) {
      candidates.push(trimmed.cand);
      byCandId.set(trimmed.cand.candidate_id, trimmed.slot);
      trimmedSlotByRoot.set(t.root_id, trimmed.slot);
      trimmedCandByRoot.set(t.root_id, trimmed.cand);
    }
    pos += 1;
  }
  return { candidates, byCandId, candByRoot, trimmedSlotByRoot, trimmedCandByRoot };
}

function runRepackSelection(params: Readonly<{
  candidates: readonly PackCandidatePassage[];
  byCandId: ReadonlyMap<string, PoolSlot>;
  maxSourceSlots: number;
  budget: Readonly<{ max_total_tokens: number }>;
  incumbentIds: readonly string[];
  baseTask: RecallTaskEvidenceContext;
  repackMeter: SourceSemanticResourceLedger;
  originIndex: InformationIndex;
  baseIndex: InformationIndex;
  pool: Readonly<{ byRoot: Map<string, PoolSlot>; nonSourceEntries: IndexEntry[] }>;
  nonSourceEntries: readonly IndexEntry[];
  fitCandidate: RepackWithAcquiredParams["fitCandidate"];
}>) {
  const { candidates, byCandId, maxSourceSlots, budget, incumbentIds, baseTask, repackMeter, originIndex, baseIndex, pool, nonSourceEntries, fitCandidate } = params;
  return selectJointIntervalUnionPack({
    candidates, max_slots: maxSourceSlots, max_source_bytes: budget.max_total_tokens,
    ...(incumbentIds.length === 0 ? {} : { incumbent_candidate_ids: incumbentIds }),
    task_context: {
      contract: baseTask.contract, observations: baseTask.observations,
      ...(baseTask.equality_edges === undefined ? {} : { equality_edges: baseTask.equality_edges }),
      ...(baseTask.difference_edges === undefined ? {} : { difference_edges: baseTask.difference_edges }),
      ...(baseTask.guard_constraints === undefined ? {} : { guard_constraints: baseTask.guard_constraints }),
      ...(baseTask.scope_certificate === undefined ? {} : { scope_certificate: baseTask.scope_certificate })
    },
    fit_pack: (selected) => {
      const assemblyWork = Math.max(1, selected.length);
      if (repackMeter.work < assemblyWork) return false;
      repackMeter.charge(assemblyWork, 0, "repack fit_pack candidate assembly");
      const selectedRoots = selected.map((c) => c.root_id);
      const selectedSlots = new Map<string, PoolSlot>();
      for (const c of selected) {
        const slot = byCandId.get(c.candidate_id);
        if (slot !== undefined) selectedSlots.set(c.root_id, slot);
      }
      const trial = assembleCandidateIndex(originIndex, baseIndex, pool, selectedRoots, nonSourceEntries, selectedSlots);
      const verifyWork = Math.max(1, selectedRoots.length + 1);
      if (repackMeter.work < verifyWork) {
        if (repackMeter.work > 0) repackMeter.charge(repackMeter.work, 0, "repack fit_pack exhausted");
        return false;
      }
      repackMeter.charge(verifyWork, 0, "repack fit_pack receipt verification");
      try { return fitCandidate(trial, selectedRoots); }
      catch { return false; }
    },
    meter: repackMeter
  });
}

function tryIncrementalRepackFallback(params: Readonly<{
  input: ConditionalFieldRecallRequest;
  originIndex: InformationIndex;
  baseIndex: InformationIndex;
  pool: Readonly<{ byRoot: Map<string, PoolSlot>; nonSourceEntries: IndexEntry[] }>;
  incumbentRoots: readonly string[];
  budget: Readonly<{ max_total_tokens: number; max_encoded_bytes: number }>;
  nonSourceEntries: readonly IndexEntry[];
  cost: RequestCostLedger;
  finalizationReserve: number;
  addedRootIds: readonly string[];
  newlyCoveredBytes: number;
  maxSourceSlots: number;
  selectorWork: number;
  selection: ReturnType<typeof selectJointIntervalUnionPack> | undefined;
  selectedRootIds: readonly string[];
  selectedSlotByRoot: ReadonlyMap<string, PoolSlot>;
  candByRoot: ReadonlyMap<string, PackCandidatePassage>;
  trimmedSlotByRoot: ReadonlyMap<string, PoolSlot>;
  trimmedCandByRoot: ReadonlyMap<string, PackCandidatePassage>;
  fitCandidate: RepackWithAcquiredParams["fitCandidate"];
  startedAt: number;
}>) {
  const {
    input, originIndex, baseIndex, pool, incumbentRoots, budget, nonSourceEntries, cost, finalizationReserve,
    addedRootIds, newlyCoveredBytes, maxSourceSlots, selectorWork, selection, selectedRootIds,
    selectedSlotByRoot, candByRoot, trimmedSlotByRoot, trimmedCandByRoot, fitCandidate, startedAt
  } = params;
  const needsIncrementalFallback = (addedRootIds.length > 0 || newlyCoveredBytes > 0)
    && (selectorWork < 2 || (selection?.anytime_bounds?.stop_reason === "budget_interrupted"
      && addedRootIds.some((id) => !selectedRootIds.includes(id))));
  if (!needsIncrementalFallback) return undefined;
  const baseKeep = (selectedRootIds.length > 0 ? selectedRootIds : incumbentRoots)
    .filter((r) => pool.byRoot.has(r)).slice(0, maxSourceSlots);
  const incrementalRoots = [...baseKeep];
  for (const id of addedRootIds) {
    if (incrementalRoots.length >= maxSourceSlots) break;
    if (!incrementalRoots.includes(id) && pool.byRoot.has(id)) incrementalRoots.push(id);
  }
  const incrementalCands = incrementalRoots.flatMap((r) => { const c = candByRoot.get(r); return c === undefined ? [] : [c]; });
  const trimmedCands = incrementalRoots.flatMap((r) => { const c = trimmedCandByRoot.get(r) ?? candByRoot.get(r); return c === undefined ? [] : [c]; });
  const rawFitsBytes = computeVersionedIntervalUnionBytes(incrementalCands, input.workspace_id) <= budget.max_total_tokens;
  const trimmedFitsBytes = incrementalRoots.some((r) => trimmedSlotByRoot.has(r))
    && computeVersionedIntervalUnionBytes(trimmedCands, input.workspace_id) <= budget.max_total_tokens;
  if (incrementalRoots.length === 0 || availableLoopWork(input, cost, finalizationReserve) < 1 || (!rawFitsBytes && !trimmedFitsBytes)) {
    return undefined;
  }
  cost.add("index", { budget_work: 1 });
  cost.addFieldBudgetWork(1);
  if (rawFitsBytes) {
    const trial = assembleCandidateIndex(originIndex, baseIndex, pool, incrementalRoots, nonSourceEntries, selectedSlotByRoot);
    let fits = false;
    try { fits = fitCandidate(trial, incrementalRoots, 0); } catch { fits = false; }
    if (fits) {
      return {
        selectedRootIds: incrementalRoots, assembled: trial,
        diagnostics: { candidate_count: pool.byRoot.size, selected_roots: incrementalRoots, select_ms: Math.max(0, performance.now() - startedAt) },
        extraWork: 1, retainIncumbentBackup: false
      };
    }
  }
  if (!trimmedFitsBytes) return undefined;
  const trimmedSlots = new Map<string, PoolSlot>();
  for (const r of incrementalRoots) {
    const slot = trimmedSlotByRoot.get(r) ?? selectedSlotByRoot.get(r);
    if (slot !== undefined) trimmedSlots.set(r, slot);
  }
  const trimmedTrial = assembleCandidateIndex(originIndex, baseIndex, pool, incrementalRoots, nonSourceEntries, trimmedSlots);
  let trimmedFits = false;
  try { trimmedFits = fitCandidate(trimmedTrial, incrementalRoots, 0); } catch { trimmedFits = false; }
  if (!trimmedFits) return undefined;
  return {
    selectedRootIds: incrementalRoots, assembled: trimmedTrial,
    diagnostics: { candidate_count: pool.byRoot.size, selected_roots: incrementalRoots, select_ms: Math.max(0, performance.now() - startedAt) },
    extraWork: 1, retainIncumbentBackup: false
  };
}

/** Verifies rendered passage text and passage enrichment charges fit within the encoded envelope budget. */
export function fitsPassageHandlerEnvelope(
  wire: SoulMemorySearchResponseWire,
  passage: SoulRecallPassageResponse,
  surface: ObserverMemberIndexSurface | undefined,
  enrichment: Readonly<Record<string, PassageItemEnrichment>> | undefined,
  receipt: TaskDeliveryReceipt,
  budget: Readonly<{ max_total_tokens: number; max_encoded_bytes: number }>
): boolean {
  const envelope = { ...passage, task_delivery_receipt: receipt };
  if (Buffer.byteLength(renderPassageRecallText(envelope), "utf8") > budget.max_encoded_bytes) return false;
  if (enrichment !== undefined) {
    const baseUsedRowBytes = wire.results.reduce((sum, row) => sum + row.budget_state.token_estimate, 0);
    const remainingRowBytes = Math.max(0, budget.max_total_tokens - baseUsedRowBytes);
    const enrichCharge = passageEnrichmentRowCharge({
      enrichment,
      jsonBytes: Buffer.byteLength(JSON.stringify(passage), "utf8"),
      projectBaselineJsonBytes: (addressOnly) =>
        Buffer.byteLength(JSON.stringify(projectPassageRecallResponse(wire, buildProjectionOpts(addressOnly, surface))), "utf8")
    });
    if (enrichCharge > remainingRowBytes) return false;
  }
  return true;
}

/** Assembles a candidate InformationIndex and its associated previews, metadata, and enrichment maps. */
function assembleCandidateIndex(
  originIndex: InformationIndex,
  baseIndex: InformationIndex,
  pool: Readonly<{ byRoot: Map<string, PoolSlot>; nonSourceEntries: IndexEntry[] }>,
  selectedRootIds: readonly string[],
  nonSourceOverride?: readonly IndexEntry[],
  slotOverrides?: ReadonlyMap<string, PoolSlot>
) {
  const entries: IndexEntry[] = [];
  const previews = new Map<string, string>();
  const metadata: Record<string, RecallSourceMetadata> = {};
  const enrichment: Record<string, PassageItemEnrichment> = {};
  for (const rootId of selectedRootIds) {
    const slot = slotOverrides?.get(rootId) ?? pool.byRoot.get(rootId);
    if (slot === undefined) continue;
    entries.push(slot.entry);
    const key = indexEntryCacheKey(slot.entry);
    previews.set(key, slot.preview);
    if (slot.metadata !== undefined) metadata[key] = slot.metadata;
    if (slot.extra_fragments !== undefined && slot.extra_fragments.length > 0) enrichment[key] = { extra_fragments: slot.extra_fragments };
  }
  entries.push(...(nonSourceOverride ?? pool.nonSourceEntries));
  const rawIndex: InformationIndex = {
    ...baseIndex, entries,
    representation: { ...baseIndex.representation, ...(entries.length > 1 ? { disclosure_codec: "page_delta" as const } : {}) }
  };
  const index = previewPreparedIndexContinuation(originIndex, rawIndex);
  return { index, previews, metadata, ...(Object.keys(enrichment).length === 0 ? {} : { enrichment }) };
}

/** Encodes a candidate index assembly into the public wire response surface. */
export function buildWireForAssembly(
  index: InformationIndex,
  previews: ReadonlyMap<string, string>,
  metadata: Readonly<Record<string, RecallSourceMetadata>>,
  surface: ObserverMemberIndexSurface | undefined,
  maxTotalTokens: number,
  deliveryId: string,
  governance?: BoundedActiveConstraintsResult
): SoulMemorySearchResponseWire {
  const results = encodeIndexResults(index, previews, maxTotalTokens, metadata);
  return encodeRecallPageResponse({
    delivery_id: deliveryId.startsWith("delivery_") ? deliveryId : `delivery_${deliveryId}`,
    index: frameEncodedIndex(index, results), results,
    active_constraints: governance?.constraints ?? [], active_constraints_count: governance?.total_count ?? null,
    active_constraints_completeness: governance?.completeness ?? "incomplete", degradation_reason: null,
    ...(surface?.member_index === undefined || surface.member_index.length === 0 ? {} : { member_index: surface.member_index })
  });
}

/** Builds passage-projection options from enrichment and directory-surface state. */
export function buildProjectionOpts(
  enrichment: Readonly<Record<string, PassageItemEnrichment>> | undefined,
  surface: ObserverMemberIndexSurface | undefined
): ProjectPassageRecallOptions {
  return {
    ...(surface?.continuity_by_label === undefined ? {} : { continuityByLabel: surface.continuity_by_label }),
    ...(surface?.directory_attribution_by_label === undefined ? {} : { directoryAttributionByLabel: surface.directory_attribution_by_label }),
    ...(enrichment === undefined ? {} : { enrichmentByEntryKey: enrichment })
  };
}

/** Clones the mutable candidate pool map for step-level checkpoint rollback. */
export function clonePoolByRoot(source: ReadonlyMap<string, PoolSlot>): Map<string, PoolSlot> {
  const copy = new Map<string, PoolSlot>();
  for (const [k, v] of source) {
    copy.set(k, {
      ...v,
      ...(v.metadata === undefined ? {} : { metadata: { ...v.metadata } }),
      ...(v.extra_fragments === undefined ? {} : { extra_fragments: v.extra_fragments.map((f) => ({ ...f })) })
    });
  }
  return copy;
}

/** Restores the mutable candidate pool map from a captured checkpoint. */
export function restorePoolByRoot(target: Map<string, PoolSlot>, backup: ReadonlyMap<string, PoolSlot>): void {
  target.clear();
  for (const [k, v] of backup) target.set(k, v);
}

/** Builds the initial pool of source slots and non-source entries from the starting index. */
export function buildInitialPool(index: InformationIndex, input: ConditionalFieldRecallRequest) {
  const previews = captureIndexPreviews(index, input.readers, input.workspace_id);
  const metadata = captureIndexSourceMetadata(index);
  const enrichment = captureIndexPassageEnrichment(index);
  const byRoot = new Map<string, PoolSlot>();
  const nonSourceEntries: IndexEntry[] = [];
  let templateEntry: IndexEntry | undefined;
  for (const entry of index.entries) {
    if (entry.target.kind !== "source_evidence") { nonSourceEntries.push(entry); continue; }
    templateEntry ??= entry;
    const key = indexEntryCacheKey(entry);
    const preview = previews.get(key) ?? "";
    const span = entry.target.span;
    const startByte = span?.content_start ?? 0;
    const extra = enrichment?.[key]?.extra_fragments;
    byRoot.set(entry.target.root_id, {
      entry, preview, start_byte: startByte, end_byte: span?.content_end ?? (startByte + Buffer.byteLength(preview, "utf8")),
      retained_extent: span?.retained_extent ?? "body", content_complete: span?.content_complete ?? true, original_complete: span?.original_complete ?? true,
      ...(metadata[key] === undefined ? {} : { metadata: metadata[key] }), ...(extra === undefined ? {} : { extra_fragments: [...extra] })
    });
  }
  return { byRoot, nonSourceEntries, templateEntry };
}

/** Refreshes the directory member-index surface for the current delivered source entries. */
export function refreshMemberSurface(input: ConditionalFieldRecallRequest, index: InformationIndex): ObserverMemberIndexSurface | undefined {
  if (input.readers.renderMemberIndex === undefined) return undefined;
  const deliveredSourceEntries = index.entries.flatMap((entry, idx) =>
    entry.target.kind === "source_evidence"
      ? [{ label: `R${String(idx + 1).padStart(2, "0")}`, rootId: entry.target.root_id }]
      : []
  );
  return input.readers.renderMemberIndex({
    deliveredRootIds: deliveredSourceEntries.map((entry) => entry.rootId),
    deliveredSourceEntries,
    shownCount: index.entries.length,
    isPassage: input.response_view === "passage"
  });
}

/** Projects phase timings from RequestActualCost for DeliveryStageTimingsMs. */
export function buildStageTimings(actual: RequestActualCost, selectMs: number): DeliveryStageTimingsMs {
  return { compile_ms: actual.phases.compile.inclusive_ms, acquire_ms: actual.phases.acquire?.inclusive_ms ?? 0, observe_ms: actual.phases.observe.inclusive_ms, select_ms: selectMs, encode_ms: actual.phases.payload.inclusive_ms, verify_ms: 0, total_ms: 0 };
}

/** Projects the delivery resource vector from RequestCostLedger without double-counting released pre-loop I/O. */
export function buildResourceVector(
  input: ConditionalFieldRecallRequest,
  budget: Readonly<{ max_encoded_bytes: number; max_total_tokens: number }>,
  cost: RequestCostLedger,
  openActionsTaken: number
) {
  const actual = cost.snapshot();
  const workUnitsSpent = cost.totalBudgetWork() ?? Object.values(actual.phases).reduce((s, ph) => s + (ph?.budget_work ?? 0), 0);
  return {
    max_encoded_bytes: budget.max_encoded_bytes, max_total_tokens: budget.max_total_tokens, max_total_tokens_unit: "utf8_bytes" as const,
    page_budget: input.budget.page_budget, work_units_spent: Math.max(0, Math.trunc(workUnitsSpent)),
    memory_bytes_spent: Math.max(0, Math.trunc(actual.charged_retained_bytes)), native_bytes_read: Math.max(0, Math.trunc(actual.native_bytes)),
    provider_calls: input.prepared_query?.receipt.external_api_attempts === null ? null : Math.max(0, input.prepared_query?.receipt.external_api_attempts ?? 0),
    garden_enqueue: 0 as const, open_actions_taken: openActionsTaken
  };
}
