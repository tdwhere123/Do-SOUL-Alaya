import { readFileSync } from "node:fs";
import process from "node:process";
import { AlayaError } from "@do-soul/alaya-protocol";
import { LongMemEvalQuestionSchema } from "../../datasets/longmemeval/ingestion/dataset.js";
import { LocomoSampleSchema } from "../../datasets/locomo/dataset.js";
import { OpenAiBatchLimitsSchema, type OpenAiBatchHttp, type OpenAiBatchOperation } from "../../runs/openai-batch/contract.js";
import { DEFAULT_OPENAI_ENDPOINT, createOpenAiBatchHttp, resolveOpenAiApiKey } from "../../runs/openai-batch/http.js";
import {
  executeSourceStatementsBatch,
  locomoSourceOccurrences,
  longMemEvalSourceOccurrences,
  prepareSourceStatementsBatchWorkset
} from "../../runs/openai-batch/codecs/source-statements.js";
import {
  executeSingleRoundQaBatch,
  parseSingleRoundDeliveryJsonl,
  prepareSingleRoundQaBatchWorkset
} from "../../runs/openai-batch/codecs/single-round-qa.js";
import {
  executeOfficialJudgeBatch,
  parseJudgeInputJsonl,
  prepareOfficialJudgeBatchWorkset
} from "../../runs/openai-batch/codecs/official-judge.js";
import { OpenAiLiveMcpSpendCapSchema } from "../../runs/openai-batch/live-mcp/openai-chat-port.js";
import { parseOpenAiLiveMcpItemsJsonl, runOpenAiLiveMcpCohort } from "../../runs/openai-batch/live-mcp/runner.js";
import { runBenchDaemonOperation } from "../../harness/daemon-task.js";
import { parseOpenAiBatchCliArgs, type OpenAiBatchCliOptions } from "./flags.js";

const OFFLINE_OPERATIONS = new Set<OpenAiBatchOperation>(["prepare"]);

export async function runOpenAiBatchCommand(
  args: readonly string[],
  overrides?: Readonly<{ http?: OpenAiBatchHttp; fetch?: typeof fetch }>
): Promise<number> {
  try {
    const opts = parseOpenAiBatchCliArgs(args);
    if (opts.workload === "live-mcp") {
      return await runLiveMcp(opts, overrides?.fetch);
    }
    return await runBatchWorkload(opts, overrides);
  } catch (err) {
    process.stderr.write(
      `alaya-bench-runner openai-batch: ${err instanceof Error ? err.message : String(err)}\n`
    );
    return 2;
  }
}

async function runBatchWorkload(
  opts: OpenAiBatchCliOptions,
  overrides?: Readonly<{ http?: OpenAiBatchHttp; fetch?: typeof fetch }>
): Promise<number> {
  const limits = OpenAiBatchLimitsSchema.parse(JSON.parse(readFileSync(opts.limitsPath!, "utf8")));
  const operation = opts.operation!;
  const http = overrides?.http ?? buildHttpForOperation(operation, limits.requestTimeoutMs, opts.endpoint, overrides?.fetch);

  if (opts.workload === "source-statements") {
    const inputPath = requireInput(opts.inputPath, "source-statements");
    const raw = JSON.parse(readFileSync(inputPath, "utf8")) as unknown[];
    const datasetKind = opts.datasetKind ?? inferDatasetKind(raw);
    const occurrences =
      datasetKind === "longmemeval"
        ? longMemEvalSourceOccurrences(sliceArray(raw, opts.offset, opts.limit).map((q) => LongMemEvalQuestionSchema.parse(q)))
        : locomoSourceOccurrences(sliceArray(raw, opts.offset, opts.limit).map((c) => LocomoSampleSchema.parse(c)));
    const workset = prepareSourceStatementsBatchWorkset({
      occurrences,
      limits,
      ...(opts.model === undefined ? {} : { model: opts.model }),
      ...(opts.responseFormat === undefined ? {} : { responseFormat: opts.responseFormat }),
      ...(opts.window === undefined ? {} : { window: opts.window }),
      ...(opts.requestLimit === undefined ? {} : { requestLimit: opts.requestLimit })
    });
    const res = await executeSourceStatementsBatch({
      operation,
      workRoot: opts.workRoot,
      workset,
      http,
      ...(opts.reconcile === undefined ? {} : { reconcile: opts.reconcile })
    });
    process.stdout.write(
      JSON.stringify({
        workload: opts.workload,
        operation,
        plan_identity: workset.plan.identity,
        jobs: res.state.jobs.map((j) => ({ id: j.id, status: j.status, remoteJob: j.remoteJob, actualUsd: j.actualUsd })),
        session_map: res.sessionMapPath,
        overlay_session_map: res.overlaySessionMapPath,
        receipts_dir: res.receiptsDir
      }) + "\n"
    );
    return 0;
  }

  if (opts.workload === "single-round-qa") {
    const inputPath = requireInput(opts.inputPath, "single-round-qa");
    const rows = parseSingleRoundDeliveryJsonl(readFileSync(inputPath, "utf8"));
    const workset = prepareSingleRoundQaBatchWorkset({
      rows,
      limits,
      ...(opts.model === undefined ? {} : { model: opts.model }),
      ...(opts.window === undefined ? {} : { window: opts.window }),
      ...(opts.offset === undefined ? {} : { offset: opts.offset }),
      ...(opts.requestLimit === undefined ? {} : { requestLimit: opts.requestLimit })
    });
    const res = await executeSingleRoundQaBatch({
      operation,
      workRoot: opts.workRoot,
      workset,
      http,
      ...(opts.outputPath === undefined ? {} : { outputPath: opts.outputPath }),
      ...(opts.reconcile === undefined ? {} : { reconcile: opts.reconcile })
    });
    process.stdout.write(
      JSON.stringify({
        workload: opts.workload,
        operation,
        plan_identity: workset.plan.identity,
        answered_path: res.answeredPath,
        answered_count: res.answeredRows.length,
        jobs: res.state.jobs.map((j) => ({ id: j.id, status: j.status, remoteJob: j.remoteJob, actualUsd: j.actualUsd }))
      }) + "\n"
    );
    return 0;
  }

  const inputPath = requireInput(opts.inputPath, "official-judge");
  const rows = parseJudgeInputJsonl(readFileSync(inputPath, "utf8"));
  const workset = prepareOfficialJudgeBatchWorkset({
    rows,
    limits,
    ...(opts.model === undefined ? {} : { model: opts.model }),
    ...(opts.window === undefined ? {} : { window: opts.window }),
    ...(opts.offset === undefined ? {} : { offset: opts.offset }),
    ...(opts.requestLimit === undefined ? {} : { requestLimit: opts.requestLimit })
  });
  const res = await executeOfficialJudgeBatch({
    operation,
    workRoot: opts.workRoot,
    workset,
    http,
    ...(opts.outputPath === undefined ? {} : { verdictsPath: opts.outputPath }),
    ...(opts.summaryPath === undefined ? {} : { summaryPath: opts.summaryPath }),
    ...(opts.reconcile === undefined ? {} : { reconcile: opts.reconcile })
  });
  process.stdout.write(
    JSON.stringify({
      workload: opts.workload,
      operation,
      plan_identity: workset.plan.identity,
      verdicts_path: res.verdictsPath,
      summary_path: res.summaryPath,
      summary: res.summary.overall,
      jobs: res.state.jobs.map((j) => ({ id: j.id, status: j.status, remoteJob: j.remoteJob, actualUsd: j.actualUsd }))
    }) + "\n"
  );
  return 0;
}

async function runLiveMcp(opts: OpenAiBatchCliOptions, fetchImpl?: typeof fetch): Promise<number> {
  const spendCap = OpenAiLiveMcpSpendCapSchema.parse(JSON.parse(readFileSync(opts.spendCapPath!, "utf8")));
  const apiKey = resolveOpenAiApiKey(process.env);
  const items = parseOpenAiLiveMcpItemsJsonl(readFileSync(opts.inputPath!, "utf8"));
  const sliced = sliceArray(items, opts.offset, opts.limit);
  const res = await runBenchDaemonOperation(() =>
    runOpenAiLiveMcpCohort({
      items: sliced,
      workRoot: opts.workRoot,
      spendCap,
      apiKey,
      ...(fetchImpl === undefined ? {} : { fetch: fetchImpl }),
      ...(opts.outputPath === undefined ? {} : { answeredPath: opts.outputPath }),
      ...(opts.retryIncomplete === undefined ? {} : { retryIncomplete: opts.retryIncomplete })
    })
  );
  process.stdout.write(
    JSON.stringify({
      workload: "live-mcp",
      checkpoint_path: res.checkpointPath,
      answered_path: res.answeredPath,
      completed_rows: res.rows.length,
      total_usd: res.totalUsd,
      total_prompt_tokens: res.totalPromptTokens,
      total_cached_tokens: res.totalCachedTokens,
      total_completion_tokens: res.totalCompletionTokens,
      budget_stopped: res.budgetStopped
    }) + "\n"
  );
  return 0;
}

function buildHttpForOperation(
  operation: OpenAiBatchOperation,
  timeoutMs: number,
  endpoint?: string,
  fetchImpl?: typeof fetch
): OpenAiBatchHttp {
  const apiKey = OFFLINE_OPERATIONS.has(operation) ? "offline-prepare-unused" : resolveOpenAiApiKey(process.env);
  return createOpenAiBatchHttp({
    apiKey,
    endpoint: endpoint ?? DEFAULT_OPENAI_ENDPOINT,
    timeoutMs,
    ...(fetchImpl === undefined ? {} : { fetch: fetchImpl })
  });
}

function requireInput(path: string | undefined, workload: string): string {
  if (path === undefined) {
    throw new AlayaError("VALIDATION", `openai-batch --workload ${workload} requires --input <path>`);
  }
  return path;
}

function inferDatasetKind(raw: unknown[]): "longmemeval" | "locomo" {
  const first = raw[0];
  if (first !== null && typeof first === "object" && "sample_id" in first && "conversation" in first) {
    return "locomo";
  }
  return "longmemeval";
}

function sliceArray<T>(items: readonly T[], offset?: number, limit?: number): T[] {
  const start = offset ?? 0;
  return limit === undefined ? items.slice(start) : items.slice(start, start + limit);
}
