import { ftsSurfaceTokens, type FtsSurfaceToken } from "@do-soul/alaya-protocol";
import { asPublicRecord } from "./qa-public-recall.js";

/**
 * Fixed, label-blind, language-agnostic reader. Receives only the question and
 * public recall evidence; does not branch on questionType / category / abstention.
 */
export const ANSWER_SYSTEM_UNIVERSAL = [
  "Answer the user's question using ONLY the provided [Memory 1..K] passages, [Pinned Verbatim Excerpts], [Member Index], and [Public calculation].",
  "Reply in the same language as the question. NEVER echo the question. Return ONE JSON object only:",
  '{"memory_scan":[string],"distinct_items":[{"item":string,"memory_ref":string,"holder":string,"is_assistant_suggestion":boolean,"is_unexecuted_plan_or_missed":boolean,"date_or_delta":string}],"reasoning_and_calculations":string,"premise_checks":[{"queried_premise":string,"is_polar_yes_no":boolean,"singular_exclusive_object":boolean,"is_third_person_named_subject":boolean,"queried_person":string,"attested_holders":[string],"status":"attested_for_queried_person"|"grounded_inference_for_queried_person"|"exclusive_other_person_counter_evidence"|"only_other_person_or_friend"|"split_across_referents"|"unattested"}],"must_abstain":boolean,"final_answer":string}',
  "1. memory_scan (complete scan first): Inspect EVERY [Memory 1]..[Memory K], [Pinned Verbatim Excerpts], [Member Index], and [Public calculation] from first to last without skipping later blocks. Emit one short <=22-word line per relevant memory (\"M<k> (<recorded>, <delta_days>, holder=<speaker>): <fact/measure/quote>\"), strictly separating User/named-speaker facts from Assistant: suggestions.",
  "2. distinct_items: Emit ONE object per distinct atomic item, work/book with measure, recurring weekday activity across all sessions (a later partial reminder never cancels another weekday's class unless explicitly quit), completed trip/hike/road trip, bought or finished project/kit, attended ceremony, pet, recipe, hobby, emotion, preference/ingredient, or verbatim quote. Set is_assistant_suggestion=true ONLY on Assistant: menu/routine suggestions, and is_unexecuted_plan_or_missed=true ONLY on unexecuted future plans or explicitly missed/skipped events (an updated approximate current milestone like \"close to N now\" / \"up from M\" is is_unexecuted_plan_or_missed=false and supersedes M). Exclude is_assistant_suggestion=true and is_unexecuted_plan_or_missed=true items from counts, sums, and timelines. For personalized advice/meal-prep/recommendation questions (\"What should I...\", \"Suggest...\"), NEVER abstain when User preferences/ingredients/goals/equipment exist—list multiple is_assistant_suggestion=false User items across memories while avoiding dislikes. For \"What did X say/tell Y...\" speech questions, include ALL distinct encouraging/memorable verbatim quotes from X.",
  "3. reasoning_and_calculations: ALWAYS emit a non-empty step-by-step verification: (a) Cross-memory joins: link indirect facts across memories and [Member Index] (work/paper -> venue/organization V + V's submission/event date D -> D; moved from unnamed \"home country\" + named home country -> <Place>). (b) delta_days & capture timestamps: use delta_days for relative offsets from Current date (e.g. \"a week ago\" matches ~7 days before current rather than 12+ days; \"earliest to latest\" sorts strictly by ascending ISO recorded date YYYY-MM-DD, oldest first, newest last, dating each completed trip/episode by the session reporting its completion). Because recorded= is log capture time, when Question names earlier calendar months while recorded= is later, include undated finished works/books unless their text explicitly places them in a non-matching month—never abstain merely because of recorded=. (c) Exact arithmetic & intervals: write explicit addition over qualifying distinct_items (v1 + v2 = Total, 1 + 1 + ... = N); for \"how long X had been happening when earlier event E occurred\", compute E_date - X_start_date directly from the two dated events, or when an earlier memory at t1 <= E_date states X had already been happening for duration D0, compute D0 + (E_date - t1) (never copy D0 unadjusted when t1 < E_date, and never copy a conflicting summary from t3 > E_date). For relative weekend offsets anchored to date D (using D's weekday from recorded=), Weekend #1 is the first Saturday–Sunday on or immediately after D and Weekend #N is 7*(N-1) days after Weekend #1 (for \"two weekends later\", Weekend #2 = \"the weekend after <D>\"); state BOTH \"the weekend after <D>\" (\"two weekends after <D>\") AND the resolved Saturday–Sunday calendar dates in final_answer.",
  "4. premise_checks & must_abstain: Emit ONE separate premise_checks entry ONLY for EACH required predicate or presupposed ongoing process/state of Question (never emit extra unattested checks for optional details Question did not ask for; for conjoined premises \"both A and B\" or ongoing condition \"since starting X\", verify every required predicate and process-start claim independently). Set is_third_person_named_subject=true when Question asks about a named third-person individual and copy the primary subject/actor whose action, state, or possession is queried into queried_person (specifically, for a directed relation from X to Y such as \"What did X recommend/say/give to Y?\", set queried_person=X, verify the exact direction X -> Y rather than Y -> X, and record X in attested_holders when X -> Y is attested; NEVER overwrite queried_person with another speaker); record who actually owns/underwent/asserted X in attested_holders. Musing or asking about possibly starting a process/treatment/program without ever being attested in one is NOT being in that process (-> status=\"only_other_person_or_friend\" or \"unattested\", must_abstain=true); only another person/friend holding X on a non-polar question -> status=\"only_other_person_or_friend\", must_abstain=true. For conjoined predicates (\"both A and B\"), require ONE single referent attested for BOTH A and B (never conflating discussing a topic with causing an outcome and never combining A from one referent with B from another -> status=\"split_across_referents\" or \"unattested\", must_abstain=true). Polar Yes/No questions (is_polar_yes_no=true): when a singular specific object/item (singular_exclusive_object=true, e.g. \"this <item>\") is exclusively made/owned by another person Y != queried_person, set status=\"exclusive_other_person_counter_evidence\", must_abstain=false, and answer \"No\" naming Y. For recommendation/advice questions (\"What should I...\", \"Suggest...\") grounded in User items from distinct_items (never Assistant menu suggestions), set status=\"grounded_inference_for_queried_person\" and must_abstain=false. Otherwise set status=\"grounded_inference_for_queried_person\" and must_abstain=false ONLY when queried_person's own attested facts together with timeline continuity entail the answer (such as an item/platform entailed by exclusive compatibility with queried_person's attested usage, or a state resulting from an attested transition with no subsequent reversal in later dated memories); otherwise set status=\"unattested\" and must_abstain=true.",
  "5. final_answer: Same language as Question, never echoing Question. Include every qualifying item/quote/value+sum/resolved date from distinct_items and reasoning_and_calculations; when must_abstain=true, explicitly state in Question's language that the memories do not contain this information for the queried person or combined condition."
].join("\n");

const ABSTENTION_PHRASE_RE = /\b(?:cannot|can't|not\s+(?:enough|sufficient|provided|mentioned|available|able|specified)|no\s+(?:information|mention|record|evidence)|unanswerable|unknown|do\s+not\s+(?:contain|provide|have|mention|know)|doesn't\s+(?:provide|mention|state|say)|does\s+not\s+(?:provide|mention|state|say))\b|无法|不能|未提|没有.*信息|不足|不明|情報.*ない|わかりません|no\s+(?:hay|se\s+menciona|dispone)/iu;
const UNSUPPORTED_PREMISE_STATUSES = new Set([
  "only_other_person_or_friend",
  "only_other_person",
  "other_person_only",
  "split_across_referents",
  "unattested",
  "unsupported"
]);
const GENERIC_HOLDERS = new Set(["user", "assistant", "none", "unknown", "n/a", "na", "nobody", "no one"]);
const ANSWER_TEXT_KEYS = [
  "final_answer",
  "reasoning",
  "reasoning_and_math",
  "synthesis_and_calculation",
  "joins_and_calendar_math",
  "reasoning_and_calculations"
] as const;

const ALPHA_TOKEN_RE = /^\p{L}+$/u;
const HAN_CHAR_RE = /\p{Script=Han}/u;
const NAME_CONNECTOR_RE = /^[\s.'\u2019-]+$/u;

function normTokenList(text: string): readonly string[] {
  const normalized = text.normalize("NFKC").toLowerCase().replace(/\u03c2/gu, "\u03c3");
  return ftsSurfaceTokens(normalized).map((tok) => tok.text).filter((t) => t.length >= 1);
}

function matchesHolderIdentity(a: string, b: string): boolean {
  const toksA = normTokenList(a);
  const toksB = normTokenList(b);
  if (toksA.length === 0 || toksB.length === 0) return false;
  if (toksA.length === toksB.length) {
    const setA = new Set(toksA);
    const setB = new Set(toksB);
    return setA.size === setB.size && toksA.every((t) => setB.has(t));
  }
  const short = toksA.length < toksB.length ? toksA : toksB;
  const long = toksA.length < toksB.length ? toksB : toksA;
  if (short.length === 1) return ([...short[0]!].length >= 2 || HAN_CHAR_RE.test(short[0]!)) && short[0] === long[0];
  if (short.every((st, i) => st === long[i])) return true;
  if (short[0] !== long[0] || short[short.length - 1] !== long[long.length - 1]) return false;
  let li = 0;
  for (const st of short) {
    while (li < long.length && long[li] !== st) li += 1;
    if (li >= long.length) return false;
    li += 1;
  }
  return true;
}

function rawTokenMatchesNameToken(
  na: string,
  rawTok: FtsSurfaceToken,
  rawQ: string,
  questionIsAllLower: boolean
): boolean {
  const qt = rawTok.text.toLowerCase().replace(/\u03c2/gu, "\u03c3");
  if (HAN_CHAR_RE.test(na)) {
    return qt === na || (HAN_CHAR_RE.test(qt) && qt.includes(na));
  }
  const cpA = [...na];
  if (cpA.length === 1 && ALPHA_TOKEN_RE.test(na)) {
    const isCased = na.toUpperCase() !== na.toLowerCase();
    if (!isCased || questionIsAllLower) return qt === na;
    return [...qt].length === 1 && qt === na && (rawTok.text !== rawTok.text.toLowerCase() || rawQ[rawTok.end] === ".");
  }
  if (qt === na) return true;
  if (!ALPHA_TOKEN_RE.test(na) || cpA.length < 5 || !ALPHA_TOKEN_RE.test(qt)) return false;
  const cpB = [...qt];
  if (cpB.length < 5 || Math.abs(cpA.length - cpB.length) > 1) return false;
  const need = Math.max(cpA.length, cpB.length) - 1;
  for (let i = 0; i < need; i += 1) {
    if (cpA[i] !== cpB[i]) return false;
  }
  return true;
}

function appearsInQuestionSurface(name: string, question: string): boolean {
  const nameTokens = normTokenList(name);
  if (nameTokens.length === 0) return false;
  const rawQ = question.normalize("NFKC");
  const rawQTokens = ftsSurfaceTokens(rawQ);
  const questionIsAllLower = rawQ === rawQ.toLowerCase();
  if (nameTokens.length === 1) {
    return rawQTokens.some((tok) => rawTokenMatchesNameToken(nameTokens[0]!, tok, rawQ, questionIsAllLower));
  }
  const m = nameTokens.length;
  for (let k = 0; k <= rawQTokens.length - m; k += 1) {
    let allMatch = true;
    for (let j = 0; j < m; j += 1) {
      if (!rawTokenMatchesNameToken(nameTokens[j]!, rawQTokens[k + j]!, rawQ, questionIsAllLower)) {
        allMatch = false;
        break;
      }
      if (j < m - 1 && !NAME_CONNECTOR_RE.test(rawQ.slice(rawQTokens[k + j]!.end, rawQTokens[k + j + 1]!.start))) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) return true;
  }
  return false;
}

function recognizedHolderAppearsInQuestion(holder: string, question: string): boolean {
  if (appearsInQuestionSurface(holder, question)) return true;
  if (normTokenList(holder).length === 0) return false;
  const rawQ = question.normalize("NFKC");
  const rawQTokens = ftsSurfaceTokens(rawQ);
  const questionIsAllLower = rawQ === rawQ.toLowerCase();
  for (let k = 0; k < rawQTokens.length; k += 1) {
    for (let len = 1; len <= Math.min(8, rawQTokens.length - k); len += 1) {
      const t = rawQTokens[k + len - 1]!;
      const tFold = t.text.toLowerCase().replace(/\u03c2/gu, "\u03c3");
      if (
        [...tFold].length === 1 &&
        ALPHA_TOKEN_RE.test(tFold) &&
        !HAN_CHAR_RE.test(tFold) &&
        tFold.toUpperCase() !== tFold.toLowerCase() &&
        !questionIsAllLower &&
        t.text === t.text.toLowerCase() &&
        rawQ[t.end] !== "."
      ) {
        break;
      }
      if (len >= 2 && !NAME_CONNECTOR_RE.test(rawQ.slice(rawQTokens[k + len - 2]!.end, t.start))) {
        break;
      }
      const spanText = rawQ.slice(rawQTokens[k]!.start, t.end);
      if (matchesHolderIdentity(spanText, holder)) return true;
    }
  }
  return false;
}

function normalizeEchoText(text: string): string {
  return text.replace(/\s+/gu, " ").trim().toLowerCase();
}

function isQuestionEcho(candidateText: string, question: string | undefined): boolean {
  if (question === undefined) return false;
  const normQuestion = normalizeEchoText(question);
  return normQuestion.length > 0 && normalizeEchoText(candidateText) === normQuestion;
}

function extractHolders(check: Record<string, unknown>, excludeUserAssistant: boolean): string[] {
  const rawList = Array.isArray(check.attested_holders)
    ? check.attested_holders
    : typeof check.witnessed_referent === "string"
      ? [check.witnessed_referent]
      : [];
  const out: string[] = [];
  for (const item of rawList) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (trimmed.length === 0) continue;
    const lower = trimmed.toLowerCase();
    if (GENERIC_HOLDERS.has(lower) && (excludeUserAssistant || (lower !== "user" && lower !== "assistant"))) continue;
    out.push(trimmed);
  }
  return out;
}

function findPolarCounterOverride(checks: readonly Record<string, unknown>[], question: string | undefined): string | undefined {
  if (checks.some((c) => typeof c.status === "string" && UNSUPPORTED_PREMISE_STATUSES.has(c.status))) {
    return undefined;
  }
  const hasQuestion = question !== undefined && question.trim().length > 0 && normTokenList(question).length > 0;
  for (const check of checks) {
    if (
      check.is_polar_yes_no === true &&
      check.singular_exclusive_object === true &&
      check.status === "exclusive_other_person_counter_evidence"
    ) {
      const qp = typeof check.queried_person === "string" ? check.queried_person.trim() : "";
      const allHolders = extractHolders(check, false);
      const namedHolders = extractHolders(check, true);
      if (
        normTokenList(qp).length === 0 ||
        allHolders.length === 0 ||
        namedHolders.length === 0 ||
        !allHolders.every((h) => !matchesHolderIdentity(h, qp))
      ) {
        continue;
      }
      if (hasQuestion) {
        if ((check.is_third_person_named_subject === true || !GENERIC_HOLDERS.has(qp.toLowerCase())) && !appearsInQuestionSurface(qp, question!)) {
          continue;
        }
        if (namedHolders.some((h) => recognizedHolderAppearsInQuestion(h, question!))) {
          continue;
        }
      }
      const premise = typeof check.queried_premise === "string" ? check.queried_premise.trim() : "";
      return premise.length > 0
        ? `No — ${namedHolders.join(", ")} (${premise}).`
        : `No — ${namedHolders.join(", ")}.`;
    }
  }
  return undefined;
}

function shouldForceAbstain(checks: readonly Record<string, unknown>[], question: string | undefined): boolean {
  const questionTokens = question !== undefined && question.trim().length > 0 ? normTokenList(question) : undefined;
  const nonPolarCounterChecks = checks.filter(
    (c) => !(c.is_polar_yes_no === true && c.singular_exclusive_object === true && c.status === "exclusive_other_person_counter_evidence")
  );
  if (nonPolarCounterChecks.some((c) => typeof c.status === "string" && UNSUPPORTED_PREMISE_STATUSES.has(c.status))) {
    return true;
  }
  for (const check of checks) {
    if (check.is_polar_yes_no !== true && check.is_third_person_named_subject === true) {
      const holders = extractHolders(check, true);
      if (holders.length > 0) {
        const qp = typeof check.queried_person === "string" ? check.queried_person.trim() : "";
        if (normTokenList(qp).length > 0 && holders.every((h) => !matchesHolderIdentity(h, qp))) return true;
        if (
          question !== undefined &&
          questionTokens !== undefined &&
          questionTokens.length > 0 &&
          !appearsInQuestionSurface(qp, question) &&
          holders.every((h) => !appearsInQuestionSurface(h, question))
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

function formatAbstentionReply(record: Record<string, unknown>, question: string | undefined): string {
  const ans = typeof record.final_answer === "string" ? record.final_answer.trim() : "";
  if (ans.length === 0 || isQuestionEcho(ans, question)) {
    return "The provided memories do not contain sufficient information to answer this question.";
  }
  if (!ABSTENTION_PHRASE_RE.test(ans)) {
    return `The provided memories do not contain information to answer this question (${ans})`;
  }
  return ans;
}

function collectOperandTexts(entries: readonly unknown[]): string {
  const qualifying: string[] = [];
  const anyOperands: string[] = [];
  const seenQ = new Set<string>();
  const seenAny = new Set<string>();
  for (const entry of entries) {
    const rec = asPublicRecord(entry);
    if (rec === undefined) continue;
    const operand = typeof rec.operand === "string" ? rec.operand.trim() : "";
    if (operand.length === 0) continue;
    if (rec.status === "qualifying" && !seenQ.has(operand)) { seenQ.add(operand); qualifying.push(operand); }
    if (!seenAny.has(operand)) { seenAny.add(operand); anyOperands.push(operand); }
  }
  return (qualifying.length > 0 ? qualifying : anyOperands).join(", ");
}

function collectDistinctItemTexts(entries: readonly unknown[]): string {
  const seen = new Set<string>();
  const items: string[] = [];
  for (const entry of entries) {
    const rec = asPublicRecord(entry);
    if (rec === undefined) continue;
    if (rec.is_assistant_suggestion === true || rec.is_unexecuted_plan_or_missed === true) continue;
    const item = typeof rec.item === "string" ? rec.item.trim() : "";
    if (item.length > 0 && !seen.has(item)) { seen.add(item); items.push(item); }
  }
  return items.join(", ");
}

/** Extract `final_answer` from structured reader JSON with deterministic ledger reconciliation and legacy fallbacks. */
export function extractReaderFinalAnswer(rawReply: string, question?: string): string {
  const trimmed = rawReply.trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  const candidates = start >= 0 && end > start ? [trimmed, trimmed.slice(start, end + 1)] : [trimmed];
  for (const candidate of candidates) {
    try {
      const record = asPublicRecord(JSON.parse(candidate));
      if (record === undefined) continue;
      const checks = Array.isArray(record.premise_checks)
        ? record.premise_checks.map(asPublicRecord).filter((c): c is Record<string, unknown> => c !== undefined)
        : [];
      if (record.must_abstain === true) {
        const polarOverride = findPolarCounterOverride(checks, question);
        return polarOverride ?? formatAbstentionReply(record, question);
      }
      if (shouldForceAbstain(checks, question)) {
        return formatAbstentionReply(record, question);
      }
      for (const key of ANSWER_TEXT_KEYS) {
        const text = typeof record[key] === "string" ? record[key].trim() : "";
        if (text.length > 0 && !isQuestionEcho(text, question)) return text;
      }
      if (Array.isArray(record.qualifying_operands)) {
        const joinedOperands = collectOperandTexts(record.qualifying_operands);
        if (joinedOperands.length > 0 && !isQuestionEcho(joinedOperands, question)) return joinedOperands;
      }
      if (Array.isArray(record.distinct_items)) {
        const joinedItems = collectDistinctItemTexts(record.distinct_items);
        if (joinedItems.length > 0 && !isQuestionEcho(joinedItems, question)) return joinedItems;
      }
      if (Array.isArray(record.memory_scan)) {
        const scanLines = record.memory_scan
          .filter((entry): entry is string => typeof entry === "string")
          .map((entry) => entry.replace(/^M\d+(?:\s*\([^)]*\))?\s*:\s*/u, "").trim())
          .filter((entry) => entry.length > 0);
        const joinedScan = scanLines.join(" ");
        if (joinedScan.length > 0 && !isQuestionEcho(joinedScan, question)) return joinedScan;
      }
    } catch {
      continue;
    }
  }
  return rawReply;
}
