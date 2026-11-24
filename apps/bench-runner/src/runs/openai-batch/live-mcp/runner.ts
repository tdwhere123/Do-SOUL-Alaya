import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { AlayaError, IsoDatetimeStringSchema } from "@do-soul/alaya-protocol";
import { readBenchMcpToolOutput } from "../../../harness/daemon/runtime/daemon-mcp-support.js";
import { SemanticChainConfigSchema } from "../../recall-measurement/contract.js";
import {
  TextMcpCallerCapabilityProfileSchema,
  TextMcpActionProtocolSchema,
  TextMcpCeilingsSchema,
  TextMcpRecallDispatchDefaultsSchema,
  type TextMcpActionProtocol,
  TextMcpToolCatalogViewSchema
} from "../../recall-measurement/text-mcp-consumer/contract.js";
import { executeTextMcpConsumer } from "../../recall-measurement/text-mcp-consumer/execute.js";
import { accumulatePassageContext, buildCleanSynthesisPrompt } from "../../recall-measurement/text-mcp-consumer/passage-accumulator.js";
import { openAiBatchDigest } from "../plan.js";
import {
  createOpenAiLiveMcpPort,
  type OpenAiLiveMcpSpendCap,
  type OpenAiTurnUsageReceipt
} from "./openai-chat-port.js";

const StrictLiveMcpRecallDefaultsSchema = TextMcpRecallDispatchDefaultsSchema.extend({
  source_observed_at: IsoDatetimeStringSchema.optional()
});

export const OpenAiLiveMcpItemSchema = z
  .object({
    question_id: z.string().min(1),
    question_type: z.string().min(1),
    is_abstention: z.boolean().default(false),
    question: z.string().min(1),
    question_date: z.string().default(""),
    gold_answer: z.string().default(""),
    config: SemanticChainConfigSchema,
    caller_capability_profile: TextMcpCallerCapabilityProfileSchema.default("plain_query"),
    tool_catalog_view: TextMcpToolCatalogViewSchema.optional(),
    action_protocol: TextMcpActionProtocolSchema.optional(),
    arm_id: z.string().min(1).optional(),
    response_view: TextMcpRecallDispatchDefaultsSchema.shape.response_view,
    pin_response_view: TextMcpRecallDispatchDefaultsSchema.shape.pin_response_view,
    host_issued_initial_recall: z.boolean().default(false),
    ceilings: TextMcpCeilingsSchema.default({
      max_model_turns: 6,
      max_tool_calls: 4,
      max_input_bytes: 320 * 1024,
      max_output_bytes: 64_000,
      wall_ms: 180_000
    }),
    recall_dispatch_defaults: StrictLiveMcpRecallDefaultsSchema.optional(),
    interpretation_proposal: z.unknown().optional(),
    cohort: z.string().optional(),
    category: z.union([z.number().int(), z.string()]).optional()
  })
  .passthrough().refine(item => settingsAgree(item.response_view, item.recall_dispatch_defaults?.response_view) &&
    settingsAgree(item.pin_response_view, item.recall_dispatch_defaults?.pin_response_view), {
    message: "item view settings differ from recall_dispatch_defaults"
  });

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
  readonly tool_catalog_view?: "full" | "callable_read_only";
  readonly response_view?: "full" | "compact" | "passage";
  readonly pin_response_view?: boolean;
  readonly action_protocol?: TextMcpActionProtocol;
  readonly arm_id?: string;
  readonly terminal: unknown;
  readonly status: "answered" | "incomplete";
  readonly consumer_model_calls: number;
  readonly mcp_dispatches: number;
  readonly soul_recall_calls: number;
  readonly open_pointer_calls: number;
  readonly payload_continuation_calls: number;
  readonly public_errors: number;
  readonly ranked_results_gt0: number;
  readonly member_index_entries?: number;
  readonly coordinates_supplied: number;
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
  const itemByKey = new Map<string, OpenAiLiveMcpItem>();
  for (const item of input.items) {
    const key = checkpointKey(item);
    const existing = itemByKey.get(key);
    if (existing !== undefined && !variantsEqual(normalizeItemVariant(existing), normalizeItemVariant(item))) {
      throw new AlayaError("CONFLICT", `Duplicate item key ${key} requests conflicting surface variants`);
    }
    itemByKey.set(key, item);
  }
  let priorSpentUsd = 0;
  for (const row of priorRows) {
    priorSpentUsd += row.usd;
    const key = checkpointKey(row);
    const requested = itemByKey.get(key);
    if (requested !== undefined) {
      const requestedVariant = normalizeItemVariant(requested);
      const rowVariant = normalizeCheckpointVariant(row);
      if (!variantsEqual(rowVariant, requestedVariant)) {
        throw new AlayaError(
          "CONFLICT",
          `Checkpoint variant mismatch for ${key}: checkpoint has ${JSON.stringify(rowVariant)}, requested ${JSON.stringify(requestedVariant)}`
        );
      }
    }
    if (row.status === "answered" || input.retryIncomplete !== true) {
      completedByKey.set(key, row);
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
    const key = checkpointKey(item);
    if (completedByKey.has(key)) continue;
    turnAccumulator = { promptTokens: 0, cachedTokens: 0, completionTokens: 0, usd: 0 };
    const started = performance.now();
    const sessionDir = join(input.workRoot, "sessions", openAiBatchDigest(key).slice(0, 24));
    mkdirSync(sessionDir, { recursive: true });

    let row: OpenAiLiveMcpCheckpointRow;
    try {
      const effectiveDefaults = effectiveRecallDefaults(item);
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
          ...(item.tool_catalog_view === undefined ? {} : { tool_catalog_view: item.tool_catalog_view }),
          ...(item.action_protocol === undefined ? {} : { action_protocol: item.action_protocol }),
          ...(item.question_date.length > 0 ? { question_date: item.question_date } : {}),
          recall_dispatch_defaults: effectiveDefaults
        },
        port
      );
      writeFileSync(join(sessionDir, "execution.json"), `${JSON.stringify(execution)}\n`, "utf8");
      const variant = normalizeItemVariant(item);
      if (item.arm_id !== undefined || variant.action_protocol !== "json_object" || variant.response_view === "passage") {
        const synthesis = prepareSynthesisInput(item, execution.events);
        writeFileSync(join(sessionDir, "synthesis-input.json"), `${JSON.stringify(synthesis)}\n`, "utf8");
      }
      const telemetry = summarizeLiveMcpEvents(execution.events);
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
        tool_catalog_view: variant.tool_catalog_view,
        response_view: variant.response_view,
        ...(effectiveDefaults.pin_response_view === undefined ? {} : { pin_response_view: effectiveDefaults.pin_response_view }),
        ...(item.action_protocol === undefined ? {} : { action_protocol: item.action_protocol }),
        ...(item.arm_id === undefined ? {} : { arm_id: item.arm_id }),
        terminal: execution.terminal,
        status: answered ? "answered" : "incomplete",
        consumer_model_calls: execution.consumer_model_calls,
        mcp_dispatches: execution.mcp_dispatches,
        ...telemetry,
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
    .map((item) => completedByKey.get(checkpointKey(item)))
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

function prepareSynthesisInput(item: OpenAiLiveMcpItem, events: readonly Record<string, unknown>[]) {
  try {
    const accumulated = accumulatePassageContext(events, { workspaceId: item.config.workspace_id });
    const prompt = buildCleanSynthesisPrompt({ question: item.question, questionDate: item.question_date, accumulated });
    return { status: "ready", ...prompt, metrics: accumulated.metrics };
  } catch (error) {
    if (!(error instanceof AlayaError) || error.code !== "CONFLICT") throw error;
    // Keep metered direct execution checkpointable when its evidence cannot be synthesized.
    return { status: "integrity_conflict", reason: error.message };
  }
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

export function summarizeLiveMcpEvents(events: readonly Record<string, unknown>[]) {
  let soul_recall_calls = 0;
  let open_pointer_calls = 0;
  let payload_continuation_calls = 0;
  let public_errors = 0;
  let ranked_results_gt0 = 0;
  let member_index_entries = 0;
  let coordinates_supplied = 0;
  for (const event of events) {
    if (event.kind !== "mcp_call" && event.kind !== "host_setup") continue;
    if (event.response_state === "public_error") public_errors += 1;
    const args = isRecord(event.arguments) ? event.arguments : {};
    if (event.tool === "soul.recall") {
      soul_recall_calls += 1;
      if (args.payload_continuation !== undefined) payload_continuation_calls += 1;
      if (args.query_coordinates !== undefined || args.interpretation_proposal !== undefined) {
        coordinates_supplied += 1;
      }
      if (event.response_state === "received") {
        const output = readRecallOutput(event.envelope);
        const ranked = output?.items ?? output?.results;
        if (Array.isArray(ranked) && ranked.length > 0) {
          ranked_results_gt0 += 1;
        }
        const directory = output?.directory ?? output?.member_index;
        if (Array.isArray(directory)) {
          member_index_entries += directory.length;
        }
      }
    } else if (event.tool === "soul.open_pointer") {
      open_pointer_calls += 1;
    }
  }
  return {
    soul_recall_calls,
    open_pointer_calls,
    payload_continuation_calls,
    public_errors,
    ranked_results_gt0,
    member_index_entries,
    coordinates_supplied
  };
}

type RecallTelemetryOutput = Readonly<{
  readonly results?: readonly unknown[];
  readonly member_index?: readonly unknown[];
  readonly items?: readonly unknown[];
  readonly directory?: readonly unknown[];
}>;

function readRecallOutput(envelope: unknown): RecallTelemetryOutput | undefined {
  try {
    return readBenchMcpToolOutput<RecallTelemetryOutput>("soul.recall", envelope);
  } catch {
    if (!isRecord(envelope) || !Array.isArray(envelope.content)) return undefined;
    const first = envelope.content[0];
    if (!isRecord(first) || first.type !== "text" || typeof first.text !== "string") return undefined;
    try {
      const parsed = JSON.parse(first.text) as unknown;
      if (isRecord(parsed) && parsed.ok === true && isRecord(parsed.output)) {
        return parsed.output as RecallTelemetryOutput;
      }
    } catch {
      return undefined;
    }
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function settingsAgree<T>(left: T | undefined, right: T | undefined): boolean {
  return left === undefined || right === undefined || left === right;
}

function checkpointKey(item: Pick<OpenAiLiveMcpCheckpointRow, "question_id" | "caller_capability_profile" | "arm_id">): string {
  return `${item.arm_id ?? item.caller_capability_profile}:${item.question_id}`;
}

function effectiveRecallDefaults(item: OpenAiLiveMcpItem) {
  return {
    ...(item.recall_dispatch_defaults ?? {
      result_kind_view: "source_only" as const, source_observed_at: item.config.interpretation_clock
    }),
    ...(item.response_view === undefined ? {} : { response_view: item.response_view }),
    ...(item.pin_response_view === undefined ? {} : { pin_response_view: item.pin_response_view })
  };
}

function normalizeItemVariant(item: OpenAiLiveMcpItem) {
  return normalizeCheckpointVariant({ ...item, ...effectiveRecallDefaults(item) });
}

type VariantFields = Pick<OpenAiLiveMcpCheckpointRow,
  "tool_catalog_view" | "response_view" | "pin_response_view" | "action_protocol" | "caller_capability_profile" | "arm_id">;

function normalizeCheckpointVariant(row: VariantFields) {
  return {
    arm_id: row.arm_id ?? null,
    caller_capability_profile: row.caller_capability_profile,
    tool_catalog_view: row.tool_catalog_view ?? "full",
    response_view: row.response_view ?? "full",
    pin_response_view: row.pin_response_view ?? false,
    action_protocol: row.action_protocol ?? "json_object"
  };
}

function variantsEqual(left: ReturnType<typeof normalizeCheckpointVariant>, right: ReturnType<typeof normalizeCheckpointVariant>): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}
