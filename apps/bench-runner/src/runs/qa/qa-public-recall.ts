/** Public recall-row readers for QA delivery and task-evidence grounding. */

export function asPublicRecord(value: unknown): Record<string, unknown> | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function extraFragmentTexts(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return [];
  const texts: string[] = [];
  for (const item of value) {
    const text = fragmentText(item);
    if (text !== undefined) texts.push(text);
  }
  return texts;
}

export function publicRecallContentText(row: Record<string, unknown>): string {
  const preview = typeof row.content_preview === "string" ? row.content_preview : "";
  const fragmentJoin = extraFragmentTexts(row.fragments);
  const extraJoin = extraFragmentTexts(row.extra_fragments);
  const extras = [...fragmentJoin, ...extraJoin];
  if (preview.length === 0 && extras.length === 0) {
    return typeof row.text === "string" ? row.text : "";
  }
  if (preview.length === 0) return extras.join("\n");
  return extras.length === 0 ? preview : `${preview}\n${extras.join("\n")}`;
}

export function collectPublicRecallRows(recall: unknown): readonly Record<string, unknown>[] {
  const record = asPublicRecord(recall);
  if (record === undefined) return [];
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
  if (target === undefined) return false;
  return typeof target.root_id === "string" &&
    typeof target.source_version === "string" &&
    typeof target.content_digest === "string";
}

export function sourceTargetOf(row: Record<string, unknown>): Record<string, unknown> | undefined {
  const direct = asPublicRecord(row.target);
  if (direct !== undefined && (direct.kind === "source_evidence" || rowHasPinFields(direct))) {
    return direct;
  }
  const open = asPublicRecord(row.source_target);
  return open !== undefined && rowHasPinFields(open) ? open : undefined;
}

function fragmentText(value: unknown): string | undefined {
  if (typeof value === "string" && value.length > 0) return value;
  const record = asPublicRecord(value);
  if (record === undefined || typeof record.text !== "string" || record.text.length === 0) {
    return undefined;
  }
  return record.text;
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
  return "";
}

function rowHasPinFields(target: Record<string, unknown>): boolean {
  return typeof target.root_id === "string" &&
    typeof target.source_version === "string" &&
    typeof target.content_digest === "string";
}
