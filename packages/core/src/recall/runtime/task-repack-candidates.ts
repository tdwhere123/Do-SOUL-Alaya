import {
  indexEntryCacheKey,
  indexMemoryObjectId,
  sourceDisclosureFieldByteSavings,
  sourceRecallTarget,
  type IndexEntry,
  type InformationIndex,
  type PackCandidatePassage,
  type PhysicalByteInterval,
  type RecallTaskEvidenceContext,
  type ScopeInventoryPin,
  type SourceDisclosure,
  type SourceSemanticResourceLedger
} from "@do-soul/alaya-protocol";
import { computeVersionedIntervalUnionBytes } from "../observation/interval-union-pack-selector.js";
import { collectCandidateObligationIds } from "../observation/task-observation-loop.js";
import type { PassageItemEnrichment } from "./passage-match-enrichment.js";
import { captureIndexPassageEnrichment } from "./recall-index-commit.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import { completeSourceDeliveryEnd, sourceDeliveryEnds, sourceDeliveryPrefix } from "./source-delivery-prefix.js";
import { projectSourceDisclosure } from "./source-disclosure.js";
import type { ExtraFragment, PoolSlot } from "./task-pinned-hydration.js";

export function slotIntervals(
  slot: PoolSlot,
  startByte: number,
  endByte: number,
  isPassage: boolean,
  extraFragments: readonly ExtraFragment[] | undefined = slot.extra_fragments
): PhysicalByteInterval[] {
  const t = slot.entry.target as Extract<IndexEntry["target"], { kind: "source_evidence" }>;
  const intervals: PhysicalByteInterval[] = [{
    workspace_id: t.workspace_id, root_id: t.root_id, source_version: t.source_version, content_digest: t.content_digest,
    start_byte: startByte, end_byte: endByte
  }];
  if (isPassage && extraFragments !== undefined) {
    for (const frag of extraFragments) {
      if (frag.end_byte > frag.start_byte) {
        intervals.push({
          workspace_id: t.workspace_id, root_id: t.root_id, source_version: t.source_version, content_digest: t.content_digest,
          start_byte: frag.start_byte, end_byte: frag.end_byte
        });
      }
    }
  }
  return intervals;
}

function slotExtraFragmentBytes(slot: PoolSlot, isPassage: boolean): number {
  if (!isPassage || slot.extra_fragments === undefined || slot.extra_fragments.length === 0) return 0;
  // passageEnrichmentRowCharge charges max(rawFragBytes, jsonDelta); include JSON envelope + escaping margin so "fit" passes fitsPassageHandlerEnvelope.
  const rawBytes = slot.extra_fragments.reduce((sum, f) => sum + Math.max(0, Buffer.byteLength(f.text, "utf8"), f.end_byte - f.start_byte), 0);
  const jsonBytes = Buffer.byteLength(JSON.stringify(slot.extra_fragments), "utf8") + slot.extra_fragments.length * 64;
  return Math.max(rawBytes, jsonBytes);
}

function slotDisclosureAndExtras(
  slot: PoolSlot,
  baseIndex: InformationIndex,
  isPassage: boolean
): Readonly<{ disclosure?: SourceDisclosure; extraBytes: number; fragmentBytes: number }> {
  const t = slot.entry.target;
  if (t.kind !== "source_evidence") return { extraBytes: 0, fragmentBytes: 0 };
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
  return { disclosure, extraBytes, fragmentBytes: slotExtraFragmentBytes(slot, isPassage) };
}

function fitSlotPrefixToAllowance(
  slot: PoolSlot,
  baseIndex: InformationIndex,
  allowanceTokens: number,
  anchorDisclosure?: SourceDisclosure,
  isPassage = false
): string | undefined {
  if (slot.end_byte - slot.start_byte <= 0 || allowanceTokens <= 1) return undefined;
  const { disclosure, extraBytes, fragmentBytes } = slotDisclosureAndExtras(slot, baseIndex, isPassage);
  let disclosureBytes = disclosure === undefined ? 0 : Buffer.byteLength(JSON.stringify({ source_disclosure: disclosure }), "utf8");
  if (disclosure !== undefined && anchorDisclosure !== undefined) {
    disclosureBytes -= sourceDisclosureFieldByteSavings(disclosure, anchorDisclosure);
  }
  const metadataBytes = disclosureBytes + extraBytes + fragmentBytes;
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
  const isPassage = input.response_view === "passage";
  const t = slot.entry.target as Extract<IndexEntry["target"], { kind: "source_evidence" }>;
  // Extra fragments live outside the primary [start_byte, encodedEnd) window in passage view.
  const preservedExtra = slot.extra_fragments?.filter((f) => !(f.start_byte >= slot.start_byte && f.end_byte <= encodedEnd));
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
    ...(preservedExtra !== undefined && preservedExtra.length > 0 ? { extra_fragments: preservedExtra } : {})
  };
  const intervals = slotIntervals(trimmedSlot, slot.start_byte, encodedEnd, isPassage, preservedExtra);
  const obligations = collectCandidateObligationIds({ intervals, workspaceId: input.workspace_id, taskEvidence: baseTask, ...(manifestPins === undefined ? {} : { manifestPins }) });
  const cand: PackCandidatePassage = {
    candidate_id: `cand-loop-${pos}-${suffix}`, root_id: t.root_id, source_version: t.source_version, content_digest: t.content_digest,
    intervals, unlocked_component_ids: [], access_position: pos * 4 + variantRank,
    obligation_ids: obligations.length === 0 && trialAcquiredRootIds.has(t.root_id) ? [`acquired:${t.root_id}`] : obligations
  };
  return { cand, slot: trimmedSlot };
}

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

/** Checks whether a set of root slot overrides satisfies both encoded token allowance and union bytes. */
export function slotsFitTokenBudget(
  roots: readonly string[],
  overrides: ReadonlyMap<string, PoolSlot>,
  pool: Readonly<{ byRoot: Map<string, PoolSlot> }>,
  baseIndex: InformationIndex,
  nonSourceCount: number,
  workspaceId: string,
  maxTotalTokens: number,
  isPassage = false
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
      intervals: slotIntervals(slot, slot.start_byte, slot.end_byte, isPassage, slot.extra_fragments),
      unlocked_component_ids: [], obligation_ids: [], access_position: i
    });
    const { disclosure, extraBytes, fragmentBytes } = slotDisclosureAndExtras(slot, baseIndex, isPassage);
    let disclosureBytes = disclosure === undefined ? 0 : Buffer.byteLength(JSON.stringify({ source_disclosure: disclosure }), "utf8");
    if (usePageDelta && disclosure !== undefined) {
      if (anchorDisclosure === undefined) anchorDisclosure = disclosure;
      else disclosureBytes -= sourceDisclosureFieldByteSavings(disclosure, anchorDisclosure);
    }
    usedTokens += Math.max(1, Buffer.byteLength(slot.preview, "utf8") + disclosureBytes + extraBytes + fragmentBytes);
    if (usedTokens > maxTotalTokens) return false;
  }
  return computeVersionedIntervalUnionBytes(cands, workspaceId) <= maxTotalTokens;
}

/** Builds per-root shared-allowance slot trims while keeping witnesses and extra fragments intact. */
export function buildIncrementalShareSlots(
  roots: readonly string[],
  pool: Readonly<{ byRoot: Map<string, PoolSlot> }>,
  baseIndex: InformationIndex,
  baseTask: RecallTaskEvidenceContext,
  input: ConditionalFieldRecallRequest,
  maxTotalTokens: number,
  singletonSlotByRoot: ReadonlyMap<string, PoolSlot>,
  witnessSlotByRoot: ReadonlyMap<string, PoolSlot>
): Map<string, PoolSlot> {
  const isPassage = input.response_view === "passage";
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
    const { disclosure } = slotDisclosureAndExtras(rawSlot, baseIndex, isPassage);
    const sharePreview = fitSlotPrefixToAllowance(rawSlot, baseIndex, perRootAllowance, idx > 0 ? anchor : undefined, isPassage);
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

export type RepackSlotTrial = Readonly<{ roots: string[]; slotMap: ReadonlyMap<string, PoolSlot> }>;

/** Classifies a pool root's task obligation tier: 2 = real task obligation, 1 = acquired-only, 0 = none. */
export function rootObligationTier(
  rootId: string,
  candsByRoot: ReadonlyMap<string, readonly PackCandidatePassage[]>
): 0 | 1 | 2 {
  const obsIds = candsByRoot.get(rootId)?.[0]?.obligation_ids ?? [];
  if (obsIds.some((id) => !id.startsWith("acquired:"))) return 2;
  if (obsIds.some((id) => id.startsWith("acquired:"))) return 1;
  return 0;
}

/** Builds incremental fallback roots (up to maxSourceSlots), displacing trailing lower-tier incumbents for added obligation roots. */
export function buildFallbackIncrementalRoots(
  rawIncumbent: readonly string[],
  pendingAdditions: readonly string[],
  maxSourceSlots: number,
  candsByRoot: ReadonlyMap<string, readonly PackCandidatePassage[]>
): string[] {
  const roots = [...rawIncumbent];
  const prioritized = [...pendingAdditions].sort((a, b) => rootObligationTier(b, candsByRoot) - rootObligationTier(a, candsByRoot));
  const displacedAdded = new Set<string>();
  for (const id of prioritized) {
    if (roots.length < maxSourceSlots) {
      roots.push(id);
      displacedAdded.add(id);
      continue;
    }
    const addTier = rootObligationTier(id, candsByRoot);
    if (addTier === 0) continue;
    let victimIdx = -1;
    let lowestTier: 0 | 1 | 2 = addTier;
    for (let idx = roots.length - 1; idx >= 0; idx -= 1) {
      const candId = roots[idx]!;
      if (displacedAdded.has(candId)) continue;
      const tier = rootObligationTier(candId, candsByRoot);
      if (tier < lowestTier) {
        lowestTier = tier;
        victimIdx = idx;
        if (tier === 0) break;
      }
    }
    if (victimIdx !== -1) {
      roots.splice(victimIdx, 1);
      roots.push(id);
      displacedAdded.add(id);
    }
  }
  return roots;
}

/** Drops the trailing-most lowest-tier root from trimmed in place, returning false when empty. */
export function dropTrailingLowestTierRoot(trimmed: string[], candsByRoot: ReadonlyMap<string, readonly PackCandidatePassage[]>): boolean {
  let dropIdx = -1;
  let lowestTier: 0 | 1 | 2 = 2;
  for (let idx = trimmed.length - 1; idx >= 0; idx -= 1) {
    const tier = rootObligationTier(trimmed[idx]!, candsByRoot);
    if (tier < lowestTier || (tier === lowestTier && dropIdx === -1)) {
      lowestTier = tier;
      dropIdx = idx;
      if (tier === 0) break;
    }
  }
  if (dropIdx === -1) return false;
  trimmed.splice(dropIdx, 1);
  return true;
}

/** Builds distinct byte-fitting candidate slot trials for one fixed trimmed root list. */
export function collectWidthTrials(params: Readonly<{
  trimmed: readonly string[]; pool: Readonly<{ byRoot: Map<string, PoolSlot> }>; baseIndex: InformationIndex;
  baseTask: RecallTaskEvidenceContext; input: ConditionalFieldRecallRequest; maxTotalTokens: number; meter?: SourceSemanticResourceLedger;
  nonSourceCount: number; isPassage: boolean; selectedSlotByRoot: ReadonlyMap<string, PoolSlot>;
  singletonSlotByRoot: ReadonlyMap<string, PoolSlot>; witnessSlotByRoot: ReadonlyMap<string, PoolSlot>;
}>): RepackSlotTrial[] {
  const { trimmed, pool, baseIndex, baseTask, input, maxTotalTokens, nonSourceCount, isPassage, selectedSlotByRoot, singletonSlotByRoot, witnessSlotByRoot } = params;
  params.meter?.charge(1, 0, "repack width candidate probe");
  const shareSlots = buildIncrementalShareSlots(trimmed, pool, baseIndex, baseTask, input, maxTotalTokens, singletonSlotByRoot, witnessSlotByRoot);
  const witnessSlots = new Map<string, PoolSlot>();
  for (const r of trimmed) {
    const s = witnessSlotByRoot.get(r) ?? shareSlots.get(r) ?? selectedSlotByRoot.get(r);
    if (s !== undefined) witnessSlots.set(r, s);
  }
  const seenKeys = new Set<string>();
  const fitted: RepackSlotTrial[] = [];
  for (const candMap of [selectedSlotByRoot, shareSlots, witnessSlots]) {
    if (!slotsFitTokenBudget(trimmed, candMap, pool, baseIndex, nonSourceCount, input.workspace_id, maxTotalTokens, isPassage)) continue;
    const key = trimmed.map((r) => {
      const s = candMap.get(r) ?? pool.byRoot.get(r)!;
      return `${r}:${s.start_byte}-${s.end_byte}:${s.extra_fragments?.length ?? 0}`;
    }).join("|");
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    fitted.push({ roots: [...trimmed], slotMap: candMap });
  }
  return fitted;
}

/** Finds byte-fitting trials at current width or next narrower width by dropping trailing lowest-tier roots. */
export function nextFittingWidthTrials(params: Readonly<{
  trimmed: string[]; pool: Readonly<{ byRoot: Map<string, PoolSlot> }>; baseIndex: InformationIndex;
  baseTask: RecallTaskEvidenceContext; input: ConditionalFieldRecallRequest; maxTotalTokens: number; meter?: SourceSemanticResourceLedger;
  nonSourceCount: number; isPassage: boolean; selectedSlotByRoot: ReadonlyMap<string, PoolSlot>;
  singletonSlotByRoot: ReadonlyMap<string, PoolSlot>; witnessSlotByRoot: ReadonlyMap<string, PoolSlot>;
  candsByRoot: ReadonlyMap<string, readonly PackCandidatePassage[]>;
}>): RepackSlotTrial[] {
  let fitted = collectWidthTrials(params);
  while (fitted.length === 0 && dropTrailingLowestTierRoot(params.trimmed, params.candsByRoot)) {
    fitted = collectWidthTrials(params);
  }
  return fitted;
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
