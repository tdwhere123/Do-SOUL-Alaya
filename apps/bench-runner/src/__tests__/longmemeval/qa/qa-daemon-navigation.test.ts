import { rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { SoulOpenPointerResponseSchema, SoulRecallPassageResponseSchema } from "@do-soul/alaya-protocol";
import { callMcpTool } from "../../../harness/daemon/runtime/daemon-mcp-support.js";
import { scoreQaQuestion } from "../../../runs/qa/qa-harness.js";
import { runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";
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

it("carries a real daemon directory open into the Reader through public recall and pointer tools", async () => {
  const documents = Array.from({ length: 36 }, (_, i) => `The harbor permit log contains reference code ${100 + i}.`);
  const snapshot = await ordinaryIndexedSnapshot(documents);
  try {
    await withSemanticChainDaemon(snapshot.config, join(snapshot.root, "daemon-open"), async (daemon) => {
      let pointerText: string | null | undefined;
      let selectedLabel: string | undefined;
      const clock = snapshot.config.interpretation_clock;
      const question = "What reference codes are in the harbor permit log?";
      const result = await runPublicQaNavigation({
        question, questionDate: clock, isoClock: clock,
        runRecall: async (args) => {
          expect(args).not.toHaveProperty("task_evidence");
          const real = SoulRecallPassageResponseSchema.parse(await callMcpTool(daemon.mcpClient, "soul.recall", args));
          expect(real.task_delivery_receipt).toBeUndefined();
          expect(real.items.length).toBeGreaterThan(0);
          return real;
        },
        selectorChat: async (_system, prompt) => {
          selectedLabel = /\[D1 \| (R\d+)/u.exec(prompt)?.[1];
          expect(selectedLabel).toBeDefined();
          return JSON.stringify({ target_person: null, relevant: [1], open_directory: [selectedLabel], followup_query: null });
        },
        runOpenPointer: async (args) => {
          expect(args.label).toBe(selectedLabel);
          const result = SoulOpenPointerResponseSchema.parse(await callMcpTool(daemon.mcpClient, "soul.open_pointer", args));
          pointerText = result.content.content;
          expect(pointerText).toContain("harbor permit log");
          return result;
        }
      });
      expect(result.stats).toMatchObject({ openPointerAttempts: 1, openPointerCalls: 1, openPointerFailures: 0 });
      const scored = await scoreQaQuestion({
        questionId: "permit", questionType: "multi-session", isAbstention: false,
        question, questionDate: clock, goldAnswer: "test-only", delivered: result.delivered
      }, async (_system, prompt) => {
        expect(prompt).toContain(pointerText);
        expect(prompt).not.toContain("test-only");
        return '{"reasoning":"Read the opened permit log.","attested_holders":[],"insufficient":false,"final_answer":"Reference codes are recorded."}';
      }, async () => "yes");
      expect(scored.contextExposure.some((entry) => entry.includedContentChars === pointerText?.length)).toBe(true);
    });
  } finally {
    rmSync(snapshot.root, { recursive: true, force: true });
  }
}, 60_000);
