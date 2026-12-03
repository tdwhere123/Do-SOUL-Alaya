import { expect, it, vi } from "vitest";
import type { QaChatFn } from "../../../runs/qa/qa-chat.js";
import type { QaDeliveredCandidate } from "../../../runs/qa/qa-public-recall.js";
import { CURATOR_SYSTEM, curateQaWitnesses } from "../../../runs/qa/qa-witness-curator.js";

const question = "Which room was booked?";
const followup = "conference room";
const date = "2024-09-25T00:00:00Z";

function passage(id: number, fields: Partial<QaDeliveredCandidate> = {}): QaDeliveredCandidate {
  return { objectId: `turn-${id}`, content: `Witness ${id}`, ...fields };
}

const pool = [
  passage(1, { content: `first line\n${"x".repeat(450)}hidden`, label: "R01", deliveryId: "primary", recordedAt: date,
    speaker: "user", continuity: { turnOffset: -1 } }),
  passage(2, { label: "R02", deliveryId: "primary" }),
  passage(3, { label: "invalid", deliveryId: "primary" }),
  passage(4, { label: "R04", deliveryId: "o".repeat(257) }),
  passage(5, { label: "R01", deliveryId: "primary" }),
  passage(6, { label: "R01", deliveryId: "followup" }),
  passage(7, { label: "R07", deliveryId: "primary" }),
  passage(8, { label: "R08" })
];

function input(chat: QaChatFn) {
  return { question, questionDate: date, pool, initialPassages: pool, chat, openedAdjacent: new Set(['["primary","R02"]']),
    previousQueries: [question, followup] };
}

it("validates IDs, preserves selection order, and caps eligible expansions by pointer address", async () => {
  const chat = vi.fn<QaChatFn>(async () => '```json\n' + JSON.stringify({
    keep: [7, "2", 0, 9, 7, 1.5, 1], expand_adjacent: [2, 3, 4, 8, 9, 1, 5, 6, 7], bridge_query: "  Willow  \n room "
  }) + '\n```');
  expect(await curateQaWitnesses(input(chat))).toEqual({
    kept: [pool[6], pool[0]], usedFallback: false, bridgeQuery: "Willow room",
    expandAdjacent: [{ deliveryId: "primary", label: "R01" }, { deliveryId: "followup", label: "R01" }]
  });
  expect(chat).toHaveBeenCalledExactlyOnceWith(CURATOR_SYSTEM, expect.stringContaining(
    `[#1 | recorded=${date} | speaker=user | adj=-1 | can_expand] first line `
  ), { maxOutputTokens: 260 });
  const prompt = chat.mock.calls[0]![1];
  expect(prompt).toContain(`Previous queries: ${JSON.stringify([question, followup])}`);
  expect(prompt).toContain("[#2] Witness 2");
  expect(prompt).toContain("x".repeat(409));
  expect(prompt).not.toContain("x".repeat(410));
});

it.each(["unparseable", "[]", '{"keep":[]}', '{"keep":[99],"expand_adjacent":[1],"bridge_query":"another clue"}'])(
  "requests incumbent fallback and suppresses acquisition with unusable reply %s", async (raw) => {
    expect(await curateQaWitnesses(input(async () => raw))).toEqual({ kept: [], usedFallback: true, expandAdjacent: [], bridgeQuery: "" });
  }
);

it.each([" WHICH   ROOM WAS BOOKED? ", "ＣＯＮＦＥＲＥＮＣＥ room", "z".repeat(257), 7, null])(
  "rejects a repeated or invalid bridge %s", async (bridge_query) => {
    const curated = await curateQaWitnesses(input(async () => JSON.stringify({ keep: [1], expand_adjacent: [], bridge_query })));
    expect(curated).toMatchObject({ kept: [pool[0]], usedFallback: false, bridgeQuery: "" });
  }
);

it("shows at most 40 witnesses while retaining representatives of the full primary page", async () => {
  const initialPassages = Array.from({ length: 32 }, (_, i) => passage(i + 1));
  const opened = Array.from({ length: 15 }, (_, i) => passage(i + 33));
  const chat = vi.fn(async (_system: string, prompt: string) => {
    expect(prompt.match(/^\[#\d+/gmu)).toHaveLength(40);
    expect(prompt).toContain("[#1] Witness 33");
    expect(prompt).toContain("[#40] Witness 32");
    expect(prompt).not.toContain("Witness 47");
    return JSON.stringify({ keep: [41, 40, ...Array.from({ length: 20 }, (_, i) => i + 1)] });
  });
  const curated = await curateQaWitnesses({ ...input(async () => ""), chat, initialPassages, pool: [...opened, ...initialPassages] });
  expect(curated.kept).toEqual([initialPassages[31], ...opened.slice(0, 8), ...initialPassages.slice(0, 7)]);
});
