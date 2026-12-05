import type {
  GroundedObservation, IssuedSpanEntry, SourceExposureDescriptor, SourceSemanticResourceLedger, TaskContract
} from "@do-soul/alaya-protocol";
import { citedClauses, enclosingCitedClause, spanReopenedIn, startsWithPastVerb } from "./cited-observation-clause.js";
import { normalizeBindingValue, resolveObservationGoalIds } from "./premise-bindings.js";
import { resolveObservationTurnSpeaker } from "./subject-attribution.js";

type FrozenGoal = Pick<TaskContract, "objective" | "target_subject" | "premise_goals" | "allowed_realization_states" | "identity_sort">;
type Predicate = Readonly<{ relation: readonly string[]; object: readonly string[]; modifier?: readonly string[]; itemSlot: boolean }>;
type Requirement = Readonly<{
  predicate?: Predicate;
  requiresPredicate: boolean;
  subject?: string;
  goals?: TaskContract["premise_goals"];
  realization: FrozenGoal["allowed_realization_states"];
}>;
type PositiveConstraintResult = Readonly<{ status: "true" | "false" | "unknown"; witnessSpans?: readonly IssuedSpanEntry[] }>;
type Clause = Readonly<{ text: string; spans: readonly IssuedSpanEntry[] }>;

const AUXILIARY = /\b(?:do|does|did|has|have|had|is|are|was|were|will|would|can|could)\b/iu;
const QUESTION_START = /^(?:who|what|when|where|why|how|which|did|do|does|is|are|was|were|have|has|can|could|will|would)\b/iu;
const CONTEXT_SUFFIX = /\s+(?:in|during|since|on|at|before|after|between|from|last|this|next|per)\b/iu;
const DETERMINER = /^(?:an?|the|my|your|his|her|their|our|some|any|currently|ever|already|actually|distinct|different|latest|current)\s+/iu;
const OBJECT_BOUNDARY = /^(?:and|or|but|about|during|with|from|for|on|at|before|after|while|since|because|when|that|which)$/u;
const EXCLUDED_ALTERNATIVE = /^(?:not|without|except|instead of|rather than|other than|as opposed to)\b/u;
const COUNT_QUANTIFIER = /^(?:(?:at (?:least|most)|more than|fewer than|exactly)\s+)?(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+/iu;
const STATE_SLOT = /\s+(?:state|status|value|amount|level|name|handle|speed)(?:\s+and\s+(?:state|status|value|amount|level|name|handle|speed))*[?.!\s]*$/iu;
const CITATION_VERB = /^(?:mention|say|state|report|write)$/iu;
const FILLER = /^(?:yes|no|yeah|yep|yup|sure|okay|ok|fine|of course|for sure|no problem|you're welcome|thank(?:s| you)(?: so much)?|absolutely|definitely|sounds good|got it|i see|indeed|right|uh huh|mm hmm|that's (?:great|good|right|fine|what i like to hear)|i agree)(?:[, !.]+(?:yes|yeah|sure|thanks|okay|ok))*$/iu;
const MODAL = /\b(?:will|would|might|could|should|if|hypothetically|consider(?:ing|s)?|plan(?:s|ning|ned)?\s+(?:to|on)|going\s+to|intend(?:s|ed|ing)?\s+to|hope(?:s|d)?\s+to|want(?:s|ed)?\s+to|scheduled\s+to|tomorrow|next\s+(?:week(?:end)?|month|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b|['’]ll\b/iu;
const NEGATION = /\b(?:not|never|no|without)\b|n['’]t\b/iu;
const SHARED_PREDICATE_SCOPE = /\b(?:would|could|might|should|will|never|if|hypothetically|(?:do|does|did|has|have|had|is|are|was|were)\s+not)\b|n['’]t\b/iu;
const MISS_HONORIFIC = /\bMiss(?=\s+\p{Lu}[\p{L}'’-])/gu;
const NON_OCCURRENCE = /\b(?:(?:decid(?:e|es|ed|ing)\s+against|opt(?:s|ed|ing)?\s+out\s+of)|skip(?:s|ped|ping)?|miss(?:es|ed|ing)?|cancel(?:s|l?ed|l?ing)?|(?:supposed|meant|wanted|hoped|tried|failed|forgot)\s+to|almost)\b/iu;
const ROLES = new Set(["user", "assistant", "system", "developer", "human", "speaker", "bot"]);
const DESSERT_HEAD = /^(?:pudding|cake|cookie|brownie|sorbet|parfait|macaron|meringue|cheesecake|cupcake)s?$/u;
const SWEET_PASTRY = /\b(?:apple|plum|pear|peach|cherry|lemon|lime|berry|blueberry|raspberry|strawberry|chocolate|custard|caramel|pecan)\s+(?:pie|tart)s?\b/u;
const IRREGULAR = new Map(Object.entries({ got: "get", gotten: "get", took: "take", taken: "take", went: "go",
  gone: "go", bought: "buy", brought: "bring", made: "make", saw: "see", seen: "see", gave: "give", given: "give",
  written: "write", wrote: "write", ran: "run", has: "have", had: "have", did: "do", done: "do",
  is: "be", am: "be", are: "be", was: "be", were: "be", been: "be" }));

function lexemes(text: string): string[] {
  return text.normalize("NFKC").toLowerCase().replace(/[’']/gu, "'").replace(/'s\b/gu, "").match(/[\p{L}\p{N}]+/gu) ?? [];
}

function nounPhrase(text: string): readonly string[] {
  let phrase = text.trim().split(CONTEXT_SUFFIX, 1)[0] ?? "";
  while (DETERMINER.test(phrase)) phrase = phrase.replace(DETERMINER, "");
  return lexemes(phrase).slice(0, 16);
}

function verbPhrase(text: string, subject: string | undefined): string {
  const words = text.trim().split(/\s+/u);
  const target = lexemes(subject ?? "");
  const initial = lexemes(words.slice(0, target.length).join(" "));
  const skip = target.length > 0 && target.join(" ") === initial.join(" ") ? target.length : 1;
  return words.slice(skip).join(" ").replace(/^(?:(?:ever|already|currently|actually|also|just)\s+)+/iu, "");
}

function compileQuestion(question: string, goal: FrozenGoal): Predicate | undefined {
  const text = question.normalize("NFKC").trim().replace(/^(?:on|in|at)\s+(?=(?:what\s+(?:date|day|month|year|time)|how\s+(?:many|much))\b)/iu, "");
  const auxiliary = AUXILIARY.exec(text);
  const head = (auxiliary === null ? text : text.slice(0, auxiliary.index)).trim();
  const count = /^how\s+(?:many|much)\s+(.+)/iu.exec(head);
  const items = /^(?:which|what)\s+(.+)/iu.exec(head);
  const eventQuestion = /^(?:when\b|what\s+(?:date|year|month|day|time)\b)/iu.test(head);
  const polar = auxiliary?.index === 0;
  if (/^what$/iu.test(head) && /^(?:is|are|was|were)$/iu.test(auxiliary?.[0] ?? "")) {
    const object = nounPhrase(text.slice(auxiliary!.index + auxiliary![0].length).replace(STATE_SLOT, ""));
    return object.length === 0 ? undefined : { relation: [], object, itemSlot: false };
  }
  if (count === null && items === null && !eventQuestion && !polar) return undefined;
  const tail = auxiliary === null ? "" : verbPhrase(text.slice(auxiliary.index + auxiliary[0].length), goal.target_subject);
  const [verb = "", ...afterVerb] = tail.split(/\s+/u);
  const verbTokens = lexemes(verb);
  const relation = CITATION_VERB.test(verbTokens.join(" ")) ? [] : verbTokens;
  const counted = count === null ? [] : nounPhrase(count[1]!);
  const relationObject = goal.identity_sort?.kind === "recurrence_slot" ||
    counted.length > 0 && counted.every((word) => /^(?:times?|occasions?|days?|weekdays?)$/u.test(word));
  const tailObject = afterVerb.join(" ").replace(COUNT_QUANTIFIER, "");
  const [objectText = "", modifierText] = tailObject.split(/\s+(?=for\s+)/iu, 2);
  const object = count !== null && !relationObject ? counted
    : count !== null || eventQuestion || polar ? nounPhrase(objectText)
    : nounPhrase((items?.[1] ?? "").split(/\s+and\s+(?=(?:page count|quantity|amount|value|name|status)\b)/iu, 1)[0]!);
  // Interrogatives with an open item slot can be answered by a standalone nominal.
  const itemSlot = count === null && items !== null && !eventQuestion && !polar && object.length === 1;
  if (object.length === 0 && relation.length === 0) return undefined;
  return { relation, object, modifier: modifierText === undefined ? undefined : nounPhrase(modifierText), itemSlot };
}

/** Compiles host question text and the frozen contract before inspecting any proposed witness. */
export function compilePositiveRequirement(question: string | undefined, goal: FrozenGoal): Requirement {
  const predicate = question === undefined ? undefined : compileQuestion(question.slice(0, 2048), goal);
  const requiresPredicate = question !== undefined && (QUESTION_START.test(question.trim()) || /[?？]\s*$/u.test(question));
  return { predicate, requiresPredicate, subject: goal.target_subject, goals: goal.premise_goals, realization: goal.allowed_realization_states };
}

function variants(word: string): readonly string[] {
  return [word, ...(/[^aeiou]y$/u.test(word) ? [word.slice(0, -1) + "ies"] : []),
    word + "s", word + "es", word + "ed", word + "ing",
    ...(word.endsWith("e") ? [word + "d", word.slice(0, -1) + "ing"] : [])];
}

function matchesWord(left: string, right: string): boolean {
  left = IRREGULAR.get(left) ?? left;
  right = IRREGULAR.get(right) ?? right;
  return variants(left).includes(right) || variants(right).includes(left);
}

function containsPhrase(tokens: readonly string[], phrase: readonly string[]): boolean {
  return phrase.length === 0 || tokens.some((_, start) =>
    phraseAt(tokens, phrase, start));
}

function phraseAt(tokens: readonly string[], phrase: readonly string[], start: number): boolean {
  return phrase.every((word, offset) => matchesWord(word, tokens[start + offset] ?? ""));
}

function witnessesPredicate(tokens: readonly string[], { object, relation, modifier, itemSlot }: Predicate, standalone: boolean): boolean {
  const exclusion = tokens.findIndex((_, index) => EXCLUDED_ALTERNATIVE.test(tokens.slice(index, index + 3).join(" ")));
  if (exclusion >= 0) tokens = tokens.slice(0, exclusion);
  if (modifier !== undefined && !containsPhrase(tokens, modifier)) return false;
  if (itemSlot && standalone) return true;
  if (relation.length === 0 || object.length === 0) return containsPhrase(tokens, object) && containsPhrase(tokens, relation);
  return tokens.some((_, index) => {
    if (!phraseAt(tokens, relation, index)) return false;
    const tail = tokens.slice(index + relation.length);
    const boundary = tail.findIndex((token, offset) => offset > 0 && OBJECT_BOUNDARY.test(token));
    const argument = boundary === -1 ? tail : tail.slice(0, boundary);
    if (containsPhrase(argument, object)) return true;
    // Lexical entailment applies to the object head. A savory pastry does not witness a dessert.
    return object.length === 1 && matchesWord(object[0]!, "dessert") &&
      (DESSERT_HEAD.test(argument.at(-1) ?? "") || SWEET_PASTRY.test(argument.join(" ")));
  });
}

function stripSpeakerPrefix(text: string): string {
  return text.trim().replace(/^(?:user|assistant|system|developer|speaker)(?:\s*\[[^\]\n]+\])?\s*:\s*/iu, "")
    .replace(/^(?:\p{Lu}[\p{L}'’.-]*)(?:\s+\p{Lu}[\p{L}'’.-]*){0,2}:\s*/u, "");
}

function utteranceMode(text: string): "asserted" | "question" | "planned" | "negated" {
  const cleaned = stripSpeakerPrefix(text);
  if (/[?？]\s*$/u.test(cleaned) || QUESTION_START.test(cleaned) && AUXILIARY.test(cleaned)) return "question";
  if (NEGATION.test(cleaned)) return "negated";
  if (NON_OCCURRENCE.test(cleaned.replace(MISS_HONORIFIC, ""))) return "planned";
  return MODAL.test(cleaned) ? "planned" : "asserted";
}

function witnessClauses(
  mention: IssuedSpanEntry, supporting: readonly IssuedSpanEntry[], exposure: SourceExposureDescriptor | undefined, bytes: Buffer | undefined
): Clause[] {
  const direct = citedClauses(mention.text).map(({ text }) => ({ text, spans: [mention] }));
  if (exposure === undefined || bytes === undefined) return direct;
  for (const span of supporting) {
    if (span.abs_start > mention.abs_start || span.abs_end < mention.abs_end || !spanReopenedIn(span, exposure, bytes)) continue;
    const start = mention.abs_start - span.abs_start, end = mention.abs_end - span.abs_start;
    const supportBytes = Buffer.from(span.text);
    const prefix = supportBytes.subarray(0, start).toString("utf8");
    const mentionEnd = prefix.length + mention.text.length;
    const clause = citedClauses(span.text).find((item) => item.start <= prefix.length && item.end >= mentionEnd);
    if (clause !== undefined) direct.push({ text: clause.text, spans: [mention, span] });
  }
  return direct;
}

function isNominalItem(text: string): boolean {
  const words = text.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) ?? [];
  // The uncategorized slot accepts a standalone name/title, with closed-class title connectors.
  return words.length > 0 && words.length <= 8 && !/[!?;\n]/u.test(text) && !AUXILIARY.test(text) &&
    !/^(?:i|you|he|she|we|they|it|there|this|that|my|your|our)\b/iu.test(text) &&
    words.every((word, index) => (/^[\p{Lu}\p{N}]/u.test(word) || /^(?:a|an|the|of|and|in|on|to|for|with)$/u.test(word)) &&
      (index === 0 || !startsWithPastVerb(word)));
}

export function verifyPositiveConstraint(
  input: Pick<GroundedObservation, "mention_span" | "supporting_spans" | "goal_ids">,
  requirement: Requirement | undefined, exposure: SourceExposureDescriptor | undefined, meter?: SourceSemanticResourceLedger
): PositiveConstraintResult {
  const mention = input.mention_span;
  const bytes = exposure === undefined ? undefined : Buffer.from(exposure.text, "utf8");
  meter?.charge(1 + Math.ceil((mention.text.length + input.supporting_spans.reduce((sum, span) => sum + span.text.length, 0) +
    (bytes?.length ?? 0)) / 64), 0, "positive constraint verification");
  const normalized = normalizeBindingValue(mention.text);
  const names = [requirement?.subject, resolveObservationTurnSpeaker(exposure, mention, input.supporting_spans)];
  const roleLabel = /^(?:user|assistant|system|developer|speaker)(?:\s*\[[^\]\n]+\])?\s*:?$/iu.test(mention.text.trim());
  if (roleLabel || ROLES.has(normalized) || names.some((name) => name !== undefined && normalized === normalizeBindingValue(name)) ||
      FILLER.test(stripSpeakerPrefix(mention.text).replace(/[.!?\s]+$/u, "").replace(/’/gu, "'"))) return { status: "unknown" };
  const governing = exposure !== undefined && bytes !== undefined
    ? enclosingCitedClause(mention, exposure, bytes, (preceding) => SHARED_PREDICATE_SCOPE.test(preceding)) : mention.text;
  const mode = utteranceMode(governing);
  if (mode === "negated") return { status: "false" };
  if (mode === "question") return { status: "unknown" };
  const goals = requirement?.goals ?? [];
  const ids = resolveObservationGoalIds(input.goal_ids, goals);
  const relevant = goals.filter(({ goal_id }) => ids?.includes(goal_id) ?? goals.length === 1);
  const predicates: Predicate[] = relevant.flatMap(({ predicate }) =>
    predicate === undefined ? [] : [{ relation: lexemes(predicate), object: [], itemSlot: false }]);
  const question = requirement?.predicate;
  if (question === undefined && requirement?.requiresPredicate) return { status: "unknown" };
  // A join premise can witness one relation. Each operand still needs the question's class and modifiers.
  const joinPremise = goals.length > 1 && relevant.some((goal) => goal.predicate !== undefined && (goal.join_vars?.length ?? 0) > 0);
  const category = question !== undefined && joinPremise ? { ...question, relation: [] } : question;
  const standalone = isNominalItem(stripSpeakerPrefix(mention.text)) && isNominalItem(stripSpeakerPrefix(governing));
  for (const { text, spans } of witnessClauses(mention, input.supporting_spans, exposure, bytes)) {
    const tokens = lexemes(text);
    if (utteranceMode(text) === "question" || NEGATION.test(text)) continue;
    if ((category === undefined || witnessesPredicate(tokens, category, standalone)) &&
        (predicates.length === 0 || predicates.some((predicate) => witnessesPredicate(tokens, predicate, false)))) {
      return { status: "true", witnessSpans: spans };
    }
  }
  return { status: "unknown" };
}

/** Realization remains independent of whether a date or category can be witnessed. */
export function groundObservationRealization(
  proposed: Pick<GroundedObservation, "realization_state" | "realization_guard">,
  mention: IssuedSpanEntry, exposure?: SourceExposureDescriptor
): typeof proposed {
  const mode = utteranceMode(exposure === undefined ? mention.text
    : enclosingCitedClause(mention, exposure, Buffer.from(exposure.text), (preceding) => SHARED_PREDICATE_SCOPE.test(preceding)));
  if (mode !== "asserted") return { realization_state: mode === "planned" ? "planned_or_hypothetical" : "unknown" };
  return {
    realization_state: proposed.realization_state,
    ...(proposed.realization_guard === undefined ? {} : { realization_guard: proposed.realization_guard })
  };
}
