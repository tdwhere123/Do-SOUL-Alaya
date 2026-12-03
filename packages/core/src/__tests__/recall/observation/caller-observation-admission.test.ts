import { describe, expect, it } from "vitest";
import {
  CallerTaskEvidenceRequestSchema, type GroundedObservationInput, type ObservationMeasure, type SourceExposureDescriptor
} from "@do-soul/alaya-protocol";
import {
  admitGroundedObservations, bindCallerTaskEvidence, findMatchingNumericQuoteText, findUnsplitQuoteText,
  planBridgePreflightWithBudget, reduceTaskEvidence, requireHostSpan
} from "../../../index.js";
import { verifyDecodedDeliveryWithPlan } from "../../../recall/observation/delivery-receipt-verifier.js";
import type { GuardWorldModel } from "../../../recall/observation/guard-model.js";
import { evaluatePack } from "../../../recall/observation/interval-union-pack-selector.js";
import { resolveSpanTurnAttribution } from "../../../recall/observation/span-catalog.js";
import { assembleEvidenceSynthesis } from "../../../recall/observation/task-evidence-synthesis.js";
import { admitObs, catWith, closedCert, contractFor, makeExp } from "./task-selector-fixtures.js";

const contract = { task_revision: "rev-plan", objective: { kind: "enumerate" } };
const measure = (value: number): ObservationMeasure => ({ kind: "extensive", unit: "EUR", value });

describe("caller observation admission", () => {
  it("uses the same complete numeric literals for full and abbreviated records", () => {
    const exp = makeExp("ledger", "Compute spend: 42 EUR. Tax: 5 EUR. Receipt code A24B.");
    const cat = catWith(exp, ["Compute spend", "42 EUR", "5 EUR", "Receipt code A24B"]);
    const mention = requireHostSpan(cat, "42 EUR");
    const base = admitObs(cat, "old", "42 EUR");
    const proposal: GroundedObservationInput = {
      observation_id: "proposal", task_revision: "rev-plan", root_id: exp.root_id, source_version: exp.source_version,
      content_digest: exp.content_digest, mention_span_id: mention.span_id, canonical_key: "42 EUR",
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    };
    const { results } = admitGroundedObservations(cat, [
      { ...proposal, observation_id: "quoted", value_quote: "42", measure: measure(42) },
      { ...proposal, observation_id: "quoted-wrong", value_quote: "42", measure: measure(24) },
      { ...proposal, observation_id: "fragments", value_quote: "2 EUR", measure: measure(2) }
    ], { verify_proposal_operands: true });
    const legacySupport = {
      ...admitObs(cat, "in-support", "Compute spend"), supporting_spans: [mention], measure: measure(42)
    };
    const bound = bindCallerTaskEvidence(CallerTaskEvidenceRequestSchema.parse({
      contract, observations: [
        { ...base, measure: measure(42) },
        { ...base, observation_id: "wrong", measure: measure(24), supporting_spans: [requireHostSpan(cat, "Receipt code A24B")] },
        { ...base, observation_id: "singular", measure: { ...measure(42), basis: "singular_instance" } },
        legacySupport
      ]
    }), { resolvedObservationAdmissions: results });
    expect(bound.observations.map((obs) => [obs.observation_id, obs.measure?.value])).toEqual([
      ["old", 42], ["in-support", 42], ["quoted", 42]
    ]);
    expect(bound.rejected_observation_proposals).toEqual(
      ["wrong", "singular", "quoted-wrong", "fragments"].map((observation_id) => ({ observation_id, reason: "ungrounded_measure_operand" }))
    );
  });

  it("rejects ambiguous observation IDs with dependent edges and supersession while retaining identical rows once", () => {
    const a = catWith(makeExp("alpha", "Alpha cost 42 EUR"), ["Alpha cost 42 EUR"]);
    const b = catWith(makeExp("beta", "Beta cost 19 EUR"), ["Beta cost 19 EUR"]);
    const alpha = admitObs(a, "shared-id", "Alpha cost 42 EUR");
    const beta = admitObs(b, "shared-id", "Beta cost 19 EUR");
    const firstDependent = { ...alpha, observation_id: "first-dependent", supersedes_observation_id: alpha.observation_id };
    const finalDependent = { ...alpha, observation_id: "final-dependent", supersedes_observation_id: firstDependent.observation_id };
    const sibling = { ...beta, observation_id: "sibling" };
    const other = { ...alpha, observation_id: "other" };
    const keep = { edge_id: "keep", left_observation_id: other.observation_id, right_observation_id: sibling.observation_id,
      supporting_spans: [other.mention_span, sibling.mention_span], epistemic_status: "conditional_hypothesis" };
    const bound = bindCallerTaskEvidence(CallerTaskEvidenceRequestSchema.parse({
      contract,
      observations: [alpha, firstDependent, finalDependent, sibling, other, other],
      equality_edges: [keep, keep, { ...keep, edge_id: "dependent", left_observation_id: alpha.observation_id }, { ...keep, edge_id: "ambiguous-edge" }],
      difference_edges: [{ ...keep, edge_id: "ambiguous-edge" }]
    }), { resolvedObservationAdmissions: [
      { status: "admitted", observation: beta },
      { status: "admitted", observation: { ...other, read_target: undefined } }
    ] });
    expect(bound.observations.map((obs) => obs.observation_id)).toEqual(["sibling", "other"]);
    expect(bound.rejected_observation_proposals).toEqual([
      { observation_id: "shared-id", reason: "conflicting_observation_id" },
      { observation_id: "first-dependent", reason: "rejected_observation_dependency" },
      { observation_id: "final-dependent", reason: "rejected_observation_dependency" }
    ]);
    expect(bound.equality_edges).toEqual([keep]);
    expect(bound.difference_edges).toEqual([]);
  });

  it("preserves per-input results and gives one admitted row per ID in a single catalog", () => {
    const exp = makeExp("ledger", "Alpha 42 EUR. Beta 19 EUR.");
    const cat = catWith(exp, ["Alpha 42 EUR", "Beta 19 EUR"]);
    const first = requireHostSpan(cat, "Alpha 42 EUR");
    const second = requireHostSpan(cat, "Beta 19 EUR");
    const obs: GroundedObservationInput = {
      observation_id: "same-span-id", root_id: exp.root_id, source_version: exp.source_version,
      content_digest: exp.content_digest, mention_span_id: first.span_id, bindings: { entity: "alpha" },
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    };
    const sibling = { ...obs, observation_id: "same-row", mention_span_id: second.span_id, bindings: { entity: "beta" } };
    const batch = admitGroundedObservations(cat, [obs, { ...obs, bindings: { entity: "other" } }, sibling, sibling]);
    expect(batch.results).toMatchObject([
      { status: "rejected", reason: "conflicting_observation_id" }, { status: "rejected", reason: "conflicting_observation_id" },
      { status: "admitted" }, { status: "admitted" }
    ]);
    expect(batch.admitted.map((row) => row.observation_id)).toEqual(["same-row"]);
  });

  it("resolves span turn attribution from headers and downgrades unmentioned cross-speaker subject claims", () => {
    const text = [
      "User: Melanie: We could do a family outing next week.",
      "Assistant: That sounds lovely!",
      "User: Caroline: Congrats, Melanie!"
    ].join("\n");
    const exp = makeExp("turn-attr", text);
    const cat = catWith(exp, [
      "We could do a family outing next week.",
      "That sounds lovely!",
      "Congrats, Melanie!"
    ]);
    const melSpan = requireHostSpan(cat, "We could do a family outing next week.");
    const asstSpan = requireHostSpan(cat, "That sounds lovely!");
    const carSpan = requireHostSpan(cat, "Congrats, Melanie!");

    expect(resolveSpanTurnAttribution(exp, melSpan)).toEqual({ speaker: "Melanie", host_role: "user" });
    expect(resolveSpanTurnAttribution(exp, asstSpan)).toEqual({ speaker: "assistant", host_role: "assistant" });
    expect(resolveSpanTurnAttribution(exp, carSpan)).toEqual({ speaker: "Caroline", host_role: "user" });

    const bareText = "Note: summary\nAlice: I went hiking.";
    const bareExp = makeExp("bare-turn", bareText);
    const bareCat = catWith(bareExp, ["I went hiking."]);
    expect(resolveSpanTurnAttribution(bareExp, requireHostSpan(bareCat, "I went hiking."))).toEqual({ speaker: "Alice" });

    const urlText = "User: http://example.com has details";
    const urlExp = makeExp("url-turn", urlText);
    const urlCat = catWith(urlExp, ["http://example.com has details"]);
    expect(resolveSpanTurnAttribution(urlExp, requireHostSpan(urlCat, "http://example.com has details")))
      .toEqual({ speaker: "user", host_role: "user" });

    const admitted = admitGroundedObservations(cat, [
      {
        observation_id: "cross-speaker-false", task_revision: "rev-plan", root_id: exp.root_id,
        source_version: exp.source_version, content_digest: exp.content_digest,
        mention_span_id: melSpan.span_id, bindings: { actor: "Caroline" },
        subject_match: "true", category_match: "true", realization_state: "realized_current",
        temporal_reading: { kind: "undated" }
      },
      {
        observation_id: "cross-speaker-mentioned", task_revision: "rev-plan", root_id: exp.root_id,
        source_version: exp.source_version, content_digest: exp.content_digest,
        mention_span_id: carSpan.span_id, bindings: { actor: "Melanie" },
        subject_match: "true", category_match: "true", realization_state: "realized_current",
        temporal_reading: { kind: "undated" }
      }
    ], { verify_proposal_operands: true });

    const byId = new Map(admitted.admitted.map((obs) => [obs.observation_id, obs]));
    expect(byId.get("cross-speaker-false")?.subject_match).toBe("unknown");
    expect(byId.get("cross-speaker-mentioned")?.subject_match).toBe("true");

    const melObs = byId.get("cross-speaker-mentioned")!;
    const reduced = reduceTaskEvidence({
      contract: contractFor({ kind: "enumerate" }),
      observations: [melObs],
      exposures: [exp],
      scope_certificate: closedCert("dom-turn", "rev-plan", [exp], [melObs])
    });
    expect(reduced.evidence_synthesis.confirmed_components[0]?.speaker).toBe("Caroline");
  });

  it("rejects ungrounded canonical_key/entity proposals under verify_proposal_operands while admitting lexically grounded identifiers", () => {
    const drExp = makeExp("dr-patel", "User: I see Dr. Patel, it's every two weeks.");
    const drCat = catWith(drExp, ["User: I see Dr. Patel, it's every two weeks."]);
    const drSpan = requireHostSpan(drCat, "User: I see Dr. Patel, it's every two weeks.");
    const gradExp = makeExp("emma-grad", "User: I attended Emma's preschool graduation.");
    const gradCat = catWith(gradExp, ["User: I attended Emma's preschool graduation."]);
    const gradSpan = requireHostSpan(gradCat, "User: I attended Emma's preschool graduation.");

    const drRes = admitGroundedObservations(drCat, [{
      observation_id: "hallucinated-doctor", task_revision: "rev-plan", root_id: drExp.root_id,
      source_version: drExp.source_version, content_digest: drExp.content_digest,
      mention_span_id: drSpan.span_id, canonical_key: "dr-johnson", bindings: { entity: "dr.-johnson" },
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "undated" }
    }], { verify_proposal_operands: true });
    expect(drRes.results[0]).toMatchObject({ status: "rejected", reason: "quote_mismatch" });

    const gradRes = admitGroundedObservations(gradCat, [{
      observation_id: "grounded-grad", task_revision: "rev-plan", root_id: gradExp.root_id,
      source_version: gradExp.source_version, content_digest: gradExp.content_digest,
      mention_span_id: gradSpan.span_id, canonical_key: "emma-graduation-ceremony",
      bindings: { entity: "emma-graduation-ceremony" },
      subject_match: "true", category_match: "true", realization_state: "realized_historical",
      temporal_reading: { kind: "undated" }
    }], { verify_proposal_operands: true });
    expect(gradRes.results[0]?.status).toBe("admitted");
  });

  it("attributes speakers and slices verified quotes when exposure omits workspace_id", () => {
    const guardModel: GuardWorldModel = { mode: "exact_under_guard_model", variables: [], worlds: [new Map()] };
    const runWithOmittedExposureWorkspace = (rootId: string, text: string, phrase: string) => {
      const exp = makeExp(rootId, text, undefined, undefined, "ws-prod");
      const cat = catWith(exp, [phrase]);
      const rawObs = admitObs(cat, `obs-${rootId}`, phrase);
      const obs = { ...rawObs, mention_span: { ...rawObs.mention_span, text: "unverified-fallback" } };
      const exposure = { ...exp, workspace_id: undefined } as unknown as SourceExposureDescriptor;
      return assembleEvidenceSynthesis({
        contract: contractFor({ kind: "enumerate" }),
        observations: [obs],
        eqEdges: [],
        diffEdges: [],
        exposures: [exposure],
        guardModel,
        feasibleGuardModel: guardModel,
        constraints: [],
        semanticStatus: "certified_complete",
        scopeStatus: "exhausted_under_contract"
      }).evidence_synthesis;
    };

    const melSynth = runWithOmittedExposureWorkspace(
      "mel-yoga",
      "User: Melanie: I started taking yoga on Wednesdays.\n",
      "taking yoga on Wednesdays"
    );
    expect(melSynth.confirmed_components[0]?.speaker).toBe("Melanie");
    expect(melSynth.confirmed_components[0]?.representative_quote).toBe("taking yoga on Wednesdays");

    const userSynth = runWithOmittedExposureWorkspace(
      "user-zumba",
      "User: I attend Zumba on Tuesdays.\n",
      "attend Zumba on Tuesdays"
    );
    expect(userSynth.confirmed_components[0]?.speaker).toBe("user");
    expect(userSynth.confirmed_components[0]?.representative_quote).toBe("attend Zumba on Tuesdays");
  });

  it("grounds unsplit numeric quotes, enforces target_subject attribution, resolves g1/g2 aliases, and routes bridge_hints", () => {
    expect(findUnsplitQuoteText("Spend 42 EUR (id A24B)", "42 EUR")).toBe("42 EUR");
    expect(findUnsplitQuoteText("Spend 42 EUR (id A24B)", "2 EUR")).toBeUndefined();
    expect(findUnsplitQuoteText("Spend 42 EUR (id A24B)", "   ")).toBeUndefined();
    expect(findMatchingNumericQuoteText("Spend 42 EUR or 19 EUR", "42 EUR", 42)).toBe("42 EUR");
    expect(findMatchingNumericQuoteText("Spend 42 EUR or 19 EUR", "42 EUR", 19)).toBeUndefined();

    const text = [
      "User: Caroline: Grandma gave Melanie a necklace.",
      "User: Caroline: Did Melanie wear it to the park?",
      "User: Caroline: I bought my own bracelet."
    ].join("\n");
    const exp = { ...makeExp("subj-attr", text), recorded_at: "2023-06-15T12:00:00.000Z" };
    const cat = catWith(exp, [
      "Grandma gave Melanie a necklace.",
      "Did Melanie wear it to the park?",
      "I bought my own bracelet.",
      "wear it"
    ]);
    const necklaceSpan = requireHostSpan(cat, "Grandma gave Melanie a necklace.");
    const questionSpan = requireHostSpan(cat, "Did Melanie wear it to the park?");
    const braceletSpan = requireHostSpan(cat, "I bought my own bracelet.");
    const common = {
      task_revision: "rev-subj", root_id: exp.root_id, source_version: exp.source_version,
      content_digest: exp.content_digest, category_match: "true" as const, realization_state: "realized_current" as const,
      temporal_reading: { kind: "undated" as const }
    };
    const admitted = admitGroundedObservations(cat, [
      { ...common, observation_id: "mel-holder", mention_span_id: necklaceSpan.span_id, bindings: { holder: "melanie" }, subject_match: "true" },
      { ...common, observation_id: "caroline-asked", mention_span_id: questionSpan.span_id, subject_match: "true" },
      { ...common, observation_id: "caroline-holder", mention_span_id: braceletSpan.span_id, bindings: { holder: "caroline" }, subject_match: "true" }
    ], { verify_proposal_operands: true, target_subject: "melanie" });
    const byId = new Map(admitted.admitted.map((o) => [o.observation_id, o]));
    expect(byId.get("mel-holder")?.subject_match).toBe("true");
    expect(byId.get("caroline-asked")?.subject_match).toBe("unknown");
    expect(byId.get("caroline-holder")?.subject_match).toBe("false");

    const weekdayAdmitted = admitGroundedObservations(cat, [{
      ...common, observation_id: "weekday-slot", mention_span_id: necklaceSpan.span_id, subject_match: "true",
      temporal_reading: {
        kind: "interval", start_iso: "2023-06-14T00:00:00.000Z", end_iso: "2023-06-14T23:59:59.000Z",
        time_span_id: questionSpan.span_id, caller_time_quote: "wear it"
      }
    }], { verify_proposal_operands: true, identity_sort: { kind: "recurrence_slot", projection: "weekday" }, temporal_requirement_kind: "any" });
    expect(weekdayAdmitted.admitted[0]?.temporal_reading).toEqual({ kind: "undated" });

    const reducedTarget = reduceTaskEvidence({
      contract: { ...contractFor({ kind: "enumerate" }), task_revision: "rev-subj", subject_requirement: "attributed_match", target_subject: "melanie" },
      observations: admitted.admitted,
      exposures: [exp],
      scope_certificate: closedCert("dom-subj", "rev-subj", [exp], admitted.admitted)
    });
    expect(reducedTarget.evidence_synthesis.disqualified_mentions).toEqual([
      expect.objectContaining({ observation_id: "caroline-holder", reason: "subject_mismatch" })
    ]);

    const tStart = makeExp("start-root", "User: Race started on May 1, 2023.");
    const tEnd = makeExp("end-root", "User: Race ended on May 5, 2023.");
    const cStart = catWith(tStart, ["Race started on May 1, 2023.", "May 1, 2023"]);
    const cEnd = catWith(tEnd, ["Race ended on May 5, 2023.", "May 5, 2023"]);
    const oStart = {
      ...admitObs(cStart, "obs-start", "Race started on May 1, 2023."),
      temporal_reading: {
        kind: "interval" as const, start_iso: "2023-05-01T00:00:00.000Z", end_iso: "2023-05-01T23:59:59.000Z",
        time_span: requireHostSpan(cStart, "May 1, 2023")
      },
      goal_ids: ["g1"]
    };
    const oEnd = {
      ...admitObs(cEnd, "obs-end", "Race ended on May 5, 2023."),
      temporal_reading: {
        kind: "interval" as const, start_iso: "2023-05-05T00:00:00.000Z", end_iso: "2023-05-05T23:59:59.000Z",
        time_span: requireHostSpan(cEnd, "May 5, 2023")
      },
      goal_ids: ["g2"]
    };
    const boundAliases = bindCallerTaskEvidence(CallerTaskEvidenceRequestSchema.parse({
      mode: "select",
      max_observation_steps: 4,
      max_delivery_bytes: 24_576,
      bridge_hints: [{ query_hint: "race finish date", bridge_tokens: ["race", "finish"] }],
      contract: {
        task_revision: "rev-plan",
        objective: { kind: "open_qa" },
        target_subject: "  Melanie ",
        premise_goals: [
          { goal_id: "start-event", endpoint_order: 0, predicate: "started" },
          { goal_id: "end-event", endpoint_order: 1, predicate: "ended" }
        ]
      },
      observations: [oStart, oEnd]
    }));
    expect(boundAliases.contract.target_subject).toBe("melanie");
    expect(boundAliases.max_delivery_bytes).toBe(24_576);
    expect(boundAliases.observations.map((o) => o.goal_ids)).toEqual([["start-event"], ["end-event"]]);
    const aliasReduced = reduceTaskEvidence({
      contract: {
        ...boundAliases.contract,
        premise_goals: [
          { goal_id: "start-event", endpoint_order: 0, join_vars: ["actor"], predicate: "started" },
          { goal_id: "end-event", endpoint_order: 1, join_vars: ["actor"], predicate: "ended" }
        ]
      },
      observations: boundAliases.observations.map((o) => ({ ...o, bindings: { actor: "nate" } })),
      exposures: [tStart, tEnd]
    });
    expect(aliasReduced.evidence_synthesis.relational_join?.goal_pair_day_delta).toBe(4);
    expect(planBridgePreflightWithBudget({ ...boundAliases, observations: [] }).queries[0]).toBe("race finish");
    const verified = verifyDecodedDeliveryWithPlan({
      wire: { delivery_id: "del-hints", total_count: 0, results: [] },
      workspace_id: "ws-plan", request_digest: "req-hints", snapshot_id: "snap-hints",
      program_kind: "native_query", selector_mode: "select", candidate_count: 0, selected_roots: [],
      task_evidence: { ...boundAliases, observations: [] },
      stage_timings_ms: { compile_ms: 0, acquire_ms: 0, observe_ms: 0, select_ms: 0, encode_ms: 0, verify_ms: 0, total_ms: 0 },
      resource_vector: {
        max_encoded_bytes: 100_000, max_total_tokens: 24_576, max_total_tokens_unit: "utf8_bytes",
        page_budget: 8, work_units_spent: 0, memory_bytes_spent: 0, native_bytes_read: 0,
        provider_calls: 0, garden_enqueue: 0, open_actions_taken: 0
      }
    });
    expect(verified.receipt.next_actions?.some((g) => g.legal_action.kind === "bridge_recall" && g.legal_action.query_hint === "race finish date")).toBe(true);
  });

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
