import {
  canonicalJson, compareObservationInstants, normalizeObservationInstantToUtc,
  type PremiseGuardExpr, type TaskContract,
  type GroundedObservation, type PremiseGoal, type RelationalJoinSummary, type SynthesizedComponentSummary, type VariableBindings
} from "@do-soul/alaya-protocol";
import { evalGuard, evalGuard3, prepareGuardWorldModel, type GuardWorldModel } from "./guard-model.js";
import { versionedPinKey } from "./physical-interval-coverage.js";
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

export function summarizePremiseJoin(
  contract: TaskContract,
  components: readonly RelationalComponent[],
  guardModel?: GuardWorldModel
) {
  const goals = contract.premise_goals ?? [];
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
  const joinedRows = new Set<GoalRow>();
  for (const relation of relations) {
    if (relation.join_vars.length === 0) continue;
    const keys = new Set(matched.map((bindings) => canonicalJson(projectBindings(bindings, relation.join_vars))));
    for (const row of relation.rows) {
      if (participatesInJoin(row, relation.join_vars, keys)) joinedRows.add(row);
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
  const endpointProjection = resolveGoalDayRange(contract, relations, matched, components, guardModel);
  const dayRange = endpointProjection.range;
  const summary: RelationalJoinSummary = {
    goal_satisfaction: goalSatisfaction, joined_bindings: matched, partial_bindings: partialBindings,
    goal_pair_day_range: dayRange,
    conditional_endpoint_alternatives: endpointProjection.alternatives,
    goal_pair_day_delta: dayRange !== null && dayRange[0] === dayRange[1] ? dayRange[0] : null
  };
  return { summary, relations };
}

function participatesInJoin(row: GoalRow, vars: readonly string[], matchedKeys: ReadonlySet<string>): boolean {
  return isCompleteWitness(row, vars) && matchedKeys.has(canonicalJson(projectBindings(row.bindings, vars)));
}

export function selectEndpointGoals(goals: readonly PremiseGoal[]): readonly [PremiseGoal, PremiseGoal] | null {
  const starts = goals.filter((goal) => goal.endpoint_order === 0);
  const ends = goals.filter((goal) => goal.endpoint_order === 1);
  if (starts.length === 1 && ends.length === 1) return [starts[0]!, ends[0]!];
  return goals.length === 2 && starts.length === 0 && ends.length === 0 &&
    goals.every((goal) => (goal.join_vars?.length ?? 0) === 0) ? [goals[0]!, goals[1]!] : null;
}

type EndpointAlternative = NonNullable<RelationalJoinSummary["conditional_endpoint_alternatives"]>[number];
type EndpointRow = Readonly<{
  obs: GroundedObservation; bindings: Bindings; interval: DayWindow; witnessed: boolean;
}>;

function resolveGoalDayRange(
  contract: TaskContract, relations: readonly GoalRelation[], matched: readonly Bindings[],
  components: readonly RelationalComponent[], guardModel?: GuardWorldModel
): Readonly<{ range: readonly [number, number] | null; alternatives: readonly EndpointAlternative[] }> {
  const goals = contract.premise_goals ?? [], endpoints = selectEndpointGoals(goals);
  if (endpoints === null) return { range: null, alternatives: [] };
  const [startGoal, endGoal] = endpoints;
  const startVars = relations.find((relation) => relation.goal_id === startGoal.goal_id)!.join_vars;
  const endVars = relations.find((relation) => relation.goal_id === endGoal.goal_id)!.join_vars;
  const starts = endpointRows(startGoal, startVars, contract, components);
  const ends = endpointRows(endGoal, endVars, contract, components);
  const shared = startVars.filter((key) => endVars.includes(key));
  const remainderRelations = relations.filter(({ goal_id }) =>
    goal_id !== startGoal.goal_id && goal_id !== endGoal.goal_id);
  const witnessedRemainder = joinWitnessedRelations(remainderRelations);
  const obsById = new Map(components.flatMap(({ viable }) => viable.map((obs) => [obs.observation_id, obs] as const)));
  let confirmedRange: readonly [number, number] | null = null;
  const alternatives: EndpointAlternative[] = [];
  for (const start of starts) {
    for (const end of ends) {
      if (sameWitnessSpan(start.obs, end.obs)) continue;
      if (shared.some((key) => start.bindings[key] !== end.bindings[key])) continue;
      const bindings = { ...start.bindings, ...end.bindings };
      const range = orderedDayRange(start.interval, end.interval);
      if (range === null) continue;
      const bindingsCompatible = (assignment: Bindings): boolean =>
        Object.entries(bindings).every(([key, value]) => assignment[key] === undefined || assignment[key] === value);
      if (start.witnessed && end.witnessed) {
        const remainderOk = remainderRelations.length === 0 || witnessedRemainder.some(bindingsCompatible);
        const endpointOk = startVars.length + endVars.length === 0 ||
          matched.some((assignment) => Object.keys(bindings).every((key) => assignment[key] === bindings[key]));
        if (remainderOk && endpointOk) {
          confirmedRange = confirmedRange === null ? range
            : [Math.min(confirmedRange[0], range[0]), Math.max(confirmedRange[1], range[1])];
        }
      } else if (endpointsJointlySatisfiableInWorld(start.obs, end.obs, remainderRelations, bindings, obsById, guardModel)) {
        alternatives.push({
          bindings, day_range: range,
          endpoints: [
            { goal_id: startGoal.goal_id, observation_id: start.obs.observation_id, day_interval: start.interval },
            { goal_id: endGoal.goal_id, observation_id: end.obs.observation_id, day_interval: end.interval }
          ],
          guards: [start, end].filter((row) => !row.witnessed).map(({ obs }) => ({
            kind: "category_match" as const, observation_id: obs.observation_id, required_value: true as const
          }))
        });
      }
    }
  }
  return { range: confirmedRange, alternatives };
}

function collectObsGuards(obs: GroundedObservation): PremiseGuardExpr[] {
  const guards: PremiseGuardExpr[] = [];
  if (typeof obs.subject_match !== "string") guards.push(obs.subject_match.guard);
  if (typeof obs.category_match !== "string") guards.push(obs.category_match.guard);
  if (obs.realization_guard !== undefined) guards.push(obs.realization_guard);
  return guards;
}

function remainderSupportsWorld(
  remainderRelations: readonly GoalRelation[], bindings: Bindings,
  obsById: ReadonlyMap<string, GroundedObservation>, world: ReadonlyMap<string, boolean> | null,
  forcedLiterals?: ReadonlyMap<string, boolean>
): boolean {
  const compatible = (row: GoalRow): boolean =>
    row.missing_vars === undefined &&
    Object.entries(bindings).every(([k, v]) => row.bindings[k] === undefined || row.bindings[k] === v);
  const obsPasses = (row: GoalRow, obs: GroundedObservation): boolean => {
    const guards = collectObsGuards(obs);
    if (row.status !== "witnessed" && guards.length === 0) return false;
    if (world !== null) return guards.every((g) => evalGuard(g, world));
    return guards.every((g) => evalGuard3(g, forcedLiterals ?? new Map()) !== "false");
  };
  return remainderRelations.every((rel) => rel.rows.some((row) =>
    compatible(row) && row.observation_ids.some((id) => {
      const obs = obsById.get(id);
      return obs !== undefined && obsPasses(row, obs);
    })
  ));
}

function endpointsJointlySatisfiableInWorld(
  startObs: GroundedObservation, endObs: GroundedObservation, remainderRelations: readonly GoalRelation[],
  bindings: Bindings, obsById: ReadonlyMap<string, GroundedObservation>, guardModel?: GuardWorldModel
): boolean {
  const endpointGuards = [...collectObsGuards(startObs), ...collectObsGuards(endObs)];
  if (guardModel?.mode === "exact_under_guard_model") {
    return guardModel.worlds.some((world) =>
      endpointGuards.every((g) => evalGuard(g, world)) &&
      remainderSupportsWorld(remainderRelations, bindings, obsById, world)
    );
  }
  const forced = guardModel?.forcedLiterals ?? new Map<string, boolean>();
  if (guardModel?.mode === "sound_interval_only" && guardModel.constraintSatisfiability === "proven_unsatisfiable") return false;
  if (endpointGuards.some((g) => evalGuard3(g, forced) === "false")) return false;
  if (!remainderSupportsWorld(remainderRelations, bindings, obsById, null, forced)) return false;
  const localModel = prepareGuardWorldModel([], endpointGuards);
  return localModel.mode !== "exact_under_guard_model" ||
    localModel.worlds.some((w) => [...forced].every(([k, v]) => w.get(k) === v) &&
      endpointGuards.every((g) => evalGuard(g, w)));
}

function endpointRows(
  goal: PremiseGoal, joinVars: readonly string[], contract: TaskContract, components: readonly RelationalComponent[]
): EndpointRow[] {
  return components.flatMap(({ summary, viable, confirmed }) => viable.flatMap((obs) => {
    const interval = observationDayWindow(obs);
    const row = evaluatePremiseGoalRow(obs, goal, contract.premise_goals ?? []);
    if (interval === null || row.status !== "witnessed" ||
      joinVars.some((key) => readJoinDomainValue(obs.bindings, key) === undefined)) return [];
    const witnessed = summary.qualification === "true" && confirmed.includes(obs);
    const anchoredCandidate = obs.category_match !== "false" &&
      obs.subject_match !== "false" && obs.subject_match !== "unknown" &&
      obs.task_revision === contract.task_revision && obs.temporal_reading.kind === "interval" &&
      obs.realization_state !== "unknown" &&
      contract.allowed_realization_states.includes(obs.realization_state) &&
      (obs.referent_resolution !== "collective_or_deictic") &&
      (joinVars.length > 0 || readJoinDomainValue(obs.bindings, "actor") !== undefined ||
        readJoinDomainValue(obs.bindings, "referent") !== undefined) &&
      (contract.temporal_requirement.kind === "any" ||
        (obs.temporal_reading.kind === "interval" &&
          compareObservationInstants(contract.temporal_requirement.start_iso, obs.temporal_reading.start_iso) !== 1 &&
          compareObservationInstants(obs.temporal_reading.end_iso, contract.temporal_requirement.end_iso) !== 1));
    return witnessed || anchoredCandidate ? [{ obs, bindings: projectBindings(obs.bindings ?? {}, joinVars), interval, witnessed }] : [];
  }));
}

function sameWitnessSpan(a: GroundedObservation, b: GroundedObservation): boolean {
  return a.observation_id === b.observation_id || (versionedPinKey(a) === versionedPinKey(b) &&
    a.mention_span.abs_start === b.mention_span.abs_start && a.mention_span.abs_end === b.mention_span.abs_end);
}

function orderedDayRange(start: DayWindow, end: DayWindow): readonly [number, number] | null {
  const min = computeUtcCalendarDayDiff(start[1], end[0]), max = computeUtcCalendarDayDiff(start[0], end[1]);
  return min === null || max === null || max < 0 ? null : [Math.max(0, min), max];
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
      if (!isCompleteWitness(row, join_vars)) continue;
      const tuple = projectBindings(row.bindings, join_vars);
      bindings.set(canonicalJson(tuple), tuple);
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
