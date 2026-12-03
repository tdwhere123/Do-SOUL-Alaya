import { describe, expect, it, vi } from "vitest";
import { CONDITIONAL_FIELD_SCHEMA_VERSION, GuardConstraintSchema, SourceSemanticResourceLedger, TaskContractSchema, indexEntryCacheKey, sourceIndexEntry, sourceRecallTarget, type TaskContract } from "@do-soul/alaya-protocol";
import { CoreError } from "../../../shared/errors.js";
import { admitGroundedObservation, issueHostSpanCatalog, requireHostSpan } from "../../../index.js";
import { BoundedIndexPayload } from "../../../recall/runtime/index-payload.js";
import { runConditionalFieldRecallWithReceipt } from "../../../recall/runtime/recall-service-runner.js";
import type { ConditionalFieldRecallRequest } from "../../../recall/runtime/recall-service-runner-types.js";
import { RequestCostLedger } from "../../../recall/runtime/request-cost-ledger.js";
import { framingReserve } from "../../../recall/runtime/recall-page-fit.js";
import { attachIndexSurfaces, captureIndexPassageEnrichment, captureIndexPreviews, captureIndexSourceMetadata } from "../../../recall/runtime/recall-index-commit.js";
import { readSelectionDiagnostics, recordIndexTaskSelection, selectTaskEvidencePageOrder } from "../../../recall/runtime/task-evidence-page-selection.js";
import { buildInitialPool, repackWithAcquiredCandidates } from "../../../recall/runtime/task-evidence-loop-repack.js";
import { encodeRecallAssembly } from "../../../recall/runtime/recall-page-encoding.js";
import { nextFittingWidthTrials } from "../../../recall/runtime/task-repack-width-trials.js";
import { runTaskEvidenceObservationLoop } from "../../../recall/runtime/task-evidence-observation-loop.js";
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
type SourceRootRequest = Parameters<NonNullable<ConditionalFieldRecallRequest["readers"]["sourceRoot"]>>[0];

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

  it("rejects expired (valid_to <= as_of) and future (valid_from > as_of) hydrated rows in executeBridgeRecall", () => {
    const expiredTarget = sourceRecallTarget({
      workspace_id: "ws-safety", root_kind: "source_record", root_id: "root-expired",
      source_version: "v1", content_digest: DIG_U, evidence_object_id: null
    });
    const futureTarget = sourceRecallTarget({
      workspace_id: "ws-safety", root_kind: "source_record", root_id: "root-future",
      source_version: "v1", content_digest: DIG_P, evidence_object_id: null
    });
    const activeTarget = sourceRecallTarget({
      workspace_id: "ws-safety", root_kind: "source_record", root_id: "root-active",
      source_version: "v1", content_digest: DIG_C, evidence_object_id: null
    });
    const input = makeBaseInput({
      nominateSources: () => ({
        result: null,
        witness: [],
        admitted_roots: [expiredTarget, futureTarget, activeTarget]
      }),
      sourceRoot: (req) => ({
        row: {
          kind: "source_record", workspace_id: "ws-safety", root_id: req.rootId,
          revision: "v1",
          digest: req.rootId === expiredTarget.root_id ? DIG_U : req.rootId === futureTarget.root_id ? DIG_P : DIG_C,
          evidence_object_id: null, scope_class: "project",
          content: "bridge active text", content_start: 0, content_end: 18,
          content_complete: true, original_complete: true, event_time: INTERPRETATION_CLOCK,
          valid_from: req.rootId === futureTarget.root_id ? "2099-01-01T00:00:00.000Z" : "2020-01-01T00:00:00.000Z",
          valid_to: req.rootId === expiredTarget.root_id ? "2020-06-01T00:00:00.000Z" : null
        },
        unavailable: false, rowsRead: 1, bytesRead: 18
      })
    });
    const pool = { byRoot: new Map<string, PoolSlot>() };
    const result = executeGapAction({
      input,
      gap: { kind: "bridge_recall", query_hint: "bridge", bridge_tokens: ["bridge"] },
      pool,
      budgetMaxTokens: 4096,
      cost: new RequestCostLedger(),
      effectiveAsOf: INTERPRETATION_CLOCK
    });
    expect(result.outcome).toBe("observed");
    expect(result.addedRootIds).toEqual([activeTarget.root_id]);
    expect(pool.byRoot.has(expiredTarget.root_id)).toBe(false);
    expect(pool.byRoot.has(futureTarget.root_id)).toBe(false);
  });

  it("hydrates the usable bridge prefix of interrupted enumeration with the reserved work", () => {
    const row = {
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-partial",
      revision: "v1", digest: DIG_C, evidence_object_id: null, scope_class: "project" as const,
      content: "bridge partial", event_time: INTERPRETATION_CLOCK
    };
    const sourceRootSpy = vi.fn((_req: SourceRootRequest) => ({
      row, rowsRead: 1, bytesRead: 14, nativeWork: 5, unavailable: false
    }));
    const cost = new RequestCostLedger();
    const input = makeBaseInput({
      sourceRoots: () => ({
        rows: [row],
        nativeVisits: 58, nativeBytes: 14, rowsRead: 1, bytesRead: 14, metadataBytes: 240,
        truncated: true, unavailable: false, resourceLimited: true
      }),
      sourceRoot: sourceRootSpy
    });
    const result = executeGapAction({
      input,
      gap: { kind: "bridge_recall", query_hint: "bridge", bridge_tokens: ["bridge"] },
      pool: { byRoot: new Map<string, PoolSlot>() },
      budgetMaxTokens: 4096,
      cost
    });
    expect(result).toEqual({
      outcome: "observed", interruptedByResourceLimit: true, workCost: 63,
      newlyCoveredBytes: 14, addedRootIds: [row.root_id]
    });
    expect(cost.snapshot().native_bytes).toBe(268);
    expect(sourceRootSpy).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ rootId: row.root_id, workLimit: 6 }));
  });

  it("skips runTaskEvidenceObservationLoop and containerInventory on stale-snapshot invalidated continuations", () => {
    const containerSpy = vi.fn(() => ({
      status: "verified_complete" as const, domainId: "dom-frozen", pins: [],
      pendingRoundCount: 0, rowsRead: 0, bytesRead: 0
    }));
    const res = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety",
      query_text: "frozen query",
      authorized_scopes: ["project"],
      budget: defaultBudget({ work_units: 64, memory_bytes: 32_768, page_budget: 1 }),
      snapshot_id: SNAPSHOT_ID,
      interpretation_clock: INTERPRETATION_CLOCK,
      as_of: INTERPRETATION_CLOCK,
      expires_at: FAR_FUTURE_EXPIRY,
      continuation: {
        schema_version: 1,
        execution_id: "stale-exec-1",
        query_id: "q-stale",
        interpretation_id: "interp-stale",
        snapshot_id: `sha256:${"f".repeat(64)}`,
        authorized_scopes: ["project"],
        expires_at: "2020-01-01T00:00:00.000Z"
      },
      readers: { containerInventory: containerSpy },
      task_evidence: {
        mode: "select",
        max_observation_steps: 2,
        observations: [],
        contract: {
          contract_version: 1,
          task_revision: "rev-stale",
          query_digest: "qd-stale",
          query_tokens: ["frozen"],
          objective: { kind: "open_qa" },
          subject_requirement: "any",
          temporal_requirement: { kind: "any" },
          allowed_realization_states: ["realized_current"],
          declared_scope: { domain_id: "dom-frozen", scope_kind: "frozen_authorized_subset" }
        }
      }
    } as unknown as ConditionalFieldRecallRequest);
    expect(res.index.completeness.logical_index).toBe("invalidated");
    expect(containerSpy).not.toHaveBeenCalled();
  });

  it("gives input.as_of precedence over initialIndex.as_of and retains first hydrated bridge target when second hits resource floor", () => {
    const seedText = "bridge anchor note";
    const expSeed = {
      workspace_id: "ws-safety", root_id: "root-seed", source_version: "v1",
      content_digest: DIG_U, start_byte: 0, end_byte: Buffer.byteLength(seedText, "utf8"), text: seedText
    };
    const catSeed = issueHostSpanCatalog(expSeed, {
      requested_subspans: [{ rel_start: 0, rel_end: Buffer.byteLength(seedText, "utf8") }]
    });
    const obsSeed = admitGroundedObservation(catSeed, {
      observation_id: "obs-seed", task_revision: "rev-loop-safety", root_id: "root-seed",
      source_version: "v1", content_digest: DIG_U,
      mention_span_id: requireHostSpan(catSeed, seedText).span_id,
      canonical_key: "anchor", compatibility_keys: ["bridge"],
      subject_match: "true", category_match: "unknown",
      realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (obsSeed.status !== "admitted") throw new Error(obsSeed.reason);
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-loop-safety", query_digest: "qd-loop-safety",
      query_tokens: ["bridge"], objective: { kind: "exact_count" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"],
      declared_scope: { domain_id: "dom-loop-safety", scope_kind: "open_corpus" }
    };
    const seedRow = {
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-seed",
      revision: "v1", digest: DIG_U, evidence_object_id: null, scope_class: "project",
      content: seedText, content_start: 0, content_end: Buffer.byteLength(seedText, "utf8"),
      content_complete: true, original_complete: true, event_time: "2023-09-01T00:00:00.000Z"
    };
    const seedRun = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety",
      query_text: "bridge",
      authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 16, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 8192, max_encoded_bytes: 32_768 },
      snapshot_id: SNAPSHOT_ID,
      interpretation_clock: "2023-10-01T00:00:00.000Z",
      as_of: "2023-10-01T00:00:00.000Z",
      expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query",
      response_view: "full",
      readers: {
        sourceRoots: () => ({ rows: [seedRow], nativeVisits: 1, nativeBytes: 18, rowsRead: 1, bytesRead: 18, truncated: false, unavailable: false }),
        sourceRoot: () => ({ row: seedRow, unavailable: false, rowsRead: 1, bytesRead: 18 })
      },
      task_evidence: { mode: "select", contract, observations: [obsSeed.observation], max_observation_steps: 0 }
    } as unknown as ConditionalFieldRecallRequest);

    const makeLoopReq = (readers: ConditionalFieldRecallRequest["readers"]) => ({
      workspace_id: "ws-safety",
      query_text: "bridge",
      authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 16, finalization_reserve: 10, min_envelope: 2 },
      delivery_budget: { max_total_tokens: 8192, max_encoded_bytes: 32_768 },
      snapshot_id: seedRun.index.snapshot_id,
      interpretation_clock: "2023-10-01T00:00:00.000Z",
      as_of: "2023-10-01T00:00:00.000Z",
      expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query",
      response_view: "full",
      readers,
      task_evidence: { mode: "select", contract, observations: [obsSeed.observation], max_observation_steps: 2 }
    } as unknown as ConditionalFieldRecallRequest);

    // (c1) Prehydration as_of cutoff: input.as_of (2023-10-01) overrides initialIndex.as_of (2023-11-01) and rejects valid_from=2023-10-15; positive control with 2023-11-01 admits both
    const futureText = "bridge post-cutoff note";
    const expFuture = {
      workspace_id: "ws-safety", root_id: "root-future-bridge", source_version: "v1",
      content_digest: DIG_P, start_byte: 0, end_byte: Buffer.byteLength(futureText, "utf8"), text: futureText
    };
    const catFuture = issueHostSpanCatalog(expFuture, {
      requested_subspans: [{ rel_start: 0, rel_end: Buffer.byteLength(futureText, "utf8") }]
    });
    const obsFutureBridge = admitGroundedObservation(catFuture, {
      observation_id: "obs-future-bridge", task_revision: "rev-loop-safety", root_id: "root-future-bridge",
      source_version: "v1", content_digest: DIG_P,
      mention_span_id: requireHostSpan(catFuture, futureText).span_id,
      canonical_key: "future-bridge", compatibility_keys: ["bridge"],
      subject_match: "true", category_match: "true",
      realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (obsFutureBridge.status !== "admitted") throw new Error(obsFutureBridge.reason);
    const futureBridgeTarget = sourceRecallTarget({
      workspace_id: "ws-safety", root_kind: "source_record", root_id: "root-future-bridge",
      source_version: "v1", content_digest: DIG_P, evidence_object_id: null
    });
    const bridgeSourceRootCalls: string[] = [];
    const asOfBase = makeLoopReq({
      nominateSources: () => ({ result: null, witness: [], admitted_roots: [futureBridgeTarget] }),
      sourceRoot: (req) => {
        bridgeSourceRootCalls.push(req.rootId);
        return {
          row: {
            kind: "source_record", workspace_id: "ws-safety", root_id: req.rootId,
            revision: "v1", digest: req.rootId === "root-seed" ? DIG_U : DIG_P, evidence_object_id: null, scope_class: "project",
            content: req.rootId === "root-seed" ? seedText : futureText,
            content_start: 0, content_end: req.rootId === "root-seed" ? 18 : 23,
            content_complete: true, original_complete: true, event_time: "2023-10-15T00:00:00.000Z",
            valid_from: req.rootId === "root-seed" ? "2023-09-01T00:00:00.000Z" : "2023-10-15T00:00:00.000Z",
            valid_to: null
          },
          unavailable: false, rowsRead: 1, bytesRead: 23
        };
      }
    });
    const cloneIndexWithAsOf = (asOfIso: string) => {
      const cloned = { ...seedRun.index, as_of: asOfIso };
      attachIndexSurfaces(
        cloned,
        captureIndexPreviews(seedRun.index, asOfBase.readers, "ws-safety"),
        captureIndexSourceMetadata(seedRun.index),
        captureIndexPassageEnrichment(seedRun.index)
      );
      return cloned;
    };
    const prehydrateAsOfCutoff = runTaskEvidenceObservationLoop({
      input: {
        ...asOfBase,
        task_evidence: { mode: "select", contract, observations: [obsSeed.observation, obsFutureBridge.observation], max_observation_steps: 0 }
      } as unknown as ConditionalFieldRecallRequest,
      initialIndex: cloneIndexWithAsOf("2023-11-01T00:00:00.000Z"),
      cost: new RequestCostLedger(),
      executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-asof-c1-cutoff",
      requestDigest: "req-asof-c1-cutoff"
    });
    expect(prehydrateAsOfCutoff.index.entries.map((e) => e.target.kind === "source_evidence" ? e.target.root_id : "")).toEqual(["root-seed"]);
    const prehydrateAsOfPos = runTaskEvidenceObservationLoop({
      input: {
        ...asOfBase,
        as_of: "2023-11-01T00:00:00.000Z",
        task_evidence: { mode: "select", contract, observations: [obsSeed.observation, obsFutureBridge.observation], max_observation_steps: 0 }
      } as unknown as ConditionalFieldRecallRequest,
      initialIndex: cloneIndexWithAsOf("2023-11-01T00:00:00.000Z"),
      cost: new RequestCostLedger(),
      executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-asof-c1-pos",
      requestDigest: "req-asof-c1-pos"
    });
    expect(prehydrateAsOfPos.index.entries.map((e) => e.target.kind === "source_evidence" ? e.target.root_id : "")).toEqual(["root-seed", "root-future-bridge"]);

    // (c2) Gap-action (executeBridgeRecall) as_of cutoff: only obsSeed in observations so while loop genuinely runs executeBridgeRecall
    const reserve2C2 = framingReserve(2);
    bridgeSourceRootCalls.length = 0;
    const gapCutoffInput = {
      ...asOfBase,
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: reserve2C2 + 512, memory_bytes: 256_000, page_budget: 2, finalization_reserve: reserve2C2, min_envelope: 2 },
      task_evidence: { mode: "select", contract, observations: [obsSeed.observation], max_observation_steps: 2 }
    } as const satisfies ConditionalFieldRecallRequest;
    const gapCutoffArgs = {
      input: gapCutoffInput,
      initialIndex: cloneIndexWithAsOf("2023-11-01T00:00:00.000Z"),
      cost: new RequestCostLedger(),
      executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-asof-c2-cutoff",
      requestDigest: "req-asof-c2-cutoff"
    };
    expect(() => runTaskEvidenceObservationLoop({ ...gapCutoffArgs, cost: new RequestCostLedger(),
      input: { ...gapCutoffInput, budget: { ...gapCutoffInput.budget, work_units: reserve2C2 + 20 } }
    })).toThrow("Recall public envelope framing interrupted");
    expect(bridgeSourceRootCalls).toEqual([]);
    const gapAsOfCutoff = runTaskEvidenceObservationLoop(gapCutoffArgs);
    expect(bridgeSourceRootCalls).toEqual(["root-future-bridge"]);
    expect(gapAsOfCutoff.index.entries.map((e) => e.target.kind === "source_evidence" ? e.target.root_id : "")).toEqual(["root-seed"]);

    bridgeSourceRootCalls.length = 0;
    const gapAsOfPos = runTaskEvidenceObservationLoop({
      input: {
        ...gapCutoffInput,
        as_of: "2023-11-01T00:00:00.000Z",
      },
      initialIndex: cloneIndexWithAsOf("2023-11-01T00:00:00.000Z"),
      cost: new RequestCostLedger(),
      executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-asof-c2-pos",
      requestDigest: "req-asof-c2-pos"
    });
    expect(bridgeSourceRootCalls).toEqual(["root-future-bridge"]);
    expect(gapAsOfPos.index.entries.map((e) => e.target.kind === "source_evidence" ? e.target.root_id : "")).toEqual(["root-seed", "root-future-bridge"]);

    // Keep the physical read outcome fixed while varying the total work available for verification and delivery.
    const b1Text = "bridge first target hydrated";
    const expB1 = {
      workspace_id: "ws-safety", root_id: "root-bridge-1", source_version: "v1",
      content_digest: DIG_P, start_byte: 0, end_byte: Buffer.byteLength(b1Text, "utf8"), text: b1Text
    };
    const catB1 = issueHostSpanCatalog(expB1, {
      requested_subspans: [{ rel_start: 0, rel_end: Buffer.byteLength(b1Text, "utf8") }]
    });
    const obsB1 = admitGroundedObservation(catB1, {
      observation_id: "obs-bridge-1", task_revision: "rev-loop-safety", root_id: "root-bridge-1",
      source_version: "v1", content_digest: DIG_P,
      mention_span_id: requireHostSpan(catB1, b1Text).span_id,
      canonical_key: "bridge-first", compatibility_keys: ["bridge"],
      subject_match: "true", category_match: "true",
      realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (obsB1.status !== "admitted") throw new Error(obsB1.reason);
    const bridgeTarget1 = sourceRecallTarget({
      workspace_id: "ws-safety", root_kind: "source_record", root_id: "root-bridge-1",
      source_version: "v1", content_digest: DIG_P, evidence_object_id: null
    });
    const bridgeTarget2 = sourceRecallTarget({
      workspace_id: "ws-safety", root_kind: "source_record", root_id: "root-bridge-2",
      source_version: "v1", content_digest: DIG_C, evidence_object_id: null
    });
    const reserve2 = framingReserve(2);
    for (const { allowance, expectedRoots } of [
      { allowance: 23, expectedRoots: [] },
      { allowance: 84, expectedRoots: ["root-seed"] },
      { allowance: 512, expectedRoots: ["root-seed", "root-bridge-1"] }
    ]) {
      const sourceRootCalls: string[] = [];
      const partialCost = new RequestCostLedger();
      const partialLoopReq = makeLoopReq({
        nominateSources: () => ({
          result: null, witness: [], admitted_roots: [bridgeTarget1, bridgeTarget2],
          acquisition_resources: { work: 1, memory_bytes: 64, native_bytes: 64, sql_internal_work: "unknown" }
        }),
        sourceRoot: (req) => {
          if (req.rootId === "root-bridge-2") {
            return { row: null, unavailable: false, resourceLimited: true, rowsRead: 0, nativeWork: 0, bytesRead: 0 };
          }
          sourceRootCalls.push(req.rootId);
          const isSeed = req.rootId === "root-seed";
          const txt = isSeed ? seedText : b1Text;
          return {
            row: {
              kind: "source_record", workspace_id: "ws-safety", root_id: req.rootId,
              revision: "v1", digest: isSeed ? DIG_U : DIG_P, evidence_object_id: null, scope_class: "project",
              content: txt, content_start: 0, content_end: Buffer.byteLength(txt, "utf8"),
              content_complete: true, original_complete: true, event_time: "2023-09-15T00:00:00.000Z"
            },
            unavailable: false, rowsRead: 1, nativeWork: 7, bytesRead: Buffer.byteLength(txt, "utf8")
          };
        }
      });
      const runPartial = () => runTaskEvidenceObservationLoop({
        input: {
          ...partialLoopReq,
          budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: reserve2 + allowance, memory_bytes: 256_000,
            page_budget: 2, finalization_reserve: reserve2, min_envelope: 2 },
          task_evidence: { mode: "select", contract, observations: [obsSeed.observation], max_observation_steps: 2 }
        } as unknown as ConditionalFieldRecallRequest,
        initialIndex: cloneIndexWithAsOf(seedRun.index.as_of ?? "2023-10-01T00:00:00.000Z"),
        cost: partialCost,
        executionReceipt: seedRun.execution_receipt,
        deliveryId: `del-partial-retain-${allowance}`,
        requestDigest: `req-partial-retain-${allowance}`
      });
      if (expectedRoots.length === 0) {
        expect(runPartial).toThrow(CoreError);
        expect(sourceRootCalls).toEqual([]);
        expect(partialCost.totalBudgetWork()).toBeLessThanOrEqual(reserve2 + allowance);
        continue;
      }
      const partialLoop = runPartial();
      const wire = encodeRecallAssembly(partialLoop.index, captureIndexPreviews(partialLoop.index, {}, "ws-safety"),
        captureIndexSourceMetadata(partialLoop.index), 8_192, `del-partial-retain-${allowance}`, undefined,
        partialLoop.surface?.member_index, new SourceSemanticResourceLedger({ work_units: 10_000, memory_bytes: 1_000_000 }));
      expect(sourceRootCalls, String(allowance)).toEqual(["root-bridge-1"]);
      expect(wire.results.flatMap((row) => row.target.kind === "source_evidence" && row.payload_available === true
        ? [row.target.root_id] : [])).toEqual(expectedRoots);
      expect(wire.results.some((row) => row.content_preview.includes(b1Text))).toBe(expectedRoots.length > 1);
      const session = partialLoop.execution_receipt.verified_session;
      expect(session?.settled_action_keys).toEqual([]);
      expect(session?.delivered_action_gains ?? []).toEqual(expectedRoots.length > 1
        ? [expect.objectContaining({ covered_bytes: Buffer.byteLength(b1Text), admitted_observations: 0 })]
        : []);
      expect(partialLoop.execution_receipt.task_delivery_receipt?.execution_stop_reason).toBe("budget_exhausted");
      expect(partialLoop.execution_receipt.task_delivery_receipt?.resource_vector.open_actions_taken).toBe(1);
      expect(partialCost.totalBudgetWork()).toBeLessThanOrEqual(reserve2 + allowance);
    }

    // (e) hydrateCallerPinnedObservations hydrates caller-submitted pinned GroundedObservation roots absent from initialIndex into delivery & receipt
    const pinnedLoop = runTaskEvidenceObservationLoop({
      input: {
        ...makeLoopReq({
          sourceRoot: (req) => {
            const isSeed = req.rootId === "root-seed";
            const txt = isSeed ? seedText : b1Text;
            return {
              row: {
                kind: "source_record", workspace_id: "ws-safety", root_id: req.rootId,
                revision: "v1", digest: isSeed ? DIG_U : DIG_P, evidence_object_id: null, scope_class: "project",
                content: txt, content_start: 0, content_end: Buffer.byteLength(txt, "utf8"),
                content_complete: true, original_complete: true, event_time: "2023-09-15T00:00:00.000Z"
              },
              unavailable: false, rowsRead: 1, bytesRead: Buffer.byteLength(txt, "utf8")
            };
          }
        }),
        task_evidence: { mode: "select", contract, observations: [obsSeed.observation, obsB1.observation], max_observation_steps: 0 }
      } as unknown as ConditionalFieldRecallRequest,
      initialIndex: seedRun.index,
      cost: new RequestCostLedger(),
      executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-pinned-prehydrate",
      requestDigest: "req-pinned-prehydrate"
    });
    expect(pinnedLoop.index.entries.map((e) => e.target.kind === "source_evidence" ? e.target.root_id : "")).toEqual(["root-seed", "root-bridge-1"]);
    expect(pinnedLoop.execution_receipt.task_delivery_receipt?.selected_roots).toEqual(["root-seed", "root-bridge-1"]);
    expect(pinnedLoop.execution_receipt.task_delivery_receipt?.observed_count_bounds).toMatchObject({ min: 1, max: 2 });
  });

  it("hydrates missing pool slot in executeOpenAt when pin matches and fails closed on pin mismatch", () => {
    const target = sourceRecallTarget({
      workspace_id: "ws-safety", root_kind: "source_record", root_id: "root-open-missing",
      source_version: "v1", content_digest: DIG_P, evidence_object_id: null
    });
    const gap = {
      kind: "open_at" as const,
      root_id: target.root_id,
      byte_offset: 0,
      target: {
        kind: "pinned_source" as const,
        workspace_id: "ws-safety",
        root_id: target.root_id,
        source_version: "v1",
        content_digest: DIG_P,
        delivery_id: "del-1",
        label: "R01"
      }
    };
    const mismatchPool = { byRoot: new Map<string, PoolSlot>() };
    const mismatchRes = executeGapAction({
      input: makeBaseInput({
        sourceRoot: () => ({
          row: {
            kind: "source_record", workspace_id: "ws-safety", root_id: target.root_id,
            revision: "v2", digest: DIG_P, evidence_object_id: null, scope_class: "project",
            content: "stale revision text", content_start: 0, content_end: 19,
            content_complete: true, original_complete: true, event_time: INTERPRETATION_CLOCK
          },
          unavailable: false, rowsRead: 1, bytesRead: 19
        })
      }),
      gap,
      pool: mismatchPool,
      budgetMaxTokens: 4096,
      cost: new RequestCostLedger()
    });
    expect(mismatchRes.outcome).toBe("read_failed");
    expect(mismatchPool.byRoot.has(target.root_id)).toBe(false);

    const okPool = { byRoot: new Map<string, PoolSlot>() };
    const okRes = executeGapAction({
      input: makeBaseInput({
        sourceRoot: () => ({
          row: {
            kind: "source_record", workspace_id: "ws-safety", root_id: target.root_id,
            revision: "v1", digest: DIG_P, evidence_object_id: null, scope_class: "project",
            content: "hydrated missing slot", content_start: 0, content_end: 21,
            content_complete: true, original_complete: true, event_time: INTERPRETATION_CLOCK
          },
          unavailable: false, rowsRead: 1, bytesRead: 21
        })
      }),
      gap,
      pool: okPool,
      budgetMaxTokens: 4096,
      cost: new RequestCostLedger()
    });
    expect(okRes.outcome).toBe("observed");
    expect(okRes.addedRootIds).toEqual([target.root_id]);
    expect(okPool.byRoot.get(target.root_id)?.preview).toBe("hydrated missing slot");
  });

  it("enforces result_kind_view=memory_only and since filter across prehydration and gap hydration (Sol #1)", () => {
    const seedText = "bridge anchor note";
    const otherText = "bridge late target";
    const expSeed = {
      workspace_id: "ws-safety", root_id: "root-seed", source_version: "v1",
      content_digest: DIG_U, start_byte: 0, end_byte: Buffer.byteLength(seedText, "utf8"), text: seedText
    };
    const catSeed = issueHostSpanCatalog(expSeed, { requested_subspans: [{ rel_start: 0, rel_end: Buffer.byteLength(seedText, "utf8") }] });
    const obsSeed = admitGroundedObservation(catSeed, {
      observation_id: "obs-sol1-seed", task_revision: "rev-sol1", root_id: "root-seed",
      source_version: "v1", content_digest: DIG_U, mention_span_id: requireHostSpan(catSeed, seedText).span_id,
      canonical_key: "anchor", compatibility_keys: ["bridge"],
      subject_match: "true", category_match: "unknown", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    const expOther = {
      workspace_id: "ws-safety", root_id: "root-sol1-other", source_version: "v1",
      content_digest: DIG_P, start_byte: 0, end_byte: Buffer.byteLength(otherText, "utf8"), text: otherText
    };
    const catOther = issueHostSpanCatalog(expOther, { requested_subspans: [{ rel_start: 0, rel_end: Buffer.byteLength(otherText, "utf8") }] });
    const obsOther = admitGroundedObservation(catOther, {
      observation_id: "obs-sol1-other", task_revision: "rev-sol1", root_id: "root-sol1-other",
      source_version: "v1", content_digest: DIG_P, mention_span_id: requireHostSpan(catOther, otherText).span_id,
      canonical_key: "other", compatibility_keys: ["bridge"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (obsSeed.status !== "admitted" || obsOther.status !== "admitted") throw new Error("admit failed");
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-sol1", query_digest: "qd-sol1",
      query_tokens: ["bridge"], objective: { kind: "exact_count" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"], declared_scope: { domain_id: "dom-sol1", scope_kind: "open_corpus" }
    };
    const seedRow = {
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-seed",
      revision: "v1", digest: DIG_U, evidence_object_id: null, scope_class: "project",
      content: seedText, content_start: 0, content_end: Buffer.byteLength(seedText, "utf8"),
      content_complete: true, original_complete: true, event_time: "2023-09-25T00:00:00.000Z"
    };
    const otherTarget = sourceRecallTarget({
      workspace_id: "ws-safety", root_kind: "source_record", root_id: "root-sol1-other",
      source_version: "v1", content_digest: DIG_P, evidence_object_id: null
    });
    const seedRun = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety", query_text: "bridge", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 4, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 8192, max_encoded_bytes: 32_768 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: "2023-10-01T00:00:00.000Z", as_of: "2023-10-01T00:00:00.000Z", expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers: {
        sourceRoots: () => ({ rows: [seedRow], nativeVisits: 1, nativeBytes: 18, rowsRead: 1, bytesRead: 18, truncated: false, unavailable: false }),
        sourceRoot: () => ({ row: seedRow, unavailable: false, rowsRead: 1, bytesRead: 18 })
      },
      task_evidence: { mode: "select", contract, observations: [obsSeed.observation], max_observation_steps: 0 }
    } as unknown as ConditionalFieldRecallRequest);

    const readers = {
      nominateSources: () => ({ result: null, witness: [], admitted_roots: [otherTarget] }),
      sourceRoot: (req: { rootId: string }) => ({
        row: {
          kind: "source_record" as const, workspace_id: "ws-safety", root_id: req.rootId,
          revision: "v1", digest: req.rootId === "root-seed" ? DIG_U : DIG_P, evidence_object_id: null, scope_class: "project",
          content: req.rootId === "root-seed" ? seedText : otherText,
          content_start: 0, content_end: req.rootId === "root-seed" ? 18 : 18,
          content_complete: true, original_complete: true, event_time: "2023-09-15T00:00:00.000Z"
        },
        unavailable: false, rowsRead: 1, bytesRead: 18
      })
    };

    for (const extra of [{ result_kind_view: "memory_only" as const }, { since: "2023-09-22T00:00:00.000Z" }]) {
      const preRes = runTaskEvidenceObservationLoop({
        input: {
          workspace_id: "ws-safety", query_text: "bridge", authorized_scopes: ["project"],
          budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 4, finalization_reserve: 10, min_envelope: 2 },
          delivery_budget: { max_total_tokens: 8192, max_encoded_bytes: 32_768 },
          snapshot_id: seedRun.index.snapshot_id, interpretation_clock: "2023-10-01T00:00:00.000Z", as_of: "2023-10-01T00:00:00.000Z", expires_at: FAR_FUTURE_EXPIRY,
          enumeration_policy: "native_query", response_view: "full", readers, ...extra,
          task_evidence: { mode: "select", contract, observations: [obsSeed.observation, obsOther.observation], max_observation_steps: 2 }
        } as unknown as ConditionalFieldRecallRequest,
        initialIndex: seedRun.index, cost: new RequestCostLedger(), executionReceipt: seedRun.execution_receipt,
        deliveryId: "del-sol1-pre", requestDigest: "req-sol1-pre"
      });
      expect(preRes.index.entries.map((e) => e.target.kind === "source_evidence" ? e.target.root_id : "")).toEqual(["root-seed"]);

      const gapPool = { byRoot: new Map<string, PoolSlot>() };
      const gapRes = executeGapAction({
        input: { ...makeBaseInput(readers), ...extra } as unknown as ConditionalFieldRecallRequest,
        gap: { kind: "bridge_recall", query_hint: "bridge", bridge_tokens: ["bridge"] },
        pool: gapPool, budgetMaxTokens: 4096, cost: new RequestCostLedger()
      });
      expect(gapRes.addedRootIds).toEqual([]);
      expect(gapPool.byRoot.has("root-sol1-other")).toBe(false);
    }
  });

  it("rejects incremental fallback when max_total_tokens causes encodeIndexResults to omit Target #1 (Sol #2)", () => {
    const seedText = "bridge seed";
    const longTargetText = `bridge second ${"detail ".repeat(26)}`;
    const expSeed = {
      workspace_id: "ws-safety", root_id: "root-seed", source_version: "v1",
      content_digest: DIG_U, start_byte: 0, end_byte: Buffer.byteLength(seedText, "utf8"), text: seedText
    };
    const catSeed = issueHostSpanCatalog(expSeed, { requested_subspans: [{ rel_start: 0, rel_end: Buffer.byteLength(seedText, "utf8") }] });
    const obsSeed = admitGroundedObservation(catSeed, {
      observation_id: "obs-sol2-seed", task_revision: "rev-sol2", root_id: "root-seed",
      source_version: "v1", content_digest: DIG_U, mention_span_id: requireHostSpan(catSeed, seedText).span_id,
      canonical_key: "seed", compatibility_keys: ["bridge"],
      subject_match: "true", category_match: "unknown", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (obsSeed.status !== "admitted") throw new Error(obsSeed.reason);
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-sol2", query_digest: "qd-sol2",
      query_tokens: ["bridge"], objective: { kind: "exact_count" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"], declared_scope: { domain_id: "dom-sol2", scope_kind: "open_corpus" }
    };
    const seedRow = {
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-seed",
      revision: "v1", digest: DIG_U, evidence_object_id: null, scope_class: "project",
      content: seedText, content_start: 0, content_end: Buffer.byteLength(seedText, "utf8"),
      content_complete: true, original_complete: true, event_time: "2023-09-01T00:00:00.000Z"
    };
    const seedRun = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety", query_text: "bridge", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 10, min_envelope: 2 },
      delivery_budget: { max_total_tokens: 320, max_encoded_bytes: 32_768 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: "2023-10-01T00:00:00.000Z", as_of: "2023-10-01T00:00:00.000Z", expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers: {
        sourceRoots: () => ({ rows: [seedRow], nativeVisits: 1, nativeBytes: 11, rowsRead: 1, bytesRead: 11, truncated: false, unavailable: false }),
        sourceRoot: () => ({ row: seedRow, unavailable: false, rowsRead: 1, bytesRead: 11 })
      },
      task_evidence: { mode: "select", contract, observations: [obsSeed.observation], max_observation_steps: 0 }
    } as unknown as ConditionalFieldRecallRequest);

    const target2 = sourceRecallTarget({
      workspace_id: "ws-safety", root_kind: "source_record", root_id: "root-sol2-omit",
      source_version: "v1", content_digest: DIG_P, evidence_object_id: null
    });
    const reserve2 = framingReserve(2);
    const calls: string[] = [];
    const fitArgs = {
      input: {
        workspace_id: "ws-safety", query_text: "bridge", authorized_scopes: ["project"],
        budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: reserve2 + 176, memory_bytes: 256_000, page_budget: 2, finalization_reserve: reserve2, min_envelope: 2 },
        delivery_budget: { max_total_tokens: 320, max_encoded_bytes: 32_768 },
        snapshot_id: seedRun.index.snapshot_id, interpretation_clock: "2023-10-01T00:00:00.000Z", as_of: "2023-10-01T00:00:00.000Z", expires_at: FAR_FUTURE_EXPIRY,
        enumeration_policy: "native_query", response_view: "full",
        readers: {
          nominateSources: () => ({
            result: null, witness: [], admitted_roots: [target2],
            acquisition_resources: { work: 1, memory_bytes: 64, native_bytes: 64, sql_internal_work: "unknown" }
          }),
          sourceRoot: (req: { rootId: string }) => {
            calls.push(req.rootId);
            return { row: {
              kind: "source_record", workspace_id: "ws-safety", root_id: req.rootId,
              revision: "v1", digest: req.rootId === "root-seed" ? DIG_U : DIG_P, evidence_object_id: null, scope_class: "project",
              content: req.rootId === "root-seed" ? seedText : longTargetText,
              content_start: 0, content_end: req.rootId === "root-seed" ? Buffer.byteLength(seedText, "utf8") : Buffer.byteLength(longTargetText, "utf8"),
              content_complete: true, original_complete: true, event_time: "2023-09-15T00:00:00.000Z"
            },
            unavailable: false, rowsRead: 1, nativeWork: 5, bytesRead: 64 };
          }
        },
        task_evidence: { mode: "select", contract, observations: [obsSeed.observation], max_observation_steps: 2 }
      } as unknown as ConditionalFieldRecallRequest,
      initialIndex: seedRun.index, cost: new RequestCostLedger(), executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-sol2", requestDigest: "req-sol2"
    };
    expect(() => runTaskEvidenceObservationLoop({ ...fitArgs, cost: new RequestCostLedger(),
      input: { ...fitArgs.input, budget: { ...fitArgs.input.budget, work_units: reserve2 + 7 } }
    })).toThrow("Recall public envelope framing interrupted");
    expect(calls).toEqual([]);
    const loopRes = runTaskEvidenceObservationLoop(fitArgs);
    expect(calls).toContain(target2.root_id);
    expect(loopRes.index.entries.map((e) => e.target.kind === "source_evidence" ? e.target.root_id : "")).toEqual(["root-seed"]);
    expect(loopRes.execution_receipt.task_delivery_receipt?.selected_roots).toEqual(["root-seed"]);
    expect(loopRes.execution_receipt.task_delivery_receipt?.within_wire_budget).toBe(true);
  });

  it("admits resourceLimited 4KiB prefix containing Pin #1 mention and continues to Pin #2; keeps steps_taken=0 on zero-step refusal (Sol #3)", () => {
    const prefix4k = `pin1 anchor ${"p".repeat(4084)}`;
    const pin2Text = "pin2 full body";
    const seedText = "seed anchor";
    const expSeed = {
      workspace_id: "ws-safety", root_id: "root-seed", source_version: "v1",
      content_digest: DIG_U, start_byte: 0, end_byte: Buffer.byteLength(seedText, "utf8"), text: seedText
    };
    const catSeed = issueHostSpanCatalog(expSeed, { requested_subspans: [{ rel_start: 0, rel_end: Buffer.byteLength(seedText, "utf8") }] });
    const obsSeed = admitGroundedObservation(catSeed, {
      observation_id: "obs-sol3-seed", task_revision: "rev-sol3", root_id: "root-seed",
      source_version: "v1", content_digest: DIG_U, mention_span_id: requireHostSpan(catSeed, seedText).span_id,
      canonical_key: "seed", compatibility_keys: ["anchor"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    const expPin1 = {
      workspace_id: "ws-safety", root_id: "root-pin1", source_version: "v1",
      content_digest: DIG_P, start_byte: 0, end_byte: 4096, text: prefix4k
    };
    const catPin1 = issueHostSpanCatalog(expPin1, { requested_subspans: [{ rel_start: 0, rel_end: 11 }] });
    const obsPin1 = admitGroundedObservation(catPin1, {
      observation_id: "obs-sol3-pin1", task_revision: "rev-sol3", root_id: "root-pin1",
      source_version: "v1", content_digest: DIG_P, mention_span_id: requireHostSpan(catPin1, "pin1 anchor").span_id,
      canonical_key: "pin1", compatibility_keys: ["anchor"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    const expPin2 = {
      workspace_id: "ws-safety", root_id: "root-pin2", source_version: "v1",
      content_digest: DIG_C, start_byte: 0, end_byte: Buffer.byteLength(pin2Text, "utf8"), text: pin2Text
    };
    const catPin2 = issueHostSpanCatalog(expPin2, { requested_subspans: [{ rel_start: 0, rel_end: Buffer.byteLength(pin2Text, "utf8") }] });
    const obsPin2 = admitGroundedObservation(catPin2, {
      observation_id: "obs-sol3-pin2", task_revision: "rev-sol3", root_id: "root-pin2",
      source_version: "v1", content_digest: DIG_C, mention_span_id: requireHostSpan(catPin2, pin2Text).span_id,
      canonical_key: "pin2", compatibility_keys: ["anchor"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (obsSeed.status !== "admitted" || obsPin1.status !== "admitted" || obsPin2.status !== "admitted") throw new Error("admit failed");
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-sol3", query_digest: "qd-sol3",
      query_tokens: ["anchor"], objective: { kind: "exact_count" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"], declared_scope: { domain_id: "dom-sol3", scope_kind: "open_corpus" }
    };
    const seedRow = {
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-seed",
      revision: "v1", digest: DIG_U, evidence_object_id: null, scope_class: "project",
      content: seedText, content_start: 0, content_end: Buffer.byteLength(seedText, "utf8"),
      content_complete: true, original_complete: true, event_time: "2023-09-01T00:00:00.000Z"
    };
    const seedRun = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety", query_text: "anchor", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 4, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 16_384, max_encoded_bytes: 65_536 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: "2023-10-01T00:00:00.000Z", as_of: "2023-10-01T00:00:00.000Z", expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers: {
        sourceRoots: () => ({ rows: [seedRow], nativeVisits: 1, nativeBytes: 11, rowsRead: 1, bytesRead: 11, truncated: false, unavailable: false }),
        sourceRoot: () => ({ row: seedRow, unavailable: false, rowsRead: 1, bytesRead: 11 })
      },
      task_evidence: { mode: "select", contract, observations: [obsSeed.observation], max_observation_steps: 0 }
    } as unknown as ConditionalFieldRecallRequest);

    const partialLoop = runTaskEvidenceObservationLoop({
      input: {
        workspace_id: "ws-safety", query_text: "anchor", authorized_scopes: ["project"],
        budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 4, finalization_reserve: 10, min_envelope: 2 },
        delivery_budget: { max_total_tokens: 16_384, max_encoded_bytes: 65_536 },
        snapshot_id: seedRun.index.snapshot_id, interpretation_clock: "2023-10-01T00:00:00.000Z", as_of: "2023-10-01T00:00:00.000Z", expires_at: FAR_FUTURE_EXPIRY,
        enumeration_policy: "native_query", response_view: "full",
        readers: {
          sourceRoot: (req: { rootId: string }) => {
            if (req.rootId === "root-pin1") {
              return {
                row: {
                  kind: "source_record", workspace_id: "ws-safety", root_id: "root-pin1",
                  revision: "v1", digest: DIG_P, evidence_object_id: null, scope_class: "project",
                  content: prefix4k, content_start: 0, content_end: 4096,
                  content_complete: false, original_complete: true, event_time: "2023-09-10T00:00:00.000Z"
                },
                unavailable: false, resourceLimited: true, rowsRead: 1, bytesRead: 4096
              };
            }
            const txt = req.rootId === "root-seed" ? seedText : pin2Text;
            return {
              row: {
                kind: "source_record", workspace_id: "ws-safety", root_id: req.rootId,
                revision: "v1", digest: req.rootId === "root-seed" ? DIG_U : DIG_C, evidence_object_id: null, scope_class: "project",
                content: txt, content_start: 0, content_end: Buffer.byteLength(txt, "utf8"),
                content_complete: true, original_complete: true, event_time: "2023-09-11T00:00:00.000Z"
              },
              unavailable: false, rowsRead: 1, bytesRead: Buffer.byteLength(txt, "utf8")
            };
          }
        },
        task_evidence: { mode: "select", contract, observations: [obsSeed.observation, obsPin1.observation, obsPin2.observation], max_observation_steps: 0 }
      } as unknown as ConditionalFieldRecallRequest,
      initialIndex: seedRun.index, cost: new RequestCostLedger(), executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-sol3-partial", requestDigest: "req-sol3-partial"
    });
    const pin1Entry = partialLoop.index.entries.find((e) => e.target.kind === "source_evidence" && e.target.root_id === "root-pin1");
    expect(pin1Entry?.target.kind === "source_evidence" ? pin1Entry.target.span?.content_complete : undefined).toBe(false);
    expect(partialLoop.index.entries.map((e) => e.target.kind === "source_evidence" ? e.target.root_id : "")).toEqual(["root-seed", "root-pin1", "root-pin2"]);

    // Zero-step prehydration refusal keeps steps_taken=0 and open_actions_taken=0 while reporting budget_exhausted
    const zeroStepRefusal = runTaskEvidenceObservationLoop({
      input: {
        workspace_id: "ws-safety", query_text: "anchor", authorized_scopes: ["project"],
        budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 4, finalization_reserve: 10, min_envelope: 2 },
        delivery_budget: { max_total_tokens: 16_384, max_encoded_bytes: 65_536 },
        snapshot_id: seedRun.index.snapshot_id, interpretation_clock: "2023-10-01T00:00:00.000Z", as_of: "2023-10-01T00:00:00.000Z", expires_at: FAR_FUTURE_EXPIRY,
        enumeration_policy: "native_query", response_view: "full",
        readers: {
          sourceRoot: (req: { rootId: string }) => {
            if (req.rootId === "root-pin1") {
              return { row: null, unavailable: false, resourceLimited: true, rowsRead: 1, bytesRead: 0 };
            }
            return { row: seedRow, unavailable: false, rowsRead: 1, bytesRead: 11 };
          }
        },
        task_evidence: { mode: "select", contract, observations: [obsSeed.observation, obsPin1.observation], max_observation_steps: 0 }
      } as unknown as ConditionalFieldRecallRequest,
      initialIndex: seedRun.index, cost: new RequestCostLedger(), executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-sol3-zero", requestDigest: "req-sol3-zero"
    });
    expect(zeroStepRefusal.execution_receipt.verified_session?.steps_taken).toBe(0);
    expect(zeroStepRefusal.execution_receipt.task_delivery_receipt?.resource_vector.open_actions_taken).toBe(0);
    expect(zeroStepRefusal.execution_receipt.task_delivery_receipt?.execution_status).toBe("budget_exhausted");
    expect(zeroStepRefusal.execution_receipt.task_delivery_receipt?.execution_stop_reason).toBe("budget_exhausted");
  });

  it("omits unavailable or resourceLimited candidate reads from evaluated_pins so funded prehydration retries them (Sol #5)", () => {
    const seedText = "seed anchor";
    const retryText = "retry target body";
    const expSeed = {
      workspace_id: "ws-safety", root_id: "root-seed", source_version: "v1",
      content_digest: DIG_U, start_byte: 0, end_byte: Buffer.byteLength(seedText, "utf8"), text: seedText
    };
    const catSeed = issueHostSpanCatalog(expSeed, { requested_subspans: [{ rel_start: 0, rel_end: Buffer.byteLength(seedText, "utf8") }] });
    const obsSeed = admitGroundedObservation(catSeed, {
      observation_id: "obs-sol5-seed", task_revision: "rev-sol5", root_id: "root-seed",
      source_version: "v1", content_digest: DIG_U, mention_span_id: requireHostSpan(catSeed, seedText).span_id,
      canonical_key: "seed", compatibility_keys: ["anchor"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    const expRetry = {
      workspace_id: "ws-safety", root_id: "root-retry", source_version: "v1",
      content_digest: DIG_P, start_byte: 0, end_byte: Buffer.byteLength(retryText, "utf8"), text: retryText
    };
    const catRetry = issueHostSpanCatalog(expRetry, { requested_subspans: [{ rel_start: 0, rel_end: Buffer.byteLength(retryText, "utf8") }] });
    const obsRetry = admitGroundedObservation(catRetry, {
      observation_id: "obs-sol5-retry", task_revision: "rev-sol5", root_id: "root-retry",
      source_version: "v1", content_digest: DIG_P, mention_span_id: requireHostSpan(catRetry, retryText).span_id,
      canonical_key: "retry", compatibility_keys: ["anchor"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (obsSeed.status !== "admitted" || obsRetry.status !== "admitted") throw new Error("admit failed");
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-sol5", query_digest: "qd-sol5",
      query_tokens: ["anchor"], objective: { kind: "exact_count" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"], declared_scope: { domain_id: "dom-sol5", scope_kind: "open_corpus" }
    };
    const seedRow = {
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-seed",
      revision: "v1", digest: DIG_U, evidence_object_id: null, scope_class: "project",
      content: seedText, content_start: 0, content_end: Buffer.byteLength(seedText, "utf8"),
      content_complete: true, original_complete: true, event_time: "2023-09-01T00:00:00.000Z"
    };
    const retryRow = {
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-retry",
      revision: "v1", digest: DIG_P, evidence_object_id: null, scope_class: "project",
      content: retryText, content_start: 0, content_end: Buffer.byteLength(retryText, "utf8"),
      content_complete: true, original_complete: true, event_time: "2023-09-02T00:00:00.000Z"
    };
    let retryReadCount = 0;
    let seedReadCount = 0;
    const res = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety", query_text: "anchor", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 8192, max_encoded_bytes: 32_768 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: "2023-10-01T00:00:00.000Z", as_of: "2023-10-01T00:00:00.000Z", expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers: {
        sourceRoots: () => ({
          rows: [
            seedRow,
            {
              kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-retry",
              revision: "v1", digest: DIG_P, evidence_object_id: null, scope_class: "project",
              content: undefined, event_time: "2023-09-02T00:00:00.000Z"
            }
          ],
          nativeVisits: 2, nativeBytes: 28, rowsRead: 2, bytesRead: 28, truncated: false, unavailable: false
        }),
        sourceRoot: (req: { rootId: string }) => {
          if (req.rootId === "root-retry") {
            retryReadCount += 1;
            if (retryReadCount === 1) {
              return { row: null, unavailable: false, resourceLimited: true, rowsRead: 1, bytesRead: 0 };
            }
            return { row: retryRow, unavailable: false, rowsRead: 1, bytesRead: Buffer.byteLength(retryText, "utf8") };
          }
          seedReadCount += 1;
          return { row: seedRow, unavailable: false, rowsRead: 1, bytesRead: Buffer.byteLength(seedText, "utf8") };
        }
      },
      task_evidence: { mode: "select", contract, observations: [obsSeed.observation, obsRetry.observation], max_observation_steps: 0 }
    } as unknown as ConditionalFieldRecallRequest);
    const diag = readSelectionDiagnostics(res.index);
    const evaluatedPins = diag?.evaluated_pins?.map((key) => JSON.parse(key) as unknown);
    expect(evaluatedPins).toContainEqual(["ws-safety", "root-seed", "v1", DIG_U]);
    expect(evaluatedPins).not.toContainEqual(["ws-safety", "root-retry", "v1", DIG_P]);
    expect(res.index.entries.map((e) => e.target.kind === "source_evidence" ? e.target.root_id : "")).toEqual(["root-seed", "root-retry"]);
    expect(retryReadCount).toBe(2);
    expect(seedReadCount).toBeLessThanOrEqual(2);
  });

  it("caps aggregate candidate reads within childMeter.bytes and charges cached outcome footprint (Sol P1 #1)", () => {
    const body = "a".repeat(1024);
    const makeRow = (id: string, digest: string) => ({
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: id,
      revision: "v1", digest, evidence_object_id: null, scope_class: "project",
      content: body, content_start: 0, content_end: 1024, content_complete: true, original_complete: true,
      event_time: "2023-09-01T00:00:00.000Z"
    });
    const exp1 = { workspace_id: "ws-safety", root_id: "root-cap-1", source_version: "v1", content_digest: DIG_U, start_byte: 0, end_byte: 1024, text: body };
    const cat1 = issueHostSpanCatalog(exp1, { requested_subspans: [{ rel_start: 0, rel_end: 16 }] });
    const obs1 = admitGroundedObservation(cat1, {
      observation_id: "obs-sol-p1-1", task_revision: "rev-p1-1", root_id: "root-cap-1",
      source_version: "v1", content_digest: DIG_U, mention_span_id: requireHostSpan(cat1, "aaaaaaaaaaaaaaaa").span_id,
      canonical_key: "cand-1", compatibility_keys: ["anchor"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (obs1.status !== "admitted") throw new Error("admit failed");
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-p1-1", query_digest: "qd-p1-1",
      query_tokens: ["anchor"], objective: { kind: "exact_count" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"], declared_scope: { domain_id: "dom-p1-1", scope_kind: "open_corpus" }
    };
    const seenNativeLimits: number[] = [];
    let sourceRootCalls = 0;
    // With memory_bytes=5_000 and page_budget=1, childMeter gets ~2_000 bytes, so candidate reads stop after <=2 of 4 roots.
    const res = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety", query_text: "anchor", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 5_000, page_budget: 1, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 8192, max_encoded_bytes: 32_768 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: "2023-10-01T00:00:00.000Z", as_of: "2023-10-01T00:00:00.000Z", expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers: {
        sourceRoots: () => ({
          rows: [
            { ...makeRow("root-cap-1", DIG_U), content: undefined },
            { ...makeRow("root-cap-2", DIG_P), content: undefined },
            { ...makeRow("root-cap-3", DIG_C), content: undefined },
            { ...makeRow("root-cap-4", DIG_U), content: undefined }
          ],
          nativeVisits: 4, nativeBytes: 120, rowsRead: 4, bytesRead: 120, truncated: false, unavailable: false
        }),
        sourceRoot: (req: { rootId: string; byteLimit: number; nativeByteLimit: number }) => {
          sourceRootCalls += 1;
          seenNativeLimits.push(req.nativeByteLimit);
          const dig = req.rootId === "root-cap-2" ? DIG_P : req.rootId === "root-cap-3" ? DIG_C : DIG_U;
          return { row: makeRow(req.rootId, dig), unavailable: false, rowsRead: 1, bytesRead: 1024 };
        }
      },
      task_evidence: { mode: "select", contract, observations: [obs1.observation], max_observation_steps: 0 }
    } as unknown as ConditionalFieldRecallRequest);
    expect(sourceRootCalls).toBeLessThanOrEqual(3);
    expect(seenNativeLimits[0]).toBeGreaterThan(0);
    if (seenNativeLimits.length >= 2) {
      expect(seenNativeLimits[1]).toBeLessThan(seenNativeLimits[0]!);
    }
    expect(res.execution_receipt.actual?.charged_retained_bytes).toBeGreaterThan(128);
  });

  it("trims 4KiB SQLite prefix under source_disclosure overhead during repack so witness fits within_wire_budget (Sol P1 #2)", () => {
    const witnessPrefix = `bridge witness at head ${"x".repeat(4073)}`;
    expect(Buffer.byteLength(witnessPrefix, "utf8")).toBe(4096);
    const seedText = "seed";
    const expSeed = { workspace_id: "ws-safety", root_id: "root-seed", source_version: "v1", content_digest: DIG_U, start_byte: 0, end_byte: 4, text: seedText };
    const catSeed = issueHostSpanCatalog(expSeed, { requested_subspans: [{ rel_start: 0, rel_end: 4 }] });
    const obsSeed = admitGroundedObservation(catSeed, {
      observation_id: "obs-p1-2-seed", task_revision: "rev-p1-2", root_id: "root-seed",
      source_version: "v1", content_digest: DIG_U, mention_span_id: requireHostSpan(catSeed, seedText).span_id,
      canonical_key: "seed", compatibility_keys: ["bridge"],
      subject_match: "true", category_match: "false", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    const expLong = { workspace_id: "ws-safety", root_id: "root-4k-wit", source_version: "v1", content_digest: DIG_P, start_byte: 0, end_byte: 4096, text: witnessPrefix };
    const catLong = issueHostSpanCatalog(expLong, { requested_subspans: [{ rel_start: 0, rel_end: 22 }] });
    const obsLong = admitGroundedObservation(catLong, {
      observation_id: "obs-p1-2-wit", task_revision: "rev-p1-2", root_id: "root-4k-wit",
      source_version: "v1", content_digest: DIG_P, mention_span_id: requireHostSpan(catLong, "bridge witness at head").span_id,
      canonical_key: "target-wit", compatibility_keys: ["bridge"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (obsSeed.status !== "admitted" || obsLong.status !== "admitted") throw new Error("admit failed");
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-p1-2", query_digest: "qd-p1-2",
      query_tokens: ["bridge"], objective: { kind: "exact_count" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"], declared_scope: { domain_id: "dom-p1-2", scope_kind: "open_corpus" }
    };
    const seedRow = {
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-seed",
      revision: "v1", digest: DIG_U, evidence_object_id: null, scope_class: "project",
      content: seedText, content_start: 0, content_end: 4, content_complete: true, original_complete: true, event_time: "2023-09-01T00:00:00.000Z"
    };
    const seedRun = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety", query_text: "bridge", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 4096, max_encoded_bytes: 32_768 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: "2023-10-01T00:00:00.000Z", as_of: "2023-10-01T00:00:00.000Z", expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers: {
        sourceRoots: () => ({ rows: [seedRow], nativeVisits: 1, nativeBytes: 4, rowsRead: 1, bytesRead: 4, truncated: false, unavailable: false }),
        sourceRoot: () => ({ row: seedRow, unavailable: false, rowsRead: 1, bytesRead: 4 })
      },
      task_evidence: { mode: "select", contract, observations: [obsSeed.observation], max_observation_steps: 0 }
    } as unknown as ConditionalFieldRecallRequest);

    const loopRes = runTaskEvidenceObservationLoop({
      input: {
        workspace_id: "ws-safety", query_text: "bridge", authorized_scopes: ["project"],
        budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 1, finalization_reserve: 10, min_envelope: 2 },
        delivery_budget: { max_total_tokens: 4096, max_encoded_bytes: 32_768 },
        snapshot_id: seedRun.index.snapshot_id, interpretation_clock: "2023-10-01T00:00:00.000Z", as_of: "2023-10-01T00:00:00.000Z", expires_at: FAR_FUTURE_EXPIRY,
        enumeration_policy: "native_query", response_view: "full",
        readers: {
          sourceRoot: (req: { rootId: string }) => ({
            row: req.rootId === "root-4k-wit"
              ? {
                  kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-4k-wit",
                  revision: "v1", digest: DIG_P, evidence_object_id: null, scope_class: "project",
                  content: witnessPrefix, content_start: 0, content_end: 4096,
                  content_complete: false, original_complete: true, event_time: "2023-09-10T00:00:00.000Z"
                }
              : seedRow,
            unavailable: false, resourceLimited: req.rootId === "root-4k-wit", rowsRead: 1, bytesRead: req.rootId === "root-4k-wit" ? 4096 : 4
          })
        },
        task_evidence: { mode: "select", contract, observations: [obsSeed.observation, obsLong.observation], max_observation_steps: 0 }
      } as unknown as ConditionalFieldRecallRequest,
      initialIndex: seedRun.index, cost: new RequestCostLedger(), executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-p1-2", requestDigest: "req-p1-2"
    });
    const witEntry = loopRes.index.entries.find((e) => e.target.kind === "source_evidence" && e.target.root_id === "root-4k-wit");
    expect(witEntry).toBeDefined();
    expect(witEntry?.target.kind === "source_evidence" ? witEntry.target.span?.content_end : 0).toBeLessThan(4096);
    expect(witEntry?.target.kind === "source_evidence" ? witEntry.target.span?.content_complete : true).toBe(false);
    expect(loopRes.execution_receipt.task_delivery_receipt?.within_wire_budget).toBe(true);
    expect(loopRes.execution_receipt.task_delivery_receipt?.observed_count_bounds).toMatchObject({ min: 1, max: 1 });
  });

  it("does not add incomplete 0-4096 page to evaluated_pins when observation ends past 4096 and resumes at offset=4096 (Sol P2 #3)", () => {
    const fullText = `${"p".repeat(4200)}late anchor witness${"q".repeat(50)}`;
    const prefix4k = fullText.slice(0, 4096);
    const tailText = fullText.slice(4096);
    const expTail = { workspace_id: "ws-safety", root_id: "root-tail", source_version: "v1", content_digest: DIG_P, start_byte: 0, end_byte: Buffer.byteLength(fullText, "utf8"), text: fullText };
    const catTail = issueHostSpanCatalog(expTail, { requested_subspans: [{ rel_start: 4200, rel_end: 4219 }] });
    const obsTail = admitGroundedObservation(catTail, {
      observation_id: "obs-p2-3-tail", task_revision: "rev-p2-3", root_id: "root-tail",
      source_version: "v1", content_digest: DIG_P, mention_span_id: requireHostSpan(catTail, "late anchor witness").span_id,
      canonical_key: "late-wit", compatibility_keys: ["anchor"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (obsTail.status !== "admitted") throw new Error("admit failed");
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-p2-3", query_digest: "qd-p2-3",
      query_tokens: ["anchor"], objective: { kind: "exact_count" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"], declared_scope: { domain_id: "dom-p2-3", scope_kind: "open_corpus" }
    };
    const offsetsSeen: number[] = [];
    let allowTail = false;
    const readers = {
      sourceRoots: () => ({
        rows: [{
          kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-tail",
          revision: "v1", digest: DIG_P, evidence_object_id: null, scope_class: "project",
          content: undefined, event_time: "2023-09-01T00:00:00.000Z"
        }],
        nativeVisits: 1, nativeBytes: 10, rowsRead: 1, bytesRead: 10, truncated: false, unavailable: false
      }),
      sourceRoot: (req: { offset?: number }) => {
        const off = req.offset ?? 0;
        offsetsSeen.push(off);
        if (off === 0) {
          return {
            row: {
              kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-tail",
              revision: "v1", digest: DIG_P, evidence_object_id: null, scope_class: "project",
              content: prefix4k, content_start: 0, content_end: 4096,
              content_complete: false, original_complete: true, event_time: "2023-09-01T00:00:00.000Z"
            },
            unavailable: false, rowsRead: 1, bytesRead: 4096
          };
        }
        if (!allowTail) {
          return { row: null, unavailable: false, resourceLimited: true, rowsRead: 1, bytesRead: 0 };
        }
        return {
          row: {
            kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-tail",
            revision: "v1", digest: DIG_P, evidence_object_id: null, scope_class: "project",
            content: tailText, content_start: 4096, content_end: Buffer.byteLength(fullText, "utf8"),
            content_complete: true, original_complete: true, event_time: "2023-09-01T00:00:00.000Z"
          },
          unavailable: false, rowsRead: 1, bytesRead: Buffer.byteLength(tailText, "utf8")
        };
      }
    };
    const initialRun = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety", query_text: "anchor", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 16_384, max_encoded_bytes: 65_536 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: "2023-10-01T00:00:00.000Z", as_of: "2023-10-01T00:00:00.000Z", expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers,
      task_evidence: { mode: "select", contract, observations: [obsTail.observation], max_observation_steps: 0 }
    } as unknown as ConditionalFieldRecallRequest);

    expect(readSelectionDiagnostics(initialRun.index)?.evaluated_pins).toEqual([]);
    allowTail = true;
    const loopRes = runTaskEvidenceObservationLoop({
      input: {
        workspace_id: "ws-safety", query_text: "anchor", authorized_scopes: ["project"],
        budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 10, min_envelope: 2 },
        delivery_budget: { max_total_tokens: 16_384, max_encoded_bytes: 65_536 },
        snapshot_id: initialRun.index.snapshot_id, interpretation_clock: "2023-10-01T00:00:00.000Z", as_of: "2023-10-01T00:00:00.000Z", expires_at: FAR_FUTURE_EXPIRY,
        enumeration_policy: "native_query", response_view: "full",
        readers,
        task_evidence: { mode: "select", contract, observations: [obsTail.observation], max_observation_steps: 0 }
      } as unknown as ConditionalFieldRecallRequest,
      initialIndex: initialRun.index, cost: new RequestCostLedger(), executionReceipt: initialRun.execution_receipt,
      deliveryId: "del-p2-3", requestDigest: "req-p2-3"
    });
    expect(offsetsSeen).toContain(4096);
    expect(loopRes.execution_receipt.task_delivery_receipt?.observed_count_bounds).toMatchObject({ min: 1, max: 1 });
  });

  it("falls back to evidence_capsule when source_record returns unavailable: true during prehydration (Sol P2 #4)", () => {
    const seedText = "seed anchor";
    const capText = "capsule witness body";
    const expSeed = { workspace_id: "ws-safety", root_id: "root-seed", source_version: "v1", content_digest: DIG_U, start_byte: 0, end_byte: 11, text: seedText };
    const catSeed = issueHostSpanCatalog(expSeed, { requested_subspans: [{ rel_start: 0, rel_end: 11 }] });
    const obsSeed = admitGroundedObservation(catSeed, {
      observation_id: "obs-p2-4-seed", task_revision: "rev-p2-4", root_id: "root-seed",
      source_version: "v1", content_digest: DIG_U, mention_span_id: requireHostSpan(catSeed, seedText).span_id,
      canonical_key: "seed", compatibility_keys: ["anchor"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    const expCap = { workspace_id: "ws-safety", root_id: "root-cap-only", source_version: "v1", content_digest: DIG_C, start_byte: 0, end_byte: Buffer.byteLength(capText, "utf8"), text: capText };
    const catCap = issueHostSpanCatalog(expCap, { requested_subspans: [{ rel_start: 0, rel_end: Buffer.byteLength(capText, "utf8") }] });
    const obsCap = admitGroundedObservation(catCap, {
      observation_id: "obs-p2-4-cap", task_revision: "rev-p2-4", root_id: "root-cap-only",
      source_version: "v1", content_digest: DIG_C, mention_span_id: requireHostSpan(catCap, capText).span_id,
      canonical_key: "cap-wit", compatibility_keys: ["anchor"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (obsSeed.status !== "admitted" || obsCap.status !== "admitted") throw new Error("admit failed");
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-p2-4", query_digest: "qd-p2-4",
      query_tokens: ["anchor"], objective: { kind: "exact_count" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"], declared_scope: { domain_id: "dom-p2-4", scope_kind: "open_corpus" }
    };
    const seedRow = {
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-seed",
      revision: "v1", digest: DIG_U, evidence_object_id: null, scope_class: "project",
      content: seedText, content_start: 0, content_end: 11, content_complete: true, original_complete: true, event_time: "2023-09-01T00:00:00.000Z"
    };
    const seedRun = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety", query_text: "anchor", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 8192, max_encoded_bytes: 32_768 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: "2023-10-01T00:00:00.000Z", as_of: "2023-10-01T00:00:00.000Z", expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers: {
        sourceRoots: () => ({ rows: [seedRow], nativeVisits: 1, nativeBytes: 11, rowsRead: 1, bytesRead: 11, truncated: false, unavailable: false }),
        sourceRoot: () => ({ row: seedRow, unavailable: false, rowsRead: 1, bytesRead: 11 })
      },
      task_evidence: { mode: "select", contract, observations: [obsSeed.observation], max_observation_steps: 0 }
    } as unknown as ConditionalFieldRecallRequest);

    const loopRes = runTaskEvidenceObservationLoop({
      input: {
        workspace_id: "ws-safety", query_text: "anchor", authorized_scopes: ["project"],
        budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 10, min_envelope: 2 },
        delivery_budget: { max_total_tokens: 8192, max_encoded_bytes: 32_768 },
        snapshot_id: seedRun.index.snapshot_id, interpretation_clock: "2023-10-01T00:00:00.000Z", as_of: "2023-10-01T00:00:00.000Z", expires_at: FAR_FUTURE_EXPIRY,
        enumeration_policy: "native_query", response_view: "full",
        readers: {
          sourceRoot: (req: { rootId: string; rootKind: string }) => {
            if (req.rootId === "root-cap-only" && req.rootKind === "source_record") {
              return { row: null, unavailable: true, rowsRead: 1, bytesRead: 0 };
            }
            if (req.rootId === "root-cap-only" && req.rootKind === "evidence_capsule") {
              return {
                row: {
                  kind: "evidence_capsule" as const, workspace_id: "ws-safety", root_id: "root-cap-only",
                  revision: "v1", digest: DIG_C, evidence_object_id: null, scope_class: "project",
                  retained_extent: "excerpt" as const, content: capText, content_start: 0, content_end: Buffer.byteLength(capText, "utf8"),
                  content_complete: true, original_complete: false, event_time: "2023-09-02T00:00:00.000Z"
                },
                unavailable: false, rowsRead: 1, bytesRead: Buffer.byteLength(capText, "utf8")
              };
            }
            return { row: seedRow, unavailable: false, rowsRead: 1, bytesRead: 11 };
          }
        },
        task_evidence: { mode: "select", contract, observations: [obsSeed.observation, obsCap.observation], max_observation_steps: 0 }
      } as unknown as ConditionalFieldRecallRequest,
      initialIndex: seedRun.index, cost: new RequestCostLedger(), executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-p2-4", requestDigest: "req-p2-4"
    });
    const capEntry = loopRes.index.entries.find((e) => e.target.kind === "source_evidence" && e.target.root_id === "root-cap-only");
    expect(capEntry?.target.kind === "source_evidence" ? capEntry.target.root_kind : undefined).toBe("evidence_capsule");
    expect(loopRes.execution_receipt.task_delivery_receipt?.selected_roots).toEqual(["root-seed", "root-cap-only"]);
    expect(loopRes.execution_receipt.task_delivery_receipt?.observed_count_bounds).toMatchObject({ min: 1, max: 2 });
  });

  it("releases sourceDependencies traversal scratch immediately so subsequent prepareDependencies calls are not starved (Sol P2 #5)", () => {
    const entries = ([DIG_U, DIG_P, DIG_C] as const).map((digest, idx) => {
      const rootId = `root-dep-${idx + 1}`;
      const entry = sourceIndexEntry({
        workspace_id: "ws-safety", root_kind: "source_record", root_id: rootId,
        source_version: "v1", content_digest: digest, evidence_object_id: null,
        association_milligrades: 500, hypothesis_id: "h-1", program_state: "p-1", time_state: "t-1", output_binding: "b-1"
      });
      return {
        ...entry,
        target: sourceRecallTarget({
          workspace_id: "ws-safety", root_kind: "source_record",
          root_id: rootId, source_version: "v1", content_digest: digest, evidence_object_id: null,
          span: { content_start: 0, content_end: 20, retained_extent: "body", content_complete: true, original_complete: true }
        })
      };
    });
    const depMemoryBudgets: number[] = [];
    const payload = new BoundedIndexPayload({
      workspaceId: "ws-safety",
      authorizedScopes: ["project"],
      asOf: INTERPRETATION_CLOCK,
      remainingMemoryBytes: 600,
      manifestationFor: () => "excerpt",
      readers: {
        sourceDependencies: (req) => {
          depMemoryBudgets.push(req.budget.memory_bytes);
          return {
            exposure: { status: "complete", roots: [], prerequisites: [] },
            resources: { work: 1, native_bytes: 0, memory_bytes: 350, sql_internal_work: "unknown" }
          };
        }
      }
    });
    const remainingWork = payload.prepareDependencies(entries, 100, 0);
    expect(remainingWork).toBe(97);
    expect(depMemoryBudgets).toHaveLength(3);
    expect(depMemoryBudgets.every((b) => b >= 400)).toBe(true);
    expect(payload.remainingMemoryBytes).toBeGreaterThan(400);
  });

  it("refuses uncharged selection outcome caching and candidate retention overflow under tight memory_bytes (Sol 6b53 P1 #1)", () => {
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-mem-tight", query_digest: "qd-mem-tight",
      query_tokens: ["anchor"], objective: { kind: "exact_count" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"], declared_scope: { domain_id: "dom-mem-tight", scope_kind: "open_corpus" }
    };
    const originState = {} as Parameters<typeof selectTaskEvidencePageOrder>[0]["originState"];
    const baseVal = {
      accepting: true,
      milligrades: 900,
      state: {
        target: sourceRecallTarget({
          workspace_id: "ws-safety", root_kind: "source_record", root_id: "root-mem-1",
          source_version: "v1", content_digest: DIG_U, evidence_object_id: null
        }),
        hypothesis_id: "h-1", program_state: "p-1", time_state: "t-1", binding_context: "b-1"
      }
    } as unknown as Parameters<typeof selectTaskEvidencePageOrder>[0]["snapshot"]["values"][number];
    const baseAccessor = { size: 1, at: (idx: number) => (idx === 0 ? baseVal : undefined) };
    let rootReads = 0;
    const tightMeter = new SourceSemanticResourceLedger({ work_units: 1_000, memory_bytes: 32 });
    const returned = selectTaskEvidencePageOrder({
      originState,
      state: { source_facts: new Map() } as unknown as Parameters<typeof selectTaskEvidencePageOrder>[0]["state"],
      input: {
        workspace_id: "ws-safety", query_text: "anchor", authorized_scopes: ["project"],
        budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 1_000, memory_bytes: 32, page_budget: 2, finalization_reserve: 2, min_envelope: 1 },
        delivery_budget: { max_total_tokens: 4096, max_encoded_bytes: 16_384 },
        snapshot_id: SNAPSHOT_ID, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
        enumeration_policy: "native_query", response_view: "full",
        readers: {
          sourceRoot: () => {
            rootReads += 1;
            return {
              row: {
                kind: "source_record", workspace_id: "ws-safety", root_id: "root-mem-1",
                revision: "v1", digest: DIG_U, evidence_object_id: null, scope_class: "project",
                content: "witness", content_start: 0, content_end: 7, content_complete: true, original_complete: true, event_time: INTERPRETATION_CLOCK
              },
              unavailable: false, rowsRead: 1, bytesRead: 7
            };
          }
        },
        task_evidence: { mode: "select", contract, observations: [], max_observation_steps: 0 }
      } as unknown as ConditionalFieldRecallRequest,
      interpretation: { query_id: "q-mem", snapshot_id: SNAPSHOT_ID } as unknown as Parameters<typeof selectTaskEvidencePageOrder>[0]["interpretation"],
      snapshot: { values: [baseVal] } as unknown as Parameters<typeof selectTaskEvidencePageOrder>[0]["snapshot"],
      baseOrderedValues: baseAccessor,
      meter: tightMeter,
      cost: new RequestCostLedger(),
      requestDigest: "req-mem-tight",
      reserveWorkForFraming: 0,
      reserveMemoryBytes: 0
    });
    expect(returned).toBe(baseAccessor);
    expect(rootReads).toBe(0);
    expect(tightMeter.spentBytes).toBe(0);
    const dummyIndex = { entries: [] } as unknown as Parameters<typeof recordIndexTaskSelection>[0];
    recordIndexTaskSelection(dummyIndex, originState);
    expect(readSelectionDiagnostics(dummyIndex)).toBeUndefined();
  });

  it("delivers both witnesses when two 4 KiB sources share a two-slot 4 KiB page in observation loop repack (Sol 6b53 P1 #2)", () => {
    const textA = `wit-a1 ${"x".repeat(4089)}`;
    const textB = `wit-b2 ${"y".repeat(4089)}`;
    const expA = { workspace_id: "ws-safety", root_id: "root-4k-a", source_version: "v1", content_digest: DIG_U, start_byte: 0, end_byte: 4096, text: textA };
    const expB = { workspace_id: "ws-safety", root_id: "root-4k-b", source_version: "v1", content_digest: DIG_P, start_byte: 0, end_byte: 4096, text: textB };
    const catA = issueHostSpanCatalog(expA, { requested_subspans: [{ rel_start: 0, rel_end: 6 }] });
    const catB = issueHostSpanCatalog(expB, { requested_subspans: [{ rel_start: 0, rel_end: 6 }] });
    const obsA = admitGroundedObservation(catA, {
      observation_id: "obs-4k-a", task_revision: "rev-4k", root_id: "root-4k-a",
      source_version: "v1", content_digest: DIG_U, mention_span_id: requireHostSpan(catA, "wit-a1").span_id,
      canonical_key: "item-a", compatibility_keys: ["anchor"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    const obsB = admitGroundedObservation(catB, {
      observation_id: "obs-4k-b", task_revision: "rev-4k", root_id: "root-4k-b",
      source_version: "v1", content_digest: DIG_P, mention_span_id: requireHostSpan(catB, "wit-b2").span_id,
      canonical_key: "item-b", compatibility_keys: ["anchor"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (obsA.status !== "admitted" || obsB.status !== "admitted") throw new Error("admit failed");
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-4k", query_digest: "qd-4k",
      query_tokens: ["anchor"], objective: { kind: "exact_count" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"], declared_scope: { domain_id: "dom-4k", scope_kind: "open_corpus" }
    };
    const rowA = {
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-4k-a",
      revision: "v1", digest: DIG_U, evidence_object_id: null, scope_class: "project",
      content: textA, content_start: 0, content_end: 4096, content_complete: true, original_complete: true, event_time: INTERPRETATION_CLOCK
    };
    const rowB = {
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-4k-b",
      revision: "v1", digest: DIG_P, evidence_object_id: null, scope_class: "project",
      content: textB, content_start: 0, content_end: 4096, content_complete: true, original_complete: true, event_time: INTERPRETATION_CLOCK
    };
    const seedRun = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety", query_text: "anchor", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 512_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 4096, max_encoded_bytes: 32_768 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers: {
        sourceRoots: () => ({ rows: [rowA], nativeVisits: 1, nativeBytes: 4096, rowsRead: 1, bytesRead: 4096, truncated: false, unavailable: false }),
        sourceRoot: (req: { rootId: string; byteLimit?: number }) => {
          const src = req.rootId === "root-4k-b" ? rowB : rowA;
          const lim = req.byteLimit ?? 4096;
          const slice = src.content.slice(0, lim);
          return {
            row: { ...src, content: slice, content_end: slice.length, content_complete: slice.length >= 4096 },
            unavailable: false, rowsRead: 1, bytesRead: slice.length
          };
        }
      },
      task_evidence: { mode: "select", contract, observations: [obsA.observation], max_observation_steps: 0 }
    } as unknown as ConditionalFieldRecallRequest);

    const loopRes = runTaskEvidenceObservationLoop({
      input: {
        workspace_id: "ws-safety", query_text: "anchor", authorized_scopes: ["project"],
        budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 512_000, page_budget: 2, finalization_reserve: 10, min_envelope: 2 },
        delivery_budget: { max_total_tokens: 4096, max_encoded_bytes: 32_768 },
        snapshot_id: seedRun.index.snapshot_id, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
        enumeration_policy: "native_query", response_view: "full",
        readers: {
          sourceRoot: (req: { rootId: string; byteLimit?: number }) => {
            const src = req.rootId === "root-4k-b" ? rowB : rowA;
            const lim = req.byteLimit ?? 4096;
            const slice = src.content.slice(0, lim);
            return {
              row: { ...src, content: slice, content_end: slice.length, content_complete: slice.length >= 4096 },
              unavailable: false, rowsRead: 1, bytesRead: slice.length
            };
          }
        },
        task_evidence: { mode: "select", contract, observations: [obsA.observation, obsB.observation], max_observation_steps: 2 }
      } as unknown as ConditionalFieldRecallRequest,
      initialIndex: seedRun.index, cost: new RequestCostLedger(), executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-4k", requestDigest: "req-4k"
    });
    expect(loopRes.execution_receipt.task_delivery_receipt?.selected_roots).toEqual(["root-4k-a", "root-4k-b"]);
    expect(loopRes.execution_receipt.task_delivery_receipt?.observed_count_bounds).toMatchObject({ min: 1, max: 2 });
    expect(loopRes.execution_receipt.task_delivery_receipt?.evidence_synthesis?.confirmed_component_count).toBe(2);
  });

  it("charges incremental fallback fits before attempting them and retains the incumbent when a fit fails", () => {
    const textA = `wit-a1 ${"x".repeat(500)}`;
    const textB = `wit-b2 ${"y".repeat(500)}`;
    const expA = { workspace_id: "ws-safety", root_id: "root-inc-a", source_version: "v1", content_digest: DIG_U, start_byte: 0, end_byte: textA.length, text: textA };
    const expB = { workspace_id: "ws-safety", root_id: "root-inc-b", source_version: "v1", content_digest: DIG_P, start_byte: 0, end_byte: textB.length, text: textB };
    const catA = issueHostSpanCatalog(expA, { requested_subspans: [{ rel_start: 0, rel_end: 6 }] });
    const catB = issueHostSpanCatalog(expB, { requested_subspans: [{ rel_start: 0, rel_end: 6 }] });
    const obsA = admitGroundedObservation(catA, {
      observation_id: "obs-inc-a", task_revision: "rev-inc", root_id: "root-inc-a",
      source_version: "v1", content_digest: DIG_U, mention_span_id: requireHostSpan(catA, "wit-a1").span_id,
      canonical_key: "inc-a", compatibility_keys: ["anchor"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    const obsB = admitGroundedObservation(catB, {
      observation_id: "obs-inc-b", task_revision: "rev-inc", root_id: "root-inc-b",
      source_version: "v1", content_digest: DIG_P, mention_span_id: requireHostSpan(catB, "wit-b2").span_id,
      canonical_key: "inc-b", compatibility_keys: ["anchor"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (obsA.status !== "admitted" || obsB.status !== "admitted") throw new Error("admit failed");
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-inc", query_digest: "qd-inc",
      query_tokens: ["anchor"], objective: { kind: "exact_count" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"], declared_scope: { domain_id: "dom-inc", scope_kind: "open_corpus" }
    };
    const rowA = {
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-inc-a",
      revision: "v1", digest: DIG_U, evidence_object_id: null, scope_class: "project",
      content: textA, content_start: 0, content_end: textA.length, content_complete: true, original_complete: true, event_time: INTERPRETATION_CLOCK
    };
    const seedRun = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety", query_text: "anchor", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 512_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 4096, max_encoded_bytes: 32_768 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers: {
        sourceRoots: () => ({ rows: [rowA], nativeVisits: 1, nativeBytes: textA.length, rowsRead: 1, bytesRead: textA.length, truncated: false, unavailable: false }),
        sourceRoot: () => ({ row: rowA, unavailable: false, rowsRead: 1, bytesRead: textA.length })
      },
      task_evidence: { mode: "select", contract, observations: [obsA.observation], max_observation_steps: 0 }
    } as unknown as ConditionalFieldRecallRequest);
    const reqInput = {
      workspace_id: "ws-safety", query_text: "anchor", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 11, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 10, min_envelope: 2 },
      delivery_budget: { max_total_tokens: 4096, max_encoded_bytes: 32_768 },
      snapshot_id: seedRun.index.snapshot_id, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers: { sourceRoot: () => ({ row: rowA, unavailable: false, rowsRead: 1, bytesRead: textA.length }) },
      task_evidence: { mode: "select", contract, observations: [obsA.observation, obsB.observation], max_observation_steps: 1 }
    } as unknown as ConditionalFieldRecallRequest;
    const pool = buildInitialPool(seedRun.index, reqInput);
    const entryB = sourceIndexEntry({
      workspace_id: "ws-safety", root_kind: "source_record", root_id: "root-inc-b",
      source_version: "v1", content_digest: DIG_P, evidence_object_id: null,
      association_milligrades: 500, hypothesis_id: "h-1", program_state: "p-1", time_state: "t-1", output_binding: "b-1"
    });
    pool.byRoot.set("root-inc-b", {
      entry: { ...entryB, target: sourceRecallTarget({ workspace_id: "ws-safety", root_kind: "source_record", root_id: "root-inc-b", source_version: "v1", content_digest: DIG_P, evidence_object_id: null, span: { content_start: 0, content_end: textB.length, retained_extent: "body", content_complete: true, original_complete: true } }) },
      preview: textB, start_byte: 0, end_byte: textB.length, retained_extent: "body", content_complete: true, original_complete: true
    });
    const exhaustCost = new RequestCostLedger();
    let exhaustFitCalls = 0;
    const exhaustedOneUnit = repackWithAcquiredCandidates({
      input: reqInput, baseTask: reqInput.task_evidence!, originIndex: seedRun.index, baseIndex: seedRun.index,
      pool, incumbentRoots: ["root-inc-a"], budget: { max_total_tokens: 4096, max_encoded_bytes: 32_768 },
      nonSourceEntries: pool.nonSourceEntries, cost: exhaustCost, finalizationReserve: 10,
      addedRootIds: ["root-inc-b"], newlyCoveredBytes: textB.length, trialAcquiredRootIds: new Set(["root-inc-b"]),
      fitCandidate: () => { exhaustFitCalls += 1; return true; }
    });
    expect(exhaustFitCalls).toBe(0);
    expect(exhaustedOneUnit.spentWork).toBeLessThanOrEqual(1);
    expect(exhaustCost.snapshot().phases.index?.budget_work ?? 0).toBe(exhaustedOneUnit.spentWork);
    expect(exhaustedOneUnit.retainIncumbentBackup).toBe(true);
    expect(exhaustedOneUnit.selectedRootIds).toEqual(["root-inc-a"]);

    const finalizationReserve = 10;
    const fundedFallbackWork = 32;
    const meteredReq = { ...reqInput, budget: { ...reqInput.budget, work_units: finalizationReserve + fundedFallbackWork } };
    const cost = new RequestCostLedger();
    const fitWorkDebits: number[] = [];
    const repacked = repackWithAcquiredCandidates({
      input: meteredReq,
      baseTask: meteredReq.task_evidence!,
      originIndex: seedRun.index,
      baseIndex: seedRun.index,
      pool,
      incumbentRoots: ["root-inc-a"],
      budget: { max_total_tokens: 4096, max_encoded_bytes: 32_768 },
      nonSourceEntries: pool.nonSourceEntries,
      cost,
      finalizationReserve,
      addedRootIds: ["root-inc-b"],
      newlyCoveredBytes: textB.length,
      trialAcquiredRootIds: new Set(["root-inc-b"]),
      fitCandidate: (_trial, roots, meter) => {
        fitWorkDebits.push(meter.spentWork);
        meter.charge(roots.length, 0, "inspect candidate roots");
        return false;
      }
    });
    expect(fitWorkDebits).toHaveLength(1);
    expect(fitWorkDebits[0]).toBeGreaterThan(1);
    expect(repacked.spentWork).toBeGreaterThan(fitWorkDebits[0]!);
    expect(cost.totalBudgetWork()).toBe(repacked.spentWork);
    expect(repacked.spentWork).toBeLessThanOrEqual(fundedFallbackWork);
    expect(repacked.retainIncumbentBackup).toBe(true);
    expect(repacked.selectedRootIds).toEqual(["root-inc-a"]);

    const tryFitWithLiveBytes = (work: number, liveBytes: number) => {
      const cost = new RequestCostLedger();
      cost.recordRetainedLevels({ retained_bytes_current: meteredReq.budget.memory_bytes - liveBytes,
        retained_states_current: 1 });
      const fitWidths: number[] = [];
      const result = repackWithAcquiredCandidates({
        input: { ...meteredReq, budget: { ...meteredReq.budget, work_units: finalizationReserve + work } },
        baseTask: meteredReq.task_evidence!, originIndex: seedRun.index, baseIndex: seedRun.index,
        pool, incumbentRoots: ["root-inc-a"], budget: { max_total_tokens: 4096, max_encoded_bytes: 32_768 },
        nonSourceEntries: pool.nonSourceEntries, cost, finalizationReserve,
        addedRootIds: ["root-inc-b"], newlyCoveredBytes: textB.length, trialAcquiredRootIds: new Set(["root-inc-b"]),
        fitCandidate: (trial, roots, meter) => {
          fitWidths.push(trial.index.entries.length);
          meter.charge(roots.length, 40, "inspect assembled candidate");
          meter.bytes += 40;
          return true;
        }
      });
      return { result, fitWidths, spentWork: cost.fieldWorkSpent() };
    };
    for (const work of [fundedFallbackWork, 4000]) {
      // Both selector and fallback must fund 608 assembly bytes and then
      // verify on the remaining allowance.
      for (const headroom of [607, 640]) {
        const refused = tryFitWithLiveBytes(work, headroom);
        expect(refused.result.selectedRootIds).toEqual(["root-inc-a"]);
        expect(refused.result.retainIncumbentBackup).toBe(true);
        if (headroom < 608) expect(refused.fitWidths).not.toContain(2);
        expect(refused.spentWork).toBeLessThanOrEqual(work);
      }
      const funded = tryFitWithLiveBytes(work, 8192);
      expect(funded.result.selectedRootIds).toEqual(["root-inc-a", "root-inc-b"]);
      expect(funded.result.assembled?.index.entries).toHaveLength(2);
      expect(funded.fitWidths).toContain(2);
      expect(funded.spentWork).toBeLessThanOrEqual(work);
    }

    // Offer one unit less than the observed debit at fit entry, including the new reduction charges.
    const partialFitWork = fitWorkDebits[0]! - 1;
    const partialFitReq = { ...reqInput, budget: { ...reqInput.budget, work_units: finalizationReserve + partialFitWork } };
    const partialFitCost = new RequestCostLedger();
    let partialFitCalls = 0;
    const refusedInsufficientFit = repackWithAcquiredCandidates({
      input: partialFitReq, baseTask: partialFitReq.task_evidence!, originIndex: seedRun.index, baseIndex: seedRun.index,
      pool, incumbentRoots: ["root-inc-a"], budget: { max_total_tokens: 4096, max_encoded_bytes: 32_768 },
      nonSourceEntries: pool.nonSourceEntries, cost: partialFitCost, finalizationReserve,
      addedRootIds: ["root-inc-b"], newlyCoveredBytes: textB.length, trialAcquiredRootIds: new Set(["root-inc-b"]),
      fitCandidate: () => { partialFitCalls += 1; return true; }
    });
    expect(partialFitCalls).toBe(0);
    expect(partialFitCost.totalBudgetWork()).toBe(refusedInsufficientFit.spentWork);
    expect(refusedInsufficientFit.spentWork).toBeLessThanOrEqual(partialFitWork);
    expect(refusedInsufficientFit.retainIncumbentBackup).toBe(true);
    expect(refusedInsufficientFit.selectedRootIds).toEqual(["root-inc-a"]);

    const costTightWire = new RequestCostLedger();
    const fitLengths: number[] = [];
    const tightReq = { ...meteredReq, delivery_budget: { max_total_tokens: 4096, max_encoded_bytes: 12_000 } };
    const repackedTightWire = repackWithAcquiredCandidates({
      input: tightReq,
      baseTask: tightReq.task_evidence!,
      originIndex: seedRun.index,
      baseIndex: seedRun.index,
      pool,
      incumbentRoots: ["root-inc-a"],
      budget: { max_total_tokens: 4096, max_encoded_bytes: 12_000 },
      nonSourceEntries: pool.nonSourceEntries,
      cost: costTightWire,
      finalizationReserve,
      addedRootIds: ["root-inc-b"],
      newlyCoveredBytes: textB.length,
      trialAcquiredRootIds: new Set(["root-inc-b"]),
      fitCandidate: (trial, roots, meter) => {
        meter.charge(roots.length, 0, "inspect candidate roots");
        const totalPreviewBytes = [...trial.previews.values()].reduce((s, p) => s + Buffer.byteLength(p, "utf8"), 0);
        fitLengths.push(totalPreviewBytes);
        return totalPreviewBytes <= 32;
      }
    });
    expect(fitLengths).toEqual([12]);
    expect(repackedTightWire.selectedRootIds).toEqual(["root-inc-a", "root-inc-b"]);
    expect(costTightWire.totalBudgetWork()).toBe(repackedTightWire.spentWork);
    expect(repackedTightWire.spentWork).toBeLessThanOrEqual(fundedFallbackWork);
  });

  it("hydrates far (>6000B) witness intervals with UTF-8 boundary safety across passage extra_fragments and full re-windowing", () => {
    const filler = "a".repeat(2999) + "é" + "x".repeat(3398); // multi-byte UTF-8 straddling ~3000B
    const witnessA = "alpha witness token at offset 6400";
    const gapFiller = "y".repeat(420);
    const witnessB = "beta guard token near end";
    const fullText = `${filler}${witnessA}${gapFiller}${witnessB}`;
    const fullBytes = Buffer.from(fullText, "utf8");
    const witAStart = Buffer.byteLength(filler, "utf8");
    expect(witAStart).toBeGreaterThan(6000);
    const witAEnd = witAStart + Buffer.byteLength(witnessA, "utf8");
    const witBStart = witAEnd + Buffer.byteLength(gapFiller, "utf8");
    const witBEnd = witBStart + Buffer.byteLength(witnessB, "utf8");

    const cat = issueHostSpanCatalog(
      {
        workspace_id: "ws-safety", root_id: "root-long-witness", source_version: "v1",
        content_digest: DIG_P, start_byte: 0, end_byte: fullBytes.length, text: fullText
      },
      { requested_subspans: [{ rel_start: witAStart, rel_end: witAEnd }, { rel_start: witBStart, rel_end: witBEnd }] }
    );
    const spanA = requireHostSpan(cat, witnessA);
    const spanB = requireHostSpan(cat, witnessB);
    const obsFar = admitGroundedObservation(cat, {
      observation_id: "obs-far", task_revision: "rev-far-1", root_id: "root-long-witness",
      source_version: "v1", content_digest: DIG_P, mention_span_id: spanA.span_id,
      canonical_key: "alpha-far", compatibility_keys: ["alpha"],
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "undated" }
    });
    if (obsFar.status !== "admitted") throw new Error(obsFar.reason);
    const guardFar = GuardConstraintSchema.parse({
      expr: { op: "const", value: true },
      provenance: { kind: "source_witness", supporting_spans: [spanB] }
    });
    const contract: TaskContract = TaskContractSchema.parse({
      contract_version: 1, task_revision: "rev-far-1", query_digest: DIG_U,
      query_tokens: ["alpha"], objective: { kind: "enumerate" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"],
      declared_scope: { domain_id: "dom-far", scope_kind: "open_corpus" }
    });

    const prefixEnd = 4096;
    const prefixBuf = fullBytes.subarray(0, prefixEnd);
    let safePrefixEnd = prefixEnd;
    while (safePrefixEnd > 0 && (prefixBuf[safePrefixEnd - 1]! & 0xc0) === 0x80) safePrefixEnd -= 1;
    const prefixText = fullBytes.subarray(0, safePrefixEnd).toString("utf8");
    const prefixRow = {
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-long-witness",
      revision: "v1", digest: DIG_P, evidence_object_id: null, scope_class: "project",
      content: prefixText, content_start: 0, content_end: safePrefixEnd,
      content_complete: false, original_complete: true, event_time: "2023-09-15T00:00:00.000Z"
    };
    const seedRun = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety", query_text: "alpha", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 4096, max_encoded_bytes: 65_536 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers: {
        sourceRoots: () => ({ rows: [prefixRow], nativeVisits: 1, nativeBytes: safePrefixEnd, rowsRead: 1, bytesRead: safePrefixEnd, truncated: false, unavailable: false }),
        sourceRoot: () => ({ row: prefixRow, unavailable: false, rowsRead: 1, bytesRead: safePrefixEnd })
      }
    } as unknown as ConditionalFieldRecallRequest);

    const slicedReader: ConditionalFieldRecallRequest["readers"] = {
      sourceRoot: (req) => {
        const start = Math.min(fullBytes.length, req.offset ?? 0);
        const cap = Math.min(fullBytes.length, start + (req.byteLimit ?? 4096));
        let end = cap;
        while (end > start && end < fullBytes.length && (fullBytes[end]! & 0xc0) === 0x80) end -= 1;
        const text = fullBytes.subarray(start, end).toString("utf8");
        expect(text.includes("\uFFFD")).toBe(false);
        return {
          row: {
            kind: "source_record", workspace_id: "ws-safety", root_id: "root-long-witness",
            revision: "v1", digest: DIG_P, evidence_object_id: null, scope_class: "project",
            content: text, content_start: start, content_end: end,
            content_complete: end >= fullBytes.length, original_complete: true, event_time: "2023-09-15T00:00:00.000Z"
          },
          unavailable: false, rowsRead: 1, bytesRead: end - start
        };
      }
    };

    const passageLoop = runTaskEvidenceObservationLoop({
      input: {
        workspace_id: "ws-safety", query_text: "alpha", authorized_scopes: ["project"],
        budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 },
        delivery_budget: { max_total_tokens: 4096, max_encoded_bytes: 65_536 },
        snapshot_id: seedRun.index.snapshot_id, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
        enumeration_policy: "native_query", response_view: "passage",
        readers: slicedReader,
        task_evidence: { mode: "select", contract, observations: [obsFar.observation], guard_constraints: [guardFar], max_observation_steps: 0 }
      } as unknown as ConditionalFieldRecallRequest,
      initialIndex: seedRun.index,
      cost: new RequestCostLedger(),
      executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-far-passage",
      requestDigest: "req-far-passage"
    });
    const pEnrich = captureIndexPassageEnrichment(passageLoop.index);
    const firstKey = Object.keys(pEnrich ?? {})[0]!;
    const frags = pEnrich?.[firstKey]?.extra_fragments ?? [];
    expect(frags.length).toBeGreaterThanOrEqual(1);
    expect(frags.some((f) => f.start_byte <= witAStart && f.end_byte >= witAEnd && !f.text.includes("\uFFFD"))).toBe(true);
    expect(frags.some((f) => f.start_byte <= witBStart && f.end_byte >= witBEnd && !f.text.includes("\uFFFD"))).toBe(true);
    expect(passageLoop.execution_receipt.task_delivery_receipt?.observed_count_bounds).toMatchObject({ min: 1, max: 1 });

    // Full view with [0, safePrefixEnd) covering 0 witnesses re-windows cleanly onto the >=6400B witness slice.
    const fullLoop = runTaskEvidenceObservationLoop({
      input: {
        workspace_id: "ws-safety", query_text: "alpha", authorized_scopes: ["project"],
        budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 },
        delivery_budget: { max_total_tokens: 4096, max_encoded_bytes: 65_536 },
        snapshot_id: seedRun.index.snapshot_id, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
        enumeration_policy: "native_query", response_view: "full",
        readers: slicedReader,
        task_evidence: { mode: "select", contract, observations: [obsFar.observation], max_observation_steps: 0 }
      } as unknown as ConditionalFieldRecallRequest,
      initialIndex: seedRun.index,
      cost: new RequestCostLedger(),
      executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-far-full",
      requestDigest: "req-far-full"
    });
    const fullEntry = fullLoop.index.entries[0]!;
    expect(fullEntry.target.kind).toBe("source_evidence");
    if (fullEntry.target.kind === "source_evidence") {
      expect(fullEntry.target.span?.content_start).toBe(witAStart);
      expect(fullEntry.target.span?.content_end).toBeGreaterThanOrEqual(witAEnd);
    }
    expect(fullLoop.execution_receipt.task_delivery_receipt?.observed_count_bounds).toMatchObject({ min: 1, max: 1 });
  });

  it("subtracts covered [0, 16384) prefix from wide [0, 20000) witness interval to seek offset=16384 on attempt 2", () => {
    const wideText = "w".repeat(20_000);
    const wideCat = issueHostSpanCatalog(
      { workspace_id: "ws-safety", root_id: "root-wide-20k", source_version: "v1", content_digest: DIG_C, start_byte: 0, end_byte: 20_000, text: wideText },
      { requested_subspans: [{ rel_start: 0, rel_end: 20_000 }] }
    );
    const wideSpan = requireHostSpan(wideCat, wideText);
    const obsWide = admitGroundedObservation(wideCat, {
      observation_id: "obs-wide-20k", task_revision: "rev-wide-20k", root_id: "root-wide-20k",
      source_version: "v1", content_digest: DIG_C, mention_span_id: wideSpan.span_id,
      canonical_key: "wide-witness", compatibility_keys: ["wide"],
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "undated" }
    });
    if (obsWide.status !== "admitted") throw new Error(obsWide.reason);
    const wideContract = TaskContractSchema.parse({
      contract_version: 1, task_revision: "rev-wide-20k", query_digest: DIG_C,
      query_tokens: ["wide"], objective: { kind: "enumerate" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"],
      declared_scope: { domain_id: "dom-wide", scope_kind: "open_corpus" }
    });
    const seedRun = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety", query_text: "wide", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 32_768, max_encoded_bytes: 65_536 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "passage",
      readers: {}
    } as unknown as ConditionalFieldRecallRequest);

    const offsetsSeen: number[] = [];
    const wideLoop = runTaskEvidenceObservationLoop({
      input: {
        workspace_id: "ws-safety", query_text: "wide", authorized_scopes: ["project"],
        budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 },
        delivery_budget: { max_total_tokens: 32_768, max_encoded_bytes: 65_536 },
        snapshot_id: seedRun.index.snapshot_id, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
        enumeration_policy: "native_query", response_view: "passage",
        readers: {
          sourceRoot: (req: SourceRootRequest) => {
            const start = Math.min(20_000, req.offset ?? 0);
            offsetsSeen.push(start);
            const end = Math.min(20_000, start + (req.byteLimit ?? 16_384));
            return {
              row: {
                kind: "source_record", workspace_id: "ws-safety", root_id: "root-wide-20k",
                revision: "v1", digest: DIG_C, evidence_object_id: null, scope_class: "project",
                content: wideText.slice(start, end), content_start: start, content_end: end,
                content_complete: end >= 20_000, original_complete: true, event_time: "2023-09-15T00:00:00.000Z"
              },
              unavailable: false, rowsRead: 1, bytesRead: end - start
            };
          }
        },
        task_evidence: { mode: "select", contract: wideContract, observations: [obsWide.observation], max_observation_steps: 0 }
      } as unknown as ConditionalFieldRecallRequest,
      initialIndex: seedRun.index, cost: new RequestCostLedger(), executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-wide-20k", requestDigest: "req-wide-20k"
    });
    expect(offsetsSeen).toEqual([0, 16_384]);
    const wideEntry = wideLoop.index.entries.find((e) => e.target.kind === "source_evidence" && e.target.root_id === "root-wide-20k");
    expect(wideEntry?.target.kind === "source_evidence" ? wideEntry.target.span : undefined).toMatchObject({
      content_start: 0,
      content_end: 20_000,
      content_complete: true
    });
    expect(wideLoop.execution_receipt.task_delivery_receipt?.observed_count_bounds).toMatchObject({ min: 1, max: 1 });
  });

  it("caps contiguous continuation byteLimit in full view so 40KB source merges [0, 24000) without spilling to extra_fragments", () => {
    const srcText = "k".repeat(40_000);
    const srcCat = issueHostSpanCatalog(
      { workspace_id: "ws-safety", root_id: "root-full-40k", source_version: "v1", content_digest: DIG_C, start_byte: 0, end_byte: 40_000, text: srcText },
      { requested_subspans: [{ rel_start: 0, rel_end: 20_000 }] }
    );
    const span20k = requireHostSpan(srcCat, srcText.slice(0, 20_000));
    const obsFull = admitGroundedObservation(srcCat, {
      observation_id: "obs-full-20k", task_revision: "rev-full-40k", root_id: "root-full-40k",
      source_version: "v1", content_digest: DIG_C, mention_span_id: span20k.span_id,
      canonical_key: "full-wide-witness", compatibility_keys: ["fullwide"],
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "undated" }
    });
    if (obsFull.status !== "admitted") throw new Error(obsFull.reason);
    const fullContract = TaskContractSchema.parse({
      contract_version: 1, task_revision: "rev-full-40k", query_digest: DIG_C,
      query_tokens: ["fullwide"], objective: { kind: "enumerate" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"],
      declared_scope: { domain_id: "dom-full-40k", scope_kind: "open_corpus" }
    });
    const seedRun = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety", query_text: "fullwide", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 24_000, max_encoded_bytes: 65_536 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers: {}
    } as unknown as ConditionalFieldRecallRequest);

    const callsSeen: Array<Readonly<{ offset: number; byteLimit: number | undefined }>> = [];
    const fullLoop = runTaskEvidenceObservationLoop({
      input: {
        workspace_id: "ws-safety", query_text: "fullwide", authorized_scopes: ["project"],
        budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 },
        delivery_budget: { max_total_tokens: 24_000, max_encoded_bytes: 65_536 },
        snapshot_id: seedRun.index.snapshot_id, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
        enumeration_policy: "native_query", response_view: "full",
        readers: {
          sourceRoot: (req: SourceRootRequest) => {
            const start = Math.min(40_000, req.offset ?? 0);
            callsSeen.push({ offset: start, byteLimit: req.byteLimit });
            const end = Math.min(40_000, start + (req.byteLimit ?? 16_384));
            return {
              row: {
                kind: "source_record", workspace_id: "ws-safety", root_id: "root-full-40k",
                revision: "v1", digest: DIG_C, evidence_object_id: null, scope_class: "project",
                content: srcText.slice(start, end), content_start: start, content_end: end,
                content_complete: end >= 40_000, original_complete: true, event_time: "2023-09-15T00:00:00.000Z"
              },
              unavailable: false, rowsRead: 1, bytesRead: end - start
            };
          }
        },
        task_evidence: { mode: "select", contract: fullContract, observations: [obsFull.observation], max_observation_steps: 0 }
      } as unknown as ConditionalFieldRecallRequest,
      initialIndex: seedRun.index, cost: new RequestCostLedger(), executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-full-40k", requestDigest: "req-full-40k"
    });
    expect(callsSeen).toEqual([
      { offset: 0, byteLimit: 16_384 },
      { offset: 16_384, byteLimit: 7_616 }
    ]);
    const fullEntry = fullLoop.index.entries.find((e) => e.target.kind === "source_evidence" && e.target.root_id === "root-full-40k");
    const fullSpan = fullEntry?.target.kind === "source_evidence" ? fullEntry.target.span : undefined;
    expect(fullSpan).toMatchObject({ content_start: 0, content_complete: false });
    expect(fullSpan?.content_end).toBeGreaterThanOrEqual(20_000);
    expect(fullSpan?.content_end).toBeLessThanOrEqual(24_000);
    expect(Object.values(captureIndexPassageEnrichment(fullLoop.index) ?? {}).flatMap((item) => item.extra_fragments ?? [])).toEqual([]);
    expect(fullLoop.execution_receipt.task_delivery_receipt?.recoverable_observation_ids).toContain("obs-full-20k");
    expect(fullLoop.execution_receipt.task_delivery_receipt?.observed_count_bounds).toMatchObject({ min: 1, max: 1 });
  });

  it("does not apply continuation cap when next witness exceeds budgetMaxTokens with coveredCount=0 so full view rewindows [0, 600) to [600, 800)", () => {
    const srcText = "p".repeat(600) + "w".repeat(200) + "z".repeat(700);
    const cat = issueHostSpanCatalog(
      { workspace_id: "ws-safety", root_id: "root-rewindow-600-800", source_version: "v1", content_digest: DIG_C, start_byte: 0, end_byte: srcText.length, text: srcText },
      { requested_subspans: [{ rel_start: 600, rel_end: 800 }] }
    );
    const witSpan = requireHostSpan(cat, "w".repeat(200));
    const obsRes = admitGroundedObservation(cat, {
      observation_id: "obs-600-800", task_revision: "rev-600-800", root_id: "root-rewindow-600-800",
      source_version: "v1", content_digest: DIG_C, mention_span_id: witSpan.span_id,
      canonical_key: "rewindow-witness", compatibility_keys: ["rewindow600"],
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "undated" }
    });
    if (obsRes.status !== "admitted") throw new Error(obsRes.reason);
    const contract = TaskContractSchema.parse({
      contract_version: 1, task_revision: "rev-600-800", query_digest: DIG_C,
      query_tokens: ["rewindow600"], objective: { kind: "enumerate" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"],
      declared_scope: { domain_id: "dom-rewindow-600", scope_kind: "open_corpus" }
    });
    const prefixRow = {
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-rewindow-600-800",
      revision: "v1", digest: DIG_C, evidence_object_id: null, scope_class: "project",
      content: srcText.slice(0, 600), content_start: 0, content_end: 600,
      content_complete: false, original_complete: true, event_time: "2023-09-15T00:00:00.000Z"
    };
    const seedRun = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety", query_text: "rewindow600", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 1000, max_encoded_bytes: 16_384 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers: {
        sourceRoots: () => ({ rows: [prefixRow], nativeVisits: 1, nativeBytes: 600, rowsRead: 1, bytesRead: 600, truncated: false, unavailable: false }),
        sourceRoot: () => ({ row: prefixRow, unavailable: false, rowsRead: 1, bytesRead: 600 })
      }
    } as unknown as ConditionalFieldRecallRequest);
    const seedEntry = seedRun.index.entries.find((e) => e.target.kind === "source_evidence" && e.target.root_id === "root-rewindow-600-800");
    expect(seedEntry?.target.kind === "source_evidence" ? seedEntry.target.span : undefined).toMatchObject({ content_start: 0, content_end: 600 });

    const callsSeen: Array<Readonly<{ offset: number; byteLimit: number | undefined }>> = [];
    const loopRes = runTaskEvidenceObservationLoop({
      input: {
        workspace_id: "ws-safety", query_text: "rewindow600", authorized_scopes: ["project"],
        budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 },
        delivery_budget: { max_total_tokens: 700, max_encoded_bytes: 16_384 },
        snapshot_id: seedRun.index.snapshot_id, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
        enumeration_policy: "native_query", response_view: "full",
        readers: {
          sourceRoot: (req: SourceRootRequest) => {
            const start = Math.min(srcText.length, req.offset ?? 0);
            callsSeen.push({ offset: start, byteLimit: req.byteLimit });
            const end = Math.min(srcText.length, start + (req.byteLimit ?? 700));
            return {
              row: {
                kind: "source_record", workspace_id: "ws-safety", root_id: "root-rewindow-600-800",
                revision: "v1", digest: DIG_C, evidence_object_id: null, scope_class: "project",
                content: srcText.slice(start, end), content_start: start, content_end: end,
                content_complete: end >= srcText.length, original_complete: true, event_time: "2023-09-15T00:00:00.000Z"
              },
              unavailable: false, rowsRead: 1, bytesRead: end - start
            };
          }
        },
        task_evidence: { mode: "select", contract, observations: [obsRes.observation], max_observation_steps: 0 }
      } as unknown as ConditionalFieldRecallRequest,
      initialIndex: seedRun.index, cost: new RequestCostLedger(), executionReceipt: seedRun.execution_receipt,
      deliveryId: "del-rewindow-600-800", requestDigest: "req-rewindow-600-800"
    });
    expect(callsSeen).toEqual([{ offset: 600, byteLimit: 700 }]);
    const outEntry = loopRes.index.entries.find((e) => e.target.kind === "source_evidence" && e.target.root_id === "root-rewindow-600-800");
    const outSpan = outEntry?.target.kind === "source_evidence" ? outEntry.target.span : undefined;
    expect(outSpan?.content_start).toBe(600);
    expect(outSpan?.content_end).toBeGreaterThanOrEqual(800);
    expect(outSpan?.content_end).toBeLessThanOrEqual(1300);
    expect(loopRes.execution_receipt.task_delivery_receipt?.recoverable_observation_ids).toContain("obs-600-800");
    expect(loopRes.execution_receipt.task_delivery_receipt?.observed_count_bounds).toMatchObject({ min: 1, max: 1 });
  });

  it("exchanges full-slot zero-obligation incumbents for added obligation roots under 6000B budget and enforces PackScore non-degradation", () => {
    const mkDigest = (idx: number) => `sha256:${idx.toString(16).padStart(64, "0")}`;
    const obsRecords = Array.from({ length: 4 }, (_, i) => {
      const text = `wit-ob-${i} ${"m".repeat(320)}`;
      const exp = { workspace_id: "ws-safety", root_id: `root-ob-${i}`, source_version: "v1", content_digest: mkDigest(100 + i), start_byte: 0, end_byte: text.length, text };
      const cat = issueHostSpanCatalog(exp, { requested_subspans: [{ rel_start: 0, rel_end: 8 }] });
      const res = admitGroundedObservation(cat, {
        observation_id: `obs-ex-${i}`, task_revision: "rev-ex", root_id: exp.root_id,
        source_version: "v1", content_digest: exp.content_digest, mention_span_id: requireHostSpan(cat, `wit-ob-${i}`).span_id,
        canonical_key: `key-ex-${i}`, compatibility_keys: ["exchange"],
        subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
      });
      if (res.status !== "admitted") throw new Error(res.reason);
      return { text, exp, obs: res.observation };
    });
    const incRows = Array.from({ length: 20 }, (_, i) => {
      const content = `incumbent-${i} ${"n".repeat(320)}`;
      return {
        kind: "source_record" as const, workspace_id: "ws-safety", root_id: `root-inc0-${i}`,
        revision: "v1", digest: mkDigest(i + 1), evidence_object_id: null, scope_class: "project",
        content, content_start: 0, content_end: content.length, content_complete: true, original_complete: true, event_time: INTERPRETATION_CLOCK
      };
    });
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-ex", query_digest: DIG_C,
      query_tokens: ["exchange"], objective: { kind: "exact_count" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"], declared_scope: { domain_id: "dom-ex", scope_kind: "open_corpus" }
    };
    const seedRun = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety", query_text: "exchange", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 512_000, page_budget: 20, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 16_000, max_encoded_bytes: 65_536 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers: {
        sourceRoots: () => ({ rows: incRows, nativeVisits: 20, nativeBytes: 6_800, rowsRead: 20, bytesRead: 6_800, truncated: false, unavailable: false }),
        sourceRoot: (req: SourceRootRequest) => {
          const row = incRows.find((r) => r.root_id === req.rootId);
          return row === undefined ? { row: null, unavailable: true, rowsRead: 0, bytesRead: 0 } : { row, unavailable: false, rowsRead: 1, bytesRead: row.content.length };
        }
      }
    } as unknown as ConditionalFieldRecallRequest);

    const reqInput = {
      workspace_id: "ws-safety", query_text: "exchange", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 86, memory_bytes: 512_000, page_budget: 20, finalization_reserve: 10, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 6_000, max_encoded_bytes: 65_536 },
      snapshot_id: seedRun.index.snapshot_id, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers: {},
      task_evidence: { mode: "select" as const, contract, observations: obsRecords.map((r) => r.obs), max_observation_steps: 1 }
    } as unknown as ConditionalFieldRecallRequest;
    const pool = buildInitialPool(seedRun.index, reqInput);
    for (const { text, exp } of obsRecords) {
      const e = sourceIndexEntry({
        workspace_id: "ws-safety", root_kind: "source_record", root_id: exp.root_id,
        source_version: "v1", content_digest: exp.content_digest, evidence_object_id: null,
        association_milligrades: 500, hypothesis_id: "h-ex", program_state: "p-ex", time_state: INTERPRETATION_CLOCK, output_binding: "b-ex"
      });
      pool.byRoot.set(exp.root_id, {
        entry: { ...e, target: sourceRecallTarget({ workspace_id: "ws-safety", root_kind: "source_record", root_id: exp.root_id, source_version: "v1", content_digest: exp.content_digest, evidence_object_id: null, span: { content_start: 0, content_end: text.length, retained_extent: "body", content_complete: true, original_complete: true } }) },
        preview: text, start_byte: 0, end_byte: text.length, retained_extent: "body", content_complete: true, original_complete: true
      });
    }
    const incumbentRoots = incRows.map((r) => r.root_id);
    const addedRootIds = obsRecords.map((r) => r.exp.root_id);

    // Exhausted fallbackMeter cleanly preserves incumbent without invoking fitCandidate.
    const exhaustG4Req = { ...reqInput, budget: { ...reqInput.budget, work_units: 12 } } as unknown as ConditionalFieldRecallRequest;
    const exhaustG4 = repackWithAcquiredCandidates({
      input: exhaustG4Req, baseTask: exhaustG4Req.task_evidence!, originIndex: seedRun.index, baseIndex: seedRun.index,
      pool, incumbentRoots, budget: { max_total_tokens: 6_000, max_encoded_bytes: 65_536 }, nonSourceEntries: pool.nonSourceEntries,
      cost: new RequestCostLedger(), finalizationReserve: 10, addedRootIds, newlyCoveredBytes: 1_300,
      trialAcquiredRootIds: new Set(addedRootIds), fitCandidate: () => true
    });
    expect(exhaustG4.retainIncumbentBackup).toBe(true);
    expect(exhaustG4.spentWork).toBeLessThanOrEqual(2);

    const repacked = repackWithAcquiredCandidates({
      input: reqInput, baseTask: reqInput.task_evidence!, originIndex: seedRun.index, baseIndex: seedRun.index,
      pool, incumbentRoots, budget: { max_total_tokens: 6_000, max_encoded_bytes: 65_536 }, nonSourceEntries: pool.nonSourceEntries,
      cost: new RequestCostLedger(), finalizationReserve: 10, addedRootIds, newlyCoveredBytes: 1_300,
      trialAcquiredRootIds: new Set(addedRootIds), fitCandidate: () => true
    });
    expect(repacked.retainIncumbentBackup).toBe(false);
    expect(repacked.selectedRootIds.length).toBeLessThanOrEqual(20);
    for (const id of addedRootIds) expect(repacked.selectedRootIds).toContain(id);
    expect(repacked.diagnostics.anytime_bounds).toMatchObject({ stop_reason: "budget_interrupted", encoder_fit_verified: true });
    expect(repacked.diagnostics.anytime_bounds!.lower_bound_L).toBeLessThanOrEqual(repacked.diagnostics.anytime_bounds!.upper_bound_U);

    // Continued root trimming: when all token-fitted variants at wider widths fail fitCandidate (wire_bytes overflow),
    // fallback keeps stepping down width by dropping trailing zero-obligation roots while keeping all added obligation roots.
    const trimObs = obsRecords.slice(0, 1);
    const trimAdded = trimObs.map((r) => r.exp.root_id);
    const trimReq = {
      ...reqInput,
      budget: { ...reqInput.budget, work_units: 160 },
      task_evidence: { mode: "select" as const, contract, observations: trimObs.map((r) => r.obs), max_observation_steps: 1 }
    } as unknown as ConditionalFieldRecallRequest;
    const probeTrim = repackWithAcquiredCandidates({
      input: trimReq, baseTask: trimReq.task_evidence!, originIndex: seedRun.index, baseIndex: seedRun.index,
      pool, incumbentRoots, budget: { max_total_tokens: 6_000, max_encoded_bytes: 65_536 }, nonSourceEntries: pool.nonSourceEntries,
      cost: new RequestCostLedger(), finalizationReserve: 10, addedRootIds: trimAdded, newlyCoveredBytes: 330,
      trialAcquiredRootIds: new Set(trimAdded), fitCandidate: () => true
    });
    const widthLimit = probeTrim.selectedRootIds.length - 1;
    let maxRootCountSeen = 0;
    const wireTrimmed = repackWithAcquiredCandidates({
      input: trimReq, baseTask: trimReq.task_evidence!, originIndex: seedRun.index, baseIndex: seedRun.index,
      pool, incumbentRoots, budget: { max_total_tokens: 6_000, max_encoded_bytes: 65_536 }, nonSourceEntries: pool.nonSourceEntries,
      cost: new RequestCostLedger(), finalizationReserve: 10, addedRootIds: trimAdded, newlyCoveredBytes: 330,
      trialAcquiredRootIds: new Set(trimAdded),
      fitCandidate: (_trial, roots) => {
        maxRootCountSeen = Math.max(maxRootCountSeen, roots.length);
        return roots.length <= widthLimit;
      }
    });
    expect(wireTrimmed.retainIncumbentBackup).toBe(false);
    expect(maxRootCountSeen).toBeGreaterThan(widthLimit);
    expect(wireTrimmed.selectedRootIds.length).toBeLessThanOrEqual(widthLimit);
    for (const id of trimAdded) expect(wireTrimmed.selectedRootIds).toContain(id);

    // Non-degradation gate: extending an existing witness root with extra zero-utility bytes cannot replace the tighter incumbent,
    // and baseEnrichment extra_fragments on incumbent prevents losing an attached passage-view witness.
    const bloatText = `${obsRecords[0]!.text}${"z".repeat(400)}`;
    const bloatSeed = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety", query_text: "exchange", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 64_000, memory_bytes: 512_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 4_096, max_encoded_bytes: 32_768 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers: {
        sourceRoots: () => ({ rows: [{ ...incRows[0]!, root_id: "root-ob-0", digest: obsRecords[0]!.exp.content_digest, content: obsRecords[0]!.text, content_end: obsRecords[0]!.text.length }], nativeVisits: 1, nativeBytes: 330, rowsRead: 1, bytesRead: 330, truncated: false, unavailable: false }),
        sourceRoot: () => ({ row: { ...incRows[0]!, root_id: "root-ob-0", digest: obsRecords[0]!.exp.content_digest, content: obsRecords[0]!.text, content_end: obsRecords[0]!.text.length }, unavailable: false, rowsRead: 1, bytesRead: 330 })
      }
    } as unknown as ConditionalFieldRecallRequest);
    const bloatPool = buildInitialPool(bloatSeed.index, reqInput);
    const slot0 = bloatPool.byRoot.get("root-ob-0")!;
    bloatPool.byRoot.set("root-ob-0", { ...slot0, preview: bloatText, end_byte: bloatText.length });
    const bloatReq = { ...reqInput, budget: { ...reqInput.budget, work_units: 24, page_budget: 2 }, task_evidence: { mode: "select" as const, contract, observations: [obsRecords[0]!.obs], max_observation_steps: 1 } } as unknown as ConditionalFieldRecallRequest;
    const rejectedDegrade = repackWithAcquiredCandidates({
      input: bloatReq, baseTask: bloatReq.task_evidence!, originIndex: bloatSeed.index, baseIndex: bloatSeed.index,
      pool: bloatPool, incumbentRoots: ["root-ob-0"],
      budget: { max_total_tokens: 4_096, max_encoded_bytes: 32_768 }, nonSourceEntries: bloatPool.nonSourceEntries,
      cost: new RequestCostLedger(), finalizationReserve: 10, addedRootIds: [], newlyCoveredBytes: 400,
      trialAcquiredRootIds: new Set(), fitCandidate: () => true
    });
    expect(rejectedDegrade.retainIncumbentBackup).toBe(true);

    // baseEnrichment extra_fragments keeps incumbent passage-view witness scored above a replacement dropping the fragment.
    const fragText = `${obsRecords[0]!.text}${"w".repeat(871)}`;
    const fragExp = { workspace_id: "ws-safety", root_id: "root-ob-0", source_version: "v1", content_digest: obsRecords[0]!.exp.content_digest, start_byte: 0, end_byte: fragText.length, text: fragText };
    const fragCat = issueHostSpanCatalog(fragExp, { requested_subspans: [{ rel_start: 1180, rel_end: 1196 }] });
    const fragObs = admitGroundedObservation(fragCat, {
      observation_id: "obs-frag-extra", task_revision: "rev-ex", root_id: "root-ob-0",
      source_version: "v1", content_digest: fragExp.content_digest, mention_span_id: requireHostSpan(fragCat, "w".repeat(16)).span_id,
      canonical_key: "key-frag", compatibility_keys: ["exchange"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (fragObs.status !== "admitted") throw new Error(fragObs.reason);
    const fragPool = buildInitialPool(bloatSeed.index, reqInput);
    const fragEntry = bloatSeed.index.entries[0]!;
    const fragKey = indexEntryCacheKey(fragEntry);
    const fragReq = { ...reqInput, response_view: "passage", budget: { ...reqInput.budget, work_units: 24, page_budget: 2 }, task_evidence: { mode: "select" as const, contract, observations: [fragObs.observation], max_observation_steps: 1 } } as unknown as ConditionalFieldRecallRequest;
    const fragRejected = repackWithAcquiredCandidates({
      input: fragReq, baseTask: fragReq.task_evidence!, originIndex: bloatSeed.index, baseIndex: bloatSeed.index,
      baseEnrichment: { [fragKey]: { extra_fragments: [{ start_byte: 1180, end_byte: 1196, text: "w".repeat(16) }] } },
      pool: fragPool, incumbentRoots: ["root-ob-0"],
      budget: { max_total_tokens: 4_096, max_encoded_bytes: 32_768 }, nonSourceEntries: fragPool.nonSourceEntries,
      cost: new RequestCostLedger(), finalizationReserve: 10, addedRootIds: [], newlyCoveredBytes: 100,
      trialAcquiredRootIds: new Set(), fitCandidate: () => true
    });
    expect(fragRejected.retainIncumbentBackup).toBe(true);

    // Width-probing ledger gate: nextFittingWidthTrials charges each width BEFORE building candidates and fails closed when work < width.
    const widthMeter = new SourceSemanticResourceLedger({ work_units: 1, memory_bytes: 65_536 });
    expect(() =>
      nextFittingWidthTrials({
        trimmed: ["root-ob-0", "root-ob-1"],
        pool,
        baseIndex: seedRun.index,
        baseTask: reqInput.task_evidence!,
        input: reqInput,
        maxTotalTokens: 1,
        meter: widthMeter,
        nonSourceCount: 0,
        isPassage: false,
        selectedSlotByRoot: new Map(),
        singletonSlotByRoot: new Map(),
        witnessSlotByRoot: new Map(),
        candsByRoot: new Map()
      })
    ).toThrow(/repack width candidate probe/);
  });

  it("fast-paths selectTaskEvidencePageOrder on empty observations, keeps initial seeds alongside newly acquired roots, and releases transient nomination scan bytes across multi-step bridge loops", () => {
    const emptyObsContract: TaskContract = {
      contract_version: 1, task_revision: "rev-fast", query_digest: "qd-fast",
      query_tokens: ["spitfire"], objective: { kind: "open_qa" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"],
      declared_scope: { domain_id: "dom-fast", scope_kind: "open_corpus" }
    };
    const makeRow = (id: string, body: string) => ({
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: id,
      revision: "v1", digest: DIG_U, evidence_object_id: null, scope_class: "project",
      content: body, content_start: 0, content_end: body.length, content_complete: true, original_complete: true, event_time: INTERPRETATION_CLOCK
    });
    const seedRows = [
      makeRow("root-seed-0", "initial hit spitfire model"),
      makeRow("root-seed-1", "initial hit secondary context"),
      makeRow("root-seed-2", "initial hit trailing note")
    ];
    const bridgeARow = makeRow("root-bridge-a", "bridge alpha scale model kit");
    const bridgeBRow = makeRow("root-bridge-b", "bridge beta hobby shop");
    let pageSelReads = 0;
    const baseInput = {
      workspace_id: "ws-safety", query_text: "spitfire", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 120_000, memory_bytes: 120_000, page_budget: 4, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 36_864, max_encoded_bytes: 65_536 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers: {
        sourceRoots: () => ({ rows: seedRows, nativeVisits: 3, nativeBytes: 256, rowsRead: 3, bytesRead: 256, truncated: false, unavailable: false }),
        sourceRoot: (req: SourceRootRequest) => {
          pageSelReads += 1;
          const hit = [...seedRows, bridgeARow, bridgeBRow].find((r) => r.root_id === req.rootId);
          return hit ? { row: hit, unavailable: false, rowsRead: 1, bytesRead: hit.content.length } : { row: null, unavailable: true, rowsRead: 0, bytesRead: 0 };
        }
      },
      task_evidence: {
        mode: "select", contract: emptyObsContract, observations: [], max_observation_steps: 4,
        bridge_hints: [
          { query_hint: "scale model kit", bridge_tokens: ["scale", "model", "kit"] },
          { query_hint: "hobby shop", bridge_tokens: ["hobby", "shop"] }
        ]
      }
    } as unknown as ConditionalFieldRecallRequest;
    const fastOrigin = {} as Parameters<typeof selectTaskEvidencePageOrder>[0]["originState"];
    const fastMeter = new SourceSemanticResourceLedger({ work_units: 60_000, memory_bytes: 60_000 });
    const fastValues = seedRows.map((r) => ({
      accepting: true,
      milligrades: 900,
      state: {
        target: sourceRecallTarget({
          workspace_id: "ws-safety", root_kind: "source_record", root_id: r.root_id,
          source_version: "v1", content_digest: DIG_U, evidence_object_id: null
        }),
        hypothesis_id: "h-1", program_state: "p-1", time_state: "t-1", binding_context: "b-1"
      }
    })) as unknown as Parameters<typeof selectTaskEvidencePageOrder>[0]["snapshot"]["values"];
    const fastAccessor = { size: fastValues.length, at: (idx: number) => fastValues[idx] };
    const fastOut = selectTaskEvidencePageOrder({
      originState: fastOrigin,
      state: { source_facts: new Map() } as unknown as Parameters<typeof selectTaskEvidencePageOrder>[0]["state"],
      input: baseInput,
      interpretation: { query_id: "q-fast", snapshot_id: SNAPSHOT_ID } as unknown as Parameters<typeof selectTaskEvidencePageOrder>[0]["interpretation"],
      snapshot: { values: fastValues } as unknown as Parameters<typeof selectTaskEvidencePageOrder>[0]["snapshot"],
      baseOrderedValues: fastAccessor,
      meter: fastMeter,
      cost: new RequestCostLedger(),
      requestDigest: "req-fast",
      reserveWorkForFraming: 0
    });
    expect(fastOut).toBe(fastAccessor);
    expect(pageSelReads).toBe(0);
    expect(fastMeter.spentWork).toBe(0);

    // Full loop: 3 initial seeds + 2 multi-step bridge probes that each incur 70 KB transient scan native_bytes
    // inside a 120 KB memory_bytes budget (would fail at step 1 without transient scan byte release,
    // and would evict all initial seeds without seed:<root> obligations).
    const seedOnlyRun = runConditionalFieldRecallWithReceipt({
      ...baseInput,
      task_evidence: { ...baseInput.task_evidence!, max_observation_steps: 0 }
    });
    let nomCalls = 0;
    const loopRes = runTaskEvidenceObservationLoop({
      input: {
        ...baseInput,
        snapshot_id: seedOnlyRun.index.snapshot_id,
        readers: {
          ...baseInput.readers,
          nominateSources: (args) => {
            nomCalls += 1;
            const targetRow = args.query.includes("scale") ? bridgeARow : bridgeBRow;
            return {
              result: {
                policy: "source-index-interleaved-prefix.v1",
                navigation_digest: null,
                completion: "complete",
                nominations: [],
                accounting: { attempted: 1, admitted: 1, duplicate: 0, rejected: 0, scope_denied: 0, native_unknown: 0, resource_refused: 0, stale: 0, nomination_limit: 0 },
                resources: { work: 10, memory_bytes: 70_000, native_bytes: 70_000, sql_internal_work: "unknown" },
                resource_refusals: [],
                lexical: { completion: "complete", index_coverage: "complete", reason: null, limitations: [], tokenization: null },
                vector: { completion: "not_run", state: null, reason: "not_requested", inspected_windows: 0, invalid_windows: 0, validation: "not_run", ranking: "exact_over_inspected_subset", input: { status: "unavailable", reason: "not_requested" } },
                limitations: []
              },
              witness: [],
              admitted_roots: [sourceRecallTarget({
                workspace_id: "ws-safety", root_kind: "source_record", root_id: targetRow.root_id,
                source_version: "v1", content_digest: DIG_U, evidence_object_id: null
              })]
            };
          }
        }
      },
      initialIndex: seedOnlyRun.index,
      cost: new RequestCostLedger(),
      executionReceipt: seedOnlyRun.execution_receipt,
      deliveryId: "del-multistep",
      requestDigest: "req-multistep"
    });
    expect(nomCalls).toBe(2);
    expect(loopRes.execution_receipt.task_delivery_receipt?.resource_vector.open_actions_taken).toBe(2);
    const deliveredRoots = loopRes.execution_receipt.task_delivery_receipt?.selected_roots ?? [];
    expect(deliveredRoots).toContain("root-bridge-a");
    expect(deliveredRoots).toContain("root-bridge-b");
    expect(deliveredRoots).toContain("root-seed-0");
    // page_budget = 4: 2 acquired roots displace only 1 trailing seed (root-seed-2), keeping top seeds root-seed-0 & root-seed-1.
    expect(deliveredRoots).toHaveLength(4);
    expect(deliveredRoots).toContain("root-seed-1");
  });

  it("prioritizes lexical bridge nominations ahead of interleaved vector-only distractors", () => {
    const makeRow = (id: string, body: string) => ({
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: id,
      revision: "v1", digest: DIG_U, evidence_object_id: null, scope_class: "project",
      content: body, content_start: 0, content_end: body.length, content_complete: true, original_complete: true, event_time: INTERPRETATION_CLOCK
    });
    const seedRow = makeRow("root-seed-lex", "User: Elena sketched pottery at The Art Cube venue.");
    const distractorRow = makeRow("root-vec-distractor", "User: Routine studio note #18: weekday open log.");
    const witnessRow = makeRow("root-lex-witness", "User: The Art Cube pottery facility bulletin: open every Friday.");
    const rowsById = new Map([
      [seedRow.root_id, seedRow],
      [distractorRow.root_id, distractorRow],
      [witnessRow.root_id, witnessRow]
    ]);
    const targetFor = (rootId: string) => ({
      source_id: rootId,
      target: sourceRecallTarget({
        workspace_id: "ws-safety", root_kind: "source_record", root_id: rootId,
        source_version: "v1", content_digest: DIG_U, evidence_object_id: null
      })
    });
    const contract: TaskContract = {
      contract_version: 1, task_revision: "lex-bridge-priority", query_digest: "q-lex",
      query_tokens: ["pottery", "venue"], objective: { kind: "open_qa" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"],
      declared_scope: { domain_id: "general", scope_kind: "open_corpus" },
      premise_goals: [{ goal_id: "place", predicate: "Elena's pottery venue", join_vars: ["venue"], focus_tokens: ["pottery", "venue"] }]
    };
    const baseInput = {
      workspace_id: "ws-safety", query_text: "What weekday is Elena's pottery venue open?",
      snapshot_id: SNAPSHOT_ID, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
      authorized_scopes: ["project"], enumeration_policy: "native_query",
      result_kind_view: "source_only", response_view: "passage",
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 200_000, memory_bytes: 512_000, page_budget: 1, finalization_reserve: 64, min_envelope: 8 },
      delivery_budget: { max_total_tokens: 4_096, max_encoded_bytes: 65_536 },
      readers: {
        sourceRoots: () => ({ rows: [seedRow], nativeVisits: 1, nativeBytes: 64, rowsRead: 1, bytesRead: 64, truncated: false, unavailable: false }),
        sourceRoot: (req: SourceRootRequest) => {
          const found = rowsById.get(req.rootId) ?? null;
          return found
            ? { row: found, unavailable: false, rowsRead: 1, bytesRead: found.content.length }
            : { row: null, unavailable: true, rowsRead: 0, bytesRead: 0 };
        }
      },
      task_evidence: { mode: "select", contract, observations: [], max_observation_steps: 1 }
    } as unknown as ConditionalFieldRecallRequest;
    const seedOnly = runConditionalFieldRecallWithReceipt({ ...baseInput, task_evidence: { ...baseInput.task_evidence!, max_observation_steps: 0 } });
    const hydratedOrder: string[] = [];
    const loopRes = runTaskEvidenceObservationLoop({
      input: {
        ...baseInput,
        snapshot_id: seedOnly.index.snapshot_id,
        readers: {
          ...baseInput.readers,
          sourceRoot: (req: SourceRootRequest) => {
            hydratedOrder.push(req.rootId);
            const found = rowsById.get(req.rootId) ?? null;
            return found
              ? { row: found, unavailable: false, rowsRead: 1, bytesRead: found.content.length }
              : { row: null, unavailable: true, rowsRead: 0, bytesRead: 0 };
          },
          nominateSources: () => ({
            result: {
              policy: "source-index-interleaved-prefix.v1",
              navigation_digest: null,
              completion: "complete",
              nominations: [
                { source: targetFor(seedRow.root_id), lexical: [{ rank: 0, lane: "unicode61", lane_rank: 0, bm25: 1.5 }], vector: null },
                { source: targetFor(distractorRow.root_id), lexical: [], vector: { rank: 0, cosine: 0.99, window: { window_id: "w-1", start_byte: 0, end_byte: 48, token_count: 8 } } },
                { source: targetFor(witnessRow.root_id), lexical: [{ rank: 1, lane: "unicode61", lane_rank: 1, bm25: 1.1 }], vector: null }
              ],
              accounting: { attempted: 3, admitted: 3, duplicate: 0, rejected: 0, scope_denied: 0, native_unknown: 0, resource_refused: 0, stale: 0, nomination_limit: 0 },
              resources: { work: 10, memory_bytes: 2_048, native_bytes: 2_048, sql_internal_work: "unknown" },
              resource_refusals: [],
              lexical: { completion: "complete", index_coverage: "complete", reason: null, limitations: [], tokenization: null },
              vector: { completion: "complete", state: null, reason: null, inspected_windows: 3, invalid_windows: 0, validation: "complete", ranking: "exact_over_inspected_subset", input: { status: "unavailable", reason: "not_requested" } },
              limitations: []
            },
            witness: []
          })
        }
      },
      initialIndex: seedOnly.index,
      cost: new RequestCostLedger(),
      executionReceipt: seedOnly.execution_receipt,
      deliveryId: "del-lex-prio",
      requestDigest: "req-lex-prio"
    });
    expect(hydratedOrder[0]).toBe(witnessRow.root_id);
    expect(loopRes.execution_receipt.task_delivery_receipt?.selected_roots).toEqual([witnessRow.root_id]);
  });

  it("repacks a dense 66-obligation + edge witness candidate without overflowing schema bounds and keeps real obligations ahead of retention priority", () => {
    const denseParts = Array.from({ length: 66 }, (_, i) => `item-${String(i).padStart(2, "0")}`);
    const denseText = `User: Catalog ${denseParts.join(" ")}.`;
    const seedExp = {
      workspace_id: "ws-safety", root_id: "root-dense-64", source_version: "v1",
      content_digest: DIG_U, start_byte: 0, end_byte: Buffer.byteLength(denseText, "utf8"), text: denseText
    };
    const denseCat = issueHostSpanCatalog(seedExp, {
      requested_subspans: denseParts.map((part) => {
        const relStart = Buffer.byteLength(denseText.slice(0, denseText.indexOf(part)), "utf8");
        return { rel_start: relStart, rel_end: relStart + Buffer.byteLength(part, "utf8") };
      })
    });
    const denseObs = denseParts.map((part, i) => {
      const admitted = admitGroundedObservation(denseCat, {
        observation_id: `obs-dense-${String(i).padStart(2, "0")}`,
        task_revision: "rev-dense-64",
        root_id: "root-dense-64",
        source_version: "v1",
        content_digest: DIG_U,
        mention_span_id: requireHostSpan(denseCat, part).span_id,
        canonical_key: part,
        subject_match: "true",
        category_match: "true",
        realization_state: "realized_current",
        temporal_reading: { kind: "undated" }
      });
      if (admitted.status !== "admitted") throw new Error(admitted.reason);
      return admitted.observation;
    });
    const denseEdge = {
      edge_id: "eq-dense-01",
      left_observation_id: denseObs[0]!.observation_id,
      right_observation_id: denseObs[1]!.observation_id,
      supporting_spans: [denseObs[0]!.mention_span, denseObs[1]!.mention_span],
      epistemic_status: "conditional_hypothesis" as const
    };
    const denseRow = {
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-dense-64",
      revision: "v1", digest: DIG_U, evidence_object_id: null, scope_class: "project",
      content: denseText, content_start: 0, content_end: Buffer.byteLength(denseText, "utf8"),
      content_complete: true, original_complete: true, event_time: INTERPRETATION_CLOCK
    };
    const acquiredContent = "User: Auxiliary bridge note with no qualifying observations.";
    const acquiredRow = {
      kind: "source_record" as const, workspace_id: "ws-safety", root_id: "root-acquired-0",
      revision: "v1", digest: DIG_C, evidence_object_id: null, scope_class: "project",
      content: acquiredContent,
      content_start: 0, content_end: Buffer.byteLength(acquiredContent, "utf8"), content_complete: true, original_complete: true, event_time: INTERPRETATION_CLOCK
    };
    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-dense-64", query_digest: "q-dense-64",
      query_tokens: ["catalog", "bridge"], objective: { kind: "open_qa" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"],
      declared_scope: { domain_id: "general", scope_kind: "open_corpus" },
      premise_goals: [{ goal_id: "g-bridge", predicate: "find bridge note", focus_tokens: ["bridge"] }]
    };
    const baseInput = {
      workspace_id: "ws-safety", query_text: "catalog bridge",
      snapshot_id: SNAPSHOT_ID, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
      authorized_scopes: ["project"], enumeration_policy: "native_query",
      result_kind_view: "source_only", response_view: "passage",
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 200_000, memory_bytes: 512_000, page_budget: 1, finalization_reserve: 64, min_envelope: 8 },
      delivery_budget: { max_total_tokens: 4_096, max_encoded_bytes: 65_536 },
      readers: {
        sourceRoots: () => ({ rows: [denseRow], nativeVisits: 1, nativeBytes: denseRow.content.length, rowsRead: 1, bytesRead: denseRow.content.length, truncated: false, unavailable: false }),
        sourceRoot: (req: SourceRootRequest) => {
          const found = req.rootId === denseRow.root_id ? denseRow : req.rootId === acquiredRow.root_id ? acquiredRow : null;
          return found
            ? { row: found, unavailable: false, rowsRead: 1, bytesRead: found.content.length }
            : { row: null, unavailable: true, rowsRead: 0, bytesRead: 0 };
        }
      },
      task_evidence: { mode: "select", contract, observations: denseObs, equality_edges: [denseEdge], max_observation_steps: 1 }
    } as unknown as ConditionalFieldRecallRequest;
    const seedOnly = runConditionalFieldRecallWithReceipt({ ...baseInput, task_evidence: { ...baseInput.task_evidence!, max_observation_steps: 0 } });
    const acquiredTarget = sourceRecallTarget({
      workspace_id: "ws-safety", root_kind: "source_record", root_id: acquiredRow.root_id,
      source_version: "v1", content_digest: DIG_C, evidence_object_id: null
    });
    const loopRes = runTaskEvidenceObservationLoop({
      input: {
        ...baseInput,
        snapshot_id: seedOnly.index.snapshot_id,
        readers: {
          ...baseInput.readers,
          nominateSources: () => ({ result: null, witness: [], admitted_roots: [acquiredTarget] })
        }
      },
      initialIndex: seedOnly.index,
      cost: new RequestCostLedger(),
      executionReceipt: seedOnly.execution_receipt,
      deliveryId: "del-dense-64",
      requestDigest: "req-dense-64"
    });
    // Must not throw ZodError on 66 real obligations + edge witness, and real obligations strictly outrank an acquired root with 0 obligations.
    expect(loopRes.execution_receipt.task_delivery_receipt?.selected_roots).toEqual([denseRow.root_id]);

    // High Finding 3 regression: a base PoolSlot with 65 non-contiguous extra_fragments (66 disjoint runs)
    // must NOT throw ZodError in repackWithAcquiredCandidates; it degrades cleanly to representable variants.
    const disjointPool = buildInitialPool(seedOnly.index, { ...baseInput, response_view: "passage" } as unknown as ConditionalFieldRecallRequest);
    const disjointSlot = disjointPool.byRoot.get(denseRow.root_id)!;
    const disjointExtras = Array.from({ length: 65 }, (_, i) => {
      const start = 2000 + i * 20;
      const text = `frag-${String(i).padStart(2, "0")}`;
      return { start_byte: start, end_byte: start + text.length, text };
    });
    disjointPool.byRoot.set(denseRow.root_id, { ...disjointSlot, extra_fragments: disjointExtras });
    expect(() => repackWithAcquiredCandidates({
      input: { ...baseInput, response_view: "passage" } as unknown as ConditionalFieldRecallRequest,
      baseTask: baseInput.task_evidence!,
      originIndex: seedOnly.index,
      baseIndex: seedOnly.index,
      pool: disjointPool,
      incumbentRoots: [denseRow.root_id],
      budget: { max_total_tokens: 4_096, max_encoded_bytes: 65_536 },
      nonSourceEntries: disjointPool.nonSourceEntries,
      cost: new RequestCostLedger(),
      finalizationReserve: 16,
      addedRootIds: [],
      newlyCoveredBytes: 100,
      trialAcquiredRootIds: new Set(),
      fitCandidate: () => true
    })).not.toThrow();
  });

  it("verifies repack (>4000 work fitCandidate) with encoder_fit_verified=true and promotes acquired roots over seeds in Discovery mode", () => {
    const mkDigest = (idx: number) => `sha256:${(500 + idx).toString(16).padStart(64, "0")}`;
    const seedRows = Array.from({ length: 20 }, (_, i) => {
      const content = `seed-passage-${String(i).padStart(2, "0")} ${"p".repeat(180)}`;
      return {
        kind: "source_record" as const, workspace_id: "ws-safety", root_id: `root-20s-${String(i).padStart(2, "0")}`,
        revision: "v1", digest: mkDigest(i), evidence_object_id: null, scope_class: "project",
        content, content_start: 0, content_end: content.length, content_complete: true, original_complete: true, event_time: INTERPRETATION_CLOCK
      };
    });
    const acqText = `acquired-witness-note ${"q".repeat(180)}`;
    const acqExp = {
      workspace_id: "ws-safety", root_id: "root-20s-acq", source_version: "v1",
      content_digest: mkDigest(99), start_byte: 0, end_byte: acqText.length, text: acqText
    };
    const acqCat = issueHostSpanCatalog(acqExp, { requested_subspans: [{ rel_start: 0, rel_end: 21 }] });
    const acqObs = admitGroundedObservation(acqCat, {
      observation_id: "obs-20s-acq", task_revision: "rev-20s", root_id: acqExp.root_id,
      source_version: "v1", content_digest: acqExp.content_digest,
      mention_span_id: requireHostSpan(acqCat, "acquired-witness-note").span_id,
      canonical_key: "key-20s-acq", compatibility_keys: ["anchor"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (acqObs.status !== "admitted") throw new Error(acqObs.reason);

    const contract: TaskContract = {
      contract_version: 1, task_revision: "rev-20s", query_digest: DIG_C,
      query_tokens: ["anchor"], objective: { kind: "open_qa" },
      subject_requirement: "any", temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"], declared_scope: { domain_id: "dom-20s", scope_kind: "open_corpus" }
    };
    const seedRun = runConditionalFieldRecallWithReceipt({
      workspace_id: "ws-safety", query_text: "anchor", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 90_000, memory_bytes: 1_048_576, page_budget: 20, finalization_reserve: 50, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 16_000, max_encoded_bytes: 65_536 },
      snapshot_id: SNAPSHOT_ID, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers: {
        sourceRoots: () => ({ rows: seedRows, nativeVisits: 20, nativeBytes: 4_000, rowsRead: 20, bytesRead: 4_000, truncated: false, unavailable: false }),
        sourceRoot: (req: SourceRootRequest) => {
          const row = seedRows.find((r) => r.root_id === req.rootId);
          return row === undefined ? { row: null, unavailable: true, rowsRead: 0, bytesRead: 0 } : { row, unavailable: false, rowsRead: 1, bytesRead: row.content.length };
        }
      }
    } as unknown as ConditionalFieldRecallRequest);

    const reqInput = {
      workspace_id: "ws-safety", query_text: "anchor", authorized_scopes: ["project"],
      budget: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, work_units: 90_000, memory_bytes: 1_048_576, page_budget: 20, finalization_reserve: 64, min_envelope: 5 },
      delivery_budget: { max_total_tokens: 16_000, max_encoded_bytes: 65_536 },
      snapshot_id: seedRun.index.snapshot_id, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "full",
      readers: {},
      task_evidence: { mode: "select" as const, contract, observations: [acqObs.observation], max_observation_steps: 2 }
    } as unknown as ConditionalFieldRecallRequest;
    const pool = buildInitialPool(seedRun.index, reqInput);
    const acqEntry = sourceIndexEntry({
      workspace_id: "ws-safety", root_kind: "source_record", root_id: acqExp.root_id,
      source_version: "v1", content_digest: acqExp.content_digest, evidence_object_id: null,
      association_milligrades: 500, hypothesis_id: "h-20s", program_state: "p-20s", time_state: INTERPRETATION_CLOCK, output_binding: "b-20s"
    });
    pool.byRoot.set(acqExp.root_id, {
      entry: { ...acqEntry, target: sourceRecallTarget({ workspace_id: "ws-safety", root_kind: "source_record", root_id: acqExp.root_id, source_version: "v1", content_digest: acqExp.content_digest, evidence_object_id: null, span: { content_start: 0, content_end: acqText.length, retained_extent: "body", content_complete: true, original_complete: true } }) },
      preview: acqText, start_byte: 0, end_byte: acqText.length, retained_extent: "body", content_complete: true, original_complete: true
    });
    const incumbentRoots = seedRows.map((r) => r.root_id);

    // 1. Heavy fitCandidate (4,500 work units > old 4,000 selectorWork & 256 fallbackReserve caps) succeeds with encoder_fit_verified=true.
    const heavySelectorRepack = repackWithAcquiredCandidates({
      input: reqInput, baseTask: reqInput.task_evidence!, originIndex: seedRun.index, baseIndex: seedRun.index,
      pool, incumbentRoots, budget: { max_total_tokens: 16_000, max_encoded_bytes: 65_536 },
      nonSourceEntries: pool.nonSourceEntries, cost: new RequestCostLedger(), finalizationReserve: 64,
      addedRootIds: [acqExp.root_id], newlyCoveredBytes: acqText.length, trialAcquiredRootIds: new Set([acqExp.root_id]),
      fitCandidate: (_trial, _roots, meter) => {
        meter.charge(4_500, 0, "simulated 20-passage verification");
        return true;
      }
    });
    expect(heavySelectorRepack.retainIncumbentBackup).toBe(false);
    expect(heavySelectorRepack.selectedRootIds).toContain(acqExp.root_id);
    expect(heavySelectorRepack.diagnostics.anytime_bounds?.encoder_fit_verified).toBe(true);

    // 2. Discovery mode (observations = []): both selector and incremental fallback promote acquired root (priority=2) over trailing seed (priority=1) with >4k fitCandidate cost.
    const discoveryTask = { mode: "select" as const, contract, observations: [], max_observation_steps: 2 };
    const discoverySelectorRepack = repackWithAcquiredCandidates({
      input: { ...reqInput, task_evidence: discoveryTask }, baseTask: discoveryTask,
      originIndex: seedRun.index, baseIndex: seedRun.index,
      pool, incumbentRoots, budget: { max_total_tokens: 16_000, max_encoded_bytes: 65_536 },
      nonSourceEntries: pool.nonSourceEntries, cost: new RequestCostLedger(), finalizationReserve: 64,
      addedRootIds: [acqExp.root_id], newlyCoveredBytes: acqText.length,
      trialAcquiredRootIds: new Set([acqExp.root_id]), initialSeedRootIds: new Set(incumbentRoots),
      fitCandidate: (_trial, _roots, meter) => {
        meter.charge(4_200, 0, "simulated discovery 20-passage verification");
        return true;
      }
    });
    expect(discoverySelectorRepack.retainIncumbentBackup).toBe(false);
    expect(discoverySelectorRepack.selectedRootIds).toHaveLength(20);
    expect(discoverySelectorRepack.selectedRootIds).toContain(acqExp.root_id);
    expect(discoverySelectorRepack.diagnostics.anytime_bounds?.encoder_fit_verified).toBe(true);

    // Force selector exhaustion on full previews so tryIncrementalRepackFallback handles >4k fitCandidate using trimmed share slots.
    const fallbackPool = buildInitialPool(seedRun.index, reqInput);
    for (const r of seedRows) {
      const slot = fallbackPool.byRoot.get(r.root_id)!;
      const longText = `${r.content}${"x".repeat(200)}`;
      fallbackPool.byRoot.set(r.root_id, { ...slot, preview: longText, end_byte: longText.length });
    }
    const longAcq = `${acqText}${"y".repeat(200)}`;
    fallbackPool.byRoot.set(acqExp.root_id, {
      ...pool.byRoot.get(acqExp.root_id)!,
      preview: longAcq,
      end_byte: longAcq.length
    });
    let fallbackFits = 0;
    const discoveryFallbackRepack = repackWithAcquiredCandidates({
      input: { ...reqInput, budget: { ...reqInput.budget, work_units: 20_000 }, task_evidence: discoveryTask },
      baseTask: discoveryTask, originIndex: seedRun.index, baseIndex: seedRun.index,
      pool: fallbackPool, incumbentRoots, budget: { max_total_tokens: 6_000, max_encoded_bytes: 65_536 },
      nonSourceEntries: fallbackPool.nonSourceEntries, cost: new RequestCostLedger(), finalizationReserve: 64,
      addedRootIds: [acqExp.root_id], newlyCoveredBytes: longAcq.length,
      trialAcquiredRootIds: new Set([acqExp.root_id]), initialSeedRootIds: new Set(incumbentRoots),
      fitCandidate: (trial, _roots, meter) => {
        fallbackFits += 1;
        meter.charge(4_100, 0, "simulated fallback 20-passage verification");
        const maxPreview = Math.max(...[...trial.previews.values()].map((p) => Buffer.byteLength(p, "utf8")));
        return maxPreview <= 320;
      }
    });
    expect(fallbackFits).toBeGreaterThan(0);
    expect(discoveryFallbackRepack.retainIncumbentBackup).toBe(false);
    expect(discoveryFallbackRepack.selectedRootIds).toContain(acqExp.root_id);
    expect(discoveryFallbackRepack.diagnostics.anytime_bounds?.encoder_fit_verified).toBe(true);
  });
});
