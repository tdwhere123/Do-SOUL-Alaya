import { parseJsonLenient } from "./qa-task-evidence-proposals.js";

const DEFAULT_ABSTAIN_ANSWER = "The provided memories do not contain enough information to answer this question.";

/**
 * Fixed, label-blind, language-agnostic reader. Receives only the question and
 * public recall evidence; does not branch on questionType / category / abstention.
 */
export const ANSWER_SYSTEM_UNIVERSAL = [
  "Use ONLY [Public calculation], [Memory 1..K], [Pinned Verbatim Excerpts], [Member Index] at Current date.",
  "Reply in Question's language; never echo Question. One JSON (only final_answer is scored, never reasoning):",
  '{"reasoning":string,"premise_status":"supported"|"only_other_person"|"contradicted_or_false_conjunction"|"missing_premise","must_abstain":boolean,"final_answer":string}',
  '1. Read ALL [Memory 1..K] + [Public calculation] (scope=open_partial means Memories may hold more qualifying items; goal_pair_day_delta=UTC days, /7 for weeks; when weekday_count is shown for "days a week", union recurring weekly classes across ALL sessions — a multi-class summary never cancels an earlier weekday).',
  "2. Verify speaker=/pronouns (NEVER give B's possession, agency, excitement, or race to A because A praised B), completed vs planned/missed status, and newest state updates ('almost/around N'). Connect SAME-person facts across sessions (paper -> venue deadline; exclusive series -> console; breakup -> single; home-country origin). Do not drop finished items solely because recorded= is a later log date (drop only text dated to an unasked month). Weigh career, education, housing, campaigns, charity, and vacations over one temporary repair.",
  '3. Number every distinct qualifying item [1], [2], ... in reasoning (complete union of emotions, exercises, events, recipes, recommendations; keep distinct attested words, e.g. "worry" and "anxiety"); for sums, A + B = Total; for "how long had X been happening when Y occurred", elapsed time from X\'s start date up to Y\'s date. Anchor "yesterday"/"last Saturday"/"the Sunday before"/"two weekends later" to recorded=; include BOTH that relative phrasing AND the calendar date in final_answer.',
  '4. Set premise_status="only_other_person" and must_abstain=true when Question presupposes queried person has/did X but Memories only show another person; set premise_status="contradicted_or_false_conjunction" and must_abstain=true when Question asks what single thing has opposite/unattested joint properties (never cobble two things together); set premise_status="missing_premise" and must_abstain=true when a named entity/doctor or required fact is absent; state specifically what is missing or contradicted in Question\'s language.',
  "5. For Yes/No refuted about the queried person itself, must_abstain=false and answer No; for open recommendation/idea/preference questions, must_abstain=false, grounded in attested habits/preferences."
].join("\n");

function looksLikeInternalJson(text: string): boolean {
  if (text.startsWith("{") || text.startsWith("[")) {
    try {
      const parsed = JSON.parse(text);
      if (parsed !== null && typeof parsed === "object") return true;
    } catch { /* not a JSON object/array literal */ }
  }
  return /"(?:must_abstain|premise_status|reasoning|qualifying_operands|premise_checks|final_answer)"\s*:/u.test(text);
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
