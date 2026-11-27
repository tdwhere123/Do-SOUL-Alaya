import {
  canonicalJson, normalizeObservationInstantToUtc,
  type GroundedDifferenceEdge, type GroundedObservation, type PremiseGoal, type VariableBindings
} from "@do-soul/alaya-protocol";
import { matchesPremiseGoal, normalizeBindingValue, readJoinDomainValue } from "./premise-bindings.js";
import { buildComponentDeltaPairs } from "./task-evidence-reducer.js";
import type { SynthesizedComponentSummary } from "./verifiable-answer-synthesis.js";

type Bindings = Readonly<VariableBindings>;
type PremiseStatus = "witnessed" | "candidate";
export type RelationalComponent = Readonly<{
  summary: SynthesizedComponentSummary;
  viable: readonly GroundedObservation[];
  confirmed: readonly GroundedObservation[];
  confirmed_bindings: Bindings;
}>;
type GoalRow = Readonly<{
  component_id: string;
  effective_iso: string | null;
  status: PremiseStatus;
  bindings: Bindings;
}>;
type GoalRelation = Readonly<{ goal_id: string; join_vars: readonly string[]; rows: readonly GoalRow[] }>;

export type RelationalJoinSummary = Readonly<{
  goal_satisfaction: readonly Readonly<{
    goal_id: string; status: PremiseStatus | "unwitnessed"; component_ids: readonly string[];
  }>[];
  joined_bindings: readonly Bindings[];
  partial_bindings: readonly Readonly<{
    goal_id: string; component_id: string; status: PremiseStatus; bindings: Bindings;
  }>[];
  goal_pair_day_delta: number | null;
}>;

export type ExtensiveSum = Readonly<{
  unit: string;
  total: number | null;
  terms: readonly Readonly<{ component_id: string; canonical_key: string; value: number }>[];
  distinctness: "delta_certified" | "e_quotient_distinct";
}>;

export function mergeConsistentBindings(observations: readonly GroundedObservation[]): Bindings {
  const consistent = new Map<string, string>(), conflicted = new Set<string>();
  for (const { bindings } of observations) {
    for (const [key, raw] of Object.entries(bindings ?? {})) {
      const value = normalizeBindingValue(raw), previous = consistent.get(key);
      if (previous !== undefined && previous !== value) conflicted.add(key);
      else consistent.set(key, value);
    }
  }
  for (const key of conflicted) consistent.delete(key);
  return Object.fromEntries(consistent);
}

export function summarizePremiseJoin(
  goals: readonly PremiseGoal[], components: readonly RelationalComponent[]
): RelationalJoinSummary | null {
  if (goals.length === 0) return null;
  const counts = new Map<string, number>();
  for (const goal of goals) {
    for (const key of new Set(goal.join_vars)) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const relations = goals.map((goal) => buildGoalRelation(
    goal, goals, [...new Set(goal.join_vars)].filter((key) => (counts.get(key) ?? 0) > 1).sort(), components
  ));
  const hasSharedVariables = relations.some((relation) => relation.join_vars.length > 0);
  const solutions = hasSharedVariables ? joinWitnessedRelations(relations) : [];
  const goalSatisfaction = relations.map(({ goal_id, rows }) => ({
    goal_id,
    status: rows.some((row) => row.status === "witnessed") ? "witnessed" as const
      : rows.length > 0 ? "candidate" as const : "unwitnessed" as const,
    component_ids: rows.map((row) => row.component_id)
  }));
  const partialBindings = relations.flatMap(({ goal_id, join_vars, rows }) => rows
    .filter((row) => join_vars.length > 0 && !(isCompleteWitness(row, join_vars) &&
      solutions.some((bindings) => join_vars.every((key) => readJoinDomainValue(bindings, key) === readJoinDomainValue(row.bindings, key)))))
    .map(({ component_id, status, bindings }) => ({ goal_id, component_id, status, bindings })));
  const start = relations.length === 2 ? resolveUniqueWitnessedDay(relations[0]!) : null;
  const end = relations.length === 2 ? resolveUniqueWitnessedDay(relations[1]!) : null;
  return {
    goal_satisfaction: goalSatisfaction, joined_bindings: solutions, partial_bindings: partialBindings,
    goal_pair_day_delta: start !== null && end !== null && (!hasSharedVariables || solutions.length > 0)
      ? computeUtcCalendarDayDiff(start, end) : null
  };
}

function resolveUniqueWitnessedDay(relation: GoalRelation): string | null {
  const days = [...new Set(relation.rows
    .filter((row) => row.status === "witnessed" && row.effective_iso !== null)
    .flatMap((row) => {
      const utc = normalizeObservationInstantToUtc(row.effective_iso!);
      return utc === undefined ? [] : [`${utc.slice(0, 10)}T00:00:00Z`];
    }))];
  return days.length === 1 ? days[0]! : null;
}

function buildGoalRelation(
  goal: PremiseGoal, allGoals: readonly PremiseGoal[], joinVars: readonly string[], components: readonly RelationalComponent[]
): GoalRelation {
  const rows: GoalRow[] = [];
  for (const { summary, viable, confirmed, confirmed_bindings } of components) {
    const matches = (obs: GroundedObservation, bindings: Bindings): boolean =>
      matchesPremiseGoal({ goal_ids: obs.goal_ids, bindings: { ...bindings, ...obs.bindings } }, goal, allGoals);
    const witness = summary.qualification === "true" && confirmed.some((obs) => matches(obs, confirmed_bindings));
    if (!witness && !viable.some((obs) => matches(obs, summary.bindings))) continue;
    const bindings = witness ? confirmed_bindings : summary.bindings;
    rows.push({
      component_id: summary.component_id, effective_iso: summary.effective_iso,
      status: witness ? "witnessed" : "candidate", bindings: projectBindings(bindings, joinVars)
    });
  }
  return { goal_id: goal.goal_id, join_vars: joinVars, rows };
}

function joinWitnessedRelations(relations: readonly GoalRelation[]): readonly Bindings[] {
  let solutions: Bindings[] = [{}];
  const boundVars = new Set<string>();
  const complete = relations.map(({ join_vars, rows }) => {
    const bindings = new Map<string, Bindings>();
    for (const row of rows) {
      if (isCompleteWitness(row, join_vars)) bindings.set(canonicalJson(row.bindings), row.bindings);
    }
    return { vars: join_vars, tuples: [...bindings.values()] };
  }).sort((a, b) => a.tuples.length - b.tuples.length);
  for (const { vars, tuples } of complete) {
    const shared = vars.filter((key) => boundVars.has(key));
    const index = new Map<string, Bindings[]>();
    for (const tuple of tuples) {
      const key = canonicalJson(projectBindings(tuple, shared)), bucket = index.get(key) ?? [];
      bucket.push(tuple);
      index.set(key, bucket);
    }
    solutions = solutions.flatMap((left) => (index.get(canonicalJson(projectBindings(left, shared))) ?? [])
      .map((right) => ({ ...left, ...right })));
    if (solutions.length === 0) break;
    for (const key of vars) boundVars.add(key);
  }
  return solutions;
}

function isCompleteWitness(row: GoalRow, keys: readonly string[]): boolean {
  return row.status === "witnessed" && keys.every((key) => readJoinDomainValue(row.bindings, key) !== undefined);
}

function projectBindings(bindings: Bindings, keys: readonly string[]): Bindings {
  return Object.fromEntries(keys.flatMap((key) => {
    const value = readJoinDomainValue(bindings, key);
    return value === undefined ? [] : [[key, value] as const];
  }));
}

export function groupExtensiveSums(
  components: readonly SynthesizedComponentSummary[], certifiedDifferences: readonly GroundedDifferenceEdge[]
): readonly ExtensiveSum[] {
  const byUnit = new Map<string, SynthesizedComponentSummary[]>();
  for (const comp of components) {
    if (comp.superseded || comp.measure?.kind !== "extensive") continue;
    const unit = comp.measure.unit.normalize("NFC").trim(), group = byUnit.get(unit) ?? [];
    const duplicate = group.some((prior) =>
      prior.canonical_key === comp.canonical_key &&
      prior.measure?.value === comp.measure?.value &&
      (prior.effective_iso?.slice(0, 10) ?? "") === (comp.effective_iso?.slice(0, 10) ?? "") &&
      buildComponentDeltaPairs([prior, comp], certifiedDifferences).size === 0
    );
    if (duplicate) continue;
    group.push(comp);
    byUnit.set(unit, group);
  }
  const sums: ExtensiveSum[] = [];
  for (const [unit, group] of byUnit) {
    const terms = group.map(({ component_id, canonical_key, measure }) => ({ component_id, canonical_key, value: measure!.value }));
    const total = terms.reduce((sum, term) => sum + term.value, 0);
    const pairCount = group.length * (group.length - 1) / 2;
    const deltaCertified = buildComponentDeltaPairs(group, certifiedDifferences).size === pairCount;
    sums.push({ unit, total: Number.isFinite(total) ? total : null, terms,
      distinctness: deltaCertified ? "delta_certified" : "e_quotient_distinct" });
  }
  return sums;
}

export function computeUtcCalendarDayDiff(earlierIso: string, laterIso: string): number | null {
  const earlier = normalizeObservationInstantToUtc(earlierIso), later = normalizeObservationInstantToUtc(laterIso);
  if (earlier === undefined || later === undefined) return null;
  const midnight = (iso: string): number => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
  return (midnight(later) - midnight(earlier)) / 86_400_000;
}
