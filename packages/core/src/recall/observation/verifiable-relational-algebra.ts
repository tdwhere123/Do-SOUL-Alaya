import {
  canonicalJson, normalizeObservationInstantToUtc,
  type GroundedObservation, type PremiseGoal, type RelationalJoinSummary, type SynthesizedComponentSummary, type VariableBindings
} from "@do-soul/alaya-protocol";
import { versionedPinKey } from "./physical-interval-coverage.js";
import { evaluatePremiseGoalRow, normalizeBindingValue, readJoinDomainValue } from "./premise-bindings.js";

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
  join_aliases?: Readonly<{ key: string; values: readonly string[] }>;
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
  const matched = hasSharedVariables ? joinWitnessedRelations(relations) : [];
  const joinedRows = new Map<GoalRow, readonly string[]>();
  for (const relation of relations) {
    if (relation.join_vars.length === 0) continue;
    const keys = new Set(matched.map((bindings) => canonicalJson(projectBindings(bindings, relation.join_vars))));
    for (const row of relation.rows) {
      if (participatesInJoin(row, relation.join_vars, keys)) joinedRows.set(row, relation.join_vars);
    }
  }
  const goalSatisfaction = relations.map(({ goal_id, rows }) => ({
    goal_id,
    status: rows.some((row) => row.status === "witnessed") ? "witnessed" as const
      : rows.length > 0 ? "candidate" as const : "unwitnessed" as const,
    component_ids: rows.map((row) => row.component_id)
  }));
  const partialBindings = relations.flatMap((relation) => relation.rows
    .filter((row) => row.missing_vars !== undefined || (relation.join_vars.length > 0 && !joinedRows.has(row)))
    .map(({ component_id, status, bindings, missing_vars }) => ({
      goal_id: relation.goal_id, component_id, status, bindings, ...(missing_vars === undefined ? {} : { missing_vars })
    })));
  const dayRange = hasSharedVariables && matched.length === 0 ? null : resolveGoalDayRange(goals, relations, joinedRows, components);
  const summary: RelationalJoinSummary = {
    goal_satisfaction: goalSatisfaction, joined_bindings: canonicalizeJoinSolutions(matched, joinedRows), partial_bindings: partialBindings,
    goal_pair_day_range: dayRange,
    goal_pair_day_delta: dayRange !== null && dayRange[0] === dayRange[1] ? dayRange[0] : null
  };
  return { summary, relations };
}

function participatesInJoin(row: GoalRow, vars: readonly string[], matchedKeys: ReadonlySet<string>): boolean {
  return isCompleteWitness(row, vars) && joinTuples(row, vars).some((tuple) => matchedKeys.has(canonicalJson(tuple)));
}

export function selectEndpointGoals(goals: readonly PremiseGoal[]): readonly [PremiseGoal, PremiseGoal] | null {
  const starts = goals.filter((goal) => goal.endpoint_order === 0);
  const ends = goals.filter((goal) => goal.endpoint_order === 1);
  if (starts.length === 1 && ends.length === 1) return [starts[0]!, ends[0]!];
  return goals.length === 2 && starts.length === 0 && ends.length === 0 &&
    goals.every((goal) => (goal.join_vars?.length ?? 0) === 0) ? [goals[0]!, goals[1]!] : null;
}

function resolveGoalDayRange(
  goals: readonly PremiseGoal[], relations: readonly GoalRelation[], joinedRows: ReadonlyMap<GoalRow, readonly string[]>,
  components: readonly RelationalComponent[]
): readonly [number, number] | null {
  const endpoints = selectEndpointGoals(goals);
  if (endpoints === null) return null;
  const witnessIds = new Set<string>();
  const [start, end] = endpoints.map((goal) => {
    const relation = relations.find((candidate) => candidate.goal_id === goal.goal_id)!;
    const days = new Map<string, DayWindow>();
    for (const row of relation.rows) {
      if (row.status !== "witnessed" || (relation.join_vars.length > 0 && !joinedRows.has(row))) continue;
      for (const id of row.observation_ids) witnessIds.add(id);
      for (const window of row.windows) days.set(canonicalJson(window), window);
    }
    const windows = [...days.values()];
    if (days.size <= 1) return windows[0];
    const exactDays = windows.filter(([startDay, endDay]) => startDay === endDay);
    const exactDay = exactDays.length === 1 ? exactDays[0] : undefined;
    return exactDay !== undefined && windows.every(([, endDay]) => endDay >= exactDay[0]) ? exactDay : undefined;
  });
  if (start === undefined || end === undefined) return null;
  if (witnessIds.size === 1) return null;
  const witnessSpans = new Set<string>();
  for (const { confirmed } of components) {
    for (const obs of confirmed) {
      if (witnessIds.has(obs.observation_id)) {
        witnessSpans.add(canonicalJson([versionedPinKey(obs), obs.mention_span.abs_start, obs.mention_span.abs_end]));
      }
    }
  }
  // Different extraction IDs for one source span still describe a single witness.
  if (witnessSpans.size === 1) return null;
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
    const joinAliases = witnessed && joinVars.length === 1 ? collectJoinAliases(joinVars[0]!, bindings, witnesses, goal) : undefined;
    rows.push({
      component_id: summary.component_id, status: witnessed ? "witnessed" : "candidate",
      observation_ids: witnessed ? witnesses.map((obs) => obs.observation_id) : candidates.map(({ obs }) => obs.observation_id),
      windows: witnesses.flatMap((obs) => { const days = observationDayWindow(obs); return days === null ? [] : [days]; }),
      bindings: projectBindings(bindings, [...new Set([...joinVars, ...(goal.output_vars ?? [])])]),
      ...(joinAliases === undefined ? {} : { join_aliases: joinAliases }),
      ...(missing.length === 0 ? {} : { missing_vars: missing })
    });
  }
  return { goal_id: goal.goal_id, join_vars: joinVars, rows };
}

function collectJoinAliases(key: string, bindings: Bindings, witnesses: readonly GroundedObservation[], goal: PremiseGoal): GoalRow["join_aliases"] {
  const primary = readJoinDomainValue(bindings, key);
  if (primary === undefined) return undefined;
  const actors = new Set([goal.required_bindings?.actor, ...witnesses.map((obs) => obs.bindings?.actor)]
    .flatMap((actor) => actor === undefined ? [] : [normalizeBindingValue(actor)]));
  const values = new Set([primary]);
  for (const { compatibility_keys } of witnesses) {
    for (const alias of compatibility_keys) {
      const value = readJoinDomainValue({ [key]: alias }, key);
      if (value !== undefined && !actors.has(value)) values.add(value);
    }
  }
  return values.size > 1 ? { key, values: [...values] } : undefined;
}

/** The primary binding comes first and anchors any counterpart probe. */
export function joinDomainValues(row: GoalRow, key: string): readonly string[] {
  if (row.join_aliases?.key === key) return row.join_aliases.values;
  const value = readJoinDomainValue(row.bindings, key);
  return value === undefined ? [] : [value];
}

function joinTuples(row: GoalRow, vars: readonly string[]): readonly Bindings[] {
  if (vars.length !== 1) return [projectBindings(row.bindings, vars)];
  const key = vars[0]!;
  return joinDomainValues(row, key).map((value) => ({ [key]: value }));
}

function joinWitnessedRelations(relations: readonly GoalRelation[]): readonly Bindings[] {
  let solutions: Bindings[] = [{}];
  const boundVars = new Set<string>();
  const complete = relations.map(({ join_vars, rows }) => {
    const bindings = new Map<string, Bindings>();
    for (const row of rows) {
      if (!isCompleteWitness(row, join_vars)) continue;
      for (const tuple of joinTuples(row, join_vars)) bindings.set(canonicalJson(tuple), tuple);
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

function canonicalizeJoinSolutions(solutions: readonly Bindings[], joinedRows: ReadonlyMap<GoalRow, readonly string[]>): readonly Bindings[] {
  const classesByKey = new Map<string, Map<string, Set<string>>>();
  // Build equivalence classes after matching so aliases cannot manufacture a join with no common witness value.
  for (const { join_aliases } of joinedRows.keys()) {
    if (join_aliases === undefined) continue;
    const { key, values } = join_aliases;
    const classes = classesByKey.get(key) ?? new Map<string, Set<string>>();
    for (const value of values) {
      if (!classes.has(value)) classes.set(value, new Set([value]));
    }
    for (const value of values.slice(1)) mergeValueClasses(classes, values[0]!, value);
    classesByKey.set(key, classes);
  }
  if (classesByKey.size === 0) return solutions;
  const representatives = new Map<Set<string>, string>();
  for (const [{ bindings }, vars] of joinedRows) {
    for (const key of vars) {
      const primary = bindings[key]!;
      const group = classesByKey.get(key)?.get(primary);
      if (group === undefined) continue;
      const previous = representatives.get(group);
      if (previous === undefined || primary < previous) representatives.set(group, primary);
    }
  }
  const canonical = solutions.map((bindings) => Object.fromEntries(Object.entries(bindings).map(([key, value]) => {
    const group = classesByKey.get(key)?.get(value);
    return [key, group === undefined ? value : representatives.get(group)!];
  })));
  return [...new Map(canonical.map((bindings) => [canonicalJson(bindings), bindings])).values()];
}

function mergeValueClasses(classes: Map<string, Set<string>>, left: string, right: string): void {
  const a = classes.get(left)!, b = classes.get(right)!;
  if (a === b) return;
  const [larger, smaller] = a.size >= b.size ? [a, b] : [b, a];
  for (const value of smaller) {
    larger.add(value);
    classes.set(value, larger);
  }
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
