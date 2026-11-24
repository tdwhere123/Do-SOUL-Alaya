import { afterAll, expect, it, vi } from "vitest";
const isolation = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary({
    descendantPreload: new URL("../../../../../../scripts/test-support/provider-free/provider-free-cli-bootstrap.mjs", import.meta.url).href
  });
});

import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import BetterSqlite3 from "better-sqlite3";
import { encodeIndexResults, encodeRecallPageResponse, fieldContractSha256 } from "@do-soul/alaya-core";
import { closeCachedDatabase, initDatabase } from "@do-soul/alaya-storage";
import { warmCjkSegmentation } from "@do-soul/alaya-cjk-segmentation";
import { hashContentDigest, indexEntryCacheKey } from "@do-soul/alaya-protocol";
import { ordinaryIndexedSnapshot, simulateIndexedQueryPreparation } from "./ordinary-indexed-snapshot.test-support.js";
import { executeOrdinaryRecallEntry } from "../../../runs/recall-measurement/ordinary/ordinary-entry-execution.js";
import type { OrdinaryEntryObservation } from "../../../runs/recall-measurement/ordinary/ordinary-entry-observation.js";
import { observeOrdinaryEntry } from "../../../runs/recall-measurement/ordinary/ordinary-entry-observation.js";

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  try { isolation.assertSafe(true); }
  finally { isolation.restore(); }
  expect(isolation.violations).toEqual([]);
});

it("preserves bound template observations without interpreting missing or truncated capture as abstention", async () => {
  const fixture = await ordinaryIndexedSnapshot(["Project Aster was mentioned."]); roots.push(fixture.root);
  const query = fixture.queries[0]!;
  const observations: OrdinaryEntryObservation[] = [];
  const execution = await executeOrdinaryRecallEntry({ config: fixture.config, root: join(fixture.root, "template-observer"),
    queries: [{ query_key: query.query_key, original_query: query.original_query }] }, (_key, value) => observations.push(value));
  const captured = execution.rows[0]!, observed = observations[0]!;
  const frame = observed.observations.find(item => item.events.some(event => event.kind === "field_nomination"))!;
  const pool = await import(pathToFileURL(fileURLToPath(new URL("../../../../scripts/recall-harness-pool.mjs", import.meta.url))).href);
  const row = { snapshot: fixture.config.snapshot_path, snapshot_sha256: fixture.config.snapshot_sha256,
    workspace: fixture.config.workspace_id };
  const capture = (observation: unknown) => pool.captureRecallPool({ row, query: captured, observation });
  const missing = await capture(observed);
  expect(missing.source_template_restoration).toEqual({ status: "not_observed", events: [] });
  const data = { kind: "source_template_restoration", invocation: "original", index_binding: frame.facts?.binding?.index,
    observation: { status: "unique", inspected_roots: 16, matched_roots: 1, restored: true, authorization: "admitted_prefix",
      match: { source_hole_span: { start_byte: 12, end_byte: 31 }, statement_hole_span: { start_byte: 8, end_byte: 27 } } } };
  const event = { kind: "source_index_acquisition", phase: "nomination", data };
  const withEvent = { ...frame, events: [...frame.events, event] };
  const observation = { ...observed, observations: observed.observations.map(item => item === frame ? withEvent : item) };
  const result = await capture(observation);
  expect(result.source_template_restoration).toEqual({ status: "captured", events: [{ request_id: frame.request_id,
    binding: frame.facts?.binding, phase: "nomination", ...data }] });
  for (const change of [
    { dropped_events: 1, events: [] },
    { facts: { ...frame.facts, binding: { ...frame.facts?.binding, workspace_id: "different" } } }
  ]) {
    const rejected = await capture({ ...observed, observations: [{ ...withEvent, ...change }] });
    expect(rejected.source_template_restoration).toEqual({ status: "partial", events: [] });
    expect(rejected.issues).toContain("ordinary_capture_frame_rejected");
    expect(rejected.observation_limits).toEqual([{ request_id: frame.request_id,
      dropped_events: change.dropped_events ?? frame.dropped_events, diagnostics: frame.diagnostics ?? null }]);
  }

});

it("captures and re-encodes the actual MCP/SQLite order, and refuses scoring on a mismatched baseline", async () => {
  const texts = ["Aster", "Birch", "Cedar", "Dock", "Elm", "Fir", "Gum", "Hickory", "Iris", "Juniper", "Kite", "Larch"]
    .map(name => `Project ${name} was mentioned.`);
  const fixture = await ordinaryIndexedSnapshot(texts); roots.push(fixture.root);
  const query = fixture.queries[0]!;
  const input = { config: fixture.config, queries: [{ query_key: query.query_key, original_query: query.original_query }] };
  const plainExecution = await executeOrdinaryRecallEntry({ ...input, root: join(fixture.root, "plain") });
  const plain = plainExecution.rows[0]!;
  const observations: OrdinaryEntryObservation[] = [];
  const capturedExecution = await executeOrdinaryRecallEntry({ ...input, root: join(fixture.root, "observed") }, (key, value) => {
    expect(key).toBe(query.query_key); observations.push(value);
  });
  const captured = capturedExecution.rows[0]!;
  const observed = observations[0];
  expect(captured.status, JSON.stringify({ stop: captured.stop_cause, reason: captured.reason, pages: captured.page_count,
    slots: captured.source_intervals.length })).toBe("complete");
  expect(captured.source_intervals).toEqual(plain.source_intervals);
  const throwing = (await executeOrdinaryRecallEntry({ ...input, root: join(fixture.root, "throwing-observer") }, () => {
    throw new Error("diagnostic callback failed");
  })).rows[0]!;
  expect(throwing.status).toBe("complete");
  expect(throwing.source_intervals).toEqual(plain.source_intervals);
  expect(observed?.status).toBe("available");
  expect(observed?.observations.flatMap(frame => frame.events).some(event => event.kind === "field_nomination"),
    JSON.stringify(observed?.observations.map(frame => ({ status: frame.status, binding: frame.facts?.binding,
      issues: frame.issues, events: frame.events.map(event => event.kind) })))).toBe(true);
  expect(observed?.observations.flatMap(frame => frame.events).some(event => event.kind === "field_access_order")).toBe(true);

  const pool = await import(pathToFileURL(fileURLToPath(new URL("../../../../scripts/recall-harness-pool.mjs", import.meta.url))).href);
  const delivery = await import(pathToFileURL(fileURLToPath(new URL("../../../../scripts/recall-simulator-delivery.mjs", import.meta.url))).href);
  const policy = await import(pathToFileURL(fileURLToPath(new URL("../../../../scripts/recall-simulator-policies.mjs", import.meta.url))).href);
  const simulator = await import(pathToFileURL(fileURLToPath(new URL("../../../../scripts/recall-harness-simulator.mjs", import.meta.url))).href);
  const row = { question_id: "project", question_type: "fixture", arm: "capture", status: captured.status,
    stop_cause: captured.stop_cause,
    snapshot: fixture.config.snapshot_path, snapshot_sha256: fixture.config.snapshot_sha256,
    workspace: fixture.config.workspace_id, intervals: captured.source_intervals, arm_identity: "same-arm",
    input_identity: capturedExecution.input_identity, initial_request: captured.pages[0]?.request,
    snapshot_identity: captured.snapshot_identity };
  const plainRow = { ...row, input_identity: plainExecution.input_identity, initial_request: plain.pages[0]?.request,
    snapshot_identity: plain.snapshot_identity };
  expect(() => simulator.assertPairedScreenInputs(row, plainRow)).not.toThrow();
  for (const changed of [
    { input_identity: "different" }, { arm_identity: "different" }, { snapshot_sha256: "different" },
    { initial_request: { ...plainRow.initial_request, query: "different" } }, { snapshot_identity: null }
  ]) expect(() => simulator.assertPairedScreenInputs(row, { ...plainRow, ...changed })).toThrow("do not bind the same inputs");
  const poolCapture = await pool.captureRecallPool({ row, query: captured, observation: observed });
  expect(poolCapture.status).toBe("captured");
  expect(poolCapture.pool.length).toBeGreaterThan(0);
  expect(poolCapture.association_lifecycle.map((fact: { stage: string }) => fact.stage))
    .toEqual(["acquisition", "source_retention", "field_admission"]);
  expect(poolCapture.access_orders[0].evidence_coverage.status).toBe("not_run");
  expect(poolCapture.diagnostic_beyond_allowance.rankings.status).toBe("unavailable");
  const nativeIndex = observed!.observations.find(frame => frame.events.some(event => event.kind === "field_nomination"))?.facts?.binding?.index;
  expect(nativeIndex).toBeTruthy();
  const db = new BetterSqlite3(fixture.config.snapshot_path, { readonly: true, fileMustExist: true });
  try {
    const generation = db.prepare("SELECT generation_id,profile_id,configuration_json FROM source_index_generations WHERE workspace_id=? AND status='ready'")
      .get(row.workspace) as { generation_id: string; profile_id: string; configuration_json: string };
    const queryVector = { status: "available", profile: JSON.parse(generation.configuration_json).profile,
      profile_id: generation.profile_id, input_digest: hashContentDigest(query.original_query, fieldContractSha256), embedding: [0, 1, 0] };
    expect(await warmCjkSegmentation()).toBe(true);
    const ranking = await pool.diagnosticRanking(db, row.snapshot, row.workspace, query.original_query, queryVector,
      generation, pool.readInventory(db, row.workspace), undefined, new Map(), nativeIndex);
    expect(ranking.diagnostic_beyond_allowance).toBe(true);
    expect(ranking.vector_completion).toBe("complete");
    expect(ranking.vector).toHaveLength(texts.length);
    expect(ranking.vector.map((item: { rank: number }) => item.rank)).toEqual(texts.map((_, index) => index + 1));
    const keys = ranking.vector.map((item: { root_key: string }) => item.root_key);
    expect(keys).toEqual([...keys].sort());
    expect((await pool.diagnosticRanking(db, row.snapshot, row.workspace, query.original_query,
      { ...queryVector, profile_id: "wrong" }, generation, new Map(), undefined, new Map(), nativeIndex)).status).toBe("unavailable");
    expect((await pool.diagnosticRanking(db, row.snapshot, row.workspace, query.original_query, queryVector,
      { ...generation, generation_id: "wrong" }, new Map(), undefined, new Map(), nativeIndex)).reason).toBe("native_index_binding_mismatch");
  } finally { db.close(); }
  const completed = { ...row, pool_capture: poolCapture };
  const order = delivery.observedAccessOrder(poolCapture);
  expect(delivery.simulateRecallDelivery(completed, order).intervals).toEqual(plain.source_intervals);

  const passageObservations: OrdinaryEntryObservation[] = [];
  const prepare = simulateIndexedQueryPreparation();
  const passageInput = { ...input, max_results: 16, response_view: "passage" as const };
  const [passageExecution, plainPassageExecution] = await (async () => {
    const captured = await executeOrdinaryRecallEntry({ ...passageInput, root: join(fixture.root, "single-passage") },
      (_key, value) => passageObservations.push(value));
    const baseline = await executeOrdinaryRecallEntry({ ...passageInput, root: join(fixture.root, "plain-passage") });
    return [captured, baseline] as const;
  })().finally(() => prepare.mockRestore());
  const passage = passageExecution.rows[0]!, plainPassage = plainPassageExecution.rows[0]!;
  expect(passage.pages, JSON.stringify(passage.pages.map(page => page.occupied_slots))).toHaveLength(1);
  expect(passage.stop_cause).toBe("observed_ten_slot_prefix");
  expect(passage.status).toBe("complete");
  expect(plainPassage.status, plainPassage.reason).toBe("complete");
  const { passageParity } = await import(pathToFileURL(fileURLToPath(
    new URL("../../../../scripts/recall-passage-parity.mjs", import.meta.url))).href);
  const publicRow = (query: typeof passage, input_identity: string) => ({
    ...row, response_view: "passage", status: query.status, stop_cause: query.stop_cause, intervals: null,
    initial_request: query.pages[0]?.request, input_identity,
    ...passageParity(query.pages.map(page => ({ passage: page.passage_output, text: page.envelope?.content[0]?.text })))
  });
  const passageRow = publicRow(passage, passageExecution.input_identity);
  const passageBaseline = { ...publicRow(plainPassage, plainPassageExecution.input_identity),
    passage_outputs: plainPassage.pages.map(page => page.passage_output) };
  expect(passageRow.passage_page_hashes).not.toEqual(passageBaseline.passage_page_hashes);
  const passagePool = await pool.captureRecallPool({ row: passageRow, query: passage, observation: passageObservations[0] });
  expect(passagePool.issues).toEqual([]);
  const passageReplay = delivery.simulateRecallDelivery({ ...passageRow, pool_capture: passagePool }, delivery.observedAccessOrder(passagePool));
  expect(passageReplay.pages).toBe(1);
  expect(passageReplay.passage_enrichment?.settled_surface?.delivery_id).toBe(passage.pages[0]?.passage_output?.delivery_id);
  expect(passageReplay.intervals.length).toBeGreaterThan(0);
  const passageCapturePath = join(fixture.root, "capture-passage.jsonl"), passageBaselinePath = join(fixture.root, "baseline-passage.jsonl");
  const verifyPassage = (name: string) => simulator.runRecallSimulation({ capture: passageCapturePath,
    baseline: passageBaselinePath, out: join(fixture.root, name), mode: "verify", expectedCount: 1 });
  writeFileSync(passageCapturePath, JSON.stringify({ ...passageRow, pool_capture: passagePool }) + "\n");
  writeFileSync(passageBaselinePath, JSON.stringify(passageBaseline) + "\n");
  const verifiedPassage = await verifyPassage("verify-passage").catch((error: unknown) => {
    const report = readFileSync(join(fixture.root, "verify-passage", "parity.json"), "utf8");
    expect(JSON.parse(report).rows).toEqual([{ question_id: "project", status: "matched" }]);
    throw error;
  });
  expect(verifiedPassage.parity).toEqual([{ question_id: "project", status: "matched" }]);
  const plainOutput = passageBaseline.passage_outputs[0]!;
  const changedOutput = { ...plainOutput, total_count: plainOutput.total_count + 1 };
  for (const [name, change, reason] of [
    ["input-identity", { input_identity: "different" }, "execution identities differ"],
    ["arm-identity", { arm_identity: "different" }, "execution identities differ"],
    ["source-execution-identity", { source_execution_identity: "baseline-only" }, "execution identities differ"],
    ["hash", { passage_page_hashes: [] }, "passage hashes"],
    ["intervals", { passage_intervals: [] }, "S1 intervals"],
    ["stop", { stop_cause: "occupancy_tail_exhausted" }, "stop cause"],
    ["output", { ...passageParity([{ passage: changedOutput }]), passage_outputs: [changedOutput] }, "replay differs from S1 passage hashes"]
  ] as const) {
    const output = `verify-passage-${name}`;
    writeFileSync(passageBaselinePath, JSON.stringify({ ...passageBaseline, ...change }) + "\n");
    await expect(verifyPassage(output)).rejects.toThrow("native parity failed");
    expect(JSON.parse(readFileSync(join(fixture.root, output, "parity.json"), "utf8")).rows[0].reason).toContain(reason);
  }

  const group = new Map(order.slice(0, 5).map((id: string) => [id, { container: "shared" }]));
  const reordered = policy.anchored([order[2], order[1], ...order.slice(3)], { intervals: plain.source_intervals }, order, group);
  expect(() => delivery.simulateRecallDelivery(completed, reordered)).toThrow("counterfactual projection attempts were not observed");
  const altered = structuredClone(poolCapture);
  const attempt = altered.page_attempts[0].attempts[0];
  const entry = attempt.index.entries[0];
  const entryKey = indexEntryCacheKey(entry);
  attempt.metadata[entryKey] = { ...(attempt.metadata[entryKey] ?? {}), evidence_refs: ["x".repeat(4000)] };
  expect(() => delivery.simulateRecallDelivery({ ...row, pool_capture: altered }, order)).toThrow("native page fit replay differs");
  const unseen = order.find((id: string) => !plain.source_intervals.some(interval =>
    interval.target.kind === "source_evidence" && interval.target.root_id === id));
  expect(unseen).toBeDefined();
  expect(() => delivery.simulateRecallDelivery(completed, [unseen, ...order.filter((id: string) => id !== unseen)]))
    .toThrow("counterfactual projection attempts were not observed");
  const changedSnapshot = join(fixture.root, "changed.sqlite");
  copyFileSync(row.snapshot, changedSnapshot);
  // Keep the production connection's trigger functions during deliberate tampering.
  const changedDb = initDatabase({ filename: changedSnapshot });
  try {
    changedDb.connection.prepare("UPDATE source_records SET source_body=replace(source_body, 'Project', 'ProjeCt') WHERE workspace_id=?")
      .run(row.workspace);
  } finally { closeCachedDatabase(changedSnapshot); }
  expect(() => delivery.simulateRecallDelivery({ ...completed, snapshot: changedSnapshot }, order))
    .toThrow("captured snapshot digest changed");
  const unsealed = join(fixture.root, "unsealed.sqlite");
  copyFileSync(row.snapshot, unsealed);
  writeFileSync(`${unsealed}-wal`, "uncheckpointed");
  expect(() => delivery.simulateRecallDelivery({ ...completed, snapshot: unsealed }, order)).toThrow();

  const frame = observed!.observations.find(item => item.events.some(event => event.kind === "field_nomination"))!;
  const bad = { ...frame, request_id: -1, status: "partial", execution: "failure", issues: ["failed"],
    events: frame.events.map(event => event.kind === "field_nomination" ? { ...event, data: { result: null } } : event) };
  const unknown = { ...bad, request_id: -2, status: "unavailable", execution: "unknown", facts: undefined, events: [] };
  const failed = { ...observed!, observations: [bad, unknown, ...observed!.observations] };
  const withFailure = await pool.captureRecallPool({ row, query: captured, observation: failed });
  expect(withFailure.status).toBe("partial");
  expect(withFailure.issues).toContain("ordinary_capture_frame_rejected");
  expect(withFailure.rejected_frames[0].execution).toBe("failure");
  expect(withFailure.rejected_frames[1].execution).toBe("unknown");
  expect(withFailure.pool).toEqual(poolCapture.pool);

  const capturePath = join(fixture.root, "capture.jsonl"), basePath = join(fixture.root, "base.jsonl");
  const datasetPath = join(fixture.root, "scoring.json");
  const questions = JSON.parse(readFileSync(join(fixture.root, "data/longmemeval_s.json"), "utf8"));
  questions[0].haystack_sessions[0][0].has_answer = true;
  writeFileSync(datasetPath, JSON.stringify(questions));
  writeFileSync(capturePath, `${JSON.stringify(completed)}\n`);
  writeFileSync(basePath, `${JSON.stringify({ ...row, arm: "plain", intervals: plain.source_intervals })}\n`);
  const result = await simulator.runRecallSimulation({ capture: capturePath, baseline: basePath, out: join(fixture.root, "screen"),
    dataset: datasetPath, mode: "verify", expectedCount: 1, policies: [] });
  expect(result.parity).toEqual([{ question_id: "project", status: "matched" }]);
  expect(result.authorization).toBe("none");
  expect(existsSync(join(fixture.root, "screen", "scores.jsonl"))).toBe(false);
  writeFileSync(basePath, `${JSON.stringify({ ...plainRow, input_identity: "different" })}\n`);
  const wrongInput = join(fixture.root, "verify-full-input-identity");
  await expect(simulator.runRecallSimulation({ capture: capturePath, baseline: basePath, out: wrongInput,
    mode: "verify", expectedCount: 1 })).rejects.toThrow("native parity failed");
  expect(JSON.parse(readFileSync(join(wrongInput, "parity.json"), "utf8")).rows[0].reason).toContain("execution identities differ");
  writeFileSync(basePath, `${JSON.stringify(plainRow)}\n`);
  await expect(simulator.runRecallSimulation({ capture: capturePath, baseline: capturePath, out: join(fixture.root, "self"),
    mode: "verify", expectedCount: 1 })).rejects.toThrow("independent files");
  await expect(simulator.runRecallSimulation({ capture: capturePath, baseline: basePath, out: join(fixture.root, "one-screen"),
    expectedCount: 1 })).rejects.toThrow("cannot override cohort size");
  const manifest = JSON.parse(readFileSync(fileURLToPath(new URL("../../../../../../docs/bench-history/datasets/longmemeval_s.stratified-100.v1.json", import.meta.url)), "utf8"));
  const oldCapture = join(fixture.root, "old-capture.jsonl"), plain100 = join(fixture.root, "plain-100.jsonl");
  writeFileSync(oldCapture, manifest.question_ids.map((id: string) => JSON.stringify({ ...completed,
    question_id: id, capture_requested: true, implementation_revision: "old-revision" })).join("\n") + "\n");
  writeFileSync(plain100, manifest.question_ids.map((id: string) => JSON.stringify({ ...row, question_id: id })).join("\n") + "\n");
  await expect(simulator.runRecallSimulation({ capture: oldCapture, baseline: plain100, out: join(fixture.root, "old-revision") }))
    .rejects.toThrow("capture revision does not match the loaded simulator checkout");
  const authority = await import(pathToFileURL(fileURLToPath(new URL("../../../../dist/runs/extraction/authority/inspection.js", import.meta.url))).href);
  const currentRevision = authority.readCurrentExtractionAuthorityRevision();
  writeFileSync(oldCapture, manifest.question_ids.map((id: string) => JSON.stringify({ ...completed,
    question_id: id, capture_requested: true, implementation_revision: currentRevision })).join("\n") + "\n");
  writeFileSync(plain100, manifest.question_ids.map((id: string, index: number) => JSON.stringify({ ...plainRow,
    question_id: id, ...(index === 0 ? {} : { implementation_revision: currentRevision }) })).join("\n") + "\n");
  await expect(simulator.runRecallSimulation({ capture: oldCapture, baseline: plain100, out: join(fixture.root, "missing-plain-revision") }))
    .rejects.toThrow("plain baseline revision is missing or differs");
  writeFileSync(plain100, manifest.question_ids.map((id: string, index: number) => JSON.stringify({ ...plainRow,
    question_id: id, implementation_revision: index === 0 ? "different" : currentRevision })).join("\n") + "\n");
  await expect(simulator.runRecallSimulation({ capture: oldCapture, baseline: plain100, out: join(fixture.root, "different-plain-revision") }))
    .rejects.toThrow("plain baseline revision is missing or differs");
  expect(simulator.signTest(4, 0)).toBe(0.0625);
  writeFileSync(basePath, `${JSON.stringify({ ...row, intervals: [] })}\n`);
  const refused = join(fixture.root, "refused");
  await expect(simulator.runRecallSimulation({ capture: capturePath, baseline: basePath, out: refused,
    dataset: datasetPath, mode: "verify", expectedCount: 1, policies: [] })).rejects.toThrow("native parity failed");
  expect(existsSync(join(refused, "scores.jsonl"))).toBe(false);
  expect(JSON.parse(readFileSync(join(refused, "parity.json"), "utf8")).matched).toBe(0);

  const resume = join(fixture.root, "resume"), arms = join(fixture.root, "arms.json");
  mkdirSync(resume);
  writeFileSync(join(resume, "rows.jsonl"), `${JSON.stringify({ question_id: "project", arm: "plain", status: "complete" })}\n`);
  writeFileSync(arms, JSON.stringify([{ name: "plain" }]));
  const harness = fileURLToPath(new URL("../../../../scripts/recall-harness.mjs", import.meta.url));
  // The CLI's official pin must reject synthetic data. Only these guard tests
  // bind the real loader to the fixture's own checksum, without changing production.
  const hook = join(fixture.root, "dataset-hook.mjs");
  const fetchPath = fileURLToPath(new URL("../../../../dist/datasets/longmemeval/ingestion/fetch.js", import.meta.url));
  const fetchUrl = pathToFileURL(fetchPath).href;
  const wrapper = `import { loadSelectedQuestionMetadata as actual } from ${JSON.stringify(fetchUrl)};
    export * from ${JSON.stringify(fetchUrl)};
    export async function loadSelectedQuestionMetadata(variant, options) {
      return actual(variant, { ...options, pinnedMetaRoot: ${JSON.stringify(join(fixture.root, "meta"))} });
    }`;
  writeFileSync(hook, `import { registerHooks } from 'node:module';
    registerHooks({ resolve(specifier, context, next) {
      if (context.parentURL === ${JSON.stringify(pathToFileURL(harness).href)} && specifier === ${JSON.stringify(pathToFileURL(fetchPath).href)})
        return { url: ${JSON.stringify(`data:text/javascript,${encodeURIComponent(wrapper)}`)}, shortCircuit: true };
      return next(specifier, context);
    } });`);
  const resumeArgs = [harness, "--out", resume, "--arms", arms, "--capture-pool", "--ids", "project",
    "--dataset", join(fixture.root, "data/longmemeval_s.json"), "--cache", join(fixture.root, "cache")];
  const unpinned = await promisify(execFile)(process.execPath, resumeArgs)
    .then(() => { throw new Error("synthetic data must not satisfy the official pin"); }, (cause: Error & { stderr: string }) => cause);
  expect(unpinned.stderr).toContain("dataset checksum mismatch");
  const error = await promisify(execFile)(process.execPath, [`--import=${pathToFileURL(hook).href}`, ...resumeArgs])
    .then(() => { throw new Error("plain rows must not satisfy a capture request"); }, (cause: Error & { stderr: string }) => cause);
  expect(error.stderr).toContain("existing rows use a different pool-capture mode");
  const unresolved = join(fixture.root, "unresolved"), oldRoot = join(unresolved, "runs/project/plain");
  mkdirSync(oldRoot, { recursive: true });
  writeFileSync(join(oldRoot, "reservation"), "preserve");
  await promisify(execFile)(process.execPath, [`--import=${pathToFileURL(hook).href}`, harness, "--out", unresolved, "--arms", arms, "--capture-pool", "--ids", "project",
    "--dataset", join(fixture.root, "data/longmemeval_s.json"), "--cache", join(fixture.root, "cache")]);
  expect(readFileSync(join(oldRoot, "reservation"), "utf8")).toBe("preserve");
  expect(JSON.parse(readFileSync(join(unresolved, "rows.jsonl"), "utf8")).error).toContain("prior first exposure may be unresolved");
}, 120000);

it("ranks message units across the workspace and uses stable keys before root deduplication", async () => {
  const policy = await import(pathToFileURL(fileURLToPath(new URL("../../../../scripts/recall-simulator-policies.mjs", import.meta.url))).href);
  const ranked = await policy.messageFtsRanking([
    { id: "root-b", key: "b", text: "dolphin" },
    { id: "root-a", key: "a", text: "dolphin" },
    { id: "root-c", key: "c", text: "fern" }
  ], "dolphin");
  expect([...new Set(ranked.map((doc: { id: string }) => doc.id))]).toEqual(["root-a", "root-b"]);
});

it("keeps displaced anchor roots unique and rejects routes from another frozen Q sample", async () => {
  const policy = await import(pathToFileURL(fileURLToPath(new URL("../../../../scripts/recall-simulator-policies.mjs", import.meta.url))).href);
  const native = { intervals: ["a", "b"].map((id, slot_index) => ({ slot_index, target: { root_id: id } })) };
  const records = new Map(["a", "b", "x"].map(id => [id, { container: "same" }]));
  expect(policy.anchored(["x", "a", "b"], native, ["a", "b", "c"], records)).toEqual(["a", "x", "b", "c"]);
  const q1 = { evidence_statements: ["first"], time: { kind: "none" } };
  const q2 = { evidence_statements: ["second"], time: { kind: "none" } };
  const route = { status: "captured", roots: ["b"], coordinates: q1, generation_id: "g", profile_id: "p",
    input_digest: hashContentDigest("first", fieldContractSha256), completion: "complete" };
  const row = { question_id: "q", pool_capture: { generation: { generation_id: "g", profile_id: "p" },
    pages: [{ request: { query: "question" } }], access_orders: [{ status: "ordered", total: 1,
      entries: [{ target: { kind: "source_evidence", root_id: "a" }, access_ordinal: 0 }] }],
    diagnostic_beyond_allowance: { rankings: { qroute_ev: route } } } };
  const inputs = { coordinates: new Map([["q", { status: "formed", coordinates: q2 }]]), contexts: new Map([["q", {}]]) };
  expect((await policy.selectPolicy("qroute-ev", row, native, inputs)).status).toBe("unavailable");
  route.coordinates = q2;
  expect((await policy.selectPolicy("qroute-ev", row, native, inputs)).status).toBe("unavailable");
  inputs.contexts.set("q", { records: new Map([["a", { container: null }]]) });
  expect(await policy.selectPolicy("msg-lex-global-anchor", row, native, inputs)).toEqual({
    status: "unavailable", reason: "first-five host container unavailable or ambiguous" });
});

it("reports unknown early-round roots and mixed occurrence roles explicitly", async () => {
  const pool = await import(pathToFileURL(fileURLToPath(new URL("../../../../scripts/recall-harness-pool.mjs", import.meta.url))).href);
  const simulator = await import(pathToFileURL(fileURLToPath(new URL("../../../../scripts/recall-harness-simulator.mjs", import.meta.url))).href);
  const host = pool.sourceFact({ record_id: "a", source_body: "abcdefghij", occurrences: [
    { role: "user", utf8_span: [0, 5] }, { role: "assistant", utf8_span: [5, 10] }
  ], units: [] });
  expect(host.role_status).toBe("mixed");
  expect(host.role).toBeNull();
  expect(pool.matchedRole({ start_byte: 5, end_byte: 10 }, host)).toEqual({ status: "known", role: "assistant" });
  const partial = pool.sourceFact({ record_id: "b", source_body: "abcdefghij", occurrences: [
    { role: "user", utf8_span: [0, 5] }, { utf8_span: [5, 10] }
  ], units: [] });
  expect(partial.role_status).toBe("partial");
  expect(partial.role).toBeNull();
  expect(pool.matchedRole({ start_byte: 0, end_byte: 10 }, partial)).toEqual({ status: "partial", roles: ["user"] });
  const capture = new Map([["q", { pool_capture: { pool: [{ host: { root_id: "a", round: 0 } }] } }]]);
  const intervals = ["a", "unknown"].map((id, slot_index) => ({ slot_index, target: { root_id: id }, span: {} }));
  const result = simulator.aggregate([], [{ question_id: "q", intervals }], capture);
  expect(result.early_first_five).toEqual({ first_round: 1, slots: 2, known: 1, unknown: 1,
    share: null, known_share: 1, lower_bound: 0.5, upper_bound: 1 });
  const hostContainer = await import(pathToFileURL(fileURLToPath(new URL("../../../../scripts/recall-host-container.mjs", import.meta.url))).href);
  const one = { container_ref: { scope: "workspace-a", id: "session" }, upstream_position: 2 };
  const other = { container_ref: { scope: "workspace-b", id: "session" }, upstream_position: 3 };
  expect(hostContainer.projectHostContainer([one, other])).toEqual({ status: "ambiguous", key: null, reference: null, position: null });
  expect(hostContainer.projectHostContainer([one, { ...one, upstream_position: 3 }])).toEqual({
    status: "available", key: JSON.stringify(["workspace-a", "session"]), reference: one.container_ref, position: 2 });
});

it("preserves the ordinary error when the observation callback also throws", async () => {
  const original = new Error("ordinary failure");
  const daemon = { observeSourceSemantics: async (_options: unknown, work: () => Promise<unknown>) => {
    try { return { status: "available", observations: [], outcome: { status: "success", value: await work() } }; }
    catch (error) { return { status: "available", observations: [], outcome: { status: "failure", error } }; }
  } } as unknown as Parameters<typeof observeOrdinaryEntry>[0];
  await expect(observeOrdinaryEntry(daemon, "q", async () => { throw original; }, () => { throw new Error("observer failure"); }))
    .rejects.toBe(original);
});

it("replays multiple native membership windows and keeps the final page past ten slots", async () => {
  const texts = Array.from({ length: 16 }, (_, index) => `Project item ${index}: ${"evidence ".repeat(48)}`);
  const fixture = await ordinaryIndexedSnapshot(texts); roots.push(fixture.root);
  const query = fixture.queries[0]!;
  const input = { config: fixture.config, queries: [{ query_key: query.query_key, original_query: query.original_query }] };
  const plain = (await executeOrdinaryRecallEntry({ ...input, root: join(fixture.root, "plain") })).rows[0]!;
  const observations: OrdinaryEntryObservation[] = [];
  const captured = (await executeOrdinaryRecallEntry({ ...input, root: join(fixture.root, "capture") },
    (_key, observation) => { observations.push(observation); })).rows[0]!;
  expect(captured.status).toBe("complete");
  expect(captured.source_intervals).toEqual(plain.source_intervals);
  expect(captured.source_intervals.length, JSON.stringify(captured.pages.map(page => page.occupied_slots))).toBeGreaterThan(10);
  expect(captured.pages.length).toBeGreaterThan(2);
  const pool = await import(pathToFileURL(fileURLToPath(new URL("../../../../scripts/recall-harness-pool.mjs", import.meta.url))).href);
  const delivery = await import(pathToFileURL(fileURLToPath(new URL("../../../../scripts/recall-simulator-delivery.mjs", import.meta.url))).href);
  const row = { snapshot: fixture.config.snapshot_path, snapshot_sha256: fixture.config.snapshot_sha256,
    workspace: fixture.config.workspace_id, stop_cause: captured.stop_cause };
  const poolCapture = await pool.captureRecallPool({ row, query: captured, observation: observations[0] });
  expect(poolCapture.status, JSON.stringify(poolCapture.issues)).toBe("captured");
  expect(poolCapture.page_attempts.length).toBe(captured.pages.length);
  expect(poolCapture.page_attempts.some((page: { attempts: { outcome: { fits: boolean } }[] }) =>
    page.attempts.some(attempt => !attempt.outcome.fits))).toBe(true);
  const order = delivery.observedAccessOrder(poolCapture), original = structuredClone(poolCapture);
  const replay = delivery.simulateRecallDelivery({ ...row, pool_capture: poolCapture }, order);
  expect(replay.intervals).toEqual(plain.source_intervals);
  expect(replay.intervals.length).toBeGreaterThan(10);
  expect(poolCapture).toEqual(original);

  // Simulator replay validates non-empty `passage_enrichment` against replayed fit/budget, bound SQLite host inventory, and rejects tampering.
  const { verifyPassageEnrichmentReplay } = await import("../../../../../../packages/core/dist/recall/runtime/passage-match-replay.js");
  const { fitProjectedRecallPage } = await import("../../../../../../packages/core/dist/recall/runtime/recall-page-fit.js");
  const { preparedDeliveryId } = await import("../../../../../../packages/core/dist/recall/runtime/index-continuation.js");
  const { recallRetentionBytes } = await import("../../../../../../packages/core/dist/recall/runtime/recall-execution-retention.js");
  const { fieldContractSha256 } = await import("@do-soul/alaya-core");
  const { SqliteFieldSourceRecordRepo } = await import("@do-soul/alaya-storage");
  const {
    SourceSemanticResourceLedger,
    bindHostOccurrenceInventory,
    canonicalJson,
    describeHostStructure,
    indexEntryCacheKey,
    projectPassageRecallResponse,
    renderPassageRecallText
  } = await import("@do-soul/alaya-protocol");
  const { hashRegularFileNoFollow } = await import("../../../runs/snapshot/bound-file.js");
  const withEnrichmentCapture = structuredClone(poolCapture);
  const targetAttempt = withEnrichmentCapture.page_attempts[0]!.attempts.at(-1)!;
  const sourceIdx = targetAttempt.index.entries.findIndex((e: {
    target: { kind: string; span?: { content_end: number; content_complete: boolean } };
  }) => e.target.kind === "source_evidence" && e.target.span !== undefined);
  expect(sourceIdx).toBeGreaterThanOrEqual(0);
  const sourceEntry = targetAttempt.index.entries[sourceIdx]!;
  const origSpan = sourceEntry.target.span!;
  const enrichedSnapshot = join(fixture.root, "enriched-host-inventory.sqlite");
  copyFileSync(fixture.config.snapshot_path, enrichedSnapshot);
  const baseEnd = 100;
  const fragStart = 116;
  const fragEnd = 212;
  const occ1End = 260;
  const occ2Start = 280;
  let bodyBytes = 0;
  let fullSourceBody = "";
  let basePreviewText = "";
  let fragText = "";
  const enrichedDb = initDatabase({ filename: enrichedSnapshot });
  try {
    const repo = new SqliteFieldSourceRecordRepo(enrichedDb, fieldContractSha256);
    const rec = repo.findById(fixture.config.workspace_id, sourceEntry.target.root_id)!;
    fullSourceBody = rec.source_body!;
    const bodyBuf = Buffer.from(fullSourceBody, "utf8");
    bodyBytes = bodyBuf.length;
    basePreviewText = bodyBuf.subarray(0, baseEnd).toString("utf8");
    fragText = bodyBuf.subarray(fragStart, fragEnd).toString("utf8");
    const inventory = bindHostOccurrenceInventory(
      {
        contract: "host-occurrence-v1",
        issuer: { namespace: "bench", workspace_id: fixture.config.workspace_id, producer: "test", basis: "pinned_dataset" },
        occurrences: [
          {
            occurrence_id: "occ-0",
            utf8_span: [0, baseEnd],
            role: "user",
            channel: null,
            author_ref: null,
            container_ref: null,
            upstream_message_ref: null,
            upstream_position: 0,
            completeness: "complete",
            fidelity: "original_bytes"
          },
          {
            occurrence_id: "occ-late-1",
            utf8_span: [fragStart, occ1End],
            role: "assistant",
            channel: null,
            author_ref: null,
            container_ref: null,
            upstream_message_ref: null,
            upstream_position: 1,
            completeness: "complete",
            fidelity: "original_bytes"
          },
          {
            occurrence_id: "occ-late-2",
            utf8_span: [occ2Start, bodyBytes],
            role: "assistant",
            channel: null,
            author_ref: null,
            container_ref: null,
            upstream_message_ref: null,
            upstream_position: 2,
            completeness: "complete",
            fidelity: "original_bytes"
          }
        ]
      },
      rec.source_body!
    );
    const descriptor = describeHostStructure(rec, inventory, fieldContractSha256);
    enrichedDb.connection
      .prepare("DELETE FROM source_host_inventories WHERE workspace_id = ? AND record_id = ?")
      .run(fixture.config.workspace_id, sourceEntry.target.root_id);
    enrichedDb.connection
      .prepare("UPDATE source_records SET host_structure_json = ? WHERE workspace_id = ? AND record_id = ?")
      .run(canonicalJson(descriptor), fixture.config.workspace_id, sourceEntry.target.root_id);
    repo.putHostInventory(fixture.config.workspace_id, sourceEntry.target.root_id, canonicalJson(inventory));
    enrichedDb.connection.pragma("wal_checkpoint(TRUNCATE)");
    enrichedDb.connection.pragma("journal_mode = DELETE");
  } finally {
    enrichedDb.close({ optimize: false });
  }
  const enrichedRow = {
    ...row,
    snapshot: enrichedSnapshot,
    snapshot_sha256: hashRegularFileNoFollow(enrichedSnapshot)
  };
  const boundOccurrences = [
    { occurrence_id: "occ-0", start_byte: 0, end_byte: baseEnd, role: "user" },
    { occurrence_id: "occ-late-1", start_byte: fragStart, end_byte: occ1End, role: "assistant" },
    { occurrence_id: "occ-late-2", start_byte: occ2Start, end_byte: bodyBytes, role: "assistant" }
  ] as const;
  const readBoundOccurrences = () => ({ value: boundOccurrences, nativeWork: 1 });
  const readBoundSourceWindow = (_target: unknown, startByte: number, byteLimit: number) => {
    const endByte = Math.min(startByte + byteLimit, bodyBytes);
    return { nativeWork: 1, value: {
      content: Buffer.from(fullSourceBody, "utf8").subarray(startByte, endByte).toString("utf8"),
      content_start: startByte, content_end: endByte, content_complete: endByte === bodyBytes
    } };
  };
  const baseSpan = { ...origSpan, content_start: 0, content_end: baseEnd, content_complete: false };
  sourceEntry.target.span = baseSpan;
  withEnrichmentCapture.page_metadata[0]!.entries[sourceIdx]!.entry.target.span = baseSpan;
  const fragBytes = Buffer.byteLength(fragText, "utf8");
  const entryMatch = { start_byte: fragStart, end_byte: bodyBytes };
  sourceEntry.navigation = { ...sourceEntry.navigation, location: entryMatch };
  withEnrichmentCapture.page_metadata[0]!.entries[sourceIdx]!.entry.navigation = {
    ...withEnrichmentCapture.page_metadata[0]!.entries[sourceIdx]!.entry.navigation,
    location: entryMatch
  };
  const entryKey = indexEntryCacheKey(sourceEntry);
  targetAttempt.previews = targetAttempt.previews.map(([k, v]: [string, string]) =>
    k === entryKey ? [k, basePreviewText] : [k, v]
  );
  const refit = fitProjectedRecallPage({
    index: targetAttempt.index,
    previews: new Map(targetAttempt.previews),
    metadata: targetAttempt.metadata,
    request: targetAttempt.request,
    request_digest: targetAttempt.request_digest,
    meter: new SourceSemanticResourceLedger(targetAttempt.allowance),
    ...(targetAttempt.first_recorded_message_only === true ? { first_recorded_message_only: true } : {})
  });
  expect(refit.fits).toBe(true);
  targetAttempt.outcome = {
    fits: refit.fits,
    bytes: refit.bytes,
    result_count: refit.result_count,
    interruption: refit.interruption ?? null,
    observation: refit.observation
  };
  const firstAttempt = targetAttempt;
  const baseResults = encodeIndexResults(
    firstAttempt.index,
    new Map(firstAttempt.previews),
    firstAttempt.request.delivery_budget.max_total_tokens,
    firstAttempt.metadata,
    undefined,
    undefined,
    {
      dependency_byte_limit: Number.MAX_SAFE_INTEGER,
      ...(firstAttempt.first_recorded_message_only ? { first_recorded_message_only: true } : {})
    }
  );
  const usedRowBytes = baseResults.reduce((sum: number, r: { budget_state: { token_estimate: number } }) => sum + r.budget_state.token_estimate, 0);
  const baseWire = encodeRecallPageResponse({
    delivery_id: `delivery_${preparedDeliveryId(firstAttempt.request_digest, firstAttempt.index)}`,
    index: firstAttempt.index,
    results: baseResults,
    active_constraints: firstAttempt.request.governance?.constraints ?? [],
    active_constraints_count: firstAttempt.request.governance?.total_count ?? null,
    active_constraints_completeness: firstAttempt.request.governance?.completeness ?? "incomplete",
    degradation_reason: null
  });
  const basePassage = projectPassageRecallResponse(baseWire);
  const baseJsonBytes = Buffer.byteLength(JSON.stringify(basePassage), "utf8");
  const baseTextBytes = Buffer.byteLength(renderPassageRecallText(basePassage), "utf8");
  const byEntryKey = {
    [entryKey]: {
      open_at: fragStart,
      extra_fragments: [
        {
          start_byte: fragStart,
          end_byte: fragEnd,
          text: fragText,
          recorded_role: "assistant"
        }
      ]
    }
  };
  const enrichedPassage = projectPassageRecallResponse(baseWire, { enrichmentByEntryKey: byEntryKey });
  const enrichedJson = JSON.stringify(enrichedPassage);
  const enrichedDelta = Math.max(fragBytes, Buffer.byteLength(enrichedJson, "utf8") - baseJsonBytes);
  const extraSlack = Math.max(0, firstAttempt.request.delivery_budget.max_total_tokens - usedRowBytes);
  const simUseFragment = extraSlack >= enrichedDelta;
  const simEnrichment = simUseFragment
    ? byEntryKey
    : { [entryKey]: { open_at: fragStart } };
  const simPassage = projectPassageRecallResponse(baseWire, { enrichmentByEntryKey: simEnrichment });
  const simJson = JSON.stringify(simPassage);
  const simText = renderPassageRecallText(simPassage);
  targetAttempt.passage_enrichment = {
    settled_base: {
      index: firstAttempt.index,
      previews: firstAttempt.previews,
      metadata: firstAttempt.metadata,
      bytes: firstAttempt.outcome.bytes,
      result_count: firstAttempt.outcome.result_count,
      used_row_bytes: usedRowBytes,
      base_passage_json_bytes: baseJsonBytes,
      base_passage_text_bytes: baseTextBytes
    },
    allowance: {
      max_total_tokens: firstAttempt.request.delivery_budget.max_total_tokens,
      max_encoded_bytes: firstAttempt.request.delivery_budget.max_encoded_bytes,
      remaining_work: firstAttempt.allowance.work_units,
      remaining_memory_bytes: firstAttempt.allowance.memory_bytes,
      retention_bytes: 0
    },
    by_entry_key: simEnrichment,
    attempts: [
      {
        entry_key: entryKey,
        root_id: sourceEntry.target.root_id,
        match: { start_byte: entryMatch.start_byte, end_byte: entryMatch.end_byte },
        base_span: { content_start: baseSpan.content_start, content_end: baseSpan.content_end },
        verified_occurrence: {
          occurrence_id: "occ-late-1",
          start_byte: fragStart,
          end_byte: occ1End,
          recorded_role: "assistant"
        },
        read_window: {
          content_start: fragStart,
          content_end: occ1End,
          bytes_read: occ1End - fragStart
        },
        open_at: fragStart,
        tried_caps: [768, 384, 192, 96],
        rejected_reasons: [],
        ...(simUseFragment
          ? {
              accepted_fragment: {
                start_byte: fragStart,
                end_byte: fragEnd,
                bytes: fragBytes,
                text_sha256: fieldContractSha256(fragText)
              }
            }
          : {})
      }
    ],
    representation: {
      response_view: "passage",
      disclosure_codec: firstAttempt.index.representation.disclosure_codec ?? "default",
      page_budget: firstAttempt.index.representation.page_budget,
      first_recorded_message_only: firstAttempt.first_recorded_message_only === true,
      final_passage_json_bytes: Buffer.byteLength(simJson, "utf8"),
      final_passage_text_bytes: Buffer.byteLength(simText, "utf8"),
      final_passage_sha256: fieldContractSha256(simJson),
      final_passage_text_sha256: fieldContractSha256(simText),
      enrichment_retention_bytes: recallRetentionBytes(simEnrichment)
    }
  };
  expect(Object.keys(targetAttempt.passage_enrichment.by_entry_key)).toEqual([entryKey]);
  expect(
    verifyPassageEnrichmentReplay(targetAttempt.passage_enrichment, firstAttempt.request, firstAttempt.request_digest, {
      index: firstAttempt.index,
      previews: new Map<string, string>(firstAttempt.previews),
      metadata: firstAttempt.metadata,
      bytes: firstAttempt.outcome.bytes,
      result_count: firstAttempt.outcome.result_count,
      first_recorded_message_only: firstAttempt.first_recorded_message_only === true,
      readBoundOccurrences,
      readBoundSourceWindow
    }).valid
  ).toBe(true);
  const replayWithEnrichment = delivery.simulateRecallDelivery({ ...enrichedRow, pool_capture: withEnrichmentCapture }, order);
  expect(replayWithEnrichment.passage_enrichment).toEqual(targetAttempt.passage_enrichment);

  // Tamper 1: Equal-length fragment text substitution (identical UTF-8 byte lengths, different content) -> REJECTED!
  const fragMaxTokens = Math.max(firstAttempt.request.delivery_budget.max_total_tokens, usedRowBytes + 2048);
  const fragRequest = {
    ...firstAttempt.request,
    delivery_budget: {
      ...firstAttempt.request.delivery_budget,
      max_total_tokens: fragMaxTokens
    }
  };
  const fragBaseResults = encodeIndexResults(
    firstAttempt.index,
    new Map(firstAttempt.previews),
    fragMaxTokens,
    firstAttempt.metadata,
    undefined,
    undefined,
    {
      dependency_byte_limit: Number.MAX_SAFE_INTEGER,
      ...(firstAttempt.first_recorded_message_only ? { first_recorded_message_only: true } : {})
    }
  );
  const fragBaseWire = encodeRecallPageResponse({
    delivery_id: `delivery_${preparedDeliveryId(firstAttempt.request_digest, firstAttempt.index)}`,
    index: firstAttempt.index,
    results: fragBaseResults,
    active_constraints: firstAttempt.request.governance?.constraints ?? [],
    active_constraints_count: firstAttempt.request.governance?.total_count ?? null,
    active_constraints_completeness: firstAttempt.request.governance?.completeness ?? "incomplete",
    degradation_reason: null
  });
  const fragBasePassage = projectPassageRecallResponse(fragBaseWire);
  const fragEnrichedPassage = projectPassageRecallResponse(fragBaseWire, { enrichmentByEntryKey: byEntryKey });
  const fragEnrichedJson = JSON.stringify(fragEnrichedPassage);
  const fragEnrichedText = renderPassageRecallText(fragEnrichedPassage);
  const fragAttemptBase = targetAttempt.passage_enrichment.attempts[0]!;
  const fragCapture = {
    ...structuredClone(targetAttempt.passage_enrichment),
    settled_base: {
      ...structuredClone(targetAttempt.passage_enrichment.settled_base),
      bytes: Buffer.byteLength(JSON.stringify(fragBaseWire), "utf8"),
      used_row_bytes: fragBaseResults.reduce((sum: number, r: { budget_state: { token_estimate: number } }) => sum + r.budget_state.token_estimate, 0),
      base_passage_json_bytes: Buffer.byteLength(JSON.stringify(fragBasePassage), "utf8"),
      base_passage_text_bytes: Buffer.byteLength(renderPassageRecallText(fragBasePassage), "utf8")
    },
    allowance: {
      ...targetAttempt.passage_enrichment.allowance,
      max_total_tokens: fragMaxTokens
    },
    by_entry_key: byEntryKey,
    attempts: [
      {
        ...fragAttemptBase,
        open_at: fragStart,
        accepted_fragment: {
          start_byte: fragStart,
          end_byte: fragEnd,
          bytes: fragBytes,
          text_sha256: fieldContractSha256(fragText)
        }
      }
    ],
    representation: {
      ...targetAttempt.passage_enrichment.representation,
      final_passage_json_bytes: Buffer.byteLength(fragEnrichedJson, "utf8"),
      final_passage_text_bytes: Buffer.byteLength(fragEnrichedText, "utf8"),
      final_passage_sha256: fieldContractSha256(fragEnrichedJson),
      final_passage_text_sha256: fieldContractSha256(fragEnrichedText),
      enrichment_retention_bytes: recallRetentionBytes(byEntryKey)
    }
  };
  const fragExpectedFit = {
    index: firstAttempt.index,
    previews: new Map<string, string>(firstAttempt.previews),
    metadata: firstAttempt.metadata,
    bytes: Buffer.byteLength(JSON.stringify(fragBaseWire), "utf8"),
    result_count: firstAttempt.outcome.result_count,
    first_recorded_message_only: firstAttempt.first_recorded_message_only === true,
    readBoundOccurrences,
    readBoundSourceWindow
  };
  expect(verifyPassageEnrichmentReplay(fragCapture, fragRequest, firstAttempt.request_digest, fragExpectedFit).valid).toBe(true);
  // Equal-length substituted text — EVEN WITH recomputed text_sha256 & passage hashes — MUST fail against bound source!
  const equalLenSubText = "X".repeat(fragBytes);
  expect(Buffer.byteLength(equalLenSubText, "utf8")).toBe(fragBytes);
  const subByEntryKey = {
    [entryKey]: {
      open_at: fragStart,
      extra_fragments: [{ ...byEntryKey[entryKey]!.extra_fragments[0]!, text: equalLenSubText }]
    }
  };
  const subPassage = projectPassageRecallResponse(fragBaseWire, { enrichmentByEntryKey: subByEntryKey });
  const subJson = JSON.stringify(subPassage);
  const subText = renderPassageRecallText(subPassage);
  const equalLenRehashed = {
    ...structuredClone(fragCapture),
    by_entry_key: subByEntryKey,
    attempts: [
      {
        ...structuredClone(fragCapture.attempts[0]!),
        accepted_fragment: {
          ...fragCapture.attempts[0]!.accepted_fragment!,
          text_sha256: fieldContractSha256(equalLenSubText)
        }
      }
    ],
    representation: {
      ...fragCapture.representation,
      final_passage_json_bytes: Buffer.byteLength(subJson, "utf8"),
      final_passage_text_bytes: Buffer.byteLength(subText, "utf8"),
      final_passage_sha256: fieldContractSha256(subJson),
      final_passage_text_sha256: fieldContractSha256(subText),
      enrichment_retention_bytes: recallRetentionBytes(subByEntryKey)
    }
  };
  expect(verifyPassageEnrichmentReplay(equalLenRehashed, fragRequest, firstAttempt.request_digest, fragExpectedFit).valid).toBe(false);
  const equalLenTamper = structuredClone(fragCapture);
  equalLenTamper.by_entry_key[entryKey].extra_fragments[0].text = equalLenSubText;
  expect(verifyPassageEnrichmentReplay(equalLenTamper, fragRequest, firstAttempt.request_digest, fragExpectedFit).valid).toBe(false);
  if (simUseFragment) {
    const equalLenSimCapture = structuredClone(withEnrichmentCapture);
    equalLenSimCapture.page_attempts[0]!.attempts.at(-1)!.passage_enrichment.by_entry_key[entryKey].extra_fragments[0].text = "Ceramics";
    expect(() => delivery.simulateRecallDelivery({ ...enrichedRow, pool_capture: equalLenSimCapture }, order)).toThrow("passage_enrichment replay differs");
  }

  // Tamper 2: Enrichment entry without a corresponding attempt -> REJECTED by simulator!
  const missingAttemptCapture = structuredClone(withEnrichmentCapture);
  missingAttemptCapture.page_attempts[0]!.attempts.at(-1)!.passage_enrichment.attempts = [];
  expect(() => delivery.simulateRecallDelivery({ ...enrichedRow, pool_capture: missingAttemptCapture }, order)).toThrow("passage_enrichment replay differs");

  // Tamper 3: Inflated allowance vs request delivery_budget -> REJECTED by simulator!
  const inflatedBudgetCapture = structuredClone(withEnrichmentCapture);
  inflatedBudgetCapture.page_attempts[0]!.attempts.at(-1)!.passage_enrichment.allowance.max_encoded_bytes += 4096;
  expect(() => delivery.simulateRecallDelivery({ ...enrichedRow, pool_capture: inflatedBudgetCapture }, order)).toThrow("passage_enrichment replay differs");

  // Tamper 4: Settled base bytes tampered vs simulator's own replayed fit -> REJECTED by simulator!
  const tamperedBaseCapture = structuredClone(withEnrichmentCapture);
  tamperedBaseCapture.page_attempts[0]!.attempts.at(-1)!.passage_enrichment.settled_base.bytes += 1;
  expect(() => delivery.simulateRecallDelivery({ ...enrichedRow, pool_capture: tamperedBaseCapture }, order)).toThrow("passage_enrichment replay differs");

  // Tamper 5: Attempt match tampered vs settled index entry's navigation.location -> REJECTED by simulator!
  const tamperedMatchCapture = structuredClone(withEnrichmentCapture);
  tamperedMatchCapture.page_attempts[0]!.attempts.at(-1)!.passage_enrichment.attempts[0]!.match = { start_byte: 0, end_byte: 1 };
  expect(() => delivery.simulateRecallDelivery({ ...enrichedRow, pool_capture: tamperedMatchCapture }, order)).toThrow("passage_enrichment replay differs");

  // Tamper 6: Claiming later occ-late-2 without earlier attempt while occ-late-1 still intersects match -> REJECTED against bound SQLite inventory!
  const skipOccEnrich = { [entryKey]: { open_at: occ2Start } };
  const skipOccPassage = projectPassageRecallResponse(baseWire, { enrichmentByEntryKey: skipOccEnrich });
  const skipOccJson = JSON.stringify(skipOccPassage);
  const skipOccText = renderPassageRecallText(skipOccPassage);
  const skippedOccSimCapture = structuredClone(withEnrichmentCapture);
  const skippedTarget = skippedOccSimCapture.page_attempts[0]!.attempts.at(-1)!.passage_enrichment;
  const { accepted_fragment: _dropSimFrag, ...simAttemptBase } = skippedTarget.attempts[0]!;
  skippedTarget.by_entry_key = skipOccEnrich;
  skippedTarget.attempts = [
    {
      ...simAttemptBase,
      verified_occurrence: {
        occurrence_id: "occ-late-2",
        start_byte: occ2Start,
        end_byte: bodyBytes,
        recorded_role: "assistant"
      },
      read_window: {
        content_start: occ2Start,
        content_end: bodyBytes,
        bytes_read: bodyBytes - occ2Start
      },
      open_at: occ2Start
    }
  ];
  skippedTarget.representation = {
    ...skippedTarget.representation,
    final_passage_json_bytes: Buffer.byteLength(skipOccJson, "utf8"),
    final_passage_text_bytes: Buffer.byteLength(skipOccText, "utf8"),
    final_passage_sha256: fieldContractSha256(skipOccJson),
    final_passage_text_sha256: fieldContractSha256(skipOccText),
    enrichment_retention_bytes: recallRetentionBytes(skipOccEnrich)
  };
  expect(() => delivery.simulateRecallDelivery({ ...enrichedRow, pool_capture: skippedOccSimCapture }, order)).toThrow("passage_enrichment replay differs");

  // Harness presence-vs-omission settlement disagreement -> MUST report partial AND strip enrichment for the conflicted preparation!
  const conflictObs = structuredClone(observations[0]!);
  const conflictedPrepId = "prep-conflict-page0";
  let taggedConflictPage = false;
  for (const frame of conflictObs.observations) {
    const metaEv = frame.events.find((e: { kind: string }) => e.kind === "field_page_metadata") as { data?: Record<string, unknown> } | undefined;
    const pageAttemptsInFrame = frame.events.filter((e: { kind: string }) => e.kind === "field_page_attempt");
    const lastAttemptEv = pageAttemptsInFrame.at(-1) as { data?: Record<string, unknown> } | undefined;
    if (!taggedConflictPage && metaEv?.data !== undefined && lastAttemptEv?.data !== undefined) {
      metaEv.data.preparation_id = conflictedPrepId;
      lastAttemptEv.data.passage_enrichment = structuredClone(targetAttempt.passage_enrichment);
      taggedConflictPage = true;
    }
  }
  expect(taggedConflictPage).toBe(true);
  const conflictObsWithEvents = {
    ...conflictObs,
    observations: [
      ...conflictObs.observations,
      {
        ...structuredClone(observations[0]!.observations[0]!),
        request_id: 9901,
        events: [{ kind: "delivery_settlement", phase: "delivery", data: { preparation_id: conflictedPrepId, passage_settlement: { passage_enrichment: null } } }]
      },
      {
        ...structuredClone(observations[0]!.observations[0]!),
        request_id: 9902,
        events: [{ kind: "delivery_settlement", phase: "delivery", data: { preparation_id: conflictedPrepId } }]
      }
    ]
  };
  const conflictPoolCapture = await pool.captureRecallPool({ row, query: captured, observation: conflictObsWithEvents });
  expect(conflictPoolCapture.status).toBe("partial");
  expect(conflictPoolCapture.issues).toContain("conflicting_delivery_settlement");
  expect(conflictPoolCapture.page_attempts[0]!.attempts.at(-1)!.passage_enrichment).toBeUndefined();

  // Harness missing passage_settlement for prepared passage_enrichment -> MUST report partial and strip unsettled enrichment!
  const missingSettlementObs = structuredClone(observations[0]!);
  let attachedUnsettled = false;
  for (const frame of missingSettlementObs.observations) {
    const pageAttemptsInFrame = frame.events.filter((e: { kind: string }) => e.kind === "field_page_attempt");
    const lastAttemptEv = pageAttemptsInFrame.at(-1) as { data?: Record<string, unknown> } | undefined;
    if (lastAttemptEv?.data !== undefined && !attachedUnsettled) {
      lastAttemptEv.data.passage_enrichment = structuredClone(targetAttempt.passage_enrichment);
      attachedUnsettled = true;
    }
  }
  expect(attachedUnsettled).toBe(true);
  const unsettledCapture = await pool.captureRecallPool({ row, query: captured, observation: missingSettlementObs });
  expect(unsettledCapture.status).toBe("partial");
  expect(unsettledCapture.issues).toContain("passage_delivery_settlement_missing");
  expect(unsettledCapture.page_attempts[0]!.attempts.at(-1)!.passage_enrichment).toBeUndefined();

  // Fix 6: Live response_view="passage" through executeOrdinaryRecallEntry -> captureRecallPool -> simulateRecallDelivery!
  const passageObservations: OrdinaryEntryObservation[] = [];
  const passageEntry = await executeOrdinaryRecallEntry(
    {
      config: fixture.config,
      root: join(fixture.root, "ordinary-entry-live-passage"),
      response_view: "passage",
      queries: [{ query_key: captured.query_key, original_query: captured.original_query }]
    },
    (_key, obs) => { passageObservations.push(obs); }
  );
  expect(passageEntry.rows).toHaveLength(1);
  const passageQuery = passageEntry.rows[0]!;
  expect(passageQuery.status).toBe("complete");
  expect(passageQuery.pages.length).toBeGreaterThan(2);
  expect(passageQuery.pages[0]?.observation).toBe("observed");
  expect(passageQuery.pages[0]?.passage_output?.response_view).toBe("passage");
  expect(passageObservations).toHaveLength(1);
  const passageRow = {
    ...row,
    stop_cause: passageQuery.stop_cause,
    response_view: "passage",
    initial_request: passageQuery.pages[0]?.request ?? null
  };
  const livePassagePool = await pool.captureRecallPool({
    row: passageRow,
    query: passageQuery,
    observation: passageObservations[0]!
  });
  expect(livePassagePool.issues).toEqual([]);
  expect(livePassagePool.status).toBe("captured");
  const livePassageOut = livePassagePool.pages[0]!.passage_output!;
  expect(livePassageOut).toBeDefined();
  expect(new Set(passageQuery.pages.map(page => page.passage_output?.delivery_id)).size).toBe(passageQuery.pages.length);
  for (const [offset, page] of passageQuery.pages.entries()) {
    const liveOutput = page.passage_output!;
    const reconciled = livePassagePool.page_attempts[offset]!.attempts.at(-1)!.passage_enrichment!;
    expect(reconciled.settled_surface?.delivery_id).toBe(liveOutput.delivery_id);
    expect(reconciled.representation.final_passage_sha256).toBe(fieldContractSha256(JSON.stringify(liveOutput)));
    const text = page.envelope?.content[0]?.text;
    expect(typeof text).toBe("string");
    if (typeof text === "string") {
      expect(reconciled.representation.final_passage_text_sha256).toBe(fieldContractSha256(text));
    }
  }
  const liveOrder = delivery.observedAccessOrder(livePassagePool);
  const livePassageSim = delivery.simulateRecallDelivery({ ...passageRow, pool_capture: livePassagePool }, liveOrder);
  expect(livePassageSim.pages).toBe(passageQuery.pages.length);
  expect(livePassageSim.passage_enrichment?.representation.final_passage_sha256).toBe(
    fieldContractSha256(JSON.stringify(passageQuery.pages.at(-1)!.passage_output))
  );
  const changedLivePage = structuredClone(livePassagePool);
  changedLivePage.pages[1]!.passage_output.delivery_id = "unsettled_delivery";
  expect(() => delivery.simulateRecallDelivery({ ...passageRow, pool_capture: changedLivePage }, liveOrder))
    .toThrow("passage replay differs from live page");

  // Live MCP passage mismatch against reconciled settlement MUST flag passage_live_output_mismatch!
  const driftedPassageQuery = structuredClone(passageQuery);
  driftedPassageQuery.pages[0]!.passage_output = {
    ...driftedPassageQuery.pages[0]!.passage_output!,
    total_count: driftedPassageQuery.pages[0]!.passage_output!.total_count + 99
  };
  const driftedPool = await pool.captureRecallPool({
    row: passageRow,
    query: driftedPassageQuery,
    observation: passageObservations[0]!
  });
  expect(driftedPool.status).toBe("partial");
  expect(driftedPool.issues).toContain("passage_live_output_mismatch");
}, 120000);
