import { mergeVersionedPhysicalIntervals } from "@do-soul/alaya-core";
import type { PhysicalByteInterval } from "@do-soul/alaya-protocol";
import { parseUtcCalendarDayMs } from "./qa-answer-context.js";
import { extractVerbatimTurnSlice, formatPinnedExcerptLine, locateVerbatimQuoteSpan, type ConvergeQaMatchedQuote } from "./qa-chunked-reader.js";
import type { QaDeliveredCandidate } from "./qa-harness.js";
import { compactLowerTierDistractors } from "./qa-session-passage-pack.js";
import {
  boundWitnessCandidatePreservingProofSpans, candidateCoversProofPin, clampHighSurrogateBoundary,
  extractProtectedProofCharRanges, projectCandidateSlice, projectSegmentsThroughContentEdit, type QaContentKeptRange
} from "./qa-visible-calculation.js";

export interface DistilledProofOptions {
  readonly recoverableProofPins?: readonly PhysicalByteInterval[];
  readonly workspaceId?: string;
}

export const TOP_TIER_ANCHOR_PASSAGES = 2;
export const MAX_DISTILLED_UNION_PASSAGES = 32;
export const MAX_DISTILLED_UNION_CHARS = 22_000;
const MAX_SINGLE_UNION_PASSAGE_CHARS = 10_000;
const MAX_POST_MERGE_PINNED_QUOTES = 24;
const MAX_POST_MERGE_QUOTE_CHARS = 280;
const BOUNDED_ORIGIN = new WeakMap<QaDeliveredCandidate, QaDeliveredCandidate>();
export const resolveCandidateOrigin = (c: QaDeliveredCandidate): QaDeliveredCandidate => { let cur = c; while (BOUNDED_ORIGIN.has(cur)) cur = BOUNDED_ORIGIN.get(cur)!; return cur; };

const normalizeExcerptSnippet = (text: string): string => text.replace(/^\.{3}|(?:\.{3})$/gu, "").replace(/\s+/gu, " ").trim();

function registerBounded(cand: QaDeliveredCandidate, nextCand: QaDeliveredCandidate | string): QaDeliveredCandidate {
  const bounded = typeof nextCand === "string"
    ? (nextCand === cand.content ? cand : { ...cand, content: nextCand })
    : nextCand;
  if (bounded === cand) return cand;
  BOUNDED_ORIGIN.set(bounded, cand);
  return bounded;
}

function boundUnionCandidate(cand: QaDeliveredCandidate): QaDeliveredCandidate {
  return cand.content.length <= MAX_SINGLE_UNION_PASSAGE_CHARS
    ? cand
    : registerBounded(cand, projectCandidateSlice(cand, 0, MAX_SINGLE_UNION_PASSAGE_CHARS));
}

function formatCompactVerifiedTurn(seg: string, slice: string): string {
  const segNorm = seg.replace(/\s+/gu, " ").trim();
  if (segNorm.length <= 320) return seg;
  const speakerPrefix = /^(?:Assistant:\s*|User:\s*(?:[^:\r\n]{1,32}:\s*)?)/u.exec(seg)?.[0] ?? "";
  const snippet = normalizeExcerptSnippet(slice);
  if (speakerPrefix.length > 0 && !snippet.startsWith(speakerPrefix.trimEnd())) return `${speakerPrefix}${snippet}`;
  return snippet;
}

function extractMinimalVerifiedCore(seg: string, rawQuote: string, maxBudget?: number): string | undefined {
  const segText = seg.replace(/\s+/gu, " ").trim();
  const span = locateVerbatimQuoteSpan(segText, rawQuote);
  if (span === undefined) return undefined;
  const speakerPrefix = /^(?:Assistant:\s*|User:\s*(?:[^:\r\n]{1,32}:\s*)?)/u.exec(segText)?.[0] ?? "";
  const coreStart = Math.max(speakerPrefix.length, span.start);
  const coreSpan = segText.slice(coreStart, span.end);
  if (maxBudget !== undefined && segText.length <= maxBudget) return segText;
  const leadDots = coreStart > speakerPrefix.length ? "..." : "";
  if (maxBudget === undefined) return `${speakerPrefix}${leadDots}${coreSpan}`;
  const avail = Math.max(0, maxBudget - speakerPrefix.length - 6);
  if (avail <= coreSpan.length) {
    const fittedLead = speakerPrefix.length + leadDots.length + coreSpan.length <= maxBudget ? leadDots : "";
    return `${speakerPrefix}${fittedLead}${coreSpan}`;
  }
  const extra = avail - coreSpan.length;
  let winStart = Math.max(speakerPrefix.length, coreStart - Math.floor(extra / 2));
  const winEnd = Math.min(segText.length, winStart + avail);
  winStart = Math.max(speakerPrefix.length, winEnd - avail);
  const body = segText.slice(winStart, winEnd).trim();
  return `${speakerPrefix}${winStart > speakerPrefix.length ? "..." : ""}${body}${winEnd < segText.length ? "..." : ""}`;
}

function extractVerbatimQuoteWindowInRetained(
  seg: string,
  rawQuote: string,
  normContent: string,
  maxChars = MAX_POST_MERGE_QUOTE_CHARS
): string | undefined {
  const segText = seg.replace(/\s+/gu, " ").trim();
  const span = locateVerbatimQuoteSpan(segText, rawQuote);
  if (span === undefined) return undefined;
  const core = segText.slice(span.start, span.end);
  if (core.length === 0 || !normContent.includes(core)) return undefined;
  if (core.length > maxChars) {
    return maxChars > 3 ? `${core.slice(0, maxChars - 3).trimEnd()}...` : core.slice(0, maxChars);
  }
  const dotsAllowance = 6;
  const growLimit = Math.max(core.length, maxChars - dotsAllowance);
  let winStart = span.start;
  let winEnd = span.end;
  while (winEnd - winStart < growLimit) {
    let grew = false;
    if (winStart > 0 && normContent.includes(segText.slice(winStart - 1, winEnd))) {
      winStart -= 1;
      grew = true;
    }
    if (winEnd - winStart < growLimit && winEnd < segText.length && normContent.includes(segText.slice(winStart, winEnd + 1))) {
      winEnd += 1;
      grew = true;
    }
    if (!grew) break;
  }
  const body = segText.slice(winStart, winEnd).trim();
  const result = `${winStart > 0 ? "..." : ""}${body}${winEnd < segText.length ? "..." : ""}`;
  if (result.length <= maxChars) return result;
  return body.length <= maxChars ? body : core;
}

interface VerifiedQuotedTurn {
  readonly seg: string;
  readonly slice: string;
  readonly quote: string;
  readonly coreBody: string;
  readonly minCore: string;
}

function collectVerifiedQuotedTurns(
  visible: string,
  quotesForCand: readonly ConvergeQaMatchedQuote[]
): VerifiedQuotedTurn[] {
  const verified: VerifiedQuotedTurn[] = [];
  const seenSnippets = new Set<string>();
  for (const q of quotesForCand) {
    const ext = q.seg !== undefined && q.slice !== undefined
      ? { seg: q.seg, slice: q.slice }
      : extractVerbatimTurnSlice(visible, q.quote);
    if (ext === undefined || ext.slice.length === 0) continue;
    const snippet = normalizeExcerptSnippet(ext.slice);
    if (snippet.length === 0 || seenSnippets.has(snippet)) continue;
    seenSnippets.add(snippet);
    const segText = ext.seg.replace(/\s+/gu, " ").trim();
    const span = locateVerbatimQuoteSpan(segText, q.quote);
    const coreBody = span !== undefined ? segText.slice(span.start, span.end) : snippet;
    const minCore = extractMinimalVerifiedCore(ext.seg, q.quote) ?? formatCompactVerifiedTurn(ext.seg, ext.slice);
    verified.push({ seg: ext.seg, slice: ext.slice, quote: q.quote, coreBody, minCore });
  }
  return verified;
}

function minQuotedFloorChars(visibleLength: number, verified: readonly VerifiedQuotedTurn[]): number {
  if (verified.length === 0) return 0;
  const rawFloor = verified.reduce((sum, item) => sum + item.minCore.length, 0) + (verified.length - 1);
  return Math.min(visibleLength, rawFloor);
}

function boundQuotedCandidate(
  cand: QaDeliveredCandidate,
  capForCand: number,
  verified: readonly VerifiedQuotedTurn[]
): QaDeliveredCandidate {
  const visibleCand = projectCandidateSlice(cand, 0, MAX_SINGLE_UNION_PASSAGE_CHARS);
  const visible = visibleCand.content;
  if (visible.length <= capForCand) return registerBounded(cand, visibleCand);
  const headCand = projectCandidateSlice(visibleCand, 0, capForCand);
  const normHead = headCand.content.replace(/\s+/gu, " ");
  if (verified.every((item) => normHead.includes(item.coreBody) && normHead.includes(normalizeExcerptSnippet(item.slice)))) {
    return registerBounded(cand, headCand);
  }
  const sep = "\n[...]\n";
  const prependPrefix = (block: string): string => {
    const prefixBudget = capForCand - block.length - sep.length;
    return prefixBudget >= 40 ? `${visible.slice(0, clampHighSurrogateBoundary(visible, prefixBudget, "floor")).trimEnd()}${sep}${block}` : block;
  };
  const turnBlock = verified.map((v) => formatCompactVerifiedTurn(v.seg, v.slice)).join("\n");
  const normTurnBlock = turnBlock.replace(/\s+/gu, " ");
  if (turnBlock.length <= capForCand && verified.every((item) => normTurnBlock.includes(item.coreBody))) {
    return registerBounded(cand, prependPrefix(turnBlock).slice(0, capForCand));
  }
  const minTotal = verified.reduce((sum, v) => sum + v.minCore.length, 0) + (verified.length - 1);
  const perSurplus = Math.floor(Math.max(0, capForCand - minTotal) / verified.length);
  const narrowedBlock = verified
    .map((v) => extractMinimalVerifiedCore(v.seg, v.quote, v.minCore.length + perSurplus) ?? v.minCore)
    .join("\n");
  return registerBounded(cand, prependPrefix(narrowedBlock).slice(0, capForCand));
}

/**
 * Reserves space for receipt proof witness passages first, then keeps top-2 recall anchors,
 * Map-quoted candidates, and remaining Map-converged candidates within the union budget.
 */
export function mergeTopAnchorsWithMapHits(
  convergedCandidates: readonly QaDeliveredCandidate[],
  allPacked: readonly QaDeliveredCandidate[],
  matchedQuotes: readonly ConvergeQaMatchedQuote[] = [],
  proofOptions?: DistilledProofOptions
): QaDeliveredCandidate[] {
  const proofPins = proofOptions?.recoverableProofPins ?? [], ws = proofOptions?.workspaceId ?? "";
  const mergedProof = proofPins.length > 0 ? mergeVersionedPhysicalIntervals(proofPins, ws) : undefined;
  const matchedCandidates = new Set(matchedQuotes.flatMap((q) => (q.candidate !== undefined ? [q.candidate] : [])));
  const fallbackObjectIds = new Set(matchedQuotes.flatMap((q) => (q.candidate === undefined ? [q.objectId] : [])));
  const isMatched = (c: QaDeliveredCandidate): boolean => matchedCandidates.has(c) || fallbackObjectIds.has(c.objectId);
  const witnessList = mergedProof === undefined ? [] : allPacked.filter((c) => candidateCoversProofPin(c, mergedProof, ws)).slice(0, MAX_DISTILLED_UNION_PASSAGES);
  const witnessSet = new Set(witnessList);
  const anchors = allPacked.slice(0, TOP_TIER_ANCHOR_PASSAGES);
  const quotedList: QaDeliveredCandidate[] = [], quotedSet = new Set<QaDeliveredCandidate>();
  const pushQuoted = (cand: QaDeliveredCandidate): void => {
    if (witnessSet.has(cand) || quotedSet.has(cand) || quotedList.length >= MAX_DISTILLED_UNION_PASSAGES) return;
    quotedSet.add(cand); quotedList.push(cand);
  };
  for (const cand of anchors) if (isMatched(cand)) pushQuoted(cand);
  for (const cand of convergedCandidates) if (isMatched(cand)) pushQuoted(cand);

  const kept = new Set<QaDeliveredCandidate>(), out: QaDeliveredCandidate[] = [];
  let chars = 0;
  const totalWitnessChars = witnessList.reduce((s, c) => s + Math.min(c.content.length, MAX_SINGLE_UNION_PASSAGE_CHARS), 0);
  const witnessPerCap = witnessList.length === 0 ? MAX_SINGLE_UNION_PASSAGE_CHARS : totalWitnessChars <= MAX_DISTILLED_UNION_CHARS
    ? MAX_SINGLE_UNION_PASSAGE_CHARS : Math.max(1_200, Math.floor(MAX_DISTILLED_UNION_CHARS / witnessList.length));
  for (const cand of witnessList) {
    if (out.length >= MAX_DISTILLED_UNION_PASSAGES) break;
    const bounded = registerBounded(cand, boundWitnessCandidatePreservingProofSpans(cand, witnessPerCap, proofPins, ws));
    if (chars + bounded.content.length <= MAX_DISTILLED_UNION_CHARS || out.length === 0) {
      kept.add(cand); out.push(bounded); chars += bounded.content.length;
    }
  }

  const remainingUnionBudget = Math.max(0, MAX_DISTILLED_UNION_CHARS - chars);
  const rawQuotedSum = quotedList.reduce((sum, cand) => sum + Math.min(cand.content.length, MAX_SINGLE_UNION_PASSAGE_CHARS), 0);
  const verifiedByCand = new Map<QaDeliveredCandidate, VerifiedQuotedTurn[]>(), minFloorByCand = new Map<QaDeliveredCandidate, number>();
  let totalMinFloor = 0;
  for (const cand of quotedList) {
    const visible = cand.content.slice(0, MAX_SINGLE_UNION_PASSAGE_CHARS);
    const quotesForCand = matchedQuotes.filter((q) => q.candidate === cand || (q.candidate === undefined && q.objectId === cand.objectId));
    const verified = collectVerifiedQuotedTurns(visible, quotesForCand);
    const floor = minQuotedFloorChars(visible.length, verified);
    verifiedByCand.set(cand, verified); minFloorByCand.set(cand, floor); totalMinFloor += floor;
  }
  const baseSurplus = quotedList.length === 0 ? 0 : Math.floor(Math.max(0, remainingUnionBudget - totalMinFloor) / quotedList.length);
  const boundedQuotedByCand = new Map<QaDeliveredCandidate, QaDeliveredCandidate>();
  let remainingQuotedChars = 0;
  for (const cand of quotedList) {
    const capForCand = rawQuotedSum <= remainingUnionBudget
      ? MAX_SINGLE_UNION_PASSAGE_CHARS
      : Math.min(MAX_SINGLE_UNION_PASSAGE_CHARS, (minFloorByCand.get(cand) ?? 0) + baseSurplus);
    const bounded = boundQuotedCandidate(cand, capForCand, verifiedByCand.get(cand) ?? []);
    boundedQuotedByCand.set(cand, bounded); remainingQuotedChars += bounded.content.length;
  }
  let remainingQuotedCount = quotedList.length;

  const addCandidate = (cand: QaDeliveredCandidate, bounded: QaDeliveredCandidate): void => {
    kept.add(cand); out.push(bounded); chars += bounded.content.length;
    if (quotedSet.has(cand)) { remainingQuotedCount -= 1; remainingQuotedChars -= bounded.content.length; }
  };
  for (const cand of anchors) {
    if (kept.has(cand)) continue;
    if (quotedSet.has(cand)) {
      const bounded = boundedQuotedByCand.get(cand)!;
      if (out.length < MAX_DISTILLED_UNION_PASSAGES && chars + bounded.content.length <= MAX_DISTILLED_UNION_CHARS) addCandidate(cand, bounded);
    } else {
      const bounded = boundUnionCandidate(cand);
      if (!isMatched(cand) && out.length + 1 + remainingQuotedCount <= MAX_DISTILLED_UNION_PASSAGES && chars + bounded.content.length + remainingQuotedChars <= MAX_DISTILLED_UNION_CHARS) {
        addCandidate(cand, bounded);
      }
    }
  }
  for (const cand of convergedCandidates) {
    if (kept.has(cand) || !quotedSet.has(cand) || out.length >= MAX_DISTILLED_UNION_PASSAGES) continue;
    const bounded = boundedQuotedByCand.get(cand)!;
    if (chars + bounded.content.length <= MAX_DISTILLED_UNION_CHARS) addCandidate(cand, bounded);
  }
  for (const cand of convergedCandidates) {
    if (kept.has(cand) || isMatched(cand)) continue;
    const bounded = boundUnionCandidate(cand);
    if (out.length < MAX_DISTILLED_UNION_PASSAGES && chars + bounded.content.length <= MAX_DISTILLED_UNION_CHARS) addCandidate(cand, bounded);
  }
  return out;
}

function compactAssistantTurnsIfUnquoted(
  cand: QaDeliveredCandidate, candQuotes: readonly ConvergeQaMatchedQuote[],
  protectedRanges: readonly { readonly start: number; readonly end: number }[]
): QaDeliveredCandidate {
  const parts = cand.content.split(/(?=\n(?:User|Assistant):\s)/u);
  if (parts.length < 2) return cand;
  const kept: QaContentKeptRange[] = [], nextParts: string[] = [], sep = "\n[...]\n";
  let origPos = 0, newPos = 0, changed = false;
  for (const rawSeg of parts) {
    const prefixLen = rawSeg.startsWith("\n") ? 1 : 0, turn = rawSeg.slice(prefixLen), turnStart = origPos + prefixLen;
    const normTurn = turn.replace(/\s+/gu, " ").trim();
    const headEnd = clampHighSurrogateBoundary(cand.content, turnStart + 380, "floor");
    const tailStart = clampHighSurrogateBoundary(cand.content, origPos + rawSeg.length - 140, "ceil");
    const overlapsProof = protectedRanges.some((r) => headEnd < r.end && tailStart > r.start);
    const shouldCompact = turn.startsWith("Assistant:") && turn.length > 560 && headEnd < tailStart &&
      !overlapsProof && !candQuotes.some((q) => locateVerbatimQuoteSpan(normTurn, q.quote) !== undefined);
    if (shouldCompact) {
      changed = true;
      const headSlice = cand.content.slice(origPos, headEnd), tailSlice = cand.content.slice(tailStart, origPos + rawSeg.length);
      kept.push({ origStart: origPos, origEnd: headEnd, newStart: newPos });
      kept.push({ origStart: tailStart, origEnd: origPos + rawSeg.length, newStart: newPos + headSlice.length + sep.length });
      nextParts.push(`${headSlice}${sep}${tailSlice}`);
      newPos += headSlice.length + sep.length + tailSlice.length;
    } else {
      kept.push({ origStart: origPos, origEnd: origPos + rawSeg.length, newStart: newPos });
      nextParts.push(rawSeg);
      newPos += rawSeg.length;
    }
    origPos += rawSeg.length;
  }
  if (!changed) return cand;
  const sourceSegments = projectSegmentsThroughContentEdit(cand.content, cand.sourceSegments, kept);
  const compacted = { ...cand, content: nextParts.join(""), ...(sourceSegments === undefined ? {} : { sourceSegments }) };
  BOUNDED_ORIGIN.set(compacted, BOUNDED_ORIGIN.get(cand) ?? cand);
  return compacted;
}

/** Keeps Map-quoted User/Assistant-hit turns and proof witness turns verbatim while compacting long unquoted Assistant turns and lower-tier distractors. */
export function compactPostMapDistilledPassages(
  rawDistilledPassages: readonly QaDeliveredCandidate[], baseTierByObjectId: ReadonlyMap<string, 0 | 1 | 2>,
  matchedQuotes: readonly ConvergeQaMatchedQuote[], charBudget = 22_000, proofOptions?: DistilledProofOptions
): QaDeliveredCandidate[] {
  const proofPins = proofOptions?.recoverableProofPins ?? [], ws = proofOptions?.workspaceId ?? "";
  const compactLongAssistantTurns = rawDistilledPassages.reduce((s, c) => s + c.content.length, 0) > 14_000;
  const prepared: QaDeliveredCandidate[] = [], unquoted: QaDeliveredCandidate[] = [];
  let quotedChars = 0;
  const quotedFlags = rawDistilledPassages.map((cand) => {
    const origin = BOUNDED_ORIGIN.get(cand);
    const candQuotes = matchedQuotes.filter(
      (q) => q.candidate === cand || (origin !== undefined && q.candidate === origin) || (q.candidate === undefined && q.objectId === cand.objectId)
    );
    if (candQuotes.length === 0) {
      const nextUnquoted = compactLongAssistantTurns
        ? compactAssistantTurnsIfUnquoted(cand, [], extractProtectedProofCharRanges(cand, proofPins, ws))
        : cand;
      prepared.push(nextUnquoted); unquoted.push(nextUnquoted); return false;
    }
    const nextCand = compactLongAssistantTurns ? compactAssistantTurnsIfUnquoted(cand, candQuotes, extractProtectedProofCharRanges(cand, proofPins, ws)) : cand;
    prepared.push(nextCand);
    quotedChars += nextCand.content.length;
    return true;
  });
  if (unquoted.length === 0) return prepared;
  const compactedUnquoted = compactLowerTierDistractors(unquoted, baseTierByObjectId, Math.max(0, charBudget - quotedChars), proofPins, ws);
  const sameSlot = (a: QaDeliveredCandidate, b: QaDeliveredCandidate): boolean =>
    a === b || (a.objectId === b.objectId && a.sourceRank === b.sourceRank && a.eventDate === b.eventDate && a.sessionId === b.sessionId);
  const out: QaDeliveredCandidate[] = [];
  let uIdx = 0;
  for (let i = 0; i < prepared.length; i += 1) {
    const cand = prepared[i]!;
    if (quotedFlags[i]) out.push(cand);
    else if (uIdx < compactedUnquoted.length && sameSlot(cand, compactedUnquoted[uIdx]!)) {
      const comp = compactedUnquoted[uIdx++]!;
      if (comp !== cand) BOUNDED_ORIGIN.set(comp, resolveCandidateOrigin(cand));
      out.push(comp);
    }
  }
  return out;
}

/** Resolves Map hits against finalized `[Memory 1..K]` using verbatim segment extraction. */
export function buildPostMergePinnedExcerpts(
  distilledPassages: readonly QaDeliveredCandidate[],
  matchedQuotes: readonly ConvergeQaMatchedQuote[],
  questionDate?: string
): readonly string[] {
  if (matchedQuotes.length === 0) return [];
  const questionDayMs = parseUtcCalendarDayMs(questionDate);
  const nonEmpty = distilledPassages.filter((item) => item.content.length > 0);
  const posByRef = new Map<QaDeliveredCandidate, number>();
  const byObjectId = new Map<string, Array<{ readonly pos: number; readonly candidate: QaDeliveredCandidate }>>();
  nonEmpty.forEach((candidate, idx) => {
    if (!posByRef.has(candidate)) posByRef.set(candidate, idx);
    const origin = BOUNDED_ORIGIN.get(candidate);
    if (origin !== undefined && !posByRef.has(origin)) posByRef.set(origin, idx);
    const bucket = byObjectId.get(candidate.objectId) ?? [];
    bucket.push({ pos: idx, candidate });
    byObjectId.set(candidate.objectId, bucket);
  });
  const resolveHit = (item: ConvergeQaMatchedQuote): { readonly pos: number; readonly candidate: QaDeliveredCandidate } | undefined => {
    if (item.candidate !== undefined) {
      const refPos = posByRef.get(item.candidate);
      return refPos !== undefined ? { pos: refPos, candidate: nonEmpty[refPos]! } : undefined;
    }
    const bucket = byObjectId.get(item.objectId);
    if (bucket === undefined || bucket.length === 0) return undefined;
    return bucket.find((entry) => extractVerbatimTurnSlice(entry.candidate.content, item.quote) !== undefined);
  };
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of matchedQuotes) {
    if (out.length >= MAX_POST_MERGE_PINNED_QUOTES) break;
    const hit = resolveHit(item);
    if (hit === undefined) continue;
    const normContent = hit.candidate.content.replace(/\s+/gu, " ");
    const resolved = item.seg !== undefined && item.slice !== undefined
      ? { seg: item.seg, slice: item.slice }
      : extractVerbatimTurnSlice(hit.candidate.content.slice(0, MAX_SINGLE_UNION_PASSAGE_CHARS), item.quote);
    if (resolved === undefined || resolved.slice.length === 0) continue;
    const segText = resolved.seg.replace(/\s+/gu, " ").trim();
    const span = locateVerbatimQuoteSpan(segText, item.quote);
    const core = span !== undefined ? segText.slice(span.start, span.end) : undefined;
    if (core !== undefined && (core.length === 0 || !normContent.includes(core))) continue;
    const strippedRaw = normalizeExcerptSnippet(resolved.slice);
    const rawFits = resolved.slice.length <= MAX_POST_MERGE_QUOTE_CHARS &&
      strippedRaw.length > 0 &&
      normContent.includes(strippedRaw) &&
      (core === undefined || strippedRaw.includes(core));
    const clippedSlice = rawFits
      ? resolved.slice
      : core !== undefined
        ? extractVerbatimQuoteWindowInRetained(resolved.seg, item.quote, normContent, MAX_POST_MERGE_QUOTE_CHARS)
        : resolved.slice.length <= MAX_POST_MERGE_QUOTE_CHARS
          ? resolved.slice
          : `${resolved.slice.slice(0, MAX_POST_MERGE_QUOTE_CHARS - 3).trimEnd()}...`;
    if (clippedSlice === undefined || clippedSlice.length === 0) continue;
    const dedupeKey = `${hit.pos}\0${clippedSlice.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push(formatPinnedExcerptLine(hit.pos, hit.candidate, resolved.seg, clippedSlice, questionDayMs).replace(/^- /u, ""));
  }
  return out;
}
