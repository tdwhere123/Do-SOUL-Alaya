import { SourceRepresentationSchema, SourceScopeClassSchema, sourceProjectionDependenciesAvailable,
  type SourceProjectionDependencyState, type SourceRecordIdentity } from "@do-soul/alaya-protocol";
import type { StorageDatabase } from "../../sqlite/db.js";
import { RETAINED_SOURCE_READ_RESERVATION } from "./retained-source-chunks.js";

export const SOURCE_RECORD_METADATA_BYTE_MAX = 7864;
export const SOURCE_RECORD_METADATA_COLUMNS = ["record_id", "workspace_id", "source_id", "source_version", "content_digest",
  "evidence_object_id", "recorded_at", "event_time", "valid_from", "valid_to", "operator_id", "speaker", "scope_class",
  "attribution_context_json", "source_representation_json", "host_structure_json"] as const;
export const CURRENT_SOURCE_RECORD_ORDER = "alaya_utc_order_key(source_records.recorded_at) DESC, source_records.record_id DESC";

/** Shared SQLite availability columns enforcing erase barriers and dependency quarantine on a source_records row. */
export function sourceRecordEraseAndQuarantineColumnsSql(tableAlias = "source_records"): string {
  return `EXISTS(
    SELECT 1 FROM projection_erase_barriers b
    WHERE b.workspace_id = ${tableAlias}.workspace_id
      AND b.subject_kind = 'source_record' AND b.subject_id = ${tableAlias}.record_id
  ) AS erased,
  EXISTS(
    SELECT 1 FROM privacy_current_quarantine q
    WHERE q.workspace_id = ${tableAlias}.workspace_id
      AND q.object_kind = 'source_record' AND q.object_id = ${tableAlias}.record_id
  ) AS quarantined`;
}

export type SourceRecordReadAllowance = Readonly<{
  workLimit?: number;
  nativeByteLimit?: number;
  baseByteReservation?: number;
}>;
// Max raw bytes per dependency lookup: 5 bounded BLOB-cast columns (71+256+32+512+71 = 942 B) + 64 B framing = 1,006 B <= 1,024 B.
export const SOURCE_DEPENDENCY_METADATA_RESERVATION = 1024;
const DEPENDENCY_ROW_FIXED_BYTES = 64;
const DEPENDENCY_REPRESENTATION_BYTE_MAX = 512;
const UTF8_STRICT = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function decodeStrictBlob(value: unknown): string | null {
  if (value === null) return null;
  if (value instanceof Uint8Array) return UTF8_STRICT.decode(value);
  throw new TypeError("unexpected non-text dependency metadata value");
}

function boundedTextBlobExpr(expr: string, maxBytes: number): string {
  return `CASE WHEN ${expr} IS NULL THEN NULL WHEN typeof(${expr}) = 'text' AND octet_length(${expr}) <= ${maxBytes} THEN CAST(${expr} AS BLOB) ELSE 1 END`;
}

/** SQLite supplies bounded facts; the shared source contract owns dependency eligibility. */
export function readSourceProjectionDependencies(database: Pick<StorageDatabase, "connection">, source: Pick<SourceRecordIdentity,
  "workspace_id" | "scope_class" | "source_representation">, currentOrder: string,
allowance: SourceRecordReadAllowance = {}) {
  const representation = source.source_representation;
  if (representation?.kind !== "canonical_projection") {
    return { available: true, work: 0, metadataBytes: 0, rowsRead: 0, resourceLimited: false, unavailable: false };
  }
  const requiredWork = 2 * representation.source_record_ids.length;
  const requiredBytes = SOURCE_DEPENDENCY_METADATA_RESERVATION * representation.source_record_ids.length;
  if ((allowance.workLimit ?? Infinity) < 5 + requiredWork ||
      (allowance.nativeByteLimit ?? Infinity) < (allowance.baseByteReservation ?? RETAINED_SOURCE_READ_RESERVATION) + requiredBytes) {
    return { available: false, work: 0, metadataBytes: 0, rowsRead: 0, resourceLimited: true, unavailable: false };
  }
  const statement = database.connection.prepare(`SELECT
    ${boundedTextBlobExpr("origin.record_id", 71)} AS identity,
    ${boundedTextBlobExpr("origin.workspace_id", 256)} AS workspace_id,
    ${boundedTextBlobExpr("origin.scope_class", 32)} AS scope_class,
    ${boundedTextBlobExpr("origin.source_representation_json", DEPENDENCY_REPRESENTATION_BYTE_MAX)} AS representation_json,
    CASE typeof(origin.source_body) WHEN 'text' THEN 1 WHEN 'null' THEN 0 ELSE -1 END AS body_available,
    (SELECT ${boundedTextBlobExpr("record_id", 71)} FROM source_records INDEXED BY idx_source_records_current
      WHERE workspace_id = origin.workspace_id AND source_id = origin.source_id
      ORDER BY ${currentOrder} LIMIT 1) AS current_identity
    FROM source_records origin WHERE origin.workspace_id = ? AND origin.record_id = ? LIMIT 1`);
  let metadataBytes = 0, rowsRead = 0, unavailable = false;
  const facts = representation.source_record_ids.map((id): SourceProjectionDependencyState => {
    const row = statement.get(source.workspace_id, id) as { identity: unknown; workspace_id: unknown;
      scope_class: unknown; representation_json: unknown;
      body_available: number; current_identity: unknown } | undefined;
    if (row === undefined) return null;
    rowsRead++;
    const byteLen = (v: unknown) => v instanceof Uint8Array ? v.byteLength : 0;
    metadataBytes += byteLen(row.identity) + byteLen(row.workspace_id) + byteLen(row.scope_class) +
      byteLen(row.representation_json) + byteLen(row.current_identity) + DEPENDENCY_ROW_FIXED_BYTES;
    if (row.identity === null || row.workspace_id === null || row.current_identity === null || row.body_available === -1) {
      unavailable = true;
      return null;
    }
    try {
      const identity = decodeStrictBlob(row.identity)!;
      const workspaceId = decodeStrictBlob(row.workspace_id)!;
      const rawScopeClass = decodeStrictBlob(row.scope_class);
      const scopeClass = rawScopeClass === null ? null : SourceScopeClassSchema.parse(rawScopeClass);
      const rawRepresentationJson = decodeStrictBlob(row.representation_json);
      const originRepresentation = rawRepresentationJson === null
        ? null
        : SourceRepresentationSchema.parse(JSON.parse(rawRepresentationJson));
      const currentIdentity = decodeStrictBlob(row.current_identity)!;
      return { identity, workspace_id: workspaceId, scope_class: scopeClass,
        current_identity: currentIdentity, body_available: row.body_available === 1,
        ...(originRepresentation === null ? {} : { source_representation: { kind: originRepresentation.kind } }) };
    } catch {
      unavailable = true;
      return null;
    }
  });
  return { available: !unavailable && sourceProjectionDependenciesAvailable(source, facts), work: requiredWork,
    metadataBytes, rowsRead, resourceLimited: false, unavailable };
}
