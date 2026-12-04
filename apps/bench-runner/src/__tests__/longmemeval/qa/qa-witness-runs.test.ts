import { afterEach, expect, it, vi } from "vitest";
import { buildQaAnswerContextReceipt, packQaPassagesWithinBudget } from "../../../runs/qa/qa-answer-context.js";
import { runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";
import { collectPublicQaEvidence, deduplicateQaPassages, type QaDeliveredCandidate } from "../../../runs/qa/qa-public-recall.js";
import { CURATOR_SYSTEM, curateQaWitnesses } from "../../../runs/qa/qa-witness-curator.js";
import { groupQaWitnessRuns } from "../../../runs/qa/qa-witness-runs.js";

const clock = "2026-09-25T00:00:00Z";
const promptInput = { question: "What did the two sessions record?", questionDate: clock };
afterEach(() => vi.unstubAllEnvs());

function session(name: string, count: number, focal = 1, chars = 140) {
  return collectPublicQaEvidence({ items: Array.from({ length: count }, (_, i) => {
    const text = `Session ${name} turn ${i}. `.padEnd(chars, "Detail.");
    const end = Buffer.byteLength(text);
    const pin = `${name}${i.toString(16).padStart(15, "0")}`;
    return {
      object_id: `${name}-${i}`, session_id: name, turn_index: i, recorded_at: clock,
      delivery_id: `delivery-${name}`, label: `R${String(i + 1).padStart(2, "0")}`,
      fragments: [{ start_byte: 0, end_byte: end, text, issued_spans: [{
        kind: "exposure", span_id: `sp_${pin}_S1`, rel_start: 0, rel_end: end, abs_start: 0, abs_end: end, text
      }] }]
    };
  }) }).passages.map((passage, index) => ({ ...passage, continuity: {
    anchorDeliveryId: `delivery-${name}`, anchorLabel: `R${String(focal + 1).padStart(2, "0")}`, turnOffset: index - focal
  } }));
}

it("keeps run-level numbering and selection for the expansion curator", async () => {
  const a = session("a", 20);
  const b = session("b", 20);
  const pool = [[...a].reverse(), [...b].reverse()].flat();
  const checkRuns = (prompt: string) => {
    expect(prompt.match(/^\[#\d+/gmu)).toHaveLength(2);
    expect(prompt).toContain("20 turns");
    for (const name of ["a", "b"]) {
      const turns = [...prompt.matchAll(new RegExp(`^Session ${name} turn (\\d+)`, "gmu"))].map((match) => Number(match[1]));
      expect(turns).toEqual(Array.from({ length: 20 }, (_, i) => i));
    }
  };
  const first = await curateQaWitnesses({
    ...promptInput, pool, initialPassages: [], openedAdjacent: new Set(), previousQueries: [],
    chat: async (_system, prompt) => { checkRuns(prompt); return '{"keep":[2,1]}'; }
  });
  expect(first.kept).toEqual([...b, ...a]);
});

it("packs every curated turn before spending the remaining character budget on other sessions", () => {
  vi.stubEnv("ALAYA_BENCH_QA_CONTEXT_CHARS", "18000");
  const curated = session("a", 3, 1, 5_000);
  const otherSessions = ["b", "c", "d", "e", "f"].flatMap((name) => session(name, 1, 0, 3_000));
  const packed = packQaPassagesWithinBudget([curated, otherSessions]);
  expect(packed).toEqual(curated);
  const receipt = buildQaAnswerContextReceipt(packed);
  expect(receipt).toMatchObject({ clipped: false, replayVerified: true });
  expect(receipt.deliveredTexts).toEqual(curated.map(({ content }) => content));
  expect(receipt.exposures.map(({ pinned, includedContentChars }) => [pinned, includedContentChars]))
    .toEqual([[true, 5_000], [true, 5_000], [true, 5_000]]);
});

it("seeds a curated witness before a supplemental anchor from the same run", () => {
  const [before, anchor, after] = session("a", 3);
  const cap = buildQaAnswerContextReceipt([after!]).context.length;
  expect(packQaPassagesWithinBudget([[after!], [before!, anchor!]], { maxChars: cap })).toEqual([after]);
});

it("merges overlap only through verified coordinates and keeps gaps and reused labels separate", () => {
  const row = (id: string, delivery: string, offset: number): QaDeliveredCandidate => ({
    objectId: id, content: "Equal text", deliveryId: delivery, label: "R01", recordedAt: clock,
    continuity: { anchorDeliveryId: delivery, anchorLabel: "R01", turnOffset: offset }
  });
  const left = row("left", "open-a", -1);
  const shared = { ...row("shared", "open-a", 0), rootId: "shared", sourceVersion: "1", contentDigest: "digest", byteSpan: [0, 10] as const };
  const overlap = { ...shared, ...row("shared", "open-b", 0) };
  const right = row("right", "open-b", 1);
  const gap = row("gap", "open-b", 3);
  const other = row("other", "other-open", 0);
  const input = [right, other, overlap, left, shared, gap];
  const ids = (passages: readonly QaDeliveredCandidate[]) => groupQaWitnessRuns(passages).map(({ passages }) => passages.map(({ objectId }) => objectId));
  expect(ids(input)).toEqual([["left", "shared", "shared", "right"], ["other"], ["gap"]]);
  expect(ids(deduplicateQaPassages(input))).toEqual([["left", "shared", "right"], ["other"], ["gap"]]);
});

it("reserves both Step 2 opens for sessions that the Selector window has not already swept", async () => {
  const items = [
    { label: "R01", session_id: "swept", content: "first anchor" },
    { label: "R02", content: "returned neighbor" },
    { label: "R03", session_id: "swept", content: "another turn in the swept session" },
    { label: "R04", session_id: "fresh-b", content: "second session anchor" },
    { label: "R05", session_id: "fresh-c", content: "third session anchor" }
  ].map((row) => ({ ...row, span: { content_start: 0, content_end: Buffer.byteLength(row.content) } }));
  const runOpenPointer = vi.fn(async ({ label }: Record<string, unknown>) => ({
    content: items.find((item) => item.label === label),
    ...(label === "R01" ? { adjacent_context: [{ ...items[1], delivery_id: "parent",
      relation: "next_round_in_session", step: 1 }] } : {})
  }));
  const result = await runPublicQaNavigation({
    ...promptInput, runOpenPointer,
    runRecall: async ({ result_kind_view }) => result_kind_view === "memory_only" ? { items: [] } : { delivery_id: "parent", items },
    selectorChat: async (system, prompt) => {
      if (system !== CURATOR_SYSTEM) return '{"relevant":[1,2,3,4,5],"open_directory":["R01"]}';
      const menu = prompt.split("\n").filter((line) => line.startsWith("[#"));
      expect(menu.filter((line) => line.includes("can_expand"))).toEqual([
        expect.stringContaining("second session anchor"), expect.stringContaining("third session anchor")
      ]);
      return JSON.stringify({ keep: [1], expand_adjacent: menu.map((line) => Number(/^\[#(\d+)/u.exec(line)?.[1])) });
    }
  });
  expect(runOpenPointer.mock.calls.map(([args]) => args)).toEqual(["R01", "R04", "R05"].map((label) => ({
    delivery_id: "parent", label, response_view: "full", adjacent_window: "byte_budget", byte_budget: 4_096, include_issued_spans: true
  })));
  expect(result.stats.step2ExpandCount).toBe(2);
});
