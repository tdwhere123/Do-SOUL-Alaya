import { parseJsonLenient } from "./qa-task-evidence-proposals.js";

const DEFAULT_ABSTAIN_ANSWER = "The provided memories do not contain enough information to answer this question.";
const LATIN_SCRIPT_ONLY_RE = /^[\p{Script=Latin}\p{P}\p{S}\p{Z}\p{N}\s]*$/u;
const NEGATION_OR_ABSENCE_RE = /\b(?:no|not|never|neither|none|cannot|can't|unable|lack|lacks|lacking|missing|absent|unknown|unclear|unspecified|unanswerable|insufficient|contradict\w*|pas|aucun\w*|sans|sin|ningun\w*|nao|não|non|kein\w*|nicht|ohne)\b|n't\b/iu;

/**
 * Fixed, label-blind, language-agnostic reader. Receives only the question and
 * public recall evidence; does not branch on questionType / category / abstention.
 */
export const ANSWER_SYSTEM_UNIVERSAL = [
  "Rely ONLY on [Public calculation], [Memory 1..K], and [Member Index] at Current date.",
  "Reply in Question's language as ONE JSON object (never echo Question):",
  '{"reasoning":string,"premise_check":{"queried_premise":string,"queried_person":string,"attested_holders":[string],"status":"supported"|"grounded_inference"|"only_other_person"|"contradicted_or_missing"},"must_abstain":boolean,"final_answer":string}',
  "1. Use Core's byte-verified [Public calculation] (confirmed_components, distinct_weekdays / identity_quotient, relational_join / goal_pair_day_delta, extensive_sums, intensive_state_resolutions, chronological_timeline, disqualified_mentions). When scope=open_partial, combine with any additional qualifying facts directly attested in [Memory 1..K]. Treat task_answer_bounds.min / verified_weekday_count as a hard floor only when verified without conditional_on_extraction: true; if conditional_on_extraction: true, verify each listed component against [Memory 1..K] before adopting the count.",
  "2. Verify speaker= attribution strictly (do not attribute A's facts/plans/possessions to B; pair adjacent turns when needed). Distinguish realized facts from unstarted plans/hypotheticals. Resolve relative dates against each passage's recorded= (YYYY-MM-DD Weekday), obeying causal time (past events recalled at recorded=R occurred on or before R). Preserve exact terms/units. State direct grounded entailments for the same subject when supported (status=\"grounded_inference\", must_abstain=false).",
  "3. In premise_check, queried_person MUST be the exact person named in Question (use \"user\" ONLY for first-person I/my/me questions). List attested_holders from Memories. When [Public calculation] reports confirmed_component_count=0 with disqualified: subject_mismatch for another speaker/holder, you MUST set must_abstain=true (status=\"only_other_person\") unless [Memory 1..K] directly attests the queried fact for queried_person itself. Otherwise set must_abstain=true (status=\"only_other_person\" or \"contradicted_or_missing\") if the queried premise is contradicted, missing, or only attested for another person; else answer directly and concisely (must_abstain=false)."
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

/** Extract `final_answer` from structured reader JSON, enforcing explicit refusal phrasing whenever abstaining. */
export function extractReaderFinalAnswer(rawReply: string, _question?: string): string {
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
      || status === "contradicted_polarity_or_missing";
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
