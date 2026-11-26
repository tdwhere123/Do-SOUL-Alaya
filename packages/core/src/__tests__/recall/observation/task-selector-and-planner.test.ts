import {
  SourceSemanticResourceLedger, type PackCandidatePassage, type PremiseGuardExpr, type SourceExposureDescriptor, type TaskContract
} from "@do-soul/alaya-protocol";
import { describe, expect, it } from "vitest";
import {
  admitGroundedDifferenceEdge, admitGroundedEqualityEdge, admitGroundedObservation, advanceTaskObservationSession,
  checkObservationReservation, computeActionKey, createTaskObservationSession, planTaskObservations, reduceTaskEvidence,
  requireHostSpan, selectJointIntervalUnionPack, thresholdCountingStateCount
} from "../../../index.js";
import { admitObs, catWith, closedCert, contractFor, makeExp } from "./task-selector-fixtures.js";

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
    for (let elem = 0; elem < n; elem += 1) parts.push(trace(mask | (1 << elem), remH - 1));
    const res = parts.join("|");
    traceMemo.set(key, res);
    return res;
  };
  return new Set(allSubsets.map((mask) => trace(mask, h))).size;
}

describe("TaskContract-aware Pack Selector & Brzozowski Observation Planner", () => {
  it("enforces atomic [workspace_id, delivery_id, label] identity, complete reachable reads, and finite idempotent accounting", () => {
    const exp1 = makeExp("r-a", "Mike BBQ unknown entity X", "del-1", "R02", "ws-1");
    const exp2 = makeExp("r-b", "Mike BBQ other entity Y", "del-2", "R02", "ws-1");
    const cat1 = catWith(exp1, ["Mike BBQ", "entity X"]);
    const cat2 = catWith(exp2, ["Mike BBQ", "entity Y"]);
    const ox = admitObs(cat1, "ox", "entity X", "unknown");
    const oy = admitObs(cat2, "oy", "entity Y");
    const contract = contractFor({ kind: "exact_count" }, "frozen_authorized_subset");
    const dir = [
      { label: "R02", delivery_id: "del-1", line: "pets animals follow-up" },
      { label: "R02", delivery_id: "del-3", line: "pets animals duplicate label diff slot" }
    ];
    const expPartial = { ...exp1, start_byte: 4, end_byte: exp1.end_byte };
    const red = reduceTaskEvidence({
      contract,
      observations: [ox, oy],
      exposures: [expPartial, exp2],
      directory_entries: dir,
      unread_span_count: 1,
      scope_certificate: closedCert("dom-plan", "rev-plan", [exp1, exp2], [ox, oy])
    });
    const plan = planTaskObservations({
      contract,
      reduction: red,
      observations: [ox, oy],
      exposures: [expPartial, exp2],
      directory_entries: dir,
      unread_spans: [{ workspace_id: "ws-1", root_id: "r-a", source_version: "v1", content_digest: "dig-r-a", next_offset: 0, has_prev_turn: true }]
    });
    // exp2 has label R02 in del-2, which must NOT mask unopened del-3/R02 in dir
    expect(red.certificate_assumptions).toContain("scope_invalidated:unopened_clues_present");
    expect(plan.gaps.some((g) => g.legal_action.kind === "open_directory_entry" && g.legal_action.target.kind === "delivery_slot" && g.legal_action.target.delivery_id === "del-3")).toBe(true);
    expect(plan.gaps.some((g) => g.missing_distinction === "holder_attribution" && g.legal_action.kind === "adjacent_turns")).toBe(true);
    expect(plan.gaps.some((g) => g.legal_action.kind === "open_at" && g.legal_action.byte_offset === 0)).toBe(true);

    // action_key excludes matched_tokens so re-matching different tokens produces the exact same key
    const k1 = computeActionKey({ kind: "open_directory_entry", label: "R02", matched_tokens: ["pets"], target: { kind: "delivery_slot", workspace_id: "ws-1", delivery_id: "del-2", label: "R02" } });
    const k2 = computeActionKey({ kind: "open_directory_entry", label: "R02", matched_tokens: ["animals"], target: { kind: "delivery_slot", workspace_id: "ws-1", delivery_id: "del-2", label: "R02" } });
    expect(k1).toBe(k2);

    // Finite budget rejection, retryable read_failed, idempotent receipt_id, and settled action fallthrough
    expect(() => createTaskObservationSession({ total_budget: Number.POSITIVE_INFINITY, max_steps: 2 })).toThrow();
    const topGap = plan.gaps[0]!;
    let sess = createTaskObservationSession({ total_budget: 10, max_steps: 5 });
    sess = advanceTaskObservationSession(sess, { receipt_id: "rc-1", action_key: topGap.action_key, cost: 2, outcome: "read_failed" });
    expect(sess.last_read_failed).toBe(true);
    expect(sess.failed_action_keys).toEqual([topGap.action_key]);
    expect(sess.settled_action_keys).toEqual([]);
    // Retry via same receipt_id is idempotent (no extra spend); new receipt_id with observed clears failure & settles
    const idem = advanceTaskObservationSession(sess, { receipt_id: "rc-1", action_key: topGap.action_key, cost: 2, outcome: "observed" });
    expect(idem.spent_budget).toBe(2);
    const settled = advanceTaskObservationSession(sess, { receipt_id: "rc-2", action_key: topGap.action_key, cost: 1, outcome: "observed" });
    expect(settled.settled_action_keys).toEqual([topGap.action_key]);
    expect(settled.failed_action_keys).toEqual([]);
    const afterSettle = planTaskObservations({
      contract,
      reduction: red,
      observations: [ox, oy],
      exposures: [expPartial, exp2],
      directory_entries: dir,
      session: settled
    });
    expect(afterSettle.gaps.every((g) => g.action_key !== topGap.action_key)).toBe(true);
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
      contract: temporalContract, reduction, observations: [obs], exposures: [exp], directory_entries: dirClues,
      session: createTaskObservationSession({ total_budget: 0, max_steps: 3 })
    });
    const posBudget = planTaskObservations({
      contract: temporalContract, reduction, observations: [obs], exposures: [exp], directory_entries: dirClues,
      session: createTaskObservationSession({ total_budget: 10, max_steps: 3 })
    });
    expect(zeroBudget.semantic_status).toBe("partial_with_bounds");
    expect(posBudget.semantic_status).toBe("partial_with_bounds");
    expect(zeroBudget.execution_status).toBe("budget_exhausted");
    expect(posBudget.execution_status).toBe("action_available");

    const exp2 = makeExp("r-tent", "pet A and pet A_alias");
    const cat2 = catWith(exp2, ["pet A", "pet A_alias"]);
    const a1 = admitObs(cat2, "a1", "pet A");
    const a2 = admitObs(cat2, "a2", "pet A_alias");
    const tentEq = { edge_id: "eq-tent", left_observation_id: "a1", right_observation_id: "a2", supporting_spans: [a1.mention_span, a2.mention_span], epistemic_status: "conditional_hypothesis" as const };
    const tentDiff = admitGroundedDifferenceEdge({ edge_id: "diff-tent", left_observation_id: "a1", right_observation_id: "a2", epistemic_status: "conditional_hypothesis" }, [a1, a2], [cat2]);
    const tentRed = reduceTaskEvidence({
      contract: contractFor({ kind: "exact_count" }, "frozen_authorized_subset"),
      observations: [a1, a2],
      equality_edges: [tentEq],
      difference_edges: [tentDiff],
      scope_certificate: closedCert("dom-plan", "rev-plan", [exp2], [a1, a2])
    });
    expect(tentRed.semantic_status).toBe("partial_with_bounds");
    expect(tentRed.observed_count_bounds.feasible_counts).toEqual([1, 2]);
    const firstPlan = planTaskObservations({ contract: contractFor({ kind: "exact_count" }), reduction: tentRed, observations: [a1, a2], exposures: [exp2] });
    expect(firstPlan.gaps.some((gap) => gap.missing_distinction === "instance_identity")).toBe(true);
    let sess = createTaskObservationSession({ total_budget: 10, max_steps: 10 });
    for (const gap of firstPlan.gaps) {
      sess = advanceTaskObservationSession(sess, { action_key: gap.action_key, cost: 1, outcome: "observed" });
    }
    const settledPlan = planTaskObservations({ contract: contractFor({ kind: "exact_count" }), reduction: tentRed, observations: [a1, a2], exposures: [exp2], session: sess });
    expect(settledPlan.semantic_status).toBe("partial_with_bounds");
    expect(settledPlan.execution_status).toBe("action_exhausted");
  });

  it("CE14 & Theorem 2 / CE16 / Theorem 6: retains XOR actions and enforces reservation bounds", () => {
    const exp = makeExp("r-xor", "clause one, clause two");
    const cat = catWith(exp, ["clause one", "clause two"]);
    const a1: PremiseGuardExpr = { op: "var", var_id: "alpha_1" };
    const a2: PremiseGuardExpr = { op: "var", var_id: "alpha_2" };
    const m1 = admitObs(cat, "m1", "clause one", { kind: "guarded", guard: { op: "and", args: [a1, { op: "not", arg: a2 }] } }, ["alpha_1"]);
    const m2 = admitObs(cat, "m2", "clause two", { kind: "guarded", guard: { op: "and", args: [{ op: "not", arg: a1 }, a2] } }, ["alpha_2"]);
    const red = reduceTaskEvidence({
      contract: contractFor({ kind: "exact_count" }, "frozen_authorized_subset"),
      observations: [m1, m2],
      scope_certificate: closedCert("dom-plan", "rev-plan", [exp], [m1, m2])
    });
    expect(red.observed_count_bounds).toEqual({ min: 0, max: 1, bound_status: "exact_chromatic", feasible_counts: [0, 1] });
    const plan = planTaskObservations({ contract: contractFor({ kind: "exact_count" }), reduction: red, observations: [m1, m2], exposures: [exp] });
    expect(plan.gaps.length).toBe(2);

    for (const k of [2, 3]) {
      for (let h = 0; h <= 4; h += 1) {
        expect(Number(thresholdCountingStateCount(4, k, h))).toBe(explicitBrzozowskiCount(4, k, h));
      }
    }
    const sessH2 = createTaskObservationSession({ total_budget: 10, max_steps: 2, finalization_reserve: 2, min_envelope: 1 });
    expect(checkObservationReservation(sessH2, 8)).toEqual({ allowed: true });
    expect(checkObservationReservation(sessH2, 9)).toEqual({ allowed: false, reason: "reservation_exceeds_total_budget" });
    const afterOne = advanceTaskObservationSession(sessH2, { action_key: "step1", cost: 7, outcome: "observed" });
    expect(afterOne.remaining_steps).toBe(1);
    expect(afterOne.remaining_budget).toBe(3);
    expect(checkObservationReservation(afterOne, 2)).toEqual({ allowed: false, reason: "reservation_exceeds_total_budget" });
  });

  it("Probes 5, 6 & 8: preserves equality witnesses in selector B&B, merges pin fragments cleanly, checks reduction.task_revision, and guards float spend overflow", () => {
    // Probe 5: {pair, equality-witness} vs {incumbent} 2^3 check across exact_count, at_least_k(1), latest
    const expPair = makeExp("rw-pair", "mention A mention B");
    const expWitness = makeExp("rw-wit", "coref proof link");
    const expInc = makeExp("rw-inc", "direct C with lots of padding bytes to lose tie-break");
    const catPair = catWith(expPair, ["mention A", "mention B"]);
    const catWit = catWith(expWitness, ["coref proof link"]);
    const catInc = catWith(expInc, ["direct C"]);

    const obsA = admitGroundedObservation(catPair, {
      observation_id: "w-a", task_revision: "rev-plan", root_id: "rw-pair", source_version: "v1", content_digest: "dig-rw-pair",
      mention_span_id: requireHostSpan(catPair, "mention A").span_id, subject_match: "true", category_match: "unknown",
      realization_state: "realized_current", temporal_reading: { kind: "undated" }, state_value: "v1", effective_at_iso: "2024-01-05T00:00:00Z"
    });
    const obsB = admitGroundedObservation(catPair, {
      observation_id: "w-b", task_revision: "rev-plan", root_id: "rw-pair", source_version: "v1", content_digest: "dig-rw-pair",
      mention_span_id: requireHostSpan(catPair, "mention B").span_id, subject_match: "unknown", category_match: "true",
      realization_state: "realized_current", temporal_reading: { kind: "undated" }, state_value: "v1", effective_at_iso: "2024-01-05T00:00:00Z"
    });
    const obsC = admitObs(catInc, "w-c", "direct C");
    if (obsA.status !== "admitted" || obsB.status !== "admitted") throw new Error("admit failed");
    const eqWit = admitGroundedEqualityEdge({
      edge_id: "eq-wit", left_observation_id: "w-a", right_observation_id: "w-b",
      supporting_spans: [requireHostSpan(catWit, "coref proof link")], epistemic_status: "structural_exact"
    }, [obsA.observation, obsB.observation], [catWit]);

    const cands: PackCandidatePassage[] = [
      {
        candidate_id: "pair", root_id: "rw-pair", source_version: "v1", content_digest: "dig-rw-pair",
        intervals: [{ root_id: "rw-pair", source_version: "v1", content_digest: "dig-rw-pair", start_byte: 0, end_byte: expPair.end_byte }],
        unlocked_component_ids: [], obligation_ids: [], access_position: 0
      },
      {
        candidate_id: "equality-witness", root_id: "rw-wit", source_version: "v1", content_digest: "dig-rw-wit",
        intervals: [{ root_id: "rw-wit", source_version: "v1", content_digest: "dig-rw-wit", start_byte: 0, end_byte: expWitness.end_byte }],
        unlocked_component_ids: [], obligation_ids: [], access_position: 1
      },
      {
        candidate_id: "incumbent", root_id: "rw-inc", source_version: "v1", content_digest: "dig-rw-inc",
        intervals: [{ root_id: "rw-inc", source_version: "v1", content_digest: "dig-rw-inc", start_byte: 0, end_byte: expInc.end_byte }],
        unlocked_component_ids: [], obligation_ids: [], access_position: 2
      }
    ];
    for (const objective of [{ kind: "exact_count" }, { kind: "at_least_k", threshold_k: 1 }, { kind: "latest" }] as const) {
      const ctx = { contract: contractFor(objective), observations: [obsA.observation, obsB.observation, obsC], equality_edges: [eqWit] };
      const sel = selectJointIntervalUnionPack({
        candidates: cands, max_slots: 2, max_source_bytes: 55, task_context: ctx,
        meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 })
      });
      expect([...sel.selected_candidate_ids].sort()).toEqual(["equality-witness", "pair"]);
    }

    // Probe 6: task_revision mismatch & merged [5,10)+[30,35) fragment coverage
    const text = "01234itemF....................itemL";
    const fullCat = catWith(makeExp("r-frag", text), ["itemF"]);
    const obsF = admitObs(fullCat, "of", "itemF");
    const frag1: SourceExposureDescriptor = {
      workspace_id: "ws-frag", root_id: "r-frag", source_version: "v1", content_digest: "dig-frag",
      start_byte: 5, end_byte: 10, text: "itemF"
    };
    const frag2: SourceExposureDescriptor = {
      workspace_id: "ws-frag", root_id: "r-frag", source_version: "v1", content_digest: "dig-frag",
      start_byte: 30, end_byte: 35, text: "itemL"
    };
    const redFrag = reduceTaskEvidence({ contract: contractFor({ kind: "exact_count" }), observations: [obsF], unread_span_count: 1 });
    expect(() => planTaskObservations({
      contract: { ...contractFor({ kind: "exact_count" }), task_revision: "rev-other" },
      reduction: redFrag, observations: [obsF], exposures: [frag1, frag2]
    })).toThrow();
    const planFrag = planTaskObservations({
      contract: contractFor({ kind: "exact_count" }),
      reduction: redFrag,
      observations: [obsF],
      exposures: [frag1, frag2],
      unread_spans: [
        { workspace_id: "ws-frag", root_id: "r-frag", source_version: "v1", content_digest: "dig-frag", next_offset: 6 },
        { workspace_id: "ws-frag", root_id: "r-frag", source_version: "v1", content_digest: "dig-frag", next_offset: 31 },
        { workspace_id: "ws-frag", root_id: "r-frag", source_version: "v1", content_digest: "dig-frag", next_offset: 20 }
      ]
    });
    const openOffsets = planFrag.gaps.flatMap((g) => (g.legal_action.kind === "open_at" ? [g.legal_action.byte_offset] : []));
    expect(openOffsets).not.toContain(6);
    expect(openOffsets).not.toContain(31);
    expect(openOffsets).toContain(20);

    // Probe 8: Number.MAX_VALUE float overflow guard
    expect(() => createTaskObservationSession({
      total_budget: Number.MAX_VALUE, spent_budget: Number.MAX_VALUE, finalization_reserve: Number.MAX_VALUE, max_steps: 2
    })).toThrow();
    const maxSess = createTaskObservationSession({ total_budget: Number.MAX_VALUE, max_steps: 3 });
    const midSess = advanceTaskObservationSession(maxSess, { action_key: "a1", cost: Number.MAX_VALUE, outcome: "observed" });
    expect(() => checkObservationReservation(midSess, Number.MAX_VALUE)).toThrow();
    expect(() => advanceTaskObservationSession(midSess, { action_key: "a2", cost: Number.MAX_VALUE, outcome: "observed" })).toThrow();
  });

  it("ranks 60159905 directory separators by local-corpus IDF: R22 then R20", () => {
    const fillers = Array.from({ length: 9 }, (_, i) => makeExp(`p1-${i}`, `User: I want to go to a gathering ${i}.`, `del-p1-${i}`, `P${i}`));
    const r02 = makeExp("p1-r02", "User: I want to go to a dinner. At Alex place yesterday we had a potluck, and at Mike place I want to go to a BBQ and football.", "del-r02", "R02");
    const exposures = [...fillers, r02];
    const cat = catWith(r02, ["Alex place yesterday", "yesterday", "Mike place I want to go to a BBQ and football"]);
    const alexRes = admitGroundedObservation(cat, {
      observation_id: "ev-alex", task_revision: "rev-plan", root_id: r02.root_id, source_version: r02.source_version, content_digest: r02.content_digest,
      mention_span_id: requireHostSpan(cat, "Alex place yesterday").span_id, canonical_key: "dinner-party-alex",
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "interval", start_iso: "2023-05-20T00:00:00Z", end_iso: "2023-05-20T23:59:59Z", time_span_id: requireHostSpan(cat, "yesterday").span_id }
    });
    const mikeRes = admitGroundedObservation(cat, {
      observation_id: "ev-mike", task_revision: "rev-plan", root_id: r02.root_id, source_version: r02.source_version, content_digest: r02.content_digest,
      mention_span_id: requireHostSpan(cat, "Mike place I want to go to a BBQ and football").span_id,
      canonical_key: "dinner-party-mike", compatibility_keys: ["Mike", "BBQ", "football"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (alexRes.status !== "admitted" || mikeRes.status !== "admitted") throw new Error("admit failed");
    const alexObs = alexRes.observation, mikeObs = mikeRes.observation;
    if (alexObs.temporal_reading.kind !== "interval") throw new Error("expected dated alex");
    const contract: TaskContract = {
      ...contractFor({ kind: "exact_count" }),
      query_tokens: ["attended", "dinner", "party", "parties"],
      temporal_requirement: { kind: "within_window", start_iso: "2023-05-01T00:00:00Z", end_iso: "2023-05-31T23:59:59Z", interpretation_clock: "2023-05-31T23:59:59Z" }
    };
    const dir = [
      { label: "R11", delivery_id: "del-r11", line: "I want to go to a dinner parties at Sarah place undated" },
      { label: "R12", delivery_id: "del-r12", line: "games trivia board" },
      { label: "R20", delivery_id: "del-r20", line: "attended dinner party Italian feast at Sarah place last week" },
      { label: "R22", delivery_id: "del-r22", line: "BBQ football at Mike place two weeks ago" }
    ];
    const red1 = reduceTaskEvidence({ contract, observations: [alexObs, mikeObs], exposures, directory_entries: dir });
    const plan1 = planTaskObservations({ contract, reduction: red1, observations: [alexObs, mikeObs], exposures, directory_entries: dir });
    expect(plan1.gaps[0]?.missing_distinction).toBe("temporal_qualification");
    expect(plan1.gaps[0]?.legal_action).toMatchObject({ kind: "open_directory_entry", label: "R22" });
    const sess = advanceTaskObservationSession(
      createTaskObservationSession({ total_budget: 10, max_steps: 5 }),
      { action_key: plan1.gaps[0]!.action_key, cost: 1, outcome: "observed" }
    );
    const mikeDated = { ...mikeObs, temporal_reading: { kind: "interval" as const, start_iso: "2023-05-07T00:00:00Z", end_iso: "2023-05-07T23:59:59Z", time_span: alexObs.temporal_reading.time_span } };
    const red2 = reduceTaskEvidence({ contract, observations: [alexObs, mikeDated], exposures, directory_entries: dir });
    const plan2 = planTaskObservations({ contract, reduction: red2, observations: [alexObs, mikeDated], exposures, directory_entries: dir, session: sess });
    expect(plan2.gaps[0]?.legal_action).toMatchObject({ kind: "open_directory_entry", label: "R20" });
  });
});
