import { ftsSurfaceTokens, normalizeObservationInstantToUtc } from "@do-soul/alaya-protocol";
import type { QaChatFn } from "./qa-chat.js";
import type { QaDeliveredCandidate } from "./qa-harness.js";
import { buildQaAnswerContextReceipt, formatPassageHeaderParts, parseUtcCalendarDayMs, type QaAnswerContextExtras, type QaContextExposure } from "./qa-answer-context.js";
import { buildPostMergePinnedExcerpts, mergeTopAnchorsWithMapHits } from "./qa-navigator-pack.js";
import { calculationProofPins, getCalculationProofBundle } from "./qa-visible-calculation.js";

const FAST_PATH_MAX_PASSAGES = 64, FAST_PATH_MAX_CONTEXT_CHARS = 42_000;
const MAP_CHUNK_MAX_PASSAGES = 12, MAP_CHUNK_MAX_CHARS = 9_500, MAP_CONCURRENCY = 3;
const MAX_PASSAGE_SLICE_CHARS = 10_000, MAX_DISTILLED_CONTEXT_CHARS = 42_000;
const ANCHOR_COUNT = 4, BRIDGE_ENTITY_SCAN_COUNT = 8, MAX_BRIDGE_ENTITY_TOKENS = 18, MAX_BRIDGE_ENTITY_HINT_CHARS = 320, SHORT_TURN_MAX_CHARS = 600;
const BATCH_HANDLE_RE = /^B(\d+)$/iu;
const PRIORITY_ENTITY_RE = /\b(?:[\p{Lu}]{2,12}|[\p{Lu}][\p{Ll}]+(?:\s+[\p{Lu}][\p{Ll}]+)+)\b|(?<![.!?\n]\s*)(?<!^)(?<!:\s*)\b[\p{Lu}][\p{Ll}]{2,}\b/gu;
const ENTITY_TOKEN_RE = /\b(?:[\p{Lu}]{2,12}|[\p{Lu}][\p{Ll}]+(?:\s+[\p{Lu}][\p{Ll}]+){0,2})\b/gu;
const CJK_HANGUL_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

const MAP_SYSTEM_UNIVERSAL = [
  "Scan ONLY Memory batch ([B1] .. [Bm]) for ANY passage with direct or indirect evidence bearing on Question (using Current date and any Related entity names for cross-turn or cross-session bridging).",
  'Return ONE JSON object only with this exact schema: {"hits":[{"handle":"B<k>","quote":string,"reason":string}]} where B<k> (e.g. B2, B7, B11) is the exact bracketed handle from Memory batch and quote is copied verbatim from inside that [B<k>] passage. Return {"hits":[]} when no passage in Memory batch relates.',
  "Select every passage in Memory batch containing direct OR indirect clues for Question:",
  "(a) Any candidate instance, event/outing, recurring weekly session/slot, date, speaker, quantity, completed work, state update, positive OR negative preference/restriction/exclusion (dislikes, avoidances, allergies, constraints), or verbatim statement relevant to Question across sessions (including unnamed instances and subordinate or past-tense clauses).",
  "(b) Any passage mentioning an entity/acronym in Related entity names—or defining an unnamed origin, place, or group from another turn—that supplies a date, deadline, location, attribute, or speaker/holder attribution clue.",
  "Keep `quote` (short verbatim excerpt copied from the matching [B<k>] passage) and `reason` (brief justification) concise; emit ONLY batch-local handles `B1`..`Bm` present in Memory batch."
].join("\n");

export interface MapBatchParseResult {
  readonly status: "valid_empty" | "valid_hits" | "invalid_output";
  readonly localIndices: number[];
  readonly acceptedHits?: readonly { readonly localIdx: number; readonly quote: string; readonly seg?: string; readonly slice?: string }[];
}

function formatMapBatchBlock(candidate: QaDeliveredCandidate, localNum: number, globalNum: number, questionDayMs?: number): string {
  const parts = formatPassageHeaderParts(candidate, globalNum, questionDayMs, `B${localNum}`);
  return `[${parts.join(" | ")}]\n${candidate.content.slice(0, MAX_PASSAGE_SLICE_CHARS)}`;
}

/** Extract deduplicated proper-noun and acronym tokens (or selective CJK/Hangul surface tokens when absent) from top-ranked candidates. */
export function buildBridgeEntityHint(
  nonEmpty: readonly QaDeliveredCandidate[],
  question: string,
  scanCount = BRIDGE_ENTITY_SCAN_COUNT
): string {
  const lowerQuestion = question.toLowerCase();
  const seen = new Set<string>();
  const tokens: string[] = [];
  let totalChars = 0;
  const tryPush = (token: string, lower: string): boolean => {
    if (lower === "user" || lower === "assistant" || lowerQuestion.includes(lower) || seen.has(lower)) return true;
    if (token.length > MAX_BRIDGE_ENTITY_HINT_CHARS) return true;
    const addedLen = tokens.length === 0 ? token.length : 2 + token.length;
    if (totalChars + addedLen > MAX_BRIDGE_ENTITY_HINT_CHARS) return false;
    seen.add(lower);
    tokens.push(token);
    totalChars += addedLen;
    return tokens.length < MAX_BRIDGE_ENTITY_TOKENS;
  };
  const topCandidates = nonEmpty.slice(0, scanCount);
  for (const pattern of [PRIORITY_ENTITY_RE, ENTITY_TOKEN_RE]) {
    for (const candidate of topCandidates) {
      for (const match of candidate.content.matchAll(pattern)) {
        const token = match[0].trim();
        if (!tryPush(token, token.toLowerCase())) return tokens.join(", ");
      }
    }
  }
  if (tokens.length === 0 && topCandidates.some((c) => CJK_HANGUL_RE.test(c.content))) {
    for (const candidate of topCandidates) {
      for (const tok of ftsSurfaceTokens(candidate.content.normalize("NFKC").toLowerCase())) {
        if (tok.text.length < 2) continue;
        if (!tryPush(tok.text, tok.text)) return tokens.join(", ");
      }
    }
  }
  return tokens.join(", ");
}

function partitionChunkIndices(nonEmpty: readonly QaDeliveredCandidate[], questionDayMs?: number): number[][] {
  const chunks: number[][] = [];
  let current: number[] = [];
  let currentLen = 0;
  for (let globalIdx = 0; globalIdx < nonEmpty.length; globalIdx += 1) {
    const candidate = nonEmpty[globalIdx]!;
    const blockLen = formatMapBatchBlock(candidate, current.length + 1, globalIdx + 1, questionDayMs).length;
    const sep = current.length === 0 ? 0 : 2;
    if (current.length > 0 && (current.length >= MAP_CHUNK_MAX_PASSAGES || currentLen + sep + blockLen > MAP_CHUNK_MAX_CHARS)) {
      chunks.push(current);
      current = [globalIdx];
      currentLen = formatMapBatchBlock(candidate, 1, globalIdx + 1, questionDayMs).length;
    } else {
      currentLen += sep + blockLen;
      current.push(globalIdx);
    }
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

function formatChunkText(nonEmpty: readonly QaDeliveredCandidate[], chunkIndices: readonly number[], questionDayMs?: number): string {
  return chunkIndices.map((gi, li) => formatMapBatchBlock(nonEmpty[gi]!, li + 1, gi + 1, questionDayMs)).join("\n\n");
}

function parseJsonObjectLenient(rawReply: string): Record<string, unknown> | undefined {
  const trimmed = rawReply.trim(), candidates = [trimmed];
  const start = trimmed.indexOf("{"), end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) candidates.push(trimmed.slice(start, end + 1));
  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch { continue; }
  }
  return undefined;
}

function parseBatchHandle(raw: unknown, chunkLength: number, allowBareInt: boolean): number | undefined {
  if (typeof raw === "string") {
    const match = BATCH_HANDLE_RE.exec(raw.trim());
    if (match === null) return undefined;
    const num = Number(match[1]);
    return Number.isInteger(num) && num >= 1 && num <= chunkLength ? num - 1 : undefined;
  }
  return allowBareInt && typeof raw === "number" && Number.isInteger(raw) && raw >= 1 && raw <= chunkLength ? raw - 1 : undefined;
}

const foldSearchCase = (text: string): string => text.toLowerCase().replace(/\u03c2/gu, "\u03c3");
const normalizeQuoteText = (text: string): string => foldSearchCase(text.replace(/\s+/gu, " ").trim());

function extractQuoteProbe(normQuote: string): string {
  const stripped = normQuote.replace(/^(?:user|assistant)\s*:\s*(?:[^:\r\n]{1,24}:\s*)?/iu, "").trim();
  const segments = stripped.split(/(?:\.\.\.|…)/u).map((seg) => seg.trim()).filter((seg) => seg.length > 0);
  const best = segments.reduce((longest, curr) => (curr.length > longest.length ? curr : longest), "");
  return best.slice(0, 22);
}

function hasQuoteTokenSupport(normQuote: string, normContent: string): boolean {
  const tokens = [...new Set(normQuote.match(/[\p{L}\p{N}]{4,}/gu) ?? [])].filter((tok) => tok !== "user" && tok !== "assistant");
  if (tokens.length < 2) return false;
  const matched = tokens.filter((tok) => normContent.includes(tok)).length;
  return matched / tokens.length >= 0.5;
}

function resolveHitIndex(
  rawHit: Record<string, unknown>,
  chunkLength: number,
  normChunkContents: readonly string[] | undefined
): { readonly kind: "accepted"; readonly idx: number } | { readonly kind: "out_of_batch" } | { readonly kind: "invalid_handle" } {
  const idx = parseBatchHandle(rawHit.handle, chunkLength, false);
  if (idx === undefined) return { kind: "invalid_handle" };
  if (normChunkContents === undefined || typeof rawHit.quote !== "string") {
    return { kind: "accepted", idx };
  }
  const normQuote = normalizeQuoteText(rawHit.quote);
  if (normQuote.length < 18) return { kind: "accepted", idx };
  const probe = extractQuoteProbe(normQuote);
  if (probe.length < 14 || normChunkContents[idx]?.includes(probe)) return { kind: "accepted", idx };
  const matchedIdx = normChunkContents.findIndex((content) => content.includes(probe));
  if (matchedIdx >= 0 && matchedIdx < chunkLength) return { kind: "accepted", idx: matchedIdx };
  if (normChunkContents[idx] !== undefined && hasQuoteTokenSupport(normQuote, normChunkContents[idx]!)) {
    return { kind: "accepted", idx };
  }
  return { kind: "out_of_batch" };
}

/** Parse Map batch JSON `{"hits":[{"handle":"B<k>",...}]}` with optional quote-grounded handle verification. */
export function parseMapBatchHits(rawReply: string, chunkLength: number, chunkContents?: readonly string[]): MapBatchParseResult {
  const parsed = parseJsonObjectLenient(rawReply);
  if (parsed === undefined) return { status: "invalid_output", localIndices: [] };
  const seen = new Set<number>();
  const localIndices: number[] = [];
  const pushUnique = (idx: number): void => { if (!seen.has(idx)) { seen.add(idx); localIndices.push(idx); } };
  if (Array.isArray(parsed.hits)) {
    if (parsed.hits.length === 0) return { status: "valid_empty", localIndices: [] };
    const normChunkContents = chunkContents?.map(normalizeQuoteText);
    const acceptedHits: { readonly localIdx: number; readonly quote: string; readonly seg?: string; readonly slice?: string }[] = [];
    let outOfBatchCount = 0, invalidHandleCount = 0;
    for (const rawHit of parsed.hits) {
      if (rawHit === null || typeof rawHit !== "object" || Array.isArray(rawHit)) { invalidHandleCount += 1; continue; }
      const hitObj = rawHit as Record<string, unknown>, res = resolveHitIndex(hitObj, chunkLength, normChunkContents);
      if (res.kind === "accepted") {
        pushUnique(res.idx);
        const trimmedQuote = typeof hitObj.quote === "string" ? hitObj.quote.trim() : "";
        if (trimmedQuote.length > 0) {
          if (chunkContents === undefined) {
            acceptedHits.push({ localIdx: res.idx, quote: trimmedQuote });
          } else {
            const verified = extractVerbatimTurnSlice(chunkContents[res.idx]!, trimmedQuote);
            if (verified !== undefined) acceptedHits.push({ localIdx: res.idx, quote: trimmedQuote, seg: verified.seg, slice: verified.slice });
          }
        }
      } else if (res.kind === "out_of_batch") outOfBatchCount += 1;
      else invalidHandleCount += 1;
    }
    if (localIndices.length > 0) return { status: "valid_hits", localIndices, ...(acceptedHits.length > 0 ? { acceptedHits } : {}) };
    return outOfBatchCount > 0 && invalidHandleCount === 0 ? { status: "valid_empty", localIndices: [] } : { status: "invalid_output", localIndices: [] };
  }
  for (const field of [parsed.handles, parsed.memory_nums]) {
    if (!Array.isArray(field)) continue;
    for (const item of field) {
      const idx = parseBatchHandle(item, chunkLength, true);
      if (idx !== undefined) pushUnique(idx);
    }
  }
  return localIndices.length > 0 ? { status: "valid_hits", localIndices } : { status: "invalid_output", localIndices: [] };
}

async function runMapChunks(
  nonEmpty: readonly QaDeliveredCandidate[], chunks: readonly (readonly number[])[], entityHint: string,
  questionDate: string, question: string, questionDayMs: number | undefined, chat: QaChatFn
): Promise<{ readonly directIndices: number[]; readonly mapHits: readonly { readonly globalIdx: number; readonly quote: string; readonly seg?: string; readonly slice?: string }[] }> {
  const perChunk: number[][] = new Array(chunks.length);
  const perChunkHits: { readonly globalIdx: number; readonly quote: string; readonly seg?: string; readonly slice?: string }[][] = new Array(chunks.length);
  const hintSection = entityHint.length > 0 ? `Related entity names in top memories: ${entityHint}\n\n` : "";
  let nextIndex = 0;
  let firstError: unknown;
  await Promise.allSettled(
    Array.from({ length: Math.min(MAP_CONCURRENCY, chunks.length) }, async () => {
      while (nextIndex < chunks.length && firstError === undefined) {
        const idx = nextIndex++;
        const chunkIndices = chunks[idx]!;
        const chunkText = formatChunkText(nonEmpty, chunkIndices, questionDayMs);
        const chunkContents = chunkIndices.map((gi) => nonEmpty[gi]!.content.slice(0, MAX_PASSAGE_SLICE_CHARS));
        const prompt = `Current date: ${questionDate}\n\nQuestion: ${question}\n\n${hintSection}Memory batch:\n${chunkText}`;
        try {
          const parsed = parseMapBatchHits(await chat(MAP_SYSTEM_UNIVERSAL, prompt), chunkIndices.length, chunkContents);
          if (parsed.status === "valid_hits") {
            perChunk[idx] = parsed.localIndices.map((localIdx) => chunkIndices[localIdx]!);
            perChunkHits[idx] = (parsed.acceptedHits ?? []).map((h) => ({
              globalIdx: chunkIndices[h.localIdx]!, quote: h.quote,
              ...(h.seg === undefined ? {} : { seg: h.seg }), ...(h.slice === undefined ? {} : { slice: h.slice })
            }));
          } else {
            perChunkHits[idx] = [];
            perChunk[idx] = parsed.status === "valid_empty" ? [] : chunkIndices.slice(0, 2); // Malformed Map output falls back to first 2 verbatim entries.
          }
        } catch (err) {
          firstError ??= err;
          return;
        }
      }
    })
  );
  if (firstError !== undefined) throw firstError;
  return { directIndices: perChunk.flat(), mapHits: perChunkHits.flat() };
}

function sessionPrefixOf(sessionId: string | null | undefined): string | undefined {
  const trimmed = typeof sessionId === "string" ? sessionId.trim() : "";
  if (trimmed.length === 0) return undefined;
  return /^(.+):r\d+$/u.exec(trimmed)?.[1] ?? trimmed;
}

function selectDistilledIndices(
  directIndices: readonly number[],
  nonEmpty: readonly QaDeliveredCandidate[],
  includeTopAnchors = true
): number[] {
  const selected = new Set<number>(directIndices);
  if (includeTopAnchors) {
    for (let i = 0; i < Math.min(ANCHOR_COUNT, nonEmpty.length); i += 1) selected.add(i);
  }
  for (const idx of directIndices) {
    const curr = nonEmpty[idx];
    if (curr === undefined || curr.content.length > SHORT_TURN_MAX_CHARS) continue;
    const currPrefix = sessionPrefixOf(curr.sessionId);
    if (currPrefix === undefined && curr.eventDate === undefined) continue;
    for (const neighborIdx of [-2, -1, 1, 2].map((d) => idx + d)) {
      const neighbor = nonEmpty[neighborIdx];
      if (neighbor !== undefined && neighbor.content.length <= SHORT_TURN_MAX_CHARS && ((currPrefix !== undefined && sessionPrefixOf(neighbor.sessionId) === currPrefix) || (curr.eventDate !== undefined && curr.eventDate === neighbor.eventDate))) {
        selected.add(neighborIdx);
      }
    }
  }
  return [...selected];
}

const compareInstantAsc = (a: string | undefined, b: string | undefined): number =>
  a !== undefined && b !== undefined ? (a < b ? -1 : a > b ? 1 : 0) : a !== undefined ? -1 : b !== undefined ? 1 : 0;

function indexOfLoweredSpan(haystack: string, needleLower: string): { readonly start: number; readonly end: number } | undefined {
  if (needleLower.length === 0) return undefined;
  const lower = foldSearchCase(haystack);
  const startMap: number[] = [], endMap: number[] = [];
  for (let i = 0; i < haystack.length; ) {
    const cp = haystack.codePointAt(i)!, w = cp > 0xffff ? 2 : 1, len = haystack.slice(i, i + w).toLowerCase().length;
    for (let k = 0; k < len; k += 1) { startMap.push(i); endMap.push(i + w); }
    i += w;
  }
  const idx = lower.indexOf(needleLower);
  return idx >= 0 ? { start: startMap[idx]!, end: endMap[idx + needleLower.length - 1]! } : undefined;
}

/** Locate a quote or ellipsis probe inside normalized segment text in original UTF-16 coordinates. */
export function locateVerbatimQuoteSpan(
  segText: string, rawQuote: string, mode: "both" | "exact" | "probe" = "both"
): { readonly start: number; readonly end: number } | undefined {
  const normQ = normalizeQuoteText(rawQuote);
  if (mode !== "probe" && normQ.length >= 2) {
    const span = indexOfLoweredSpan(segText, normQ);
    if (span !== undefined) return span;
  }
  if (mode !== "exact" && normQ.length >= 14) {
    const probe = extractQuoteProbe(normQ);
    if (probe.length >= 12) return indexOfLoweredSpan(segText, probe);
  }
  return undefined;
}

export function extractVerbatimTurnSlice(content: string, rawQuote: string): { readonly seg: string; readonly slice: string } | undefined {
  const segments = content.split(/(?=\n(?:User|Assistant):\s)/u).map((s) => s.trim()).filter((s) => s.length > 0);
  if (segments.length === 0) return undefined;
  const segTexts = segments.map((s) => s.replace(/\s+/gu, " ").trim());
  let hit: { readonly idx: number; readonly span: { readonly start: number; readonly end: number } } | undefined;
  for (const mode of ["exact", "probe"] as const) {
    for (let i = 0; i < segTexts.length; i += 1) {
      const span = locateVerbatimQuoteSpan(segTexts[i]!, rawQuote, mode);
      if (span !== undefined) { hit = { idx: i, span }; break; }
    }
    if (hit !== undefined) break;
  }
  if (hit === undefined) return undefined;
  const seg = segments[hit.idx]!, segText = segTexts[hit.idx]!;
  if (segText.length <= 320) return { seg, slice: segText };
  const targetWin = Math.max(320, hit.span.end - hit.span.start), extra = Math.max(0, targetWin - (hit.span.end - hit.span.start));
  let start = Math.max(0, hit.span.start - Math.floor(extra * 0.4));
  const end = Math.min(segText.length, start + targetWin);
  start = Math.max(0, end - targetWin);
  return { seg, slice: `${start > 0 ? "..." : ""}${segText.slice(start, end).trim()}${end < segText.length ? "..." : ""}` };
}

function extractPrimaryTurnSlice(content: string): { readonly seg: string; readonly slice: string } | undefined {
  const segments = content.split(/(?=\n(?:User|Assistant):\s)/u).map((s) => s.trim()).filter((s) => s.length > 0);
  if (segments.length === 0) return undefined;
  const seg = segments.find((s) => !s.startsWith("Assistant:")) ?? segments[0]!;
  const segText = seg.replace(/\s+/gu, " ").trim();
  const slice = segText.length <= 260 ? segText : `${segText.slice(0, 257).trimEnd()}...`;
  return { seg, slice };
}

export function formatPinnedExcerptLine(pos: number, c: QaDeliveredCandidate, seg: string, slice: string, questionDayMs: number | undefined): string {
  const isAsst = seg.startsWith("Assistant:");
  const m = isAsst ? null : /^User:\s*([^:\r\n]{1,32}):\s/u.exec(seg);
  const segSpeaker = isAsst ? "Assistant" : m !== null && m[1]!.trim().length > 0 ? m[1]!.trim() : c.speaker?.trim() || "User";
  const meta = formatPassageHeaderParts(c, pos + 1, questionDayMs).filter(
    (p) => p.startsWith("Memory ") || p.startsWith("recorded=") || p.startsWith("delta_days=")
  );
  return `- [${[...meta, `speaker=${segSpeaker}`].join(" | ")}]: "${slice}"`;
}

function buildPinnedExcerpts(
  selectedSorted: readonly number[], nonEmpty: readonly QaDeliveredCandidate[],
  mapHits: readonly { readonly globalIdx: number; readonly quote: string; readonly seg?: string; readonly slice?: string }[], questionDayMs: number | undefined
): string[] {
  const hitsByPos = new Map<number, { readonly quote: string; readonly seg?: string; readonly slice?: string }[]>();
  const posByGlobal = new Map(selectedSorted.map((gi, pos) => [gi, pos]));
  for (const h of mapHits) {
    const pos = posByGlobal.get(h.globalIdx);
    if (pos === undefined) continue;
    const list = hitsByPos.get(pos) ?? [];
    list.push({ quote: h.quote, ...(h.seg === undefined ? {} : { seg: h.seg }), ...(h.slice === undefined ? {} : { slice: h.slice }) });
    hitsByPos.set(pos, list);
  }
  const seen = new Set<string>(), lines: string[] = [];
  for (let pos = 0; pos < selectedSorted.length; pos += 1) {
    const c = nonEmpty[selectedSorted[pos]!]!;
    const visible = c.content.slice(0, MAX_PASSAGE_SLICE_CHARS);
    const hits = hitsByPos.get(pos);
    if (hits !== undefined && hits.length > 0) {
      for (const h of hits) {
        const extracted = h.seg !== undefined && h.slice !== undefined ? { seg: h.seg, slice: h.slice } : extractVerbatimTurnSlice(visible, h.quote);
        if (extracted === undefined || seen.has(`${pos}\0${extracted.slice}`)) continue;
        seen.add(`${pos}\0${extracted.slice}`);
        lines.push(formatPinnedExcerptLine(pos, c, extracted.seg, extracted.slice, questionDayMs));
      }
    } else {
      const extracted = extractPrimaryTurnSlice(visible);
      if (extracted === undefined || seen.has(`${pos}\0${extracted.slice}`)) continue;
      seen.add(`${pos}\0${extracted.slice}`);
      lines.push(formatPinnedExcerptLine(pos, c, extracted.seg, extracted.slice, questionDayMs));
    }
  }
  return lines;
}

export interface ConvergeQaMatchedQuote {
  readonly objectId: string;
  readonly quote: string;
  readonly candidate?: QaDeliveredCandidate;
  readonly seg?: string;
  readonly slice?: string;
}

export interface ConvergeQaCandidatesResult {
  readonly candidates: readonly QaDeliveredCandidate[];
  readonly pinnedExcerpts: readonly string[];
  readonly matchedQuotes: readonly ConvergeQaMatchedQuote[];
  readonly mapInvoked: boolean;
}

function collectDedupedMatchedQuotes(
  nonEmpty: readonly QaDeliveredCandidate[],
  mapHits: readonly { readonly globalIdx: number; readonly quote: string; readonly seg?: string; readonly slice?: string }[]
): readonly ConvergeQaMatchedQuote[] {
  const seen = new Set<string>();
  const out: ConvergeQaMatchedQuote[] = [];
  for (const hit of mapHits) {
    const candidate = nonEmpty[hit.globalIdx];
    const quote = hit.quote.trim();
    if (candidate === undefined || quote.length === 0) continue;
    const key = `${hit.globalIdx}\0${normalizeQuoteText(quote)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ objectId: candidate.objectId, quote, candidate, ...(hit.seg === undefined ? {} : { seg: hit.seg }), ...(hit.slice === undefined ? {} : { slice: hit.slice }) });
  }
  return out;
}

/**
 * Converge large candidate sets via label-blind chunked Map scanning (`B1..Bm`),
 * returning chronologically ordered candidates plus verbatim pinned excerpts.
 */
export async function convergeQaCandidates(input: {
  readonly delivered: readonly QaDeliveredCandidate[];
  readonly question: string;
  readonly questionDate: string;
  readonly chat: QaChatFn;
  readonly forceMap?: boolean;
}): Promise<ConvergeQaCandidatesResult> {
  const nonEmpty = input.delivered.filter((item) => item.content.length > 0);
  const baseReceipt = buildQaAnswerContextReceipt(nonEmpty, { questionDate: input.questionDate });
  if (!input.forceMap && nonEmpty.length <= FAST_PATH_MAX_PASSAGES && baseReceipt.context.length <= FAST_PATH_MAX_CONTEXT_CHARS) {
    return { candidates: nonEmpty, pinnedExcerpts: [], matchedQuotes: [], mapInvoked: false };
  }
  const questionDayMs = parseUtcCalendarDayMs(input.questionDate);
  const chunks = partitionChunkIndices(nonEmpty, questionDayMs);
  if (chunks.length === 0) return { candidates: nonEmpty, pinnedExcerpts: [], matchedQuotes: [], mapInvoked: false };
  const entityHint = buildBridgeEntityHint(nonEmpty, input.question, BRIDGE_ENTITY_SCAN_COUNT);
  const { directIndices, mapHits } = await runMapChunks(nonEmpty, chunks, entityHint, input.questionDate, input.question, questionDayMs, input.chat);
  if (directIndices.length === 0) return { candidates: nonEmpty, pinnedExcerpts: [], matchedQuotes: [], mapInvoked: false };
  const eventUtc = (idx: number): string | undefined => {
    const d = nonEmpty[idx]?.eventDate;
    return d !== undefined ? normalizeObservationInstantToUtc(d) : undefined;
  };
  const selectedSorted = selectDistilledIndices(directIndices, nonEmpty, !input.forceMap).sort(
    (a, b) => compareInstantAsc(eventUtc(a), eventUtc(b)) || a - b
  );
  const selectedCandidates = selectedSorted.map((idx) => nonEmpty[idx]!);
  const pinnedExcerpts = buildPinnedExcerpts(selectedSorted, nonEmpty, mapHits, questionDayMs);
  const matchedQuotes = collectDedupedMatchedQuotes(nonEmpty, mapHits);
  return { candidates: selectedCandidates, pinnedExcerpts, matchedQuotes, mapInvoked: true };
}

/**
 * Build a distilled QA answer context: fast-paths small or already-converged recall packs,
 * and otherwise runs a label-blind chunked Map-Reduce pass with batch-local `B1..Bm` handles.
 */
export async function buildDistilledQaAnswerContext(input: {
  readonly delivered: readonly QaDeliveredCandidate[];
  readonly extras?: QaAnswerContextExtras;
  readonly question: string;
  readonly questionDate: string;
  readonly chat: QaChatFn;
}): Promise<{ readonly context: string; readonly exposures: QaContextExposure[]; readonly clipped: boolean; readonly calculationDisclosed: boolean }> {
  const extras = input.extras ?? {};
  if (extras.alreadyConverged === true) {
    return buildQaAnswerContextReceipt(input.delivered, { ...extras, questionDate: input.questionDate, maxChars: MAX_DISTILLED_CONTEXT_CHARS });
  }
  const fullReceipt = buildQaAnswerContextReceipt(input.delivered, extras);
  const nonEmpty = input.delivered.filter((item) => item.content.length > 0);
  if (nonEmpty.length <= FAST_PATH_MAX_PASSAGES && fullReceipt.context.length <= FAST_PATH_MAX_CONTEXT_CHARS) {
    return fullReceipt;
  }
  const converged = await convergeQaCandidates({ delivered: nonEmpty, question: input.question, questionDate: input.questionDate, chat: input.chat });
  if (!converged.mapInvoked) return fullReceipt;
  const bundle = getCalculationProofBundle(extras.calculation);
  const proofPins = bundle === undefined ? [] : calculationProofPins(bundle);
  const candidates = proofPins.length === 0 ? converged.candidates : mergeTopAnchorsWithMapHits(
    converged.candidates, nonEmpty, converged.matchedQuotes, { recoverableProofPins: proofPins, ...(bundle?.workspaceId === undefined ? {} : { workspaceId: bundle.workspaceId }) }
  );
  const pinnedExcerpts = proofPins.length === 0 ? converged.pinnedExcerpts : buildPostMergePinnedExcerpts(candidates, converged.matchedQuotes, input.questionDate);
  return buildQaAnswerContextReceipt(candidates, {
    ...(extras.memberIndex === undefined ? {} : { memberIndex: extras.memberIndex }),
    ...(extras.calculation === undefined ? {} : { calculation: extras.calculation }),
    ...(pinnedExcerpts.length === 0 ? {} : { pinnedExcerpts }),
    questionDate: input.questionDate,
    maxChars: MAX_DISTILLED_CONTEXT_CHARS
  });
}
