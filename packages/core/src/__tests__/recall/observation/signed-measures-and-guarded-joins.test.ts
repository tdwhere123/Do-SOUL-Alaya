import { describe, expect, it } from "vitest";
import {
  RelationalJoinSummarySchema, SourceSemanticResourceExhausted, SourceSemanticResourceLedger,
  type GroundedDifferenceEdge, type GroundedEqualityEdge, type GroundedObservation,
  type GroundedObservationInput, type PremiseGuardExpr, type SoulRecallPassageResponse, type TaskContract
} from "@do-soul/alaya-protocol";
import {
  admitGroundedObservation, reduceTaskEvidence, requireHostSpan,
  selectJointIntervalUnionPack, verifyDecodedDeliveryEvidence
} from "../../../index.js";
import { catWith, contractFor, makeExp } from "./task-selector-fixtures.js";

const openContract = contractFor({ kind: "open_qa" });
const startDay = "2032-01-01", endDay = "2032-01-05";
const guard = (var_id: string): PremiseGuardExpr => ({ op: "var", var_id });
const not = (arg: PremiseGuardExpr): PremiseGuardExpr => ({ op: "not", arg });

type SourceRow = ReturnType<typeof sourceRow>;
function sourceRow(id: string, quote: string, fields: Partial<GroundedObservationInput>, date?: string) {
  const exposure = makeExp(id, date === undefined ? quote : `${quote} ${date}`);
  const catalog = catWith(exposure, date === undefined ? [quote] : [quote, date]);
  const result = admitGroundedObservation(catalog, {
    observation_id: id, task_revision: "rev-plan",
    root_id: id, source_version: exposure.source_version, content_digest: exposure.content_digest,
    mention_span_id: requireHostSpan(catalog, quote).span_id,
    category_match: "true", subject_match: "true", realization_state: "realized_current",
    temporal_reading: date === undefined ? { kind: "undated" } : {
      kind: "interval", start_iso: `${date}T00:00:00Z`, end_iso: `${date}T23:59:59Z`,
      time_span_id: requireHostSpan(catalog, date).span_id
    },
    ...fields
  });
  if (result.status !== "admitted") throw new Error(result.reason);
  return { exposure, observation: result.observation };
}

function transaction(id: string, value: number, fields: Partial<GroundedObservationInput> = {}, unit = "USD") {
  return sourceRow(id, `Transaction ${id}: ${value} ${unit}`, {
    measure: { kind: "extensive", value, unit }, ...fields
  }, startDay);
}

function relation(left: SourceRow, right: SourceRow) {
  return {
    edge_id: `${left.observation.observation_id}-${right.observation.observation_id}`,
    left_observation_id: left.observation.observation_id, right_observation_id: right.observation.observation_id,
    supporting_spans: [left.observation.mention_span, right.observation.mention_span]
  };
}

function reduce(rows: readonly SourceRow[], input: Partial<Parameters<typeof reduceTaskEvidence>[0]> = {}) {
  return reduceTaskEvidence({
    contract: openContract, observations: rows.map(({ observation }) => observation),
    exposures: rows.map(({ exposure }) => exposure), ...input
  }).evidence_synthesis;
}

function expectTotals(summary: ReturnType<typeof reduce>, feasible: readonly number[]) {
  const min = Math.min(...feasible), max = Math.max(...feasible);
  expect(summary.extensive_sums).toMatchObject([{ lower_bound: min, upper_bound: max, total: min === max ? min : null }]);
  if (min !== max) expect(summary.numeric_component_sum).toBeNull();
}

describe("extensive measures over confirmed delivered operands", () => {
  const a = transaction("a", -5), b = transaction("b", -5), income = transaction("income", 12);
  const possiblySame: GroundedEqualityEdge = { ...relation(a, b), epistemic_status: "conditional_hypothesis" };
  const confirmedSame: GroundedEqualityEdge = { ...possiblySame, epistemic_status: "structural_exact" };
  const distinct: GroundedDifferenceEdge = { ...relation(a, b), epistemic_status: "structural_exact" };

  it("bounds two physical debits over separate and coalesced worlds without reversing signs", () => {
    expectTotals(reduce([a, b], { equality_edges: [possiblySame] }), [-5 - 5, -5]);
    expectTotals(reduce([a, b], { equality_edges: [possiblySame], difference_edges: [distinct] }), [-5 - 5]);
    expectTotals(reduce([a, b], { equality_edges: [confirmedSame] }), [-5]);
    expectTotals(reduce([a, b, income], { equality_edges: [possiblySame] }), [-5 - 5 + 12, -5 + 12]);
    const receipt = receiptFor([a, b, income], { contract: openContract, equality_edges: [possiblySame] });
    expectTotals(receipt.evidence_synthesis, [-5 - 5 + 12, -5 + 12]);
  });

  it("checks feasible subgraphs when transitive coalescence would breach a difference", () => {
    const c = transaction("c", -5);
    const secondLink: GroundedEqualityEdge = { ...relation(b, c), epistemic_status: "conditional_hypothesis" };
    const outerDiff: GroundedDifferenceEdge = { ...relation(a, c), epistemic_status: "structural_exact" };
    // The source graph permits {}, {a=b}, and {b=c}. Selecting both links
    // contradicts a!=c. A pairwise-possible path is insufficient to absorb all three.
    const feasible = [-5 - 5 - 5 + 12, -5 - 5 + 12, -5 - 5 + 12];
    expectTotals(reduce([a, b, c, income], {
      equality_edges: [possiblySame, secondLink], difference_edges: [outerDiff]
    }), feasible);
  });

  it("keeps correlated equality choices in the same guard world", () => {
    const c = transaction("c", 7), d = transaction("d", 7);
    const g = guard("g");
    const equality_edges: GroundedEqualityEdge[] = [
      { ...relation(a, b), epistemic_status: "structural_exact", guard: g },
      { ...relation(c, d), epistemic_status: "structural_exact", guard: g }
    ];
    const feasible = [-5 - 5 + 7 + 7, -5 + 7];
    expectTotals(reduce([a, b, c, d], { equality_edges }), feasible);
    // Unrelated variables switch Core to its conservative guard model. It must
    // still exhibit the same feasible subgraphs before publishing these extrema.
    const guard_constraints = Array.from({ length: 7 }, (_, i) => {
      const variable = guard(`unrelated-${i}`);
      return { expr: { op: "or" as const, args: [variable, not(variable)] },
        provenance: { kind: "contract_prior" as const, basis_ref: `prior-${i}` } };
    });
    expectTotals(reduce([a, b, c, d], { equality_edges, guard_constraints }), feasible);
  });

  it("keeps explicit restatements and conflicting amount readings separate from physical additions", () => {
    const key = { bindings: { measure_id: "same-payment" } };
    const first = transaction("first", -5, key), repeated = transaction("repeated", -5, key);
    const conflicting = transaction("conflicting", 12, key);
    expect(reduce([first, repeated]).extensive_sums).toMatchObject([{
      lower_bound: -5, upper_bound: -5, total: -5, distinctness: "restatement_deduped"
    }]);
    expectTotals(reduce([first, conflicting]), [-5, 12]);
    const equality: GroundedEqualityEdge = { ...relation(a, income), epistemic_status: "structural_exact" };
    expectTotals(reduce([a, income], { equality_edges: [equality] }), [-5, 12]);
    expectTotals(reduce([a, income], {
      equality_edges: [{ ...equality, epistemic_status: "conditional_hypothesis" }]
    }), [-5, 12, -5 + 12]);
  });

  it("makes an overlapping same-sign unit count optional on the correct side of zero", () => {
    const unit = transaction("one-debit", -1, { measure: { kind: "extensive", unit: "USD", value: -1, basis: "singular_instance" } });
    expectTotals(reduce([a, unit]), [-5 + -1, -5]);
    expectTotals(reduce([a, unit], {
      difference_edges: [{ ...relation(a, unit), epistemic_status: "structural_exact" }]
    }), [-5 + -1]);
    expectTotals(reduce([income, unit]), [12 + -1]);
  });

  it("uses the active amount after a confirmed correction within an equality component", () => {
    const original = transaction("original", -5, { measure: { kind: "extensive", unit: "USD", value: -5, state_key: "payment" } });
    const corrected = transaction("corrected", -6, {
      measure: { kind: "extensive", unit: "USD", value: -6, state_key: "payment" },
      supersedes_observation_id: original.observation.observation_id
    });
    expectTotals(reduce([original, corrected], {
      equality_edges: [{ ...relation(original, corrected), epistemic_status: "structural_exact" }]
    }), [-6]);
  });

  it("keeps unknown qualification and ineligible amounts outside confirmed totals and partitions units", () => {
    const uncertain = transaction("uncertain", -40, { category_match: "unknown" });
    const excluded = transaction("excluded", -99, { category_match: "false" });
    const euro = transaction("euro", -8, {}, "EUR");
    const summary = reduce([a, uncertain, excluded, euro]);
    expect(summary.extensive_sums).toMatchObject([
      { unit: "USD", total: -5, lower_bound: -5, upper_bound: -5, certified_complete: false },
      { unit: "EUR", total: -8, lower_bound: -8, upper_bound: -8, certified_complete: false }
    ]);
    expect(summary.numeric_component_sum).toBeNull();
    expect(summary.candidate_components.map(({ observation_ids }) => observation_ids)).toEqual([["uncertain"]]);
    expect(reduce([a, euro], {
      equality_edges: [{ ...relation(a, euro), epistemic_status: "structural_exact" }]
    }).extensive_sums).toMatchObject([{ unit: "USD", total: -5 }, { unit: "EUR", total: -8 }]);
  });

  it("reports bounded search exhaustion instead of returning extrema from an incomplete subgraph search", () => {
    const rows = Array.from({ length: 9 }, (_, i) => transaction(`debit-${i}`, -5));
    const equality_edges: GroundedEqualityEdge[] = rows.slice(1).map((row, i) => ({
      ...relation(rows[i]!, row), epistemic_status: "conditional_hypothesis"
    }));
    const meter = new SourceSemanticResourceLedger({ work_units: 1_000, memory_bytes: 1_000_000 });
    expect(() => reduce(rows, { equality_edges, meter })).toThrow(SourceSemanticResourceExhausted);
    expect(meter.spentWork).toBeLessThanOrEqual(1_000);
    expectTotals(reduce(rows, { equality_edges, meter: new SourceSemanticResourceLedger({
      work_units: 200_000, memory_bytes: 8_000_000
    }) }), [9 * -5, -5]);
  });
});

const premiseContract: TaskContract = {
  ...openContract,
  premise_goals: [
    { goal_id: "start", endpoint_order: 0, join_vars: ["entity"] },
    { goal_id: "end", endpoint_order: 1, join_vars: ["entity"] },
    { goal_id: "third", join_vars: ["entity"], output_vars: ["site"] }
  ]
};

function premise(id: string, goal: string, day: string | undefined, condition?: PremiseGuardExpr, site?: string) {
  const category_match: GroundedObservation["category_match"] =
    condition === undefined ? "true" : { kind: "guarded", guard: condition };
  return sourceRow(id, `Premise ${id}`, {
    category_match, goal_ids: [goal], bindings: { entity: "ski-trip", ...(site === undefined ? {} : { site }) }
  }, day);
}

function receiptFor(rows: readonly SourceRow[], options: {
  select?: boolean; contract?: TaskContract; equality_edges?: readonly GroundedEqualityEdge[];
} = {}) {
  const exposures = rows.map(({ exposure }) => exposure);
  const observations = rows.map(({ observation }) => observation);
  const taskContext = { contract: options.contract ?? premiseContract, observations, exposures,
    ...(options.equality_edges === undefined ? {} : { equality_edges: options.equality_edges }) };
  const selection = options.select === true ? selectJointIntervalUnionPack({
    candidates: exposures.map(({ workspace_id, root_id, source_version, content_digest, start_byte, end_byte }, i) => ({
      candidate_id: root_id, root_id, source_version, content_digest, unlocked_component_ids: [], obligation_ids: [],
      access_position: i, intervals: [{ workspace_id, root_id, source_version, content_digest, start_byte, end_byte }]
    })),
    max_slots: rows.length, max_source_bytes: 4096, task_context: taskContext,
    meter: new SourceSemanticResourceLedger({ work_units: 50_000, memory_bytes: 1_000_000 })
  }) : undefined;
  const selected = selection === undefined ? exposures : exposures.filter(({ root_id }) => selection.selected_roots.includes(root_id));
  const wire: SoulRecallPassageResponse = {
    response_view: "passage", passage_version: 1, passage_kind: "page", delivery_id: "del-premises", total_count: selected.length,
    items: selected.map(({ root_id, source_version, content_digest, start_byte, end_byte, text }, index) => {
      const fragments = selection?.projected_windows?.[root_id]?.fragments ?? [{ start_byte, end_byte, text }];
      return {
        kind: "source_passage", label: `R0${index + 1}`, payload_available: true,
        source_target: { root_kind: "source_record", root_id, source_version, content_digest, evidence_object_id: null },
        fragments,
        coverage: { covered_intervals: fragments.map(({ start_byte, end_byte }) => ({ start_byte, end_byte })),
          retained_extent: "body", more_before: false, more_after: false, next_offset: null, original_fidelity: "original_body" }
      };
    })
  };
  const receipt = verifyDecodedDeliveryEvidence({
    wire, workspace_id: "ws-plan", request_digest: "req-premises", snapshot_id: "snap-premises",
    program_kind: "native_query", selector_mode: "select", candidate_count: exposures.length,
    selected_roots: selected.map(({ root_id }) => root_id),
    task_evidence: { mode: "select", ...taskContext },
    stage_timings_ms: { compile_ms: 0, acquire_ms: 0, observe_ms: 0, select_ms: 0, encode_ms: 0, verify_ms: 0, total_ms: 0 },
    resource_vector: { max_encoded_bytes: 32_768, max_total_tokens: 4000, max_total_tokens_unit: "utf8_bytes",
      page_budget: rows.length, work_units_spent: 0, memory_bytes_spent: 0, native_bytes_read: 0,
      provider_calls: 0, garden_enqueue: 0, open_actions_taken: 0 }
  });
  const { evidence_synthesis, operand_pins } = receipt;
  if (evidence_synthesis === undefined || operand_pins === undefined) {
    throw new Error("Expected verified synthesis and operand pins for the delivered premises");
  }
  return { ...receipt, evidence_synthesis, operand_pins };
}

describe("complete guarded endpoint joins", () => {
  const start = premise("s", "start", startDay), end = premise("e", "end", endDay);
  const g = guard("g"), h = guard("h");
  const conditionalStart = premise("sg", "start", startDay, g);
  const third = premise("th", "third", undefined, h, "paris");
  const condition = (observation_id: string, expr: PremiseGuardExpr) =>
    ({ kind: "category_match", observation_id, required_value: true, guard: expr });

  it("selects and delivers a four-day answer guarded by the third premise alone", () => {
    const receipt = receiptFor([start, end, third], { select: true });
    const join = receipt.evidence_synthesis.relational_join;
    expect(RelationalJoinSummarySchema.parse(join)).toEqual(join);
    expect(join).toMatchObject({ goal_pair_day_delta: null, goal_pair_day_range: null, conditional_endpoint_alternatives: [{
      bindings: { entity: "ski-trip", site: "paris" }, day_range: [4, 4],
      endpoints: [{ goal_id: "start", observation_id: "s" }, { goal_id: "end", observation_id: "e" }],
      premises: [{ goal_id: "third", observation_id: "th" }], guards: [condition("th", h)]
    }] });
    expect(receipt.operand_pins.map(({ observation_id }) => observation_id).sort()).toEqual(["e", "s", "th"]);
  });

  it("conjoins guards within each proof and retains mutually exclusive proofs separately", () => {
    const other = premise("tnh", "third", undefined, not(h), "lyon");
    const join = receiptFor([conditionalStart, end, third, other]).evidence_synthesis.relational_join;
    expect(join?.goal_pair_day_delta).toBeNull();
    expect(join?.conditional_endpoint_alternatives).toMatchObject([
      { bindings: { entity: "ski-trip", site: "paris" }, day_range: [4, 4],
        premises: [{ goal_id: "third", observation_id: "th" }], guards: [condition("sg", g), condition("th", h)] },
      { bindings: { entity: "ski-trip", site: "lyon" }, day_range: [4, 4],
        premises: [{ goal_id: "third", observation_id: "tnh" }], guards: [condition("sg", g), condition("tnh", not(h))] }
    ]);
  });

  it("refuses a contradictory or missing third witness and gives an unconditional delta when fully witnessed", () => {
    const incompatible = premise("tng", "third", undefined, not(g), "paris");
    const unbound = premise("unbound", "third", undefined, h);
    const confirmed = premise("confirmed", "third", undefined, undefined, "paris");
    for (const rows of [[conditionalStart, end, incompatible], [start, end, unbound], [start, end]]) {
      expect(receiptFor(rows).evidence_synthesis.relational_join).toMatchObject({
        goal_pair_day_delta: null, conditional_endpoint_alternatives: []
      });
    }
    expect(receiptFor([start, end, confirmed]).evidence_synthesis.relational_join).toMatchObject({
      goal_pair_day_delta: 4, goal_pair_day_range: [4, 4], conditional_endpoint_alternatives: []
    });
    expect(receiptFor([conditionalStart, end, confirmed]).evidence_synthesis.relational_join).toMatchObject({
      goal_pair_day_delta: null, conditional_endpoint_alternatives: [{
        day_range: [4, 4], premises: [{ goal_id: "third", observation_id: "confirmed" }], guards: [condition("sg", g)]
      }]
    });
  });

  it("excludes a guarded third premise that straddles the as-of cutoff", () => {
    const row = premise("late", "third", endDay, h, "paris");
    const late = { ...row, observation: { ...row.observation, effective_at_iso: "2032-01-07T00:00:00Z" } };
    const contract: TaskContract = { ...premiseContract, objective: { kind: "open_qa", as_of_iso: "2032-01-06T00:00:00Z" } };
    expect(reduce([start, end, late], { contract }).relational_join).toMatchObject({
      goal_pair_day_delta: null, conditional_endpoint_alternatives: []
    });
  });

  it("requires at least one eligible realization of the third premise", () => {
    const row = premise("historical", "third", undefined, undefined, "paris");
    const historical = { ...row, observation: {
      ...row.observation, realization_state: "realized_historical" as const, realization_guard: h
    } };
    const rows = [start, end, historical];
    const current: TaskContract = { ...premiseContract, allowed_realization_states: ["realized_current"] };
    expect(receiptFor(rows, { contract: current }).evidence_synthesis.relational_join).toMatchObject({
      goal_pair_day_delta: null, goal_pair_day_range: null, conditional_endpoint_alternatives: []
    });
    const withHistory: TaskContract = { ...current, allowed_realization_states: ["realized_current", "realized_historical"] };
    expect(receiptFor(rows, { contract: withHistory }).evidence_synthesis.relational_join).toMatchObject({
      goal_pair_day_delta: null, conditional_endpoint_alternatives: [{
        day_range: [4, 4], guards: [{ kind: "realization_guard", observation_id: "historical", required_value: true, guard: h }]
      }]
    });
  });
});
