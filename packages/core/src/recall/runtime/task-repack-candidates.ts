import {
  indexEntryCacheKey,
  type IndexEntry,
  type InformationIndex,
  type PackCandidatePassage,
  type RecallTaskEvidenceContext,
  type ScopeInventoryPin
} from "@do-soul/alaya-protocol";
import { computeVersionedIntervalUnionBytes } from "../observation/interval-union-pack-selector.js";
import { collectCandidateObligationIds } from "../observation/task-observation-loop.js";
import type { PassageItemEnrichment } from "./passage-match-enrichment.js";
import { captureIndexPassageEnrichment } from "./recall-index-commit.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import type { PoolSlot } from "./task-pinned-hydration.js";
import {
  buildFallbackIncrementalRoots,
  buildIncrementalShareSlots,
  collectWidthTrials,
  dropTrailingLowestTierRoot,
  fitSlotPrefixToAllowance,
  makeTrimmedSlotView,
  minimalWitnessPrefix,
  nextFittingWidthTrials,
  rootObligationTier,
  slotIntervals,
  slotRequiredWitnessEnd,
  slotsFitTokenBudget,
  type RepackSlotTrial
} from "./task-repack-width-trials.js";

export {
  buildFallbackIncrementalRoots,
  buildIncrementalShareSlots,
  collectWidthTrials,
  dropTrailingLowestTierRoot,
  nextFittingWidthTrials,
  rootObligationTier,
  slotIntervals,
  slotsFitTokenBudget,
  type RepackSlotTrial
};

/** Builds base and budget/witness-trimmed candidate variants while preserving passage extra fragments. */
export function buildRepackCandidates(
  input: ConditionalFieldRecallRequest, baseTask: RecallTaskEvidenceContext, baseIndex: InformationIndex,
  pool: Readonly<{ byRoot: Map<string, PoolSlot> }>, maxTotalTokens: number, maxSourceSlots: number,
  trialAcquiredRootIds: ReadonlySet<string>, manifestPins: readonly ScopeInventoryPin[] | undefined
) {
  const isPassage = input.response_view === "passage";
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
    const intervals = slotIntervals(slot, slot.start_byte, slot.end_byte, isPassage, slot.extra_fragments);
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
    const singleSlot = addVariant("fit", 1, fitSlotPrefixToAllowance(slot, baseIndex, maxTotalTokens, undefined, isPassage));
    if (singleSlot !== undefined) singletonSlotByRoot.set(t.root_id, singleSlot);
    if (multiCount >= 2) {
      addVariant("pair", 2, fitSlotPrefixToAllowance(slot, baseIndex, Math.floor(maxTotalTokens / 2), undefined, isPassage));
      if (multiCount > 2) addVariant("share", 2, fitSlotPrefixToAllowance(slot, baseIndex, Math.floor(maxTotalTokens / multiCount), undefined, isPassage));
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

/** Selects the subset of current incumbent candidate variants that still fits the byte budget. */
export function buildValidRepackIncumbentIds(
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

/** Captures pre-repack incumbent slot intervals from baseIndex + baseEnrichment before pool mutation. */
export function captureBaseIndexSlots(
  baseIndex: InformationIndex, pool: Readonly<{ byRoot: Map<string, PoolSlot> }>, baseEnrichment?: Readonly<Record<string, PassageItemEnrichment>>
): Map<string, PoolSlot> {
  const enrichment = baseEnrichment ?? captureIndexPassageEnrichment(baseIndex);
  const out = new Map<string, PoolSlot>();
  for (const entry of baseIndex.entries) {
    if (entry.target.kind !== "source_evidence") continue;
    const poolSlot = pool.byRoot.get(entry.target.root_id);
    if (poolSlot === undefined) continue;
    const { extra_fragments: _mutExtra, ...poolBase } = poolSlot;
    const extra = enrichment?.[indexEntryCacheKey(entry)]?.extra_fragments;
    out.set(entry.target.root_id, {
      ...poolBase, entry, start_byte: entry.target.span?.content_start ?? poolSlot.start_byte,
      end_byte: entry.target.span?.content_end ?? poolSlot.end_byte,
      ...(extra === undefined ? {} : { extra_fragments: [...extra] })
    });
  }
  return out;
}

/** Builds PackCandidatePassage entries from selected roots and slot overrides for PackScore evaluation. */
export function buildPackCandidatesForEvaluation(
  roots: readonly string[], slotOverrides: ReadonlyMap<string, PoolSlot> | undefined, pool: Readonly<{ byRoot: Map<string, PoolSlot> }>,
  workspaceId: string, baseTask: RecallTaskEvidenceContext, isPassage: boolean,
  trialAcquiredRootIds: ReadonlySet<string>, manifestPins?: readonly ScopeInventoryPin[]
): PackCandidatePassage[] {
  const out: PackCandidatePassage[] = [];
  for (let i = 0; i < roots.length; i += 1) {
    const slot = slotOverrides?.get(roots[i]!) ?? pool.byRoot.get(roots[i]!);
    if (slot === undefined || slot.entry.target.kind !== "source_evidence") continue;
    const t = slot.entry.target;
    const intervals = slotIntervals(slot, slot.start_byte, slot.end_byte, isPassage, slot.extra_fragments);
    const obligations = collectCandidateObligationIds({
      intervals, workspaceId, taskEvidence: baseTask, ...(manifestPins === undefined ? {} : { manifestPins })
    });
    out.push({
      candidate_id: `eval-${i}`, root_id: t.root_id, source_version: t.source_version, content_digest: t.content_digest,
      intervals, unlocked_component_ids: [], access_position: i * 4,
      obligation_ids: obligations.length === 0 && trialAcquiredRootIds.has(t.root_id) ? [`acquired:${t.root_id}`] : obligations
    });
  }
  return out;
}
