import { describe, expect, it } from "vitest";
import { SourceSemanticResourceLedger, canonicalJson } from "@do-soul/alaya-protocol";
import type { GroundedDifferenceEdge, GroundedObservation, TaskContract } from "@do-soul/alaya-protocol";
import { admitGroundedObservation, fieldContractSha256, reduceTaskEvidence, requireHostSpan, selectJointIntervalUnionPack } from "../../../index.js";
import { computeChromaticLowerBound } from "../../../recall/observation/chromatic-bound.js";
import { compileSourceLexicalQuery, scoreSourceLexicalContent } from "../../../source-index/source-lexical-navigation.js";
import { catWith, closedCert, contractFor, makeExp } from "./task-selector-fixtures.js";

function observation(id: string, title: string, bindings: GroundedObservation["bindings"], interval?: readonly [string, string]) {
  const stamp = "2032-01-01";
  const exposure = makeExp(id, title + " " + stamp);
  const catalog = catWith(exposure, [title, stamp]);
  const result = admitGroundedObservation(catalog, {
    observation_id: id, task_revision: "rev-plan",
    root_id: id, source_version: exposure.source_version, content_digest: exposure.content_digest,
    mention_span_id: requireHostSpan(catalog, title).span_id, bindings,
    category_match: "true", subject_match: "true", realization_state: "realized_current",
    temporal_reading: interval === undefined ? { kind: "undated" } : {
      kind: "interval", start_iso: interval[0] + "T00:00:00Z", end_iso: interval[1] + "T00:00:00Z",
      time_span_id: requireHostSpan(catalog, stamp).span_id
    }
  });
  if (result.status !== "admitted") throw new Error(result.reason);
  return result.observation;
}

describe("typed evidence algebra", () => {
  it("proves three colors for the five-cycle while witnessing only two clique vertices", () => {
    const graph = [[1, 4], [0, 2], [1, 3], [2, 4], [0, 3]];
    const result = computeChromaticLowerBound(graph);
    expect(result).toMatchObject({ minDistinct: 3, bound_precision: "exact_chromatic" });
    const [first, second] = result.clique_vertices;
    expect(result.clique_vertices).toHaveLength(2);
    expect(graph[first!]).toContain(second);
    const larger = computeChromaticLowerBound([...graph, ...Array.from({ length: 12 }, () => [])]);
    expect(larger).toMatchObject({ minDistinct: 2, bound_precision: "witnessed_clique_lower_bound" });
  });

  it.each([
    ["training", "reading", "review"], ["訓練", "閱讀", "複習"],
    ["運動", "読書", "練習"], ["entrenamiento", "lectura", "repaso"]
  ])("projects weekday union and common holder items independently of source language", (one, two, three) => {
    const observations = [
      observation("o1", one, { weekday: "1", activity: "a1", recurrence_slot: "r1", holder: "h1", item_class: "i1" }),
      observation("o2", two, { weekday: "1", activity: "a2", recurrence_slot: "r1", holder: "h2", item_class: "i1" }),
      observation("o3", three, { weekday: "3", activity: "a1", recurrence_slot: "r2", holder: "h1", item_class: "i2" })
    ];
    const contract = contractFor({ kind: "exact_count" });
    const evaluate = (identity_sort: TaskContract["identity_sort"]) =>
      reduceTaskEvidence({ contract: { ...contract, identity_sort }, observations }).evidence_synthesis.identity_quotient;
    expect(evaluate({ kind: "recurrence_slot", projection: "weekday" })).toEqual({
      sort: "recurrence_slot", observed_count_range: [2, 2],
      witnessed: [{ key: "1", observation_ids: ["o1", "o2"] }, { key: "3", observation_ids: ["o3"] }]
    });
    expect(evaluate({ kind: "recurrence_slot", projection: "activity_slot" })?.observed_count_range).toEqual([3, 3]);
    expect(evaluate({ kind: "holder_item_class", holders: ["h1", "h2"] })).toEqual({
      sort: "holder_item_class", observed_count_range: [1, 1], witnessed: [{ key: "i1", observation_ids: ["o1", "o2"] }]
    });
    expect(scoreSourceLexicalContent(one, compileSourceLexicalQuery(one))).toBeGreaterThan(0);
  });

  it("keeps overlapping revisions maximal and materializes them across objectives", () => {
    const observations = [
      { ...observation("a", "矛盾更新", { state_key: "d1" }, ["2032-01-02", "2032-01-06"]), state_value: "1" },
      { ...observation("b", "revisión", { state_key: "d1" }, ["2032-01-04", "2032-01-09"]), state_value: "2" }
    ];
    const run = (objective: TaskContract["objective"]) => reduceTaskEvidence({ contract: contractFor(objective), observations }).evidence_synthesis;
    const latest = run({ kind: "latest" }), open = run({ kind: "open_qa" });
    expect(latest.intensive_state_resolutions).toEqual(open.intensive_state_resolutions);
    expect(latest.latest_active_component).toBeNull();
    expect(latest.intensive_state_resolutions[0]).toMatchObject({
      status: "ambiguous", maximal_alternatives: [{ observation_id: "a" }, { observation_id: "b" }]
    });
    const asOf = reduceTaskEvidence({
      contract: contractFor({ kind: "latest", as_of_iso: "2032-01-06T00:00:00Z" }), observations
    });
    expect(asOf.qualification_residual.latest_tie_observation_ids).toEqual(["a", "b"]);
  });

  it("publishes a partial quantity with closed extraction coverage when a contributor remains uncertain", () => {
    const exposures = [makeExp("a", "甲 2032-01-01"), makeExp("b", "乙 2032-01-01")];
    const observations = [
      { ...observation("a", "甲", {}), measure: { kind: "extensive" as const, value: 2, unit: "u1" } },
      { ...observation("b", "乙", {}), measure: { kind: "extensive" as const, value: 3, unit: "u1" }, category_match: "unknown" as const }
    ];
    const base = contractFor({ kind: "open_qa" }, "frozen_authorized_subset");
    const scope_certificate = closedCert(base.declared_scope.domain_id, base.task_revision, exposures, observations);
    if (scope_certificate.status !== "exhausted_under_contract") throw new Error(scope_certificate.status);
    const contract = { ...base, declared_scope: { ...base.declared_scope, authorized_inventory_pins: scope_certificate.inventory_pins } };
    const result = reduceTaskEvidence({ contract, observations, exposures, scope_certificate });
    expect(result.scope_status).toBe("exhausted_under_contract");
    expect(result.evidence_synthesis.extensive_sums).toMatchObject([{ total: 2, certified_complete: false }]);
  });

  it("keeps endpoint uncertainty separate and rejects conditional candidates with incompatible bindings", () => {
    const contract = { ...contractFor({ kind: "open_qa" }), premise_goals: [
      { goal_id: "start", endpoint_order: 0 as const, join_vars: ["entity"] },
      { goal_id: "end", endpoint_order: 1 as const, join_vars: ["entity"] }
    ] };
    const makeEndpoint = (id: string, goal: string, entity: string, interval: readonly [string, string]) =>
      ({ ...observation(id, id, { entity }, interval), goal_ids: [goal] });
    const start = makeEndpoint("opening", "start", "x1", ["2032-01-01", "2032-01-01"]);
    const laterStart = makeEndpoint("alternative", "start", "x1", ["2032-01-02", "2032-01-03"]);
    const end = makeEndpoint("closing", "end", "x1", ["2032-01-10", "2032-01-10"]);
    const maybe = { ...makeEndpoint("conditional", "end", "x1", ["2032-01-12", "2032-01-12"]), category_match: "unknown" as const };
    const mismatch = { ...maybe, observation_id: "incompatible", bindings: { entity: "x2" } };
    const result = reduceTaskEvidence({ contract, observations: [start, laterStart, end, maybe, mismatch] }).evidence_synthesis.relational_join;
    expect(result).toMatchObject({ goal_pair_day_delta: null, goal_pair_day_range: [7, 9] });
    expect(result?.conditional_endpoint_alternatives).toHaveLength(2);
    expect(result?.conditional_endpoint_alternatives?.every((row) => row.guards[0]?.observation_id === "conditional")).toBe(true);

    const threeGoals = { ...contract, premise_goals: [...contract.premise_goals, { goal_id: "link", join_vars: ["entity"] }] };
    const onlyCandidate = (entity: string) => reduceTaskEvidence({ contract: threeGoals, observations: [start, maybe, {
      ...observation("link-evidence", "一緒", { entity }), goal_ids: ["link"]
    }] }).evidence_synthesis.relational_join?.conditional_endpoint_alternatives;
    expect(onlyCandidate("x1")).toHaveLength(1);
    expect(onlyCandidate("x2")).toEqual([]);
  });

  it("widens a projected witness only when the encoder fits the original byte interval", () => {
    const exp = makeExp("source", "Antes de la reunión. 記録。Después de la reunión.");
    const catalog = catWith(exp, ["記録"]);
    const obs = admitGroundedObservation(catalog, {
      observation_id: "operand", task_revision: "rev-plan", root_id: exp.root_id,
      source_version: exp.source_version, content_digest: exp.content_digest,
      mention_span_id: requireHostSpan(catalog, "記録").span_id,
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (obs.status !== "admitted") throw new Error(obs.reason);
    const { abs_start, abs_end } = obs.observation.mention_span;
    const interval = { workspace_id: exp.workspace_id, root_id: exp.root_id, source_version: exp.source_version,
      content_digest: exp.content_digest, start_byte: abs_start - 8, end_byte: abs_end + 8 };
    const availableBytes = interval.end_byte - interval.start_byte;
    const evaluate = (limit: number) => selectJointIntervalUnionPack({
      candidates: [{ candidate_id: "slot", root_id: exp.root_id, source_version: exp.source_version,
        content_digest: exp.content_digest, intervals: [interval], unlocked_component_ids: [], obligation_ids: [], access_position: 0 }],
      max_slots: 1, max_source_bytes: exp.end_byte,
      task_context: { contract: contractFor({ kind: "exact_count" }), observations: [obs.observation], exposures: [exp], max_window_bytes: availableBytes },
      meter: new SourceSemanticResourceLedger({ work_units: 10_000, memory_bytes: 1_000_000 }),
      fit_pack: (pack) => pack.flatMap(({ intervals }) => intervals).every(({ start_byte, end_byte }) => end_byte - start_byte <= limit)
    });
    const narrower = evaluate(12), expanded = evaluate(availableBytes);
    expect(narrower.projected_windows?.slot?.text).toContain("記録");
    expect(expanded.projected_windows?.slot).toBeUndefined();
    expect(expanded.total_interval_union_bytes).toBe(availableBytes);
    expect(expanded.certified_min_distinct).toBe(narrower.certified_min_distinct);
  });

  it("uses chromatic lower bounds for unbound entity sorts and rejects sort-key internal difference conflicts", () => {
    const unboundNodes = ["u0", "u1", "u2", "u3", "u4"].map((id) => observation(id, `unbound-${id}`, {}));
    const cycleEdges: GroundedDifferenceEdge[] = [0, 1, 2, 3, 4].map((i) => {
      const a = unboundNodes[i]!, b = unboundNodes[(i + 1) % 5]!;
      return {
        edge_id: `c5-${i}`, left_observation_id: a.observation_id, right_observation_id: b.observation_id,
        supporting_spans: [a.mention_span, b.mention_span], epistemic_status: "structural_exact"
      };
    });
    const entityContract = { ...contractFor({ kind: "exact_count" }), identity_sort: { kind: "entity" as const } };
    const unboundC5 = reduceTaskEvidence({ contract: entityContract, observations: unboundNodes, difference_edges: cycleEdges });
    expect(unboundC5.observed_count_bounds).toMatchObject({ min: 3, max: 5, bound_status: "exact_chromatic" });

    const left = observation("e-left", "dup-left", { entity: "same-entity" });
    const right = observation("e-right", "dup-right", { entity: "same-entity" });
    const conflict = reduceTaskEvidence({
      contract: entityContract,
      observations: [left, right],
      difference_edges: [{
        edge_id: "diff-same-entity", left_observation_id: left.observation_id, right_observation_id: right.observation_id,
        supporting_spans: [left.mention_span, right.mention_span], epistemic_status: "structural_exact"
      }]
    });
    expect(conflict.semantic_status).toBe("model_conflict");
  });

  it("withholds confirmed multi-goal endpoint deltas on empty remainder goals and checks joint guard worlds", () => {
    const threeGoalContract: TaskContract = {
      ...contractFor({ kind: "open_qa" }),
      premise_goals: [
        { goal_id: "start", endpoint_order: 0, join_vars: [] },
        { goal_id: "end", endpoint_order: 1, join_vars: [] },
        { goal_id: "third", join_vars: [] }
      ]
    };
    const s = { ...observation("s1", "start", { actor: "a" }, ["2032-01-01", "2032-01-01"]), goal_ids: ["start"] };
    const e = { ...observation("e1", "end", { actor: "a" }, ["2032-01-05", "2032-01-05"]), goal_ids: ["end"] };
    const missingThird = reduceTaskEvidence({ contract: threeGoalContract, observations: [s, e] }).evidence_synthesis.relational_join;
    expect(missingThird?.goal_pair_day_range).toBeNull();
    expect(missingThird?.goal_pair_day_delta).toBeNull();

    const thirdWitness = { ...observation("t1", "third", { actor: "a" }), goal_ids: ["third"] };
    const guardedStart = { ...s, observation_id: "sg", category_match: { kind: "guarded" as const, guard: { op: "var" as const, var_id: "g" } } };
    const guardedEndCompat = { ...e, observation_id: "eg-compat", subject_match: { kind: "guarded" as const, guard: { op: "var" as const, var_id: "g" } } };
    const guardedEndIncompat = { ...e, observation_id: "eg-incompat", subject_match: { kind: "guarded" as const, guard: { op: "not" as const, arg: { op: "var" as const, var_id: "g" } } } };
    const compat = reduceTaskEvidence({
      contract: threeGoalContract, observations: [guardedStart, guardedEndCompat, thirdWitness]
    }).evidence_synthesis.relational_join;
    expect(compat?.conditional_endpoint_alternatives).toHaveLength(1);
    const incompat = reduceTaskEvidence({
      contract: threeGoalContract, observations: [guardedStart, guardedEndIncompat, thirdWitness]
    }).evidence_synthesis.relational_join;
    expect(incompat?.conditional_endpoint_alternatives).toEqual([]);

    // Remainder-only shared variable consistency across 2 non-endpoint goals + >6-var joint guard conflict
    const fourGoalContract: TaskContract = {
      ...contractFor({ kind: "open_qa" }),
      premise_goals: [
        { goal_id: "start", endpoint_order: 0, join_vars: [] },
        { goal_id: "end", endpoint_order: 1, join_vars: [] },
        { goal_id: "remA", join_vars: ["mid"] },
        { goal_id: "remB", join_vars: ["mid"] }
      ]
    };
    const remAlpha = { ...observation("ra", "rem-a", { actor: "a", mid: "alpha" }), goal_ids: ["remA"] };
    const remBeta = { ...observation("rb", "rem-b", { actor: "a", mid: "beta" }), goal_ids: ["remB"] };
    const remAlpha2 = { ...observation("rb-match", "rem-b-ok", { actor: "a", mid: "alpha" }), goal_ids: ["remB"] };
    const remDisjoint = reduceTaskEvidence({
      contract: fourGoalContract,
      observations: [guardedStart, guardedEndCompat, remAlpha, remBeta]
    }).evidence_synthesis.relational_join;
    expect(remDisjoint?.conditional_endpoint_alternatives).toEqual([]);

    const eightVarGuards = ["v1", "v2", "v3", "v4", "v5", "v6", "v7", "v8"].map((id) => ({
      expr: { op: "or" as const, args: [{ op: "var" as const, var_id: id }, { op: "not" as const, arg: { op: "var" as const, var_id: id } }] },
      provenance: { kind: "contract_prior" as const, basis_ref: `c-${id}` }
    }));
    const largeWorldIncompat = reduceTaskEvidence({
      contract: fourGoalContract,
      observations: [guardedStart, guardedEndIncompat, remAlpha, remAlpha2],
      guard_constraints: eightVarGuards
    }).evidence_synthesis.relational_join;
    expect(largeWorldIncompat?.conditional_endpoint_alternatives).toEqual([]);
    const largeWorldCompat = reduceTaskEvidence({
      contract: fourGoalContract,
      observations: [guardedStart, guardedEndCompat, remAlpha, remAlpha2],
      guard_constraints: eightVarGuards
    }).evidence_synthesis.relational_join;
    expect(largeWorldCompat?.conditional_endpoint_alternatives).toHaveLength(1);

    // Missing shared remainder variable cannot act as a wildcard, and 14-var satisfiable guard retains alternative
    const remMissingMid = { ...observation("rb-unbound", "rem-b-unbound", { actor: "a" }), goal_ids: ["remB"] };
    const missingMidRes = reduceTaskEvidence({
      contract: fourGoalContract,
      observations: [guardedStart, guardedEndCompat, remAlpha, remMissingMid]
    }).evidence_synthesis.relational_join;
    expect(missingMidRes?.conditional_endpoint_alternatives).toEqual([]);

    const fourteenVarGuards = Array.from({ length: 14 }, (_, idx) => {
      const id = `gv${idx + 1}`;
      return {
        expr: { op: "or" as const, args: [{ op: "var" as const, var_id: id }, { op: "not" as const, arg: { op: "var" as const, var_id: id } }] },
        provenance: { kind: "contract_prior" as const, basis_ref: `c14-${id}` }
      };
    });
    const fourteenVarCompat = reduceTaskEvidence({
      contract: fourGoalContract,
      observations: [guardedStart, guardedEndCompat, remAlpha, remAlpha2],
      guard_constraints: fourteenVarGuards
    }).evidence_synthesis.relational_join;
    expect(fourteenVarCompat?.conditional_endpoint_alternatives).toHaveLength(1);
  });

  it("enforces latest.as_of_iso cutoff on fallback latest_active_component and ignores post-cutoff supersession", () => {
    const futureObs = observation("fut-1", "future-event", { actor: "a" }, ["2035-06-10", "2035-06-10"]);
    const undatedObs = observation("und-1", "undated-event", { actor: "a" });
    const postCutoff = reduceTaskEvidence({
      contract: contractFor({ kind: "latest", as_of_iso: "2035-01-01T00:00:00Z" }),
      observations: [futureObs, undatedObs]
    });
    expect(postCutoff.evidence_synthesis.latest_active_component).toBeNull();

    const jan1Obs = observation("jan-1", "jan1-event", { actor: "a" }, ["2035-01-01", "2035-01-01"]);
    const jan3Superseder = {
      ...observation("jan-3", "jan3-event", { actor: "a" }, ["2035-01-03", "2035-01-03"]),
      supersedes_observation_id: "jan-1"
    };
    const asOfJan2 = reduceTaskEvidence({
      contract: contractFor({ kind: "latest", as_of_iso: "2035-01-02T00:00:00Z" }),
      observations: [jan1Obs, jan3Superseder]
    });
    expect(asOfJan2.evidence_synthesis.latest_active_component?.observation_ids).toEqual(["jan-1"]);

    // Even when Jan 1 is an unconfirmed candidate ("unknown") and Jan 3 is a confirmed ("true") superseder,
    // Jan 3 is outside the Jan 2 horizon and must not displace the Jan 1 candidate pool.
    const jan1Unknown = { ...jan1Obs, category_match: "unknown" as const };
    const candidateOnlyJan2 = reduceTaskEvidence({
      contract: contractFor({ kind: "latest", as_of_iso: "2035-01-02T00:00:00Z" }),
      observations: [jan1Unknown]
    });
    const withPostCutoffConfirmed = reduceTaskEvidence({
      contract: contractFor({ kind: "latest", as_of_iso: "2035-01-02T00:00:00Z" }),
      observations: [jan1Unknown, jan3Superseder]
    });
    expect(candidateOnlyJan2.evidence_synthesis.latest_active_component?.observation_ids).toEqual(["jan-1"]);
    expect(withPostCutoffConfirmed.evidence_synthesis.latest_active_component?.observation_ids).toEqual(["jan-1"]);

    // Post-cutoff observations and edges cannot induce model_conflict or merge pre-cutoff components as of Jan 2
    const jan1Alt = observation("jan-1-b", "jan1-alt", { actor: "a" }, ["2035-01-01", "2035-01-01"]);
    const withPostCutoffConflictAndBridge = reduceTaskEvidence({
      contract: contractFor({ kind: "latest", as_of_iso: "2035-01-02T00:00:00Z" }),
      observations: [jan1Obs, jan1Alt, jan3Superseder],
      equality_edges: [
        { edge_id: "eq-f1", left_observation_id: "jan-1", right_observation_id: "jan-3", supporting_spans: [jan1Obs.mention_span], epistemic_status: "structural_exact" },
        { edge_id: "eq-f2", left_observation_id: "jan-1-b", right_observation_id: "jan-3", supporting_spans: [jan1Alt.mention_span], epistemic_status: "structural_exact" }
      ],
      difference_edges: [
        { edge_id: "df-f1", left_observation_id: "jan-1", right_observation_id: "jan-3", supporting_spans: [jan1Obs.mention_span], epistemic_status: "structural_exact" }
      ]
    });
    expect(withPostCutoffConflictAndBridge.semantic_status).toBe("partial_with_bounds");
    expect(withPostCutoffConflictAndBridge.evidence_synthesis.confirmed_component_count).toBe(2);
    expect(withPostCutoffConflictAndBridge.evidence_synthesis.disqualified_mentions.map((d) => d.observation_id)).toEqual(["jan-3"]);
  });

  it("retains incumbent without fit_pack on 0/2-unit exhaustion with accurate bytes, explicit unverified max, and encoder_fit_verified: false, and converges receipt wire_bytes across 10k digit/flag boundary", async () => {
    const { reconcileAttachedReceiptWireBudget } = await import("../../../recall/observation/task-observation-loop.js");
    const { verifyDecodedDeliveryEvidence } = await import("../../../recall/observation/delivery-receipt-verifier.js");
    const { encodeRecallPageResponse } = await import("../../../recall/runtime/recall-page-encoding.js");

    const zeroWorkSel = selectJointIntervalUnionPack({
      candidates: [{
        candidate_id: "inc-0", root_id: "r-inc", source_version: "v1", content_digest: `sha256:${"c".repeat(64)}`,
        intervals: [{ workspace_id: "ws-typed", root_id: "r-inc", source_version: "v1", content_digest: `sha256:${"c".repeat(64)}`, start_byte: 0, end_byte: 16 }],
        unlocked_component_ids: ["u-inc"], obligation_ids: ["obs:o1"], access_position: 0
      }],
      incumbent_candidate_ids: ["inc-0"],
      max_slots: 1,
      max_source_bytes: 1024,
      meter: new SourceSemanticResourceLedger({ work_units: 0, memory_bytes: 65_536 })
    });
    expect(zeroWorkSel.status).toBe("incumbent_retained_on_exhaustion");
    expect(zeroWorkSel.selected_candidate_ids).toEqual(["inc-0"]);
    expect(zeroWorkSel.total_interval_union_bytes).toBe(16);
    expect(zeroWorkSel.covered_obligations).toEqual(["obs:o1"]);
    expect(zeroWorkSel.unlocked_component_count).toBe(1);
    expect(zeroWorkSel.score_verified).toBe(true);
    expect(zeroWorkSel.anytime_bounds?.encoder_fit_verified).toBe(false);

    const tinySel = selectJointIntervalUnionPack({
      candidates: [{
        candidate_id: "inc-0", root_id: "r-inc", source_version: "v1", content_digest: `sha256:${"c".repeat(64)}`,
        intervals: [{ workspace_id: "ws-typed", root_id: "r-inc", source_version: "v1", content_digest: `sha256:${"c".repeat(64)}`, start_byte: 0, end_byte: 16 }],
        unlocked_component_ids: [], obligation_ids: ["obs:o1"], access_position: 0
      }],
      incumbent_candidate_ids: ["inc-0"],
      max_slots: 1,
      max_source_bytes: 1024,
      task_context: { contract: contractFor({ kind: "open_qa" }), observations: [observation("o1", "x", { actor: "a" })] },
      meter: new SourceSemanticResourceLedger({ work_units: 2, memory_bytes: 65_536 })
    });
    expect(tinySel.status).toBe("incumbent_retained_on_exhaustion");
    expect(tinySel.selected_candidate_ids).toEqual(["inc-0"]);
    expect(tinySel.total_interval_union_bytes).toBe(16);
    expect(tinySel.score_verified).toBe(false);
    expect(tinySel.certified_min_distinct).toBe(0);
    expect(tinySel.certified_max_distinct).toBeNull();
    expect(tinySel.anytime_bounds?.encoder_fit_verified).toBe(false);

    const wireStub = encodeRecallPageResponse({
      delivery_id: "delivery_boundary_10k",
      index: {
        schema_version: 1, query_id: "qry:v1:test", snapshot_id: "snap:v1:test",
        result_version: "ordinary-native-field.v1", entries: [], completeness: {
          schema_version: 1, logical_index: "complete", observed_coverage: "complete",
          interpretation_coverage: "complete", transport: "complete", payload: "complete", representation: "complete"
        }, continuation: null, representation: { schema_version: 1, policy: "construct_index_then_page_then_payload", page_budget: 1, identity_tie_break: "serialization" }
      },
      results: [], active_constraints: [], active_constraints_count: 0, active_constraints_completeness: "complete", degradation_reason: null
    });
    const baseReceipt = verifyDecodedDeliveryEvidence({
      wire: wireStub, workspace_id: "ws-typed", request_digest: "req-10k", snapshot_id: "snap:v1:test",
      program_kind: "native_query", selector_mode: "select", candidate_count: 0, selected_roots: [],
      task_evidence: { mode: "select", contract: contractFor({ kind: "open_qa" }), observations: [] },
      stage_timings_ms: { compile_ms: 0, acquire_ms: 0, observe_ms: 0, select_ms: 0, encode_ms: 0, verify_ms: 0, total_ms: 0 },
      resource_vector: {
        max_encoded_bytes: 10_000, max_total_tokens: 10_000, max_total_tokens_unit: "utf8_bytes",
        page_budget: 1, work_units_spent: 1, memory_bytes_spent: 1, native_bytes_read: 0, provider_calls: 0, garden_enqueue: 0, open_actions_taken: 0
      }
    });
    const currentLen = Buffer.byteLength(JSON.stringify({ ...wireStub, padding: "", task_delivery_receipt: baseReceipt }), "utf8");
    const padLen = Math.max(0, 9_999 - currentLen);
    const paddedPayload = { ...wireStub, padding: "x".repeat(padLen) };
    const converged = reconcileAttachedReceiptWireBudget(paddedPayload, baseReceipt, 10_000);
    const finalBytes = Buffer.byteLength(JSON.stringify({ ...paddedPayload, task_delivery_receipt: converged }), "utf8");
    expect(converged.resource_vector.wire_bytes).toBe(finalBytes);
    expect(converged.within_wire_budget).toBe(finalBytes <= 10_000);

    const { repriceFramedReceipt } = await import("../../../recall/observation/delivery-receipt-framing.js");
    const wideProof = reconcileAttachedReceiptWireBudget(wireStub, {
      ...baseReceipt, recoverable_observation_ids: Array.from({ length: 480 }, (_, i) => `obs-${i}`)
    }, 10_000);
    const checkpointMeter = new SourceSemanticResourceLedger({ work_units: 100, memory_bytes: 512 });
    const stopped = repriceFramedReceipt(wideProof, 1234, checkpointMeter, 2);
    const { receipt_digest, ...body } = stopped;
    expect(stopped.recoverable_observation_ids).toBe(wideProof.recoverable_observation_ids);
    expect(stopped.execution_stop_reason).toBe("budget_exhausted");
    expect(stopped.resource_vector.open_actions_taken).toBe(2);
    expect(stopped.resource_vector.work_units_spent).toBe(1234 + checkpointMeter.spentWork);
    expect(stopped.resource_vector.wire_bytes).toBe(Buffer.byteLength(JSON.stringify({ ...wireStub, task_delivery_receipt: stopped })));
    expect(receipt_digest).toBe(fieldContractSha256(canonicalJson(body)));
  });

  it("accounts for reducer-derived identity_sort distinctions in cancelled bounds and branch-and-bound pruning", () => {
    const exp1 = makeExp("r1", "Alpha Beta 2032-01-01             ");
    const cat1 = catWith(exp1, ["Alpha", "Beta"]);
    const admitOn = (exp: ReturnType<typeof makeExp>, cat: ReturnType<typeof catWith>, id: string, token: string, entity: string) => {
      const res = admitGroundedObservation(cat, {
        observation_id: id, task_revision: "rev-plan",
        root_id: exp.root_id, source_version: exp.source_version, content_digest: exp.content_digest,
        mention_span_id: requireHostSpan(cat, token).span_id,
        bindings: { actor: "u1", entity },
        category_match: "true", subject_match: "true", realization_state: "realized_current",
        temporal_reading: { kind: "undated" }
      });
      if (res.status !== "admitted") throw new Error(res.reason);
      return res.observation;
    };
    const obsA1 = admitOn(exp1, cat1, "e-a1", "Alpha", "ent-alpha");
    const obsB1 = admitOn(exp1, cat1, "e-b1", "Beta", "ent-beta");
    const obsA2 = observation("r2", "Alpha", { actor: "u1", entity: "ent-alpha" });
    const obsB3 = observation("r3", "Beta", { actor: "u1", entity: "ent-beta" });
    const obsC4 = observation("r4", "Gamma", { actor: "u1", entity: "ent-gamma" });
    const candFor = (id: string, obs: GroundedObservation, pos: number, endByte: number) => ({
      candidate_id: id, root_id: obs.root_id, source_version: obs.source_version, content_digest: obs.content_digest,
      intervals: [{
        workspace_id: obs.workspace_id, root_id: obs.root_id, source_version: obs.source_version,
        content_digest: obs.content_digest, start_byte: 0, end_byte: endByte
      }],
      unlocked_component_ids: [], obligation_ids: [`obs:${id}`], access_position: pos
    });
    const entitySortContract: TaskContract = {
      ...contractFor({ kind: "exact_count" }),
      identity_sort: { kind: "entity" }
    };
    // r1 alone yields 2 entities (32 bytes), while r2+r3+r4 yields all 3 entities (3*16 = 48 bytes <= 48; r1+r4 = 48 only yields 3 if r1+r4 fits, so give r1 36B so r1+r4 = 52 > 48!).
    const candidates = [
      candFor("c-two", obsA1, 0, 36),
      candFor("c-a", obsA2, 1, 16),
      candFor("c-b", obsB3, 2, 16),
      candFor("c-c", obsC4, 3, 16)
    ];
    const cancelledSel = selectJointIntervalUnionPack({
      candidates,
      max_slots: 3,
      max_source_bytes: 48,
      task_context: { contract: entitySortContract, observations: [obsA1, obsB1, obsA2, obsB3, obsC4] },
      meter: new SourceSemanticResourceLedger({ work_units: 10_000, memory_bytes: 65_536 }),
      cancelled: () => true
    });
    expect(cancelledSel.anytime_bounds?.stop_reason).toBe("cancelled");
    expect(cancelledSel.anytime_bounds?.upper_bound_U).toBe(3);

    const optimalSel = selectJointIntervalUnionPack({
      candidates,
      max_slots: 3,
      max_source_bytes: 48,
      task_context: { contract: entitySortContract, observations: [obsA1, obsB1, obsA2, obsB3, obsC4] },
      meter: new SourceSemanticResourceLedger({ work_units: 10_000, memory_bytes: 65_536 })
    });
    expect(optimalSel.anytime_bounds?.stop_reason).toBe("optimal_exhausted");
    expect(optimalSel.certified_min_distinct).toBe(3);
    expect(optimalSel.anytime_bounds?.lower_bound_L).toBe(3);
    expect(optimalSel.anytime_bounds?.upper_bound_U).toBe(3);
    expect(optimalSel.selected_roots).toEqual(["r2", "r3", "r4"]);
  });

  it("never emits fabricated structural_exact diffEdges for collective_or_deictic mentions under entity or event_instance sorts", () => {
    const concrete = observation("c1", "ConcreteItem", { entity: "ent-1", event_instance: "ev-1" });
    const collectiveA = {
      ...observation("d1", "ThoseItems", { entity: "ent-2", event_instance: "ev-2" }),
      referent_resolution: "collective_or_deictic" as const
    };
    const collectiveB = {
      ...observation("d2", "BothTrips", { entity: "ent-3", event_instance: "ev-3" }),
      referent_resolution: "collective_or_deictic" as const
    };
    for (const sort of [{ kind: "entity" as const }, { kind: "event_instance" as const }]) {
      const reduced = reduceTaskEvidence({
        contract: { ...contractFor({ kind: "exact_count" }), identity_sort: sort },
        observations: [concrete, collectiveA, collectiveB]
      });
      expect(reduced.evidence_synthesis.identity_quotient).toEqual({
        sort: sort.kind,
        observed_count_range: [1, 3],
        witnessed: [{ key: sort.kind === "entity" ? "ent-1" : "ev-1", observation_ids: ["c1"] }]
      });
      expect(reduced.observed_count_bounds.min).toBe(1);
      expect(reduced.observed_count_bounds.max).toBe(3);
    }
  });

  it("distinguishes multi-weekday occurrences of the same activity under activity_slot and skips unmeasured deictic state overwrites", () => {
    const recurrenceObs = [
      observation("z-tue", "Tuesday Zumba", { activity: "zumba-class", recurrence_slot: "weekly", weekday: "2" }),
      observation("z-thu", "Thursday Zumba", { activity: "zumba-class", recurrence_slot: "weekly", weekday: "4" }),
      observation("y-wed", "Wednesday Yoga", { activity: "yoga", weekday: "3" }),
      observation("w-sat", "Saturday Weightlifting", { activity: "weightlifting", recurrence_slot: "weekly", weekday: "6" })
    ];
    const recurrence = reduceTaskEvidence({
      contract: { ...contractFor({ kind: "exact_count" }), identity_sort: { kind: "recurrence_slot", projection: "activity_slot" } },
      observations: recurrenceObs
    });
    expect(recurrence.evidence_synthesis.identity_quotient?.observed_count_range).toEqual([4, 4]);

    const deicticState = {
      ...observation("s-deictic", "my home country", { entity: "home-country", state_key: "location" }, ["2032-01-05", "2032-01-05"]),
      state_value: "home-country",
      referent_resolution: "collective_or_deictic" as const
    };
    const concreteState = {
      ...observation("s-concrete", "moved to Japan", { entity: "alice", state_key: "location" }, ["2032-01-02", "2032-01-02"]),
      state_value: "Japan"
    };
    const stateReduction = reduceTaskEvidence({
      contract: contractFor({ kind: "latest" }),
      observations: [concreteState, deicticState]
    });
    expect(stateReduction.evidence_synthesis.intensive_state_resolutions).toHaveLength(1);
    expect(stateReduction.evidence_synthesis.intensive_state_resolutions[0]?.value).toBe("Japan");
  });
});
