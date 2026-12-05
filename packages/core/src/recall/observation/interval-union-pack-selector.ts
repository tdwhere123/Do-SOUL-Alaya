import type { TaskEvidenceWorkCounters } from "./task-evidence-work-counters.js";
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
  type TaskContract
} from "@do-soul/alaya-protocol";
import { upperBoundDistinctWithIdentitySort } from "./observation-identity-quotient.js";
import {
  allowsSharedDominance,
  buildSharedSignatureAndPrivCost,
  buildSuffixInteractionIndex,
  evaluateSubtreeBound,
  isDominatedByBucket,
  type DominanceEntry
} from "./pack-frontier-dominance.js";
import {
  emptyPackScore,
  evaluatePack,
  hasExplicitEndpointOrder,
  isStrictlyBetter,
  scalarUtility,
  upperGainForCandidate,
  type PackScore
} from "./pack-score-evaluation.js";
import { computeVersionedIntervalUnionBytes } from "./physical-interval-coverage.js";
import { createPackReductionSession, type PackReductionSession } from "./pack-reduction-memo.js";
import {
  indexPackCandidates, projectPackCandidatesWithExposures, resolvePackIncumbent, widenSelectedPack, type PackExposureWindowContext
} from "./pack-candidate-preparation.js";
export { computeVersionedIntervalUnionBytes, emptyPackScore, evaluatePack, isStrictlyBetter };

export type PackTaskContext = Readonly<{
  contract: TaskContract;
  observations: readonly GroundedObservation[];
  equality_edges?: readonly GroundedEqualityEdge[];
  difference_edges?: readonly GroundedDifferenceEdge[];
  guard_constraints?: readonly GuardConstraint[];
  scope_certificate?: ScopeCertificate;
  candidate_observation_ids?: ReadonlyMap<string, readonly string[]>;
  /** Non-evidence retention preference weights (e.g. acquired=2, initial seed=1), ranked strictly after semantic & evidence obligations. */
  root_retention_priority?: ReadonlyMap<string, number>;
  discovery_baseline?: import("./physical-interval-coverage.js").MergedVersionedIntervalMap;
  /** Host exposures forwarded only to reducer turn attribution during pack scoring (never triggers exposure re-windowing). */
  attribution_exposures?: readonly SourceExposureDescriptor[];
  exposures?: readonly SourceExposureDescriptor[]; catalogs?: readonly HostSpanCatalog[];
  max_window_bytes?: number; max_windows_per_exposure?: number; window_header_cost?: number;
}>;
export type SelectIntervalUnionPackInput = Readonly<{
  candidates: readonly PackCandidatePassage[];
  max_slots: number;
  max_source_bytes: number;
  incumbent_candidate_ids?: readonly string[];
  /** The incumbent packet has already passed the caller's encoder and envelope checks. */
  incumbent_fit_verified?: boolean;
  task_context?: PackTaskContext;
  meter: SourceSemanticResourceLedger;
  workCounters?: TaskEvidenceWorkCounters;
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
  const { workCounters, meter } = input;
  if (workCounters === undefined) return selectPack(input);
  const before = meter.spentWork;
  try { return selectPack(input); }
  finally { workCounters.pack_work_units += meter.spentWork - before; }
}

function selectPack(input: SelectIntervalUnionPackInput): PackSelectionResult {
  const parsed = input.candidates.map((c) => PackCandidatePassageSchema.parse(c));
  const ctx = input.task_context;
  const { workCounters } = input;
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
  let reductionSession: PackReductionSession | undefined;
  const stack: FrontierFrame[] = [];
  const dominanceBuckets = new Map<string, DominanceEntry[]>();
  const objective = ctx?.contract.objective;
  const hasPremiseGoals = (ctx?.contract.premise_goals?.length ?? 0) > 0;
  const explicitEndpoints = hasExplicitEndpointOrder(ctx?.contract.premise_goals);
  const hasEncoderFit = input.fit_pack !== undefined;
  const paidFitCache = new Map<string, boolean>();
  const paidFit = (pack: readonly PackCandidatePassage[]): boolean => {
    if (input.fit_pack === undefined) return true;
    const key = JSON.stringify(pack.map((c) => [c.candidate_id, c.intervals]));
    const cached = paidFitCache.get(key);
    if (cached !== undefined) {
      if (workCounters !== undefined) workCounters.pack_fit_cache_hits += 1;
      return cached;
    }
    if (workCounters !== undefined) workCounters.pack_fit_calls += 1;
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
    const compareBaseOrder = (a: PackCandidatePassage, b: PackCandidatePassage): number =>
      (potentialByCandidate.get(b.candidate_id)! - potentialByCandidate.get(a.candidate_id)!) || a.access_position - b.access_position;
    let ordered: PackCandidatePassage[] = [];
    let suffixIndex: ReturnType<typeof buildSuffixInteractionIndex> | undefined;
    if (!wasCancelled) {
      for (const candidate of candidates) potentialByCandidate.set(candidate.candidate_id, upperGainForCandidate(candidate, evalCtx));
      ordered = [...candidates].sort((a, b) =>
        (potentialByCandidate.get(b.candidate_id)! - potentialByCandidate.get(a.candidate_id)!) ||
        ((evalCtx?.root_retention_priority?.get(b.root_id) ?? 0) - (evalCtx?.root_retention_priority?.get(a.root_id) ?? 0)) ||
        a.access_position - b.access_position
      );
      suffixIndex = input.fit_pack === undefined && allowsSharedDominance(evalCtx) ? buildSuffixInteractionIndex(ordered, evalCtx) : undefined;
      const rootBound = evaluateSubtreeBound({ current: [], currentScore: emptyScore, currentBytes: 0, ordered, startIndex: 0, maxSlots: input.max_slots, best: null, taskContext: evalCtx, potentialByCandidate });
      stack.push({ index: 0, current: [], usedRoots: new Set(), scalarUb: rootBound.scalarUb });
    }

    if (evalCtx !== undefined) reductionSession = createPackReductionSession(evalCtx, ordered);
    input.meter.retain(candidates, "interval-union pack candidates");
    input.meter.charge(1, 64, "interval-union pack admission");
    if (evalCtx !== undefined) {
      emptyScore = evaluatePack([], evalCtx, 0, input.meter, workCounters, reductionSession);
      if (emptyScore !== null) {
        bestScore = emptyScore;
        scoreVerified = true;
      } else {
        scoreVerified = false;
      }
    }
    if (incumbent.length > 0 && input.incumbent_fit_verified === true) {
      const incumbentScore = evaluatePack(incumbent, evalCtx, undefined, input.meter, workCounters, reductionSession);
      if (incumbentScore !== null) {
        bestSelected = incumbent;
        bestScore = incumbentScore;
        scoreVerified = true;
        fitVerifiedForSelection = true;
      }
    } else if (incumbent.length > 0) {
      const init = verifyIncumbentPrefixes({ incumbent, paidFit, taskContext: evalCtx, meter: input.meter, workCounters, reductionSession });
      if (init.score !== null && (emptyScore === null || isStrictlyBetter(init.score, bestScore, evalCtx !== undefined, objective, hasPremiseGoals, explicitEndpoints))) {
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
        currentScore = evaluatePack(frame.current, evalCtx, currentBytes, input.meter, workCounters, reductionSession);
        const improvesBest = currentScore !== null && ((bestSelected.length === 0 && emptyScore === null) ||
          isStrictlyBetter(currentScore, bestScore, evalCtx !== undefined, objective, hasPremiseGoals, explicitEndpoints));
        const canonicalPack = improvesBest && evalCtx?.root_retention_priority !== undefined
          ? [...frame.current].sort(compareBaseOrder)
          : frame.current;
        // Only charge paidFit when the pack can actually beat bestScore (avoids burning budget on shorter DFS prefixes).
        fitsEncoder = !hasEncoderFit ? currentScore !== null : (improvesBest && paidFit(canonicalPack));
        if (currentScore !== null && improvesBest && fitsEncoder) {
          bestSelected = [...canonicalPack];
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
        maxSlots: input.max_slots, best: bestScore, taskContext: evalCtx, potentialByCandidate,
        reductionFrozenInSubtree: reductionSession?.suffixHasRelevantEvidence[frame.index] === false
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
        maxSlots: input.max_slots, best: bestScore, taskContext: evalCtx, potentialByCandidate,
        reductionFrozenInSubtree: reductionSession?.suffixHasRelevantEvidence[frame.index + 1] === false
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
      let rawFits = !hasEncoderFit || input.incumbent_fit_verified === true;
      if (!rawFits) {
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
        const score = evaluatePack(trial, evalCtx, undefined, input.meter, workCounters, reductionSession);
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
  workCounters?: TaskEvidenceWorkCounters;
  reductionSession?: PackReductionSession;
}>): Readonly<{ selected: PackCandidatePassage[]; score: PackScore | null; exhausted: boolean }> {
  const { incumbent, paidFit, taskContext, meter, workCounters, reductionSession } = params;
  const objective = taskContext?.contract.objective;
  const hasPremiseGoals = (taskContext?.contract.premise_goals?.length ?? 0) > 0;
  const explicitEndpoints = hasExplicitEndpointOrder(taskContext?.contract.premise_goals);
  let selected: PackCandidatePassage[] = [];
  let score: PackScore | null = null;
  let exhausted = false;
  for (let len = 1; len <= incumbent.length; len += 1) {
    const prefix = incumbent.slice(0, len);
    try {
      if (!paidFit(prefix)) continue;
      const prefixScore = evaluatePack(prefix, taskContext, undefined, meter, workCounters, reductionSession);
      if (prefixScore === null) continue;
      if (score === null || isStrictlyBetter(prefixScore, score, taskContext !== undefined, objective, hasPremiseGoals, explicitEndpoints)) {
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
