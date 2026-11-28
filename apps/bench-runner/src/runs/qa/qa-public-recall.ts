/** Public recall-row readers for QA delivery and task-evidence grounding. */
import { normalizePublicQaPassages, type QaPublicPassage } from "./qa-answer-context.js";
import type { QaDeliveredCandidate } from "./qa-harness.js";

const OMITTED_PAYLOAD_MARKER = "[source payload omitted]";

function byteLen(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

export interface PublicRowFragment {
  readonly startByte: number;
  readonly endByte: number;
  readonly text: string;
  readonly recordedRole?: string;
}

export function asPublicRecord(value: unknown): Record<string, unknown> | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

/** Reader-facing fragments (including unpositioned extras/text fallback). */
export function extractRowFragments(row: Record<string, unknown>): readonly PublicRowFragment[] {
  if (row.payload_available === false) return [];
  const typedFragments = collectTypedFragments(row.fragments, false);
  if (typedFragments.length > 0) return typedFragments;
  const out: PublicRowFragment[] = [];
  const preview = readablePreviewText(row.content_preview);
  if (preview.length > 0) {
    const startByte = targetSpanStartByte(row);
    out.push({ startByte, endByte: startByte + byteLen(preview), text: preview });
  }
  for (const extra of collectExtraFragments(row.extra_fragments, false)) {
    out.push(extra);
  }
  if (out.length === 0 && typeof row.text === "string" && row.text.length > 0) {
    out.push({ startByte: 0, endByte: byteLen(row.text), text: row.text });
  }
  return out;
}

/** Verifiable-coordinate-only fragments for HostSpanCatalog issuance (never synthetic offsets). */
export function extractVerifiableRowFragments(row: Record<string, unknown>): readonly PublicRowFragment[] {
  if (row.payload_available === false) return [];
  const typedFragments = collectTypedFragments(row.fragments, true);
  if (typedFragments.length > 0) return typedFragments;
  const out: PublicRowFragment[] = [];
  const preview = readablePreviewText(row.content_preview);
  const explicitStart = explicitTargetSpanStartByte(row);
  if (preview.length > 0 && explicitStart !== undefined) {
    const role = rowSpeakerAttribution(row);
    out.push({
      startByte: explicitStart,
      endByte: explicitStart + byteLen(preview),
      text: preview,
      ...(role === undefined ? {} : { recordedRole: role })
    });
  }
  for (const extra of collectExtraFragments(row.extra_fragments, true)) {
    out.push(extra);
  }
  return out;
}

export function publicRecallContentText(row: Record<string, unknown>): string {
  if (row.payload_available === false) return "";
  const fragments = extractRowFragments(row);
  if (fragments.length > 0) return fragments.map((frag) => frag.text).join("\n");
  const untypedExtras = collectUntypedFragmentTexts(row.extra_fragments);
  const preview = readablePreviewText(row.content_preview);
  if (preview.length === 0 && untypedExtras.length === 0) {
    if (typeof row.text === "string") return row.text;
    if (typeof row.excerpt === "string") return row.excerpt;
    if (typeof row.gist === "string") return row.gist;
    return "";
  }
  if (preview.length === 0) return untypedExtras.join("\n");
  return untypedExtras.length === 0 ? preview : `${preview}\n${untypedExtras.join("\n")}`;
}

export function collectPublicRecallRows(recall: unknown): readonly Record<string, unknown>[] {
  const record = asPublicRecord(recall);
  if (record === undefined) return [];
  const items = collectPassageRows(record.items);
  if (items.length > 0) return items;
  const passage = collectPassageRows(record.passage);
  if (passage.length > 0) return passage;
  const results = collectRecordArray(record.results);
  if (results.length > 0) return results;
  const index = asPublicRecord(record.index);
  return index === undefined ? [] : collectRecordArray(index.entries);
}

/** Normalize both full/ordinary (`content` + `adjacent_context`) and `passage` (`item` + `adjacent`) open_pointer responses. */
export function collectOpenPointerRows(openResp: unknown): readonly Record<string, unknown>[] {
  const record = asPublicRecord(openResp);
  if (record === undefined) return [];
  if (record.response_view === "passage" || asPublicRecord(record.item) !== undefined) {
    return collectPassageOpenPointerRows(record);
  }
  const content = asPublicRecord(record.content);
  if (content === undefined) return [];
  const rows: Record<string, unknown>[] = [];
  const topTarget = asPublicRecord(record.target);
  const contentSpan = asPublicRecord(content.span);
  const mergedTarget: Record<string, unknown> | undefined = topTarget !== undefined
    ? { ...topTarget, ...(contentSpan === undefined ? {} : { span: contentSpan }) }
    : undefined;
  const text = firstNonEmptyString([content.content, content.excerpt, content.gist]) ?? "";
  const objectKind = firstNonEmptyString([content.object_kind, record.object_kind]) ??
    (mergedTarget !== undefined ? "source_evidence" : "memory_entry");
  const objectId = firstNonEmptyString([record.object_id, content.object_id, topTarget?.root_id]) ?? "";
  const available = text.length > 0 && text !== OMITTED_PAYLOAD_MARKER;
  rows.push({
    ...(objectId.length > 0 ? { object_id: objectId } : {}),
    object_kind: objectKind,
    content_preview: available ? text : "",
    payload_available: available,
    ...(mergedTarget === undefined ? {} : { target: mergedTarget }),
    ...(content.source_disclosure === undefined ? {} : { source_disclosure: content.source_disclosure }),
    ...(content.source_time === undefined ? {} : { source_time: content.source_time }),
    ...copyAttributionFields(content, record)
  });
  for (const adj of collectRecordArray(record.adjacent_context)) {
    const adjTarget = asPublicRecord(adj.target);
    const adjSpan = asPublicRecord(adj.span);
    const target: Record<string, unknown> | undefined = adjTarget !== undefined
      ? { ...adjTarget, ...(adjSpan === undefined ? {} : { span: adjSpan }) }
      : undefined;
    const adjText = typeof adj.content === "string" ? adj.content : "";
    const adjAvailable = adjText.length > 0 && adjText !== OMITTED_PAYLOAD_MARKER;
    const adjRootId = firstNonEmptyString([adjTarget?.root_id]);
    rows.push({
      ...(adjRootId === undefined ? {} : { object_id: adjRootId }),
      object_kind: "source_evidence",
      content_preview: adjAvailable ? adjText : "",
      payload_available: adjAvailable,
      ...(target === undefined ? {} : { target }),
      ...(adj.source_disclosure === undefined ? {} : { source_disclosure: adj.source_disclosure }),
      ...(adj.source_time === undefined ? {} : { source_time: adj.source_time }),
      ...(adj.relation === undefined ? {} : { relation: adj.relation }),
      ...(adj.step === undefined ? {} : { step: adj.step }),
      ...copyAttributionFields(adj, record)
    });
  }
  return rows;
}

/** Normalize either a `soul.recall` or `soul.open_pointer` response into public rows. */
export function collectResponseRows(response: unknown): readonly Record<string, unknown>[] {
  const record = asPublicRecord(response);
  if (record === undefined) return [];
  if (asPublicRecord(record.content) !== undefined || asPublicRecord(record.item) !== undefined) {
    return collectOpenPointerRows(record);
  }
  return collectPublicRecallRows(record);
}

/** Build cumulative deduplicated passages: `finalRecall` first, then uncovered `(root_id, byte_interval)` slices. */
export function mergeDeliveredPassages(
  finalRecall: unknown,
  accumulatedRecalls: readonly unknown[] = []
): QaDeliveredCandidate[] {
  const coveredByRoot = new Map<string, Array<{ start: number; end: number }>>();
  const seenFallback = new Set<string>();
  const merged: QaDeliveredCandidate[] = [];
  const sources = [finalRecall, ...accumulatedRecalls];

  for (const [respIdx, resp] of sources.entries()) {
    const isPrimary = respIdx === 0;
    const rows = collectResponseRows(resp);
    if (rows.length === 0) continue;
    const rawPassages = rows.map((row, index) => toQaPublicPassage(row, index));
    const normalized = normalizePublicQaPassages(rawPassages);
    for (let i = 0; i < rows.length; i += 1) {
      const candidate = normalized[i]!;
      if (candidate.content.trim().length === 0) continue;
      const row = rows[i]!;
      const target = sourceTargetOf(row);
      const rootId = typeof target?.root_id === "string" && target.root_id.length > 0 ? target.root_id : undefined;
      const intervals = verifiableRowIntervals(row, target);
      if (rootId !== undefined && intervals.length > 0) {
        const covered = coveredByRoot.get(rootId) ?? [];
        if (intervals.every((iv) => isIntervalCovered(covered, iv))) continue;
        coveredByRoot.set(rootId, coalesceIntervals([...covered, ...intervals]));
      } else {
        const fallbackKey = `${candidate.objectId}\0${candidate.eventDate ?? ""}\0${candidate.content.trim()}`;
        if (seenFallback.has(fallbackKey)) continue;
        seenFallback.add(fallbackKey);
      }
      merged.push(isPrimary ? candidate : { ...candidate, sourceRank: merged.length + 1 });
    }
  }
  return merged;
}

export function recallOffersTaskEvidenceSurface(recall: unknown): boolean {
  const record = asPublicRecord(recall);
  if (record === undefined) return false;
  if (collectDirectoryRows(record).length > 0) return true;
  return [
    ...collectPublicRecallRows(record),
    ...collectRecordArray(asPublicRecord(record.index)?.entries)
  ].some(rowHasSourceEvidencePin);
}

export function collectDirectoryRows(recall: unknown): readonly Record<string, unknown>[] {
  const record = asPublicRecord(recall);
  if (record === undefined) return [];
  const members = collectRecordArray(record.member_index);
  if (members.length > 0) return members;
  return collectRecordArray(record.directory);
}

export function rowHasSourceEvidencePin(row: Record<string, unknown>): boolean {
  const target = sourceTargetOf(row);
  return target !== undefined && rowHasPinFields(target);
}

export function sourceTargetOf(row: Record<string, unknown>): Record<string, unknown> | undefined {
  const direct = asPublicRecord(row.target);
  if (direct !== undefined && (direct.kind === "source_evidence" || rowHasPinFields(direct))) {
    return direct;
  }
  const open = asPublicRecord(row.source_target);
  return open !== undefined && rowHasPinFields(open) ? open : undefined;
}

function collectPassageOpenPointerRows(record: Record<string, unknown>): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = [];
  const deliveryId = typeof record.delivery_id === "string" ? record.delivery_id : undefined;
  const topLabel = typeof record.label === "string" ? record.label : undefined;
  const item = asPublicRecord(record.item);
  if (item !== undefined) {
    rows.push(normalizePassageRow({
      ...item,
      ...(deliveryId === undefined ? {} : { delivery_id: deliveryId }),
      ...(item.label === undefined && topLabel !== undefined ? { label: topLabel } : {})
    }));
  }
  for (const adj of collectRecordArray(record.adjacent)) {
    const passage = asPublicRecord(adj.passage);
    if (passage === undefined) continue;
    const adjDelivery = typeof adj.delivery_id === "string" ? adj.delivery_id : deliveryId;
    const adjLabel = typeof adj.label === "string" ? adj.label : undefined;
    rows.push(normalizePassageRow({
      ...passage,
      ...(adjDelivery === undefined ? {} : { delivery_id: adjDelivery }),
      ...(passage.label === undefined && adjLabel !== undefined ? { label: adjLabel } : {}),
      ...(adj.relation === undefined ? {} : { relation: adj.relation }),
      ...(adj.step === undefined ? {} : { step: adj.step })
    }));
  }
  return rows;
}

function toQaPublicPassage(row: Record<string, unknown>, index: number): QaPublicPassage {
  const target = sourceTargetOf(row);
  const objectKind = validObjectKind(row.object_kind);
  const sessionId = firstNonEmptyString([row.source_id, target?.source_id, row.session_id]);
  const speaker = rowSpeakerAttribution(row);
  return {
    objectId: publicObjectId(row, target) || `passage-${index + 1}`,
    ...(objectKind === undefined ? {} : { objectKind }),
    content: publicRecallContentText(row),
    sourceRank: index + 1,
    ...(sessionId === undefined ? {} : { sessionId }),
    ...(speaker === undefined ? {} : { speaker }),
    ...(row.source_time === undefined ? {} : { source_time: row.source_time as QaDeliveredCandidate["source_time"] }),
    ...(row.source_disclosure === undefined ? {} : { source_disclosure: row.source_disclosure }),
    ...(row.recorded_at === undefined ? {} : { recorded_at: row.recorded_at as string | null })
  };
}

function verifiableRowIntervals(
  row: Record<string, unknown>,
  target: Record<string, unknown> | undefined
): { start: number; end: number }[] {
  const frags = extractVerifiableRowFragments(row);
  if (frags.length > 0) return frags.map((f) => ({ start: f.startByte, end: f.endByte }));
  const span = asPublicRecord(target?.span);
  if (
    typeof span?.content_start === "number" && Number.isSafeInteger(span.content_start) && span.content_start >= 0 &&
    typeof span?.content_end === "number" && Number.isSafeInteger(span.content_end) && span.content_end > span.content_start
  ) {
    return [{ start: span.content_start, end: span.content_end }];
  }
  return [];
}

function isIntervalCovered(
  covered: readonly { start: number; end: number }[],
  iv: { start: number; end: number }
): boolean {
  return covered.some((c) => c.start <= iv.start && iv.end <= c.end);
}

function coalesceIntervals(intervals: { start: number; end: number }[]): { start: number; end: number }[] {
  if (intervals.length <= 1) return intervals;
  const sorted = [...intervals].sort((a, b) => a.start - b.start || a.end - b.end);
  const out: { start: number; end: number }[] = [sorted[0]!];
  for (let i = 1; i < sorted.length; i += 1) {
    const curr = sorted[i]!;
    const last = out[out.length - 1]!;
    if (curr.start <= last.end) {
      last.end = Math.max(last.end, curr.end);
    } else {
      out.push({ start: curr.start, end: curr.end });
    }
  }
  return out;
}

function readablePreviewText(value: unknown): string {
  return typeof value === "string" && value !== OMITTED_PAYLOAD_MARKER ? value : "";
}

function explicitTargetSpanStartByte(row: Record<string, unknown>): number | undefined {
  const target = sourceTargetOf(row);
  const span = asPublicRecord(target?.span);
  const start = span?.content_start;
  return typeof start === "number" && Number.isSafeInteger(start) && start >= 0 ? start : undefined;
}

function targetSpanStartByte(row: Record<string, unknown>): number {
  return explicitTargetSpanStartByte(row) ?? 0;
}

function collectTypedFragments(value: unknown, requireExplicitStart: boolean): PublicRowFragment[] {
  const out: PublicRowFragment[] = [];
  for (const record of collectRecordArray(value)) {
    const text = typeof record.text === "string" && record.text.length > 0 ? record.text : undefined;
    if (text === undefined) continue;
    const hasStart = typeof record.start_byte === "number" && Number.isSafeInteger(record.start_byte) && record.start_byte >= 0;
    if (requireExplicitStart && !hasStart) continue;
    const start = hasStart ? (record.start_byte as number) : 0;
    const len = byteLen(text);
    const end = typeof record.end_byte === "number" && record.end_byte - start === len
      ? record.end_byte
      : start + len;
    const role = typeof record.recorded_role === "string" && record.recorded_role.length > 0 ? record.recorded_role : undefined;
    out.push({ startByte: start, endByte: end, text, ...(role === undefined ? {} : { recordedRole: role }) });
  }
  return out;
}

function collectExtraFragments(value: unknown, requireExplicitStart: boolean): PublicRowFragment[] {
  const out: PublicRowFragment[] = [];
  let syntheticOffset = 1_000_000;
  for (const item of Array.isArray(value) ? value : []) {
    if (typeof item === "string" && item.length > 0) {
      if (requireExplicitStart) continue;
      const len = byteLen(item);
      out.push({ startByte: syntheticOffset, endByte: syntheticOffset + len, text: item });
      syntheticOffset += len + 1;
      continue;
    }
    const record = asPublicRecord(item);
    if (record === undefined || typeof record.text !== "string" || record.text.length === 0) continue;
    const len = byteLen(record.text);
    const hasStart = typeof record.start_byte === "number" && Number.isSafeInteger(record.start_byte) && record.start_byte >= 0;
    if (requireExplicitStart && !hasStart) continue;
    const start = hasStart ? (record.start_byte as number) : syntheticOffset;
    const end = start + len;
    if (!hasStart) syntheticOffset = end + 1;
    const role = typeof record.recorded_role === "string" && record.recorded_role.length > 0 ? record.recorded_role : undefined;
    out.push({ startByte: start, endByte: end, text: record.text, ...(role === undefined ? {} : { recordedRole: role }) });
  }
  return out;
}

function collectUntypedFragmentTexts(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item === "string" && item.length > 0) return [item];
    const record = asPublicRecord(item);
    return typeof record?.text === "string" && record.text.length > 0 ? [record.text] : [];
  });
}

function collectRecordArray(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const record = asPublicRecord(item);
    return record === undefined ? [] : [record];
  });
}

function collectPassageRows(value: unknown): Record<string, unknown>[] {
  return collectRecordArray(value).map(normalizePassageRow);
}

function normalizePassageRow(item: Record<string, unknown>): Record<string, unknown> {
  const target = sourceTargetOf(item);
  const content = publicRecallContentText(item);
  const objectId = publicObjectId(item, target);
  const kind = item.kind === "source_passage" || target !== undefined
    ? "source_evidence"
    : typeof item.object_kind === "string" ? item.object_kind : item.kind;
  return {
    ...item,
    object_id: objectId,
    object_kind: kind,
    content_preview: content,
    ...(target === undefined ? {} : { target: { kind: "source_evidence", ...target } })
  };
}

function publicObjectId(
  row: Record<string, unknown>,
  target: Record<string, unknown> | undefined
): string {
  if (typeof row.object_id === "string" && row.object_id.length > 0) return row.object_id;
  if (typeof target?.root_id === "string" && target.root_id.length > 0) return target.root_id;
  if (typeof row.label === "string" && row.label.length > 0) return row.label;
  return "";
}

function rowHasPinFields(target: Record<string, unknown>): boolean {
  return typeof target.root_id === "string" &&
    typeof target.source_version === "string" &&
    typeof target.content_digest === "string";
}

function rowSpeakerAttribution(row: Record<string, unknown>): string | undefined {
  const direct = firstNonEmptyString([row.speaker, row.recorded_role]);
  if (direct !== undefined) return direct;
  const roles = new Set<string>();
  for (const frag of collectRecordArray(row.fragments)) {
    if (typeof frag.recorded_role === "string" && frag.recorded_role.trim().length > 0) {
      roles.add(frag.recorded_role.trim());
    }
  }
  return roles.size === 1 ? [...roles][0] : undefined;
}

function validObjectKind(kind: unknown): QaDeliveredCandidate["objectKind"] | undefined {
  if (
    kind === "memory_entry" ||
    kind === "synthesis_capsule" ||
    kind === "evidence_capsule" ||
    kind === "source_evidence"
  ) {
    return kind;
  }
  return undefined;
}

function copyAttributionFields(primary: Record<string, unknown>, fallback: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of ["recorded_role", "speaker", "source_id", "delivery_id", "label"] as const) {
    const val = firstNonEmptyString([primary[key], fallback[key]]);
    if (val !== undefined) out[key] = val;
  }
  return out;
}

function firstNonEmptyString(values: readonly unknown[]): string | undefined {
  for (const v of values) {
    if (typeof v === "string" && v.trim().length > 0) return v.trim();
  }
  return undefined;
}
