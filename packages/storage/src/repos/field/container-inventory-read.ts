import type { ScopeInventoryPin, SourceScopeClass } from "@do-soul/alaya-protocol";
import type { StorageDatabase } from "../../sqlite/db.js";
import { cachedReadStatement } from "../../sqlite/dynamic-prepared-statement-cache.js";
import { fieldSourceRecordParser } from "./mappers/mappers.js";
import {
  CURRENT_SOURCE_RECORD_ORDER as CURRENT_ORDER,
  readSourceProjectionDependencies,
  SOURCE_RECORD_METADATA_BYTE_MAX as METADATA_MAX,
  SOURCE_RECORD_METADATA_COLUMNS as COLUMNS
} from "./source-representation-read.js";
import type { SqliteFieldSourceRecordRepo } from "./source-repo.js";

const QUOTE_BYTES = 24;
const UTF8_STRICT = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export type ContainerManifestReadInput = Readonly<{
  readonly workspaceId: string;
  readonly domainId: string;
  readonly authorizedScopes: readonly string[] | null | undefined;
  readonly proposedPins?: readonly ScopeInventoryPin[];
  readonly workLimit?: number;
  readonly nativeByteLimit?: number;
}>;

export type ContainerManifestReadResult = Readonly<{
  readonly status: "verified_complete" | "unavailable" | "open";
  readonly domainId: string;
  readonly pins: readonly ScopeInventoryPin[];
  readonly pendingRoundCount: number;
  readonly rowsRead: number;
  readonly bytesRead: number;
  readonly reason?: string;
}>;

type SchemaColumns = Readonly<{
  readonly hostStructure: boolean;
  readonly representation: boolean;
}>;

function decodeBlobText(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (!(value instanceof Uint8Array)) return undefined;
  try {
    return UTF8_STRICT.decode(value);
  } catch {
    return undefined;
  }
}

function resolveSchemaColumns(database: StorageDatabase, provided?: SchemaColumns): SchemaColumns {
  if (provided !== undefined) return provided;
  const cols = cachedReadStatement(database, "PRAGMA table_info(source_records)").all() as { name: string }[];
  return {
    hostStructure: cols.some((c) => c.name === "host_structure_json"),
    representation: cols.some((c) => c.name === "source_representation_json")
  };
}

/** Verifies finite-container membership strictly against bounded SQLite metadata without materializing source_body. */
export function readContainerInventoryManifest(
  database: StorageDatabase,
  _records: SqliteFieldSourceRecordRepo,
  input: ContainerManifestReadInput,
  providedColumns?: SchemaColumns
): ContainerManifestReadResult {
  const { workspaceId, domainId, authorizedScopes, proposedPins } = input;
  const maxWork = input.workLimit === undefined ? Infinity : Math.max(0, Math.trunc(input.workLimit));
  const maxBytes = input.nativeByteLimit === undefined ? Infinity : Math.max(0, Math.trunc(input.nativeByteLimit));
  let rowsRead = 0;
  let bytesRead = 0;
  const fail = (status: "unavailable" | "open", reason: string, pendingRoundCount = 0): ContainerManifestReadResult => ({
    status, domainId, pins: [], pendingRoundCount, rowsRead, bytesRead, reason
  });

  if (authorizedScopes === undefined || authorizedScopes?.length === 0) {
    return fail("unavailable", "unauthorized_scopes");
  }
  if (maxWork < 1 || maxBytes < QUOTE_BYTES) {
    return fail("open", "resource_limited");
  }

  const columns = resolveSchemaColumns(database, providedColumns);

  return database.connection.transaction(() => {
    const roundLimit = Number.isFinite(maxWork) ? Math.min(1025, maxWork) : 1025;
    const roundStmt = cachedReadStatement(database, `
      WITH _lim(max_row_bytes) AS (VALUES (?))
      SELECT round_index,
        CASE WHEN (COALESCE(octet_length(root_id), 0) + COALESCE(octet_length(state), 0) + 16) <= (SELECT max_row_bytes FROM _lim)
          THEN CAST(root_id AS BLOB) END AS root_id,
        CASE WHEN (COALESCE(octet_length(root_id), 0) + COALESCE(octet_length(state), 0) + 16) <= (SELECT max_row_bytes FROM _lim)
          THEN CAST(state AS BLOB) END AS state,
        (COALESCE(octet_length(root_id), 0) + COALESCE(octet_length(state), 0) + 16) AS row_bytes
      FROM host_session_rounds
      WHERE workspace_id = ? AND container_key = ?
      ORDER BY round_index LIMIT ?
    `);
    const roundRows: { root_id: string; state: string }[] = [];
    const initialMaxRoundBytes = Number.isFinite(maxBytes) ? Math.max(0, maxBytes - bytesRead) : METADATA_MAX;
    for (const raw of roundStmt.iterate(initialMaxRoundBytes, workspaceId, domainId, roundLimit) as IterableIterator<Record<string, unknown>>) {
      rowsRead += 1;
      const rowBytes = typeof raw.row_bytes === "number" ? raw.row_bytes : QUOTE_BYTES;
      const rootId = decodeBlobText(raw.root_id);
      const state = decodeBlobText(raw.state);
      if (typeof rootId !== "string" || typeof state !== "string" || bytesRead + rowBytes > maxBytes) {
        bytesRead += Math.min(QUOTE_BYTES, Math.max(0, maxBytes - bytesRead));
        return fail("open", "resource_limited");
      }
      bytesRead += rowBytes;
      roundRows.push({ root_id: rootId, state });
    }
    if (rowsRead >= maxWork) return fail("open", "resource_limited");
    if (roundRows.length > 1024) return fail("open", "container_exceeds_limit");

    if (roundRows.length > 0) {
      const pendingCount = roundRows.filter((r) => r.state === "pending" || r.state === "erased_pending").length;
      if (pendingCount > 0) return fail("open", "pending_container_rounds", pendingCount);
      if (roundRows.some((r) => r.state !== "done")) return fail("open", "erased_or_incomplete_container_round");
      return verifyBoundedMembers(
        database, columns, workspaceId, { kind: "roots", ids: roundRows.map((r) => r.root_id) },
        authorizedScopes, proposedPins, domainId, rowsRead, bytesRead, maxWork, maxBytes
      );
    }

    if (maxWork - rowsRead < 1 || maxBytes - bytesRead < QUOTE_BYTES) {
      return fail("open", "resource_limited");
    }
    const prefixLimit = Number.isFinite(maxWork) ? Math.min(1025, maxWork - rowsRead) : 1025;
    const prefixStmt = cachedReadStatement(database, `
      WITH _lim(max_row_bytes) AS (VALUES (?))
      SELECT
        CASE WHEN (COALESCE(octet_length(source_id), 0) + 16) <= (SELECT max_row_bytes FROM _lim)
          THEN CAST(source_id AS BLOB) END AS source_id,
        (COALESCE(octet_length(source_id), 0) + 16) AS row_bytes
      FROM source_records
      WHERE workspace_id = ? AND (source_id = ? OR source_id LIKE ? ESCAPE '\\')
      GROUP BY source_id
      ORDER BY source_id LIMIT ?
    `);
    const sourceIds: string[] = [];
    const maxPrefixRowBytes = Number.isFinite(maxBytes) ? Math.max(0, maxBytes - bytesRead) : METADATA_MAX;
    for (const raw of prefixStmt.iterate(maxPrefixRowBytes, workspaceId, domainId, `${escapeLike(domainId)}:%`, prefixLimit) as IterableIterator<Record<string, unknown>>) {
      rowsRead += 1;
      const rowBytes = typeof raw.row_bytes === "number" ? raw.row_bytes : QUOTE_BYTES;
      const sourceId = decodeBlobText(raw.source_id);
      if (typeof sourceId !== "string" || bytesRead + rowBytes > maxBytes) {
        bytesRead += Math.min(QUOTE_BYTES, Math.max(0, maxBytes - bytesRead));
        return fail("open", "resource_limited");
      }
      bytesRead += rowBytes;
      sourceIds.push(sourceId);
    }
    if (rowsRead >= maxWork) return fail("open", "resource_limited");
    if (sourceIds.length > 1024) return fail("open", "container_exceeds_limit");
    if (sourceIds.length === 0) return fail("open", "container_not_found");

    return verifyBoundedMembers(
      database, columns, workspaceId, { kind: "sources", ids: sourceIds },
      authorizedScopes, proposedPins, domainId, rowsRead, bytesRead, maxWork, maxBytes
    );
  })();
}

function verifyBoundedMembers(
  database: StorageDatabase,
  columns: SchemaColumns,
  workspaceId: string,
  targets: Readonly<{ kind: "roots" | "sources"; ids: readonly string[] }>,
  authorizedScopes: readonly string[] | null,
  proposedPins: readonly ScopeInventoryPin[] | undefined,
  domainId: string,
  initialRowsRead: number,
  initialBytesRead: number,
  maxWork: number,
  maxBytes: number
): ContainerManifestReadResult {
  let rowsRead = initialRowsRead;
  let bytesRead = initialBytesRead;
  const pins: ScopeInventoryPin[] = [];
  const seen = new Set<string>();
  const value = (col: string) =>
    (col === "host_structure_json" && !columns.hostStructure) ||
    (col === "source_representation_json" && !columns.representation) ? "NULL" : col;
  const metaSize = COLUMNS.map((col) => `COALESCE(octet_length(${value(col)}), 0)`).join(" + ");
  const boundedExpr = (expr: string) => expr === "NULL"
    ? "NULL"
    : `CASE typeof(${expr}) WHEN 'text' THEN CAST(${expr} AS BLOB) WHEN 'null' THEN NULL ELSE 1 END`;

  const byIdSql = `WITH _lim(max_bytes) AS (VALUES (?))
    SELECT ${COLUMNS.map((col) =>
      `CASE WHEN (${metaSize}) <= (SELECT max_bytes FROM _lim) THEN ${boundedExpr(value(col))} END AS ${col}`).join(", ")},
      (${metaSize}) AS metadata_bytes,
      CASE WHEN retained_content_bytes IS NOT NULL THEN 1 WHEN typeof(source_body) = 'text' THEN 1 ELSE 0 END AS retained,
      CASE WHEN retained_content_bytes IS NOT NULL THEN retained_content_bytes
           WHEN typeof(source_body) = 'text' THEN octet_length(source_body)
           ELSE NULL END AS body_bytes,
      CASE WHEN (${metaSize}) <= (SELECT max_bytes FROM _lim) THEN (
        SELECT current.record_id = source_records.record_id FROM source_records current INDEXED BY idx_source_records_current
        WHERE current.workspace_id = source_records.workspace_id AND current.source_id = source_records.source_id
        ORDER BY ${CURRENT_ORDER.replaceAll("source_records.", "current.")} LIMIT 1
      ) END AS is_current
    FROM source_records WHERE workspace_id = ? AND record_id = ? LIMIT 1`;

  const byCurrentSourceSql = `WITH _lim(max_bytes) AS (VALUES (?))
    SELECT ${COLUMNS.map((col) =>
      `CASE WHEN (${metaSize}) <= (SELECT max_bytes FROM _lim) THEN ${boundedExpr(value(col))} END AS ${col}`).join(", ")},
      (${metaSize}) AS metadata_bytes,
      CASE WHEN retained_content_bytes IS NOT NULL THEN 1 WHEN typeof(source_body) = 'text' THEN 1 ELSE 0 END AS retained,
      CASE WHEN retained_content_bytes IS NOT NULL THEN retained_content_bytes
           WHEN typeof(source_body) = 'text' THEN octet_length(source_body)
           ELSE NULL END AS body_bytes,
      1 AS is_current
    FROM source_records INDEXED BY idx_source_records_current
    WHERE source_records.workspace_id = ? AND source_records.source_id = ?
    ORDER BY ${CURRENT_ORDER} LIMIT 1`;

  const stepWork = targets.kind === "roots" ? 2 : 1;
  let activeSourceCount = 0;

  for (const id of targets.ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    const remainingBytes = maxBytes - bytesRead;
    if (rowsRead + stepWork > maxWork || remainingBytes < QUOTE_BYTES) {
      return { status: "open", domainId, pins: [], pendingRoundCount: 0, rowsRead, bytesRead, reason: "resource_limited" };
    }
    const admissibleMeta = Math.min(METADATA_MAX, remainingBytes - QUOTE_BYTES);
    const raw = (targets.kind === "roots"
      ? cachedReadStatement(database, byIdSql).get(admissibleMeta, workspaceId, id)
      : cachedReadStatement(database, byCurrentSourceSql).get(admissibleMeta, workspaceId, id)) as Record<string, unknown> | undefined;
    rowsRead += stepWork;
    if (raw === undefined) {
      if (targets.kind === "sources") continue;
      return { status: "open", domainId, pins: [], pendingRoundCount: 0, rowsRead, bytesRead, reason: "missing_or_erased_container_member" };
    }
    const measuredMeta = typeof raw.metadata_bytes === "number" ? raw.metadata_bytes : undefined;
    if (measuredMeta === undefined || measuredMeta > METADATA_MAX) {
      bytesRead += QUOTE_BYTES;
      return { status: "open", domainId, pins: [], pendingRoundCount: 0, rowsRead, bytesRead, reason: "missing_or_erased_container_member" };
    }
    if (measuredMeta > admissibleMeta) {
      bytesRead += QUOTE_BYTES;
      return { status: "open", domainId, pins: [], pendingRoundCount: 0, rowsRead, bytesRead, reason: "resource_limited" };
    }
    bytesRead += measuredMeta + QUOTE_BYTES;
    if (raw.retained !== 1 || typeof raw.body_bytes !== "number" || raw.body_bytes < 0) {
      if (targets.kind === "sources") continue;
      return { status: "open", domainId, pins: [], pendingRoundCount: 0, rowsRead, bytesRead, reason: "missing_or_erased_container_member" };
    }
    if (raw.is_current !== 1) {
      return { status: "open", domainId, pins: [], pendingRoundCount: 0, rowsRead, bytesRead, reason: "stale_container_member_revision" };
    }
    const decoded: Record<string, string | null> = {};
    let parsedRecord: ReturnType<typeof fieldSourceRecordParser.parse>;
    try {
      for (const col of COLUMNS) {
        const text = decodeBlobText(raw[col]);
        if (text === undefined) throw new TypeError(`invalid metadata field ${col}`);
        decoded[col] = text;
      }
      parsedRecord = fieldSourceRecordParser.parse({ ...decoded, source_body: null });
    } catch {
      return { status: "open", domainId, pins: [], pendingRoundCount: 0, rowsRead, bytesRead, reason: "missing_or_erased_container_member" };
    }
    const deps = readSourceProjectionDependencies(database, parsedRecord, CURRENT_ORDER, {
      workLimit: maxWork - rowsRead,
      nativeByteLimit: maxBytes - bytesRead,
      baseByteReservation: 0
    });
    rowsRead += deps.rowsRead;
    bytesRead += deps.metadataBytes;
    if (deps.resourceLimited) {
      return { status: "open", domainId, pins: [], pendingRoundCount: 0, rowsRead, bytesRead, reason: "resource_limited" };
    }
    if (!deps.available) {
      if (targets.kind === "sources") continue;
      return { status: "open", domainId, pins: [], pendingRoundCount: 0, rowsRead, bytesRead, reason: "missing_or_erased_container_member" };
    }
    activeSourceCount += 1;
    if (authorizedScopes !== null && (parsedRecord.scope_class === null || !authorizedScopes.includes(parsedRecord.scope_class as SourceScopeClass))) {
      return { status: "open", domainId, pins: [], pendingRoundCount: 0, rowsRead, bytesRead, reason: "unauthorized_container_member" };
    }
    pins.push({
      workspace_id: workspaceId,
      root_id: parsedRecord.record_id,
      source_version: parsedRecord.source_version,
      content_digest: parsedRecord.content_digest,
      byte_length: raw.body_bytes
    });
  }

  if (targets.kind === "sources" && activeSourceCount === 0) {
    return { status: "unavailable", domainId, pins: [], pendingRoundCount: 0, rowsRead, bytesRead, reason: "no_active_container_records" };
  }
  if (proposedPins !== undefined && !pinsMatch(pins, proposedPins)) {
    return { status: "open", domainId, pins: [], pendingRoundCount: 0, rowsRead, bytesRead, reason: "caller_pin_mismatch" };
  }
  return { status: "verified_complete", domainId, pins, pendingRoundCount: 0, rowsRead, bytesRead };
}

function pinsMatch(actual: readonly ScopeInventoryPin[], proposed: readonly ScopeInventoryPin[]): boolean {
  const key = (p: ScopeInventoryPin): string => `${p.workspace_id}\0${p.root_id}\0${p.source_version}\0${p.content_digest}\0${p.byte_length}`;
  const actualSet = new Set(actual.map(key));
  const proposedSet = new Set(proposed.map(key));
  if (proposedSet.size !== proposed.length || proposedSet.size !== actualSet.size) return false;
  return [...proposedSet].every((k) => actualSet.has(k));
}

function escapeLike(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
}
