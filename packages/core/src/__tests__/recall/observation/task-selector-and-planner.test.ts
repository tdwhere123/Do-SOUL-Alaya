import {
  SourceSemanticResourceLedger,
  type GroundedDifferenceEdge,
  type GroundedObservation,
  type HostSpanCatalog,
  type PackCandidatePassage,
  type PremiseGuardExpr,
  type SourceExposureDescriptor,
  type TaskContract
} from "@do-soul/alaya-protocol";
import { describe, expect, it } from "vitest";
import {
  admitGroundedDifferenceEdge,
  admitGroundedObservation,
  advanceTaskObservationSession,
  checkObservationReservation,
  createTaskObservationSession,
  issueHostSpanCatalog,
  planTaskObservations,
  reduceTaskEvidence,
  requireHostSpan,
  selectJointIntervalUnionPack,
  thresholdCountingStateCount
} from "../../../index.js";

function makeExp(root_id: string, text: string, deliveryId?: string, label?: string): SourceExposureDescriptor {
  return {
    workspace_id: "ws-plan",
    root_id,
    source_version: "v1",
    content_digest: `dig-${root_id}`,
    start_byte: 0,
    end_byte: Buffer.byteLength(text, "utf8"),
    text,
    ...(deliveryId !== undefined && label !== undefined ? { delivery_slot: { delivery_id: deliveryId, label } } : {})
  };
}

function catWith(exp: SourceExposureDescriptor, subs: readonly string[]): HostSpanCatalog {
  return issueHostSpanCatalog(exp, {
    requested_subspans: subs.map((s) => {
      const idx = exp.text.indexOf(s);
      const rel_start = Buffer.byteLength(exp.text.slice(0, idx), "utf8");
      return { rel_start, rel_end: rel_start + Buffer.byteLength(s, "utf8") };
    })
  });
}

function admitObs(
  cat: HostSpanCatalog,
  id: string,
  sub: string,
  subject_match: GroundedObservation["subject_match"] = "true",
  compatibility_keys: readonly string[] = []
): GroundedObservation {
  const res = admitGroundedObservation(cat, {
    observation_id: id,
    root_id: cat.exposure.root_id,
    source_version: cat.exposure.source_version,
    content_digest: cat.exposure.content_digest,
    mention_span_id: requireHostSpan(cat, sub).span_id,
    canonical_key: sub,
    compatibility_keys,
    subject_match,
    category_match: "true",
    realization_state: "realized_current",
    temporal_reading: { kind: "undated" }
  });
  if (res.status !== "admitted") throw new Error(res.reason);
  return res.observation;
}

function contractFor(objective: TaskContract["objective"], scopeKind: "open_corpus" | "frozen_authorized_subset" = "open_corpus"): TaskContract {
  return {
    contract_version: 1,
    task_revision: "rev-plan",
    query_digest: "qd-plan",
    query_tokens: ["pets", "animals"],
    objective,
    subject_requirement: "attributed_match",
    temporal_requirement: { kind: "any" },
    allowed_realization_states: ["realized_current"],
    declared_scope: { domain_id: "dom-plan", scope_kind: scopeKind }
  };
}

function explicitBrzozowskiCount(n: number, k: number, h: number): number {
  const allSubsets = Array.from({ length: 1 << n }, (_, m) => m);
  const popcount = (m: number): number => m.toString(2).split("1").length - 1;
  const traceMemo = new Map<string, string>();

  const trace = (mask: number, remH: number): string => {
    const out = popcount(mask) >= k ? "1" : "0";
    if (remH === 0) return out;
    const key = `${mask}:${remH}`;
    const cached = traceMemo.get(key);
    if (cached !== undefined) return cached;
    const parts = [out];
    for (let elem = 0; elem < n; elem += 1) {
      parts.push(trace(mask | (1 << elem), remH - 1));
    }
    const res = parts.join("|");
    traceMemo.set(key, res);
    return res;
  };

  return new Set(allSubsets.map((mask) => trace(mask, h))).size;
}

describe("TaskContract-aware Pack Selector & Brzozowski Observation Planner", () => {
  it("prefers [3, 3] over [3, 5] on exact_count, treats both as equal task value on at_least_k(3) (tie-breaking on bytes), and strips unrecovered edge endpoints", () => {
    const expA = makeExp("ra", "dog Luna, dog Oliver, dog Bailey");
    const expB = makeExp("rb", "pet X and pet Y with unknown owners, extra padding bytes here");
    const catA = catWith(expA, ["dog Luna", "dog Oliver", "dog Bailey"]);
    const catB = catWith(expB, ["pet X", "pet Y"]);

    const l = admitObs(catA, "oL", "dog Luna");
    const o = admitObs(catA, "oO", "dog Oliver");
    const b = admitObs(catA, "oB", "dog Bailey");
    const x = admitObs(catB, "oX", "pet X", "unknown");
    const y = admitObs(catB, "oY", "pet Y", "unknown");
    const diffs: GroundedDifferenceEdge[] = [
      admitGroundedDifferenceEdge({ edge_id: "d1", left_observation_id: "oL", right_observation_id: "oO", epistemic_status: "structural_exact" }, [l, o], [catA]),
      admitGroundedDifferenceEdge({ edge_id: "d2", left_observation_id: "oL", right_observation_id: "oB", epistemic_status: "structural_exact" }, [l, b], [catA]),
      admitGroundedDifferenceEdge({ edge_id: "d3", left_observation_id: "oO", right_observation_id: "oB", epistemic_status: "structural_exact" }, [o, b], [catA])
    ];

    const candA: PackCandidatePassage = {
      candidate_id: "cand-A",
      root_id: "ra",
      source_version: "v1",
      content_digest: "dig-ra",
      intervals: [{ root_id: "ra", source_version: "v1", content_digest: "dig-ra", start_byte: 0, end_byte: expA.end_byte }],
      unlocked_component_ids: [],
      obligation_ids: ["ob1"],
      access_position: 1
    };
    const candB: PackCandidatePassage = {
      candidate_id: "cand-B",
      root_id: "rb",
      source_version: "v1",
      content_digest: "dig-rb",
      intervals: [{ root_id: "rb", source_version: "v1", content_digest: "dig-rb", start_byte: 0, end_byte: expB.end_byte }],
      unlocked_component_ids: [],
      obligation_ids: ["ob1"],
      access_position: 0
    };
    const candBCheap: PackCandidatePassage = {
      ...candB,
      candidate_id: "cand-B-only-one",
      root_id: "rb2",
      source_version: "v1",
      content_digest: "dig-rb2",
      intervals: [{ root_id: "rb2", source_version: "v1", content_digest: "dig-rb2", start_byte: 0, end_byte: 10 }],
      obligation_ids: []
    };

    const meter = () => new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 });
    const exactWin = selectJointIntervalUnionPack({
      candidates: [candA, candB],
      max_slots: 1,
      max_source_bytes: 500,
      task_context: {
        contract: contractFor({ kind: "exact_count" }),
        observations: [l, o, b, x, y],
        difference_edges: diffs
      },
      meter: meter()
    });
    expect(exactWin.selected_candidate_ids).toEqual(["cand-A"]);
    expect(exactWin.certified_min_distinct).toBe(3);
    expect(exactWin.certified_max_distinct).toBe(3);

    // When max_slots: 2, exact_count picks ONLY [cand-A] ([3,3], width 0) instead of [cand-A, cand-B] ([3,5], width 2)!
    const exactTwoSlots = selectJointIntervalUnionPack({
      candidates: [candB, candA],
      max_slots: 2,
      max_source_bytes: 500,
      task_context: {
        contract: contractFor({ kind: "exact_count" }),
        observations: [l, o, b, x, y],
        difference_edges: diffs
      },
      meter: meter()
    });
    expect(exactTwoSlots.selected_candidate_ids).toEqual(["cand-A"]);
    expect(exactTwoSlots.certified_min_distinct).toBe(3);
    expect(exactTwoSlots.certified_max_distinct).toBe(3);

    // On at_least_k(3), cand-A alone (32 B) beats [cand-A, cand-B] (larger bytes, 0 extra value past k=3)!
    const atLeast3 = selectJointIntervalUnionPack({
      candidates: [candB, candA, candBCheap],
      max_slots: 2,
      max_source_bytes: 500,
      task_context: {
        contract: contractFor({ kind: "at_least_k", threshold_k: 3 }),
        observations: [l, o, b, x, y],
        difference_edges: diffs
      },
      meter: meter()
    });
    expect(atLeast3.selected_candidate_ids).toEqual(["cand-A"]);

    // Physical interval stripping: delivering only [0, len("dog Luna")] removes oO, oB and all Delta edges!
    const partial = reduceTaskEvidence({
      contract: contractFor({ kind: "exact_count" }),
      observations: [l, o, b],
      difference_edges: diffs,
      delivered_intervals: [{ root_id: "ra", source_version: "v1", content_digest: "dig-ra", start_byte: 0, end_byte: Buffer.byteLength("dog Luna", "utf8") }]
    });
    expect(partial.observed_count_bounds).toEqual({ min: 1, max: 1, bound_status: "exact_chromatic", feasible_counts: [1] });
  });

  it("keeps semantic_status & certificates orthogonal to budget, unaddressable clues, and settled tentative conflicts", () => {
    const exp = makeExp("r-orth", "Mike BBQ undated", "del-r02", "R02");
    const cat = catWith(exp, ["Mike BBQ"]);
    const obs = admitObs(cat, "mike", "Mike BBQ", "true", ["Mike", "BBQ"]);
    const contract = contractFor({ kind: "exact_count" }, "frozen_authorized_subset");
    const temporalContract: TaskContract = {
      ...contract,
      temporal_requirement: {
        kind: "within_window",
        start_iso: "2023-05-01T00:00:00Z",
        end_iso: "2023-05-31T23:59:59Z",
        interpretation_clock: "2023-05-31T23:59:59Z"
      }
    };
    const reduction = reduceTaskEvidence({ contract: temporalContract, observations: [obs] });

    const dirClues = [{ label: "R22", line: "Mike BBQ two weeks ago", delivery_id: "del-r22" }];
    const zeroBudget = planTaskObservations({
      contract: temporalContract,
      reduction,
      observations: [obs],
      exposures: [exp],
      directory_entries: dirClues,
      session: createTaskObservationSession({ total_budget: 0, max_steps: 3 })
    });
    const posBudget = planTaskObservations({
      contract: temporalContract,
      reduction,
      observations: [obs],
      exposures: [exp],
      directory_entries: dirClues,
      session: createTaskObservationSession({ total_budget: 10, max_steps: 3 })
    });
    expect(zeroBudget.semantic_status).toBe("partial_with_bounds");
    expect(posBudget.semantic_status).toBe("partial_with_bounds");
    expect(zeroBudget.execution_status).toBe("budget_exhausted");
    expect(posBudget.execution_status).toBe("action_available");
    expect(posBudget.gaps.every((g) => g.evidence_weight === 0)).toBe(true);

    // Deleting delivery_id makes directory clue an unaddressable_clue: never emitted in gaps and never certifies!
    const unaddressable = planTaskObservations({
      contract: temporalContract,
      reduction,
      observations: [obs],
      exposures: [exp],
      directory_entries: [{ label: "R22-no-del", line: "pets animals Mike BBQ" }],
      session: createTaskObservationSession({ total_budget: 10, max_steps: 3 })
    });
    expect(unaddressable.unaddressable_clues.some((c) => c.kind === "unaddressable_clue" && c.label === "R22-no-del")).toBe(true);
    expect(unaddressable.gaps.some((g) => g.legal_action.kind === "open_directory_entry")).toBe(false);
    expect(unaddressable.semantic_status).toBe("partial_with_bounds");

    // Tentative merge conflict settled over all local actions stays partial_with_bounds + action_exhausted (never model_conflict!)
    const exp2 = makeExp("r-tent", "pet A and pet A_alias");
    const cat2 = catWith(exp2, ["pet A", "pet A_alias"]);
    const a1 = admitObs(cat2, "a1", "pet A");
    const a2 = admitObs(cat2, "a2", "pet A_alias");
    const tentEq = {
      edge_id: "eq-tent",
      left_observation_id: "a1",
      right_observation_id: "a2",
      supporting_spans: [a1.mention_span, a2.mention_span],
      epistemic_status: "conditional_hypothesis" as const
    };
    const tentDiff = admitGroundedDifferenceEdge({
      edge_id: "diff-tent",
      left_observation_id: "a1",
      right_observation_id: "a2",
      epistemic_status: "conditional_hypothesis"
    }, [a1, a2], [cat2]);
    const tentRed = reduceTaskEvidence({
      contract: contractFor({ kind: "exact_count" }, "frozen_authorized_subset"),
      observations: [a1, a2],
      equality_edges: [tentEq],
      difference_edges: [tentDiff],
      scope_certificate: {
        status: "exhausted_under_contract",
        domain_id: "dom-plan",
        manifest_digest: "man-t",
        snapshot_pins: [{ root_id: "r-tent", source_version: "v1", content_digest: "dig-r-tent" }],
        observed_coverage_digest: "cov-t",
        closure_basis: "complete_authorized_inventory",
        conditional_on_extraction: true
      }
    });
    expect(tentRed.semantic_status).toBe("partial_with_bounds");
    const firstPlan = planTaskObservations({ contract: contractFor({ kind: "exact_count" }), reduction: tentRed, observations: [a1, a2], exposures: [exp2] });
    let sess = createTaskObservationSession({ total_budget: 10, max_steps: 10 });
    for (const gap of firstPlan.gaps) {
      sess = advanceTaskObservationSession(sess, { action_key: gap.action_key, cost: 1, outcome: "ok" });
    }
    const settledPlan = planTaskObservations({ contract: contractFor({ kind: "exact_count" }), reduction: tentRed, observations: [a1, a2], exposures: [exp2], session: sess });
    expect(settledPlan.semantic_status).toBe("partial_with_bounds");
    expect(settledPlan.execution_status).toBe("action_exhausted");
  });

  it("CE14: retains step-1 actions for 2-bit XOR alpha_1 ^ alpha_2 despite zero immediate single-step gain", () => {
    const exp = makeExp("r-xor", "clause one, clause two");
    const cat = catWith(exp, ["clause one", "clause two"]);
    const a1: PremiseGuardExpr = { op: "var", var_id: "alpha_1" };
    const a2: PremiseGuardExpr = { op: "var", var_id: "alpha_2" };
    // XOR encoding: m1 holds iff alpha_1 != alpha_2? Even simpler: m1 guarded by alpha_1, m2 guarded by alpha_2,
    // prior alpha_1 != alpha_2 vs single bit queries: reading alpha_1 leaves both {0, 1} counts possible if paired!
    const m1 = admitObs(cat, "m1", "clause one", { kind: "guarded", guard: { op: "and", args: [a1, { op: "not", arg: a2 }] } }, ["alpha_1"]);
    const m2 = admitObs(cat, "m2", "clause two", { kind: "guarded", guard: { op: "and", args: [{ op: "not", arg: a1 }, a2] } }, ["alpha_2"]);
    const red = reduceTaskEvidence({
      contract: contractFor({ kind: "exact_count" }, "frozen_authorized_subset"),
      observations: [m1, m2],
      scope_certificate: {
        status: "exhausted_under_contract",
        domain_id: "dom-plan",
        manifest_digest: "man-xor",
        snapshot_pins: [{ root_id: "r-xor", source_version: "v1", content_digest: "dig-r-xor" }],
        observed_coverage_digest: "cov-xor",
        closure_basis: "complete_authorized_inventory",
        conditional_on_extraction: true
      }
    });
    expect(red.observed_count_bounds).toEqual({ min: 0, max: 1, bound_status: "exact_chromatic", feasible_counts: [0, 1] });
    const plan = planTaskObservations({
      contract: contractFor({ kind: "exact_count" }),
      reduction: red,
      observations: [m1, m2],
      exposures: [exp]
    });
    expect(plan.gaps.length).toBe(2);
    expect(plan.execution_status).toBe("action_available");
  });

  it("Theorem 2 Eq. (4.1), CE16 static quotient failure & Theorem 6(3): matches explicit Brzozowski equivalence classes and enforces reservation bounds", () => {
    for (const k of [2, 3]) {
      for (let h = 0; h <= 4; h += 1) {
        const formula = Number(thresholdCountingStateCount(4, k, h));
        const brute = explicitBrzozowskiCount(4, k, h);
        expect(formula).toBe(brute);
      }
    }
    // CE16: on bounded language L = {eps, s, s^2}, q0 ==_L p0 yet after 1 step q1 !=_{s^{-1}L} p0,
    // demonstrating why residual horizon (remaining_steps) must index the session state!
    const deltaQ: Record<string, string> = { q0: "q1", q1: "q2", q2: "q3", q3: "q3", p0: "p0" };
    const outQ = (s: string): number => (s === "q3" ? 1 : 0);
    const trace = (start: string, len: number): number[] => {
      const res: number[] = [outQ(start)];
      let cur = start;
      for (let i = 0; i < len; i += 1) {
        cur = deltaQ[cur]!;
        res.push(outQ(cur));
      }
      return res;
    };
    expect(trace("q0", 2)).toEqual(trace("p0", 2));
    expect(trace(deltaQ.q0!, 2)).not.toEqual(trace(deltaQ.p0!, 2));

    const sessH2 = createTaskObservationSession({ total_budget: 10, max_steps: 2, finalization_reserve: 2, min_envelope: 1 });
    expect(checkObservationReservation(sessH2, 8)).toEqual({ allowed: true });
    expect(checkObservationReservation(sessH2, 9)).toEqual({ allowed: false, reason: "reservation_exceeds_total_budget" });
    const afterOne = advanceTaskObservationSession(sessH2, { action_key: "step1", cost: 7, outcome: "ok" });
    expect(afterOne.remaining_steps).toBe(1);
    expect(afterOne.remaining_budget).toBe(3);
    expect(checkObservationReservation(afterOne, 2)).toEqual({ allowed: false, reason: "reservation_exceeds_total_budget" });
    expect(checkObservationReservation(createTaskObservationSession({ total_budget: 10, max_steps: 2, finalization_reserve: 0, min_envelope: 3 }), 8)).toEqual({
      allowed: false,
      reason: "below_min_envelope"
    });
  });
});
