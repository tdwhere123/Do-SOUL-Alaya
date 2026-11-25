import { z } from "zod";
import { BoundedIdSchema, NonEmptyStringSchema, NonNegativeIntSchema } from "../shared/schema-primitives.js";
import { utf8ByteLength } from "../shared/utf8-byte-length.js";

const TemporalCompatibilitySchema = z.enum(["within_window", "outside_window"]);
const IssuedSpanKindSchema = z.enum(["exposure", "line", "sentence", "clause"]);
export type IssuedSpanKind = z.infer<typeof IssuedSpanKindSchema>;

const MentionKindSchema = z.enum(["entity_or_event", "count_summary"]);
export type MentionKind = z.infer<typeof MentionKindSchema>;

const MentionRealizationStateSchema = z.enum([
  "realized_current",
  "realized_historical",
  "planned_or_hypothetical",
  "unknown"
]);
export type MentionRealizationState = z.infer<typeof MentionRealizationStateSchema>;

const MentionHolderRoleSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("attributed"),
    holder_span_id: BoundedIdSchema,
    target_matches_question_subject: z.boolean()
  }).strict(),
  z.object({
    status: z.literal("unattributed")
  }).strict()
]);
export type MentionHolderRole = z.infer<typeof MentionHolderRoleSchema>;

const MentionTemporalQualificationSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("qualified"),
    time_span_id: BoundedIdSchema,
    compatibility: TemporalCompatibilitySchema
  }).strict(),
  z.object({
    status: z.literal("undated")
  }).strict()
]);
export type MentionTemporalQualification = z.infer<typeof MentionTemporalQualificationSchema>;

export const SourceExposureDescriptorSchema = z.object({
  workspace_id: BoundedIdSchema,
  root_id: BoundedIdSchema,
  source_version: BoundedIdSchema,
  content_digest: BoundedIdSchema,
  start_byte: NonNegativeIntSchema,
  end_byte: NonNegativeIntSchema,
  text: z.string(),
  recorded_at: z.string().min(1).max(128).optional(),
  label: z.string().min(1).max(64).optional(),
  delivery_id: BoundedIdSchema.optional()
}).strict().superRefine((value, ctx) => {
  if (value.end_byte < value.start_byte) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "end_byte must be >= start_byte", path: ["end_byte"] });
    return;
  }
  const actualBytes = utf8ByteLength(value.text);
  if (actualBytes !== value.end_byte - value.start_byte) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `text UTF-8 byte length (${actualBytes}) must equal end_byte - start_byte (${value.end_byte - value.start_byte})`,
      path: ["text"]
    });
  }
});
export type SourceExposureDescriptor = z.infer<typeof SourceExposureDescriptorSchema>;

export const IssuedSpanEntrySchema = z.object({
  span_id: BoundedIdSchema,
  root_id: BoundedIdSchema,
  source_version: BoundedIdSchema,
  content_digest: BoundedIdSchema,
  rel_start: NonNegativeIntSchema,
  rel_end: NonNegativeIntSchema,
  abs_start: NonNegativeIntSchema,
  abs_end: NonNegativeIntSchema,
  kind: IssuedSpanKindSchema,
  text: NonEmptyStringSchema
}).strict();
export type IssuedSpanEntry = z.infer<typeof IssuedSpanEntrySchema>;

export const HostSpanCatalogSchema = z.object({
  exposure: SourceExposureDescriptorSchema,
  spans: z.array(IssuedSpanEntrySchema)
}).strict();
export type HostSpanCatalog = z.infer<typeof HostSpanCatalogSchema>;

export const MentionCandidateInputSchema = z.object({
  mention_id: BoundedIdSchema,
  root_id: BoundedIdSchema,
  source_version: BoundedIdSchema,
  content_digest: BoundedIdSchema,
  mention_span_id: BoundedIdSchema,
  qualifier_span_ids: z.array(BoundedIdSchema).max(32).optional(),
  caller_quote: z.string().max(65536).optional(),
  kind: MentionKindSchema.optional(),
  canonical_key: BoundedIdSchema.optional(),
  compatibility_keys: z.array(BoundedIdSchema).max(32).optional(),
  holder_role: MentionHolderRoleSchema,
  realization_state: MentionRealizationStateSchema,
  temporal_qualification: MentionTemporalQualificationSchema
}).strict();
export type MentionCandidateInput = z.infer<typeof MentionCandidateInputSchema>;

export type MentionAdmissionRefusalReason =
  | "version_or_digest_mismatch"
  | "unknown_mention_span"
  | "unknown_qualifier_span"
  | "span_outside_exposure"
  | "invalid_utf8_boundary"
  | "quote_mismatch"
  | "count_numeral_without_referent"
  | "count_summary_rejected"
  | "role_header_only_rejected"
  | "batch_replacement_aborted";

export type AdmittedMention = Readonly<{
  mention_id: string;
  exposure_ref?: string;
  workspace_id: string;
  root_id: string;
  source_version: string;
  content_digest: string;
  mention_span: IssuedSpanEntry;
  qualifier_spans: readonly IssuedSpanEntry[];
  holder_span?: IssuedSpanEntry;
  time_span?: IssuedSpanEntry;
  verbatim_text: string;
  canonical_key?: string;
  compatibility_keys: readonly string[];
  holder_role: MentionHolderRole;
  holder_text?: string;
  realization_state: MentionRealizationState;
  temporal_qualification: MentionTemporalQualification;
  time_text?: string;
  recorded_at?: string;
  label?: string;
  delivery_id?: string;
}>;

export type MentionAdmissionResult =
  | Readonly<{ status: "admitted"; mention: AdmittedMention }>
  | Readonly<{ status: "rejected"; mention_id: string; reason: MentionAdmissionRefusalReason; detail: string }>;

export const MentionEqualityEdgeSchema = z.object({
  edge_id: BoundedIdSchema,
  left_mention_id: BoundedIdSchema,
  right_mention_id: BoundedIdSchema,
  supporting_span_ids: z.array(BoundedIdSchema).min(1).max(32).optional(),
  compatibility_keys: z.array(BoundedIdSchema).max(32)
}).strict();
export type MentionEqualityEdge = z.infer<typeof MentionEqualityEdgeSchema>;

export const MentionDifferenceEdgeSchema = z.object({
  edge_id: BoundedIdSchema,
  left_mention_id: BoundedIdSchema,
  right_mention_id: BoundedIdSchema,
  supporting_span_ids: z.array(BoundedIdSchema).min(1).max(32).optional(),
  reason: z.string().min(1).max(256).optional()
}).strict();
export type MentionDifferenceEdge = z.infer<typeof MentionDifferenceEdgeSchema>;

export type TemporalRequirement = "any" | "within_window";

export const MentionEvaluationPolicySchema = z.object({
  temporal_requirement: z.enum(["any", "within_window"]),
  allowed_realization_states: z.array(MentionRealizationStateSchema).min(1),
  require_attributed_subject: z.boolean().optional()
}).strict();
export type MentionEvaluationPolicy = z.infer<typeof MentionEvaluationPolicySchema>;

export type ComponentTemporalPremise = Readonly<{
  root_id: string;
  source_version: string;
  content_digest: string;
  mention_id: string;
  span_id: string;
}>;

export type ComponentTemporalProvenance = Readonly<{
  status: "within_window" | "outside_window" | "undated" | "conflict";
  derived_from_cross_record: boolean;
  premises: readonly ComponentTemporalPremise[];
}>;

export type ContractedMentionComponent = Readonly<{
  component_id: string;
  mention_ids: readonly string[];
  source_roots: readonly Readonly<{
    root_id: string;
    source_version: string;
    content_digest: string;
    label?: string;
  }>[];
  holder_matches_subject: boolean;
  realization_states: readonly MentionRealizationState[];
  temporal: ComponentTemporalProvenance;
  qualifies_for_task: boolean;
  has_internal_difference_conflict: boolean;
  has_qualifier_conflict: boolean;
}>;

export type CountCertificationResult = Readonly<{
  status: "certified" | "conflict" | "empty";
  exact_count?: number;
  min_distinct: number;
  max_distinct: number;
  bound_status: "exact_chromatic" | "clique_lower_bound";
  qualifying_component_count: number;
  components: readonly ContractedMentionComponent[];
  conflict_details: readonly string[];
}>;

const MissingDistinctionSchema = z.enum([
  "temporal_qualification",
  "holder_attribution",
  "unread_span",
  "instance_identity",
  "realization_state"
]);
export type MissingDistinction = z.infer<typeof MissingDistinctionSchema>;

export const GapLegalActionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("open_at"),
    root_id: BoundedIdSchema,
    byte_offset: NonNegativeIntSchema,
    label: z.string().min(1).max(64).optional(),
    delivery_id: BoundedIdSchema.optional()
  }).strict(),
  z.object({
    kind: z.literal("open_directory_entry"),
    label: z.string().min(1).max(64),
    matched_tokens: z.array(NonEmptyStringSchema).min(1).max(64),
    delivery_id: BoundedIdSchema.optional()
  }).strict(),
  z.object({
    kind: z.literal("adjacent_turns"),
    root_id: BoundedIdSchema,
    adjacent_turns: z.union([z.literal(1), z.literal(2)]),
    label: z.string().min(1).max(64).optional(),
    delivery_id: BoundedIdSchema.optional()
  }).strict(),
  z.object({
    kind: z.literal("bridge_recall"),
    query_hint: NonEmptyStringSchema,
    bridge_tokens: z.array(NonEmptyStringSchema).min(1).max(32)
  }).strict()
]);
export type GapLegalAction = z.infer<typeof GapLegalActionSchema>;

export const TaskLocalGapSchema = z.object({
  gap_id: NonEmptyStringSchema,
  task_revision: BoundedIdSchema,
  cited_mention_ids: z.array(BoundedIdSchema),
  disagreement: z.tuple([NonEmptyStringSchema, NonEmptyStringSchema]),
  missing_distinction: MissingDistinctionSchema,
  legal_action: GapLegalActionSchema,
  evidence_weight: z.literal(0)
}).strict();
export type TaskLocalGap = z.infer<typeof TaskLocalGapSchema>;

export const TaskStoppingStateSchema = z.enum([
  "determined",
  "conflict",
  "budget_exhausted",
  "indistinguishable_under_available_reads",
  "unresolved_under_current_observations",
  "actionable_gap"
]);
export type TaskStoppingState = z.infer<typeof TaskStoppingStateSchema>;

export const PhysicalByteIntervalSchema = z.object({
  root_id: BoundedIdSchema,
  source_version: BoundedIdSchema,
  content_digest: BoundedIdSchema,
  start_byte: NonNegativeIntSchema,
  end_byte: NonNegativeIntSchema
}).strict().refine((v) => v.end_byte >= v.start_byte, { message: "end_byte must be >= start_byte" });
export type PhysicalByteInterval = z.infer<typeof PhysicalByteIntervalSchema>;

export const PackCandidatePassageSchema = z.object({
  candidate_id: BoundedIdSchema,
  root_id: BoundedIdSchema,
  source_version: BoundedIdSchema,
  content_digest: BoundedIdSchema,
  label: z.string().min(1).max(64).optional(),
  intervals: z.array(PhysicalByteIntervalSchema).min(1).max(64),
  framing_bytes: NonNegativeIntSchema.optional(),
  unlocked_component_ids: z.array(BoundedIdSchema).max(64),
  obligation_ids: z.array(BoundedIdSchema).max(64),
  access_position: NonNegativeIntSchema
}).strict();
export type PackCandidatePassage = z.infer<typeof PackCandidatePassageSchema>;

export type PackSelectionResult = Readonly<{
  status: "optimal" | "incumbent_retained_on_exhaustion";
  selected_candidate_ids: readonly string[];
  selected_roots: readonly string[];
  total_slots: number;
  total_interval_union_bytes: number;
  covered_obligations: readonly string[];
  certified_min_distinct: number;
  certified_max_distinct: number;
  search_nodes_visited: number;
  used_incumbent_fallback: boolean;
}>;
