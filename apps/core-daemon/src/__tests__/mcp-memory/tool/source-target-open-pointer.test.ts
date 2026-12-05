import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { EventPublisher, RelationAssertionService, fieldContractSha256 } from "@do-soul/alaya-core";
import {
  SoulOpenPointerResponseSchema,
  UNKNOWN_UTTERANCE_ATTRIBUTION,
  hashContentDigest,
  hashLabeledIdentity,
  hashSourceRecordId,
  sourceDisclosure
} from "@do-soul/alaya-protocol";
import {
  SqliteEventLogRepo,
  SqliteEvidenceCapsuleRepo,
  SqliteFieldEraseBarrierRepo,
  SqliteFieldSourceRecordRepo,
  SqliteRelationAssertionRepo,
  SqliteRelationRecallReader,
  SqliteSourceRootRecallReader,
  initDatabase,
  type StorageDatabase
} from "@do-soul/alaya-storage";
import { materializeWorkspaceSessionStructuralRelations } from "../../../runtime/garden-wiring/session-structural-relations.js";
import { createMcpMemoryToolHandler } from "../../../mcp-memory/tool/tool-handler.js";
import { createDeps } from "./mcp-memory-tool-handler-fixture.js";

const WORKSPACE_A = "ws-source-open-a";
const WORKSPACE_B = "ws-source-open-b";
const CLOCK = "2026-09-10T00:00:00.000Z";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

function setupDb() {
  const dir = mkdtempSync(join(tmpdir(), "alaya-open-source-target-"));
  const db: StorageDatabase = initDatabase({ filename: join(dir, "alaya.db") });
  cleanups.push(() => {
    db.close({ optimize: false });
    rmSync(dir, { recursive: true, force: true });
  });
  for (const ws of [WORKSPACE_A, WORKSPACE_B]) {
    db.connection
      .prepare(
        `INSERT INTO workspaces (workspace_id, name, root_path, workspace_kind, default_engine_binding, workspace_state, created_at, archived_at, default_engine_class)
         VALUES (?, ?, ?, 'local', 'native', 'active', ?, NULL, 'coding_engine')`
      )
      .run(ws, ws, dir, CLOCK);
  }
  const records = new SqliteFieldSourceRecordRepo(db, fieldContractSha256);
  const capsules = new SqliteEvidenceCapsuleRepo(db);
  const erase = new SqliteFieldEraseBarrierRepo(db, fieldContractSha256);
  const relations = new SqliteRelationRecallReader(db);
  const fieldSource = new SqliteSourceRootRecallReader(records, capsules, relations);
  const eventLogRepo = new SqliteEventLogRepo(db);
  const eventPublisher = new EventPublisher({
    eventLogRepo,
    runtimeNotifier: { notify: async () => undefined, notifyEntry: async () => undefined },
    runHotStateService: { apply: () => undefined }
  });
  const assertionService = new RelationAssertionService({
    repo: new SqliteRelationAssertionRepo(db),
    eventPublisher,
    eventHistory: eventLogRepo
  });
  const handler = createMcpMemoryToolHandler({
    ...createDeps(),
    now: () => CLOCK,
    fieldSource
  });
  return { db, records, erase, fieldSource, eventLogRepo, assertionService, handler };
}

function insertSourceRecord(
  records: SqliteFieldSourceRecordRepo,
  workspaceId: string,
  sourceId: string,
  version: string,
  recordedAt: string,
  body: string,
  scopeClass: "project" | "global_domain" | "global_core" = "project"
) {
  const digest = hashContentDigest(body, fieldContractSha256);
  return records.insert({
    record_id: hashSourceRecordId({
      source_id: sourceId,
      source_version: version,
      content_digest: digest
    }, fieldContractSha256),
    workspace_id: workspaceId,
    source_id: sourceId,
    source_version: version,
    content_digest: digest,
    evidence_object_id: null,
    recorded_at: recordedAt,
    event_time: recordedAt,
    valid_from: recordedAt,
    valid_to: null,
    operator_id: "op-1",
    speaker: "user",
    scope_class: scopeClass,
    attribution_context: UNKNOWN_UTTERANCE_ATTRIBUTION,
    source_body: body
  });
}

describe("soul.open_pointer source_target boundary", () => {
  it("supports bounded UTF-8 continuation across chunks without minting an object_id", async () => {
    const { records, handler } = setupDb();
    const longBody = "😀".repeat(2500);
    const record = insertSourceRecord(records, WORKSPACE_A, "sess-long", "v1", CLOCK, longBody);
    const target = {
      root_kind: "source_record" as const,
      root_id: record.record_id,
      source_version: record.source_version,
      content_digest: record.content_digest,
      evidence_object_id: null
    };
    const ctx = { workspaceId: WORKSPACE_A, runId: "run-1", agentTarget: "codex", sessionId: "s-1" };

    const first = await handler.call({
      toolName: "soul.open_pointer",
      arguments: { source_target: target, start_offset: 0, byte_budget: 2048 },
      context: ctx
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const firstParsed = SoulOpenPointerResponseSchema.parse(first.output);
    expect(firstParsed.object_id).toBeUndefined();
    expect(firstParsed.content.source_time).toEqual({ kind: "known", at: CLOCK });
    expect(firstParsed.content.source_time).toEqual(sourceDisclosure(firstParsed.content.source_disclosure!).source_time);
    expect(Buffer.byteLength(firstParsed.content.content ?? "", "utf8")).toBeLessThanOrEqual(2048);
    expect(firstParsed.content.span?.content_complete).toBe(false);

    const nextOffset = firstParsed.content.span!.content_end;
    const second = await handler.call({
      toolName: "soul.open_pointer",
      arguments: { object_id: target.root_id, source_target: { ...target, kind: "source_evidence" }, start_offset: nextOffset, byte_budget: 65536 },
      context: ctx
    });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    const secondParsed = SoulOpenPointerResponseSchema.parse(second.output);
    expect(secondParsed.object_id).toBeUndefined();
    expect(secondParsed.content.span?.content_start).toBe(nextOffset);
    expect(secondParsed.content.span?.content_end).toBeGreaterThan(nextOffset);
    const conflictingIds = await handler.call({
      toolName: "soul.open_pointer",
      arguments: { object_id: "mem-different", source_target: target },
      context: ctx
    });
    expect(conflictingIds).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
  });

  it("denies foreign-workspace reads, rejects caller workspace_id, refuses non-current and erased roots", async () => {
    const { records, erase, handler } = setupDb();
    const oldRecord = insertSourceRecord(records, WORKSPACE_A, "sess-rev", "v1", "2026-09-01T00:00:00.000Z", "old body");
    const currentRecord = insertSourceRecord(records, WORKSPACE_A, "sess-rev", "v2", CLOCK, "current body");

    const oldTarget = {
      root_kind: "source_record" as const,
      root_id: oldRecord.record_id,
      source_version: oldRecord.source_version,
      content_digest: oldRecord.content_digest,
      evidence_object_id: null
    };
    const currentTarget = {
      root_kind: "source_record" as const,
      root_id: currentRecord.record_id,
      source_version: currentRecord.source_version,
      content_digest: currentRecord.content_digest,
      evidence_object_id: null
    };

    const foreignDenied = await handler.call({
      toolName: "soul.open_pointer",
      arguments: { source_target: currentTarget },
      context: { workspaceId: WORKSPACE_B, runId: "run-b", agentTarget: "codex", sessionId: "s-b" }
    });
    expect(foreignDenied).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });

    for (const invalid of [{ workspace_id: WORKSPACE_A }, { span: {} }, { kind: "memory_entry" }]) {
      const rejected = await handler.call({
        toolName: "soul.open_pointer",
        arguments: { source_target: { ...currentTarget, kind: "source_evidence", ...invalid } },
        context: { workspaceId: WORKSPACE_B, runId: "run-b", agentTarget: "codex", sessionId: "s-b" }
      });
      expect(rejected).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    }

    const ctxA = { workspaceId: WORKSPACE_A, runId: "run-a", agentTarget: "codex", sessionId: "s-a" };
    const staleDenied = await handler.call({
      toolName: "soul.open_pointer",
      arguments: { source_target: oldTarget },
      context: ctxA
    });
    expect(staleDenied).toMatchObject({ ok: false, error: { code: "CONFLICT" } });

    const digestMismatch = await handler.call({
      toolName: "soul.open_pointer",
      arguments: { source_target: { ...currentTarget, content_digest: `sha256:${"0".repeat(64)}` } },
      context: ctxA
    });
    expect(digestMismatch).toMatchObject({ ok: false, error: { code: "CONFLICT" } });

    erase.apply({
      identity: hashLabeledIdentity("erase_barrier", [WORKSPACE_A, "source_record", currentRecord.record_id, ""], fieldContractSha256),
      barrier_id: "erase-source-target-test",
      workspace_id: WORKSPACE_A,
      generation_id: null,
      subject_kind: "source_record",
      subject_id: currentRecord.record_id,
      erased_at: CLOCK
    });
    const postErase = await handler.call({
      toolName: "soul.open_pointer",
      arguments: { source_target: currentTarget },
      context: ctxA
    });
    expect(postErase).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
  });

  it("reads bounded adjacent_turns with asOf, erase-barrier, workspace, and validation guards", async () => {
    const { db, records, erase, fieldSource, eventLogRepo, assertionService, handler } = setupDb();
    const times = [
      "2026-09-01T10:00:00.000Z",
      "2026-09-02T10:00:00.000Z",
      "2026-09-03T10:00:00.000Z",
      "2026-09-04T10:00:00.000Z",
      "2026-09-05T10:00:00.000Z"
    ] as const;
    const bodies = [
      "Round 0 earliest session prompt",
      "Round 1 preceding context",
      "Round 2 anchor turn",
      "Round 3 succeeding answer",
      "Round 4 furthest follow-up"
    ] as const;
    const inserted = await Promise.all(
      times.map(async (ts, index) => {
        const rec = insertSourceRecord(records, WORKSPACE_A, `sess-adj:r${index}`, "v1", ts, bodies[index]!);
        await eventLogRepo.append({
          event_type: "soul.field.source_record.admitted",
          entity_type: "source_record",
          entity_id: rec.record_id,
          workspace_id: WORKSPACE_A,
          run_id: "run-adj",
          caused_by: "test",
          payload_json: {
            record_id: rec.record_id,
            source_id: rec.source_id,
            source_version: rec.source_version,
            content_digest: rec.content_digest,
            recorded_at: ts,
            event_time: ts
          }
        });
        db.connection
          .prepare(
            `INSERT INTO host_session_messages (workspace_id, container_key, message_id, position, container_scope, container_id, role, completeness, fidelity, host_reported_at, content_digest, run_id, producer, admitted_at, pending_body, round_index, round_root_id)
             VALUES (?, 'sess-adj', ?, ?, 'session', 'sess-adj', 'user', 'complete', 'original_bytes', ?, ?, 'run-adj', 'test', ?, NULL, ?, ?)`
          )
          .run(WORKSPACE_A, `msg-${index}`, index, ts, rec.content_digest.replace(/^sha256:/u, ""), ts, index, rec.record_id);
        return rec;
      })
    );

    await materializeWorkspaceSessionStructuralRelations({
      database: db,
      assertionService,
      workspaceId: WORKSPACE_A,
      useSourceRecordedTime: true
    });

    // Also link a foreign-workspace record directly in SQLite to ensure workspace isolation holds.
    const foreignRec = insertSourceRecord(records, WORKSPACE_B, "sess-adj:foreign", "v1", times[2], "Foreign workspace secret");
    expect(foreignRec.workspace_id).toBe(WORKSPACE_B);

    const anchor = inserted[2]!;
    const anchorTarget = {
      root_kind: "source_record" as const,
      root_id: anchor.record_id,
      source_version: anchor.source_version,
      content_digest: anchor.content_digest,
      evidence_object_id: null
    };
    const ctxA = { workspaceId: WORKSPACE_A, runId: "run-adj", agentTarget: "codex", sessionId: "s-adj" };

    // 1. Validation rejection when adjacent_turns is paired with object_id
    const invalidWithObjectId = await handler.call({
      toolName: "soul.open_pointer",
      arguments: { object_id: "mem-1", adjacent_turns: 1 },
      context: ctxA
    });
    expect(invalidWithObjectId).toMatchObject({ ok: false, error: { code: "VALIDATION" } });

    // 2. adjacent_turns: 1 returns immediate prev and next turns with independent metadata
    const oneStep = await handler.call({
      toolName: "soul.open_pointer",
      arguments: { source_target: anchorTarget, adjacent_turns: 1 },
      context: ctxA
    });
    expect(oneStep.ok).toBe(true);
    if (!oneStep.ok) return;
    const parsedOne = SoulOpenPointerResponseSchema.parse(oneStep.output);
    expect(parsedOne.object_id).toBeUndefined();
    expect(parsedOne.adjacent_context?.map(t => [t.relation, t.step, t.content, t.source_time])).toEqual([
      ["prev_round_in_session", 1, bodies[1], { kind: "known", at: times[1] }],
      ["next_round_in_session", 1, bodies[3], { kind: "known", at: times[3] }]
    ]);

    // 3. Shared byte_budget enforcement: byte_budget=10 is exhausted by the 19 B anchor, yielding no adjacent turns.
    const exhaustedBudget = await handler.call({
      toolName: "soul.open_pointer",
      arguments: { source_target: anchorTarget, adjacent_turns: 2, byte_budget: 10 },
      context: ctxA
    });
    expect(exhaustedBudget.ok).toBe(true);
    if (!exhaustedBudget.ok) return;
    const parsedExhausted = SoulOpenPointerResponseSchema.parse(exhaustedBudget.output);
    expect(Buffer.byteLength(parsedExhausted.content.content ?? "", "utf8")).toBeLessThanOrEqual(10);
    expect(parsedExhausted.adjacent_context).toBeUndefined();

    // 3b. adjacent_turns: 2 with byte_budget=60 returns chronological [prev(2), prev(1), next(1), next(2)]
    // within aggregate byte_budget (primaryBytes + sum(adjacentBytes) <= 60).
    const twoSteps = await handler.call({
      toolName: "soul.open_pointer",
      arguments: { source_target: anchorTarget, adjacent_turns: 2, byte_budget: 60 },
      context: ctxA
    });
    expect(twoSteps.ok).toBe(true);
    if (!twoSteps.ok) return;
    const parsedTwo = SoulOpenPointerResponseSchema.parse(twoSteps.output);
    const rootIdOf = (t: NonNullable<typeof parsedTwo.adjacent_context>[number]) =>
      t.target.kind === "source_evidence" ? t.target.root_id : undefined;
    expect(parsedTwo.adjacent_context?.map(t => [t.relation, t.step, rootIdOf(t)])).toEqual([
      ["prev_round_in_session", 2, inserted[0]!.record_id],
      ["prev_round_in_session", 1, inserted[1]!.record_id],
      ["next_round_in_session", 1, inserted[3]!.record_id],
      ["next_round_in_session", 2, inserted[4]!.record_id]
    ]);
    let totalTwoBytes = Buffer.byteLength(parsedTwo.content.content ?? "", "utf8");
    for (const turn of parsedTwo.adjacent_context ?? []) {
      totalTwoBytes += Buffer.byteLength(turn.content ?? "", "utf8");
      expect(turn.span.content_complete).toBe(false);
    }
    expect(totalTwoBytes).toBeLessThanOrEqual(60);

    // 4. asOf gating: interpretationClock at times[2] hides round 3 & 4 admitted at times[3]/times[4]
    const pastClockHandler = createMcpMemoryToolHandler({
      ...createDeps(),
      now: () => CLOCK,
      fieldSource,
      sourceSemanticInterpretationClock: times[2]
    });
    const gated = await pastClockHandler.call({
      toolName: "soul.open_pointer",
      arguments: { source_target: anchorTarget, adjacent_turns: 2 },
      context: ctxA
    });
    expect(gated.ok).toBe(true);
    if (!gated.ok) return;
    const parsedGated = SoulOpenPointerResponseSchema.parse(gated.output);
    expect(parsedGated.adjacent_context?.map(rootIdOf)).toEqual([
      inserted[0]!.record_id,
      inserted[1]!.record_id
    ]);

    // 5. Foreign-workspace caller cannot read WORKSPACE_A anchor or adjacent turns
    const foreignCall = await handler.call({
      toolName: "soul.open_pointer",
      arguments: { source_target: anchorTarget, adjacent_turns: 2 },
      context: { workspaceId: WORKSPACE_B, runId: "run-b", agentTarget: "codex", sessionId: "s-b" }
    });
    expect(foreignCall).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });

    // 6. Erase-barrier exclusion on adjacent round 1 excludes prev_round_in_session without breaking next
    erase.apply({
      identity: hashLabeledIdentity("erase_barrier", [WORKSPACE_A, "source_record", inserted[1]!.record_id, ""], fieldContractSha256),
      barrier_id: "erase-adj-r1",
      workspace_id: WORKSPACE_A,
      generation_id: null,
      subject_kind: "source_record",
      subject_id: inserted[1]!.record_id,
      erased_at: CLOCK
    });
    const postErase = await handler.call({
      toolName: "soul.open_pointer",
      arguments: { source_target: anchorTarget, adjacent_turns: 2 },
      context: ctxA
    });
    expect(postErase.ok).toBe(true);
    if (!postErase.ok) return;
    expect(SoulOpenPointerResponseSchema.parse(postErase.output).adjacent_context?.map(rootIdOf)).toEqual([
      inserted[3]!.record_id,
      inserted[4]!.record_id
    ]);

    // 7. Explicitly linked foreign-workspace and mismatched-scope_class records are excluded from adjacent_context.
    const mismatchedScopeRec = insertSourceRecord(
      records,
      WORKSPACE_A,
      "sess-adj:core-scope",
      "v1",
      times[2],
      "Global core secret turn",
      "global_core"
    );
    const linkHostileAdjacent = (assertionId: string, targetId: string) => {
      db.connection.prepare(`
        INSERT INTO relation_assertions (
          assertion_id, workspace_id, admission_event_id, identity_key, anchors_json,
          relation_kind, validity_json, admitted_at, formation_receipt_json
        ) VALUES (?, ?, ?, ?, ?, 'prev_round_in_session', ?, ?, NULL)
      `).run(
        assertionId,
        WORKSPACE_A,
        `evt-${assertionId}`,
        `key-${assertionId}`,
        JSON.stringify({
          source_anchor: { kind: "object", object_id: anchor.record_id },
          target_anchor: { kind: "object", object_id: targetId }
        }),
        JSON.stringify({ kind: "open", valid_from: times[2] }),
        times[2]
      );
      db.connection.prepare(`
        INSERT INTO relation_assertion_evidence (
          assertion_id, evidence_id, source_event_type, source_event_id, source_occurred_at
        ) VALUES (?, ?, 'soul.field.source_record.admitted', ?, ?)
      `).run(assertionId, `ev-${assertionId}`, `evt-src-${assertionId}`, times[2]);
    };
    linkHostileAdjacent("0000-hostile-scope", mismatchedScopeRec.record_id);
    linkHostileAdjacent("0000-hostile-foreign", foreignRec.record_id);
    const afterHostileLinks = await handler.call({
      toolName: "soul.open_pointer",
      arguments: { source_target: anchorTarget, adjacent_turns: 2 },
      context: ctxA
    });
    expect(afterHostileLinks.ok).toBe(true);
    if (!afterHostileLinks.ok) return;
    const hostileContextIds = SoulOpenPointerResponseSchema.parse(afterHostileLinks.output).adjacent_context?.map(rootIdOf) ?? [];
    expect(hostileContextIds).not.toContain(mismatchedScopeRec.record_id);
    expect(hostileContextIds).not.toContain(foreignRec.record_id);
    expect(hostileContextIds).toContain(inserted[3]!.record_id);
  });

  it("shares byte_budget across primary and multibyte UTF-8 adjacent_turns (1 and 2)", async () => {
    const { db, records, eventLogRepo, assertionService, handler } = setupDb();
    const times = [
      "2026-09-01T10:00:00.000Z",
      "2026-09-02T10:00:00.000Z",
      "2026-09-03T10:00:00.000Z",
      "2026-09-04T10:00:00.000Z",
      "2026-09-05T10:00:00.000Z"
    ] as const;
    const anchorBody = "😀".repeat(120); // 480 B
    const neighborBody = "😀".repeat(600); // 2400 B each
    const inserted = await Promise.all(
      times.map(async (ts, index) => {
        const body = index === 2 ? anchorBody : neighborBody;
        const rec = insertSourceRecord(records, WORKSPACE_A, `sess-utf8:r${index}`, "v1", ts, body);
        await eventLogRepo.append({
          event_type: "soul.field.source_record.admitted",
          entity_type: "source_record",
          entity_id: rec.record_id,
          workspace_id: WORKSPACE_A,
          run_id: "run-utf8",
          caused_by: "test",
          payload_json: {
            record_id: rec.record_id,
            source_id: rec.source_id,
            source_version: rec.source_version,
            content_digest: rec.content_digest,
            recorded_at: ts,
            event_time: ts
          }
        });
        db.connection
          .prepare(
            `INSERT INTO host_session_messages (workspace_id, container_key, message_id, position, container_scope, container_id, role, completeness, fidelity, host_reported_at, content_digest, run_id, producer, admitted_at, pending_body, round_index, round_root_id)
             VALUES (?, 'sess-utf8', ?, ?, 'session', 'sess-utf8', 'user', 'complete', 'original_bytes', ?, ?, 'run-utf8', 'test', ?, NULL, ?, ?)`
          )
          .run(WORKSPACE_A, `utf8-msg-${index}`, index, ts, rec.content_digest.replace(/^sha256:/u, ""), ts, index, rec.record_id);
        return rec;
      })
    );
    await materializeWorkspaceSessionStructuralRelations({
      database: db,
      assertionService,
      workspaceId: WORKSPACE_A,
      useSourceRecordedTime: true
    });

    const anchor = inserted[2]!;
    const anchorTarget = {
      root_kind: "source_record" as const,
      root_id: anchor.record_id,
      source_version: anchor.source_version,
      content_digest: anchor.content_digest,
      evidence_object_id: null
    };
    const ctx = { workspaceId: WORKSPACE_A, runId: "run-utf8", agentTarget: "codex", sessionId: "s-utf8" };

    for (const adjacentTurns of [1, 2] as const) {
      const res = await handler.call({
        toolName: "soul.open_pointer",
        arguments: { source_target: anchorTarget, adjacent_turns: adjacentTurns, byte_budget: 2048 },
        context: ctx
      });
      expect(res.ok).toBe(true);
      if (!res.ok) continue;
      const parsed = SoulOpenPointerResponseSchema.parse(res.output);
      expect(parsed.content.content).not.toContain("\uFFFD");
      let totalBytes = Buffer.byteLength(parsed.content.content ?? "", "utf8");
      for (const turn of parsed.adjacent_context ?? []) {
        expect(turn.content).not.toContain("\uFFFD");
        totalBytes += Buffer.byteLength(turn.content ?? "", "utf8");
      }
      expect(totalBytes).toBeLessThanOrEqual(2048);
      expect(parsed.adjacent_context?.length).toBeGreaterThan(0);
    }
  });
});
