import { TaskTemporalRequirementSchema, type GuardConstraint, type PremiseGuardExpr, type ScopeCertificate, type ScopeExtractionReceipt } from "@do-soul/alaya-protocol";
import { describe, expect, it } from "vitest";
import {
  admitGroundedDifferenceEdge, admitGroundedEqualityEdge, admitGroundedObservation, computeExtractionCoverageDigest,
  computeInventoryManifestDigest, reduceTaskEvidence, requireHostSpan
} from "../../../index.js";
import { evaluateTemporalReading } from "../../../recall/observation/mention-component-contraction.js";
import {
  baseContract, bruteForceCountOracle, catalogWithSubs, makeClosedCert, makeExposure, mustAdmit, priorGuard
} from "./task-evidence-fixtures.js";

describe("TaskEvidenceReducer, correlated guard worlds & ScopeCertificate", () => {
  it("retracts tentative equalities and differences independently and keeps unresolved identity", () => {
    const exp = makeExposure({ root_id: "r-hypotheses", text: "pet A pet B" });
    const cat = catalogWithSubs(exp, ["pet A", "pet B"]);
    const observations = [mustAdmit(cat, "a1", "pet A"), mustAdmit(cat, "a2", "pet B")];
    const input = { contract: baseContract(), observations, scope_certificate: makeClosedCert("dom-1", "rev-1", [exp], observations) };
    const relation = {
      edge_id: "hyp", left_observation_id: "a1", right_observation_id: "a2",
      epistemic_status: "conditional_hypothesis" as const
    };
    const eq = admitGroundedEqualityEdge(relation, observations, [cat]);
    const diff = admitGroundedDifferenceEdge(relation, observations, [cat]);
    const callerGuard: PremiseGuardExpr = { op: "var", var_id: "__hyp_edge:diff:hyp" };
    const certainty = [priorGuard(callerGuard)];
    for (const edges of [{ equality_edges: [eq] }, { difference_edges: [diff] }]) {
      const reduction = reduceTaskEvidence({ ...input, ...edges, guard_constraints: certainty });
      expect(reduction.observed_count_bounds).toMatchObject({ min: 1, max: 2, feasible_counts: [1, 2] });
    }
    const conflict = reduceTaskEvidence({
      ...input, equality_edges: [eq], difference_edges: [{ ...diff, guard: callerGuard }], guard_constraints: certainty
    });
    expect(conflict.semantic_status).toBe("partial_with_bounds");
    expect(conflict.observed_count_bounds).toMatchObject({ min: 1, max: 2, feasible_counts: [1, 2] });
    expect(conflict.conflicts).toContainEqual(expect.objectContaining({ kind: "tentative_merge_conflict" }));
    expect(conflict.qualification_residual.unresolved_identity_pairs).toContainEqual(["a1", "a2"]);

    const refutedMerge = reduceTaskEvidence({
      ...input, equality_edges: [eq], difference_edges: [{ ...diff, epistemic_status: "structural_exact" }]
    });
    expect(refutedMerge).toMatchObject({
      semantic_status: "certified_complete",
      observed_count_bounds: { min: 2, max: 2, feasible_counts: [2] },
      task_answer_bounds: { min: 2, max: 2, singleton_answer: 2 }
    });
    expect(refutedMerge.conflicts).toContainEqual(expect.objectContaining({ kind: "tentative_merge_conflict" }));

    const forced = Array.from({ length: 6 }, (_, i) => priorGuard({ op: "var", var_id: `premise-${i}` }, `ref-${i}`));
    for (const edges of [{ equality_edges: [eq] }, { difference_edges: [diff] }]) {
      const conservative = reduceTaskEvidence({ ...input, ...edges, guard_constraints: forced });
      expect(conservative.guard_evaluation_mode).toBe("sound_interval_only");
      expect(conservative.observed_count_bounds).toMatchObject({ min: 1, max: 2 });
    }
  });

  it("discards tentative merges that contradict realization at the same span and instant", () => {
    const exp = makeExposure({ root_id: "r-same-span", text: "pet A" });
    const cat = catalogWithSubs(exp, ["pet A"]);
    const observations = [
      mustAdmit(cat, "current", "pet A"),
      mustAdmit(cat, "planned", "pet A", { realization_state: "planned_or_hypothetical" })
    ];
    const eq = admitGroundedEqualityEdge({
      edge_id: "hyp", left_observation_id: "current", right_observation_id: "planned", epistemic_status: "conditional_hypothesis"
    }, observations, [cat]);
    const reduction = reduceTaskEvidence({
      contract: baseContract(), observations, equality_edges: [eq], scope_certificate: makeClosedCert("dom-1", "rev-1", [exp], observations)
    });
    expect(reduction.semantic_status).toBe("certified_complete");
    expect(reduction.observed_count_bounds).toMatchObject({ min: 1, max: 1, feasible_counts: [1] });
    expect(reduction.task_answer_bounds.singleton_answer).toBe(1);
    expect(reduction.conflicts).toContainEqual(expect.objectContaining({ kind: "tentative_merge_conflict" }));
  });

  it("marks exactly the reductions that refine the vacuous task answer bound", () => {
    const exp = makeExposure({ root_id: "r-informative", text: "pet A" });
    const cat = catalogWithSubs(exp, ["pet A"]);
    const definite = mustAdmit(cat, "a", "pet A");
    const unknown = { ...definite, subject_match: "unknown" as const };
    const vacuous = reduceTaskEvidence({ contract: baseContract(), observations: [unknown] });
    expect(vacuous).toMatchObject({ has_informative_bound: false, task_answer_bounds: { min: 0, max: "unbounded" } });
    const lower = reduceTaskEvidence({ contract: baseContract(), observations: [definite] });
    expect(lower).toMatchObject({ has_informative_bound: true, task_answer_bounds: { min: 1, max: "unbounded" } });
    const enumerate = reduceTaskEvidence({ contract: baseContract({ objective: { kind: "enumerate" } }), observations: [definite] });
    expect(enumerate).toMatchObject({ has_informative_bound: true, task_answer_bounds: { min: 1, max: "unbounded" } });
    const upper = reduceTaskEvidence({
      contract: baseContract(), observations: [unknown], scope_certificate: makeClosedCert("dom-1", "rev-1", [exp], [unknown])
    });
    expect(upper).toMatchObject({
      semantic_status: "partial_with_bounds", has_informative_bound: true, task_answer_bounds: { min: 0, max: 1 }
    });
    const certified = reduceTaskEvidence({
      contract: baseContract(), observations: [], scope_certificate: makeClosedCert("dom-1", "rev-1", [], [])
    });
    expect(certified).toMatchObject({
      semantic_status: "certified_complete", has_informative_bound: true, task_answer_bounds: { min: 0, max: 0, singleton_answer: 0 }
    });
    const conflict = reduceTaskEvidence({
      contract: baseContract(), observations: [], guard_constraints: [priorGuard({ op: "const", value: false })]
    });
    expect(conflict).toMatchObject({ semantic_status: "model_conflict", has_informative_bound: false });
  });

  it("marks uncertified Boolean bounds informative when they exclude a truth value", () => {
    const exp = makeExposure({ root_id: "r-count-only", text: "pet A" });
    const cat = catalogWithSubs(exp, ["pet A"]);
    const definite = mustAdmit(cat, "a", "pet A");
    for (const objective of [{ kind: "at_least_k", threshold_k: 3 }, { kind: "latest" }, { kind: "open_qa" }] as const) {
      const reduction = reduceTaskEvidence({ contract: baseContract({ objective }), observations: [definite] });
      expect(reduction).toMatchObject({
        semantic_status: "partial_with_bounds", has_informative_bound: false, task_answer_bounds: { min: 1, max: "unbounded" }
      });
    }
    const unresolvedPrior = priorGuard({
      op: "or", args: Array.from({ length: 7 }, (_, i): PremiseGuardExpr => ({ op: "var", var_id: `premise-${i}` }))
    });
    const conservative = reduceTaskEvidence({
      contract: baseContract({ objective: { kind: "at_least_k", threshold_k: 1 } }),
      observations: [definite], guard_constraints: [unresolvedPrior]
    });
    expect(conservative).toMatchObject({
      guard_evaluation_mode: "sound_interval_only", semantic_status: "partial_with_bounds",
      has_informative_bound: true, task_answer_bounds: { min: 1, max: "unbounded" }
    });
    const unknown = { ...definite, subject_match: "unknown" as const };
    const scope_certificate = makeClosedCert("dom-1", "rev-1", [exp], [unknown]);
    const bool = (threshold_k: number, guard_constraints: readonly GuardConstraint[] = []) =>
      reduceTaskEvidence({
        contract: baseContract({ objective: { kind: "at_least_k", threshold_k } }),
        observations: [unknown], scope_certificate, guard_constraints
      });
    expect(bool(1)).toMatchObject({
      semantic_status: "partial_with_bounds", has_informative_bound: false, task_answer_bounds: { min: 0, max: 1 }
    });
    expect(bool(3)).toMatchObject({
      semantic_status: "certified_complete", has_informative_bound: true, task_answer_bounds: { min: 0, max: 1, singleton_answer: "false" }
    });
    expect(bool(3, [unresolvedPrior])).toMatchObject({
      semantic_status: "partial_with_bounds", has_informative_bound: true, task_answer_bounds: { min: 0, max: 1 }
    });
  });

  it("enforces UTF-8 byte spans, exposure metadata binding, task_revision mismatch degradation, and count_summary rules", () => {
    const text = "User: 2 dogs, café alpha, and 足球赛.";
    const exp = makeExposure({
      root_id: "r-utf8", text, recorded_at: "2024-01-01T00:00:00Z",
      turn_attribution: { speaker: "Alice", host_role: "user" },
      delivery_slot: { delivery_id: "del-1", label: "R01" }
    });
    const cat = catalogWithSubs(exp, ["2", "2 dogs", "café alpha", "足球赛"]);
    expect(admitGroundedObservation(cat, {
      observation_id: "o-bare", task_revision: "rev-1", root_id: exp.root_id, source_version: exp.source_version,
      content_digest: exp.content_digest, mention_span_id: requireHostSpan(cat, "2").span_id,
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    })).toMatchObject({ status: "rejected", reason: "count_numeral_without_referent" });

    expect(admitGroundedObservation(cat, {
      observation_id: "o-meta", task_revision: "rev-1", root_id: exp.root_id, source_version: exp.source_version,
      content_digest: exp.content_digest, mention_span_id: requireHostSpan(cat, "café alpha").span_id,
      recorded_at: "2024-02-02T00:00:00Z",
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    })).toMatchObject({ status: "rejected", reason: "exposure_metadata_mismatch" });

    const countSpan = requireHostSpan(cat, "2 dogs");
    expect(admitGroundedObservation(cat, {
      observation_id: "o-sum-rej", task_revision: "rev-1", root_id: exp.root_id, source_version: exp.source_version,
      content_digest: exp.content_digest, mention_span_id: countSpan.span_id, observation_kind: "count_summary",
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    }, { reject_bare_count_summary: true })).toMatchObject({ status: "rejected", reason: "count_summary_rejected" });

    const countAdmitted = mustAdmit(cat, "o-sum-ok", "2 dogs");
    const countAsEntity = { ...countAdmitted, observation_kind: "count_summary" as const };
    const staleRevObs = mustAdmit(cat, "o-stale-rev", "café alpha", { task_revision: "rev-0" });

    const reduced = reduceTaskEvidence({
      contract: baseContract(),
      observations: [countAsEntity, staleRevObs],
      scope_certificate: makeClosedCert("dom-1", "rev-1", [exp], [countAsEntity, staleRevObs])
    });
    expect(reduced.qualification_residual.unknown_subject_ids).toEqual(["o-stale-rev"]);
    expect(reduced.qualification_residual.unknown_category_ids).toEqual(["o-stale-rev"]);
    expect(reduced.semantic_status).toBe("partial_with_bounds");
    expect(reduced.certificate_assumptions).toContain("conditional_on_extraction:true");
  });

  it("matches 64-world oracle, filters source_witness guards & dangling edges, and checks structural conflicts first", () => {
    const exp = makeExposure({ root_id: "r-ce9", text: "item P item R item S" });
    const cat = catalogWithSubs(exp, ["item P", "item R", "item S"]);
    const varA: PremiseGuardExpr = { op: "var", var_id: "alpha" };
    const notA: PremiseGuardExpr = { op: "not", arg: varA };
    const varB: PremiseGuardExpr = { op: "var", var_id: "beta" };

    const obsP = mustAdmit(cat, "P", "item P", { subject_match: { kind: "guarded", guard: varA } });
    const obsR = mustAdmit(cat, "R", "item R", { subject_match: { kind: "guarded", guard: notA } });
    const diffPR = admitGroundedDifferenceEdge({ edge_id: "d-pr", left_observation_id: "P", right_observation_id: "R", epistemic_status: "structural_exact" }, [obsP, obsR], [cat]);
    const certPR = makeClosedCert("dom-1", "rev-1", [exp], [obsP, obsR]);
    const ce9 = reduceTaskEvidence({ contract: baseContract(), observations: [obsP, obsR], difference_edges: [diffPR], scope_certificate: certPR });
    const oracleCe9 = bruteForceCountOracle(["alpha"], [], [obsP, obsR], [], [diffPR]);
    expect(ce9.guard_evaluation_mode).toBe("exact_under_guard_model");
    expect(ce9.observed_count_bounds.feasible_counts).toEqual([...oracleCe9].sort((a, b) => a - b));
    expect(ce9.semantic_status).toBe("certified_complete");
    expect(ce9.task_answer_bounds.singleton_answer).toBe(1);

    const obsS = mustAdmit(cat, "S", "item S", {
      subject_match: { kind: "guarded", guard: { op: "and", args: [varA, varB] } },
      realization_guard: { op: "or", args: [varB, { op: "var", var_id: "gamma" }] }
    });
    const eqPS = admitGroundedEqualityEdge({ edge_id: "eq-ps", left_observation_id: "P", right_observation_id: "S", guard: { op: "var", var_id: "delta" }, epistemic_status: "structural_exact" }, [obsP, obsS], [cat]);
    const diffPS = admitGroundedDifferenceEdge({ edge_id: "d-ps", left_observation_id: "P", right_observation_id: "S", guard: { op: "var", var_id: "eps" }, epistemic_status: "structural_exact" }, [obsP, obsS], [cat]);
    const prior = [priorGuard({ op: "or", args: [varA, { op: "var", var_id: "zeta" }] })];
    const certAll = makeClosedCert("dom-1", "rev-1", [exp], [obsP, obsR, obsS]);
    const parity = reduceTaskEvidence({
      contract: baseContract(), observations: [obsP, obsR, obsS],
      equality_edges: [eqPS], difference_edges: [diffPR, diffPS], guard_constraints: prior, scope_certificate: certAll
    });
    const oracle6 = bruteForceCountOracle(["alpha", "beta", "gamma", "delta", "eps", "zeta"], prior, [obsP, obsR, obsS], [eqPS], [diffPR, diffPS]);
    expect(parity.observed_count_bounds.feasible_counts).toEqual([...oracle6].sort((a, b) => a - b));

    // source_witness constraint is active only when its supporting span is physically delivered
    const swConstraint: GuardConstraint = { expr: varA, provenance: { kind: "source_witness", supporting_spans: [requireHostSpan(cat, "item S")] } };
    const withoutSDelivered = reduceTaskEvidence({
      contract: baseContract(), observations: [obsP, obsR], difference_edges: [diffPR], guard_constraints: [swConstraint],
      delivered_intervals: [{ root_id: "r-ce9", source_version: "v1", content_digest: "dig-r-ce9-v1", start_byte: 0, end_byte: Buffer.byteLength("item P item R", "utf8") }]
    });
    expect(withoutSDelivered.observed_count_bounds.feasible_counts).toEqual([1]);

    // Structural exact conflict detected even alongside tentative edges
    const eqConflict = admitGroundedEqualityEdge({ edge_id: "eq-pr-conflict", left_observation_id: "P", right_observation_id: "R", epistemic_status: "structural_exact" }, [obsP, obsR], [cat]);
    const pSure = mustAdmit(cat, "Psure", "item P");
    const rSure = mustAdmit(cat, "Rsure", "item R");
    const sEq = admitGroundedEqualityEdge({ edge_id: "se-pr", left_observation_id: "Psure", right_observation_id: "Rsure", epistemic_status: "structural_exact" }, [pSure, rSure], [cat]);
    const sDiff = admitGroundedDifferenceEdge({ edge_id: "sd-pr", left_observation_id: "Psure", right_observation_id: "Rsure", epistemic_status: "structural_exact" }, [pSure, rSure], [cat]);
    const tentExtra = admitGroundedEqualityEdge({ edge_id: "te-ps", left_observation_id: "Psure", right_observation_id: "S", epistemic_status: "conditional_hypothesis" }, [pSure, obsS], [cat]);
    const structuralWin = reduceTaskEvidence({
      contract: baseContract(), observations: [pSure, rSure, obsS],
      equality_edges: [sEq, tentExtra], difference_edges: [sDiff]
    });
    expect(structuralWin.semantic_status).toBe("model_conflict");
    expect(structuralWin.conflicts[0]?.kind).toBe("internal_equality_difference_conflict");
    void eqConflict;
  });

  it("sound_interval_only (>6 vars): encloses brute-force oracle with mayEq/mayDiff, never over-certifies, and detects unsatisfiable priors", () => {
    const exp = makeExposure({ root_id: "r-8v", text: "A B C D E F G H" });
    const cat = catalogWithSubs(exp, ["A", "B", "C", "D", "E", "F", "G", "H"]);
    const vars = ["v1", "v2", "v3", "v4", "v5", "v6", "v7", "v8"];
    const obs = vars.map((v, idx) =>
      mustAdmit(cat, `o${idx}`, ["A", "B", "C", "D", "E", "F", "G", "H"][idx]!, {
        subject_match: { kind: "guarded", guard: { op: "var", var_id: v } }
      })
    );
    const diff01 = admitGroundedDifferenceEdge({ edge_id: "d01", left_observation_id: "o0", right_observation_id: "o1", epistemic_status: "structural_exact" }, obs, [cat]);
    const mayDiff12 = admitGroundedDifferenceEdge({ edge_id: "md12", left_observation_id: "o1", right_observation_id: "o2", guard: { op: "var", var_id: "v3" }, epistemic_status: "structural_exact" }, obs, [cat]);
    const mayEq45 = admitGroundedEqualityEdge({ edge_id: "me45", left_observation_id: "o4", right_observation_id: "o5", guard: { op: "var", var_id: "v6" }, epistemic_status: "structural_exact" }, obs, [cat]);
    const priors = [priorGuard({ op: "var", var_id: "v1" }), priorGuard({ op: "var", var_id: "v2" })];
    const reduced = reduceTaskEvidence({
      contract: baseContract(), observations: obs, equality_edges: [mayEq45], difference_edges: [diff01, mayDiff12],
      guard_constraints: priors, scope_certificate: makeClosedCert("dom-1", "rev-1", [exp], obs)
    });
    const oracle = bruteForceCountOracle(vars, priors, obs, [mayEq45], [diff01, mayDiff12]);
    expect(reduced.guard_evaluation_mode).toBe("sound_interval_only");
    expect(reduced.semantic_status).toBe("partial_with_bounds");
    expect(reduced.observed_count_bounds.min).toBeLessThanOrEqual(Math.min(...oracle));
    expect(reduced.observed_count_bounds.max).toBeGreaterThanOrEqual(Math.max(...oracle));

    // Unsatisfiable 7-var prior ({v1, !v1}) -> proven_unsatisfiable -> model_conflict!
    const unsat = reduceTaskEvidence({
      contract: baseContract(), observations: obs,
      guard_constraints: [...priors, priorGuard({ op: "not", arg: { op: "var", var_id: "v1" } })]
    });
    expect(unsat.semantic_status).toBe("model_conflict");
    expect(unsat.conflicts[0]?.kind).toBe("incompatible_guard_constraints");
  });

  it("CE10, enumerate safety, closed-false at_least_k, subject_requirement='any', and ScopeCertificate tampering checks", () => {
    const exp = makeExposure({ root_id: "r-ce10", text: "p1, p2, p3, oscar" });
    const cat = catalogWithSubs(exp, ["p1", "p2", "p3", "oscar"]);
    const p1 = mustAdmit(cat, "p1", "p1");
    const p2 = mustAdmit(cat, "p2", "p2");
    const p3 = mustAdmit(cat, "p3", "p3");
    const oscar = mustAdmit(cat, "p4", "oscar", { subject_match: "false" });
    const diffs = [
      admitGroundedDifferenceEdge({ edge_id: "d12", left_observation_id: "p1", right_observation_id: "p2", epistemic_status: "structural_exact" }, [p1, p2], [cat]),
      admitGroundedDifferenceEdge({ edge_id: "d13", left_observation_id: "p1", right_observation_id: "p3", epistemic_status: "structural_exact" }, [p1, p3], [cat]),
      admitGroundedDifferenceEdge({ edge_id: "d23", left_observation_id: "p2", right_observation_id: "p3", epistemic_status: "structural_exact" }, [p2, p3], [cat])
    ];
    const cert = makeClosedCert("dom-1", "rev-1", [exp], [p1, p2, p3]);

    // Closed at_least_k(5) when max=3 certifies "false"
    const closedFalse = reduceTaskEvidence({
      contract: baseContract({ objective: { kind: "at_least_k", threshold_k: 5 } }),
      observations: [p1, p2, p3], difference_edges: diffs, scope_certificate: cert
    });
    expect(closedFalse.semantic_status).toBe("certified_complete");
    expect(closedFalse.task_answer_bounds.singleton_answer).toBe("false");

    // Enumerate rejects unseparated pair [1, 2] even under closed ScopeCertificate (no silent collapse!)
    const unsep = reduceTaskEvidence({
      contract: baseContract({ objective: { kind: "enumerate" } }),
      observations: [p1, p2], scope_certificate: makeClosedCert("dom-1", "rev-1", [exp], [p1, p2])
    });
    expect(unsep.semantic_status).toBe("partial_with_bounds");
    expect(unsep.task_answer_bounds.singleton_answer).toBeUndefined();

    // subject_requirement: "any" includes obs with subject_match === "false"
    const anySubj = reduceTaskEvidence({
      contract: baseContract({ subject_requirement: "any" }),
      observations: [p1, oscar]
    });
    expect(anySubj.observed_count_bounds.max).toBe(2);

    // Tampered manifest_digest or incomplete byte coverage invalidates ScopeCertificate
    const badManifest: ScopeCertificate = { ...cert, manifest_digest: "tampered" };
    const invManifest = reduceTaskEvidence({ contract: baseContract(), observations: [p1, p2, p3], difference_edges: diffs, scope_certificate: badManifest });
    expect(invManifest.scope_status).toBe("open");
    expect(invManifest.certificate_assumptions).toContain("scope_invalidated:manifest_digest_mismatch");

    const holeReceipt: ScopeExtractionReceipt = { workspace_id: "ws-wp2", root_id: "r-ce10", source_version: "v1", content_digest: "dig-r-ce10-v1", covered_intervals: [[0, 4]], observation_ids: ["p1", "p2", "p3"] };
    const badCov: ScopeCertificate = { ...(cert as Extract<ScopeCertificate, { status: "exhausted_under_contract" }>), extraction_receipts: [holeReceipt], observed_coverage_digest: computeExtractionCoverageDigest([holeReceipt]) };
    const invCov = reduceTaskEvidence({ contract: baseContract(), observations: [p1, p2, p3], difference_edges: diffs, scope_certificate: badCov });
    expect(invCov.scope_status).toBe("open");
    expect(invCov.certificate_assumptions).toContain("scope_invalidated:incomplete_coverage_intervals");
  });

  it("handles latest as_of_iso, irrelevant earlier unknown, ties, same-entity state evolution without suppressing Delta, and no cross-obs realization transfer", () => {
    const exp1 = makeExposure({ root_id: "r-s1", text: "status is open" });
    const exp2 = makeExposure({ root_id: "r-s2", text: "status is closed" });
    const exp3 = makeExposure({ root_id: "r-s3", text: "status is archived" });
    const cat1 = catalogWithSubs(exp1, ["status is open"]);
    const cat2 = catalogWithSubs(exp2, ["status is closed"]);
    const cat3 = catalogWithSubs(exp3, ["status is archived"]);

    const o1 = mustAdmit(cat1, "s1", "status is open", { state_value: "open", effective_at_iso: "2024-01-01T10:00:00Z" });
    const o2 = mustAdmit(cat2, "s2", "status is closed", { state_value: "closed", effective_at_iso: "2024-01-02T10:00:00Z" });
    const o3Future = mustAdmit(cat3, "s3", "status is archived", { state_value: "archived", effective_at_iso: "2024-02-01T10:00:00Z" });
    const oEarlyUnknown = mustAdmit(cat1, "s0", "status is open", { subject_match: "unknown", state_value: "legacy", effective_at_iso: "2023-12-01T00:00:00Z" });
    const eq12 = admitGroundedEqualityEdge({ edge_id: "eq-12", left_observation_id: "s1", right_observation_id: "s2", epistemic_status: "structural_exact" }, [o1, o2], [cat1, cat2]);
    const eq13 = admitGroundedEqualityEdge({ edge_id: "eq-13", left_observation_id: "s1", right_observation_id: "s3", epistemic_status: "structural_exact" }, [o1, o3Future], [cat1, cat3]);
    const diff12 = admitGroundedDifferenceEdge({ edge_id: "diff-12", left_observation_id: "s1", right_observation_id: "s2", epistemic_status: "structural_exact" }, [o1, o2], [cat1, cat2]);

    // Same-entity evolution emits state_evolution_candidate, while adding structural diff triggers internal_equality_difference_conflict (never suppressing Delta)
    const evCandidate = reduceTaskEvidence({
      contract: baseContract({ objective: { kind: "latest" } }),
      observations: [o1, o2], equality_edges: [eq12]
    });
    expect(evCandidate.conflicts.some((c) => c.kind === "state_evolution_candidate")).toBe(true);
    const evWithDiff = reduceTaskEvidence({
      contract: baseContract({ objective: { kind: "latest" } }),
      observations: [o1, o2], equality_edges: [eq12], difference_edges: [diff12]
    });
    expect(evWithDiff.semantic_status).toBe("model_conflict");
    expect(evWithDiff.conflicts.some((c) => c.kind === "internal_equality_difference_conflict")).toBe(true);

    // Same-entity evolution (no spurious diff edge) + earlier unknown + as_of_iso cutoff certifies "closed" under OverwriteWindowClosedProof
    const certLatest = makeClosedCert("dom-1", "rev-1", [exp1, exp2, exp3], [o1, o2, o3Future, oEarlyUnknown], { checked_through_iso: "2024-01-15T00:00:00Z", task_revision: "rev-1" });
    const certifiedAsOf = reduceTaskEvidence({
      contract: baseContract({ objective: { kind: "latest", as_of_iso: "2024-01-10T00:00:00Z" } }),
      observations: [o1, o2, o3Future, oEarlyUnknown], equality_edges: [eq12, eq13], scope_certificate: certLatest
    });
    expect(certifiedAsOf.semantic_status).toBe("certified_complete");
    expect(certifiedAsOf.task_answer_bounds.singleton_answer).toBe("closed");

    // Equal max timestamp tie records latest_tie_observation_ids
    const o2Tie = mustAdmit(cat3, "s2b", "status is archived", { state_value: "pending", effective_at_iso: "2024-01-02T10:00:00Z" });
    const tied = reduceTaskEvidence({ contract: baseContract({ objective: { kind: "latest" } }), observations: [o2, o2Tie] });
    expect(tied.qualification_residual.latest_tie_observation_ids).toEqual(["s2", "s2b"]);
    expect(tied.semantic_status).toBe("partial_with_bounds");

    // Planned observation merged by eq (tentative or exact) on distinct spans/timestamps must NOT inherit current realization or fail with conflict
    const oPlanned = mustAdmit(cat3, "s-plan", "status is archived", { state_value: "archived", effective_at_iso: "2024-03-01T00:00:00Z", realization_state: "planned_or_hypothetical" });
    const eqPlanStruct = admitGroundedEqualityEdge({ edge_id: "eq-plan-struct", left_observation_id: "s2", right_observation_id: "s-plan", epistemic_status: "structural_exact" }, [o2, oPlanned], [cat2, cat3]);
    const eqPlanTent = admitGroundedEqualityEdge({ edge_id: "eq-plan", left_observation_id: "s2", right_observation_id: "s-plan", epistemic_status: "conditional_hypothesis" }, [o2, oPlanned], [cat2, cat3]);
    const tentNoTransfer = reduceTaskEvidence({
      contract: baseContract({ objective: { kind: "latest" }, allowed_realization_states: ["realized_current"] }),
      observations: [o2, oPlanned], equality_edges: [eqPlanTent],
      scope_certificate: makeClosedCert("dom-1", "rev-1", [exp2, exp3], [o2, oPlanned], { checked_through_iso: "2024-04-01T00:00:00Z", task_revision: "rev-1" })
    });
    expect(tentNoTransfer.semantic_status).toBe("certified_complete");
    expect(tentNoTransfer.task_answer_bounds.singleton_answer).toBe("closed");

    const noTransfer = reduceTaskEvidence({
      contract: baseContract({ objective: { kind: "latest" }, allowed_realization_states: ["realized_current"] }),
      observations: [o2, oPlanned], equality_edges: [eqPlanStruct],
      scope_certificate: makeClosedCert("dom-1", "rev-1", [exp2, exp3], [o2, oPlanned], { checked_through_iso: "2024-04-01T00:00:00Z", task_revision: "rev-1" })
    });
    expect(noTransfer.semantic_status).toBe("certified_complete");
    expect(noTransfer.task_answer_bounds.singleton_answer).toBe("closed");

    const countNoConflict = reduceTaskEvidence({
      contract: baseContract({ objective: { kind: "exact_count" }, allowed_realization_states: ["realized_current"] }),
      observations: [o2, oPlanned], equality_edges: [eqPlanStruct],
      scope_certificate: makeClosedCert("dom-1", "rev-1", [exp2, exp3], [o2, oPlanned])
    });
    expect(countNoConflict.semantic_status).toBe("certified_complete");
    expect(countNoConflict.task_answer_bounds.singleton_answer).toBe(1);
  });

  it("replaces exhausted scope_status assumptions when prior uniqueness opens the scope", () => {
    const exp = makeExposure({ root_id: "r-pu", text: "cat UniqueA cat UniqueB" });
    const cat = catalogWithSubs(exp, ["cat UniqueA", "cat UniqueB"]);
    const oA = mustAdmit(cat, "ou1", "cat UniqueA"), oB = mustAdmit(cat, "ou2", "cat UniqueB");
    const pin = { workspace_id: "ws-wp2", root_id: "r-pu", source_version: "v1", content_digest: "dig-r-pu-v1", byte_length: exp.end_byte };
    const recTwo: ScopeExtractionReceipt = {
      workspace_id: "ws-wp2", root_id: "r-pu", source_version: "v1", content_digest: "dig-r-pu-v1",
      covered_intervals: [[0, exp.end_byte]], observation_ids: ["ou1", "ou2"]
    };
    const cert: ScopeCertificate = {
      status: "exhausted_under_contract", domain_id: "dom-1", task_revision: "rev-1",
      manifest_digest: computeInventoryManifestDigest([pin]), inventory_pins: [pin],
      observed_coverage_digest: computeExtractionCoverageDigest([recTwo]), extraction_receipts: [recTwo],
      closure_basis: "prior_uniqueness_invariant", prior_uniqueness_invariant: { basis_ref: "pu-1", task_revision: "rev-1" },
      conditional_on_extraction: true
    };
    const diffAB = admitGroundedDifferenceEdge({
      edge_id: "d-ab", left_observation_id: "ou1", right_observation_id: "ou2", epistemic_status: "structural_exact"
    }, [oA, oB], [cat]);
    const puExceeded = reduceTaskEvidence({ contract: baseContract(), observations: [oA, oB], difference_edges: [diffAB], scope_certificate: cert });
    expect(puExceeded.scope_status).toBe("open");
    expect(puExceeded.certificate_assumptions).toContain("scope_status:open");
    expect(puExceeded.certificate_assumptions).toContain("scope_invalidated:prior_uniqueness_exceeded");
    expect(puExceeded.certificate_assumptions).not.toContain("scope_status:exhausted_under_contract");
  });

  it("evaluates multi-interval within_window.intervals, disqualifies gaps between intervals, and sums surviving measures", () => {
    const exp = makeExposure({
      root_id: "r-multi-win",
      text: "Jan novel 416 pages. Feb novel 300 pages. Mar novel 440 pages."
    });
    const cat = catalogWithSubs(exp, ["Jan novel 416 pages", "Feb novel 300 pages", "Mar novel 440 pages"]);
    const admitNovel = (id: string, sub: string, pages: number, dayIso: string) => {
      const spanId = requireHostSpan(cat, sub).span_id;
      const res = admitGroundedObservation(cat, {
        observation_id: id, task_revision: "rev-1", root_id: exp.root_id, source_version: exp.source_version,
        content_digest: exp.content_digest, mention_span_id: spanId, canonical_key: `${id}-novel`,
        subject_match: "true", category_match: "true", realization_state: "realized_current",
        measure: { value: pages, unit: "pages", kind: "extensive" },
        temporal_reading: { kind: "interval", start_iso: `${dayIso}T00:00:00Z`, end_iso: `${dayIso}T23:59:59Z`, time_span_id: spanId }
      });
      if (res.status !== "admitted") throw new Error(res.reason);
      return res.observation;
    };
    const janObs = admitNovel("jan-1", "Jan novel 416 pages", 416, "2023-01-10");
    const febObs = admitNovel("feb-1", "Feb novel 300 pages", 300, "2023-02-14");
    const marObs = admitNovel("mar-1", "Mar novel 440 pages", 440, "2023-03-20");
    const multiReq = TaskTemporalRequirementSchema.parse({
      kind: "within_window",
      start_iso: "2023-01-01T00:00:00Z",
      end_iso: "2023-03-31T23:59:59Z",
      intervals: [
        { start_iso: "2023-01-01T00:00:00Z", end_iso: "2023-01-31T23:59:59Z" },
        { start_iso: "2023-03-01T00:00:00Z", end_iso: "2023-03-31T23:59:59Z" }
      ],
      interpretation_clock: "2023-04-01T00:00:00Z"
    });
    expect(evaluateTemporalReading(janObs.temporal_reading, multiReq)).toBe("within_window");
    expect(evaluateTemporalReading(febObs.temporal_reading, multiReq)).toBe("outside_window");
    expect(evaluateTemporalReading(marObs.temporal_reading, multiReq)).toBe("within_window");
    expect(TaskTemporalRequirementSchema.safeParse({
      kind: "within_window",
      start_iso: "2023-01-01T00:00:00Z",
      end_iso: "2023-03-31T23:59:59Z",
      intervals: [{ start_iso: "2023-04-01T00:00:00Z", end_iso: "2023-04-10T00:00:00Z" }],
      interpretation_clock: "2023-04-01T00:00:00Z"
    }).success).toBe(false);

    const diffJM = admitGroundedDifferenceEdge({
      edge_id: "d-jm", left_observation_id: "jan-1", right_observation_id: "mar-1", epistemic_status: "structural_exact"
    }, [janObs, marObs], [cat]);
    const contract = baseContract({ objective: { kind: "exact_count" }, temporal_requirement: multiReq });
    const reduction = reduceTaskEvidence({
      contract,
      observations: [janObs, febObs, marObs],
      difference_edges: [diffJM],
      scope_certificate: makeClosedCert("dom-1", "rev-1", [exp], [janObs, febObs, marObs])
    });
    expect(reduction.observed_count_bounds).toMatchObject({ min: 2, max: 2 });
    expect(reduction.evidence_synthesis.numeric_component_sum).toBe(856);
    expect(reduction.evidence_synthesis.disqualified_mentions.map((d) => d.observation_id)).toEqual(["feb-1"]);

    // Coalesces overlapping/touching intervals while preserving true gaps
    const overlappingReq = TaskTemporalRequirementSchema.parse({
      kind: "within_window",
      start_iso: "2023-01-01T00:00:00Z",
      end_iso: "2023-01-20T23:59:59Z",
      intervals: [
        { start_iso: "2023-01-01T00:00:00Z", end_iso: "2023-01-10T23:59:59Z" },
        { start_iso: "2023-01-05T00:00:00Z", end_iso: "2023-01-20T23:59:59Z" }
      ],
      interpretation_clock: "2023-01-25T00:00:00Z"
    });
    expect(evaluateTemporalReading({
      kind: "interval", start_iso: "2023-01-03T00:00:00Z", end_iso: "2023-01-12T23:59:59Z", time_span: janObs.mention_span
    }, overlappingReq)).toBe("within_window");
  });
});
