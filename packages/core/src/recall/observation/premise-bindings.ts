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

/** Reads a join-variable domain value, rejecting empty strings and degenerate variable-identifier self-bindings. */
export function readJoinDomainValue(bindings: Readonly<VariableBindings> | undefined, key: string): string | undefined {
  const raw = readBinding(bindings, key);
  if (raw === undefined) return undefined;
  const norm = normalizeBindingValue(raw);
  if (norm.length === 0 || norm === normalizeBindingValue(key)) return undefined;
  return norm;
}

function conflictsWithConstants(premise: BoundPremise, goal: PremiseGoal): boolean {
  return Object.entries(goal.required_bindings ?? {}).some(([key, expected]) => {
    const actual = readBinding(premise.bindings, key);
    return actual !== undefined && normalizeBindingValue(actual) !== normalizeBindingValue(expected);
  });
}

function sameRequiredBindings(
  left: Readonly<VariableBindings> | undefined,
  right: Readonly<VariableBindings> | undefined
): boolean {
  const lEntries = Object.entries(left ?? {}).map(([k, v]) => [k, normalizeBindingValue(v)] as const).sort((a, b) => a[0].localeCompare(b[0]));
  const rEntries = Object.entries(right ?? {}).map(([k, v]) => [k, normalizeBindingValue(v)] as const).sort((a, b) => a[0].localeCompare(b[0]));
  if (lEntries.length !== rEntries.length) return false;
  return lEntries.every(([k, v], i) => rEntries[i]![0] === k && rEntries[i]![1] === v);
}

export function matchesPremiseGoal(
  premise: BoundPremise,
  goal: PremiseGoal,
  allGoals?: readonly PremiseGoal[]
): boolean {
  if (conflictsWithConstants(premise, goal)) return false;
  const req = goal.required_bindings;
  if (req !== undefined && Object.keys(req).length > 0) {
    if (premise.bindings === undefined || !Object.keys(req).every((key) => readBinding(premise.bindings, key) !== undefined)) {
      return false;
    }
  }
  if ((premise.goal_ids?.length ?? 0) > 0) {
    return premise.goal_ids!.includes(goal.goal_id);
  }
  if (req === undefined || Object.keys(req).length === 0 || premise.bindings === undefined) return false;
  if (allGoals !== undefined && allGoals.length > 1) {
    const ambiguous = allGoals.filter((other) => sameRequiredBindings(req, other.required_bindings)).length > 1;
    if (ambiguous) return false;
  }
  return true;
}

export function hasConflictingPremiseBindings(obs: GroundedObservation, goals: readonly PremiseGoal[]): boolean {
  if (obs.bindings === undefined || goals.length === 0) return false;
  const targeted = goals.filter((goal) => (obs.goal_ids?.length ?? 0) > 0
    ? obs.goal_ids!.includes(goal.goal_id)
    : Object.keys(goal.required_bindings ?? {}).some((key) => readBinding(obs.bindings, key) !== undefined));
  return targeted.length > 0 && targeted.every((goal) => conflictsWithConstants(obs, goal));
}
