import { describe, expect, it } from "vitest";
import { callToolJson, withMcpClient } from "./public-issued-spans-mcp.test-support.js";
import { capableRecallConsumerDeclaration } from "@do-soul/alaya-core";
import {
  SoulOpenPointerResponseSchema, SoulRecallPassageResponseSchema,
  type CallerTaskEvidenceRequest, type SourceOpenTarget
} from "@do-soul/alaya-protocol";
import { withIndexedSources } from "./source-semantic-index-acquisition.test-support.js";

const projects = ["Amber", "Birch", "Cedar", "Dahlia"];
const sources = projects.map((project, i) => ({
  id: project, vector: [1, 0, 0],
  text: [
    `The ${project} ledger records ${42 + i} EUR.`,
    `The ${project} ledger was filed.`,
    "The clerk verified the invoice.",
    ...Array.from({ length: 48 + i * 5 }, (_, line) =>
      `Ledger note ${line} for ${project}, the balance was checked; the document was archived.`)
  ].join(" ")
}));
const recallArgs = {
  ...capableRecallConsumerDeclaration(), query: "Amber Birch Cedar Dahlia ledger EUR",
  scope_class: "project", response_view: "passage", max_results: 8
};
type TaskOverrides = Partial<CallerTaskEvidenceRequest>;

async function withProposalBatch(
  run: (task: CallerTaskEvidenceRequest, recall: (task: TaskOverrides) => Promise<unknown>,
    reject: (task: TaskOverrides, code: string) => Promise<void>, setSessionId: (next: string) => void) => Promise<void>
) {
  await withIndexedSources(sources, async (fixture) => {
    await withMcpClient(fixture, async (client, setSessionId) => {
      const slices = [];
      for (const source of sources) {
        const { root_kind, root_id, source_version, content_digest } = fixture.targets.find(({ source_id }) => source_id === source.id)!.target;
        const target: SourceOpenTarget = { root_kind, root_id, source_version, content_digest };
        const opened = await client.callTool({ name: "soul.open_pointer", arguments: {
          source_target: target, response_view: "full", include_issued_spans: true, byte_budget: Buffer.byteLength(source.text)
        } });
        expect(opened.isError, JSON.stringify(opened.content).slice(0, 500)).not.toBe(true);
        const spans = SoulOpenPointerResponseSchema.parse(
          (opened.structuredContent as { output: unknown }).output
        ).content.issued_spans!;
        expect(spans.length).toBeGreaterThan(140);
        const [mention, support, edgeSupport] = source.text.split(/(?<=\.) /u);
        slices.push({ target, mention: spans.find(({ text }) => text === mention)!,
          support: spans.find(({ text }) => text === support)!, edgeSupport: spans.find(({ text }) => text === edgeSupport)! });
      }
      const observations = slices.map(({ target, mention, support }, i) => ({
        source_target: target, observation_id: projects[i]!.toLowerCase(), mention_span_id: mention.span_id,
        supporting_span_ids: [support.span_id], caller_quote: mention.text, canonical_key: projects[i],
        subject_match: "true" as const, category_match: "true" as const, realization_state: "realized_current" as const,
        temporal_reading: { kind: "undated" as const },
        measure: { kind: "extensive" as const, value: 42 + i, unit: "EUR" }
      }));
      const task: CallerTaskEvidenceRequest = {
        mode: "select", contract: {
          contract_version: 1, task_revision: "caller-task-1",
          objective: { kind: "exact_count" }, identity_sort: { kind: "entity" },
          subject_requirement: "any",
          allowed_realization_states: ["realized_current", "realized_historical"],
          declared_scope: { domain_id: "recall-open", scope_kind: "open_corpus" }
        },
        max_observation_steps: 0, max_source_bytes: 65_536, max_delivery_bytes: 65_536,
        observation_proposals: [
          observations[0]!, observations[1]!,
          { ...observations[0]!, observation_id: "unquoted", caller_quote: "The ledger records four hundred EUR." },
          observations[2]!, observations[3]!
        ],
        equality_proposals: [{
          edge_id: "shared-clerk", left_observation_id: "amber", right_observation_id: "birch",
          supporting_span_ids: [slices[3]!.edgeSupport.span_id], epistemic_status: "conditional_hypothesis"
        }],
        difference_proposals: [{
          edge_id: "different-ledgers", left_observation_id: "cedar", right_observation_id: "birch",
          supporting_span_ids: [slices[3]!.edgeSupport.span_id], epistemic_status: "conditional_hypothesis"
        }]
      };
      await run(task, (overrides) => callToolJson(client, "soul.recall", { ...recallArgs, task_evidence: { ...task, ...overrides } }),
        async (overrides, code) => {
          const response = await client.callTool({ name: "soul.recall", arguments: {
            ...recallArgs, task_evidence: { ...task, ...overrides }
          } });
          expect(response.structuredContent).toMatchObject({ ok: false, error: { code } });
          expect(response.isError).toBe(true);
        }, setSessionId);
    });
  });
}

describe("MCP binding of referenced spans over SQLite and stdio", () => {
  it("finishes five interleaved nominations across four dense catalogs within the original allowances", async () => {
    await withProposalBatch(async (task, recall) => {
      const page = SoulRecallPassageResponseSchema.parse(await recall({}));
      const receipt = page.task_delivery_receipt!;
      expect(receipt).toMatchObject({ within_wire_budget: true, delivery_id: page.delivery_id,
        rejected_observation_proposals: [{ observation_id: "unquoted", reason: "quote_mismatch" }] });
      expect(receipt.recoverable_observation_ids).toEqual(expect.arrayContaining(["amber", "birch", "cedar", "dahlia"]));
      expect(receipt.recoverable_observation_ids).toHaveLength(4);
      expect(receipt.recoverable_edge_ids).toEqual(expect.arrayContaining(["shared-clerk", "different-ledgers"]));
      expect(receipt.edge_pins).toHaveLength(2);
      const { root_id, source_version, content_digest } = task.observation_proposals![4]!.source_target!;
      for (const edge of receipt.edge_pins!) {
        expect(edge.spans).toEqual([expect.objectContaining({ root_id, source_version, content_digest, start_byte: 63, end_byte: 94 })]);
      }
    });
  }, 30_000);

  it("rejects over-budget reads, wrong-slice proposals, and unknown explicit edge handles", async () => {
    await withProposalBatch(async (task, _, reject, setSessionId) => {
      await reject({ max_source_bytes: 64 }, "RESOURCE_EXHAUSTED");
      const [first, second] = task.observation_proposals!;
      await reject({ observation_proposals: [{ ...first!, mention_span_id: second!.mention_span_id },
        ...task.observation_proposals!.slice(1)] }, "VALIDATION");
      const [edge] = task.equality_proposals!;
      const forged = edge!.supporting_span_ids![0]!.replace(/_S\d+$/u, "_S99999");
      await reject({ equality_proposals: [{ ...edge!, supporting_span_ids: [forged] }] }, "VALIDATION");
      setSessionId("unrelated-session");
      await reject({}, "VALIDATION");
    });
  }, 30_000);
});
