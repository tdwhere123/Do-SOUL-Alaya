import { expect, it, vi } from "vitest";
import { buildQaAnswerContextReceipt } from "../../../runs/qa/qa-answer-context.js";
import { runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";

const clock = "2023-05-25T05:26:00.000Z";
const question = "¿Qué hizo Ren ayer?";
const page = {
  delivery_id: "delivery_1",
  items: Array.from({ length: 20 }, (_, i) => ({
    kind: "source_passage",
    label: `R${String(i + 1).padStart(2, "0")}`,
    content: `Initial memory number ${i + 1}.`,
    content_complete: i >= 3,
    recorded_role: "User",
    recorded_at: clock
  })),
  directory: Array.from({ length: 6 }, (_, i) => ({
    label: `R${21 + i}`, line: `Unread note ${i + 1}`, date: clock, attribution: { recorded_role: "Assistant" }
  }))
};

it("falls back to the first twelve items when the selector cannot be parsed", async () => {
  const runRecall = vi.fn(async () => page);
  const runOpenPointer = vi.fn();
  const selectorChat = vi.fn(async () => "unparseable");
  const result = await runPublicQaNavigation({ question, questionDate: clock, selectorChat, runRecall, runOpenPointer });
  expect(result.targetPerson).toBeNull();
  expect(result.delivered.map((p) => p.label)).toEqual(page.items.slice(0, 12).map((item) => item.label));
  expect(runRecall).toHaveBeenCalledTimes(1);
  expect(runOpenPointer).toHaveBeenCalledTimes(2);
  expect(selectorChat).toHaveBeenCalledTimes(1);
});

it("keeps selector previews bounded and caps opens and follow-up recalls independently", async () => {
  const primary = {
    ...page,
    items: page.items.map((row, i) => i === 19 ? { ...row, content: "a".repeat(600) + "hidden tail" } : row)
  };
  const runRecall = vi.fn()
    .mockResolvedValueOnce(primary)
    .mockResolvedValueOnce({ items: [
      { content: primary.items[3]!.content, recorded_at: clock, speaker: "User" },
      { content: "Distinct follow-up passage.", recorded_at: clock, speaker: "User" }
    ] });
  const runOpenPointer = vi.fn(async (args: Record<string, unknown>) => {
    if (args.label === "R22") throw new Error("unavailable pointer");
    const preview = primary.items.find((item) => item.label === args.label)?.content;
    return { object_kind: "source_evidence",
      content: { content: preview ? preview + " Full recorded text." : `Opened note ${args.label}.`,
        source_time: { kind: "known", at: clock } } };
  });
  const selectorChat = vi.fn(async (_system: string, _user: string, _options?: { maxOutputTokens: number }) => JSON.stringify({
    target_person: "Ren", relevant: [...Array.from({ length: 20 }, (_, i) => i + 1), 0, 200, "20"],
    open_directory: ["R99", "R21", "R21", "R22", "R23", "R01", "R25"], followup_query: "nota relacionada"
  }));
  const result = await runPublicQaNavigation({
    question, questionDate: clock, isoClock: clock, selectorChat, runRecall, runOpenPointer
  });

  expect(selectorChat).toHaveBeenCalledExactlyOnceWith(
    expect.stringContaining("including incidental remarks near the end"), expect.any(String), { maxOutputTokens: 220 }
  );
  const prompt = selectorChat.mock.calls[0]![1];
  expect(prompt.startsWith(`Question: ${question}\n\nCurrent date: ${clock}\n\nPassages:\n`)).toBe(true);
  expect(prompt).toContain(`[1 | R01 | recorded=${clock} | speaker=User]`);
  expect(prompt).toContain(`[D1 | R21 | recorded=${clock} | speaker=Assistant]`);
  expect(prompt).toContain("a".repeat(560));
  expect(prompt).not.toContain("a".repeat(561));
  expect(runRecall.mock.calls).toEqual([
    [{
      query: question, scope_class: "project", enumeration_policy: "native_query", result_kind_view: "source_only",
      max_results: 32, response_view: "passage", protocol_version: 1, supports_source_evidence: true,
      source_observed_at: clock
    }],
    [{
      query: "nota relacionada", scope_class: "project", enumeration_policy: "native_query", result_kind_view: "source_only",
      max_results: 16, response_view: "passage", protocol_version: 1, supports_source_evidence: true,
      source_observed_at: clock
    }]
  ]);
  expect(runOpenPointer.mock.calls.map(([args]) => args)).toEqual(
    ["R21", "R22", "R23", "R01", "R02", "R03"].map((label, index) => ({
      label, delivery_id: "delivery_1", response_view: "full", adjacent_turns: index < 4 ? 2 : 0, byte_budget: 16_384
    }))
  );
  expect(result.targetPerson).toBe("Ren");
  expect(result.stats).toMatchObject({ openPointerAttempts: 6, openPointerCalls: 5, openPointerFailures: 1 });
  expect(result.delivered.length).toBeLessThanOrEqual(16);
  expect(result.delivered.filter((p) => p.content === primary.items[3]!.content)).toHaveLength(1);
  expect(result.delivered.find((p) => p.label === "R02")?.content).toContain("Full recorded text.");
  expect(result.delivered.some((p) => p.content === "Distinct follow-up passage.")).toBe(true);
  expect(result.delivered.some((p) => p.label === "R25")).toBe(false);
  expect(buildQaAnswerContextReceipt(result.delivered).context).not.toContain("Unread note");
});

it("does not repeat a follow-up equivalent to the primary question", async () => {
  const runRecall = vi.fn(async () => page);
  const runOpenPointer = vi.fn();
  await runPublicQaNavigation({
    question, questionDate: clock, runRecall, runOpenPointer,
    selectorChat: async () => JSON.stringify({
      target_person: "Ren", relevant: [7], open_directory: [], followup_query: "  ¿QUÉ   HIZO REN AYER? "
    })
  });
  expect(runRecall).toHaveBeenCalledTimes(1);
  expect(runOpenPointer).not.toHaveBeenCalled();
});

it("accepts annotated directory labels and numbered directory references from the selector", async () => {
  const runRecall = vi.fn(async () => page);
  const runOpenPointer = vi.fn(async (args: Record<string, unknown>) => ({
    object_kind: "source_evidence",
    content: { content: `Opened ${String(args.label)}.`, source_time: { kind: "known", at: clock } }
  }));
  const result = await runPublicQaNavigation({
    question, questionDate: clock, runRecall, runOpenPointer,
    selectorChat: async () => JSON.stringify({
      target_person: "Ren", relevant: [7],
      open_directory: [`D4 | R25 | recorded=${clock} | speaker=Assistant`, `D2 | recorded=${clock}`, 3, "R99", "R24suffix"],
      followup_query: null
    })
  });
  expect(runOpenPointer.mock.calls.map(([args]) => args.label)).toEqual(["R25", "R22", "R23"]);
  expect(result.stats).toMatchObject({ openPointerAttempts: 3, openPointerCalls: 3, openPointerFailures: 0 });
});

it("opens a complete primary passage for neighbors and completes a truncated passage alone", async () => {
  const runOpenPointer = vi.fn(async ({ label }: Record<string, unknown>) => label === "R07"
    ? {
      content: { content: page.items[6]!.content },
      adjacent_context: [{ relation: "next_round_in_session", step: 1, content: "The next turn supplies the detail." }]
    }
    : { content: { content: `${page.items[0]!.content} The missing ending.` } });
  const result = await runPublicQaNavigation({
    question, questionDate: clock, runRecall: async () => page, runOpenPointer,
    selectorChat: async () => JSON.stringify({ relevant: [1, 7], open_directory: ["R07"] })
  });
  expect(runOpenPointer.mock.calls.flat()).toEqual([
    expect.objectContaining({ label: "R07", adjacent_turns: 2 }),
    expect.objectContaining({ label: "R01", adjacent_turns: 0 })
  ]);
  expect(result.delivered.map((p) => p.content)).toEqual([
    `${page.items[0]!.content} The missing ending.`, page.items[6]!.content, "The next turn supplies the detail."
  ]);
});

it.each([
  ["¿Qué hizo Ren ayer?", "Sam", null],
  ["Qu’a fait E\u0301lodie hier ?", "ELODIE", "ELODIE"],
  ["Qu’a fait elodie hier ?", "Élodie", "Élodie"],
  ["What did I do yesterday?", "USER", "USER"]
])("grounds the selector’s target in %s", async (question, target, expected) => {
  const result = await runPublicQaNavigation({
    question, questionDate: clock, runOpenPointer: vi.fn(),
    runRecall: async () => ({ items: [{ content: "I left early.", speaker: "Sam" }] }),
    selectorChat: async () => JSON.stringify({ target_person: target, relevant: [1] })
  });
  expect(result.targetPerson).toBe(expected);
});
