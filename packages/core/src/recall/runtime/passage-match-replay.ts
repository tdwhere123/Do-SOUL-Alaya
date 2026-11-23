import {
  SoulRecallPassageResponseSchema,
  indexEntryCacheKey,
  projectPassageRecallResponse,
  renderPassageRecallText,
  type InformationIndex
} from "@do-soul/alaya-protocol";
import { preparedDeliveryId } from "./index-continuation.js";
import { recallRetentionBytes } from "./recall-execution-retention.js";
import { encodeIndexResults, encodeRecallPageResponse } from "./recall-page-encoding.js";
import { deliveryBudgetOf, type RecallPageFit } from "./recall-page-fit.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";

type ProjectPassageRecallOptions = NonNullable<Parameters<typeof projectPassageRecallResponse>[1]>;
export type PassageItemEnrichment = NonNullable<ProjectPassageRecallOptions["enrichmentByEntryKey"]>[string];
export type PassageItemEnrichmentFragment = NonNullable<PassageItemEnrichment["extra_fragments"]>[number];

export type PassagePageEnrichmentAttempt = Readonly<{
  readonly entry_key: string;
  readonly root_id: string;
  readonly match: Readonly<{ readonly start_byte: number; readonly end_byte: number }>;
  readonly base_span: Readonly<{ readonly content_start: number; readonly content_end: number }>;
  readonly verified_occurrence?: Readonly<{
    readonly occurrence_id: string;
    readonly start_byte: number;
    readonly end_byte: number;
    readonly recorded_role: string | null;
  }>;
  readonly read_window?: Readonly<{
    readonly content_start: number;
    readonly content_end: number;
    readonly bytes_read: number;
  }>;
  readonly open_at?: number;
  readonly tried_caps: readonly number[];
  readonly rejected_reasons: readonly string[];
  readonly accepted_fragment?: Readonly<{ readonly start_byte: number; readonly end_byte: number; readonly bytes: number }>;
}>;

export type PassageEnrichmentCapture = Readonly<{
  readonly settled_base: Readonly<{
    readonly index: InformationIndex;
    readonly previews: readonly (readonly [string, string])[];
    readonly metadata: Readonly<Record<string, RecallSourceMetadata>>;
    readonly bytes: number;
    readonly result_count: number;
    readonly used_row_bytes: number;
    readonly base_passage_json_bytes: number;
    readonly base_passage_text_bytes: number;
  }>;
  readonly allowance: Readonly<{
    readonly max_total_tokens: number;
    readonly max_encoded_bytes: number;
    readonly remaining_work: number;
    readonly remaining_memory_bytes: number;
    readonly retention_bytes: number;
  }>;
  readonly by_entry_key: Readonly<Record<string, PassageItemEnrichment>>;
  readonly attempts: readonly PassagePageEnrichmentAttempt[];
  readonly representation: Readonly<{
    readonly response_view: "passage";
    readonly disclosure_codec: "default" | "page_delta";
    readonly page_budget: number;
    readonly first_recorded_message_only: boolean;
    readonly final_passage_json_bytes: number;
    readonly final_passage_text_bytes: number;
    readonly enrichment_retention_bytes: number;
  }>;
}>;

export type BudgetTracker = {
  remainingRowBytes: number;
  remainingEnvelopeBytes: number;
  basePassageJsonBytes: number;
  basePassageTextBytes: number;
  remainingWork: number;
  retainedEnrichmentBytes: number;
  readonly maxEncodedBytes: number;
  readonly availableSourceMemory: number;
  readonly availableRetentionBytes: number;
};

export type CandidateMeasure =
  | Readonly<{
      readonly fits: true;
      readonly rowCharge: number;
      readonly envelopeDelta: number;
      readonly jsonBytes: number;
      readonly textBytes: number;
      readonly retentionBytes: number;
    }>
  | Readonly<{ readonly fits: false; readonly reason: string }>;

/** Measure settled passage base JSON, rendered text, and row budget bytes before additive enrichment. */
export function encodePassageBase(
  fitted: RecallPageFit,
  request: ConditionalFieldRecallRequest,
  requestDigest: string,
  firstRecordedMessageOnly: boolean
) {
  const budget = deliveryBudgetOf(request);
  const baseResults = encodeIndexResults(
    fitted.index,
    fitted.previews,
    budget.max_total_tokens,
    fitted.metadata,
    undefined,
    undefined,
    {
      dependency_byte_limit: Number.MAX_SAFE_INTEGER,
      ...(firstRecordedMessageOnly ? { first_recorded_message_only: true } : {})
    }
  );
  const baseUsedRowBytes = baseResults.reduce((sum, row) => sum + row.budget_state.token_estimate, 0);
  const baseWire = encodeRecallPageResponse({
    delivery_id: `delivery_${preparedDeliveryId(requestDigest, fitted.index)}`,
    index: fitted.index,
    results: baseResults,
    active_constraints: request.governance?.constraints ?? [],
    active_constraints_count: request.governance?.total_count ?? null,
    active_constraints_completeness: request.governance?.completeness ?? "incomplete",
    degradation_reason: null
  });
  const basePassage = projectPassageRecallResponse(baseWire);
  const basePassageJsonBytes = Buffer.byteLength(JSON.stringify(basePassage), "utf8");
  const basePassageTextBytes = Buffer.byteLength(renderPassageRecallText(basePassage), "utf8");
  return { budget, baseResults, baseUsedRowBytes, baseWire, basePassageJsonBytes, basePassageTextBytes };
}

/** Measure JSON, rendered text, and retention deltas for a candidate enrichment map. */
export function measureCandidateEnrichment(params: Readonly<{
  readonly baseWire: ReturnType<typeof encodeRecallPageResponse>;
  readonly candidateMap: Readonly<Record<string, PassageItemEnrichment>>;
  readonly fragBytes: number;
  readonly tracker: BudgetTracker;
}>): CandidateMeasure {
  const { baseWire, candidateMap, fragBytes, tracker } = params;
  const retentionBytes = recallRetentionBytes(candidateMap);
  if (retentionBytes > tracker.availableRetentionBytes) {
    return { fits: false, reason: "retention_budget_exceeded" };
  }
  const candidatePassage = projectPassageRecallResponse(baseWire, { enrichmentByEntryKey: candidateMap });
  const jsonBytes = Buffer.byteLength(JSON.stringify(candidatePassage), "utf8");
  const textBytes = Buffer.byteLength(renderPassageRecallText(candidatePassage), "utf8");
  const jsonDelta = Math.max(0, jsonBytes - tracker.basePassageJsonBytes);
  const textDelta = Math.max(0, textBytes - tracker.basePassageTextBytes);
  const rowCharge = Math.max(fragBytes, jsonDelta);
  const envelopeDelta = Math.max(jsonDelta, textDelta);
  if (rowCharge > tracker.remainingRowBytes) return { fits: false, reason: "row_budget_exceeded" };
  if (
    envelopeDelta > tracker.remainingEnvelopeBytes ||
    jsonBytes > tracker.maxEncodedBytes ||
    textBytes > tracker.maxEncodedBytes
  ) {
    return { fits: false, reason: "envelope_budget_exceeded" };
  }
  return { fits: true, rowCharge, envelopeDelta, jsonBytes, textBytes, retentionBytes };
}

export function commitTrackerFit(tracker: BudgetTracker, measure: Extract<CandidateMeasure, { readonly fits: true }>): void {
  tracker.remainingRowBytes -= measure.rowCharge;
  tracker.remainingEnvelopeBytes -= measure.envelopeDelta;
  tracker.basePassageJsonBytes = measure.jsonBytes;
  tracker.basePassageTextBytes = measure.textBytes;
  tracker.retainedEnrichmentBytes = measure.retentionBytes;
}

/** Refit retained passage enrichment cleanly under the current replay allowance. */
export function refitPassageEnrichment(params: Readonly<{
  readonly enrichment: Readonly<Record<string, PassageItemEnrichment>> | undefined;
  readonly fitted: RecallPageFit;
  readonly request: ConditionalFieldRecallRequest;
  readonly requestDigest: string;
  readonly remainingMemoryBytes: number;
  readonly firstRecordedMessageOnly?: boolean;
}>): Readonly<Record<string, PassageItemEnrichment>> | undefined {
  const { enrichment, fitted, request, requestDigest, remainingMemoryBytes } = params;
  if (request.response_view !== "passage" || enrichment === undefined) return undefined;
  const keys = Object.keys(enrichment);
  if (keys.length === 0) return undefined;
  try {
    const base = encodePassageBase(fitted, request, requestDigest, params.firstRecordedMessageOnly === true);
    const tracker: BudgetTracker = {
      remainingRowBytes: Math.max(0, base.budget.max_total_tokens - base.baseUsedRowBytes),
      remainingEnvelopeBytes: Math.max(0, base.budget.max_encoded_bytes - fitted.bytes),
      basePassageJsonBytes: base.basePassageJsonBytes,
      basePassageTextBytes: base.basePassageTextBytes,
      remainingWork: 0,
      retainedEnrichmentBytes: 0,
      maxEncodedBytes: base.budget.max_encoded_bytes,
      availableSourceMemory: Math.max(0, remainingMemoryBytes),
      availableRetentionBytes: Math.max(0, remainingMemoryBytes)
    };
    const refitted: Record<string, PassageItemEnrichment> = {};
    for (const entry of fitted.index.entries) {
      const key = indexEntryCacheKey(entry);
      const item = enrichment[key];
      if (item === undefined) continue;
      if (item.extra_fragments !== undefined && item.extra_fragments.length > 0) {
        const fragBytes = item.extra_fragments.reduce((sum, f) => sum + (f.end_byte - f.start_byte), 0);
        const fullMeasure = measureCandidateEnrichment({
          baseWire: base.baseWire,
          candidateMap: { ...refitted, [key]: item },
          fragBytes,
          tracker
        });
        if (fullMeasure.fits) {
          refitted[key] = item;
          commitTrackerFit(tracker, fullMeasure);
          continue;
        }
      }
      if (item.open_at !== undefined) {
        const openAtOnly = { open_at: item.open_at };
        const openAtMeasure = measureCandidateEnrichment({
          baseWire: base.baseWire,
          candidateMap: { ...refitted, [key]: openAtOnly },
          fragBytes: 0,
          tracker
        });
        if (openAtMeasure.fits) {
          refitted[key] = openAtOnly;
          commitTrackerFit(tracker, openAtMeasure);
        }
      }
    }
    return Object.keys(refitted).length === 0 ? undefined : refitted;
  } catch {
    return undefined;
  }
}

/** Deterministic simulator validation of captured `passage_enrichment` against its settled base and allowance. */
export function verifyPassageEnrichmentReplay(
  capture: PassageEnrichmentCapture,
  request: Pick<ConditionalFieldRecallRequest, "governance">,
  requestDigest: string
): Readonly<{ readonly valid: true; readonly passage: ReturnType<typeof projectPassageRecallResponse> } | { readonly valid: false; readonly reason: string }> {
  try {
    const { settled_base, allowance, by_entry_key, attempts, representation } = capture;
    if (representation.response_view !== "passage") {
      return { valid: false, reason: "invalid passage_enrichment representation view" };
    }
    const previews = new Map(settled_base.previews);
    const baseResults = encodeIndexResults(
      settled_base.index,
      previews,
      allowance.max_total_tokens,
      settled_base.metadata,
      undefined,
      undefined,
      {
        dependency_byte_limit: Number.MAX_SAFE_INTEGER,
        ...(representation.first_recorded_message_only ? { first_recorded_message_only: true } : {})
      }
    );
    const usedRowBytes = baseResults.reduce((sum, row) => sum + row.budget_state.token_estimate, 0);
    if (usedRowBytes !== settled_base.used_row_bytes) {
      return { valid: false, reason: "passage_enrichment settled_base used_row_bytes mismatch" };
    }
    const baseWire = encodeRecallPageResponse({
      delivery_id: `delivery_${preparedDeliveryId(requestDigest, settled_base.index)}`,
      index: settled_base.index,
      results: baseResults,
      active_constraints: request.governance?.constraints ?? [],
      active_constraints_count: request.governance?.total_count ?? null,
      active_constraints_completeness: request.governance?.completeness ?? "incomplete",
      degradation_reason: null
    });
    const basePassage = projectPassageRecallResponse(baseWire);
    const baseJsonBytes = Buffer.byteLength(JSON.stringify(basePassage), "utf8");
    const baseTextBytes = Buffer.byteLength(renderPassageRecallText(basePassage), "utf8");
    if (baseJsonBytes !== settled_base.base_passage_json_bytes || baseTextBytes !== settled_base.base_passage_text_bytes) {
      return { valid: false, reason: "passage_enrichment settled_base passage byte mismatch" };
    }
    const enrichedPassage = SoulRecallPassageResponseSchema.parse(
      projectPassageRecallResponse(baseWire, { enrichmentByEntryKey: by_entry_key })
    );
    const finalJsonBytes = Buffer.byteLength(JSON.stringify(enrichedPassage), "utf8");
    const finalTextBytes = Buffer.byteLength(renderPassageRecallText(enrichedPassage), "utf8");
    if (
      finalJsonBytes !== representation.final_passage_json_bytes ||
      finalTextBytes !== representation.final_passage_text_bytes
    ) {
      return { valid: false, reason: "passage_enrichment final passage byte mismatch" };
    }
    if (finalJsonBytes > allowance.max_encoded_bytes || finalTextBytes > allowance.max_encoded_bytes) {
      return { valid: false, reason: "passage_enrichment exceeds max_encoded_bytes" };
    }
    for (const attempt of attempts) {
      const entryEnrich = by_entry_key[attempt.entry_key];
      if (entryEnrich === undefined) continue;
      if (attempt.verified_occurrence === undefined) {
        return { valid: false, reason: "passage_enrichment emitted without verified_occurrence" };
      }
      const occ = attempt.verified_occurrence;
      if (entryEnrich.open_at !== undefined && (entryEnrich.open_at < occ.start_byte || entryEnrich.open_at >= occ.end_byte)) {
        return { valid: false, reason: "passage_enrichment open_at outside verified_occurrence" };
      }
      for (const frag of entryEnrich.extra_fragments ?? []) {
        if (frag.start_byte < occ.start_byte || frag.end_byte > occ.end_byte) {
          return { valid: false, reason: "passage_enrichment fragment outside verified_occurrence" };
        }
      }
    }
    return { valid: true, passage: enrichedPassage };
  } catch (error) {
    return { valid: false, reason: error instanceof Error ? error.message : "passage_enrichment replay verification failed" };
  }
}
