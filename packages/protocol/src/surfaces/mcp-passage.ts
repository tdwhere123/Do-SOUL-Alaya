import { z } from "zod";
import { StagedWarningArraySchema } from "../governance/staged-warning.js";
import {
  CompletenessReportSchema,
  ContinuationSchema,
  OrderStatusSchema,
  PagePurposeSchema
} from "../recall/conditional-field/index-view.js";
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
import { CompactByteSpanSchema, CompactProductUpdateSchema } from "./mcp-memory-search-compact.js";
import {
  RecallLabelSchema,
  SoulActiveConstraintSchema,
  SoulMemorySearchDegradationReasonSchema,
  SourceOpenTargetSchema,
  type SourceOpenTarget
} from "./mcp-memory-search-types.js";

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
    opening_quote: NonEmptyStringSchema.optional()
  })
  .strict()
  .refine((value) => value.end_byte > value.start_byte, {
    message: "passage fragment must satisfy end_byte > start_byte"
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
    product_updates: z.array(CompactProductUpdateSchema).max(BOUNDED_DEFAULT_ARRAY_MAX).readonly().optional(),
    shared_qualifiers: PassageSharedQualifiersSchema.optional(),
    items: z.array(PassageItemSchema).readonly(),
    directory: z.array(PassageDirectoryEntrySchema).max(128).readonly().optional()
  })
  .strict()
  .superRefine(validateUniquePassageLabels)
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
  if (intervals.length > 0 && coverage.more_before !== (intervals[0]!.start_byte > 0)) {
    context.addIssue({ code: "custom", path: ["more_before"], message: "more_before must match first covered interval" });
  }
  const expectedNext = coverage.more_after === true && intervals.length > 0
    ? intervals[intervals.length - 1]!.end_byte
    : coverage.more_before === "unknown" || coverage.more_after === "unknown"
      ? null
      : coverage.more_before === true
        ? 0
        : null;
  if (coverage.next_offset !== expectedNext) {
    context.addIssue({ code: "custom", path: ["next_offset"], message: "next_offset must match coverage edges" });
  }
}

function validatePassageSourceItem(
  item: Readonly<{
    readonly label?: string;
    readonly source_target?: SourceOpenTarget;
    readonly payload_available: boolean;
    readonly fragments: readonly { readonly start_byte: number; readonly end_byte: number }[];
    readonly coverage: Readonly<{
      readonly covered_intervals: readonly { readonly start_byte: number; readonly end_byte: number }[];
    }>;
  }>,
  context: z.RefinementCtx
): void {
  if (item.label !== undefined && item.source_target !== undefined) {
    context.addIssue({ code: "custom", path: ["source_target"], message: "passage source item cannot carry both label and source_target" });
  }
  if (!item.payload_available && (item.fragments.length > 0 || item.coverage.covered_intervals.length > 0)) {
    context.addIssue({ code: "custom", path: ["fragments"], message: "unavailable payload cannot carry fragments or intervals" });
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

function validateUniquePassageLabels(
  response: Readonly<{
    readonly items: readonly { readonly kind: string; readonly label?: string }[];
    readonly directory?: readonly { readonly label: string }[];
  }>,
  context: z.RefinementCtx
): void {
  const seen = new Set<string>();
  for (let i = 0; i < response.items.length; i += 1) {
    const label = response.items[i]?.label;
    if (label === undefined) continue;
    if (seen.has(label)) {
      context.addIssue({ code: "custom", path: ["items", i, "label"], message: `duplicate passage label ${label}` });
    } else seen.add(label);
  }
  for (let i = 0; i < (response.directory?.length ?? 0); i += 1) {
    const label = response.directory![i]!.label;
    if (seen.has(label)) {
      context.addIssue({ code: "custom", path: ["directory", i, "label"], message: `duplicate passage label ${label}` });
    } else seen.add(label);
  }
}
