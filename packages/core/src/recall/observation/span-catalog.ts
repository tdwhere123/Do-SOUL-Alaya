import {
  GroundedObservationInputSchema,
  GroundedObservationSchema,
  HostSpanCatalogSchema,
  SourceExposureDescriptorSchema,
  canonicalJson,
  type GroundedObservation,
  type GroundedObservationInput,
  type HostSpanCatalog,
  type IssuedSpanEntry,
  type IssuedSpanKind,
  type ObservationAdmissionRefusalReason,
  type ObservationAdmissionResult,
  type ObservationReadTarget,
  type SourceExposureDescriptor,
  type SourceSemanticResourceLedger
} from "@do-soul/alaya-protocol";
import { assertSpanInContent, isUtf8Boundary } from "../../memory/evidence-create/source-span-views.js";
import { CoreError } from "../../shared/errors.js";

const KIND_PRIORITY: Record<IssuedSpanKind, number> = { exposure: 0, line: 1, sentence: 2, clause: 3 };

export type SpanCatalogOptions = Readonly<{
  requested_subspans?: readonly Readonly<{ rel_start: number; rel_end: number; kind?: IssuedSpanKind }>[];
}>;

export type ObservationAdmissionOptions = Readonly<{
  reject_bare_count_summary?: boolean;
  allow_ungrounded_temporal_span?: boolean;
  meter?: SourceSemanticResourceLedger;
}>;

/** Deterministically issues host-grounded UTF-8 span IDs inside an authorized versioned exposure. */
export function issueHostSpanCatalog(
  exposureInput: SourceExposureDescriptor,
  options?: SpanCatalogOptions,
  meter?: SourceSemanticResourceLedger
): HostSpanCatalog {
  const parsed = SourceExposureDescriptorSchema.parse(exposureInput);
  const exposure: SourceExposureDescriptor = parsed;
  meter?.retain(exposure, "host span catalog exposure");
  const bytes = Buffer.from(exposure.text, "utf8");
  const byRange = new Map<string, IssuedSpanEntry>();

  const addByteRange = (relStart: number, relEnd: number, kind: IssuedSpanKind): void => {
    if (relEnd <= relStart || relStart < 0 || relEnd > bytes.length) return;
    if (!isUtf8Boundary(bytes, relStart) || !isUtf8Boundary(bytes, relEnd)) {
      throw new CoreError("VALIDATION", `sub-span [${relStart}, ${relEnd}) does not align to UTF-8 boundaries`);
    }
    const key = `${relStart}:${relEnd}`;
    const existing = byRange.get(key);
    if (existing !== undefined && KIND_PRIORITY[existing.kind] <= KIND_PRIORITY[kind]) return;
    byRange.set(key, {
      span_id: "S0",
      workspace_id: exposure.workspace_id,
      root_id: exposure.root_id,
      source_version: exposure.source_version,
      content_digest: exposure.content_digest,
      rel_start: relStart,
      rel_end: relEnd,
      abs_start: exposure.start_byte + relStart,
      abs_end: exposure.start_byte + relEnd,
      kind,
      text: bytes.subarray(relStart, relEnd).toString("utf8")
    });
  };

  const addCodeUnitRange = (startUnit: number, endUnit: number, kind: IssuedSpanKind): void => {
    const trimmed = trimCodeUnitRange(exposure.text, startUnit, endUnit);
    if (trimmed === null) return;
    addByteRange(
      Buffer.byteLength(exposure.text.slice(0, trimmed.start), "utf8"),
      Buffer.byteLength(exposure.text.slice(0, trimmed.end), "utf8"),
      kind
    );
  };

  addByteRange(0, bytes.length, "exposure");
  emitStructuralSpans(exposure.text, addCodeUnitRange);
  for (const custom of options?.requested_subspans ?? []) {
    const checked = assertSpanInContent(exposure.text, { start_offset: custom.rel_start, end_offset: custom.rel_end, purpose: "proposed_subspan" });
    addByteRange(checked.start_offset, checked.end_offset, custom.kind ?? "clause");
  }

  const spans = [...byRange.values()]
    .sort((left, right) => left.rel_start - left.rel_start || left.rel_end - right.rel_end)
    .map((span, index) => ({ ...span, span_id: `S${index + 1}` }));
  meter?.retain(spans, "host span catalog entries");
  return HostSpanCatalogSchema.parse({ exposure, spans });
}

/** Finds an issued span in a host catalog matching exact text (or throws if absent). */
export function requireHostSpan(catalog: HostSpanCatalog, exactText: string): IssuedSpanEntry {
  const match = catalog.spans.find((span) => span.text === exactText);
  if (match === undefined) throw new CoreError("NOT_FOUND", `host span not issued for exact text: ${JSON.stringify(exactText)}`);
  return match;
}

/** Verifies every span in a HostSpanCatalog binds verbatim to its exposure's bytes and version/digest pins. */
export function verifyCatalogBoundToExposure(catalogInput: HostSpanCatalog): HostSpanCatalog {
  const parsed = HostSpanCatalogSchema.safeParse(catalogInput);
  if (!parsed.success) throw new CoreError("VALIDATION", `invalid host span catalog: ${parsed.error.message}`);
  const catalog = parsed.data;
  const { exposure } = catalog;
  const exposureBytes = Buffer.from(exposure.text, "utf8");
  const seenSpanIds = new Set<string>();
  for (const span of catalog.spans) {
    if (seenSpanIds.has(span.span_id)) throw new CoreError("VALIDATION", `duplicate catalog span_id ${span.span_id}`);
    seenSpanIds.add(span.span_id);
    if (
      span.root_id !== exposure.root_id || span.source_version !== exposure.source_version || span.content_digest !== exposure.content_digest ||
      (span.workspace_id !== undefined && span.workspace_id !== exposure.workspace_id)
    ) {
      throw new CoreError("VALIDATION", `catalog span ${span.span_id} pin mismatch against exposure`);
    }
    if (
      span.rel_start < 0 || span.rel_end <= span.rel_start || span.rel_end > exposureBytes.length ||
      span.abs_start !== exposure.start_byte + span.rel_start || span.abs_end !== exposure.start_byte + span.rel_end
    ) {
      throw new CoreError("VALIDATION", `catalog span ${span.span_id} offsets outside exposure bounds`);
    }
    if (!isUtf8Boundary(exposureBytes, span.rel_start) || !isUtf8Boundary(exposureBytes, span.rel_end)) {
      throw new CoreError("VALIDATION", `catalog span ${span.span_id} does not align to UTF-8 boundaries`);
    }
    if (span.text !== exposureBytes.subarray(span.rel_start, span.rel_end).toString("utf8")) {
      throw new CoreError("VALIDATION", `catalog span ${span.span_id} text does not match exposure bytes`);
    }
  }
  return catalog;
}

/** Admits a single GroundedObservation verified against a host span catalog and pinned exposure. */
export function admitGroundedObservation(
  catalogInput: HostSpanCatalog,
  candidateInput: GroundedObservationInput,
  options?: ObservationAdmissionOptions
): ObservationAdmissionResult {
  const catalog = verifyCatalogBoundToExposure(catalogInput);
  const spanMap = new Map(catalog.spans.map((span) => [span.span_id, span]));
  return admitObservationWithVerifiedCatalog(catalog, spanMap, candidateInput, options);
}

/** Admits a batch of candidate observations, verifying the HostSpanCatalog once per batch. */
export function admitGroundedObservations(
  catalogInput: HostSpanCatalog,
  candidates: readonly GroundedObservationInput[],
  options?: ObservationAdmissionOptions
): Readonly<{ catalog: HostSpanCatalog; admitted: readonly GroundedObservation[]; results: readonly ObservationAdmissionResult[] }> {
  const catalog = verifyCatalogBoundToExposure(catalogInput);
  const spanMap = new Map(catalog.spans.map((span) => [span.span_id, span]));
  const results = candidates.map((candidate) => admitObservationWithVerifiedCatalog(catalog, spanMap, candidate, options));
  applyDisjointSiblingTemporalLocality(results, candidates, options);
  const admitted = results
    .filter((r): r is Extract<ObservationAdmissionResult, { status: "admitted" }> => r.status === "admitted")
    .map((r) => r.observation);
  return { catalog, admitted, results };
}

function admitObservationWithVerifiedCatalog(
  catalog: HostSpanCatalog,
  spanMap: ReadonlyMap<string, IssuedSpanEntry>,
  candidateInput: GroundedObservationInput,
  options?: ObservationAdmissionOptions
): ObservationAdmissionResult {
  const candidate = GroundedObservationInputSchema.parse(candidateInput);
  options?.meter?.charge(1, 256, "grounded observation admission");
  const { exposure } = catalog;
  const mentionFailure = validateMentionSpanAndMetadata(exposure, candidate, spanMap, options);
  if (mentionFailure !== null) return mentionFailure;

  const mentionSpan = spanMap.get(candidate.mention_span_id)!;
  const supporting = resolveSupportingSpans(candidate, spanMap);
  if ("reason" in supporting) return supporting;
  const temporal = resolveTemporalReading(candidate, spanMap, mentionSpan, options);
  if ("reason" in temporal) return temporal;

  const observation = GroundedObservationSchema.parse({
    observation_id: candidate.observation_id,
    ...(candidate.task_revision === undefined ? {} : { task_revision: candidate.task_revision }),
    workspace_id: exposure.workspace_id,
    root_id: exposure.root_id,
    source_version: exposure.source_version,
    content_digest: exposure.content_digest,
    mention_span: mentionSpan,
    supporting_spans: supporting.spans,
    verbatim_text: mentionSpan.text,
    observation_kind: candidate.observation_kind ?? "instance_mention",
    ...(candidate.canonical_key === undefined ? {} : { canonical_key: candidate.canonical_key }),
    compatibility_keys: candidate.compatibility_keys ?? [],
    subject_match: candidate.subject_match,
    category_match: candidate.category_match,
    realization_state: candidate.realization_state,
    ...(candidate.realization_guard === undefined ? {} : { realization_guard: candidate.realization_guard }),
    temporal_reading: temporal.reading,
    ...(candidate.state_value === undefined ? {} : { state_value: candidate.state_value }),
    ...(candidate.effective_at_iso === undefined ? {} : { effective_at_iso: candidate.effective_at_iso }),
    ...(exposure.recorded_at === undefined ? {} : { recorded_at: exposure.recorded_at }),
    ...(candidate.supersedes_observation_id === undefined ? {} : { supersedes_observation_id: candidate.supersedes_observation_id }),
    read_target: expectedReadTarget(exposure)
  });

  options?.meter?.retain(observation, "admitted grounded observation");
  return { status: "admitted", observation };
}

export type GroundedEdgeSpanInput = Readonly<{
  edge_id: string;
  left_observation_id: string;
  right_observation_id: string;
  supporting_span_ids?: readonly string[];
  supporting_spans?: readonly IssuedSpanEntry[];
}>;

/** Verifies edge endpoints, catalog bindings (merging multi-fragment catalogs per pin), and supporting spans. */
export function resolveVerifiedEdgeSpans(
  input: GroundedEdgeSpanInput,
  observations: readonly GroundedObservation[],
  catalogs: readonly HostSpanCatalog[]
): readonly IssuedSpanEntry[] {
  if (input.left_observation_id === input.right_observation_id) {
    throw new CoreError("VALIDATION", `edge ${input.edge_id} cannot connect an observation to itself`);
  }
  const obsMap = new Map(observations.map((o) => [o.observation_id, o]));
  const left = obsMap.get(input.left_observation_id);
  const right = obsMap.get(input.right_observation_id);
  if (left === undefined || right === undefined) {
    throw new CoreError("NOT_FOUND", `edge endpoints (${input.left_observation_id}, ${input.right_observation_id}) must exist`);
  }
  const verifiedByPin = new Map<string, HostSpanCatalog[]>();
  for (const cat of catalogs) {
    const v = verifyCatalogBoundToExposure(cat);
    const key = canonicalJson([v.exposure.workspace_id, v.exposure.root_id, v.exposure.source_version, v.exposure.content_digest]);
    (verifiedByPin.get(key) ?? (verifiedByPin.set(key, []), verifiedByPin.get(key)!)).push(v);
  }
  if (input.supporting_spans !== undefined && input.supporting_spans.length > 0) {
    return dedupeVerifiedSpans(input.supporting_spans.map((span) => verifySpanAgainstCatalogs(span, verifiedByPin, observations)));
  }
  if (input.supporting_span_ids === undefined || input.supporting_span_ids.length === 0) {
    return dedupeVerifiedSpans([verifySpanAgainstCatalogs(left.mention_span, verifiedByPin, observations), verifySpanAgainstCatalogs(right.mention_span, verifiedByPin, observations)]);
  }
  const endpointCatalogs = [left, right].flatMap((o) => verifiedByPin.get(canonicalJson([o.workspace_id, o.root_id, o.source_version, o.content_digest])) ?? []);
  const searchCatalogs = endpointCatalogs.length > 0 ? [...new Set(endpointCatalogs)] : [...verifiedByPin.values()].flat();
  const spansById = new Map<string, IssuedSpanEntry[]>();
  for (const cat of searchCatalogs) {
    for (const span of cat.spans) (spansById.get(span.span_id) ?? (spansById.set(span.span_id, []), spansById.get(span.span_id)!)).push(span);
  }
  return dedupeVerifiedSpans(input.supporting_span_ids.map((id) => {
    const matches = spansById.get(id) ?? [];
    if (matches.length === 0) throw new CoreError("NOT_FOUND", `supporting span_id ${id} not found in verified catalogs`);
    const distinct = new Set(matches.map((m) => canonicalJson([m.workspace_id, m.root_id, m.source_version, m.content_digest, m.abs_start, m.abs_end, m.text])));
    if (distinct.size > 1) throw new CoreError("VALIDATION", `ambiguous or conflicting supporting span_id ${id}; pass verified supporting_spans`);
    return matches[0]!;
  }));
}

function dedupeVerifiedSpans(spans: readonly IssuedSpanEntry[]): readonly IssuedSpanEntry[] {
  const seen = new Set<string>();
  const out: IssuedSpanEntry[] = [];
  for (const span of spans) {
    const key = canonicalJson(span);
    if (!seen.has(key)) { seen.add(key); out.push(span); }
  }
  return out;
}

function verifySpanAgainstCatalogs(
  span: IssuedSpanEntry,
  verifiedByPin: ReadonlyMap<string, readonly HostSpanCatalog[]>,
  observations: readonly GroundedObservation[]
): IssuedSpanEntry {
  const matchingObs = observations.find(
    (o) => (span.workspace_id === undefined || o.workspace_id === span.workspace_id) &&
      o.root_id === span.root_id && o.source_version === span.source_version && o.content_digest === span.content_digest
  );
  const candidates = matchingObs !== undefined
    ? (verifiedByPin.get(canonicalJson([matchingObs.workspace_id, span.root_id, span.source_version, span.content_digest])) ?? [])
    : [...verifiedByPin.values()].flat().filter(
        (c) => (span.workspace_id === undefined || c.exposure.workspace_id === span.workspace_id) &&
          c.exposure.root_id === span.root_id && c.exposure.source_version === span.source_version && c.exposure.content_digest === span.content_digest
      );
  for (const cat of candidates) {
    const found = cat.spans.find((s) => canonicalJson(s) === canonicalJson(span));
    if (found !== undefined) return found;
  }
  throw new CoreError("VALIDATION", `supporting span ${span.span_id} (${span.root_id}@${span.source_version}) is not verified in supplied HostSpanCatalogs`);
}

/** Language-agnostic check for bare numeric strings lacking any alphabetic referent. */
export function isBareCountNumeral(text: string): boolean {
  const normalized = text.trim().replace(/^[([{"'`]+|[.,!?;:\])}"'`]+$/gu, "").trim();
  if (normalized.length === 0) return true;
  return /^[\p{N}]+(?:[.,\s-][\p{N}]+)*$/u.test(normalized);
}

function validateMentionSpanAndMetadata(
  exposure: SourceExposureDescriptor,
  candidate: GroundedObservationInput,
  spanMap: ReadonlyMap<string, IssuedSpanEntry>,
  options?: ObservationAdmissionOptions
): (ObservationAdmissionResult & { status: "rejected" }) | null {
  if (candidate.root_id !== exposure.root_id || candidate.source_version !== exposure.source_version || candidate.content_digest !== exposure.content_digest) {
    return reject(candidate.observation_id, "version_or_digest_mismatch", `candidate (${candidate.root_id}@${candidate.source_version}) does not match exposure`);
  }
  if (candidate.recorded_at !== undefined && candidate.recorded_at !== exposure.recorded_at) {
    return reject(candidate.observation_id, "exposure_metadata_mismatch", "caller recorded_at contradicts exposure recorded_at");
  }
  if (candidate.read_target !== undefined && canonicalJson(candidate.read_target) !== canonicalJson(expectedReadTarget(exposure))) {
    return reject(candidate.observation_id, "exposure_metadata_mismatch", "caller read_target contradicts exposure metadata");
  }
  const mentionSpan = spanMap.get(candidate.mention_span_id);
  if (mentionSpan === undefined) {
    return reject(candidate.observation_id, "unknown_mention_span", `span_id ${candidate.mention_span_id} not in exposure catalog`);
  }
  const boundaryFailure = checkSpanBoundaries(exposure, mentionSpan, candidate.observation_id);
  if (boundaryFailure !== null) return boundaryFailure;
  if (candidate.caller_quote !== undefined && candidate.caller_quote !== mentionSpan.text) {
    return reject(candidate.observation_id, "quote_mismatch", `caller_quote does not match host span bytes for ${mentionSpan.span_id}`);
  }
  const observationKind = candidate.observation_kind ?? "instance_mention";
  if (observationKind === "count_summary" && options?.reject_bare_count_summary === true) {
    return reject(candidate.observation_id, "count_summary_rejected", "count_summary observations rejected under policy");
  }
  if ((observationKind !== "count_summary" || options?.reject_bare_count_summary === true) && isBareCountNumeral(mentionSpan.text)) {
    return reject(candidate.observation_id, "count_numeral_without_referent", `bare count numeral ${JSON.stringify(mentionSpan.text)} lacks a referent`);
  }
  return null;
}

function resolveSupportingSpans(
  candidate: GroundedObservationInput,
  spanMap: ReadonlyMap<string, IssuedSpanEntry>
): Readonly<{ spans: readonly IssuedSpanEntry[] }> | (ObservationAdmissionResult & { status: "rejected" }) {
  const spans: IssuedSpanEntry[] = [];
  for (const sSpanId of candidate.supporting_span_ids ?? []) {
    const sSpan = spanMap.get(sSpanId);
    if (sSpan === undefined) return reject(candidate.observation_id, "unknown_supporting_span", `supporting span_id ${sSpanId} not in exposure catalog`);
    spans.push(sSpan);
  }
  return { spans };
}

function findUtf8QuoteByteOccurrences(
  timeSpan: IssuedSpanEntry,
  quote: string
): readonly Readonly<{ relStart: number; relEnd: number }>[] {
  const quoteBytes = Buffer.from(quote, "utf8");
  if (quoteBytes.length === 0 || quoteBytes.toString("utf8") !== quote || quote.trim().length === 0) return [];
  const timeBytes = Buffer.from(timeSpan.text, "utf8");
  const out: Array<{ relStart: number; relEnd: number }> = [];
  let bytePos = 0;
  while (bytePos <= timeBytes.length - quoteBytes.length) {
    const hit = timeBytes.indexOf(quoteBytes, bytePos);
    if (hit === -1) break;
    const end = hit + quoteBytes.length;
    if (isUtf8Boundary(timeBytes, hit) && isUtf8Boundary(timeBytes, end)) {
      out.push({ relStart: timeSpan.rel_start + hit, relEnd: timeSpan.rel_start + end });
    }
    bytePos = hit + 1;
  }
  return out;
}

function resolveTemporalReading(
  candidate: GroundedObservationInput,
  spanMap: ReadonlyMap<string, IssuedSpanEntry>,
  mentionSpan: IssuedSpanEntry,
  options?: ObservationAdmissionOptions
): Readonly<{ reading: GroundedObservation["temporal_reading"] }> | (ObservationAdmissionResult & { status: "rejected" }) {
  if (candidate.temporal_reading.kind === "undated") return { reading: { kind: "undated" } };
  const timeSpan = spanMap.get(candidate.temporal_reading.time_span_id);
  if (timeSpan === undefined) return reject(candidate.observation_id, "unknown_supporting_span", `time_span_id ${candidate.temporal_reading.time_span_id} not in catalog`);
  if (options?.allow_ungrounded_temporal_span !== true) {
    const quote = candidate.temporal_reading.caller_time_quote;
    if (quote !== undefined) {
      const occs = findUtf8QuoteByteOccurrences(timeSpan, quote);
      if (occs.length === 0 || (timeSpan.span_id === mentionSpan.span_id && quote.trim() === mentionSpan.text.trim())) {
        return { reading: { kind: "undated" } };
      }
    }
  }
  return { reading: { kind: "interval", start_iso: candidate.temporal_reading.start_iso, end_iso: candidate.temporal_reading.end_iso, time_span: timeSpan } };
}

function applyDisjointSiblingTemporalLocality(
  results: ObservationAdmissionResult[],
  candidates: readonly GroundedObservationInput[],
  options?: ObservationAdmissionOptions
): void {
  if (options?.allow_ungrounded_temporal_span === true) return;
  const admittedIdx: number[] = [];
  for (let i = 0; i < results.length; i += 1) if (results[i]!.status === "admitted") admittedIdx.push(i);
  if (admittedIdx.length < 2) return;
  const overlaps = (a: IssuedSpanEntry, b: IssuedSpanEntry): boolean =>
    Math.max(a.rel_start, b.rel_start) < Math.min(a.rel_end, b.rel_end);
  const disjoint = (a: IssuedSpanEntry, b: IssuedSpanEntry): boolean =>
    Math.max(a.rel_start, b.rel_start) >= Math.min(a.rel_end, b.rel_end);
  const quoteOf = (id: string): string | undefined => {
    const c = candidates.find((x) => x.observation_id === id);
    return c !== undefined && c.temporal_reading.kind === "interval" ? c.temporal_reading.caller_time_quote : undefined;
  };
  for (const idx of admittedIdx) {
    const result = results[idx]!;
    if (result.status !== "admitted") continue;
    const obs = result.observation;
    if (obs.temporal_reading.kind !== "interval") continue;
    const timeSpan = obs.temporal_reading.time_span;
    const mention = obs.mention_span;
    const siblings: GroundedObservation[] = [];
    for (const otherIdx of admittedIdx) {
      if (otherIdx === idx) continue;
      const other = results[otherIdx]!;
      if (other.status === "admitted" && disjoint(mention, other.observation.mention_span)) siblings.push(other.observation);
    }
    if (siblings.length === 0) continue;
    const overlappingSiblings = siblings.filter((s) => overlaps(timeSpan, s.mention_span));
    if (overlappingSiblings.length === 0) continue;
    const quote = quoteOf(obs.observation_id);
    const downgrade = quote === undefined
      ? overlappingSiblings.some(
          (sib) => timeSpan.span_id === sib.mention_span.span_id ||
            (timeSpan.rel_start === sib.mention_span.rel_start && timeSpan.rel_end === sib.mention_span.rel_end)
        )
      : !findUtf8QuoteByteOccurrences(timeSpan, quote).some((occ) =>
          overlappingSiblings.every((sib) => Math.max(occ.relStart, sib.mention_span.rel_start) >= Math.min(occ.relEnd, sib.mention_span.rel_end))
        );
    if (!downgrade) continue;
    const undated = GroundedObservationSchema.parse({ ...obs, temporal_reading: { kind: "undated" } });
    results[idx] = { status: "admitted", observation: undated };
  }
}

function expectedReadTarget(exposure: SourceExposureDescriptor): ObservationReadTarget {
  return {
    kind: "pinned_source",
    workspace_id: exposure.workspace_id,
    root_id: exposure.root_id,
    source_version: exposure.source_version,
    content_digest: exposure.content_digest,
    ...(exposure.delivery_slot === undefined ? {} : { delivery_id: exposure.delivery_slot.delivery_id, label: exposure.delivery_slot.label })
  };
}

function checkSpanBoundaries(exposure: SourceExposureDescriptor, span: IssuedSpanEntry, observationId: string): (ObservationAdmissionResult & { status: "rejected" }) | null {
  if (span.abs_start < exposure.start_byte || span.abs_end > exposure.end_byte || span.rel_end <= span.rel_start) {
    return reject(observationId, "span_outside_exposure", `span ${span.span_id} lies outside exposure byte range`);
  }
  const bytes = Buffer.from(exposure.text, "utf8");
  if (!isUtf8Boundary(bytes, span.rel_start) || !isUtf8Boundary(bytes, span.rel_end)) {
    return reject(observationId, "invalid_utf8_boundary", `span ${span.span_id} has non-UTF-8 boundary offsets`);
  }
  return null;
}

function reject(observationId: string, reason: ObservationAdmissionRefusalReason, detail: string): ObservationAdmissionResult & { status: "rejected" } {
  return { status: "rejected", observation_id: observationId, reason, detail };
}

function emitStructuralSpans(text: string, emit: (startUnit: number, endUnit: number, kind: IssuedSpanKind) => void): void {
  let lineStart = 0;
  while (lineStart <= text.length) {
    const newline = text.indexOf("\n", lineStart);
    const lineEnd = newline === -1 ? text.length : newline;
    if (lineEnd > lineStart) emit(lineStart, lineEnd, "line");
    if (newline === -1) break;
    lineStart = lineEnd + 1;
  }
  for (const sentMatch of text.matchAll(/[^.!?\u3002\uff01\uff1f\n]+(?:[.!?\u3002\uff01\uff1f]+|(?=$|\n))/gu)) {
    const sentStart = sentMatch.index ?? 0;
    const sentEnd = sentStart + sentMatch[0].length;
    emit(sentStart, sentEnd, "sentence");
    emitPunctuationClauses(text, sentStart, sentEnd, emit);
  }
}

function emitPunctuationClauses(text: string, sentStart: number, sentEnd: number, emit: (startUnit: number, endUnit: number, kind: IssuedSpanKind) => void): void {
  const body = text.slice(sentStart, sentEnd).replace(/[.!?\u3002\uff01\uff1f]+$/u, "");
  const bodyEnd = sentStart + body.length;
  let clauseStart = 0;
  for (const sep of body.matchAll(/[,;:\u2013\u2014\uff0c\uff1b\uff1a]|\s+-\s+/gu)) {
    const sepIndex = sep.index ?? 0;
    emit(sentStart + clauseStart, sentStart + sepIndex, "clause");
    clauseStart = sepIndex + sep[0].length;
  }
  if (clauseStart > 0) emit(sentStart + clauseStart, bodyEnd, "clause");
}

function trimCodeUnitRange(text: string, start: number, end: number): { start: number; end: number } | null {
  let left = start;
  let right = end;
  while (left < right && /\s/u.test(text.charAt(left))) left += 1;
  while (right > left && /\s/u.test(text.charAt(right - 1))) right -= 1;
  return right > left ? { start: left, end: right } : null;
}
