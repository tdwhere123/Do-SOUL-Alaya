import { afterEach, describe, expect, it } from "vitest";
import { hashContentDigest, prepareSourceIndexDocument, sourceIndexProfileId } from "@do-soul/alaya-protocol";
import { SqliteSourceIndexRepository } from "@do-soul/alaya-storage";
import { SourceIndexAcquisition } from "../../source-index/source-index-acquisition.js";
import { bindEvidenceDemands } from "../../source-index/statement-association.js";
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
});
