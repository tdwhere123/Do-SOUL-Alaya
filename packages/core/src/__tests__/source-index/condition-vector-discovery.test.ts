import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SourceSemanticResourceLedger, hashContentDigest, prepareSourceIndexDocument, sourceIndexNativeRootKey,
  sourceIndexProfileId, type HostScopedReference, type QuestionTimePreference, type SourceIndexTarget
} from "@do-soul/alaya-protocol";
import { SqliteSourceIndexRepository } from "@do-soul/alaya-storage";
import { SourceIndexAcquisition } from "../../source-index/source-index-acquisition.js";
import { applyConditionDiscoveryOutcome } from "../../source-index/condition-vector-discovery.js";
import {
  StatementKeyRetention, bindEvidenceDemands, restrictStatementAssociation, selectEvidenceWitnesses,
  type EvidenceDemands, type StatementWitnessReader
} from "../../source-index/statement-association.js";
import { sourceEmbeddingInputDigest } from "../../embedding-recall/source-embedding-runtime.js";
import { BUDGET, WORKSPACE, configuration, fieldSha256, fixture, type Fixture } from
  "../../../../storage/src/__tests__/repos/source-index/source-index-fixture.js";
import { publishMessages, publishStatement } from
  "../../../../storage/src/__tests__/repos/source-index/source-template-fixture.js";
import { admitScope } from "./source-index-acquisition-fixture.js";

const opened: Fixture[] = [];
afterEach(() => { for (const env of opened.splice(0)) env.database.close(); });

function setupOutsidePoolFixture(distractorCount = 24, targetStatements = 1) {
  const env = fixture(); opened.push(env);
  const config = configuration({ window_bytes: 4096, max_input_tokens: 4096 });
  const profileId = sourceIndexProfileId(config.profile, fieldSha256);
  for (let i = 0; i < distractorCount; i += 1) {
    publishMessages(env, [{ role: "user", text: `queryneedle distractor item ${i}` }], `distractor-${i}`);
  }
  const targetMessages = Array.from({ length: targetStatements }, (_, idx) => ({
    role: "user" as const,
    text: idx === targetStatements - 1 ? "We adopted rescue beagle Milo." : `unrelated household note ${idx}`
  }));
  const targetPub = publishMessages(env, targetMessages, "unseen-relvec-target");
  let winningStmtKey = "";
  for (let idx = 0; idx < targetStatements; idx += 1) {
    const isWinner = idx === targetStatements - 1;
    const st = publishStatement(env, targetPub, `target-stmt-${idx}`, idx, {
      statement: {
        text: targetMessages[idx]!.text,
        relation: isWinner ? "adopted rescue beagle" : `household note ${idx}`
      }
    });
    if (isWinner) winningStmtKey = st.source.root_key;
  }

  const generation = env.index.begin(env.index.select(WORKSPACE, config));
  let captured = env.index.capturePage(WORKSPACE, generation.generation_id, 64, BUDGET);
  while (!captured.generation.enumeration_complete && captured.added > 0) {
    captured = env.index.capturePage(WORKSPACE, generation.generation_id, 64, BUDGET);
  }
  const allTargets = [];
  let after: string | null = null;
  for (;;) {
    const page = env.index.listTargets(WORKSPACE, generation.generation_id, after, 64);
    if (page.length === 0) break;
    allTargets.push(...page);
    after = page.at(-1)!.root_key;
  }
  const queryVec = new Float32Array([1, 0, 0]);
  const orthogonalKeyVec = new Float32Array([0, 0, 1]);
  const conditionRelVec = new Float32Array([0, 1, 0]);
  for (const target of allTargets) {
    const read = env.index.readDocument(WORKSPACE, generation.generation_id, target.root_key, 65_536, BUDGET);
    if (read.status !== "ready") throw new Error(read.reason);
    const doc = prepareSourceIndexDocument({ source: target, body: read.body, profile: config.profile }, fieldSha256);
    expect(env.index.writeDocument(WORKSPACE, generation.generation_id, doc, BUDGET).status).toBe("accepted");
    const isUnseen = target.source_id === "unseen-relvec-target" || target.auxiliary !== undefined;
    const vec = isUnseen ? orthogonalKeyVec : queryVec;
    for (const win of doc.windows) {
      expect(env.index.writeVector(WORKSPACE, generation.generation_id, {
        window_id: win.window_id, input_digest: win.content_digest, embedding: vec, token_count: 2, truncated: false
      })).toMatchObject({ status: "accepted" });
    }
    if (target.auxiliary !== undefined) {
      const isWinner = target.root_key === winningStmtKey;
      const relRead = env.index.readStatementRelationText(WORKSPACE, generation.generation_id, target.root_key, BUDGET);
      if (relRead.status !== "ready") throw new Error(relRead.reason);
      expect(env.index.writeStatementRelationVector(WORKSPACE, generation.generation_id, {
        root_key: target.root_key,
        input_digest: hashContentDigest(relRead.relation, fieldSha256),
        embedding: isWinner ? conditionRelVec : orthogonalKeyVec,
        token_count: 2
      })).toMatchObject({ status: "accepted" });
    }
  }
  expect(env.index.activate(WORKSPACE, generation.generation_id)).toEqual({ status: "accepted" });

  const conditionStatement = "User adopted rescue beagle Milo";
  const conditions = [{ statement: conditionStatement, speaker: "user" as const, anchors: ["beagle"] }];
  const preparedEvidence = [{
    statement: conditionStatement,
    vector: {
      status: "available" as const,
      profile_id: profileId,
      profile: config.profile,
      input_digest: sourceEmbeddingInputDigest(conditionStatement),
      embedding: conditionRelVec,
      token_count: 4,
      truncated: false as const
    }
  }];
  const queryVector = {
    status: "available" as const,
    profile_id: profileId,
    profile: config.profile,
    input_digest: hashContentDigest("queryneedle", fieldSha256),
    embedding: queryVec
  };
  const repository = new SqliteSourceIndexRepository(env.database, fieldSha256, { captureReadTargets: true });
  return { env, repository, config, profileId, conditions, preparedEvidence, queryVector };
}

describe("condition-vector candidate reachability and 16-root native head parity", () => {
  it("nominates an unseen root via source_statement_relation_vectors into the 24-root passage pool while preserving exact 16-root native head parity", () => {
    const { env, repository, conditions, preparedEvidence, queryVector } = setupOutsidePoolFixture(24, 18);
    const acquisition = new SourceIndexAcquisition(repository, fieldSha256);
    const demands = bindEvidenceDemands(conditions, preparedEvidence, queryVector, "derived");
    expect(demands.status).toBe("ready");

    // 1. Passage 24-root allowance: unseen-relvec-target enters slots 19..24 AND has its 18th statement rescued for association!
    const passageAllowance = { max_attempts: 128, max_roots: 24, max_vector_windows: 4096 };
    const passageCap = repository.quoteQueryCapacity(WORKSPACE, passageAllowance);
    const passageBase = { workspace_id: WORKSPACE, navigation_text: "queryneedle", vector: queryVector, allowance: passageAllowance };
    const passageBudget = SourceIndexAcquisition.quoteAllowanceBudget(passageBase, passageCap);
    const passageOut = env.database.connection.transaction(() =>
      acquisition.nominateWithWitness({ ...passageBase, budget: passageBudget }, admitScope, "original", undefined, demands, undefined, undefined, 8)
    )();
    const passageIds = passageOut.result.nominations.map(r => r.source.source_id);
    expect(passageIds).toContain("unseen-relvec-target");
    expect(passageOut.result.resource_refusals).toEqual([]);
    expect(passageOut.association?.relations?.some(row => row.some(v => v !== null && v > 0.99))).toBe(true);

    // 2. Ordinary 16-root native allowance: 16-root head is 100% identical to baseline without demands, while unseen root enters index_members!
    const nativeAllowance = { max_attempts: 128, max_roots: 16, max_vector_windows: 4096 };
    const nativeCap = repository.quoteQueryCapacity(WORKSPACE, nativeAllowance);
    const nativeBase = { workspace_id: WORKSPACE, navigation_text: "queryneedle", vector: queryVector, allowance: nativeAllowance };
    const nativeBudget = SourceIndexAcquisition.quoteAllowanceBudget(nativeBase, nativeCap);
    const baseline16 = env.database.connection.transaction(() =>
      acquisition.nominateWithWitness({ ...nativeBase, budget: nativeBudget }, admitScope, "original", undefined, undefined, undefined, undefined, 8)
    )();
    const withConditions16 = env.database.connection.transaction(() =>
      acquisition.nominateWithWitness({ ...nativeBase, budget: nativeBudget }, admitScope, "original", undefined, demands, undefined, undefined, 8)
    )();
    expect(baseline16.result.nominations.map(r => r.source.source_id)).not.toContain("unseen-relvec-target");
    expect(withConditions16.result.nominations.map(r => r.source.source_id))
      .toEqual(baseline16.result.nominations.map(r => r.source.source_id));
    expect(withConditions16.index_members?.map(s => s.source_id)).toContain("unseen-relvec-target");
  });

  it("discovers an unseen condition-matched root in request-funded bridge_recall even when queryVector is unavailable", () => {
    const { env, repository, conditions, preparedEvidence } = setupOutsidePoolFixture(12, 1);
    const acquisition = new SourceIndexAcquisition(repository, fieldSha256);
    const unavailableVec = { status: "unavailable" as const, reason: "embedding_preparation_unwired" };
    const demands = bindEvidenceDemands(conditions, preparedEvidence, unavailableVec, "derived");
    expect(demands.status).toBe("ready");

    const reqInput = {
      workspace_id: WORKSPACE,
      navigation_text: "unmatched bridge tokens",
      vector: unavailableVec,
      allowance: { max_attempts: 48, max_roots: 8, max_vector_windows: 1024 },
      budget: { work_units: 131_072, memory_bytes: 2_097_152 }
    };
    const bridged = env.database.connection.transaction(() =>
      acquisition.nominateWithWitness(reqInput, admitScope, "original", undefined, demands, undefined, undefined, 0, "request")
    )();
    expect(bridged.result.nominations.map(r => r.source.source_id)).toContain("unseen-relvec-target");
  });

  it("shares max_vector_windows across relation and key lanes and propagates statement-vector failures and invalid vectors", () => {
    const { env, repository, conditions, preparedEvidence, queryVector } = setupOutsidePoolFixture(4, 18);
    const demands = bindEvidenceDemands(conditions, preparedEvidence, queryVector, "derived");
    expect(demands.status).toBe("ready");
    const relOrig = repository.readStatementRelationVectorCandidates.bind(repository);
    const keyOrig = repository.readStatementKeyVectorCandidates.bind(repository);
    let totalInspected = 0;
    const relSpy = vi.spyOn(repository, "readStatementRelationVectorCandidates").mockImplementation((ws, cur, limit, budget, qt) => {
      const page = relOrig(ws, cur, limit, budget, qt);
      totalInspected += page.inspected;
      return page;
    });
    const keySpy = vi.spyOn(repository, "readStatementKeyVectorCandidates").mockImplementation((ws, cur, limit, budget, qt) => {
      const page = keyOrig(ws, cur, limit, budget, qt);
      totalInspected += page.inspected;
      return page;
    });
    const maxWindows = 20;
    const allowance = { max_attempts: 64, max_roots: 16, max_vector_windows: maxWindows };
    const cap = repository.quoteQueryCapacity(WORKSPACE, allowance);
    const base = { workspace_id: WORKSPACE, navigation_text: "queryneedle", vector: queryVector, allowance };
    const budget = SourceIndexAcquisition.quoteAllowanceBudget(base, cap);
    const acquisition = new SourceIndexAcquisition(repository, fieldSha256);
    env.database.connection.transaction(() =>
      acquisition.nominateWithWitness({ ...base, budget }, admitScope, "original", undefined, demands)
    )();
    expect(totalInspected).toBeLessThanOrEqual(maxWindows);
    relSpy.mockRestore();
    keySpy.mockRestore();

    const failSpy = vi.spyOn(repository, "readStatementKeyVectorCandidates").mockImplementation(() => ({
      candidates: [], completion: "unavailable", reason: "statement_vector_query_failed",
      resources: { work: 1, memory_bytes: 0, native_bytes: 0, sql_internal_work: "unknown" },
      state: { status: "unavailable", reason: "statement_vector_query_failed" },
      resource_refusal: null, cursor: null, inspected: 0, invalid: 0
    }));
    const failedOut = env.database.connection.transaction(() =>
      acquisition.nominateWithWitness({ ...base, budget }, admitScope, "original", undefined, demands)
    )();
    expect(failedOut.result.completion).toBe("partial");
    expect(failedOut.result.vector.completion).toBe("partial");
    expect(failedOut.result.vector.reason).toBe("statement_vector_query_failed");
    failSpy.mockRestore();

    const invalidSpy = vi.spyOn(repository, "readStatementKeyVectorCandidates").mockImplementation((ws, cur, limit, budgetArg, qt) => {
      const page = keyOrig(ws, cur, limit, budgetArg, qt);
      return { ...page, completion: "partial", reason: "invalid_vectors", invalid: page.invalid + 2 };
    });
    const invalidOut = env.database.connection.transaction(() =>
      acquisition.nominateWithWitness({ ...base, budget }, admitScope, "original", undefined, demands)
    )();
    expect(invalidOut.result.completion).toBe("partial");
    expect(invalidOut.result.vector.completion).toBe("partial");
    expect(invalidOut.result.vector.reason).toBe("invalid_vectors");
    expect(invalidOut.result.vector.invalid_windows).toBeGreaterThanOrEqual(2);
    invalidSpy.mockRestore();
  });

  it("completes cleanly across multi-page (>128) statement scans and preserves Page 2 invalid_vectors over Page 1 page_limit", { timeout: 30_000 }, () => {
    const { env, repository, conditions, preparedEvidence, queryVector } = setupOutsidePoolFixture(4, 140);
    const demands = bindEvidenceDemands(conditions, preparedEvidence, queryVector, "derived");
    expect(demands.status).toBe("ready");
    const allowance = { max_attempts: 128, max_roots: 16, max_vector_windows: 512 };
    const cap = repository.quoteQueryCapacity(WORKSPACE, allowance);
    const base = { workspace_id: WORKSPACE, navigation_text: "queryneedle", vector: queryVector, allowance };
    const budget = SourceIndexAcquisition.quoteAllowanceBudget(base, cap);
    const acquisition = new SourceIndexAcquisition(repository, fieldSha256);

    const cleanOut = env.database.connection.transaction(() =>
      acquisition.nominateWithWitness({ ...base, budget }, admitScope, "original", undefined, demands)
    )();
    expect(cleanOut.result.completion).toBe("complete");
    expect(cleanOut.result.vector.completion).toBe("complete");
    expect(cleanOut.result.vector.reason).toBeNull();

    const relOrig = repository.readStatementRelationVectorCandidates.bind(repository);
    let pageCalls = 0;
    const page2InvalidSpy = vi.spyOn(repository, "readStatementRelationVectorCandidates").mockImplementation((ws, cur, limit, budgetArg, qt) => {
      const page = relOrig(ws, cur, limit, budgetArg, qt);
      pageCalls++;
      if (pageCalls === 2) {
        return { ...page, completion: "partial", reason: "invalid_vectors", invalid: page.invalid + 1 };
      }
      return page;
    });
    const invalidPage2Out = env.database.connection.transaction(() =>
      acquisition.nominateWithWitness({ ...base, budget }, admitScope, "original", undefined, demands)
    )();
    expect(pageCalls).toBe(2);
    expect(invalidPage2Out.result.completion).toBe("partial");
    expect(invalidPage2Out.result.vector.completion).toBe("partial");
    expect(invalidPage2Out.result.vector.reason).toBe("invalid_vectors");
    page2InvalidSpy.mockRestore();

    let budgetPages = 0;
    const page1InvalidPage2BudgetSpy = vi.spyOn(repository, "readStatementRelationVectorCandidates").mockImplementation((ws, cur, limit, budgetArg, qt) => {
      const page = relOrig(ws, cur, limit, budgetArg, qt);
      budgetPages++;
      if (budgetPages === 1) {
        return { ...page, completion: "partial", reason: "statement_vector_page_limit", invalid: page.invalid + 1 };
      }
      return { ...page, completion: "partial", reason: "read_budget" };
    });
    const invalidPage1BudgetPage2Out = env.database.connection.transaction(() =>
      acquisition.nominateWithWitness({ ...base, budget }, admitScope, "original", undefined, demands)
    )();
    expect(budgetPages).toBe(2);
    expect(invalidPage1BudgetPage2Out.result.vector.completion).toBe("partial");
    expect(invalidPage1BudgetPage2Out.result.vector.reason).toBe("invalid_vectors");
    expect(invalidPage1BudgetPage2Out.result.vector.invalid_windows).toBeGreaterThanOrEqual(1);
    page1InvalidPage2BudgetSpy.mockRestore();

    const mergedOutcome = applyConditionDiscoveryOutcome(
      { candidates: [], inspected_windows: 4, invalid_windows: 1, completion: "partial", reason: "invalid_vectors" },
      {
        completion: "partial",
        state: null,
        reason: "read_budget",
        inspected_windows: 8,
        invalid_windows: 0,
        validation: "validated",
        ranking: "exact_over_inspected_subset",
        input: { status: "unavailable", reason: "not_requested" }
      }
    );
    expect(mergedOutcome.vector.completion).toBe("partial");
    expect(mergedOutcome.vector.reason).toBe("invalid_vectors");
  });

  it("preserves 16-root question_time native head parity while placing unseen in-window condition roots in 24-root tail and index_members", () => {
    const env = fixture(); opened.push(env);
    const config = configuration({ window_bytes: 4096, max_input_tokens: 4096 });
    const profileId = sourceIndexProfileId(config.profile, fieldSha256);
    const questionTime: QuestionTimePreference = {
      interpretation_clock: "2023-06-20T00:00:00.000Z", intervals: [{ start: "2023-05-01", end: "2023-05-31" }]
    };
    for (let i = 0; i < 12; i++) publishMessages(env, [{ role: "user", text: `queryneedle may match ${i}` }], `match-${i}`, WORKSPACE, "2023-05-10T12:00:00.000Z");
    for (let i = 0; i < 6; i++) publishMessages(env, [{ role: "user", text: `queryneedle april out ${i}` }], `out-${i}`, WORKSPACE, "2023-04-10T12:00:00.000Z");
    for (let i = 0; i < 6; i++) publishMessages(env, [{ role: "user", text: `queryneedle may lex ${i}` }], `qt-lex-${i}`, WORKSPACE, "2023-05-12T12:00:00.000Z");
    const inCond = publishMessages(env, [{ role: "user", text: "We adopted rescue beagle Milo." }], "unseen-in-window-cond", WORKSPACE, "2023-05-15T12:00:00.000Z");
    const outCond = publishMessages(env, [{ role: "user", text: "We adopted rescue beagle Rex." }], "unseen-out-window-cond", WORKSPACE, "2023-04-15T12:00:00.000Z");
    const inStmt = publishStatement(env, inCond, "in-cond-stmt", 0, { statement: { text: "We adopted rescue beagle Milo.", relation: "adopted rescue beagle" } });
    const outStmt = publishStatement(env, outCond, "out-cond-stmt", 0, { statement: { text: "We adopted rescue beagle Rex.", relation: "adopted rescue beagle" } });

    const gen = env.index.begin(env.index.select(WORKSPACE, config));
    while (env.index.capturePage(WORKSPACE, gen.generation_id, 64, BUDGET).added > 0) { /* drain */ }
    const queryVec = new Float32Array([1, 0, 0]), orthoVec = new Float32Array([0, 0, 1]), condVec = new Float32Array([0, 1, 0]);
    for (const target of env.index.listTargets(WORKSPACE, gen.generation_id, null, 128)) {
      const read = env.index.readDocument(WORKSPACE, gen.generation_id, target.root_key, 65_536, BUDGET);
      if (read.status !== "ready") throw new Error(read.reason);
      const doc = prepareSourceIndexDocument({ source: target, body: read.body, profile: config.profile }, fieldSha256);
      env.index.writeDocument(WORKSPACE, gen.generation_id, doc, BUDGET);
      const emb = target.root_key === inStmt.source.root_key || target.root_key === outStmt.source.root_key ? condVec
        : (target.source_id ?? "").startsWith("match-") || (target.source_id ?? "").startsWith("out-") ? queryVec : orthoVec;
      for (const win of doc.windows) env.index.writeVector(WORKSPACE, gen.generation_id, { window_id: win.window_id, input_digest: win.content_digest, embedding: emb, token_count: 2, truncated: false });
      if (target.auxiliary !== undefined) {
        const rel = env.index.readStatementRelationText(WORKSPACE, gen.generation_id, target.root_key, BUDGET);
        if (rel.status === "ready") env.index.writeStatementRelationVector(WORKSPACE, gen.generation_id, { root_key: target.root_key, input_digest: hashContentDigest(rel.relation, fieldSha256), embedding: condVec, token_count: 2 });
      }
    }
    env.index.activate(WORKSPACE, gen.generation_id);
    const repository = new SqliteSourceIndexRepository(env.database, fieldSha256, { captureReadTargets: true });
    const acquisition = new SourceIndexAcquisition(repository, fieldSha256);
    const condText = "User adopted rescue beagle";
    const queryVector = { status: "available" as const, profile_id: profileId, profile: config.profile, input_digest: hashContentDigest("queryneedle", fieldSha256), embedding: queryVec };
    const demands = bindEvidenceDemands([{ statement: condText, speaker: "user", anchors: ["beagle"] }], [{
      vector: { status: "available", profile_id: profileId, profile: config.profile, input_digest: sourceEmbeddingInputDigest(condText), embedding: condVec }
    }], queryVector, "derived");

    const run = (maxRoots: number, dem?: typeof demands) => {
      const allowance = { max_attempts: 128, max_roots: maxRoots, max_vector_windows: 4096 };
      const base = { workspace_id: WORKSPACE, navigation_text: "queryneedle", vector: queryVector, question_time: questionTime, allowance };
      const budget = SourceIndexAcquisition.quoteAllowanceBudget(base, repository.quoteQueryCapacity(WORKSPACE, allowance));
      return env.database.connection.transaction(() => acquisition.nominateWithWitness({ ...base, budget }, admitScope, "original", undefined, dem, undefined, undefined, 8))();
    };
    const base16 = run(16), with16 = run(16, demands), with24 = run(24, demands);
    expect(with16.result.nominations.map(r => r.source.source_id)).toEqual(base16.result.nominations.map(r => r.source.source_id));
    expect(with16.result.nominations.map(r => r.source.source_id)).not.toContain("unseen-in-window-cond");
    expect(with16.index_members?.slice(0, base16.index_members?.length)).toEqual(base16.index_members);
    const ids24 = with24.result.nominations.map(r => r.source.source_id);
    expect(ids24.indexOf("unseen-in-window-cond")).toBeGreaterThanOrEqual(18);
    expect(ids24).not.toContain("unseen-out-window-cond");
  });

  it("populates derived_coverage, spans, relations, and openings for in-window undated sessions without altering coverage or pre-window sessions", () => {
    const env = fixture(); opened.push(env);
    const config = configuration({ window_bytes: 4096, max_input_tokens: 4096 });
    const profileId = sourceIndexProfileId(config.profile, fieldSha256);
    const questionTime: QuestionTimePreference = {
      interpretation_clock: "2023-06-20T00:00:00.000Z", intervals: [{ start: "2023-05-01", end: "2023-05-31" }]
    };
    const head0 = publishMessages(env, [{ role: "user", text: "queryneedle adopted rescue beagle Milo." }], "head-0", WORKSPACE, "2023-05-10T10:00:00.000Z");
    const head0Stmt = publishStatement(env, head0, "head-0-stmt", 0, { statement: { text: "queryneedle adopted rescue beagle Milo.", relation: "adopted rescue beagle" } });
    for (let i = 1; i <= 4; i++) publishMessages(env, [{ role: "user", text: `queryneedle filler ${i}` }], `head-${i}`, WORKSPACE, "2023-05-11T10:00:00.000Z");
    const tailIn = publishMessages(env, [
      { role: "user", text: "Opening greeting." },
      { role: "user", text: "We fostered rescue beagle Daisy." }
    ], "tail-in-window", WORKSPACE, "2023-05-18T14:00:00.000Z");
    const tailInStmt = publishStatement(env, tailIn, "tail-in-stmt", 1, { statement: { text: "We fostered rescue beagle Daisy.", relation: "adopted rescue beagle" } });
    const tailPre = publishMessages(env, [{ role: "user", text: "queryneedle we fostered rescue beagle Max." }], "tail-pre-window", WORKSPACE, "2023-04-02T09:00:00.000Z");
    const tailPreStmt = publishStatement(env, tailPre, "tail-pre-stmt", 0, { statement: { text: "queryneedle we fostered rescue beagle Max.", relation: "adopted rescue beagle" } });

    const gen = env.index.begin(env.index.select(WORKSPACE, config));
    while (env.index.capturePage(WORKSPACE, gen.generation_id, 64, BUDGET).added > 0) { /* drain */ }
    const queryVec = new Float32Array([1, 0, 0]), orthoVec = new Float32Array([0, 0, 1]), condVec = new Float32Array([0, 1, 0]);
    const secondCondVec = new Float32Array([0, 0.96, 0.28]);
    for (const target of env.index.listTargets(WORKSPACE, gen.generation_id, null, 128)) {
      const read = env.index.readDocument(WORKSPACE, gen.generation_id, target.root_key, 65_536, BUDGET);
      if (read.status !== "ready") throw new Error(read.reason);
      const doc = prepareSourceIndexDocument({ source: target, body: read.body, profile: config.profile }, fieldSha256);
      env.index.writeDocument(WORKSPACE, gen.generation_id, doc, BUDGET);
      const emb = target.root_key === head0Stmt.source.root_key || target.root_key === tailPreStmt.source.root_key ? condVec
        : target.root_key === tailInStmt.source.root_key ? secondCondVec
        : (target.source_id ?? "").startsWith("head-") ? queryVec : orthoVec;
      for (const win of doc.windows) env.index.writeVector(WORKSPACE, gen.generation_id, { window_id: win.window_id, input_digest: win.content_digest, embedding: emb, token_count: 2, truncated: false });
      if (target.auxiliary !== undefined) {
        const rel = env.index.readStatementRelationText(WORKSPACE, gen.generation_id, target.root_key, BUDGET);
        if (rel.status === "ready") env.index.writeStatementRelationVector(WORKSPACE, gen.generation_id, { root_key: target.root_key, input_digest: hashContentDigest(rel.relation, fieldSha256), embedding: condVec, token_count: 2 });
      }
    }
    env.index.activate(WORKSPACE, gen.generation_id);
    const repository = new SqliteSourceIndexRepository(env.database, fieldSha256, { captureReadTargets: true });
    const acquisition = new SourceIndexAcquisition(repository, fieldSha256);
    const condText = "User adopted rescue beagle";
    const queryVector = { status: "available" as const, profile_id: profileId, profile: config.profile, input_digest: hashContentDigest("queryneedle", fieldSha256), embedding: queryVec };
    const demands = bindEvidenceDemands([{ statement: condText, speaker: "user", anchors: ["beagle"] }], [{
      vector: { status: "available", profile_id: profileId, profile: config.profile, input_digest: sourceEmbeddingInputDigest(condText), embedding: condVec }
    }], queryVector, "derived");
    const allowance = { max_attempts: 128, max_roots: 24, max_vector_windows: 4096 };
    const base = { workspace_id: WORKSPACE, navigation_text: "queryneedle", vector: queryVector, question_time: questionTime, allowance };
    const budget = SourceIndexAcquisition.quoteAllowanceBudget(base, repository.quoteQueryCapacity(WORKSPACE, allowance));
    const out = env.database.connection.transaction(() => acquisition.nominateWithWitness({ ...base, budget }, admitScope, "original", undefined, demands))();

    const assoc = out.association!;
    const head0Key = sourceIndexNativeRootKey(head0.source), tailInKey = sourceIndexNativeRootKey(tailIn.source), tailPreKey = sourceIndexNativeRootKey(tailPre.source);
    const hIdx = assoc.roots.indexOf(head0Key), inIdx = assoc.roots.indexOf(tailInKey), preIdx = assoc.roots.indexOf(tailPreKey);
    const msg1Span = tailIn.inventory.occurrences[1]!.utf8_span;
    expect(assoc.coverage[hIdx]).toEqual([null]);
    expect(assoc.possible?.[hIdx]).toEqual([true]);
    expect(assoc.derived_coverage?.[hIdx]?.[0]).toBeCloseTo(1, 5);
    expect(assoc.coverage[inIdx]).toEqual([null]);
    expect(assoc.possible?.[inIdx]).toEqual([true]);
    expect(assoc.derived_coverage?.[inIdx]?.[0]).toBeCloseTo(0.96, 2);
    expect(assoc.relations?.[inIdx]?.[0]).toBeCloseTo(1, 5);
    expect(assoc.spans?.[inIdx]).toEqual([msg1Span]);
    expect(assoc.openings?.[inIdx]).toEqual({ statement: 0, span: msg1Span });
    expect(assoc.coverage[preIdx]).toEqual([null]);
    expect(assoc.possible?.[preIdx]).toEqual([false]);
    expect(assoc.derived_coverage?.[preIdx]).toEqual([null]);
    expect(assoc.spans?.[preIdx]).toEqual([null]);

    const order = out.question_time_order!;
    const selected = selectEvidenceWitnesses(order, assoc, new SourceSemanticResourceLedger({ work_units: 1_000_000, memory_bytes: 1_000_000 }));
    expect(selected.order.slice(0, 5)).toEqual(order.slice(0, 5));
    expect(selected.variants).toEqual([{
      root: tailInKey, statement: 0, root_position: order.indexOf(tailInKey) + 1,
      support_span: { start_byte: msg1Span[0], end_byte: msg1Span[1] }
    }]);
  });

  it("interns unanimous host container_ref tuples and caps derived variants at 2 per container to preserve independent tail sessions", () => {
    const order = ["head-0", "head-1", "head-2", "head-3", "head-4", "indep-1", "indep-2", "indep-3", "shared-r1", "shared-r2", "shared-r3"];
    const containerPlan: Record<string, readonly (HostScopedReference | null)[]> = {
      "head-0": [{ scope: "conv", id: "c-head" }],
      "head-1": [null],
      "head-2": [{ scope: "conv", id: "mix-1" }, { scope: "conv", id: "mix-2" }],
      "head-3": [null, { scope: "conv", id: "c-head" }],
      "head-4": [{ scope: "conv:a", id: "b:c" }, { scope: "conv", id: "a:b:c" }],
      "indep-1": [{ scope: "conv", id: "c-indep-1" }],
      "indep-2": [{ scope: "conv", id: "c-indep-2" }],
      "indep-3": [{ scope: "conv", id: "c-indep-3" }],
      "shared-r1": [{ scope: "conv", id: "c-shared" }],
      "shared-r2": [{ scope: "conv", id: "c-shared" }],
      "shared-r3": [{ scope: "conv", id: "c-shared" }]
    };
    const demands: EvidenceDemands = {
      status: "ready", derived: true, vectors: [Float32Array.of(1, 0)],
      conditions: [{ statement: "s0", speaker: "user", anchors: [] }]
    };
    const newLedger = () => new SourceSemanticResourceLedger({ work_units: 1_000_000, memory_bytes: 1_000_000 });
    const retained = new StatementKeyRetention(newLedger(), () => { throw new Error("unexpected refusal"); }, demands);
    const auxTarget = (id: string) => ({
      root_key: id, auxiliary: { artifact_id: `art-${id}`, key_digest: `dig-${id}`, source_span: [0, 10] }
    }) as unknown as SourceIndexTarget;
    retained.consider("head-0", 0.99, Float32Array.of(1, 0), auxTarget("k-head-0"));
    retained.consider("shared-r1", 0.9, Float32Array.of(4, 1), auxTarget("k-shared-1"));
    retained.consider("shared-r2", 0.85, Float32Array.of(3, 1), auxTarget("k-shared-2"));
    retained.consider("shared-r3", 0.8, Float32Array.of(2, 1), auxTarget("k-shared-3"));

    const zeroRes = { work: 0, memory_bytes: 0, native_bytes: 0, sql_internal_work: "unknown" as const };
    const witnessReader: StatementWitnessReader = (root, keys) => ({
      status: "ready", resources: zeroRes, session_time: null,
      inventory: {
        status: "captured",
        inventory: {
          contract: "host-occurrence-v1",
          issuer: { namespace: "test", workspace_id: "test", producer: "test", basis: "pinned_dataset" },
          occurrences: (containerPlan[root] ?? [null]).map((ref, idx) => ({
            occurrence_id: `${root}-m${idx}`, utf8_span: [idx * 20, idx * 20 + 10] as const,
            role: "user", channel: null, author_ref: null, container_ref: ref,
            upstream_message_ref: null, upstream_position: null, completeness: "complete", fidelity: "original_bytes"
          }))
        }
      },
      witnesses: keys.map(() => ({ role: "user", anchors: [], statement: "matched" }))
    });

    const assoc = retained.associate(order, witnessReader)!;
    expect(assoc.containers).toEqual([0, null, null, 0, null, 1, 2, 3, 4, 4, 4]);
    expect(restrictStatementAssociation(assoc, r => r === "head-1" || r === "head-2")).not.toHaveProperty("containers");
    expect(restrictStatementAssociation(assoc, r => r === "head-1" || r === "shared-r1").containers).toEqual([null, 4]);

    const selected = selectEvidenceWitnesses(order, assoc, newLedger());
    expect(selected.variants.map(v => v.root)).toEqual(["shared-r1", "shared-r2"]);
    expect(selected.order.slice(0, 10)).toEqual([
      "head-0", "head-1", "head-2", "head-3", "head-4", "shared-r1", "shared-r2", "indep-1", "indep-2", "indep-3"
    ]);
    expect(selected.order[10]).toBe("shared-r3");
  });
});
