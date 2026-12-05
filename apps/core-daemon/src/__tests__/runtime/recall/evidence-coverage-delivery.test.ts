import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
const isolation = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary();
});
afterAll(() => { expect(isolation.violations).toEqual([]); isolation.restore(); });
import { createHash } from "node:crypto";
import { warmCjkSegmentation } from "@do-soul/alaya-cjk-segmentation";
import { QUESTION_TIME_PROPOSAL_PRODUCER_ID, indexEntryCacheKey, type EvidenceCondition, type QueryInterpretationProposal } from "@do-soul/alaya-protocol";
import { SourceIndexAcquisition, runConditionalFieldRecallWithReceipt, snapshotIdFromPin, type ObserverReaders } from "@do-soul/alaya-core";
import { prepareIndexedRecallProjection } from "@do-soul/alaya-storage";
import { STATEMENT_SESSION_IDLE_MS } from "../../../garden/statement-session/statement-session-closure.js";
import { createConditionalFieldObserverReaders, nominateNativeSources } from "../../../runtime/recall-read-worker/observer-operations.js";
import { prepareRecordedStatementIndex, RECORDED_STATEMENT_CONFIGURATION } from
  "../../../../../bench-runner/src/__tests__/support/recorded-statement-index.js";
import { CONTAINER, START, WORKSPACE, createStatementSessionEnvironment, hostMessages } from "../../garden/statement-session-fixture.js";
import { createRecallReadWorkerClient } from "../../../runtime/recall/recall-read-worker-client.js";
import { assertBuiltWorker, builtWorkerUrl } from "./recall-read-worker-client-fixture.js";
import { PROVIDER_FREE_WORKER_IMPORT } from "./source-semantic-index-acquisition.test-support.js";

type Environment = Awaited<ReturnType<typeof createStatementSessionEnvironment>>;
const environments: Environment[] = [];
afterEach(async () => { for (const environment of environments.splice(0)) await environment.close(); });
// Witness reads never initiate segmenter loading; the daemon worker warms it for segmented indexes.
beforeAll(async () => { expect(await warmCjkSegmentation()).toBe(true); });
const QUERY = "zzqx", ROUNDS = 7;
/** Condition one is witnessed only by round 6 (outside the first five); condition two only by round 4 (slot 5).
 * Every statement key comes from a user message; only round 6's key states its day ("today"). */
const STATEMENTS = ["The user planted bed six.", "The user planted bed four."];
const CONDITIONS: readonly EvidenceCondition[] = STATEMENTS.map(statement => ({ statement, speaker: "user", anchors: [] }));
const DEMANDS: Record<string, number[]> = { [QUERY]: [1, 0, 0, 0], [STATEMENTS[0]!]: [0, 0, 1, 0], [STATEMENTS[1]!]: [0, 0, 0, 1] };
/** The production ordinary request budget used by the frozen B0 rows. */
const PRODUCTION_BUDGET = { schema_version: 1 as const, work_units: 9984, memory_bytes: 999610,
  page_budget: 5, finalization_reserve: 100, min_envelope: 10 };

function configuration(providerKind: string) {
  return { ...RECORDED_STATEMENT_CONFIGURATION, profile: { ...RECORDED_STATEMENT_CONFIGURATION.profile,
    provider_kind: providerKind, model_id: "recorded-4-axis", dimensions: 4 } };
}

/** Rounds rank by their message vectors in round order; each round has one statement key. */
async function publishedRounds(providerKind = "local_onnx", keyRole: "user" | "assistant" = "user", unkeyedRound = -1, suffix = "",
  assistantSuffix = "") {
  const env = await createStatementSessionEnvironment(); environments.push(env);
  const turns = Array.from({ length: ROUNDS }, (_, k) => [{ role: "user" as const, content: `Round ${k}: I planted bed ${k}.${suffix}` },
    { role: "assistant" as const, content: keyRole === "user" ? "Noted." : `Noted. Round ${k}.${assistantSuffix}` }]);
  // The host reports when the session happened; it is each root's recorded event time.
  await env.capture({ container: CONTAINER, messages: hostMessages(turns, 0, START) });
  env.advance(STATEMENT_SESSION_IDLE_MS);
  await env.processSession(env.provider(text => {
    if (text.includes(`Round ${unkeyedRound}`)) return [];
    return (keyRole === "user" ? text.startsWith("Round ") : text.startsWith("Noted."))
      ? [{ text: `The user planted a garden bed (${text.slice(0, 7)})${text.startsWith("Round 6") ? ` on ${DAY}` : ""}.`, relation: "garden" }] : [];
  }));
  const roots = env.roots();
  expect(roots).toHaveLength(ROUNDS);
  const config = configuration(providerKind);
  const { generation } = prepareRecordedStatementIndex(env.database, WORKSPACE, source => {
    const round = roots.indexOf(source.target.root_id);
    if (round === -1) return [0, 1, 0, 0];
    if (source.auxiliary === undefined) return [1, 0.2 * (round + 1), 0, 0];
    return round === 6 ? [0.3, 0, 1, 0] : round === 4 ? [0.3, 0, 0, 1] : [0.5, 1, 0, 0];
  }, config);
  prepareIndexedRecallProjection(env.database);
  const prepare = (statements?: readonly string[]) => SourceIndexAcquisition.prepareQuery({ navigation: QUERY,
    ...(statements === undefined ? {} : { evidence_statements: statements }), selection: generation.selection,
    signal: new AbortController().signal, remainingMs: () => 60_000,
    bind: async () => ({ status: "ready" as const, profile: config.profile, profile_id: generation.selection.profile_id,
      embedInputs: async inputs => inputs.map(input => ({ status: "embedded" as const, input_id: input.input_id,
        input_digest: input.input_id, vector: Float32Array.from(DEMANDS[input.text]!), token_count: 1, truncated: false })) }) });
  return { env, roots, prepare };
}

const DAY = START.slice(0, 10);
const proposal = (conditions: readonly EvidenceCondition[], timed = false, derived = false): QueryInterpretationProposal => ({ schema_version: 1,
  original_query_digest: `sha256:${createHash("sha256").update(QUERY, "utf8").digest("hex")}`,
  producer_id: QUESTION_TIME_PROPOSAL_PRODUCER_ID, producer_version: "1",
  ...(timed ? { question_time: { interpretation_clock: START, intervals: [{ start: DAY, end: DAY }] } } : {}),
  ...(conditions.length === 0 ? {} : { evidence_conditions: conditions, ...(derived ? { evidence_relation: "derived" as const } : {}) }) });

function request(env: Environment, readers: ObserverReaders, conditions?: readonly EvidenceCondition[], timed = false, derived = false) {
  return { workspace_id: WORKSPACE, query_text: QUERY, readers,
    snapshot_id: snapshotIdFromPin(WORKSPACE, readers.snapshotPin!(WORKSPACE)), budget: PRODUCTION_BUDGET,
    interpretation_clock: START, as_of: START, expires_at: "2099-01-01T00:00:00.000Z", authorized_scopes: ["project"],
    enumeration_policy: "native_query" as const, result_kind_view: "source_only" as const,
    protocol_version: 1 as const, supported_result_kinds: ["memory_entry", "source_evidence"] as const,
    supports_source_evidence: true, supports_product_updates: true,
    ...(conditions === undefined && !timed ? {} : { interpretation_proposal: proposal(conditions ?? [], timed, derived) }) };
}

/** Every delivered source root across continuation pages, through the real SQLite field. */
function sourceOrder(env: Environment, readers: ObserverReaders, conditions?: readonly EvidenceCondition[], timed = false): string[] {
  return sourceDelivery(env, readers, conditions, timed).map(row => row.root);
}

function sourceDelivery(env: Environment, readers: ObserverReaders, conditions?: readonly EvidenceCondition[], timed = false,
  derived = false): { root: string; span: readonly [number, number] | null }[] {
  const initial = request(env, readers, conditions, timed, derived), ids: { root: string; span: readonly [number, number] | null }[] = [],
    pageSizes: number[] = [];
  let continuation: ReturnType<typeof runConditionalFieldRecallWithReceipt>["index"]["continuation"] | undefined;
  for (let page = 0; page < 10 && continuation !== null; page++) {
    const result = env.database.connection.transaction(() => runConditionalFieldRecallWithReceipt(
      { ...initial, ...(continuation === undefined ? {} : { continuation }) }))();
    expect(result.index.result_version).toBe("ordinary-native-field.v16");
    const delivered = result.index.entries.flatMap(entry => entry.target.kind === "source_evidence" ? [{ root: entry.target.root_id,
      span: entry.target.span === undefined ? null : [entry.target.span.content_start, entry.target.span.content_end] as const }] : []);
    ids.push(...delivered); pageSizes.push(delivered.length);
    continuation = result.index.continuation;
  }
  expect(continuation).toBeNull();
  // The first five close the first page, so a permutation straddles the continuation boundary.
  expect(pageSizes[0]).toBe(5);
  return ids;
}

it("keeps today's order without conditions and injects a late typed witness while protecting a serving slot", async () => {
  const { env, roots, prepare } = await publishedRounds();
  const bare = await prepare(), covered = await prepare(STATEMENTS);
  expect(covered.evidence?.map(route => route.vector.status)).toEqual(["available", "available"]);
  const plain = createConditionalFieldObserverReaders(env.database, [], bare.vector);
  const baseline = sourceOrder(env, plain);
  expect(baseline).toEqual(roots);
  // Conditions without prepared vectors, or vectors without admitted conditions, leave the order byte-identical.
  expect(sourceOrder(env, plain, CONDITIONS)).toEqual(baseline);
  const prepared = createConditionalFieldObserverReaders(env.database, [], covered.vector, undefined, "allowance", covered.evidence);
  expect(sourceOrder(env, prepared)).toEqual(baseline);
  // Round 4 tops statement two at slot 5 and is protected; round 6 replaces round 3 and exchanges into its former tail slot.
  const expected = [roots[0], roots[1], roots[2], roots[6], roots[4], roots[5], roots[3]];
  expect(sourceOrder(env, prepared, CONDITIONS)).toEqual(expected);
  // Membership is unchanged: no root leaves the order.
  expect(new Set(expected)).toEqual(new Set(roots));
  // Same vectors, but no key witnesses condition one: an assistant condition, or an anchor (from the question)
  // that no key or message contains, leaves the order as is.
  expect(sourceOrder(env, prepared, [{ ...CONDITIONS[0]!, speaker: "assistant" }, CONDITIONS[1]!])).toEqual(baseline);
  expect(sourceOrder(env, prepared, [{ ...CONDITIONS[0]!, anchors: [QUERY] }, CONDITIONS[1]!])).toEqual(baseline);
  // Under a question window the window is each condition's time dimension: round 6 states its day inside it and
  // stays a necessary witness; round 4 is undated, so condition two has only possible witnesses and no top.
  const timed = sourceOrder(env, prepared, undefined, true);
  expect(timed.slice(0, 5)).not.toContain(roots[6]);
  const timedExpected = [...timed];
  const r6At = timed.indexOf(roots[6]!);
  timedExpected[4] = roots[6]!;
  timedExpected[r6At] = timed[4]!;
  expect(sourceOrder(env, prepared, CONDITIONS, true)).toEqual(timedExpected);
  expect(sourceOrder(env, prepared, [CONDITIONS[1]!], true)).toEqual(timed);

  const nominated = env.database.connection.transaction(() => nominateNativeSources(env.database,
    { workspaceId: WORKSPACE, query: QUERY, authorizedScopes: ["project"], budget: { work_units: 0, memory_bytes: 0 },
      evidenceConditions: CONDITIONS }, covered.vector, undefined, "allowance", covered.evidence))();
  expect(nominated.association).toMatchObject({ statements: 2, decision: { refused: null, applied: false } });
  expect(nominated.association!.roots).toHaveLength(ROUNDS);
  expect(nominated.result?.resource_refusals).toEqual([]);
  // Request-funded library acquisition carries no association quote and never computes coverage.
  expect(env.database.connection.transaction(() => nominateNativeSources(env.database,
    { workspaceId: WORKSPACE, query: QUERY, authorizedScopes: ["project"], budget: { work_units: 10_000_000, memory_bytes: 64_000_000 },
      evidenceConditions: CONDITIONS }, covered.vector, undefined, "request", covered.evidence))().association).toBeUndefined();
});

it("opens every witnessing root at its witness message and keeps its prefix reachable", async () => {
  const { env, roots, prepare } = await publishedRounds();
  const covered = await prepare(STATEMENTS);
  const readers = createConditionalFieldObserverReaders(env.database, [], covered.vector, undefined, "allowance", covered.evidence);
  const bare = sourceDelivery(env, createConditionalFieldObserverReaders(env.database, [], (await prepare()).vector));
  expect(bare.every(row => row.span?.[0] === 0)).toBe(true);
  const opened = sourceDelivery(env, readers, CONDITIONS), derived = sourceDelivery(env, readers, CONDITIONS, false, true);
  const body = (root: string) => Buffer.from((env.database.connection.prepare("select source_body from source_records where record_id=?")
    .get(root) as { source_body: string }).source_body, "utf8");
  // Every round's user key witnesses the conditions, so each root opens at exactly its user message.
  for (const { root, span } of opened) {
    const text = body(root).subarray(span![0], span![1]).toString("utf8");
    expect(span![0]).toBeGreaterThan(0);
    expect(text).toContain(`Round ${roots.indexOf(root)}: I planted bed ${roots.indexOf(root)}.`);
    expect(text).not.toContain("Noted.");
  }
  // Derived places rank 2-5 complementary variants immediately after slot 5; every root opens at the same witness message.
  expect(derived.slice(0, 5)).toEqual(opened.slice(0, 5));
  expect(derived.map(row => row.root)).toEqual([roots[0], roots[1], roots[2], roots[6], roots[4], roots[3], roots[5]]);
  expect(new Map(derived.map(row => [row.root, row.span]))).toEqual(new Map(opened.map(row => [row.root, row.span])));
  // The prefix before an opening is one explicit range away.
  const initial = request(env, readers, CONDITIONS), first = env.database.connection.transaction(() => runConditionalFieldRecallWithReceipt(initial))();
  const target = first.index.entries.find(row => row.target.kind === "source_evidence")!.target;
  if (target.kind !== "source_evidence") throw new Error("source entry required");
  const start = target.span!.content_start;
  const prefix = env.database.connection.transaction(() => runConditionalFieldRecallWithReceipt({ ...initial, continuation: first.index.continuation!,
    payload_continuation: { schema_version: 1, purpose: "payload_expansion", target, start_offset: 0, end_offset: start } }))();
  const got = prefix.index.entries.find(row => row.target.kind === "source_evidence" && row.target.root_id === target.root_id);
  expect(got?.target).toMatchObject({ span: { content_start: 0, content_end: start } });
});

it("never embeds condition statements through a non-local provider and keeps the base order", async () => {
  const { env, roots, prepare } = await publishedRounds("recorded-fixture");
  const covered = await prepare(STATEMENTS);
  expect(covered.vector.status).toBe("available");
  expect(covered.evidence?.map(route => route.vector)).toEqual(Array(2).fill(
    { status: "unavailable", reason: "evidence_statement_requires_local_inference" }));
  expect(covered.evidence?.every(route => route.receipt.submitted_inputs === 0)).toBe(true);
  const readers = createConditionalFieldObserverReaders(env.database, [], covered.vector, undefined, "allowance", covered.evidence);
  expect(sourceOrder(env, readers, CONDITIONS)).toEqual(roots);
});

it("uses unkeyed physical messages for prompt openings and ordinary roots through the built worker", async () => {
  assertBuiltWorker();
  const { env, roots, prepare } = await publishedRounds("local_onnx", "assistant", 0);
  const covered = await prepare(STATEMENTS), bare = await prepare();
  const conditions = CONDITIONS.map(condition => ({ ...condition, speaker: "assistant" as const }));
  const readers = createConditionalFieldObserverReaders(env.database, [], covered.vector, undefined, "allowance", covered.evidence);
  const body = (root: string) => (env.database.connection.prepare("SELECT source_body FROM source_records WHERE record_id=?")
    .get(root) as { source_body: string }).source_body;
  const messages = (root: string) => (env.database.connection.prepare("SELECT canonical_inventory FROM source_host_inventories WHERE record_id=?")
    .get(root) as { canonical_inventory: string }).canonical_inventory;
  const bareDelivered = sourceDelivery(env, createConditionalFieldObserverReaders(env.database, [], bare.vector));
  expect(bareDelivered).toHaveLength(ROUNDS);
  for (const [index, row] of bareDelivered.entries()) {
    const occurrences = JSON.parse(messages(row.root)).occurrences as { utf8_span: [number, number] }[];
    const expectedEnd = index < PRODUCTION_BUDGET.page_budget
      ? occurrences[0]!.utf8_span[1]
      : Buffer.byteLength(body(row.root));
    expect(row.span).toEqual([0, expectedEnd]);
  }
  const units = new Map(roots.map((root, index) => {
    const occurrences = JSON.parse(messages(root)).occurrences as { utf8_span: [number, number] }[];
    return [root, index === 0 ? [0, occurrences[0]!.utf8_span[1]] : [occurrences[0]!.utf8_span[0], occurrences[1]!.utf8_span[1]]];
  }));
  const delivered = sourceDelivery(env, readers, conditions);
  expect(new Set(delivered.map(row => row.root))).toEqual(new Set(roots));
  for (const row of delivered) expect(row.span).toEqual(units.get(row.root));
  process.execArgv.push(PROVIDER_FREE_WORKER_IMPORT);
  let client;
  try { client = createRecallReadWorkerClient({ databaseFilename: env.filename, workerUrl: builtWorkerUrl, workerCount: 1 })!; }
  finally { process.execArgv.splice(process.execArgv.lastIndexOf(PROVIDER_FREE_WORKER_IMPORT), 1); }
  try {
    await client.ready();
    const { readers: _readers, ...base } = request(env, readers, conditions);
    // No prepared conditions means no association. Ordinary delivery still opens one physical unit.
    const run = async (pageBudget: number) => {
      const initial = { ...base, budget: { ...base.budget, page_budget: pageBudget }, prepared_query: bare };
      const seen: { root: string; span: readonly [number, number] }[] = [];
      let page = await client!.conditionalFieldPort.recall(initial);
      for (let count = 0; count < 10; count++) {
        for (const entry of page.index.entries) if (entry.target.kind === "source_evidence") {
          const span = entry.target.span!;
          const occurrences = JSON.parse(messages(entry.target.root_id)).occurrences as { utf8_span: [number, number] }[];
          expect([span.content_start, span.content_end]).toEqual([0, occurrences[0]!.utf8_span[1]]);
          expect(page.previews[indexEntryCacheKey(entry)]).toBe(Buffer.from(body(entry.target.root_id)).subarray(0, span.content_end).toString("utf8"));
          seen.push({ root: entry.target.root_id, span: [span.content_start, span.content_end] });
        }
        if (page.index.continuation === null) return seen;
        await client!.conditionalFieldPort.acknowledge!(page.preparation_id!, page.index, new Map(Object.entries(page.previews)));
        if (count === 0) {
          const entry = page.index.entries[0]!, target = entry.target;
          if (target.kind !== "source_evidence") throw new Error("source entry required");
          const tail = await client!.conditionalFieldPort.recall({ ...initial, continuation: page.index.continuation,
            payload_continuation: { schema_version: 1, purpose: "payload_expansion", target,
              start_offset: target.span!.content_end, byte_budget: 65536 } });
          expect(Object.values(tail.previews)).toContain(Buffer.from(body(target.root_id)).subarray(target.span!.content_end).toString("utf8"));
          expect(tail.index.entries[0]!.target).toMatchObject({ span: { content_complete: true } });
        }
        page = await client!.conditionalFieldPort.recall({ ...initial, continuation: page.index.continuation });
      }
      throw new Error("membership continuation did not finish");
    };
    expect(await run(1)).toEqual(await run(5));
  } finally { await client.close(); }
}, 30_000);

it.each(["oversized", "empty", "unreadable"] as const)("keeps the chosen %s unit range stable while transmitting bounded fragments", async mode => {
  assertBuiltWorker();
  const { env, roots, prepare } = await publishedRounds("local_onnx", "user", -1, "猫😀".repeat(700));
  const bare = await prepare(), readers = createConditionalFieldObserverReaders(env.database, [], bare.vector);
  const expectedEnds = new Map(roots.map(root => {
    const message = env.database.connection.prepare("SELECT end_offset FROM source_spans WHERE record_id=? AND purpose='message' ORDER BY end_offset LIMIT 1")
      .get(root) as { end_offset: number };
    const chunk = env.database.connection.prepare("SELECT octet_length(body) AS bytes FROM retained_source_chunks WHERE root_id=? AND start_offset=0")
      .get(root) as { bytes: number };
    expect(message.end_offset).toBeGreaterThan(4096);
    return [root, mode === "oversized" ? message.end_offset : chunk.bytes];
  }));
  if (mode === "empty") env.database.connection.prepare("DELETE FROM source_spans").run();
  if (mode === "unreadable") env.database.connection.prepare("UPDATE source_spans SET producer_version='corrupt'").run();
  process.execArgv.push(PROVIDER_FREE_WORKER_IMPORT);
  let client;
  try { client = createRecallReadWorkerClient({ databaseFilename: env.filename, workerUrl: builtWorkerUrl, workerCount: 1 })!; }
  finally { process.execArgv.splice(process.execArgv.lastIndexOf(PROVIDER_FREE_WORKER_IMPORT), 1); }
  try {
    await client.ready();
    const { readers: _readers, ...base } = request(env, readers, CONDITIONS);
    const run = async (pageBudget: number) => {
      const initial = { ...base, budget: { ...base.budget, page_budget: pageBudget }, prepared_query: bare };
      const ranges: [string, number, number][] = [];
      let page = await client!.conditionalFieldPort.recall(initial), reconstructed = false;
      for (let count = 0; count < 10; count++) {
        for (const entry of page.index.entries) if (entry.target.kind === "source_evidence") {
          const range = entry.navigation?.evidence_variant?.support_span;
          expect(range).toEqual({ start_byte: 0, end_byte: expectedEnds.get(entry.target.root_id) });
          ranges.push([entry.target.root_id, range!.start_byte, range!.end_byte]);
        }
        if (page.index.continuation === null) { expect(reconstructed).toBe(true); return ranges; }
        await client!.conditionalFieldPort.acknowledge!(page.preparation_id!, page.index, new Map(Object.entries(page.previews)));
        const entry = page.index.entries.find(row => row.target.kind === "source_evidence" && row.target.root_id === roots[1]);
        if (entry?.target.kind === "source_evidence") {
          let target = entry.target, joined = page.previews[indexEntryCacheKey(entry)]!;
          const range = entry.navigation!.evidence_variant!.support_span;
          for (let part = 0; !target.span!.content_complete && part < 10; part++) {
            const offset = target.span!.content_end;
            const expanded = await client!.conditionalFieldPort.recall({ ...initial, continuation: page.index.continuation,
              payload_continuation: { schema_version: 1, purpose: "payload_expansion", target, start_offset: offset,
                ...(offset < range.end_byte ? { end_offset: range.end_byte } : {}), byte_budget: 2048 } });
            const row = expanded.index.entries[0]!;
            if (row.target.kind !== "source_evidence") throw new Error("source expansion required");
            expect(row.target.span!.content_start).toBe(offset);
            expect(row.target.span!.content_end).toBeGreaterThan(offset);
            joined += expanded.previews[indexEntryCacheKey(row)]!; target = row.target;
          }
          expect(target.span!.content_complete).toBe(true);
          const source = env.database.connection.prepare("SELECT source_body FROM source_records WHERE record_id=?")
            .get(target.root_id) as { source_body: string };
          expect(joined).toBe(source.source_body); reconstructed = true;
        }
        page = await client!.conditionalFieldPort.recall({ ...initial, continuation: page.index.continuation });
      }
      throw new Error("membership continuation did not finish");
    };
    expect(await run(1)).toEqual(await run(5));
  } finally { await client.close(); }
}, 30_000);

it("delivers the same permutation through the built worker under the production grant", async () => {
  assertBuiltWorker();
  const { env, roots, prepare } = await publishedRounds();
  const covered = await prepare(STATEMENTS);
  const readers = createConditionalFieldObserverReaders(env.database, [], covered.vector, undefined, "allowance", covered.evidence);
  const expected = sourceOrder(env, readers, CONDITIONS);
  expect(expected).toEqual([roots[0], roots[1], roots[2], roots[6], roots[4], roots[5], roots[3]]);

  process.execArgv.push(PROVIDER_FREE_WORKER_IMPORT);
  let client;
  try { client = createRecallReadWorkerClient({ databaseFilename: env.filename, workerUrl: builtWorkerUrl, workerCount: 1 })!; }
  finally { process.execArgv.splice(process.execArgv.lastIndexOf(PROVIDER_FREE_WORKER_IMPORT), 1); }
  try {
    await client.ready();
    const { readers: _readers, ...base } = request(env, readers, CONDITIONS);
    const initial = { ...base, prepared_query: covered };
    const observed = await client.observeSourceSemantics({ max_events: 2048, max_bytes: 524288, capture_page_attempts: true },
      () => client!.conditionalFieldPort.recall(initial));
    if (observed.outcome.status !== "success") throw observed.outcome.error;
    const facts = observed.observations.flatMap(frame => frame.events);
    expect(facts.find(event => event.kind === "source_index_acquisition" && (event.data as { kind: string }).kind === "acquisition_complete")?.data)
      .toMatchObject({ statement_association: { status: "ready", roots: ROUNDS, keys: ROUNDS, statements: 2 } });
    // Only per-root coverage crosses into the field; it fits the production field grant.
    expect(facts.filter(event => event.kind === "statement_association_retention").map(event => event.data)).toEqual([
      expect.objectContaining({ stage: "source_retention", status: "retained" }),
      expect.objectContaining({ stage: "field_admission", status: "retained" })
    ]);
    expect(facts.find(event => event.kind === "field_access_order")?.data).toMatchObject({ evidence_coverage: {
      status: "permuted", statements: 2, top_source_positions: [7, 5],
      injections: [{ statement: 0, root_position: 7, status: "injected", slot: 4 }], reason: null } });
    const delivered: string[] = [];
    let page = observed.outcome.value, pageCount = 0;
    while (true) {
      delivered.push(...page.index.entries.flatMap(entry => entry.target.kind === "source_evidence" ? [entry.target.root_id] : []));
      pageCount++;
      if (page.index.continuation === null) break;
      if (page.preparation_id === undefined) throw new Error("worker delivery preparation required");
      await client.conditionalFieldPort.acknowledge!(page.preparation_id, page.index, new Map(Object.entries(page.previews)));
      page = await client.conditionalFieldPort.recall({ ...initial, continuation: page.index.continuation });
      expect(pageCount).toBeLessThan(10);
    }
    expect(pageCount).toBeGreaterThan(1);
    expect(delivered).toEqual(expected);

    // A field grant that fits base nominations but not the optional coverage discards it before admission
    // instead of failing acquisition.
    // Field memory is a non-linear share of the request grant, so search the request grant.
    const admissionOf = (frames: readonly { events: readonly { kind: string; data: unknown }[] }[]) => frames.flatMap(frame => frame.events)
      .find(event => event.kind === "statement_association_retention" && (event.data as { stage: string }).stage === "field_admission")
      ?.data as { required_bytes: number; available_bytes: number; retained_bytes: number } | undefined;
    const admitted = admissionOf(observed.observations)!;
    expect(admitted).toMatchObject({ available_bytes: 933818 });
    expect(admitted.retained_bytes).toBeGreaterThan(0);
    const baseBytes = admitted.required_bytes - admitted.retained_bytes;
    let low = 0, high = initial.budget.memory_bytes, limited: Awaited<ReturnType<typeof client.observeSourceSemantics>> | undefined;
    for (let attempt = 0; attempt < 32 && limited === undefined && high - low > 1; attempt++) {
      const memory = Math.floor((low + high) / 2);
      const probe = await client.observeSourceSemantics({ max_events: 2048, max_bytes: 524288 },
        () => client!.conditionalFieldPort.recall({ ...initial, budget: { ...initial.budget, memory_bytes: memory } }));
      const fact = probe.outcome.status === "success" ? admissionOf(probe.observations) : undefined;
      if (fact === undefined || fact.available_bytes < baseBytes) low = memory;
      else if (fact.available_bytes >= admitted.required_bytes) high = memory;
      else limited = probe;
    }
    if (limited === undefined) throw new Error("no field grant between base and base plus coverage");
    if (limited.outcome.status !== "success") throw limited.outcome.error;
    const limitedFacts = limited.observations.flatMap(frame => frame.events);
    expect(limitedFacts.filter(event => event.kind === "statement_association_retention").map(event => event.data))
      .toContainEqual(expect.objectContaining({ stage: "field_admission", status: "discarded",
        reason: "field_retained_statement_association", retained_bytes: 0 }));
    // Such a grant leaves no room to navigate: the page is empty rather than ordered without coverage.
    expect(limitedFacts.some(event => event.kind === "field_access_order")).toBe(false);
  } finally { await client.close(); }
}, 60_000);

it("defers a partially fitting assistant witness opening intact to page two through the built worker", async () => {
  assertBuiltWorker();
  const { env, roots, prepare } = await publishedRounds("local_onnx", "assistant", 0, " user-pad".repeat(40), " assistant-pad".repeat(40));
  const covered = await prepare(STATEMENTS);
  const conditions = CONDITIONS.map(condition => ({ ...condition, speaker: "assistant" as const }));
  const readers = createConditionalFieldObserverReaders(env.database, [], covered.vector, undefined, "allowance", covered.evidence);
  const messages = (root: string) => JSON.parse((env.database.connection
    .prepare("SELECT canonical_inventory FROM source_host_inventories WHERE record_id=?")
    .get(root) as { canonical_inventory: string }).canonical_inventory).occurrences as { utf8_span: [number, number] }[];
  const body = (root: string) => (env.database.connection.prepare("SELECT source_body FROM source_records WHERE record_id=?")
    .get(root) as { source_body: string }).source_body;
  const slot1Occurrences = messages(roots[0]!), slot2Occurrences = messages(roots[1]!);

  process.execArgv.push(PROVIDER_FREE_WORKER_IMPORT);
  let client;
  try { client = createRecallReadWorkerClient({ databaseFilename: env.filename, workerUrl: builtWorkerUrl, workerCount: 1 })!; }
  finally { process.execArgv.splice(process.execArgv.lastIndexOf(PROVIDER_FREE_WORKER_IMPORT), 1); }
  try {
    await client.ready();
    const { readers: _readers, ...base } = request(env, readers, conditions);
    const initial = { ...base, prepared_query: covered,
      delivery_budget: { max_total_tokens: 1400, max_encoded_bytes: 1_000_000 } };
    const page1 = await client.conditionalFieldPort.recall(initial);
    expect(page1.index.continuation).not.toBeNull();
    expect(page1.index.entries).toHaveLength(1);
    expect(page1.index.entries[0]!.target).toMatchObject({
      kind: "source_evidence", root_id: roots[0],
      span: { content_start: 0, content_end: slot1Occurrences[0]!.utf8_span[1], content_complete: false }
    });

    await client.conditionalFieldPort.acknowledge!(page1.preparation_id!, page1.index, new Map(Object.entries(page1.previews)));
    const page2 = await client.conditionalFieldPort.recall({ ...initial, continuation: page1.index.continuation! });
    const slot2 = page2.index.entries[0]!;
    expect(slot2.navigation?.evidence_variant?.condition).toBeTypeOf("number");
    expect(slot2.target).toMatchObject({
      kind: "source_evidence", root_id: roots[1],
      span: { content_start: slot2Occurrences[0]!.utf8_span[0], content_end: slot2Occurrences[1]!.utf8_span[1], content_complete: true }
    });
    const slot2Preview = page2.previews[indexEntryCacheKey(slot2)];
    expect(slot2Preview).toBe(Buffer.from(body(roots[1]!))
      .subarray(slot2Occurrences[0]!.utf8_span[0], slot2Occurrences[1]!.utf8_span[1]).toString("utf8"));
    expect(slot2Preview).toContain("Round 1: I planted bed 1.");
    expect(slot2Preview).toContain("Noted. Round 1.");
  } finally { await client.close(); }
}, 30_000);
