import {
  PayloadContinuationRequestSchema,
  sameRecallTarget,
  type PayloadContinuationRequest,
  type RecallPolicy,
  type RecallTargetRef,
  type SoulContextObjectIdentity,
  type SoulMemorySearchRequest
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
    filters,
    ...(deliveryPath === undefined ? {} : { deliveryPath })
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
  const { source_target, span, ...rest } = payloadContinuation;
  return PayloadContinuationRequestSchema.parse({
    ...rest,
    target: {
      kind: "source_evidence",
      workspace_id: workspaceId,
      root_kind: source_target.root_kind,
      root_id: source_target.root_id,
      source_version: source_target.source_version,
      content_digest: source_target.content_digest,
      evidence_object_id: source_target.evidence_object_id ?? null,
      ...(span === undefined ? {} : { span })
    }
  });
}
