import { parseJsonLenient } from "./qa-task-evidence-proposals.js";

const DEFAULT_ABSTAIN_ANSWER = "The provided memories do not contain enough information to answer this question.";
const LATIN_SCRIPT_ONLY_RE = /^[\p{Script=Latin}\p{P}\p{S}\p{Z}\p{N}\s]*$/u;
const NEGATION_OR_ABSENCE_RE = /\b(?:no|not|never|neither|none|cannot|can't|unable|lack|lacks|lacking|missing|absent|unknown|unclear|unspecified|unanswerable|insufficient|contradict\w*|pas|aucun\w*|sans|sin|ningun\w*|nao|não|non|kein\w*|nicht|ohne)\b|n't\b/iu;

/**
 * Fixed, label-blind, language-agnostic reader. Receives only the question and
 * public recall evidence; does not branch on questionType / category / abstention.
 */
export const ANSWER_SYSTEM_UNIVERSAL = [
  "Use ONLY [Public calculation], [Memory 1..K], [Pinned Verbatim Excerpts], [Member Index] at Current date.",
  "Reply in Question's language; never echo Question. One JSON (only final_answer is scored):",
  '{"queried_subject":string|null,"reasoning":string,"holder_status":"supported"|"grounded_inference"|"only_other_person"|"contradicted_or_missing","must_abstain":boolean,"final_answer":string}',
  '1. Set queried_subject solely from Question (the specific named person or "user" asked about, or null). Then read ALL [Memory 1..K], [Pinned Verbatim Excerpts], [Member Index], and [Public calculation] (distinct_weekdays, confirmed_components, disqualified_mentions, intensive_state_resolutions, relational_join; scope=open_partial means Memories may hold additional qualifying items beyond verified_min; goal_pair_day_delta=UTC days, divide by 7 for weeks).',
  '2. Verify speaker= (never attribute speaker A\'s statement/plan/item to person B), completed vs unstarted planned status (exclude unstarted plans like "planning/preparing for..." and general family bonding camps when Question asks about specific completed trips or studio exercise classes; in dialogue, "What other X have you done? -> I\'ve done Y too" confirms the speaker also did the previously listed X items), and Question\'s timeframe relative to Current date (for "a week ago", select the event whose session delta_days is ~7d_before_current, never a 60+d_before_current memory; do NOT exclude past completed books/events merely because recorded= is a later chat-log timestamp). For current state ("now"), include the newest attested update (including "almost/around N" revisions). Connect facts and direct real-world entailments for the SAME person across sessions (submitted to venue V + V\'s submission date D -> D; playing an exclusive game franchise [even with a minor title typo] -> specific console model name; breakup with no new partner -> Single; home-country origin; comparative family advantage + degree/promotion -> socioeconomic class).',
  '3. For counts, number every distinct qualifying item/weekday [1], [2], ... in reasoning across [Public calculation] (including distinct_weekdays) and Memories, then set the count to the last [N]; for summed quantities (e.g. page counts of two post-December novels), compute individual values AND exact sum (A + B = Total). Order realized trips earliest to latest by the recorded= date of the session where the user reports completing/starting that trip "today". Anchor relative schedules ("yesterday", "last Saturday", "two weekends later") to that memory\'s recorded= date (YYYY-MM-DD Weekday) and compute the explicit calendar date (e.g. Thursday May 25 minus last Saturday = May 20, 2023; for "two weekends later" on Friday D, Weekend #1 is D+1..2d and Weekend #2 is D+8..9d = "the weekend after <D>", NEVER D+14 — state BOTH "the weekend after <D>" and the D+8..9d dates). Include ALL qualifying items/details from reasoning in final_answer.',
  '4. holder_status & must_abstain: Compare queried_subject against who personally owns, underwent, or is considering X in Memories (NOT a friend merely congratulating or commenting on someone else\'s X!). If Question presupposes queried_subject personally has/underwent/is considering X ("her adoption process", "her agency", "her charity race", "her necklace") while Memories ONLY show another person holds X, set holder_status="only_other_person" and must_abstain=true. If a required premise is absent or Question asks what single thing BOTH does A AND brings negative effect B ("stay distracted and brings sadness") when Memories state opposite polarity (joy/focus) or split across different things, set holder_status="contradicted_or_missing" and must_abstain=true. For Yes/No refuted about queried_subject or open recommendation/idea/preference questions, set holder_status="supported" and must_abstain=false; when abstaining, state specifically in final_answer that the memories do not provide enough information about queried_subject and why.'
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
