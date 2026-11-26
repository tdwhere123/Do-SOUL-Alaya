import {
  type GroundedDifferenceEdge,
  type GroundedEqualityEdge,
  type GroundedObservation,
  type HostSpanCatalog,
  type PremiseGuardExpr,
  type QualificationTruth,
  type ScopeCertificate,
  type SourceExposureDescriptor,
  type TaskContract
} from "@do-soul/alaya-protocol";
import { describe, expect, it } from "vitest";
import {
  admitGroundedDifferenceEdge,
  admitGroundedEqualityEdge,
  admitGroundedObservation,
  issueHostSpanCatalog,
  reduceTaskEvidence,
  replaceRootObservations,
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

function spanRangeFor(text: string, sub: string): { rel_start: number; rel_end: number } {
  const idx = text.indexOf(sub);
  if (idx < 0) throw new Error(`missing substring ${sub}`);
  const rel_start = Buffer.byteLength(text.slice(0, idx), "utf8");
  const rel_end = rel_start + Buffer.byteLength(sub, "utf8");
  return { rel_start, rel_end };
}

function catalogWithSubs(exp: SourceExposureDescriptor, subs: readonly string[]): HostSpanCatalog {
  return issueHostSpanCatalog(exp, { requested_subspans: subs.map((s) => spanRangeFor(exp.text, s)) });
}

function mustAdmit(
  catalog: HostSpanCatalog,
  id: string,
  sub: string,
  opts: Partial<{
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
  const span = requireHostSpan(catalog, sub);
  const tr = opts.temporal_reading;
  const res = admitGroundedObservation(catalog, {
    observation_id: id,
    root_id: catalog.exposure.root_id,
    source_version: catalog.exposure.source_version,
    content_digest: catalog.exposure.content_digest,
    mention_span_id: span.span_id,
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
  constraints: readonly PremiseGuardExpr[],
  observations: readonly GroundedObservation[],
  eqEdges: readonly GroundedEqualityEdge[],
  diffEdges: readonly GroundedDifferenceEdge[]
): Set<number> {
  const counts = new Set<number>();
  const total = 1 << vars.length;
  for (let mask = 0; mask < total; mask += 1) {
    const env: Record<string, boolean> = {};
    vars.forEach((v, idx) => { env[v] = ((mask >> idx) & 1) === 1; });
    if (!constraints.every((c) => evalBruteExpr(c, env))) continue;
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
    const conflict = activeDiff.some((d) => parent.has(d.left_observation_id) && parent.has(d.right_observation_id) && find(d.left_observation_id) === find(d.right_observation_id));
    if (conflict) continue;
    const compIds = [...new Set(qual.map((o) => find(o.observation_id)))];
    // Enumerate partitions of compIds consistent with activeDiff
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
  it("enforces UTF-8 byte spans, quote verification, and count_summary / bare numeral rules", () => {
    const text = "User: 2 dogs, café alpha, and 足球赛.";
    const exp = makeExposure({
      root_id: "r-utf8",
      text,
      turn_attribution: { speaker: "Alice", host_role: "user" },
      delivery_slot: { delivery_id: "del-1", label: "R01" }
    });
    const cat = catalogWithSubs(exp, ["2", "2 dogs", "café alpha", "足球赛"]);
    const bareSpan = requireHostSpan(cat, "2");
    const bareRejected = admitGroundedObservation(cat, {
      observation_id: "o-bare",
      root_id: exp.root_id,
      source_version: exp.source_version,
      content_digest: exp.content_digest,
      mention_span_id: bareSpan.span_id,
      subject_match: "true",
      category_match: "true",
      realization_state: "realized_current",
      temporal_reading: { kind: "undated" }
    });
    expect(bareRejected).toMatchObject({ status: "rejected", reason: "count_numeral_without_referent" });

    const countSpan = requireHostSpan(cat, "2 dogs");
    const countRejected = admitGroundedObservation(
      cat,
      {
        observation_id: "o-sum-rej",
        root_id: exp.root_id,
        source_version: exp.source_version,
        content_digest: exp.content_digest,
        mention_span_id: countSpan.span_id,
        observation_kind: "count_summary",
        subject_match: "true",
        category_match: "true",
        realization_state: "realized_current",
        temporal_reading: { kind: "undated" }
      },
      { reject_bare_count_summary: true }
    );
    expect(countRejected).toMatchObject({ status: "rejected", reason: "count_summary_rejected" });

    const countAdmitted = admitGroundedObservation(cat, {
      observation_id: "o-sum-ok",
      root_id: exp.root_id,
      source_version: exp.source_version,
      content_digest: exp.content_digest,
      mention_span_id: countSpan.span_id,
      observation_kind: "count_summary",
      subject_match: "true",
      category_match: "true",
      realization_state: "realized_current",
      temporal_reading: { kind: "undated" }
    });
    expect(countAdmitted.status).toBe("admitted");
    if (countAdmitted.status !== "admitted") return;

    const mismatch = admitGroundedObservation(cat, {
      observation_id: "o-quote",
      root_id: exp.root_id,
      source_version: exp.source_version,
      content_digest: exp.content_digest,
      mention_span_id: requireHostSpan(cat, "café alpha").span_id,
      caller_quote: "cafe alpha",
      subject_match: "true",
      category_match: "true",
      realization_state: "realized_current",
      temporal_reading: { kind: "undated" }
    });
    expect(mismatch).toMatchObject({ status: "rejected", reason: "quote_mismatch" });

    const reduced = reduceTaskEvidence({
      contract: baseContract(),
      observations: [countAdmitted.observation],
      scope_certificate: {
        status: "exhausted_under_contract",
        domain_id: "dom-1",
        manifest_digest: "man-1",
        snapshot_pins: [{ root_id: "r-utf8", source_version: "v1", content_digest: "dig-r-utf8-v1" }],
        observed_coverage_digest: "cov-1",
        closure_basis: "complete_authorized_inventory",
        conditional_on_extraction: true
      }
    });
    expect(reduced.observed_count_bounds).toEqual({
      min: 0,
      max: 0,
      bound_status: "exact_chromatic",
      feasible_counts: [0]
    });
    expect(reduced.certificate_assumptions).toContain("conditional_on_extraction:true");
  });

  it("matches 64-world brute-force oracle across CE9 exclusive/covering guards, shared vars, contradictory priors & guard deletion", () => {
    const exp = makeExposure({ root_id: "r-ce9", text: "item P item R item S" });
    const cat = catalogWithSubs(exp, ["item P", "item R", "item S"]);
    const varA: PremiseGuardExpr = { op: "var", var_id: "alpha" };
    const notA: PremiseGuardExpr = { op: "not", arg: varA };
    const varB: PremiseGuardExpr = { op: "var", var_id: "beta" };

    // CE9: P = alpha, R = !alpha -> P & R impossible, P | R = true in every world => count is exactly {1}!
    const obsP = mustAdmit(cat, "P", "item P", { subject_match: { kind: "guarded", guard: varA } });
    const obsR = mustAdmit(cat, "R", "item R", { subject_match: { kind: "guarded", guard: notA } });
    const diffPR = admitGroundedDifferenceEdge({
      edge_id: "d-pr",
      left_observation_id: "P",
      right_observation_id: "R",
      epistemic_status: "structural_exact"
    }, [obsP, obsR], [cat]);
    const closedCert: ScopeCertificate = {
      status: "exhausted_under_contract",
      domain_id: "dom-1",
      manifest_digest: "man-ce9",
      snapshot_pins: [{ root_id: "r-ce9", source_version: "v1", content_digest: "dig-r-ce9-v1" }],
      observed_coverage_digest: "cov-ce9",
      closure_basis: "complete_authorized_inventory",
      conditional_on_extraction: true
    };
    const ce9 = reduceTaskEvidence({
      contract: baseContract(),
      observations: [obsP, obsR],
      difference_edges: [diffPR],
      scope_certificate: closedCert
    });
    const oracleCe9 = bruteForceCountOracle(["alpha"], [], [obsP, obsR], [], [diffPR]);
    expect(ce9.guard_evaluation_mode).toBe("exact_under_guard_model");
    expect(ce9.observed_count_bounds.feasible_counts).toEqual([...oracleCe9].sort((a, b) => a - b));
    expect(ce9.semantic_status).toBe("certified_complete");
    expect(ce9.task_answer_bounds.singleton_answer).toBe(1);

    // Guard deletion revokes certificate: if R drops its correlated guard (!alpha -> unknown), [1, 2] partial!
    const obsRUnbound = mustAdmit(cat, "R", "item R", { subject_match: "unknown" });
    const revoked = reduceTaskEvidence({
      contract: baseContract(),
      observations: [obsP, obsRUnbound],
      difference_edges: [diffPR],
      scope_certificate: closedCert
    });
    expect(revoked.semantic_status).toBe("partial_with_bounds");
    expect(revoked.observed_count_bounds.feasible_counts).toEqual([0, 1, 2]);

    // Shared variable across paths + 6-var parity with realization_guard & edge guard
    const obsS = mustAdmit(cat, "S", "item S", {
      subject_match: { kind: "guarded", guard: { op: "and", args: [varA, varB] } },
      realization_guard: { op: "or", args: [varB, { op: "var", var_id: "gamma" }] }
    });
    const eqPS = admitGroundedEqualityEdge({
      edge_id: "eq-ps",
      left_observation_id: "P",
      right_observation_id: "S",
      guard: { op: "var", var_id: "delta" },
      epistemic_status: "structural_exact"
    }, [obsP, obsS], [cat]);
    const diffPS = admitGroundedDifferenceEdge({
      edge_id: "d-ps",
      left_observation_id: "P",
      right_observation_id: "S",
      guard: { op: "var", var_id: "eps" },
      epistemic_status: "structural_exact"
    }, [obsP, obsS], [cat]);
    const prior: PremiseGuardExpr[] = [{ op: "or", args: [varA, { op: "var", var_id: "zeta" }] }];
    const parity = reduceTaskEvidence({
      contract: baseContract(),
      observations: [obsP, obsR, obsS],
      equality_edges: [eqPS],
      difference_edges: [diffPR, diffPS],
      guard_constraints: prior,
      scope_certificate: closedCert
    });
    const oracle6 = bruteForceCountOracle(
      ["alpha", "beta", "gamma", "delta", "eps", "zeta"],
      prior,
      [obsP, obsR, obsS],
      [eqPS],
      [diffPR, diffPS]
    );
    expect(parity.guard_evaluation_mode).toBe("exact_under_guard_model");
    expect(parity.observed_count_bounds.feasible_counts).toEqual([...oracle6].sort((a, b) => a - b));

    // Contradictory prior K(alpha) => model_conflict (never vacuous truth!)
    const conflict = reduceTaskEvidence({
      contract: baseContract(),
      observations: [obsP, obsR],
      guard_constraints: [varA, notA],
      scope_certificate: closedCert
    });
    expect(conflict.semantic_status).toBe("model_conflict");
    expect(conflict.conflicts[0]?.kind).toBe("incompatible_guard_constraints");
  });

  it("switches to sound_interval_only above 6 variables and soundly encloses brute-force oracle", () => {
    const exp = makeExposure({ root_id: "r-7v", text: "A B C D E F G" });
    const cat = catalogWithSubs(exp, ["A", "B", "C", "D", "E", "F", "G"]);
    const vars = ["v1", "v2", "v3", "v4", "v5", "v6", "v7"];
    const obs = vars.map((v, idx) =>
      mustAdmit(cat, `o${idx}`, ["A", "B", "C", "D", "E", "F", "G"][idx]!, {
        subject_match: { kind: "guarded", guard: { op: "var", var_id: v } }
      })
    );
    const diff01 = admitGroundedDifferenceEdge({
      edge_id: "d01",
      left_observation_id: "o0",
      right_observation_id: "o1",
      epistemic_status: "structural_exact"
    }, obs, [cat]);
    const reduced = reduceTaskEvidence({
      contract: baseContract(),
      observations: obs,
      difference_edges: [diff01],
      guard_constraints: [{ op: "var", var_id: "v1" }, { op: "var", var_id: "v2" }],
      scope_certificate: {
        status: "exhausted_under_contract",
        domain_id: "dom-1",
        manifest_digest: "man-7",
        snapshot_pins: [{ root_id: "r-7v", source_version: "v1", content_digest: "dig-r-7v-v1" }],
        observed_coverage_digest: "cov-7",
        closure_basis: "complete_authorized_inventory",
        conditional_on_extraction: true
      }
    });
    const oracle = bruteForceCountOracle(
      vars,
      [{ op: "var", var_id: "v1" }, { op: "var", var_id: "v2" }],
      obs,
      [],
      [diff01]
    );
    expect(reduced.guard_evaluation_mode).toBe("sound_interval_only");
    expect(reduced.semantic_status).toBe("partial_with_bounds");
    expect(reduced.observed_count_bounds.min).toBeLessThanOrEqual(Math.min(...oracle));
    expect(reduced.observed_count_bounds.max).toBeGreaterThanOrEqual(Math.max(...oracle));
  });

  it("CE15: emits non-contiguous feasible_counts [0, 2] for correlated guarded distinct pair", () => {
    const exp = makeExposure({ root_id: "r-ce15", text: "cat one and cat two" });
    const cat = catalogWithSubs(exp, ["cat one", "cat two"]);
    const g: PremiseGuardExpr = { op: "var", var_id: "a" };
    const m1 = mustAdmit(cat, "m1", "cat one", { subject_match: { kind: "guarded", guard: g } });
    const m2 = mustAdmit(cat, "m2", "cat two", { subject_match: { kind: "guarded", guard: g } });
    const diff = admitGroundedDifferenceEdge({
      edge_id: "d12",
      left_observation_id: "m1",
      right_observation_id: "m2",
      epistemic_status: "structural_exact"
    }, [m1, m2], [cat]);
    const res = reduceTaskEvidence({
      contract: baseContract(),
      observations: [m1, m2],
      difference_edges: [diff]
    });
    expect(res.observed_count_bounds.feasible_counts).toEqual([0, 2]);
    expect(res.semantic_status).toBe("partial_with_bounds");
  });

  it("CE10: keeps open_corpus exact_count unbounded (even for 0 or 3 observed), certifies at_least_k(3), and revokes on pin mismatch", () => {
    const openZero = reduceTaskEvidence({
      contract: baseContract({ declared_scope: { domain_id: "dom-open", scope_kind: "open_corpus" } }),
      observations: []
    });
    expect(openZero.semantic_status).toBe("partial_with_bounds");
    expect(openZero.task_answer_bounds).toEqual({ min: 0, max: "unbounded" });

    const exp = makeExposure({ root_id: "r-ce10", text: "p1, p2, p3" });
    const cat = catalogWithSubs(exp, ["p1", "p2", "p3"]);
    const p1 = mustAdmit(cat, "p1", "p1");
    const p2 = mustAdmit(cat, "p2", "p2");
    const p3 = mustAdmit(cat, "p3", "p3");
    const diffs = [
      admitGroundedDifferenceEdge({ edge_id: "d12", left_observation_id: "p1", right_observation_id: "p2", epistemic_status: "structural_exact" }, [p1, p2], [cat]),
      admitGroundedDifferenceEdge({ edge_id: "d13", left_observation_id: "p1", right_observation_id: "p3", epistemic_status: "structural_exact" }, [p1, p3], [cat]),
      admitGroundedDifferenceEdge({ edge_id: "d23", left_observation_id: "p2", right_observation_id: "p3", epistemic_status: "structural_exact" }, [p2, p3], [cat])
    ];

    const openExact = reduceTaskEvidence({
      contract: baseContract({ declared_scope: { domain_id: "dom-open", scope_kind: "open_corpus" } }),
      observations: [p1, p2, p3],
      difference_edges: diffs
    });
    expect(openExact.observed_count_bounds).toEqual({ min: 3, max: 3, bound_status: "exact_chromatic", feasible_counts: [3] });
    expect(openExact.semantic_status).toBe("partial_with_bounds");
    expect(openExact.task_answer_bounds).toEqual({ min: 3, max: "unbounded" });

    const openAtLeast3 = reduceTaskEvidence({
      contract: baseContract({
        objective: { kind: "at_least_k", threshold_k: 3 },
        declared_scope: { domain_id: "dom-open", scope_kind: "open_corpus" }
      }),
      observations: [p1, p2, p3],
      difference_edges: diffs
    });
    expect(openAtLeast3.semantic_status).toBe("certified_complete");
    expect(openAtLeast3.task_answer_bounds.singleton_answer).toBe("true");

    const validCert: ScopeCertificate = {
      status: "exhausted_under_contract",
      domain_id: "dom-1",
      manifest_digest: "man-1",
      snapshot_pins: [{ root_id: "r-ce10", source_version: "v1", content_digest: "dig-r-ce10-v1" }],
      observed_coverage_digest: "cov-1",
      closure_basis: "complete_authorized_inventory",
      conditional_on_extraction: true
    };
    const closedExact = reduceTaskEvidence({
      contract: baseContract(),
      observations: [p1, p2, p3],
      difference_edges: diffs,
      scope_certificate: validCert
    });
    expect(closedExact.semantic_status).toBe("certified_complete");
    expect(closedExact.task_answer_bounds).toEqual({ min: 3, max: 3, singleton_answer: 3 });

    const stalePinCert: ScopeCertificate = {
      ...validCert,
      snapshot_pins: [{ root_id: "r-ce10", source_version: "v0", content_digest: "dig-old" }]
    };
    const revoked = reduceTaskEvidence({
      contract: baseContract(),
      observations: [p1, p2, p3],
      difference_edges: diffs,
      scope_certificate: stalePinCert
    });
    expect(revoked.scope_status).toBe("open");
    expect(revoked.semantic_status).toBe("partial_with_bounds");
    expect(revoked.task_answer_bounds.max).toBe("unbounded");

    const unreadRevoked = reduceTaskEvidence({
      contract: baseContract(),
      observations: [p1, p2, p3],
      difference_edges: diffs,
      scope_certificate: validCert,
      unread_span_count: 1
    });
    expect(unreadRevoked.scope_status).toBe("open");
    expect(unreadRevoked.semantic_status).toBe("partial_with_bounds");
    expect(unreadRevoked.certificate_assumptions).toContain("scope_invalidated:unread_spans_present");
  });

  it("invalidates latest certificate on unread overwrite risk and certifies when overwrite_window_closed is true", () => {
    const exp1 = makeExposure({ root_id: "r-s1", text: "status is open" });
    const exp2 = makeExposure({ root_id: "r-s2", text: "status is closed" });
    const cat1 = catalogWithSubs(exp1, ["status is open"]);
    const cat2 = catalogWithSubs(exp2, ["status is closed"]);
    const o1 = mustAdmit(cat1, "s1", "status is open", {
      state_value: "open",
      effective_at_iso: "2024-01-01T10:00:00Z"
    });
    const o2 = mustAdmit(cat2, "s2", "status is closed", {
      state_value: "closed",
      effective_at_iso: "2024-01-02T10:00:00Z"
    });
    const eq = admitGroundedEqualityEdge({ edge_id: "eq-s", left_observation_id: "s1", right_observation_id: "s2", epistemic_status: "structural_exact" }, [o1, o2], [cat1, cat2]);
    const diff = admitGroundedDifferenceEdge({ edge_id: "diff-s", left_observation_id: "s1", right_observation_id: "s2", epistemic_status: "structural_exact" }, [o1, o2], [cat1, cat2]);
    const latestContract = baseContract({ objective: { kind: "latest" } });

    const openOverwrite = reduceTaskEvidence({
      contract: latestContract,
      observations: [o1, o2],
      equality_edges: [eq],
      difference_edges: [diff],
      scope_certificate: {
        status: "exhausted_under_contract",
        domain_id: "dom-1",
        manifest_digest: "m-lat",
        snapshot_pins: [
          { root_id: "r-s1", source_version: "v1", content_digest: "dig-r-s1-v1" },
          { root_id: "r-s2", source_version: "v1", content_digest: "dig-r-s2-v1" }
        ],
        observed_coverage_digest: "c-lat",
        closure_basis: "complete_authorized_inventory",
        conditional_on_extraction: true,
        overwrite_window_closed: false
      }
    });
    expect(openOverwrite.semantic_status).toBe("partial_with_bounds");
    expect(openOverwrite.qualification_residual.unread_overwrite_risk).toBe(true);
    expect(openOverwrite.conflicts.some((c) => c.kind === "state_evolution_candidate")).toBe(true);

    const closedOverwrite = reduceTaskEvidence({
      contract: latestContract,
      observations: [o1, o2],
      equality_edges: [eq],
      difference_edges: [diff],
      scope_certificate: {
        status: "exhausted_under_contract",
        domain_id: "dom-1",
        manifest_digest: "m-lat",
        snapshot_pins: [
          { root_id: "r-s1", source_version: "v1", content_digest: "dig-r-s1-v1" },
          { root_id: "r-s2", source_version: "v1", content_digest: "dig-r-s2-v1" }
        ],
        observed_coverage_digest: "c-lat",
        closure_basis: "complete_authorized_inventory",
        conditional_on_extraction: true,
        overwrite_window_closed: true
      }
    });
    expect(closedOverwrite.semantic_status).toBe("certified_complete");
    expect(closedOverwrite.task_answer_bounds.singleton_answer).toBe("closed");
    expect(closedOverwrite.qualification_residual.unread_overwrite_risk).toBe(false);
  });

  it("performs atomic DRed replace and root retraction without disturbing independent roots", () => {
    const exp1 = makeExposure({ root_id: "r1", text: "cat Alpha" });
    const exp2 = makeExposure({ root_id: "r2", text: "cat Beta" });
    const cat1 = catalogWithSubs(exp1, ["cat Alpha"]);
    const cat2 = catalogWithSubs(exp2, ["cat Beta"]);
    const o1 = mustAdmit(cat1, "o1", "cat Alpha");
    const o2 = mustAdmit(cat2, "o2", "cat Beta");
    const eq = admitGroundedEqualityEdge({ edge_id: "eq-12", left_observation_id: "o1", right_observation_id: "o2", epistemic_status: "structural_exact" }, [o1, o2], [cat1, cat2]);
    const state = { observations: [o1, o2], equality_edges: [eq], difference_edges: [] };

    const aborted = replaceRootObservations(state, cat2, [{
      observation_id: "o2-bad",
      root_id: "r2",
      source_version: "v1",
      content_digest: "dig-r2-v1",
      mention_span_id: requireHostSpan(cat2, "cat Beta").span_id,
      caller_quote: "WRONG QUOTE",
      subject_match: "true",
      category_match: "true",
      realization_state: "realized_current",
      temporal_reading: { kind: "undated" }
    }]);
    expect(aborted.committed).toBe(false);
    expect(aborted.observations.map((o) => o.observation_id)).toEqual(["o1", "o2"]);

    const retracted = retractRootObservations(state, "r2");
    expect(retracted.removed_observation_ids).toEqual(["o2"]);
    expect(retracted.removed_edge_ids).toEqual(["eq-12"]);
    expect(retracted.observations.map((o) => o.observation_id)).toEqual(["o1"]);
  });
});
