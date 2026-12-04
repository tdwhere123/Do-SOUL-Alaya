import {
  VariableBindingsSchema,
  ftsSurfaceTokens,
  type DisqualificationReason,
  type GroundedObservation,
  type GroundedObservationInput,
  type ObservationIdentitySort,
  type PremiseGoal,
  type ProposalVariableBindings,
  type SourceSemanticResourceLedger,
  type VariableBindings
} from "@do-soul/alaya-protocol";
import { findUnsplitQuoteCodeRanges, matchesGroundedScalarMeasure } from "./numeric-quote-grounding.js";

type BoundPremise = Pick<GroundedObservation, "bindings" | "goal_ids" | "referent_resolution" | "support_role"> & Readonly<{
  temporal_reading?: GroundedObservation["temporal_reading"];
  verbatim_text?: string;
  supporting_spans?: readonly { readonly text: string }[];
}>;

export function normalizeBindingValue(value: string): string {
  return value.normalize("NFKC").trim().toLowerCase().replace(/[\s_-]+/gu, "-");
}

function toDisplaySlug(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-z0-9\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
}

const WEEKDAY_TOKENS: Readonly<Record<string, string>> = {
  "1": "1", monday: "1", mon: "1",
  "2": "2", tuesday: "2", tue: "2", tues: "2",
  "3": "3", wednesday: "3", wed: "3",
  "4": "4", thursday: "4", thu: "4", thur: "4", thurs: "4",
  "5": "5", friday: "5", fri: "5",
  "6": "6", saturday: "6", sat: "6",
  "7": "7", sunday: "7", sun: "7"
};

export function parseWeekdayToken(raw: string): string | undefined {
  return WEEKDAY_TOKENS[toDisplaySlug(raw)];
}

function compatibleDisplayKey(canonicalKey: string, typedValue: string): boolean {
  if (normalizeBindingValue(canonicalKey) === normalizeBindingValue(typedValue)) return true;
  const leftSlug = toDisplaySlug(canonicalKey);
  return leftSlug.length > 0 && leftSlug === toDisplaySlug(typedValue);
}

function checkCanonicalKeyCompatibility(
  canonicalKey: string | undefined,
  entries: ReadonlyMap<string, string>,
  measure: GroundedObservationInput["measure"],
  identitySort?: ObservationIdentitySort
): string | undefined {
  if (canonicalKey === undefined) return undefined;
  if (identitySort?.kind === "entity") {
    const entity = entries.get("entity");
    return entity !== undefined && !compatibleDisplayKey(canonicalKey, entity)
      ? "canonical_key contradicts entity binding" : undefined;
  }
  if (identitySort?.kind === "event_instance") {
    const eventInstance = entries.get("event_instance");
    return eventInstance !== undefined && !compatibleDisplayKey(canonicalKey, eventInstance)
      ? "canonical_key contradicts event_instance binding" : undefined;
  }
  if (identitySort?.kind === "recurrence_slot") {
    if (identitySort.projection === "weekday") {
      const weekday = entries.get("weekday");
      const ckDay = parseWeekdayToken(canonicalKey);
      const boundDay = weekday === undefined ? undefined : parseWeekdayToken(weekday);
      return ckDay !== undefined && boundDay !== undefined && ckDay !== boundDay
        ? "canonical_key contradicts weekday binding" : undefined;
    }
    const activity = entries.get("activity");
    return activity !== undefined && !compatibleDisplayKey(canonicalKey, activity)
      ? "canonical_key contradicts activity binding" : undefined;
  }
  if (identitySort?.kind === "holder_item_class") {
    const itemClass = entries.get("item_class");
    if (itemClass === undefined) return undefined;
    const holder = entries.get("holder");
    const ok = compatibleDisplayKey(canonicalKey, itemClass)
      || (holder !== undefined && compatibleDisplayKey(canonicalKey, `${holder}-${itemClass}`));
    return ok ? undefined : "canonical_key contradicts item_class binding";
  }
  const hasStateKey = measure?.state_key !== undefined || entries.get("state_key") !== undefined;
  const entity = entries.get("entity");
  if (entity !== undefined) {
    return compatibleDisplayKey(canonicalKey, entity) ? undefined : "canonical_key contradicts entity binding";
  }
  if (hasStateKey) return undefined;
  const eventInstance = entries.get("event_instance");
  if (eventInstance !== undefined) {
    return compatibleDisplayKey(canonicalKey, eventInstance) ? undefined : "canonical_key contradicts event_instance binding";
  }
  const weekday = entries.get("weekday");
  if (weekday !== undefined) {
    const ckDay = parseWeekdayToken(canonicalKey);
    const boundDay = parseWeekdayToken(weekday);
    if (ckDay !== undefined && boundDay !== undefined && ckDay !== boundDay) {
      return "canonical_key contradicts weekday binding";
    }
  }
  return undefined;
}

type BindingReconciliationCandidate = Pick<GroundedObservationInput, "measure" | "canonical_key"> & Readonly<{
  bindings?: VariableBindings | ProposalVariableBindings;
  binding_assertions?: VariableBindings | ProposalVariableBindings;
}>;

/** Admission compares independent assertions before a single binding can enter a join or an identity quotient. */
export function reconcileObservationBindings(
  candidate: BindingReconciliationCandidate,
  identitySort?: ObservationIdentitySort
): { bindings: VariableBindings | undefined } | { reason: "conflicting_bindings" | "too_many_bindings"; detail: string } {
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
  const identityConflict = checkCanonicalKeyCompatibility(candidate.canonical_key, entries, candidate.measure, identitySort);
  if (identityConflict !== undefined) {
    return { reason: "conflicting_bindings", detail: identityConflict };
  }
  if (candidate.bindings === undefined && candidate.binding_assertions === undefined) {
    return { bindings: undefined };
  }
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

/** Rejects hallucinated entity/canonical_key handles whose substantive tokens have no lexical match in the exposure. */
export function isProposalIdentifierGroundedInExposure(
  exposureText: string,
  canonicalKey: string | undefined,
  bindings: Readonly<Record<string, string>> | undefined
): boolean {
  const expTokens = ftsSurfaceTokens(exposureText.normalize("NFKC").toLowerCase()).map((t) => t.text);
  for (const val of [canonicalKey, bindings?.entity, bindings?.event_instance]) {
    if (val === undefined) continue;
    const candTokens = ftsSurfaceTokens(val.normalize("NFKC").toLowerCase())
      .map((t) => t.text)
      .filter((t) => /\p{L}/u.test(t) && (t.length >= 3 || CJK_RE.test(t)));
    if (candTokens.length === 0) continue;
    const grounded = candTokens.some((ct) =>
      expTokens.some((et) =>
        et === ct ||
        (et.length >= 4 && ct.length >= 4 && et.slice(0, 4) === ct.slice(0, 4)) ||
        (et.length >= 3 && ct.length >= 3 && (et.includes(ct) || ct.includes(et)))
      )
    );
    if (!grounded) return false;
  }
  return true;
}

function normalizeStateLiteral(text: string): string {
  return text.replace(/\\([!-/:-@\[-`{-~])/gu, "$1").replace(/\s+/gu, " ").trim();
}

/** State values need a complete literal in a cited span. Identifier nomination permits looser lexical matches. */
export function isProposalStateValueGrounded(
  stateValue: string, citedSpans: readonly { readonly text: string }[],
  verifiedMeasureValue: number | undefined, meter?: SourceSemanticResourceLedger
): boolean {
  meter?.charge(Math.max(1, Math.ceil(stateValue.length / 64)), stateValue.length * 4, "state value normalization");
  const value = normalizeStateLiteral(stateValue);
  if (value.length === 0) return false;
  const prose = /^[\p{L}\p{M} ]+$/u.test(value);
  const quote = prose ? value.toLowerCase() : value;
  const wordEdge = (ch: string) => /[\p{L}\p{M}\p{N}_@]/u.test(ch) && !(prose && CJK_RE.test(ch));
  return citedSpans.some((span) => {
    meter?.charge(Math.max(1, Math.ceil(span.text.length / 64)), span.text.length * 4, "state source normalization");
    const literal = normalizeStateLiteral(span.text);
    const text = prose ? literal.toLowerCase() : literal;
    return findUnsplitQuoteCodeRanges({ text, rel_start: 0 }, quote, meter).some(({ start, end }) => {
      const left = text.slice(Math.max(0, start - 3), start);
      const right = text.slice(end, end + 3);
      return !wordEdge(left.match(/[\s\S]$/u)?.[0] ?? "") && !wordEdge(right.match(/^[\s\S]/u)?.[0] ?? "") &&
        !/[\p{L}\p{M}\p{N}_@][.-]$/u.test(left) && !/^[.-][\p{L}\p{M}\p{N}_@]/u.test(right);
    }) || (verifiedMeasureValue !== undefined && matchesGroundedScalarMeasure(value, literal, verifiedMeasureValue, meter));
  });
}

function lexicalTokens(text: string): readonly string[] {
  return (text.normalize("NFKC").toLowerCase().match(/\p{Script=Han}+|[\p{L}\p{N}]+/gu) ?? [])
    .filter((token) => token.length >= 3 || CJK_RE.test(token));
}

function goalLexicalTokens(goal: PremiseGoal): Set<string> {
  const constants = new Set(Object.values(goal.required_bindings ?? {}).map(normalizeBindingValue));
  const tokens = [goal.predicate ?? "", ...(goal.focus_tokens ?? [])].flatMap(lexicalTokens);
  return new Set(tokens.filter((token) => !constants.has(token)));
}

function englishInflectionStem(token: string): string {
  if (!/^[a-z]+$/u.test(token)) return token;
  const match = /^([a-z]+?)(ing|ed|es|s)$/u.exec(token);
  if (match === null) return token;
  const [, rawStem, suffix] = match;
  if (rawStem!.length < 4) return token;
  if ((suffix === "ing" || suffix === "ed") && /([bdgmnprt])\1$/u.test(rawStem!)) {
    const dedoubled = rawStem!.slice(0, -1);
    if (dedoubled.length >= 4) return dedoubled;
  }
  return rawStem!;
}

function lexicalTokenMatches(source: string, token: string): boolean {
  return source === token ||
    (CJK_RE.test(token) && CJK_RE.test(source) && (source.includes(token) || token.includes(source))) ||
    englishInflectionStem(source) === englishInflectionStem(token);
}

function classifySiblingGoalLexicalEvidence(
  premise: BoundPremise,
  goal: PremiseGoal,
  allGoals: readonly PremiseGoal[]
): "matched" | "undecided" | "contradicted" {
  const datedEndpoint = (goal.endpoint_order === 0 || goal.endpoint_order === 1) &&
    premise.goal_ids?.length === 1 && premise.goal_ids[0] === goal.goal_id &&
    premise.temporal_reading?.kind === "interval" &&
    allGoals.some((other) => other.goal_id !== goal.goal_id &&
      (other.endpoint_order === 0 || other.endpoint_order === 1) &&
      other.endpoint_order !== goal.endpoint_order);
  const text = premise.verbatim_text;
  if (allGoals.length < 2 || text === undefined || text.trim().length === 0) return "matched";
  const ownTokens = goalLexicalTokens(goal);
  const siblingTokens = new Set(allGoals.filter((other) =>
    other.goal_id !== goal.goal_id && sameRequiredBindings(goal.required_bindings, other.required_bindings)
  ).flatMap((other) => [...goalLexicalTokens(other)]));
  if (siblingTokens.size === 0) return "matched";
  const distinguishing = [...ownTokens].filter((token) => !siblingTokens.has(token));
  if (distinguishing.length === 0) return "matched";
  const sourceTokens = lexicalTokens([text, ...(premise.supporting_spans ?? []).map((span) => span.text)].join(" "));
  if (distinguishing.some((token) => sourceTokens.some((source) => lexicalTokenMatches(source, token)))) {
    return "matched";
  }
  const siblingOnlyTokens = [...siblingTokens].filter((token) => !ownTokens.has(token));
  const matchesSibling = siblingOnlyTokens.some((token) => sourceTokens.some((source) => lexicalTokenMatches(source, token)));
  if (matchesSibling || (premise.goal_ids?.length ?? 0) !== 1 || premise.goal_ids?.[0] !== goal.goal_id) {
    return "contradicted";
  }
  return datedEndpoint ? "matched" : "undecided";
}

/** Resolves g1/g2 positional aliases only when no goal literally uses a ^g\d+$ goal_id, preserving explicit unknown citations. */
export function resolveObservationGoalIds(
  goalIds: readonly string[] | undefined,
  goals: readonly PremiseGoal[]
): readonly string[] | undefined {
  if (goalIds === undefined || goalIds.length === 0 || goals.length === 0) return goalIds;
  const knownGoalIds = new Set(goals.map((g) => g.goal_id));
  const hasLiteralGNumberGoal = goals.some((g) => /^g\d+$/iu.test(g.goal_id));
  const seen = new Set<string>();
  const mapped: string[] = [];
  for (const rawGoalId of goalIds) {
    let resolved = rawGoalId;
    if (!knownGoalIds.has(rawGoalId) && !hasLiteralGNumberGoal) {
      const match = /^g(\d+)$/iu.exec(rawGoalId);
      if (match !== null) {
        const index = Number(match[1]);
        if (index >= 1 && index <= goals.length) resolved = goals[index - 1]!.goal_id;
      }
    }
    if (!seen.has(resolved)) {
      seen.add(resolved);
      mapped.push(resolved);
    }
  }
  return mapped;
}

export function evaluatePremiseGoalRow(
  premise: BoundPremise, goal: PremiseGoal, allGoals: readonly PremiseGoal[]
): Readonly<{ status: "witnessed" | "candidate" | "unwitnessed"; targeted: boolean; missing_bindings: readonly string[]; missing_output_vars: readonly string[] }> {
  const required = Object.keys(goal.required_bindings ?? {});
  const citedOrInferred = premise.goal_ids?.length
    ? premise.goal_ids.includes(goal.goal_id)
    : required.some((key) => readBinding(premise.bindings, key) !== undefined) &&
      allGoals.filter((other) => sameRequiredBindings(goal.required_bindings, other.required_bindings)).length <= 1;
  const lexicalEvidence = classifySiblingGoalLexicalEvidence(premise, goal, allGoals);
  const targeted = citedOrInferred && conflictingKeys(premise, goal).length === 0 &&
    lexicalEvidence !== "contradicted";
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
  const status = lexicalEvidence === "undecided" || missing_output_vars.length > 0 || unresolvedReferent
    ? "candidate"
    : "witnessed";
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
