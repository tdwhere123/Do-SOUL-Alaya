import type { CoreError } from "@do-soul/alaya-core";
import { z } from "zod";
import { PreparedQuerySchema } from "./prepared-source-query.js";
import {
  AssociationCapContractSchema,
  AuthorizedScopesAdmissionSchema,
  ClaimDemandSchema,
  ContinuationSchema,
  EnumerationPolicySchema,
  InformationIndexSchema,
  PassageContinuitySchema,
  PassageDirectoryAttributionSchema,
  PassageFragmentSchema,
  PathRelationSchema,
  PayloadContinuationRequestSchema,
  QueryInterpretationProposalSchema,
  QueryViewSchema,
  RecallMemberIndexLineSchema,
  RecallTargetKindSchema,
  RecallTaskEvidenceContextSchema,
  RequestBudgetSchema,
  ResultKindViewSchema,
  SoulActiveConstraintSchema,
  SoulMemorySearchDegradationReasonSchema
} from "@do-soul/alaya-protocol";

import { SourceSemanticObservationRequestSchema, type SourceSemanticObservation } from "./source-semantic-observation.js";

export const RECALL_READ_WORKER_OPERATIONS = [
  "ready",
  "constraints.findActive",
  "constraints.readBounded",
  "snapshot.beginDeferred",
  "snapshot.commit",
  "snapshot.rollback",
  "conditionalField.recall",
  "conditionalField.sourceSemantics",
  "conditionalField.acknowledge",
  "conditionalField.discard",
  "close"
] as const;

export type RecallReadWorkerOperation = (typeof RECALL_READ_WORKER_OPERATIONS)[number];

export const RECALL_READ_WORKER_PROTOCOL_VERSION = 3 as const;

const RECALL_READ_WORKER_OPERATION_SET: ReadonlySet<string> = new Set(
  RECALL_READ_WORKER_OPERATIONS
);

export function isRecallReadWorkerOperation(
  value: unknown
): value is RecallReadWorkerOperation {
  return typeof value === "string" && RECALL_READ_WORKER_OPERATION_SET.has(value);
}

export const RecallReadWorkerProtocolVersionSchema = z.number().int().min(1);

export const BoundedActiveConstraintsResultSchema = z
  .object({
    constraints: z.array(SoulActiveConstraintSchema).readonly(),
    total_count: z.number().int().nullable(),
    completeness: z.enum(["complete", "incomplete"]),
    paths: z.array(PathRelationSchema).readonly(),
    temporal_uncertain: z.boolean(),
    work: z
      .object({
        native_visits: z.number(),
        bytes_read: z.number(),
        retained_bytes: z.number()
      })
      .strict()
      .readonly(),
    binding: z
      .object({
        workspace_id: z.string(),
        as_of: z.string(),
        snapshot_id: z.string(),
        authorized_scopes: AuthorizedScopesAdmissionSchema
      })
      .strict()
      .readonly()
  })
  .strict()
  .readonly();

const PassageEnrichmentFragmentSchema = PassageFragmentSchema.unwrap().extend({
  content_complete: z.boolean().optional()
})
  .strict()
  .readonly();

export const PassageEnrichmentItemSchema = z
  .object({
    open_at: z.number().int().nonnegative().optional(),
    extra_fragments: z.array(PassageEnrichmentFragmentSchema).readonly().optional()
  })
  .strict()
  .readonly();

export const PassageProjectionChoiceSchema = z
  .object({
    include_directory: z.boolean(),
    include_continuity: z.boolean(),
    include_attribution: z.boolean(),
    delivery_id: z.string().min(1).optional(),
    degradation_reason: SoulMemorySearchDegradationReasonSchema.nullable().optional()
  })
  .strict()
  .readonly();

export const ConditionalFieldRecallPortResultSchema = z
  .object({
    index: InformationIndexSchema,
    previews: z.record(z.string(), z.string()),
    source_metadata: z.record(z.string(), z.unknown()).optional(),
    issued_delivery_id: z.string().optional(),
    preparation_id: z.string().optional(),
    execution_receipt: z.unknown().optional(),
    member_index: z.array(RecallMemberIndexLineSchema).max(128).optional(),
    passage_enrichment: z.record(z.string(), PassageEnrichmentItemSchema).optional(),
    continuity_by_label: z.record(z.string(), PassageContinuitySchema).optional(),
    directory_attribution_by_label: z.record(z.string(), PassageDirectoryAttributionSchema).optional()
  })
  .strict()
  .readonly();

export const ConditionalFieldRecallWorkerPayloadSchema = z
  .object({
    workspace_id: z.string(),
    query_text: z.string(),
    prepared_query: PreparedQuerySchema.optional(),
    // Additive optional surface fields: the field keeps its own delivery default,
    // so a peer that predates them still executes this operation.
    delivery_budget: QueryViewSchema.unwrap().shape.delivery_budget.optional(),
    delivery_context: QueryViewSchema.unwrap().shape.delivery_context,
    budget: RequestBudgetSchema,
    requested_budget: RequestBudgetSchema.optional(),
    source_id: z.string().optional(),
    access_hint: z.string().optional(),
    snapshot_id: z.string(),
    interpretation_clock: z.string(),
    as_of: z.string(),
    expires_at: z.string(),
    lifetime_now: z.string().optional(),
    cancelled: z.boolean().optional(),
    since: z.string().optional(),
    until: z.string().optional(),
    time_field: z.enum(["created_at", "last_used_at"]).optional(),
    dimension_filter: z.array(z.string()).readonly().optional(),
    domain_tag_filter: z.array(z.string()).readonly().optional(),
    continuation: ContinuationSchema.nullable().optional(),
    authorized_scopes: AuthorizedScopesAdmissionSchema.optional(),
    governance: BoundedActiveConstraintsResultSchema.optional(),
    enumeration_policy: EnumerationPolicySchema.optional(),
    result_kind_view: ResultKindViewSchema.optional(),
    interpretation_proposal: QueryInterpretationProposalSchema.optional(),
    payload_continuation: PayloadContinuationRequestSchema.optional(),
    cap_contracts: z.array(AssociationCapContractSchema).readonly().optional(),
    claim_demands: z.array(ClaimDemandSchema).readonly().optional(),
    protocol_version: RecallReadWorkerProtocolVersionSchema.optional(),
    supported_result_kinds: z.array(RecallTargetKindSchema).readonly().optional(),
    supports_source_evidence: z.boolean().optional(),
    supports_product_updates: z.boolean().optional(),
    response_view: z.enum(["full", "compact", "passage"]).optional(),
    task_evidence: RecallTaskEvidenceContextSchema.optional()
  })
  .strict()
  .readonly();

export const RecallReadWorkerEnvelopeSchema = z
  .object({
    protocol_version: RecallReadWorkerProtocolVersionSchema,
    id: z.number().finite(),
    operation: z.enum(RECALL_READ_WORKER_OPERATIONS),
    payload: z.unknown(),
    observation: SourceSemanticObservationRequestSchema.optional()
  })
  .strict()
  .readonly();

export type ConditionalFieldRecallWorkerPayload = z.infer<
  typeof ConditionalFieldRecallWorkerPayloadSchema
>;

export type RecallReadWorkerRequest = z.infer<typeof RecallReadWorkerEnvelopeSchema>;

export type ConditionalFieldRecallWorkerRequest = Readonly<{
  readonly protocol_version: number;
  readonly id: number;
  readonly operation: "conditionalField.recall";
  readonly payload: ConditionalFieldRecallWorkerPayload;
}>;

export type RecallReadWorkerResponse =
  | Readonly<{ readonly id: number; readonly ok: true; readonly result: unknown; readonly observation?: SourceSemanticObservation }>
  | Readonly<{
      readonly id: number;
      readonly ok: false;
      readonly observation?: SourceSemanticObservation;
      readonly error: Readonly<{
        readonly name: string;
        readonly message: string;
        readonly stack?: string;
        readonly core?: Pick<CoreError, "code" | "subCode" | "details">;
        /** Structured measured/owner details for non-core classifications. */
        readonly details?: Readonly<Record<string, unknown>>;
      }>;
    }>;
