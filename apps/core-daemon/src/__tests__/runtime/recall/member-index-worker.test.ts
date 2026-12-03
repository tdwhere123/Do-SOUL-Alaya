import { join } from "node:path";
import { afterAll, afterEach, expect, it, vi } from "vitest";
const isolation = await vi.hoisted(async () => {
  const { installProviderFreeBoundary } = await import("../../../../../../scripts/test-support/provider-free/provider-free-boundary.js");
  return installProviderFreeBoundary();
});
afterEach(() => { expect(isolation.violations).toEqual([]); vi.restoreAllMocks(); });
afterAll(() => isolation.restore());
import { RecallService, capableRecallConsumerDeclaration, fieldContractSha256 } from "@do-soul/alaya-core";
import { SoulMemorySearchResponseSchema, SoulOpenPointerResponseSchema, SoulRecallPassageResponseSchema } from "@do-soul/alaya-protocol";
import {
  SqliteEvidenceCapsuleRepo,
  SqliteFieldSourceRecordRepo,
  SqliteSourceRootRecallReader
} from "@do-soul/alaya-storage";
import { fixture as storageFixture } from "../../../../../../packages/storage/src/__tests__/repos/source-index/source-index-fixture.js";
import { publishMessages, publishStatement } from "../../../../../../packages/storage/src/__tests__/repos/source-index/source-template-fixture.js";
import { createDependencies } from "../../../../../../packages/core/src/__tests__/recall/recall-service-test-fixtures.js";
import { createDeps } from "../../mcp-memory/tool/mcp-memory-tool-handler-fixture.js";
import { createMcpMemoryToolHandler } from "../../../mcp-memory/tool/tool-handler.js";
import { MEMBER_INDEX_ROOTS, clipUtf8, renderMemberIndexWithAttribution } from "../../../runtime/recall-read-worker/member-index.js";
import { CLOCK, WS, withIndexedSources, SIMULATED_CONFIGURATION } from "./source-semantic-index-acquisition.test-support.js";

// More roots than the 16-root pool: the overflow is listed, never nominated.
const sources = Array.from({ length: 24 }, (_, index) => ({ id: `root-${String(index).padStart(2, "0")}`,
  message: `needle event ${index}: ${"detail ".repeat(index % 3 === 0 ? 60 : 3)}`.trim(),
  eventTime: `2020-01-${String(1 + (index % 28)).padStart(2, "0")}T00:00:00.000Z`, vector: [1, 0, 0] }))
  .map(source => ({ ...source, text: `user: ${source.message}\n` }));
const withStatement = (id: string) => Number(id.slice(-2)) % 2 === 0;

it("attributes only the source occurrences with visible bytes in a clipped directory line", () => {
  const environment = storageFixture();
  try {
    const long = "x".repeat(250);
    const short = "First message.";
    const second = "Second message.";
    const listing = vi.spyOn(environment.index, "readMemberListing");
    for (const first of [long, short]) {
      const published = publishMessages(environment, [{ role: "user", text: first }, { role: "assistant", text: second }],
        `directory-${first.length}`, WS, CLOCK, "project");
      const statement = publishStatement(environment, published, `first-${first.length}`);
      publishStatement(environment, published, `second-${first.length}`, 1);
      listing.mockClear();
      const result = renderMemberIndexWithAttribution(environment.index, {
        pool: [published.source], overflow: [], conditions: [], vectors: null, includeAttribution: true
      }, new Set(), 0);
      expect(listing).toHaveBeenCalledTimes(1);
      expect(result.lines[0]?.line).toBe(first === long ? "x".repeat(218) + "…" : `${short}; assistant said ${second}`);
      expect(result.attributionByLabel.R01).toEqual(first === long ? {
        status: "quoted", recorded_role: "user", opening_quote: expect.stringMatching(/^x+…$/u),
        start_byte: statement.bound.source_span[0], end_byte: statement.bound.source_span[1]
      } : { status: "unavailable" });
    }
  } finally {
    environment.database.close({ optimize: false });
  }
});

it("lists further members once on the first page through real SQLite, built Worker and MCP", async () => {
  await withIndexedSources(sources, async fixture => {
    const client = await fixture.openClient(), service = new RecallService({ ...createDependencies().dependencies,
      now: () => CLOCK, readSnapshot: client.readSnapshot, conditionalFieldPort: client.conditionalFieldPort,
      activeConstraintsPort: client.activeConstraintsPort });
    const handler = createMcpMemoryToolHandler({ ...createDeps(), now: () => CLOCK, recallService: service });
    const call = async (extra: object) => {
      const output = await handler.call({ toolName: "soul.recall", arguments: { ...capableRecallConsumerDeclaration(),
        query: "needle", max_results: 5, scope_class: "project", dimension: null, domain_tags: null,
        result_kind_view: "source_only", ...extra }, context: { workspaceId: WS, runId: "run-1",
        sessionId: "member-index-session", agentTarget: "codex" } });
      if (!output.ok) throw new Error(JSON.stringify(output.error));
      return SoulMemorySearchResponseSchema.parse(output.output);
    };
    const first = await call({});
    const root = (target: { kind: string; root_id?: string }) => target.kind === "source_evidence" ? target.root_id! : "memory";
    const delivered = first.index!.entries.map(entry => root(entry.target));
    const lines = first.member_index ?? [];
    const sourceOf = new Map(fixture.targets.map(target => [target.target.root_id, target.source_id]));
    expect(delivered.length + lines.length).toBe(Math.min(MEMBER_INDEX_ROOTS, sources.length));
    expect(lines.map(line => line.label)).toEqual(lines.map((_, i) => `R${String(delivered.length + i + 1).padStart(2, "0")}`));
    expect(new Set([...delivered, ...lines.map(line => line.root_id)]).size).toBe(delivered.length + lines.length);
    // Pool members first, then roots refused only by the nomination limit.
    const pool = lines.filter(line => line.in_pool).length;
    expect(delivered.length + pool).toBe(16);
    expect(lines.slice(0, pool).every(line => line.in_pool)).toBe(true);
    for (const line of lines) {
      const id = sourceOf.get(line.root_id)!, message = sources.find(source => source.id === id)!.message;
      expect(line.line).toBe(clipUtf8(message, 218));
      expect(line.producer).toBe(withStatement(id) ? "source-statements-v1" : "first-message");
      expect(line).not.toHaveProperty("statement_ids");
      expect(line.date).toBe(sources.find(source => source.id === id)!.eventTime.slice(0, 10));
      expect(line.source_target).toMatchObject({
        root_kind: "source_record",
        root_id: line.root_id
      });
      expect(line.source_target).not.toHaveProperty("workspace_id");
    }
    const overflowFirstMessage = lines.find(line => !line.in_pool && line.producer === "first-message");
    expect(overflowFirstMessage?.source_target).toBeDefined();
    const openHandler = createMcpMemoryToolHandler({
      ...createDeps(),
      now: () => CLOCK,
      fieldSource: new SqliteSourceRootRecallReader(
        new SqliteFieldSourceRecordRepo(fixture.database, fieldContractSha256),
        new SqliteEvidenceCapsuleRepo(fixture.database)
      )
    });
    const opened = await openHandler.call({
      toolName: "soul.open_pointer",
      arguments: { source_target: overflowFirstMessage!.source_target },
      context: { workspaceId: WS, runId: "run-1", sessionId: "member-index-session", agentTarget: "codex" }
    });
    expect(opened.ok).toBe(true);
    if (!opened.ok) throw new Error(JSON.stringify(opened.error));
    const parsedOpen = SoulOpenPointerResponseSchema.parse(opened.output);
    expect(parsedOpen.object_id).toBeUndefined();
    expect(parsedOpen.object_kind).toBe("source_evidence");
    expect(parsedOpen.content.content).toContain("needle event");
    expect(parsedOpen.content.span?.content_complete).toBe(true);
    expect(parsedOpen.content.text_disclosures).toBeDefined();
    expect(lines.some(line => line.line.endsWith("…"))).toBe(true);
    const next = await call({ continuation: first.index!.continuation });
    expect(next.member_index).toBeUndefined();
  }, { ...SIMULATED_CONFIGURATION, profile: { ...SIMULATED_CONFIGURATION.profile, max_input_tokens: 4096 } }, async directory => {
    const environment = storageFixture(join(directory, "alaya.db"));
    try {
      for (const source of sources) {
        const published = publishMessages(environment, [{ role: "user", text: source.message }], source.id, WS,
          source.eventTime, "project");
        if (withStatement(source.id)) publishStatement(environment, published, `statement-${source.id}`);
      }
    } finally { environment.database.close({ optimize: false }); }
  });
}, 60_000);

it("hydrates the widened passage pool within explicit and default delivery limits", async () => {
  const searchable = Array.from({ length: 34 }, (_, i) => ({
    id: `short-root-${i}`, text: `Needle event at station ${i}.`, eventTime: CLOCK, vector: [1, 0, 0]
  }));
  await withIndexedSources(searchable, async fixture => {
    const client = await fixture.openClient();
    const service = new RecallService({ ...createDependencies().dependencies, now: () => CLOCK,
      readSnapshot: client.readSnapshot, conditionalFieldPort: client.conditionalFieldPort,
      activeConstraintsPort: client.activeConstraintsPort });
    const handler = createMcpMemoryToolHandler({ ...createDeps(), now: () => CLOCK, recallService: service });
    const call = async (max_results?: number) => {
      const output = await handler.call({ toolName: "soul.recall", arguments: {
        ...capableRecallConsumerDeclaration(), query: "needle", scope_class: "project",
        response_view: "passage", result_kind_view: "source_only", ...(max_results === undefined ? {} : { max_results })
      }, context: { workspaceId: WS, runId: "run-1", sessionId: "passage-width", agentTarget: "codex" } });
      if (!output.ok) throw new Error(JSON.stringify(output.error));
      return SoulRecallPassageResponseSchema.parse(output.output);
    };

    const wide = await call(24);
    const expanded = await call(32);
    const defaulted = await call();
    expect(wide.items).toHaveLength(24);
    expect(expanded.items.length).toBeGreaterThan(24);
    expect(expanded.items.length).toBeLessThanOrEqual(32);
    expect(defaulted.items).toHaveLength(10);
    const fragments = (item: (typeof wide.items)[number]) => item.kind === "source_passage" ? item.fragments : undefined;
    expect(expanded.items.slice(0, 24).map(fragments)).toEqual(wide.items.map(fragments));
    for (const page of [wide, expanded, defaulted]) {
      const directory = page.directory ?? [];
      expect(directory.filter(entry => entry.in_pool)).toHaveLength(32 - page.items.length);
      expect(directory.filter(entry => !entry.in_pool)).toHaveLength(0);
      expect(page.items.length + directory.length).toBe(32);
    }
  });

  const mediumSources = Array.from({ length: 12 }, (_, i) => ({
    id: `medium-root-${i}`,
    text: `Needle event at station ${i}: ${"detail ".repeat(65).trim()}.`,
    eventTime: CLOCK,
    vector: [1, 0, 0]
  }));
  await withIndexedSources(mediumSources, async fixture => {
    const client = await fixture.openClient();
    const service = new RecallService({ ...createDependencies().dependencies, now: () => CLOCK,
      readSnapshot: client.readSnapshot, conditionalFieldPort: client.conditionalFieldPort,
      activeConstraintsPort: client.activeConstraintsPort });
    const recallSpy = vi.spyOn(service, "recall");
    const handler = createMcpMemoryToolHandler({ ...createDeps(), now: () => CLOCK, recallService: service });
    const output = await handler.call({ toolName: "soul.recall", arguments: {
      ...capableRecallConsumerDeclaration(), query: "needle", scope_class: "project",
      response_view: "passage", result_kind_view: "source_only"
    }, context: { workspaceId: WS, runId: "run-1", sessionId: "passage-budget-default", agentTarget: "codex" } });
    if (!output.ok) throw new Error(JSON.stringify(output.error));
    const parsed = SoulRecallPassageResponseSchema.parse(output.output);
    expect(recallSpy.mock.calls[0]?.[0]?.policyOverride?.fine_assessment.budgets).toMatchObject({
      max_entries: 10,
      max_total_tokens: 6_000
    });
    expect(parsed.items).toHaveLength(10);
    const deliveredBytes = parsed.items.reduce(
      (sum, item) => sum + (item.kind === "source_passage"
        ? item.fragments.reduce((fragSum, frag) => fragSum + Buffer.byteLength(frag.text, "utf8"), 0)
        : 0),
      0
    );
    expect(deliveredBytes).toBeGreaterThan(3_000);
    expect(parsed.items.every(item => item.kind === "source_passage" && item.coverage.next_offset === null)).toBe(true);
  });
}, 60_000);

it("binds passage continuity to actual rendered row labels across governed items and preserves continuity on continuation pages", async () => {
  const { createHash } = await import("node:crypto");
  const { MemoryDimension } = await import("@do-soul/alaya-protocol");
  const { EventPublisher, RelationAssertionService } = await import("@do-soul/alaya-core");
  const { SqliteEventLogRepo, SqliteMemoryEntryRepo, SqliteRelationAssertionRepo } = await import("@do-soul/alaya-storage");
  const { createMemory } = await import("../../mcp-memory/tool/mcp-memory-tool-handler-fixture.js");
  const { materializeWorkspaceSessionStructuralRelations } = await import("../../../runtime/garden-wiring/session-structural-relations.js");
  const { runConditionalFieldWorkerRecall } = await import("../../../runtime/recall-read-worker/observer-operations.js");
  const { createRecallReadWorkerRuntime } = await import("../../../runtime/recall-read-worker/runtime.js");

  const sessionSources = [
    { id: "host-session:conv-s:0", text: "needle alpha turn zero", eventTime: "2020-01-01T00:00:00.000Z", vector: [1, 0, 0] },
    { id: "host-session:conv-s:1", text: "needle alpha turn one", eventTime: "2020-01-01T00:01:00.000Z", vector: [1, 0, 0] },
    { id: "host-session:conv-s:2", text: "needle alpha turn two", eventTime: "2020-01-01T00:02:00.000Z", vector: [1, 0, 0] }
  ];

  await withIndexedSources(sessionSources, async (fixture) => {
    const eventLogRepo = new SqliteEventLogRepo(fixture.database);
    const memId = "70a0b18b-5f8b-4fd2-a1b0-97ce48113fca";
    await eventLogRepo.append({
      event_type: "soul.memory.created",
      entity_type: "memory_entry",
      entity_id: memId,
      workspace_id: WS,
      run_id: "run-1",
      caused_by: "test",
      payload_json: { object_id: memId }
    });
    const memRepo = new SqliteMemoryEntryRepo(fixture.database);
    await memRepo.create(createMemory({
      object_id: memId,
      workspace_id: WS,
      run_id: "run-1",
      scope_class: "project",
      dimension: MemoryDimension.FACT,
      content: "needle alpha governed summary",
      created_at: CLOCK,
      updated_at: CLOCK
    }));
    const rootBySourceId = new Map(fixture.targets.map((t) => [t.source_id, t.target.root_id]));
    const insertMsg = fixture.database.connection.prepare(
      `INSERT INTO host_session_messages (workspace_id, container_key, message_id, position, container_scope, container_id, role, completeness, fidelity, host_reported_at, content_digest, run_id, producer, admitted_at, pending_body, round_index, round_root_id)
       VALUES (?, 'conv-s', ?, ?, 'session', 'conv-s', 'user', 'complete', 'original_bytes', ?, ?, 'run-cf', 'test', ?, NULL, ?, ?)`
    );
    for (const [idx, src] of sessionSources.entries()) {
      const digest = createHash("sha256").update(src.text, "utf8").digest("hex");
      insertMsg.run(WS, src.id, idx, src.eventTime, digest, CLOCK, idx, rootBySourceId.get(src.id)!);
    }
    const eventPublisher = new EventPublisher({
      eventLogRepo,
      runtimeNotifier: { notify: async () => undefined, notifyEntry: async () => undefined },
      runHotStateService: { apply: () => undefined }
    });
    const assertionService = new RelationAssertionService({
      repo: new SqliteRelationAssertionRepo(fixture.database),
      eventPublisher,
      eventHistory: eventLogRepo
    });
    await materializeWorkspaceSessionStructuralRelations({
      database: fixture.database,
      assertionService,
      workspaceId: WS,
      admittedAt: CLOCK
    });

    const runtime = createRecallReadWorkerRuntime(fixture.database);
    const mixedPayload = {
      workspace_id: WS,
      query_text: "needle alpha",
      prepared_query: await fixture.prepareQuery({
        navigation: "needle alpha",
        signal: new AbortController().signal,
        remainingMs: () => 60_000
      }),
      snapshot_id: `sha256:${"c".repeat(64)}`,
      interpretation_clock: CLOCK,
      as_of: CLOCK,
      expires_at: "2099-01-01T00:00:00.000Z",
      budget: {
        schema_version: 1 as const,
        work_units: 20_000,
        memory_bytes: 16 * 1024 * 1024,
        page_budget: 2,
        finalization_reserve: 2_000,
        min_envelope: 256
      },
      authorized_scopes: { mode: "named" as const, scopes: ["project" as const] },
      enumeration_policy: "native_query" as const,
      result_kind_view: "mixed" as const,
      response_view: "passage" as const,
      protocol_version: 1 as const,
      supports_source_evidence: true as const,
      delivery_budget: { max_total_tokens: 4_000, max_encoded_bytes: 200_000 }
    };
    const page1 = runConditionalFieldWorkerRecall(runtime, mixedPayload);
    const hasGoverned = page1.index.entries.some((entry) => entry.target.kind !== "source_evidence");
    expect(hasGoverned).toBe(true);
    const sourcePositions1 = page1.index.entries
      .map((entry, idx) => ({ entry, label: `R${String(idx + 1).padStart(2, "0")}` }))
      .filter((x) => x.entry.target.kind === "source_evidence");
    expect(sourcePositions1.length).toBeGreaterThan(0);
    for (const sp of sourcePositions1) {
      expect(page1.continuity_by_label?.[sp.label]).toBeDefined();
    }
    if (page1.index.entries[0]?.target.kind !== "source_evidence") {
      expect(page1.continuity_by_label?.R01).toBeUndefined();
      expect(sourcePositions1[0]!.label).not.toBe("R01");
    }

    // Also verify end-to-end through built Worker + RecallService + MCP passage projection across Page 1 (mixed) and Page 2 (continuation)
    const client = await fixture.openClient();
    const service = new RecallService({
      ...createDependencies().dependencies,
      now: () => CLOCK,
      readSnapshot: client.readSnapshot,
      conditionalFieldPort: client.conditionalFieldPort,
      activeConstraintsPort: client.activeConstraintsPort
    });
    const handler = createMcpMemoryToolHandler({ ...createDeps(), now: () => CLOCK, recallService: service });
    const callPassage = async (extra: Record<string, unknown>) => {
      const out = await handler.call({
        toolName: "soul.recall",
        arguments: {
          ...capableRecallConsumerDeclaration(),
          query: "needle alpha",
          max_results: 2,
          scope_class: "project",
          result_kind_view: "mixed",
          response_view: "passage",
          ...extra
        },
        context: { workspaceId: WS, runId: "run-1", sessionId: "mixed-cont-session", agentTarget: "codex" }
      });
      if (!out.ok) throw new Error(JSON.stringify(out.error));
      return SoulRecallPassageResponseSchema.parse(out.output);
    };

    const mcpPage1 = await callPassage({});
    const mcpSource1 = mcpPage1.items.filter((item) => item.kind === "source_passage");
    expect(mcpPage1.items.some((item) => item.kind !== "source_passage")).toBe(true);
    expect(mcpSource1.length).toBeGreaterThan(0);
    for (const item of mcpSource1) {
      expect(item.continuity).toBeDefined();
      expect(item.continuity?.has_prev_turn === true || item.continuity?.has_next_turn === true).toBe(true);
    }
    expect(mcpPage1.continuation).not.toBeNull();

    const mcpPage2 = await callPassage({ continuation: mcpPage1.continuation });
    const mcpSource2 = mcpPage2.items.filter((item) => item.kind === "source_passage");
    expect(mcpSource2.length).toBeGreaterThan(0);
    for (const item of mcpSource2) {
      expect(item.continuity).toBeDefined();
      expect(item.continuity?.has_prev_turn === true || item.continuity?.has_next_turn === true).toBe(true);
    }
  });
}, 60_000);
