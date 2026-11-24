import { afterEach, describe, expect, it } from "vitest";
import { EvidenceHealthState, SourceSemanticResourceLedger, sourceRecallTarget, type QueryInterpretation } from "@do-soul/alaya-protocol";
import { SqliteEvidenceCapsuleRepo, SqliteFieldSourceRecordRepo, SqliteSourceRootRecallReader, type StorageDatabase } from "@do-soul/alaya-storage";
import { observeConditionalField, startObserverCursor, toSourceRootObserverRow } from "../../../../recall/conditional-field/observers/observe.js";
import { observeField } from "../../../../recall/runtime/conditional-field-observe.js";
import { nativeSourceReaders } from "../../../../recall/runtime/native-source-observer.js";
import { openWorkspaceSourceTarget } from "../../../../memory/source-target-open.js";
import { defaultBudget, defaultView, SNAPSHOT_ID } from "../reference/deployment.fixture.js";
import { fieldSha256, hashedRecord, openFieldDatabase } from "../../../../../../storage/src/__tests__/repos/field/field-contract-fixture.js";

const databases = new Set<StorageDatabase>();
afterEach(() => { for (const database of databases) database.close(); databases.clear(); });

function fixture() {
  const database = openFieldDatabase();
  databases.add(database);
  const records = new SqliteFieldSourceRecordRepo(database, fieldSha256);
  const capsules = new SqliteEvidenceCapsuleRepo(database);
  return { database, records, capsules, reader: new SqliteSourceRootRecallReader(records, capsules) };
}

function query(): QueryInterpretation {
  return { schema_version: 1, query_id: "bounded-source-resource-contract", snapshot_id: SNAPSHOT_ID,
    status: "resolved", program: { schema_version: 1, kind: "epsilon" }, holes: [], hypotheses: [],
    view: { ...defaultView(), result_kind_view: "source_only" },
    source_guard: { schema_version: 1, kind: "query_predicate", verdict: "unresolved",
      predicate_name: "source.literal.nfc.v1", entity_id: "NEEDLE" } };
}

function createCapsule(capsules: SqliteEvidenceCapsuleRepo, body: string) {
  return capsules.create({ object_id: "99999999-9999-4999-8999-999999999999",
    object_kind: "evidence_capsule", schema_version: 1, lifecycle_state: "active", created_by: "user_action",
    created_at: "2026-09-09T00:00:00.000Z", updated_at: "2026-09-09T00:00:00.000Z",
    evidence_kind: "conversation_excerpt", semantic_anchor: { topic: "source", keywords: [], summary: "source" },
    event_anchor: null, physical_anchor: null, evidence_health_state: EvidenceHealthState.VERIFIED,
    gist: "source", excerpt: body, source_hash: null, run_id: "run-1", workspace_id: "workspace-1", surface_id: null });
}

describe("bounded source resource consumer contract", () => {
  it("resumes a pinned frozen source at its SQLite byte offset after a refused read", () => {
    const { records, reader } = fixture();
    const record = records.insert(hashedRecord("workspace-1", "xxxxxxxxNEEDLE", "frozen-stream"));
    const target = sourceRecallTarget({ workspace_id: "workspace-1", root_kind: "source_record",
      root_id: record.record_id, source_version: record.source_version, content_digest: record.content_digest,
      evidence_object_id: null });
    const offsets: number[] = [];
    const readers = nativeSourceReaders({ sourceRoot: ({ offset = 0, workLimit, byteLimit }) => {
      offsets.push(offset);
      const page = reader.hydrate("workspace-1", target, byteLimit, offset, 65536, workLimit);
      return { ...page, row: page.row === null ? null : toSourceRootObserverRow(page.row) };
    } }, { result: null, witness: [], admitted_roots: [target] },
      new SourceSemanticResourceLedger({ work_units: 1_000, memory_bytes: 100_000 }));
    const interpretation: QueryInterpretation = { ...query(), view: { ...query().view, enumeration_policy: "native_query" } };
    const cursor = startObserverCursor({ cursor_id: "seed", region_id: "seed", snapshot_id: SNAPSHOT_ID,
      query_id: interpretation.query_id });
    const read = (from: typeof cursor, work_limit: number) => observeConditionalField({ workspace_id: "workspace-1",
      query: interpretation, cursor: from, readers, source_byte_limit: 10, authorized_scopes: null,
      action: { schema_version: 1, action: "seed", region_id: "seed", work_limit },
      lease: { schema_version: 1, lease_id: "frozen-sources", status: "active", snapshot_id: SNAPSHOT_ID,
        query_id: interpretation.query_id } });
    const first = read(cursor, 100);
    expect(first.page.observations[0]?.applicability.verdict).toBe("unresolved");
    const sourceCursor = (value: typeof cursor) => JSON.parse(value.committed_through!.slice(2)).source as string;
    const pinned = sourceCursor(first.page.cursor);
    expect(pinned).toMatch(/^o:/u);
    const blocked = read(first.page.cursor, 1);
    expect(sourceCursor(blocked.page.cursor)).toBe(pinned);
    const resumed = read(blocked.page.cursor, 100);
    expect(offsets).toEqual([0, 10, 10]);
    expect(resumed.page.observations[0]?.applicability.verdict).toBe("true");
    expect(resumed.page.outcome.status).toBe("exhausted");
    const malformed = `o:${JSON.stringify({ ...JSON.parse(pinned.slice(2)), rootId: "different-root" })}`;
    expect(() => readers.sourceRoots!({ workspaceId: "workspace-1", limit: 1, nativeLimit: 1, afterCursor: malformed }))
      .toThrow(/Invalid frozen source stream pin/u);
  });

  it("rejects an open budget smaller than the next UTF-8 code point and still permits EOF", async () => {
    const { records, reader } = fixture();
    const record = records.insert(hashedRecord("workspace-1", "x界", "utf8-open"));
    const input = { reader, workspaceId: "workspace-1", startOffset: 1, byteBudget: 1,
      evaluatedAsOf: "2026-09-10T00:00:00.000Z",
      sourceTarget: { root_kind: "source_record" as const, root_id: record.record_id,
        source_version: record.source_version, content_digest: record.content_digest } };
    await expect(openWorkspaceSourceTarget(input)).rejects.toMatchObject({ code: "VALIDATION",
      message: expect.stringContaining("byte_budget") });
    const complete = await openWorkspaceSourceTarget({ ...input, byteBudget: 3 });
    expect(complete).toMatchObject({ target: { span: { content_start: 1, content_end: 4, content_complete: true } } });
    await expect(openWorkspaceSourceTarget({ ...input, startOffset: 4 })).resolves.toMatchObject({
      target: { span: { content_start: 4, content_end: 4, content_complete: true } }
    });
  });

  it("limits cumulative native bytes across all roots read in one observer request", () => {
    const { records, reader } = fixture();
    for (let index = 0; index < 8; index += 1) {
      records.insert(hashedRecord("workspace-1", `NEEDLE${"x".repeat(30_000)}`, `large-${index}`));
    }
    let nativeBytes = 0;
    const budget = { ...defaultBudget(), memory_bytes: 50_000 };
    observeField(query(), { workspace_id: "workspace-1", query_text: "NEEDLE", as_of: "2026-09-10T00:00:00.000Z",
      authorized_scopes: null,
      budget, readers: { sourceRootMetadataByteLimit: 8192, sourceRoots: (input) => {
        const page = reader.page(input);
        nativeBytes += page.bytesRead + (page.metadataBytes ?? 0);
        return { ...page, rows: page.rows.map(toSourceRootObserverRow) };
      } } });
    expect(nativeBytes).toBeGreaterThan(0);
    expect(nativeBytes).toBeLessThanOrEqual(budget.memory_bytes);
  });

  it("resumes every unfinished root from a multi-root page without growing nested cursor strings", () => {
    const { records, reader } = fixture();
    const expected = new Set<string>();
    for (let index = 0; index < 20; index += 1) {
      expected.add(records.insert(hashedRecord("workspace-1", "xxxxxxxxNEEDLE", `pending-${index}`)).record_id);
    }
    const interpretation = query();
    let cursor = startObserverCursor({ cursor_id: "seed", region_id: "seed", snapshot_id: SNAPSHOT_ID,
      query_id: interpretation.query_id });
    const admitted = new Set<string>();
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const result = observeConditionalField({ workspace_id: "workspace-1", query: interpretation,
        action: { schema_version: 1, action: "seed", region_id: "seed", work_limit: 100 }, cursor,
        lease: { schema_version: 1, lease_id: "source-test", status: "active", snapshot_id: SNAPSHOT_ID,
          query_id: interpretation.query_id }, source_byte_limit: 8, page_limit: 20, authorized_scopes: null,
        readers: { sourceRoots: (input) => { const page = reader.page({ ...input, nativeByteLimit: 262144 });
          return { ...page, rows: page.rows.map(toSourceRootObserverRow) }; } } });
      for (const row of result.page.observations) if (row.applicability.verdict === "true") admitted.add(row.object_id);
      cursor = result.page.cursor;
      if (result.page.outcome.status === "exhausted") break;
    }
    expect(admitted).toEqual(expected);
  });

  it("reports native capsule bytes even when hydration rejects the requested source revision", async () => {
    const { capsules, reader } = fixture();
    const capsule = await createCapsule(capsules, "abcdefgh");
    const page = reader.hydrate("workspace-1", sourceRecallTarget({ workspace_id: "workspace-1",
      root_kind: "evidence_capsule", root_id: capsule.object_id, source_version: "stale-version",
      content_digest: SNAPSHOT_ID, evidence_object_id: capsule.object_id }), 4, 0, 16384);
    expect(page.unavailable).toBe(true);
    expect(page.bytesRead).toBe(8);
  });

  it("does not read a content continuation after its native work allowance is exhausted", () => {
    const { records, reader } = fixture();
    const record = records.insert(hashedRecord("workspace-1", "xxxxxxxxNEEDLE", "continuation"));
    const page = reader.page({ workspaceId: "workspace-1", limit: 1, nativeLimit: 1, workLimit: 0,
      afterCursor: `o:source_record\t${record.record_id}\t8`, byteLimit: 8 });
    expect(page.nativeWork ?? page.nativeVisits).toBe(0);
    expect(page.bytesRead).toBe(0);
  });

  it("normalizes a verified capsule binding added after the original root was retained", async () => {
    const { records, capsules, reader } = fixture();
    const record = records.insert(hashedRecord("workspace-1", "retained source", "late-alias"));
    const capsule = await createCapsule(capsules, "retained source");
    records.insert({ ...record, evidence_object_id: capsule.object_id });
    expect(records.listEvidenceBindings("workspace-1")).toContainEqual({ workspace_id: "workspace-1",
      record_id: record.record_id, evidence_object_id: capsule.object_id });
    const page = reader.page({ workspaceId: "workspace-1", limit: 8, nativeLimit: 8, byteLimit: 64, nativeByteLimit: 65536, afterCursor: null });
    expect(page.rows.map((row) => row.root_id)).toEqual([record.record_id]);
    expect(page.rows[0]?.evidence_verified).toBe(true);
  });

  it.each(["source_record", "evidence_capsule"] as const)(
    "keeps missing %s chunk projection unavailable instead of claiming an empty source family", async (kind) => {
      const { database, records, capsules, reader } = fixture();
      const id = kind === "source_record"
        ? records.insert(hashedRecord("workspace-1", "NEEDLE", "missing-chunk")).record_id
        : (await createCapsule(capsules, "NEEDLE")).object_id;
      database.connection.prepare("DELETE FROM retained_source_chunks WHERE root_id = ?").run(id);
      database.connection.pragma("query_only = ON");
      const page = reader.page({ workspaceId: "workspace-1", limit: 8, nativeLimit: 8,
        byteLimit: 64, nativeByteLimit: 65536, afterCursor: null });
      expect(page.rows).toEqual([]);
      expect(page.unavailable).toBe(true);
    }
  );

  it("rejects a corrupted derived chunk instead of relabelling its text with the canonical digest", () => {
    const { database, records, reader } = fixture();
    const record = records.insert(hashedRecord("workspace-1", "NEEDLE", "corrupt-chunk"));
    database.connection.prepare("UPDATE retained_source_chunks SET body = ? WHERE root_id = ?")
      .run(Buffer.from("FORGED"), record.record_id);
    database.connection.pragma("query_only = ON");
    const page = reader.hydrate("workspace-1", sourceRecallTarget({ workspace_id: "workspace-1", root_kind: "source_record",
      root_id: record.record_id, source_version: record.source_version, content_digest: record.content_digest,
      evidence_object_id: null }), 64, 0, 16384);
    expect(page.unavailable).toBe(true);
    expect(page.row).toBeNull();
  });

  it("enforces the physical byte grain for a stored chunk regardless of SQLite value affinity", () => {
    const { database, records } = fixture();
    const record = records.insert(hashedRecord("workspace-1", "NEEDLE", "wrong-chunk-type"));
    expect(() => database.connection.prepare("UPDATE retained_source_chunks SET body = ? WHERE root_id = ?")
      .run("😀".repeat(4096), record.record_id)).toThrow();
  });

  it.each(["source_record", "evidence_capsule"] as const)(
    "cannot turn retained %s content into an empty source through a corrupt derived length", async (kind) => {
      const { database, records, capsules, reader } = fixture();
      if (kind === "source_record") records.insert(hashedRecord("workspace-1", "NEEDLE", "corrupt-length"));
      else await createCapsule(capsules, "NEEDLE");
      const row = reader.page({ workspaceId: "workspace-1", limit: 8, nativeLimit: 8,
        byteLimit: 64, nativeByteLimit: 65536, afterCursor: null }).rows[0]!;
      const table = kind === "source_record" ? "source_records" : "evidence_capsules";
      database.connection.prepare(`UPDATE ${table} SET retained_content_bytes = 0`).run();
      database.connection.pragma("query_only = ON");
      const page = reader.hydrate("workspace-1", sourceRecallTarget({ workspace_id: "workspace-1", root_kind: kind,
        root_id: row.root_id, source_version: row.revision, content_digest: row.digest,
        evidence_object_id: row.evidence_object_id }), 64, 0, 16384);
      expect(page.row === null || page.row.content === "NEEDLE").toBe(true);
      if (page.row === null) expect(page.unavailable).toBe(true);
    }
  );

  it("stops seed observation immediately when a native source read is resource-limited without advancing the cursor", () => {
    const { records, reader } = fixture();
    const targets = [0, 1, 2].map((index) => {
      const record = records.insert(hashedRecord("workspace-1", `NEEDLE ${"x".repeat(3_500)}`, `limited-${index}`));
      return sourceRecallTarget({
        workspace_id: "workspace-1",
        root_kind: "source_record",
        root_id: record.record_id,
        source_version: record.source_version,
        content_digest: record.content_digest,
        evidence_object_id: null
      });
    });
    let hydrateCalls = 0;
    const interpretation: QueryInterpretation = {
      ...query(),
      view: { ...query().view, enumeration_policy: "native_query" }
    };
    const state = observeField(interpretation, {
      workspace_id: "workspace-1",
      query_text: "NEEDLE",
      as_of: "2026-09-10T00:00:00.000Z",
      authorized_scopes: null,
      // Leave enough memory for 1 source read (~4 KiB chunk + metadata) plus a positive
      // remainder below RETAINED_SOURCE_READ_RESERVATION (12 KiB) so the second root is resource-limited.
      budget: { ...defaultBudget(), memory_bytes: 28_000, min_envelope: 4_096 },
      readers: {
        sourceRootMetadataByteLimit: 8192,
        sourceRootChunkByteLimit: 4096,
        nominateSources: () => ({
          result: {
            policy: "source-index-interleaved-prefix.v1",
            navigation_digest: SNAPSHOT_ID,
            completion: "complete",
            nominations: [],
            accounting: {
              attempted: targets.length, admitted: targets.length, duplicate: 0, rejected: 0,
              scope_denied: 0, native_unknown: 0, resource_refused: 0, stale: 0, nomination_limit: 0
            },
            lexical: { completion: "complete", index_coverage: "partial", reason: null, limitations: [], tokenization: null },
            vector: {
              completion: "not_run", state: null, reason: null, inspected_windows: 0, invalid_windows: 0,
              validation: "not_run", ranking: "exact_over_inspected_subset",
              input: { status: "unavailable", reason: "test" }
            },
            resources: { work: 1, memory_bytes: 0, native_bytes: 0, sql_internal_work: "unknown" },
            resource_refusals: [],
            limitations: []
          },
          witness: [],
          admitted_roots: targets,
          retained_bytes: 0,
          charged_by_caller: true
        }),
        sourceRoot: ({ rootId, revision, digest, byteLimit = 65536, offset = 0, nativeByteLimit, workLimit }) => {
          hydrateCalls += 1;
          const target = targets.find((item) => item.root_id === rootId)!;
          const page = reader.hydrate("workspace-1", { ...target, source_version: revision!, content_digest: digest! },
            byteLimit, offset, nativeByteLimit, workLimit);
          return { ...page, row: page.row === null ? null : toSourceRootObserverRow(page.row) };
        }
      }
    });
    expect(state.last_observer_status).toBe("interrupted");
    expect(hydrateCalls).toBeLessThanOrEqual(targets.length);
  });

  it("gives a runnable memory lane its turn in mixed seed when the source lane stalls", () => {
    let sourceCalls = 0;
    let lexicalCalls = 0;
    const interpretation: QueryInterpretation = {
      schema_version: 1,
      query_id: "mixed-seed-lane-turn",
      snapshot_id: SNAPSHOT_ID,
      status: "resolved",
      program: { schema_version: 1, kind: "epsilon" },
      view: { ...defaultView(), result_kind_view: "mixed", enumeration_policy: "native_query" },
      holes: [],
      hypotheses: []
    };
    const state = observeField(interpretation, {
      workspace_id: "workspace-1",
      query_text: "NEEDLE",
      as_of: "2026-09-10T00:00:00.000Z",
      authorized_scopes: null,
      budget: { ...defaultBudget(), work_units: 1_000, finalization_reserve: 10 },
      readers: {
        sourceRoots: (input) => {
          sourceCalls += 1;
          return {
            rows: [], rowsRead: 0, nativeVisits: input.workLimit ?? 32, nativeWork: input.workLimit ?? 32,
            nativeBytes: 0, bytesRead: 0, truncated: true, resourceLimited: true, committedThrough: input.afterCursor
          };
        },
        lexical: (input) => {
          lexicalCalls += 1;
          if (input.afterObjectId !== null) {
            return { ids: [], nativeVisits: 0, nativeBytes: 0, rowsRead: 0, bytesRead: 0, truncated: false, committedThrough: input.afterObjectId };
          }
          return { ids: ["mem-1"], nativeVisits: 1, nativeBytes: 16, rowsRead: 1, bytesRead: 16, truncated: false, committedThrough: "mem-1" };
        },
        source: ({ objectId }) => ({
          row: { object_id: objectId, sourceRevision: "rev-1", lifecycle_state: "active", scope_class: "project" },
          rowsRead: 1, bytesRead: 32, unavailable: false
        })
      }
    });
    expect(lexicalCalls).toBeGreaterThanOrEqual(1);
    expect(sourceCalls).toBeLessThanOrEqual(4);
    expect(state.observations.some((row) => row.object_id === "mem-1")).toBe(true);
    expect(state.last_observer_status).toBe("interrupted");
  });

  it("lets independent stored measurement finish when seed observation stalls immediately", () => {
    let embeddingEnumerations = 0;
    const interpretation: QueryInterpretation = {
      schema_version: 1,
      query_id: "stalled-seed-measurement",
      snapshot_id: SNAPSHOT_ID,
      status: "resolved",
      program: { schema_version: 1, kind: "epsilon" },
      view: { ...defaultView(), result_kind_view: "source_only", enumeration_policy: "native_query" },
      holes: [],
      hypotheses: [],
      interpretation_proposal: {
        schema_version: 1,
        original_query_digest: SNAPSHOT_ID,
        producer_id: "alaya.query.proposal.core.v1",
        stored_cosine_admission: {
          registry_version: "stored.cosine.admission.v1",
          join: "any",
          obligations: [{
            obligation_id: "ob-1",
            producer_id: "stored.cosine.pair.v1",
            provider_kind: "local",
            model_id: "model-1",
            schema_version: 1,
            dimensions: 2,
            domain: "cosine.unit.v1",
            normalization: "l2.dot.v1",
            raw_threshold: 0,
            transfer_id: "policy.cosine.linear.milligrade.v1",
            transfer_version: "1",
            policy_defined: true
          }]
        }
      }
    };
    const state = observeField(interpretation, {
      workspace_id: "workspace-1",
      query_text: "NEEDLE",
      as_of: "2026-09-10T00:00:00.000Z",
      authorized_scopes: null,
      budget: { ...defaultBudget(), work_units: 10_000, finalization_reserve: 10 },
      readers: {
        sourceRoots: (input) => ({
          rows: [], rowsRead: 0, nativeVisits: 1, nativeBytes: 0, bytesRead: 0,
          truncated: true, resourceLimited: true, committedThrough: input.afterCursor
        }),
        embeddingIds: () => {
          embeddingEnumerations += 1;
          return { objectIds: [], rowVisits: 0, metadataUtf8Bytes: 0, truncated: false, committedThrough: null };
        },
        measureStoredPair: () => ({
          object: null, query: null, objectStatus: "missing", queryStatus: "missing", rowVisits: 0, bytesRead: 0
        })
      }
    });
    expect(embeddingEnumerations).toBe(1);
    expect(state.residuals.find((region) => region.kind === "binding")?.status).toBe("unknown");
    expect(state.last_observer_status).toBe("interrupted");
  });

  it("preserves interrupted status on an immediate round-zero seed stall after frontier refresh", () => {
    let sourceCalls = 0;
    const interpretation: QueryInterpretation = {
      ...query(),
      view: { ...query().view, enumeration_policy: "native_query" }
    };
    const state = observeField(interpretation, {
      workspace_id: "workspace-1",
      query_text: "NEEDLE",
      as_of: "2026-09-10T00:00:00.000Z",
      authorized_scopes: null,
      budget: { ...defaultBudget(), work_units: 1_000, finalization_reserve: 10 },
      readers: {
        sourceRoots: (input) => {
          sourceCalls += 1;
          return {
            rows: [], rowsRead: 0, nativeVisits: 1, nativeBytes: 0, bytesRead: 0,
            truncated: true, resourceLimited: true, committedThrough: input.afterCursor
          };
        }
      }
    });
    expect(sourceCalls).toBe(1);
    expect(state.last_observer_status).toBe("interrupted");
  });

  it("keeps the memory lane cursor clean when lexical hydration is refused in mixed seed", () => {
    const seenAfterObjectIds: (string | null)[] = [];
    const interpretation: QueryInterpretation = {
      schema_version: 1,
      query_id: "mixed-refused-lexical-cursor",
      snapshot_id: SNAPSHOT_ID,
      status: "resolved",
      program: { schema_version: 1, kind: "epsilon" },
      view: { ...defaultView(), result_kind_view: "mixed", enumeration_policy: "native_query" },
      holes: [],
      hypotheses: []
    };
    const state = observeField(interpretation, {
      workspace_id: "workspace-1",
      query_text: "NEEDLE",
      as_of: "2026-09-10T00:00:00.000Z",
      authorized_scopes: null,
      budget: { ...defaultBudget(), work_units: 1_000, finalization_reserve: 10 },
      readers: {
        sourceRoots: (input) => ({
          rows: [], rowsRead: 0, nativeVisits: 1, nativeBytes: 0, bytesRead: 0,
          truncated: true, resourceLimited: true, committedThrough: input.afterCursor
        }),
        lexical: (input) => {
          seenAfterObjectIds.push(input.afterObjectId);
          return {
            ids: ["mem-1"], nativeVisits: 1, nativeBytes: 16, rowsRead: 1, bytesRead: 16,
            truncated: true, committedThrough: "mem-1"
          };
        },
        source: () => ({
          row: null, rowsRead: 0, bytesRead: 0, unavailable: false, resourceLimited: true
        })
      }
    });
    expect(seenAfterObjectIds.length).toBeLessThanOrEqual(3);
    expect(seenAfterObjectIds.every((id) => id === null)).toBe(true);
    expect(JSON.parse(state.resume_cursors.seed!.slice(2)).memory).toBeNull();
    expect(state.last_observer_status).toBe("interrupted");
  });

  it("preserves interrupted status when a mixed seed stalls on the final observation round", () => {
    let sourceRounds = 0;
    const interpretation: QueryInterpretation = {
      schema_version: 1,
      query_id: "final-round-mixed-stall",
      snapshot_id: SNAPSHOT_ID,
      status: "resolved",
      program: { schema_version: 1, kind: "epsilon" },
      view: { ...defaultView(), result_kind_view: "mixed", enumeration_policy: "native_query" },
      holes: [],
      hypotheses: []
    };
    const state = observeField(interpretation, {
      workspace_id: "workspace-1",
      query_text: "NEEDLE",
      as_of: "2026-09-10T00:00:00.000Z",
      authorized_scopes: null,
      budget: { ...defaultBudget(), work_units: 1_000_000, finalization_reserve: 10 },
      readers: {
        sourceRoots: (input) => {
          sourceRounds += 1;
          if (sourceRounds <= 4_095) {
            return {
              rows: [], rowsRead: 0, nativeVisits: 1, nativeBytes: 0, bytesRead: 0,
              truncated: true, resourceLimited: false, committedThrough: `r:${sourceRounds}`
            };
          }
          return {
            rows: [], rowsRead: 0, nativeVisits: 1, nativeBytes: 0, bytesRead: 0,
            truncated: true, resourceLimited: true, committedThrough: input.afterCursor
          };
        },
        lexical: (input) => ({
          ids: [], nativeVisits: 0, nativeBytes: 0, rowsRead: 0, bytesRead: 0,
          truncated: false, committedThrough: input.afterObjectId
        })
      }
    });
    expect(JSON.parse(state.resume_cursors.seed!.slice(2)).source).toBe("r:4095");
    expect(state.last_observer_status).toBe("interrupted");
  });

  it("does not retry refused memory hydration in memory_only view when sourceRoots is installed", () => {
    let lexicalCalls = 0;
    let hydrateCalls = 0;
    let sourceRootCalls = 0;
    const interpretation: QueryInterpretation = {
      schema_version: 1,
      query_id: "memory-only-refused-hydration",
      snapshot_id: SNAPSHOT_ID,
      status: "resolved",
      program: { schema_version: 1, kind: "epsilon" },
      view: { ...defaultView(), result_kind_view: "memory_only", enumeration_policy: "native_query" },
      holes: [],
      hypotheses: []
    };
    const state = observeField(interpretation, {
      workspace_id: "workspace-1",
      query_text: "NEEDLE",
      as_of: "2026-09-10T00:00:00.000Z",
      authorized_scopes: null,
      budget: { ...defaultBudget(), work_units: 1_000, finalization_reserve: 10 },
      readers: {
        sourceRoots: (input) => {
          sourceRootCalls += 1;
          return {
            rows: [], rowsRead: 0, nativeVisits: 1, nativeBytes: 0, bytesRead: 0,
            truncated: false, committedThrough: input.afterCursor
          };
        },
        lexical: () => {
          lexicalCalls += 1;
          return {
            ids: ["mem-1"], nativeVisits: 1, nativeBytes: 16, rowsRead: 1, bytesRead: 16,
            truncated: true, committedThrough: "mem-1"
          };
        },
        source: () => {
          hydrateCalls += 1;
          return { row: null, rowsRead: 0, bytesRead: 0, unavailable: false, resourceLimited: true };
        }
      }
    });
    expect(sourceRootCalls).toBe(0);
    expect(lexicalCalls).toBe(1);
    expect(hydrateCalls).toBe(1);
    expect(state.last_observer_status).toBe("interrupted");
  });
});
