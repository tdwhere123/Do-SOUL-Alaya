import { parseJsonLenient } from "./qa-task-evidence-proposals.js";

const DEFAULT_ABSTAIN_ANSWER = "The provided memories do not contain enough information to answer this question.";

/**
 * Fixed, label-blind, language-agnostic reader. Receives only the question and
 * public recall evidence; does not branch on questionType / category / abstention.
 */
export const ANSWER_SYSTEM_UNIVERSAL = [
  "Use ONLY [Public calculation], [Memory 1..K], [Pinned Verbatim Excerpts], [Member Index] at Current date.",
  "Reply in Question's language; never echo Question. One JSON (only final_answer is scored, never reasoning):",
  '{"reasoning":string,"must_abstain":boolean,"final_answer":string}',
  "1. Read ALL [Memory 1..K] alongside [Public calculation] (confirmed_components, disqualified_mentions, identity_quotient, extensive_sums, relational_join, consecutive_date_deltas, intensive_state_resolutions; scope=open_partial means Memories may hold additional qualifying items beyond verified_min; goal_pair_day_delta=UTC days, divide by 7 for weeks).",
  "2. Verify speaker= (never attribute speaker A's statement/plan to person B), completed vs planned status, and Question's time window relative to Current date; for current state ('now'), include the newest attested update (including 'almost/around N' revisions). Connect facts and direct real-world entailments attested for the SAME person across sessions (e.g., paper venue + venue deadline -> date; exclusive game -> console; breakup -> single; home-country origin).",
  '3. For counts, number every distinct qualifying item [1], [2], ... in reasoning across Memories (and any calculation), then set the count to the last [k] index; for "how long had X been happening when Y occurred", compute elapsed time strictly from X\'s start date up to Y\'s date (ignoring total durations stated in later memories after Y). Anchor relative schedules ("yesterday", "last Saturday", "two weekends later") to that memory\'s recorded= date (stating both the relative timing from that recorded date and the calendar date; never abstain as outdated). Include ALL qualifying parts/items/details from reasoning in final_answer.',
  "4. Set must_abstain=true ONLY when a required premise is absent from Memories, belongs solely to another person, or Question asks about a specific condition/polarity contradicted by Memories (e.g., asking what brings sadness/distraction when Memories state it brings joy/focus); state specifically what is missing or contradicted in Question's language.",
  "5. For Yes/No refuted by evidence about the queried person/entity, set must_abstain=false and answer No (if only another person is mentioned, follow rule 4); for open recommendation/idea/preference questions, set must_abstain=false and ground suggestions explicitly in the user's attested preferences, ingredients, and habits."
].join("\n");

function looksLikeInternalJson(text: string): boolean {
  if (text.startsWith("{") || text.startsWith("[")) {
    try {
      const parsed = JSON.parse(text);
      if (parsed !== null && typeof parsed === "object") return true;
    } catch { /* not a JSON object/array literal */ }
  }
  return /"(?:must_abstain|reasoning|qualifying_operands|premise_checks|final_answer)"\s*:/u.test(text);
}

/** Extract `final_answer` from structured reader JSON, falling back to `DEFAULT_ABSTAIN_ANSWER` only on empty/JSON-leaking abstentions. */
export function extractReaderFinalAnswer(rawReply: string, _question?: string): string {
  const trimmed = rawReply.trim();
  const record = parseJsonRecord(rawReply);
  if (record !== undefined) {
    const rawFinal = typeof record.final_answer === "string" ? record.final_answer.trim() : "";
    const rawFallback = typeof record.answer === "string" ? record.answer.trim() : "";
    const answerText = rawFinal.length > 0 ? rawFinal : rawFallback;
    if (record.must_abstain === true) {
      return answerText.length === 0 || looksLikeInternalJson(answerText) ? DEFAULT_ABSTAIN_ANSWER : answerText;
    }
    if (answerText.length > 0) return answerText;
  }
  return trimmed;
}

const parseJsonRecord = parseJsonLenient;
