import { RequestBudgetSchema, SNAPSHOT_PIN_NATIVE_WORK, structuralStamp, type RequestBudget } from "@do-soul/alaya-protocol";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";

export function reserveSnapshotPinWork(budget: RequestBudget): Readonly<{
  budget: RequestBudget;
  permitted: boolean;
}> {
  if (!RequestBudgetSchema.safeParse(budget).success) return { budget, permitted: false };
  const remaining = budget.work_units - SNAPSHOT_PIN_NATIVE_WORK;
  if (remaining < budget.finalization_reserve + budget.min_envelope) {
    return { budget: { ...budget, work_units: 0, min_envelope: Math.max(1, budget.min_envelope) },
      permitted: false };
  }
  return { budget: { ...budget, work_units: remaining }, permitted: true };
}

export function snapshotIdFromPin(
  workspaceId: string,
  pin: Readonly<{ readonly source_revision: string; readonly applied_at?: string }> | undefined
): string {
  const tuple = pin === undefined
    ? ["unpinned", workspaceId]
    : ["pinned", workspaceId, pin.source_revision, pin.applied_at ?? null];
  return structuralStamp("snap:v1", JSON.stringify(tuple));
}

export function captureRequestSnapshot(
  request: ConditionalFieldRecallRequest,
  capture: boolean
): ConditionalFieldRecallRequest {
  if (!capture || request.cancelled || request.readers.snapshotPin === undefined) return request;
  const reserved = reserveSnapshotPinWork(request.budget);
  return { ...request, budget: reserved.budget,
    snapshot_id: reserved.permitted
      ? snapshotIdFromPin(request.workspace_id, request.readers.snapshotPin(request.workspace_id))
      : request.snapshot_id };
}
