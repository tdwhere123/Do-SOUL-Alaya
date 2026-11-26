import {
  ScopeCertificateSchema, TaskContractSchema, canonicalJson,
  type EvidenceConflictRecord, type GroundedDifferenceEdge, type GroundedEqualityEdge,
  type GroundedObservation, type GuardConstraint, type PhysicalByteInterval,
  type PremiseGuardExpr, type QualificationResidual, type ScopeCertificate,
  type SourceExposureDescriptor, type SourceSemanticResourceLedger,
  type TaskAnswerBounds, type TaskContract, type TaskEvidenceReduction
} from "@do-soul/alaya-protocol";
import { buildReducedAdjacency, computeChromaticLowerBound, computeConservativeGraphBounds } from "./chromatic-bound.js";
import { validateScopeCertificate, type ScopeValidation } from "./dred-evidence-revision.js";
import { evalGuard, evalGuard3, prepareGuardWorldModel, type GuardWorldModel } from "./guard-model.js";
import {
  evaluateComponentQualifications, evaluateSingleObservationQualification,
  evaluateWorldLatest, findMaxTimestamp, hasStructuralSubgraphConflict,
  partitionObservationsByEquality, type ComponentEvaluation, type WorldEvalContext
} from "./mention-component-contraction.js";
import {
  inferDefaultWorkspaceId, isEdgePhysicallyCovered, isObservationPhysicallyCovered, isSpanPhysicallyCovered,
  mergeVersionedPhysicalIntervals
} from "./physical-interval-coverage.js";
import { findUnopenedMatchingDirectoryClues, type DirectoryClueEntry } from "./task-gap-operator.js";

export type ReduceTaskEvidenceInput = Readonly<{
  contract: TaskContract;
  observations: readonly GroundedObservation[];
  equality_edges?: readonly GroundedEqualityEdge[];
  difference_edges?: readonly GroundedDifferenceEdge[];
  guard_constraints?: readonly GuardConstraint[];
  scope_certificate?: ScopeCertificate;
  delivered_intervals?: readonly PhysicalByteInterval[];
  exposures?: readonly SourceExposureDescriptor[];
  directory_entries?: readonly DirectoryClueEntry[];
  unread_span_count?: number;
  unopened_clue_count?: number;
  meter?: SourceSemanticResourceLedger;
}>;

type VisibleSubset = Readonly<{
  observations: readonly GroundedObservation[];
  eqEdges: readonly GroundedEqualityEdge[];
  diffEdges: readonly GroundedDifferenceEdge[];
  constraints: readonly GuardConstraint[];
  hasUncovered: boolean;
}>;

type WorldOutcome = Readonly<{
  min: number;
  max: number;
  bound_status: "exact_chromatic" | "clique_lower_bound";
  has_tentative_conflict: boolean;
  canonical_set: readonly string[] | null;
  latest_state: string | null;
  has_undated_or_dominant_unknown_latest: boolean;
  latest_tie_ids: readonly string[];
  residual: QualificationResidual;
}>;

/** Single semantic authority reducing TaskContract, grounded observations, E/Delta edges, guards, and ScopeCertificate. */
export function reduceTaskEvidence(input: ReduceTaskEvidenceInput): TaskEvidenceReduction {
  const contract = TaskContractSchema.parse(input.contract);
  const scopeCert = ScopeCertificateSchema.parse(input.scope_certificate ?? { status: "open" });
  const eqEdges = input.equality_edges ?? [];
  const diffEdges = input.difference_edges ?? [];
  const guardConstraints = input.guard_constraints ?? [];
  input.meter?.charge(input.observations.length + eqEdges.length + diffEdges.length + 1, 256, "task evidence reduction");

  const instanceObs = input.observations.filter((o) => o.observation_kind === "instance_mention");
  const defaultWs = inferDefaultWorkspaceId(input.observations, contract.declared_scope.authorized_inventory_pins);
  const visible = filterVisibleEvidence(instanceObs, eqEdges, diffEdges, guardConstraints, input.delivered_intervals, defaultWs);
  const unopenedDirs = findUnopenedMatchingDirectoryClues(contract, input.exposures ?? [], input.directory_entries ?? []);
  const unopenedClueCount = Math.max(input.unopened_clue_count ?? 0, unopenedDirs.routable.length);
  const unreadSpanCount = input.unread_span_count ?? 0;
  const maxQualTs = findMaxTimestamp(visible.observations, contract);
  const scope = validateScopeCertificate(contract, scopeCert, input.observations, [...eqEdges, ...diffEdges], guardConstraints, {
    unreadSpanCount,
    unopenedClueCount,
    hasUncovered: visible.hasUncovered,
    deliveredIntervals: input.delivered_intervals,
    exposures: input.exposures,
    ...(maxQualTs === undefined ? {} : { maxQualifyingTimestamp: maxQualTs })
  });

  const constraintExprs = visible.constraints.map((c) => c.expr);
  const guardExprs = collectAllEdgeAndObsGuards(constraintExprs, visible.observations, visible.eqEdges, visible.diffEdges);
  const guardModel = prepareGuardWorldModel(constraintExprs, guardExprs);
  const assumptions = [`guard_mode:${guardModel.mode}`, `scope_status:${scope.scope_status}`, ...scope.assumptions];
  if (input.delivered_intervals !== undefined) assumptions.push("evaluated_on_delivered_intervals");

  if (guardModel.mode === "exact_under_guard_model") {
    return reduceExactGuardModel(contract, visible, guardModel, scope, assumptions, unreadSpanCount, unopenedClueCount, input.meter);
  }
  return reduceConservativeGuardModel(contract, visible, guardModel, scope, assumptions, unreadSpanCount, unopenedClueCount, input.meter);
}

function reduceExactGuardModel(
  contract: TaskContract,
  visible: VisibleSubset,
  guardModel: Extract<GuardWorldModel, { mode: "exact_under_guard_model" }>,
  scope: ScopeValidation,
  assumptions: readonly string[],
  unreadSpanCount: number,
  unopenedClueCount: number,
  meter?: SourceSemanticResourceLedger
): TaskEvidenceReduction {
  if (guardModel.worlds.length === 0) return incompatibleConstraintsReduction(contract.task_revision, guardModel.mode, scope.scope_status, assumptions);
  const allConflicts: EvidenceConflictRecord[] = [];
  const outcomes: WorldOutcome[] = [];
  for (const assignment of guardModel.worlds) {
    meter?.charge(visible.observations.length + visible.eqEdges.length + visible.diffEdges.length + 1, 128, "exact guard world evaluation");
    const worldConflicts: EvidenceConflictRecord[] = [];
    const activeEq = visible.eqEdges.filter((e) => e.guard === undefined || evalGuard(e.guard, assignment));
    const activeDiff = visible.diffEdges.filter((d) => d.guard === undefined || evalGuard(d.guard, assignment));
    const outcome = evaluateExactWorld(visible.observations, activeEq, activeDiff, contract, { kind: "exact", assignment }, worldConflicts, meter);
    allConflicts.push(...worldConflicts);
    if (outcome !== null) outcomes.push(outcome);
  }
  if (outcomes.length === 0) return conflictReduction(contract.task_revision, guardModel.mode, scope.scope_status, assumptions, dedupeConflicts(allConflicts));
  return assembleFinalReduction(contract, outcomes, guardModel.mode, true, scope, assumptions, dedupeConflicts(allConflicts), unreadSpanCount, unopenedClueCount, true);
}

function reduceConservativeGuardModel(
  contract: TaskContract,
  visible: VisibleSubset,
  guardModel: Extract<GuardWorldModel, { mode: "sound_interval_only" }>,
  scope: ScopeValidation,
  assumptions: readonly string[],
  unreadSpanCount: number,
  unopenedClueCount: number,
  meter?: SourceSemanticResourceLedger
): TaskEvidenceReduction {
  if (guardModel.constraintSatisfiability === "proven_unsatisfiable") {
    return incompatibleConstraintsReduction(contract.task_revision, guardModel.mode, scope.scope_status, assumptions);
  }
  const conflicts: EvidenceConflictRecord[] = [];
  const mustEq = visible.eqEdges.filter((e) => e.guard === undefined || evalGuard3(e.guard, guardModel.forcedLiterals) === "true");
  const mustDiff = visible.diffEdges.filter((d) => d.guard === undefined || evalGuard3(d.guard, guardModel.forcedLiterals) === "true");
  if (guardModel.constraintSatisfiability === "proven_satisfiable" && guardModel.forcedLiterals.size === guardModel.variables.length) {
    const exact = evaluateExactWorld(visible.observations, mustEq, mustDiff, contract, { kind: "exact", assignment: guardModel.forcedLiterals }, conflicts, meter);
    if (exact === null) return conflictReduction(contract.task_revision, guardModel.mode, scope.scope_status, assumptions, dedupeConflicts(conflicts));
    return assembleFinalReduction(contract, [exact], guardModel.mode, true, scope, assumptions, dedupeConflicts(conflicts), unreadSpanCount, unopenedClueCount, true);
  }

  const ctx: WorldEvalContext = { kind: "conservative", forcedLiterals: guardModel.forcedLiterals };
  if (hasStructuralSubgraphConflict(visible.observations, mustEq, mustDiff, contract, ctx, conflicts)) {
    return conflictReduction(contract.task_revision, guardModel.mode, scope.scope_status, assumptions, dedupeConflicts(conflicts));
  }

  const mayEq = visible.eqEdges.filter((e) => e.guard === undefined || evalGuard3(e.guard, guardModel.forcedLiterals) !== "false");
  const mayDiff = visible.diffEdges.filter((d) => d.guard === undefined || evalGuard3(d.guard, guardModel.forcedLiterals) !== "false");
  const outcome = evaluateConservativeWorld(visible.observations, mustEq, mustDiff, mayEq, mayDiff, contract, ctx, conflicts, meter);
  if (outcome === null) return conflictReduction(contract.task_revision, guardModel.mode, scope.scope_status, assumptions, dedupeConflicts(conflicts));

  const zeroUnknownEdges = mayEq.length === mustEq.length && mayDiff.length === mustDiff.length;
  const zeroUnknownObs = !outcome.residual.unknown_subject_ids.length && !outcome.residual.unknown_category_ids.length &&
    !outcome.residual.ambiguous_or_undated_temporal_ids.length && !outcome.residual.unknown_realization_ids.length &&
    visible.observations.every((o) => evaluateSingleObservationQualification(o, contract, ctx) !== "unknown");
  const canCertifyMode = guardModel.constraintSatisfiability === "proven_satisfiable" && zeroUnknownEdges && zeroUnknownObs;
  return assembleFinalReduction(contract, [outcome], guardModel.mode, canCertifyMode, scope, assumptions, dedupeConflicts(conflicts), unreadSpanCount, unopenedClueCount, false);
}

function evaluateExactWorld(
  observations: readonly GroundedObservation[],
  activeEq: readonly GroundedEqualityEdge[],
  activeDiff: readonly GroundedDifferenceEdge[],
  contract: TaskContract,
  ctx: WorldEvalContext,
  conflicts: EvidenceConflictRecord[],
  meter?: SourceSemanticResourceLedger
): WorldOutcome | null {
  meter?.charge(activeEq.length + activeDiff.length, 64, "world edge scan");
  if (hasStructuralSubgraphConflict(observations, activeEq, activeDiff, contract, ctx, conflicts)) return null;
  const groups = partitionObservationsByEquality(observations, activeEq);
  const compEval = groups.map((group) => evaluateComponentQualifications(group, activeEq, activeDiff, contract, ctx, conflicts));
  if (compEval.some((c) => c.has_structural_conflict)) return null;

  const { compIdxByObs, deltaPairs } = buildComponentDeltaPairs(compEval, activeDiff);
  const detIndices = compEval.map((c, idx) => (c.qualification === "true" ? idx : -1)).filter((idx) => idx >= 0);
  const posIndices = compEval.map((c, idx) => (c.qualification !== "false" ? idx : -1)).filter((idx) => idx >= 0);
  const { minDistinct, boundStatus } = computeChromaticLowerBound(buildReducedAdjacency(detIndices, deltaPairs), meter);
  const hasTentative = compEval.some((c) => c.has_tentative_conflict);
  const hasUnknown = compEval.some((c) => c.qualification === "unknown");
  const maxDistinct = posIndices.length;

  let canonicalSet: readonly string[] | null = null;
  if (!hasUnknown && !hasTentative && minDistinct === maxDistinct && !detIndices.some((idx) => compEval[idx]!.has_distinct_member_canonical_keys)) {
    canonicalSet = detIndices.map((idx) => compEval[idx]!.canonical_key).sort();
  }
  const latest = evaluateWorldLatest(observations, contract, ctx);
  return {
    min: minDistinct,
    max: maxDistinct,
    bound_status: boundStatus,
    has_tentative_conflict: hasTentative,
    canonical_set: canonicalSet,
    latest_state: latest.stateValue,
    has_undated_or_dominant_unknown_latest: latest.blockedByUnknown,
    latest_tie_ids: latest.tieIds,
    residual: buildWorldResidual(compEval, posIndices, deltaPairs, compIdxByObs, activeEq, latest.tieIds)
  };
}

function evaluateConservativeWorld(
  observations: readonly GroundedObservation[],
  mustEq: readonly GroundedEqualityEdge[],
  mustDiff: readonly GroundedDifferenceEdge[],
  mayEq: readonly GroundedEqualityEdge[],
  mayDiff: readonly GroundedDifferenceEdge[],
  contract: TaskContract,
  ctx: WorldEvalContext,
  conflicts: EvidenceConflictRecord[],
  meter?: SourceSemanticResourceLedger
): WorldOutcome | null {
  meter?.charge(mayEq.length + mayDiff.length, 64, "conservative edge scan");
  const mustGroups = partitionObservationsByEquality(observations, mustEq);
  const mustEval = mustGroups.map((group) => evaluateComponentQualifications(group, mustEq, mustDiff, contract, ctx, conflicts));
  if (mustEval.some((c) => c.has_structural_conflict)) return null;

  const mayGroups = partitionObservationsByEquality(observations, mayEq);
  const { compIdxByObs, deltaPairs } = buildComponentDeltaPairs(mustEval, mustDiff);
  const { minDistinct, maxDistinct, boundStatus } = computeConservativeGraphBounds({
    mayGroups, mustGroups, mustEval, mayDiff, deltaPairs, contract, ctx, meter
  });
  const posIndices = mustEval.map((c, idx) => (c.qualification !== "false" ? idx : -1)).filter((idx) => idx >= 0);
  const hasTentative = mustEval.some((c) => c.has_tentative_conflict);
  const latest = evaluateWorldLatest(observations, contract, ctx);
  return {
    min: minDistinct,
    max: maxDistinct,
    bound_status: boundStatus,
    has_tentative_conflict: hasTentative,
    canonical_set: null,
    latest_state: latest.stateValue,
    has_undated_or_dominant_unknown_latest: latest.blockedByUnknown,
    latest_tie_ids: latest.tieIds,
    residual: buildWorldResidual(mustEval, posIndices, deltaPairs, compIdxByObs, mustEq, latest.tieIds)
  };
}

function assembleFinalReduction(
  contract: TaskContract,
  outcomes: readonly WorldOutcome[],
  guardMode: TaskEvidenceReduction["guard_evaluation_mode"],
  canCertifyGuardMode: boolean,
  scope: ScopeValidation,
  assumptions: readonly string[],
  conflicts: readonly EvidenceConflictRecord[],
  unreadSpanCount: number,
  unopenedClueCount: number,
  exactFeasible: boolean
): TaskEvidenceReduction {
  const minCount = Math.min(...outcomes.map((o) => o.min));
  const maxCount = Math.max(...outcomes.map((o) => o.max));
  const allExactChromatic = outcomes.every((o) => o.bound_status === "exact_chromatic");
  const hasTentative = outcomes.some((o) => o.has_tentative_conflict);
  const feasibleCounts = exactFeasible && allExactChromatic && !hasTentative ? computeFeasibleCountsUnion(outcomes) : undefined;
  const hasPendingReads = unreadSpanCount > 0 || unopenedClueCount > 0;
  const hasDominantUnknownLatest = outcomes.some((o) => o.has_undated_or_dominant_unknown_latest);
  const residual = mergeResiduals(outcomes.map((o) => o.residual), !scope.overwrite_window_closed || hasPendingReads || hasDominantUnknownLatest);
  const priorExceeded = scope.is_prior_uniqueness && minCount >= 2;
  const priorUnclosedWithoutInv = scope.is_prior_uniqueness && !scope.inventory_exhausted && !(minCount === 1 && maxCount === 1);
  const finalScopeStatus: "open" | "exhausted_under_contract" =
    priorExceeded || priorUnclosedWithoutInv || scope.scope_status === "open" ? "open" : "exhausted_under_contract";
  const finalAssumptions = priorExceeded ? [...assumptions, "scope_invalidated:prior_uniqueness_exceeded"] : assumptions;
  const answer = resolveObjectiveAnswer({
    contract, outcomes, minCount, maxCount, feasibleCounts, hasTentative, hasPendingReads, canCertifyGuardMode, scope, finalScopeStatus, residual
  });
  return {
    task_revision: contract.task_revision,
    semantic_status: answer.certified ? "certified_complete" : "partial_with_bounds",
    guard_evaluation_mode: guardMode,
    observed_count_bounds: {
      min: minCount, max: maxCount, bound_status: allExactChromatic ? "exact_chromatic" : "clique_lower_bound",
      ...(feasibleCounts === undefined ? {} : { feasible_counts: feasibleCounts })
    },
    task_answer_bounds: answer.bounds,
    scope_status: finalScopeStatus,
    certificate_assumptions: finalAssumptions,
    qualification_residual: residual,
    conflicts
  };
}

function resolveObjectiveAnswer(params: Readonly<{
  contract: TaskContract; outcomes: readonly WorldOutcome[]; minCount: number; maxCount: number;
  feasibleCounts: readonly number[] | undefined; hasTentative: boolean; hasPendingReads: boolean;
  canCertifyGuardMode: boolean; scope: ScopeValidation; finalScopeStatus: "open" | "exhausted_under_contract";
  residual: QualificationResidual;
}>): Readonly<{ certified: boolean; bounds: TaskAnswerBounds }> {
  const { contract, outcomes, minCount, maxCount, feasibleCounts, hasTentative, hasPendingReads, canCertifyGuardMode, scope, finalScopeStatus, residual } = params;
  const priorActive = scope.is_prior_uniqueness && minCount < 2;
  const priorClosedMax = priorActive && !scope.inventory_exhausted ? Math.max(minCount, 1) : maxCount;
  const scopeClosed = finalScopeStatus === "exhausted_under_contract";
  const boundedMax: number | "unbounded" = scopeClosed ? maxCount : priorActive ? priorClosedMax : "unbounded";

  switch (contract.objective.kind) {
    case "exact_count": {
      const isSingleton = minCount === maxCount && (feasibleCounts === undefined || feasibleCounts.length === 1);
      const certified = scopeClosed && !hasTentative && !hasPendingReads && isSingleton && canCertifyGuardMode;
      return { certified, bounds: certified ? { min: minCount, max: minCount, singleton_answer: minCount } : { min: minCount, max: boundedMax } };
    }
    case "at_least_k": {
      const k = contract.objective.threshold_k;
      const certTrue = !priorActive && minCount >= k && !hasTentative && canCertifyGuardMode ||
        (priorActive && scopeClosed && minCount >= k && !hasTentative && canCertifyGuardMode);
      const effectiveUpper = scopeClosed ? maxCount : priorActive ? priorClosedMax : undefined;
      const certFalse = effectiveUpper !== undefined && effectiveUpper < k && !hasTentative && !hasPendingReads && canCertifyGuardMode;
      if (certTrue) return { certified: true, bounds: { min: minCount, max: boundedMax, singleton_answer: "true" } };
      if (certFalse) return { certified: true, bounds: { min: minCount, max: effectiveUpper, singleton_answer: "false" } };
      return { certified: false, bounds: { min: minCount, max: boundedMax } };
    }
    case "enumerate": {
      const commonSet = extractCommonCanonicalSet(outcomes);
      const certified = scopeClosed && !hasTentative && !hasPendingReads && commonSet !== null && canCertifyGuardMode;
      return { certified, bounds: certified ? { min: minCount, max: maxCount, singleton_answer: commonSet! } : { min: minCount, max: boundedMax } };
    }
    case "latest": {
      const commonLatest = extractCommonLatestState(outcomes);
      const certified = !priorActive ? (scope.overwrite_window_closed && !residual.unread_overwrite_risk && !hasTentative &&
        !hasPendingReads && residual.latest_tie_observation_ids.length === 0 && commonLatest !== null && canCertifyGuardMode)
        : (scopeClosed && scope.overwrite_window_closed && !residual.unread_overwrite_risk && !hasTentative &&
          !hasPendingReads && residual.latest_tie_observation_ids.length === 0 && commonLatest !== null && canCertifyGuardMode);
      return { certified, bounds: certified ? { min: minCount, max: maxCount, singleton_answer: commonLatest! } : { min: minCount, max: boundedMax } };
    }
    case "open_qa":
      return { certified: false, bounds: { min: minCount, max: boundedMax } };
  }
}

function filterVisibleEvidence(
  observations: readonly GroundedObservation[],
  eqEdges: readonly GroundedEqualityEdge[],
  diffEdges: readonly GroundedDifferenceEdge[],
  constraints: readonly GuardConstraint[],
  deliveredIntervals?: readonly PhysicalByteInterval[],
  defaultWorkspaceId = ""
): VisibleSubset {
  const merged = deliveredIntervals === undefined ? undefined : mergeVersionedPhysicalIntervals(deliveredIntervals, defaultWorkspaceId);
  const visibleObs = merged === undefined ? observations : observations.filter((o) => isObservationPhysicallyCovered(o, merged, defaultWorkspaceId));
  const visibleIds = new Set(visibleObs.map((o) => o.observation_id));
  const visibleEq = eqEdges.filter((e) => isEdgePhysicallyCovered(e, visibleIds, merged, defaultWorkspaceId));
  const visibleDiff = diffEdges.filter((d) => isEdgePhysicallyCovered(d, visibleIds, merged, defaultWorkspaceId));
  const visibleConstraints = merged === undefined ? constraints : constraints.filter(
    (c) => c.provenance.kind === "contract_prior" || c.provenance.supporting_spans.every((s) => isSpanPhysicallyCovered(s, merged, defaultWorkspaceId))
  );
  const hasUncovered = merged !== undefined && (
    visibleObs.length < observations.length || visibleEq.length < eqEdges.length ||
    visibleDiff.length < diffEdges.length || visibleConstraints.length < constraints.length
  );
  return { observations: visibleObs, eqEdges: visibleEq, diffEdges: visibleDiff, constraints: visibleConstraints, hasUncovered };
}

function buildComponentDeltaPairs(compEval: readonly ComponentEvaluation[], activeDiff: readonly GroundedDifferenceEdge[]): Readonly<{ compIdxByObs: Map<string, number>; deltaPairs: Set<string> }> {
  const compIdxByObs = new Map<string, number>();
  compEval.forEach((comp, idx) => comp.observation_ids.forEach((id) => compIdxByObs.set(id, idx)));
  const deltaPairs = new Set<string>();
  for (const diff of activeDiff) {
    const l = compIdxByObs.get(diff.left_observation_id);
    const r = compIdxByObs.get(diff.right_observation_id);
    if (l !== undefined && r !== undefined && l !== r) deltaPairs.add(l < r ? `${l}:${r}` : `${r}:${l}`);
  }
  return { compIdxByObs, deltaPairs };
}

function collectAllEdgeAndObsGuards(constraints: readonly PremiseGuardExpr[], observations: readonly GroundedObservation[], eqEdges: readonly GroundedEqualityEdge[], diffEdges: readonly GroundedDifferenceEdge[]): PremiseGuardExpr[] {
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
  compEval: readonly ComponentEvaluation[], posIndices: readonly number[], deltaPairs: ReadonlySet<string>,
  compIdxByObs: ReadonlyMap<string, number>, activeEq: readonly GroundedEqualityEdge[], latestTieIds: readonly string[]
): QualificationResidual {
  const unresolvedPairs: Array<readonly [string, string]> = [];
  for (let i = 0; i < posIndices.length && unresolvedPairs.length < 256; i += 1) {
    for (let j = i + 1; j < posIndices.length && unresolvedPairs.length < 256; j += 1) {
      const a = posIndices[i]!, b = posIndices[j]!;
      if (!deltaPairs.has(a < b ? `${a}:${b}` : `${b}:${a}`)) {
        const l = compEval[a]!.observation_ids[0]!, r = compEval[b]!.observation_ids[0]!;
        unresolvedPairs.push(l < r ? [l, r] : [r, l]);
      }
    }
  }
  for (const comp of compEval) {
    if (!comp.has_tentative_conflict || comp.observation_ids.length < 2) continue;
    for (const eq of activeEq) {
      if (eq.epistemic_status === "conditional_hypothesis" && compIdxByObs.get(eq.left_observation_id) === compIdxByObs.get(eq.right_observation_id)) {
        const l = eq.left_observation_id, r = eq.right_observation_id;
        unresolvedPairs.push(l < r ? [l, r] : [r, l]);
      }
    }
  }
  return {
    unknown_subject_ids: compEval.flatMap((c) => c.unknown_subject_ids),
    unknown_category_ids: compEval.flatMap((c) => c.unknown_category_ids),
    ambiguous_or_undated_temporal_ids: compEval.flatMap((c) => c.undated_or_ambiguous_ids),
    unknown_realization_ids: compEval.flatMap((c) => c.unknown_realization_ids),
    latest_tie_observation_ids: latestTieIds,
    unresolved_identity_pairs: unresolvedPairs, unread_overwrite_risk: false
  };
}

function mergeResiduals(residuals: readonly QualificationResidual[], unreadOverwriteRisk: boolean): QualificationResidual {
  const subj = new Set<string>(), cat = new Set<string>(), temp = new Set<string>(), real = new Set<string>(), ties = new Set<string>();
  const pairs = new Map<string, readonly [string, string]>();
  for (const r of residuals) {
    r.unknown_subject_ids.forEach((id) => subj.add(id));
    r.unknown_category_ids.forEach((id) => cat.add(id));
    r.ambiguous_or_undated_temporal_ids.forEach((id) => temp.add(id));
    r.unknown_realization_ids.forEach((id) => real.add(id));
    r.latest_tie_observation_ids.forEach((id) => ties.add(id));
    for (const pair of r.unresolved_identity_pairs) pairs.set(`${pair[0]}\0${pair[1]}`, pair);
  }
  return {
    unknown_subject_ids: [...subj].sort(), unknown_category_ids: [...cat].sort(),
    ambiguous_or_undated_temporal_ids: [...temp].sort(), unknown_realization_ids: [...real].sort(),
    latest_tie_observation_ids: [...ties].sort(), unresolved_identity_pairs: [...pairs.values()].slice(0, 256),
    unread_overwrite_risk: unreadOverwriteRisk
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

function incompatibleConstraintsReduction(taskRevision: string, guardMode: TaskEvidenceReduction["guard_evaluation_mode"], scopeStatus: "open" | "exhausted_under_contract", assumptions: readonly string[]): TaskEvidenceReduction {
  return conflictReduction(taskRevision, guardMode, scopeStatus, assumptions, [{
    kind: "incompatible_guard_constraints", observation_ids: [], edge_ids: [], detail: "No guard assignment satisfies guard_constraints"
  }]);
}

function conflictReduction(taskRevision: string, guardMode: TaskEvidenceReduction["guard_evaluation_mode"], scopeStatus: "open" | "exhausted_under_contract", assumptions: readonly string[], conflicts: readonly EvidenceConflictRecord[]): TaskEvidenceReduction {
  return {
    task_revision: taskRevision,
    semantic_status: "model_conflict",
    guard_evaluation_mode: guardMode,
    observed_count_bounds: { min: 0, max: 0, bound_status: "exact_chromatic", feasible_counts: [] },
    task_answer_bounds: { min: 0, max: 0 },
    scope_status: scopeStatus,
    certificate_assumptions: assumptions,
    qualification_residual: {
      unknown_subject_ids: [], unknown_category_ids: [], ambiguous_or_undated_temporal_ids: [],
      unknown_realization_ids: [], latest_tie_observation_ids: [], unresolved_identity_pairs: [], unread_overwrite_risk: false
    },
    conflicts
  };
}
