import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import BetterSqlite3 from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { initDatabase, StorageDatabase } from "../../../sqlite/db.js";
import {
  SqliteFieldCausalUsageRepo,
  SqliteFieldDerivationJobRepo,
  SqliteFieldProjectionGenerationRepo,
  SqliteFieldProofEffectRepo,
  SqliteFieldSourceRecordRepo,
  SqliteFieldSourceSpanRepo
} from "../../../repos/field/index.js";
import {
  fieldSha256,
  hashedEffect,
  hashedEffectFromRecords,
  hashedGeneration,
  hashedJob,
  hashedRecord,
  hashedUsage,
  openFieldDatabase
} from "./field-contract-fixture.js";

const tracked = new Set<StorageDatabase>();

afterEach(() => {
  for (const database of tracked) database.close();
  tracked.clear();
});

describe("field contract repos", () => {
  it("admits the same source bytes in two workspaces without collision", () => {
    const { records } = createRepos();
    const left = records.insert(hashedRecord("workspace-1", "shared body"));
    const right = records.insert(hashedRecord("workspace-2", "shared body"));

    expect(left.record_id).toBe(right.record_id);
    expect(records.findById("workspace-1", left.record_id)?.source_body).toBe("shared body");
    expect(records.findById("workspace-2", right.record_id)?.source_body).toBe("shared body");
    expect(records.findById("workspace-2", left.record_id)?.workspace_id).toBe("workspace-2");
    expect(records.findById("workspace-1", "missing")).toBeNull();
  });

  it("round-trips protocol-hashed record and generation identities", () => {
    const { records, generations } = createRepos();
    const record = hashedRecord("workspace-1", "visible body");
    const generation = hashedGeneration("workspace-1", "event-1", "shadow");

    expect(records.insert(record).record_id).toBe(record.record_id);
    expect(generations.insert(generation).generation_id).toBe(generation.generation_id);
    expect(generations.readPinned("workspace-1", generation.generation_id)).toEqual(generation);
    expect(() => generations.insert({
      ...generation,
      operator_manifest_digest: `sha256:${"c".repeat(64)}`
    })).toThrow(/identity|manifest|operator/u);
  });

  it("requires a matching workspace for find, status, and erase subjects", () => {
    const { records, generations } = createRepos();
    const record = records.insert(hashedRecord("workspace-1", "visible body"));
    const generation = generations.insert(hashedGeneration("workspace-1", "event-1", "shadow"));

    expect(records.findById("workspace-2", record.record_id)).toBeNull();
    expect(generations.readPinned("workspace-2", generation.generation_id)).toBeNull();
    expect(() => generations.persistStatus(
      "workspace-2",
      generation.generation_id,
      "retired"
    )).toThrow(/missing|NOT_FOUND|workspace/u);
  });

  it("transitions derivation jobs and rejects a second natural key", () => {
    const { database, jobs } = createRepos();
    const nominated = jobs.insert(hashedJob("workspace-1", ["ev-b", "ev-a"]));
    const running = jobs.persistStatus(
      "workspace-1",
      nominated.job_id,
      "nominated",
      "running"
    );
    expect(running.status).toBe("running");
    expect(jobs.insert(hashedJob("workspace-1", ["ev-a", "ev-b"])).status).toBe("running");
    expect(() => database.connection.prepare(`
      INSERT INTO derivation_jobs (
        job_id, workspace_id, purpose, operator_id, input_evidence_ids_json,
        status, disposition, recorded_at
      ) VALUES ('job-forged', 'workspace-1', ?, ?, ?, 'nominated', 'pending', ?)
    `).run(
      nominated.purpose,
      nominated.operator_id,
      nominated.input_evidence_ids_json,
      nominated.recorded_at
    )).toThrow(/UNIQUE/u);
    expect(jobs.findById("workspace-2", nominated.job_id)).toBeNull();
  });

  it("isolates generations and keeps mixed-generation reads fail-closed", () => {
    const { generations } = createRepos();
    const first = generations.insert(hashedGeneration("workspace-1", "event-1", "shadow"));
    const second = generations.insert(hashedGeneration("workspace-1", "event-2", "shadow"));
    expect(() => generations.insert({ ...first, status: "active" })).toThrow(/pointer swap/u);
    expect(() => generations.readByGenerationIds("workspace-1", [
      first.generation_id,
      second.generation_id
    ])).toThrow(/mixed generation/u);
  });

  it("rejects delivery learning and keeps causal usage workspace-local", () => {
    const { usage } = createRepos();
    const causal = usage.insert(hashedUsage("workspace-1", "use-1"));
    expect(causal.inserted).toBe(true);
    expect(usage.findById("workspace-1", causal.row.identity)?.usage_kind).toBe("causal");
    expect(usage.findById("workspace-2", causal.row.identity)).toBeNull();
    expect(() => usage.insert({
      ...hashedUsage("workspace-1", "use-2"),
      usage_kind: "delivery",
      weight: 0.2
    })).toThrow(/check failed|CHECK constraint failed|weight/u);
  });

  it("records one confirm event against each distinct downstream object", () => {
    const { usage } = createRepos();
    const first = usage.insert(hashedUsage("workspace-1", "confirm-1", "memory-1"));
    const second = usage.insert(hashedUsage("workspace-1", "confirm-1", "memory-2"));

    expect(first.inserted).toBe(true);
    expect(second.inserted).toBe(true);
    expect(first.row.identity).not.toBe(second.row.identity);
    expect(usage.findById("workspace-1", first.row.identity)?.downstream_ref).toBe("memory-1");
    expect(usage.findById("workspace-1", second.row.identity)?.downstream_ref).toBe("memory-2");
  });

  it("lists only causally usable rows visible at both event and record as-of", () => {
    const { usage } = createRepos();
    usage.insert({
      ...hashedUsage("workspace-1", "visible"),
      occurred_at: "2026-08-16T00:00:00.000Z",
      recorded_at: "2026-08-16T01:00:00.000Z"
    });
    usage.insert({
      ...hashedUsage("workspace-1", "late-record"),
      occurred_at: "2026-08-16T00:00:00.000Z",
      recorded_at: "2026-08-18T00:00:00.000Z"
    });
    usage.insert({
      ...hashedUsage("workspace-1", "future-event"),
      occurred_at: "2026-08-18T00:00:00.000Z",
      recorded_at: "2026-08-16T00:00:00.000Z"
    });

    expect(usage.listByWorkspaceAtAsOf(
      "workspace-1",
      "2026-08-17T00:00:00.000Z"
    ).map((row) => row.causal_key)).toEqual(["visible"]);
  });

  it("lists workspace source records through the parser", () => {
    const { records } = createRepos();
    const record = records.insert(hashedRecord("workspace-1", "listed body"));
    expect(records.listByWorkspace("workspace-1").map((row) => row.record_id))
      .toEqual([record.record_id]);
  });

  it("revalidates durable source witnesses at the effect commit boundary", () => {
    const { database, records, effects } = createRepos();
    const record = records.insert(hashedRecord("workspace-1", "governed source"));
    const receipt = hashedEffect("workspace-1", record);

    expect(effects.insert(receipt)).toEqual(receipt);
    expect(effects.insert(receipt)).toEqual(receipt);
    expect(effects.findById("workspace-1", receipt.request_digest)).toEqual(receipt);

    const raced = records.insert(hashedRecord("workspace-1", "raced source", "src-race"));
    const racedReceipt = hashedEffect("workspace-1", raced);
    database.connection.prepare(`
      INSERT INTO projection_erase_barriers (
        workspace_id, barrier_id, receipt_identity, generation_id,
        subject_kind, subject_id, erased_at
      ) VALUES (?, ?, ?, NULL, 'source_record', ?, ?)
    `).run(
      "workspace-1", "barrier-race", `sha256:${"b".repeat(64)}`,
      raced.record_id, raced.recorded_at
    );
    expect(() => effects.insert(racedReceipt)).toThrow(/stale|witness/u);
    expect(effects.findById("workspace-1", racedReceipt.request_digest)).toBeNull();
  });

  it("verifies source witnesses with one statement regardless of witness count", () => {
    const database = openFieldDatabase();
    tracked.add(database);
    const records = new SqliteFieldSourceRecordRepo(database, fieldSha256);
    const pair = [
      records.insert(hashedRecord("workspace-1", "alpha body", "src-a")),
      records.insert(hashedRecord("workspace-1", "beta body", "src-b"))
    ];
    const crowd = [
      ...pair,
      ...Array.from({ length: 6 }, (_, index) =>
        records.insert(hashedRecord("workspace-1", `crowd ${index}`, `src-crowd-${index}`))
      )
    ];

    let witnessStatementRuns = 0;
    const originalPrepare = database.connection.prepare.bind(database.connection);
    database.connection.prepare = ((sql: string) => {
      const statement = originalPrepare(sql);
      if (!sql.includes("json_each") || !sql.includes("source_records")) {
        return statement;
      }
      const originalGet = statement.get.bind(statement);
      statement.get = (...args: unknown[]) => {
        witnessStatementRuns += 1;
        return originalGet(...args);
      };
      return statement;
    }) as typeof database.connection.prepare;

    const effects = new SqliteFieldProofEffectRepo(database, fieldSha256);
    effects.insert(hashedEffectFromRecords("workspace-1", pair));
    const pairRuns = witnessStatementRuns;
    effects.insert(hashedEffectFromRecords("workspace-1", crowd));

    expect(pairRuns).toBe(1);
    expect(witnessStatementRuns).toBe(2);
  });

  it("pages source records with cursor and limit and skips erased bodies", () => {
    const { database, records } = createRepos();
    const first = records.insert(hashedRecord("workspace-1", "alpha body", "src-a"));
    const second = records.insert(hashedRecord("workspace-1", "beta body", "src-b"));
    const erased = records.insert(hashedRecord("workspace-1", "gone body", "src-c"));
    database.connection.prepare(
      "UPDATE source_records SET source_body = NULL WHERE workspace_id = ? AND record_id = ?"
    ).run("workspace-1", erased.record_id);

    const page = records.listPage("workspace-1", { limit: 1 });
    expect(page.rows).toHaveLength(1);
    expect(page.truncated).toBe(true);
    expect(page.committedThrough).toContain(page.rows[0]!.record_id);

    const next = records.listPage("workspace-1", {
      limit: 8,
      afterRecordedAt: page.rows[0]!.recorded_at,
      afterRecordId: page.rows[0]!.record_id
    });
    const remaining = [first.record_id, second.record_id]
      .filter((id) => id !== page.rows[0]!.record_id)
      .sort();
    expect([...next.rows.map((row) => row.record_id)].sort()).toEqual(remaining);
    expect(next.rows.some((row) => row.record_id === erased.record_id)).toBe(false);
    expect(next.truncated).toBe(false);

    const empty = records.listPage("workspace-1", { limit: 0 });
    expect(empty.rows).toEqual([]);
    expect(empty.truncated).toBe(true);
  });

  it("enforces a monotonic causal watermark ratchet in activatePointer and collects retired generations oldest-first", () => {
    const { generations } = createRepos();
    const g0 = generations.insert(hashedGeneration("workspace-1", "event-0", "shadow"));
    const g1 = generations.insert(hashedGeneration("workspace-1", "event-1", "verified"));
    const g2 = generations.insert(hashedGeneration("workspace-1", "event-2", "verified"));
    const g3 = generations.insert(hashedGeneration("workspace-1", "event-3", "verified"));

    expect(generations.activatePointer({
      workspace_id: "workspace-1",
      active_generation_id: g1.generation_id,
      activated_at: "2026-08-16T00:01:00.000Z"
    }).active_generation_id).toBe(g1.generation_id);

    expect(generations.activatePointer({
      workspace_id: "workspace-1",
      active_generation_id: g2.generation_id,
      activated_at: "2026-08-16T00:02:00.000Z"
    }).active_generation_id).toBe(g2.generation_id);

    // Re-activating the currently pointed generation is idempotent.
    expect(generations.activatePointer({
      workspace_id: "workspace-1",
      active_generation_id: g2.generation_id,
      activated_at: "2026-08-16T00:03:00.000Z"
    }).active_generation_id).toBe(g2.generation_id);

    // Even if an earlier-inserted generation is promoted to verified later, moving backward fails with CONFLICT.
    generations.persistStatus("workspace-1", g0.generation_id, "verified");
    expect(() => generations.activatePointer({
      workspace_id: "workspace-1",
      active_generation_id: g0.generation_id,
      activated_at: "2026-08-16T00:04:00.000Z"
    })).toThrow(/ratchet cannot move backward/u);
    expect(generations.readActive("workspace-1")?.generation_id).toBe(g2.generation_id);
    expect(generations.readPinned("workspace-1", g1.generation_id)?.status).toBe("retired");

    generations.activatePointer({
      workspace_id: "workspace-1",
      active_generation_id: g3.generation_id,
      activated_at: "2026-08-16T00:05:00.000Z"
    });
    expect(generations.collectRetired("workspace-1", "2026-08-16T00:06:00.000Z"))
      .toEqual([g1.generation_id, g2.generation_id]);
  });

  it("caches verified generation tuples across readPinned while rejecting out-of-band SQL tampering", () => {
    const database = openFieldDatabase();
    tracked.add(database);
    const shaSpy = vi.fn(fieldSha256);
    const generations = new SqliteFieldProjectionGenerationRepo(database, shaSpy);
    const g1 = generations.insert(hashedGeneration("workspace-1", "event-cache-1", "verified"));
    const callsAfterInsert = shaSpy.mock.calls.length;

    expect(generations.readPinned("workspace-1", g1.generation_id)).toEqual(g1);
    expect(generations.readPinned("workspace-1", g1.generation_id)).toEqual(g1);
    expect(shaSpy).toHaveBeenCalledTimes(callsAfterInsert);

    database.connection.prepare(
      "UPDATE projection_generations SET operator_versions_json = '[]' WHERE workspace_id = ? AND generation_id = ?"
    ).run("workspace-1", g1.generation_id);
    expect(() => generations.readPinned("workspace-1", g1.generation_id)).toThrow(/operator|manifest|identity/u);
  });

  it("never reuses generation_seq after collectRetired + VACUUM, blocks stale causal watermarks, and compares >53-bit integers in SQL", () => {
    const dir = mkdtempSync(join(tmpdir(), "alaya-gen-watermark-"));
    try {
      const dbPath = join(dir, "field.db");
      const database = initDatabase({ filename: dbPath });
      tracked.add(database);
      database.connection.prepare(`
        INSERT INTO workspaces (
          workspace_id, name, root_path, workspace_kind, default_engine_binding,
          workspace_state, created_at, archived_at, default_engine_class
        ) VALUES ('workspace-1', 'ws1', '/tmp/ws1', 'local_repo', NULL, 'active', '2026-08-16T00:00:00.000Z', NULL, NULL)
      `).run();
      const generations = new SqliteFieldProjectionGenerationRepo(database, fieldSha256);

      const g1 = generations.insert(hashedGeneration("workspace-1", "ev-1", "verified"), {
        source_event_seq: 10n,
        workspace_gov_seq: 2n,
        temporal_gov_seq: 1n
      });
      const g2 = generations.insert(hashedGeneration("workspace-1", "ev-2", "verified"), {
        source_event_seq: 20n,
        workspace_gov_seq: 3n,
        temporal_gov_seq: 1n
      });

      generations.activatePointer({
        workspace_id: "workspace-1",
        active_generation_id: g1.generation_id,
        activated_at: "2026-08-16T00:01:00.000Z"
      });
      generations.activatePointer({
        workspace_id: "workspace-1",
        active_generation_id: g2.generation_id,
        activated_at: "2026-08-16T00:02:00.000Z"
      });

      // Retire, delete g1, and VACUUM; clock sequence must never reset or be reused.
      expect(generations.collectRetired("workspace-1", "2026-08-16T00:03:00.000Z"))
        .toEqual([g1.generation_id]);
      database.connection.exec("VACUUM");

      // Stale source_event_seq (< 20) must be rejected with CONFLICT even though generation_seq=3 > 2.
      const staleSource = generations.insert(hashedGeneration("workspace-1", "ev-stale", "verified"), {
        source_event_seq: 15n,
        workspace_gov_seq: 4n,
        temporal_gov_seq: 1n
      });
      const wmStale = database.connection.prepare(
        "SELECT CAST(generation_seq AS TEXT) AS seq FROM field_projection_watermarks WHERE workspace_id = ? AND generation_id = ?"
      ).get("workspace-1", staleSource.generation_id) as { seq: string };
      expect(wmStale.seq).toBe("3");
      expect(() => generations.activatePointer({
        workspace_id: "workspace-1",
        active_generation_id: staleSource.generation_id,
        activated_at: "2026-08-16T00:04:00.000Z"
      })).toThrow(/ratchet cannot move backward/u);

      // Post-retraction generation with advanced causal watermarks activates cleanly.
      const postRetraction = generations.insert(hashedGeneration("workspace-1", "ev-retract", "verified"), {
        source_event_seq: 25n,
        workspace_gov_seq: 4n,
        temporal_gov_seq: 2n
      });
      expect(generations.activatePointer({
        workspace_id: "workspace-1",
        active_generation_id: postRetraction.generation_id,
        activated_at: "2026-08-16T00:05:00.000Z"
      }).active_generation_id).toBe(postRetraction.generation_id);

      // 64-bit integer precision > Number.MAX_SAFE_INTEGER (9007199254740992 vs 9007199254740993).
      database.connection.prepare(
        "UPDATE field_projection_watermark_clock SET last_generation_seq = 9007199254740992 WHERE workspace_id = 'workspace-1'"
      ).run();
      const bigCurrent = generations.insert(hashedGeneration("workspace-1", "ev-big-1", "verified"), {
        source_event_seq: 30n,
        workspace_gov_seq: 5n,
        temporal_gov_seq: 2n
      });
      const bigNext = generations.insert(hashedGeneration("workspace-1", "ev-big-2", "verified"), {
        source_event_seq: 30n,
        workspace_gov_seq: 5n,
        temporal_gov_seq: 2n
      });
      generations.activatePointer({
        workspace_id: "workspace-1",
        active_generation_id: bigNext.generation_id,
        activated_at: "2026-08-16T00:06:00.000Z"
      });
      // bigCurrent (9007199254740993) < bigNext (9007199254740994): in 53-bit JS Number both round to 9007199254740992/94; SQL catches 9007199254740993 < 9007199254740994 accurately!
      expect(() => generations.activatePointer({
        workspace_id: "workspace-1",
        active_generation_id: bigCurrent.generation_id,
        activated_at: "2026-08-16T00:07:00.000Z"
      })).toThrow(/ratchet cannot move backward/u);

      // Verify read-only SQLite connection initializes and reads without throwing.
      const roConn = new BetterSqlite3(dbPath, { readonly: true });
      const roDb = new StorageDatabase(dbPath, roConn);
      tracked.add(roDb);
      const roRepo = new SqliteFieldProjectionGenerationRepo(roDb, fieldSha256);
      expect(roRepo.readActive("workspace-1")?.generation_id).toBe(bigNext.generation_id);
    } finally {
      for (const database of tracked) database.close();
      tracked.clear();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("does not poison verifiedGenerations on failed insert and distinguishes null-byte field boundaries", () => {
    const database = openFieldDatabase();
    tracked.add(database);
    const shaSpy = vi.fn(fieldSha256);
    const generations = new SqliteFieldProjectionGenerationRepo(database, shaSpy);

    // Nonexistent workspace causes FK failure on SQLite INSERT.
    const missingWsRow = hashedGeneration("missing-workspace", "ev-fk", "verified");
    expect(() => generations.insert(missingWsRow)).toThrow();

    // Seed workspace and verify it is NOT falsely treated as already cached without verification or DB persistence.
    database.connection.prepare(`
      INSERT INTO workspaces (
        workspace_id, name, root_path, workspace_kind, default_engine_binding,
        workspace_state, created_at, archived_at, default_engine_class
      ) VALUES ('missing-workspace', 'mw', '/tmp/mw', 'local_repo', NULL, 'active', '2026-08-16T00:00:00.000Z', NULL, NULL)
    `).run();
    expect(generations.readPinned("missing-workspace", missingWsRow.generation_id)).toBeNull();

    // Null-byte boundaries across fields cannot collide in verifiedGenerations cache.
    const insertWorkspace = database.connection.prepare(`
      INSERT INTO workspaces (
        workspace_id, name, root_path, workspace_kind, default_engine_binding,
        workspace_state, created_at, archived_at, default_engine_class
      ) VALUES (?, ?, ?, 'local_repo', NULL, 'active', '2026-08-16T00:00:00.000Z', NULL, NULL)
    `);
    insertWorkspace.run("a\0b", "ab", "/tmp/ab");
    insertWorkspace.run("a", "a", "/tmp/a");
    const left = generations.insert(hashedGeneration("a\0b", "c", "verified"));
    const right = hashedGeneration("a", "b\0c", "verified");
    const callsBefore = shaSpy.mock.calls.length;
    generations.insert(right);
    expect(shaSpy.mock.calls.length).toBeGreaterThan(callsBefore);
    expect(generations.readPinned("a\0b", left.generation_id)).toEqual(left);
    expect(generations.readPinned("a", right.generation_id)).toEqual(right);
  });

  it("blocks switching backward to unwatermarked legacy rows and allows pinned content-addressed ABA re-observation only at dominant causal watermarks", () => {
    const { database, generations } = createRepos();

    // 1. Seed two pre-watermark legacy rows directly in projection_generations without field_projection_watermarks entries.
    const legacyActive = hashedGeneration("workspace-1", "ev-legacy-active", "verified");
    const legacyOld = hashedGeneration("workspace-1", "ev-legacy-old", "verified");
    const rawInsert = database.connection.prepare(`
      INSERT INTO projection_generations (
        generation_id, workspace_id, operator_manifest_digest, operator_versions_json,
        schema_version, input_event_frontier, governance_frontier, status, recorded_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    rawInsert.run(
      legacyActive.generation_id, legacyActive.workspace_id, legacyActive.operator_manifest_digest,
      legacyActive.operator_versions_json, legacyActive.schema_version, legacyActive.input_event_frontier,
      legacyActive.governance_frontier, legacyActive.status, legacyActive.recorded_at
    );
    rawInsert.run(
      legacyOld.generation_id, legacyOld.workspace_id, legacyOld.operator_manifest_digest,
      legacyOld.operator_versions_json, legacyOld.schema_version, legacyOld.input_event_frontier,
      legacyOld.governance_frontier, legacyOld.status, legacyOld.recorded_at
    );
    database.connection.prepare(`
      INSERT INTO projection_generation_pointer (workspace_id, active_generation_id, activated_at)
      VALUES ('workspace-1', ?, '2026-08-16T00:00:00.000Z')
    `).run(legacyActive.generation_id);
    database.connection.prepare(`
      UPDATE projection_generations SET status = 'active'
      WHERE workspace_id = 'workspace-1' AND generation_id = ?
    `).run(legacyActive.generation_id);

    // Forward upgrade from legacy active row to watermarked new generation succeeds.
    const modern = generations.insert(
      hashedGeneration("workspace-1", "ev-modern", "verified"),
      { source_event_seq: "9007199254740993" }
    );
    generations.activatePointer({
      workspace_id: "workspace-1",
      active_generation_id: modern.generation_id,
      activated_at: "2026-08-16T00:01:00.000Z"
    });
    expect(generations.readActive("workspace-1")?.generation_id).toBe(modern.generation_id);

    // Switching backward from watermarked modern generation to unwatermarked legacyOld MUST be rejected!
    expect(() =>
      generations.activatePointer({
        workspace_id: "workspace-1",
        active_generation_id: legacyOld.generation_id,
        activated_at: "2026-08-16T00:02:00.000Z"
      })
    ).toThrow(/ratchet cannot move backward/u);
    expect(generations.readActive("workspace-1")?.generation_id).toBe(modern.generation_id);

    // 2. Content-addressed ABA with active reader pin: A@10 (pinned) -> B@20 -> stale A@10 rejected -> fresh A@30 succeeds while preserving pin!
    database.connection.prepare(`
      INSERT INTO workspaces (
        workspace_id, name, root_path, workspace_kind, default_engine_binding,
        workspace_state, created_at, archived_at, default_engine_class
      ) VALUES ('ws-aba', 'aba', '/tmp/aba', 'local_repo', NULL, 'active', '2026-08-16T00:00:00.000Z', NULL, NULL)
    `).run();
    const genA = hashedGeneration("ws-aba", "content-A", "verified");
    const genB = hashedGeneration("ws-aba", "content-B", "verified");
    generations.insert(genA, { source_event_seq: 10 });
    generations.activatePointer({
      workspace_id: "ws-aba",
      active_generation_id: genA.generation_id,
      activated_at: "2026-08-16T00:10:00.000Z"
    });
    generations.pin({
      workspace_id: "ws-aba",
      generation_id: genA.generation_id,
      reader_id: "reader-pin-1",
      pinned_at: "2026-08-16T00:10:00.000Z",
      expires_at: "2026-08-17T00:00:00.000Z",
      released_at: null
    });

    generations.insert(genB, { source_event_seq: 20 });
    generations.activatePointer({
      workspace_id: "ws-aba",
      active_generation_id: genB.generation_id,
      activated_at: "2026-08-16T00:20:00.000Z"
    });
    expect(generations.collectRetired("ws-aba", "2026-08-16T00:21:00.000Z")).toEqual([]);

    // Replaying old observation A@10 cannot bypass B@20.
    generations.insert(genA, { source_event_seq: 10 });
    generations.persistStatus("ws-aba", genA.generation_id, "verified");
    expect(() =>
      generations.activatePointer({
        workspace_id: "ws-aba",
        active_generation_id: genA.generation_id,
        activated_at: "2026-08-16T00:25:00.000Z"
      })
    ).toThrow(/ratchet cannot move backward/u);

    // Legitimate return to content A at dominant causal sequence 30 advances watermark and activates cleanly while preserving pin.
    generations.insert(genA, { source_event_seq: 30 });
    generations.persistStatus("ws-aba", genA.generation_id, "verified");
    generations.activatePointer({
      workspace_id: "ws-aba",
      active_generation_id: genA.generation_id,
      activated_at: "2026-08-16T00:30:00.000Z"
    });
    expect(generations.readActive("ws-aba")?.generation_id).toBe(genA.generation_id);
    expect(generations.readPin("ws-aba", genA.generation_id, "reader-pin-1")).not.toBeNull();

    // 3. Equal causal replay cannot advance generation_seq or reactivate a retired generation: A@30 -> C@30 -> replay A@30.
    const genASeqAt30 = (
      database.connection
        .prepare("SELECT generation_seq FROM field_projection_watermarks WHERE workspace_id = 'ws-aba' AND generation_id = ?")
        .get(genA.generation_id) as { generation_seq: number | bigint }
    ).generation_seq;
    const genC = hashedGeneration("ws-aba", "content-C", "verified");
    generations.insert(genC, { source_event_seq: 30 });
    generations.activatePointer({
      workspace_id: "ws-aba",
      active_generation_id: genC.generation_id,
      activated_at: "2026-08-16T00:35:00.000Z"
    });
    expect(generations.readActive("ws-aba")?.generation_id).toBe(genC.generation_id);

    generations.insert(genA, { source_event_seq: 30 });
    const genASeqAfterEqualReplay = (
      database.connection
        .prepare("SELECT generation_seq FROM field_projection_watermarks WHERE workspace_id = 'ws-aba' AND generation_id = ?")
        .get(genA.generation_id) as { generation_seq: number | bigint }
    ).generation_seq;
    expect(genASeqAfterEqualReplay).toBe(genASeqAt30);
    generations.persistStatus("ws-aba", genA.generation_id, "verified");
    expect(() =>
      generations.activatePointer({
        workspace_id: "ws-aba",
        active_generation_id: genA.generation_id,
        activated_at: "2026-08-16T00:40:00.000Z"
      })
    ).toThrow(/ratchet cannot move backward/u);
    expect(generations.readActive("ws-aba")?.generation_id).toBe(genC.generation_id);
  });
});

function createRepos() {
  const database = openFieldDatabase();
  tracked.add(database);
  return {
    database,
    records: new SqliteFieldSourceRecordRepo(database, fieldSha256),
    spans: new SqliteFieldSourceSpanRepo(database, fieldSha256),
    jobs: new SqliteFieldDerivationJobRepo(database, fieldSha256),
    generations: new SqliteFieldProjectionGenerationRepo(database, fieldSha256),
    usage: new SqliteFieldCausalUsageRepo(database, fieldSha256),
    effects: new SqliteFieldProofEffectRepo(database, fieldSha256)
  };
}
