import { parseJsonLenient } from "./qa-task-evidence-proposals.js";

const DEFAULT_ABSTAIN_ANSWER = "The provided memories do not contain enough information to answer this question.";
const LATIN_SCRIPT_ONLY_RE = /^[\p{Script=Latin}\p{P}\p{S}\p{Z}\p{N}\s]*$/u;
const NEGATION_OR_ABSENCE_RE = /\b(?:no|not|never|neither|none|cannot|can't|unable|lack|lacks|lacking|missing|absent|unknown|unclear|unspecified|unanswerable|insufficient|contradict\w*|pas|aucun\w*|sans|sin|ningun\w*|nao|não|non|kein\w*|nicht|ohne)\b|n't\b/iu;
const SINGLE_PROPER_NAME_RE = /^[A-Z][a-z]{1,20}$/u;
const GENERIC_PERSON_RE = /^(?:user|assistant|caller|speaker|both|all|i|me|my|you|none|null|unknown|other|someone|anyone|everyone|family|friend|friends|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december)$/iu;
const YES_NO_OR_WHO_QUESTION_RE = /^\s*(?:did|does|do|is|are|was|were|has|have|had|can|could|will|would|should)\b|\b(?:who|whom|whose)\b/iu;

/**
 * Fixed, label-blind, language-agnostic reader. Receives only the question and
 * public recall evidence; does not branch on questionType / category / abstention.
 */
export const ANSWER_SYSTEM_UNIVERSAL = [
  "Rely ONLY on [Public calculation], [Memory 1..K], and [Member Index] at Current date.",
  "Reply in Question's language as ONE JSON object (never echo Question):",
  '{"reasoning":string,"premise_check":{"queried_premise":string,"queried_person":string,"attested_holders":[string],"status":"supported"|"grounded_inference"|"only_other_person"|"contradicted_or_missing"},"must_abstain":boolean,"final_answer":string}',
  "1. Use Core's byte-verified [Public calculation] (confirmed_components, distinct_weekdays / identity_quotient, relational_join / goal_pair_day_delta, extensive_sums, intensive_state_resolutions, chronological_timeline, disqualified_mentions). When scope=open_partial, combine with any additional qualifying facts directly attested in [Memory 1..K]. Never output a count below task_answer_bounds.min or verified_weekday_count.",
  "2. Verify speaker= attribution strictly (do not attribute A's facts/plans/possessions to B; pair adjacent turns when needed). Distinguish realized facts from unstarted plans/hypotheticals. Resolve relative dates against each passage's recorded= (YYYY-MM-DD Weekday), obeying causal time (past events recalled at recorded=R occurred on or before R). Preserve exact terms/units. State direct grounded entailments for the same subject when supported (status=\"grounded_inference\", must_abstain=false).",
  "3. In premise_check, take queried_person from Question (or \"user\"). List attested_holders from Memories. Set must_abstain=true (status=\"only_other_person\" or \"contradicted_or_missing\") if the queried premise is contradicted, missing, or only attested for another person; otherwise answer directly and concisely (must_abstain=false)."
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
