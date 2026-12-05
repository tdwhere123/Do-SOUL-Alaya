import type { OpenAiBatchLimits } from "../../../runs/openai-batch/contract.js";

export const BATCH_QA_LIMITS: OpenAiBatchLimits = {
  maxJobs: 4,
  maxRequestsPerJob: 50,
  maxFileBytes: 4_000_000,
  maxInputTokensPerJob: 1_000_000,
  maxEnqueuedTokens: 1_000_000,
  maxOutputTokens: 512,
  maxUsd: 5.0,
  inputUsdPerMillion: 0.075,
  outputUsdPerMillion: 0.3,
  cachedInputUsdPerMillion: 0.0375,
  deadlineMs: 60_000,
  requestTimeoutMs: 5_000,
  maxPolls: 5
};
