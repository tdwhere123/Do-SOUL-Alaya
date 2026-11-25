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
  SourceSemanticResourceLedger,
  canonicalJson,
  renderPassageToolOutputText,
  sourceStatementArtifact,
  structuralStamp,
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
  fieldContractSha256,
  type ObserverReaders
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
  openReadOnlyDatabase,
  type StorageDatabase
} from "@do-soul/alaya-storage";
import { createMcpMemoryToolHandler } from "../../mcp-memory/tool/tool-handler.js";
import { runAlayaMcpStdioServer } from "../../mcp/server/mcp-server.js";
import { resolveVisibleMemberContinuity } from "../../runtime/recall-read-worker/member-index-continuity.js";
import { sourceRootReaders } from "../../runtime/recall-read-worker/source-root-readers.js";
import { withWorkerActualCost } from "../../runtime/recall/worker-actual-cost.js";
import { createDaemonFieldRepos } from "../../runtime/field/field-repos.js";
import { createSqliteFieldFormationStores } from "../../runtime/field/sqlite-field-formation-stores.js";
import { materializeWorkspaceSessionStructuralRelations } from "../../runtime/garden-wiring/session-structural-relations.js";
import { createDependencies } from "../../../../../packages/core/src/__tests__/recall/recall-service-test-fixtures.js";
import { fitProjectedRecallPage, type RecallPageAttempt } from "../../../../../packages/core/src/recall/runtime/recall-page-fit.js";
import { createRecallRealStorage } from "../../../../../packages/core/src/__tests__/shared/real-sqlite.test-support.js";
import { putSourceStatementArtifact } from "../../../../../packages/storage/src/repos/source-index/statement-artifact.js";
import { createDeps } from "../mcp-memory/tool/mcp-memory-tool-handler-fixture.js";
import {
  CLOCK,
  SIMULATED_CONFIGURATION,
  WS,
  withIndexedSources
} from "../runtime/recall/source-semantic-index-acquisition.test-support.js";

function passageReaders(database: StorageDatabase): ObserverReaders {
  return sourceRootReaders(database);
}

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

        // Verify byte-for-byte JSON & text stamp parity between real stdio delivery (with S1 continuity, directory,
        // and quoted Melanie attribution) and worker settlement reconciliation + replay verification!
        const {
          reconcileSettledPassageEnrichmentCapture,
          verifyPassageEnrichmentReplay
        } = await import("../../../../../packages/core/src/recall/runtime/passage-match-replay.js");
        const allPage1Events = observedPage1.observations.flatMap((frame) => frame.events);
        const page1Meta = allPage1Events.find((e) => e.kind === "field_page_metadata")?.data as { preparation_id?: string } | undefined;
        expect(page1Meta).not.toHaveProperty("passage_fit_request");
        const page1Attempt = allPage1Events.filter((e) => e.kind === "field_page_attempt").at(-1)?.data as RecallPageAttempt;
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
        expect(page1Reconciled.representation.final_passage_stamp).toBe(structuralStamp("pm-v1", JSON.stringify(page1)));
        expect(page1Reconciled.representation.final_passage_text_stamp).toBe(structuralStamp("pm-v1", page1Text));
        const meter = new SourceSemanticResourceLedger(page1Attempt.allowance);
        const fit = fitProjectedRecallPage({
          index: page1Attempt.index, previews: new Map(page1Attempt.previews), metadata: page1Attempt.metadata,
          request: page1Attempt.request, request_digest: page1Attempt.request_digest, meter,
          first_recorded_message_only: page1Attempt.first_recorded_message_only
        });
        const verified = verifyPassageEnrichmentReplay(page1Reconciled, {
          ...page1Attempt.request, workspace_id: WS, authorized_scopes: ["project"], readers: passageReaders(database)
        }, page1Attempt.request_digest, { ...fit, first_recorded_message_only: page1Attempt.first_recorded_message_only,
          metadata: page1Attempt.passage_enrichment!.settled_base.metadata,
          bytes: page1Attempt.passage_enrichment!.settled_base.bytes, ...page1Attempt.passage_enrichment!.allowance });
        expect(verified).toEqual({ valid: true, passage: page1 });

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
        const continuityReader = openReadOnlyDatabase(database.filename);
        try {
          let erased = false;
          const inFlight = resolveVisibleMemberContinuity(continuityReader, {
            workspaceId: WS, asOf: CLOCK, authorizedScopes: ["project"],
            visibleEntries: [r0, r1, r2].map((entry, offset) => ({ label: `R${offset + 1}`, rootId: entry.target.root_id })),
            onRead: () => {
              if (erased) return;
              new SqliteFieldEraseBarrierRepo(database, fieldContractSha256).apply({
                barrier_id: "erase-r1", workspace_id: WS, generation_id: null,
                subject_kind: "source_record", subject_id: r1.target.root_id, erased_at: CLOCK
              });
              erased = true;
            }
          });
          expect(inFlight).toEqual({
            R1: { session_alias: "S1", has_prev_turn: "unknown", next_label: "R2", has_next_turn: true },
            R2: { session_alias: "S1", prev_label: "R1", next_label: "R3", has_prev_turn: true, has_next_turn: true },
            R3: { session_alias: "S1", prev_label: "R2", has_prev_turn: true, has_next_turn: "unknown" }
          });
        } finally {
          continuityReader.close({ optimize: false });
        }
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
        // Leave room for the inline match without fitting the entire source in the base fragment.
        const generousHandler = createHandler(fixture.database, snapshotClient as never, 3_000);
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
      expect(funded).toEqual({
        P: { session_alias: "S1", has_prev_turn: "unknown", next_label: "N", has_next_turn: true },
        N: { session_alias: "S1", prev_label: "P", has_prev_turn: true, has_next_turn: "unknown" }
      });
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
    const { verifyPassageEnrichmentReplay } = await import("../../../../../packages/core/dist/recall/runtime/passage-match-replay.js");
    const { enrichSettledPassagePage } = await import("../../../../../packages/core/dist/recall/runtime/passage-match-enrichment.js");
    const { bindHostOccurrenceInventory, describeHostStructure, indexEntryCacheKey, InformationIndexSchema } =
      await import("@do-soul/alaya-protocol");

    const { database } = await createRecallRealStorage(() => undefined);
    try {
      const records = new SqliteFieldSourceRecordRepo(database, fieldContractSha256);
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
      const readers = passageReaders(database);
      const request = { workspace_id: WS, authorized_scopes: ["project"], readers,
        budget: { schema_version: 1 as const, work_units: 10_000_000, memory_bytes: 1_000_000, page_budget: 3000,
          finalization_reserve: 100, min_envelope: 10 },
        delivery_budget: { max_total_tokens: 3000, max_encoded_bytes: 500_000 }
      };
      const requestDigest = fieldContractSha256("chunk-replay");
      const run = (index: ReturnType<typeof makeCheckIndex>) => {
        const key = indexEntryCacheKey(index.entries[0]!);
        const meter = new SourceSemanticResourceLedger(request.budget);
        const fitted = fitProjectedRecallPage({ index, previews: new Map([[key, "a".repeat(171)]]),
          metadata: {}, request, request_digest: requestDigest, meter });
        expect(fitted.fits).toBe(true);
        const capture = enrichSettledPassagePage({ fitted, request, requestDigest, retentionBytes: 0,
          remainingWork: meter.work, remainingMemoryBytes: meter.bytes, observeCapture: true }).capture!;
        const replay = (candidate: typeof capture) => verifyPassageEnrichmentReplay(candidate, request, requestDigest, {
          ...fitted, remaining_work: meter.work, remaining_memory_bytes: meter.bytes,
          retention_bytes: 0, releasable_source_bytes: 0
        });
        expect(replay(capture).valid).toBe(true);
        return { capture, key, replay };
      };

      // SQLite ends the first read after the last ASCII character in the first retained chunk.
      const asciiBody = "a".repeat(4095) + "X" + "b".repeat(904);
      const asciiRec = admitChunked("sqlite-chunk-ascii", asciiBody, 4095, 4800);
      const inventoryInput = {
        workspaceId: WS, rootId: asciiRec.recordId, sourceVersion: "1", contentDigest: asciiRec.digest,
        authorizedScopes: ["project"] as const, workLimit: 100_000, nativeByteLimit: 65_536, memoryLimit: 65_536
      };
      for (const [status, rows, override] of [
        ["captured", 2, {}],
        ["unavailable", 1, { sourceVersion: "missing" }],
        ["unavailable", 0, { rootId: "missing" }],
        ["resource_limited", 0, { workLimit: 0 }]
      ] as const) {
        const counted = withWorkerActualCost(readers, instrumented => {
          const page = instrumented.sourceHostInventory!({ ...inventoryInput, ...override });
          expect(page).toMatchObject({ status, rowsRead: rows });
          return { execution_receipt: {
            schema_version: 1 as const, workspace_id: WS, requested_budget: request.budget,
            compile_input: { source: "ordinary" as const, text: "chunk", snapshot_id: requestDigest,
              budget: request.budget, interpretation_clock: CLOCK },
            query_id: "chunk", interpretation_id: "chunk", snapshot_id: requestDigest, interpretation_clock: CLOCK
          } };
        });
        expect(counted.execution_receipt.worker.row_visits).toBe(rows);
      }
      const shortProbe = readers.sourceRoot!({
        purpose: "payload", workspaceId: WS, rootKind: "source_record", rootId: asciiRec.recordId,
        revision: "1", digest: asciiRec.digest, byteLimit: 65, offset: 4095, nativeByteLimit: 65_536, workLimit: 10_000
      });
      expect(shortProbe.row).toMatchObject({ content_start: 4095, content_end: 4096, content: "X" });
      const ascii = run(makeCheckIndex(asciiRec.recordId, asciiRec.digest, 4095, 4130));
      const asciiAttempt = ascii.capture.attempts[0]!;
      expect(asciiAttempt).toMatchObject({ open_at: 4095, read_window: { content_start: 4095, content_end: 4096 } });
      const { accepted_fragment: _accepted, ...skipped } = asciiAttempt;
      expect(ascii.replay({ ...ascii.capture, attempts: [{ ...skipped, open_at: 4096,
        read_window: { content_start: 4096, content_end: 4160, bytes_read: 64 }
      }] })).toEqual({ valid: false, reason: "passage_enrichment attempts differ from producer replay" });

      // The first retained chunk ends at the end of the four-byte scalar. The valid address is in the second chunk.
      const utf8Body = "a".repeat(4092) + "😀XYZ" + "b".repeat(901);
      const utf8Rec = admitChunked("sqlite-chunk-utf8", utf8Body, 4000, 4099);
      const utf8 = run(makeCheckIndex(utf8Rec.recordId, utf8Rec.digest, 4093, 4099));
      expect(utf8.capture.attempts[0]).toMatchObject({ open_at: 4096,
        read_window: { content_start: 4096, content_end: 4099, bytes_read: 3 } });
      expect(utf8.capture.by_entry_key[utf8.key]).toEqual({ open_at: 4096, extra_fragments: [
        { start_byte: 4096, end_byte: 4099, text: "XYZ", recorded_role: "assistant" }
      ] });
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

  it("charges only inline fragments and not address-only open_at in daemon prepareFinalPassageResponse on mixed pages", async () => {
    const { InformationIndexSchema, indexEntryCacheKey, projectPassageRecallResponse } = await import("@do-soul/alaya-protocol");
    const { encodeIndexResults, encodeRecallPageResponse, passageEnrichmentRowCharge } = await import("@do-soul/alaya-core");
    const { createRecallHandler } = await import("../../mcp-memory/recall/recall-usage-handlers.js");
    const { SoulMemorySearchRequestSchema } = await import("@do-soul/alaya-protocol");

    const mockDigest = `sha256:${"c".repeat(64)}`;
    const makeEntry = (idx: number, rootId: string) => ({
      schema_version: 1 as const,
      hypothesis_id: `h-${idx}`,
      output_binding: `b-${idx}`,
      role: "requested" as const,
      association_milligrades: 1000,
      claim: "unknown" as const,
      explanation_ids: [],
      target: {
        kind: "source_evidence" as const,
        workspace_id: WS,
        root_kind: "source_record" as const,
        root_id: rootId,
        source_version: "1",
        content_digest: mockDigest,
        evidence_object_id: null,
        span: {
          content_start: 0,
          content_end: 40,
          content_complete: false,
          original_complete: false,
          retained_extent: "body" as const
        }
      },
      navigation: {
        contract: "native-query-navigation.v1" as const, query_digest: mockDigest, view: "original" as const,
        operator: "source_lexical" as const, ordinal: idx - 1, reference: rootId, location: { start_byte: 200, end_byte: 240 }
      }
    });
    const mockIndex = InformationIndexSchema.parse({
      schema_version: 1,
      result_version: "ordinary-native-field.v16",
      query_id: "q-daemon-mixed",
      snapshot_id: mockDigest,
      interpretation_id: "interp-daemon-mixed",
      as_of: CLOCK,
      order_status: "complete",
      completeness: {
        schema_version: 1, logical_index: "complete", transport: "complete", payload: "complete",
        observed_coverage: "complete", representation: "complete"
      },
      continuation: null,
      representation: {
        schema_version: 1, policy: "construct_index_then_page_then_payload", identity_tie_break: "serialization",
        page_budget: 2, disclosure_codec: "literal"
      },
      entries: [makeEntry(1, "root-mixed-1"), makeEntry(2, "root-mixed-2")]
    });
    const k1 = indexEntryCacheKey(mockIndex.entries[0]!);
    const k2 = indexEntryCacheKey(mockIndex.entries[1]!);
    const mixedEnrichment = {
      [k1]: { open_at: 200, extra_fragments: [{ start_byte: 200, end_byte: 300, text: "M".repeat(100), recorded_role: "assistant" }] },
      [k2]: { open_at: 500 }
    };
    const baseResults = encodeIndexResults(mockIndex, new Map([[k1, "A".repeat(40)], [k2, "B".repeat(40)]]), 4000, {});
    const baseUsedRowBytes = baseResults.reduce((sum, row) => sum + row.budget_state.token_estimate, 0);
    const deliveryUuid = "fae39cdd-589e-4d90-ba72-b245b9cd16ac";
    const wire = encodeRecallPageResponse({
      delivery_id: `delivery_${deliveryUuid}`,
      index: mockIndex,
      results: baseResults,
      active_constraints: [],
      active_constraints_count: 0,
      active_constraints_completeness: "complete",
      degradation_reason: null
    });
    const mixedJsonBytes = Buffer.byteLength(
      JSON.stringify(projectPassageRecallResponse(wire, { enrichmentByEntryKey: mixedEnrichment })),
      "utf8"
    );
    const noEnrichJsonBytes = Buffer.byteLength(JSON.stringify(projectPassageRecallResponse(wire)), "utf8");
    const e1FragRowCharge = passageEnrichmentRowCharge({
      enrichment: mixedEnrichment,
      jsonBytes: mixedJsonBytes,
      projectBaselineJsonBytes: (addrOnly) =>
        Buffer.byteLength(
          JSON.stringify(projectPassageRecallResponse(wire, addrOnly === undefined ? undefined : { enrichmentByEntryKey: addrOnly })),
          "utf8"
        )
    });
    expect(e1FragRowCharge).toBeLessThan(mixedJsonBytes - noEnrichJsonBytes);

    const runDaemon = async (maxTotalTokens: number) => {
      let acked: unknown;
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
            passage_enrichment: mixedEnrichment,
            execution_receipt: {
              compile_input: { view: { delivery_budget: { max_total_tokens: maxTotalTokens, max_encoded_bytes: 500_000 } } }
            },
            acknowledge_delivery: async (_idx: unknown, _prev: unknown, settledEnrichment?: unknown) => {
              acked = settledEnrichment;
            }
          })
        } as never
      };
      const recall = createRecallHandler({ deps: handlerDeps, now: () => CLOCK, warn: vi.fn(), generateId: () => deliveryUuid });
      const parsed = SoulRecallPassageResponseSchema.parse(await recall(
        SoulMemorySearchRequestSchema.parse({
          ...capableRecallConsumerDeclaration(),
          query: "pottery",
          scope_class: "project",
          dimension: null,
          domain_tags: null,
          response_view: "passage",
          result_kind_view: "source_only"
        }),
        { workspaceId: WS, agentTarget: "agent-test", sessionId: "sess-mixed", runId: "run-mixed" }
      ));
      return { parsed, acked };
    };

    // Exact E1 fragment charge fits both E1's fragment AND E2's open_at!
    const fitMixed = await runDaemon(baseUsedRowBytes + e1FragRowCharge);
    expect(fitMixed.parsed.items[0]).toMatchObject({ kind: "source_passage", fragments: expect.arrayContaining([expect.objectContaining({ start_byte: 200 })]) });
    expect(fitMixed.parsed.items[1]).toMatchObject({ kind: "source_passage", open_at: 500 });
    expect(fitMixed.acked).toEqual(mixedEnrichment);

    // Zero row slack drops E1's fragment while retaining BOTH E1's and E2's open_at!
    const fitZeroRow = await runDaemon(baseUsedRowBytes);
    expect(fitZeroRow.parsed.items[0]).toMatchObject({ kind: "source_passage", open_at: 200 });
    expect(fitZeroRow.parsed.items[1]).toMatchObject({ kind: "source_passage", open_at: 500 });
    expect(fitZeroRow.acked).toEqual({ [k1]: { open_at: 200 }, [k2]: { open_at: 500 } });
  });

  it("emits verified open_at end-to-end through real SQLite and recall-read-worker when remaining memory is below 23,976 B and row slack is 0 B", async () => {
    const { indexEntryCacheKey } = await import("@do-soul/alaya-protocol");
    const { runConditionalFieldWorkerRecall } = await import("../../runtime/recall-read-worker/observer-operations.js");
    const { createRecallReadWorkerRuntime } = await import("../../runtime/recall-read-worker/runtime.js");
    const { SourceSemanticObserver, SourceSemanticObservationRequestSchema } = await import(
      "../../runtime/recall-read-worker/source-semantic-observation.js"
    );
    const { verifyPassageEnrichmentReplay } = await import("../../../../../packages/core/src/recall/runtime/passage-match-replay.js");
    const { capturePassageFitRequest } = await import("../../runtime/recall-read-worker/passage-fit-request.js");
    const { createPassageFitReplay } = await import("../../runtime/recall-read-worker/passage-fit-replay.js");

    const m1Text = "User: Intro turn ending neatly here. " + "a".repeat(134);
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
        window_bytes: m2Start
      }
    };

    await withIndexedSources(
      [
        {
          id: "host-session:tight-mem-open-at:doc",
          text: fullText,
          eventTime: "2026-09-10T10:00:00.000Z",
          vector: (chunkText) => (chunkText.includes("Clay throwing") ? [1, 0, 0] : [0, 1, 0])
        }
      ],
      async (fixture) => {
        const runtime = createRecallReadWorkerRuntime(fixture.database);
        const queryText = "kiln ceramic workshop";
        const preparedQuery = await fixture.prepareQuery({
          navigation: queryText, signal: new AbortController().signal, remainingMs: () => 60_000
        });
        const basePayload = {
          workspace_id: WS,
          query_text: queryText,
          prepared_query: preparedQuery,
          snapshot_id: "snap-tight-open-at",
          interpretation_clock: CLOCK,
          as_of: CLOCK,
          expires_at: "2099-01-01T00:00:00.000Z",
          budget: {
            schema_version: 1 as const,
            work_units: 200_000,
            memory_bytes: 200_000,
            page_budget: 1,
            finalization_reserve: 2_000,
            min_envelope: 256
          },
          authorized_scopes: { mode: "named" as const, scopes: ["project" as const] },
          enumeration_policy: "native_query" as const,
          result_kind_view: "source_only" as const,
          protocol_version: 1 as const,
          supports_source_evidence: true as const,
          response_view: "passage" as const,
          delivery_budget: { max_total_tokens: 3000, max_encoded_bytes: 200_000 }
        };

        const baselineObserver = new SourceSemanticObserver(1, SourceSemanticObservationRequestSchema.parse({ capture_page_attempts: true }));
        runConditionalFieldWorkerRecall(runtime, basePayload, { observer: baselineObserver });
        const baselineAttempt = baselineObserver.finish("success").events.filter(e => e.kind === "field_page_attempt").at(-1)?.data as RecallPageAttempt;
        const baselineEnrich = baselineAttempt.passage_enrichment!;
        const targetSourceMemory = 9_000;
        let tightMemoryBudget = 200_000 - ((baselineEnrich.allowance.remaining_memory_bytes - baselineEnrich.allowance.retention_bytes) - targetSourceMemory);
        let probeTokens = baselineEnrich.settled_base.used_row_bytes;
        let tightPayload = {
          ...basePayload,
          budget: { ...basePayload.budget, memory_bytes: tightMemoryBudget, min_envelope: Math.max(256, tightMemoryBudget - 4_000) },
          delivery_budget: { max_total_tokens: probeTokens, max_encoded_bytes: 200_000 }
        };
        let tightRes!: ReturnType<typeof runConditionalFieldWorkerRecall>;
        let tightAttempt!: RecallPageAttempt;
        for (let step = 0; step < 6; step += 1) {
          tightPayload = {
            ...basePayload,
            budget: { ...basePayload.budget, memory_bytes: tightMemoryBudget, min_envelope: Math.max(256, tightMemoryBudget - 4_000) },
            delivery_budget: { max_total_tokens: probeTokens, max_encoded_bytes: 200_000 }
          };
          const obs = new SourceSemanticObserver(step + 2, SourceSemanticObservationRequestSchema.parse({ capture_page_attempts: true }));
          tightRes = runConditionalFieldWorkerRecall(runtime, tightPayload, { observer: obs });
          tightAttempt = obs.finish("success").events.filter(e => e.kind === "field_page_attempt").at(-1)?.data as RecallPageAttempt;
          const cap = tightAttempt.passage_enrichment!;
          const avail = cap.allowance.remaining_memory_bytes - cap.allowance.retention_bytes;
          if (cap.allowance.max_total_tokens === cap.settled_base.used_row_bytes
            && avail > 4608
            && cap.allowance.remaining_memory_bytes < 12_288) break;
          probeTokens = cap.settled_base.used_row_bytes;
          tightMemoryBudget = Math.max(2048, tightMemoryBudget - (avail - targetSourceMemory));
        }
        const tightCapture = tightAttempt.passage_enrichment!;
        const tightAvailSourceMemory = tightCapture.allowance.remaining_memory_bytes - tightCapture.allowance.retention_bytes;
        expect(tightAvailSourceMemory).toBeGreaterThan(4608);
        expect(tightAvailSourceMemory).toBeLessThan(12_288);
        expect(tightCapture.allowance.remaining_memory_bytes).toBeLessThan(12_288);
        expect(tightCapture.allowance.remaining_memory_bytes).toBeLessThan(23_976);
        expect(tightCapture.allowance.max_total_tokens - tightCapture.settled_base.used_row_bytes).toBe(0);

        const entryKey = indexEntryCacheKey(tightRes.index.entries[0]!);
        expect(tightCapture.attempts[0]).toMatchObject({
          open_at: m2Start,
          tried_caps: [],
          read_window: { content_start: m2Start, content_end: m2Start + 64, bytes_read: 64 }
        });
        expect(tightCapture.by_entry_key).toEqual({ [entryKey]: { open_at: m2Start } });

        const fitResources = tightAttempt.passage_fit_resources!;
        expect(fitResources).toBeDefined();
        expect(fitResources.releasable_source_bytes).toBe(0);
        expect(fitResources.dependency_memory_bytes).toBeGreaterThanOrEqual(0);
        const meter = new SourceSemanticResourceLedger(tightAttempt.allowance);
        const fit = fitProjectedRecallPage({
          index: tightAttempt.index, previews: new Map(tightAttempt.previews), metadata: tightAttempt.metadata,
          request: tightAttempt.request, request_digest: tightAttempt.request_digest, meter,
          first_recorded_message_only: tightAttempt.first_recorded_message_only
        });
        const replay = createPassageFitReplay(fixture.database, WS);
        try {
          const nativeAttempt = replay.next(capturePassageFitRequest(tightPayload), false).at(-1)!;
          expect(nativeAttempt.passage_fit_resources).toEqual(fitResources);
          const replayed = verifyPassageEnrichmentReplay(
            tightCapture,
            { ...tightAttempt.request, workspace_id: WS, authorized_scopes: ["project"], readers: passageReaders(fixture.database) },
            tightAttempt.request_digest,
            {
              ...fit,
              first_recorded_message_only: tightAttempt.first_recorded_message_only,
              metadata: tightCapture.settled_base.metadata,
              bytes: tightCapture.settled_base.bytes,
              ...nativeAttempt.passage_enrichment!.allowance
            }
          );
          expect(replayed.valid).toBe(true);
        } finally {
          replay.close();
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
              source_id: "host-session:tight-mem-open-at:doc",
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

  it("releases dead source previews before enrichment for multiple cut entries and emits verified open_at at 7,000 B availableSourceMemory", async () => {
    const { indexEntryCacheKey } = await import("@do-soul/alaya-protocol");
    const { enrichSettledPassagePage } = await import("../../../../../packages/core/src/recall/runtime/passage-match-enrichment.js");
    const { runConditionalFieldWorkerRecall } = await import("../../runtime/recall-read-worker/observer-operations.js");
    const { createRecallReadWorkerRuntime } = await import("../../runtime/recall-read-worker/runtime.js");
    const { SourceSemanticObserver, SourceSemanticObservationRequestSchema } = await import(
      "../../runtime/recall-read-worker/source-semantic-observation.js"
    );
    const { verifyPassageEnrichmentReplay } = await import("../../../../../packages/core/src/recall/runtime/passage-match-replay.js");
    const { capturePassageFitRequest } = await import("../../runtime/recall-read-worker/passage-fit-request.js");
    const { createPassageFitReplay } = await import("../../runtime/recall-read-worker/passage-fit-replay.js");

    // 3 docs of ~2,600 B each so hydrating all 3 consumes ~10 KiB of page-local source previews:
    // without early release, availableSourceMemory before enrichment would be ~5 KiB (starved for ~900 B metadata);
    // after projectMembershipPage calls releaseSourceHydration(), all 3 cut entries emit verified open_at.
    const docs = [0, 1, 2].map((idx) => {
      const m1Text = `User: Doc ${idx} intro turn. ` + "a".repeat(80);
      const m1Bytes = Buffer.byteLength(m1Text, "utf8");
      const gap = "0123456789".repeat(4);
      const m2Start = m1Bytes + Buffer.byteLength(gap, "utf8");
      const m2Body = `Melanie: Clay throwing turn ${idx} fired stoneware! ` + "z".repeat(2400);
      const fullText = m1Text + gap + m2Body;
      return {
        sourceId: `host-session:multi-tight-open-at:${idx}`,
        m1Bytes,
        m2Start,
        fullText,
        totalBytes: Buffer.byteLength(fullText, "utf8")
      };
    });
    const config = {
      ...SIMULATED_CONFIGURATION,
      profile: {
        ...SIMULATED_CONFIGURATION.profile,
        windowing: "utf8-byte-windows.v1" as const,
        window_bytes: docs[0]!.m2Start
      }
    };

    await withIndexedSources(
      docs.map((doc) => ({
        id: doc.sourceId,
        text: doc.fullText,
        eventTime: "2026-09-10T10:00:00.000Z",
        vector: (chunkText: string) => (chunkText.includes("Clay throwing") ? [1, 0, 0] : [0, 1, 0])
      })),
      async (fixture) => {
        const runtime = createRecallReadWorkerRuntime(fixture.database);
        const queryText = "kiln ceramic workshop";
        const preparedQuery = await fixture.prepareQuery({
          navigation: queryText, signal: new AbortController().signal, remainingMs: () => 60_000
        });
        const basePayload = {
          workspace_id: WS,
          query_text: queryText,
          prepared_query: preparedQuery,
          snapshot_id: "snap-multi-tight-open-at",
          interpretation_clock: CLOCK,
          as_of: CLOCK,
          expires_at: "2099-01-01T00:00:00.000Z",
          budget: {
            schema_version: 1 as const,
            work_units: 300_000,
            memory_bytes: 300_000,
            page_budget: 3,
            finalization_reserve: 4_000,
            min_envelope: 256
          },
          authorized_scopes: { mode: "named" as const, scopes: ["project" as const] },
          enumeration_policy: "native_query" as const,
          result_kind_view: "source_only" as const,
          protocol_version: 1 as const,
          supports_source_evidence: true as const,
          response_view: "passage" as const,
          delivery_budget: { max_total_tokens: 4_000, max_encoded_bytes: 200_000 }
        };

        const baselineObs = new SourceSemanticObserver(1, SourceSemanticObservationRequestSchema.parse({ capture_page_attempts: true }));
        runConditionalFieldWorkerRecall(runtime, basePayload, { observer: baselineObs });
        const baselineAttempt = baselineObs.finish("success").events.filter(e => e.kind === "field_page_attempt").at(-1)?.data as RecallPageAttempt;
        const baselineEnrich = baselineAttempt.passage_enrichment!;
        // Target ~15,500 B availableSourceMemory AFTER releaseSourceHydration() (~10 KiB freed),
        // which would have been ~5.3 KiB (starved) if sourcePreviewKeys remained held.
        const targetSourceMemory = 15_500;
        let tightMemoryBudget = 300_000 - ((baselineEnrich.allowance.remaining_memory_bytes - baselineEnrich.allowance.retention_bytes) - targetSourceMemory);

        let probeTokens = baselineEnrich.settled_base.used_row_bytes;
        let tightPayload = {
          ...basePayload,
          budget: { ...basePayload.budget, memory_bytes: tightMemoryBudget, min_envelope: Math.max(256, tightMemoryBudget - 4_000) },
          delivery_budget: { max_total_tokens: probeTokens, max_encoded_bytes: 200_000 }
        };
        let tightRes!: ReturnType<typeof runConditionalFieldWorkerRecall>;
        let tightAttempt!: RecallPageAttempt;
        for (let step = 0; step < 6; step += 1) {
          tightPayload = {
            ...basePayload,
            budget: { ...basePayload.budget, memory_bytes: tightMemoryBudget, min_envelope: Math.max(256, tightMemoryBudget - 4_000) },
            delivery_budget: { max_total_tokens: probeTokens, max_encoded_bytes: 200_000 }
          };
          const obs = new SourceSemanticObserver(step + 2, SourceSemanticObservationRequestSchema.parse({ capture_page_attempts: true }));
          tightRes = runConditionalFieldWorkerRecall(runtime, tightPayload, { observer: obs });
          tightAttempt = obs.finish("success").events.filter(e => e.kind === "field_page_attempt").at(-1)?.data as RecallPageAttempt;
          const cap = tightAttempt.passage_enrichment!;
          const avail = cap.allowance.remaining_memory_bytes - cap.allowance.retention_bytes;
          if (cap.allowance.max_total_tokens === cap.settled_base.used_row_bytes
            && avail > 14_000
            && cap.allowance.remaining_memory_bytes < 20_000) break;
          probeTokens = cap.settled_base.used_row_bytes;
          tightMemoryBudget = Math.max(2048, tightMemoryBudget - (avail - targetSourceMemory));
        }

        const tightCapture = tightAttempt.passage_enrichment!;
        const tightAvailSourceMemory = tightCapture.allowance.remaining_memory_bytes - tightCapture.allowance.retention_bytes;
        expect(tightAvailSourceMemory).toBeGreaterThan(4608);
        expect(tightAvailSourceMemory).toBeLessThan(20_000);
        expect(tightCapture.allowance.remaining_memory_bytes).toBeLessThan(20_000);
        expect(tightCapture.allowance.releasable_source_bytes).toBe(0);
        expect(tightAttempt.passage_fit_resources?.releasable_source_bytes).toBe(0);
        expect(tightAttempt.passage_fit_resources?.dependency_memory_bytes).toBeGreaterThanOrEqual(0);
        expect(tightRes.index.entries).toHaveLength(3);

        const cutEntries = tightRes.index.entries.filter(
          (entry) => entry.target.kind === "source_evidence" && tightCapture.by_entry_key[indexEntryCacheKey(entry)]?.open_at !== undefined
        );
        expect(cutEntries.length).toBe(3);
        for (const entry of tightRes.index.entries) {
          if (entry.target.kind !== "source_evidence") continue;
          const key = indexEntryCacheKey(entry);
          expect(tightCapture.by_entry_key[key]).toEqual({ open_at: expect.any(Number) });
          expect(tightCapture.by_entry_key[key]?.extra_fragments).toBeUndefined();
        }
        expect(tightRes.execution_receipt?.actual?.charged_retained_bytes).toBeGreaterThan(0);
        expect(tightRes.execution_receipt?.actual?.native_visits).toBeLessThanOrEqual(tightPayload.budget.work_units);

        const meter = new SourceSemanticResourceLedger(tightAttempt.allowance);
        const fit = fitProjectedRecallPage({
          index: tightAttempt.index, previews: new Map(tightAttempt.previews), metadata: tightAttempt.metadata,
          request: tightAttempt.request, request_digest: tightAttempt.request_digest, meter,
          first_recorded_message_only: tightAttempt.first_recorded_message_only
        });
        const replay = createPassageFitReplay(fixture.database, WS);
        try {
          const nativeAttempt = replay.next(capturePassageFitRequest(tightPayload), false).at(-1)!;
          expect(nativeAttempt.passage_fit_resources).toEqual(tightAttempt.passage_fit_resources);
          const replayed = verifyPassageEnrichmentReplay(
            tightCapture,
            { ...tightAttempt.request, workspace_id: WS, authorized_scopes: ["project"], readers: passageReaders(fixture.database) },
            tightAttempt.request_digest,
            {
              ...fit,
              first_recorded_message_only: tightAttempt.first_recorded_message_only,
              metadata: tightCapture.settled_base.metadata,
              bytes: tightCapture.settled_base.bytes,
              ...nativeAttempt.passage_enrichment!.allowance
            }
          );
          expect(replayed.valid).toBe(true);
        } finally {
          replay.close();
        }

        // Also exercise real SQLite + sourceRootReaders directly at availableSourceMemory === 7,000 B
        // (< 8,192 B and < 12,288 B) across all 3 cut entries and verify replay succeeds.
        const tight7kFit = fitProjectedRecallPage({
          index: tightAttempt.index, previews: new Map(tightAttempt.previews), metadata: tightAttempt.metadata,
          request: tightAttempt.request, request_digest: tightAttempt.request_digest,
          meter: new SourceSemanticResourceLedger(tightAttempt.allowance),
          first_recorded_message_only: tightAttempt.first_recorded_message_only
        });
        const tight7kReq = {
          ...tightAttempt.request,
          workspace_id: WS,
          authorized_scopes: ["project" as const],
          readers: passageReaders(fixture.database)
        };
        const enrich7k = enrichSettledPassagePage({
          fitted: tight7kFit,
          request: tight7kReq,
          requestDigest: tightAttempt.request_digest,
          retentionBytes: 0,
          releasableSourceBytes: 0,
          remainingWork: 50_000,
          remainingMemoryBytes: 7_000,
          firstRecordedMessageOnly: tightAttempt.first_recorded_message_only,
          observeCapture: true
        });
        // At 7,000 B (< 8,192 B and < 12,288 B), before each inventoryCache + open_at retention debit
        // (~1.7 KiB/entry) drains availableSourceMemory below 4,608 B, at least the first cut entry
        // succeeds (previously 0 succeeded due to the stale 8,192 B / 12,288 B gates) and replays cleanly.
        const enrichedKeys7k = Object.keys(enrich7k.enrichmentByEntryKey);
        expect(enrichedKeys7k.length).toBeGreaterThanOrEqual(1);
        expect(enrich7k.enrichmentByEntryKey[indexEntryCacheKey(tightRes.index.entries[0]!)]).toEqual({
          open_at: docs[0]!.m2Start
        });
        const replayed7k = verifyPassageEnrichmentReplay(
          enrich7k.capture!,
          tight7kReq,
          tightAttempt.request_digest,
          {
            ...tight7kFit,
            first_recorded_message_only: tightAttempt.first_recorded_message_only,
            remaining_work: 50_000,
            remaining_memory_bytes: 7_000,
            retention_bytes: 0,
            releasable_source_bytes: 0
          }
        );
        expect(replayed7k.valid).toBe(true);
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
          for (const doc of docs) {
            await admission.admit(
              {
                workspace_id: WS,
                source_id: doc.sourceId,
                source_version: "1",
                content_bytes: doc.fullText,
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
                    utf8_span: [0, doc.m1Bytes],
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
                    utf8_span: [doc.m2Start, doc.totalBytes],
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
          }
        } finally {
          database.close();
          closeCachedDatabase(dbFile);
        }
      }
    );
  }, 45_000);
});
