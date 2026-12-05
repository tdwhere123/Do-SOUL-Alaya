import { isChatSemanticRequestProfile, AlayaError, canonicalJson } from "@do-soul/alaya-protocol";
import { inspectNativeChatReportedUsage } from "../authority/native-chat-quote.js";
import { baseReportedUsage } from "../authority/step-quote.js";
import type { ExtractionTransportOutcome } from "../authority/attempt-ledger/outcome.js";
import { createHash } from "node:crypto";
import { mkdirSync, opendirSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { inspectProviderChatCompletionResponse, isRetryableProviderHttpStatus,
  MAX_COMPLETE_PROVIDER_HTTP_RESPONSE_BYTES,
  MAX_RETAINED_PROVIDER_HTTP_RESPONSE_BYTES,
  type ProviderHttpResponseEvidence } from "@do-soul/alaya-engine-gateway";
import { decodeGeminiGenerateContent, isGeminiGenerateContentProfile,
  parseGeminiGenerateContentBody } from "./batch/native-codec.js";
import {
  boundedArtifactEntryExists,
  readBoundedCanonicalUtf8Artifact, readBoundedStableRegularFile, decodeCanonicalUtf8Artifact, withRootBoundDirectory
} from "../cache-audit/bounded-artifact-reader.js";
import { writeBytesExclusiveDurable } from "./manifest/durable-exclusive-publication.js";
import { assertNamedDirectoryAnchorCurrent } from "./manifest/root-directory-binding.js";
import { assertExtractionAttemptReservation, type ExtractionAttemptLedgerSnapshot } from "../authority/attempt-ledger.js";
import { settledAttemptUsageDigest } from "../authority/attempt-ledger/outcome.js";
import { BENCH_TRANSPORT_FAILURE_KINDS, BENCH_TRANSPORT_FAILURE_PHASES, BENCH_TERMINAL_RETRY_CLASSIFICATIONS,
  type BenchTransportFailureAttempt, type BenchTerminalRetryClassification } from "../../compile-seed/compile-seed-types.js";

export const PROVIDER_RAW_ATTEMPT_CONTRACT = "provider-raw-attempt-v2" as const;
const PROPOSAL_RAW_ATTEMPT_CONTRACT = "semantic-proposal-raw-attempt-v1" as const;
const STEP_PROVIDER_RAW_ATTEMPT_CONTRACT = "provider-raw-attempt-v3" as const;
const STEP_PROPOSAL_RAW_ATTEMPT_CONTRACT = "semantic-proposal-raw-attempt-v2" as const;
const EVIDENCE_SELECTION_RAW_ATTEMPT_CONTRACT = "source-evidence-selection-raw-attempt-v1" as const;
const STEP_EVIDENCE_SELECTION_RAW_ATTEMPT_CONTRACT = "source-evidence-selection-raw-attempt-v2" as const;
const EVIDENCE_PRESERVATION_RAW_ATTEMPT_CONTRACT = "source-evidence-preservation-raw-attempt-v1" as const;
const STEP_EVIDENCE_PRESERVATION_RAW_ATTEMPT_CONTRACT = "source-evidence-preservation-raw-attempt-v2" as const;
const PAGE_SUPPORT_COMPARISON_RAW_ATTEMPT_CONTRACT = "page-support-comparison-raw-attempt-v1" as const;
const STEP_PAGE_SUPPORT_COMPARISON_RAW_ATTEMPT_CONTRACT = "page-support-comparison-raw-attempt-v2" as const;
const TASK_CONSUMER_RAW_ATTEMPT_CONTRACT = "task-consumer-raw-attempt-v1" as const;
const SOURCE_TASK_OBSERVATION_RAW_ATTEMPT_CONTRACT = "source-task-observation-raw-attempt-v1" as const;
const FROZEN_ANSWER_RAW_ATTEMPT_CONTRACT = "frozen-answer-raw-attempt-v1" as const;
const MAX_RETAINED_RAW_BYTES = 1024 * 1024;
const MAX_RETAINED_RESPONSE_BODY_BYTES = MAX_RETAINED_PROVIDER_HTTP_RESPONSE_BYTES;
// JSON can expand each retained byte to six ASCII bytes. A split UTF-8 code point
// can add two bytes per retained string. The envelope reserve is not a schema
// field limit: metadata is variable, so publication also checks actual bytes.
const MAX_RECORD_ENVELOPE_BYTES = 64 * 1024;
const MAX_RECORD_BYTES = 6 * (MAX_RETAINED_RAW_BYTES + 2 + MAX_RETAINED_RESPONSE_BODY_BYTES + 2)
  + MAX_RECORD_ENVELOPE_BYTES;
// Step keeps the physical bytes in base64, alongside the JSON-escaped decoded text.
const MAX_STEP_RECORD_BYTES = 6 * (MAX_RETAINED_RAW_BYTES + 2)
  + 4 * Math.ceil(MAX_COMPLETE_PROVIDER_HTTP_RESPONSE_BYTES / 3) + MAX_RECORD_ENVELOPE_BYTES;

function maxRawRecordBytes(raw: ProviderRawAttempt): number {
  return isNativeChatRawAttemptContract(raw.contract) ? MAX_STEP_RECORD_BYTES : MAX_RECORD_BYTES;
}

const UsageSchema = z.object({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  totalTokens: z.number().int().nonnegative(),
  cachedInputTokens: z.number().int().nonnegative().optional(),
  reasoningOutputTokens: z.number().int().nonnegative().optional()
}).strict();

const HttpResponseSchema = z.object({
  contentType: z.string().nullable(), bodyBase64: z.string(),
  bodyByteLength: z.number().int().nonnegative(), bodySha256: z.string().regex(/^[0-9a-f]{64}$/u),
  bodyTruncated: z.boolean(), bodyComplete: z.boolean()
}).strict();

const RawAttemptFields = {
  cache_key: z.string().regex(/^[0-9a-f]{64}$/u),
  attempt_ordinal: z.number().int().positive(),
  model: z.string().min(1),
  request_profile: z.string().min(1),
  request_digest: z.string().regex(/^[0-9a-f]{64}$/u),
  decoded_text: z.string(),
  decoded_text_truncated: z.boolean(),
  original_byte_length: z.number().int().nonnegative(),
  decoded_text_digest: z.string().regex(/^[0-9a-f]{64}$/u),
  full_replay_possible: z.boolean(),
  finish_reason: z.string().nullable(),
  completion_witness: z.literal("finish_reason").nullable(),
  usage: UsageSchema.nullable(),
  usage_known: z.boolean(),
  transport_phase: z.string().nullable(),
  failure_retryable: z.boolean().optional(),
  failure_classification: z.enum(BENCH_TERMINAL_RETRY_CLASSIFICATIONS).optional(),
  transport_failure: z.object({
    kind: z.enum(BENCH_TRANSPORT_FAILURE_KINDS),
    phase: z.enum(BENCH_TRANSPORT_FAILURE_PHASES),
    httpStatus: z.number().nullable(), fingerprint: z.string(), attempt: z.number().int().positive(),
    usage: UsageSchema.optional()
  }).strict().optional(),
  response_body: z.object({
    text: z.string(), truncated: z.boolean(), original_byte_length: z.number().int().nonnegative(), digest: z.string()
  }).strict().optional(),
  http_response: HttpResponseSchema.optional(),
  extracted_at: z.string().min(1)
};
const SourceAuthorityFields = {
  authority_receipt_digest: z.string().regex(/^[0-9a-f]{64}$/u).optional(),
  authority_lineage_digest: z.string().regex(/^[0-9a-f]{64}$/u).optional(),
  source_request_sha256: z.string().regex(/^[0-9a-f]{64}$/u).optional()
};
// Source extraction retains its unchanged raw contract; proposal attempts require reservation ownership.
const ProviderRawAttemptSchema = z.discriminatedUnion("contract", [
  z.object({ ...RawAttemptFields, ...SourceAuthorityFields, contract: z.literal(PROVIDER_RAW_ATTEMPT_CONTRACT), kind: z.literal("source_semantic") }).strict(),
  z.object({ ...RawAttemptFields, ...SourceAuthorityFields, contract: z.literal(STEP_PROVIDER_RAW_ATTEMPT_CONTRACT), kind: z.literal("source_semantic") }).strict(),
  z.object({ ...RawAttemptFields, contract: z.literal(PROPOSAL_RAW_ATTEMPT_CONTRACT),
    kind: z.enum(["query", "semantic_correspondence"]),
    attempt_lineage_digest: z.string().regex(/^[0-9a-f]{64}$/u)
  }).strict(),
  z.object({ ...RawAttemptFields, contract: z.literal(STEP_PROPOSAL_RAW_ATTEMPT_CONTRACT),
    kind: z.enum(["query", "semantic_correspondence"]),
    attempt_lineage_digest: z.string().regex(/^[0-9a-f]{64}$/u)
  }).strict(),
  z.object({ ...RawAttemptFields, contract: z.literal(EVIDENCE_SELECTION_RAW_ATTEMPT_CONTRACT),
    kind: z.literal("source_evidence_selection"),
    attempt_lineage_digest: z.string().regex(/^[0-9a-f]{64}$/u)
  }).strict(),
  z.object({ ...RawAttemptFields, contract: z.literal(STEP_EVIDENCE_SELECTION_RAW_ATTEMPT_CONTRACT),
    kind: z.literal("source_evidence_selection"),
    attempt_lineage_digest: z.string().regex(/^[0-9a-f]{64}$/u)
  }).strict(),
  z.object({ ...RawAttemptFields, contract: z.literal(EVIDENCE_PRESERVATION_RAW_ATTEMPT_CONTRACT),
    kind: z.literal("source_evidence_preservation"),
    attempt_lineage_digest: z.string().regex(/^[0-9a-f]{64}$/u)
  }).strict(),
  z.object({ ...RawAttemptFields, contract: z.literal(STEP_EVIDENCE_PRESERVATION_RAW_ATTEMPT_CONTRACT),
    kind: z.literal("source_evidence_preservation"),
    attempt_lineage_digest: z.string().regex(/^[0-9a-f]{64}$/u)
  }).strict(),
  z.object({ ...RawAttemptFields, contract: z.literal(PAGE_SUPPORT_COMPARISON_RAW_ATTEMPT_CONTRACT),
    kind: z.literal("page_support_comparison"),
    attempt_lineage_digest: z.string().regex(/^[0-9a-f]{64}$/u)
  }).strict(),
  z.object({ ...RawAttemptFields, contract: z.literal(STEP_PAGE_SUPPORT_COMPARISON_RAW_ATTEMPT_CONTRACT),
    kind: z.literal("page_support_comparison"),
    attempt_lineage_digest: z.string().regex(/^[0-9a-f]{64}$/u)
  }).strict(),
  z.object({ ...RawAttemptFields, contract: z.literal(FROZEN_ANSWER_RAW_ATTEMPT_CONTRACT),
    kind: z.literal("frozen_delivery_answer"),
    attempt_lineage_digest: z.string().regex(/^[0-9a-f]{64}$/u)
  }).strict(),
  z.object({ ...RawAttemptFields, contract: z.literal(SOURCE_TASK_OBSERVATION_RAW_ATTEMPT_CONTRACT),
    kind: z.literal("source_task_observation"),
    attempt_lineage_digest: z.string().regex(/^[0-9a-f]{64}$/u)
  }).strict(),
  z.object({ ...RawAttemptFields, contract: z.literal(TASK_CONSUMER_RAW_ATTEMPT_CONTRACT),
    kind: z.literal("task_consumer"),
    attempt_lineage_digest: z.string().regex(/^[0-9a-f]{64}$/u)
  }).strict()
]);

export type ProviderRawAttempt = z.infer<typeof ProviderRawAttemptSchema>;
const RAW_CONTINUATIONS_DIRECTORY = "provider-raw-continuations";

export function providerRawAttemptPath(root: string, key: string, ordinal: number,
  continuationLineageDigest?: string): string {
  return join(rawAttemptDirectory(root, key, continuationLineageDigest), `${key}.${ordinal}.json`);
}

function rawAttemptDirectory(root: string, key: string, continuationLineageDigest?: string): string {
  if (continuationLineageDigest === undefined) return join(root, "provider-raw", key.slice(0, 2));
  const lineage = z.string().regex(/^[0-9a-f]{64}$/u).parse(continuationLineageDigest);
  return join(root, RAW_CONTINUATIONS_DIRECTORY, lineage, key.slice(0, 2));
}

/** A new receipt cannot conceal an older same-key raw namespace without its child claim. */
export function hasProviderRawContinuationAttempts(root: string, key: string): boolean {
  const path = join(root, RAW_CONTINUATIONS_DIRECTORY);
  if (!boundedArtifactEntryExists(path)) return false;
  return withRootBoundDirectory({ root, segments: [RAW_CONTINUATIONS_DIRECTORY], label: "provider raw continuation inventory" }, directory => {
    const handle = opendirSync(directory);
    let visited = 0;
    try {
      for (let entry = handle.readSync(); entry !== null; entry = handle.readSync()) {
        if (++visited > 32_768) throw new AlayaError("UNAVAILABLE", "provider raw continuation inventory exceeds its bound");
        if (!entry.isDirectory() || !/^[0-9a-f]{64}$/u.test(entry.name)) {
          throw new ProviderRawAttemptIdentityError("provider raw continuation namespace is malformed");
        }
        const attempts = join(directory, entry.name, key.slice(0, 2));
        if (boundedArtifactEntryExists(attempts) && withRootBoundDirectory({ root: directory, segments: [entry.name, key.slice(0, 2)],
          label: "provider raw continuation attempts" }, bound => matchingRawAttemptNames(bound, key).length !== 0)) return true;
      }
      return false;
    } finally { handle.closeSync(); }
  });
}

export function providerRawAttemptInputPaths(
  root: string,
  key: string,
  noFollowDirectories = false,
  validatePath?: (path: string) => void
): readonly string[] {
  const rawRoot = join(root, "provider-raw");
  const directory = join(rawRoot, key.slice(0, 2));
  validatePath?.(root);
  validatePath?.(rawRoot);
  validatePath?.(directory);
  // Qualified read admission refuses escapes; the retained-protection inventory must still record aliases.
  const names = !noFollowDirectories ? matchingRawAttemptNames(directory, key) : !boundedArtifactEntryExists(directory) ? []
    : withRootBoundDirectory({ root: directory, label: "provider raw input inventory" }, bound => matchingRawAttemptNames(bound, key));
  const fullPaths = [directory, ...names.map(name => join(directory, name))];
  if (validatePath !== undefined) {
    for (const p of fullPaths) validatePath(p);
  }
  return fullPaths;
}

function matchingRawAttemptNames(directory: string, key: string): readonly string[] {
  if (!boundedArtifactEntryExists(directory)) return [];
  const names: string[] = [], handle = opendirSync(directory);
  let visited = 0;
  try {
    for (let entry = handle.readSync(); entry !== null; entry = handle.readSync()) {
      if (++visited > 32_768) throw new AlayaError("UNAVAILABLE", "provider raw attempt directory exceeds bounded inventory");
      if (entry.name.startsWith(`${key}.`) && entry.name.endsWith(".json")) names.push(entry.name);
    }
  } finally { handle.closeSync(); }
  return names;
}

export function listProviderRawAttempts(root: string, key: string,
  continuationLineageDigest?: string): readonly ProviderRawAttempt[] {
  const directory = rawAttemptDirectory(root, key, continuationLineageDigest);
  return matchingRawAttemptNames(directory, key)
    .map((name) => {
      const ordinal = Number(name.slice(key.length + 1, -5));
      const record = readProviderRawAttempt(root, key, ordinal, continuationLineageDigest);
      if (record === undefined) throw new AlayaError("CONFLICT", `provider raw attempt missing after listing: ${name}`);
      return record;
    })
    .sort((left, right) => left.attempt_ordinal - right.attempt_ordinal);
}

/** Source revisions require one attempt; reject duplicate names before loading any raw body. */
export function readSingleSourceRawAttempt(root: string, key: string): ProviderRawAttempt | undefined {
  const directory = join(root, "provider-raw", key.slice(0, 2));
  const names = matchingRawAttemptNames(directory, key);
  if (names.length === 0) return undefined;
  const ordinal = Number(names[0]!.slice(key.length + 1, -5));
  if (names.length !== 1 || !Number.isSafeInteger(ordinal) || ordinal < 1) {
    throw new AlayaError("CONFLICT", "source revision requires exactly one valid physical attempt name");
  }
  return readProviderRawAttempt(root, key, ordinal);
}

export class ProviderRawAttemptIdentityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProviderRawAttemptIdentityError";
  }
}

export type RawAttemptOwner =
  | { kind: "source_semantic"; attemptLineageDigest?: never;
    authorityReceiptDigest?: string; authorityLineageDigest?: string; sourceRequestSha256?: string }
  | { kind: "query" | "semantic_correspondence" | "source_evidence_selection" | "source_evidence_preservation" | "page_support_comparison" | "task_consumer" | "frozen_delivery_answer" | "source_task_observation"; attemptLineageDigest: string };

function isNativeChatRawAttemptContract(contract: string): boolean {
  return contract === STEP_PROVIDER_RAW_ATTEMPT_CONTRACT ||
    contract === STEP_PROPOSAL_RAW_ATTEMPT_CONTRACT ||
    contract === STEP_EVIDENCE_SELECTION_RAW_ATTEMPT_CONTRACT ||
    contract === STEP_EVIDENCE_PRESERVATION_RAW_ATTEMPT_CONTRACT ||
    contract === STEP_PAGE_SUPPORT_COMPARISON_RAW_ATTEMPT_CONTRACT ||
    contract === TASK_CONSUMER_RAW_ATTEMPT_CONTRACT || contract === FROZEN_ANSWER_RAW_ATTEMPT_CONTRACT ||
    contract === SOURCE_TASK_OBSERVATION_RAW_ATTEMPT_CONTRACT;
}

function providerRawAttemptContract(kind: RawAttemptOwner["kind"], requestProfile: string): string {
  const chat = isChatSemanticRequestProfile(requestProfile);
  if (kind === "source_task_observation") {
    if (!chat) throw new ProviderRawAttemptIdentityError("source task observation requires a native chat request profile");
    return SOURCE_TASK_OBSERVATION_RAW_ATTEMPT_CONTRACT;
  }
  if (kind === "frozen_delivery_answer") {
    if (!chat) throw new ProviderRawAttemptIdentityError("frozen answer requires a native chat request profile");
    return FROZEN_ANSWER_RAW_ATTEMPT_CONTRACT;
  }
  if (kind === "task_consumer") {
    if (!chat) throw new ProviderRawAttemptIdentityError("task consumer requires a native chat request profile");
    return TASK_CONSUMER_RAW_ATTEMPT_CONTRACT;
  }
  if (kind === "source_semantic") {
    return chat ? STEP_PROVIDER_RAW_ATTEMPT_CONTRACT : PROVIDER_RAW_ATTEMPT_CONTRACT;
  }
  if (kind === "source_evidence_selection") {
    return chat ? STEP_EVIDENCE_SELECTION_RAW_ATTEMPT_CONTRACT : EVIDENCE_SELECTION_RAW_ATTEMPT_CONTRACT;
  }
  if (kind === "source_evidence_preservation") {
    return chat ? STEP_EVIDENCE_PRESERVATION_RAW_ATTEMPT_CONTRACT : EVIDENCE_PRESERVATION_RAW_ATTEMPT_CONTRACT;
  }
  if (kind === "page_support_comparison") {
    return chat ? STEP_PAGE_SUPPORT_COMPARISON_RAW_ATTEMPT_CONTRACT : PAGE_SUPPORT_COMPARISON_RAW_ATTEMPT_CONTRACT;
  }
  return chat ? STEP_PROPOSAL_RAW_ATTEMPT_CONTRACT : PROPOSAL_RAW_ATTEMPT_CONTRACT;
}

export function bindProviderRawAttempt(
  raw: ProviderRawAttempt,
  expected: Readonly<{
    cacheKey: string;
    model: string;
    requestProfile: string;
    requestDigest: string;
  } & RawAttemptOwner>
): ProviderRawAttempt {
  assertProviderRawIntegrity(raw);
  const chat = isChatSemanticRequestProfile(expected.requestProfile);
  if (chat !== isNativeChatRawAttemptContract(raw.contract)) {
    throw new ProviderRawAttemptIdentityError(`provider raw attempt contract/profile mismatch: ${expected.cacheKey}`);
  }
  if (raw.cache_key !== expected.cacheKey || raw.kind !== expected.kind ||
      raw.model !== expected.model || raw.request_profile !== expected.requestProfile ||
      raw.request_digest !== expected.requestDigest ||
      raw.kind === "source_semantic" && expected.kind === "source_semantic" &&
        (expected.authorityReceiptDigest !== undefined && raw.authority_receipt_digest !== expected.authorityReceiptDigest ||
         expected.authorityLineageDigest !== undefined && raw.authority_lineage_digest !== expected.authorityLineageDigest ||
         expected.sourceRequestSha256 !== undefined && raw.source_request_sha256 !== expected.sourceRequestSha256) ||
      raw.kind !== "source_semantic" && raw.attempt_lineage_digest !== expected.attemptLineageDigest) {
    throw new ProviderRawAttemptIdentityError(
      `provider raw attempt identity mismatch: ${expected.cacheKey}`
    );
  }
  return raw;
}

/** A settled source rejection remains final even if admission is attempted again. */
export function verifyProviderRawReservation(
  raw: ProviderRawAttempt, ledger: ExtractionAttemptLedgerSnapshot | undefined,
  purpose: "executable" | "accounting" = "executable",
  maxOutputTokens?: number
): "rejected" | "accounting_invalid" | undefined {
  assertExtractionAttemptReservation(ledger, raw.cache_key, raw.attempt_ordinal);
  if (purpose === "executable" && !ledger?.historyComplete) {
    throw new ProviderRawAttemptIdentityError("provider raw attempt history is incomplete");
  }
  const failure = ledger?.transportFailures.find(attempt => attempt.attemptOrdinal === raw.attempt_ordinal);
  const settlement = ledger?.settledAttempts.find(attempt => attempt.attemptOrdinal === raw.attempt_ordinal);
  const settled = settlement !== undefined;
  const accountingInvalid = settlement?.usageAccounting === "invalid";
  if (accountingInvalid && (maxOutputTokens === undefined ||
      inspectNativeChatReportedUsage(raw.request_profile, raw.usage, maxOutputTokens) !== "invalid")) {
    throw new ProviderRawAttemptIdentityError("provider raw contradicts its invalid-accounting settlement");
  }
  if (settled && !accountingInvalid && maxOutputTokens !== undefined &&
      inspectNativeChatReportedUsage(raw.request_profile, raw.usage, maxOutputTokens) === "invalid") {
    throw new ProviderRawAttemptIdentityError("contradictory provider usage lacks its invalid-accounting settlement");
  }
  // Source admission records a completed but rejected response with its raw digest.
  // It is not a failed HTTP response and must remain replayable as quarantine.
  const sourceRejection = (raw.kind === "source_semantic" || accountingInvalid) && raw.transport_failure === undefined &&
    failure?.kind === "response_schema_error" && failure.phase === "response_schema" &&
    failure.httpStatus === null && failure.fingerprint === raw.decoded_text_digest;
  if (failure !== undefined && !sourceRejection && (raw.transport_failure === undefined ||
      failure.kind !== raw.transport_failure.kind || failure.phase !== raw.transport_failure.phase ||
      failure.httpStatus !== raw.transport_failure.httpStatus || failure.fingerprint !== raw.transport_failure.fingerprint) ||
      settled && failure === undefined && raw.transport_failure !== undefined) {
    throw new ProviderRawAttemptIdentityError("provider raw differs from its settled transport outcome");
  }
  if (settlement?.usageSha256 !== undefined &&
      settlement.usageSha256 !== settledAttemptUsageDigest(raw.usage)) {
    throw new ProviderRawAttemptIdentityError("provider raw usage differs from its exact settled attempt");
  }
  // Old ledgers remain readable for attempt accounting. A completed response cannot
  // regain execution authority when its independent settlement witness is absent.
  if (purpose === "executable" && settled && settlement.usageSha256 === undefined &&
      raw.transport_failure === undefined && raw.full_replay_possible &&
      providerRawSuccessEvidenceState(raw) === "bound") {
    throw new ProviderRawAttemptIdentityError("provider raw lacks its exact settled usage witness");
  }
  return accountingInvalid ? "accounting_invalid" : sourceRejection ? "rejected" : undefined;
}

/** Rejected reported usage settles one completed attempt without trusting its token counts. */
export function providerRawInvalidUsageOutcome(raw: ProviderRawAttempt, maxOutputTokens: number) {
  if (inspectNativeChatReportedUsage(raw.request_profile, raw.usage, maxOutputTokens) !== "invalid" || raw.usage === null) return undefined;
  return {
    retryCount: 0, rateLimitRetries: 0, successfulRequestCount: 0, usageRequestCount: 0,
    terminalRetryClassification: "failure_non_retryable_response",
    invalidReportedUsage: raw.usage,
    transportFailures: [raw.transport_failure ?? { attempt: 1, kind: "response_schema_error",
      phase: "response_schema", httpStatus: null, fingerprint: raw.decoded_text_digest }]
  } satisfies ExtractionTransportOutcome;
}

/** Artifact usage is trusted metering; the raw is always the reported-value witness. */
export function providerRawArtifactUsageMatches(raw: ProviderRawAttempt, artifact: Readonly<{
  usage?: { inputTokens: number; outputTokens: number; totalTokens: number };
  outcome: unknown; admitted: boolean; max_output_tokens?: number;
}>): boolean {
  const outcome = artifact.outcome as { status?: unknown; reason?: unknown } | null;
  const rejected = outcome?.status === "invalid" && outcome.reason === "invalid_usage";
  const invalid = artifact.max_output_tokens !== undefined &&
    inspectNativeChatReportedUsage(raw.request_profile, raw.usage, artifact.max_output_tokens) === "invalid";
  if (invalid || rejected) return invalid && rejected && !artifact.admitted && artifact.usage === undefined;
  return canonicalJson(baseReportedUsage(raw.usage) ?? null) === canonicalJson(artifact.usage ?? null);
}

/** Retained raw remains readable for accounting even when no complete response can be executed. */
export function providerRawSuccessEvidenceState(
  raw: ProviderRawAttempt
): "bound" | "missing" | "truncated" | "failed" | "unsupported" {
  if (raw.transport_failure !== undefined) return "failed";
  if (isChatSemanticRequestProfile(raw.request_profile)) {
    if (raw.http_response === undefined) return "missing";
    return raw.http_response.bodyTruncated || !raw.http_response.bodyComplete ? "truncated" : "bound";
  }
  if (!isGeminiGenerateContentProfile(raw.request_profile)) return "unsupported";
  if (raw.response_body === undefined) return "missing";
  return raw.response_body.truncated ? "truncated" : "bound";
}

export function readProviderRawAttempt(
  root: string, key: string, ordinal: number, continuationLineageDigest?: string
): ProviderRawAttempt | undefined {
  return readProviderRawAttemptWithFileWitness(root, key, ordinal, continuationLineageDigest)?.raw;
}

export function readProviderRawAttemptWithFileWitness(
  root: string, key: string, ordinal: number, continuationLineageDigest?: string
): Readonly<{ raw: ProviderRawAttempt; fileSha256: string }> | undefined {
  const path = providerRawAttemptPath(root, key, ordinal, continuationLineageDigest);
  if (!boundedArtifactEntryExists(path)) return undefined;
  const file = readBoundedStableRegularFile({ path,
    maxBytes: Math.max(MAX_RECORD_BYTES, MAX_STEP_RECORD_BYTES), label: "provider raw attempt" });
  const text = decodeCanonicalUtf8Artifact(file.bytes, "provider raw attempt");
  let record: ProviderRawAttempt;
  try { record = ProviderRawAttemptSchema.parse(JSON.parse(text)); }
  catch { throw new ProviderRawAttemptIdentityError(`provider raw attempt is malformed: ${key}`); }
  if (Buffer.byteLength(text, "utf8") > maxRawRecordBytes(record)) {
    throw new ProviderRawAttemptIdentityError("provider raw attempt exceeds its size limit");
  }
  if (record.cache_key !== key || record.attempt_ordinal !== ordinal) {
    throw new ProviderRawAttemptIdentityError(`provider raw attempt identity mismatch: ${key}`);
  }
  assertProviderRawIntegrity(record);
  return { raw: record, fileSha256: file.identity.sha256 };
}

function assertProviderRawIntegrity(raw: ProviderRawAttempt): void {
  const bytes = Buffer.from(raw.decoded_text, "utf8");
  const complete = !raw.decoded_text_truncated;
  const body = raw.response_body;
  const http = raw.http_response;
  const httpBytes = http === undefined ? undefined : Buffer.from(http.bodyBase64, "base64");
  if (raw.full_replay_possible !== complete ||
      raw.usage_known !== (raw.usage !== null) ||
      raw.completion_witness !== (raw.finish_reason === null ? null : "finish_reason") ||
      complete && (bytes.length > MAX_RETAINED_RAW_BYTES || raw.original_byte_length !== bytes.length ||
        raw.decoded_text_digest !== createHash("sha256").update(bytes).digest("hex")) ||
      !complete && (raw.original_byte_length <= MAX_RETAINED_RAW_BYTES || bytes.length > MAX_RETAINED_RAW_BYTES + 2) ||
      body !== undefined && (!body.truncated && (body.original_byte_length > MAX_RETAINED_RESPONSE_BODY_BYTES ||
        Buffer.byteLength(body.text, "utf8") !== body.original_byte_length ||
        createHash("sha256").update(body.text, "utf8").digest("hex") !== body.digest) ||
        body.truncated && (body.original_byte_length <= MAX_RETAINED_RESPONSE_BODY_BYTES ||
          Buffer.byteLength(body.text, "utf8") > MAX_RETAINED_RESPONSE_BODY_BYTES + 2)) ||
      http !== undefined && (httpBytes === undefined ||
        httpBytes.toString("base64") !== http.bodyBase64 ||
        httpBytes.length > MAX_COMPLETE_PROVIDER_HTTP_RESPONSE_BYTES ||
        http.bodyTruncated !== (httpBytes.length < http.bodyByteLength) ||
        !http.bodyTruncated && (httpBytes.length !== http.bodyByteLength ||
          createHash("sha256").update(httpBytes).digest("hex") !== http.bodySha256)) ||
      isChatSemanticRequestProfile(raw.request_profile) &&
        (!isNativeChatRawAttemptContract(raw.contract) ||
         body !== undefined || raw.transport_failure === undefined &&
           (http === undefined || !http.bodyComplete)) ||
      !isChatSemanticRequestProfile(raw.request_profile) && http !== undefined) {
    throw new ProviderRawAttemptIdentityError(`provider raw attempt integrity mismatch: ${raw.cache_key}`);
  }
  assertCompletePhysicalResponse(raw, httpBytes);
}

function assertCompletePhysicalResponse(raw: ProviderRawAttempt, httpBytes: Buffer | undefined): void {
  // A failed HTTP or parse attempt retains its original failure state; only a completed
  // provider result may claim that normalized text, finish and usage came from these bytes.
  if (raw.transport_failure !== undefined) return;
  let decoded: { text: string; finishReason: string | null; usage?: unknown } | undefined;
  try {
    if (isChatSemanticRequestProfile(raw.request_profile)) {
      const http = raw.http_response;
      if (http?.bodyComplete && !http.bodyTruncated && httpBytes !== undefined) {
        decoded = inspectProviderChatCompletionResponse(httpBytes, http.contentType, 200,
          { sseCompletionPolicy: "require_witness" });
      }
    } else if (isGeminiGenerateContentProfile(raw.request_profile) &&
        raw.response_body !== undefined && !raw.response_body.truncated) {
      const result = decodeGeminiGenerateContent(parseGeminiGenerateContentBody(raw.response_body.text));
      decoded = { text: result.rawJson, finishReason: result.responseMetadata.finishReason, usage: result.usage };
    }
  } catch {
    throw new ProviderRawAttemptIdentityError(`provider physical response cannot be decoded: ${raw.cache_key}`);
  }
  if (decoded === undefined) return;
  // Complete retained text already passed its digest and byte-length checks.
  // Exact physical text equality carries that binding; truncated text still needs the full digest.
  const textMatches = raw.full_replay_possible ? decoded.text === raw.decoded_text :
    Buffer.byteLength(decoded.text, "utf8") === raw.original_byte_length &&
      createHash("sha256").update(decoded.text, "utf8").digest("hex") === raw.decoded_text_digest;
  if (!textMatches ||
      decoded.finishReason !== raw.finish_reason ||
      canonicalJson(decoded.usage ?? null) !== canonicalJson(raw.usage)) {
    throw new ProviderRawAttemptIdentityError(`provider physical response differs from decoded attempt: ${raw.cache_key}`);
  }
}

export function writeProviderRawAttempt(input: Readonly<{
  root: string;
  continuationLineageDigest?: string;
  cacheKey: string;
  attemptOrdinal: number;
  model: string;
  requestProfile: string;
  requestDigest: string;
  decodedText: string;
  finishReason: string | null;
  usage?: { inputTokens: number; outputTokens: number; totalTokens: number };
  transportPhase?: string;
  transportFailure?: BenchTransportFailureAttempt;
  failureRetryable?: boolean;
  failureClassification?: BenchTerminalRetryClassification;
  responseBody?: string;
  httpResponse?: ProviderHttpResponseEvidence;
} & RawAttemptOwner>): ProviderRawAttempt {
  if (input.continuationLineageDigest !== undefined &&
      (input.kind !== "page_support_comparison" ||
       input.attemptLineageDigest !== input.continuationLineageDigest)) {
    throw new ProviderRawAttemptIdentityError("continuation raw storage requires its comparison lineage");
  }
  const original = Buffer.from(input.decodedText, "utf8");
  const truncated = original.byteLength > MAX_RETAINED_RAW_BYTES;
  const retained = truncated ? original.subarray(0, MAX_RETAINED_RAW_BYTES).toString("utf8") : input.decodedText;
  const record = ProviderRawAttemptSchema.parse({
    contract: providerRawAttemptContract(input.kind, input.requestProfile),
    ...(input.kind === "source_semantic" ? {} : { attempt_lineage_digest: input.attemptLineageDigest }),
    ...(input.kind !== "source_semantic" || input.authorityReceiptDigest === undefined ? {} : {
      authority_receipt_digest: input.authorityReceiptDigest
    }),
    ...(input.kind !== "source_semantic" || input.authorityLineageDigest === undefined ? {} : {
      authority_lineage_digest: input.authorityLineageDigest
    }),
    ...(input.kind !== "source_semantic" || input.sourceRequestSha256 === undefined ? {} : {
      source_request_sha256: input.sourceRequestSha256
    }),
    cache_key: input.cacheKey,
    attempt_ordinal: input.attemptOrdinal,
    kind: input.kind,
    model: input.model,
    request_profile: input.requestProfile,
    request_digest: input.requestDigest,
    decoded_text: retained,
    decoded_text_truncated: truncated,
    original_byte_length: original.byteLength,
    decoded_text_digest: createHash("sha256").update(original).digest("hex"),
    full_replay_possible: !truncated,
    finish_reason: input.finishReason,
    completion_witness: input.finishReason === null ? null : "finish_reason",
    usage: input.usage ?? null,
    usage_known: input.usage !== undefined,
    transport_phase: input.transportPhase ?? "response_schema",
    ...(input.transportFailure === undefined ? {} : { transport_failure: input.transportFailure }),
    ...(input.failureRetryable === undefined ? {} : { failure_retryable: input.failureRetryable }),
    ...(input.failureClassification === undefined ? {} : { failure_classification: input.failureClassification }),
    ...(input.responseBody === undefined ? {} : { response_body: retainResponseBody(input.responseBody) }),
    ...(input.httpResponse === undefined ? {} : { http_response: input.httpResponse }),
    extracted_at: new Date().toISOString()
  });
  assertProviderRawIntegrity(record);
  const bytes = Buffer.from(`${JSON.stringify(record, null, 2)}\n`, "utf8");
  if (bytes.byteLength > maxRawRecordBytes(record)) {
    throw new ProviderRawAttemptIdentityError("provider raw attempt exceeds its size limit");
  }
  const path = providerRawAttemptPath(input.root, input.cacheKey, input.attemptOrdinal,
    input.continuationLineageDigest);
  assertNamedDirectoryAnchorCurrent(path);
  mkdirSync(dirname(path), { recursive: true });
  writeBytesExclusiveDurable(path, bytes);
  return record;
}

function retainResponseBody(text: string) {
  const bytes = Buffer.from(text, "utf8");
  const cap = MAX_RETAINED_RESPONSE_BODY_BYTES;
  return { text: bytes.subarray(0, cap).toString("utf8"), truncated: bytes.length > cap,
    original_byte_length: bytes.length, digest: createHash("sha256").update(bytes).digest("hex") };
}

export function retainedFailureOutcome(raw: ProviderRawAttempt) {
  if (raw.transport_failure === undefined) return undefined;
  return {
    retryCount: 0, rateLimitRetries: 0, successfulRequestCount: 0,
    terminalRetryClassification: raw.failure_classification ?? "failure_non_retryable_response" as const,
    transportFailures: [raw.transport_failure], usageRequestCount: raw.usage_known ? 1 : 0,
    ...(raw.usage === null ? {} : { usage: raw.usage })
  };
}

/** Physical HTTP status owns eligibility even when an older retained label disagrees. */
export function isRetryableProviderTransportFailure(
  failure: BenchTransportFailureAttempt | undefined, classification?: BenchTerminalRetryClassification
): boolean {
  if (failure === undefined || failure.kind === "aborted") return false;
  if (failure.kind === "http_error") {
    return failure.httpStatus !== null && isRetryableProviderHttpStatus(failure.httpStatus);
  }
  return classification !== "failure_non_retryable_response" ||
    failure.phase !== "response_schema" && failure.phase !== "response_parse";
}

/** A historical true flag cannot reopen a terminal failure; an explicit false remains closed. */
export function isRetryableProviderRawFailure(raw: ProviderRawAttempt): boolean {
  return raw.failure_retryable === true &&
    isRetryableProviderTransportFailure(raw.transport_failure, raw.failure_classification);
}

export function requestEnvelopeDigest(requestJson: string): string {
  return createHash("sha256").update(requestJson, "utf8").digest("hex");
}
