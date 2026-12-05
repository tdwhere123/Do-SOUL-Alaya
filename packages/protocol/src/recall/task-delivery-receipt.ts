import { z } from "zod";
import {
  BoundedIdSchema,
  NonEmptyStringSchema,
  NonNegativeFiniteNumberSchema,
  NonNegativeIntSchema,
  PositiveIntSchema
} from "../shared/schema-primitives.js";
import {
  EpistemicStatusSchema,
  GroundedDifferenceEdgeSchema,
  GroundedEqualityEdgeSchema,
  GroundedObservationSchema,
  GuardConstraintSchema,
  IssuedSpanKindSchema,
  ObservationAdmissionRefusalReasonSchema,
  ObservationIdentitySortSchema,
  ObservationInstantStringSchema,
  ObservationKindSchema,
  ObservationMeasureSchema,
  ObservationRealizationStateSchema,
  PhysicalByteIntervalSchema,
  PremiseGoalSchema,
  PremiseGuardExprSchema,
  ProposalVariableBindingsSchema,
  QualificationTruthSchema,
  RealizationStateSchema,
  RecallLabelSchema,
  ScopeCertificateSchema,
  ScopeInventoryPinSchema,
  SourceOpenTargetSchema,
  TaskContractSchema,
  TaskDeclaredScopeSchema,
  TaskExecutionStatusSchema,
  TaskExecutionStopReasonSchema,
  TaskObjectiveSchema,
  TaskTemporalRequirementSchema,
  TemporalReadingInputSchema
} from "./grounded-mention-observation.js";
import { ObservationReferentResolutionSchema, ObservationSupportRoleSchema } from "./observation-operand.js";
import { BridgeRecallHintSchema, TaskObservationGapSchema } from "./task-observation-planning.js";
import { AuthoritativeEvidenceSynthesisSchema, ObservedCountBoundsSchema, SemanticStatusSchema, TaskAnswerBoundsSchema, TaskOperandGapSchema } from "./task-reduction-authority.js";

export const PublicIssuedSpanSchema = z.object({
  span_id: BoundedIdSchema, rel_start: NonNegativeIntSchema, rel_end: NonNegativeIntSchema,
  abs_start: NonNegativeIntSchema, abs_end: NonNegativeIntSchema,
  kind: IssuedSpanKindSchema, text: NonEmptyStringSchema
}).strict().readonly();
export type PublicIssuedSpan = z.infer<typeof PublicIssuedSpanSchema>;

export const CallerTaskContractInputSchema = z.object({
  contract_version: z.literal(1).default(1),
  task_revision: BoundedIdSchema.default("caller-task-1"),
  query_digest: BoundedIdSchema.optional(),
  query_tokens: z.array(NonEmptyStringSchema.max(256)).max(256).readonly().optional(),
  objective: TaskObjectiveSchema,
  identity_sort: ObservationIdentitySortSchema.optional(),
  premise_goals: z.array(PremiseGoalSchema).max(16).readonly().optional(),
  subject_requirement: z.enum(["any", "attributed_match"]).default("any"),
  target_subject: NonEmptyStringSchema.max(128).optional(),
  temporal_requirement: TaskTemporalRequirementSchema.optional(),
  allowed_realization_states: z.array(RealizationStateSchema).min(1).max(3).readonly().default(["realized_current", "realized_historical"]),
  declared_scope: TaskDeclaredScopeSchema.default({ domain_id: "recall-open", scope_kind: "open_corpus" })
}).strict().readonly();
export type CallerTaskContractInput = z.infer<typeof CallerTaskContractInputSchema>;

export const CallerObservationProposalSchema = z.object({
  delivery_id: BoundedIdSchema.optional(),
  label: RecallLabelSchema.optional(),
  source_target: SourceOpenTargetSchema.optional(),
  exposure_start_byte: NonNegativeIntSchema.optional(),
  exposure_end_byte: PositiveIntSchema.optional(),
  observation_id: BoundedIdSchema,
  task_revision: BoundedIdSchema.optional(),
  mention_span_id: BoundedIdSchema,
  supporting_span_ids: z.array(BoundedIdSchema).max(32).readonly().optional(),
  caller_quote: z.string().max(65536).optional(),
  value_quote: z.string().max(65536).optional(),
  observation_kind: ObservationKindSchema.optional(),
  canonical_key: BoundedIdSchema.optional(),
  compatibility_keys: z.array(BoundedIdSchema).max(32).readonly().optional(),
  subject_match: QualificationTruthSchema.default("true"),
  category_match: QualificationTruthSchema.default("true"),
  realization_state: ObservationRealizationStateSchema.default("realized_current"),
  realization_guard: PremiseGuardExprSchema.optional(),
  temporal_reading: TemporalReadingInputSchema.default({ kind: "undated" }),
  state_value: NonEmptyStringSchema.max(1024).optional(),
  effective_at_iso: ObservationInstantStringSchema.optional(),
  bindings: ProposalVariableBindingsSchema.optional(),
  binding_assertions: ProposalVariableBindingsSchema.optional(),
  goal_ids: z.array(BoundedIdSchema).max(16).readonly().optional(),
  measure: ObservationMeasureSchema.optional(),
  support_role: ObservationSupportRoleSchema.optional(),
  referent_resolution: ObservationReferentResolutionSchema.optional(),
  supersedes_observation_id: BoundedIdSchema.optional()
}).strict().superRefine((value, ctx) => {
  const hasDeliveryId = value.delivery_id !== undefined, hasLabel = value.label !== undefined;
  if (hasDeliveryId !== hasLabel) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "delivery_id and label must be provided together", path: [hasDeliveryId ? "label" : "delivery_id"] });
    return;
  }
  const hasDeliveryLabel = hasDeliveryId && hasLabel, hasSourceTarget = value.source_target !== undefined;
  if (hasDeliveryLabel === hasSourceTarget) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "observation proposal requires exactly one of (delivery_id and label) or source_target", path: [hasSourceTarget ? "source_target" : "delivery_id"] });
  }
  if ((value.exposure_start_byte !== undefined) !== (value.exposure_end_byte !== undefined)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "exposure_start_byte and exposure_end_byte must be provided together", path: [value.exposure_start_byte !== undefined ? "exposure_end_byte" : "exposure_start_byte"] });
  } else if (value.exposure_start_byte !== undefined && value.exposure_end_byte !== undefined && value.exposure_end_byte <= value.exposure_start_byte) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "exposure_end_byte must be > exposure_start_byte", path: ["exposure_end_byte"] });
  }
}).readonly();
export type CallerObservationProposal = z.infer<typeof CallerObservationProposalSchema>;

export const CallerEqualityEdgeProposalSchema = z.object({
  edge_id: BoundedIdSchema, left_observation_id: BoundedIdSchema, right_observation_id: BoundedIdSchema,
  supporting_span_ids: z.array(BoundedIdSchema).max(32).readonly().optional(),
  guard: PremiseGuardExprSchema.optional(),
  epistemic_status: EpistemicStatusSchema.default("conditional_hypothesis"),
  compatibility_keys: z.array(BoundedIdSchema).max(32).readonly().optional()
}).strict().readonly();
export type CallerEqualityEdgeProposal = z.infer<typeof CallerEqualityEdgeProposalSchema>;

export const CallerDifferenceEdgeProposalSchema = z.object({
  edge_id: BoundedIdSchema, left_observation_id: BoundedIdSchema, right_observation_id: BoundedIdSchema,
  supporting_span_ids: z.array(BoundedIdSchema).max(32).readonly().optional(),
  guard: PremiseGuardExprSchema.optional(),
  epistemic_status: EpistemicStatusSchema.default("conditional_hypothesis"),
  reason: NonEmptyStringSchema.max(256).optional()
}).strict().readonly();
export type CallerDifferenceEdgeProposal = z.infer<typeof CallerDifferenceEdgeProposalSchema>;

export const TaskObservationSessionSchema = z
  .object({
    total_budget: NonNegativeFiniteNumberSchema,
    spent_budget: NonNegativeFiniteNumberSchema,
    finalization_reserve: NonNegativeFiniteNumberSchema,
    min_envelope: NonNegativeFiniteNumberSchema,
    max_steps: NonNegativeIntSchema,
    steps_taken: NonNegativeIntSchema,
    remaining_budget: NonNegativeFiniteNumberSchema,
    remaining_steps: NonNegativeIntSchema,
    settled_action_keys: z.array(NonEmptyStringSchema).readonly(),
    consecutive_local_steps: NonNegativeIntSchema.optional(),
    zero_gain_action_keys: z.array(NonEmptyStringSchema).readonly().optional(),
    attempted_action_keys: z.array(NonEmptyStringSchema).readonly().optional(),
    delivered_action_gains: z.array(z.object({
      action_key: NonEmptyStringSchema, covered_bytes: NonNegativeIntSchema, admitted_observations: NonNegativeIntSchema
    }).strict().readonly()).readonly().optional(),
    failed_action_keys: z.array(NonEmptyStringSchema).readonly(),
    applied_receipt_ids: z.array(BoundedIdSchema).readonly(),
    last_read_failed: z.boolean(),
    resource_limited: z.boolean().optional(),
    cancelled: z.boolean()
  })
  .strict()
  .readonly();

export const TASK_EVIDENCE_MAX_OBSERVATION_STEPS = 9;
export const TASK_EVIDENCE_MAX_CALLER_COVERAGE = 64;

const CallerCoverageHandleSchema = z.object({
  delivery_id: BoundedIdSchema.optional(),
  label: RecallLabelSchema.optional(),
  source_target: SourceOpenTargetSchema.optional(),
  exposure_span_id: z.string().max(256).regex(/^sp_[0-9a-f]{16}_S[1-9]\d*$/u).optional(),
  exposure_start_byte: NonNegativeIntSchema.optional(),
  exposure_end_byte: PositiveIntSchema.optional()
}).strict().refine(({ delivery_id, label, source_target }) =>
  source_target === undefined ? delivery_id !== undefined && label !== undefined : delivery_id === undefined && label === undefined,
{ message: "Provide exactly one of (delivery_id and label) or source_target" })
  .refine(({ exposure_start_byte: start, exposure_end_byte: end }) =>
    start === undefined ? end === undefined : end !== undefined && start < end,
  { message: "Provide both exposure offsets as a nonempty range" }).readonly();

export const CallerTaskEvidenceRequestSchema = z
  .object({
    mode: z.enum(["produce_only", "select"]).default("select"),
    contract: CallerTaskContractInputSchema,
    observations: z.array(GroundedObservationSchema).max(512).readonly().optional(),
    equality_edges: z.array(GroundedEqualityEdgeSchema).max(512).readonly().optional(),
    difference_edges: z.array(GroundedDifferenceEdgeSchema).max(512).readonly().optional(),
    observation_proposals: z.array(CallerObservationProposalSchema).max(512).readonly().optional(),
    caller_coverage: z.array(CallerCoverageHandleSchema).max(TASK_EVIDENCE_MAX_CALLER_COVERAGE).readonly().optional(),
    equality_proposals: z.array(CallerEqualityEdgeProposalSchema).max(512).readonly().optional(),
    difference_proposals: z.array(CallerDifferenceEdgeProposalSchema).max(512).readonly().optional(),
    guard_constraints: z.array(GuardConstraintSchema).max(256).readonly().optional(),
    bridge_hints: z.array(BridgeRecallHintSchema).max(8).readonly().optional(),
    max_observation_steps: NonNegativeIntSchema.max(TASK_EVIDENCE_MAX_OBSERVATION_STEPS).optional(),
    max_source_bytes: PositiveIntSchema.max(65_536).optional(),
    max_delivery_bytes: PositiveIntSchema.max(65_536).optional()
  })
  .strict()
  .readonly();
export type CallerTaskEvidenceRequest = z.infer<typeof CallerTaskEvidenceRequestSchema>;

const RejectedObservationProposalsSchema = z.array(z.object({
  observation_id: BoundedIdSchema, reason: ObservationAdmissionRefusalReasonSchema
}).strict()).max(512).readonly();

export const RecallTaskEvidenceContextSchema = z
  .object({
    mode: z.enum(["produce_only", "select"]),
    contract: TaskContractSchema,
    observations: z.array(GroundedObservationSchema).max(512).readonly(),
    caller_coverage: z.array(PhysicalByteIntervalSchema).max(TASK_EVIDENCE_MAX_CALLER_COVERAGE).readonly().optional(),
    rejected_observation_proposals: RejectedObservationProposalsSchema.optional(),
    equality_edges: z.array(GroundedEqualityEdgeSchema).max(512).readonly().optional(),
    difference_edges: z.array(GroundedDifferenceEdgeSchema).max(512).readonly().optional(),
    guard_constraints: z.array(GuardConstraintSchema).max(256).readonly().optional(),
    bridge_hints: z.array(BridgeRecallHintSchema).max(8).readonly().optional(),
    scope_certificate: ScopeCertificateSchema.optional(),
    observation_producer: BoundedIdSchema.optional(),
    session: TaskObservationSessionSchema.optional(),
    max_observation_steps: NonNegativeIntSchema.max(TASK_EVIDENCE_MAX_OBSERVATION_STEPS).optional(),
    max_source_bytes: PositiveIntSchema.max(65_536).optional(),
    max_delivery_bytes: PositiveIntSchema.max(65_536).optional()
  })
  .strict()
  .readonly();
export type RecallTaskEvidenceContext = z.infer<typeof RecallTaskEvidenceContextSchema>;

export const PackFrontierSummarySchema = z
  .object({
    unsplit_nodes: NonNegativeIntSchema,
    pruned_by_upper_bound: NonNegativeIntSchema,
    pruned_by_shared_dominance: NonNegativeIntSchema,
    max_frontier_ub: NonNegativeIntSchema
  })
  .strict()
  .readonly();
export type PackFrontierSummary = z.infer<typeof PackFrontierSummarySchema>;

export const PackAnytimeBoundsSchema = z
  .object({
    lower_bound_L: NonNegativeIntSchema,
    upper_bound_U: NonNegativeIntSchema,
    stop_reason: z.enum(["optimal_exhausted", "budget_interrupted", "cancelled"]),
    frontier_summary: PackFrontierSummarySchema,
    encoder_fit_verified: z.boolean()
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.lower_bound_L > value.upper_bound_U) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "lower_bound_L must be <= upper_bound_U",
        path: ["upper_bound_U"]
      });
    }
  })
  .readonly();
export type PackAnytimeBounds = z.infer<typeof PackAnytimeBoundsSchema>;

export const PackSelectionResultSchema = z
  .object({
    status: z.enum(["optimal", "incumbent_retained_on_exhaustion"]),
    selected_candidate_ids: z.array(BoundedIdSchema).readonly(),
    selected_roots: z.array(BoundedIdSchema).readonly(),
    total_slots: NonNegativeIntSchema,
    total_interval_union_bytes: NonNegativeIntSchema,
    covered_obligations: z.array(BoundedIdSchema).readonly(),
    unlocked_component_count: NonNegativeIntSchema,
    certified_min_distinct: NonNegativeIntSchema,
    certified_max_distinct: NonNegativeIntSchema.nullable(),
    score_verified: z.boolean(),
    search_nodes_visited: NonNegativeIntSchema,
    used_incumbent_fallback: z.boolean(),
    anytime_bounds: PackAnytimeBoundsSchema.optional(),
    projected_windows: z.record(BoundedIdSchema, z.object({ text: z.string(), fragments: z.array(z.object({ start_byte: NonNegativeIntSchema, end_byte: NonNegativeIntSchema, text: z.string() }).strict()).readonly() }).strict()).optional()
  })
  .strict()
  .readonly();

export const DeliveryResourceVectorSchema = z
  .object({
    wire_bytes: NonNegativeIntSchema,
    max_encoded_bytes: NonNegativeIntSchema,
    max_total_tokens: NonNegativeIntSchema,
    max_total_tokens_unit: z.literal("utf8_bytes"),
    delivered_slot_count: NonNegativeIntSchema,
    page_budget: NonNegativeIntSchema,
    interval_union_bytes: NonNegativeIntSchema,
    work_units_spent: NonNegativeIntSchema,
    memory_bytes_spent: NonNegativeIntSchema,
    native_bytes_read: NonNegativeIntSchema,
    provider_calls: NonNegativeIntSchema.nullable(),
    garden_enqueue: z.literal(0),
    open_actions_taken: NonNegativeIntSchema
  })
  .strict()
  .readonly();
export type DeliveryResourceVector = z.infer<typeof DeliveryResourceVectorSchema>;

export const DeliveryStageTimingsMsSchema = z
  .object({
    compile_ms: NonNegativeFiniteNumberSchema,
    acquire_ms: NonNegativeFiniteNumberSchema,
    observe_ms: NonNegativeFiniteNumberSchema,
    select_ms: NonNegativeFiniteNumberSchema,
    encode_ms: NonNegativeFiniteNumberSchema,
    verify_ms: NonNegativeFiniteNumberSchema,
    total_ms: NonNegativeFiniteNumberSchema
  })
  .strict()
  .readonly();
export type DeliveryStageTimingsMs = z.infer<typeof DeliveryStageTimingsMsSchema>;

export const TaskDeliveryReceiptSchema = z
  .object({
    schema_version: z.literal(1),
    receipt_digest: BoundedIdSchema,
    workspace_id: BoundedIdSchema,
    request_digest: BoundedIdSchema,
    delivery_id: BoundedIdSchema,
    snapshot_id: BoundedIdSchema,
    program_kind: BoundedIdSchema,
    task_contract_version: z.literal(1),
    task_revision: BoundedIdSchema,
    observation_producer: BoundedIdSchema,
    selector_mode: z.enum(["none", "produce_only", "select"]),
    encoder_id: z.enum(["ordinary_wire_v1", "ordinary_page_delta_v2", "passage_v1"]),
    within_wire_budget: z.boolean(),
    exposure_digests: z.array(BoundedIdSchema).readonly(),
    candidate_count: NonNegativeIntSchema,
    selected_roots: z.array(BoundedIdSchema).readonly(),
    anytime_bounds: PackAnytimeBoundsSchema.optional(),
    recoverable_observation_ids: z.array(BoundedIdSchema).readonly(),
    rejected_observation_proposals: RejectedObservationProposalsSchema.optional(),
    recoverable_edge_ids: z.array(BoundedIdSchema).readonly(),
    dropped_or_stale_observation_ids: z.array(BoundedIdSchema).readonly(),
    unopened_directory_labels: z.array(BoundedIdSchema).readonly(),
    semantic_status: SemanticStatusSchema,
    has_informative_bound: z.boolean(),
    execution_status: TaskExecutionStatusSchema,
    execution_stop_reason: TaskExecutionStopReasonSchema.nullable().optional(),
    next_actions: z.array(TaskObservationGapSchema).max(8).readonly().optional(),
    evidence_synthesis: AuthoritativeEvidenceSynthesisSchema.optional(),
    operand_pins: z.array(z.object({
      observation_id: BoundedIdSchema, spans: z.array(PhysicalByteIntervalSchema).readonly()
    }).strict()).readonly().optional(),
    edge_pins: z.array(z.object({
      edge_id: BoundedIdSchema,
      left_observation_id: BoundedIdSchema.optional(),
      right_observation_id: BoundedIdSchema.optional(),
      spans: z.array(PhysicalByteIntervalSchema).readonly()
    }).strict()).readonly().optional(),
    guard_conditions: z.array(GuardConstraintSchema).readonly().optional(),
    conditional_on_extraction: z.boolean().optional(),
    unresolved_residuals: z.array(TaskOperandGapSchema).readonly().optional(),
    observed_count_bounds: ObservedCountBoundsSchema,
    task_answer_bounds: TaskAnswerBoundsSchema,
    scope_status: z.enum(["open", "exhausted_under_contract"]),
    scope_inventory_pins: z.array(ScopeInventoryPinSchema).max(1024).readonly().optional(),
    certificate_assumptions: z.array(NonEmptyStringSchema).readonly(),
    stage_timings_ms: DeliveryStageTimingsMsSchema,
    resource_vector: DeliveryResourceVectorSchema
  })
  .strict()
  .readonly();
export type TaskDeliveryReceipt = z.infer<typeof TaskDeliveryReceiptSchema>;

export const BridgePreflightCostSchema = z.object({
  work_units_spent: NonNegativeIntSchema,
  memory_bytes_spent: NonNegativeIntSchema,
  exhausted: z.boolean(),
  remaining_subset_count: NonNegativeIntSchema
}).strict().readonly();
export type BridgePreflightCost = z.infer<typeof BridgePreflightCostSchema>;
