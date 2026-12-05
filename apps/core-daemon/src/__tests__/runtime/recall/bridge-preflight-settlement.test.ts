import { describe, expect, it } from "vitest";
import { CallerTaskEvidenceRequestSchema, unavailableSourceQueryPreparation } from "@do-soul/alaya-protocol";
import {
  admitGroundedObservation,
  bindCallerTaskEvidence,
  capableRecallConsumerDeclaration,
  issueHostSpanCatalog,
  runConditionalFieldRecallWithReceipt,
  snapshotIdFromPin,
  type ConditionalFieldRecallRequest
} from "@do-soul/alaya-core";
import { planInitialBridgePreflight } from "../../../runtime/recall/recall-read-worker-client.js";

describe("bridge preflight worker-client metering and Core ledger settlement", () => {
  it("settles bridge_preflight_cost once into DeliveryResourceVector without double-charging", () => {
    const ws = "ws-preflight-settle";
    const text = "I picked up an art cube at the market.";
    const digest = `sha256:${"a".repeat(64)}`;
    const exp = {
      workspace_id: ws,
      root_id: "r-art-1",
      source_version: "v1",
      content_digest: digest,
      start_byte: 0,
      end_byte: Buffer.byteLength(text, "utf8"),
      text
    };
    const cat = issueHostSpanCatalog(exp, { requested_subspans: [{ rel_start: 0, rel_end: exp.end_byte }] });
    const bound = bindCallerTaskEvidence(CallerTaskEvidenceRequestSchema.parse({
      mode: "select",
      max_observation_steps: 2,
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
    const obs = admitGroundedObservation(cat, {
      observation_id: "obs-1",
      task_revision: bound.contract.task_revision,
      root_id: exp.root_id,
      source_version: exp.source_version,
      content_digest: exp.content_digest,
      mention_span_id: cat.spans[0]!.span_id,
      canonical_key: "art-cube",
      bindings: { actor: "caller", referent: "art_cube", entity: "art_cube" },
      goal_ids: ["g1"],
      subject_match: "true",
      category_match: "true",
      realization_state: "realized_historical",
      temporal_reading: { kind: "undated" }
    });
    if (obs.status !== "admitted") throw new Error(obs.reason);
    const taskEvidence = { ...bound, observations: [obs.observation] };
    const budget = {
      schema_version: 1 as const,
      work_units: 200_000,
      memory_bytes: 2_000_000,
      page_budget: 4,
      finalization_reserve: 500,
      min_envelope: 2
    };

    const skipped = planInitialBridgePreflight({
      task_evidence: taskEvidence,
      budget: { ...budget, work_units: 65_536 + 500 + 10 }
    });
    expect(skipped.queries).toEqual([]);
    expect(skipped.cost).toBeUndefined();

    const preflight = planInitialBridgePreflight({ task_evidence: taskEvidence, budget });
    expect(preflight.queries).toContain("art cube donated");
    expect(preflight.cost).toBeDefined();
    expect(preflight.cost!.work_units_spent).toBeGreaterThan(0);
    expect(preflight.cost!.memory_bytes_spent).toBeGreaterThan(0);

    const baseReq: ConditionalFieldRecallRequest = {
      workspace_id: ws,
      query_text: "What happened to the art cube?",
      budget,
      snapshot_id: snapshotIdFromPin(ws, undefined),
      interpretation_clock: "2026-09-06T12:00:00.000Z",
      as_of: "2026-09-06T12:00:00.000Z",
      expires_at: "2099-01-01T00:00:00.000Z",
      lifetime_now: "2026-09-06T12:00:00.000Z",
      authorized_scopes: null,
      readers: {},
      task_evidence: { ...taskEvidence, max_observation_steps: 0 },
      ...capableRecallConsumerDeclaration()
    };
    const withoutPreflight = runConditionalFieldRecallWithReceipt(baseReq);
    const withPreflight = runConditionalFieldRecallWithReceipt({
      ...baseReq,
      prepared_query: {
        receipt: unavailableSourceQueryPreparation("embedding_preparation_unwired"),
        vector: { status: "unavailable", reason: "embedding_preparation_unwired" },
        bridge_preflight_cost: preflight.cost
      }
    });
    const baseVector = withoutPreflight.execution_receipt.task_delivery_receipt!.resource_vector;
    const meteredVector = withPreflight.execution_receipt.task_delivery_receipt!.resource_vector;
    expect(withPreflight.execution_receipt.actual?.phases.compile.budget_work).toBe(preflight.cost!.work_units_spent);
    expect(meteredVector.work_units_spent - baseVector.work_units_spent).toBe(preflight.cost!.work_units_spent);
    expect(meteredVector.memory_bytes_spent - baseVector.memory_bytes_spent).toBe(preflight.cost!.memory_bytes_spent);
  });
});
