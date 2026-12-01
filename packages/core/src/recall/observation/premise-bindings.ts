import { VariableBindingsSchema, type DisqualificationReason, type GroundedObservation, type GroundedObservationInput, type PremiseGoal, type VariableBindings } from "@do-soul/alaya-protocol";

type BoundPremise = Pick<GroundedObservation, "bindings" | "goal_ids" | "referent_resolution" | "support_role"> & Readonly<{
  temporal_reading?: GroundedObservation["temporal_reading"];
  verbatim_text?: string;
  supporting_spans?: readonly { readonly text: string }[];
}>;

export function normalizeBindingValue(value: string): string {
  return value.normalize("NFKC").trim().toLowerCase().replace(/[\s_-]+/gu, "-");
}

/** Admission compares independent assertions before a single binding can enter a join or an identity quotient. */
export function reconcileObservationBindings(candidate: Pick<GroundedObservationInput, "bindings" | "binding_assertions" | "measure">):
  { bindings: VariableBindings | undefined } | { reason: "conflicting_bindings" | "too_many_bindings"; detail: string } {
  const entries = new Map(Object.entries(candidate.bindings ?? {}));
  for (const [key, value] of Object.entries(candidate.binding_assertions ?? {})) {
    const first = entries.get(key);
    if (first !== undefined && normalizeBindingValue(first) !== normalizeBindingValue(value)) {
      return { reason: "conflicting_bindings", detail: `incompatible assertions for ${key}` };
    }
    if (first === undefined) entries.set(key, value);
  }
  const measureKey = candidate.measure?.state_key;
  const boundKey = entries.get("state_key");
  if (measureKey !== undefined && boundKey !== undefined && normalizeBindingValue(measureKey) !== normalizeBindingValue(boundKey)) {
    return { reason: "conflicting_bindings", detail: "measure and binding disagree on state_key" };
  }
  if (candidate.binding_assertions === undefined) return { bindings: candidate.bindings };
  const combined = VariableBindingsSchema.safeParse(Object.fromEntries(entries));
  return combined.success ? { bindings: combined.data } : { reason: "too_many_bindings", detail: "combined bindings exceed the observation limit" };
}

function readBinding(bindings: Readonly<VariableBindings> | undefined, key: string): string | undefined {
  return bindings !== undefined && Object.hasOwn(bindings, key) ? bindings[key] : undefined;
}

const SCOPE_KEYS = new Set(["scope", "domain", "jurisdiction", "domain_scope"]);

export function readJoinDomainValue(bindings: Readonly<VariableBindings> | undefined, key: string): string | undefined {
  const raw = readBinding(bindings, key);
  if (raw === undefined) return undefined;
  const norm = normalizeBindingValue(raw);
  return norm.length === 0 ? undefined : norm;
}

function conflictingKeys(premise: BoundPremise, goal: PremiseGoal): readonly string[] {
  return Object.entries(goal.required_bindings ?? {}).flatMap(([key, expected]) => {
    const actual = readJoinDomainValue(premise.bindings, key);
    return actual !== undefined && actual !== normalizeBindingValue(expected) ? [key] : [];
  });
}

function sameRequiredBindings(left: VariableBindings | undefined, right: VariableBindings | undefined): boolean {
  const entries = Object.entries(left ?? {});
  return entries.length === Object.keys(right ?? {}).length && entries.every(([key, value]) => {
    const other = readBinding(right, key);
    return other !== undefined && normalizeBindingValue(value) === normalizeBindingValue(other);
  });
}

const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

function lexicalTokens(text: string): readonly string[] {
  return (text.normalize("NFKC").toLowerCase().match(/\p{Script=Han}+|[\p{L}\p{N}]+/gu) ?? [])
    .filter((token) => token.length >= 3 || CJK_RE.test(token));
}

function goalLexicalTokens(goal: PremiseGoal): Set<string> {
  const constants = new Set(Object.values(goal.required_bindings ?? {}).map(normalizeBindingValue));
  const tokens = [goal.predicate ?? "", ...(goal.focus_tokens ?? [])].flatMap(lexicalTokens);
  return new Set(tokens.filter((token) => !constants.has(token)));
}

function lacksDistinguishingSourceToken(premise: BoundPremise, goal: PremiseGoal, allGoals: readonly PremiseGoal[]): boolean {
  if ((goal.endpoint_order === 0 || goal.endpoint_order === 1) &&
    premise.goal_ids?.length === 1 && premise.goal_ids[0] === goal.goal_id &&
    premise.temporal_reading?.kind === "interval" &&
    allGoals.some((other) => other.goal_id !== goal.goal_id &&
      (other.endpoint_order === 0 || other.endpoint_order === 1) &&
      other.endpoint_order !== goal.endpoint_order)) {
    return false;
  }
  const text = premise.verbatim_text;
  if (allGoals.length < 2 || text === undefined || text.trim().length === 0) return false;
  const siblingTokens = new Set(allGoals.filter((other) =>
    other.goal_id !== goal.goal_id && sameRequiredBindings(goal.required_bindings, other.required_bindings)
  ).flatMap((other) => [...goalLexicalTokens(other)]));
  if (siblingTokens.size === 0) return false;
  const distinguishing = [...goalLexicalTokens(goal)].filter((token) => !siblingTokens.has(token));
  if (distinguishing.length === 0) return false;
  const sourceTokens = lexicalTokens([text, ...(premise.supporting_spans ?? []).map((span) => span.text)].join(" "));
  return !distinguishing.some((token) => sourceTokens.some((source) =>
    source === token ||
    (CJK_RE.test(token) && CJK_RE.test(source) && (source.includes(token) || token.includes(source))) ||
    (token.length >= 4 && source.length >= 4 && token.slice(0, 4) === source.slice(0, 4))
  ));
}

export function evaluatePremiseGoalRow(
  premise: BoundPremise, goal: PremiseGoal, allGoals: readonly PremiseGoal[]
): Readonly<{ status: "witnessed" | "candidate" | "unwitnessed"; targeted: boolean; missing_bindings: readonly string[]; missing_output_vars: readonly string[] }> {
  const required = Object.keys(goal.required_bindings ?? {});
  const citedOrInferred = premise.goal_ids?.length
    ? premise.goal_ids.includes(goal.goal_id)
    : required.some((key) => readBinding(premise.bindings, key) !== undefined) &&
      allGoals.filter((other) => sameRequiredBindings(goal.required_bindings, other.required_bindings)).length <= 1;
  const targeted = citedOrInferred && conflictingKeys(premise, goal).length === 0 &&
    !lacksDistinguishingSourceToken(premise, goal, allGoals);
  const missing_bindings = required.filter((key) => readJoinDomainValue(premise.bindings, key) === undefined);
  const missing_output_vars = (goal.output_vars ?? []).filter((key) => readJoinDomainValue(premise.bindings, key) === undefined);
  if (!targeted || missing_bindings.length > 0 ||
    (goal.support_role !== undefined && premise.support_role !== undefined && goal.support_role !== premise.support_role)) {
    return { status: "unwitnessed", targeted, missing_bindings, missing_output_vars };
  }
  const joinVars = goal.join_vars ?? [];
  const unresolvedReferent = premise.referent_resolution === "collective_or_deictic" &&
    ((goal.output_vars?.length ?? 0) > 0 || joinVars.length === 0 ||
      joinVars.some((key) => readJoinDomainValue(premise.bindings, key) === undefined));
  const status = missing_output_vars.length > 0 || unresolvedReferent ? "candidate" : "witnessed";
  return { status, targeted, missing_bindings, missing_output_vars };
}

export function matchesPremiseGoal(premise: BoundPremise, goal: PremiseGoal, allGoals: readonly PremiseGoal[] = [goal]): boolean {
  return evaluatePremiseGoalRow(premise, goal, allGoals).status === "witnessed";
}

export function premiseBindingConflict(obs: GroundedObservation, goals: readonly PremiseGoal[]): DisqualificationReason | undefined {
  const conflicts = goals.filter((goal) => obs.goal_ids?.length
    ? obs.goal_ids.includes(goal.goal_id)
    : Object.keys(goal.required_bindings ?? {}).some((key) => readBinding(obs.bindings, key) !== undefined)
  ).map((goal) => conflictingKeys(obs, goal));
  if (conflicts.length === 0 || conflicts.some((keys) => keys.length === 0)) return undefined;
  return conflicts.flat().some((key) => SCOPE_KEYS.has(key)) ? "scope_conflict" : "binding_conflict";
}

export function hasConflictingPremiseBindings(obs: GroundedObservation, goals: readonly PremiseGoal[]): boolean {
  return premiseBindingConflict(obs, goals) !== undefined;
}
