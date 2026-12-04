import { parsePinnedPublicSpanPin } from "@do-soul/alaya-core";
import { normalizeObservationInstantToUtc } from "@do-soul/alaya-protocol";
import {
  deduplicateQaPassages, qaDisplayDate, type QaDeliveredCandidate, type QaEvidenceFragment, type QaSourceDisclosureSummary
} from "./qa-public-recall.js";

export const MAX_QA_CONTEXT_CHARS = 18_000;
const MEMORY_SEPARATOR = "\n\n";
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function resolveQaContextCharCap(): number {
  const configured = Number(process.env.ALAYA_BENCH_QA_CONTEXT_CHARS);
  return Number.isFinite(configured) && configured > 0
    ? Math.min(Math.floor(configured), MAX_QA_CONTEXT_CHARS) : MAX_QA_CONTEXT_CHARS;
}

export function qaReductionPrefix(block: string | undefined): string {
  return block === undefined ? "" : block + MEMORY_SEPARATOR;
}

export interface QaContextExposure {
  readonly objectId: string;
  readonly objectKind: string;
  readonly contentChars: number;
  readonly includedContentChars: number;
  readonly pinned: boolean;
  readonly clipped: boolean;
  readonly spanIds: readonly string[];
  readonly slicePins: readonly string[];
  readonly byteSpans: readonly (readonly [number, number])[];
  readonly rootId?: string;
  readonly sourceVersion?: string;
  readonly contentDigest?: string;
  readonly sourceTime?: string;
  readonly recordedAt?: string;
  readonly eventDate?: string;
  readonly sourceDisclosure?: QaSourceDisclosureSummary;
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
  const recorded = formatRecordedDate(qaDisplayDate(candidate));
  if (recorded !== undefined) fields.push(`recorded=${recorded}`);
  if (candidate.speaker?.trim()) fields.push(`speaker=${candidate.speaker.trim()}`);
  return `[${fields.join(" | ")}]\n`;
}

function connectTurnPositions(
  groups: Map<string, { index: number; position: number }[]>,
  key: readonly string[], index: number, position: number
): void {
  const id = JSON.stringify(key);
  const group = groups.get(id) ?? [];
  group.push({ index, position });
  groups.set(id, group);
}

function orderTiedPassages(passages: readonly QaDeliveredCandidate[]): QaDeliveredCandidate[] {
  const nodes = passages.map(() => ({ before: new Set<number>(), neighbors: new Set<number>() }));
  const link = (before: number, after: number) => {
    if (before === after) return;
    nodes[after]!.before.add(before);
    nodes[after]!.neighbors.add(before);
    nodes[before]!.neighbors.add(after);
  };
  const groups = new Map<string, { index: number; position: number }[]>();
  const labels = new Map<string, number>();
  for (const [index, passage] of passages.entries()) {
    const { deliveryId, label, sessionId, turnIndex, continuity } = passage;
    if (sessionId != null && turnIndex !== undefined) connectTurnPositions(groups, ["session", sessionId], index, turnIndex);
    if (continuity?.anchorDeliveryId !== undefined && continuity.anchorLabel !== undefined && continuity.turnOffset !== undefined) {
      connectTurnPositions(groups, ["anchor", continuity.anchorDeliveryId, continuity.anchorLabel], index, continuity.turnOffset);
    }
    if (deliveryId !== undefined && label !== undefined) labels.set(JSON.stringify([deliveryId, label]), index);
  }
  for (const group of groups.values()) {
    group.sort((left, right) => left.position - right.position);
    for (const [i, later] of group.entries()) {
      for (const earlier of group.slice(0, i)) {
        if (earlier.position < later.position) link(earlier.index, later.index);
      }
    }
  }
  for (const [index, { deliveryId, continuity }] of passages.entries()) {
    if (deliveryId === undefined || continuity === undefined) continue;
    const prev = labels.get(JSON.stringify([deliveryId, continuity.prevLabel]));
    const next = labels.get(JSON.stringify([deliveryId, continuity.nextLabel]));
    if (prev !== undefined) link(prev, index);
    if (next !== undefined) link(index, next);
  }

  const ordered = [...passages];
  const visited = new Set<number>();
  for (const [index] of nodes.entries()) {
    if (visited.has(index)) continue;
    const component = new Set([index]);
    for (const member of component) for (const neighbor of nodes[member]!.neighbors) component.add(neighbor);
    const slots = [...component].sort((a, b) => a - b);
    const placed = new Set<number>();
    // Put connected turns back into their original slots so unrelated ties stay stable.
    for (const slot of slots) {
      const ready = slots.find((member) => !placed.has(member) && [...nodes[member]!.before].every((prev) => placed.has(prev)));
      if (ready === undefined) break;
      placed.add(ready);
      ordered[slot] = passages[ready]!;
    }
    if (placed.size !== slots.length) for (const slot of slots) ordered[slot] = passages[slot]!;
    for (const member of slots) visited.add(member);
  }
  return ordered;
}

function orderChronologically(delivered: readonly QaDeliveredCandidate[]): QaDeliveredCandidate[] {
  const byTime = new Map<number, QaDeliveredCandidate[]>();
  for (const passage of delivered) {
    const time = dateCoordinate(qaDisplayDate(passage));
    const ties = byTime.get(time) ?? [];
    ties.push(passage);
    byTime.set(time, ties);
  }
  return [...byTime.entries()].sort(([left], [right]) => left - right).flatMap(([, ties]) => orderTiedPassages(ties));
}

function passageRenderContent(passage: QaDeliveredCandidate): string {
  const fragments = passage.fragments ?? [];
  return fragments.length > 0 ? fragments.map((fragment) => fragment.text).join("\n") : passage.content;
}

function measureQaContextChars(ordered: readonly QaDeliveredCandidate[]): number {
  let chars = 0;
  let memoryNumber = 0;
  for (const passage of ordered) {
    const content = passageRenderContent(passage);
    if (content.length === 0) continue;
    if (memoryNumber > 0) chars += MEMORY_SEPARATOR.length;
    chars += renderHeader(passage, ++memoryNumber).length + content.length;
  }
  return chars;
}

export function packQaPassagesWithinBudget(
  tiers: readonly (readonly QaDeliveredCandidate[])[],
  { maxPassages = 16, maxChars = resolveQaContextCharCap(), allowFirstOverBudget = true }: {
    readonly maxPassages?: number; readonly maxChars?: number; readonly allowFirstOverBudget?: boolean;
  } = {}
): QaDeliveredCandidate[] {
  let selected: QaDeliveredCandidate[] = [];
  for (const tier of tiers) {
    for (const candidate of tier) {
      const next = deduplicateQaPassages([...selected, candidate]);
      if (next.length === selected.length && next.every((passage, index) => passage === selected[index])) continue;
      if (next.length > maxPassages) continue;
      // Preserve a best-effort witness even when it alone exceeds the Reader budget.
      if ((allowFirstOverBudget && selected.length === 0) ||
          measureQaContextChars(orderChronologically(next)) <= maxChars) selected = next;
    }
  }
  return selected;
}

function byteSpans(passage: QaDeliveredCandidate, fragments: readonly QaEvidenceFragment[]): QaContextExposure["byteSpans"] {
  if (fragments.length > 0) return fragments.map(({ startByte, endByte }) => [startByte, endByte]);
  return passage.byteSpan === undefined ? [] : [passage.byteSpan];
}

function verifyContextReplay(
  context: string, cap: number, delivered: readonly QaDeliveredCandidate[],
  exposures: readonly QaContextExposure[], texts: readonly string[]
): boolean {
  if (context.length > cap) return false;
  let memoryIndex = 0;
  let cursor = 0;
  for (const [index, exposure] of exposures.entries()) {
    if (exposure.includedContentChars === 0) {
      if (exposure.pinned) return false;
      continue;
    }
    if (exposure.pinned && (exposure.clipped || exposure.includedContentChars !== exposure.contentChars ||
        exposure.spanIds.length === 0 || exposure.spanIds.length !== exposure.byteSpans.length ||
        exposure.slicePins.length !== exposure.spanIds.length ||
        !exposure.spanIds.every((id, i) => parsePinnedPublicSpanPin(id) === exposure.slicePins[i]))) return false;
    const text = texts[memoryIndex];
    const separator = memoryIndex === 0 ? "" : MEMORY_SEPARATOR;
    const header = separator + renderHeader(delivered[index]!, ++memoryIndex);
    if (text === undefined || text.length !== exposure.includedContentChars || !context.startsWith(header, cursor)) return false;
    cursor += header.length;
    if (!context.startsWith(text, cursor)) return false;
    cursor += text.length;
  }
  return cursor === context.length && memoryIndex === texts.length;
}

export function buildQaAnswerContextReceipt(delivered: readonly QaDeliveredCandidate[], verifiedReductionBlock?: string) {
  const cap = Math.max(0, resolveQaContextCharCap() - qaReductionPrefix(verifiedReductionBlock).length);
  const exposures: QaContextExposure[] = [];
  const deliveredTexts: string[] = [];
  const ordered = orderChronologically(delivered);
  let context = "";
  for (const passage of ordered) {
    const fragments = passage.fragments ?? [];
    const content = passageRenderContent(passage);
    const separator = context.length === 0 ? "" : MEMORY_SEPARATOR;
    const header = renderHeader(passage, deliveredTexts.length + 1);
    const remaining = Math.max(0, cap - context.length - separator.length - header.length);
    const text = sliceQaText(content, remaining);
    const clipped = text.length < content.length;
    const pinned = passage.pinned === true && !clipped && text.length > 0;
    exposures.push({
      objectId: passage.objectId,
      objectKind: passage.objectKind ?? "memory_entry",
      contentChars: content.length,
      includedContentChars: text.length,
      pinned, clipped,
      spanIds: pinned ? fragments.flatMap(({ exposureSpanId }) => exposureSpanId === undefined ? [] : [exposureSpanId]) : [],
      slicePins: pinned ? fragments.flatMap(({ slicePin }) => slicePin === undefined ? [] : [slicePin]) : [],
      byteSpans: byteSpans(passage, fragments),
      rootId: passage.rootId, sourceVersion: passage.sourceVersion, contentDigest: passage.contentDigest,
      sourceTime: passage.sourceTime, recordedAt: passage.recordedAt, eventDate: passage.eventDate,
      sourceDisclosure: passage.sourceDisclosure
    });
    if (text.length > 0) {
      context += separator + header + text;
      deliveredTexts.push(text);
    }
  }
  const clipped = exposures.some((entry) => entry.clipped);
  const replayVerified = verifyContextReplay(context, cap, ordered, exposures, deliveredTexts);
  return { context, exposures, clipped, deliveredTexts, replayVerified };
}

export function buildQaAnswerContext(delivered: readonly QaDeliveredCandidate[]): string {
  return buildQaAnswerContextReceipt(delivered).context;
}
