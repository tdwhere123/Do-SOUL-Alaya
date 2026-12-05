import { SourceSemanticResourceLedger, type RecallTaskEvidenceContext, type TaskDeliveryReceipt } from "@do-soul/alaya-protocol";
import { describe, expect, it } from "vitest";
import type { PoolSlot } from "../../../recall/runtime/task-pinned-hydration.js";
import { promoteDistinctiveAdjacency } from "../../../recall/runtime/task-distinction-matcher.js";
import { trialPreservesOrImprovesIncumbent } from "../../../recall/runtime/task-trial-marginal-objective.js";
import { verifyDecodedDeliveryEvidence } from "../../../recall/observation/delivery-receipt-verifier.js";
import { admitObs, catWith, contractFor, makeExp } from "../observation/task-selector-fixtures.js";

const observationIds = ["a", "b"];
const edgeIds = ["edge"];
const emptyReceipt = verifyDecodedDeliveryEvidence({
  wire: { delivery_id: "marginal", total_count: 0, results: [] },
  workspace_id: "ws-plan", request_digest: "marginal", snapshot_id: "snapshot",
  program_kind: "native_query", selector_mode: "select", candidate_count: 0, selected_roots: [],
  task_evidence: { mode: "select", contract: contractFor({ kind: "open_qa" }), observations: [] },
  stage_timings_ms: { compile_ms: 0, acquire_ms: 0, observe_ms: 0, select_ms: 0, encode_ms: 0, verify_ms: 0, total_ms: 0 },
  resource_vector: { max_encoded_bytes: 100_000, max_total_tokens: 2_000, max_total_tokens_unit: "utf8_bytes",
    page_budget: 8, work_units_spent: 0, memory_bytes_spent: 0, native_bytes_read: 0, provider_calls: 0,
    garden_enqueue: 0, open_actions_taken: 0 }
});
const incumbent: TaskDeliveryReceipt = {
  ...emptyReceipt,
  semantic_status: "partial_with_bounds", scope_status: "open",
  observed_count_bounds: { min: 1, max: 2, bound_status: "clique_lower_bound" }, recoverable_observation_ids: observationIds, recoverable_edge_ids: edgeIds
};

describe("decoded marginal objective", () => {
  it.each([
    { recoverable_observation_ids: ["a"] },
    { recoverable_edge_ids: [] },
    { observed_count_bounds: { ...incumbent.observed_count_bounds, min: 0 } },
    { recoverable_observation_ids: ["a", "b", "c"], recoverable_edge_ids: [] }
  ])("rejects unchanged-answer trials with weaker operands %j", (change) => {
    expect(trialPreservesOrImprovesIncumbent({ ...incumbent, ...change }, incumbent)).toBe(false);
  });

  it("retains strictly better decoded results and rejects the reverse trade", () => {
    const fewer = { ...incumbent, recoverable_observation_ids: ["a"] };
    const improvements = [
      { ...fewer, semantic_status: "certified_complete" as const },
      { ...fewer, scope_status: "exhausted_under_contract" as const },
      { ...fewer, observed_count_bounds: { ...fewer.observed_count_bounds, min: 2 } },
      { ...incumbent, recoverable_observation_ids: ["a", "b", "c"] }
    ];
    for (const better of improvements) expect(trialPreservesOrImprovesIncumbent(better, incumbent)).toBe(true);
    for (const better of improvements) {
      // Keep the operand counts equal to isolate certification, scope and bound loss.
      expect(trialPreservesOrImprovesIncumbent({ ...incumbent, recoverable_observation_ids: ["a"] }, better)).toBe(false);
    }
    expect(trialPreservesOrImprovesIncumbent(incumbent, incumbent)).toBe(true);
  });

  it("retains qualified revision identities and joined tuples even with unchanged counts", () => {
    const revisions = observationIds.map((observation_id) => ({
      observation_id, qualification: "true" as const, state_key: "city",
      state_value: "Taipei", effective_iso: "2026-01-01T00:00:00.000Z", measure: null, superseded: false
    }));
    const joined = { joined_bindings: [{ actor: "Ada", city: "Taipei" }, { actor: "Lin", city: "Taipei" }],
      goal_satisfaction: [], partial_bindings: [], goal_pair_day_delta: null, goal_pair_day_range: null };
    const baseline = emptyReceipt.evidence_synthesis;
    expect(baseline).toBeDefined();
    const synthesis = { ...baseline!, ordered_state_revisions: revisions, relational_join: joined };
    const verified = { ...incumbent, evidence_synthesis: synthesis };
    const withoutRevision = { ...verified, evidence_synthesis: { ...synthesis, ordered_state_revisions: revisions.slice(1) } };
    const withoutTuple = { ...verified, evidence_synthesis: {
      ...synthesis, relational_join: { ...joined, joined_bindings: [{ city: "Taipei", actor: "Ada" }] }
    } };
    expect(trialPreservesOrImprovesIncumbent(withoutRevision, verified)).toBe(false);
    expect(trialPreservesOrImprovesIncumbent(withoutTuple, verified)).toBe(false);
  });

  it("preserves weekday and edge identities when the enumeration bound is unchanged", () => {
    const monday = { ...incumbent, observed_count_bounds: { ...incumbent.observed_count_bounds, min: 1, max: 1 },
      task_answer_bounds: { min: 1, max: "unbounded" as const }, recoverable_observation_ids: ["monday"],
      recoverable_edge_ids: ["monday-witness"] };
    const friday = { ...monday, recoverable_observation_ids: ["friday"] };
    expect(trialPreservesOrImprovesIncumbent(friday, monday)).toBe(false);
    expect(trialPreservesOrImprovesIncumbent({ ...monday, recoverable_edge_ids: ["new-witness"] }, monday)).toBe(false);
    expect(trialPreservesOrImprovesIncumbent({ ...friday, recoverable_observation_ids: ["friday", "sunday"] }, monday)).toBe(false);
    expect(trialPreservesOrImprovesIncumbent({
      ...friday, observed_count_bounds: { ...friday.observed_count_bounds, min: 2, max: 2 }
    }, monday)).toBe(true);
    const wideIncumbent = { ...monday, observed_count_bounds: { ...monday.observed_count_bounds, max: 3 } };
    expect(trialPreservesOrImprovesIncumbent({
      ...friday, observed_count_bounds: { ...friday.observed_count_bounds, min: 2, max: 2 }
    }, wideIncumbent)).toBe(false);
  });

  it("promotes only distinct query and grounded-operand neighbors, keeping the anchored action root", () => {
    const exposure = makeExp("anchor", "Tamarind");
    const anchor = admitObs(catWith(exposure, ["Tamarind"]), "a", "Tamarind");
    const task: RecallTaskEvidenceContext = {
      mode: "select", contract: { ...contractFor({ kind: "open_qa" }), query_tokens: ["porcelain"] }, observations: [anchor]
    };
    const previews = {
      anchor: "Report", noise: "User: The deposit was sent", offer: "Porcelain glaze samples",
      operand: "Tamarind pieces", "offer-later": "Porcelain restocking", "operand-later": "Tamarind baskets",
      excess: "Porcelain inventory", other: "Unrelated inventory", pickup: "Pick up laundry", weather: "Rain in the afternoon"
    };
    const pool = new Map(Object.entries(previews).map(([root, preview]) => [root, { preview } as PoolSlot]));
    const meter = new SourceSemanticResourceLedger({ work_units: 1_000, memory_bytes: 10_000 });
    expect([...promoteDistinctiveAdjacency(task, "", pool, incumbent, new Set(), "anchor", Object.keys(previews).slice(1), meter)])
      .toEqual(["anchor", "offer", "operand", "offer-later", "operand-later"]);
  });
});
