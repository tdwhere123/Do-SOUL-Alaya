import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { installProviderFreeBoundary } from "../../../../../../scripts/test-support/provider-free/provider-free-boundary.js";
import type { QueryInterpretationProposal } from "@do-soul/alaya-protocol";

const boundary = installProviderFreeBoundary();
const { prepareIndexedRecallProjection } = await import("@do-soul/alaya-storage");
const { runConditionalFieldRecallWithReceipt, snapshotIdFromPin } = await import("@do-soul/alaya-core");
const { QUESTION_TIME_PROPOSAL_PRODUCER_ID } = await import("@do-soul/alaya-protocol");
const { fixture, configuration, WORKSPACE } = await import("../../../../../../packages/storage/src/__tests__/repos/source-index/source-index-fixture.js");
const { publishIndex, queryInput } = await import("../../../../../../packages/core/src/__tests__/source-index/source-index-acquisition-fixture.js");
const { createConditionalFieldObserverReaders, nominateNativeSources } = await import("../../../runtime/recall-read-worker/observer-operations.js");
const { SourceSemanticObserver } = await import("../../../runtime/recall-read-worker/source-semantic-observation.js");
const opened: ReturnType<typeof fixture>[] = [];
afterEach(() => { vi.restoreAllMocks(); for (const env of opened.splice(0)) env.database.close(); });
afterAll(() => { expect(boundary.violations).toEqual([]); boundary.restore(); });
const clock = "2026-09-07T00:00:00.000Z";
const proposal: QueryInterpretationProposal = { schema_version: 1, producer_id: QUESTION_TIME_PROPOSAL_PRODUCER_ID,
  original_query_digest: `sha256:${createHash("sha256").update("needle").digest("hex")}`, question_time: { interpretation_clock: clock,
    intervals: [{ start: "2020-01-02", end: "2020-01-02" }] } };

function setup() {
  const env = fixture(":memory:"); opened.push(env);
  prepareIndexedRecallProjection(env.database);
  const { config, records } = publishIndex(env, [
    { id: "old", body: "needle a", vectors: [[1, 0, 0]], eventTime: "2020-01-01T00:00:00.000Z" },
    { id: "preferred", body: "needle a", vectors: [[0, 1, 0]], eventTime: "2020-01-02T23:59:59.999Z" },
    { id: "unknown", body: "needle a", vectors: [[0, 0, 1]], eventTime: null }
  ], configuration());
  const vector = queryInput(config).vector;
  const readers = createConditionalFieldObserverReaders(env.database, [], vector);
  const request = { workspace_id: WORKSPACE, query_text: "needle", readers,
    snapshot_id: snapshotIdFromPin(WORKSPACE, readers.snapshotPin!(WORKSPACE)),
    budget: { schema_version: 1 as const, work_units: 100_000, memory_bytes: 4_000_000,
      page_budget: 4, finalization_reserve: 512, min_envelope: 10 },
    interpretation_clock: clock, as_of: clock, expires_at: "2099-01-01T00:00:00.000Z", authorized_scopes: ["project"],
    enumeration_policy: "native_query" as const, result_kind_view: "source_only" as const,
    protocol_version: 1 as const, supported_result_kinds: ["memory_entry", "source_evidence"] as const,
    supports_source_evidence: true, supports_product_updates: true };
  return { env, records, vector, request };
}

describe("question-time native ordinary boundary", () => {
  it("carries the admitted proposal through compilation, native SQLite and first delivery", () => {
    const { env, request, records } = setup();
    const capture = vi.fn(request.readers.nominateSources!);
    const result = env.database.connection.transaction(() => runConditionalFieldRecallWithReceipt({ ...request,
      readers: { ...request.readers, nominateSources: capture }, interpretation_proposal: proposal }))();
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture.mock.calls[0]![0].questionTime).toEqual(proposal.question_time);
    const id = records.find(record => record.source_id === "preferred")!.record_id;
    expect(result.index.entries[0]?.target).toMatchObject({ root_id: id });
    expect(result.index.entries).toHaveLength(3);
    expect(result.execution_receipt.actual?.phases.acquire?.native_bytes).toBeGreaterThan(0);
    expect(capture.mock.results[0]!.value.result.accounting.attempted).toBeLessThanOrEqual(128);
  });

  it("does not turn preference into a hard filter or override public since/until", () => {
    const { env, request, records } = setup();
    const nominate = vi.fn(request.readers.nominateSources!);
    const result = env.database.connection.transaction(() => runConditionalFieldRecallWithReceipt({ ...request,
      readers: { ...request.readers, nominateSources: nominate },
      interpretation_proposal: proposal, since: "2020-01-01T00:00:00.000Z", until: "2020-01-01T23:59:59.999Z" }))();
    expect(result.index.entries.map(entry => entry.target.kind === "source_evidence" ? entry.target.root_id : null))
      .toEqual([records.find(record => record.source_id === "old")!.record_id]);
    expect(nominate.mock.calls[0]![0].taskObservationBlock).toBe("source_guard");
  });

  it("reports source-bound eligibility separately from the unfiltered prefix without a task proposal", () => {
    const { env, vector } = setup();
    const observer = new SourceSemanticObserver(3, { max_events: 512, max_bytes: 262144 });
    env.database.connection.transaction(() => nominateNativeSources(env.database, {
      workspaceId: WORKSPACE, query: "needle", authorizedScopes: ["project"], sourceId: "old",
      questionTime: proposal.question_time!, budget: { work_units: 0, memory_bytes: 0 }
    }, vector, observer))();
    const fact = observer.finish("success").events.find(event => event.kind === "source_index_acquisition"
      && (event.data as { kind?: string }).kind === "source_task_inventory")?.data;
    expect(fact).toMatchObject({ state: "active", context: { block: null, source_id: "old" },
      original: expect.arrayContaining([expect.objectContaining({ source_id: "preferred" })]),
      eligible: [expect.objectContaining({ source_id: "old" })] });
  });

  it("preserves native fallback after failed time SQL and keeps zero request resources bounded", () => {
    const { env, vector } = setup();
    const input = { workspaceId: WORKSPACE, query: "needle", authorizedScopes: ["project"],
      questionTime: proposal.question_time!, budget: { work_units: 0, memory_bytes: 0 } };
    const query = (funding: "allowance" | "request", observer?: InstanceType<typeof SourceSemanticObserver>) =>
      env.database.connection.transaction(() => nominateNativeSources(env.database, input, vector, observer, funding))();
    const refusedObserver = new SourceSemanticObserver(1, { max_events: 512, max_bytes: 262144 });
    const refused = query("request", refusedObserver);
    expect(refused.result?.nominations).toEqual([]);
    expect(refused.result?.completion).not.toBe("complete");
    expect(refused.result?.resources).toMatchObject({ work: 0, memory_bytes: 0 });
    expect(refusedObserver.finish("success").events.some(event => event.kind === "source_index_acquisition"
      && (event.data as { kind?: string }).kind === "source_task_inventory")).toBe(false);
    env.database.connection.exec("ALTER TABLE evidence_capsules RENAME COLUMN retained_source_event_time TO missing_event_time");
    const failedObserver = new SourceSemanticObserver(2, { max_events: 512, max_bytes: 262144 });
    const failed = query("allowance", failedObserver);
    expect(failed.result?.nominations).toHaveLength(3);
    expect(failed.result?.completion).toBe("partial");
    expect(failed.result?.resource_refusals).toContainEqual({ stage: "nomination", phase: "question_time_read_failed" });
    const inventory = failedObserver.finish("success").events.find(event => event.kind === "source_index_acquisition"
      && (event.data as { kind?: string }).kind === "source_task_inventory");
    expect(inventory?.data).toMatchObject({ state: "unavailable", coverage: "partial", reason: "question_time_read_failed",
      original: expect.arrayContaining([expect.objectContaining({ target: expect.objectContaining({ kind: "source_evidence" }) })]) });
    expect(inventory?.data).not.toHaveProperty("eligible");
  });

  it("forwards prepared evidence vectors through request-funded nominateSources when budget permits vector scan", async () => {
    const { hashContentDigest, prepareSourceIndexDocument, sourceIndexProfileId } = await import("@do-soul/alaya-protocol");
    const { sourceEmbeddingInputDigest } = await import("../../../../../../packages/core/src/embedding-recall/source-embedding-runtime.js");
    const { publishMessages, publishStatement } = await import("../../../../../../packages/storage/src/__tests__/repos/source-index/source-template-fixture.js");
    const { BUDGET, fieldSha256 } = await import("../../../../../../packages/storage/src/__tests__/repos/source-index/source-index-fixture.js");
    const env = fixture(":memory:"); opened.push(env);
    prepareIndexedRecallProjection(env.database);
    const config = configuration({ window_bytes: 4096, max_input_tokens: 4096 });
    const profileId = sourceIndexProfileId(config.profile, fieldSha256);
    const pub = publishMessages(env, [{ role: "user", text: "Adopted rescue dog Luna." }], "unseen-dog-root", WORKSPACE, null, "project");
    const st = publishStatement(env, pub, "stmt-dog", 0, {
      statement: { text: "Adopted rescue dog Luna.", relation: "adopted rescue dog" }
    });
    const gen = env.index.begin(env.index.select(WORKSPACE, config));
    env.index.capturePage(WORKSPACE, gen.generation_id, 8, BUDGET);
    const targets = env.index.listTargets(WORKSPACE, gen.generation_id, null, 8);
    for (const target of targets) {
      const read = env.index.readDocument(WORKSPACE, gen.generation_id, target.root_key, 65_536, BUDGET);
      if (read.status !== "ready") throw new Error(read.reason);
      const doc = prepareSourceIndexDocument({ source: target, body: read.body, profile: config.profile }, fieldSha256);
      expect(env.index.writeDocument(WORKSPACE, gen.generation_id, doc, BUDGET).status).toBe("accepted");
      for (const win of doc.windows) {
        expect(env.index.writeVector(WORKSPACE, gen.generation_id, {
          window_id: win.window_id, input_digest: win.content_digest, embedding: new Float32Array([0, 0, 1]), token_count: 2, truncated: false
        })).toMatchObject({ status: "accepted" });
      }
      if (target.root_key === st.source.root_key) {
        expect(env.index.writeStatementRelationVector(WORKSPACE, gen.generation_id, {
          root_key: target.root_key,
          input_digest: hashContentDigest("adopted rescue dog", fieldSha256),
          embedding: new Float32Array([0, 1, 0]),
          token_count: 2
        })).toMatchObject({ status: "accepted" });
      }
    }
    expect(env.index.activate(WORKSPACE, gen.generation_id)).toEqual({ status: "accepted" });

    const condStatement = "User adopted rescue dog Luna";
    const evidence = [{
      statement: condStatement,
      vector: {
        status: "available" as const,
        profile_id: profileId,
        profile: config.profile,
        input_digest: sourceEmbeddingInputDigest(condStatement),
        embedding: new Float32Array([0, 1, 0]),
        token_count: 4,
        truncated: false as const
      }
    }];
    const readers = createConditionalFieldObserverReaders(
      env.database, [], { status: "unavailable", reason: "embedding_preparation_unwired" }, undefined, "allowance", evidence
    );
    const nom = env.database.connection.transaction(() => readers.nominateSources!({
      workspaceId: WORKSPACE,
      query: "unrelated bridge tokens",
      authorizedScopes: ["project"],
      funding: "request",
      evidenceConditions: [{ statement: condStatement, speaker: "user", anchors: [] }],
      evidenceRelation: "derived",
      budget: { work_units: 131_072, memory_bytes: 2_097_152 }
    }))();
    expect(nom.result?.nominations.map(r => r.source.source_id)).toContain("unseen-dog-root");
  });

  it("pre-prepares underscored join bindings matching Core counterpart bridge_recall normalization", async () => {
    const { CallerTaskEvidenceRequestSchema } = await import("@do-soul/alaya-protocol");
    const { bindCallerTaskEvidence, planTaskObservations, reduceTaskEvidence } = await import("@do-soul/alaya-core");
    const { extractInitialBridgeQueries } = await import("../../../runtime/recall/recall-read-worker-client.js");
    const digest = `sha256:${"a".repeat(64)}`;
    const text1 = "I picked up an art cube at the market.";
    const text2 = "Then I donated the art cube to the studio.";
    const makeSpan = (spanId: string, rootId: string, text: string) => {
      const bytes = Buffer.byteLength(text, "utf8");
      return {
        span_id: spanId, workspace_id: WORKSPACE, root_id: rootId, source_version: "v1", content_digest: digest,
        exposure_start_byte: 0, exposure_end_byte: bytes, rel_start: 0, rel_end: bytes, abs_start: 0, abs_end: bytes,
        kind: "sentence" as const, text
      };
    };
    const span1 = makeSpan("sp_1111111111111111_S1", "r-art-1", text1);
    const span2 = makeSpan("sp_2222222222222222_S1", "r-art-2", text2);
    const bound = bindCallerTaskEvidence(CallerTaskEvidenceRequestSchema.parse({
      mode: "select",
      max_observation_steps: 4,
      contract: {
        objective: { kind: "open_qa" },
        identity_sort: { kind: "entity" },
        subject_requirement: "attributed_match",
        allowed_realization_states: ["realized_current", "realized_historical"],
        premise_goals: [
          { goal_id: "g1", join_vars: ["referent"], predicate: "picked up" },
          { goal_id: "g2", join_vars: ["referent"], predicate: "donated" }
        ]
      }
    }), { queryText: "What happened to the art cube?" });
    const makeObs = (id: string, span: ReturnType<typeof makeSpan>, goalId: string) => ({
      observation_id: id, task_revision: bound.contract.task_revision, workspace_id: WORKSPACE,
      root_id: span.root_id, source_version: "v1", content_digest: digest, mention_span: span, supporting_spans: [],
      verbatim_text: span.text, observation_kind: "instance_mention" as const, canonical_key: "art_cube",
      compatibility_keys: [], subject_match: "true" as const, category_match: "true" as const,
      realization_state: "realized_historical" as const, temporal_reading: { kind: "undated" as const },
      bindings: { actor: "caller", referent: "art_cube", entity: "art_cube" },
      goal_ids: [goalId], support_role: "direct" as const, referent_resolution: "concrete" as const,
      read_target: { kind: "pinned_source" as const, workspace_id: WORKSPACE, root_id: span.root_id, source_version: "v1", content_digest: digest }
    });
    const obs1 = makeObs("obs-1", span1, "g1");
    const obs2 = makeObs("obs-2", span2, "g2");
    const queries = extractInitialBridgeQueries({
      task_evidence: { ...bound, observations: [obs1, obs2] },
      budget: { schema_version: 1, work_units: 200_000, memory_bytes: 2_000_000, page_budget: 4, finalization_reserve: 500, min_envelope: 2 }
    });
    const exp1 = {
      workspace_id: WORKSPACE, root_id: span1.root_id, source_version: "v1", content_digest: digest,
      start_byte: span1.abs_start, end_byte: span1.abs_end, text: span1.text
    };
    const coreReduction = reduceTaskEvidence({
      contract: bound.contract, observations: [obs1], exposures: [exp1],
      delivered_intervals: [{ workspace_id: WORKSPACE, root_id: span1.root_id, source_version: "v1", content_digest: digest, start_byte: 0, end_byte: span1.abs_end }]
    });
    const corePlan = planTaskObservations({
      contract: bound.contract, reduction: coreReduction, observations: [obs1], exposures: [exp1], allow_open_scope_bridge: true
    });
    const coreBridgeQueries = corePlan.gaps
      .flatMap(g => (g.legal_action.kind === "bridge_recall" ? [g.legal_action.bridge_tokens.join(" ")] : []));
    expect(coreBridgeQueries).toContain("art cube donated");
    expect(queries).toContain("art cube donated");
    expect(queries.some(q => q.includes("art_cube"))).toBe(false);
  });

  it("recovers separate same-pin operand spans in preflight and reduceTaskEvidence, and rejects mismatched-version time_span", async () => {
    const { CallerTaskEvidenceRequestSchema } = await import("@do-soul/alaya-protocol");
    const { bindCallerTaskEvidence, planTaskObservations, reduceTaskEvidence } = await import("@do-soul/alaya-core");
    const { extractInitialBridgeQueries } = await import("../../../runtime/recall/recall-read-worker-client.js");
    const digest1 = `sha256:${"a".repeat(64)}`;
    const digest2 = `sha256:${"b".repeat(64)}`;
    const text1 = "I picked up an art cube at the market.";
    const timeText = "On May 1st I visited the market.";
    const text2 = "Then I donated the art cube to the studio.";
    const spanBytes = (text: string) => Buffer.byteLength(text, "utf8");
    const makeSpan = (spanId: string, rootId: string, sourceVersion: string, contentDigest: string, absStart: number, text: string) => {
      const bytes = spanBytes(text);
      return {
        span_id: spanId, workspace_id: WORKSPACE, root_id: rootId, source_version: sourceVersion, content_digest: contentDigest,
        exposure_start_byte: absStart, exposure_end_byte: absStart + bytes, rel_start: 0, rel_end: bytes,
        abs_start: absStart, abs_end: absStart + bytes, kind: "sentence" as const, text
      };
    };
    const span1 = makeSpan("sp_1111111111111111_S1", "r-art-1", "v1", digest1, 0, text1);
    const timeSpanSame = makeSpan("sp_1111111111111111_S2", "r-art-1", "v1", digest1, 120, timeText);
    const timeSpanMismatch = makeSpan("sp_9999999999999999_S2", "r-art-1", "v2", digest2, 120, timeText);
    const span2 = makeSpan("sp_2222222222222222_S1", "r-art-2", "v1", digest2, 0, text2);
    const bound = bindCallerTaskEvidence(CallerTaskEvidenceRequestSchema.parse({
      mode: "select",
      max_observation_steps: 4,
      contract: {
        objective: { kind: "open_qa" },
        identity_sort: { kind: "entity" },
        subject_requirement: "attributed_match",
        allowed_realization_states: ["realized_current", "realized_historical"],
        premise_goals: [
          { goal_id: "g1", join_vars: ["referent"], predicate: "picked up" },
          { goal_id: "g2", join_vars: ["referent"], predicate: "donated" }
        ]
      }
    }), { queryText: "What happened to the art cube?" });
    const makeObs = (id: string, span: typeof span1, goalId: string, timeSpan?: typeof timeSpanSame) => ({
      observation_id: id, task_revision: bound.contract.task_revision, workspace_id: WORKSPACE,
      root_id: span.root_id, source_version: span.source_version, content_digest: span.content_digest,
      mention_span: span, supporting_spans: [], verbatim_text: span.text,
      observation_kind: "instance_mention" as const, canonical_key: "art_cube", compatibility_keys: [],
      subject_match: "true" as const, category_match: "true" as const, realization_state: "realized_historical" as const,
      temporal_reading: timeSpan === undefined
        ? { kind: "undated" as const }
        : { kind: "interval" as const, start_iso: "2023-05-01T00:00:00.000Z", end_iso: "2023-05-01T23:59:59.999Z", time_span: timeSpan },
      bindings: { actor: "caller", referent: "art_cube", entity: "art_cube" },
      goal_ids: [goalId], support_role: "direct" as const, referent_resolution: "concrete" as const,
      read_target: { kind: "pinned_source" as const, workspace_id: WORKSPACE, root_id: span.root_id, source_version: span.source_version, content_digest: span.content_digest }
    });
    const budget = { schema_version: 1 as const, work_units: 200_000, memory_bytes: 2_000_000, page_budget: 4, finalization_reserve: 500, min_envelope: 2 };
    const obs2 = makeObs("obs-2", span2, "g2");
    const obs1Same = makeObs("obs-1", span1, "g1", timeSpanSame);
    const sameQueries = extractInitialBridgeQueries({ task_evidence: { ...bound, observations: [obs1Same, obs2] }, budget });
    const exp1 = { workspace_id: WORKSPACE, root_id: span1.root_id, source_version: span1.source_version, content_digest: span1.content_digest, start_byte: span1.abs_start, end_byte: span1.abs_end, text: span1.text };
    const expTimeSame = { workspace_id: WORKSPACE, root_id: timeSpanSame.root_id, source_version: timeSpanSame.source_version, content_digest: timeSpanSame.content_digest, start_byte: timeSpanSame.abs_start, end_byte: timeSpanSame.abs_end, text: timeSpanSame.text };
    const sameRed = reduceTaskEvidence({
      contract: bound.contract, observations: [obs1Same], exposures: [exp1, expTimeSame],
      delivered_intervals: [exp1, expTimeSame]
    });
    const samePlan = planTaskObservations({ contract: bound.contract, reduction: sameRed, observations: [obs1Same], exposures: [exp1, expTimeSame], allow_open_scope_bridge: true });
    const bridgeTexts = (plan: ReturnType<typeof planTaskObservations>) =>
      plan.gaps.flatMap(g => (g.legal_action.kind === "bridge_recall" ? [g.legal_action.bridge_tokens.join(" ")] : []));
    expect(sameQueries).toContain("art cube donated");
    expect(bridgeTexts(samePlan)).toContain("art cube donated");

    const obs1Mismatch = makeObs("obs-1", span1, "g1", timeSpanMismatch);
    const mismatchQueries = extractInitialBridgeQueries({ task_evidence: { ...bound, observations: [obs1Mismatch, obs2] }, budget });
    const expTimeMismatch = { workspace_id: WORKSPACE, root_id: timeSpanMismatch.root_id, source_version: timeSpanMismatch.source_version, content_digest: timeSpanMismatch.content_digest, start_byte: timeSpanMismatch.abs_start, end_byte: timeSpanMismatch.abs_end, text: timeSpanMismatch.text };
    const mismatchRed = reduceTaskEvidence({
      contract: bound.contract, observations: [obs1Mismatch], exposures: [exp1, expTimeMismatch],
      delivered_intervals: [exp1, expTimeMismatch]
    });
    const mismatchPlan = planTaskObservations({ contract: bound.contract, reduction: mismatchRed, observations: [obs1Mismatch], exposures: [exp1, expTimeMismatch], allow_open_scope_bridge: true });
    expect(mismatchRed.evidence_synthesis.confirmed_components).toEqual([]);
    expect(mismatchQueries).not.toContain("art cube donated");
    expect(bridgeTexts(mismatchPlan)).not.toContain("art cube donated");
  });
});
