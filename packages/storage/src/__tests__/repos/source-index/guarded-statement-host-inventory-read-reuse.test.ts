import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { canonicalJson, describeHostStructure, hashSourceRecordId, type HostOccurrenceInventory } from "@do-soul/alaya-protocol";
import { SqliteFieldEraseBarrierRepo } from "../../../repos/field/erase-repo.js";
import type { HostInventoryReadInput } from "../../../repos/field/host-inventory-read.js";
import {
  CURRENT_SOURCE_RECORD_ORDER,
  readSourceProjectionDependencies
} from "../../../repos/field/source-representation-read.js";
import { SqliteFieldSourceRecordRepo } from "../../../repos/field/source-repo.js";
import { enumerateSourceIndexTargets } from "../../../repos/source-index/capture-targets.js";
import { guardSourceIndexTarget, sourceTargetFromRead } from "../../../repos/source-index/native-source.js";
import { SqliteSourceIndexRepository } from "../../../repos/source-index/source-index-repo.js";
import { readStatementIndexChunk, readStatementIndexTarget } from "../../../repos/source-index/statement-artifact.js";
import { readStatementDependencies } from "../../../repos/source-index/statement-dependencies.js";
import type { StorageDatabase } from "../../../sqlite/db.js";
import {
  eraseSource, fieldSha256, publishSource, WORKSPACE, type Fixture
} from "./source-index-fixture.js";
import { hashedOriginalRecord, seedWorkspaces } from "../field/field-contract-fixture.js";
import { QUERY_BUDGET, fixture } from "./source-index-query-fixture.js";
import { contextOf, publishMessages, publishStatement } from "./source-template-fixture.js";

const environments: Fixture[] = [], directories: string[] = [];
const READ_BUDGET = { work: 1 << 10, native_bytes: 1 << 20 };
const HOST_ALLOWANCE = {
  workLimit: 8_000_000, nativeByteLimit: 16 * 1024 * 1024, memoryLimit: 16 * 1024 * 1024
} as const;

afterEach(() => {
  vi.restoreAllMocks();
  for (const environment of environments.splice(0)) environment.database.close({ optimize: false });
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function setup(filename?: string) {
  const environment = fixture(filename);
  environments.push(environment);
  return environment;
}

function hostInput(input: ReturnType<typeof publishMessages>, changes: Partial<HostInventoryReadInput> = {}): HostInventoryReadInput {
  return {
    workspaceId: input.record.workspace_id, recordId: input.record.record_id,
    sourceVersion: input.record.source_version, contentDigest: input.record.content_digest,
    authorizedScopes: null, ...HOST_ALLOWANCE, ...changes
  };
}

function trackPrepare(database: StorageDatabase) {
  const counts = new Map<string, number>();
  const connection = database.connection;
  const original = connection.prepare.bind(connection);
  connection.prepare = ((sql: string) => {
    counts.set(sql, (counts.get(sql) ?? 0) + 1);
    return original(sql);
  }) as typeof connection.prepare;
  return { total: () => [...counts.values()].reduce((sum, n) => sum + n, 0) };
}

function trackGet(database: StorageDatabase) {
  const statement = database.connection.prepare("SELECT 1");
  return vi.spyOn(Object.getPrototypeOf(statement) as typeof statement, "get");
}

function reopen(environment: Fixture): Fixture {
  environment.database.reopenIfClosed();
  return {
    database: environment.database,
    records: new SqliteFieldSourceRecordRepo(environment.database, fieldSha256),
    index: new SqliteSourceIndexRepository(environment.database, fieldSha256),
    erase: new SqliteFieldEraseBarrierRepo(environment.database, fieldSha256)
  };
}

describe("guarded statement and host-inventory compiled reads", () => {
  it("reuses compiled SELECTs while still executing and charging each reader", () => {
    const environment = setup(), input = publishMessages(environment);
    const statement = publishStatement(environment, input, "artifact-reuse");
    const id = statement.source.auxiliary!.artifact_id, database = environment.database;
    const target = () => readStatementIndexTarget(database, WORKSPACE, id, READ_BUDGET);
    const dependencies = () => readStatementDependencies(database, WORKSPACE, id, READ_BUDGET);
    const chunk = () => readStatementIndexChunk(database, statement.source, statement.source.body_bytes, 0);
    const host = () => environment.records.readHostInventory(hostInput(input));
    const get = trackGet(database), prepares = trackPrepare(database);
    const first = { target: target(), dependencies: dependencies(), chunk: chunk(), host: host() };
    expect(first.target).toMatchObject({ status: "ready", source: statement.source });
    expect(first.dependencies.status).toBe("ready");
    expect(first.chunk.row?.content).toContain("café");
    expect(first.host).toMatchObject({ status: "captured", inventory: input.inventory });
    expect(first.target.resources.work).toBeGreaterThan(0);
    expect(first.dependencies.resources.native_bytes).toBeGreaterThan(0);
    expect(first.host.work).toBeGreaterThan(0);
    const compiled = prepares.total(), executed = get.mock.calls.length;
    expect(compiled).toBeGreaterThan(0);
    expect(executed).toBeGreaterThan(0);
    const second = { target: target(), dependencies: dependencies(), chunk: chunk(), host: host() };
    expect(second).toEqual(first);
    expect(prepares.total()).toBe(compiled);
    expect(get.mock.calls.length).toBeGreaterThan(executed);
    const keyBytes = Buffer.from(`${input.messages[0]!.text}\nreported event`);
    const mid = keyBytes.findIndex(byte => (byte & 0xc0) === 0x80);
    expect(mid).toBeGreaterThan(0);
    const split = readStatementIndexChunk(database, statement.source, 8, mid);
    expect(split.row).toBeNull();
    expect(split.resources).toEqual({ work: 1, native_bytes: keyBytes.length });
    expect(prepares.total()).toBe(compiled);
  });

  it("keeps erase, replacement, context, workspace and listing refusals fresh after a warmed cache", () => {
    const environment = setup();
    const owned = publishMessages(environment);
    const ownedStatement = publishStatement(environment, owned, "owned");
    const context = publishMessages(environment, [{ role: "user", text: "Prior context." }], "context");
    const dependent = publishMessages(environment, [{ role: "user", text: "Dependent statement." }], "dependent");
    const dependentStatement = publishStatement(environment, dependent, "dependent", 0, {}, [contextOf(context.record)]);
    const ownedId = ownedStatement.source.auxiliary!.artifact_id;
    const dependentId = dependentStatement.source.auxiliary!.artifact_id;
    const get = trackGet(environment.database), prepares = trackPrepare(environment.database);
    expect(readStatementIndexTarget(environment.database, WORKSPACE, ownedId, READ_BUDGET).status).toBe("ready");
    expect(readStatementIndexTarget(environment.database, WORKSPACE, dependentId, READ_BUDGET).status).toBe("ready");
    expect(environment.records.readHostInventory(hostInput(owned)).status).toBe("captured");
    expect(guardSourceIndexTarget(environment.database, environment.records, ownedStatement.source).status).toBe("ready");
    expect(environment.index.readMemberListing(owned.source, null, QUERY_BUDGET).status).toBe("ready");
    const compiled = prepares.total();
    expect(readStatementIndexTarget(environment.database, "workspace-2", ownedId, READ_BUDGET).status).toBe("absent");
    expect(environment.records.readHostInventory(hostInput(owned, { workspaceId: "workspace-2" })).status).toBe("unavailable");
    expect(prepares.total()).toBe(compiled);
    publishSource(environment, "Changed prior context.", context.record.source_id,
      { source_version: "v2", recorded_at: "2026-08-17T00:00:00.000Z" });
    expect(readStatementDependencies(environment.database, WORKSPACE, dependentId, READ_BUDGET).status).toBe("stale");
    expect(readStatementIndexTarget(environment.database, WORKSPACE, dependentId, READ_BUDGET).status).toBe("stale");
    expect(guardSourceIndexTarget(environment.database, environment.records, dependentStatement.source))
      .toMatchObject({ status: "stale", reason: "statement_changed" });
    publishSource(environment, "A newer source.", owned.record.source_id,
      { source_version: "v2", recorded_at: "2026-08-17T00:00:00.000Z" });
    expect(readStatementIndexTarget(environment.database, WORKSPACE, ownedId, READ_BUDGET).status).toBe("stale");
    expect(environment.records.readHostInventory(hostInput(owned)).status).toBe("unavailable");
    expect(environment.index.readMemberListing(owned.source, null, QUERY_BUDGET).status).toBe("unknown");
    eraseSource(environment, owned.record.record_id);
    expect(readStatementDependencies(environment.database, WORKSPACE, ownedId, READ_BUDGET).status).toBe("stale");
    expect(guardSourceIndexTarget(environment.database, environment.records, ownedStatement.source).status).toBe("stale");
    expect(get.mock.calls.length).toBeGreaterThan(0);
  });

  it("recompiles after close/reopen and still observes a replaced source", () => {
    const directory = mkdtempSync(join(tmpdir(), "guarded-read-reuse-"));
    directories.push(directory);
    const opened = setup(join(directory, "source.sqlite"));
    const input = publishMessages(opened);
    const statement = publishStatement(opened, input, "artifact-reopen");
    const id = statement.source.auxiliary!.artifact_id;
    const first = readStatementIndexTarget(opened.database, WORKSPACE, id, READ_BUDGET);
    const firstHost = opened.records.readHostInventory(hostInput(input));
    expect(first.status).toBe("ready");
    expect(firstHost.status).toBe("captured");
    opened.database.close({ optimize: false });
    const environment = reopen(opened);
    const prepares = trackPrepare(environment.database);
    const recovered = readStatementIndexTarget(environment.database, WORKSPACE, id, READ_BUDGET);
    const recoveredHost = environment.records.readHostInventory(hostInput(input));
    expect(recovered).toEqual(first);
    expect(recoveredHost).toEqual(firstHost);
    const compiled = prepares.total();
    expect(compiled).toBeGreaterThan(0);
    expect(readStatementIndexTarget(environment.database, WORKSPACE, id, READ_BUDGET)).toEqual(first);
    expect(environment.records.readHostInventory(hostInput(input))).toEqual(firstHost);
    expect(prepares.total()).toBe(compiled);
    publishSource(environment, "A newer source.", input.record.source_id,
      { source_version: "v2", recorded_at: "2026-08-17T00:00:00.000Z" });
    expect(readStatementIndexTarget(environment.database, WORKSPACE, id, READ_BUDGET).status).toBe("stale");
    expect(environment.records.readHostInventory(hostInput(input)).status).toBe("unavailable");
  });

  it("keeps budget-limited, malformed and absent statement reads distinct after warming", () => {
    const environment = setup(), input = publishMessages(environment);
    const statement = publishStatement(environment, input, "artifact-status");
    const id = statement.source.auxiliary!.artifact_id;
    const read = (budget: { work: number; native_bytes: number }) =>
      readStatementIndexTarget(environment.database, WORKSPACE, id, budget);
    const prepares = trackPrepare(environment.database);
    expect(read(READ_BUDGET)).toMatchObject({ status: "ready", source: statement.source });
    const compiled = prepares.total();
    expect(read({ work: 0, native_bytes: READ_BUDGET.native_bytes }))
      .toEqual({ status: "resource_limited", resources: { work: 0, native_bytes: 0 } });
    expect(read({ work: 1, native_bytes: 100 }).status).toBe("resource_limited");
    expect(readStatementDependencies(environment.database, WORKSPACE, id, { work: 0, native_bytes: 16 }))
      .toEqual({ status: "resource_limited", resources: { work: 0, native_bytes: 0 } });
    expect(readStatementDependencies(environment.database, WORKSPACE, id, { work: 4, native_bytes: 16 }))
      .toEqual({ status: "resource_limited", resources: { work: 1, native_bytes: 8 } });
    expect(readStatementIndexTarget(environment.database, WORKSPACE, "missing-artifact", READ_BUDGET))
      .toMatchObject({ status: "absent", resources: { work: 1 } });
    expect(prepares.total()).toBe(compiled);
    environment.database.connection.exec("DROP TRIGGER source_statement_key_immutable");
    environment.database.connection.prepare("UPDATE source_statement_artifacts SET target_json='{' WHERE artifact_id=?").run(id);
    expect(read(READ_BUDGET).status).toBe("partial");
  });

  it("keeps host inventory budget, missing payload and unauthorized reads distinct after warming", () => {
    const environment = setup(), input = publishMessages(environment);
    const host = (changes: Partial<HostInventoryReadInput> = {}) =>
      environment.records.readHostInventory(hostInput(input, changes));
    const prepares = trackPrepare(environment.database);
    expect(host()).toMatchObject({ status: "captured", inventory: input.inventory });
    const compiled = prepares.total(), captured = host();
    expect(host()).toEqual(captured);
    expect(prepares.total()).toBe(compiled);
    expect(host({ nativeByteLimit: 100, workLimit: 100, memoryLimit: 100 }))
      .toEqual({ status: "resource_limited", nativeBytes: 0, work: 0, memory: 0, rowsRead: 0 });
    expect(host({ authorizedScopes: [] }).status).toBe("unavailable");
    expect(prepares.total()).toBe(compiled);
    environment.database.connection.prepare("DELETE FROM source_host_inventories WHERE workspace_id=? AND record_id=?")
      .run(WORKSPACE, input.record.record_id);
    expect(host().status).toBe("unavailable");
  });

  it("allows bounded tight-memory host inventory reads below 23,976 B, bounds quote-only refusals, preserves invalid > METADATA_MAX, and reuses one statement across memory limits", () => {
    const environment = setup(), input = publishMessages(environment);
    const host = (changes: Partial<HostInventoryReadInput> = {}) =>
      environment.records.readHostInventory(hostInput(input, changes));
    const prepares = trackPrepare(environment.database);
    const baseline = host();
    expect(baseline).toMatchObject({ status: "captured", inventory: input.inventory });
    const compiled = prepares.total();

    // Tight allowance below legacy 3 * HEADER_RESERVATION (23,976 B) succeeds when header + inventory fit.
    for (const tight of [
      { nativeByteLimit: 12_000, memoryLimit: 12_000, workLimit: 100_000 },
      { nativeByteLimit: 8_855, memoryLimit: 8_855, workLimit: 100_000 },
      { nativeByteLimit: 16_000, memoryLimit: 16_000, workLimit: 100_000 }
    ]) {
      expect(host(tight)).toEqual(baseline);
    }

    // Allowance covering fixed quote (>= 384 B memory) but NOT actual metadata_bytes returns resource_limited
    // with bounded quote costs (> 0 work/native/memory, strictly within limits) and zero leaked inventory.
    const quoteLimits = { nativeByteLimit: 200, memoryLimit: 600, workLimit: 500 };
    const quoteLimited = host(quoteLimits);
    expect(quoteLimited.status).toBe("resource_limited");
    expect(quoteLimited.inventory).toBeUndefined();
    expect(quoteLimited.rowsRead).toBe(1);
    expect(quoteLimited.nativeBytes).toBeGreaterThan(0);
    expect(quoteLimited.memory).toBe(3 * quoteLimited.nativeBytes);
    expect(quoteLimited.work).toBe(10 + 2 * quoteLimited.nativeBytes);
    expect(quoteLimited.nativeBytes).toBeLessThanOrEqual(quoteLimits.nativeByteLimit);
    expect(quoteLimited.memory).toBeLessThanOrEqual(quoteLimits.memoryLimit);
    expect(quoteLimited.work).toBeLessThanOrEqual(quoteLimits.workLimit);

    // Tiny allowance below fixed quote keeps 0-cost early refusal.
    expect(host({ nativeByteLimit: 100, workLimit: 100, memoryLimit: 100 }))
      .toEqual({ status: "resource_limited", nativeBytes: 0, work: 0, memory: 0, rowsRead: 0 });
    expect(prepares.total()).toBe(compiled);

    // Oversized metadata (> METADATA_MAX) stays invalid even under tight allowances and still charges the returned row quote.
    environment.database.connection.prepare(
      "UPDATE source_records SET attribution_context_json = ? WHERE workspace_id = ? AND record_id = ?"
    ).run(JSON.stringify({ pad: "x".repeat(8000) }), WORKSPACE, input.record.record_id);
    const compiledAfterTestUpdate = prepares.total();
    for (const limits of [
      { nativeByteLimit: 12_000, memoryLimit: 12_000, workLimit: 100_000 },
      { nativeByteLimit: 128, memoryLimit: 384, workLimit: 266 }
    ]) {
      const oversized = host(limits);
      expect(oversized.status).toBe("invalid");
      expect(oversized.inventory).toBeUndefined();
      expect(oversized.rowsRead).toBe(1);
      expect(oversized.nativeBytes).toBe(24);
      expect(oversized.memory).toBe(72);
      expect(oversized.work).toBe(58);
      expect(oversized.nativeBytes).toBeLessThanOrEqual(limits.nativeByteLimit);
      expect(oversized.memory).toBeLessThanOrEqual(limits.memoryLimit);
      expect(oversized.work).toBeLessThanOrEqual(limits.workLimit);
    }
    expect(prepares.total()).toBe(compiledAfterTestUpdate);
    // Reading an older record when a newer current row has a malformed 71-byte non-UTF-8 TEXT record_id
    // must return unavailable without expanding or exceeding exact tight header limits.
    const olderEnv = setup();
    try {
      const olderInput = publishMessages(olderEnv);
      const olderBaseline = olderEnv.records.readHostInventory(hostInput(olderInput));
      const invBytes = (olderEnv.database.connection.prepare(
        "SELECT octet_length(canonical_inventory) AS n FROM source_host_inventories WHERE workspace_id = ? AND record_id = ?"
      ).get(WORKSPACE, olderInput.record.record_id) as { n: number }).n;
      const olderMetadataBytes = olderBaseline.nativeBytes - 24 - 8 - invBytes;
      olderEnv.database.connection.prepare(
        `INSERT INTO source_records (record_id, workspace_id, source_id, source_version, content_digest, recorded_at, operator_id, speaker, scope_class)
         SELECT CAST(? AS TEXT), workspace_id, source_id, 'v-newer', content_digest, '2099-01-01T00:00:00.000Z', operator_id, speaker, scope_class
         FROM source_records WHERE workspace_id = ? AND record_id = ?`
      ).run(Buffer.alloc(71, 0xff), WORKSPACE, olderInput.record.record_id);
      const storedMalformed = olderEnv.database.connection.prepare(
        "SELECT typeof(record_id) AS kind, octet_length(record_id) AS bytes FROM source_records WHERE workspace_id = ? AND source_version = 'v-newer'"
      ).get(WORKSPACE) as { kind: string; bytes: number };
      expect(storedMalformed).toEqual({ kind: "text", bytes: 71 });
      const exactHeaderAllowance = olderMetadataBytes + 128;
      const tightLimits = {
        nativeByteLimit: exactHeaderAllowance,
        memoryLimit: 3 * exactHeaderAllowance,
        workLimit: 10 + 2 * exactHeaderAllowance
      };
      const staleWithMalformedCurrent = olderEnv.records.readHostInventory(hostInput(olderInput, tightLimits));
      expect(staleWithMalformedCurrent.status).toBe("unavailable");
      expect(staleWithMalformedCurrent.rowsRead).toBe(1);
      expect(staleWithMalformedCurrent.nativeBytes).toBeLessThanOrEqual(tightLimits.nativeByteLimit);
      expect(staleWithMalformedCurrent.memory).toBeLessThanOrEqual(tightLimits.memoryLimit);
      expect(staleWithMalformedCurrent.work).toBeLessThanOrEqual(tightLimits.workLimit);
    } finally {
      olderEnv.database.close({ optimize: false });
    }

    // Selected row with malformed 512-byte non-UTF-8 TEXT operator_id crosses SQLite as bounded BLOB,
    // rejects strict UTF-8 decoding as invalid without 3x expansion, and stays strictly within tight limits.
    const malformedMetaEnv = setup();
    const malformedMetaInput = publishMessages(malformedMetaEnv);
    malformedMetaEnv.database.connection.prepare(
      "UPDATE source_records SET operator_id = CAST(? AS TEXT) WHERE workspace_id = ? AND record_id = ?"
    ).run(Buffer.alloc(512, 0xff), WORKSPACE, malformedMetaInput.record.record_id);
    const storedMalformedOp = malformedMetaEnv.database.connection.prepare(
      "SELECT typeof(operator_id) AS kind, octet_length(operator_id) AS bytes FROM source_records WHERE workspace_id = ? AND record_id = ?"
    ).get(WORKSPACE, malformedMetaInput.record.record_id) as { kind: string; bytes: number };
    expect(storedMalformedOp).toEqual({ kind: "text", bytes: 512 });
    const malformedMetaLimits = { nativeByteLimit: 1100, memoryLimit: 3300, workLimit: 2300 };
    // Unrelated malformed operator_id must NOT turn wrong-version or unauthorized-scope refusals into invalid.
    expect(malformedMetaEnv.records.readHostInventory(
      hostInput(malformedMetaInput, { ...malformedMetaLimits, sourceVersion: "wrong-version" })
    ).status).toBe("unavailable");
    expect(malformedMetaEnv.records.readHostInventory(
      hostInput(malformedMetaInput, { ...malformedMetaLimits, authorizedScopes: [] })
    ).status).toBe("unavailable");
    const malformedMetaResult = malformedMetaEnv.records.readHostInventory(hostInput(malformedMetaInput, malformedMetaLimits));
    expect(malformedMetaResult.status).toBe("invalid");
    expect(malformedMetaResult.rowsRead).toBe(1);
    expect(malformedMetaResult.nativeBytes).toBeGreaterThan(512);
    expect(malformedMetaResult.nativeBytes).toBeLessThanOrEqual(malformedMetaLimits.nativeByteLimit);
    expect(malformedMetaResult.memory).toBeLessThanOrEqual(malformedMetaLimits.memoryLimit);
    expect(malformedMetaResult.work).toBeLessThanOrEqual(malformedMetaLimits.workLimit);

    // Storing source_version as SQLite BLOB (instead of TEXT) must NOT yield captured for a string version.
    const blobVerEnv = setup();
    const blobVerInput = publishMessages(blobVerEnv);
    blobVerEnv.database.connection.prepare(
      "UPDATE source_records SET source_version = CAST(source_version AS BLOB) WHERE workspace_id = ? AND record_id = ?"
    ).run(WORKSPACE, blobVerInput.record.record_id);
    const storedBlobVer = blobVerEnv.database.connection.prepare(
      "SELECT typeof(source_version) AS kind FROM source_records WHERE workspace_id = ? AND record_id = ?"
    ).get(WORKSPACE, blobVerInput.record.record_id) as { kind: string };
    expect(storedBlobVer).toEqual({ kind: "blob" });
    expect(blobVerEnv.records.readHostInventory(hostInput(blobVerInput)).status).toBe("unavailable");

    // Storing canonical_inventory as SQLite BLOB (instead of TEXT) must return invalid, not captured.
    const blobInvEnv = setup();
    const blobInvInput = publishMessages(blobInvEnv);
    blobInvEnv.database.connection.prepare(
      "UPDATE source_host_inventories SET canonical_inventory = CAST(canonical_inventory AS BLOB) WHERE workspace_id = ? AND record_id = ?"
    ).run(WORKSPACE, blobInvInput.record.record_id);
    expect(blobInvEnv.records.readHostInventory(hostInput(blobInvInput)).status).toBe("invalid");

    // Canonical projection dependency with control-character-escaped 192-byte workspace_id stays strictly
    // within the 1,024 B reservation without JSON-escape inflation and refuses cleanly 1 byte below it.
    const projEnv = setup();
    const ctrlWorkspace = "\u0001".repeat(192);
    seedWorkspaces(projEnv.database, [ctrlWorkspace]);
    const origin = publishSource(projEnv, "Origin body text", "origin-source", { workspace_id: ctrlWorkspace });
    const projRecord = publishSource(projEnv, "Origin body text", "proj-source", {
      workspace_id: ctrlWorkspace,
      recorded_at: "2026-08-17T00:00:01.000Z",
      source_representation: { kind: "canonical_projection", source_record_ids: [origin.record_id] }
    });
    const projFull = projEnv.records.readHostInventory({
      workspaceId: ctrlWorkspace,
      recordId: projRecord.record_id,
      sourceVersion: projRecord.source_version,
      contentDigest: projRecord.content_digest,
      authorizedScopes: null,
      nativeByteLimit: 100_000,
      workLimit: 100_000,
      memoryLimit: 100_000
    });
    expect(projFull.status).toBe("unknown");
    const headerMem = 3 * ((projFull.memory - projFull.nativeBytes) / 2);
    const depBytes = projFull.memory - headerMem;
    expect(depBytes).toBeGreaterThan(192);
    expect(depBytes).toBeLessThanOrEqual(1024);
    // 1 byte below the 1,024 B reservation refuses cleanly without overrunning memoryLimit.
    const belowDepLimits = {
      workspaceId: ctrlWorkspace,
      recordId: projRecord.record_id,
      sourceVersion: projRecord.source_version,
      contentDigest: projRecord.content_digest,
      authorizedScopes: null,
      nativeByteLimit: 100_000,
      workLimit: 100_000,
      memoryLimit: headerMem + 1023
    };
    const depLimited = projEnv.records.readHostInventory(belowDepLimits);
    expect(depLimited.status).toBe("resource_limited");
    expect(depLimited.memory).toBeLessThanOrEqual(belowDepLimits.memoryLimit);
    expect(depLimited.nativeBytes).toBeLessThanOrEqual(belowDepLimits.nativeByteLimit);
    expect(depLimited.work).toBeLessThanOrEqual(belowDepLimits.workLimit);
    // At the exact 1,024 B dependency reservation, the dependency is admitted and stays strictly within memoryLimit.
    const exactDepLimits = { ...belowDepLimits, memoryLimit: headerMem + 1024 };
    const depAdmitted = projEnv.records.readHostInventory(exactDepLimits);
    expect(depAdmitted.status).toBe("unknown");
    expect(depAdmitted.memory).toBeLessThanOrEqual(exactDepLimits.memoryLimit);
    expect(depAdmitted.nativeBytes).toBeLessThanOrEqual(exactDepLimits.nativeByteLimit);
    expect(depAdmitted.work).toBeLessThanOrEqual(exactDepLimits.workLimit);

    // Leading U+FEFF (BOM) in valid SQLite TEXT must be preserved verbatim (never stripped by TextDecoder).
    const bomEnv = setup();
    const bomWorkspace = "\uFEFFdifferent";
    seedWorkspaces(bomEnv.database, [bomWorkspace]);
    const bomBody = "user: BOM test\n";
    const bomInventory: HostOccurrenceInventory = {
      contract: "host-occurrence-v1",
      issuer: { namespace: "fixture", workspace_id: WORKSPACE, producer: "storage-test", basis: "pinned_dataset" },
      occurrences: [{
        occurrence_id: "bom-m0", utf8_span: [6, 14], role: "user", channel: null, author_ref: null,
        container_ref: { scope: "fixture", id: "bom-version-source" }, upstream_message_ref: null,
        upstream_position: 0, completeness: "complete", fidelity: "original_bytes"
      }]
    };
    const bomOriginal = { ...hashedOriginalRecord(WORKSPACE, bomBody, "bom-version-source"), source_version: "\uFEFFv1" };
    const bomCaptured = { ...bomOriginal, host_structure: describeHostStructure(bomOriginal, bomInventory, fieldSha256) };
    const bomRecord = bomEnv.records.insert({ ...bomCaptured, record_id: hashSourceRecordId(bomCaptured, fieldSha256) });
    bomEnv.records.putHostInventory(WORKSPACE, bomRecord.record_id, canonicalJson(bomInventory));
    expect(bomEnv.records.readHostInventory({
      workspaceId: WORKSPACE, recordId: bomRecord.record_id, sourceVersion: "\uFEFFv1",
      contentDigest: bomRecord.content_digest, authorizedScopes: null, ...HOST_ALLOWANCE
    })).toMatchObject({ status: "captured", inventory: bomInventory });
    expect(bomEnv.records.readHostInventory({
      workspaceId: WORKSPACE, recordId: bomRecord.record_id, sourceVersion: "v1",
      contentDigest: bomRecord.content_digest, authorizedScopes: null, ...HOST_ALLOWANCE
    }).status).toBe("unavailable");
    const bomOrigin = publishSource(bomEnv, "Origin BOM body", "bom-origin", { workspace_id: bomWorkspace });
    const bomProj = publishSource(bomEnv, "Origin BOM body", "bom-proj", {
      workspace_id: bomWorkspace,
      recorded_at: "2026-08-17T00:00:01.000Z",
      source_representation: { kind: "canonical_projection", source_record_ids: [bomOrigin.record_id] }
    });
    expect(bomEnv.records.readHostInventory({
      workspaceId: bomWorkspace,
      recordId: bomProj.record_id,
      sourceVersion: bomProj.source_version,
      contentDigest: bomProj.content_digest,
      authorizedScopes: null,
      ...HOST_ALLOWANCE
    }).status).toBe("unknown");

    // Changing only an origin's source_representation_json storage class from TEXT to BLOB must make
    // canonical-projection dependency eligibility unavailable and prevent bounded projection body reads.
    const blobDepEnv = setup();
    const blobDepOrigin = publishSource(blobDepEnv, "Origin dependency body", "blob-dep-origin");
    const blobDepProj = publishSource(blobDepEnv, "Origin dependency body", "blob-dep-proj", {
      recorded_at: "2026-08-17T00:00:01.000Z",
      source_representation: { kind: "canonical_projection", source_record_ids: [blobDepOrigin.record_id] }
    });
    expect(readSourceProjectionDependencies(blobDepEnv.database, blobDepProj, CURRENT_SOURCE_RECORD_ORDER)).toMatchObject({
      available: true, unavailable: false
    });
    expect(blobDepEnv.records.findCurrentBounded(WORKSPACE, blobDepProj.source_id, 64)?.record?.source_body).toBe("Origin dependency body");
    blobDepEnv.database.connection.prepare(
      "UPDATE source_records SET source_representation_json = CAST(source_representation_json AS BLOB) WHERE workspace_id = ? AND record_id = ?"
    ).run(WORKSPACE, blobDepOrigin.record_id);
    expect(blobDepEnv.database.connection.prepare(
      "SELECT typeof(source_representation_json) AS kind FROM source_records WHERE workspace_id = ? AND record_id = ?"
    ).get(WORKSPACE, blobDepOrigin.record_id)).toEqual({ kind: "blob" });
    expect(readSourceProjectionDependencies(blobDepEnv.database, blobDepProj, CURRENT_SOURCE_RECORD_ORDER)).toMatchObject({
      available: false, unavailable: true
    });
    expect(blobDepEnv.records.readHostInventory({
      workspaceId: WORKSPACE,
      recordId: blobDepProj.record_id,
      sourceVersion: blobDepProj.source_version,
      contentDigest: blobDepProj.content_digest,
      authorizedScopes: null,
      ...HOST_ALLOWANCE
    }).status).toBe("unavailable");
    expect(blobDepEnv.records.findCurrentBounded(WORKSPACE, blobDepProj.source_id, 64)?.record?.source_body).toBeNull();

    // Changing only an origin's source_body storage class from TEXT to BLOB must mark the dependency
    // unavailable (preserving non-zero bodyBytes and page.unavailable === true), distinct from SQL NULL.
    const blobBodyEnv = setup();
    const blobBodyOrigin = publishSource(blobBodyEnv, "Origin dependency body", "blob-body-origin");
    const blobBodyProj = publishSource(blobBodyEnv, "Origin dependency body", "blob-body-proj", {
      recorded_at: "2026-08-17T00:00:01.000Z",
      source_representation: { kind: "canonical_projection", source_record_ids: [blobBodyOrigin.record_id] }
    });
    blobBodyEnv.database.connection.prepare(
      "UPDATE source_records SET source_body = CAST(source_body AS BLOB) WHERE workspace_id = ? AND record_id = ?"
    ).run(WORKSPACE, blobBodyOrigin.record_id);
    expect(readSourceProjectionDependencies(blobBodyEnv.database, blobBodyProj, CURRENT_SOURCE_RECORD_ORDER)).toMatchObject({
      available: false, unavailable: true
    });
    const blobBodyPage = blobBodyEnv.records.listPageBounded(
      WORKSPACE, { afterRecordedAt: blobBodyOrigin.recorded_at, afterRecordId: blobBodyOrigin.record_id, limit: 10 }, 64
    );
    expect(blobBodyPage.rows).toHaveLength(1);
    expect(blobBodyPage.rows[0]?.record?.source_body).toBeNull();
    expect(blobBodyPage.rows[0]?.bodyBytes).toBeGreaterThan(0);
    expect(blobBodyPage.unavailable).toBe(true);
    blobBodyEnv.database.connection.prepare(
      "UPDATE source_records SET source_body = NULL WHERE workspace_id = ? AND record_id = ?"
    ).run(WORKSPACE, blobBodyOrigin.record_id);
    expect(readSourceProjectionDependencies(blobBodyEnv.database, blobBodyProj, CURRENT_SOURCE_RECORD_ORDER)).toMatchObject({
      available: false, unavailable: false
    });
    const nullBodyPage = blobBodyEnv.records.listPageBounded(
      WORKSPACE, { afterRecordedAt: blobBodyOrigin.recorded_at, afterRecordId: blobBodyOrigin.record_id, limit: 10 }, 64
    );
    expect(nullBodyPage.rows[0]?.bodyBytes).toBe(0);
    expect(nullBodyPage.unavailable).toBe(false);

    // A retained zero-byte canonical projection must preserve page.unavailable === true on a BLOB origin
    // while keeping bodyBytes === 0 accurate and distinguishing SQL NULL absence.
    const emptyProjEnv = setup();
    const emptyProjOrigin = publishSource(emptyProjEnv, "Origin dependency body", "empty-proj-origin");
    const emptyProj = publishSource(emptyProjEnv, "", "empty-proj", {
      recorded_at: "2026-08-17T00:00:01.000Z",
      source_representation: { kind: "canonical_projection", source_record_ids: [emptyProjOrigin.record_id] }
    });
    const textEmptyPage = emptyProjEnv.records.listPageBounded(
      WORKSPACE, { afterRecordedAt: emptyProjOrigin.recorded_at, afterRecordId: emptyProjOrigin.record_id, limit: 10 }, 64
    );
    expect(textEmptyPage.rows[0]?.record?.source_body).toBe("");
    expect(textEmptyPage.rows[0]?.bodyBytes).toBe(0);
    expect(textEmptyPage.unavailable).toBe(false);
    emptyProjEnv.database.connection.prepare(
      "UPDATE source_records SET source_body = CAST(source_body AS BLOB) WHERE workspace_id = ? AND record_id = ?"
    ).run(WORKSPACE, emptyProjOrigin.record_id);
    const blobEmptyPage = emptyProjEnv.records.listPageBounded(
      WORKSPACE, { afterRecordedAt: emptyProjOrigin.recorded_at, afterRecordId: emptyProjOrigin.record_id, limit: 10 }, 64
    );
    expect(blobEmptyPage.rows[0]?.record?.source_body).toBeNull();
    expect(blobEmptyPage.rows[0]?.bodyBytes).toBe(0);
    expect(blobEmptyPage.rows[0]?.unavailable).toBe(true);
    expect(blobEmptyPage.unavailable).toBe(true);
    emptyProjEnv.database.connection.prepare(
      "UPDATE source_records SET source_body = NULL WHERE workspace_id = ? AND record_id = ?"
    ).run(WORKSPACE, emptyProjOrigin.record_id);
    const nullEmptyPage = emptyProjEnv.records.listPageBounded(
      WORKSPACE, { afterRecordedAt: emptyProjOrigin.recorded_at, afterRecordId: emptyProjOrigin.record_id, limit: 10 }, 64
    );
    expect(nullEmptyPage.rows[0]?.record?.source_body).toBeNull();
    expect(nullEmptyPage.rows[0]?.bodyBytes).toBe(0);
    expect(nullEmptyPage.unavailable).toBe(false);
    expect(emptyProj.record_id.length).toBeGreaterThan(0);

    // Invalid origin representation kind ({"kind":"invalid"}) or invalid scope_class on a zero-byte
    // projection must propagate unavailable: true to page aggregation and guardSourceIndexTarget ("partial").
    const invalidKindEnv = setup();
    const invalidKindOrigin = publishSource(invalidKindEnv, "Origin dependency body", "invalid-kind-origin");
    const invalidKindProj = publishSource(invalidKindEnv, "", "invalid-kind-proj", {
      recorded_at: "2026-08-17T00:00:01.000Z",
      source_representation: { kind: "canonical_projection", source_record_ids: [invalidKindOrigin.record_id] }
    });
    const invalidKindTarget = sourceTargetFromRead(
      invalidKindEnv.records.findCurrentBounded(WORKSPACE, invalidKindProj.source_id, 4)!
    )!;
    expect(guardSourceIndexTarget(invalidKindEnv.database, invalidKindEnv.records, invalidKindTarget, READ_BUDGET).status).toBe("ready");
    invalidKindEnv.database.connection.prepare(
      "UPDATE source_records SET source_representation_json = ? WHERE workspace_id = ? AND record_id = ?"
    ).run('{"kind":"invalid"}', WORKSPACE, invalidKindOrigin.record_id);
    expect(readSourceProjectionDependencies(invalidKindEnv.database, invalidKindProj, CURRENT_SOURCE_RECORD_ORDER)).toMatchObject({
      available: false, unavailable: true
    });
    const invalidKindPage = invalidKindEnv.records.listPageBounded(
      WORKSPACE, { afterRecordedAt: invalidKindOrigin.recorded_at, afterRecordId: invalidKindOrigin.record_id, limit: 10 }, 64
    );
    expect(invalidKindPage.rows[0]?.bodyBytes).toBe(0);
    expect(invalidKindPage.rows[0]?.unavailable).toBe(true);
    expect(invalidKindPage.unavailable).toBe(true);
    expect(guardSourceIndexTarget(invalidKindEnv.database, invalidKindEnv.records, invalidKindTarget, READ_BUDGET).status).toBe("partial");
    const enumResult = enumerateSourceIndexTargets(invalidKindEnv.database, invalidKindEnv.records, {
      workspaceId: WORKSPACE, limit: 4, budget: { work: 2000, native_bytes: 1 << 20 },
      after_source_id: invalidKindOrigin.source_id, after_capsule_cursor: null, records_complete: false
    }, { work: 0, native_bytes: 0 }, () => 1);
    expect(enumResult).toMatchObject({
      added: 0, reason: "native_source_unknown", after_source_id: invalidKindOrigin.source_id, enumeration_complete: false
    });
    for (const corruptJson of [
      '{"kind":"original_body"}\0garbage',
      '{"kind":"canonical_projection","extra":1}',
      '{"kind":"canonical_projection","source_record_ids":[]}',
      '{"kind":"original_body","extra":1}',
      "{}"
    ]) {
      invalidKindEnv.database.connection.prepare(
        "UPDATE source_records SET source_representation_json = ? WHERE workspace_id = ? AND record_id = ?"
      ).run(corruptJson, WORKSPACE, invalidKindOrigin.record_id);
      expect(readSourceProjectionDependencies(invalidKindEnv.database, invalidKindProj, CURRENT_SOURCE_RECORD_ORDER)).toMatchObject({
        available: false, unavailable: true
      });
      const corruptPage = invalidKindEnv.records.listPageBounded(
        WORKSPACE, { afterRecordedAt: invalidKindOrigin.recorded_at, afterRecordId: invalidKindOrigin.record_id, limit: 10 }, 64
      );
      expect(corruptPage.rows[0]?.record?.source_body).toBeNull();
      expect(corruptPage.rows[0]?.bodyBytes).toBe(0);
      expect(corruptPage.unavailable).toBe(true);
      expect(guardSourceIndexTarget(invalidKindEnv.database, invalidKindEnv.records, invalidKindTarget, READ_BUDGET).status).toBe("partial");
      expect(enumerateSourceIndexTargets(invalidKindEnv.database, invalidKindEnv.records, {
        workspaceId: WORKSPACE, limit: 4, budget: { work: 2000, native_bytes: 1 << 20 },
        after_source_id: invalidKindOrigin.source_id, after_capsule_cursor: null, records_complete: false
      }, { work: 0, native_bytes: 0 }, () => 1)).toMatchObject({
        added: 0, reason: "native_source_unknown", after_source_id: invalidKindOrigin.source_id, enumeration_complete: false
      });
    }
  });
});
