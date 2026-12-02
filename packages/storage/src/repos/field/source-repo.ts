import { readHostInventory, type HostInventoryReadInput, type HostInventoryReadResult } from "./host-inventory-read.js";
import {
  readContainerInventoryManifest,
  type ContainerManifestReadInput,
  type ContainerManifestReadResult
} from "./container-inventory-read.js";
import { StorageError } from "../../shared/errors.js";
import { readSourceDeliveryBoundaries } from "./source-delivery-boundaries.js";
import type { FieldContractSha256 } from "@do-soul/alaya-protocol";
import { HOST_OCCURRENCE_LIMITS, bindHostOccurrenceInventory, describeHostStructure, canonicalJson, IsoDatetimeStringSchema, sameSourceRecordFields as sameRecord } from "@do-soul/alaya-protocol";
import type { StorageDatabase } from "../../sqlite/db.js";
import { cachedReadStatement } from "../../sqlite/dynamic-prepared-statement-cache.js";
import { RefreshableStatementHolder } from "../../sqlite/refreshable-statement-holder.js";
import {
  readRetainedSourceChunk,
  RETAINED_SOURCE_CHUNK_RESERVATION,
  RETAINED_SOURCE_NON_METADATA_RESERVATION,
  RETAINED_SOURCE_PAYLOAD_MIN_RESERVATION,
  RETAINED_SOURCE_READ_RESERVATION,
  writeRetainedSourceChunks
} from "./retained-source-chunks.js";
import { readSourceProjectionDependencies, SOURCE_RECORD_METADATA_BYTE_MAX as SOURCE_METADATA_BYTE_MAX,
  SOURCE_RECORD_METADATA_COLUMNS as SOURCE_METADATA_COLUMNS, CURRENT_SOURCE_RECORD_ORDER as CURRENT_RECORD_ORDER,
  sourceRecordEraseAndQuarantineColumnsSql, type SourceRecordReadAllowance } from "./source-representation-read.js";
import {
  parseOptionalRow,
  parseRows,
  readIntegerField,
  readRecord
} from "../shared/parse-row.js";
import {
  assertSubjectNotErased,
  verifyPersistedSourceRecord,
  verifyPersistedSourceSpan
} from "./identity.js";
import {
  fieldSourceEvidenceBindingParser,
  fieldSourceRecordParser,
  fieldSourceSpanParser,
  insertIdempotent,
  persistFieldTransaction
} from "./mappers/mappers.js";
import type {
  FieldSourceEvidenceBindingRow,
  FieldSourceRecordPage,
  FieldSourceRecordPageOptions,
  FieldSourceRecordRepo,
  FieldSourceRecordRow,
  FieldSourceSpanRepo,
  FieldSourceSpanRow
} from "./ports.js";

const SOURCE_RECORD_PAGE_MAX = 512;
const SOURCE_BODY_BYTE_MAX = 65_536;
const BOUNDED_METADATA_QUOTE_BYTES = 24;
const UTF8_STRICT = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const IS_CURRENT_RECORD_SQL = `(
  SELECT current.record_id FROM source_records current INDEXED BY idx_source_records_current
  WHERE current.workspace_id = source_records.workspace_id AND current.source_id = source_records.source_id
  ORDER BY ${CURRENT_RECORD_ORDER.replaceAll("source_records.", "current.")} LIMIT 1
) = source_records.record_id`;

function boundedTextBlobExpr(expr: string): string {
  return expr === "NULL"
    ? "NULL"
    : `CASE typeof(${expr}) WHEN 'text' THEN CAST(${expr} AS BLOB) WHEN 'null' THEN NULL ELSE 1 END`;
}

function decodeBoundedField(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Uint8Array) return UTF8_STRICT.decode(value);
  if (typeof value === "string") return value;
  throw new TypeError("unexpected non-text source record metadata value");
}

function valueByteLen(value: unknown): number {
  if (value instanceof Uint8Array) return value.byteLength;
  return typeof value === "string" ? Buffer.byteLength(value, "utf8") : 0;
}

function boundedBodyBytes(row: Record<string, unknown>): number {
  return row.source_body_bytes == null
    ? (row.body_retained === 1 ? 1 : 0)
    : readIntegerField(row, "source_body_bytes");
}

// The canonical body is never selected by a Recall read. Even BLOB substr
// materializes a complete TEXT value inside SQLite before returning its prefix.
function sourceRecordReadSql(representationColumn: boolean, hostStructureColumn: boolean) {
  const value = (column: string) => (column === "source_representation_json" && !representationColumn ||
    column === "host_structure_json" && !hostStructureColumn) ? "NULL" : column;
  const metadataBytes = SOURCE_METADATA_COLUMNS.map(column => `COALESCE(octet_length(${value(column)}), 0)`).join(" + ");
  const metadataTypeValid = [
    ...SOURCE_METADATA_COLUMNS.map((column) => {
      const expr = value(column);
      return expr === "NULL" ? "1" : `(${expr} IS NULL OR typeof(${expr}) = 'text')`;
    }),
    `COALESCE((SELECT evidence_object_id IS NULL OR typeof(evidence_object_id) = 'text'
      FROM source_record_active_evidence_refs ref
      WHERE ref.workspace_id = source_records.workspace_id AND ref.record_id = source_records.record_id
      ORDER BY evidence_object_id LIMIT 1), 1)`
  ].join(" AND ");
  const evidenceExpr = `(SELECT CASE
    WHEN evidence_object_id IS NULL THEN NULL
    WHEN typeof(evidence_object_id) != 'text' THEN 1
    WHEN octet_length(evidence_object_id) <= 256 THEN CAST(evidence_object_id AS BLOB)
    ELSE NULL
  END FROM source_record_active_evidence_refs ref
    WHERE ref.workspace_id = source_records.workspace_id AND ref.record_id = source_records.record_id
    ORDER BY evidence_object_id LIMIT 1)`;
  const boundedProjection = (bytes: string, maxExpr: string, typeValidExpr: string) => `SELECT ${SOURCE_METADATA_COLUMNS.map((column) =>
    `CASE WHEN (${typeValidExpr}) AND (${bytes}) <= ${maxExpr} THEN ${boundedTextBlobExpr(value(column))} ELSE NULL END AS ${column}`).join(", ")},
         (${typeValidExpr}) AS metadata_type_valid,
         (${bytes}) > ${maxExpr} AS metadata_limited,
         (${bytes}) AS metadata_bytes,
         CASE WHEN (${typeValidExpr}) AND (${bytes}) <= ${maxExpr} THEN ${evidenceExpr} ELSE NULL END AS effective_evidence_object_id,
         CASE WHEN retained_content_bytes = octet_length(source_body) THEN retained_content_bytes ELSE NULL END AS source_body_bytes,
         octet_length(source_body) IS NOT NULL AS body_retained`;
  const bounded = boundedProjection(metadataBytes, String(SOURCE_METADATA_BYTE_MAX), metadataTypeValid);
  return {
    full: `SELECT ${SOURCE_METADATA_COLUMNS.map(column => `${value(column)} AS ${column}`).join(", ")}, source_body FROM source_records`,
    bounded: `${bounded} FROM source_records`,
    boundedCurrentPage: `${bounded}, ${IS_CURRENT_RECORD_SQL} AS is_current FROM source_records`,
    // Materialize just the row locator, size, and type validity so all column guards reuse one measurement.
    boundedById: `WITH measured AS MATERIALIZED (
      SELECT rowid AS source_rowid, ? AS max_bytes, ${metadataBytes} AS metadata_bytes, (${metadataTypeValid}) AS metadata_type_valid FROM source_records
      WHERE workspace_id = ? AND record_id = ? LIMIT 1
    )
    ${boundedProjection("measured.metadata_bytes", "measured.max_bytes", "measured.metadata_type_valid = 1")}
    FROM measured JOIN source_records ON source_records.rowid = measured.source_rowid`
  };
}

export const BOUNDED_SOURCE_RECORD_READ_WORK = 5;
export const BOUNDED_CURRENT_SOURCE_PAGE_RECORD_WORK = BOUNDED_SOURCE_RECORD_READ_WORK + 1;

export type BoundedSourceRecordRead = Readonly<{
  readonly record: FieldSourceRecordRow | null;
  readonly bodyBytes: number;
  readonly prefixBytes: number;
  readonly chunkEnd?: number;
  readonly invalidOffset: boolean;
  readonly evidenceVerified: boolean;
  readonly nativeBytes: number;
  readonly metadataBytes: number;
  readonly dependencyWork: number;
  readonly rowsRead?: number;
  readonly resourceLimited?: boolean;
  readonly unavailable?: boolean;
}>;

export type BoundedSourceRecordPage = Readonly<{
  readonly rows: readonly BoundedSourceRecordRead[];
  readonly truncated: boolean;
  readonly committedThrough: string | null;
  readonly unavailable?: boolean;
}>;

const SPAN_SELECT = `
  SELECT span_id, record_id, start_offset, end_offset, purpose, producer_version,
         workspace_id, recorded_at
  FROM source_spans
`;

export class SqliteFieldSourceRecordRepo implements FieldSourceRecordRepo {
  private readonly representationColumn: boolean;
  private readonly hostStructureColumn: boolean;
  private readonly recordReadSql;
  private readonly nextCurrentBoundedStatement;
  private readonly currentBoundedStatement;
  private readonly insertStatement;
  private readonly insertEvidenceBindingStatement;

  public readDeliveryBoundaries(workspaceId: string, recordId: string, window: Readonly<{ start: number; end: number }>,
    workLimit: number, byteLimit: number, firstUnit = false) {
    return readSourceDeliveryBoundaries(this.database, this.sha256, workspaceId, recordId, window, workLimit, byteLimit, firstUnit);
  }

  public constructor(
    private readonly database: StorageDatabase,
    private readonly sha256: FieldContractSha256
  ) {
    const columns = cachedReadStatement(database, "PRAGMA table_info(source_records)").all() as { name: string }[];
    this.representationColumn = columns.some(column => column.name === "source_representation_json");
    this.hostStructureColumn = columns.some(column => column.name === "host_structure_json");
    this.recordReadSql = sourceRecordReadSql(this.representationColumn, this.hostStructureColumn);
    this.nextCurrentBoundedStatement = new RefreshableStatementHolder(database, (activeDatabase) =>
      activeDatabase.connection.prepare(`${this.recordReadSql.bounded}
        INDEXED BY idx_source_records_current
        WHERE source_records.workspace_id = ? AND source_records.source_id > ?
        ORDER BY source_records.source_id ASC, ${CURRENT_RECORD_ORDER} LIMIT 1`));
    this.currentBoundedStatement = new RefreshableStatementHolder(database, (activeDatabase) =>
      activeDatabase.connection.prepare(`${this.recordReadSql.bounded}
        INDEXED BY idx_source_records_current
        WHERE source_records.workspace_id = ? AND source_records.source_id = ?
        ORDER BY ${CURRENT_RECORD_ORDER} LIMIT 1`));
    // Guarded reads frequently construct this repository and never execute its write statements.
    this.insertStatement = new RefreshableStatementHolder(database, activeDatabase => activeDatabase.connection.prepare(`
      INSERT INTO source_records (
        record_id, workspace_id, source_id, source_version, content_digest,
        evidence_object_id, recorded_at, event_time, valid_from, valid_to,
        operator_id, speaker, scope_class, attribution_context_json, ${this.representationColumn ? "source_representation_json," : ""} ${this.hostStructureColumn ? "host_structure_json," : ""} source_body, retained_content_bytes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${this.representationColumn ? "?," : ""} ${this.hostStructureColumn ? "?," : ""} ?, ?)
      ON CONFLICT(workspace_id, record_id) DO NOTHING
    `));
    this.insertEvidenceBindingStatement = new RefreshableStatementHolder(database, activeDatabase => activeDatabase.connection.prepare(`
      INSERT INTO source_record_evidence_refs (
        workspace_id, record_id, evidence_object_id
      ) VALUES (?, ?, ?)
      ON CONFLICT(workspace_id, record_id, evidence_object_id) DO NOTHING
    `));
  }

  public insert(row: FieldSourceRecordRow): FieldSourceRecordRow {
    if (row.source_representation !== undefined && !this.representationColumn) {
      throw new StorageError("VALIDATION_FAILED", "source representation requires the current storage schema");
    }
    if (!this.hostStructureColumn) {
      throw new StorageError("VALIDATION_FAILED", "source writes require the current host-capable storage schema");
    }
    verifyPersistedSourceRecord(row, this.sha256);
    if (this.findById(row.workspace_id, row.record_id) === null) {
      assertSubjectNotErased(this.database, row.workspace_id, "source_record", row.record_id);
    }
    return persistFieldTransaction(this.database, () => {
      const existing = this.findById(row.workspace_id, row.record_id);
      // A matching erased identity remains a tombstone even when its formerly
      // bound capsule has also been erased. No replay may recreate either body.
      if (existing?.source_body === null && sameRecord(existing, row)) return existing;
      if (row.evidence_object_id !== null && !this.verifiedEvidenceBinding(row.workspace_id, row.evidence_object_id)) {
        throw new Error("source evidence binding requires an active capsule in the same workspace");
      }
      const persisted = insertIdempotent(
        () => this.insertStatement.active().run(
          row.record_id, row.workspace_id, row.source_id, row.source_version,
          row.content_digest, row.evidence_object_id, row.recorded_at, row.event_time,
          row.valid_from, row.valid_to, row.operator_id, row.speaker, row.scope_class,
          row.attribution_context === null ? null : canonicalJson(row.attribution_context),
          ...(this.representationColumn ? [row.source_representation === undefined ? null : canonicalJson(row.source_representation)] : []),
          ...(this.hostStructureColumn ? [row.host_structure === undefined ? null : canonicalJson(row.host_structure)] : []),
          row.source_body, row.source_body === null ? null : Buffer.byteLength(row.source_body, "utf8")
        ),
        () => this.findById(row.workspace_id, row.record_id),
        (existing) => sameRecord(existing, row),
        "source record"
      );
      if (row.evidence_object_id !== null) {
        this.insertEvidenceBindingStatement.active().run(
          row.workspace_id, row.record_id, row.evidence_object_id
        );
      }
      if (persisted.source_body !== null) {
        writeRetainedSourceChunks(this.database, { workspaceId: persisted.workspace_id, kind: "source_record",
          rootId: persisted.record_id, revision: persisted.source_version, digest: persisted.content_digest }, persisted.source_body);
        this.database.connection.prepare(`UPDATE source_records SET retained_content_bytes = ?
          WHERE workspace_id = ? AND record_id = ?`).run(Buffer.byteLength(persisted.source_body, "utf8"),
          persisted.workspace_id, persisted.record_id);
      }
      return persisted;
    }, "source record with evidence binding");
  }

  public readHostInventory(input: HostInventoryReadInput): HostInventoryReadResult {
    return readHostInventory(this.database, input, this.sha256,
      { hostStructure: this.hostStructureColumn, representation: this.representationColumn });
  }

  public readContainerManifest(input: ContainerManifestReadInput): ContainerManifestReadResult {
    return readContainerInventoryManifest(this.database, this, input, {
      hostStructure: this.hostStructureColumn,
      representation: this.representationColumn
    });
  }

  public getHostInventory(workspaceId: string, recordId: string): string | null {
    if (!this.hostStructureColumn) return null;
    const row = this.database.connection.prepare(`SELECT canonical_inventory FROM source_host_inventories
      WHERE workspace_id = ? AND record_id = ? AND octet_length(canonical_inventory) <= ?`)
      .get(workspaceId, recordId, HOST_OCCURRENCE_LIMITS.inventoryBytes) as
      { canonical_inventory: string } | undefined;
    return row?.canonical_inventory ?? null;
  }

  public hasHostCaptureResourceLimit(workspaceId: string, recordId: string): boolean {
    return this.database.connection.prepare(`SELECT 1 FROM source_host_capture_limitations
      WHERE workspace_id = ? AND record_id = ?`).get(workspaceId, recordId) !== undefined;
  }

  public putHostCaptureResourceLimit(workspaceId: string, recordId: string): void {
    const inserted = this.database.connection.prepare(`INSERT OR IGNORE INTO source_host_capture_limitations
      (workspace_id, record_id, reason) SELECT workspace_id, record_id, 'resource_limit' FROM source_records
      WHERE workspace_id = ? AND record_id = ? AND source_body IS NOT NULL AND host_structure_json IS NULL`)
      .run(workspaceId, recordId);
    if (inserted.changes === 0 && !this.hasHostCaptureResourceLimit(workspaceId, recordId)) {
      throw new StorageError("VALIDATION_FAILED", "capture limitation requires a retained uncaptured source");
    }
  }

  public putHostInventory(workspaceId: string, recordId: string, canonicalInventory: string): void {
    const record = this.findById(workspaceId, recordId);
    if (record?.source_body == null || record.host_structure === undefined) {
      throw new StorageError("VALIDATION_FAILED", "host inventory requires a retained captured source");
    }
    const inventory = bindHostOccurrenceInventory(JSON.parse(canonicalInventory), record.source_body);
    if (canonicalJson(inventory) !== canonicalInventory ||
        canonicalJson(describeHostStructure(record, inventory, this.sha256)) !== canonicalJson(record.host_structure)) {
      throw new StorageError("VALIDATION_FAILED", "host inventory binding differs from source");
    }
    const existing = this.getHostInventory(workspaceId, recordId);
    if (existing !== null && existing !== canonicalInventory) throw new StorageError("VALIDATION_FAILED", "host inventory replay mismatch");
    this.database.connection.prepare(`INSERT INTO source_host_inventories VALUES (?, ?, ?)
      ON CONFLICT(workspace_id, record_id) DO NOTHING`).run(workspaceId, recordId, canonicalInventory);
  }

  public verifiedEvidenceBinding(workspaceId: string, evidenceObjectId: string): boolean {
    return this.database.connection.prepare(
      "SELECT 1 FROM evidence_capsules WHERE workspace_id = ? AND object_id = ? AND lifecycle_state = 'active' LIMIT 1"
    ).get(workspaceId, evidenceObjectId) !== undefined;
  }

  public findById(workspaceId: string, recordId: string): FieldSourceRecordRow | null {
    return this.availableRecord(parseOptionalRow(
      cachedReadStatement(this.database, `${this.recordReadSql.full} WHERE workspace_id = ? AND record_id = ? LIMIT 1`)
        .get(workspaceId, recordId),
      fieldSourceRecordParser,
      "source record"
    ));
  }

  public listByWorkspace(workspaceId: string): readonly FieldSourceRecordRow[] {
    const raw = cachedReadStatement(this.database, `${this.recordReadSql.full} WHERE workspace_id = ? ORDER BY record_id`)
      .all(workspaceId);
    return parseRows(raw, fieldSourceRecordParser, "source record").map(row => this.availableRecord(row)!);
  }

  public findCurrent(workspaceId: string, sourceId: string): FieldSourceRecordRow | null {
    this.database.reopenIfClosed();
    return this.availableRecord(parseOptionalRow(this.database.connection.prepare(`${this.recordReadSql.full}
      INDEXED BY idx_source_records_current
      WHERE source_records.workspace_id = ? AND source_records.source_id = ?
      ORDER BY ${CURRENT_RECORD_ORDER} LIMIT 1`).get(workspaceId, sourceId),
    fieldSourceRecordParser, "current source record"));
  }

  public findCurrentBounded(
    workspaceId: string, sourceId: string, byteLimit = 1, offset = 0, allowance?: SourceRecordReadAllowance
  ): BoundedSourceRecordRead | null {
    assertSourceBodyByteLimit(byteLimit);
    if (!Number.isSafeInteger(offset) || offset < 0) throw new StorageError("VALIDATION_FAILED", "invalid source-root byte offset");
    const raw = this.currentBoundedStatement.active().get(workspaceId, sourceId);
    return raw == null ? null : this.readBoundedBody(raw, byteLimit, offset, allowance);
  }

  public findNextCurrentBounded(
    workspaceId: string, afterSourceId: string | null, byteLimit = 1, allowance?: SourceRecordReadAllowance
  ): BoundedSourceRecordRead | null {
    assertSourceBodyByteLimit(byteLimit);
    // Each source-id seek skips that source's entire obsolete-version range.
    const raw = this.nextCurrentBoundedStatement.active().get(workspaceId, afterSourceId ?? "");
    return raw == null ? null : this.readBoundedBody(raw, byteLimit, 0, allowance);
  }

  public listPage(workspaceId: string, options: FieldSourceRecordPageOptions): FieldSourceRecordPage {
    const limit = options.limit;
    if (!Number.isSafeInteger(limit) || limit < 0 || limit > SOURCE_RECORD_PAGE_MAX) {
      throw new Error("invalid source record page limit");
    }
    if (limit === 0) {
      return { rows: [], truncated: true, committedThrough: encodeRecordCursor(options) };
    }
    const afterRecordedAt = options.afterRecordedAt ?? "";
    const afterRecordId = options.afterRecordId ?? "";
    const raw = cachedReadStatement(this.database, `
      ${this.recordReadSql.full}
      WHERE workspace_id = ? AND (recorded_at, record_id) > (?, ?)
      ORDER BY recorded_at ASC, record_id ASC LIMIT ?
    `).all(workspaceId, afterRecordedAt, afterRecordId, limit);
    const rows = parseRows(raw,
      fieldSourceRecordParser,
      "source record"
    ).map(row => this.availableRecord(row)!);
    const last = rows.at(-1);
    return {
      rows: rows.filter((row) => row.source_body !== null),
      truncated: rows.length === limit,
      committedThrough: last === undefined
        ? encodeRecordCursor(options)
        : encodeRecordCursor({ afterRecordedAt: last.recorded_at, afterRecordId: last.record_id })
    };
  }

  public listPageBounded(
    workspaceId: string,
    options: FieldSourceRecordPageOptions & Readonly<{ currentOnly?: true }>,
    byteLimit: number,
    allowance?: SourceRecordReadAllowance
  ): BoundedSourceRecordPage {
    const limit = options.limit;
    if (!Number.isSafeInteger(limit) || limit < 0 || limit > SOURCE_RECORD_PAGE_MAX) {
      throw new Error("invalid source record page limit");
    }
    assertSourceBodyByteLimit(byteLimit);
    if (limit === 0) {
      return { rows: [], truncated: true, committedThrough: encodeRecordCursor(options) };
    }
    const afterRecordedAt = options.afterRecordedAt ?? "";
    const afterRecordId = options.afterRecordId ?? "";
    const raw = cachedReadStatement(this.database, `
      ${options.currentOnly ? this.recordReadSql.boundedCurrentPage : this.recordReadSql.bounded}
      WHERE workspace_id = ? AND (recorded_at, record_id) > (?, ?)
      ORDER BY recorded_at ASC, record_id ASC LIMIT ?
    `).all(workspaceId, afterRecordedAt, afterRecordId, limit);
    const rows: BoundedSourceRecordRead[] = [];
    const recordWork = options.currentOnly ? BOUNDED_CURRENT_SOURCE_PAGE_RECORD_WORK : BOUNDED_SOURCE_RECORD_READ_WORK;
    const currentLookupWork = recordWork - BOUNDED_SOURCE_RECORD_READ_WORK;
    let work = 0, bytes = 0;
    for (const row of raw) {
      const read = this.readBoundedBody(row, byteLimit, 0, { workLimit: (allowance?.workLimit ?? Infinity) - work - currentLookupWork,
        nativeByteLimit: (allowance?.nativeByteLimit ?? Infinity) - bytes });
      rows.push(read);
      work += (read.rowsRead === 0 ? 0 : recordWork) + read.dependencyWork;
      bytes += read.nativeBytes + read.metadataBytes;
      if (read.resourceLimited) break;
    }
    const last = rows.at(-1)?.record;
    return {
      rows,
      truncated: rows.length === limit,
      committedThrough: last == null
        ? encodeRecordCursor(options)
        : encodeRecordCursor({ afterRecordedAt: last.recorded_at, afterRecordId: last.record_id })
      , unavailable: rows.some((row) => row.record === null || row.unavailable === true || row.record.source_body === null && row.bodyBytes > 0)
    };
  }

  public findByIdBounded(
    workspaceId: string,
    recordId: string,
    byteLimit: number,
    offset: number,
    allowance?: SourceRecordReadAllowance
  ): BoundedSourceRecordRead | null {
    assertSourceBodyByteLimit(byteLimit);
    if (!Number.isSafeInteger(offset) || offset < 0) {
      throw new Error("invalid source-root byte offset");
    }
    const tightPayloadAllowance = allowance?.nativeByteLimit !== undefined
      && (allowance.nativeByteLimit < RETAINED_SOURCE_READ_RESERVATION
        || allowance.baseByteReservation === RETAINED_SOURCE_PAYLOAD_MIN_RESERVATION);
    if (tightPayloadAllowance && allowance.nativeByteLimit < RETAINED_SOURCE_PAYLOAD_MIN_RESERVATION) {
      return {
        record: null,
        bodyBytes: 0,
        prefixBytes: 0,
        invalidOffset: false,
        evidenceVerified: false,
        nativeBytes: 0,
        metadataBytes: 0,
        dependencyWork: 0,
        rowsRead: 0,
        resourceLimited: true
      };
    }
    const admissibleMetadataMax = tightPayloadAllowance
      ? Math.min(SOURCE_METADATA_BYTE_MAX, allowance.nativeByteLimit - RETAINED_SOURCE_NON_METADATA_RESERVATION)
      : SOURCE_METADATA_BYTE_MAX;
    const raw = cachedReadStatement(this.database, this.recordReadSql.boundedById)
      .get(admissibleMetadataMax, workspaceId, recordId);
    if (raw === undefined || raw === null) return null;
    const bodyAllowance = tightPayloadAllowance
      ? { ...allowance, baseByteReservation: RETAINED_SOURCE_PAYLOAD_MIN_RESERVATION }
      : allowance;
    return this.readBoundedBody(raw, byteLimit, offset, bodyAllowance, admissibleMetadataMax);
  }

  private availableRecord(row: FieldSourceRecordRow | null): FieldSourceRecordRow | null {
    if (row === null || row.source_body === null) return row;
    return readSourceProjectionDependencies(this.database, row, CURRENT_RECORD_ORDER).available ? row : { ...row, source_body: null };
  }

  private readBoundedBody(
    value: unknown,
    byteLimit: number,
    offset: number,
    allowance?: SourceRecordReadAllowance,
    admissibleMetadataMax = SOURCE_METADATA_BYTE_MAX
  ): BoundedSourceRecordRead {
    const row = readRecord(value, "bounded source record");
    const measuredMetadataBytes = typeof row.metadata_bytes === "number" ? row.metadata_bytes : undefined;
    if (
      row.metadata_type_valid !== 1 ||
      measuredMetadataBytes === undefined ||
      measuredMetadataBytes > SOURCE_METADATA_BYTE_MAX
    ) {
      return {
        record: null,
        bodyBytes: boundedBodyBytes(row),
        prefixBytes: 0,
        invalidOffset: false,
        evidenceVerified: false,
        nativeBytes: 0,
        metadataBytes: BOUNDED_METADATA_QUOTE_BYTES,
        dependencyWork: 0,
        unavailable: true
      };
    }
    if (measuredMetadataBytes > admissibleMetadataMax || row.metadata_limited === 1) {
      return {
        record: null,
        bodyBytes: boundedBodyBytes(row),
        prefixBytes: 0,
        invalidOffset: false,
        evidenceVerified: false,
        nativeBytes: 0,
        metadataBytes: BOUNDED_METADATA_QUOTE_BYTES,
        dependencyWork: 0,
        resourceLimited: true
      };
    }
    const nativeMetadataBytes = [...SOURCE_METADATA_COLUMNS, "effective_evidence_object_id"]
      .reduce((sum, column) => sum + valueByteLen(row[column]), 0);
    const decoded: Record<string, string | null> = {};
    let effectiveEvidenceObjectId: string | null;
    let source: FieldSourceRecordRow;
    try {
      for (const column of SOURCE_METADATA_COLUMNS) decoded[column] = decodeBoundedField(row[column]);
      effectiveEvidenceObjectId = decodeBoundedField(row.effective_evidence_object_id);
      source = fieldSourceRecordParser.parse({ ...decoded, source_body: null });
    } catch {
      return {
        record: null,
        bodyBytes: boundedBodyBytes(row),
        prefixBytes: 0,
        invalidOffset: false,
        evidenceVerified: false,
        nativeBytes: 0,
        metadataBytes: nativeMetadataBytes,
        dependencyWork: 0,
        unavailable: true
      };
    }
    // Keep the chronological cursor and visit for superseded rows without opening their bodies.
    if (row.is_current === 0) return { record: source, bodyBytes: 0, prefixBytes: 0, invalidOffset: false,
      evidenceVerified: false, nativeBytes: 0, metadataBytes: nativeMetadataBytes, dependencyWork: 0 };
    const verified = effectiveEvidenceObjectId !== null && cachedReadStatement(this.database, `
      SELECT 1 FROM source_record_evidence_refs ref JOIN evidence_capsules e
        ON e.object_id = ref.evidence_object_id AND e.workspace_id = ref.workspace_id
      WHERE ref.workspace_id = ? AND ref.record_id = ? AND ref.evidence_object_id = ?
        AND e.lifecycle_state = 'active' LIMIT 1`).get(source.workspace_id, source.record_id,
      effectiveEvidenceObjectId) !== undefined;
    const dependencyAllowance = allowance?.nativeByteLimit !== undefined &&
      allowance.baseByteReservation === RETAINED_SOURCE_PAYLOAD_MIN_RESERVATION
      ? {
        ...allowance,
        nativeByteLimit: Math.max(0, allowance.nativeByteLimit - nativeMetadataBytes),
        baseByteReservation: RETAINED_SOURCE_CHUNK_RESERVATION
      }
      : allowance;
    const dependencies = readSourceProjectionDependencies(this.database, source, CURRENT_RECORD_ORDER, dependencyAllowance);
    const body = !dependencies.available || typeof row.source_body_bytes !== "number"
      ? { prefix: null, nativeBytes: 0, metadataBytes: 0, chunkEnd: undefined }
      : readRetainedSourceChunk(this.database, { workspaceId: source.workspace_id, kind: "source_record",
        rootId: source.record_id, revision: source.source_version, digest: source.content_digest },
      offset, byteLimit, row.source_body_bytes);
    const bodyBytes = !dependencies.available && !dependencies.resourceLimited && !dependencies.unavailable
      ? 0
      : boundedBodyBytes(row);
    const receipt = {
      bodyBytes,
      ...(body.chunkEnd === undefined ? {} : { chunkEnd: body.chunkEnd }),
      evidenceVerified: verified,
      nativeBytes: body.nativeBytes,
      metadataBytes: nativeMetadataBytes + body.metadataBytes + dependencies.metadataBytes,
      dependencyWork: dependencies.work,
      ...(dependencies.resourceLimited ? { resourceLimited: true } : {}),
      ...(dependencies.unavailable ? { unavailable: true } : {})
    };
    const evidenceId = verified ? effectiveEvidenceObjectId : null;
    const prefix = body.prefix;
    const invalidOffset = prefix === null ? offset !== 0
      : offset > bodyBytes || (offset < bodyBytes && prefix.length > 0 && (prefix[0]! & 0xc0) === 0x80);
    const trimmed = prefix === null || invalidOffset ? null : trimUtf8Prefix(prefix, byteLimit);
    return {
      ...receipt,
      record: Object.freeze({ ...source, evidence_object_id: evidenceId, source_body: trimmed?.toString("utf8") ?? null }),
      prefixBytes: trimmed?.length ?? 0,
      invalidOffset
    };
  }

  public listEvidenceBindings(workspaceId: string): readonly FieldSourceEvidenceBindingRow[] {
    return parseRows(
      cachedReadStatement(this.database, `
        SELECT workspace_id, record_id, evidence_object_id
        FROM source_record_evidence_refs
        WHERE workspace_id = ?
        ORDER BY record_id, evidence_object_id
      `).all(workspaceId),
      fieldSourceEvidenceBindingParser,
      "source evidence binding"
    );
  }

  /** Enforces existence, erase-barrier/quarantine, body retention, and currentness in one workspace-scoped query. */
  public readTargetAvailability(
    workspaceId: string,
    recordId: string,
    onRead?: (rowsRead: number, bytesRead: number) => void
  ): "ok" | "not_found" | "erased_or_quarantined" | "not_current" {
    const raw = cachedReadStatement(this.database, `
      SELECT
        source_body IS NOT NULL AS has_body,
        ${sourceRecordEraseAndQuarantineColumnsSql("source_records")},
        ${IS_CURRENT_RECORD_SQL} AS is_current
      FROM source_records
      WHERE workspace_id = ? AND record_id = ?
      LIMIT 1
    `).get(workspaceId, recordId);
    onRead?.(raw === undefined ? 0 : 1, raw === undefined ? 0 : Buffer.byteLength(JSON.stringify(raw)));
    if (raw === undefined) return "not_found";
    const row = readRecord(raw, "source target availability");
    if (readIntegerField(row, "erased") === 1
      || readIntegerField(row, "quarantined") === 1
      || readIntegerField(row, "has_body") !== 1) {
      return "erased_or_quarantined";
    }
    return readIntegerField(row, "is_current") === 1 ? "ok" : "not_current";
  }
}

const sharedRecordRepos = new WeakMap<StorageDatabase, Readonly<{
  version: number; sha256: FieldContractSha256; repo: SqliteFieldSourceRecordRepo;
}>>();
/** The record repository is stateless; one per connection compiles its statements once instead of per call.
 * Migrations run before a connection is wrapped, so its column presence is fixed per connection version. */
export function sharedSourceRecordRepo(database: StorageDatabase, sha256: FieldContractSha256): SqliteFieldSourceRecordRepo {
  const version = database.getConnectionVersion(), cached = sharedRecordRepos.get(database);
  if (cached !== undefined && cached.version === version && cached.sha256 === sha256) return cached.repo;
  const repo = new SqliteFieldSourceRecordRepo(database, sha256);
  sharedRecordRepos.set(database, { version, sha256, repo });
  return repo;
}

export class SqliteFieldSourceSpanRepo implements FieldSourceSpanRepo {
  private readonly insertStatement;
  private readonly selectStatement;
  private readonly listStatement;

  public constructor(
    database: StorageDatabase,
    private readonly sha256: FieldContractSha256
  ) {
    this.insertStatement = database.connection.prepare(`
      INSERT INTO source_spans (
        span_id, record_id, start_offset, end_offset, purpose, producer_version,
        workspace_id, recorded_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(workspace_id, span_id) DO NOTHING
    `);
    this.selectStatement = database.connection.prepare(
      `${SPAN_SELECT} WHERE workspace_id = ? AND span_id = ? LIMIT 1`
    );
    this.listStatement = database.connection.prepare(
      `${SPAN_SELECT} WHERE workspace_id = ? ORDER BY span_id`
    );
  }

  public insert(row: FieldSourceSpanRow): FieldSourceSpanRow {
    verifyPersistedSourceSpan(row, this.sha256);
    return insertIdempotent(
      () => this.insertStatement.run(
        row.span_id,
        row.record_id,
        row.start_offset,
        row.end_offset,
        row.purpose,
        row.producer_version,
        row.workspace_id,
        row.recorded_at
      ),
      () => this.findById(row.workspace_id, row.span_id),
      (existing) => sameSpan(existing, row),
      "source span"
    );
  }

  public findById(workspaceId: string, spanId: string): FieldSourceSpanRow | null {
    return parseOptionalRow(
      this.selectStatement.get(workspaceId, spanId),
      fieldSourceSpanParser,
      "source span"
    );
  }

  public listByWorkspace(workspaceId: string): readonly FieldSourceSpanRow[] {
    return parseRows(this.listStatement.all(workspaceId), fieldSourceSpanParser, "source span");
  }
}

export function encodeRecordCursor(input: Readonly<{
  readonly afterRecordedAt?: string | null;
  readonly afterRecordId?: string | null;
}>): string | null {
  if (input.afterRecordedAt == null || input.afterRecordedAt === "" ||
      input.afterRecordId == null || input.afterRecordId === "") {
    return null;
  }
  return `r:${input.afterRecordedAt}\t${input.afterRecordId}`;
}

export function parseRecordCursor(cursor: string | null | undefined): Readonly<{
  readonly afterRecordedAt: string | null;
  readonly afterRecordId: string | null;
}> {
  if (cursor == null) {
    return { afterRecordedAt: null, afterRecordId: null };
  }
  const [timestamp, recordId, extra] = cursor.slice(2).split("\t");
  if (!cursor.startsWith("r:") || !IsoDatetimeStringSchema.safeParse(timestamp).success ||
      recordId === undefined || recordId.length === 0 || /[\r\n]/u.test(recordId) || extra !== undefined) {
    throw new StorageError("VALIDATION_FAILED", "Invalid source-record cursor.");
  }
  return {
    afterRecordedAt: timestamp!,
    afterRecordId: recordId
  };
}

function sameSpan(existing: FieldSourceSpanRow, incoming: FieldSourceSpanRow): boolean {
  return existing.record_id === incoming.record_id &&
    existing.start_offset === incoming.start_offset &&
    existing.end_offset === incoming.end_offset &&
    existing.purpose === incoming.purpose &&
    existing.producer_version === incoming.producer_version;
}

function assertSourceBodyByteLimit(byteLimit: number): void {
  if (!Number.isSafeInteger(byteLimit) || byteLimit < 1 || byteLimit > SOURCE_BODY_BYTE_MAX) {
    throw new Error("invalid source-root byte limit");
  }
}


export function trimUtf8Prefix(bytes: Buffer, byteLimit: number): Buffer {
  if (bytes.length === 0) return bytes;
  let end = Math.min(bytes.length, byteLimit);
  let last = end - 1;
  while (last > 0 && (bytes[last]! & 0xc0) === 0x80) last -= 1;
  const lead = bytes[last]!;
  const width = lead < 0x80 ? 1 : lead < 0xe0 ? 2 : lead < 0xf0 ? 3 : 4;
  if (last + width > end) end = last;
  return bytes.subarray(0, end);
}
