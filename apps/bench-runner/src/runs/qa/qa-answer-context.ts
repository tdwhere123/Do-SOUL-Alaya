import { normalizeObservationInstantToUtc } from "@do-soul/alaya-protocol";
import type { QaDeliveredCandidate } from "./qa-public-recall.js";

const MAX_CONTEXT_CHARS = 18_000;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export interface QaContextExposure {
  readonly objectId: string;
  readonly objectKind: string;
  readonly contentChars: number;
  readonly includedContentChars: number;
}

export function sliceQaText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const last = text.codePointAt(maxChars - 1);
  return text.slice(0, last !== undefined && last > 0xFFFF ? maxChars - 1 : maxChars);
}

function dateCoordinate(raw: string | undefined): number {
  if (raw === undefined) return Infinity;
  const iso = normalizeObservationInstantToUtc(raw);
  const legacy = /^(\d{4})[/-](\d{2})[/-](\d{2})(?:\s+\([^)]*\))?(?:\s+(\d{2}:\d{2}(?::\d{2})?))?$/u.exec(raw);
  const date = iso ?? (legacy === null ? undefined :
    `${legacy[1]}-${legacy[2]}-${legacy[3]}T${legacy[4] ?? "00:00"}Z`);
  const time = date === undefined ? NaN : Date.parse(date);
  return Number.isNaN(time) ? Infinity : time;
}

function formatRecordedDate(raw: string | undefined): string | undefined {
  const time = dateCoordinate(raw);
  if (!Number.isFinite(time)) return undefined;
  const date = new Date(time);
  const day = date.toISOString().slice(0, 10);
  return raw === day || normalizeObservationInstantToUtc(raw!) !== undefined
    ? `${raw} (${day} ${WEEKDAYS[date.getUTCDay()]})`
    : raw;
}

function renderHeader(candidate: QaDeliveredCandidate, memoryNumber: number): string {
  const fields = [`Memory ${memoryNumber}`];
  const recorded = formatRecordedDate(candidate.recordedAt ?? candidate.eventDate);
  if (recorded !== undefined) fields.push(`recorded=${recorded}`);
  if (candidate.speaker?.trim()) fields.push(`speaker=${candidate.speaker.trim()}`);
  return `[${fields.join(" | ")}]\n`;
}

function orderChronologically(delivered: readonly QaDeliveredCandidate[]): QaDeliveredCandidate[] {
  const ordered = delivered.map((passage) => ({
    passage, time: dateCoordinate(passage.recordedAt ?? passage.eventDate)
  })).sort((a, b) => a.time - b.time);
  // Explicit turn positions order a tied session within its original slots.
  const positions = new Map<string, number[]>();
  for (const [index, { passage, time }] of ordered.entries()) {
    if (passage.sessionId == null || passage.turnIndex === undefined) continue;
    const key = JSON.stringify([passage.sessionId, String(time)]);
    const session = positions.get(key) ?? [];
    session.push(index);
    positions.set(key, session);
  }
  for (const ties of positions.values()) {
    const turns = ties.map((index) => ordered[index]!).sort((a, b) => a.passage.turnIndex! - b.passage.turnIndex!);
    ties.forEach((index, position) => { ordered[index] = turns[position]!; });
  }
  return ordered.map(({ passage }) => passage);
}

export function buildQaAnswerContextReceipt(delivered: readonly QaDeliveredCandidate[]) {
  const configured = Number(process.env.ALAYA_BENCH_QA_CONTEXT_CHARS);
  const cap = Number.isFinite(configured) && configured > 0
    ? Math.min(Math.floor(configured), MAX_CONTEXT_CHARS) : MAX_CONTEXT_CHARS;
  const exposures: QaContextExposure[] = [];
  const deliveredTexts: string[] = [];
  let context = "";
  for (const passage of orderChronologically(delivered)) {
    const separator = context.length === 0 ? "" : "\n\n";
    const header = renderHeader(passage, deliveredTexts.length + 1);
    const remaining = Math.max(0, cap - context.length - separator.length - header.length);
    const text = sliceQaText(passage.content, remaining);
    exposures.push({
      objectId: passage.objectId,
      objectKind: passage.objectKind ?? "memory_entry",
      contentChars: passage.content.length,
      includedContentChars: text.length
    });
    if (text.length > 0) {
      context += separator + header + text;
      deliveredTexts.push(text);
    }
  }
  const clipped = exposures.some((entry) => entry.contentChars > entry.includedContentChars);
  return { context, exposures, clipped, deliveredTexts };
}

export function buildQaAnswerContext(delivered: readonly QaDeliveredCandidate[]): string {
  return buildQaAnswerContextReceipt(delivered).context;
}
