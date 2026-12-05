import {
  SourceSemanticResourceLedger,
  type GroundedObservation, type PackCandidatePassage, type PhysicalByteInterval,
  type SourceExposureDescriptor, type TaskContract
} from "@do-soul/alaya-protocol";
import { expect, it } from "vitest";
import {
  admitGroundedDifferenceEdge, admitGroundedEqualityEdge, requireHostSpan, selectJointIntervalUnionPack, type PackTaskContext
} from "../../../index.js";
import { createPackReductionSession, sliceExposuresToDeliveredIntervals } from "../../../recall/observation/pack-reduction-memo.js";
import { defaultWorkspaceForContext } from "../../../recall/observation/pack-score-evaluation.js";
import { reduceTaskEvidenceWithGrounding } from "../../../recall/observation/task-evidence-reducer.js";
import type { TaskEvidenceWorkCounters } from "../../../recall/observation/task-evidence-work-counters.js";
import { exhaustivePackScoreOracle } from "./pack-selection-oracle.js";
import { baseContract, catalogWithSubs, makeClosedCert, makeExposure, mustAdmit, priorGuard } from "./task-evidence-fixtures.js";

function meter(work_units = 100_000) {
  return new SourceSemanticResourceLedger({ work_units, memory_bytes: 16_000_000 });
}

function counters(): TaskEvidenceWorkCounters {
  return {
    reduce_calls: 0, reduce_cache_hits: 0, guard_world_evaluations: 0, identity_partition_calls: 0,
    pack_fit_calls: 0, pack_fit_cache_hits: 0, reduce_work_units: 0, pack_work_units: 0
  };
}

function interval({ workspace_id, root_id, source_version, content_digest, start_byte, end_byte }: SourceExposureDescriptor): PhysicalByteInterval {
  return { workspace_id, root_id, source_version, content_digest, start_byte, end_byte };
}

function passage(exposure: SourceExposureDescriptor, access_position: number, obligation_ids: readonly string[] = []): PackCandidatePassage {
  return {
    candidate_id: exposure.root_id, root_id: exposure.root_id, source_version: exposure.source_version,
    content_digest: exposure.content_digest, intervals: [interval(exposure)], framing_bytes: 16,
    unlocked_component_ids: [], obligation_ids, access_position
  };
}

function openContract(overrides: Partial<TaskContract> = {}): TaskContract {
  return baseContract({ declared_scope: { domain_id: "dom-1", scope_kind: "open_corpus" }, ...overrides });
}

function exactReduction(ctx: PackTaskContext, observations: readonly GroundedObservation[], intervals: readonly PhysicalByteInterval[]) {
  return reduceTaskEvidenceWithGrounding({
    ...ctx, observations, delivered_intervals: intervals,
    exposures: sliceExposuresToDeliveredIntervals(ctx.attribution_exposures, intervals, defaultWorkspaceForContext(ctx))
  });
}

function expectOptimal(
  candidates: readonly PackCandidatePassage[], ctx: PackTaskContext, max_slots: number,
  fit: (pack: readonly PackCandidatePassage[]) => boolean, max_source_bytes = 500
) {
  const reference = exhaustivePackScoreOracle(candidates, max_slots, max_source_bytes, ctx, fit);
  const input = {
    candidates, task_context: ctx, max_slots, max_source_bytes,
    fit_pack: (pack: readonly PackCandidatePassage[], ledger: SourceSemanticResourceLedger) => {
      ledger.charge(2, 0, "fixture packet encoding");
      return fit(pack);
    }
  };
  const workCounters = counters();
  const got = selectJointIntervalUnionPack({ ...input, meter: meter(), workCounters });
  expect(got).toMatchObject({
    status: "optimal", score_verified: true, used_incumbent_fallback: false,
    certified_min_distinct: reference.bestScore?.min_distinct, certified_max_distinct: reference.bestScore?.max_distinct,
    total_interval_union_bytes: reference.bestScore?.interval_union_bytes, covered_obligations: reference.bestScore?.covered_obligations,
    anytime_bounds: {
      lower_bound_L: reference.optScalar, upper_bound_U: reference.optScalar,
      stop_reason: "optimal_exhausted", encoder_fit_verified: true
    }
  });
  expect([...got.selected_candidate_ids].sort()).toEqual([...reference.bestIds].sort());
  return { input, reference, workCounters, got };
}

const day = "2025-06-01T00:00:00Z";
const later = "2025-06-03T00:00:00Z";
const future = "2025-06-07T00:00:00Z";
const gate = { op: "var", var_id: "reported" } as const;

function relationalFixture() {
  const exposures = [
    makeExposure({ root_id: "start", text: "Start: Alpha opened the studio." }),
    makeExposure({ root_id: "end", text: "End: Alpha closed the studio." }),
    makeExposure({ root_id: "duplicate", text: "Alpha shut the studio." }),
    makeExposure({ root_id: "future", text: "Alpha reopened the studio." }),
    makeExposure({ root_id: "relation", text: "Confirmed the closing and opening reports." }),
    makeExposure({ root_id: "context", text: "Studio visitor schedule and directions." }),
    makeExposure({ root_id: "fallback", text: "Studio overview." })
  ];
  const catalogs = exposures.map((exp) => catalogWithSubs(exp, [exp.text]));
  const observations = catalogs.slice(0, 4).map((cat, index) => {
    const o = mustAdmit(cat, cat.exposure.root_id, cat.exposure.text, {
      effective_at_iso: [day, later, later, future][index], state_value: ["open", "closed", "shutdown", "reopened"][index]
    });
    return {
      ...o, bindings: { actor: "alpha" },
      goal_ids: index < 2 ? [cat.exposure.root_id] : [],
      ...(index === 1 ? { category_match: { kind: "guarded" as const, guard: gate } } : {})
    };
  });
  const witness = requireHostSpan(catalogs[4]!, exposures[4]!.text);
  const edges = {
    equality_edges: [admitGroundedEqualityEdge({
      edge_id: "same-closing", left_observation_id: "end", right_observation_id: "duplicate",
      supporting_spans: [witness], epistemic_status: "structural_exact"
    }, observations, catalogs)],
    difference_edges: [admitGroundedDifferenceEdge({
      edge_id: "different-event", left_observation_id: "start", right_observation_id: "end",
      supporting_spans: [witness], epistemic_status: "structural_exact"
    }, observations, catalogs)],
    guard_constraints: [
      priorGuard({ op: "const", value: true }),
      { expr: gate, provenance: { kind: "source_witness" as const, supporting_spans: [witness] } }
    ]
  };
  const candidates = exposures.map((exp, i) => passage(exp, i + 1, i >= 5 ? ["background"] : []));
  const retention = new Map([["context", 2], ["fallback", 3]]);
  const fit = (pack: readonly PackCandidatePassage[]) =>
    pack.reduce((sum, c) => sum + c.intervals[0]!.end_byte + 22, 0) <= 241;
  return { exposures, observations, edges, candidates, retention, fit };
}

const objectives: readonly TaskContract["objective"][] = [
  { kind: "exact_count" }, { kind: "at_least_k", threshold_k: 2 }, { kind: "latest", as_of_iso: later },
  { kind: "enumerate" }, { kind: "open_qa" }
];

it.each(objectives)("matches exhaustive reduction and bounds for $kind with equality, difference and guards", (objective) => {
  const { exposures, observations, edges, candidates, retention, fit } = relationalFixture();
  const ctx: PackTaskContext = {
    contract: openContract({ objective }), observations, ...edges, attribution_exposures: exposures,
    root_retention_priority: retention
  };
  const { input, reference } = expectOptimal(candidates, ctx, 5, fit);
  for (const units of [7, 52, 125]) {
    const partial = selectJointIntervalUnionPack({ ...input, meter: meter(units) });
    expect(partial.anytime_bounds).toBeDefined();
    expect(partial.anytime_bounds!.lower_bound_L).toBeLessThanOrEqual(reference.optScalar);
    expect(partial.anytime_bounds!.upper_bound_U).toBeGreaterThanOrEqual(reference.optScalar);
  }
});

it.each([false, true])("matches exhaustive search with premise goals (explicit endpoint order: %s)", (explicit) => {
  const { exposures, observations, edges, candidates, retention, fit } = relationalFixture();
  const ctx: PackTaskContext = {
    contract: openContract({
      objective: { kind: "open_qa" },
      premise_goals: [
        { goal_id: "start", predicate: "opened", join_vars: ["actor"], ...(explicit ? { endpoint_order: 0 } : {}) },
        { goal_id: "end", predicate: "closed", join_vars: ["actor"], ...(explicit ? { endpoint_order: 1 } : {}) }
      ]
    }), observations, ...edges, attribution_exposures: exposures, root_retention_priority: retention
  };
  const { input, reference } = expectOptimal(candidates, ctx, 5, fit);
  expect(reference.bestScore?.witnessed_goal_count).toBe(2);
  if (explicit) expect(reference.bestScore?.endpoint_temporal_witness_count).toBe(2);
  const interrupted = selectJointIntervalUnionPack({ ...input, meter: meter(85) });
  expect(interrupted.anytime_bounds).toBeDefined();
  expect(interrupted.anytime_bounds!.lower_bound_L).toBeLessThanOrEqual(reference.optScalar);
  expect(interrupted.anytime_bounds!.upper_bound_U).toBeGreaterThanOrEqual(reference.optScalar);
});

it("balances the latest as-of horizon and same-instant ties before selecting context", () => {
  const exposures = ["open", "closed", "reopened", "schedule"].map((root_id) => makeExposure({ root_id, text: root_id }));
  const observations = exposures.slice(0, 3).map((exp, i) => mustAdmit(catalogWithSubs(exp, [exp.text]), exp.root_id, exp.text, {
    effective_at_iso: i === 2 ? future : later, state_value: exp.text
  }));
  const ctx = {
    contract: openContract({ objective: { kind: "latest", as_of_iso: later } }),
    observations, attribution_exposures: exposures, root_retention_priority: new Map([["schedule", 1]])
  };
  const candidates = exposures.map((exp, i) => passage(exp, i + 1));
  const tied = exactReduction(ctx, observations.slice(0, 2), exposures.slice(0, 2).map(interval));
  expect(tied.reduction.qualification_residual.latest_tie_observation_ids).toHaveLength(2);
  const { got } = expectOptimal(candidates, ctx, 3, () => true);
  expect(got.selected_candidate_ids).toEqual(["open", "schedule"]);
});

it.each(["missing", "changed"] as const)("keeps closed scope only under the exact inventory (%s exposure pin)", (kind) => {
  const exp = makeExposure({ root_id: "registered", text: "Observed an alpha." });
  const observations = [mustAdmit(catalogWithSubs(exp, ["alpha"]), "obs", "alpha")];
  const certificate = makeClosedCert("dom-1", "rev-1", [exp], observations);
  const bad = kind === "changed" ? { ...exp, source_version: "v2" } : makeExposure({ root_id: "extra", text: "Extra evidence." });
  const badCandidate = { ...passage(bad, 1), candidate_id: "other", root_id: "other" };
  const candidates = [passage(exp, 0), badCandidate];
  const ctx: PackTaskContext = {
    contract: baseContract(), observations, scope_certificate: certificate, attribution_exposures: [exp, bad],
    root_retention_priority: new Map([["other", 9]])
  };
  const { reference } = expectOptimal(candidates, ctx, 2, () => true);
  expect(reference.bestIds).toEqual(["registered"]);
  expect(reference.bestScore?.scope_closed).toBe(true);
  const outside = { ...badCandidate, intervals: [{ ...interval(bad), start_byte: bad.end_byte, end_byte: bad.end_byte + 10 }] };
  const session = createPackReductionSession(ctx, [badCandidate, outside]);
  expect(session.suffixHasRelevantEvidence).toEqual([true, false, false]);
  const work = counters();
  for (const intervals of [[interval(exp)], [interval(exp), interval(bad)], [interval(exp)]]) {
    expect(session.reduce(observations, intervals, undefined, work)).toEqual(exactReduction(ctx, observations, intervals));
  }
  expect(work).toMatchObject({ reduce_calls: 2, reduce_cache_hits: 1 });
});

it("distinguishes workspace wildcard coverage at a certificate pin", () => {
  const exp = makeExposure({ root_id: "observed", text: "cat" });
  const second = { ...makeExposure({ root_id: "inventory", text: "empty" }), workspace_id: "other-workspace" };
  const observations = [mustAdmit(catalogWithSubs(exp, ["cat"]), "obs", "cat")];
  const ctx = {
    contract: baseContract(), observations, scope_certificate: makeClosedCert("dom-1", "rev-1", [exp, second], observations)
  };
  const explicit = { ...interval(second), workspace_id: exp.workspace_id };
  const wildcard = { ...explicit, workspace_id: undefined };
  const session = createPackReductionSession(ctx, [{ ...passage(second, 1), intervals: [wildcard] }]);
  const work = counters();
  expect(session.suffixHasRelevantEvidence).toEqual([true, false]);
  expect(session.reduce(observations, [interval(exp), explicit], undefined, work).reduction.scope_status).toBe("open");
  expect(session.reduce(observations, [interval(exp), wildcard], undefined, work).reduction.scope_status).toBe("exhausted_under_contract");
  expect(work).toMatchObject({ reduce_calls: 2, reduce_cache_hits: 0 });
});

it("keys scoped nominations, interval unions and attribution slice order independently", () => {
  const whole = makeExposure({ root_id: "split", text: "xxcatxxxxx" });
  const a = { ...whole, end_byte: 8, text: "xxcatxxx", recorded_at: day, turn_attribution: { speaker: "Riley" } };
  const b = { ...whole, start_byte: 2, text: "catxxxxx", recorded_at: later, turn_attribution: { speaker: "Pat" } };
  const observations = [mustAdmit(catalogWithSubs(whole, ["cat"]), "cat", "cat")];
  const ctx = { contract: openContract({ target_subject: "Riley" }), observations, attribution_exposures: [a, b] };
  const session = createPackReductionSession(ctx, []);
  const work = counters(), charged = meter();
  for (const [scoped, intervals] of [
    [observations, [interval(a), interval(b)]],
    [observations, [interval(b), interval(a)]],
    [observations, [interval(whole)]],
    [observations, [{ ...interval(a), start_byte: 3 }]],
    [[], [interval(a), interval(b)]]
  ] as const) {
    expect(session.reduce(scoped, intervals, charged, work)).toEqual(exactReduction(ctx, scoped, intervals));
  }
  expect(exactReduction(ctx, observations, [interval(a), interval(b)]))
    .not.toEqual(exactReduction(ctx, observations, [interval(b), interval(a)]));
  const before = charged.spentWork;
  session.reduce(observations, [interval(a), interval(b), interval(a)], charged, work);
  expect(charged.spentWork - before).toBe(1);
  expect(work).toMatchObject({ reduce_calls: 5, reduce_cache_hits: 1 });
});

it("isolates edited observations, equality, difference, guards and timestamps across requests", () => {
  const { observations, edges, exposures } = relationalFixture();
  const ctx = { contract: openContract({ objective: { kind: "latest" } }), observations, ...edges, attribution_exposures: exposures };
  const intervals = exposures.map(interval);
  const work = counters();
  const requestVariants = [
    ctx,
    { ...ctx, observations: [{ ...observations[0]!, effective_at_iso: future }, ...observations.slice(1)] },
    { ...ctx, equality_edges: [] },
    { ...ctx, difference_edges: [] },
    { ...ctx, guard_constraints: [] },
    { ...ctx, attribution_exposures: [{ ...exposures[0]!, recorded_at: future }, ...exposures.slice(1)] }
  ];
  const original = createPackReductionSession(ctx, []);
  for (const variant of requestVariants) {
    const fresh = createPackReductionSession(variant, []);
    expect(fresh.reduce(variant.observations, intervals, undefined, work)).toEqual(exactReduction(variant, variant.observations, intervals));
  }
  expect(work).toMatchObject({ reduce_calls: requestVariants.length, reduce_cache_hits: 0 });
  expect(original.reduce(observations, intervals, undefined, work)).toEqual(exactReduction(ctx, observations, intervals));
  expect(work).toMatchObject({ reduce_calls: requestVariants.length + 1, reduce_cache_hits: 0 });
});

it("evicts the oldest semantic reduction at capacity even if it was just hit", () => {
  const exp = makeExposure({ root_id: "observed", text: "cat" });
  const observations = [mustAdmit(catalogWithSubs(exp, ["cat"]), "cat", "cat")];
  const session = createPackReductionSession({ contract: openContract(), observations }, []);
  const work = counters();
  const reduceAt = (end_byte: number) => session.reduce(observations, [{ ...interval(exp), end_byte }], undefined, work);
  for (let end = 3; end < 515; end += 1) reduceAt(end);
  reduceAt(3);
  reduceAt(515);
  reduceAt(3);
  expect(work).toMatchObject({ reduce_calls: 514, reduce_cache_hits: 1 });
});

it.each(objectives)("matches the $kind slot tiebreak when the reduction has no evidence", (objective) => {
  const exp = makeExposure({ root_id: "undelivered", text: "cat" });
  const obs = mustAdmit(catalogWithSubs(exp, ["cat"]), "cat", "cat");
  const ctx = { contract: openContract({ objective }), observations: [obs] };
  const exposures = ["notes", "summary", "appendix"].map((root_id) => makeExposure({ root_id, text: root_id }));
  const candidates = exposures.map((source, i) => passage(source, i + 1));
  const { got } = expectOptimal(candidates, ctx, 2, () => true);
  expect(got.selected_candidate_ids).toEqual(["notes", "summary"]);
});

it("packs sixteen passages with bounded reduction work and the exhaustive optimum", () => {
  const evidence = ["Aster", "Willow", "Birch"].map((name) =>
    makeExposure({ root_id: name, text: `We counted ${name} in the north garden bed this weekend.` }));
  const context = Array.from({ length: 13 }, (_, i) => makeExposure({
    root_id: `context-${i}`, text: `Garden note ${i}. The date, event and location are available in the field journal.`
  }));
  const exposures = [...evidence, ...context];
  const observations = evidence.map((exp) => mustAdmit(catalogWithSubs(exp, [exp.root_id]), exp.root_id, exp.root_id));
  const candidates = exposures.map((exp, i) => passage(exp, i + 1));
  const ctx: PackTaskContext = {
    contract: openContract(), observations, attribution_exposures: exposures,
    candidate_observation_ids: new Map(observations.map((o) => [o.root_id, [o.observation_id]])),
    root_retention_priority: new Map(context.slice(0, 5).map((exp, i) => [exp.root_id, i === 0 ? 2 : 1]))
  };
  const fit = (pack: readonly PackCandidatePassage[]) =>
    Buffer.byteLength(pack.map((c) => `[${c.candidate_id}]\n${exposures.find((e) => e.root_id === c.root_id)!.text}`).join("\n\n")) <= 520;
  const { got, workCounters } = expectOptimal(candidates, ctx, 7, fit, 800);
  expect(got.selected_candidate_ids).toEqual(["Aster", "Willow", "Birch", "context-0", "context-1", "context-2"]);
  expect(workCounters.reduce_calls).toBeLessThanOrEqual(32);
  expect(workCounters.reduce_cache_hits).toBeGreaterThan(0);
  expect(workCounters.pack_work_units).toBeLessThan(2_000);
}, 60_000);
