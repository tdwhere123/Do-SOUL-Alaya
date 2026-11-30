import { performance } from "node:perf_hooks";
import {
  SourceSemanticResourceLedger,
  indexEntryCacheKey,
  indexMemoryObjectId,
  projectPassageRecallResponse,
  renderPassageRecallText,
  sourceDisclosureFieldByteSavings,
  sourceRecallTarget,
  type BoundedActiveConstraintsResult,
  type DeliveryStageTimingsMs,
  type IndexEntry,
  type InformationIndex,
  type PackCandidatePassage,
  type ProjectPassageRecallOptions,
  type RecallTaskEvidenceContext,
  type ScopeInventoryPin,
  type SourceDisclosure,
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
import { completeSourceDeliveryEnd, sourceDeliveryEnds, sourceDeliveryPrefix } from "./source-delivery-prefix.js";
import { projectSourceDisclosure } from "./source-disclosure.js";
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
  const { candidates, byCandId, candsByRoot, singletonSlotByRoot, witnessSlotByRoot } = buildRepackCandidates(
    input, baseTask, baseIndex, pool, budget.max_total_tokens, maxSourceSlots, trialAcquiredRootIds, manifestPins
  );
  const startedAt = performance.now();
  let spentWork = 0;
  let selection: ReturnType<typeof selectJointIntervalUnionPack> | undefined;
  let selectedRootIds: string[] = [];
  const selectedSlotByRoot = new Map<string, PoolSlot>();
  if (selectorWork >= 2) {
    const incumbentIds = buildValidRepackIncumbentIds(
      incumbentRoots, candsByRoot, baseIndex, maxSourceSlots, budget.max_total_tokens, input.workspace_id
    );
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
    input, baseTask, originIndex, baseIndex, pool, incumbentRoots, budget, nonSourceEntries, cost, finalizationReserve,
    addedRootIds, newlyCoveredBytes, maxSourceSlots, selectorWork, selection, selectedRootIds,
    selectedSlotByRoot, singletonSlotByRoot, witnessSlotByRoot, fitCandidate, startedAt
  });
  spentWork += incremental.extraWork;
  if (incremental.accepted !== undefined) {
    return { ...incremental.accepted, spentWork };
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

function slotDisclosureAndExtras(slot: PoolSlot, baseIndex: InformationIndex): Readonly<{ disclosure?: SourceDisclosure; extraBytes: number }> {
  const t = slot.entry.target;
  if (t.kind !== "source_evidence") return { extraBytes: 0 };
  const clock = baseIndex.as_of ?? baseIndex.continuation?.interpretation_clock ?? "1970-01-01T00:00:00.000Z";
  const disclosure = slot.metadata?.source_disclosure ?? projectSourceDisclosure({
    material_kind: t.root_kind === "source_record" ? "original_body" : slot.retained_extent === "gist" ? "retained_gist" : "retained_excerpt",
    evaluated_as_of: clock
  });
  const evidencePointers = slot.metadata?.evidence_refs ?? [];
  const objectId = indexMemoryObjectId(slot.entry);
  const stagedWarnings = slot.metadata?.staged_warnings?.map((w) => ({ ...w, target_object_id: objectId ?? t.root_id }));
  const extraBytes = evidencePointers.length === 0 && (stagedWarnings?.length ?? 0) === 0
    ? 0
    : Buffer.byteLength(JSON.stringify({ evidencePointers, stagedWarnings }), "utf8");
  return { disclosure, extraBytes };
}

function fitSlotPrefixToAllowance(slot: PoolSlot, baseIndex: InformationIndex, allowanceTokens: number, anchorDisclosure?: SourceDisclosure): string | undefined {
  if (slot.end_byte - slot.start_byte <= 0 || allowanceTokens <= 1) return undefined;
  const { disclosure, extraBytes } = slotDisclosureAndExtras(slot, baseIndex);
  let disclosureBytes = disclosure === undefined ? 0 : Buffer.byteLength(JSON.stringify({ source_disclosure: disclosure }), "utf8");
  if (disclosure !== undefined && anchorDisclosure !== undefined) {
    disclosureBytes -= sourceDisclosureFieldByteSavings(disclosure, anchorDisclosure);
  }
  const metadataBytes = disclosureBytes + extraBytes;
  if (allowanceTokens - metadataBytes < 1) return undefined;
  const boundaryEnds = sourceDeliveryEnds(slot.metadata?.delivery_boundaries, slot.start_byte);
  const cost = (text: string) => Math.max(1, Buffer.byteLength(text, "utf8") + metadataBytes);
  if (cost(slot.preview) <= allowanceTokens && boundaryEnds === undefined) return undefined;
  const truncated = sourceDeliveryPrefix(slot.preview, (text) => cost(text) <= allowanceTokens, boundaryEnds);
  const relBytes = Buffer.byteLength(truncated, "utf8");
  return relBytes >= 1 && slot.start_byte + relBytes < slot.end_byte ? truncated : undefined;
}

function slotRequiredWitnessEnd(slot: PoolSlot, workspaceId: string, baseTask: RecallTaskEvidenceContext): number | undefined {
  const t = slot.entry.target;
  if (t.kind !== "source_evidence") return undefined;
  let maxEnd = 0;
  const considerSpan = (sp: Readonly<{ workspace_id?: string; root_id: string; source_version: string; content_digest: string; abs_start: number; abs_end: number }>) => {
    if ((sp.workspace_id ?? workspaceId) !== t.workspace_id || sp.root_id !== t.root_id || sp.source_version !== t.source_version || sp.content_digest !== t.content_digest) return;
    if (sp.abs_start >= slot.start_byte && sp.abs_end <= slot.end_byte && sp.abs_end > maxEnd) maxEnd = sp.abs_end;
  };
  for (const obs of baseTask.observations) {
    considerSpan(obs.mention_span);
    for (const sp of obs.supporting_spans) considerSpan(sp);
    if (obs.temporal_reading.kind === "interval") considerSpan(obs.temporal_reading.time_span);
  }
  for (const eq of baseTask.equality_edges ?? []) for (const sp of eq.supporting_spans) considerSpan(sp);
  for (const df of baseTask.difference_edges ?? []) for (const sp of df.supporting_spans) considerSpan(sp);
  for (const gc of baseTask.guard_constraints ?? []) {
    if (gc.provenance.kind === "source_witness") for (const sp of gc.provenance.supporting_spans) considerSpan(sp);
  }
  return maxEnd > slot.start_byte ? maxEnd : undefined;
}

function minimalWitnessPrefix(slot: PoolSlot, requiredEnd: number): string | undefined {
  const buf = Buffer.from(slot.preview, "utf8");
  let rel = requiredEnd - slot.start_byte;
  if (rel <= 0 || rel >= buf.length) return undefined;
  while (rel < buf.length && (buf[rel]! & 0xc0) === 0x80) rel += 1;
  if (rel >= buf.length) return undefined;
  const boundaryEnds = sourceDeliveryEnds(slot.metadata?.delivery_boundaries, slot.start_byte);
  const candidate = buf.subarray(0, rel).toString("utf8");
  const aligned = completeSourceDeliveryEnd(candidate, boundaryEnds);
  if (aligned === undefined || aligned === rel) return candidate;
  const nextBoundary = boundaryEnds?.find((end) => Number.isSafeInteger(end) && end >= rel && end < buf.length && (buf[end]! & 0xc0) !== 0x80);
  return nextBoundary === undefined ? undefined : buf.subarray(0, nextBoundary).toString("utf8");
}

function makeTrimmedSlotView(
  slot: PoolSlot,
  pos: number,
  suffix: string,
  variantRank: number,
  trimmedPreview: string,
  input: ConditionalFieldRecallRequest,
  baseTask: RecallTaskEvidenceContext,
  trialAcquiredRootIds: ReadonlySet<string>,
  manifestPins: readonly ScopeInventoryPin[] | undefined
): Readonly<{ cand: PackCandidatePassage; slot: PoolSlot }> | undefined {
  const relBytes = Buffer.byteLength(trimmedPreview, "utf8");
  const encodedEnd = slot.start_byte + relBytes;
  if (relBytes <= 0 || encodedEnd >= slot.end_byte) return undefined;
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
    preview: trimmedPreview, start_byte: slot.start_byte, end_byte: encodedEnd,
    retained_extent: slot.retained_extent, content_complete: false, original_complete: slot.original_complete,
    ...(slot.metadata === undefined ? {} : { metadata: slot.metadata }),
    ...(trimmedExtra !== undefined && trimmedExtra.length > 0 ? { extra_fragments: trimmedExtra } : {})
  };
  const intervals = [{ workspace_id: t.workspace_id, root_id: t.root_id, source_version: t.source_version, content_digest: t.content_digest, start_byte: slot.start_byte, end_byte: encodedEnd }];
  const obligations = collectCandidateObligationIds({ intervals, workspaceId: input.workspace_id, taskEvidence: baseTask, ...(manifestPins === undefined ? {} : { manifestPins }) });
  const cand: PackCandidatePassage = {
    candidate_id: `cand-loop-${pos}-${suffix}`, root_id: t.root_id, source_version: t.source_version, content_digest: t.content_digest,
    intervals, unlocked_component_ids: [], access_position: pos * 4 + variantRank,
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
  maxSourceSlots: number,
  trialAcquiredRootIds: ReadonlySet<string>,
  manifestPins: readonly ScopeInventoryPin[] | undefined
) {
  const byCandId = new Map<string, PoolSlot>();
  const candsByRoot = new Map<string, PackCandidatePassage[]>();
  const singletonSlotByRoot = new Map<string, PoolSlot>();
  const witnessSlotByRoot = new Map<string, PoolSlot>();
  const candidates: PackCandidatePassage[] = [];
  const multiCount = Math.min(maxSourceSlots, pool.byRoot.size);
  let pos = 0;
  for (const slot of pool.byRoot.values()) {
    const t = slot.entry.target as Extract<IndexEntry["target"], { kind: "source_evidence" }>;
    const seenEnds = new Set<number>([slot.end_byte]);
    const intervals = [{ workspace_id: t.workspace_id, root_id: t.root_id, source_version: t.source_version, content_digest: t.content_digest, start_byte: slot.start_byte, end_byte: slot.end_byte }];
    const baseObligations = collectCandidateObligationIds({ intervals, workspaceId: input.workspace_id, taskEvidence: baseTask, ...(manifestPins === undefined ? {} : { manifestPins }) });
    const cand: PackCandidatePassage = {
      candidate_id: `cand-loop-${pos}`, root_id: t.root_id, source_version: t.source_version, content_digest: t.content_digest,
      intervals, unlocked_component_ids: [], access_position: pos * 4,
      obligation_ids: baseObligations.length === 0 && trialAcquiredRootIds.has(t.root_id) ? [`acquired:${t.root_id}`] : baseObligations
    };
    const rootCands: PackCandidatePassage[] = [cand];
    candidates.push(cand);
    byCandId.set(cand.candidate_id, slot);
    const addVariant = (suffix: string, rank: number, preview: string | undefined): PoolSlot | undefined => {
      if (preview === undefined) return undefined;
      const view = makeTrimmedSlotView(slot, pos, suffix, rank, preview, input, baseTask, trialAcquiredRootIds, manifestPins);
      if (view === undefined || seenEnds.has(view.slot.end_byte)) return view?.slot;
      seenEnds.add(view.slot.end_byte);
      candidates.push(view.cand);
      rootCands.push(view.cand);
      byCandId.set(view.cand.candidate_id, view.slot);
      return view.slot;
    };
    const singleSlot = addVariant("fit", 1, fitSlotPrefixToAllowance(slot, baseIndex, maxTotalTokens));
    if (singleSlot !== undefined) singletonSlotByRoot.set(t.root_id, singleSlot);
    if (multiCount >= 2) {
      addVariant("pair", 2, fitSlotPrefixToAllowance(slot, baseIndex, Math.floor(maxTotalTokens / 2)));
      if (multiCount > 2) addVariant("share", 2, fitSlotPrefixToAllowance(slot, baseIndex, Math.floor(maxTotalTokens / multiCount)));
    }
    const reqEnd = slotRequiredWitnessEnd(slot, input.workspace_id, baseTask);
    const minPreview = reqEnd !== undefined ? minimalWitnessPrefix(slot, reqEnd) : undefined;
    const witSlot = addVariant("wit", 3, minPreview);
    if (witSlot !== undefined) witnessSlotByRoot.set(t.root_id, witSlot);
    candsByRoot.set(t.root_id, rootCands);
    pos += 1;
  }
  return { candidates, byCandId, candsByRoot, singletonSlotByRoot, witnessSlotByRoot };
}

function buildValidRepackIncumbentIds(
  incumbentRoots: readonly string[],
  candsByRoot: ReadonlyMap<string, readonly PackCandidatePassage[]>,
  baseIndex: InformationIndex,
  maxSlots: number,
  maxBytes: number,
  workspaceId: string
): string[] {
  const committedEndByRoot = new Map<string, number>();
  for (const entry of baseIndex.entries) {
    if (entry.target.kind === "source_evidence" && entry.target.span !== undefined) {
      committedEndByRoot.set(entry.target.root_id, entry.target.span.content_end);
    }
  }
  const picked: PackCandidatePassage[] = [];
  const used = new Set<string>();
  for (const rootId of incumbentRoots) {
    if (picked.length >= maxSlots || used.has(rootId)) continue;
    const variants = candsByRoot.get(rootId);
    if (variants === undefined || variants.length === 0) continue;
    const targetEnd = committedEndByRoot.get(rootId);
    const orderedVariants = targetEnd === undefined
      ? variants
      : [...variants.filter((c) => c.intervals[0]?.end_byte === targetEnd), ...variants.filter((c) => c.intervals[0]?.end_byte !== targetEnd)];
    const chosen = orderedVariants.find((cand) => computeVersionedIntervalUnionBytes([...picked, cand], workspaceId) <= maxBytes);
    if (chosen === undefined) continue;
    picked.push(chosen);
    used.add(rootId);
  }
  return picked.map((c) => c.candidate_id);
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

function slotsFitTokenBudget(
  roots: readonly string[],
  overrides: ReadonlyMap<string, PoolSlot>,
  pool: Readonly<{ byRoot: Map<string, PoolSlot> }>,
  baseIndex: InformationIndex,
  nonSourceCount: number,
  workspaceId: string,
  maxTotalTokens: number
): boolean {
  const cands: PackCandidatePassage[] = [];
  const usePageDelta = roots.length + nonSourceCount > 1;
  let anchorDisclosure: SourceDisclosure | undefined;
  let usedTokens = 0;
  for (let i = 0; i < roots.length; i += 1) {
    const slot = overrides.get(roots[i]!) ?? pool.byRoot.get(roots[i]!);
    if (slot === undefined || slot.entry.target.kind !== "source_evidence") return false;
    const t = slot.entry.target;
    cands.push({
      candidate_id: `inc-${i}`, root_id: t.root_id, source_version: t.source_version, content_digest: t.content_digest,
      intervals: [{ workspace_id: t.workspace_id, root_id: t.root_id, source_version: t.source_version, content_digest: t.content_digest, start_byte: slot.start_byte, end_byte: slot.end_byte }],
      unlocked_component_ids: [], obligation_ids: [], access_position: i
    });
    const { disclosure, extraBytes } = slotDisclosureAndExtras(slot, baseIndex);
    let disclosureBytes = disclosure === undefined ? 0 : Buffer.byteLength(JSON.stringify({ source_disclosure: disclosure }), "utf8");
    if (usePageDelta && disclosure !== undefined) {
      if (anchorDisclosure === undefined) anchorDisclosure = disclosure;
      else disclosureBytes -= sourceDisclosureFieldByteSavings(disclosure, anchorDisclosure);
    }
    usedTokens += Math.max(1, Buffer.byteLength(slot.preview, "utf8") + disclosureBytes + extraBytes);
    if (usedTokens > maxTotalTokens) return false;
  }
  return computeVersionedIntervalUnionBytes(cands, workspaceId) <= maxTotalTokens;
}

function buildIncrementalShareSlots(
  roots: readonly string[],
  pool: Readonly<{ byRoot: Map<string, PoolSlot> }>,
  baseIndex: InformationIndex,
  baseTask: RecallTaskEvidenceContext,
  input: ConditionalFieldRecallRequest,
  maxTotalTokens: number,
  singletonSlotByRoot: ReadonlyMap<string, PoolSlot>,
  witnessSlotByRoot: ReadonlyMap<string, PoolSlot>
): Map<string, PoolSlot> {
  const out = new Map<string, PoolSlot>();
  if (roots.length === 1) {
    const s = singletonSlotByRoot.get(roots[0]!);
    if (s !== undefined) out.set(roots[0]!, s);
    return out;
  }
  const perRootAllowance = Math.floor(maxTotalTokens / roots.length);
  let anchor: SourceDisclosure | undefined;
  for (const [idx, r] of roots.entries()) {
    const rawSlot = pool.byRoot.get(r);
    if (rawSlot === undefined) continue;
    const { disclosure } = slotDisclosureAndExtras(rawSlot, baseIndex);
    const sharePreview = fitSlotPrefixToAllowance(rawSlot, baseIndex, perRootAllowance, idx > 0 ? anchor : undefined);
    anchor ??= disclosure;
    const reqEnd = slotRequiredWitnessEnd(rawSlot, input.workspace_id, baseTask);
    const shareView = sharePreview === undefined ? undefined : makeTrimmedSlotView(rawSlot, idx, "inc-share", 2, sharePreview, input, baseTask, new Set(), undefined)?.slot;
    if (shareView !== undefined && (reqEnd === undefined || shareView.end_byte >= reqEnd)) {
      out.set(r, shareView);
    } else {
      const wit = witnessSlotByRoot.get(r) ?? shareView;
      if (wit !== undefined) out.set(r, wit);
    }
  }
  return out;
}

function tryIncrementalRepackFallback(params: Readonly<{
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
  addedRootIds: readonly string[];
  newlyCoveredBytes: number;
  maxSourceSlots: number;
  selectorWork: number;
  selection: ReturnType<typeof selectJointIntervalUnionPack> | undefined;
  selectedRootIds: readonly string[];
  selectedSlotByRoot: ReadonlyMap<string, PoolSlot>;
  singletonSlotByRoot: ReadonlyMap<string, PoolSlot>;
  witnessSlotByRoot: ReadonlyMap<string, PoolSlot>;
  fitCandidate: RepackWithAcquiredParams["fitCandidate"];
  startedAt: number;
}>) {
  const {
    input, baseTask, originIndex, baseIndex, pool, incumbentRoots, budget, nonSourceEntries, cost, finalizationReserve,
    addedRootIds, newlyCoveredBytes, maxSourceSlots, selectorWork, selection, selectedRootIds,
    selectedSlotByRoot, singletonSlotByRoot, witnessSlotByRoot, fitCandidate, startedAt
  } = params;
  const needsIncrementalFallback = (addedRootIds.length > 0 || newlyCoveredBytes > 0)
    && (selectorWork < 2 || (selection?.anytime_bounds?.stop_reason === "budget_interrupted"
      && addedRootIds.some((id) => !selectedRootIds.includes(id))));
  if (!needsIncrementalFallback) return { extraWork: 0 };
  const baseKeep = (selectedRootIds.length > 0 ? selectedRootIds : incumbentRoots)
    .filter((r) => pool.byRoot.has(r)).slice(0, maxSourceSlots);
  const incrementalRoots = [...baseKeep];
  for (const id of addedRootIds) {
    if (incrementalRoots.length >= maxSourceSlots) break;
    if (!incrementalRoots.includes(id) && pool.byRoot.has(id)) incrementalRoots.push(id);
  }
  if (incrementalRoots.length === 0 || availableLoopWork(input, cost, finalizationReserve) < 1) return { extraWork: 0 };

  const shareSlots = buildIncrementalShareSlots(
    incrementalRoots, pool, baseIndex, baseTask, input, budget.max_total_tokens, singletonSlotByRoot, witnessSlotByRoot
  );
  const witnessSlots = new Map<string, PoolSlot>();
  for (const r of incrementalRoots) {
    const s = witnessSlotByRoot.get(r) ?? shareSlots.get(r) ?? selectedSlotByRoot.get(r);
    if (s !== undefined) witnessSlots.set(r, s);
  }
  const seenKeys = new Set<string>();
  const distinctTrials: ReadonlyMap<string, PoolSlot>[] = [];
  for (const candidateMap of [selectedSlotByRoot, shareSlots, witnessSlots]) {
    if (!slotsFitTokenBudget(incrementalRoots, candidateMap, pool, baseIndex, nonSourceEntries.length, input.workspace_id, budget.max_total_tokens)) continue;
    const key = incrementalRoots.map((r) => { const s = candidateMap.get(r) ?? pool.byRoot.get(r)!; return `${r}:${s.start_byte}-${s.end_byte}`; }).join("|");
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    distinctTrials.push(candidateMap);
  }
  const remWork = availableLoopWork(input, cost, finalizationReserve);
  const slotTrials = remWork <= 1
    ? [...distinctTrials].reverse()
    : (remWork === 2 && distinctTrials.length === 3
        ? [distinctTrials[0]!, distinctTrials[2]!, distinctTrials[1]!]
        : distinctTrials);
  let extraWork = 0;
  for (const slotMap of slotTrials) {
    if (availableLoopWork(input, cost, finalizationReserve) < 1) break;
    cost.add("index", { budget_work: 1 });
    cost.addFieldBudgetWork(1);
    extraWork += 1;
    const trial = assembleCandidateIndex(originIndex, baseIndex, pool, incrementalRoots, nonSourceEntries, slotMap);
    let fits = false;
    try { fits = fitCandidate(trial, incrementalRoots, 0); } catch { fits = false; }
    if (fits) {
      return {
        accepted: {
          selectedRootIds: incrementalRoots, assembled: trial,
          diagnostics: { candidate_count: pool.byRoot.size, selected_roots: incrementalRoots, select_ms: Math.max(0, performance.now() - startedAt) },
          retainIncumbentBackup: false
        },
        extraWork
      };
    }
  }
  return { extraWork };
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
