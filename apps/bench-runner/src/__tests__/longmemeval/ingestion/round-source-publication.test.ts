import { afterAll, afterEach, expect, it, vi } from "vitest";
const isolation = await vi.hoisted(async () => { const guard = "../../support/source-import-boundary.mjs"; return import(guard); });
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fieldContractSha256 } from "@do-soul/alaya-core";
import { HOST_SESSION_CONTRACT, SoulOpenPointerResponseSchema, hostSessionContainerKey, hostSessionRoundSourceId } from "@do-soul/alaya-protocol";
import { renderOfficialApiSourceCorpus } from "@do-soul/alaya-soul";
import {
  openReadOnlyDatabase,
  SqliteEvidenceCapsuleRepo,
  SqliteFieldSourceRecordRepo,
  SqliteFieldSourceSpanRepo,
  SqliteRelationRecallReader,
  SqliteSourceRootRecallReader
} from "@do-soul/alaya-storage";
import { createMcpMemoryToolHandler } from "../../../../../core-daemon/src/mcp-memory/tool/tool-handler.js";
import { createDeps } from "../../../../../core-daemon/src/__tests__/mcp-memory/tool/mcp-memory-tool-handler-fixture.js";
import * as datasetOwner from "../../../datasets/longmemeval/ingestion/fetch.js";
import { longMemEvalSessionContainer } from "../../../datasets/longmemeval/ingestion/host-session-import.js";
import * as daemonOwner from "../../../harness/daemon.js";
import { settleActiveBenchDaemonTasks } from "../../../harness/daemon-task.js";
import { censusCompleteSourceRecords } from "../../../runs/snapshot/source-records/census.js";
import { publishSourceSemanticSnapshot } from "../../../runs/snapshot/source-records/publish.js";
import { hashRegularFileNoFollow } from "../../../runs/snapshot/bound-file.js";
import { createTestLongMemEvalDatasetAuthority } from "./test-dataset-authority.js";

const roots: string[] = [];
const evidence = process.env.SOURCE_PUBLICATION_TEST_ROOT;
const savedStatementMap = process.env.STATEMENT_MAP;
afterEach(async () => {
  if (savedStatementMap === undefined) delete process.env.STATEMENT_MAP; else process.env.STATEMENT_MAP = savedStatementMap;
  vi.restoreAllMocks(); await settleActiveBenchDaemonTasks();
  if (evidence === undefined) for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
afterAll(() => {
  const receipt = isolation.receipt(); isolation.restore();
  expect(receipt.credential_file_violations).toEqual([]);
  expect(receipt.operations.filter((row: { blocked?: boolean }) => row.blocked)).toEqual([]);
  if (evidence !== undefined) writeFileSync(join(evidence, "guard-receipt.json"), JSON.stringify(receipt, null, 2));
});
function fixture() {
  const questions = [{ question_id: "authored-round", question_type: "single-session-user", question: "An unused authored query",
    answer: "unused authored label", question_date: "2023/09/13 (Wed) 00:00", answer_session_ids: [],
    haystack_session_ids: ["repeated-label", "repeated-label"], haystack_dates: ["2023/09/11 (Mon) 00:00", "2023/09/12 (Tue) 00:00"],
    haystack_sessions: [[{ role: "user", content: "  café\r\n雪  " }, { role: " Assistant ", content: "User: quoted\nAssistant: still quoted" }],
      [{ role: "assistant", content: "Another retained message." }]] }];
  const sha256 = "a".repeat(64);
  const loaded: datasetOwner.LoadedLongMemEvalDatasetWindow = { questions, sha256, datasetQuestionCount: 1,
    sourcePath: "authored-fixture", checksumSource: "authored-fixture", promotionAuthority: createTestLongMemEvalDatasetAuthority({
      datasetSha256: sha256, questionInputs: questions, assignments: [{ question_id: "authored-round", dataset_cohort: "answerable" }] }) };
  if (evidence !== undefined) mkdirSync(evidence, { recursive: true });
  const root = mkdtempSync(join(evidence ?? tmpdir(), "round-publication-")); roots.push(root);
  const population = { name: "longmemeval_s", dataDir: root, pinnedMetaRoot: root, questionWindow: { offset: 0, limit: 1 },
    model: "gemini-3.1-flash-lite", requestProfile: "gemini-3.1-minimal-v1" as const, cacheRoots: [] };
  const publish = (name: string, recordedAt: string, sourceLimits?: { maxSources: number; maxContentBytes: number }) =>
    publishSourceSemanticSnapshot({ snapshotPath: join(root, `${name}.sqlite`), dataDirRoot: join(root, name),
      workspaceId: "authored-round-workspace", runId: "authored-round-run", populations: [population],
      producerCommit: "a".repeat(40), recordedAt,
      importEffects: { configDirectoryRoot: root, sqliteWriteQueue: "disabled", embeddingStartupProbe: "omit", gardenCompute: "disabled" }, ...(sourceLimits === undefined ? {} : { sourceLimits }) });
  return { root, loaded, population, publish };
}

function readRoots(snapshotPath: string, workspaceId: string, sources: readonly { record_id?: string; source_version: string; content_digest: string }[]) {
  const db = openReadOnlyDatabase(snapshotPath);
  try {
    const records = new SqliteFieldSourceRecordRepo(db, fieldContractSha256), spans = new SqliteFieldSourceSpanRepo(db, fieldContractSha256);
    return { messageSpans: spans.listByWorkspace(workspaceId).filter(row => row.purpose === "message").length,
      roots: sources.map(source => ({ row: records.findById(workspaceId, source.record_id!)!,
        inventory: records.readHostInventory({ workspaceId, recordId: source.record_id!, sourceVersion: source.source_version,
          contentDigest: source.content_digest, authorizedScopes: ["project"], nativeByteLimit: 131072, workLimit: 262144,
          memoryLimit: 262144 }) })) };
  } finally { db.close({ optimize: false }); }
}

it("publishes each session's rounds through the host-session capture owner into sealed SQLite", async () => {
  const f = fixture(); vi.spyOn(datasetOwner, "loadDatasetWindowWithIdentity").mockResolvedValue(f.loaded);
  const census = await censusCompleteSourceRecords({ population: f.population.name, dataDir: f.root, pinnedMetaRoot: f.root });
  const keys = [0, 1].map(session => hostSessionContainerKey(longMemEvalSessionContainer("authored-round", session), fieldContractSha256));
  expect(census.records.map(row => [row.source_id, row.source_version, row.session_index, row.round_index])).toEqual([
    [hostSessionRoundSourceId(keys[0]!, 0), HOST_SESSION_CONTRACT, 0, 0], [hostSessionRoundSourceId(keys[1]!, 0), HOST_SESSION_CONTRACT, 1, 0]]);
  // The owner's canonical body is the renderer's, byte for byte.
  expect(census.records[0]!.content_bytes).toBe(renderOfficialApiSourceCorpus("", f.loaded.questions[0]!.haystack_sessions[0]!).content);
  expect(census.host_sessions.requests.map(request => [request.container.id, request.messages.length, request.closes_tail]))
    .toEqual([["authored-round:s0", 2, true], ["authored-round:s1", 1, true]]);
  const report = await f.publish("structured", "2026-09-14T00:00:00.000Z", { maxSources: 2,
    maxContentBytes: census.records.reduce((n, row) => n + Buffer.byteLength(row.content_bytes, "utf8"), 0) });
  expect(report).toMatchObject({ census_count: 2, admitted_count: 2, rejected_count: 0, published_count: 0 });
  expect(hashRegularFileNoFollow(report.snapshot_path)).toBe(report.db_sha256);
  expect(report.sources.map(row => row.source_id)).toEqual(census.records.map(row => row.source_id));
  const sealed = readRoots(report.snapshot_path, report.workspace_id, report.sources);
  expect(sealed.messageSpans).toBe(3);
  for (const [index, { row, inventory }] of sealed.roots.entries()) {
    const source = census.records[index]!;
    expect(row).toMatchObject({ source_id: source.source_id, source_version: HOST_SESSION_CONTRACT, source_body: source.content_bytes,
      event_time: source.source_observed_at, recorded_at: "2026-09-14T00:00:00.000Z" });
    expect(inventory.status).toBe("captured");
    expect(inventory.inventory!.issuer).toMatchObject({ producer: "longmemeval-structured-source", basis: "pinned_dataset",
      namespace: `longmemeval:${"a".repeat(64)}` });
  }
  const first = sealed.roots[0]!.inventory.inventory!;
  expect(sealed.roots[0]!.row.source_body).toBe("User: café 雪\nAssistant: User: quoted Assistant: still quoted");
  expect(first.occurrences.map(row => [row.occurrence_id, row.role, row.upstream_position])).toEqual([
    ["authored-round:s0:m0", "user", 0], ["authored-round:s0:m1", "assistant", 1]]);
  expect(first.occurrences.map(row => row.utf8_span)).toEqual([[6, 15], [27, 63]]);
  expect(first.occurrences.every(row => row.container_ref?.id === "authored-round:s0" && row.completeness === "complete" &&
    row.host_reported_at === "2023-09-11T00:00:00.000Z")).toBe(true);
  const operations = isolation.receipt().operations;
  const created = operations.filter((row: { operation: string }) => row.operation === "worker.create.allowed");
  const closed = operations.filter((row: { operation: string }) => row.operation === "worker.exit");
  expect(closed.map((row: { worker_id: number }) => row.worker_id)).toEqual(created.map((row: { worker_id: number }) => row.worker_id));
  if (evidence !== undefined) console.log(`Authored structured publication: ${report.snapshot_path}.publication.json`);
});

it("captures an unverified dataset copy as an ordinary host session, never with dataset authority", async () => {
  const f = fixture();
  vi.spyOn(datasetOwner, "loadDatasetWindowWithIdentity").mockResolvedValue({ ...f.loaded, promotionAuthority: null });
  const report = await f.publish("unverified", "2026-09-14T00:00:00.000Z");
  expect(report).toMatchObject({ census_count: 2, admitted_count: 2, rejected_count: 0 });
  for (const { inventory } of readRoots(report.snapshot_path, report.workspace_id, report.sources).roots) {
    expect(inventory.inventory!.issuer).toMatchObject({ producer: "longmemeval-unverified-source", basis: "host_session",
      namespace: `longmemeval-unverified:${"a".repeat(64)}` });
  }
});

it("refuses source/byte overruns before daemon startup", async () => {
  const f = fixture(); vi.spyOn(datasetOwner, "loadDatasetWindowWithIdentity").mockResolvedValue(f.loaded);
  const start = vi.spyOn(daemonOwner, "startBenchDaemon");
  for (const sourceLimits of [{ maxSources: 1, maxContentBytes: 10000 }, { maxSources: 2, maxContentBytes: 1 }])
    await expect(f.publish("bounded", "2026-09-14T00:00:00.000Z", sourceLimits)).rejects.toThrow(/source\/byte limits/);
  expect(start).not.toHaveBeenCalled(); expect(existsSync(join(f.root, "bounded.sqlite"))).toBe(false);
});

it("publishes multi-round LongMemEval structural edges and statements at interpretation_clock so soul.open_pointer adjacent_turns: 1 works", { timeout: 30_000 }, async () => {
  const interpretationClock = "2023-09-13T09:00:00.000Z";
  const questions = [{
    question_id: "multi-round-adj",
    question_type: "single-session-user",
    question: "Which round sits in the middle?",
    answer: "Round one",
    question_date: "2023/09/13 (Wed) 09:00",
    answer_session_ids: ["s0"],
    haystack_session_ids: ["s0"],
    haystack_dates: ["2023/09/11 (Mon) 08:30"],
    haystack_sessions: [[
      { role: "user", content: "Round zero question." }, { role: "assistant", content: "Round zero answer." },
      { role: "user", content: "Round one question." }, { role: "assistant", content: "Round one answer." },
      { role: "user", content: "Round two question." }, { role: "assistant", content: "Round two answer." }
    ]]
  }];
  const sha256 = "c".repeat(64);
  const loaded: datasetOwner.LoadedLongMemEvalDatasetWindow = {
    questions, sha256, datasetQuestionCount: 1, sourcePath: "authored-multi-round", checksumSource: "authored-multi-round",
    promotionAuthority: createTestLongMemEvalDatasetAuthority({
      datasetSha256: sha256, questionInputs: questions, assignments: [{ question_id: "multi-round-adj", dataset_cohort: "answerable" }]
    })
  };
  vi.spyOn(datasetOwner, "loadDatasetWindowWithIdentity").mockResolvedValue(loaded);
  const root = mkdtempSync(join(evidence ?? tmpdir(), "multi-round-adj-")); roots.push(root);
  const snapshotPath = join(root, "source.sqlite");
  const workspaceId = "harness-multi-round-adj";
  const publication = await publishSourceSemanticSnapshot({
    snapshotPath, dataDirRoot: join(root, "publish"), workspaceId, runId: workspaceId,
    populations: [{ name: "longmemeval_s", dataDir: root, pinnedMetaRoot: root, questionWindow: { offset: 0, limit: 1 },
      model: "gemini-3.1-flash-lite", requestProfile: "gemini-3.1-minimal-v1", cacheRoots: [] }],
    producerCommit: "a".repeat(40), recordedAt: interpretationClock,
    importEffects: { configDirectoryRoot: root, sqliteWriteQueue: "disabled", embeddingStartupProbe: "omit", gardenCompute: "disabled" }
  });
  expect(publication).toMatchObject({ census_count: 3, admitted_count: 3, rejected_count: 0 });

  const cache = join(root, "stmt.json"), map = join(root, "session-map.jsonl");
  writeFileSync(cache, JSON.stringify({
    raw_json: JSON.stringify({ messages: [{ message_id: "cached-r1",
      statements: [{ text: "The user asked round one.", relation: "life" }] }] }),
    source_statement: { request: { messages: [{ message_id: "cached-r1", role: "user", text: "Round one question." }] } }
  }));
  writeFileSync(map, JSON.stringify({ question_id: "multi-round-adj", session_index: 0, cache_file: cache }) + "\n");
  process.env.STATEMENT_MAP = map;
  const script = fileURLToPath(new URL("../../../../scripts/recall-statement-keys.mjs", import.meta.url));
  const { publishStatementKeys } = await import(pathToFileURL(script).href);
  expect(await publishStatementKeys({ snapshot: snapshotPath, workspace: workspaceId, question: questions[0]!,
    publication, recordedAt: interpretationClock })).toMatchObject({ status: "published", rounds: 3, statements: 1, rejections: [] });

  const db = openReadOnlyDatabase(snapshotPath);
  try {
    const assertions = db.connection.prepare(
      `SELECT relation_kind, admitted_at FROM relation_assertions WHERE workspace_id = ? ORDER BY relation_kind, assertion_id`
    ).all(workspaceId) as Array<{ relation_kind: string; admitted_at: string }>;
    expect(assertions).toHaveLength(4);
    expect(assertions.filter(r => r.relation_kind === "next_round_in_session")).toHaveLength(2);
    expect(assertions.filter(r => r.relation_kind === "prev_round_in_session")).toHaveLength(2);
    expect(assertions.every(r => r.admitted_at <= interpretationClock && r.admitted_at === interpretationClock)).toBe(true);
    expect(assertions.filter(r => r.admitted_at > interpretationClock)).toHaveLength(0);

    const capsules = db.connection.prepare(`SELECT created_at, updated_at FROM evidence_capsules WHERE workspace_id = ?`)
      .all(workspaceId) as Array<{ created_at: string; updated_at: string }>;
    const memories = db.connection.prepare(`SELECT created_at, updated_at FROM memory_entries WHERE workspace_id = ?`)
      .all(workspaceId) as Array<{ created_at: string; updated_at: string }>;
    expect(capsules).toEqual([{ created_at: interpretationClock, updated_at: interpretationClock }]);
    expect(memories).toEqual([{ created_at: interpretationClock, updated_at: interpretationClock }]);

    const records = new SqliteFieldSourceRecordRepo(db, fieldContractSha256);
    const middle = publication.sources[1]!;
    const middleRow = records.findById(workspaceId, middle.record_id!)!;
    const fieldSource = new SqliteSourceRootRecallReader(records, new SqliteEvidenceCapsuleRepo(db), new SqliteRelationRecallReader(db));
    const handler = createMcpMemoryToolHandler({ ...createDeps(), now: () => interpretationClock, fieldSource });
    const opened = await handler.call({
      toolName: "soul.open_pointer",
      arguments: {
        source_target: {
          root_kind: "source_record", root_id: middleRow.record_id, source_version: middleRow.source_version,
          content_digest: middleRow.content_digest, evidence_object_id: middleRow.evidence_object_id
        },
        adjacent_turns: 1
      },
      context: { workspaceId, runId: workspaceId, agentTarget: "codex", sessionId: "test-adj" }
    });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const parsed = SoulOpenPointerResponseSchema.parse(opened.output);
    expect(parsed.adjacent_context?.map(turn => [turn.relation, turn.step, turn.content])).toEqual([
      ["prev_round_in_session", 1, "User: Round zero question.\nAssistant: Round zero answer."],
      ["next_round_in_session", 1, "User: Round two question.\nAssistant: Round two answer."]
    ]);
  } finally {
    db.close({ optimize: false });
  }
});
