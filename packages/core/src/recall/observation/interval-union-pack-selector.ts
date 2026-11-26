import {
  PackCandidatePassageSchema,
  SourceSemanticResourceExhausted,
  type GroundedDifferenceEdge,
  type GroundedEqualityEdge,
  type GroundedObservation,
  type GuardConstraint,
  type HostSpanCatalog,
  type PackAnytimeBounds,
  type PackCandidatePassage,
  type PackSelectionResult,
  type ScopeCertificate,
  type SourceExposureDescriptor,
  type SourceSemanticResourceLedger,
  type TaskContract,
  type TaskObjective
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import { canIndependentlyQualify } from "./mention-component-contraction.js";
import {
  allowsSharedDominance,
  buildSharedSignatureAndPrivCost,
  buildSuffixInteractionIndex,
  defaultWorkspaceForContext,
  evaluateSubtreeBound,
  isDominatedByBucket,
  obsSpansOverlapMerged,
  scalarUtility,
  type DominanceEntry,
  type PackScore
} from "./pack-frontier-dominance.js";
import {
  mergeVersionedPhysicalIntervals, projectPackCandidatesWithExposures, spanOverlapsMergedIntervals
} from "./physical-interval-coverage.js";
import { reduceTaskEvidenceWithGrounding } from "./task-evidence-reducer.js";

export type PackTaskContext = Readonly<{
  contract: TaskContract;
  observations: readonly GroundedObservation[];
  equality_edges?: readonly GroundedEqualityEdge[];
  difference_edges?: readonly GroundedDifferenceEdge[];
  guard_constraints?: readonly GuardConstraint[];
  scope_certificate?: ScopeCertificate;
  candidate_observation_ids?: ReadonlyMap<string, readonly string[]>;
  exposures?: readonly SourceExposureDescriptor[]; catalogs?: readonly HostSpanCatalog[];
  max_window_bytes?: number; max_windows_per_exposure?: number; window_header_cost?: number;
}>;

export type SelectIntervalUnionPackInput = Readonly<{
  candidates: readonly PackCandidatePassage[];
  max_slots: number;
  max_source_bytes: number;
  incumbent_candidate_ids?: readonly string[];
  task_context?: PackTaskContext;
  meter: SourceSemanticResourceLedger;
  fit_pack?: (selected: readonly PackCandidatePassage[], meter: SourceSemanticResourceLedger) => boolean;
  cancelled?: () => boolean;
}>;

type FrontierFrame = Readonly<{
  index: number;
  current: readonly PackCandidatePassage[];
  usedRoots: ReadonlySet<string>;
  scalarUb: number;
}>;

/** Computes exact union byte size over version-consistent physical intervals plus candidate framing bytes. */
export function computeVersionedIntervalUnionBytes(selected: readonly PackCandidatePassage[], defaultWorkspaceId = ""): number {
  let framing = 0;
  const intervals = [];
  for (const candidate of selected) {
    framing += candidate.framing_bytes ?? 0;
    intervals.push(...candidate.intervals);
  }
  const merged = mergeVersionedPhysicalIntervals(intervals, defaultWorkspaceId);
  let intervalBytes = 0;
  for (const ranges of merged.values()) {
    for (const range of ranges) intervalBytes += range.end_byte - range.start_byte;
  }
  return intervalBytes + framing;
}

/** Bounded Algorithm D branch-and-bound joint selector with shared-source dominance & anytime L <= OPT <= U bounds. */
export function selectJointIntervalUnionPack(input: SelectIntervalUnionPackInput): PackSelectionResult {
  const parsed = input.candidates.map((c) => PackCandidatePassageSchema.parse(c));
  const ctx = input.task_context;
  // Theorem 6(1): project exposure windows before joint interval-union search.
  const projected = ctx?.exposures !== undefined && ctx.exposures.length > 0
    ? projectPackCandidatesWithExposures(parsed, ctx, input.max_source_bytes)
    : undefined;
  const candidates = projected?.candidates ?? parsed;
  const byId = indexCandidates(candidates);
  const incumbent = resolveIncumbent(input.incumbent_candidate_ids, byId, input.max_slots, input.max_source_bytes);
  let bestSelected: PackCandidatePassage[] = [];
  let emptyScore: PackScore | null = emptyPackScore(input.task_context !== undefined);
  let bestScore: PackScore = emptyScore;
  let nodesVisited = 0;
  let prunedByUpperBound = 0;
  let prunedBySharedDominance = 0;
  let exhausted = false;
  let wasCancelled = false;
  const stack: FrontierFrame[] = [];

  const potentialByCandidate = new Map<string, number>();
  for (const candidate of candidates) {
    potentialByCandidate.set(candidate.candidate_id, upperGainForCandidate(candidate, input.task_context));
  }
  const ordered = [...candidates].sort(
    (a, b) => (potentialByCandidate.get(b.candidate_id)! - potentialByCandidate.get(a.candidate_id)!)
      || a.access_position - b.access_position
  );
  const suffixIndex = input.fit_pack === undefined && allowsSharedDominance(input.task_context)
    ? buildSuffixInteractionIndex(ordered, input.task_context)
    : undefined;
  const dominanceBuckets = new Map<string, DominanceEntry[]>();
  const objective = input.task_context?.contract.objective;
  const rootBound = evaluateSubtreeBound({
    current: [], currentScore: emptyScore, currentBytes: 0, ordered, startIndex: 0,
    maxSlots: input.max_slots, best: null, taskContext: input.task_context, potentialByCandidate
  });
  stack.push({ index: 0, current: [], usedRoots: new Set(), scalarUb: rootBound.scalarUb });

  const paidFitCache = new Map<string, boolean>();
  const paidFit = (pack: readonly PackCandidatePassage[]): boolean => {
    if (input.fit_pack === undefined) return true;
    const key = JSON.stringify(pack.map((c) => c.candidate_id));
    const cached = paidFitCache.get(key);
    if (cached !== undefined) return cached;
    const fits = input.fit_pack(pack, input.meter);
    paidFitCache.set(key, fits);
    return fits;
  };

  try {
    input.meter.retain(candidates, "interval-union pack candidates");
    input.meter.charge(1, 64, "interval-union pack admission");
    if (input.task_context !== undefined) {
      emptyScore = evaluatePack([], input.task_context, 0, input.meter);
      if (emptyScore !== null) bestScore = emptyScore;
    }
    if (incumbent.length > 0) {
      const init = verifyIncumbentPrefixes({
        incumbent, paidFit, taskContext: input.task_context, meter: input.meter
      });
      if (init.score !== null && (emptyScore === null || isStrictlyBetter(init.score, bestScore, input.task_context !== undefined, objective))) {
        bestSelected = init.selected;
        bestScore = init.score;
      }
      exhausted = init.exhausted;
    }

    while (!exhausted && stack.length > 0) {
      if (input.cancelled?.() === true) { wasCancelled = true; break; }
      const frame = stack[stack.length - 1]!;
      nodesVisited += 1;
      input.meter.charge(1, 32, "algorithm-d branch node");

      let currentScore = emptyScore;
      let currentBytes = 0;
      let fitsEncoder = true;
      if (frame.current.length > 0) {
        currentBytes = computeVersionedIntervalUnionBytes(frame.current);
        if (currentBytes > input.max_source_bytes) {
          stack.pop();
          continue;
        }
        currentScore = evaluatePack(frame.current, input.task_context, currentBytes, input.meter);
        fitsEncoder = currentScore !== null && paidFit(frame.current);
        if (currentScore !== null && fitsEncoder &&
          ((bestSelected.length === 0 && emptyScore === null) || isStrictlyBetter(currentScore, bestScore, input.task_context !== undefined, objective))) {
          bestSelected = [...frame.current];
          bestScore = currentScore;
        }
      }
      if (frame.current.length >= input.max_slots || frame.index >= ordered.length) {
        stack.pop();
        continue;
      }
      const bound = evaluateSubtreeBound({
        current: frame.current, currentScore, currentBytes, ordered, startIndex: frame.index,
        maxSlots: input.max_slots, best: bestScore, taskContext: input.task_context, potentialByCandidate
      });
      if (!bound.canBeat) {
        prunedByUpperBound += 1;
        stack.pop();
        continue;
      }
      if (fitsEncoder && currentScore !== null && suffixIndex !== undefined) {
        const dom = buildSharedSignatureAndPrivCost(frame.current, frame.usedRoots, frame.index, suffixIndex, input.task_context);
        const bucket = dominanceBuckets.get(dom.key) ?? [];
        if (isDominatedByBucket(bucket, currentScore, dom.privCost, input.task_context)) {
          prunedBySharedDominance += 1;
          stack.pop();
          continue;
        }
        bucket.push({ score: currentScore, privCost: dom.privCost });
        dominanceBuckets.set(dom.key, bucket);
      }

      const nextCand = ordered[frame.index]!;
      const excludeUb = evaluateSubtreeBound({
        current: frame.current, currentScore, currentBytes, ordered, startIndex: frame.index + 1,
        maxSlots: input.max_slots, best: bestScore, taskContext: input.task_context, potentialByCandidate
      }).scalarUb;
      let includeChild: FrontierFrame | undefined;
      if (!frame.usedRoots.has(nextCand.root_id)) {
        const incList = [...frame.current, nextCand];
        if (computeVersionedIntervalUnionBytes(incList) <= input.max_source_bytes) {
          const incRoots = new Set(frame.usedRoots);
          incRoots.add(nextCand.root_id);
          includeChild = { index: frame.index + 1, current: incList, usedRoots: incRoots, scalarUb: bound.scalarUb };
        }
      }
      stack.pop();
      stack.push({ index: frame.index + 1, current: frame.current, usedRoots: frame.usedRoots, scalarUb: excludeUb });
      if (includeChild !== undefined) stack.push(includeChild);
    }
  } catch (error) {
    if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
    exhausted = true;
  }

  const interrupted = wasCancelled || exhausted;
  const lowerBoundL = scalarUtility(bestScore, input.task_context);
  const maxFrontierUb = interrupted ? stack.reduce((max, f) => Math.max(max, f.scalarUb), 0) : lowerBoundL;
  const anytimeBounds: PackAnytimeBounds = {
    lower_bound_L: lowerBoundL,
    upper_bound_U: interrupted ? Math.max(lowerBoundL, maxFrontierUb) : lowerBoundL,
    stop_reason: wasCancelled ? "cancelled" : exhausted ? "budget_interrupted" : "optimal_exhausted",
    frontier_summary: {
      unsplit_nodes: interrupted ? stack.length : 0,
      pruned_by_upper_bound: prunedByUpperBound,
      pruned_by_shared_dominance: prunedBySharedDominance,
      max_frontier_ub: maxFrontierUb
    },
    encoder_fit_verified: input.fit_pack !== undefined
  };

  return {
    status: interrupted ? "incumbent_retained_on_exhaustion" : "optimal",
    selected_candidate_ids: bestSelected.map((c) => c.candidate_id),
    selected_roots: [...new Set(bestSelected.map((c) => c.root_id))],
    total_slots: bestSelected.length,
    total_interval_union_bytes: bestScore.interval_union_bytes,
    covered_obligations: bestScore.covered_obligations,
    unlocked_component_count: bestScore.unlocked_component_count,
    certified_min_distinct: bestScore.min_distinct,
    certified_max_distinct: bestScore.max_distinct,
    search_nodes_visited: nodesVisited,
    used_incumbent_fallback: interrupted,
    anytime_bounds: anytimeBounds,
    ...(projected === undefined ? {} : { projected_windows: Object.fromEntries(
      Object.entries(projected.windows).filter(([id]) => bestSelected.some((c) => c.candidate_id === id))) })
  };
}

function verifyIncumbentPrefixes(params: Readonly<{
  incumbent: readonly PackCandidatePassage[];
  paidFit: (pack: readonly PackCandidatePassage[]) => boolean;
  taskContext: PackTaskContext | undefined;
  meter: SourceSemanticResourceLedger;
}>): Readonly<{ selected: PackCandidatePassage[]; score: PackScore | null; exhausted: boolean }> {
  const { incumbent, paidFit, taskContext, meter } = params;
  const objective = taskContext?.contract.objective;
  let selected: PackCandidatePassage[] = [];
  let score: PackScore | null = null;
  let exhausted = false;
  for (let len = 1; len <= incumbent.length; len += 1) {
    const prefix = incumbent.slice(0, len);
    try {
      if (!paidFit(prefix)) continue;
      const prefixScore = evaluatePack(prefix, taskContext, undefined, meter);
      if (prefixScore === null) continue;
      if (score === null || isStrictlyBetter(prefixScore, score, taskContext !== undefined, objective)) {
        selected = prefix;
        score = prefixScore;
      }
    } catch (error) {
      if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
      exhausted = true;
      break;
    }
  }
  return { selected, score, exhausted };
}

function indexCandidates(candidates: readonly PackCandidatePassage[]): Map<string, PackCandidatePassage> {
  const byId = new Map<string, PackCandidatePassage>();
  for (const candidate of candidates) {
    if (byId.has(candidate.candidate_id)) throw new CoreError("VALIDATION", `duplicate pack candidate_id ${candidate.candidate_id}`);
    byId.set(candidate.candidate_id, candidate);
  }
  return byId;
}

function emptyPackScore(hasTaskContext: boolean): PackScore {
  return {
    certified_complete: false, unlocked_component_count: 0, min_distinct: 0, max_distinct: 0,
    ambiguity_width: 0, scope_closed: false, temporal_grounded_count: 0,
    latest_support: 0, residual_count: hasTaskContext ? 1 : 0, obligation_count: 0,
    slot_count: 0, interval_union_bytes: 0, access_position_sum: 0, covered_obligations: [],
    has_tentative_conflict: false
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
  return {
    certified_complete: reduction.semantic_status === "certified_complete",
    unlocked_component_count: unlockedCount,
    min_distinct: reduction.observed_count_bounds.min,
    max_distinct: reduction.observed_count_bounds.max,
    scope_closed: reduction.scope_status === "exhausted_under_contract",
    temporal_grounded_count,
    ambiguity_width: reduction.observed_count_bounds.max - reduction.observed_count_bounds.min,
    latest_support: latestSupport,
    residual_count: residualCount,
    obligation_count: covered.length,
    slot_count: selected.length,
    interval_union_bytes: intervalBytes,
    access_position_sum: accessSum,
    covered_obligations: covered,
    has_tentative_conflict: reduction.conflicts.some((c) => c.kind === "tentative_merge_conflict")
  };
}

function upperGainForCandidate(candidate: PackCandidatePassage, taskContext: PackTaskContext | undefined): number {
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

export function isStrictlyBetter(candidate: PackScore, incumbent: PackScore, hasTaskContext: boolean, objective?: TaskObjective): boolean {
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
  if (candidate.access_position_sum !== incumbent.access_position_sum) return candidate.access_position_sum < incumbent.access_position_sum;
  return candidate.interval_union_bytes < incumbent.interval_union_bytes;
}
