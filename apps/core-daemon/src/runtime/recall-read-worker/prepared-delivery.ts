import { randomUUID } from "node:crypto";
import { indexEntryCacheKey, type InformationIndex } from "@do-soul/alaya-protocol";
import { CoreError, recallExecutionRetention, recallRetentionBytes,
  type ConditionalFieldRecallPortResult, type runConditionalFieldRecallWithReceipt } from "@do-soul/alaya-core";
import type { WorkerOperationPayload } from "./operation-schemas.js";
import { attachMeasuredWorkerCost, measuredWorkerCostOfReceipt } from "../recall/worker-actual-cost.js";
import { claimDeliverySettlement, finishDeliverySettlement } from "./delivery-settlement.js";
import type { RecallReadWorkerRuntime } from "./runtime.js";

type Execution = ReturnType<typeof runConditionalFieldRecallWithReceipt>;
type Prepared = {
  issue?: Execution["issue"];
  receipt: Execution["execution_receipt"];
  metadata: NonNullable<ConditionalFieldRecallPortResult["source_metadata"]>;
  index: InformationIndex;
  owner: symbol;
  execution: string;
  workspace: string;
  deadline?: number;
};
const OWNERS = new WeakMap<RecallReadWorkerRuntime, symbol>();

export function prepareWorkerDelivery(
  runtime: RecallReadWorkerRuntime,
  execution: Execution,
  metadata: Prepared["metadata"]
): string {
  let owner = OWNERS.get(runtime);
  if (owner === undefined) { owner = Symbol(); OWNERS.set(runtime, owner); }
  const id = randomUUID();
  retainPrepared(id, { issue: execution.issue, receipt: execution.execution_receipt, metadata, index: execution.index,
    owner, execution: execution.execution_id ?? id, workspace: execution.execution_receipt.workspace_id ?? "",
    deadline: execution.retain_until },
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

function settlePrepared(id: string, prepared: Prepared,
  acknowledgePayload: WorkerOperationPayload<"conditionalField.acknowledge">): Execution["execution_receipt"] {
  // A retried or first acknowledgement must describe the same prepared membership;
  // a re-issued envelope may never substitute entries after the fact.
  const issuedIds = acknowledgePayload.issued_entry_ids;
  const expected = prepared.index.entries.map(indexEntryCacheKey);
  if (issuedIds.length !== expected.length
    || issuedIds.some((entryId, offset) => entryId !== expected[offset])) {
    throw new Error("Recall envelope changed prepared membership");
  }
  if (prepared.issue === undefined) {
    // A cancelled retry cannot undo an already acknowledged exposure.
    finishDeliverySettlement(acknowledgePayload.settlement, true);
    return prepared.receipt;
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
    finishDeliverySettlement(acknowledgePayload.settlement, true);
  } catch (error) {
    finishDeliverySettlement(acknowledgePayload.settlement, false);
    throw error;
  }
  // An acknowledgment retry must neither retain source closures nor advance a successor.
  // The committed field is now charged by its own record; keep only the retry record's charge.
  prepared.issue = undefined;
  prepared.metadata = {};
  recallExecutionRetention.reduce(`prepared:${id}`, recallRetentionBytes(prepared));
  return prepared.receipt;
}

function retainPrepared(id: string, prepared: Prepared, fieldBytes: number): void {
  recallExecutionRetention.set(`prepared:${id}`, { execution: prepared.execution, workspace: prepared.workspace,
    bytes: fieldBytes + recallRetentionBytes(prepared), value: prepared, deadline: prepared.deadline,
    handles: [id, ...(prepared.index.continuation == null ? [] : [prepared.index.continuation.continuation_id])] });
}
