import { canonicalJson, type QualificationResidual, type SemanticStatus, type TaskAnswerBounds, type TaskContract, type TaskEvidenceReduction, type TaskObjective } from "@do-soul/alaya-protocol";
import type { ScopeValidation } from "./dred-evidence-revision.js";

import { identifyOperandGap, openScopeDiscoveryObligation } from "./task-operand-gaps.js";

type WorldAnswerEvidence = Readonly<{ canonical_set: readonly string[] | null; latest_state: string | null }>;

export function hasInformativeTaskAnswerBound(objective: TaskObjective, status: SemanticStatus, bounds: TaskAnswerBounds): boolean {
  if (status === "model_conflict") return false;
  if (status === "certified_complete" || bounds.singleton_answer !== undefined) return true;
  if (objective.kind === "at_least_k") {
    return bounds.min >= objective.threshold_k || (bounds.max !== "unbounded" && bounds.max < objective.threshold_k);
  }
  return (objective.kind === "exact_count" || objective.kind === "enumerate") &&
    (bounds.min > 0 || bounds.max !== "unbounded");
}

export function syncScopeStatusAssumption(
  assumptions: readonly string[],
  scopeStatus: "open" | "exhausted_under_contract"
): string[] {
  const wanted = `scope_status:${scopeStatus}`;
  const out: string[] = [];
  const seen = new Set<string>();
  let hasStatus = false;
  for (const assumption of assumptions) {
    const next = assumption.startsWith("scope_status:") ? wanted : assumption;
    if (seen.has(next)) continue;
    seen.add(next);
    if (next === wanted) hasStatus = true;
    out.push(next);
  }
  if (!hasStatus) out.unshift(wanted);
  return out;
}

export function revokeCertifiedReduction(
  reduction: TaskEvidenceReduction,
  objective: TaskObjective,
  invalidationAssumptions: readonly string[]
): TaskEvidenceReduction {
  const nextStatus = reduction.semantic_status === "certified_complete" ? "partial_with_bounds" : reduction.semantic_status;
  const nextBounds = { min: reduction.task_answer_bounds.min, max: "unbounded" as const };
  const synced = syncScopeStatusAssumption(reduction.certificate_assumptions, "open");
  for (const assumption of invalidationAssumptions) if (!synced.includes(assumption)) synced.push(assumption);
  const discovery = openScopeDiscoveryObligation(objective);
  const operandGaps = discovery !== null && reduction.semantic_status !== "model_conflict" &&
    !reduction.operand_gaps.some((gap) => gap.kind === "open_scope_discovery_obligation")
    ? [...reduction.operand_gaps, identifyOperandGap(reduction.task_revision, discovery)] : reduction.operand_gaps;
  return {
    ...reduction,
    semantic_status: nextStatus,
    evidence_synthesis: {
      ...reduction.evidence_synthesis, semantic_status: nextStatus,
      extensive_sums: reduction.evidence_synthesis.extensive_sums.map((sum) => ({ ...sum, certified_complete: false })),
      intensive_state_resolutions: reduction.evidence_synthesis.intensive_state_resolutions.map((state) =>
        state.status === "certified" ? { ...state, status: "unique_observed" as const } : state)
    },
    operand_gaps: operandGaps,
    scope_status: "open",
    task_answer_bounds: nextBounds,
    has_informative_bound: hasInformativeTaskAnswerBound(objective, nextStatus, nextBounds),
    certificate_assumptions: synced
  };
}

export function resolveObjectiveAnswer(params: Readonly<{
  contract: TaskContract; outcomes: readonly WorldAnswerEvidence[]; minCount: number; maxCount: number;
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

function extractCommonCanonicalSet(outcomes: readonly WorldAnswerEvidence[]): readonly string[] | null {
  if (outcomes.length === 0 || outcomes[0]!.canonical_set === null) return null;
  const firstKey = canonicalJson(outcomes[0]!.canonical_set);
  for (let i = 1; i < outcomes.length; i += 1) {
    const next = outcomes[i]!.canonical_set;
    if (next === null || canonicalJson(next) !== firstKey) return null;
  }
  return outcomes[0]!.canonical_set;
}

function extractCommonLatestState(outcomes: readonly WorldAnswerEvidence[]): string | null {
  if (outcomes.length === 0 || outcomes[0]!.latest_state === null) return null;
  const first = outcomes[0]!.latest_state;
  for (let i = 1; i < outcomes.length; i += 1) if (outcomes[i]!.latest_state !== first) return null;
  return first;
}
