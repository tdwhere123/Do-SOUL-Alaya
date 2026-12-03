import {
  indexEntryCacheKey,
  type InformationIndex,
  type PackCandidatePassage,
  type RecallTaskEvidenceContext,
  type ScopeInventoryPin,
  type SourceExposureDescriptor
} from "@do-soul/alaya-protocol";
import { computeVersionedIntervalUnionBytes, versionedPinKey } from "../observation/physical-interval-coverage.js";
import { collectCandidateObligationIds } from "../observation/task-observation-loop.js";
import type { PassageItemEnrichment } from "./passage-match-enrichment.js";
import { captureIndexPassageEnrichment, captureIndexPreviews, captureIndexSourceMetadata } from "./recall-index-commit.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import type { PoolSlot } from "./task-pinned-hydration.js";
import { fitSlotPrefixToAllowance, makeTrimmedSlotView } from "./task-repack-width-trials.js";
import { fitSlotToMaxIntervals, slotWindowKey, slotWithWindow, taskWitnessRanges, witnessSlotVariants } from "./task-witness-windows.js";

/** Builds deduplicated host exposures from pool/incumbent slots (including passage extra fragments) for attribution parity during pack scoring. */
export function buildAttributionExposuresFromSlots(
  slotGroups: readonly Iterable<PoolSlot>[],
  workspaceId: string
): readonly SourceExposureDescriptor[] {
  const seen = new Set<string>();
  const out: SourceExposureDescriptor[] = [];
  const push = (target: Extract<PoolSlot["entry"]["target"], { kind: "source_evidence" }>, start: number, end: number, text: string) => {
    if (end <= start || Buffer.byteLength(text, "utf8") !== end - start) return;
    const key = `${versionedPinKey(target, workspaceId)}:${start}:${end}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      workspace_id: target.workspace_id || workspaceId,
      root_id: target.root_id, source_version: target.source_version, content_digest: target.content_digest,
      start_byte: start, end_byte: end, text
    });
  };
  for (const group of slotGroups) {
    for (const slot of group) {
      const target = slot.entry.target;
      if (target.kind !== "source_evidence") continue;
      push(target, slot.start_byte, slot.end_byte, slot.preview);
      for (const extra of slot.extra_fragments ?? []) push(target, extra.start_byte, extra.end_byte, extra.text);
    }
  }
  return out;
}

/** Builds deduplicated host exposures from page-selection candidate payload infos for attribution parity during Page-1 selection. */
export function buildAttributionExposuresFromInfos(
  infos: readonly Readonly<{
    candidate: Pick<PackCandidatePassage, "root_id" | "source_version" | "content_digest">;
    preview: string; start_byte: number; end_byte: number;
  }>[],
  workspaceId: string
): readonly SourceExposureDescriptor[] {
  const seen = new Set<string>();
  const out: SourceExposureDescriptor[] = [];
  for (const info of infos) {
    const { candidate, start_byte, end_byte, preview } = info;
    if (end_byte <= start_byte || Buffer.byteLength(preview, "utf8") !== end_byte - start_byte) continue;
    const key = `${versionedPinKey(candidate, workspaceId)}:${start_byte}:${end_byte}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      workspace_id: workspaceId, root_id: candidate.root_id,
      source_version: candidate.source_version, content_digest: candidate.content_digest,
      start_byte, end_byte, text: preview
    });
  }
  return out;
}

/** Builds non-evidence retention priority weights (acquired=2 > initial seed=1) outside the bounded obligation_ids list. */
export function buildRootRetentionPriority(
  trialAcquiredRootIds: ReadonlySet<string>,
  initialSeedRootIds: ReadonlySet<string>
): ReadonlyMap<string, number> {
  const priority = new Map<string, number>();
  for (const rootId of initialSeedRootIds) priority.set(rootId, 1);
  for (const rootId of trialAcquiredRootIds) priority.set(rootId, 2);
  return priority;
}

/** Builds base and budget/witness-trimmed candidate variants while preserving passage extra fragments. */
export function buildRepackCandidates(
  input: ConditionalFieldRecallRequest, baseTask: RecallTaskEvidenceContext, baseIndex: InformationIndex,
  pool: Readonly<{ byRoot: Map<string, PoolSlot> }>, maxTotalTokens: number, maxSourceSlots: number,
  manifestPins: readonly ScopeInventoryPin[] | undefined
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
    const seenWindows = new Set<string>();
    const rootCands: PackCandidatePassage[] = [];
    const baseAccessPos = pos * 4;
    const fittedBase = fitSlotToMaxIntervals(slot, isPassage);
    const primaryFallbackSlot = fittedBase === undefined && (slot.extra_fragments?.length ?? 0) > 0
      ? slotWithWindow(slot, { start_byte: slot.start_byte, end_byte: slot.end_byte, text: slot.preview, content_complete: slot.content_complete })
      : undefined;
    const baseRepresentable = fittedBase ?? (primaryFallbackSlot === undefined ? undefined : fitSlotToMaxIntervals(primaryFallbackSlot, isPassage));
    if (baseRepresentable !== undefined) {
      seenWindows.add(slotWindowKey(baseRepresentable.slot, isPassage));
      const baseObligations = collectCandidateObligationIds({
        intervals: baseRepresentable.intervals, workspaceId: input.workspace_id, taskEvidence: baseTask,
        ...(manifestPins === undefined ? {} : { manifestPins })
      });
      const cand: PackCandidatePassage = {
        candidate_id: `cand-loop-${pos}`, root_id: t.root_id, source_version: t.source_version, content_digest: t.content_digest,
        intervals: baseRepresentable.intervals, unlocked_component_ids: [], access_position: baseAccessPos,
        obligation_ids: baseObligations
      };
      rootCands.push(cand);
      candidates.push(cand);
      byCandId.set(cand.candidate_id, baseRepresentable.slot);
    }
    const addVariant = (suffix: string, rank: number, preview: string | undefined): PoolSlot | undefined => {
      if (preview === undefined) return undefined;
      const view = makeTrimmedSlotView(slot, pos, suffix, rank, preview, input, baseTask, manifestPins);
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
      const built = buildFittedSlotCandidate(
        witness, `cand-loop-${pos}-wit-${i}`, baseAccessPos + 3,
        input.workspace_id, baseTask, isPassage, manifestPins
      );
      if (built === undefined) continue;
      const { cand: witnessCandidate, slot: fittedWitness } = built;
      candidates.push(witnessCandidate);
      rootCands.push(witnessCandidate);
      byCandId.set(witnessCandidate.candidate_id, fittedWitness);
      // Witness-only windows are cheapest to encode when a fallback has just one fit left.
      if (bestWitness === undefined || witnessCandidate.obligation_ids.length > bestWitness.obligation_ids.length ||
        (witnessCandidate.obligation_ids.length === bestWitness.obligation_ids.length &&
          computeVersionedIntervalUnionBytes([witnessCandidate]) < computeVersionedIntervalUnionBytes([bestWitness]))) {
        bestWitness = witnessCandidate;
        witnessSlotByRoot.set(t.root_id, fittedWitness);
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

/** Builds PackCandidatePassage entries together with their exact fitted PoolSlots so scoring and assembly always match. */
export function buildPackCandidatesForEvaluation(
  roots: readonly string[], slotOverrides: ReadonlyMap<string, PoolSlot>, pool: ReadonlyMap<string, PoolSlot>,
  workspaceId: string, baseTask: RecallTaskEvidenceContext, isPassage: boolean,
  manifestPins?: readonly ScopeInventoryPin[]
): Readonly<{ candidates: PackCandidatePassage[]; fittedSlots: Map<string, PoolSlot>; complete: boolean }> {
  const candidates: PackCandidatePassage[] = [];
  const fittedSlots = new Map<string, PoolSlot>();
  for (let i = 0; i < roots.length; i += 1) {
    const rootId = roots[i]!;
    const slot = slotOverrides.get(rootId) ?? pool.get(rootId);
    if (slot === undefined) continue;
    const built = buildFittedSlotCandidate(slot, `eval-${i}`, i * 4, workspaceId, baseTask, isPassage, manifestPins);
    if (built === undefined) continue;
    candidates.push(built.cand);
    fittedSlots.set(rootId, built.slot);
  }
  return { candidates, fittedSlots, complete: candidates.length === roots.length };
}

function buildFittedSlotCandidate(
  slot: PoolSlot, candidateId: string, accessPosition: number,
  workspaceId: string, task: RecallTaskEvidenceContext, isPassage: boolean,
  manifestPins?: readonly ScopeInventoryPin[]
): Readonly<{ cand: PackCandidatePassage; slot: PoolSlot }> | undefined {
  const target = slot.entry.target;
  if (target.kind !== "source_evidence") return undefined;
  const fitted = fitSlotToMaxIntervals(slot, isPassage);
  if (fitted === undefined) return undefined;
  const obligations = collectCandidateObligationIds({
    intervals: fitted.intervals, workspaceId, taskEvidence: task, ...(manifestPins === undefined ? {} : { manifestPins })
  });
  return {
    cand: {
      candidate_id: candidateId, root_id: target.root_id, source_version: target.source_version, content_digest: target.content_digest,
      intervals: fitted.intervals, unlocked_component_ids: [], access_position: accessPosition,
      obligation_ids: obligations
    },
    slot: fitted.slot
  };
}
