import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { access, constants as fsConstants, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import {
  createBenchDaemonConfigDirectoryLease,
  planBenchDaemonConfigDirectory
} from "../../../../bench-runner/src/harness/daemon/daemon-config-directory.js";

const isolation = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary();
});
afterEach(() => {
  expect(isolation.violations).toEqual([]);
  vi.restoreAllMocks();
});
afterAll(() => isolation.restore());

import {
  SoulMemorySearchCompactResponseSchema,
  SoulMemorySearchResponseSchema,
  SoulOpenPointerPassageResponseSchema,
  SoulOpenPointerResponseSchema,
  SoulRecallPassageResponseSchema,
  renderPassageToolOutputText
} from "@do-soul/alaya-protocol";
import {
  EventPublisher,
  RecallService,
  RelationAssertionService,
  capableRecallConsumerDeclaration,
  fieldContractSha256
} from "@do-soul/alaya-core";
import {
  SqliteEventLogRepo,
  SqliteEvidenceCapsuleRepo,
  SqliteFieldSourceRecordRepo,
  SqliteRelationAssertionRepo,
  SqliteRelationRecallReader,
  SqliteSourceRootRecallReader,
  type StorageDatabase
} from "@do-soul/alaya-storage";
import { ALAYA_SYSEXITS, createAlayaCliBridge } from "../../cli/bridge.js";
import { createToolsCommand } from "../../cli/tools.js";
import { createMcpMemoryToolHandler } from "../../mcp-memory/tool/tool-handler.js";
import { createAlayaMcpServer, runAlayaMcpStdioServer } from "../../mcp/server/mcp-server.js";
import { materializeWorkspaceSessionStructuralRelations } from "../../runtime/garden-wiring/session-structural-relations.js";
import { createDependencies } from "../../../../../packages/core/src/__tests__/recall/recall-service-test-fixtures.js";
import { createDeps } from "../mcp-memory/tool/mcp-memory-tool-handler-fixture.js";
import { CLOCK, WS, withIndexedSources } from "../runtime/recall/source-semantic-index-acquisition.test-support.js";

class PipeClientTransport {
  public onclose?: () => void;
  public onerror?: (error: Error) => void;
  public onmessage?: (message: unknown) => void;
  private buffer = "";

  public constructor(
    private readonly readable: PassThrough,
    private readonly writable: PassThrough
  ) {}

  public async start(): Promise<void> {
    this.readable.on("data", (chunk: Buffer | string) => {
      this.buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      let newline = this.buffer.indexOf("\n");
      while (newline >= 0) {
        const line = this.buffer.slice(0, newline).replace(/\r$/, "");
        this.buffer = this.buffer.slice(newline + 1);
        if (line.length > 0) this.onmessage?.(JSON.parse(line) as unknown);
        newline = this.buffer.indexOf("\n");
      }
    });
  }

  public async send(message: unknown): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.writable.write(`${JSON.stringify(message)}\n`, (error) => {
        if (error !== undefined && error !== null) reject(error);
        else resolve();
      });
    });
  }

  public async close(): Promise<void> {
    this.readable.destroy();
    this.writable.end();
    this.onclose?.();
  }
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function createAssertionService(database: StorageDatabase) {
  const eventLogRepo = new SqliteEventLogRepo(database);
  const eventPublisher = new EventPublisher({
    eventLogRepo,
    runtimeNotifier: { notify: async () => undefined, notifyEntry: async () => undefined },
    runHotStateService: { apply: () => undefined }
  });
  return new RelationAssertionService({
    repo: new SqliteRelationAssertionRepo(database),
    eventPublisher,
    eventHistory: eventLogRepo
  });
}

function createCliBridgeForTest(
  handler: ReturnType<typeof createMcpMemoryToolHandler>,
  workspaceId: string
) {
  const stdoutStream = new PassThrough();
  const chunks: string[] = [];
  stdoutStream.on("data", (chunk: Buffer | string) => {
    chunks.push(typeof chunk === "string" ? chunk : chunk.toString("utf8"));
  });
  const bridge = createAlayaCliBridge(
    { startupSteps: [] },
    { stdin: new PassThrough(), stdout: stdoutStream, stderr: new PassThrough(), env: {} }
  );
  bridge.registerSubcommand(createToolsCommand({
    handler,
    defaultWorkspaceId: workspaceId,
    defaultRunId: null,
    defaultAgentTarget: "codex"
  }));
  return { bridge, readStdout: () => chunks.join("") };
}

describe("MCP passage response_view real stdio + SQLite + CLI boundary", () => {
  it("delivers validated passage structuredContent and protocol-rendered text over real stdio pipe, reuses/issues adjacent child labels, and preserves legacy JSON & CLI JSON", async () => {
    const sources = [
      {
        id: "host-session:conv:r0",
        text: "User: We visited Lantern Archive for the rare atlas.",
        eventTime: "2026-09-10T10:00:00.000Z",
        vector: [1, 0, 0]
      },
      {
        id: "host-session:conv:r1",
        text: "Assistant: The third vault at Lantern Archive stays locked overnight.",
        eventTime: "2026-09-11T10:00:00.000Z",
        vector: [1, 0, 0]
      },
      {
        id: "host-session:conv:r2",
        text: "User: Check the archivist logbook at dawn.",
        eventTime: "2026-09-12T10:00:00.000Z",
        vector: [0.2, 0.98, 0]
      }
    ];

    await withIndexedSources(sources, async (fixture) => {
      const { database } = fixture;
      const r0 = fixture.targets.find((row) => row.source_id === sources[0]!.id)!.target.root_id;
      const r1 = fixture.targets.find((row) => row.source_id === sources[1]!.id)!.target.root_id;
      const r2 = fixture.targets.find((row) => row.source_id === sources[2]!.id)!.target.root_id;
      const insertMsg = database.connection.prepare(
        `INSERT INTO host_session_messages (workspace_id, container_key, message_id, position, container_scope, container_id, role, completeness, fidelity, host_reported_at, content_digest, run_id, producer, admitted_at, pending_body, round_index, round_root_id)
         VALUES (?, 'conv-key', ?, ?, 'session', 'conv', 'user', 'complete', 'original_bytes', ?, ?, 'run-cf', 'test', ?, NULL, ?, ?)`
      );
      insertMsg.run(WS, "m-0", 0, sources[0]!.eventTime, sha256Hex("r0"), CLOCK, 0, r0);
      insertMsg.run(WS, "m-1", 1, sources[1]!.eventTime, sha256Hex("r1"), CLOCK, 1, r1);
      insertMsg.run(WS, "m-2", 2, sources[2]!.eventTime, sha256Hex("r2"), CLOCK, 2, r2);
      await materializeWorkspaceSessionStructuralRelations({
        database,
        assertionService: createAssertionService(database),
        workspaceId: WS,
        useSourceRecordedTime: true
      });

      const snapshotClient = await fixture.openClient();
      const baseDeps = createDeps();
      const handler = createMcpMemoryToolHandler({
        ...baseDeps,
        memoryService: {
          ...baseDeps.memoryService,
          findByIdScoped: async (objectId, workspaceId) =>
            workspaceId === WS
              ? await baseDeps.memoryService.findByIdScoped(objectId, "ws1")
              : await baseDeps.memoryService.findByIdScoped(objectId, workspaceId)
        },
        now: () => CLOCK,
        fieldSource: new SqliteSourceRootRecallReader(
          new SqliteFieldSourceRecordRepo(database, fieldContractSha256),
          new SqliteEvidenceCapsuleRepo(database),
          new SqliteRelationRecallReader(database)
        ),
        recallService: new RecallService({
          ...createDependencies().dependencies,
          now: () => CLOCK,
          readSnapshot: snapshotClient.readSnapshot,
          conditionalFieldPort: snapshotClient.conditionalFieldPort,
          activeConstraintsPort: snapshotClient.activeConstraintsPort
        })
      });

      const clientToServer = new PassThrough();
      const serverToClient = new PassThrough();
      const server = await runAlayaMcpStdioServer({
        memoryToolHandler: handler,
        contextProvider: () => ({
          workspaceId: WS,
          runId: null,
          agentTarget: "codex",
          sessionId: "passage-stdio-pipe"
        }),
        stdin: clientToServer,
        stdout: serverToClient
      });
      const client = new Client({ name: "passage-stdio-client", version: "test" }, { capabilities: {} });

      try {
        await client.connect(new PipeClientTransport(serverToClient, clientToServer));

        const baseArgs = {
          ...capableRecallConsumerDeclaration(),
          query: "Lantern Archive",
          scope_class: "project",
          dimension: null,
          domain_tags: null,
          max_results: 1,
          result_kind_view: "source_only"
        };

        // 1. Passage soul.recall over real stdio pipe.
        const passageCall = await client.callTool({
          name: "soul.recall",
          arguments: { ...baseArgs, response_view: "passage" }
        });
        expect(passageCall.isError).toBeUndefined();
        const passageStructured = passageCall.structuredContent as { ok: true; tool_name: string; output: unknown };
        const passagePage = SoulRecallPassageResponseSchema.parse(passageStructured.output);
        expect((passageCall.content as Array<{ type: string; text: string }>)[0]!.text)
          .toBe(renderPassageToolOutputText(passagePage));
        expect(JSON.stringify({
          items: passagePage.items,
          directory: passagePage.directory,
          shared_qualifiers: passagePage.shared_qualifiers
        })).not.toContain("sha256:");
        expect(passagePage.items.length).toBeGreaterThan(0);

        // 2. Open R01 with adjacent_turns: 2 in passage view -> reuses parent delivery label for on-page neighbor.
        const openPassageCall = await client.callTool({
          name: "soul.open_pointer",
          arguments: {
            delivery_id: passagePage.delivery_id,
            label: "R01",
            adjacent_turns: 2,
            response_view: "passage"
          }
        });
        expect(openPassageCall.isError).toBeUndefined();
        const openStructured = openPassageCall.structuredContent as { ok: true; tool_name: string; output: unknown };
        const openPassage = SoulOpenPointerPassageResponseSchema.parse(openStructured.output);
        expect((openPassageCall.content as Array<{ type: string; text: string }>)[0]!.text)
          .toBe(renderPassageToolOutputText(openPassage));
        expect(JSON.stringify(openPassage)).not.toContain("sha256:");
        expect(openPassage.adjacent?.length).toBeGreaterThan(0);

        // On-page adjacent neighbor reuses parent delivery_id and directory label.
        const firstAdj = openPassage.adjacent![0]!;
        expect(firstAdj.delivery_id).toBe(passagePage.delivery_id);
        expect(firstAdj.label).toBe("R02");
        const followAdj = await client.callTool({
          name: "soul.open_pointer",
          arguments: {
            delivery_id: firstAdj.delivery_id!,
            label: firstAdj.label!,
            response_view: "passage"
          }
        });
        expect(followAdj.isError).toBeUndefined();
        const followAdjParsed = SoulOpenPointerPassageResponseSchema.parse(
          (followAdj.structuredContent as { ok: true; output: unknown }).output
        );
        expect((followAdj.content as Array<{ type: string; text: string }>)[0]!.text)
          .toBe(renderPassageToolOutputText(followAdjParsed));

        // 2b. Real stdio pipe byte-limited partial read (byte_budget: 24) + follow-up read completing the body.
        const partialCall = await client.callTool({
          name: "soul.open_pointer",
          arguments: {
            delivery_id: passagePage.delivery_id,
            label: "R01",
            byte_budget: 24,
            response_view: "passage"
          }
        });
        expect(partialCall.isError).toBeUndefined();
        const partialPassage = SoulOpenPointerPassageResponseSchema.parse(
          (partialCall.structuredContent as { ok: true; output: unknown }).output
        );
        if (partialPassage.item.kind !== "source_passage") throw new Error("expected source_passage");
        expect(partialPassage.item.coverage.more_before).toBe(false);
        expect(partialPassage.item.coverage.more_after).toBe(true);
        const splitOffset = partialPassage.item.coverage.next_offset!;
        expect(splitOffset).toBeGreaterThan(0);
        expect(splitOffset).toBeLessThanOrEqual(24);
        expect(partialPassage.item.coverage.covered_intervals).toEqual([{ start_byte: 0, end_byte: splitOffset }]);
        expect((partialCall.content as Array<{ type: string; text: string }>)[0]!.text)
          .toContain(`[GAP | bytes ${splitOffset}.. | unread suffix; next_offset=${splitOffset}]`);

        const tailCall = await client.callTool({
          name: "soul.open_pointer",
          arguments: {
            delivery_id: passagePage.delivery_id,
            label: "R01",
            start_offset: splitOffset,
            response_view: "passage"
          }
        });
        expect(tailCall.isError).toBeUndefined();
        const tailPassage = SoulOpenPointerPassageResponseSchema.parse(
          (tailCall.structuredContent as { ok: true; output: unknown }).output
        );
        if (tailPassage.item.kind !== "source_passage") throw new Error("expected source_passage");
        expect(tailPassage.item.coverage.more_before).toBe(true);
        expect(tailPassage.item.coverage.more_after).toBe(false);
        expect(tailPassage.item.coverage.next_offset).toBe(0);
        if (openPassage.item.kind !== "source_passage") throw new Error("expected source_passage");
        expect(`${partialPassage.item.fragments[0]!.text}${tailPassage.item.fragments[0]!.text}`)
          .toBe(openPassage.item.fragments[0]!.text);

        // 3. Empty-at-end open read preserves requested_offset and more_after: false.
        const endOffset = openPassage.item.coverage.covered_intervals[0]!.end_byte;
        const emptyEndCall = await client.callTool({
          name: "soul.open_pointer",
          arguments: {
            delivery_id: passagePage.delivery_id,
            label: "R01",
            start_offset: endOffset,
            response_view: "passage"
          }
        });
        expect(emptyEndCall.isError).toBeUndefined();
        const emptyEndPassage = SoulOpenPointerPassageResponseSchema.parse(
          (emptyEndCall.structuredContent as { ok: true; output: unknown }).output
        );
        if (emptyEndPassage.item.kind !== "source_passage") throw new Error("expected source_passage");
        expect(emptyEndPassage.item.coverage).toMatchObject({
          covered_intervals: [],
          more_before: true,
          more_after: false,
          next_offset: 0,
          requested_offset: endOffset
        });
        expect((emptyEndCall.content as Array<{ type: string; text: string }>)[0]!.text)
          .toContain(`empty read at offset ${endOffset}; retained end reached`);

        // 4. Governed object_id open with response_view: "passage" works and rejects response_view: "compact".
        const memPassageCall = await client.callTool({
          name: "soul.open_pointer",
          arguments: { object_id: "mem1", response_view: "passage" }
        });
        expect(memPassageCall.isError).toBeUndefined();
        const memPassage = SoulOpenPointerPassageResponseSchema.parse(
          (memPassageCall.structuredContent as { ok: true; output: unknown }).output
        );
        expect(memPassage.item.kind).toBe("memory_entry");
        expect((memPassageCall.content as Array<{ type: string; text: string }>)[0]!.text)
          .toBe(renderPassageToolOutputText(memPassage));

        const invalidCompactOpen = await client.callTool({
          name: "soul.open_pointer",
          arguments: { object_id: "mem1", response_view: "compact" }
        });
        expect(invalidCompactOpen.isError).toBe(true);
        expect((invalidCompactOpen.content as Array<{ type: string; text: string }>)[0]!.text)
          .toBe(JSON.stringify(invalidCompactOpen.structuredContent));

        // 5. Legacy full and compact views stay JSON.stringify(structuredContent).
        const legacyFull = await client.callTool({ name: "soul.recall", arguments: baseArgs });
        expect(legacyFull.isError).toBeUndefined();
        SoulMemorySearchResponseSchema.parse((legacyFull.structuredContent as { output: unknown }).output);
        expect((legacyFull.content as Array<{ type: string; text: string }>)[0]!.text)
          .toBe(JSON.stringify(legacyFull.structuredContent));

        const legacyCompact = await client.callTool({
          name: "soul.recall",
          arguments: { ...baseArgs, response_view: "compact" }
        });
        expect(legacyCompact.isError).toBeUndefined();
        SoulMemorySearchCompactResponseSchema.parse((legacyCompact.structuredContent as { output: unknown }).output);
        expect((legacyCompact.content as Array<{ type: string; text: string }>)[0]!.text)
          .toBe(JSON.stringify(legacyCompact.structuredContent));

        const legacyOpen = await client.callTool({
          name: "soul.open_pointer",
          arguments: { delivery_id: passagePage.delivery_id, label: "R01", response_view: "full" }
        });
        expect(legacyOpen.isError).toBeUndefined();
        SoulOpenPointerResponseSchema.parse((legacyOpen.structuredContent as { output: unknown }).output);
        expect((legacyOpen.content as Array<{ type: string; text: string }>)[0]!.text)
          .toBe(JSON.stringify(legacyOpen.structuredContent));

        // 6. Error paths (unknown label + real cross-workspace invocation) stay JSON + isError: true.
        const errCall = await client.callTool({
          name: "soul.open_pointer",
          arguments: { delivery_id: passagePage.delivery_id, label: "R99", response_view: "passage" }
        });
        expect(errCall.isError).toBe(true);
        expect((errCall.content as Array<{ type: string; text: string }>)[0]!.text)
          .toBe(JSON.stringify(errCall.structuredContent));

        const foreignServer = createAlayaMcpServer({
          memoryToolHandler: handler,
          contextProvider: () => ({
            workspaceId: "ws-foreign",
            runId: null,
            agentTarget: "codex",
            sessionId: "foreign-session"
          })
        });
        const foreignClient = new Client({ name: "foreign-client", version: "test" }, { capabilities: {} });
        const [foreignClientTransport, foreignServerTransport] = InMemoryTransport.createLinkedPair();
        await foreignServer.connect(foreignServerTransport);
        await foreignClient.connect(foreignClientTransport);
        try {
          const crossWorkspaceCall = await foreignClient.callTool({
            name: "soul.open_pointer",
            arguments: { delivery_id: passagePage.delivery_id, label: "R01", response_view: "passage" }
          });
          expect(crossWorkspaceCall.isError).toBe(true);
          expect(crossWorkspaceCall.structuredContent).toMatchObject({
            ok: false,
            error: { code: "NOT_FOUND" }
          });
          expect((crossWorkspaceCall.content as Array<{ type: string; text: string }>)[0]!.text)
            .toBe(JSON.stringify(crossWorkspaceCall.structuredContent));
        } finally {
          await foreignClient.close();
          await foreignServer.close();
        }

        // 7. CLI `alaya tools call` emits valid machine-readable JSON on stdout even for response_view: "passage".
        const cli = createCliBridgeForTest(handler, WS);
        const cliResult = await cli.bridge.dispatch([
          "tools",
          "call",
          "soul.recall",
          JSON.stringify({ ...baseArgs, response_view: "passage" })
        ]);
        expect(cliResult.exitCode).toBe(ALAYA_SYSEXITS.OK);
        const cliParsed = SoulRecallPassageResponseSchema.parse(JSON.parse(cli.readStdout()));
        expect(cliParsed.response_view).toBe("passage");
      } finally {
        await client.close();
        await server.close();
      }
    });
  }, 30_000);

  it("issues bounded child delivery for off-page adjacent turn without mutating parent delivery labels", async () => {
    // Leave directory slots for structural neighbors after the ranked pool.
    const filler = Array.from({ length: 26 }, (_, idx) => ({
      id: `host-session:filler:${idx}`,
      text: `User: Filler Lantern Archive note ${idx}.`,
      eventTime: `2026-09-0${(idx % 8) + 1}T10:00:00.000Z`,
      vector: [0.95, 0.05, 0]
    }));
    const conversation = [
      {
        id: "host-session:conv:turn-0",
        text: "User: First turn about UniqueBeacon Lantern Archive.",
        eventTime: "2026-09-10T10:00:00.000Z",
        vector: [1, 0, 0]
      },
      {
        id: "host-session:conv:turn-1",
        text: "Assistant: The middle turn mentions a brass key.",
        eventTime: "2026-09-10T11:00:00.000Z",
        indexed: false as const
      },
      {
        id: "host-session:conv:turn-2",
        text: "User: Off-page two-hop reply about oolong tea.",
        eventTime: "2026-09-12T10:00:00.000Z",
        indexed: false as const
      },
      {
        id: "host-session:conv:turn-3",
        text: "Assistant: Filler turn about a separate errand.",
        eventTime: "2026-09-13T10:00:00.000Z",
        indexed: false as const
      }
    ];
    const sources = [
      ...conversation,
      {
        id: "host-session:in-window:note",
        text: "User: Lantern Archive note about a blue envelope.",
        eventTime: "2026-09-10T12:00:00.000Z",
        vector: [0.96, 0.04, 0]
      },
      ...filler
    ];

    await withIndexedSources(sources, async (fixture) => {
      const { database } = fixture;
      const sourceRecords = new SqliteFieldSourceRecordRepo(database, fieldContractSha256);
      const insertMsg = database.connection.prepare(
        `INSERT INTO host_session_messages (workspace_id, container_key, message_id, position, container_scope, container_id, role, completeness, fidelity, host_reported_at, content_digest, run_id, producer, admitted_at, pending_body, round_index, round_root_id)
         VALUES (?, 'conv-offpage', ?, ?, 'session', 'conv-offpage', 'user', 'complete', 'original_bytes', ?, ?, 'run-cf', 'test', ?, NULL, ?, ?)`
      );
      for (const [index, source] of conversation.entries()) {
        const rootId = sourceRecords.findCurrent(WS, source.id)!.record_id;
        insertMsg.run(WS, `m-${index}`, index, source.eventTime, sha256Hex(`r${index}`), CLOCK, index, rootId);
      }
      await materializeWorkspaceSessionStructuralRelations({
        database,
        assertionService: createAssertionService(database),
        workspaceId: WS,
        useSourceRecordedTime: true
      });

      const snapshotClient = await fixture.openClient();
      const baseDeps = createDeps();
      const handler = createMcpMemoryToolHandler({
        ...baseDeps,
        memoryService: {
          ...baseDeps.memoryService,
          findByIdScoped: async (objectId, workspaceId) =>
            workspaceId === WS
              ? await baseDeps.memoryService.findByIdScoped(objectId, "ws1")
              : await baseDeps.memoryService.findByIdScoped(objectId, workspaceId)
        },
        now: () => CLOCK,
        fieldSource: new SqliteSourceRootRecallReader(
          new SqliteFieldSourceRecordRepo(database, fieldContractSha256),
          new SqliteEvidenceCapsuleRepo(database),
          new SqliteRelationRecallReader(database)
        ),
        recallService: new RecallService({
          ...createDependencies().dependencies,
          now: () => CLOCK,
          readSnapshot: snapshotClient.readSnapshot,
          conditionalFieldPort: snapshotClient.conditionalFieldPort,
          activeConstraintsPort: snapshotClient.activeConstraintsPort
        })
      });

      const server = createAlayaMcpServer({
        memoryToolHandler: handler,
        contextProvider: () => ({
          workspaceId: WS,
          runId: null,
          agentTarget: "codex",
          sessionId: "passage-offpage-child"
        })
      });
      const client = new Client({ name: "passage-offpage-client", version: "test" }, { capabilities: {} });
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      await server.connect(serverTransport);
      await client.connect(clientTransport);

      try {
        const recallArguments = {
          ...capableRecallConsumerDeclaration(),
          query: "UniqueBeacon Lantern Archive",
          scope_class: "project",
          dimension: null,
          domain_tags: null,
          max_results: 1,
          result_kind_view: "source_only",
          response_view: "passage"
        };
        const unfilteredCall = await client.callTool({ name: "soul.recall", arguments: recallArguments });
        const unfiltered = SoulRecallPassageResponseSchema.parse(
          (unfilteredCall.structuredContent as { output: unknown }).output
        );
        expect(unfiltered.directory?.find((entry) => entry.line.includes("oolong tea")))
          .toMatchObject({ in_pool: false });
        expect(unfiltered.directory?.some((entry) => entry.in_pool && entry.line.includes("Filler"))).toBe(true);
        expect(unfiltered.directory?.some((entry) => !entry.in_pool && entry.line.includes("Filler"))).toBe(true);

        const recallCall = await client.callTool({
          name: "soul.recall",
          arguments: {
            ...recallArguments,
            since: "2026-09-10T00:00:00.000Z",
            until: "2026-09-10T23:59:59.999Z"
          }
        });
        const page = SoulRecallPassageResponseSchema.parse(
          (recallCall.structuredContent as { output: unknown }).output
        );
        expect(page.items).toHaveLength(1);
        expect(page.directory?.find((entry) => entry.line.includes("blue envelope")))
          .toMatchObject({ in_pool: true });
        expect(page.directory?.find((entry) => entry.line.includes("brass key")))
          .toMatchObject({ in_pool: false });
        expect((page.directory ?? []).some((d) => d.line.includes("oolong tea"))).toBe(false);
        expect((page.directory ?? []).some((d) => d.line.includes("Filler"))).toBe(false);

        const openWithAdj = await client.callTool({
          name: "soul.open_pointer",
          arguments: {
            delivery_id: page.delivery_id,
            label: "R01",
            adjacent_turns: 2,
            response_view: "passage"
          }
        });
        const opened = SoulOpenPointerPassageResponseSchema.parse(
          (openWithAdj.structuredContent as { output: unknown }).output
        );
        expect(opened.adjacent).toHaveLength(2);
        const childAdj = opened.adjacent!.find((adj) => adj.step === 2)!;
        expect(childAdj.delivery_id).toBeDefined();
        expect(childAdj.delivery_id).not.toBe(page.delivery_id);
        expect(childAdj.label).toBe("R01");

        // Parent delivery's R01 still resolves to turn-0, NOT mutated to turn-2.
        const parentR01 = await client.callTool({
          name: "soul.open_pointer",
          arguments: { delivery_id: page.delivery_id, label: "R01", response_view: "passage" }
        });
        const parentItem = SoulOpenPointerPassageResponseSchema.parse(
          (parentR01.structuredContent as { output: unknown }).output
        ).item;
        if (parentItem.kind !== "source_passage") throw new Error("expected source_passage");
        expect(parentItem.fragments[0]!.text).toContain("UniqueBeacon");

        // Child delivery's R01 resolves to turn-2.
        const childR01 = await client.callTool({
          name: "soul.open_pointer",
          arguments: { delivery_id: childAdj.delivery_id!, label: childAdj.label!, response_view: "passage" }
        });
        const childItem = SoulOpenPointerPassageResponseSchema.parse(
          (childR01.structuredContent as { output: unknown }).output
        ).item;
        if (childItem.kind !== "source_passage") throw new Error("expected source_passage");
        expect(childItem.fragments[0]!.text).toContain("oolong tea");
      } finally {
        await client.close();
        await server.close();
      }
    });
  }, 30_000);

  it("emits valid machine-readable passage JSON on stdout from the real built CLI subprocess (bin/alaya.mjs)", async () => {
    const binPath = fileURLToPath(new URL("../../../../../bin/alaya.mjs", import.meta.url));
    const bridgeDistPath = fileURLToPath(
      new URL("../../../../../apps/core-daemon/dist/cli/bridge.js", import.meta.url)
    );
    await access(bridgeDistPath, fsConstants.R_OK);

    const tempRoot = await mkdtemp(join(tmpdir(), "alaya-passage-cli-"));
    const configLease = createBenchDaemonConfigDirectoryLease(planBenchDaemonConfigDirectory(tempRoot));
    await configLease.prepare();

    const runCli = (args: readonly string[], env: NodeJS.ProcessEnv) =>
      new Promise<{ exitCode: number; stdout: string; stderr: string }>((resolve, reject) => {
        const child = spawn(process.execPath, [binPath, ...args], {
          cwd: tempRoot,
          env,
          stdio: ["ignore", "pipe", "pipe"]
        });
        let stdout = "";
        let stderr = "";
        const timeout = setTimeout(() => {
          child.kill("SIGKILL");
          reject(new Error(`Built CLI timed out: node bin/alaya.mjs ${args.join(" ")}`));
        }, 45_000);
        child.stdout.on("data", (chunk: Buffer | string) => {
          stdout += chunk.toString();
        });
        child.stderr.on("data", (chunk: Buffer | string) => {
          stderr += chunk.toString();
        });
        child.on("error", (error) => {
          clearTimeout(timeout);
          reject(error);
        });
        child.on("close", (code) => {
          clearTimeout(timeout);
          resolve({ exitCode: code ?? -1, stdout, stderr });
        });
      });

    try {
      const homeDir = join(tempRoot, "home");
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        ALAYA_CONFIG_DIR: configLease.path,
        DATA_DIR: join(tempRoot, "data"),
        HOME: homeDir,
        USERPROFILE: homeDir,
        XDG_CONFIG_HOME: join(tempRoot, "xdg-config"),
        CODEX_HOME: join(tempRoot, "codex-home"),
        ALAYA_ENABLE_EMBEDDING_SUPPLEMENT: "false"
      };
      const install = await runCli(
        [
          "install",
          "--non-interactive",
          JSON.stringify({
            db_path: join(tempRoot, "data", "alaya.db"),
            embedding_enabled: false,
            default_workspace: "workspace-passage-cli",
            worktree_enabled: false
          }),
          "--json"
        ],
        env
      );
      expect(install.exitCode, install.stderr).toBe(0);

      const recall = await runCli(
        [
          "tools",
          "call",
          "soul.recall",
          JSON.stringify({
            ...capableRecallConsumerDeclaration(),
            query: "Lantern Archive",
            scope_class: "project",
            dimension: null,
            domain_tags: null,
            max_results: 3,
            response_view: "passage"
          })
        ],
        env
      );
      expect(recall.exitCode, recall.stderr).toBe(0);
      const parsed = SoulRecallPassageResponseSchema.parse(JSON.parse(recall.stdout));
      expect(parsed.response_view).toBe("passage");
      expect(parsed.passage_kind).toBe("page");
    } finally {
      await rm(tempRoot, { recursive: true, force: true });
    }
  }, 60_000);

  it("fails closed without acknowledging or recording delivery/labels when even the base passage exceeds max_encoded_bytes, and forwards handler-dropped enrichment to acknowledge_delivery", async () => {
    const { indexEntryCacheKey } = await import("@do-soul/alaya-protocol");

    const sources = [
      { id: "host-session:oversize:0", text: "User: Lantern Archive oversized passage budget check turn zero.", eventTime: "2026-09-10T10:00:00.000Z", vector: [1, 0, 0] },
      { id: "host-session:oversize:1", text: "Assistant: Second turn in the directory list for budget tightening.", eventTime: "2026-09-11T10:00:00.000Z", vector: [0.8, 0.2, 0] }
    ];

    await withIndexedSources(sources, async (fixture) => {
      const snapshotClient = await fixture.openClient();
      const realRecall = new RecallService({
        ...createDependencies().dependencies,
        now: () => CLOCK,
        readSnapshot: snapshotClient.readSnapshot,
        conditionalFieldPort: snapshotClient.conditionalFieldPort,
        activeConstraintsPort: snapshotClient.activeConstraintsPort
      });

      // (a) Oversized base passage: max_encoded_bytes smaller than even the directory-free base passage!
      const baseDepsA = createDeps();
      const recordDeliverySpyA = vi.spyOn(baseDepsA.trustStateRecorder, "recordDelivery");
      const ackSpyA = vi.fn(async (_idx: unknown, _prevs: unknown, _enrich: unknown) => undefined);
      const discardSpyA = vi.fn(async () => undefined);
      let observedIssuedDeliveryId: string | undefined;

      const handlerOversized = createMcpMemoryToolHandler({
        ...baseDepsA,
        now: () => CLOCK,
        fieldSource: new SqliteSourceRootRecallReader(
          new SqliteFieldSourceRecordRepo(fixture.database, fieldContractSha256),
          new SqliteEvidenceCapsuleRepo(fixture.database),
          new SqliteRelationRecallReader(fixture.database)
        ),
        recallService: {
          recall: async (params) => {
            const real = await realRecall.recall(params);
            observedIssuedDeliveryId = real.issued_delivery_id === undefined ? undefined : `delivery_${real.issued_delivery_id}`;
            return {
              ...real,
              execution_receipt: real.execution_receipt === undefined
                ? undefined
                : {
                    ...real.execution_receipt,
                    compile_input: {
                      ...real.execution_receipt.compile_input,
                      view: {
                        ...real.execution_receipt.compile_input.view!,
                        delivery_budget: { max_total_tokens: 4000, max_encoded_bytes: 120 }
                      }
                    }
                  },
              acknowledge_delivery: async (idx, prevs, enrich, proj) => {
                await ackSpyA(idx, prevs, enrich);
                await real.acknowledge_delivery?.(idx, prevs, enrich, proj);
              },
              discard_delivery: async () => {
                await discardSpyA();
                await real.discard_delivery?.();
              }
            };
          }
        }
      });

      const oversizedResult = await handlerOversized.call({
        toolName: "soul.recall",
        arguments: {
          ...capableRecallConsumerDeclaration(),
          query: "Lantern Archive",
          scope_class: "project",
          dimension: null,
          domain_tags: null,
          max_results: 1,
          result_kind_view: "source_only",
          response_view: "passage"
        },
        context: { workspaceId: WS, runId: null, agentTarget: "codex", sessionId: "oversized-base" }
      });
      expect(oversizedResult.ok).toBe(false);
      if (oversizedResult.ok) throw new Error("expected error");
      expect(oversizedResult.error.code).toBe("CONFLICT");
      expect(discardSpyA).toHaveBeenCalledTimes(1);
      expect(ackSpyA).not.toHaveBeenCalled();
      expect(recordDeliverySpyA).not.toHaveBeenCalled();
      expect(observedIssuedDeliveryId).toBeDefined();
      // Label store MUST NOT have recorded the rejected delivery!
      const openRejected = await handlerOversized.call({
        toolName: "soul.open_pointer",
        arguments: { delivery_id: observedIssuedDeliveryId!, label: "R01", response_view: "passage" },
        context: { workspaceId: WS, runId: null, agentTarget: "codex", sessionId: "oversized-base" }
      });
      expect(openRejected.ok).toBe(false);
      if (openRejected.ok) throw new Error("expected error");
      expect(openRejected.error.code).toBe("NOT_FOUND");

      // (b) Handler drops enrichment under a tight max_encoded_bytes ceiling -> passes null to acknowledge_delivery!
      const baseDepsB = createDeps();
      const ackEnrichmentCalls: unknown[] = [];
      const handlerDropEnrich = createMcpMemoryToolHandler({
        ...baseDepsB,
        now: () => CLOCK,
        recallService: {
          recall: async (params) => {
            const real = await realRecall.recall(params);
            const firstEntry = real.index.entries[0]!;
            const entryKey = indexEntryCacheKey(firstEntry);
            const spanEnd = firstEntry.target.kind === "source_evidence" && firstEntry.target.span !== undefined
              ? firstEntry.target.span.content_end : 0;
            const syntheticFrag = {
              start_byte: spanEnd + 10,
              end_byte: spanEnd + 10 + 3000,
              text: "x".repeat(3000),
              recorded_role: "assistant"
            };
            const baseCeiling = Buffer.byteLength(JSON.stringify(real.index), "utf8") + 1500;
            return {
              ...real,
              passage_enrichment: { [entryKey]: { extra_fragments: [syntheticFrag] } },
              execution_receipt: real.execution_receipt === undefined
                ? undefined
                : {
                    ...real.execution_receipt,
                    compile_input: {
                      ...real.execution_receipt.compile_input,
                      view: {
                        ...real.execution_receipt.compile_input.view!,
                        delivery_budget: { max_total_tokens: 4000, max_encoded_bytes: baseCeiling }
                      }
                    }
                  },
              acknowledge_delivery: async (idx, prevs, enrich, proj) => {
                ackEnrichmentCalls.push(enrich);
                await real.acknowledge_delivery?.(idx, prevs, enrich, proj);
              }
            };
          }
        }
      });

      const dropResult = await handlerDropEnrich.call({
        toolName: "soul.recall",
        arguments: {
          ...capableRecallConsumerDeclaration(),
          query: "Lantern Archive",
          scope_class: "project",
          dimension: null,
          domain_tags: null,
          max_results: 1,
          result_kind_view: "source_only",
          response_view: "passage"
        },
        context: { workspaceId: WS, runId: null, agentTarget: "codex", sessionId: "drop-enrich" }
      });
      expect(dropResult.ok, JSON.stringify(dropResult)).toBe(true);
      if (!dropResult.ok) throw new Error("expected ok");
      const dropPassage = SoulRecallPassageResponseSchema.parse(dropResult.output);
      expect(dropPassage.items[0]?.kind === "source_passage" ? dropPassage.items[0].fragments : []).toHaveLength(1);
      expect(ackEnrichmentCalls).toEqual([null]);

      // (c) Repeated worker dispatch acknowledgment with altered passage_enrichment MUST fail closed with CONFLICT
      //     and emit zero conflicting delivery_settlement events!
      const { runOperation } = await import("../../runtime/recall-read-worker/dispatch.js");
      const { prepareWorkerDelivery } = await import("../../runtime/recall-read-worker/prepared-delivery.js");
      const { SourceSemanticObserver } = await import("../../runtime/recall-read-worker/source-semantic-observation.js");
      const { createRecallReadWorkerRuntime } = await import("../../runtime/recall-read-worker/runtime.js");
      const fakeRuntime = createRecallReadWorkerRuntime(fixture.database);
      {
        let issuedCount = 0;
        const prepId = prepareWorkerDelivery(
          fakeRuntime,
          {
            index: {
              schema_version: 1,
              query_id: "q-retry",
              snapshot_id: "s-retry",
              interpretation_id: "i-retry",
              as_of: CLOCK,
              result_version: "1",
              representation: { page_budget: 1, disclosure_codec: "default" },
              entries: [],
              continuation: null,
              completeness: { logical_index: "complete", payload: "complete", explanations: "complete" },
              product_updates: []
            } as never,
            execution_receipt: { schema_version: 1, workspace_id: WS } as never,
            issue: () => { issuedCount += 1; return "deliv-retry"; }
          },
          {}
        );
        const obsFirst = new SourceSemanticObserver(1, { max_events: 64, max_bytes: 65_536 });
        await runOperation(
          fakeRuntime,
          {
            protocol_version: 3,
            id: 1,
            operation: "conditionalField.acknowledge",
            payload: {
              preparation_id: prepId,
              issued_entry_ids: [],
              previews: {},
              passage_enrichment: null,
              passage_projection: { include_directory: false, include_continuity: false, include_attribution: false }
            }
          },
          obsFirst
        );
        expect(issuedCount).toBe(1);
        expect(obsFirst.finish("success").events.filter((e) => e.kind === "delivery_settlement")).toHaveLength(1);

        // Identical retry succeeds idempotently.
        const obsSame = new SourceSemanticObserver(2, { max_events: 64, max_bytes: 65_536 });
        await runOperation(
          fakeRuntime,
          {
            protocol_version: 3,
            id: 2,
            operation: "conditionalField.acknowledge",
            payload: {
              preparation_id: prepId,
              issued_entry_ids: [],
              previews: {},
              passage_enrichment: null,
              passage_projection: { include_directory: false, include_continuity: false, include_attribution: false }
            }
          },
          obsSame
        );
        expect(issuedCount).toBe(1);

        // Conflicting retry with unprepared enrichment MUST throw CONFLICT and emit NO delivery_settlement!
        const obsConflict = new SourceSemanticObserver(3, { max_events: 64, max_bytes: 65_536 });
        await expect(
          runOperation(
            fakeRuntime,
            {
              protocol_version: 3,
              id: 3,
              operation: "conditionalField.acknowledge",
              payload: {
                preparation_id: prepId,
                issued_entry_ids: [],
                previews: {},
                passage_enrichment: { unprepared: { open_at: 1 } },
                passage_projection: { include_directory: false, include_continuity: false, include_attribution: false }
              }
            },
            obsConflict
          )
        ).rejects.toThrow("changed settled passage delivery");
        expect(obsConflict.finish("failure").events.filter((e) => e.kind === "delivery_settlement")).toHaveLength(0);
      }
    });
  }, 45_000);

  it("resumes passage soul.recall page 2 using page1.delivery_id handle identically to passing the full Continuation object", async () => {
    const sources = Array.from({ length: 4 }, (_, idx) => ({
      id: `host-session:page-handle:${idx}`,
      text: `User: Lantern Archive handle pagination record ${idx}.`,
      eventTime: `2026-09-1${idx + 1}T10:00:00.000Z`,
      vector: [1, 0, 0]
    }));

    await withIndexedSources(sources, async (fixture) => {
      const snapshotClient = await fixture.openClient();
      const baseDeps = createDeps();
      const handler = createMcpMemoryToolHandler({
        ...baseDeps,
        now: () => CLOCK,
        fieldSource: new SqliteSourceRootRecallReader(
          new SqliteFieldSourceRecordRepo(fixture.database, fieldContractSha256),
          new SqliteEvidenceCapsuleRepo(fixture.database),
          new SqliteRelationRecallReader(fixture.database)
        ),
        recallService: new RecallService({
          ...createDependencies().dependencies,
          now: () => CLOCK,
          readSnapshot: snapshotClient.readSnapshot,
          conditionalFieldPort: snapshotClient.conditionalFieldPort,
          activeConstraintsPort: snapshotClient.activeConstraintsPort
        })
      });

      const server = createAlayaMcpServer({
        memoryToolHandler: handler,
        contextProvider: () => ({
          workspaceId: WS,
          runId: null,
          agentTarget: "codex",
          sessionId: "passage-continuation-handle"
        })
      });
      const client = new Client({ name: "passage-handle-client", version: "test" }, { capabilities: {} });
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      await server.connect(serverTransport);
      await client.connect(clientTransport);

      try {
        const baseArgs = {
          ...capableRecallConsumerDeclaration(),
          query: "Lantern Archive handle pagination",
          scope_class: "project",
          dimension: null,
          domain_tags: null,
          max_results: 1,
          result_kind_view: "source_only",
          response_view: "passage"
        };
        const page1Call = await client.callTool({ name: "soul.recall", arguments: baseArgs });
        expect(page1Call.isError).toBeUndefined();
        const page1 = SoulRecallPassageResponseSchema.parse(
          (page1Call.structuredContent as { output: unknown }).output
        );
        const page1Text = (page1Call.content as Array<{ type: string; text: string }>)[0]!.text;
        expect(page1.continuation).toBeDefined();
        expect(page1.continuation).not.toBeNull();
        expect(page1Text).toContain(`matched_sources=${page1.total_count}`);
        expect(page1Text).toContain(`page_items=${page1.items.length}`);
        expect(page1Text).toContain(`[CONTINUATION | next_page=true | continuation=${page1.delivery_id}`);
        expect(page1Text).not.toContain("continuation_json=");
        expect(page1Text).not.toContain("sha256:");

        const page2ByHandleCall = await client.callTool({
          name: "soul.recall",
          arguments: { ...baseArgs, continuation: page1.delivery_id }
        });
        expect(page2ByHandleCall.isError).toBeUndefined();
        const page2ByHandle = SoulRecallPassageResponseSchema.parse(
          (page2ByHandleCall.structuredContent as { output: unknown }).output
        );

        const page2ByObjectCall = await client.callTool({
          name: "soul.recall",
          arguments: { ...baseArgs, continuation: page1.continuation }
        });
        expect(page2ByObjectCall.isError).toBeUndefined();
        const page2ByObject = SoulRecallPassageResponseSchema.parse(
          (page2ByObjectCall.structuredContent as { output: unknown }).output
        );

        expect(page2ByHandle.items).toEqual(page2ByObject.items);
        expect(page2ByHandle.total_count).toBe(page2ByObject.total_count);
        expect(page2ByHandle.items[0]?.kind === "source_passage" ? page2ByHandle.items[0].fragments : [])
          .not.toEqual(page1.items[0]?.kind === "source_passage" ? page1.items[0].fragments : []);
      } finally {
        await client.close();
        await server.close();
      }
    });
  }, 30_000);
});
