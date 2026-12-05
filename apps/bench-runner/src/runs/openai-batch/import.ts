import { AlayaError } from "@do-soul/alaya-protocol";
import type {
  OpenAiBatchInvocation,
  OpenAiBatchJob,
  OpenAiBatchState,
  OpenAiBatchUsage
} from "./contract.js";
import { asRecord } from "./http.js";
import { computeOpenAiBatchUsd, openAiBatchDigest, parseOpenAiUsage } from "./plan.js";
import { terminalOpenAiBatchStates } from "./remote-operation.js";
import {
  publishRetainedOpenAiErrorFile,
  publishRetainedOpenAiOutput,
  readRetainedOpenAiErrorFile,
  readRetainedOpenAiOutput,
  saveOpenAiBatchState
} from "./store.js";

interface ParsedBatchResultLine {
  readonly customId: string;
  readonly statusCode: number | null;
  readonly body: Record<string, unknown> | undefined;
  readonly errorMessage: string | undefined;
  readonly rawEntry: Record<string, unknown>;
}

export async function importOpenAiBatchJob(
  input: OpenAiBatchInvocation,
  state: OpenAiBatchState,
  job: OpenAiBatchJob
): Promise<void> {
  if (!terminalOpenAiBatchStates.has(job.status)) return;
  if (job.remoteJob === undefined || job.inputFile === undefined) return;
  const lease = input.lease!;
  if (job.outputFile === undefined && job.errorFile === undefined) {
    for (const key of job.lineKeys) {
      job.outcomes[key] ??= { status: "failed", reason: `remote job ${job.status} without output` };
    }
    saveOpenAiBatchState(lease, input.plan, state);
    return;
  }

  const rawOutput = job.outputFile === undefined ? undefined : await retainOutput(input, job);
  const rawError = job.errorFile === undefined ? undefined : await retainErrorFile(input, job);
  saveOpenAiBatchState(lease, input.plan, state);

  const outputEntries = parseInventorySafe(rawOutput, job, "output");
  const errorEntries = parseInventorySafe(rawError, job, "error");
  if (outputEntries.error !== undefined) {
    quarantineUnsettledLines(job, outputEntries.error);
    job.usageUnknown = true;
    job.diagnostic = outputEntries.error;
    saveOpenAiBatchState(lease, input.plan, state);
    return;
  }

  settleJobUsage(input, job, outputEntries.entries, errorEntries.entries);
  saveOpenAiBatchState(lease, input.plan, state);

  for (const key of job.lineKeys) {
    input.signal?.throwIfAborted();
    lease.assertOwned();
    if (job.outcomes[key] !== undefined) continue;
    await importOneCustomId(input, job, key, outputEntries.entries.get(key), errorEntries.entries.get(key));
    saveOpenAiBatchState(lease, input.plan, state);
  }
}

async function retainOutput(input: OpenAiBatchInvocation, job: OpenAiBatchJob): Promise<string> {
  const lease = input.lease!;
  const raw = readRetainedOpenAiOutput(lease, job) ?? (await input.http.download(job.outputFile!, input.signal));
  lease.assertOwned();
  job.rawOutputSha256 = publishRetainedOpenAiOutput(lease, job, raw);
  return raw;
}

async function retainErrorFile(input: OpenAiBatchInvocation, job: OpenAiBatchJob): Promise<string> {
  const lease = input.lease!;
  const raw = readRetainedOpenAiErrorFile(lease, job) ?? (await input.http.download(job.errorFile!, input.signal));
  lease.assertOwned();
  job.rawErrorSha256 = publishRetainedOpenAiErrorFile(lease, job, raw);
  return raw;
}

function parseInventorySafe(
  raw: string | undefined,
  job: OpenAiBatchJob,
  kind: "output" | "error"
): { readonly entries: Map<string, ParsedBatchResultLine>; readonly error?: string } {
  if (raw === undefined) return { entries: new Map() };
  try {
    return { entries: parseOpenAiOutputInventory(raw, job) };
  } catch (cause) {
    return {
      entries: new Map(),
      error: cause instanceof Error ? cause.message : `OpenAI Batch ${kind} file failed validation`
    };
  }
}

export function parseOpenAiOutputInventory(
  raw: string,
  job: Pick<OpenAiBatchJob, "lineKeys">
): Map<string, ParsedBatchResultLine> {
  const allowed = new Set(job.lineKeys);
  const result = new Map<string, ParsedBatchResultLine>();
  for (const line of raw.split("\n")) {
    if (line.trim() === "") continue;
    const entry = asRecord(JSON.parse(line), "batch output line");
    const customId = entry.custom_id;
    if (typeof customId !== "string" || !allowed.has(customId)) {
      throw new AlayaError("CONFLICT", `foreign OpenAI Batch custom_id: ${String(customId)}`);
    }
    if (result.has(customId)) {
      throw new AlayaError("CONFLICT", `duplicate OpenAI Batch custom_id: ${customId}`);
    }
    result.set(customId, decodeBatchResultLine(customId, entry));
  }
  return result;
}

function decodeBatchResultLine(customId: string, entry: Record<string, unknown>): ParsedBatchResultLine {
  const response = entry.response === undefined || entry.response === null
    ? undefined
    : asRecord(entry.response, "batch line response");
  const statusCode = response !== undefined && typeof response.status_code === "number" ? response.status_code : null;
  const body = response?.body !== undefined && response.body !== null ? asRecord(response.body, "response body") : undefined;
  const topError = entry.error !== undefined && entry.error !== null ? asRecord(entry.error, "batch error") : undefined;
  const bodyError = body?.error !== undefined && body.error !== null ? asRecord(body.error, "response body error") : undefined;
  const errorObj = topError ?? bodyError;
  const errorMessage = errorObj !== undefined
    ? `${typeof errorObj.code === "string" ? `${errorObj.code}: ` : ""}${typeof errorObj.message === "string" ? errorObj.message : "provider error"}`
    : statusCode !== null && statusCode !== 200
      ? `HTTP ${statusCode}`
      : undefined;
  return { customId, statusCode, body, errorMessage, rawEntry: entry };
}

function settleJobUsage(
  input: OpenAiBatchInvocation,
  job: OpenAiBatchJob,
  outputEntries: ReadonlyMap<string, ParsedBatchResultLine>,
  errorEntries: ReadonlyMap<string, ParsedBatchResultLine>
): void {
  let promptTokens = 0;
  let cachedTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  let unknown = false;

  for (const key of job.lineKeys) {
    const out = outputEntries.get(key);
    const err = errorEntries.get(key);
    if (out === undefined && err === undefined) {
      unknown = true;
      continue;
    }
    const line = out ?? err!;
    const usage = line.body === undefined ? undefined : parseOpenAiUsage(line.body.usage);
    if (usage === undefined) {
      if (line.statusCode === 200) unknown = true;
      continue;
    }
    promptTokens += usage.promptTokens;
    cachedTokens += usage.cachedTokens;
    completionTokens += usage.completionTokens;
    totalTokens += usage.totalTokens;
  }

  const aggregate: OpenAiBatchUsage = { promptTokens, cachedTokens, completionTokens, totalTokens };
  job.usage = aggregate;
  job.actualUsd = computeOpenAiBatchUsd(aggregate, input.plan.limits);
  job.usageUnknown = unknown;
}

async function importOneCustomId(
  input: OpenAiBatchInvocation,
  job: OpenAiBatchJob,
  customId: string,
  outEntry: ParsedBatchResultLine | undefined,
  errEntry: ParsedBatchResultLine | undefined
): Promise<void> {
  if (outEntry === undefined && errEntry === undefined) {
    job.outcomes[customId] = { status: "failed", reason: "missing provider result" };
    return;
  }
  const entry = outEntry ?? errEntry!;
  if (entry.errorMessage !== undefined || entry.statusCode !== 200 || entry.body === undefined) {
    job.outcomes[customId] = {
      status: "failed",
      reason: entry.errorMessage ?? `non-200 batch response (${String(entry.statusCode)})`
    };
    return;
  }
  const decoded = decodeChatCompletionBody(entry.body);
  if ("error" in decoded) {
    job.outcomes[customId] = { status: "quarantined", reason: decoded.error };
    return;
  }
  if (decoded.finishReason !== "stop") {
    job.outcomes[customId] = {
      status: "quarantined",
      reason: `OpenAI completion truncated or incomplete: finish_reason=${String(decoded.finishReason)}`
    };
    return;
  }
  if (decoded.usage !== undefined && decoded.usage.completionTokens > input.plan.limits.maxOutputTokens) {
    job.outcomes[customId] = { status: "quarantined", reason: "completion tokens exceeded maxOutputTokens" };
    return;
  }
  const line = input.plan.lines.find((candidate) => candidate.customId === customId);
  if (line === undefined || job.remoteJob === undefined || job.inputFile === undefined || job.rawOutputSha256 === undefined) {
    throw new AlayaError("CONFLICT", "OpenAI Batch admission lost retained line binding");
  }
  const usd = decoded.usage === undefined ? undefined : computeOpenAiBatchUsd(decoded.usage, input.plan.limits);
  const outcome = await input.importLine({
    line,
    content: decoded.content,
    provenance: {
      transport: "openai-batch",
      job: job.remoteJob,
      localJobId: job.id,
      inputFile: job.inputFile,
      inputSha256: job.inputSha256,
      outputSha256: job.rawOutputSha256,
      responseSha256: openAiBatchDigest(JSON.stringify(entry.rawEntry)),
      finishReason: decoded.finishReason,
      ...(decoded.usage === undefined ? {} : { usage: decoded.usage }),
      ...(usd === undefined ? {} : { usd })
    }
  });
  input.lease!.assertOwned();
  input.signal?.throwIfAborted();
  job.outcomes[customId] = outcome ?? { status: "admitted" };
}

function decodeChatCompletionBody(body: Record<string, unknown>):
  | { readonly content: string; readonly finishReason: string | null; readonly usage?: OpenAiBatchUsage }
  | { readonly error: string } {
  const choices = body.choices;
  if (!Array.isArray(choices) || choices.length !== 1) {
    return { error: "OpenAI Batch response requires exactly one choice" };
  }
  const choice = choices[0];
  if (choice === null || typeof choice !== "object" || Array.isArray(choice)) {
    return { error: "OpenAI Batch choice is malformed" };
  }
  const choiceRec = choice as Record<string, unknown>;
  const message = choiceRec.message;
  if (message === null || typeof message !== "object" || Array.isArray(message)) {
    return { error: "OpenAI Batch choice message is missing" };
  }
  const content = (message as Record<string, unknown>).content;
  if (typeof content !== "string") {
    return { error: "OpenAI Batch response content is not a string" };
  }
  const finishReason = typeof choiceRec.finish_reason === "string" && choiceRec.finish_reason.length > 0
    ? choiceRec.finish_reason
    : null;
  const usage = parseOpenAiUsage(body.usage);
  return { content, finishReason, ...(usage === undefined ? {} : { usage }) };
}

function quarantineUnsettledLines(job: OpenAiBatchJob, reason: string): void {
  for (const key of job.lineKeys) {
    if (job.outcomes[key]?.status !== "admitted") {
      job.outcomes[key] = { status: "quarantined", reason };
    }
  }
}
