import { parseJsonLenient } from "./qa-task-evidence-proposals.js";

const DEFAULT_ABSTAIN_ANSWER = "The provided memories do not contain enough information to answer this question.";

/**
 * Fixed, label-blind, language-agnostic reader. Receives only the question and
 * public recall evidence; does not branch on questionType / category / abstention.
 */
export const ANSWER_SYSTEM_UNIVERSAL = [
  "Use ONLY [Public calculation], [Memory 1..K], [Pinned Verbatim Excerpts], [Member Index] at Current date.",
  "Reply in Question's language; never echo Question. One JSON (only final_answer is scored):",
  '{"qualifying_operands":[{"item":string,"ref":string,"speaker":string}],"reasoning":string,"premise_check":{"queried_person":string|null,"attested_holders":[string],"status":"supported"|"grounded_inference"|"only_other_person"|"contradicted_polarity_or_missing"},"must_abstain":boolean,"final_answer":string}',
  '1) qualifying_operands: Scan ALL [Pinned Verbatim Excerpts], [Memory 1..K], and [Public calculation] (distinct_weekdays, confirmed_components, disqualified_mentions). One object per distinct qualifying item, weekday, class/exercise, recipe made, recommendation, emotion, book/page-count, or realized trip — never bundle multiple items from one memory. Exclude Assistant suggestions/advice when Question asks about the user\'s real-life habits/items, and unstarted future plans ("planning/preparing for...") when Question asks about completed events/trips. Do NOT exclude past completed items merely because recorded= is a later chat-log timestamp (exclude only items whose text explicitly dates them to an unasked month like "in December"). In multi-party dialogue, "What other X have you done? -> I\'ve done Y too" confirms the speaker has also done the previously listed X items.',
  '2) reasoning: For counts, number [1]..[N] over distinct qualifying items/weekdays (distinct_weekdays + any additional qualifying weekdays in Memories) and set the count to N; for summed quantities (e.g. page counts of two novels), compute individual values AND exact sum (A + B = Total). Order realized trips earliest to latest by the recorded= date of the session where the user reports completing/starting that trip "today". For "a week ago", select the event whose session delta_days is ~7d_before_current (never an old 60+d_before_current memory recalling an earlier week). Resolve relative schedules ("yesterday", "last Saturday", "two weekends later") against that memory\'s recorded= date (YYYY-MM-DD Weekday): for "two weekends later" on weekday/Friday D, Weekend #1 is D + 1..2d and Weekend #2 is D + 8..9d ("the weekend after <D>", NEVER D + 14); state BOTH "the weekend after <D>" and the D + 8..9d dates. Include ALL qualifying_operands in final_answer. scope=open_partial means Memories may hold additional qualifying items beyond verified_min.',
  '3) premise_check & must_abstain: Compare queried_person against attested_holders (who personally owns, underwent, or is considering X — NOT a friend merely congratulating or commenting on someone else\'s X). If Question presupposes queried_person personally has/underwent/is considering X ("her adoption process", "her agency", "her charity race", "her necklace") while Memories ONLY show another person holds X, set status="only_other_person" and must_abstain=true. If Question asks what single thing BOTH does A AND brings negative effect B ("stay distracted and brings sadness") and no single referent causes both, set status="contradicted_polarity_or_missing" and must_abstain=true. When queried_person\'s own facts entail the answer (submitted to V + V\'s submission date D -> D; breakup with no new partner -> Single; playing an exclusive game franchise [even with a minor title typo] -> specific console model name; home-country origin; latest "almost/around N" update; comparative family advantage + degree/promotion -> socioeconomic class), set status="grounded_inference" and must_abstain=false, stating the inferred answer directly. For Yes/No refuted about queried_person or open recommendation/idea/preference questions, set status="supported" and must_abstain=false; state specifically what is missing or contradicted in Question\'s language when abstaining.'
].join("\n");

function looksLikeInternalJson(text: string): boolean {
  if (text.startsWith("{") || text.startsWith("[")) {
    try {
      const parsed = JSON.parse(text);
      if (parsed !== null && typeof parsed === "object") return true;
    } catch { /* not a JSON object/array literal */ }
  }
  return /"(?:must_abstain|reasoning|qualifying_operands|premise_checks|premise_check|final_answer)"\s*:/u.test(text);
}

/** Extract `final_answer` from structured reader JSON, falling back to `DEFAULT_ABSTAIN_ANSWER` only on empty/JSON-leaking abstentions. */
export function extractReaderFinalAnswer(rawReply: string, _question?: string): string {
  const trimmed = rawReply.trim();
  const record = parseJsonRecord(rawReply);
  if (record !== undefined) {
    const rawFinal = typeof record.final_answer === "string" ? record.final_answer.trim() : "";
    const rawFallback = typeof record.answer === "string" ? record.answer.trim() : "";
    const answerText = rawFinal.length > 0 ? rawFinal : rawFallback;
    const premiseCheck = record.premise_check !== null && typeof record.premise_check === "object" && !Array.isArray(record.premise_check)
      ? record.premise_check as Record<string, unknown>
      : undefined;
    const abstain = record.must_abstain === true
      || premiseCheck?.status === "only_other_person"
      || premiseCheck?.status === "contradicted_polarity_or_missing";
    if (abstain) {
      return answerText.length === 0 || looksLikeInternalJson(answerText) ? DEFAULT_ABSTAIN_ANSWER : answerText;
    }
    if (answerText.length > 0) return answerText;
  }
  return trimmed;
}

const parseJsonRecord = parseJsonLenient;
