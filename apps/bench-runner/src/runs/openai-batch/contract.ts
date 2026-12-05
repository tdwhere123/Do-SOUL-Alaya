import { z } from "zod";
import type { ExtractionCacheWriteLease } from "../extraction/fill/manifest/fill-root-guard.js";

export type OpenAiBatchOperation =
  | "prepare"
  | "submit"
  | "status"
  | "resume"
  | "import"
  | "cancel"
  | "reconcile";

export type OpenAiBatchJobStatus =
  | "prepared"
  | "uploading"
  | "uploaded"
  | "submission_unknown"
  | "submitted"
  | "running"
  | "succeeded"
  | "failed"
  | "cancel_requested"
  | "cancelled"
  | "expired";

export interface OpenAiBatchLineOutcome {
  readonly status: "admitted" | "failed" | "quarantined";
  readonly reason?: string;
}

export interface OpenAiBatchQuarantineOutcome {
  readonly status: "quarantined" | "failed";
  readonly reason?: string;
}

export interface OpenAiBatchUsage {
  readonly promptTokens: number;
  readonly cachedTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
}

export interface OpenAiChatMessage {
  readonly role: "system" | "user" | "assistant";
  readonly content: string;
}

export interface OpenAiChatCompletionBody {
  readonly model: string;
  readonly messages: readonly OpenAiChatMessage[];
  readonly temperature?: number;
  readonly max_completion_tokens: number;
  readonly response_format?:
    | { readonly type: "json_object" }
    | {
        readonly type: "json_schema";
        readonly json_schema: {
          readonly name: string;
          readonly strict: true;
          readonly schema: Record<string, unknown>;
        };
      };
}

export interface OpenAiBatchLine {
  readonly customId: string;
  readonly unitKeys: readonly string[];
  readonly requestSha256: string;
  readonly body: OpenAiChatCompletionBody;
}

export interface OpenAiBatchLimits {
  readonly maxJobs: number;
  readonly maxRequestsPerJob: number;
  readonly maxFileBytes: number;
  readonly maxInputTokensPerJob: number;
  readonly maxEnqueuedTokens: number;
  readonly maxOutputTokens: number;
  readonly maxUsd: number;
  readonly inputUsdPerMillion: number;
  readonly outputUsdPerMillion: number;
  readonly cachedInputUsdPerMillion?: number;
  readonly deadlineMs: number;
  readonly requestTimeoutMs: number;
  readonly maxPolls: number;
}

export interface OpenAiBatchPlan {
  readonly identity: string;
  readonly workload: string;
  readonly model: string;
  readonly lines: readonly OpenAiBatchLine[];
  readonly limits: OpenAiBatchLimits;
}

export interface OpenAiBatchJob {
  readonly id: string;
  readonly displayName: string;
  readonly lineKeys: readonly string[];
  readonly inputSha256: string;
  readonly inputBytes: number;
  readonly inputTokenBound: number;
  readonly costBoundUsd: number;
  status: OpenAiBatchJobStatus;
  inputFile?: string;
  remoteJob?: string;
  outputFile?: string;
  errorFile?: string;
  submittedAt?: number;
  polls: number;
  cancelRequested?: boolean;
  rawOutputSha256?: string;
  rawErrorSha256?: string;
  outcomes: Record<string, OpenAiBatchLineOutcome>;
  usage?: OpenAiBatchUsage;
  actualUsd?: number;
  usageUnknown: boolean;
  diagnostic?: string;
}

export interface OpenAiBatchState {
  readonly version: 1;
  readonly transport: "openai-batch";
  readonly planDigest: string;
  readonly endpoint: string;
  readonly jobs: OpenAiBatchJob[];
}

export interface OpenAiBatchHttp {
  readonly endpoint: string;
  upload(jsonl: string, filename: string, signal?: AbortSignal): Promise<string>;
  create(
    inputFileId: string,
    metadata: Readonly<Record<string, string>>,
    signal?: AbortSignal
  ): Promise<unknown>;
  get(batchId: string, signal?: AbortSignal): Promise<unknown>;
  cancel(batchId: string, signal?: AbortSignal): Promise<unknown>;
  download(fileId: string, signal?: AbortSignal): Promise<string>;
}

export interface OpenAiBatchLineProvenance {
  readonly transport: "openai-batch";
  readonly job: string;
  readonly localJobId: string;
  readonly inputFile: string;
  readonly inputSha256: string;
  readonly outputSha256: string;
  readonly responseSha256: string;
  readonly finishReason: string | null;
  readonly usage?: OpenAiBatchUsage;
  readonly usd?: number;
}

export interface OpenAiBatchInvocation {
  readonly operation: OpenAiBatchOperation;
  readonly root: string;
  readonly lease?: ExtractionCacheWriteLease;
  readonly plan: OpenAiBatchPlan;
  readonly http: OpenAiBatchHttp;
  readonly signal?: AbortSignal;
  readonly reconcile?: { readonly localJob: string; readonly remoteJob: string };
  readonly importLine: (input: {
    readonly line: OpenAiBatchLine;
    readonly content: string;
    readonly provenance: OpenAiBatchLineProvenance;
  }) => Promise<void | OpenAiBatchQuarantineOutcome>;
}

const NonnegativeInt = z.number().int().nonnegative().safe();
const Digest = z.string().regex(/^[a-f0-9]{64}$/u);

export const OpenAiBatchUsageSchema = z
  .object({
    promptTokens: NonnegativeInt,
    cachedTokens: NonnegativeInt,
    completionTokens: NonnegativeInt,
    totalTokens: NonnegativeInt
  })
  .strict();

export const OpenAiBatchLimitsSchema = z
  .object({
    maxJobs: z.number().int().positive().safe(),
    maxRequestsPerJob: z.number().int().positive().safe(),
    maxFileBytes: z.number().int().positive().safe(),
    maxInputTokensPerJob: z.number().int().positive().safe(),
    maxEnqueuedTokens: z.number().int().positive().safe(),
    maxOutputTokens: z.number().int().positive().safe(),
    maxUsd: z.number().nonnegative().finite(),
    inputUsdPerMillion: z.number().nonnegative().finite(),
    outputUsdPerMillion: z.number().nonnegative().finite(),
    cachedInputUsdPerMillion: z.number().nonnegative().finite().optional(),
    deadlineMs: z.number().int().positive().safe(),
    requestTimeoutMs: z.number().int().positive().safe(),
    maxPolls: z.number().int().positive().safe()
  })
  .strict();

export const OpenAiBatchStateSchema = z
  .object({
    version: z.literal(1),
    transport: z.literal("openai-batch"),
    planDigest: Digest,
    endpoint: z.string().url(),
    jobs: z.array(
      z
        .object({
          id: Digest,
          displayName: z.string().min(1),
          lineKeys: z.array(z.string().min(1)),
          inputSha256: Digest,
          inputBytes: NonnegativeInt,
          inputTokenBound: NonnegativeInt,
          costBoundUsd: z.number().nonnegative().finite(),
          status: z.enum([
            "prepared",
            "uploading",
            "uploaded",
            "submission_unknown",
            "submitted",
            "running",
            "succeeded",
            "failed",
            "cancel_requested",
            "cancelled",
            "expired"
          ]),
          inputFile: z.string().min(1).optional(),
          remoteJob: z.string().min(1).optional(),
          outputFile: z.string().min(1).optional(),
          errorFile: z.string().min(1).optional(),
          submittedAt: NonnegativeInt.optional(),
          polls: NonnegativeInt,
          cancelRequested: z.boolean().optional(),
          rawOutputSha256: Digest.optional(),
          rawErrorSha256: Digest.optional(),
          outcomes: z.record(
            z.string(),
            z
              .object({
                status: z.enum(["admitted", "failed", "quarantined"]),
                reason: z.string().optional()
              })
              .strict()
          ),
          usage: OpenAiBatchUsageSchema.optional(),
          actualUsd: z.number().nonnegative().finite().optional(),
          usageUnknown: z.boolean(),
          diagnostic: z.string().optional()
        })
        .strict()
    )
  })
  .strict();
