import { describe, expect, it } from "vitest";
import { CallerTaskEvidenceRequestSchema, SourceSemanticResourceLedger } from "@do-soul/alaya-protocol";
import { admitGroundedObservation, bindCallerTaskEvidence, planBridgePreflightWithBudget } from "../../../index.js";
import { catWith, makeExp } from "./task-selector-fixtures.js";

describe("bridge preflight budget metering", () => {
  it("charges the shared meter across subsets and stops cleanly on exhaustion while keeping prior queries", () => {
    const exp1 = makeExp("r-preflight-1", "I picked up an art cube at the market.", undefined, undefined, "ws-pre");
    const exp2 = makeExp("r-preflight-2", "Then I donated the art cube to the studio.", undefined, undefined, "ws-pre");
    const cat1 = catWith(exp1, ["art cube"]);
    const cat2 = catWith(exp2, ["art cube"]);
    const bound = bindCallerTaskEvidence(CallerTaskEvidenceRequestSchema.parse({
      mode: "select",
      max_observation_steps: 4,
      contract: {
        objective: { kind: "open_qa" },
        identity_sort: { kind: "entity" },
        subject_requirement: "attributed_match",
        premise_goals: [
          { goal_id: "g1", join_vars: ["referent"], predicate: "picked up" },
          { goal_id: "g2", join_vars: ["referent"], predicate: "donated" }
        ]
      }
    }), { queryText: "What happened to the art cube?" });

    const obs1 = admitGroundedObservation(cat1, {
      observation_id: "obs-pre-1",
      task_revision: bound.contract.task_revision,
      root_id: exp1.root_id,
      source_version: exp1.source_version,
      content_digest: exp1.content_digest,
      mention_span_id: cat1.spans[1]!.span_id,
      canonical_key: "art-cube",
      bindings: { actor: "caller", referent: "art_cube", entity: "art_cube" },
      goal_ids: ["g1"],
      subject_match: "true",
      category_match: "true",
      realization_state: "realized_historical",
      temporal_reading: { kind: "undated" }
    });
    const obs2 = admitGroundedObservation(cat2, {
      observation_id: "obs-pre-2",
      task_revision: bound.contract.task_revision,
      root_id: exp2.root_id,
      source_version: exp2.source_version,
      content_digest: exp2.content_digest,
      mention_span_id: cat2.spans[1]!.span_id,
      canonical_key: "art-cube",
      bindings: { actor: "caller", referent: "art_cube", entity: "art_cube" },
      goal_ids: ["g2"],
      subject_match: "true",
      category_match: "true",
      realization_state: "realized_historical",
      temporal_reading: { kind: "undated" }
    });
    if (obs1.status !== "admitted" || obs2.status !== "admitted") throw new Error("admission failed");

    const taskEvidence = { ...bound, observations: [obs1.observation, obs2.observation] };
    const fullMeter = new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 1_000_000 });
    const fullPlan = planBridgePreflightWithBudget(taskEvidence, { maxQueries: 8, meter: fullMeter });
    expect(fullPlan.exhausted).toBe(false);
    expect(fullPlan.remaining_subset_count).toBe(0);
    expect(fullPlan.work_units_spent).toBeGreaterThan(0);
    expect(fullPlan.memory_bytes_spent).toBeGreaterThan(0);
    expect(fullPlan.queries.length).toBeGreaterThan(0);

    // Tight meter allowing early subset(s) to finish before running out on a later subset
    const tightWork = Math.max(2, Math.floor(fullPlan.work_units_spent / 2));
    const tightMeter = new SourceSemanticResourceLedger({ work_units: tightWork, memory_bytes: 1_000_000 });
    const partialPlan = planBridgePreflightWithBudget(taskEvidence, { maxQueries: 8, meter: tightMeter });
    expect(partialPlan.exhausted).toBe(true);
    expect(partialPlan.remaining_subset_count).toBeGreaterThan(0);
    expect(partialPlan.work_units_spent).toBeLessThanOrEqual(tightWork);
    expect(partialPlan.queries.length).toBeGreaterThan(0);

    const noHintsCost = planBridgePreflightWithBudget({ ...bound, observations: [] }, { maxQueries: 8 });
    const withHintsCost = planBridgePreflightWithBudget({
      ...bound,
      observations: [],
      bridge_hints: [
        { query_hint: "studio visit", bridge_tokens: ["studio", "visit", "market"] },
        { query_hint: "receipt lookup", bridge_tokens: ["receipt", "price", "art"] }
      ]
    }, { maxQueries: 8 });
    expect(withHintsCost.work_units_spent).toBeGreaterThan(noHintsCost.work_units_spent);
    expect(withHintsCost.memory_bytes_spent).toBeGreaterThan(noHintsCost.memory_bytes_spent);
  });
});
