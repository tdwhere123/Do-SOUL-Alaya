import { normalizeObservationInstantToUtc } from "@do-soul/alaya-protocol";
import type { QaChatFn } from "./qa-chat.js";
import type { QaDeliveredCandidate } from "./qa-harness.js";
import {
  buildQaAnswerContextReceipt,
  formatPassageHeaderParts,
  parseUtcCalendarDayMs,
  type QaAnswerContextExtras,
  type QaContextExposure
} from "./qa-answer-context.js";

const FAST_PATH_MAX_PASSAGES = 16;
const FAST_PATH_MAX_CONTEXT_CHARS = 12_000;
const MAP_CHUNK_MAX_PASSAGES = 12;
const MAP_CHUNK_MAX_CHARS = 9_500;
const MAP_CONCURRENCY = 3;
const MAX_PASSAGE_SLICE_CHARS = 10_000;
const MAX_DISTILLED_CONTEXT_CHARS = 42_000;
const ANCHOR_COUNT = 4;
const BRIDGE_ENTITY_SCAN_COUNT = 3;
const MAX_BRIDGE_ENTITY_TOKENS = 12;
const MAX_BRIDGE_ENTITY_HINT_CHARS = 200;
const SHORT_TURN_MAX_CHARS = 600;
const BATCH_HANDLE_RE = /^B(\d+)$/iu;
const ENTITY_TOKEN_RE = /\b(?:[\p{Lu}]{2,12}|[\p{Lu}][\p{Ll}]+(?:\s+[\p{Lu}][\p{Ll}]+){0,2})\b/gu;

const MAP_SYSTEM_UNIVERSAL = [
  "Scan ONLY Memory batch ([B1] .. [Bm]) for ANY passage with direct or indirect evidence bearing on Question (using Current date and any Related entity names for cross-hop entity/venue/place bridging).",
  'Return ONE JSON object only with this exact schema: {"hits":[{"handle":"B<k>","quote":string,"reason":string}]} where B<k> (e.g. B2, B7, B11) is the exact bracketed handle from Memory batch and quote is copied verbatim from inside that [B<k>] passage. Return {"hits":[]} when no passage in Memory batch relates.',
  "Select every passage in Memory batch containing direct OR indirect clues for Question:",
  '(a) Every qualifying item or subtype across sessions (trips, clause-embedded past trips/hikes/activities, multi-month plans such as "next few months", outings, kits, habitats, workout days, books/page counts, hobbies, recipes, events, pets, emotions, verbatim speech/encouragement lines, and User preferences).',
  "(b) Cross-hop entity, venue, deadline, or origin bridges matching related entity names, `recorded`/`delta_days` matches, item-to-category clues (e.g. owned titles/gear implying platform or status), and counterparty turns showing who actually holds a presupposed topic.",
  "Keep `quote` (short verbatim excerpt copied from the matching [B<k>] passage) and `reason` (brief justification) concise; emit ONLY batch-local handles `B1`..`Bm` present in Memory batch."
].join("\n");

export interface MapBatchParseResult {
  readonly status: "valid_empty" | "valid_hits" | "invalid_output";
  readonly localIndices: number[];
}

function formatMapBatchBlock(candidate: QaDeliveredCandidate, localNum: number, globalNum: number, questionDayMs?: number): string {
  const parts = formatPassageHeaderParts(candidate, globalNum, questionDayMs, `B${localNum}`);
  return `[${parts.join(" | ")}]\n${candidate.content.slice(0, MAX_PASSAGE_SLICE_CHARS)}`;
}

/** Extract deduplicated proper-noun and acronym tokens from top-ranked candidates, excluding speaker labels and question terms. */
export function buildBridgeEntityHint(nonEmpty: readonly QaDeliveredCandidate[], question: string): string {
  const lowerQuestion = question.toLowerCase();
  const seen = new Set<string>();
  const tokens: string[] = [];
  let totalChars = 0;
  for (const candidate of nonEmpty.slice(0, BRIDGE_ENTITY_SCAN_COUNT)) {
    for (const match of candidate.content.matchAll(ENTITY_TOKEN_RE)) {
      const token = match[0].trim();
      const lower = token.toLowerCase();
      if (lower === "user" || lower === "assistant" || lowerQuestion.includes(lower) || seen.has(lower)) continue;
      if (token.length > MAX_BRIDGE_ENTITY_HINT_CHARS) continue;
      const addedLen = tokens.length === 0 ? token.length : 2 + token.length;
      if (totalChars + addedLen > MAX_BRIDGE_ENTITY_HINT_CHARS) return tokens.join(", ");
      seen.add(lower);
      tokens.push(token);
      totalChars += addedLen;
      if (tokens.length >= MAX_BRIDGE_ENTITY_TOKENS) return tokens.join(", ");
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
  return chunkIndices
    .map((globalIdx, localIdx) => formatMapBatchBlock(nonEmpty[globalIdx]!, localIdx + 1, globalIdx + 1, questionDayMs))
    .join("\n\n");
}

function parseJsonObjectLenient(rawReply: string): Record<string, unknown> | undefined {
  const trimmed = rawReply.trim();
  const candidates = [trimmed];
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) candidates.push(trimmed.slice(start, end + 1));
  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      continue;
    }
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
  if (allowBareInt && typeof raw === "number" && Number.isInteger(raw) && raw >= 1 && raw <= chunkLength) {
    return raw - 1;
  }
  return undefined;
}

function normalizeQuoteText(text: string): string {
  return text.replace(/\s+/gu, " ").trim().toLowerCase();
}

function extractQuoteProbe(normQuote: string): string {
  const stripped = normQuote.replace(/^(?:user|assistant)\s*:\s*(?:[^:\r\n]{1,24}:\s*)?/iu, "").trim();
  const segments = stripped.split(/(?:\.\.\.|…)/u).map((seg) => seg.trim()).filter((seg) => seg.length > 0);
  const best = segments.reduce((longest, curr) => (curr.length > longest.length ? curr : longest), stripped);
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
    let outOfBatchCount = 0;
    let invalidHandleCount = 0;
    for (const rawHit of parsed.hits) {
      if (rawHit === null || typeof rawHit !== "object" || Array.isArray(rawHit)) { invalidHandleCount += 1; continue; }
      const res = resolveHitIndex(rawHit as Record<string, unknown>, chunkLength, normChunkContents);
      if (res.kind === "accepted") pushUnique(res.idx);
      else if (res.kind === "out_of_batch") outOfBatchCount += 1;
      else invalidHandleCount += 1;
    }
    if (localIndices.length > 0) return { status: "valid_hits", localIndices };
    if (outOfBatchCount > 0 && invalidHandleCount === 0) return { status: "valid_empty", localIndices: [] };
    return { status: "invalid_output", localIndices: [] };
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
): Promise<number[]> {
  const perChunk: number[][] = new Array(chunks.length);
  const hintSection = entityHint.length > 0 ? `Related entity names in top memories: ${entityHint}\n\n` : "";
  let nextIndex = 0;
  await Promise.all(
    Array.from({ length: Math.min(MAP_CONCURRENCY, chunks.length) }, async () => {
      while (nextIndex < chunks.length) {
        const idx = nextIndex++;
        const chunkIndices = chunks[idx]!;
        const chunkText = formatChunkText(nonEmpty, chunkIndices, questionDayMs);
        const chunkContents = chunkIndices.map((gi) => nonEmpty[gi]!.content);
        const prompt = `Current date: ${questionDate}\n\nQuestion: ${question}\n\n${hintSection}Memory batch:\n${chunkText}`;
        const parsed = parseMapBatchHits(await chat(MAP_SYSTEM_UNIVERSAL, prompt), chunkIndices.length, chunkContents);
        if (parsed.status === "valid_hits") perChunk[idx] = parsed.localIndices.map((localIdx) => chunkIndices[localIdx]!);
        else if (parsed.status === "valid_empty") perChunk[idx] = [];
        else perChunk[idx] = chunkIndices.slice(0, 2); // Malformed Map output falls back to first 2 verbatim entries.
      }
    })
  );
  return perChunk.flat();
}

function sessionPrefixOf(sessionId: string | null | undefined): string | undefined {
  if (typeof sessionId !== "string") return undefined;
  const trimmed = sessionId.trim();
  if (trimmed.length === 0) return undefined;
  const match = /^(.+):r\d+$/u.exec(trimmed);
  return match !== null ? match[1]! : trimmed;
}

function selectDistilledIndices(directIndices: readonly number[], nonEmpty: readonly QaDeliveredCandidate[]): number[] {
  const selected = new Set<number>(directIndices);
  for (let i = 0; i < Math.min(ANCHOR_COUNT, nonEmpty.length); i += 1) {
    selected.add(i);
  }
  for (const idx of directIndices) {
    const curr = nonEmpty[idx];
    const currPrefix = curr !== undefined && curr.content.length <= SHORT_TURN_MAX_CHARS ? sessionPrefixOf(curr.sessionId) : undefined;
    if (currPrefix === undefined) continue;
    for (const neighborIdx of [idx - 1, idx + 1]) {
      const neighbor = nonEmpty[neighborIdx];
      if (neighbor !== undefined && neighbor.content.length <= SHORT_TURN_MAX_CHARS && sessionPrefixOf(neighbor.sessionId) === currPrefix) {
        selected.add(neighborIdx);
      }
    }
  }
  return [...selected];
}

function compareInstantAsc(a: string | undefined, b: string | undefined): number {
  if (a !== undefined && b !== undefined) return a < b ? -1 : a > b ? 1 : 0;
  return a !== undefined ? -1 : b !== undefined ? 1 : 0;
}

/**
 * Build a distilled QA answer context: fast-paths small recall packs unchanged,
 * and runs a label-blind chunked Map-Reduce pass with batch-local `B1..Bm` handles
 * that selects pure verbatim passages in chronological order without synthetic notes.
 */
export async function buildDistilledQaAnswerContext(input: {
  readonly delivered: readonly QaDeliveredCandidate[];
  readonly extras?: QaAnswerContextExtras;
  readonly question: string;
  readonly questionDate: string;
  readonly chat: QaChatFn;
}): Promise<{ readonly context: string; readonly exposures: QaContextExposure[]; readonly clipped: boolean }> {
  const extras = input.extras ?? {};
  const fullReceipt = buildQaAnswerContextReceipt(input.delivered, extras);
  const nonEmpty = input.delivered.filter((item) => item.content.length > 0);
  if (nonEmpty.length <= FAST_PATH_MAX_PASSAGES && fullReceipt.context.length <= FAST_PATH_MAX_CONTEXT_CHARS) {
    return fullReceipt;
  }
  const questionDayMs = parseUtcCalendarDayMs(input.questionDate);
  const chunks = partitionChunkIndices(nonEmpty, questionDayMs);
  if (chunks.length === 0) return fullReceipt;
  const entityHint = buildBridgeEntityHint(nonEmpty, input.question);
  const directIndices = await runMapChunks(nonEmpty, chunks, entityHint, input.questionDate, input.question, questionDayMs, input.chat);
  if (directIndices.length === 0) return fullReceipt;

  const eventUtc = (idx: number): string | undefined => {
    const d = nonEmpty[idx]?.eventDate;
    return d !== undefined ? normalizeObservationInstantToUtc(d) : undefined;
  };
  const selectedSorted = selectDistilledIndices(directIndices, nonEmpty).sort(
    (a, b) => compareInstantAsc(eventUtc(a), eventUtc(b)) || a - b
  );
  const selectedCandidates = selectedSorted.map((idx) => nonEmpty[idx]!);
  return buildQaAnswerContextReceipt(selectedCandidates, {
    ...(extras.calculation === undefined ? {} : { calculation: extras.calculation }),
    questionDate: input.questionDate,
    maxChars: MAX_DISTILLED_CONTEXT_CHARS
  });
}
