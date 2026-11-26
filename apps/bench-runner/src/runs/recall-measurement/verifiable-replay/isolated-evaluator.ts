import { z } from "zod";
import {
  collectTimePhrases,
  hasToken,
  isNegated,
  listTail,
  looksLikeListedName,
  OWNER_NAME,
  OWNER_VERB,
  peelParens,
  polarityItems,
  POST_OWNER,
  POST_OWNER_NAME,
  sentenceHasPronoun,
  splitAttributionClauses,
  splitClauseSpan,
  splitList,
  splitSentences,
  stripListNoise
} from "./structured-answer-clauses.js";

export const OfficialJudgeVerdictSchema = z.enum([
  "correct", "incorrect", "invalid_or_empty", "not_evaluated"
]);
export const StructuredSetCountVerdictSchema = z.enum(["pass", "fail", "unparseable_pending"]);

export type OfficialJudgeVerdict = z.infer<typeof OfficialJudgeVerdictSchema>;
export type StructuredSetCountVerdict = z.infer<typeof StructuredSetCountVerdictSchema>;

const TimeBindingSchema = z.object({
  entity: z.string().min(1),
  time: z.string().min(1),
  aliases: z.array(z.string().min(1)).readonly().optional()
}).strict();

export const StructuredCountRubricSchema = z.object({
  task: z.enum(["exact_count", "enumerate"]),
  required_entities: z.array(z.string().min(1)).min(1).readonly(),
  forbidden_entities: z.array(z.string().min(1)).readonly().optional(),
  entity_aliases: z.record(z.string(), z.array(z.string().min(1)).readonly()).optional(),
  required_count: z.number().int().positive(),
  subject: z.string().min(1).optional(),
  time_bindings: z.array(TimeBindingSchema).readonly().optional(),
  count_units: z.array(z.string().min(1)).readonly().optional()
}).strict();

export type StructuredCountRubric = z.infer<typeof StructuredCountRubricSchema>;

const COUNT_WORDS: Readonly<Record<string, number>> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12
};

const LIST_ORDINAL = /^\s*\d+[.)]\s/gmu;
const CAPACITY = /\d+\s*-?\s*gallon/giu;

export type DiagnosticLexicalContainment = {
  readonly required_hits: readonly string[];
  readonly required_misses: readonly string[];
  readonly hit_rate: number;
  readonly note: "diagnostic_only_not_accuracy";
};

export type IsolatedEvaluation = {
  readonly official_judge_verdict: OfficialJudgeVerdict;
  readonly structured_set_count_verdict: StructuredSetCountVerdict;
  readonly diagnostic_lexical_containment: DiagnosticLexicalContainment;
  readonly structured_reasons: readonly string[];
};

function aliasesFor(rubric: StructuredCountRubric, entity: string): readonly string[] {
  return rubric.entity_aliases?.[entity] ?? [entity];
}

function allAliases(rubric: StructuredCountRubric): readonly string[] {
  return rubric.required_entities.flatMap((entity) => aliasesFor(rubric, entity));
}

function normalizeAnswer(prediction: string): string {
  return prediction.replaceAll("**", " ").replaceAll(/[_*`]/gu, " ");
}

function maskNonCardinality(text: string): string {
  return text.replace(CAPACITY, " CAPACITY ").replace(LIST_ORDINAL, " LISTITEM ");
}

function parseCountToken(token: string): number | undefined {
  if (/^\d+$/u.test(token)) return Number(token);
  return COUNT_WORDS[token];
}

function statedTotals(masked: string, units: readonly string[]): number[] {
  const unit = units.length === 0 ? "[a-z]+" : units.map((row) => row.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&")).join("|");
  const word = "one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\\d+";
  const patterns = [
    new RegExp(String.raw`\b(?:total|altogether|in total|count(?:ing)?)\s+(?:of\s+)?(${word})\b`, "giu"),
    new RegExp(String.raw`\bthere are\s+(${word})\b`, "giu"),
    new RegExp(String.raw`\b(${word})\s+(?:distinct |qualifying |different )?(?:${unit})\b`, "giu")
  ];
  const found: number[] = [];
  for (const pattern of patterns) {
    for (const match of masked.matchAll(pattern)) {
      const value = parseCountToken(match[1]!.toLowerCase());
      if (value !== undefined) found.push(value);
    }
  }
  return found;
}

function entityIn(text: string, rubric: StructuredCountRubric, entity: string): boolean {
  return aliasesFor(rubric, entity).some((alias) => hasToken(text, alias));
}

function stopWords(rubric: StructuredCountRubric): ReadonlySet<string> {
  return new Set([
    ...(rubric.subject !== undefined ? [rubric.subject.toLowerCase()] : []),
    ...(rubric.count_units ?? []).map((unit) => unit.toLowerCase()),
    ...Object.keys(COUNT_WORDS),
    "has", "have", "had", "named", "total", "the", "a", "an", "and", "of", "with", "pets", "pet",
    "names", "instances", "tanks", "tank", "parties", "party", "events", "event", "dinner",
    "is", "are", "was", "were", "be", "been", "being", "who", "which", "that", "both", "all", "also"
  ]);
}

function itemMatchesRequired(item: string, rubric: StructuredCountRubric): boolean {
  return allAliases(rubric).some((alias) => hasToken(item, alias));
}

function isCompetingOnlyClause(clause: string, rubric: StructuredCountRubric): boolean {
  return rubric.subject !== undefined
    && hasCompetingSubject(clause, rubric, rubric.subject)
    && !hasToken(clause, rubric.subject);
}

function collectNameExtras(
  clause: string,
  rubric: StructuredCountRubric,
  stop: ReadonlySet<string>,
  extras: string[]
): void {
  for (const item of splitList(listTail(stripListNoise(clause)))) {
    const label = item.replace(/^[\s.,;:!?]+|[\s.,;:!?]+$/gu, "").trim();
    if (label.length === 0) continue;
    if (isNegated(item) || itemMatchesRequired(label, rubric) || !looksLikeListedName(label, stop)) continue;
    extras.push(label);
  }
}

function assignsCapitalizedObject(clause: string, subject: string): boolean {
  const escaped = subject.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp(
    String.raw`\b${escaped}\s+(?:also\s+)?(?:${OWNER_VERB})\s+[A-Z][\p{L}'-]*`,
    "u"
  ).test(clause) || new RegExp(
    String.raw`\b[A-Z][\p{L}'-]*\s+(?:${POST_OWNER})\s+${escaped}\b`,
    "u"
  ).test(clause);
}

function isExtraEligibleClause(clause: string, rubric: StructuredCountRubric): boolean {
  const cleaned = stripListNoise(clause);
  if (cleaned.includes(":") || /,/.test(cleaned)) return true;
  if (splitList(listTail(cleaned)).length >= 2) return true;
  return rubric.subject !== undefined && assignsCapitalizedObject(clause, rubric.subject);
}

function extraListedNames(text: string, rubric: StructuredCountRubric): string[] {
  const stop = stopWords(rubric);
  const extras: string[] = [];
  for (const sentence of splitSentences(text)) {
    const { host, inner } = peelParens(sentence);
    let hostHasTargetList = false;
    for (const hc of splitClauseSpan(host)) {
      if (isCompetingOnlyClause(hc, rubric)) continue;
      if (!isExtraEligibleClause(hc, rubric)) continue;
      hostHasTargetList = true;
      collectNameExtras(hc, rubric, stop, extras);
    }
    for (const body of inner) {
      for (const ic of splitSentences(body).flatMap(splitClauseSpan)) {
        if (isCompetingOnlyClause(ic, rubric)) continue;
        if (!isExtraEligibleClause(ic, rubric) && !hostHasTargetList) continue;
        collectNameExtras(ic, rubric, stop, extras);
      }
    }
  }
  return extras;
}

function entityAffirmedIn(sentence: string, rubric: StructuredCountRubric, entity: string): boolean {
  return polarityItems(sentence).some((item) =>
    !item.negated && aliasesFor(rubric, entity).some((alias) => hasToken(item.text, alias))
  );
}

function entityAffirmed(sentences: readonly string[], rubric: StructuredCountRubric, entity: string): boolean {
  return sentences.some((sentence) => entityAffirmedIn(sentence, rubric, entity));
}

const PRONOUN_NAMES = new Set(["she", "he", "they", "her", "his", "their"]);

type SubjectOwner = "target" | "competitor" | "none";

function namedOwner(name: string, rubric: StructuredCountRubric, subject: string): SubjectOwner {
  const lower = name.toLowerCase();
  if (PRONOUN_NAMES.has(lower)) return "none";
  if (hasToken(name, subject)) return "target";
  if (stopWords(rubric).has(lower)) return "none";
  return allAliases(rubric).some((alias) => hasToken(name, alias)) ? "none" : "competitor";
}

function hasCompetingSubject(sentence: string, rubric: StructuredCountRubric, subject: string): boolean {
  return [...sentence.matchAll(OWNER_NAME), ...sentence.matchAll(POST_OWNER_NAME)]
    .some((match) => namedOwner(match[1]!, rubric, subject) === "competitor");
}

function tokenIndex(clause: string, needle: string): number {
  return clause.search(new RegExp(
    `(?<![\\p{L}\\p{N}_])${needle.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&")}(?![\\p{L}\\p{N}_])`,
    "iu"
  ));
}

function clauseOwnerForEntity(
  clause: string,
  entity: string,
  rubric: StructuredCountRubric,
  subject: string,
  lastOwner: SubjectOwner
): SubjectOwner {
  const alias = aliasesFor(rubric, entity).find((name) => hasToken(clause, name));
  if (alias === undefined) {
    return sentenceHasPronoun(clause) ? lastOwner : "none";
  }
  const entityAt = tokenIndex(clause, alias);
  const realPres = [...clause.matchAll(OWNER_NAME)]
    .filter((match) => namedOwner(match[1]!, rubric, subject) !== "none");
  const post = [...clause.matchAll(POST_OWNER_NAME)].find((match) => {
    const at = match.index ?? 0;
    return at >= entityAt && !realPres.some((pre) => (pre.index ?? 0) > entityAt && (pre.index ?? 0) < at);
  });
  if (post !== undefined) return namedOwner(post[1]!, rubric, subject);
  let owner: SubjectOwner = "none";
  for (const match of realPres) {
    if ((match.index ?? 0) > entityAt) break;
    owner = namedOwner(match[1]!, rubric, subject);
  }
  if (owner !== "none") return owner;
  return sentenceHasPronoun(clause) ? lastOwner : "none";
}

function lastExplicitOwner(clause: string, rubric: StructuredCountRubric, subject: string): SubjectOwner | null {
  const hits = [...clause.matchAll(OWNER_NAME), ...clause.matchAll(POST_OWNER_NAME)]
    .sort((left, right) => (left.index ?? 0) - (right.index ?? 0));
  let owner: SubjectOwner | null = null;
  for (const match of hits) {
    const kind = namedOwner(match[1]!, rubric, subject);
    if (kind !== "none") owner = kind;
  }
  return owner;
}

function entityBoundToSubject(
  clauses: readonly string[],
  rubric: StructuredCountRubric,
  entity: string,
  subject: string
): boolean {
  let lastOwner: SubjectOwner = "none";
  let unattributedOrTarget = false;
  let competitor = false;
  for (const clause of clauses) {
    const owner = clauseOwnerForEntity(clause, entity, rubric, subject, lastOwner);
    const explicit = lastExplicitOwner(clause, rubric, subject);
    if (explicit !== null) lastOwner = explicit;
    if (!entityAffirmedIn(clause, rubric, entity)) continue;
    if (owner === "competitor") competitor = true;
    else unattributedOrTarget = true;
  }
  return unattributedOrTarget && !competitor;
}

function timeReasons(sentences: readonly string[], rubric: StructuredCountRubric): string[] {
  const reasons: string[] = [];
  for (const binding of rubric.time_bindings ?? []) {
    const aliases = (binding.aliases ?? [binding.time]).map((alias) => alias.toLowerCase());
    const entitySentences = sentences.filter((sentence) => entityIn(sentence, rubric, binding.entity));
    const phrases = entitySentences.flatMap(collectTimePhrases);
    const matched = phrases.some((phrase) => aliases.some((alias) => phrase.includes(alias) || alias.includes(phrase)));
    const unmatched = phrases.filter((phrase) => !aliases.some((alias) => phrase.includes(alias) || alias.includes(phrase)));
    if (phrases.length === 0) reasons.push(`missing_time_binding:${binding.entity}:${binding.time}`);
    else if (!matched || unmatched.length > 0) reasons.push(`contradictory_time_binding:${binding.entity}:${binding.time}`);
  }
  return reasons;
}

function lexicalContainment(text: string, rubric: StructuredCountRubric): DiagnosticLexicalContainment {
  const requiredHits = rubric.required_entities.filter((entity) => entityIn(text, rubric, entity));
  return {
    required_hits: requiredHits,
    required_misses: rubric.required_entities.filter((entity) => !requiredHits.includes(entity)),
    hit_rate: requiredHits.length / rubric.required_entities.length,
    note: "diagnostic_only_not_accuracy"
  };
}

export function scoreStructuredSetCount(
  prediction: string,
  rubricInput: StructuredCountRubric
): { readonly verdict: StructuredSetCountVerdict; readonly reasons: readonly string[] } {
  const rubric = StructuredCountRubricSchema.parse(rubricInput);
  const trimmed = prediction.trim();
  if (trimmed.length === 0) return { verdict: "unparseable_pending", reasons: ["empty_prediction"] };
  const text = normalizeAnswer(trimmed);
  const sentences = splitSentences(text);
  const clauses = splitAttributionClauses(text);
  const hasListOrdinal = LIST_ORDINAL.test(trimmed);
  LIST_ORDINAL.lastIndex = 0;
  const totals = statedTotals(maskNonCardinality(text.toLowerCase()), rubric.count_units ?? []);
  const mentioned = rubric.required_entities.filter((entity) => entityIn(text, rubric, entity));
  const extras = extraListedNames(text, rubric);
  if (mentioned.length === 0 && totals.length === 0 && extras.length === 0) {
    if (hasListOrdinal) return { verdict: "fail", reasons: ["bare_list_ordinals_without_target_entities"] };
    return { verdict: "unparseable_pending", reasons: ["no_entities_or_count"] };
  }
  const reasons: string[] = [];
  for (const entity of rubric.required_entities) {
    if (!entityAffirmed(sentences, rubric, entity)) reasons.push(`required_not_affirmed:${entity}`);
  }
  for (const entity of rubric.forbidden_entities ?? []) {
    if (entityAffirmed(sentences, rubric, entity)) reasons.push(`extra_entity:${entity}`);
  }
  for (const extra of extras) reasons.push(`extra_entity:${extra}`);
  if (rubric.subject !== undefined) {
    for (const entity of rubric.required_entities) {
      if (entityAffirmed(sentences, rubric, entity) && !entityBoundToSubject(clauses, rubric, entity, rubric.subject)) {
        reasons.push(`wrong_subject:${entity}`);
      }
    }
  }
  reasons.push(...timeReasons(sentences, rubric));
  if (rubric.task === "exact_count" && totals.length === 0) reasons.push("missing_stated_count");
  if (totals.some((value) => value !== rubric.required_count)) reasons.push("wrong_stated_count");
  return { verdict: reasons.length === 0 ? "pass" : "fail", reasons };
}

export function evaluateIsolated(input: {
  readonly gold: StructuredCountRubric;
  readonly prediction: string;
  readonly official_judge_verdict?: OfficialJudgeVerdict;
}): IsolatedEvaluation {
  const prediction = input.prediction;
  const official = input.official_judge_verdict
    ?? (prediction.trim().length === 0 ? "invalid_or_empty" : "not_evaluated");
  const scored = scoreStructuredSetCount(prediction, input.gold);
  return {
    official_judge_verdict: official,
    structured_set_count_verdict: scored.verdict,
    diagnostic_lexical_containment: lexicalContainment(normalizeAnswer(prediction), input.gold),
    structured_reasons: scored.reasons
  };
}
