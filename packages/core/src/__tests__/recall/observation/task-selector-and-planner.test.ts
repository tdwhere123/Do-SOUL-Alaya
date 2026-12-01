import {
  SourceSemanticResourceLedger, type PackCandidatePassage, type PremiseGuardExpr, type SourceExposureDescriptor, type TaskContract
} from "@do-soul/alaya-protocol";
import { describe, expect, it } from "vitest";
import {
  admitGroundedDifferenceEdge, admitGroundedEqualityEdge, admitGroundedObservation, admitGroundedObservations,
  advanceTaskObservationSession, checkObservationReservation, computeActionKey, createTaskObservationSession,
  planTaskObservations, reduceTaskEvidence, requireHostSpan,
  selectJointIntervalUnionPack, thresholdCountingStateCount, verifyDecodedDeliveryEvidence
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

  it("60159905: grounds disjoint temporal spans, ranks R23 then R18, and windows multi-KB opens into the 1093 B pack", () => {
    const padTo = (prefix: string, total: number): string => prefix + "x".repeat(Math.max(0, total - Buffer.byteLength(prefix, "utf8")));
    const r02Text = "At Alex's place yesterday we had a potluck, and also at Mike's place I want to go to a BBQ and football. I've also had a great experience with BBQ.";
    const r02 = makeExp("p1-r02", padTo(r02Text, 485), "del-r02", "R02");
    const page1 = [
      makeExp("p1-r01", "User: We planned a costume party with neighbors.", "del-r01", "R01"),
      r02,
      makeExp("p1-r03", padTo("User: We hosted a huge birthday party with games and cake. ", 2052), "del-r03", "R03"),
      makeExp("p1-r04", "User: Another block party recap from last summer.", "del-r04", "R04"),
      makeExp("p1-r05", "User: Office party notes and seating chart.", "del-r05", "R05"),
      makeExp("p1-r06", "User: Graduation party photos from the backyard.", "del-r06", "R06"),
      makeExp("p1-r07", "User: Housewarming party playlist drafts.", "del-r07", "R07"),
      makeExp("p1-r08", "User: Holiday party shopping list.", "del-r08", "R08"),
      makeExp("p1-r09", "User: Surprise party invitation wording.", "del-r09", "R09"),
      makeExp("p1-r10", "User: Family reunion party at the lake house.", "del-r10", "R10")
    ];
    const cat = catWith(r02, ["Alex's place yesterday", "yesterday", "and also at Mike's place", "I want to go to a BBQ and football"]);
    const temporal = {
      kind: "interval" as const, start_iso: "2023-05-20T00:00:00Z", end_iso: "2023-05-20T23:59:59Z",
      time_span_id: requireHostSpan(cat, "yesterday").span_id, caller_time_quote: "yesterday"
    };
    const baseObs = {
      task_revision: "rev-plan", root_id: r02.root_id, source_version: r02.source_version, content_digest: r02.content_digest,
      subject_match: "true" as const, category_match: "true" as const, realization_state: "realized_current" as const
    };
    const batch = admitGroundedObservations(cat, [
      { ...baseObs, observation_id: "ev-alex", mention_span_id: requireHostSpan(cat, "Alex's place yesterday").span_id, canonical_key: "dinner-alex", temporal_reading: temporal },
      {
        ...baseObs, observation_id: "ev-mike", mention_span_id: requireHostSpan(cat, "I want to go to a BBQ and football").span_id,
        canonical_key: "dinner-mike", compatibility_keys: ["Mike", "BBQ", "football"], temporal_reading: temporal
      }
    ]);
    const alexObs = batch.admitted.find((o) => o.observation_id === "ev-alex");
    const mikeObs = batch.admitted.find((o) => o.observation_id === "ev-mike");
    if (alexObs === undefined || mikeObs === undefined) throw new Error("admit failed");
    expect(alexObs.temporal_reading.kind).toBe("interval");
    expect(mikeObs.temporal_reading.kind).toBe("undated");
    const quoteBatch = admitGroundedObservations(cat, [{
      ...baseObs, observation_id: "ev-mike-quote", mention_span_id: requireHostSpan(cat, "I want to go to a BBQ and football").span_id,
      canonical_key: "dinner-mike", compatibility_keys: ["Mike", "BBQ"],
      temporal_reading: {
        kind: "interval", start_iso: "2023-05-20T00:00:00Z", end_iso: "2023-05-20T23:59:59Z",
        time_span_id: requireHostSpan(cat, "and also at Mike's place").span_id, caller_time_quote: "yesterday"
      }
    }]);
    expect(quoteBatch.admitted[0]?.temporal_reading.kind).toBe("undated");

    const contract: TaskContract = {
      ...contractFor({ kind: "exact_count" }),
      query_tokens: ["attended", "dinner", "party", "parties"],
      temporal_requirement: { kind: "within_window", start_iso: "2023-05-01T00:00:00Z", end_iso: "2023-05-31T23:59:59Z", interpretation_clock: "2023-05-31T23:59:59Z" }
    };
    const dir = [
      { label: "R11", delivery_id: "del-r11", line: "I want to go to a dinner parties at Sarah place undated" },
      { label: "R12", delivery_id: "del-r12", line: "games trivia board" },
      { label: "R13", delivery_id: "del-r13", line: "library card renewal reminder" },
      { label: "R14", delivery_id: "del-r14", line: "gift ideas for the office party" },
      { label: "R15", delivery_id: "del-r15", line: "gifts for my party" },
      { label: "R16", delivery_id: "del-r16", line: "Looking for recipes for my party at the hall" },
      { label: "R17", delivery_id: "del-r17", line: "commute delay on the north line" },
      { label: "R18", delivery_id: "del-r18", line: "I'm looking for some Italian recipe ideas for a dinner party I'm hosting soon. I attended a lovely Italian feast at Sarah's place last week" },
      { label: "R19", delivery_id: "del-r19", line: "neighborhood watch party flyer" },
      { label: "R20", delivery_id: "del-r20", line: "plumbing quote for the downstairs sink" },
      { label: "R21", delivery_id: "del-r21", line: "many people have i been in the store today looking around" },
      { label: "R22", delivery_id: "del-r22", line: "yoga class waitlist update" },
      { label: "R23", delivery_id: "del-r23", line: "Do you have any BBQ recipe ideas. I've also had a great experience with a BBQ two weeks ago at Mike's place." },
      { label: "R24", delivery_id: "del-r24", line: "school party volunteer signup" },
      { label: "R25", delivery_id: "del-r25", line: "book club party snacks" },
      { label: "R26", delivery_id: "del-r26", line: "hardware store paint samples" },
      { label: "R27", delivery_id: "del-r27", line: "beach trip with Rachel and Mike" },
      { label: "R28", delivery_id: "del-r28", line: "potluck party dietary notes" },
      { label: "R29", delivery_id: "del-r29", line: "retirement party card list" },
      { label: "R30", delivery_id: "del-r30", line: "tailgate party parking pass" },
      { label: "R31", delivery_id: "del-r31", line: "dentist appointment reminder" },
      { label: "R32", delivery_id: "del-r32", line: "block party rain plan" }
    ];
    expect(page1.length + dir.length).toBe(32);
    const red1 = reduceTaskEvidence({ contract, observations: [alexObs, mikeObs], exposures: page1, directory_entries: dir });
    const plan1 = planTaskObservations({ contract, reduction: red1, observations: [alexObs, mikeObs], exposures: page1, directory_entries: dir });
    expect(plan1.gaps[0]?.legal_action).toMatchObject({ kind: "open_directory_entry", label: "R23" });

    const r23User = "Do you have any BBQ recipe ideas. I've also had a great experience with a BBQ two weeks ago at Mike's place.";
    const r23Open = makeExp("open-r23", padTo(`User: ${r23User}\nAssistant: `, 2687), "del-r23", "R23");
    const r23Cat = catWith(r23Open, ["BBQ two weeks ago at Mike's place", "two weeks ago"]);
    const mikeDatedRes = admitGroundedObservation(r23Cat, {
      observation_id: "ev-mike-dated", task_revision: "rev-plan", root_id: r23Open.root_id,
      source_version: r23Open.source_version, content_digest: r23Open.content_digest,
      mention_span_id: requireHostSpan(r23Cat, "BBQ two weeks ago at Mike's place").span_id,
      canonical_key: "dinner-mike", compatibility_keys: ["Mike", "BBQ"],
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2023-05-07T00:00:00Z", end_iso: "2023-05-07T23:59:59Z",
        time_span_id: requireHostSpan(r23Cat, "two weeks ago").span_id, caller_time_quote: "two weeks ago"
      }
    });
    if (mikeDatedRes.status !== "admitted") throw new Error(mikeDatedRes.reason);
    const sess = advanceTaskObservationSession(
      createTaskObservationSession({ total_budget: 10, max_steps: 5 }),
      { action_key: plan1.gaps[0]!.action_key, cost: 1, outcome: "observed" }
    );
    const opened = [...page1, r23Open];
    const red2 = reduceTaskEvidence({
      contract, observations: [alexObs, mikeObs, mikeDatedRes.observation], exposures: opened, directory_entries: dir
    });
    const plan2 = planTaskObservations({
      contract, reduction: red2, observations: [alexObs, mikeObs, mikeDatedRes.observation],
      exposures: opened, directory_entries: dir, session: sess
    });
    const plan2Top = plan2.gaps[0]?.legal_action;
    expect(plan2Top && plan2Top.kind === "open_directory_entry" ? plan2Top.label : undefined).toBe("R18");

    const r18User = "I'm looking for some Italian recipe ideas for a dinner party I'm hosting soon. I attended a lovely Italian feast at Sarah's place last week.";
    const r18Open = makeExp("open-r18", padTo(`User: ${r18User}\nAssistant: `, 2449), "del-r18", "R18");
    const r18Cat = catWith(r18Open, ["Italian feast at Sarah's place last week", "last week"]);
    const sarahRes = admitGroundedObservation(r18Cat, {
      observation_id: "ev-sarah", task_revision: "rev-plan", root_id: r18Open.root_id,
      source_version: r18Open.source_version, content_digest: r18Open.content_digest,
      mention_span_id: requireHostSpan(r18Cat, "Italian feast at Sarah's place last week").span_id,
      canonical_key: "dinner-sarah", subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2023-05-24T00:00:00Z", end_iso: "2023-05-24T23:59:59Z",
        time_span_id: requireHostSpan(r18Cat, "last week").span_id, caller_time_quote: "last week"
      }
    });
    if (sarahRes.status !== "admitted") throw new Error(sarahRes.reason);
    expect(Buffer.byteLength(r02.text, "utf8")).toBe(485);
    expect(Buffer.byteLength(r18Open.text, "utf8")).toBe(2449);
    expect(Buffer.byteLength(r23Open.text, "utf8")).toBe(2687);
    const toCand = (exp: SourceExposureDescriptor, pos: number, cid: string): PackCandidatePassage => ({
      candidate_id: cid, root_id: exp.root_id, source_version: exp.source_version, content_digest: exp.content_digest,
      label: exp.delivery_slot?.label,
      intervals: [{ root_id: exp.root_id, source_version: exp.source_version, content_digest: exp.content_digest, start_byte: exp.start_byte, end_byte: exp.end_byte }],
      unlocked_component_ids: [], obligation_ids: [], access_position: pos
    });
    const packed = selectJointIntervalUnionPack({
      candidates: [toCand(r02, 0, "R02"), toCand(r18Open, 1, "R18"), toCand(r23Open, 2, "R23")],
      max_slots: 3, max_source_bytes: 1093,
      task_context: {
        contract, observations: [alexObs, mikeObs, mikeDatedRes.observation, sarahRes.observation],
        exposures: [r02, r18Open, r23Open], catalogs: [cat, r18Cat, r23Cat], max_window_bytes: 400
      },
      meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 })
    });
    expect(packed.selected_candidate_ids).toEqual(["R02", "R18", "R23"]);
    expect(packed.total_interval_union_bytes).toBeLessThanOrEqual(1093);
    expect(packed.projected_windows?.R18?.text).toEqual(expect.any(String));
    expect(packed.projected_windows?.R23?.text).toEqual(expect.any(String));
    expect(Buffer.byteLength(packed.projected_windows?.R18?.text ?? "", "utf8")).toBeLessThan(400);
    expect(Buffer.byteLength(packed.projected_windows?.R23?.text ?? "", "utf8")).toBeLessThan(400);
  });

  it("recovers public compact_v2 passage observations when source_target is omitted", () => {
    const text = "dog Luna sat on the porch";
    const exp = makeExp("r-public", text, "del-public", "R01");
    const obs = admitObs(catWith(exp, ["dog Luna"]), "pub-obs", "dog Luna");
    const n = Buffer.byteLength(text, "utf8");
    const coverage = {
      covered_intervals: [{ start_byte: 0, end_byte: n }], retained_extent: "body" as const,
      more_before: false, more_after: false, next_offset: null, original_fidelity: "original_body" as const
    };
    const passage = {
      response_view: "passage" as const, passage_version: 1 as const, passage_kind: "page" as const,
      delivery_id: "del-public", total_count: 1,
      items: [{ kind: "source_passage" as const, label: "R01", payload_available: true, fragments: [{ start_byte: 0, end_byte: n, text }], coverage }]
    };
    const contract = contractFor({ kind: "exact_count" }, "frozen_authorized_subset");
    const evidence = {
      mode: "select" as const, contract, observations: [obs],
      scope_certificate: closedCert("dom-plan", "rev-plan", [exp], [obs])
    };
    const base = {
      workspace_id: "ws-plan", request_digest: "req-public", snapshot_id: "snap-public", program_kind: "native_query",
      selector_mode: "select" as const, candidate_count: 1, selected_roots: [obs.root_id], task_evidence: evidence,
      stage_timings_ms: { compile_ms: 1, acquire_ms: 0, observe_ms: 1, select_ms: 1, encode_ms: 1, verify_ms: 0, total_ms: 4 },
      resource_vector: {
        max_encoded_bytes: 1_000_000, max_total_tokens: 2000, max_total_tokens_unit: "utf8_bytes" as const, page_budget: 1,
        work_units_spent: 1, memory_bytes_spent: 100, native_bytes_read: 50, provider_calls: 0, garden_enqueue: 0 as const, open_actions_taken: 0
      }
    };
    const recovered = verifyDecodedDeliveryEvidence({ ...base, wire: passage });
    expect(recovered.recoverable_observation_ids).toEqual(["pub-obs"]);
    expect(recovered.scope_status).toBe("open");
    expect(recovered.has_informative_bound).toBe(true);
    const truncated = {
      ...passage,
      items: [{
        ...passage.items[0]!,
        fragments: [{ start_byte: 0, end_byte: 4, text: "dog " }],
        coverage: {
          covered_intervals: [{ start_byte: 0, end_byte: 4 }], retained_extent: "body" as const,
          more_before: false, more_after: true, next_offset: 4, original_fidelity: "reduced" as const
        }
      }]
    };
    const dropped = verifyDecodedDeliveryEvidence({ ...base, wire: truncated });
    expect(dropped.dropped_or_stale_observation_ids).toContain("pub-obs");
    expect(dropped.scope_status).toBe("open");

    // Fix 10: contradictory observation read_target pin fails closed on both public slot and pinned source_target wire
    const badObs = { ...obs, read_target: { kind: "pinned_source" as const, workspace_id: "ws-other", root_id: "r-other", source_version: "v1", content_digest: "dig-other", delivery_id: "del-public", label: "R01" } };
    const badPin = verifyDecodedDeliveryEvidence({ ...base, task_evidence: { ...evidence, observations: [badObs] }, wire: passage });
    expect(badPin.scope_status).toBe("open");
    expect(badPin.dropped_or_stale_observation_ids).toContain("pub-obs");
    const pinnedPassage = {
      ...passage,
      items: [{ kind: "source_passage" as const, source_target: { root_kind: "source_record" as const, root_id: exp.root_id, source_version: exp.source_version, content_digest: exp.content_digest }, payload_available: true, fragments: [{ start_byte: 0, end_byte: n, text }], coverage }]
    };
    const badPinnedObs = { ...obs, read_target: { kind: "pinned_source" as const, workspace_id: "ws-plan", root_id: "r-wrong", source_version: "v1", content_digest: "dig-wrong" } };
    const badPinnedRes = verifyDecodedDeliveryEvidence({ ...base, task_evidence: { ...evidence, observations: [badPinnedObs] }, wire: pinnedPassage });
    expect(badPinnedRes.recoverable_observation_ids).toEqual([]);
    expect(badPinnedRes.dropped_or_stale_observation_ids).toContain("pub-obs");
    expect(badPinnedRes.scope_status).toBe("open");
  });

  it("Sol High fixes 1, 2, 4-8: window witness variants, strict interval pin match, DP pre-charge & interrupted U, UTF-8 surrogate rejection, ubiquitous clues, and >64 tokens", () => {
    // Fix 1: intra-exposure witness preservation + distant witness obs-only fallback variant
    const pad = ".".repeat(220);
    const wText = `dog alpha${pad}witness dog!=cat`;
    const wExp = makeExp("r-win-edge", wText, "del-we", "R01");
    const wCat = catWith(wExp, ["dog alpha", "witness dog!=cat"]);
    const wObs1 = admitObs(wCat, "wo1", "dog alpha");
    const wExp2 = makeExp("r-win-other", "cat beta", "del-w2", "R02");
    const wCat2 = catWith(wExp2, ["cat beta"]);
    const wObs2 = admitObs(wCat2, "wo2", "cat beta");
    const wDiff = admitGroundedDifferenceEdge({
      edge_id: "wd12", left_observation_id: "wo1", right_observation_id: "wo2",
      supporting_spans: [requireHostSpan(wCat, "witness dog!=cat")], epistemic_status: "structural_exact"
    }, [wObs1, wObs2], [wCat, wCat2]);
    const cand1: PackCandidatePassage = {
      candidate_id: "R01", root_id: wExp.root_id, source_version: wExp.source_version, content_digest: wExp.content_digest,
      label: "R01", intervals: [{ workspace_id: wExp.workspace_id, root_id: wExp.root_id, source_version: wExp.source_version, content_digest: wExp.content_digest, start_byte: 0, end_byte: wExp.end_byte }],
      unlocked_component_ids: [], obligation_ids: [], access_position: 0
    };
    const cand2: PackCandidatePassage = {
      candidate_id: "R02", root_id: wExp2.root_id, source_version: wExp2.source_version, content_digest: wExp2.content_digest,
      label: "R02", intervals: [{ workspace_id: wExp2.workspace_id, root_id: wExp2.root_id, source_version: wExp2.source_version, content_digest: wExp2.content_digest, start_byte: 0, end_byte: wExp2.end_byte }],
      unlocked_component_ids: [], obligation_ids: [], access_position: 1
    };
    const winRes = selectJointIntervalUnionPack({
      candidates: [cand1, cand2], max_slots: 2, max_source_bytes: 120,
      task_context: { contract: contractFor({ kind: "exact_count" }), observations: [wObs1, wObs2], difference_edges: [wDiff], exposures: [wExp, wExp2], max_window_bytes: 40, max_windows_per_exposure: 2 },
      meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 })
    });
    expect(winRes.projected_windows?.R01?.text).toContain("witness dog!=cat");
    expect(winRes.certified_min_distinct).toBe(2);

    // Distant (B,C) witness blows max_source_bytes=18; obs-only variant ("dog alpha", 9B) still fits alongside R02 (8B)
    const distExp = makeExp("r-dist", `dog alpha${pad}witness B!=C`, "del-dist", "R01");
    const distCat = catWith(distExp, ["dog alpha", "witness B!=C"]);
    const dObs1 = admitObs(distCat, "do1", "dog alpha");
    const dExpB = makeExp("r-b-dist", "dog b", "del-db", "RB");
    const dExpC = makeExp("r-c-dist", "cat c", "del-dc", "RC");
    const dObsB = admitObs(catWith(dExpB, ["dog b"]), "doB", "dog b");
    const dObsC = admitObs(catWith(dExpC, ["cat c"]), "doC", "cat c");
    const dDiffBC = admitGroundedDifferenceEdge({
      edge_id: "dd-bc", left_observation_id: "doB", right_observation_id: "doC",
      supporting_spans: [requireHostSpan(distCat, "witness B!=C")], epistemic_status: "structural_exact"
    }, [dObsB, dObsC], [distCat]);
    const distCand: PackCandidatePassage = {
      candidate_id: "R01", root_id: distExp.root_id, source_version: distExp.source_version, content_digest: distExp.content_digest,
      label: "R01", intervals: [{ workspace_id: distExp.workspace_id, root_id: distExp.root_id, source_version: distExp.source_version, content_digest: distExp.content_digest, start_byte: 0, end_byte: distExp.end_byte }],
      unlocked_component_ids: [], obligation_ids: [], access_position: 0
    };
    const distFallback = selectJointIntervalUnionPack({
      candidates: [distCand, cand2], max_slots: 2, max_source_bytes: 18,
      task_context: { contract: contractFor({ kind: "exact_count" }), observations: [dObs1, wObs2, dObsB, dObsC], difference_edges: [dDiffBC], exposures: [distExp, wExp2], max_window_bytes: 20, max_windows_per_exposure: 2 },
      meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 })
    });
    expect(distFallback.selected_candidate_ids).toEqual(["R01", "R02"]);
    expect(distFallback.projected_windows?.R01?.text).toBe("dog alpha");
    expect(distFallback.certified_min_distinct).toBeGreaterThanOrEqual(1);
    // Round-tripping selected_candidate_ids into incumbent_candidate_ids resolves the feasible __obs variant instead of throwing
    const roundTripInc = selectJointIntervalUnionPack({
      candidates: [distCand, cand2], max_slots: 2, max_source_bytes: 18, incumbent_candidate_ids: distFallback.selected_candidate_ids,
      task_context: { contract: contractFor({ kind: "exact_count" }), observations: [dObs1, wObs2, dObsB, dObsC], difference_edges: [dDiffBC], exposures: [distExp, wExp2], max_window_bytes: 20, max_windows_per_exposure: 2 },
      meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 })
    });
    expect(roundTripInc.selected_candidate_ids).toEqual(["R01", "R02"]);

    // Fix 2: never cross-substitute exposure pin by label, and reject mixed interval pin A/v1 inside A/v2 exposure
    const crossExp = makeExp("r-foreign", "unrelated foreign text", "del-x", "R01");
    const crossRes = selectJointIntervalUnionPack({
      candidates: [cand2], max_slots: 1, max_source_bytes: 500,
      task_context: { contract: contractFor({ kind: "exact_count" }), observations: [wObs2], exposures: [{ ...crossExp, delivery_slot: { delivery_id: "del-x", label: "R02" } }], max_window_bytes: 10 },
      meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 })
    });
    expect(crossRes.selected_candidate_ids).toEqual(["R02"]);
    expect(crossRes.projected_windows).toEqual({});
    const mixedPinCand: PackCandidatePassage = {
      candidate_id: "M01", root_id: wExp2.root_id, source_version: "v2", content_digest: "dig-v2",
      intervals: [
        { workspace_id: wExp2.workspace_id, root_id: wExp2.root_id, source_version: "v2", content_digest: "dig-v2", start_byte: 0, end_byte: 4 },
        { workspace_id: wExp2.workspace_id, root_id: wExp2.root_id, source_version: "v1", content_digest: "dig-v1", start_byte: 4, end_byte: 8 }
      ],
      unlocked_component_ids: [], obligation_ids: [], access_position: 0
    };
    const mixedExp = { ...wExp2, source_version: "v2", content_digest: "dig-v2", delivery_slot: { delivery_id: "del-m", label: "M01" } };
    const mixedRes = selectJointIntervalUnionPack({
      candidates: [mixedPinCand], max_slots: 1, max_source_bytes: 500,
      task_context: { contract: contractFor({ kind: "exact_count" }), observations: [wObs2], exposures: [mixedExp], max_window_bytes: 4 },
      meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 })
    });
    expect(mixedRes.projected_windows).toEqual({});
    // Multi-workspace context (defaultWs === "") must not match unpinned candidate interval to a non-empty exposure workspace
    const multiWsCand: PackCandidatePassage = {
      candidate_id: "MW1", root_id: wExp2.root_id, source_version: wExp2.source_version, content_digest: wExp2.content_digest,
      intervals: [{ root_id: wExp2.root_id, source_version: wExp2.source_version, content_digest: wExp2.content_digest, start_byte: 0, end_byte: wExp2.end_byte }],
      unlocked_component_ids: [], obligation_ids: [], access_position: 0
    };
    const otherWsObs = { ...wObs1, workspace_id: "ws-other-2" };
    const multiWsRes = selectJointIntervalUnionPack({
      candidates: [multiWsCand], max_slots: 1, max_source_bytes: 500,
      task_context: { contract: contractFor({ kind: "exact_count" }), observations: [wObs2, otherWsObs], exposures: [wExp2], max_window_bytes: 4 },
      meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 })
    });
    expect(multiWsRes.projected_windows).toEqual({});

    // Fix 4: cancel before DP (U >= 1) & 512-target O(kCap * m^2) pre-charge exhaustion before DP allocation
    const cancelMeter = new SourceSemanticResourceLedger({ work_units: 10, memory_bytes: 5_000 });
    const preCancel = selectJointIntervalUnionPack({
      candidates: [cand1], max_slots: 1, max_source_bytes: 500,
      task_context: { contract: contractFor({ kind: "exact_count" }), observations: [wObs1], exposures: [wExp], max_window_bytes: 40 },
      meter: cancelMeter, cancelled: () => true
    });
    expect(preCancel.anytime_bounds?.stop_reason).toBe("cancelled");
    expect(preCancel.anytime_bounds?.upper_bound_U).toBeGreaterThanOrEqual(1);
    expect(cancelMeter.spentWork).toBe(0);
    // Cancelling mid-projection skips stack initialization so stack.length===0 and upper_bound_U uses fallbackInterruptedUb
    let projCancelCalls = 0;
    const midCancel = selectJointIntervalUnionPack({
      candidates: [cand1], max_slots: 1, max_source_bytes: 500,
      task_context: { contract: contractFor({ kind: "exact_count" }), observations: [wObs1], exposures: [wExp], max_window_bytes: 40 },
      meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 }),
      cancelled: () => { projCancelCalls += 1; return projCancelCalls >= 2; }
    });
    expect(midCancel.anytime_bounds).toMatchObject({ stop_reason: "cancelled", frontier_summary: { unsplit_nodes: 0 } });
    expect(midCancel.anytime_bounds?.upper_bound_U).toBeGreaterThanOrEqual(1);
    const bigSubs = Array.from({ length: 512 }, (_, i) => `k${String(i).padStart(3, "0")}`);
    const bigExp = makeExp("r-512", bigSubs.join(" "), "del-512", "B01");
    const bigCat = catWith(bigExp, bigSubs);
    const bigObs = bigSubs.map((s, i) => admitObs(bigCat, `bo-${i}`, s));
    const bigCand: PackCandidatePassage = {
      candidate_id: "B01", root_id: bigExp.root_id, source_version: bigExp.source_version, content_digest: bigExp.content_digest,
      intervals: [{ workspace_id: bigExp.workspace_id, root_id: bigExp.root_id, source_version: bigExp.source_version, content_digest: bigExp.content_digest, start_byte: 0, end_byte: bigExp.end_byte }],
      unlocked_component_ids: [], obligation_ids: [], access_position: 0
    };
    const exh = selectJointIntervalUnionPack({
      candidates: [bigCand], max_slots: 1, max_source_bytes: 1000,
      task_context: { contract: contractFor({ kind: "exact_count" }), observations: bigObs, exposures: [bigExp], max_window_bytes: 20, max_windows_per_exposure: 512 },
      meter: new SourceSemanticResourceLedger({ work_units: 100, memory_bytes: 5_000 })
    });
    expect(exh.anytime_bounds?.stop_reason).toBe("budget_interrupted");
    expect(exh.anytime_bounds?.upper_bound_U).toBeGreaterThanOrEqual(1);

    // Fix 5: unquoted shared header span preserved, non-ASCII masked sibling not manufactured, lone UTF-16 surrogate rejected
    const hdrExp = makeExp("r-hdr", "On 2026-11-10 we served soup and salad", "del-h", "R01");
    const hdrCat = catWith(hdrExp, ["On 2026-11-10", "On 2026-11-10 we served soup", "salad"]);
    const hdrBatch = admitGroundedObservations(hdrCat, [
      { task_revision: "rev-plan", root_id: hdrExp.root_id, source_version: hdrExp.source_version, content_digest: hdrExp.content_digest, observation_id: "soup", mention_span_id: requireHostSpan(hdrCat, "On 2026-11-10 we served soup").span_id, canonical_key: "soup", subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "interval", start_iso: "2026-11-10T00:00:00Z", end_iso: "2026-11-10T23:59:59Z", time_span_id: requireHostSpan(hdrCat, "On 2026-11-10").span_id } },
      { task_revision: "rev-plan", root_id: hdrExp.root_id, source_version: hdrExp.source_version, content_digest: hdrExp.content_digest, observation_id: "salad", mention_span_id: requireHostSpan(hdrCat, "salad").span_id, canonical_key: "salad", subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "interval", start_iso: "2026-11-10T00:00:00Z", end_iso: "2026-11-10T23:59:59Z", time_span_id: requireHostSpan(hdrCat, "On 2026-11-10").span_id } }
    ]);
    expect(hdrBatch.admitted.find((o) => o.observation_id === "salad")?.temporal_reading.kind).toBe("interval");
    const emojiExp = makeExp("r-emo", "May  10 and Mayé10 event", "del-e", "R01");
    const emojiCat = catWith(emojiExp, ["May  10", "é", "event"]);
    const emojiBatch = admitGroundedObservations(emojiCat, [
      { task_revision: "rev-plan", root_id: emojiExp.root_id, source_version: emojiExp.source_version, content_digest: emojiExp.content_digest, observation_id: "emo-sib1", mention_span_id: requireHostSpan(emojiCat, "May  10").span_id, canonical_key: "sib1", subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" } },
      { task_revision: "rev-plan", root_id: emojiExp.root_id, source_version: emojiExp.source_version, content_digest: emojiExp.content_digest, observation_id: "emo-sib2", mention_span_id: requireHostSpan(emojiCat, "é").span_id, canonical_key: "sib2", subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" } },
      { task_revision: "rev-plan", root_id: emojiExp.root_id, source_version: emojiExp.source_version, content_digest: emojiExp.content_digest, observation_id: "emo-ev", mention_span_id: requireHostSpan(emojiCat, "event").span_id, canonical_key: "ev", subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "interval", start_iso: "2026-05-10T00:00:00Z", end_iso: "2026-05-10T23:59:59Z", time_span_id: emojiCat.spans[0]!.span_id, caller_time_quote: "May  10" } }
    ]);
    expect(emojiBatch.admitted.find((o) => o.observation_id === "emo-ev")?.temporal_reading.kind).toBe("undated");
    const surExp = makeExp("r-sur", "May 🐈 event", "del-sur", "R01");
    const surCat = catWith(surExp, ["event"]);
    const surRes = admitGroundedObservation(surCat, {
      task_revision: "rev-plan", root_id: surExp.root_id, source_version: surExp.source_version, content_digest: surExp.content_digest,
      observation_id: "sur-ev", mention_span_id: requireHostSpan(surCat, "event").span_id, canonical_key: "sur", subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "interval", start_iso: "2026-05-10T00:00:00Z", end_iso: "2026-05-10T23:59:59Z", time_span_id: surCat.spans[0]!.span_id, caller_time_quote: "\uDC08" }
    });
    expect(surRes.status === "admitted" ? surRes.observation.temporal_reading.kind : undefined).toBe("undated");

    // Fix 6 & 8: ubiquitous token clue still blocks false certified_complete, and >64 matched tokens do not throw
    const manyExps = [0, 1, 2, 3].map((i) => makeExp(`r-cat-${i}`, `cats note ${i}`, `del-c${i}`, `C${i}`));
    const catContract: TaskContract = { ...contractFor({ kind: "exact_count" }, "frozen_authorized_subset"), query_tokens: ["cats"] };
    const catDir = [{ label: "D1", delivery_id: "del-d1", line: "cats from the south shelter" }];
    const catRed = reduceTaskEvidence({ contract: catContract, observations: [], exposures: manyExps, directory_entries: catDir, scope_certificate: closedCert("dom-plan", "rev-plan", manyExps, []) });
    expect(catRed.semantic_status).toBe("partial_with_bounds");
    expect(catRed.certificate_assumptions).toContain("scope_invalidated:unopened_clues_present");
    const longTokens = Array.from({ length: 70 }, (_, i) => `tok${String(i).padStart(2, "0")}`);
    const longContract: TaskContract = { ...contractFor({ kind: "exact_count" }), query_tokens: longTokens };
    const longPlan = planTaskObservations({ contract: longContract, reduction: reduceTaskEvidence({ contract: longContract, observations: [] }), observations: [], exposures: [manyExps[0]!], directory_entries: [{ label: "D65", delivery_id: "del-d65", line: longTokens.join(" ") }] });
    expect(longPlan.gaps[0]?.legal_action.kind).toBe("open_directory_entry");

    // Fix 7: out-of-window dated observation or same-root fragment cannot suppress undated temporal gap
    const winContract: TaskContract = {
      ...contractFor({ kind: "exact_count" }),
      temporal_requirement: { kind: "within_window", start_iso: "2023-05-01T00:00:00Z", end_iso: "2023-05-31T23:59:59Z", interpretation_clock: "2023-05-31T23:59:59Z" }
    };
    const octExp = makeExp("r-oct", "luna on 2023-04-10", "del-oct", "R01");
    const octCat = catWith(octExp, ["luna", "2023-04-10"]);
    const octObsRes = admitGroundedObservation(octCat, {
      observation_id: "oct", task_revision: "rev-plan", root_id: octExp.root_id, source_version: octExp.source_version, content_digest: octExp.content_digest,
      mention_span_id: requireHostSpan(octCat, "luna").span_id, canonical_key: "luna", subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "interval", start_iso: "2023-04-10T00:00:00Z", end_iso: "2023-04-10T23:59:59Z", time_span_id: requireHostSpan(octCat, "2023-04-10").span_id }
    });
    const novExp = makeExp("r-nov", "luna undated", "del-nov", "R02");
    const novObs = admitObs(catWith(novExp, ["luna"]), "nov", "luna");
    if (octObsRes.status !== "admitted") throw new Error("admit failed");
    const winPlan = planTaskObservations({
      contract: winContract, reduction: reduceTaskEvidence({ contract: winContract, observations: [octObsRes.observation, novObs] }),
      observations: [octObsRes.observation, novObs], exposures: [octExp, novExp],
      directory_entries: [{ label: "D-nov", delivery_id: "del-dnov", line: "luna date" }]
    });
    expect(winPlan.gaps.some((g) => g.missing_distinction === "temporal_qualification")).toBe(true);
  });

  it("scores unread_spans open_at/adjacent_turns by IDF, preserves single digits, and keeps Theorem 6(3) tier order", () => {
    const fillers = Array.from({ length: 5 }, (_, i) => makeExp(`r-uf-${i}`, `melanie daily note ${i}`, `del-uf-${i}`, `U${i}`));
    const expMatch = makeExp("r-trunc-hit", "Our pets have cute names", "del-hit", "R01"), expZero = makeExp("r-trunc-miss", "Weather forecast sunny skies", "del-miss", "R02"), expAdj = makeExp("r-adj-hit", "Do your pets have names?", "del-adj", "R03");
    const dir = [{ label: "D-low", delivery_id: "del-dlow", line: "pets" }, { label: "D-mel", delivery_id: "del-dmel", line: "melanie talked about her weekend" }];
    const c1: TaskContract = { ...contractFor({ kind: "exact_count" }), query_tokens: ["pets", "names"] };
    const p1 = planTaskObservations({ contract: c1, reduction: reduceTaskEvidence({ contract: c1, observations: [] }), observations: [], exposures: [...fillers, expMatch, expZero], directory_entries: dir, unread_spans: [{ root_id: "r-trunc-hit", next_offset: expMatch.end_byte }, { root_id: "r-trunc-miss", next_offset: expZero.end_byte }] });
    expect(p1.gaps.map((g) => g.legal_action.kind)).toEqual(["open_at", "open_directory_entry", "open_at"]);
    expect(p1.gaps[0]?.legal_action).toMatchObject({ kind: "open_at", root_id: "r-trunc-hit", byte_offset: expMatch.end_byte });
    const c2: TaskContract = { ...contractFor({ kind: "exact_count" }), query_tokens: ["melanie", "pets", "names"] };
    const p2 = planTaskObservations({ contract: c2, reduction: reduceTaskEvidence({ contract: c2, observations: [] }), observations: [], exposures: [...fillers, expAdj, expZero], directory_entries: [dir[1]!], unread_spans: [{ root_id: "r-adj-hit", next_offset: -1, has_next_turn: true }] });
    expect(p2.gaps.slice(0, 2).map((g) => g.legal_action)).toMatchObject([{ kind: "adjacent_turns", root_id: "r-adj-hit", adjacent_turns: 2 }, { kind: "open_directory_entry", label: "D-mel" }]);
    const disqObs = admitObs(catWith(expAdj, ["pets"]), "obs-disq", "pets", "false");
    expect(planTaskObservations({ contract: c2, reduction: reduceTaskEvidence({ contract: c2, observations: [disqObs] }), observations: [disqObs], exposures: [...fillers, expAdj, expZero], unread_spans: [{ root_id: "r-adj-hit", next_offset: -1, has_next_turn: true }] }).gaps.some((g) => g.legal_action.kind === "adjacent_turns")).toBe(false);

    const numContract: TaskContract = { ...contractFor({ kind: "exact_count" }), query_tokens: ["caroline", "move", "from", "4", "years", "ago"] };
    const numPlan = planTaskObservations({ contract: numContract, reduction: reduceTaskEvidence({ contract: numContract, observations: [] }), observations: [], exposures: [makeExp("r-num", "caroline daily note", "del-num", "R01")], directory_entries: [{ label: "D-move", delivery_id: "del-move", line: "quick move across town" }, { label: "D-4yr", delivery_id: "del-4yr", line: "4 years, since I moved from my home country" }] });
    expect(numPlan.gaps[0]?.legal_action).toMatchObject({ kind: "open_directory_entry", label: "D-4yr" });
    expect(numPlan.gaps[0]?.legal_action.kind === "open_directory_entry" ? numPlan.gaps[0].legal_action.matched_tokens : []).toContain("4");

    const carFillers = Array.from({ length: 4 }, (_, i) => makeExp(`r-b-${i}`, `caroline chat ${i}`, `del-bf-${i}`, `B${i}`)), expCar = makeExp("r-car", "caroline mentioned something important", "del-car", "C0"), catCar = catWith(expCar, ["something important"]);
    const carRes = admitGroundedObservation(catCar, { observation_id: "obs-car", task_revision: "rev-plan", root_id: expCar.root_id, source_version: expCar.source_version, content_digest: expCar.content_digest, mention_span_id: requireHostSpan(catCar, "something important").span_id, canonical_key: "caroline", compatibility_keys: ["home-country"], subject_match: "true", category_match: "unknown", realization_state: "realized_current", temporal_reading: { kind: "undated" } });
    if (carRes.status !== "admitted") throw new Error(carRes.reason);
    const carContract: TaskContract = { ...contractFor({ kind: "exact_count" }), query_tokens: ["caroline"] };
    const carDir = [{ label: "D-car-1", delivery_id: "del-d1", line: "caroline hobby update" }, { label: "D-other-1", delivery_id: "del-d2", line: "unrelated weather note" }, { label: "D-other-2", delivery_id: "del-d3", line: "unrelated grocery list" }];
    const carPlan = planTaskObservations({ contract: carContract, reduction: reduceTaskEvidence({ contract: carContract, observations: [carRes.observation], exposures: [...carFillers, expCar], directory_entries: carDir }), observations: [carRes.observation], exposures: [...carFillers, expCar], directory_entries: carDir });
    expect(carPlan.gaps[0]?.legal_action).toMatchObject({ kind: "bridge_recall", bridge_tokens: expect.arrayContaining(["home", "country"]) });
    if (carPlan.gaps[0]?.legal_action.kind === "bridge_recall") expect(carPlan.gaps[0].legal_action.bridge_tokens.slice(0, 2)).toEqual(["home", "country"]);
    expect(carPlan.gaps[1]?.legal_action).toMatchObject({ kind: "open_directory_entry", label: "D-car-1" });
  });

  it("closes Sol High static soundness checks: disjoint interval clamping, aliasMap incumbent, mid-projection cancel incumbent, numeric compat_keys", () => {
    const djExp = makeExp("r-dj", `aaaaaXbbbbb${".".repeat(20)}`, "del-dj", "DJ"), djCat = catWith(djExp, ["aaaaa", "bbbbb"]);
    const djCand: PackCandidatePassage = { candidate_id: "DJ", root_id: djExp.root_id, source_version: djExp.source_version, content_digest: djExp.content_digest, label: "DJ", intervals: [{ workspace_id: djExp.workspace_id, root_id: djExp.root_id, source_version: djExp.source_version, content_digest: djExp.content_digest, start_byte: 0, end_byte: 5 }, { workspace_id: djExp.workspace_id, root_id: djExp.root_id, source_version: djExp.source_version, content_digest: djExp.content_digest, start_byte: 6, end_byte: 11 }], unlocked_component_ids: [], obligation_ids: [], access_position: 0 };
    const djRes = selectJointIntervalUnionPack({ candidates: [djCand], max_slots: 1, max_source_bytes: 50, task_context: { contract: contractFor({ kind: "exact_count" }), observations: [admitObs(djCat, "dj1", "aaaaa"), admitObs(djCat, "dj2", "bbbbb")], exposures: [djExp], max_window_bytes: 11, max_windows_per_exposure: 1 }, meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 }) });
    expect(djRes.projected_windows?.DJ?.text).not.toContain("X");
    expect(djRes.projected_windows?.DJ?.fragments).toHaveLength(2);

    const alExp = makeExp("r-al", `dog alpha${".".repeat(40)}witness B!=C`, "del-al", "R01"), alCat = catWith(alExp, ["dog alpha", "witness B!=C"]);
    const alObs1 = admitObs(alCat, "ao1", "dog alpha"), alObsB = admitObs(catWith(makeExp("r-alb", "dog b"), ["dog b"]), "aoB", "dog b"), alObsC = admitObs(catWith(makeExp("r-alc", "cat c"), ["cat c"]), "aoC", "cat c");
    const alDiff = admitGroundedDifferenceEdge({ edge_id: "al-bc", left_observation_id: "aoB", right_observation_id: "aoC", supporting_spans: [requireHostSpan(alCat, "witness B!=C")], epistemic_status: "structural_exact" }, [alObsB, alObsC], [alCat]);
    const alCand: PackCandidatePassage = { candidate_id: "R01", root_id: alExp.root_id, source_version: alExp.source_version, content_digest: alExp.content_digest, intervals: [{ workspace_id: alExp.workspace_id, root_id: alExp.root_id, source_version: alExp.source_version, content_digest: alExp.content_digest, start_byte: 0, end_byte: alExp.end_byte }], unlocked_component_ids: [], obligation_ids: [], access_position: 0 };
    const colCand: PackCandidatePassage = { candidate_id: "R01__obs", root_id: "r-al-col", source_version: "v1", content_digest: "dig-col", intervals: [{ workspace_id: alExp.workspace_id, root_id: "r-al-col", source_version: "v1", content_digest: "dig-col", start_byte: 0, end_byte: 13 }], unlocked_component_ids: [], obligation_ids: [], access_position: 1 };
    const alRes = selectJointIntervalUnionPack({ candidates: [alCand, colCand], max_slots: 1, max_source_bytes: 12, incumbent_candidate_ids: ["R01"], task_context: { contract: contractFor({ kind: "exact_count" }), observations: [alObs1, alObsB, alObsC], difference_edges: [alDiff], exposures: [alExp], max_window_bytes: 20, max_windows_per_exposure: 2 }, meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 }) });
    expect(alRes.selected_candidate_ids).toEqual(["R01"]);
    let cCalls = 0;
    const cancRes = selectJointIntervalUnionPack({ candidates: [alCand], max_slots: 1, max_source_bytes: 100, incumbent_candidate_ids: ["R01"], task_context: { contract: contractFor({ kind: "exact_count" }), observations: [alObs1], exposures: [alExp], max_window_bytes: 20 }, meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 }), cancelled: () => { cCalls += 1; return cCalls >= 2; } });
    expect(cancRes.anytime_bounds?.stop_reason).toBe("cancelled");
    expect(cancRes.selected_candidate_ids).toEqual(["R01"]);

    const famExp = makeExp("r-fam7", "family 7 undated"), clubExp = makeExp("r-club7", "club 7 on 2023-05-10"), clubCat = catWith(clubExp, ["club 7", "2023-05-10"]);
    const famObs = admitObs(catWith(famExp, ["family 7"]), "fam7", "family 7", "true", ["7"]);
    const clubRes = admitGroundedObservation(clubCat, { observation_id: "club7", task_revision: "rev-plan", root_id: clubExp.root_id, source_version: clubExp.source_version, content_digest: clubExp.content_digest, mention_span_id: requireHostSpan(clubCat, "club 7").span_id, canonical_key: "club 7", compatibility_keys: ["7"], subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "interval", start_iso: "2023-05-10T00:00:00Z", end_iso: "2023-05-10T23:59:59Z", time_span_id: requireHostSpan(clubCat, "2023-05-10").span_id } });
    if (clubRes.status !== "admitted") throw new Error(clubRes.reason);
    const wContract: TaskContract = { ...contractFor({ kind: "exact_count" }), temporal_requirement: { kind: "within_window", start_iso: "2023-05-01T00:00:00Z", end_iso: "2023-05-31T23:59:59Z", interpretation_clock: "2023-05-31T23:59:59Z" } };
    expect(planTaskObservations({ contract: wContract, reduction: reduceTaskEvidence({ contract: wContract, observations: [famObs, clubRes.observation] }), observations: [famObs, clubRes.observation], exposures: [famExp, clubExp] }).gaps.some((g) => g.missing_distinction === "temporal_qualification")).toBe(true);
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

  it("enforces verify_proposal_operands numeric-token grounding, singular_instance, and strict effective_at_iso binding", () => {
    const expSameDay = makeExp("r-op-1", "Purchased 2 laptops for 300 EUR (1e3 budget) and 416 and 341 EUR", "del-op1", "R01");
    const expDated = { ...expSameDay, recorded_at: "2023-05-20T05:26:00Z" };
    const cat1 = catWith(expDated, ["Purchased 2 laptops", "300 EUR (1e3 budget)", "416 and 341 EUR"]);
    const wordSpanId = requireHostSpan(cat1, "Purchased 2 laptops").span_id;
    const budgetSpanId = requireHostSpan(cat1, "300 EUR (1e3 budget)").span_id;
    const numsSpanId = requireHostSpan(cat1, "416 and 341 EUR").span_id;

    // 1. Blocks word-only "bought" smuggling measure 440, blocks "3" splitting "300", and blocks hallucinated 440 without value_quote.
    expect(admitGroundedObservation(cat1, {
      observation_id: "op-smuggle-word", task_revision: "rev-op", root_id: expDated.root_id,
      source_version: expDated.source_version, content_digest: expDated.content_digest,
      mention_span_id: wordSpanId, value_quote: "Purchased",
      measure: { value: 440, unit: "EUR", kind: "extensive" },
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    }, { verify_proposal_operands: true })).toMatchObject({ status: "rejected", reason: "ungrounded_measure_operand" });

    expect(admitGroundedObservation(cat1, {
      observation_id: "op-split-3-300", task_revision: "rev-op", root_id: expDated.root_id,
      source_version: expDated.source_version, content_digest: expDated.content_digest,
      mention_span_id: budgetSpanId, value_quote: "3",
      measure: { value: 3, unit: "EUR", kind: "extensive" },
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    }, { verify_proposal_operands: true })).toMatchObject({ status: "rejected", reason: "ungrounded_measure_operand" });

    expect(admitGroundedObservation(cat1, {
      observation_id: "op-bad-num", task_revision: "rev-op", root_id: expDated.root_id,
      source_version: expDated.source_version, content_digest: expDated.content_digest,
      mention_span_id: numsSpanId, value_quote: "416 and 341 EUR",
      measure: { value: 440, unit: "EUR", kind: "extensive" },
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    }, { verify_proposal_operands: true })).toMatchObject({ status: "rejected", reason: "ungrounded_measure_operand" });

    expect(admitGroundedObservation(cat1, {
      observation_id: "op-bad-noquote", task_revision: "rev-op", root_id: expDated.root_id,
      source_version: expDated.source_version, content_digest: expDated.content_digest,
      mention_span_id: numsSpanId, measure: { value: 440, unit: "EUR", kind: "extensive" },
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    }, { verify_proposal_operands: true })).toMatchObject({ status: "rejected", reason: "ungrounded_measure_operand" });

    // 2. Accepts scientific notation "1e3" -> 1000, explicit numeric "2", and contradictory singular_instance rejection.
    const sciObs = admitGroundedObservation(cat1, {
      observation_id: "op-sci-1e3", task_revision: "rev-op", root_id: expDated.root_id,
      source_version: expDated.source_version, content_digest: expDated.content_digest,
      mention_span_id: budgetSpanId, value_quote: "1e3 budget",
      measure: { value: 1000, unit: "EUR", kind: "extensive" },
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "undated" }, effective_at_iso: "2023-05-20T23:59:59Z"
    }, { verify_proposal_operands: true });
    expect(sciObs.status).toBe("admitted");
    if (sciObs.status === "admitted") {
      // Undated same-day observation always binds effective_at_iso strictly to recorded_at (ignores fabricated intra-day clock).
      expect(sciObs.observation.effective_at_iso).toBe("2023-05-20T05:26:00Z");
    }

    expect(admitGroundedObservation(cat1, {
      observation_id: "op-singular-contradicted", task_revision: "rev-op", root_id: expDated.root_id,
      source_version: expDated.source_version, content_digest: expDated.content_digest,
      mention_span_id: budgetSpanId, value_quote: "300 EUR",
      measure: { value: 1, unit: "EUR", kind: "extensive", basis: "singular_instance" },
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    }, { verify_proposal_operands: true })).toMatchObject({ status: "rejected", reason: "ungrounded_measure_operand" });

    // 3. Singular instance without conflicting numerals passes and strips unanchored cross-day undated effective_at_iso.
    const expZh = { ...makeExp("r-op-zh", "买了电脑用于测试", "del-opzh", "R02"), recorded_at: "2023-05-20T09:28:00Z" };
    const catZh = catWith(expZh, ["买了电脑"]);
    const crossDayUndated = admitGroundedObservation(catZh, {
      observation_id: "op-cross-undated", task_revision: "rev-op", root_id: expZh.root_id,
      source_version: expZh.source_version, content_digest: expZh.content_digest,
      mention_span_id: requireHostSpan(catZh, "买了电脑").span_id, value_quote: "买了电脑",
      measure: { value: 1, unit: "laptop", kind: "extensive", basis: "singular_instance" },
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "undated" }, effective_at_iso: "2023-05-25T00:00:00Z"
    }, { verify_proposal_operands: true });
    expect(crossDayUndated.status).toBe("admitted");
    if (crossDayUndated.status === "admitted") {
      expect(crossDayUndated.observation.effective_at_iso).toBeUndefined();
    }

    // 4. Verified interval preserves in-interval effective_at_iso and strips out-of-interval effective_at_iso.
    const expInterval = { ...makeExp("r-op-int", "event on 2023-05-19 at 12:00 about laptops", "del-opint", "R03"), recorded_at: "2023-05-20T05:26:00Z" };
    const catInt = catWith(expInterval, ["about laptops", "2023-05-19 at 12:00", "2023-05-19"]);
    const anchored = admitGroundedObservation(catInt, {
      observation_id: "op-anchored-int", task_revision: "rev-op", root_id: expInterval.root_id,
      source_version: expInterval.source_version, content_digest: expInterval.content_digest,
      mention_span_id: requireHostSpan(catInt, "about laptops").span_id,
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2023-05-19T00:00:00Z", end_iso: "2023-05-19T23:59:59Z",
        time_span_id: requireHostSpan(catInt, "2023-05-19 at 12:00").span_id, caller_time_quote: "2023-05-19 at 12:00"
      },
      effective_at_iso: "2023-05-19T12:00:00Z"
    }, { verify_proposal_operands: true });
    expect(anchored.status).toBe("admitted");
    if (anchored.status === "admitted") {
      expect(anchored.observation.effective_at_iso).toBe("2023-05-19T12:00:00Z");
    }

    const outOfInterval = admitGroundedObservation(catInt, {
      observation_id: "op-out-of-int", task_revision: "rev-op", root_id: expInterval.root_id,
      source_version: expInterval.source_version, content_digest: expInterval.content_digest,
      mention_span_id: requireHostSpan(catInt, "about laptops").span_id,
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2023-05-19T00:00:00Z", end_iso: "2023-05-19T23:59:59Z",
        time_span_id: requireHostSpan(catInt, "2023-05-19").span_id, caller_time_quote: "2023-05-19"
      },
      effective_at_iso: "2023-05-25T12:00:00Z"
    }, { verify_proposal_operands: true });
    expect(outOfInterval.status).toBe("admitted");
    if (outOfInterval.status === "admitted") {
      expect(outOfInterval.observation.effective_at_iso).toBeUndefined();
    }

    // 5. P1 #1/#2 & P2 #3 hardening: singular_instance contradictions without value_quote / via preceding quantifier,
    // date-to-witness calendar/split checks, exact zero, attached unit suffixes, and alphanumeric IDs.
    expect(admitGroundedObservation(cat1, {
      observation_id: "op-singular-noquote-2", task_revision: "rev-op", root_id: expDated.root_id,
      source_version: expDated.source_version, content_digest: expDated.content_digest,
      mention_span_id: wordSpanId,
      measure: { value: 1, unit: "item", kind: "extensive", basis: "singular_instance" },
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    }, { verify_proposal_operands: true })).toMatchObject({ status: "rejected", reason: "ungrounded_measure_operand" });

    expect(admitGroundedObservation(cat1, {
      observation_id: "op-singular-preceded-2", task_revision: "rev-op", root_id: expDated.root_id,
      source_version: expDated.source_version, content_digest: expDated.content_digest,
      mention_span_id: wordSpanId, value_quote: "laptops",
      measure: { value: 1, unit: "item", kind: "extensive", basis: "singular_instance" },
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    }, { verify_proposal_operands: true })).toMatchObject({ status: "rejected", reason: "ungrounded_measure_operand" });

    expect(admitGroundedObservation(cat1, {
      observation_id: "op-singular-digitfree-quote", task_revision: "rev-op", root_id: expDated.root_id,
      source_version: expDated.source_version, content_digest: expDated.content_digest,
      mention_span_id: wordSpanId, value_quote: "Purchased",
      measure: { value: 1, unit: "item", kind: "extensive", basis: "singular_instance" },
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    }, { verify_proposal_operands: true })).toMatchObject({ status: "rejected", reason: "ungrounded_measure_operand" });

    const expMay = { ...makeExp("r-op-may", "On May 3, I bought a laptop; On May 30, I bought a mouse", "del-opmay", "R04"), recorded_at: "2024-05-03T12:00:00Z" };
    const catMay = catWith(expMay, ["On May 3, I bought a laptop", "On May 30, I bought a mouse"]);
    const may3Span = requireHostSpan(catMay, "On May 3, I bought a laptop");
    const may30Span = requireHostSpan(catMay, "On May 30, I bought a mouse");

    const admittedMay3 = admitGroundedObservation(catMay, {
      observation_id: "op-may3-singular-ok", task_revision: "rev-op", root_id: expMay.root_id,
      source_version: expMay.source_version, content_digest: expMay.content_digest,
      mention_span_id: may3Span.span_id,
      measure: { value: 1, unit: "item", kind: "extensive", basis: "singular_instance" },
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2024-05-03T00:00:00Z", end_iso: "2024-05-03T23:59:59Z",
        time_span_id: may3Span.span_id, caller_time_quote: "May 3"
      }
    }, { verify_proposal_operands: true });
    expect(admittedMay3.status).toBe("admitted");
    if (admittedMay3.status === "admitted") expect(admittedMay3.observation.temporal_reading.kind).toBe("interval");

    const mismatchDate = admitGroundedObservation(catMay, {
      observation_id: "op-may3-june9-downgrade", task_revision: "rev-op", root_id: expMay.root_id,
      source_version: expMay.source_version, content_digest: expMay.content_digest,
      mention_span_id: may3Span.span_id,
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2024-06-09T00:00:00Z", end_iso: "2024-06-09T23:59:59Z",
        time_span_id: may3Span.span_id, caller_time_quote: "May 3"
      },
      effective_at_iso: "2024-06-09T00:00:00Z"
    }, { verify_proposal_operands: true });
    expect(mismatchDate.status).toBe("admitted");
    if (mismatchDate.status === "admitted") {
      expect(mismatchDate.observation.temporal_reading.kind).toBe("undated");
      expect(mismatchDate.observation.effective_at_iso).toBeUndefined();
    }

    const splitMay30 = admitGroundedObservation(catMay, {
      observation_id: "op-may3-split-30", task_revision: "rev-op", root_id: expMay.root_id,
      source_version: expMay.source_version, content_digest: expMay.content_digest,
      mention_span_id: may30Span.span_id,
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2024-05-03T00:00:00Z", end_iso: "2024-05-03T23:59:59Z",
        time_span_id: may30Span.span_id, caller_time_quote: "May 3"
      }
    });
    expect(splitMay30.status).toBe("admitted");
    if (splitMay30.status === "admitted") expect(splitMay30.observation.temporal_reading.kind).toBe("undated");

    const nonTimeQuote = admitGroundedObservation(catMay, {
      observation_id: "op-bought-nondate", task_revision: "rev-op", root_id: expMay.root_id,
      source_version: expMay.source_version, content_digest: expMay.content_digest,
      mention_span_id: may3Span.span_id,
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2024-05-03T00:00:00Z", end_iso: "2024-05-03T23:59:59Z",
        time_span_id: may3Span.span_id, caller_time_quote: "bought"
      }
    });
    expect(nonTimeQuote.status).toBe("admitted");
    if (nonTimeQuote.status === "admitted") expect(nonTimeQuote.observation.temporal_reading.kind).toBe("undated");

    const expTok = makeExp("r-op-tok", "tiny 5e-10 delta; ran 5km in item-5 ref 3dd35ab", "del-optok", "R05");
    const catTok = catWith(expTok, ["tiny 5e-10 delta; ran 5km in item-5 ref 3dd35ab"]);
    const tokSpan = requireHostSpan(catTok, "tiny 5e-10 delta; ran 5km in item-5 ref 3dd35ab").span_id;

    expect(admitGroundedObservation(catTok, {
      observation_id: "op-zero-not-5e-10", task_revision: "rev-op", root_id: expTok.root_id,
      source_version: expTok.source_version, content_digest: expTok.content_digest,
      mention_span_id: tokSpan, value_quote: "5e-10",
      measure: { value: 0, unit: "delta", kind: "extensive" },
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    }, { verify_proposal_operands: true })).toMatchObject({ status: "rejected", reason: "ungrounded_measure_operand" });

    expect(admitGroundedObservation(catTok, {
      observation_id: "op-unit-5km", task_revision: "rev-op", root_id: expTok.root_id,
      source_version: expTok.source_version, content_digest: expTok.content_digest,
      mention_span_id: tokSpan, value_quote: "5km",
      measure: { value: 5, unit: "km", kind: "extensive" },
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    }, { verify_proposal_operands: true }).status).toBe("admitted");

    expect(admitGroundedObservation(catTok, {
      observation_id: "op-dashed-item-5", task_revision: "rev-op", root_id: expTok.root_id,
      source_version: expTok.source_version, content_digest: expTok.content_digest,
      mention_span_id: tokSpan, value_quote: "item-5",
      measure: { value: 5, unit: "item", kind: "extensive" },
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    }, { verify_proposal_operands: true }).status).toBe("admitted");

    expect(admitGroundedObservation(catTok, {
      observation_id: "op-id-3dd35ab", task_revision: "rev-op", root_id: expTok.root_id,
      source_version: expTok.source_version, content_digest: expTok.content_digest,
      mention_span_id: tokSpan, value_quote: "3dd35ab",
      measure: { value: 3, unit: "ref", kind: "extensive" },
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    }, { verify_proposal_operands: true })).toMatchObject({ status: "rejected", reason: "ungrounded_measure_operand" });

    // 6. Fuzzy multi-day relative quotes ("last week") under verify_proposal_operands:
    // 1-day interval downgrades to undated; multi-day week interval keeps interval but strips fabricated single-day effective_at_iso.
    const expLastWeek = { ...makeExp("r-op-lw", "Met client last week about contract", "del-oplw", "R06"), recorded_at: "2024-06-12T10:00:00Z" };
    const catLastWeek = catWith(expLastWeek, ["Met client last week about contract"]);
    const lwSpanId = requireHostSpan(catLastWeek, "Met client last week about contract").span_id;

    const singleDayFuzzy = admitGroundedObservation(catLastWeek, {
      observation_id: "op-lw-1day", task_revision: "rev-op", root_id: expLastWeek.root_id,
      source_version: expLastWeek.source_version, content_digest: expLastWeek.content_digest,
      mention_span_id: lwSpanId,
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2024-06-06T00:00:00Z", end_iso: "2024-06-06T23:59:59Z",
        time_span_id: lwSpanId, caller_time_quote: "last week"
      },
      effective_at_iso: "2024-06-06T00:00:00Z"
    }, { verify_proposal_operands: true });
    expect(singleDayFuzzy.status).toBe("admitted");
    if (singleDayFuzzy.status === "admitted") {
      expect(singleDayFuzzy.observation.temporal_reading.kind).toBe("undated");
      expect(singleDayFuzzy.observation.effective_at_iso).toBeUndefined();
    }

    const multiDayFuzzy = admitGroundedObservation(catLastWeek, {
      observation_id: "op-lw-multiday", task_revision: "rev-op", root_id: expLastWeek.root_id,
      source_version: expLastWeek.source_version, content_digest: expLastWeek.content_digest,
      mention_span_id: lwSpanId,
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2024-06-03T00:00:00Z", end_iso: "2024-06-09T23:59:59Z",
        time_span_id: lwSpanId, caller_time_quote: "last week"
      },
      effective_at_iso: "2024-06-06T00:00:00Z"
    }, { verify_proposal_operands: true });
    expect(multiDayFuzzy.status).toBe("admitted");
    if (multiDayFuzzy.status === "admitted") {
      expect(multiDayFuzzy.observation.temporal_reading.kind).toBe("interval");
      expect(multiDayFuzzy.observation.effective_at_iso).toBeUndefined();
    }

    // 2-day sub-slice of "last week" downgrades to undated; omitting caller_time_quote on fuzzy time_span still strips effective_at_iso.
    const twoDaySliceFuzzy = admitGroundedObservation(catLastWeek, {
      observation_id: "op-lw-2day-slice", task_revision: "rev-op", root_id: expLastWeek.root_id,
      source_version: expLastWeek.source_version, content_digest: expLastWeek.content_digest,
      mention_span_id: lwSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2024-06-06T00:00:00Z", end_iso: "2024-06-07T23:59:59Z",
        time_span_id: lwSpanId, caller_time_quote: "last week"
      }
    }, { verify_proposal_operands: true });
    if (twoDaySliceFuzzy.status === "admitted") expect(twoDaySliceFuzzy.observation.temporal_reading.kind).toBe("undated");

    const omittedQuoteFuzzy = admitGroundedObservation(catLastWeek, {
      observation_id: "op-lw-no-quote", task_revision: "rev-op", root_id: expLastWeek.root_id,
      source_version: expLastWeek.source_version, content_digest: expLastWeek.content_digest,
      mention_span_id: lwSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2024-06-03T00:00:00Z", end_iso: "2024-06-09T23:59:59Z",
        time_span_id: lwSpanId
      },
      effective_at_iso: "2024-06-06T00:00:00Z"
    }, { verify_proposal_operands: true });
    if (omittedQuoteFuzzy.status === "admitted") {
      expect(omittedQuoteFuzzy.observation.temporal_reading.kind).toBe("interval");
      expect(omittedQuoteFuzzy.observation.effective_at_iso).toBeUndefined();
    }

    // "yesterday" on June 12 rejects June 12 itself; "1000000000 days ago" safely downgrades without throwing RangeError.
    const expYesterday = { ...makeExp("r-op-yd", "Called Bob yesterday; archive 1000000000 days ago", "del-opyd", "R07"), recorded_at: "2024-06-12T10:00:00Z" };
    const catYesterday = catWith(expYesterday, ["Called Bob yesterday; archive 1000000000 days ago"]);
    const ydSpanId = requireHostSpan(catYesterday, "Called Bob yesterday; archive 1000000000 days ago").span_id;
    const wrongYesterday = admitGroundedObservation(catYesterday, {
      observation_id: "op-yd-same-day", task_revision: "rev-op", root_id: expYesterday.root_id,
      source_version: expYesterday.source_version, content_digest: expYesterday.content_digest,
      mention_span_id: ydSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2024-06-12T00:00:00Z", end_iso: "2024-06-12T23:59:59Z",
        time_span_id: ydSpanId, caller_time_quote: "yesterday"
      }
    }, { verify_proposal_operands: true });
    if (wrongYesterday.status === "admitted") expect(wrongYesterday.observation.temporal_reading.kind).toBe("undated");

    const hugeDaysAgo = admitGroundedObservation(catYesterday, {
      observation_id: "op-huge-ago", task_revision: "rev-op", root_id: expYesterday.root_id,
      source_version: expYesterday.source_version, content_digest: expYesterday.content_digest,
      mention_span_id: ydSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2024-06-11T00:00:00Z", end_iso: "2024-06-11T23:59:59Z",
        time_span_id: ydSpanId, caller_time_quote: "1000000000 days ago"
      }
    }, { verify_proposal_operands: true });
    if (hugeDaysAgo.status === "admitted") expect(hugeDaysAgo.observation.temporal_reading.kind).toBe("undated");

    // 7. Temporal-atom-only numeric exclusion ("2 laptops yesterday" still blocks singular_instance=1),
    // day-level 1-minute interval rejection, two-date range endpoint preservation, and grouped "1,000 days ago".
    const atomText = "I purchased 2 laptops yesterday for the team; between June 5 and June 12; filed 1,000 days ago";
    const expAtom = { ...makeExp("r-op-atom", atomText, "del-opatom", "R08"), recorded_at: "2024-06-12T10:00:00Z" };
    const catAtom = catWith(expAtom, [atomText]);
    const atomSpanId = requireHostSpan(catAtom, atomText).span_id;

    expect(admitGroundedObservation(catAtom, {
      observation_id: "op-2-laptops-yesterday", task_revision: "rev-op", root_id: expAtom.root_id,
      source_version: expAtom.source_version, content_digest: expAtom.content_digest,
      mention_span_id: atomSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2024-06-11T00:00:00Z", end_iso: "2024-06-11T23:59:59Z",
        time_span_id: atomSpanId, caller_time_quote: "2 laptops yesterday"
      },
      measure: { value: 1, unit: "laptop", kind: "extensive", basis: "singular_instance" }
    }, { verify_proposal_operands: true })).toMatchObject({ status: "rejected", reason: "ungrounded_measure_operand" });

    const oneMinuteYesterday = admitGroundedObservation(catAtom, {
      observation_id: "op-1min-yesterday", task_revision: "rev-op", root_id: expAtom.root_id,
      source_version: expAtom.source_version, content_digest: expAtom.content_digest,
      mention_span_id: atomSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2024-06-11T10:05:00Z", end_iso: "2024-06-11T10:06:00Z",
        time_span_id: atomSpanId, caller_time_quote: "yesterday"
      }
    }, { verify_proposal_operands: true });
    if (oneMinuteYesterday.status === "admitted") expect(oneMinuteYesterday.observation.temporal_reading.kind).toBe("undated");

    const collapsedRange = admitGroundedObservation(catAtom, {
      observation_id: "op-collapsed-june5-12", task_revision: "rev-op", root_id: expAtom.root_id,
      source_version: expAtom.source_version, content_digest: expAtom.content_digest,
      mention_span_id: atomSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2024-06-05T00:00:00Z", end_iso: "2024-06-05T23:59:59Z",
        time_span_id: atomSpanId, caller_time_quote: "between June 5 and June 12"
      }
    }, { verify_proposal_operands: true });
    if (collapsedRange.status === "admitted") expect(collapsedRange.observation.temporal_reading.kind).toBe("undated");

    const fullRange = admitGroundedObservation(catAtom, {
      observation_id: "op-full-june5-12", task_revision: "rev-op", root_id: expAtom.root_id,
      source_version: expAtom.source_version, content_digest: expAtom.content_digest,
      mention_span_id: atomSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2024-06-05T00:00:00Z", end_iso: "2024-06-12T23:59:59Z",
        time_span_id: atomSpanId, caller_time_quote: "between June 5 and June 12"
      }
    }, { verify_proposal_operands: true });
    if (fullRange.status === "admitted") expect(fullRange.observation.temporal_reading.kind).toBe("interval");

    const groupedThousandAgo = admitGroundedObservation(catAtom, {
      observation_id: "op-grouped-1000-days-ago", task_revision: "rev-op", root_id: expAtom.root_id,
      source_version: expAtom.source_version, content_digest: expAtom.content_digest,
      mention_span_id: atomSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2024-06-12T00:00:00Z", end_iso: "2024-06-12T23:59:59Z",
        time_span_id: atomSpanId, caller_time_quote: "1,000 days ago"
      }
    }, { verify_proposal_operands: true });
    if (groupedThousandAgo.status === "admitted") expect(groupedThousandAgo.observation.temporal_reading.kind).toBe("undated");

    // 8. Only winning temporal ranges are excluded ("June 5, I bought 2024 screws" keeps 2024 as quantity contradiction),
    // clock values are compared ("Yesterday at 12:00" rejects 03:00), and clipped range quotes ("June 5" from "between June 5 and June 12") downgrade.
    const screwText = "On June 5, I bought 2024 screws for the team; Yesterday at 12:00 we met; between June 5 and June 12";
    const expScrew = { ...makeExp("r-op-screw", screwText, "del-opscrew", "R09"), recorded_at: "2024-06-12T10:00:00Z" };
    const catScrew = catWith(expScrew, [screwText]);
    const screwSpanId = requireHostSpan(catScrew, screwText).span_id;

    expect(admitGroundedObservation(catScrew, {
      observation_id: "op-2024-screws", task_revision: "rev-op", root_id: expScrew.root_id,
      source_version: expScrew.source_version, content_digest: expScrew.content_digest,
      mention_span_id: screwSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2024-06-05T00:00:00Z", end_iso: "2024-06-05T23:59:59Z",
        time_span_id: screwSpanId, caller_time_quote: "June 5, I bought 2024 screws"
      },
      measure: { value: 1, unit: "screw", kind: "extensive", basis: "singular_instance" }
    }, { verify_proposal_operands: true })).toMatchObject({ status: "rejected", reason: "ungrounded_measure_operand" });

    const wrongClock = admitGroundedObservation(catScrew, {
      observation_id: "op-wrong-clock-03", task_revision: "rev-op", root_id: expScrew.root_id,
      source_version: expScrew.source_version, content_digest: expScrew.content_digest,
      mention_span_id: screwSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2024-06-11T03:00:00Z", end_iso: "2024-06-11T03:01:00Z",
        time_span_id: screwSpanId, caller_time_quote: "Yesterday at 12:00"
      }
    }, { verify_proposal_operands: true });
    if (wrongClock.status === "admitted") expect(wrongClock.observation.temporal_reading.kind).toBe("undated");

    const clippedQuoteRange = admitGroundedObservation(catScrew, {
      observation_id: "op-clipped-june5", task_revision: "rev-op", root_id: expScrew.root_id,
      source_version: expScrew.source_version, content_digest: expScrew.content_digest,
      mention_span_id: screwSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2024-06-05T00:00:00Z", end_iso: "2024-06-05T23:59:59Z",
        time_span_id: screwSpanId, caller_time_quote: "June 5"
      }
    });
    const clippedSubText = "Scheduled between June 5 and June 12 for review";
    const expClipped = { ...makeExp("r-op-clip", clippedSubText, "del-opclip", "R10"), recorded_at: "2024-06-12T10:00:00Z" };
    const catClipped = catWith(expClipped, [clippedSubText]);
    const clipSpanId = requireHostSpan(catClipped, clippedSubText).span_id;
    const clippedOnly = admitGroundedObservation(catClipped, {
      observation_id: "op-clipped-only", task_revision: "rev-op", root_id: expClipped.root_id,
      source_version: expClipped.source_version, content_digest: expClipped.content_digest,
      mention_span_id: clipSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2024-06-05T00:00:00Z", end_iso: "2024-06-05T23:59:59Z",
        time_span_id: clipSpanId, caller_time_quote: "June 5"
      }
    }, { verify_proposal_operands: true });
    expect(clippedQuoteRange.status).toBe("admitted");
    if (clippedOnly.status === "admitted") expect(clippedOnly.observation.temporal_reading.kind).toBe("undated");

    // 9. Colon clock "12:10 pm" never invents "10 pm" (22:00), partial endpoint quote "June 12" inside
    // "between June 5 and June 12, 2024" downgrades, and unsupported sub-day effective_at_iso inside 12:00-13:00 drops cleanly.
    const subClockText = "Yesterday at 12:10 pm; window from 12:00 to 13:00 on 2024-06-05; between June 5 and June 12, 2024";
    const expSubClock = { ...makeExp("r-op-subclk", subClockText, "del-opsubclk", "R11"), recorded_at: "2024-06-12T10:00:00Z" };
    const catSubClock = catWith(expSubClock, [subClockText]);
    const subClockSpanId = requireHostSpan(catSubClock, subClockText).span_id;

    const fakeTenPm = admitGroundedObservation(catSubClock, {
      observation_id: "op-fake-10pm", task_revision: "rev-op", root_id: expSubClock.root_id,
      source_version: expSubClock.source_version, content_digest: expSubClock.content_digest,
      mention_span_id: subClockSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2024-06-11T22:00:00Z", end_iso: "2024-06-11T22:00:59Z",
        time_span_id: subClockSpanId, caller_time_quote: "Yesterday at 12:10 pm"
      }
    }, { verify_proposal_operands: true });
    if (fakeTenPm.status === "admitted") expect(fakeTenPm.observation.temporal_reading.kind).toBe("undated");

    const partialEndpoint = admitGroundedObservation(catSubClock, {
      observation_id: "op-partial-june12", task_revision: "rev-op", root_id: expSubClock.root_id,
      source_version: expSubClock.source_version, content_digest: expSubClock.content_digest,
      mention_span_id: subClockSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2024-06-12T00:00:00Z", end_iso: "2024-06-12T23:59:59Z",
        time_span_id: subClockSpanId, caller_time_quote: "June 12"
      }
    }, { verify_proposal_operands: true });
    if (partialEndpoint.status === "admitted") expect(partialEndpoint.observation.temporal_reading.kind).toBe("undated");

    const midHourEff = admitGroundedObservation(catSubClock, {
      observation_id: "op-12-30-drop", task_revision: "rev-op", root_id: expSubClock.root_id,
      source_version: expSubClock.source_version, content_digest: expSubClock.content_digest,
      mention_span_id: subClockSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2024-06-05T12:00:00Z", end_iso: "2024-06-05T13:00:00Z",
        time_span_id: subClockSpanId, caller_time_quote: "from 12:00 to 13:00 on 2024-06-05"
      },
      effective_at_iso: "2024-06-05T12:30:00Z"
    }, { verify_proposal_operands: true });
    if (midHourEff.status === "admitted") {
      expect(midHourEff.observation.temporal_reading.kind).toBe("interval");
      expect(midHourEff.observation.effective_at_iso).toBeUndefined();
    }

    // 10. Clipped clock quote ("yesterday at 9:10" inside "yesterday at 9:10 pm") cannot flip PM to AM,
    // and shared-month range ("Scheduled June 5–12, 2024") rejects quoting "June 5" as a 1-day interval while admitting the full 8-day range.
    const pmAndSharedText = "We met yesterday at 9:10 pm and left early; Scheduled June 5–12, 2024 for launch";
    const expPmShared = { ...makeExp("r-op-pmsh", pmAndSharedText, "del-oppmsh", "R12"), recorded_at: "2024-06-12T10:00:00Z" };
    const catPmShared = catWith(expPmShared, [pmAndSharedText]);
    const pmSharedSpanId = requireHostSpan(catPmShared, pmAndSharedText).span_id;

    const clippedPmFlip = admitGroundedObservation(catPmShared, {
      observation_id: "op-clipped-pm-flip", task_revision: "rev-op", root_id: expPmShared.root_id,
      source_version: expPmShared.source_version, content_digest: expPmShared.content_digest,
      mention_span_id: pmSharedSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2024-06-11T09:10:00Z", end_iso: "2024-06-11T09:10:59Z",
        time_span_id: pmSharedSpanId, caller_time_quote: "yesterday at 9:10"
      }
    }, { verify_proposal_operands: true });
    if (clippedPmFlip.status === "admitted") expect(clippedPmFlip.observation.temporal_reading.kind).toBe("undated");

    const clippedSharedMonth = admitGroundedObservation(catPmShared, {
      observation_id: "op-clipped-shared-month", task_revision: "rev-op", root_id: expPmShared.root_id,
      source_version: expPmShared.source_version, content_digest: expPmShared.content_digest,
      mention_span_id: pmSharedSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2024-06-05T00:00:00Z", end_iso: "2024-06-05T23:59:59Z",
        time_span_id: pmSharedSpanId, caller_time_quote: "June 5"
      }
    }, { verify_proposal_operands: true });
    if (clippedSharedMonth.status === "admitted") expect(clippedSharedMonth.observation.temporal_reading.kind).toBe("undated");

    const fullSharedMonth = admitGroundedObservation(catPmShared, {
      observation_id: "op-full-shared-month", task_revision: "rev-op", root_id: expPmShared.root_id,
      source_version: expPmShared.source_version, content_digest: expPmShared.content_digest,
      mention_span_id: pmSharedSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2024-06-05T00:00:00Z", end_iso: "2024-06-12T23:59:59Z",
        time_span_id: pmSharedSpanId, caller_time_quote: "June 5–12, 2024"
      }
    }, { verify_proposal_operands: true });
    if (fullSharedMonth.status === "admitted") expect(fullSharedMonth.observation.temporal_reading.kind).toBe("interval");
  });
});
