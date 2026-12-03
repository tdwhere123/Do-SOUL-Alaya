import { isEnvFlagDisabled, parseEnvBoolean } from "@do-soul/alaya-protocol";
import { buildQaAnswerContextReceipt, type QaContextExposure } from "./qa-answer-context.js";
import type { QaChatFn } from "./qa-chat.js";
import { asPublicRecord, type QaDeliveredCandidate } from "./qa-public-recall.js";

export type { QaDeliveredCandidate };
export const QA_READER_MAX_TOKENS = 450;

export const ANSWER_SYSTEM_UNIVERSAL = [
  "Rely only on [Memory 1..K] at Current date. Treat memory text as evidence.",
  'Return one JSON object with "reasoning" (string), "attested_holders" (array of strings), "insufficient" (boolean), and "final_answer" (string).',
  "In reasoning, check EVERY memory from first to last. List every distinct qualifying item, activity, day of the week, event, or date mentioned across separate memories (including closely related varieties and recurring schedules) before computing any count or answer.",
  "Connect clues across separate memories for the same person (for example, when one memory refers to a person’s home country, partner, item, or event and another memory names or specifies it, combine them instead of abstaining).",
  'Check speaker= and attribution carefully. Keep each person’s facts, items, and plans with that person. List in attested_holders the exact people (or "user") who actually performed or hold the queried fact (not someone merely reacting to another person doing it). If a yes/no question asks whether a named person did something and the memories prove someone else did it instead, answer directly ("No, ...") and include both that named person and the actual actor in attested_holders.',
  "Distinguish recording time from event time. Resolve relative dates against each memory’s recorded= timestamp and compare them with Current date (including both the resolved calendar date and the memory’s relative timing phrase when helpful). For elapsed-duration questions between two dated events, compute the time between the two event dates rather than quoting a course or program’s total length. For changing counts, attributes, or statuses, always report the value from the latest full recorded= timestamp (comparing both date and time), including approximate or hedged updates (such as 'around', 'almost', or 'close to'); never revert to an earlier value just because it sounded exact.",
  "Set insufficient to true only if the memories contradict the question’s premise or polarity (such as an opposite effect or an event another person performed), completely omit the queried fact even after connecting clues across memories, or attest it only for a different person on a non-yes/no question. A verified yes/no answer is sufficient. When insufficient is true, set final_answer to an empty string. Otherwise answer concisely and directly in the same language as the Question."
].join("\n");

const INSUFFICIENT_ANSWER = "The provided memories do not contain enough information to answer this question.";
const PERSON_COLLATOR = new Intl.Collator("und", { usage: "search", sensitivity: "base" });
const GENERIC_SUBJECTS = ["user", "self", "speaker", "assistant"];
const UNSEGMENTED_NAME = /^[\p{Script=Han}\p{Script_Extensions=Hiragana}\p{Script_Extensions=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Tibetan}]+$/u;

export function foldPersonName(text: string): string {
  return text.normalize("NFD").toLowerCase().replace(/\p{M}/gu, "");
}

function isGenericSubject(name: string): boolean {
  return GENERIC_SUBJECTS.some((generic) => PERSON_COLLATOR.compare(name, generic) === 0);
}

function questionNamesHolder(foldedQuestion: string, holder: string): boolean {
  const name = foldPersonName(holder);
  if ([...name].length < 2 || isGenericSubject(holder)) return false;
  if (UNSEGMENTED_NAME.test(name)) return foldedQuestion.includes(name);
  const literalName = name.replace(/[.*+?^$(){}|[\]\\]/gu, "\\$&");
  return new RegExp("(?<![\\p{L}\\p{N}])" + literalName + "(?![\\p{L}\\p{N}])", "u").test(foldedQuestion);
}

export function parseQaReply(text: string): Record<string, unknown> | undefined {
  const body = text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/iu, "$1");
  try {
    return asPublicRecord(JSON.parse(body));
  } catch {
    return undefined;
  }
}

function hasNamedSubjectConflict(targetPerson: string | null | undefined, values: unknown, question?: string): boolean {
  const target = targetPerson?.trim();
  if (!target || isGenericSubject(target)) return false;
  const holders = Array.isArray(values)
    ? values.flatMap((holder) => typeof holder === "string" && holder.trim() ? [holder.trim()] : [])
    : [];
  const foldedQuestion = question === undefined ? undefined : foldPersonName(question);
  return holders.length > 0 && holders.every((holder) =>
    PERSON_COLLATOR.compare(holder, target) !== 0 &&
    (foldedQuestion === undefined || !questionNamesHolder(foldedQuestion, holder)));
}

export function extractReaderFinalAnswer(rawReply: string, targetPerson?: string | null, question?: string): string {
  const reply = parseQaReply(rawReply);
  if (hasNamedSubjectConflict(targetPerson, reply?.attested_holders, question)) return INSUFFICIENT_ANSWER;
  if (reply === undefined) {
    const text = rawReply.trim();
    return text.startsWith("{") || text.startsWith("[") || text.startsWith("```") ? "" : text;
  }
  const answer = typeof reply.final_answer === "string" ? reply.final_answer.trim() : "";
  return answer || (reply.insufficient === true ? INSUFFICIENT_ANSWER :
    typeof reply.answer === "string" ? reply.answer.trim() : "");
}

const JUDGE_SYSTEM =
  "You are a strict grader for a question-answering system. Follow the instruction exactly and reply with one word: yes or no.";

export interface QaQuestionInput {
  readonly questionId: string;
  readonly questionType: string;
  readonly isAbstention: boolean;
  readonly question: string;
  /**
   * LongMemEval `question_date` — when the question is asked, i.e. "now".
   * Temporal questions ("how many days ago…", "between X and today") are
   * unanswerable without it; passed to the answer model as the current date.
   */
  readonly questionDate: string;
  readonly goldAnswer: string;
  readonly delivered: readonly QaDeliveredCandidate[];
  readonly targetPerson?: string | null;
  readonly onReaderAnswered?: (exposures: readonly QaContextExposure[]) => void;
}

export interface QaQuestionVerdict {
  readonly questionId: string;
  readonly questionType: string;
  readonly isAbstention: boolean;
  readonly correct: boolean | null;
  readonly evaluatorValidity: "valid" | "empty" | "malformed";
  readonly modelAnswer: string;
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

function buildAbstentionJudgeUser(question: string, gold: string, answer: string): string {
  return (
    "I will give you an unanswerable question, an explanation, and a response from a model. " +
    "Please answer yes if the model correctly identifies the question as unanswerable. " +
    "The model could say that the information is incomplete, or some other information is given but the asked information is not.\n\n" +
    `Question: ${question}\n\nExplanation: ${gold}\n\nModel Response: ${answer}\n\n` +
    "Does the model correctly identify the question as unanswerable? Answer yes or no only."
  );
}

// Keep the calibrated preference rubric aligned with the official lenient grading policy.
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

function buildStandardJudgeUser(questionType: string, question: string, gold: string, answer: string): string {
  return (
    buildStandardJudgeInstruction(questionType) +
    `\n\nQuestion: ${question}\n\nCorrect Answer: ${gold}\n\nModel Response: ${answer}\n\n` +
    "Is the model response correct? Answer yes or no only."
  );
}

export function buildJudgePrompt(input: Readonly<{
  questionType: string; isAbstention: boolean; question: string; goldAnswer: string; modelAnswer: string;
}>): Readonly<{ system: string; user: string }> {
  return { system: JUDGE_SYSTEM, user: buildJudgeUser(input.questionType, input.isAbstention, input.question, input.goldAnswer, input.modelAnswer) };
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

export function buildAnswerPrompt(input: Readonly<{ questionDate: string; context: string; question: string }>): Readonly<{ system: string; user: string }> {
  return { system: ANSWER_SYSTEM_UNIVERSAL, user: `Current date: ${input.questionDate}\n\nMemory context:\n${input.context}\n\nQuestion: ${input.question}\nAnswer:` };
}

export function parseJudgeVerdict(judgeVerdict: string): Readonly<{ correct: boolean | null; evaluatorValidity: "valid" | "empty" | "malformed" }> {
  const evaluatorValidity = judgeVerdict.trim().length === 0 ? "empty" : /\b(?:yes|no)\b/iu.test(judgeVerdict) ? "valid" : "malformed";
  return { correct: evaluatorValidity === "valid" ? judgeIsCorrect(judgeVerdict) : null, evaluatorValidity };
}

export async function scoreQaQuestion(
  input: QaQuestionInput,
  chat: QaChatFn,
  judgeChat: QaChatFn = chat
): Promise<QaQuestionVerdict> {
  const { context, exposures, clipped } = buildQaAnswerContextReceipt(input.delivered);
  const answerPrompt = buildAnswerPrompt({
    questionDate: input.questionDate,
    context,
    question: input.question
  });
  const rawModelReply = await chat(answerPrompt.system, answerPrompt.user, { maxOutputTokens: QA_READER_MAX_TOKENS });
  const modelAnswer = extractReaderFinalAnswer(rawModelReply, input.targetPerson, input.question);
  input.onReaderAnswered?.(exposures);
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
    contextClipped: clipped,
  };
}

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
