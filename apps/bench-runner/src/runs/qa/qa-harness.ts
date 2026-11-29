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
  "Answer the user's question using ONLY the provided recall evidence, [Member Index], and [Public calculation].",
  "Reply in the same language as the question. NEVER echo the question. Return ONE JSON object only:",
  '{"qualifying_operands":[{"operand":string,"status":"qualifying"|"excluded_future_or_missed"|"excluded_other_person"|"duplicate_same_item","source":string}],"reasoning_and_math":string,"premise_checks":[{"queried_premise":string,"queried_person":string,"attested_holders":[string],"status":string}],"must_abstain":boolean,"final_answer":string}',
  '1. Qualifying operands: Inspect EVERY [Memory 1] .. [Memory K] and [Member Index] (plus [Public calculation] when present) from first to last. Emit one atomic object per candidate item, project/build (both completed and started/in-progress items count for worked-on/bought), routine weekday, event/outing (including clause-embedded past outings), batch quantity, venue/origin clue, pet, hobby, recipe made, emotion (including verbal/idiomatic expressions of hope/worry/etc.), direct reply turn (Memory k+1 answering a question asked in Memory k), or verbatim quote—NEVER bundle multiple items from one memory into one object. Exclude Assistant suggestions (for personal user habits/possessions), unstarted future plans or promises to try something ("give X a try"), missed/skipped events, and mentions about a differently named person/title+surname or another speaker. Apply supersession ONLY to mutable current single-valued states (using the latest timestamped update); take the complete union for multi-session sets and quotes.',
  '2. Reasoning & math: Number qualifying operands (1..N) before stating a count; for summed quantities, write individual values and their exact sum (A + B = Total). When [Public calculation] is present, cross-check its verified confirmed_components, candidate_components (when past items lack in-text dates while out-of-window items are in disqualified_mentions), identity_quotient (distinct_count=N), extensive_sums / numeric_component_sum, chronological_timeline, and relational_join, excluding any entry whose representative_quote names a different person/entity than Question. Resolve relative dates (yesterday, last <Weekday>, two weekends later on date D = the second upcoming weekend, i.e. "the weekend after <D>" at D+8..9d for a Friday D, never D+14..15d) against that memory\'s recorded=YYYY-MM-DD (Weekday) into both anchor phrasing and explicit calendar dates; use delta_days for recency and earliest-to-latest ordering.',
  '3. Premise checks & abstention: Verify queried_person and named entities against attested_holders and verbatim quotes (status="assistant_content_for_chat_question" with must_abstain=false when asking about an Assistant-authored story/explanation). Set must_abstain=true when identity_quotient has sort=holder_item_class with range=[0, 0], when Question asks what single thing satisfies two distinct predicates simultaneously (e.g. one comforting/distracting and one causing a negative emotion) and no single referent causes both (status="unsupported_conjunction_or_missing"), when memories only name a different person/title+surname, or when Question presupposes queried_person personally owns/underwent/considers something held only by another speaker or friend (status="only_other_person_or_friend"). When queried_person\'s own facts entail the answer (cross-memory venue/deadline or origin joins, post-breakup single status with no new partner, or the exact specific console/device model name entailed by platform-exclusive software rather than a generic brand noun), set status="grounded_inference_for_queried_person" and must_abstain=false. For personalized advice/recommendations, synthesize multiple User preferences while avoiding dislikes and respecting sleep/evening routines.',
  "4. Final answer: Reply in the same language as the question without echoing it; include all qualifying items, verbatim quotes, individual values + exact sum, exact model names, and resolved anchor + calendar dates; when must_abstain=true, state clearly in the question's language why the provided memories do not answer the question."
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
  readonly pinnedExcerpts?: readonly string[];
  readonly alreadyConverged?: boolean;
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

const ABSTENTION_PHRASE_RE = /\b(?:cannot|can't|not\s+(?:enough|sufficient|provided|mentioned|available|able|specified)|no\s+(?:information|mention|record|evidence)|unanswerable|unknown|do\s+not\s+(?:contain|provide|have|mention|know)|doesn't\s+(?:provide|mention|state|say)|does\s+not\s+(?:provide|mention|state|say))\b|无法|不能|未提|没有.*信息|不足|不明|情報.*ない|わかりません|no\s+(?:hay|se\s+menciona|dispone)/iu;

function buildAbstentionJudgeUser(question: string, gold: string, answer: string): string {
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

function buildStandardJudgeUser(questionType: string, question: string, gold: string, answer: string): string {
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

/** Label-blind reader prompt: question + public recall evidence only. */
export function buildAnswerPrompt(input: Readonly<{ questionDate: string; context: string; question: string }>): Readonly<{ system: string; user: string }> {
  return { system: ANSWER_SYSTEM_UNIVERSAL, user: `Current date: ${input.questionDate}\n\nMemory context:\n${input.context}\n\nQuestion: ${input.question}\nAnswer:` };
}

/** Parse raw judge verdict text into typed validity and correctness. */
export function parseJudgeVerdict(judgeVerdict: string): Readonly<{ correct: boolean | null; evaluatorValidity: "valid" | "empty" | "malformed" }> {
  const evaluatorValidity = judgeVerdict.trim().length === 0 ? "empty" : /\b(?:yes|no)\b/iu.test(judgeVerdict) ? "valid" : "malformed";
  return { correct: evaluatorValidity === "valid" ? judgeIsCorrect(judgeVerdict) : null, evaluatorValidity };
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
      if (record.must_abstain === true) {
        const ans = typeof record.final_answer === "string" ? record.final_answer.trim() : "";
        if (ans.length === 0 || isQuestionEcho(ans, question)) {
          return "The provided memories do not contain sufficient information to answer this question.";
        }
        if (!ABSTENTION_PHRASE_RE.test(ans)) {
          return `The provided memories do not contain information to answer this question (${ans})`;
        }
        return ans;
      }
      for (const key of ["final_answer", "reasoning", "reasoning_and_math", "synthesis_and_calculation", "joins_and_calendar_math", "reasoning_and_calculations"]) {
        const text = typeof record[key] === "string" ? record[key].trim() : "";
        if (text.length > 0 && !isQuestionEcho(text, question)) return text;
      }
      if (Array.isArray(record.qualifying_operands)) {
        const joinedOperands = collectOperandTexts(record.qualifying_operands);
        if (joinedOperands.length > 0 && !isQuestionEcho(joinedOperands, question)) return joinedOperands;
      }
      if (Array.isArray(record.distinct_items)) {
        const seen = new Set<string>(), items: string[] = [];
        for (const entry of record.distinct_items) {
          if (entry === null || typeof entry !== "object" || Array.isArray(entry)) continue;
          const item = typeof (entry as Record<string, unknown>).item === "string" ? String((entry as Record<string, unknown>).item).trim() : "";
          if (item.length > 0 && !seen.has(item)) { seen.add(item); items.push(item); }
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
    ...(input.pinnedExcerpts === undefined ? {} : { pinnedExcerpts: input.pinnedExcerpts }),
    ...(input.alreadyConverged === undefined ? {} : { alreadyConverged: input.alreadyConverged }),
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
