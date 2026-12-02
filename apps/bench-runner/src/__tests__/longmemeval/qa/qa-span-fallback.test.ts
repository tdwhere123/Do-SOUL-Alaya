import { AlayaError } from "@do-soul/alaya-protocol";
import { describe, expect, it, vi } from "vitest";
import { compactPostMapDistilledPassages, resolveCandidateOrigin } from "../../../runs/qa/qa-navigator-pack.js";
import { runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";

const emptyPage = (deliveryId: string, query: string) => ({
  response_view: "passage",
  delivery_id: deliveryId,
  items: [{
    kind: "source_passage",
    rank: 1,
    label: "R01",
    payload_available: true,
    fragments: [{ start_byte: 0, end_byte: 12, text: `User: ${query}` }],
    coverage: { covered_intervals: [{ start_byte: 0, end_byte: 12 }], more_after: false, next_offset: null }
  }],
  directory: []
});

describe("QA span fallback", () => {
  it("retries recall without include_issued_spans on RESOURCE_EXHAUSTED and continues when a bridge query stays exhausted", async () => {
    const recallArgs: Record<string, unknown>[] = [];
    const pointerArgs: Record<string, unknown>[] = [];
    const runRecall = vi.fn(async (args: Record<string, unknown>) => {
      recallArgs.push(args);
      if (args.task_evidence !== undefined) return emptyPage("task", String(args.query));
      if (args.include_issued_spans === true) {
        throw new AlayaError("RESOURCE_EXHAUSTED", "framing_interrupted");
      }
      if (args.query === "exhausted-bridge") {
        throw new AlayaError("RESOURCE_EXHAUSTED", "still exhausted");
      }
      expect(args.include_issued_spans).not.toBe(true);
      expect(Number(args.max_results)).toBeLessThanOrEqual(16);
      return emptyPage("ok", String(args.query));
    });
    const nav = await runPublicQaNavigation({
      question: "What studio did I join?",
      questionDate: "2023-06-01T00:00:00.000Z",
      chat: vi.fn(async (_system: string, user: string) => {
        if (user.includes("Directory lines:")) {
          return JSON.stringify({
            question_time_intervals: [],
            bridge_queries: ["exhausted-bridge", "ok-bridge"],
            directory_labels: [],
            objective_kind: "open_qa"
          });
        }
        if (user.includes("Candidate spans:")) {
          return JSON.stringify({ observations: [], directory_refs: [], followup_queries: [] });
        }
        return JSON.stringify({ hits: [] });
      }),
      runRecall,
      runOpenPointer: vi.fn(async (args: Record<string, unknown>) => {
        pointerArgs.push(args);
        if (args.include_issued_spans === true) throw new AlayaError("RESOURCE_EXHAUSTED", "pointer framing");
        return {
          object_kind: "source_evidence",
          content: { content: "User: studio note", span: { content_start: 0, content_end: 16, content_complete: true } }
        };
      })
    });
    expect(nav.stats.plannerStatus).toBe("ok");
    expect(recallArgs.some((args) => args.include_issued_spans === true)).toBe(true);
    expect(recallArgs.some((args) => args.include_issued_spans !== true && args.query === "What studio did I join?")).toBe(true);
    expect(recallArgs.some((args) => args.query === "ok-bridge" && args.include_issued_spans !== true)).toBe(true);
    expect(nav.bridgeResponses.length).toBeGreaterThanOrEqual(1);
    for (const args of pointerArgs) {
      if (args.include_issued_spans === true) continue;
      expect(args.include_issued_spans).toBe(false);
    }
  });

  it("retries recall without include_issued_spans when optional span framing returns VALIDATION", async () => {
    const runRecall = vi.fn(async (args: Record<string, unknown>) => {
      if (args.task_evidence !== undefined) return emptyPage("task", String(args.query));
      if (args.include_issued_spans === true) throw new AlayaError("VALIDATION", "include_issued_spans framing");
      return emptyPage("ok", String(args.query));
    });
    const nav = await runPublicQaNavigation({
      question: "What is my city?",
      questionDate: "2023-06-01T00:00:00.000Z",
      chat: vi.fn(async (_system: string, user: string) => {
        if (user.includes("Directory lines:")) {
          return JSON.stringify({
            question_time_intervals: [], bridge_queries: [], directory_labels: [], objective_kind: "open_qa"
          });
        }
        if (user.includes("Candidate spans:")) return JSON.stringify({ observations: [] });
        return JSON.stringify({ hits: [] });
      }),
      runRecall,
      runOpenPointer: vi.fn(async () => ({}))
    });
    expect(nav.stats.plannerStatus).toBe("ok");
    expect(runRecall.mock.calls.some(([args]) => (args as { include_issued_spans?: boolean }).include_issued_spans !== true)).toBe(true);
  });

  it("compacts unquoted long Assistant turns before lower-tier distractor compaction and keeps BOUNDED_ORIGIN", () => {
    const unquoted = {
      objectId: "unquoted-essay",
      content: `User: short note.\nAssistant: ${"Z".repeat(800)}`,
      sourceRank: 1
    };
    const pads = Array.from({ length: 16 }, (_, i) => ({
      objectId: `quoted-${i}`,
      content: `User: Quoted filler fact ${i} ${"x".repeat(900)}`,
      sourceRank: 2 + i
    }));
    const raw = [unquoted, ...pads];
    expect(raw.reduce((sum, cand) => sum + cand.content.length, 0)).toBeGreaterThan(14_000);
    const compacted = compactPostMapDistilledPassages(
      raw,
      new Map(raw.map((cand) => [cand.objectId, 1 as const])),
      pads.map((cand, i) => ({ objectId: cand.objectId, quote: `Quoted filler fact ${i}`, candidate: cand })),
      22_000
    );
    expect(compacted[0]!.content).toContain("\n[...]\n");
    expect(compacted[0]!.content.length).toBeLessThan(unquoted.content.length);
    expect(resolveCandidateOrigin(compacted[0]!)).toBe(unquoted);
  });
});
