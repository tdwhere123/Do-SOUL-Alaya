import { describe, expect, it, vi } from "vitest";
import { QueryViewSchema, sourceGoldRootIdentity, sourceRecallTarget, type SourceEvidenceTarget } from "@do-soul/alaya-protocol";
import type { SourceRootObserverRow } from "../../../recall/conditional-field/observers/observe-ports.js";
import { compileConditionalFieldQuery } from "../../../recall/conditional-field/query/compile-query.js";
import { observeField } from "../../../recall/runtime/conditional-field-observe.js";
import type { ConditionalFieldRecallRequest } from "../../../recall/runtime/recall-service-runner-types.js";
import { RequestCostLedger } from "../../../recall/runtime/request-cost-ledger.js";
import { executeGapAction, type PoolSlot } from "../../../recall/runtime/task-observation-actions.js";
import { upsertHydratedRowIntoPool } from "../../../recall/runtime/task-pinned-hydration.js";
import { defaultBudget, FAR_FUTURE_EXPIRY, INTERPRETATION_CLOCK, SNAPSHOT_ID } from "../conditional-field/reference/deployment.fixture.js";

const WS = "ws-native-actions";
const DIGEST = `sha256:${"a".repeat(64)}`;
const BRIDGE = { kind: "bridge_recall", query_hint: "bridge", bridge_tokens: ["bridge"] } as const;

function request(readers: ConditionalFieldRecallRequest["readers"]): ConditionalFieldRecallRequest {
  return {
    workspace_id: WS, query_text: "bridge", authorized_scopes: ["project"], readers,
    budget: defaultBudget({ work_units: 64, memory_bytes: 32_768, page_budget: 2 }),
    snapshot_id: SNAPSHOT_ID, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY
  };
}

function sourceTarget(rootId: string): SourceEvidenceTarget {
  return sourceRecallTarget({
    workspace_id: WS, root_kind: "source_record", root_id: rootId,
    source_version: "v1", content_digest: DIGEST, evidence_object_id: null
  });
}

function sourceRow(rootId: string, content: string, offset = 0): SourceRootObserverRow {
  return {
    kind: "source_record", workspace_id: WS, root_id: rootId, revision: "v1", digest: DIGEST,
    evidence_object_id: null, scope_class: "project", event_time: INTERPRETATION_CLOCK,
    content, content_start: offset, content_end: offset + Buffer.byteLength(content), content_complete: false
  };
}

describe("bounded native observation actions", () => {
  it("hydrates one root per matching host session before filling bridge slots", () => {
    const sessionA = "host-session:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const sessionB = "host-session:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const sourceIds = [...[0, 1, 2, 3].map((i) => `${sessionA}:r${i}`), `${sessionB}:r0`];
    const targets = sourceIds.map((_, i) => sourceTarget(`record-${i}`));
    const read = vi.fn(({ rootId }: { rootId: string }) => ({
      row: sourceRow(rootId, "bridge witness"), unavailable: false, rowsRead: 1, bytesRead: 14
    }));
    const input = request({
      nominateSources: () => ({
        witness: [], admitted_roots: targets,
        result: {
          policy: "source-index-interleaved-prefix.v1", navigation_digest: DIGEST, completion: "complete",
          nominations: targets.map((target, rank) => ({
            source: { target, root_key: sourceGoldRootIdentity(target), source_id: sourceIds[rank]!, body_bytes: 14 },
            lexical: [{ rank, lane: "unicode61", lane_rank: rank, bm25: rank }], vector: null
          })),
          resources: { work: 5, memory_bytes: 0, native_bytes: 0, sql_internal_work: "unknown" },
          resource_refusals: [], limitations: [],
          accounting: { attempted: 5, admitted: 5, duplicate: 0, rejected: 0, scope_denied: 0, native_unknown: 0,
            resource_refused: 0, stale: 0, nomination_limit: 0 },
          lexical: { completion: "complete", index_coverage: "complete", reason: null, limitations: [], tokenization: null },
          vector: { completion: "not_run", state: null, reason: null, inspected_windows: 0, invalid_windows: 0,
            validation: "not_run", ranking: "exact_over_inspected_subset", input: { status: "unavailable", reason: "test" } }
        }
      }),
      sourceRoot: read
    });
    const outcome = executeGapAction({ input, gap: BRIDGE, pool: { byRoot: new Map() },
      budgetMaxTokens: 3_000, cost: new RequestCostLedger() });
    expect(outcome.addedRootIds).toEqual(["record-0", "record-4", "record-1", "record-2"]);
  });

  it.each(["ordinary", "request"] as const)("spends bridge work only when the prior %s acquisition leaves funds", (funding) => {
    const root = sourceTarget("bridge-target");
    const resources = { work: 200, memory_bytes: 0, native_bytes: 400, sql_internal_work: "unknown" } as const;
    const capture = {
      result: {
        policy: "source-index-interleaved-prefix.v1", navigation_digest: DIGEST, completion: "complete",
        nominations: [], resources, resource_refusals: [], limitations: [],
        accounting: { attempted: 0, admitted: 0, duplicate: 0, rejected: 0, scope_denied: 0, native_unknown: 0,
          resource_refused: 0, stale: 0, nomination_limit: 0 },
        lexical: { completion: "complete", index_coverage: "partial", reason: null, limitations: [], tokenization: null },
        vector: { completion: "not_run", state: null, reason: null, inspected_windows: 0, invalid_windows: 0,
          validation: "not_run", ranking: "exact_over_inspected_subset", input: { status: "unavailable", reason: "test" } }
      },
      witness: []
    } as const;
    const bridgeNomination = vi.fn(() => ({
      ...capture, admitted_roots: [root], result: { ...capture.result, resources: { ...resources, work: 3, native_bytes: 0 } }
    }));
    const read = vi.fn(() => ({ row: sourceRow(root.root_id, "witness"), unavailable: false, rowsRead: 1, nativeWork: 5, bytesRead: 7 }));
    const input = {
      ...request({
        nominateSources: (args) => args.funding === "request" ? bridgeNomination() : funding === "ordinary"
          ? { ...capture, charged_by_caller: true, acquisition_resources: resources }
          : capture,
        sourceRoot: read
      }),
      budget: defaultBudget({ work_units: 230, finalization_reserve: 25, page_budget: 2 })
    };
    const interpretation = compileConditionalFieldQuery({
      source: "ordinary", text: input.query_text, budget: input.budget,
      snapshot_id: input.snapshot_id, interpretation_clock: input.interpretation_clock,
      view: QueryViewSchema.parse({ schema_version: 1, requested_roles: ["requested", "associated"] })
    });
    const cost = new RequestCostLedger();
    observeField(interpretation, { ...input, as_of: INTERPRETATION_CLOCK, cost });
    const before = cost.snapshot();
    expect(before.phases.acquire).toMatchObject({ budget_work: 200, native_bytes: 400 });
    const action = executeGapAction({ input, gap: BRIDGE, pool: { byRoot: new Map() }, budgetMaxTokens: 3000,
      finalizationReserve: 25, cost });
    if (funding === "ordinary") {
      expect(before.request_work_units_spent).toBeLessThan(200);
      expect(action).toMatchObject({ outcome: "observed", workCost: 8, addedRootIds: [root.root_id] });
      expect(cost.requestWorkSpent()).toBe(before.request_work_units_spent! + 8);
      expect(cost.snapshot().phases.acquire?.budget_work).toBe(203);
    } else {
      expect(before.request_work_units_spent).toBeGreaterThanOrEqual(200);
      expect(action).toMatchObject({ outcome: "resource_limited", workCost: 0 });
      expect(bridgeNomination).not.toHaveBeenCalled();
      expect(read).not.toHaveBeenCalled();
    }
  });

  it("skips covered nominations before taking four reads and seeks only the uncovered part of an opening", () => {
    const targets = Array.from({ length: 8 }, (_, index) => sourceTarget(`root-${index + 1}`));
    const read = vi.fn(({ rootId, offset }: { rootId: string; offset?: number }) => ({
      row: sourceRow(rootId, "witness", offset), unavailable: false, rowsRead: 1, nativeWork: 5, bytesRead: 7
    }));
    const input = request({
      nominateSources: () => ({
        result: null, witness: [], admitted_roots: targets,
        association: {
          roots: targets.map(sourceGoldRootIdentity), statements: 1, coverage: targets.map(() => [1]),
          openings: targets.map(() => ({ statement: 0, span: [0, 15] })),
          decision: { refused: null, applied: false }
        }
      }),
      sourceRoot: read
    });
    const pool = { byRoot: new Map<string, PoolSlot>() };
    for (const target of targets.slice(0, 5)) {
      upsertHydratedRowIntoPool(input, pool, sourceRow(target.root_id, "earlier "), 3000);
      if (target.root_id !== "root-5") {
        // Two touching delivered runs cover the whole opening under the same pin.
        pool.byRoot.get(target.root_id)!.extra_fragments = [{ start_byte: 8, end_byte: 15, text: "witness" }];
      }
    }
    const cost = new RequestCostLedger();
    const result = executeGapAction({ input, gap: BRIDGE, pool, budgetMaxTokens: 3000, cost });
    expect(read.mock.calls.map(([read]) => [read.rootId, read.offset])).toEqual([
      ["root-5", 8], ["root-6", 0], ["root-7", 0], ["root-8", 0]
    ]);
    expect(result).toEqual({ outcome: "observed", workCost: 20, newlyCoveredBytes: 28,
      addedRootIds: ["root-5", "root-6", "root-7", "root-8"] });
    expect(pool.byRoot.get("root-5")?.preview).toBe("earlier witness");
    expect(cost.snapshot().native_bytes).toBe(28);
  });

  it.each([
    { unavailable: false, truncated: false, resourceLimited: false, outcome: "empty" },
    { unavailable: false, truncated: true, resourceLimited: false, outcome: "read_failed" },
    { unavailable: true, truncated: false, resourceLimited: false, outcome: "read_failed" },
    { unavailable: false, truncated: true, resourceLimited: true, outcome: "resource_limited" }
  ])("only classifies an exhaustive available bridge as empty ($outcome)", ({ outcome, ...state }) => {
    const read = vi.fn();
    const cost = new RequestCostLedger();
    const input = request({
      sourceRoots: () => ({
        rows: [], rowsRead: 0, bytesRead: 0, nativeWork: 0, nativeVisits: 0, nativeBytes: 0, ...state
      }),
      sourceRoot: read
    });
    expect(executeGapAction({ input, gap: BRIDGE, pool: { byRoot: new Map() }, budgetMaxTokens: 3000, cost }))
      .toEqual({ outcome, workCost: 0, newlyCoveredBytes: 0, addedRootIds: [] });
    expect(read).not.toHaveBeenCalled();
    expect(cost.totalBudgetWork()).toBeUndefined();
  });
});
