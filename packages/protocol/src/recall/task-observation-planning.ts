import { z } from "zod";
import { BoundedIdSchema, NonEmptyStringSchema, NonNegativeIntSchema, PositiveIntSchema } from "../shared/schema-primitives.js";
import { ConditionalFieldIdSchema, Sha256DigestSchema } from "./conditional-field/common.js";
import { SourceEvidenceRootKindSchema } from "./conditional-field/product-identity.js";
import { sourceByteSpanFields, sourcePinFields } from "./source-byte-span.js";
import type { PackAnytimeBounds, TaskObservationSessionSchema } from "./task-delivery-receipt.js";

import { ObservationSupportRoleSchema, VariableBindingsSchema } from "./observation-operand.js";

export * from "./task-reduction-authority.js";
export {
  ObservationMeasureSchema, PremiseGuardExprSchema, ProposalVariableBindingsSchema, VariableBindingsSchema,
  type ObservationMeasure, type PremiseGuardExpr, type ProposalVariableBindings, type VariableBindings
} from "./observation-operand.js";

export const RecallLabelSchema = z.string().regex(/^R\d{2,4}$/u);

/** Workspace-omitted source target handle for opening a member_index root via soul.open_pointer. */
export const SourceOpenTargetSchema = z
  .object({
    root_kind: SourceEvidenceRootKindSchema,
    root_id: ConditionalFieldIdSchema,
    source_version: ConditionalFieldIdSchema,
    content_digest: Sha256DigestSchema,
    evidence_object_id: ConditionalFieldIdSchema.nullable().optional()
  })
  .strict()
  .readonly();
export type SourceOpenTarget = z.infer<typeof SourceOpenTargetSchema>;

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

export const PremiseGoalSchema = z.object({
  goal_id: BoundedIdSchema,
  required_bindings: VariableBindingsSchema.optional(),
  join_vars: z.array(BoundedIdSchema).max(8).readonly().optional(),
  focus_tokens: z.array(NonEmptyStringSchema.max(128)).max(32).readonly().optional(),
  predicate: NonEmptyStringSchema.max(256).optional(),
  output_vars: z.array(BoundedIdSchema).max(8).readonly().optional(),
  support_role: ObservationSupportRoleSchema.optional(),
  endpoint_order: z.union([z.literal(0), z.literal(1)]).optional()
}).strict();
export type PremiseGoal = z.infer<typeof PremiseGoalSchema>;

export const PhysicalByteIntervalSchema = z.object({
  ...sourcePinFields, ...sourceByteSpanFields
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
  unlocked_component_count: number; certified_min_distinct: number; certified_max_distinct: number | null;
  score_verified: boolean;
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
  z.object({ kind: z.literal("adjacent_turns"), root_id: BoundedIdSchema, adjacent_turns: z.union([z.literal(1), z.literal(2)]),
    adjacent_window: z.literal("byte_budget").optional(), byte_budget: PositiveIntSchema.max(16_384).optional(),
    target: RoutableObservationReadTargetSchema }).strict(),
  z.object({ kind: z.literal("bridge_recall"), query_hint: NonEmptyStringSchema, bridge_tokens: z.array(NonEmptyStringSchema).min(1).max(32).readonly() }).strict()
]);
export type GapLegalAction = z.infer<typeof GapLegalActionSchema>;

/** Stable query used to prepare and execute a bridge read in the same evidence field. */
export function bridgeRecallQuery(action: Extract<GapLegalAction, { kind: "bridge_recall" }>): string {
  return action.bridge_tokens.join(" ");
}

export const BridgeRecallHintSchema = z.object({
  query_hint: NonEmptyStringSchema.max(256),
  bridge_tokens: z.array(NonEmptyStringSchema.max(64)).min(1).max(16).readonly()
}).strict().readonly();
export type BridgeRecallHint = z.infer<typeof BridgeRecallHintSchema>;

export const TaskObservationGapSchema = z.object({
  gap_id: NonEmptyStringSchema, action_key: NonEmptyStringSchema, task_revision: BoundedIdSchema,
  cited_observation_ids: z.array(BoundedIdSchema).readonly(),
  disagreement: z.tuple([NonEmptyStringSchema, NonEmptyStringSchema]),
  missing_distinction: MissingDistinctionSchema, legal_action: GapLegalActionSchema, evidence_weight: z.literal(0)
}).strict();
export type TaskObservationGap = z.infer<typeof TaskObservationGapSchema>;

export const TaskExecutionStatusSchema = z.enum(["action_available", "action_exhausted", "budget_exhausted", "read_failed", "cancelled"]);
export type TaskExecutionStatus = z.infer<typeof TaskExecutionStatusSchema>;

export const TaskExecutionStopReasonSchema = z.enum([
  "no_unresolved_gaps", "no_distinguishing_actions", "action_exhausted", "budget_exhausted", "read_failed", "cancelled"
]);
export type TaskExecutionStopReason = z.infer<typeof TaskExecutionStopReasonSchema>;

export type TaskObservationSession = z.infer<typeof TaskObservationSessionSchema>;
