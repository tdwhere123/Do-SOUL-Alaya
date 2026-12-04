import { afterEach, expect, it, vi } from "vitest";
import { buildQaAnswerContextReceipt } from "../../../runs/qa/qa-answer-context.js";
import { runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";
import { MAX_PACKED_READER_PASSAGES } from "../../../runs/qa/qa-witness-curator.js";

afterEach(() => vi.unstubAllEnvs());

it.each([
  { displacedByBudget: "slot_cap", extraChars: 25, cap: 18_000 },
  { displacedByBudget: "both", extraChars: 17_000, cap: 18_000 },
  { displacedByBudget: "char_cap", extraChars: 200, cap: 160 }
])("reports $displacedByBudget for the candidate the Reader cannot fit", async ({ displacedByBudget, extraChars, cap }) => {
  vi.stubEnv("ALAYA_BENCH_QA_CONTEXT_CHARS", String(cap));
  const keptCount = displacedByBudget === "char_cap" ? 1 : MAX_PACKED_READER_PASSAGES;
  const items = [
    ...Array.from({ length: keptCount }, (_, i) => ({ object_id: `turn-${i}`, content: `Distinct turn number ${i}.` })),
    { object_id: "conv-30:25", content: "Omitted candidate.".padEnd(extraChars, ".") }
  ];
  const selectorChat = vi.fn(async () => "unparseable");
  const result = await runPublicQaNavigation({ question: "What happened?", questionDate: "2026-01-01",
    navigatorMode: "thin", selectorChat, runRecall: async () => ({ items }), runOpenPointer: vi.fn() });
  expect(result.delivered.map(({ objectId }) => objectId)).toEqual(items.slice(0, keptCount).map(({ object_id }) => object_id));
  expect(result.stats).toMatchObject({ executionStopReason: "thin_packed", curatorCalls: 0,
    displacedCandidateCount: 1, displacedByBudget });
  expect(buildQaAnswerContextReceipt(result.delivered).context.length).toBeLessThanOrEqual(cap);
  expect(selectorChat).toHaveBeenCalledTimes(1);
});
