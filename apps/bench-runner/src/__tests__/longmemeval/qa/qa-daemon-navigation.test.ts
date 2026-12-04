import { rmSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { runAlayaMcpStdioServer } from "@do-soul/alaya/mcp-server";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { SoulOpenPointerResponseSchema, SoulRecallPassageResponseSchema } from "@do-soul/alaya-protocol";
import { callMcpTool } from "../../../harness/daemon/runtime/daemon-mcp-support.js";
import { buildQaAnswerContextReceipt } from "../../../runs/qa/qa-answer-context.js";
import { scoreQaQuestion } from "../../../runs/qa/qa-harness.js";
import { runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";
import { collectPublicQaEvidence } from "../../../runs/qa/qa-public-recall.js";
import { CURATOR_SYSTEM, FINAL_CURATOR_SYSTEM } from "../../../runs/qa/qa-witness-curator.js";
import { withSemanticChainDaemon } from "../../../runs/recall-measurement/contract.js";
import { ordinaryIndexedSnapshot, simulateIndexedQueryPreparation } from "../../runs/recall-measurement/ordinary-indexed-snapshot.test-support.js";

const isolation = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary();
});

const bridgeQuery = "saffron folio";
beforeAll(() => { simulateIndexedQueryPreparation((text) => text === bridgeQuery ? [1, 0, 0] : [0, 1, 0]); });
afterAll(() => {
  vi.restoreAllMocks();
  isolation.restore();
  expect(isolation.violations).toEqual([]);
});

it("upgrades a real unread pointer over stdio and replays the pinned witnesses after bridge Recall", async () => {
  const documents = Array.from({ length: 36 }, (_, i) =>
    `The harbor permit log contains reference code ${100 + i}. The saffron folio has more details.`);
  const bridgeText = "The saffron folio records a separate entry numbered 198.";
  const snapshot = await ordinaryIndexedSnapshot([...documents, bridgeText], {
    vectors: [...documents.map(() => [0, 1, 0]), [1, 0, 0]]
  });
  try {
    await withSemanticChainDaemon(snapshot.config, join(snapshot.root, "daemon-open"), async (daemon) => {
      const stdin = new PassThrough();
      const stdout = new PassThrough();
      const server = await runAlayaMcpStdioServer({
        memoryToolHandler: daemon.runtime.services.mcpMemoryToolHandler,
        contextProvider: () => ({ workspaceId: snapshot.config.workspace_id, runId: snapshot.config.run_id,
          agentTarget: "bench-runner", sessionId: "qa-stdio", surfaceId: "bench" }),
        stdin, stdout
      });
      const client = new Client({ name: "qa-stdio", version: "1.0.0" }, { capabilities: {} });
      // Stdio framing is symmetric. Reverse the streams for the client end.
      try {
        await client.connect(new StdioServerTransport(stdout, stdin));
        await verifyOpenedNavigation(client, snapshot.config.interpretation_clock, bridgeText);
      } finally {
        await client.close();
        await server.close();
      }
    });
  } finally {
    rmSync(snapshot.root, { recursive: true, force: true });
  }
}, 60_000);

async function verifyOpenedNavigation(client: Client, clock: string, bridgeText: string) {
  let pointerText: string | null | undefined;
  let directoryLabel: string | undefined;
  let primaryLabel: string | undefined;
  const pointerArgs: Record<string, unknown>[] = [];
  const recallQueries: unknown[] = [];
  const recallPages: ReturnType<typeof collectPublicQaEvidence>["passages"][] = [];
  const question = "What reference codes are in the harbor permit log?";
  const result = await runPublicQaNavigation({
    question, questionDate: clock, isoClock: clock,
    runRecall: async (args) => {
      recallQueries.push(args.query);
      expect(args).not.toHaveProperty("task_evidence");
      const real = SoulRecallPassageResponseSchema.parse(await callMcpTool(client, "soul.recall", args));
      expect(real.task_delivery_receipt).toBeUndefined();
      if (args.result_kind_view === "memory_only") {
        expect(args).not.toHaveProperty("include_issued_spans");
        expect(real.items).toEqual([]);
        return real;
      }
      expect(args.include_issued_spans).toBe(true);
      expect(real.items.length).toBeGreaterThan(0);
      const passages = collectPublicQaEvidence(real).passages;
      recallPages.push(passages);
      if (args.query === question) {
        expect(passages[0]).toMatchObject({ isTruncated: false, pinned: true });
        primaryLabel = passages[0]?.label;
      }
      return real;
    },
    selectorChat: async (system, prompt) => {
      if (system === CURATOR_SYSTEM || system === FINAL_CURATOR_SYSTEM) {
        const findWitness = (content: string | null | undefined) => {
          const line = prompt.split("\n").find((row) => content && row.startsWith("[#") && row.includes(content));
          const id = Number(/^\[#(\d+)/u.exec(line ?? "")?.[1]);
          expect(id).toBeGreaterThan(0);
          return id;
        };
        const focal = findWitness(pointerText);
        return system === CURATOR_SYSTEM
          ? JSON.stringify({ keep: [focal], expand_adjacent: [focal], bridge_query: bridgeQuery })
          : JSON.stringify({ keep: [focal, findWitness(bridgeText)] });
      }
      const directoryHeader = /\[(D\d+ \| (R\d+)[^\]]*)\]\n[^\n]*harbor permit log/u.exec(prompt);
      expect(directoryHeader).not.toBeNull();
      directoryLabel = directoryHeader?.[2];
      expect(primaryLabel).toMatch(/^R\d+$/u);
      expect(prompt).toContain(`[1 | ${primaryLabel}`);
      return JSON.stringify({ target_person: null, relevant: [1],
        open_directory: [directoryHeader?.[1], primaryLabel], followup_query: null });
    },
    runOpenPointer: async (args) => {
      pointerArgs.push(args);
      const result = SoulOpenPointerResponseSchema.parse(await callMcpTool(client, "soul.open_pointer", args));
      expect(result.content.issued_spans?.some((span) => span.kind === "exposure")).toBe(true);
      if (args.label === directoryLabel && args.adjacent_turns === 0) {
        pointerText = result.content.content;
        expect(result.adjacent_context ?? []).toHaveLength(0);
      }
      return result;
    }
  });
  expect(pointerArgs).toEqual([
    expect.objectContaining({ label: directoryLabel, adjacent_turns: 0, byte_budget: 8_192, include_issued_spans: true }),
    expect.objectContaining({ label: primaryLabel, adjacent_turns: 2, byte_budget: 4_096, include_issued_spans: true }),
    expect.objectContaining({ label: directoryLabel, adjacent_before: 2, adjacent_after: 2, byte_budget: 4_096, include_issued_spans: true })
  ]);
  expect(recallQueries).toEqual([question, bridgeQuery, bridgeQuery]);
  expect(result.stats.actionLog.filter(({ status }) => status === "error")).toEqual([]);
  expect(recallPages[0]?.some((p) => p.content.includes(bridgeText))).toBe(false);
  expect(recallPages[1]).toContainEqual(expect.objectContaining({ content: expect.stringContaining(bridgeText), pinned: true }));
  expect(result.stats).toMatchObject({ openPointerAttempts: 3, openPointerCalls: 3, openPointerFailures: 0,
    observationStepsUsed: 2, executionStopReason: "step_budget_exhausted", step2ExpandCount: 1, step2BridgeQuery: bridgeQuery });
  expect(result.stats.actionLog).toEqual(expect.arrayContaining([
    expect.objectContaining({ step: 2, kind: "expand_adjacent", status: "ok" }),
    expect.objectContaining({ step: 2, kind: "bridge_query", status: "ok", novelCount: expect.any(Number) })
  ]));
  expect(result.stats.step2NovelCount).toBeGreaterThan(0);
  expect(pointerText).toContain("harbor permit log");
  const receipt = buildQaAnswerContextReceipt(result.delivered);
  expect(receipt.clipped).toBe(false);
  expect(receipt.context).toContain(bridgeText);
  const exposed = receipt.exposures.filter((entry) => entry.includedContentChars > 0);
  expect(exposed.filter((entry) => entry.pinned).length).toBeGreaterThan(0);
  expect(exposed.filter((entry) => !entry.pinned)).toHaveLength(0);
  expect(receipt.replayVerified).toBe(true);
  for (const entry of exposed) {
    expect(entry.spanIds.length).toBeGreaterThan(0);
    expect(entry.slicePins).toHaveLength(entry.spanIds.length);
    expect(entry.byteSpans).toHaveLength(entry.spanIds.length);
  }
  const scored = await scoreQaQuestion({
    questionId: "permit", questionType: "multi-session", isAbstention: false,
    question, questionDate: clock, goldAnswer: "test-only", delivered: result.delivered
  }, async (_system, prompt) => {
    expect(prompt).toContain(pointerText);
    expect(prompt).not.toContain("test-only");
    return '{"reasoning":"Read the opened permit log.","attested_holders":[],"insufficient":false,"final_answer":"Reference codes are recorded."}';
  }, async () => "yes");
  expect(scored.contextExposure.some((entry) => entry.includedContentChars === pointerText?.length)).toBe(true);
}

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
      expect(pointerArgs).toEqual([expect.objectContaining({
        label: prior?.label, adjacent_turns: 0, byte_budget: 8_192, include_issued_spans: true
      })]);
      expect(result.stats).toMatchObject({ openPointerAttempts: 1, openPointerCalls: 1, openPointerFailures: 0 });
      expect(openedText).toContain(opening);
      expect(result.delivered.map((p) => p.content)).toContain(openedText);
    });
  } finally {
    rmSync(snapshot.root, { recursive: true, force: true });
  }
}, 60_000);
