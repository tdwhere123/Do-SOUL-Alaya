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
import { formatIsoWithUtcWeekday } from "./qa-session-passage-pack.js";

const FAST_PATH_MAX_PASSAGES = 16;
const FAST_PATH_MAX_CONTEXT_CHARS = 12_000;
const MAP_CHUNK_MAX_PASSAGES = 12;
const MAP_CHUNK_MAX_CHARS = 9_500;
const MAP_CONCURRENCY = 3;
const MAX_PASSAGE_SLICE_CHARS = 10_000;
const MAX_DISTILLED_CONTEXT_CHARS = 42_000;
const ANCHOR_COUNT = 2;
const BRIDGE_SNIPPET_CHARS = 180;
const MAX_BRIDGE_CONTEXT_CHARS = 420;
const SHORT_TURN_MAX_CHARS = 600;
const BATCH_HANDLE_RE = /^B(\d+)$/iu;

const MAP_SYSTEM_UNIVERSAL = [
  "Scan ONLY Memory batch ([B1] .. [Bm]) for ANY passage with direct or indirect evidence bearing on Question (using Current date and Bridge context for cross-hop entity/venue/place bridging).",
  'Return ONE JSON object only with this exact schema: {"hits":[{"handle":"B1","quote":string,"reason":string}]}. Return {"hits":[]} when no passage in Memory batch relates.',
  "Select every passage in Memory batch containing direct OR indirect clues for Question:",
  "(a) Every qualifying item or subtype across sessions (trips, outings, kits, habitats, workout days, books/page counts, hobbies, recipes, events, pets, emotions, verbatim speech/encouragement lines, and User preferences).",
  "(b) Cross-hop entity, venue, deadline, or origin bridges matching Bridge context, `recorded`/`delta_days` matches, item-to-category clues (e.g. owned titles/gear implying platform or status), and counterparty turns showing who actually holds a presupposed topic.",
  "Keep `quote` (short verbatim excerpt) and `reason` (brief justification) concise; emit ONLY batch-local handles `B1`..`Bm` present in Memory batch."
].join("\n");

export interface MapBatchParseResult {
  readonly status: "valid_empty" | "valid_hits" | "invalid_output";
  readonly localIndices: number[];
}

function formatMapBatchBlock(
  candidate: QaDeliveredCandidate,
  localNum: number,
  globalNum: number,
  questionDayMs?: number
): string {
  const parts = formatPassageHeaderParts(candidate, globalNum, questionDayMs, `B${localNum}`);
  return `[${parts.join(" | ")}]\n${candidate.content.slice(0, MAX_PASSAGE_SLICE_CHARS)}`;
}

function buildBridgeContext(nonEmpty: readonly QaDeliveredCandidate[]): string {
  const lines = nonEmpty.slice(0, ANCHOR_COUNT).map((candidate) => {
    const recorded = formatIsoWithUtcWeekday(candidate.eventDate) ?? "undated";
    const snippet = candidate.content.slice(0, BRIDGE_SNIPPET_CHARS).replace(/\s+/gu, " ").trim();
    return `- (recorded=${recorded}) ${snippet}`;
  });
  return lines.join("\n").slice(0, MAX_BRIDGE_CONTEXT_CHARS);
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

function formatChunkText(
  nonEmpty: readonly QaDeliveredCandidate[],
  chunkIndices: readonly number[],
  questionDayMs?: number
): string {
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

/** Parse Map batch JSON `{"hits":[{"handle":"B1",...}]}` into explicit validity status and 0-based local indices. */
export function parseMapBatchHits(rawReply: string, chunkLength: number): MapBatchParseResult {
  const parsed = parseJsonObjectLenient(rawReply);
  if (parsed === undefined) return { status: "invalid_output", localIndices: [] };
  const seen = new Set<number>();
  const localIndices: number[] = [];
  const addLocal = (raw: unknown, allowBareInt: boolean): void => {
    const idx = parseBatchHandle(raw, chunkLength, allowBareInt);
    if (idx !== undefined && !seen.has(idx)) {
      seen.add(idx);
      localIndices.push(idx);
    }
  };
  if (Array.isArray(parsed.hits)) {
    if (parsed.hits.length === 0) return { status: "valid_empty", localIndices: [] };
    for (const rawHit of parsed.hits) {
      if (rawHit !== null && typeof rawHit === "object" && !Array.isArray(rawHit)) {
        addLocal((rawHit as Record<string, unknown>).handle, false);
      }
    }
    return localIndices.length > 0
      ? { status: "valid_hits", localIndices }
      : { status: "invalid_output", localIndices: [] };
  }
  for (const field of [parsed.handles, parsed.memory_nums]) {
    if (Array.isArray(field)) {
      for (const item of field) addLocal(item, true);
    }
  }
  return localIndices.length > 0
    ? { status: "valid_hits", localIndices }
    : { status: "invalid_output", localIndices: [] };
}

async function runMapChunks(
  nonEmpty: readonly QaDeliveredCandidate[],
  chunks: readonly (readonly number[])[],
  bridgeContext: string,
  questionDate: string,
  question: string,
  questionDayMs: number | undefined,
  chat: QaChatFn
): Promise<number[]> {
  const perChunk: number[][] = new Array(chunks.length);
  let nextIndex = 0;
  await Promise.all(
    Array.from({ length: Math.min(MAP_CONCURRENCY, chunks.length) }, async () => {
      while (nextIndex < chunks.length) {
        const idx = nextIndex++;
        const chunkIndices = chunks[idx]!;
        const chunkText = formatChunkText(nonEmpty, chunkIndices, questionDayMs);
        const prompt =
          `Current date: ${questionDate}\n\nQuestion: ${question}\n\n` +
          `Bridge context (unnumbered top-ranked snippets for cross-hop entity/venue/place bridging):\n${bridgeContext}\n\n` +
          `Memory batch:\n${chunkText}`;
        const parsed = parseMapBatchHits(await chat(MAP_SYSTEM_UNIVERSAL, prompt), chunkIndices.length);
        if (parsed.status === "valid_hits") {
          perChunk[idx] = parsed.localIndices.map((localIdx) => chunkIndices[localIdx]!);
        } else if (parsed.status === "valid_empty") {
          perChunk[idx] = [];
        } else {
          // Malformed Map output never silently drops a batch: fall back to first 2 verbatim entries.
          perChunk[idx] = chunkIndices.slice(0, 2);
        }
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
  const bridgeContext = buildBridgeContext(nonEmpty);
  const directIndices = await runMapChunks(
    nonEmpty,
    chunks,
    bridgeContext,
    input.questionDate,
    input.question,
    questionDayMs,
    input.chat
  );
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
