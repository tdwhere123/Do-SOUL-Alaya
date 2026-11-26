import { z } from "zod";

export const OfficialJudgeVerdictSchema = z.enum([
  "correct", "incorrect", "invalid_or_empty", "not_evaluated"
]);
export const StructuredSetCountVerdictSchema = z.enum(["pass", "fail", "unparseable_pending"]);

export type OfficialJudgeVerdict = z.infer<typeof OfficialJudgeVerdictSchema>;
export type StructuredSetCountVerdict = z.infer<typeof StructuredSetCountVerdictSchema>;

const TimeBindingSchema = z.object({
  entity: z.string().min(1),
  time: z.string().min(1)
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

const NEGATION_LEFT = /\b(?:not|never|no|without|except|excluding|neither)\b/u;
const NEGATION_RIGHT = /\b(?:not|never|didn't|did not|didnt|n't)\b/u;
const DID_NOT_ATTEND = /\bdid(?:n't| not)\s+attend\b/u;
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

function normalizeAnswer(prediction: string): string {
  return prediction.replaceAll("**", " ").replaceAll(/[_*`]/gu, " ").toLowerCase();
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

function windowsFor(text: string, needle: string): string[] {
  const lowered = needle.toLowerCase();
  const windows: string[] = [];
  let from = 0;
  while (from < text.length) {
    const at = text.indexOf(lowered, from);
    if (at < 0) break;
    windows.push(text.slice(Math.max(0, at - 48), Math.min(text.length, at + lowered.length + 48)));
    from = at + Math.max(lowered.length, 1);
  }
  return windows;
}

function entityMentioned(text: string, rubric: StructuredCountRubric, entity: string): boolean {
  return aliasesFor(rubric, entity).some((alias) => windowsFor(text, alias.toLowerCase()).length > 0);
}

function windowNegated(snippet: string): boolean {
  const left = snippet.slice(0, Math.min(snippet.length, 56));
  const right = snippet.slice(Math.max(0, snippet.length - 56));
  return NEGATION_LEFT.test(left) || NEGATION_RIGHT.test(right) || DID_NOT_ATTEND.test(snippet);
}

function entityAffirmed(text: string, rubric: StructuredCountRubric, entity: string): boolean {
  const snippets = aliasesFor(rubric, entity).flatMap((alias) => windowsFor(text, alias.toLowerCase()));
  return snippets.some((snippet) => !windowNegated(snippet));
}

function clauses(text: string): string[] {
  return text.split(/[.;:\n]+/u).flatMap((part) => part.split(/\s*,\s*|\s+\band\b\s+/u)).map((part) => part.trim()).filter((part) => part.length > 0);
}

function timeBindingHolds(text: string, rubric: StructuredCountRubric, binding: { entity: string; time: string }): boolean {
  const time = binding.time.toLowerCase();
  const names = aliasesFor(rubric, binding.entity).map((alias) => alias.toLowerCase());
  return clauses(text).some((clause) => names.some((name) => clause.includes(name)) && clause.includes(time) && !windowNegated(clause));
}

function lexicalContainment(text: string, rubric: StructuredCountRubric): DiagnosticLexicalContainment {
  const requiredHits = rubric.required_entities.filter((entity) => entityMentioned(text, rubric, entity));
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
  const hasListOrdinal = LIST_ORDINAL.test(trimmed);
  LIST_ORDINAL.lastIndex = 0;
  const totals = statedTotals(maskNonCardinality(text), rubric.count_units ?? []);
  const mentioned = rubric.required_entities.filter((entity) => entityMentioned(text, rubric, entity));
  if (mentioned.length === 0 && totals.length === 0) {
    if (hasListOrdinal) return { verdict: "fail", reasons: ["bare_list_ordinals_without_target_entities"] };
    return { verdict: "unparseable_pending", reasons: ["no_entities_or_count"] };
  }
  const reasons: string[] = [];
  for (const entity of rubric.required_entities) {
    if (!entityAffirmed(text, rubric, entity)) reasons.push(`required_not_affirmed:${entity}`);
  }
  for (const entity of rubric.forbidden_entities ?? []) {
    if (entityAffirmed(text, rubric, entity)) reasons.push(`extra_entity:${entity}`);
  }
  if (rubric.subject !== undefined && windowsFor(text, rubric.subject.toLowerCase()).length === 0) {
    reasons.push(`missing_subject:${rubric.subject}`);
  }
  for (const binding of rubric.time_bindings ?? []) {
    if (!timeBindingHolds(text, rubric, binding)) reasons.push(`time_binding:${binding.entity}:${binding.time}`);
  }
  if (rubric.task === "exact_count") {
    if (totals.length === 0) reasons.push("missing_stated_count");
    if (totals.some((value) => value !== rubric.required_count)) reasons.push("wrong_stated_count");
  }
  if (hasListOrdinal && mentioned.length === 0) reasons.push("bare_list_ordinals_without_target_entities");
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
