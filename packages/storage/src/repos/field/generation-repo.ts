import {
  compareUtcInstants,
  type FieldContractSha256,
  type ProjectionGenerationStatus
} from "@do-soul/alaya-protocol";
import { StorageError } from "../../shared/errors.js";
import type { StorageDatabase } from "../../sqlite/db.js";
import { parseOptionalRow } from "../shared/parse-row.js";
import { verifyPersistedGeneration } from "./identity.js";
import {
  fieldProjectionGenerationParser,
  fieldProjectionArtifactsParser,
  fieldProjectionPinParser,
  fieldProjectionPointerParser,
  persistFieldTransaction,
  persistFieldWrite
} from "./mappers/mappers.js";
import type {
  FieldProjectionGenerationRepo,
  FieldProjectionArtifactsRow,
  FieldProjectionGenerationRow,
  FieldProjectionPinRow,
  FieldProjectionPointerRow
} from "./ports.js";

const GENERATION_SELECT = `
  SELECT generation_id, workspace_id, operator_manifest_digest, operator_versions_json,
         schema_version, input_event_frontier, governance_frontier, status, recorded_at
  FROM projection_generations
`;

const MAX_VERIFIED_GENERATIONS = 512;

export type FieldProjectionCausalWatermarks = Readonly<{
  readonly source_event_seq?: bigint | number | string;
  readonly workspace_gov_seq?: bigint | number | string;
  readonly temporal_gov_seq?: bigint | number | string;
}>;

export class SqliteFieldProjectionGenerationRepo implements FieldProjectionGenerationRepo {
  private readonly verifiedGenerations = new Set<string>();
  private readonly insertStatement;
  private readonly selectPinnedStatement;
  private readonly updateStatusStatement;
  private readonly retirePreviousStatement;
  private readonly upsertPointerStatement;
  private readonly selectPointerStatement;
  private readonly insertPinStatement;
  private readonly selectPinStatement;
  private readonly renewPinStatement;
  private readonly releasePinStatement;
  private readonly deleteCollectableRetiredStatement;
  private readonly insertArtifactsStatement;
  private readonly selectArtifactsStatement;

  public constructor(
    private readonly database: StorageDatabase,
    private readonly sha256: FieldContractSha256
  ) {
    if (!database.connection.readonly) {
      try {
        this.ensureWatermarkTables();
      } catch {
        // Read-only or restricted connections fall back gracefully; writes ensure tables inside transactions.
      }
    }
    this.insertStatement = database.connection.prepare(`
      INSERT INTO projection_generations (
        generation_id, workspace_id, operator_manifest_digest, operator_versions_json,
        schema_version, input_event_frontier, governance_frontier, status, recorded_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(workspace_id, generation_id) DO NOTHING
    `);
    this.selectPinnedStatement = database.connection.prepare(
      `${GENERATION_SELECT} WHERE workspace_id = ? AND generation_id = ? LIMIT 1`
    );
    this.updateStatusStatement = database.connection.prepare(`
      UPDATE projection_generations SET status = ?
      WHERE workspace_id = ? AND generation_id = ?
    `);
    this.retirePreviousStatement = database.connection.prepare(`
      UPDATE projection_generations SET status = 'retired'
      WHERE workspace_id = ? AND status = 'active' AND generation_id != ?
    `);
    this.upsertPointerStatement = database.connection.prepare(`
      INSERT INTO projection_generation_pointer (
        workspace_id, active_generation_id, activated_at
      ) VALUES (?, ?, ?)
      ON CONFLICT(workspace_id) DO UPDATE SET
        active_generation_id = excluded.active_generation_id,
        activated_at = excluded.activated_at
    `);
    this.selectPointerStatement = database.connection.prepare(`
      SELECT workspace_id, active_generation_id, activated_at
      FROM projection_generation_pointer WHERE workspace_id = ? LIMIT 1
    `);
    this.insertPinStatement = database.connection.prepare(`
      INSERT INTO projection_pins (
        workspace_id, generation_id, reader_id, pinned_at, expires_at, released_at
      ) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(workspace_id, generation_id, reader_id) DO NOTHING
    `);
    this.selectPinStatement = database.connection.prepare(`
      SELECT workspace_id, generation_id, reader_id, pinned_at, expires_at, released_at
      FROM projection_pins
      WHERE workspace_id = ? AND generation_id = ? AND reader_id = ? LIMIT 1
    `);
    this.releasePinStatement = database.connection.prepare(`
      UPDATE projection_pins SET released_at = ?
      WHERE workspace_id = ? AND generation_id = ? AND reader_id = ?
        AND released_at IS NULL
    `);
    this.renewPinStatement = database.connection.prepare(`
      UPDATE projection_pins SET expires_at = ?
      WHERE workspace_id = ? AND generation_id = ? AND reader_id = ?
        AND released_at IS NULL AND alaya_utc_compare(expires_at, ?) > 0 AND alaya_utc_compare(expires_at, ?) < 0
    `);
    this.deleteCollectableRetiredStatement = database.connection.prepare(`
      DELETE FROM projection_generations
      WHERE workspace_id = ? AND generation_id = ? AND status = 'retired'
        AND NOT EXISTS (
          SELECT 1 FROM projection_generation_pointer
          WHERE workspace_id = ? AND active_generation_id = ?
        )
        AND NOT EXISTS (
          SELECT 1 FROM projection_pins
          WHERE workspace_id = ? AND generation_id = ?
            AND released_at IS NULL AND alaya_utc_compare(expires_at, ?) > 0
        )
    `);
    this.insertArtifactsStatement = database.connection.prepare(`
      INSERT INTO projection_generation_artifacts (
        workspace_id, generation_id, artifact_digest, artifacts_json, recorded_at
      ) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(workspace_id, generation_id) DO NOTHING
    `);
    this.selectArtifactsStatement = database.connection.prepare(`
      SELECT workspace_id, generation_id, artifact_digest, artifacts_json, recorded_at
      FROM projection_generation_artifacts
      WHERE workspace_id = ? AND generation_id = ? LIMIT 1
    `);
  }

  public insert(
    row: FieldProjectionGenerationRow,
    watermarks?: FieldProjectionCausalWatermarks
  ): FieldProjectionGenerationRow {
    rejectActiveStatus(row.status);
    verifyPersistedGeneration(row, this.sha256);
    const persisted = persistFieldTransaction(this.database, () => {
      this.ensureWatermarkTables();
      const info = this.insertStatement.run(
        row.generation_id, row.workspace_id, row.operator_manifest_digest,
        row.operator_versions_json, row.schema_version, row.input_event_frontier,
        row.governance_frontier, row.status, row.recorded_at
      );
      if (info.changes === 1) {
        this.recordGenerationWatermark(row.workspace_id, row.generation_id, row.recorded_at, watermarks, false);
      }
      const existing = parseOptionalRow(
        this.selectPinnedStatement.get(row.workspace_id, row.generation_id),
        fieldProjectionGenerationParser,
        "projection generation"
      );
      if (existing === null) {
        throw new StorageError("QUERY_FAILED", "Failed to persist projection generation.");
      }
      if (!sameGeneration(existing, row)) {
        throw new StorageError("CONFLICT", "projection generation identity collision.");
      }
      verifyPersistedGeneration(existing, this.sha256);
      if (info.changes === 0) {
        this.recordGenerationWatermark(row.workspace_id, row.generation_id, row.recorded_at, watermarks, true);
      }
      return existing;
    }, "projection generation");
    this.rememberVerifiedGeneration(persisted);
    return persisted;
  }

  public persistStatus(
    workspaceId: string,
    generationId: string,
    status: ProjectionGenerationStatus
  ): FieldProjectionGenerationRow {
    rejectActiveStatus(status);
    return persistFieldWrite(() => {
      const pointer = this.readPointer(workspaceId);
      if (pointer?.active_generation_id === generationId) {
        throw new StorageError("VALIDATION_FAILED", "pointed generation requires pointer swap");
      }
      this.updateStatusStatement.run(status, workspaceId, generationId);
      const row = this.readPinned(workspaceId, generationId);
      if (row === null) {
        throw new StorageError("NOT_FOUND", "projection generation is missing");
      }
      return row;
    }, "projection generation status");
  }

  public activatePointer(pointer: FieldProjectionPointerRow): FieldProjectionPointerRow {
    return persistFieldTransaction(this.database, () => {
      this.ensureWatermarkTables();
      const target = this.readPinned(pointer.workspace_id, pointer.active_generation_id);
      if (target === null) {
        throw new StorageError("NOT_FOUND", "projection generation is missing");
      }
      if (target.status !== "verified" && target.status !== "active") {
        throw new StorageError(
          "VALIDATION_FAILED",
          "projection generation must be verified before activation"
        );
      }
      const current = this.readPointer(pointer.workspace_id);
      if (current !== null && current.active_generation_id !== pointer.active_generation_id) {
        const hasCurrentWm = this.database.connection.prepare(
          "SELECT 1 FROM field_projection_watermarks WHERE workspace_id = ? AND generation_id = ? LIMIT 1"
        ).get(pointer.workspace_id, current.active_generation_id) !== undefined;
        const hasTargetWm = this.database.connection.prepare(
          "SELECT 1 FROM field_projection_watermarks WHERE workspace_id = ? AND generation_id = ? LIMIT 1"
        ).get(pointer.workspace_id, pointer.active_generation_id) !== undefined;
        if (!hasCurrentWm && hasTargetWm) {
          // Writable upgrade baseline for a pre-watermark active legacy generation.
          this.database.connection.prepare(`
            INSERT OR IGNORE INTO field_projection_watermarks (
              workspace_id, generation_id, generation_seq,
              source_event_seq, workspace_gov_seq, temporal_gov_seq, recorded_at
            ) VALUES (?, ?, 0, 0, 0, 0, ?)
          `).run(pointer.workspace_id, current.active_generation_id, current.activated_at);
        } else if (!hasTargetWm) {
          const workspaceHasAnyWatermark = this.database.connection.prepare(
            "SELECT 1 FROM field_projection_watermarks WHERE workspace_id = ? LIMIT 1"
          ).get(pointer.workspace_id) !== undefined;
          if (hasCurrentWm || workspaceHasAnyWatermark) {
            throw new StorageError(
              "CONFLICT",
              "projection generation pointer ratchet cannot move backward"
            );
          }
        }
        const ratchetCheck = this.database.connection.prepare(`
          SELECT
            CASE WHEN (
              target.generation_seq > current.generation_seq
              AND target.source_event_seq >= current.source_event_seq
              AND target.workspace_gov_seq >= current.workspace_gov_seq
              AND target.temporal_gov_seq >= current.temporal_gov_seq
            ) THEN 1 ELSE 0 END AS allowed
          FROM field_projection_watermarks AS current
          JOIN field_projection_watermarks AS target
            ON target.workspace_id = ? AND target.generation_id = ?
          WHERE current.workspace_id = ? AND current.generation_id = ?
          LIMIT 1
        `).get(
          pointer.workspace_id,
          pointer.active_generation_id,
          pointer.workspace_id,
          current.active_generation_id
        ) as { readonly allowed: number } | undefined;
        if (ratchetCheck !== undefined && ratchetCheck.allowed !== 1) {
          throw new StorageError(
            "CONFLICT",
            "projection generation pointer ratchet cannot move backward"
          );
        }
      }
      this.upsertPointerStatement.run(
        pointer.workspace_id, pointer.active_generation_id, pointer.activated_at
      );
      this.retirePreviousStatement.run(pointer.workspace_id, pointer.active_generation_id);
      this.updateStatusStatement.run(
        "active", pointer.workspace_id, pointer.active_generation_id
      );
      return this.readPointer(pointer.workspace_id) ?? pointer;
    }, "projection generation pointer");
  }

  public pin(pin: FieldProjectionPinRow): FieldProjectionPinRow {
    if (this.readPinned(pin.workspace_id, pin.generation_id) === null) {
      throw new StorageError("NOT_FOUND", "projection generation is missing");
    }
    return persistFieldWrite(() => {
      this.insertPinStatement.run(
        pin.workspace_id,
        pin.generation_id,
        pin.reader_id,
        pin.pinned_at,
        pin.expires_at,
        pin.released_at
      );
      const row = this.readPin(pin.workspace_id, pin.generation_id, pin.reader_id);
      if (row === null) {
        throw new StorageError("QUERY_FAILED", "Failed to persist projection pin.");
      }
      if (!samePin(row, pin)) {
        throw new StorageError("CONFLICT", "projection pin identity collision.");
      }
      return row;
    }, "projection pin");
  }

  public releasePin(input: Readonly<{
    readonly workspace_id: string;
    readonly generation_id: string;
    readonly reader_id: string;
    readonly released_at: string;
  }>): FieldProjectionPinRow {
    return persistFieldTransaction(this.database, () => {
      this.releasePinStatement.run(
        input.released_at,
        input.workspace_id,
        input.generation_id,
        input.reader_id
      );
      const row = this.readPin(input.workspace_id, input.generation_id, input.reader_id);
      if (row === null) throw new StorageError("NOT_FOUND", "projection pin is missing");
      return row;
    }, "projection pin release");
  }

  public renewPin(input: Readonly<{
    readonly workspace_id: string;
    readonly generation_id: string;
    readonly reader_id: string;
    readonly renewed_at: string;
    readonly expires_at: string;
  }>): FieldProjectionPinRow {
    return persistFieldTransaction(this.database, () => {
      this.renewPinStatement.run(
        input.expires_at,
        input.workspace_id,
        input.generation_id,
        input.reader_id,
        input.renewed_at,
        input.expires_at
      );
      const row = this.readPin(input.workspace_id, input.generation_id, input.reader_id);
      if (row === null || row.released_at !== null || utcInstantAtOrBefore(row.expires_at, input.renewed_at)) {
        throw new StorageError("NOT_FOUND", "projection pin is missing, released, or expired");
      }
      return row;
    }, "projection pin renewal");
  }

  public readPin(
    workspaceId: string,
    generationId: string,
    readerId: string
  ): FieldProjectionPinRow | null {
    return parseOptionalRow(
      this.selectPinStatement.get(workspaceId, generationId, readerId),
      fieldProjectionPinParser,
      "projection pin"
    );
  }

  public collectRetired(workspaceId: string, asOf: string): readonly string[] {
    return persistFieldTransaction(this.database, () => {
      const hasWatermarks = this.hasWatermarkTables();
      const candidates = this.database.connection.prepare(hasWatermarks ? `
        SELECT generation.generation_id FROM projection_generations AS generation
        LEFT JOIN field_projection_watermarks AS wm
          ON wm.workspace_id = generation.workspace_id
         AND wm.generation_id = generation.generation_id
        WHERE generation.workspace_id = ? AND generation.status = 'retired'
          AND NOT EXISTS (
            SELECT 1 FROM projection_generation_pointer AS pointer
            WHERE pointer.workspace_id = generation.workspace_id
              AND pointer.active_generation_id = generation.generation_id
          )
          AND NOT EXISTS (
            SELECT 1 FROM projection_pins AS pin
            WHERE pin.workspace_id = generation.workspace_id
              AND pin.generation_id = generation.generation_id
              AND pin.released_at IS NULL AND alaya_utc_compare(pin.expires_at, ?) > 0
          )
        ORDER BY COALESCE(wm.generation_seq, 0) ASC, generation.recorded_at ASC, generation.generation_id ASC
      ` : `
        SELECT generation.generation_id FROM projection_generations AS generation
        WHERE generation.workspace_id = ? AND generation.status = 'retired'
          AND NOT EXISTS (
            SELECT 1 FROM projection_generation_pointer AS pointer
            WHERE pointer.workspace_id = generation.workspace_id
              AND pointer.active_generation_id = generation.generation_id
          )
          AND NOT EXISTS (
            SELECT 1 FROM projection_pins AS pin
            WHERE pin.workspace_id = generation.workspace_id
              AND pin.generation_id = generation.generation_id
              AND pin.released_at IS NULL AND alaya_utc_compare(pin.expires_at, ?) > 0
          )
        ORDER BY generation.recorded_at ASC, generation.generation_id ASC
      `).all(workspaceId, asOf) as readonly Readonly<{ generation_id: string }>[];
      const deleteWatermark = hasWatermarks
        ? this.database.connection.prepare(
          "DELETE FROM field_projection_watermarks WHERE workspace_id = ? AND generation_id = ?"
        )
        : undefined;
      const collected: string[] = [];
      for (const candidate of candidates) {
        const result = this.deleteCollectableRetiredStatement.run(
          workspaceId,
          candidate.generation_id,
          workspaceId,
          candidate.generation_id,
          workspaceId,
          candidate.generation_id,
          asOf
        );
        if (result.changes === 1) {
          deleteWatermark?.run(workspaceId, candidate.generation_id);
          collected.push(candidate.generation_id);
        }
      }
      return Object.freeze(collected);
    }, "retired projection generation collection");
  }

  public putArtifacts(row: FieldProjectionArtifactsRow): FieldProjectionArtifactsRow {
    if (this.readPinned(row.workspace_id, row.generation_id) === null) {
      throw new StorageError("NOT_FOUND", "projection generation is missing");
    }
    return persistFieldWrite(() => {
      this.insertArtifactsStatement.run(
        row.workspace_id,
        row.generation_id,
        row.artifact_digest,
        row.artifacts_json,
        row.recorded_at
      );
      const existing = this.readArtifacts(row.workspace_id, row.generation_id);
      if (existing === null) {
        throw new StorageError("QUERY_FAILED", "Failed to persist projection generation artifacts.");
      }
      if (existing.artifact_digest !== row.artifact_digest ||
          existing.artifacts_json !== row.artifacts_json) {
        throw new StorageError("CONFLICT", "projection generation artifacts identity collision.");
      }
      return existing;
    }, "projection generation artifacts");
  }

  public readArtifacts(
    workspaceId: string,
    generationId: string
  ): FieldProjectionArtifactsRow | null {
    return parseOptionalRow(
      this.selectArtifactsStatement.get(workspaceId, generationId),
      fieldProjectionArtifactsParser,
      "projection generation artifacts"
    );
  }

  public readActive(workspaceId: string): FieldProjectionGenerationRow | null {
    const pointer = this.readPointer(workspaceId);
    return pointer === null
      ? null
      : this.readPinned(workspaceId, pointer.active_generation_id);
  }

  public readPinned(
    workspaceId: string,
    generationId: string
  ): FieldProjectionGenerationRow | null {
    const row = parseOptionalRow(
      this.selectPinnedStatement.get(workspaceId, generationId),
      fieldProjectionGenerationParser,
      "projection generation"
    );
    if (row !== null) {
      const key = generationTupleKey(row);
      if (!this.verifiedGenerations.has(key)) {
        verifyPersistedGeneration(row, this.sha256);
        this.rememberVerifiedGeneration(row, key);
      }
    }
    return row;
  }

  private rememberVerifiedGeneration(
    row: FieldProjectionGenerationRow,
    key = generationTupleKey(row)
  ): void {
    if (this.verifiedGenerations.has(key)) return;
    if (this.verifiedGenerations.size >= MAX_VERIFIED_GENERATIONS) {
      const oldest = this.verifiedGenerations.values().next().value;
      if (oldest !== undefined) this.verifiedGenerations.delete(oldest);
    }
    this.verifiedGenerations.add(key);
  }

  public readByGenerationIds(
    workspaceId: string,
    generationIds: readonly string[]
  ): readonly FieldProjectionGenerationRow[] {
    const unique = [...new Set(generationIds)];
    if (unique.length !== 1) {
      throw new StorageError("VALIDATION_FAILED", "mixed generation read is forbidden");
    }
    const row = this.readPinned(workspaceId, unique[0]!);
    return Object.freeze(row === null ? [] : [row]);
  }

  private readPointer(workspaceId: string): FieldProjectionPointerRow | null {
    return parseOptionalRow(
      this.selectPointerStatement.get(workspaceId),
      fieldProjectionPointerParser,
      "projection generation pointer"
    );
  }

  private ensureWatermarkTables(): void {
    this.database.connection.exec(`
      CREATE TABLE IF NOT EXISTS field_projection_watermark_clock (
        workspace_id TEXT PRIMARY KEY,
        last_generation_seq INTEGER NOT NULL CHECK (typeof(last_generation_seq) = 'integer' AND last_generation_seq >= 0)
      );
      CREATE TABLE IF NOT EXISTS field_projection_watermarks (
        workspace_id TEXT NOT NULL,
        generation_id TEXT NOT NULL,
        generation_seq INTEGER NOT NULL,
        source_event_seq INTEGER NOT NULL,
        workspace_gov_seq INTEGER NOT NULL,
        temporal_gov_seq INTEGER NOT NULL,
        recorded_at TEXT NOT NULL,
        PRIMARY KEY (workspace_id, generation_id)
      );
    `);
  }

  private hasWatermarkTables(): boolean {
    const row = this.database.connection.prepare(`
      SELECT COUNT(*) AS count
      FROM sqlite_master
      WHERE type = 'table' AND name IN ('field_projection_watermark_clock', 'field_projection_watermarks')
    `).get() as { readonly count: number };
    return row.count === 2;
  }

  private hasTable(tableName: string): boolean {
    return this.database.connection.prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1"
    ).get(tableName) !== undefined;
  }

  private hasColumn(tableName: string, columnName: string): boolean {
    if (!this.hasTable(tableName)) return false;
    const columns = this.database.connection.prepare(`PRAGMA table_info(${tableName})`)
      .all() as readonly { readonly name: string }[];
    return columns.some((column) => column.name === columnName);
  }

  private recordGenerationWatermark(
    workspaceId: string,
    generationId: string,
    recordedAt: string,
    explicit?: FieldProjectionCausalWatermarks,
    reobserveOnly = false
  ): void {
    const obsParams: unknown[] = [];
    let sourceExpr = "0";
    if (explicit?.source_event_seq !== undefined) {
      sourceExpr = "CAST(? AS INTEGER)";
      obsParams.push(toSqliteInt64(explicit.source_event_seq));
    } else if (this.hasTable("event_log")) {
      sourceExpr = "COALESCE((SELECT MAX(revision) FROM event_log WHERE workspace_id = ?), 0)";
      obsParams.push(workspaceId);
    }

    let workspaceGovExpr = "0";
    if (explicit?.workspace_gov_seq !== undefined) {
      workspaceGovExpr = "CAST(? AS INTEGER)";
      obsParams.push(toSqliteInt64(explicit.workspace_gov_seq));
    } else if (this.hasColumn("garden_projection_cursor", "observable_generation")) {
      workspaceGovExpr = "COALESCE((SELECT observable_generation FROM garden_projection_cursor WHERE workspace_id = ?), 0)";
      obsParams.push(workspaceId);
    }

    let temporalGovExpr = "0";
    if (explicit?.temporal_gov_seq !== undefined) {
      temporalGovExpr = "CAST(? AS INTEGER)";
      obsParams.push(toSqliteInt64(explicit.temporal_gov_seq));
    } else if (this.hasTable("temporal_governance_watermark")) {
      temporalGovExpr = "COALESCE((SELECT generation FROM temporal_governance_watermark WHERE state_id = 1), 0)";
    }

    if (reobserveOnly) {
      const dominance = this.database.connection.prepare(`
        WITH obs AS (
          SELECT ${sourceExpr} AS src, ${workspaceGovExpr} AS ws_gov, ${temporalGovExpr} AS tmp_gov
        ),
        cur AS (
          SELECT source_event_seq, workspace_gov_seq, temporal_gov_seq
          FROM field_projection_watermarks
          WHERE workspace_id = ? AND generation_id = ?
          LIMIT 1
        )
        SELECT CASE
          WHEN NOT EXISTS (SELECT 1 FROM cur) THEN 1
          WHEN (
            (SELECT src FROM obs) >= (SELECT source_event_seq FROM cur)
            AND (SELECT ws_gov FROM obs) >= (SELECT workspace_gov_seq FROM cur)
            AND (SELECT tmp_gov FROM obs) >= (SELECT temporal_gov_seq FROM cur)
            AND (
              (SELECT src FROM obs) > (SELECT source_event_seq FROM cur)
              OR (SELECT ws_gov FROM obs) > (SELECT workspace_gov_seq FROM cur)
              OR (SELECT tmp_gov FROM obs) > (SELECT temporal_gov_seq FROM cur)
            )
          ) THEN 1
          ELSE 0
        END AS should_advance
      `).get(...obsParams, workspaceId, generationId) as { readonly should_advance: number };
      if (dominance.should_advance !== 1) return;
    }

    this.database.connection.prepare(`
      INSERT INTO field_projection_watermark_clock (workspace_id, last_generation_seq)
      VALUES (?, 1)
      ON CONFLICT(workspace_id) DO UPDATE SET last_generation_seq = last_generation_seq + 1
    `).run(workspaceId);

    const params: unknown[] = [workspaceId, generationId, ...obsParams, recordedAt, workspaceId];
    this.database.connection.prepare(`
      INSERT OR REPLACE INTO field_projection_watermarks (
        workspace_id, generation_id, generation_seq,
        source_event_seq, workspace_gov_seq, temporal_gov_seq, recorded_at
      )
      SELECT ?, ?, clock.last_generation_seq, ${sourceExpr}, ${workspaceGovExpr}, ${temporalGovExpr}, ?
      FROM field_projection_watermark_clock AS clock
      WHERE clock.workspace_id = ?
    `).run(...params);
  }
}

function toSqliteInt64(value: bigint | number | string): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "string") return BigInt(value);
  return BigInt(Math.trunc(value));
}

function utcInstantAtOrBefore(left: string, right: string): boolean {
  const order = compareUtcInstants(left, right);
  return order !== undefined && order <= 0;
}

function samePin(existing: FieldProjectionPinRow, incoming: FieldProjectionPinRow): boolean {
  return existing.generation_id === incoming.generation_id &&
    existing.reader_id === incoming.reader_id &&
    existing.pinned_at === incoming.pinned_at &&
    existing.expires_at === incoming.expires_at;
}

function rejectActiveStatus(status: ProjectionGenerationStatus): void {
  if (status === "active") {
    throw new StorageError("VALIDATION_FAILED", "generation activation requires a pointer swap");
  }
}

function sameGeneration(
  existing: FieldProjectionGenerationRow,
  incoming: FieldProjectionGenerationRow
): boolean {
  return existing.operator_manifest_digest === incoming.operator_manifest_digest &&
    existing.operator_versions_json === incoming.operator_versions_json &&
    existing.schema_version === incoming.schema_version &&
    existing.input_event_frontier === incoming.input_event_frontier &&
    existing.governance_frontier === incoming.governance_frontier;
}

function generationTupleKey(row: FieldProjectionGenerationRow): string {
  return JSON.stringify([
    row.workspace_id,
    row.generation_id,
    row.operator_manifest_digest,
    row.operator_versions_json,
    row.schema_version,
    row.input_event_frontier,
    row.governance_frontier
  ]);
}
