import { createHash } from "node:crypto";
import { AlayaError } from "@do-soul/alaya-protocol";
import {
  OpenAiBatchLimitsSchema,
  type OpenAiBatchJob,
  type OpenAiBatchLimits,
  type OpenAiBatchLine,
  type OpenAiBatchPlan,
  type OpenAiBatchUsage
} from "./contract.js";
import { asRecord } from "./http.js";

export const MAX_OPENAI_BATCH_ARTIFACT_BYTES = 64 * 1024 * 1024;
const MILLION = 1_000_000;

export const openAiBatchDigest = (text: string): string =>
  createHash("sha256").update(text, "utf8").digest("hex");

export function encodeOpenAiBatchLines(lines: readonly OpenAiBatchLine[]): string {
  return lines
    .map((line) =>
      `${JSON.stringify({
        custom_id: line.customId,
        method: "POST",
        url: "/v1/chat/completions",
        body: line.body
      })}\n`
    )
    .join("");
}

export function canonicalOpenAiBatchPlan(plan: OpenAiBatchPlan): OpenAiBatchPlan {
  if (plan === null || typeof plan !== "object") {
    throw new AlayaError("VALIDATION", "OpenAI Batch plan must be an object");
  }
  const limits = OpenAiBatchLimitsSchema.parse(plan.limits);
  if (limits.maxFileBytes > MAX_OPENAI_BATCH_ARTIFACT_BYTES) {
    throw new AlayaError("VALIDATION", "OpenAI Batch file cap exceeds local bounded artifact limit");
  }
  if (!/^[a-f0-9]{64}$/u.test(plan.identity)) {
    throw new AlayaError("VALIDATION", "OpenAI Batch plan identity must be a SHA-256");
  }
  if (typeof plan.workload !== "string" || plan.workload.trim().length === 0) {
    throw new AlayaError("VALIDATION", "OpenAI Batch plan workload must be non-empty");
  }
  if (typeof plan.model !== "string" || plan.model.trim().length === 0) {
    throw new AlayaError("VALIDATION", "OpenAI Batch plan model must be non-empty");
  }
  const customIds = new Set<string>();
  const units = new Set<string>();
  const lines = [...plan.lines].sort((a, b) => (a.customId < b.customId ? -1 : a.customId > b.customId ? 1 : 0));
  for (const line of lines) {
    validateBatchLine(line, plan.model, limits.maxOutputTokens, customIds, units);
  }
  const captured = structuredClone({ ...plan, limits, lines });
  if (Buffer.byteLength(JSON.stringify(captured), "utf8") > MAX_OPENAI_BATCH_ARTIFACT_BYTES) {
    throw new AlayaError("VALIDATION", "OpenAI Batch plan exceeds bounded artifact limit");
  }
  return captured;
}

function validateBatchLine(
  line: OpenAiBatchLine,
  planModel: string,
  maxOutputTokens: number,
  customIds: Set<string>,
  units: Set<string>
): void {
  if (
    !/^[a-zA-Z0-9_-]{1,64}$/u.test(line.customId) ||
    customIds.has(line.customId) ||
    !/^[a-f0-9]{64}$/u.test(line.requestSha256) ||
    line.unitKeys.length === 0 ||
    line.body.model !== planModel ||
    line.body.max_completion_tokens !== maxOutputTokens ||
    line.body.messages.length === 0
  ) {
    throw new AlayaError("VALIDATION", `invalid or duplicate OpenAI Batch line ${line.customId}`);
  }
  customIds.add(line.customId);
  for (const unit of line.unitKeys) {
    if (!unit || units.has(unit)) {
      throw new AlayaError("VALIDATION", `duplicate or missing OpenAI Batch unit identity ${unit}`);
    }
    units.add(unit);
  }
}

export function prepareOpenAiBatchJobs(plan: OpenAiBatchPlan): OpenAiBatchJob[] {
  const groups: OpenAiBatchLine[][] = [];
  let current: OpenAiBatchLine[] = [];
  let bytes = 0;
  let tokens = 0;
  for (const line of plan.lines) {
    const nextBytes = Buffer.byteLength(encodeOpenAiBatchLines([line]), "utf8");
    const nextTokens = inputTokenBound([line]);
    if (!fits(current.length + 1, bytes + nextBytes, tokens + nextTokens, plan.limits)) {
      if (current.length > 0) groups.push(current);
      current = [];
      bytes = 0;
      tokens = 0;
      if (!fits(1, nextBytes, nextTokens, plan.limits)) {
        throw new AlayaError("VALIDATION", `OpenAI Batch line ${line.customId} exceeds a request/file/token cap`);
      }
    }
    current.push(line);
    bytes += nextBytes;
    tokens += nextTokens;
  }
  if (current.length > 0) groups.push(current);
  if (groups.length > plan.limits.maxJobs) {
    throw new AlayaError("BUDGET_EXCEEDED", "OpenAI Batch plan exceeds job cap");
  }
  const jobs = groups.map((lines) => buildPreparedJob(plan, lines));
  const totalBoundUsd = jobs.reduce((sum, job) => sum + job.costBoundUsd, 0);
  if (totalBoundUsd > plan.limits.maxUsd) {
    throw new AlayaError("BUDGET_EXCEEDED", "OpenAI Batch plan exceeds conservative spend ceiling");
  }
  return jobs;
}

function buildPreparedJob(plan: OpenAiBatchPlan, lines: readonly OpenAiBatchLine[]): OpenAiBatchJob {
  const wire = encodeOpenAiBatchLines(lines);
  const boundTokens = inputTokenBound(lines);
  const inputSha256 = openAiBatchDigest(wire);
  const id = openAiBatchDigest(JSON.stringify({ plan: plan.identity, inputSha256 }));
  const costBoundUsd =
    (boundTokens * plan.limits.inputUsdPerMillion +
      lines.length * plan.limits.maxOutputTokens * plan.limits.outputUsdPerMillion) /
    MILLION;
  return {
    id,
    displayName: `alaya-openai-${id.slice(0, 16)}`,
    lineKeys: lines.map((line) => line.customId),
    inputSha256,
    inputBytes: Buffer.byteLength(wire, "utf8"),
    inputTokenBound: boundTokens,
    costBoundUsd,
    status: "prepared",
    polls: 0,
    outcomes: {},
    usageUnknown: true
  };
}

function inputTokenBound(lines: readonly OpenAiBatchLine[]): number {
  return lines.reduce(
    (sum, line) => sum + Buffer.byteLength(JSON.stringify(line.body), "utf8") + 256,
    0
  );
}

function fits(lines: number, bytes: number, tokens: number, limits: OpenAiBatchLimits): boolean {
  return (
    lines <= limits.maxRequestsPerJob &&
    bytes <= limits.maxFileBytes &&
    tokens <= limits.maxInputTokensPerJob &&
    tokens <= limits.maxEnqueuedTokens
  );
}

/** Extract prompt/cached/completion tokens from an OpenAI chat completion usage object. */
export function parseOpenAiUsage(rawUsage: unknown): OpenAiBatchUsage | undefined {
  if (rawUsage === undefined || rawUsage === null) return undefined;
  const usage = asRecord(rawUsage, "usage");
  const promptTokens = usage.prompt_tokens;
  const completionTokens = usage.completion_tokens;
  const totalTokens = usage.total_tokens;
  if (
    !isSafeNonnegativeInt(promptTokens) ||
    !isSafeNonnegativeInt(completionTokens) ||
    !isSafeNonnegativeInt(totalTokens)
  ) {
    return undefined;
  }
  let cachedTokens = 0;
  if (usage.prompt_tokens_details !== undefined && usage.prompt_tokens_details !== null) {
    const details = asRecord(usage.prompt_tokens_details, "prompt_tokens_details");
    if (details.cached_tokens !== undefined) {
      if (!isSafeNonnegativeInt(details.cached_tokens) || details.cached_tokens > promptTokens) {
        return undefined;
      }
      cachedTokens = details.cached_tokens;
    }
  }
  return { promptTokens, cachedTokens, completionTokens, totalTokens };
}

/** Compute USD from OpenAI usage and per-million rates. */
export function computeOpenAiBatchUsd(
  usage: OpenAiBatchUsage,
  limits: Pick<OpenAiBatchLimits, "inputUsdPerMillion" | "outputUsdPerMillion" | "cachedInputUsdPerMillion">
): number {
  const uncachedPrompt = Math.max(0, usage.promptTokens - usage.cachedTokens);
  const cachedRate = limits.cachedInputUsdPerMillion ?? limits.inputUsdPerMillion;
  return (
    (uncachedPrompt * limits.inputUsdPerMillion +
      usage.cachedTokens * cachedRate +
      usage.completionTokens * limits.outputUsdPerMillion) /
    MILLION
  );
}

function isSafeNonnegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
