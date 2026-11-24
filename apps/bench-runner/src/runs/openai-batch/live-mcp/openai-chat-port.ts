import { z } from "zod";
import { AlayaError } from "@do-soul/alaya-protocol";
import type { TextMcpModelRequest, TextMcpModelResult, TextMcpScriptedPort } from "../../recall-measurement/text-mcp-consumer/contract.js";
import { asRecord, normalizeOpenAiEndpoint, readBoundedResponse } from "../http.js";
import { MAX_OPENAI_BATCH_ARTIFACT_BYTES, parseOpenAiUsage } from "../plan.js";

const MILLION = 1_000_000;
const RETRYABLE_HTTP_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

export const OpenAiLiveMcpSpendCapSchema = z
  .object({
    model: z.string().min(1).default("gpt-4o-mini"),
    endpoint: z.string().url().default("https://api.openai.com/v1"),
    maxUsd: z.number().nonnegative().finite(),
    inputUsdPerMillion: z.number().nonnegative().finite(),
    cachedInputUsdPerMillion: z.number().nonnegative().finite().optional(),
    outputUsdPerMillion: z.number().nonnegative().finite(),
    maxOutputTokens: z.number().int().positive().safe().default(1024),
    requestTimeoutMs: z.number().int().positive().safe().default(60_000),
    maxRetries: z.number().int().nonnegative().safe().default(5),
    retryBaseMs: z.number().int().nonnegative().safe().default(1000)
  })
  .strict();

export type OpenAiLiveMcpSpendCap = z.infer<typeof OpenAiLiveMcpSpendCapSchema>;

export interface OpenAiTurnUsageReceipt {
  readonly promptTokens: number;
  readonly cachedTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
  readonly usd: number;
  readonly retries: number;
}

export interface OpenAiLiveMcpPort extends TextMcpScriptedPort {
  spentUsd(): number;
  totals(): {
    readonly promptTokens: number;
    readonly cachedTokens: number;
    readonly completionTokens: number;
    readonly usd: number;
    readonly calls: number;
  };
}

export function createOpenAiLiveMcpPort(input: {
  readonly spendCap: OpenAiLiveMcpSpendCap;
  readonly apiKey: string;
  readonly fetch?: typeof fetch;
  readonly initialSpentUsd?: number;
  readonly onTurnUsage?: (receipt: OpenAiTurnUsageReceipt) => void;
}): OpenAiLiveMcpPort {
  const cap = OpenAiLiveMcpSpendCapSchema.parse(input.spendCap);
  const endpoint = normalizeOpenAiEndpoint(cap.endpoint);
  const completionsUrl = `${endpoint.href.replace(/\/+$/u, "")}/chat/completions`;
  const fetchImpl = input.fetch ?? fetch;

  let cumulativeUsd = input.initialSpentUsd ?? 0;
  let totalPromptTokens = 0;
  let totalCachedTokens = 0;
  let totalCompletionTokens = 0;
  let totalCalls = 0;

  return {
    spentUsd: () => cumulativeUsd,
    totals: () => ({
      promptTokens: totalPromptTokens,
      cachedTokens: totalCachedTokens,
      completionTokens: totalCompletionTokens,
      usd: cumulativeUsd,
      calls: totalCalls
    }),
    complete: async (request: TextMcpModelRequest): Promise<TextMcpModelResult> => {
      const payload = {
        model: cap.model,
        temperature: 0,
        max_completion_tokens: cap.maxOutputTokens,
        ...(request.responseFormat !== undefined ? { response_format: request.responseFormat }
          : request.messages === undefined ? { response_format: { type: "json_object" } } : {}),
        messages: request.messages ?? [
          { role: "system" as const, content: request.systemPrompt },
          { role: "user" as const, content: request.userPrompt }
        ],
        ...(request.tools === undefined || request.tools.length === 0 ? {} : {
          tools: request.tools,
          ...(request.toolChoice === undefined ? {} : { tool_choice: request.toolChoice }),
          ...(request.parallelToolCalls === undefined ? {} : { parallel_tool_calls: request.parallelToolCalls })
        })
      };
      const bodyJson = JSON.stringify(payload);
      const upperInputTokens = Buffer.byteLength(bodyJson, "utf8") + 256;
      const upperTurnUsd =
        (upperInputTokens * cap.inputUsdPerMillion + cap.maxOutputTokens * cap.outputUsdPerMillion) / MILLION;
      if (cumulativeUsd + upperTurnUsd > cap.maxUsd) {
        throw new AlayaError(
          "BUDGET_EXCEEDED",
          `OpenAI live MCP spend cap reached (spent=${cumulativeUsd.toFixed(6)}, upper_next=${upperTurnUsd.toFixed(6)}, max=${cap.maxUsd})`
        );
      }

      const { responseJson, retries } = await fetchWithRetry({
        url: completionsUrl,
        bodyJson,
        apiKey: input.apiKey,
        fetchImpl,
        timeoutMs: cap.requestTimeoutMs,
        maxRetries: cap.maxRetries,
        retryBaseMs: cap.retryBaseMs,
        ...(request.abortSignal === undefined ? {} : { abortSignal: request.abortSignal })
      });

      const usage = parseOpenAiUsage(responseJson.usage);
      const turnUsd = computeLiveUsd(usage, cap);
      cumulativeUsd += turnUsd;
      totalCalls += 1;
      if (usage !== undefined) {
        totalPromptTokens += usage.promptTokens;
        totalCachedTokens += usage.cachedTokens;
        totalCompletionTokens += usage.completionTokens;
        input.onTurnUsage?.({ ...usage, usd: turnUsd, retries });
      }
      return decodeChatCompletion(responseJson, request.messages !== undefined);
    }
  };
}

function computeLiveUsd(
  usage: ReturnType<typeof parseOpenAiUsage>,
  cap: OpenAiLiveMcpSpendCap
): number {
  if (usage === undefined) return 0;
  const uncached = Math.max(0, usage.promptTokens - usage.cachedTokens);
  const cachedRate = cap.cachedInputUsdPerMillion ?? cap.inputUsdPerMillion;
  return (
    (uncached * cap.inputUsdPerMillion +
      usage.cachedTokens * cachedRate +
      usage.completionTokens * cap.outputUsdPerMillion) /
    MILLION
  );
}

async function fetchWithRetry(input: {
  readonly url: string;
  readonly bodyJson: string;
  readonly apiKey: string;
  readonly fetchImpl: typeof fetch;
  readonly timeoutMs: number;
  readonly maxRetries: number;
  readonly retryBaseMs: number;
  readonly abortSignal?: AbortSignal;
}): Promise<{ readonly responseJson: Record<string, unknown>; readonly retries: number }> {
  let attempt = 0;
  while (true) {
    input.abortSignal?.throwIfAborted();
    const signal =
      input.abortSignal === undefined
        ? AbortSignal.timeout(input.timeoutMs)
        : AbortSignal.any([input.abortSignal, AbortSignal.timeout(input.timeoutMs)]);
    let response: Response;
    try {
      response = await input.fetchImpl(input.url, {
        method: "POST",
        redirect: "error",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${input.apiKey}`
        },
        body: input.bodyJson,
        signal
      });
    } catch (error) {
      if (input.abortSignal?.aborted) throw error;
      if (attempt < input.maxRetries) {
        await sleepMs(backoffMs(attempt, input.retryBaseMs, null), input.abortSignal);
        attempt += 1;
        continue;
      }
      throw new AlayaError("UNAVAILABLE", `OpenAI live MCP request failed: ${error instanceof Error ? error.message : String(error)}`);
    }

    if (response.ok) {
      const raw = await readBoundedResponse(response, MAX_OPENAI_BATCH_ARTIFACT_BYTES);
      return { responseJson: asRecord(JSON.parse(raw), "chat completion"), retries: attempt };
    }

    const retryAfter = response.headers.get("retry-after");
    await response.body?.cancel().catch(() => undefined);
    if (RETRYABLE_HTTP_STATUSES.has(response.status) && attempt < input.maxRetries) {
      await sleepMs(backoffMs(attempt, input.retryBaseMs, retryAfter), input.abortSignal);
      attempt += 1;
      continue;
    }
    throw new AlayaError(
      RETRYABLE_HTTP_STATUSES.has(response.status) ? "UNAVAILABLE" : "VALIDATION",
      `OpenAI live MCP HTTP ${response.status}`,
      { statusCode: response.status }
    );
  }
}

function backoffMs(attempt: number, baseMs: number, retryAfterHeader: string | null): number {
  if (retryAfterHeader !== null) {
    const seconds = Number(retryAfterHeader);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(60_000, Math.ceil(seconds * 1000));
    }
  }
  return Math.min(60_000, baseMs * 2 ** attempt);
}

function sleepMs(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new AlayaError("CANCELLED", "OpenAI live MCP backoff aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function decodeChatCompletion(body: Record<string, unknown>, native: boolean): TextMcpModelResult {
  const choices = body.choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    throw new AlayaError("VALIDATION", "OpenAI live MCP response missing choices");
  }
  const choice = asRecord(choices[0], "choice");
  const message = asRecord(choice.message, "choice.message");
  if (typeof message.content !== "string" && !(native && message.content == null)) {
    throw new AlayaError("VALIDATION", "OpenAI live MCP message content is not a string");
  }
  const finishReason = typeof choice.finish_reason === "string" && choice.finish_reason.length > 0
    ? choice.finish_reason
    : null;
  return {
    text: typeof message.content === "string" ? message.content : "",
    finishReason,
    ...(native ? {
      messageContent: typeof message.content === "string" ? message.content : null,
      ...(typeof message.refusal === "string" && message.refusal.length > 0 ? { refusal: message.refusal } : {}),
      ...(message.tool_calls === undefined ? {} : { toolCalls: message.tool_calls })
    } : {})
  };
}
