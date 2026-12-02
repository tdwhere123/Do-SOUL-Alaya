import type { AlayaDaemonRuntime } from "@do-soul/alaya";
import {
  bindCallerTaskEvidence,
  createRecallVerificationMeter,
  encodeIndexResults,
  encodeRecallPageResponse,
  frameEncodedIndex,
  materializeRecallWire,
  recallFramingInterruption,
  recallPageResourceRefusal,
  spentRecallRequestWork,
  verifyFinalRecallDelivery,
  type ConditionalFieldExecutionReceipt
} from "@do-soul/alaya-core";
import {
  AlayaError,
  InformationIndexSchema,
  indexEntryCacheKey,
  RequestBudgetSchema,
  SoulMemorySearchResponseSchema,
  SourceSemanticResourceExhausted,
  sameRecallTarget,
  type CallerTaskEvidenceRequest,
  type InformationIndex,
  type MemorySearchResult,
  type RecallPolicy,
  type RequestBudget,
  type SoulMemorySearchResponse
} from "@do-soul/alaya-protocol";
import { sourceMetadataForRecallResult } from "@do-soul/alaya/recall/index-response";
import { ConditionalFieldExecutionReceiptSchema, executionBindingMismatch,
  type ExpectedConditionalFieldRequest
} from "../../../runs/measurement/conditional-field-request-binding.js";

/** Independent RSS sample from the live process; never a guessed envelope constant. */
export const BENCH_RSS_SAMPLING_METHOD = "process.memoryUsage().rss" as const;

type BenchRecallServiceResult = Awaited<
  ReturnType<AlayaDaemonRuntime["services"]["recallService"]["recall"]>
>;

export function sampleBenchHandleRss(): Readonly<{
  readonly rss_bytes: number;
  readonly rss_sampling_method: typeof BENCH_RSS_SAMPLING_METHOD;
}> {
  return { rss_bytes: process.memoryUsage().rss, rss_sampling_method: BENCH_RSS_SAMPLING_METHOD };
}

function receiptWithHandleRss(receipt: unknown): unknown {
  if (receipt === null || typeof receipt !== "object") return receipt;
  // Strip the verifier's internal provenance before validating the bench receipt.
  const { verified_navigation_gains: _privateProof, ...row } = receipt as Record<string, unknown>;
  if (typeof row.rss_bytes === "number" && row.rss_sampling_method === BENCH_RSS_SAMPLING_METHOD) {
    return row;
  }
  const sample = sampleBenchHandleRss();
  return {
    ...row,
    rss_bytes: typeof row.rss_bytes === "number" ? row.rss_bytes : sample.rss_bytes,
    rss_sampling_method: row.rss_sampling_method === undefined
      ? sample.rss_sampling_method
      : row.rss_sampling_method
  };
}

export function validateBenchRecallIndex(result: BenchRecallServiceResult, budget?: RequestBudget,
  expected?: ExpectedConditionalFieldRequest): InformationIndex {
  const index = InformationIndexSchema.parse(result.index);
  const receipt = ConditionalFieldExecutionReceiptSchema.parse(receiptWithHandleRss(result.execution_receipt));
  if (index.query_id !== receipt.query_id || index.snapshot_id !== receipt.snapshot_id
    || index.interpretation_id !== receipt.interpretation_id || index.as_of !== receipt.interpretation_clock) {
    throw new Error("conditional field index contradicts executed request identity");
  }
  if (expected !== undefined && executionBindingMismatch(receipt, expected) !== null) {
    throw new Error("conditional field execution differs from the invoked request");
  }
  if (result.provider_calls !== 0 || result.garden_enqueue !== 0) {
    throw new Error("conditional field Recall requires observed zero provider calls and Garden enqueue");
  }
  if (budget !== undefined && index.representation.page_budget !== budget.page_budget) {
    throw new Error("conditional field Recall response page budget differs from the sent request");
  }
  return index;
}

export function encodeBenchRecallResults(
  result: BenchRecallServiceResult,
  policy: RecallPolicy,
  requestBudget?: RequestBudget,
  expected?: ExpectedConditionalFieldRequest
): readonly MemorySearchResult[] {
  const index = validateBenchRecallIndex(result, requestBudget, expected);
  const previews = new Map(index.entries.flatMap((entry) => {
    const candidate = result.candidates.find((row) =>
      (entry.object_id !== undefined && row.object_id === entry.object_id)
      || (row.target !== undefined && sameRecallTarget(row.target, entry.target)));
    return candidate === undefined ? [] : [[indexEntryCacheKey(entry), candidate.content_preview] as const];
  }));
  const metadata = sourceMetadataForRecallResult(result);
  return encodeIndexResults(index, previews, policy.fine_assessment.budgets.max_total_tokens, metadata);
}

export function buildBenchRecallResponse(
  deliveryId: string,
  results: readonly MemorySearchResult[],
  recallResult: BenchRecallServiceResult,
  requestBudget: RequestBudget,
  taskEvidence?: CallerTaskEvidenceRequest
): SoulMemorySearchResponse & {
  readonly diagnostics?: unknown;
  readonly provider_calls: 0;
  readonly garden_enqueue: 0;
  readonly request_budget: RequestBudget;
  readonly execution_receipt: ConditionalFieldExecutionReceipt;
} {
  const budget = RequestBudgetSchema.parse(requestBudget);
  const receipt = recallResult.execution_receipt;
  const taskReceipt = receipt?.task_delivery_receipt;
  if (taskReceipt !== undefined && taskReceipt.delivery_id !== deliveryId) {
    throw new AlayaError("CONFLICT", `bench recall delivery_id (${deliveryId}) contradicts task_delivery_receipt (${taskReceipt.delivery_id})`);
  }
  if (taskReceipt !== undefined && taskEvidence === undefined) {
    throw new AlayaError("VALIDATION", "bench recall task_delivery_receipt requires caller task_evidence for final envelope verification");
  }
  const priorWorkUnits = spentRecallRequestWork(receipt?.actual, taskReceipt?.resource_vector.work_units_spent);
  const verificationMeter = taskReceipt === undefined ? undefined :
    createRecallVerificationMeter(receipt?.requested_budget, priorWorkUnits, receipt?.actual?.retained_bytes_current);
  const responseInput = {
    delivery_id: deliveryId,
    protocol_version: 1,
    results,
    active_constraints: recallResult.active_constraints,
    active_constraints_count: recallResult.active_constraints_count,
    active_constraints_completeness: recallResult.active_constraints_completeness,
    total_count: results.length,
    degradation_reason: recallResult.degradation_reason,
    ...(recallResult.member_index === undefined ? {} : { member_index: recallResult.member_index })
  };
  const materialize = <T>(run: () => T): T => {
    if (verificationMeter === undefined) return run();
    try {
      return materializeRecallWire({ ...responseInput, index: recallResult.index }, verificationMeter, run);
    } catch (error) {
      if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
      const cause = recallFramingInterruption(error.constraints?.memory === undefined ? "work" : "memory");
      throw new AlayaError("RESOURCE_EXHAUSTED", "Bench recall exhausted its allowance before issuing the page", { cause });
    }
  };
  const { index, response } = materialize(() => {
    const index = frameEncodedIndex(validateBenchRecallIndex(recallResult, budget), results);
    return { index, response: SoulMemorySearchResponseSchema.parse({ ...responseInput, index }) };
  });
  let verifiedTaskReceipt = taskReceipt;
  let verifiedSession = receipt?.verified_session;
  if (taskReceipt !== undefined && receipt !== undefined) {
    const maxEncodedBytes = taskReceipt.resource_vector.max_encoded_bytes;
    const maxTotalTokens = taskReceipt.resource_vector.max_total_tokens;
    const wireEnvelope = materialize(() => encodeRecallPageResponse({
      delivery_id: deliveryId,
      index,
      results,
      active_constraints: recallResult.active_constraints ?? [],
      active_constraints_count: recallResult.active_constraints_count ?? null,
      active_constraints_completeness: recallResult.active_constraints_completeness ?? "incomplete",
      degradation_reason: recallResult.degradation_reason ?? null,
      ...(recallResult.member_index === undefined ? {} : { member_index: recallResult.member_index })
    }));
    const verification = verifyFinalRecallDelivery({
      payload: response,
      companionWire: wireEnvelope,
      workspaceId: receipt.workspace_id,
      snapshotId: index.snapshot_id,
      taskEvidence: bindCallerTaskEvidence(taskEvidence!),
      priorReceipt: taskReceipt,
      ...(receipt.verified_scope_certificate === undefined ? {} : { verifiedScopeCertificate: receipt.verified_scope_certificate }),
      ...(receipt.verified_session === undefined ? {} : { verifiedSession: receipt.verified_session }),
      verifiedNavigationGains: receipt.verified_navigation_gains,
      captureVerifiedSession: (session) => { verifiedSession = session; },
      priorWorkUnits,
      meter: verificationMeter,
      maxEncodedBytes,
      maxTotalTokens,
      pageBudget: budget.page_budget,
      providerCalls: recallResult.provider_calls
    });
    if (verification.status === "interrupted") {
      throw new AlayaError("RESOURCE_EXHAUSTED", "Bench recall exhausted its allowance before issuing the page", {
        cause: recallFramingInterruption(verification.resource)
      });
    }
    if (verification.status === "overflow") throw recallPageResourceRefusal({
      message: "Bench recall output budget cannot carry its required public envelope",
      available_bytes: maxEncodedBytes, required_bytes: verification.receipt.resource_vector.wire_bytes
    });
    verifiedTaskReceipt = verification.receipt;
  }
  const parsedExecutionReceipt = ConditionalFieldExecutionReceiptSchema.parse(
    receiptWithHandleRss(verifiedTaskReceipt === undefined || recallResult.execution_receipt === undefined
      ? recallResult.execution_receipt
      : { ...recallResult.execution_receipt, task_delivery_receipt: verifiedTaskReceipt,
        ...(verifiedSession === undefined ? {} : { verified_session: verifiedSession }) })
  );
  return {
    ...response,
    ...(verifiedTaskReceipt === undefined ? {} : { task_delivery_receipt: verifiedTaskReceipt }),
    // The receipt schema retains the declared preparation state and refuses an
    // unparseable one, so this literal is the measured zero admitted above, not
    // a substitute for missing preparation evidence.
    provider_calls: 0,
    garden_enqueue: recallResult.garden_enqueue,
    request_budget: budget,
    execution_receipt: parsedExecutionReceipt,
    ...(recallResult.diagnostics === undefined ? {} : { diagnostics: recallResult.diagnostics })
  };
}
