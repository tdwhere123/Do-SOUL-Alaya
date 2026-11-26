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
  splitAtDepthZero,
  splitAttributionClauses,
  splitClauseSpan,
  splitCountClauses,
  splitList,
  splitSentences,
  splitTopLevelColon,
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

type ClauseCountInfo = {
  readonly globalTotals: readonly number[];
  readonly localCounts: readonly number[];
  readonly affirmed: ReadonlySet<string>;
  readonly hasAdditive: boolean;
};

const ADDITIVE_INCREMENT = /\b(?:another|one more|an additional|a third|also\s+(?:got|adopted|has|have|had|acquired|set up))\b/iu;

function clauseHasNonNegatedAdditive(maskedClause: string): boolean {
  for (const span of maskedClause.matchAll(/[^.!?;,\n()]+/gu)) {
    if (!isNegated(span[0]!) && ADDITIVE_INCREMENT.test(span[0]!)) return true;
  }
  return false;
}

function collectClauseCounts(sentences: readonly string[], rubric: StructuredCountRubric): ClauseCountInfo[] {
  const units = rubric.count_units ?? [];
  const unit = units.length === 0 ? "[a-z]+" : units.map((row) => row.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&")).join("|");
  const word = "one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\\d+";
  const globalPatterns = [
    new RegExp(String.raw`\b(?:total|altogether|in total|count(?:ing)?)\s+(?:of\s+)?(${word})\b`, "giu"),
    new RegExp(String.raw`\b(?:exactly|only|just)\s+(${word})\s+(?:distinct |qualifying |different )?(?:${unit})\b`, "giu"),
    new RegExp(String.raw`\b(${word})\s+(?:distinct |qualifying |different )?(?:${unit})\s+(?:in total|altogether|overall)\b`, "giu"),
    new RegExp(String.raw`\bthere are\s+(${word})\s+(?:distinct |qualifying |different )?(?:${unit})\b`, "giu")
  ];
  const localPattern = new RegExp(String.raw`\b(${word})\s+(?:distinct |qualifying |different )?(?:${unit})\b`, "giu");
  return sentences.flatMap(splitCountClauses).map((clause) => {
    const maskedClause = maskNonCardinality(clause.toLowerCase());
    const globalTotals = globalPatterns.flatMap((pattern) =>
      [...maskedClause.matchAll(pattern)]
        .map((match) => parseCountToken(match[1]!.toLowerCase()))
        .filter((value): value is number => value !== undefined)
    );
    const localCounts = [...maskedClause.matchAll(localPattern)]
      .map((match) => parseCountToken(match[1]!.toLowerCase()))
      .filter((value): value is number => value !== undefined);
    const affirmed = new Set(rubric.required_entities.filter((entity) => entityAffirmedIn(clause, rubric, entity)));
    return {
      globalTotals,
      localCounts,
      affirmed,
      hasAdditive: affirmed.size > 0 && clauseHasNonNegatedAdditive(maskedClause)
    };
  });
}

function hasWrongStatedCount(
  clauseInfos: readonly ClauseCountInfo[],
  rubric: StructuredCountRubric,
  affirmedRequiredCount: number,
  affirmedForbiddenCount: number,
  extrasCount: number
): boolean {
  if (clauseInfos.some((info) => info.globalTotals.some((value) => value !== rubric.required_count))) return true;
  const seenSoFar = new Set<string>();
  for (let i = 0; i < clauseInfos.length; i += 1) {
    const info = clauseInfos[i]!;
    for (const entity of info.affirmed) seenSoFar.add(entity);
    const mismatched = info.localCounts.filter((value) => value !== rubric.required_count);
    if (mismatched.length === 0) continue;
    if (affirmedRequiredCount !== rubric.required_count || affirmedForbiddenCount > 0 || extrasCount > 0) return true;
    const laterAdditiveNew = new Set(
      clauseInfos.slice(i + 1)
        .filter((later) => later.hasAdditive)
        .flatMap((later) => [...later.affirmed])
        .filter((entity) => !seenSoFar.has(entity))
    );
    if (mismatched.some((k) => k >= rubric.required_count || info.affirmed.size > k || laterAdditiveNew.size < rubric.required_count - k)) {
      return true;
    }
  }
  return false;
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
  requireCapitalized: boolean,
  extras: string[]
): void {
  for (const item of splitList(listTail(stripListNoise(clause)))) {
    const label = item.replace(/^[\s.,;:!?"'“”‘’]+|[\s.,;:!?"'“”‘’]+$/gu, "").trim();
    if (label.length === 0) continue;
    if (isNegated(item) || itemMatchesRequired(label, rubric) || !looksLikeListedName(label, stop, requireCapitalized)) continue;
    extras.push(label);
  }
}

function assignsCapitalizedObject(clause: string, subject: string): boolean {
  const escaped = subject.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp(
    String.raw`(?<![\p{L}\p{N}_])${escaped}\s+(?:(?i:also)\s+)?(?i:${OWNER_VERB})\s+\p{Lu}[\p{L}'-]*(?![\p{L}\p{N}_])`,
    "u"
  ).test(clause) || new RegExp(
    String.raw`(?<![\p{L}\p{N}_])\p{Lu}[\p{L}'-]*\s+(?i:${POST_OWNER})\s+${escaped}(?![\p{L}\p{N}_])`,
    "u"
  ).test(clause);
}

function isExtraEligibleClause(clause: string, rubric: StructuredCountRubric): boolean {
  const cleaned = stripListNoise(clause);
  if (cleaned.includes(":") || /,/.test(cleaned)) return true;
  if (splitList(listTail(cleaned)).length >= 2) return true;
  return rubric.subject !== undefined && assignsCapitalizedObject(clause, rubric.subject);
}

function extractUnitStems(rubric: StructuredCountRubric): string[] {
  const stems = new Set<string>();
  for (const entity of rubric.required_entities) {
    for (const match of entity.matchAll(/\b\d+\s*-?\s*([a-z]+)\b/giu)) {
      stems.add(match[1]!.toLowerCase());
    }
  }
  return [...stems];
}

function extraUnitDescriptors(
  sentences: readonly string[],
  rubric: StructuredCountRubric,
  unitStems: readonly string[]
): string[] {
  const unitPattern = unitStems.map((stem) => stem.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&")).join("|");
  const descriptor = new RegExp(String.raw`\b(\d+)\s*-?\s*(${unitPattern})s?\b`, "giu");
  const extras: string[] = [];
  for (const sentence of sentences) {
    for (const item of polarityItems(sentence)) {
      if (item.negated) continue;
      for (const match of item.text.matchAll(descriptor)) {
        const candidate = `${match[1]}-${match[2]!.toLowerCase()}`;
        if (itemMatchesRequired(match[0], rubric) || itemMatchesRequired(candidate, rubric)) continue;
        if ((rubric.forbidden_entities ?? []).some((forbidden) => hasToken(candidate, forbidden))) continue;
        if (!extras.includes(candidate)) extras.push(candidate);
      }
    }
  }
  return extras;
}

function extraListedNames(text: string, rubric: StructuredCountRubric): string[] {
  const sentences = splitSentences(text);
  const unitStems = extractUnitStems(rubric);
  if (unitStems.length > 0) return extraUnitDescriptors(sentences, rubric, unitStems);
  const requireCapitalized = rubric.required_entities.every((entity) => /^\p{Lu}/u.test(entity));
  const stop = stopWords(rubric);
  const extras: string[] = [];
  for (const sentence of sentences) {
    const { host, inner } = peelParens(sentence);
    let hostHasTargetList = false;
    for (const hc of splitClauseSpan(host)) {
      if (isCompetingOnlyClause(hc, rubric)) continue;
      if (!isExtraEligibleClause(hc, rubric)) continue;
      hostHasTargetList = true;
      collectNameExtras(hc, rubric, stop, requireCapitalized, extras);
    }
    for (const body of inner) {
      for (const ic of splitSentences(body).flatMap(splitClauseSpan)) {
        if (isCompetingOnlyClause(ic, rubric)) continue;
        if (!isExtraEligibleClause(ic, rubric) && !hostHasTargetList) continue;
        collectNameExtras(ic, rubric, stop, requireCapitalized, extras);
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
  if (!/^\p{Lu}/u.test(name)) return "none";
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

function expandParenEntityPart(part: string, rubric: StructuredCountRubric): string[] {
  const { host, inner } = peelParens(part);
  if (!inner.some((body) => rubric.required_entities.some((entity) => entityIn(body, rubric, entity)))) return [part];
  return [...splitMultiEntityClause(host, rubric), ...inner.flatMap((body) => splitMultiEntityClause(body, rubric))]
    .filter((chunk) => chunk.trim().length > 0);
}

function splitMultiEntityClause(clause: string, rubric: StructuredCountRubric): string[] {
  const colon = splitTopLevelColon(clause);
  const target = colon !== null && colon.right.trim().length > 0
    && !rubric.required_entities.some((entity) => entityIn(colon.left, rubric, entity))
    ? colon.right
    : clause;
  if (rubric.required_entities.filter((entity) => entityIn(target, rubric, entity)).length <= 1) return [target];
  const expanded = splitAtDepthZero(target).flatMap((part) => expandParenEntityPart(part, rubric));
  const merged: string[] = [];
  for (const part of expanded) {
    if (!rubric.required_entities.some((e) => entityIn(part, rubric, e)) && merged.length > 0) {
      merged[merged.length - 1] = `${merged[merged.length - 1]} and ${part}`;
    } else {
      merged.push(part);
    }
  }
  return merged;
}

function timeReasons(sentences: readonly string[], rubric: StructuredCountRubric): string[] {
  const reasons: string[] = [];
  const fragments = sentences.flatMap((sentence) => splitMultiEntityClause(sentence, rubric));
  for (const binding of rubric.time_bindings ?? []) {
    const aliases = (binding.aliases ?? [binding.time]).map((alias) => alias.toLowerCase());
    const entityFragments = fragments.filter((fragment) => entityIn(fragment, rubric, binding.entity));
    const phrases = entityFragments.flatMap(collectTimePhrases);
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
  const clauseInfos = collectClauseCounts(sentences, rubric);
  const mentioned = rubric.required_entities.filter((entity) => entityIn(text, rubric, entity));
  const extras = extraListedNames(text, rubric);
  const totalMentionedCounts = clauseInfos.reduce(
    (sum, info) => sum + info.globalTotals.length + info.localCounts.length,
    0
  );
  if (mentioned.length === 0 && totalMentionedCounts === 0 && extras.length === 0) {
    if (hasListOrdinal) return { verdict: "fail", reasons: ["bare_list_ordinals_without_target_entities"] };
    return { verdict: "unparseable_pending", reasons: ["no_entities_or_count"] };
  }
  const reasons: string[] = [];
  let affirmedRequiredCount = 0;
  for (const entity of rubric.required_entities) {
    if (entityAffirmed(sentences, rubric, entity)) affirmedRequiredCount += 1;
    else reasons.push(`required_not_affirmed:${entity}`);
  }
  let affirmedForbiddenCount = 0;
  for (const entity of rubric.forbidden_entities ?? []) {
    if (entityAffirmed(sentences, rubric, entity)) {
      affirmedForbiddenCount += 1;
      reasons.push(`extra_entity:${entity}`);
    }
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
  if (rubric.task === "exact_count" && totalMentionedCounts === 0) reasons.push("missing_stated_count");
  if (hasWrongStatedCount(clauseInfos, rubric, affirmedRequiredCount, affirmedForbiddenCount, extras.length)) {
    reasons.push("wrong_stated_count");
  }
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
