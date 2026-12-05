import { afterEach, describe, expect, it } from "vitest";
import { initDatabase, type StorageDatabase } from "../../../../../sqlite/db.js";
import { SqliteRelationRecallReader } from "../../../../../repos/path/reads/relation-assertion/bounded-reader.js";
import { readAdjacentSourceRoots } from "../../../../../repos/field/adjacent-source-root-reader.js";
import { SqliteSourceRootRecallReader } from "../../../../../repos/field/bounded-source-root-reader.js";
import { SqliteEvidenceCapsuleRepo } from "../../../../../repos/capsules/evidence-capsule-repo.js";
import { readContainerInventoryManifest } from "../../../../../repos/field/container-inventory-read.js";
import { SqliteFieldSourceRecordRepo } from "../../../../../repos/field/source-repo.js";
import { SqliteWorkspaceRepo } from "../../../../../repos/runtime/workspace-repo.js";
import { WorkspaceKind, WorkspaceState, canonicalJson } from "@do-soul/alaya-protocol";
import { createHash } from "node:crypto";
import { CLOCK, fieldSha256, hashedOriginalRecord } from "../../../field/field-contract-fixture.js";

const databases = new Set<StorageDatabase>();

afterEach(() => {
  for (const database of databases) database.close();
  databases.clear();
});

describe("SqliteRelationRecallReader cursor", () => {
  it.each(["not-json", "null", "[]", JSON.stringify({ source_observations: [{ source_id: "event", source_sha256: "bad" }] })])(
    "rejects malformed present formation receipt %s instead of admitting empty observations", (receipt) => {
      const database = openDatabase(), [id] = plantAssertions(database, 1);
      const reader = new SqliteRelationRecallReader(database);
      const before = reader.read("workspace-1", "vega", "owns", 1).observations;
      expect(before).toHaveLength(1);
      expect(before[0]?.sourceObservations).toEqual([]);
      database.connection.prepare("UPDATE relation_assertions SET formation_receipt_json = ? WHERE assertion_id = ?")
        .run(receipt, id);
      expect(() => reader.read("workspace-1", "vega", "owns", 1)).toThrow();
    }
  );

  it("admits assertions by precise UTC instant instead of timestamp text", () => {
    const database = openDatabase(), [id] = plantAssertions(database, 1);
    const reader = new SqliteRelationRecallReader(database);
    database.connection.prepare("UPDATE relation_assertions SET admitted_at = ? WHERE assertion_id = ?")
      .run("2026-09-09T00:00:00.0001Z", id);
    const read = (stamp: string) => reader.read("workspace-1", "vega", "owns", 1, 1, null, stamp);
    expect(read("2026-09-09T00:00Z").observations).toEqual([]);
    expect(read("2026-09-09T00:00:00.000Z").observations).toEqual([]);
    expect(read("2026-09-09T00:00:00.000100Z").observations.map((row) => row.assertionId)).toEqual([id]);
    expect(read("2026-09-09T00:00:00.000099999Z").observations).toEqual([]);
  });

  it("reconstructs resolution history and current fallback at submillisecond boundaries", () => {
    const database = openDatabase(), [id] = plantAssertions(database, 1);
    const reader = new SqliteRelationRecallReader(database);
    const append = database.connection.prepare(`INSERT INTO event_log
      (event_id,event_type,entity_type,entity_id,workspace_id,run_id,caused_by,payload_json,created_at,revision)
      VALUES (?, 'relation.assertion_resolved', 'relation_assertion', ?, 'workspace-1', NULL, 'test', ?, ?, ?)`);
    for (const [revision, kind, stamp] of [[1, "contradicted", "2026-09-09T00:00:00.0001Z"],
      [2, "retracted", "2026-09-09T00:00:00.0002Z"]] as const) {
      append.run(`resolution-${revision}`, id, JSON.stringify({ assertion_id: id, resolution_kind: kind, resolved_at: stamp }), stamp, revision);
    }
    const read = (stamp: string) => reader.read("workspace-1", "vega", "owns", 1, 1, null, stamp).observations[0];
    expect(read("2026-09-09T00:00Z")?.resolutionKind).toBeNull();
    expect(read("2026-09-09T00:00:00.000100Z")?.resolutionKind).toBe("contradicted");
    expect(read("2026-09-09T00:00:00.000150Z")?.resolutionKind).toBe("contradicted");
    expect(read("2026-09-09T00:00:00.000200Z")?.resolutionKind).toBe("retracted");
    database.connection.prepare(`INSERT INTO relation_assertion_resolution_current
      (assertion_id,workspace_id,resolution_id,resolution_event_id,resolution_kind,resolved_at,reason)
      VALUES (?, 'workspace-1', 'current-resolution', 'resolution-2', 'retracted', ?, 'test')`)
      .run(id, "2026-09-09T00:00:00.0002Z");
    database.connection.prepare("DELETE FROM event_log WHERE event_type = 'relation.assertion_resolved'").run();
    expect(read("2026-09-09T00:00Z")?.resolutionKind).toBeNull();
    expect(read("2026-09-09T00:00:00.000199Z")?.resolutionKind).toBeNull();
    expect(read("2026-09-09T00:00:00.000200Z")?.resolutionKind).toBe("retracted");
  });

  it("uses the prepared subject and bridged statement indexes without requiring them in SQL", () => {
    const database = openDatabase();
    plantAssertions(database, 3);
    const reader = new SqliteRelationRecallReader(database);
    reader.prepareIndex();
    expect(JSON.stringify(reader.explain("workspace-1", "vega", "owns"))).toContain("idx_relation_recall_subject");
    const planText = JSON.stringify(reader.explainBridged("workspace-1", "rec-1", "owns"));
    expect(planText).toContain("idx_source_statement_record_lower");
    expect(planText).toContain("idx_statement_memory_binding_artifact");
    expect(planText).toContain("idx_relation_recall_subject");
  });

  it("reads and advances a query-only snapshot without optional recall indexes", () => {
    const database = openDatabase();
    const ids = plantAssertions(database, 3);
    database.connection.exec("DROP INDEX IF EXISTS idx_relation_recall_subject; DROP INDEX IF EXISTS idx_relation_recall_predicate;");
    database.connection.pragma("query_only = ON");
    const reader = new SqliteRelationRecallReader(database);
    const first = reader.read("workspace-1", "vega", "owns", 1);
    const rest = reader.read("workspace-1", null, "owns", 8, 8, first.committedThrough);
    expect([...first.observations, ...rest.observations].map((row) => row.assertionId)).toEqual(ids);
    expect(rest.truncated).toBe(false);
    expect(database.connection.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'idx_relation_recall_%'").all()).toEqual([]);
  });

  it("reconstructs the exact admitted resolution at as-of from EventLog history", () => {
    const database = openDatabase();
    const [id] = plantAssertions(database, 1);
    const append = database.connection.prepare(`INSERT INTO event_log
      (event_id,event_type,entity_type,entity_id,workspace_id,run_id,caused_by,payload_json,created_at,revision)
      VALUES (?, 'relation.assertion_resolved', 'relation_assertion', ?, 'workspace-1', NULL, 'test', ?, ?, ?)`);
    for (const [revision, kind, stamp] of [[1, "contradicted", "2026-02-01T00:00:00.000Z"], [2, "retracted", "2026-03-01T00:00:00.000Z"]] as const) {
      append.run(`resolution-${revision}`, id, JSON.stringify({ assertion_id: id, resolution_kind: kind, resolved_at: stamp }), stamp, revision);
    }
    const reader = new SqliteRelationRecallReader(database); reader.prepareIndex();
    expect(reader.read("workspace-1", "vega", "owns", 1, 1, null, "2025-12-01T00:00:00.000Z").observations).toEqual([]);
    expect(reader.read("workspace-1", "vega", "owns", 1, 1, null, "2026-01-15T00:00:00.000Z").observations[0]?.resolutionKind).toBeNull();
    expect(reader.read("workspace-1", "vega", "owns", 1, 1, null, "2026-02-15T00:00:00.000Z").observations[0]?.resolutionKind).toBe("contradicted");
    expect(reader.read("workspace-1", "vega", "owns", 1, 1, null, "2026-03-15T00:00:00.000Z").observations[0]?.resolutionKind).toBe("retracted");
  });

  it("keeps the one-shot relation page and concatenates advancing pages", () => {
    const database = openDatabase();
    const ids = plantAssertions(database, 8);
    const reader = new SqliteRelationRecallReader(database);
    reader.prepareIndex();
    const full = reader.read("workspace-1", "vega", "owns", 16);
    expect(full.observations.map((row) => row.assertionId)).toEqual(ids);
    expect(full.truncated).toBe(false);
    const pages: string[] = [];
    let after: string | null = null;
    for (let step = 0; step < 16; step += 1) {
      const page = reader.read("workspace-1", "vega", "owns", 2, 512, after);
      pages.push(...page.observations.map((row) => row.assertionId));
      if (!page.truncated) break;
      after = page.committedThrough ?? after;
    }
    expect(pages).toEqual(full.observations.map((row) => row.assertionId));
    expect(pages).toEqual(ids);
  });

  it("reports a native zero-row interrupt as truncated, not a completed empty domain", () => {
    const database = openDatabase();
    const ids = plantAssertions(database, 8);
    const reader = new SqliteRelationRecallReader(database);
    reader.prepareIndex();
    const interrupted = reader.read("workspace-1", "vega", "owns", 16, 0);
    expect(interrupted.observations).toEqual([]);
    expect(interrupted.truncated).toBe(true);
    expect(interrupted.nativeVisits).toBe(0);
    const during = reader.read("workspace-1", "vega", "owns", 16, 1);
    expect(during.observations.map((row) => row.assertionId)).toEqual([ids[0]]);
    expect(during.truncated).toBe(true);
    expect(during.nativeVisits).toBeGreaterThan(0);
    const empty = reader.read("workspace-1", "vega", "missing", 16);
    expect(empty.observations).toEqual([]);
    expect(empty.truncated).toBe(false);
  });

  it("advances a compound cursor through two evidence rows at nativeLimit 1", () => {
    const database = openDatabase();
    const ids = plantAssertions(database, 2);
    database.connection.prepare(`
      INSERT INTO relation_assertion_evidence (
        assertion_id, evidence_id, source_event_type, source_event_id, source_occurred_at
      ) VALUES (?, ?, 'soul.signal.emitted', ?, ?)
    `).run(ids[0], "evidence-extra", "event-extra", "2026-01-01T00:00:00.000Z");
    const reader = new SqliteRelationRecallReader(database);
    reader.prepareIndex();
    const first = reader.read("workspace-1", "vega", "owns", 1, 1, null);
    expect(first.observations[0]?.evidenceRefs).toHaveLength(1);
    expect(first.nativeVisits).toBe(1);
    expect(first.truncated).toBe(true);
    expect(first.committedThrough).not.toBeNull();
    const second = reader.read("workspace-1", "vega", "owns", 1, 1, first.committedThrough);
    expect(second.observations.map((row) => row.assertionId)).toEqual([ids[0]]);
    expect(second.observations[0]?.evidenceRefs).toHaveLength(1);
    expect(new Set([...first.observations[0]!.evidenceRefs, ...second.observations[0]!.evidenceRefs]).size).toBe(2);
    const third = reader.read("workspace-1", "vega", "owns", 1, 1, second.committedThrough);
    expect(third.observations.map((row) => row.assertionId)).toEqual([ids[1]]);
  });

  it("retains one evidence fragment per native visit across a thousand receipts", () => {
    const database = openDatabase();
    const ids = plantAssertions(database, 2);
    const insert = database.connection.prepare(`
      INSERT INTO relation_assertion_evidence (
        assertion_id, evidence_id, source_event_type, source_event_id, source_occurred_at
      ) VALUES (?, ?, 'soul.signal.emitted', ?, ?)
    `);
    for (let index = 0; index < 999; index += 1) {
      insert.run(ids[0], `evidence-extra-${index}`, `event-extra-${index}`, "2026-01-01T00:00:00.000Z");
    }
    const reader = new SqliteRelationRecallReader(database);
    reader.prepareIndex();
    const seen: string[] = [];
    const evidence = new Set<string>();
    let after: string | null = null;
    for (let step = 0; step < 1010; step += 1) {
      const page = reader.read("workspace-1", "vega", "owns", 1, 1, after);
      seen.push(...page.observations.map((row) => row.assertionId));
      expect(page.nativeVisits).toBeLessThanOrEqual(1);
      expect(page.observations.flatMap((row) => row.evidenceRefs)).toHaveLength(page.rowsRead);
      expect(page.bytesRead).toBe(Buffer.byteLength(JSON.stringify(page.rawRows), "utf8"));
      for (const row of page.observations) for (const ref of row.evidenceRefs) evidence.add(ref);
      after = page.committedThrough;
      if (!page.truncated) break;
    }
    expect([...new Set(seen)]).toEqual(ids);
    expect(evidence.size).toBe(1001);
  });

  it("emits a 32-row prefix of 40 matches and concatenates resume without skip or dup", () => {
    const database = openDatabase();
    const ids = plantAssertions(database, 40);
    const reader = new SqliteRelationRecallReader(database);
    reader.prepareIndex();
    const first = reader.read("workspace-1", "vega", "owns", 32, 32);
    expect(first.observations.map((row) => row.assertionId)).toEqual(ids.slice(0, 32));
    expect(first.truncated).toBe(true);
    const second = reader.read("workspace-1", "vega", "owns", 32, 32, first.committedThrough);
    const concatenated = [
      ...first.observations.map((row) => row.assertionId),
      ...second.observations.map((row) => row.assertionId)
    ];
    expect(concatenated).toEqual(ids);
    expect(new Set(concatenated).size).toBe(ids.length);
  });

  it("returns formation source observations instead of only result_object_id", () => {
    const database = openDatabase();
    const [id] = plantAssertions(database, 1);
    const digest = "a".repeat(64);
    database.connection.prepare(`UPDATE relation_assertions SET formation_receipt_json = ? WHERE assertion_id = ?`).run(
      JSON.stringify({
        parameters: { result_object_id: "person-01" },
        source_observations: [{ source_kind: "event_log_entry", source_id: "event-assert-01", source_sha256: digest }]
      }),
      id
    );
    const reader = new SqliteRelationRecallReader(database);
    reader.prepareIndex();
    const row = reader.read("workspace-1", "vega", "owns", 1).observations[0];
    expect(row?.sourceObservations).toEqual([{ source_id: "event-assert-01", source_sha256: digest }]);
    expect(row?.resultObjectId).toBe("person-01");
  });

  it("preserves adjacent target-open reserves and refuses oversized relation receipts before materialization", () => {
    const database = openDatabase();
    const sha = (v: string) => `sha256:${createHash("sha256").update(canonicalJson(v)).digest("hex")}`;
    const records = new SqliteFieldSourceRecordRepo(database, sha);
    const reader = new SqliteRelationRecallReader(database);
    const hugeReceipt = JSON.stringify({
      operator_id: "session_structural_relation_v1",
      parameters: { container_key: "c1", prev_round: 0, next_round: 1, padding: "x".repeat(32_768) },
      decision: { relation_kind: "next_round_in_session", source_object_id: "rec-a", target_object_id: "rec-b" },
      source_observations: [{ source_kind: "event_log_entry", source_id: "ev-1", source_sha256: "a".repeat(64) }]
    });
    database.connection.prepare(`
      INSERT INTO relation_assertions (assertion_id, workspace_id, admission_event_id, identity_key, anchors_json, relation_kind, validity_json, formation_receipt_json, admitted_at)
      VALUES ('adj-huge', 'workspace-1', 'ev-adj', 'id-adj', ?, 'next_round_in_session', ?, ?, '2026-01-01T00:00:00.000Z')
    `).run(
      JSON.stringify({ source_anchor: { kind: "object", object_id: "rec-a" }, target_anchor: { kind: "object", object_id: "rec-b" } }),
      JSON.stringify({ kind: "open", valid_from: "2026-01-01T00:00:00.000Z" }),
      hugeReceipt
    );
    database.connection.prepare(`
      INSERT INTO relation_assertion_evidence (assertion_id, evidence_id, source_event_type, source_event_id, source_occurred_at)
      VALUES ('adj-huge', 'evid-adj', 'soul.signal.emitted', 'ev-adj', '2026-01-01T00:00:00.000Z')
    `).run();

    // Work allowance at or below target-open reserve (5) does not consume reserve on relation reads
    const reserveReads: { nativeVisits: number; bytesRead: number; rowVisits: number }[] = [];
    const underReserve = readAdjacentSourceRoots({
      records, relations: reader, openCurrent: () => ({ status: "not_found" }),
      workspaceId: "workspace-1", rootId: "rec-a", steps: 1, asOf: "2026-02-01T00:00:00.000Z",
      remainingByteBudget: 2048, anchorScopeClass: "project", authorizedScopes: ["project"],
      onRead: (r) => reserveReads.push(r), allowance: { workLimit: 6, nativeByteLimit: 16_384 }
    });
    expect(underReserve).toEqual([]);
    expect(reserveReads).toEqual([]);

    // Tight nativeByteLimit aborts at locator preflight before materializing the 32 KiB receipt
    const byteReads: { nativeVisits: number; bytesRead: number; rowVisits: number }[] = [];
    const overByte = readAdjacentSourceRoots({
      records, relations: reader, openCurrent: () => ({ status: "not_found" }),
      workspaceId: "workspace-1", rootId: "rec-a", steps: 1, asOf: "2026-02-01T00:00:00.000Z",
      remainingByteBudget: 2048, anchorScopeClass: "project", authorizedScopes: ["project"],
      onRead: (r) => byteReads.push(r), allowance: { workLimit: 32, nativeByteLimit: 14_000 }
    });
    expect(overByte).toEqual([]);
    const totalBytesCharged = byteReads.reduce((sum, r) => sum + r.bytesRead, 0);
    expect(totalBytesCharged).toBeLessThan(1024);
  });

  it("reports resource_limited rather than container_exceeds_limit when maxWork = 1025 is exhausted at 1025 rows", () => {
    const database = openDatabase();
    const sha = (v: string) => `sha256:${createHash("sha256").update(canonicalJson(v)).digest("hex")}`;
    const records = new SqliteFieldSourceRecordRepo(database, sha);
    const insRound = database.connection.prepare(
      `INSERT INTO host_session_rounds (workspace_id, container_key, round_index, root_id, state) VALUES ('workspace-1', 'big-rounds', ?, ?, 'done')`
    );
    for (let i = 0; i < 1030; i += 1) insRound.run(i, `root-${i}`);
    const atSimulLimit = readContainerInventoryManifest(database, records, {
      workspaceId: "workspace-1", domainId: "big-rounds", authorizedScopes: ["project"], workLimit: 1025
    });
    expect(atSimulLimit).toMatchObject({ status: "open", reason: "resource_limited", rowsRead: 1025 });
    const aboveLimit = readContainerInventoryManifest(database, records, {
      workspaceId: "workspace-1", domainId: "big-rounds", authorizedScopes: ["project"], workLimit: 5000
    });
    expect(aboveLimit).toMatchObject({ status: "open", reason: "container_exceeds_limit", rowsRead: 1025 });
  });

  it("sets resourceLimited: true on empty truncated pageFamilies page when workLimit = 1", () => {
    const database = openDatabase();
    const sha = (v: string) => `sha256:${createHash("sha256").update(canonicalJson(v)).digest("hex")}`;
    const records = new SqliteFieldSourceRecordRepo(database, sha);
    const capsules = new SqliteEvidenceCapsuleRepo(database);
    const sourceReader = new SqliteSourceRootRecallReader(records, capsules);
    const page = sourceReader.page({
      workspaceId: "workspace-1",
      limit: 4,
      nativeLimit: 4,
      workLimit: 1,
      afterCursor: null
    });
    expect(page.rows).toEqual([]);
    expect(page.truncated).toBe(true);
    expect(page.resourceLimited).toBe(true);
  });

  it("rejects out-of-bounds directional requests before reading adjacency", () => {
    const database = openDatabase();
    const sourceReader = new SqliteSourceRootRecallReader(new SqliteFieldSourceRecordRepo(database, (value) =>
      `sha256:${createHash("sha256").update(canonicalJson(value)).digest("hex")}`), new SqliteEvidenceCapsuleRepo(database));
    const input = { workspaceId: "workspace-1", rootId: "anchor", asOf: "2026-02-01T00:00:00.000Z", remainingByteBudget: 2048 };
    for (const budget of [{ beforeSteps: -1 }, { afterSteps: 1.5 }, { beforeSteps: 3, afterSteps: 2 },
      { steps: 0 as const, afterSteps: 4 }]) {
      expect(() => sourceReader.readAdjacentSourceTargets({ ...input, ...budget })).toThrow(
        expect.objectContaining({ code: "VALIDATION_FAILED" })
      );
    }
    expect(sourceReader.readAdjacentSourceTargets({ ...input, steps: 0 })).toEqual([]);
  });

  it("limits byte-window reads to four hops per side only when requested", () => {
    const database = openDatabase();
    const workspaceId = "workspace-1";
    const records = new SqliteFieldSourceRecordRepo(database, fieldSha256);
    const reader = new SqliteSourceRootRecallReader(records, new SqliteEvidenceCapsuleRepo(database), new SqliteRelationRecallReader(database));
    const ids = Array.from({ length: 20 }, (_, index) => records.insert({
      ...hashedOriginalRecord(workspaceId, `Short turn ${index}.`, `short-turn-${index}`), scope_class: "project"
    }).record_id);
    const message = database.connection.prepare(`INSERT INTO host_session_messages
      (workspace_id, container_key, message_id, position, container_scope, container_id, role, completeness, fidelity,
       host_reported_at, content_digest, run_id, producer, admitted_at, round_index, round_root_id)
      VALUES (?, 'short-turns', ?, ?, 'session', 'short-turns', 'user', 'complete', 'original_bytes', ?, ?, 'run', 'test', ?, ?, ?)`);
    const edge = database.connection.prepare(`INSERT INTO relation_assertions
      (assertion_id, workspace_id, admission_event_id, identity_key, anchors_json, relation_kind, validity_json, admitted_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    const evidence = database.connection.prepare(`INSERT INTO relation_assertion_evidence
      (assertion_id, evidence_id, source_event_type, source_event_id, source_occurred_at) VALUES (?, ?, 'soul.signal.emitted', ?, ?)`);
    for (const [index, id] of ids.entries()) {
      message.run(workspaceId, `message-${index}`, index, CLOCK, records.findById(workspaceId, id)!.content_digest, CLOCK, index, id);
      for (const [direction, target] of [["prev_round_in_session", ids[index - 1]], ["next_round_in_session", ids[index + 1]]] as const) {
        if (target === undefined) continue;
        const assertionId = `${direction}-${index}`;
        edge.run(assertionId, workspaceId, `event-${assertionId}`, `identity-${assertionId}`, JSON.stringify({
          source_anchor: { kind: "object", object_id: id }, target_anchor: { kind: "object", object_id: target }
        }), direction, JSON.stringify({ kind: "open", valid_from: CLOCK }), CLOCK);
        evidence.run(assertionId, `evidence-${assertionId}`, `event-${assertionId}`, CLOCK);
      }
    }
    const read = (maxWindowSteps?: number) => {
      let work = 0;
      const visited: string[] = [];
      const rows = reader.readAdjacentSourceTargets({ workspaceId, rootId: ids[9]!, asOf: CLOCK,
        adjacentWindow: "byte_budget", ...(maxWindowSteps === undefined ? {} : { maxWindowSteps }),
        remainingByteBudget: 1536, authorizedScopes: ["project"], onRead: ({ nativeVisits }) => { work += nativeVisits; },
        isCovered: ({ root_id }) => { visited.push(root_id); return false; }
      });
      return { work, visited, roots: rows.map(({ row }) => row.root_id) };
    };
    const bounded = read(4);
    const full = read();
    expect(bounded.roots).toEqual([...ids.slice(5, 9), ...ids.slice(10, 14)]);
    expect(bounded.visited).toEqual([ids[8], ids[10], ids[7], ids[11], ids[6], ids[12], ids[5], ids[13]]);
    expect(full.roots).toEqual([...ids.slice(0, 9), ...ids.slice(10)]);
    expect(bounded.work).toBeLessThan(full.work);
  });

  it.each([{ steps: 1 }, { adjacentWindow: "byte_budget" }] as const)(
    "reports resource interruption when the work allowance truncates the relation page for %j", (adjacency) => {
    const database = openDatabase();
    const sha = (v: string) => `sha256:${createHash("sha256").update(canonicalJson(v)).digest("hex")}`;
    const records = new SqliteFieldSourceRecordRepo(database, sha);
    const capsules = new SqliteEvidenceCapsuleRepo(database);
    const relations = new SqliteRelationRecallReader(database);
    const sourceReader = new SqliteSourceRootRecallReader(records, capsules, relations);
    const insAssertion = database.connection.prepare(`
      INSERT INTO relation_assertions (assertion_id, workspace_id, admission_event_id, identity_key, anchors_json, relation_kind, validity_json, formation_receipt_json, admitted_at)
      VALUES (?, 'workspace-1', ?, ?, ?, 'next_round_in_session', ?, ?, '2026-01-01T00:00:00.000Z')
    `);
    const insEvid = database.connection.prepare(`
      INSERT INTO relation_assertion_evidence (assertion_id, evidence_id, source_event_type, source_event_id, source_occurred_at)
      VALUES (?, ?, 'soul.signal.emitted', ?, '2026-01-01T00:00:00.000Z')
    `);
    for (let i = 1; i <= 3; i += 1) {
      const targetId = `rec-b-${i}`;
      insAssertion.run(
        `adj-trunc-${i}`,
        `ev-trunc-${i}`,
        `id-trunc-${i}`,
        JSON.stringify({ source_anchor: { kind: "object", object_id: "rec-a" }, target_anchor: { kind: "object", object_id: targetId } }),
        JSON.stringify({ kind: "open", valid_from: "2026-01-01T00:00:00.000Z" }),
        JSON.stringify({
          operator_id: "session_structural_relation_v1",
          parameters: { container_key: "c1", prev_round: 0, next_round: 1 },
          decision: { relation_kind: "next_round_in_session", source_object_id: "rec-a", target_object_id: targetId },
          source_observations: [{ source_kind: "event_log_entry", source_id: `ev-${i}`, source_sha256: "a".repeat(64) }]
        })
      );
      insEvid.run(`adj-trunc-${i}`, `evid-trunc-${i}`, `ev-trunc-${i}`);
    }
    let resourceLimitedCalled = false;
    const reads: { nativeVisits: number; bytesRead: number; rowVisits: number }[] = [];
    const adjacent = sourceReader.readAdjacentSourceTargets({
      workspaceId: "workspace-1",
      rootId: "rec-a",
      ...adjacency,
      asOf: "2026-02-01T00:00:00.000Z",
      remainingByteBudget: 2048,
      anchorScopeClass: "project",
      authorizedScopes: ["project"],
      onRead: (r) => reads.push(r),
      onResourceLimited: () => { resourceLimitedCalled = true; },
      allowance: { workLimit: 20, nativeByteLimit: 16_384 }
    });
    expect(adjacent).toEqual([]);
    expect(reads.length).toBeGreaterThanOrEqual(2);
    expect(resourceLimitedCalled).toBe(true);
  });
});

function openDatabase(): StorageDatabase {
  const database = initDatabase({ filename: ":memory:" });
  databases.add(database);
  new SqliteWorkspaceRepo(database).create({
    workspace_id: "workspace-1",
    name: "workspace one",
    root_path: "/tmp/ws1",
    workspace_kind: WorkspaceKind.LOCAL_REPO,
    default_engine_binding: null,
    workspace_state: WorkspaceState.ACTIVE
  });
  return database;
}

function plantAssertions(database: StorageDatabase, count: number): readonly string[] {
  const ids = Array.from({ length: count }, (_, index) => `assert-${String(index + 1).padStart(2, "0")}`);
  const asOf = "2026-01-01T00:00:00.000Z";
  const assertion = database.connection.prepare(`
    INSERT INTO relation_assertions (
      assertion_id, workspace_id, admission_event_id, identity_key,
      anchors_json, relation_kind, validity_json, formation_receipt_json, admitted_at
    ) VALUES (?, 'workspace-1', ?, ?, ?, 'owns', ?, ?, ?)
  `);
  const evidence = database.connection.prepare(`
    INSERT INTO relation_assertion_evidence (
      assertion_id, evidence_id, source_event_type, source_event_id, source_occurred_at
    ) VALUES (?, ?, 'soul.signal.emitted', ?, ?)
  `);
  for (const [index, assertionId] of ids.entries()) {
    const target = `person-${String(index + 1).padStart(2, "0")}`;
    assertion.run(
      assertionId,
      `event-${assertionId}`,
      `identity-${assertionId}`,
      JSON.stringify({
        source_anchor: { kind: "object", object_id: "vega" },
        target_anchor: { kind: "object", object_id: target }
      }),
      JSON.stringify({ kind: "open", valid_from: asOf }),
      JSON.stringify({ parameters: { result_object_id: target } }),
      asOf
    );
    evidence.run(assertionId, `evidence-${assertionId}`, `event-${assertionId}`, asOf);
  }
  return ids;
}
