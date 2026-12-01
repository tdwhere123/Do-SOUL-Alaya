import { parseJsonLenient } from "./qa-task-evidence-proposals.js";

const DEFAULT_ABSTAIN_ANSWER = "The provided memories do not contain enough information to answer this question.";

/**
 * Fixed, label-blind, language-agnostic reader. Receives only the question and
 * public recall evidence; does not branch on questionType / category / abstention.
 */
export const ANSWER_SYSTEM_UNIVERSAL = [
  "Use ONLY [Public calculation], [Memory 1..K], [Pinned Verbatim Excerpts], [Member Index] at Current date.",
  "Reply in Question's language; never echo Question. One JSON:",
  '{"reasoning":string,"must_abstain":boolean,"final_answer":string}',
  "1. Read ALL memories alongside [Public calculation] (confirmed_components, disqualified_mentions, identity_quotient, extensive_sums, relational_join, consecutive_date_deltas, intensive_state_resolutions; scope_status=open=lower bound, goal_pair_day_delta=UTC days).",
  "2. Check speaker=, completed vs planned status, and latest updates superseding prior values; connect facts attested for the SAME queried person across sessions (e.g., home country, platform/game, or venue schedule), never transferring another speaker's facts.",
  '3. List qualifying items before totaling; anchor relative dates ("yesterday", "last Saturday", "two weekends from now") to recorded= and delta_days=.',
  "4. Set must_abstain=true ONLY when a required factual premise is absent from Memories or belongs solely to another speaker/person (or distinct referents with joined_bindings=[]); when abstaining, state specifically WHICH person, topic, or detail is missing in Question's language.",
  "5. For Yes/No refuted by evidence about the queried person/entity, set must_abstain=false and answer No (if only another person is mentioned, follow rule 4); for open recommendation/idea/preference questions, set must_abstain=false and answer using the user's preferences/ingredients attested in Memories."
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
