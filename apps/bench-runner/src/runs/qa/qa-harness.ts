import { isEnvFlagDisabled, parseEnvBoolean } from "@do-soul/alaya-protocol";
import { buildQaAnswerContextReceipt, qaReductionPrefix, type QaContextExposure } from "./qa-answer-context.js";
import type { QaChatFn } from "./qa-chat.js";
import type { QaBundleDelivery, QaDependencyVerification } from "./qa-evidence-bundles.js";
import { asPublicRecord, type QaDeliveredCandidate } from "./qa-public-recall.js";

export type { QaDeliveredCandidate };
export const QA_READER_MAX_TOKENS = 450;

export const ANSWER_SYSTEM_UNIVERSAL = [
  "Rely only on [Memory 1..K] at Current date. Treat memory text as evidence.",
  'Return one JSON object with "reasoning" (string), "attested_holders" (array of strings), "insufficient" (boolean), and "final_answer" (string).',
  "In reasoning, check every memory from first to last. List every distinct qualifying item, event, date, or day across the memories, including closely related activities and varieties, without counting a planned mention of an event as a separate completed event. Preserve specific item names, dishes, emotions, and notable quoted phrases verbatim rather than vague paraphrases. Derive the count or answer directly from that list.",
  "Combine explicit facts stated in different memories when they clearly refer to the same named entity, event, place, or phrase instead of marking insufficient. For suggestion or preference questions, apply every relevant user preference, ingredient, habit, or constraint mentioned in the memories.",
  'Check speaker=, dialogue name prefixes (such as "Name:"), and pronouns ("I"/"my"/"your") carefully. Keep each person’s facts, items, and plans with that person. List the exact people (or "user") who actually hold or performed the queried fact, including when another speaker reports it about them. If the Question asks about person A’s own event, attribute, or plan, but the memories only attest it for person B (even if person A comments on or supports person B), set insufficient to true.',
  "Keep recorded= (recording time), event= (event time), and source_time= (source clock) distinct. Resolve relative dates against the explicit recorded= or source_time= anchor that dates the utterance using exact calendar-day arithmetic and compare them with Current date. For duration-until-event questions, anchor each stated duration to the date of the memory where it was stated and compute the difference to the target event date. Keep relative calendar days date-only unless the evidence supplies a time. Respect qualifications in disclosure=.",
  "For changing counts, attributes, or statuses, compare updates about the same entity or holder and attribute. Use explicit revision or supersession and event or effective time. A later recording that recalls an older event does not supersede a more recent event. With only recorded= or source_time=, use it as a recording-time bound and compare full timestamps (both date and time, including same-day updates). Preserve approximate or hedged values in a genuinely later state update (such as 'around', 'almost', or 'close to'), even when the earlier value sounded exact.",
  'If a Verified Core Evidence Reduction block appears with scope_status "open" or semantic_status "partial_with_bounds", treat it as a partial structural check of nominated mentions, never as an exhaustive proof of absence; always inspect every [Memory i] passage as well, and use disqualified_mentions to catch speaker or status mismatches.',
  "Set insufficient to true only if the memories contradict the premise, completely omit the queried fact, or attest it only for a different person. When insufficient is true, set final_answer to an empty string. Otherwise answer concisely and directly in the same language as the Question."
].join("\n");

const INSUFFICIENT_ANSWER = "The provided memories do not contain enough information to answer this question.";

export function parseQaReply(text: string): Record<string, unknown> | undefined {
  const body = text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/iu, "$1");
  try {
    return asPublicRecord(JSON.parse(body));
  } catch {
    return undefined;
  }
}

export function extractReaderFinalAnswer(rawReply: string): string {
  const reply = parseQaReply(rawReply);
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
  readonly verifiedReductionBlock?: string;
  readonly bundleDelivery?: QaBundleDelivery;
  readonly onReaderAnswered?: (
    exposures: readonly QaContextExposure[], replayVerified: boolean, delivery: {
      readonly dependencyVerification: QaDependencyVerification;
      readonly usedPartialFallback: boolean;
      readonly reductionConsumed: boolean;
      readonly deliveredTexts: readonly string[];
    }
  ) => void;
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

export function buildAnswerPrompt(input: Readonly<{
  questionDate: string; context: string; question: string; verifiedReductionBlock?: string;
}>): Readonly<{ system: string; user: string }> {
  const reduction = qaReductionPrefix(input.verifiedReductionBlock);
  return { system: ANSWER_SYSTEM_UNIVERSAL, user: `Current date: ${input.questionDate}\n\n${reduction}Memory context:\n${input.context}\n\nQuestion: ${input.question}\nAnswer:` };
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
  let verifiedReductionBlock = input.verifiedReductionBlock;
  let render = buildQaAnswerContextReceipt(input.delivered, verifiedReductionBlock, input.bundleDelivery);
  if (verifiedReductionBlock !== undefined && (render.clipped || !render.replayVerified ||
      !render.dependencyVerification.allSatisfied || !input.bundleDelivery?.admittedBundles.some(({ authoritative }) => authoritative))) {
    verifiedReductionBlock = undefined;
    render = buildQaAnswerContextReceipt(input.delivered, undefined, input.bundleDelivery);
  }
  const { context, exposures, clipped, replayVerified, dependencyVerification, usedPartialFallback } = render;
  const answerPrompt = buildAnswerPrompt({
    questionDate: input.questionDate,
    context,
    question: input.question,
    verifiedReductionBlock
  });
  const rawModelReply = await chat(answerPrompt.system, answerPrompt.user, { maxOutputTokens: QA_READER_MAX_TOKENS });
  const modelAnswer = extractReaderFinalAnswer(rawModelReply);
  input.onReaderAnswered?.(exposures, replayVerified, {
    dependencyVerification, usedPartialFallback, reductionConsumed: verifiedReductionBlock !== undefined,
    deliveredTexts: render.deliveredTexts
  });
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
    contextChars: context.length + qaReductionPrefix(verifiedReductionBlock).length,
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
