import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

const isolation = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary();
});
afterEach(() => {
  expect(isolation.violations).toEqual([]);
  vi.restoreAllMocks();
});
afterAll(() => isolation.restore());

import {
  SoulOpenPointerPassageResponseSchema,
  SoulRecallPassageResponseSchema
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
  SqliteSourceRootRecallReader
} from "@do-soul/alaya-storage";
import { createMcpMemoryToolHandler } from "../../../mcp-memory/tool/tool-handler.js";
import { runAlayaMcpStdioServer } from "../../../mcp/server/mcp-server.js";
import { materializeWorkspaceSessionStructuralRelations } from "../../../runtime/garden-wiring/session-structural-relations.js";
import { createDependencies } from "../../../../../../packages/core/src/__tests__/recall/recall-service-test-fixtures.js";
import { createDeps } from "../../mcp-memory/tool/mcp-memory-tool-handler-fixture.js";
import { CLOCK, WS, withIndexedSources, type IndexFixture } from "./source-semantic-index-acquisition.test-support.js";

class PipeClientTransport {
  public onclose?: () => void;
  public onerror?: (error: Error) => void;
  public onmessage?: (message: unknown) => void;
  private buffer = "";
  public constructor(private readonly readable: PassThrough, private readonly writable: PassThrough) {}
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
      this.writable.write(`${JSON.stringify(message)}\n`, (err) => (err ? reject(err) : resolve()));
    });
  }
  public async close(): Promise<void> {
    this.readable.destroy();
    this.writable.end();
    this.onclose?.();
  }
}

async function withMcpClient<T>(
  fixture: IndexFixture,
  run: (client: Client, setSessionId: (next: string) => void) => Promise<T>
): Promise<T> {
  let activeSessionId = "public-spans-test";
  const workerClient = await fixture.openClient();
  const baseDeps = createDeps();
  const baseRecallService = new RecallService({
    ...createDependencies().dependencies,
    now: () => CLOCK,
    readSnapshot: workerClient.readSnapshot,
    conditionalFieldPort: workerClient.conditionalFieldPort,
    activeConstraintsPort: workerClient.activeConstraintsPort
  });
  const handler = createMcpMemoryToolHandler({
    ...baseDeps,
    memoryService: {
      ...baseDeps.memoryService,
      findByIdScoped: async (objectId, workspaceId) =>
        await baseDeps.memoryService.findByIdScoped(objectId, workspaceId === WS ? "ws1" : workspaceId)
    },
    now: () => CLOCK,
    fieldSource: new SqliteSourceRootRecallReader(
      new SqliteFieldSourceRecordRepo(fixture.database, fieldContractSha256),
      new SqliteEvidenceCapsuleRepo(fixture.database),
      new SqliteRelationRecallReader(fixture.database)
    ),
    recallService: { recall: async (p) => await baseRecallService.recall(p) }
  });
  const clientToServer = new PassThrough();
  const serverToClient = new PassThrough();
  const server = await runAlayaMcpStdioServer({
    memoryToolHandler: handler,
    contextProvider: () => ({ workspaceId: WS, runId: null, agentTarget: "codex", sessionId: activeSessionId }),
    stdin: clientToServer,
    stdout: serverToClient
  });
  const client = new Client({ name: "public-spans-client", version: "1.0.0" }, { capabilities: {} });
  await client.connect(new PipeClientTransport(serverToClient, clientToServer));
  try {
    return await run(client, (next) => { activeSessionId = next; });
  } finally {
    await client.close();
    await server.close();
  }
}

async function callToolJson(client: Client, name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) {
    throw new Error(`${name} failed: ${JSON.stringify(result.content)}`);
  }
  return (result.structuredContent as { output: unknown }).output;
}

describe("MCP public issued_spans and server-side proposal binding over stdio", () => {
  it("omits issued_spans by default, emits them on request in recall + open_pointer, and binds pure JSON proposals server-side", async () => {
    const turn0Text = "Project Alpha compute spend is 120 EUR in quarterly ledger.";
    const turn1Text = "Project Beta compute spend is 80 EUR in quarterly ledger.";
  const turn2Text = "Audit bridge note: Project Alpha and Project Beta belong to separate cost centers.";
    await withIndexedSources([
      { id: "host-session:conv-spans:r0", text: turn0Text, eventTime: "2026-09-10T10:00:00Z", vector: [1, 0, 0] },
      { id: "host-session:conv-spans:r1", text: turn1Text, eventTime: "2026-09-14T10:00:00Z", vector: [0.92, 0.08, 0] },
      { id: "host-session:conv-spans:r2", text: turn2Text, eventTime: "2026-09-15T10:00:00Z", vector: [0, 1, 0] }
    ], async (fixture) => {
      const t0 = fixture.targets.find((t) => t.source_id === "host-session:conv-spans:r0")!;
      const t1 = fixture.targets.find((t) => t.source_id === "host-session:conv-spans:r1")!;
      const t2 = fixture.targets.find((t) => t.source_id === "host-session:conv-spans:r2")!;
      const insertMsg = fixture.database.connection.prepare(
        `INSERT INTO host_session_messages (workspace_id, container_key, message_id, position, container_scope, container_id, role, completeness, fidelity, host_reported_at, content_digest, run_id, producer, admitted_at, pending_body, round_index, round_root_id)
         VALUES (?, 'conv-spans', ?, ?, 'session', 'conv-spans', 'user', 'complete', 'original_bytes', ?, ?, 'run-spans', 'test', ?, NULL, ?, ?)`
      );
      insertMsg.run(WS, "m-0", 0, "2026-09-10T10:00:00Z", t0.target.content_digest, CLOCK, 0, t0.target.root_id);
      insertMsg.run(WS, "m-1", 1, "2026-09-14T10:00:00Z", t1.target.content_digest, CLOCK, 1, t1.target.root_id);
      const insertRound = fixture.database.connection.prepare(
        `INSERT INTO host_session_rounds (workspace_id, container_key, round_index, root_id, state) VALUES (?, 'conv-spans', ?, ?, 'done')`
      );
      insertRound.run(WS, 0, t0.target.root_id);
      insertRound.run(WS, 1, t1.target.root_id);
      const eventLogRepo = new SqliteEventLogRepo(fixture.database);
      await materializeWorkspaceSessionStructuralRelations({
        database: fixture.database,
        assertionService: new RelationAssertionService({
          repo: new SqliteRelationAssertionRepo(fixture.database),
          eventPublisher: new EventPublisher({
            eventLogRepo, runtimeNotifier: { notify: async () => undefined, notifyEntry: async () => undefined },
            runHotStateService: { apply: () => undefined }
          }),
          eventHistory: eventLogRepo
        }),
        workspaceId: WS,
        admittedAt: CLOCK
      });

      await withMcpClient(fixture, async (client, setSessionId) => {
        const baseRecallArgs = {
          ...capableRecallConsumerDeclaration(),
          query: "compute spend quarterly ledger",
          response_view: "passage",
          max_results: 10
        };

        // 1. Default passage recall omits issued_spans (0-byte overhead on both structuredContent and text).
        const defaultRaw = await client.callTool({ name: "soul.recall", arguments: baseRecallArgs });
        expect(defaultRaw.isError).toBeFalsy();
        const defaultText = (defaultRaw.content as Array<{ type: string; text: string }>)[0]!.text;
        expect(defaultText).not.toContain("[SPAN ");
        const defaultPage = SoulRecallPassageResponseSchema.parse((defaultRaw.structuredContent as { output: unknown }).output);
        expect(defaultPage.items.length).toBeGreaterThanOrEqual(2);
        for (const item of defaultPage.items) {
          if (item.kind === "source_passage") {
            expect(item.fragments[0]?.issued_spans).toBeUndefined();
          }
        }

        // 1b. response_view: "compact" explicitly rejects include_issued_spans: true instead of silently dropping handles.
        const compactWithSpans = await client.callTool({
          name: "soul.recall",
          arguments: { ...baseRecallArgs, response_view: "compact", include_issued_spans: true }
        });
        expect(compactWithSpans.isError).toBe(true);

        // 2. include_issued_spans: true emits slice-pinned handles in BOTH structuredContent and passage text.
        const spansRaw = await client.callTool({ name: "soul.recall", arguments: { ...baseRecallArgs, include_issued_spans: true } });
        expect(spansRaw.isError).toBeFalsy();
        const spansText = (spansRaw.content as Array<{ type: string; text: string }>)[0]!.text;
        expect(spansText).toMatch(/\[SPAN sp_[0-9a-f]{16}_S1 \| bytes \d+\.\.\d+/u);
        const spansPage = SoulRecallPassageResponseSchema.parse((spansRaw.structuredContent as { output: unknown }).output);
        const r01 = spansPage.items.find((it): it is Extract<typeof it, { kind: "source_passage" }> =>
          it.kind === "source_passage" && it.label === "R01");
        const r02 = spansPage.items.find((it): it is Extract<typeof it, { kind: "source_passage" }> =>
          it.kind === "source_passage" && it.label === "R02");
        expect(r01?.fragments[0]?.issued_spans?.[0]?.span_id).toMatch(/^sp_[0-9a-f]{16}_S1$/u);
        expect(r02?.fragments[0]?.issued_spans?.[0]?.span_id).toMatch(/^sp_[0-9a-f]{16}_S1$/u);
        expect(r01?.fragments[0]?.issued_spans?.[0]?.span_id).not.toBe(r02?.fragments[0]?.issued_spans?.[0]?.span_id);

        // 2b. soul.open_pointer issues slice-pinned handles on adjacent turns AND at non-zero start_offset, recording opened slices for label-only proposals.
        const openedWithAdj = SoulOpenPointerPassageResponseSchema.parse(
          await callToolJson(client, "soul.open_pointer", {
            delivery_id: spansPage.delivery_id,
            label: "R01",
            response_view: "passage",
            include_issued_spans: true,
            adjacent_turns: 1
          })
        );
        expect(openedWithAdj.adjacent?.length).toBe(1);
        expect(openedWithAdj.adjacent?.[0]?.passage.fragments[0]?.issued_spans?.[0]?.span_id).toMatch(/^sp_[0-9a-f]{16}_S1$/u);

        const openedAtOffset = SoulOpenPointerPassageResponseSchema.parse(
          await callToolJson(client, "soul.open_pointer", {
            delivery_id: spansPage.delivery_id,
            label: "R01",
            start_offset: 8,
            byte_budget: 24,
            response_view: "passage",
            include_issued_spans: true
          })
        );
        expect(openedAtOffset.item.kind).toBe("source_passage");
        const offsetSpan = openedAtOffset.item.kind === "source_passage"
          ? openedAtOffset.item.fragments[0]?.issued_spans?.[0]
          : undefined;
        expect(offsetSpan?.span_id).toMatch(/^sp_[0-9a-f]{16}_S1$/u);
        expect(offsetSpan?.abs_start).toBe(8);
        expect(offsetSpan?.span_id).not.toBe(r01?.fragments[0]?.issued_spans?.[0]?.span_id);

        // Round-trip the open_pointer offset slice handle without supplying exposure_start_byte/exposure_end_byte:
        const offsetRoundTrip = SoulRecallPassageResponseSchema.parse(
          await callToolJson(client, "soul.recall", {
            ...baseRecallArgs,
            task_evidence: {
              mode: "produce_only",
              contract: { objective: { kind: "enumerate" }, identity_sort: { kind: "entity" } },
              observation_proposals: [
                {
                  observation_id: "obs-offset",
                  delivery_id: spansPage.delivery_id,
                  label: "R01",
                  mention_span_id: offsetSpan!.span_id,
                  caller_quote: offsetSpan!.text
                }
              ]
            }
          })
        );
        expect(offsetRoundTrip.task_delivery_receipt?.recoverable_observation_ids).toContain("obs-offset");

        const span1 = r01!.fragments[0]!.issued_spans![0]!;
        const span2 = r02!.fragments[0]!.issued_spans![0]!;
        const isAlphaFirst = span1.text.includes("Alpha");
        const obsProposals = [
          {
            observation_id: "obs-1",
            delivery_id: spansPage.delivery_id,
            label: "R01",
            mention_span_id: span1.span_id,
            canonical_key: isAlphaFirst ? "alpha-spend" : "beta-spend",
            measure: { value: isAlphaFirst ? 120 : 80, unit: "EUR", kind: "extensive" }
          },
          {
            observation_id: "obs-2",
            delivery_id: spansPage.delivery_id,
            label: "R02",
            mention_span_id: span2.span_id,
            canonical_key: isAlphaFirst ? "beta-spend" : "alpha-spend",
            measure: { value: isAlphaFirst ? 80 : 120, unit: "EUR", kind: "extensive" }
          }
        ];

        // 2c. Reject cross-label or unissued span_id and enforce max_source_bytes on proposal resolution.
        const wrongLabelCall = await client.callTool({
          name: "soul.recall",
          arguments: {
            ...baseRecallArgs,
            task_evidence: {
              mode: "select",
              contract: { objective: { kind: "exact_count" }, identity_sort: { kind: "entity" } },
              observation_proposals: [{ ...obsProposals[0]!, label: "R02" }]
            }
          }
        });
        expect(wrongLabelCall.isError).toBe(true);
        expect(wrongLabelCall.structuredContent).toMatchObject({ ok: false, error: { code: "VALIDATION" } });

        const overBudgetCall = await client.callTool({
          name: "soul.recall",
          arguments: {
            ...baseRecallArgs,
            task_evidence: {
              mode: "select",
              max_source_bytes: 500,
              contract: { objective: { kind: "exact_count" }, identity_sort: { kind: "entity" } },
              observation_proposals: obsProposals
            }
          }
        });
        expect(overBudgetCall.isError).toBe(true);
        expect(overBudgetCall.structuredContent).toMatchObject({ ok: false, error: { code: "RESOURCE_EXHAUSTED" } });

        // 3. Pure JSON proposals without bindings.entity or difference_proposals keep conservative [1, 2] count bounds.
        const conservativePage = SoulRecallPassageResponseSchema.parse(
          await callToolJson(client, "soul.recall", {
            ...baseRecallArgs,
            task_evidence: {
              mode: "select",
              contract: { objective: { kind: "exact_count" }, identity_sort: { kind: "entity" } },
              observation_proposals: obsProposals
            }
          })
        );
        expect(conservativePage.task_delivery_receipt?.within_wire_budget).toBe(true);
        expect(conservativePage.task_delivery_receipt?.observed_count_bounds).toMatchObject({ min: 1, max: 2 });
        const totalSliceUtf8 = Buffer.byteLength(turn0Text, "utf8") + Buffer.byteLength(turn1Text, "utf8");
        expect(conservativePage.task_delivery_receipt?.resource_vector.native_bytes_read).toBeGreaterThan(totalSliceUtf8);

        // 4. Open a separate 3rd source sub-slice via source_target and cite its span_id in difference_proposals.supporting_span_ids (no observation_proposal on t2).
        const bridgeOpened = SoulOpenPointerPassageResponseSchema.parse(
          await callToolJson(client, "soul.open_pointer", {
            source_target: {
              root_kind: t2.target.root_kind,
              root_id: t2.target.root_id,
              source_version: t2.target.source_version,
              content_digest: t2.target.content_digest
            },
            start_offset: 6,
            byte_budget: 24,
            response_view: "passage",
            include_issued_spans: true
          })
        );
        const bridgeSpan = bridgeOpened.item.kind === "source_passage"
          ? bridgeOpened.item.fragments[0]?.issued_spans?.[0]
          : undefined;
        expect(bridgeSpan?.span_id).toMatch(/^sp_[0-9a-f]{16}_S1$/u);

        // 4a. Untyped difference_proposals claiming structural_exact are downgraded to conditional_hypothesis and keep conservative [1, 2].
        const downgradedDiffPage = SoulRecallPassageResponseSchema.parse(
          await callToolJson(client, "soul.recall", {
            ...baseRecallArgs,
            task_evidence: {
              mode: "select",
              contract: { objective: { kind: "exact_count" }, identity_sort: { kind: "entity" } },
              observation_proposals: obsProposals,
              difference_proposals: [
                {
                  edge_id: "diff-1-2-untyped",
                  left_observation_id: "obs-1",
                  right_observation_id: "obs-2",
                  supporting_span_ids: [span1.span_id, span2.span_id, bridgeSpan!.span_id],
                  epistemic_status: "structural_exact",
                  reason: "untyped difference proposal cannot assert structural_exact"
                }
              ]
            }
          })
        );
        expect(downgradedDiffPage.task_delivery_receipt?.within_wire_budget).toBe(true);
        expect(downgradedDiffPage.task_delivery_receipt?.observed_count_bounds).toMatchObject({ min: 1, max: 2 });

        const typedObsProposals = [
          {
            ...obsProposals[0]!,
            bindings: { entity: isAlphaFirst ? "alpha-spend" : "beta-spend" }
          },
          {
            ...obsProposals[1]!,
            bindings: { entity: isAlphaFirst ? "beta-spend" : "alpha-spend" }
          }
        ];
        const tightenedPage = SoulRecallPassageResponseSchema.parse(
          await callToolJson(client, "soul.recall", {
            ...baseRecallArgs,
            task_evidence: {
              mode: "select",
              contract: { objective: { kind: "exact_count" }, identity_sort: { kind: "entity" } },
              observation_proposals: typedObsProposals,
              difference_proposals: [
                {
                  edge_id: "diff-1-2",
                  left_observation_id: "obs-1",
                  right_observation_id: "obs-2",
                  supporting_span_ids: [span1.span_id, span2.span_id, bridgeSpan!.span_id],
                  epistemic_status: "structural_exact",
                  reason: "distinct projects"
                }
              ]
            }
          })
        );
        expect(tightenedPage.task_delivery_receipt?.within_wire_budget).toBe(true);
        expect(tightenedPage.task_delivery_receipt?.observed_count_bounds).toMatchObject({ min: 2, max: 2 });
        expect(tightenedPage.task_delivery_receipt?.evidence_synthesis?.extensive_sums?.[0]).toMatchObject({
          unit: "EUR",
          total: 200
        });

        // 4b. Verify page-level continuation exists on max_results: 1 in Session 1 before testing cross-session isolation.
        const pagedSession1 = SoulRecallPassageResponseSchema.parse(
          await callToolJson(client, "soul.recall", { ...baseRecallArgs, max_results: 1 })
        );
        expect(pagedSession1.continuation).not.toBeNull();
        const page2Session1 = SoulRecallPassageResponseSchema.parse(
          await callToolJson(client, "soul.recall", { ...baseRecallArgs, max_results: 1, continuation: pagedSession1.delivery_id })
        );
        expect(page2Session1.items.length).toBeGreaterThanOrEqual(1);

        // 5. Cross-session isolation: another attach session on the same workspace cannot cite Session 1's deliveries, slices, continuations, or smuggle an unverified pin via caller observations.
        setSessionId("foreign-attach-session");
        const crossSessionAttempt = await client.callTool({
          name: "soul.recall",
          arguments: {
            ...baseRecallArgs,
            task_evidence: {
              mode: "select",
              contract: { objective: { kind: "exact_count" }, identity_sort: { kind: "entity" } },
              observation_proposals: [obsProposals[0]!]
            }
          }
        });
        expect(crossSessionAttempt.isError).toBe(true);

        const crossSessionPayloadCont = await client.callTool({
          name: "soul.recall",
          arguments: {
            ...baseRecallArgs,
            payload_continuation: {
              schema_version: 1,
              purpose: "payload_expansion",
              delivery_id: spansPage.delivery_id,
              label: "R01",
              start_offset: 0
            }
          }
        });
        expect(crossSessionPayloadCont.isError).toBe(true);

        const crossSessionPageCont = await client.callTool({
          name: "soul.recall",
          arguments: {
            ...baseRecallArgs,
            max_results: 1,
            continuation: pagedSession1.delivery_id
          }
        });
        expect(crossSessionPageCont.isError).toBe(true);
        const crossSessionPageErr = JSON.parse((crossSessionPageCont.content as Array<{ text: string }>)[0]!.text) as {
          ok: boolean;
          error: { code: string };
        };
        expect(crossSessionPageErr.error.code).toBe("NOT_FOUND");

        const foreignRecall = SoulRecallPassageResponseSchema.parse(
          await callToolJson(client, "soul.recall", { ...baseRecallArgs, max_results: 1, include_issued_spans: true })
        );
        const foreignR01 = foreignRecall.items.find((it): it is Extract<typeof it, { kind: "source_passage" }> =>
          it.kind === "source_passage" && it.label === "R01")!;
        const foreignSpan = foreignR01.fragments[0]!.issued_spans![0]!;
        const smuggledCallerObsBypass = await client.callTool({
          name: "soul.recall",
          arguments: {
            ...baseRecallArgs,
            task_evidence: {
              mode: "select",
              contract: { objective: { kind: "exact_count" }, identity_sort: { kind: "entity" } },
              observation_proposals: [
                {
                  observation_id: "f-obs-1",
                  delivery_id: foreignRecall.delivery_id,
                  label: "R01",
                  mention_span_id: foreignSpan.span_id
                }
              ],
              observations: [
                {
                  observation_id: "smuggled-t2",
                  task_revision: "caller-task-1",
                  workspace_id: WS,
                  root_id: t2.target.root_id,
                  source_version: t2.target.source_version,
                  content_digest: t2.target.content_digest,
                  mention_span: {
                    span_id: bridgeSpan!.span_id,
                    workspace_id: WS,
                    root_id: t2.target.root_id,
                    source_version: t2.target.source_version,
                    content_digest: t2.target.content_digest,
                    rel_start: bridgeSpan!.rel_start,
                    rel_end: bridgeSpan!.rel_end,
                    abs_start: bridgeSpan!.abs_start,
                    abs_end: bridgeSpan!.abs_end,
                    kind: bridgeSpan!.kind,
                    text: bridgeSpan!.text
                  },
                  supporting_spans: [],
                  verbatim_text: bridgeSpan!.text,
                  observation_kind: "instance_mention",
                  compatibility_keys: [],
                  subject_match: "true",
                  category_match: "true",
                  realization_state: "realized_current",
                  temporal_reading: { kind: "undated" },
                  read_target: {
                    kind: "pinned_source",
                    workspace_id: WS,
                    root_id: t2.target.root_id,
                    source_version: t2.target.source_version,
                    content_digest: t2.target.content_digest
                  }
                }
              ],
              difference_proposals: [
                {
                  edge_id: "smuggled-diff",
                  left_observation_id: "f-obs-1",
                  right_observation_id: "smuggled-t2",
                  supporting_span_ids: [bridgeSpan!.span_id],
                  reason: "bridgeSpan was never delivered to foreign-attach-session"
                }
              ]
            }
          }
        });
        expect(smuggledCallerObsBypass.isError).toBe(true);

        // Omitting supporting_span_ids (falling back to endpoint mention_spans) must also reject undelivered caller.observations.
        const omittedSupportSmuggledBypass = await client.callTool({
          name: "soul.recall",
          arguments: {
            ...baseRecallArgs,
            task_evidence: {
              mode: "select",
              contract: { objective: { kind: "exact_count" }, identity_sort: { kind: "entity" } },
              observation_proposals: [
                {
                  observation_id: "f-obs-1",
                  delivery_id: foreignRecall.delivery_id,
                  label: "R01",
                  mention_span_id: foreignSpan.span_id
                }
              ],
              observations: [
                {
                  observation_id: "smuggled-t2",
                  task_revision: "caller-task-1",
                  workspace_id: WS,
                  root_id: t2.target.root_id,
                  source_version: t2.target.source_version,
                  content_digest: t2.target.content_digest,
                  mention_span: {
                    span_id: bridgeSpan!.span_id,
                    workspace_id: WS,
                    root_id: t2.target.root_id,
                    source_version: t2.target.source_version,
                    content_digest: t2.target.content_digest,
                    rel_start: bridgeSpan!.rel_start,
                    rel_end: bridgeSpan!.rel_end,
                    abs_start: bridgeSpan!.abs_start,
                    abs_end: bridgeSpan!.abs_end,
                    kind: bridgeSpan!.kind,
                    text: bridgeSpan!.text
                  },
                  supporting_spans: [],
                  verbatim_text: bridgeSpan!.text,
                  observation_kind: "instance_mention",
                  compatibility_keys: [],
                  subject_match: "true",
                  category_match: "true",
                  realization_state: "realized_current",
                  temporal_reading: { kind: "undated" },
                  read_target: {
                    kind: "pinned_source",
                    workspace_id: WS,
                    root_id: t2.target.root_id,
                    source_version: t2.target.source_version,
                    content_digest: t2.target.content_digest
                  }
                }
              ],
              difference_proposals: [
                {
                  edge_id: "smuggled-diff-defaulted-support",
                  left_observation_id: "f-obs-1",
                  right_observation_id: "smuggled-t2",
                  reason: "omitted supporting_span_ids must still enforce session delivery proof on defaulted endpoints"
                }
              ]
            }
          }
        });
        expect(omittedSupportSmuggledBypass.isError).toBe(true);

        // 6. Isolate per-candidate admitGroundedObservations rejections while skipping dependent edges and failing closed on unknown IDs.
        setSessionId("public-spans-test");
        const isolatedBatchPage = SoulRecallPassageResponseSchema.parse(
          await callToolJson(client, "soul.recall", {
            ...baseRecallArgs,
            task_evidence: {
              mode: "select",
              contract: { objective: { kind: "exact_count" }, identity_sort: { kind: "entity" } },
              observation_proposals: [
                typedObsProposals[0]!,
                {
                  observation_id: "obs-bad-span",
                  delivery_id: spansPage.delivery_id,
                  label: "R01",
                  mention_span_id: span1.span_id,
                  caller_quote: "mismatch quote never present in source"
                },
                typedObsProposals[1]!
              ],
              difference_proposals: [
                {
                  edge_id: "diff-bad-endpoint",
                  left_observation_id: "obs-1",
                  right_observation_id: "obs-bad-span",
                  supporting_span_ids: [span1.span_id],
                  epistemic_status: "structural_exact",
                  reason: "references rejected observation"
                },
                {
                  edge_id: "diff-valid-batch",
                  left_observation_id: "obs-1",
                  right_observation_id: "obs-2",
                  supporting_span_ids: [span1.span_id, span2.span_id, bridgeSpan!.span_id],
                  epistemic_status: "structural_exact",
                  reason: "valid pair must survive"
                }
              ]
            }
          })
        );
        expect(isolatedBatchPage.task_delivery_receipt?.recoverable_observation_ids).toEqual(
          expect.arrayContaining(["obs-1", "obs-2"])
        );
        expect(isolatedBatchPage.task_delivery_receipt?.recoverable_observation_ids).not.toContain("obs-bad-span");
        expect(isolatedBatchPage.task_delivery_receipt?.observed_count_bounds).toMatchObject({ min: 2, max: 2 });

        const unknownEdgeEndpointCall = await client.callTool({
          name: "soul.recall",
          arguments: {
            ...baseRecallArgs,
            task_evidence: {
              mode: "select",
              contract: { objective: { kind: "exact_count" }, identity_sort: { kind: "entity" } },
              observation_proposals: [obsProposals[0]!],
              difference_proposals: [
                {
                  edge_id: "diff-unknown-id",
                  left_observation_id: "obs-1",
                  right_observation_id: "obs-never-submitted",
                  reason: "unknown endpoint IDs must still fail closed"
                }
              ]
            }
          }
        });
        expect(unknownEdgeEndpointCall.isError).toBe(true);

        // P1: An edge pairing a rejected proposal with an unknown ID must STILL fail with NOT_FOUND (not be silently dropped).
        const rejectedPlusUnknownEdge = await client.callTool({
          name: "soul.recall",
          arguments: {
            ...baseRecallArgs,
            task_evidence: {
              mode: "select",
              contract: { objective: { kind: "exact_count" }, identity_sort: { kind: "entity" } },
              observation_proposals: [
                obsProposals[0]!,
                {
                  observation_id: "obs-bad-span",
                  delivery_id: spansPage.delivery_id,
                  label: "R01",
                  mention_span_id: span1.span_id,
                  caller_quote: "mismatch quote never present in source"
                }
              ],
              difference_proposals: [
                {
                  edge_id: "diff-rejected-plus-unknown",
                  left_observation_id: "obs-bad-span",
                  right_observation_id: "obs-never-submitted",
                  reason: "rejected endpoint must not mask unknown endpoint"
                }
              ]
            }
          }
        });
        expect(rejectedPlusUnknownEdge.isError).toBe(true);
        const rejectedUnknownErr = JSON.parse((rejectedPlusUnknownEdge.content as Array<{ text: string }>)[0]!.text) as {
          error: { code: string };
        };
        expect(rejectedUnknownErr.error.code).toBe("NOT_FOUND");

        // P1: An edge pairing a rejected proposal with a foreign-session caller.observations entry must STILL fail closed (VALIDATION).
        setSessionId("foreign-attach-session");
        const rejectedPlusSmuggledEdge = await client.callTool({
          name: "soul.recall",
          arguments: {
            ...baseRecallArgs,
            task_evidence: {
              mode: "select",
              contract: { objective: { kind: "exact_count" }, identity_sort: { kind: "entity" } },
              observation_proposals: [
                {
                  observation_id: "obs-bad-span",
                  delivery_id: foreignRecall.delivery_id,
                  label: "R01",
                  mention_span_id: foreignSpan.span_id,
                  caller_quote: "mismatch quote never present in source"
                }
              ],
              observations: [
                {
                  observation_id: "smuggled-t2",
                  task_revision: "caller-task-1",
                  workspace_id: WS,
                  root_id: t2.target.root_id,
                  source_version: t2.target.source_version,
                  content_digest: t2.target.content_digest,
                  mention_span: {
                    span_id: bridgeSpan!.span_id,
                    workspace_id: WS,
                    root_id: t2.target.root_id,
                    source_version: t2.target.source_version,
                    content_digest: t2.target.content_digest,
                    rel_start: bridgeSpan!.rel_start,
                    rel_end: bridgeSpan!.rel_end,
                    abs_start: bridgeSpan!.abs_start,
                    abs_end: bridgeSpan!.abs_end,
                    kind: bridgeSpan!.kind,
                    text: bridgeSpan!.text
                  },
                  supporting_spans: [],
                  verbatim_text: bridgeSpan!.text,
                  observation_kind: "instance_mention",
                  compatibility_keys: [],
                  subject_match: "true",
                  category_match: "true",
                  realization_state: "realized_current",
                  temporal_reading: { kind: "undated" },
                  read_target: {
                    kind: "pinned_source",
                    workspace_id: WS,
                    root_id: t2.target.root_id,
                    source_version: t2.target.source_version,
                    content_digest: t2.target.content_digest
                  }
                }
              ],
              difference_proposals: [
                {
                  edge_id: "diff-rejected-plus-smuggled",
                  left_observation_id: "obs-bad-span",
                  right_observation_id: "smuggled-t2",
                  supporting_span_ids: [bridgeSpan!.span_id],
                  reason: "rejected endpoint must not mask foreign caller observation smuggling"
                }
              ]
            }
          }
        });
        expect(rejectedPlusSmuggledEdge.isError).toBe(true);
        const rejectedSmuggledErr = JSON.parse((rejectedPlusSmuggledEdge.content as Array<{ text: string }>)[0]!.text) as {
          error: { code: string };
        };
        expect(rejectedSmuggledErr.error.code).toBe("VALIDATION");

        // P1: A pruned edge with a valid delivered pin prefix but nonexistent _S9999 span suffix must STILL fail closed (VALIDATION).
        const fabricatedValidPinSpanId = foreignSpan.span_id.replace(/_S\d+$/, "_S9999");
        const prunedFabricatedSpanEdge = await client.callTool({
          name: "soul.recall",
          arguments: {
            ...baseRecallArgs,
            task_evidence: {
              mode: "select",
              contract: { objective: { kind: "exact_count" }, identity_sort: { kind: "entity" } },
              observation_proposals: [
                {
                  observation_id: "obs-bad-span",
                  delivery_id: foreignRecall.delivery_id,
                  label: "R01",
                  mention_span_id: foreignSpan.span_id,
                  caller_quote: "mismatch quote never present in source"
                },
                {
                  observation_id: "f-obs-2",
                  delivery_id: foreignRecall.delivery_id,
                  label: "R01",
                  mention_span_id: foreignSpan.span_id
                }
              ],
              difference_proposals: [
                {
                  edge_id: "diff-pruned-fabricated-span-id",
                  left_observation_id: "obs-bad-span",
                  right_observation_id: "f-obs-2",
                  supporting_span_ids: [fabricatedValidPinSpanId],
                  reason: "fabricated _S9999 span_id under a delivered pin must be rejected before pruning"
                }
              ]
            }
          }
        });
        expect(prunedFabricatedSpanEdge.isError).toBe(true);
        const prunedFabricatedErr = JSON.parse((prunedFabricatedSpanEdge.content as Array<{ text: string }>)[0]!.text) as {
          error: { code: string };
        };
        expect(prunedFabricatedErr.error.code).toBe("VALIDATION");

        // P1: caller.observations with valid temporal_reading.time_span succeeds, while forged span_id or forged time_span text fails closed (VALIDATION).
        const foreignTarget = (
          foreignSpan.text.includes("Alpha") ? t0 : foreignSpan.text.includes("Beta") ? t1 : t2
        ).target;
        const validMentionSpan = {
          span_id: foreignSpan.span_id,
          workspace_id: WS,
          root_id: foreignTarget.root_id,
          source_version: foreignTarget.source_version,
          content_digest: foreignTarget.content_digest,
          rel_start: foreignSpan.rel_start,
          rel_end: foreignSpan.rel_end,
          abs_start: foreignSpan.abs_start,
          abs_end: foreignSpan.abs_end,
          kind: foreignSpan.kind,
          text: foreignSpan.text
        };
        const baseCallerObs = {
          observation_id: "obs-caller-temporal-test",
          task_revision: "caller-task-1",
          workspace_id: WS,
          root_id: foreignTarget.root_id,
          source_version: foreignTarget.source_version,
          content_digest: foreignTarget.content_digest,
          mention_span: validMentionSpan,
          supporting_spans: [],
          verbatim_text: foreignSpan.text,
          observation_kind: "instance_mention" as const,
          compatibility_keys: [],
          subject_match: "true" as const,
          category_match: "true" as const,
          realization_state: "realized_current" as const,
          read_target: {
            kind: "pinned_source" as const,
            workspace_id: WS,
            root_id: foreignTarget.root_id,
            source_version: foreignTarget.source_version,
            content_digest: foreignTarget.content_digest
          }
        };
        const validTemporalTimeSpanPage = SoulRecallPassageResponseSchema.parse(
          await callToolJson(client, "soul.recall", {
            ...baseRecallArgs,
            task_evidence: {
              mode: "select",
              contract: { objective: { kind: "exact_count" }, identity_sort: { kind: "entity" } },
              observation_proposals: [
                {
                  observation_id: "f-obs-temporal-prop",
                  delivery_id: foreignRecall.delivery_id,
                  label: "R01",
                  mention_span_id: foreignSpan.span_id
                }
              ],
              observations: [
                {
                  ...baseCallerObs,
                  temporal_reading: {
                    kind: "interval",
                    start_iso: "2023-09-15T00:00:00.000Z",
                    end_iso: "2023-09-15T00:00:00.000Z",
                    time_span: validMentionSpan
                  }
                }
              ]
            }
          })
        );
        expect(validTemporalTimeSpanPage.task_delivery_receipt?.recoverable_observation_ids).toContain("obs-caller-temporal-test");

        for (const forgedTimeSpan of [
          { ...validMentionSpan, span_id: fabricatedValidPinSpanId },
          { ...validMentionSpan, text: "FORGED TEMPORAL QUOTE" }
        ]) {
          const forgedTemporalTimeSpanCall = await client.callTool({
            name: "soul.recall",
            arguments: {
              ...baseRecallArgs,
              task_evidence: {
                mode: "select",
                contract: { objective: { kind: "exact_count" }, identity_sort: { kind: "entity" } },
                observation_proposals: [
                  {
                    observation_id: "f-obs-temporal-prop",
                    delivery_id: foreignRecall.delivery_id,
                    label: "R01",
                    mention_span_id: foreignSpan.span_id
                  }
                ],
                observations: [
                  {
                    ...baseCallerObs,
                    observation_id: "obs-forged-temporal-span",
                    temporal_reading: {
                      kind: "interval",
                      start_iso: "2023-09-15T00:00:00.000Z",
                      end_iso: "2023-09-15T00:00:00.000Z",
                      time_span: forgedTimeSpan
                    }
                  }
                ]
              }
            }
          });
          expect(forgedTemporalTimeSpanCall.isError).toBe(true);
          const forgedTemporalErr = JSON.parse((forgedTemporalTimeSpanCall.content as Array<{ text: string }>)[0]!.text) as {
            error: { code: string };
          };
          expect(forgedTemporalErr.error.code).toBe("VALIDATION");
        }

        // G1: Daemon binds proposal.value_quote with verify_proposal_operands=true, rejecting hallucinated measure while admitting grounded sibling.
        const expectedAmount = foreignSpan.text.includes("120") ? 120 : 80;
        const operandMcpPage = SoulRecallPassageResponseSchema.parse(
          await callToolJson(client, "soul.recall", {
            ...baseRecallArgs,
            task_evidence: {
              mode: "select",
              contract: { objective: { kind: "exact_count" }, identity_sort: { kind: "entity" } },
              observation_proposals: [
                {
                  observation_id: "obs-bad-measure",
                  delivery_id: foreignRecall.delivery_id,
                  label: "R01",
                  mention_span_id: foreignSpan.span_id,
                  value_quote: String(expectedAmount),
                  measure: { value: 9999, unit: "EUR", kind: "extensive" }
                },
                {
                  observation_id: "obs-good-measure",
                  delivery_id: foreignRecall.delivery_id,
                  label: "R01",
                  mention_span_id: foreignSpan.span_id,
                  value_quote: String(expectedAmount),
                  measure: { value: expectedAmount, unit: "EUR", kind: "extensive" }
                }
              ]
            }
          })
        );
        expect(operandMcpPage.task_delivery_receipt?.recoverable_observation_ids).toEqual(["obs-good-measure"]);
      });
    });
  });
});
