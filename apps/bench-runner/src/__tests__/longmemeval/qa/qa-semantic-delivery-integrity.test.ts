import { afterEach, expect, it, vi } from "vitest";
import { buildQaAnswerContextReceipt, packQaPassagesWithinBudget } from "../../../runs/qa/qa-answer-context.js";
import { ANSWER_SYSTEM_UNIVERSAL } from "../../../runs/qa/qa-harness.js";
import { QaOpenStateTracker } from "../../../runs/qa/qa-open-state.js";
import { runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";
import type { QaDeliveredCandidate } from "../../../runs/qa/qa-public-recall.js";

const questionDate = "2023-07-31";

afterEach(() => vi.unstubAllEnvs());

it("keeps event dates, utterance anchors and qualification distinct in Selector and Reader", async () => {
  const maySourceTime = "2023-05-08T23:30:00-05:00";
  const disclosure = "disclosure=material_kind:retained_excerpt,validity:bounded,proof_use:conditional_support,temporal_state:at_or_after_end";
  const eventOnly = "event=2023-05-08 (Mon)";
  const sourceOnly = `source_time=${maySourceTime} (2023-05-08 Mon)`;
  const june = "In June the count is currently around 1300.";
  const july = "In April the count was 1250.";
  const items = [
    { event_date: "2023-05-08", content: "The meeting was held." },
    { source_time: { kind: "known", at: maySourceTime }, content: "The report was filed yesterday.",
      source_disclosure: { material_kind: "retained_excerpt", validity: { kind: "bounded" },
        proof_use: { kind: "conditional_support" }, temporal_state: "at_or_after_end" } },
    { recorded_at: "2023-06-10", event_date: "2023-06-10", content: june },
    { recorded_at: "2023-07-10", event_date: "2023-04-10", content: july }
  ];
  const chat = vi.fn(async (_system: string, prompt: string) => {
    const headers = prompt.split("\n").filter((line) => line.startsWith("["));
    const event = headers.find((line) => line.includes(eventOnly));
    const source = headers.find((line) => line.includes(sourceOnly));
    expect(event).toBeDefined();
    expect(event).not.toContain("recorded=");
    expect(source).toContain(disclosure);
    expect(source).not.toContain("recorded=");
    return '{"relevant":[2,3,4]}';
  });
  const nav = await runPublicQaNavigation({
    question: "What is the latest count?", questionDate, runRecall: async () => ({ items }),
    runOpenPointer: vi.fn(), selectorChat: chat
  });
  expect(chat).toHaveBeenCalledTimes(1);
  const { context } = buildQaAnswerContextReceipt(nav.delivered, undefined, nav.bundleDelivery);
  expect(context).toContain(`${eventOnly}]\nThe meeting was held.`);
  expect(context).toContain(`${sourceOnly} | ${disclosure}]\nThe report was filed yesterday.`);
  expect(context).toContain(`recorded=2023-06-10 (Sat) | event=2023-06-10 (Sat)]\n${june}`);
  expect(context).toContain(`recorded=2023-07-10 (Mon) | event=2023-04-10 (Mon)]\n${july}`);
  expect(ANSWER_SYSTEM_UNIVERSAL).toContain("Keep relative calendar days date-only");
  expect(ANSWER_SYSTEM_UNIVERSAL).toContain("A later recording that recalls an older event does not supersede a more recent event.");
  expect(ANSWER_SYSTEM_UNIVERSAL).toContain("use it as a recording-time bound");
});

function turn(offset: number, content: string, fields: Partial<QaDeliveredCandidate> = {}): QaDeliveredCandidate {
  return { objectId: `turn-${offset}`, content, continuity: { anchorDeliveryId: "trace", anchorLabel: "R01", turnOffset: offset },
    ...fields };
}

it.each(["Yes", "3", "next week"])("packs the brief reply %s with the full question and its attribution", (content) => {
  const question = turn(0, "What did you decide about the inspection?", { speaker: "Morgan", recordedAt: "2023-05-08" });
  const answer = turn(1, content, { speaker: "Ari" });
  const expected = `[Memory 1 | recorded=2023-05-08 (Mon) | speaker=Morgan]\n${question.content}\n\n[Memory 2 | speaker=Ari]\n${content}`;
  vi.stubEnv("ALAYA_BENCH_QA_CONTEXT_CHARS", String(expected.length));
  const packed = packQaPassagesWithinBudget([[answer]], {}, [question, answer]);
  const receipt = buildQaAnswerContextReceipt(packed.delivered, undefined, packed.bundleDelivery);
  expect(receipt.context).toBe(expected);
  expect(receipt.dependencyVerification).toEqual({ allSatisfied: true, checkedBundles: 1, missingDependencies: [] });

  vi.stubEnv("ALAYA_BENCH_QA_CONTEXT_CHARS", String(expected.length - 1));
  const short = packQaPassagesWithinBudget([[answer]], {}, [question, answer]);
  expect(short.delivered).toEqual([]);
  expect(buildQaAnswerContextReceipt(short.delivered, undefined, short.bundleDelivery)).toMatchObject({
    usedPartialFallback: false, dependencyVerification: { allSatisfied: false, checkedBundles: 1,
      missingDependencies: expect.arrayContaining([expect.objectContaining({ dependencyId: "turn:0:turn-0" })]) }
  });
  // Replaying an otherwise admitted bundle below its original budget must fail the visibility check too.
  expect(buildQaAnswerContextReceipt(packed.delivered, undefined, packed.bundleDelivery)).toMatchObject({
    clipped: true, dependencyVerification: { allSatisfied: false,
      missingDependencies: [expect.objectContaining({ dependencyId: "turn:1:turn-1" })] }
  });
});

it("chooses one affordable dialogue closure from the adjacent alternatives", () => {
  const oversized = turn(-1, "Before ".repeat(100));
  const answer = turn(0, "Yes");
  const after = turn(1, "To confirm, the inspection is approved.");
  const other = turn(2, "This is a different subject.");
  const packed = packQaPassagesWithinBudget([[answer]], { maxChars: 100 }, [oversized, other, answer, after]);
  expect(packed.delivered).toEqual([answer, after]);
  expect(buildQaAnswerContextReceipt(packed.delivered, undefined, packed.bundleDelivery).dependencyVerification)
    .toEqual({ allSatisfied: true, checkedBundles: 1, missingDependencies: [] });
  const bothAffordable = packQaPassagesWithinBudget([[answer]], {}, [oversized, other, answer, after]);
  expect(bothAffordable.delivered).toEqual([answer, oversized]);
});

it.each(["partial", "failed", "empty"])("allows body completion after an adjacent open ends %s", async (outcome) => {
  const text = "First window ".repeat(400);
  const complete = text + "There is a paragraph beyond the initial byte allowance.";
  const item = (content: string, content_complete: boolean) => ({
    label: "R01", kind: "source_passage", content, content_complete,
    span: { content_start: 0, content_end: content.length }
  });
  const runOpenPointer = vi.fn(async ({ byte_budget }) => {
    if (byte_budget === 8_192) return { item: item(complete, true) };
    if (outcome === "failed") throw new Error("read refused");
    if (outcome === "empty") return {};
    return { item: item(text.slice(0, 4_096), false) };
  });
  const nav = await runPublicQaNavigation({
    question: "What was in the paragraph?", questionDate, runOpenPointer,
    runRecall: async () => ({ delivery_id: "trace", items: [item(text.slice(0, 300), false)] }),
    selectorChat: async () => '{"relevant":[1],"open_directory":["R01"]}'
  });
  expect(runOpenPointer.mock.calls.map(([args]) => args.byte_budget)).toEqual([4_096, 8_192]);
  expect(nav.delivered.map(({ content }) => content)).toEqual([complete]);
  expect(nav.stats.openPointerFailures).toBe(outcome === "partial" ? 0 : 1);
});

it("keeps the selected primaries without speculative opens", async () => {
  const items = Array.from({ length: 7 }, (_, index) => ({
    label: `R0${index + 1}`, root_id: `focal-${index}`, content: `Primary ${index} ${"mid-length ".repeat(50)}`,
    continuity: { session_alias: "S1", has_next_turn: true, ...(index === 0 ? { next_label: "R02" } : {}) }
  }));
  const runOpenPointer = vi.fn();
  const nav = await runPublicQaNavigation({
    question: "What followed?", questionDate, runOpenPointer,
    runRecall: async () => ({ delivery_id: "trace", items }),
    selectorChat: async () => '{"relevant":[1,2,3,4,5,6]}'
  });
  expect(runOpenPointer).not.toHaveBeenCalled();
  expect(nav.stats.executionStopReason).toBe("thin_packed");
  expect(nav.delivered.map(({ content }) => content)).toEqual(items.map(({ content }) => content));
});

it("tracks attempted, failed, partial and complete by direction and versioned physical interval", () => {
  const openState = new QaOpenStateTracker();
  const focal = turn(0, "Body", { deliveryId: "trace", label: "R01", rootId: "root",
    sourceVersion: "one", contentDigest: "digest", byteSpan: [3, 7] });
  const address = { ...focal, deliveryId: "trace", label: "R01" };
  const initial = openState.attempt(address, { body: 1, before: 4 });
  expect(openState.status(address, "body")).toBe("attempted");
  expect(openState.canOpen(address, "body")).toBe(false);
  initial();
  expect(openState.status(address, "body")).toBe("failed");
  expect(openState.status(address, "before")).toBe("failed");
  expect(openState.canOpen(address, "before", 4)).toBe(true);
  openState.attempt(address, { body: 1, before: 4 })({
    passage: focal, adjacent: [-1, -2, -3, -4].map((offset) => ({ offset, passage: turn(offset, "Neighbor") }))
  });
  expect(openState.status(address, "body")).toBe("complete");
  expect(openState.status(address, "before")).toBe("complete");
  expect(openState.canOpen(address, "after", 4)).toBe(true);
  const differentLabel = { ...address, label: "R02" };
  expect(openState.canOpen(differentLabel, "body")).toBe(false);
  expect(openState.canOpen({ ...differentLabel, sourceVersion: "two" }, "body")).toBe(true);
  expect(openState.canOpen({ ...differentLabel, contentDigest: "changed" }, "body")).toBe(true);

  openState.attempt(address, { after: 2 })({ passage: focal, adjacent: [{ offset: 1, passage: turn(1, "Partial") }] });
  expect(openState.status(address, "after")).toBe("partial");
  openState.attempt(address, { after: 2 })({ passage: undefined, adjacent: [] });
  expect(openState.canOpen(address, "after", 4)).toBe(false);
});
