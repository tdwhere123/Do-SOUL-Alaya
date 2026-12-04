import { describe, expect, it } from "vitest";
import { CONDITIONAL_FIELD_SCHEMA_VERSION, sourceIndexEntry, sourceRecallTarget, type TaskContract } from "@do-soul/alaya-protocol";
import { admitGroundedObservation, issueHostSpanCatalog, requireHostSpan } from "../../../index.js";
import { runConditionalFieldRecallWithReceipt } from "../../../recall/runtime/recall-service-runner.js";
import type { ConditionalFieldRecallRequest } from "../../../recall/runtime/recall-service-runner-types.js";
import { RequestCostLedger } from "../../../recall/runtime/request-cost-ledger.js";
import { buildInitialPool, repackWithAcquiredCandidates } from "../../../recall/runtime/task-evidence-loop-repack.js";
import { runTaskEvidenceObservationLoop } from "../../../recall/runtime/task-evidence-observation-loop.js";
import { FAR_FUTURE_EXPIRY, INTERPRETATION_CLOCK, SNAPSHOT_ID } from "../conditional-field/reference/deployment.fixture.js";

const DIG_U = `sha256:${"a".repeat(64)}`;

const DIG_P = `sha256:${"b".repeat(64)}`;

describe("budgeted task witness repacking", () => {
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
});
