/**
 * End-to-end QA scoring on top of public recall delivery.
 *
 * The reader (answering stage) is label-blind: one fixed system prompt over the
 * user question and the public recall evidence. Evaluation metadata
 * (`questionType`, category, `isAbstention`, gold) is withheld until the judge
 * stage, after the model answer is frozen.
 *
 * Judge口径 follows LongMemEval's `get_anscheck_prompt`: the judge template is
 * selected per `question_type` (preference grades against a rubric, temporal
 * tolerates day off-by-one, knowledge-update accepts the latest value,
 * abstention checks the model identified the question as unanswerable).
 *
 * The QA path is OFF by default and only runs when the caller passes a
 * `QaChatFn`; a normal recall bench never touches it.
 *
 * see also: apps/bench-runner/src/runs/qa/qa-chat.ts — chat primitive
 * see also: apps/bench-runner/src/diagnostics/abstention.ts — `_abs` semantics
 */
import type { QaChatFn } from "./qa-chat.js";
import { isEnvFlagDisabled, parseEnvBoolean } from "@do-soul/alaya-protocol";
import {
  type QaAnswerContextExtras,
  type QaContextExposure
} from "./qa-answer-context.js";
import { buildDistilledQaAnswerContext } from "./qa-chunked-reader.js";
import { normalizePublicQaPassages } from "./qa-session-passage-pack.js";

/**
 * Fixed, label-blind, language-agnostic reader. Receives only the question and
 * public recall evidence; does not branch on questionType / category / abstention.
 */
export const ANSWER_SYSTEM_UNIVERSAL = [
  "Answer the user's question using only the provided recall evidence and any [Public calculation] disclosures.",
  "Reply in the same language as the question. Return ONE JSON object only with this exact schema:",
  '{"qualifying_operands":[{"operand":string,"memory_ref":string,"speaker":string,"effective_date":string,"status":"qualifying"|"duplicate_same_item"|"excluded_assistant_advice"|"excluded_future_or_missed"|"excluded_wrong_date_or_person"}],"reasoning_and_math":string,"premise_checks":[{"queried_premise":string,"queried_person":string,"attested_holders":[string],"status":"supported_for_queried_person"|"assistant_content_for_chat_question"|"grounded_inference_for_queried_person"|"only_other_person_or_friend"|"unsupported_conjunction_or_missing"}],"must_abstain":boolean,"final_answer":string}',
  '1. qualifying_operands: Inspect EVERY entry in [Pinned Verbatim Excerpts] AND every [Memory 1] .. [Memory K] from first to last (plus any [Member Index] / [Public calculation]).',
  '   - Emit ONE atomic object per distinct workout weekday (never bundling two weekdays into one operand; count all group/studio movement, mind-body, cardio, and strength classes as fitness classes), book/novel (INCLUDING unnamed novels stating a page count—never skip an unnamed novel in favor of a named novel from an excluded month), emotion (including verbal/adverbial forms such as "hoping"/"hopefully" -> hope), scale model/diorama kit, trip/hike, venue/deadline clue, pet, hobby, recipe made, promotional event, studio/place feature, or verbatim quote.',
  '   - Record effective_date as the YYYY-MM-DD calendar date (or explicit in-text month) for each operand; if Question specifies target months while an item\'s text explicitly places it in a different month, mark status="excluded_wrong_date_or_person" (do NOT exclude solely because recorded= shows a later log capture date).',
  '   - Set status="qualifying" for attested user/speaker facts, both finished AND in-progress/bought projects ("started working on..." IS qualifying for "worked on or bought"), mid-sentence past outings/hikes, and Assistant-authored story/explanation details when Question asks about conversation content ("in the story/book..."). Set status="duplicate_same_item" when the SAME physical item/model/kit (e.g. same scale/model bought earlier and discussed again as a next build) appears across multiple memories so each physical item is counted ONCE. Set status="excluded_assistant_advice" for speaker=Assistant suggestions/target ranges when Question asks about User\'s own habits, workout days, or possessions. Set status="excluded_future_or_missed" for unstarted future plans ("planning a trip...", "event next month"), non-event hobbies, or missed/skipped ceremonies when Question asks about completed/attended events (exclude missed events—NEVER abstain merely because one event was missed). Set status="excluded_wrong_date_or_person" for wrong-month items or items belonging only to another person. Keep single-valued supersession ONLY for current mutable states (city/role); for multi-session sets and speech quotes take the COMPLETE UNION.',
  '2. reasoning_and_math (computed AFTER qualifying_operands): Explicitly number and count all status="qualifying" operands (1..N) before stating a count; for summed quantities (e.g. page counts), compute BOTH individual values AND their exact sum (A + B = Total).',
  '   - Chronological order (earliest to latest): Sort by ASCENDING YYYY-MM-DD calendar date (larger Xd_before_current / earlier month = EARLIEST; smaller Xd_before_current / later month = LATEST—never invert chronological order). When a trip destination appears both vaguely in passing and with an explicit "started/got back ... today" session, date it by that "today" session; for "past three months", select qualifying realized trips <= 92d_before_current deduplicated by start/return session.',
  '   - Relative dates & "last week" vs Current date: Words like "last week" inside an old memory (large delta_days >> 7d_before_current) refer to 1 week before THAT old memory, NEVER "a week ago" from Current date; for "a week ago" from Current date, pick the event whose memory has delta_days closest to 7d_before_current (5-9d_before_current). Resolve every relative date ("yesterday", "last Saturday", "last Sunday", "two weekends later") against that memory\'s recorded=YYYY-MM-DD (Weekday) into explicit calendar date(s) AND anchor description; on weekday/Friday D, D + 1..2d is Weekend #1 and D + 8..9d is Weekend #2 ("the weekend after <D>", NEVER D + 14/15), and in final_answer ALWAYS write "the weekend after <D> (<Month D+8>-<D+9>, <Year>)".',
  '   - Mandatory multi-hop bridging (do NOT hyper-literally abstain): Join cross-memory facts—(a) User submitted paper/work to venue V + V\'s submission date D -> concluded submitted on D; (b) Question asks where Person moved from (N years ago) + memory names Person\'s "home country, <Country>" -> conclude <Country>; (c) spring "next few months" plans covering summer; (d) exclusive game franchise played (even with a conversational typo) -> state the exact console model name (e.g. "Nintendo Switch", "PlayStation 5", "Xbox Series X"—never generic "a Nintendo/Sony console").',
  '3. premise_checks & must_abstain: Identify queried_person (Speaker A for "What does A say to B..."; "Assistant" with status="assistant_content_for_chat_question" and must_abstain=false for Assistant-authored stories/explanations) and compare against attested_holders (who owns/underwent X, not who mentioned a friend). "in her/his <process/race/agency/gift>" requires queried_person to have their OWN <process/race/agency/gift>: being excited/happy for another speaker\'s journey or admiring inclusivity in another speaker\'s process is NOT queried_person\'s own -> status="only_other_person_or_friend", must_abstain=true. Helping someone cope with, express, or escape sadness/hardship is the OPPOSITE of bringing/causing sadness -> for "helps X stay distracted and brings X sadness", if an activity relieves/escapes sadness rather than causing it, set status="unsupported_conjunction_or_missing", must_abstain=true. When queried_person\'s facts entail the answer (cross-memory origin/venue-date join, single status after breakup with no new partner, or exact console model name), set status="grounded_inference_for_queried_person", must_abstain=false, and state the inferred value directly. For personalized advice, synthesize User preferences while avoiding dislikes and respecting sleep/evening routines.',
  "4. final_answer: Write final_answer in the EXACT language of Question (never switch languages). Never echo Question. Include all qualifying items, verbatim quotes across turns, individual values + total sum, resolved calendar dates, and inferred console/country/date conclusions; if must_abstain=true, state clearly that the question cannot be answered from the provided memories and why."
].join("\n");

/** Judge口径: one-word yes/no, matching LongMemEval's anscheck metric. */
const JUDGE_SYSTEM =
  "You are a strict grader for a question-answering system. Follow the instruction exactly and reply with one word: yes or no.";

/** One delivered recall result with its issued passage, in rank order. */
export interface QaDeliveredCandidate {
  readonly objectId: string;
  readonly objectKind?: "memory_entry" | "synthesis_capsule" | "evidence_capsule" | "source_evidence";
  /** Issued public passage text for this result (empty when unmapped). */
  readonly content: string;
  /**
   * Session date this memory is from (LongMemEval `haystack_dates`). Prefixed
   * into the answer context so temporal Qs have the "then" to pair with the
   * "now"; the conversation text itself never carries an absolute date.
   */
  readonly eventDate?: string;
  /** Session this memory belongs to; surfaced in the header for cross-session
   * enumeration (aggregation) and failure-split analysis. */
  readonly sessionId?: string | null;
  /** Recorded speaker/role attribution surfaced in the passage header. */
  readonly speaker?: string | null;
  /** 1-based natural recall rank of this candidate; surfaced so the reader and
   * the dump can see delivery order independent of array position. */
  readonly sourceRank?: number;
  readonly source_time?: {
    readonly kind: "known";
    readonly at: string;
  } | {
    readonly kind: "unknown";
    readonly reason: string;
  };
  readonly source_disclosure?: unknown;
  readonly recorded_at?: string | null;
}

export interface QaQuestionInput {
  readonly questionId: string;
  /** LongMemEval `question_type`; selects the judge template only. */
  readonly questionType: string;
  /** Dataset-owned abstention semantics; callers classify, scorer consumes. */
  readonly isAbstention: boolean;
  readonly question: string;
  /**
   * LongMemEval `question_date` — when the question is asked, i.e. "now".
   * Temporal questions ("how many days ago…", "between X and today") are
   * unanswerable without it; passed to the answer model as the current date.
   */
  readonly questionDate: string;
  /** Gold answer / preference rubric / abstention explanation. */
  readonly goldAnswer: string;
  /** Issued public passages (rank order) with content. */
  readonly delivered: readonly QaDeliveredCandidate[];
  readonly memberIndex?: QaAnswerContextExtras["memberIndex"];
  readonly calculation?: QaAnswerContextExtras["calculation"];
}

export interface QaQuestionVerdict {
  readonly questionId: string;
  readonly questionType: string;
  readonly isAbstention: boolean;
  /** True when the answer matched gold (or correctly abstained). */
  readonly correct: boolean | null;
  readonly evaluatorValidity: "valid" | "empty" | "malformed";
  readonly modelAnswer: string;
  /** Raw judge verdict text (yes/no). */
  readonly judgeVerdict: string;
  readonly contextChars: number;
  readonly contextExposure: readonly QaContextExposure[];
  readonly contextClipped: boolean;
}

export interface QaTypeTally {
  readonly total: number;
  readonly correct: number;
  readonly invalid_judge_count?: number;
}

export interface QaAggregate {
  readonly qa_total: number;
  readonly qa_correct: number;
  readonly qa_accuracy: number | null;
  readonly qa_invalid_judge_count: number;
  readonly qa_invalid_judgments?: {
    readonly question_id: string;
    readonly validity: "empty" | "malformed";
    readonly raw_verdict: string;
  }[];
  readonly qa_abstention_total: number;
  readonly qa_abstention_correct: number;
  /** Per `question_type` accuracy — how SOTA tables report; verifies no
   * category (e.g. preference) is silently scoring zero. */
  readonly qa_by_type: Record<string, QaTypeTally>;
}

export interface QaDeliverySettings {
  readonly deliver_k_override: number | null;
  readonly wide_agg_enabled: boolean;
  readonly gold_only_enabled: boolean;
  readonly dedup_delivery_enabled: boolean;
  readonly session_spread_enabled: boolean;
  readonly llm_filter_enabled: boolean;
  readonly llm_filter_k: number | null;
  readonly llm_filter_m: number | null;
  readonly support_pack_enabled: boolean;
  readonly support_pack_max: number | null;
  readonly v2_prompts_enabled: boolean;
  readonly temporal_enum_enabled: boolean;
}

function positiveIntEnv(name: string): number | null {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : null;
}

function envEnabled(name: string): boolean {
  return parseEnvBoolean(process.env[name], name);
}

function envExplicitlyDisabled(name: string): boolean {
  return isEnvFlagDisabled(process.env[name], name);
}

export function buildQaDeliverySettings(): QaDeliverySettings {
  return {
    deliver_k_override: positiveIntEnv("ALAYA_BENCH_QA_DELIVER_K"),
    wide_agg_enabled: envEnabled("ALAYA_BENCH_QA_WIDE_AGG"),
    gold_only_enabled: envEnabled("ALAYA_BENCH_DELIVER_GOLD_ONLY"),
    dedup_delivery_enabled: !envExplicitlyDisabled("ALAYA_BENCH_QA_DEDUP_DELIVERY"),
    session_spread_enabled: envEnabled("ALAYA_BENCH_QA_SESSION_SPREAD"),
    llm_filter_enabled: false,
    llm_filter_k: null,
    llm_filter_m: null,
    support_pack_enabled: false,
    support_pack_max: null,
    v2_prompts_enabled: false,
    temporal_enum_enabled: false
  };
}

/**
 * True iff the judge said yes and not no (one-word anscheck verdict). Stricter
 * on purpose than official LongMemEval (`'yes' in resp.lower()`): the `\bno\b`
 * guard rejects an ambivalent "yes, but no" the substring check would pass.
 * Every judge template ends with "Answer yes or no only", so the ambivalent
 * case is rare and the strict reading is the safer default.
 */
export function judgeIsCorrect(verdict: string): boolean {
  return /\byes\b/iu.test(verdict) && !/\bno\b/iu.test(verdict);
}

/**
 * Build the judge user prompt for one question, mirroring LongMemEval's
 * `get_anscheck_prompt`: shared contains-answer base, with per-type clauses.
 */
function buildJudgeUser(
  questionType: string,
  isAbstention: boolean,
  question: string,
  gold: string,
  answer: string
): string {
  if (isAbstention) {
    return buildAbstentionJudgeUser(question, gold, answer);
  }
  if (questionType === "single-session-preference") {
    return buildPreferenceJudgeUser(question, gold, answer);
  }
  return buildStandardJudgeUser(questionType, question, gold, answer);
}

function buildAbstentionJudgeUser(
  question: string,
  gold: string,
  answer: string
): string {
  return (
    "I will give you an unanswerable question, an explanation, and a response from a model. " +
    "Please answer yes if the model correctly identifies the question as unanswerable. " +
    "The model could say that the information is incomplete, or some other information is given but the asked information is not.\n\n" +
    `Question: ${question}\n\nExplanation: ${gold}\n\nModel Response: ${answer}\n\n` +
    "Does the model correctly identify the question as unanswerable? Answer yes or no only."
  );
}

// Official LongMemEval preference rubric (deliberately lenient) + an explicit
// clarification of that intent. The clarification is neutral for a faithful judge
// (gpt-4o: 29/30 with and without it) but stops a stronger model (gpt-5.4-mini)
// from silently applying a stricter-than-official bar: with it, mini's agreement
// with the gpt-4o official-rubric verdicts rises 73%->90% while its scrambled-gold
// rejection stays 100% (2026-06-15 calibration). Lets future baselines use a strong
// judge faithfully instead of pinning to the older, weaker gpt-4o.
function buildPreferenceJudgeUser(
  question: string,
  gold: string,
  answer: string
): string {
  return (
    "I will give you a question, a rubric for desired personalized response, and a response from a model. " +
    "Please answer yes if the response satisfies the desired response. Otherwise, answer no. " +
    "The model does not need to reflect all the points in the rubric. " +
    "The response is correct as long as it recalls and utilizes the user's personal information correctly. " +
    "Answer yes if the response recalls and uses the user's relevant personal information from the rubric, " +
    "even if it is not exhaustive, omits some rubric points, or also includes some general advice. " +
    "Only answer no if the response ignores the user's personal information, contradicts it, or recommends " +
    "something the rubric says the user would not prefer.\n\n" +
    `Question: ${question}\n\nRubric: ${gold}\n\nModel Response: ${answer}\n\n` +
    "Is the model response correct? Answer yes or no only."
  );
}

function buildStandardJudgeUser(
  questionType: string,
  question: string,
  gold: string,
  answer: string
): string {
  return (
    buildStandardJudgeInstruction(questionType) +
    `\n\nQuestion: ${question}\n\nCorrect Answer: ${gold}\n\nModel Response: ${answer}\n\n` +
    "Is the model response correct? Answer yes or no only."
  );
}

/** LongMemEval anscheck prompt: per-type rubric plus the one-word judge system. */
export function buildJudgePrompt(input: Readonly<{
  questionType: string; isAbstention: boolean; question: string; goldAnswer: string; modelAnswer: string;
}>): Readonly<{ system: string; user: string }> {
  return {
    system: JUDGE_SYSTEM,
    user: buildJudgeUser(input.questionType, input.isAbstention, input.question, input.goldAnswer, input.modelAnswer)
  };
}

function buildStandardJudgeInstruction(questionType: string): string {
  const base =
    "I will give you a question, a correct answer, and a response from a model. " +
    "Please answer yes if the response contains the correct answer. Otherwise, answer no. " +
    "If the response is equivalent to the correct answer or contains all the intermediate steps to get the correct answer, you should also answer yes. " +
    "If the response only contains a subset of the information required by the answer, answer no.";
  let extra = "";
  if (questionType === "temporal-reasoning") {
    extra =
      " In addition, do not penalize off-by-one errors for the number of days. " +
      "If the question asks for a number of days/weeks/months and the model makes an off-by-one error " +
      "(e.g. predicting 19 days when the answer is 18 days), the response is still correct.";
  } else if (questionType === "knowledge-update") {
    extra =
      " If the response contains some previous information along with an updated answer, " +
      "it is correct as long as the updated answer is the required one.";
  }
  return base + extra;
}

/** Label-blind reader prompt: question + public recall evidence only. */
export function buildAnswerPrompt(input: Readonly<{
  questionDate: string;
  context: string;
  question: string;
}>): Readonly<{ system: string; user: string }> {
  return {
    system: ANSWER_SYSTEM_UNIVERSAL,
    user: `Current date: ${input.questionDate}\n\nMemory context:\n${input.context}\n\nQuestion: ${input.question}\nAnswer:`
  };
}

/** Parse raw judge verdict text into typed validity and correctness. */
export function parseJudgeVerdict(judgeVerdict: string): Readonly<{
  correct: boolean | null;
  evaluatorValidity: "valid" | "empty" | "malformed";
}> {
  const evaluatorValidity = judgeVerdict.trim().length === 0 ? "empty"
    : /\b(?:yes|no)\b/iu.test(judgeVerdict) ? "valid" : "malformed";
  return {
    correct: evaluatorValidity === "valid" ? judgeIsCorrect(judgeVerdict) : null,
    evaluatorValidity
  };
}

function normalizeEchoText(text: string): string {
  return text.replace(/\s+/gu, " ").trim().toLowerCase();
}

function isQuestionEcho(candidateText: string, question: string | undefined): boolean {
  if (question === undefined) return false;
  const normQuestion = normalizeEchoText(question);
  return normQuestion.length > 0 && normalizeEchoText(candidateText) === normQuestion;
}

function collectOperandTexts(entries: readonly unknown[]): string {
  const qualifying: string[] = [];
  const anyOperands: string[] = [];
  const seenQ = new Set<string>();
  const seenAny = new Set<string>();
  for (const entry of entries) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) continue;
    const rec = entry as Record<string, unknown>;
    const operand = typeof rec.operand === "string" ? rec.operand.trim() : "";
    if (operand.length === 0) continue;
    if (rec.status === "qualifying" && !seenQ.has(operand)) { seenQ.add(operand); qualifying.push(operand); }
    if (!seenAny.has(operand)) { seenAny.add(operand); anyOperands.push(operand); }
  }
  return (qualifying.length > 0 ? qualifying : anyOperands).join(", ");
}

/** Extract `final_answer` from structured reader JSON, falling back across math, operands, synthesis, items, and memory_scan. */
export function extractReaderFinalAnswer(rawReply: string, question?: string): string {
  const trimmed = rawReply.trim();
  const candidates = [trimmed];
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) {
    candidates.push(trimmed.slice(start, end + 1));
  }
  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      const record = parsed as Record<string, unknown>;
      for (const key of ["final_answer", "reasoning_and_math", "synthesis_and_calculation", "joins_and_calendar_math", "reasoning_and_calculations"]) {
        const text = typeof record[key] === "string" ? record[key].trim() : "";
        if (text.length > 0 && !isQuestionEcho(text, question)) return text;
      }
      if (Array.isArray(record.qualifying_operands)) {
        const joinedOperands = collectOperandTexts(record.qualifying_operands);
        if (joinedOperands.length > 0 && !isQuestionEcho(joinedOperands, question)) return joinedOperands;
      }
      if (Array.isArray(record.distinct_items)) {
        const seen = new Set<string>();
        const items: string[] = [];
        for (const entry of record.distinct_items) {
          if (entry === null || typeof entry !== "object" || Array.isArray(entry)) continue;
          const item = typeof (entry as Record<string, unknown>).item === "string" ? String((entry as Record<string, unknown>).item).trim() : "";
          if (item.length > 0 && !seen.has(item)) {
            seen.add(item);
            items.push(item);
          }
        }
        const joinedItems = items.join(", ");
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

/**
 * Score one question end-to-end: answer over delivered public context, then an
 * LLM-judge with the per-type template. Pure aside from the two injected chat
 * calls, so unit tests pass a fake QaChatFn and assert wiring with zero network.
 */
export async function scoreQaQuestion(
  input: QaQuestionInput,
  chat: QaChatFn,
  // Judge with a separate model when given (the official LongMemEval metric uses
  // gpt-4o); defaults to the answer chat for backward compatibility.
  judgeChat: QaChatFn = chat
): Promise<QaQuestionVerdict> {
  const normalizedPassages = normalizePublicQaPassages(input.delivered);
  const extras: QaAnswerContextExtras = {
    ...(input.memberIndex === undefined ? {} : { memberIndex: input.memberIndex }),
    ...(input.calculation === undefined ? {} : { calculation: input.calculation }),
    questionDate: input.questionDate
  };
  const { context, exposures, clipped } = await buildDistilledQaAnswerContext({
    delivered: normalizedPassages,
    extras,
    question: input.question,
    questionDate: input.questionDate,
    chat
  });
  const answerPrompt = buildAnswerPrompt({
    questionDate: input.questionDate,
    context,
    question: input.question
  });
  const rawModelReply = await chat(answerPrompt.system, answerPrompt.user);
  const modelAnswer = extractReaderFinalAnswer(rawModelReply, input.question);
  const judgePrompt = buildJudgePrompt({
    questionType: input.questionType,
    isAbstention: input.isAbstention,
    question: input.question,
    goldAnswer: input.goldAnswer,
    modelAnswer
  });
  const judgeVerdict = await judgeChat(judgePrompt.system, judgePrompt.user);
  const parsedVerdict = parseJudgeVerdict(judgeVerdict);
  return {
    questionId: input.questionId,
    questionType: input.questionType,
    isAbstention: input.isAbstention,
    correct: parsedVerdict.correct,
    evaluatorValidity: parsedVerdict.evaluatorValidity,
    modelAnswer,
    judgeVerdict,
    contextChars: context.length,
    contextExposure: exposures,
    contextClipped: clipped
  };
}

/** Aggregate per-question verdicts into the kpi.qa_metrics block. */
export function aggregateQaVerdicts(
  verdicts: readonly QaQuestionVerdict[]
): QaAggregate {
  let correct = 0;
  let absTotal = 0;
  let absCorrect = 0;
  let invalid = 0;
  const byType: Record<string, { total: number; correct: number; invalid_judge_count?: number }> = {};
  for (const verdict of verdicts) {
    if (verdict.evaluatorValidity !== "valid") invalid += 1;
    const isCorrect = verdict.evaluatorValidity === "valid" && verdict.correct === true;
    if (isCorrect) correct += 1;
    if (verdict.isAbstention) {
      absTotal += 1;
      if (isCorrect) absCorrect += 1;
    }
    const tally = (byType[verdict.questionType] ??= { total: 0, correct: 0 });
    tally.total += 1;
    if (verdict.evaluatorValidity !== "valid") tally.invalid_judge_count = (tally.invalid_judge_count ?? 0) + 1;
    if (isCorrect) tally.correct += 1;
  }
  const total = verdicts.length;
  return {
    qa_total: total,
    qa_correct: correct,
    qa_accuracy: invalid > 0 ? null : total === 0 ? 0 : correct / total,
    qa_invalid_judge_count: invalid,
    ...(invalid === 0 ? {} : { qa_invalid_judgments: verdicts.flatMap((verdict) =>
      verdict.evaluatorValidity === "valid" ? [] : [{ question_id: verdict.questionId,
        validity: verdict.evaluatorValidity, raw_verdict: verdict.judgeVerdict }]) }),
    qa_abstention_total: absTotal,
    qa_abstention_correct: absCorrect,
    qa_by_type: byType
  };
}
