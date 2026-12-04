import { PassThrough } from "node:stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { expect } from "vitest";
import { sourceRecallTarget, type SourceEvidenceTarget } from "@do-soul/alaya-protocol";
import {
  EventPublisher,
  RecallService,
  RelationAssertionService,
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
import { createDependencies } from "../../../../../packages/core/src/__tests__/recall/recall-service-test-fixtures.js";
import { runAlayaMcpStdioServer } from "../../mcp/server/mcp-server.js";
import { createMcpMemoryToolHandler } from "../../mcp-memory/tool/tool-handler.js";
import { materializeWorkspaceSessionStructuralRelations } from "../../runtime/garden-wiring/session-structural-relations.js";
import { createDeps } from "../mcp-memory/tool/mcp-memory-tool-handler-fixture.js";
import { CLOCK, WS, digest, withIndexedSources, type IndexedSource } from "../runtime/recall/source-semantic-index-acquisition.test-support.js";

export async function withSessionPointerStdio(
  sessions: readonly (readonly IndexedSource[])[],
  check: (fixture: Readonly<{
    output: (name: string, args: Record<string, unknown>) => Promise<unknown>;
    targets: readonly SourceEvidenceTarget[];
    admitSessionRounds: () => Promise<readonly SourceEvidenceTarget[]>;
    client: Client;
  }>) => Promise<void>,
  initialSources?: readonly IndexedSource[]
) {
  const sources = sessions.flat();
  await withIndexedSources(initialSources ?? sources, async (fixture) => {
    const { database } = fixture;
    const records = new SqliteFieldSourceRecordRepo(database, fieldContractSha256);
    const eventLogRepo = new SqliteEventLogRepo(database);
    const assertionService = new RelationAssertionService({
      repo: new SqliteRelationAssertionRepo(database),
      eventPublisher: new EventPublisher({
        eventLogRepo,
        runtimeNotifier: { notify: async () => undefined, notifyEntry: async () => undefined },
        runHotStateService: { apply: () => undefined }
      }),
      eventHistory: eventLogRepo
    });
    const insertMessage = database.connection.prepare(`
      INSERT INTO host_session_messages (workspace_id, container_key, message_id, position, container_scope,
        container_id, role, completeness, fidelity, host_reported_at, content_digest, run_id, producer,
        admitted_at, pending_body, round_index, round_root_id)
      VALUES (?, ?, ?, ?, 'session', ?, 'user', 'complete',
        'original_bytes', ?, ?, 'run-1', 'test', ?, NULL, ?, ?)
    `);
    const admitSessionRounds = async () => {
      const targets = [];
      for (const [sessionIndex, turns] of sessions.entries()) {
        const container = `pointer-session-${sessionIndex}`;
        for (const [index, source] of turns.entries()) {
          let record = records.findCurrent(WS, source.id);
          if (record === null) {
            await fixture.admit(source);
            record = records.findCurrent(WS, source.id);
          }
          if (record === null) throw new Error(`Missing admitted source ${source.id}`);
          targets.push(sourceRecallTarget({
            workspace_id: WS, root_kind: "source_record", root_id: record.record_id,
            source_version: record.source_version, content_digest: record.content_digest,
            evidence_object_id: record.evidence_object_id
          }));
          insertMessage.run(WS, container, source.id, index, container, source.eventTime ?? null,
            digest(source.text).slice(7), CLOCK, index, record.record_id);
        }
      }
      await materializeWorkspaceSessionStructuralRelations({ database, assertionService, workspaceId: WS, useSourceRecordedTime: true });
      return targets;
    };
    const targets = initialSources === undefined ? await admitSessionRounds() : [];
    const worker = await fixture.openClient();
    const handler = createMcpMemoryToolHandler({
      ...createDeps(),
      now: () => CLOCK,
      fieldSource: new SqliteSourceRootRecallReader(records,
        new SqliteEvidenceCapsuleRepo(database), new SqliteRelationRecallReader(database)),
      recallService: new RecallService({
        ...createDependencies().dependencies,
        now: () => CLOCK,
        readSnapshot: worker.readSnapshot,
        conditionalFieldPort: worker.conditionalFieldPort,
        activeConstraintsPort: worker.activeConstraintsPort
      })
    });

    const stdin = new PassThrough(), stdout = new PassThrough();
    const server = await runAlayaMcpStdioServer({
      memoryToolHandler: handler, stdin, stdout,
      contextProvider: () => ({ workspaceId: WS, runId: null, agentTarget: "codex", sessionId: "session-pointer" })
    });
    const client = new Client({ name: "session-pointer", version: "test" }, { capabilities: {} });
    try {
      await client.connect(new StdioServerTransport(stdout, stdin));
      const output = async (name: string, args: Record<string, unknown>) => {
        const result = await client.callTool({ name, arguments: args });
        expect(result.isError, JSON.stringify(result.structuredContent)).toBeUndefined();
        const structured = result.structuredContent;
        if (structured === null || typeof structured !== "object" || !("output" in structured)) throw new Error("Missing MCP output");
        return structured.output;
      };
      await check({ output, targets, client, admitSessionRounds });
    } finally {
      await client.close();
      await server.close();
    }
  });
}
