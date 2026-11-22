import { afterAll, afterEach, expect, it, vi } from "vitest";
const boundary = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary({ ownedTemporaryFixtures: true });
});
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalOnnxEmbeddingClient, fieldContractSha256 } from "@do-soul/alaya-core";
import { SoulMemorySearchResponseSchema, SoulOpenPointerResponseSchema, sourceIndexProfileId } from "@do-soul/alaya-protocol";
import { openReadOnlyDatabase } from "@do-soul/alaya-storage";
import { callMcpTool } from "../../harness/daemon/runtime/daemon-mcp-support.js";
import { hashRegularFileNoFollow, sha256Buffer } from "../../runs/snapshot/bound-file.js";
import { withSemanticChainDaemon } from "../../runs/recall-measurement/contract.js";
import { buildOrdinaryRecallRequest } from "../../runs/recall-measurement/ordinary/ordinary-entry-contract.js";
import { evaluateLocomoSnapshots } from "../../datasets/locomo/native/evaluate.js";
import { loadNativeLocomo, locomoStatementWorkset, parseLocomoSessionDateTime } from "../../datasets/locomo/native/host-session-import.js";
import { prepareLocomoSnapshots, readLocomoRoots } from "../../datasets/locomo/native/snapshot.js";
import { loadLocomoStatementOverlay } from "../../datasets/locomo/native/statement-overlay.js";
import { configuration } from "../../../../../packages/storage/src/__tests__/repos/source-index/source-index-fixture.js";

const directories: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true });
});
afterAll(() => {
  boundary.restore();
  expect(boundary.violations).toEqual([]);
});

it.each([
  ["1:56 pm on 8 May, 2023", "2023-05-08T13:56:00.000Z"],
  ["12:03 am on 29 February, 2024", "2024-02-29T00:03:00.000Z"],
  ["12:00 pm on 31 December, 2023", "2023-12-31T12:00:00.000Z"]
])("parses %s at the recorded minute", (raw, iso) => {
  expect(parseLocomoSessionDateTime(raw)).toBe(iso);
});

it.each(["2023-05-08T13:56:00Z", "00:26 pm on 8 May, 2023", "2:60 pm on 8 May, 2023",
  "2:30 pm on 29 February, 2023", "3:00 pm on 31 April, 2023", "1:00 pm on 8 Cat, 2023",
  "1:56 pm on 8 May, 2023 UTC", "1:56 pm on 8 May, 2023\n"])("rejects unbound timestamp %j", raw => {
  expect(() => parseLocomoSessionDateTime(raw)).toThrow(/LoCoMo session/u);
});

function seedFixture() {
  const root = mkdtempSync(join(tmpdir(), "locomo-native-"));
  directories.push(root);
  const extra = Array.from({ length: 20 }, (_, index) => ({ speaker: index % 2 === 0 ? "Avery" : "Jules",
    dia_id: `D8:${index + 20}`, text: `Lapwing field observation ${index}. The morning trip was bright and clear.` }));
  const sample = { sample_id: "conv-fixture", conversation: { speaker_a: "Avery", speaker_b: "Jules",
    session_8_date_time: "1:56 pm on 8 May, 2023", session_8: [
      { speaker: "Avery", dia_id: "D8:6", text: "Look at the lapwing photo.", blip_caption: "a lapwing with a purple crest",
        query: "lapwing at dusk" }, ...extra
    ], session_9_date_time: "3:40 pm on 9 May, 2023", session_9: [
      { speaker: "Jules", dia_id: "D9:17", text: "The lapwing photo was taken at the Wetlands Reserve." }
    ], session_10_date_time: "3:40 pm on 19 May, 2023" }, qa: [
    { question: "Where and what color was the lapwing photo?", category: 2, evidence: ["D8:6; D9:17"], answer: "Purple, Wetlands Reserve" },
    { question: "How many trips were there?", category: 3, evidence: [], answer: "Two" },
    { question: "When did they photograph a lion?", category: 5, evidence: ["D8:6"] },
    { question: "Did they see a bald eagle?", category: 5, evidence: ["D9:17"], answer: "No" }
  ] };
  const raw = Buffer.from(JSON.stringify([sample]));
  writeFileSync(join(root, "locomo10.json"), raw);
  writeFileSync(join(root, "locomo10.meta.json"), JSON.stringify({ sha256: sha256Buffer(raw), conversation_count: 1,
    dialogue_total: 22, qa_total: sample.qa.length }));
  return { root, datasetOptions: { dataDir: root, pinnedMetaRoot: root } };
}

function bindHashEmbeddings() {
  vi.spyOn(LocalOnnxEmbeddingClient.prototype, "bindSourceEmbedding").mockImplementation(async options => {
    const profile = configuration({ provider_kind: "local_onnx", model_id: "fixture-local-model",
      max_input_tokens: 512, window_bytes: options.window_bytes, windowing: options.windowing ?? "utf8-byte-windows.v1" }).profile;
    return { status: "ready", profile, profile_id: sourceIndexProfileId(profile, fieldContractSha256),
      embedInputs: async inputs => inputs.map(input => {
        const digest = fieldContractSha256(input.text);
        const scalar = Number.parseInt(digest.slice(0, 2), 16) * Math.PI / 255;
        return { status: "embedded", input_id: input.input_id, input_digest: `sha256:${digest}`,
          token_count: 4, truncated: false, vector: new Float32Array([Math.cos(scalar), Math.sin(scalar), 0]) };
      }) };
  });
}

it("binds statement chunks to the pinned source and refuses changed cache requests", async () => {
  const { root, datasetOptions } = seedFixture();
  const dataset = await loadNativeLocomo(datasetOptions);
  const workset = locomoStatementWorkset(dataset);
  expect(workset.map(row => row.session_index)).toEqual([7, 8]);
  const importedMessages = dataset.conversations.flatMap(conversation =>
    conversation.sessions.flatMap(session => session.captures.flatMap(capture => capture.messages)));
  expect(importedMessages.length).toBeGreaterThan(0);
  expect(importedMessages.every(message => message.completeness === "complete"
    && Array.isArray(message.semantic_dependencies) && message.semantic_dependencies.length === 0)).toBe(true);
  const request = workset[0]!.requests[0]!.source;
  expect(request.messages[0]).toMatchObject({ message_id: "D8:6", role: "user", recorded_at: "2023-05-08T13:56:00.000Z",
    text: "Avery: Look at the lapwing photo. [image: a lapwing with a purple crest] [image query: lapwing at dusk]" });
  const map = writeOverlay(root, { ...request, session_id: "wrong-session" });
  expect(() => loadLocomoStatementOverlay(map, dataset)).toThrow(/does not bind one planned request/u);
  writeFileSync(join(root, "locomo10.json"), "[]");
  await expect(loadNativeLocomo(datasetOptions)).rejects.toThrow(/checksum mismatch/u);
});

it("seals host round roots, publishes relation vectors and emits QA inputs from live MCP Recall", async () => {
  const { root, datasetOptions } = seedFixture();
  const dataset = await loadNativeLocomo(datasetOptions);
  const workset = locomoStatementWorkset(dataset);
  const request = workset[0]!.requests[0]!.source;
  const overlay = loadLocomoStatementOverlay(writeOverlay(root, request), dataset);
  bindHashEmbeddings();
  const snapshotRoot = join(root, "snapshots");
  const manifest = await prepareLocomoSnapshots(dataset, { out: snapshotRoot, modelCache: join(root, "model"),
    model: "fixture-local-model", overlay });
  const snapshot = manifest.conversations[0]!;
  expect(snapshot).toMatchObject({ host_rounds: 22, relation_vectors: 1,
    statements: { status: "mapped", matched: 1, incomplete: 0, statements: 1 } });
  expect(snapshot.config.source_index?.index.configuration.profile).toMatchObject({ windowing: "utf8-byte-windows.v1", window_bytes: 504 });
  expect(statSync(snapshot.config.snapshot_path).mode & 0o222).toBe(0);
  assertSnapshotRoots(snapshot.config.snapshot_path, dataset, request);

  const out = join(root, "evaluation");
  const summary = await evaluateLocomoSnapshots(dataset, { manifestPath: join(snapshotRoot, "manifest.json"), out, reader: "end_continuation" });
  expect(summary.groups.cat_3).toMatchObject({ qa_n: 1, retrieval_n: 0, gold_zero_n: 1 });
  expect(summary.groups.cat_5).toMatchObject({ qa_n: 2, retrieval_n: 2 });
  expect(summary.groups.full).toMatchObject({ qa_n: 4, retrieval_n: 3, warm_first_page_ms: { n: 4 },
    metrics: { R32: { any: 3 } } });
  expect(readRows(out, "retrieval.jsonl")[0]).toMatchObject({ evidence: ["D8:6", "D9:17"], missing_dia_ids: [],
    metrics: { page1_complete: { any: true }, msg5: { any: true }, R32: { any: true, all: true } } });
  expect(readRows(out, "retrieval.jsonl")[1]).toMatchObject({ gold_status: "gold_zero", metrics: { msg5: null } });
  const track1 = readRows(out, "track1-qa.jsonl");
  expect(track1[0]).toMatchObject({ questionType: "temporal-reasoning", questionDate: "2023-05-09T15:40:00.000Z",
    pageStatus: "observed", disclosureCodec: "page_delta" });
  expect(track1[0].renderedContext).toContain("Member index:");
  expect(track1[0].renderedContext).toContain("recorded=2023-05-0");
  expect(track1[2]).toMatchObject({ isAbstention: true });
  expect(track1[3]).toMatchObject({ isAbstention: false, goldAnswer: "No" });
  const track2 = readRows(out, "track2-questions.jsonl");
  expect(track2).toHaveLength(8);
  expect(track2.slice(0, 2).map(row => row.caller_capability_profile)).toEqual(["plain_query", "caller_coordinates"]);
  expect(track2[0]).toMatchObject({ snapshot_path: snapshot.config.snapshot_path, snapshot_sha256: snapshot.config.snapshot_sha256,
    query: { original_query: "Where and what color was the lapwing photo?" },
    recall_dispatch_defaults: { result_kind_view: "source_only", source_observed_at: "2023-05-09T15:40:00.000Z" } });

  await withSemanticChainDaemon(snapshot.config, join(root, "pointer-run"), async daemon => {
    const page = SoulMemorySearchResponseSchema.parse(await callMcpTool(daemon.mcpClient, "soul.recall", buildOrdinaryRecallRequest({
      query: "purple crest lapwing photo", scope_class: "project", source_observed_at: snapshot.config.interpretation_clock
    })));
    const photo = page.results.find(row => row.content_preview.includes("purple crest"));
    expect(photo?.target.kind).toBe("source_evidence");
    const member = page.member_index?.[0];
    expect(member).toBeDefined();
    const opened = SoulOpenPointerResponseSchema.parse(await callMcpTool(daemon.mcpClient, "soul.open_pointer", {
      source_target: member!.source_target, start_offset: 0, byte_budget: 4096
    }));
    expect(opened.target).toMatchObject({ kind: "source_evidence", root_id: member!.root_id });
    expect(opened.content.content).toBeTruthy();
  });
  expect(hashRegularFileNoFollow(snapshot.config.snapshot_path)).toBe(snapshot.config.snapshot_sha256);
}, 60_000);

function assertSnapshotRoots(path: string, dataset: Awaited<ReturnType<typeof loadNativeLocomo>>,
  request: ReturnType<typeof locomoStatementWorkset>[number]["requests"][number]["source"]) {
  const { roots } = readLocomoRoots(path, dataset.conversations[0]!);
  expect(roots.size).toBe(22);
  const photo = roots.get("D8:6")!, reserve = roots.get("D9:17")!;
  expect(photo.source_version).toBe("host-session-v1");
  expect(photo.occurrences).toHaveLength(1);
  expect(photo.occurrences[0]).toMatchObject({ semantic_dependencies: [] });
  expect(reserve.occurrences[0]).toMatchObject({ occurrence_id: "D9:17", role: "user",
    host_reported_at: "2023-05-09T15:40:00.000Z", container_ref: { id: "conv-fixture:s9" },
    semantic_dependencies: [] });
  const occurrence = photo.occurrences[0]!;
  expect({ message_id: occurrence.occurrence_id, role: occurrence.role, recorded_at: occurrence.host_reported_at,
    text: Buffer.from(photo.content).subarray(...occurrence.utf8_span).toString("utf8") }).toEqual(request.messages[0]);
  const database = openReadOnlyDatabase(path);
  try {
    expect(database.connection.prepare("SELECT event_time FROM source_records WHERE record_id=?").get(photo.root_id))
      .toEqual({ event_time: "2023-05-08T13:56:00.000Z" });
    expect(database.connection.prepare("SELECT COUNT(*) AS n FROM source_statement_artifacts").get()).toEqual({ n: 1 });
  } finally { database.close({ optimize: false }); }
}

function writeOverlay(root: string, request: ReturnType<typeof locomoStatementWorkset>[number]["requests"][number]["source"]) {
  const raw = { messages: request.messages.map(message => ({ message_id: message.message_id,
    statements: message.message_id === "D8:6" ? [{ text: "The photo depicts a purple crested lapwing.", relation: "lapwing color" }] : [] })) };
  writeFileSync(join(root, "cache.json"), JSON.stringify({ raw_json: JSON.stringify(raw), source_statement: { request } }));
  const map = join(root, "session-map.jsonl");
  writeFileSync(map, JSON.stringify({ question_id: "conv-fixture", session_index: 7, cache_file: "cache.json" }) + "\n");
  return map;
}

function readRows(root: string, name: string) {
  return readFileSync(join(root, name), "utf8").trim().split("\n").map(line => JSON.parse(line));
}
