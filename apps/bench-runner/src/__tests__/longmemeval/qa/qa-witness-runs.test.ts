import { afterEach, expect, it, vi } from "vitest";
import { buildQaAnswerContextReceipt, packQaPassagesWithinBudget } from "../../../runs/qa/qa-answer-context.js";
import { runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";
import { collectPublicQaEvidence, deduplicateQaPassages, type QaDeliveredCandidate } from "../../../runs/qa/qa-public-recall.js";
import { CURATOR_SYSTEM, curateFinalQaWitnesses, curateQaWitnesses } from "../../../runs/qa/qa-witness-curator.js";
import { groupQaWitnessRuns } from "../../../runs/qa/qa-witness-runs.js";

const clock = "2026-09-25T00:00:00Z";
const promptInput = { question: "What did the two sessions record?", questionDate: clock };
afterEach(() => vi.unstubAllEnvs());

function session(name: string, count: number, focal = 1) {
  return collectPublicQaEvidence({ items: Array.from({ length: count }, (_, i) => {
    const text = `Session ${name} turn ${i}. ${"Detail. ".repeat(15)}`;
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

it("presents two 20-turn runs to both curators and delivers every original pinned whole fragment", async () => {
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
  const final = await curateFinalQaWitnesses({
    ...promptInput, pool: first.kept, groundedPassages: [],
    chat: async (_system, prompt) => { checkRuns(prompt); return '{"keep":[2,1],"coverage":"Both sessions."}'; }
  });
  expect(final).toEqual([...a, ...b]);
  const packed = packQaPassagesWithinBudget([final]);
  expect(packed).toHaveLength(40);
  const receipt = buildQaAnswerContextReceipt(packed);
  expect(receipt).toMatchObject({ clipped: false, replayVerified: true });
  expect(final.reduce((bytes, { content }) => bytes + Buffer.byteLength(content), 0)).toBeLessThan(6_000);
  const byId = new Map(receipt.exposures.map((exposure) => [exposure.objectId, exposure]));
  for (const passage of final) {
    const fragment = passage.fragments![0]!;
    expect(byId.get(passage.objectId)).toMatchObject({ pinned: true, clipped: false, includedContentChars: passage.content.length,
      spanIds: [fragment.exposureSpanId], slicePins: [fragment.slicePin], byteSpans: [[fragment.startByte, fragment.endByte]] });
  }
  for (const turns of [a, b]) expect(receipt.deliveredTexts.filter((text) => text.startsWith(turns[0]!.content.slice(0, 9))))
    .toEqual(turns.map(({ content }) => content));
});

it("seeds distinct sessions across tiers before growing outward in round-robin order", () => {
  const a = session("a", 4, 1);
  const b = session("b", 4, 1);
  const c = session("c", 4, 1);
  // The fixture's single-line headers have equal length through six witnesses.
  const five = [a[1]!, b[1]!, c[1]!, a[0]!, a[2]!];
  const cap = buildQaAnswerContextReceipt(five).context.length;
  vi.stubEnv("ALAYA_BENCH_QA_CONTEXT_CHARS", String(cap));
  const tiers = [a, [...b, ...c]];
  expect(packQaPassagesWithinBudget(tiers)).toEqual(five);
  vi.stubEnv("ALAYA_BENCH_QA_CONTEXT_CHARS", String(cap + cap - buildQaAnswerContextReceipt(five.slice(0, 4)).context.length));
  expect(packQaPassagesWithinBudget(tiers)).toEqual([...five, b[0]!]);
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
