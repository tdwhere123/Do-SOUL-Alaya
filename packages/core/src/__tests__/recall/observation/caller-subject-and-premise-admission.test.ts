import { describe, expect, it } from "vitest";
import { CallerTaskEvidenceRequestSchema, type ObservationMeasure } from "@do-soul/alaya-protocol";
import { admitGroundedObservations, bindCallerTaskEvidence, reduceTaskEvidence, requireHostSpan } from "../../../index.js";
import { evaluatePack } from "../../../recall/observation/interval-union-pack-selector.js";
import { admitObs, catWith, closedCert, contractFor, makeExp } from "./task-selector-fixtures.js";

function admitQuestionClause(question: string, person: string | undefined, text: string, options?: {
  value?: string; recordedAt?: string; category?: "true" | "unknown"; measure?: ObservationMeasure;
}) {
  const contract = { ...contractFor({ kind: options?.value === undefined ? "open_qa" : "latest" }),
    subject_requirement: person === undefined ? "any" as const : "attributed_match" as const, target_subject: person,
    allowed_realization_states: ["realized_current", "realized_historical"] as const,
    declared_scope: { domain_id: "open", scope_kind: "open_corpus" as const } };
  const exposure = { ...makeExp(text, text), recorded_at: options?.recordedAt, more_after: false };
  const cat = catWith(exposure, [text]);
  const { admitted } = admitGroundedObservations(cat, [{
    observation_id: text, root_id: exposure.root_id, source_version: exposure.source_version,
    content_digest: exposure.content_digest, mention_span_id: requireHostSpan(cat, text).span_id,
    task_revision: contract.task_revision, subject_match: "true", category_match: options?.category ?? "unknown",
    realization_state: "realized_historical", temporal_reading: { kind: "undated" }, state_value: options?.value, measure: options?.measure
  }], { verify_proposal_operands: true, target_subject: person, host_question: { text: question, contract } });
  expect(admitted).toHaveLength(1);
  return { exposure, contract, observation: admitted[0]! };
}

it.each([
  ["When did John go to a convention with his colleagues?", "John", "My colleagues and I went to a convention together last month."],
  ["When did John go to a convention with his colleagues?", "John", "I went to a convention with my colleagues last month."],
  ["When did Joanna finish up the writing for her book?", "Joanna", "I finished up my writing for my book last week."]
])("qualifies a source-bound named event for %s", (question, person, clause) => {
  const { observation } = admitQuestionClause(question, person, `User: ${person}: ${clause}`);
  expect(observation).toMatchObject({ category_match: "true", subject_match: "true" });
});

it.each([
  ["When did Joanna finish up the writing for her book?", "Joanna", "User: Sarah: I finished up my writing for my book last week."],
  ["When did Joanna finish up the writing for her book?", "Joanna", "User: Joanna: I finished up my writing for her book last week."],
  ["When did Joanna finish up the writing for her book?", "Joanna", 'User: Joanna: I said "I finished up my writing for my book last week."'],
  ["When did John go to a convention with his colleagues?", "John", "User: John: I went to a convention instead of going with colleagues."],
  ["When did John go to a convention with his colleagues?", "John", "User: John: My colleagues went to a convention without me last month."],
  ["When did Mike attend a dinner party?", "Mike", "User: Mike: I took a cooking class yesterday."],
  ["When did John go to a convention with his colleagues?", "John", "User: John: For sure."],
  ["When did Joanna get her master's degree?", "Joanna", "User: Joanna: I got my bachelor's degree last year."],
  ["When did John participate in soccer?", "John", "User: John: I will participate in soccer next week."],
  ["When did Rachel visit her friend?", "Rachel", "User: Rachel: I'm thinking about visiting my friend."]
])("keeps an uncertain nomination unconfirmed for %s from %s and %s", (question, person, source) => {
  const result = admitQuestionClause(question, person, source);
  expect(result.observation.category_match).not.toBe("true");
  expect(reduceTaskEvidence({ ...result, observations: [result.observation], exposures: [result.exposure] })
    .evidence_synthesis.confirmed_components).toEqual([]);
});

it("orders the two source-attested moves in the same holder and state dimension", () => {
  const question = "Where did Rachel move to?";
  const city = admitQuestionClause(question, "Rachel",
    "User: Sam: I'm thinking about visiting my friend Rachel who recently moved to a new apartment in the city.",
    { value: "a new apartment in the city", recordedAt: "2023-04-18T12:00:00Z" });
  const suburbs = admitQuestionClause(question, "Rachel", "User: Sam: Rachel actually just moved back to the suburbs again.",
    { value: "the suburbs again", recordedAt: "2023-06-18T12:00:00Z" });
  for (const { observation } of [city, suburbs]) expect(observation).toMatchObject({
    category_match: "true", subject_match: "true", realization_state: "realized_historical", temporal_reading: { kind: "undated" },
    bindings: { holder: "Rachel", state_key: "move" }
  });
  const reduced = reduceTaskEvidence({ contract: city.contract, observations: [city.observation, suburbs.observation],
    exposures: [city.exposure, suburbs.exposure] });
  expect(reduced.scope_status).toBe("open");
  expect(reduced.evidence_synthesis.ordered_state_revisions.map(({ state_value, qualification }) => [state_value, qualification]))
    .toEqual([["a new apartment in the city", "true"], ["the suburbs again", "true"]]);
  expect(reduced.evidence_synthesis.intensive_state_resolutions).toMatchObject([{ status: "unique_observed", value: "the suburbs again" }]);
});

it.each([
  ["Where did Rachel move to?", "Rachel", "User: Sam: I am thinking about visiting Rachel in the suburbs.", "the suburbs"],
  ["Where did Rachel move to?", "Rachel", "User: Sam: Rachel asked whether Sam moved to the suburbs.", "the suburbs"],
  ["Where did Rachel move to?", "Rachel", "User: Rachel: I will move to the suburbs.", "the suburbs"],
  ["Where did Rachel move to?", "Rachel", "User: Rachel: I moved to the suburbs again.", "the"],
  ["Which streaming service did Rachel start?", "Rachel", "User: Rachel: I watched a documentary on Disney+.", "Disney+"],
  ["What amount did I get pre-approved for?", undefined, "Remember when I got pre-approved for $400,000?", "$400,000"]
])("does not turn another fact or a question into a state assertion for %s", (question, name, text, value) => {
  expect(admitQuestionClause(question, name, text, { value }).observation.category_match).not.toBe("true");
});

it("leaves a mortgage assertion and a question-shaped recollection unresolved", () => {
  const question = "What was my pre-approved mortgage amount?";
  const recordedAt = "2023-04-18T12:00:00Z";
  const assertion = admitQuestionClause(question, undefined, "My pre-approved mortgage was $350,000.",
    { value: "$350,000", category: "true", recordedAt });
  const questionOnly = admitQuestionClause(question, undefined, "Remember when I got pre-approved for $400,000?",
    { value: "$400,000", category: "true", recordedAt });
  expect(assertion.observation.category_match).toBe("true");
  expect(questionOnly.observation.category_match).toBe("unknown");
  const { evidence_synthesis } = reduceTaskEvidence({ contract: assertion.contract,
    observations: [assertion.observation, questionOnly.observation], exposures: [assertion.exposure, questionOnly.exposure] });
  expect(evidence_synthesis.intensive_state_resolutions).toMatchObject([{ status: "ambiguous",
    maximal_alternatives: expect.arrayContaining([
      expect.objectContaining({ value: "$350,000", qualification: "true" }),
      expect.objectContaining({ value: "$400,000", qualification: "unknown" })
    ]) }]);
});

it("does not qualify a witnessed currency operand against a neighboring predicate", () => {
  const result = admitQuestionClause("How much money did I raise?", undefined, "I raised funds and donated $500 to the museum.",
    { category: "true", measure: { kind: "extensive", unit: "USD", value: 500 } });
  expect(result.observation).toMatchObject({ category_match: "unknown", measure: { unit: "USD", value: 500 } });
});

const measure = (value: number): ObservationMeasure => ({ kind: "extensive", unit: "EUR", value });

describe("caller subject attribution and premise bindings", () => {
  it("enforces concrete speaker over generic actor, boundary-aware Ann/Joann & 小明/王小明, scoped goal exemptions, full-row/reducer parity, and goal_ids soundness", () => {
    const text = [
      "User: Bob: I went hiking alone.",
      "User: Joann: I painted a landscape.",
      "User: 王小明: 我买了一只猫。",
      "User: I attended a concert.",
      "User: Bob: Alice won the prize."
    ].join("\n");
    const exp = makeExp("sound-subj", text);
    const cat = catWith(exp, [
      "I went hiking alone.",
      "I painted a landscape.",
      "我买了一只猫。",
      "I attended a concert.",
      "Alice won the prize."
    ]);
    const bobSpan = requireHostSpan(cat, "I went hiking alone.");
    const joannSpan = requireHostSpan(cat, "I painted a landscape.");
    const wangSpan = requireHostSpan(cat, "我买了一只猫。");
    const unattrSpan = requireHostSpan(cat, "I attended a concert.");
    const bobAboutAliceSpan = requireHostSpan(cat, "Alice won the prize.");

    const base = {
      task_revision: "rev-sound", root_id: exp.root_id, source_version: exp.source_version,
      content_digest: exp.content_digest, category_match: "true" as const,
      realization_state: "realized_current" as const, temporal_reading: { kind: "undated" as const },
      subject_match: "true" as const
    };
    const goals = [
      { goal_id: "bob-painting", required_bindings: { actor: "bob" }, predicate: "painted landscape" }
    ];

    const aliceAdmitted = admitGroundedObservations(cat, [
      { ...base, observation_id: "generic-user-bob-speaker", mention_span_id: bobSpan.span_id, bindings: { actor: "user" } },
      { ...base, observation_id: "unattributed-user", mention_span_id: unattrSpan.span_id, bindings: { actor: "user" } },
      { ...base, observation_id: "unattributed-claimed-actor", mention_span_id: unattrSpan.span_id, bindings: { actor: "Alice" } },
      { ...base, observation_id: "unattributed-claimed-holder", mention_span_id: unattrSpan.span_id, bindings: { holder: "Alice" } },
      { ...base, observation_id: "unrelated-goal-bob", mention_span_id: bobSpan.span_id, bindings: { actor: "bob" }, goal_ids: ["other_goal"] },
      { ...base, observation_id: "bob-mentions-alice", mention_span_id: bobAboutAliceSpan.span_id }
    ], { verify_proposal_operands: true, target_subject: "Alice", premise_goals: goals });
    const byAlice = new Map(aliceAdmitted.admitted.map((o) => [o.observation_id, o.subject_match]));
    expect(byAlice.get("generic-user-bob-speaker")).toBe("false");
    expect(byAlice.get("unattributed-user")).toBe("unknown");
    expect(byAlice.get("unattributed-claimed-actor")).toBe("unknown");
    expect(byAlice.get("unattributed-claimed-holder")).toBe("unknown");
    expect(byAlice.get("unrelated-goal-bob")).toBe("false");
    expect(byAlice.get("bob-mentions-alice")).toBe("unknown");

    const joinGoals = [
      { goal_id: "g1", join_vars: ["venue"], required_bindings: { actor: "alice" }, predicate: "Alice visited venue" },
      { goal_id: "g2", join_vars: ["venue"], output_vars: ["weekday"], predicate: "venue operating hours" }
    ];
    const aliceVisitExp = makeExp("alice-visit", "User: Alice: I visited The Art Cube.");
    const aliceVisitCat = catWith(aliceVisitExp, ["I visited The Art Cube."]);
    const aliceVisitSpan = requireHostSpan(aliceVisitCat, "I visited The Art Cube.");
    const venueNoticeExp = makeExp("venue-notice", "The Art Cube operates every Friday for 50 EUR.");
    const venueNoticeCat = catWith(venueNoticeExp, ["The Art Cube operates every Friday for 50 EUR."]);
    const venueSpan = requireHostSpan(venueNoticeCat, "The Art Cube operates every Friday for 50 EUR.");
    const venueProposal = {
      ...base, root_id: venueNoticeExp.root_id, source_version: venueNoticeExp.source_version,
      content_digest: venueNoticeExp.content_digest, canonical_key: "art-cube",
      observation_id: "venue-hours", mention_span_id: venueSpan.span_id,
      bindings: { venue: "Art Cube", weekday: "Friday" }, goal_ids: ["g2"],
      value_quote: "50", measure: measure(50)
    };
    const venueAdmitted = admitGroundedObservations(venueNoticeCat, [venueProposal], {
      verify_proposal_operands: true, target_subject: "Alice", premise_goals: joinGoals
    });
    expect(venueAdmitted.admitted[0]?.subject_match).toBe("unknown");

    // Unattributed prerequisite fact can never certify at_least_k, enter confirmed_components, or contribute to extensive_sums.
    const thresholdReduction = reduceTaskEvidence({
      contract: {
        ...contractFor({ kind: "at_least_k", threshold_k: 1 }),
        task_revision: "rev-sound",
        subject_requirement: "attributed_match",
        target_subject: "Alice",
        premise_goals: joinGoals
      },
      observations: [venueAdmitted.admitted[0]!],
      exposures: [venueNoticeExp]
    });
    expect(thresholdReduction.observed_count_bounds.min).toBe(0);
    expect(thresholdReduction.semantic_status).not.toBe("certified_complete");
    expect(thresholdReduction.evidence_synthesis.confirmed_components).toEqual([]);
    expect(thresholdReduction.evidence_synthesis.extensive_sums).toEqual([]);

    // Paired with confirmed Alice g1, the same unattributed venue notice still witnesses g2 and produces joined_bindings without certifying counts/sums.
    const aliceVisitAdmitted = admitGroundedObservations(aliceVisitCat, [{
      ...base, root_id: aliceVisitExp.root_id, source_version: aliceVisitExp.source_version,
      content_digest: aliceVisitExp.content_digest, canonical_key: "alice-visit-cube",
      observation_id: "alice-visit", mention_span_id: aliceVisitSpan.span_id,
      bindings: { actor: "Alice", venue: "Art Cube" }, goal_ids: ["g1"]
    }], { verify_proposal_operands: true, target_subject: "Alice", premise_goals: joinGoals });
    expect(aliceVisitAdmitted.admitted[0]?.subject_match).toBe("true");
    const joinReduction = reduceTaskEvidence({
      contract: {
        ...contractFor({ kind: "open_qa" }),
        task_revision: "rev-sound",
        subject_requirement: "attributed_match",
        target_subject: "Alice",
        premise_goals: joinGoals
      },
      observations: [aliceVisitAdmitted.admitted[0]!, venueAdmitted.admitted[0]!],
      exposures: [aliceVisitExp, venueNoticeExp]
    });
    expect(joinReduction.evidence_synthesis.confirmed_components.map((c) => c.observation_ids)).toEqual([["alice-visit"]]);
    expect(joinReduction.evidence_synthesis.extensive_sums).toEqual([]);
    expect(joinReduction.evidence_synthesis.relational_join?.goal_satisfaction).toEqual(expect.arrayContaining([
      expect.objectContaining({ goal_id: "g1", status: "witnessed" }),
      expect.objectContaining({ goal_id: "g2", status: "witnessed" })
    ]));
    expect(joinReduction.evidence_synthesis.relational_join?.joined_bindings).toEqual([
      expect.objectContaining({ venue: "art-cube" })
    ]);

    // Finding 2: full caller row quoting only the body of Bob's turn must inherit host turn attribution and never self-exempt normTarget.
    const bobFullHostExp = makeExp("bob-full-host", "User: Bob: I went hiking alone.");
    const bobFullHostCat = catWith(bobFullHostExp, ["I went hiking alone."]);
    const bobBodyFullObs = {
      ...admitObs(bobFullHostCat, "bob-body-claims-alice", "I went hiking alone."),
      bindings: { actor: "alice" },
      goal_ids: ["alice-hike"]
    };
    const boundBobBody = bindCallerTaskEvidence(CallerTaskEvidenceRequestSchema.parse({
      contract: {
        task_revision: "rev-bob-body",
        objective: { kind: "enumerate" },
        subject_requirement: "attributed_match",
        target_subject: "Alice",
        premise_goals: [{ goal_id: "alice-hike", required_bindings: { actor: "alice" }, predicate: "hiking" }]
      },
      observations: [bobBodyFullObs]
    }), { hostExposures: [bobFullHostExp] });
    expect(boundBobBody.observations[0]?.subject_match).toBe("false");
    const directBobBodyRed = reduceTaskEvidence({
      contract: {
        ...contractFor({ kind: "enumerate" }),
        task_revision: "rev-plan",
        subject_requirement: "attributed_match",
        target_subject: "Alice",
        premise_goals: [{ goal_id: "alice-hike", required_bindings: { actor: "alice" }, predicate: "hiking" }]
      },
      observations: [bobBodyFullObs],
      exposures: [bobFullHostExp],
      scope_certificate: closedCert("dom-bob-body", "rev-plan", [bobFullHostExp], [bobBodyFullObs])
    });
    expect(directBobBodyRed.evidence_synthesis.confirmed_components).toEqual([]);
    expect(directBobBodyRed.evidence_synthesis.disqualified_mentions).toEqual([
      expect.objectContaining({ observation_id: "bob-body-claims-alice", reason: "subject_mismatch" })
    ]);

    // Unattributed text with Alice-targeted goal must NOT self-exempt normTarget; ungrounded Bob goal must NOT exempt either.
    const unattrBodyExp = makeExp("unattr-body-host", "I went hiking alone.");
    const unattrBodyCat = catWith(unattrBodyExp, ["I went hiking alone."]);
    const boundUnattrAliceGoal = bindCallerTaskEvidence(CallerTaskEvidenceRequestSchema.parse({
      contract: {
        task_revision: "rev-unattr-alice-goal",
        objective: { kind: "enumerate" },
        subject_requirement: "attributed_match",
        target_subject: "Alice",
        premise_goals: [
          { goal_id: "alice-hike", required_bindings: { actor: "alice" }, predicate: "hiking" },
          { goal_id: "bob-hike", required_bindings: { actor: "bob" }, predicate: "hiking" }
        ]
      },
      observations: [
        { ...admitObs(unattrBodyCat, "unattr-alice-goal", "I went hiking alone."), bindings: { actor: "alice" }, goal_ids: ["alice-hike"] },
        { ...admitObs(unattrBodyCat, "unattr-bob-goal", "I went hiking alone."), bindings: { actor: "bob" }, goal_ids: ["bob-hike"] },
        { ...admitObs(bobFullHostCat, "grounded-bob-goal", "I went hiking alone."), bindings: { actor: "bob" }, goal_ids: ["bob-hike"] }
      ]
    }), { hostExposures: [unattrBodyExp, bobFullHostExp] });
    const byUnattrId = new Map(boundUnattrAliceGoal.observations.map((o) => [o.observation_id, o.subject_match]));
    expect(byUnattrId.get("unattr-alice-goal")).toBe("unknown");
    expect(byUnattrId.get("unattr-bob-goal")).toBe("unknown");
    expect(byUnattrId.get("grounded-bob-goal")).toBe("true");

    // Blocker regression: with target_subject UNSET, an unattributed row with caller-supplied actor binding
    // must NEVER promote into confirmed_components, certify at_least_k, contribute to sums, or surface as latest_active_component.
    const unattrClaimObs = {
      ...admitObs(unattrBodyCat, "unattr-claim-no-target", "I went hiking alone.", "unknown"),
      bindings: { actor: "alice" },
      goal_ids: ["alice-hike"],
      effective_at_iso: "2024-05-01T00:00:00Z",
      measure: measure(50)
    };
    const noTargetThreshold = reduceTaskEvidence({
      contract: {
        ...contractFor({ kind: "at_least_k", threshold_k: 1 }),
        task_revision: "rev-plan",
        subject_requirement: "attributed_match",
        premise_goals: [{ goal_id: "alice-hike", required_bindings: { actor: "alice" }, predicate: "hiking" }]
      },
      observations: [unattrClaimObs],
      exposures: [unattrBodyExp]
    });
    expect(noTargetThreshold.observed_count_bounds.min).toBe(0);
    expect(noTargetThreshold.semantic_status).not.toBe("certified_complete");
    expect(noTargetThreshold.evidence_synthesis.confirmed_components).toEqual([]);
    expect(noTargetThreshold.evidence_synthesis.extensive_sums).toEqual([]);
    expect(noTargetThreshold.evidence_synthesis.latest_active_component).toBeNull();

    const noTargetLatest = reduceTaskEvidence({
      contract: {
        ...contractFor({ kind: "latest" }),
        task_revision: "rev-plan",
        subject_requirement: "attributed_match"
      },
      observations: [unattrClaimObs],
      exposures: [unattrBodyExp]
    });
    expect(noTargetLatest.evidence_synthesis.confirmed_components).toEqual([]);
    expect(noTargetLatest.evidence_synthesis.latest_active_component).toBeNull();

    // High Finding 2 regression: evaluatePack must honor host attribution_exposures for body-only quotes.
    const alicePackCand = {
      candidate_id: "cand-alice-pack",
      root_id: aliceVisitExp.root_id,
      source_version: aliceVisitExp.source_version,
      content_digest: aliceVisitExp.content_digest,
      intervals: [{
        workspace_id: aliceVisitExp.workspace_id, root_id: aliceVisitExp.root_id,
        source_version: aliceVisitExp.source_version, content_digest: aliceVisitExp.content_digest,
        start_byte: 0, end_byte: aliceVisitExp.end_byte
      }],
      unlocked_component_ids: [], obligation_ids: [], access_position: 0
    };
    const alicePackContract = {
      ...contractFor({ kind: "enumerate" }),
      task_revision: "rev-sound",
      subject_requirement: "attributed_match" as const,
      target_subject: "Alice"
    };
    const packScoreWithoutHost = evaluatePack([alicePackCand], {
      contract: alicePackContract,
      observations: [aliceVisitAdmitted.admitted[0]!]
    });
    const packScoreWithHost = evaluatePack([alicePackCand], {
      contract: alicePackContract,
      observations: [aliceVisitAdmitted.admitted[0]!],
      attribution_exposures: [aliceVisitExp]
    });
    expect(packScoreWithoutHost?.min_distinct).toBe(0);
    expect(packScoreWithHost?.min_distinct).toBe(1);

    // High Finding 2 parity regression: a header-free witness interval [13, 36) cannot borrow the speaker header
    // at [0, 13) from the wider pool exposure during pack scoring, matching delivered-fragment receipt reduction.
    const aliceBodyOnlyCand = {
      ...alicePackCand,
      candidate_id: "cand-alice-body-only",
      intervals: [{
        workspace_id: aliceVisitExp.workspace_id, root_id: aliceVisitExp.root_id,
        source_version: aliceVisitExp.source_version, content_digest: aliceVisitExp.content_digest,
        start_byte: aliceVisitSpan.abs_start, end_byte: aliceVisitSpan.abs_end
      }]
    };
    const packScoreHeaderFreeWitness = evaluatePack([aliceBodyOnlyCand], {
      contract: alicePackContract,
      observations: [aliceVisitAdmitted.admitted[0]!],
      attribution_exposures: [aliceVisitExp]
    });
    expect(packScoreHeaderFreeWitness?.min_distinct).toBe(0);

    // Adjacent-chunk exposure parity: a delivered fragment [0, 36) spanning two adjacent pool exposures
    // [0, 13) ("User: Alice: ") + [13, 36) ("I visited The Art Cube.") preserves Alice turn attribution.
    const aliceChunkHeader = {
      ...aliceVisitExp, start_byte: 0, end_byte: aliceVisitSpan.abs_start,
      text: aliceVisitExp.text.slice(0, aliceVisitSpan.abs_start)
    };
    const aliceChunkBody = {
      ...aliceVisitExp, start_byte: aliceVisitSpan.abs_start, end_byte: aliceVisitExp.end_byte,
      text: aliceVisitExp.text.slice(aliceVisitSpan.abs_start)
    };
    const packScoreJoinedChunks = evaluatePack([alicePackCand], {
      contract: alicePackContract,
      observations: [aliceVisitAdmitted.admitted[0]!],
      attribution_exposures: [aliceChunkHeader, aliceChunkBody]
    });
    expect(packScoreJoinedChunks?.min_distinct).toBe(1);

    // Blocker regression: in a mixed-attribution candidate equality component (both category_match="unknown"),
    // an unattributed later-dated member must NEVER become representative for earliest/latest_active_component.
    const attrMember = {
      ...admitObs(aliceVisitCat, "eq-attr-member", "I visited The Art Cube.", "true"),
      category_match: "unknown" as const,
      effective_at_iso: "2024-05-01T00:00:00Z"
    };
    const unattrLaterMember = {
      ...admitObs(unattrBodyCat, "eq-unattr-member", "I went hiking alone.", "unknown"),
      category_match: "unknown" as const,
      effective_at_iso: "2024-06-01T00:00:00Z"
    };
    const mixedEqRed = reduceTaskEvidence({
      contract: {
        ...contractFor({ kind: "latest" }),
        task_revision: "rev-plan",
        subject_requirement: "attributed_match",
        target_subject: "Alice"
      },
      observations: [attrMember, unattrLaterMember],
      equality_edges: [{
        edge_id: "eq-mixed-attr",
        left_observation_id: attrMember.observation_id,
        right_observation_id: unattrLaterMember.observation_id,
        supporting_spans: [attrMember.mention_span, unattrLaterMember.mention_span],
        epistemic_status: "structural_exact"
      }],
      exposures: [aliceVisitExp, unattrBodyExp]
    });
    expect(mixedEqRed.evidence_synthesis.latest_active_component?.representative_quote).toBe("I visited The Art Cube.");
    expect(mixedEqRed.evidence_synthesis.earliest_active_component?.representative_quote).toBe("I visited The Art Cube.");
    expect(mixedEqRed.evidence_synthesis.latest_active_component?.effective_iso).toBe("2024-05-01T00:00:00Z");

    const annAdmitted = admitGroundedObservations(cat, [
      { ...base, observation_id: "joann-not-ann", mention_span_id: joannSpan.span_id }
    ], { verify_proposal_operands: true, target_subject: "Ann" });
    expect(annAdmitted.admitted[0]?.subject_match).toBe("false");

    const xiaomingAdmitted = admitGroundedObservations(cat, [
      { ...base, observation_id: "wang-not-xiaoming", mention_span_id: wangSpan.span_id }
    ], { verify_proposal_operands: true, target_subject: "小明" });
    expect(xiaomingAdmitted.admitted[0]?.subject_match).toBe("false");

    const fullRowExp = makeExp("full-row-turn", "User: Bob: I went hiking alone.");
    const fullRowCat = catWith(fullRowExp, ["User: Bob: I went hiking alone."]);
    const fullObs = admitObs(fullRowCat, "full-bob", "User: Bob: I went hiking alone.");
    const boundFull = bindCallerTaskEvidence(CallerTaskEvidenceRequestSchema.parse({
      contract: {
        task_revision: "rev-full",
        objective: { kind: "enumerate" },
        subject_requirement: "attributed_match",
        target_subject: "Alice",
        premise_goals: [
          { goal_id: "g1", predicate: "hiking" },
          { goal_id: "g2", predicate: "cycling" }
        ]
      },
      observations: [{ ...fullObs, bindings: { actor: "user" }, goal_ids: ["unknown_goal", "g2"] }]
    }));
    expect(boundFull.observations[0]?.subject_match).toBe("false");
    expect(boundFull.observations[0]?.goal_ids).toEqual(["unknown_goal", "g2"]);

    const directReducerCheck = reduceTaskEvidence({
      contract: {
        ...contractFor({ kind: "enumerate" }),
        task_revision: "rev-plan",
        subject_requirement: "attributed_match",
        target_subject: "Alice"
      },
      observations: [{ ...admitObs(cat, "direct-actor-bob", "I went hiking alone."), bindings: { actor: "bob" } }],
      exposures: [exp],
      scope_certificate: closedCert("dom-direct", "rev-plan", [exp], [{ ...admitObs(cat, "direct-actor-bob", "I went hiking alone."), bindings: { actor: "bob" } }])
    });
    expect(directReducerCheck.evidence_synthesis.disqualified_mentions).toEqual([
      expect.objectContaining({ observation_id: "direct-actor-bob", reason: "subject_mismatch" })
    ]);

    const preservedUnknown = bindCallerTaskEvidence(CallerTaskEvidenceRequestSchema.parse({
      contract: {
        task_revision: "rev-unknown-goal",
        objective: { kind: "open_qa" },
        premise_goals: [{ goal_id: "actual-goal", required_bindings: { actor: "bob" } }]
      },
      observations: [{ ...admitObs(cat, "obs-unknown-goal", "I went hiking alone."), bindings: { actor: "bob" }, goal_ids: ["unknown_goal"] }]
    }));
    expect(preservedUnknown.observations[0]?.goal_ids).toEqual(["unknown_goal"]);
    const unknownReduced = reduceTaskEvidence({
      contract: preservedUnknown.contract,
      observations: preservedUnknown.observations,
      exposures: [exp]
    });
    expect(unknownReduced.evidence_synthesis.relational_join?.goal_satisfaction[0]?.status).toBe("unwitnessed");

    const literalGGoals = bindCallerTaskEvidence(CallerTaskEvidenceRequestSchema.parse({
      contract: {
        task_revision: "rev-literal-g",
        objective: { kind: "open_qa" },
        premise_goals: [
          { goal_id: "g2", predicate: "hiking" },
          { goal_id: "g1", predicate: "cycling" },
          { goal_id: "third", predicate: "swimming" }
        ]
      },
      observations: [{ ...admitObs(cat, "obs-lit-g", "I went hiking alone."), goal_ids: ["g1", "g3"] }]
    }));
    expect(literalGGoals.observations[0]?.goal_ids).toEqual(["g1", "g3"]);
  });
});
