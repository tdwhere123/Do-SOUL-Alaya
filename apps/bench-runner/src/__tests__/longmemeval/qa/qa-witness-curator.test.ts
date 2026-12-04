import { expect, it, vi } from "vitest";
import type { QaChatFn } from "../../../runs/qa/qa-chat.js";
import { QaOpenStateTracker } from "../../../runs/qa/qa-open-state.js";
import { deduplicateQaPassages, type QaDeliveredCandidate } from "../../../runs/qa/qa-public-recall.js";
import { CURATOR_SYSTEM, FINAL_CURATOR_SYSTEM, curateFinalQaWitnesses, curateQaWitnesses } from "../../../runs/qa/qa-witness-curator.js";

const question = "Which room was booked?";
const followup = "conference room";
const date = "2024-09-25T00:00:00Z";

function passage(id: number, fields: Partial<QaDeliveredCandidate> = {}): QaDeliveredCandidate {
  return { objectId: `turn-${id}`, content: `Witness ${id}`, ...fields };
}

const pool = [
  passage(1, { content: `first line\n${"x".repeat(580)}hidden`, label: "R01", deliveryId: "primary", recordedAt: date,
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
  const openState = new QaOpenStateTracker();
  openState.attempt({ deliveryId: "primary", label: "R02" }, { before: 4, after: 4 })({
    passage: pool[1], adjacent: [-4, -3, -2, -1, 1, 2, 3, 4].map((offset) => ({ offset, passage: passage(offset) }))
  });
  return { question, questionDate: date, pool, initialPassages: pool, chat, openState,
    previousQueries: [question, followup] };
}

it("validates IDs, preserves selection order, and caps eligible expansions by pointer address", async () => {
  const chat = vi.fn<QaChatFn>(async () => '```json\n' + JSON.stringify({
    keep: [7, "2", 0, 9, 7, 1.5, 1], expand_adjacent: [2, 3, 4, 8, 9, 1, 5, 6, 7], bridge_query: "  Willow  \n room "
  }) + '\n```');
  expect(await curateQaWitnesses(input(chat))).toEqual({
    kept: [pool[6], pool[0]], usedFallback: false, bridgeQuery: "Willow room", candidateObligations: [], gapSummary: null,
    expandAdjacent: [{ deliveryId: "primary", label: "R01", direction: "both" }, { deliveryId: "followup", label: "R01", direction: "both" }]
  });
  expect(chat).toHaveBeenCalledExactlyOnceWith(CURATOR_SYSTEM, expect.stringContaining(
    `[#1 | recorded=${date} (2024-09-25 Wed) | speaker=user | adj=-1 | can_expand=before,after] first line `
  ), { maxOutputTokens: 640 });
  const prompt = chat.mock.calls[0]![1];
  expect(prompt).toContain(`Previous queries: ${JSON.stringify([question, followup])}`);
  expect(prompt).toContain("[#2] Witness 2");
  expect(prompt).toContain("x".repeat(549));
  expect(prompt).not.toContain("x".repeat(550));
});

it.each([
  [{ id: 1, direction: "before" }, "before"],
  [{ id: 1, direction: "after" }, "after"],
  [{ id: 1, direction: "both" }, "both"],
  [{ id: 1, direction: "unknown" }, "both"],
  [{ id: 1 }, "both"],
  [1, "both"]
])("parses expansion %j as %s and keeps the first direction for each address", async (entry, direction) => {
  const curated = await curateQaWitnesses(input(async () => JSON.stringify({
    keep: [1],
    expand_adjacent: [null, { id: "1", direction: "after" }, 1.5, { id: 2, direction: "after" },
      entry, { id: 5, direction: "after" }, { id: 6, direction: "before" }, 7]
  })));
  expect(curated.expandAdjacent).toEqual([
    { deliveryId: "primary", label: "R01", direction },
    { deliveryId: "followup", label: "R01", direction: "before" }
  ]);
});

it("includes JSON in both curator system prompts for json_object response_format compatibility", () => {
  expect(CURATOR_SYSTEM).toMatch(/\bjson\b/iu);
  expect(FINAL_CURATOR_SYSTEM).toMatch(/\bjson\b/iu);
});

it("presents grounded witnesses to the final curator even when earlier acquisitions fill the prompt", async () => {
  const earlier = Array.from({ length: 40 }, (_, index) => passage(index + 1));
  const grounded = passage(41, { pinned: true, objectKind: "source_evidence" });
  const chat = vi.fn<QaChatFn>(async (_system, prompt) => {
    expect(prompt.match(/^\[#\d+/gmu)).toHaveLength(36);
    expect(prompt).toContain("[#36] Witness 41");
    return '{"keep":[36],"coverage":"The grounded witness fills the earlier gap."}';
  });
  expect(await curateFinalQaWitnesses({ ...input(chat), pool: [...earlier, grounded], groundedPassages: [grounded] }))
    .toMatchObject({ kept: [grounded], coverageSummary: "The grounded witness fills the earlier gap." });
});

it("reserves prompt slots for grounded, corroborated, and Selector-opened witnesses", async () => {
  const earlier = Array.from({ length: 40 }, (_, index) => passage(index + 1));
  const grounded = passage(41);
  const corroborated = passage(42);
  const focal = passage(43);
  const chat = vi.fn<QaChatFn>(async (_system, prompt) => {
    expect(prompt.match(/^\[#\d+/gmu)).toHaveLength(36);
    expect(prompt).toContain("[#34] Witness 41");
    expect(prompt).toContain("[#35] Witness 42");
    expect(prompt).toContain("[#36] Witness 43");
    return '{"keep":[36,34,35],"coverage":"The witnesses cover the earlier gap."}';
  });
  expect(await curateFinalQaWitnesses({
    ...input(chat), pool: [...earlier, grounded, corroborated, focal],
    groundedPassages: [grounded], protectedPassages: [corroborated, focal, grounded]
  })).toMatchObject({ kept: [focal, grounded, corroborated], coverageSummary: "The witnesses cover the earlier gap." });
});

it("keeps distinct unrooted cross-delivery passages with the same speaker, date and opening bytes", () => {
  const fullText = "User: I worked on a research paper on sentiment analysis and submitted it to ACL.";
  const prefixText = "User: I worked on a research paper";
  const full: QaDeliveredCandidate = {
    objectId: "d1:R01", deliveryId: "d1", label: "R01",
    recordedAt: date, speaker: "user", content: fullText, isTruncated: false,
    fragments: [{ startByte: 0, endByte: Buffer.byteLength(fullText, "utf8"), text: fullText, issuedSpanIds: [] }]
  };
  const truncatedFollowup: QaDeliveredCandidate = {
    objectId: "d2:R01", deliveryId: "d2", label: "R01",
    recordedAt: date, speaker: "user", content: prefixText, isTruncated: true,
    fragments: [{ startByte: 0, endByte: Buffer.byteLength(prefixText, "utf8"), text: prefixText, issuedSpanIds: [] }]
  };
  expect(deduplicateQaPassages([full, truncatedFollowup])).toEqual([full, truncatedFollowup]);
  expect(deduplicateQaPassages([truncatedFollowup, full])).toEqual([truncatedFollowup, full]);
});

it.each(["unparseable", "[]", '{"keep":[]}', '{"keep":[99],"expand_adjacent":[1],"bridge_query":"another clue"}'])(
  "requests incumbent fallback and suppresses acquisition with unusable reply %s", async (raw) => {
    expect(await curateQaWitnesses(input(async () => raw))).toEqual({
      kept: [], usedFallback: true, expandAdjacent: [], bridgeQuery: "", gapSummary: null, candidateObligations: []
    });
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
