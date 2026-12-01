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
import { canIndependentlyQualify } from "./mention-component-contraction.js";
import { upperBoundDistinctWithIdentitySort } from "./observation-identity-quotient.js";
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
  computeVersionedIntervalUnionBytes,
  mergeVersionedPhysicalIntervals,
  spanOverlapsMergedIntervals
} from "./physical-interval-coverage.js";
import {
  indexPackCandidates, projectPackCandidatesWithExposures, resolvePackIncumbent, widenSelectedPack, type PackExposureWindowContext
} from "./pack-candidate-preparation.js";
import { reduceTaskEvidenceWithGrounding } from "./task-evidence-reducer.js";
export { computeVersionedIntervalUnionBytes };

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

/** Bounded Algorithm D branch-and-bound joint selector with shared-source dominance & anytime L <= OPT <= U bounds. */
export function selectJointIntervalUnionPack(input: SelectIntervalUnionPackInput): PackSelectionResult {
  const parsed = input.candidates.map((c) => PackCandidatePassageSchema.parse(c));
  const ctx = input.task_context;
  const fallbackUb = computeFallbackInterruptedUb(parsed, input.max_slots, ctx);
  const preCancelled = input.cancelled?.() === true;
  if (preCancelled && (input.incumbent_candidate_ids === undefined || input.incumbent_candidate_ids.length === 0)) {
    return cancelledPackSelectionResult(false, fallbackUb, ctx !== undefined);
  }
  let bestSelected: PackCandidatePassage[] = [];
  let emptyScore: PackScore | null = emptyPackScore(ctx !== undefined);
  let bestScore: PackScore = emptyScore;
  let scoreVerified = ctx === undefined;
  let nodesVisited = 0;
  let prunedByUpperBound = 0;
  let prunedBySharedDominance = 0;
  let exhausted = false;
  let wasCancelled = preCancelled;
  let projected: ReturnType<typeof projectPackCandidatesWithExposures> | undefined;
  let evalCtx = ctx;
  const stack: FrontierFrame[] = [];
  const dominanceBuckets = new Map<string, DominanceEntry[]>();
  const objective = ctx?.contract.objective;
  const hasEncoderFit = input.fit_pack !== undefined;
  const paidFitCache = new Map<string, boolean>();
  const paidFit = (pack: readonly PackCandidatePassage[]): boolean => {
    if (input.fit_pack === undefined) return true;
    const key = JSON.stringify(pack.map((c) => [c.candidate_id, c.intervals]));
    const cached = paidFitCache.get(key);
    if (cached !== undefined) return cached;
    const fits = input.fit_pack(pack, input.meter);
    paidFitCache.set(key, fits);
    return fits;
  };

  const hasExposures = ctx?.exposures !== undefined && ctx.exposures.length > 0;
  let fallbackIncumbent = resolvePackIncumbent(
    input.incumbent_candidate_ids,
    indexPackCandidates(parsed),
    input.max_slots,
    input.max_source_bytes,
    undefined,
    hasExposures
  );
  let fitVerifiedForSelection = false;

  try {
    // Theorem 6(1): project exposure windows inside resource accounting before joint interval-union search.
    projected = !preCancelled && hasExposures
      ? projectPackCandidatesWithExposures(parsed, ctx!, input.max_source_bytes, input.meter, input.cancelled)
      : undefined;
    if (projected?.cancelled === true) { wasCancelled = true; projected = undefined; }
    if (projected !== undefined && projected.aliasMap.size > 0 && ctx?.candidate_observation_ids !== undefined) {
      const extended = new Map(ctx.candidate_observation_ids);
      for (const [altId, origId] of projected.aliasMap) {
        const mappedObs = ctx.candidate_observation_ids.get(origId);
        if (mappedObs !== undefined) extended.set(altId, mappedObs);
      }
      evalCtx = { ...ctx, candidate_observation_ids: extended };
    }
    const candidates = projected?.candidates ?? parsed;
    const byId = indexPackCandidates(candidates);
    const incumbent = resolvePackIncumbent(
      input.incumbent_candidate_ids,
      byId,
      input.max_slots,
      input.max_source_bytes,
      projected?.aliasMap,
      wasCancelled && hasExposures && projected === undefined
    );
    fallbackIncumbent = incumbent;
    const potentialByCandidate = new Map<string, number>();
    let ordered: PackCandidatePassage[] = [];
    let suffixIndex: ReturnType<typeof buildSuffixInteractionIndex> | undefined;
    if (!wasCancelled) {
      for (const candidate of candidates) potentialByCandidate.set(candidate.candidate_id, upperGainForCandidate(candidate, evalCtx));
      ordered = [...candidates].sort((a, b) => (potentialByCandidate.get(b.candidate_id)! - potentialByCandidate.get(a.candidate_id)!) || a.access_position - b.access_position);
      suffixIndex = input.fit_pack === undefined && allowsSharedDominance(evalCtx) ? buildSuffixInteractionIndex(ordered, evalCtx) : undefined;
      const rootBound = evaluateSubtreeBound({ current: [], currentScore: emptyScore, currentBytes: 0, ordered, startIndex: 0, maxSlots: input.max_slots, best: null, taskContext: evalCtx, potentialByCandidate });
      stack.push({ index: 0, current: [], usedRoots: new Set(), scalarUb: rootBound.scalarUb });
    }

    input.meter.retain(candidates, "interval-union pack candidates");
    input.meter.charge(1, 64, "interval-union pack admission");
    if (evalCtx !== undefined) {
      emptyScore = evaluatePack([], evalCtx, 0, input.meter);
      if (emptyScore !== null) {
        bestScore = emptyScore;
        scoreVerified = true;
      } else {
        scoreVerified = false;
      }
    }
    if (incumbent.length > 0) {
      const init = verifyIncumbentPrefixes({ incumbent, paidFit, taskContext: evalCtx, meter: input.meter });
      if (init.score !== null && (emptyScore === null || isStrictlyBetter(init.score, bestScore, evalCtx !== undefined, objective))) {
        bestSelected = init.selected;
        bestScore = init.score;
        scoreVerified = true;
        fitVerifiedForSelection = hasEncoderFit;
      }
      exhausted = init.exhausted;
    }

    while (!wasCancelled && !exhausted && stack.length > 0) {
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
        currentScore = evaluatePack(frame.current, evalCtx, currentBytes, input.meter);
        fitsEncoder = currentScore !== null && paidFit(frame.current);
        if (currentScore !== null && fitsEncoder &&
          ((bestSelected.length === 0 && emptyScore === null) || isStrictlyBetter(currentScore, bestScore, evalCtx !== undefined, objective))) {
          bestSelected = [...frame.current];
          bestScore = currentScore;
          scoreVerified = true;
          fitVerifiedForSelection = hasEncoderFit;
        }
      }
      if (frame.current.length >= input.max_slots || frame.index >= ordered.length) {
        stack.pop();
        continue;
      }
      const bound = evaluateSubtreeBound({
        current: frame.current, currentScore, currentBytes, ordered, startIndex: frame.index,
        maxSlots: input.max_slots, best: bestScore, taskContext: evalCtx, potentialByCandidate
      });
      if (!bound.canBeat) {
        prunedByUpperBound += 1;
        stack.pop();
        continue;
      }
      if (fitsEncoder && currentScore !== null && suffixIndex !== undefined) {
        const dom = buildSharedSignatureAndPrivCost(frame.current, frame.usedRoots, frame.index, suffixIndex, evalCtx);
        const bucket = dominanceBuckets.get(dom.key) ?? [];
        if (isDominatedByBucket(bucket, currentScore, dom.privCost, evalCtx)) {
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
        maxSlots: input.max_slots, best: bestScore, taskContext: evalCtx, potentialByCandidate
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
    if (!wasCancelled && !exhausted && hasEncoderFit && bestSelected.length === 0) {
      fitVerifiedForSelection = emptyScore !== null && paidFit([]);
    }
  } catch (error) {
    if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
    exhausted = true;
    if (bestSelected.length === 0 && fallbackIncumbent.length > 0) {
      let rawFits = !hasEncoderFit;
      if (hasEncoderFit) {
        try { rawFits = paidFit(fallbackIncumbent); } catch (fitErr) {
          if (!(fitErr instanceof SourceSemanticResourceExhausted)) throw fitErr;
          rawFits = false;
        }
      }
      if (rawFits) {
        bestSelected = [...fallbackIncumbent];
        bestScore = evaluatePack(fallbackIncumbent, undefined, computeVersionedIntervalUnionBytes(fallbackIncumbent))!;
        scoreVerified = evalCtx === undefined;
        fitVerifiedForSelection = hasEncoderFit;
      }
    }
  }

  const widened = !exhausted && !wasCancelled && projected !== undefined && input.fit_pack !== undefined
    ? widenSelectedPack(bestSelected, parsed, projected.aliasMap, input, input.cancelled,
      (trial) => {
        if (!paidFit(trial)) return false;
        const score = evaluatePack(trial, evalCtx, undefined, input.meter);
        return score !== null && JSON.stringify({ ...score, interval_union_bytes: bestScore.interval_union_bytes }) === JSON.stringify(bestScore);
      })
    : new Set<PackCandidatePassage>();

  const interrupted = wasCancelled || exhausted;
  const lowerBoundL = scoreVerified ? scalarUtility(bestScore, evalCtx) : 0;
  const maxFrontierUb = interrupted
    ? (stack.length > 0 ? stack.reduce((max, f) => Math.max(max, f.scalarUb), 0) : fallbackUb)
    : lowerBoundL;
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
    encoder_fit_verified: fitVerifiedForSelection
  };

  const externalId = (id: string): string => projected?.aliasMap.get(id) ?? id;
  return {
    status: interrupted ? "incumbent_retained_on_exhaustion" : "optimal",
    selected_candidate_ids: bestSelected.map((c) => externalId(c.candidate_id)),
    selected_roots: [...new Set(bestSelected.map((c) => c.root_id))],
    total_slots: bestSelected.length,
    total_interval_union_bytes: widened.size === 0 ? bestScore.interval_union_bytes : computeVersionedIntervalUnionBytes(bestSelected),
    covered_obligations: bestScore.covered_obligations,
    unlocked_component_count: bestScore.unlocked_component_count,
    certified_min_distinct: scoreVerified ? bestScore.min_distinct : 0,
    certified_max_distinct: scoreVerified ? bestScore.max_distinct : null,
    score_verified: scoreVerified,
    search_nodes_visited: nodesVisited,
    used_incumbent_fallback: interrupted,
    anytime_bounds: anytimeBounds,
    ...(projected === undefined ? {} : { projected_windows: Object.fromEntries(
      bestSelected.flatMap((c) => {
        const w = widened.has(c) ? undefined : projected.windows[c.candidate_id];
        return w === undefined ? [] : [[externalId(c.candidate_id), w]];
      })) })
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
export function emptyPackScore(hasTaskContext: boolean): PackScore {
  return {
    certified_complete: false, unlocked_component_count: 0, min_distinct: 0, max_distinct: 0,
    ambiguity_width: 0, scope_closed: false, temporal_grounded_count: 0,
    latest_support: 0, residual_count: hasTaskContext ? 1 : 0, obligation_count: 0,
    slot_count: 0, interval_union_bytes: 0, access_position_sum: 0, covered_obligations: [],
    has_tentative_conflict: false
  };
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

/** Computes a cheap conservative upper bound used when selection is interrupted before search frontier initialization. */
export function computeFallbackInterruptedUb(
  candidates: readonly PackCandidatePassage[], maxSlots: number, taskContext: (PackExposureWindowContext & { contract: TaskContract }) | undefined
): number {
  if (taskContext === undefined) {
    return candidates.map((c) => c.unlocked_component_ids.length).sort((a, b) => b - a).slice(0, Math.max(0, maxSlots)).reduce((s, v) => s + v, 0);
  }
  const rawUb = upperBoundDistinctWithIdentitySort(
    taskContext.contract.identity_sort,
    taskContext.observations,
    taskContext.difference_edges?.length ?? 0
  );
  return taskContext.contract.objective.kind === "at_least_k" ? Math.min(rawUb, taskContext.contract.objective.threshold_k) : rawUb;
}

/** Returns an empty cancelled PackSelectionResult before any projection or search work. */
function cancelledPackSelectionResult(encoderFitVerified: boolean, upperBoundU = 0, hasTaskContext = false): PackSelectionResult {
  return {
    status: "incumbent_retained_on_exhaustion",
    selected_candidate_ids: [], selected_roots: [], total_slots: 0, total_interval_union_bytes: 0,
    covered_obligations: [], unlocked_component_count: 0, certified_min_distinct: 0,
    certified_max_distinct: hasTaskContext ? null : 0,
    score_verified: !hasTaskContext,
    search_nodes_visited: 0, used_incumbent_fallback: true,
    anytime_bounds: {
      lower_bound_L: 0, upper_bound_U: upperBoundU, stop_reason: "cancelled",
      frontier_summary: { unsplit_nodes: 0, pruned_by_upper_bound: 0, pruned_by_shared_dominance: 0, max_frontier_ub: upperBoundU },
      encoder_fit_verified: encoderFitVerified
    }
  };
}
