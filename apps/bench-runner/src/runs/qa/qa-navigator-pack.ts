import { ftsSurfaceTokens, type SourceOpenTarget } from "@do-soul/alaya-protocol";
import { resolveDialogueSpeaker } from "./qa-answer-context.js";
import type { ConvergeQaMatchedQuote } from "./qa-chunked-reader.js";
import type { QaDeliveredCandidate } from "./qa-harness.js";
import { parseCleanSourceTarget } from "./qa-public-acquisition.js";
import { asPublicRecord } from "./qa-public-recall.js";
import { formatIsoWithUtcWeekday } from "./qa-session-passage-pack.js";

const RECALL_LABEL_RE = /^R\d{2,4}$/u;
const MAX_SPAN_MENU = 24;
export const TOP_TIER_ANCHOR_PASSAGES = 4;
export const MAX_DISTILLED_UNION_PASSAGES = 20;
export const MAX_DISTILLED_UNION_CHARS = 26_000;
const MAX_POST_MERGE_PINNED_QUOTES = 14;
const MAX_POST_MERGE_QUOTE_CHARS = 280;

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
 * Merges Map-converged candidates FIRST (preserving chronological order and guaranteeing
 * every candidate referenced by `matchedQuotes`), followed by top-4 packed anchors within budget.
 */
export function mergeTopAnchorsWithMapHits(
  convergedCandidates: readonly QaDeliveredCandidate[],
  allPacked: readonly QaDeliveredCandidate[],
  matchedQuotes: readonly ConvergeQaMatchedQuote[] = []
): QaDeliveredCandidate[] {
  const matchedObjectIds = new Set(matchedQuotes.map((q) => q.objectId));
  const remainingQuoted = new Array<number>(convergedCandidates.length).fill(0);
  let runningQuoted = 0;
  for (let i = convergedCandidates.length - 1; i >= 0; i -= 1) {
    remainingQuoted[i] = runningQuoted;
    if (matchedObjectIds.has(convergedCandidates[i]!.objectId)) runningQuoted += 1;
  }
  const kept = new Set<QaDeliveredCandidate>();
  const out: QaDeliveredCandidate[] = [];
  let chars = 0;
  for (let i = 0; i < convergedCandidates.length; i += 1) {
    const cand = convergedCandidates[i]!;
    if (kept.has(cand)) continue;
    if (out.length >= MAX_DISTILLED_UNION_PASSAGES) break;
    const isQuoted = matchedObjectIds.has(cand.objectId);
    if (!isQuoted) {
      const reserved = remainingQuoted[i] ?? 0;
      if (out.length + reserved >= MAX_DISTILLED_UNION_PASSAGES || chars + cand.content.length > MAX_DISTILLED_UNION_CHARS) {
        continue;
      }
    }
    kept.add(cand);
    out.push(cand);
    chars += cand.content.length;
  }
  for (const cand of allPacked.slice(0, TOP_TIER_ANCHOR_PASSAGES)) {
    if (kept.has(cand)) continue;
    if (
      out.length >= MAX_DISTILLED_UNION_PASSAGES ||
      (out.length >= TOP_TIER_ANCHOR_PASSAGES && chars + cand.content.length > MAX_DISTILLED_UNION_CHARS)
    ) {
      continue;
    }
    kept.add(cand);
    out.push(cand);
    chars += cand.content.length;
  }
  return out;
}

/**
 * Resolves Map-accepted `{ objectId, quote }` items against the finalized `[Memory 1..K]`
 * array order so every excerpt carries its exact post-merge `Memory k` number, `recorded=`, and `speaker=`.
 */
export function buildPostMergePinnedExcerpts(
  distilledPassages: readonly QaDeliveredCandidate[],
  matchedQuotes: readonly ConvergeQaMatchedQuote[]
): readonly string[] {
  if (matchedQuotes.length === 0) return [];
  const nonEmpty = distilledPassages.filter((item) => item.content.length > 0);
  const byObjectId = new Map<string, { readonly memoryNum: number; readonly candidate: QaDeliveredCandidate }>();
  nonEmpty.forEach((candidate, idx) => {
    if (!byObjectId.has(candidate.objectId)) byObjectId.set(candidate.objectId, { memoryNum: idx + 1, candidate });
  });
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of matchedQuotes) {
    if (out.length >= MAX_POST_MERGE_PINNED_QUOTES) break;
    const hit = byObjectId.get(item.objectId);
    if (hit === undefined) continue;
    const cleanQuote = item.quote.replace(/\s+/gu, " ").trim();
    if (cleanQuote.length === 0) continue;
    const clippedQuote = cleanQuote.length <= MAX_POST_MERGE_QUOTE_CHARS
      ? cleanQuote
      : `${cleanQuote.slice(0, MAX_POST_MERGE_QUOTE_CHARS - 3).trimEnd()}...`;
    const dedupeKey = `${hit.memoryNum}\0${clippedQuote.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    const formattedDate = formatIsoWithUtcWeekday(hit.candidate.eventDate);
    const datePart = formattedDate !== undefined && formattedDate.length > 0 ? ` | recorded=${formattedDate}` : "";
    const speaker = resolveDialogueSpeaker(hit.candidate);
    const speakerPart = speaker !== undefined && speaker.length > 0 ? ` | speaker=${speaker}` : "";
    out.push(`[Memory ${hit.memoryNum}${datePart}${speakerPart}] "${clippedQuote}"`);
  }
  return out;
}
