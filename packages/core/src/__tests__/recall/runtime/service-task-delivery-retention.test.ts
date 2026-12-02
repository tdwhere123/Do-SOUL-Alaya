import { expect, it } from "vitest";
import { CONDITIONAL_FIELD_SCHEMA_VERSION, indexEntryCacheKey, type RecallTaskEvidenceContext } from "@do-soul/alaya-protocol";
import type { StorageDatabase } from "@do-soul/alaya-storage";
import { RecallService, capableRecallConsumerDeclaration } from "../../../index.js";
import { initializeTaskObservationSession } from "../../../recall/observation/task-observation-loop.js";
import { captureIndexPreviews, captureIndexSourceMetadata } from "../../../recall/runtime/recall-index-commit.js";
import { runConditionalFieldRecallWithReceipt } from "../../../recall/runtime/recall-service-runner.js";
import type { ConditionalFieldExecutionReceipt } from "../../../recall/runtime/conditional-field-execution-receipt.js";
import { resumeRecallFinalization } from "../../../recall/runtime/task-evidence-loop-verify.js";
import { createSourceBoundRecallFixture, createTaskSurface } from "../recall-service-test-fixtures.js";
import { NOW, WS } from "../conditional-field/vertical/source-slice.js";

it("holds the verified task delivery alongside the service result and carries its live footprint to the host", async () => {
  const databases: StorageDatabase[] = [];
  try {
    const fixture = await createSourceBoundRecallFixture(database => databases.push(database));
    await fixture.writeSource({ objectId: "f97fe99f-30d4-4853-80bd-9b44ef04e12b", content: "Inventory totals need this record." });
    const task: RecallTaskEvidenceContext = {
      mode: "select",
      contract: {
        contract_version: 1, task_revision: "service-retention", query_digest: "inventory",
        query_tokens: ["inventory"], objective: { kind: "exact_count" },
        subject_requirement: "any", temporal_requirement: { kind: "any" },
        allowed_realization_states: ["realized_current"],
        declared_scope: { domain_id: "inventory", scope_kind: "open_corpus" }
      },
      observations: []
    };
    const session = {
      ...initializeTaskObservationSession({ maxObservationSteps: 9, remainingWorkUnits: 9000, finalizationReserve: 8, cancelled: false }),
      settled_action_keys: Array.from({ length: 9 }, (_, index) => `open_at:${index}:${"record-coordinate".repeat(28)}`)
    };
    const sessionStringBytes = session.settled_action_keys.reduce((sum, key) => sum + 2 * key.length, 0);
    let headroom = 12_000;
    let prepaid: Pick<ConditionalFieldExecutionReceipt, "task_delivery_receipt" | "task_delivery_retained_bytes"> | undefined;
    let preparedBytes = 0;
    let discarded = 0;
    let acknowledged = 0;
    const service = new RecallService({
      ...fixture.dependencies,
      conditionalFieldPort: {
        recall: async input => {
          const prepared = runConditionalFieldRecallWithReceipt({ ...input, task_evidence: undefined,
            readers: fixture.dependencies.observerReaders! }, { issue: "defer" });
          preparedBytes = input.budget.memory_bytes - headroom;
          // A prepared execution can reuse the request's session. The service
          // takes ownership when that data is selected for the outgoing delivery.
          const receipt = prepared.execution_receipt;
          return {
            index: prepared.index, previews: Object.fromEntries(captureIndexPreviews(prepared.index, {}, WS)),
            source_metadata: captureIndexSourceMetadata(prepared.index),
            issued_delivery_id: prepared.delivery_id, preparation_id: "pending-service-retention",
            execution_receipt: { ...receipt, ...prepaid, verified_session: input.task_evidence === undefined ? undefined : session,
              actual: { ...receipt.actual!, retained_bytes_current: preparedBytes } }
          };
        },
        acknowledge: async () => { acknowledged++; },
        discard: async () => { discarded++; }
      }
    });
    const run = (taskEvidence?: RecallTaskEvidenceContext) => service.recall({
      workspaceId: WS, taskSurface: { ...createTaskSurface(), display_name: "Inventory totals" },
      strategy: "chat", queryText: "Inventory totals", pageBudget: 1, response_view: "full",
      policyOverride: service.buildDefaultPolicy("chat", "service-retention", NOW),
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000,
        page_budget: 1, finalization_reserve: 50, min_envelope: 5 },
      ...capableRecallConsumerDeclaration(), defer_delivery: true, task_evidence: taskEvidence
    });

    const withoutReceipt = await run();
    expect(withoutReceipt.index?.entries).toHaveLength(1);
    const serviceResultBytes = withoutReceipt.execution_receipt!.actual!.retained_bytes_current - preparedBytes;
    // The service result and one prepared preview-key slot both survive until acknowledgment.
    expect(serviceResultBytes).toBe(544 + 64 + 8);
    await withoutReceipt.discard_delivery?.();
    const refusal = run(task);
    await expect(refusal).rejects.toMatchObject({ details: {
      resource: "framing_memory", phase: "recall retained receipt and session",
      constraints: { memory: { required: expect.any(Number), available: expect.any(Number) } }
    } });
    await expect(refusal).rejects.toMatchObject({ details: { execution_receipt: { actual: { retained_bytes_current: preparedBytes } } } });
    expect([discarded, acknowledged]).toEqual([2, 0]);

    headroom = 24_000;
    const funded = await run(task);
    const receipt = funded.execution_receipt!;
    expect(receipt.task_delivery_receipt?.within_wire_budget).toBe(true);
    expect(receipt.verified_session).toBe(session);
    expect(receipt.task_delivery_retained_bytes).toBeGreaterThan(sessionStringBytes);
    expect(receipt.task_delivery_retained_bytes).toBeLessThan(12_000);
    expect(receipt.actual!.retained_bytes_current - preparedBytes).toBeGreaterThan(receipt.task_delivery_retained_bytes!);
    const { meter } = resumeRecallFinalization(receipt);
    expect(meter.bytes).toBe(headroom - (receipt.actual!.retained_bytes_current - preparedBytes));
    const delivered = funded.index!;
    await funded.acknowledge_delivery?.(delivered, new Map(delivered.entries.map((entry, index) =>
      [indexEntryCacheKey(entry), funded.candidates[index]!.content_preview])));
    expect([discarded, acknowledged]).toEqual([2, 1]);

    headroom = 12_000;
    prepaid = { task_delivery_receipt: receipt.task_delivery_receipt, task_delivery_retained_bytes: receipt.task_delivery_retained_bytes };
    const reused = await run(task);
    expect(reused.execution_receipt?.verified_session).toBe(session);
    expect(reused.execution_receipt?.actual?.retained_bytes_current).toBe(preparedBytes + serviceResultBytes);
    const beforeHandoff = resumeRecallFinalization(reused.execution_receipt).meter.bytes;
    const handoff = resumeRecallFinalization(reused.execution_receipt, undefined, { takeTaskPrior: true });
    expect(handoff.meter.bytes).toBeGreaterThan(beforeHandoff);
    expect(handoff.taskPrior?.request_digest).toBe(prepaid.task_delivery_receipt?.request_digest);
    expect(reused.execution_receipt?.task_delivery_receipt).toBeUndefined();
    await reused.discard_delivery?.();
  } finally {
    for (const db of databases) db.close();
  }
});
