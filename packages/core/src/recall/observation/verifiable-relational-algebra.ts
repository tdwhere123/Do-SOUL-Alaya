import {
  canonicalJson, normalizeObservationInstantToUtc, SourceSemanticResourceLedger,
  type PremiseGuardExpr, type TaskContract,
  type GroundedObservation, type PremiseGoal, type RelationalJoinSummary, type SynthesizedComponentSummary, type VariableBindings
} from "@do-soul/alaya-protocol";
import { areGuardsJointlySatisfiable, type GuardWorldModel } from "./guard-model.js";
import {
  evaluateSingleObservationDimensions, resolveExplicitObservationInterval, type WorldEvalContext
} from "./mention-component-contraction.js";
import type { BindingCanonicalizer } from "./observation-identity-quotient.js";
import { versionedPinKey } from "./physical-interval-coverage.js";
import { evaluatePremiseGoalRow, hasConflictingPremiseBindings, normalizeBindingValue, readJoinDomainValue } from "./premise-bindings.js";
import type { RelationalBindingAlias, RelationalProofDependencies, RelationalProofWitness } from "./relational-proof-dependencies.js";
import { findExposureForObservation, hasConcretePersonAttribution, resolveObservationTurnSpeaker } from "./subject-attribution.js";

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
  support: readonly GoalSupport[];
}>;
export type GoalRelation = Readonly<{ goal_id: string; join_vars: readonly string[]; rows: readonly GoalRow[] }>;
type EndpointAlternative = NonNullable<RelationalJoinSummary["conditional_endpoint_alternatives"]>[number];
type EndpointCondition = EndpointAlternative["guards"][number];
type GoalSupport = RelationalProofWitness & Readonly<{ conditions: readonly EndpointCondition[] }>;
type JoinedPremise = GoalSupport & Readonly<{ goalId: string }>;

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
  ctx: WorldEvalContext,
  canonicalize: BindingCanonicalizer,
  feasibleGuardModel: GuardWorldModel,
  meter: SourceSemanticResourceLedger | undefined,
  attributeProof?: RelationalProofDependencies
) {
  const goals = contract.premise_goals ?? [];
  if (goals.length === 0) return null;
  const endpoints = selectEndpointGoals(goals);
  const counts = new Map<string, number>();
  for (const goal of goals) {
    for (const key of new Set(goal.join_vars)) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const distinctGoalActorCount = new Set(goals.map((goal) => goal.required_bindings?.actor)
    .filter((actor): actor is string => actor !== undefined && normalizeBindingValue(actor) !== "caller")).size;
  const relations = goals.map((goal) => {
    const vars = [...new Set(goal.join_vars)].filter((key) => (counts.get(key) ?? 0) > 1).sort();
    return buildGoalRelation(goal, vars, goals, distinctGoalActorCount, contract, components, canonicalize, ctx,
      endpoints !== null, endpoints?.includes(goal) ?? false, attributeProof !== undefined, meter);
  });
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
  const endpointProjection = resolveGoalDayRange(endpoints, relations, feasibleGuardModel, meter, attributeProof);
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

function resolveGoalDayRange(
  endpoints: readonly [PremiseGoal, PremiseGoal] | null, relations: readonly GoalRelation[],
  guardModel: GuardWorldModel | undefined, suppliedMeter?: SourceSemanticResourceLedger, attributeProof?: RelationalProofDependencies
): Readonly<{ range: readonly [number, number] | null; alternatives: readonly EndpointAlternative[] }> {
  if (endpoints === null) return { range: null, alternatives: [] };
  const meter = suppliedMeter ?? new SourceSemanticResourceLedger({ work_units: 65_536, memory_bytes: 16_777_216 });
  const [startGoal, endGoal] = endpoints;
  const starts = endpointRows(relations.find(({ goal_id }) => goal_id === startGoal.goal_id)!, meter);
  const ends = endpointRows(relations.find(({ goal_id }) => goal_id === endGoal.goal_id)!, meter);
  const remainder = relations.filter(({ goal_id }) =>
    goal_id !== startGoal.goal_id && goal_id !== endGoal.goal_id);
  const conditionalRemainder = remainder.some(({ rows }) => rows.some(({ support }) =>
    support.some(({ conditions }) => conditions.length > 0)));
  let confirmedRange: readonly [number, number] | null = null;
  const alternatives = new Map<string, EndpointAlternative>();
  for (const start of starts) {
    for (const end of ends) {
      meter.charge(1, 0, "relational endpoint pair");
      if (sameWitnessSpan(start.obs, end.obs)) continue;
      if (!bindingsCompatible(start.bindings, end.bindings, meter)) continue;
      const range = orderedDayRange(start.interval, end.interval);
      if (range === null) continue;
      meter.charge(1, 128, "relational endpoint tuple");
      const bindings = { ...start.bindings, ...end.bindings };
      const endpointConditions = [...start.conditions, ...end.conditions];
      searchPremiseTuples(remainder, bindings, endpointConditions, guardModel, meter,
        conditionalRemainder || endpointConditions.length > 0,
        (joinedBindings, guards, premises) => {
          if (guards.length === 0) {
            confirmedRange = confirmedRange === null ? range
              : [Math.min(confirmedRange[0], range[0]), Math.max(confirmedRange[1], range[1])];
            return;
          }
          meter.charge(1 + guards.length + premises.length, 128 + 24 * (guards.length + premises.length), "relational conditional tuple");
          const proof = attributeProof?.([start, end, ...premises], guardExpressions(guards), meter);
          const alternative: EndpointAlternative = {
            bindings: joinedBindings, day_range: range,
            endpoints: [
              { goal_id: startGoal.goal_id, observation_id: start.obs.observation_id, day_interval: start.interval },
              { goal_id: endGoal.goal_id, observation_id: end.obs.observation_id, day_interval: end.interval }
            ],
            ...(premises.length === 0 ? {} : { premises: premises.map(({ goalId, obs }) =>
              ({ goal_id: goalId, observation_id: obs.observation_id })) }),
            guards: [...new Map(guards.map((condition) => [
              canonicalJson([condition.observation_id, condition.kind, condition.required_value]), condition
            ])).values()],
            ...(proof === undefined ? {} : { proof_dependencies: proof })
          };
          meter.retain(alternative, "relational conditional tuple");
          alternatives.set(canonicalJson(alternative), alternative);
        });
    }
  }
  return { range: confirmedRange, alternatives: [...alternatives.values()] };
}

function bindingsCompatible(left: Bindings, right: Bindings, meter: SourceSemanticResourceLedger): boolean {
  return Object.entries(right).every(([key, value]) => {
    meter.charge(1, 0, "relational binding comparison");
    return !Object.hasOwn(left, key) || left[key] === value;
  });
}

function searchPremiseTuples(
  relations: readonly GoalRelation[], initialBindings: Bindings, endpointConditions: readonly EndpointCondition[],
  guardModel: GuardWorldModel | undefined, meter: SourceSemanticResourceLedger, retainAlternatives: boolean,
  emit: (bindings: Bindings, conditions: readonly EndpointCondition[], premises: readonly JoinedPremise[]) => void
): void {
  const premises: JoinedPremise[] = [], conditions = [...endpointConditions];
  const expressions = guardExpressions(conditions);
  if (!areGuardsJointlySatisfiable(expressions, guardModel, meter)) return;
  const search = (index: number, bindings: Bindings): boolean => {
    const relation = relations[index];
    if (relation === undefined) {
      emit(bindings, conditions, premises);
      return !retainAlternatives;
    }
    for (const row of relation.rows) {
      meter.charge(1, 0, "relational premise row probe");
      if (row.support.length === 0 || !bindingsCompatible(bindings, row.bindings, meter)) continue;
      meter.charge(1, 64 + 16 * (Object.keys(bindings).length + Object.keys(row.bindings).length), "relational binding tuple");
      const nextBindings = { ...bindings, ...row.bindings };
      const priorLength = conditions.length;
      const priorExpressions = expressions.length;
      for (const support of row.support) {
        meter.charge(1 + support.conditions.length, 32 + 32 * support.conditions.length, "relational premise tuple");
        expressions.push(...guardExpressions(support.conditions));
        if (expressions.length === priorExpressions || areGuardsJointlySatisfiable(expressions, guardModel, meter)) {
          premises.push({ ...support, goalId: relation.goal_id });
          conditions.push(...support.conditions);
          if (search(index + 1, nextBindings)) return true;
          conditions.length = priorLength;
          premises.pop();
        }
        expressions.length = priorExpressions;
      }
    }
    return false;
  };
  search(0, initialBindings);
}

function guardExpressions(conditions: readonly EndpointCondition[]): PremiseGuardExpr[] {
  return conditions.flatMap(({ guard, required_value }): PremiseGuardExpr[] =>
    guard === undefined ? [] : [required_value ? guard : { op: "not", arg: guard }]);
}

function collectUnresolvedConditions(
  obs: GroundedObservation,
  contract: TaskContract,
  dims: ReturnType<typeof evaluateSingleObservationDimensions>,
  anchored: boolean
): readonly EndpointCondition[] | null {
  if (dims.temporal !== "true" || dims.subject === "false" || dims.category === "false" || dims.realization === "false" ||
    obs.task_revision !== contract.task_revision || !anchored ||
    obs.referent_resolution === "collective_or_deictic") {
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

function endpointRows(relation: GoalRelation, meter: SourceSemanticResourceLedger) {
  return relation.rows.flatMap(({ bindings, support }) => support.flatMap((witness) => {
    const { obs, conditions } = witness;
    meter.charge(1, 0, "relational endpoint row");
    if (conditions.length > 0 && obs.temporal_reading.kind !== "interval") return [];
    const interval = observationDayWindow(obs);
    if (interval === null) return [];
    meter.charge(1, 64, "relational endpoint row");
    return [{ ...witness, bindings, interval }];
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
  goal: PremiseGoal, joinVars: readonly string[], allGoals: readonly PremiseGoal[], distinctGoalActorCount: number,
  contract: TaskContract, components: readonly RelationalComponent[],
  canonicalize: BindingCanonicalizer, ctx: WorldEvalContext, computeEndpointSupport: boolean, endpoint: boolean, traceProof: boolean,
  meter?: SourceSemanticResourceLedger
): GoalRelation {
  const operands = [...new Set([...joinVars, ...(goal.output_vars ?? [])])];
  const requiredPersons = [goal.required_bindings?.actor, goal.required_bindings?.holder, goal.required_bindings?.possessor]
    .map((val) => (val === undefined ? "" : normalizeBindingValue(val)))
    .filter((val) => val.length > 0);
  const hasPersonRequiredBinding = requiredPersons.length > 0;
  const isNonPersonJoinGoal = joinVars.length > 0 && !hasPersonRequiredBinding;
  const isOpenMultiActorJoinGoal =
    contract.target_subject === undefined &&
    contract.objective.kind === "open_qa" &&
    distinctGoalActorCount >= 2 &&
    joinVars.length > 0 &&
    hasPersonRequiredBinding;
  const deduped = new Map<string, {
    component_id: string; status: "witnessed" | "candidate"; bindings: Bindings;
    observation_ids: string[]; windows: DayWindow[]; missing_vars?: readonly string[]; support: GoalSupport[];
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
      // Keep subject qualification strictly separate from relational-join operand eligibility:
      // unconfirmed rows may only witness shared non-person or open_qa multi-actor join goals
      // and never enter confirmed_components or certify count/threshold/latest/sum/delta bounds.
      let joinOnlyWitness = false;
      if (!isConfirmed && (isNonPersonJoinGoal || isOpenMultiActorJoinGoal) && match.status === "witnessed" && missing.length === 0) {
        const hostExposure = findExposureForObservation(obs, ctx.exposures);
        const dims = evaluateSingleObservationDimensions(obs, contract, ctx);
        const baseDimsOk =
          dims.subject === "unknown" &&
          dims.category === "true" &&
          dims.realization === "true" &&
          dims.temporal === "true";
        if (baseDimsOk && isNonPersonJoinGoal && !hasConcretePersonAttribution(obs, hostExposure)) {
          joinOnlyWitness = true;
        } else if (baseDimsOk && isOpenMultiActorJoinGoal && !hasConflictingPremiseBindings(obs, allGoals)) {
          const speaker = resolveObservationTurnSpeaker(hostExposure, obs.mention_span, obs.supporting_spans);
          const normSpeaker = speaker === undefined ? "" : normalizeBindingValue(speaker);
          const speakerConflicts = normSpeaker.length > 0 &&
            normSpeaker !== "caller" && normSpeaker !== "user" && normSpeaker !== "assistant" && normSpeaker !== "system" &&
            !requiredPersons.includes(normSpeaker);
          joinOnlyWitness = !speakerConflicts;
        }
      }
      const status: "witnessed" | "candidate" = (isConfirmed || joinOnlyWitness) && match.status === "witnessed" && missing.length === 0 ? "witnessed" : "candidate";
      const days = isConfirmed ? observationDayWindow(obs) : null;
      const anchored = !endpoint || joinVars.length > 0 ||
        readJoinDomainValue(obsBindings, "actor") !== undefined || readJoinDomainValue(obsBindings, "referent") !== undefined;
      const qualification = !computeEndpointSupport || match.status !== "witnessed" || missing.length > 0 ? null
        : qualifyGoalSupport(obs, contract, ctx, isConfirmed, anchored, traceProof);
      const support: GoalSupport | null = qualification === null ? null : {
        ...qualification, aliases: traceProof ? usedBindingAliases(obs, obsBindings, bindings, meter) : []
      };
      if (support !== null) {
        meter?.charge(1 + support.establishedGuards.length, 48 + 40 * (support.conditions.length + support.establishedGuards.length), "relational goal support");
      }
      const key = canonicalJson([summary.component_id, status, bindings, missing]);
      const existing = deduped.get(key);
      if (existing !== undefined) {
        existing.observation_ids.push(obs.observation_id);
        if (days !== null) existing.windows.push(days);
        if (support !== null) existing.support.push(support);
      } else {
        deduped.set(key, {
          component_id: summary.component_id, status, observation_ids: [obs.observation_id],
          windows: days === null ? [] : [days], bindings, ...(missing.length === 0 ? {} : { missing_vars: missing }),
          support: support === null ? [] : [support]
        });
      }
    }
  }
  return { goal_id: goal.goal_id, join_vars: joinVars, rows: [...deduped.values()] };
}

function qualifyGoalSupport(
  obs: GroundedObservation, contract: TaskContract, ctx: WorldEvalContext, confirmed: boolean, anchored: boolean, traceProof: boolean
): Omit<GoalSupport, "aliases"> | null {
  const establishedGuards: PremiseGuardExpr[] = [];
  if (confirmed && !traceProof) return { obs, conditions: [], establishedGuards };
  const dimensions = evaluateSingleObservationDimensions(obs, contract, ctx, traceProof ? establishedGuards : undefined);
  const conditions = confirmed ? [] : collectUnresolvedConditions(obs, contract, dimensions, anchored);
  return conditions === null ? null : { obs, conditions, establishedGuards };
}

function usedBindingAliases(
  obs: GroundedObservation, canonicalized: Bindings, projected: Bindings, meter?: SourceSemanticResourceLedger
): readonly RelationalBindingAlias[] {
  const aliases: RelationalBindingAlias[] = [];
  for (const [key, emitted] of Object.entries(projected)) {
    meter?.charge(1, 0, "relational alias attribution");
    const literal = readJoinDomainValue(obs.bindings, key);
    const canonical = canonicalized[key]!;
    if (literal === undefined || literal === canonical || normalizeBindingValue(literal) === emitted) continue;
    // The identity graph uses the canonicalizer's values before projection normalizes them again.
    meter?.charge(0, 32, "relational alias attribution");
    aliases.push({ key, literal, canonical });
  }
  return aliases;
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
