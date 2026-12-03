import { expect, it, vi } from "vitest";
import { issuePublicSpansForSlice } from "@do-soul/alaya-core";
import { runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";
import { packDeliveredPassagesForReader } from "../../../runs/qa/qa-session-passage-pack.js";

const workspaceId = "qa-continuity";
const digest = `sha256:${"1".repeat(64)}`;
const source = (rootId: string) => ({ kind: "source_evidence", root_kind: "source_record", root_id: rootId,
  workspace_id: workspaceId, source_version: "v1", content_digest: digest });
const fullPage = (rootId: string, text: string) => ({ results: [{
  object_id: rootId, object_kind: "source_evidence", payload_available: true, content_preview: text,
  target: { ...source(rootId), span: { content_start: 0, content_end: Buffer.byteLength(text), content_complete: true } }
}] });
function page(delivery_id: string, rootId: string, text: string, suffix = "") {
  const issued_spans = issuePublicSpansForSlice({
    workspaceId, rootId, sourceVersion: "v1", contentDigest: digest, startByte: 0, endByte: Buffer.byteLength(text), text
  }).map((span) => ({ ...span, span_id: span.span_id + suffix }));
  return { delivery_id, response_view: "passage", items: [{
    kind: "source_passage", label: "R01", target: source(rootId), payload_available: true,
    fragments: [{ text, start_byte: 0, end_byte: Buffer.byteLength(text), issued_spans }]
  }] };
}

it("retains a cited discovery span under count and character pressure and accounts for budget omissions", () => {
  const witness = "The porcelain exhibit moved to the west gallery.";
  const discoveryRecall = page("discovery", "witness", witness);
  const cited = discoveryRecall.items[0]!.fragments[0]!.issued_spans.at(-1)!.span_id;
  const packed = packDeliveredPassagesForReader({
    finalRecall: fullPage("lower-priority", "The picture frames were delivered on Tuesday."),
    initialRecall: fullPage("seed", "Older gallery notes discuss the opening reception."),
    discoveryRecall,
    protectedSpanIds: new Set([cited]),
    workspaceId, maxPackedPassages: 2, passageCharBudget: witness.length
  });
  expect(packed.passages.map((p) => p.content)).toEqual([witness]);
  expect(packed.tierByObjectId.get("witness")).toBe(0);
  expect(packed.droppedCount).toBe(2);
  expect(new Set(packed.droppedRootIds)).toEqual(new Set(["lower-priority", "seed"]));

  const uncited = packDeliveredPassagesForReader({
    finalRecall: page("final", "lower-priority", "The picture frames were delivered on Tuesday."),
    pointerResponses: [page("pointer", "unoffered-neighbor", "A continuation covers the gallery loading dock.")],
    bridgeResponses: [discoveryRecall], offeredSpanRanks: new Map([[cited, 0]]),
    workspaceId, maxPackedPassages: 1, passageCharBudget: witness.length
  });
  expect(uncited.passages.map((p) => p.content)).toEqual([witness]);
  expect(uncited.droppedCount).toBe(2);
});

it("opens a recording-window clue under the discovery page's own delivery ID before grounding", async () => {
  const question = "When did I visit the porcelain exhibit?";
  const text = "I visited the porcelain exhibit on Saturday.";
  const initial = { delivery_id: "initial", items: [], member_index: [{ label: "R32", line: "Unrelated plans", date: "2023-04-01" }] };
  const discovery = { delivery_id: "discovery", items: [], member_index: [{ label: "R32", line: "Porcelain exhibit plans", date: "2023-07-01" }] };
  const open = vi.fn(async () => ({
    target: source("exhibit"), content: { content: text, span: { content_start: 0, content_end: text.length, content_complete: true },
      issued_spans: page("opened", "exhibit", text).items[0]!.fragments[0]!.issued_spans }
  }));
  const chat = vi.fn(async (system: string, user: string) => {
    if (system.startsWith("Plan ")) return JSON.stringify({
      objective_kind: "open_qa", question_time_intervals: [{ start: "2023-06-30", end: "2023-07-02" }]
    });
    expect(user).toContain(text);
    return JSON.stringify({ evidence_notes: [{ ref: "C01", quote: "porcelain exhibit", stance: "supports" }] });
  });
  const nav = await runPublicQaNavigation({
    question, questionDate: "2023-07-03", workspaceId, chat, runOpenPointer: open,
    runRecall: async (args) => args.task_evidence === undefined ? initial : args.max_results === 24 ? discovery
      : { task_delivery_receipt: { semantic_status: "certified_complete" }, items: [] }
  });
  expect(open).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ delivery_id: "discovery", label: "R32" }));
  expect(nav.distilledPassages.some((passage) => passage.content === text)).toBe(true);
  expect(nav.stats.round2Skipped).toBe(true);
  expect(nav.stats.packedDroppedCount).toBe(0);
  expect(Object.values(nav.stats.timings).every((ms) => Number.isFinite(ms) && ms >= 0)).toBe(true);
  expect(nav.stats.timings.grounding2_ms).toBe(0);
});

it.each(["settled", "duplicate", "novel"] as const)("gates the second grounding on an unresolved obligation with new bytes (%s)", async (state) => {
  const seedText = "The porcelain gallery opens on Friday.";
  const initial = page("initial", "gallery", seedText);
  const branch = page("bridge", state === "duplicate" ? "gallery" : "studio",
    state === "duplicate" ? seedText : "The porcelain studio moved into the east wing.", "-renewed");
  const round1 = { ...page("round1", "gallery", seedText), task_delivery_receipt: {
    semantic_status: state === "settled" ? "certified_complete" : "partial_with_bounds",
    next_actions: [{ kind: "bridge_recall", query_hint: "porcelain studio", bridge_tokens: ["porcelain", "studio"] }],
    resource_vector: { open_actions_taken: 0 }
  } };
  const runRecall = vi.fn(async (args: Record<string, unknown>) => {
    if (args.query === "porcelain studio") return branch;
    if (args.task_evidence === undefined || args.max_results === 24) return initial;
    return round1;
  });
  const chat = vi.fn(async (system: string) => system.startsWith("Plan ") ? JSON.stringify({ objective_kind: "open_qa" })
    : JSON.stringify({ observations: [{ ref: "C01", entity_slug: "porcelain" }] }));
  const nav = await runPublicQaNavigation({
    question: "Which porcelain gallery did I visit?", questionDate: "2023-07-03", workspaceId, chat, runRecall,
    runOpenPointer: vi.fn(async () => undefined)
  });
  expect(nav.stats.round2Skipped).toBe(state !== "novel");
  expect(chat).toHaveBeenCalledTimes(state === "novel" ? 3 : 2);
  expect(runRecall.mock.calls.filter(([args]) => args.max_results === 20)).toHaveLength(state === "novel" ? 2 : 1);
  if (state === "settled") expect(runRecall.mock.calls.some(([args]) => args.query === "porcelain studio")).toBe(false);
});
