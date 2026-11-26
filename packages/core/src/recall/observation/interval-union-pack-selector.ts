import {
  PackCandidatePassageSchema,
  SourceSemanticResourceExhausted,
  type GroundedDifferenceEdge,
  type GroundedEqualityEdge,
  type GroundedObservation,
  type GuardConstraint,
  type IssuedSpanEntry,
  type PackCandidatePassage,
  type PackSelectionResult,
  type ScopeCertificate,
  type SourceSemanticResourceLedger,
  type TaskContract,
  type TaskObjective
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import {
  isObservationPhysicallyCovered,
  isSpanPhysicallyCovered,
  mergeVersionedPhysicalIntervals,
  spanOverlapsMergedIntervals,
  type MergedVersionedIntervalMap
} from "./physical-interval-coverage.js";
import { reduceTaskEvidence } from "./task-evidence-reducer.js";

export type PackTaskContext = Readonly<{
  contract: TaskContract;
  observations: readonly GroundedObservation[];
  equality_edges?: readonly GroundedEqualityEdge[];
  difference_edges?: readonly GroundedDifferenceEdge[];
  guard_constraints?: readonly GuardConstraint[];
  scope_certificate?: ScopeCertificate;
  candidate_observation_ids?: ReadonlyMap<string, readonly string[]>;
}>;

export type SelectIntervalUnionPackInput = Readonly<{
  candidates: readonly PackCandidatePassage[];
  max_slots: number;
  max_source_bytes: number;
  incumbent_candidate_ids?: readonly string[];
  task_context?: PackTaskContext;
  meter: SourceSemanticResourceLedger;
}>;

type PackScore = Readonly<{
  certified_complete: boolean;
  unlocked_component_count: number;
  min_distinct: number;
  max_distinct: number;
  ambiguity_width: number;
  latest_support: number;
  residual_count: number;
  obligation_count: number;
  slot_count: number;
  interval_union_bytes: number;
  access_position_sum: number;
  covered_obligations: readonly string[];
}>;

/** Computes exact union byte size over version-consistent physical intervals plus candidate framing bytes. */
export function computeVersionedIntervalUnionBytes(selected: readonly PackCandidatePassage[]): number {
  let framing = 0;
  const intervals = [];
  for (const candidate of selected) {
    framing += candidate.framing_bytes ?? 0;
    intervals.push(...candidate.intervals);
  }
  const merged = mergeVersionedPhysicalIntervals(intervals);
  let intervalBytes = 0;
  for (const ranges of merged.values()) {
    for (const range of ranges) intervalBytes += range.end_byte - range.start_byte;
  }
  return intervalBytes + framing;
}

/** Bounded Algorithm D branch-and-bound joint selector over interval-union packs with TaskContract objective. */
export function selectJointIntervalUnionPack(input: SelectIntervalUnionPackInput): PackSelectionResult {
  const candidates = input.candidates.map((c) => PackCandidatePassageSchema.parse(c));
  const byId = indexCandidates(candidates);
  const incumbent = resolveIncumbent(input.incumbent_candidate_ids, byId, input.max_slots, input.max_source_bytes);
  let bestSelected: PackCandidatePassage[] = incumbent;
  let bestScore: PackScore | null = incumbent.length === 0 ? emptyPackScore() : null;
  let nodesVisited = 0;
  let exhausted = false;

  try {
    input.meter.retain(candidates, "interval-union pack candidates");
    input.meter.charge(1, 64, "interval-union pack admission");
    if (incumbent.length > 0) {
      const incumbentScore = evaluatePack(incumbent, input.task_context, undefined, input.meter);
      if (incumbentScore === null) throw new CoreError("VALIDATION", "incumbent pack contains conflicting observation evidence");
      bestScore = incumbentScore;
    }

    const potentialByCandidate = new Map<string, number>();
    for (const candidate of candidates) {
      potentialByCandidate.set(candidate.candidate_id, upperGainForCandidate(candidate, input.task_context));
    }
    const ordered = [...candidates].sort(
      (a, b) => (potentialByCandidate.get(b.candidate_id)! - potentialByCandidate.get(a.candidate_id)!)
        || a.access_position - b.access_position
    );
    const objective = input.task_context?.contract.objective;

    const search = (index: number, current: PackCandidatePassage[], usedRoots: Set<string>): void => {
      nodesVisited += 1;
      input.meter.charge(1, 32, "algorithm-d branch node");
      if (current.length > 0) {
        const bytes = computeVersionedIntervalUnionBytes(current);
        if (bytes > input.max_source_bytes) return;
        const score = evaluatePack(current, input.task_context, bytes, input.meter);
        if (score !== null && isStrictlyBetter(score, bestScore, input.task_context !== undefined, objective)) {
          bestSelected = [...current];
          bestScore = score;
        }
      }
      if (current.length >= input.max_slots || index >= ordered.length) return;
      if (!canBeatBest(current, ordered, index, input.max_slots, bestScore, input.task_context, potentialByCandidate, input.meter)) {
        return;
      }
      const candidate = ordered[index]!;
      if (!usedRoots.has(candidate.root_id)) {
        usedRoots.add(candidate.root_id);
        current.push(candidate);
        search(index + 1, current, usedRoots);
        current.pop();
        usedRoots.delete(candidate.root_id);
      }
      search(index + 1, current, usedRoots);
    };

    search(0, [], new Set());
  } catch (error) {
    if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
    if (bestSelected.length > 0 && bestScore === null) throw error;
    exhausted = true;
  }

  const finalScore = bestScore ?? emptyPackScore();
  return {
    status: exhausted ? "incumbent_retained_on_exhaustion" : "optimal",
    selected_candidate_ids: bestSelected.map((c) => c.candidate_id),
    selected_roots: [...new Set(bestSelected.map((c) => c.root_id))],
    total_slots: bestSelected.length,
    total_interval_union_bytes: finalScore.interval_union_bytes,
    covered_obligations: finalScore.covered_obligations,
    unlocked_component_count: finalScore.unlocked_component_count,
    certified_min_distinct: finalScore.min_distinct,
    certified_max_distinct: finalScore.max_distinct,
    search_nodes_visited: nodesVisited,
    used_incumbent_fallback: exhausted
  };
}

function indexCandidates(candidates: readonly PackCandidatePassage[]): Map<string, PackCandidatePassage> {
  const byId = new Map<string, PackCandidatePassage>();
  for (const candidate of candidates) {
    if (byId.has(candidate.candidate_id)) throw new CoreError("VALIDATION", `duplicate pack candidate_id ${candidate.candidate_id}`);
    byId.set(candidate.candidate_id, candidate);
  }
  return byId;
}

function emptyPackScore(): PackScore {
  return {
    certified_complete: false, unlocked_component_count: 0, min_distinct: 0, max_distinct: 0,
    ambiguity_width: 0, latest_support: 0, residual_count: 0, obligation_count: 0,
    slot_count: 0, interval_union_bytes: 0, access_position_sum: 0, covered_obligations: []
  };
}

function resolveIncumbent(
  incumbentIds: readonly string[] | undefined,
  byId: ReadonlyMap<string, PackCandidatePassage>,
  maxSlots: number,
  maxSourceBytes: number
): PackCandidatePassage[] {
  if (incumbentIds === undefined || incumbentIds.length === 0) return [];
  const resolved = incumbentIds.map((id) => {
    const item = byId.get(id);
    if (item === undefined) throw new CoreError("NOT_FOUND", `incumbent candidate ${id} is absent`);
    return item;
  });
  if (resolved.length > maxSlots || new Set(resolved.map((c) => c.root_id)).size !== resolved.length) {
    throw new CoreError("VALIDATION", "incumbent exceeds slot limit or repeats a source root");
  }
  if (computeVersionedIntervalUnionBytes(resolved) > maxSourceBytes) {
    throw new CoreError("VALIDATION", "incumbent exceeds max_source_bytes");
  }
  return resolved;
}

function evaluatePack(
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
      certified_complete: false, unlocked_component_count: unlockedCount, min_distinct: 0, max_distinct: 0,
      ambiguity_width: 0, latest_support: 0, residual_count: 0, obligation_count: covered.length,
      slot_count: selected.length, interval_union_bytes: intervalBytes, access_position_sum: accessSum, covered_obligations: covered
    };
  }
  const allowedIds = taskContext.candidate_observation_ids === undefined ? null
    : new Set(selected.flatMap((item) => taskContext.candidate_observation_ids!.get(item.candidate_id) ?? []));
  const scopedObservations = allowedIds === null ? taskContext.observations
    : taskContext.observations.filter((o) => allowedIds.has(o.observation_id));
  const reduction = reduceTaskEvidence({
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
  return {
    certified_complete: reduction.semantic_status === "certified_complete",
    unlocked_component_count: unlockedCount,
    min_distinct: reduction.observed_count_bounds.min,
    max_distinct: reduction.observed_count_bounds.max,
    ambiguity_width: reduction.observed_count_bounds.max - reduction.observed_count_bounds.min,
    latest_support: latestSupport,
    residual_count: residualCount,
    obligation_count: covered.length,
    slot_count: selected.length,
    interval_union_bytes: intervalBytes,
    access_position_sum: accessSum,
    covered_obligations: covered
  };
}

function upperGainForCandidate(candidate: PackCandidatePassage, taskContext: PackTaskContext | undefined): number {
  if (taskContext === undefined) return candidate.unlocked_component_ids.length;
  const merged = mergeVersionedPhysicalIntervals(candidate.intervals);
  const mappedIds = taskContext.candidate_observation_ids?.get(candidate.candidate_id);
  const mappedSet = mappedIds === undefined ? undefined : new Set(mappedIds);
  let potential = 0;
  for (const obs of taskContext.observations) {
    if (obs.observation_kind !== "instance_mention") continue;
    const matches = mappedSet === undefined
      ? obsSpansOverlapMerged(obs, merged)
      : (mappedSet.has(obs.observation_id) || obsSpansOverlapMerged(obs, merged));
    if (matches) potential += 1;
  }
  for (const eq of taskContext.equality_edges ?? []) {
    if (eq.supporting_spans.some((s) => spanOverlapsMergedIntervals(s, merged))) potential += 1;
  }
  for (const diff of taskContext.difference_edges ?? []) {
    if (diff.supporting_spans.some((s) => spanOverlapsMergedIntervals(s, merged))) potential += 1;
  }
  for (const gc of taskContext.guard_constraints ?? []) {
    if (gc.provenance.kind === "source_witness" && gc.provenance.supporting_spans.some((s) => spanOverlapsMergedIntervals(s, merged))) {
      potential += 1;
    }
  }
  return potential;
}

function obsSpansOverlapMerged(obs: GroundedObservation, merged: MergedVersionedIntervalMap): boolean {
  const spans: IssuedSpanEntry[] = [
    obs.mention_span, ...obs.supporting_spans,
    ...(obs.temporal_reading.kind === "interval" ? [obs.temporal_reading.time_span] : [])
  ];
  return spans.some((span) => spanOverlapsMergedIntervals(span, merged));
}

function canBeatBest(
  current: readonly PackCandidatePassage[],
  ordered: readonly PackCandidatePassage[],
  startIndex: number,
  maxSlots: number,
  best: PackScore | null,
  taskContext: PackTaskContext | undefined,
  potentialByCandidate: ReadonlyMap<string, number>,
  meter?: SourceSemanticResourceLedger
): boolean {
  if (best === null) return true;
  const remainingSlots = maxSlots - current.length;
  if (remainingSlots <= 0) return false;
  const currentBytes = computeVersionedIntervalUnionBytes(current);
  const currentScore = evaluatePack(current, taskContext, currentBytes, meter);
  const remaining = ordered.slice(startIndex);
  const unionObligations = new Set(current.flatMap((c) => c.obligation_ids));
  for (const item of remaining) for (const ob of item.obligation_ids) unionObligations.add(ob);

  if (taskContext === undefined) {
    const topGains = remaining.map((c) => potentialByCandidate.get(c.candidate_id) ?? 0).sort((a, b) => b - a);
    const maxUnlocked = (currentScore === null ? 0 : currentScore.unlocked_component_count) + topGains.slice(0, remainingSlots).reduce((s, v) => s + v, 0);
    if (maxUnlocked < best.unlocked_component_count) return false;
    return maxUnlocked > best.unlocked_component_count || unionObligations.size >= best.obligation_count;
  }

  const baseMin = currentScore === null ? 0 : currentScore.min_distinct;
  const maxPossibleMin = computeMaxPossibleMin(current, remaining, remainingSlots, baseMin, taskContext);
  const minExtBytes = current.length > 0 ? currentBytes : Math.min(...remaining.map((c) => computeVersionedIntervalUnionBytes([c])));
  const minExtAccess = current.length > 0 ? current.reduce((s, c) => s + c.access_position, 0) : Math.min(...remaining.map((c) => c.access_position));
  return canReachBetterScore(taskContext, best, maxPossibleMin, unionObligations.size, minExtBytes, minExtAccess);
}

function computeMaxPossibleMin(
  current: readonly PackCandidatePassage[],
  remaining: readonly PackCandidatePassage[],
  remainingSlots: number,
  baseMin: number,
  taskContext: PackTaskContext
): number {
  const currentMerged = mergeVersionedPhysicalIntervals(current.flatMap((c) => c.intervals));
  const unionReachable = [...current, ...remaining];
  const unionMerged = mergeVersionedPhysicalIntervals(unionReachable.flatMap((c) => c.intervals));
  const allowedIds = taskContext.candidate_observation_ids === undefined
    ? null
    : new Set(unionReachable.flatMap((c) => taskContext.candidate_observation_ids!.get(c.candidate_id) ?? []));
  const coverableObs = taskContext.observations.filter(
    (o) => o.observation_kind === "instance_mention" && (allowedIds === null || allowedIds.has(o.observation_id)) && isObservationPhysicallyCovered(o, unionMerged)
  );
  const coverableIds = new Set(coverableObs.map((o) => o.observation_id));
  const allSpansCovered = (spans: readonly IssuedSpanEntry[], merged: MergedVersionedIntervalMap): boolean =>
    spans.every((s) => isSpanPhysicallyCovered(s, merged));
  const currentAllowedIds = taskContext.candidate_observation_ids === undefined
    ? null
    : new Set(current.flatMap((c) => taskContext.candidate_observation_ids!.get(c.candidate_id) ?? []));
  const isCurrentlyVisible = (o: GroundedObservation): boolean =>
    (currentAllowedIds === null || currentAllowedIds.has(o.observation_id)) && isObservationPhysicallyCovered(o, currentMerged);
  const newlyCoverable = coverableObs.filter((o) => !isCurrentlyVisible(o));
  const newObsIds = new Set(newlyCoverable.map((o) => o.observation_id));

  const hasNewEdgeOrGuard =
    (taskContext.equality_edges ?? []).some((e) => coverableIds.has(e.left_observation_id) && coverableIds.has(e.right_observation_id) &&
      allSpansCovered(e.supporting_spans, unionMerged) && !allSpansCovered(e.supporting_spans, currentMerged)) ||
    (taskContext.difference_edges ?? []).some((d) => coverableIds.has(d.left_observation_id) && coverableIds.has(d.right_observation_id) &&
      allSpansCovered(d.supporting_spans, unionMerged) && !allSpansCovered(d.supporting_spans, currentMerged)) ||
    (taskContext.guard_constraints ?? []).some((g) => g.provenance.kind === "source_witness" &&
      allSpansCovered(g.provenance.supporting_spans, unionMerged) && !allSpansCovered(g.provenance.supporting_spans, currentMerged)) ||
    [...(taskContext.equality_edges ?? []), ...(taskContext.difference_edges ?? [])].some(
      (edge) => newObsIds.has(edge.left_observation_id) || newObsIds.has(edge.right_observation_id)
    );
  if (hasNewEdgeOrGuard) return coverableObs.length;

  const overlapGains = remaining.map((c) => {
    const cMerged = mergeVersionedPhysicalIntervals(c.intervals);
    if (taskContext.candidate_observation_ids === undefined) {
      return newlyCoverable.filter((o) => obsSpansOverlapMerged(o, cMerged)).length;
    }
    const mappedSet = new Set(taskContext.candidate_observation_ids.get(c.candidate_id) ?? []);
    return newlyCoverable.filter((o) => mappedSet.has(o.observation_id) || obsSpansOverlapMerged(o, cMerged)).length;
  }).sort((a, b) => b - a);
  return Math.min(coverableObs.length, baseMin + overlapGains.slice(0, remainingSlots).reduce((s, v) => s + v, 0));
}

function canReachBetterScore(
  taskContext: PackTaskContext, best: PackScore, maxPossibleMin: number,
  maxObligations: number, minExtBytes: number, minExtAccess: number
): boolean {
  const objective = taskContext.contract.objective;
  if (objective.kind === "at_least_k") {
    const bestCap = Math.min(best.min_distinct, objective.threshold_k);
    const maxCap = Math.min(maxPossibleMin, objective.threshold_k);
    if (maxCap < bestCap) return false;
    if (maxCap > bestCap) return true;
    if (maxObligations < best.obligation_count) return false;
    if (maxObligations > best.obligation_count || bestCap === 0) return true;
    return minExtBytes < best.interval_union_bytes || (minExtBytes === best.interval_union_bytes && minExtAccess < best.access_position_sum);
  }
  if (objective.kind === "latest" && best.latest_support === 0) return true;
  if (taskContext.scope_certificate?.status === "exhausted_under_contract" && !best.certified_complete) return true;
  if (maxPossibleMin < best.min_distinct) return false;
  if (maxPossibleMin > best.min_distinct) return true;
  const uncertaintyLeft = objective.kind === "exact_count" ? best.ambiguity_width : best.ambiguity_width + best.residual_count;
  if (uncertaintyLeft > 0 || !best.certified_complete && taskContext.scope_certificate?.status === "exhausted_under_contract") return true;
  if (maxObligations < best.obligation_count) return false;
  if (maxObligations > best.obligation_count || (best.min_distinct === 0 && best.obligation_count === 0)) return true;
  if (objective.kind === "exact_count") {
    return minExtAccess < best.access_position_sum || (minExtAccess === best.access_position_sum && minExtBytes < best.interval_union_bytes);
  }
  return minExtBytes < best.interval_union_bytes || (minExtBytes === best.interval_union_bytes && minExtAccess < best.access_position_sum);
}

function isStrictlyBetter(candidate: PackScore, incumbent: PackScore | null, hasTaskContext: boolean, objective?: TaskObjective): boolean {
  if (incumbent === null) return true;
  if (!hasTaskContext) return compareUntypedNavigation(candidate, incumbent);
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
  if (candidate.certified_complete !== incumbent.certified_complete) return candidate.certified_complete;
  if (candidate.min_distinct !== incumbent.min_distinct) return candidate.min_distinct > incumbent.min_distinct;
  if (candidate.ambiguity_width !== incumbent.ambiguity_width) return candidate.ambiguity_width < incumbent.ambiguity_width;
  if (candidate.obligation_count !== incumbent.obligation_count) return candidate.obligation_count > incumbent.obligation_count;
  if (candidate.min_distinct === 0 && incumbent.min_distinct === 0 && candidate.max_distinct === 0 && incumbent.max_distinct === 0 &&
    candidate.obligation_count === 0 && incumbent.obligation_count === 0 && candidate.slot_count !== incumbent.slot_count) {
    return candidate.slot_count > incumbent.slot_count;
  }
  if (candidate.access_position_sum !== incumbent.access_position_sum) return candidate.access_position_sum < incumbent.access_position_sum;
  return candidate.interval_union_bytes < incumbent.interval_union_bytes;
}

function compareAtLeastK(candidate: PackScore, incumbent: PackScore, thresholdK: number): boolean {
  const candCapped = Math.min(candidate.min_distinct, thresholdK);
  const incCapped = Math.min(incumbent.min_distinct, thresholdK);
  if (candCapped !== incCapped) return candCapped > incCapped;
  if (candidate.obligation_count !== incumbent.obligation_count) return candidate.obligation_count > incumbent.obligation_count;
  if (candCapped === 0 && candidate.obligation_count === 0 && candidate.slot_count !== incumbent.slot_count) {
    return candidate.slot_count > incumbent.slot_count;
  }
  if (candidate.interval_union_bytes !== incumbent.interval_union_bytes) return candidate.interval_union_bytes < incumbent.interval_union_bytes;
  return candidate.access_position_sum < incumbent.access_position_sum;
}

function compareGeneralObjective(candidate: PackScore, incumbent: PackScore, isLatest: boolean): boolean {
  if (candidate.certified_complete !== incumbent.certified_complete) return candidate.certified_complete;
  if (isLatest && candidate.latest_support !== incumbent.latest_support) return candidate.latest_support > incumbent.latest_support;
  if (candidate.min_distinct !== incumbent.min_distinct) return candidate.min_distinct > incumbent.min_distinct;
  const candUncertainty = candidate.ambiguity_width + candidate.residual_count;
  const incUncertainty = incumbent.ambiguity_width + incumbent.residual_count;
  if (candUncertainty !== incUncertainty) return candUncertainty < incUncertainty;
  if (candidate.obligation_count !== incumbent.obligation_count) return candidate.obligation_count > incumbent.obligation_count;
  if (candidate.min_distinct === 0 && incumbent.min_distinct === 0 && candidate.obligation_count === 0 &&
    incumbent.obligation_count === 0 && candidate.slot_count !== incumbent.slot_count) {
    return candidate.slot_count > incumbent.slot_count;
  }
  if (candidate.interval_union_bytes !== incumbent.interval_union_bytes) return candidate.interval_union_bytes < incumbent.interval_union_bytes;
  return candidate.access_position_sum < incumbent.access_position_sum;
}
