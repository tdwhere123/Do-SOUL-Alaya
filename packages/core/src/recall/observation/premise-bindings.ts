import type { GroundedObservation, PremiseGoal, VariableBindings } from "@do-soul/alaya-protocol";

type BoundPremise = Readonly<{
  bindings?: Readonly<VariableBindings> | undefined;
  goal_ids?: readonly string[] | undefined;
}>;

export function normalizeBindingValue(value: string): string {
  return value.normalize("NFKC").trim().toLowerCase();
}

export function readBinding(bindings: Readonly<VariableBindings> | undefined, key: string): string | undefined {
  return bindings !== undefined && Object.hasOwn(bindings, key) ? bindings[key] : undefined;
}

function conflictsWithConstants(premise: BoundPremise, goal: PremiseGoal): boolean {
  return Object.entries(goal.required_bindings ?? {}).some(([key, expected]) => {
    const actual = readBinding(premise.bindings, key);
    return actual !== undefined && normalizeBindingValue(actual) !== normalizeBindingValue(expected);
  });
}

export function matchesPremiseGoal(premise: BoundPremise, goal: PremiseGoal): boolean {
  if (conflictsWithConstants(premise, goal)) return false;
  if (premise.goal_ids?.includes(goal.goal_id) === true) return true;
  return goal.required_bindings !== undefined && premise.bindings !== undefined &&
    Object.keys(goal.required_bindings).every((key) => readBinding(premise.bindings, key) !== undefined);
}

export function hasConflictingPremiseBindings(obs: GroundedObservation, goals: readonly PremiseGoal[]): boolean {
  if (obs.bindings === undefined || goals.length === 0) return false;
  const targeted = goals.filter((goal) => (obs.goal_ids?.length ?? 0) > 0
    ? obs.goal_ids!.includes(goal.goal_id)
    : Object.keys(goal.required_bindings ?? {}).some((key) => readBinding(obs.bindings, key) !== undefined));
  return targeted.length > 0 && targeted.every((goal) => conflictsWithConstants(obs, goal));
}
