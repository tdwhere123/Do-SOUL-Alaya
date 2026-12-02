import {
  canonicalJson, SourceSemanticResourceLedger,
  type AuthoritativeEvidenceSynthesis, type ExtensiveSum, type GroundedDifferenceEdge,
  type GroundedEqualityEdge, type PremiseGuardExpr, type SynthesizedComponentSummary
} from "@do-soul/alaya-protocol";
import { areGuardsJointlySatisfiable, evalGuard, type GuardWorldModel } from "./guard-model.js";
import { buildPairUnionFind } from "./observation-identity-quotient.js";
import { mergeConsistentBindings, observationDayWindow, type RelationalComponent } from "./verifiable-relational-algebra.js";
import { readJoinDomainValue } from "./premise-bindings.js";

const PURE_CARDINAL_STATE_RE = /^\s*([-+]?(?:\d+(?:,\d{3})+|\d+)(?:\.\d+)?)(?:\s+[\p{L}%$€£¥]+){0,3}\s*$/u;

type MeasuredTerm = Readonly<{
  component: SynthesizedComponentSummary;
  measure: NonNullable<SynthesizedComponentSummary["measure"]>;
  amounts: AmountRange;
  window: ReturnType<typeof observationDayWindow>;
  operandKey: string | undefined;
}>;
type TermGroup = MeasuredTerm[];
type AmountRange = readonly [number, number];
type Pair = readonly [string, string];
type GuardedPair = Readonly<{ pair: Pair; guard: PremiseGuardExpr | undefined }>;
type ExtensiveIdentity = Readonly<{
  scopeComplete: boolean;
  mustEqual: readonly GroundedEqualityEdge[];
  mayEqual: readonly GroundedEqualityEdge[];
  mustDiffer: readonly GroundedDifferenceEdge[];
  mayDiffer: readonly GroundedDifferenceEdge[];
  superseded: ReadonlySet<string>;
  guardModel: GuardWorldModel;
  meter?: SourceSemanticResourceLedger;
}>;

export function parsePureCardinalState(raw: string | undefined): number | null {
  const number = raw === undefined ? undefined : PURE_CARDINAL_STATE_RE.exec(raw)?.[1];
  const value = number === undefined ? Number.NaN : Number(number.replace(/,/g, ""));
  return Number.isFinite(value) ? value : null;
}

export function groupExtensiveSums(
  components: readonly RelationalComponent[],
  identity: ExtensiveIdentity
): readonly ExtensiveSum[] {
  const meter = identity.meter ?? new SourceSemanticResourceLedger({ work_units: 65_536, memory_bytes: 16_777_216 });
  // Extrema cover confirmed delivered operands. Unresolved qualification stays
  // in the residual and prevents certification of the sum.
  const buckets = new Map<string, MeasuredTerm[]>();
  for (const { summary: component, representative, confirmed, confirmed_bindings } of components) {
    if (component.qualification !== "true" || component.superseded) continue;
    const readings = new Map<string, MeasuredTerm>();
    if (identity.superseded.size > 0) meter.charge(confirmed.length, 8 * confirmed.length, "extensive revision eligibility");
    const active = identity.superseded.size === 0
      ? confirmed : confirmed.filter((obs) => !identity.superseded.has(obs.observation_id));
    const bindings = active.length === confirmed.length ? confirmed_bindings : mergeConsistentBindings(active);
    const operandKey = readJoinDomainValue(bindings, "measure_id");
    for (const obs of active) {
      meter.charge(1, 0, "extensive confirmed amount");
      const measure = obs.measure;
      if (measure?.kind !== "extensive") continue;
      const unit = measure.unit.normalize("NFC").trim();
      const key = canonicalJson([unit, measure.state_key ?? ""]);
      const prior = readings.get(key);
      meter.charge(1, 96, "extensive operand");
      const amounts: AmountRange = prior === undefined ? [measure.value, measure.value]
        : [Math.min(prior.amounts[0], measure.value), Math.max(prior.amounts[1], measure.value)];
      readings.set(key, prior === undefined || obs === representative
        ? { component, measure: { ...measure, unit }, window: observationDayWindow(obs), operandKey, amounts }
        : { ...prior, amounts });
    }
    for (const [key, term] of readings) {
      const bucket = buckets.get(key) ?? [];
      bucket.push(term);
      buckets.set(key, bucket);
    }
  }
  if (buckets.size === 0) return [];
  const different = new Map<string, Set<string>>();
  for (const edge of identity.mustDiffer) {
    meter.charge(1, 48, "extensive difference index");
    const left = different.get(edge.left_observation_id) ?? new Set<string>();
    left.add(edge.right_observation_id);
    different.set(edge.left_observation_id, left);
    const right = different.get(edge.right_observation_id) ?? new Set<string>();
    right.add(edge.left_observation_id);
    different.set(edge.right_observation_id, right);
  }
  const hasDifference = (left: MeasuredTerm, right: MeasuredTerm): boolean =>
    left.component.observation_ids.some((id) => right.component.observation_ids.some((other) => different.get(id)?.has(other)));
  return [...buckets.values()].flatMap((terms) => {
    const sum = reduceExtensiveGroup(terms, hasDifference, identity, meter);
    return sum === null ? [] : [sum];
  });
}

function dedupMeasureTerms(
  terms: readonly MeasuredTerm[],
  hasDifference: (left: MeasuredTerm, right: MeasuredTerm) => boolean,
  meter: SourceSemanticResourceLedger
): TermGroup[] {
  const groups: TermGroup[] = [];
  const byOperand = new Map<string, TermGroup[]>();
  for (const term of terms) {
    const key = term.operandKey === undefined ? undefined : canonicalJson([term.operandKey, term.window]);
    const sameOperand = key === undefined ? undefined : byOperand.get(key);
    const duplicate = sameOperand?.find((group) => group.every((prior) => {
      meter.charge(
        1 + prior.component.observation_ids.length * term.component.observation_ids.length,
        0,
        "extensive sum restatement dedup"
      );
      return !hasDifference(prior, term);
    }));
    if (duplicate === undefined) {
      const group = [term];
      groups.push(group);
      if (sameOperand !== undefined) sameOperand.push(group);
      else if (key !== undefined) byOperand.set(key, [group]);
    } else if (!isSingular(term) && isSingular(duplicate[0]!)) duplicate.unshift(term);
    else duplicate.push(term);
  }
  return groups;
}

function reduceExtensiveGroup(
  terms: readonly MeasuredTerm[],
  hasDifference: (left: MeasuredTerm, right: MeasuredTerm) => boolean,
  identity: ExtensiveIdentity,
  meter: SourceSemanticResourceLedger
): ExtensiveSum | null {
  const groups = dedupMeasureTerms(terms, hasDifference, meter);
  const distinct = (left: TermGroup, right: TermGroup): boolean =>
    left.some((term) => right.some((other) => {
      meter.charge(
        1 + term.component.observation_ids.length * other.component.observation_ids.length,
        0,
        "extensive sum distinctness"
      );
      return hasDifference(term, other);
    }));
  const amounts = groups.map((group): AmountRange => [
    group.reduce((min, term) => Math.min(min, term.amounts[0]), Infinity),
    group.reduce((max, term) => Math.max(max, term.amounts[1]), -Infinity)
  ]);
  // Containment applies to unit-count operands with the same sign as an
  // overlapping explicit batch. Other signed readings count as explicit amounts.
  const batches = groups.flatMap((group, i) =>
    isSingular(group[0]!) ? [] : [{ group, amounts: amounts[i]! }]);
  const operands = groups.map((group, i) => {
    const term = group[0]!;
    const amount = amounts[i]!;
    const optional = isSingular(term) && amount[0] === amount[1] && batches.some((batch) => {
      meter.charge(1, 0, "extensive sum batch overlap");
      const fitsSign = term.measure.value > 0 ? batch.amounts[0] >= 1 : batch.amounts[1] <= -1;
      return fitsSign && !distinct(group, batch.group) && !disjointDays(term.window, batch.group[0]!.window);
    });
    const ids = group.map((entry) => entry.component.observation_ids[0]!);
    return { ids, amounts: amount, optional };
  });
  const deltaCertified = groups.every((group, i) => {
    for (let j = i + 1; j < groups.length; j += 1) {
      meter.charge(1, 0, "extensive sum pair check");
      if (!distinct(group, groups[j]!)) return false;
    }
    return true;
  });
  const bounds = measureWorldBounds(operands, identity, meter);
  if (bounds === null) return null;
  const [min, max] = bounds;
  const deduped = groups.length < terms.length;
  const { unit, state_key } = terms[0]!.measure;
  const total = min === max ? min : null;
  return {
    unit, ...(state_key === undefined ? {} : { state_key }), total, lower_bound: min, upper_bound: max,
    terms: groups.map(([term]) => {
      const { component_id, canonical_key } = term!.component;
      const { value, basis } = term!.measure;
      return { component_id, canonical_key, value, ...(basis === undefined ? {} : { basis }) };
    }),
    distinctness: deduped ? "restatement_deduped" : deltaCertified ? "delta_certified" : "e_quotient_distinct",
    certified_complete: identity.scopeComplete && deltaCertified && !deduped && total !== null && min === max
  };
}

type Operand = Readonly<{ ids: readonly string[]; amounts: AmountRange; optional: boolean }>;

/** Evaluate actual equality subgraphs. A coalesced operand contributes once;
 * differing readings of that operand give alternatives rather than being added.
 * Independent operands retain their signs, regardless of which extreme they affect.
 */
function measureWorldBounds(
  operands: readonly Operand[], identity: ExtensiveIdentity, meter: SourceSemanticResourceLedger
): AmountRange | null {
  const { mustEqual, mustDiffer, mayEqual, mayDiffer, guardModel } = identity;
  const mustPairs: Pair[] = mustEqual.map(edgePair);
  for (const { ids } of operands) {
    for (const id of ids.slice(1)) mustPairs.push([ids[0]!, id]);
  }
  meter.charge(1 + mustPairs.length, 48 * mustPairs.length, "extensive must-equality graph");
  const must = buildPairUnionFind([], mustPairs, meter);
  const project = (edge: GroundedDifferenceEdge | GroundedEqualityEdge): GuardedPair =>
    ({ pair: [must.find(edge.left_observation_id), must.find(edge.right_observation_id)], guard: edge.guard });
  meter.charge(1 + operands.length + mayEqual.length + mustDiffer.length + mayDiffer.length,
    64 * (operands.length + mayEqual.length + mustDiffer.length + mayDiffer.length), "extensive world graph");
  const roots = operands.map(({ ids }) => must.find(ids[0]!));
  const possible = mayEqual.map(project).filter(({ pair: [a, b] }) => a !== b);
  const differences = [...mustDiffer.map(project), ...mayDiffer.map(project)];
  const connected = buildPairUnionFind([], possible.map(({ pair }) => pair), meter);
  const constraints = differences.filter(({ pair: [a, b] }) => connected.find(a) === connected.find(b));
  const relevant = new Set(constraints.map(({ pair: [a] }) => connected.find(a)));
  const seen = new Set<string>();
  for (const root of roots) {
    const pool = connected.find(root);
    if (seen.has(pool)) relevant.add(pool);
    seen.add(pool);
  }
  // Keep components that can change a measured partition or invalidate a world.
  // A difference in another component can still constrain a shared guard.
  const choices = possible.filter(({ pair: [a] }) => relevant.has(connected.find(a)));
  let lower = Infinity, upper = -Infinity;
  const evaluate = (active: readonly Pair[], feasible: (conflicts: readonly GuardedPair[]) => boolean): void => {
    meter.charge(1 + active.length + constraints.length + operands.length,
      32 * (active.length + operands.length), "extensive world evaluation");
    const world = buildPairUnionFind(roots, active, meter);
    const conflicts = constraints.filter(({ pair: [a, b] }) => world.find(a) === world.find(b));
    if (!feasible(conflicts)) return;
    const [min, max] = measurePartition(operands, roots.map(world.find));
    lower = Math.min(lower, min);
    upper = Math.max(upper, max);
  };
  if (choices.length === 0 && constraints.length === 0) {
    evaluate([], () => true);
  } else if (guardModel.mode === "exact_under_guard_model" && choices.every(({ guard }) => guard !== undefined)) {
    for (const assignment of guardModel.worlds) {
      meter.charge(1 + choices.length, 8 * choices.length, "extensive guard world");
      const active = choices.filter(({ guard }) => evalGuard(guard!, assignment, meter)).map(({ pair }) => pair);
      evaluate(active, (conflicts) => conflicts.every(({ guard }) => guard !== undefined && !evalGuard(guard, assignment, meter)));
    }
  } else {
    visitMeasureSubgraphs(choices, guardModel, meter, evaluate);
  }
  return Number.isFinite(lower) && Number.isFinite(upper) ? [lower, upper] : null;
}

function edgePair(edge: GroundedEqualityEdge | GroundedDifferenceEdge): Pair {
  return [edge.left_observation_id, edge.right_observation_id];
}

function measurePartition(operands: readonly Operand[], roots: readonly string[]): AmountRange {
  const classes = new Map<string, { min: number; max: number; optional: boolean }>();
  for (const [index, { amounts: [min, max], optional }] of operands.entries()) {
    const root = roots[index]!;
    const prior = classes.get(root);
    if (prior === undefined) classes.set(root, { min, max, optional });
    else {
      prior.min = Math.min(prior.min, min);
      prior.max = Math.max(prior.max, max);
      prior.optional &&= optional;
    }
  }
  let min = 0, max = 0;
  for (const amount of classes.values()) {
    min += amount.optional ? Math.min(0, amount.min) : amount.min;
    max += amount.optional ? Math.max(0, amount.max) : amount.max;
  }
  return [min, max];
}

function visitMeasureSubgraphs(
  choices: readonly GuardedPair[], model: GuardWorldModel, meter: SourceSemanticResourceLedger,
  visit: (active: readonly Pair[], feasible: (conflicts: readonly GuardedPair[]) => boolean) => void
): void {
  meter.charge(1, choices.length, "extensive subgraph state");
  const bits = new Uint8Array(choices.length);
  for (;;) {
    meter.charge(1 + choices.length, 32 * choices.length, "extensive subgraph selection");
    const guards: PremiseGuardExpr[] = [], active: Pair[] = [];
    for (const [i, { pair, guard }] of choices.entries()) {
      if (bits[i] === 1) active.push(pair);
      if (guard !== undefined) guards.push(bits[i] === 1 ? guard : { op: "not", arg: guard });
    }
    visit(active, (conflicts) => {
      for (const { guard } of conflicts) {
        if (guard === undefined) return false;
        guards.push({ op: "not", arg: guard });
      }
      return areGuardsJointlySatisfiable(guards, model, meter);
    });
    let i = 0;
    while (i < bits.length && bits[i] === 1) bits[i++] = 0;
    if (i === bits.length) return;
    bits[i] = 1;
  }
}

function isSingular(term: MeasuredTerm): boolean {
  return term.measure.basis === "singular_instance" && Math.abs(term.measure.value) === 1;
}

function disjointDays(left: MeasuredTerm["window"], right: MeasuredTerm["window"]): boolean {
  return left !== null && right !== null && (left[1] < right[0] || right[1] < left[0]);
}

export function selectNumericTerms(
  groups: readonly ExtensiveSum[]
): AuthoritativeEvidenceSynthesis["numeric_component_terms"] {
  const group = groups.length === 1 ? groups[0] : undefined;
  if (group === undefined || group.total === null || group.lower_bound !== group.upper_bound ||
      group.terms.reduce((sum, term) => sum + term.value, 0) !== group.total) return [];
  return group.terms.map(({ canonical_key, value }) => ({ canonical_key, value }));
}
