import { appendFileSync } from "node:fs";
import type { BenchRecallTokenEconomy } from "../../harness/recall/recall-diagnostics-schema.js";
import { monotonicElapsedMs, monotonicNowNs } from "../../shared/monotonic.js";
import type { BenchEmbeddingMode, BenchWorkspaceHandle } from "../../harness/daemon.js";
import {
  buildQuestionDiagnostic,
  type LongMemEvalQuestionDiagnostic
} from "../../diagnostics/diagnostics.js";
import {
  scoreQaQuestion,
  type QaDeliveredCandidate,
  type QaQuestionVerdict
} from "../../runs/qa/qa-harness.js";
import type { QaChatFn } from "../../runs/qa/qa-chat.js";
import { publicRecallReaderExtras, selectReaderCalculationDisclosure } from "../../runs/qa/qa-answer-context.js";
import type { GroundingAdmission } from "../../runs/qa/qa-task-evidence-admission.js";
import { normalizePublicQaPassages } from "../../runs/qa/qa-session-passage-pack.js";
import { collectPublicRecallRows, publicRecallContentText } from "../../runs/qa/qa-public-recall.js";
import {
  runGroundedTaskEvidenceRecall,
  shouldRunTaskEvidenceGrounding
} from "../../runs/qa/qa-task-evidence-grounding.js";
import { bindCallerTaskEvidence } from "@do-soul/alaya-core";
import { resolveQaDeliveryBudget } from "../longmemeval/runner/question/runner-question.js";
import { extractRecallTokenEconomy } from "../../runs/qa/recall-token-economy.js";
import type { LocomoQa, LocomoSample } from "./dataset.js";
import type { LocomoRunOptions } from "./runner-types.js";
import type { LocomoSeededConversation } from "./runner-conversation-seed.js";
import {
  buildLocomoQuestionId,
  hasLocomoRetrievalEvidence,
  isLocomoAbstentionQa,
  resolveLocomoGoldMemoryIds,
  resolveLocomoQaGoldAnswer,
  resolveLocomoQaQuestionType,
  shouldRunLocomoRecall
} from "./runner-utils.js";

export interface LocomoConversationQuestionResults {
  readonly qaCount: number;
  readonly hitAt1: number;
  readonly hitAt5: number;
  readonly hitAt10: number;
  readonly tierHot: number;
  readonly tierWarm: number;
  readonly tierCold: number;
  readonly latencies: readonly number[];
  readonly questionDiagnostics: readonly LongMemEvalQuestionDiagnostic[];
  readonly recallTokenEconomySamples: readonly BenchRecallTokenEconomy[];
  readonly qaVerdicts: readonly QaQuestionVerdict[];
  readonly qaCategoryRows: readonly { category: number; correct: boolean | null }[];
}

interface MutableConversationQuestionResults {
  qaCount: number;
  hitAt1: number;
  hitAt5: number;
  hitAt10: number;
  tierHot: number;
  tierWarm: number;
  tierCold: number;
  readonly latencies: number[];
  readonly questionDiagnostics: LongMemEvalQuestionDiagnostic[];
  readonly recallTokenEconomySamples: BenchRecallTokenEconomy[];
  readonly qaVerdicts: QaQuestionVerdict[];
  readonly qaCategoryRows: { category: number; correct: boolean | null }[];
}

interface QaResult {
  readonly latencyMs: number;
  readonly pointers: ReadonlyArray<{ readonly object_id?: string; readonly relevance_score: number }>;
  readonly degradationReason: string | null;
  readonly recallResult: unknown;
}

export async function runLocomoConversationQuestions(input: {
  readonly workspace: BenchWorkspaceHandle;
  readonly conversation: LocomoSample;
  readonly opts: LocomoRunOptions;
  readonly seeded: LocomoSeededConversation;
  readonly embeddingMode: BenchEmbeddingMode;
}): Promise<LocomoConversationQuestionResults> {
  const state = createQuestionResults();
  for (let qaIndex = 0; qaIndex < input.conversation.qa.length; qaIndex += 1) {
    const qa = input.conversation.qa[qaIndex];
    if (qa === undefined) continue;
    await runLocomoQuestion(input, state, qa, qaIndex);
  }
  return state;
}

function createQuestionResults(): MutableConversationQuestionResults {
  return {
    qaCount: 0,
    hitAt1: 0,
    hitAt5: 0,
    hitAt10: 0,
    tierHot: 0,
    tierWarm: 0,
    tierCold: 0,
    latencies: [],
    questionDiagnostics: [],
    recallTokenEconomySamples: [],
    qaVerdicts: [],
    qaCategoryRows: []
  };
}

async function runLocomoQuestion(
  input: Parameters<typeof runLocomoConversationQuestions>[0],
  state: MutableConversationQuestionResults,
  qa: LocomoQa,
  qaIndex: number
): Promise<void> {
  const context = buildQuestionContext(input, qa, qaIndex);
  if (!context.shouldRunRecall) return;
  if (context.missingDiaIds.length > 0) {
    process.stderr.write(
      `[locomo] ${context.questionId}: ${context.missingDiaIds.length} unmaterialized gold dia_id(s); ` +
        `scoring on present gold (${context.missingDiaIds.join(", ")})\n`
    );
  }
  const result = await runQuestion(input.workspace, qa);
  // exclude from the retrieval denominator only when ZERO gold materialized
  if (context.retrievalScorable && context.goldMemoryIds.length > 0) {
    recordRetrievalOutcome(input, state, context, result);
  }
  if (input.opts.qa !== undefined) {
    await recordQaOutcome(input, state, context, result);
  }
}

function buildQuestionContext(
  input: Parameters<typeof runLocomoConversationQuestions>[0],
  qa: LocomoQa,
  qaIndex: number
) {
  const questionId = buildLocomoQuestionId(input.conversation.sample_id, qaIndex);
  const evidenceSet = new Set(qa.evidence);
  const retrievalScorable = hasLocomoRetrievalEvidence(qa);
  const { goldMemoryIds, missingDiaIds } = retrievalScorable
    ? resolveLocomoGoldMemoryIds({
        evidenceSet,
        memoryIdsByDiaId: input.seeded.memoryIdsByDiaId
      })
    : { goldMemoryIds: [], missingDiaIds: [] };
  return {
    qa,
    questionId,
    evidenceSet,
    isAbstention: isLocomoAbstentionQa(qa),
    retrievalScorable,
    shouldRunRecall: shouldRunLocomoRecall(qa, input.opts),
    goldMemoryIds,
    missingDiaIds
  };
}

function recordRetrievalOutcome(
  input: Parameters<typeof runLocomoConversationQuestions>[0],
  state: MutableConversationQuestionResults,
  context: ReturnType<typeof buildQuestionContext>,
  result: QaResult
): void {
  const hits = computeRetrievalHits(input.seeded, context.evidenceSet, result);
  recordRecallCounts(state, result, hits);
  state.questionDiagnostics.push(
    buildQuestionDiagnostic({
      queryText: context.qa.question,
      recallLatencyMs: result.latencyMs,
      questionId: context.questionId,
      goldMemoryIds: context.goldMemoryIds,
      answerSessionIds: [...context.evidenceSet],
      deliveredResults: toDeliveredResults(result),
      hitAt1: hits.hit1,
      hitAt5: hits.hit5,
      hitAt10: hits.hit10,
      isAbstention: false,
      degradationReason: result.degradationReason,
      recallResult: result.recallResult,
      embeddingMode: input.embeddingMode
    })
  );
  recordRecallTokenEconomy(state, result.recallResult);
}

function computeRetrievalHits(
  seeded: LocomoSeededConversation,
  evidenceSet: ReadonlySet<string>,
  result: QaResult
): { readonly hit1: boolean; readonly hit5: boolean; readonly hit10: boolean } {
  const ranked = result.pointers
    .slice(0, 10)
    .map((pointer) => pointer.object_id === undefined
      ? undefined
      : seeded.diaIdByMemoryId.get(pointer.object_id));
  return {
    hit1: ranked[0] !== undefined && evidenceSet.has(ranked[0]),
    hit5: ranked
      .slice(0, 5)
      .some((dia) => dia !== undefined && evidenceSet.has(dia)),
    hit10: ranked.some((dia) => dia !== undefined && evidenceSet.has(dia))
  };
}

function recordRecallCounts(
  state: MutableConversationQuestionResults,
  result: QaResult,
  hits: { readonly hit1: boolean; readonly hit5: boolean; readonly hit10: boolean }
): void {
  state.qaCount += 1;
  state.latencies.push(result.latencyMs);
  if (hits.hit1) state.hitAt1 += 1;
  if (hits.hit5) state.hitAt5 += 1;
  if (hits.hit10) state.hitAt10 += 1;
  const firstScore = result.pointers[0]?.relevance_score ?? 0;
  if (firstScore >= 0.7) state.tierHot += 1;
  else if (firstScore >= 0.4) state.tierWarm += 1;
  else state.tierCold += 1;
}

function recordRecallTokenEconomy(
  state: MutableConversationQuestionResults,
  recallResult: unknown
): void {
  const tokenEconomySample = extractRecallTokenEconomy(recallResult);
  if (tokenEconomySample !== null) {
    state.recallTokenEconomySamples.push(tokenEconomySample);
  }
}

async function recordQaOutcome(
  input: Parameters<typeof runLocomoConversationQuestions>[0],
  state: MutableConversationQuestionResults,
  context: ReturnType<typeof buildQuestionContext>,
  result: QaResult
): Promise<void> {
  const qaConfig = input.opts.qa;
  if (qaConfig === undefined) return;
  const grounded = await maybeGroundLocomoQa(input, context, result, qaConfig.chat);
  const delivered = buildPublicQaPassages(grounded.recallResult, result.pointers);
  const questionType = resolveLocomoQaQuestionType(context.qa);
  const rawExtras = publicRecallReaderExtras(grounded.recallResult);
  const calculation = selectReaderCalculationDisclosure(grounded.recallResult, grounded.admission);
  const extras = {
    ...(rawExtras.memberIndex === undefined ? {} : { memberIndex: rawExtras.memberIndex }),
    ...(calculation === undefined ? {} : { calculation })
  };
  const qaVerdict = await scoreQaQuestion(
    {
      ...buildQaQuestionInput(input, context, questionType, delivered),
      ...extras
    },
    qaConfig.chat,
    qaConfig.judgeChat ?? qaConfig.chat
  );
  state.qaVerdicts.push(qaVerdict);
  state.qaCategoryRows.push({ category: context.qa.category, correct: qaVerdict.correct });
  const hitAt5 = context.retrievalScorable
    ? computeRetrievalHits(input.seeded, context.evidenceSet, result).hit5
    : null;
  writeQaDumpIfRequested(context, hitAt5, delivered, qaVerdict);
}

function publicObjectId(row: Record<string, unknown>): string {
  if (typeof row.object_id === "string" && row.object_id.length > 0) return row.object_id;
  const target = row.target;
  if (target !== null && typeof target === "object" && !Array.isArray(target) && "root_id" in target) {
    const rootId = (target as { readonly root_id?: unknown }).root_id;
    if (typeof rootId === "string" && rootId.length > 0) return rootId;
  }
  return "";
}

function publicObjectKind(
  row: Record<string, unknown>
): QaDeliveredCandidate["objectKind"] {
  const kind = row.object_kind;
  if (
    kind === "memory_entry" ||
    kind === "synthesis_capsule" ||
    kind === "evidence_capsule" ||
    kind === "source_evidence"
  ) {
    return kind;
  }
  return undefined;
}

function buildPublicQaPassages(
  recallResult: unknown,
  pointers: QaResult["pointers"]
): QaDeliveredCandidate[] {
  const rows = collectPublicRecallRows(recallResult);
  if (rows.length === 0) {
    return pointers.map((pointer, index) => ({
      objectId: pointer.object_id ?? "",
      content: "",
      sessionId: null,
      sourceRank: index + 1
    }));
  }
  return normalizePublicQaPassages(rows.map((row, index) => mapRecallPassage(row, index)));
}

function mapRecallPassage(
  row: Record<string, unknown>,
  index: number
): QaDeliveredCandidate {
  const objectKind = publicObjectKind(row);
  return {
    objectId: publicObjectId(row),
    ...(objectKind === undefined ? {} : { objectKind }),
    content: publicRecallContentText(row),
    sessionId: null,
    sourceRank: index + 1,
    ...(row.source_time === undefined ? {} : { source_time: row.source_time as QaDeliveredCandidate["source_time"] }),
    ...(row.source_disclosure === undefined ? {} : { source_disclosure: row.source_disclosure }),
    ...(row.recorded_at === undefined ? {} : { recorded_at: row.recorded_at as string | null })
  };
}

function buildQaQuestionInput(
  input: Parameters<typeof runLocomoConversationQuestions>[0],
  context: ReturnType<typeof buildQuestionContext>,
  questionType: string,
  delivered: readonly QaDeliveredCandidate[]
) {
  return {
    questionId: context.questionId,
    questionType,
    isAbstention: context.isAbstention,
    question: context.qa.question,
    questionDate: input.seeded.conversationNowDate,
    goldAnswer: resolveLocomoQaGoldAnswer(context.qa),
    delivered
  };
}

function writeQaDumpIfRequested(
  context: ReturnType<typeof buildQuestionContext>,
  hitAt5: boolean | null,
  delivered: readonly QaDeliveredCandidate[],
  qaVerdict: QaQuestionVerdict
): void {
  if (process.env.ALAYA_BENCH_QA_DUMP === undefined) return;
  appendFileSync(
    process.env.ALAYA_BENCH_QA_DUMP,
    JSON.stringify({
      questionId: context.questionId,
      category: context.qa.category,
      hitAt5,
      question: context.qa.question,
      goldAnswer: String(context.qa.answer),
      modelAnswer: qaVerdict.modelAnswer,
      correct: qaVerdict.correct,
      evaluatorValidity: qaVerdict.evaluatorValidity,
      judgeVerdict: qaVerdict.judgeVerdict,
      contextClipped: qaVerdict.contextClipped,
      contextExposure: qaVerdict.contextExposure,
      delivered: delivered.slice(0, 5).map((d) => ({
        objectId: d.objectId,
        content: d.content.replace(/\s+/gu, " ").slice(0, 200)
      }))
    }) + "\n"
  );
}

async function maybeGroundLocomoQa(
  input: Parameters<typeof runLocomoConversationQuestions>[0],
  context: ReturnType<typeof buildQuestionContext>,
  result: QaResult,
  chat: QaChatFn
): Promise<{ readonly recallResult: unknown; readonly admission?: GroundingAdmission }> {
  const initialRecall = result.recallResult;
  if (!shouldRunTaskEvidenceGrounding({
    qaChat: chat,
    runFollowupRecall: async () => initialRecall,
    initialRecall
  })) {
    return { recallResult: initialRecall };
  }
  const grounded = await runGroundedTaskEvidenceRecall({
    question: context.qa.question,
    questionDate: input.seeded.conversationNowDate,
    initialRecall,
    chat,
    workspaceId: input.workspace.workspaceId,
    chunkedGrounding: true,
    runBridgeRecall: async ({ query }) => input.workspace.recall(query, { maxResults: 16 }),
    runFollowupRecall: async (taskEvidence) => input.workspace.recall(context.qa.question, {
      maxResults: Math.max(resolveQaDeliveryBudget().deliverK, 48),
      task_evidence: bindCallerTaskEvidence(taskEvidence)
    })
  });
  return { recallResult: grounded.finalRecall, admission: grounded.admission };
}

async function runQuestion(
  workspace: BenchWorkspaceHandle,
  qa: LocomoQa
): Promise<QaResult> {
  const { deliverK } = resolveQaDeliveryBudget();
  const recallStart = monotonicNowNs();
  const recallResult = await workspace.recall(qa.question, { maxResults: deliverK });
  const latencyMs = monotonicElapsedMs(recallStart);
  const pointers = recallResult.results.slice(0, deliverK).map((pointer) => ({
    object_id: pointer.object_id,
    relevance_score: pointer.relevance_score
  }));
  return {
    latencyMs,
    pointers,
    degradationReason: recallResult.degradation_reason ?? null,
    recallResult
  };
}

function toDeliveredResults(result: QaResult) {
  return result.pointers.map((pointer, index) => ({
    object_id: pointer.object_id,
    rank: index + 1,
    relevance_score: pointer.relevance_score
  }));
}
