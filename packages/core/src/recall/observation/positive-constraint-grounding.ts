import type {
  GroundedObservation, IssuedSpanEntry, SourceExposureDescriptor, SourceSemanticResourceLedger, TaskContract
} from "@do-soul/alaya-protocol";
import { citedClauses, enclosingCitedClause, overlappingCitedClauses, spanReopenedIn, startsWithPastVerb } from "./cited-observation-clause.js";
import { normalizeBindingValue, resolveObservationGoalIds } from "./premise-bindings.js";
import { resolveObservationTurnSpeaker } from "./subject-attribution.js";

type FrozenGoal = Pick<TaskContract, "target_subject" | "premise_goals" | "identity_sort">;
type Predicate = Readonly<{ relation: readonly string[]; object: readonly string[]; modifier?: readonly string[]; itemSlot: boolean;
  event?: boolean; companion?: readonly string[]; stateSlot?: boolean; currency?: boolean }>;
type Requirement = Readonly<{ predicate?: Predicate; requiresPredicate: boolean; subject?: string; goals?: TaskContract["premise_goals"] }>;
export type EventActorWitness = Readonly<{ actor: string; startByte: number; endByte: number }>;
type PositiveConstraintResult = Readonly<{ status: "true" | "false" | "unknown"; witnessSpans?: readonly IssuedSpanEntry[];
  assertedEvent?: true; eventActor?: EventActorWitness; state?: { holder: string; state_key: string; realization: "realized_current" | "realized_historical" } }>;
export type CurrencyWitness = Readonly<{ relation: string; tail: string; clauseStart: number; clauseEnd: number; additive: boolean }>;
const AUXILIARY = /\b(?:do|does|did|has|have|had|is|are|was|were|will|would|can|could)\b/iu;
const QUESTION_START = /^(?:who|what|when|where|why|how|which|did|do|does|is|are|was|were|have|has|can|could|will|would)\b/iu;
const CONTEXT_SUFFIX = /\s+(?:in|during|since|on|at|before|after|between|from|last|this|next|per)\b/iu;
const DETERMINER = /^(?:an?|the|my|your|his|her|their|our|some|any|currently|ever|already|actually|distinct|different|latest|current)\s+/iu;
const POSSESSOR = /^(?:my|your|his|her|their|our|its)$/u;
const LOCATION_RELATION = /^(?:move|relocate|live|reside)$/u;
const NONFACTUAL_STATE_FRAME = /\b(?:whether|if|imagin\w*|fictional|make[- ]believe|(?:story|novel) about|character named|pretend(?:s|ed|ing)?|dream(?:s|ing|ed|t)?|hypothetical(?:ly)?|wonder(?:s|ed|ing)?)\b/iu;
const OBJECT_BOUNDARY = /^(?:and|or|but|about|during|with|from|for|on|at|before|after|while|since|because|when|that|which)$/u;
const EXCLUDED_ALTERNATIVE = /^(?:not|without|except|instead of|rather than|other than|as opposed to)\b/u;
const COUNT_QUANTIFIER = /^(?:(?:at (?:least|most)|more than|fewer than|exactly)\s+)?(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+/iu;
const STATE_SLOT = /\s+(?:state|status|value|amount|level|name|handle|speed)(?:\s+and\s+(?:state|status|value|amount|level|name|handle|speed))*[?.!\s]*$/iu;
const CITATION_VERB = /^(?:mention|say|state|report|write)$/iu;
const FILLER = /^(?:yes|no|yeah|yep|yup|sure|okay|ok|fine|of course|for sure|no problem|you're welcome|thank(?:s| you)(?: so much)?|absolutely|definitely|sounds good|got it|i see|indeed|right|uh huh|mm hmm|that's (?:great|good|right|fine|what i like to hear)|i agree)(?:[, !.]+(?:yes|yeah|sure|thanks|okay|ok))*$/iu;
const MODAL = /\b(?:will|would|might|could|should|if|hypothetically|think(?:s|ing)?\s+about|consider(?:ing|s)?|plan(?:s|ning|ned)?\s+(?:to|on)|going\s+to|intend(?:s|ed|ing)?\s+to|hope(?:s|d)?\s+to|want(?:s|ed)?\s+to|scheduled\s+to|tomorrow|next\s+(?:week(?:end)?|month|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b|['’]ll\b/iu;
const NEGATION = /\b(?:not|never|no|without)\b|n['’]t\b/iu;
const SHARED_PREDICATE_SCOPE = /\b(?:would|could|might|should|will|never|if|hypothetically|(?:do|does|did|has|have|had|is|are|was|were)\s+not)\b|n['’]t\b/iu;
const MISS_HONORIFIC = /\bMiss(?=\s+\p{Lu}[\p{L}'’-])/gu;
const NON_OCCURRENCE = /\b(?:(?:decid(?:e|es|ed|ing)\s+against|opt(?:s|ed|ing)?\s+out\s+of)|skip(?:s|ped|ping)?|miss(?:es|ed|ing)?|cancel(?:s|l?ed|l?ing)?|(?:supposed|meant|wanted|hoped|tried|failed|forgot)\s+to|almost)\b/iu;
const ROLES = new Set(["user", "assistant", "system", "developer", "human", "speaker", "bot"]);
const DESSERT_HEAD = /^(?:pudding|cake|cookie|brownie|sorbet|parfait|macaron|meringue|cheesecake|cupcake)s?$/u;
const SWEET_PASTRY = /\b(?:apple|plum|pear|peach|cherry|lemon|lime|berry|blueberry|raspberry|strawberry|chocolate|custard|caramel|pecan)\s+(?:pie|tart)s?\b/u;
const IRREGULAR = new Map(Object.entries({ got: "get", gotten: "get", took: "take", taken: "take", went: "go",
  gone: "go", bought: "buy", brought: "bring", made: "make", saw: "see", seen: "see", gave: "give", given: "give",
  written: "write", wrote: "write", ran: "run", spent: "spend", paid: "pay", has: "have", had: "have", did: "do", done: "do",
  is: "be", am: "be", are: "be", was: "be", were: "be", been: "be" }));
function lexemes(text: string): string[] {
  return text.normalize("NFKC").toLowerCase().replace(/[’']/gu, "'").replace(/'s\b/gu, "").match(/[\p{L}\p{N}]+/gu) ?? [];
}
function nounPhrase(text: string, keepPossessor = false): readonly string[] {
  let phrase = text.trim().split(CONTEXT_SUFFIX, 1)[0] ?? "";
  while (DETERMINER.test(phrase) && !(keepPossessor && POSSESSOR.test(phrase.toLowerCase().split(/\s/u, 1)[0]!))) {
    phrase = phrase.replace(DETERMINER, "");
  }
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
  const locationQuestion = /^where$/iu.test(head);
  const polar = auxiliary?.index === 0;
  if (/^what$/iu.test(head) && /^(?:is|are|was|were)$/iu.test(auxiliary?.[0] ?? "")) {
    const object = nounPhrase(text.slice(auxiliary!.index + auxiliary![0].length).replace(STATE_SLOT, ""));
    return object.length === 0 ? undefined : { relation: [], object, itemSlot: false };
  }
  if (count === null && items === null && !eventQuestion && !locationQuestion && !polar) return undefined;
  const argumentsText = auxiliary === null ? "" : text.slice(auxiliary.index + auxiliary[0].length);
  const named = lexemes(goal.target_subject ?? "").join(" ");
  if ((locationQuestion || eventQuestion) && named && !lexemes(argumentsText).join(" ").startsWith(named + " ")) return undefined;
  const tail = verbPhrase(argumentsText, goal.target_subject);
  const [verb = "", ...afterVerb] = tail.split(/\s+/u);
  const verbTokens = lexemes(verb);
  if (locationQuestion) return goal.target_subject !== undefined && LOCATION_RELATION.test(verbTokens.join(" ")) &&
    /^(?:to|in|at)?$/iu.test(lexemes(afterVerb.join(" ")).join(" "))
    ? locationPredicate(verbTokens[0]!) : undefined;
  const particle = eventQuestion && /^(?:up|out|off|back|down)$/iu.test(afterVerb[0] ?? "") ? afterVerb.shift() : undefined;
  const relation = CITATION_VERB.test(verbTokens.join(" ")) ? [] : [...verbTokens, ...lexemes(particle ?? "")];
  const counted = count === null ? [] : nounPhrase(count[1]!);
  const relationObject = goal.identity_sort?.kind === "recurrence_slot" ||
    counted.length > 0 && counted.every((word) => /^(?:times?|occasions?|days?|weekdays?)$/u.test(word));
  const tailArguments = afterVerb.join(" ").replace(COUNT_QUANTIFIER, "");
  const [tailObject = "", companionText] = eventQuestion ? tailArguments.split(/\s+with\s+/iu, 2) : [tailArguments];
  const [objectText = "", modifierText] = /^for\s+/iu.test(tailObject) ? ["", tailObject] : tailObject.split(/\s+(?=for\s+)/iu, 2);
  const object = count !== null && !relationObject ? counted
    : count !== null || eventQuestion || polar ? nounPhrase(objectText)
    : nounPhrase((items?.[1] ?? "").split(/\s+and\s+(?=(?:page count|quantity|amount|value|name|status)\b)/iu, 1)[0]!);
  // Interrogatives with an open item slot can be answered by a standalone nominal.
  const itemSlot = count === null && items !== null && !eventQuestion && !polar && object.length === 1;
  if (object.length === 0 && relation.length === 0) return undefined;
  return { relation, object, modifier: modifierText === undefined ? undefined : nounPhrase(modifierText), itemSlot,
    event: eventQuestion, companion: companionText === undefined ? undefined : nounPhrase(companionText, true),
    currency: relation.length > 0 && /^(?:money|(?:us )?dollars?)$/u.test(counted.join(" ")) };
}

/** Compiles host question text and the frozen contract before inspecting any proposed witness. */
export function compilePositiveRequirement(question: string | undefined, goal: FrozenGoal): Requirement {
  const predicate = question === undefined ? undefined : compileQuestion(question.slice(0, 2048), goal);
  const requiresPredicate = question !== undefined && (QUESTION_START.test(question.trim()) || /[?？]\s*$/u.test(question));
  return { predicate, requiresPredicate, subject: goal.target_subject, goals: goal.premise_goals };
}

function locationPredicate(relation: string): Predicate {
  return { relation: [relation], object: [], itemSlot: false, stateSlot: true };
}

function nonfactualStateClause(predicate: Predicate | undefined, text: string): boolean {
  return (predicate?.stateSlot === true || predicate?.event === true && LOCATION_RELATION.test(predicate.relation[0] ?? "")) &&
    NONFACTUAL_STATE_FRAME.test(text);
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

function affirmativeTokens(tokens: readonly string[]): readonly string[] {
  const exclusion = tokens.findIndex((_, index) => EXCLUDED_ALTERNATIVE.test(tokens.slice(index, index + 3).join(" ")));
  return exclusion < 0 ? tokens : tokens.slice(0, exclusion);
}
function hasCompanion(tokens: readonly string[], companion: readonly string[]): boolean {
  return tokens.some((word, index) => word === "with" &&
    phraseAt(tokens, companion, index + (!POSSESSOR.test(companion[0] ?? "") && DETERMINER.test(`${tokens[index + 1]} `) ? 2 : 1)));
}
function amountModifierMatches(tail: string, modifier: readonly string[] | undefined): boolean {
  if (modifier === undefined) return true;
  const articles = /^(?:a|an|the)$/u;
  const expected = modifier.filter((word) => !articles.test(word));
  const phrase = tail.trim().split(/[.!?,;]|\s+(?:(?:in|on|at|during|since|before|after|last|this|next|today|yesterday)\b|and\s+\p{Sc})/iu, 1)[0]!;
  const witnessed = lexemes(phrase).filter((word) => !articles.test(word)).join(" ");
  return !/['’]s\s*$/iu.test(phrase) && (witnessed === expected.join(" ") ||
    (expected.join(" ") === "for charity" && /^(?:at|for) charity (?:fundraiser|fundraising event)$/u.test(witnessed)));
}
function witnessesPredicate(tokens: readonly string[], { object, relation, modifier, itemSlot, companion }: Predicate, standalone: boolean): boolean {
  tokens = affirmativeTokens(tokens);
  if (modifier !== undefined && !containsPhrase(tokens, modifier)) return false;
  if (companion !== undefined && !hasCompanion(tokens, companion)) return false;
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
const QUOTED = /["“”‘»«]|(?:^|\s)'(?=\p{L})/u;

function startsInDoubleQuotation(source: string, start: number): boolean {
  let straight = false, curlyDepth = 0;
  for (const [mark] of source.slice(0, start).matchAll(/["“”]/gu)) {
    if (mark === '"') straight = !straight;
    else curlyDepth = Math.max(0, curlyDepth + (mark === "“" ? 1 : -1));
  }
  return straight || curlyDepth > 0;
}

const PREDICATE_ADVERBS = /\b(?:actually|already|also|both|finally|just|recently|then)\b/gu;
function eventFrame(text: string, predicate: Predicate, subject: string, speaker: string | undefined): boolean {
  const cleaned = stripSpeakerPrefix(text);
  const tokens = affirmativeTokens(lexemes(cleaned.toLowerCase().replace(PREDICATE_ADVERBS, "")));
  const actor = lexemes(subject).join(" ");
  const firstPerson = speaker !== undefined && normalizeBindingValue(speaker) === normalizeBindingValue(subject);
  return tokens.some((_, index) => {
    if (!phraseAt(tokens, predicate.relation, index)) return false;
    const parts = tokens.slice(0, index).join(" ").split(" and ");
    const ellipsis = parts.length === 1 && parts[0] === "" && cleaned !== text.trim();
    const ownAction = firstPerson && (parts.includes("i") || ellipsis);
    const actorIndex = ownAction ? parts.findIndex((part) => part === "i" || part === "") : parts.indexOf(actor);
    if (actorIndex < 0 || parts.length > 2) return false;
    const possessives = (words: readonly string[], pattern: RegExp) => ownAction
      ? words.map((word) => pattern.test(word) ? "<speaker>" : word) : words;
    const { companion, modifier, object } = predicate;
    const expected = /^(?:his|her|their)$/u;
    if (companion !== undefined) {
      const coSubject = parts.length === 2 ? nounPhrase(parts[1 - actorIndex]!, POSSESSOR.test(companion[0] ?? "")) : [];
      const alternatives = ownAction && expected.test(companion[0] ?? "")
        ? [companion, ["my", ...companion.slice(1)], ["our", ...companion.slice(1)]] : [companion];
      if (!alternatives.some((option) => coSubject.join(" ") === option.join(" ") || hasCompanion(tokens.slice(index), option))) return false;
    }
    return witnessesPredicate(possessives(tokens.slice(index), /^(?:my|our)$/u), { ...predicate, companion: undefined, object: possessives(object, expected),
      modifier: modifier === undefined ? undefined : possessives(modifier, expected) }, false);
  });
}

function stateFrame(text: string, value: string, subject: string, relation: string, speaker: string | undefined, embedded: boolean) {
  const cleaned = stripSpeakerPrefix(text);
  const at = cleaned.indexOf(value);
  if (at < 0 || !/^(?:[.,!;\s]*$|\s+(?:last|yesterday|today|in \d{4})\b)/iu.test(cleaned.slice(at + value.length))) return;
  const prefix = lexemes(cleaned.slice(0, at).toLowerCase().replace(PREDICATE_ADVERBS, ""));
  const past = relation + "d";
  const verb = /^(?:move|relocate)$/u.test(relation) ? new RegExp(`^(${past})(?: back)? to$`, "u")
    : new RegExp(`^(${past}|${relation}s?) (?:in|at)$`, "u");
  const actor = lexemes(subject);
  const speakerOwns = speaker !== undefined && normalizeBindingValue(speaker) === normalizeBindingValue(subject);
  const relative = prefix.lastIndexOf("who");
  const isActor = (at: number) => actor.every((word, offset) => prefix[at + offset] === word);
  const relativeStart = relative >= actor.length && isActor(relative - actor.length) ? relative + 1 : undefined;
  const start = embedded ? relativeStart : isActor(0) ? actor.length : speakerOwns && prefix[0] === "i" ? 1 : relativeStart;
  const matched = start === undefined ? undefined : verb.exec(prefix.slice(start).join(" "))?.[1];
  return matched === undefined ? undefined : matched === past ? "realized_historical" : "realized_current";
}
function utteranceMode(text: string): "asserted" | "question" | "planned" | "negated" {
  const cleaned = stripSpeakerPrefix(text);
  if (/[?？]\s*$/u.test(cleaned) || QUESTION_START.test(cleaned) && AUXILIARY.test(cleaned)) return "question";
  if (NEGATION.test(cleaned)) return "negated";
  if (NON_OCCURRENCE.test(cleaned.replace(MISS_HONORIFIC, ""))) return "planned";
  return MODAL.test(cleaned) ? "planned" : "asserted";
}
export function isAssertedClause(text: string): boolean {
  return !QUOTED.test(text) && utteranceMode(text) === "asserted";
}
function witnessClauses(
  mention: IssuedSpanEntry, supporting: readonly IssuedSpanEntry[], exposure: SourceExposureDescriptor | undefined, bytes: Buffer | undefined
) {
  const direct = citedClauses(mention.text).map(({ text }) => ({ text, spans: [mention] }));
  if (exposure === undefined || bytes === undefined) return direct;
  for (const span of supporting) {
    if (span.abs_start > mention.abs_start || span.abs_end < mention.abs_end || !spanReopenedIn(span, exposure, bytes)) continue;
    const start = mention.abs_start - span.abs_start;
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
  input: Pick<GroundedObservation, "mention_span" | "supporting_spans" | "goal_ids" | "state_value"> & { currencyWitness?: CurrencyWitness },
  requirement: Requirement | undefined, exposure: SourceExposureDescriptor | undefined, meter?: SourceSemanticResourceLedger
): PositiveConstraintResult {
  const mention = input.mention_span;
  const bytes = exposure === undefined ? undefined : Buffer.from(exposure.text, "utf8");
  meter?.charge(1 + Math.ceil((mention.text.length + input.supporting_spans.reduce((sum, span) => sum + span.text.length, 0) +
    (bytes?.length ?? 0)) / 64), 0, "positive constraint verification");
  const normalized = normalizeBindingValue(mention.text);
  const speaker = resolveObservationTurnSpeaker(exposure, mention, input.supporting_spans);
  const names = [requirement?.subject, speaker];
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
  const subject = requirement?.subject;
  if (category?.stateSlot || (category?.event && subject !== undefined && goals.length === 0)) {
    if (subject === undefined || exposure === undefined || bytes === undefined || !spanReopenedIn(mention, exposure, bytes)) return { status: "unknown" };
    const clauses = overlappingCitedClauses(mention, exposure, bytes, (preceding) => SHARED_PREDICATE_SCOPE.test(preceding));
    if (category.stateSlot) {
      const first = clauses[0];
      if (first === undefined || input.state_value === undefined || startsInDoubleQuotation(exposure.text, first.start) ||
          nonfactualStateClause(category, governing) || QUOTED.test(governing) ||
          (exposure.start_byte > 0 && exposure.text.startsWith(governing)) ||
          (mode !== "asserted" && !/\bthink(?:s|ing)? about visiting\b/iu.test(governing))) return { status: "unknown" };
      const relation = category.relation[0]!;
      const realization = stateFrame(governing, input.state_value, subject, relation, speaker, mode !== "asserted");
      return realization === undefined ? { status: "unknown" }
        : { status: "true", witnessSpans: [mention], state: { holder: subject, state_key: relation, realization } };
    }
    const clause = category.relation.length === 0 ? undefined : clauses.find(({ start, text }) =>
          (start > 0 || exposure.start_byte === 0) && isAssertedClause(text) &&
          !nonfactualStateClause(category, text) && eventFrame(text, category, subject, speaker) &&
          !startsInDoubleQuotation(exposure.text, start));
    if (clause === undefined) return { status: "unknown" };
    const startByte = exposure.start_byte + Buffer.byteLength(exposure.text.slice(0, clause.start));
    const eventActor = speaker !== undefined && normalizeBindingValue(speaker) === normalizeBindingValue(subject) ? undefined
      : { actor: subject, startByte, endByte: startByte + Buffer.byteLength(clause.text) };
    return { status: "true", witnessSpans: [mention], assertedEvent: true, eventActor };
  }
  const amount = input.currencyWitness;
  if (category?.currency && amount !== undefined && goals.length === 0) {
    return mode === "asserted" && amount.clauseStart <= mention.abs_start && mention.abs_end <= amount.clauseEnd &&
        matchesWord(category.relation[0]!, amount.relation.toLowerCase()) && amountModifierMatches(amount.tail, category.modifier)
      ? { status: "true", witnessSpans: [mention] } : { status: "unknown" };
  }
  for (const { text, spans } of witnessClauses(mention, input.supporting_spans, exposure, bytes)) {
    if (utteranceMode(text) === "question" || NEGATION.test(text)) continue;
    const tokens = lexemes(text);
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
  mention: IssuedSpanEntry, exposure?: SourceExposureDescriptor, requirement?: Requirement
): typeof proposed {
  const governing = exposure === undefined ? mention.text
    : enclosingCitedClause(mention, exposure, Buffer.from(exposure.text), (preceding) => SHARED_PREDICATE_SCOPE.test(preceding));
  const mode = nonfactualStateClause(requirement?.predicate, governing) ? "planned" : utteranceMode(governing);
  if (mode !== "asserted") return { realization_state: mode === "planned" ? "planned_or_hypothetical" : "unknown" };
  return {
    realization_state: proposed.realization_state,
    ...(proposed.realization_guard === undefined ? {} : { realization_guard: proposed.realization_guard })
  };
}
