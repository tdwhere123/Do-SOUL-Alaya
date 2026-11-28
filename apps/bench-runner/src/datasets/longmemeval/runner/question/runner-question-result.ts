import type { BenchDaemonHandle, BenchWorkspaceHandle } from "../../../../harness/daemon.js";
import { benchRequestFilters } from "../../../../harness/recall/conditional-request-budget.js";
import type { BenchTokenMetrics } from "../../../../harness/token/token-metrics.js";
import type { BenchRecallTokenEconomy } from "../../../../harness/recall/recall-diagnostics-schema.js";
import type { EdgeProposalKpiEventRow } from "@do-soul/alaya-eval";
import { buildQuestionDiagnostic, type LongMemEvalQuestionDiagnostic, type LongMemEvalReportSideEffectSnapshot } from "../../../../diagnostics/diagnostics.js";
import { isAbstentionQuestionId } from "../../../../diagnostics/abstention.js";
import type { LongMemEvalQuestion } from "../../ingestion/dataset.js";
import { extractRecallTokenEconomy } from "../../../../runs/qa/recall-token-economy.js";
import { scoreLongMemEvalQaIfRequested } from "./runner-question-delivery.js";
import {
  readLongMemEvalReportSideEffectSnapshot,
  resolveLongMemEvalHitVerdict,
  type LongMemEvalBenchRecallResult,
  type LongMemEvalRecallCycleResult,
  type LongMemEvalSidecarEntry
} from "../runner-helpers.js";
import { QaChatError, type QaChatFn } from "../../../../runs/qa/qa-chat.js";
import type { LongMemEvalQuestionSeedState } from "./runner-question-seeding.js";
import { writeQuestionDiagnosticDumps } from "./runner-question-dumps.js";
import type { LongMemEvalWorkerResult } from "./runner-question.js";
import { hasLongMemEvalSeedDropReasons } from "../../../../runs/extraction/seed-fuel/seed-drop-reasons.js";
import { attachQuestionMeasurementAxes } from "../../../../diagnostics/diagnostics-measurement-axes.js";
import { buildDeliveredResults } from "../../../../runs/qa/question-recall-support.js";
import {
  buildLongMemEvalSourceDatesBySession,
  requireLongMemEvalTimestamp
} from "../../ingestion/source-time.js";
import { buildGoldObjectIdentities } from
  "../../../../diagnostics/gold-object-identities.js";

// Runtime-only partial failure: the independent Recall observation is complete,
// but QA has no verdict. Collection must retain both the result and the failure.
export class LongMemEvalQuestionQaError extends QaChatError {
  constructor(readonly recallResult: LongMemEvalWorkerResult, error: QaChatError) {
    super(error.message, { cause: error });
    this.name = "LongMemEvalQuestionQaError";
  }
}

export async function buildLongMemEvalQuestionResult(input: {
  readonly daemon: BenchDaemonHandle;
  readonly workspace: BenchWorkspaceHandle;
  readonly question: LongMemEvalQuestion;
  readonly seedState: LongMemEvalQuestionSeedState;
  readonly goldMemoryIds: readonly string[];
  readonly goldEvidenceIds: readonly string[];
  readonly goldObjectIds: readonly string[];
  readonly recallCycle: LongMemEvalRecallCycleResult;
  readonly embeddingWarmup: LongMemEvalWorkerResult["embeddingWarmup"];
  readonly queryEmbeddingWarmup: LongMemEvalWorkerResult["queryEmbeddingWarmup"];
  readonly captureSnapshot: boolean;
  readonly qaChat?: QaChatFn;
  readonly qaJudgeChat?: QaChatFn;
  readonly embeddingMode: "disabled" | "env";
}): Promise<LongMemEvalWorkerResult> {
  writeQuestionDiagnosticDumps({
    question: input.question,
    goldObjectIdentities: buildGoldObjectIdentities(input),
    sidecar: input.seedState.sidecar,
    recallResult: input.recallCycle.scoredRecallResult
  });
  const scored = scoreQuestionRecall(input);
  const kpi = await collectQuestionKpi(input);
  const result = assembleWorkerResult(input, scored, kpi);
  try {
    const qaVerdict = await scoreLongMemEvalQaIfRequested({
      question: input.question,
      qaChat: input.qaChat,
      qaJudgeChat: input.qaJudgeChat,
      isAbstention: scored.isAbstention,
      results: input.recallCycle.scoredRecallResult.results,
      goldMemoryIds: input.goldMemoryIds,
      goldObjectIdentities: buildGoldObjectIdentities(input),
      sidecar: input.seedState.sidecar,
      recallResponse: input.recallCycle.scoredRecallResult,
      workspace: input.workspace,
      recallOptions: input.recallCycle.scoredRecallOptions
    });
    return qaVerdict === undefined ? result : { ...result, qaVerdict };
  } catch (error) {
    if (!(error instanceof QaChatError)) throw error;
    throw new LongMemEvalQuestionQaError(result, error);
  }
}

function scoreQuestionRecall(input: Parameters<typeof buildLongMemEvalQuestionResult>[0]) {
  const recallResult = input.recallCycle.scoredRecallResult;
  const isAbstention = isAbstentionQuestionId(input.question.question_id);
  const hits = resolveLongMemEvalHitVerdict({
    isAbstention,
    results: recallResult.results,
    sidecar: input.seedState.sidecar,
    answerSessionIds: input.seedState.answerSessionSet,
    recallResult,
    embeddingMode: input.embeddingMode
  });
  return { isAbstention, hits, diagnostics: buildDiagnostics(input, isAbstention, hits) };
}

function buildDiagnostics(
  input: Parameters<typeof buildLongMemEvalQuestionResult>[0],
  isAbstention: boolean,
  hits: ReturnType<typeof resolveLongMemEvalHitVerdict>
): LongMemEvalQuestionDiagnostic {
  const recallResult = input.recallCycle.scoredRecallResult;
  const diagnostic = buildQuestionDiagnostic({
    queryText: input.question.question,
    workspaceId: input.workspace.workspaceId,
    referenceTime: input.recallCycle.scoredRecallOptions.interpretationClock,
    requestBudget: input.recallCycle.scoredRecallOptions.budget,
    requestFilters: benchRequestFilters(input.recallCycle.scoredRecallOptions),
    snapshotDigest: input.recallCycle.scoredRecallOptions.snapshotDigest,
    expectedIndexSnapshotId: input.recallCycle.scoredRecallOptions.continuation?.snapshot_id,
    recallLatencyMs: input.recallCycle.scoredRecallLatencyMs,
    questionId: input.question.question_id,
    questionType: input.question.question_type,
    goldMemoryIds: input.goldMemoryIds,
    goldEvidenceIds: input.goldEvidenceIds,
    goldObjectIds: input.goldObjectIds,
    answerSessionIds: input.question.answer_session_ids,
    deliveredResults: buildDeliveredResults(recallResult.results),
    activeConstraintResults: activeConstraintResults(recallResult),
    hitAt1: hits.hitAt1,
    hitAt5: hits.hitAt5,
    hitAt10: hits.hitAt10,
    isAbstention,
    degradationReason: recallResult.degradation_reason ?? null,
    recallResult,
    embeddingMode: input.embeddingMode,
    seedDropReasons: input.seedState.answerSeedDropReasons
  });
  return attachQuestionMeasurementAxes(diagnostic, {
    answer: input.question.answer,
    answerSessionIds: input.question.answer_session_ids,
    sourceDatesBySession: buildLongMemEvalSourceDatesBySession(input.question),
    deliveredResults: diagnostic.delivered_results,
    candidates: diagnostic.candidates,
    sidecar: input.seedState.sidecar,
    isAbstention
  });
}

function activeConstraintResults(recallResult: LongMemEvalBenchRecallResult) {
  return (recallResult.active_constraints ?? []).map((constraint, index) => ({
    object_id: constraint.object_id,
    rank: index + 1
  }));
}

async function collectQuestionKpi(input: Parameters<typeof buildLongMemEvalQuestionResult>[0]): Promise<{
  readonly reportSideEffectSnapshot: LongMemEvalReportSideEffectSnapshot;
  readonly tokenMetrics: BenchTokenMetrics;
  readonly recallTokenEconomy: BenchRecallTokenEconomy | null;
  readonly edgeProposalKpiRows: readonly EdgeProposalKpiEventRow[];
}> {
  const reportSideEffectSnapshot = await readLongMemEvalReportSideEffectSnapshot(
    input.question.question_id,
    input.daemon,
    input.workspace.workspaceId
  );
  return {
    reportSideEffectSnapshot,
    tokenMetrics: await input.workspace.queryTokenMetrics(),
    recallTokenEconomy: extractRecallTokenEconomy(input.recallCycle.scoredRecallResult),
    edgeProposalKpiRows: await input.workspace.queryEdgeProposalKpiRows()
  };
}

function assembleWorkerResult(
  input: Parameters<typeof buildLongMemEvalQuestionResult>[0],
  scored: {
    readonly hits: ReturnType<typeof resolveLongMemEvalHitVerdict>;
    readonly diagnostics: LongMemEvalQuestionDiagnostic;
  },
  kpi: Awaited<ReturnType<typeof collectQuestionKpi>>
): LongMemEvalWorkerResult {
  return {
    questionId: input.question.question_id,
    hitAt1: scored.hits.hitAt1,
    hitAt5: scored.hits.hitAt5,
    hitAt10: scored.hits.hitAt10,
    firstTier: scored.hits.firstTier,
    latencyMs: input.recallCycle.scoredRecallLatencyMs,
    degradationReason: input.recallCycle.scoredRecallResult.degradation_reason ?? null,
    seedTurnsTruncated: input.seedState.seedTurnsTruncated,
    answerTurnsTruncated: input.seedState.answerTurnsTruncated,
    seedCharsClipped: input.seedState.seedCharsClipped,
    diagnostics: scored.diagnostics,
    embeddingWarmup: input.embeddingWarmup,
    queryEmbeddingWarmup: input.queryEmbeddingWarmup,
    reportUsageStats: input.recallCycle.reportUsageStats,
    reportSideEffectSnapshot: kpi.reportSideEffectSnapshot,
    tokenMetrics: kpi.tokenMetrics,
    recallTokenEconomy: kpi.recallTokenEconomy,
    edgeProposalKpiRows: kpi.edgeProposalKpiRows,
    ...snapshotQuestionField(input)
  };
}

function snapshotQuestionField(
  input: Parameters<typeof buildLongMemEvalQuestionResult>[0]
): Pick<LongMemEvalWorkerResult, "snapshotQuestion"> | Record<string, never> {
  if (!input.captureSnapshot) return {};
  return {
    snapshotQuestion: buildLongMemEvalSnapshotQuestion(input)
  };
}

export function buildLongMemEvalSnapshotQuestion(input: Pick<
  Parameters<typeof buildLongMemEvalQuestionResult>[0],
  "question" | "workspace" | "seedState"
>) {
  return {
    questionId: input.question.question_id,
    question: input.question.question,
    questionDate: requireLongMemEvalTimestamp(input.question.question_date),
    answerSessionIds: [...input.question.answer_session_ids],
    workspaceId: input.workspace.workspaceId,
    runId: input.workspace.runId,
    ...(input.seedState.answersWithFormation === undefined
      ? {}
      : { answersWithFormation: { ...input.seedState.answersWithFormation } }),
    sidecar: [...input.seedState.sidecar.values()].map(snapshotSidecarEntry),
    seedRounds: input.seedState.seedRounds.map((round) => ({
      ...round,
      memoryObjectIds: [...round.memoryObjectIds],
      ...(round.memoryBindings === undefined
        ? {}
        : { memoryBindings: round.memoryBindings.map((binding) => ({ ...binding })) })
    })),
    ...(hasLongMemEvalSeedDropReasons(input.seedState.answerSeedDropReasons)
      ? { answerSeedDropReasons: { ...input.seedState.answerSeedDropReasons } }
      : {})
  };
}

function snapshotSidecarEntry(entry: LongMemEvalSidecarEntry) {
  return {
    objectId: entry.objectId,
    objectKind: entry.objectKind,
    sessionId: entry.sessionId,
    hasAnswer: entry.hasAnswer,
    ...(entry.sourceRounds === undefined
      ? {}
      : { sourceRounds: entry.sourceRounds.map((source) => ({ ...source })) })
  };
}
