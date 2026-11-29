import { normalizeObservationInstantToUtc } from "@do-soul/alaya-protocol";
import type { QaChatFn } from "./qa-chat.js";
import type { QaDeliveredCandidate } from "./qa-harness.js";
import {
  buildQaAnswerContextReceipt,
  type QaAnswerContextExtras,
  type QaContextExposure
} from "./qa-answer-context.js";
import { formatIsoWithUtcWeekday } from "./qa-session-passage-pack.js";

const FAST_PATH_MAX_PASSAGES = 16;
const FAST_PATH_MAX_CONTEXT_CHARS = 12_000;
const MAP_CHUNK_MAX_PASSAGES = 12;
const MAP_CHUNK_MAX_CHARS = 9_000;
const MAP_CONCURRENCY = 3;
const MAX_PASSAGE_SLICE_CHARS = 10_000;
const MAX_DISTILLED_CONTEXT_CHARS = 36_000;
const MAX_SELECTED_PASSAGES = 24;
const ANCHOR_COUNT = 3;
const ANCHOR_SNIPPET_CHARS = 180;
const MAX_ANCHOR_PREVIEW_CHARS = 600;
const SHORT_TURN_MAX_CHARS = 600;

const MAP_SYSTEM_UNIVERSAL = [
  "Scan ONLY Memory batch for ANY [Memory k] passage containing direct or indirect evidence bearing on Question (with Current date and Anchor preview given for cross-hop context).",
  'Return ONE JSON object only with this exact schema: {"memory_nums":[number]}. Return {"memory_nums":[]} when no passage in Memory batch relates.',
  "List the integer k of EVERY [Memory k] in Memory batch containing direct OR indirect evidence for Question:",
  "(a) Every qualifying item or subtype across sessions (trips/hikes/camping, kits, tanks, workout days, novels/page counts, hobbies, recipes made, events, pets, emotions, verbatim quotes, and User preferences).",
  "(b) Cross-hop bridge clues matching entities, venues, conferences, or countries in Anchor preview (e.g., a conference's submission date mentioned while reviewing, or a speaker's home country mentioned via a gift), `recorded` date/month matches, games/gear implying console/status, and counterparty turns showing a different speaker holds a presupposed topic."
].join("\n");

function formatPassageBlock(candidate: QaDeliveredCandidate, memoryNum: number): string {
  const parts = [`Memory ${memoryNum}`];
  const formattedDate = formatIsoWithUtcWeekday(candidate.eventDate);
  if (formattedDate !== undefined && formattedDate.length > 0) parts.push(`recorded=${formattedDate}`);
  if (typeof candidate.sessionId === "string" && candidate.sessionId.length > 0) parts.push(`session=${candidate.sessionId}`);
  if (typeof candidate.speaker === "string" && candidate.speaker.length > 0) parts.push(`speaker=${candidate.speaker}`);
  parts.push(`rank=${candidate.sourceRank ?? memoryNum}`);
  return `[${parts.join(" | ")}]\n${candidate.content.slice(0, MAX_PASSAGE_SLICE_CHARS)}`;
}

function buildAnchorPreview(nonEmpty: readonly QaDeliveredCandidate[]): string {
  const blocks = nonEmpty.slice(0, ANCHOR_COUNT).map((candidate, index) => {
    const recorded = formatIsoWithUtcWeekday(candidate.eventDate) ?? "undated";
    return `[Memory ${index + 1} | recorded=${recorded}]\n${candidate.content.slice(0, ANCHOR_SNIPPET_CHARS)}`;
  });
  return blocks.join("\n\n").slice(0, MAX_ANCHOR_PREVIEW_CHARS);
}

function partitionChunks(blocks: readonly string[]): string[] {
  const chunks: string[] = [];
  let current: string[] = [];
  let currentLen = 0;
  for (const block of blocks) {
    const sep = current.length === 0 ? 0 : 2;
    if (current.length > 0 && (current.length >= MAP_CHUNK_MAX_PASSAGES || currentLen + sep + block.length > MAP_CHUNK_MAX_CHARS)) {
      chunks.push(current.join("\n\n"));
      current = [];
      currentLen = 0;
    }
    currentLen += (current.length === 0 ? 0 : 2) + block.length;
    current.push(block);
  }
  if (current.length > 0) chunks.push(current.join("\n\n"));
  return chunks;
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

function asValidMemoryNum(raw: unknown, maxMemoryNum: number): number | undefined {
  return typeof raw === "number" && Number.isInteger(raw) && raw >= 1 && raw <= maxMemoryNum ? raw : undefined;
}

/** Parse `{"memory_nums":[number]}` (or fallback `{"hits":[{"memory_num":number}]}`) into valid 1-based passage numbers. */
export function parseMapSelectedNums(rawReply: string, maxMemoryNum: number): number[] {
  const parsed = parseJsonObjectLenient(rawReply);
  if (parsed === undefined) return [];
  const seen = new Set<number>();
  const nums: number[] = [];
  const addNum = (raw: unknown): void => {
    const num = asValidMemoryNum(raw, maxMemoryNum);
    if (num !== undefined && !seen.has(num)) {
      seen.add(num);
      nums.push(num);
    }
  };
  if (Array.isArray(parsed.memory_nums)) {
    for (const rawNum of parsed.memory_nums) addNum(rawNum);
  }
  if (nums.length === 0 && Array.isArray(parsed.hits)) {
    for (const rawHit of parsed.hits) {
      if (rawHit !== null && typeof rawHit === "object" && !Array.isArray(rawHit)) {
        addNum((rawHit as Record<string, unknown>).memory_num);
      }
    }
  }
  return nums;
}

async function runMapChunks(
  chunks: readonly string[],
  anchorPreview: string,
  questionDate: string,
  question: string,
  maxMemoryNum: number,
  chat: QaChatFn
): Promise<number[]> {
  const perChunk: number[][] = new Array(chunks.length);
  let nextIndex = 0;
  await Promise.all(
    Array.from({ length: Math.min(MAP_CONCURRENCY, chunks.length) }, async () => {
      while (nextIndex < chunks.length) {
        const idx = nextIndex++;
        const prompt =
          `Current date: ${questionDate}\n\nQuestion: ${question}\n\n` +
          `Anchor preview (top-ranked memories for multi-hop entity/venue/place bridging):\n${anchorPreview}\n\n` +
          `Memory batch:\n${chunks[idx]!}`;
        perChunk[idx] = parseMapSelectedNums(await chat(MAP_SYSTEM_UNIVERSAL, prompt), maxMemoryNum);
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

function selectPassageNums(directNums: readonly number[], nonEmpty: readonly QaDeliveredCandidate[]): number[] {
  const directSorted = [...new Set(directNums)].sort((a, b) => a - b);
  const anchorNums = Array.from({ length: Math.min(ANCHOR_COUNT, nonEmpty.length) }, (_, idx) => idx + 1);
  const neighborNums: number[] = [];
  for (const memoryNum of directSorted) {
    const curr = nonEmpty[memoryNum - 1];
    const currPrefix = curr !== undefined && curr.content.length <= SHORT_TURN_MAX_CHARS ? sessionPrefixOf(curr.sessionId) : undefined;
    if (currPrefix === undefined) continue;
    for (const neighborNum of [memoryNum - 1, memoryNum + 1]) {
      const neighbor = nonEmpty[neighborNum - 1];
      if (neighbor !== undefined && neighbor.content.length <= SHORT_TURN_MAX_CHARS && sessionPrefixOf(neighbor.sessionId) === currPrefix) {
        neighborNums.push(neighborNum);
      }
    }
  }
  const capped = new Set<number>();
  for (const num of [...directSorted, ...anchorNums, ...neighborNums]) {
    if (capped.size >= MAX_SELECTED_PASSAGES) break;
    capped.add(num);
  }
  return [...capped];
}

function compareInstantAsc(a: string | undefined, b: string | undefined): number {
  if (a !== undefined && b !== undefined) return a < b ? -1 : a > b ? 1 : 0;
  return a !== undefined ? -1 : b !== undefined ? 1 : 0;
}

function renderDistilledContext(
  calcSection: string,
  blocks: readonly string[],
  selectedNumsSorted: readonly number[]
): string {
  let out = calcSection;
  let appended = 0;
  for (const memoryNum of selectedNumsSorted) {
    const block = blocks[memoryNum - 1];
    if (block === undefined) continue;
    const sep = out.length > 0 ? "\n\n" : "";
    if (out.length + sep.length + block.length <= MAX_DISTILLED_CONTEXT_CHARS) {
      out += sep + block;
      appended += 1;
    } else {
      if (appended === 0 && out.length + sep.length < MAX_DISTILLED_CONTEXT_CHARS) {
        out += sep + block.slice(0, MAX_DISTILLED_CONTEXT_CHARS - out.length - sep.length);
      }
      break;
    }
  }
  return out.length > MAX_DISTILLED_CONTEXT_CHARS ? out.slice(0, MAX_DISTILLED_CONTEXT_CHARS) : out;
}

/**
 * Build a distilled QA answer context: fast-paths small recall packs unchanged,
 * and runs a label-blind chunked Map-Reduce pass that selects pure verbatim
 * passages in chronological order without synthetic summary paraphrases.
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
  const blocks = nonEmpty.map((candidate, index) => formatPassageBlock(candidate, index + 1));
  const chunks = partitionChunks(blocks);
  if (chunks.length === 0) return fullReceipt;
  const anchorPreview = buildAnchorPreview(nonEmpty);
  const directNums = await runMapChunks(chunks, anchorPreview, input.questionDate, input.question, nonEmpty.length, input.chat);
  if (directNums.length === 0) return fullReceipt;

  const eventUtc = (memoryNum: number): string | undefined => {
    const d = nonEmpty[memoryNum - 1]?.eventDate;
    return d !== undefined ? normalizeObservationInstantToUtc(d) : undefined;
  };
  const selectedNumsSorted = selectPassageNums(directNums, nonEmpty).sort(
    (a, b) => compareInstantAsc(eventUtc(a), eventUtc(b)) || a - b
  );
  const calcSection =
    extras.calculation !== undefined ? buildQaAnswerContextReceipt([], { calculation: extras.calculation }).context : "";
  return {
    context: renderDistilledContext(calcSection, blocks, selectedNumsSorted),
    exposures: fullReceipt.exposures,
    clipped: fullReceipt.clipped
  };
}
