import { describe, expect, it } from "vitest";
import {
  CONDITIONAL_FIELD_SCHEMA_VERSION,
  SourceSemanticResourceLedger,
  indexEntryCacheKey,
  sourceIndexEntry,
  sourceRecallTarget,
  type TaskContract
} from "@do-soul/alaya-protocol";
import { admitGroundedObservation, issueHostSpanCatalog, requireHostSpan } from "../../../index.js";
import { runConditionalFieldRecallWithReceipt } from "../../../recall/runtime/recall-service-runner.js";
import type { ConditionalFieldRecallRequest } from "../../../recall/runtime/recall-service-runner-types.js";
import { RequestCostLedger } from "../../../recall/runtime/request-cost-ledger.js";
import { buildInitialPool, repackWithAcquiredCandidates } from "../../../recall/runtime/task-evidence-loop-repack.js";
import { nextFittingWidthTrials } from "../../../recall/runtime/task-repack-width-trials.js";
import { runTaskEvidenceObservationLoop } from "../../../recall/runtime/task-evidence-observation-loop.js";
import { FAR_FUTURE_EXPIRY, INTERPRETATION_CLOCK, SNAPSHOT_ID } from "../conditional-field/reference/deployment.fixture.js";

const DIG_U = `sha256:${"a".repeat(64)}`;

const DIG_C = `sha256:${"c".repeat(64)}`;

type SourceRootRequest = Parameters<NonNullable<ConditionalFieldRecallRequest["readers"]["sourceRoot"]>>[0];

describe("task repack selection and fallback", () => {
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
      query_tokens: ["anchor", "witness"], objective: { kind: "open_qa" },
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
