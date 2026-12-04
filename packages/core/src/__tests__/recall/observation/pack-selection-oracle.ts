import type { PackCandidatePassage } from "@do-soul/alaya-protocol";
import { computeVersionedIntervalUnionBytes, type PackTaskContext } from "../../../index.js";
import { evaluatePack, hasExplicitEndpointOrder, isStrictlyBetter, scalarUtility, type PackScore } from "../../../recall/observation/pack-score-evaluation.js";
import { reduceTaskEvidenceWithGrounding } from "../../../recall/observation/task-evidence-reducer.js";

function* feasiblePacks(
  candidates: readonly PackCandidatePassage[], maxSlots: number, maxBytes: number,
  fitPack?: (selected: readonly PackCandidatePassage[]) => boolean
) {
  for (let mask = 0; mask < (1 << candidates.length); mask += 1) {
    const picked = candidates.filter((_, i) => ((mask >> i) & 1) === 1);
    if (picked.length > maxSlots || new Set(picked.map((c) => c.root_id)).size !== picked.length) continue;
    const bytes = computeVersionedIntervalUnionBytes(picked);
    if (bytes > maxBytes || (picked.length > 0 && fitPack !== undefined && !fitPack(picked))) continue;
    yield { picked, bytes };
  }
}

/** Reference for search changes. Enumerates every feasible subset with uncached scoring. */
export function exhaustivePackScoreOracle(
  candidates: readonly PackCandidatePassage[], maxSlots: number, maxBytes: number, ctx: PackTaskContext,
  fitPack?: (selected: readonly PackCandidatePassage[]) => boolean
) {
  const goals = ctx.contract.premise_goals;
  let bestScore: PackScore | null = null;
  let bestIds: string[] = [];
  for (const { picked, bytes } of feasiblePacks(candidates, maxSlots, maxBytes, fitPack)) {
    const score = evaluatePack(picked, ctx, bytes);
    if (score !== null && (bestScore === null ||
      isStrictlyBetter(score, bestScore, true, ctx.contract.objective, (goals?.length ?? 0) > 0, hasExplicitEndpointOrder(goals)))) {
      bestScore = score;
      bestIds = picked.map((c) => c.candidate_id);
    }
  }
  return { bestIds, bestScore, optScalar: bestScore === null ? 0 : scalarUtility(bestScore, ctx) };
}

export function bruteForcePackOracle(
  candidates: readonly PackCandidatePassage[],
  maxSlots: number,
  maxBytes: number,
  taskContext?: PackTaskContext,
  fitPack?: (selected: readonly PackCandidatePassage[]) => boolean
): { bestIds: string[]; optScalar: number; scoreKey: readonly number[] } {
  let bestIds: string[] = [];
  let bestKey: readonly number[] = [];
  let optScalar = 0;
  for (const { picked, bytes } of feasiblePacks(candidates, maxSlots, maxBytes, fitPack)) {
    const score = referencePackScore(picked, bytes, taskContext);
    if (score === null) continue;
    const firstDifference = score.key.findIndex((value, i) => value !== bestKey[i]);
    if (bestKey.length === 0 || (firstDifference !== -1 && score.key[firstDifference]! > bestKey[firstDifference]!)) {
      bestKey = score.key;
      bestIds = picked.map((c) => c.candidate_id).sort();
      optScalar = score.scalar;
    }
  }
  return { bestIds, optScalar, scoreKey: bestKey };
}

function referencePackScore(
  picked: readonly PackCandidatePassage[], bytes: number, taskContext: PackTaskContext | undefined
): { key: readonly number[]; scalar: number } | null {
  const obligations = new Set(picked.flatMap((c) => c.obligation_ids)).size;
  const access = picked.reduce((s, c) => s + c.access_position, 0);
  const fallbackSlots = picked.length;
  if (taskContext === undefined) {
    const unlocked = new Set(picked.flatMap((c) => c.unlocked_component_ids)).size;
    return { key: [unlocked, obligations, unlocked === 0 && obligations === 0 ? fallbackSlots : 0, -access, -bytes], scalar: unlocked };
  }
  const nominations = taskContext.candidate_observation_ids;
  const allowed = nominations === undefined ? null : new Set(picked.flatMap((c) => nominations.get(c.candidate_id) ?? []));
  const observations = taskContext.observations.filter((o) => allowed === null || allowed.has(o.observation_id));
  const { reduction, temporal_grounded_count } = reduceTaskEvidenceWithGrounding({
    ...taskContext, observations, delivered_intervals: picked.flatMap((c) => c.intervals)
  });
  if (reduction.semantic_status === "model_conflict") return null;
  const certified = Number(reduction.semantic_status === "certified_complete");
  const { min, max } = reduction.observed_count_bounds;
  const closed = Number(reduction.scope_status === "exhausted_under_contract");
  const slots = obligations === 0 ? fallbackSlots : 0;
  const objective = taskContext.contract.objective;
  if (objective.kind === "at_least_k") {
    const scalar = Math.min(min, objective.threshold_k);
    const below = scalar < objective.threshold_k;
    return {
      key: [scalar, certified, below ? closed : 0, below && !closed ? Math.min(max, objective.threshold_k) : 0,
        obligations, scalar === 0 ? slots : 0, -access, -bytes],
      scalar
    };
  }
  const r = reduction.qualification_residual;
  const residual = r.unknown_subject_ids.length + r.unknown_category_ids.length + r.unknown_realization_ids.length +
    r.ambiguous_or_undated_temporal_ids.length + r.latest_tie_observation_ids.length + Number(r.unread_overwrite_risk);
  const width = max - min;
  if (objective.kind === "exact_count") {
    return {
      key: [min, certified, closed, closed ? -width : max, temporal_grounded_count, -residual,
        obligations, max === 0 ? slots : 0, -access, -bytes],
      scalar: min
    };
  }
  const latest = Number(objective.kind === "latest" && min > 0 && !r.ambiguous_or_undated_temporal_ids.length && !r.latest_tie_observation_ids.length);
  return {
    key: [min, certified, latest, closed, closed ? -(width + residual) : max, closed ? 0 : temporal_grounded_count,
      closed ? 0 : -residual, obligations, min === 0 ? slots : 0, -access, -bytes],
    scalar: min
  };
}
