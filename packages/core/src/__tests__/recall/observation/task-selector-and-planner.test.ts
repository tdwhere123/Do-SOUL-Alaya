import { type PremiseGuardExpr, type TaskContract } from "@do-soul/alaya-protocol";
import { describe, expect, it } from "vitest";
import {
  admitGroundedDifferenceEdge,
  admitGroundedEqualityEdge,
  admitGroundedObservation,
  advanceTaskObservationSession,
  checkObservationReservation,
  computeActionKey,
  createTaskObservationSession,
  planTaskObservations,
  reduceTaskEvidence,
  requireHostSpan,
  thresholdCountingStateCount
} from "../../../index.js";
import { pickNextObservationAction } from "../../../recall/observation/task-observation-loop.js";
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

describe("task observation planning and reservation", () => {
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

    // Physical follow-up keys remain invariant when delivery_id or label shift after repacking
    const openAtBefore = computeActionKey({
      kind: "open_at",
      root_id: "r-a",
      byte_offset: 0,
      target: { kind: "pinned_source", workspace_id: "ws-1", root_id: "r-a", source_version: "v1", content_digest: "dig-r-a", delivery_id: "del-1", label: "R01" }
    });
    const openAtAfter = computeActionKey({
      kind: "open_at",
      root_id: "r-a",
      byte_offset: 0,
      target: { kind: "pinned_source", workspace_id: "ws-1", root_id: "r-a", source_version: "v1", content_digest: "dig-r-a", delivery_id: "del-2", label: "R02" }
    });
    expect(openAtBefore).toBe(openAtAfter);

    const adjBefore = computeActionKey({
      kind: "adjacent_turns",
      root_id: "r-a",
      adjacent_turns: 2,
      target: { kind: "pinned_source", workspace_id: "ws-1", root_id: "r-a", source_version: "v1", content_digest: "dig-r-a", delivery_id: "del-1", label: "R01" }
    });
    const adjAfter = computeActionKey({
      kind: "adjacent_turns",
      root_id: "r-a",
      adjacent_turns: 2,
      target: { kind: "pinned_source", workspace_id: "ws-1", root_id: "r-a", source_version: "v1", content_digest: "dig-r-a", delivery_id: "del-2", label: "R02" }
    });
    expect(adjBefore).toBe(adjAfter);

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
    const settled = advanceTaskObservationSession(sess, { receipt_id: "rc-2", action_key: topGap.action_key, cost: 1, outcome: "observed",
      newly_covered_bytes: 1, newly_admitted_count: 0 });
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
    expect(red.observed_count_bounds).toMatchObject({ min: 0, max: 1, bound_status: "exact_chromatic", feasible_counts: [0, 1] });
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

  it("reports budget_exhausted when only a 2-unit bridge_recall exists under 1-unit remaining budget, and skips unreservable bridge_recall in favor of 1-unit local gaps", () => {
    const exp = makeExp("r-br1", "caroline mentioned something important", "del-br1", "R01");
    const cat = catWith(exp, ["something important"]);
    const obsRes = admitGroundedObservation(cat, {
      observation_id: "obs-br1", task_revision: "rev-plan", root_id: exp.root_id,
      source_version: exp.source_version, content_digest: exp.content_digest,
      mention_span_id: requireHostSpan(cat, "something important").span_id,
      canonical_key: "caroline", compatibility_keys: ["home-country"],
      subject_match: "true", category_match: "unknown", realization_state: "realized_current",
      temporal_reading: { kind: "undated" }
    });
    if (obsRes.status !== "admitted") throw new Error(obsRes.reason);
    const contract: TaskContract = { ...contractFor({ kind: "exact_count" }), query_tokens: ["caroline"] };
    const reduction = reduceTaskEvidence({ contract, observations: [obsRes.observation], exposures: [exp] });

    const oneUnitSession = createTaskObservationSession({ total_budget: 1, max_steps: 3 });
    const bridgeOnlyPlan = planTaskObservations({
      contract, reduction, observations: [obsRes.observation], exposures: [exp], session: oneUnitSession
    });
    expect(bridgeOnlyPlan.gaps.every((g) => g.legal_action.kind === "bridge_recall")).toBe(true);
    expect(bridgeOnlyPlan.execution_status).toBe("budget_exhausted");
    expect(bridgeOnlyPlan.execution_stop_reason).toBe("budget_exhausted");

    const fillers = Array.from({ length: 4 }, (_, i) => makeExp(`r-brf-${i}`, `caroline chat ${i}`, `del-brf-${i}`, `BF${i}`));
    const dir = [
      { label: "D-car", delivery_id: "del-dcar", line: "caroline hobby update" },
      { label: "D-other", delivery_id: "del-doth", line: "unrelated weather note" }
    ];
    const mixedPlan = planTaskObservations({
      contract, reduction, observations: [obsRes.observation], exposures: [...fillers, exp],
      directory_entries: dir, session: oneUnitSession
    });
    expect(mixedPlan.gaps[0]?.legal_action.kind).toBe("bridge_recall");
    expect(mixedPlan.execution_status).toBe("action_available");
    const picked = pickNextObservationAction(mixedPlan, oneUnitSession, [...fillers, exp], dir);
    expect(picked?.legal_action.kind).toBe("open_directory_entry");
  });

  it("requires inWin on equality-linked counterparts in hasDatedCounterpart and leaves resource_limited steps unsettled as budget_exhausted", () => {
    const winContract: TaskContract = {
      ...contractFor({ kind: "exact_count" }),
      temporal_requirement: {
        kind: "within_window",
        start_iso: "2023-05-01T00:00:00Z",
        end_iso: "2023-05-31T23:59:59Z",
        interpretation_clock: "2023-05-31T23:59:59Z"
      }
    };
    const expUndated = makeExp("r-eq-und", "luna undated", "del-eqund", "R01");
    const obsUndated = admitObs(catWith(expUndated, ["luna"]), "eq-und", "luna");
    const expOut = makeExp("r-eq-out", "luna on 2023-04-10", "del-eqout", "R02");
    const catOut = catWith(expOut, ["luna", "2023-04-10"]);
    const outRes = admitGroundedObservation(catOut, {
      observation_id: "eq-out", task_revision: "rev-plan", root_id: expOut.root_id,
      source_version: expOut.source_version, content_digest: expOut.content_digest,
      mention_span_id: requireHostSpan(catOut, "luna").span_id, canonical_key: "luna",
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "interval", start_iso: "2023-04-10T00:00:00Z", end_iso: "2023-04-10T23:59:59Z", time_span_id: requireHostSpan(catOut, "2023-04-10").span_id }
    });
    if (outRes.status !== "admitted") throw new Error(outRes.reason);
    const eqOut = admitGroundedEqualityEdge({
      edge_id: "eq-out-link", left_observation_id: "eq-und", right_observation_id: "eq-out", epistemic_status: "structural_exact"
    }, [obsUndated, outRes.observation], [catWith(expUndated, ["luna"]), catOut]);
    const outPlan = planTaskObservations({
      contract: winContract,
      reduction: reduceTaskEvidence({ contract: winContract, observations: [obsUndated, outRes.observation], equality_edges: [eqOut] }),
      observations: [obsUndated, outRes.observation],
      equality_edges: [eqOut],
      exposures: [expUndated, expOut],
      directory_entries: [{ label: "D-luna", delivery_id: "del-dluna", line: "luna date" }]
    });
    expect(outPlan.gaps.some((g) => g.missing_distinction === "temporal_qualification")).toBe(true);

    const sess = createTaskObservationSession({ total_budget: 10, finalization_reserve: 2, max_steps: 4 });
    const rlSess = advanceTaskObservationSession(sess, { action_key: outPlan.gaps[0]!.action_key, cost: 0, outcome: "resource_limited" });
    expect(rlSess.last_read_failed).toBe(false);
    expect(rlSess.spent_budget).toBe(0);
    expect(rlSess.remaining_budget).toBe(10);
    expect(rlSess.settled_action_keys).toEqual([]);
    expect(rlSess.failed_action_keys).toEqual([]);
    expect(checkObservationReservation(rlSess, 1).allowed).toBe(false);
    const rlPlan = planTaskObservations({
      contract: winContract,
      reduction: reduceTaskEvidence({ contract: winContract, observations: [obsUndated, outRes.observation], equality_edges: [eqOut] }),
      observations: [obsUndated, outRes.observation],
      equality_edges: [eqOut],
      exposures: [expUndated, expOut],
      directory_entries: [{ label: "D-luna", delivery_id: "del-dluna", line: "luna date" }],
      session: rlSess
    });
    expect(rlPlan.execution_status).toBe("budget_exhausted");
    expect(rlPlan.execution_stop_reason).toBe("budget_exhausted");
  });
});
