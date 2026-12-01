import {
  observationInstantOrderKey,
  type IssuedSpanEntry,
  type PackCandidatePassage,
  type SourceSemanticResourceLedger,
  type TaskEvidenceReduction,
  type TaskObjective
} from "@do-soul/alaya-protocol";
import { canIndependentlyQualify } from "./mention-component-contraction.js";
import {
  computeVersionedIntervalUnionBytes,
  inferDefaultWorkspaceId,
  mergeVersionedPhysicalIntervals,
  spanOverlapsMergedIntervals,
  type MergedVersionedIntervalMap
} from "./physical-interval-coverage.js";
import { reduceTaskEvidenceWithGrounding } from "./task-evidence-reducer.js";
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
  witnessed_goal_count: number;
  latest_order_key: string;
  residual_count: number;
  obligation_count: number;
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

export function obsSpansOverlapMerged(
  obs: PackTaskContext["observations"][number],
  merged: MergedVersionedIntervalMap,
  defaultWorkspaceId = ""
): boolean {
  const ws = obs.workspace_id || defaultWorkspaceId;
  const spans: IssuedSpanEntry[] = [
    obs.mention_span,
    ...obs.supporting_spans,
    ...(obs.temporal_reading.kind === "interval" ? [obs.temporal_reading.time_span] : [])
  ];
  return spans.some((span) => spanOverlapsMergedIntervals(span, merged, ws));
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
    latest_support: 0, joined_binding_count: 0, endpoint_delta_resolved: 0, witnessed_goal_count: 0, latest_order_key: "",
    residual_count: hasTaskContext ? 1 : 0, obligation_count: 0,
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
  meter?: SourceSemanticResourceLedger
): PackScore | null {
  const obligations = new Set<string>();
  let accessSum = 0;
  for (const item of selected) {
    accessSum += item.access_position;
    for (const ob of item.obligation_ids) obligations.add(ob);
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
  const { reduction, temporal_grounded_count } = reduceTaskEvidenceWithGrounding({
    contract: taskContext.contract,
    observations: scopedObservations,
    equality_edges: taskContext.equality_edges ?? [],
    difference_edges: taskContext.difference_edges ?? [],
    guard_constraints: taskContext.guard_constraints ?? [],
    ...(taskContext.scope_certificate === undefined ? {} : { scope_certificate: taskContext.scope_certificate }),
    delivered_intervals: selected.flatMap((item) => item.intervals),
    ...(meter === undefined ? {} : { meter })
  });
  if (reduction.semantic_status === "model_conflict") return null;
  const res = reduction.qualification_residual;
  const residualCount = res.unknown_subject_ids.length + res.unknown_category_ids.length +
    res.ambiguous_or_undated_temporal_ids.length + res.unknown_realization_ids.length +
    res.latest_tie_observation_ids.length + (res.unread_overwrite_risk ? 1 : 0);
  const latestSupport = taskContext.contract.objective.kind === "latest" &&
    reduction.observed_count_bounds.min > 0 && res.ambiguous_or_undated_temporal_ids.length === 0 &&
    res.latest_tie_observation_ids.length === 0 ? 1 : 0;
  const join = reduction.evidence_synthesis.relational_join;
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
    witnessed_goal_count: join?.goal_satisfaction.filter((g) => g.status === "witnessed").length ?? 0,
    latest_order_key: computeLatestOrderKey(reduction.evidence_synthesis),
    residual_count: residualCount,
    obligation_count: covered.length,
    slot_count: selected.length,
    interval_union_bytes: intervalBytes,
    access_position_sum: accessSum,
    covered_obligations: covered,
    has_tentative_conflict: reduction.conflicts.some((c) => c.kind === "tentative_merge_conflict")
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
  hasPremiseGoals = false
): boolean {
  if (!hasTaskContext) return compareUntypedNavigation(candidate, incumbent);
  if (hasPremiseGoals) {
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
  if (candidate.max_distinct === 0 && candidate.obligation_count === 0 && candidate.slot_count !== incumbent.slot_count) {
    return candidate.slot_count > incumbent.slot_count;
  }
  if (candidate.latest_order_key !== incumbent.latest_order_key) return candidate.latest_order_key > incumbent.latest_order_key;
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
  if (candCapped === 0 && candidate.obligation_count === 0 && candidate.slot_count !== incumbent.slot_count) {
    return candidate.slot_count > incumbent.slot_count;
  }
  if (candidate.latest_order_key !== incumbent.latest_order_key) return candidate.latest_order_key > incumbent.latest_order_key;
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
  if (candidate.min_distinct === 0 && candidate.obligation_count === 0 && candidate.slot_count !== incumbent.slot_count) {
    return candidate.slot_count > incumbent.slot_count;
  }
  if (candidate.latest_order_key !== incumbent.latest_order_key) return candidate.latest_order_key > incumbent.latest_order_key;
  if (candidate.access_position_sum !== incumbent.access_position_sum) return candidate.access_position_sum < incumbent.access_position_sum;
  return candidate.interval_union_bytes < incumbent.interval_union_bytes;
}
