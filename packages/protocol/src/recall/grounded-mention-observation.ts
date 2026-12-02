import { requirePositiveByteSpan, sourceByteSpanFields, sourcePinFields } from "./source-byte-span.js";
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
import { TypedEvidenceLocatorSchema, type TypedEvidenceLocator } from "./multimodal-evidence-locator.js";
import { DeliverySlotSchema, ObservationMeasureSchema, ObservationReadTargetSchema, PremiseGoalSchema, ProposalVariableBindingsSchema, VariableBindingsSchema } from "./task-observation-planning.js";

import { ObservationReferentResolutionSchema, ObservationSupportRoleSchema } from "./observation-operand.js";

export * from "./task-observation-planning.js";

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

export { TypedEvidenceLocatorSchema, type TypedEvidenceLocator };

export const TurnAttributionSchema = z.object({
  speaker: NonEmptyStringSchema.max(256).optional(),
  host_role: z.enum(["user", "assistant", "system"]).optional()
}).strict();
export type TurnAttribution = z.infer<typeof TurnAttributionSchema>;

export const SourceExposureDescriptorSchema = z.object({
  ...sourcePinFields, workspace_id: BoundedIdSchema,
  ...sourceByteSpanFields,
  text: z.string(),
  locator: TypedEvidenceLocatorSchema.optional(),
  recorded_at: z.string().min(1).max(128).optional(),
  turn_attribution: TurnAttributionSchema.optional(),
  more_before: z.boolean().optional(), more_after: z.boolean().optional(),
  delivery_slot: DeliverySlotSchema.optional()
}).strict().superRefine((value, ctx) => {
  requirePositiveByteSpan(value, ctx);
  if (value.end_byte <= value.start_byte) return;
  const actualBytes = utf8ByteLength(value.text);
  if (actualBytes !== value.end_byte - value.start_byte) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `text UTF-8 byte length (${actualBytes}) must equal end_byte - start_byte (${value.end_byte - value.start_byte})`,
      path: ["text"]
    });
  }
  if (value.locator !== undefined && value.locator.modality === "text_utf8_span" && (value.locator.start_byte !== value.start_byte || value.locator.end_byte !== value.end_byte)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "locator byte bounds must match start_byte and end_byte", path: ["locator"] });
  }
});
export type SourceExposureDescriptor = z.infer<typeof SourceExposureDescriptorSchema>;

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

const objectiveAsOfField = { as_of_iso: ObservationInstantStringSchema.optional() };
export const TaskObjectiveSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("exact_count"), ...objectiveAsOfField }).strict(),
  z.object({ kind: z.literal("at_least_k"), threshold_k: PositiveIntSchema, ...objectiveAsOfField }).strict(),
  z.object({ kind: z.literal("enumerate"), ...objectiveAsOfField }).strict(),
  z.object({ kind: z.literal("latest"), ...objectiveAsOfField }).strict(),
  z.object({ kind: z.literal("open_qa"), ...objectiveAsOfField }).strict()
]);
export type TaskObjective = z.infer<typeof TaskObjectiveSchema>;

export const TaskTemporalRequirementSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("any") }).strict(),
  z.object({
    kind: z.literal("within_window"),
    start_iso: ObservationInstantStringSchema,
    end_iso: ObservationInstantStringSchema,
    intervals: z.array(z.object({
      start_iso: ObservationInstantStringSchema,
      end_iso: ObservationInstantStringSchema
    }).strict()).min(1).max(16).readonly().optional(),
    interpretation_clock: NonEmptyStringSchema.max(128)
  }).strict().superRefine((value, ctx) => {
    const cmp = compareObservationInstants(value.start_iso, value.end_iso);
    if (cmp === undefined || cmp > 0) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "start_iso must be <= end_iso", path: ["end_iso"] });
    for (const [idx, iv] of (value.intervals ?? []).entries()) {
      const ivCmp = compareObservationInstants(iv.start_iso, iv.end_iso);
      if (ivCmp === undefined || ivCmp > 0) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "interval start_iso must be <= end_iso", path: ["intervals", idx, "end_iso"] });
      }
      const startBounds = compareObservationInstants(iv.start_iso, value.start_iso);
      if (startBounds === undefined || startBounds < 0) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "interval start_iso must be >= outer start_iso", path: ["intervals", idx, "start_iso"] });
      }
      const endBounds = compareObservationInstants(iv.end_iso, value.end_iso);
      if (endBounds === undefined || endBounds > 0) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "interval end_iso must be <= outer end_iso", path: ["intervals", idx, "end_iso"] });
      }
    }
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

export const ObservationIdentitySortSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("entity") }).strict(),
  z.object({ kind: z.literal("event_instance") }).strict(),
  z.object({ kind: z.literal("recurrence_slot"), projection: z.enum(["activity_slot", "weekday"]) }).strict(),
  z.object({ kind: z.literal("holder_item_class"), holders: z.array(NonEmptyStringSchema).min(2).max(16).readonly() }).strict()
]);
export type ObservationIdentitySort = z.infer<typeof ObservationIdentitySortSchema>;

export const TaskContractSchema = z.object({
  contract_version: z.literal(1),
  task_revision: BoundedIdSchema,
  query_digest: BoundedIdSchema,
  query_tokens: z.array(NonEmptyStringSchema.max(256)).max(256).readonly().optional(),
  objective: TaskObjectiveSchema,
  identity_sort: ObservationIdentitySortSchema.optional(),
  premise_goals: z.array(PremiseGoalSchema).max(16).readonly().optional(),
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
    kind: z.literal("interval"), start_iso: ObservationInstantStringSchema, end_iso: ObservationInstantStringSchema, time_span_id: BoundedIdSchema,
    caller_time_quote: z.string().max(65536).optional()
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
  caller_quote: z.string().max(65536).optional(),
  value_quote: z.string().max(65536).optional(),
  observation_kind: ObservationKindSchema.optional(),
  canonical_key: BoundedIdSchema.optional(), compatibility_keys: z.array(BoundedIdSchema).max(32).readonly().optional(),
  subject_match: QualificationTruthSchema, category_match: QualificationTruthSchema,
  realization_state: ObservationRealizationStateSchema, realization_guard: PremiseGuardExprSchema.optional(),
  temporal_reading: TemporalReadingInputSchema, state_value: NonEmptyStringSchema.max(1024).optional(),
  effective_at_iso: ObservationInstantStringSchema.optional(), recorded_at: z.string().min(1).max(128).optional(),
  bindings: ProposalVariableBindingsSchema.optional(), goal_ids: z.array(BoundedIdSchema).max(16).readonly().optional(),
  binding_assertions: ProposalVariableBindingsSchema.optional(),
  measure: ObservationMeasureSchema.optional(),
  support_role: ObservationSupportRoleSchema.optional(),
  referent_resolution: ObservationReferentResolutionSchema.optional(),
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
  bindings: VariableBindingsSchema.optional(), goal_ids: z.array(BoundedIdSchema).max(16).readonly().optional(),
  measure: ObservationMeasureSchema.optional(),
  support_role: ObservationSupportRoleSchema.optional(),
  referent_resolution: ObservationReferentResolutionSchema.optional(),
  supersedes_observation_id: BoundedIdSchema.optional(), read_target: ObservationReadTargetSchema.optional()
}).strict().superRefine((value, ctx) => {
  if (value.verbatim_text !== value.mention_span.text) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "verbatim_text must match mention_span.text",
      path: ["verbatim_text"]
    });
  }
});
export type GroundedObservation = z.infer<typeof GroundedObservationSchema>;

export const ObservationAdmissionRefusalReasonSchema = z.enum([
  "version_or_digest_mismatch", "unknown_mention_span", "unknown_supporting_span",
  "span_outside_exposure", "invalid_utf8_boundary", "quote_mismatch",
  "count_numeral_without_referent", "count_summary_rejected", "exposure_metadata_mismatch",
  "ungrounded_measure_operand", "conflicting_bindings", "too_many_bindings"
]);
export type ObservationAdmissionRefusalReason = z.infer<typeof ObservationAdmissionRefusalReasonSchema>;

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
