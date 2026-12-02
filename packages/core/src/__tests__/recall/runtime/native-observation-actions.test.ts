import { describe, expect, it, vi } from "vitest";
import { sourceGoldRootIdentity, sourceRecallTarget, type SourceEvidenceTarget } from "@do-soul/alaya-protocol";
import type { SourceRootObserverRow } from "../../../recall/conditional-field/observers/observe-ports.js";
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
