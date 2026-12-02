import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { capableRecallConsumerDeclaration } from "@do-soul/alaya-core";
import { SoulRecallPassageResponseSchema, SourceSemanticResourceLedger } from "@do-soul/alaya-protocol";
import { callToolJson, withMcpClient } from "./public-issued-spans-mcp.test-support.js";
import { withIndexedSources } from "./source-semantic-index-acquisition.test-support.js";

const isolation = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary();
});
afterEach(() => {
  expect(isolation.violations).toEqual([]);
  vi.restoreAllMocks();
});
afterAll(() => isolation.restore());

describe("MCP task receipt verification work", () => {
  it("charges the base and issued-span final verification to the same request", async () => {
    await withIndexedSources([{ id: "src-pooled", text: "Annual inventory totals. Quarterly inventory costs.", vector: [1, 0, 0] }], async (fixture) => {
      const args = {
        ...capableRecallConsumerDeclaration(), query: "Annual inventory totals", scope_class: "project",
        response_view: "passage", max_results: 2, include_issued_spans: true,
        task_evidence: { mode: "select", contract: { objective: { kind: "exact_count" } } }
      };
      await withMcpClient(fixture, async (client) => {
        const charges = vi.spyOn(SourceSemanticResourceLedger.prototype, "charge");
        const result = await callToolJson(client, "soul.recall", args);
        const page = SoulRecallPassageResponseSchema.parse(result);
        const verification = charges.mock.calls.flatMap(([work, , phase], i) =>
          phase === "recall receipt verification" ? [{ work, meter: charges.mock.contexts[i] }] : []);
        const hostAttempts = verification.slice(-2);
        expect(hostAttempts).toHaveLength(2);
        expect(hostAttempts[0]?.meter).toBe(hostAttempts[1]?.meter);
        expect(hostAttempts.every(({ work }) => work > 0)).toBe(true);
        expect(page.items.some((item) => item.kind === "source_passage" &&
          item.fragments.some((fragment) => (fragment.issued_spans?.length ?? 0) > 0))).toBe(true);
        expect(page.task_delivery_receipt?.resource_vector.work_units_spent).toBeGreaterThan(
          hostAttempts.reduce((sum, { work }) => sum + work, 0));
        expect(page.task_delivery_receipt?.resource_vector.wire_bytes).toBe(Buffer.byteLength(JSON.stringify(page)));
      });

      let acknowledged = false;
      await withMcpClient(fixture, async (client) => {
        const refused = await client.callTool({ name: "soul.recall", arguments: args });
        expect(refused.isError).toBe(true);
        expect(refused.structuredContent).toMatchObject({ ok: false, error: { code: "RESOURCE_EXHAUSTED" } });
      }, (result) => {
        const receipt = result.execution_receipt!;
        return { ...result, execution_receipt: { ...receipt, requested_budget: {
          ...receipt.requested_budget, memory_bytes: receipt.actual!.retained_bytes_current
        } }, acknowledge_delivery: async (...args) => {
          acknowledged = true;
          await result.acknowledge_delivery?.(...args);
        } };
      });
      expect(acknowledged).toBe(false);
    });
  });
});
