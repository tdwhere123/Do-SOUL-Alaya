import { performance } from "node:perf_hooks";
import {
  SourceSemanticResourceExhausted,
  indexEntryCacheKey,
  type GapLegalAction,
  type InformationIndex,
  type PackCandidatePassage,
  type PhysicalByteInterval,
  type RecallTaskEvidenceContext,
  type ScopeInventoryPin,
  type SourceExposureDescriptor,
  type SourceSemanticResourceLedger
} from "@do-soul/alaya-protocol";
import {
  computeVersionedIntervalUnionBytes, mergeVersionedPhysicalIntervals, uncoveredPhysicalBytes, versionedPinKey,
  type MergedVersionedIntervalMap
} from "../observation/physical-interval-coverage.js";
import { collectCandidateObligationIds } from "../observation/task-observation-loop.js";
import type { PassageItemEnrichment } from "./passage-match-enrichment.js";
import { captureIndexPassageEnrichment, captureIndexPreviews, captureIndexSourceMetadata } from "./recall-index-commit.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import type { assembleCandidateIndex } from "./task-observation-page.js";
import type { PoolSlot } from "./task-pinned-hydration.js";
import { withTaskDistinctionMatcher } from "./task-distinction-matcher.js";
import { fitSlotPrefixToAllowance, makeTrimmedSlotView } from "./task-repack-width-trials.js";
import { fitSlotToMaxIntervals, slotWindowKey, slotWithWindow, taskWitnessRanges, witnessSlotVariants, type WitnessRange } from "./task-witness-windows.js";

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

/** Keeps acquired continuity above other navigation sources after semantic obligations. */
export function buildRootRetentionPriority(
  trialAcquiredRootIds: ReadonlySet<string>,
  initialSeedRootIds: ReadonlySet<string>,
  continuityRoots: ReadonlySet<string> = new Set()
): ReadonlyMap<string, number> {
  const priority = new Map<string, number>();
  for (const rootId of initialSeedRootIds) priority.set(rootId, 1);
  for (const rootId of trialAcquiredRootIds) priority.set(rootId, 2);
  for (const rootId of continuityRoots) priority.set(rootId, 3);
  return priority;
}

/** Builds base and budget/witness-trimmed candidate variants while preserving passage extra fragments. */
export function buildRepackCandidates(
  input: ConditionalFieldRecallRequest, baseTask: RecallTaskEvidenceContext, baseIndex: InformationIndex,
  pool: Readonly<{ byRoot: Map<string, PoolSlot> }>, maxTotalTokens: number, maxSourceSlots: number,
  manifestPins: readonly ScopeInventoryPin[] | undefined, cache: RepackCandidateCache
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
    const signature = `${pos}:${multiCount}:${repackSlotCacheKey(slot, isPassage)}`;
    const cached = cache.get(t.root_id);
    const root = cached?.signature === signature ? cached.root : buildRootCandidates(
      slot, pos, multiCount, input, baseTask, baseIndex, maxTotalTokens, manifestPins, operands.get(versionedPinKey(t)) ?? []
    );
    cache.set(t.root_id, { signature, root });
    candidates.push(...root.rootCands);
    for (const [id, fitted] of root.slots) byCandId.set(id, fitted);
    if (root.singleSlot !== undefined) singletonSlotByRoot.set(t.root_id, root.singleSlot);
    if (root.witnessSlot !== undefined) witnessSlotByRoot.set(t.root_id, root.witnessSlot);
    candsByRoot.set(t.root_id, root.rootCands);
    pos += 1;
  }
  return { candidates, byCandId, candsByRoot, singletonSlotByRoot, witnessSlotByRoot };
}

/** Cache is owned by one request; task qualification and inventory do not cross requests. */
export type RepackCandidateCache = Map<string, { signature: string; root: ReturnType<typeof buildRootCandidates> }>;

function repackSlotCacheKey(slot: PoolSlot, isPassage: boolean): string {
  return JSON.stringify([slot.entry.target, slot.start_byte, slot.end_byte, slot.content_complete,
    isPassage ? slot.extra_fragments?.map((f) => [f.start_byte, f.end_byte, f.content_complete, f.recorded_role]) : undefined]);
}

function buildRootCandidates(
  rawSlot: PoolSlot, pos: number, multiCount: number, input: ConditionalFieldRecallRequest,
  baseTask: RecallTaskEvidenceContext, baseIndex: InformationIndex, maxTotalTokens: number,
  manifestPins: readonly ScopeInventoryPin[] | undefined, required: readonly WitnessRange[]
) {
  // Candidate windows outlive the mutable pool slot used by the action reader.
  const slot = { ...rawSlot };
  const t = slot.entry.target;
  const slots = new Map<string, PoolSlot>();
  if (t.kind !== "source_evidence") return { rootCands: [], slots, singleSlot: undefined, witnessSlot: undefined };
  const isPassage = input.response_view === "passage";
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
    slots.set(cand.candidate_id, baseRepresentable.slot);
  }
  const addVariant = (suffix: string, rank: number, preview: string | undefined): PoolSlot | undefined => {
    if (preview === undefined) return undefined;
    const view = makeTrimmedSlotView(slot, pos, suffix, rank, preview, input, baseTask, manifestPins);
    if (view === undefined) return undefined;
    const key = slotWindowKey(view.slot, isPassage);
    if (seenWindows.has(key)) return view.slot;
    seenWindows.add(key);
    rootCands.push(view.cand);
    slots.set(view.cand.candidate_id, view.slot);
    return view.slot;
  };
  const singleSlot = addVariant("fit", 1, fitSlotPrefixToAllowance(slot, baseIndex, maxTotalTokens, undefined, isPassage));
  if (multiCount >= 2) {
    addVariant("pair", 2, fitSlotPrefixToAllowance(slot, baseIndex, Math.floor(maxTotalTokens / 2), undefined, isPassage));
    if (multiCount > 2) addVariant("share", 2, fitSlotPrefixToAllowance(slot, baseIndex, Math.floor(maxTotalTokens / multiCount), undefined, isPassage));
  }
  const witnesses = witnessSlotVariants(slot, required, isPassage);
  let bestWitness: PackCandidatePassage | undefined;
  let witnessSlot: PoolSlot | undefined;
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
    rootCands.push(witnessCandidate);
    slots.set(witnessCandidate.candidate_id, fittedWitness);
    // Witness-only windows are cheapest to encode when a fallback has just one fit left.
    if (bestWitness === undefined || witnessCandidate.obligation_ids.length > bestWitness.obligation_ids.length ||
      (witnessCandidate.obligation_ids.length === bestWitness.obligation_ids.length &&
        computeVersionedIntervalUnionBytes([witnessCandidate]) < computeVersionedIntervalUnionBytes([bestWitness]))) {
      bestWitness = witnessCandidate;
      witnessSlot = fittedWitness;
    }
  }
  return { rootCands, slots, singleSlot, witnessSlot };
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

type DiscoveryRepackSlot = Readonly<{
  key: string; fitted: PoolSlot; estimate: number; intervals: readonly PhysicalByteInterval[];
}>;

export type DiscoveryRepackCache = Map<string, DiscoveryRepackSlot>;

type DiscoveryRepackInput = Readonly<{
  input: ConditionalFieldRecallRequest; baseIndex: InformationIndex; incumbentRoots: readonly string[];
  baseTask: RecallTaskEvidenceContext;
  pool: Readonly<{ byRoot: ReadonlyMap<string, PoolSlot> }>;
  budget: Readonly<{ max_total_tokens: number; max_encoded_bytes: number }>;
  addedRootIds: readonly string[];
  initialSeedRootIds: ReadonlySet<string>;
  continuityRoots?: ReadonlySet<string>;
  discoveryCache?: DiscoveryRepackCache; discoveryBaseline?: MergedVersionedIntervalMap;
  discoveryActionKind?: GapLegalAction["kind"];
  fitCandidate: (trial: ReturnType<typeof assembleCandidateIndex>, roots: readonly string[], meter: SourceSemanticResourceLedger, requireDiscovery?: boolean) => boolean;
}>;

type AssembleCandidate = (roots: readonly string[], slots: ReadonlyMap<string, PoolSlot>, meter: SourceSemanticResourceLedger) =>
  ReturnType<typeof assembleCandidateIndex> & { bytes: number };

export function repackDiscovery(
  params: DiscoveryRepackInput, maxSlots: number,
  assemble: AssembleCandidate, meter: SourceSemanticResourceLedger, startedAt: number
) {
  const { input, pool, budget, addedRootIds, initialSeedRootIds, continuityRoots, discoveryCache = new Map(), discoveryBaseline } = params;
  const maxNewDiscoverySlots = Math.min(4, Math.max(2, Math.floor(maxSlots / 4)));
  const acquired = new Set(addedRootIds);
  const retained = new Set([...params.incumbentRoots, ...initialSeedRootIds, ...(continuityRoots ?? [])]);
  const requiredSeeds = params.discoveryActionKind === "adjacent_turns"
    ? params.incumbentRoots.filter((root) => initialSeedRootIds.has(root)) : [];
  const ordered = new Set([...params.incumbentRoots, ...pool.byRoot.keys()]);
  const isPassage = input.response_view === "passage";
  // Leave room for per-slot disclosure, continuity, receipt and directory frames.
  // This estimate chooses a single starting width. Only the actual encoder admits it.
  const sourceAllowance = Math.min(budget.max_total_tokens, budget.max_encoded_bytes);
  const maxWidth = Math.max(256, Math.floor(sourceAllowance / Math.max(1, maxSlots)));
  // Opening actions spend the relevance authorization of their pinned carrier or directory clue.
  const authorizedOpening = params.discoveryActionKind === "open_directory_entry" || params.discoveryActionKind === "open_at";
  for (const width of [maxWidth, Math.floor(maxWidth / 2)]) {
    const before = meter.bytes;
    let fits = false;
    try {
      meter.charge(1 + ordered.size, 32 + ordered.size * 32, "discovery repack priority");
      const fittedSlots = new Map<string, DiscoveryRepackSlot>();
      for (const [root, slot] of pool.byRoot) {
        if (slot.entry.target.kind !== "source_evidence") continue;
        const key = `${width}:${repackSlotCacheKey(slot, isPassage)}`;
        let prepared = discoveryCache.get(root);
        if (prepared?.key !== key) {
          const prefix = fitSlotPrefixToAllowance(slot, params.baseIndex, width, undefined, isPassage);
          const narrowed = prefix === undefined ? { ...slot } : slotWithWindow(slot, {
            start_byte: slot.start_byte, end_byte: slot.start_byte + Buffer.byteLength(prefix, "utf8"), text: prefix
          }, slot.extra_fragments);
          const fitted = fitSlotToMaxIntervals(narrowed, isPassage);
          if (fitted === undefined) continue;
          prepared = { key, fitted: fitted.slot, intervals: fitted.intervals,
            estimate: 160 + fitted.intervals.reduce((bytes, range) => bytes + range.end_byte - range.start_byte, 0) };
          discoveryCache.set(root, prepared);
        }
        fittedSlots.set(root, prepared);
      }
      const novel = addedRootIds.filter((root) => {
        const fit = fittedSlots.get(root);
        return fit !== undefined && (discoveryBaseline === undefined ||
          uncoveredPhysicalBytes(mergeVersionedPhysicalIntervals(fit.intervals, input.workspace_id), discoveryBaseline) > 0);
      });
      if (novel.length === 0) continue;
      const preferred = authorizedOpening ? novel : withTaskDistinctionMatcher(params.baseTask, input.query_text, pool.byRoot, meter,
        (matches) => novel.filter((root) => matches(fittedSlots.get(root)!.fitted)));
      if (preferred.length === 0) continue;
      const selected = new Map<string, PoolSlot>();
      let left = Math.floor(sourceAllowance * 0.8);
      const admit = (root: string) => {
        if (selected.has(root)) return;
        const prepared = fittedSlots.get(root);
        if (prepared === undefined || prepared.estimate > left || selected.size >= maxSlots || left < 64) return;
        left -= prepared.estimate;
        selected.set(root, prepared.fitted);
      };
      for (const root of requiredSeeds) admit(root);
      if (requiredSeeds.some((root) => !selected.has(root))) continue;
      const seedCount = selected.size;
      for (const root of preferred) {
        if (selected.size - seedCount === maxNewDiscoverySlots) break;
        admit(root);
      }
      if (!preferred.some((root) => selected.has(root))) continue;
      // Expanded incumbents still qualify for retention after the discovery pass fills its quota.
      for (const root of ordered) if (retained.has(root) && !selected.has(root)) admit(root);
      for (const root of ordered) if (!retained.has(root) && !acquired.has(root) && !selected.has(root)) admit(root);
      const selectedRootIds = [...selected.keys()];
      const assembly = assemble(selectedRootIds, selected, meter);
      fits = params.fitCandidate(assembly, selectedRootIds, meter, discoveryBaseline !== undefined);
      if (fits) return {
        selectedRootIds, assembled: assembly, spentWork: meter.spentWork, retainIncumbentBackup: false,
        diagnostics: { candidate_count: pool.byRoot.size, selected_roots: selectedRootIds,
          select_ms: Math.max(0, performance.now() - startedAt), anytime_bounds: {
            lower_bound_L: 0, upper_bound_U: 0, stop_reason: "budget_interrupted" as const, encoder_fit_verified: true,
            frontier_summary: { unsplit_nodes: 0, pruned_by_upper_bound: 0, pruned_by_shared_dominance: 0, max_frontier_ub: 0 }
          } }
      };
    } catch (error) {
      if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
    } finally {
      if (!fits) meter.bytes = before;
    }
  }
  return { selectedRootIds: [...params.incumbentRoots], assembled: undefined, spentWork: meter.spentWork, retainIncumbentBackup: true,
    diagnostics: { candidate_count: pool.byRoot.size, selected_roots: params.incumbentRoots, select_ms: Math.max(0, performance.now() - startedAt),
      anytime_bounds: undefined } };
}
