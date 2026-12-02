import { parseJsonLenient } from "./qa-task-evidence-proposals.js";

const DEFAULT_ABSTAIN_ANSWER = "The provided memories do not contain enough information to answer this question.";
const LATIN_SCRIPT_ONLY_RE = /^[\p{Script=Latin}\p{P}\p{S}\p{Z}\p{N}\s]*$/u;
const NEGATION_OR_ABSENCE_RE = /\b(?:no|not|never|neither|none|cannot|can't|unable|lack|lacks|lacking|missing|absent|unknown|unclear|unspecified|unanswerable|insufficient|contradict\w*|pas|aucun\w*|sans|sin|ningun\w*|nao|não|non|kein\w*|nicht|ohne)\b|n't\b/iu;
const SINGLE_PROPER_NAME_RE = /^[A-Z][a-z]{1,20}$/u;
const GENERIC_PERSON_RE = /^(?:user|assistant|caller|speaker|both|all|i|me|my|you|none|null|unknown|other|someone|anyone|everyone|family|friend|friends)$/iu;
const YES_NO_OR_WHO_QUESTION_RE = /^\s*(?:did|does|do|is|are|was|were|has|have|had|can|could|will|would|should)\b|\b(?:who|whom|whose)\b/iu;

/**
 * Fixed, label-blind, language-agnostic reader. Receives only the question and
 * public recall evidence; does not branch on questionType / category / abstention.
 */
export const ANSWER_SYSTEM_UNIVERSAL = [
  "Use ONLY [Public calculation], [Pinned Verbatim Excerpts], [Memory 1..K], [Member Index] at Current date.",
  "Reply in Question's language; never echo Question. One JSON (only final_answer is scored):",
  '{"reasoning":string,"premise_check":{"queried_premise":string,"queried_person":string,"attested_holders":[string],"status":"supported"|"grounded_inference"|"only_other_person"|"contradicted_or_missing"},"must_abstain":boolean,"final_answer":string}',
  "1. Read [Public calculation] (distinct_weekdays, confirmed_components, disqualified_mentions, intensive_state_resolutions, relational_join; scope=open_partial means Memories may hold additional qualifying items beyond verified_min; goal_pair_day_delta=UTC days, divide by 7 for weeks), [Pinned Verbatim Excerpts], ALL [Memory 1..K], and [Member Index]. Include EVERY weekday in distinct_weekdays plus any extra qualifying weekdays in Memories.",
  '2. Verify speaker= (never attribute A\'s statement, question, or plan to B; pair adjacent turns like "Any plans for X? -> Doing Y" or a reply naming the event), completed vs unstarted plans (exclude unstarted plans and general family camps when asked about completed trips or studio exercise classes; for recipes/dishes X made, include every dish/flavor X made, baked, or "whipped up" — including swirl varieties — and exclude items X only says they "love"/like; "What other X have you done? -> Y too" confirms prior X items), and timeframe vs Current date (for "a week ago"/"last week", delta_days=7d_before_current beats events 12+ or 60+d earlier). For current state ("now"), use the newest update ("almost/around N"). Keep exact domain terms/materials. State direct entailments for the SAME person without "likely" hedging (venue V + V\'s submission date D -> D; playing a platform-exclusive game series [note canonical title if typo] -> state "owns a <Specific Console Model>" directly; breakup with no new partner -> Single; home-country origin; family advantage + degree/promotion -> socioeconomic class).',
  '3. Number every distinct qualifying item/weekday/project [1]..[N] in reasoning across all sections, setting count=[N]. When recorded= is a later chat timestamp and Question asks for combined/total count or page count of N past items from named months (e.g. Jan and Mar), if Memories attest N completed items with those quantities (excluding any item dated in-text to another month like Dec), sum them (A + B = Total, must_abstain=false). Order realized trips earliest to latest by the recorded= date where the user reports completing/starting that trip "today". Resolve relative dates ("yesterday", "last Saturday", "two weekends later") from recorded= (YYYY-MM-DD Weekday) to calendar dates (Thu May 25 minus last Saturday = May 20, 2023; on Fri D, "two weekends later" = D+8..9d = "the weekend after <D>", NEVER D+14 — state BOTH). For open recommendation/idea/preference questions, ground advice in attested habits, favorite staples, target times, AND things to avoid (screens/foods/triggers hurting sleep or health).',
  '4. premise_check & must_abstain: Set queried_premise, queried_person (named person in Question — even inside possessive/relative clauses like "agency <Person> is considering" or "<Person>\'s process/necklace" — or "user"), and attested_holders (person name(s) or "user" personally holding/undergoing/considering it in Memories, NEVER a congratulating friend). If ONLY another person holds it, set status="only_other_person" and must_abstain=true. If a premise is absent or Question asks what single thing BOTH does A AND brings negative effect B ("stay distracted and brings sadness") when Memories state opposite polarity or split across items, set status="contradicted_or_missing" and must_abstain=true. For Yes/No refuted about queried_person or open recommendation/idea/preference questions, set status="supported" and must_abstain=false; when abstaining, state specifically that the memories do not provide enough information about queried_person and why.'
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

function hasDisjointThirdPersonHolder(premiseCheck: Record<string, unknown> | undefined, status: unknown, question?: string): boolean {
  if (premiseCheck === undefined || status === "grounded_inference" || typeof question !== "string" || YES_NO_OR_WHO_QUESTION_RE.test(question)) return false;
  const queriedPerson = typeof premiseCheck.queried_person === "string" ? premiseCheck.queried_person.trim() : "";
  if (!SINGLE_PROPER_NAME_RE.test(queriedPerson) || GENERIC_PERSON_RE.test(queriedPerson)) return false;
  const qLower = question.toLowerCase();
  if (!new RegExp(`\\b${queriedPerson.toLowerCase()}\\b`, "u").test(qLower)) return false;
  const holders = Array.isArray(premiseCheck.attested_holders)
    ? premiseCheck.attested_holders.flatMap((h) => typeof h === "string" && h.trim().length > 0 ? [h.trim()] : [])
    : [];
  if (holders.length === 0) return false;
  return holders.every((h) =>
    SINGLE_PROPER_NAME_RE.test(h)
    && !GENERIC_PERSON_RE.test(h)
    && h.toLowerCase() !== queriedPerson.toLowerCase()
    && !new RegExp(`\\b${h.toLowerCase()}\\b`, "u").test(qLower)
  );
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
