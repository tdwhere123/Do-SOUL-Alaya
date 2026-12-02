import { describe, expect, it, vi } from "vitest";
import {
  SourceSemanticResourceExhausted,
  SourceSemanticResourceLedger,
  type GroundedEqualityEdge,
  type GroundedObservation,
  type GroundedObservationInput,
  type HostSpanCatalog,
  type SoulMemorySearchResponseWire,
  type SoulRecallPassageResponse,
  type TaskContract
} from "@do-soul/alaya-protocol";
import {
  admitGroundedObservation,
  createRecallVerificationMeter,
  issueHostSpanCatalog,
  reduceTaskEvidence,
  requireHostSpan,
  verifyDecodedDeliveryEvidence,
  verifyFinalRecallDeliveryReceipt
} from "../../../index.js";
import { buildMayCoalesceChecker } from "../../../recall/observation/observation-identity-quotient.js";
import { catWith, closedCert, contractFor, makeExp } from "./task-selector-fixtures.js";

function mustAdmitObs(
  cat: HostSpanCatalog,
  id: string,
  spanId: string,
  extra: Partial<Omit<GroundedObservationInput, "observation_id" | "root_id" | "source_version" | "content_digest" | "mention_span_id">> = {}
): GroundedObservation {
  const res = admitGroundedObservation(cat, {
    observation_id: id,
    task_revision: "rev-plan",
    root_id: cat.exposure.root_id,
    source_version: cat.exposure.source_version,
    content_digest: cat.exposure.content_digest,
    mention_span_id: spanId,
    subject_match: "true",
    category_match: "true",
    realization_state: "realized_current",
    temporal_reading: { kind: "undated" },
    ...extra
  });
  if (res.status !== "admitted") throw new Error(res.reason);
  return res.observation;
}

describe("temporal coordinate hull, endpoint conditions, receipt allowance, and coalesce accounting", () => {
  it("treats pre-cutoff temporal_reading + post-cutoff effective_at_iso as cutoff-straddling across count, latest, and endpoints", () => {
    const exp = makeExp("hull-root", "Start June 20; Event July 1-2 with July 10 effective", undefined, undefined, "ws-hull");
    const cat = catWith(exp, ["Start June 20", "Event July 1-2 with July 10 effective"]);
    const spanStart = requireHostSpan(cat, "Start June 20");
    const spanHull = requireHostSpan(cat, "Event July 1-2 with July 10 effective");
    const obsStart = mustAdmitObs(cat, "obs-start", spanStart.span_id, {
      goal_ids: ["start"], bindings: { actor: "alice" },
      temporal_reading: { kind: "interval", start_iso: "2023-06-20T00:00:00Z", end_iso: "2023-06-20T23:59:59Z", time_span_id: spanStart.span_id }
    });
    const obsHull = mustAdmitObs(cat, "obs-hull", spanHull.span_id, {
      goal_ids: ["end"], bindings: { actor: "alice" }, state_value: "updated",
      effective_at_iso: "2023-07-10T00:00:00Z",
      temporal_reading: { kind: "interval", start_iso: "2023-07-01T00:00:00Z", end_iso: "2023-07-02T23:59:59Z", time_span_id: spanHull.span_id }
    });
    const cutoff = "2023-07-05T23:59:59.999Z";
    const countRes = reduceTaskEvidence({
      contract: contractFor({ kind: "exact_count", as_of_iso: cutoff }, "frozen_authorized_subset"),
      observations: [obsHull],
      scope_certificate: closedCert("dom-plan", "rev-plan", [exp], [obsHull])
    });
    expect(countRes.observed_count_bounds).toMatchObject({ min: 0, max: 1 });
    expect(countRes.semantic_status).toBe("partial_with_bounds");

    const baseCert = closedCert("dom-plan", "rev-plan", [exp], [obsHull]);
    if (baseCert.status !== "exhausted_under_contract") throw new Error(baseCert.status);
    const latestRes = reduceTaskEvidence({
      contract: contractFor({ kind: "latest", as_of_iso: cutoff }, "frozen_authorized_subset"),
      observations: [obsHull],
      scope_certificate: { ...baseCert, overwrite_window_closed: { checked_through_iso: cutoff, task_revision: "rev-plan" } }
    });
    expect(latestRes.semantic_status).toBe("partial_with_bounds");
    expect(latestRes.task_answer_bounds.singleton_answer).toBeUndefined();

    const relRes = reduceTaskEvidence({
      contract: {
        ...contractFor({ kind: "open_qa", as_of_iso: cutoff }),
        premise_goals: [{ goal_id: "start", endpoint_order: 0, join_vars: ["actor"] }, { goal_id: "end", endpoint_order: 1, join_vars: ["actor"] }]
      },
      observations: [obsStart, obsHull]
    });
    expect(relRes.evidence_synthesis.relational_join?.goal_pair_day_range).toBeNull();
    expect(relRes.evidence_synthesis.relational_join?.conditional_endpoint_alternatives).toEqual([]);
  });

  it("emits supported endpoint guards and withholds a join on a structural category conflict", () => {
    const exp = makeExp("cond-root", "Start; Guarded subject; Guarded planned; Clean member; Dirty member", undefined, undefined, "ws-cond");
    const cat = catWith(exp, ["Start", "Guarded subject", "Guarded planned", "Clean member", "Dirty member"]);
    const [spanS, spanSubj, spanReal, spanClean, spanDirty] = ["Start", "Guarded subject", "Guarded planned", "Clean member", "Dirty member"].map((s) => requireHostSpan(cat, s));

    const obsStart = mustAdmitObs(cat, "ep-start", spanS!.span_id, {
      goal_ids: ["start"], bindings: { actor: "alice" },
      temporal_reading: { kind: "interval", start_iso: "2023-07-01T00:00:00Z", end_iso: "2023-07-01T23:59:59Z", time_span_id: spanS!.span_id }
    });
    const obsSubj = mustAdmitObs(cat, "ep-subj", spanSubj!.span_id, {
      goal_ids: ["end"], bindings: { actor: "alice" }, subject_match: { kind: "guarded", guard: { op: "var", var_id: "g_subj" } },
      temporal_reading: { kind: "interval", start_iso: "2023-07-04T00:00:00Z", end_iso: "2023-07-04T23:59:59Z", time_span_id: spanSubj!.span_id }
    });
    const obsReal = mustAdmitObs(cat, "ep-real", spanReal!.span_id, {
      goal_ids: ["end"], bindings: { actor: "alice" }, realization_state: "realized_current", realization_guard: { op: "var", var_id: "g_real" },
      temporal_reading: { kind: "interval", start_iso: "2023-07-06T00:00:00Z", end_iso: "2023-07-06T23:59:59Z", time_span_id: spanReal!.span_id }
    });
    const obsClean = mustAdmitObs(cat, "ep-clean", spanClean!.span_id, {
      goal_ids: ["end"], bindings: { actor: "alice" },
      temporal_reading: { kind: "interval", start_iso: "2023-07-08T00:00:00Z", end_iso: "2023-07-08T23:59:59Z", time_span_id: spanClean!.span_id }
    });
    const obsDirty = mustAdmitObs(cat, "ep-dirty", spanDirty!.span_id, {
      goal_ids: ["end"], bindings: { actor: "alice" }, category_match: "false",
      temporal_reading: { kind: "interval", start_iso: "2023-07-09T00:00:00Z", end_iso: "2023-07-09T23:59:59Z", time_span_id: spanDirty!.span_id }
    });
    const eqCleanDirty: GroundedEqualityEdge = {
      edge_id: "eq-clean-dirty", left_observation_id: obsClean.observation_id, right_observation_id: obsDirty.observation_id,
      supporting_spans: [spanClean!, spanDirty!], epistemic_status: "structural_exact"
    };
    const contract: TaskContract = {
      ...contractFor({ kind: "open_qa" }),
      allowed_realization_states: ["realized_current", "realized_historical"],
      premise_goals: [{ goal_id: "start", endpoint_order: 0, join_vars: ["actor"] }, { goal_id: "end", endpoint_order: 1, join_vars: ["actor"] }]
    };
    const conflict = reduceTaskEvidence({ contract, observations: [obsStart, obsSubj, obsClean, obsDirty], equality_edges: [eqCleanDirty] });
    expect(conflict.semantic_status).toBe("model_conflict");
    expect(conflict.conflicts).toContainEqual(expect.objectContaining({
      observation_ids: expect.arrayContaining(["ep-clean", "ep-dirty"])
    }));
    expect(conflict.evidence_synthesis.relational_join).toBeNull();
    const supported = reduceTaskEvidence({ contract, observations: [obsStart, obsSubj] });
    const alts = supported.evidence_synthesis.relational_join?.conditional_endpoint_alternatives ?? [];
    expect(alts.find((a) => a.endpoints[1]?.observation_id === "ep-subj")?.guards).toEqual([{
      kind: "subject_match", observation_id: "ep-subj", required_value: true, guard: { op: "var", var_id: "g_subj" }
    }]);

    const obsStartPlanned = mustAdmitObs(cat, "ep-start-planned", spanS!.span_id, {
      goal_ids: ["start"], bindings: { actor: "alice" }, realization_state: "planned_or_hypothetical",
      temporal_reading: { kind: "interval", start_iso: "2023-07-01T00:00:00Z", end_iso: "2023-07-01T23:59:59Z", time_span_id: spanS!.span_id }
    });
    const plannedContract: TaskContract = {
      ...contract,
      allowed_realization_states: ["planned_or_hypothetical"]
    };
    const plannedRes = reduceTaskEvidence({ contract: plannedContract, observations: [obsStartPlanned, obsReal] });
    const plannedAlts = plannedRes.evidence_synthesis.relational_join?.conditional_endpoint_alternatives ?? [];
    expect(plannedAlts.find((a) => a.endpoints[1]?.observation_id === "ep-real")?.guards).toEqual([{
      kind: "realization_guard", observation_id: "ep-real", required_value: false, guard: { op: "var", var_id: "g_real" }
    }]);
  });

  it("aborts verifyDecodedDeliveryEvidence before decoding 50 observations at work_units=0 and accounts positive spend when funded", () => {
    const exp = makeExp("batch-50", "Fifty items observation carrier", undefined, undefined, "ws-b50");
    const cat = issueHostSpanCatalog(exp, { requested_subspans: [{ rel_start: 0, rel_end: exp.end_byte }] });
    const spanId = cat.spans[0]!.span_id;
    const observations = Array.from({ length: 50 }, (_, i) => mustAdmitObs(cat, `obs-50-${String(i).padStart(2, "0")}`, spanId));
    const wire: SoulRecallPassageResponse = {
      response_view: "passage", passage_version: 1, passage_kind: "page", delivery_id: "del-b50", total_count: 1,
      items: [{
        kind: "source_passage", label: "R01", payload_available: true,
        source_target: { root_kind: "source_record", root_id: exp.root_id, source_version: exp.source_version, content_digest: exp.content_digest, evidence_object_id: null },
        fragments: [{ start_byte: 0, end_byte: exp.end_byte, text: exp.text }],
        coverage: { covered_intervals: [{ start_byte: 0, end_byte: exp.end_byte }], retained_extent: "body", more_before: false, more_after: false, next_offset: null, original_fidelity: "original_body" }
      }]
    };
    const baseInput = {
      wire, workspace_id: "ws-b50", request_digest: `sha256:${"d".repeat(64)}`, snapshot_id: "snap-b50",
      program_kind: "native_query", selector_mode: "select" as const, candidate_count: 1, selected_roots: [exp.root_id],
      task_evidence: { mode: "select" as const, contract: contractFor({ kind: "exact_count" }), observations },
      stage_timings_ms: { compile_ms: 1, acquire_ms: 1, observe_ms: 1, select_ms: 1, encode_ms: 1, verify_ms: 1, total_ms: 6 },
      resource_vector: {
        max_encoded_bytes: 32_768, max_total_tokens: 4000, max_total_tokens_unit: "utf8_bytes" as const,
        page_budget: 4, work_units_spent: 10, memory_bytes_spent: 100, native_bytes_read: 50,
        provider_calls: 0, garden_enqueue: 0 as const, open_actions_taken: 0
      }
    };
    const zeroReceipt = verifyDecodedDeliveryEvidence({
      ...baseInput,
      meter: new SourceSemanticResourceLedger({ work_units: 0, memory_bytes: 1_000_000 })
    });
    expect(zeroReceipt.execution_status).toBe("budget_exhausted");
    expect(zeroReceipt.recoverable_observation_ids).toEqual([]);
    expect(zeroReceipt.dropped_or_stale_observation_ids).toEqual([]);
    expect(zeroReceipt.within_wire_budget).toBe(false);
    expect(zeroReceipt.certificate_assumptions).toContain("verification_budget_exhausted");
    expect(zeroReceipt.observed_count_bounds.max).toBe(50);

    const missing = makeExp("missing", "Not on this page", undefined, undefined, "ws-b50");
    const missingCatalog = catWith(missing, [missing.text]);
    const partiallyChecked = verifyDecodedDeliveryEvidence({
      ...baseInput,
      resource_vector: { ...baseInput.resource_vector, wire_bytes: 0 },
      task_evidence: { ...baseInput.task_evidence,
        observations: [mustAdmitObs(missingCatalog, "known-missing", requireHostSpan(missingCatalog, missing.text).span_id), ...observations] },
      meter: new SourceSemanticResourceLedger({ work_units: 7, memory_bytes: 1_000_000 })
    });
    expect(partiallyChecked.execution_status).toBe("budget_exhausted");
    expect(partiallyChecked.dropped_or_stale_observation_ids).toEqual(["known-missing"]);
    expect(partiallyChecked.recoverable_observation_ids).toEqual([]);

    const giantText = "測".repeat(150_000);
    const item = wire.items[0]!;
    if (item.kind !== "source_passage") throw new Error("expected source passage fixture");
    const unadmittedWire = { ...wire, items: [{ ...item, fragments: [{ start_byte: 0, end_byte: 450_000, text: giantText }] }] };
    const from = vi.spyOn(Buffer, "from");
    try {
      const refused = verifyDecodedDeliveryEvidence({ ...baseInput, wire: unadmittedWire, envelope: unadmittedWire,
        meter: new SourceSemanticResourceLedger({ work_units: 4, memory_bytes: 1_000_000 }) });
      expect(refused.within_wire_budget).toBe(false);
      expect(refused.certificate_assumptions).toContain("verification_budget_exhausted");
      expect(refused.dropped_or_stale_observation_ids).toEqual([]);
      expect(from.mock.calls.some(([value]) => value === giantText)).toBe(false);
    } finally { from.mockRestore(); }

    const fundedReceipt = verifyDecodedDeliveryEvidence({
      ...baseInput,
      meter: new SourceSemanticResourceLedger({ work_units: 10_000, memory_bytes: 1_000_000 })
    });
    expect(fundedReceipt.execution_status).not.toBe("budget_exhausted");
    expect(fundedReceipt.resource_vector.work_units_spent).toBeGreaterThan(10);
  });

  it("caps verifyFinalRecallDeliveryReceipt to remaining requestedBudget after priorReceipt spend", () => {
    const companionWire: SoulMemorySearchResponseWire = {
      delivery_id: "del-final",
      total_count: 0,
      results: [],
      active_constraints: [],
      active_constraints_count: null,
      active_constraints_completeness: "incomplete",
      degradation_reason: null
    };
    const receipt = verifyFinalRecallDeliveryReceipt({
      payload: companionWire,
      companionWire,
      workspaceId: "ws-final",
      snapshotId: "snap-final",
      taskEvidence: { mode: "select", contract: contractFor({ kind: "exact_count" }), observations: [] },
      priorReceipt: {
        request_digest: "req-final",
        program_kind: "native_query",
        selector_mode: "select",
        candidate_count: 0,
        selected_roots: [],
        resource_vector: {
          wire_bytes: 0, max_encoded_bytes: 32_768, max_total_tokens: 4000, max_total_tokens_unit: "utf8_bytes",
          delivered_slot_count: 0, page_budget: 4, interval_union_bytes: 0,
          work_units_spent: 100, memory_bytes_spent: 1000, native_bytes_read: 0,
          provider_calls: 0, garden_enqueue: 0, open_actions_taken: 0
        }
      },
      maxEncodedBytes: 32_768,
      maxTotalTokens: 4000,
      pageBudget: 4,
      providerCalls: 0,
      requestedBudget: { work_units: 100, memory_bytes: 1_000_000 }
    });
    expect(receipt.execution_status).toBe("budget_exhausted");
    expect(receipt.certificate_assumptions).toContain("verification_budget_exhausted");

    const scratchReleasedReceipt = verifyFinalRecallDeliveryReceipt({
      payload: companionWire,
      companionWire,
      workspaceId: "ws-final",
      snapshotId: "snap-final",
      taskEvidence: { mode: "select", contract: contractFor({ kind: "exact_count" }), observations: [] },
      priorReceipt: {
        request_digest: "req-final",
        program_kind: "native_query",
        selector_mode: "select",
        candidate_count: 0,
        selected_roots: [],
        resource_vector: {
          wire_bytes: 0, max_encoded_bytes: 32_768, max_total_tokens: 4000, max_total_tokens_unit: "utf8_bytes",
          delivered_slot_count: 0, page_budget: 4, interval_union_bytes: 0,
          work_units_spent: 100, memory_bytes_spent: 1_200_000, native_bytes_read: 0,
          provider_calls: 0, garden_enqueue: 0, open_actions_taken: 0
        }
      },
      maxEncodedBytes: 32_768,
      maxTotalTokens: 4000,
      pageBudget: 4,
      providerCalls: 0,
      requestedBudget: { work_units: 10_000, memory_bytes: 1_000_000 },
      retainedMemoryBytes: 40_000
    });
    expect(scratchReleasedReceipt.execution_status).not.toBe("budget_exhausted");
    expect(scratchReleasedReceipt.certificate_assumptions).not.toContain("verification_budget_exhausted");

    const retainedExhaustedReceipt = verifyFinalRecallDeliveryReceipt({
      payload: companionWire,
      companionWire,
      workspaceId: "ws-final",
      snapshotId: "snap-final",
      taskEvidence: { mode: "select", contract: contractFor({ kind: "exact_count" }), observations: [] },
      priorReceipt: {
        request_digest: "req-final",
        program_kind: "native_query",
        selector_mode: "select",
        candidate_count: 0,
        selected_roots: [],
        resource_vector: {
          wire_bytes: 0, max_encoded_bytes: 32_768, max_total_tokens: 4000, max_total_tokens_unit: "utf8_bytes",
          delivered_slot_count: 0, page_budget: 4, interval_union_bytes: 0,
          work_units_spent: 100, memory_bytes_spent: 1_000_000, native_bytes_read: 0,
          provider_calls: 0, garden_enqueue: 0, open_actions_taken: 0
        }
      },
      maxEncodedBytes: 32_768,
      maxTotalTokens: 4000,
      pageBudget: 4,
      providerCalls: 0,
      requestedBudget: { work_units: 10_000, memory_bytes: 1_000_000 },
      retainedMemoryBytes: 1_000_000
    });
    expect(retainedExhaustedReceipt.execution_status).toBe("budget_exhausted");
    expect(retainedExhaustedReceipt.certificate_assumptions).toContain("verification_budget_exhausted");
  });

  it("debits repeated final attempts, including the interrupted attempt, from one allowance", () => {
    const wire: SoulMemorySearchResponseWire = {
      delivery_id: "del-retry", total_count: 0, results: [], active_constraints: [],
      active_constraints_count: null, active_constraints_completeness: "incomplete", degradation_reason: null
    };
    const params = {
      payload: wire, companionWire: wire, workspaceId: "ws-retry", snapshotId: "snap-retry",
      taskEvidence: { mode: "select" as const, contract: contractFor({ kind: "exact_count" }), observations: [] },
      maxEncodedBytes: 32_768, maxTotalTokens: 4000, pageBudget: 4, providerCalls: 0
    };
    const generous = createRecallVerificationMeter({ work_units: 1000, memory_bytes: 1_000_000 });
    expect(verifyFinalRecallDeliveryReceipt({ ...params, meter: generous }).within_wire_budget).toBe(true);
    const singleAttemptWork = generous.spentWork;
    const total = singleAttemptWork * 2 - 2;
    const pool = createRecallVerificationMeter({ work_units: total, memory_bytes: 1_000_000 });
    const fitted = verifyFinalRecallDeliveryReceipt({ ...params, meter: pool });
    expect(fitted.within_wire_budget).toBe(true);
    const afterFit = pool.remaining();
    const failed = verifyFinalRecallDeliveryReceipt({ ...params, meter: pool });
    expect(failed.within_wire_budget).toBe(false);
    expect(failed.certificate_assumptions).toContain("verification_budget_exhausted");
    expect(failed.resource_vector.work_units_spent).toBe(pool.spentWork);
    expect(pool.work).toBeLessThan(afterFit.work_units);
    expect(pool.spentWork).toBeLessThanOrEqual(total);
    expect(pool.bytes).toBe(afterFit.memory_bytes);
    expect(pool.bytes).toBeLessThan(1_000_000);

    const funded = createRecallVerificationMeter({ work_units: 2 * singleAttemptWork, memory_bytes: 1_000_000 });
    expect(verifyFinalRecallDeliveryReceipt({ ...params, meter: funded }).within_wire_budget).toBe(true);
    expect(verifyFinalRecallDeliveryReceipt({ ...params, meter: funded }).within_wire_budget).toBe(true);
    expect(funded.work).toBe(0);
  });

  it("throws SourceSemanticResourceExhausted during conflict-set expansion under tight may-coalesce meter", () => {
    const exp = makeExp("coal-root", "Coalesce node", undefined, undefined, "ws-coal");
    const span = issueHostSpanCatalog(exp, { requested_subspans: [{ rel_start: 0, rel_end: exp.end_byte }] }).spans[0]!;
    const mayEqEdges: GroundedEqualityEdge[] = ([["n0", "n1"], ["n1", "n2"], ["n2", "n4"], ["n0", "d1"]] as const).map(([l, r], idx) => ({
      edge_id: `may-${idx}`, left_observation_id: l, right_observation_id: r,
      supporting_spans: [span], epistemic_status: "conditional_hypothesis"
    }));
    const meter = new SourceSemanticResourceLedger({ work_units: 40, memory_bytes: 1_000_000 });
    const checker = buildMayCoalesceChecker({
      observationIds: ["n0", "n1", "n2", "d1", "n4"],
      mustPairs: [],
      mayEqEdges,
      diffEdges: [{
        edge_id: "diff-n1-d1", left_observation_id: "n1", right_observation_id: "d1",
        supporting_spans: [span], epistemic_status: "structural_exact"
      }],
      meter
    });
    expect(() => checker.mayCoalesceRoots("n0", "n4")).toThrow(SourceSemanticResourceExhausted);
  });

  it("charges conflict expansion for every exclusion inherited from the preceding root", () => {
    const exp = makeExp("coalesce-exclusions", "Exclusion graph");
    const span = requireHostSpan(catWith(exp, ["Exclusion graph"]), "Exclusion graph");
    function expansionCost(exclusions: number) {
      const excluded = Array.from({ length: exclusions }, (_, index) => `other-${index}`);
      const edge = (left: string, right: string) => ({
        edge_id: `${left}-${right}`, left_observation_id: left, right_observation_id: right, supporting_spans: [span]
      });
      const may = [edge("start", "mid"), edge("mid", "end"), ...excluded.map(id => edge("end", id))];
      const distinct = [...excluded.map(id => edge("start", id)), edge("mid", excluded[0]!)];
      const meter = new SourceSemanticResourceLedger({ work_units: 10_000, memory_bytes: 1_000_000 });
      const checker = buildMayCoalesceChecker({
        observationIds: ["start", "mid", "end", ...excluded], mustPairs: [], meter,
        mayEqEdges: may.map(e => ({ ...e, epistemic_status: "conditional_hypothesis" })),
        diffEdges: distinct.map(e => ({ ...e, epistemic_status: "structural_exact" }))
      });
      const charges = vi.spyOn(meter, "charge");
      expect(checker.mayCoalesceRoots("start", "end")).toBe(true);
      const expansions = charges.mock.calls.filter(([, , reason]) => reason === "may-coalesce conflict expansion");
      expect(expansions).toHaveLength(1);
      return expansions[0]![0];
    }
    expect(expansionCost(12) - expansionCost(2)).toBeGreaterThanOrEqual(10);
  });
});
