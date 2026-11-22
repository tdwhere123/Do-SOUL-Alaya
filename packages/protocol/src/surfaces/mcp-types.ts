import { z } from "zod";
import { EvidenceTextDisclosuresSchema, SourceDisclosureSchema } from "../recall/source-disclosure.js";
import { RecallTargetRefSchema, SourceDeliveredSpanSchema } from "../recall/conditional-field/product-identity.js";
import {
  EmitCandidateSignalResponseSchema,
  McpEmitCandidateSignalRequestSchema
} from "../signals/candidate-memory-signal.js";
import {
  BOUNDED_EVIDENCE_ARRAY_MAX,
  BoundedContentSchema,
  BoundedIdSchema,
  BoundedReasonSchema,
  IsoDatetimeStringSchema,
  NonEmptyStringSchema,
  NonNegativeIntSchema
} from "../shared/schema-primitives.js";
import {
  GraphExploreDirSchema,
  GraphNeighborSchema,
  MemoryGraphEdgeTypeSchema
} from "../memory/memory-graph.js";
import {
  SoulBatchReviewEdgeProposalsRequestSchema,
  SoulListPendingEdgeProposalsRequestSchema,
  SoulProposeEdgeRequestSchema
} from "../relations/edge-proposal.js";
import { PublicMemoryEntryMutableFieldsSchema } from "../memory/memory-entry.js";
import {
  MemoryProposalOperationSchema,
  PrivacyEraseReasonCodeSchema,
  ProposalResolutionStateSchema
} from "../governance/proposal.js";
import { SoulResolveRequestSchema } from "../governance/resolution.js";
import {
  GardenMcpWorkerRoleSchema,
  GardenListPendingTasksRequestSchema,
  GardenPendingTaskSnapshotSchema,
  GardenListPendingTasksResponseSchema,
  GardenClaimTaskRequestSchema,
  GardenClaimTaskResponseSchema,
  GardenTaskResultEnvelopeSchema,
  GardenCompleteTaskRequestSchema,
  GardenCompleteTaskResponseSchema
} from "./mcp-garden-task-types.js";
import {
  SoulContextUsageStateSchema,
  SoulContextObjectIdentitySchema,
  SoulContextUsageAnchorRoleSchema,
  SoulContextPerAnchorUsageSchema,
  SoulReportContextUsageRequestSchema,
  SoulReportContextUsageResponseSchema
} from "./mcp-context-usage-types.js";
import { HostSessionCaptureRequestSchema, HostSessionCaptureResponseSchema } from "../conversation/host-session.js";

/** soul.capture_host_session: the host-session capture contract as an MCP request/response. */
export const SoulCaptureHostSessionRequestSchema = HostSessionCaptureRequestSchema;
export const SoulCaptureHostSessionResponseSchema = HostSessionCaptureResponseSchema;
import { deriveJsonSchema } from "./mcp-json-schema.js";
import {
  SoulMemorySearchRequestSchema,
  SoulMemorySearchResponseSchema,
  SoulMemorySearchResponseWireSchema,
  SourceOpenTargetSchema
} from "./mcp-memory-search-types.js";
import { SoulInterpretationRequestSchema } from "./mcp-interpretation-types.js";

export { SoulMemorySearchResponseSchema, SoulMemorySearchResponseWireSchema };

export {
  SOUL_INTERPRETATION_TOOL_NAME,
  SoulInterpretationRequestSchema,
  SoulInterpretationResponseSchema,
  SoulInterpretationRecallDeliverySchema, SoulInterpretationFieldRecallDeliverySchema,
  SoulInterpretationPrepareSourceRequestSchema,
  SoulInterpretationProposeRequestSchema,
  SoulInterpretationInvalidateRequestSchema,
  SoulInterpretationInvalidateResponseSchema,
  SoulInterpretationPrepareQueryRequestSchema,
  SoulInterpretationReasonRequestSchema,
  SoulInterpretationPrepareSourceResponseSchema,
  SoulInterpretationProposeResponseSchema,
  SoulInterpretationPrepareQueryResponseSchema,
  SoulInterpretationReasonResponseSchema,
  type SoulInterpretationRequest,
  type SoulInterpretationResponse
} from "./mcp-interpretation-types.js";

export {
  CallerEvidenceConditionSchema,
  CallerQueryCoordinatesSchema,
  CallerQuestionTimeIntervalSchema,
  CallerQuestionTimeSchema,
  SoulMemorySearchDegradationReasonSchema,
  MemorySearchResultSchema,
  MemorySearchPageResultWireSchema,
  SoulActiveConstraintGovernanceStateSchema,
  SoulActiveConstraintSchema,
  RecallTimeFieldSchema,
  SoulRecallTokenizerHintSchema,
  SoulRecallHostContextSchema,
  SoulMemorySearchRequestSchema,
  RecallMemberIndexLineSchema,
  SourceOpenTargetSchema,
  type CallerQueryCoordinates,
  type RecallMemberIndexLine,
  type MemorySearchResult,
  type MemorySearchPageResultWire,
  type SoulActiveConstraintGovernanceState,
  type SoulActiveConstraint,
  type SoulMemorySearchDegradationReason,
  type SoulRecallTokenizerHint,
  type SoulRecallHostContext,
  type SoulMemorySearchRequest,
  type SoulMemorySearchResponseWire,
  type SoulMemorySearchResponse,
  type SourceOpenTarget
} from "./mcp-memory-search-types.js";

export {
  GARDEN_TASK_PAYLOAD_MAX_CHARS,
  GardenMcpWorkerRoleSchema,
  GardenListPendingTasksRequestSchema,
  GardenPendingTaskSnapshotSchema,
  GardenListPendingTasksResponseSchema,
  GardenClaimTaskRequestSchema,
  GardenClaimTaskResponseSchema,
  GardenTaskResultEnvelopeSchema,
  GardenCompleteTaskRequestSchema,
  GardenCompleteTaskResponseSchema
} from "./mcp-garden-task-types.js";
export {
  SoulContextUsageStateSchema,
  SoulContextUsageTrustModeSchema,
  SoulContextObjectIdentitySchema,
  SoulContextUsageAnchorRoleSchema,
  SoulContextPerAnchorUsageSchema,
  SoulContextDeliveredObjectUsageSchema,
  SoulContextUsageTurnMessageSchema,
  SoulContextUsageTurnDigestSchema,
  SoulReportContextUsageRequestSchema,
  SoulReportContextUsageResponseSchema
} from "./mcp-context-usage-types.js";

function isPlainOwnRecord(raw: unknown): raw is Record<string, unknown> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return false;
  const proto: unknown = Object.getPrototypeOf(raw);
  return proto === Object.prototype || proto === null;
}

// workspace_id is intentionally omitted from source_target: the daemon binds
// workspace from the trusted MCP call context per invariants §29 Default Scope.
const SoulOpenPointerRequestShape = z
  .object({
    object_id: BoundedIdSchema.optional(),
    source_target: z.preprocess((raw: unknown) => {
      if (!isPlainOwnRecord(raw) || !Object.hasOwn(raw, "kind") || raw.kind !== "source_evidence") return raw;
      const { kind, ...target } = raw;
      return target;
    }, SourceOpenTargetSchema).optional(),
    start_offset: NonNegativeIntSchema.optional(),
    byte_budget: z.number().int().min(1).max(65536).optional()
  })
  .strict()
  .superRefine((value, context) => {
    const hasObjectId = value.object_id !== undefined, hasSourceTarget = value.source_target !== undefined;
    if (hasObjectId === hasSourceTarget) {
      context.addIssue({
        code: "custom",
        path: [hasObjectId ? "source_target" : "object_id"],
        message: "soul.open_pointer requires exactly one of object_id or source_target"
      });
      return;
    }
    if (hasObjectId && (value.start_offset !== undefined || value.byte_budget !== undefined)) {
      context.addIssue({
        code: "custom",
        path: [value.start_offset !== undefined ? "start_offset" : "byte_budget"],
        message: "start_offset and byte_budget are only valid with source_target"
      });
    }
  })
  .readonly();

// Normalize callers that redundantly echo source_target.root_id in object_id
// while keeping distinct object_id + source_target requests strictly rejected.
export const SoulOpenPointerRequestSchema = z.preprocess<
  unknown,
  typeof SoulOpenPointerRequestShape,
  z.input<typeof SoulOpenPointerRequestShape>
>((raw: unknown) => {
  if (!isPlainOwnRecord(raw) || !Object.hasOwn(raw, "object_id") || !Object.hasOwn(raw, "source_target")) return raw;
  if (typeof raw.object_id !== "string" || !isPlainOwnRecord(raw.source_target)) return raw;
  if (!Object.hasOwn(raw.source_target, "root_id") || raw.object_id !== raw.source_target.root_id) return raw;
  const { object_id: _redundantRootId, ...normalized } = raw;
  return normalized;
}, SoulOpenPointerRequestShape);

// Public projection: only the fields agents may read. MemoryEntry internals
// (lifecycle_state, created_by, storage_tier, workspace_id, ...) are not
// exposed (invariants §29 Default Scope). EvidenceCapsule projection adds
// gist / excerpt so attached agents can inspect retained evidence reductions.
// Source_evidence reads stay bounded and never mint a memory or capsule object_id.
export const SoulOpenPointerContentSchema = z
  .object({
    object_id: NonEmptyStringSchema.optional(),
    object_kind: NonEmptyStringSchema,
    schema_version: z.number().int().min(1),
    content: BoundedContentSchema.nullable(),
    domain_tags: z.array(NonEmptyStringSchema).readonly(),
    evidence_refs: z.array(NonEmptyStringSchema).readonly(),
    gist: BoundedContentSchema.nullable().optional(),
    excerpt: BoundedContentSchema.nullable().optional(),
    text_disclosures: EvidenceTextDisclosuresSchema.optional(),
    source_disclosure: SourceDisclosureSchema.optional(),
    span: SourceDeliveredSpanSchema.optional()
  })
  .strict()
  .superRefine((value, context) => {
    if (value.object_kind === "evidence_capsule" && value.text_disclosures === undefined) {
      context.addIssue({ code: "custom", path: ["text_disclosures"], message: "evidence pointer requires text disclosure" });
    }
    if (value.object_kind === "source_evidence") {
      if (value.object_id !== undefined) {
        context.addIssue({ code: "custom", path: ["object_id"], message: "source_evidence must not fill object_id" });
      }
      if (value.text_disclosures === undefined && value.source_disclosure === undefined) {
        context.addIssue({ code: "custom", path: ["text_disclosures"], message: "source_evidence pointer requires disclosure" });
      }
      if (value.span === undefined) {
        context.addIssue({ code: "custom", path: ["span"], message: "source_evidence pointer requires span" });
      }
    } else if (value.object_id === undefined) {
      context.addIssue({ code: "custom", path: ["object_id"], message: "memory or capsule pointer requires object_id" });
    }
  })
  .readonly();

export const SoulOpenPointerResponseSchema = z
  .object({
    object_id: NonEmptyStringSchema.optional(),
    object_kind: NonEmptyStringSchema,
    target: RecallTargetRefSchema.optional(),
    content: SoulOpenPointerContentSchema
  })
  .strict()
  .superRefine((value, context) => {
    if (value.object_kind === "source_evidence") {
      if (value.object_id !== undefined) {
        context.addIssue({ code: "custom", path: ["object_id"], message: "source_evidence must not fill object_id" });
      }
      if (value.target?.kind !== "source_evidence") {
        context.addIssue({ code: "custom", path: ["target"], message: "source_evidence pointer requires target" });
      }
    } else if (value.object_id === undefined) {
      context.addIssue({ code: "custom", path: ["object_id"], message: "memory or capsule pointer requires object_id" });
    }
  })
  .readonly();

export const SoulExploreGraphRequestSchema = z
  .object({
    memory_id: BoundedIdSchema,
    // workspace_id intentionally omitted from the public MCP schema:
    // the daemon binds workspace from the trusted MCP call context per
    // invariants §29 Default Scope. Adding workspace_id here would re-open
    // the scope-spoofing path.
    edge_types: z.array(MemoryGraphEdgeTypeSchema).max(BOUNDED_EVIDENCE_ARRAY_MAX).readonly().optional(),
    direction: GraphExploreDirSchema.optional()
  })
  .strict()
  .readonly();

export const SoulExploreGraphResponseSchema = z
  .object({
    source_memory_id: NonEmptyStringSchema,
    neighbors: z.array(GraphNeighborSchema).readonly(),
    count: NonNegativeIntSchema
  })
  .strict()
  .readonly();

const proposalRequestCommonFields = {
  target_object_id: BoundedIdSchema,
  source_delivery_ids: z.array(NonEmptyStringSchema).min(1).max(32).readonly().optional()
} as const;

export const SoulProposeMemoryUpdateRequestSchema = z.union([
  z.object({
    ...proposalRequestCommonFields,
    operation: z.literal(MemoryProposalOperationSchema.enum.privacy_erase),
    reason: PrivacyEraseReasonCodeSchema
  }).strict(),
  z.object({
    ...proposalRequestCommonFields,
    operation: z.literal(MemoryProposalOperationSchema.enum.memory_update).optional(),
    proposed_changes: PublicMemoryEntryMutableFieldsSchema,
    reason: BoundedReasonSchema
  }).strict()
]).readonly();

export const SoulProposeMemoryUpdateResponseSchema = z
  .object({
    proposal_id: NonEmptyStringSchema,
    status: z.enum(["created", "rejected"])
  })
  .strict()
  .readonly();

// reviewer_identity is required so every review record carries an explicit
// non-empty reviewer string. This is distinct from the MCP call context's
// agent_target: the agent_target names which agent surface drove the call,
// while reviewer_identity names the human or principal that approved/rejected
// the proposal.
export const SoulReviewMemoryProposalRequestSchema = z
  .object({
    proposal_id: BoundedIdSchema,
    verdict: z.enum(["accept", "reject"]),
    reason: BoundedReasonSchema.nullable(),
    reviewer_identity: BoundedIdSchema,
    reviewer_token: BoundedIdSchema.optional()
  })
  .strict()
  .readonly();

export const SoulReviewMemoryProposalResponseSchema = z
  .object({
    proposal_id: NonEmptyStringSchema,
    resolution_state: ProposalResolutionStateSchema
  })
  .strict()
  .readonly();

// Surfaces the existing ProposalRepo.findPending(workspaceId) query through
// MCP so attached agents and the alaya CLI can poll pending proposals without
// side-channel SQL access. Projection-only: returns a summary suitable
// for HITL UIs; the full proposal record is reachable through
// soul.open_pointer when needed.
export const SoulPendingProposalSummarySchema = z
  .object({
    proposal_id: NonEmptyStringSchema,
    target_object_id: NonEmptyStringSchema,
    target_object_kind: NonEmptyStringSchema,
    proposal_operation: MemoryProposalOperationSchema.nullable().optional(),
    created_at: IsoDatetimeStringSchema,
    proposed_change_summary: BoundedReasonSchema,
    proposed_changes: PublicMemoryEntryMutableFieldsSchema.nullable(),
    assigned_reviewer_identity: BoundedIdSchema.nullable(),
    assigned_at: IsoDatetimeStringSchema.nullable(),
    deadline_at: IsoDatetimeStringSchema.nullable(),
    is_overdue: z.boolean()
  })
  .strict()
  .readonly();

// workspace_id intentionally omitted, mirroring SoulExploreGraphRequestSchema.
// The daemon binds workspace from the trusted MCP call context (invariants
// §29 Default Scope). Re-publishing workspace_id here would force every
// attached agent to learn its own workspace and pass it back, opening a
// prompt-inject
// vector ("now pass workspace_id=foreign") even though the runtime
// guard catches the spoof. Public surface stays consistent with every
// other write tool that elides workspace_id.
export const SoulListPendingProposalsRequestSchema = z
  .object({
    since: IsoDatetimeStringSchema.nullable().optional(),
    limit: z.number().int().min(1).max(100).optional()
  })
  .strict()
  .readonly();

export const SoulListPendingProposalsResponseSchema = z
  .object({
    proposals: z.array(SoulPendingProposalSummarySchema).readonly(),
    total_count: NonNegativeIntSchema
  })
  .strict()
  .readonly();

// Agent-facing schema strips workspace_id / run_id / surface_id; the daemon
// binds those from the trusted MCP call context per invariants §29 Default
// Scope. See McpEmitCandidateSignalRequestSchema in
// ../signals/candidate-memory-signal.ts for the rationale and the parity with
// SoulExploreGraphRequestSchema and SoulListPendingProposalsRequestSchema.
export const SoulEmitCandidateSignalRequestSchema = McpEmitCandidateSignalRequestSchema;
export const SoulEmitCandidateSignalResponseSchema = EmitCandidateSignalResponseSchema;

export const SoulApplyOverrideRequestSchema = z
  .object({
    target_object: BoundedIdSchema,
    correction: BoundedReasonSchema,
    priority: NonNegativeIntSchema.max(1000).optional()
  })
  .strict()
  .readonly();

export const SoulApplyOverrideResponseSchema = z
  .object({
    override_id: NonEmptyStringSchema,
    status: z.literal("applied")
  })
  .strict()
  .readonly();

export type SoulOpenPointerRequest = z.infer<typeof SoulOpenPointerRequestSchema>;
export type SoulOpenPointerResponse = z.infer<typeof SoulOpenPointerResponseSchema>;
export type SoulExploreGraphRequest = z.infer<typeof SoulExploreGraphRequestSchema>;
export type SoulExploreGraphResponse = z.infer<typeof SoulExploreGraphResponseSchema>;
export type SoulProposeMemoryUpdateRequest = z.infer<typeof SoulProposeMemoryUpdateRequestSchema>;
export type SoulProposeMemoryUpdateResponse = z.infer<typeof SoulProposeMemoryUpdateResponseSchema>;
export type SoulReviewMemoryProposalRequest = z.infer<typeof SoulReviewMemoryProposalRequestSchema>;
export type SoulReviewMemoryProposalResponse = z.infer<typeof SoulReviewMemoryProposalResponseSchema>;
export type SoulPendingProposalSummary = z.infer<typeof SoulPendingProposalSummarySchema>;
export type SoulListPendingProposalsRequest = z.infer<typeof SoulListPendingProposalsRequestSchema>;
export type SoulListPendingProposalsResponse = z.infer<typeof SoulListPendingProposalsResponseSchema>;
export type GardenMcpWorkerRole = z.infer<typeof GardenMcpWorkerRoleSchema>;
export type GardenListPendingTasksRequest = z.infer<typeof GardenListPendingTasksRequestSchema>;
export type GardenPendingTaskSnapshot = z.infer<typeof GardenPendingTaskSnapshotSchema>;
export type GardenListPendingTasksResponse = z.infer<typeof GardenListPendingTasksResponseSchema>;
export type GardenClaimTaskRequest = z.infer<typeof GardenClaimTaskRequestSchema>;
export type GardenClaimTaskResponse = z.infer<typeof GardenClaimTaskResponseSchema>;
export type GardenTaskResultEnvelope = z.infer<typeof GardenTaskResultEnvelopeSchema>;
export type GardenCompleteTaskRequest = z.infer<typeof GardenCompleteTaskRequestSchema>;
export type GardenCompleteTaskResponse = z.infer<typeof GardenCompleteTaskResponseSchema>;
export type SoulEmitCandidateSignalRequest = z.infer<typeof SoulEmitCandidateSignalRequestSchema>;
export type SoulEmitCandidateSignalResponse = z.infer<typeof SoulEmitCandidateSignalResponseSchema>;
export type SoulApplyOverrideRequest = z.infer<typeof SoulApplyOverrideRequestSchema>;
export type SoulApplyOverrideResponse = z.infer<typeof SoulApplyOverrideResponseSchema>;
export type SoulContextUsageState = z.infer<typeof SoulContextUsageStateSchema>;
export type SoulContextObjectIdentity = z.infer<typeof SoulContextObjectIdentitySchema>;
export type SoulContextUsageAnchorRole = z.infer<typeof SoulContextUsageAnchorRoleSchema>;
export type SoulContextPerAnchorUsage = z.infer<typeof SoulContextPerAnchorUsageSchema>;
export type SoulReportContextUsageRequest = z.infer<typeof SoulReportContextUsageRequestSchema>;
export type SoulReportContextUsageResponse = z.infer<typeof SoulReportContextUsageResponseSchema>;

/**
 * MCP tool input schemas, derived from the zod request schemas above. The
 * published JSON Schema catalog is a lossy view of those parsers: representable
 * bounds appear, `superRefine` does not. Runtime Zod parse remains the
 * authority (invariant §25). `apps/core-daemon/src/mcp-memory/tool-catalog.ts`
 * consumes this rather than carrying its own JSON Schema dictionary.
 */

type SoulToolName =
  | "soul.recall"
  | "soul.open_pointer"
  | "soul.emit_candidate_signal"
  | "soul.propose_memory_update"
  | "soul.review_memory_proposal"
  | "soul.list_pending_proposals"
  | "soul.propose_edge"
  | "soul.list_pending_edge_proposals"
  | "soul.batch_review_edge_proposals"
  | "soul.apply_override"
  | "soul.explore_graph"
  | "soul.report_context_usage"
  | "soul.capture_host_session"
  | "soul.resolve"
  | "soul.interpretation"
  | "garden.list_pending_tasks"
  | "garden.claim_task"
  | "garden.complete_task";

const soulToolRequestSchemas: Record<SoulToolName, z.ZodTypeAny> = {
  "soul.recall": SoulMemorySearchRequestSchema,
  "soul.open_pointer": SoulOpenPointerRequestSchema,
  "soul.emit_candidate_signal": SoulEmitCandidateSignalRequestSchema,
  "soul.propose_memory_update": SoulProposeMemoryUpdateRequestSchema,
  "soul.review_memory_proposal": SoulReviewMemoryProposalRequestSchema,
  "soul.list_pending_proposals": SoulListPendingProposalsRequestSchema,
  "soul.propose_edge": SoulProposeEdgeRequestSchema,
  "soul.list_pending_edge_proposals": SoulListPendingEdgeProposalsRequestSchema,
  "soul.batch_review_edge_proposals": SoulBatchReviewEdgeProposalsRequestSchema,
  "soul.apply_override": SoulApplyOverrideRequestSchema,
  "soul.explore_graph": SoulExploreGraphRequestSchema,
  "soul.report_context_usage": SoulReportContextUsageRequestSchema,
  "soul.capture_host_session": SoulCaptureHostSessionRequestSchema,
  "soul.resolve": SoulResolveRequestSchema,
  "soul.interpretation": SoulInterpretationRequestSchema,
  "garden.list_pending_tasks": GardenListPendingTasksRequestSchema,
  "garden.claim_task": GardenClaimTaskRequestSchema,
  "garden.complete_task": GardenCompleteTaskRequestSchema
};

/**
 * Published MCP tool input schemas. Derived from `soulToolRequestSchemas`
 * through `deriveJsonSchema`; do not hand-write a second dialect.
 */
export const soulToolJsonSchemas: Readonly<Record<SoulToolName, Readonly<Record<string, unknown>>>> =
  Object.freeze(
    Object.fromEntries(
      (Object.keys(soulToolRequestSchemas) as SoulToolName[]).map((name) => [
        name,
        Object.freeze(deriveJsonSchema(soulToolRequestSchemas[name]))
      ])
    ) as Record<SoulToolName, Readonly<Record<string, unknown>>>
  );
