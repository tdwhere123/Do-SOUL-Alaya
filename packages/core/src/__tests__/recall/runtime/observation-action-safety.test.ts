import { describe, expect, it } from "vitest";
import { sourceIndexEntry, sourceRecallTarget } from "@do-soul/alaya-protocol";
import { CoreError } from "../../../shared/errors.js";
import type { ConditionalFieldRecallRequest } from "../../../recall/runtime/recall-service-runner-types.js";
import { RequestCostLedger } from "../../../recall/runtime/request-cost-ledger.js";
import { executeGapAction, type PoolSlot } from "../../../recall/runtime/task-observation-actions.js";
import { defaultBudget, FAR_FUTURE_EXPIRY, INTERPRETATION_CLOCK, SNAPSHOT_ID }
  from "../conditional-field/reference/deployment.fixture.js";

function makeBaseInput(readers: ConditionalFieldRecallRequest["readers"]): ConditionalFieldRecallRequest {
  return {
    workspace_id: "ws-safety",
    query_text: "bridge anchor",
    authorized_scopes: ["project"],
    budget: defaultBudget({ work_units: 64, memory_bytes: 16_384, page_budget: 2 }),
    snapshot_id: SNAPSHOT_ID,
    interpretation_clock: INTERPRETATION_CLOCK,
    as_of: INTERPRETATION_CLOCK,
    expires_at: FAR_FUTURE_EXPIRY,
    readers,
    interpretation_proposal: { schema_version: 1, evidence_conditions: [] }
  } as unknown as ConditionalFieldRecallRequest;
}

const DIG_U = `sha256:${"a".repeat(64)}`;
const DIG_P = `sha256:${"b".repeat(64)}`;
const DIG_C = `sha256:${"c".repeat(64)}`;

describe("observation action safety invariants", () => {
  it("rejects unclassified (undefined scope_class) bridge_recall targets under named scopes", () => {
    const unclassifiedTarget = sourceRecallTarget({
      workspace_id: "ws-safety",
      root_kind: "source_record",
      root_id: "root-unclassified",
      source_version: "v1",
      content_digest: DIG_U,
      evidence_object_id: null
    });
    const projectTarget = sourceRecallTarget({
      workspace_id: "ws-safety",
      root_kind: "source_record",
      root_id: "root-project",
      source_version: "v1",
      content_digest: DIG_P,
      evidence_object_id: null
    });
    const hydrated: string[] = [];
    const input = makeBaseInput({
      sourceRoots: () => ({
        rows: [
          {
            kind: "source_record",
            workspace_id: "ws-safety",
            root_id: "root-unclassified",
            revision: "v1",
            digest: DIG_U,
            evidence_object_id: null,
            scope_class: undefined,
            content: "bridge unclassified row",
            event_time: INTERPRETATION_CLOCK
          },
          {
            kind: "source_record",
            workspace_id: "ws-safety",
            root_id: "root-project",
            revision: "v1",
            digest: DIG_P,
            evidence_object_id: null,
            scope_class: "project",
            content: "bridge project row",
            event_time: INTERPRETATION_CLOCK
          }
        ],
        nativeVisits: 2,
        nativeBytes: 44,
        truncated: false,
        unavailable: false,
        rowsRead: 2,
        bytesRead: 44
      }),
      sourceRoot: (req) => {
        hydrated.push(req.rootId);
        const isUnclassified = req.rootId === unclassifiedTarget.root_id;
        return {
          row: {
            kind: "source_record",
            workspace_id: "ws-safety",
            root_id: req.rootId,
            revision: "v1",
            digest: isUnclassified ? DIG_U : DIG_P,
            evidence_object_id: null,
            scope_class: isUnclassified ? undefined : "project",
            content: isUnclassified ? "bridge unclassified row" : "bridge project row",
            content_start: 0,
            content_end: isUnclassified ? 23 : 18,
            content_complete: true,
            original_complete: true,
            event_time: INTERPRETATION_CLOCK
          },
          unavailable: false,
          rowsRead: 1,
          bytesRead: 24
        };
      }
    });
    const pool = { byRoot: new Map<string, PoolSlot>() };
    const result = executeGapAction({
      input,
      gap: {
        kind: "bridge_recall",
        query_hint: "bridge",
        bridge_tokens: ["bridge"]
      },
      pool,
      budgetMaxTokens: 4096,
      cost: new RequestCostLedger()
    });
    expect(result.outcome).toBe("observed");
    expect(result.addedRootIds).toEqual([projectTarget.root_id]);
    expect(pool.byRoot.has(unclassifiedTarget.root_id)).toBe(false);
    expect(hydrated).toEqual([projectTarget.root_id]);
  });

  it("fails closed with CONFLICT when overlapping open_at UTF-8 bytes disagree under one version pin", () => {
    const target = sourceRecallTarget({
      workspace_id: "ws-safety",
      root_kind: "source_record",
      root_id: "root-conflict",
      source_version: "v1",
      content_digest: DIG_C,
      evidence_object_id: null
    });
    const input = makeBaseInput({
      sourceRoot: () => ({
        row: {
          kind: "source_record",
          workspace_id: "ws-safety",
          root_id: "root-conflict",
          revision: "v1",
          digest: DIG_C,
          evidence_object_id: null,
          scope_class: "project",
          content: "TAMPERED_BYTES",
          content_start: 2,
          content_end: 16,
          content_complete: true,
          original_complete: true
        },
        unavailable: false,
        rowsRead: 1,
        bytesRead: 14
      })
    });
    const slot: PoolSlot = {
      entry: sourceIndexEntry({
        workspace_id: target.workspace_id,
        root_kind: target.root_kind,
        root_id: target.root_id,
        source_version: target.source_version,
        content_digest: target.content_digest,
        evidence_object_id: target.evidence_object_id,
        association_milligrades: 500
      }),
      preview: "hello world",
      start_byte: 0,
      end_byte: 11,
      retained_extent: "body",
      content_complete: true,
      original_complete: true
    };
    const pool = { byRoot: new Map([[target.root_id, slot]]) };
    expect(() => executeGapAction({
      input,
      gap: {
        kind: "open_at",
        root_id: target.root_id,
        byte_offset: 2,
        target: {
          kind: "pinned_source",
          workspace_id: "ws-safety",
          root_id: target.root_id,
          source_version: "v1",
          content_digest: DIG_C,
          delivery_id: "del-1",
          label: "R01"
        }
      },
      pool,
      budgetMaxTokens: 4096,
      cost: new RequestCostLedger()
    })).toThrow(CoreError);
  });
});
