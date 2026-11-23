import { createHash } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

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
  SoulOpenPointerResponseSchema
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
  SqliteSourceRootRecallReader,
  type StorageDatabase
} from "@do-soul/alaya-storage";
import { createMcpMemoryToolHandler } from "../../mcp-memory/tool/tool-handler.js";
import { createAlayaMcpServer } from "../../mcp/server/mcp-server.js";
import { materializeWorkspaceSessionStructuralRelations } from "../../runtime/garden-wiring/session-structural-relations.js";
import { createDependencies } from "../../../../../packages/core/src/__tests__/recall/recall-service-test-fixtures.js";
import { createDeps } from "../mcp-memory/tool/mcp-memory-tool-handler-fixture.js";
import { CLOCK, WS, withIndexedSources } from "../runtime/recall/source-semantic-index-acquisition.test-support.js";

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

describe("MCP compact soul.recall -> soul.open_pointer boundary", () => {
  it("returns lossless compact soul.recall and passes results[0].source_target and member_index[0].source_target directly to soul.open_pointer", async () => {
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
      }
    ];

    await withIndexedSources(sources, async (fixture) => {
      const { database } = fixture;
      const r0 = fixture.targets.find((row) => row.source_id === sources[0]!.id)!.target.root_id;
      const r1 = fixture.targets.find((row) => row.source_id === sources[1]!.id)!.target.root_id;
      const insertMsg = database.connection.prepare(
        `INSERT INTO host_session_messages (workspace_id, container_key, message_id, position, container_scope, container_id, role, completeness, fidelity, host_reported_at, content_digest, run_id, producer, admitted_at, pending_body, round_index, round_root_id)
         VALUES (?, 'conv-key', ?, ?, 'session', 'conv', 'user', 'complete', 'original_bytes', ?, ?, 'run-cf', 'test', ?, NULL, ?, ?)`
      );
      insertMsg.run(WS, "m-0", 0, sources[0]!.eventTime, sha256Hex("r0"), CLOCK, 0, r0);
      insertMsg.run(WS, "m-1", 1, sources[1]!.eventTime, sha256Hex("r1"), CLOCK, 1, r1);
      await materializeWorkspaceSessionStructuralRelations({
        database,
        assertionService: createAssertionService(database),
        workspaceId: WS,
        useSourceRecordedTime: true
      });

      const snapshotClient = await fixture.openClient();
      const handler = createMcpMemoryToolHandler({
        ...createDeps(),
        now: () => CLOCK,
        fieldSource: new SqliteSourceRootRecallReader(
          new SqliteFieldSourceRecordRepo(database, fieldContractSha256),
          new SqliteEvidenceCapsuleRepo(database)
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
          sessionId: "compact-recall-boundary"
        })
      });
      const client = new Client({ name: "compact-recall-boundary-client", version: "test" }, { capabilities: {} });
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      await server.connect(serverTransport);
      await client.connect(clientTransport);

      try {
        const baseArgs = {
          ...capableRecallConsumerDeclaration(),
          query: "Lantern Archive",
          scope_class: "project",
          dimension: null,
          domain_tags: null,
          max_results: 1,
          result_kind_view: "source_only"
        };

        const fullCall = await client.callTool({ name: "soul.recall", arguments: baseArgs });
        expect(fullCall.isError).toBeUndefined();
        const fullStructured = fullCall.structuredContent as { ok: true; output: unknown };
        const fullOutput = SoulMemorySearchResponseSchema.parse(fullStructured.output);
        expect(fullOutput.index).toBeDefined();

        const compactCall = await client.callTool({
          name: "soul.recall",
          arguments: { ...baseArgs, response_view: "compact" }
        });
        expect(compactCall.isError).toBeUndefined();
        const compactStructured = compactCall.structuredContent as { ok: true; output: unknown };
        const compactOutput = SoulMemorySearchCompactResponseSchema.parse(compactStructured.output);

        expect(compactOutput.response_view).toBe("compact");
        expect(compactOutput).not.toHaveProperty("index");
        expect(compactOutput.results.length).toBeGreaterThan(0);
        expect(compactOutput.results[0]!.text).toContain("Lantern Archive");
        expect(compactOutput.results[0]!.source_target).toBeDefined();
        expect(compactOutput.results[0]!.source_target).not.toHaveProperty("workspace_id");
        expect(compactOutput.member_index?.length).toBeGreaterThan(0);
        expect(compactOutput.member_index![0]!.source_target).toBeDefined();
        expect(compactOutput.member_index![0]!).not.toHaveProperty("root_id");

        const openRanked = await client.callTool({
          name: "soul.open_pointer",
          arguments: { source_target: compactOutput.results[0]!.source_target }
        });
        expect(openRanked.isError).toBeUndefined();
        const rankedOpened = SoulOpenPointerResponseSchema.parse(
          (openRanked.structuredContent as { ok: true; output: unknown }).output
        );
        expect(rankedOpened.content.content).toContain("Lantern Archive");

        const openMember = await client.callTool({
          name: "soul.open_pointer",
          arguments: { source_target: compactOutput.member_index![0]!.source_target }
        });
        expect(openMember.isError).toBeUndefined();
        const memberOpened = SoulOpenPointerResponseSchema.parse(
          (openMember.structuredContent as { ok: true; output: unknown }).output
        );
        expect(memberOpened.content.content).toContain("Lantern Archive");
        expect(memberOpened.content.content).not.toBe(rankedOpened.content.content);
      } finally {
        await client.close();
        await server.close();
      }
    });
  }, 30_000);
});
