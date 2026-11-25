import { z } from "zod";
import {
  BOUNDED_DEFAULT_ARRAY_MAX,
  BoundedLabelSchema,
  IsoDatetimeStringSchema
} from "../../shared/schema-primitives.js";
import { RelationValiditySchema } from "../../relations/relation-assertion.js";
import { InterpretationPremiseValiditySchema } from "./interpretation-coordinate.js";
import {
  ConditionalFieldIdSchema,
  MilligradeSchema,
  SchemaVersionSchema,
  Sha256DigestSchema,
  SnapshotIdSchema
} from "./common.js";
import { FieldActivationSchema } from "./measurement.js";
import { ProductStateKeySchema, sameSourceEvidenceRoot } from "./product-identity.js";

export {
  CANONICAL_PRODUCT_IDENTITY_VERSION,
  MemoryEntryTargetSchema,
  ProductStateKeySchema,
  RecallTargetKindSchema,
  RecallTargetRefSchema,
  SourceDeliveredSpanSchema,
  SourceEvidenceRootKindSchema,
  SourceEvidenceTargetSchema,
  SourceRetainedExtentSchema,
  canonicalProductIdentity,
  memoryProductStateKey,
  memoryRecallTarget,
  productMemoryObjectId,
  productSubjectId,
  recallTargetWorkspaceId,
  retargetMemoryProduct,
  sameRecallTarget,
  sameSourceEvidenceRoot,
  sharedProductIdentity,
  sourceEvidenceRootKey,
  sourceEvidenceRootTarget,
  sourceProductStateKey,
  sourceRecallTarget,
  stableCanonicalStringify,
  type MemoryEntryTarget,
  type MemoryProductStateInput,
  type ProductStateKey,
  type RecallTargetKind,
  type RecallTargetRef,
  type SourceDeliveredSpan,
  type SourceEvidenceRootKind,
  type SourceEvidenceTarget,
  type SourceProductStateInput,
  type SourceRetainedExtent
} from "./product-identity.js";

export const TransitionSchema = z
  .object({
    schema_version: SchemaVersionSchema,
    from: ProductStateKeySchema,
    to: ProductStateKeySchema,
    relation_kind: BoundedLabelSchema,
    instance_id: ConditionalFieldIdSchema.optional(),
    revision_id: ConditionalFieldIdSchema.optional(),
    transfer_id: ConditionalFieldIdSchema.optional(),
    transfer_version: ConditionalFieldIdSchema.optional(),
    strength_milligrades: MilligradeSchema,
    validity: z.union([RelationValiditySchema, InterpretationPremiseValiditySchema,
      z.object({ kind: z.literal("query_snapshot"), as_of: IsoDatetimeStringSchema }).strict()]),
    applicable: z.boolean(),
    cap_contract_id: Sha256DigestSchema.optional()
  })
  .strict()
  .superRefine((transition, context) => {
    const from = transition.from.interpretation_node;
    const to = transition.to.interpretation_node;
    if (transition.validity.kind === "interpretation") {
      const valid = transition.validity;
      if (from === undefined || to === undefined || from.packet_id !== valid.packet_id || to.packet_id !== valid.packet_id ||
          from.hypothesis_id !== valid.hypothesis_id || to.hypothesis_id !== valid.hypothesis_id ||
          transition.from.target.kind !== "source_evidence" || transition.to.target.kind !== "source_evidence" ||
          !sameSourceEvidenceRoot(transition.from.target, transition.to.target)) {
        context.addIssue({ code: "custom", message: "interpretation transition must remain inside one source-bound hypothesis" });
      }
    } else if (from !== undefined || to !== undefined) {
      context.addIssue({ code: "custom", message: "interpretation nodes cannot carry world relation validity" });
    }
  })
  .readonly();

export const SeedActivationSchema = z
  .object({
    schema_version: SchemaVersionSchema,
    state: ProductStateKeySchema,
    milligrades: MilligradeSchema,
    cap_contract_id: Sha256DigestSchema.optional()
  })
  .strict()
  .readonly();

export const FieldValueSchema = z
  .object({
    schema_version: SchemaVersionSchema,
    state: ProductStateKeySchema,
    milligrades: MilligradeSchema.optional(),
    accepting: z.boolean(),
    low_milligrades: MilligradeSchema.optional(),
    high_milligrades: MilligradeSchema.optional(),
    activation: FieldActivationSchema.optional(),
    cap_contract_id: Sha256DigestSchema.optional()
  })
  .strict()
  .superRefine((value, context) => {
    if (value.activation?.kind === "incomparable") {
      if (value.milligrades !== undefined || value.low_milligrades !== undefined || value.high_milligrades !== undefined
        || value.cap_contract_id !== undefined) context.addIssue({ code: "custom", message: "incomparable activation has no common scalar or contract" });
      return;
    }
    if (value.activation?.kind === "unreachable") {
      if (value.milligrades !== undefined) {
        context.addIssue({
          code: "custom",
          path: ["milligrades"],
          message: "unreachable activation omits milligrades"
        });
      }
      return;
    }
    const milligrades = value.activation?.kind === "reachable"
      ? value.activation.milligrades
      : value.milligrades;
    if (milligrades === undefined) {
      context.addIssue({
        code: "custom",
        path: ["milligrades"],
        message: "reachable field value requires milligrades"
      });
    }
  })
  .readonly();

export const FacetVectorSchema = z
  .object({
    schema_version: SchemaVersionSchema,
    path_id: ConditionalFieldIdSchema,
    obligations: z.array(z.object({ obligation_id: ConditionalFieldIdSchema, domain_id: ConditionalFieldIdSchema }).strict())
      .min(1).max(BOUNDED_DEFAULT_ARRAY_MAX).readonly().optional(),
    coordinates: z.array(MilligradeSchema).min(1).max(BOUNDED_DEFAULT_ARRAY_MAX).readonly()
  })
  .strict()
  .superRefine((row, context) => {
    if (row.obligations !== undefined && row.obligations.length !== row.coordinates.length) context.addIssue({
      code: "custom", path: ["obligations"], message: "Every coordinate requires one named obligation and domain" });
  })
  .readonly();

export const FieldSnapshotSchema = z
  .object({
    schema_version: SchemaVersionSchema,
    snapshot_id: SnapshotIdSchema,
    query_id: ConditionalFieldIdSchema,
    // Summary of represented activations; this is not a solver-completion seal.
    has_incomparable_activations: z.boolean().optional(),
    seeds: z.array(SeedActivationSchema).max(BOUNDED_DEFAULT_ARRAY_MAX).readonly(),
    values: z.array(FieldValueSchema).max(BOUNDED_DEFAULT_ARRAY_MAX).readonly(),
    retained_transitions: z.array(TransitionSchema).max(BOUNDED_DEFAULT_ARRAY_MAX).readonly(),
    facets: z.array(FacetVectorSchema).max(BOUNDED_DEFAULT_ARRAY_MAX).readonly()
  })
  .strict()
  .readonly();

export type Transition = z.infer<typeof TransitionSchema>;
export type SeedActivation = z.infer<typeof SeedActivationSchema>;
export type FieldValue = z.infer<typeof FieldValueSchema>;
export type FacetVector = z.infer<typeof FacetVectorSchema>;
export type FieldSnapshot = z.infer<typeof FieldSnapshotSchema>;
