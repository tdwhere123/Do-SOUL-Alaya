import {
  SourceSemanticResourceExhausted,
  indexEntryCacheKey,
  indexMemoryObjectId,
  type BoundedActiveConstraintsResult,
  type InformationIndex,
  type SourceSemanticResourceLedger
} from "@do-soul/alaya-protocol";
import type {
  ConditionalFieldRecallPort, ConditionalFieldRecallPortResult, ConditionalFieldRecallResult,
  runConditionalFieldRecallWithReceipt
} from "./recall-service-runner.js";
import type {
  ConditionalFieldRecallRequest, RecallExecutionContext, RecallExecutionParams
} from "./recall-service-runner-types.js";
import {
  applyAcknowledgedDelivery, attachIncurredExecutionReceipt, recordRecallFinalizationCost,
  type ConditionalFieldExecutionReceipt, type RequestActualCost, type VerifiedRecallDelivery
} from "./conditional-field-execution-receipt.js";
import { bindIssuedDeliveryId, issuedDeliveryIdOf, recallDeliveryIdentity } from "./index-continuation.js";
import {
  captureIndexPassageEnrichment, captureIndexPreviews, captureIndexSourceMetadata, discardPreparedIndexState
} from "./recall-index-commit.js";
import { framingInterruption, pageResourceRefusal } from "./recall-page-fit.js";
import { withRecallReadSnapshot } from "./recall-read-snapshot.js";
import { encodeRecallResult } from "./recall-result-encoding.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import { readRequestGovernance } from "./request-governance.js";
import { captureRequestSnapshot } from "./snapshot-pin-budget.js";
import { sumPreparedProviderCalls } from "./task-evidence-loop-repack.js";
import { resumeRecallFinalization, type RecallTaskDeliveryPrior } from "./task-evidence-loop-verify.js";
import { verifyTaskDeliveryForExecution } from "./task-evidence-page-selection.js";
import { CoreError } from "../../shared/errors.js";

export async function executeCapturedRecall(context: RecallExecutionContext, params: RecallExecutionParams,
  sent: ConditionalFieldRecallRequest, port: ConditionalFieldRecallPort | undefined,
  runLocal: typeof runConditionalFieldRecallWithReceipt): Promise<ConditionalFieldRecallResult> {
  let previews = new Map<string, string>();
  let preparedPreviewKeys: ConditionalFieldRecallResult["prepared_preview_keys"];
  let retainedKeySlots = 0;
  let sourceMetadata: Readonly<Record<string, RecallSourceMetadata>> = {};
  let governance: BoundedActiveConstraintsResult | undefined;
  let executionReceipt: ConditionalFieldExecutionReceipt | undefined;
  let executedReceiptAfterIssue: ConditionalFieldExecutionReceipt | undefined;
  let issueDeferred: ReturnType<typeof runConditionalFieldRecallWithReceipt>["issue"];
  let preparedId: string | undefined;
  let acknowledge: ConditionalFieldRecallResult["acknowledge_delivery"];
  let discard: ConditionalFieldRecallResult["discard_delivery"];
  let memberIndex: ConditionalFieldRecallResult["member_index"];
  let passageEnrichment: ConditionalFieldRecallResult["passage_enrichment"];
  let continuityByLabel: ConditionalFieldRecallResult["continuity_by_label"];
  let directoryAttributionByLabel: ConditionalFieldRecallResult["directory_attribution_by_label"];
  let governedRequest: ConditionalFieldRecallRequest = sent;
  let finalization: Omit<ReturnType<typeof resumeRecallFinalization>, "taskPrior"> | undefined;
  let taskPrior: RecallTaskDeliveryPrior | undefined;
  let preparedActual: RequestActualCost | undefined;
  let admissionCost: ConditionalFieldExecutionReceipt["admission_cost"];
  const banked = (receipt: ConditionalFieldExecutionReceipt | undefined): ConditionalFieldExecutionReceipt | undefined =>
    receipt === undefined ? undefined : { ...receipt, effective_budget: governedRequest.budget, admission_cost: admissionCost };
  const takeFinalization = (budget: ConditionalFieldRecallRequest["budget"]) => {
    const { taskPrior: prior, ...bank } = resumeRecallFinalization(executionReceipt, budget, { takeTaskPrior: sent.task_evidence !== undefined });
    finalization = bank;
    taskPrior = prior;
    // The local issue closure still owns its cost receipt after verification
    // takes the earlier page's authority and releases the remaining data.
    if (prior !== undefined && executionReceipt?.task_delivery_receipt === undefined && executedReceiptAfterIssue !== undefined) {
      Object.assign(executedReceiptAfterIssue, { task_delivery_receipt: undefined });
    }
    return bank;
  };
  try {
    const index = await withRecallReadSnapshot(context.readSnapshot, async () => {
      const proposal = params.proposal_admission_cost;
      const original = captureRequestSnapshot(sent, port === undefined);
      const governed = await readRequestGovernance(original, context.dependencies.activeConstraintsPort,
        params.activeConstraintsCap, port !== undefined);
      governance = governed.governance;
      governedRequest = { ...original, snapshot_id: governance.binding.snapshot_id,
        budget: governed.budget, requested_budget: sent.requested_budget ?? sent.budget, governance };
      admissionCost = { governance: { work_units: governance.work.native_visits,
        memory_bytes: governance.work.retained_bytes, native_bytes: governance.work.bytes_read },
        ...(proposal === undefined ? {} : { proposal }) };
      if (port !== undefined) {
        const { readers: _readers, ...request } = governedRequest;
        const response = await port.recall(request);
        preparedId = response.issued_delivery_id;
        if (response.preparation_id !== undefined) {
          const preparationId = response.preparation_id;
          if (port.acknowledge === undefined || port.discard === undefined) throw new Error("Recall delivery acknowledgment port missing");
          acknowledge = async (issued, captured, settledEnrichment, passageProjection, verifiedDelivery) => {
            params.abortSignal?.throwIfAborted();
            const settled = await port.acknowledge!(
              preparationId, issued, captured, params.abortSignal, settledEnrichment, passageProjection, verifiedDelivery
            );
            applyAcknowledgedDelivery(executionReceipt, settled, verifiedDelivery, preparedActual);
            preparedActual = settled?.actual ?? preparedActual;
          };
          discard = async () => { await port.discard!(preparationId); };
        }
        preparedActual = response.execution_receipt?.actual;
        executionReceipt = banked(response.execution_receipt);
        const recalled = portIndexAndPreviews(response, takeFinalization(governed.budget).meter, params.defer_delivery === true);
        previews = recalled.previews;
        preparedPreviewKeys = recalled.previewKeys;
        retainedKeySlots = recalled.keySlotBytes;
        sourceMetadata = recalled.source_metadata;
        memberIndex = response.member_index;
        passageEnrichment = response.passage_enrichment;
        continuityByLabel = response.continuity_by_label;
        directoryAttributionByLabel = response.directory_attribution_by_label;
        return recalled.index;
      }
      const executed = runLocal(governedRequest, { issue: "defer" });
      executedReceiptAfterIssue = executed.execution_receipt;
      const recalled = executed.index;
      discard = async () => { discardPreparedIndexState(recalled); };
      preparedActual = executed.execution_receipt.actual;
      executionReceipt = banked(executed.execution_receipt);
      takeFinalization(governed.budget);
      issueDeferred = executed.issue;
      preparedId = executed.delivery_id;
      memberIndex = executed.surface?.member_index;
      continuityByLabel = executed.surface?.continuity_by_label;
      directoryAttributionByLabel = executed.surface?.directory_attribution_by_label;
      previews = captureIndexPreviews(recalled, governedRequest.readers, governedRequest.workspace_id);
      sourceMetadata = captureIndexSourceMetadata(recalled);
      passageEnrichment = captureIndexPassageEnrichment(recalled);
      return recalled;
    }, params.continuation?.continuation_id);
    const { meter: verificationMeter, priorWork: priorVerificationWork } = finalization!;
    acknowledge ??= async (issued, captured, settledEnrichment, _passageProjection, verifiedDelivery) => {
      params.abortSignal?.throwIfAborted();
      const effectiveEnrichment = settledEnrichment !== undefined ? settledEnrichment : passageEnrichment;
      issueDeferred?.({ index: issued, previews: captured, metadata: sourceMetadata,
        ...(effectiveEnrichment === undefined ? {} : { passageEnrichment: effectiveEnrichment }) });
      applyAcknowledgedDelivery(executionReceipt, executedReceiptAfterIssue, verifiedDelivery, preparedActual);
      preparedActual = executedReceiptAfterIssue?.actual ?? preparedActual;
    };
    const settledDeliveryId = preparedId ?? issuedDeliveryIdOf(index);
    const actual = executionReceipt?.actual;
    const priorDeliveryBytes = executionReceipt?.task_delivery_retained_bytes;
    const buildFinalTaskReceipt = (deliveryId: string | undefined, dir: typeof memberIndex) =>
      verifyTaskDeliveryForExecution({
        input: governedRequest, index, priorReceipt: taskPrior,
        previews, metadata: sourceMetadata, governance,
        deliveryId, memberIndex: dir, passageEnrichment, continuityByLabel,
        directoryAttributionByLabel, actual, authoritativeBudgetWork: priorVerificationWork, verificationMeter,
        requestDigest: taskPrior?.request_digest ?? recallDeliveryIdentity(governedRequest).request_digest,
        programKind: governedRequest.enumeration_policy ?? "native_query",
        ...(executionReceipt?.verified_scope_certificate === undefined ? {} : { verifiedScopeCertificate: executionReceipt.verified_scope_certificate }),
        ...(executionReceipt?.verified_session === undefined ? {} : { verifiedSession: executionReceipt.verified_session }),
        verifiedNavigationGains: executionReceipt?.verified_navigation_gains,
        priorDeliveryRetainedBytes: priorDeliveryBytes
      });
    let serviceDelivery: VerifiedRecallDelivery | undefined;
    let serviceDeliveryBytes = 0;
    if (sent.task_evidence !== undefined && executionReceipt !== undefined) {
      let final = buildFinalTaskReceipt(settledDeliveryId, memberIndex);
      const first = final;
      if (final !== undefined && final.status !== "fit" && (memberIndex?.length ?? 0) > 0) {
        memberIndex = undefined;
        final = buildFinalTaskReceipt(settledDeliveryId, undefined);
      }
      if (final !== undefined && final.status !== "fit") {
        if (final.status === "interrupted") throw framingInterruption(final.resource, undefined, final.cause);
        if (first?.status === "interrupted") throw framingInterruption(first.resource, undefined, first.cause);
        throw pageResourceRefusal({
          message: "Recall output budget cannot carry its required public envelope",
          available_bytes: final.receipt.resource_vector.max_encoded_bytes,
          required_bytes: final.receipt.resource_vector.wire_bytes
        });
      }
      if (final !== undefined) {
        serviceDelivery = { task_delivery_receipt: final.receipt, verified_session: final.session };
        serviceDeliveryBytes = final.retainedBytes;
        // The local issue closure still owns its cost receipt. The verified
        // service delivery replaces its page data before candidate encoding.
        if (executedReceiptAfterIssue !== undefined) {
          Object.assign(executedReceiptAfterIssue, { task_delivery_receipt: undefined, verified_session: undefined });
        }
        Object.assign(executionReceipt, { task_delivery_receipt: undefined, verified_session: undefined });
        taskPrior = undefined;
        if (priorDeliveryBytes !== undefined) {
          recordRecallFinalizationCost(executionReceipt, priorVerificationWork, 0, 0, -priorDeliveryBytes);
          Object.assign(executionReceipt, { task_delivery_retained_bytes: undefined });
        }
      }
    }
    // The public encoder already verifies payload completeness from these
    // previews. Its wire and projections end before service candidates are built.
    const beforeResult = verificationMeter.bytes;
    const encoded = encodeRecallResult(index, previews, governance, sourceMetadata, verificationMeter);
    const resultBytes = beforeResult - verificationMeter.bytes;
    if (serviceDelivery !== undefined) {
      Object.assign(executionReceipt!, serviceDelivery, { task_delivery_retained_bytes: serviceDeliveryBytes });
    }
    recordRecallFinalizationCost(executionReceipt, priorVerificationWork, verificationMeter.spentWork,
      verificationMeter.spentBytes, resultBytes + serviceDeliveryBytes + retainedKeySlots);
    finalization = undefined;
    if (!params.defer_delivery) await acknowledge(encoded.index, previews, undefined, undefined, serviceDelivery);
    const issuedDeliveryId = settledDeliveryId ?? issuedDeliveryIdOf(index);
    return {
      ...encoded,
      provider_calls: sumPreparedProviderCalls(sent.prepared_query),
      execution_receipt: executionReceipt,
      ...(preparedPreviewKeys === undefined ? {} : { prepared_preview_keys: preparedPreviewKeys }),
      ...(params.defer_delivery ? { acknowledge_delivery: acknowledge, discard_delivery: discard ?? (async () => {}) } : {}),
      ...(issuedDeliveryId === undefined ? {} : { issued_delivery_id: issuedDeliveryId }),
      ...(memberIndex === undefined ? {} : { member_index: memberIndex }),
      ...(passageEnrichment === undefined ? {} : { passage_enrichment: passageEnrichment }),
      ...(continuityByLabel === undefined ? {} : { continuity_by_label: continuityByLabel }),
      ...(directoryAttributionByLabel === undefined ? {} : { directory_attribution_by_label: directoryAttributionByLabel })
    };
  } catch (error) {
    try { await discard?.(); } catch { /* Preserve the original delivery failure. */ }
    if (error instanceof SourceSemanticResourceExhausted) {
      error = framingInterruption(error.constraints?.memory === undefined ? "work" : "memory", undefined, error);
    }
    if (finalization !== undefined) {
      recordRecallFinalizationCost(executionReceipt, finalization.priorWork, finalization.meter.spentWork, finalization.meter.spentBytes);
    }
    if (executionReceipt === undefined && admissionCost !== undefined && error instanceof CoreError &&
      error.details?.execution_receipt !== undefined) {
      const incurred = banked(error.details.execution_receipt as ConditionalFieldExecutionReceipt);
      throw new CoreError(error.code, error.message, {
        subCode: error.subCode, details: { ...error.details, execution_receipt: incurred }, cause: error
      });
    }
    throw executionReceipt === undefined ? error : attachIncurredExecutionReceipt(error, executionReceipt);
  }
}

function portIndexAndPreviews(
  recalled: ConditionalFieldRecallPortResult, meter: SourceSemanticResourceLedger, retainPreviewKeys: boolean
): Readonly<{ readonly index: InformationIndex; readonly previews: Map<string, string>;
  readonly previewKeys?: ConditionalFieldRecallResult["prepared_preview_keys"]; readonly keySlotBytes: number;
  readonly source_metadata: Readonly<Record<string, RecallSourceMetadata>> }> {
  const entries = recalled.index.entries;
  const keySlotBytes = retainPreviewKeys ? 64 + entries.length * 8 : 0;
  meter.charge(1 + entries.length, 64 + entries.length * 64 + keySlotBytes, "recall worker preview lookup");
  if (recalled.issued_delivery_id !== undefined) {
    bindIssuedDeliveryId(recalled.index, recalled.issued_delivery_id);
  }
  const previews = new Map<string, string>();
  const keys = retainPreviewKeys ? new Array<string | undefined>(entries.length) : undefined;
  for (const [slot, entry] of entries.entries()) {
    const key = indexEntryCacheKey(entry);
    const id = indexMemoryObjectId(entry);
    const preview = recalled.previews[key] ?? (id === undefined ? undefined : recalled.previews[id]);
    if (typeof preview === "string") {
      previews.set(key, preview);
      if (keys !== undefined) keys[slot] = key;
    }
  }
  return {
    index: recalled.index,
    previews,
    keySlotBytes,
    ...(keys === undefined ? {} : { previewKeys: Object.freeze({ entries, keys: Object.freeze(keys), previews }) }),
    source_metadata: recalled.source_metadata ?? {}
  };
}
