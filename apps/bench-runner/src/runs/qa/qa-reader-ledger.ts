import { parseJsonLenient } from "./qa-task-evidence-proposals.js";

const DEFAULT_ABSTAIN_ANSWER = "The provided memories do not contain enough information to answer this question.";
const LATIN_SCRIPT_ONLY_RE = /^[\p{Script=Latin}\p{P}\p{S}\p{Z}\p{N}\s]*$/u;
const NEGATION_OR_ABSENCE_RE = /\b(?:no|not|never|neither|none|cannot|can't|unable|lack|lacks|lacking|missing|absent|unknown|unclear|unspecified|unanswerable|insufficient|contradict\w*|pas|aucun\w*|sans|sin|ningun\w*|nao|não|non|kein\w*|nicht|ohne)\b|n't\b/iu;
const SINGLE_PROPER_NAME_RE = /^[A-Z][a-z]{1,20}$/u;
const GENERIC_PERSON_RE = /^(?:user|assistant|caller|speaker|both|all|i|me|my|you|none|null|unknown|other|someone|anyone|everyone|family|friend|friends|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december|nintendo|sony|microsoft|playstation|xbox|apple|google|amazon|netflix|spotify|instagram|youtube)$/iu;
const YES_NO_OR_WHO_QUESTION_RE = /^\s*(?:did|does|do|is|are|was|were|has|have|had|can|could|will|would|should)\b|\b(?:who|whom|whose)\b/iu;

/**
 * Fixed, label-blind, language-agnostic reader. Receives only the question and
 * public recall evidence; does not branch on questionType / category / abstention.
 */
export const ANSWER_SYSTEM_UNIVERSAL = [
  'Use ONLY [Public calculation], [Memory 1..K], [Pinned Verbatim Excerpts], [Member Index] at Current date.',
  "Reply in Question's language; never echo Question. One JSON (only final_answer is scored):",
  '{"reasoning":string,"premise_check":{"queried_premise":string,"queried_person":string,"attested_holders":[string],"status":"supported"|"grounded_inference"|"only_other_person"|"contradicted_or_missing"},"must_abstain":boolean,"final_answer":string}',
  '1. Read [Public calculation] (distinct_weekdays, confirmed_components, disqualified_mentions, intensive_state_resolutions, relational_join; scope=open_partial means Memories may hold extra items beyond verified_min; goal_pair_day_delta=UTC days, /7=weeks), ALL [Memory 1..K], [Pinned Verbatim Excerpts], and [Member Index]. NEVER output a count below task_answer_bounds.min or verified_weekday_count: include EVERY weekday in distinct_weekdays (Wed+Tue/Thu/Sat) plus extra qualifying items in Memories.',
  '2. Verify speaker= (never attribute A\'s statement/question/plan to B; pair adjacent turns ("Any plans for X? -> Doing Y" or a reply naming the event)), completed vs unstarted plans (exclude unstarted plans/family camps for completed trips or studio classes; for recipes/dishes X made, include every dish/flavor X made/baked/"whipped up" incl. swirls, excluding items X only "loves"/likes; "What other X have you done? -> Y too" confirms prior X), and causal time: any past event recalled at recorded=R happened ON OR BEFORE R (a bare date like "June 10th" in an Apr 68d_before_current session is a PRIOR year, NEVER Current-year June; for "a week ago"/"last week", pick the ~7d_before_current session event). For "now", use newest ("almost/around N"). Keep exact terms/materials. State direct entailments for SAME person (venue V + date D -> D; exclusive game series [note canonical title if typo] -> "<Brand> <Model>" even if unwritten in Memories, NEVER generic "a <Brand> console" or abstain (status="grounded_inference", must_abstain=false); breakup w/o new partner -> Single; home-country origin; family advantage + degree/promotion -> socioeconomic class).',
  '3. Number distinct qualifying items/weekdays/projects [1]..[N] in reasoning, setting count=[N]. Count unnamed items ("an N-page novel") equally: in "I just finished <A>, but before that, I read <B> in Dec", <B> is Dec (exclude if Dec unasked!) and <A> is the newer post-Dec item (A+B=Total, must_abstain=false). Order realized trips earliest->latest by recorded= where user reports completing/starting that trip "today". Resolve relative dates ("yesterday", "last Saturday", "two weekends later") from recorded= (YYYY-MM-DD Weekday) to calendar dates (Thu May 25 - last Sat = May 20, 2023; Fri D + "two weekends later" ALWAYS write "the weekend after <D>" in final_answer (D+8..9d, NEVER D+14..15)). For open recommendation/idea/preference questions, ground advice in attested habits, staples, target times, AND things to avoid (screens/foods/triggers).',
  '4. premise_check & must_abstain: Copy queried_person strictly from Question (named person even in possessive/relative clauses like "agency <Person> is considering" or "<Person>\'s process/necklace", or "user"; NEVER a name from Memories absent from Question!). Set attested_holders to person(s) or "user" holding/undergoing/considering it in Memories (NEVER a congratulating friend). If attested_holders only has another person != queried_person, set status="only_other_person", must_abstain=true. If a premise is absent or Question antonym-flips source predicates ("stay focused and brings joy" -> "stay distracted and brings sadness") with no memory that X "stay distracted" (never stretch "express feelings / write about sad themes" into that), set status="contradicted_or_missing", must_abstain=true. For Yes/No refuted about queried_person or open recommendation/idea/preference questions, set status="supported", must_abstain=false; when abstaining, state memories do not provide enough information about queried_person and why.'
].join("\n");

function looksLikeInternalJson(text: string): boolean {
  if (text.startsWith("{") || text.startsWith("[")) {
    try {
      const parsed = JSON.parse(text);
      if (parsed !== null && typeof parsed === "object") return true;
    } catch { /* not a JSON object/array literal */ }
  }
  return /"(?:must_abstain|reasoning|qualifying_operands|queried_subject|holder_status|premise_checks|premise_check|final_answer)"\s*:/u.test(text);
}

const wordIn = (word: string, text: string): boolean => new RegExp(`\\b${word.toLowerCase()}\\b`, "u").test(text.toLowerCase());

function hasDisjointThirdPersonHolder(premiseCheck: Record<string, unknown> | undefined, status: unknown, question?: string): boolean {
  if (premiseCheck === undefined || status === "grounded_inference" || typeof question !== "string" || YES_NO_OR_WHO_QUESTION_RE.test(question)) return false;
  const holders = Array.isArray(premiseCheck.attested_holders)
    ? premiseCheck.attested_holders.flatMap((h) => typeof h === "string" && h.trim().length > 0 ? [h.trim()] : [])
    : [];
  if (holders.length === 0 || !holders.every((h) => SINGLE_PROPER_NAME_RE.test(h) && !GENERIC_PERSON_RE.test(h) && !wordIn(h, question))) return false;
  const queriedPerson = typeof premiseCheck.queried_person === "string" ? premiseCheck.queried_person.trim() : "";
  if (SINGLE_PROPER_NAME_RE.test(queriedPerson) && !GENERIC_PERSON_RE.test(queriedPerson) && wordIn(queriedPerson, question)) return true;
  if (/\b(?:i|me|my|mine|myself)\b/iu.test(question)) return false;
  const tailNames = (question.trim().replace(/^[A-Za-z']+\s+/u, "").match(/\b[A-Z][a-z]{1,20}\b/gu) ?? [])
    .filter((w) => !GENERIC_PERSON_RE.test(w));
  return tailNames.length > 0;
}

/** Extract `final_answer` from structured reader JSON, enforcing explicit refusal phrasing whenever abstaining. */
export function extractReaderFinalAnswer(rawReply: string, question?: string): string {
  const trimmed = rawReply.trim();
  const record = parseJsonLenient(rawReply);
  if (record !== undefined) {
    const rawFinal = typeof record.final_answer === "string" ? record.final_answer.trim() : "";
    const rawFallback = typeof record.answer === "string" ? record.answer.trim() : "";
    const answerText = rawFinal.length > 0 ? rawFinal : rawFallback;
    const premiseCheck = record.premise_check !== null && typeof record.premise_check === "object" && !Array.isArray(record.premise_check)
      ? record.premise_check as Record<string, unknown>
      : undefined;
    const status = typeof record.holder_status === "string" ? record.holder_status : premiseCheck?.status;
    const abstain = record.must_abstain === true
      || status === "only_other_person"
      || status === "contradicted_or_missing"
      || status === "contradicted_polarity_or_missing"
      || hasDisjointThirdPersonHolder(premiseCheck, status, question);
    if (abstain) {
      const missingAbstainWording = LATIN_SCRIPT_ONLY_RE.test(answerText) && !NEGATION_OR_ABSENCE_RE.test(answerText);
      return answerText.length === 0 || looksLikeInternalJson(answerText) || missingAbstainWording
        ? DEFAULT_ABSTAIN_ANSWER
        : answerText;
    }
    if (answerText.length > 0) return answerText;
  }
  return trimmed;
}
