import { parseJsonLenient } from "./qa-task-evidence-proposals.js";

const DEFAULT_ABSTAIN_ANSWER = "The provided memories do not contain enough information to answer this question.";
const ASCII_ONLY_RE = /^[\u0000-\u007f]+$/u;

/**
 * Fixed, label-blind, language-agnostic reader. Receives only the question and
 * public recall evidence; does not branch on questionType / category / abstention.
 */
export const ANSWER_SYSTEM_UNIVERSAL = [
  "Answer Question using ONLY [Public calculation], [Memory 1..K], [Pinned Verbatim Excerpts], and [Member Index] at Current date.",
  "Reply in Question's language without echoing Question. Return ONE JSON:",
  '{"reasoning":string,"must_abstain":boolean,"final_answer":string}',
  "1. Use [Public calculation] (confirmed_components, disqualified_mentions, identity_quotient, extensive_sums, relational_join, consecutive_date_deltas, intensive_state_resolutions) and scan ALL memories (scope_status=open is a lower bound; goal_pair_day_delta is UTC days; joined_bindings=[] fails join).",
  "2. Check speaker=, completed vs planned status, and latest updates superseding prior values; connect facts attested for the SAME queried person across sessions (e.g., home country, platform/game, or venue schedule), never transferring another speaker's facts.",
  '3. List qualifying items before totaling; anchor relative dates ("yesterday", "last Saturday", "two weekends from now") to recorded= and delta_days=.',
  "4. Set must_abstain=true ONLY when the queried fact is unattested for the queried person (attested only for another person, or split across distinct referents with joined_bindings=[]), setting final_answer in Question's language to state clearly that the provided memories do not contain enough information to answer this question.",
  "5. For Yes/No contradicted by evidence (e.g., only another person), set must_abstain=false and answer No; for user advice, set must_abstain=false using user habits/preferences."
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

/** Extract `final_answer` from structured reader JSON while normalizing hedged English/broken abstentions cleanly. */
export function extractReaderFinalAnswer(rawReply: string, _question?: string): string {
  const trimmed = rawReply.trim();
  const record = parseJsonRecord(rawReply);
  if (record !== undefined) {
    const rawFinal = typeof record.final_answer === "string" ? record.final_answer.trim() : "";
    const rawFallback = typeof record.answer === "string" ? record.answer.trim() : "";
    const answerText = rawFinal.length > 0 ? rawFinal : rawFallback;
    if (record.must_abstain === true) {
      if (answerText.length === 0 || looksLikeInternalJson(answerText) || /^(?:the\s+)?memories\s+lack\b/iu.test(answerText)) {
        return DEFAULT_ABSTAIN_ANSWER;
      }
      if (ASCII_ONLY_RE.test(answerText) && /(?:specific details|explicitly state)/iu.test(answerText)) {
        return DEFAULT_ABSTAIN_ANSWER;
      }
      return answerText;
    }
    if (answerText.length > 0) return answerText;
  }
  return trimmed;
}

const parseJsonRecord = parseJsonLenient;
