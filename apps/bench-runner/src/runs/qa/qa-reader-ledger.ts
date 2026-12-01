import { parseJsonLenient } from "./qa-task-evidence-proposals.js";

const DEFAULT_ABSTAIN_ANSWER = "The provided memories do not contain enough information to answer this question.";

/**
 * Fixed, label-blind, language-agnostic reader. Receives only the question and
 * public recall evidence; does not branch on questionType / category / abstention.
 */
export const ANSWER_SYSTEM_UNIVERSAL = [
  "Answer Question using ONLY [Public calculation], [Memory 1..K], [Pinned Verbatim Excerpts], and [Member Index] anchored to Current date.",
  "Reply in Question's language; never echo Question. Return ONE JSON object only:",
  '{"reasoning":string,"must_abstain":boolean,"final_answer":string}',
  "1. Use [Public calculation] (confirmed_components, disqualified_mentions, identity_quotient, extensive_sums, chronological_timeline, consecutive_date_deltas, intensive_state_resolutions) as verified reductions while scanning ALL [Memory 1..K], [Pinned Verbatim Excerpts], and [Member Index] (scope_status=open is a lower bound).",
  "2. Check speaker= attribution, completed vs planned/unexecuted status, and latest updates superseding prior values.",
  '3. List qualifying items/values before totaling; anchor relative dates ("yesterday", "last Saturday", "two weekends from now") to recorded=YYYY-MM-DD (Weekday) and delta_days=.',
  "4. Set must_abstain=true ONLY for an unattested fact/presupposition for the queried person (WH attested only for another person, or split referents), stating in Question's language that memories lack it.",
  "5. For Yes/No contradicted by attested evidence (e.g., only another person), set must_abstain=false and answer No with the fact; for open-ended user advice, set must_abstain=false using user preferences/habits."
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

/** Extract `final_answer` from structured reader JSON with safe abstention and plain-text fallbacks. */
export function extractReaderFinalAnswer(rawReply: string, _question?: string): string {
  const trimmed = rawReply.trim();
  const record = parseJsonLenient(rawReply);
  if (record !== undefined) {
    const rawFinal = typeof record.final_answer === "string" ? record.final_answer.trim() : "";
    const rawFallback = typeof record.answer === "string" ? record.answer.trim() : "";
    const answerText = rawFinal.length > 0 ? rawFinal : rawFallback;
    if (record.must_abstain === true) {
      return answerText.length > 0 && !looksLikeInternalJson(answerText) ? answerText : DEFAULT_ABSTAIN_ANSWER;
    }
    if (answerText.length > 0) return answerText;
  }
  return trimmed;
}
