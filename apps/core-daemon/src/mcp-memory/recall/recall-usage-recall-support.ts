import {
  AlayaError,
  PayloadContinuationRequestSchema,
  sameRecallTarget,
  type PayloadContinuationRequest,
  type RecallPolicy,
  type RecallTargetRef,
  type SoulContextObjectIdentity,
  type SoulMemorySearchRequest,
  type SourceDeliveredSpan,
  type SourceOpenTarget
} from "@do-soul/alaya-protocol";
import {
  buildMemorySearchRecallPolicy,
  resolveRecallPolicyFiltersFromSearchRequest,
} from "@do-soul/alaya-core";

export type DeliveredObjectIdentity = SoulContextObjectIdentity;

export function dedupeDeliveredObjectIdentities(
  objects: readonly DeliveredObjectIdentity[]
): readonly DeliveredObjectIdentity[] {
  const byKey = new Map<string, DeliveredObjectIdentity>();
  for (const object of objects) {
    const key = object.object_id !== undefined && object.object_id.length > 0
      ? `${object.object_kind}\0id\0${object.object_id}`
      : `${object.object_kind}\0target\0${JSON.stringify(object.target ?? null)}`;
    const existing = byKey.get(key);
    if (existing === undefined || (existing.target === undefined && object.target !== undefined)) {
      byKey.set(key, object);
    }
  }
  return Object.freeze([...byKey.values()]);
}

export function uniqueObjectIds(
  objects: readonly { readonly object_id?: string }[]
): readonly string[] {
  return Object.freeze([...new Set(objects.flatMap((object) =>
    object.object_id === undefined ? [] : [object.object_id]
  ))]);
}

export function sameDeliveredTarget(
  left: RecallTargetRef | undefined,
  right: RecallTargetRef | undefined
): boolean {
  if (left === undefined || right === undefined) return false;
  return sameRecallTarget(left, right);
}

export function buildRecallPolicy(
  request: SoulMemorySearchRequest,
  taskSurfaceId: string,
  policyId: string,
  deliveryPath?: "legacy" | "canonical"
): RecallPolicy {
  const filters = resolveRecallPolicyFiltersFromSearchRequest(request);
  return buildMemorySearchRecallPolicy({
    runtimeId: policyId,
    taskSurfaceId,
    maxResults: request.max_results,
    responseView: request.response_view,
    filters,
    ...(request.task_evidence?.max_source_bytes === undefined ? {} : { maxTotalTokens: request.task_evidence.max_source_bytes }),
    ...(deliveryPath === undefined ? {} : { deliveryPath })
  });
}

/** Binds trusted context.workspaceId to a compact SourceOpenTarget continuation (§29). */
export function buildSourceTargetPayloadContinuation(
  rest: Readonly<{
    readonly schema_version: 1;
    readonly purpose: "payload_expansion";
    readonly span?: SourceDeliveredSpan;
    readonly start_offset?: number;
    readonly end_offset?: number;
    readonly byte_budget?: number;
    readonly dependency?: PayloadContinuationRequest["dependency"];
  }>,
  sourceTarget: SourceOpenTarget,
  workspaceId: string
): PayloadContinuationRequest {
  const { span, ...continuationRest } = rest;
  return PayloadContinuationRequestSchema.parse({
    ...continuationRest,
    target: {
      kind: "source_evidence",
      workspace_id: workspaceId,
      root_kind: sourceTarget.root_kind,
      root_id: sourceTarget.root_id,
      source_version: sourceTarget.source_version,
      content_digest: sourceTarget.content_digest,
      evidence_object_id: sourceTarget.evidence_object_id ?? null,
      ...(span === undefined ? {} : { span })
    }
  });
}

/** Binds trusted context.workspaceId when expanding a compact source_target continuation (§29). */
export function normalizeRecallPayloadContinuation(
  payloadContinuation: SoulMemorySearchRequest["payload_continuation"],
  workspaceId: string
): PayloadContinuationRequest | undefined {
  if (payloadContinuation === undefined) return undefined;
  if ("target" in payloadContinuation) {
    return PayloadContinuationRequestSchema.parse(payloadContinuation);
  }
  if ("delivery_id" in payloadContinuation) {
    throw new AlayaError(
      "VALIDATION",
      "delivery_id payload_continuation must be resolved via RecallDeliveryLabelStore before recall execution"
    );
  }
  const { source_target, ...rest } = payloadContinuation;
  return buildSourceTargetPayloadContinuation(rest, source_target, workspaceId);
}
