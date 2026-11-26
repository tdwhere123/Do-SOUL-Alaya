import {
  normalizeObservationInstantToUtc, observationInstantOrderKey,
  type GroundedObservation, type ScopeCertificate, type ScopeExtractionReceipt, type ScopeInventoryPin,
  type SourceExposureDescriptor, type TaskContract
} from "@do-soul/alaya-protocol";
import { describe, expect, it } from "vitest";
import {
  admitGroundedDifferenceEdge, admitGroundedEqualityEdge, admitGroundedObservation, admitSamePinSlice,
  computeExtractionCoverageDigest, computeInventoryManifestDigest, planTaskObservations, reduceTaskEvidence,
  replacePinSlice, replaceRootSnapshot, requireHostSpan, retractRootObservations
} from "../../../index.js";
import {
  baseContract, bruteForceCountOracle, catalogWithSubs, makeClosedCert, makeExposure, mustAdmit, priorGuard
} from "./task-evidence-fixtures.js";

describe("Task evidence scope and source revisions", () => {
  it("enforces verified edge catalogs and 3-mode pin-verified DRed revisions", () => {
    const expFull = makeExposure({ root_id: "r1", text: "cat Alpha | cat Beta" });
    const sep = Buffer.byteLength("cat Alpha | ", "utf8");
    const expSlice1 = { ...expFull, start_byte: 0, end_byte: sep - 3, text: "cat Alpha" };
    const expSlice2 = { ...expFull, start_byte: sep, end_byte: expFull.end_byte, text: "cat Beta" };
    const cat1 = catalogWithSubs(expSlice1, ["cat Alpha"]);
    const cat2 = catalogWithSubs(expSlice2, ["cat Beta"]);

    const mode1 = admitSamePinSlice({ observations: [], equality_edges: [], difference_edges: [] }, cat1, [{
      observation_id: "o1", task_revision: "rev-1", root_id: "r1", source_version: "v1", content_digest: "dig-r1-v1",
      mention_span_id: requireHostSpan(cat1, "cat Alpha").span_id, subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    }]);
    expect(mode1.committed).toBe(true);
    const mode1b = admitSamePinSlice(mode1, cat2, [{
      observation_id: "o2", task_revision: "rev-1", root_id: "r1", source_version: "v1", content_digest: "dig-r1-v1",
      mention_span_id: requireHostSpan(cat2, "cat Beta").span_id, subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    }]);
    expect(mode1b.observations.map((o) => o.observation_id)).toEqual(["o1", "o2"]);

    // Tampered span in edge throws even when observation exists
    const fakeSpan = { ...mode1b.observations[0]!.mention_span, text: "TAMPERED" };
    expect(() => admitGroundedEqualityEdge({
      edge_id: "eq-bad", left_observation_id: "o1", right_observation_id: "o2", supporting_spans: [fakeSpan], epistemic_status: "structural_exact"
    }, mode1b.observations, [cat1, cat2])).toThrow();

    // Mode 2: replacePinSlice replaces only slice 2 while keeping o1 in slice 1 intact
    const mode2 = replacePinSlice(mode1b, cat2, [{
      observation_id: "o2-new", task_revision: "rev-1", root_id: "r1", source_version: "v1", content_digest: "dig-r1-v1",
      mention_span_id: requireHostSpan(cat2, "cat Beta").span_id, subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    }]);
    expect(mode2.committed).toBe(true);
    expect(mode2.observations.map((o) => o.observation_id)).toEqual(["o1", "o2-new"]);

    // Mode 3: replaceRootSnapshot requires expected_prior_pin when supplied and atomically swaps snapshot
    const expV2 = { ...makeExposure({ root_id: "r1", text: "cat Gamma", source_version: "v2", content_digest: "dig-r1-v2" }) };
    const catV2 = catalogWithSubs(expV2, ["cat Gamma"]);
    expect(() => replaceRootSnapshot(mode2, catV2, [], { expected_prior_pin: { source_version: "wrong", content_digest: "wrong" } })).toThrow();
    const mode3 = replaceRootSnapshot(mode2, catV2, [{
      observation_id: "o3", task_revision: "rev-1", root_id: "r1", source_version: "v2", content_digest: "dig-r1-v2",
      mention_span_id: requireHostSpan(catV2, "cat Gamma").span_id, subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    }], { expected_prior_pin: { source_version: "v1", content_digest: "dig-r1-v1" } });
    expect(mode3.committed).toBe(true);
    expect(mode3.observations.map((o) => o.observation_id)).toEqual(["o3"]);

    const retracted = retractRootObservations(mode3, "r1");
    expect(retracted.observations).toEqual([]);
  });

  it("Probes 1, 2, 4 & 7: prior_uniqueness/delivered_intervals/root inventory checks, 8-var complementary/guarded oracle, multi-fragment edge lookup & workspace-scoped DRed", () => {
    // Probe 1a: prior_uniqueness_invariant invalidated when extraction_receipts disagree with retracted observations
    const expP = makeExposure({ root_id: "r-p", text: "cat One" });
    const catP = catalogWithSubs(expP, ["cat One"]);
    const oP = mustAdmit(catP, "op", "cat One");
    const recP: ScopeExtractionReceipt = {
      workspace_id: "ws-wp2", root_id: "r-p", source_version: "v1", content_digest: "dig-r-p-v1",
      covered_intervals: [[0, expP.end_byte]], observation_ids: ["op"]
    };
    const priorCert: ScopeCertificate = {
      status: "exhausted_under_contract", domain_id: "dom-1", task_revision: "rev-1",
      manifest_digest: computeInventoryManifestDigest([]), inventory_pins: [],
      observed_coverage_digest: computeExtractionCoverageDigest([recP]), extraction_receipts: [recP],
      closure_basis: "prior_uniqueness_invariant", prior_uniqueness_invariant: { basis_ref: "uniq-1", task_revision: "rev-1" },
      conditional_on_extraction: true
    };
    const retractedPrior = reduceTaskEvidence({ contract: baseContract(), observations: [], scope_certificate: priorCert });
    expect(retractedPrior.scope_status).toBe("open");
    expect(retractedPrior.semantic_status).toBe("partial_with_bounds");

    // Probe 1b & 1c: delivered_intervals: [], authorized_inventory_pins, and exposures omission invalidate scope
    const fullCertP = makeClosedCert("dom-1", "rev-1", [expP], [oP]);
    const undelivered = reduceTaskEvidence({
      contract: baseContract(), observations: [oP], delivered_intervals: [], scope_certificate: fullCertP
    });
    expect(undelivered.scope_status).toBe("open");
    expect(undelivered.certificate_assumptions).toContain("scope_invalidated:undelivered_inventory_pin");

    const expExtra = makeExposure({ root_id: "r-extra", text: "dog Extra" });
    const missingAuth = reduceTaskEvidence({
      contract: baseContract({
        declared_scope: {
          domain_id: "dom-1", scope_kind: "frozen_authorized_subset",
          authorized_inventory_pins: [{ workspace_id: "ws-wp2", root_id: "r-extra", source_version: "v1", content_digest: "dig-r-extra-v1", byte_length: expExtra.end_byte }]
        }
      }),
      observations: [oP], scope_certificate: fullCertP
    });
    expect(missingAuth.scope_status).toBe("open");
    const missingExp = reduceTaskEvidence({
      contract: baseContract(), observations: [oP], exposures: [expP, expExtra], scope_certificate: fullCertP
    });
    expect(missingExp.scope_status).toBe("open");

    // Probe 2a: 8-variable sound_interval_only with complementary subj/cat disqualifications + guarded realization + conditional_hypothesis eq
    const exp8 = makeExposure({ root_id: "r-p2", text: "X1 X2 Y1 Y2 Z1 Z2" });
    const cat8 = catalogWithSubs(exp8, ["X1", "X2", "Y1", "Y2", "Z1", "Z2"]);
    const x1 = mustAdmit(cat8, "x1", "X1", { subject_match: "true", category_match: "false" });
    const x2 = mustAdmit(cat8, "x2", "X2", { subject_match: "false", category_match: "true" });
    const y1 = mustAdmit(cat8, "y1", "Y1", { subject_match: "true", category_match: "true" });
    const y2 = mustAdmit(cat8, "y2", "Y2", { subject_match: "true", category_match: "true", realization_guard: { op: "var", var_id: "g7" } });
    const z1 = mustAdmit(cat8, "z1", "Z1", { subject_match: { kind: "guarded", guard: { op: "var", var_id: "g1" } } });
    const z2 = mustAdmit(cat8, "z2", "Z2", { subject_match: { kind: "guarded", guard: { op: "var", var_id: "g2" } } });
    const obsP2 = [x1, x2, y1, y2, z1, z2];
    const eqX = admitGroundedEqualityEdge({ edge_id: "eq-x", left_observation_id: "x1", right_observation_id: "x2", guard: { op: "var", var_id: "g3" }, epistemic_status: "conditional_hypothesis" }, obsP2, [cat8]);
    const eqY = admitGroundedEqualityEdge({ edge_id: "eq-y", left_observation_id: "y1", right_observation_id: "y2", guard: { op: "var", var_id: "g4" }, epistemic_status: "conditional_hypothesis" }, obsP2, [cat8]);
    const diffYZ = admitGroundedDifferenceEdge({ edge_id: "d-yz", left_observation_id: "y1", right_observation_id: "z1", epistemic_status: "structural_exact" }, obsP2, [cat8]);
    const priorsP2 = ["g5", "g6", "g8"].map((v) => priorGuard({ op: "or", args: [{ op: "var", var_id: v }, { op: "const", value: true }] }));
    const vars8 = ["g1", "g2", "g3", "g4", "g5", "g6", "g7", "g8"];
    const p2Red = reduceTaskEvidence({
      contract: baseContract(), observations: obsP2, equality_edges: [eqX, eqY], difference_edges: [diffYZ], guard_constraints: priorsP2
    });
    const oracleP2 = bruteForceCountOracle(vars8, priorsP2, obsP2, [eqX, eqY], [diffYZ]);
    expect(p2Red.guard_evaluation_mode).toBe("sound_interval_only");
    expect(p2Red.observed_count_bounds.min).toBeLessThanOrEqual(Math.min(...oracleP2));
    expect(p2Red.observed_count_bounds.max).toBeGreaterThanOrEqual(Math.max(...oracleP2));

    // Probe 2b: 7 forced unrelated variables certify exact_count and latest cleanly
    const expF = makeExposure({ root_id: "r-7f", text: "cat Solo" });
    const catF = catalogWithSubs(expF, ["cat Solo"]);
    const oSolo = mustAdmit(catF, "osolo", "cat Solo", {
      subject_match: { kind: "guarded", guard: { op: "var", var_id: "f1" } },
      state_value: "active", effective_at_iso: "2024-02-01T00:00:00Z"
    });
    const forced7 = ["f1", "f2", "f3", "f4", "f5", "f6", "f7"].map((v) => priorGuard({ op: "var", var_id: v }));
    const certF = makeClosedCert("dom-1", "rev-1", [expF], [oSolo], { checked_through_iso: "2024-03-01T00:00:00Z", task_revision: "rev-1" });
    const fExact = reduceTaskEvidence({ contract: baseContract(), observations: [oSolo], guard_constraints: forced7, scope_certificate: certF });
    expect(fExact.semantic_status).toBe("certified_complete");
    expect(fExact.task_answer_bounds.singleton_answer).toBe(1);
    const fLatest = reduceTaskEvidence({ contract: baseContract({ objective: { kind: "latest" } }), observations: [oSolo], guard_constraints: forced7, scope_certificate: certF });
    expect(fLatest.semantic_status).toBe("certified_complete");
    expect(fLatest.task_answer_bounds.singleton_answer).toBe("active");

    // Probe 4 & Probe 7: multi-fragment same-pin catalogs, time-span slice withdrawal, and cross-workspace same root_id isolation
    const sep = Buffer.byteLength("cat Alpha ", "utf8");
    const frag1: SourceExposureDescriptor = {
      workspace_id: "ws-a", root_id: "r1", source_version: "v1", content_digest: "dig-shared",
      start_byte: 0, end_byte: Buffer.byteLength("cat Alpha", "utf8"), text: "cat Alpha"
    };
    const frag2: SourceExposureDescriptor = {
      workspace_id: "ws-a", root_id: "r1", source_version: "v1", content_digest: "dig-shared",
      start_byte: sep, end_byte: sep + Buffer.byteLength("yesterday", "utf8"), text: "yesterday"
    };
    const catFrag1 = catalogWithSubs(frag1, ["cat Alpha"]);
    const catFrag2 = catalogWithSubs(frag2, ["yesterday"]);
    const oa1 = mustAdmit(catFrag1, "oa1", "cat Alpha");
    const oaTimeRes = admitGroundedObservation(catFrag1, {
      observation_id: "oa2", task_revision: "rev-1", root_id: "r1", source_version: "v1", content_digest: "dig-shared",
      mention_span_id: requireHostSpan(catFrag1, "cat Alpha").span_id, subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "undated" }
    });
    expect(oaTimeRes.status).toBe("admitted");
    const oaTimeObs: GroundedObservation = {
      ...oa1,
      observation_id: "oa-time",
      temporal_reading: { kind: "interval", start_iso: "2024-01-01T00:00:00Z", end_iso: "2024-01-01T23:59:59Z", time_span: requireHostSpan(catFrag2, "yesterday") }
    };
    const multiFragEq = admitGroundedEqualityEdge({
      edge_id: "eq-mf", left_observation_id: "oa1", right_observation_id: "oa-time",
      supporting_spans: [requireHostSpan(catFrag1, "cat Alpha"), requireHostSpan(catFrag2, "yesterday")],
      epistemic_status: "structural_exact"
    }, [oa1, oaTimeObs], [catFrag1, catFrag2]);
    expect(multiFragEq.supporting_spans.length).toBe(2);
    expect(() => admitGroundedEqualityEdge({
      edge_id: "eq-ambig-id", left_observation_id: "oa1", right_observation_id: "oa-time",
      supporting_span_ids: ["S1"], epistemic_status: "structural_exact"
    }, [oa1, oaTimeObs], [catFrag1, catFrag2])).toThrow();

    const expWsB = makeExposure({ workspace_id: "ws-b", root_id: "r1", text: "cat Beta and cat Gamma" });
    const catWsB = catalogWithSubs(expWsB, ["cat Beta", "cat Gamma"]);
    const ob1 = mustAdmit(catWsB, "ob1", "cat Beta");
    const ob2 = mustAdmit(catWsB, "ob2", "cat Gamma");
    const eqWsB = admitGroundedEqualityEdge({ edge_id: "eq-wsb", left_observation_id: "ob1", right_observation_id: "ob2", epistemic_status: "structural_exact" }, [ob1, ob2], [catWsB]);
    const crossState = { observations: [oa1, oaTimeObs, ob1, ob2], equality_edges: [multiFragEq, eqWsB], difference_edges: [] };

    const afterSlice2 = replacePinSlice(crossState, catFrag2, []);
    expect(afterSlice2.observations.map((o) => o.observation_id)).toEqual(["oa1", "ob1", "ob2"]);
    expect(afterSlice2.equality_edges.map((e) => e.edge_id)).toEqual(["eq-wsb"]);

    const afterRetractWsA = retractRootObservations(afterSlice2, "r1", "ws-a");
    expect(afterRetractWsA.observations.map((o) => o.observation_id)).toEqual(["ob1", "ob2"]);
    expect(afterRetractWsA.equality_edges.map((e) => e.edge_id)).toEqual(["eq-wsb"]);

    // Round-4 Probe 4: edge whose endpoints sit in ws-b but whose explicit supporting_span has workspace_id ws-a MUST be retracted when ws-a is replaced/retracted
    const expWsAFull = makeExposure({ workspace_id: "ws-a", root_id: "r1", text: "cat Alpha" });
    const catWsAFull = catalogWithSubs(expWsAFull, ["cat Alpha"]);
    const spanWsA = requireHostSpan(catWsAFull, "cat Alpha");
    const crossWsEdge = admitGroundedEqualityEdge({
      edge_id: "eq-cross-ws", left_observation_id: "ob1", right_observation_id: "ob2",
      supporting_spans: [spanWsA], epistemic_status: "structural_exact"
    }, [ob1, ob2], [catWsAFull, catWsB]);
    const crossEdgeState = { observations: [ob1, ob2], equality_edges: [eqWsB, crossWsEdge], difference_edges: [] };
    expect(replacePinSlice(crossEdgeState, catWsAFull, []).equality_edges.map((e) => e.edge_id)).toEqual(["eq-wsb"]);
    expect(retractRootObservations(crossEdgeState, "r1", "ws-a").equality_edges.map((e) => e.edge_id)).toEqual(["eq-wsb"]);
  });

  it("Round-4 Probes 1 & 2: enforces prior_uniqueness_invariant delivery & <=1 semantics and canonical UTC sameSpanInstantKey", () => {
    const expP = makeExposure({ root_id: "r-pu", text: "cat UniqueA cat UniqueB" });
    const catP = catalogWithSubs(expP, ["cat UniqueA", "cat UniqueB"]);
    const oA = mustAdmit(catP, "ou1", "cat UniqueA");
    const oB = mustAdmit(catP, "ou2", "cat UniqueB");
    const pinP: ScopeInventoryPin = { workspace_id: "ws-wp2", root_id: "r-pu", source_version: "v1", content_digest: "dig-r-pu-v1", byte_length: expP.end_byte };
    const mkPriorCert = (pins: readonly ScopeInventoryPin[], receipts: readonly ScopeExtractionReceipt[]): ScopeCertificate => ({
      status: "exhausted_under_contract", domain_id: "dom-1", task_revision: "rev-1",
      manifest_digest: computeInventoryManifestDigest(pins), inventory_pins: pins,
      observed_coverage_digest: computeExtractionCoverageDigest(receipts), extraction_receipts: receipts,
      closure_basis: "prior_uniqueness_invariant", prior_uniqueness_invariant: { basis_ref: "pu-1", task_revision: "rev-1" },
      conditional_on_extraction: true
    });

    // delivered_intervals: [] invalidates prior_uniqueness_invariant (both with receipts & empty receipts), never certifying 0
    const recEmpty: ScopeExtractionReceipt = { workspace_id: "ws-wp2", root_id: "r-pu", source_version: "v1", content_digest: "dig-r-pu-v1", covered_intervals: [[0, expP.end_byte]], observation_ids: [] };
    const undelWithRec = reduceTaskEvidence({
      contract: baseContract(), observations: [], delivered_intervals: [], scope_certificate: mkPriorCert([pinP], [recEmpty])
    });
    expect(undelWithRec.scope_status).toBe("open");
    expect(undelWithRec.certificate_assumptions).toContain("scope_invalidated:undelivered_extraction_receipt");
    const undelNoRec = reduceTaskEvidence({
      contract: baseContract(), observations: [], delivered_intervals: [], scope_certificate: mkPriorCert([pinP], [])
    });
    expect(undelNoRec.scope_status).toBe("open");
    expect(undelNoRec.certificate_assumptions).toContain("scope_invalidated:undelivered_inventory_pin");

    // Valid prior_uniqueness without exhausted inventory & min === 0: scope_status stays "open", bounds [0, 1] for exact_count/enumerate/at_least_k(1), "false" only for k >= 2
    const openPuCert = mkPriorCert([], []);
    const puZeroExact = reduceTaskEvidence({ contract: baseContract(), observations: [], scope_certificate: openPuCert });
    expect(puZeroExact.scope_status).toBe("open");
    expect(puZeroExact.semantic_status).toBe("partial_with_bounds");
    expect(puZeroExact.task_answer_bounds).toEqual({ min: 0, max: 1 });
    const puZeroEnum = reduceTaskEvidence({ contract: baseContract({ objective: { kind: "enumerate" } }), observations: [], scope_certificate: openPuCert });
    expect(puZeroEnum.semantic_status).toBe("partial_with_bounds");
    const puZeroGe1 = reduceTaskEvidence({ contract: baseContract({ objective: { kind: "at_least_k", threshold_k: 1 } }), observations: [], scope_certificate: openPuCert });
    expect(puZeroGe1.semantic_status).toBe("partial_with_bounds");
    const puZeroGe2 = reduceTaskEvidence({ contract: baseContract({ objective: { kind: "at_least_k", threshold_k: 2 } }), observations: [], scope_certificate: openPuCert });
    expect(puZeroGe2.semantic_status).toBe("certified_complete");
    expect(puZeroGe2.task_answer_bounds.singleton_answer).toBe("false");

    // min=1 & max=1 closes via prior_uniqueness_invariant to exhausted_under_contract + singleton_answer: 1
    const recOne: ScopeExtractionReceipt = { workspace_id: "ws-wp2", root_id: "r-pu", source_version: "v1", content_digest: "dig-r-pu-v1", covered_intervals: [[0, 11]], observation_ids: ["ou1"] };
    const puOne = reduceTaskEvidence({
      contract: baseContract(), observations: [oA],
      delivered_intervals: [{ root_id: "r-pu", source_version: "v1", content_digest: "dig-r-pu-v1", start_byte: 0, end_byte: 11 }],
      scope_certificate: mkPriorCert([pinP], [recOne])
    });
    expect(puOne.scope_status).toBe("exhausted_under_contract");
    expect(puOne.semantic_status).toBe("certified_complete");
    expect(puOne.task_answer_bounds.singleton_answer).toBe(1);

    // min >= 2 contradicts prior_uniqueness_invariant -> scope open + prior_uniqueness_exceeded
    const diffAB = admitGroundedDifferenceEdge({ edge_id: "d-ab", left_observation_id: "ou1", right_observation_id: "ou2", epistemic_status: "structural_exact" }, [oA, oB], [catP]);
    const recTwo: ScopeExtractionReceipt = { workspace_id: "ws-wp2", root_id: "r-pu", source_version: "v1", content_digest: "dig-r-pu-v1", covered_intervals: [[0, expP.end_byte]], observation_ids: ["ou1", "ou2"] };
    const puExceeded = reduceTaskEvidence({ contract: baseContract(), observations: [oA, oB], difference_edges: [diffAB], scope_certificate: mkPriorCert([pinP], [recTwo]) });
    expect(puExceeded.scope_status).toBe("open");
    expect(puExceeded.semantic_status).toBe("partial_with_bounds");
    expect(puExceeded.task_answer_bounds.max).toBe("unbounded");
    expect(puExceeded.certificate_assumptions).toContain("scope_invalidated:prior_uniqueness_exceeded");

    // Round-4 Probe 2 + Final UTC Offset Authority: "Z" vs ".000Z" vs "+08:00" same-span contradiction & invalid offset rejection
    const oRealZ = mustAdmit(catP, "oz1", "cat UniqueA", { effective_at_iso: "2026-01-01T00:00:00Z", realization_state: "realized_current" });
    const oPlanMs = mustAdmit(catP, "oz2", "cat UniqueA", { effective_at_iso: "2026-01-01T00:00:00.000Z", realization_state: "planned_or_hypothetical" });
    const eqSame = admitGroundedEqualityEdge({ edge_id: "eq-zms", left_observation_id: "oz1", right_observation_id: "oz2", epistemic_status: "structural_exact" }, [oRealZ, oPlanMs], [catP]);
    const zmsConflict = reduceTaskEvidence({ contract: baseContract(), observations: [oRealZ, oPlanMs], equality_edges: [eqSame] });
    expect(zmsConflict.semantic_status).toBe("model_conflict");
    expect(zmsConflict.conflicts[0]?.kind).toBe("internal_equality_difference_conflict");

    const oPlanOffset = mustAdmit(catP, "oz3", "cat UniqueA", { effective_at_iso: "2026-01-01T08:00:00+08:00", realization_state: "planned_or_hypothetical" });
    const eqOffset = admitGroundedEqualityEdge({ edge_id: "eq-off", left_observation_id: "oz1", right_observation_id: "oz3", epistemic_status: "structural_exact" }, [oRealZ, oPlanOffset], [catP]);
    const offsetConflict = reduceTaskEvidence({ contract: baseContract(), observations: [oRealZ, oPlanOffset], equality_edges: [eqOffset] });
    expect(offsetConflict.semantic_status).toBe("model_conflict");
    expect(offsetConflict.conflicts[0]?.kind).toBe("internal_equality_difference_conflict");

    expect(() => mustAdmit(catP, "obad1", "cat UniqueA", { effective_at_iso: "2026-01-01T08:00:00+25:00" })).toThrow();
    expect(() => mustAdmit(catP, "obad2", "cat UniqueA", { effective_at_iso: "2026-02-30T08:00:00+02:00" })).toThrow();
    expect(normalizeObservationInstantToUtc("0099-01-01T08:00:00+08:00")).toBe("0099-01-01T00:00:00Z");
    expect(observationInstantOrderKey("0099-01-01T08:00:00+08:00")).toBe(observationInstantOrderKey("0099-01-01T00:00:00Z"));
  });

  it("orders same-root open_at before dirHits on truncated confirmed observations and ranks distinctive unread ahead of unconfirmed primary residuals", () => {
    const expTrunc = makeExposure({ root_id: "r-trunc", text: "book novel opening lines", delivery_slot: { delivery_id: "del-trunc", label: "R01" } });
    expect(expTrunc.end_byte).toBe(24);
    const catTrunc = catalogWithSubs(expTrunc, ["novel"]);
    const obsTruncRes = admitGroundedObservation(catTrunc, {
      observation_id: "obs-trunc", task_revision: "rev-1", root_id: "r-trunc", source_version: "v1", content_digest: "dig-r-trunc-v1",
      mention_span_id: requireHostSpan(catTrunc, "novel").span_id, canonical_key: "novel", compatibility_keys: ["novel"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (obsTruncRes.status !== "admitted") throw new Error(obsTruncRes.reason);
    const obsTrunc = obsTruncRes.observation;
    const winContract: TaskContract = baseContract({
      query_tokens: ["book", "341", "pages"],
      temporal_requirement: { kind: "within_window", start_iso: "2024-01-01T00:00:00Z", end_iso: "2024-01-31T23:59:59Z", interpretation_clock: "2024-01-31T23:59:59Z" }
    });
    const dirOther = [{ label: "D-other", delivery_id: "del-other", line: "novel 341 pages" }];
    const redTrunc = reduceTaskEvidence({ contract: winContract, observations: [obsTrunc], exposures: [expTrunc], directory_entries: dirOther });

    const planTrunc = planTaskObservations({
      contract: winContract, reduction: redTrunc, observations: [obsTrunc], exposures: [expTrunc], directory_entries: dirOther,
      unread_spans: [{ root_id: "r-trunc", next_offset: 24, has_next_turn: true }]
    });
    expect(planTrunc.gaps.map((g) => g.legal_action)).toMatchObject([
      { kind: "open_at", root_id: "r-trunc", byte_offset: 24 },
      { kind: "open_directory_entry", label: "D-other" },
      { kind: "adjacent_turns", root_id: "r-trunc", adjacent_turns: 2 }
    ]);

    const planNonTrunc = planTaskObservations({
      contract: winContract, reduction: redTrunc, observations: [obsTrunc], exposures: [expTrunc], directory_entries: dirOther,
      unread_spans: [{ root_id: "r-trunc", next_offset: -1, has_next_turn: true }]
    });
    expect(planNonTrunc.gaps.map((g) => g.legal_action)).toMatchObject([
      { kind: "open_directory_entry", label: "D-other" },
      { kind: "adjacent_turns", root_id: "r-trunc", adjacent_turns: 2 }
    ]);

    const fillers = Array.from({ length: 5 }, (_, i) => makeExposure({ root_id: `r-fill-${i}`, text: `company memo entry ${i}` }));
    const expUnconf = makeExposure({ root_id: "r-unconf", text: "company something x1" });
    const catUnconf = catalogWithSubs(expUnconf, ["something"]);
    const obsUnconfRes = admitGroundedObservation(catUnconf, {
      observation_id: "obs-unconf", task_revision: "rev-1", root_id: "r-unconf", source_version: "v1", content_digest: "dig-r-unconf-v1",
      mention_span_id: requireHostSpan(catUnconf, "something").span_id, canonical_key: "something", compatibility_keys: ["unconf-anchor"],
      subject_match: "true", category_match: "unknown", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (obsUnconfRes.status !== "admitted") throw new Error(obsUnconfRes.reason);
    const obsUnconf = obsUnconfRes.observation;
    const expDist = makeExposure({ root_id: "r-dist", text: "chaudhary memo opening section" });
    const tierContract = baseContract({ query_tokens: ["chaudhary", "company"] });
    const expsTier = [...fillers, expUnconf, expDist];
    const redTier = reduceTaskEvidence({ contract: tierContract, observations: [obsUnconf], exposures: expsTier });
    const planTier = planTaskObservations({
      contract: tierContract, reduction: redTier, observations: [obsUnconf], exposures: expsTier,
      unread_spans: [{ root_id: "r-unconf", next_offset: 20 }, { root_id: "r-dist", next_offset: 30 }]
    });
    expect(planTier.gaps.slice(0, 2).map((g) => g.legal_action)).toMatchObject([
      { kind: "open_at", root_id: "r-dist", byte_offset: 30 },
      { kind: "open_at", root_id: "r-unconf", byte_offset: 20 }
    ]);

    const expConf = makeExposure({ root_id: "r-conf", text: "company confirmed x1" });
    const obsConf = mustAdmit(catalogWithSubs(expConf, ["confirmed"]), "obs-conf", "confirmed", { subject_match: "true", category_match: "true" });
    const tierWinContract: TaskContract = { ...tierContract, temporal_requirement: winContract.temporal_requirement };
    const expsConf = [...expsTier, expConf];
    const redConf = reduceTaskEvidence({ contract: tierWinContract, observations: [obsUnconf, obsConf], exposures: expsConf });
    const planConf = planTaskObservations({
      contract: tierWinContract, reduction: redConf, observations: [obsUnconf, obsConf], exposures: expsConf,
      unread_spans: [{ root_id: "r-unconf", next_offset: 20 }, { root_id: "r-dist", next_offset: 30 }, { root_id: "r-conf", next_offset: 20 }]
    });
    expect(planConf.gaps.slice(0, 3).map((g) => g.legal_action)).toMatchObject([
      { kind: "open_at", root_id: "r-conf", byte_offset: 20 },
      { kind: "open_at", root_id: "r-dist", byte_offset: 30 },
      { kind: "open_at", root_id: "r-unconf", byte_offset: 20 }
    ]);

    const planBridge = planTaskObservations({
      contract: tierContract, reduction: redTier, observations: [obsUnconf], exposures: expsTier,
      unread_spans: [{ root_id: "r-dist", next_offset: 30 }, { root_id: "r-fill-0", next_offset: fillers[0]!.end_byte }]
    });
    expect(planBridge.gaps.map((g) => g.legal_action)).toMatchObject([
      { kind: "open_at", root_id: "r-dist", byte_offset: 30 },
      { kind: "bridge_recall" },
      { kind: "open_at", root_id: "r-fill-0", byte_offset: fillers[0]!.end_byte }
    ]);
  });
});
