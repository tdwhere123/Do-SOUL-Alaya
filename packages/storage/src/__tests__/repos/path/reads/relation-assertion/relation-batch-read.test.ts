import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspaceKind, WorkspaceState } from "@do-soul/alaya-protocol";
import { initDatabase, type StorageDatabase } from "../../../../../sqlite/db.js";
import { SqliteRelationRecallReader } from "../../../../../repos/path/reads/relation-assertion/bounded-reader.js";
import { SqliteWorkspaceRepo } from "../../../../../repos/runtime/workspace-repo.js";
import { StorageError } from "../../../../../shared/errors.js";

const databases = new Set<StorageDatabase>();
const WS = "workspace-batch";
const T1 = "2026-01-01T00:00:00.000Z";
const T2 = "2026-02-01T00:00:00.000Z";
const T3 = "2026-03-01T00:00:00.000Z";

afterEach(() => {
  for (const database of databases) database.close();
  databases.clear();
});

function openDatabase(): StorageDatabase {
  const database = initDatabase({ filename: ":memory:" });
  databases.add(database);
  new SqliteWorkspaceRepo(database).create({
    workspace_id: WS,
    name: "batch workspace",
    root_path: "/tmp/ws-batch",
    workspace_kind: WorkspaceKind.LOCAL_REPO,
    default_engine_binding: null,
    workspace_state: WorkspaceState.ACTIVE
  });
  return database;
}

function insertDirectAssertion(
  db: StorageDatabase,
  input: Readonly<{
    readonly assertionId: string;
    readonly sourceId: string;
    readonly targetId: string;
    readonly kind: string;
    readonly admittedAt?: string;
    readonly receipt?: unknown;
  }>
): void {
  const at = input.admittedAt ?? T1;
  db.connection.prepare(`
    INSERT INTO relation_assertions (
      assertion_id, workspace_id, admission_event_id, identity_key,
      anchors_json, relation_kind, validity_json, formation_receipt_json, admitted_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    input.assertionId,
    WS,
    `evt-${input.assertionId}`,
    `key-${input.assertionId}`,
    JSON.stringify({
      source_anchor: { kind: "object", object_id: input.sourceId },
      target_anchor: { kind: "object", object_id: input.targetId }
    }),
    input.kind,
    JSON.stringify({ kind: "open", valid_from: at }),
    input.receipt === undefined ? null : JSON.stringify(input.receipt),
    at
  );
  db.connection.prepare(`
    INSERT INTO relation_assertion_evidence (
      assertion_id, evidence_id, source_event_type, source_event_id, source_occurred_at
    ) VALUES (?, ?, 'soul.signal.emitted', ?, ?)
  `).run(input.assertionId, `ev-${input.assertionId}`, `evt-src-${input.assertionId}`, at);
}

describe("SqliteRelationRecallReader.readBatchBySubjects", () => {
  it("matches per-subject read() across direct edges, bridged statement edges, asOf clock, resolutions, and erase barriers", () => {
    const db = openDatabase();
    insertDirectAssertion(db, {
      assertionId: "a-01",
      sourceId: "rec-01",
      targetId: "rec-02",
      kind: "next_round_in_session",
      admittedAt: T1,
      receipt: { operator_id: "session_structural_relation_v1", parameters: { container_key: "c1", prev_round: 0, next_round: 1 } }
    });
    insertDirectAssertion(db, {
      assertionId: "a-02",
      sourceId: "rec-02",
      targetId: "rec-01",
      kind: "prev_round_in_session",
      admittedAt: T1
    });
    insertDirectAssertion(db, {
      assertionId: "a-03",
      sourceId: "rec-02",
      targetId: "rec-03",
      kind: "next_round_in_session",
      admittedAt: T3
    });
    insertDirectAssertion(db, {
      assertionId: "a-erased",
      sourceId: "rec-01",
      targetId: "rec-erased",
      kind: "next_round_in_session",
      admittedAt: T1
    });
    db.connection.prepare(`
      INSERT INTO projection_erase_barriers (barrier_id, workspace_id, receipt_identity, subject_kind, subject_id, erased_at)
      VALUES ('b-1', ?, 'receipt-erase-1', 'source_record', 'rec-erased', ?)
    `).run(WS, T1);

    // Resolution history for a-02 at T2
    db.connection.prepare(`
      INSERT INTO event_log (event_id, event_type, entity_type, entity_id, workspace_id, run_id, caused_by, payload_json, created_at, revision)
      VALUES ('res-1', 'relation.assertion_resolved', 'relation_assertion', 'a-02', ?, NULL, 'test', ?, ?, 1)
    `).run(WS, JSON.stringify({ assertion_id: "a-02", resolution_kind: "retracted", resolved_at: T2 }), T2);

    // Bridged statement edge on rec-04 -> mem-src -> mem-tgt -> rec-05
    db.connection.prepare(`
      INSERT INTO source_records (record_id, workspace_id, source_id, source_version, content_digest, evidence_object_id, recorded_at, event_time, scope_class, operator_id, source_body, retained_content_bytes)
      VALUES ('rec-04', ?, 'src-4', 'v1', ?, NULL, ?, ?, 'project', 'op-test', 'body 4', 6),
             ('rec-05', ?, 'src-5', 'v1', ?, NULL, ?, ?, 'project', 'op-test', 'body 5', 6)
    `).run(WS, `sha256:${"4".repeat(64)}`, T1, T1, WS, `sha256:${"5".repeat(64)}`, T1, T1);
    db.connection.prepare(`
      INSERT INTO evidence_capsules (object_id, lifecycle_state, created_at, updated_at, created_by, evidence_kind, semantic_anchor, event_anchor, gist, run_id, workspace_id)
      VALUES ('art-4', 'active', ?, ?, 'test', 'explicit', 'statement', '{}', 'g4', 'run-test', ?),
             ('art-5', 'active', ?, ?, 'test', 'explicit', 'statement', '{}', 'g5', 'run-test', ?)
    `).run(T1, T1, WS, T1, T1, WS);
    db.connection.prepare(`
      INSERT INTO memory_entries (object_id, lifecycle_state, created_at, updated_at, created_by, dimension, source_kind, formation_kind, scope_class, content, evidence_refs, run_id, workspace_id)
      VALUES ('mem-4', 'active', ?, ?, 'test', 'observation', 'compiler', 'extracted', 'project', 'm4', '["art-4"]', 'run-test', ?),
             ('mem-5', 'active', ?, ?, 'test', 'observation', 'compiler', 'extracted', 'project', 'm5', '["art-5"]', 'run-test', ?)
    `).run(T1, T1, WS, T1, T1, WS);
    db.connection.prepare(`
      INSERT INTO source_statement_artifacts (workspace_id, artifact_id, record_id, source_id, target_json, key_text)
      VALUES (?, 'art-4', 'rec-04', 'src-4', '{}', 'k4'),
             (?, 'art-5', 'rec-05', 'src-5', '{}', 'k5')
    `).run(WS, WS);
    db.connection.prepare(`
      INSERT INTO source_statement_dependencies (workspace_id, artifact_id, record_id, source_id)
      VALUES (?, 'art-4', 'rec-04', 'src-4'), (?, 'art-5', 'rec-05', 'src-5')
    `).run(WS, WS);
    db.connection.prepare(`
      INSERT INTO source_statement_memory_bindings (workspace_id, memory_id, artifact_id)
      VALUES (?, 'mem-4', 'art-4'), (?, 'mem-5', 'art-5')
    `).run(WS, WS);
    insertDirectAssertion(db, {
      assertionId: "a-bridged",
      sourceId: "mem-4",
      targetId: "mem-5",
      kind: "next_round_in_session",
      admittedAt: T1
    });

    const reader = new SqliteRelationRecallReader(db);
    reader.prepareIndex();

    const subjects = ["rec-01", "rec-02", "rec-04", "rec-01", "rec-missing"];
    const predicates = ["prev_round_in_session", "next_round_in_session"] as const;

    for (const asOf of [undefined, T1, T2, T3]) {
      const batch = reader.readBatchBySubjects(WS, subjects, predicates, 8, asOf);
      expect(reader.readBatchBySubjects(WS, subjects, predicates, 8, asOf, { maxBytes: 2 * 1024 * 1024 })).toEqual(batch);
      expect([...batch.keys()]).toEqual(["rec-01", "rec-02", "rec-04", "rec-missing"]);
      for (const subject of ["rec-01", "rec-02", "rec-04", "rec-missing"]) {
        for (const predicate of predicates) {
          const single = reader.read(WS, subject, predicate, 8, 8, null, asOf);
          const batched = batch.get(subject)?.get(predicate);
          expect(batched).toEqual(single);
        }
      }
    }
  });

  it("refuses a batch before fetching rows whose JSON escaping expands beyond the byte limit", () => {
    const db = openDatabase();
    const predicate = "next_round_in_session";
    insertDirectAssertion(db, { assertionId: "escaped", sourceId: "rec", targetId: "target", kind: predicate });
    db.connection.prepare("UPDATE relation_assertion_evidence SET source_event_id = ? WHERE assertion_id = ?")
      .run("\t".repeat(16_000), "escaped");
    const reader = new SqliteRelationRecallReader(db);
    const reads: { nativeVisits: number; nativeBytes: number; rowsRead: number }[] = [];
    expect(() => reader.readBatchBySubjects(WS, ["rec"], [predicate], 8, T1, {
      maxBytes: 24_000, onRead: stats => reads.push(stats)
    })).toThrow(StorageError);
    expect(reads).toHaveLength(1);
    expect(reads[0]).toMatchObject({ nativeVisits: 1, rowsRead: 1 });
    expect(reads[0]!.nativeBytes).toBeGreaterThanOrEqual(16_000);
    expect(reads[0]!.nativeBytes).toBeLessThan(24_000);
  });

  it("reports exact preflight and pair costs on either side of the byte guard", () => {
    const db = openDatabase();
    const predicate = "next_round_in_session";
    const receipt = { parameters: { result_object_id: "é\t", note: "☃" } };
    insertDirectAssertion(db, {
      assertionId: "a", sourceId: "rec", targetId: "target", kind: predicate, receipt
    });
    const reader = new SqliteRelationRecallReader(db);
    const expected = reader.read(WS, "rec", predicate, 8, 8, null, T1);
    const raw = expected.rawRows[0]!;
    const fieldBytes = Object.entries(raw).reduce(
      (sum, [key, value]) => key === "result_id" || value === null ? sum : sum + Buffer.byteLength(String(value)), 0
    );
    const rowOverhead = 3 + Object.keys(raw).reduce((sum, column) => sum + column.length + 8, 0);
    const maxJsonBytes = 8 + rowOverhead + 6 * (fieldBytes + Buffer.byteLength(JSON.stringify(receipt)));
    const reads: { nativeVisits: number; nativeBytes: number; rowsRead: number }[] = [];
    const batch = (maxBytes: number) => reader.readBatchBySubjects(WS, ["rec", "missing"], [predicate], 8, T1, {
      maxBytes, onRead: stats => reads.push(stats)
    });
    expect(() => batch(maxJsonBytes - 1)).toThrow(expect.objectContaining({
      code: "RESOURCE_LIMIT"
    }));
    const preflight = { nativeVisits: 1, nativeBytes: fieldBytes, rowsRead: 1 };
    expect(reads.splice(0)).toEqual([preflight]);
    expect(batch(maxJsonBytes).get("rec")?.get(predicate)).toEqual(expected);
    expect(reads).toEqual([
      preflight,
      { nativeVisits: 1, nativeBytes: expected.bytesRead + 2, rowsRead: 1 },
      { nativeVisits: 1, nativeBytes: 4, rowsRead: 0 }
    ]);
  });

  it("keeps case-folded target restrictions and workspace isolation on query-only databases", () => {
    const db = openDatabase();
    const otherWorkspace = "workspace-other";
    new SqliteWorkspaceRepo(db).create({
      workspace_id: otherWorkspace, name: "other workspace", root_path: "/tmp/ws-other",
      workspace_kind: WorkspaceKind.LOCAL_REPO, default_engine_binding: null, workspace_state: WorkspaceState.ACTIVE
    });
    const predicate = "next_round_in_session";
    const insertMemory = db.connection.prepare(`
      INSERT INTO memory_entries (object_id, lifecycle_state, created_at, updated_at, created_by, dimension,
        source_kind, formation_kind, scope_class, content, evidence_refs, run_id, workspace_id)
      VALUES (?, ?, ?, ?, 'test', 'observation', 'compiler', 'extracted', 'project', 'target', '[]', 'run-test', ?)
    `);
    insertMemory.run("UPper", "dormant", T1, T1, WS);
    insertMemory.run("loWer", "active", T1, T1, WS);
    insertMemory.run("ÉTaRgeT", "dormant", T1, T1, WS);
    insertMemory.run(Buffer.from("BLoB"), "dormant", T1, T1, WS);
    insertMemory.run("ElsewHere", "dormant", T1, T1, otherWorkspace);
    db.connection.prepare(`
      INSERT INTO privacy_dependency_quarantine (workspace_id, object_kind, object_id) VALUES (?, 'memory_entry', 'loWer')
    `).run(WS);
    for (const targetId of ["upper", "LOWER", "Étarget", "éTARGET", "blob", "elsewhere"]) {
      insertDirectAssertion(db, { assertionId: `a-${targetId}`, sourceId: "rec", targetId, kind: predicate });
    }
    db.connection.pragma("query_only = ON");

    const reader = new SqliteRelationRecallReader(db);
    const actual = reader.readBatchBySubjects(WS, ["rec"], [predicate], 8, T1, { maxBytes: 32_768 }).get("rec")?.get(predicate);
    expect(actual?.observations.map(row => row.targetObjectId)).toEqual(["elsewhere", "éTARGET"]);
    expect(reader.read(WS, "rec", predicate, 8, 8, null, T1)).toEqual(actual);
  });

  it("enforces subject, predicate, and limitPerPair bounds and handles empty/zero inputs", () => {
    const db = openDatabase();
    const reader = new SqliteRelationRecallReader(db);
    expect(reader.readBatchBySubjects(WS, [], ["next_round_in_session"], 8).size).toBe(0);
    expect(reader.readBatchBySubjects(WS, ["rec-01"], [], 8).size).toBe(0);
    const zeroLimit = reader.readBatchBySubjects(WS, ["rec-01"], ["next_round_in_session"], 0);
    expect(zeroLimit.get("rec-01")?.get("next_round_in_session")).toMatchObject({
      observations: [],
      truncated: true,
      rowsRead: 0
    });
    expect(() => reader.readBatchBySubjects(WS, Array.from({ length: 65 }, (_, i) => `r-${i}`), ["next_round_in_session"], 8)).toThrow();
    expect(() => reader.readBatchBySubjects(WS, ["rec-01"], Array.from({ length: 9 }, (_, i) => `p-${i}`), 8)).toThrow();
    expect(() => reader.readBatchBySubjects(WS, ["rec-01"], ["next_round_in_session"], 65)).toThrow();
    expect(() => reader.readBatchBySubjects(WS, ["rec-01"], ["next_round_in_session"], -1)).toThrow();
  });

  it("matches read() for non-ASCII subject case-folding (e.g. É-root vs é-root)", () => {
    const db = openDatabase();
    insertDirectAssertion(db, {
      assertionId: "a-nonascii-1",
      sourceId: "é-root",
      targetId: "rec-target-1",
      kind: "next_round_in_session",
      admittedAt: T1
    });
    const reader = new SqliteRelationRecallReader(db);
    reader.prepareIndex();

    const batchUpper = reader.readBatchBySubjects(WS, ["É-root"], ["next_round_in_session"], 8);
    const singleUpper = reader.read(WS, "É-root", "next_round_in_session", 8, 8, null);
    expect(batchUpper.get("É-root")?.get("next_round_in_session")).toEqual(singleUpper);
    expect(singleUpper.observations).toHaveLength(1);

    const batchLower = reader.readBatchBySubjects(WS, ["é-root"], ["next_round_in_session"], 8);
    const singleLower = reader.read(WS, "é-root", "next_round_in_session", 8, 8, null);
    expect(batchLower.get("é-root")?.get("next_round_in_session")).toEqual(singleLower);
    expect(singleLower.observations).toHaveLength(1);
  });

  it("refuses an oversized bridged receipt and applies the row limit before measuring it", () => {
    const db = openDatabase();
    insertBridgedSubject(db);
    const kind = "next_round_in_session";
    insertDirectAssertion(db, { assertionId: "a-small", sourceId: "mem-mix", targetId: "small", kind });
    insertDirectAssertion(db, {
      assertionId: "z-large", sourceId: "mem-mix", targetId: "large", kind,
      receipt: { padding: "x".repeat(2_200_000) }
    });
    const reader = new SqliteRelationRecallReader(db);
    reader.prepareIndex();
    const reads: { nativeVisits: number; nativeBytes: number; rowsRead: number }[] = [];
    const batch = (limit: number) => reader.readBatchBySubjects(WS, ["rec-mix"], [kind], limit, T1, {
      maxBytes: 16_384, onRead: stats => reads.push(stats)
    });
    expect(batch(1).get("rec-mix")?.get(kind)?.observations.map(row => row.assertionId)).toEqual(["a-small"]);
    reads.length = 0;
    expect(() => batch(2)).toThrow(expect.objectContaining({ code: "RESOURCE_LIMIT" }));
    expect(reads).toEqual([{ nativeVisits: 2, nativeBytes: expect.any(Number), rowsRead: 2 }]);
    expect(reads[0]!.nativeBytes).toBeGreaterThan(2_200_000);
  });

  it("compiles guarded bridge grouping and limiting with only row locators", () => {
    const db = openDatabase();
    insertBridgedSubject(db);
    const kind = "next_round_in_session";
    insertDirectAssertion(db, { assertionId: "a-bridge", sourceId: "mem-mix", targetId: "target", kind });
    const reader = new SqliteRelationRecallReader(db);
    reader.prepareIndex();
    const prepare = vi.spyOn(db.connection, "prepare");
    try {
      const batch = reader.readBatchBySubjects(WS, ["rec-mix"], [kind], 8, T1, { maxBytes: 16_384 });
      expect(batch.get("rec-mix")?.get(kind)?.observations.map(row => row.assertionId)).toEqual(["a-bridge"]);
      const sql = prepare.mock.calls.find(([statement]) => statement.includes("pair_sizes AS MATERIALIZED"))?.[0] ?? "";
      const [preflight = "", payload = ""] = sql.split("\nUNION ALL\n");
      const selectors = [...preflight.matchAll(
        /SELECT (a\.rowid[^()]*?)\s+FROM (relation_assertions a|source_statement_artifacts ssa)[\s\S]*?LIMIT @limitPerPair\) picked/g
      )];
      expect(selectors.map(match => match[2])).toEqual(["relation_assertions a", "source_statement_artifacts ssa"]);
      for (const [selector, projection] of selectors) {
        expect(projection?.replace(/\s+/g, " ")).toBe(
          "a.rowid AS assertion_rowid, e.rowid AS evidence_rowid, r.rowid AS resolution_rowid, resolution_event.rowid AS resolution_event_rowid"
        );
        expect(selector).not.toContain("formation_receipt_json");
      }
      expect(selectors[1]?.[0]).toContain("GROUP BY a.assertion_id, e.evidence_id");
      expect(preflight.match(/formation_receipt_json/g)).toHaveLength(2);
      expect(preflight.match(/octet_length\(a\.formation_receipt_json\)/g)).toHaveLength(2);
      expect(payload).toContain("json_extract(a.formation_receipt_json, '$.parameters.result_object_id')");
      expect(payload).toContain("WHERE budget.max_json_bytes <= @maxBytes");

      const tablePage = db.connection.prepare("SELECT rootpage FROM sqlite_schema WHERE name = 'relation_assertions'").pluck().get();
      const receiptColumn = db.connection.prepare(
        "SELECT cid FROM pragma_table_info('relation_assertions') WHERE name = 'formation_receipt_json'"
      ).pluck().get();
      const opcodes = db.connection.prepare(`EXPLAIN ${preflight}`).all({
        workspaceId: WS, subjects: JSON.stringify([{ raw: "rec-mix", lower: "rec-mix" }]),
        predicates: JSON.stringify([kind]), limitPerPair: 8, asOf: T1
      }) as { opcode: string; p1: number; p2: number; p5: number }[];
      const tableCursors = new Set(opcodes.filter(op => op.opcode === "OpenRead" && op.p2 === tablePage).map(op => op.p1));
      const receiptLoads = opcodes.filter(op => op.opcode === "Column" && tableCursors.has(op.p1) && op.p2 === receiptColumn);
      // OPFLAG_BYTELENARG lets SQLite use the record header without loading the payload.
      expect(receiptLoads.length).toBeGreaterThanOrEqual(2);
      expect(receiptLoads.every(op => (op.p5 & 0xc0) === 0xc0)).toBe(true);
    } finally {
      prepare.mockRestore();
    }
  });

  it("accounts pre-merge direct and bridged nativeVisits and nativeBytes when merge discards overflow rows", () => {
    const db = openDatabase();
    insertBridgedSubject(db);
    for (let i = 0; i < 4; i += 1) {
      insertDirectAssertion(db, {
        assertionId: `a-direct-${i}`,
        sourceId: "rec-mix",
        targetId: `tgt-d-${i}`,
        kind: "next_round_in_session",
        admittedAt: T1
      });
      insertDirectAssertion(db, {
        assertionId: `a-bridge-${i}`,
        sourceId: "mem-mix",
        targetId: `tgt-b-${i}`,
        kind: "next_round_in_session",
        admittedAt: T1
      });
    }
    const reader = new SqliteRelationRecallReader(db);
    reader.prepareIndex();

    const batched = reader.readBatchBySubjects(WS, ["rec-mix"], ["next_round_in_session"], 4, T1, {
      maxBytes: 32_768
    }).get("rec-mix")!.get("next_round_in_session")!;
    const single = reader.read(WS, "rec-mix", "next_round_in_session", 4, 4, null, T1);
    expect(batched).toEqual(single);
    expect(batched.rowsRead).toBe(4);
    expect(batched.truncated).toBe(true);
    expect(batched.nativeVisits).toBe(8);
    expect(batched.nativeBytes).toBeGreaterThan(batched.bytesRead);
  });
});

function insertBridgedSubject(db: StorageDatabase): void {
  db.connection.prepare(`
    INSERT INTO source_records (record_id, workspace_id, source_id, source_version, content_digest, evidence_object_id, recorded_at, event_time, scope_class, operator_id, source_body, retained_content_bytes)
    VALUES ('rec-mix', ?, 'src-mix', 'v1', ?, NULL, ?, ?, 'project', 'op-test', 'mix body', 8)
  `).run(WS, `sha256:${"a".repeat(64)}`, T1, T1);
  db.connection.prepare(`
    INSERT INTO evidence_capsules (object_id, lifecycle_state, created_at, updated_at, created_by, evidence_kind, semantic_anchor, event_anchor, gist, run_id, workspace_id)
    VALUES ('art-mix', 'active', ?, ?, 'test', 'explicit', 'statement', '{}', 'gmix', 'run-test', ?)
  `).run(T1, T1, WS);
  db.connection.prepare(`
    INSERT INTO memory_entries (object_id, lifecycle_state, created_at, updated_at, created_by, dimension, source_kind, formation_kind, scope_class, content, evidence_refs, run_id, workspace_id)
    VALUES ('mem-mix', 'active', ?, ?, 'test', 'observation', 'compiler', 'extracted', 'project', 'mmix', '["art-mix"]', 'run-test', ?)
  `).run(T1, T1, WS);
  db.connection.prepare(`
    INSERT INTO source_statement_artifacts (workspace_id, artifact_id, record_id, source_id, target_json, key_text)
    VALUES (?, 'art-mix', 'rec-mix', 'src-mix', '{}', 'kmix')
  `).run(WS);
  db.connection.prepare(`
    INSERT INTO source_statement_dependencies (workspace_id, artifact_id, record_id, source_id)
    VALUES (?, 'art-mix', 'rec-mix', 'src-mix')
  `).run(WS);
  db.connection.prepare(`
    INSERT INTO source_statement_memory_bindings (workspace_id, memory_id, artifact_id)
    VALUES (?, 'mem-mix', 'art-mix')
  `).run(WS);
}
