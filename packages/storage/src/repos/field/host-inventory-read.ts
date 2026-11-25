import {
  canonicalJson, describeHostStructure, HostOccurrenceInventorySchema, HostStructureDescriptorSchema,
  type FieldContractSha256, type HostOccurrenceInventory, type SourceScopeClass
} from "@do-soul/alaya-protocol";
import type { StorageDatabase } from "../../sqlite/db.js";
import { cachedReadStatement } from "../../sqlite/dynamic-prepared-statement-cache.js";
import { StorageError } from "../../shared/errors.js";
import { readSourceProjectionDependencies, SOURCE_DEPENDENCY_METADATA_RESERVATION,
  SOURCE_RECORD_METADATA_BYTE_MAX as METADATA_MAX, SOURCE_RECORD_METADATA_COLUMNS as COLUMNS,
  CURRENT_SOURCE_RECORD_ORDER as CURRENT_ORDER } from "./source-representation-read.js";
import { fieldSourceRecordParser } from "./mappers/mappers.js";

const HEADER_FIXED_BYTES = 128;
const UTF8_STRICT = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function decodeStrictMetadataValue(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Uint8Array) return UTF8_STRICT.decode(value);
  throw new TypeError("unexpected non-text metadata value");
}

function decodeBindingValue(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (!(value instanceof Uint8Array)) return undefined;
  try { return UTF8_STRICT.decode(value); } catch { return undefined; }
}

export type HostInventoryReadInput = Readonly<{
  workspaceId: string; recordId: string; sourceVersion: string; contentDigest: string;
  authorizedScopes: readonly SourceScopeClass[] | null;
  nativeByteLimit: number; workLimit: number; memoryLimit: number;
}>;
export type HostInventoryReadResult = Readonly<{
  status: "unknown" | "captured" | "unavailable" | "resource_limited" | "invalid";
  inventory?: HostOccurrenceInventory;
  nativeBytes: number; work: number; memory: number; rowsRead: number;
}>;

/** Complete opt-in inventory read. Never hydrates body or returns a successful prefix. */
export function readHostInventory(database: StorageDatabase, input: HostInventoryReadInput,
  sha256: FieldContractSha256,
  columns: Readonly<{ hostStructure: boolean; representation: boolean }>): HostInventoryReadResult {
  let nativeBytes = 0, work = 0, memory = 0, rowsRead = 0;
  const result = (status: HostInventoryReadResult["status"], inventory?: HostOccurrenceInventory): HostInventoryReadResult =>
    ({ status, ...(inventory === undefined ? {} : { inventory }), nativeBytes, work, memory, rowsRead });
  if ([input.nativeByteLimit, input.workLimit, input.memoryLimit].some(value => !Number.isSafeInteger(value) || value < 0)) {
    throw new StorageError("VALIDATION_FAILED", "invalid host inventory allowance");
  }
  if (input.authorizedScopes === undefined) return result("unavailable");
  const admissibleMetadataMax = Math.min(
    METADATA_MAX,
    input.nativeByteLimit - HEADER_FIXED_BYTES,
    Math.floor(input.memoryLimit / 3) - HEADER_FIXED_BYTES,
    Math.floor((input.workLimit - 10) / 2) - HEADER_FIXED_BYTES
  );
  if (admissibleMetadataMax < 0) return result("resource_limited");
  return database.connection.transaction(() => {
    const value = (column: string) => (column === "host_structure_json" && !columns.hostStructure ||
      column === "source_representation_json" && !columns.representation) ? "NULL" : column;
    const metadataSize = COLUMNS.map(column => `COALESCE(octet_length(${value(column)}),0)`).join("+");
    const boundedTextExpr = (expr: string) => expr === "NULL"
      ? "NULL"
      : `CASE typeof(${expr}) WHEN 'text' THEN CAST(${expr} AS BLOB) WHEN 'null' THEN NULL ELSE 1 END`;
    const row = cachedReadStatement(database, `WITH _inv_limit(max_bytes) AS (VALUES (?))
      SELECT ${COLUMNS.map(column =>
        `CASE WHEN (${metadataSize}) <= (SELECT max_bytes FROM _inv_limit) THEN ${boundedTextExpr(value(column))} END AS ${column}`).join(",")},
      (${metadataSize}) AS metadata_bytes, typeof(source_body) = 'text' AS retained,
      CASE WHEN (${metadataSize}) <= (SELECT max_bytes FROM _inv_limit) THEN (
        SELECT current.record_id = source_records.record_id FROM source_records current INDEXED BY idx_source_records_current
          WHERE current.workspace_id = source_records.workspace_id AND current.source_id = source_records.source_id
          ORDER BY alaya_utc_order_key(current.recorded_at) DESC, current.record_id DESC LIMIT 1
      ) END AS is_current
      FROM source_records WHERE workspace_id = ? AND record_id = ?`).get(admissibleMetadataMax, input.workspaceId, input.recordId) as
      Record<string, unknown> | undefined;
    work += 10;
    if (row === undefined) return result("unavailable");
    rowsRead++;
    const quoteBytes = 24;
    if (typeof row.metadata_bytes !== "number" || row.metadata_bytes > METADATA_MAX) {
      nativeBytes += quoteBytes; memory += 3 * quoteBytes; work += 2 * quoteBytes;
      return result("invalid");
    }
    if (row.metadata_bytes > admissibleMetadataMax) {
      nativeBytes += quoteBytes; memory += 3 * quoteBytes; work += 2 * quoteBytes;
      return result("resource_limited");
    }
    const headerBytes = row.metadata_bytes + quoteBytes;
    nativeBytes += headerBytes; memory += 3 * headerBytes; work += 2 * headerBytes;
    if (row.is_current !== 1 || row.retained !== 1) return result("unavailable");
    const sourceVersion = decodeBindingValue(row.source_version);
    const contentDigest = decodeBindingValue(row.content_digest);
    const scopeClass = decodeBindingValue(row.scope_class);
    if (sourceVersion !== input.sourceVersion ||
        contentDigest !== input.contentDigest || (input.authorizedScopes !== null &&
        (typeof scopeClass !== "string" || !input.authorizedScopes.includes(scopeClass as SourceScopeClass)))) {
      return result("unavailable");
    }
    const decoded: Record<string, string | null> = {};
    try {
      for (const column of COLUMNS) decoded[column] = decodeStrictMetadataValue(row[column]);
    } catch {
      return result("invalid");
    }
    try {
      const source = fieldSourceRecordParser.parse({ ...decoded, source_body: null });
      const dependencyBytes = source.source_representation?.kind === "canonical_projection"
        ? SOURCE_DEPENDENCY_METADATA_RESERVATION * source.source_representation.source_record_ids.length : 0;
      if (memory + dependencyBytes > input.memoryLimit || work + dependencyBytes > input.workLimit) return result("resource_limited");
      const dependencies = readSourceProjectionDependencies(database, source, CURRENT_ORDER,
        { workLimit: input.workLimit - work - dependencyBytes, nativeByteLimit: input.nativeByteLimit - nativeBytes,
          baseByteReservation: 0 });
      rowsRead += dependencies.rowsRead;
      nativeBytes += dependencies.metadataBytes; work += dependencies.work + dependencies.metadataBytes; memory += dependencies.metadataBytes;
      if (dependencies.resourceLimited) return result("resource_limited");
      if (!dependencies.available) return result("unavailable");
      if (source.host_structure === undefined) return result("unknown");
      const descriptor = HostStructureDescriptorSchema.parse(source.host_structure);
      const size = descriptor.encoded_bytes;
      // Reserve JSON materialization, decoded object, canonical validation and hash before fetching payload.
      if (nativeBytes + size + 8 > input.nativeByteLimit || memory + 3 * size + 8 > input.memoryLimit ||
          work + 2 * size + 2 > input.workLimit) return result("resource_limited");
      const payload = cachedReadStatement(database, `SELECT octet_length(canonical_inventory) AS bytes,
        CASE WHEN octet_length(canonical_inventory) = ? THEN
          CASE typeof(canonical_inventory) WHEN 'text' THEN CAST(canonical_inventory AS BLOB) ELSE 1 END
        END AS inventory
        FROM source_host_inventories WHERE workspace_id = ? AND record_id = ?`)
        .get(size, input.workspaceId, input.recordId) as { bytes: number; inventory: unknown } | undefined;
      work += 2;
      if (payload === undefined) return result("unavailable");
      rowsRead++;
      nativeBytes += 8; memory += 8;
      if (payload.bytes !== size || !(payload.inventory instanceof Uint8Array)) return result("invalid");
      nativeBytes += size; memory += 3 * size; work += 2 * size;
      const inventoryText = decodeStrictMetadataValue(payload.inventory);
      if (inventoryText === null) return result("invalid");
      const inventory = HostOccurrenceInventorySchema.parse(JSON.parse(inventoryText));
      if (canonicalJson(inventory) !== inventoryText ||
          canonicalJson(describeHostStructure(source, inventory, sha256)) !== canonicalJson(descriptor)) return result("invalid");
      return result("captured", inventory);
    } catch {
      return result("invalid");
    }
  })();
}
