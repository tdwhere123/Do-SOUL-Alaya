import { createHash } from "node:crypto";
import type {
  IndexedRecallCursor,
  IndexedRecallFreshness
} from "@do-soul/alaya-protocol";
import type { StorageDatabase } from "../../sqlite/db.js";
import type { SqliteConnection } from "../../sqlite/db.js";
import { requireNoQuarantineRecord } from "../field/privacy-availability.js";
import { BOUNDED_EMBEDDING_INDEX_SQL } from "../memory/reads/memory-embedding-bounded-read.js";
import { RELATION_RECALL_INDEX_SQL } from "../path/reads/relation-assertion/bounded-reader.js";
import { GOVERNANCE_PATH_INDEX_SQL } from "../path/reads/governance-path-reader.js";
import { initializeSemanticArtifactCandidateSchema } from "./semantic-artifact-schema.js";

interface IndexRevisionRow {
  readonly object_id: string;
  readonly source_event_revision: number;
  readonly semantic_publication_key: string | null;
  readonly embedding_content_hash: string | null;
  readonly tombstoned: number;
}

export class SqliteIndexedRecallProjection {
  public constructor(private readonly db: SqliteConnection) {}

  public cursor(workspaceId: string): IndexedRecallCursor | null {
    const row = this.db.prepare(`SELECT workspace_id AS workspaceId, applied_event_revision AS appliedEventRevision,
      applied_at AS appliedAt FROM garden_projection_cursor WHERE workspace_id=?`)
      .get(workspaceId) as IndexedRecallCursor | undefined;
    return row ?? null;
  }

  public observablePin(workspaceId: string): Readonly<{
    readonly source_revision: string;
    readonly applied_at?: string;
  }> {
    return this.db.transaction(() => {
      const row = this.db.prepare(`SELECT observable_epoch, CAST(observable_generation AS TEXT) AS generation,
        applied_at FROM garden_projection_cursor WHERE workspace_id = ?`).get(workspaceId) as
        { readonly observable_epoch: string; readonly generation: string; readonly applied_at: string } | undefined;
      const local = row === undefined ? "uninitialized" : `${row.observable_epoch}:${row.generation}`;
      return {
        source_revision: `${local}:${temporalGovernanceIdentity(this.db)}`,
        ...(row === undefined ? {} : { applied_at: row.applied_at })
      };
    })();
  }

  public freshness(workspaceId: string, objectId: string): IndexedRecallFreshness {
    const row = this.db.prepare(`SELECT object_id, source_event_revision, semantic_publication_key,
      embedding_content_hash, tombstoned FROM garden_index_revisions
      WHERE workspace_id=? AND object_id=?`).get(workspaceId, objectId) as IndexRevisionRow | undefined;
    if (row === undefined) {
      return Object.freeze({
        objectId, sourceEventRevision: null,
        lexical: "missing", semantic: "unavailable", embedding: "unavailable"
      });
    }
    if (row.tombstoned === 1) {
      return Object.freeze({
        objectId, sourceEventRevision: row.source_event_revision,
        lexical: "tombstoned", semantic: "tombstoned", embedding: "tombstoned"
      });
    }
    requireNoQuarantineRecord(this.db, workspaceId, "memory_entry", objectId);
    return Object.freeze({
      objectId,
      sourceEventRevision: row.source_event_revision,
      lexical: "ready",
      semantic: row.semantic_publication_key === null ? "pending" : "ready",
      embedding: row.embedding_content_hash === null ? "pending" : "ready"
    });
  }

  public revision(workspaceId: string, objectId: string): IndexRevisionRow | null {
    const row = this.db.prepare(`SELECT object_id, source_event_revision, semantic_publication_key,
      embedding_content_hash, tombstoned FROM garden_index_revisions
      WHERE workspace_id=? AND object_id=?`).get(workspaceId, objectId) as IndexRevisionRow | undefined;
    if (row !== undefined && row.tombstoned !== 1) requireNoQuarantineRecord(this.db, workspaceId, "memory_entry", objectId);
    return row ?? null;
  }
}

function temporalGovernanceIdentity(db: SqliteConnection): string {
  const hasWatermark = db.prepare(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'temporal_governance_watermark' LIMIT 1"
  ).get() !== undefined;
  if (hasWatermark) {
    const watermark = db.prepare(
      "SELECT epoch, CAST(generation AS TEXT) AS generation FROM temporal_governance_watermark WHERE state_id = 1 LIMIT 1"
    ).get() as { readonly epoch: string; readonly generation: string } | undefined;
    if (watermark !== undefined) {
      return `tgov:${watermark.epoch}:${watermark.generation}`;
    }
  }
  // Legacy read-only snapshot fallback when temporal_governance_watermark is absent.
  const row = db.prepare(`SELECT json_array(
    s.assertion_schema_generation, s.assertion_event_contract_generation, s.projection_schema_generation,
    s.active_projection_generation, s.active_as_of, s.projection_policy_id, s.projection_policy_sha256,
    s.history_digest, s.projection_count, s.projection_digest, s.status,
    s.temporal_projection_selection_required, s.temporal_projection_selected, s.selection_id, s.projection_refresh_required,
    g.generation, g.assertion_schema_generation, g.assertion_event_contract_generation, g.projection_schema_generation,
    g.projection_policy_id, g.projection_policy_sha256, g.history_digest, g.as_of, g.projection_count,
    g.projection_digest, g.status, g.verified_at IS NOT NULL
  ) AS identity FROM temporal_schema_state s LEFT JOIN temporal_projection_generations g
    ON g.generation = s.active_projection_generation WHERE s.state_id = 1`).get() as
    { readonly identity: string } | undefined;
  return createHash("sha256").update(row?.identity ?? "missing-temporal-state").digest("hex");
}

export function prepareIndexedRecallProjection(database: StorageDatabase): void {
  // A current schema marker must never survive failure to prepare its native readers.
  database.connection.transaction(() => {
    initializeSemanticArtifactCandidateSchema(database.connection);
    database.connection.exec(RELATION_RECALL_INDEX_SQL);
    database.connection.exec(BOUNDED_EMBEDDING_INDEX_SQL);
    database.connection.exec(GOVERNANCE_PATH_INDEX_SQL);
  })();
}
