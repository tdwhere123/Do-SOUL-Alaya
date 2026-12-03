import { z } from "zod";
import { BoundedIdSchema, NonEmptyStringSchema, NonNegativeIntSchema } from "../shared/schema-primitives.js";
import {
  ObservationMeasureBasisSchema, ObservationMeasureSchema, ObservationReferentResolutionSchema,
  ObservationSupportRoleSchema, PremiseGuardExprSchema
} from "./observation-operand.js";

const ids = z.array(BoundedIdSchema).readonly();
const strings = z.array(z.string()).readonly();
const numeric = z.number().finite();
const qualification = z.enum(["true", "unknown"]);
const stateKey = NonEmptyStringSchema;
const bindings = z.record(BoundedIdSchema, z.string()).readonly();
export const SemanticStatusSchema = z.enum(["certified_complete", "partial_with_bounds", "model_conflict"]);
const guardMode = z.enum(["exact_under_guard_model", "sound_interval_only"]);
const conflictKind = z.enum([
  "incompatible_guard_constraints", "internal_equality_difference_conflict",
  "state_evolution_candidate", "tentative_merge_conflict"
]);
export const ObservedCountBoundsSchema = z.object({
  min: NonNegativeIntSchema, max: NonNegativeIntSchema,
  bound_status: z.enum(["exact_chromatic", "clique_lower_bound"]),
  bound_precision: z.enum(["exact_chromatic", "witnessed_clique_lower_bound"]).optional(),
  clique_witness_ids: ids.optional(),
  feasible_counts: z.array(NonNegativeIntSchema).readonly().optional()
}).strict().readonly();
export const TaskAnswerBoundsSchema = z.object({
  min: NonNegativeIntSchema, max: z.union([NonNegativeIntSchema, z.literal("unbounded")]),
  singleton_answer: z.union([numeric, z.string(), strings]).optional()
}).strict().readonly();
const qualificationResidual = z.object({
  unknown_subject_ids: ids, unknown_category_ids: ids, ambiguous_or_undated_temporal_ids: ids,
  unknown_realization_ids: ids, latest_tie_observation_ids: ids,
  unresolved_identity_pairs: z.array(z.tuple([BoundedIdSchema, BoundedIdSchema]).readonly()).readonly(),
  unread_overwrite_risk: z.boolean()
}).strict().readonly();
const evidenceConflictRecord = z.object({
  kind: conflictKind, observation_ids: ids, edge_ids: ids, detail: z.string()
}).strict().readonly();

export type SemanticStatus = z.infer<typeof SemanticStatusSchema>;
export type GuardEvaluationMode = z.infer<typeof guardMode>;
export type EvidenceConflictKind = z.infer<typeof conflictKind>;
export type ObservedCountBounds = z.infer<typeof ObservedCountBoundsSchema>;
export type TaskAnswerBounds = z.infer<typeof TaskAnswerBoundsSchema>;
export type QualificationResidual = z.infer<typeof qualificationResidual>;
export type EvidenceConflictRecord = z.infer<typeof evidenceConflictRecord>;

export const DisqualificationReasonSchema = z.enum([
  "subject_mismatch", "category_mismatch", "realization_mismatch",
  "outside_temporal_window", "binding_conflict", "scope_conflict"
]);
export type DisqualificationReason = z.infer<typeof DisqualificationReasonSchema>;

export const SynthesizedComponentSummarySchema = z.object({
  component_id: BoundedIdSchema, canonical_key: z.string(), qualification, observation_ids: ids,
  representative_quote: z.string(), speaker: z.string().nullable(), state_values: strings,
  speaker_basis: z.literal("caller_actor_fallback").optional(),
  numeric_value: numeric.nullable(), bindings, measure: ObservationMeasureSchema.readonly().nullable(),
  effective_iso: z.string().nullable(), recorded_at: z.string().nullable(),
  resolved_interval: z.object({ start_iso: z.string(), end_iso: z.string(), verbatim_anchor: z.string() }).strict().readonly().nullable(),
  superseded: z.boolean(),
  support_role: ObservationSupportRoleSchema.optional(),
  referent_resolution: ObservationReferentResolutionSchema.optional()
}).strict().readonly();
export type SynthesizedComponentSummary = z.infer<typeof SynthesizedComponentSummarySchema>;

export const DisqualifiedMentionSummarySchema = z.object({
  observation_id: BoundedIdSchema, canonical_key: z.string(), speaker: z.string().nullable(),
  speaker_basis: z.literal("caller_actor_fallback").optional(),
  reason: DisqualificationReasonSchema, verbatim_quote: z.string()
}).strict().readonly();
export type DisqualifiedMentionSummary = z.infer<typeof DisqualifiedMentionSummarySchema>;

export const StateRevisionSummarySchema = z.object({
  observation_id: BoundedIdSchema, state_key: stateKey, effective_iso: z.string(),
  state_value: z.string().nullable(), measure: ObservationMeasureSchema.readonly().nullable(),
  superseded: z.boolean(), qualification
}).strict().readonly();
export type StateRevisionSummary = z.infer<typeof StateRevisionSummarySchema>;

export const IntensiveStateResolutionSchema = z.object({
  state_key: stateKey, active_component_id: BoundedIdSchema, value: z.string(),
  numeric_value: numeric.nullable(), unit: z.string().nullable(), effective_iso: z.string().nullable(),
  recorded_at: z.string().nullable(), representative_quote: z.string(),
  status: z.enum(["unique_observed", "certified", "ambiguous", "undated"]),
  maximal_alternatives: z.array(z.object({
    observation_id: BoundedIdSchema, value: z.string(), qualification,
    occurrence_interval: z.object({ start_iso: z.string(), end_iso: z.string() }).strict().readonly().nullable()
  }).strict().readonly()).readonly().optional(),
  superseded_observation_ids: ids
}).strict().readonly();
export type IntensiveStateResolution = z.infer<typeof IntensiveStateResolutionSchema>;

export const ExtensiveSumSchema = z.object({
  unit: z.string(), state_key: stateKey.optional(), total: numeric.nullable(),
  lower_bound: numeric, upper_bound: numeric,
  terms: z.array(z.object({
    component_id: BoundedIdSchema, canonical_key: z.string(), value: numeric,
    basis: ObservationMeasureBasisSchema.optional()
  }).strict().readonly()).readonly(),
  distinctness: z.enum(["delta_certified", "e_quotient_distinct", "restatement_deduped"]),
  certified_complete: z.boolean()
}).strict().readonly();
export type ExtensiveSum = z.infer<typeof ExtensiveSumSchema>;

const bindingRow = z.object({
  goal_id: BoundedIdSchema, component_id: BoundedIdSchema, status: z.enum(["witnessed", "candidate"]),
  bindings, missing_vars: ids.optional()
}).strict().readonly();
const conditionalEndpointProofDependencies = z.object({
  observation_ids: ids,
  edge_ids: ids,
  // Source-witness indices in the exact receipt's guard_conditions array.
  guard_condition_indices: z.array(NonNegativeIntSchema).readonly()
}).strict().readonly();
export const RelationalJoinSummarySchema = z.object({
  goal_satisfaction: z.array(z.object({
    goal_id: BoundedIdSchema, status: z.enum(["witnessed", "candidate", "unwitnessed"]), component_ids: ids
  }).strict().readonly()).readonly(),
  joined_bindings: z.array(bindings).readonly(),
  partial_bindings: z.array(bindingRow).readonly(),
  goal_pair_day_delta: numeric.nullable(),
  goal_pair_day_range: z.tuple([numeric, numeric]).readonly().nullable(),
  conditional_endpoint_alternatives: z.array(z.object({
    bindings, day_range: z.tuple([numeric, numeric]).readonly(),
    endpoints: z.array(z.object({
      goal_id: BoundedIdSchema, observation_id: BoundedIdSchema,
      day_interval: z.tuple([z.string(), z.string()]).readonly()
    }).strict().readonly()).length(2).readonly(),
    premises: z.array(z.object({
      goal_id: BoundedIdSchema, observation_id: BoundedIdSchema
    }).strict().readonly()).min(1).readonly().optional(),
    guards: z.array(z.object({
      kind: z.enum(["category_match", "subject_match", "realization_guard"]),
      observation_id: BoundedIdSchema,
      required_value: z.boolean(),
      guard: PremiseGuardExprSchema.optional()
    }).strict().readonly()).min(1).readonly(),
    // Additional observations and receipt edge/guard witnesses used by this tuple.
    proof_dependencies: conditionalEndpointProofDependencies.optional()
  }).strict().readonly()).readonly().optional()
}).strict().readonly();
export type RelationalJoinSummary = z.infer<typeof RelationalJoinSummarySchema>;

const gapIdentity = { gap_id: NonEmptyStringSchema, task_revision: BoundedIdSchema, goal_id: BoundedIdSchema };
const optionalGoalGap = { ...gapIdentity, goal_id: BoundedIdSchema.nullable() };
export const TaskOperandGapSchema = z.discriminatedUnion("kind", [
  z.object({
    ...gapIdentity, kind: z.literal("unwitnessed_premise_goal"),
    missing_bindings: ids, missing_output_vars: ids, candidate_observation_ids: ids
  }).strict(),
  z.object({
    ...gapIdentity, kind: z.literal("missing_join_counterpart"), join_var: BoundedIdSchema,
    bound_value: NonEmptyStringSchema, witness_goal_id: BoundedIdSchema, witness_observation_ids: ids
  }).strict(),
  z.object({
    ...optionalGoalGap, kind: z.literal("unresolved_collective_or_deictic_referent"),
    observation_id: BoundedIdSchema, unbound_vars: ids, root_id: BoundedIdSchema
  }).strict(),
  z.object({
    ...optionalGoalGap, kind: z.literal("undated_temporal_endpoint"),
    observation_id: BoundedIdSchema, endpoint_role: z.enum(["start", "end", "event"])
  }).strict(),
  z.object({
    ...optionalGoalGap, kind: z.literal("truncated_carrier_boundary"),
    observation_id: BoundedIdSchema, root_id: BoundedIdSchema, direction: z.enum(["before", "after"])
  }).strict(),
  z.object({
    ...optionalGoalGap, kind: z.literal("open_scope_discovery_obligation"),
    reason: z.enum(["count_or_sum_open", "enumerate_open", "latest_overwrite_open"])
  }).strict()
]).readonly();
export type TaskOperandGap = z.infer<typeof TaskOperandGapSchema>;

const consecutiveDateDelta = z.object({
  earlier_key: z.string(), earlier_date: z.string(), later_key: z.string(), later_date: z.string(), exact_days: numeric
}).strict().readonly();
export type ConsecutiveDateDelta = z.infer<typeof consecutiveDateDelta>;

export const AuthoritativeEvidenceSynthesisSchema = z.object({
  task_revision: BoundedIdSchema, semantic_status: SemanticStatusSchema,
  target_subject: NonEmptyStringSchema.max(128).optional(),
  // Qualification and arithmetic can depend on extraction's category, realization, date, and binding interpretations.
  qualification_basis: z.literal("conditional_on_extraction").optional(),
  confirmed_component_count: NonNegativeIntSchema, candidate_unknown_component_count: NonNegativeIntSchema,
  confirmed_canonical_keys: strings,
  confirmed_components: z.array(SynthesizedComponentSummarySchema).readonly(),
  candidate_components: z.array(SynthesizedComponentSummarySchema).readonly(),
  disqualified_mentions: z.array(DisqualifiedMentionSummarySchema).readonly(),
  chronological_timeline: z.array(SynthesizedComponentSummarySchema).readonly(),
  ordered_state_revisions: z.array(StateRevisionSummarySchema).readonly(),
  intensive_state_resolutions: z.array(IntensiveStateResolutionSchema).readonly(),
  latest_active_component: SynthesizedComponentSummarySchema.nullable(),
  earliest_active_component: SynthesizedComponentSummarySchema.nullable(),
  extensive_sums: z.array(ExtensiveSumSchema).readonly(),
  identity_quotient: z.object({
    sort: z.enum(["entity", "event_instance", "recurrence_slot", "holder_item_class"]),
    witnessed: z.array(z.object({ key: NonEmptyStringSchema, observation_ids: ids }).strict().readonly()).readonly(),
    observed_count_range: z.tuple([NonNegativeIntSchema, NonNegativeIntSchema]).readonly()
  }).strict().readonly().optional(),
  relational_join: RelationalJoinSummarySchema.nullable(),
  numeric_component_sum: numeric.nullable(),
  numeric_component_terms: z.array(z.object({ canonical_key: z.string(), value: numeric }).strict().readonly()).readonly(),
  consecutive_date_deltas: z.array(consecutiveDateDelta).readonly(),
  span_days_earliest_to_latest: numeric.nullable(),
  has_any_non_disqualified_evidence: z.boolean(),
  abstention_guard: z.enum(["grounded_evidence_present", "abstain_only_disqualified_mentions", "abstain_no_mentions"])
}).strict().readonly();
export type AuthoritativeEvidenceSynthesis = z.infer<typeof AuthoritativeEvidenceSynthesisSchema>;

export const TaskEvidenceReductionSchema = z.object({
  task_revision: BoundedIdSchema, semantic_status: SemanticStatusSchema, has_informative_bound: z.boolean(),
  guard_evaluation_mode: guardMode, observed_count_bounds: ObservedCountBoundsSchema, task_answer_bounds: TaskAnswerBoundsSchema,
  scope_status: z.enum(["open", "exhausted_under_contract"]), certificate_assumptions: strings,
  qualification_residual: qualificationResidual, conflicts: z.array(evidenceConflictRecord).readonly(),
  evidence_synthesis: AuthoritativeEvidenceSynthesisSchema, operand_gaps: z.array(TaskOperandGapSchema).readonly()
}).strict().readonly();
export type TaskEvidenceReduction = z.infer<typeof TaskEvidenceReductionSchema>;
