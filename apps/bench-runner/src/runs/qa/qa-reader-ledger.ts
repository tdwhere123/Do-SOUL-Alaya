import { findUnsplitQuoteText, normalizeBindingValue } from "@do-soul/alaya-core";
import { parseJsonLenient } from "./qa-proposal-grounding.js";
import { asPublicRecord } from "./qa-public-recall.js";

const DEFAULT_ABSTAIN_ANSWER = "The provided memories do not contain enough information to answer this question.";
const LATIN_SCRIPT_ONLY_RE = /^[\p{Script=Latin}\p{P}\p{S}\p{Z}\p{N}\s]*$/u;
const NEGATION_OR_ABSENCE_RE = /\b(?:no|not|never|neither|none|cannot|can't|unable|lack|lacks|lacking|missing|absent|unknown|unclear|unspecified|unanswerable|insufficient|contradict\w*|pas|aucun\w*|sans|sin|ningun\w*|nao|não|non|kein\w*|nicht|ohne)\b|n't\b/iu;

/**
 * Fixed, label-blind, language-agnostic reader. Receives only the question and
 * public recall evidence; does not branch on questionType / category / abstention.
 */
export const ANSWER_SYSTEM_UNIVERSAL = [
  "Rely ONLY on [Public calculation], [Verified Verbatim Excerpts], [Memory 1..K], and [Member Index] at Current date.",
  "Reply in Question's language as ONE JSON object (never echo Question):",
  '{"reasoning":string,"premise_check":{"queried_premise":string,"queried_person":string,"attested_holders":[string],"status":"supported"|"grounded_inference"|"only_other_person"|"contradicted_or_missing"},"must_abstain":boolean,"final_answer":string}',
  'Include "cited_items":[{"item":string,"holder":string,"quote":string}] before final_answer for count, enumeration, and set questions.',
  "1. If conditional_on_extraction is true, [Public calculation] gives caller-proposed candidates and deterministic arithmetic over proposed operands. Recheck category, realization, date, and holder against the source quotes and full Memories. When scope=open_partial, include every additional qualifying fact attested in Memories. For count, enumeration, and set questions populate cited_items with EVERY distinct qualifying item or day, its holder, and a verbatim quote from [Verified Verbatim Excerpts] or [Memory 1..K] before computing final_answer. The answer must account for all cited qualifying items. Preserve uncertainty and approximation qualifiers from the quote. For other questions cited_items is optional.",
  "2. Verify speaker= attribution strictly (do not attribute A's facts/plans/possessions to B; pair adjacent turns when needed). Distinguish realized facts from unstarted plans/hypotheticals. Resolve relative dates against each passage's recorded= (YYYY-MM-DD Weekday), obeying causal time (past events recalled at recorded=R occurred on or before R). Preserve exact terms/units. State direct grounded entailments for the same subject when supported (status=\"grounded_inference\", must_abstain=false).",
  "3. In premise_check, queried_person MUST be the exact person named in Question (use \"user\" ONLY for first-person I/my/me questions). Honor target_subject when provided. List the actual attested holders of the queried facts, including facts reported about them by another speaker. When [Public calculation] reports confirmed_component_count=0 with disqualified: subject_mismatch for another holder, set must_abstain=true (status=\"only_other_person\") unless an excerpt or Memory directly attests the queried fact for the target holder. Otherwise set must_abstain=true (status=\"only_other_person\" or \"contradicted_or_missing\") if the queried premise is contradicted, missing, or only attested for another person; else answer directly and concisely (must_abstain=false)."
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

interface QaReaderBindingContext {
  readonly targetSubject?: string;
  readonly subjectMismatchOnly?: boolean;
  readonly deliveredTexts?: readonly string[];
}

const GENERIC_SUBJECTS = new Set(["user", "self", "speaker", "assistant"]);
const PERSON_COLLATOR = new Intl.Collator("und", { usage: "search", sensitivity: "base" });

function normalizePersonToken(value: unknown): string {
  if (typeof value !== "string") return "";
  const text = value.normalize("NFKC").trim().toLowerCase();
  const name = text.endsWith("'s") || text.endsWith("’s") ? text.slice(0, -2) : text;
  return normalizeBindingValue(name);
}

function hasStructuralSubjectMismatch(record: Record<string, unknown>, premise: Record<string, unknown> | undefined, options?: QaReaderBindingContext): boolean {
  const target = normalizePersonToken(options?.targetSubject);
  if (target.length === 0 || GENERIC_SUBJECTS.has(target)) return false;
  const matchesTarget = (value: unknown) => PERSON_COLLATOR.compare(normalizePersonToken(value), target) === 0;
  const holders = Array.isArray(premise?.attested_holders) ? premise.attested_holders.filter((value) => normalizePersonToken(value).length > 0) : [];
  if (holders.some(matchesTarget)) return false;
  if (holders.length === 0 && (options?.subjectMismatchOnly !== true || matchesTarget(premise?.queried_person))) return false;
  const items = Array.isArray(record.cited_items) ? record.cited_items : [];
  return !items.some((value) => {
    const item = asPublicRecord(value);
    if (item === undefined || typeof item.item !== "string" || item.item.trim().length === 0 ||
      !matchesTarget(item.holder) || typeof item.quote !== "string") return false;
    const quote = item.quote;
    return options?.deliveredTexts?.some((text) => findUnsplitQuoteText(text, quote) !== undefined) === true;
  });
}

/** Extract `final_answer` from structured reader JSON, enforcing explicit refusal phrasing whenever abstaining. */
export function extractReaderFinalAnswer(rawReply: string, _question?: string, options?: QaReaderBindingContext): string {
  const trimmed = rawReply.trim();
  const record = parseJsonLenient(rawReply);
  if (record !== undefined) {
    const rawFinal = typeof record.final_answer === "string" ? record.final_answer.trim() : "";
    const rawFallback = typeof record.answer === "string" ? record.answer.trim() : "";
    const answerText = rawFinal.length > 0 ? rawFinal : rawFallback;
    const premiseCheck = asPublicRecord(record.premise_check);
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
    if (hasStructuralSubjectMismatch(record, premiseCheck, options)) return DEFAULT_ABSTAIN_ANSWER;
    if (answerText.length > 0) return answerText;
  }
  return record === undefined && hasStructuralSubjectMismatch({}, undefined, options) ? DEFAULT_ABSTAIN_ANSWER : trimmed;
}
