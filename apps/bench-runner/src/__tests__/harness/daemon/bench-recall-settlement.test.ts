import { afterAll, expect, it, vi } from "vitest";
import { rmSync } from "node:fs";
import { join } from "node:path";
import type { ConditionalFieldExecutionReceipt } from "@do-soul/alaya-core";
import { CallerTaskEvidenceRequestSchema, SNAPSHOT_PIN_NATIVE_WORK } from "@do-soul/alaya-protocol";
import { withSemanticChainDaemon } from "../../../runs/recall-measurement/contract.js";
import { ordinaryIndexedSnapshot, simulateIndexedQueryPreparation } from "../../runs/recall-measurement/ordinary-indexed-snapshot.test-support.js";

const isolation = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary();
});
afterAll(() => { vi.restoreAllMocks(); isolation.restore(); expect(isolation.violations).toEqual([]); });

it("returns the actual cost of the acknowledged Worker page in the Bench receipt", async () => {
  simulateIndexedQueryPreparation();
  const snapshot = await ordinaryIndexedSnapshot(["The pottery workshop meets every Friday."]);
  try {
    await withSemanticChainDaemon(snapshot.config, join(snapshot.root, "bench-delivery"), async daemon => {
      const service = daemon.runtime.services.recallService;
      const implementation = Object.getPrototypeOf(service) as typeof service;
      const run = implementation.recall;
      let prepared: ConditionalFieldExecutionReceipt["actual"];
      let settled: ConditionalFieldExecutionReceipt | undefined;
      vi.spyOn(implementation, "recall").mockImplementation(async function (this: typeof service, input) {
        const result = await run.call(this, input);
        const acknowledge = result.acknowledge_delivery!;
        return { ...result, acknowledge_delivery: async (...args) => {
          prepared = result.execution_receipt!.actual;
          await acknowledge(...args);
          settled = result.execution_receipt;
        } };
      });
      const task_evidence = CallerTaskEvidenceRequestSchema.parse({ mode: "select", contract: { objective: { kind: "exact_count" } } });
      const page = await daemon.recall("When does the pottery workshop meet?", { task_evidence });
      expect(page.results.some(row => row.content_preview.includes("Friday"))).toBe(true);
      expect(page.task_delivery_receipt?.within_wire_budget).toBe(true);
      expect(page.execution_receipt.task_delivery_receipt).toEqual(page.task_delivery_receipt);
      expect(prepared?.native_visits).toBeGreaterThan(0);
      expect(settled?.actual?.native_visits).toBe(prepared!.native_visits + SNAPSHOT_PIN_NATIVE_WORK);
      expect(settled?.actual?.request_work_units_spent).toBe(prepared!.request_work_units_spent! + SNAPSHOT_PIN_NATIVE_WORK);
      expect(page.execution_receipt.actual).toEqual(settled!.actual);
      expect(page.execution_receipt.reserved_delivery_work).toBeUndefined();
      expect(page.execution_receipt).toMatchObject({ worker: expect.objectContaining({ native_visits: expect.any(Number) }) });
      expect(page.execution_receipt).not.toHaveProperty("verified_navigation_gains");
      expect(page.execution_receipt).not.toHaveProperty("task_delivery_retained_bytes");
    });
  } finally { rmSync(snapshot.root, { recursive: true, force: true }); }
}, 60_000);
