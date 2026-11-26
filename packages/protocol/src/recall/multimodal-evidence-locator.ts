import { z } from "zod";
import {
  BoundedIdSchema,
  NonNegativeFiniteNumberSchema,
  NonNegativeIntSchema,
  PositiveIntSchema
} from "../shared/schema-primitives.js";

export const TextUtf8SpanLocatorSchema = z.object({
  modality: z.literal("text_utf8_span"),
  start_byte: NonNegativeIntSchema,
  end_byte: NonNegativeIntSchema
}).strict().superRefine((v, ctx) => {
  if (v.end_byte <= v.start_byte) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "end_byte must be > start_byte", path: ["end_byte"] });
});
export type TextUtf8SpanLocator = z.infer<typeof TextUtf8SpanLocatorSchema>;

export const ImageCropLocatorSchema = z.object({
  modality: z.literal("image_crop"),
  x_start: NonNegativeIntSchema,
  x_end: NonNegativeIntSchema,
  y_start: NonNegativeIntSchema,
  y_end: NonNegativeIntSchema,
  image_width: PositiveIntSchema,
  image_height: PositiveIntSchema,
  resolution_scale_permille: PositiveIntSchema,
  quadtree_node_id: BoundedIdSchema.optional()
}).strict().superRefine((v, ctx) => {
  if (v.x_end <= v.x_start) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "x_end must be > x_start", path: ["x_end"] });
  if (v.x_end > v.image_width) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "x_end must be <= image_width", path: ["x_end"] });
  if (v.y_end <= v.y_start) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "y_end must be > y_start", path: ["y_end"] });
  if (v.y_end > v.image_height) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "y_end must be <= image_height", path: ["y_end"] });
  if (v.resolution_scale_permille > 1000) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "resolution_scale_permille must be <= 1000", path: ["resolution_scale_permille"] });
  }
});
export type ImageCropLocator = z.infer<typeof ImageCropLocatorSchema>;

export const VideoSegmentLocatorSchema = z.object({
  modality: z.literal("video_segment"),
  start_frame: NonNegativeIntSchema,
  end_frame: NonNegativeIntSchema,
  total_frames: PositiveIntSchema,
  clock_rate_hz: z.number().finite().positive(),
  reference_closure_frames: z.array(NonNegativeIntSchema).readonly(),
  gop_id: BoundedIdSchema.optional()
}).strict().superRefine((v, ctx) => {
  if (v.end_frame <= v.start_frame) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "end_frame must be > start_frame", path: ["end_frame"] });
  if (v.end_frame > v.total_frames) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "end_frame must be <= total_frames", path: ["end_frame"] });
  const frames = v.reference_closure_frames;
  for (let i = 0; i < frames.length; i += 1) {
    const f = frames[i]!;
    if (f >= v.total_frames) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "reference_closure_frames entries must be < total_frames", path: ["reference_closure_frames", i] });
    if (i > 0 && frames[i - 1]! >= f) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "reference_closure_frames must be sorted strictly ascending", path: ["reference_closure_frames", i] });
  }
  const len = v.end_frame - v.start_frame;
  if (len > 0 && v.end_frame <= v.total_frames) {
    const idx = frames.indexOf(v.start_frame);
    let ok = idx >= 0 && idx + len <= frames.length;
    for (let off = 0; ok && off < len; off += 1) if (frames[idx + off] !== v.start_frame + off) ok = false;
    if (!ok) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "reference_closure_frames must contain every display frame in [start_frame, end_frame)", path: ["reference_closure_frames"] });
  }
});
export type VideoSegmentLocator = z.infer<typeof VideoSegmentLocatorSchema>;

export const TypedEvidenceLocatorSchema = z.discriminatedUnion("modality", [
  TextUtf8SpanLocatorSchema,
  ImageCropLocatorSchema,
  VideoSegmentLocatorSchema
]);
export type TypedEvidenceLocator = z.infer<typeof TypedEvidenceLocatorSchema>;

export const ProjectionFidelitySchema = z.enum(["lossless_exact", "lossy_with_raw_fallback", "lossy_irreversible"]);
export type ProjectionFidelity = z.infer<typeof ProjectionFidelitySchema>;

export const MultimodalSourcePinSchema = z.object({
  workspace_id: BoundedIdSchema.optional(),
  root_id: BoundedIdSchema,
  source_version: BoundedIdSchema,
  content_digest: BoundedIdSchema,
  expected_clock_rate_hz: z.number().finite().positive().optional(),
  expected_image_width: PositiveIntSchema.optional(),
  expected_image_height: PositiveIntSchema.optional(),
  expected_total_frames: PositiveIntSchema.optional(),
  required_reference_edges: z.array(z.tuple([NonNegativeIntSchema, NonNegativeIntSchema]).readonly()).readonly().optional()
}).strict().superRefine((v, ctx) => {
  if ((v.expected_image_width === undefined) !== (v.expected_image_height === undefined)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "expected_image_width and expected_image_height must be set together", path: ["expected_image_width"] });
  }
});
export type MultimodalSourcePin = z.infer<typeof MultimodalSourcePinSchema>;

export const MultimodalBundleItemSchema = z.object({
  item_id: BoundedIdSchema,
  workspace_id: BoundedIdSchema.optional(),
  root_id: BoundedIdSchema,
  source_version: BoundedIdSchema,
  content_digest: BoundedIdSchema,
  locator: TypedEvidenceLocatorSchema,
  projection_fidelity: ProjectionFidelitySchema,
  raw_fallback_locator: TypedEvidenceLocatorSchema.optional(),
  required_target_locator: TypedEvidenceLocatorSchema.optional(),
  required_min_scale_permille: PositiveIntSchema.max(1000).optional(),
  expected_clock_rate_hz: z.number().finite().positive().optional(),
  delivered_decode_frames: z.array(NonNegativeIntSchema).readonly().optional(),
  observation_ids: z.array(BoundedIdSchema).readonly()
}).strict();
export type MultimodalBundleItem = z.infer<typeof MultimodalBundleItemSchema>;

export const MultimodalEvidenceBundleSchema = z.object({
  bundle_id: BoundedIdSchema,
  workspace_id: BoundedIdSchema,
  pinned_sources: z.array(MultimodalSourcePinSchema).readonly().optional(),
  items: z.array(MultimodalBundleItemSchema).readonly()
}).strict().superRefine((v, ctx) => {
  const seen = new Set<string>();
  v.items.forEach((item, i) => {
    if (seen.has(item.item_id)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `duplicate item_id: ${item.item_id}`, path: ["items", i, "item_id"] });
    seen.add(item.item_id);
  });
});
export type MultimodalEvidenceBundle = z.infer<typeof MultimodalEvidenceBundleSchema>;

export const ExplorationBackupNodeCheckSchema = z.object({
  node_id: BoundedIdSchema,
  action_still_available: z.boolean(),
  outcomes_subset_of_prior: z.boolean(),
  prior_step_cost: z.array(NonNegativeFiniteNumberSchema).min(1).readonly(),
  post_step_cost: z.array(NonNegativeFiniteNumberSchema).min(1).readonly()
}).strict();
export type ExplorationBackupNodeCheck = z.infer<typeof ExplorationBackupNodeCheckSchema>;

export const ExplorationBackupLeafCheckSchema = z.object({
  leaf_id: BoundedIdSchema,
  payload_still_admissible: z.boolean(),
  prior_terminal_cost: z.array(NonNegativeFiniteNumberSchema).min(1).readonly(),
  post_terminal_cost: z.array(NonNegativeFiniteNumberSchema).min(1).readonly()
}).strict();
export type ExplorationBackupLeafCheck = z.infer<typeof ExplorationBackupLeafCheckSchema>;

export const ExplorationOutcomeStepSchema = z.object({
  outcome_id: BoundedIdSchema,
  step_cost_delta: z.array(NonNegativeFiniteNumberSchema).min(1).readonly(),
  belief_shrunk_only: z.boolean(),
  paid_set_monotone: z.boolean(),
  backup_actions_preserved: z.boolean(),
  terminal_payloads_preserved: z.boolean(),
  step_costs_non_increasing: z.boolean().optional(),
  terminal_costs_non_increasing: z.boolean().optional(),
  post_spent_W: z.array(NonNegativeFiniteNumberSchema).min(1).readonly().optional(),
  node_checks: z.array(ExplorationBackupNodeCheckSchema).readonly().optional(),
  leaf_checks: z.array(ExplorationBackupLeafCheckSchema).readonly().optional()
}).strict();
export type ExplorationOutcomeStep = z.infer<typeof ExplorationOutcomeStepSchema>;

export const OutOfTreeExplorationSafetyInputSchema = z.object({
  budget_B: z.array(NonNegativeFiniteNumberSchema).min(1).readonly(),
  spent_W_t: z.array(NonNegativeFiniteNumberSchema).min(1).readonly(),
  remaining_horizon_h: NonNegativeIntSchema,
  backup_tree_depth_d_t: NonNegativeIntSchema,
  backup_tree_supremum_H_t: z.array(NonNegativeFiniteNumberSchema).min(1).readonly(),
  backup_tree: z.object({
    root_id: BoundedIdSchema,
    nodes: z.array(z.object({ node_id: BoundedIdSchema, step_cost: z.array(NonNegativeFiniteNumberSchema).min(1).readonly(), child_ids: z.array(BoundedIdSchema).min(1).readonly() }).strict()).readonly(),
    leaves: z.array(z.object({ leaf_id: BoundedIdSchema, terminal_cost: z.array(NonNegativeFiniteNumberSchema).min(1).readonly() }).strict()).min(1).readonly()
  }).strict().optional(),
  exploration_outcomes: z.array(ExplorationOutcomeStepSchema).min(1).readonly()
}).strict().superRefine((v, ctx) => {
  const dim = v.budget_B.length;
  if (v.spent_W_t.length !== dim) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "spent_W_t dimension must match budget_B", path: ["spent_W_t"] });
  if (v.backup_tree_supremum_H_t.length !== dim) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "backup_tree_supremum_H_t dimension must match budget_B", path: ["backup_tree_supremum_H_t"] });
  v.backup_tree?.nodes.forEach((n, i) => { if (n.step_cost.length !== dim) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "backup_tree node step_cost dimension must match budget_B", path: ["backup_tree", "nodes", i] }); });
  v.backup_tree?.leaves.forEach((l, i) => { if (l.terminal_cost.length !== dim) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "backup_tree leaf terminal_cost dimension must match budget_B", path: ["backup_tree", "leaves", i] }); });
  v.exploration_outcomes.forEach((o, i) => {
    if (o.step_cost_delta.length !== dim) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "step_cost_delta dimension must match budget_B", path: ["exploration_outcomes", i, "step_cost_delta"] });
    if (o.post_spent_W !== undefined && o.post_spent_W.length !== dim) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "post_spent_W dimension must match budget_B", path: ["exploration_outcomes", i, "post_spent_W"] });
    o.node_checks?.forEach((nc, n) => {
      if (nc.prior_step_cost.length !== dim || nc.post_step_cost.length !== dim) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "node_check cost vectors must match budget_B", path: ["exploration_outcomes", i, "node_checks", n] });
    });
    o.leaf_checks?.forEach((lc, l) => {
      if (lc.prior_terminal_cost.length !== dim || lc.post_terminal_cost.length !== dim) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "leaf_check cost vectors must match budget_B", path: ["exploration_outcomes", i, "leaf_checks", l] });
    });
  });
});
export type OutOfTreeExplorationSafetyInput = z.infer<typeof OutOfTreeExplorationSafetyInputSchema>;
