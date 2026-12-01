import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const isolation = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary();
});

import { rmSync } from "node:fs";
import { join } from "node:path";
import { SoulRecallPassageResponseSchema } from "@do-soul/alaya-protocol";
import { callMcpTool } from "../../../harness/daemon/runtime/daemon-mcp-support.js";
import { collectCandidateSpanMenu, surfaceTokenSet } from "../../../runs/qa/qa-span-menu.js";
import { buildTaskEvidenceProposals } from "../../../runs/qa/qa-task-evidence-proposals.js";
import { withSemanticChainDaemon } from "../../../runs/recall-measurement/contract.js";
import { ordinaryIndexedSnapshot, simulateIndexedQueryPreparation } from "../../runs/recall-measurement/ordinary-indexed-snapshot.test-support.js";

describe("integrated caller-to-daemon proposal operand admission", () => {
  let snap: Awaited<ReturnType<typeof ordinaryIndexedSnapshot>>;

  beforeAll(async () => {
    simulateIndexedQueryPreparation();
    snap = await ordinaryIndexedSnapshot(
      [
        "I ran 5km this morning, walked .5 km to the cafe, and donated 1e3 USD to the shelter.",
        "Purchased 2 laptops last week for the team."
      ],
      { dates: ["2023/06/12 (Mon) 08:30", "2023/06/12 (Mon) 10:00"] }
    );
  }, 60_000);

  afterAll(() => {
    vi.restoreAllMocks();
    if (snap !== undefined) rmSync(snap.root, { recursive: true, force: true });
    isolation.restore();
    expect(isolation.violations).toEqual([]);
  });

  it("admits 5km and 1e3 end-to-end while stripping contradicted singular_instance and preserving multi-day last week", async () => {
    await withSemanticChainDaemon(snap.config, join(snap.root, "daemon-admission"), async (daemon) => {
      const baseArgs = {
        query: "5kmshelter donated 1e3 USD Purchased laptops last week",
        max_results: 24,
        scope_class: "project",
        enumeration_policy: "native_query",
        result_kind_view: "source_only",
        response_view: "passage",
        include_issued_spans: true,
        protocol_version: 1,
        supports_source_evidence: true
      };
      const initialRecall = await callMcpTool(daemon.mcpClient, "soul.recall", baseArgs);
      const focus = surfaceTokenSet("ran 5km donated 1e3 USD shelter Purchased laptops last week");
      const menu = collectCandidateSpanMenu([initialRecall], [], focus);
      const kmMenu = menu.find((m) => m.text.includes("5km") && m.text.includes("1e3"));
      const laptopMenu = menu.find((m) => m.text.includes("Purchased 2 laptops"));
      expect(kmMenu).toBeDefined();
      expect(laptopMenu).toBeDefined();

      const built = await buildTaskEvidenceProposals({
        question: "How far did I run, how much did I donate, and when did I purchase laptops?",
        questionDate: "2023-06-15T12:00:00Z",
        objective: { kind: "open_qa" },
        identitySort: { kind: "entity" },
        subjectRequirement: "attributed_match",
        priorQueries: ["5km 1e3 laptops"],
        menu,
        dirMenu: [],
        chat: async () => JSON.stringify({
          directory_refs: [],
          followup_queries: [],
          observations: [
            {
              ref: kmMenu!.ref,
              subject_match: "true",
              category_match: "true",
              realization_state: "realized_current",
              entity_slug: "morning-run",
              measure: { value: 5, unit: "km", kind: "extensive" },
              value_quote: "5km"
            },
            {
              ref: kmMenu!.ref,
              subject_match: "true",
              category_match: "true",
              realization_state: "realized_current",
              entity_slug: "cafe-walk",
              measure: { value: 0.5, unit: "km", kind: "extensive" },
              value_quote: ".5 km"
            },
            {
              ref: kmMenu!.ref,
              subject_match: "true",
              category_match: "true",
              realization_state: "realized_current",
              entity_slug: "shelter-donation",
              measure: { value: 1000, unit: "USD", kind: "extensive" },
              value_quote: "1e3 USD"
            },
            {
              ref: laptopMenu!.ref,
              subject_match: "true",
              category_match: "true",
              realization_state: "realized_current",
              entity_slug: "team-laptops",
              event_start_date: "2023-05-30",
              event_end_date: "2023-06-11",
              time_quote: "last week",
              measure: { value: 1, unit: "laptop", kind: "extensive", basis: "singular_instance" },
              value_quote: "Purchased"
            }
          ]
        })
      });

      expect(built.count).toBe(4);
      const laptopProp = built.request.observation_proposals?.find((p) => p.canonical_key === "team-laptops");
      expect(laptopProp?.measure).toBeUndefined();
      expect(laptopProp?.effective_at_iso).toBeUndefined();
      expect(laptopProp?.temporal_reading).toMatchObject({
        kind: "interval",
        start_iso: "2023-05-30T00:00:00.000Z",
        end_iso: "2023-06-11T23:59:59.999Z",
        caller_time_quote: "last week"
      });

      const finalRecall = SoulRecallPassageResponseSchema.parse(
        await callMcpTool(daemon.mcpClient, "soul.recall", {
          ...baseArgs,
          include_issued_spans: false,
          task_evidence: built.request
        })
      );
      expect(finalRecall.task_delivery_receipt?.recoverable_observation_ids).toEqual(["prop-1", "prop-2", "prop-3", "prop-4"]);
      const sums = finalRecall.task_delivery_receipt?.evidence_synthesis?.extensive_sums ?? [];
      expect(sums).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ unit: "km", total: 5.5 }),
          expect.objectContaining({ unit: "USD", total: 1000 })
        ])
      );
      const laptopComp = finalRecall.task_delivery_receipt?.evidence_synthesis?.confirmed_components?.find((c) => c.canonical_key === "team-laptops");
      expect(laptopComp?.resolved_interval).toMatchObject({
        start_iso: "2023-05-30T00:00:00.000Z",
        end_iso: "2023-06-11T23:59:59.999Z"
      });

      // Direct MCP proposal adversarial check: fake caller_time_quote="2" on "Purchased 2 laptops" cannot hide "2" from singular_instance=1.
      const adversarialRecall = SoulRecallPassageResponseSchema.parse(
        await callMcpTool(daemon.mcpClient, "soul.recall", {
          ...baseArgs,
          include_issued_spans: false,
          task_evidence: {
            mode: "select",
            contract: { objective: { kind: "open_qa" }, identity_sort: { kind: "entity" }, subject_requirement: "attributed_match" },
            observation_proposals: [
              {
                observation_id: "adv-fake-time-quote",
                delivery_id: laptopMenu!.deliveryId,
                label: laptopMenu!.label,
                mention_span_id: laptopMenu!.spanId,
                exposure_start_byte: laptopMenu!.startByte,
                exposure_end_byte: laptopMenu!.endByte,
                canonical_key: "fake-singular",
                subject_match: "true",
                category_match: "true",
                realization_state: "realized_current",
                temporal_reading: {
                  kind: "interval",
                  start_iso: "2023-06-06T00:00:00.000Z",
                  end_iso: "2023-06-06T23:59:59.999Z",
                  time_span_id: laptopMenu!.spanId,
                  caller_time_quote: "2"
                },
                measure: { value: 1, unit: "laptop", kind: "extensive", basis: "singular_instance" }
              }
            ]
          }
        })
      );
      expect(adversarialRecall.task_delivery_receipt?.recoverable_observation_ids ?? []).toEqual([]);
    });
  }, 60_000);
});
