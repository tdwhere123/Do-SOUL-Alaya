import { z } from "zod";
import { sameRecallProjectionData } from "./mcp-recall-projection-data.js";
import { HostDependencyExposureSchema } from "../conversation/host-dependency-exposure.js";
import { StagedWarningArraySchema } from "../governance/staged-warning.js";
import { TaskDeliveryReceiptSchema } from "../recall/task-delivery-receipt.js";
import {
  ConditionalFieldIdSchema,
  SchemaVersionSchema
} from "../recall/conditional-field/common.js";
import {
  CompletenessReportSchema,
  ContinuationSchema,
  OrderStatusSchema,
  PagePurposeSchema,
  ProductUpdateSchema,
  SOURCE_SEMANTIC_PROOF_OBJECT_KIND,
  type IndexEntry,
  type RecallTargetRef
} from "../recall/conditional-field/index-view.js";
import { InterpretationNodeCoordinateSchema } from "../recall/conditional-field/interpretation-coordinate.js";
import {
  SourceDeliveredSpanSchema,
  SourceEvidenceTargetSchema,
  stableCanonicalStringify
} from "../recall/conditional-field/product-identity.js";
import { SourceLookupReasonsSchema } from "../recall/recall-candidate.js";
import {
  SourceDisclosedTimeSchema,
  SourceDisclosurePageSlotSchema
} from "../recall/source-disclosure.js";
import {
  BOUNDED_DEFAULT_ARRAY_MAX,
  NonEmptyStringSchema,
  NonNegativeIntSchema
} from "../shared/schema-primitives.js";
import {
  RecallLabelSchema,
  SoulActiveConstraintSchema,
  SoulMemorySearchDegradationReasonSchema,
  SourceOpenTargetSchema,
  validateRecallPageDisclosures,
  type MemorySearchPageResultWire,
  type SoulMemorySearchResponseWire,
  type SourceOpenTarget
} from "./mcp-memory-search-types.js";

export const CompactByteSpanSchema = z
  .object({
    start_byte: z.number().int().nonnegative(),
    end_byte: z.number().int().positive()
  })
  .strict()
  .refine(value => value.end_byte > value.start_byte, {
    message: "byte span must satisfy end_byte > start_byte"
  })
  .readonly();

export const CompactMemoryEntryTargetSchema = z
  .object({
    kind: z.literal("memory_entry"),
    object_id: ConditionalFieldIdSchema,
    source_revision: ConditionalFieldIdSchema
  })
  .strict()
  .readonly();

const CompactSourceEvidenceTargetSchema = SourceEvidenceTargetSchema.unwrap()
  .omit({ workspace_id: true })
  .strict()
  .readonly();

const CompactProductTargetSchema = z.discriminatedUnion("kind", [
  CompactMemoryEntryTargetSchema,
  CompactSourceEvidenceTargetSchema
]);

const CompactProductStateKeySchema = z
  .object({
    schema_version: SchemaVersionSchema,
    target: CompactProductTargetSchema,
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

export const CompactProductUpdateSchema = ProductUpdateSchema.unwrap()
  .extend({ product: CompactProductStateKeySchema })
  .strict()
  .readonly();
export type CompactProductUpdate = z.infer<typeof CompactProductUpdateSchema>;

const CompactSourceLookupReasonSchema = SourceLookupReasonsSchema.unwrap().element.unwrap()
  .extend({ source_target: CompactSourceEvidenceTargetSchema })
  .strict()
  .readonly();

const CompactSourceLookupReasonsSchema = z
  .array(CompactSourceLookupReasonSchema)
  .max(8)
  .readonly();

export const CompactMemorySearchResultSchema = z
  .object({
    rank: z.number().int().positive(),
    label: RecallLabelSchema.optional(),
    object_kind: NonEmptyStringSchema,
    object_id: NonEmptyStringSchema.optional(),
    text: NonEmptyStringSchema,
    payload_available: z.boolean().optional(),
    source_target: SourceOpenTargetSchema.optional(),
    span: SourceDeliveredSpanSchema.optional(),
    target: CompactMemoryEntryTargetSchema.optional(),
    source_time: SourceDisclosedTimeSchema.optional(),
    source_disclosure: SourceDisclosurePageSlotSchema.optional(),
    semantic_dependencies: HostDependencyExposureSchema.optional(),
    pending_incomplete: z.boolean().optional(),
    staged_warnings: StagedWarningArraySchema.optional(),
    source_lookup_reasons: CompactSourceLookupReasonsSchema.optional(),
    evidence_pointers: z.array(NonEmptyStringSchema).min(1).readonly().optional(),
    match: CompactByteSpanSchema.optional(),
    support: CompactByteSpanSchema.optional()
  })
  .strict()
  .superRefine((value, context) => {
    validateCompactResultShape(value, context);
  })
  .readonly();

export const CompactRecallMemberIndexLineSchema = z
  .object({
    label: RecallLabelSchema,
    root_id: NonEmptyStringSchema.optional(),
    date: z.string().max(64).nullable(),
    line: z.string().max(4096),
    producer: z.enum(["source-statements-v1", "first-message"]),
    statement_ids: z.array(NonEmptyStringSchema).max(64).readonly().optional(),
    in_pool: z.boolean(),
    source_target: SourceOpenTargetSchema.optional()
  })
  .strict()
  .superRefine((value, context) => {
    if (value.source_target !== undefined && value.root_id === value.source_target.root_id) {
      context.addIssue({
        code: "custom",
        path: ["root_id"],
        message: "compact member_index line omits redundant root_id matching source_target.root_id"
      });
    }
  })
  .readonly();

export const SoulMemorySearchCompactResponseSchema = z
  .object({
    response_view: z.literal("compact"),
    delivery_id: NonEmptyStringSchema,
    protocol_version: NonNegativeIntSchema.min(1).optional(),
    active_constraints: z.array(SoulActiveConstraintSchema).readonly().optional(),
    active_constraints_count: NonNegativeIntSchema.nullable().optional(),
    active_constraints_completeness: z.enum(["complete", "incomplete"]).optional(),
    total_count: NonNegativeIntSchema,
    degradation_reason: SoulMemorySearchDegradationReasonSchema.nullable().optional(),
    order_status: OrderStatusSchema.optional(),
    page_purpose: PagePurposeSchema.optional(),
    product_updates: z.array(CompactProductUpdateSchema).max(BOUNDED_DEFAULT_ARRAY_MAX).readonly().optional(),
    as_of: NonEmptyStringSchema.optional(),
    completeness: CompletenessReportSchema.optional(),
    continuation: ContinuationSchema.nullable().optional(),
    disclosure_codec: z.enum(["literal", "page_delta"]).optional(),
    results: z.array(CompactMemorySearchResultSchema).readonly(),
    member_index: z.array(CompactRecallMemberIndexLineSchema).max(128).readonly().optional(),
    task_delivery_receipt: TaskDeliveryReceiptSchema.optional()
  })
  .strict()
  .superRefine((response, context) => {
    validateCompactPageDisclosures(response, context);
    validateUniqueCompactLabels(response, context);
  })
  .readonly();

export type CompactByteSpan = z.infer<typeof CompactByteSpanSchema>;
export type CompactMemoryEntryTarget = z.infer<typeof CompactMemoryEntryTargetSchema>;
export type CompactMemorySearchResult = z.infer<typeof CompactMemorySearchResultSchema>;
export type CompactRecallMemberIndexLine = z.infer<typeof CompactRecallMemberIndexLineSchema>;
export type SoulMemorySearchCompactResponse = z.infer<typeof SoulMemorySearchCompactResponseSchema>;

type CompactRecallAddressMode = "label" | "source_target";

/** Lossless reading projection of a full `soul.recall` wire response. Never mutates `wire`. */
export function projectCompactRecallResponse(
  wire: SoulMemorySearchResponseWire,
  options?: Readonly<{ readonly address_mode?: CompactRecallAddressMode }>,
  beforeValidation?: (projection: unknown) => void
): SoulMemorySearchCompactResponse {
  const addressMode = options?.address_mode ?? "label";
  const projection = buildCompactRecallProjection(wire, addressMode);
  beforeValidation?.(projection);
  return SoulMemorySearchCompactResponseSchema.parse(projection);
}

function buildCompactRecallProjection(wire: SoulMemorySearchResponseWire, addressMode: CompactRecallAddressMode) {
  const asOf = wire.index?.as_of ?? wire.results[0]?.time_state;
  const disclosureCodec = wire.index?.representation.disclosure_codec;
  const aligned = alignedRecallIndexEntries(wire);
  const indexLookup = aligned === undefined ? buildIndexEntryLookup(wire.index?.entries) : undefined;
  return {
    response_view: "compact",
    delivery_id: wire.delivery_id,
    ...(wire.protocol_version === undefined ? {} : { protocol_version: wire.protocol_version }),
    ...(wire.active_constraints === undefined ? {} : { active_constraints: wire.active_constraints }),
    ...(wire.active_constraints_count === undefined ? {} : { active_constraints_count: wire.active_constraints_count }),
    ...(wire.active_constraints_completeness === undefined
      ? {} : { active_constraints_completeness: wire.active_constraints_completeness }),
    total_count: wire.total_count,
    ...(wire.degradation_reason === undefined ? {} : { degradation_reason: wire.degradation_reason }),
    ...(wire.order_status === undefined ? {} : { order_status: wire.order_status }),
    ...(wire.page_purpose === undefined ? {} : { page_purpose: wire.page_purpose }),
    ...(wire.product_updates === undefined ? {} : {
      product_updates: wire.product_updates.map(projectCompactProductUpdate)
    }),
    ...(asOf === undefined ? {} : { as_of: asOf }),
    ...(wire.index === undefined ? {} : {
      completeness: wire.index.completeness,
      continuation: wire.index.continuation,
      ...(disclosureCodec === undefined ? {} : { disclosure_codec: disclosureCodec })
    }),
    results: wire.results.map((row, offset) =>
      projectCompactResult(row, indexLookup === undefined ? aligned?.[offset] : consumeMatchingIndexEntry(row, indexLookup),
        offset + 1, addressMode)),
    ...(wire.member_index === undefined ? {} : {
      member_index: wire.member_index.map((line) => projectCompactMemberLine(line, addressMode))
    }),
    ...(wire.task_delivery_receipt === undefined ? {} : { task_delivery_receipt: wire.task_delivery_receipt })
  };
}

/** Rows produced in membership order can use the verified prefix directly.
 * An independently decoded or reordered wire still goes through matching. */
export function alignedRecallIndexEntries(wire: SoulMemorySearchResponseWire): readonly IndexEntry[] | undefined {
  const entries = wire.index?.entries;
  if (entries === undefined || entries.length < wire.results.length) return undefined;
  return wire.results.every((row, offset) => {
    const entry = entries[offset]!;
    return entryMatchesRowQualifiers(row, entry) && sameRecallProjectionData(row.target, entry.target);
  }) ? entries : undefined;
}

function compactIndexLookupKey(target: RecallTargetRef): string {
  return stableCanonicalStringify(target);
}

export function buildIndexEntryLookup(entries: readonly IndexEntry[] | undefined): Map<string, IndexEntry[]> {
  const queues = new Map<string, IndexEntry[]>();
  if (entries === undefined) return queues;
  for (const entry of entries) {
    const key = compactIndexLookupKey(entry.target);
    const queue = queues.get(key);
    if (queue === undefined) queues.set(key, [entry]);
    else queue.push(entry);
  }
  return queues;
}

function entryMatchesRowQualifiers(row: MemorySearchPageResultWire, entry: IndexEntry): boolean {
  if (row.target.kind === "memory_entry" && entry.target.kind === "memory_entry"
    && row.target.source_revision !== entry.target.source_revision) {
    return false;
  }
  if (row.hypothesis_id !== undefined && row.hypothesis_id !== entry.hypothesis_id) return false;
  if (row.output_binding !== undefined && row.output_binding !== entry.output_binding) return false;
  if (row.program_state !== undefined && entry.program_state !== undefined && row.program_state !== entry.program_state) {
    return false;
  }
  if (row.time_state !== undefined && entry.time_state !== undefined && row.time_state !== entry.time_state) {
    return false;
  }
  return true;
}

export function consumeMatchingIndexEntry(
  row: MemorySearchPageResultWire,
  lookup: Map<string, IndexEntry[]>
): IndexEntry | undefined {
  const queue = lookup.get(compactIndexLookupKey(row.target));
  if (queue === undefined || queue.length === 0) return undefined;
  const matchedIdx = queue.findIndex((entry) => entryMatchesRowQualifiers(row, entry));
  if (matchedIdx < 0) return undefined;
  return queue.splice(matchedIdx, 1)[0];
}

function projectCompactResult(
  row: MemorySearchPageResultWire,
  indexEntry: IndexEntry | undefined,
  rank: number,
  addressMode: CompactRecallAddressMode
): CompactMemorySearchResult {
  const isSource = row.target.kind === "source_evidence";
  const match = indexEntry?.navigation?.location;
  const support = indexEntry?.navigation?.evidence_variant?.support_span;
  return {
    rank,
    ...(isSource && addressMode === "label" ? { label: `R${String(rank).padStart(2, "0")}` } : {}),
    object_kind: row.object_kind,
    ...(isSource || row.object_id === undefined ? {} : { object_id: row.object_id }),
    text: row.content_preview,
    ...(row.payload_available === undefined ? {} : { payload_available: row.payload_available }),
    ...(row.target.kind === "source_evidence"
      ? {
          ...(addressMode === "source_target" ? { source_target: toCompactSourceTarget(row.target) } : {}),
          ...(row.target.span === undefined ? {} : { span: row.target.span })
        }
      : {
          target: {
            kind: row.target.kind,
            object_id: row.target.object_id,
            source_revision: row.target.source_revision
          }
        }),
    ...(row.source_time === undefined ? {} : { source_time: row.source_time }),
    ...(row.source_disclosure === undefined ? {} : { source_disclosure: row.source_disclosure }),
    ...(row.semantic_dependencies === undefined ? {} : { semantic_dependencies: row.semantic_dependencies }),
    ...(row.pending_incomplete === undefined ? {} : { pending_incomplete: row.pending_incomplete }),
    ...(row.staged_warnings === undefined || row.staged_warnings.length === 0
      ? {} : { staged_warnings: row.staged_warnings }),
    ...(row.source_lookup_reasons === undefined ? {} : {
      source_lookup_reasons: row.source_lookup_reasons.map(projectCompactSourceLookupReason)
    }),
    ...(row.evidence_pointers.length === 0 ? {} : { evidence_pointers: row.evidence_pointers }),
    ...(match === undefined ? {} : { match }),
    ...(support === undefined ? {} : { support })
  };
}

function projectCompactMemberLine(
  line: NonNullable<SoulMemorySearchResponseWire["member_index"]>[number],
  addressMode: CompactRecallAddressMode
): CompactRecallMemberIndexLine {
  const sourceTarget = line.source_target === undefined ? undefined : toCompactSourceTarget(line.source_target);
  if (addressMode === "label") {
    return {
      label: line.label,
      ...(sourceTarget === undefined ? { root_id: line.root_id } : {}),
      date: line.date,
      line: line.line,
      producer: line.producer,
      ...(line.statement_ids === undefined ? {} : { statement_ids: line.statement_ids }),
      in_pool: line.in_pool
    };
  }
  return {
    label: line.label,
    ...(sourceTarget !== undefined && sourceTarget.root_id === line.root_id ? {} : { root_id: line.root_id }),
    date: line.date,
    line: line.line,
    producer: line.producer,
    ...(line.statement_ids === undefined ? {} : { statement_ids: line.statement_ids }),
    in_pool: line.in_pool,
    ...(sourceTarget === undefined ? {} : { source_target: sourceTarget })
  };
}

export function toCompactSourceTarget(target: Readonly<{
  root_kind: SourceOpenTarget["root_kind"];
  root_id: string;
  source_version: string;
  content_digest: string;
  evidence_object_id?: string | null;
}>): SourceOpenTarget {
  return {
    root_kind: target.root_kind,
    root_id: target.root_id,
    source_version: target.source_version,
    content_digest: target.content_digest,
    ...(target.evidence_object_id == null ? {} : { evidence_object_id: target.evidence_object_id })
  };
}

function projectCompactSourceEvidenceTarget(
  target: Extract<RecallTargetRef, { readonly kind: "source_evidence" }>
): z.infer<typeof CompactSourceEvidenceTargetSchema> {
  return {
    kind: target.kind,
    root_kind: target.root_kind,
    root_id: target.root_id,
    source_version: target.source_version,
    content_digest: target.content_digest,
    evidence_object_id: target.evidence_object_id,
    ...(target.span === undefined ? {} : { span: target.span })
  };
}

function projectCompactProductTarget(
  target: RecallTargetRef
): z.infer<typeof CompactProductTargetSchema> {
  if (target.kind === "memory_entry") {
    return {
      kind: target.kind,
      object_id: target.object_id,
      source_revision: target.source_revision
    };
  }
  return projectCompactSourceEvidenceTarget(target);
}

function projectCompactProductUpdate(
  update: NonNullable<SoulMemorySearchResponseWire["product_updates"]>[number]
): z.infer<typeof CompactProductUpdateSchema> {
  return {
    ...update,
    product: {
      ...update.product,
      target: projectCompactProductTarget(update.product.target)
    }
  };
}

function projectCompactSourceLookupReason(
  reason: NonNullable<MemorySearchPageResultWire["source_lookup_reasons"]>[number]
): z.infer<typeof CompactSourceLookupReasonSchema> {
  return {
    ...reason,
    source_target: projectCompactSourceEvidenceTarget(reason.source_target)
  };
}

function isCompactSourceResult(
  value: Readonly<{ object_kind: string; source_target?: SourceOpenTarget; label?: string }>
): boolean {
  if (value.source_target !== undefined) return true;
  return value.label !== undefined
    && (value.object_kind === "source_evidence" || value.object_kind === SOURCE_SEMANTIC_PROOF_OBJECT_KIND);
}

function validateCompactResultShape(
  value: Readonly<{
    label?: string;
    object_kind: string;
    source_target?: SourceOpenTarget;
    target?: CompactMemoryEntryTarget;
    object_id?: string;
    source_disclosure?: z.infer<typeof SourceDisclosurePageSlotSchema>;
    span?: z.infer<typeof SourceDeliveredSpanSchema>;
    staged_warnings?: z.infer<typeof StagedWarningArraySchema>;
  }>,
  context: z.RefinementCtx
): void {
  const isSource = isCompactSourceResult(value);
  const addIssue = (path: [string], message: string) => context.addIssue({ code: "custom", path, message });
  if (value.label !== undefined && value.source_target !== undefined) {
    addIssue(["source_target"], "compact source result cannot carry both label and source_target");
  }
  if (value.label !== undefined && !isSource) {
    addIssue(["label"], "compact label requires object_kind source_evidence or semantic_proof");
  }
  if (isSource && value.target !== undefined) addIssue(["target"], "compact source result cannot carry target");
  if (!isSource && value.target === undefined) addIssue(["target"], "compact result requires source_target, label, or target");
  if (isSource && value.object_id !== undefined) addIssue(["object_id"], "compact source result omits object_id");
  if (isSource && value.object_kind !== "source_evidence" && value.object_kind !== SOURCE_SEMANTIC_PROOF_OBJECT_KIND) {
    addIssue(["object_kind"], "source_evidence target requires object_kind source_evidence or semantic_proof");
  }
  if (isSource && value.source_disclosure === undefined) addIssue(["source_disclosure"], "source result requires disclosure");
  if (!isSource && value.object_id === undefined) addIssue(["object_id"], "compact non-source result requires object_id");
  if (!isSource && value.target !== undefined && value.object_id !== value.target.object_id) {
    addIssue(["object_id"], "memory_entry object_id must match target.object_id");
  }
  if (!isSource && value.target !== undefined && value.object_kind !== "memory_entry") {
    addIssue(["object_kind"], "memory_entry target requires object_kind memory_entry");
  }
  if (!isSource && value.span !== undefined) addIssue(["span"], "compact non-source result omits span");
  if (value.staged_warnings !== undefined && value.staged_warnings.length === 0) {
    addIssue(["staged_warnings"], "compact result omits empty staged_warnings");
  }
}

function validateCompactPageDisclosures(
  response: Readonly<{
    disclosure_codec?: "literal" | "page_delta";
    results: readonly {
      source_disclosure?: z.infer<typeof SourceDisclosurePageSlotSchema>;
      source_time?: z.infer<typeof SourceDisclosedTimeSchema>;
      source_target?: SourceOpenTarget;
      label?: string;
      object_kind: string;
    }[];
  }>,
  context: z.RefinementCtx
): void {
  validateRecallPageDisclosures({
    deltaAllowed: response.disclosure_codec === undefined || response.disclosure_codec === "page_delta",
    deltaRequiredMessage: "source disclosure delta requires disclosure_codec === 'page_delta'",
    results: response.results.map((row) => ({
      source_disclosure: row.source_disclosure,
      source_time: row.source_time,
      object_kind: row.object_kind,
      isSource: isCompactSourceResult(row)
    }))
  }, context);
}

function validateUniqueCompactLabels(
  response: Readonly<{
    results: readonly { readonly label?: string }[];
    member_index?: readonly { readonly label: string }[];
  }>,
  context: z.RefinementCtx
): void {
  const seen = new Set<string>();
  for (let index = 0; index < response.results.length; index++) {
    const label = response.results[index]?.label;
    if (label === undefined) continue;
    if (seen.has(label)) {
      context.addIssue({
        code: "custom",
        path: ["results", index, "label"],
        message: `duplicate compact label ${label}`
      });
    } else {
      seen.add(label);
    }
  }
  const members = response.member_index ?? [];
  for (let index = 0; index < members.length; index++) {
    const label = members[index]!.label;
    if (seen.has(label)) {
      context.addIssue({
        code: "custom",
        path: ["member_index", index, "label"],
        message: `duplicate compact label ${label}`
      });
    } else {
      seen.add(label);
    }
  }
}
