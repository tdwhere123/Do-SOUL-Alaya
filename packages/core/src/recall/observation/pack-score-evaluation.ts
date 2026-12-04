import type { TaskEvidenceWorkCounters } from "./task-evidence-work-counters.js";
import {
  observationInstantOrderKey,
  type GroundedObservation,
  type PackCandidatePassage,
  type PremiseGoal,
  type SourceSemanticResourceLedger,
  type TaskEvidenceReduction,
  type TaskObjective
} from "@do-soul/alaya-protocol";
import { canIndependentlyQualify } from "./mention-component-contraction.js";
import {
  computeVersionedIntervalUnionBytes,
  inferDefaultWorkspaceId,
  isEdgePhysicallyCovered,
  isObservationPhysicallyCovered,
  mergeVersionedPhysicalIntervals,
  observationOperandSpans,
  observationSpanMatchesPin,
  spanOverlapsMergedIntervals,
  uncoveredPhysicalBytes,
  versionedPinKey,
  type MergedVersionedIntervalMap
} from "./physical-interval-coverage.js";
import { evaluatePremiseGoalRow } from "./premise-bindings.js";
import { reduceDeliveredPack, sliceExposuresToDeliveredIntervals, type PackReductionSession } from "./pack-reduction-memo.js";
import type { PackTaskContext } from "./interval-union-pack-selector.js";

export type PackScore = Readonly<{
  certified_complete: boolean;
  unlocked_component_count: number;
  min_distinct: number;
  max_distinct: number;
  ambiguity_width: number;
  scope_closed: boolean;
  temporal_grounded_count: number;
  latest_support: number;
  joined_binding_count: number;
  endpoint_delta_resolved: 0 | 1;
  endpoint_evidence_tier: 0 | 1 | 2;
  endpoint_temporal_witness_count: number;
  witnessed_goal_count: number;
  latest_order_key: string;
  residual_count: number;
  obligation_count: number;
  retention_priority_sum: number;
  discovery_bytes?: number;
  slot_count: number;
  interval_union_bytes: number;
  access_position_sum: number;
  covered_obligations: readonly string[];
  has_tentative_conflict: boolean;
}>;

export function defaultWorkspaceForContext(taskContext: PackTaskContext | undefined): string {
  return taskContext === undefined
    ? ""
    : inferDefaultWorkspaceId(taskContext.observations, taskContext.contract.declared_scope.authorized_inventory_pins);
}

function obsSpansOverlapMerged(
  obs: PackTaskContext["observations"][number],
  merged: MergedVersionedIntervalMap,
  defaultWorkspaceId = ""
): boolean {
  const ws = obs.workspace_id || defaultWorkspaceId;
  return observationOperandSpans(obs).some((span) => observationSpanMatchesPin(span, obs) && spanOverlapsMergedIntervals(span, merged, ws));
}

/** Primary scalar objective f(S) used for anytime bounds L_t <= OPT <= U_t. */
export function scalarUtility(score: PackScore, taskContext: PackTaskContext | undefined): number {
  if (taskContext === undefined) return score.unlocked_component_count;
  if (taskContext.contract.objective.kind === "at_least_k") {
    return Math.min(score.min_distinct, taskContext.contract.objective.threshold_k);
  }
  return score.min_distinct;
}

export function emptyPackScore(hasTaskContext: boolean): PackScore {
  return {
    certified_complete: false, unlocked_component_count: 0, min_distinct: 0, max_distinct: 0,
    ambiguity_width: 0, scope_closed: false, temporal_grounded_count: 0,
    latest_support: 0, joined_binding_count: 0, endpoint_delta_resolved: 0, endpoint_evidence_tier: 0,
    endpoint_temporal_witness_count: 0, witnessed_goal_count: 0, latest_order_key: "",
    residual_count: hasTaskContext ? 1 : 0, obligation_count: 0, retention_priority_sum: 0,
    slot_count: 0, interval_union_bytes: 0, access_position_sum: 0, covered_obligations: [],
    has_tentative_conflict: false
  };
}

function computeLatestOrderKey(synthesis: TaskEvidenceReduction["evidence_synthesis"]): string {
  const pool = synthesis.confirmed_components.length > 0
    ? synthesis.confirmed_components
    : synthesis.candidate_components;
  let maxKey = "";
  for (const comp of pool) {
    if (comp.superseded) continue;
    const iso = comp.effective_iso ?? comp.recorded_at;
    if (iso === null) continue;
    const key = observationInstantOrderKey(iso);
    if (key !== undefined && key > maxKey) maxKey = key;
  }
  return maxKey;
}

export function evaluatePack(
  selected: readonly PackCandidatePassage[],
  taskContext: PackTaskContext | undefined,
  precomputedBytes?: number,
  meter?: SourceSemanticResourceLedger,
  workCounters?: TaskEvidenceWorkCounters,
  session?: PackReductionSession
): PackScore | null {
  const obligations = new Set<string>();
  const seenRetentionRoots = new Set<string>();
  let retentionPrioritySum = 0;
  let accessSum = 0;
  for (const item of selected) {
    accessSum += item.access_position;
    for (const ob of item.obligation_ids) obligations.add(ob);
    if (taskContext?.root_retention_priority !== undefined && !seenRetentionRoots.has(item.root_id)) {
      seenRetentionRoots.add(item.root_id);
      retentionPrioritySum += taskContext.root_retention_priority.get(item.root_id) ?? 0;
    }
  }
  const covered = [...obligations].sort();
  const intervalBytes = precomputedBytes ?? computeVersionedIntervalUnionBytes(selected);
  const unlockedCount = new Set(selected.flatMap((c) => c.unlocked_component_ids)).size;
  if (taskContext === undefined) {
    return {
      ...emptyPackScore(false), unlocked_component_count: unlockedCount, obligation_count: covered.length,
      slot_count: selected.length, interval_union_bytes: intervalBytes, access_position_sum: accessSum,
      covered_obligations: covered
    };
  }
  const allowedIds = taskContext.candidate_observation_ids === undefined ? null
    : new Set(selected.flatMap((item) => taskContext.candidate_observation_ids!.get(item.candidate_id) ?? []));
  const scopedObservations = allowedIds === null ? taskContext.observations
    : taskContext.observations.filter((o) => allowedIds.has(o.observation_id));
  const deliveredIntervals = selected.flatMap((item) => item.intervals);
  const baseline = taskContext.discovery_baseline;
  const discovery_bytes = baseline === undefined ? undefined : uncoveredPhysicalBytes(
    mergeVersionedPhysicalIntervals(deliveredIntervals, defaultWorkspaceForContext(taskContext)), baseline);
  const { reduction, temporal_grounded_count } = session !== undefined
    ? session.reduce(scopedObservations, deliveredIntervals, meter, workCounters)
    : reduceDeliveredPack(taskContext, scopedObservations, deliveredIntervals, sliceExposuresToDeliveredIntervals(
      taskContext.attribution_exposures ?? taskContext.exposures, deliveredIntervals, defaultWorkspaceForContext(taskContext)
    ), meter, workCounters);
  if (reduction.semantic_status === "model_conflict") return null;
  const res = reduction.qualification_residual;
  const residualCount = res.unknown_subject_ids.length + res.unknown_category_ids.length +
    res.ambiguous_or_undated_temporal_ids.length + res.unknown_realization_ids.length +
    res.latest_tie_observation_ids.length + (res.unread_overwrite_risk ? 1 : 0);
  const latestSupport = taskContext.contract.objective.kind === "latest" &&
    reduction.observed_count_bounds.min > 0 && res.ambiguous_or_undated_temporal_ids.length === 0 &&
    res.latest_tie_observation_ids.length === 0 ? 1 : 0;
  const join = reduction.evidence_synthesis.relational_join;
  const endpointEvidenceTier: 0 | 1 | 2 =
    join !== null && (join.goal_pair_day_delta !== null || join.goal_pair_day_range !== null) ? 2
      : join !== null && (join.conditional_endpoint_alternatives?.length ?? 0) > 0 ? 1
        : 0;
  return {
    certified_complete: reduction.semantic_status === "certified_complete",
    unlocked_component_count: unlockedCount,
    min_distinct: reduction.observed_count_bounds.min,
    max_distinct: reduction.observed_count_bounds.max,
    scope_closed: reduction.scope_status === "exhausted_under_contract",
    temporal_grounded_count,
    ambiguity_width: reduction.observed_count_bounds.max - reduction.observed_count_bounds.min,
    latest_support: latestSupport,
    joined_binding_count: join?.joined_bindings.length ?? 0,
    endpoint_delta_resolved: join !== null && (join.goal_pair_day_delta !== null || join.goal_pair_day_range !== null) ? 1 : 0,
    endpoint_evidence_tier: endpointEvidenceTier,
    endpoint_temporal_witness_count: countEndpointTemporalWitnesses(scopedObservations, selected, taskContext),
    witnessed_goal_count: join?.goal_satisfaction.filter((g) => g.status === "witnessed").length ?? 0,
    latest_order_key: computeLatestOrderKey(reduction.evidence_synthesis),
    residual_count: residualCount,
    obligation_count: covered.length,
    retention_priority_sum: retentionPrioritySum,
    ...(discovery_bytes === undefined ? {} : { discovery_bytes }),
    slot_count: selected.length,
    interval_union_bytes: intervalBytes,
    access_position_sum: accessSum,
    covered_obligations: covered,
    has_tentative_conflict: reduction.conflicts.some((c) => c.kind === "tentative_merge_conflict")
  };
}

function countEndpointTemporalWitnesses(
  scopedObservations: readonly GroundedObservation[],
  selected: readonly PackCandidatePassage[],
  taskContext: PackTaskContext
): number {
  const goals = taskContext.contract.premise_goals ?? [];
  const endpointGoals = goals.filter((g) => g.endpoint_order === 0 || g.endpoint_order === 1);
  if (endpointGoals.length === 0) return 0;
  const deliveredIntervals = selected.flatMap((item) => item.intervals);
  const defaultWs = inferDefaultWorkspaceId(scopedObservations, taskContext.contract.declared_scope.authorized_inventory_pins);
  const merged = mergeVersionedPhysicalIntervals(deliveredIntervals, defaultWs);
  const coveredObs = scopedObservations.filter((obs) =>
    obs.observation_kind === "instance_mention" && isObservationPhysicallyCovered(obs, merged, defaultWs)
  );
  const coveredIds = new Set(coveredObs.map((obs) => obs.observation_id));
  const equalityEndpoints = new Set<string>();
  for (const edge of taskContext.equality_edges ?? []) {
    if (!isEdgePhysicallyCovered(edge, coveredIds, merged, defaultWs)) continue;
    equalityEndpoints.add(edge.left_observation_id);
    equalityEndpoints.add(edge.right_observation_id);
  }
  const seen = new Set<string>();
  for (const obs of coveredObs) {
    if (!equalityEndpoints.has(obs.observation_id) && !canIndependentlyQualify(obs, taskContext.contract)) continue;
    if (obs.temporal_reading.kind !== "interval" && obs.effective_at_iso === undefined) continue;
    if (!endpointGoals.some((goal) => evaluatePremiseGoalRow(obs, goal, goals).status !== "unwitnessed")) continue;
    seen.add(obs.observation_id);
  }
  return seen.size;
}

export function hasExplicitEndpointOrder(goals: readonly PremiseGoal[] | undefined): boolean {
  return (goals ?? []).some((g) => g.endpoint_order === 0 || g.endpoint_order === 1);
}

export function maxCoverableRetentionPriority(
  current: readonly PackCandidatePassage[], remaining: readonly PackCandidatePassage[],
  remainingSlots: number, priorityByRoot: ReadonlyMap<string, number> | undefined
): number {
  if (priorityByRoot === undefined || priorityByRoot.size === 0) return 0;
  const used = new Set(current.map((c) => c.root_id));
  const extra = new Map<string, number>();
  let total = 0;
  for (const root of used) total += priorityByRoot.get(root) ?? 0;
  for (const { root_id } of remaining) {
    if (!used.has(root_id)) extra.set(root_id, priorityByRoot.get(root_id) ?? 0);
  }
  for (const p of [...extra.values()].filter((p) => p > 0).sort((a, b) => b - a).slice(0, remainingSlots)) total += p;
  return total;
}

export function boundFrozenPackScore(
  current: readonly PackCandidatePassage[], currentScore: PackScore, remaining: readonly PackCandidatePassage[],
  remainingSlots: number, best: PackScore, taskContext: PackTaskContext
): Readonly<{ scalarUb: number; canBeat: boolean }> {
  const goals = taskContext.contract.premise_goals;
  const usedRoots = new Set(current.map((c) => c.root_id));
  const extendable = remaining.filter((c) => !usedRoots.has(c.root_id));
  // All semantic fields are exact. Cost bounds include the current pack, even when it is empty.
  const optimistic = {
    ...currentScore,
    obligation_count: new Set([...currentScore.covered_obligations, ...extendable.flatMap((c) => c.obligation_ids)]).size,
    retention_priority_sum: maxCoverableRetentionPriority(current, extendable, remainingSlots, taskContext.root_retention_priority),
    ...(taskContext.discovery_baseline === undefined || extendable.length === 0 ? {} : {
      discovery_bytes: Number.MAX_SAFE_INTEGER
    }),
    slot_count: current.length + Math.min(remainingSlots, new Set(extendable.map((c) => c.root_id)).size)
  };
  return {
    scalarUb: scalarUtility(currentScore, taskContext),
    canBeat: isStrictlyBetter(optimistic, best, true, taskContext.contract.objective, (goals?.length ?? 0) > 0, hasExplicitEndpointOrder(goals))
  };
}

export function upperGainForCandidate(candidate: PackCandidatePassage, taskContext: PackTaskContext | undefined): number {
  if (taskContext === undefined) return candidate.unlocked_component_ids.length;
  const defaultWs = defaultWorkspaceForContext(taskContext);
  const merged = mergeVersionedPhysicalIntervals(candidate.intervals, defaultWs);
  const mappedIds = taskContext.candidate_observation_ids?.get(candidate.candidate_id);
  const mappedSet = mappedIds === undefined ? undefined : new Set(mappedIds);
  let potential = 0;
  for (const obs of taskContext.observations) {
    if (!canIndependentlyQualify(obs, taskContext.contract)) continue;
    const matches = mappedSet === undefined ? obsSpansOverlapMerged(obs, merged, defaultWs)
      : (mappedSet.has(obs.observation_id) || obsSpansOverlapMerged(obs, merged, defaultWs));
    if (matches) potential += 1;
  }
  for (const eq of taskContext.equality_edges ?? []) {
    if (eq.supporting_spans.some((s) => spanOverlapsMergedIntervals(s, merged, defaultWs))) potential += 1;
  }
  for (const diff of taskContext.difference_edges ?? []) {
    if (diff.supporting_spans.some((s) => spanOverlapsMergedIntervals(s, merged, defaultWs))) potential += 1;
  }
  for (const gc of taskContext.guard_constraints ?? []) {
    if (gc.provenance.kind === "source_witness" && gc.provenance.supporting_spans.some((s) => spanOverlapsMergedIntervals(s, merged, defaultWs))) {
      potential += 1;
    }
  }
  return potential;
}

export function isStrictlyBetter(
  candidate: PackScore,
  incumbent: PackScore,
  hasTaskContext: boolean,
  objective?: TaskObjective,
  hasPremiseGoals = false,
  explicitEndpoints = false
): boolean {
  if (!hasTaskContext) return compareUntypedNavigation(candidate, incumbent);
  if (hasPremiseGoals) {
    if (explicitEndpoints) {
      if (candidate.endpoint_evidence_tier !== incumbent.endpoint_evidence_tier) {
        return candidate.endpoint_evidence_tier > incumbent.endpoint_evidence_tier;
      }
      if (candidate.joined_binding_count !== incumbent.joined_binding_count) {
        return candidate.joined_binding_count > incumbent.joined_binding_count;
      }
      if (candidate.witnessed_goal_count !== incumbent.witnessed_goal_count) {
        return candidate.witnessed_goal_count > incumbent.witnessed_goal_count;
      }
      if (candidate.endpoint_temporal_witness_count !== incumbent.endpoint_temporal_witness_count) {
        return candidate.endpoint_temporal_witness_count > incumbent.endpoint_temporal_witness_count;
      }
    } else {
      if (candidate.joined_binding_count !== incumbent.joined_binding_count) {
        return candidate.joined_binding_count > incumbent.joined_binding_count;
      }
      if (candidate.endpoint_delta_resolved !== incumbent.endpoint_delta_resolved) {
        return candidate.endpoint_delta_resolved > incumbent.endpoint_delta_resolved;
      }
      if (candidate.witnessed_goal_count !== incumbent.witnessed_goal_count) {
        return candidate.witnessed_goal_count > incumbent.witnessed_goal_count;
      }
    }
  }
  if (objective?.kind === "at_least_k") return compareAtLeastK(candidate, incumbent, objective.threshold_k);
  if (objective === undefined || objective.kind === "exact_count") return compareExactCount(candidate, incumbent);
  return compareGeneralObjective(candidate, incumbent, objective.kind === "latest");
}

function compareUntypedNavigation(candidate: PackScore, incumbent: PackScore): boolean {
  if (candidate.unlocked_component_count !== incumbent.unlocked_component_count) {
    return candidate.unlocked_component_count > incumbent.unlocked_component_count;
  }
  if (candidate.obligation_count !== incumbent.obligation_count) return candidate.obligation_count > incumbent.obligation_count;
  if (candidate.unlocked_component_count === 0 && candidate.obligation_count === 0 && candidate.slot_count !== incumbent.slot_count) {
    return candidate.slot_count > incumbent.slot_count;
  }
  if (candidate.access_position_sum !== incumbent.access_position_sum) return candidate.access_position_sum < incumbent.access_position_sum;
  return candidate.interval_union_bytes < incumbent.interval_union_bytes;
}

function compareExactCount(candidate: PackScore, incumbent: PackScore): boolean {
  if (candidate.min_distinct !== incumbent.min_distinct) return candidate.min_distinct > incumbent.min_distinct;
  if (candidate.certified_complete !== incumbent.certified_complete) return candidate.certified_complete;
  if (candidate.scope_closed !== incumbent.scope_closed) return candidate.scope_closed;
  const candEnvelope = candidate.scope_closed ? -candidate.ambiguity_width : candidate.max_distinct;
  const incEnvelope = incumbent.scope_closed ? -incumbent.ambiguity_width : incumbent.max_distinct;
  if (candEnvelope !== incEnvelope) return candEnvelope > incEnvelope;
  if (candidate.temporal_grounded_count !== incumbent.temporal_grounded_count) return candidate.temporal_grounded_count > incumbent.temporal_grounded_count;
  if (candidate.residual_count !== incumbent.residual_count) return candidate.residual_count < incumbent.residual_count;
  if (candidate.obligation_count !== incumbent.obligation_count) return candidate.obligation_count > incumbent.obligation_count;
  if (candidate.latest_order_key !== incumbent.latest_order_key) return candidate.latest_order_key > incumbent.latest_order_key;
  if ((candidate.discovery_bytes ?? 0) !== (incumbent.discovery_bytes ?? 0)) return (candidate.discovery_bytes ?? 0) > (incumbent.discovery_bytes ?? 0);
  if (candidate.retention_priority_sum !== incumbent.retention_priority_sum) {
    return candidate.retention_priority_sum > incumbent.retention_priority_sum;
  }
  if (candidate.max_distinct === 0 && candidate.obligation_count === 0 && candidate.slot_count !== incumbent.slot_count) {
    return candidate.slot_count > incumbent.slot_count;
  }
  if (candidate.access_position_sum !== incumbent.access_position_sum) return candidate.access_position_sum < incumbent.access_position_sum;
  return candidate.interval_union_bytes < incumbent.interval_union_bytes;
}

function compareAtLeastK(candidate: PackScore, incumbent: PackScore, thresholdK: number): boolean {
  const candCapped = Math.min(candidate.min_distinct, thresholdK);
  const incCapped = Math.min(incumbent.min_distinct, thresholdK);
  if (candCapped !== incCapped) return candCapped > incCapped;
  if (candidate.certified_complete !== incumbent.certified_complete) return candidate.certified_complete;
  if (candCapped < thresholdK) {
    if (candidate.scope_closed !== incumbent.scope_closed) return candidate.scope_closed;
    if (!candidate.scope_closed) {
      const candUpper = Math.min(candidate.max_distinct, thresholdK);
      const incUpper = Math.min(incumbent.max_distinct, thresholdK);
      if (candUpper !== incUpper) return candUpper > incUpper;
    }
  }
  if (candidate.obligation_count !== incumbent.obligation_count) return candidate.obligation_count > incumbent.obligation_count;
  if (candidate.latest_order_key !== incumbent.latest_order_key) return candidate.latest_order_key > incumbent.latest_order_key;
  if ((candidate.discovery_bytes ?? 0) !== (incumbent.discovery_bytes ?? 0)) return (candidate.discovery_bytes ?? 0) > (incumbent.discovery_bytes ?? 0);
  if (candidate.retention_priority_sum !== incumbent.retention_priority_sum) {
    return candidate.retention_priority_sum > incumbent.retention_priority_sum;
  }
  if (candCapped === 0 && candidate.obligation_count === 0 && candidate.slot_count !== incumbent.slot_count) {
    return candidate.slot_count > incumbent.slot_count;
  }
  if (candidate.access_position_sum !== incumbent.access_position_sum) return candidate.access_position_sum < incumbent.access_position_sum;
  return candidate.interval_union_bytes < incumbent.interval_union_bytes;
}

function compareGeneralObjective(candidate: PackScore, incumbent: PackScore, isLatest: boolean): boolean {
  if (candidate.min_distinct !== incumbent.min_distinct) return candidate.min_distinct > incumbent.min_distinct;
  if (candidate.certified_complete !== incumbent.certified_complete) return candidate.certified_complete;
  if (isLatest && candidate.latest_support !== incumbent.latest_support) return candidate.latest_support > incumbent.latest_support;
  if (candidate.scope_closed !== incumbent.scope_closed) return candidate.scope_closed;
  if (candidate.scope_closed) {
    const candUncertainty = candidate.ambiguity_width + candidate.residual_count;
    const incUncertainty = incumbent.ambiguity_width + incumbent.residual_count;
    if (candUncertainty !== incUncertainty) return candUncertainty < incUncertainty;
  } else {
    if (candidate.max_distinct !== incumbent.max_distinct) return candidate.max_distinct > incumbent.max_distinct;
    if (candidate.temporal_grounded_count !== incumbent.temporal_grounded_count) return candidate.temporal_grounded_count > incumbent.temporal_grounded_count;
    if (candidate.residual_count !== incumbent.residual_count) return candidate.residual_count < incumbent.residual_count;
  }
  if (candidate.obligation_count !== incumbent.obligation_count) return candidate.obligation_count > incumbent.obligation_count;
  if (candidate.latest_order_key !== incumbent.latest_order_key) return candidate.latest_order_key > incumbent.latest_order_key;
  if ((candidate.discovery_bytes ?? 0) !== (incumbent.discovery_bytes ?? 0)) return (candidate.discovery_bytes ?? 0) > (incumbent.discovery_bytes ?? 0);
  if (candidate.retention_priority_sum !== incumbent.retention_priority_sum) {
    return candidate.retention_priority_sum > incumbent.retention_priority_sum;
  }
  if (candidate.min_distinct === 0 && candidate.obligation_count === 0 && candidate.slot_count !== incumbent.slot_count) {
    return candidate.slot_count > incumbent.slot_count;
  }
  if (candidate.access_position_sum !== incumbent.access_position_sum) return candidate.access_position_sum < incumbent.access_position_sum;
  return candidate.interval_union_bytes < incumbent.interval_union_bytes;
}
