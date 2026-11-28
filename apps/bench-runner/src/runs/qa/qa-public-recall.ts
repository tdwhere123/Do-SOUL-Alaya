/** Public recall-row readers for QA delivery and task-evidence grounding. */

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

export function extractRowFragments(row: Record<string, unknown>): readonly PublicRowFragment[] {
  if (row.payload_available === false) return [];
  const typedFragments = collectTypedFragments(row.fragments);
  if (typedFragments.length > 0) return typedFragments;
  const out: PublicRowFragment[] = [];
  const preview = typeof row.content_preview === "string" && row.content_preview !== OMITTED_PAYLOAD_MARKER
    ? row.content_preview
    : "";
  if (preview.length > 0) {
    const startByte = targetSpanStartByte(row);
    out.push({ startByte, endByte: startByte + byteLen(preview), text: preview });
  }
  for (const extra of collectExtraFragments(row.extra_fragments)) {
    out.push(extra);
  }
  if (out.length === 0 && typeof row.text === "string" && row.text.length > 0) {
    out.push({ startByte: 0, endByte: byteLen(row.text), text: row.text });
  }
  return out;
}

export function publicRecallContentText(row: Record<string, unknown>): string {
  if (row.payload_available === false) return "";
  const fragments = extractRowFragments(row);
  if (fragments.length > 0) return fragments.map((frag) => frag.text).join("\n");
  const untypedExtras = collectUntypedFragmentTexts(row.extra_fragments);
  const preview = typeof row.content_preview === "string" && row.content_preview !== OMITTED_PAYLOAD_MARKER
    ? row.content_preview
    : "";
  if (preview.length === 0 && untypedExtras.length === 0) {
    return typeof row.text === "string" ? row.text : "";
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

function targetSpanStartByte(row: Record<string, unknown>): number {
  const target = sourceTargetOf(row);
  const span = asPublicRecord(target?.span);
  const start = span?.content_start;
  return typeof start === "number" && Number.isSafeInteger(start) && start >= 0 ? start : 0;
}

function collectTypedFragments(value: unknown): PublicRowFragment[] {
  const out: PublicRowFragment[] = [];
  for (const record of collectRecordArray(value)) {
    const text = typeof record.text === "string" && record.text.length > 0 ? record.text : undefined;
    if (text === undefined) continue;
    const start = typeof record.start_byte === "number" && Number.isSafeInteger(record.start_byte) && record.start_byte >= 0
      ? record.start_byte
      : 0;
    const len = byteLen(text);
    const end = typeof record.end_byte === "number" && record.end_byte - start === len
      ? record.end_byte
      : start + len;
    const role = typeof record.recorded_role === "string" && record.recorded_role.length > 0 ? record.recorded_role : undefined;
    out.push({ startByte: start, endByte: end, text, ...(role === undefined ? {} : { recordedRole: role }) });
  }
  return out;
}

function collectExtraFragments(value: unknown): PublicRowFragment[] {
  const out: PublicRowFragment[] = [];
  let syntheticOffset = 1_000_000;
  for (const item of Array.isArray(value) ? value : []) {
    if (typeof item === "string" && item.length > 0) {
      const len = byteLen(item);
      out.push({ startByte: syntheticOffset, endByte: syntheticOffset + len, text: item });
      syntheticOffset += len + 1;
      continue;
    }
    const record = asPublicRecord(item);
    if (record === undefined || typeof record.text !== "string" || record.text.length === 0) continue;
    const len = byteLen(record.text);
    const hasStart = typeof record.start_byte === "number" && Number.isSafeInteger(record.start_byte) && record.start_byte >= 0;
    const start = hasStart ? (record.start_byte as number) : syntheticOffset;
    const end = start + len;
    if (!hasStart) syntheticOffset = end + 1;
    out.push({ startByte: start, endByte: end, text: record.text });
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
