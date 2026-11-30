import { ftsSurfaceTokens, type SourceOpenTarget } from "@do-soul/alaya-protocol";
import { parseUtcCalendarDayMs } from "./qa-answer-context.js";
import { extractVerbatimTurnSlice, formatPinnedExcerptLine, type ConvergeQaMatchedQuote } from "./qa-chunked-reader.js";
import type { QaDeliveredCandidate } from "./qa-harness.js";
import { parseCleanSourceTarget } from "./qa-public-acquisition.js";
import { asPublicRecord } from "./qa-public-recall.js";

const RECALL_LABEL_RE = /^R\d{2,4}$/u;
const MAX_SPAN_MENU = 24;
export const TOP_TIER_ANCHOR_PASSAGES = 4;
export const MAX_DISTILLED_UNION_PASSAGES = 32;
export const MAX_DISTILLED_UNION_CHARS = 34_000;
const MAX_SINGLE_UNION_PASSAGE_CHARS = 10_000;
const MAX_POST_MERGE_PINNED_QUOTES = 14;
const MAX_POST_MERGE_QUOTE_CHARS = 280;
const BOUNDED_ORIGIN = new WeakMap<QaDeliveredCandidate, QaDeliveredCandidate>();

function boundUnionCandidate(cand: QaDeliveredCandidate): QaDeliveredCandidate {
  if (cand.content.length <= MAX_SINGLE_UNION_PASSAGE_CHARS) return cand;
  const bounded = { ...cand, content: cand.content.slice(0, MAX_SINGLE_UNION_PASSAGE_CHARS) };
  BOUNDED_ORIGIN.set(bounded, cand);
  return bounded;
}

export interface CandidateSpanMenuEntry {
  readonly ref: string;
  readonly text: string;
  readonly deliveryId?: string;
  readonly label?: string;
  readonly sourceTarget?: SourceOpenTarget;
  readonly startByte: number;
  readonly endByte: number;
  readonly spanId: string;
}

export const surfaceTokenSet = (text: string): Set<string> =>
  new Set(ftsSurfaceTokens(text.normalize("NFKC").toLowerCase()).map((tok) => tok.text).filter((tok) => tok.length >= 2));

export function collectCandidateSpanMenu(
  passageRecalls: readonly unknown[],
  pointerResponses: readonly unknown[],
  focusTokens: ReadonlySet<string>
): CandidateSpanMenuEntry[] {
  const scored: Array<CandidateSpanMenuEntry & { readonly score: number }> = [];
  const seenSpanIds = new Set<string>();
  const pushSpan = (entry: Omit<CandidateSpanMenuEntry, "ref">, kind: unknown): void => {
    if (seenSpanIds.has(entry.spanId)) return;
    const trimmed = entry.text.trim();
    if (trimmed.length < 10 || trimmed.length > 420) return;
    let overlap = 0;
    for (const tok of surfaceTokenSet(trimmed)) if (focusTokens.has(tok)) overlap += 1;
    if (overlap === 0) return;
    const kindBonus = kind === "sentence" || kind === "clause" ? 2 : kind === "line" ? 1 : 0;
    seenSpanIds.add(entry.spanId);
    scored.push({ ...entry, ref: "", score: overlap * 3 + kindBonus });
  };
  for (const recall of passageRecalls) {
    const rec = asPublicRecord(recall);
    const deliveryId = typeof rec?.delivery_id === "string" ? rec.delivery_id : undefined;
    if (deliveryId === undefined || !Array.isArray(rec?.items)) continue;
    for (const rawItem of rec.items) {
      const item = asPublicRecord(rawItem);
      const label = typeof item?.label === "string" && RECALL_LABEL_RE.test(item.label) ? item.label : undefined;
      if (label === undefined || !Array.isArray(item?.fragments)) continue;
      for (const rawFrag of item.fragments) {
        const frag = asPublicRecord(rawFrag);
        if (typeof frag?.start_byte !== "number" || typeof frag?.end_byte !== "number" || !Array.isArray(frag.issued_spans)) continue;
        for (const rawSpan of frag.issued_spans) {
          const sp = asPublicRecord(rawSpan);
          if (typeof sp?.span_id === "string" && typeof sp.text === "string") {
            pushSpan({ deliveryId, label, startByte: frag.start_byte, endByte: frag.end_byte, spanId: sp.span_id, text: sp.text }, sp.kind);
          }
        }
      }
    }
  }
  for (const ptr of pointerResponses) {
    const rec = asPublicRecord(ptr);
    const collectPointerSlice = (rawTarget: unknown, rawSpan: unknown, rawIssued: unknown): void => {
      const target = parseCleanSourceTarget(rawTarget);
      const span = asPublicRecord(rawSpan);
      if (target === undefined || typeof span?.content_start !== "number" || typeof span?.content_end !== "number" || !Array.isArray(rawIssued)) return;
      for (const item of rawIssued) {
        const sp = asPublicRecord(item);
        if (typeof sp?.span_id === "string" && typeof sp.text === "string") {
          pushSpan({ sourceTarget: target, startByte: span.content_start, endByte: span.content_end, spanId: sp.span_id, text: sp.text }, sp.kind);
        }
      }
    };
    const content = asPublicRecord(rec?.content);
    collectPointerSlice(rec?.target, content?.span, content?.issued_spans);
    for (const rawAdj of Array.isArray(rec?.adjacent_context) ? rec.adjacent_context : []) {
      const adj = asPublicRecord(rawAdj);
      collectPointerSlice(adj?.target, adj?.span, adj?.issued_spans);
    }
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, MAX_SPAN_MENU).map(({ score: _s, ...entry }, idx) => ({
    ...entry,
    ref: `C${String(idx + 1).padStart(2, "0")}`
  }));
}

/**
 * Keeps top-4 recall anchors first (`[Memory 1..4]`), then guarantees every Map-quoted
 * candidate, followed by remaining Map-converged candidates within the union budget.
 */
export function mergeTopAnchorsWithMapHits(
  convergedCandidates: readonly QaDeliveredCandidate[],
  allPacked: readonly QaDeliveredCandidate[],
  matchedQuotes: readonly ConvergeQaMatchedQuote[] = []
): QaDeliveredCandidate[] {
  const matchedCandidates = new Set(
    matchedQuotes.flatMap((q) => (q.candidate !== undefined ? [q.candidate] : []))
  );
  const fallbackObjectIds = new Set(
    matchedQuotes.flatMap((q) => (q.candidate === undefined ? [q.objectId] : []))
  );
  const isMatched = (c: QaDeliveredCandidate): boolean =>
    matchedCandidates.has(c) || fallbackObjectIds.has(c.objectId);
  const anchors = allPacked.slice(0, TOP_TIER_ANCHOR_PASSAGES);
  const quotedUnique = new Set<QaDeliveredCandidate>();
  for (const cand of anchors) if (isMatched(cand)) quotedUnique.add(cand);
  for (const cand of convergedCandidates) if (isMatched(cand)) quotedUnique.add(cand);
  let remainingQuotedCount = quotedUnique.size;
  let remainingQuotedChars = 0;
  for (const cand of quotedUnique) remainingQuotedChars += Math.min(cand.content.length, MAX_SINGLE_UNION_PASSAGE_CHARS);

  const kept = new Set<QaDeliveredCandidate>();
  const out: QaDeliveredCandidate[] = [];
  let chars = 0;
  const addCandidate = (cand: QaDeliveredCandidate, bounded: QaDeliveredCandidate): void => {
    kept.add(cand);
    out.push(bounded);
    chars += bounded.content.length;
    if (quotedUnique.has(cand)) {
      remainingQuotedCount -= 1;
      remainingQuotedChars -= bounded.content.length;
    }
  };
  for (const cand of anchors) {
    if (kept.has(cand)) continue;
    const bounded = boundUnionCandidate(cand);
    if (isMatched(cand)) {
      if (out.length < MAX_DISTILLED_UNION_PASSAGES && chars + bounded.content.length <= MAX_DISTILLED_UNION_CHARS) {
        addCandidate(cand, bounded);
      }
    } else if (
      out.length + 1 + remainingQuotedCount <= MAX_DISTILLED_UNION_PASSAGES &&
      chars + bounded.content.length + remainingQuotedChars <= MAX_DISTILLED_UNION_CHARS
    ) {
      addCandidate(cand, bounded);
    }
  }
  const quotedConverged = convergedCandidates.filter((c) => !kept.has(c) && isMatched(c));
  const otherConverged = convergedCandidates.filter((c) => !kept.has(c) && !isMatched(c));
  for (const cand of quotedConverged) {
    if (kept.has(cand) || out.length >= MAX_DISTILLED_UNION_PASSAGES) continue;
    const bounded = boundUnionCandidate(cand);
    if (chars + bounded.content.length > MAX_DISTILLED_UNION_CHARS) continue;
    addCandidate(cand, bounded);
  }
  for (const cand of otherConverged) {
    if (kept.has(cand)) continue;
    const bounded = boundUnionCandidate(cand);
    if (out.length >= MAX_DISTILLED_UNION_PASSAGES || chars + bounded.content.length > MAX_DISTILLED_UNION_CHARS) {
      continue;
    }
    addCandidate(cand, bounded);
  }
  return out;
}

/**
 * Resolves Map-accepted `{ objectId, quote, candidate? }` items against the finalized `[Memory 1..K]`
 * array order using verbatim segment extraction so every excerpt carries its exact post-merge
 * `Memory k` number, `recorded=`, `delta_days=`, and segment-level `speaker=`.
 */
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
    const extracted = extractVerbatimTurnSlice(hit.candidate.content, item.quote);
    if (extracted === undefined || extracted.slice.length === 0) continue;
    const clippedSlice = extracted.slice.length <= MAX_POST_MERGE_QUOTE_CHARS
      ? extracted.slice
      : `${extracted.slice.slice(0, MAX_POST_MERGE_QUOTE_CHARS - 3).trimEnd()}...`;
    const dedupeKey = `${hit.pos}\0${clippedSlice.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push(formatPinnedExcerptLine(hit.pos, hit.candidate, extracted.seg, clippedSlice, questionDayMs).replace(/^- /u, ""));
  }
  return out;
}
