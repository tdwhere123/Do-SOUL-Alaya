import { createHash } from "node:crypto";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import BetterSqlite3 from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { initDatabase, StorageDatabase } from "../../../sqlite/db.js";
import { prepareIndexedRecallProjection, SqliteIndexedRecallProjection } from "../../../repos/garden/indexed-recall-projection.js";
import { assertSemanticArtifactCandidateSchema } from "../../../repos/garden/semantic-artifact-schema.js";

const directories: string[] = [];
const databases: StorageDatabase[] = [];
afterEach(() => {
  for (const database of databases.splice(0)) database.close();
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function open(filename: string): StorageDatabase {
  const database = initDatabase({ filename, temporalMode: "candidate" });
  databases.push(database);
  return database;
}

function fixture(): { directory: string; database: StorageDatabase; filename: string } {
  const directory = mkdtempSync(join(tmpdir(), "alaya-index-migration-"));
  directories.push(directory);
  const filename = join(directory, "retained.db");
  const database = open(filename);
  prepareIndexedRecallProjection(database);
  database.connection.exec(`
    INSERT INTO event_log(event_id,event_type,entity_type,entity_id,workspace_id,run_id,caused_by,payload_json,created_at,revision)
    VALUES ('event','soul.memory.created','memory_entry','memory','workspace','run','user_action','{}','2026-09-06T00:00:00.000Z',1);
    INSERT INTO memory_entries(object_id,object_kind,schema_version,workspace_id,run_id,created_by,dimension,source_kind,formation_kind,scope_class,content,domain_tags,evidence_refs,lifecycle_state,created_at,updated_at)
    VALUES ('memory','memory_entry',1,'workspace','run','user_action','fact','user','explicit','project','retained source','[]','[]','active','2026-09-06T00:00:00.000Z','2026-09-06T00:00:00.000Z');
  `);
  return { directory, database, filename };
}

function truth(database: StorageDatabase): string {
  return JSON.stringify(["event_log", "memory_entries", "relation_assertions", "relation_assertion_evidence",
    "relation_assertion_resolution_current", "relation_assertion_quarantine"].map((table) =>
    database.connection.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()));
}

function retainLegacyProjection(database: StorageDatabase, revision: number): void {
  const triggers = database.connection.prepare("SELECT name FROM sqlite_master WHERE type='trigger'")
    .all() as { name: string }[];
  for (const { name } of triggers) {
    if (name.startsWith("garden_observable_") || (revision === 4 && name.startsWith("garden_index_"))) {
      database.connection.exec(`DROP TRIGGER "${name.replaceAll('"', '""')}"`);
    }
  }
  if (revision === 4) {
    database.connection.exec("DROP TABLE garden_index_revisions; DROP TABLE garden_projection_cursor");
  } else {
    database.connection.exec(`ALTER TABLE garden_projection_cursor DROP COLUMN observable_epoch;
      ALTER TABLE garden_projection_cursor DROP COLUMN observable_generation`);
  }
  database.connection.prepare("UPDATE garden_semantic_schema SET revision=?").run(revision);
}

describe("indexed Recall isolated migration and rollback", () => {
  it.each([4, 5])("upgrades revision %s, restarts and replays without changing retained truth", (revision) => {
    const { directory, database, filename } = fixture();
    retainLegacyProjection(database, revision);
    const originalTruth = truth(database);
    database.close();
    const digest = createHash("sha256").update(readFileSync(filename)).digest("hex");
    const candidateFilename = join(directory, "candidate.db");
    copyFileSync(filename, candidateFilename);
    const candidate = open(candidateFilename);
    prepareIndexedRecallProjection(candidate);
    const projection = new SqliteIndexedRecallProjection(candidate.connection);
    const pin = projection.observablePin("workspace");
    expect(truth(candidate)).toBe(originalTruth);
    expect(candidate.connection.prepare("SELECT revision FROM garden_semantic_schema").all()).toEqual([{ revision: 7 }]);
    candidate.close();
    const restarted = open(candidateFilename);
    assertSemanticArtifactCandidateSchema(restarted.connection);
    prepareIndexedRecallProjection(restarted);
    expect(new SqliteIndexedRecallProjection(restarted.connection).observablePin("workspace")).toEqual(pin);
    expect(truth(restarted)).toBe(originalTruth);
    expect(createHash("sha256").update(readFileSync(filename)).digest("hex")).toBe(digest);
    // Rollback selects the retained tuple, never rewrites newer history into it.
    const retained = open(filename);
    expect(truth(retained)).toBe(originalTruth);
    expect(retained.connection.prepare("SELECT revision FROM garden_semantic_schema").all()).toEqual([{ revision }]);
    expect(() => assertSemanticArtifactCandidateSchema(retained.connection)).toThrow(/incompatible/);
  });

  it.each(["idx_memory_embeddings_recall_profile_identity", "idx_governance_paths_page", "idx_governance_projection_page"])(
    "rolls back the entire preparation when required native index %s cannot be created", (indexName) => {
    const { database } = fixture();
    database.connection.exec(`
      UPDATE garden_semantic_schema SET revision=5;
      DROP INDEX ${indexName};
      CREATE TABLE ${indexName} (blocked INTEGER);
    `);
    const originalTruth = truth(database);
    expect(() => prepareIndexedRecallProjection(database)).toThrow();
    expect(database.connection.prepare("SELECT revision FROM garden_semantic_schema").all()).toEqual([{ revision: 5 }]);
    expect(truth(database)).toBe(originalTruth);
    database.connection.exec(`DROP TABLE ${indexName}`);
    prepareIndexedRecallProjection(database);
    assertSemanticArtifactCandidateSchema(database.connection);
  });

  it("rejects mixed revisions and keeps revoked or unobserved sources out of ready projection state", () => {
    const { database } = fixture();
    database.connection.exec("INSERT INTO garden_semantic_schema VALUES (4)");
    expect(() => prepareIndexedRecallProjection(database)).toThrow();
    expect(database.connection.prepare("SELECT revision FROM garden_semantic_schema ORDER BY revision").all())
      .toEqual([{ revision: 4 }, { revision: 7 }]);
    database.connection.exec("DELETE FROM garden_semantic_schema WHERE revision=4");
    database.connection.exec("UPDATE memory_entries SET lifecycle_state='tombstone' WHERE object_id='memory'");
    prepareIndexedRecallProjection(database);
    const projection = new SqliteIndexedRecallProjection(database.connection);
    expect(projection.freshness("workspace", "memory").lexical).toBe("tombstoned");
    expect(projection.freshness("workspace", "absent")).toMatchObject({ sourceEventRevision: null, lexical: "missing" });
    expect(projection.observablePin("absent")).toEqual({ source_revision: expect.stringMatching(/^uninitialized:tgov:[a-f0-9]{32}:\d+$/u) });
  });

  it("advances observable and temporal governance watermarks in O(1) across governance mutations and falls back cleanly on read-only legacy DBs", () => {
    const { directory, database } = fixture();
    const projection = new SqliteIndexedRecallProjection(database.connection);
    database.connection.prepare(`
      INSERT INTO workspaces (
        workspace_id, name, root_path, workspace_kind, default_engine_binding,
        workspace_state, created_at, archived_at, default_engine_class
      ) VALUES ('workspace', 'ws', '/tmp/ws', 'local_repo', NULL, 'active', '2026-09-06T00:00:00.000Z', NULL, NULL)
    `).run();

    const p0 = projection.observablePin("workspace").source_revision;
    expect(p0).toMatch(/^[a-f0-9]{32}:\d+:tgov:[a-f0-9]{32}:\d+$/u);

    // 1. Mutate temporal_projection_generations -> temporal watermark advances.
    database.connection.exec(`
      INSERT INTO temporal_projection_generations (
        generation, assertion_schema_generation, assertion_event_contract_generation,
        projection_schema_generation, projection_policy_id, projection_policy_sha256,
        history_digest, as_of, projection_count, projection_digest, status, created_at, verified_at
      ) VALUES ('tgen-1', '1', '1', '1', 'p1', 's1', 'h1', '2026-09-06T00:00:00.000Z', 0, 'd1', 'verified', '2026-09-06T00:00:00.000Z', '2026-09-06T00:00:00.000Z');
    `);
    const p1 = projection.observablePin("workspace").source_revision;
    expect(p1).not.toBe(p0);

    // 2. Mutate temporal_schema_state -> temporal watermark advances.
    database.connection.exec(`
      UPDATE temporal_schema_state
      SET active_projection_generation = 'tgen-1', projection_refresh_required = 1
      WHERE state_id = 1;
    `);
    const p2 = projection.observablePin("workspace").source_revision;
    expect(p2).not.toBe(p1);

    // 3. Mutate projection_erase_barriers, proof_effect_decisions, and projection_generation_pointer -> workspace observable_generation advances.
    database.connection.exec(`
      INSERT INTO projection_generations (
        workspace_id, generation_id, operator_manifest_digest, operator_versions_json,
        schema_version, input_event_frontier, governance_frontier, status, recorded_at
      ) VALUES ('workspace', 'fg-1', 'm1', '[]', '1', 'ev1', 'g1', 'verified', '2026-09-06T00:00:00.000Z');
      INSERT INTO projection_generation_pointer (workspace_id, active_generation_id, activated_at)
      VALUES ('workspace', 'fg-1', '2026-09-06T00:00:00.000Z');
    `);
    const p3 = projection.observablePin("workspace").source_revision;
    expect(p3).not.toBe(p2);

    database.connection.exec(`
      INSERT INTO projection_erase_barriers (
        workspace_id, barrier_id, receipt_identity, generation_id, subject_kind, subject_id, erased_at
      ) VALUES ('workspace', 'bar-1', 'rec-1', NULL, 'source_record', 'src-1', '2026-09-06T00:00:00.000Z');
    `);
    const p4 = projection.observablePin("workspace").source_revision;
    expect(p4).not.toBe(p3);

    database.connection.exec(`
      INSERT INTO proof_effect_decisions (
        workspace_id, request_digest, schema_version, actor_id, run_id, delivery_id,
        action, target, scope, effective_as_of, decision, supporting_receipt_ids_json,
        supporting_proof_witnesses_json, governance_frontier, policy_operator_id,
        policy_operator_version, recorded_at
      ) VALUES (
        'workspace', 'eff-1', 2, 'actor-1', 'run-1', 'deliv-1',
        'act', 'tgt', 'workspace', '2026-09-06T00:00:00.000Z', 'allow', '[]',
        '[]', 'gov', 'op', '1', '2026-09-06T00:00:00.000Z'
      );
    `);
    const p5 = projection.observablePin("workspace").source_revision;
    expect(p5).not.toBe(p4);

    // 4. Legacy DB without temporal_governance_watermark opened read-only falls back cleanly to SHA-256.
    const legacyPath = join(directory, "legacy-ro.db");
    const legacyDb = open(legacyPath);
    prepareIndexedRecallProjection(legacyDb);
    legacyDb.connection.exec(`
      DROP TRIGGER IF EXISTS temporal_governance_temporal_schema_state_ai;
      DROP TRIGGER IF EXISTS temporal_governance_temporal_schema_state_au;
      DROP TRIGGER IF EXISTS temporal_governance_temporal_schema_state_ad;
      DROP TRIGGER IF EXISTS temporal_governance_temporal_projection_generations_ai;
      DROP TRIGGER IF EXISTS temporal_governance_temporal_projection_generations_au;
      DROP TRIGGER IF EXISTS temporal_governance_temporal_projection_generations_ad;
      DROP TABLE IF EXISTS temporal_governance_watermark;
    `);
    legacyDb.close();
    const roConn = new BetterSqlite3(legacyPath, { readonly: true });
    databases.push(new StorageDatabase(legacyPath, roConn));
    const roProjection = new SqliteIndexedRecallProjection(roConn);
    expect(roProjection.observablePin("workspace").source_revision).toMatch(/^uninitialized:[a-f0-9]{64}$/u);
    expect(roProjection.observablePin("absent").source_revision).toMatch(/^uninitialized:[a-f0-9]{64}$/u);
  });
});
