import {
  canonicalJson,
  type AuthoritativeEvidenceSynthesis, type ExtensiveSum, type GroundedDifferenceEdge,
  type GroundedEqualityEdge, type SourceSemanticResourceLedger, type SynthesizedComponentSummary
} from "@do-soul/alaya-protocol";
import { buildMayCoalesceChecker } from "./observation-identity-quotient.js";
import { observationDayWindow, type RelationalComponent } from "./verifiable-relational-algebra.js";
import { readJoinDomainValue } from "./premise-bindings.js";

const PURE_CARDINAL_STATE_RE = /^\s*([-+]?(?:\d+(?:,\d{3})+|\d+)(?:\.\d+)?)(?:\s+[\p{L}%$€£¥]+){0,3}\s*$/u;

type MeasuredTerm = Readonly<{
  component: SynthesizedComponentSummary;
  measure: NonNullable<SynthesizedComponentSummary["measure"]>;
  window: ReturnType<typeof observationDayWindow>;
  operandKey: string | undefined;
}>;
type TermGroup = MeasuredTerm[];

export function parsePureCardinalState(raw: string | undefined): number | null {
  const number = raw === undefined ? undefined : PURE_CARDINAL_STATE_RE.exec(raw)?.[1];
  const value = number === undefined ? Number.NaN : Number(number.replace(/,/g, ""));
  return Number.isFinite(value) ? value : null;
}

export function groupExtensiveSums(
  components: readonly RelationalComponent[],
  differences: readonly GroundedDifferenceEdge[], scopeComplete: boolean,
  mayEqEdges: readonly GroundedEqualityEdge[] = [],
  allObservationIds: readonly string[] = [],
  eqEdges: readonly GroundedEqualityEdge[] = [],
  meter?: SourceSemanticResourceLedger
): readonly ExtensiveSum[] {
  const buckets = new Map<string, MeasuredTerm[]>();
  for (const { summary: component, representative, confirmed_bindings } of components) {
    if (component.qualification !== "true" || component.superseded || component.measure?.kind !== "extensive") continue;
    const { measure } = component;
    const unit = measure.unit.normalize("NFC").trim();
    const key = canonicalJson([unit, measure.state_key ?? ""]);
    const bucket = buckets.get(key) ?? [];
    bucket.push({
      component, measure: { ...measure, unit }, window: observationDayWindow(representative),
      operandKey: readJoinDomainValue(confirmed_bindings, "measure_id")
    });
    buckets.set(key, bucket);
  }
  if (buckets.size === 0) return [];
  const different = new Map<string, Set<string>>();
  for (const edge of differences) {
    const left = different.get(edge.left_observation_id) ?? new Set<string>();
    left.add(edge.right_observation_id);
    different.set(edge.left_observation_id, left);
    const right = different.get(edge.right_observation_id) ?? new Set<string>();
    right.add(edge.left_observation_id);
    different.set(edge.right_observation_id, right);
  }
  const hasDifference = (left: MeasuredTerm, right: MeasuredTerm): boolean =>
    left.component.observation_ids.some((id) => right.component.observation_ids.some((other) => different.get(id)?.has(other)));
  const checker = buildMayCoalesceChecker({
    observationIds: [...allObservationIds, ...components.flatMap((c) => c.summary.observation_ids)],
    mustPairs: eqEdges.map((e) => [e.left_observation_id, e.right_observation_id] as const),
    mayEqEdges,
    diffEdges: differences,
    ...(meter === undefined ? {} : { meter })
  });
  return [...buckets.values()].map((terms) => reduceExtensiveGroup(terms, hasDifference, scopeComplete, checker, meter));
}

function dedupMeasureTerms(
  terms: readonly MeasuredTerm[],
  hasDifference: (left: MeasuredTerm, right: MeasuredTerm) => boolean,
  meter?: SourceSemanticResourceLedger
): TermGroup[] {
  const groups: TermGroup[] = [];
  for (const term of terms) {
    const duplicate = groups.find((group) => group.every((prior) => {
      meter?.charge(
        1 + prior.component.observation_ids.length * term.component.observation_ids.length,
        0,
        "extensive sum restatement dedup"
      );
      return !hasDifference(prior, term) && isRestatement(prior, term);
    }));
    if (duplicate === undefined) groups.push([term]);
    else if (!isSingular(term) && isSingular(duplicate[0]!)) duplicate.unshift(term);
    else duplicate.push(term);
  }
  return groups;
}

function reduceExtensiveGroup(
  terms: readonly MeasuredTerm[],
  hasDifference: (left: MeasuredTerm, right: MeasuredTerm) => boolean,
  scopeComplete: boolean,
  checker: ReturnType<typeof buildMayCoalesceChecker>,
  meter?: SourceSemanticResourceLedger
): ExtensiveSum {
  const groups = dedupMeasureTerms(terms, hasDifference, meter);
  const distinct = (left: TermGroup, right: TermGroup): boolean =>
    left.some((term) => right.some((other) => {
      meter?.charge(
        1 + term.component.observation_ids.length * other.component.observation_ids.length,
        0,
        "extensive sum distinctness"
      );
      return hasDifference(term, other);
    }));
  const batches = groups.filter(([term]) => !isSingular(term!));
  let max = 0;
  const minContribs: number[] = [];
  for (const group of groups) {
    const term = group[0]!;
    max += term.measure.value;
    minContribs.push(
      !isSingular(term) || batches.every((batch) => {
        meter?.charge(1, 0, "extensive sum batch overlap");
        return distinct(group, batch) || disjointDays(term.window, batch[0]!.window);
      })
        ? term.measure.value : 0
    );
  }
  const parent = groups.map((_, idx) => idx);
  const find = (idx: number): number => {
    while (parent[idx] !== idx) idx = parent[idx] = parent[parent[idx]!]!;
    return idx;
  };
  const groupRoots = groups.map((group) => [
    ...new Set(group.flatMap((term) => term.component.observation_ids.map((id) => checker.mustRootOf(id))))
  ]);
  let deltaCertified = true;
  for (let i = 0; i < groups.length; i += 1) {
    for (let j = i + 1; j < groups.length; j += 1) {
      meter?.charge(1, 0, "extensive sum pair check");
      const isPairDistinct = distinct(groups[i]!, groups[j]!);
      if (!isPairDistinct) deltaCertified = false;
      if (isPairDistinct) continue;
      if (groupRoots[i]!.some((rA) => groupRoots[j]!.some((rB) => {
        meter?.charge(1, 0, "extensive sum root coalesce");
        return checker.mayCoalesceRoots(rA, rB);
      }))) {
        const ra = find(i), rb = find(j);
        if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
      }
    }
  }
  const clusters = new Map<number, number[]>();
  for (let i = 0; i < groups.length; i += 1) {
    const root = find(i);
    const list = clusters.get(root) ?? [];
    list.push(i);
    clusters.set(root, list);
  }
  let min = 0;
  let hasCrossGroupMayEq = false;
  for (const members of clusters.values()) {
    if (members.length > 1) {
      hasCrossGroupMayEq = true;
      min += Math.max(...members.map((idx) => minContribs[idx]!));
    } else {
      min += minContribs[members[0]!]!;
    }
  }
  const deduped = groups.length < terms.length;
  const { unit, state_key } = terms[0]!.measure;
  const total = !Number.isFinite(min) || (hasCrossGroupMayEq && min !== max) ? null : min;
  return {
    unit, ...(state_key === undefined ? {} : { state_key }), total, lower_bound: min, upper_bound: max,
    terms: groups.map(([term]) => {
      const { component_id, canonical_key } = term!.component;
      const { value, basis } = term!.measure;
      return { component_id, canonical_key, value, ...(basis === undefined ? {} : { basis }) };
    }),
    distinctness: deduped ? "restatement_deduped" : deltaCertified ? "delta_certified" : "e_quotient_distinct",
    certified_complete: scopeComplete && deltaCertified && !deduped && !hasCrossGroupMayEq && total !== null && min === max
  };
}

function isSingular(term: MeasuredTerm): boolean {
  return term.measure.basis === "singular_instance" && term.measure.value === 1;
}

function disjointDays(left: MeasuredTerm["window"], right: MeasuredTerm["window"]): boolean {
  return left !== null && right !== null && (left[1] < right[0] || right[1] < left[0]);
}

function isRestatement(left: MeasuredTerm, right: MeasuredTerm): boolean {
  return left.operandKey !== undefined && left.operandKey === right.operandKey &&
    left.measure.value === right.measure.value && canonicalJson(left.window) === canonicalJson(right.window);
}

export function selectNumericTerms(
  groups: readonly ExtensiveSum[]
): AuthoritativeEvidenceSynthesis["numeric_component_terms"] {
  const group = groups.length === 1 ? groups[0] : undefined;
  if (group === undefined || group.lower_bound !== group.upper_bound) return [];
  return group.terms.map(({ canonical_key, value }) => ({ canonical_key, value }));
}
