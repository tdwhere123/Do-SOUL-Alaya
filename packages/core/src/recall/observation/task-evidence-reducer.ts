import {
  ScopeCertificateSchema, TaskContractSchema, canonicalJson, compareUtcInstants,
  type EvidenceConflictRecord, type GroundedDifferenceEdge, type GroundedEqualityEdge,
  type GroundedObservation, type PhysicalByteInterval, type PremiseGuardExpr,
  type QualificationResidual, type ScopeCertificate, type SourceSemanticResourceLedger,
  type TaskAnswerBounds, type TaskContract, type TaskEvidenceReduction
} from "@do-soul/alaya-protocol";
import { buildReducedAdjacency, computeChromaticLowerBound } from "./chromatic-bound.js";
import { evalGuard, evalGuard3, prepareGuardWorldModel, type GuardWorldModel } from "./guard-model.js";
import {
  evaluateComponentQualifications, observationTimestamp, partitionObservationsByEquality, type ComponentEvaluation
} from "./mention-component-contraction.js";
import {
  isEdgePhysicallyCovered, isObservationPhysicallyCovered, mergeVersionedPhysicalIntervals
} from "./physical-interval-coverage.js";

export type ReduceTaskEvidenceInput = Readonly<{
  contract: TaskContract;
  observations: readonly GroundedObservation[];
  equality_edges?: readonly GroundedEqualityEdge[];
  difference_edges?: readonly GroundedDifferenceEdge[];
  guard_constraints?: readonly PremiseGuardExpr[];
  scope_certificate?: ScopeCertificate;
  delivered_intervals?: readonly PhysicalByteInterval[];
  unread_span_count?: number;
  unopened_clue_count?: number;
  meter?: SourceSemanticResourceLedger;
}>;

type ScopeValidation = Readonly<{
  scope_status: "open" | "exhausted_under_contract";
  assumptions: readonly string[];
  is_prior_uniqueness: boolean;
  overwrite_window_closed: boolean;
}>;

type WorldOutcome = Readonly<{
  min: number;
  max: number;
  bound_status: "exact_chromatic" | "clique_lower_bound";
  has_tentative_conflict: boolean;
  canonical_set: readonly string[] | null;
  latest_state: string | null;
  has_undated_for_latest: boolean;
  residual: QualificationResidual;
}>;

/** Single semantic authority reducing TaskContract, grounded observations, E/Delta edges, guards, and ScopeCertificate. */
export function reduceTaskEvidence(input: ReduceTaskEvidenceInput): TaskEvidenceReduction {
  const contract = TaskContractSchema.parse(input.contract);
  const scopeCert = ScopeCertificateSchema.parse(input.scope_certificate ?? { status: "open" });
  const eqEdges = input.equality_edges ?? [];
  const diffEdges = input.difference_edges ?? [];
  const constraints = input.guard_constraints ?? [];
  input.meter?.charge(input.observations.length + eqEdges.length + diffEdges.length + 1, 256, "task evidence reduction");

  const instanceObs = input.observations.filter((o) => o.observation_kind === "instance_mention");
  const visible = filterByDeliveredIntervals(instanceObs, eqEdges, diffEdges, input.delivered_intervals);
  const scope = validateScopeCertificate(contract, scopeCert, input, visible.hasUncovered);
  const guardExprs = collectAllEdgeAndObsGuards(constraints, visible.observations, visible.eqEdges, visible.diffEdges);
  const guardModel = prepareGuardWorldModel(constraints, guardExprs);
  const assumptions = [`guard_mode:${guardModel.mode}`, `scope_status:${scope.scope_status}`, ...scope.assumptions];
  if (input.delivered_intervals !== undefined) assumptions.push("evaluated_on_delivered_intervals");

  if (guardModel.mode === "exact_under_guard_model") {
    return reduceExactGuardModel(contract, visible, guardModel, scope, assumptions, input);
  }
  return reduceConservativeGuardModel(contract, visible, guardModel, scope, assumptions, input);
}

type VisibleSubset = Readonly<{
  observations: readonly GroundedObservation[];
  eqEdges: readonly GroundedEqualityEdge[];
  diffEdges: readonly GroundedDifferenceEdge[];
  hasUncovered: boolean;
}>;

function reduceExactGuardModel(
  contract: TaskContract,
  visible: VisibleSubset,
  guardModel: Extract<GuardWorldModel, { mode: "exact_under_guard_model" }>,
  scope: ScopeValidation,
  assumptions: readonly string[],
  input: ReduceTaskEvidenceInput
): TaskEvidenceReduction {
  if (guardModel.worlds.length === 0) {
    return incompatibleConstraintsReduction(guardModel.mode, scope.scope_status, assumptions);
  }
  const allConflicts: EvidenceConflictRecord[] = [];
  const outcomes: WorldOutcome[] = [];
  for (const assignment of guardModel.worlds) {
    const worldConflicts: EvidenceConflictRecord[] = [];
    const activeEq = visible.eqEdges.filter((e) => e.guard === undefined || evalGuard(e.guard, assignment));
    const activeDiff = visible.diffEdges.filter((d) => d.guard === undefined || evalGuard(d.guard, assignment));
    const outcome = evaluateWorldGraph(visible.observations, activeEq, activeDiff, contract, { kind: "exact", assignment }, worldConflicts, input.meter);
    allConflicts.push(...worldConflicts);
    if (outcome !== null) outcomes.push(outcome);
  }
  if (outcomes.length === 0) {
    return conflictReduction(guardModel.mode, scope.scope_status, assumptions, dedupeConflicts(allConflicts));
  }
  return assembleFinalReduction(contract, outcomes, guardModel.mode, true, scope, assumptions, dedupeConflicts(allConflicts), input);
}

function reduceConservativeGuardModel(
  contract: TaskContract,
  visible: VisibleSubset,
  guardModel: Extract<GuardWorldModel, { mode: "sound_interval_only" }>,
  scope: ScopeValidation,
  assumptions: readonly string[],
  input: ReduceTaskEvidenceInput
): TaskEvidenceReduction {
  if (!guardModel.constraintsSatisfiable) {
    return incompatibleConstraintsReduction(guardModel.mode, scope.scope_status, assumptions);
  }
  const conflicts: EvidenceConflictRecord[] = [];
  const mustEq = visible.eqEdges.filter((e) => e.guard === undefined || evalGuard3(e.guard, guardModel.forcedLiterals) === "true");
  const mustDiff = visible.diffEdges.filter((d) => d.guard === undefined || evalGuard3(d.guard, guardModel.forcedLiterals) === "true");
  const outcome = evaluateWorldGraph(visible.observations, mustEq, mustDiff, contract, { kind: "conservative", forcedLiterals: guardModel.forcedLiterals }, conflicts, input.meter);
  if (outcome === null) return conflictReduction(guardModel.mode, scope.scope_status, assumptions, dedupeConflicts(conflicts));
  return assembleFinalReduction(contract, [outcome], guardModel.mode, guardModel.allConstraintsForcedTrue, scope, assumptions, dedupeConflicts(conflicts), input);
}

function evaluateWorldGraph(
  observations: readonly GroundedObservation[],
  activeEq: readonly GroundedEqualityEdge[],
  activeDiff: readonly GroundedDifferenceEdge[],
  contract: TaskContract,
  worldContext:
    | Readonly<{ kind: "exact"; assignment: ReadonlyMap<string, boolean> }>
    | Readonly<{ kind: "conservative"; forcedLiterals: ReadonlyMap<string, boolean> }>,
  conflicts: EvidenceConflictRecord[],
  meter?: SourceSemanticResourceLedger
): WorldOutcome | null {
  const groups = partitionObservationsByEquality(observations, activeEq);
  const compEval = groups.map((group) =>
    evaluateComponentQualifications(group, activeEq, activeDiff, contract, worldContext, conflicts)
  );
  if (compEval.some((c) => c.has_structural_conflict)) return null;

  const compIdxByObs = new Map<string, number>();
  compEval.forEach((comp, idx) => comp.observation_ids.forEach((id) => compIdxByObs.set(id, idx)));
  const deltaPairs = new Set<string>();
  for (const diff of activeDiff) {
    const lIdx = compIdxByObs.get(diff.left_observation_id);
    const rIdx = compIdxByObs.get(diff.right_observation_id);
    if (lIdx !== undefined && rIdx !== undefined && lIdx !== rIdx) {
      deltaPairs.add(lIdx < rIdx ? `${lIdx}:${rIdx}` : `${rIdx}:${lIdx}`);
    }
  }

  const detIndices = compEval.map((c, idx) => (c.qualification === "true" ? idx : -1)).filter((idx) => idx >= 0);
  const posIndices = compEval.map((c, idx) => (c.qualification !== "false" ? idx : -1)).filter((idx) => idx >= 0);
  const { minDistinct, boundStatus } = computeChromaticLowerBound(buildReducedAdjacency(detIndices, deltaPairs), meter);
  const hasTentative = compEval.some((c) => c.has_tentative_conflict);
  const hasUnknown = compEval.some((c) => c.qualification === "unknown");
  const canonicalSet = !hasUnknown && !hasTentative ? [...new Set(detIndices.map((idx) => compEval[idx]!.canonical_key))].sort() : null;
  const detObs = detIndices.flatMap((idx) => compEval[idx]!.observation_ids.map((id) => observations.find((o) => o.observation_id === id)!));
  const latest = evaluateWorldLatest(detObs, contract, hasUnknown || hasTentative);

  return {
    min: minDistinct, max: posIndices.length, bound_status: boundStatus, has_tentative_conflict: hasTentative,
    canonical_set: canonicalSet, latest_state: latest.stateValue, has_undated_for_latest: latest.hasUndated,
    residual: buildWorldResidual(compEval, posIndices, deltaPairs, compIdxByObs, activeEq)
  };
}

function assembleFinalReduction(
  contract: TaskContract,
  outcomes: readonly WorldOutcome[],
  guardMode: TaskEvidenceReduction["guard_evaluation_mode"],
  constraintsProvenSatisfiable: boolean,
  scope: ScopeValidation,
  assumptions: readonly string[],
  conflicts: readonly EvidenceConflictRecord[],
  input: ReduceTaskEvidenceInput
): TaskEvidenceReduction {
  const minCount = Math.min(...outcomes.map((o) => o.min));
  const maxCount = Math.max(...outcomes.map((o) => o.max));
  const allExactChromatic = outcomes.every((o) => o.bound_status === "exact_chromatic");
  const feasibleCounts = guardMode === "exact_under_guard_model" && allExactChromatic ? computeFeasibleCountsUnion(outcomes) : undefined;
  const hasTentative = outcomes.some((o) => o.has_tentative_conflict);
  const hasPendingReads = (input.unread_span_count ?? 0) > 0 || (input.unopened_clue_count ?? 0) > 0;
  const hasUndatedLatest = outcomes.some((o) => o.has_undated_for_latest);
  const residual = mergeResiduals(outcomes.map((o) => o.residual), !scope.overwrite_window_closed || hasPendingReads || hasUndatedLatest);
  const answer = resolveObjectiveAnswer({
    contract, outcomes, minCount, maxCount, feasibleCounts, hasTentative, hasPendingReads, constraintsProvenSatisfiable, scope, residual
  });
  return {
    semantic_status: answer.certified ? "certified_complete" : "partial_with_bounds",
    guard_evaluation_mode: guardMode,
    observed_count_bounds: {
      min: minCount,
      max: maxCount,
      bound_status: allExactChromatic ? "exact_chromatic" : "clique_lower_bound",
      ...(feasibleCounts === undefined ? {} : { feasible_counts: feasibleCounts })
    },
    task_answer_bounds: answer.bounds,
    scope_status: scope.scope_status,
    certificate_assumptions: assumptions,
    qualification_residual: residual,
    conflicts
  };
}

function resolveObjectiveAnswer(params: Readonly<{
  contract: TaskContract;
  outcomes: readonly WorldOutcome[];
  minCount: number;
  maxCount: number;
  feasibleCounts: readonly number[] | undefined;
  hasTentative: boolean;
  hasPendingReads: boolean;
  constraintsProvenSatisfiable: boolean;
  scope: ScopeValidation;
  residual: QualificationResidual;
}>): Readonly<{ certified: boolean; bounds: TaskAnswerBounds }> {
  const { contract, outcomes, minCount, maxCount, feasibleCounts, hasTentative, hasPendingReads, constraintsProvenSatisfiable, scope, residual } = params;
  const scopeClosed = scope.scope_status === "exhausted_under_contract";
  const boundedMax: number | "unbounded" = scopeClosed ? maxCount : "unbounded";

  switch (contract.objective.kind) {
    case "exact_count": {
      const taskMax: number | "unbounded" = scopeClosed || scope.is_prior_uniqueness ? maxCount : "unbounded";
      const isSingleton = minCount === maxCount && (feasibleCounts === undefined || feasibleCounts.length === 1);
      const certified = scopeClosed && !hasTentative && !hasPendingReads && isSingleton && constraintsProvenSatisfiable;
      return { certified, bounds: certified ? { min: minCount, max: minCount, singleton_answer: minCount } : { min: minCount, max: taskMax } };
    }
    case "at_least_k": {
      const certified = minCount >= contract.objective.threshold_k && !hasTentative && constraintsProvenSatisfiable;
      return { certified, bounds: certified ? { min: minCount, max: boundedMax, singleton_answer: "true" } : { min: minCount, max: boundedMax } };
    }
    case "enumerate": {
      const commonSet = extractCommonCanonicalSet(outcomes);
      const certified = scopeClosed && !hasTentative && !hasPendingReads && commonSet !== null && constraintsProvenSatisfiable;
      return { certified, bounds: certified ? { min: minCount, max: maxCount, singleton_answer: commonSet! } : { min: minCount, max: boundedMax } };
    }
    case "latest": {
      const commonLatest = extractCommonLatestState(outcomes);
      const certified = scope.overwrite_window_closed && !residual.unread_overwrite_risk && !hasTentative && !hasPendingReads && commonLatest !== null && constraintsProvenSatisfiable;
      return { certified, bounds: certified ? { min: minCount, max: maxCount, singleton_answer: commonLatest! } : { min: minCount, max: boundedMax } };
    }
    case "open_qa":
      return { certified: false, bounds: { min: minCount, max: boundedMax } };
  }
}

function validateScopeCertificate(
  contract: TaskContract,
  scopeCert: ScopeCertificate,
  input: ReduceTaskEvidenceInput,
  hasUncovered: boolean
): ScopeValidation {
  if (scopeCert.status === "open") {
    return {
      scope_status: "open",
      assumptions: scopeCert.reason === undefined ? [] : [`scope_open_reason:${scopeCert.reason}`],
      is_prior_uniqueness: false,
      overwrite_window_closed: false
    };
  }
  const invalidations: string[] = [];
  const assumptions: string[] = [`closure_basis:${scopeCert.closure_basis}`];
  if (scopeCert.conditional_on_extraction) assumptions.push("conditional_on_extraction:true");
  if (scopeCert.domain_id !== contract.declared_scope.domain_id) invalidations.push("scope_invalidated:domain_mismatch");
  if (contract.declared_scope.scope_kind === "open_corpus" && scopeCert.closure_basis === "complete_authorized_inventory") {
    invalidations.push("scope_invalidated:open_corpus_inventory");
  }
  const pinMap = new Map(scopeCert.snapshot_pins.map((p) => [p.root_id, p]));
  for (const obs of input.observations) {
    const pin = pinMap.get(obs.root_id);
    if (pin === undefined && scopeCert.closure_basis === "complete_authorized_inventory") invalidations.push("scope_invalidated:missing_snapshot_pin");
    else if (pin !== undefined && (pin.source_version !== obs.source_version || pin.content_digest !== obs.content_digest)) {
      invalidations.push("scope_invalidated:snapshot_pin_mismatch");
    }
  }
  for (const edge of [...(input.equality_edges ?? []), ...(input.difference_edges ?? [])]) {
    for (const span of edge.supporting_spans) {
      const pin = pinMap.get(span.root_id);
      if (pin !== undefined && (pin.source_version !== span.source_version || pin.content_digest !== span.content_digest)) {
        invalidations.push("scope_invalidated:snapshot_pin_mismatch");
      }
    }
  }
  if ((input.unread_span_count ?? 0) > 0) invalidations.push("scope_invalidated:unread_spans_present");
  if ((input.unopened_clue_count ?? 0) > 0) invalidations.push("scope_invalidated:unopened_clues_present");
  if (hasUncovered) invalidations.push("scope_invalidated:uncovered_observations");

  const uniqueInvalidations = [...new Set(invalidations)];
  const exhausted = uniqueInvalidations.length === 0;
  return {
    scope_status: exhausted ? "exhausted_under_contract" : "open",
    assumptions: [...assumptions, ...uniqueInvalidations],
    is_prior_uniqueness: exhausted && scopeCert.closure_basis === "prior_uniqueness_invariant",
    overwrite_window_closed: exhausted && scopeCert.overwrite_window_closed === true
  };
}

function evaluateWorldLatest(
  detObs: readonly GroundedObservation[],
  contract: TaskContract,
  blockedByUnknown: boolean
): Readonly<{ stateValue: string | null; hasUndated: boolean }> {
  if (contract.objective.kind !== "latest" || detObs.length === 0) return { stateValue: null, hasUndated: false };
  const asOf = contract.objective.as_of_iso;
  const timed: Array<{ obs: GroundedObservation; ts: string }> = [];
  let hasUndated = false;
  for (const obs of detObs) {
    const ts = observationTimestamp(obs);
    if (ts === undefined) {
      hasUndated = true;
      continue;
    }
    if (asOf !== undefined && (compareUtcInstants(ts, asOf) ?? 1) > 0) continue;
    timed.push({ obs, ts });
  }
  if (blockedByUnknown || hasUndated || timed.length === 0) return { stateValue: null, hasUndated };
  let maxTs = timed[0]!.ts;
  for (const item of timed) if ((compareUtcInstants(item.ts, maxTs) ?? 0) > 0) maxTs = item.ts;
  const atMax = timed.filter((item) => compareUtcInstants(item.ts, maxTs) === 0).map((item) => item.obs.state_value);
  if (atMax.some((v) => v === undefined)) return { stateValue: null, hasUndated: false };
  const uniqueValues = [...new Set(atMax as string[])];
  return { stateValue: uniqueValues.length === 1 ? uniqueValues[0]! : null, hasUndated: false };
}

function filterByDeliveredIntervals(
  observations: readonly GroundedObservation[],
  eqEdges: readonly GroundedEqualityEdge[],
  diffEdges: readonly GroundedDifferenceEdge[],
  deliveredIntervals?: readonly PhysicalByteInterval[]
): VisibleSubset {
  if (deliveredIntervals === undefined) return { observations, eqEdges, diffEdges, hasUncovered: false };
  const merged = mergeVersionedPhysicalIntervals(deliveredIntervals);
  const visibleObs = observations.filter((o) => isObservationPhysicallyCovered(o, merged));
  const visibleIds = new Set(visibleObs.map((o) => o.observation_id));
  const visibleEq = eqEdges.filter((e) => isEdgePhysicallyCovered(e, visibleIds, merged));
  const visibleDiff = diffEdges.filter((d) => isEdgePhysicallyCovered(d, visibleIds, merged));
  return {
    observations: visibleObs,
    eqEdges: visibleEq,
    diffEdges: visibleDiff,
    hasUncovered: visibleObs.length < observations.length || visibleEq.length < eqEdges.length || visibleDiff.length < diffEdges.length
  };
}

function collectAllEdgeAndObsGuards(
  constraints: readonly PremiseGuardExpr[],
  observations: readonly GroundedObservation[],
  eqEdges: readonly GroundedEqualityEdge[],
  diffEdges: readonly GroundedDifferenceEdge[]
): PremiseGuardExpr[] {
  const exprs: PremiseGuardExpr[] = [...constraints];
  for (const obs of observations) {
    if (typeof obs.subject_match !== "string") exprs.push(obs.subject_match.guard);
    if (typeof obs.category_match !== "string") exprs.push(obs.category_match.guard);
    if (obs.realization_guard !== undefined) exprs.push(obs.realization_guard);
  }
  for (const eq of eqEdges) if (eq.guard !== undefined) exprs.push(eq.guard);
  for (const diff of diffEdges) if (diff.guard !== undefined) exprs.push(diff.guard);
  return exprs;
}

function buildWorldResidual(
  compEval: readonly ComponentEvaluation[],
  posIndices: readonly number[],
  deltaPairs: ReadonlySet<string>,
  compIdxByObs: ReadonlyMap<string, number>,
  activeEq: readonly GroundedEqualityEdge[]
): QualificationResidual {
  const unresolvedPairs: Array<readonly [string, string]> = [];
  for (let i = 0; i < posIndices.length && unresolvedPairs.length < 256; i += 1) {
    for (let j = i + 1; j < posIndices.length && unresolvedPairs.length < 256; j += 1) {
      const a = posIndices[i]!;
      const b = posIndices[j]!;
      const pairKey = a < b ? `${a}:${b}` : `${b}:${a}`;
      if (!deltaPairs.has(pairKey)) {
        const l = compEval[a]!.observation_ids[0]!;
        const r = compEval[b]!.observation_ids[0]!;
        unresolvedPairs.push(l < r ? [l, r] : [r, l]);
      }
    }
  }
  for (const comp of compEval) {
    if (!comp.has_tentative_conflict || comp.observation_ids.length < 2) continue;
    for (const eq of activeEq) {
      if (eq.epistemic_status === "conditional_hypothesis" && compIdxByObs.get(eq.left_observation_id) === compIdxByObs.get(eq.right_observation_id)) {
        const l = eq.left_observation_id;
        const r = eq.right_observation_id;
        unresolvedPairs.push(l < r ? [l, r] : [r, l]);
      }
    }
  }
  return {
    unknown_subject_ids: compEval.flatMap((c) => c.unknown_subject_ids),
    unknown_category_ids: compEval.flatMap((c) => c.unknown_category_ids),
    ambiguous_or_undated_temporal_ids: compEval.flatMap((c) => c.undated_or_ambiguous_ids),
    unknown_realization_ids: compEval.flatMap((c) => c.unknown_realization_ids),
    unresolved_identity_pairs: unresolvedPairs, unread_overwrite_risk: false
  };
}

function mergeResiduals(residuals: readonly QualificationResidual[], unreadOverwriteRisk: boolean): QualificationResidual {
  const subj = new Set<string>();
  const cat = new Set<string>();
  const temp = new Set<string>();
  const real = new Set<string>();
  const pairs = new Map<string, readonly [string, string]>();
  for (const r of residuals) {
    r.unknown_subject_ids.forEach((id) => subj.add(id));
    r.unknown_category_ids.forEach((id) => cat.add(id));
    r.ambiguous_or_undated_temporal_ids.forEach((id) => temp.add(id));
    r.unknown_realization_ids.forEach((id) => real.add(id));
    for (const pair of r.unresolved_identity_pairs) pairs.set(`${pair[0]}\0${pair[1]}`, pair);
  }
  return {
    unknown_subject_ids: [...subj].sort(), unknown_category_ids: [...cat].sort(),
    ambiguous_or_undated_temporal_ids: [...temp].sort(), unknown_realization_ids: [...real].sort(),
    unresolved_identity_pairs: [...pairs.values()].slice(0, 256), unread_overwrite_risk: unreadOverwriteRisk
  };
}

function computeFeasibleCountsUnion(outcomes: readonly WorldOutcome[]): readonly number[] {
  const counts = new Set<number>();
  for (const outcome of outcomes) for (let c = outcome.min; c <= outcome.max; c += 1) counts.add(c);
  return [...counts].sort((a, b) => a - b);
}

function extractCommonCanonicalSet(outcomes: readonly WorldOutcome[]): readonly string[] | null {
  if (outcomes.length === 0 || outcomes[0]!.canonical_set === null) return null;
  const firstKey = canonicalJson(outcomes[0]!.canonical_set);
  for (let i = 1; i < outcomes.length; i += 1) {
    const next = outcomes[i]!.canonical_set;
    if (next === null || canonicalJson(next) !== firstKey) return null;
  }
  return outcomes[0]!.canonical_set;
}

function extractCommonLatestState(outcomes: readonly WorldOutcome[]): string | null {
  if (outcomes.length === 0 || outcomes[0]!.latest_state === null) return null;
  const first = outcomes[0]!.latest_state;
  for (let i = 1; i < outcomes.length; i += 1) if (outcomes[i]!.latest_state !== first) return null;
  return first;
}

function dedupeConflicts(conflicts: readonly EvidenceConflictRecord[]): readonly EvidenceConflictRecord[] {
  const seen = new Set<string>();
  const out: EvidenceConflictRecord[] = [];
  for (const c of conflicts) {
    const key = canonicalJson([c.kind, [...c.observation_ids].sort(), [...c.edge_ids].sort(), c.detail]);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(c);
    }
  }
  return out;
}

function incompatibleConstraintsReduction(
  guardMode: TaskEvidenceReduction["guard_evaluation_mode"],
  scopeStatus: "open" | "exhausted_under_contract",
  assumptions: readonly string[]
): TaskEvidenceReduction {
  return conflictReduction(guardMode, scopeStatus, assumptions, [{
    kind: "incompatible_guard_constraints",
    observation_ids: [],
    edge_ids: [],
    detail: "No guard assignment satisfies guard_constraints"
  }]);
}

function conflictReduction(
  guardMode: TaskEvidenceReduction["guard_evaluation_mode"],
  scopeStatus: "open" | "exhausted_under_contract",
  assumptions: readonly string[],
  conflicts: readonly EvidenceConflictRecord[]
): TaskEvidenceReduction {
  return {
    semantic_status: "model_conflict",
    guard_evaluation_mode: guardMode,
    observed_count_bounds: { min: 0, max: 0, bound_status: "exact_chromatic", feasible_counts: [] },
    task_answer_bounds: { min: 0, max: 0 },
    scope_status: scopeStatus,
    certificate_assumptions: assumptions,
    qualification_residual: {
      unknown_subject_ids: [], unknown_category_ids: [], ambiguous_or_undated_temporal_ids: [],
      unknown_realization_ids: [], unresolved_identity_pairs: [], unread_overwrite_risk: false
    },
    conflicts
  };
}
