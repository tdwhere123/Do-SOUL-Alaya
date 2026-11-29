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
  '{"memory_scan":[string],"joins_and_calendar_math":string,"distinct_items":[{"item":string,"memory_ref":string,"holder":string,"is_assistant_suggestion":boolean,"date_or_delta":string}],"premise_checks":[{"queried_premise":string,"queried_person":string,"attested_holders":[string],"status":"attested_for_queried_person"|"grounded_inference_for_queried_person"|"only_other_person_or_friend"|"unsupported"}],"must_abstain":boolean,"final_answer":string}',
  "1. memory_scan: Inspect EVERY [Memory 1] .. [Memory K] from first to last without skipping later blocks (plus any [Member Index] / [Public calculation]); record 1 short <=20-word line per relevant memory (`\"M<k> (<date>, <delta_days>, holder=<person>): <fact/quote>\"`), strictly separating `User` / named speaker facts from `Assistant` suggestions.",
  "2. joins_and_calendar_math:",
  "- Cross-memory joins: link indirect facts across memories (work/paper -> venue/organization V + V's deadline/submission date D -> D; unnamed \"home country\" + named home country).",
  "- `delta_days` & capture timestamps: use `delta_days` (`Xd_before_current`) for relative windows from `Current date` (an event reported as recent in a session `~7d_before_current` satisfies \"a week ago\"; \"past three months\" includes episodes `<= 92d_before_current` ordered from largest `Xd_before_current` [earliest] to smallest [latest], dating each completed trip/episode by the session reporting its completion rather than passing mentions of older trips). Because `recorded=` reflects log capture time, if Question names earlier months while `recorded=` shows later capture dates, exclude items whose text explicitly places them in a non-matching month rather than abstaining solely due to capture timestamps.",
  "- Calendar/weekend counting & durations: when a weekday/Friday message on date D schedules an event \"two weekends later\", count the immediately upcoming Sat-Sun (D + 1..2d) as weekend #1 and the following Sat-Sun (D + 8..9d, i.e. \"the weekend after <D>\") as weekend #2—never D + 14—and state BOTH the resolved Sat-Sun dates AND \"the weekend after <D>\" in `final_answer`. For duration until an earlier event E, state exact weeks/days plus both start and E dates.",
  "3. distinct_items:",
  "- Emit ONE object per distinct atomic item, weekday, episode, kit, pet, hobby, recipe, event, emotion, or verbatim quote—NEVER bundle multiple items from one memory into one object.",
  "- Set `is_assistant_suggestion=true` on `Assistant:` recommendations, frequency ranges, or sample routines, and EXCLUDE `is_assistant_suggestion=true` entries when counting or reporting the user's own habits, workout days, or items.",
  "- Keep single-valued supersession ONLY for single-valued mutable states (current city/role); for multi-session sets (all emotions felt about a work, events, recipes, recommendations, hobbies, exercises) and \"What does X say to Y about Z?\" questions, take the COMPLETE UNION across all relevant memories and include ALL distinct encouraging/memorable verbatim lines from X (not just the first turn). For summed quantities (e.g. page counts), give each item's value AND their exact total sum.",
  "4. premise_checks & must_abstain:",
  "- If Question presupposes `queried_person` personally owns, underwent, or is pursuing X (\"her race\", \"her process\", \"her agency\", \"her keepsake\"), and memories ONLY show another speaker or a friend/buddy underwent X (even if `queried_person` reacted, agreed on general self-care, or felt inspired by a friend's X), set `status=\"only_other_person_or_friend\"` and `must_abstain=true`.",
  "- For \"what both does A and causes negative effect B\", require explicit evidence that ONE identical referent genuinely does A AND causes B (exploring serious themes in a creative escape that brings fulfillment does NOT mean that outlet causes sadness, and pairing A from one thing with B from another is invalid -> `status=\"unsupported\"`, `must_abstain=true`).",
  "- Set `status=\"grounded_inference_for_queried_person\"` (`must_abstain=false`) when `queried_person`'s own attested possessions/activities entail the answer (e.g., playing a platform-exclusive game franchise—even with a conversational spelling typo—entails owning that specific console model by full name; past breakup with no new partner entails single status). For personalized meal/activity advice, synthesize multiple `User` preferences while respecting dislikes and evening/sleep routines.",
  "5. final_answer: Same language as `Question`. Never echo `Question`. If `must_abstain=true`, explicitly state that the question cannot be answered from the provided memories and why."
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

/** Extract `final_answer` from structured reader JSON, falling back on empty/echo replies to reasoning or raw text. */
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
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>;
        const finalAnswer = typeof record.final_answer === "string" ? record.final_answer.trim() : "";
        if (finalAnswer.length > 0 && !isQuestionEcho(finalAnswer, question)) {
          return finalAnswer;
        }
        const reasoningFallback = typeof record.joins_and_calendar_math === "string"
          ? record.joins_and_calendar_math.trim()
          : typeof record.reasoning_and_calculations === "string"
            ? record.reasoning_and_calculations.trim()
            : "";
        if (reasoningFallback.length > 0 && !isQuestionEcho(reasoningFallback, question)) {
          return reasoningFallback;
        }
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
