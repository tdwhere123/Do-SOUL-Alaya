import { ftsSurfaceTokens, type SourceOpenTarget } from "@do-soul/alaya-protocol";
import { parseUtcCalendarDayMs } from "./qa-answer-context.js";
import { extractVerbatimTurnSlice, formatPinnedExcerptLine, locateVerbatimQuoteSpan, type ConvergeQaMatchedQuote } from "./qa-chunked-reader.js";
import type { QaDeliveredCandidate } from "./qa-harness.js";
import { parseCleanSourceTarget } from "./qa-public-acquisition.js";
import { asPublicRecord, collectDirectoryRows } from "./qa-public-recall.js";
import { compactLowerTierDistractors } from "./qa-session-passage-pack.js";

const RECALL_LABEL_RE = /^R\d{2,4}$/u;
const MAX_SPAN_MENU = 24;
const MAX_DIRECTORY_MENU = 24;
export const TOP_TIER_ANCHOR_PASSAGES = 2;
export const MAX_DISTILLED_UNION_PASSAGES = 32;
export const MAX_DISTILLED_UNION_CHARS = 26_000;
const MAX_SINGLE_UNION_PASSAGE_CHARS = 10_000;
const MAX_POST_MERGE_PINNED_QUOTES = 24;
const MAX_POST_MERGE_QUOTE_CHARS = 280;
const BOUNDED_ORIGIN = new WeakMap<QaDeliveredCandidate, QaDeliveredCandidate>();
export const resolveCandidateOrigin = (c: QaDeliveredCandidate): QaDeliveredCandidate => { let cur = c; while (BOUNDED_ORIGIN.has(cur)) cur = BOUNDED_ORIGIN.get(cur)!; return cur; };

const normalizeExcerptSnippet = (text: string): string => text.replace(/^\.{3}|(?:\.{3})$/gu, "").replace(/\s+/gu, " ").trim();

function registerBounded(cand: QaDeliveredCandidate, content: string): QaDeliveredCandidate {
  if (content === cand.content) return cand;
  const bounded = { ...cand, content };
  BOUNDED_ORIGIN.set(bounded, cand);
  return bounded;
}

function boundUnionCandidate(cand: QaDeliveredCandidate): QaDeliveredCandidate {
  return cand.content.length <= MAX_SINGLE_UNION_PASSAGE_CHARS
    ? cand
    : registerBounded(cand, cand.content.slice(0, MAX_SINGLE_UNION_PASSAGE_CHARS));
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
  const visible = cand.content.slice(0, MAX_SINGLE_UNION_PASSAGE_CHARS);
  if (visible.length <= capForCand) return registerBounded(cand, visible);
  const head = visible.slice(0, capForCand);
  const normHead = head.replace(/\s+/gu, " ");
  if (verified.every((item) => normHead.includes(item.coreBody) && normHead.includes(normalizeExcerptSnippet(item.slice)))) {
    return registerBounded(cand, head);
  }
  const sep = "\n[...]\n";
  const prependPrefix = (block: string): string => {
    const prefixBudget = capForCand - block.length - sep.length;
    return prefixBudget >= 40 ? `${visible.slice(0, prefixBudget).trimEnd()}${sep}${block}` : block;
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

export interface CandidateSpanMenuEntry {
  readonly ref: string; readonly text: string; readonly deliveryId?: string; readonly label?: string;
  readonly sourceTarget?: SourceOpenTarget; readonly startByte: number; readonly endByte: number; readonly spanId: string;
}

export const surfaceTokenSet = (text: string): Set<string> =>
  new Set(ftsSurfaceTokens(text.normalize("NFKC").toLowerCase()).map((tok) => tok.text).filter((tok) => tok.length >= 2));

export function collectCandidateSpanMenu(
  passageRecalls: readonly unknown[], pointerResponses: readonly unknown[], focusTokens: ReadonlySet<string>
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
    if (deliveryId !== undefined && Array.isArray(rec?.items)) {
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
    if (Array.isArray(rec?.results)) {
      const idxEntries = Array.isArray(asPublicRecord(rec.index)?.entries) ? (asPublicRecord(rec.index)!.entries as unknown[]) : [];
      for (const [rowIdx, rawRow] of rec.results.entries()) {
        const row = asPublicRecord(rawRow), target = asPublicRecord(row?.target), span = asPublicRecord(target?.span);
        if (row?.payload_available === false || typeof span?.content_start !== "number" || typeof span?.content_end !== "number" || !Array.isArray(row?.issued_spans)) continue;
        const idxEntry = asPublicRecord(idxEntries[rowIdx]);
        const label = typeof row.label === "string" && RECALL_LABEL_RE.test(row.label) ? row.label
          : typeof idxEntry?.label === "string" && RECALL_LABEL_RE.test(idxEntry.label) ? idxEntry.label : `R${String(rowIdx + 1).padStart(2, "0")}`;
        const cleanTarget = deliveryId === undefined ? parseCleanSourceTarget(target) : undefined;
        if (deliveryId === undefined && cleanTarget === undefined) continue;
        for (const rawSpan of row.issued_spans) {
          const sp = asPublicRecord(rawSpan);
          if (typeof sp?.span_id !== "string" || typeof sp.text !== "string") continue;
          if (deliveryId !== undefined) pushSpan({ deliveryId, label, startByte: span.content_start, endByte: span.content_end, spanId: sp.span_id, text: sp.text }, sp.kind);
          else pushSpan({ sourceTarget: cleanTarget!, startByte: span.content_start, endByte: span.content_end, spanId: sp.span_id, text: sp.text }, sp.kind);
        }
      }
    }
  }
  for (const ptr of pointerResponses) {
    const rec = asPublicRecord(ptr);
    const collectSlice = (rawTarget: unknown, rawSpan: unknown, rawIssued: unknown): void => {
      const target = parseCleanSourceTarget(rawTarget), span = asPublicRecord(rawSpan);
      if (target === undefined || typeof span?.content_start !== "number" || typeof span?.content_end !== "number" || !Array.isArray(rawIssued)) return;
      for (const item of rawIssued) {
        const sp = asPublicRecord(item);
        if (typeof sp?.span_id === "string" && typeof sp.text === "string") {
          pushSpan({ sourceTarget: target, startByte: span.content_start, endByte: span.content_end, spanId: sp.span_id, text: sp.text }, sp.kind);
        }
      }
    };
    const content = asPublicRecord(rec?.content);
    collectSlice(rec?.target, content?.span, content?.issued_spans);
    for (const rawAdj of Array.isArray(rec?.adjacent_context) ? rec.adjacent_context : []) {
      const adj = asPublicRecord(rawAdj);
      collectSlice(adj?.target, adj?.span, adj?.issued_spans);
    }
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, MAX_SPAN_MENU).map(({ score: _s, ...entry }, idx) => ({
    ...entry, ref: `C${String(idx + 1).padStart(2, "0")}`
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
  const matchedCandidates = new Set(matchedQuotes.flatMap((q) => (q.candidate !== undefined ? [q.candidate] : [])));
  const fallbackObjectIds = new Set(matchedQuotes.flatMap((q) => (q.candidate === undefined ? [q.objectId] : [])));
  const isMatched = (c: QaDeliveredCandidate): boolean => matchedCandidates.has(c) || fallbackObjectIds.has(c.objectId);
  const anchors = allPacked.slice(0, TOP_TIER_ANCHOR_PASSAGES);
  const quotedList: QaDeliveredCandidate[] = [], quotedSet = new Set<QaDeliveredCandidate>();
  const pushQuoted = (cand: QaDeliveredCandidate): void => {
    if (quotedSet.has(cand) || quotedList.length >= MAX_DISTILLED_UNION_PASSAGES) return;
    quotedSet.add(cand); quotedList.push(cand);
  };
  for (const cand of anchors) if (isMatched(cand)) pushQuoted(cand);
  for (const cand of convergedCandidates) if (isMatched(cand)) pushQuoted(cand);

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
  const baseSurplus = quotedList.length === 0 ? 0 : Math.floor(Math.max(0, MAX_DISTILLED_UNION_CHARS - totalMinFloor) / quotedList.length);
  const boundedQuotedByCand = new Map<QaDeliveredCandidate, QaDeliveredCandidate>();
  let remainingQuotedChars = 0;
  for (const cand of quotedList) {
    const capForCand = rawQuotedSum <= MAX_DISTILLED_UNION_CHARS
      ? MAX_SINGLE_UNION_PASSAGE_CHARS
      : Math.min(MAX_SINGLE_UNION_PASSAGE_CHARS, (minFloorByCand.get(cand) ?? 0) + baseSurplus);
    const bounded = boundQuotedCandidate(cand, capForCand, verifiedByCand.get(cand) ?? []);
    boundedQuotedByCand.set(cand, bounded); remainingQuotedChars += bounded.content.length;
  }
  let remainingQuotedCount = quotedList.length;

  const kept = new Set<QaDeliveredCandidate>(), out: QaDeliveredCandidate[] = [];
  let chars = 0;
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

export interface UnopenedDirectoryMenuEntry {
  readonly ref: string; readonly deliveryId: string; readonly label: string; readonly date?: string; readonly line: string;
}

/** Collects up to 24 unique unopened out-of-pool directory lines round-robin across recall pages (`D01..D24`). */
export function collectUnopenedDirectoryMenu(
  recalls: readonly unknown[], openedSlotKeys: ReadonlySet<string>
): readonly UnopenedDirectoryMenuEntry[] {
  type RawMenuEntry = Omit<UnopenedDirectoryMenuEntry, "ref"> & { readonly stmtKey?: string };
  const queues: RawMenuEntry[][] = [];
  for (const recall of recalls) {
    const rec = asPublicRecord(recall);
    const deliveryId = typeof rec?.delivery_id === "string" && rec.delivery_id.length > 0 ? rec.delivery_id : undefined;
    if (deliveryId === undefined) continue;
    const items: RawMenuEntry[] = [];
    for (const entry of collectDirectoryRows(recall)) {
      const label = typeof entry.label === "string" && RECALL_LABEL_RE.test(entry.label) ? entry.label : undefined;
      const line = typeof entry.line === "string" ? entry.line.trim() : "";
      if (label === undefined || line.length === 0 || entry.in_pool === true) continue;
      const date = typeof entry.date === "string" && entry.date.trim().length > 0 ? entry.date.trim().slice(0, 10) : undefined;
      const rawIds = entry.statement_ids;
      const stmtKey = Array.isArray(rawIds) && rawIds.length > 0 && rawIds.every((s): s is string => typeof s === "string" && s.length > 0)
        ? [...rawIds].sort().join("\0") : undefined;
      items.push({ deliveryId, label, ...(date === undefined ? {} : { date }), line, ...(stmtKey === undefined ? {} : { stmtKey }) });
    }
    if (items.length > 0) queues.push(items);
  }
  const seenSlots = new Set<string>(), seenStmts = new Set<string>(), out: UnopenedDirectoryMenuEntry[] = [], cursors = queues.map(() => 0);
  while (out.length < MAX_DIRECTORY_MENU) {
    let progressed = false;
    for (let i = 0; i < queues.length && out.length < MAX_DIRECTORY_MENU; i += 1) {
      const q = queues[i]!;
      while (cursors[i]! < q.length) {
        const { stmtKey, ...item } = q[cursors[i]!]!; cursors[i] = cursors[i]! + 1;
        const slotKey = `${item.deliveryId}:${item.label}`;
        if (openedSlotKeys.has(slotKey) || seenSlots.has(slotKey) || (stmtKey !== undefined && seenStmts.has(stmtKey))) continue;
        seenSlots.add(slotKey); if (stmtKey !== undefined) seenStmts.add(stmtKey);
        out.push({ ref: `D${String(out.length + 1).padStart(2, "0")}`, ...item });
        progressed = true; break;
      }
    }
    if (!progressed) break;
  }
  return out;
}

function compactAssistantTurnsIfUnquoted(
  cand: QaDeliveredCandidate, candQuotes: readonly ConvergeQaMatchedQuote[]
): QaDeliveredCandidate {
  const parts = cand.content.split(/(?=\n(?:User|Assistant):\s)/u);
  if (parts.length < 2) return cand;
  let changed = false;
  const nextParts = parts.map((rawSeg) => {
    const prefix = rawSeg.startsWith("\n") ? "\n" : "";
    const turn = prefix.length > 0 ? rawSeg.slice(1) : rawSeg;
    if (!turn.startsWith("Assistant:") || turn.length <= 560) return rawSeg;
    const normTurn = turn.replace(/\s+/gu, " ").trim();
    if (candQuotes.some((q) => locateVerbatimQuoteSpan(normTurn, q.quote) !== undefined)) return rawSeg;
    changed = true;
    return `${prefix}${turn.slice(0, 380)}\n[...]\n${turn.slice(-140)}`;
  });
  if (!changed) return cand;
  const compacted = { ...cand, content: nextParts.join("") };
  BOUNDED_ORIGIN.set(compacted, BOUNDED_ORIGIN.get(cand) ?? cand);
  return compacted;
}

/** Keeps Map-quoted User/Assistant-hit turns verbatim while compacting long unquoted Assistant turns and lower-tier distractors. */
export function compactPostMapDistilledPassages(
  rawDistilledPassages: readonly QaDeliveredCandidate[], baseTierByObjectId: ReadonlyMap<string, 0 | 1 | 2>,
  matchedQuotes: readonly ConvergeQaMatchedQuote[], charBudget = 22_000
): QaDeliveredCandidate[] {
  const compactLongAssistantTurns = rawDistilledPassages.reduce((s, c) => s + c.content.length, 0) > 14_000;
  const prepared: QaDeliveredCandidate[] = [];
  const unquoted: QaDeliveredCandidate[] = [];
  let quotedChars = 0;
  const quotedFlags = rawDistilledPassages.map((cand) => {
    const origin = BOUNDED_ORIGIN.get(cand);
    const candQuotes = matchedQuotes.filter(
      (q) => q.candidate === cand || (origin !== undefined && q.candidate === origin) || (q.candidate === undefined && q.objectId === cand.objectId)
    );
    if (candQuotes.length === 0) { prepared.push(cand); unquoted.push(cand); return false; }
    const nextCand = compactLongAssistantTurns ? compactAssistantTurnsIfUnquoted(cand, candQuotes) : cand;
    prepared.push(nextCand);
    quotedChars += nextCand.content.length;
    return true;
  });
  if (unquoted.length === 0) return prepared;
  const compactedUnquoted = compactLowerTierDistractors(unquoted, baseTierByObjectId, Math.max(0, charBudget - quotedChars));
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
