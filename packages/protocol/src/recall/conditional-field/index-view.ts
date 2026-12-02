import { z } from "zod";
import { HostSourceDependencySchema } from "../../conversation/host-source-dependency.js";
import { RecallNavigationWitnessSchema } from "./navigation.js";
import { InterpretationNodeCoordinateSchema } from "./interpretation-coordinate.js";
import {
  BOUNDED_DEFAULT_ARRAY_MAX,
  BoundedString,
  IsoDatetimeStringSchema,
  NonNegativeIntSchema
} from "../../shared/schema-primitives.js";
import {
  CONDITIONAL_FIELD_SCHEMA_VERSION,
  ConditionalFieldIdSchema,
  MilligradeSchema,
  SchemaVersionSchema,
  SnapshotIdSchema
} from "./common.js";
import {
  AssociationCapContractSchema,
  ClaimDemandSchema,
  EnumerationPolicySchema,
  ResultKindViewSchema
} from "./query.js";
import { ResidualSemanticEffectSchema } from "./observer.js";
import {
  memoryProductStateKey,
  productMemoryObjectId,
  ProductStateKeySchema,
  RecallTargetKindSchema,
  RecallTargetRefSchema,
  sharedProductIdentity,
  sourceEvidenceRootTarget,
  sourceProductStateKey,
  stableCanonicalStringify,
  type ProductStateKey,
  type RecallTargetRef,
  type SourceEvidenceRootKind
} from "./product-identity.js";
import { ClaimStateSchema, DerivationSchema, PropositionSchema } from "./support.js";

export const IndexRoleSchema = z.enum(["requested", "associated", "routing_only"]);
export const OrderStatusSchema = z.enum(["open", "certified_prefix", "complete", "partial"]);
export const PagePurposeSchema = z.enum(["membership", "payload", "update", "retry"]);
export const ProductUpdateKindSchema = z.enum(["proof", "claim", "payload", "retraction"]);
/** Cumulative delivered products retained per continuation, not page width. */
export const EMITTED_REVISIONS_MAX = 4096;

export const IndexEntrySchema = z
  .object({
    schema_version: SchemaVersionSchema,
    target: RecallTargetRefSchema,
    object_id: ConditionalFieldIdSchema.optional(),
    interpretation_node: InterpretationNodeCoordinateSchema.optional(),
    hypothesis_id: ConditionalFieldIdSchema,
    output_binding: ConditionalFieldIdSchema,
    role: IndexRoleSchema,
    navigation: RecallNavigationWitnessSchema.optional(),
    association_milligrades: MilligradeSchema,
    guaranteed_milligrades: MilligradeSchema.optional(),
    claim: ClaimStateSchema,
    claim_proposition_id: ConditionalFieldIdSchema.optional(),
    claim_proposition: PropositionSchema.optional(),
    explanation_ids: z.array(ConditionalFieldIdSchema).max(BOUNDED_DEFAULT_ARRAY_MAX).readonly(),
    program_state: ConditionalFieldIdSchema.optional(),
    time_state: ConditionalFieldIdSchema.optional()
  })
  .strict()
  .superRefine((entry, context) => {
    if (entry.interpretation_node !== undefined && (entry.target.kind !== "source_evidence" ||
        entry.interpretation_node.hypothesis_id !== entry.hypothesis_id || entry.claim !== "unknown" ||
        entry.claim_proposition !== undefined || entry.claim_proposition_id !== undefined)) {
      context.addIssue({ code: "custom", message: "interpretation result requires source hypothesis and cannot assert a world claim" });
    }
    if (entry.target.kind === "memory_entry") {
      if (entry.object_id !== entry.target.object_id) {
        context.addIssue({
          code: "custom",
          path: ["object_id"],
          message: "memory_entry object_id must match target.object_id"
        });
      }
      return;
    }
    if (entry.object_id !== undefined) {
      context.addIssue({
        code: "custom",
        path: ["object_id"],
        message: "source_evidence must not fill object_id"
      });
    }
  })
  .readonly();

export const CompletenessStatusSchema = z.enum([
  "complete",
  "partial",
  "open",
  "unavailable",
  "resource_rejected",
  "interrupted",
  "exhausted_empty",
  "invalidated",
  "cancelled",
  "unknown",
  "not_applicable",
  "omitted"
]);

export const CompletenessReportSchema = z
  .object({
    schema_version: SchemaVersionSchema,
    logical_index: CompletenessStatusSchema,
    observed_coverage: CompletenessStatusSchema,
    interpretation_coverage: CompletenessStatusSchema.optional(),
    transport: CompletenessStatusSchema,
    payload: CompletenessStatusSchema,
    representation: CompletenessStatusSchema,
    claim_coverage: CompletenessStatusSchema.optional(),
    explanation_coverage: CompletenessStatusSchema.optional(),
    order_coverage: CompletenessStatusSchema.optional(),
    pending_computation: CompletenessStatusSchema.optional(),
    certificate_id: ConditionalFieldIdSchema.optional()
  })
  .strict()
  .readonly();

export const ClosureComparisonSchema = z.enum(["gt", "gte", "lt", "lte"]);
export const ClosureCoveragePremiseSchema = z.enum([
  "required_regions_irrelevant",
  "upper_excludes_predicate",
  "alternate_source_path"
]);

export const ClosureCertificateSchema = z
  .object({
    schema_version: SchemaVersionSchema,
    certificate_id: ConditionalFieldIdSchema,
    query_id: ConditionalFieldIdSchema,
    predicate_id: ConditionalFieldIdSchema,
    operator_id: ConditionalFieldIdSchema,
    domain_id: ConditionalFieldIdSchema,
    coverage_premise: ClosureCoveragePremiseSchema,
    closed_effects: z.array(ResidualSemanticEffectSchema).max(BOUNDED_DEFAULT_ARRAY_MAX).readonly(),
    comparison: ClosureComparisonSchema.optional(),
    threshold_milligrades: MilligradeSchema.optional(),
    uses_raw_predicate: z.boolean().optional(),
    program_id: ConditionalFieldIdSchema.optional(),
    result_kind_view: ResultKindViewSchema.optional(),
    target_kinds: z.array(RecallTargetKindSchema).max(BOUNDED_DEFAULT_ARRAY_MAX).readonly().optional(),
    source_domains: z.array(ConditionalFieldIdSchema).max(BOUNDED_DEFAULT_ARRAY_MAX).readonly().optional(),
    hypothesis_id: ConditionalFieldIdSchema.optional(),
    binding: ConditionalFieldIdSchema.optional(),
    includes_source_only: z.boolean().optional(),
    closed_obligations: z
      .array(z.enum(["membership", "claim", "order"]))
      .max(BOUNDED_DEFAULT_ARRAY_MAX)
      .readonly()
      .optional()
  })
  .strict()
  .readonly();

export const ContinuationSchema = z
  .object({
    schema_version: SchemaVersionSchema,
    continuation_id: ConditionalFieldIdSchema,
    query_id: ConditionalFieldIdSchema,
    snapshot_id: SnapshotIdSchema,
    result_version: ConditionalFieldIdSchema,
    expires_at: IsoDatetimeStringSchema,
    cursor: ConditionalFieldIdSchema,
    interpretation_id: ConditionalFieldIdSchema.optional(),
    interpretation_clock: IsoDatetimeStringSchema.optional(),
    enumeration_policy: EnumerationPolicySchema.optional(),
    result_kind_view: ResultKindViewSchema.optional(),
    authorized_scopes: z.array(ConditionalFieldIdSchema).max(BOUNDED_DEFAULT_ARRAY_MAX).readonly().nullable().optional(),
    emitted_revisions: z.record(BoundedString(4096), ConditionalFieldIdSchema).superRefine((value, context) => {
      if (Object.keys(value).length > EMITTED_REVISIONS_MAX) {
        context.addIssue({
          code: "custom",
          message: `emitted_revisions must have at most ${String(EMITTED_REVISIONS_MAX)} entries`
        });
      }
    }).optional(),
    cap_contracts: z.array(AssociationCapContractSchema).max(BOUNDED_DEFAULT_ARRAY_MAX).readonly().optional(),
    claim_demands: z.array(ClaimDemandSchema).max(BOUNDED_DEFAULT_ARRAY_MAX).readonly().optional(),
    protocol_version: NonNegativeIntSchema.min(1).optional(),
    supported_result_kinds: z.array(RecallTargetKindSchema).max(BOUNDED_DEFAULT_ARRAY_MAX).readonly().optional(),
    capability: ConditionalFieldIdSchema.optional()
  })
  .strict()
  .readonly();

export const RepresentationDecisionSchema = z
  .object({
    schema_version: SchemaVersionSchema,
    policy: z.literal("construct_index_then_page_then_payload"),
    page_budget: NonNegativeIntSchema,
    identity_tie_break: z.literal("serialization"),
    disclosure_codec: z.enum(["literal", "page_delta"]).optional()
  })
  .strict()
  .readonly();

export const ProductUpdateSchema = z
  .object({
    schema_version: SchemaVersionSchema,
    product: ProductStateKeySchema,
    update_kind: ProductUpdateKindSchema,
    revision: ConditionalFieldIdSchema,
    previous_revision: ConditionalFieldIdSchema.optional()
  })
  .strict()
  .readonly();

export const payloadContinuationSharedFields = {
  schema_version: SchemaVersionSchema,
  purpose: z.literal("payload_expansion"),
  start_offset: z.number().int().nonnegative().optional(),
  end_offset: z.number().int().nonnegative().optional(),
  byte_budget: NonNegativeIntSchema.optional(),
  /** Contextual prerequisite reached from this already-delivered, version-bound source member. */
  dependency: z.object({ reference: HostSourceDependencySchema, start_offset: NonNegativeIntSchema,
    source_occurrence_id: HostSourceDependencySchema.unwrap().shape.occurrence_id })
    .strict().readonly().optional()
} as const;

export function refinePayloadContinuationRequest(
  value: Readonly<{
    readonly isSourceTarget: boolean;
    readonly start_offset?: number;
    readonly end_offset?: number;
    readonly dependency?: unknown;
  }>,
  context: z.RefinementCtx
): void {
  if (value.dependency !== undefined && (!value.isSourceTarget
    || value.start_offset !== undefined || value.end_offset !== undefined)) {
    context.addIssue({ code: "custom", message: "dependency continuation uses its own offset and a source member target" });
  }
  if (value.end_offset !== undefined && value.start_offset !== undefined
    && value.end_offset <= value.start_offset) {
    context.addIssue({
      code: "custom",
      path: ["end_offset"],
      message: "payload continuation span must be half-open and non-empty"
    });
  }
}

export const PayloadContinuationRequestSchema = z
  .object({
    schema_version: payloadContinuationSharedFields.schema_version,
    purpose: payloadContinuationSharedFields.purpose,
    target: RecallTargetRefSchema,
    start_offset: payloadContinuationSharedFields.start_offset,
    end_offset: payloadContinuationSharedFields.end_offset,
    byte_budget: payloadContinuationSharedFields.byte_budget,
    dependency: payloadContinuationSharedFields.dependency
  })
  .strict()
  .superRefine((value, context) => {
    refinePayloadContinuationRequest({
      isSourceTarget: value.target.kind === "source_evidence",
      ...(value.start_offset === undefined ? {} : { start_offset: value.start_offset }),
      ...(value.end_offset === undefined ? {} : { end_offset: value.end_offset }),
      ...(value.dependency === undefined ? {} : { dependency: value.dependency })
    }, context);
  })
  .readonly();

export const InformationIndexSchema = z
  .object({
    schema_version: SchemaVersionSchema,
    query_id: ConditionalFieldIdSchema,
    snapshot_id: SnapshotIdSchema,
    result_version: ConditionalFieldIdSchema,
    entries: z.array(IndexEntrySchema).max(BOUNDED_DEFAULT_ARRAY_MAX).readonly(),
    interpretation_id: ConditionalFieldIdSchema.optional(),
    as_of: IsoDatetimeStringSchema.optional(),
    explanations: z.array(DerivationSchema).max(BOUNDED_DEFAULT_ARRAY_MAX).readonly().optional(),
    completeness: CompletenessReportSchema,
    continuation: ContinuationSchema.nullable(),
    representation: RepresentationDecisionSchema,
    order_status: OrderStatusSchema.optional(),
    page_purpose: PagePurposeSchema.optional(),
    product_updates: z.array(ProductUpdateSchema).max(BOUNDED_DEFAULT_ARRAY_MAX).readonly().optional()
  })
  .strict()
  .readonly();

export type IndexRole = z.infer<typeof IndexRoleSchema>;
export type IndexEntry = z.infer<typeof IndexEntrySchema>;
export type CompletenessStatus = z.infer<typeof CompletenessStatusSchema>;
export type CompletenessReport = z.infer<typeof CompletenessReportSchema>;
export type ClosureComparison = z.infer<typeof ClosureComparisonSchema>;
export type ClosureCoveragePremise = z.infer<typeof ClosureCoveragePremiseSchema>;
export type ClosureCertificate = z.infer<typeof ClosureCertificateSchema>;
export type Continuation = z.infer<typeof ContinuationSchema>;
export type RepresentationDecision = z.infer<typeof RepresentationDecisionSchema>;
export type InformationIndex = z.infer<typeof InformationIndexSchema>;
export type OrderStatus = z.infer<typeof OrderStatusSchema>;
export type PagePurpose = z.infer<typeof PagePurposeSchema>;
export type ProductUpdateKind = z.infer<typeof ProductUpdateKindSchema>;
export type ProductUpdate = z.infer<typeof ProductUpdateSchema>;
export type PayloadContinuationRequest = z.infer<typeof PayloadContinuationRequestSchema>;

function indexEntryProgramState(entry: IndexEntry): string {
  return entry.program_state ?? "accepting";
}

function indexEntryTimeState(entry: IndexEntry): string {
  return entry.time_state ?? "as_of";
}

export function indexEntryCacheKey(entry: IndexEntry): string;
export function indexEntryCacheKey(entry: IndexEntry, admit: (fields: Readonly<Record<string, unknown>>) => void): string;
export function indexEntryCacheKey(entry: IndexEntry, admit?: (fields: Readonly<Record<string, unknown>>) => void): string {
  const target = entry.target.kind === "source_evidence"
    ? sourceEvidenceRootTarget(entry.target)
    : entry.target;
  const fields = {
    identity_version: "product-identity.v1",
    target,
    ...(entry.interpretation_node === undefined ? {} : { interpretation_node: entry.interpretation_node }),
    hypothesis_id: entry.hypothesis_id,
    output_binding: entry.output_binding,
    program_state: indexEntryProgramState(entry),
    time_state: indexEntryTimeState(entry)
  };
  // Array.map also supplies a numeric index to single-argument callers.
  if (typeof admit === "function") admit(fields);
  return stableCanonicalStringify(fields);
}

export function canonicalIndexEntryIdentity(entry: IndexEntry): string {
  return indexEntryCacheKey(entry);
}

export function productStateKeyFromIndexEntry(entry: IndexEntry): ProductStateKey {
  const programState = indexEntryProgramState(entry);
  const timeState = indexEntryTimeState(entry);
  if (entry.target.kind === "memory_entry") {
    return memoryProductStateKey({
      workspace_id: entry.target.workspace_id,
      object_id: entry.target.object_id,
      source_revision: entry.target.source_revision,
      program_state: programState,
      hypothesis_id: entry.hypothesis_id,
      binding_context: entry.output_binding,
      time_state: timeState
    });
  }
  return sourceProductStateKey({
    workspace_id: entry.target.workspace_id,
    root_kind: entry.target.root_kind,
    root_id: entry.target.root_id,
    source_version: entry.target.source_version,
    content_digest: entry.target.content_digest,
    evidence_object_id: entry.target.evidence_object_id,
    ...(entry.target.span === undefined ? {} : { span: entry.target.span }),
    ...(entry.interpretation_node === undefined ? {} : { interpretation_node: entry.interpretation_node }),
    program_state: programState,
    hypothesis_id: entry.hypothesis_id,
    binding_context: entry.output_binding,
    time_state: timeState
  });
}

export function indexMemoryObjectId(entry: IndexEntry): string | undefined {
  return productMemoryObjectId(productStateKeyFromIndexEntry(entry));
}

export function indexEntrySubjectId(entry: {
  readonly target: RecallTargetRef;
}): string {
  return entry.target.kind === "memory_entry" ? entry.target.object_id : entry.target.root_id;
}

/** Closed proof occupancy is not source-fallback retrieval. */
export const SOURCE_SEMANTIC_PROOF_OBJECT_KIND = "semantic_proof" as const;

export function indexEntryObjectKind(entry: {
  readonly target: RecallTargetRef;
  readonly interpretation_node?: unknown;
  readonly explanation_ids?: readonly string[];
}): "memory_entry" | "source_evidence" | typeof SOURCE_SEMANTIC_PROOF_OBJECT_KIND {
  if (entry.target.kind === "memory_entry") return "memory_entry";
  if (entry.interpretation_node !== undefined && (entry.explanation_ids?.length ?? 0) > 0) {
    return SOURCE_SEMANTIC_PROOF_OBJECT_KIND;
  }
  return "source_evidence";
}

export function memoryIndexEntry(input: Readonly<{
  readonly workspace_id: string;
  readonly object_id: string;
  readonly source_revision: string;
  readonly hypothesis_id?: string;
  readonly output_binding?: string;
  readonly role?: IndexRole;
  readonly association_milligrades: number;
  readonly claim?: z.infer<typeof ClaimStateSchema>;
  readonly explanation_ids?: readonly string[];
  readonly program_state?: string;
  readonly time_state?: string;
}>): IndexEntry {
  return IndexEntrySchema.parse({
    schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
    target: {
      kind: "memory_entry",
      workspace_id: input.workspace_id,
      object_id: input.object_id,
      source_revision: input.source_revision
    },
    object_id: input.object_id,
    hypothesis_id: input.hypothesis_id ?? "h0",
    output_binding: input.output_binding ?? "default",
    role: input.role ?? "associated",
    association_milligrades: input.association_milligrades,
    claim: input.claim ?? "unknown",
    explanation_ids: input.explanation_ids ?? [],
    ...(input.program_state === undefined ? {} : { program_state: input.program_state }),
    ...(input.time_state === undefined ? {} : { time_state: input.time_state })
  });
}

export function sourceIndexEntry(input: Readonly<{
  readonly workspace_id: string;
  readonly root_kind: SourceEvidenceRootKind;
  readonly root_id: string;
  readonly source_version: string;
  readonly content_digest: string;
  readonly evidence_object_id: string | null;
  readonly hypothesis_id?: string;
  readonly output_binding?: string;
  readonly role?: IndexRole;
  readonly association_milligrades: number;
  readonly claim?: z.infer<typeof ClaimStateSchema>;
  readonly explanation_ids?: readonly string[];
  readonly program_state?: string;
  readonly time_state?: string;
}>): IndexEntry {
  return IndexEntrySchema.parse({
    schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
    target: {
      kind: "source_evidence",
      workspace_id: input.workspace_id,
      root_kind: input.root_kind,
      root_id: input.root_id,
      source_version: input.source_version,
      content_digest: input.content_digest,
      evidence_object_id: input.evidence_object_id
    },
    hypothesis_id: input.hypothesis_id ?? "h0",
    output_binding: input.output_binding ?? "default",
    role: input.role ?? "associated",
    association_milligrades: input.association_milligrades,
    claim: input.claim ?? "unknown",
    explanation_ids: input.explanation_ids ?? [],
    ...(input.program_state === undefined ? {} : { program_state: input.program_state }),
    ...(input.time_state === undefined ? {} : { time_state: input.time_state })
  });
}

export function canonicalProductIdentityOfEntry(entry: IndexEntry): string {
  return sharedProductIdentity(productStateKeyFromIndexEntry(entry));
}

export type { RecallTargetRef };
