import { afterEach, describe, expect, it } from "vitest";
import type { ScopeInventoryPin } from "@do-soul/alaya-protocol";
import type { StorageDatabase } from "../../../sqlite/db.js";
import { SqliteFieldSourceRecordRepo } from "../../../repos/field/source-repo.js";
import {
  PREFIX_FIRST_RANGE_SQL,
  PREFIX_NEXT_RANGE_SQL,
  readContainerInventoryManifest
} from "../../../repos/field/container-inventory-read.js";
import { fieldSha256, hashedRecord, openFieldDatabase } from "./field-contract-fixture.js";

const databases: StorageDatabase[] = [];
afterEach(() => {
  databases.forEach((database) => database.close());
  databases.length = 0;
});

function pinForRecord(record: ReturnType<SqliteFieldSourceRecordRepo["insert"]>): ScopeInventoryPin {
  return {
    workspace_id: record.workspace_id,
    root_id: record.record_id,
    source_version: record.source_version,
    content_digest: record.content_digest,
    byte_length: Buffer.byteLength(record.source_body ?? "", "utf8")
  };
}

describe("container inventory manifest verification", () => {
  it("fails closed when a domain has no matching server inventory even if the caller proposes an existing root", () => {
    const database = openFieldDatabase();
    databases.push(database);
    const records = new SqliteFieldSourceRecordRepo(database, fieldSha256);
    const foreign = records.insert(hashedRecord("workspace-1", "unrelated body", "foreign:source:1"));

    const manifest = readContainerInventoryManifest(database, records, {
      workspaceId: "workspace-1",
      domainId: "unknown-domain",
      authorizedScopes: ["project"],
      proposedPins: [pinForRecord(foreign)]
    });

    expect(manifest).toMatchObject({
      status: "open",
      pins: [],
      reason: "container_not_found"
    });
  });

  it("rejects duplicate proposed pins covering only a strict subset of actual container roots", () => {
    const database = openFieldDatabase();
    databases.push(database);
    const records = new SqliteFieldSourceRecordRepo(database, fieldSha256);
    const rootA = records.insert({ ...hashedRecord("workspace-1", "turn zero", "host-session:conv-dup:0"), scope_class: "project" });
    const rootB = records.insert({ ...hashedRecord("workspace-1", "turn one", "host-session:conv-dup:1"), scope_class: "project" });
    const insertRound = database.connection.prepare(
      `INSERT INTO host_session_rounds (workspace_id, container_key, round_index, root_id, state) VALUES (?, 'conv-dup', ?, ?, 'done')`
    );
    insertRound.run("workspace-1", 0, rootA.record_id);
    insertRound.run("workspace-1", 1, rootB.record_id);

    const pinA = pinForRecord(rootA);
    const pinB = pinForRecord(rootB);
    const duplicateProposal = readContainerInventoryManifest(database, records, {
      workspaceId: "workspace-1",
      domainId: "conv-dup",
      authorizedScopes: ["project"],
      proposedPins: [pinA, pinA]
    });
    expect(duplicateProposal).toMatchObject({
      status: "open",
      pins: [],
      reason: "caller_pin_mismatch"
    });

    const exactProposal = readContainerInventoryManifest(database, records, {
      workspaceId: "workspace-1",
      domainId: "conv-dup",
      authorizedScopes: ["project"],
      proposedPins: [pinA, pinB]
    });
    expect(exactProposal.status).toBe("verified_complete");
    expect(exactProposal.pins).toHaveLength(2);

    const emptyProposal = readContainerInventoryManifest(database, records, {
      workspaceId: "workspace-1",
      domainId: "conv-dup",
      authorizedScopes: ["project"],
      proposedPins: []
    });
    expect(emptyProposal).toMatchObject({
      status: "open",
      pins: [],
      reason: "caller_pin_mismatch"
    });

    const workCapped = readContainerInventoryManifest(database, records, {
      workspaceId: "workspace-1",
      domainId: "conv-dup",
      authorizedScopes: ["project"],
      workLimit: 1
    });
    expect(workCapped).toMatchObject({
      status: "open",
      pins: [],
      rowsRead: 1,
      reason: "resource_limited"
    });
  });

  it("verifies prefix-matched container pins via bounded metadata without materializing source_body and enforces nativeByteLimit", () => {
    const database = openFieldDatabase();
    databases.push(database);
    const records = new SqliteFieldSourceRecordRepo(database, fieldSha256);
    const largeBody = "x".repeat(100_000);
    const rec = records.insert({
      ...hashedRecord("workspace-1", largeBody, "doc-pref:part-1"),
      scope_class: "project"
    });

    const verified = readContainerInventoryManifest(database, records, {
      workspaceId: "workspace-1",
      domainId: "doc-pref",
      authorizedScopes: ["project"],
      nativeByteLimit: 4_096
    });
    expect(verified.status).toBe("verified_complete");
    expect(verified.pins).toEqual([pinForRecord(rec)]);
    expect(verified.bytesRead).toBeGreaterThan(0);
    expect(verified.bytesRead).toBeLessThan(2_048);

    const byteCapped = readContainerInventoryManifest(database, records, {
      workspaceId: "workspace-1",
      domainId: "doc-pref",
      authorizedScopes: ["project"],
      nativeByteLimit: 40
    });
    expect(byteCapped).toMatchObject({
      status: "open",
      pins: [],
      reason: "resource_limited"
    });
    expect(byteCapped.bytesRead).toBeLessThanOrEqual(40);

    // Partial/erased prefix member keeps container open instead of certifying only surviving pins
    const rec2 = records.insert({
      ...hashedRecord("workspace-1", "second part", "doc-pref:part-2"),
      scope_class: "project"
    });
    database.connection.prepare(
      "UPDATE source_records SET source_body = NULL WHERE workspace_id = ? AND record_id = ?"
    ).run("workspace-1", rec2.record_id);
    const partialAfterErase = readContainerInventoryManifest(database, records, {
      workspaceId: "workspace-1",
      domainId: "doc-pref",
      authorizedScopes: ["project"],
      proposedPins: [pinForRecord(rec)]
    });
    expect(partialAfterErase).toMatchObject({
      status: "open",
      pins: [],
      reason: "missing_or_erased_container_member"
    });

    // Multi-row host_session_rounds enforces remaining nativeByteLimit BEFORE transferring subsequent row columns
    const rA = records.insert({ ...hashedRecord("workspace-1", "a", `host-session:tight:${"a".repeat(45)}`), scope_class: "project" });
    const rB = records.insert({ ...hashedRecord("workspace-1", "b", `host-session:tight:${"b".repeat(45)}`), scope_class: "project" });
    const insTight = database.connection.prepare(
      `INSERT INTO host_session_rounds (workspace_id, container_key, round_index, root_id, state) VALUES ('workspace-1', 'tight-rounds', ?, ?, 'done')`
    );
    insTight.run(0, rA.record_id);
    insTight.run(1, rB.record_id);
    const preSeekRefused = readContainerInventoryManifest(database, records, {
      workspaceId: "workspace-1",
      domainId: "tight-rounds",
      authorizedScopes: ["project"],
      nativeByteLimit: 120
    });
    expect(preSeekRefused).toMatchObject({
      status: "open",
      pins: [],
      rowsRead: 1,
      bytesRead: 99,
      reason: "resource_limited"
    });

    const secondRowGuarded = readContainerInventoryManifest(database, records, {
      workspaceId: "workspace-1",
      domainId: "tight-rounds",
      authorizedScopes: ["project"],
      nativeByteLimit: 140
    });
    expect(secondRowGuarded).toMatchObject({
      status: "open",
      pins: [],
      rowsRead: 2,
      bytesRead: 123,
      reason: "resource_limited"
    });

    // Prefix range cursor skips unrelated workspace records via idx_source_records_current in O(log N)
    for (let i = 0; i < 40; i += 1) {
      records.insert({ ...hashedRecord("workspace-1", "noise", `aaa-noise:${i}`), scope_class: "project" });
      records.insert({ ...hashedRecord("workspace-1", "noise", `zzz-noise:${i}`), scope_class: "project" });
    }
    const targetRec = records.insert({ ...hashedRecord("workspace-1", "needle", "mmm-target:0"), scope_class: "project" });
    const boundedRange = readContainerInventoryManifest(database, records, {
      workspaceId: "workspace-1",
      domainId: "mmm-target",
      authorizedScopes: ["project"],
      workLimit: 5
    });
    expect(boundedRange.status).toBe("verified_complete");
    expect(boundedRange.pins).toEqual([pinForRecord(targetRec)]);
    expect(boundedRange.rowsRead).toBe(2);

    // Prefix range cursor query plans use covering index order directly without TEMP B-TREE sorting
    for (const sql of [PREFIX_FIRST_RANGE_SQL, PREFIX_NEXT_RANGE_SQL]) {
      const plan = database.connection.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(1024, "workspace-1", "mmm-target:", "mmm-target;") as { detail: string }[];
      expect(plan.some((p) => p.detail.includes("TEMP B-TREE"))).toBe(false);
      expect(plan.some((p) => p.detail.includes("idx_source_records_current"))).toBe(true);
    }

    // Invalid or mismatched retained_content_bytes (float or stale integer) fails open on both sources and roots paths
    const badLenRec = records.insert({ ...hashedRecord("workspace-1", "seven77", "bad-len:0"), scope_class: "project" });
    database.connection.prepare("INSERT INTO host_session_rounds (workspace_id, container_key, round_index, root_id, state) VALUES ('workspace-1', 'bad-len-rounds', 0, ?, 'done')").run(badLenRec.record_id);
    for (const badVal of [1.5, 3]) {
      database.connection.prepare("UPDATE source_records SET retained_content_bytes = ? WHERE workspace_id = 'workspace-1' AND record_id = ?").run(badVal, badLenRec.record_id);
      expect(readContainerInventoryManifest(database, records, {
        workspaceId: "workspace-1",
        domainId: "bad-len",
        authorizedScopes: ["project"]
      }).status).toBe("open");
      expect(readContainerInventoryManifest(database, records, {
        workspaceId: "workspace-1",
        domainId: "bad-len-rounds",
        authorizedScopes: ["project"]
      }).status).toBe("open");
    }

    // Unpaired trailing host_session_messages row (round_index IS NULL) keeps host-session container open with pendingRoundCount: 1
    const closedRoundRoot = records.insert({ ...hashedRecord("workspace-1", "closed turn", "host-session:tail-conv:r0"), scope_class: "project" });
    database.connection.prepare(
      "INSERT INTO host_session_rounds (workspace_id, container_key, round_index, root_id, state) VALUES ('workspace-1', 'tail-conv', 0, ?, 'done')"
    ).run(closedRoundRoot.record_id);
    database.connection.prepare(
      `INSERT INTO host_session_messages (workspace_id, container_key, message_id, position, container_scope, container_id, role, completeness, fidelity, host_reported_at, content_digest, run_id, producer, admitted_at, pending_body, round_index, round_root_id)
       VALUES ('workspace-1', 'tail-conv', 'msg-tail', 1, 'session', 'tail-conv', 'user', 'complete', 'original_bytes', NULL, 'd', 'run-1', 'test', '2026-01-01T00:00:00.000Z', 'trailing user question', NULL, NULL)`
    ).run();
    const withUnboundTail = readContainerInventoryManifest(database, records, {
      workspaceId: "workspace-1",
      domainId: "tail-conv",
      authorizedScopes: ["project"]
    });
    expect(withUnboundTail).toMatchObject({
      status: "open",
      pins: [],
      pendingRoundCount: 1,
      reason: "pending_container_rounds"
    });
    const withCanonicalHostPrefix = readContainerInventoryManifest(database, records, {
      workspaceId: "workspace-1",
      domainId: "host-session:tail-conv",
      authorizedScopes: ["project"]
    });
    expect(withCanonicalHostPrefix).toMatchObject({
      status: "open",
      pins: [],
      pendingRoundCount: 1,
      reason: "pending_container_rounds"
    });

    // Erase barrier on a still-retained source_record also keeps container open
    const barrierRec = records.insert({ ...hashedRecord("workspace-1", "barrier body", "barrier-doc:0"), scope_class: "project" });
    database.connection.prepare(
      `INSERT INTO projection_erase_barriers
       (barrier_id, receipt_identity, workspace_id, generation_id, subject_kind, subject_id, erased_at)
       VALUES ('b-1', 'r-1', 'workspace-1', NULL, 'source_record', ?, '2026-01-01T00:00:00.000Z')`
    ).run(barrierRec.record_id);
    expect(readContainerInventoryManifest(database, records, {
      workspaceId: "workspace-1",
      domainId: "barrier-doc",
      authorizedScopes: ["project"]
    })).toMatchObject({
      status: "open",
      pins: [],
      reason: "missing_or_erased_container_member"
    });

    // Privacy quarantine on a still-retained source_record also keeps container open on both sources and roots paths
    const quarantineRec = records.insert({ ...hashedRecord("workspace-1", "quarantined body", "quarantine-doc:0"), scope_class: "project" });
    database.connection.prepare(
      "INSERT INTO host_session_rounds (workspace_id, container_key, round_index, root_id, state) VALUES ('workspace-1', 'quarantine-rounds', 0, ?, 'done')"
    ).run(quarantineRec.record_id);
    database.connection.prepare(
      "INSERT INTO privacy_dependency_quarantine (workspace_id, object_kind, object_id) VALUES ('workspace-1', 'source_record', ?)"
    ).run(quarantineRec.record_id);
    expect(readContainerInventoryManifest(database, records, {
      workspaceId: "workspace-1",
      domainId: "quarantine-doc",
      authorizedScopes: ["project"]
    })).toMatchObject({
      status: "open",
      pins: [],
      reason: "missing_or_erased_container_member"
    });
    expect(readContainerInventoryManifest(database, records, {
      workspaceId: "workspace-1",
      domainId: "quarantine-rounds",
      authorizedScopes: ["project"]
    })).toMatchObject({
      status: "open",
      pins: [],
      reason: "missing_or_erased_container_member"
    });
  });
});
