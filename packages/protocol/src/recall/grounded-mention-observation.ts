import { z } from "zod";
import {
  BoundedIdSchema,
  IsoDatetimeStringSchema,
  NonEmptyStringSchema,
  NonNegativeIntSchema,
  PositiveIntSchema,
  utcInstantOrderKey
} from "../shared/schema-primitives.js";
import { utf8ByteLength } from "../shared/utf8-byte-length.js";
import type { PackAnytimeBounds } from "./task-delivery-receipt.js";

const MINUTE_UTC_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}Z$/u;
const OFFSET_ISO_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?([+-])(\d{2}):(\d{2})$/u;
const pad2 = (n: number): string => String(n).padStart(2, "0");

/** Normalizes Z or signed ±HH:MM ISO-8601 observation instants into canonical UTC Z form while rejecting invalid dates/offsets. */
export function normalizeObservationInstantToUtc(value: string): string | undefined {
  if (typeof value !== "string" || value.length === 0 || value.length > 64) return undefined;
  if (IsoDatetimeStringSchema.safeParse(value).success) {
    return MINUTE_UTC_RE.test(value) ? `${value.slice(0, -1)}:00Z` : value;
  }
  const m = OFFSET_ISO_RE.exec(value);
  if (m === null) return undefined;
  const [, ys, ms, ds, hhs, mms, sss = "00", frac = "", sign, ohs, oms] = m;
  const y = Number(ys), mo = Number(ms), d = Number(ds), hh = Number(hhs), mm = Number(mms), ss = Number(sss);
  const offH = Number(ohs), offM = Number(oms);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || hh > 23 || mm > 59 || ss > 59 || offH > 23 || offM > 59) return undefined;
  const chk = new Date(0);
  chk.setUTCFullYear(y, mo - 1, d);
  chk.setUTCHours(hh, mm, ss, 0);
  const localMs = chk.getTime();
  if (chk.getUTCFullYear() !== y || chk.getUTCMonth() + 1 !== mo || chk.getUTCDate() !== d ||
    chk.getUTCHours() !== hh || chk.getUTCMinutes() !== mm || chk.getUTCSeconds() !== ss) return undefined;
  const utc = new Date(localMs - (sign === "+" ? 1 : -1) * (offH * 3_600_000 + offM * 60_000));
  const uy = utc.getUTCFullYear();
  if (uy < 0 || uy > 9999) return undefined;
  const formatted = `${String(uy).padStart(4, "0")}-${pad2(utc.getUTCMonth() + 1)}-${pad2(utc.getUTCDate())}T${pad2(utc.getUTCHours())}:${pad2(utc.getUTCMinutes())}:${pad2(utc.getUTCSeconds())}${frac.length > 0 ? `.${frac}` : ""}Z`;
  return IsoDatetimeStringSchema.safeParse(formatted).success ? formatted : undefined;
}

/** Exact binary-sortable UTC order key across Z and signed-offset observation ISO-8601 instants. */
export function observationInstantOrderKey(value: string): string | undefined {
  const utc = normalizeObservationInstantToUtc(value);
  return utc === undefined ? undefined : utcInstantOrderKey(utc);
}

/** Compares two observation ISO-8601 instants via UTC normalization (-1, 0, 1, or undefined if invalid). */
export function compareObservationInstants(left: string, right: string): number | undefined {
  const l = observationInstantOrderKey(left), r = observationInstantOrderKey(right);
  return l === undefined || r === undefined ? undefined : l === r ? 0 : l < r ? -1 : 1;
}

export const ObservationInstantStringSchema = z.string().min(1).max(64).refine(
  (value) => normalizeObservationInstantToUtc(value) !== undefined,
  { message: "Invalid observation ISO datetime" }
);

export const IssuedSpanKindSchema = z.enum(["exposure", "line", "sentence", "clause"]);
export type IssuedSpanKind = z.infer<typeof IssuedSpanKindSchema>;

export const TypedEvidenceLocatorSchema = z.discriminatedUnion("modality", [
  z.object({ modality: z.literal("text_utf8_span"), start_byte: NonNegativeIntSchema, end_byte: NonNegativeIntSchema }).strict().superRefine((value, ctx) => {
    if (value.end_byte <= value.start_byte) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "end_byte must be > start_byte", path: ["end_byte"] });
  })
]);
export type TypedEvidenceLocator = z.infer<typeof TypedEvidenceLocatorSchema>;

export const TurnAttributionSchema = z.object({
  speaker: NonEmptyStringSchema.max(256).optional(),
  host_role: z.enum(["user", "assistant", "system"]).optional()
}).strict();
export type TurnAttribution = z.infer<typeof TurnAttributionSchema>;

export const DeliverySlotSchema = z.object({ delivery_id: BoundedIdSchema, label: z.string().min(1).max(64) }).strict();
export type DeliverySlot = z.infer<typeof DeliverySlotSchema>;

export const SourceExposureDescriptorSchema = z.object({
  workspace_id: BoundedIdSchema,
  root_id: BoundedIdSchema,
  source_version: BoundedIdSchema,
  content_digest: BoundedIdSchema,
  start_byte: NonNegativeIntSchema,
  end_byte: NonNegativeIntSchema,
  text: z.string(),
  locator: TypedEvidenceLocatorSchema.optional(),
  recorded_at: z.string().min(1).max(128).optional(),
  turn_attribution: TurnAttributionSchema.optional(),
  delivery_slot: DeliverySlotSchema.optional()
}).strict().superRefine((value, ctx) => {
  if (value.end_byte <= value.start_byte) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "end_byte must be > start_byte", path: ["end_byte"] });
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
  if (value.locator !== undefined && (value.locator.start_byte !== value.start_byte || value.locator.end_byte !== value.end_byte)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "locator byte bounds must match start_byte and end_byte", path: ["locator"] });
  }
});
export type SourceExposureDescriptor = z.infer<typeof SourceExposureDescriptorSchema>;

export const ObservationReadTargetSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("pinned_source"), workspace_id: BoundedIdSchema, root_id: BoundedIdSchema,
    source_version: BoundedIdSchema, content_digest: BoundedIdSchema,
    delivery_id: BoundedIdSchema.optional(), label: z.string().min(1).max(64).optional()
  }).strict(),
  z.object({ kind: z.literal("delivery_slot"), workspace_id: BoundedIdSchema, delivery_id: BoundedIdSchema, label: z.string().min(1).max(64) }).strict(),
  z.object({ kind: z.literal("unaddressable_clue"), label: z.string().min(1).max(64), reason: NonEmptyStringSchema.max(512) }).strict()
]);
export type ObservationReadTarget = z.infer<typeof ObservationReadTargetSchema>;
export type RoutableObservationReadTarget = Exclude<ObservationReadTarget, { readonly kind: "unaddressable_clue" }>;

export const IssuedSpanEntrySchema = z.object({
  span_id: BoundedIdSchema, workspace_id: BoundedIdSchema.optional(),
  root_id: BoundedIdSchema, source_version: BoundedIdSchema, content_digest: BoundedIdSchema,
  rel_start: NonNegativeIntSchema, rel_end: NonNegativeIntSchema, abs_start: NonNegativeIntSchema, abs_end: NonNegativeIntSchema,
  kind: IssuedSpanKindSchema, text: NonEmptyStringSchema
}).strict();
export type IssuedSpanEntry = z.infer<typeof IssuedSpanEntrySchema>;

export const HostSpanCatalogSchema = z.object({
  exposure: SourceExposureDescriptorSchema,
  spans: z.array(IssuedSpanEntrySchema).readonly()
}).strict();
export type HostSpanCatalog = z.infer<typeof HostSpanCatalogSchema>;

export const RealizationStateSchema = z.enum(["realized_current", "realized_historical", "planned_or_hypothetical"]);
export type RealizationState = z.infer<typeof RealizationStateSchema>;
export const ObservationRealizationStateSchema = z.enum(["realized_current", "realized_historical", "planned_or_hypothetical", "unknown"]);
export type ObservationRealizationState = z.infer<typeof ObservationRealizationStateSchema>;

export const TaskObjectiveSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("exact_count") }).strict(),
  z.object({ kind: z.literal("at_least_k"), threshold_k: PositiveIntSchema }).strict(),
  z.object({ kind: z.literal("enumerate") }).strict(),
  z.object({ kind: z.literal("latest"), as_of_iso: ObservationInstantStringSchema.optional() }).strict(),
  z.object({ kind: z.literal("open_qa") }).strict()
]);
export type TaskObjective = z.infer<typeof TaskObjectiveSchema>;

export const TaskTemporalRequirementSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("any") }).strict(),
  z.object({
    kind: z.literal("within_window"),
    start_iso: ObservationInstantStringSchema,
    end_iso: ObservationInstantStringSchema,
    interpretation_clock: NonEmptyStringSchema.max(128)
  }).strict().superRefine((value, ctx) => {
    const cmp = compareObservationInstants(value.start_iso, value.end_iso);
    if (cmp === undefined || cmp > 0) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "start_iso must be <= end_iso", path: ["end_iso"] });
  })
]);
export type TaskTemporalRequirement = z.infer<typeof TaskTemporalRequirementSchema>;

export const ScopeInventoryPinSchema = z.object({
  workspace_id: BoundedIdSchema,
  root_id: BoundedIdSchema,
  source_version: BoundedIdSchema,
  content_digest: BoundedIdSchema,
  byte_length: NonNegativeIntSchema
}).strict();
export type ScopeInventoryPin = z.infer<typeof ScopeInventoryPinSchema>;

export const TaskDeclaredScopeSchema = z.object({
  domain_id: BoundedIdSchema,
  scope_kind: z.enum(["open_corpus", "frozen_authorized_subset"]),
  authorized_inventory_pins: z.array(ScopeInventoryPinSchema).max(1024).readonly().optional()
}).strict();
export type TaskDeclaredScope = z.infer<typeof TaskDeclaredScopeSchema>;

export const TaskContractSchema = z.object({
  contract_version: z.literal(1),
  task_revision: BoundedIdSchema,
  query_digest: BoundedIdSchema,
  query_tokens: z.array(NonEmptyStringSchema.max(256)).max(256).readonly().optional(),
  objective: TaskObjectiveSchema,
  subject_requirement: z.enum(["any", "attributed_match"]),
  temporal_requirement: TaskTemporalRequirementSchema,
  allowed_realization_states: z.array(RealizationStateSchema).min(1).max(3).readonly(),
  declared_scope: TaskDeclaredScopeSchema
}).strict();
export type TaskContract = z.infer<typeof TaskContractSchema>;

export type PremiseGuardExpr =
  | Readonly<{ op: "const"; value: boolean }>
  | Readonly<{ op: "var"; var_id: string }>
  | Readonly<{ op: "not"; arg: PremiseGuardExpr }>
  | Readonly<{ op: "and"; args: readonly PremiseGuardExpr[] }>
  | Readonly<{ op: "or"; args: readonly PremiseGuardExpr[] }>;

export const PremiseGuardExprSchema: z.ZodType<PremiseGuardExpr> = z.lazy(() =>
  z.discriminatedUnion("op", [
    z.object({ op: z.literal("const"), value: z.boolean() }).strict(),
    z.object({ op: z.literal("var"), var_id: BoundedIdSchema }).strict(),
    z.object({ op: z.literal("not"), arg: PremiseGuardExprSchema }).strict(),
    z.object({ op: z.literal("and"), args: z.array(PremiseGuardExprSchema).max(64).readonly() }).strict(),
    z.object({ op: z.literal("or"), args: z.array(PremiseGuardExprSchema).max(64).readonly() }).strict()
  ])
);

export const GuardConstraintProvenanceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("contract_prior"), basis_ref: BoundedIdSchema }).strict(),
  z.object({ kind: z.literal("source_witness"), supporting_spans: z.array(IssuedSpanEntrySchema).min(1).max(32).readonly() }).strict()
]);
export type GuardConstraintProvenance = z.infer<typeof GuardConstraintProvenanceSchema>;

export const GuardConstraintSchema = z.object({
  expr: PremiseGuardExprSchema,
  provenance: GuardConstraintProvenanceSchema
}).strict();
export type GuardConstraint = z.infer<typeof GuardConstraintSchema>;

export const QualificationTruthSchema = z.union([
  z.enum(["true", "false", "unknown"]),
  z.object({ kind: z.literal("guarded"), guard: PremiseGuardExprSchema }).strict()
]);
export type QualificationTruth = z.infer<typeof QualificationTruthSchema>;

export const ObservationKindSchema = z.enum(["instance_mention", "count_summary"]);
export type ObservationKind = z.infer<typeof ObservationKindSchema>;

export const TemporalReadingInputSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("undated") }).strict(),
  z.object({
    kind: z.literal("interval"), start_iso: ObservationInstantStringSchema, end_iso: ObservationInstantStringSchema, time_span_id: BoundedIdSchema
  }).strict().superRefine((value, ctx) => {
    const cmp = compareObservationInstants(value.start_iso, value.end_iso);
    if (cmp === undefined || cmp > 0) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "temporal reading start_iso must be <= end_iso", path: ["end_iso"] });
  })
]);
export type TemporalReadingInput = z.infer<typeof TemporalReadingInputSchema>;

export const TemporalReadingSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("undated") }).strict(),
  z.object({
    kind: z.literal("interval"), start_iso: ObservationInstantStringSchema, end_iso: ObservationInstantStringSchema, time_span: IssuedSpanEntrySchema
  }).strict().superRefine((value, ctx) => {
    const cmp = compareObservationInstants(value.start_iso, value.end_iso);
    if (cmp === undefined || cmp > 0) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "temporal reading start_iso must be <= end_iso", path: ["end_iso"] });
  })
]);
export type TemporalReading = z.infer<typeof TemporalReadingSchema>;

export const GroundedObservationInputSchema = z.object({
  observation_id: BoundedIdSchema, task_revision: BoundedIdSchema.optional(),
  root_id: BoundedIdSchema, source_version: BoundedIdSchema, content_digest: BoundedIdSchema,
  mention_span_id: BoundedIdSchema, supporting_span_ids: z.array(BoundedIdSchema).max(32).readonly().optional(),
  caller_quote: z.string().max(65536).optional(), observation_kind: ObservationKindSchema.optional(),
  canonical_key: BoundedIdSchema.optional(), compatibility_keys: z.array(BoundedIdSchema).max(32).readonly().optional(),
  subject_match: QualificationTruthSchema, category_match: QualificationTruthSchema,
  realization_state: ObservationRealizationStateSchema, realization_guard: PremiseGuardExprSchema.optional(),
  temporal_reading: TemporalReadingInputSchema, state_value: NonEmptyStringSchema.max(1024).optional(),
  effective_at_iso: ObservationInstantStringSchema.optional(), recorded_at: z.string().min(1).max(128).optional(),
  supersedes_observation_id: BoundedIdSchema.optional(), read_target: ObservationReadTargetSchema.optional()
}).strict();
export type GroundedObservationInput = z.infer<typeof GroundedObservationInputSchema>;

export const GroundedObservationSchema = z.object({
  observation_id: BoundedIdSchema, task_revision: BoundedIdSchema.optional(), workspace_id: BoundedIdSchema,
  root_id: BoundedIdSchema, source_version: BoundedIdSchema, content_digest: BoundedIdSchema,
  mention_span: IssuedSpanEntrySchema, supporting_spans: z.array(IssuedSpanEntrySchema).max(32).readonly(),
  verbatim_text: NonEmptyStringSchema, observation_kind: ObservationKindSchema,
  canonical_key: BoundedIdSchema.optional(), compatibility_keys: z.array(BoundedIdSchema).max(32).readonly(),
  subject_match: QualificationTruthSchema, category_match: QualificationTruthSchema,
  realization_state: ObservationRealizationStateSchema, realization_guard: PremiseGuardExprSchema.optional(),
  temporal_reading: TemporalReadingSchema, state_value: NonEmptyStringSchema.max(1024).optional(),
  effective_at_iso: ObservationInstantStringSchema.optional(), recorded_at: z.string().min(1).max(128).optional(),
  supersedes_observation_id: BoundedIdSchema.optional(), read_target: ObservationReadTargetSchema.optional()
}).strict();
export type GroundedObservation = z.infer<typeof GroundedObservationSchema>;

export type ObservationAdmissionRefusalReason =
  | "version_or_digest_mismatch"
  | "unknown_mention_span"
  | "unknown_supporting_span"
  | "span_outside_exposure"
  | "invalid_utf8_boundary"
  | "quote_mismatch"
  | "count_numeral_without_referent"
  | "count_summary_rejected"
  | "exposure_metadata_mismatch";

export type ObservationAdmissionResult =
  | Readonly<{ status: "admitted"; observation: GroundedObservation }>
  | Readonly<{ status: "rejected"; observation_id: string; reason: ObservationAdmissionRefusalReason; detail: string }>;

export const EpistemicStatusSchema = z.enum(["structural_exact", "conditional_hypothesis"]);
export type EpistemicStatus = z.infer<typeof EpistemicStatusSchema>;

export const GroundedEqualityEdgeSchema = z.object({
  edge_id: BoundedIdSchema,
  left_observation_id: BoundedIdSchema,
  right_observation_id: BoundedIdSchema,
  supporting_spans: z.array(IssuedSpanEntrySchema).min(1).max(32).readonly(),
  guard: PremiseGuardExprSchema.optional(),
  epistemic_status: EpistemicStatusSchema,
  compatibility_keys: z.array(BoundedIdSchema).max(32).readonly().optional()
}).strict();
export type GroundedEqualityEdge = z.infer<typeof GroundedEqualityEdgeSchema>;

export const GroundedDifferenceEdgeSchema = z.object({
  edge_id: BoundedIdSchema,
  left_observation_id: BoundedIdSchema,
  right_observation_id: BoundedIdSchema,
  supporting_spans: z.array(IssuedSpanEntrySchema).min(1).max(32).readonly(),
  guard: PremiseGuardExprSchema.optional(),
  epistemic_status: EpistemicStatusSchema,
  reason: NonEmptyStringSchema.max(256).optional()
}).strict();
export type GroundedDifferenceEdge = z.infer<typeof GroundedDifferenceEdgeSchema>;

// ScopeInventoryPinSchema moved above TaskDeclaredScopeSchema.

export const ScopeExtractionReceiptSchema = z.object({
  workspace_id: BoundedIdSchema,
  root_id: BoundedIdSchema,
  source_version: BoundedIdSchema,
  content_digest: BoundedIdSchema,
  covered_intervals: z.array(z.tuple([NonNegativeIntSchema, NonNegativeIntSchema]).readonly()).readonly().superRefine((intervals, ctx) => {
    for (let i = 0; i < intervals.length; i += 1) {
      if (intervals[i]![1] < intervals[i]![0]) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "covered_interval end must be >= start", path: [i] });
      }
    }
  }),
  observation_ids: z.array(BoundedIdSchema).readonly()
}).strict();
export type ScopeExtractionReceipt = z.infer<typeof ScopeExtractionReceiptSchema>;

export const PriorUniquenessInvariantSchema = z.object({
  basis_ref: BoundedIdSchema,
  task_revision: BoundedIdSchema
}).strict();
export type PriorUniquenessInvariant = z.infer<typeof PriorUniquenessInvariantSchema>;

export const OverwriteWindowClosedProofSchema = z.object({
  checked_through_iso: ObservationInstantStringSchema,
  task_revision: BoundedIdSchema
}).strict();
export type OverwriteWindowClosedProof = z.infer<typeof OverwriteWindowClosedProofSchema>;

export const ScopeCertificateSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("open"), reason: NonEmptyStringSchema.max(256).optional() }).strict(),
  z.object({
    status: z.literal("exhausted_under_contract"),
    domain_id: BoundedIdSchema,
    task_revision: BoundedIdSchema,
    manifest_digest: BoundedIdSchema,
    inventory_pins: z.array(ScopeInventoryPinSchema).max(1024).readonly(),
    observed_coverage_digest: BoundedIdSchema,
    extraction_receipts: z.array(ScopeExtractionReceiptSchema).max(1024).readonly(),
    closure_basis: z.enum(["complete_authorized_inventory", "prior_uniqueness_invariant"]),
    prior_uniqueness_invariant: PriorUniquenessInvariantSchema.optional(),
    conditional_on_extraction: z.boolean(),
    overwrite_window_closed: OverwriteWindowClosedProofSchema.optional()
  }).strict().superRefine((value, ctx) => {
    if (value.closure_basis === "prior_uniqueness_invariant" && value.prior_uniqueness_invariant === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "prior_uniqueness_invariant proof is required", path: ["prior_uniqueness_invariant"] });
    }
  })
]);
export type ScopeCertificate = z.infer<typeof ScopeCertificateSchema>;

export type SemanticStatus = "certified_complete" | "partial_with_bounds" | "model_conflict";
export type GuardEvaluationMode = "exact_under_guard_model" | "sound_interval_only";

export type ObservedCountBounds = Readonly<{
  min: number;
  max: number;
  bound_status: "exact_chromatic" | "clique_lower_bound";
  feasible_counts?: readonly number[];
}>;

export type TaskAnswerBounds = Readonly<{
  min: number;
  max: number | "unbounded";
  singleton_answer?: number | string | readonly string[];
}>;

export type QualificationResidual = Readonly<{
  unknown_subject_ids: readonly string[];
  unknown_category_ids: readonly string[];
  ambiguous_or_undated_temporal_ids: readonly string[];
  unknown_realization_ids: readonly string[];
  latest_tie_observation_ids: readonly string[];
  unresolved_identity_pairs: readonly (readonly [string, string])[];
  unread_overwrite_risk: boolean;
}>;

export type EvidenceConflictKind =
  | "incompatible_guard_constraints"
  | "internal_equality_difference_conflict"
  | "state_evolution_candidate"
  | "tentative_merge_conflict";

export type EvidenceConflictRecord = Readonly<{
  kind: EvidenceConflictKind;
  observation_ids: readonly string[];
  edge_ids: readonly string[];
  detail: string;
}>;

export type TaskEvidenceReduction = Readonly<{
  task_revision: string;
  semantic_status: SemanticStatus;
  guard_evaluation_mode: GuardEvaluationMode;
  observed_count_bounds: ObservedCountBounds;
  task_answer_bounds: TaskAnswerBounds;
  scope_status: "open" | "exhausted_under_contract";
  certificate_assumptions: readonly string[];
  qualification_residual: QualificationResidual;
  conflicts: readonly EvidenceConflictRecord[];
}>;

export const PhysicalByteIntervalSchema = z.object({
  workspace_id: BoundedIdSchema.optional(),
  root_id: BoundedIdSchema,
  source_version: BoundedIdSchema,
  content_digest: BoundedIdSchema,
  start_byte: NonNegativeIntSchema,
  end_byte: NonNegativeIntSchema
}).strict().refine((v) => v.end_byte >= v.start_byte, { message: "end_byte must be >= start_byte" });
export type PhysicalByteInterval = z.infer<typeof PhysicalByteIntervalSchema>;

export const PackCandidatePassageSchema = z.object({
  candidate_id: BoundedIdSchema, root_id: BoundedIdSchema, source_version: BoundedIdSchema, content_digest: BoundedIdSchema,
  label: z.string().min(1).max(64).optional(), intervals: z.array(PhysicalByteIntervalSchema).min(1).max(64).readonly(),
  framing_bytes: NonNegativeIntSchema.optional(), unlocked_component_ids: z.array(BoundedIdSchema).max(64).readonly(),
  obligation_ids: z.array(BoundedIdSchema).max(64).readonly(), access_position: NonNegativeIntSchema
}).strict();
export type PackCandidatePassage = z.infer<typeof PackCandidatePassageSchema>;

export type PackSelectionResult = Readonly<{
  status: "optimal" | "incumbent_retained_on_exhaustion";
  selected_candidate_ids: readonly string[]; selected_roots: readonly string[];
  total_slots: number; total_interval_union_bytes: number; covered_obligations: readonly string[];
  unlocked_component_count: number; certified_min_distinct: number; certified_max_distinct: number;
  search_nodes_visited: number; used_incumbent_fallback: boolean;
  anytime_bounds?: PackAnytimeBounds;
}>;

export const MissingDistinctionSchema = z.enum([
  "temporal_qualification",
  "holder_attribution",
  "category_qualification",
  "unread_span",
  "instance_identity",
  "realization_state",
  "guard_premise"
]);
export type MissingDistinction = z.infer<typeof MissingDistinctionSchema>;

export const RoutableObservationReadTargetSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("pinned_source"), workspace_id: BoundedIdSchema, root_id: BoundedIdSchema,
    source_version: BoundedIdSchema, content_digest: BoundedIdSchema,
    delivery_id: BoundedIdSchema.optional(), label: z.string().min(1).max(64).optional()
  }).strict(),
  z.object({ kind: z.literal("delivery_slot"), workspace_id: BoundedIdSchema, delivery_id: BoundedIdSchema, label: z.string().min(1).max(64) }).strict()
]);

export const GapLegalActionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("open_at"), root_id: BoundedIdSchema, byte_offset: NonNegativeIntSchema, target: RoutableObservationReadTargetSchema }).strict(),
  z.object({ kind: z.literal("open_directory_entry"), label: z.string().min(1).max(64), matched_tokens: z.array(NonEmptyStringSchema).min(1).max(64).readonly(), target: RoutableObservationReadTargetSchema }).strict(),
  z.object({ kind: z.literal("adjacent_turns"), root_id: BoundedIdSchema, adjacent_turns: z.union([z.literal(1), z.literal(2)]), target: RoutableObservationReadTargetSchema }).strict(),
  z.object({ kind: z.literal("bridge_recall"), query_hint: NonEmptyStringSchema, bridge_tokens: z.array(NonEmptyStringSchema).min(1).max(32).readonly() }).strict()
]);
export type GapLegalAction = z.infer<typeof GapLegalActionSchema>;

export const TaskObservationGapSchema = z.object({
  gap_id: NonEmptyStringSchema, action_key: NonEmptyStringSchema, task_revision: BoundedIdSchema,
  cited_observation_ids: z.array(BoundedIdSchema).readonly(),
  disagreement: z.tuple([NonEmptyStringSchema, NonEmptyStringSchema]),
  missing_distinction: MissingDistinctionSchema, legal_action: GapLegalActionSchema, evidence_weight: z.literal(0)
}).strict();
export type TaskObservationGap = z.infer<typeof TaskObservationGapSchema>;

export const TaskExecutionStatusSchema = z.enum(["action_available", "action_exhausted", "budget_exhausted", "read_failed", "cancelled"]);
export type TaskExecutionStatus = z.infer<typeof TaskExecutionStatusSchema>;

export type TaskObservationSession = Readonly<{
  total_budget: number; spent_budget: number; finalization_reserve: number; min_envelope: number;
  max_steps: number; steps_taken: number; remaining_budget: number; remaining_steps: number;
  settled_action_keys: readonly string[]; failed_action_keys: readonly string[];
  applied_receipt_ids: readonly string[]; last_read_failed: boolean; cancelled: boolean;
}>;
