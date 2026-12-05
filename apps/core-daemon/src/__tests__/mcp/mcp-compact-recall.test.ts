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
  SqliteRelationRecallReader,
  SqliteSourceRootRecallReader,
  type StorageDatabase
} from "@do-soul/alaya-storage";
import { createMcpMemoryToolHandler } from "../../mcp-memory/tool/tool-handler.js";
import { createRecallDeliveryLabelStore } from "../../mcp-memory/recall/recall-delivery-label-store.js";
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
  it("returns label-addressed compact soul.recall omitting top-level source_target and member_index root_id/source_target, and opens both ranked and member_index labels via { delivery_id, label } byte-identically to source_target", async () => {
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
        text: "User: Ask the archivist at Lantern Archive before sunrise.",
        eventTime: "2026-09-12T10:00:00.000Z",
        vector: [1, 0, 0]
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
      const handler = createMcpMemoryToolHandler({
        ...createDeps(),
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
        expect(compactOutput.results[0]!.label).toBe("R01");
        expect(compactOutput.results[0]!.text).toContain("Lantern Archive");
        expect(compactOutput.results[0]!.source_target).toBeUndefined();
        expect(compactOutput.member_index?.length).toBeGreaterThan(0);
        expect(compactOutput.member_index![0]!.source_target).toBeUndefined();
        expect(compactOutput.member_index![0]!).not.toHaveProperty("root_id");
        // In ordinary label mode without provenance diagnostics, top-level addressing omits source_target digests.
        expect(JSON.stringify(compactOutput.results)).not.toContain("sha256:");
        expect(JSON.stringify(compactOutput.member_index)).not.toContain("sha256:");

        const fullRankedTarget = fullOutput.results[0]!.target;
        if (fullRankedTarget.kind !== "source_evidence") throw new Error("expected source_evidence target");
        const compatRankedSourceTarget = {
          root_kind: fullRankedTarget.root_kind,
          root_id: fullRankedTarget.root_id,
          source_version: fullRankedTarget.source_version,
          content_digest: fullRankedTarget.content_digest,
          ...(fullRankedTarget.evidence_object_id === null ? {} : { evidence_object_id: fullRankedTarget.evidence_object_id })
        };

        const openRankedByLabel = await client.callTool({
          name: "soul.open_pointer",
          arguments: { delivery_id: compactOutput.delivery_id, label: compactOutput.results[0]!.label!, start_offset: 6 }
        });
        expect(openRankedByLabel.isError).toBeUndefined();
        const openRankedByTarget = await client.callTool({
          name: "soul.open_pointer",
          arguments: { source_target: compatRankedSourceTarget, start_offset: 6 }
        });
        expect(openRankedByTarget.isError).toBeUndefined();
        const rankedOpened = SoulOpenPointerResponseSchema.parse(
          (openRankedByLabel.structuredContent as { ok: true; output: unknown }).output
        );
        expect(openRankedByLabel.structuredContent).toEqual(openRankedByTarget.structuredContent);
        expect(rankedOpened.content.content).toContain("Lantern Archive");

        const fullMemberTarget = fullOutput.member_index![0]!.source_target!;
        const openMemberByLabel = await client.callTool({
          name: "soul.open_pointer",
          arguments: {
            delivery_id: compactOutput.delivery_id,
            label: compactOutput.member_index![0]!.label,
            adjacent_turns: 2
          }
        });
        expect(openMemberByLabel.isError).toBeUndefined();
        const openMemberByTarget = await client.callTool({
          name: "soul.open_pointer",
          arguments: { source_target: fullMemberTarget, adjacent_turns: 2 }
        });
        expect(openMemberByTarget.isError).toBeUndefined();
        const memberOpened = SoulOpenPointerResponseSchema.parse(
          (openMemberByLabel.structuredContent as { ok: true; output: unknown }).output
        );
        expect(openMemberByLabel.structuredContent).toEqual(openMemberByTarget.structuredContent);
        expect(memberOpened.content.content).toContain("Lantern Archive");
        expect(memberOpened.adjacent_context?.length).toBeGreaterThan(0);

        // Full view delivery_id + label also resolves cleanly.
        const openFromFullDelivery = await client.callTool({
          name: "soul.open_pointer",
          arguments: { delivery_id: fullOutput.delivery_id, label: "R01" }
        });
        expect(openFromFullDelivery.isError).toBeUndefined();

        // Unknown label -> NOT_FOUND, stale/unknown delivery_id -> NOT_FOUND.
        const badLabel = await client.callTool({
          name: "soul.open_pointer",
          arguments: { delivery_id: compactOutput.delivery_id, label: "R99" }
        });
        expect(badLabel.isError).toBe(true);
        expect(badLabel.structuredContent).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });

        const badDelivery = await client.callTool({
          name: "soul.open_pointer",
          arguments: { delivery_id: "delivery_missing", label: "R01" }
        });
        expect(badDelivery.isError).toBe(true);
        expect(badDelivery.structuredContent).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });

        // Wrong workspaceId (§29 Default Scope) -> NOT_FOUND.
        const foreignCall = await handler.call({
          toolName: "soul.open_pointer",
          arguments: { delivery_id: compactOutput.delivery_id, label: "R01" },
          context: {
            workspaceId: "ws-foreign",
            runId: null,
            agentTarget: "codex",
            sessionId: "foreign-session"
          }
        });
        expect(foreignCall).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });

        // Second delivery in the same session with its own R01 resolves independently.
        const secondRecall = await client.callTool({
          name: "soul.recall",
          arguments: { ...baseArgs, query: "third vault", response_view: "compact" }
        });
        expect(secondRecall.isError).toBeUndefined();
        const secondCompact = SoulMemorySearchCompactResponseSchema.parse(
          (secondRecall.structuredContent as { ok: true; output: unknown }).output
        );
        expect(secondCompact.delivery_id).not.toBe(compactOutput.delivery_id);
        const openFirstAgain = await client.callTool({
          name: "soul.open_pointer",
          arguments: { delivery_id: compactOutput.delivery_id, label: "R01" }
        });
        const openSecond = await client.callTool({
          name: "soul.open_pointer",
          arguments: { delivery_id: secondCompact.delivery_id, label: "R01" }
        });
        expect(openFirstAgain.isError).toBeUndefined();
        expect(openSecond.isError).toBeUndefined();
        const firstText = SoulOpenPointerResponseSchema.parse(
          (openFirstAgain.structuredContent as { ok: true; output: unknown }).output
        ).content.content;
        const secondText = SoulOpenPointerResponseSchema.parse(
          (openSecond.structuredContent as { ok: true; output: unknown }).output
        ).content.content;
        expect(firstText).not.toBe(secondText);
      } finally {
        await client.close();
        await server.close();
      }
    });
  }, 30_000);

  it("replays payload expansion via { delivery_id, label } in compact-only mode without full-view soul.recall while rejecting unknown/foreign deliveries with NOT_FOUND and membership misuse with CONFLICT", async () => {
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
            // Isolate proof retention from native wire scratch on the constrained call.
            // The MCP handler still frames and validates the compact response.
            ...(portCall === 2 ? { encode_page: index => index } : {}),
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
      const reader = new SqliteSourceRootRecallReader(
        new SqliteFieldSourceRecordRepo(slice.database, fieldContractSha256),
        new SqliteEvidenceCapsuleRepo(slice.database)
      );
      const handler = createMcpMemoryToolHandler({
        ...createDeps(),
        now: () => NOW,
        fieldSource: reader,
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
        expect(firstCompact.results[0]!.label).toBe("R01");
        expect(firstCompact.results[0]!.source_target).toBeUndefined();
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

        // Rejects unknown delivery_id, unknown label, and foreign workspace (§29) on payload_continuation.
        const unknownDeliveryExpand = await client.callTool({
          name: "soul.recall",
          arguments: {
            ...baseArgs,
            continuation: firstCompact.continuation,
            payload_continuation: {
              schema_version: 1,
              purpose: "payload_expansion",
              delivery_id: "delivery_missing",
              label: "R01",
              start_offset: 0,
              byte_budget: 1024
            }
          }
        });
        expect(unknownDeliveryExpand.isError).toBe(true);
        expect(unknownDeliveryExpand.structuredContent).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });

        const unknownLabelExpand = await client.callTool({
          name: "soul.recall",
          arguments: {
            ...baseArgs,
            continuation: firstCompact.continuation,
            payload_continuation: {
              schema_version: 1,
              purpose: "payload_expansion",
              delivery_id: firstCompact.delivery_id,
              label: "R99",
              start_offset: 0,
              byte_budget: 1024
            }
          }
        });
        expect(unknownLabelExpand.isError).toBe(true);
        expect(unknownLabelExpand.structuredContent).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });

        const foreignWorkspaceExpand = await handler.call({
          toolName: "soul.recall",
          arguments: {
            ...baseArgs,
            continuation: firstCompact.continuation,
            payload_continuation: {
              schema_version: 1,
              purpose: "payload_expansion",
              delivery_id: firstCompact.delivery_id,
              label: "R01",
              start_offset: 0,
              byte_budget: 1024
            }
          },
          context: {
            workspaceId: "ws-foreign",
            runId: null,
            agentTarget: "codex",
            sessionId: "foreign-session"
          }
        });
        expect(foreignWorkspaceExpand).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });

        // Passing { delivery_id, label } via payload_continuation expands the body cleanly,
        // and both initial and replayed compact deliveries remain openable via { delivery_id, label }.
        const expandArgs = {
          ...baseArgs,
          continuation: firstCompact.continuation,
          payload_continuation: {
            schema_version: 1,
            purpose: "payload_expansion",
            delivery_id: firstCompact.delivery_id,
            label: firstCompact.results[0]!.label!,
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

        // Replayed delivery stays resolvable via { delivery_id, label, start_offset }.
        const openReplayedByLabel = await client.callTool({
          name: "soul.open_pointer",
          arguments: {
            delivery_id: replayedCompact.delivery_id,
            label: replayedCompact.results[0]!.label!,
            start_offset: expandedSpan.content_end,
            byte_budget: 1024
          }
        });
        expect(openReplayedByLabel.isError).toBeUndefined();
        const openedTail = SoulOpenPointerResponseSchema.parse(
          (openReplayedByLabel.structuredContent as { ok: true; output: unknown }).output
        );
        expect(openedTail.content.span?.content_start).toBe(expandedSpan.content_end);
        expect(openedTail.content.content).toBe(
          Buffer.from(body, "utf8")
            .subarray(openedTail.content.span!.content_start, openedTail.content.span!.content_end)
            .toString("utf8")
        );

        // Continuing past content_end using { delivery_id, label } advances into the tail bytes.
        const tailCall = await client.callTool({
          name: "soul.recall",
          arguments: {
            ...baseArgs,
            continuation: firstCompact.continuation,
            payload_continuation: {
              schema_version: 1,
              purpose: "payload_expansion",
              delivery_id: firstCompact.delivery_id,
              label: "R01",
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

  it("enforces LRU eviction, workspace isolation, and label collision checks in RecallDeliveryLabelStore", () => {
    const store = createRecallDeliveryLabelStore({ maxDeliveries: 2 });
    const targetA = {
      kind: "source_evidence" as const,
      workspace_id: "ws-1",
      root_kind: "source_record" as const,
      root_id: "root-a",
      source_version: "v1",
      content_digest: sha256Hex("a"),
      evidence_object_id: null
    };
    const targetB = {
      ...targetA,
      root_id: "root-b",
      content_digest: sha256Hex("b")
    };
    const targetC = {
      ...targetA,
      root_id: "root-c",
      content_digest: sha256Hex("c")
    };
    const wireRow = (target: typeof targetA) => ({
      object_kind: "source_evidence",
      target,
      relevance_score: 0.9,
      content_preview: "preview",
      evidence_pointers: [],
      selection_reason: "Requested",
      source_channels: ["conditional_field"],
      score_factors: { activation: 0.9, relevance: 0.9 },
      budget_state: {
        token_estimate: 10, max_entries: 10, max_total_tokens: 2000,
        remaining_entries: 9, remaining_tokens: 1990, within_budget: true
      }
    });

    store.record({ workspaceId: "ws-1", deliveryId: "d1", asOf: CLOCK, results: [wireRow(targetA)] });
    store.record({ workspaceId: "ws-1", deliveryId: "d2", asOf: CLOCK, results: [wireRow(targetB)] });
    // Refresh d1 via resolve so d2 becomes the oldest.
    expect(store.resolve("ws-1", "d1", "R01")).toMatchObject({ status: "found", sourceTarget: { root_id: "root-a" } });
    // Recording d3 evicts d2, keeping d1 and d3.
    store.record({ workspaceId: "ws-1", deliveryId: "d3", asOf: CLOCK, results: [wireRow(targetC)] });
    expect(store.resolve("ws-1", "d2", "R01")).toEqual({ status: "delivery_not_found" });
    expect(store.resolve("ws-1", "d1", "R01")).toMatchObject({ status: "found", sourceTarget: { root_id: "root-a" } });
    expect(store.resolve("ws-1", "d3", "R01")).toMatchObject({ status: "found", sourceTarget: { root_id: "root-c" } });
    expect(store.resolve("ws-2", "d1", "R01")).toEqual({ status: "delivery_not_found" });
    expect(store.resolve("ws-1", "d1", "R09")).toEqual({ status: "label_not_found" });

    // Dedicated 2-slot store proves idempotent re-record itself refreshes LRU recency without any prior resolve().
    const replayStore = createRecallDeliveryLabelStore({ maxDeliveries: 2 });
    replayStore.record({ workspaceId: "ws-1", deliveryId: "r1", asOf: CLOCK, results: [wireRow(targetA)] });
    replayStore.record({ workspaceId: "ws-1", deliveryId: "r2", asOf: CLOCK, results: [wireRow(targetB)] });
    // r1 is currently oldest; idempotent re-record must promote r1 ahead of r2 so recording r3 evicts r2.
    expect(() => replayStore.record({ workspaceId: "ws-1", deliveryId: "r1", asOf: CLOCK, results: [wireRow(targetA)] })).not.toThrow();
    replayStore.record({ workspaceId: "ws-1", deliveryId: "r3", asOf: CLOCK, results: [wireRow(targetC)] });
    expect(replayStore.resolve("ws-1", "r2", "R01")).toEqual({ status: "delivery_not_found" });
    expect(replayStore.resolve("ws-1", "r1", "R01")).toMatchObject({ status: "found", sourceTarget: { root_id: "root-a" } });
    expect(replayStore.resolve("ws-1", "r3", "R01")).toMatchObject({ status: "found", sourceTarget: { root_id: "root-c" } });

    // Mismatched re-record (target mismatch or asOf mismatch) throws AlayaError("CONFLICT") and preserves original binding.
    expect(() =>
      store.record({ workspaceId: "ws-1", deliveryId: "d1", asOf: CLOCK, results: [wireRow(targetB)] })
    ).toThrow(expect.objectContaining({
      code: "CONFLICT",
      message: "Recall delivery label binding already exists with different targets or clock"
    }));
    expect(() =>
      store.record({ workspaceId: "ws-1", deliveryId: "d1", asOf: "2026-09-12T10:00:00.000Z", results: [wireRow(targetA)] })
    ).toThrow(expect.objectContaining({
      code: "CONFLICT",
      message: "Recall delivery label binding already exists with different targets or clock"
    }));
    expect(store.resolve("ws-1", "d1", "R01")).toMatchObject({
      status: "found",
      sourceTarget: { root_id: "root-a" },
      asOf: CLOCK
    });

    // Conflicting member_index label throws AlayaError("CONFLICT").
    expect(() =>
      store.record({
        workspaceId: "ws-1",
        deliveryId: "d-conflict",
        asOf: CLOCK,
        results: [wireRow(targetA)],
        memberIndex: [{
          label: "R01",
          root_id: "root-b",
          date: null,
          line: "Conflicting label",
          producer: "first-message",
          in_pool: true,
          source_target: {
            root_kind: "source_record",
            root_id: "root-b",
            source_version: "v1",
            content_digest: sha256Hex("b")
          }
        }]
      })
    ).toThrow(/Duplicate label R01/u);
  });

  it("reuses identical child deliveries across 255+ repeated off-page reads without evicting unrelated deliveries and enforces parent clock", () => {
    const store = createRecallDeliveryLabelStore({ maxDeliveries: 256 });
    const makeTarget = (id: string) => ({
      kind: "source_evidence" as const,
      workspace_id: "ws-1",
      root_kind: "source_record" as const,
      root_id: id,
      source_version: "v1",
      content_digest: sha256Hex(id),
      evidence_object_id: null
    });
    const wireRow = (target: ReturnType<typeof makeTarget>) => ({
      object_kind: "source_evidence",
      target,
      relevance_score: 0.9,
      content_preview: "preview",
      evidence_pointers: [],
      selection_reason: "Requested",
      source_channels: ["conditional_field"],
      score_factors: { activation: 0.9, relevance: 0.9 },
      budget_state: {
        token_estimate: 10, max_entries: 10, max_total_tokens: 2000,
        remaining_entries: 9, remaining_tokens: 1990, within_budget: true
      }
    });

    const unrelatedTarget = makeTarget("root-unrelated");
    const parentTarget = makeTarget("root-parent");
    const offPageTarget = makeTarget("root-offpage");
    store.record({ workspaceId: "ws-1", deliveryId: "d-unrelated", asOf: CLOCK, results: [wireRow(unrelatedTarget)] });
    store.record({ workspaceId: "ws-1", deliveryId: "d-parent", asOf: CLOCK, results: [wireRow(parentTarget)] });

    let seq = 0;
    const firstChild = store.recordChildDelivery({
      workspaceId: "ws-1",
      parentDeliveryId: "d-parent",
      createChildDeliveryId: () => `child_${++seq}`,
      entries: [{ label: "R01", sourceTarget: offPageTarget }]
    });
    expect(firstChild.deliveryId).toBe("child_1");
    expect(firstChild.asOf).toBe(CLOCK);

    for (let i = 0; i < 300; i += 1) {
      const reused = store.recordChildDelivery({
        workspaceId: "ws-1",
        parentDeliveryId: "d-parent",
        createChildDeliveryId: () => `child_${++seq}`,
        entries: [{ label: "R01", sourceTarget: offPageTarget }]
      });
      expect(reused.deliveryId).toBe("child_1");
    }
    expect(seq).toBe(1);
    expect(store.resolve("ws-1", "d-unrelated", "R01")).toMatchObject({
      status: "found",
      sourceTarget: { root_id: "root-unrelated" }
    });
    expect(store.resolve("ws-1", "child_1", "R01")).toMatchObject({
      status: "found",
      sourceTarget: { root_id: "root-offpage" },
      asOf: CLOCK
    });

    // Missing parent fails with NOT_FOUND; mismatched clock fails with CONFLICT.
    expect(() =>
      store.recordChildDelivery({
        workspaceId: "ws-1",
        parentDeliveryId: "d-missing",
        createChildDeliveryId: () => "child_missing",
        entries: [{ label: "R01", sourceTarget: offPageTarget }]
      })
    ).toThrow(expect.objectContaining({ code: "NOT_FOUND" }));

    expect(() =>
      store.recordChildDelivery({
        workspaceId: "ws-1",
        parentDeliveryId: "d-parent",
        createChildDeliveryId: () => "child_clock_mismatch",
        asOf: "2026-09-12T10:00:00.000Z",
        entries: [{ label: "R01", sourceTarget: offPageTarget }]
      })
    ).toThrow(expect.objectContaining({
      code: "CONFLICT",
      message: "Child delivery clock must match parent delivery clock"
    }));

    // Order-independent deduplication for reversed label-to-target entries.
    const offPageTarget2 = makeTarget("root-offpage-2");
    const pair1 = store.recordChildDelivery({
      workspaceId: "ws-1",
      parentDeliveryId: "d-parent",
      createChildDeliveryId: () => `child_${++seq}`,
      entries: [
        { label: "R01", sourceTarget: offPageTarget },
        { label: "R02", sourceTarget: offPageTarget2 }
      ]
    });
    const pair2 = store.recordChildDelivery({
      workspaceId: "ws-1",
      parentDeliveryId: "d-parent",
      createChildDeliveryId: () => `child_${++seq}`,
      entries: [
        { label: "R02", sourceTarget: offPageTarget2 },
        { label: "R01", sourceTarget: offPageTarget }
      ]
    });
    expect(pair2.deliveryId).toBe(pair1.deliveryId);

    // Ping-pong family navigation between parent and child reuses existing family bindings without LRU churn.
    for (let i = 0; i < 260; i += 1) {
      expect(store.findBindingInFamily("ws-1", firstChild.deliveryId, parentTarget)).toEqual({
        deliveryId: "d-parent",
        label: "R01"
      });
      expect(store.findBindingInFamily("ws-1", "d-parent", offPageTarget)).toEqual({
        deliveryId: firstChild.deliveryId,
        label: "R01"
      });
    }
    expect(store.resolve("ws-1", "d-unrelated", "R01")).toMatchObject({ status: "found" });
    expect(store.resolve("ws-1", "d-parent", "R01")).toMatchObject({ status: "found" });

    // Reusing an existing childDeliveryId under a second unrelated root must throw CONFLICT both before and after root-2 has an equivalent child.
    store.record({ workspaceId: "ws-1", deliveryId: "d-parent-2", asOf: CLOCK, results: [wireRow(makeTarget("root-parent-2"))] });
    expect(() =>
      store.recordChildDelivery({
        workspaceId: "ws-1",
        parentDeliveryId: "d-parent-2",
        childDeliveryId: firstChild.deliveryId,
        entries: [{ label: "R01", sourceTarget: offPageTarget }]
      })
    ).toThrow(expect.objectContaining({ code: "CONFLICT" }));

    const parent2Child = store.recordChildDelivery({
      workspaceId: "ws-1",
      parentDeliveryId: "d-parent-2",
      childDeliveryId: "child_parent2",
      entries: [{ label: "R01", sourceTarget: offPageTarget }]
    });
    expect(parent2Child.deliveryId).toBe("child_parent2");

    expect(() =>
      store.recordChildDelivery({
        workspaceId: "ws-1",
        parentDeliveryId: "d-parent-2",
        childDeliveryId: firstChild.deliveryId,
        entries: [{ label: "R01", sourceTarget: offPageTarget }]
      })
    ).toThrow(expect.objectContaining({ code: "CONFLICT" }));
    expect(store.findBindingInFamily("ws-1", "d-parent-2", parentTarget)).toBeUndefined();
  });

  it("maintains D1..Dm aliases and resolves continuations in RecallDeliveryLabelStore", () => {
    const store = createRecallDeliveryLabelStore({ maxDeliveries: 2 });
    const targetA = {
      kind: "source_evidence" as const,
      workspace_id: "ws-1",
      root_kind: "source_record" as const,
      root_id: "root-a",
      source_version: "v1",
      content_digest: sha256Hex("a"),
      evidence_object_id: null
    };
    const wireRow = {
      object_kind: "source_evidence",
      target: targetA,
      relevance_score: 0.9,
      content_preview: "preview",
      evidence_pointers: [],
      selection_reason: "Requested",
      source_channels: ["conditional_field"],
      score_factors: { activation: 0.9, relevance: 0.9 },
      budget_state: {
        token_estimate: 10, max_entries: 10, max_total_tokens: 2000,
        remaining_entries: 9, remaining_tokens: 1990, within_budget: true
      }
    };
    const cont = {
      schema_version: 1 as const,
      continuation_id: "c-1",
      query_id: "q-1",
      snapshot_id: `sha256:${sha256Hex("snap")}`,
      result_version: "v1",
      expires_at: "2026-09-12T10:00:00.000Z",
      cursor: "cur-1"
    };

    store.record({ workspaceId: "ws-1", deliveryId: "delivery_a", asOf: CLOCK, results: [wireRow], continuation: cont });
    store.record({ workspaceId: "ws-1", deliveryId: "delivery_b", asOf: CLOCK, results: [wireRow], continuation: null });
    expect(store.resolve("ws-1", "D1", "R01")).toMatchObject({ status: "found", sourceTarget: { root_id: "root-a" } });
    expect(store.resolveContinuation("ws-1", "D1")).toEqual({ status: "found", continuation: cont });
    expect(store.resolveContinuation("ws-1", "delivery_a")).toEqual({ status: "found", continuation: cont });
    expect(store.resolveContinuation("ws-1", "D2")).toEqual({ status: "no_continuation" });
    expect(store.resolveContinuation("ws-1", "D99")).toEqual({ status: "delivery_not_found" });

    // Refresh D1, then insert delivery_c so delivery_b (D2) is evicted while D1 stays live.
    expect(store.resolveContinuation("ws-1", "D1")).toEqual({ status: "found", continuation: cont });
    store.record({ workspaceId: "ws-1", deliveryId: "delivery_c", asOf: CLOCK, results: [wireRow], continuation: cont });
    expect(store.resolveContinuation("ws-1", "D2")).toEqual({ status: "delivery_not_found" });
    expect(store.resolveContinuation("ws-1", "D3")).toEqual({ status: "found", continuation: cont });
  });
});
