import { expect, it, vi } from "vitest";
import {
  InformationIndexSchema, QueryViewSchema, SoulRecallPassageResponseSchema, SourceSemanticResourceLedger,
  indexEntryCacheKey, projectPassageRecallResponse, sourceIndexEntry, sourceRecallTarget,
  type ProjectPassageRecallOptions, type RecallTaskEvidenceContext, type SoulMemorySearchResponseWire, type TaskObservationSession
} from "@do-soul/alaya-protocol";
import {
  RecallService, advanceTaskObservationSession, capableRecallConsumerDeclaration, createTaskObservationSession, encodeIndexResults,
  encodeRecallPageResponse, verifyFinalRecallDelivery, type SourceTargetOpenPort
} from "@do-soul/alaya-core";
import { createDependencies, createTaskSurface } from "../../../../../packages/core/src/__tests__/recall/recall-service-test-fixtures.js";
import { admitObs, catWith, contractFor } from "../../../../../packages/core/src/__tests__/recall/observation/task-selector-fixtures.js";
import { verifyDecodedDeliveryWithPlan } from "../../../../../packages/core/src/recall/observation/delivery-receipt-verifier.js";
import {
  decodedDeliveryProgress, settleFinalObservationDelivery
} from "../../../../../packages/core/src/recall/observation/task-navigation-settlement.js";
import type { ConditionalFieldExecutionReceipt } from "../../../../../packages/core/src/recall/runtime/conditional-field-execution-receipt.js";
import { prepareFinalPassageResponse } from "../../mcp-memory/recall/recall-usage-recall-support.js";
import { createMcpMemoryToolHandler } from "../../mcp-memory/tool/tool-handler.js";
import { runOperation } from "../../runtime/recall-read-worker/dispatch.js";
import type { WorkerOperationPayload } from "../../runtime/recall-read-worker/operation-schemas.js";
import { prepareWorkerDelivery } from "../../runtime/recall-read-worker/prepared-delivery.js";
import { RECALL_READ_WORKER_PROTOCOL_VERSION } from "../../runtime/recall-read-worker/protocol.js";
import type { RecallReadWorkerRuntime } from "../../runtime/recall-read-worker/runtime.js";
import { createDeps } from "../mcp-memory/tool/mcp-memory-tool-handler-fixture.js";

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

function navigationFixture() {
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
    { ...attempted, resource_limited: true }, initial, [independentAction, tailAction], full,
    new SourceSemanticResourceLedger({ work_units: 500, memory_bytes: 32_768 })
  ));
  expect(verifiedSession.settled_action_keys).toEqual(["empty-action", "independent-action", "tail-action"]);
  return { frames, interpretationId, previews, rows, wire, withTail, enrichment, taskEvidence, verifiedSession, verifiedNavigationGains,
    rowBytes: rows.reduce((sum, row) => sum + row.budget_state.token_estimate, 0), independent, prefix, tail };
}

it("settles navigation gains at the delivered Core and Daemon boundaries", async () => {
  const { frames, interpretationId, previews, rows, enrichment, taskEvidence, verifiedSession, verifiedNavigationGains,
    rowBytes, independent } = navigationFixture();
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
        verifyFinalRecallDelivery({ payload, companionWire: companion, companionProjectionOptions: options,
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

  const clipped = prepare(rowBytes);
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
  let workerAck: WorkerOperationPayload<"conditionalField.acknowledge">["verified_delivery"];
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
          execution_receipt: workerReceipt, passage_enrichment: { [indexEntryCacheKey(frames.entries[0]!)]: { open_at: 200 } } };
      },
      acknowledge: async (...args) => { workerAck = args[6]; return workerReceipt; },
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
  expect(workerAck).toEqual({ task_delivery_receipt: serviceResult.execution_receipt?.task_delivery_receipt,
    verified_session: clipped.session });
});

it.each(["intact", "clipped", "refused"] as const)("settles the %s production MCP passage at ACK", async (surface) => {
  const { frames, interpretationId, previews, wire, withTail, enrichment, taskEvidence, verifiedSession, verifiedNavigationGains,
    rowBytes, independent, prefix, tail } = navigationFixture();
  const prepared = verifyFinalRecallDelivery({
    payload: projectPassageRecallResponse(wire, withTail), companionWire: wire, companionProjectionOptions: withTail,
    workspaceId: WORKSPACE, snapshotId: DIGEST, taskEvidence, verifiedSession, verifiedNavigationGains,
    maxEncodedBytes: ENCODED_BUDGET, maxTotalTokens: TOKEN_BUDGET, pageBudget: 2, providerCalls: 0
  });
  expect(prepared.status).toBe("fit");
  const preparedReceipt = prepared.receipt;
  const runtime = { closed: false } as RecallReadWorkerRuntime;
  const issue = vi.fn();
  const acknowledged: ConditionalFieldExecutionReceipt[] = [];
  const sendAck = (payload: WorkerOperationPayload<"conditionalField.acknowledge">) => runOperation(runtime, {
    protocol_version: RECALL_READ_WORKER_PROTOCOL_VERSION, id: 1, operation: "conditionalField.acknowledge",
    payload: structuredClone(payload)
  }) as Promise<ConditionalFieldExecutionReceipt>;
  let sentAck: WorkerOperationPayload<"conditionalField.acknowledge"> | undefined;
  let coreReceipt: ConditionalFieldExecutionReceipt | undefined;
  const service = new RecallService({
    ...createDependencies().dependencies, now: () => TIME,
    conditionalFieldPort: {
      recall: async (input) => {
        const workerReceipt: ConditionalFieldExecutionReceipt = {
          schema_version: 1, workspace_id: WORKSPACE, requested_budget: input.budget,
          compile_input: { source: "ordinary", text: input.query_text, snapshot_id: DIGEST,
            budget: input.budget, interpretation_clock: TIME,
            view: QueryViewSchema.parse({ schema_version: 1, requested_roles: ["requested"], delivery_budget: {
              max_total_tokens: surface === "clipped" ? rowBytes : TOKEN_BUDGET,
              max_encoded_bytes: surface === "refused" ? 120 : ENCODED_BUDGET
            } }) },
          query_id: frames.query_id, interpretation_id: interpretationId, snapshot_id: DIGEST,
          interpretation_clock: TIME, task_delivery_receipt: preparedReceipt,
          verified_session: verifiedSession, verified_navigation_gains: verifiedNavigationGains
        };
        const preparationId = prepareWorkerDelivery(runtime, { index: frames, execution_receipt: workerReceipt,
          delivery_id: "settlement", issue }, {});
        return structuredClone({ index: frames, previews: Object.fromEntries(previews), preparation_id: preparationId,
          issued_delivery_id: "settlement", execution_receipt: workerReceipt, passage_enrichment: enrichment });
      },
      acknowledge: async (preparationId, index, captured, _signal, passageEnrichment, passageProjection, verifiedDelivery) => {
        sentAck = { preparation_id: preparationId, issued_entry_ids: index.entries.map(indexEntryCacheKey),
          previews: Object.fromEntries(captured), passage_enrichment: passageEnrichment, passage_projection: passageProjection,
          verified_delivery: verifiedDelivery };
        if (surface === "clipped" && verifiedDelivery !== undefined) {
          await expect(sendAck({ ...sentAck, verified_delivery: { ...verifiedDelivery, task_delivery_receipt: {
            ...verifiedDelivery.task_delivery_receipt, request_digest: "unrelated-request"
          } } })).rejects.toThrow("differs from the prepared execution");
          expect(issue).not.toHaveBeenCalled();
        }
        const settlement = await sendAck(sentAck);
        acknowledged.push(settlement);
        return structuredClone(settlement);
      },
      discard: async (preparationId) => { await runOperation(runtime, {
        protocol_version: RECALL_READ_WORKER_PROTOCOL_VERSION, id: 2, operation: "conditionalField.discard",
        payload: { preparation_id: preparationId }
      }); }
    }
  });
  const deps = createDeps();
  const rootBodies = new Map([
    ["root-independent", independent],
    ["root-tail", `${prefix.padEnd(200, " ")}${tail}`]
  ]);
  const fieldSource: SourceTargetOpenPort = {
    isCurrentTarget: (workspaceId, target) => workspaceId === WORKSPACE && rootBodies.has(target.root_id),
    openCurrentSourceTarget: (workspaceId, target, byteLimit = 65_536, offset = 0, onRead) => {
      const full = workspaceId === WORKSPACE ? rootBodies.get(target.root_id) : undefined;
      if (full === undefined || target.root_kind !== "source_record" || target.source_version !== "1" || target.content_digest !== DIGEST) {
        return { status: "not_found" };
      }
      const buf = Buffer.from(full, "utf8");
      const end = Math.min(buf.length, offset + byteLimit);
      onRead?.({ nativeVisits: 1, bytesRead: end - offset, rowVisits: 1 });
      return {
        status: "ok",
        row: {
          kind: "source_record", workspace_id: WORKSPACE, root_id: target.root_id, revision: "1", digest: DIGEST,
          evidence_object_id: null, event_time: null, content: buf.subarray(offset, end).toString("utf8"),
          content_start: offset, content_end: end, content_complete: end === buf.length,
          original_complete: true, retained_extent: "body"
        }
      };
    }
  };
  const handler = createMcpMemoryToolHandler({ ...deps, now: () => TIME, fieldSource,
    recallService: { recall: async (input) => {
      const result = await service.recall(input);
      coreReceipt = result.execution_receipt;
      expect(coreReceipt?.verified_session).toEqual(verifiedSession);
      return result;
    } }
  });
  const result = await handler.call({
    toolName: "soul.recall",
    arguments: { ...capableRecallConsumerDeclaration(), query: "inventory", max_results: 2,
      response_view: "passage", result_kind_view: "source_only", task_evidence: taskEvidence },
    context: { workspaceId: WORKSPACE, runId: null, agentTarget: "codex", sessionId: "navigation-settlement" }
  });
  if (surface === "refused") {
    expect(result).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(acknowledged).toEqual([]);
    expect(issue).not.toHaveBeenCalled();
    expect(deps.trustStateRecorder.recordDelivery).not.toHaveBeenCalled();
    expect(coreReceipt?.verified_session).toEqual(verifiedSession);
    return;
  }
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  const page = SoulRecallPassageResponseSchema.parse(result.output);
  const clipped = surface === "clipped";
  expect(page.items[0]).toMatchObject(clipped
    ? { open_at: 200, fragments: [{ start_byte: 0 }] }
    : { fragments: [{ start_byte: 0 }, { start_byte: 200 }] });
  expect(page.task_delivery_receipt?.recoverable_observation_ids).toEqual(clipped ? ["obs-independent"] : ["obs-independent", "obs-tail"]);
  expect(page).not.toHaveProperty("verified_navigation_gains");
  expect(acknowledged).toHaveLength(1);
  expect(issue).toHaveBeenCalledTimes(1);
  expect(acknowledged[0]?.verified_session).toEqual(clipped ? {
    ...verifiedSession, settled_action_keys: ["empty-action", "independent-action"],
    zero_gain_action_keys: ["empty-action", "tail-action"],
    delivered_action_gains: [{ action_key: "independent-action", covered_bytes: Buffer.byteLength(independent), admitted_observations: 1 }]
  } : verifiedSession);
  expect(acknowledged[0]?.task_delivery_receipt).toEqual(page.task_delivery_receipt);
  expect(page.task_delivery_receipt?.resource_vector.open_actions_taken).toBe(3);
  expect(page.task_delivery_receipt?.resource_vector.work_units_spent).toBeGreaterThan(preparedReceipt.resource_vector.work_units_spent);
  expect(coreReceipt?.verified_session).toEqual(acknowledged[0]?.verified_session);
  expect(coreReceipt?.task_delivery_receipt).toEqual(page.task_delivery_receipt);
  if (clipped) {
    expect(await sendAck(sentAck!)).toEqual(acknowledged[0]);
    await expect(sendAck({ ...sentAck!, verified_delivery: { ...sentAck!.verified_delivery!, verified_session: verifiedSession } }))
      .rejects.toThrow("retry changed verified task delivery");
    await expect(sendAck({ ...sentAck!, verified_delivery: undefined })).rejects.toThrow("retry changed verified task delivery");
    expect(issue).toHaveBeenCalledTimes(1);
  }
});
