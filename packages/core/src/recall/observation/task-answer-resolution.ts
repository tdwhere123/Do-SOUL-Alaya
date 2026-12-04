import {
  canonicalJson, type EvidenceConflictRecord, type QualificationResidual, type SemanticStatus,
  type TaskAnswerBounds, type TaskContract, type TaskEvidenceReduction, type TaskObjective
} from "@do-soul/alaya-protocol";
import type { ScopeValidation } from "./dred-evidence-revision.js";
import type { ComponentEvaluation } from "./mention-component-contraction.js";
import { emptyConflictSynthesis } from "./task-evidence-synthesis.js";
import { identifyOperandGap, openScopeDiscoveryObligation } from "./task-operand-gaps.js";
import type { LatestStateAnswer } from "./task-state-reduction.js";

type WorldAnswerEvidence = Readonly<{ canonical_set: readonly string[] | null; latest_state: LatestStateAnswer | null }>;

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
  for (let i = 1; i < outcomes.length; i += 1) {
    if (outcomes[i]!.latest_state?.comparisonKey !== first.comparisonKey) return null;
  }
  return first.value;
}

export function buildWorldResidual(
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

export function mergeResiduals(residuals: readonly QualificationResidual[], unreadOverwriteRisk: boolean): QualificationResidual {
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

export function dedupeConflicts(conflicts: readonly EvidenceConflictRecord[]): readonly EvidenceConflictRecord[] {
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

export function incompatibleConstraintsReduction(
  taskRevision: string, guardMode: TaskEvidenceReduction["guard_evaluation_mode"],
  scopeStatus: "open" | "exhausted_under_contract", assumptions: readonly string[]
): Readonly<{ reduction: TaskEvidenceReduction; temporal_grounded_count: number }> {
  return conflictReduction(taskRevision, guardMode, scopeStatus, assumptions, [{
    kind: "incompatible_guard_constraints", observation_ids: [], edge_ids: [], detail: "No guard assignment satisfies guard_constraints"
  }]);
}

export function conflictReduction(
  taskRevision: string, guardMode: TaskEvidenceReduction["guard_evaluation_mode"],
  scopeStatus: "open" | "exhausted_under_contract", assumptions: readonly string[], conflicts: readonly EvidenceConflictRecord[]
): Readonly<{ reduction: TaskEvidenceReduction; temporal_grounded_count: number }> {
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

export function budgetExhaustedReduction(contract: TaskContract, maxObservedInstances: number): TaskEvidenceReduction {
  const discovery = openScopeDiscoveryObligation(contract.objective);
  return {
    task_revision: contract.task_revision,
    semantic_status: "partial_with_bounds",
    has_informative_bound: false,
    guard_evaluation_mode: "sound_interval_only",
    observed_count_bounds: {
      min: 0,
      max: maxObservedInstances,
      bound_status: "clique_lower_bound",
      bound_precision: "witnessed_clique_lower_bound"
    },
    task_answer_bounds: { min: 0, max: "unbounded" },
    scope_status: "open",
    certificate_assumptions: ["scope_status:open", "verification_budget_exhausted"],
    qualification_residual: {
      unknown_subject_ids: [],
      unknown_category_ids: [],
      ambiguous_or_undated_temporal_ids: [],
      unknown_realization_ids: [],
      latest_tie_observation_ids: [],
      unresolved_identity_pairs: [],
      unread_overwrite_risk: true
    },
    conflicts: [],
    evidence_synthesis: { ...emptyConflictSynthesis(contract.task_revision), semantic_status: "partial_with_bounds" },
    operand_gaps: discovery === null ? [] : [identifyOperandGap(contract.task_revision, discovery)]
  };
}
