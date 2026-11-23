import { AlayaError, MILLIGRADE_TOP, ORDINARY_NATIVE_FIELD_RESULT_VERSION, SoulMemorySearchResponseWireSchema,
  encodePageSourceDisclosure, indexEntryCacheKey, indexEntryObjectKind, indexMemoryObjectId,
  sourceDisclosure, sourceDisclosureFieldByteSavings,
  type InformationIndex, type MemorySearchResult, type RecallCandidate, type SourceDisclosure,
  type SoulMemorySearchResponseWire, type StagedWarningArray } from "@do-soul/alaya-protocol";
import { RECALL_CONSUMER_PROTOCOL_VERSION } from "./recall-consumer-compatibility.js";
import { projectSourceDisclosure } from "./source-disclosure.js";
import { completeSourceDeliveryEnd, sourceDeliveryEnds, sourceDeliveryPrefix } from "./source-delivery-prefix.js";
import { displayRecallPreview, PAYLOAD_OMITTED_PREVIEW, projectPayloadCompleteness } from "./recall-result-encoding.js";
import { fitSourceDependencyExposure } from "./source-dependency-delivery.js";

/** The same complete envelope is sized by the field and returned by MCP. */
export function encodeRecallPageResponse(input: Readonly<{
  delivery_id: string; index: InformationIndex; results: readonly MemorySearchResult[];
  active_constraints: readonly import("@do-soul/alaya-protocol").SoulActiveConstraint[];
  active_constraints_count: number | null; active_constraints_completeness?: "complete" | "incomplete";
  degradation_reason: import("@do-soul/alaya-protocol").SoulMemorySearchDegradationReason | null;
  member_index?: readonly import("@do-soul/alaya-protocol").RecallMemberIndexLine[];
}>): SoulMemorySearchResponseWire {
  const usePageDelta = input.index.representation.disclosure_codec === "page_delta";
  let anchorDisclosure: SourceDisclosure | undefined;
  const results = !usePageDelta ? input.results : input.results.map(row => {
    if (row.source_disclosure === undefined) return row;
    const encoded = encodePageSourceDisclosure(row.source_disclosure, anchorDisclosure);
    anchorDisclosure ??= row.source_disclosure;
    return { ...row, source_disclosure: encoded };
  });
  return SoulMemorySearchResponseWireSchema.parse({ ...input, results, protocol_version: RECALL_CONSUMER_PROTOCOL_VERSION,
    total_count: results.length,
    ...(input.index.order_status === undefined ? {} : { order_status: input.index.order_status }),
    ...(input.index.page_purpose === undefined ? {} : { page_purpose: input.index.page_purpose }),
    ...(input.index.product_updates === undefined ? {} : { product_updates: input.index.product_updates }) });
}

export type RecallPageSourceMetadata = Readonly<Record<string, Readonly<{
  evidence_refs?: readonly string[];
  staged_warnings?: StagedWarningArray;
  source_lookup_reasons?: RecallCandidate["source_lookup_reasons"];
  source_disclosure?: RecallCandidate["source_disclosure"];
  delivery_boundaries?: import("@do-soul/alaya-protocol").SourceDeliveryBoundaries;
  semantic_dependencies?: import("@do-soul/alaya-protocol").HostDependencyExposure;
}>>>;

/** Numeric evidence from the existing encoder decisions, never a second fit policy.
 * `used_tokens` and `remaining_tokens` are UTF-8 encoded-byte charges; the field
 * names are the public diagnostic contract. */
export type RecallResultEncodingObservation = Readonly<{
  candidate_count: number; result_count: number; used_tokens: number;
  count_limited_entries: number;
  metadata_block: Readonly<{ essential_bytes: number; remaining_tokens: number }> | null;
}>;

/** Single semantic authority for whether `first_recorded_message_only` caps an entry to its first complete message. */
export function firstRecordedMessageCapEnd(
  entry: InformationIndex["entries"][number],
  retainedPreview: string | undefined,
  metadata: RecallPageSourceMetadata[string] | undefined,
  rawBoundaryEnds?: readonly number[]
): number | undefined {
  if (retainedPreview === undefined || retainedPreview.length === 0) return undefined;
  if (metadata?.delivery_boundaries?.status !== "available") return undefined;
  if (!metadata.delivery_boundaries.spans.some(s => s.purpose === "message")) return undefined;
  if (entry.navigation?.task_observation?.conditional_binding !== undefined) return undefined;
  if (entry.navigation?.evidence_variant?.condition !== undefined) return undefined;
  const span = entry.target.kind === "source_evidence" ? entry.target.span : undefined;
  const ends = rawBoundaryEnds ?? (span === undefined ? undefined
    : sourceDeliveryEnds(metadata.delivery_boundaries, span.content_start));
  const firstMsgEnd = ends?.find(end => end > 0);
  if (firstMsgEnd === undefined || !Number.isSafeInteger(firstMsgEnd)) return undefined;
  const previewBuf = Buffer.from(retainedPreview, "utf8");
  if (firstMsgEnd >= previewBuf.length || (previewBuf[firstMsgEnd]! & 0xc0) === 0x80) return undefined;
  return firstMsgEnd;
}

/** The field and its public adapter use this exact codec. Recorded structural
 * ends shorten literal previews only; unavailable boundaries retain UTF-8 prefixes.
 * `maxTotalTokens` is a UTF-8 byte cap; `budget_state` and encoding diagnostics
 * keep the historical token field names.
 */
export function encodeIndexResults(index: InformationIndex, previews: ReadonlyMap<string, string> = new Map(),
  maxTotalTokens = 2_000, sourceMetadata: RecallPageSourceMetadata = {}, onEntry?: () => void,
  observe?: (observation: RecallResultEncodingObservation) => void,
  options: Readonly<{ dependency_byte_limit?: number; first_recorded_message_only?: boolean }> = {}): readonly MemorySearchResult[] {
  if (index.result_version.startsWith("ordinary-native-field.")
    && index.result_version !== ORDINARY_NATIVE_FIELD_RESULT_VERSION) {
    throw new AlayaError("CONFLICT", "ordinary field result version is unsupported for delivery");
  }
  if (index.entries.some(entry => entry.interpretation_node !== undefined)) {
    throw new AlayaError("CONFLICT", "conditional interpretation results require the qualified interpretation result capability");
  }
  const usePageDelta = index.representation.disclosure_codec === "page_delta";
  let anchorDisclosure: SourceDisclosure | undefined;
  const rows = index.entries.slice(0, index.representation.page_budget).map(entry => {
    onEntry?.();
    const cacheKey = indexEntryCacheKey(entry), objectId = indexMemoryObjectId(entry);
    const retainedPreview = previews.get(cacheKey) ?? (objectId === undefined ? undefined : previews.get(objectId));
    const rawPreview = displayRecallPreview(retainedPreview, entry.target) ?? PAYLOAD_OMITTED_PREVIEW;
    const metadata = sourceMetadata[cacheKey] ?? (objectId === undefined ? undefined : sourceMetadata[objectId]);
    const evidencePointers = metadata?.evidence_refs ?? [];
    const stagedWarnings = metadata?.staged_warnings?.map(warning => ({ ...warning,
      target_object_id: objectId ?? (entry.target.kind === "source_evidence" ? entry.target.root_id : warning.target_object_id) }));
    const reasons = metadata?.source_lookup_reasons;
    const disclosure = entry.target.kind !== "source_evidence" ? undefined : metadata?.source_disclosure
      ?? projectSourceDisclosure({ material_kind: entry.target.root_kind === "source_record" ? "original_body"
        : entry.target.span?.retained_extent === "gist" ? "retained_gist" : "retained_excerpt", evaluated_as_of: sourceClock(index) });
    const disclosedTime = disclosure === undefined ? undefined : sourceDisclosure(disclosure).source_time;
    let disclosureBytes = disclosure === undefined ? 0 : Buffer.byteLength(JSON.stringify({ source_disclosure: disclosure }));
    if (usePageDelta && disclosure !== undefined) {
      if (anchorDisclosure === undefined) {
        anchorDisclosure = disclosure;
      } else {
        disclosureBytes -= sourceDisclosureFieldByteSavings(disclosure, anchorDisclosure);
      }
    }
    const essentialBytes = disclosureBytes + (evidencePointers.length === 0 && (stagedWarnings?.length ?? 0) === 0
      ? 0 : Buffer.byteLength(JSON.stringify({ evidencePointers, stagedWarnings })));
    const reasonedBytes = reasons === undefined ? essentialBytes : disclosureBytes
      + Buffer.byteLength(JSON.stringify({ evidencePointers, stagedWarnings, source_lookup_reasons: reasons }));
    const span = entry.target.kind === "source_evidence" ? entry.target.span : undefined;
    const rawBoundaryEnds = span === undefined || retainedPreview === undefined ? undefined
      : sourceDeliveryEnds(metadata?.delivery_boundaries, span.content_start);
    const capEnd = options.first_recorded_message_only === true
      ? firstRecordedMessageCapEnd(entry, retainedPreview, metadata, rawBoundaryEnds)
      : undefined;
    const preview = capEnd !== undefined ? Buffer.from(rawPreview, "utf8").subarray(0, capEnd).toString("utf8") : rawPreview;
    const boundaryEnds = capEnd !== undefined ? [capEnd] : rawBoundaryEnds;
    return { entry, objectId, retainedPreview, preview, evidencePointers, stagedWarnings, reasons, disclosure, disclosedTime,
      essentialBytes, reasonedBytes, boundaryEnds };
  });
  let optionalAllowance = Math.max(0, maxTotalTokens - rows.reduce((sum, row) =>
    sum + Math.max(1, Buffer.byteLength(row.preview) + row.essentialBytes), 0));
  const encoded: MemorySearchResult[] = [];
  let usedBytes = 0;
  let metadataBlock: RecallResultEncodingObservation["metadata_block"] = null;
  for (const row of rows) {
    const { entry, objectId, retainedPreview, preview, evidencePointers, stagedWarnings, reasons, disclosure, disclosedTime,
      essentialBytes, reasonedBytes, boundaryEnds } = row;
    const score = entry.association_milligrades / MILLIGRADE_TOP;
    const optionalBytes = reasonedBytes - essentialBytes;
    const retainedReasons = reasons !== undefined && optionalBytes <= optionalAllowance
      && reasonedBytes < maxTotalTokens - usedBytes ? reasons : undefined;
    const metadataBytes = retainedReasons === undefined ? essentialBytes : reasonedBytes;
    if (retainedReasons !== undefined) optionalAllowance -= optionalBytes;
    if (metadataBytes > maxTotalTokens - usedBytes) {
      metadataBlock = { essential_bytes: essentialBytes, remaining_tokens: maxTotalTokens - usedBytes };
      break;
    }
    const fitted = retainedPreview === undefined ? null
      : fitEncodedPreview(preview, metadataBytes, maxTotalTokens - usedBytes, boundaryEnds);
    // Refuse a wider membership fit before issuance when a deferred tail can fit intact on a
    // fresh page; the projector retries a shorter prefix without advancing the deferred source.
    // Oversized first units still make UTF-8 progress instead of indefinitely deferring.
    if (encoded.length > 0 && shouldDeferTailSource(entry, preview, fitted?.preview, metadataBytes, maxTotalTokens, boundaryEnds)) {
      break;
    }
    const content = fitted?.preview ?? PAYLOAD_OMITTED_PREVIEW;
    const encodedBytes = fitted?.encodedBytes ?? metadataBytes + Buffer.byteLength(PAYLOAD_OMITTED_PREVIEW);
    if (encodedBytes > maxTotalTokens - usedBytes) break;
    const target = deliveredTarget(entry.target, content, fitted !== null);
    usedBytes += encodedBytes;
    encoded.push({ ...(objectId === undefined ? {} : { object_id: objectId }), object_kind: indexEntryObjectKind(entry),
      target,
      relevance_score: score, content_preview: content,
      payload_available: fitted !== null,
      ...(disclosure === undefined ? {} : { source_disclosure: disclosure }),
      ...(disclosedTime === undefined ? {} : { source_time: disclosedTime }), evidence_pointers: evidencePointers,
      ...(stagedWarnings === undefined ? {} : { staged_warnings: stagedWarnings }),
      ...(retainedReasons === undefined ? {} : { source_lookup_reasons: retainedReasons }),
      hypothesis_id: entry.hypothesis_id, program_state: entry.program_state, time_state: entry.time_state, output_binding: entry.output_binding,
      selection_reason: `Associated at ${entry.association_milligrades} milligrades; claim ${entry.claim}.`,
      source_channels: ["conditional_field"], score_factors: { activation: score, relevance: score },
      budget_state: { token_estimate: encodedBytes, max_entries: index.representation.page_budget, max_total_tokens: maxTotalTokens,
        remaining_entries: Math.max(0, index.representation.page_budget - encoded.length),
        remaining_tokens: Math.max(0, maxTotalTokens - usedBytes), within_budget: true } });
  }
  // Every ordinary row and byte has already fitted. Optional prerequisites may
  // consume only the page's residual, never the next ordinary row's allowance.
  let dependencyAllowance = Math.min(options.dependency_byte_limit ?? Infinity, Math.max(0, maxTotalTokens - usedBytes));
  for (let offset = 0; offset < encoded.length; offset++) {
    const row = encoded[offset]!, entry = rows[offset]!.entry;
    const dependencies = metadataDependency(entry, sourceMetadata, rows[offset]!.objectId);
    if (dependencies === undefined) continue;
    const span = row.target.kind === "source_evidence" ? row.target.span : undefined;
    const exposure = fitSourceDependencyExposure(dependencies,
      span === undefined ? undefined : [span.content_start, span.content_end], Math.max(0, dependencyAllowance - 26));
    if (exposure === undefined) continue;
    const bytes = Buffer.byteLength(JSON.stringify({ semantic_dependencies: exposure })) - 2;
    dependencyAllowance -= bytes; usedBytes += bytes;
    encoded[offset] = { ...row, semantic_dependencies: exposure, budget_state: { ...row.budget_state,
      token_estimate: row.budget_state.token_estimate + bytes,
      remaining_tokens: Math.max(0, maxTotalTokens - usedBytes) } };
  }
  observe?.({ candidate_count: rows.length, result_count: encoded.length, used_tokens: usedBytes,
    count_limited_entries: index.entries.length - rows.length, metadata_block: metadataBlock });
  return encoded;
}

function metadataDependency(entry: InformationIndex["entries"][number], metadata: RecallPageSourceMetadata, objectId: string | undefined) {
  return (metadata[indexEntryCacheKey(entry)] ?? (objectId === undefined ? undefined : metadata[objectId]))?.semantic_dependencies;
}

export function frameEncodedIndex(index: InformationIndex, results: readonly MemorySearchResult[]): InformationIndex {
  const missingPayload = results.length < index.entries.length || results.some(row => row.payload_available !== true);
  let partialPayload = missingPayload;
  const entries = index.entries.map((entry, offset) => {
    if (entry.target.kind !== "source_evidence") return entry;
    const target = results[offset]?.target;
    if (target?.kind === "source_evidence") {
      if (target.span?.content_complete === false) partialPayload = true;
      return { ...entry, target };
    }
    partialPayload = true;
    const { span: _span, ...root } = entry.target;
    return { ...entry, target: root };
  });
  if (!partialPayload && entries.every((entry, offset) => entry === index.entries[offset])) return index;
  return { ...index, entries, completeness: { ...index.completeness,
    payload: projectPayloadCompleteness(index.completeness.payload,
      missingPayload,
      partialPayload),
    transport: results.length < index.entries.length && index.completeness.transport === "complete" ? "partial" : index.completeness.transport } };
}

function sourceClock(index: InformationIndex): string {
  const clock = index.as_of ?? index.continuation?.interpretation_clock;
  if (clock === undefined) throw new AlayaError("VALIDATION", "source disclosure requires an evaluation clock");
  return clock;
}

function deliveredTarget(target: MemorySearchResult["target"], content: string, hasPayload: boolean): MemorySearchResult["target"] {
  if (target.kind !== "source_evidence" || target.span === undefined) return target;
  const span = target.span;
  const bytes = hasPayload ? Math.min(Buffer.byteLength(content), span.content_end - span.content_start) : 0;
  if (hasPayload && bytes === span.content_end - span.content_start) return target;
  return { ...target, span: { ...span, content_end: span.content_start + bytes,
    content_complete: span.content_complete && hasPayload && bytes === span.content_end - span.content_start } };
}

function fitEncodedPreview(preview: string, metadataBytes: number, remaining: number,
  boundaryEnds?: readonly number[]) {
  const cost = (text: string) => Math.max(1, Buffer.byteLength(text) + metadataBytes);
  if (cost(preview) <= remaining && boundaryEnds === undefined) return { preview, encodedBytes: cost(preview) };
  if (remaining - metadataBytes < 1 || remaining <= 1) return null;
  const truncated = sourceDeliveryPrefix(preview, text => cost(text) <= remaining, boundaryEnds);
  if (truncated.length < 1) return null;
  return { preview: truncated, encodedBytes: cost(truncated) };
}

function shouldDeferTailSource(entry: InformationIndex["entries"][number], preview: string,
  fittedPreview: string | undefined, metadataBytes: number, maxTotalTokens: number,
  boundaryEnds?: readonly number[]): boolean {
  if (boundaryEnds === undefined) return false;
  const messageIncomplete = completeSourceDeliveryEnd(fittedPreview ?? "", boundaryEnds) === undefined;
  const witnessIncomplete = entry.navigation?.evidence_variant?.condition !== undefined
    && (fittedPreview !== preview || messageIncomplete);
  if (!witnessIncomplete && !messageIncomplete) return false;
  const fresh = fitEncodedPreview(preview, metadataBytes, maxTotalTokens, boundaryEnds);
  if (fresh === null) return false;
  const messageFitsFresh = completeSourceDeliveryEnd(fresh.preview, boundaryEnds) !== undefined;
  if (witnessIncomplete && fresh.preview === preview && messageFitsFresh) return true;
  return messageIncomplete && messageFitsFresh;
}
