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
const MAX_CONTAINER_MEMBERS = 1024;
const HOST_SESSION_DOMAIN_PREFIX = "host-session:";
const UTF8_STRICT = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function candidateHostSessionLedgerKeys(domainId: string): readonly string[] {
  if (domainId.startsWith(HOST_SESSION_DOMAIN_PREFIX)) {
    const stripped = domainId.slice(HOST_SESSION_DOMAIN_PREFIX.length);
    return stripped.length > 0 ? [stripped, domainId] : [domainId];
  }
  return [domainId];
}

export const PREFIX_FIRST_RANGE_SQL = `
  WITH _lim(max_payload_bytes) AS (VALUES (?))
  SELECT
    CASE WHEN COALESCE(octet_length(source_records.source_id), 0) <= (SELECT max_payload_bytes FROM _lim)
      THEN CAST(source_records.source_id AS BLOB) END AS source_id_blob,
    COALESCE(octet_length(source_records.source_id), 0) AS payload_bytes
  FROM source_records INDEXED BY idx_source_records_current
  WHERE source_records.workspace_id = ? AND source_records.source_id >= ? AND source_records.source_id < ?
  ORDER BY source_records.source_id ASC, ${CURRENT_ORDER} LIMIT 1
`;

export const PREFIX_NEXT_RANGE_SQL = `
  WITH _lim(max_payload_bytes) AS (VALUES (?))
  SELECT
    CASE WHEN COALESCE(octet_length(source_records.source_id), 0) <= (SELECT max_payload_bytes FROM _lim)
      THEN CAST(source_records.source_id AS BLOB) END AS source_id_blob,
    COALESCE(octet_length(source_records.source_id), 0) AS payload_bytes
  FROM source_records INDEXED BY idx_source_records_current
  WHERE source_records.workspace_id = ? AND source_records.source_id > ? AND source_records.source_id < ?
  ORDER BY source_records.source_id ASC, ${CURRENT_ORDER} LIMIT 1
`;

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
    const firstRoundStmt = cachedReadStatement(database, `
      WITH _lim(max_payload_bytes) AS (VALUES (?))
      SELECT round_index,
        CASE WHEN (COALESCE(octet_length(root_id), 0) + COALESCE(octet_length(state), 0)) <= (SELECT max_payload_bytes FROM _lim)
          THEN CAST(root_id AS BLOB) END AS root_id,
        CASE WHEN (COALESCE(octet_length(root_id), 0) + COALESCE(octet_length(state), 0)) <= (SELECT max_payload_bytes FROM _lim)
          THEN CAST(state AS BLOB) END AS state,
        (COALESCE(octet_length(root_id), 0) + COALESCE(octet_length(state), 0)) AS payload_bytes
      FROM host_session_rounds
      WHERE workspace_id = ? AND container_key = ?
      ORDER BY round_index ASC LIMIT 1
    `);
    const nextRoundStmt = cachedReadStatement(database, `
      WITH _lim(max_payload_bytes) AS (VALUES (?))
      SELECT round_index,
        CASE WHEN (COALESCE(octet_length(root_id), 0) + COALESCE(octet_length(state), 0)) <= (SELECT max_payload_bytes FROM _lim)
          THEN CAST(root_id AS BLOB) END AS root_id,
        CASE WHEN (COALESCE(octet_length(root_id), 0) + COALESCE(octet_length(state), 0)) <= (SELECT max_payload_bytes FROM _lim)
          THEN CAST(state AS BLOB) END AS state,
        (COALESCE(octet_length(root_id), 0) + COALESCE(octet_length(state), 0)) AS payload_bytes
      FROM host_session_rounds
      WHERE workspace_id = ? AND container_key = ? AND round_index > ?
      ORDER BY round_index ASC LIMIT 1
    `);
    const unboundMessageStmt = cachedReadStatement(database, `
      SELECT erased FROM host_session_messages INDEXED BY idx_host_session_messages_round
      WHERE workspace_id = ? AND container_key = ? AND round_index IS NULL LIMIT 1
    `);

    const ledgerKeys = candidateHostSessionLedgerKeys(domainId);
    const roundRows: { root_id: string; state: string }[] = [];
    for (const ledgerKey of ledgerKeys) {
      let lastRoundIndex: number | undefined;
      while (roundRows.length <= MAX_CONTAINER_MEMBERS) {
        if (rowsRead >= maxWork || maxBytes - bytesRead < QUOTE_BYTES) {
          return fail("open", "resource_limited");
        }
        const admissiblePayload = Number.isFinite(maxBytes) ? Math.max(0, maxBytes - bytesRead - QUOTE_BYTES) : METADATA_MAX;
        const raw = (lastRoundIndex === undefined
          ? firstRoundStmt.get(admissiblePayload, workspaceId, ledgerKey)
          : nextRoundStmt.get(admissiblePayload, workspaceId, ledgerKey, lastRoundIndex)) as Record<string, unknown> | undefined;
        if (raw === undefined) break;
        rowsRead += 1;
        const payloadBytes = typeof raw.payload_bytes === "number" ? raw.payload_bytes : undefined;
        const rootId = decodeBlobText(raw.root_id);
        const state = decodeBlobText(raw.state);
        if (payloadBytes === undefined || payloadBytes > admissiblePayload || typeof rootId !== "string" || typeof state !== "string") {
          bytesRead += QUOTE_BYTES;
          return fail("open", "resource_limited");
        }
        bytesRead += QUOTE_BYTES + payloadBytes;
        roundRows.push({ root_id: rootId, state });
        lastRoundIndex = typeof raw.round_index === "number" ? raw.round_index : undefined;
        if (lastRoundIndex === undefined) {
          return fail("open", "erased_or_incomplete_container_round");
        }
        if (rowsRead >= maxWork) {
          return fail("open", "resource_limited");
        }
      }
      if (roundRows.length > MAX_CONTAINER_MEMBERS) return fail("open", "container_exceeds_limit");
    }

    // Check all candidate host-session ledger keys for unpaired or erased unbound messages before certifying or falling through.
    for (const ledgerKey of ledgerKeys) {
      if (rowsRead >= maxWork || maxBytes - bytesRead < QUOTE_BYTES) {
        return fail("open", "resource_limited");
      }
      const unboundMsg = unboundMessageStmt.get(workspaceId, ledgerKey) as { erased?: number } | undefined;
      if (unboundMsg !== undefined) {
        rowsRead += 1;
        bytesRead += QUOTE_BYTES;
        const pendingCount = roundRows.filter((r) => r.state === "pending" || r.state === "erased_pending").length;
        if (unboundMsg.erased === 1) {
          return fail("open", "erased_or_incomplete_container_round", pendingCount);
        }
        return fail("open", "pending_container_rounds", pendingCount + 1);
      }
    }

    if (roundRows.length > 0) {
      const pendingCount = roundRows.filter((r) => r.state === "pending" || r.state === "erased_pending").length;
      if (pendingCount > 0) return fail("open", "pending_container_rounds", pendingCount);
      if (roundRows.some((r) => r.state !== "done")) return fail("open", "erased_or_incomplete_container_round");
      return verifyBoundedMembers(
        database, columns, workspaceId, { kind: "roots", ids: roundRows.map((r) => r.root_id) },
        authorizedScopes, proposedPins, domainId, rowsRead, bytesRead, maxWork, maxBytes
      );
    }

    const exactPrefixStmt = cachedReadStatement(database, `
      WITH _lim(max_payload_bytes) AS (VALUES (?))
      SELECT
        CASE WHEN COALESCE(octet_length(source_records.source_id), 0) <= (SELECT max_payload_bytes FROM _lim)
          THEN CAST(source_records.source_id AS BLOB) END AS source_id_blob,
        COALESCE(octet_length(source_records.source_id), 0) AS payload_bytes
      FROM source_records INDEXED BY idx_source_records_current
      WHERE source_records.workspace_id = ? AND source_records.source_id = ?
      ORDER BY ${CURRENT_ORDER} LIMIT 1
    `);
    const firstPrefixStmt = cachedReadStatement(database, PREFIX_FIRST_RANGE_SQL);
    const nextPrefixStmt = cachedReadStatement(database, PREFIX_NEXT_RANGE_SQL);

    const sourceIds: string[] = [];
    const consumePrefixSeek = (raw: Record<string, unknown> | undefined): "empty" | "ok" | "limited" => {
      if (raw === undefined) return "empty";
      rowsRead += 1;
      const admissiblePayload = Number.isFinite(maxBytes) ? Math.max(0, maxBytes - bytesRead - QUOTE_BYTES) : METADATA_MAX;
      const payloadBytes = typeof raw.payload_bytes === "number" ? raw.payload_bytes : undefined;
      const sourceId = decodeBlobText(raw.source_id_blob);
      if (payloadBytes === undefined || payloadBytes > admissiblePayload || typeof sourceId !== "string") {
        bytesRead += QUOTE_BYTES;
        return "limited";
      }
      bytesRead += QUOTE_BYTES + payloadBytes;
      sourceIds.push(sourceId);
      return rowsRead >= maxWork ? "limited" : "ok";
    };

    if (rowsRead >= maxWork || maxBytes - bytesRead < QUOTE_BYTES) {
      return fail("open", "resource_limited");
    }
    const exactAdmissible = Number.isFinite(maxBytes) ? Math.max(0, maxBytes - bytesRead - QUOTE_BYTES) : METADATA_MAX;
    const exactStatus = consumePrefixSeek(
      exactPrefixStmt.get(exactAdmissible, workspaceId, domainId) as Record<string, unknown> | undefined
    );
    if (exactStatus === "limited") return fail("open", "resource_limited");

    // In UTF-8 binary collation, ':' is 0x3A and ';' is 0x3B, bounding `${domainId}:*` as an exact index range.
    const rangeStart = `${domainId}:`;
    const rangeEnd = `${domainId};`;
    let lastRangeSourceId: string | undefined;
    while (sourceIds.length <= MAX_CONTAINER_MEMBERS) {
      if (rowsRead >= maxWork || maxBytes - bytesRead < QUOTE_BYTES) {
        return fail("open", "resource_limited");
      }
      const admissiblePayload = Number.isFinite(maxBytes) ? Math.max(0, maxBytes - bytesRead - QUOTE_BYTES) : METADATA_MAX;
      const raw = (lastRangeSourceId === undefined
        ? firstPrefixStmt.get(admissiblePayload, workspaceId, rangeStart, rangeEnd)
        : nextPrefixStmt.get(admissiblePayload, workspaceId, lastRangeSourceId, rangeEnd)) as Record<string, unknown> | undefined;
      const status = consumePrefixSeek(raw);
      if (status === "empty") break;
      if (status === "limited") return fail("open", "resource_limited");
      lastRangeSourceId = sourceIds.at(-1);
    }
    if (sourceIds.length > MAX_CONTAINER_MEMBERS) return fail("open", "container_exceeds_limit");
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
      typeof(source_body) = 'text' AS retained,
      EXISTS(
        SELECT 1 FROM projection_erase_barriers b
        WHERE b.workspace_id = source_records.workspace_id
          AND b.subject_kind = 'source_record' AND b.subject_id = source_records.record_id
      ) AS erased,
      EXISTS(
        SELECT 1 FROM privacy_current_quarantine q
        WHERE q.workspace_id = source_records.workspace_id
          AND q.object_kind = 'source_record' AND q.object_id = source_records.record_id
      ) AS quarantined,
      CASE WHEN typeof(source_body) = 'text' AND typeof(retained_content_bytes) = 'integer' AND retained_content_bytes = octet_length(source_body)
           THEN retained_content_bytes ELSE NULL END AS body_bytes,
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
      typeof(source_body) = 'text' AS retained,
      EXISTS(
        SELECT 1 FROM projection_erase_barriers b
        WHERE b.workspace_id = source_records.workspace_id
          AND b.subject_kind = 'source_record' AND b.subject_id = source_records.record_id
      ) AS erased,
      EXISTS(
        SELECT 1 FROM privacy_current_quarantine q
        WHERE q.workspace_id = source_records.workspace_id
          AND q.object_kind = 'source_record' AND q.object_id = source_records.record_id
      ) AS quarantined,
      CASE WHEN typeof(source_body) = 'text' AND typeof(retained_content_bytes) = 'integer' AND retained_content_bytes = octet_length(source_body)
           THEN retained_content_bytes ELSE NULL END AS body_bytes,
      1 AS is_current
    FROM source_records INDEXED BY idx_source_records_current
    WHERE source_records.workspace_id = ? AND source_records.source_id = ?
    ORDER BY ${CURRENT_ORDER} LIMIT 1`;

  const stepWork = targets.kind === "roots" ? 2 : 1;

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
    if (
      raw.retained !== 1 ||
      raw.erased === 1 ||
      raw.quarantined === 1 ||
      typeof raw.body_bytes !== "number" ||
      !Number.isSafeInteger(raw.body_bytes) ||
      raw.body_bytes < 0
    ) {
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
      return { status: "open", domainId, pins: [], pendingRoundCount: 0, rowsRead, bytesRead, reason: "missing_or_erased_container_member" };
    }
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
