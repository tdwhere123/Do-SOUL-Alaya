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
const MAP_CHUNK_WITH_INDEX_MAX_CHARS = 10_500;
const MAP_CONCURRENCY = 3;
const MAX_PASSAGE_SLICE_CHARS = 10_000;
const MAX_DISTILLED_CONTEXT_CHARS = 36_000;
const SHORT_TURN_MAX_CHARS = 600;

const MAP_SYSTEM_UNIVERSAL = [
  "Scan ONLY the supplied batch of [Memory k] passages (and optional [Member Index]) for ANY direct or indirect evidence bearing on Question (with Current date given).",
  'Return ONE JSON object only with this exact schema: {"hits":[{"memory_num":number,"ref_label":string,"recorded":string,"holder":string,"quote":string,"note":string}]}. Return {"hits":[]} when nothing in this batch relates.',
  "Maximize multi-hop recall:",
  "(a) Extract every qualifying item and subtype (e.g., hikes, road trips, and camping trips all count as trips; bought, finished, and in-progress kits all count as kits; every tank, workout day, novel/page count, hobby, recipe made, pet, emotion, quote, and User food/meal/activity preference).",
  "(b) Extract indirect bridge and presupposition clues: personal origins or home countries (even if mentioned via a family gift or keepsake), conference/venue dates (even if mentioned while reviewing), games/controllers/activities implying platform or status, and passages where a DIFFERENT person/speaker than the one asked about holds the queried process/item/attribute (record the true `holder` accurately).",
  "(c) Check each memory's `recorded` timestamp/month as well as its body text (e.g., `recorded=2023-01-...` is a January event and `recorded=2023-05-...` is late-spring/summer planning even if the month name is not repeated in the body). Keep `quote` <= 35 verbatim words and `note` <= 20 words."
].join("\n");

interface ParsedMapHit {
  readonly memoryNum?: number;
  readonly refLabel: string;
  readonly recorded: string;
  readonly holder: string;
  readonly quote: string;
  readonly note: string;
  readonly order: number;
}

function formatPassageBlock(candidate: QaDeliveredCandidate, memoryNum: number): string {
  const parts = [`Memory ${memoryNum}`];
  const formattedDate = formatIsoWithUtcWeekday(candidate.eventDate);
  if (formattedDate !== undefined && formattedDate.length > 0) parts.push(`recorded=${formattedDate}`);
  if (typeof candidate.sessionId === "string" && candidate.sessionId.length > 0) parts.push(`session=${candidate.sessionId}`);
  if (typeof candidate.speaker === "string" && candidate.speaker.length > 0) parts.push(`speaker=${candidate.speaker}`);
  parts.push(`rank=${candidate.sourceRank ?? memoryNum}`);
  return `[${parts.join(" | ")}]\n${candidate.content.slice(0, MAX_PASSAGE_SLICE_CHARS)}`;
}

function partitionChunks(blocks: readonly string[], memberIndexText: string): string[] {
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
  if (memberIndexText.length > 0) {
    const lastIdx = chunks.length - 1;
    if (lastIdx >= 0 && chunks[lastIdx]!.length + 2 + memberIndexText.length <= MAP_CHUNK_WITH_INDEX_MAX_CHARS) {
      chunks[lastIdx] = `${chunks[lastIdx]!}\n\n${memberIndexText}`;
    } else {
      chunks.push(memberIndexText);
    }
  }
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

function parseMapReply(rawReply: string, maxMemoryNum: number, orderOffset: number): ParsedMapHit[] {
  const parsed = parseJsonObjectLenient(rawReply);
  if (parsed === undefined || !Array.isArray(parsed.hits)) return [];
  const hits: ParsedMapHit[] = [];
  for (const rawHit of parsed.hits) {
    if (rawHit === null || typeof rawHit !== "object" || Array.isArray(rawHit)) continue;
    const rec = rawHit as Record<string, unknown>;
    const rawNum = rec.memory_num;
    const memoryNum =
      typeof rawNum === "number" && Number.isInteger(rawNum) && rawNum >= 1 && rawNum <= maxMemoryNum ? rawNum : undefined;
    const str = (key: string): string => (typeof rec[key] === "string" ? (rec[key] as string).trim() : "");
    const [refLabel, recorded, holder, quote, note] = [str("ref_label"), str("recorded"), str("holder"), str("quote"), str("note")];
    const isIndexHit =
      memoryNum === undefined && refLabel.length > 0 && (rawNum == null || rawNum === 0) && (note.length > 0 || quote.length > 0);
    if (memoryNum === undefined && !isIndexHit) continue;
    hits.push({
      ...(memoryNum === undefined ? {} : { memoryNum }),
      refLabel: refLabel.length > 0 ? refLabel : `M${memoryNum}`,
      recorded,
      holder,
      quote,
      note,
      order: orderOffset + hits.length
    });
  }
  return hits;
}

async function runMapChunks(
  chunks: readonly string[],
  questionDate: string,
  question: string,
  maxMemoryNum: number,
  chat: QaChatFn
): Promise<ParsedMapHit[]> {
  const perChunk: ParsedMapHit[][] = new Array(chunks.length);
  let nextIndex = 0;
  await Promise.all(
    Array.from({ length: Math.min(MAP_CONCURRENCY, chunks.length) }, async () => {
      while (nextIndex < chunks.length) {
        const idx = nextIndex++;
        const prompt = `Current date: ${questionDate}\n\nQuestion: ${question}\n\nMemory batch:\n${chunks[idx]!}`;
        perChunk[idx] = parseMapReply(await chat(MAP_SYSTEM_UNIVERSAL, prompt), maxMemoryNum, idx * 1_000);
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

function selectPassageNums(hits: readonly ParsedMapHit[], nonEmpty: readonly QaDeliveredCandidate[]): number[] {
  const selected = new Set<number>();
  for (const hit of hits) {
    if (hit.memoryNum !== undefined) selected.add(hit.memoryNum);
  }
  for (const memoryNum of [...selected]) {
    const curr = nonEmpty[memoryNum - 1];
    const currPrefix = curr !== undefined && curr.content.length <= SHORT_TURN_MAX_CHARS ? sessionPrefixOf(curr.sessionId) : undefined;
    if (currPrefix === undefined) continue;
    for (const neighborNum of [memoryNum - 1, memoryNum + 1]) {
      const neighbor = nonEmpty[neighborNum - 1];
      if (neighbor !== undefined && neighbor.content.length <= SHORT_TURN_MAX_CHARS && sessionPrefixOf(neighbor.sessionId) === currPrefix) {
        selected.add(neighborNum);
      }
    }
  }
  if (selected.size < 4) {
    const target = Math.min(6, nonEmpty.length);
    for (let num = 1; num <= nonEmpty.length && selected.size < target; num += 1) selected.add(num);
  }
  return [...selected];
}

function parseInstantSortKey(rawDate: string | undefined): string | undefined {
  if (typeof rawDate !== "string") return undefined;
  const trimmed = rawDate.trim();
  if (trimmed.length === 0) return undefined;
  const direct = normalizeObservationInstantToUtc(trimmed);
  if (direct !== undefined) return direct;
  const token = trimmed.split(/\s+/u)[0] ?? "";
  return normalizeObservationInstantToUtc(token) ?? (/^\d{4}-\d{2}-\d{2}$/u.test(token) ? `${token}T00:00:00Z` : undefined);
}

function compareInstantAsc(a: string | undefined, b: string | undefined): number {
  if (a !== undefined && b !== undefined) return a < b ? -1 : a > b ? 1 : 0;
  return a !== undefined ? -1 : b !== undefined ? 1 : 0;
}

function renderDistilledContext(
  calcSection: string,
  sortedHits: readonly ParsedMapHit[],
  nonEmpty: readonly QaDeliveredCandidate[],
  blocks: readonly string[],
  selectedNumsSorted: readonly number[]
): string {
  const hitLines = sortedHits.map((hit) => {
    const candidate = hit.memoryNum !== undefined ? nonEmpty[hit.memoryNum - 1] : undefined;
    const label = hit.memoryNum !== undefined ? `M${hit.memoryNum}` : hit.refLabel;
    const recorded = hit.recorded.length > 0 ? hit.recorded : (formatIsoWithUtcWeekday(candidate?.eventDate) ?? "undated");
    const speaker = typeof candidate?.speaker === "string" && candidate.speaker.length > 0 ? candidate.speaker : "unknown";
    const holder = hit.holder.length > 0 ? hit.holder : speaker;
    const quotePart = hit.quote.length > 0 ? ` ("${hit.quote}")` : "";
    return `- [${label} | recorded=${recorded} | holder=${holder}]: ${hit.note.length > 0 ? hit.note : "relevant"}${quotePart}`;
  });
  let out = [...(calcSection.length > 0 ? [calcSection] : []), `[Candidate Evidence Map]\n${hitLines.join("\n")}`].join("\n\n");
  if (out.length >= MAX_DISTILLED_CONTEXT_CHARS) return out.slice(0, MAX_DISTILLED_CONTEXT_CHARS);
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
  return out;
}

/**
 * Build a distilled QA answer context: fast-paths small recall packs unchanged,
 * and runs a label-blind chunked Map-Reduce pass over large packs to prevent
 * single-pass attention occlusion.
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
  const memberIndexText =
    extras.memberIndex !== undefined && extras.memberIndex.length > 0
      ? buildQaAnswerContextReceipt([], { memberIndex: extras.memberIndex }).context
      : "";
  const chunks = partitionChunks(blocks, memberIndexText);
  if (chunks.length === 0) return fullReceipt;
  const hits = await runMapChunks(chunks, input.questionDate, input.question, nonEmpty.length, input.chat);
  if (hits.length === 0) return fullReceipt;

  const eventUtc = (memoryNum: number | undefined): string | undefined => {
    const d = memoryNum !== undefined ? nonEmpty[memoryNum - 1]?.eventDate : undefined;
    return d !== undefined ? normalizeObservationInstantToUtc(d) : undefined;
  };
  const selectedNumsSorted = selectPassageNums(hits, nonEmpty).sort(
    (a, b) => compareInstantAsc(eventUtc(a), eventUtc(b)) || a - b
  );
  const sortedHits = [...hits].sort((a, b) => {
    const cmp = compareInstantAsc(eventUtc(a.memoryNum) ?? parseInstantSortKey(a.recorded), eventUtc(b.memoryNum) ?? parseInstantSortKey(b.recorded));
    if (cmp !== 0) return cmp;
    return (a.memoryNum ?? Number.MAX_SAFE_INTEGER) - (b.memoryNum ?? Number.MAX_SAFE_INTEGER) || a.order - b.order;
  });
  const calcSection =
    extras.calculation !== undefined ? buildQaAnswerContextReceipt([], { calculation: extras.calculation }).context : "";
  return {
    context: renderDistilledContext(calcSection, sortedHits, nonEmpty, blocks, selectedNumsSorted),
    exposures: fullReceipt.exposures,
    clipped: fullReceipt.clipped
  };
}
