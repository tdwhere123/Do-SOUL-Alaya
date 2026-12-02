import { expect, it } from "vitest";
import {
  InformationIndexSchema, SourceSemanticResourceLedger, indexEntryCacheKey, projectPassageRecallResponse, sourceIndexEntry, sourceRecallTarget,
  type ProjectPassageRecallOptions, type RecallTaskEvidenceContext, type SoulMemorySearchResponseWire, type TaskObservationSession
} from "@do-soul/alaya-protocol";
import {
  RecallService, advanceTaskObservationSession, capableRecallConsumerDeclaration, createTaskObservationSession, encodeIndexResults,
  encodeRecallPageResponse, verifyFinalRecallDeliveryReceipt
} from "@do-soul/alaya-core";
import { createDependencies, createTaskSurface } from "../../../../../packages/core/src/__tests__/recall/recall-service-test-fixtures.js";
import { admitObs, catWith, contractFor } from "../../../../../packages/core/src/__tests__/recall/observation/task-selector-fixtures.js";
import { verifyDecodedDeliveryWithPlan } from "../../../../../packages/core/src/recall/observation/delivery-receipt-verifier.js";
import {
  decodedDeliveryProgress, settleFinalObservationDelivery
} from "../../../../../packages/core/src/recall/observation/task-navigation-settlement.js";
import type { ConditionalFieldExecutionReceipt } from "../../../../../packages/core/src/recall/runtime/conditional-field-execution-receipt.js";
import { prepareFinalPassageResponse } from "../../mcp-memory/recall/recall-usage-recall-support.js";

const WORKSPACE = "settlement-ws";
const TIME = "2026-06-01T12:00:00.000Z";
const DIGEST = `sha256:${"a".repeat(64)}`;
const ENCODED_BUDGET = 1_000_000;
const TOKEN_BUDGET = 4_096;
const DELIVERY = "delivery_settlement";
const FRAME = {
  workspace_id: WORKSPACE, request_digest: "settlement", snapshot_id: DIGEST, program_kind: "native_query",
  selector_mode: "produce_only" as const, candidate_count: 2, selected_roots: [],
  stage_timings_ms: { compile_ms: 0, acquire_ms: 0, observe_ms: 0, select_ms: 0, encode_ms: 0, verify_ms: 0, total_ms: 0 },
  resource_vector: { max_encoded_bytes: ENCODED_BUDGET, max_total_tokens: TOKEN_BUDGET, max_total_tokens_unit: "utf8_bytes" as const,
    page_budget: 2, work_units_spent: 0, memory_bytes_spent: 0, native_bytes_read: 0, provider_calls: 0, garden_enqueue: 0 as const,
    open_actions_taken: 0, wire_bytes: 0 }
};

function source(root_id: string, text: string) {
  const pin = { workspace_id: WORKSPACE, root_kind: "source_record" as const, root_id, source_version: "1",
    content_digest: DIGEST, evidence_object_id: null };
  return { ...sourceIndexEntry({ ...pin, association_milligrades: 1000, time_state: TIME }), target: sourceRecallTarget({
    ...pin,
    span: { content_start: 0, content_end: Buffer.byteLength(text), retained_extent: "body",
      content_complete: false, original_complete: true }
  }) };
}

function observe(root_id: string, observationId: string, text: string, start_byte: number) {
  return admitObs(catWith({
    workspace_id: WORKSPACE, root_id, source_version: "1", content_digest: DIGEST,
    start_byte, end_byte: start_byte + Buffer.byteLength(text), text
  }, [text]), observationId, text);
}

it("settles navigation gains at the delivered Core and Daemon boundaries", async () => {
  const prefix = "Inventory header";
  const independent = "Independent inventory source";
  const tail = "Inventory tail witness";
  const interpretationId = "i-settlement";
  const frames = InformationIndexSchema.parse({
    schema_version: 1, result_version: "ordinary-native-field.v16", query_id: "q-settlement", snapshot_id: DIGEST,
    interpretation_id: interpretationId, as_of: TIME, order_status: "complete", continuation: null,
    completeness: { schema_version: 1, logical_index: "complete", transport: "complete", payload: "complete",
      observed_coverage: "complete", representation: "complete" },
    representation: { schema_version: 1, policy: "construct_index_then_page_then_payload", identity_tie_break: "serialization",
      page_budget: 2, disclosure_codec: "literal" },
    entries: [source("root-tail", prefix), source("root-independent", independent)]
  });
  const [tailKey, independentKey] = frames.entries.map(indexEntryCacheKey);
  const previews = new Map([[tailKey!, prefix], [independentKey!, independent]]);
  const rows = encodeIndexResults(frames, previews, TOKEN_BUDGET, {});
  const wire = encodeRecallPageResponse({ delivery_id: DELIVERY, index: frames, results: rows,
    active_constraints: [], active_constraints_count: 0, active_constraints_completeness: "complete", degradation_reason: null });
  const initialWire = encodeRecallPageResponse({ delivery_id: DELIVERY, index: { ...frames, entries: frames.entries.slice(0, 1) },
    results: rows.slice(0, 1), active_constraints: [], active_constraints_count: 0,
    active_constraints_completeness: "complete", degradation_reason: null });
  const enrichment = { [tailKey!]: { open_at: 200, extra_fragments: [
    { start_byte: 200, end_byte: 200 + Buffer.byteLength(tail), text: tail }
  ] } };
  const withTail: ProjectPassageRecallOptions = { enrichmentByEntryKey: enrichment };
  const taskEvidence: RecallTaskEvidenceContext = {
    mode: "produce_only", contract: { ...contractFor({ kind: "open_qa" }), query_tokens: ["inventory"] },
    observations: [observe("root-independent", "obs-independent", independent, 0), observe("root-tail", "obs-tail", tail, 200)]
  };
  const verify = (candidate: SoulMemorySearchResponseWire, options?: ProjectPassageRecallOptions) =>
    decodedDeliveryProgress(verifyDecodedDeliveryWithPlan({ ...FRAME, wire: projectPassageRecallResponse(candidate, options),
      companion_wire: candidate, companion_projection_options: options, task_evidence: taskEvidence }));
  const initial = verify(initialWire), withIndependent = verify(wire), full = verify(wire, withTail);
  expect(initial?.observations.size).toBe(0);
  expect(withIndependent?.observations).toEqual(new Set(["obs-independent"]));
  expect(full?.observations).toEqual(new Set(["obs-independent", "obs-tail"]));
  const independentAction = { action_key: "independent-action", outcome: "observed" as const, progress: withIndependent, cost: 2 };
  const tailAction = { action_key: "tail-action", outcome: "observed" as const, progress: full, cost: 3 };
  const emptyAction = { action_key: "empty-action", outcome: "empty" as const, cost: 5 };
  const attempted = [independentAction, tailAction, emptyAction].reduce(advanceTaskObservationSession,
    createTaskObservationSession({ total_budget: 100, max_steps: 6 }));
  const { session: verifiedSession, proof: verifiedNavigationGains } = structuredClone(settleFinalObservationDelivery(
    attempted, initial, [independentAction, tailAction], full,
    new SourceSemanticResourceLedger({ work_units: 500, memory_bytes: 32_768 })
  ));
  expect(verifiedSession.settled_action_keys).toEqual(["empty-action", "independent-action", "tail-action"]);

  const policy = new RecallService(createDependencies().dependencies).buildDefaultPolicy("chat", "settlement", TIME);
  function prepare(maxTotalTokens: number) {
    let finalSession: TaskObservationSession | undefined;
    const prepared = prepareFinalPassageResponse({
      deliveryId: DELIVERY, encodedResults: rows, encodedIndex: frames,
      recallResult: { index: frames, candidates: [], active_constraints: [], active_constraints_count: 0,
        active_constraints_completeness: "complete", degradation_reason: null, passage_enrichment: enrichment,
        total_scanned: rows.length, coarse_filter_count: rows.length, fine_assessment_count: rows.length },
      explainabilityPartial: false, workspaceId: WORKSPACE, includeIssuedSpans: false,
      policyOverride: { ...policy, fine_assessment: { ...policy.fine_assessment,
        budgets: { ...policy.fine_assessment.budgets, max_total_tokens: maxTotalTokens } } },
      buildReceipt: (payload, companion, options) =>
        verifyFinalRecallDeliveryReceipt({ payload, companionWire: companion, companionProjectionOptions: options,
          workspaceId: WORKSPACE, snapshotId: DIGEST, taskEvidence, verifiedSession, verifiedNavigationGains,
          captureVerifiedSession: (session) => { finalSession = session; },
          maxEncodedBytes: ENCODED_BUDGET, maxTotalTokens, pageBudget: 2, providerCalls: null })
    });
    if (finalSession === undefined) throw new Error("expected final Daemon verification");
    return { ...prepared, session: finalSession };
  }

  const intact = prepare(TOKEN_BUDGET);
  expect(intact.passage.items[0]).toMatchObject({ fragments: [{ start_byte: 0 }, { start_byte: 200 }] });
  expect(intact.receipt?.recoverable_observation_ids).toEqual(["obs-independent", "obs-tail"]);
  expect(intact.session.settled_action_keys).toEqual(["empty-action", "independent-action", "tail-action"]);

  const clipped = prepare(rows.reduce((sum, row) => sum + row.budget_state.token_estimate, 0));
  expect(clipped.passage.items[0]).toMatchObject({ open_at: 200, fragments: [{ start_byte: 0 }] });
  expect(clipped.receipt?.recoverable_observation_ids).toEqual(["obs-independent"]);
  expect(clipped.receipt?.resource_vector.open_actions_taken).toBe(3);
  expect(clipped.session).toMatchObject({ spent_budget: 10, remaining_budget: 90, remaining_steps: 3,
    attempted_action_keys: ["independent-action", "tail-action", "empty-action"],
    settled_action_keys: ["empty-action", "independent-action"],
    zero_gain_action_keys: ["empty-action", "tail-action"],
    delivered_action_gains: [{ action_key: "independent-action", covered_bytes: Buffer.byteLength(independent), admitted_observations: 1 }]
  });

  let workerReceipt: ConditionalFieldExecutionReceipt | undefined;
  const service = new RecallService({
    ...createDependencies().dependencies, now: () => TIME,
    conditionalFieldPort: {
      recall: async (input) => {
        workerReceipt = structuredClone({
          schema_version: 1, workspace_id: WORKSPACE, requested_budget: input.budget,
          compile_input: { source: "ordinary", text: input.query_text, snapshot_id: DIGEST,
            budget: input.budget, interpretation_clock: TIME },
          query_id: frames.query_id, interpretation_id: interpretationId, snapshot_id: DIGEST, interpretation_clock: TIME,
          verified_session: verifiedSession, verified_navigation_gains: verifiedNavigationGains
        } satisfies ConditionalFieldExecutionReceipt);
        return { index: frames, previews: Object.fromEntries(previews), preparation_id: "navigation-prepare",
          execution_receipt: workerReceipt, passage_enrichment: { [tailKey!]: { open_at: 200 } } };
      },
      acknowledge: async () => workerReceipt,
      discard: async () => undefined
    }
  });
  const serviceResult = await service.recall({
    workspaceId: WORKSPACE, taskSurface: createTaskSurface(), strategy: "chat", queryText: "inventory",
    pageBudget: 2, result_kind_view: "source_only", response_view: "passage", task_evidence: taskEvidence,
    ...capableRecallConsumerDeclaration()
  });
  expect(serviceResult.execution_receipt?.task_delivery_receipt?.recoverable_observation_ids).toEqual(["obs-independent"]);
  expect(serviceResult.execution_receipt?.verified_session).toEqual(clipped.session);
});
