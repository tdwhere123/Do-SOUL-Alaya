import {
  ScopeCertificateSchema, TaskContractSchema, canonicalJson,
  type EvidenceConflictRecord, type GroundedDifferenceEdge, type GroundedEqualityEdge,
  type GroundedObservation, type GuardConstraint, type PhysicalByteInterval,
  type QualificationResidual, type ScopeCertificate, type SemanticStatus,
  type SourceExposureDescriptor, type SourceSemanticResourceLedger,
  type TaskContract, type TaskEvidenceReduction
} from "@do-soul/alaya-protocol";
import { buildReducedAdjacency, computeChromaticLowerBound, computeConservativeGraphBounds } from "./chromatic-bound.js";
import { validateScopeCertificate, type ScopeValidation } from "./dred-evidence-revision.js";
import { addRelationRetractionGuards, collectEvidenceGuards, evalGuard, evalGuard3, prepareGuardWorldModel, type GuardWorldModel } from "./guard-model.js";
import {
  evaluateComponentQualifications, evaluateSingleObservationQualification, evaluateTemporalReading,
  findMaxTimestamp, hasStructuralSubgraphConflict, partitionEvidenceByLatestAsOf,
  partitionObservationsByEquality, type ComponentEvaluation, type WorldEvalContext
} from "./mention-component-contraction.js";
import { projectIdentityQuotient, sortStructuralEdges } from "./observation-identity-quotient.js";
import {
  inferDefaultWorkspaceId, isEdgePhysicallyCovered, isObservationPhysicallyCovered, isSpanPhysicallyCovered,
  mergeVersionedPhysicalIntervals
} from "./physical-interval-coverage.js";
import { assembleEvidenceSynthesis, emptyConflictSynthesis } from "./task-evidence-synthesis.js";
import { evaluateScopedLatest } from "./task-state-reduction.js";
import { hasInformativeTaskAnswerBound, resolveObjectiveAnswer, syncScopeStatusAssumption } from "./task-answer-resolution.js";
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
  postCutoffObservations: readonly GroundedObservation[];
  eqEdges: readonly GroundedEqualityEdge[];
  diffEdges: readonly GroundedDifferenceEdge[];
  constraints: readonly GuardConstraint[];
  hasUncovered: boolean;
}>;

type WorldOutcome = Readonly<{
  min: number;
  max: number;
  bound_status: "exact_chromatic" | "clique_lower_bound";
  clique_witness_ids: readonly string[];
  has_unresolved_tentative_conflict: boolean;
  canonical_set: readonly string[] | null;
  latest_state: string | null;
  has_undated_or_dominant_unknown_latest: boolean;
  latest_tie_ids: readonly string[];
  residual: QualificationResidual;
  temporally_grounded_ids: readonly string[];
}>;

type ReductionWithGrounding = Readonly<{ reduction: TaskEvidenceReduction; temporal_grounded_count: number }>;

/** Single semantic authority reducing TaskContract, grounded observations, E/Delta edges, guards, and ScopeCertificate. */
export function reduceTaskEvidence(input: ReduceTaskEvidenceInput): TaskEvidenceReduction {
  return reduceTaskEvidenceWithGrounding(input).reduction;
}

export function reduceTaskEvidenceWithGrounding(input: ReduceTaskEvidenceInput): ReductionWithGrounding {
  const contract = TaskContractSchema.parse(input.contract);
  const scopeCert = ScopeCertificateSchema.parse(input.scope_certificate ?? { status: "open" });
  const eqEdges = input.equality_edges ?? [];
  const diffEdges = input.difference_edges ?? [];
  const guardConstraints = input.guard_constraints ?? [];
  input.meter?.charge(input.observations.length + eqEdges.length + diffEdges.length + 1, 256, "task evidence reduction");

  const instanceObs = input.observations.filter((o) => o.observation_kind === "instance_mention");
  const defaultWs = inferDefaultWorkspaceId(input.observations, contract.declared_scope.authorized_inventory_pins);
  const rawVisible = filterVisibleEvidence(instanceObs, eqEdges, diffEdges, guardConstraints, input.delivered_intervals, defaultWs);
  const horizon = partitionEvidenceByLatestAsOf(rawVisible.observations, rawVisible.eqEdges, rawVisible.diffEdges, contract);
  const visibleEvidence = {
    observations: horizon.inHorizonObservations,
    postCutoffObservations: horizon.postCutoffObservations,
    eqEdges: horizon.inHorizonEqEdges,
    diffEdges: horizon.inHorizonDiffEdges,
    constraints: rawVisible.constraints,
    hasUncovered: rawVisible.hasUncovered
  };
  const unopenedDirs = findUnopenedMatchingDirectoryClues(contract, input.exposures ?? [], input.directory_entries ?? []);
  const unopenedClueCount = Math.max(input.unopened_clue_count ?? 0, unopenedDirs.routable.length);
  const unreadSpanCount = input.unread_span_count ?? 0;
  const maxQualTs = findMaxTimestamp(visibleEvidence.observations, contract);
  const scope = validateScopeCertificate(contract, scopeCert, input.observations, [...eqEdges, ...diffEdges], guardConstraints, {
    unreadSpanCount,
    unopenedClueCount,
    hasUncovered: visibleEvidence.hasUncovered,
    deliveredIntervals: input.delivered_intervals,
    exposures: input.exposures,
    ...(maxQualTs === undefined ? {} : { maxQualifyingTimestamp: maxQualTs })
  });

  const relationGuards = addRelationRetractionGuards(visibleEvidence.eqEdges, visibleEvidence.diffEdges, () => [
    ...guardConstraints.map((c) => c.expr), ...collectEvidenceGuards(visibleEvidence.observations, [...visibleEvidence.eqEdges, ...visibleEvidence.diffEdges])
  ]);
  const visible = { ...visibleEvidence, ...relationGuards };
  const constraintExprs = visible.constraints.map((c) => c.expr);
  const guardExprs = collectEvidenceGuards(visible.observations, [...visible.eqEdges, ...visible.diffEdges]);
  const guardModel = prepareGuardWorldModel(constraintExprs, guardExprs);
  const assumptions = [`guard_mode:${guardModel.mode}`, `scope_status:${scope.scope_status}`, ...scope.assumptions];
  if (input.delivered_intervals !== undefined) assumptions.push("evaluated_on_delivered_intervals");

  if (guardModel.mode === "exact_under_guard_model") {
    return reduceExactGuardModel(contract, visible, guardModel, scope, assumptions, unreadSpanCount, unopenedClueCount, input.exposures ?? [], input.meter);
  }
  return reduceConservativeGuardModel(contract, visible, guardModel, scope, assumptions, unreadSpanCount, unopenedClueCount, input.exposures ?? [], input.meter);
}

function reduceExactGuardModel(
  contract: TaskContract,
  visible: VisibleSubset,
  guardModel: Extract<GuardWorldModel, { mode: "exact_under_guard_model" }>,
  scope: ScopeValidation,
  assumptions: readonly string[],
  unreadSpanCount: number,
  unopenedClueCount: number,
  exposures: readonly SourceExposureDescriptor[],
  meter?: SourceSemanticResourceLedger
): ReductionWithGrounding {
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
  return assembleFinalReduction(contract, outcomes, guardModel, true, scope, assumptions, dedupeConflicts(allConflicts), unreadSpanCount, unopenedClueCount, true, visible, exposures);
}

function reduceConservativeGuardModel(
  contract: TaskContract,
  visible: VisibleSubset,
  guardModel: Extract<GuardWorldModel, { mode: "sound_interval_only" }>,
  scope: ScopeValidation,
  assumptions: readonly string[],
  unreadSpanCount: number,
  unopenedClueCount: number,
  exposures: readonly SourceExposureDescriptor[],
  meter?: SourceSemanticResourceLedger
): ReductionWithGrounding {
  if (guardModel.constraintSatisfiability === "proven_unsatisfiable") {
    return incompatibleConstraintsReduction(contract.task_revision, guardModel.mode, scope.scope_status, assumptions);
  }
  const conflicts: EvidenceConflictRecord[] = [];
  const mustEq = visible.eqEdges.filter((e) => e.guard === undefined || evalGuard3(e.guard, guardModel.forcedLiterals) === "true");
  const mustDiff = visible.diffEdges.filter((d) => d.guard === undefined || evalGuard3(d.guard, guardModel.forcedLiterals) === "true");
  if (guardModel.constraintSatisfiability === "proven_satisfiable" && guardModel.forcedLiterals.size === guardModel.variables.length) {
    const exact = evaluateExactWorld(visible.observations, mustEq, mustDiff, contract, { kind: "exact", assignment: guardModel.forcedLiterals }, conflicts, meter);
    if (exact === null) return conflictReduction(contract.task_revision, guardModel.mode, scope.scope_status, assumptions, dedupeConflicts(conflicts));
    return assembleFinalReduction(contract, [exact], guardModel, true, scope, assumptions, dedupeConflicts(conflicts), unreadSpanCount, unopenedClueCount, true, visible, exposures);
  }

  const ctx: WorldEvalContext = { kind: "conservative", forcedLiterals: guardModel.forcedLiterals };
  const sortEdges = sortEdgesForWorld(visible.observations, contract, ctx);
  const effectiveMustEq = sortEdges.eqEdges.length === 0 ? mustEq : [...mustEq, ...sortEdges.eqEdges];
  const effectiveMustDiff = sortEdges.diffEdges.length === 0 ? mustDiff : [...mustDiff, ...sortEdges.diffEdges];
  if (hasStructuralSubgraphConflict(visible.observations, effectiveMustEq, effectiveMustDiff, contract, ctx, conflicts)) {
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
  return assembleFinalReduction(contract, [outcome], guardModel, canCertifyMode, scope, assumptions, dedupeConflicts(conflicts), unreadSpanCount, unopenedClueCount, false, visible, exposures);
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
  const sortEdges = sortEdgesForWorld(observations, contract, ctx);
  const mergedEq = sortEdges.eqEdges.length === 0 ? activeEq : [...activeEq, ...sortEdges.eqEdges];
  const mergedDiff = sortEdges.diffEdges.length === 0 ? activeDiff : [...activeDiff, ...sortEdges.diffEdges];
  meter?.charge(mergedEq.length + mergedDiff.length, 64, "world edge scan");
  if (hasStructuralSubgraphConflict(observations, mergedEq, mergedDiff, contract, ctx, conflicts)) return null;
  const groups = partitionObservationsByEquality(observations, mergedEq);
  const compEval = groups.map((group) => evaluateComponentQualifications(group, mergedEq, mergedDiff, contract, ctx, conflicts));
  if (compEval.some((c) => c.has_structural_conflict || c.has_tentative_conflict)) return null;

  const deltaPairs = buildComponentDeltaPairs(compEval, mergedDiff);
  const detIndices = compEval.map((c, idx) => (c.qualification === "true" ? idx : -1)).filter((idx) => idx >= 0);
  const posIndices = compEval.map((c, idx) => (c.qualification !== "false" ? idx : -1)).filter((idx) => idx >= 0);
  const holderIdentity = contract.identity_sort?.kind === "holder_item_class"
    ? worldIdentityProjection(observations, contract, ctx)
    : undefined;
  const bound = holderIdentity === undefined ? computeChromaticLowerBound(buildReducedAdjacency(detIndices, deltaPairs), meter) : undefined;
  const minDistinct = holderIdentity?.observed_count_range[0] ?? bound!.minDistinct;
  const rawMaxDistinct = holderIdentity?.observed_count_range[1] ?? posIndices.length;
  const maxDistinct = applyWeekdayCap(contract.identity_sort, rawMaxDistinct);
  if (minDistinct > maxDistinct) {
    conflicts.push({
      kind: "internal_equality_difference_conflict",
      observation_ids: detIndices.flatMap((idx) => compEval[idx]!.observation_ids),
      edge_ids: [],
      detail: `lower bound ${String(minDistinct)} exceeds identity sort ceiling ${String(maxDistinct)}`
    });
    return null;
  }
  const cliqueWitnessIds = holderIdentity?.witnessed.map((row) => row.observation_ids[0]!) ??
    bound!.clique_vertices.map((vertex) => compEval[detIndices[vertex]!]!.observation_ids[0]!);
  const hasUnknown = compEval.some((c) => c.qualification === "unknown");
  let canonicalSet: readonly string[] | null = null;
  if (!hasUnknown && minDistinct === maxDistinct) {
    if (holderIdentity !== undefined) canonicalSet = holderIdentity.witnessed.map(({ key }) => key);
    else if (!detIndices.some((idx) => compEval[idx]!.has_distinct_member_canonical_keys)) {
      canonicalSet = detIndices.map((idx) => compEval[idx]!.canonical_key).sort();
    }
  }
  const latest = reduceWorldLatest(observations, mergedEq, contract, ctx);
  return {
    min: minDistinct,
    max: maxDistinct,
    bound_status: bound?.boundStatus ?? "exact_chromatic",
    clique_witness_ids: cliqueWitnessIds,
    has_unresolved_tentative_conflict: false,
    canonical_set: canonicalSet,
    latest_state: latest.stateValue,
    has_undated_or_dominant_unknown_latest: latest.blockedByUnknown,
    latest_tie_ids: latest.tieIds,
    residual: buildWorldResidual(compEval, posIndices, deltaPairs, latest.tieIds),
    temporally_grounded_ids: temporallyGroundedIds(observations, contract, ctx)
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
  const sortEdges = sortEdgesForWorld(observations, contract, ctx);
  const mergedMustEq = sortEdges.eqEdges.length === 0 ? mustEq : [...mustEq, ...sortEdges.eqEdges];
  const mergedMustDiff = sortEdges.diffEdges.length === 0 ? mustDiff : [...mustDiff, ...sortEdges.diffEdges];
  const mergedMayEq = sortEdges.eqEdges.length === 0 ? mayEq : [...mayEq, ...sortEdges.eqEdges];
  const mergedMayDiff = sortEdges.diffEdges.length === 0 ? mayDiff : [...mayDiff, ...sortEdges.diffEdges];
  meter?.charge(mergedMayEq.length + mergedMayDiff.length, 64, "conservative edge scan");
  const mustGroups = partitionObservationsByEquality(observations, mergedMustEq);
  const mustEval = mustGroups.map((group) => evaluateComponentQualifications(group, mergedMustEq, mergedMustDiff, contract, ctx, conflicts));
  if (mustEval.some((c) => c.has_structural_conflict)) return null;

  const mayGroups = partitionObservationsByEquality(observations, mergedMayEq);
  const deltaPairs = buildComponentDeltaPairs(mustEval, mergedMustDiff);
  const holderIdentity = contract.identity_sort?.kind === "holder_item_class"
    ? worldIdentityProjection(observations, contract, ctx)
    : undefined;
  const bound = holderIdentity === undefined ? computeConservativeGraphBounds({
    mayGroups, mustGroups, mustEval, mayDiff: mergedMayDiff, deltaPairs, contract, ctx, meter
  }) : undefined;
  const minDistinct = holderIdentity?.observed_count_range[0] ?? bound!.minDistinct;
  const maxDistinct = applyWeekdayCap(contract.identity_sort, holderIdentity?.observed_count_range[1] ?? bound!.maxDistinct);
  if (minDistinct > maxDistinct) {
    conflicts.push({
      kind: "internal_equality_difference_conflict",
      observation_ids: mustEval.filter((c) => c.qualification === "true").flatMap((c) => c.observation_ids),
      edge_ids: [],
      detail: `lower bound ${String(minDistinct)} exceeds identity sort ceiling ${String(maxDistinct)}`
    });
    return null;
  }
  const posIndices = mustEval.map((c, idx) => (c.qualification !== "false" ? idx : -1)).filter((idx) => idx >= 0);
  const latest = reduceWorldLatest(observations, mergedMustEq, contract, ctx);
  return {
    min: minDistinct,
    max: maxDistinct,
    bound_status: bound?.boundStatus ?? "exact_chromatic",
    clique_witness_ids: holderIdentity?.witnessed.map((row) => row.observation_ids[0]!) ?? bound!.clique_witness_ids,
    has_unresolved_tentative_conflict: mustEval.some((c) => c.has_tentative_conflict),
    canonical_set: null,
    latest_state: latest.stateValue,
    has_undated_or_dominant_unknown_latest: latest.blockedByUnknown,
    latest_tie_ids: latest.tieIds,
    residual: buildWorldResidual(mustEval, posIndices, deltaPairs, latest.tieIds),
    temporally_grounded_ids: temporallyGroundedIds(observations, contract, ctx)
  };
}

function sortEdgesForWorld(
  observations: readonly GroundedObservation[], contract: TaskContract, ctx: WorldEvalContext
): ReturnType<typeof sortStructuralEdges> {
  if (contract.identity_sort === undefined) return { eqEdges: [], diffEdges: [] };
  return sortStructuralEdges(contract.identity_sort, observations.map((observation) => ({
    observation, qualification: evaluateSingleObservationQualification(observation, contract, ctx)
  })));
}

function applyWeekdayCap(sort: TaskContract["identity_sort"], maxDistinct: number): number {
  return sort?.kind === "recurrence_slot" && sort.projection === "weekday" ? Math.min(7, maxDistinct) : maxDistinct;
}

function worldIdentityProjection(observations: readonly GroundedObservation[], contract: TaskContract, ctx: WorldEvalContext) {
  if (contract.identity_sort === undefined) return undefined;
  return projectIdentityQuotient(contract.identity_sort, observations.map((observation) => ({
    observation, qualification: evaluateSingleObservationQualification(observation, contract, ctx)
  })));
}

function reduceWorldLatest(
  observations: readonly GroundedObservation[], equalities: readonly GroundedEqualityEdge[], contract: TaskContract, ctx: WorldEvalContext
): ReturnType<typeof evaluateScopedLatest> {
  const entries = observations.flatMap((obs) => {
    const qualification = evaluateSingleObservationQualification(obs, contract, ctx);
    return qualification === "false" ? [] : [{ obs, qualification }];
  });
  return evaluateScopedLatest(entries, equalities, contract);
}

function temporallyGroundedIds(
  observations: readonly GroundedObservation[], contract: TaskContract, ctx: WorldEvalContext
): string[] {
  if (contract.temporal_requirement.kind === "any") return [];
  return observations.filter((o) =>
    evaluateTemporalReading(o.temporal_reading, contract.temporal_requirement) === "within_window" &&
    evaluateSingleObservationQualification(o, contract, ctx) !== "false"
  ).map((o) => o.observation_id);
}

function assembleFinalReduction(
  contract: TaskContract,
  outcomes: readonly WorldOutcome[],
  guardModel: GuardWorldModel,
  canCertifyGuardMode: boolean,
  scope: ScopeValidation,
  assumptions: readonly string[],
  conflicts: readonly EvidenceConflictRecord[],
  unreadSpanCount: number,
  unopenedClueCount: number,
  exactFeasible: boolean,
  visible: VisibleSubset,
  exposures: readonly SourceExposureDescriptor[]
): ReductionWithGrounding {
  const minCount = Math.min(...outcomes.map((o) => o.min));
  const maxCount = Math.max(...outcomes.map((o) => o.max));
  const allExactChromatic = outcomes.every((o) => o.bound_status === "exact_chromatic");
  const sharedClique = outcomes[0]!.clique_witness_ids.filter((id) => outcomes.every((outcome) => outcome.clique_witness_ids.includes(id)));
  const hasTentative = outcomes.some((o) => o.has_unresolved_tentative_conflict);
  const feasibleCounts = exactFeasible && allExactChromatic && !hasTentative ? computeFeasibleCountsUnion(outcomes) : undefined;
  const hasPendingReads = unreadSpanCount > 0 || unopenedClueCount > 0;
  const hasDominantUnknownLatest = outcomes.some((o) => o.has_undated_or_dominant_unknown_latest);
  const residual = mergeResiduals(outcomes.map((o) => o.residual), !scope.overwrite_window_closed || hasPendingReads || hasDominantUnknownLatest);
  const priorExceeded = scope.is_prior_uniqueness && minCount >= 2;
  const priorUnclosedWithoutInv = scope.is_prior_uniqueness && !scope.inventory_exhausted && !(minCount === 1 && maxCount === 1);
  const finalScopeStatus: "open" | "exhausted_under_contract" =
    priorExceeded || priorUnclosedWithoutInv || scope.scope_status === "open" ? "open" : "exhausted_under_contract";
  const finalAssumptions = syncScopeStatusAssumption(
    priorExceeded ? [...assumptions, "scope_invalidated:prior_uniqueness_exceeded"] : assumptions, finalScopeStatus
  );
  const answer = resolveObjectiveAnswer({
    contract, outcomes, minCount, maxCount, feasibleCounts, hasTentative, hasPendingReads, canCertifyGuardMode, scope, finalScopeStatus, residual
  });
  const semanticStatus: SemanticStatus = answer.certified ? "certified_complete" : "partial_with_bounds";
  const reduction: TaskEvidenceReduction = {
    task_revision: contract.task_revision,
    semantic_status: semanticStatus,
    has_informative_bound: hasInformativeTaskAnswerBound(contract.objective, semanticStatus, answer.bounds),
    guard_evaluation_mode: guardModel.mode,
    observed_count_bounds: {
      min: minCount, max: maxCount, bound_status: allExactChromatic ? "exact_chromatic" : "clique_lower_bound",
      bound_precision: allExactChromatic ? "exact_chromatic" : "witnessed_clique_lower_bound",
      ...(sharedClique.length === 0 ? {} : { clique_witness_ids: sharedClique }),
      ...(feasibleCounts === undefined ? {} : { feasible_counts: feasibleCounts })
    },
    task_answer_bounds: answer.bounds,
    scope_status: finalScopeStatus,
    certificate_assumptions: finalAssumptions,
    qualification_residual: residual,
    ...assembleEvidenceSynthesis({
      contract, ...visible, exposures, guardModel, semanticStatus, scopeStatus: finalScopeStatus,
      observedCountBounds: { min: minCount, max: maxCount }
    }),
    conflicts
  };
  return { reduction, temporal_grounded_count: new Set(outcomes.flatMap((o) => o.temporally_grounded_ids)).size };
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
  return { observations: visibleObs, postCutoffObservations: [], eqEdges: visibleEq, diffEdges: visibleDiff, constraints: visibleConstraints, hasUncovered };
}

function buildComponentDeltaPairs(
  components: readonly Pick<ComponentEvaluation, "observation_ids">[], activeDiff: readonly GroundedDifferenceEdge[]
): Set<string> {
  const compIdxByObs = new Map<string, number>();
  components.forEach((comp, idx) => comp.observation_ids.forEach((id) => compIdxByObs.set(id, idx)));
  const deltaPairs = new Set<string>();
  for (const diff of activeDiff) {
    const l = compIdxByObs.get(diff.left_observation_id);
    const r = compIdxByObs.get(diff.right_observation_id);
    if (l !== undefined && r !== undefined && l !== r) deltaPairs.add(l < r ? `${l}:${r}` : `${r}:${l}`);
  }
  return deltaPairs;
}

function buildWorldResidual(
  compEval: readonly ComponentEvaluation[], posIndices: readonly number[], deltaPairs: ReadonlySet<string>,
  latestTieIds: readonly string[]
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

function incompatibleConstraintsReduction(taskRevision: string, guardMode: TaskEvidenceReduction["guard_evaluation_mode"], scopeStatus: "open" | "exhausted_under_contract", assumptions: readonly string[]): ReductionWithGrounding {
  return conflictReduction(taskRevision, guardMode, scopeStatus, assumptions, [{
    kind: "incompatible_guard_constraints", observation_ids: [], edge_ids: [], detail: "No guard assignment satisfies guard_constraints"
  }]);
}

function conflictReduction(taskRevision: string, guardMode: TaskEvidenceReduction["guard_evaluation_mode"], scopeStatus: "open" | "exhausted_under_contract", assumptions: readonly string[], conflicts: readonly EvidenceConflictRecord[]): ReductionWithGrounding {
  const reduction: TaskEvidenceReduction = {
    task_revision: taskRevision,
    semantic_status: "model_conflict",
    has_informative_bound: false,
    guard_evaluation_mode: guardMode,
    observed_count_bounds: { min: 0, max: 0, bound_status: "exact_chromatic", bound_precision: "exact_chromatic", feasible_counts: [] },
    task_answer_bounds: { min: 0, max: 0 },
    scope_status: scopeStatus,
    certificate_assumptions: assumptions,
    qualification_residual: {
      unknown_subject_ids: [], unknown_category_ids: [], ambiguous_or_undated_temporal_ids: [],
      unknown_realization_ids: [], latest_tie_observation_ids: [], unresolved_identity_pairs: [], unread_overwrite_risk: false
    },
    conflicts,
    evidence_synthesis: emptyConflictSynthesis(taskRevision),
    operand_gaps: []
  };
  return { reduction, temporal_grounded_count: 0 };
}
