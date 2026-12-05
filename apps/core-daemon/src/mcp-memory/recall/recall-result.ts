import { indexEntryCacheKey, type InformationIndex, type MemorySearchResult, type RecallCandidate,
  type SoulMemorySearchDegradationReason, type SourceSemanticResourceLedger } from "@do-soul/alaya-protocol";
import { mapEmbeddingProviderDiagnosticToMcpReason, measureRecallSurfaceEnvelope,
  type ConditionalFieldRecallResult, type RecallPageSourceMetadata } from "@do-soul/alaya-core";

/** ACK borrows the issued strings and owns the map and its canonical identity keys. */
export function prepareRecallAcknowledgmentPreviews(index: InformationIndex, results: readonly Pick<MemorySearchResult, "payload_available" | "content_preview">[],
  meter: SourceSemanticResourceLedger, prepared?: ConditionalFieldRecallResult["prepared_preview_keys"]): ReadonlyMap<string, string> {
  const phase = "recall acknowledgment previews";
  meter.charge(1 + index.entries.length, 0, phase);
  const source = prepared?.entries === index.entries && prepared.previews.size ===
    prepared.candidates.reduce((sum, row) => sum + Number(row.payload_available === true), 0) ? prepared : undefined;
  let keys = source?.previews.keys();
  if (source !== undefined && index.entries.every((_, offset) => {
    const row = results[offset];
    const key = source.candidates[offset]?.payload_available === true ? keys!.next().value : undefined;
    if (row?.payload_available !== true) return key === undefined;
    meter.charge(Math.ceil(row.content_preview.length / 1024), 0, phase);
    return key !== undefined && source.previews.get(key) === row.content_preview;
  })) return source.previews;
  meter.charge(1, 64, phase);
  const previews = new Map<string, string>();
  keys = source?.previews.keys();
  for (const [offset, entry] of index.entries.entries()) {
    const row = results[offset];
    const retainedKey = source?.candidates[offset]?.payload_available === true ? keys!.next().value : undefined;
    if (row?.payload_available !== true) continue;
    meter.charge(1, 64, phase);
    if (retainedKey !== undefined) {
      previews.set(retainedKey, row.content_preview);
      continue;
    }
    let keyAllocation = 0;
    const key = indexEntryCacheKey(entry, fields => {
      const { jsonBytes } = measureRecallSurfaceEnvelope(fields, meter);
      // Sorting changes key order only. Fund serialization scratch and the retained UTF-16 key together.
      keyAllocation = 128 + jsonBytes * 6;
      meter.charge(1 + Math.ceil(jsonBytes / 1024), keyAllocation, phase);
    });
    meter.bytes += keyAllocation - key.length * 2;
    previews.set(key, row.content_preview);
  }
  return previews;
}

/** Diagnostics slice needed for honest MCP degradation_reason. */
export type RecallMcpHonestyDiagnostics = Readonly<{
  readonly embedding_supplement_status?: string;
  readonly embedding_provider_status?: string;
  readonly provider_degradation_reason?: string | null;
}>;

export function sourceMetadataForRecallResult(result: Readonly<{
  readonly candidates: readonly Pick<RecallCandidate, "object_id" | "staged_warnings">[];
  readonly source_metadata?: RecallPageSourceMetadata;
}>, meter?: SourceSemanticResourceLedger): RecallPageSourceMetadata {
  let metadata: Record<string, RecallPageSourceMetadata[string]> | undefined;
  meter?.charge(1 + result.candidates.length, 0, "recall metadata lookup");
  for (const candidate of result.candidates) {
    if (candidate.staged_warnings === undefined) continue;
    const key = candidate.object_id;
    if (key === undefined || Object.hasOwn(metadata?.[key] ?? result.source_metadata?.[key] ?? {}, "staged_warnings")) continue;
    if (metadata === undefined) {
      let fields = 0;
      for (const field in result.source_metadata) {
        if (Object.hasOwn(result.source_metadata!, field)) fields++;
        meter?.charge(1, 8, "recall metadata overlay");
      }
      meter?.charge(1, 48 + fields * 8, "recall metadata overlay");
      metadata = { ...result.source_metadata };
    }
    meter?.charge(1, 96, "recall metadata warning row");
    metadata[key] = { staged_warnings: candidate.staged_warnings, ...metadata[key] };
  }
  return metadata ?? result.source_metadata ?? {};
}

export function selectRecallMcpHonestyDiagnostics(
  diagnostics: RecallMcpHonestyDiagnostics | null | undefined
): RecallMcpHonestyDiagnostics | null {
  if (diagnostics === undefined || diagnostics === null) return null;
  return {
    ...(diagnostics.embedding_supplement_status === undefined ? {} : { embedding_supplement_status: diagnostics.embedding_supplement_status }),
    ...(diagnostics.embedding_provider_status === undefined ? {} : { embedding_provider_status: diagnostics.embedding_provider_status }),
    ...(diagnostics.provider_degradation_reason === undefined ? {} : { provider_degradation_reason: diagnostics.provider_degradation_reason })
  };
}

export function resolveMcpDegradationReason(
  recallResult: Readonly<{
    readonly degradation_reason?: SoulMemorySearchDegradationReason | null;
    readonly diagnostics?: RecallMcpHonestyDiagnostics | null;
  }>,
  explainabilityPartial: boolean
): SoulMemorySearchDegradationReason | null {
  if (recallResult.degradation_reason !== undefined && recallResult.degradation_reason !== null) return recallResult.degradation_reason;
  const embeddingReason = mapEmbeddingDegradationReason(recallResult.diagnostics);
  return embeddingReason ?? (explainabilityPartial ? "recall_explainability_partial" : null);
}

function mapEmbeddingDegradationReason(
  diagnostics: RecallMcpHonestyDiagnostics | null | undefined
): SoulMemorySearchDegradationReason | null {
  if (diagnostics === undefined || diagnostics === null) return null;
  if (diagnostics.embedding_supplement_status === "provider_missing") return "provider_missing";
  const mappedProviderReason = mapProviderDegradationReason(diagnostics.provider_degradation_reason);
  // Intentional embedding-off: do not invent unavailable from warmup/pending.
  if (diagnostics.embedding_supplement_status === "disabled") {
    return isHardEmbeddingFailureReason(mappedProviderReason) ? mappedProviderReason : null;
  }
  if (mappedProviderReason !== null) return mappedProviderReason;
  if (diagnostics.embedding_provider_status === "provider_failed"
    || diagnostics.embedding_provider_status === "query_embedding_unusable") return "provider_failed";
  if (diagnostics.embedding_provider_status === "provider_pending") return "provider_unavailable";
  return null;
}

function mapProviderDegradationReason(reason: string | null | undefined): SoulMemorySearchDegradationReason | null {
  return mapEmbeddingProviderDiagnosticToMcpReason(reason);
}

function isHardEmbeddingFailureReason(reason: SoulMemorySearchDegradationReason | null): reason is SoulMemorySearchDegradationReason {
  return reason === "provider_failed" || reason === "provider_missing" || reason === "no_stored_vectors";
}
