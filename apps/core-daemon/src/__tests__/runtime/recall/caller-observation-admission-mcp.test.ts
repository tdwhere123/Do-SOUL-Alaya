import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { capableRecallConsumerDeclaration } from "@do-soul/alaya-core";
import {
  SoulRecallPassageResponseSchema,
  type GroundedObservation,
  type TaskDeliveryReceipt
} from "@do-soul/alaya-protocol";
import { callToolJson, withMcpClient } from "./public-issued-spans-mcp.test-support.js";
import { WS, withIndexedSources } from "./source-semantic-index-acquisition.test-support.js";

const isolation = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary();
});
afterEach(() => {
  expect(isolation.violations).toEqual([]);
  vi.restoreAllMocks();
});
afterAll(() => isolation.restore());

describe("caller observation admission over MCP", () => {
  it("grounds legacy operands, handles replay, and removes ambiguous observation IDs before resolving edges", async () => {
    await withIndexedSources([
      { id: "caller-alpha", text: "Project Alpha compute spend is 42 EUR in the quarterly ledger.", vector: [1, 0, 0] },
      { id: "caller-beta", text: "Project Beta compute spend is 19 EUR in the quarterly ledger.", vector: [0.95, 0.05, 0] }
    ], async (fixture) => await withMcpClient(fixture, async (client) => {
      const args = { ...capableRecallConsumerDeclaration(), query: "compute spend quarterly ledger", response_view: "passage", max_results: 10 };
      const contract = { objective: { kind: "exact_count" }, identity_sort: { kind: "entity" } };
      const original = SoulRecallPassageResponseSchema.parse(await callToolJson(client, "soul.recall", { ...args, include_issued_spans: true }));
      const source = (project: string, id: string) => {
        const item = original.items.find((row) => row.kind === "source_passage" && row.fragments[0]?.text.includes(project));
        if (item?.kind !== "source_passage") throw new Error(`Missing passage for ${project}`);
        const span = item.fragments[0]?.issued_spans?.[0];
        const target = fixture.targets.find((row) => row.source_id === id)?.target;
        if (span === undefined || target === undefined) throw new Error(`Missing source handle for ${project}`);
        return { item, span, target };
      };
      const alpha = source("Project Alpha", "caller-alpha");
      const beta = source("Project Beta", "caller-beta");
      const receipt = async (task: Record<string, unknown>): Promise<TaskDeliveryReceipt | undefined> =>
        SoulRecallPassageResponseSchema.parse(await callToolJson(client, "soul.recall", {
          ...args, task_evidence: { contract, ...task }
        })).task_delivery_receipt;

      const { root_id, source_version, content_digest } = alpha.target;
      const full: GroundedObservation = {
        observation_id: "full-amount", workspace_id: WS, root_id, source_version, content_digest,
        mention_span: { ...alpha.span, workspace_id: WS, root_id, source_version, content_digest }, supporting_spans: [],
        verbatim_text: alpha.span.text, observation_kind: "instance_mention", compatibility_keys: [],
        subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" },
        measure: { value: 42, unit: "EUR", kind: "extensive" }
      };
      const wrongAmount = { ...full, observation_id: "wrong-amount", measure: { value: 24, unit: "EUR", kind: "extensive" } };
      expect(await receipt({ observations: [full, wrongAmount] })).toMatchObject({
        recoverable_observation_ids: ["full-amount"],
        rejected_observation_proposals: [{ observation_id: "wrong-amount", reason: "ungrounded_measure_operand" }]
      });

      const forgedText = full.mention_span.text.replace("42 EUR", "24 EUR");
      const forged = { ...wrongAmount, mention_span: { ...full.mention_span, text: forgedText }, verbatim_text: forgedText };
      const forgedCall = await client.callTool({ name: "soul.recall", arguments: {
        ...args, task_evidence: { contract, observations: [forged] }
      } });
      expect(forgedCall.structuredContent).toMatchObject({ ok: false, error: { code: "VALIDATION" } });

      const short = {
        observation_id: "full-amount", delivery_id: original.delivery_id, label: alpha.item.label,
        mention_span_id: alpha.span.span_id, value_quote: "42", measure: full.measure
      };
      expect(await receipt({
        observations: [full, { ...full, observation_id: "collision", bindings: { entity: "first" } }],
        observation_proposals: [
          short, { ...short, observation_id: "collision", bindings: { entity: "second" } },
          { ...short, observation_id: "depends-on-collision", supersedes_observation_id: "collision" },
          { ...short, observation_id: "wrong-quoted-amount", measure: wrongAmount.measure }
        ],
        equality_proposals: [{ edge_id: "ambiguous-endpoint", left_observation_id: "full-amount", right_observation_id: "collision" }]
      })).toMatchObject({
        recoverable_observation_ids: ["full-amount"], recoverable_edge_ids: [],
        rejected_observation_proposals: expect.arrayContaining([
          { observation_id: "collision", reason: "conflicting_observation_id" },
          { observation_id: "wrong-quoted-amount", reason: "ungrounded_measure_operand" },
          { observation_id: "depends-on-collision", reason: "rejected_observation_dependency" }
        ])
      });

      const alphaProposal = { ...short, observation_id: "alpha" };
      const betaProposal = {
        ...short, observation_id: "beta", label: beta.item.label, mention_span_id: beta.span.span_id,
        value_quote: "19", measure: { value: 19, unit: "EUR", kind: "extensive" }
      };
      expect(await receipt({
        observation_proposals: [alphaProposal, betaProposal,
          { ...alphaProposal, observation_id: "cross-catalog-id" }, { ...betaProposal, observation_id: "cross-catalog-id" }],
        difference_proposals: [
          { edge_id: "dependent-difference", left_observation_id: "cross-catalog-id", right_observation_id: "alpha" },
          { edge_id: "valid-difference", left_observation_id: "alpha", right_observation_id: "beta" }
        ]
      })).toMatchObject({
        recoverable_observation_ids: ["alpha", "beta"], recoverable_edge_ids: ["valid-difference"],
        rejected_observation_proposals: [{ observation_id: "cross-catalog-id", reason: "conflicting_observation_id" }]
      });
    }));
  });

  it("returns a recoverable public error when the worker runs out of framing work", async () => {
    await withIndexedSources([{ id: "src-admission", text: "Inventory evidence.", vector: [1, 0, 0] }], async (fixture) => {
      const worker = await fixture.openClient();
      const run = worker.conditionalFieldPort.recall.bind(worker.conditionalFieldPort);
      await withMcpClient({ ...fixture, openClient: async () => worker }, async (client) => {
        const args = { ...capableRecallConsumerDeclaration(), query: "Inventory evidence", scope_class: "project",
          max_results: 1, response_view: "passage", include_issued_spans: true };
        let failure: unknown;
        const limited = vi.spyOn(worker.conditionalFieldPort, "recall").mockImplementationOnce(async (input) => {
          try {
            return await run({ ...input, budget: { ...input.budget, work_units: 5, finalization_reserve: 0, min_envelope: 1 } });
          } catch (error) { failure = error; throw error; }
        });
        const rejected = await client.callTool({ name: "soul.recall", arguments: args });
        expect(failure).toMatchObject({ code: "CONFLICT", details: { reason: "framing_interrupted", resource: "framing_work" } });
        expect(rejected.structuredContent).toMatchObject({ ok: false, error: { code: "RESOURCE_EXHAUSTED" } });
        limited.mockRestore();
        const delivered = SoulRecallPassageResponseSchema.parse(await callToolJson(client, "soul.recall", args));
        expect(delivered.items.some((item) => item.kind === "source_passage" &&
          item.fragments.some((fragment) => fragment.text.includes("Inventory evidence.")))).toBe(true);
      });
    });
  });
});
