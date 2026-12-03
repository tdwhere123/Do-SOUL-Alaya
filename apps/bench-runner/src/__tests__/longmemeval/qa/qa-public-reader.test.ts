import { afterEach, expect, it, vi } from "vitest";
import { buildQaAnswerContextReceipt } from "../../../runs/qa/qa-answer-context.js";
import { extractReaderFinalAnswer, scoreQaQuestion } from "../../../runs/qa/qa-harness.js";
import { collectPublicQaEvidence, deduplicateQaPassages } from "../../../runs/qa/qa-public-recall.js";

afterEach(() => vi.unstubAllEnvs());

it("renders verbatim memories in recorded order and respects known same-session turns and natural ties", () => {
  const later = "2023-05-26T05:26:00.000Z";
  const earlier = "2023-05-25T05:26:00.000Z";
  const { context, exposures, deliveredTexts, clipped } = buildQaAnswerContextReceipt([
    { objectId: "later", content: "Late.", recordedAt: later, eventDate: "2020-01-01", speaker: "Assistant" },
    { objectId: "second", content: "  Reply.\n", recordedAt: earlier, speaker: "Assistant", sessionId: "s", turnIndex: 2 },
    { objectId: "other", content: "Another turn.", recordedAt: earlier },
    { objectId: "first", content: "Exact\nline.", recordedAt: earlier, speaker: "User", sessionId: "s", turnIndex: 1 },
    { objectId: "undated", content: "No known recording time." }
  ]);
  expect(context).toBe([
    "[Memory 1 | recorded=2023-05-25T05:26:00.000Z (2023-05-25 Thu) | speaker=User]\nExact\nline.",
    "[Memory 2 | recorded=2023-05-25T05:26:00.000Z (2023-05-25 Thu)]\nAnother turn.",
    "[Memory 3 | recorded=2023-05-25T05:26:00.000Z (2023-05-25 Thu) | speaker=Assistant]\n  Reply.\n",
    "[Memory 4 | recorded=2023-05-26T05:26:00.000Z (2023-05-26 Fri) | speaker=Assistant]\nLate.",
    "[Memory 5]\nNo known recording time."
  ].join("\n\n"));
  expect(context).not.toMatch(/\[Public calculation\]|stance=|R23@delivery_|span=/u);
  expect(deliveredTexts).toEqual(["Exact\nline.", "Another turn.", "  Reply.\n", "Late.", "No known recording time."]);
  expect(exposures[0]).toMatchObject({ objectId: "first", contentChars: 11, includedContentChars: 11 });
  expect(clipped).toBe(false);
});

it("audits actual exposed characters at the Reader cap without splitting Unicode", () => {
  const prefix = "x".repeat(17_988);
  const { context, exposures, deliveredTexts, clipped } = buildQaAnswerContextReceipt([
    { objectId: "a", content: prefix + "😀" }, { objectId: "b", content: "Unseen." }
  ]);
  expect(context).toBe("[Memory 1]\n" + prefix);
  expect(deliveredTexts).toEqual([prefix]);
  expect(exposures.map(({ includedContentChars }) => includedContentChars)).toEqual([prefix.length, 0]);
  expect(clipped).toBe(true);
});

it("deduplicates exact text and replaces covered snippets while retaining distinct dates and speakers", () => {
  const day = "2023-05-25T05:26:00.000Z";
  const base = { rootId: "root", recordedAt: day, speaker: "User" };
  const short = { ...base, objectId: "short", content: "A step" };
  const complete = { ...base, objectId: "whole", content: "A step later in the walk." };
  const differentSpeaker = { ...complete, objectId: "assistant", speaker: "Assistant" };
  const differentDay = { ...complete, objectId: "next", recordedAt: "2023-05-26T05:26:00.000Z" };
  const duplicate = { ...complete, objectId: "copy", rootId: "copy-root", content: "  A step later in  the walk.  " };
  expect(deduplicateQaPassages([short, differentSpeaker, complete, duplicate, differentDay]))
    .toEqual([complete, differentSpeaker, differentDay]);
});

it("deduplicates dated substring matches across deliveries in either order at the forty-character threshold", () => {
  const recordedAt = "2023-05-25T05:26:00.000Z";
  const excerpt = {
    objectId: "excerpt", content: "The eastern gate opens again after noon.",
    deliveryId: "primary", sessionId: "primary:S01", recordedAt, speaker: "User"
  };
  const complete = {
    ...excerpt, objectId: "complete", content: `Check the posted notice. ${excerpt.content}`,
    deliveryId: "followup", sessionId: "followup:S01"
  };
  const shortTurn = { ...excerpt, objectId: "short", content: "The eastern gate opens again after noon" };
  const unknownDate = { ...excerpt, recordedAt: undefined };
  const unknownDateComplete = { ...complete, recordedAt: undefined };
  expect(deduplicateQaPassages([excerpt, complete])).toEqual([complete]);
  expect(deduplicateQaPassages([complete, excerpt])).toEqual([complete]);
  expect(deduplicateQaPassages([shortTurn, complete])).toEqual([shortTurn, complete]);
  expect(deduplicateQaPassages([complete, shortTurn])).toEqual([complete, shortTurn]);
  expect(deduplicateQaPassages([unknownDate, unknownDateComplete])).toEqual([unknownDate, unknownDateComplete]);
});

it("preserves an explicit unknown recorded time and excludes directory text from delivered passages", () => {
  const page = collectPublicQaEvidence({
    delivery_id: "delivery_example",
    results: [{ label: "R01", object_id: "a", content_preview: "An excerpt.",
      source_time: { kind: "unknown", reason: "unbound" }, recorded_at: "2023-05-25T00:00:00.000Z" }],
    member_index: [{ label: "R01", line: "Already read." }, { label: "R02", line: "Unread.", attribution: { recorded_role: "user" } }]
  });
  expect(page.passages).toMatchObject([{ objectId: "a", content: "An excerpt." }]);
  expect(page.passages[0]?.recordedAt).toBeUndefined();
  expect(page.directory).toMatchObject([{ label: "R02", line: "Unread.", speaker: "user" }]);
});

it("infers dialogue speaker names from transcript turns while keeping generic single-user roles", () => {
  const page = collectPublicQaEvidence({
    delivery_id: "delivery_dialogue",
    items: [
      { label: "R01", recorded_role: "user", fragments: [{ text: "User: Ren: We visited Kyoto yesterday." }] },
      { label: "R02", recorded_role: "User", fragments: [{ text: "User: I went hiking last weekend." }] }
    ]
  });
  expect(page.passages.map((p) => p.speaker)).toEqual(["Ren", "User"]);
});

const insufficient = "The provided memories do not contain enough information to answer this question.";
const reply = (holders: unknown, answer = "Around three.", missing = false) => JSON.stringify({
  reasoning: "Checked the memories in order and kept the latest approximate value.",
  attested_holders: holders, insufficient: missing, final_answer: answer
});

it("overrides a confident answer when the selector's named subject is disjoint from the Reader's holders", () => {
  expect(extractReaderFinalAnswer(reply(["Other person"]), "Queried person")).toBe(insufficient);
});

it.each([
  ["What does Ren own?", "Mina"],
  ["What did Mina2 tell Ren?", "Mina"],
  ["What did Rén tell the assistant?", "Assistant"],
  ["What did A tell Ren?", "A"],
  ["What did AxB tell Ren?", "A.B"]
])("overrides a disjoint answer for %s when the holder is %s", (question, holder) => {
  expect(extractReaderFinalAnswer(reply([holder]), "Ren", question)).toBe(insufficient);
});

it.each([
  ["What did Mina tell Ren?", "Ren", "Mina"],
  ["Qu’a dit E\u0301LODIE à Ren ?", "Ren", " Élodie "],
  ["What did A.B. tell Ren?", "Ren", "A.B."],
  ["李明对王芳说了什么？", "王芳", "李明"],
  ["メアリーはレンに何を伝えた？", "レン", "メアリー"]
])("preserves an answer when %s explicitly names an attested holder", (question, target, holder) => {
  expect(extractReaderFinalAnswer(reply(["Other person", holder]), target, question)).toBe("Around three.");
});

it("preserves a verified negative answer that attests the named subject and the actual actor", () => {
  const answer = "No. Mina made the vase.";
  expect(extractReaderFinalAnswer(reply(["Ren", "Mina"], answer), "Ren", "Did Ren make the vase?")).toBe(answer);
});

it.each([
  ["named person included among multiple holders", "Ren", ["Other", "Ren"]],
  ["third-party report with the actual holder", "Élodie", ["elodie"]],
  ["first-person question", "user", ["Speaker"]],
  ["generic subject", "Speaker", ["Another person"]],
  ["unknown holder", "Ren", []],
  ["blank holder", "Ren", [" ", null]],
  ["no specific subject", null, ["Ren"]]
])("preserves a direct or approximate answer for %s", (_shape, target, holders) => {
  expect(extractReaderFinalAnswer(reply(holders), target)).toBe("Around three.");
});

it("extracts a concise answer from fenced JSON and preserves the language of an explicit insufficiency answer", () => {
  expect(extractReaderFinalAnswer(`\`\`\`json\n${reply(["Ren"])}\n\`\`\``, "Ren")).toBe("Around three.");
  const answer = "記録には十分な情報がありません。";
  expect(extractReaderFinalAnswer(reply([], answer, true))).toBe(answer);
  expect(extractReaderFinalAnswer('{"reasoning":"internal only"}')).toBe("");
});

it.each([
  { question: "How many does Ren have?", answer: insufficient },
  { question: "How many did Mina say she had when she told Ren?", answer: "Around three." }
])("passes the question-aware Reader answer to the judge for $question", async ({ question, answer }) => {
  const reader = vi.fn(async (_system: string) => reply(["Mina"]));
  const judge = vi.fn(async () => "yes");
  const scored = await scoreQaQuestion({
    questionId: "subject", questionType: "single-session-user", isAbstention: true,
    question, questionDate: "2023-05-27", goldAnswer: "PRIVATE_EXPLANATION",
    delivered: [{ objectId: "a", content: "The count is three." }], targetPerson: "Ren"
  }, reader, judge);
  expect(reader).toHaveBeenCalledWith(
    expect.stringContaining("check EVERY memory from first to last"),
    expect.stringContaining("[Memory 1]\nThe count is three."),
    { maxOutputTokens: 450 }
  );
  const [systemPrompt] = reader.mock.calls[0]!;
  for (const instruction of [
    "closely related varieties and recurring schedules",
    "Connect clues across separate memories for the same person",
    "include both that named person and the actual actor in attested_holders",
    "compute the time between the two event dates",
    "latest full recorded= timestamp (comparing both date and time), including approximate or hedged updates",
    "A verified yes/no answer is sufficient."
  ]) expect(systemPrompt).toContain(instruction);
  expect(reader.mock.calls[0]?.join(" ")).not.toContain("PRIVATE_EXPLANATION");
  expect(judge).toHaveBeenCalledWith(
    expect.stringContaining("strict grader"),
    expect.stringContaining(`Model Response: ${answer}`)
  );
  expect(scored).toMatchObject({ modelAnswer: answer, correct: true });
});
