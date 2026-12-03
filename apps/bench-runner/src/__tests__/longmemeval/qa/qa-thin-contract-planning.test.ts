import { issuePublicSpansForSlice } from "@do-soul/alaya-core";
import { describe, expect, it, vi } from "vitest";
import { runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";
import { collectCandidateSpanMenu, surfaceTokenSet } from "../../../runs/qa/qa-span-menu.js";
import { buildTaskEvidenceProposals } from "../../../runs/qa/qa-task-evidence-proposals.js";

const DIGEST = `sha256:${"a".repeat(64)}`;

function passagePage(deliveryId: string, text: string, extra?: Record<string, unknown>) {
  return {
    response_view: "passage", delivery_id: deliveryId,
    items: [{
      kind: "source_passage", rank: 1, label: "R01", payload_available: true,
      fragments: [{
        start_byte: 0, end_byte: text.length, text,
        issued_spans: issuePublicSpansForSlice({
          workspaceId: "ws-thin", rootId: deliveryId, sourceVersion: "v1", contentDigest: DIGEST,
          startByte: 0, endByte: text.length, text
        })
      }]
    }],
    ...extra
  };
}

describe("thin QA contract planning", () => {
  it("grounds a mismatched numeric value_quote onto the verbatim span token", async () => {
    const text = "I just finished a 416-page novel";
    const built = await buildTaskEvidenceProposals({
      question: "How long was the novel?",
      questionDate: "2023-06-20",
      objective: { kind: "open_qa" },
      menu: [{ ref: "C01", spanId: "sp_416", startByte: 0, endByte: text.length, deliveryId: "del-1", label: "R01", text }],
      chat: async () => JSON.stringify({
        observations: [{
          ref: "C01", subject_match: "true", category_match: "true",
          measure: { value: 416, unit: "pages", kind: "extensive" }, value_quote: "416 pages"
        }]
      })
    });
    expect(built.request.observation_proposals).toEqual([
      expect.objectContaining({ measure: { value: 416, unit: "pages", kind: "extensive" }, value_quote: "416" })
    ]);
  });

  it("round-robins distinct roots so a late root still enters the span menu", () => {
    const earlyItems = Array.from({ length: 14 }, (_, rootIdx) => ({
      kind: "source_passage", rank: rootIdx + 1, label: `R${String(rootIdx + 1).padStart(2, "0")}`, payload_available: true,
      fragments: [{
        start_byte: 0, end_byte: 400,
        text: "Visited gallery notes.",
        issued_spans: Array.from({ length: 5 }, (_, spanIdx) => ({
          span_id: `sp_early_${rootIdx}_${spanIdx}`,
          kind: "sentence",
          text: `Visited gallery number ${spanIdx + 1} in session ${rootIdx + 1} with the same guide.`
        }))
      }]
    }));
    const lateItem = {
      kind: "source_passage", rank: 15, label: "R15", payload_available: true,
      fragments: [{
        start_byte: 0, end_byte: 80,
        text: "User: recently started a yoga class on Wednesdays.",
        issued_spans: [{
          span_id: "sp_late_yoga",
          kind: "sentence",
          text: "User: recently started a yoga class on Wednesdays."
        }]
      }]
    };
    const menu = collectCandidateSpanMenu(
      [{ delivery_id: "del-diverse", items: [...earlyItems, lateItem] }],
      [],
      surfaceTokenSet("visited gallery yoga wednesdays")
    );
    expect(menu).toHaveLength(40);
    expect(menu.some((entry) => entry.label === "R15" && entry.text.includes("yoga class on Wednesdays"))).toBe(true);
  });

  it("omits executed Discovery bridge_hints and bounds Round-1/Round-2 observation steps", async () => {
    type TeCall = Readonly<{
      max_observation_steps?: number;
      bridge_hints?: unknown[];
      proposalCount: number;
    }>;
    const teCalls: TeCall[] = [];
    const nav = await runPublicQaNavigation({
      question: "Which studio fires kilns on Fridays?",
      questionDate: "2023-06-20T00:00:00.000Z",
      chat: vi.fn(async (_sys, user) => {
        if (user.includes("Directory lines:")) {
          return JSON.stringify({
            objective_kind: "open_qa",
            bridge_queries: ["studio kiln hours", "pottery friday"]
          });
        }
        return JSON.stringify({
          observations: [{ ref: "C01", subject_match: "true", category_match: "true", entity_slug: "studio" }]
        });
      }),
      runRecall: vi.fn(async (args) => {
        const te = args.task_evidence as {
          max_observation_steps?: number; bridge_hints?: unknown[]; observation_proposals?: unknown[];
        } | undefined;
        if (args.query === "North Hall") return passagePage("bridge", "User: Annex kiln schedule posted at North Hall.");
        if (te === undefined) return passagePage("init", "User: Elena visited a pottery studio.");
        const proposalCount = te.observation_proposals?.length ?? 0;
        teCalls.push({ max_observation_steps: te.max_observation_steps, bridge_hints: te.bridge_hints, proposalCount });
        if (proposalCount === 0) {
          return passagePage("discovery", "User: Elena visited a pottery studio.", {
            task_delivery_receipt: { semantic_status: "partial_with_bounds", scope_status: "open", next_actions: [] }
          });
        }
        if (teCalls.filter((call) => call.proposalCount > 0).length === 1) {
          return passagePage("round-1", "User: Elena sketched pottery at the studio.", {
            task_delivery_receipt: {
              delivery_id: "round-1", semantic_status: "partial_with_bounds", scope_status: "open",
              unresolved_residuals: [{ kind: "missing_join_counterpart", goal_id: "venue", bound_value: "kiln" }],
              next_actions: [{ kind: "bridge_recall", bridge_tokens: ["North", "Hall"], query_hint: "North Hall" }]
            }
          });
        }
        return passagePage("round-2", "User: Kiln fires Friday.", {
          task_delivery_receipt: { semantic_status: "certified_complete", scope_status: "exhausted_under_contract" }
        });
      }),
      runOpenPointer: vi.fn(async () => ({}))
    });

    const discovery = teCalls.find((call) => call.proposalCount === 0);
    expect(discovery?.max_observation_steps).toBe(9);
    expect(discovery?.bridge_hints?.length).toBeGreaterThan(0);

    const proposalRounds = teCalls.filter((call) => call.proposalCount > 0);
    expect(proposalRounds[0]?.max_observation_steps).toBe(4);
    expect(proposalRounds[0]?.bridge_hints ?? []).toEqual([]);
    expect(proposalRounds[1]?.max_observation_steps).toBe(2);
    expect(proposalRounds[1]?.bridge_hints ?? []).toEqual([]);
    expect(nav.stats.admittedProposalsSent).toBeGreaterThan(0);
  });
});
