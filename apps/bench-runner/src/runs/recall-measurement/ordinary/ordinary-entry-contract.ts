import { z } from "zod";
import {
  ScopeClassSchema, QueryInterpretationProposalSchema, SoulMemorySearchRequestSchema, SoulMemorySearchResponseSchema,
  SoulRecallPassageResponseSchema, SOURCE_SEMANTIC_LIBRARY_PAGE_BUDGET,
  SourceDeliveredSpanSchema, RecallTargetRefSchema, type AuthorizedScopesAdmission, type ScopeClass
} from "@do-soul/alaya-protocol";
import { FirstExposurePageSchema } from "../../measurement/first-exposure-session.js";
import { OrdinaryRecallEnvelopeSchema } from "./ordinary-recall-contract.js";

/** Live bounded-progress capture policy. Historical v2 stopped on interrupted/unavailable
 * before following issued tokens; its observations must never be relabelled as v3. */
export const ORDINARY_RECALL_ENTRY_CONTRACT = "ordinary-recall-public-entry-v3" as const;
/** Public membership width. Not `SemanticChainConfig.budget.page_budget`. */
export const ORDINARY_RECALL_PUBLIC_PAGE_SLOTS = SOURCE_SEMANTIC_LIBRARY_PAGE_BUDGET;
/** Occupied delivery slots needed for a resolved @10 prefix. */
export const ORDINARY_RECALL_OBSERVED_SLOT_TARGET = 10 as const;
/** Hard membership-call bound; stop earlier at ten occupied slots or admitted tail exhaustion. */
export const ORDINARY_RECALL_PUBLIC_PAGE_LIMIT = 64 as const;
export const ORDINARY_RECALL_STOP_CAUSES = [
  "observed_ten_slot_prefix", "occupancy_tail_exhausted", "no_issued_continuation",
  "terminal_index", "membership_page_bound", "not_run", "unavailable", "failed"
] as const;

/**
 * Library RequestBudget / output_byte_limit / access_policy are not soul.recall fields.
 * Public MCP keeps its encoder and runtime defaults (including envelope caps) instead of
 * injecting library numbers to force equality.
 */
export const ORDINARY_RECALL_UNMAPPED_DIMENSIONS = Object.freeze([
  "budget.work_units", "budget.memory_bytes", "budget.page_budget", "budget.finalization_reserve",
  "budget.min_envelope", "output_byte_limit", "access_policy", "correspondence_demand",
  "correspondence_cap", "correspondence_pair_cap", "correspondence_generation", "discovery_page_cap",
  "source_index", "source_preview_extents", "max_output_tokens"
] as const);

const Digest = z.string().regex(/^[a-f0-9]{64}$/u);
export const OrdinaryRecallEntryQuerySchema = z.object({
  query_key: Digest, original_query: z.string().min(1),
  interpretation_proposal: QueryInterpretationProposalSchema.optional()
}).strict();
/** Declared readers of one membership window; `current` reads only the delivered slots. */
export const ORDINARY_RECALL_READERS = ["current", "end_continuation"] as const;
/** Payload calls one cut slot may spend under the end-continuation reader. */
export const ORDINARY_END_CONTINUATION_CALL_LIMIT = 12 as const;
export const OrdinaryRecallEntryInputSchema = z.object({
  config: z.unknown(), root: z.string().min(1),
  queries: z.array(OrdinaryRecallEntryQuerySchema).min(1),
  reader: z.enum(ORDINARY_RECALL_READERS).optional(),
  measure_first_page_latency: z.literal(true).optional(),
  max_results: z.number().int().min(1).max(1000).optional(),
  response_view: z.enum(["full", "passage"]).optional()
}).strict().refine(input => input.response_view !== "passage" || input.reader !== "end_continuation", {
  path: ["reader"], message: "end_continuation requires full response source intervals"
});

export const OrdinaryRecallSourceIntervalSchema = z.object({
  slot_index: z.number().int().nonnegative(),
  target: RecallTargetRefSchema,
  span: SourceDeliveredSpanSchema.nullable(),
  /** End of the witness range the slot opened at (navigation `evidence_variant`), when it opened at one. */
  opening_end: z.number().int().positive().optional()
}).strict();
/** After the membership window, each cut slot read on from its delivered end until complete. */
export const OrdinaryEndContinuationSchema = z.object({
  cut_slots: z.number().int().nonnegative(),
  completed_slots: z.number().int().nonnegative(),
  payload_calls: z.number().int().nonnegative(),
  continuations: z.array(z.object({
    slot_index: z.number().int().nonnegative(), target: RecallTargetRefSchema, span: SourceDeliveredSpanSchema,
    /** The bytes before a slot that opened mid-root, read after the rest of the root. */
    part: z.literal("prefix").optional()
  }).strict()),
  issues: z.array(z.string().min(1)),
  latency_ms: z.number().finite().nonnegative()
}).strict();
export type OrdinaryEndContinuation = z.infer<typeof OrdinaryEndContinuationSchema>;
export const OrdinaryRecallEntryPageSchema = z.object({
  ordinal: z.number().int().min(1).max(ORDINARY_RECALL_PUBLIC_PAGE_LIMIT),
  phase: z.literal("membership"),
  request: SoulMemorySearchRequestSchema,
  public_call: z.object({
    request: z.object({ name: z.literal("soul.recall"), arguments: z.record(z.string(), z.unknown()) }).strict(),
    response: z.unknown()
  }).strict().nullable(),
  envelope: OrdinaryRecallEnvelopeSchema.nullable(),
  output: SoulMemorySearchResponseSchema.nullable(),
  passage_output: SoulRecallPassageResponseSchema.nullable().optional(),
  first_exposure: FirstExposurePageSchema.nullable(),
  /** Invalid captured envelopes/outputs are failures, not valid responses with unobserved metadata. */
  response_state: z.enum(["success", "public_error", "transport_error", "invalid_response", "unknown"]),
  observation: z.enum(["observed", "unobserved"]),
  client_elapsed_ms: z.number().finite().nonnegative().optional(),
  /** Admitted delivery slots on this page, including non-body results. Not source_intervals.length. */
  occupied_slots: z.number().int().nonnegative(),
  source_intervals: z.array(OrdinaryRecallSourceIntervalSchema),
  complete: z.boolean(),
  continuation: z.enum(["none", "present", "unknown"]),
  terminal_tail: z.object({
    status: z.enum(["exhausted", "open", "unknown"]), reason: z.string().min(1)
  }).strict(),
  reason: z.string().min(1).nullable()
}).strict();
const SnapshotIdentitySchema = z.object({
  query_id: z.string().min(1), snapshot_id: z.string().min(1), result_version: z.string().min(1),
  interpretation_id: z.string().min(1), as_of: z.string().min(1)
}).strict();
const Unobserved = z.enum([
  "work_units", "memory_bytes", "finalization_reserve", "min_envelope", "provider_calls"
]);
/** Native work/bytes stay unavailable on the public envelope; client MCP elapsed is not worker time. */
export const OrdinaryCostSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("available"), value: z.number().finite().nonnegative(), source: z.string().min(1)
  }).strict(),
  z.object({ status: z.literal("unavailable"), reason: z.string().min(1) }).strict()
]);
export const OrdinaryRecallQueryRowSchema = z.object({
  query_key: Digest, original_query: z.string().min(1),
  status: z.enum(["not_run", "unavailable", "failed", "partial", "complete"]),
  reason: z.string().min(1).optional(),
  snapshot_identity: SnapshotIdentitySchema.nullable(),
  pages: z.array(OrdinaryRecallEntryPageSchema).max(ORDINARY_RECALL_PUBLIC_PAGE_LIMIT),
  page_count: z.number().int().nonnegative().max(ORDINARY_RECALL_PUBLIC_PAGE_LIMIT),
  stop_cause: z.enum(ORDINARY_RECALL_STOP_CAUSES),
  first_exposure: FirstExposurePageSchema.nullable(),
  source_intervals: z.array(OrdinaryRecallSourceIntervalSchema),
  unobserved_counters: z.array(Unobserved).readonly(),
  costs: z.object({
    work_units: OrdinaryCostSchema, read_bytes: OrdinaryCostSchema, latency_ms: OrdinaryCostSchema
  }).strict(),
  end_continuation: OrdinaryEndContinuationSchema.optional()
}).strict();
export const OrdinaryRecallMappingSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("mapped"), scope_class: ScopeClassSchema.nullable(),
    max_results: z.number().int().min(1).max(1000),
    observed_slot_target: z.literal(ORDINARY_RECALL_OBSERVED_SLOT_TARGET),
    unmapped_dimensions: z.array(z.string()).readonly()
  }).strict(),
  z.object({
    status: z.literal("not_run"), reason: z.string().min(1),
    unmapped_dimensions: z.array(z.string()).readonly()
  }).strict()
]);
export const OrdinaryRecallExecutionSchema = z.object({
  contract: z.literal(ORDINARY_RECALL_ENTRY_CONTRACT),
  input_identity: Digest, config_identity: Digest,
  mapping: OrdinaryRecallMappingSchema,
  consumer_model_calls: z.literal(0),
  rows: z.array(OrdinaryRecallQueryRowSchema)
}).strict();
/** Read-only adapter for sealed original observations 0–33. Remove when that archive
 * consumer retires; live execution accepts/writes only the current contract. */
export const OrdinaryRecallArchiveSchema = z.union([
  OrdinaryRecallExecutionSchema,
  OrdinaryRecallExecutionSchema.extend({ contract: z.literal("ordinary-recall-public-entry-v2") })
]);
export type OrdinaryRecallEntryInput = z.infer<typeof OrdinaryRecallEntryInputSchema>;
export type OrdinaryRecallExecution = z.infer<typeof OrdinaryRecallExecutionSchema>;
export type OrdinaryRecallQueryRow = z.infer<typeof OrdinaryRecallQueryRowSchema>;
export type OrdinaryRecallMapping = z.infer<typeof OrdinaryRecallMappingSchema>;

export type OrdinaryScopeMapping =
  | { readonly status: "mapped"; readonly scope_class: ScopeClass | null }
  | { readonly status: "not_run"; readonly reason: string };

/**
 * MCP `soul.recall` has `scope_class` (nullable filter), not `authorized_scopes`.
 * Chat maps a single class onto the runner principal array and `null` onto unrestricted.
 * Denied, omitted-principal, and multi-scope named sets have no equivalent; do not broaden.
 */
export function mapOrdinaryRecallScope(admission: AuthorizedScopesAdmission): OrdinaryScopeMapping {
  if (admission.mode === "unrestricted") return { status: "mapped", scope_class: null };
  if (admission.mode === "denied") {
    return { status: "not_run", reason: "ordinary soul.recall cannot express denied authorized_scopes; null scope_class is unrestricted, not denied" };
  }
  if (admission.scopes.length !== 1) {
    return { status: "not_run", reason: "ordinary soul.recall scope_class cannot express multiple authorized scopes without silently narrowing or broadening" };
  }
  const scope = ScopeClassSchema.safeParse(admission.scopes[0]);
  if (!scope.success) {
    return { status: "not_run", reason: "ordinary soul.recall scope_class cannot express the authorized scope name" };
  }
  return { status: "mapped", scope_class: scope.data };
}

/** Parsed public `soul.recall` request. Wire input may omit continuation claim-demand defaults. */
export type OrdinaryRecallPublicRequest = z.output<typeof SoulMemorySearchRequestSchema>;
export function buildOrdinaryRecallRequest(input: Readonly<{
  query: string; scope_class: ScopeClass | null; source_observed_at: string;
  max_results?: number;
  response_view?: "full" | "passage";
  interpretation_proposal?: OrdinaryRecallPublicRequest["interpretation_proposal"];
}>): OrdinaryRecallPublicRequest {
  return SoulMemorySearchRequestSchema.parse({
    query: input.query, scope_class: input.scope_class, dimension: null, domain_tags: null,
    max_results: input.max_results ?? (input.response_view === "passage" ? undefined : ORDINARY_RECALL_PUBLIC_PAGE_SLOTS),
    source_observed_at: input.source_observed_at,
    enumeration_policy: "native_query", result_kind_view: "source_only", protocol_version: 1,
    supports_source_evidence: true,
    ...(input.response_view === "passage" ? { response_view: "passage" as const } : {}),
    ...(input.interpretation_proposal === undefined ? {} : { interpretation_proposal: input.interpretation_proposal })
  });
}

export const UNOBSERVED_ORDINARY_COUNTERS = Object.freeze([
  "work_units", "memory_bytes", "finalization_reserve", "min_envelope", "provider_calls"
] as const);
