import {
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
import { observationOperandSpans, observationSpanMatchesPin } from "../observation/physical-interval-coverage.js";
import { collectCandidateObligationIds } from "../observation/task-observation-loop.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import { completeSourceDeliveryEnd, sourceDeliveryEnds, sourceDeliveryPrefix } from "./source-delivery-prefix.js";
import { projectSourceDisclosure } from "./source-disclosure.js";
import type { ExtraFragment, PoolSlot } from "./task-pinned-hydration.js";

type RepackSlotTrial = Readonly<{ roots: string[]; slotMap: ReadonlyMap<string, PoolSlot> }>;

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

function slotExtraFragmentBytes(slot: PoolSlot, isPassage: boolean, perFragFraming = 96): number {
  if (!isPassage || slot.extra_fragments === undefined || slot.extra_fragments.length === 0) return 0;
  // passageEnrichmentRowCharge charges max(rawFragBytes, jsonDelta); include JSON wrapper + PassageFragment framing.
  const rawBytes = slot.extra_fragments.reduce((sum, f) => sum + Math.max(0, Buffer.byteLength(f.text, "utf8"), f.end_byte - f.start_byte), 0);
  const jsonBytes = Buffer.byteLength(JSON.stringify(slot.extra_fragments), "utf8") + slot.extra_fragments.length * perFragFraming;
  return Math.max(rawBytes, jsonBytes);
}

function slotDisclosureAndExtras(
  slot: PoolSlot,
  baseIndex: InformationIndex,
  isPassage: boolean
): Readonly<{ disclosure?: SourceDisclosure; extraBytes: number; fragmentBytes: number; optionalReasonBytes: number }> {
  const t = slot.entry.target;
  if (t.kind !== "source_evidence") return { extraBytes: 0, fragmentBytes: 0, optionalReasonBytes: 0 };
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
  const reasons = slot.metadata?.source_lookup_reasons;
  const optionalReasonBytes = reasons === undefined
    ? 0
    : Math.max(0, Buffer.byteLength(JSON.stringify({ evidencePointers, stagedWarnings, source_lookup_reasons: reasons }), "utf8") - extraBytes);
  return { disclosure, extraBytes, fragmentBytes: slotExtraFragmentBytes(slot, isPassage), optionalReasonBytes };
}

export function fitSlotPrefixToAllowance(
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

export function slotRequiredWitnessEnd(slot: PoolSlot, workspaceId: string, baseTask: RecallTaskEvidenceContext): number | undefined {
  const t = slot.entry.target;
  if (t.kind !== "source_evidence") return undefined;
  let maxEnd = 0;
  const considerSpan = (sp: Readonly<{ workspace_id?: string; root_id: string; source_version: string; content_digest: string; abs_start: number; abs_end: number }>) => {
    if ((sp.workspace_id ?? workspaceId) !== t.workspace_id || sp.root_id !== t.root_id || sp.source_version !== t.source_version || sp.content_digest !== t.content_digest) return;
    if (sp.abs_start >= slot.start_byte && sp.abs_end <= slot.end_byte && sp.abs_end > maxEnd) maxEnd = sp.abs_end;
  };
  for (const obs of baseTask.observations) {
    if (obs.workspace_id !== workspaceId) continue;
    for (const span of observationOperandSpans(obs)) {
      if (observationSpanMatchesPin(span, obs)) considerSpan(span);
    }
  }
  for (const eq of baseTask.equality_edges ?? []) for (const sp of eq.supporting_spans) considerSpan(sp);
  for (const df of baseTask.difference_edges ?? []) for (const sp of df.supporting_spans) considerSpan(sp);
  for (const gc of baseTask.guard_constraints ?? []) {
    if (gc.provenance.kind === "source_witness") for (const sp of gc.provenance.supporting_spans) considerSpan(sp);
  }
  return maxEnd > slot.start_byte ? maxEnd : undefined;
}

export function minimalWitnessPrefix(slot: PoolSlot, requiredEnd: number): string | undefined {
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

export function makeTrimmedSlotView(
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

/** Checks whether a set of root slot overrides satisfies both encoded token allowance and union bytes. */
export function slotsFitTokenBudget(
  roots: readonly string[],
  overrides: ReadonlyMap<string, PoolSlot>,
  pool: Readonly<{ byRoot: Map<string, PoolSlot> }>,
  baseIndex: InformationIndex,
  nonSourceCount: number,
  workspaceId: string,
  maxTotalTokens: number,
  isPassage = false,
  maxEncodedBytes?: number
): boolean {
  const cands: PackCandidatePassage[] = [];
  const usePageDelta = roots.length + nonSourceCount > 1;
  let anchorDisclosure: SourceDisclosure | undefined;
  let usedTokens = 0;
  let usedEssentialAndPreview = 0;
  let totalFragmentBytes = 0;
  let passagePayloadFloor = roots.length * 120;
  const reasonDeltas: Array<{ previewPlusEssential: number; optionalBytes: number }> = [];
  for (let i = 0; i < roots.length; i += 1) {
    const slot = overrides.get(roots[i]!) ?? pool.byRoot.get(roots[i]!);
    if (slot === undefined || slot.entry.target.kind !== "source_evidence") return false;
    const t = slot.entry.target;
    cands.push({
      candidate_id: `inc-${i}`, root_id: t.root_id, source_version: t.source_version, content_digest: t.content_digest,
      intervals: slotIntervals(slot, slot.start_byte, slot.end_byte, isPassage, slot.extra_fragments),
      unlocked_component_ids: [], obligation_ids: [], access_position: i
    });
    const { disclosure, extraBytes, fragmentBytes, optionalReasonBytes } = slotDisclosureAndExtras(slot, baseIndex, isPassage);
    let disclosureBytes = disclosure === undefined ? 0 : Buffer.byteLength(JSON.stringify({ source_disclosure: disclosure }), "utf8");
    if (usePageDelta && disclosure !== undefined) {
      if (anchorDisclosure === undefined) anchorDisclosure = disclosure;
      else disclosureBytes -= sourceDisclosureFieldByteSavings(disclosure, anchorDisclosure);
    }
    const previewBytes = Buffer.byteLength(slot.preview, "utf8");
    const baseRow = Math.max(1, previewBytes + disclosureBytes + extraBytes);
    usedEssentialAndPreview += baseRow;
    totalFragmentBytes += fragmentBytes;
    passagePayloadFloor += previewBytes + slotExtraFragmentBytes(slot, isPassage, 36);
    usedTokens += Math.max(1, baseRow + fragmentBytes);
    if (usedTokens > maxTotalTokens) return false;
    reasonDeltas.push({ previewPlusEssential: baseRow, optionalBytes: optionalReasonBytes });
  }
  if (isPassage && reasonDeltas.some((r) => r.optionalBytes > 0)) {
    let optionalAllowance = Math.max(0, maxTotalTokens - usedEssentialAndPreview);
    let usedBaseBytes = 0;
    for (const row of reasonDeltas) {
      const include = row.optionalBytes > 0 && row.optionalBytes <= optionalAllowance && row.previewPlusEssential + row.optionalBytes < maxTotalTokens - usedBaseBytes;
      if (include) { optionalAllowance -= row.optionalBytes; usedBaseBytes += row.previewPlusEssential + row.optionalBytes; }
      else usedBaseBytes += row.previewPlusEssential;
    }
    if (usedBaseBytes + totalFragmentBytes > maxTotalTokens) return false;
  }
  if (isPassage && maxEncodedBytes !== undefined && passagePayloadFloor > maxEncodedBytes) return false;
  return computeVersionedIntervalUnionBytes(cands, workspaceId) <= maxTotalTokens;
}

/** Builds per-root shared-allowance slot trims while keeping witnesses and extra fragments intact. */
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

/** Classifies a pool root's task obligation tier across all variants: 2 = real task obligation, 1 = acquired-only, 0 = none. */
function rootObligationTier(
  rootId: string,
  candsByRoot: ReadonlyMap<string, readonly PackCandidatePassage[]>
): 0 | 1 | 2 {
  let best: 0 | 1 | 2 = 0;
  for (const cand of candsByRoot.get(rootId) ?? []) {
    for (const id of cand.obligation_ids) {
      if (!id.startsWith("acquired:")) return 2;
      best = 1;
    }
  }
  return best;
}

function rootRealObligations(rootId: string, candsByRoot: ReadonlyMap<string, readonly PackCandidatePassage[]>): Set<string> {
  const obs = new Set<string>();
  for (const cand of candsByRoot.get(rootId) ?? []) {
    for (const id of cand.obligation_ids) {
      if (!id.startsWith("acquired:")) obs.add(id);
    }
  }
  return obs;
}

function isRedundantObligationRoot(
  rootId: string,
  allRoots: readonly string[],
  obsByRoot: ReadonlyMap<string, ReadonlySet<string>>
): boolean {
  const mine = obsByRoot.get(rootId);
  if (mine === undefined || mine.size === 0) return false;
  for (const ob of mine) {
    let coveredElsewhere = false;
    for (const other of allRoots) {
      if (other === rootId) continue;
      if (obsByRoot.get(other)?.has(ob)) { coveredElsewhere = true; break; }
    }
    if (!coveredElsewhere) return false;
  }
  return true;
}

/** Builds incremental fallback roots (up to maxSourceSlots), displacing trailing zero-obligation or redundant incumbents for added obligation roots. */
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
    if (victimIdx === -1 && addTier === 2) {
      const obsByRoot = new Map(roots.map((r) => [r, rootRealObligations(r, candsByRoot)]));
      const existingObs = new Set<string>();
      for (const s of obsByRoot.values()) for (const ob of s) existingObs.add(ob);
      const addsNovel = [...rootRealObligations(id, candsByRoot)].some((ob) => !existingObs.has(ob));
      if (addsNovel) {
        for (let idx = roots.length - 1; idx >= 0; idx -= 1) {
          const candId = roots[idx]!;
          if (!displacedAdded.has(candId) && isRedundantObligationRoot(candId, roots, obsByRoot)) {
            victimIdx = idx;
            break;
          }
        }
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

/** Drops the trailing-most lowest-priority root (zero-obligation -> acquired-only -> redundant incumbent -> unique incumbent -> added). */
export function dropTrailingLowestTierRoot(
  trimmed: string[],
  candsByRoot: ReadonlyMap<string, readonly PackCandidatePassage[]>,
  preferredRoots?: ReadonlySet<string>
): boolean {
  if (trimmed.length === 0) return false;
  const obsByRoot = new Map(trimmed.map((r) => [r, rootRealObligations(r, candsByRoot)]));
  let dropIdx = -1;
  let bestPriority = Infinity;
  for (let idx = trimmed.length - 1; idx >= 0; idx -= 1) {
    const id = trimmed[idx]!;
    const tier = rootObligationTier(id, candsByRoot);
    let priority: number;
    if (tier === 0) priority = 0;
    else if (tier === 1) priority = 1;
    else {
      const redundant = isRedundantObligationRoot(id, trimmed, obsByRoot);
      const preferred = preferredRoots?.has(id) === true;
      priority = redundant ? (preferred ? 3 : 2) : (preferred ? 5 : 4);
    }
    if (priority < bestPriority) {
      bestPriority = priority;
      dropIdx = idx;
      if (priority === 0) break;
    }
  }
  if (dropIdx === -1) return false;
  trimmed.splice(dropIdx, 1);
  return true;
}

/** Builds distinct byte-fitting candidate slot trials for one fixed trimmed root list. */
function collectWidthTrials(params: Readonly<{
  trimmed: readonly string[]; pool: Readonly<{ byRoot: Map<string, PoolSlot> }>; baseIndex: InformationIndex;
  baseTask: RecallTaskEvidenceContext; input: ConditionalFieldRecallRequest; maxTotalTokens: number; maxEncodedBytes?: number;
  meter?: SourceSemanticResourceLedger; nonSourceCount: number; isPassage: boolean;
  selectedSlotByRoot: ReadonlyMap<string, PoolSlot>; singletonSlotByRoot: ReadonlyMap<string, PoolSlot>;
  witnessSlotByRoot: ReadonlyMap<string, PoolSlot>;
}>): RepackSlotTrial[] {
  const { trimmed, pool, baseIndex, baseTask, input, maxTotalTokens, maxEncodedBytes, nonSourceCount, isPassage, selectedSlotByRoot, singletonSlotByRoot, witnessSlotByRoot } = params;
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
    if (!slotsFitTokenBudget(trimmed, candMap, pool, baseIndex, nonSourceCount, input.workspace_id, maxTotalTokens, isPassage, maxEncodedBytes)) continue;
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
  baseTask: RecallTaskEvidenceContext; input: ConditionalFieldRecallRequest; maxTotalTokens: number; maxEncodedBytes?: number;
  meter?: SourceSemanticResourceLedger; nonSourceCount: number; isPassage: boolean;
  selectedSlotByRoot: ReadonlyMap<string, PoolSlot>; singletonSlotByRoot: ReadonlyMap<string, PoolSlot>;
  witnessSlotByRoot: ReadonlyMap<string, PoolSlot>; candsByRoot: ReadonlyMap<string, readonly PackCandidatePassage[]>;
  preferredRoots?: ReadonlySet<string>;
}>): RepackSlotTrial[] {
  let fitted = collectWidthTrials(params);
  while (fitted.length === 0 && dropTrailingLowestTierRoot(params.trimmed, params.candsByRoot, params.preferredRoots)) {
    fitted = collectWidthTrials(params);
  }
  return fitted;
}
