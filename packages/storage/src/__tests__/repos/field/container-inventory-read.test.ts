import { afterEach, describe, expect, it } from "vitest";
import type { ScopeInventoryPin } from "@do-soul/alaya-protocol";
import type { StorageDatabase } from "../../../sqlite/db.js";
import { SqliteFieldSourceRecordRepo } from "../../../repos/field/source-repo.js";
import { readContainerInventoryManifest } from "../../../repos/field/container-inventory-read.js";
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
});
