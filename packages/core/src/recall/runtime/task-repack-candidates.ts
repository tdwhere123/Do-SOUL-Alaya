import {
  indexEntryCacheKey,
  type InformationIndex,
  type PackCandidatePassage,
  type RecallTaskEvidenceContext,
  type ScopeInventoryPin
} from "@do-soul/alaya-protocol";
import { computeVersionedIntervalUnionBytes, versionedPinKey } from "../observation/physical-interval-coverage.js";
import { collectCandidateObligationIds } from "../observation/task-observation-loop.js";
import type { PassageItemEnrichment } from "./passage-match-enrichment.js";
import { captureIndexPassageEnrichment, captureIndexPreviews, captureIndexSourceMetadata } from "./recall-index-commit.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import type { PoolSlot } from "./task-pinned-hydration.js";
import { fitSlotPrefixToAllowance, makeTrimmedSlotView } from "./task-repack-width-trials.js";
import { slotIntervals, slotWindowKey, taskWitnessRanges, witnessSlotVariants } from "./task-witness-windows.js";

/** Assigns repack obligation weights so newly acquired roots beat trailing initial seeds while keeping top seeds when room exists. */
export function resolveSlotObligationIds(
  rootId: string,
  baseObligations: readonly string[],
  _task: RecallTaskEvidenceContext,
  trialAcquiredRootIds: ReadonlySet<string>,
  initialSeedRootIds: ReadonlySet<string>
): string[] {
  if (baseObligations.length > 0) return [...baseObligations, `acquired:${rootId}`, `seed:${rootId}`];
  if (trialAcquiredRootIds.has(rootId)) return [`acquired:${rootId}`, `seed:${rootId}`];
  if (initialSeedRootIds.has(rootId)) return [`seed:${rootId}`];
  return [];
}

/** Builds base and budget/witness-trimmed candidate variants while preserving passage extra fragments. */
export function buildRepackCandidates(
  input: ConditionalFieldRecallRequest, baseTask: RecallTaskEvidenceContext, baseIndex: InformationIndex,
  pool: Readonly<{ byRoot: Map<string, PoolSlot> }>, maxTotalTokens: number, maxSourceSlots: number,
  trialAcquiredRootIds: ReadonlySet<string>, manifestPins: readonly ScopeInventoryPin[] | undefined,
  initialSeedRootIds: ReadonlySet<string> = new Set()
) {
  const isPassage = input.response_view === "passage";
  const byCandId = new Map<string, PoolSlot>();
  const candsByRoot = new Map<string, PackCandidatePassage[]>();
  const singletonSlotByRoot = new Map<string, PoolSlot>();
  const witnessSlotByRoot = new Map<string, PoolSlot>();
  const candidates: PackCandidatePassage[] = [];
  const { operands } = taskWitnessRanges(baseTask, input.workspace_id);
  const multiCount = Math.min(maxSourceSlots, pool.byRoot.size);
  let pos = 0;
  for (const slot of pool.byRoot.values()) {
    const t = slot.entry.target;
    if (t.kind !== "source_evidence") continue;
    const seenWindows = new Set([slotWindowKey(slot, isPassage)]);
    const intervals = slotIntervals(slot, isPassage);
    const baseObligations = collectCandidateObligationIds({ intervals, workspaceId: input.workspace_id, taskEvidence: baseTask, ...(manifestPins === undefined ? {} : { manifestPins }) });
    const cand: PackCandidatePassage = {
      candidate_id: `cand-loop-${pos}`, root_id: t.root_id, source_version: t.source_version, content_digest: t.content_digest,
      intervals, unlocked_component_ids: [], access_position: pos * 4,
      obligation_ids: resolveSlotObligationIds(t.root_id, baseObligations, baseTask, trialAcquiredRootIds, initialSeedRootIds)
    };
    const rootCands: PackCandidatePassage[] = [cand];
    candidates.push(cand);
    byCandId.set(cand.candidate_id, slot);
    const addVariant = (suffix: string, rank: number, preview: string | undefined): PoolSlot | undefined => {
      if (preview === undefined) return undefined;
      const view = makeTrimmedSlotView(slot, pos, suffix, rank, preview, input, baseTask, trialAcquiredRootIds, manifestPins, initialSeedRootIds);
      if (view === undefined) return undefined;
      const key = slotWindowKey(view.slot, isPassage);
      if (seenWindows.has(key)) return view.slot;
      seenWindows.add(key);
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
    const witnesses = witnessSlotVariants(slot, operands.get(versionedPinKey(t)) ?? [], isPassage);
    let bestWitness: PackCandidatePassage | undefined;
    for (const [i, witness] of witnesses.entries()) {
      const key = slotWindowKey(witness, isPassage);
      if (seenWindows.has(key)) continue;
      seenWindows.add(key);
      const witnessCandidate = buildSlotCandidate(
        witness, `cand-loop-${pos}-wit-${i}`, cand.access_position + 3,
        input.workspace_id, baseTask, isPassage, trialAcquiredRootIds, manifestPins, initialSeedRootIds
      );
      if (witnessCandidate === undefined) continue;
      candidates.push(witnessCandidate);
      rootCands.push(witnessCandidate);
      byCandId.set(witnessCandidate.candidate_id, witness);
      // Witness-only windows are cheapest to encode when a fallback has just one fit left.
      if (bestWitness === undefined || witnessCandidate.obligation_ids.length > bestWitness.obligation_ids.length ||
        (witnessCandidate.obligation_ids.length === bestWitness.obligation_ids.length &&
          computeVersionedIntervalUnionBytes([witnessCandidate]) < computeVersionedIntervalUnionBytes([bestWitness]))) {
        bestWitness = witnessCandidate;
        witnessSlotByRoot.set(t.root_id, witness);
      }
    }
    candsByRoot.set(t.root_id, rootCands);
    pos += 1;
  }
  return { candidates, byCandId, candsByRoot, singletonSlotByRoot, witnessSlotByRoot };
}

/** Materializes the committed page from its own source bytes and envelope. */
export function captureBaseIndexSlots(
  baseIndex: InformationIndex, workspaceId: string, baseEnrichment?: Readonly<Record<string, PassageItemEnrichment>>,
  basePreviews: ReadonlyMap<string, string> = captureIndexPreviews(baseIndex, {}, workspaceId),
  baseMetadata: Readonly<Record<string, RecallSourceMetadata>> = captureIndexSourceMetadata(baseIndex)
): Map<string, PoolSlot> {
  const enrichment = baseEnrichment ?? captureIndexPassageEnrichment(baseIndex);
  const out = new Map<string, PoolSlot>();
  for (const entry of baseIndex.entries) {
    if (entry.target.kind !== "source_evidence" || entry.target.span === undefined) continue;
    const key = indexEntryCacheKey(entry);
    const preview = basePreviews.get(key);
    const span = entry.target.span;
    if (preview === undefined || Buffer.byteLength(preview, "utf8") !== span.content_end - span.content_start) continue;
    const extra = enrichment?.[key]?.extra_fragments;
    out.set(entry.target.root_id, {
      entry, preview, start_byte: span.content_start, end_byte: span.content_end,
      retained_extent: span.retained_extent, content_complete: span.content_complete, original_complete: span.original_complete,
      ...(baseMetadata[key] === undefined ? {} : { metadata: baseMetadata[key] }),
      ...(extra === undefined ? {} : { extra_fragments: extra.map((frag) => ({ ...frag })) })
    });
  }
  return out;
}

/** Builds PackCandidatePassage entries from selected roots and slot overrides for PackScore evaluation. */
export function buildPackCandidatesForEvaluation(
  roots: readonly string[], slotOverrides: ReadonlyMap<string, PoolSlot>, pool: ReadonlyMap<string, PoolSlot>,
  workspaceId: string, baseTask: RecallTaskEvidenceContext, isPassage: boolean,
  trialAcquiredRootIds: ReadonlySet<string>, manifestPins?: readonly ScopeInventoryPin[],
  initialSeedRootIds: ReadonlySet<string> = new Set()
): PackCandidatePassage[] {
  const out: PackCandidatePassage[] = [];
  for (let i = 0; i < roots.length; i += 1) {
    const slot = slotOverrides.get(roots[i]!) ?? pool.get(roots[i]!);
    if (slot === undefined) continue;
    const cand = buildSlotCandidate(slot, `eval-${i}`, i * 4, workspaceId, baseTask, isPassage, trialAcquiredRootIds, manifestPins, initialSeedRootIds);
    if (cand !== undefined) out.push(cand);
  }
  return out;
}

function buildSlotCandidate(
  slot: PoolSlot, candidateId: string, accessPosition: number,
  workspaceId: string, task: RecallTaskEvidenceContext, isPassage: boolean,
  acquiredRoots: ReadonlySet<string>, manifestPins?: readonly ScopeInventoryPin[],
  initialSeedRootIds: ReadonlySet<string> = new Set()
): PackCandidatePassage | undefined {
  const target = slot.entry.target;
  if (target.kind !== "source_evidence") return undefined;
  const intervals = slotIntervals(slot, isPassage);
  const obligations = collectCandidateObligationIds({
    intervals, workspaceId, taskEvidence: task, ...(manifestPins === undefined ? {} : { manifestPins })
  });
  return {
    candidate_id: candidateId, root_id: target.root_id, source_version: target.source_version, content_digest: target.content_digest,
    intervals, unlocked_component_ids: [], access_position: accessPosition,
    obligation_ids: resolveSlotObligationIds(target.root_id, obligations, task, acquiredRoots, initialSeedRootIds)
  };
}
