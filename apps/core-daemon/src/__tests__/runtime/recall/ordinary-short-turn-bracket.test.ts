import { afterAll, expect, it } from "vitest";
import { installProviderFreeBoundary } from "../../../../../../scripts/test-support/provider-free/provider-free-boundary.js";

const boundary = installProviderFreeBoundary();
const { EventPublisher, RecallService, RelationAssertionService, capableRecallConsumerDeclaration } = await import("@do-soul/alaya-core");
const { SqliteEventLogRepo, SqliteRelationAssertionRepo } = await import("@do-soul/alaya-storage");
const { SoulRecallPassageResponseSchema } = await import("@do-soul/alaya-protocol");
const { createDependencies } = await import("../../../../../../packages/core/src/__tests__/recall/recall-service-test-fixtures.js");
const { createMcpMemoryToolHandler } = await import("../../../mcp-memory/tool/tool-handler.js");
const { callAlayaMcpMemoryTool } = await import("../../../mcp/server/mcp-server.js");
const { materializeWorkspaceSessionStructuralRelations } = await import("../../../runtime/garden-wiring/session-structural-relations.js");
const { createDeps } = await import("../../mcp-memory/tool/mcp-memory-tool-handler-fixture.js");
const { withIndexedSources, CLOCK, WS, digest } = await import("./source-semantic-index-acquisition.test-support.js");

afterAll(() => { expect(boundary.violations).toEqual([]); boundary.restore(); });

it("fits one verified bracketed turn after the protected head and leaves an unrelated neighbor out", async () => {
  const sources = [
    { id: "before", text: "Lantern Archive opening", vector: [1, 0, 0] as const },
    { id: "between", text: "Brief unindexed middle answer", vector: [-1, 0, 0] as const, indexed: false as const },
    { id: "after", text: "Lantern Archive conclusion", vector: [1, 0, 0] as const },
    { id: "outside", text: "Brief later turn", vector: [-1, 0, 0] as const, indexed: false as const },
    ...Array.from({ length: 10 }, (_, i) => ({
      id: `unrelated-${i}`, text: `Other records from the Lantern Archive collection, entry ${i}.`, vector: [0, 1, 0] as const
    }))
  ].map(source => ({ ...source, eventTime: "2026-09-17T00:00:00.000Z" }));
  await withIndexedSources(sources, async fixture => {
    const { database } = fixture;
    const roots = new Map(fixture.targets.map(row => [row.source_id, row.target.root_id]));
    const currentRoot = database.connection.prepare("SELECT record_id FROM source_records WHERE workspace_id=? AND source_id=?");
    const insert = database.connection.prepare(
      `INSERT INTO host_session_messages (workspace_id, container_key, message_id, position, container_scope,
        container_id, role, completeness, fidelity, host_reported_at, content_digest, run_id, producer,
        admitted_at, pending_body, round_index, round_root_id)
       VALUES (?, 'archive-session', ?, ?, 'session', 'archive', 'user', 'complete', 'original_bytes', ?, ?,
        'run-cf', 'test', ?, NULL, ?, ?)`
    );
    for (const [index, source] of sources.slice(0, 4).entries()) {
      const missing = currentRoot.get(WS, source.id) as { record_id: string };
      insert.run(WS, source.id, index, source.eventTime, digest(source.text).slice(7), CLOCK, index,
        roots.get(source.id) ?? missing.record_id);
    }
    const eventLog = new SqliteEventLogRepo(database);
    const assertionService = new RelationAssertionService({
      repo: new SqliteRelationAssertionRepo(database), eventHistory: eventLog,
      eventPublisher: new EventPublisher({ eventLogRepo: eventLog, runtimeNotifier: {
        notify: async () => undefined, notifyEntry: async () => undefined
      }, runHotStateService: { apply: () => undefined } })
    });
    await materializeWorkspaceSessionStructuralRelations({
      database, assertionService, workspaceId: WS, useSourceRecordedTime: true
    });

    const client = await fixture.openClient();
    const recallService = new RecallService({ ...createDependencies().dependencies, now: () => CLOCK,
      readSnapshot: client.readSnapshot, conditionalFieldPort: client.conditionalFieldPort, activeConstraintsPort: client.activeConstraintsPort });
    const handler = createMcpMemoryToolHandler({ ...createDeps(), now: () => CLOCK, recallService });
    const options = { memoryToolHandler: handler, contextProvider: () => ({
      workspaceId: WS, runId: null, agentTarget: "codex", sessionId: "short-turn-bracket"
    }) };
    const recall = async (max_results: number) => {
      const result = await callAlayaMcpMemoryTool(options, "soul.recall", {
        ...capableRecallConsumerDeclaration(), query: "Lantern Archive", scope_class: "project",
        dimension: null, domain_tags: null, result_kind_view: "source_only", response_view: "passage", max_results
      });
      expect(result.isError).toBeUndefined();
      return SoulRecallPassageResponseSchema.parse((result.structuredContent as { output: unknown }).output);
    };
    const five = await recall(5);
    const six = await recall(6);
    const content = (response: typeof six) => response.items.map(item =>
      item.kind === "source_passage" ? item.fragments.map(fragment => fragment.text).join("") : "");
    expect(content(six).slice(0, 5)).toEqual(content(five));
    expect(content(six)[5]).toBe(sources[1]!.text);
    expect(content(six)).not.toContain(sources[3]!.text);
  });
}, 30_000);
