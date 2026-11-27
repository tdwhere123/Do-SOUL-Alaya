import { z } from "zod";
import { BoundedIdSchema, NonEmptyStringSchema, NonNegativeIntSchema } from "../shared/schema-primitives.js";
import type { PackAnytimeBounds, TaskObservationSessionSchema } from "./task-delivery-receipt.js";

export const DeliverySlotSchema = z.object({ delivery_id: BoundedIdSchema, label: z.string().min(1).max(64) }).strict();
export type DeliverySlot = z.infer<typeof DeliverySlotSchema>;

const PinnedSourceReadTargetSchema = z.object({
  kind: z.literal("pinned_source"), workspace_id: BoundedIdSchema, root_id: BoundedIdSchema,
  source_version: BoundedIdSchema, content_digest: BoundedIdSchema,
  delivery_id: DeliverySlotSchema.shape.delivery_id.optional(), label: DeliverySlotSchema.shape.label.optional()
}).strict();
const DeliverySlotReadTargetSchema = z.object({
  kind: z.literal("delivery_slot"), workspace_id: BoundedIdSchema, delivery_id: BoundedIdSchema, label: z.string().min(1).max(64)
}).strict();
export const ObservationReadTargetSchema = z.discriminatedUnion("kind", [
  PinnedSourceReadTargetSchema, DeliverySlotReadTargetSchema,
  z.object({ kind: z.literal("unaddressable_clue"), label: z.string().min(1).max(64), reason: NonEmptyStringSchema.max(512) }).strict()
]);
export type ObservationReadTarget = z.infer<typeof ObservationReadTargetSchema>;

export const ObservationMeasureSchema = z.object({
  value: z.number().finite(),
  unit: NonEmptyStringSchema.max(64),
  kind: z.enum(["extensive", "intensive"])
}).strict();
export type ObservationMeasure = z.infer<typeof ObservationMeasureSchema>;

export const VariableBindingsSchema = z.record(BoundedIdSchema, NonEmptyStringSchema.max(256))
  .refine((bindings) => Object.keys(bindings).length <= 16);
export type VariableBindings = z.infer<typeof VariableBindingsSchema>;

export const PremiseGoalSchema = z.object({
  goal_id: BoundedIdSchema,
  required_bindings: VariableBindingsSchema.optional(),
  join_vars: z.array(BoundedIdSchema).max(8).readonly().optional(),
  focus_tokens: z.array(NonEmptyStringSchema.max(128)).max(32).readonly().optional()
}).strict();
export type PremiseGoal = z.infer<typeof PremiseGoalSchema>;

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
  has_informative_bound: boolean;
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
  projected_windows?: Readonly<Record<string, Readonly<{ text: string; fragments: readonly Readonly<{ start_byte: number; end_byte: number; text: string }>[] }>>>;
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
  PinnedSourceReadTargetSchema, DeliverySlotReadTargetSchema
]);
export type RoutableObservationReadTarget = z.infer<typeof RoutableObservationReadTargetSchema>;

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

export type TaskObservationSession = z.infer<typeof TaskObservationSessionSchema>;
