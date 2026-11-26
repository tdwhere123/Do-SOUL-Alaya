import {
  normalizeObservationInstantToUtc,
  observationInstantOrderKey,
  type GroundedDifferenceEdge,
  type GroundedEqualityEdge,
  type GroundedObservation,
  type GuardConstraint,
  type HostSpanCatalog,
  type PremiseGuardExpr,
  type QualificationTruth,
  type ScopeCertificate,
  type ScopeExtractionReceipt,
  type ScopeInventoryPin,
  type SourceExposureDescriptor,
  type TaskContract
} from "@do-soul/alaya-protocol";
import { describe, expect, it } from "vitest";
import {
  admitGroundedDifferenceEdge,
  admitGroundedEqualityEdge,
  admitGroundedObservation,
  admitSamePinSlice,
  computeExtractionCoverageDigest,
  computeInventoryManifestDigest,
  issueHostSpanCatalog,
  reduceTaskEvidence,
  replacePinSlice,
  replaceRootSnapshot,
  requireHostSpan,
  retractRootObservations
} from "../../../index.js";

function makeExposure(overrides: Partial<SourceExposureDescriptor> & { root_id: string; text: string }): SourceExposureDescriptor {
  return {
    workspace_id: "ws-wp2",
    source_version: "v1",
    content_digest: `dig-${overrides.root_id}-v1`,
    start_byte: 0,
    end_byte: Buffer.byteLength(overrides.text, "utf8"),
    ...overrides
  };
}

function catalogWithSubs(exp: SourceExposureDescriptor, subs: readonly string[]): HostSpanCatalog {
  return issueHostSpanCatalog(exp, {
    requested_subspans: subs.map((s) => {
      const idx = exp.text.indexOf(s);
      if (idx < 0) throw new Error(`missing substring ${s}`);
      const rel_start = Buffer.byteLength(exp.text.slice(0, idx), "utf8");
      return { rel_start, rel_end: rel_start + Buffer.byteLength(s, "utf8") };
    })
  });
}

function mustAdmit(
  catalog: HostSpanCatalog,
  id: string,
  sub: string,
  opts: Partial<{
    task_revision: string;
    subject_match: QualificationTruth;
    category_match: QualificationTruth;
    realization_state: GroundedObservation["realization_state"];
    realization_guard: PremiseGuardExpr;
    canonical_key: string;
    temporal_reading: { kind: "undated" } | { kind: "interval"; start_iso: string; end_iso: string; time_sub: string };
    state_value: string;
    effective_at_iso: string;
  }> = {}
): GroundedObservation {
  const tr = opts.temporal_reading;
  const res = admitGroundedObservation(catalog, {
    observation_id: id,
    task_revision: opts.task_revision ?? "rev-1",
    root_id: catalog.exposure.root_id,
    source_version: catalog.exposure.source_version,
    content_digest: catalog.exposure.content_digest,
    mention_span_id: requireHostSpan(catalog, sub).span_id,
    caller_quote: sub,
    canonical_key: opts.canonical_key ?? sub,
    subject_match: opts.subject_match ?? "true",
    category_match: opts.category_match ?? "true",
    realization_state: opts.realization_state ?? "realized_current",
    ...(opts.realization_guard === undefined ? {} : { realization_guard: opts.realization_guard }),
    temporal_reading: tr === undefined || tr.kind === "undated"
      ? { kind: "undated" }
      : { kind: "interval", start_iso: tr.start_iso, end_iso: tr.end_iso, time_span_id: requireHostSpan(catalog, tr.time_sub).span_id },
    ...(opts.state_value === undefined ? {} : { state_value: opts.state_value }),
    ...(opts.effective_at_iso === undefined ? {} : { effective_at_iso: opts.effective_at_iso })
  });
  if (res.status !== "admitted") throw new Error(`unexpected rejection: ${res.reason}`);
  return res.observation;
}

function makeClosedCert(
  domain_id: string,
  task_revision: string,
  exposures: readonly SourceExposureDescriptor[],
  observations: readonly GroundedObservation[],
  overwrite_window_closed?: { checked_through_iso: string; task_revision: string }
): Extract<ScopeCertificate, { status: "exhausted_under_contract" }> {
  const pins: ScopeInventoryPin[] = exposures.map((e) => ({
    workspace_id: e.workspace_id, root_id: e.root_id, source_version: e.source_version, content_digest: e.content_digest, byte_length: e.end_byte
  }));
  const receipts: ScopeExtractionReceipt[] = exposures.map((e) => ({
    workspace_id: e.workspace_id, root_id: e.root_id, source_version: e.source_version, content_digest: e.content_digest,
    covered_intervals: [[e.start_byte, e.end_byte]],
    observation_ids: observations.filter((o) => o.workspace_id === e.workspace_id && o.root_id === e.root_id).map((o) => o.observation_id)
  }));
  return {
    status: "exhausted_under_contract",
    domain_id,
    task_revision,
    manifest_digest: computeInventoryManifestDigest(pins),
    inventory_pins: pins,
    observed_coverage_digest: computeExtractionCoverageDigest(receipts),
    extraction_receipts: receipts,
    closure_basis: "complete_authorized_inventory",
    conditional_on_extraction: true,
    ...(overwrite_window_closed === undefined ? {} : { overwrite_window_closed })
  };
}

function baseContract(overrides: Partial<TaskContract> = {}): TaskContract {
  return {
    contract_version: 1,
    task_revision: "rev-1",
    query_digest: "q-digest",
    objective: { kind: "exact_count" },
    subject_requirement: "attributed_match",
    temporal_requirement: { kind: "any" },
    allowed_realization_states: ["realized_current", "realized_historical"],
    declared_scope: { domain_id: "dom-1", scope_kind: "frozen_authorized_subset" },
    ...overrides
  };
}

function priorGuard(expr: PremiseGuardExpr, ref = "prior-1"): GuardConstraint {
  return { expr, provenance: { kind: "contract_prior", basis_ref: ref } };
}

function evalBruteExpr(expr: PremiseGuardExpr, env: Record<string, boolean>): boolean {
  switch (expr.op) {
    case "const": return expr.value;
    case "var": return env[expr.var_id] ?? false;
    case "not": return !evalBruteExpr(expr.arg, env);
    case "and": return expr.args.every((a) => evalBruteExpr(a, env));
    case "or": return expr.args.some((a) => evalBruteExpr(a, env));
  }
}

function bruteForceCountOracle(
  vars: readonly string[],
  constraints: readonly GuardConstraint[],
  observations: readonly GroundedObservation[],
  eqEdges: readonly GroundedEqualityEdge[],
  diffEdges: readonly GroundedDifferenceEdge[]
): Set<number> {
  const counts = new Set<number>();
  const total = 1 << vars.length;
  for (let mask = 0; mask < total; mask += 1) {
    const env: Record<string, boolean> = {};
    vars.forEach((v, idx) => { env[v] = ((mask >> idx) & 1) === 1; });
    if (!constraints.every((c) => evalBruteExpr(c.expr, env))) continue;
    const activeEq = eqEdges.filter((e) => e.guard === undefined || evalBruteExpr(e.guard, env));
    const activeDiff = diffEdges.filter((d) => d.guard === undefined || evalBruteExpr(d.guard, env));
    const qual = observations.filter((o) => {
      const s = typeof o.subject_match === "string" ? o.subject_match === "true" : evalBruteExpr(o.subject_match.guard, env);
      const c = typeof o.category_match === "string" ? o.category_match === "true" : evalBruteExpr(o.category_match.guard, env);
      const r = o.realization_guard ? evalBruteExpr(o.realization_guard, env) : o.realization_state === "realized_current";
      return s && c && r;
    });
    const parent = new Map(qual.map((o) => [o.observation_id, o.observation_id]));
    const find = (x: string): string => (parent.get(x) === x ? x : find(parent.get(x)!));
    for (const e of activeEq) {
      if (parent.has(e.left_observation_id) && parent.has(e.right_observation_id)) {
        const a = find(e.left_observation_id);
        const b = find(e.right_observation_id);
        if (a !== b) parent.set(b, a);
      }
    }
    if (activeDiff.some((d) => parent.has(d.left_observation_id) && parent.has(d.right_observation_id) && find(d.left_observation_id) === find(d.right_observation_id))) {
      continue;
    }
    const compIds = [...new Set(qual.map((o) => find(o.observation_id)))];
    const diffPairs = new Set(activeDiff.filter((d) => parent.has(d.left_observation_id) && parent.has(d.right_observation_id)).map((d) => {
      const a = find(d.left_observation_id);
      const b = find(d.right_observation_id);
      return a < b ? `${a}:${b}` : `${b}:${a}`;
    }));
    const assignPart = (idx: number, blocks: string[][]): void => {
      if (idx === compIds.length) {
        counts.add(blocks.length);
        return;
      }
      const id = compIds[idx]!;
      for (const blk of blocks) {
        if (blk.every((m) => !diffPairs.has(m < id ? `${m}:${id}` : `${id}:${m}`))) {
          blk.push(id);
          assignPart(idx + 1, blocks);
          blk.pop();
        }
      }
      blocks.push([id]);
      assignPart(idx + 1, blocks);
      blocks.pop();
    };
    assignPart(0, []);
  }
  return counts;
}

describe("TaskEvidenceReducer, correlated guard worlds & ScopeCertificate", () => {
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
});
