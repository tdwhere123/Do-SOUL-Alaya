import { AlayaError } from "@do-soul/alaya-protocol";
import { executeProviderChatCompletion, ProviderChatCompletionError } from "@do-soul/alaya-engine-gateway";
import { QA_RETRYABLE_STATUSES, QaChatError, type QaChatConfig, type QaChatFn } from "../../runs/qa/qa-chat.js";
import { resolveQaContextCharCap } from "../../runs/qa/qa-answer-context.js";
import { buildAnswerPrompt, buildJudgePrompt, QA_READER_MAX_TOKENS } from "../../runs/qa/qa-harness.js";
import { QaExitReserveProtected, type QaChatPhase, type QaHostTaskState } from "../../runs/qa/qa-host-task-state.js";
import { estimateCompletionUsd, requireQaModelPricing, type CompletionCache, type CompletionCacheKey, type QaModelPricing } from "./cache.js";

const MAX_PAID_RETRIES = 3;
const RETRY_DELAYS_MS = [800, 2000, 4000] as const;
export const JUDGE_MAX_OUTPUT_TOKENS = 1600;

function upperPromptTokens(messages: CompletionCacheKey["messages"]): number {
  return Buffer.byteLength(JSON.stringify(messages), "utf8") + 256;
}

export function estimateQaExitUsd(input: Omit<Parameters<typeof buildJudgePrompt>[0], "modelAnswer"> &
  Pick<Parameters<typeof buildAnswerPrompt>[0], "questionDate">,
  answerPricing: QaModelPricing, judgePricing: QaModelPricing): number {
  const answer = buildAnswerPrompt({ ...input, context: "" });
  const judge = buildJudgePrompt({ ...input, modelAnswer: "" });
  const promptTokens = ({ system, user }: typeof answer) =>
    upperPromptTokens([{ role: "system", content: system }, { role: "user", content: user }]);
  // A UTF-16 context code unit can expand to six JSON bytes. The judge
  // quote allows 128 serialized bytes per Reader output token.
  return estimateCompletionUsd({
    prompt_tokens: promptTokens(answer) + 6 * resolveQaContextCharCap(), completion_tokens: QA_READER_MAX_TOKENS
  }, answerPricing) + estimateCompletionUsd({
    prompt_tokens: promptTokens(judge) + 128 * QA_READER_MAX_TOKENS, completion_tokens: JUDGE_MAX_OUTPUT_TOKENS
  }, judgePricing);
}

function isRetryableAttemptError(error: unknown): boolean {
  if (error instanceof ProviderChatCompletionError) {
    if (error.kind === "aborted") return false;
    if (error.kind === "timeout" || error.kind === "network_error" || error.kind === "body_read_error") return true;
    if (error.kind === "http_error" && error.httpStatus !== null) return QA_RETRYABLE_STATUSES.includes(error.httpStatus);
  }
  const msg = error instanceof Error ? error.message : String(error);
  const causeMsg = error instanceof Error && error.cause !== undefined ? (error.cause instanceof Error ? error.cause.message : String(error.cause)) : "";
  const detail = `${msg}\n${causeMsg}`;
  return detail.match(/\b\d{3}\b/gu)?.some((status) => QA_RETRYABLE_STATUSES.includes(Number(status))) === true ||
    /(?:ECONNRESET|ETIMEDOUT|UND_ERR_|timed out|timeout|fetch failed|network)/iu.test(detail);
}

function delayMs(ms: number): Promise<void> { return new Promise((resolve) => setTimeout(resolve, ms)); }

export function cachedChat(
  config: QaChatConfig, resolvedPricing: QaModelPricing | undefined, cache: CompletionCache,
  usdCap: number | undefined, defaultMaxOutputTokens: number, jsonObject: boolean
): (host: QaHostTaskState, phase: QaChatPhase, optionalReader?: boolean) => QaChatFn {
  return (host, phase, optionalReader) => async (system, user, options) => {
    const optional = phase === "task_contract" || phase === "task_proposal" || (phase === "reader" && optionalReader === true);
    const exit = !optional && (phase === "reader" || phase === "judge");
    const maxOutputTokens = options?.maxOutputTokens ?? defaultMaxOutputTokens;
    const key: CompletionCacheKey = {
      providerUrl: config.url, model: config.model, temperature: 0, maxTokens: maxOutputTokens, mode: "json", jsonObject,
      messages: [{ role: "system", content: system }, { role: "user", content: user }]
    };
    const hit = cache.get(key);
    if (hit !== undefined) {
      host.recordProvider(phase, { cacheHits: 1 });
      return hit;
    }
    if (usdCap !== undefined && usdCap <= 0) {
      if (optional) throw new QaExitReserveProtected();
      throw new AlayaError("CONFLICT", `usd cap exhausted before paid call: ${cache.stats.estimated_usd} >= ${usdCap}`);
    }
    const pricing = resolvedPricing ?? requireQaModelPricing(config.url, config.model);
    const upperInputTokens = upperPromptTokens(key.messages);
    const upperAttemptUsd = estimateCompletionUsd({ prompt_tokens: upperInputTokens, completion_tokens: maxOutputTokens }, pricing);
    let lastError: unknown;
    for (let attempt = 0; attempt <= MAX_PAID_RETRIES; attempt += 1) {
      if (optional && !host.canAffordOptionalStep(upperAttemptUsd).allowed) throw new QaExitReserveProtected();
      const credit = exit ? host.exitCredit(upperAttemptUsd) : 0;
      if (usdCap !== undefined && cache.stats.estimated_usd + upperAttemptUsd > usdCap) {
        throw new AlayaError("CONFLICT", `usd cap cannot fund paid attempt (${config.model}): ${cache.stats.estimated_usd} + ${upperAttemptUsd} > ${usdCap}`);
      }
      try { cache.reserveAttemptUsd(upperAttemptUsd, credit); }
      catch (error) {
        if (optional && error instanceof AlayaError && error.message.includes("usd cap")) throw new QaExitReserveProtected();
        throw error;
      }
      host.consumeExitCredit(credit);
      host.recordProvider(phase, { coldApiCalls: 1, reservedUsd: upperAttemptUsd });
      let settled = false;
      try {
        if (attempt === 0) options?.onAttemptAdmitted?.();
        const execution = await executeProviderChatCompletion({
          providerUrl: config.url, apiKey: config.apiKey, model: config.model,
          systemPrompt: system, userPrompt: user, temperature: 0, maxOutputTokens,
          timeoutMs: 90_000, mode: "json", jsonObject, env: process.env
        }, { maxRetries: 0, retryDelaysMs: [], retryHttpStatuses: [], retryNetworkErrors: false });
        const providerUsage = execution.result.usage;
        if (providerUsage !== undefined) {
          const billedUsage = {
            prompt_tokens: providerUsage.inputTokens,
            completion_tokens: Math.max(providerUsage.outputTokens, providerUsage.totalTokens - providerUsage.inputTokens)
          };
          const actualUsd = estimateCompletionUsd(billedUsage, pricing);
          cache.settleReservedAttempt(upperAttemptUsd, billedUsage, actualUsd);
          settled = true;
          host.recordProvider(phase, {
            settledUsd: actualUsd, promptTokens: billedUsage.prompt_tokens, completionTokens: billedUsage.completion_tokens
          });
          if (usdCap !== undefined && cache.stats.estimated_usd > usdCap) {
            throw new AlayaError("CONFLICT", `usd cap exceeded after call: ${cache.stats.estimated_usd} > ${usdCap}`);
          }
          cache.put(key, execution.result.text, billedUsage);
        } else {
          // Without validated provider usage, retain the full worst-case attempt reservation without refund.
          cache.settleUnmeteredAttempt();
          settled = true;
          host.recordProvider(phase, { unmeteredCalls: 1, settledUsd: upperAttemptUsd });
          if (usdCap !== undefined && cache.stats.estimated_usd > usdCap) {
            throw new AlayaError("CONFLICT", `usd cap exceeded after unmetered call: ${cache.stats.estimated_usd} > ${usdCap}`);
          }
          cache.put(key, execution.result.text);
        }
        return execution.result.text;
      } catch (error) {
        // Keep the worst-case reservation debited on failed provider attempts so retries remain strictly bounded.
        if (settled) throw error;
        cache.failReservedAttempt();
        host.recordProvider(phase, { failedAttempts: 1, settledUsd: upperAttemptUsd });
        lastError = error;
        if (!isRetryableAttemptError(error)) throw error;
        if (attempt >= MAX_PAID_RETRIES) {
          if (optionalReader === true) throw new QaChatError("Optional Reader upgrade exhausted provider retries", { cause: error });
          throw error;
        }
        await delayMs(RETRY_DELAYS_MS[attempt] ?? 800);
      }
    }
    throw lastError;
  };
}
