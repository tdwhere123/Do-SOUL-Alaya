import { z } from "zod";
import {
  BoundedIdSchema,
  NonEmptyStringSchema,
  NonNegativeFiniteNumberSchema,
  NonNegativeIntSchema,
  PositiveIntSchema
} from "../shared/schema-primitives.js";
import {
  GroundedDifferenceEdgeSchema,
  GroundedEqualityEdgeSchema,
  GroundedObservationSchema,
  GuardConstraintSchema,
  ScopeCertificateSchema,
  TaskContractSchema,
  TaskExecutionStatusSchema, TaskExecutionStopReasonSchema, PhysicalByteIntervalSchema
} from "./grounded-mention-observation.js";
import { AuthoritativeEvidenceSynthesisSchema, ObservedCountBoundsSchema, SemanticStatusSchema, TaskAnswerBoundsSchema, TaskOperandGapSchema } from "./task-reduction-authority.js";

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
    failed_action_keys: z.array(NonEmptyStringSchema).readonly(),
    applied_receipt_ids: z.array(BoundedIdSchema).readonly(),
    last_read_failed: z.boolean(),
    cancelled: z.boolean()
  })
  .strict()
  .readonly();

export const TASK_EVIDENCE_MAX_OBSERVATION_STEPS = 9;

export const CallerTaskEvidenceRequestSchema = z
  .object({
    mode: z.enum(["produce_only", "select"]).default("select"),
    contract: TaskContractSchema,
    observations: z.array(GroundedObservationSchema).max(512).readonly().optional(),
    equality_edges: z.array(GroundedEqualityEdgeSchema).max(512).readonly().optional(),
    difference_edges: z.array(GroundedDifferenceEdgeSchema).max(512).readonly().optional(),
    guard_constraints: z.array(GuardConstraintSchema).max(256).readonly().optional(),
    max_observation_steps: NonNegativeIntSchema.max(TASK_EVIDENCE_MAX_OBSERVATION_STEPS).optional(),
    max_source_bytes: PositiveIntSchema.max(65_536).optional()
  })
  .strict()
  .readonly();
export type CallerTaskEvidenceRequest = z.infer<typeof CallerTaskEvidenceRequestSchema>;

export const RecallTaskEvidenceContextSchema = z
  .object({
    mode: z.enum(["produce_only", "select"]),
    contract: TaskContractSchema,
    observations: z.array(GroundedObservationSchema).max(512).readonly(),
    equality_edges: z.array(GroundedEqualityEdgeSchema).max(512).readonly().optional(),
    difference_edges: z.array(GroundedDifferenceEdgeSchema).max(512).readonly().optional(),
    guard_constraints: z.array(GuardConstraintSchema).max(256).readonly().optional(),
    scope_certificate: ScopeCertificateSchema.optional(),
    observation_producer: BoundedIdSchema.optional(),
    session: TaskObservationSessionSchema.optional(),
    max_observation_steps: NonNegativeIntSchema.max(TASK_EVIDENCE_MAX_OBSERVATION_STEPS).optional(),
    max_source_bytes: PositiveIntSchema.max(65_536).optional()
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
    recoverable_edge_ids: z.array(BoundedIdSchema).readonly(),
    dropped_or_stale_observation_ids: z.array(BoundedIdSchema).readonly(),
    unopened_directory_labels: z.array(BoundedIdSchema).readonly(),
    semantic_status: SemanticStatusSchema,
    has_informative_bound: z.boolean(),
    execution_status: TaskExecutionStatusSchema,
    execution_stop_reason: TaskExecutionStopReasonSchema.nullable().optional(),
    evidence_synthesis: AuthoritativeEvidenceSynthesisSchema.optional(),
    operand_pins: z.array(z.object({
      observation_id: BoundedIdSchema, spans: z.array(PhysicalByteIntervalSchema).readonly()
    }).strict()).readonly().optional(),
    guard_conditions: z.array(GuardConstraintSchema).readonly().optional(),
    conditional_on_extraction: z.boolean().optional(),
    unresolved_residuals: z.array(TaskOperandGapSchema).readonly().optional(),
    observed_count_bounds: ObservedCountBoundsSchema,
    task_answer_bounds: TaskAnswerBoundsSchema,
    scope_status: z.enum(["open", "exhausted_under_contract"]),
    certificate_assumptions: z.array(NonEmptyStringSchema).readonly(),
    stage_timings_ms: DeliveryStageTimingsMsSchema,
    resource_vector: DeliveryResourceVectorSchema
  })
  .strict()
  .readonly();
export type TaskDeliveryReceipt = z.infer<typeof TaskDeliveryReceiptSchema>;
