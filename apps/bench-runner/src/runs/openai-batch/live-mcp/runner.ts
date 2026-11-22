import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { AlayaError } from "@do-soul/alaya-protocol";
import {
  TextMcpCallerCapabilityProfileSchema,
  TextMcpCeilingsSchema,
  TextMcpRecallDispatchDefaultsSchema
} from "../../recall-measurement/text-mcp-consumer/contract.js";
import { executeTextMcpConsumer } from "../../recall-measurement/text-mcp-consumer/execute.js";
import { openAiBatchDigest } from "../plan.js";
import {
  createOpenAiLiveMcpPort,
  type OpenAiLiveMcpSpendCap,
  type OpenAiTurnUsageReceipt
} from "./openai-chat-port.js";

export const OpenAiLiveMcpItemSchema = z
  .object({
    question_id: z.string().min(1),
    question_type: z.string().min(1),
    is_abstention: z.boolean().default(false),
    question: z.string().min(1),
    question_date: z.string().default(""),
    gold_answer: z.string().default(""),
    config: z.unknown(),
    caller_capability_profile: TextMcpCallerCapabilityProfileSchema.default("plain_query"),
    host_issued_initial_recall: z.boolean().default(false),
    ceilings: TextMcpCeilingsSchema.default({
      max_model_turns: 6,
      max_tool_calls: 4,
      max_input_bytes: 320 * 1024,
      max_output_bytes: 64_000,
      wall_ms: 180_000
    }),
    recall_dispatch_defaults: TextMcpRecallDispatchDefaultsSchema.optional(),
    interpretation_proposal: z.unknown().optional(),
    cohort: z.string().optional(),
    category: z.union([z.number().int(), z.string()]).optional()
  })
  .passthrough();

export type OpenAiLiveMcpItem = z.infer<typeof OpenAiLiveMcpItemSchema>;

export interface OpenAiLiveMcpCheckpointRow {
  readonly question_id: string;
  readonly question_type: string;
  readonly is_abstention: boolean;
  readonly question: string;
  readonly question_date: string;
  readonly gold_answer: string;
  readonly model_answer: string;
  readonly caller_capability_profile: "plain_query" | "caller_coordinates";
  readonly terminal: unknown;
  readonly status: "answered" | "incomplete";
  readonly consumer_model_calls: number;
  readonly mcp_dispatches: number;
  readonly prompt_tokens: number;
  readonly cached_tokens: number;
  readonly completion_tokens: number;
  readonly usd: number;
  readonly wall_ms: number;
  readonly cohort?: string;
  readonly category?: number | string;
}

export interface OpenAiLiveMcpCohortResult {
  readonly checkpointPath: string;
  readonly answeredPath: string;
  readonly rows: readonly OpenAiLiveMcpCheckpointRow[];
  readonly totalUsd: number;
  readonly totalPromptTokens: number;
  readonly totalCachedTokens: number;
  readonly totalCompletionTokens: number;
  readonly budgetStopped: boolean;
}

export function parseOpenAiLiveMcpItemsJsonl(jsonl: string): OpenAiLiveMcpItem[] {
  const items: OpenAiLiveMcpItem[] = [];
  for (const line of jsonl.split("\n")) {
    if (line.trim() === "") continue;
    items.push(OpenAiLiveMcpItemSchema.parse(JSON.parse(line)));
  }
  return items;
}

export async function runOpenAiLiveMcpCohort(input: {
  readonly items: readonly OpenAiLiveMcpItem[];
  readonly workRoot: string;
  readonly spendCap: OpenAiLiveMcpSpendCap;
  readonly apiKey: string;
  readonly fetch?: typeof fetch;
  readonly answeredPath?: string;
  readonly retryIncomplete?: boolean;
}): Promise<OpenAiLiveMcpCohortResult> {
  mkdirSync(input.workRoot, { recursive: true });
  const checkpointPath = join(input.workRoot, "checkpoint.jsonl");
  const answeredPath = input.answeredPath ?? join(input.workRoot, "answered.jsonl");

  const priorRows = loadCheckpointRows(checkpointPath);
  const completedByKey = new Map<string, OpenAiLiveMcpCheckpointRow>();
  const itemKey = (profile: string, id: string) => `${profile}:${id}`;
  let priorSpentUsd = 0;
  for (const row of priorRows) {
    priorSpentUsd += row.usd;
    if (row.status === "answered" || input.retryIncomplete !== true) {
      completedByKey.set(itemKey(row.caller_capability_profile, row.question_id), row);
    }
  }

  let turnAccumulator = { promptTokens: 0, cachedTokens: 0, completionTokens: 0, usd: 0 };
  const port = createOpenAiLiveMcpPort({
    spendCap: input.spendCap,
    apiKey: input.apiKey,
    ...(input.fetch === undefined ? {} : { fetch: input.fetch }),
    initialSpentUsd: priorSpentUsd,
    onTurnUsage: (receipt: OpenAiTurnUsageReceipt) => {
      turnAccumulator.promptTokens += receipt.promptTokens;
      turnAccumulator.cachedTokens += receipt.cachedTokens;
      turnAccumulator.completionTokens += receipt.completionTokens;
      turnAccumulator.usd += receipt.usd;
    }
  });

  let budgetStopped = false;
  for (const item of input.items) {
    const key = itemKey(item.caller_capability_profile, item.question_id);
    if (completedByKey.has(key)) continue;
    turnAccumulator = { promptTokens: 0, cachedTokens: 0, completionTokens: 0, usd: 0 };
    const started = performance.now();
    const sessionDir = join(input.workRoot, "sessions", openAiBatchDigest(key).slice(0, 24));
    mkdirSync(sessionDir, { recursive: true });

    let row: OpenAiLiveMcpCheckpointRow;
    try {
      const execution = await executeTextMcpConsumer(
        {
          config: item.config,
          root: sessionDir,
          query: {
            query_key: createHash("sha256").update(item.question, "utf8").digest("hex"),
            original_query: item.question,
            ...(item.interpretation_proposal === undefined
              ? {}
              : { interpretation_proposal: item.interpretation_proposal })
          },
          host_issued_initial_recall: item.host_issued_initial_recall,
          model_kind: "scripted",
          ceilings: item.ceilings,
          caller_capability_profile: item.caller_capability_profile,
          ...(item.question_date.length > 0 ? { question_date: item.question_date } : {}),
          ...(item.recall_dispatch_defaults === undefined
            ? {}
            : { recall_dispatch_defaults: item.recall_dispatch_defaults })
        },
        port
      );

      const answered = execution.terminal.outcome === "answered";
      row = {
        question_id: item.question_id,
        question_type: item.question_type,
        is_abstention: item.is_abstention,
        question: item.question,
        question_date: item.question_date,
        gold_answer: item.gold_answer,
        model_answer: execution.terminal.outcome === "answered" ? execution.terminal.text : "",
        caller_capability_profile: item.caller_capability_profile,
        terminal: execution.terminal,
        status: answered ? "answered" : "incomplete",
        consumer_model_calls: execution.consumer_model_calls,
        mcp_dispatches: execution.mcp_dispatches,
        prompt_tokens: turnAccumulator.promptTokens,
        cached_tokens: turnAccumulator.cachedTokens,
        completion_tokens: turnAccumulator.completionTokens,
        usd: turnAccumulator.usd,
        wall_ms: Math.round(performance.now() - started),
        ...(item.cohort === undefined ? {} : { cohort: item.cohort }),
        ...(item.category === undefined ? {} : { category: item.category })
      };
      if (execution.terminal.outcome === "model_failure" && execution.terminal.reason.includes("spend cap")) {
        budgetStopped = true;
        if (turnAccumulator.usd === 0) break;
      }
    } catch (error) {
      if (error instanceof AlayaError && error.code === "BUDGET_EXCEEDED") {
        budgetStopped = true;
        break;
      }
      throw error;
    }

    appendFileSync(checkpointPath, `${JSON.stringify(row)}\n`, "utf8");
    completedByKey.set(key, row);
    if (budgetStopped) break;
  }

  const orderedRows = input.items
    .map((item) => completedByKey.get(itemKey(item.caller_capability_profile, item.question_id)))
    .filter((row): row is OpenAiLiveMcpCheckpointRow => row !== undefined);
  writeFileSync(
    answeredPath,
    orderedRows.map((r) => JSON.stringify(r)).join("\n") + (orderedRows.length > 0 ? "\n" : ""),
    "utf8"
  );

  return {
    checkpointPath,
    answeredPath,
    rows: orderedRows,
    totalUsd: orderedRows.reduce((s, r) => s + r.usd, 0),
    totalPromptTokens: orderedRows.reduce((s, r) => s + r.prompt_tokens, 0),
    totalCachedTokens: orderedRows.reduce((s, r) => s + r.cached_tokens, 0),
    totalCompletionTokens: orderedRows.reduce((s, r) => s + r.completion_tokens, 0),
    budgetStopped
  };
}

function loadCheckpointRows(path: string): OpenAiLiveMcpCheckpointRow[] {
  if (!existsSync(path)) return [];
  const rows: OpenAiLiveMcpCheckpointRow[] = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    rows.push(JSON.parse(line) as OpenAiLiveMcpCheckpointRow);
  }
  return rows;
}
