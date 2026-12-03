import { afterEach, describe, expect, it, vi } from "vitest";
import { EvidenceHealthState, hashSourceRecordId, sourceRecallTarget } from "@do-soul/alaya-protocol";
import { SqliteEvidenceCapsuleRepo, SqliteFieldSourceRecordRepo, SqliteSourceRootRecallReader, type StorageDatabase } from "@do-soul/alaya-storage";
import { sourceDisclosure, InformationIndexSchema, indexEntryCacheKey, sourceIndexEntry } from "@do-soul/alaya-protocol";
import { sourceRootEligible } from "../../../../../../packages/core/src/recall/conditional-field/observers/observation-admission.js";
import { BoundedIndexPayload } from "../../../../../../packages/core/src/recall/runtime/index-payload.js";
import { encodeRecallResult } from "../../../../../../packages/core/src/recall/runtime/recall-result-encoding.js";
import type { ObserveConditionalFieldInput } from "../../../../../../packages/core/src/recall/conditional-field/observers/observe.js";
import { createConditionalFieldObserverReaders } from "../../../runtime/recall-read-worker/observer-operations.js";
import {
  fieldSha256,
  hashedOriginalRecord,
  hashedRecord,
  openFieldDatabase
} from "../../../../../../packages/storage/src/__tests__/repos/field/field-contract-fixture.js";

const tracked = new Set<StorageDatabase>();

afterEach(() => {
  for (const database of tracked) database.close();
  tracked.clear();
});

describe("worker source-root hydrate", () => {
  it("carries checked SQL validity through ordinary source payload and candidate encoding", () => {
    const database = openFieldDatabase();
    tracked.add(database);
    const record = new SqliteFieldSourceRecordRepo(database, fieldSha256).insert({
      ...hashedOriginalRecord("workspace-1", "Historical original body", "src-history"),
      valid_from: "2026-09-01T00:00:00.000Z", valid_to: "2026-09-10T00:00:00.000Z"
    });
    const asOf = "2026-09-09T12:00:00.000Z";
    const entry = sourceIndexEntry({ workspace_id: "workspace-1", root_kind: "source_record",
      root_id: record.record_id, source_version: record.source_version,
      content_digest: record.content_digest, evidence_object_id: null,
      hypothesis_id: "h0", output_binding: "source-evidence", role: "requested",
      association_milligrades: 1000, claim: "unknown", explanation_ids: [] });
    const payload = new BoundedIndexPayload({ readers: createConditionalFieldObserverReaders(database),
      workspaceId: "workspace-1", asOf, remainingMemoryBytes: 30_000,
      manifestationFor: () => "excerpt" });
    expect(payload.finalize([entry], 500).complete).toBe(true);
    const index = payload.applyDeliveredSpans(InformationIndexSchema.parse({
      schema_version: 1, query_id: "history", snapshot_id: `sha256:${"a".repeat(64)}`,
      result_version: "v1", as_of: asOf, entries: [entry],
      completeness: { schema_version: 1, logical_index: "complete", observed_coverage: "complete",
        transport: "complete", payload: "complete", representation: "complete" }, continuation: null,
      representation: { schema_version: 1, policy: "construct_index_then_page_then_payload",
        page_budget: 5, identity_tie_break: "serialization" }
    }));
    const result = encodeRecallResult(index, payload.previews, undefined, payload.sourceMetadata);
    expect(result.candidates[0]).toMatchObject({ content_preview: "Historical original body" });
    expect(sourceDisclosure(result.candidates[0]!.source_disclosure!)).toMatchObject({ material_kind: "original_body", source_binding: "checked_record",
        evaluated_as_of: asOf, validity: { kind: "bounded", from: "2026-09-01T00:00:00.000Z",
          to_exclusive: "2026-09-10T00:00:00.000Z" }, temporal_state: "within_interval",
        proof_use: { kind: "source_only", qualification: "not_current_proof" } });
  });

  it("hydrates a native root through the request byte limit instead of loading the body", () => {
    const database = openFieldDatabase();
    tracked.add(database);
    const records = new SqliteFieldSourceRecordRepo(database, fieldSha256);
    const body = "汉".repeat(30_000);
    const row = records.insert(hashedRecord("workspace-1", body, "src-worker"));
    const readers = createConditionalFieldObserverReaders(database);
    const page = readers.sourceRoot!({
      workspaceId: "workspace-1",
      rootKind: "source_record",
      rootId: row.record_id,
      revision: row.source_version,
      digest: row.content_digest,
      evidenceObjectId: null,
      byteLimit: 64,
      offset: 0
    });
    expect(page.unavailable).toBe(false);
    expect(page.resourceLimited).toBe(true);
    expect(page.row?.content_complete).toBe(false);
    expect(Buffer.byteLength(page.row?.content ?? "", "utf8")).toBeLessThanOrEqual(64);
    expect(page.bytesRead).toBeGreaterThan(0);
    expect(page.bytesRead).toBeLessThan(Buffer.byteLength(body, "utf8"));
  });

  it("returns page-local source hydration bytes and drops the source preview before field retention", () => {
    const database = openFieldDatabase();
    tracked.add(database);
    const row = new SqliteFieldSourceRecordRepo(database, fieldSha256)
      .insert(hashedRecord("workspace-1", "round body ".repeat(2_000), "src-long"));
    const entry = sourceIndexEntry({ workspace_id: "workspace-1", root_kind: "source_record",
      root_id: row.record_id, source_version: row.source_version, content_digest: row.content_digest,
      evidence_object_id: null, hypothesis_id: "h0", output_binding: "source-evidence", role: "requested",
      association_milligrades: 1000, claim: "unknown", explanation_ids: [] });
    const payload = new BoundedIndexPayload({ readers: createConditionalFieldObserverReaders(database),
      workspaceId: "workspace-1", remainingMemoryBytes: 100_000, manifestationFor: () => "excerpt" });
    payload.finalize([entry], 500);
    const spent = 100_000 - payload.remainingMemoryBytes;
    expect(spent).toBeGreaterThan(0);
    expect(payload.previews.size).toBe(1);
    expect(payload.takeWork().charged_retained_bytes).toBe(spent);
    expect(payload.releaseSourceHydration()).toBe(spent);
    expect(payload.remainingMemoryBytes).toBe(100_000);
    expect(payload.previews.size).toBe(0);
    expect(payload.releaseSourceHydration()).toBe(0);
  });

  it("keeps long native chunk reads from exhausting the first-page hydration allowance", () => {
    const database = openFieldDatabase();
    tracked.add(database);
    const records = new SqliteFieldSourceRecordRepo(database, fieldSha256);
    const entries = Array.from({ length: 12 }, (_, offset) => {
      const row = records.insert(hashedOriginalRecord("workspace-1", `${offset} ${"recorded material ".repeat(3000)}`, `src-${offset}`));
      return sourceIndexEntry({ workspace_id: "workspace-1", root_kind: "source_record",
        root_id: row.record_id, source_version: row.source_version, content_digest: row.content_digest,
        evidence_object_id: null, hypothesis_id: "h0", output_binding: "source-evidence", role: "requested",
        association_milligrades: 1000, claim: "unknown", explanation_ids: [] });
    });
    const allowance = 104_000;
    const payload = new BoundedIndexPayload({ readers: createConditionalFieldObserverReaders(database),
      workspaceId: "workspace-1", asOf: "2026-09-09T12:00:00.000Z", remainingMemoryBytes: allowance,
      membershipTokenBudget: 6000, balanceMembershipHydration: true, manifestationFor: () => "excerpt" });
    payload.finalize(entries, 1000);
    for (const [position, entry] of entries.slice(0, 6).entries()) {
      const text = payload.previews.get(indexEntryCacheKey(entry));
      expect(text?.length).toBeGreaterThan(0);
      expect(Buffer.byteLength(text!)).toBeLessThanOrEqual(position < 3 ? 4096 : 1500);
    }
    const work = payload.takeWork();
    expect(work.native_bytes).toBeGreaterThan(work.charged_retained_bytes);
    expect(payload.remainingMemoryBytes).toBeGreaterThan(60_000);
    payload.discardSourceHydration();
    expect(payload.previews.size).toBe(0);
    expect(payload.remainingMemoryBytes).toBe(allowance);
    payload.finalize(entries.slice(0, 3), 1000);
    expect(payload.previews.size).toBe(3);
  });

  it("maps persisted scope_class so project authorization includes only that native root", () => {
    const database = openFieldDatabase();
    tracked.add(database);
    const records = new SqliteFieldSourceRecordRepo(database, fieldSha256);
    const project = records.insert({
      ...hashedRecord("workspace-1", "project body", "src-project"),
      scope_class: "project"
    });
    const other = records.insert({
      ...hashedRecord("workspace-1", "global body", "src-global"),
      scope_class: "global_domain"
    });
    const omitted = records.insert(hashedRecord("workspace-1", "omitted body", "src-omitted"));
    const page = createConditionalFieldObserverReaders(database).sourceRoots!({
      workspaceId: "workspace-1",
      query: "unused enumeration needle",
      limit: 8,
      nativeLimit: 8,
      afterCursor: null
    });
    const asOf = "2026-09-09T00:00:00.000Z";
    const input = {
      as_of: asOf,
      query: { interpretation_clock: asOf },
      authorized_scopes: ["project"]
    } as unknown as ObserveConditionalFieldInput;
    expect(sourceRootEligible(input, page.rows.find((row) => row.root_id === project.record_id)!)).toBe(true);
    expect(sourceRootEligible(input, page.rows.find((row) => row.root_id === other.record_id)!)).toBe(false);
    expect(sourceRootEligible(input, page.rows.find((row) => row.root_id === omitted.record_id)!)).toBe(false);
  });

  it("admits an open validity interval and rejects an expired closed one", () => {
    const database = openFieldDatabase();
    tracked.add(database);
    const records = new SqliteFieldSourceRecordRepo(database, fieldSha256);
    const expired = records.insert({
      ...hashedRecord("workspace-1", "expired body", "src-expired"),
      valid_from: "2025-01-01T00:00:00.000Z",
      valid_to: "2026-01-01T00:00:00.000Z"
    });
    const open = records.insert({
      ...hashedRecord("workspace-1", "open body", "src-open"),
      valid_from: "2025-01-01T00:00:00.000Z",
      valid_to: null
    });
    const page = createConditionalFieldObserverReaders(database).sourceRoots!({
      workspaceId: "workspace-1",
      limit: 8,
      nativeLimit: 8,
      afterCursor: null
    });
    const asOf = "2026-09-09T00:00:00.000Z";
    const input = {
      as_of: asOf,
      query: { interpretation_clock: asOf },
      authorized_scopes: null
    } as unknown as ObserveConditionalFieldInput;
    expect(sourceRootEligible(input, page.rows.find((row) => row.root_id === expired.record_id)!)).toBe(false);
    expect(sourceRootEligible(input, page.rows.find((row) => row.root_id === open.record_id)!)).toBe(true);
  });

  it("denies an empty authorized set and an omitted principal", () => {
    const database = openFieldDatabase();
    tracked.add(database);
    const records = new SqliteFieldSourceRecordRepo(database, fieldSha256);
    const open = records.insert({
      ...hashedRecord("workspace-1", "open body", "src-open"),
      valid_from: "2025-01-01T00:00:00.000Z",
      valid_to: null
    });
    const page = createConditionalFieldObserverReaders(database).sourceRoots!({
      workspaceId: "workspace-1",
      limit: 8,
      nativeLimit: 8,
      afterCursor: null
    });
    const asOf = "2026-09-09T00:00:00.000Z";
    const row = page.rows.find((item) => item.root_id === open.record_id)!;
    const clock = { as_of: asOf, query: { interpretation_clock: asOf } };
    expect(sourceRootEligible({ ...clock, authorized_scopes: [] } as unknown as ObserveConditionalFieldInput, row)).toBe(false);
    expect(sourceRootEligible(clock as unknown as ObserveConditionalFieldInput, row)).toBe(false);
    expect(sourceRootEligible({ ...clock, authorized_scopes: null } as unknown as ObserveConditionalFieldInput, row)).toBe(true);
  });

  it("admits bounded payload source_record reads at 7,000 B while keeping non-payload hydrate at 12,288 B, distinguishing resourceLimited vs unavailable and rejecting corrupt UTF-8/BLOB metadata", async () => {
    const database = openFieldDatabase();
    tracked.add(database);
    const records = new SqliteFieldSourceRecordRepo(database, fieldSha256);
    const capsules = new SqliteEvidenceCapsuleRepo(database);
    const reader = new SqliteSourceRootRecallReader(records, capsules);
    const capsule = await capsules.create({
      object_id: "77777777-7777-4777-8777-777777777777",
      object_kind: "evidence_capsule",
      schema_version: 1,
      lifecycle_state: "active",
      created_at: "2026-09-01T00:00:00.000Z",
      updated_at: "2026-09-01T00:00:00.000Z",
      created_by: "user_action",
      evidence_kind: "conversation_excerpt",
      semantic_anchor: { topic: "src", keywords: ["src"], summary: "src" },
      event_anchor: null,
      physical_anchor: null,
      evidence_health_state: EvidenceHealthState.VERIFIED,
      gist: "gist",
      excerpt: "origin excerpt",
      source_hash: `sha256:${"a".repeat(64)}`,
      run_id: "run-1",
      workspace_id: "workspace-1",
      surface_id: null
    });
    const origin = records.insert({
      ...hashedOriginalRecord("workspace-1", "Origin payload body", "src-origin-tight"),
      evidence_object_id: capsule.object_id
    });
    const projBase = {
      ...hashedRecord("workspace-1", "Projected payload body " + "x".repeat(200), "src-proj-tight"),
      source_representation: { kind: "canonical_projection" as const, source_record_ids: [origin.record_id] }
    };
    const proj = records.insert({
      ...projBase,
      record_id: hashSourceRecordId(projBase, fieldSha256)
    });
    const originTarget = sourceRecallTarget({
      workspace_id: "workspace-1",
      root_kind: "source_record",
      root_id: origin.record_id,
      source_version: origin.source_version,
      content_digest: origin.content_digest,
      evidence_object_id: capsule.object_id
    });
    const projTarget = sourceRecallTarget({
      workspace_id: "workspace-1",
      root_kind: "source_record",
      root_id: proj.record_id,
      source_version: proj.source_version,
      content_digest: proj.content_digest,
      evidence_object_id: null
    });

    // Non-payload hydrate (deliveryBoundaries = false) preserves RETAINED_SOURCE_READ_RESERVATION (12,288 B).
    const nonPayload = reader.hydrate("workspace-1", originTarget, 64, 0, 7_000, 100, false);
    expect(nonPayload).toMatchObject({ row: null, rowsRead: 0, bytesRead: 0, unavailable: false, resourceLimited: true });

    // Payload hydrate (deliveryBoundaries = true) succeeds at 7,000 B for both original and canonical_projection.
    const origPayload = reader.hydrate("workspace-1", originTarget, 64, 0, 7_000, 100, true);
    expect(origPayload.unavailable).toBe(false);
    expect(origPayload.row).toMatchObject({ content: "Origin payload body", evidence_object_id: capsule.object_id, evidence_verified: true });
    expect(origPayload.bytesRead + (origPayload.metadataBytes ?? 0)).toBeLessThanOrEqual(7_000);

    const projPayload = reader.hydrate("workspace-1", projTarget, 64, 0, 7_000, 100, true);
    expect(projPayload.unavailable).toBe(false);
    expect(projPayload.row?.content).toBe("Projected payload body " + "x".repeat(41));
    expect(projPayload.bytesRead + (projPayload.metadataBytes ?? 0)).toBeLessThanOrEqual(7_000);

    // Below 4,608 B returns 0-read resourceLimited without touching SQLite.
    const belowFloor = records.findByIdBounded("workspace-1", origin.record_id, 64, 0, { nativeByteLimit: 4_607, workLimit: 100 });
    expect(belowFloor).toMatchObject({ record: null, rowsRead: 0, nativeBytes: 0, metadataBytes: 0, resourceLimited: true });
    expect(belowFloor?.unavailable).toBeUndefined();

    // metadata_bytes > admissibleMetadataMax (<= 7,864 B) returns resourceLimited (NOT unavailable) with fixed quote <= 64 B.
    const metaTight = records.findByIdBounded("workspace-1", origin.record_id, 64, 0, { nativeByteLimit: 4_650, workLimit: 100 });
    expect(metaTight).toMatchObject({ record: null, resourceLimited: true });
    expect(metaTight?.unavailable).toBeUndefined();
    expect(metaTight?.metadataBytes).toBeGreaterThan(0);
    expect(metaTight?.metadataBytes).toBeLessThanOrEqual(64);
    const hydrateMetaTight = reader.hydrate("workspace-1", originTarget, 64, 0, 4_650, 100, true);
    expect(hydrateMetaTight).toMatchObject({ row: null, resourceLimited: true, unavailable: false });

    // metadata_bytes > 7,864 B returns unavailable (NOT resourceLimited) with fixed quote <= 64 B.
    const oversized = records.insert(hashedOriginalRecord("workspace-1", "Oversized meta body", "src-oversized-meta"));
    database.connection.prepare("UPDATE source_records SET attribution_context_json = ? WHERE workspace_id = ? AND record_id = ?")
      .run(JSON.stringify({ pad: "x".repeat(8_000) }), "workspace-1", oversized.record_id);
    const oversizedRead = records.findByIdBounded("workspace-1", oversized.record_id, 64, 0, { nativeByteLimit: 7_000, workLimit: 100 });
    expect(oversizedRead).toMatchObject({ record: null, unavailable: true });
    expect(oversizedRead?.resourceLimited).toBeUndefined();
    expect(oversizedRead?.metadataBytes).toBeGreaterThan(0);
    expect(oversizedRead?.metadataBytes).toBeLessThanOrEqual(64);

    // Malformed 512 B non-UTF-8 TEXT operator_id is rejected as unavailable without 3x UTF-8 expansion.
    const badUtf8 = records.insert(hashedOriginalRecord("workspace-1", "Bad utf8 meta body", "src-bad-utf8"));
    database.connection.prepare("UPDATE source_records SET operator_id = CAST(? AS TEXT) WHERE workspace_id = ? AND record_id = ?")
      .run(Buffer.alloc(512, 0xff), "workspace-1", badUtf8.record_id);
    const badUtf8Read = records.findByIdBounded("workspace-1", badUtf8.record_id, 64, 0, { nativeByteLimit: 7_000, workLimit: 100 });
    expect(badUtf8Read).toMatchObject({ record: null, unavailable: true });
    expect(badUtf8Read?.resourceLimited).toBeUndefined();
    expect(badUtf8Read!.metadataBytes).toBeLessThan(512 * 3);
    expect(badUtf8Read!.metadataBytes + badUtf8Read!.nativeBytes).toBeLessThanOrEqual(7_000);

    // SQLite BLOB-affinity metadata column is rejected as unavailable across tight (4,650 B), roomy (7,000 B), and page reads.
    const blobMeta = records.insert(hashedOriginalRecord("workspace-1", "Blob meta body", "src-blob-meta"));
    database.connection.prepare("UPDATE source_records SET source_version = CAST(source_version AS BLOB) WHERE workspace_id = ? AND record_id = ?")
      .run("workspace-1", blobMeta.record_id);
    const blobMetaTight = records.findByIdBounded("workspace-1", blobMeta.record_id, 64, 0, { nativeByteLimit: 4_650, workLimit: 100 });
    expect(blobMetaTight).toMatchObject({ record: null, unavailable: true });
    expect(blobMetaTight?.resourceLimited).toBeUndefined();
    const blobMetaRead = records.findByIdBounded("workspace-1", blobMeta.record_id, 64, 0, { nativeByteLimit: 7_000, workLimit: 100 });
    expect(blobMetaRead).toMatchObject({ record: null, unavailable: true });
    expect(blobMetaRead?.resourceLimited).toBeUndefined();
    const boundedPage = records.listPageBounded("workspace-1", { limit: 16 }, 64);
    expect(boundedPage.unavailable).toBe(true);
    expect(boundedPage.rows.find((r) => r.record === null && r.unavailable === true)).toBeDefined();

    // Full-reservation monotonicity at 12,288 B (root with ~7,790 B metadata) and 13,312 B (1-dep projection with ~7,808 B metadata).
    const validAttrJson = JSON.stringify({ contract: "utterance-attribution-v1", status: "unknown" });
    const nearMaxOrigin = records.insert(hashedOriginalRecord("workspace-1", "abc", "src-near-max-origin"));
    const originMetaRow = database.connection.prepare(
      "SELECT COALESCE(octet_length(record_id),0)+COALESCE(octet_length(workspace_id),0)+COALESCE(octet_length(source_id),0)+COALESCE(octet_length(source_version),0)+COALESCE(octet_length(content_digest),0)+COALESCE(octet_length(evidence_object_id),0)+COALESCE(octet_length(recorded_at),0)+COALESCE(octet_length(event_time),0)+COALESCE(octet_length(valid_from),0)+COALESCE(octet_length(valid_to),0)+COALESCE(octet_length(operator_id),0)+COALESCE(octet_length(speaker),0)+COALESCE(octet_length(scope_class),0)+COALESCE(octet_length(source_representation_json),0)+COALESCE(octet_length(host_structure_json),0) AS base_bytes FROM source_records WHERE workspace_id = ? AND record_id = ?"
    ).get("workspace-1", nearMaxOrigin.record_id) as { base_bytes: number };
    database.connection.prepare("UPDATE source_records SET attribution_context_json = ? WHERE workspace_id = ? AND record_id = ?")
      .run(validAttrJson + " ".repeat(7_790 - originMetaRow.base_bytes - validAttrJson.length), "workspace-1", nearMaxOrigin.record_id);
    const nearMaxOriginTarget = sourceRecallTarget({
      workspace_id: "workspace-1", root_kind: "source_record", root_id: nearMaxOrigin.record_id,
      source_version: nearMaxOrigin.source_version, content_digest: nearMaxOrigin.content_digest, evidence_object_id: null
    });
    const at12288 = reader.hydrate("workspace-1", nearMaxOriginTarget, 64, 0, 12_288, 100, true);
    expect(at12288.unavailable).toBe(false);
    expect(at12288.row?.content).toBe("abc");

    const nearMaxProjBase = {
      ...hashedRecord("workspace-1", "pq", "src-near-max-proj"),
      source_representation: { kind: "canonical_projection" as const, source_record_ids: [origin.record_id] }
    };
    const nearMaxProj = records.insert({ ...nearMaxProjBase, record_id: hashSourceRecordId(nearMaxProjBase, fieldSha256) });
    const projMetaRow = database.connection.prepare(
      "SELECT COALESCE(octet_length(record_id),0)+COALESCE(octet_length(workspace_id),0)+COALESCE(octet_length(source_version),0)+COALESCE(octet_length(source_id),0)+COALESCE(octet_length(content_digest),0)+COALESCE(octet_length(evidence_object_id),0)+COALESCE(octet_length(recorded_at),0)+COALESCE(octet_length(event_time),0)+COALESCE(octet_length(valid_from),0)+COALESCE(octet_length(valid_to),0)+COALESCE(octet_length(operator_id),0)+COALESCE(octet_length(speaker),0)+COALESCE(octet_length(scope_class),0)+COALESCE(octet_length(source_representation_json),0)+COALESCE(octet_length(host_structure_json),0) AS base_bytes FROM source_records WHERE workspace_id = ? AND record_id = ?"
    ).get("workspace-1", nearMaxProj.record_id) as { base_bytes: number };
    database.connection.prepare("UPDATE source_records SET attribution_context_json = ? WHERE workspace_id = ? AND record_id = ?")
      .run(validAttrJson + " ".repeat(7_808 - projMetaRow.base_bytes - validAttrJson.length), "workspace-1", nearMaxProj.record_id);
    const nearMaxProjTarget = sourceRecallTarget({
      workspace_id: "workspace-1", root_kind: "source_record", root_id: nearMaxProj.record_id,
      source_version: nearMaxProj.source_version, content_digest: nearMaxProj.content_digest, evidence_object_id: null
    });
    const at13312 = reader.hydrate("workspace-1", nearMaxProjTarget, 64, 0, 13_312, 100, true);
    expect(at13312.unavailable).toBe(false);
    expect(at13312.row?.content).toBe("pq");
  });

  it("projects NULL variable-width SQL metadata columns (0 B transferred) when metadata_type_valid = 0", () => {
    const database = openFieldDatabase();
    tracked.add(database);
    const records = new SqliteFieldSourceRecordRepo(database, fieldSha256);
    const row = records.insert(hashedOriginalRecord("workspace-1", "Blob type gate body", "src-blob-gate"));
    const longOperator = "op_".repeat(600); // 1,800 B ASCII
    database.connection.prepare(
      "UPDATE source_records SET source_version = CAST(source_version AS BLOB), operator_id = ? WHERE workspace_id = ? AND record_id = ?"
    ).run(longOperator, "workspace-1", row.record_id);

    const prepareSpy = vi.spyOn(database.connection, "prepare");
    const result = records.findByIdBounded("workspace-1", row.record_id, 64, 0, { nativeByteLimit: 7_000, workLimit: 100 });
    expect(result).toMatchObject({ record: null, unavailable: true, metadataBytes: 24 });

    const boundedByIdSql = prepareSpy.mock.calls
      .map(([sql]) => sql)
      .find((sql) => sql.includes("WITH measured AS MATERIALIZED"));
    prepareSpy.mockRestore();
    expect(boundedByIdSql).toBeDefined();

    const rawRow = database.connection.prepare(boundedByIdSql!).get(7_000, "workspace-1", row.record_id) as Record<string, unknown>;
    expect(rawRow.metadata_type_valid).toBe(0);
    expect(rawRow.operator_id).toBeNull();
    expect(rawRow.effective_evidence_object_id).toBeNull();
  });

  it("discards packed-page fragment rollback snapshots on releaseSourceHydration so released previews cannot resurrect", () => {
    const database = openFieldDatabase();
    tracked.add(database);
    const row = new SqliteFieldSourceRecordRepo(database, fieldSha256)
      .insert(hashedRecord("workspace-1", "x".repeat(4_096), "src-snapshot-discard"));
    const entry = sourceIndexEntry({
      workspace_id: "workspace-1",
      root_kind: "source_record",
      root_id: row.record_id,
      source_version: row.source_version,
      content_digest: row.content_digest,
      evidence_object_id: null,
      hypothesis_id: "h0",
      output_binding: "source-evidence",
      role: "requested",
      association_milligrades: 1000,
      claim: "unknown",
      explanation_ids: []
    });
    const payload = new BoundedIndexPayload({
      readers: createConditionalFieldObserverReaders(database),
      workspaceId: "workspace-1",
      remainingMemoryBytes: 100_000,
      manifestationFor: () => "excerpt"
    });
    expect(payload.finalize([entry], 500).complete).toBe(true);
    expect(Buffer.byteLength(payload.previews.values().next().value ?? "", "utf8")).toBe(4_096);

    const restoreFragments = payload.snapshotDeliveredFragments([entry]);
    payload.lockDeliveredFragment(entry, "12345");
    expect(payload.previews.values().next().value).toBe("12345");

    payload.releaseSourceHydration();
    expect(payload.previews.size).toBe(0);

    restoreFragments();
    expect(payload.previews.size).toBe(0);
  });
});
