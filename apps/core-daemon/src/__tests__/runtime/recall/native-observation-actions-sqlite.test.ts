import { afterEach, describe, expect, it, vi } from "vitest";
import { prepareIndexedRecallProjection } from "@do-soul/alaya-storage";
import { RequestCostLedger } from "../../../../../../packages/core/src/recall/runtime/request-cost-ledger.js";
import { executeGapAction } from "../../../../../../packages/core/src/recall/runtime/task-observation-actions.js";
import { publishIndex } from "../../../../../../packages/core/src/__tests__/source-index/source-index-acquisition-fixture.js";
import { CLOCK, fixture, publishSource, WORKSPACE, type Fixture
} from "../../../../../../packages/storage/src/__tests__/repos/source-index/source-index-fixture.js";
import { createConditionalFieldObserverReaders } from "../../../runtime/recall-read-worker/observer-operations.js";
import { sourceRootReaders } from "../../../runtime/recall-read-worker/source-root-readers.js";

type Action = Parameters<typeof executeGapAction>[0];
type RecordRow = ReturnType<typeof publishSource>;
const opened: Fixture[] = [];
afterEach(() => { for (const env of opened.splice(0)) env.database.close(); });

function openFixture(): Fixture {
  const env = fixture(":memory:");
  opened.push(env);
  return env;
}

function request(readers: Action["input"]["readers"], memoryBytes = 100_000, workUnits = 100): Action["input"] {
  return {
    workspace_id: WORKSPACE, query_text: "needle", authorized_scopes: ["project"], readers,
    budget: { schema_version: 1, work_units: workUnits, memory_bytes: memoryBytes, page_budget: 2, finalization_reserve: 0, min_envelope: 2 },
    snapshot_id: `sha256:${"c".repeat(64)}`, interpretation_clock: CLOCK, as_of: CLOCK,
    expires_at: "2099-01-01T00:00:00.000Z", response_view: "passage",
    delivery_budget: { max_total_tokens: 3000, max_encoded_bytes: 6000 }
  };
}

function sourceTarget(row: RecordRow) {
  return {
    root_kind: "source_record" as const, root_id: row.record_id, source_version: row.source_version,
    content_digest: row.content_digest, evidence_object_id: row.evidence_object_id
  };
}

function insertAdjacentEdge(env: Fixture, anchor: RecordRow, previous: RecordRow): void {
  const anchorId = anchor.record_id, previousId = previous.record_id;
  env.database.connection.prepare(`
    INSERT INTO relation_assertions (assertion_id, workspace_id, admission_event_id, identity_key,
      anchors_json, relation_kind, validity_json, formation_receipt_json, admitted_at)
    VALUES ('previous-turn', ?, 'admission-previous-turn', 'identity-previous-turn', ?, 'prev_round_in_session', ?, ?, ?)
  `).run(WORKSPACE,
    JSON.stringify({ source_anchor: { kind: "object", object_id: anchorId }, target_anchor: { kind: "object", object_id: previousId } }),
    JSON.stringify({ kind: "open", valid_from: CLOCK }),
    JSON.stringify({
      operator_id: "session_structural_relation_v1",
      parameters: { container_key: "session", prev_round: 0, next_round: 1 },
      decision: { relation_kind: "prev_round_in_session", source_object_id: anchorId, target_object_id: previousId },
      source_observations: [{ source_kind: "event_log_entry", source_id: "stored-prev-turn", source_sha256: "a".repeat(64) }]
    }), CLOCK);
  env.database.connection.prepare(`
    INSERT INTO relation_assertion_evidence (assertion_id, evidence_id, source_event_type, source_event_id, source_occurred_at)
    VALUES ('previous-turn', 'evidence-previous-turn', 'soul.signal.emitted', 'stored-prev-turn', ?)
  `).run(CLOCK);
}

describe("native task action reads through the SQLite observer", () => {
  it("reads a two-turn neighborhood under the default response limits and preserves a work-limited prefix", () => {
    const env = openFixture();
    const previous = publishSource(env, "prior turn provides the clue", "session:r0", { scope_class: "project" });
    const anchor = publishSource(env, "current turn asks about it", "session:r1", { scope_class: "project" });
    insertAdjacentEdge(env, anchor, previous);
    const readers = sourceRootReaders(env.database);
    const run = (root: RecordRow, memoryBytes?: number, workUnits?: number) => {
      const input = request(readers, memoryBytes, workUnits);
      const cost = new RequestCostLedger();
      const pool: Action["pool"] = { byRoot: new Map() };
      const result = env.database.connection.transaction(() => executeGapAction({
        input, pool, cost, budgetMaxTokens: input.delivery_budget!.max_total_tokens,
        gap: { kind: "adjacent_turns", root_id: root.record_id, adjacent_turns: 1, target: {
          kind: "pinned_source", workspace_id: WORKSPACE, root_id: root.record_id,
          source_version: root.source_version, content_digest: root.content_digest, delivery_id: "delivery", label: "R01"
        } }
      }))();
      expect(cost.snapshot().native_bytes).toBeLessThanOrEqual(input.budget.memory_bytes);
      expect(result.workCost).toBeLessThanOrEqual(input.budget.work_units);
      return { result, pool, cost };
    };

    const full = run(anchor);
    expect(full.result).toMatchObject({ outcome: "observed", addedRootIds: [previous.record_id] });
    expect(full.result.interruptedByResourceLimit).toBeUndefined();
    expect(full.pool.byRoot.get(previous.record_id)?.preview).toBe(previous.source_body);
    expect(full.cost.snapshot().phases.payload.native_rows).toBeGreaterThan(1);

    const partial = run(anchor, 100_000, 32);
    expect(partial.result).toMatchObject({ outcome: "observed", interruptedByResourceLimit: true, addedRootIds: [previous.record_id] });
    expect(partial.pool.byRoot.get(previous.record_id)?.preview).toBe(previous.source_body);

    expect(run(previous).result).toMatchObject({ outcome: "empty", addedRootIds: [], newlyCoveredBytes: 0 });
    expect(run({ ...anchor, record_id: "missing-anchor" }).result.outcome).toBe("read_failed");
    expect(run(anchor, 12_288).result).toMatchObject({ outcome: "resource_limited", addedRootIds: [] });
    expect(run(anchor, 100_000, 4).result).toMatchObject({ outcome: "resource_limited", workCost: 0 });
  });

  it("opens the current directory member at its late attributed byte range without flagging an intentional clip", () => {
    const env = openFixture();
    const opening = "後續 witness";
    const openingBytes = Buffer.byteLength(opening);
    const record = publishSource(env, `${"x".repeat(24_000)}${opening} trailing text`, "late-member", { scope_class: "project" });
    const readers = sourceRootReaders(env.database);
    const sourceRoot = vi.fn(readers.sourceRoot!);
    const input = request({ ...readers, sourceRoot });
    const pool: Action["pool"] = { byRoot: new Map() };
    const result = env.database.connection.transaction(() => executeGapAction({
      input, pool, cost: new RequestCostLedger(), budgetMaxTokens: 3000,
      memberIndex: [{
        label: "R02", root_id: record.record_id, date: null, line: opening,
        producer: "source-statements-v1", in_pool: false, source_target: sourceTarget(record)
      }],
      directoryAttribution: { R02: { status: "quoted", start_byte: 24_000, end_byte: 24_000 + openingBytes, opening_quote: opening } },
      gap: { kind: "open_directory_entry", label: "R02", matched_tokens: ["witness"],
        target: { kind: "delivery_slot", workspace_id: WORKSPACE, label: "R02", delivery_id: "delivery" } }
    }))();
    const suffix = `${opening} trailing text`;
    const suffixBytes = Buffer.byteLength(suffix);
    expect(sourceRoot).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      rootId: record.record_id, revision: record.source_version, digest: record.content_digest, offset: 24_000, byteLimit: 3000
    }));
    expect(result).toMatchObject({ outcome: "observed", newlyCoveredBytes: suffixBytes, addedRootIds: [record.record_id] });
    expect(result.interruptedByResourceLimit).toBeUndefined();
    expect(pool.byRoot.get(record.record_id)).toMatchObject({ start_byte: 24_000, preview: suffix, content_complete: true });
  });

  it("funds SQLite nomination using the live retained level after released native reads", () => {
    const env = openFixture();
    prepareIndexedRecallProjection(env.database);
    const { records } = publishIndex(env, Array.from({ length: 26 }, (_, index) => ({
      id: `source-${index}`, body: index === 0 ? "needle" : `fill-${index}`, vectors: [[1, 0, 0]]
    })));
    const readers = createConditionalFieldObserverReaders(env.database, [], undefined, undefined, "request");
    const nominateSources = vi.fn(readers.nominateSources!);
    const input = request({ ...readers, nominateSources }, 999_635, 200_000);
    const cost = new RequestCostLedger();
    const releasedNativeBytes = 880_000;
    cost.add("observe", { budget_work: 26_166, native_bytes: releasedNativeBytes, charged_retained_bytes: 1_103_038 });
    cost.recordRetainedLevels({ retained_bytes_current: 902_670, retained_states_current: 26 });
    const pool: Action["pool"] = { byRoot: new Map() };
    const result = env.database.connection.transaction(() => executeGapAction({
      input, pool, cost, budgetMaxTokens: 3000, releasedPreLoopNativeBytes: releasedNativeBytes,
      gap: { kind: "bridge_recall", query_hint: "needle", bridge_tokens: ["needle"] }
    }))();
    expect(nominateSources).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      budget: { work_units: 131_072, memory_bytes: 96_965 }
    }));
    expect(result).toMatchObject({ outcome: "observed", addedRootIds: [records[0]!.record_id] });
    expect(pool.byRoot.get(records[0]!.record_id)?.preview).toBe("needle");
    expect(cost.snapshot().native_bytes - releasedNativeBytes + 902_670).toBeLessThanOrEqual(input.budget.memory_bytes);
    expect(cost.snapshot().charged_retained_bytes).toBe(1_103_038);
  });
});
