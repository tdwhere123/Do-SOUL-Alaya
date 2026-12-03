import {
  decodePageSourceDisclosure,
  normalizeObservationInstantToUtc,
  sourceDisclosure,
  type SourceDisclosure
} from "@do-soul/alaya-protocol";

export interface QaDeliveredCandidate {
  readonly objectId: string;
  readonly objectKind?: "memory_entry" | "synthesis_capsule" | "evidence_capsule" | "source_evidence";
  readonly content: string;
  readonly eventDate?: string;
  readonly recordedAt?: string;
  readonly speaker?: string | null;
  readonly sessionId?: string | null;
  readonly sourceId?: string;
  readonly rootId?: string;
  readonly sourceRank?: number;
  readonly turnIndex?: number;
  readonly deliveryId?: string;
  readonly label?: string;
  readonly isTruncated?: boolean;
  readonly byteSpan?: readonly [start: number, end: number];
}

interface DirectoryEntry {
  readonly label: string;
  readonly line: string;
  readonly recordedAt: string | undefined;
  readonly speaker: string | undefined;
}

export function asPublicRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(asPublicRecord).filter((row) => row !== undefined) : [];
}

function firstText(...values: unknown[]): string | undefined {
  return values.find((value): value is string => typeof value === "string" && value.trim().length > 0);
}

function payload(text: unknown): string | undefined {
  return text === "[source payload omitted]" ? undefined : firstText(text);
}

function passageText(row: Record<string, unknown>, fragments: Record<string, unknown>[]): string {
  if (row.payload_available === false) return "";
  if (fragments.length > 0) return fragments.map((fragment) => payload(fragment.text) ?? "").join("\n");
  const main = payload(row.content) ?? payload(row.content_preview) ?? payload(row.text);
  const extras = Array.isArray(row.extra_fragments)
    ? row.extra_fragments.map((extra) => payload(asPublicRecord(extra)?.text ?? extra))
    : [];
  return [main ?? payload(row.excerpt) ?? payload(row.gist), ...extras].filter(Boolean).join("\n");
}

function recordedTime(sourceTime: unknown, legacyTime: unknown): string | undefined {
  const time = asPublicRecord(sourceTime);
  if (time?.kind === "known") return firstText(time.at);
  return time?.kind === "unknown" ? undefined : firstText(legacyTime);
}

function byteSpan(start: unknown, end: unknown): QaDeliveredCandidate["byteSpan"] {
  return typeof start === "number" && Number.isSafeInteger(start) && start >= 0 &&
    typeof end === "number" && Number.isSafeInteger(end) && end > start ? [start, end] : undefined;
}

function objectKind(value: unknown): QaDeliveredCandidate["objectKind"] {
  return value === "memory_entry" || value === "synthesis_capsule" ||
    value === "evidence_capsule" || value === "source_evidence" ? value : undefined;
}

const DIALOGUE_SPEAKER_RE = /^User:\s*([^\s:]{1,24}):\s/u;
const GENERIC_ROLE_RE = /^(?:user|assistant|system)$/iu;

function inferDialogueSpeaker(content: string, currentSpeaker: string | undefined): string | undefined {
  if (currentSpeaker !== undefined && !GENERIC_ROLE_RE.test(currentSpeaker.trim())) return currentSpeaker;
  const candidate = DIALOGUE_SPEAKER_RE.exec(content.trimStart())?.[1]?.trim();
  if (candidate !== undefined && !GENERIC_ROLE_RE.test(candidate)) return candidate;
  return currentSpeaker;
}

function readPassage(
  row: Record<string, unknown>, index: number, sourceTime: unknown, deliveryId?: string,
  label?: string, directorySpeaker?: string
): QaDeliveredCandidate {
  const target = asPublicRecord(row.source_target ?? row.target);
  const span = asPublicRecord(row.span ?? target?.span);
  const fragments = records(row.fragments);
  const roles = new Set(fragments.map((fragment) => firstText(fragment.recorded_role)).filter(Boolean));
  const content = passageText(row, fragments);
  const rawSpeaker = firstText(row.speaker, row.recorded_role, roles.size === 1 ? [...roles][0] : undefined, directorySpeaker);
  const speaker = inferDialogueSpeaker(content, rawSpeaker);
  const recordedAt = recordedTime(row.source_time ?? sourceTime, row.recorded_at);
  const sourceId = firstText(row.source_id, target?.source_id);
  const alias = firstText(asPublicRecord(row.continuity)?.session_alias);
  const sessionId = firstText(row.session_id, sourceId) ?? (alias === undefined ? undefined : `${deliveryId ?? ""}:${alias}`);
  const rootId = firstText(row.root_id, target?.root_id);
  const extent = fragments.length === 1
    ? byteSpan(fragments[0]!.start_byte, fragments[0]!.end_byte)
    : fragments.length === 0 ? byteSpan(span?.content_start, span?.content_end) : undefined;
  const kind = objectKind(row.object_kind ?? (row.kind === "source_passage" || rootId !== undefined
    ? "source_evidence" : row.kind ?? target?.kind ?? "memory_entry"));
  return {
    objectId: firstText(row.object_id, target?.object_id, rootId) ?? `${deliveryId ?? "passage"}:${label ?? index + 1}`,
    objectKind: kind, content, sourceRank: typeof row.rank === "number" ? row.rank : index + 1,
    recordedAt, eventDate: firstText(row.event_date) ?? recordedAt, speaker, rootId, sourceId, sessionId,
    deliveryId, label, byteSpan: extent,
    turnIndex: typeof row.turn_index === "number" ? row.turn_index : undefined,
    isTruncated: row.content_complete === false || span?.content_complete === false ||
      asPublicRecord(row.coverage)?.more_after === true || asPublicRecord(row.coverage)?.more_before === true
  };
}

// Full recall pages can share protocol disclosure fields through a page delta.
function pageTimes(slots: readonly unknown[]): (unknown | undefined)[] {
  let anchor: SourceDisclosure | undefined;
  return slots.map((slot) => {
    if (slot === undefined || slot === null) return undefined;
    try {
      const decoded = decodePageSourceDisclosure(slot as Parameters<typeof decodePageSourceDisclosure>[0], anchor);
      if (Array.isArray(slot)) anchor ??= decoded;
      return sourceDisclosure(decoded).source_time;
    } catch {
      return undefined;
    }
  });
}

export function normalizeArchivedQaPassages<T extends QaDeliveredCandidate>(rows: readonly (T & {
  readonly source_time?: unknown; readonly source_disclosure?: unknown; readonly recorded_at?: string | null;
})[]): T[] {
  const times = pageTimes(rows.map((row) => row.source_disclosure));
  return rows.map((row, index) => ({
    ...row, recordedAt: row.recordedAt ?? row.eventDate ?? recordedTime(row.source_time ?? times[index], row.recorded_at)
  }));
}

export function collectPublicQaEvidence(response: unknown) {
  const page = asPublicRecord(response) ?? {};
  const deliveryId = firstText(page.delivery_id);
  const index = records(asPublicRecord(page.index)?.entries);
  const directoryByLabel = new Map<string, DirectoryEntry>();
  const attribution = asPublicRecord(page.directory_attribution_by_label);
  for (const entry of [...records(page.member_index), ...records(page.directory)]) {
    const label = firstText(entry.label);
    const line = firstText(entry.line);
    if (label === undefined || line === undefined) continue;
    const role = asPublicRecord(entry.attribution ?? attribution?.[label])?.recorded_role;
    directoryByLabel.set(label, { label, line, recordedAt: firstText(entry.recorded_at, entry.date), speaker: firstText(entry.speaker, role) });
  }
  const rows = [page.items, page.passage, page.results].map(records).find((entries) => entries.length > 0) ?? [];
  const times = pageTimes(rows.map((row) => row.source_disclosure));
  const rankedPointers = rows.map((row, rank) => {
    const label = firstText(row.label, index[rank]?.label);
    return readPassage(row, rank, times[rank], firstText(row.delivery_id, deliveryId), label,
      label === undefined ? undefined : directoryByLabel.get(label)?.speaker);
  });
  const passages = rankedPointers.filter((passage) => passage.content.trim().length > 0);
  const readLabels = new Set(passages.map((passage) => passage.label));
  const directory = [...directoryByLabel.values()].filter((entry) => !readLabels.has(entry.label));
  return { deliveryId, passages, directory, rankedPointers };
}

export function collectOpenedQaPassages(response: unknown, deliveryId: string, label: string) {
  const result = asPublicRecord(response) ?? {};
  const item = asPublicRecord(result.item);
  const content = asPublicRecord(result.content);
  const focal = item ?? (content === undefined ? undefined : { ...result, ...content });
  const neighbors = item === undefined ? records(result.adjacent_context) : records(result.adjacent);
  const rows = focal === undefined ? neighbors : [focal, ...neighbors];
  const times = pageTimes(rows.map((row) => row.source_disclosure));
  const passage = focal === undefined ? undefined : readPassage(focal, 0, times[0], deliveryId, label);
  const adjacent = neighbors.map((row, index) => ({
    offset: row.relation === "prev_round_in_session" ? -Number(row.step) : Number(row.step),
    passage: readPassage(asPublicRecord(row.passage) ?? row, index, times[index + Number(focal !== undefined)],
      firstText(row.delivery_id), firstText(row.label))
  })).filter((row) => row.passage.content.trim().length > 0).sort((a, b) => a.offset - b.offset);
  return { passage: passage?.content.trim() ? passage : undefined, adjacent };
}

function recordedKey(passage: QaDeliveredCandidate): string | undefined {
  const raw = passage.recordedAt ?? passage.eventDate;
  const iso = raw === undefined ? undefined : normalizeObservationInstantToUtc(raw);
  return iso === undefined ? raw : new Date(iso).toISOString();
}

function normalized(text: string): string {
  return text.normalize("NFC").replace(/\s+/gu, " ").trim();
}

export function deduplicateQaPassages<T extends QaDeliveredCandidate>(passages: readonly T[]): T[] {
  const unique: { passage: T; text: string; date: string | undefined }[] = [];
  for (const passage of passages) {
    const text = normalized(passage.content);
    if (text.length === 0) continue;
    const date = recordedKey(passage);
    const redundant: number[] = [];
    let covered = false;
    for (const [index, other] of unique.entries()) {
      if (other.date !== date || other.passage.speaker !== passage.speaker) continue;
      const sameRoot = passage.rootId !== undefined && passage.rootId === other.passage.rootId;
      const a = passage.byteSpan;
      const b = other.passage.byteSpan;
      const sameSpan = sameRoot && a !== undefined && b !== undefined && a[0] === b[0] && a[1] === b[1];
      const sameContext = sameRoot || (date !== undefined && passage.sessionId === other.passage.sessionId);
      const canCompareSubstrings = sameContext || (date !== undefined && Math.min(text.length, other.text.length) >= 40);
      if (sameSpan || text === other.text || (canCompareSubstrings && other.text.includes(text))) {
        if (other.text.length >= text.length) {
          covered = true;
          break;
        }
        redundant.push(index);
      } else if (canCompareSubstrings && text.includes(other.text)) {
        redundant.push(index);
      }
    }
    if (covered) continue;
    for (const index of redundant.reverse()) unique.splice(index, 1);
    unique.splice(redundant.at(-1) ?? unique.length, 0, { passage, text, date });
  }
  return unique.map(({ passage }) => passage);
}
