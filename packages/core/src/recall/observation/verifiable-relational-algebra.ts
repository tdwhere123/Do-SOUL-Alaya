import {
  canonicalJson, normalizeObservationInstantToUtc,
  type PremiseGuardExpr, type SourceSemanticResourceLedger, type TaskContract,
  type GroundedObservation, type PremiseGoal, type RelationalJoinSummary, type SynthesizedComponentSummary, type VariableBindings
} from "@do-soul/alaya-protocol";
import { areGuardsJointlySatisfiable, type GuardWorldModel } from "./guard-model.js";
import {
  evaluateSingleObservationDimensions, resolveExplicitObservationInterval, type WorldEvalContext
} from "./mention-component-contraction.js";
import { buildComponentAliasCanonicalizer, type BindingCanonicalizer } from "./observation-identity-quotient.js";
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

export function mergeConsistentBindings(
  observations: readonly GroundedObservation[],
  canonicalize?: BindingCanonicalizer
): Bindings {
  const consistent = new Map<string, string>(), conflicted = new Set<string>();
  for (const obs of observations) {
    const bindings = canonicalize === undefined ? obs.bindings ?? {} : canonicalizeObsBindings(obs, canonicalize);
    for (const key of Object.keys(bindings)) {
      const value = readJoinDomainValue(bindings, key);
      const previous = consistent.get(key);
      if (value === undefined) continue;
      if (previous !== undefined && previous !== value) conflicted.add(key);
      else consistent.set(key, value);
    }
  }
  for (const key of conflicted) consistent.delete(key);
  return Object.fromEntries(consistent);
}

function canonicalizeObsBindings(obs: GroundedObservation, canonicalize: BindingCanonicalizer): Bindings {
  if (obs.bindings === undefined) return {};
  const out: Record<string, string> = {};
  for (const key of Object.keys(obs.bindings)) {
    const value = canonicalize(key, readJoinDomainValue(obs.bindings, key), obs);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

export function summarizePremiseJoin(
  contract: TaskContract,
  components: readonly RelationalComponent[],
  guardModel?: GuardWorldModel,
  canonicalizeArg?: BindingCanonicalizer,
  meter?: SourceSemanticResourceLedger
) {
  const goals = contract.premise_goals ?? [];
  if (goals.length === 0) return null;
  const canonicalize = canonicalizeArg ?? buildComponentAliasCanonicalizer(components.map((component) => component.viable), contract.identity_sort);
  const counts = new Map<string, number>();
  for (const goal of goals) {
    for (const key of new Set(goal.join_vars)) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const relations = goals.map((goal) => buildGoalRelation(
    goal, goals, [...new Set(goal.join_vars)].filter((key) => (counts.get(key) ?? 0) > 1).sort(), components, canonicalize, meter
  ));
  const hasSharedVariables = relations.some((relation) => relation.join_vars.length > 0);
  const matched = hasSharedVariables ? joinWitnessedRelations(relations, meter) : [];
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
    component_ids: [...new Set(rows.map((row) => row.component_id))]
  }));
  const partialBindings = relations.flatMap((relation) => relation.rows
    .filter((row) => row.missing_vars !== undefined || (relation.join_vars.length > 0 && !joinedRows.has(row)))
    .map(({ component_id, status, bindings, missing_vars }) => ({
      goal_id: relation.goal_id, component_id, status, bindings, ...(missing_vars === undefined ? {} : { missing_vars })
    })));
  const endpointProjection = resolveGoalDayRange(contract, relations, matched, components, guardModel, canonicalize, meter);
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
type EndpointCondition = EndpointAlternative["guards"][number];
type EndpointRow = Readonly<{
  obs: GroundedObservation; bindings: Bindings; interval: DayWindow; witnessed: boolean;
  conditions: readonly EndpointCondition[];
}>;

function worldEvalContextFromGuardModel(guardModel?: GuardWorldModel): WorldEvalContext {
  if (guardModel === undefined) return { kind: "conservative", forcedLiterals: new Map() };
  if (guardModel.mode === "sound_interval_only") {
    return { kind: "conservative", forcedLiterals: guardModel.forcedLiterals };
  }
  if (guardModel.worlds.length === 0) return { kind: "conservative", forcedLiterals: new Map() };
  const first = guardModel.worlds[0]!;
  if (guardModel.worlds.length === 1) return { kind: "exact", assignment: first };
  return {
    kind: "conservative",
    forcedLiterals: new Map([...first].filter(([key, value]) => guardModel.worlds.every((world) => world.get(key) === value)))
  };
}

function resolveGoalDayRange(
  contract: TaskContract, relations: readonly GoalRelation[], matched: readonly Bindings[],
  components: readonly RelationalComponent[], guardModel: GuardWorldModel | undefined,
  canonicalize: BindingCanonicalizer, meter?: SourceSemanticResourceLedger
): Readonly<{ range: readonly [number, number] | null; alternatives: readonly EndpointAlternative[] }> {
  const goals = contract.premise_goals ?? [], endpoints = selectEndpointGoals(goals);
  if (endpoints === null) return { range: null, alternatives: [] };
  const [startGoal, endGoal] = endpoints;
  const startVars = relations.find((relation) => relation.goal_id === startGoal.goal_id)!.join_vars;
  const endVars = relations.find((relation) => relation.goal_id === endGoal.goal_id)!.join_vars;
  const ctx = worldEvalContextFromGuardModel(guardModel);
  const starts = endpointRows(startGoal, startVars, contract, components, canonicalize, ctx, meter);
  const ends = endpointRows(endGoal, endVars, contract, components, canonicalize, ctx, meter);
  const shared = startVars.filter((key) => endVars.includes(key));
  const remainderRelations = relations.filter(({ goal_id }) =>
    goal_id !== startGoal.goal_id && goal_id !== endGoal.goal_id);
  const witnessedRemainder = joinWitnessedRelations(remainderRelations, meter);
  const obsById = new Map(components.flatMap(({ viable }) => viable.map((obs) => [obs.observation_id, obs] as const)));
  let confirmedRange: readonly [number, number] | null = null;
  const alternatives: EndpointAlternative[] = [];
  for (const start of starts) {
    for (const end of ends) {
      meter?.charge(1, 0, "relational endpoint pair");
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
      } else if (endpointsJointlySatisfiableInWorld(start, end, contract, remainderRelations, bindings, obsById, guardModel, meter)) {
        alternatives.push({
          bindings, day_range: range,
          endpoints: [
            { goal_id: startGoal.goal_id, observation_id: start.obs.observation_id, day_interval: start.interval },
            { goal_id: endGoal.goal_id, observation_id: end.obs.observation_id, day_interval: end.interval }
          ],
          guards: [...start.conditions, ...end.conditions]
        });
      }
    }
  }
  return { range: confirmedRange, alternatives };
}

function collectObsGuards(obs: GroundedObservation, contract: TaskContract): PremiseGuardExpr[] {
  const guards: PremiseGuardExpr[] = [];
  if (typeof obs.subject_match !== "string") guards.push(obs.subject_match.guard);
  if (typeof obs.category_match !== "string") guards.push(obs.category_match.guard);
  if (obs.realization_guard !== undefined) {
    const effTrue = obs.realization_state === "realized_historical" ? "realized_historical" : "realized_current";
    const allowsTrue = contract.allowed_realization_states.includes(effTrue);
    const allowsFalse = contract.allowed_realization_states.includes("planned_or_hypothetical");
    guards.push(!allowsTrue && allowsFalse ? { op: "not", arg: obs.realization_guard } : obs.realization_guard);
  }
  return guards;
}

function endpointsJointlySatisfiableInWorld(
  start: EndpointRow, end: EndpointRow, contract: TaskContract, remainderRelations: readonly GoalRelation[],
  initialBindings: Bindings, obsById: ReadonlyMap<string, GroundedObservation>,
  guardModel?: GuardWorldModel, meter?: SourceSemanticResourceLedger
): boolean {
  const baseGuards: PremiseGuardExpr[] = [...start.conditions, ...end.conditions].flatMap((cond) =>
    cond.guard === undefined ? [] : [cond.required_value ? cond.guard : { op: "not" as const, arg: cond.guard }]
  );
  if (!areGuardsJointlySatisfiable(baseGuards, guardModel)) return false;
  const searchRemainder = (
    relIndex: number,
    currentBindings: Bindings,
    accumulatedGuards: readonly PremiseGuardExpr[]
  ): boolean => {
    if (relIndex >= remainderRelations.length) {
      return areGuardsJointlySatisfiable(accumulatedGuards, guardModel);
    }
    const rel = remainderRelations[relIndex]!;
    for (const row of rel.rows) {
      meter?.charge(1, 0, "relational remainder search");
      if (row.missing_vars !== undefined) continue;
      if (rel.join_vars.some((key) => readJoinDomainValue(row.bindings, key) === undefined)) continue;
      if (!Object.entries(row.bindings).every(([k, v]) => currentBindings[k] === undefined || currentBindings[k] === v)) {
        continue;
      }
      const nextBindings: Bindings = { ...currentBindings, ...row.bindings };
      for (const obsId of row.observation_ids) {
        meter?.charge(1, 0, "relational remainder search");
        const obs = obsById.get(obsId);
        if (obs === undefined) continue;
        const obsGuards = collectObsGuards(obs, contract);
        if (row.status !== "witnessed" && obsGuards.length === 0) continue;
        const nextGuards = obsGuards.length === 0 ? accumulatedGuards : [...accumulatedGuards, ...obsGuards];
        if (!areGuardsJointlySatisfiable(nextGuards, guardModel)) continue;
        if (searchRemainder(relIndex + 1, nextBindings, nextGuards)) return true;
      }
    }
    return false;
  };
  return searchRemainder(0, initialBindings, baseGuards);
}

function collectUnresolvedEndpointConditions(
  obs: GroundedObservation,
  contract: TaskContract,
  dims: ReturnType<typeof evaluateSingleObservationDimensions>,
  effectiveBindings: Bindings,
  joinVars: readonly string[]
): readonly EndpointCondition[] | null {
  if (dims.temporal !== "true" || dims.subject === "false" || dims.category === "false" || dims.realization === "false" ||
    obs.task_revision !== contract.task_revision || obs.temporal_reading.kind !== "interval" ||
    obs.referent_resolution === "collective_or_deictic" ||
    !(joinVars.length > 0 || readJoinDomainValue(effectiveBindings, "actor") !== undefined ||
      readJoinDomainValue(effectiveBindings, "referent") !== undefined)) {
    return null;
  }
  const conditions: EndpointCondition[] = [];
  if (dims.category === "unknown") {
    if (obs.category_match === "unknown") {
      conditions.push({ kind: "category_match", observation_id: obs.observation_id, required_value: true });
    } else if (typeof obs.category_match !== "string") {
      conditions.push({ kind: "category_match", observation_id: obs.observation_id, required_value: true, guard: obs.category_match.guard });
    }
  }
  if (dims.subject === "unknown") {
    if (typeof obs.subject_match === "string") return null;
    conditions.push({ kind: "subject_match", observation_id: obs.observation_id, required_value: true, guard: obs.subject_match.guard });
  }
  if (dims.realization === "unknown") {
    if (obs.realization_guard === undefined || obs.realization_state === "unknown") return null;
    const effTrue = obs.realization_state === "realized_historical" ? "realized_historical" : "realized_current";
    const effFalse = "planned_or_hypothetical";
    const allowsTrue = contract.allowed_realization_states.includes(effTrue);
    const allowsFalse = contract.allowed_realization_states.includes(effFalse);
    if (allowsTrue === allowsFalse) return null;
    conditions.push({
      kind: "realization_guard", observation_id: obs.observation_id, required_value: allowsTrue, guard: obs.realization_guard
    });
  }
  return conditions.length > 0 ? conditions : null;
}

function endpointRows(
  goal: PremiseGoal, joinVars: readonly string[], contract: TaskContract, components: readonly RelationalComponent[],
  canonicalize: BindingCanonicalizer, ctx: WorldEvalContext, meter?: SourceSemanticResourceLedger
): EndpointRow[] {
  return components.flatMap(({ summary, viable, confirmed }) => viable.flatMap((obs) => {
    meter?.charge(1, 0, "relational endpoint row");
    const interval = observationDayWindow(obs);
    const dims = evaluateSingleObservationDimensions(obs, contract, ctx);
    const witnessed = summary.qualification === "true" && confirmed.includes(obs) && dims.temporal === "true";
    const effectiveBindings = canonicalizeObsBindings(obs, canonicalize);
    const row = evaluatePremiseGoalRow(obs, goal, contract.premise_goals ?? []);
    if (interval === null || row.status !== "witnessed" ||
      joinVars.some((key) => readJoinDomainValue(effectiveBindings, key) === undefined)) return [];
    const conditions = witnessed ? [] : collectUnresolvedEndpointConditions(obs, contract, dims, effectiveBindings, joinVars);
    if (conditions === null) return [];
    return [{ obs, bindings: projectBindings(effectiveBindings, joinVars), interval, witnessed, conditions }];
  }));
}

function endpointOperandSignature(obs: GroundedObservation): string {
  return canonicalJson([
    obs.temporal_reading.kind === "interval" ? [obs.temporal_reading.start_iso, obs.temporal_reading.end_iso] : null,
    obs.canonical_key ?? null,
    obs.state_value ?? null,
    obs.measure ?? null
  ]);
}

function sameWitnessSpan(a: GroundedObservation, b: GroundedObservation): boolean {
  if (a.observation_id === b.observation_id) return true;
  return versionedPinKey(a) === versionedPinKey(b) &&
    a.mention_span.abs_start === b.mention_span.abs_start &&
    a.mention_span.abs_end === b.mention_span.abs_end &&
    endpointOperandSignature(a) === endpointOperandSignature(b);
}

function orderedDayRange(start: DayWindow, end: DayWindow): readonly [number, number] | null {
  const min = computeUtcCalendarDayDiff(start[1], end[0]), max = computeUtcCalendarDayDiff(start[0], end[1]);
  return min === null || max === null || max < 0 ? null : [Math.max(0, min), max];
}

export function observationDayWindow(obs: GroundedObservation): DayWindow | null {
  const bounds = resolveExplicitObservationInterval(obs);
  const start = bounds && normalizeObservationInstantToUtc(bounds.start_iso);
  const end = bounds && normalizeObservationInstantToUtc(bounds.end_iso);
  if (!start || !end) return null;
  return [`${start.slice(0, 10)}T00:00:00Z`, `${end.slice(0, 10)}T00:00:00Z`];
}

function buildGoalRelation(
  goal: PremiseGoal, allGoals: readonly PremiseGoal[], joinVars: readonly string[], components: readonly RelationalComponent[],
  canonicalize: BindingCanonicalizer, meter?: SourceSemanticResourceLedger
): GoalRelation {
  const operands = [...new Set([...joinVars, ...(goal.output_vars ?? [])])];
  const deduped = new Map<string, {
    component_id: string; status: "witnessed" | "candidate"; bindings: Bindings;
    observation_ids: string[]; windows: DayWindow[]; missing_vars?: readonly string[];
  }>();
  for (const { summary, viable, confirmed } of components) {
    for (const obs of viable) {
      meter?.charge(1, 0, "goal relation row");
      const match = evaluatePremiseGoalRow(obs, goal, allGoals);
      if (match.status === "unwitnessed") continue;
      const isConfirmed = summary.qualification === "true" && confirmed.includes(obs);
      const obsBindings = canonicalizeObsBindings(obs, canonicalize);
      const bindings = projectBindings(obsBindings, operands);
      const missing = operands.filter((key) => readJoinDomainValue(bindings, key) === undefined);
      const status: "witnessed" | "candidate" = isConfirmed && match.status === "witnessed" && missing.length === 0 ? "witnessed" : "candidate";
      const days = isConfirmed ? observationDayWindow(obs) : null;
      const key = canonicalJson([summary.component_id, status, bindings, missing]);
      const existing = deduped.get(key);
      if (existing !== undefined) {
        existing.observation_ids.push(obs.observation_id);
        if (days !== null) existing.windows.push(days);
      } else {
        deduped.set(key, {
          component_id: summary.component_id, status, observation_ids: [obs.observation_id],
          windows: days === null ? [] : [days], bindings, ...(missing.length === 0 ? {} : { missing_vars: missing })
        });
      }
    }
  }
  return { goal_id: goal.goal_id, join_vars: joinVars, rows: [...deduped.values()] };
}

function joinWitnessedRelations(
  relations: readonly GoalRelation[],
  meter?: SourceSemanticResourceLedger
): readonly Bindings[] {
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
    const nextSolutions: Bindings[] = [];
    for (const left of solutions) {
      const matches = index.get(canonicalJson(projectBindings(left, shared))) ?? [];
      if (matches.length === 0) {
        meter?.charge(1, 0, "relational join probe");
      } else {
        meter?.charge(matches.length, matches.length * 64, "relational join expansion");
        for (const right of matches) nextSolutions.push({ ...left, ...right });
      }
    }
    solutions = nextSolutions;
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
