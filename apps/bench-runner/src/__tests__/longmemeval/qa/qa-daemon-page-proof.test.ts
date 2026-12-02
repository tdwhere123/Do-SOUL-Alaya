import { afterAll, assert, beforeAll, describe, expect, it, vi } from "vitest";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { SoulRecallPassageResponseSchema } from "@do-soul/alaya-protocol";
import { callMcpTool } from "../../../harness/daemon/runtime/daemon-mcp-support.js";
import { buildQaAnswerContextReceipt, selectReaderCalculationDisclosure } from "../../../runs/qa/qa-answer-context.js";
import { packDeliveredPassagesForReader } from "../../../runs/qa/qa-session-passage-pack.js";
import { collectCandidateSpanMenu, surfaceTokenSet } from "../../../runs/qa/qa-span-menu.js";
import { withSemanticChainDaemon } from "../../../runs/recall-measurement/contract.js";
import { ordinaryIndexedSnapshot, simulateIndexedQueryPreparation } from "../../runs/recall-measurement/ordinary-indexed-snapshot.test-support.js";

const isolation = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary();
});

describe("public passage evidence in the answer context", () => {
  let snap: Awaited<ReturnType<typeof ordinaryIndexedSnapshot>>;

  beforeAll(async () => {
    simulateIndexedQueryPreparation();
    snap = await ordinaryIndexedSnapshot(["Purchased 2 laptops last week for the team.", "I donated books to the shelter."]);
  }, 60_000);

  afterAll(() => {
    vi.restoreAllMocks();
    if (snap !== undefined) rmSync(snap.root, { recursive: true, force: true });
    isolation.restore();
    expect(isolation.violations).toEqual([]);
  });

  it("carries an open-scope threshold proof from an issued public passage to the reader that shows its bytes", async () => {
    await withSemanticChainDaemon(snap.config, join(snap.root, "daemon-page-threshold-proof"), async (daemon) => {
      const args = {
        query: "Did I purchase at least one laptop for the team?", max_results: 2,
        scope_class: "project", enumeration_policy: "native_query", result_kind_view: "source_only",
        response_view: "passage", include_issued_spans: true, protocol_version: 1, supports_source_evidence: true
      };
      const recall = async (options: Record<string, unknown>) =>
        SoulRecallPassageResponseSchema.parse(await callMcpTool(daemon.mcpClient, "soul.recall", options));
      const first = await recall(args);
      const menu = collectCandidateSpanMenu([first], [], surfaceTokenSet("purchased laptops team"));
      const purchase = menu.find((span) => span.text.includes("Purchased 2 laptops"));
      expect(purchase).toBeDefined();
      if (purchase === undefined) return;

      const final = await recall({ ...args, task_evidence: {
        mode: "select", max_observation_steps: 0,
        contract: { objective: { kind: "at_least_k", threshold_k: 1 }, identity_sort: { kind: "entity" } },
        observation_proposals: [{
          observation_id: "purchase", delivery_id: purchase.deliveryId, label: purchase.label,
          mention_span_id: purchase.spanId, exposure_start_byte: purchase.startByte, exposure_end_byte: purchase.endByte,
          canonical_key: "laptop", subject_match: "true", category_match: "true", realization_state: "realized_current"
        }]
      } });
      expect(final.task_delivery_receipt).toMatchObject({
        scope_status: "open", semantic_status: "certified_complete", recoverable_observation_ids: ["purchase"],
        task_answer_bounds: { min: 1, max: "unbounded", singleton_answer: "true" }
      });
      const { passages } = packDeliveredPassagesForReader({ finalRecall: final });
      const calculation = selectReaderCalculationDisclosure(final);
      const reader = buildQaAnswerContextReceipt(passages, { calculation });
      expect(reader.context).toContain("Purchased 2 laptops");
      expect(reader.calculationDisclosed).toBe(true);
      expect(reader.context).toMatch(/task_answer_bounds\.singleton_answer\s*=\s*true/u);

      const withoutPurchase = passages.filter((passage) => !passage.content.includes("Purchased 2 laptops"));
      const missing = buildQaAnswerContextReceipt(withoutPurchase, { calculation });
      expect(missing.context).not.toContain("task_answer_bounds.singleton_answer");
    });
  }, 60_000);

  it("retains the contract-guided bridge witness across one and two native actions under the one-slot public budget", async () => {
    const hours = "The Art Cube is open every Friday for electric kiln work.";
    const bulletin = "The Art Cube pottery facility bulletin. " + "Routine pottery room schedule detail. ".repeat(60) + hours;
    const sourceBytes = Buffer.from(`User: ${bulletin}`, "utf8");
    const hoursStart = sourceBytes.length - Buffer.byteLength(hours);
    const documents = [
      "On June 5, Elena sketched pottery at The Art Cube venue.",
      ...Array.from({ length: 24 }, (_, index) => `Routine studio note #${index + 1}: weekday open log.`),
      bulletin
    ];
    const snapshot = await ordinaryIndexedSnapshot(documents, {
      dates: documents.map((_, index) => index === 25 ? "2023/06/09 (Fri) 14:00" : "2023/06/05 (Mon) 10:00"),
      vectors: documents.map((_, index) => index === 25 ? [0, -1, 0] : [0, 1, 0])
    });
    try {
      await withSemanticChainDaemon(snapshot.config, join(snapshot.root, "daemon-native-bridge"), async (daemon) => {
        const request = {
          query: "What weekday is Elena's pottery venue open?", max_results: 1, scope_class: "project",
          enumeration_policy: "native_query", result_kind_view: "source_only", response_view: "passage",
          include_issued_spans: true, protocol_version: 1, supports_source_evidence: true
        };
        const contract = { objective: { kind: "open_qa" }, premise_goals: [
          { goal_id: "place", predicate: "Elena's pottery venue", join_vars: ["venue"], focus_tokens: ["pottery", "venue"] },
          { goal_id: "hours", predicate: "weekday the venue opens", join_vars: ["venue"], focus_tokens: ["weekday", "opens"] }
        ] };
        for (const steps of [1, 2]) {
          const page = SoulRecallPassageResponseSchema.parse(await callMcpTool(daemon.mcpClient, "soul.recall", {
            ...request, task_evidence: { mode: "select", max_observation_steps: steps, contract }
          }));
          expect(page.items).toHaveLength(1);
          const [source] = page.items;
          assert(source?.kind === "source_passage");
          for (const fragment of source.fragments) {
            expect(Buffer.from(fragment.text, "utf8")).toEqual(sourceBytes.subarray(fragment.start_byte, fragment.end_byte));
          }
          expect(source.coverage.covered_intervals.some((range) =>
            range.start_byte <= hoursStart && range.end_byte === sourceBytes.length)).toBe(true);
          expect(page.task_delivery_receipt).toMatchObject({ within_wire_budget: true, recoverable_observation_ids: [],
            resource_vector: { open_actions_taken: steps } });
        }
      });
    } finally {
      rmSync(snapshot.root, { recursive: true, force: true });
    }
  }, 60_000);
});
