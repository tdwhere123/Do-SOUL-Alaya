import { z } from "zod";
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
import { stableCanonicalStringify } from "../recall/conditional-field/product-identity.js";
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
  SourceOpenTargetSchema,
  type SourceOpenTarget
} from "./mcp-memory-search-types.js";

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
    step: z.union([z.literal(1), z.literal(2)]),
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
    adjacent: z.array(PassageAdjacentItemSchema).max(4).readonly().optional()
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

function validatePassageCoverage(
  coverage: Readonly<{
    readonly covered_intervals: readonly { readonly start_byte: number; readonly end_byte: number }[];
    readonly more_before: boolean | "unknown";
    readonly more_after: boolean | "unknown";
    readonly next_offset: number | null;
    readonly requested_offset?: number;
  }>,
  context: z.RefinementCtx
): void {
  const intervals = coverage.covered_intervals;
  for (let i = 0; i < intervals.length; i += 1) {
    const curr = intervals[i]!;
    if (curr.end_byte <= curr.start_byte) {
      context.addIssue({ code: "custom", path: ["covered_intervals", i], message: "covered interval must be non-empty" });
    }
    if (i > 0 && intervals[i - 1]!.end_byte >= curr.start_byte) {
      context.addIssue({
        code: "custom",
        path: ["covered_intervals", i],
        message: "covered intervals must be strictly sorted and disjoint"
      });
    }
  }
  if (intervals.length === 0) {
    if (coverage.requested_offset === undefined) {
      if (coverage.more_before !== "unknown") {
        context.addIssue({ code: "custom", path: ["more_before"], message: "unavailable empty coverage requires more_before: 'unknown'" });
      }
      if (coverage.more_after !== "unknown") {
        context.addIssue({ code: "custom", path: ["more_after"], message: "unavailable empty coverage requires more_after: 'unknown'" });
      }
      if (coverage.next_offset !== null) {
        context.addIssue({ code: "custom", path: ["next_offset"], message: "unavailable empty coverage requires next_offset: null" });
      }
      return;
    }
    const expectedMoreBefore = coverage.requested_offset > 0;
    const expectedNext = expectedMoreBefore ? 0 : null;
    if (coverage.more_before !== expectedMoreBefore) {
      context.addIssue({ code: "custom", path: ["more_before"], message: "empty read more_before must match requested_offset > 0" });
    }
    if (coverage.more_after !== false) {
      context.addIssue({ code: "custom", path: ["more_after"], message: "empty read at retained end must have more_after: false" });
    }
    if (coverage.next_offset !== expectedNext) {
      context.addIssue({ code: "custom", path: ["next_offset"], message: "empty read next_offset must match requested_offset > 0 ? 0 : null" });
    }
    return;
  }
  if (coverage.more_before !== (intervals[0]!.start_byte > 0)) {
    context.addIssue({ code: "custom", path: ["more_before"], message: "more_before must match first covered interval" });
  }
  let interiorGapEnd: number | undefined;
  for (let i = 0; i + 1 < intervals.length; i += 1) {
    if (intervals[i + 1]!.start_byte > intervals[i]!.end_byte) {
      interiorGapEnd = intervals[i]!.end_byte;
      break;
    }
  }
  const last = intervals[intervals.length - 1]!;
  const expectedNext = intervals[0]!.start_byte > 0
    ? 0
    : interiorGapEnd !== undefined
      ? interiorGapEnd
      : coverage.more_after === true
        ? last.end_byte
        : null;
  if (coverage.next_offset !== expectedNext) {
    context.addIssue({ code: "custom", path: ["next_offset"], message: "next_offset must point to the first unread byte or null" });
  }
}

function validatePassageSourceItem(
  item: Readonly<{
    readonly label?: string;
    readonly source_target?: SourceOpenTarget;
    readonly payload_available: boolean;
    readonly open_at?: number;
    readonly fragments: readonly { readonly start_byte: number; readonly end_byte: number }[];
    readonly coverage: Readonly<{
      readonly covered_intervals: readonly { readonly start_byte: number; readonly end_byte: number }[];
      readonly more_before: boolean | "unknown";
      readonly more_after: boolean | "unknown";
      readonly next_offset: number | null;
      readonly requested_offset?: number;
    }>;
  }>,
  context: z.RefinementCtx
): void {
  if (item.label !== undefined && item.source_target !== undefined) {
    context.addIssue({ code: "custom", path: ["source_target"], message: "passage source item cannot carry both label and source_target" });
  }
  if (!item.payload_available) {
    if (item.fragments.length > 0 || item.coverage.covered_intervals.length > 0) {
      context.addIssue({ code: "custom", path: ["fragments"], message: "unavailable payload cannot carry fragments or intervals" });
    }
    if (
      item.coverage.more_before !== "unknown" ||
      item.coverage.more_after !== "unknown" ||
      item.coverage.next_offset !== null ||
      item.coverage.requested_offset !== undefined
    ) {
      context.addIssue({ code: "custom", path: ["coverage"], message: "unavailable payload coverage must have unknown bounds, next_offset: null, and no requested_offset" });
    }
  } else if (item.coverage.covered_intervals.length === 0) {
    const reqOffset = item.coverage.requested_offset;
    if (
      reqOffset === undefined ||
      item.coverage.more_after !== false ||
      item.coverage.more_before !== (reqOffset > 0) ||
      item.coverage.next_offset !== (reqOffset > 0 ? 0 : null)
    ) {
      context.addIssue({ code: "custom", path: ["coverage"], message: "available empty-range coverage must carry requested_offset, more_after: false, and consistent bounds" });
    }
  }
  if (item.open_at !== undefined) {
    const insideCovered = item.coverage.covered_intervals.some(
      (iv) => item.open_at! >= iv.start_byte && item.open_at! < iv.end_byte
    );
    if (insideCovered) {
      context.addIssue({ code: "custom", path: ["open_at"], message: "open_at must not fall strictly inside covered_intervals" });
    } else if (item.coverage.more_after === false) {
      const lastInterval = item.coverage.covered_intervals[item.coverage.covered_intervals.length - 1];
      const knownRetainedEnd = lastInterval !== undefined ? lastInterval.end_byte : item.coverage.requested_offset;
      if (knownRetainedEnd !== undefined && item.open_at >= knownRetainedEnd) {
        context.addIssue({
          code: "custom",
          path: ["open_at"],
          message: "open_at must point before the known retained end when more_after is false"
        });
      }
    }
  }
  for (let i = 1; i < item.fragments.length; i += 1) {
    if (item.fragments[i - 1]!.end_byte > item.fragments[i]!.start_byte) {
      context.addIssue({ code: "custom", path: ["fragments", i], message: "fragments must be ordered and non-overlapping" });
    }
  }
  const coalesced: PassageByteInterval[] = [];
  for (const frag of item.fragments) {
    const prev = coalesced[coalesced.length - 1];
    if (prev !== undefined && prev.end_byte === frag.start_byte) {
      coalesced[coalesced.length - 1] = { start_byte: prev.start_byte, end_byte: frag.end_byte };
    } else {
      coalesced.push({ start_byte: frag.start_byte, end_byte: frag.end_byte });
    }
  }
  if (stableCanonicalStringify(coalesced) !== stableCanonicalStringify(item.coverage.covered_intervals)) {
    context.addIssue({
      code: "custom",
      path: ["coverage", "covered_intervals"],
      message: "covered_intervals union must equal fragments' intervals"
    });
  }
}

function validateLabelSafeWarnings(
  warnings: readonly { readonly target_object_id?: string }[] | undefined,
  pathPrefix: readonly (string | number)[],
  context: z.RefinementCtx
): void {
  if (warnings === undefined) return;
  for (let i = 0; i < warnings.length; i += 1) {
    const targetId = warnings[i]!.target_object_id;
    if (targetId !== undefined && /sha256:/iu.test(targetId)) {
      context.addIssue({
        code: "custom",
        path: [...pathPrefix, "staged_warnings", i, "target_object_id"],
        message: "label-mode staged warning cannot expose raw sha256 source digest"
      });
    }
  }
}

function validateRecallPassageResponse(
  response: Readonly<{
    readonly items: readonly {
      readonly kind: string;
      readonly label?: string;
      readonly source_target?: SourceOpenTarget;
      readonly staged_warnings?: readonly { readonly target_object_id?: string }[];
    }[];
    readonly directory?: readonly { readonly label: string }[];
  }>,
  context: z.RefinementCtx
): void {
  const seen = new Set<string>();
  for (let i = 0; i < response.items.length; i += 1) {
    const item = response.items[i]!;
    validateLabelSafeWarnings(item.staged_warnings, ["items", i], context);
    if (item.kind === "source_passage") {
      if (item.source_target !== undefined) {
        context.addIssue({
          code: "custom",
          path: ["items", i, "source_target"],
          message: "recall passage page items cannot carry raw source_target in label mode"
        });
      }
      if (item.label === undefined) {
        context.addIssue({
          code: "custom",
          path: ["items", i, "label"],
          message: "recall passage source item requires label"
        });
      } else if (seen.has(item.label)) {
        context.addIssue({ code: "custom", path: ["items", i, "label"], message: `duplicate passage label ${item.label}` });
      } else seen.add(item.label);
    }
  }
  for (let i = 0; i < (response.directory?.length ?? 0); i += 1) {
    const label = response.directory![i]!.label;
    if (seen.has(label)) {
      context.addIssue({ code: "custom", path: ["directory", i, "label"], message: `duplicate passage label ${label}` });
    } else seen.add(label);
  }
}

function validateOpenPointerPassageResponse(
  response: Readonly<{
    readonly delivery_id?: string;
    readonly label?: string;
    readonly item: {
      readonly kind: string;
      readonly label?: string;
      readonly source_target?: SourceOpenTarget;
      readonly staged_warnings?: readonly { readonly target_object_id?: string }[];
    };
    readonly adjacent?: readonly {
      readonly delivery_id?: string;
      readonly label?: string;
      readonly passage: {
        readonly label?: string;
        readonly source_target?: SourceOpenTarget;
        readonly staged_warnings?: readonly { readonly target_object_id?: string }[];
      };
    }[];
  }>,
  context: z.RefinementCtx
): void {
  const isLabelMode = response.delivery_id !== undefined || response.label !== undefined;
  if (isLabelMode) {
    if (response.delivery_id === undefined) {
      context.addIssue({ code: "custom", path: ["delivery_id"], message: "label-addressed passage read requires delivery_id" });
    }
    if (response.label === undefined) {
      context.addIssue({ code: "custom", path: ["label"], message: "label-addressed passage read requires label" });
    }
    validateLabelSafeWarnings(response.item.staged_warnings, ["item"], context);
    if (response.item.kind !== "source_passage") {
      context.addIssue({ code: "custom", path: ["item", "kind"], message: "label-addressed passage read requires source_passage item" });
    } else {
      if (response.item.source_target !== undefined) {
        context.addIssue({ code: "custom", path: ["item", "source_target"], message: "label-addressed passage read cannot carry raw source_target" });
      }
      if (response.label !== undefined && response.item.label !== response.label) {
        context.addIssue({ code: "custom", path: ["item", "label"], message: "label-addressed passage read item.label must match header label" });
      }
    }
    for (let i = 0; i < (response.adjacent?.length ?? 0); i += 1) {
      const adj = response.adjacent![i]!;
      validateLabelSafeWarnings(adj.passage.staged_warnings, ["adjacent", i, "passage"], context);
      if (adj.delivery_id === undefined) {
        context.addIssue({ code: "custom", path: ["adjacent", i, "delivery_id"], message: "label-addressed adjacent passage requires delivery_id" });
      }
      if (adj.label === undefined) {
        context.addIssue({ code: "custom", path: ["adjacent", i, "label"], message: "label-addressed adjacent passage requires label" });
      } else if (adj.passage.label !== adj.label) {
        context.addIssue({ code: "custom", path: ["adjacent", i, "passage", "label"], message: "label-addressed adjacent passage.label must match adjacent label" });
      }
      if (adj.passage.source_target !== undefined) {
        context.addIssue({
          code: "custom",
          path: ["adjacent", i, "passage", "source_target"],
          message: "label-addressed adjacent passage cannot carry raw source_target"
        });
      }
    }
    return;
  }

  if (response.item.kind === "source_passage") {
    if (response.item.source_target === undefined) {
      context.addIssue({ code: "custom", path: ["item", "source_target"], message: "source_target passage read requires item.source_target" });
    }
    for (let i = 0; i < (response.adjacent?.length ?? 0); i += 1) {
      const adj = response.adjacent![i]!;
      if (adj.delivery_id !== undefined || adj.label !== undefined) {
        context.addIssue({ code: "custom", path: ["adjacent", i], message: "source_target passage read cannot carry delivery_id or label on adjacent items" });
      }
      if (adj.passage.source_target === undefined) {
        context.addIssue({ code: "custom", path: ["adjacent", i, "passage", "source_target"], message: "source_target passage read requires source_target on adjacent passages" });
      }
    }
  } else if (response.adjacent !== undefined && response.adjacent.length > 0) {
    context.addIssue({ code: "custom", path: ["adjacent"], message: "adjacent passages are only valid for source_passage reads" });
  }
}
