import { createHash } from "node:crypto";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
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
  SoulOpenPointerPassageResponseSchema,
  SoulRecallPassageResponseSchema,
  canonicalJson,
  renderPassageToolOutputText,
  sourceStatementArtifact,
  type BoundSourceStatement
} from "@do-soul/alaya-protocol";
import {
  EventPublisher,
  RecallService,
  RelationAssertionService,
  capableRecallConsumerDeclaration,
  createAuditedSourceAdmission,
  fieldContractSha256
} from "@do-soul/alaya-core";
import {
  SqliteEventLogRepo,
  SqliteEvidenceCapsuleRepo,
  SqliteFieldEraseBarrierRepo,
  SqliteFieldSourceRecordRepo,
  SqliteRelationAssertionRepo,
  SqliteRelationRecallReader,
  SqliteSourceRootRecallReader,
  closeCachedDatabase,
  type StorageDatabase
} from "@do-soul/alaya-storage";
import { createMcpMemoryToolHandler } from "../../mcp-memory/tool/tool-handler.js";
import { runAlayaMcpStdioServer } from "../../mcp/server/mcp-server.js";
import { createDaemonFieldRepos } from "../../runtime/field/field-repos.js";
import { createSqliteFieldFormationStores } from "../../runtime/field/sqlite-field-formation-stores.js";
import { materializeWorkspaceSessionStructuralRelations } from "../../runtime/garden-wiring/session-structural-relations.js";
import { createDependencies } from "../../../../../packages/core/src/__tests__/recall/recall-service-test-fixtures.js";
import { createRecallRealStorage } from "../../../../../packages/core/src/__tests__/shared/real-sqlite.test-support.js";
import { putSourceStatementArtifact } from "../../../../../packages/storage/src/repos/source-index/statement-artifact.js";
import { createDeps } from "../mcp-memory/tool/mcp-memory-tool-handler-fixture.js";
import {
  CLOCK,
  SIMULATED_CONFIGURATION,
  WS,
  withIndexedSources
} from "../runtime/recall/source-semantic-index-acquisition.test-support.js";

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

function createHandler(
  database: StorageDatabase,
  snapshotClient: Awaited<ReturnType<Parameters<typeof withIndexedSources>[1]>> extends never
    ? never
    : {
        readSnapshot: RecallService["dependencies"]["readSnapshot"];
        conditionalFieldPort: NonNullable<RecallService["dependencies"]>;
        activeConstraintsPort: RecallService["dependencies"]["activeConstraintsPort"];
      },
  maxTotalTokens?: number
) {
  const baseDeps = createDeps();
  return createMcpMemoryToolHandler({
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
      ...(maxTotalTokens === undefined
        ? {}
        : {
            defaultPolicyDecorator: (policy) => ({
              ...policy,
              fine_assessment: {
                ...policy.fine_assessment,
                budgets: { ...policy.fine_assessment.budgets, max_total_tokens: maxTotalTokens }
              }
            })
          }),
      now: () => CLOCK,
      readSnapshot: snapshotClient.readSnapshot,
      conditionalFieldPort: snapshotClient.conditionalFieldPort as never,
      activeConstraintsPort: snapshotClient.activeConstraintsPort
    })
  });
}

describe("Slice B real SQLite + recall-read-worker + MCP stdio boundary", () => {
  it("resolves visible continuity, session_alias S1, unknown for erased/off-scope turns, and quoted directory attribution", async () => {
    const melanieTurn = "Melanie: Marrying my partner and promising to be together forever was the best part of last weekend.";
    const sources = [
      {
        id: "host-session:conv26:r0",
        text: "User: Lantern Archive opening round zero.",
        eventTime: "2026-09-10T10:00:00.000Z",
        vector: [1, 0, 0]
      },
      {
        id: "host-session:conv26:r1",
        text: "Assistant: Middle round one in session.",
        eventTime: "2026-09-11T10:00:00.000Z",
        vector: [0.3, 0.95, 0]
      },
      {
        id: "host-session:conv26:r2",
        text: "User: Round two stays visible with Lantern Archive.",
        eventTime: "2026-09-12T10:00:00.000Z",
        vector: [0.9, 0.4, 0]
      },
      {
        id: "host-session:conv26:r3",
        text: "Assistant: Off-scope round three.",
        scope: "global_core" as const,
        eventTime: "2026-09-13T10:00:00.000Z",
        vector: [0, 1, 0]
      },
      {
        id: "host-session:conv26:r31",
        text: melanieTurn,
        eventTime: "2026-09-14T10:00:00.000Z",
        vector: [0.6, 0.8, 0]
      }
    ];

    await withIndexedSources(sources, async (fixture) => {
      const { database } = fixture;
      const rootBySourceId = new Map(fixture.targets.map((t) => [t.source_id, t]));
      const r0 = rootBySourceId.get(sources[0]!.id)!;
      const r1 = rootBySourceId.get(sources[1]!.id)!;
      const r2 = rootBySourceId.get(sources[2]!.id)!;
      const r3 = rootBySourceId.get(sources[3]!.id)!;
      const r31 = rootBySourceId.get(sources[4]!.id)!;

      // Link r0 -> r1 -> r2 -> r3 in one session.
      const insertMsg = database.connection.prepare(
        `INSERT INTO host_session_messages (workspace_id, container_key, message_id, position, container_scope, container_id, role, completeness, fidelity, host_reported_at, content_digest, run_id, producer, admitted_at, pending_body, round_index, round_root_id)
         VALUES (?, 'conv26-session', ?, ?, 'session', 'conv26', 'user', 'complete', 'original_bytes', ?, ?, 'run-cf', 'test', ?, NULL, ?, ?)`
      );
      insertMsg.run(WS, "m0", 0, sources[0]!.eventTime, sha256Hex("r0"), CLOCK, 0, r0.target.root_id);
      insertMsg.run(WS, "m1", 1, sources[1]!.eventTime, sha256Hex("r1"), CLOCK, 1, r1.target.root_id);
      insertMsg.run(WS, "m2", 2, sources[2]!.eventTime, sha256Hex("r2"), CLOCK, 2, r2.target.root_id);
      insertMsg.run(WS, "m3", 3, sources[3]!.eventTime, sha256Hex("r3"), CLOCK, 3, r3.target.root_id);
      await materializeWorkspaceSessionStructuralRelations({
        database,
        assertionService: createAssertionService(database),
        workspaceId: WS,
        useSourceRecordedTime: true
      });

      const r31Span: readonly [number, number] = [0, Buffer.byteLength(melanieTurn, "utf8")];

      const snapshotClient = await fixture.openClient();
      const handler = createHandler(database, snapshotClient as never);
      const clientToServer = new PassThrough();
      const serverToClient = new PassThrough();
      const server = await runAlayaMcpStdioServer({
        memoryToolHandler: handler,
        contextProvider: () => ({
          workspaceId: WS,
          runId: null,
          agentTarget: "codex",
          sessionId: "slice-b-continuity"
        }),
        stdin: clientToServer,
        stdout: serverToClient
      });
      const client = new Client({ name: "slice-b-client", version: "test" }, { capabilities: {} });

      try {
        await client.connect(new PipeClientTransport(serverToClient, clientToServer));

        const baseArgs = {
          ...capableRecallConsumerDeclaration(),
          query: "Lantern Archive",
          scope_class: "project",
          dimension: null,
          domain_tags: null,
          max_results: 2,
          result_kind_view: "source_only"
        };

        // 1. All 3 project turns visible across items + directory -> S1 links R01 <-> R02/R03, and R31 directory preserves "Melanie:" opening_quote!
        const page1Call = await client.callTool({
          name: "soul.recall",
          arguments: { ...baseArgs, response_view: "passage" }
        });
        expect(page1Call.isError).toBeUndefined();
        const page1 = SoulRecallPassageResponseSchema.parse(
          (page1Call.structuredContent as { output: unknown }).output
        );
        const page1Text = (page1Call.content as Array<{ type: string; text: string }>)[0]!.text;
        expect(page1Text).toBe(renderPassageToolOutputText(page1));

        // Find the visible entries for r0, r1, r2, r31 across items + directory.
        const dir = page1.directory ?? [];
        const r31Dir = dir.find((d) => d.line.includes("Marrying my partner"));
        expect(r31Dir, `items=${JSON.stringify(page1.items.map(i => i.kind === "source_passage" ? i.fragments[0]?.text : i.kind))} dir=${JSON.stringify(dir)}`).toBeDefined();
        expect(r31Dir!.attribution).toEqual({
          status: "quoted",
          recorded_role: "user",
          opening_quote: "Melanie: Marrying my partner and promising to be together forever was the best part.…".slice(0, 86).length > 0
            ? expect.stringContaining("Melanie: Marrying my partner")
            : "",
          start_byte: r31Span[0],
          end_byte: r31Span[1]
        });
        expect(r31Dir!.attribution?.opening_quote?.startsWith("Melanie: Marrying my partner")).toBe(true);
        expect(page1Text).toContain("attribution=quoted(user)");
        expect(page1Text).toContain("Melanie: Marrying my partner");

        // R01 (r0) -> next_label points to R03 or R04 (whichever label r1 got), R02 (r2) has prev_label -> r1's label and has_next_turn === "unknown" (r3 is global_core off-scope!).
        const r0Item = page1.items.find((it) => it.kind === "source_passage" && it.fragments[0]?.text.includes("opening round zero"));
        expect(r0Item?.kind).toBe("source_passage");
        if (r0Item?.kind === "source_passage") {
          expect(r0Item.continuity?.session_alias).toBe("S1");
          expect(r0Item.continuity?.has_prev_turn).toBe("unknown");
          expect(r0Item.continuity?.has_next_turn).toBe(true);
          expect(r0Item.continuity?.next_label).toBeDefined();
        }
        const r2Item = page1.items.find((it) => it.kind === "source_passage" && it.fragments[0]?.text.includes("Round two stays visible"));
        if (r2Item?.kind === "source_passage") {
          expect(r2Item.continuity?.session_alias).toBe("S1");
          expect(r2Item.continuity?.has_prev_turn).toBe(true);
          expect(r2Item.continuity?.prev_label).toBeDefined();
          // r3 is global_core off-scope -> MUST NOT leak existence -> "unknown"!
          expect(r2Item.continuity?.has_next_turn).toBe("unknown");
          expect(r2Item.continuity?.next_label).toBeUndefined();
        }

        // Legacy full and compact remain unchanged (no passage fields, JSON text).
        const fullCall = await client.callTool({ name: "soul.recall", arguments: baseArgs });
        expect(fullCall.isError).toBeUndefined();
        SoulMemorySearchResponseSchema.parse((fullCall.structuredContent as { output: unknown }).output);
        expect((fullCall.content as Array<{ type: string; text: string }>)[0]!.text)
          .toBe(JSON.stringify(fullCall.structuredContent));

        const compactCall = await client.callTool({
          name: "soul.recall",
          arguments: { ...baseArgs, response_view: "compact" }
        });
        expect(compactCall.isError).toBeUndefined();
        SoulMemorySearchCompactResponseSchema.parse((compactCall.structuredContent as { output: unknown }).output);
        expect((compactCall.content as Array<{ type: string; text: string }>)[0]!.text)
          .toBe(JSON.stringify(compactCall.structuredContent));

        // 2. Erase r1 -> r0 and r2 stay visible, MUST NOT skip erased intermediate r1 to link r0 <-> r2, and MUST emit "unknown"!
        new SqliteFieldEraseBarrierRepo(database, fieldContractSha256).apply({
          barrier_id: "erase-r1",
          workspace_id: WS,
          generation_id: null,
          subject_kind: "source_record",
          subject_id: r1.target.root_id,
          erased_at: CLOCK
        });
        const postEraseCall = await client.callTool({
          name: "soul.recall",
          arguments: { ...baseArgs, response_view: "passage" }
        });
        expect(postEraseCall.isError).toBeUndefined();
        const postErasePage = SoulRecallPassageResponseSchema.parse(
          (postEraseCall.structuredContent as { output: unknown }).output
        );
        const postR0 = postErasePage.items.find((it) => it.kind === "source_passage" && it.fragments[0]?.text.includes("opening round zero"));
        const postR2 = postErasePage.items.find((it) => it.kind === "source_passage" && it.fragments[0]?.text.includes("Round two stays visible"));
        if (postR0?.kind === "source_passage") {
          expect(postR0.continuity?.has_next_turn).toBe("unknown");
          expect(postR0.continuity?.next_label).toBeUndefined();
          expect(postR0.continuity?.session_alias).toBeUndefined();
        }
        if (postR2?.kind === "source_passage") {
          expect(postR2.continuity?.has_prev_turn).toBe("unknown");
          expect(postR2.continuity?.prev_label).toBeUndefined();
          expect(postR2.continuity?.session_alias).toBeUndefined();
        }
      } finally {
        await client.close();
        await server.close();
      }
    },
    SIMULATED_CONFIGURATION,
    async (directory) => {
      const dbFile = join(directory, "alaya.db");
      const { database } = await createRecallRealStorage(() => undefined, dbFile);
      try {
        const stores = createSqliteFieldFormationStores({ database, repos: createDaemonFieldRepos({ database }) });
        const admission = createAuditedSourceAdmission({
          stores,
          eventLogRepo: new SqliteEventLogRepo(database),
          runtimeNotifier: { notifyEntry: async () => undefined },
          sha256: fieldContractSha256
        });
        for (const source of sources) {
          const isR31 = source.id === "host-session:conv26:r31";
          const span: readonly [number, number] = [0, Buffer.byteLength(source.text, "utf8")];
          const admitted = await admission.admit(
            {
              workspace_id: WS,
              source_id: source.id,
              source_version: "1",
              content_bytes: source.text,
              evidence_object_id: null,
              recorded_at: CLOCK,
              event_time: source.eventTime,
              valid_from: null,
              valid_to: null,
              speaker: "user",
              scope_class: source.scope ?? "project",
              spans: [],
              ...(isR31
                ? {
                    host_occurrences: [
                      {
                        occurrence_id: "D8:16",
                        utf8_span: span,
                        role: "user",
                        channel: null,
                        author_ref: null,
                        container_ref: null,
                        upstream_message_ref: null,
                        upstream_position: 0,
                        completeness: "complete",
                        fidelity: "original_bytes",
                        host_reported_at: source.eventTime
                      }
                    ]
                  }
                : {})
            },
            isR31
              ? {
                  workspaceId: WS,
                  hostCapture: () => ({ namespace: "bench", workspace_id: WS, producer: "test", basis: "pinned_dataset" })
                }
              : { workspaceId: WS }
          );
          if (isR31) {
            const target = {
              kind: "source_evidence" as const,
              workspace_id: WS,
              root_kind: "source_record" as const,
              root_id: admitted.record.identity,
              source_version: "1",
              content_digest: admitted.record.content_digest,
              evidence_object_id: null
            };
            const boundStmt: BoundSourceStatement = {
              contract: "source-statements-v1",
              session_id: "sess-1",
              artifact_key: source.id,
              source_root_id: target.root_id,
              source_corpus_digest: target.content_digest.slice("sha256:".length),
              source_target: target,
              source_span: span,
              message: {
                message_id: "D8:16",
                role: "user",
                text: melanieTurn,
                recorded_at: source.eventTime
              },
              statement: {
                text: "Marrying my partner and promising to be together forever was the best part.",
                relation: "reported event"
              },
              source_context: []
            };
            const hex = sha256Hex("stmt-r31");
            const stmtId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
            const artifact = sourceStatementArtifact(boundStmt, stmtId, sha256Hex);
            database.connection.transaction(() => {
              new SqliteEvidenceCapsuleRepo(database).createInCurrentTransaction(
                {
                  object_id: stmtId,
                  object_kind: "evidence_capsule",
                  schema_version: 1,
                  lifecycle_state: "active",
                  created_at: CLOCK,
                  updated_at: CLOCK,
                  created_by: "test",
                  evidence_kind: "conversation_excerpt",
                  semantic_anchor: { topic: boundStmt.statement.relation, keywords: [], summary: boundStmt.statement.text },
                  event_anchor: null,
                  physical_anchor: null,
                  evidence_health_state: "questionable",
                  gist: canonicalJson(boundStmt),
                  excerpt: boundStmt.message.text,
                  source_hash: boundStmt.source_target.content_digest,
                  run_id: "run-test",
                  workspace_id: WS,
                  surface_id: null
                },
                [],
                true
              );
              putSourceStatementArtifact(database, artifact);
            })();
          }
        }
      } finally {
        database.close();
        closeCachedDatabase(dbFile);
      }
    });
  }, 45_000);

  it("emits verified open_at / 3B inline match fragment over real stdio and supports direct open_pointer at open_at", async () => {
    const m1Text = "User: Intro message ending neatly here. " + "a".repeat(131);
    const m1Bytes = Buffer.byteLength(m1Text, "utf8"); // 171
    const gap = "0123456789".repeat(10); // 100 -> m2 starts at 271
    const m2Start = m1Bytes + 100;
    const m2Body = "Melanie: Clay throwing starts next Tuesday in cedar studio! " + "z".repeat(3500);
    const fullText = m1Text + gap + m2Body;
    const totalBytes = Buffer.byteLength(fullText, "utf8");

    const config = {
      ...SIMULATED_CONFIGURATION,
      profile: {
        ...SIMULATED_CONFIGURATION.profile,
        windowing: "utf8-byte-windows.v1" as const,
        window_bytes: m2Start // 271 B -> window 0 is [0, 271), window 1 is [271, 542)
      }
    };

    await withIndexedSources(
      [
        {
          id: "host-session:b759caee:doc",
          text: fullText,
          eventTime: "2026-09-10T10:00:00.000Z",
          vector: (chunkText) => (chunkText.includes("Clay throwing") ? [1, 0, 0] : [0, 1, 0])
        }
      ],
      async (fixture) => {
        const snapshotClient = await fixture.openClient();
        const handler = createHandler(fixture.database, snapshotClient as never, 720);
        const clientToServer = new PassThrough();
        const serverToClient = new PassThrough();
        const server = await runAlayaMcpStdioServer({
          memoryToolHandler: handler,
          contextProvider: () => ({
            workspaceId: WS,
            runId: null,
            agentTarget: "codex",
            sessionId: "slice-b-open-at"
          }),
          stdin: clientToServer,
          stdout: serverToClient
        });
        const client = new Client({ name: "slice-b-open-at-client", version: "test" }, { capabilities: {} });

        try {
          await client.connect(new PipeClientTransport(serverToClient, clientToServer));

          const recallCall = await client.callTool({
            name: "soul.recall",
            arguments: {
              ...capableRecallConsumerDeclaration(),
              query: "kiln ceramic workshop",
              scope_class: "project",
              dimension: null,
              domain_tags: null,
              max_results: 1,
              result_kind_view: "source_only",
              response_view: "passage"
            }
          });
          expect(recallCall.isError).toBeUndefined();
          const page = SoulRecallPassageResponseSchema.parse(
            (recallCall.structuredContent as { output: unknown }).output
          );
          const item = page.items[0]!;
          expect(item.kind).toBe("source_passage");
          if (item.kind !== "source_passage") throw new Error("expected source_passage");
          expect(item.fragments.length).toBeGreaterThanOrEqual(1);
          expect(item.fragments[0]!.start_byte).toBe(0);
          expect(item.fragments[0]!.end_byte).toBe(m1Bytes);
          // Match is at 271..542; either open_at: 271 is emitted or the 3B fragment opens a disjoint match window (> 171) covering 271+.
          const openOffset = item.open_at ?? item.fragments[1]?.start_byte;
          expect(openOffset).toBeDefined();
          expect(openOffset!).toBeGreaterThan(m1Bytes);
          expect(openOffset!).toBeLessThanOrEqual(m2Start);
          if (item.fragments[1] !== undefined) {
            expect(item.fragments[1].text).toContain("Melanie: Clay throwing");
          }

          const openCall = await client.callTool({
            name: "soul.open_pointer",
            arguments: {
              delivery_id: page.delivery_id,
              label: item.label!,
              start_offset: m2Start,
              byte_budget: 120,
              response_view: "passage"
            }
          });
          expect(openCall.isError).toBeUndefined();
          const opened = SoulOpenPointerPassageResponseSchema.parse(
            (openCall.structuredContent as { output: unknown }).output
          );
          if (opened.item.kind !== "source_passage") throw new Error("expected source_passage");
          expect(opened.item.fragments[0]!.start_byte).toBe(m2Start);
          expect(opened.item.fragments[0]!.text).toContain("Melanie: Clay throwing");
        } finally {
          await client.close();
          await server.close();
        }
      },
      config,
      async (directory) => {
        const dbFile = join(directory, "alaya.db");
        const { database } = await createRecallRealStorage(() => undefined, dbFile);
        try {
          const stores = createSqliteFieldFormationStores({ database, repos: createDaemonFieldRepos({ database }) });
          const admission = createAuditedSourceAdmission({
            stores,
            eventLogRepo: new SqliteEventLogRepo(database),
            runtimeNotifier: { notifyEntry: async () => undefined },
            sha256: fieldContractSha256
          });
          await admission.admit(
            {
              workspace_id: WS,
              source_id: "host-session:b759caee:doc",
              source_version: "1",
              content_bytes: fullText,
              evidence_object_id: null,
              recorded_at: CLOCK,
              event_time: "2026-09-10T10:00:00.000Z",
              valid_from: null,
              valid_to: null,
              speaker: "user",
              scope_class: "project",
              spans: [],
              host_occurrences: [
                {
                  occurrence_id: "m1",
                  utf8_span: [0, m1Bytes],
                  role: "user",
                  channel: null,
                  author_ref: null,
                  container_ref: null,
                  upstream_message_ref: null,
                  upstream_position: 0,
                  completeness: "complete",
                  fidelity: "original_bytes"
                },
                {
                  occurrence_id: "m2",
                  utf8_span: [m2Start, totalBytes],
                  role: "assistant",
                  channel: null,
                  author_ref: null,
                  container_ref: null,
                  upstream_message_ref: null,
                  upstream_position: 1,
                  completeness: "complete",
                  fidelity: "original_bytes"
                }
              ]
            },
            {
              workspaceId: WS,
              hostCapture: () => ({ namespace: "test", workspace_id: WS, producer: "test", basis: "pinned_dataset" })
            }
          );
        } finally {
          database.close();
          closeCachedDatabase(dbFile);
        }
      }
    );
  }, 45_000);
});
