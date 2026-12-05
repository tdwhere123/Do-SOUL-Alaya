import {
  canonicalJson, type GroundedObservation, type PremiseGoal, type SourceExposureDescriptor,
  type TaskContract, type TaskEvidenceReduction, type TaskOperandGap
} from "@do-soul/alaya-protocol";
import { inferDefaultWorkspaceId, versionedPinKey } from "./physical-interval-coverage.js";
import { evaluatePremiseGoalRow, readJoinDomainValue } from "./premise-bindings.js";
import {
  observationDayWindow, selectEndpointGoals, type GoalRelation, type RelationalComponent
} from "./verifiable-relational-algebra.js";

type DistributiveOmit<T, Keys extends PropertyKey> = T extends unknown ? Omit<T, Keys> : never;
type OperandObligation = DistributiveOmit<TaskOperandGap, "gap_id" | "task_revision">;

export function openScopeDiscoveryObligation(objective: TaskContract["objective"]): OperandObligation | null {
  switch (objective.kind) {
    case "exact_count":
    case "at_least_k": return { kind: "open_scope_discovery_obligation", goal_id: null, reason: "count_or_sum_open" };
    case "enumerate": return { kind: "open_scope_discovery_obligation", goal_id: null, reason: "enumerate_open" };
    case "latest": return { kind: "open_scope_discovery_obligation", goal_id: null, reason: "latest_overwrite_open" };
    case "open_qa": return null;
  }
}

export function identifyOperandGap(taskRevision: string, obligation: OperandObligation): TaskOperandGap {
  return { ...obligation, task_revision: taskRevision, gap_id: canonicalJson([taskRevision, obligation]) };
}

export function deriveOperandGaps(
  contract: TaskContract, components: readonly RelationalComponent[], relations: readonly GoalRelation[],
  exposures: readonly SourceExposureDescriptor[], scopeStatus: TaskEvidenceReduction["scope_status"]
): readonly TaskOperandGap[] {
  const goals = contract.premise_goals ?? [];
  const viable = components.flatMap((component) => component.viable);
  const obligations: OperandObligation[] = [];
  for (const relation of relations) {
    const goal = goals.find((candidate) => candidate.goal_id === relation.goal_id)!;
    const missing = missingPremise(goal, goals, relation, viable);
    if (missing !== null) obligations.push(missing);
  }
  obligations.push(...joinCounterpartObligations(relations));
  const endpoints = selectEndpointGoals(goals);
  const hasEndpointEvidence = goals.some((goal) => goal.endpoint_order !== undefined) ||
    relations.some((relation) => endpoints?.some((goal) => goal.goal_id === relation.goal_id) &&
      relation.rows.some((row) => row.windows.length > 0));
  const defaultWs = inferDefaultWorkspaceId(viable, exposures);
  const exposureByPin = new Map<string, SourceExposureDescriptor[]>();
  for (const exposure of exposures) {
    const key = versionedPinKey(exposure, defaultWs), group = exposureByPin.get(key) ?? [];
    group.push(exposure);
    exposureByPin.set(key, group);
  }
  for (const obs of viable) {
    const matched = goals.filter((goal) => evaluatePremiseGoalRow(obs, goal, goals).status !== "unwitnessed");
    obligations.push(...observationObligations(obs, matched, goals, hasEndpointEvidence ? endpoints : null, contract));
    const pinExposures = exposureByPin.get(versionedPinKey(obs, defaultWs)) ?? [];
    for (const direction of ["before", "after"] as const) {
      if (!truncatesObservation(obs, pinExposures, direction)) continue;
      obligations.push({
        kind: "truncated_carrier_boundary", goal_id: matched[0]?.goal_id ?? null,
        observation_id: obs.observation_id, root_id: obs.root_id, direction
      });
    }
  }
  const discovery = scopeStatus === "open" ? openScopeDiscoveryObligation(contract.objective) : null;
  if (discovery !== null) obligations.push(discovery);
  const gaps = obligations.map((item) => identifyOperandGap(contract.task_revision, item));
  return [...new Map(gaps.map((gap) => [gap.gap_id, gap])).values()];
}

function missingPremise(
  goal: PremiseGoal, goals: readonly PremiseGoal[], relation: GoalRelation, viable: readonly GroundedObservation[]
): OperandObligation | null {
  const complete = relation.rows.some((row) => row.status === "witnessed" &&
    relation.join_vars.every((key) => readJoinDomainValue(row.bindings, key) !== undefined));
  if (complete) return null;
  const candidates = viable.flatMap((obs) => {
    const row = evaluatePremiseGoalRow(obs, goal, goals);
    return row.targeted ? [{ obs, row }] : [];
  });
  const missing = (keys: readonly string[], values: readonly (readonly string[])[]): readonly string[] =>
    candidates.length === 0 ? keys : [...new Set(values.flat())].sort();
  return {
    kind: "unwitnessed_premise_goal", goal_id: goal.goal_id,
    missing_bindings: missing([...Object.keys(goal.required_bindings ?? {}), ...relation.join_vars], candidates.map(({ obs, row }) =>
      [...row.missing_bindings, ...relation.join_vars.filter((key) => readJoinDomainValue(obs.bindings, key) === undefined)])),
    missing_output_vars: missing(goal.output_vars ?? [], candidates.map(({ row }) => row.missing_output_vars)),
    candidate_observation_ids: [...new Set([...relation.rows.flatMap((row) => row.observation_ids), ...candidates.map(({ obs }) => obs.observation_id)])].sort()
  };
}

function joinCounterpartObligations(relations: readonly GoalRelation[]): OperandObligation[] {
  const result: OperandObligation[] = [];
  for (const target of relations) {
    for (const joinVar of target.join_vars) {
      const seen = new Set(target.rows.filter((row) => row.status === "witnessed").map((row) => row.bindings[joinVar]));
      for (const witness of relations) {
        if (witness === target || !witness.join_vars.includes(joinVar)) continue;
        const missing = new Map<string, Set<string>>();
        for (const row of witness.rows) {
          if (row.status !== "witnessed") continue;
          const value = row.bindings[joinVar];
          if (value === undefined || seen.has(value)) continue;
          const witnesses = missing.get(value) ?? new Set<string>();
          for (const id of row.observation_ids) witnesses.add(id);
          missing.set(value, witnesses);
        }
        for (const [value, witnesses] of missing) {
          result.push({
            kind: "missing_join_counterpart", goal_id: target.goal_id, join_var: joinVar, bound_value: value,
            witness_goal_id: witness.goal_id, witness_observation_ids: [...witnesses].sort()
          });
        }
      }
    }
  }
  return result;
}

function observationObligations(
  obs: GroundedObservation, matched: readonly PremiseGoal[], goals: readonly PremiseGoal[],
  endpoints: ReturnType<typeof selectEndpointGoals>, contract: TaskContract
): readonly OperandObligation[] {
  const gaps: OperandObligation[] = [];
  for (const goal of matched.length > 0 ? matched : [null]) {
    const goalId = goal?.goal_id ?? null;
    const missing = goal === null ? [] : evaluatePremiseGoalRow(obs, goal, goals).missing_output_vars;
    if (missing.length > 0 || obs.referent_resolution === "collective_or_deictic") {
      gaps.push({
        kind: "unresolved_collective_or_deictic_referent", goal_id: goalId, observation_id: obs.observation_id,
        root_id: obs.root_id, unbound_vars: missing
      });
    }
    const role = goal !== null && endpoints?.[0] === goal ? "start"
      : goal !== null && endpoints?.[1] === goal ? "end"
      : contract.objective.kind === "latest" || contract.temporal_requirement.kind !== "any" ? "event" : null;
    if (role !== null && observationDayWindow(obs) === null) {
      gaps.push({ kind: "undated_temporal_endpoint", goal_id: goalId, observation_id: obs.observation_id, endpoint_role: role });
    }
  }
  return gaps;
}

function truncatesObservation(
  obs: GroundedObservation, exposures: readonly SourceExposureDescriptor[], direction: "before" | "after"
): boolean {
  const { abs_start: start, abs_end: end } = obs.mention_span;
  return exposures.some((exp) => {
    if (direction === "before") return exp.more_before === true && start === exp.start_byte &&
      !exposures.some((other) => other.start_byte < start && other.end_byte >= start);
    return exp.more_after === true && end === exp.end_byte &&
      !exposures.some((other) => other.start_byte <= end && other.end_byte > end);
  });
}
