import { z } from "zod";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { RequestBudgetSchema, SoulMemorySearchRequestSchema, SourceEvidenceTargetSchema } from "@do-soul/alaya-protocol";
import { isAuthorityRevision } from "../../extraction/authority/receipt.js";

/** Offline support for the reviewed local capture protocol, not an authorization to execute Recall. */
export const ORDINARY_RECALL_CAPTURE_CONTRACT = "ordinary-recall-local-capture-v1";
export const ORDINARY_RECALL_MULTI_SOURCE_CAPTURE_CONTRACT = "ordinary-recall-local-capture-v2";
export const ORDINARY_RECALL_PUBLIC_SEMANTICS = "conditional-field-source-only-v1";
/** Pinned offline admission: later package/result versions need their own compatibility review. */
export const ORDINARY_RECALL_NATIVE_PROTOCOL_VERSION = "51.5.0";
export const ORDINARY_RECALL_NATIVE_PUBLIC_SEMANTICS = "ordinary-native-field.v16";
/** Exact saved-capture bindings; remove historical pairs only with their archives.
 * Undefined means no native archive contract, never permission to execute an old ranking. */
export function nativeRecallArchiveSemantics(version: string) {
  if (version === "27.0.0") return "ordinary-native-field.v4";
  if (version === "28.0.0") return "ordinary-native-field.v5";
  if (version === "29.0.0") return "ordinary-native-field.v6";
  if (version === "30.0.0") return "ordinary-native-field.v7";
  if (version === "31.0.0") return "ordinary-native-field.v8";
  if (version === "32.0.0") return "ordinary-native-field.v8";
  if (version === "33.0.0") return "ordinary-native-field.v8";
  if (version === "34.0.0" || version === "34.1.0" || version === "35.0.0") return "ordinary-native-field.v9";
  if (version === "36.0.0") return "ordinary-native-field.v10";
  if (version === "37.0.0") return "ordinary-native-field.v11";
  if (version === "38.0.0") return "ordinary-native-field.v12";
  if (version === "39.0.0" || version === "39.1.0" || version === "39.2.0") return "ordinary-native-field.v13";
  if (version === "40.0.0") return "ordinary-native-field.v14";
  if (version === "41.0.0" || version === "41.1.0" || version === "41.2.0") return "ordinary-native-field.v15";
  if (version === "42.0.0" || version === "43.0.0" || version === "44.0.0" || version === "44.1.0" || version === "44.1.1" || version === "45.0.0" || version === "46.0.0" || version === "47.0.0" || version === "47.1.0" || version === "47.2.0" || version === "48.0.0" || version === "48.1.0" || version === "49.0.0" || version === "50.0.0" || version === "50.1.0" || version === "50.2.0" || version === "50.3.0" || version === "50.4.0" || version === "50.5.0" || version === "50.6.0" || version === "50.7.0" || version === "50.8.0" || version === "51.0.0" || version === "51.1.0" || version === "51.2.0" || version === "51.3.0" || version === "51.4.0") return "ordinary-native-field.v16";
  if (version === ORDINARY_RECALL_NATIVE_PROTOCOL_VERSION) return ORDINARY_RECALL_NATIVE_PUBLIC_SEMANTICS;
  return undefined;
}
/** Producer-pinned passage wire format for saved archives; remove legacy_v1 with 47.1.0/47.2.0 archives. */
export function passageArchiveTextFormat(version: string): "compact_v2" | "compact_v1" | "legacy_v1" | undefined {
  if (version === "47.1.0" || version === "47.2.0") return "legacy_v1";
  if (version === "48.0.0") return "compact_v1";
  if (version === "48.1.0" || version === "49.0.0" || version === "50.0.0" || version === "50.1.0" || version === "50.2.0" || version === "50.3.0" || version === "50.4.0" || version === "50.5.0" || version === "50.6.0" || version === "50.7.0" || version === "50.8.0" || version === "51.0.0" || version === "51.1.0" || version === "51.2.0" || version === "51.3.0" || version === "51.4.0" || version === ORDINARY_RECALL_NATIVE_PROTOCOL_VERSION) return "compact_v2";
  return undefined;
}
export const RepresentationAwareRecallProtocolVersionSchema = z.enum([
  "18.0.0", "18.1.0", "19.0.0", "19.1.0", "20.0.0", "27.0.0", "28.0.0", "29.0.0", "30.0.0", "31.0.0", "32.0.0", "33.0.0", "34.0.0", "34.1.0", "35.0.0", "36.0.0", "37.0.0", "38.0.0", "39.0.0", "39.1.0", "39.2.0", "40.0.0", "41.0.0", "41.1.0", "41.2.0", "42.0.0", "43.0.0", "44.0.0", "44.1.0", "44.1.1", "45.0.0", "46.0.0", "47.0.0", "47.1.0", "47.2.0", "48.0.0", "48.1.0", "49.0.0", "50.0.0", "50.1.0", "50.2.0", "50.3.0", "50.4.0", "50.5.0", "50.6.0", "50.7.0", "50.8.0", "51.0.0", "51.1.0", "51.2.0", "51.3.0", "51.4.0", ORDINARY_RECALL_NATIVE_PROTOCOL_VERSION
]);
export const OrdinaryRecallProtocolVersionSchema = z.enum([
  "14.1.0", "15.0.0", "16.0.0", "17.0.0", ...RepresentationAwareRecallProtocolVersionSchema.options
]);

/** Installed provenance is independent of the explicitly supported archive producers. */
export function installedRecallProtocolVersion(): string {
  const entry = fileURLToPath(import.meta.resolve("@do-soul/alaya-protocol"));
  const manifest = JSON.parse(readFileSync(resolve(dirname(entry), "../package.json"), "utf8")) as { version?: unknown };
  return z.string().min(1).parse(manifest.version);
}
const Digest = z.string().regex(/^[a-f0-9]{64}$/u);
const Commit = z.string().regex(/^[a-f0-9]{40}$/u);
const Time = z.string().datetime();
const Count = z.number().int().nonnegative();

export const OrdinaryRecallCaptureConfigSchema = z.object({
  capture_contract: z.literal(ORDINARY_RECALL_CAPTURE_CONTRACT),
  public_semantics: z.enum([ORDINARY_RECALL_PUBLIC_SEMANTICS, "ordinary-native-field.v4", "ordinary-native-field.v5", "ordinary-native-field.v6", "ordinary-native-field.v7", "ordinary-native-field.v8", "ordinary-native-field.v9", "ordinary-native-field.v10", "ordinary-native-field.v11", "ordinary-native-field.v12", "ordinary-native-field.v13", "ordinary-native-field.v14", "ordinary-native-field.v15", ORDINARY_RECALL_NATIVE_PUBLIC_SEMANTICS]),
  protocol_package_version: OrdinaryRecallProtocolVersionSchema,
  candidate: Commit, tree: Commit, implementation_revision: z.string().refine(isAuthorityRevision),
  snapshot_path: z.string().min(1), snapshot_sha256: Digest,
  workspace_id: z.string().min(1), run_id: z.string().min(1),
  first_request: SoulMemorySearchRequestSchema,
  expected_target: SourceEvidenceTargetSchema, expected_source_bytes: Count,
  bounds: z.object({
    membership_calls: Count.min(1).max(64), payload_expansion_calls: Count.max(64),
    total_recall_calls: Count.min(1).max(64), payload_byte_budget: Count.min(1).max(1048576),
    public_envelope_observation_bytes: Count.min(1).max(1048576),
    default_native_request: RequestBudgetSchema
  }).passthrough(),
  provider_calls: z.literal(0), consumer_calls: z.literal(0)
}).passthrough().superRefine((config, context) => {
  if (!validInitialContract(config) || config.expected_target.workspace_id !== config.workspace_id ||
      config.expected_target.root_kind !== "source_record" || config.expected_target.span !== undefined) {
    context.addIssue({ code: "custom", message: "unsupported ordinary Recall producer or initial public contract" });
  }
});
export type OrdinaryRecallCaptureConfig = z.infer<typeof OrdinaryRecallCaptureConfigSchema>;

const { expected_target: _singleTarget, expected_source_bytes: _singleSourceBytes, ...CaptureShape } = OrdinaryRecallCaptureConfigSchema.shape;
export const OrdinaryRecallMultiSourceConfigSchema = z.object({ ...CaptureShape,
  capture_contract: z.literal(ORDINARY_RECALL_MULTI_SOURCE_CAPTURE_CONTRACT),
  protocol_package_version: RepresentationAwareRecallProtocolVersionSchema,
  expected_target: z.never().optional(), expected_source_bytes: z.never().optional()
}).passthrough().superRefine((config, context) => {
  if (!validInitialContract(config)) {
    context.addIssue({ code: "custom", message: "unsupported multi-source Recall producer or initial public contract" });
  }
});
export type OrdinaryRecallMultiSourceConfig = z.infer<typeof OrdinaryRecallMultiSourceConfigSchema>;
export const OrdinaryRecallArchiveConfigSchema = z.discriminatedUnion("capture_contract", [
  OrdinaryRecallCaptureConfigSchema, OrdinaryRecallMultiSourceConfigSchema
]);
export type OrdinaryRecallArchiveConfig = z.infer<typeof OrdinaryRecallArchiveConfigSchema>;

function validInitialContract(config: Pick<OrdinaryRecallCaptureConfig,
  "first_request" | "implementation_revision" | "candidate" | "protocol_package_version" | "public_semantics">): boolean {
  const request = config.first_request;
  const native = nativeRecallArchiveSemantics(config.protocol_package_version);
  return config.public_semantics === (native ?? ORDINARY_RECALL_PUBLIC_SEMANTICS) &&
    request.result_kind_view === "source_only" && request.enumeration_policy === (native !== undefined ? "native_query" : "canonical") &&
    request.protocol_version === 1 && request.supports_source_evidence === true &&
    request.continuation == null && request.payload_continuation == null &&
    request.scope_class === "project" && Time.safeParse(request.source_observed_at).success &&
    (config.implementation_revision === config.candidate || config.implementation_revision.startsWith(`git-worktree-v1:${config.candidate}:`));
}

export const OrdinaryRecallPreparationSchema = z.object({
  status: z.literal("prepared_not_executed"), prepared_at: Time,
  candidate: Commit, tree: Commit, native_implementation_revision: z.string().refine(isAuthorityRevision),
  config_identity: Digest, operator_sha256: Digest
}).passthrough();
export const OrdinaryRecallReservationSchema = z.object({
  candidate: Commit, tree: Commit, lane: z.string().min(1), reserved_at: Time,
  config_identity: Digest, operator_sha256: Digest, retry: z.literal(false)
}).passthrough();
export const OrdinaryRecallRequestRecordSchema = z.object({
  ordinal: Count.min(1), phase: z.enum(["membership", "payload"]), tool: z.literal("soul.recall"),
  arguments: SoulMemorySearchRequestSchema, reserved_at: Time, retry: z.literal(false)
}).strict();
export type OrdinaryRecallRequestRecord = z.infer<typeof OrdinaryRecallRequestRecordSchema>;
export const OrdinaryRecallContextSchema = z.object({
  workspaceId: z.string().min(1), runId: z.string().min(1), agentTarget: z.literal("bench-runner"),
  sessionId: z.string().min(1), surfaceId: z.string().nullable()
}).strict();
export type OrdinaryRecallContext = z.infer<typeof OrdinaryRecallContextSchema>;
export const OrdinaryRecallEnvelopeSchema = z.object({
  content: z.array(z.record(z.string(), z.unknown())), structuredContent: z.unknown().optional(),
  isError: z.boolean().optional()
}).passthrough();
export type OrdinaryRecallEnvelope = z.infer<typeof OrdinaryRecallEnvelopeSchema>;
export const OrdinaryRecallWireRecordSchema = z.object({
  ordinal: Count.min(1), at: Time, direction: z.enum(["client_to_server", "server_to_client"]),
  message: z.object({ jsonrpc: z.literal("2.0"), id: z.union([z.string(), z.number().int()]).optional(),
    method: z.string().optional(), params: z.unknown().optional(), result: z.unknown().optional(),
    error: z.unknown().optional() }).passthrough()
}).strict();
export type OrdinaryRecallWireRecord = z.infer<typeof OrdinaryRecallWireRecordSchema>;
export const OrdinaryRecallObservationSchema = z.object({
  membership_calls: Count, payload_expansion_calls: Count, calls: Count,
  contiguous_delivered_bytes: Count, source_complete: z.boolean(), stop_reason: z.string().min(1),
  first_source_exposure: z.unknown().nullable(), pages: z.array(z.unknown()),
  trusted_principal: OrdinaryRecallContextSchema.nullable(), query_identity: z.array(z.unknown()).nullable(),
  remaining_tail_bytes: Count
}).strict();
export const OrdinaryRecallSourceStateSchema = z.object({ target: SourceEvidenceTargetSchema,
  contiguous_delivered_bytes: Count, source_complete: z.boolean(), remaining_tail_bytes: Count }).strict();
export const OrdinaryRecallMultiSourceObservationSchema = OrdinaryRecallObservationSchema.omit({
  contiguous_delivered_bytes: true, remaining_tail_bytes: true
}).extend({ source_states: z.array(OrdinaryRecallSourceStateSchema), membership_complete: z.boolean() }).strict();
export const OrdinaryRecallProcessResultSchema = z.object({
  status: z.enum(["closed", "failed_or_interrupted"]),
  close: z.object({ code: z.number().int().nullable(), signal: z.string().nullable() }).strict(),
  forced: z.boolean(), child_error: z.unknown().nullable(), process_in_flight: z.literal(false), no_retry: z.literal(true)
}).passthrough().superRefine((result, context) => {
  const successfulExit = result.close.code === 0 && !result.forced && result.child_error === null;
  if ((result.status === "closed") !== successfulExit) {
    context.addIssue({ code: "custom", path: ["status"], message: "process status contradicts the producer exit record" });
  }
});
export const OrdinaryRecallShutdownSchema = z.object({
  at: Time, shutdown_awaited: z.literal(true), daemon_started: z.boolean(),
  frozen_source_file_unchanged: z.literal(true), snapshot_sha256: Digest,
  failure: z.unknown().nullable(), provider_calls: z.literal(0), consumer_calls: z.literal(0)
}).passthrough();
