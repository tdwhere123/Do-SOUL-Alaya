import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { capableRecallConsumerDeclaration, issuePublicSpansForSlice, spentRecallRequestWork } from "@do-soul/alaya-core";
import * as protocol from "@do-soul/alaya-protocol";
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
  it("keeps incurred final work private when a prepared Worker page cannot be finalized by the service", async () => {
    await withIndexedSources([{ id: "prepared-inventory", text: "Annual inventory totals.", vector: [1, 0, 0] }], async (fixture) => {
      const args = { ...capableRecallConsumerDeclaration(), query: "Annual inventory totals", scope_class: "project",
        response_view: "full", max_results: 1,
        task_evidence: { mode: "select", contract: { objective: { kind: "exact_count" } } } };
      let limited = true;
      let spentAtPort = 0;
      let discarded = 0;
      let privateRefusal: unknown;
      await withMcpClient(fixture, async (client, setSession) => {
        const refused = await client.callTool({ name: "soul.recall", arguments: args });
        expect(refused.structuredContent).toMatchObject({ ok: false, error: { code: "RESOURCE_EXHAUSTED" } });
        expect(refused.structuredContent).not.toHaveProperty("error.execution_receipt");
        expect(privateRefusal).toMatchObject({ details: {
          reason: "framing_interrupted", resource: "framing_work",
          execution_receipt: { actual: { request_work_units_spent: expect.any(Number) },
            admission_cost: { governance: { work_units: 40, memory_bytes: 1024, native_bytes: 1200 } } }
        } });
        const detail = (privateRefusal as { details: { execution_receipt: { actual: { request_work_units_spent: number } } } }).details;
        expect(detail.execution_receipt.actual.request_work_units_spent).toBeGreaterThan(spentAtPort);
        expect(discarded).toBe(1);
        limited = false;
        setSession("prepared-governance-funded");
        expect(await callToolJson(client, "soul.recall", args)).toMatchObject({
          task_delivery_receipt: { within_wire_budget: true }
        });
      }, undefined, (port) => ({ ...port,
        recall: async input => {
          const result = await port.recall(input);
          const receipt = result.execution_receipt!;
          expect(receipt.task_delivery_receipt?.within_wire_budget).toBe(true);
          if (!limited) return result;
          spentAtPort = input.budget.work_units - 20;
          return { ...result, execution_receipt: { ...receipt,
            actual: { ...receipt.actual!, request_work_units_spent: spentAtPort } } };
        },
        discard: async id => { discarded++; await port.discard!(id); }
      }), {
        adjustGovernance: result => ({ ...result, work: { native_visits: 40, bytes_read: 1200, retained_bytes: 1024 } }),
        observeRefusal: error => { privateRefusal = error; }
      });
    });
  });

  it.each(["work", "memory"] as const)("does not replenish governed %s in public MCP finalization", async resource => {
    await withIndexedSources([{ id: "governed-inventory", text: "Inventory totals.", vector: [1, 0, 0] }], async fixture => {
      const args = { ...capableRecallConsumerDeclaration(), query: "Inventory totals", scope_class: "project",
        response_view: "compact", max_results: 1,
        task_evidence: { mode: "select", contract: { objective: { kind: "exact_count" } } } };
      let limited = true;
      let acknowledged = 0;
      const wire = vi.spyOn(protocol.SoulMemorySearchResponseWireSchema, "parse");
      await withMcpClient(fixture, async (client, setSession) => {
        const refused = await client.callTool({ name: "soul.recall", arguments: args });
        expect(refused.structuredContent).toMatchObject({ ok: false, error: { code: "RESOURCE_EXHAUSTED" } });
        expect(wire).not.toHaveBeenCalled();
        expect(acknowledged).toBe(0);
        limited = false;
        setSession("governed-public-funded");
        expect(await callToolJson(client, "soul.recall", args)).toMatchObject({
          task_delivery_receipt: { within_wire_budget: true }
        });
        expect(wire).toHaveBeenCalled();
        expect(acknowledged).toBe(1);
      }, result => {
        wire.mockClear();
        const receipt = result.execution_receipt!;
        expect(receipt.effective_budget).toMatchObject({
          work_units: receipt.requested_budget.work_units - 180 - receipt.admission_cost!.proposal!.work_units,
          memory_bytes: receipt.requested_budget.memory_bytes - 32_000 - receipt.admission_cost!.proposal!.memory_bytes
        });
        const actual = receipt.actual!;
        return { ...result, execution_receipt: limited ? { ...receipt, actual: resource === "work"
          ? { ...actual, request_work_units_spent: receipt.effective_budget!.work_units }
          : { ...actual, retained_bytes_current: receipt.effective_budget!.memory_bytes }
        } : receipt, acknowledge_delivery: async (...args) => { acknowledged++; await result.acknowledge_delivery!(...args); } };
      }, undefined, {
        adjustGovernance: result => ({ ...result, work: { native_visits: 180, bytes_read: 32_000, retained_bytes: 32_000 } })
      });
    });
  });

  it.each(["work", "memory"] as const)("returns a recoverable refusal when only service verification runs out of %s", async (resource) => {
    await withIndexedSources([{ id: "src-service", text: "Annual inventory totals.", vector: [1, 0, 0] }], async (fixture) => {
      const args = {
        ...capableRecallConsumerDeclaration(), query: "Annual inventory totals", scope_class: "project",
        response_view: "full", max_results: 1,
        task_evidence: { mode: "select", contract: { objective: { kind: "exact_count" } } }
      };
      let discarded = 0;
      let acknowledged = 0;
      let preparations = 0;
      await withMcpClient(fixture, async (client) => {
        const result = await client.callTool({ name: "soul.recall", arguments: args });
        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({ ok: false, error: { code: "RESOURCE_EXHAUSTED" } });
      }, undefined, (port) => ({
        ...port,
        recall: async (input) => {
          const result = await port.recall(input);
          const execution = result.execution_receipt!;
          const actual = execution.actual!;
          preparations++;
          expect(execution.task_delivery_receipt?.within_wire_budget).toBe(true);
          const spent = spentRecallRequestWork(actual);
          return { ...result, execution_receipt: { ...execution, actual: resource === "memory"
            ? { ...actual, retained_bytes_current: input.budget.memory_bytes }
            : { ...actual, request_work_units_spent: input.budget.work_units,
              phases: { ...actual.phases, payload: { ...actual.phases.payload,
              budget_work: (actual.phases.payload.budget_work ?? 0) + input.budget.work_units - spent } } }
          } };
        },
        acknowledge: async (...args) => { acknowledged++; return port.acknowledge!(...args); },
        discard: async (id) => { discarded++; await port.discard!(id); }
      }));
      expect([preparations, acknowledged, discarded]).toEqual([1, 0, 1]);
    });
  });

  it("preserves deterministic overflow when fallback options produce the same envelope", async () => {
    await withIndexedSources([{ id: "src-overflow", text: "Annual inventory totals.", vector: [1, 0, 0] }], async (fixture) => {
      const args = {
        ...capableRecallConsumerDeclaration(), query: "Annual inventory totals", scope_class: "project",
        response_view: "passage", max_results: 1,
        task_evidence: { mode: "select", contract: { objective: { kind: "exact_count" } } }
      };
      let coreWork = 0;
      let measuredHostWork: number | undefined;
      let acknowledged = 0;
      await withMcpClient(fixture, async (client, setSession) => {
        const page = SoulRecallPassageResponseSchema.parse(await callToolJson(client, "soul.recall", args));
        measuredHostWork = page.task_delivery_receipt!.resource_vector.work_units_spent - coreWork;
        expect(measuredHostWork).toBeGreaterThan(0);
        setSession("public-measured-overflow");
        const refused = await client.callTool({ name: "soul.recall", arguments: args });
        expect(refused.structuredContent).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
        expect(acknowledged).toBe(1);
      }, (result) => {
        const execution = result.execution_receipt!;
        const view = execution.compile_input.view!;
        coreWork = execution.task_delivery_receipt!.resource_vector.work_units_spent;
        return { ...result, member_index: undefined, continuity_by_label: undefined, directory_attribution_by_label: undefined,
          passage_enrichment: undefined, execution_receipt: measuredHostWork === undefined ? execution : {
          ...execution, requested_budget: { ...execution.requested_budget, work_units: coreWork + measuredHostWork },
          compile_input: { ...execution.compile_input, view: { ...view, delivery_budget: { ...view.delivery_budget!, max_encoded_bytes: 1 } } }
        }, acknowledge_delivery: async (...args) => {
          acknowledged++;
          await result.acknowledge_delivery?.(...args);
        } };
      });
    });
  });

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
      const project = vi.spyOn(protocol, "projectPassageRecallResponse");
      await withMcpClient(fixture, async (client) => {
        const refused = await client.callTool({ name: "soul.recall", arguments: args });
        expect(refused.isError).toBe(true);
        expect(refused.structuredContent).toMatchObject({ ok: false, error: { code: "RESOURCE_EXHAUSTED" } });
      }, (result) => {
        project.mockClear();
        const receipt = result.execution_receipt!;
        return { ...result, execution_receipt: { ...receipt, requested_budget: {
          ...receipt.requested_budget, memory_bytes: receipt.actual!.retained_bytes_current
        } }, acknowledge_delivery: async (...args) => {
          acknowledged = true;
          await result.acknowledge_delivery?.(...args);
        } };
      });
      expect(acknowledged).toBe(false);
      expect(project).not.toHaveBeenCalled();
    });
  });

  it.each(["passage", "full"] as const)("admits catalog memory before issuing spans on a %s page", async (response_view) => {
    const text = Array.from({ length: 40 }, (_, index) => `Inventory totals line ${index}.`).join("\n");
    await withIndexedSources([{ id: "src-catalog", text, vector: [1, 0, 0] }], async (fixture) => {
      const args = {
        ...capableRecallConsumerDeclaration(), query: "Inventory totals", scope_class: "project",
        response_view, max_results: 1,
        task_evidence: { mode: "select", contract: { objective: { kind: "exact_count" } } }
      };
      const catalog = vi.spyOn(protocol.HostSpanCatalogSchema, "parse");
      const publicSpan = vi.spyOn(protocol.PublicIssuedSpanSchema, "parse");
      let hostHeadroom = response_view === "full" ? 9_000 : 12_000;
      let acknowledged = 0;
      await withMcpClient(fixture, async (client, setSession) => {
        const plain = await client.callTool({ name: "soul.recall", arguments: args });
        expect(plain.isError).toBeFalsy();
        expect(plain.structuredContent).toMatchObject({ ok: true, output: { task_delivery_receipt: { within_wire_budget: true } } });
        expect(acknowledged).toBe(1);
        setSession("public-spans-memory-refusal");
        const requested = await client.callTool({ name: "soul.recall", arguments: { ...args, include_issued_spans: true } });
        expect(requested.structuredContent).toMatchObject({ ok: false, error: { code: "RESOURCE_EXHAUSTED" } });
        expect(acknowledged).toBe(1);
        expect(publicSpan).not.toHaveBeenCalled();

        hostHeadroom = 48_000;
        setSession("public-spans-memory-funded");
        const funded = await callToolJson(client, "soul.recall", { ...args, include_issued_spans: true });
        expect(funded).toMatchObject({ task_delivery_receipt: { within_wire_budget: true } });
        expect(publicSpan).toHaveBeenCalled();
        expect(acknowledged).toBe(2);
      }, (result) => {
        const execution = result.execution_receipt!;
        catalog.mockClear();
        return { ...result, execution_receipt: { ...execution, requested_budget: {
          ...execution.requested_budget, memory_bytes: execution.actual!.retained_bytes_current + hostHeadroom
        } }, acknowledge_delivery: async (...args) => {
          acknowledged++;
          await result.acknowledge_delivery?.(...args);
        } };
      });
      expect(catalog).not.toHaveBeenCalled();
    });
  });

  it("admits the range plan and simultaneous public rows before parsing the first span", () => {
    const text = Array.from({ length: 40 }, (_, i) => `Inventory totals line ${i}.`).join("\n");
    const slice = { text, workspaceId: "workspace", rootId: "source", sourceVersion: "v1",
      contentDigest: `sha256:${"a".repeat(64)}`, startByte: 0, endByte: Buffer.byteLength(text) };
    const parse = vi.spyOn(protocol.PublicIssuedSpanSchema, "parse");
    const limited = new SourceSemanticResourceLedger({ work_units: 10_000, memory_bytes: 4_000 });
    expect(() => issuePublicSpansForSlice(slice, limited)).toThrow(protocol.SourceSemanticResourceExhausted);
    expect(parse).not.toHaveBeenCalled();
    expect(limited.spentWork).toBeGreaterThan(0);
    expect(limited.bytes).toBe(4_000);
    const funded = new SourceSemanticResourceLedger({ work_units: 10_000, memory_bytes: 32_000 });
    expect(issuePublicSpansForSlice(slice, funded)).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "exposure", abs_start: 0, abs_end: slice.endByte, text })
    ]));
    expect(parse).toHaveBeenCalled();
  });
});
