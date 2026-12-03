import { rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { SoulOpenPointerResponseSchema, SoulRecallPassageResponseSchema } from "@do-soul/alaya-protocol";
import { callMcpTool } from "../../../harness/daemon/runtime/daemon-mcp-support.js";
import { scoreQaQuestion } from "../../../runs/qa/qa-harness.js";
import { runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";
import { collectPublicQaEvidence } from "../../../runs/qa/qa-public-recall.js";
import { withSemanticChainDaemon } from "../../../runs/recall-measurement/contract.js";
import { ordinaryIndexedSnapshot, simulateIndexedQueryPreparation } from "../../runs/recall-measurement/ordinary-indexed-snapshot.test-support.js";

const isolation = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary();
});

beforeAll(() => { simulateIndexedQueryPreparation(); });
afterAll(() => {
  vi.restoreAllMocks();
  isolation.restore();
  expect(isolation.violations).toEqual([]);
});

it("opens selector labels and automatically expands two short primary labels through the daemon", async () => {
  const documents = Array.from({ length: 36 }, (_, i) => `The harbor permit log contains reference code ${100 + i}.`);
  const snapshot = await ordinaryIndexedSnapshot(documents);
  try {
    await withSemanticChainDaemon(snapshot.config, join(snapshot.root, "daemon-open"), async (daemon) => {
      const pointerTexts: (string | null)[] = [];
      let directoryLabel: string | undefined;
      let primaryLabels: (string | undefined)[] = [];
      const pointerArgs: Record<string, unknown>[] = [];
      const clock = snapshot.config.interpretation_clock;
      const question = "What reference codes are in the harbor permit log?";
      const result = await runPublicQaNavigation({
        question, questionDate: clock, isoClock: clock,
        runRecall: async (args) => {
          expect(args).not.toHaveProperty("task_evidence");
          const real = SoulRecallPassageResponseSchema.parse(await callMcpTool(daemon.mcpClient, "soul.recall", args));
          expect(real.task_delivery_receipt).toBeUndefined();
          const primary = collectPublicQaEvidence(real).passages.slice(0, 3);
          expect(primary).toHaveLength(3);
          for (const passage of primary) {
            expect(passage).toMatchObject({ isTruncated: false, label: expect.stringMatching(/^R\d+$/u) });
            expect(passage.content.length).toBeLessThanOrEqual(600);
          }
          primaryLabels = primary.map((passage) => passage.label);
          return real;
        },
        selectorChat: async (_system, prompt) => {
          const directoryHeader = /\[(D1 \| (R\d+)[^\]]*)\]/u.exec(prompt);
          expect(directoryHeader).not.toBeNull();
          directoryLabel = directoryHeader?.[2];
          expect(prompt).toContain(`[1 | ${primaryLabels[0]}`);
          return JSON.stringify({ target_person: null, relevant: [1, 2, 3],
            open_directory: [directoryHeader?.[1], primaryLabels[0]], followup_query: null });
        },
        runOpenPointer: async (args) => {
          pointerArgs.push(args);
          const result = SoulOpenPointerResponseSchema.parse(await callMcpTool(daemon.mcpClient, "soul.open_pointer", args));
          pointerTexts.push(result.content.content);
          return result;
        }
      });
      expect(pointerArgs).toEqual([
        expect.objectContaining({ label: directoryLabel, adjacent_turns: 2, byte_budget: 16_384 }),
        expect.objectContaining({ label: primaryLabels[0], adjacent_turns: 2, byte_budget: 16_384 }),
        ...primaryLabels.slice(1).map((label) => expect.objectContaining({ label, adjacent_turns: 2, byte_budget: 8_192 }))
      ]);
      expect(result.stats).toMatchObject({ openPointerAttempts: 4, openPointerCalls: 4, openPointerFailures: 0 });
      const scored = await scoreQaQuestion({
        questionId: "permit", questionType: "multi-session", isAbstention: false,
        question, questionDate: clock, goldAnswer: "test-only", delivered: result.delivered
      }, async (_system, prompt) => {
        for (const text of pointerTexts) {
          expect(text).toContain("harbor permit log");
          expect(prompt).toContain(text);
        }
        expect(prompt).not.toContain("test-only");
        return '{"reasoning":"Read the opened permit log.","attested_holders":[],"insufficient":false,"final_answer":"Reference codes are recorded."}';
      }, async () => "yes");
      expect(scored.contextExposure).toHaveLength(4);
      expect(scored.contextExposure.every((entry) => entry.includedContentChars === entry.contentChars)).toBe(true);
    });
  } finally {
    rmSync(snapshot.root, { recursive: true, force: true });
  }
}, 60_000);

it("reopens a real truncated primary passage with zero adjacent turns and keeps the bounded focal text", async () => {
  const opening = "Permit renewals require a signed ledger.";
  const document = `${opening}\n${"The office stores copies by year.\n".repeat(260)}`;
  const snapshot = await ordinaryIndexedSnapshot([document]);
  try {
    await withSemanticChainDaemon(snapshot.config, join(snapshot.root, "daemon-complete"), async (daemon) => {
      const clock = snapshot.config.interpretation_clock;
      const pointerArgs: Record<string, unknown>[] = [];
      let openedText: string | null | undefined;
      const result = await runPublicQaNavigation({
        question: "What do permit renewals require?", questionDate: clock, isoClock: clock,
        runRecall: async (args) => SoulRecallPassageResponseSchema.parse(await callMcpTool(daemon.mcpClient, "soul.recall", args)),
        selectorChat: async () => JSON.stringify({ relevant: [1] }),
        runOpenPointer: async (args) => {
          pointerArgs.push(args);
          const opened = SoulOpenPointerResponseSchema.parse(await callMcpTool(daemon.mcpClient, "soul.open_pointer", args));
          expect(opened.adjacent_context ?? []).toEqual([]);
          openedText = opened.content.content;
          return opened;
        }
      });
      const [prior] = collectPublicQaEvidence(result.primaryRecall).passages;
      expect(prior).toMatchObject({ isTruncated: true });
      expect(pointerArgs).toEqual([expect.objectContaining({ label: prior?.label, adjacent_turns: 0, byte_budget: 8_192 })]);
      expect(result.stats).toMatchObject({ openPointerAttempts: 1, openPointerCalls: 1, openPointerFailures: 0 });
      expect(openedText).toContain(opening);
      expect(result.delivered.map((p) => p.content)).toContain(openedText);
    });
  } finally {
    rmSync(snapshot.root, { recursive: true, force: true });
  }
}, 60_000);
