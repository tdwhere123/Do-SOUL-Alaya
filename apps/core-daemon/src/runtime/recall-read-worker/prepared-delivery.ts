import { randomUUID } from "node:crypto";
import {
  indexEntryCacheKey,
  stableCanonicalStringify,
  type InformationIndex,
  type PassageContinuity,
  type PassageDirectoryAttribution,
  type RecallMemberIndexLine
} from "@do-soul/alaya-protocol";
import { CoreError, captureIndexPassageEnrichment, recallExecutionRetention, recallRetentionBytes,
  type ConditionalFieldRecallPortResult, type runConditionalFieldRecallWithReceipt } from "@do-soul/alaya-core";
import type { WorkerOperationPayload } from "./operation-schemas.js";
import { attachMeasuredWorkerCost, measuredWorkerCostOfReceipt } from "../recall/worker-actual-cost.js";
import { claimDeliverySettlement, finishDeliverySettlement } from "./delivery-settlement.js";
import type { RecallReadWorkerRuntime } from "./runtime.js";

type Execution = ReturnType<typeof runConditionalFieldRecallWithReceipt>;
type VerifiedRecallDelivery = NonNullable<WorkerOperationPayload<"conditionalField.acknowledge">["verified_delivery"]>;
type PreparedPassageSurfaces = Readonly<{
  readonly member_index?: readonly RecallMemberIndexLine[];
  readonly continuity_by_label?: Readonly<Record<string, PassageContinuity>>;
  readonly directory_attribution_by_label?: Readonly<Record<string, PassageDirectoryAttribution>>;
}>;
type WorkerSettledPassage = Readonly<{
  readonly passage_enrichment: NonNullable<WorkerOperationPayload<"conditionalField.acknowledge">["passage_enrichment"]> | null;
  readonly settled_surface?: PreparedPassageSurfaces & Readonly<{
    readonly delivery_id?: string;
    readonly degradation_reason?: NonNullable<WorkerOperationPayload<"conditionalField.acknowledge">["passage_projection"]>["degradation_reason"];
  }>;
}>;
type Prepared = {
  issue?: Execution["issue"];
  receipt: Execution["execution_receipt"];
  metadata: NonNullable<ConditionalFieldRecallPortResult["source_metadata"]>;
  index: InformationIndex;
  owner: symbol;
  execution: string;
  workspace: string;
  deliveryId?: string;
  deadline?: number;
  passageSurfaces?: PreparedPassageSurfaces;
  settledPassage?: WorkerSettledPassage;
  acknowledgedEnrichmentKey?: string;
  acknowledgedProjectionKey?: string;
  acknowledgedVerifiedDelivery?: boolean;
};
const OWNERS = new WeakMap<RecallReadWorkerRuntime, symbol>();

export function prepareWorkerDelivery(
  runtime: RecallReadWorkerRuntime,
  execution: Execution,
  metadata: Prepared["metadata"],
  passageSurfaces?: PreparedPassageSurfaces
): string {
  let owner = OWNERS.get(runtime);
  if (owner === undefined) { owner = Symbol(); OWNERS.set(runtime, owner); }
  const id = randomUUID();
  retainPrepared(id, { issue: execution.issue, receipt: execution.execution_receipt, metadata, index: execution.index,
    owner, execution: execution.execution_id ?? id, workspace: execution.execution_receipt.workspace_id ?? "",
    ...(execution.delivery_id === undefined ? {} : { deliveryId: `delivery_${execution.delivery_id}` }),
    deadline: execution.retain_until,
    ...(passageSurfaces === undefined ? {} : { passageSurfaces }) },
  execution.retained_bytes ?? 0);
  return id;
}

function preparedFor(
  runtime: RecallReadWorkerRuntime,
  preparationId: string
): Prepared | undefined {
  const prepared = recallExecutionRetention.get<Prepared>(`prepared:${preparationId}`);
  if (prepared !== undefined && prepared.owner !== OWNERS.get(runtime)) {
    throw new CoreError("CONFLICT", "Recall preparation belongs to another runtime");
  }
  return prepared;
}

/** Independent bounded cleanup. Unknown or already-released ids are no-ops;
 * a live record owned by another runtime still fails closed. */
export function discardWorkerDelivery(
  runtime: RecallReadWorkerRuntime,
  preparationId: string
): null {
  preparedFor(runtime, preparationId);
  recallExecutionRetention.delete(`prepared:${preparationId}`);
  return null;
}

export function acknowledgeWorkerDelivery(
  runtime: RecallReadWorkerRuntime,
  payload: WorkerOperationPayload<"conditionalField.acknowledge">
): Execution["execution_receipt"] {
  return acknowledgeWorkerDeliveryWithSettlement(runtime, payload).receipt;
}

export function acknowledgeWorkerDeliveryWithSettlement(
  runtime: RecallReadWorkerRuntime,
  payload: WorkerOperationPayload<"conditionalField.acknowledge">
): Readonly<{ readonly receipt: Execution["execution_receipt"]; readonly passage_settlement?: WorkerSettledPassage }> {
  const id = payload.preparation_id;
  const prepared = preparedFor(runtime, id);
  if (prepared === undefined) throw new Error("Recall preparation expired or discarded");
  try {
    return settlePrepared(id, prepared, payload);
  } catch (error) {
    // issue() refreshes this same receipt even on refusal (including its pin read).
    const measured = measuredWorkerCostOfReceipt(prepared.receipt);
    if (measured !== undefined) attachMeasuredWorkerCost(error, measured);
    throw error;
  }
}

function buildWorkerSettledPassage(
  prepared: Prepared,
  acknowledgePayload: WorkerOperationPayload<"conditionalField.acknowledge">
): WorkerSettledPassage | undefined {
  if (acknowledgePayload.passage_enrichment === undefined && acknowledgePayload.passage_projection === undefined) {
    return undefined;
  }
  const proj = acknowledgePayload.passage_projection;
  const src = prepared.passageSurfaces;
  const settledSurface = {
    ...(proj?.include_directory === true && src?.member_index !== undefined && src.member_index.length > 0
      ? { member_index: src.member_index }
      : {}),
    ...(proj?.include_continuity === true && src?.continuity_by_label !== undefined && Object.keys(src.continuity_by_label).length > 0
      ? { continuity_by_label: src.continuity_by_label }
      : {}),
    ...(proj?.include_attribution === true && src?.directory_attribution_by_label !== undefined && Object.keys(src.directory_attribution_by_label).length > 0
      ? { directory_attribution_by_label: src.directory_attribution_by_label }
      : {}),
    ...(proj?.delivery_id !== undefined ? { delivery_id: proj.delivery_id } : {}),
    ...(proj?.degradation_reason !== undefined ? { degradation_reason: proj.degradation_reason } : {})
  };
  return {
    passage_enrichment: captureIndexPassageEnrichment(prepared.index) ?? null,
    ...(Object.keys(settledSurface).length > 0 ? { settled_surface: settledSurface } : {})
  };
}

function settlePrepared(id: string, prepared: Prepared,
  acknowledgePayload: WorkerOperationPayload<"conditionalField.acknowledge">): Readonly<{
    readonly receipt: Execution["execution_receipt"];
    readonly passage_settlement?: WorkerSettledPassage;
  }> {
  if (acknowledgePayload.passage_projection !== undefined && acknowledgePayload.passage_enrichment === undefined) {
    throw new CoreError("CONFLICT", "Recall acknowledgment passage_projection requires explicit passage_enrichment");
  }
  const passageDeliveryId = acknowledgePayload.passage_projection?.delivery_id;
  if (passageDeliveryId !== undefined && prepared.deliveryId !== undefined && passageDeliveryId !== prepared.deliveryId) {
    throw new CoreError("CONFLICT", "Recall acknowledgment changed the prepared passage delivery identity");
  }
  // A retried or first acknowledgement must describe the same prepared membership;
  // a re-issued envelope may never substitute entries after the fact.
  const issuedIds = acknowledgePayload.issued_entry_ids;
  const expected = prepared.index.entries.map(indexEntryCacheKey);
  if (issuedIds.length !== expected.length
    || issuedIds.some((entryId, offset) => entryId !== expected[offset])) {
    throw new Error("Recall envelope changed prepared membership");
  }
  const enrichmentKey = acknowledgePayload.passage_enrichment === undefined
    ? "undefined"
    : stableCanonicalStringify(acknowledgePayload.passage_enrichment);
  const projectionKey = acknowledgePayload.passage_projection === undefined
    ? "undefined"
    : stableCanonicalStringify(acknowledgePayload.passage_projection);
  const verifiedDelivery = acknowledgePayload.verified_delivery;
  if (verifiedDelivery !== undefined) assertVerifiedDeliveryBinding(prepared, verifiedDelivery);
  if (prepared.issue === undefined) {
    // A retried acknowledgment must never alter or forge settled passage evidence.
    if (
      prepared.acknowledgedEnrichmentKey !== enrichmentKey ||
      prepared.acknowledgedProjectionKey !== projectionKey
    ) {
      throw new CoreError("CONFLICT", "Recall acknowledgment retry changed settled passage delivery");
    }
    if (!matchesVerifiedDelivery(prepared, verifiedDelivery)) {
      throw new CoreError("CONFLICT", "Recall acknowledgment retry changed verified task delivery");
    }
    // A cancelled retry cannot undo an already acknowledged exposure.
    finishDeliverySettlement(acknowledgePayload.settlement, true);
    return {
      receipt: prepared.receipt,
      ...(prepared.settledPassage === undefined ? {} : { passage_settlement: prepared.settledPassage })
    };
  }
  const entries = Object.entries(acknowledgePayload.previews);
  if (entries.some(([, value]) => typeof value !== "string")) throw new TypeError("invalid Recall previews");
  if (!claimDeliverySettlement(acknowledgePayload.settlement)) {
    recallExecutionRetention.delete(`prepared:${id}`);
    throw new CoreError("CONFLICT", "Recall acknowledgment cancelled before issuance", {
      details: { delivery_settlement: "cancelled", execution_receipt: prepared.receipt }
    });
  }
  try {
    prepared.issue({
      index: prepared.index,
      previews: new Map(entries),
      metadata: prepared.metadata,
      ...(acknowledgePayload.passage_enrichment !== undefined
        ? { passageEnrichment: acknowledgePayload.passage_enrichment }
        : {})
    });
    if (verifiedDelivery !== undefined) {
      prepared.receipt = { ...prepared.receipt, ...verifiedDelivery, verified_session: verifiedDelivery.verified_session };
    }
    finishDeliverySettlement(acknowledgePayload.settlement, true);
  } catch (error) {
    finishDeliverySettlement(acknowledgePayload.settlement, false);
    throw error;
  }
  const settledPassage = buildWorkerSettledPassage(prepared, acknowledgePayload);
  // An acknowledgment retry must neither retain source closures nor advance a successor.
  // The committed field is now charged by its own record; keep only the retry record's charge.
  prepared.issue = undefined;
  prepared.metadata = {};
  prepared.passageSurfaces = undefined;
  prepared.acknowledgedEnrichmentKey = enrichmentKey;
  prepared.acknowledgedProjectionKey = projectionKey;
  prepared.acknowledgedVerifiedDelivery = verifiedDelivery !== undefined;
  prepared.settledPassage = settledPassage;
  recallExecutionRetention.reduce(`prepared:${id}`, recallRetentionBytes(prepared));
  return {
    receipt: prepared.receipt,
    ...(settledPassage === undefined ? {} : { passage_settlement: settledPassage })
  };
}

function assertVerifiedDeliveryBinding(prepared: Prepared, delivery: VerifiedRecallDelivery): void {
  const actual = delivery.task_delivery_receipt;
  const prior = prepared.receipt.task_delivery_receipt;
  if (!actual.within_wire_budget || actual.workspace_id !== prepared.workspace || actual.snapshot_id !== prepared.index.snapshot_id
    || actual.delivery_id !== (prepared.deliveryId ?? prior?.delivery_id)
    || (prior !== undefined && (actual.request_digest !== prior.request_digest
      || actual.task_revision !== prior.task_revision
      || actual.resource_vector.work_units_spent < prior.resource_vector.work_units_spent))) {
    throw new CoreError("CONFLICT", "Recall acknowledgment verified task delivery differs from the prepared execution");
  }
}

function matchesVerifiedDelivery(prepared: Prepared, delivery: VerifiedRecallDelivery | undefined): boolean {
  if (!prepared.acknowledgedVerifiedDelivery || delivery === undefined) {
    return !prepared.acknowledgedVerifiedDelivery && delivery === undefined;
  }
  return prepared.receipt.task_delivery_receipt?.receipt_digest === delivery.task_delivery_receipt.receipt_digest
    && stableCanonicalStringify(prepared.receipt.verified_session) === stableCanonicalStringify(delivery.verified_session);
}

function retainPrepared(id: string, prepared: Prepared, fieldBytes: number): void {
  recallExecutionRetention.set(`prepared:${id}`, { execution: prepared.execution, workspace: prepared.workspace,
    bytes: fieldBytes + recallRetentionBytes(prepared), value: prepared, deadline: prepared.deadline,
    handles: [id, ...(prepared.index.continuation == null ? [] : [prepared.index.continuation.continuation_id])] });
}
