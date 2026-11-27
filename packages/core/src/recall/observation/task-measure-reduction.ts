import {
  canonicalJson,
  type AuthoritativeEvidenceSynthesis, type ExtensiveSum, type GroundedDifferenceEdge,
  type GroundedObservation, type SynthesizedComponentSummary, type TaskContract
} from "@do-soul/alaya-protocol";
import { observationDayWindow, type RelationalComponent } from "./verifiable-relational-algebra.js";

const PURE_CARDINAL_STATE_RE = /^\s*([-+]?(?:\d+(?:,\d{3})+|\d+)(?:\.\d+)?)(?:\s+[\p{L}%$€£¥]+){0,3}\s*$/u;

type MeasuredTerm = Readonly<{
  component: SynthesizedComponentSummary;
  measure: NonNullable<SynthesizedComponentSummary["measure"]>;
  window: ReturnType<typeof observationDayWindow>;
  quote: string;
  tokens: ReadonlySet<string>;
}>;
type TermGroup = MeasuredTerm[];

export function parsePureCardinalState(raw: string | undefined): number | null {
  const number = raw === undefined ? undefined : PURE_CARDINAL_STATE_RE.exec(raw)?.[1];
  const value = number === undefined ? Number.NaN : Number(number.replace(/,/g, ""));
  return Number.isFinite(value) ? value : null;
}

function normalizeExtensiveUnitKey(unit: string): string {
  if (!/^[a-z][a-z-]{3,}$/u.test(unit) || /(?:ss|us|is)$/u.test(unit) || !unit.endsWith("s")) return unit;
  return unit.endsWith("ies") && unit.length >= 5 ? `${unit.slice(0, -3)}y` : unit.slice(0, -1);
}

export function groupExtensiveSums(
  components: readonly RelationalComponent[],
  differences: readonly GroundedDifferenceEdge[], scopeComplete: boolean
): readonly ExtensiveSum[] {
  const different = new Map<string, Set<string>>();
  for (const edge of differences) {
    const left = different.get(edge.left_observation_id) ?? new Set<string>();
    left.add(edge.right_observation_id);
    different.set(edge.left_observation_id, left);
    const right = different.get(edge.right_observation_id) ?? new Set<string>();
    right.add(edge.left_observation_id);
    different.set(edge.right_observation_id, right);
  }
  const buckets = new Map<string, MeasuredTerm[]>();
  for (const { summary: component, representative } of components) {
    if (component.qualification !== "true" || component.superseded || component.measure?.kind !== "extensive") continue;
    const { measure } = component;
    const unit = measure.unit.normalize("NFC").trim();
    const key = canonicalJson([normalizeExtensiveUnitKey(unit), measure.state_key ?? ""]);
    const bucket = buckets.get(key) ?? [];
    const quote = component.representative_quote.normalize("NFKC").toLowerCase().trim().replace(/\s+/gu, " ");
    bucket.push({
      component, measure: { ...measure, unit }, window: observationDayWindow(representative),
      quote, tokens: new Set(quote.match(/[\p{L}\p{N}]+/gu) ?? [])
    });
    buckets.set(key, bucket);
  }
  const hasDifference = (left: MeasuredTerm, right: MeasuredTerm): boolean =>
    left.component.observation_ids.some((id) => right.component.observation_ids.some((other) => different.get(id)?.has(other)));
  return [...buckets.values()].map((terms) => reduceExtensiveGroup(terms, hasDifference, scopeComplete));
}

function reduceExtensiveGroup(
  terms: readonly MeasuredTerm[], hasDifference: (left: MeasuredTerm, right: MeasuredTerm) => boolean, scopeComplete: boolean
): ExtensiveSum {
  const groups: TermGroup[] = [];
  for (const term of terms) {
    const duplicate = groups.find((group) => group.every((prior) => !hasDifference(prior, term) && isRestatement(prior, term)));
    if (duplicate === undefined) groups.push([term]);
    else if (!isSingular(term) && isSingular(duplicate[0]!)) duplicate.unshift(term);
    else duplicate.push(term);
  }
  const distinct = (left: TermGroup, right: TermGroup): boolean =>
    left.some((term) => right.some((other) => hasDifference(term, other)));
  const batches = groups.filter(([term]) => !isSingular(term!));
  let min = 0, max = 0;
  for (const group of groups) {
    const term = group[0]!;
    max += term.measure.value;
    if (!isSingular(term) || batches.every((batch) => distinct(group, batch) || disjointDays(term.window, batch[0]!.window))) {
      min += term.measure.value;
    }
  }
  const deduped = groups.length < terms.length;
  const deltaCertified = groups.every((left, index) => groups.slice(index + 1).every((right) => distinct(left, right)));
  const { unit, state_key } = terms[0]!.measure;
  const total = Number.isFinite(min) ? min : null;
  return {
    unit, ...(state_key === undefined ? {} : { state_key }), total, lower_bound: min, upper_bound: max,
    terms: groups.map(([term]) => {
      const { component_id, canonical_key } = term!.component;
      const { value, basis } = term!.measure;
      return { component_id, canonical_key, value, ...(basis === undefined ? {} : { basis }) };
    }),
    distinctness: deduped ? "restatement_deduped" : deltaCertified ? "delta_certified" : "e_quotient_distinct",
    certified_complete: scopeComplete && deltaCertified && !deduped && total !== null && min === max
  };
}

function isSingular(term: MeasuredTerm): boolean {
  return term.measure.basis === "singular_instance" && term.measure.value === 1;
}

function disjointDays(left: MeasuredTerm["window"], right: MeasuredTerm["window"]): boolean {
  return left !== null && right !== null && (left[1] < right[0] || right[1] < left[0]);
}

function isRestatement(left: MeasuredTerm, right: MeasuredTerm): boolean {
  if (left.measure.value !== right.measure.value ||
    canonicalJson(left.window) !== canonicalJson(right.window)) return false;
  if (left.component.canonical_key.trim().normalize("NFKC").toLowerCase() ===
    right.component.canonical_key.trim().normalize("NFKC").toLowerCase()) return true;
  if (left.quote.length === 0 || right.quote.length === 0) return false;
  const substring = (left.quote.includes(right.quote) || right.quote.includes(left.quote)) &&
    Math.min(left.quote.length, right.quote.length) / Math.max(left.quote.length, right.quote.length) >= 0.8;
  if (substring) return true;
  const common = [...left.tokens].filter((token) => right.tokens.has(token)).length;
  return common > 0 && common / new Set([...left.tokens, ...right.tokens]).size >= 0.8;
}

export function selectNumericTerms(
  contract: TaskContract, observations: readonly GroundedObservation[], confirmed: readonly SynthesizedComponentSummary[],
  groups: readonly ExtensiveSum[]
): AuthoritativeEvidenceSynthesis["numeric_component_terms"] {
  const active = confirmed.filter((component) => !component.superseded);
  if (observations.some((obs) => obs.measure !== undefined)) {
    const group = groups.length === 1 ? groups[0] : undefined;
    if (contract.objective.kind === "latest" || group === undefined || group.lower_bound !== group.upper_bound ||
      active.some((component) => component.measure?.kind === "intensive")) return [];
    return group.terms.map(({ canonical_key, value }) => ({ canonical_key, value }));
  }
  return contract.objective.kind === "exact_count" ? active.flatMap((component) =>
    component.numeric_value === null ? [] : [{ canonical_key: component.canonical_key, value: component.numeric_value }]) : [];
}
