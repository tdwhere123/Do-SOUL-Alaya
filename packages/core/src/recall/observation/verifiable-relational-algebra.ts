import {
  canonicalJson, normalizeObservationInstantToUtc,
  type GroundedObservation, type PremiseGoal, type RelationalJoinSummary, type SynthesizedComponentSummary, type VariableBindings
} from "@do-soul/alaya-protocol";
import { evaluatePremiseGoalRow, readJoinDomainValue } from "./premise-bindings.js";

type Bindings = Readonly<VariableBindings>;
type DayWindow = readonly [string, string];
export type RelationalComponent = Readonly<{
  summary: SynthesizedComponentSummary;
  representative: GroundedObservation;
  viable: readonly GroundedObservation[];
  confirmed: readonly GroundedObservation[];
  confirmed_bindings: Bindings;
}>;
type GoalRow = Readonly<{
  component_id: string; status: "witnessed" | "candidate"; bindings: Bindings;
  observation_ids: readonly string[]; windows: readonly DayWindow[]; missing_vars?: readonly string[];
}>;
export type GoalRelation = Readonly<{ goal_id: string; join_vars: readonly string[]; rows: readonly GoalRow[] }>;

export function mergeConsistentBindings(observations: readonly GroundedObservation[]): Bindings {
  const consistent = new Map<string, string>(), conflicted = new Set<string>();
  for (const { bindings } of observations) {
    for (const key of Object.keys(bindings ?? {})) {
      const value = readJoinDomainValue(bindings, key), previous = consistent.get(key);
      if (value === undefined) continue;
      if (previous !== undefined && previous !== value) conflicted.add(key);
      else consistent.set(key, value);
    }
  }
  for (const key of conflicted) consistent.delete(key);
  return Object.fromEntries(consistent);
}

export function summarizePremiseJoin(goals: readonly PremiseGoal[], components: readonly RelationalComponent[]) {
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
  const partialBindings = relations.flatMap((relation) => relation.rows
    .filter((row) => row.missing_vars !== undefined || (relation.join_vars.length > 0 && !participatesInJoin(row, relation, solutions)))
    .map(({ component_id, status, bindings, missing_vars }) => ({
      goal_id: relation.goal_id, component_id, status, bindings, ...(missing_vars === undefined ? {} : { missing_vars })
    })));
  const dayRange = hasSharedVariables && solutions.length === 0 ? null : resolveGoalDayRange(goals, relations, solutions);
  const summary: RelationalJoinSummary = {
    goal_satisfaction: goalSatisfaction, joined_bindings: solutions, partial_bindings: partialBindings,
    goal_pair_day_range: dayRange,
    goal_pair_day_delta: dayRange !== null && dayRange[0] === dayRange[1] ? dayRange[0] : null
  };
  return { summary, relations };
}

function participatesInJoin(row: GoalRow, relation: GoalRelation, solutions: readonly Bindings[]): boolean {
  return isCompleteWitness(row, relation.join_vars) && solutions.some((bindings) => relation.join_vars.every(
    (key) => readJoinDomainValue(bindings, key) === readJoinDomainValue(row.bindings, key)
  ));
}

export function selectEndpointGoals(goals: readonly PremiseGoal[]): readonly [PremiseGoal, PremiseGoal] | null {
  const starts = goals.filter((goal) => goal.endpoint_order === 0);
  const ends = goals.filter((goal) => goal.endpoint_order === 1);
  if (starts.length === 1 && ends.length === 1) return [starts[0]!, ends[0]!];
  return goals.length === 2 ? [goals[0]!, goals[1]!] : null;
}

function resolveGoalDayRange(
  goals: readonly PremiseGoal[], relations: readonly GoalRelation[], solutions: readonly Bindings[]
): readonly [number, number] | null {
  const endpoints = selectEndpointGoals(goals);
  if (endpoints === null) return null;
  const [start, end] = endpoints.map((goal) => {
    const relation = relations.find((candidate) => candidate.goal_id === goal.goal_id)!;
    const days = new Map<string, DayWindow>();
    for (const row of relation.rows) {
      if (row.status !== "witnessed" || (relation.join_vars.length > 0 && !participatesInJoin(row, relation, solutions))) continue;
      for (const window of row.windows) days.set(canonicalJson(window), window);
    }
    return days.size === 1 ? [...days.values()][0] : undefined;
  });
  if (start === undefined || end === undefined) return null;
  const min = computeUtcCalendarDayDiff(start[1], end[0]);
  const max = computeUtcCalendarDayDiff(start[0], end[1]);
  return min === null || max === null ? null : [min, max];
}

export function observationDayWindow(obs: GroundedObservation): DayWindow | null {
  const reading = obs.temporal_reading;
  const interval = reading.kind === "interval" ? reading : undefined;
  const effective = obs.effective_at_iso && normalizeObservationInstantToUtc(obs.effective_at_iso);
  const start = effective || (interval && normalizeObservationInstantToUtc(interval.start_iso));
  const end = effective || (interval && normalizeObservationInstantToUtc(interval.end_iso));
  if (!start || !end) return null;
  return [`${start.slice(0, 10)}T00:00:00Z`, `${end.slice(0, 10)}T00:00:00Z`];
}

function buildGoalRelation(
  goal: PremiseGoal, allGoals: readonly PremiseGoal[], joinVars: readonly string[], components: readonly RelationalComponent[]
): GoalRelation {
  const rows: GoalRow[] = [];
  for (const { summary, viable, confirmed, confirmed_bindings } of components) {
    const evaluate = (obs: GroundedObservation, bindings: Bindings) =>
      evaluatePremiseGoalRow({ ...obs, bindings: { ...bindings, ...obs.bindings } }, goal, allGoals);
    const witnesses = summary.qualification === "true"
      ? confirmed.filter((obs) => evaluate(obs, confirmed_bindings).status === "witnessed") : [];
    const candidates = viable.map((obs) => ({ obs, match: evaluate(obs, summary.bindings) }))
      .filter(({ match }) => match.status !== "unwitnessed");
    if (witnesses.length === 0 && candidates.length === 0) continue;
    const witnessed = witnesses.length > 0;
    const bindings = witnessed ? confirmed_bindings : summary.bindings;
    const missing = witnessed ? [] : [...new Set(candidates.flatMap(({ match }) => match.missing_output_vars))];
    rows.push({
      component_id: summary.component_id, status: witnessed ? "witnessed" : "candidate",
      observation_ids: witnessed ? witnesses.map((obs) => obs.observation_id) : candidates.map(({ obs }) => obs.observation_id),
      windows: witnesses.flatMap((obs) => { const days = observationDayWindow(obs); return days === null ? [] : [days]; }),
      bindings: projectBindings(bindings, [...new Set([...joinVars, ...(goal.output_vars ?? [])])]),
      ...(missing.length === 0 ? {} : { missing_vars: missing })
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
      if (isCompleteWitness(row, join_vars)) bindings.set(canonicalJson(projectBindings(row.bindings, join_vars)), projectBindings(row.bindings, join_vars));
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

export function computeUtcCalendarDayDiff(earlierIso: string, laterIso: string): number | null {
  const earlier = normalizeObservationInstantToUtc(earlierIso), later = normalizeObservationInstantToUtc(laterIso);
  if (earlier === undefined || later === undefined) return null;
  const midnight = (iso: string): number => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
  return (midnight(later) - midnight(earlier)) / 86_400_000;
}
