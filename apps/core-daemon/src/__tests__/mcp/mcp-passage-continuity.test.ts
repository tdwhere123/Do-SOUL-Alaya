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
  hashContentDigest,
  hashSourceRecordId,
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
import { resolveVisibleMemberContinuity } from "../../runtime/recall-read-worker/member-index-continuity.js";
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
    recallService: (() => {
      const inner = new RecallService({
        ...createDependencies().dependencies,
        now: () => CLOCK,
        readSnapshot: snapshotClient.readSnapshot,
        conditionalFieldPort: snapshotClient.conditionalFieldPort as never,
        activeConstraintsPort: snapshotClient.activeConstraintsPort
      });
      if (maxTotalTokens === undefined) return inner;
      return {
        recall: async (recallParams: Parameters<RecallService["recall"]>[0]) =>
          await inner.recall({
            ...recallParams,
            ...(recallParams.policyOverride === undefined
              ? {}
              : {
                  policyOverride: {
                    ...recallParams.policyOverride,
                    fine_assessment: {
                      ...recallParams.policyOverride.fine_assessment,
                      budgets: {
                        ...recallParams.policyOverride.fine_assessment.budgets,
                        max_total_tokens: maxTotalTokens
                      }
                    }
                  }
                })
          })
      };
    })()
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
        const observedPage1 = await snapshotClient.observeSourceSemantics(
          { capture_page_attempts: true, max_events: 512, max_bytes: 512_000 },
          async () =>
            await client.callTool({
              name: "soul.recall",
              arguments: { ...baseArgs, response_view: "passage" }
            })
        );
        expect(observedPage1.outcome.status).toBe("success");
        if (observedPage1.outcome.status !== "success") throw new Error("expected success");
        const page1Call = observedPage1.outcome.value;
        expect(page1Call.isError).toBeUndefined();
        const page1 = SoulRecallPassageResponseSchema.parse(
          (page1Call.structuredContent as { output: unknown }).output
        );
        const page1Text = (page1Call.content as Array<{ type: string; text: string }>)[0]!.text;
        expect(page1Text).toBe(renderPassageToolOutputText(page1));

        // Verify byte-for-byte JSON & text SHA-256 parity between real stdio delivery (with S1 continuity, directory,
        // and quoted Melanie attribution) and worker settlement reconciliation + replay verification!
        const {
          reconcileSettledPassageEnrichmentCapture,
          verifyPassageEnrichmentReplay
        } = await import("../../../../../packages/core/src/recall/runtime/passage-match-replay.js");
        const allPage1Events = observedPage1.observations.flatMap((frame) => frame.events);
        const page1Meta = allPage1Events.find((e) => e.kind === "field_page_metadata")?.data as { preparation_id?: string } | undefined;
        const page1Attempt = allPage1Events.filter((e) => e.kind === "field_page_attempt").at(-1)?.data as {
          passage_enrichment?: Parameters<typeof reconcileSettledPassageEnrichmentCapture>[0];
          request: Parameters<typeof reconcileSettledPassageEnrichmentCapture>[2];
          request_digest: string;
        } | undefined;
        const page1Settlement = allPage1Events.find((e) =>
          e.kind === "delivery_settlement" && (e.data as { preparation_id?: string })?.preparation_id === page1Meta?.preparation_id
        )?.data as { passage_settlement?: Parameters<typeof reconcileSettledPassageEnrichmentCapture>[1] } | undefined;
        expect(page1Meta?.preparation_id).toBeDefined();
        expect(page1Attempt?.passage_enrichment).toBeDefined();
        expect(page1Settlement?.passage_settlement).toBeDefined();
        const page1Reconciled = reconcileSettledPassageEnrichmentCapture(
          page1Attempt!.passage_enrichment!,
          page1Settlement!.passage_settlement!,
          page1Attempt!.request,
          page1Attempt!.request_digest
        );
        expect(page1Reconciled.representation.final_passage_sha256).toBe(fieldContractSha256(JSON.stringify(page1)));
        expect(page1Reconciled.representation.final_passage_text_sha256).toBe(fieldContractSha256(page1Text));
        expect(verifyPassageEnrichmentReplay(page1Reconciled, page1Attempt!.request, page1Attempt!.request_digest).valid).toBe(true);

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
        const tightHandler = createHandler(fixture.database, snapshotClient as never, 448);
        const generousHandler = createHandler(fixture.database, snapshotClient as never);
        const clientToServer = new PassThrough();
        const serverToClient = new PassThrough();
        const server = await runAlayaMcpStdioServer({
          memoryToolHandler: tightHandler,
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
          expect(item.fragments).toHaveLength(1);
          expect(item.fragments[0]!.start_byte).toBe(0);
          expect(item.fragments[0]!.end_byte).toBe(m1Bytes);
          const openAt = item.open_at;
          expect(openAt).toBeDefined();
          expect(openAt).toBe(m2Start);

          const openCall = await client.callTool({
            name: "soul.open_pointer",
            arguments: {
              delivery_id: page.delivery_id,
              label: item.label!,
              start_offset: openAt!,
              byte_budget: 120,
              response_view: "passage"
            }
          });
          expect(openCall.isError).toBeUndefined();
          const opened = SoulOpenPointerPassageResponseSchema.parse(
            (openCall.structuredContent as { output: unknown }).output
          );
          if (opened.item.kind !== "source_passage") throw new Error("expected source_passage");
          expect(opened.item.fragments[0]!.start_byte).toBe(openAt);
          expect(opened.item.fragments[0]!.text).toContain("Melanie: Clay throwing");

          // Generous budget emits 3B inline match fragment bounded to M2 with recorded_role: "assistant".
          const generousResult = await generousHandler.call({
            toolName: "soul.recall",
            arguments: {
              ...capableRecallConsumerDeclaration(),
              query: "kiln ceramic workshop",
              scope_class: "project",
              dimension: null,
              domain_tags: null,
              max_results: 1,
              result_kind_view: "source_only",
              response_view: "passage"
            },
            context: { workspaceId: WS, runId: null, agentTarget: "codex", sessionId: "slice-b-open-at-gen" }
          });
          expect(generousResult.ok).toBe(true);
          if (generousResult.ok) {
            const genPage = SoulRecallPassageResponseSchema.parse(generousResult.output);
            const genItem = genPage.items[0]!;
            if (genItem.kind !== "source_passage") throw new Error("expected source_passage");
            expect(genItem.fragments).toHaveLength(2);
            expect(genItem.fragments[1]!.start_byte).toBe(m2Start);
            expect(genItem.fragments[1]!.recorded_role).toBe("assistant");
            expect(genItem.fragments[1]!.text).toContain("Melanie: Clay throwing");
          }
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

  it("handles truncated relation pages, forward forks without S-alias leakage, off-page probe caps before fallback lookups, and strict immediate adjacent selection", async () => {
    const { database } = await createRecallRealStorage(() => undefined, ":memory:");
    try {
      const records = new SqliteFieldSourceRecordRepo(database, fieldContractSha256);
      const mkRec = (id: string, body: string, scope: "project" | "global_core" = "project",
        sourceRecordIds?: readonly string[]) => {
        const digest = hashContentDigest(body, fieldContractSha256);
        const base = {
          workspace_id: WS,
          source_id: `src-${id}`,
          source_version: "1",
          content_digest: digest,
          evidence_object_id: null,
          recorded_at: CLOCK,
          event_time: CLOCK,
          valid_from: null,
          valid_to: null,
          operator_id: "test",
          speaker: "user" as const,
          scope_class: scope,
          attribution_context: null,
          source_representation: sourceRecordIds === undefined ? { kind: "original_body" as const }
            : { kind: "canonical_projection" as const, source_record_ids: sourceRecordIds },
          source_body: body
        };
        const recordId = hashSourceRecordId(base, fieldContractSha256);
        records.insert({ record_id: recordId, ...base });
        return recordId;
      };
      const insertEdge = (assertionId: string, src: string, tgt: string, kind: "prev_round_in_session" | "next_round_in_session", receipt: unknown) => {
        database.connection.prepare(
          `INSERT INTO relation_assertions (assertion_id, workspace_id, admission_event_id, identity_key, anchors_json, relation_kind, validity_json, formation_receipt_json, admitted_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          assertionId,
          WS,
          `evt-${assertionId}`,
          `key-${assertionId}`,
          JSON.stringify({ source_anchor: { kind: "object", object_id: src }, target_anchor: { kind: "object", object_id: tgt } }),
          kind,
          JSON.stringify({ kind: "open", valid_from: CLOCK }),
          receipt === null ? null : JSON.stringify(receipt),
          CLOCK
        );
        database.connection.prepare(
          `INSERT INTO relation_assertion_evidence (assertion_id, evidence_id, source_event_type, source_event_id, source_occurred_at)
           VALUES (?, ?, 'soul.field.source_record.admitted', ?, ?)`
        ).run(assertionId, `ev-${assertionId}`, `evt-src-${assertionId}`, CLOCK);
      };
      const sessionReceipt = (kind: "prev_round_in_session" | "next_round_in_session", src: string, tgt: string, prevRound: number, nextRound: number) => ({
        operator_id: "session_structural_relation_v1",
        parameters: { container_key: "sess-1", prev_round: prevRound, next_round: nextRound },
        decision: { relation_kind: kind, source_object_id: src, target_object_id: tgt },
        source_observations: [{ source_kind: "event_log_entry", source_id: src, source_sha256: "0".repeat(64) }]
      });

      // (a) 8-row truncated relation page returns "unknown" with no next_label / session_alias
      const truncA = mkRec("trunc-a", "A body");
      const truncTargets = Array.from({ length: 8 }, (_, i) => mkRec(`trunc-t${i}`, `Target ${i}`));
      for (let i = 0; i < 8; i += 1) {
        insertEdge(`a-trunc-${i}`, truncA, truncTargets[i]!, "next_round_in_session", sessionReceipt("next_round_in_session", truncA, truncTargets[i]!, 0, 1));
      }
      insertEdge("a-trunc-rev", truncTargets[0]!, truncA, "prev_round_in_session", sessionReceipt("prev_round_in_session", truncTargets[0]!, truncA, 0, 1));
      const truncRes = resolveVisibleMemberContinuity(database, {
        workspaceId: WS,
        asOf: CLOCK,
        authorizedScopes: ["project"],
        visibleEntries: [
          { label: "R01", rootId: truncA },
          { label: "R02", rootId: truncTargets[0]! }
        ]
      });
      expect(truncRes.R01).toEqual({ has_prev_turn: "unknown", has_next_turn: "unknown" });
      expect(truncRes.R02?.session_alias).toBeUndefined();

      // (b) Forward fork A -> {B, C} where B -> prev: A MUST NOT publish an S alias linking A and B
      const forkA = mkRec("fork-a", "Fork A");
      const forkB = mkRec("fork-b", "Fork B");
      const forkC = mkRec("fork-c", "Fork C");
      insertEdge("a-fork-ab", forkA, forkB, "next_round_in_session", sessionReceipt("next_round_in_session", forkA, forkB, 0, 1));
      insertEdge("a-fork-ac", forkA, forkC, "next_round_in_session", sessionReceipt("next_round_in_session", forkA, forkC, 0, 1));
      insertEdge("a-fork-ba", forkB, forkA, "prev_round_in_session", sessionReceipt("prev_round_in_session", forkB, forkA, 0, 1));
      const forkRes = resolveVisibleMemberContinuity(database, {
        workspaceId: WS,
        asOf: CLOCK,
        authorizedScopes: ["project"],
        visibleEntries: [
          { label: "R01", rootId: forkA },
          { label: "R02", rootId: forkB }
        ]
      });
      expect(forkRes.R01?.has_next_turn).toBe("unknown");
      expect(forkRes.R01?.next_label).toBeUndefined();
      expect(forkRes.R01?.session_alias).toBeUndefined();
      expect(forkRes.R02?.session_alias).toBeUndefined();

      // (c) Off-page target probe cap (8 distinct probes) enforced BEFORE host-session fallback lookup
      const insertHostMsg = database.connection.prepare(
        `INSERT INTO host_session_messages (workspace_id, container_key, message_id, position, container_scope, container_id, role, completeness, fidelity, host_reported_at, content_digest, run_id, producer, admitted_at, pending_body, round_index, round_root_id)
         VALUES (?, ?, ?, ?, 'session', ?, 'user', 'complete', 'original_bytes', ?, ?, 'run-cap', 'test', ?, NULL, ?, ?)`
      );
      const visibleAnchors = Array.from({ length: 10 }, (_, i) => mkRec(`cap-src-${i}`, `Cap src ${i}`));
      const offPageTargets = Array.from({ length: 10 }, (_, i) => mkRec(`cap-tgt-${i}`, `Cap tgt ${i}`));
      for (let i = 0; i < 10; i += 1) {
        const container = `cap-c-${i}`;
        insertHostMsg.run(WS, container, `m-s-${i}`, 0, container, CLOCK, sha256Hex(`s${i}`), CLOCK, 0, visibleAnchors[i]!);
        insertHostMsg.run(WS, container, `m-t-${i}`, 1, container, CLOCK, sha256Hex(`t${i}`), CLOCK, 1, offPageTargets[i]!);
        insertEdge(`a-cap-${i}`, visibleAnchors[i]!, offPageTargets[i]!, "next_round_in_session", null);
      }
      const hasConsecutiveSpy = vi.spyOn(SqliteRelationRecallReader.prototype, "hasConsecutiveHostSessionRounds");
      const capRes = resolveVisibleMemberContinuity(database, {
        workspaceId: WS,
        asOf: CLOCK,
        authorizedScopes: ["project"],
        visibleEntries: visibleAnchors.map((rootId, i) => ({ label: `R${String(i + 1).padStart(2, "0")}`, rootId }))
      });
      // Only the first 8 off-page targets trigger fallback host-session lookup; 9th and 10th are blocked before fallback runs!
      expect(hasConsecutiveSpy).toHaveBeenCalledTimes(8);
      expect(capRes.R08?.has_next_turn).toBe(true);
      expect(capRes.R09?.has_next_turn).toBe("unknown");
      expect(capRes.R10?.has_next_turn).toBe("unknown");

      // (c2) Exhausted off-page cap MUST NOT hide a fork or mint a false session_alias when a visible neighbor has a reciprocal edge.
      const forkCapX = mkRec("fork-cap-x", "ForkCap X");
      const forkCapY = mkRec("fork-cap-y", "ForkCap Y");
      const forkCapOff = mkRec("fork-cap-off", "ForkCap Off");
      insertHostMsg.run(WS, "fork-cap-vis", "m-fc-x", 0, "fork-cap-vis", CLOCK, sha256Hex("fcx"), CLOCK, 0, forkCapX);
      insertHostMsg.run(WS, "fork-cap-vis", "m-fc-y", 1, "fork-cap-vis", CLOCK, sha256Hex("fcy"), CLOCK, 1, forkCapY);
      insertHostMsg.run(WS, "fork-cap-off-c", "m-fc-x2", 0, "fork-cap-off-c", CLOCK, sha256Hex("fcx2"), CLOCK, 0, forkCapX);
      insertHostMsg.run(WS, "fork-cap-off-c", "m-fc-z", 1, "fork-cap-off-c", CLOCK, sha256Hex("fcz"), CLOCK, 1, forkCapOff);
      insertEdge("a-fc-xy", forkCapX, forkCapY, "next_round_in_session", null);
      insertEdge("a-fc-xz", forkCapX, forkCapOff, "next_round_in_session", null);
      insertEdge("a-fc-yx", forkCapY, forkCapX, "prev_round_in_session", null);
      const forkCapRes = resolveVisibleMemberContinuity(database, {
        workspaceId: WS,
        asOf: CLOCK,
        authorizedScopes: ["project"],
        visibleEntries: [
          ...visibleAnchors.slice(0, 8).map((rootId, i) => ({ label: `R${String(i + 1).padStart(2, "0")}`, rootId })),
          { label: "R09", rootId: forkCapX },
          { label: "R10", rootId: forkCapY }
        ]
      });
      // Because the 8 off-page probes are already exhausted by R01..R08, forkCapX -> forkCapOff is indeterminate;
      // forkCapX must fail closed (no next_label, no false session_alias on R09/R10!).
      expect(forkCapRes.R09?.has_next_turn).toBe("unknown");
      expect(forkCapRes.R09?.next_label).toBeUndefined();
      expect(forkCapRes.R09?.session_alias).toBeUndefined();
      expect(forkCapRes.R10?.session_alias).toBeUndefined();

      // (d) Shared adjacent reader does NOT skip past an off-scope immediate attested neighbor
      const adjSrc = mkRec("adj-src", "Anchor body", "project");
      const adjOffScope = mkRec("adj-off", "Secret core body", "global_core");
      const adjOther = mkRec("adj-other", "Other project body", "project");
      insertEdge("a-adj-off", adjSrc, adjOffScope, "next_round_in_session", sessionReceipt("next_round_in_session", adjSrc, adjOffScope, 0, 1));
      insertEdge("a-adj-other", adjSrc, adjOther, "next_round_in_session", sessionReceipt("next_round_in_session", adjSrc, adjOther, 0, 1));
      const rootReader = new SqliteSourceRootRecallReader(records, new SqliteEvidenceCapsuleRepo(database), new SqliteRelationRecallReader(database));
      const adj = rootReader.readAdjacentSourceTargets({
        workspaceId: WS,
        rootId: adjSrc,
        steps: 1,
        asOf: CLOCK,
        remainingByteBudget: 2048,
        anchorScopeClass: "project"
      });
      expect(adj).toEqual([]);

      const origins = Array.from({ length: 50 }, (_, i) => mkRec(`basis-${i}`, `Origin ${i}`));
      const projected = mkRec("dependency-heavy", "Derived turn", "project", origins);
      const neighbor = mkRec("after-projection", "Original turn");
      insertEdge("projection-next", projected, neighbor, "next_round_in_session",
        sessionReceipt("next_round_in_session", projected, neighbor, 0, 1));
      insertEdge("projection-prev", neighbor, projected, "prev_round_in_session",
        sessionReceipt("prev_round_in_session", neighbor, projected, 0, 1));
      const pair = [{ rootId: projected, label: "P" }, { rootId: neighbor, label: "N" }];
      const headReads = vi.spyOn(SqliteFieldSourceRecordRepo.prototype, "findByIdBounded");
      const onRead = vi.fn<(read: { nativeVisits: number; bytesRead: number; rowVisits: number }) => void>();
      const funded = resolveVisibleMemberContinuity(database, {
        workspaceId: WS, asOf: CLOCK, authorizedScopes: ["project"], visibleEntries: pair, onRead
      });
      expect(funded.P).toMatchObject({ has_next_turn: true, next_label: "N" });
      expect(funded.N).toMatchObject({ has_prev_turn: true, prev_label: "P" });
      expect(onRead.mock.calls.filter(([read]) => read.nativeVisits === 105)).toHaveLength(3);

      headReads.mockClear();
      onRead.mockClear();
      // Reserving the relation batch for 63 roots leaves only 64 work units for continuity probes.
      const tight = resolveVisibleMemberContinuity(database, {
        workspaceId: WS, asOf: CLOCK, authorizedScopes: ["project"], onRead,
        visibleEntries: [...pair, ...Array.from({ length: 61 }, (_, i) => ({ rootId: `absent-${i}`, label: `R${i}` }))]
      });
      expect(tight.P).toEqual({ has_prev_turn: "unknown", has_next_turn: "unknown" });
      expect(tight.N).toEqual({ has_prev_turn: "unknown", has_next_turn: "unknown" });
      const refusedHeads = headReads.mock.calls.flatMap(([, rootId, , , allowance], index) => {
        if (rootId !== projected) return [];
        expect(allowance?.workLimit).toBeLessThan(105);
        const result = headReads.mock.results[index]?.value;
        expect(result).toMatchObject({ resourceLimited: true, dependencyWork: 0, nativeBytes: 0 });
        return [{ nativeVisits: 5, bytesRead: result.metadataBytes, rowVisits: 1 }];
      });
      expect(refusedHeads).toHaveLength(2);
      expect(onRead.mock.calls.filter(([read]) => read.nativeVisits === 5 && read.bytesRead === refusedHeads[0]!.bytesRead))
        .toEqual(refusedHeads.map(read => [read]));

      headReads.mockClear();
      onRead.mockClear();
      const headOnly = resolveVisibleMemberContinuity(database, {
        workspaceId: WS, asOf: CLOCK, authorizedScopes: ["project"], onRead,
        visibleEntries: [pair[1]!, ...Array.from({ length: 61 }, (_, i) => ({ rootId: `absent-${i}`, label: `R${i}` }))]
      });
      expect(headOnly.N?.has_prev_turn).toBe("unknown");
      const payloadIndex = headReads.mock.calls.findIndex(([, rootId, byteLimit]) => rootId === projected && byteLimit === 64);
      expect(payloadIndex).toBeGreaterThan(0);
      expect(headReads.mock.calls[payloadIndex]?.[4]?.workLimit).toBeLessThan(105);
      const refusedPayload = headReads.mock.results[payloadIndex]?.value;
      expect(refusedPayload).toMatchObject({ resourceLimited: true, dependencyWork: 0, nativeBytes: 0 });
      expect(onRead.mock.calls).toContainEqual([{ nativeVisits: 5, bytesRead: refusedPayload.metadataBytes, rowVisits: 1 }]);
    } finally {
      database.close();
    }
  });

  it("refuses unprepared passage_enrichment via acknowledgeWorkerDeliveryWithSettlement on an already-issued page", async () => {
    const { prepareWorkerDelivery, acknowledgeWorkerDeliveryWithSettlement } = await import(
      "../../runtime/recall-read-worker/prepared-delivery.js"
    );
    const { createRecallReadWorkerRuntime } = await import(
      "../../runtime/recall-read-worker/runtime.js"
    );
    const { issueRetainedIndex, attachIndexSurfaces } = await import(
      "../../../../../packages/core/dist/recall/runtime/recall-index-commit.js"
    );
    const { bindIssuedDeliveryId } = await import(
      "../../../../../packages/core/dist/recall/runtime/index-continuation.js"
    );
    const { indexEntryCacheKey } = await import("@do-soul/alaya-protocol");

    const fakeIndex = {
      schema_version: 1,
      result_version: "ordinary-native-field.v16",
      query_id: "q-already-issued",
      snapshot_id: "snap-1",
      interpretation_id: "interp-1",
      as_of: CLOCK,
      order_status: "ordered",
      completeness: { logical_index: "complete", transport: "complete", payload: "complete" },
      continuation: null,
      representation: { page_budget: 3000, disclosure_codec: "default" },
      entries: [
        {
          schema_version: 1,
          hypothesis_id: "h-1",
          binding_context: "ctx-1",
          output_binding: "b-1",
          target: {
            kind: "source_evidence",
            workspace_id: WS,
            root_kind: "source_record",
            root_id: "root-already-issued",
            source_version: "1",
            content_digest: `sha256:${"a".repeat(64)}`,
            evidence_object_id: null,
            span: {
              content_start: 0,
              content_end: 10,
              content_complete: false,
              original_complete: false,
              retained_extent: "body"
            }
          },
          rank: 1,
          label: "R01"
        }
      ]
    } as unknown as Parameters<typeof issueRetainedIndex>[0];
    // Mark index as already issued (matching the replayed-page path where issuedDeliveryIdOf(retained) !== undefined).
    bindIssuedDeliveryId(fakeIndex, "delivery_already_issued_test");

    const entryKey = indexEntryCacheKey(fakeIndex.entries[0]!);
    const { database } = await createRecallRealStorage(() => undefined);
    try {
      const runtime = createRecallReadWorkerRuntime(database);
      const prepId = prepareWorkerDelivery(
        runtime,
        {
          index: fakeIndex,
          execution_receipt: { workspace_id: WS } as never,
          execution_id: "exec-already-issued",
          issue: (issued: Parameters<typeof issueRetainedIndex>[1]) => issueRetainedIndex(fakeIndex, issued)
        } as never,
        {}
      );

      expect(() =>
        acknowledgeWorkerDeliveryWithSettlement(runtime, {
          preparation_id: prepId,
          issued_entry_ids: [entryKey],
          previews: { [entryKey]: "0123456789" },
          passage_enrichment: { [entryKey]: { open_at: 20 } }
        })
      ).toThrow(/not a subset of prepared enrichment/u);

      // Projection-only acknowledgment omitting passage_enrichment MUST be rejected at both schema and worker boundaries!
      const { parseWorkerOperationPayload } = await import(
        "../../runtime/recall-read-worker/operation-schemas.js"
      );
      expect(() =>
        parseWorkerOperationPayload("conditionalField.acknowledge", {
          preparation_id: prepId,
          issued_entry_ids: [entryKey],
          previews: { [entryKey]: "0123456789" },
          passage_projection: {
            include_directory: true,
            include_continuity: false,
            include_attribution: false
          }
        })
      ).toThrow(/explicit passage_enrichment/u);
      expect(() =>
        acknowledgeWorkerDeliveryWithSettlement(runtime, {
          preparation_id: prepId,
          issued_entry_ids: [entryKey],
          previews: { [entryKey]: "0123456789" },
          passage_projection: {
            include_directory: true,
            include_continuity: false,
            include_attribution: false
          }
        })
      ).toThrow(/requires explicit passage_enrichment/u);

      // Already-issued page carrying refitted enrichment MUST settle explicit `null` when handler drops enrichment!
      const replayedIndex = structuredClone(fakeIndex);
      attachIndexSurfaces(replayedIndex, new Map([[entryKey, "0123456789"]]), {}, { [entryKey]: { open_at: 20 } });
      bindIssuedDeliveryId(replayedIndex, "delivery_already_issued_drop_test");
      const dropPrepId = prepareWorkerDelivery(
        runtime,
        {
          index: replayedIndex,
          execution_receipt: { workspace_id: WS } as never,
          execution_id: "exec-already-issued-drop",
          issue: (issued: Parameters<typeof issueRetainedIndex>[1]) => issueRetainedIndex(replayedIndex, issued)
        } as never,
        {}
      );
      const droppedSettlement = acknowledgeWorkerDeliveryWithSettlement(runtime, {
        preparation_id: dropPrepId,
        issued_entry_ids: [entryKey],
        previews: { [entryKey]: "0123456789" },
        passage_enrichment: null,
        passage_projection: {
          include_directory: false,
          include_continuity: false,
          include_attribution: false
        }
      });
      expect(droppedSettlement.passage_settlement?.passage_enrichment).toBeNull();
    } finally {
      database.close();
    }
  });

  it("real SQLite replay rejects ASCII 4096-byte chunk boundary skips and accepts genuine multibyte UTF-8 shifts", async () => {
    const { replayPreparedPassageEnrichment } = await import(
      "../../../../../packages/core/dist/recall/runtime/passage-match-replay-attempts.js"
    );
    const { readMatchWindow, readableSourceWindow, sliceOccurrenceFragment } = await import(
      "../../../../../packages/core/dist/recall/runtime/passage-match-intervals.js"
    );
    const { createPassageBudgetTracker } = await import("../../../../../packages/core/dist/recall/runtime/passage-match-budget.js");
    const { encodeIndexResults, encodeRecallPageResponse } = await import("@do-soul/alaya-core");
    const {
      bindHostOccurrenceInventory,
      describeHostStructure,
      indexEntryCacheKey,
      InformationIndexSchema,
      projectPassageRecallResponse,
      renderPassageRecallText
    } = await import("@do-soul/alaya-protocol");

    const { database } = await createRecallRealStorage(() => undefined);
    try {
      const records = new SqliteFieldSourceRecordRepo(database, fieldContractSha256);
      const rootReader = new SqliteSourceRootRecallReader(
        records,
        new SqliteEvidenceCapsuleRepo(database),
        new SqliteRelationRecallReader(database)
      );

      const admitChunked = (sourceId: string, body: string, occStart: number, occEnd: number) => {
        const digest = hashContentDigest(body, fieldContractSha256);
        const base = {
          workspace_id: WS,
          source_id: sourceId,
          source_version: "1",
          content_digest: digest,
          evidence_object_id: null,
          recorded_at: CLOCK,
          event_time: CLOCK,
          valid_from: null,
          valid_to: null,
          operator_id: "op-chunk-test",
          speaker: "user" as const,
          scope_class: "project" as const,
          attribution_context: null,
          source_representation: { kind: "original_body" as const },
          source_body: body
        };
        const recordId = hashSourceRecordId(base, fieldContractSha256);
        const inventory = bindHostOccurrenceInventory(
          {
            contract: "host-occurrence-v1",
            issuer: { namespace: "test", workspace_id: WS, producer: "test", basis: "pinned_dataset" },
            occurrences: [
              {
                occurrence_id: "occ-0",
                utf8_span: [0, 171],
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
                occurrence_id: "occ-1",
                utf8_span: [occStart, occEnd],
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
          body
        );
        const hostStructure = describeHostStructure(
          { workspace_id: WS, source_id: sourceId, source_version: "1", content_digest: digest },
          inventory,
          fieldContractSha256
        );
        records.insert({ record_id: recordId, ...base, host_structure: hostStructure });
        records.putHostInventory(WS, recordId, canonicalJson(inventory));
        return { recordId, digest };
      };

      // Bind both the inventory and the bounded window to SQLite.
      type ReplayReader = Parameters<typeof replayPreparedPassageEnrichment>;
      const readBoundOccurrences: NonNullable<ReplayReader[4]> = (target, allowance) => {
        const inv = records.readHostInventory({
          workspaceId: target.workspace_id,
          recordId: target.root_id,
          sourceVersion: target.source_version,
          contentDigest: target.content_digest,
          authorizedScopes: ["project"],
          nativeByteLimit: allowance.nativeByteLimit,
          workLimit: allowance.workLimit,
          memoryLimit: allowance.nativeByteLimit
        });
        if (inv.status !== "captured" || inv.inventory === undefined) return { value: null, nativeWork: inv.work };
        const value = inv.inventory.occurrences.map((o) => ({
          occurrence_id: o.occurrence_id,
          start_byte: o.utf8_span[0],
          end_byte: o.utf8_span[1],
          role: o.role
        }));
        return { value, nativeWork: inv.work };
      };
      const readSourceWindow: NonNullable<ReplayReader[5]> = (target, startByte, byteLimit, allowance) => {
        const page = rootReader.hydrate(
          target.workspace_id,
          {
            kind: "source_evidence",
            workspace_id: target.workspace_id,
            root_kind: target.root_kind,
            root_id: target.root_id,
            source_version: target.source_version,
            content_digest: target.content_digest,
            evidence_object_id: target.evidence_object_id
          },
          byteLimit,
          startByte,
          allowance.nativeByteLimit,
          allowance.workLimit
        );
        const value = (!page.unavailable ? readableSourceWindow(page.row, startByte, byteLimit) : undefined) ??
          (page.resourceLimited ? null : undefined);
        return { value, nativeWork: page.nativeWork ?? page.rowsRead };
      };

      const makeCheckIndex = (recordId: string, digest: string, matchStart: number, matchEnd: number) => InformationIndexSchema.parse({
        schema_version: 1,
        result_version: "ordinary-native-field.v16",
        query_id: `q-${recordId}`,
        snapshot_id: digest,
        interpretation_id: "interp-chunk",
        as_of: CLOCK,
        order_status: "complete",
        completeness: { schema_version: 1, logical_index: "complete", transport: "complete", payload: "complete",
          observed_coverage: "complete", representation: "complete" },
        continuation: null,
        representation: { schema_version: 1, policy: "construct_index_then_page_then_payload", identity_tie_break: "serialization",
          page_budget: 3000, disclosure_codec: "literal" },
        entries: [
          {
            schema_version: 1,
            hypothesis_id: "h-chunk",
            output_binding: "b-chunk",
            role: "requested", association_milligrades: 1000, claim: "unknown", explanation_ids: [],
            target: {
              kind: "source_evidence",
              workspace_id: WS,
              root_kind: "source_record",
              root_id: recordId,
              source_version: "1",
              content_digest: digest,
              evidence_object_id: null,
              span: {
                content_start: 0,
                content_end: 171,
                content_complete: false,
                original_complete: false,
                retained_extent: "body"
              }
            },
            navigation: { contract: "native-query-navigation.v1", query_digest: digest, view: "original", operator: "source_lexical",
              ordinal: 0, reference: recordId, location: { start_byte: matchStart, end_byte: matchEnd } }
          }
        ]
      });
      const budgetFor = (index: Parameters<typeof encodeIndexResults>[0], key: string) => {
        const results = encodeIndexResults(index, new Map([[key, "a".repeat(171)]]), 3000, {});
        const baseWire = encodeRecallPageResponse({ index, results, delivery_id: "delivery_chunk",
          active_constraints: [], active_constraints_count: null, active_constraints_completeness: "incomplete", degradation_reason: null });
        const passage = projectPassageRecallResponse(baseWire);
        return { results, baseWire, tracker: createPassageBudgetTracker({
          maxTotalTokens: 3000, maxEncodedBytes: 500_000, baseUsedRowBytes: results[0]!.budget_state.token_estimate,
          baseWireBytes: Buffer.byteLength(JSON.stringify(baseWire)), basePassageJsonBytes: Buffer.byteLength(JSON.stringify(passage)),
          basePassageTextBytes: Buffer.byteLength(renderPassageRecallText(passage)), work: { remainingWork: 10_000_000 },
          availableSourceMemory: 1_000_000, availableRetentionBytes: 1_000_000
        }) };
      };

      // 1) ASCII 5000-byte source: chunk 0 = [0, 4096), chunk 1 = [4096, 5000).
      // Probing [4095, 4160) via real SQLite returns 1-byte short read [4095, 4096) -> adapter returns null.
      // Replay MUST STILL REJECT open_at=4096 because byte 4095 is ASCII, not a UTF-8 continuation byte!
      const asciiBody = "a".repeat(4095) + "X" + "b".repeat(904);
      const asciiRec = admitChunked("sqlite-chunk-ascii", asciiBody, 4095, 4800);
      const asciiIdx = makeCheckIndex(asciiRec.recordId, asciiRec.digest, 4095, 4130);
      const asciiKey = indexEntryCacheKey(asciiIdx.entries[0]!);
      const asciiBudget = budgetFor(asciiIdx, asciiKey);
      // Confirm real SQLite hydrate produces the exact short read at 4095 -> 4096.
      const shortProbe = rootReader.hydrate(
        WS,
        {
          kind: "source_evidence",
          workspace_id: WS,
          root_kind: "source_record",
          root_id: asciiRec.recordId,
          source_version: "1",
          content_digest: asciiRec.digest,
          evidence_object_id: null
        },
        65,
        4095,
        65_536,
        10_000_000
      );
      expect(shortProbe.row?.content_start).toBe(4095);
      expect(shortProbe.row?.content_end).toBe(4096);

      const asciiErr = replayPreparedPassageEnrichment(
        asciiIdx,
        asciiBudget.results,
        [
          {
            entry_key: asciiKey,
            root_id: asciiRec.recordId,
            match: { start_byte: 4095, end_byte: 4130 },
            base_span: { content_start: 0, content_end: 171 },
            verified_occurrence: {
              occurrence_id: "occ-1",
              start_byte: 4095,
              end_byte: 4800,
              recorded_role: "assistant"
            },
            read_window: { content_start: 4096, content_end: 4160, bytes_read: 64 },
            open_at: 4096,
            tried_caps: [768],
            rejected_reasons: []
          }
        ],
        asciiBudget,
        readBoundOccurrences,
        readSourceWindow
      );
      expect(asciiErr).toMatch(/skipped valid UTF-8 boundary/u);

      // The anchored read ends on the four-byte scalar. Its last three bytes cannot supply open_at.
      const utf8Body = "a".repeat(4092) + "😀XYZ" + "b".repeat(901);
      const utf8Rec = admitChunked("sqlite-chunk-utf8", utf8Body, 4000, 4099);
      const utf8Idx = makeCheckIndex(utf8Rec.recordId, utf8Rec.digest, 4093, 4099);
      const utf8Key = indexEntryCacheKey(utf8Idx.entries[0]!);
      const utf8Budget = budgetFor(utf8Idx, utf8Key);
      const match = { start_byte: 4093, end_byte: 4099 };
      const target = { workspace_id: WS, root_kind: "source_record" as const, root_id: utf8Rec.recordId,
        source_version: "1", content_digest: utf8Rec.digest, evidence_object_id: null };
      const read = (offset: number, byteLimit: number) => readSourceWindow(target, offset, byteLimit,
        { nativeByteLimit: 65_536, workLimit: 10_000_000 }).value;
      expect(read(4029, 70)?.content_end).toBe(4096);
      const result = readMatchWindow({ occUnreadStart: 4000, occUnreadEnd: 4099, overlapStart: 4093, overlapEnd: 4099,
        wantInlineFragment: true, delivered: [{ start: 0, end: 171 }] },
      read);
      expect(result).toMatchObject({ openAt: 4096, sourceWindow: { content_start: 4096, content_end: 4099, content: "XYZ" } });
      const fragment = sliceOccurrenceFragment({
        contentStart: 4096, contentBuf: Buffer.from(result!.sourceWindow.content, "utf8"), occStart: 4096, occEnd: 4099,
        openAt: result!.openAt!, match, cap: 768, role: "assistant"
      });
      expect(fragment).toEqual({ start_byte: 4096, end_byte: 4099, text: "XYZ", recorded_role: "assistant" });
      const utf8Prepared = replayPreparedPassageEnrichment(
        utf8Idx,
        utf8Budget.results,
        [
          {
            entry_key: utf8Key,
            root_id: utf8Rec.recordId,
            match,
            base_span: { content_start: 0, content_end: 171 },
            verified_occurrence: {
              occurrence_id: "occ-1",
              start_byte: 4000,
              end_byte: 4099,
              recorded_role: "assistant"
            },
            read_window: { content_start: 4096, content_end: 4099, bytes_read: 3 },
            open_at: 4096,
            tried_caps: [768],
            rejected_reasons: [],
            accepted_fragment: { start_byte: 4096, end_byte: 4099, bytes: 3, text_sha256: fieldContractSha256("XYZ") }
          }
        ],
        utf8Budget,
        readBoundOccurrences,
        readSourceWindow
      );
      expect(utf8Prepared).toEqual({ [utf8Key]: { open_at: 4096, extra_fragments: [fragment!] } });
    } finally {
      database.close();
    }
  });

  it("rejects oversized continuity receipts inside SQLite before materialization", async () => {
    const { StorageError } = await import("@do-soul/alaya-storage");

    const { database } = await createRecallRealStorage(() => undefined);
    try {
      const records = new SqliteFieldSourceRecordRepo(database, fieldContractSha256);
      const relations = new SqliteRelationRecallReader(database);
      const mkRec = (sourceId: string, body: string) => {
        const digest = hashContentDigest(body, fieldContractSha256);
        const base = {
          workspace_id: WS,
          source_id: sourceId,
          source_version: "1",
          content_digest: digest,
          evidence_object_id: null,
          recorded_at: CLOCK,
          event_time: CLOCK,
          valid_from: null,
          valid_to: null,
          operator_id: "op-b1-cost",
          speaker: "user" as const,
          scope_class: "project" as const,
          attribution_context: null,
          source_representation: { kind: "original_body" as const },
          source_body: body
        };
        const recordId = hashSourceRecordId(base, fieldContractSha256);
        records.insert({ record_id: recordId, ...base });
        return recordId;
      };

      const bigSrc = mkRec("big-src", "Source with huge receipt");
      const bigTgt = mkRec("big-tgt", "Target with huge receipt");
      const hugeReceipt = JSON.stringify({
        operator_id: "session_structural_relation_v1",
        parameters: { container_key: "big-sess", prev_round: 0, next_round: 1, pad: "x".repeat(2_200_000) },
        decision: { relation_kind: "next_round_in_session", source_object_id: bigSrc, target_object_id: bigTgt },
        source_observations: [{ source_kind: "event_log_entry", source_id: bigSrc, source_sha256: "0".repeat(64) }]
      });
      database.connection.prepare(
        `INSERT INTO relation_assertions (assertion_id, workspace_id, admission_event_id, identity_key, anchors_json, relation_kind, validity_json, formation_receipt_json, admitted_at)
         VALUES ('a-big', ?, 'evt-big', 'key-big', ?, 'next_round_in_session', ?, ?, ?)`
      ).run(
        WS,
        JSON.stringify({ source_anchor: { kind: "object", object_id: bigSrc }, target_anchor: { kind: "object", object_id: bigTgt } }),
        JSON.stringify({ kind: "open", valid_from: CLOCK }),
        hugeReceipt,
        CLOCK
      );
      database.connection.prepare(
        `INSERT INTO relation_assertion_evidence (assertion_id, evidence_id, source_event_type, source_event_id, source_occurred_at)
         VALUES ('a-big', 'ev-big', 'soul.field.source_record.admitted', 'evt-src-big', ?)`
      ).run(CLOCK);

      const parseSpy = vi.spyOn(JSON, "parse");
      expect(() =>
        relations.readBatchBySubjects(WS, [bigSrc], ["next_round_in_session"], 8, CLOCK, {
          maxBytes: 2 * 1024 * 1024
        })
      ).toThrow(StorageError);
      expect(parseSpy).not.toHaveBeenCalled();

      let preflightBytes = 0;
      const continuityHuge = resolveVisibleMemberContinuity(database, {
        workspaceId: WS,
        asOf: CLOCK,
        authorizedScopes: ["project"],
        visibleEntries: [{ label: "R01", rootId: bigSrc }],
        onRead: (read) => { preflightBytes += read.bytesRead; }
      });
      expect(continuityHuge).toEqual({});
      expect(preflightBytes).toBeGreaterThan(2_000_000);
      expect(parseSpy).not.toHaveBeenCalled();
      parseSpy.mockRestore();
    } finally {
      database.close();
    }

  });

  it("adds verified continuity reads to all three worker counters", async () => {
    const { runConditionalFieldWorkerRecall } = await import("../../runtime/recall-read-worker/observer-operations.js");
    const { createRecallReadWorkerRuntime } = await import("../../runtime/recall-read-worker/runtime.js");
    const { SourceSemanticObserver, SourceSemanticObservationRequestSchema } = await import(
      "../../runtime/recall-read-worker/source-semantic-observation.js"
    );
    const { workerActualCostOf } = await import("../../runtime/recall/worker-actual-cost.js");
    const turns = [
      { id: "host-session:worker-cost:r0", text: "Melanie started pottery class in April.", eventTime: CLOCK, vector: [1, 0, 0] },
      { id: "host-session:worker-cost:r1", text: "Melanie made a blue ceramic bowl in pottery class.", eventTime: CLOCK, vector: [1, 0, 0] }
    ];
    await withIndexedSources(turns, async (fixture) => {
      const { database: workerDb } = fixture;
      const roots = turns.map(turn => fixture.targets.find(row => row.source_id === turn.id)!.target.root_id);
      const insertMessage = workerDb.connection.prepare(
        `INSERT INTO host_session_messages (workspace_id, container_key, message_id, position, container_scope, container_id, role, completeness, fidelity, host_reported_at, content_digest, run_id, producer, admitted_at, round_index, round_root_id)
         VALUES (?, 'worker-cost', ?, ?, 'session', 'worker-cost', 'user', 'complete', 'original_bytes', ?, ?, 'run-cf', 'test', ?, ?, ?)`
      );
      for (const [offset, turn] of turns.entries()) {
        insertMessage.run(WS, turn.id, offset, CLOCK, sha256Hex(turn.text), CLOCK, offset, roots[offset]);
      }
      await materializeWorkspaceSessionStructuralRelations({
        database: workerDb, assertionService: createAssertionService(workerDb), workspaceId: WS, useSourceRecordedTime: true
      });
      const runtime = createRecallReadWorkerRuntime(workerDb);
      const queryText = "pottery class";
      const basePayload = {
        workspace_id: WS,
        query_text: queryText,
        prepared_query: await fixture.prepareQuery({
          navigation: queryText, signal: new AbortController().signal, remainingMs: () => 60_000
        }),
        snapshot_id: "snap-worker-cost",
        interpretation_clock: CLOCK,
        as_of: CLOCK,
        expires_at: "2099-01-01T00:00:00.000Z",
        budget: {
          schema_version: 1 as const,
          work_units: 20_000,
          memory_bytes: 16 * 1024 * 1024,
          page_budget: 10,
          finalization_reserve: 2_000,
          min_envelope: 256
        },
        authorized_scopes: { mode: "named" as const, scopes: ["project" as const] },
        enumeration_policy: "native_query" as const,
        result_kind_view: "source_only" as const,
        protocol_version: 1 as const,
        supports_source_evidence: true as const,
        delivery_budget: { max_total_tokens: 4000, max_encoded_bytes: 200_000 }
      };
      const fullRes = runConditionalFieldWorkerRecall(runtime, basePayload);
      const passagePayload = { ...basePayload, response_view: "passage" as const };
      const passageRes = runConditionalFieldWorkerRecall(runtime, passagePayload);
      const payloadWork = (result: typeof passageRes) => result.execution_receipt?.actual?.phases.payload.budget_work;
      expect(payloadWork(passageRes)).toBeGreaterThan(0);
      for (const capture_page_attempts of [undefined, false]) {
        const observer = new SourceSemanticObserver(1, SourceSemanticObservationRequestSchema.parse({ capture_page_attempts }));
        const observed = runConditionalFieldWorkerRecall(runtime, passagePayload, { observer });
        expect(payloadWork(observed)).toBe(payloadWork(passageRes));
        expect(observer.finish("success").events.some(event => event.kind === "field_page_attempt")).toBe(false);
      }
      const observer = new SourceSemanticObserver(2, SourceSemanticObservationRequestSchema.parse({ capture_page_attempts: true }));
      const observed = runConditionalFieldWorkerRecall(runtime, passagePayload, { observer });
      expect(payloadWork(observed)).toBeGreaterThan(payloadWork(passageRes)!);
      expect(observer.finish("success").events).toEqual(expect.arrayContaining([
        expect.objectContaining({ kind: "field_page_attempt", data: expect.objectContaining({ passage_enrichment: expect.any(Object) }) })
      ]));
      expect(passageRes.index.entries.map(entry => entry.target.kind === "source_evidence" ? entry.target.root_id : null))
        .toEqual(expect.arrayContaining(roots));
      expect(passageRes.index.entries).toEqual(fullRes.index.entries);
      const labels = roots.map(root => {
        const offset = passageRes.index.entries.findIndex(entry => entry.target.kind === "source_evidence" && entry.target.root_id === root);
        return `R${String(offset + 1).padStart(2, "0")}`;
      });
      expect(passageRes.continuity_by_label?.[labels[0]!]).toMatchObject({ has_next_turn: true, next_label: labels[1] });
      const fullWorker = workerActualCostOf(fullRes.execution_receipt);
      const passageWorker = workerActualCostOf(passageRes.execution_receipt);
      expect(passageWorker.native_visits).toBeGreaterThan(fullWorker.native_visits);
      expect(passageWorker.bytes_read).toBeGreaterThan(fullWorker.bytes_read);
      expect(passageWorker.row_visits).toBeGreaterThan(fullWorker.row_visits);
    });
  });

  it("keeps verified open_at when the final MCP fit keeps the directory and drops the fragment", async () => {
    const { InformationIndexSchema, indexEntryCacheKey, projectPassageRecallResponse, renderPassageRecallText } = await import(
      "@do-soul/alaya-protocol"
    );
    const { encodeIndexResults, encodeRecallPageResponse } = await import("@do-soul/alaya-core");
    const mockDigest = `sha256:${"b".repeat(64)}`;
    const mockIndex = InformationIndexSchema.parse({
      schema_version: 1,
      result_version: "ordinary-native-field.v16",
      query_id: "q-drop-frag-keep-open-at",
      snapshot_id: mockDigest,
      interpretation_id: "interp-drop-frag",
      as_of: CLOCK,
      order_status: "complete",
      completeness: {
        schema_version: 1, logical_index: "complete", transport: "complete", payload: "complete",
        observed_coverage: "complete", representation: "complete"
      },
      continuation: null,
      representation: {
        schema_version: 1, policy: "construct_index_then_page_then_payload", identity_tie_break: "serialization",
        page_budget: 1, disclosure_codec: "literal"
      },
      entries: [
        {
          schema_version: 1,
          hypothesis_id: "h-1",
          output_binding: "b-1",
          role: "requested",
          association_milligrades: 1000,
          claim: "unknown",
          explanation_ids: [],
          target: {
            kind: "source_evidence",
            workspace_id: WS,
            root_kind: "source_record",
            root_id: "root-drop-frag",
            source_version: "1",
            content_digest: mockDigest,
            evidence_object_id: null,
            span: {
              content_start: 0,
              content_end: 40,
              content_complete: false,
              original_complete: false,
              retained_extent: "body"
            }
          },
          navigation: {
            contract: "native-query-navigation.v1", query_digest: mockDigest, view: "original", operator: "source_lexical",
            ordinal: 0, reference: "root-drop-frag", location: { start_byte: 200, end_byte: 240 }
          }
        }
      ]
    });
    const entryKey = indexEntryCacheKey(mockIndex.entries[0]!);
    const preparedEnrichment = {
      [entryKey]: {
        open_at: 200,
        extra_fragments: [
          { start_byte: 200, end_byte: 700, text: "M".repeat(500), recorded_role: "assistant" }
        ]
      }
    };
    const memberIndex = [
      {
        label: "R02",
        root_id: "root-dir-1",
        date: "2026-01-01",
        line: "Directory note about ceramic pottery workshop",
        producer: "source-statements-v1" as const,
        in_pool: true
      }
    ];
    const baseResults = encodeIndexResults(mockIndex, new Map([[entryKey, "A".repeat(40)]]), 4000, {});
    const deliveryUuid = "fae39cdd-589e-4d90-ba72-b245b9cd16ab";
    const testWire = encodeRecallPageResponse({
      delivery_id: `delivery_${deliveryUuid}`,
      index: mockIndex,
      results: baseResults,
      active_constraints: [],
      active_constraints_count: 0,
      active_constraints_completeness: "complete",
      degradation_reason: null,
      member_index: memberIndex
    });
    const withOpenAtOnly = projectPassageRecallResponse(testWire, {
      enrichmentByEntryKey: { [entryKey]: { open_at: 200 } }
    });
    const withFragment = projectPassageRecallResponse(testWire, {
      enrichmentByEntryKey: preparedEnrichment
    });
    expect(withOpenAtOnly.items[0]).toMatchObject({ open_at: 200 });
    expect(withFragment.items[0]).toMatchObject({ fragments: expect.arrayContaining([expect.objectContaining({ start_byte: 200 })]) });
    const openAtMaxBytes = Math.max(
      Buffer.byteLength(JSON.stringify(withOpenAtOnly), "utf8"),
      Buffer.byteLength(renderPassageRecallText(withOpenAtOnly), "utf8")
    );
    const fragMaxBytes = Math.max(
      Buffer.byteLength(JSON.stringify(withFragment), "utf8"),
      Buffer.byteLength(renderPassageRecallText(withFragment), "utf8")
    );
    expect(fragMaxBytes).toBeGreaterThan(openAtMaxBytes + 200);
    const betweenCap = openAtMaxBytes + 64;

    let ackedEnrichment: unknown;
    const handlerDeps = {
      ...createDeps(),
      recallService: {
        recall: async () => ({
          candidates: baseResults,
          index: mockIndex,
          active_constraints: [],
          active_constraints_count: 0,
          active_constraints_completeness: "complete",
          degradation_reason: null,
          diagnostics: [],
          member_index: memberIndex,
          passage_enrichment: preparedEnrichment,
          execution_receipt: {
            compile_input: { view: { delivery_budget: { max_total_tokens: 4000, max_encoded_bytes: betweenCap } } }
          },
          acknowledge_delivery: async (_idx: unknown, _prev: unknown, settledEnrichment?: unknown) => {
            ackedEnrichment = settledEnrichment;
          }
        })
      } as never
    };
    const { createRecallHandler } = await import("../../mcp-memory/recall/recall-usage-handlers.js");
    const { SoulMemorySearchRequestSchema } = await import("@do-soul/alaya-protocol");
    const recall = createRecallHandler({ deps: handlerDeps, now: () => CLOCK, warn: vi.fn(), generateId: () => deliveryUuid });
    const parsedOut = SoulRecallPassageResponseSchema.parse(await recall(
      SoulMemorySearchRequestSchema.parse({
        ...capableRecallConsumerDeclaration(),
        query: "pottery",
        scope_class: "project",
        dimension: null,
        domain_tags: null,
        response_view: "passage",
        result_kind_view: "source_only"
      }),
      { workspaceId: WS, agentTarget: "agent-test", sessionId: "sess-drop-frag", runId: "run-drop-frag" }
    ));
    const item0 = parsedOut.items[0]!;
    if (item0.kind !== "source_passage") throw new Error("expected source_passage");
    expect(parsedOut.directory).toHaveLength(1);
    expect(item0.fragments).toHaveLength(1);
    expect(item0.open_at).toBe(200);
    expect(ackedEnrichment).toEqual({ [entryKey]: { open_at: 200 } });
  });
});
