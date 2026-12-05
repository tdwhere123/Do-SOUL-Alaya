import { z } from "zod";
import { MAX_BYTE_BUDGET_ADJACENT_TURNS } from "./mcp-open-pointer-types.js";
import { StagedWarningArraySchema } from "../governance/staged-warning.js";
import { PublicIssuedSpanSchema, TaskDeliveryReceiptSchema } from "../recall/task-delivery-receipt.js";
import {
  ConditionalFieldIdSchema,
  SchemaVersionSchema
} from "../recall/conditional-field/common.js";
import {
  CompletenessReportSchema,
  ContinuationSchema,
  OrderStatusSchema,
  PagePurposeSchema,
  ProductUpdateSchema
} from "../recall/conditional-field/index-view.js";
import { InterpretationNodeCoordinateSchema } from "../recall/conditional-field/interpretation-coordinate.js";
import {
  EvidenceTextDisclosuresSchema,
  SourceDisclosedTimeSchema,
  SourceDisclosureSemanticSchema
} from "../recall/source-disclosure.js";
import {
  BOUNDED_DEFAULT_ARRAY_MAX,
  BoundedIdSchema,
  BoundedLabelSchema,
  IsoDatetimeStringSchema,
  NonEmptyStringSchema,
  NonNegativeIntSchema
} from "../shared/schema-primitives.js";
import { CompactByteSpanSchema, CompactMemoryEntryTargetSchema } from "./mcp-memory-search-compact.js";
import {
  RecallLabelSchema,
  SoulActiveConstraintSchema,
  SoulMemorySearchDegradationReasonSchema,
  SourceOpenTargetSchema
} from "./mcp-memory-search-types.js";

import {
  validateOpenPointerPassageResponse,
  validatePassageCoverage,
  validatePassageSourceItem,
  validateRecallPassageResponse
} from "./mcp-passage-validation.js";

const utf8Encoder = new TextEncoder();

function utf8ByteLength(text: string): number {
  return utf8Encoder.encode(text).length;
}

export const PassageByteIntervalSchema = z
  .object({
    start_byte: NonNegativeIntSchema,
    end_byte: NonNegativeIntSchema
  })
  .strict()
  .refine((value) => value.end_byte >= value.start_byte, {
    message: "byte interval must satisfy end_byte >= start_byte"
  })
  .readonly();

export const PassageFragmentSchema = z
  .object({
    start_byte: NonNegativeIntSchema,
    end_byte: NonNegativeIntSchema,
    text: NonEmptyStringSchema,
    recorded_role: BoundedLabelSchema.optional(),
    speaker: BoundedLabelSchema.optional(),
    opening_quote: NonEmptyStringSchema.optional(),
    issued_spans: z.array(PublicIssuedSpanSchema).readonly().optional()
  })
  .strict()
  .superRefine((value, context) => {
    if (value.end_byte <= value.start_byte) {
      context.addIssue({
        code: "custom",
        path: ["end_byte"],
        message: "passage fragment must satisfy end_byte > start_byte"
      });
      return;
    }
    if (utf8ByteLength(value.text) !== value.end_byte - value.start_byte) {
      context.addIssue({
        code: "custom",
        path: ["text"],
        message: "passage fragment UTF-8 byte length must equal end_byte - start_byte"
      });
    }
  })
  .readonly();

export const PassageRetainedExtentSchema = z.enum(["body", "excerpt", "gist", "none", "unknown"]);
export const PassageOriginalFidelitySchema = z.enum(["original_body", "reduced", "unknown"]);
export const PassageTriStateBoolSchema = z.union([z.boolean(), z.literal("unknown")]);

export const PassageCoverageSchema = z
  .object({
    covered_intervals: z.array(PassageByteIntervalSchema).readonly(),
    retained_extent: PassageRetainedExtentSchema,
    more_before: PassageTriStateBoolSchema,
    more_after: PassageTriStateBoolSchema,
    next_offset: NonNegativeIntSchema.nullable(),
    original_fidelity: PassageOriginalFidelitySchema,
    requested_offset: NonNegativeIntSchema.optional()
  })
  .strict()
  .superRefine(validatePassageCoverage)
  .readonly();

export const PassageContinuitySchema = z
  .object({
    session_alias: BoundedLabelSchema.optional(),
    prev_label: RecallLabelSchema.optional(),
    next_label: RecallLabelSchema.optional(),
    has_prev_turn: PassageTriStateBoolSchema.optional(),
    has_next_turn: PassageTriStateBoolSchema.optional()
  })
  .strict()
  .readonly();

export const PassageDirectoryAttributionSchema = z
  .object({
    status: z.enum(["quoted", "unavailable"]),
    recorded_role: BoundedLabelSchema.optional(),
    opening_quote: NonEmptyStringSchema.optional(),
    start_byte: NonNegativeIntSchema.optional(),
    end_byte: NonNegativeIntSchema.optional()
  })
  .strict()
  .superRefine((value, context) => {
    if (value.start_byte !== undefined && value.end_byte !== undefined && value.end_byte < value.start_byte) {
      context.addIssue({
        code: "custom",
        path: ["end_byte"],
        message: "attribution interval must satisfy end_byte >= start_byte"
      });
    }
  })
  .readonly();

export const PassageSourceRepresentationSchema = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("original_body") }).strict(),
    z.object({ kind: z.literal("retained_excerpt") }).strict(),
    z.object({ kind: z.literal("canonical_projection"), source_record_count: NonNegativeIntSchema.optional() }).strict()
  ])
  .readonly();

const disclosureShape = SourceDisclosureSemanticSchema.unwrap().shape;

export const PassageSourceDisclosureSchema = z
  .object({
    material_kind: disclosureShape.material_kind.optional(),
    source_binding: disclosureShape.source_binding.optional(),
    source_representation: PassageSourceRepresentationSchema.optional(),
    evaluated_as_of: IsoDatetimeStringSchema.optional(),
    validity: disclosureShape.validity.optional(),
    temporal_state: disclosureShape.temporal_state.optional(),
    proof_use: disclosureShape.proof_use.optional()
  })
  .strict()
  .readonly();

const SpanTupleSchema = z.tuple([NonNegativeIntSchema, NonNegativeIntSchema]).readonly();

export const PassageSourceDependencyRefSchema = z
  .object({
    occurrence_id: BoundedIdSchema,
    source_id: BoundedIdSchema.optional()
  })
  .strict()
  .readonly();

export const PassageDependencyExposureSchema = z
  .object({
    status: z.enum(["complete", "partial", "unknown"]),
    roots: z
      .array(
        z
          .object({
            occurrence_id: BoundedIdSchema,
            utf8_span: SpanTupleSchema,
            previously_delivered: z.literal(true).optional(),
            dependencies: z.array(PassageSourceDependencyRefSchema).max(32).readonly().optional()
          })
          .strict()
          .readonly()
      )
      .max(256)
      .readonly(),
    prerequisites: z
      .array(
        z
          .object({
            reference: PassageSourceDependencyRefSchema.optional(),
            status: z.enum([
              "delivered",
              "partial",
              "unavailable",
              "denied",
              "invalid",
              "resource_limited",
              "cycle",
              "omitted"
            ]),
            utf8_span: SpanTupleSchema.optional(),
            content_span: SpanTupleSchema.optional(),
            content: z.string().optional(),
            next_offset: NonNegativeIntSchema.optional(),
            dependencies: z.array(PassageSourceDependencyRefSchema).max(32).readonly().optional()
          })
          .strict()
          .readonly()
      )
      .max(256)
      .readonly()
  })
  .strict()
  .readonly();

const PassageLookupRoleSchema = z
  .object({ role: BoundedLabelSchema, phrase: z.string().min(1).max(4096) })
  .strict()
  .readonly();

export const PassageSourceLookupReasonSchema = z
  .object({
    kind: z.literal("proposal"),
    predicate_key: z.string().min(1).max(4096),
    arguments: z.array(PassageLookupRoleSchema).max(8).readonly(),
    qualifiers: z.array(PassageLookupRoleSchema).max(8).readonly()
  })
  .strict()
  .readonly();

export const PassageSourceLookupReasonsSchema = z.array(PassageSourceLookupReasonSchema).max(8).readonly();

export const PassageSharedQualifiersSchema = z
  .object({
    source_disclosure: PassageSourceDisclosureSchema.optional(),
    semantic_dependencies: PassageDependencyExposureSchema.optional()
  })
  .strict()
  .readonly();

export const PassageSourceItemSchema = z
  .object({
    kind: z.literal("source_passage"),
    rank: z.number().int().positive().optional(),
    label: RecallLabelSchema.optional(),
    source_target: SourceOpenTargetSchema.optional(),
    source_time: SourceDisclosedTimeSchema.optional(),
    recorded_role: BoundedLabelSchema.optional(),
    payload_available: z.boolean(),
    fragments: z.array(PassageFragmentSchema).readonly(),
    coverage: PassageCoverageSchema,
    open_at: NonNegativeIntSchema.optional(),
    match: CompactByteSpanSchema.optional(),
    support: CompactByteSpanSchema.optional(),
    continuity: PassageContinuitySchema.optional(),
    source_disclosure: PassageSourceDisclosureSchema.optional(),
    semantic_dependencies: PassageDependencyExposureSchema.optional(),
    pending_incomplete: z.boolean().optional(),
    staged_warnings: StagedWarningArraySchema.optional(),
    source_lookup_reasons: PassageSourceLookupReasonsSchema.optional(),
    evidence_pointers: z.array(NonEmptyStringSchema).min(1).readonly().optional()
  })
  .strict()
  .superRefine(validatePassageSourceItem)
  .readonly();

export const PassageGovernedItemSchema = z
  .object({
    kind: z.enum(["memory_entry", "evidence_capsule", "governed_object"]),
    rank: z.number().int().positive().optional(),
    object_id: NonEmptyStringSchema,
    object_kind: NonEmptyStringSchema,
    payload_available: z.boolean().optional(),
    text: z.string().max(65536).nullable().optional(),
    gist: z.string().max(65536).nullable().optional(),
    excerpt: z.string().max(65536).nullable().optional(),
    domain_tags: z.array(NonEmptyStringSchema).readonly().optional(),
    evidence_refs: z.array(NonEmptyStringSchema).readonly().optional(),
    staged_warnings: StagedWarningArraySchema.optional(),
    text_disclosures: EvidenceTextDisclosuresSchema.optional(),
    pending_incomplete: z.boolean().optional(),
    source_lookup_reasons: PassageSourceLookupReasonsSchema.optional(),
    evidence_pointers: z.array(NonEmptyStringSchema).min(1).readonly().optional()
  })
  .strict()
  .readonly();

export const PassageItemSchema = z.union([PassageSourceItemSchema, PassageGovernedItemSchema]);

export const PassageSourceProductTargetSchema = z
  .object({
    kind: z.literal("source_evidence"),
    label: RecallLabelSchema.optional(),
    evidence_object_id: ConditionalFieldIdSchema.nullable().optional()
  })
  .strict()
  .readonly();

const PassageProductTargetSchema = z.discriminatedUnion("kind", [
  CompactMemoryEntryTargetSchema,
  PassageSourceProductTargetSchema
]);

const PassageProductStateKeySchema = z
  .object({
    schema_version: SchemaVersionSchema,
    target: PassageProductTargetSchema,
    program_state: ConditionalFieldIdSchema,
    hypothesis_id: ConditionalFieldIdSchema,
    binding_context: ConditionalFieldIdSchema,
    time_state: ConditionalFieldIdSchema,
    interpretation_node: InterpretationNodeCoordinateSchema.optional()
  })
  .strict()
  .superRefine((value, context) => {
    if (
      value.interpretation_node !== undefined &&
      (value.target.kind !== "source_evidence" ||
        value.hypothesis_id !== value.interpretation_node.hypothesis_id)
    ) {
      context.addIssue({
        code: "custom",
        message: "interpretation node requires its source target and matching hypothesis"
      });
    }
  })
  .readonly();

export const PassageProductUpdateSchema = ProductUpdateSchema.unwrap()
  .extend({ product: PassageProductStateKeySchema })
  .strict()
  .readonly();

export const PassageDirectoryEntrySchema = z
  .object({
    kind: z.literal("directory_statement"),
    label: RecallLabelSchema,
    date: z.string().max(64).nullable(),
    line: z.string().max(4096),
    producer: z.enum(["source-statements-v1", "first-message"]),
    in_pool: z.boolean(),
    statement_ids: z.array(NonEmptyStringSchema).max(64).readonly().optional(),
    attribution: PassageDirectoryAttributionSchema.optional(),
    continuity: PassageContinuitySchema.optional()
  })
  .strict()
  .readonly();

export const SoulRecallPassageResponseSchema = z
  .object({
    response_view: z.literal("passage"),
    passage_version: z.literal(1),
    passage_kind: z.literal("page"),
    delivery_id: NonEmptyStringSchema,
    protocol_version: NonNegativeIntSchema.min(1).optional(),
    as_of: NonEmptyStringSchema.optional(),
    total_count: NonNegativeIntSchema,
    degradation_reason: SoulMemorySearchDegradationReasonSchema.nullable().optional(),
    order_status: OrderStatusSchema.optional(),
    page_purpose: PagePurposeSchema.optional(),
    active_constraints: z.array(SoulActiveConstraintSchema).readonly().optional(),
    active_constraints_count: NonNegativeIntSchema.nullable().optional(),
    active_constraints_completeness: z.enum(["complete", "incomplete"]).optional(),
    completeness: CompletenessReportSchema.optional(),
    continuation: ContinuationSchema.nullable().optional(),
    product_updates: z.array(PassageProductUpdateSchema).max(BOUNDED_DEFAULT_ARRAY_MAX).readonly().optional(),
    shared_qualifiers: PassageSharedQualifiersSchema.optional(),
    items: z.array(PassageItemSchema).readonly(),
    directory: z.array(PassageDirectoryEntrySchema).max(128).readonly().optional(),
    task_delivery_receipt: TaskDeliveryReceiptSchema.optional()
  })
  .strict()
  .superRefine(validateRecallPassageResponse)
  .readonly();

export const PassageAdjacentItemSchema = z
  .object({
    relation: z.enum(["prev_round_in_session", "next_round_in_session"]),
    step: z.number().int().min(1).max(MAX_BYTE_BUDGET_ADJACENT_TURNS),
    delivery_id: NonEmptyStringSchema.optional(),
    label: RecallLabelSchema.optional(),
    passage: PassageSourceItemSchema
  })
  .strict()
  .readonly();

export const SoulOpenPointerPassageResponseSchema = z
  .object({
    response_view: z.literal("passage"),
    passage_version: z.literal(1),
    passage_kind: z.literal("read"),
    delivery_id: NonEmptyStringSchema.optional(),
    label: RecallLabelSchema.optional(),
    as_of: NonEmptyStringSchema.optional(),
    item: PassageItemSchema,
    adjacent: z.array(PassageAdjacentItemSchema).max(MAX_BYTE_BUDGET_ADJACENT_TURNS).readonly().optional()
  })
  .strict()
  .superRefine(validateOpenPointerPassageResponse)
  .readonly();

export type PassageByteInterval = z.infer<typeof PassageByteIntervalSchema>;
export type PassageFragment = z.infer<typeof PassageFragmentSchema>;
export type PassageCoverage = z.infer<typeof PassageCoverageSchema>;
export type PassageContinuity = z.infer<typeof PassageContinuitySchema>;
export type PassageDirectoryAttribution = z.infer<typeof PassageDirectoryAttributionSchema>;
export type PassageSourceDisclosure = z.infer<typeof PassageSourceDisclosureSchema>;
export type PassageDependencyExposure = z.infer<typeof PassageDependencyExposureSchema>;
export type PassageSourceLookupReason = z.infer<typeof PassageSourceLookupReasonSchema>;
export type PassageSharedQualifiers = z.infer<typeof PassageSharedQualifiersSchema>;
export type PassageSourceItem = z.infer<typeof PassageSourceItemSchema>;
export type PassageGovernedItem = z.infer<typeof PassageGovernedItemSchema>;
export type PassageItem = z.infer<typeof PassageItemSchema>;
export type PassageSourceProductTarget = z.infer<typeof PassageSourceProductTargetSchema>;
export type PassageProductUpdate = z.infer<typeof PassageProductUpdateSchema>;
export type PassageDirectoryEntry = z.infer<typeof PassageDirectoryEntrySchema>;
export type SoulRecallPassageResponse = z.infer<typeof SoulRecallPassageResponseSchema>;
export type PassageAdjacentItem = z.infer<typeof PassageAdjacentItemSchema>;
export type SoulOpenPointerPassageResponse = z.infer<typeof SoulOpenPointerPassageResponseSchema>;

export function isPassageToolOutput(
  output: unknown
): output is SoulRecallPassageResponse | SoulOpenPointerPassageResponse {
  if (output === null || typeof output !== "object" || Array.isArray(output)) return false;
  const candidate = output as {
    readonly response_view?: unknown;
    readonly passage_version?: unknown;
    readonly passage_kind?: unknown;
  };
  return (
    candidate.response_view === "passage" &&
    candidate.passage_version === 1 &&
    (candidate.passage_kind === "page" || candidate.passage_kind === "read")
  );
}
