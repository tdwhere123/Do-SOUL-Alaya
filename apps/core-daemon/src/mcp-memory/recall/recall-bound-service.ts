import { assertRecallConsumerCompatibility, bindCallerQueryCoordinates, bindCallerTaskEvidence } from "@do-soul/alaya-core";
import {
  AlayaError,
  ContinuationSchema,
  QueryInterpretationProposalSchema,
  type RecallPolicy,
  type RecallTaskEvidenceContext,
  type SoulMemorySearchRequest,
  type TaskObjectSurface
} from "@do-soul/alaya-protocol";
import { normalizeRecallPayloadContinuation } from "./recall-usage-recall-support.js";
import type {
  RecallUsageHandlerDependencies,
  RecallUsageToolCallContext
} from "./recall-usage-handlers.js";

export async function runProductionBoundRecall(input: Readonly<{
  readonly deps: RecallUsageHandlerDependencies;
  readonly request: SoulMemorySearchRequest;
  readonly context: RecallUsageToolCallContext;
  readonly taskSurface: Readonly<TaskObjectSurface>;
  readonly policyOverride: RecallPolicy;
  readonly now?: () => string;
  readonly resolvedTaskEvidence?: RecallTaskEvidenceContext;
  readonly proposalAdmissionCost?: Readonly<{ work_units: number; memory_bytes: number; native_bytes: number }>;
}>): Promise<Awaited<ReturnType<RecallUsageHandlerDependencies["recallService"]["recall"]>>> {
  assertRecallConsumerCompatibility(input.request);
  if (typeof input.request.continuation === "string") {
    throw new AlayaError(
      "VALIDATION",
      "String continuation handle must be resolved via RecallDeliveryLabelStore before recall execution"
    );
  }
  const continuationObject = input.request.continuation === undefined || input.request.continuation === null
    ? null
    : ContinuationSchema.parse(input.request.continuation);
  const timeFilter = buildRecallTimeFilter(input.request);
  const resolvedClock = input.request.source_observed_at
    ?? continuationObject?.interpretation_clock
    ?? (input.now ?? (() => new Date().toISOString()))();
  const boundProposal = input.request.interpretation_proposal === undefined
    ? bindCallerQueryCoordinates({
        queryText: input.request.query,
        interpretationClock: resolvedClock,
        coordinates: input.request.query_coordinates,
        recognizeLiteralDay: input.request.response_view === "passage" && input.request.task_evidence === undefined
      })
    : undefined;
  const proposal = input.request.interpretation_proposal !== undefined
    ? QueryInterpretationProposalSchema.parse(input.request.interpretation_proposal)
    : boundProposal;
  const interpretationClock = input.request.source_observed_at
    ?? (boundProposal !== undefined ? resolvedClock : undefined);
  const normalizedPayloadContinuation = normalizeRecallPayloadContinuation(
    input.request.payload_continuation,
    input.context.workspaceId
  );
  return await input.deps.recallService.recall({
    defer_delivery: true,
    ...(input.proposalAdmissionCost === undefined ? {} : { proposal_admission_cost: input.proposalAdmissionCost }),
    ...(input.context.abortSignal === undefined ? {} : { abortSignal: input.context.abortSignal }),
    taskSurface: input.taskSurface,
    workspaceId: input.context.workspaceId,
    runId: input.context.runId,
    strategy: "chat",
    policyOverride: input.policyOverride,
    queryText: input.request.query,
    pageBudget: input.request.max_results,
    continuation: continuationObject,
    ...(interpretationClock === undefined ? {} : { interpretationClock }),
    ...(input.request.since === undefined || input.request.since === null
      ? {}
      : { since: input.request.since }),
    ...(input.request.until === undefined || input.request.until === null
      ? {}
      : { until: input.request.until }),
    ...(timeFilter === undefined ? {} : { timeFilter }),
    ...(input.request.host_context === undefined ? {} : { hostContext: input.request.host_context }),
    activeConstraintsCap: input.request.active_constraints_cap ?? null,
    enumeration_policy: input.request.enumeration_policy,
    result_kind_view: input.request.result_kind_view,
    ...(proposal === undefined ? {} : { interpretation_proposal: proposal }),
    ...(normalizedPayloadContinuation === undefined
      ? {}
      : { payload_continuation: normalizedPayloadContinuation }),
    ...(input.request.cap_contracts === undefined ? {} : { cap_contracts: input.request.cap_contracts }),
    ...(input.request.claim_demands === undefined ? {} : { claim_demands: input.request.claim_demands }),
    ...(input.request.protocol_version === undefined ? {} : { protocol_version: input.request.protocol_version }),
    ...(input.request.supported_result_kinds === undefined
      ? {}
      : { supported_result_kinds: input.request.supported_result_kinds }),
    ...(input.request.supports_source_evidence === undefined
      ? {}
      : { supports_source_evidence: input.request.supports_source_evidence }),
    ...(input.request.supports_product_updates === undefined
      ? {}
      : { supports_product_updates: input.request.supports_product_updates }),
    ...(input.request.response_view === undefined
      ? {}
      : { response_view: input.request.response_view }),
    ...(input.resolvedTaskEvidence !== undefined
      ? { task_evidence: input.resolvedTaskEvidence }
      : input.request.task_evidence !== undefined
        ? {
            task_evidence: bindCallerTaskEvidence(input.request.task_evidence, {
              queryText: input.request.query,
              ...(input.request.query_coordinates?.question_time !== undefined
                ? { questionTime: input.request.query_coordinates.question_time }
                : proposal?.question_time !== undefined
                  ? { questionTime: proposal.question_time }
                  : {}),
              interpretationClock: resolvedClock
            })
          }
        : {})
  });
}

function buildRecallTimeFilter(request: SoulMemorySearchRequest) {
  if (
    request.since === undefined &&
    request.until === undefined &&
    request.time_field === undefined
  ) {
    return undefined;
  }
  return {
    since: request.since ?? null,
    until: request.until ?? null,
    ...(request.time_field === undefined ? {} : { field: request.time_field })
  } as const;
}
