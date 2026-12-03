import { AlayaError, MILLIGRADE_TOP, ORDINARY_NATIVE_FIELD_RESULT_VERSION, SoulMemorySearchResponseWireSchema,
  encodePageSourceDisclosure, indexEntryCacheKey, indexEntryObjectKind, indexMemoryObjectId,
  sourceDisclosure, sourceDisclosureFieldByteSavings,
  type BoundedActiveConstraintsResult, type InformationIndex, type MemorySearchResult, type RecallCandidate, type RecallMemberIndexLine, type SourceDisclosure,
  type SoulMemorySearchResponseWire, type SourceSemanticResourceLedger, type StagedWarningArray } from "@do-soul/alaya-protocol";
import { RECALL_CONSUMER_PROTOCOL_VERSION } from "./recall-consumer-compatibility.js";
import { projectSourceDisclosure } from "./source-disclosure.js";
import { completeSourceDeliveryEnd, sourceDeliveryEnds, sourceDeliveryPrefix, truncateEncodedPreview, withEncodedPreview } from "./source-delivery-prefix.js";
import { displayRecallPreview, PAYLOAD_OMITTED_PREVIEW, projectPayloadCompleteness } from "./recall-result-encoding.js";
import { fitSourceDependencyExposure } from "./source-dependency-delivery.js";
import { RecallEnvelopeFraming } from "./recall-envelope-framing.js";
import { materializeRecallWire } from "./recall-final-projection.js";
import { sameRecallProjectionData, sealRecallWire } from "./recall-projection-proof.js";

/** Encode the public envelope and borrow matching immutable geometry from an
 * index already retained by the same request, when supplied. */
export function encodeRecallPageResponse(input: Readonly<{
  delivery_id: string; index: InformationIndex; results: readonly MemorySearchResult[];
  active_constraints: readonly import("@do-soul/alaya-protocol").SoulActiveConstraint[];
  active_constraints_count: number | null; active_constraints_completeness?: "complete" | "incomplete";
  degradation_reason: import("@do-soul/alaya-protocol").SoulMemorySearchDegradationReason | null;
  member_index?: readonly import("@do-soul/alaya-protocol").RecallMemberIndexLine[];
}>, meter?: SourceSemanticResourceLedger, ownedIndex?: InformationIndex): SoulMemorySearchResponseWire {
  if (meter === undefined) return buildRecallPageResponse(input);
  meter.reserve(1, 256, "recall page response");
  const available = meter.bytes;
  try { return sealRecallWire(buildRecallPageResponse(input, meter, ownedIndex), meter); }
  catch (error) { meter.bytes = available; throw error; }
}

function buildRecallPageResponse(input: Parameters<typeof encodeRecallPageResponse>[0],
  meter?: SourceSemanticResourceLedger, ownedIndex?: InformationIndex): SoulMemorySearchResponseWire {
  const usePageDelta = input.index.representation.disclosure_codec === "page_delta";
  const framing = meter === undefined ? undefined : new RecallEnvelopeFraming(meter);
  let anchorDisclosure: SourceDisclosure | undefined;
  let intermediateBytes = usePageDelta ? 24 + input.results.length * 8 : 0;
  meter?.charge(0, intermediateBytes, "recall disclosure row references");
  const results = !usePageDelta ? input.results : input.results.map(row => {
    if (row.source_disclosure === undefined) return row;
    const disclosure = row.source_disclosure;
    const encode = () => encodePageSourceDisclosure(disclosure, anchorDisclosure);
    let encoded;
    if (framing !== undefined && anchorDisclosure !== undefined) {
      const before = framing.measuredBytes;
      const bytes = framing.measure(disclosure) - before;
      encoded = framing.withMaterialization(bytes * 4, "recall disclosure delta encoding", encode, bytes * 4 + 128);
    } else encoded = encode();
    anchorDisclosure ??= row.source_disclosure;
    if (encoded === disclosure) return row;
    const frames = 48 + Object.keys(row).length * 8 + (framing?.structuralCopyBytes ?? 0);
    meter?.charge(0, frames, "recall disclosure delta row");
    intermediateBytes += frames;
    return { ...row, source_disclosure: encoded };
  });
  const raw = { ...input, results, protocol_version: RECALL_CONSUMER_PROTOCOL_VERSION,
    total_count: results.length,
    ...(input.index.order_status === undefined ? {} : { order_status: input.index.order_status }),
    ...(input.index.page_purpose === undefined ? {} : { page_purpose: input.index.page_purpose }),
    ...(input.index.product_updates === undefined ? {} : { product_updates: input.index.product_updates }) };
  const parse = () => SoulMemorySearchResponseWireSchema.parse(raw);
  if (meter === undefined) return parse();
  try {
    let wire = materializeRecallWire(raw, meter, parse);
    if (ownedIndex !== undefined) {
      wire = reuseOwnedWireIndex(ownedIndex, wire, meter);
      if (wire.index === ownedIndex) wire = reuseOwnedWireTargets(ownedIndex, wire, meter);
    }
    return wire;
  } finally { meter.bytes += intermediateBytes; }
}

/** Keep the prepared index's ownership when the freshly validated wire carries
 * the same immutable index. Its schema copy is temporary. */
function reuseOwnedWireIndex(ownedIndex: InformationIndex, wire: SoulMemorySearchResponseWire,
  meter: SourceSemanticResourceLedger): SoulMemorySearchResponseWire {
  const quote = new RecallEnvelopeFraming(meter);
  // Framing rejects accessors, proxies and non-JSON objects before comparing or
  // borrowing the prepared data.
  try { quote.measure(ownedIndex); }
  catch (error) {
    if (error instanceof TypeError) return wire;
    throw error;
  }
  if (!sameRecallProjectionData(ownedIndex, wire.index, quote) || !isFrozenWireData(ownedIndex, quote)) return wire;
  const replacement = quote.shallowRecordCopyBytes(wire);
  if (replacement > meter.bytes) return wire;
  meter.charge(1, replacement, "recall shared prepared index");
  const shared = { ...wire, index: ownedIndex };
  meter.bytes += replacement + quote.structuralCopyBytes;
  return shared;
}

/** Only borrow row targets whose validated value matches the retained index. */
function reuseOwnedWireTargets(ownedIndex: InformationIndex, wire: SoulMemorySearchResponseWire,
  meter: SourceSemanticResourceLedger): SoulMemorySearchResponseWire {
  const phase = "recall shared prepared targets";
  const quote = new RecallEnvelopeFraming(meter);
  const slots = wire.results.length;
  const planBytes = 24 + slots * 8;
  if (planBytes > meter.bytes) return wire;
  meter.charge(1 + slots, planBytes, phase);
  try {
    let retired = 0;
    let replacement = quote.shallowRecordCopyBytes(wire) + 24 + slots * 8;
    const targets = wire.results.map((row, offset) => {
      const prepared = ownedIndex.entries[offset]?.target;
      if (prepared === undefined || !sameRecallProjectionData(prepared, row.target, quote)) return undefined;
      quote.measure(row.target);
      retired += quote.structuralCopyBytes;
      replacement += quote.shallowRecordCopyBytes(row);
      return prepared;
    });
    if (retired === 0 || replacement > meter.bytes) return wire;
    meter.charge(1 + slots, replacement, phase);
    const results = wire.results.map((row, offset) => {
      const target = targets[offset];
      return target === undefined ? row : { ...row, target };
    });
    const shared = { ...wire, results };
    meter.bytes += replacement + retired;
    return shared;
  } finally { meter.bytes += planBytes; }
}

function isFrozenWireData(data: unknown, quote: RecallEnvelopeFraming): boolean {
  if (data === null || typeof data !== "object") return true;
  if (!Object.isFrozen(data)) return false;
  for (const key in data) {
    quote.scan(8);
    if (Object.hasOwn(data, key) && !isFrozenWireData((data as Record<string, unknown>)[key], quote)) return false;
  }
  return true;
}

/** Core's fit discards the wire after measuring it. It still validates the same
 * response, but needs no immutable attestation for downstream projections. */
export function encodeRecallPageResponseForFit(input: Parameters<typeof encodeRecallPageResponse>[0],
  meter: SourceSemanticResourceLedger): SoulMemorySearchResponseWire {
  return buildRecallPageResponse(input, meter);
}

export type RecallPageSourceMetadata = Readonly<Record<string, Readonly<{
  evidence_refs?: readonly string[];
  staged_warnings?: StagedWarningArray;
  source_lookup_reasons?: RecallCandidate["source_lookup_reasons"];
  source_disclosure?: RecallCandidate["source_disclosure"];
  delivery_boundaries?: import("@do-soul/alaya-protocol").SourceDeliveryBoundaries;
  semantic_dependencies?: import("@do-soul/alaya-protocol").HostDependencyExposure;
}>>>;

/** Assemble a transient wire over the prepared page. Release the row and index
 * intermediates once the validated wire becomes their sole consumer. */
export function encodeRecallAssembly(
  index: InformationIndex, previews: ReadonlyMap<string, string>, metadata: RecallPageSourceMetadata,
  maxTotalTokens: number, deliveryId: string, governance: BoundedActiveConstraintsResult | undefined,
  memberIndex: readonly RecallMemberIndexLine[] | undefined, meter: SourceSemanticResourceLedger
): SoulMemorySearchResponseWire {
  const before = meter.bytes;
  const results = encodeIndexResults(index, previews, maxTotalTokens, metadata, undefined, undefined, { meter });
  const framed = frameEncodedIndex(index, results, meter);
  const intermediate = before - meter.bytes;
  const wire = encodeRecallPageResponse({
    delivery_id: deliveryId.startsWith("delivery_") ? deliveryId : `delivery_${deliveryId}`,
    index: framed, results,
    active_constraints: governance?.constraints ?? [], active_constraints_count: governance?.total_count ?? null,
    active_constraints_completeness: governance?.completeness ?? "incomplete", degradation_reason: null,
    ...(memberIndex === undefined || memberIndex.length === 0 ? {} : { member_index: memberIndex })
  }, meter);
  // Zod copies containers but the emitted wire borrows the generated display
  // strings, including any clipped previews.
  const retainedStrings = results.reduce((bytes, row, offset) => {
    const preview = row.content_preview;
    const original = previews.get(indexEntryCacheKey(index.entries[offset]!)) ?? previews.get(row.object_id ?? "");
    return bytes + row.selection_reason.length * 2
      + (row.payload_available && preview !== original && original !== "" ? preview.length * 2 : 0);
  }, 0);
  meter.bytes += Math.max(0, intermediate - retainedStrings);
  return wire;
}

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
  rawBoundaryEnds?: readonly number[],
  meter?: SourceSemanticResourceLedger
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
  return withEncodedPreview(retainedPreview, meter, previewBuf =>
    firstMsgEnd >= previewBuf.length || (previewBuf[firstMsgEnd]! & 0xc0) === 0x80 ? undefined : firstMsgEnd);
}

/** The field and its public adapter use this exact codec. Recorded structural
 * ends shorten literal previews only; unavailable boundaries retain UTF-8 prefixes.
 * `maxTotalTokens` is a UTF-8 byte cap; `budget_state` and encoding diagnostics
 * keep the historical token field names.
 */
export function encodeIndexResults(index: InformationIndex, previews: ReadonlyMap<string, string> = new Map(),
  maxTotalTokens = 2_000, sourceMetadata: RecallPageSourceMetadata = {}, onEntry?: () => void,
  observe?: (observation: RecallResultEncodingObservation) => void,
  options: Readonly<{ dependency_byte_limit?: number; first_recorded_message_only?: boolean; preferred_message_ends?: ReadonlyMap<string, number>; meter?: SourceSemanticResourceLedger }> = {}): readonly MemorySearchResult[] {
  const meter = options.meter;
  const slots = Math.min(index.entries.length, index.representation.page_budget);
  const scratch = 48 + slots * 112; // Encoder rows and the membership slice.
  meter?.reserve(1 + slots, scratch + 48, "recall result encoding");
  meter?.charge(1, scratch + 48, "recall result encoding");
  try {
    return buildIndexResults(index, previews, maxTotalTokens, sourceMetadata, onEntry, observe, options);
  } finally { if (meter !== undefined) meter.bytes += scratch; }
}

function buildIndexResults(index: InformationIndex, previews: ReadonlyMap<string, string>, maxTotalTokens: number,
  sourceMetadata: RecallPageSourceMetadata, onEntry: (() => void) | undefined,
  observe: ((observation: RecallResultEncodingObservation) => void) | undefined,
  options: NonNullable<Parameters<typeof encodeIndexResults>[6]>): readonly MemorySearchResult[] {
  const meter = options.meter;
  const framing = meter === undefined ? undefined : new RecallEnvelopeFraming(meter);
  const measure = (value: unknown): number => {
    if (framing === undefined) return Buffer.byteLength(JSON.stringify(value));
    const before = framing.measuredBytes;
    return framing.measure(value) - before;
  };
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
    meter?.charge(1, 0, "recall result row");
    onEntry?.();
    const cacheKey = indexEntryCacheKey(entry), objectId = indexMemoryObjectId(entry);
    const retainedPreview = previews.get(cacheKey) ?? (objectId === undefined ? undefined : previews.get(objectId));
    const rawPreview = displayRecallPreview(retainedPreview, entry.target) ?? PAYLOAD_OMITTED_PREVIEW;
    const metadata = sourceMetadata[cacheKey] ?? (objectId === undefined ? undefined : sourceMetadata[objectId]);
    const evidencePointers = metadata?.evidence_refs ?? [];
    const warnings = metadata?.staged_warnings;
    if (warnings !== undefined && framing !== undefined) {
      framing.measure(warnings);
      meter?.charge(0, framing.structuralCopyBytes, "recall result warning rows");
    }
    const stagedWarnings = warnings?.map(warning => ({ ...warning,
      target_object_id: objectId ?? (entry.target.kind === "source_evidence" ? entry.target.root_id : warning.target_object_id) }));
    const reasons = metadata?.source_lookup_reasons;
    if (entry.target.kind === "source_evidence" && metadata?.source_disclosure === undefined) {
      meter?.charge(0, 280, "recall result default disclosure");
    }
    const disclosure = entry.target.kind !== "source_evidence" ? undefined : metadata?.source_disclosure
      ?? projectSourceDisclosure({ material_kind: entry.target.root_kind === "source_record" ? "original_body"
        : entry.target.span?.retained_extent === "gist" ? "retained_gist" : "retained_excerpt", evaluated_as_of: sourceClock(index) });
    const disclosedTime = disclosure === undefined ? undefined : sourceDisclosure(disclosure).source_time;
    let disclosureBytes = disclosure === undefined ? 0 : measure({ source_disclosure: disclosure });
    if (usePageDelta && disclosure !== undefined) {
      if (anchorDisclosure === undefined) {
        anchorDisclosure = disclosure;
      } else {
        const savings = () => sourceDisclosureFieldByteSavings(disclosure, anchorDisclosure);
        disclosureBytes -= framing === undefined || meter === undefined ? savings() :
          framing.withMaterialization(disclosureBytes * 4, "recall source disclosure delta", savings, disclosureBytes * 4 + 128);
      }
    }
    const essentialBytes = disclosureBytes + (evidencePointers.length === 0 && (stagedWarnings?.length ?? 0) === 0
      ? 0 : measure({ evidencePointers, stagedWarnings }));
    const reasonedBytes = reasons === undefined ? essentialBytes : disclosureBytes
      + measure({ evidencePointers, stagedWarnings, source_lookup_reasons: reasons });
    const span = entry.target.kind === "source_evidence" ? entry.target.span : undefined;
    const boundaries = metadata?.delivery_boundaries;
    const boundaryCount = span !== undefined && retainedPreview !== undefined && boundaries?.status === "available"
      ? boundaries.spans.length : 0;
    if (boundaryCount > 0) meter?.charge(RecallEnvelopeFraming.workForBytes(boundaryCount * 24), 48 + boundaryCount * 16,
      "recall recorded delivery ends");
    const rawBoundaryEnds = span === undefined || retainedPreview === undefined ? undefined : sourceDeliveryEnds(boundaries, span.content_start);
    const capEnd = options.preferred_message_ends?.get(cacheKey) ?? (options.first_recorded_message_only === true
      ? firstRecordedMessageCapEnd(entry, retainedPreview, metadata, rawBoundaryEnds, meter)
      : undefined);
    const preview = capEnd !== undefined ? truncateEncodedPreview(rawPreview, capEnd, meter) : rawPreview;
    const boundaryEnds = capEnd !== undefined ? [capEnd] : rawBoundaryEnds;
    return { entry, objectId, retainedPreview, preview, evidencePointers, stagedWarnings, reasons, disclosure, disclosedTime,
      essentialBytes, reasonedBytes, boundaryEnds };
  });
  let optionalAllowance = Math.max(0, maxTotalTokens - rows.reduce((sum, row) => {
    framing?.scan(row.preview.length);
    return sum + Math.max(1, Buffer.byteLength(row.preview) + row.essentialBytes);
  }, 0));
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
      : fitEncodedPreview(preview, metadataBytes, maxTotalTokens - usedBytes, boundaryEnds, meter, framing);
    // Refuse a wider membership fit before issuance when a deferred tail can fit intact on a
    // fresh page; the projector retries a shorter prefix without advancing the deferred source.
    // Oversized first units still make UTF-8 progress instead of indefinitely deferring.
    if (encoded.length > 0 && shouldDeferTailSource(entry, preview, fitted?.preview, metadataBytes, maxTotalTokens, boundaryEnds, meter, framing)) {
      break;
    }
    const content = fitted?.preview ?? PAYLOAD_OMITTED_PREVIEW;
    const encodedBytes = fitted?.encodedBytes ?? metadataBytes + Buffer.byteLength(PAYLOAD_OMITTED_PREVIEW);
    if (encodedBytes > maxTotalTokens - usedBytes) break;
    meter?.charge(0, 408, "recall encoded result containers");
    if (fitted !== null) framing?.scan(content.length);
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
  for (let offset = 0; offset < encoded.length && dependencyAllowance > 26; offset++) {
    const row = encoded[offset]!, entry = rows[offset]!.entry;
    const dependencies = metadataDependency(entry, sourceMetadata, rows[offset]!.objectId);
    if (dependencies === undefined) continue;
    const span = row.target.kind === "source_evidence" ? row.target.span : undefined;
    const exposure = fitSourceDependencyExposure(dependencies,
      span === undefined ? undefined : [span.content_start, span.content_end], Math.max(0, dependencyAllowance - 26), meter);
    if (exposure === undefined) continue;
    const bytes = measure({ semantic_dependencies: exposure }) - 2;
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

export function frameEncodedIndex(index: InformationIndex, results: readonly MemorySearchResult[],
  meter?: SourceSemanticResourceLedger): InformationIndex {
  meter?.charge(1 + RecallEnvelopeFraming.workForBytes(index.entries.length * 32),
    120 + index.entries.length * 120, "recall framed index");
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
  boundaryEnds?: readonly number[], meter?: SourceSemanticResourceLedger, framing?: RecallEnvelopeFraming) {
  const cost = (text: string) => {
    framing?.scan(text.length);
    return Math.max(1, Buffer.byteLength(text) + metadataBytes);
  };
  const fullCost = cost(preview);
  if (fullCost <= remaining && (boundaryEnds === undefined || boundaryEnds.length === 0)) return { preview, encodedBytes: fullCost };
  if (fullCost <= remaining && boundaryEnds !== undefined) {
    framing?.scan(boundaryEnds.length * 8);
    if (boundaryEnds.includes(fullCost - metadataBytes)) return { preview, encodedBytes: fullCost };
  }
  if (remaining - metadataBytes < 1 || remaining <= 1) return null;
  const truncated = sourceDeliveryPrefix(preview, text => cost(text) <= remaining, boundaryEnds, meter);
  if (truncated.length < 1) return null;
  return { preview: truncated, encodedBytes: cost(truncated) };
}

function shouldDeferTailSource(entry: InformationIndex["entries"][number], preview: string,
  fittedPreview: string | undefined, metadataBytes: number, maxTotalTokens: number,
  boundaryEnds?: readonly number[], meter?: SourceSemanticResourceLedger, framing?: RecallEnvelopeFraming): boolean {
  if (boundaryEnds === undefined) return false;
  const messageIncomplete = completeSourceDeliveryEnd(fittedPreview ?? "", boundaryEnds, meter) === undefined;
  const witnessIncomplete = entry.navigation?.evidence_variant?.condition !== undefined
    && (fittedPreview !== preview || messageIncomplete);
  if (!witnessIncomplete && !messageIncomplete) return false;
  const fresh = fitEncodedPreview(preview, metadataBytes, maxTotalTokens, boundaryEnds, meter, framing);
  if (fresh === null) return false;
  const messageFitsFresh = completeSourceDeliveryEnd(fresh.preview, boundaryEnds, meter) !== undefined;
  if (witnessIncomplete && fresh.preview === preview && messageFitsFresh) return true;
  return messageIncomplete && messageFitsFresh;
}
