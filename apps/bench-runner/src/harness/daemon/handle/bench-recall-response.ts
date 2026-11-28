import type { AlayaDaemonRuntime } from "@do-soul/alaya";
import { encodeIndexResults, frameEncodedIndex, type ConditionalFieldExecutionReceipt } from "@do-soul/alaya-core";
import {
  InformationIndexSchema,
  indexEntryCacheKey,
  RequestBudgetSchema,
  SoulMemorySearchResponseSchema,
  sameRecallTarget,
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
  const row = receipt as Record<string, unknown>;
  if (typeof row.rss_bytes === "number" && row.rss_sampling_method === BENCH_RSS_SAMPLING_METHOD) {
    return receipt;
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
  requestBudget: RequestBudget
): SoulMemorySearchResponse & {
  readonly diagnostics?: unknown;
  readonly provider_calls: 0;
  readonly garden_enqueue: 0;
  readonly request_budget: RequestBudget;
  readonly execution_receipt: ConditionalFieldExecutionReceipt;
} {
  const budget = RequestBudgetSchema.parse(requestBudget);
  const index = frameEncodedIndex(validateBenchRecallIndex(recallResult, budget), results);
  const receipt = recallResult.execution_receipt;
  const taskReceipt = receipt !== undefined && typeof receipt === "object" &&
    "task_delivery_receipt" in receipt
    ? receipt.task_delivery_receipt
    : undefined;
  const response = SoulMemorySearchResponseSchema.parse({
    delivery_id: deliveryId,
    protocol_version: 1,
    results,
    index,
    active_constraints: recallResult.active_constraints,
    active_constraints_count: recallResult.active_constraints_count,
    active_constraints_completeness: recallResult.active_constraints_completeness,
    total_count: results.length,
    degradation_reason: recallResult.degradation_reason
  });
  const withTaskSurface = SoulMemorySearchResponseSchema.safeParse({
    ...response,
    ...(recallResult.member_index === undefined ? {} : { member_index: recallResult.member_index }),
    ...(taskReceipt === undefined ? {} : { task_delivery_receipt: taskReceipt })
  });
  const parsed = withTaskSurface.success ? withTaskSurface.data : response;
  return {
    ...parsed,
    // The receipt schema retains the declared preparation state and refuses an
    // unparseable one, so this literal is the measured zero admitted above, not
    // a substitute for missing preparation evidence.
    provider_calls: 0,
    garden_enqueue: recallResult.garden_enqueue,
    request_budget: budget,
    execution_receipt: ConditionalFieldExecutionReceiptSchema.parse(
      receiptWithHandleRss(recallResult.execution_receipt)
    ),
    ...(recallResult.diagnostics === undefined ? {} : { diagnostics: recallResult.diagnostics })
  };
}
