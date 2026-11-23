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
  captureIndexPreviews,
  captureIndexSourceMetadata,
  fieldContractSha256,
  runConditionalFieldRecallWithReceipt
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
import { readersFor } from "../../../../../packages/core/src/__tests__/recall/conditional-field-oracle/bound-producer.js";
import { NOW, WS as SLICE_WS, openSourceSlice } from "../../../../../packages/core/src/__tests__/recall/conditional-field/vertical/source-slice.js";
import { hashedRecord } from "../../../../../packages/storage/src/__tests__/repos/field/field-contract-fixture.js";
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

  it("replays payload expansion directly from compact results[0].source_target on a payload_only continuation while rejecting membership use with CONFLICT", async () => {
    const slice = await openSourceSlice(() => undefined);
    try {
      const prefix = "needle first segment ";
      const tail = "second segment continues here. ".repeat(160);
      const body = `${prefix}${tail}`;
      const record = hashedRecord(SLICE_WS, body, "compact-payload-only");
      new SqliteFieldSourceRecordRepo(slice.database, fieldContractSha256).insert(record);
      const readers = readersFor(slice);
      const pendingIssues = new Map<string, {
        readonly issue: ReturnType<typeof runConditionalFieldRecallWithReceipt>["issue"];
        readonly metadata: ReturnType<typeof captureIndexSourceMetadata>;
      }>();
      let issueSeq = 0;

      let portCall = 0;
      const conditionalFieldPort = {
        recall: async (req: Parameters<typeof runConditionalFieldRecallWithReceipt>[0]) => {
          portCall += 1;
          const budgetOverride = portCall === 1
            ? { ...req.budget, page_budget: 0 }
            : portCall === 2
              ? { ...req.budget, memory_bytes: 17_500, page_budget: 1, min_envelope: 1 }
              : req.budget;
          const executed = runConditionalFieldRecallWithReceipt({
            ...req,
            readers,
            budget: budgetOverride,
            delivery_budget: {
              max_total_tokens: 512,
              max_encoded_bytes: 8192
            }
          }, { issue: "defer" });
          const prepId = `prep-${++issueSeq}`;
          const sourceMetadata = captureIndexSourceMetadata(executed.index);
          pendingIssues.set(prepId, { issue: executed.issue, metadata: sourceMetadata });
          return {
            index: structuredClone(executed.index),
            previews: Object.fromEntries(captureIndexPreviews(executed.index, readers, SLICE_WS)),
            source_metadata: sourceMetadata,
            preparation_id: prepId,
            issued_delivery_id: executed.delivery_id,
            execution_receipt: executed.execution_receipt
          };
        },
        acknowledge: async (
          preparationId: string,
          issued: Parameters<NonNullable<ReturnType<typeof runConditionalFieldRecallWithReceipt>["issue"]>>[0]["index"],
          previews: ReadonlyMap<string, string>
        ) => {
          const entry = pendingIssues.get(preparationId);
          if (entry !== undefined) {
            entry.issue?.({ index: issued, previews, metadata: entry.metadata });
            pendingIssues.delete(preparationId);
          }
          return undefined;
        },
        discard: async (preparationId: string) => {
          pendingIssues.delete(preparationId);
        }
      };

      const deps = createDependencies().dependencies;
      const handler = createMcpMemoryToolHandler({
        ...createDeps(),
        now: () => NOW,
        recallService: new RecallService({
          ...deps,
          now: () => NOW,
          conditionalFieldPort,
          activeConstraintsPort: {
            findActiveConstraints: async () => ({ constraints: [], total_count: 0 }),
            readBounded: async () => ({
              constraints: [],
              total_count: 0,
              completeness: "complete",
              paths: [],
              temporal_uncertain: false,
              work: { native_visits: 0, bytes_read: 0, retained_bytes: 0 },
              binding: {
                workspace_id: SLICE_WS,
                as_of: NOW,
                snapshot_id: `sha256:${"a".repeat(64)}`,
                authorized_scopes: { mode: "unrestricted" }
              }
            })
          }
        })
      });

      const server = createAlayaMcpServer({
        memoryToolHandler: handler,
        contextProvider: () => ({
          workspaceId: SLICE_WS,
          runId: null,
          agentTarget: "codex",
          sessionId: "compact-payload-continuation"
        })
      });
      const client = new Client({ name: "compact-payload-cont-client", version: "test" }, { capabilities: {} });
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      await server.connect(serverTransport);
      await client.connect(clientTransport);

      try {
        const baseArgs = {
          ...capableRecallConsumerDeclaration(),
          query: "needle",
          scope_class: null,
          dimension: null,
          domain_tags: null,
          max_results: 1,
          result_kind_view: "source_only",
          response_view: "compact"
        };

        const prepCall = await client.callTool({ name: "soul.recall", arguments: baseArgs });
        expect(prepCall.isError, JSON.stringify(prepCall.content)).toBeUndefined();
        const prepCompact = SoulMemorySearchCompactResponseSchema.parse(
          (prepCall.structuredContent as { ok: true; output: unknown }).output
        );
        expect(prepCompact.continuation).not.toBeNull();

        const firstCall = await client.callTool({
          name: "soul.recall",
          arguments: { ...baseArgs, continuation: prepCompact.continuation }
        });
        expect(firstCall.isError, JSON.stringify(firstCall.content)).toBeUndefined();
        const firstCompact = SoulMemorySearchCompactResponseSchema.parse(
          (firstCall.structuredContent as { ok: true; output: unknown }).output
        );
        expect(firstCompact.completeness?.payload, JSON.stringify({
          prep: { comp: prepCompact.completeness, cont: prepCompact.continuation },
          first: { comp: firstCompact.completeness, cont: firstCompact.continuation }
        })).toBe("resource_rejected");
        expect(firstCompact.continuation).not.toBeNull();
        expect(firstCompact.results).toHaveLength(1);
        expect(firstCompact.results[0]!.source_target).toBeDefined();
        expect(firstCompact.results[0]!.source_target).not.toHaveProperty("workspace_id");
        expect(firstCompact.results[0]!.span).toBeUndefined();

        // Using the payload_only continuation without payload_continuation must fail with CONFLICT.
        const conflictCall = await client.callTool({
          name: "soul.recall",
          arguments: {
            ...baseArgs,
            continuation: firstCompact.continuation
          }
        });
        expect(conflictCall.isError).toBe(true);
        const conflictPayload = JSON.parse(
          ((conflictCall.content as Array<{ type: string; text: string }>)[0]!).text
        ) as { ok: false; error: { code: string } };
        expect(conflictPayload.error.code).toBe("CONFLICT");

        // Passing results[0].source_target directly via payload_continuation expands the body cleanly.
        const expandArgs = {
          ...baseArgs,
          continuation: firstCompact.continuation,
          payload_continuation: {
            schema_version: 1,
            purpose: "payload_expansion",
            source_target: firstCompact.results[0]!.source_target,
            start_offset: 0,
            byte_budget: 1024
          }
        };
        const expandCall = await client.callTool({ name: "soul.recall", arguments: expandArgs });
        expect(expandCall.isError, JSON.stringify(expandCall.content)).toBeUndefined();
        const expandedCompact = SoulMemorySearchCompactResponseSchema.parse(
          (expandCall.structuredContent as { ok: true; output: unknown }).output
        );
        expect(expandedCompact.page_purpose).toBe("payload");
        expect(expandedCompact.results).toHaveLength(1);
        const expandedSpan = expandedCompact.results[0]!.span!;
        expect(expandedSpan.content_start).toBe(0);
        expect(expandedSpan.content_end).toBeGreaterThan(0);
        expect(expandedSpan.content_end).toBeLessThan(Buffer.byteLength(body, "utf8"));
        expect(expandedSpan.content_complete).toBe(false);
        expect(expandedCompact.results[0]!.text).toBe(
          Buffer.from(body, "utf8").subarray(0, expandedSpan.content_end).toString("utf8")
        );

        // Replaying the same payload_continuation call returns the exact cached delivery cleanly.
        const replayCall = await client.callTool({ name: "soul.recall", arguments: expandArgs });
        expect(replayCall.isError).toBeUndefined();
        const replayedCompact = SoulMemorySearchCompactResponseSchema.parse(
          (replayCall.structuredContent as { ok: true; output: unknown }).output
        );
        expect(replayedCompact.delivery_id).toBe(expandedCompact.delivery_id);
        expect(replayedCompact.page_purpose).toBe("retry");
        expect(replayedCompact.results).toEqual(expandedCompact.results);

        // Continuing past content_end using the same source_target advances into the tail bytes.
        const tailCall = await client.callTool({
          name: "soul.recall",
          arguments: {
            ...baseArgs,
            continuation: firstCompact.continuation,
            payload_continuation: {
              schema_version: 1,
              purpose: "payload_expansion",
              source_target: firstCompact.results[0]!.source_target,
              start_offset: expandedSpan.content_end,
              byte_budget: 1024
            }
          }
        });
        expect(tailCall.isError, JSON.stringify(tailCall.content)).toBeUndefined();
        const tailCompact = SoulMemorySearchCompactResponseSchema.parse(
          (tailCall.structuredContent as { ok: true; output: unknown }).output
        );
        expect(tailCompact.page_purpose).toBe("payload");
        const tailSpan = tailCompact.results[0]!.span!;
        expect(tailSpan.content_start).toBe(expandedSpan.content_end);
        expect(tailSpan.content_end).toBeGreaterThan(expandedSpan.content_end);
        expect(tailCompact.results[0]!.text).toBe(
          Buffer.from(body, "utf8").subarray(tailSpan.content_start, tailSpan.content_end).toString("utf8")
        );
      } finally {
        await client.close();
        await server.close();
      }
    } finally {
      slice.database.close();
    }
  }, 30_000);
});
