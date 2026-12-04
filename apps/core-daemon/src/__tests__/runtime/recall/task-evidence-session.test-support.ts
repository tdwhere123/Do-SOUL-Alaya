import { EventPublisher, RelationAssertionService, fieldContractSha256 } from "@do-soul/alaya-core";
import { SqliteEventLogRepo, SqliteFieldSourceRecordRepo, SqliteRelationAssertionRepo, type StorageDatabase } from "@do-soul/alaya-storage";
import { materializeWorkspaceSessionStructuralRelations } from "../../../runtime/garden-wiring/session-structural-relations.js";
import { CLOCK, WS } from "./source-semantic-index-acquisition.test-support.js";

export async function linkFixtureSessionTurns(database: StorageDatabase, sessionId: string, sourceIds: readonly string[]) {
  const sources = new SqliteFieldSourceRecordRepo(database, fieldContractSha256).listByWorkspace(WS);
  const turns = sourceIds.map((sourceId) => sources.find(({ source_id }) => source_id === sourceId)!);
  const insertMessage = database.connection.prepare(
    `INSERT INTO host_session_messages (workspace_id, container_key, message_id, position, container_scope, container_id, role, completeness, fidelity, host_reported_at, content_digest, run_id, producer, admitted_at, pending_body, round_index, round_root_id)
     VALUES (?, ?, ?, ?, 'session', ?, 'user', 'complete', 'original_bytes', ?, ?, 'run-split', 'test', ?, NULL, ?, ?)`
  );
  const insertRound = database.connection.prepare(
    `INSERT INTO host_session_rounds (workspace_id, container_key, round_index, root_id, state) VALUES (?, ?, ?, ?, 'done')`
  );
  for (const [index, turn] of turns.entries()) {
    insertMessage.run(WS, sessionId, `${sessionId}-${index}`, index, sessionId, turn.event_time ?? CLOCK,
      turn.content_digest, CLOCK, index, turn.record_id);
    insertRound.run(WS, sessionId, index, turn.record_id);
  }
  const eventLogRepo = new SqliteEventLogRepo(database);
  const assertionService = new RelationAssertionService({
    repo: new SqliteRelationAssertionRepo(database),
    eventPublisher: new EventPublisher({
      eventLogRepo, runtimeNotifier: { notify: async () => undefined, notifyEntry: async () => undefined },
      runHotStateService: { apply: () => undefined }
    }),
    eventHistory: eventLogRepo
  });
  await materializeWorkspaceSessionStructuralRelations({ database, assertionService, workspaceId: WS, admittedAt: CLOCK });
  return turns;
}
