import { describe, expect, it } from "vitest";
import { TaskObservationSessionSchema, type TaskContract } from "@do-soul/alaya-protocol";
import {
  advanceTaskObservationSession, createTaskObservationSession, planTaskObservations, reduceTaskEvidence
} from "../../../index.js";
import { admitObs, catWith, contractFor, makeExp } from "./task-selector-fixtures.js";

describe("premise-goal observation planning", () => {
  it("alternates local and bridge reads and pivots after a zero-gain bridge", () => {
    const exposures = ["alpha", "bravo", "charlie"].map((term) => makeExp(term, `Evidence for ${term}.`));
    const contract: TaskContract = {
      ...contractFor({ kind: "open_qa" }), query_tokens: ["alpha", "bravo", "charlie"],
      premise_goals: [
        { goal_id: "known", required_bindings: { premise: "known" }, focus_tokens: ["already-seen"] },
        { goal_id: "first", required_bindings: { premise: "first" }, focus_tokens: ["aperture"] },
        { goal_id: "second", required_bindings: { premise: "second" }, focus_tokens: ["beacon"] },
        { goal_id: "third", required_bindings: { premise: "third" }, focus_tokens: ["corona"] }
      ]
    };
    const observations = [{
      ...admitObs(catWith(exposures[0]!, ["alpha"]), "known-obs", "alpha"),
      bindings: { premise: "known" }
    }];
    const reduction = reduceTaskEvidence({ contract, observations, exposures });
    const unread_spans = exposures.map(({ root_id, end_byte }) => ({ root_id, next_offset: end_byte }));
    let session = createTaskObservationSession({ total_budget: 10, max_steps: 6 });
    const expected = [
      ["open_at", "alpha", 1], ["bridge_recall", "aperture", 0], ["bridge_recall", "beacon", 0],
      ["open_at", "bravo", 1], ["bridge_recall", "corona", 0], ["open_at", "charlie", 1]
    ] as const;
    for (const [index, [kind, target, localSteps]] of expected.entries()) {
      const plan = planTaskObservations({ contract, reduction, observations, exposures, unread_spans, session });
      expect(plan.gaps.some((gap) => gap.legal_action.kind === "bridge_recall" &&
        gap.legal_action.bridge_tokens.includes("already-seen"))).toBe(false);
      const gap = plan.gaps[0]!;
      const action = gap.legal_action;
      expect(plan.execution_status).toBe("action_available");
      expect(action.kind).toBe(kind);
      expect(action.kind === "bridge_recall" ? action.query_hint : action.kind === "open_at" ? action.root_id : null).toBe(target);
      const step = {
        receipt_id: `receipt-${index}`, action_key: gap.action_key, cost: 1, outcome: "observed" as const,
        action_kind: action.kind, newly_covered_bytes: index === 1 ? 0 : 3, newly_admitted_count: 0
      };
      const advanced = advanceTaskObservationSession(session, step);
      expect(advanceTaskObservationSession(advanced, step)).toBe(advanced);
      session = TaskObservationSessionSchema.parse(advanced);
      expect(session.consecutive_local_steps).toBe(localSteps);
      expect(session.settled_action_keys.at(-1)).toBe(gap.action_key);
      if (index === 1) expect(session.zero_gain_action_keys).toEqual([gap.action_key]);
    }
    expect(session.remaining_steps).toBe(0);
  });

  it("synthesizes semi-join counterpart bridge probes for asymmetric join values", () => {
    const exp = makeExp("e1", "Actor alpha enjoys culinary baking.");
    const contract: TaskContract = {
      ...contractFor({ kind: "enumerate" }),
      premise_goals: [
        { goal_id: "g1", required_bindings: { actor: "alpha" }, join_vars: ["activity"] },
        { goal_id: "g2", required_bindings: { actor: "beta" }, join_vars: ["activity"] }
      ]
    };
    const obs1 = { ...admitObs(catWith(exp, ["culinary baking"]), "o-a1", "culinary baking"), bindings: { actor: "alpha", activity: "movies" } };
    const obs2 = { ...admitObs(catWith(exp, ["culinary baking"]), "o-b1", "culinary baking"), bindings: { actor: "beta", activity: "movies" } };
    const obs3 = { ...admitObs(catWith(exp, ["culinary baking"]), "o-a2", "culinary baking"), bindings: { actor: "alpha", activity: "culinary-baking" } };
    const observations = [obs1, obs2, obs3];
    const reduction = reduceTaskEvidence({ contract, observations, exposures: [exp] });
    const plan = planTaskObservations({ contract, reduction, observations, exposures: [exp] });
    expect(plan.gaps.some((g) => g.legal_action.kind === "bridge_recall" &&
      g.legal_action.bridge_tokens.includes("beta") && g.legal_action.bridge_tokens.includes("baking"))).toBe(true);
  });
});
