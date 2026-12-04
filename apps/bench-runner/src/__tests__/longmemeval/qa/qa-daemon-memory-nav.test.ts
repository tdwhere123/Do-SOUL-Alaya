import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { runAlayaMcpStdioServer } from "@do-soul/alaya/mcp-server";
import { SoulOpenPointerResponseSchema, SoulRecallPassageResponseSchema, SourceStatementSignalSchema } from "@do-soul/alaya-protocol";
import { OfficialApiGardenProvider, sourceStatementSessionInput } from "@do-soul/alaya-soul";
import { afterAll, expect, it, vi } from "vitest";
import { startBenchDaemon, type BenchDaemonHandle } from "../../../harness/daemon.js";
import { callMcpTool } from "../../../harness/daemon/runtime/daemon-mcp-support.js";
import { buildQaAnswerContextReceipt } from "../../../runs/qa/qa-answer-context.js";
import { runGroundedMemoryNavigation } from "../../../runs/qa/qa-memory-nav-bridge.js";

const boundary = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary({ ownedTemporaryFixtures: true });
});
afterAll(() => { boundary.restore(); expect(boundary.violations).toEqual([]); });

const clock = "2026-09-14T12:00:00.000Z";
const text = "I left the brass astrolabe in cabinet seven.";
const statement = { text: "The brass astrolabe is stored in cabinet seven.", relation: "astrolabe storage" };

async function publishStatement(daemon: BenchDaemonHandle) {
  const messages = [{ message_id: "recorded-user", role: "user" as const, content: text, created_at: clock }];
  const { rendered } = sourceStatementSessionInput(messages);
  const admitted = await daemon.importSourceRecord({
    source_id: "observatory-turn", source_version: "1", content_bytes: rendered.content,
    recorded_at: clock, event_time: clock, valid_from: null, valid_to: null, scope_class: "project", spans: [],
    host_occurrences: rendered.occurrences.map((occurrence) => ({
      occurrence_id: messages[occurrence.message_index]!.message_id, utf8_span: occurrence.utf8_span,
      role: "user", channel: null, author_ref: null, container_ref: null, upstream_message_ref: null,
      upstream_position: null, completeness: "complete", fidelity: occurrence.fidelity
    }))
  }, (request) => ({ namespace: "recorded-conversation", workspace_id: request.workspace_id,
    producer: "recorded-host", basis: "pinned_dataset" }));
  const compiler = new OfficialApiGardenProvider({
    injectedExtractorCapability: "cache_only",
    extractor: { extract: async () => ({ rawJson: JSON.stringify({ messages: [{ message_id: "recorded-user", statements: [statement] }] }) }) }
  });
  const [candidate] = await compiler.compile(text, { workspace_id: daemon.workspaceId, run_id: daemon.runId,
    surface_id: null, turn_messages: messages, artifact_key: admitted.record.source_id, source_root_id: admitted.record.identity });
  const signal = SourceStatementSignalSchema.parse(candidate);
  const published = await daemon.proposeMemoriesFromCompileSignals([{
    signalKind: signal.signal_kind, distilledFact: statement.text, turnContent: text, turnMessages: messages,
    evidenceRef: "observatory-statement", productionSignal: signal, productionRawPayload: signal.raw_payload,
    turnSeedIndex: 0, extractionProvider: "official_api_compile"
  }]);
  expect(published.dropped).toEqual([]);
  expect(published.seeds).toHaveLength(1);
  const seed = published.seeds[0]!;
  if (seed.kind !== "memory_entry") throw new Error("Expected a published statement memory");
  return { rootId: admitted.record.identity, memoryId: seed.memoryId, evidenceId: seed.evidenceId,
    boundSpan: rendered.occurrences[0]!.utf8_span };
}

it("grounds and corroborates a real SQLite statement memory through stdio and replays the pinned Reader exposure", async () => {
  const root = await mkdtemp(join(tmpdir(), "qa-stdio-memory-nav-"));
  let daemon: BenchDaemonHandle | undefined;
  try {
    daemon = await startBenchDaemon({ dataDirRoot: root, workspaceId: "qa-memory-stdio", runId: "qa-memory-stdio-run",
      embeddingMode: "disabled" });
    const { rootId, memoryId, evidenceId, boundSpan } = await publishStatement(daemon);
    expect(boundSpan[0]).toBeGreaterThan(0);
    const stdin = new PassThrough(), stdout = new PassThrough();
    const server = await runAlayaMcpStdioServer({
      memoryToolHandler: daemon.runtime.services.mcpMemoryToolHandler,
      contextProvider: () => ({ workspaceId: "qa-memory-stdio", runId: "qa-memory-stdio-run",
        agentTarget: "bench-runner", sessionId: "grounded-qa-stdio", surfaceId: "bench" }),
      stdin, stdout
    });
    const client = new Client({ name: "grounded-qa-stdio", version: "1.0.0" }, { capabilities: {} });
    try {
      await client.connect(new StdioServerTransport(stdout, stdin));
      const input = {
        query: "brass astrolabe storage", isoClock: clock,
        runRecall: async (args: Record<string, unknown>) => {
          const page = SoulRecallPassageResponseSchema.parse(await callMcpTool(client, "soul.recall", args));
          expect(page.items).toContainEqual(expect.objectContaining({
            kind: "memory_entry", object_id: memoryId, evidence_pointers: [evidenceId], text: statement.text
          }));
          return page;
        },
        runOpenPointer: vi.fn(async (args: Record<string, unknown>) =>
          SoulOpenPointerResponseSchema.parse(await callMcpTool(client, "soul.open_pointer", args)))
      };
      const result = await runGroundedMemoryNavigation({ ...input, knownCovered: [] });
      expect(result.errors).toEqual([]);
      expect(result).toMatchObject({ memoryHits: 1, capsuleOpens: 1, boundStatements: 1, sourceOpens: 1, groundedCount: 1,
        fullBoundCoverageCount: 1, partialBoundCoverageCount: 0,
        passages: [{ rootId, objectKind: "source_evidence", pinned: true, content: expect.stringContaining(text),
          byteSpan: [boundSpan[0], expect.any(Number)] }] });
      input.runOpenPointer.mockClear();
      const reuse = await runGroundedMemoryNavigation({ ...input, knownCovered: result.passages });
      expect(input.runOpenPointer).toHaveBeenCalledExactlyOnceWith({ object_id: evidenceId, response_view: "full" });
      expect(reuse).toMatchObject({ passages: [], corroborated: result.passages, corroboratedCount: 1,
        capsuleOpens: 1, sourceOpens: 0, groundedCount: 0, errors: [] });
      const receipt = buildQaAnswerContextReceipt(reuse.corroborated);
      const exposed = receipt.exposures.filter((entry) => entry.includedContentChars > 0);
      const exposedPinnedCount = exposed.filter((entry) => entry.pinned).length;
      const exposedUnpinnedCount = exposed.length - exposedPinnedCount;
      expect(exposedPinnedCount).toBe(1);
      expect(exposedUnpinnedCount).toBe(0);
      expect(exposed[0]).toMatchObject({ rootId, sourceTime: clock,
        sourceDisclosure: { sourceBinding: "checked_record", proofUse: "source_only" } });
      expect(receipt.replayVerified).toBe(true);
      expect(receipt.clipped).toBe(false);
      expect(receipt.context).toContain(text);
      expect(receipt.context).not.toContain(statement.text);
      expect(receipt.context).not.toContain("source-statements-v1");
    } finally {
      await client.close();
      await server.close();
    }
  } finally {
    await daemon?.shutdown();
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);
