import {
  GroundedObservationInputSchema,
  GroundedObservationSchema,
  canonicalJson,
  compareObservationInstants,
  normalizeObservationInstantToUtc,
  type GroundedObservation,
  type GroundedObservationInput,
  type HostSpanCatalog,
  type IssuedSpanEntry,
  type ObservationAdmissionRefusalReason,
  type ObservationAdmissionResult,
  type ObservationReadTarget,
  type SourceExposureDescriptor,
  type SourceSemanticResourceLedger
} from "@do-soul/alaya-protocol";
import { isUtf8Boundary } from "../../memory/evidence-create/source-span-views.js";
import { verifyCatalogBoundToExposure } from "./span-catalog.js";
import {
  extractClockWitnessSpecs,
  findMatchingClockWitness,
  isFuzzyMultiDayRelativeWitness,
  parseIsoDayBounds,
  resolveGroundedTemporalWitness
} from "./temporal-witness-grounding.js";

const NUMERIC_LITERAL_RE = /[-+]?(?:(?:\d+(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?:[eE][-+]?\d+)?/gu;
const MIDNIGHT_UTC_RE = /T00:00:00(?:\.0+)?Z$/u;
const PRECEDING_QUANTIFIER_RE = /^\s*(?:x\s*|of\s+(?:the\s+|my\s+)?)?$/iu;

export type ObservationAdmissionOptions = Readonly<{
  reject_bare_count_summary?: boolean;
  allow_ungrounded_temporal_span?: boolean;
  verify_proposal_operands?: boolean;
  meter?: SourceSemanticResourceLedger;
}>;

/** Language-agnostic check for bare numeric strings lacking any alphabetic referent. */
export function isBareCountNumeral(text: string): boolean {
  const normalized = text.trim().replace(/^[([{"'`]+|[.,!?;:\])}"'`]+$/gu, "").trim();
  if (normalized.length === 0) return true;
  return /^[\p{N}]+(?:[.,\s-][\p{N}]+)*$/u.test(normalized);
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
  const temporal = resolveTemporalReading(candidate, spanMap, mentionSpan, exposure.recorded_at, options);
  if ("reason" in temporal) return temporal;
  const effResolved = resolveEffectiveAtIso(
    candidate.effective_at_iso,
    exposure.recorded_at,
    temporal.reading,
    candidate.temporal_reading.kind === "interval" ? candidate.temporal_reading.caller_time_quote : undefined,
    temporal.quoteRange,
    options
  );
  const usedTimeRanges = effResolved.matchedClockRange !== undefined
    ? [...temporal.usedSpanRanges, effResolved.matchedClockRange]
    : temporal.usedSpanRanges;
  const operandFailure = verifyMeasureAndValueQuote(candidate, [mentionSpan, ...supporting.spans], temporal.usedSpanId, usedTimeRanges, options);
  if (operandFailure !== null) return operandFailure;
  const effectiveAtIso = effResolved.effectiveAtIso;
  const observation = GroundedObservationSchema.parse({
    observation_id: candidate.observation_id, workspace_id: exposure.workspace_id,
    root_id: exposure.root_id, source_version: exposure.source_version, content_digest: exposure.content_digest,
    mention_span: mentionSpan, supporting_spans: supporting.spans, verbatim_text: mentionSpan.text,
    observation_kind: candidate.observation_kind ?? "instance_mention",
    compatibility_keys: candidate.compatibility_keys ?? [],
    subject_match: candidate.subject_match, category_match: candidate.category_match, realization_state: candidate.realization_state,
    temporal_reading: temporal.reading, read_target: expectedReadTarget(exposure),
    ...(candidate.task_revision === undefined ? {} : { task_revision: candidate.task_revision }),
    ...(candidate.canonical_key === undefined ? {} : { canonical_key: candidate.canonical_key }),
    ...(candidate.realization_guard === undefined ? {} : { realization_guard: candidate.realization_guard }),
    ...(candidate.state_value === undefined ? {} : { state_value: candidate.state_value }),
    ...(candidate.bindings === undefined ? {} : { bindings: candidate.bindings }),
    ...(candidate.goal_ids === undefined ? {} : { goal_ids: candidate.goal_ids }),
    ...(candidate.measure === undefined ? {} : { measure: candidate.measure }),
    ...(candidate.support_role === undefined ? {} : { support_role: candidate.support_role }),
    ...(candidate.referent_resolution === undefined ? {} : { referent_resolution: candidate.referent_resolution }),
    ...(effectiveAtIso === undefined ? {} : { effective_at_iso: effectiveAtIso }),
    ...(exposure.recorded_at === undefined ? {} : { recorded_at: exposure.recorded_at }),
    ...(candidate.supersedes_observation_id === undefined ? {} : { supersedes_observation_id: candidate.supersedes_observation_id })
  });

  options?.meter?.retain(observation, "admitted grounded observation");
  return { status: "admitted", observation };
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

export type NumericSpanToken = Readonly<{ start: number; end: number; value: number }>;
type QuoteCodeRange = Readonly<{ start: number; end: number; spanTokens: readonly NumericSpanToken[] }>;
type QuoteSpanMatch = Readonly<{ spanText: string; spanTokens: readonly NumericSpanToken[]; quoteCodeStart: number; quoteCodeEnd: number }>;

export function exactNumericMatch(tokValue: number, targetVal: number): boolean {
  if (targetVal === 0 || tokValue === 0) return tokValue === 0 && targetVal === 0;
  if (Math.sign(tokValue) !== Math.sign(targetVal)) return false;
  return Math.abs(tokValue - targetVal) <= 1e-12 * Math.max(Math.abs(tokValue), Math.abs(targetVal));
}

export function extractCompleteNumericTokens(text: string): NumericSpanToken[] {
  const out: NumericSpanToken[] = [];
  for (const match of text.matchAll(NUMERIC_LITERAL_RE)) {
    let start = match.index;
    let raw = match[0];
    const end = start + raw.length;
    if ((raw.startsWith("-") || raw.startsWith("+")) && start > 0 && /[\p{Nd}\p{L})]/u.test(text[start - 1]!)) {
      start += 1;
      raw = raw.slice(1);
    }
    if (start > 0 && (/[\p{Nd}\p{L}_]/u.test(text[start - 1]!) || text[start - 1] === ".")) continue;
    const tail = text.slice(end);
    if (end < text.length && (/[\p{Nd}_]/u.test(text[end]!) || (text[end] === "." && end + 1 < text.length && /\d/u.test(text[end + 1]!)) || /^\p{L}+[\p{Nd}_]/u.test(tail))) continue;
    const value = Number(raw.replace(/,/gu, ""));
    if (Number.isFinite(value)) out.push({ start, end, value });
  }
  return out;
}

function findUnsplitQuoteCodeRanges(span: IssuedSpanEntry, quote: string): QuoteCodeRange[] {
  const occs = findUtf8QuoteByteOccurrences(span, quote);
  if (occs.length === 0) return [];
  const spanBytes = Buffer.from(span.text, "utf8");
  const spanTokens = extractCompleteNumericTokens(span.text);
  const ranges: QuoteCodeRange[] = [];
  for (const occ of occs) {
    const relByteStart = occ.relStart - span.rel_start;
    const relByteEnd = occ.relEnd - span.rel_start;
    const start = spanBytes.subarray(0, relByteStart).toString("utf8").length;
    const end = start + spanBytes.subarray(relByteStart, relByteEnd).toString("utf8").length;
    const splitsToken = spanTokens.some((tok) => tok.start < end && tok.end > start && !(tok.start >= start && tok.end <= end));
    if (!splitsToken) ranges.push({ start, end, spanTokens });
  }
  return ranges;
}

function collectValidValueQuoteMatches(groundedSpans: readonly IssuedSpanEntry[], valueQuote: string): QuoteSpanMatch[] {
  if (valueQuote.trim().length === 0) return [];
  const matches: QuoteSpanMatch[] = [];
  for (const span of groundedSpans) {
    for (const r of findUnsplitQuoteCodeRanges(span, valueQuote)) {
      matches.push({ spanText: span.text, spanTokens: r.spanTokens, quoteCodeStart: r.start, quoteCodeEnd: r.end });
    }
  }
  return matches;
}

function verifyMeasureAndValueQuote(
  candidate: GroundedObservationInput,
  groundedSpans: readonly IssuedSpanEntry[],
  excludedTimeSpanId: string | undefined,
  excludedAtomRanges: ReadonlyArray<readonly [number, number]>,
  options?: ObservationAdmissionOptions
): (ObservationAdmissionResult & { status: "rejected" }) | null {
  const quoteMatches = candidate.value_quote === undefined ? undefined : collectValidValueQuoteMatches(groundedSpans, candidate.value_quote);
  if (quoteMatches !== undefined && quoteMatches.length === 0) {
    return reject(candidate.observation_id, "ungrounded_measure_operand", "value_quote must match unsplit grounded span UTF-8 bytes verbatim");
  }
  if (candidate.measure === undefined || (options?.verify_proposal_operands !== true && candidate.value_quote === undefined)) return null;
  const targetVal = candidate.measure.value;
  if (candidate.measure.basis === "singular_instance" && targetVal === 1) {
    const nonTimeTokens = groundedSpans.flatMap((s) =>
      extractCompleteNumericTokens(s.text).filter(
        (t) => s.span_id !== excludedTimeSpanId || !excludedAtomRanges.some(([sStart, sEnd]) => t.start >= sStart && t.end <= sEnd)
      )
    );
    if (nonTimeTokens.length > 0 && !nonTimeTokens.some((t) => exactNumericMatch(t.value, 1))) {
      return reject(candidate.observation_id, "ungrounded_measure_operand", "singular_instance measure contradicted by non-temporal span numerals");
    }
    if (quoteMatches === undefined) return null;
    const singularOk = quoteMatches.some((m) => {
      const contained = m.spanTokens.filter((t) => t.start >= m.quoteCodeStart && t.end <= m.quoteCodeEnd);
      if (contained.length > 0 && !contained.some((t) => exactNumericMatch(t.value, 1))) return false;
      const precededByContradiction = m.spanTokens.some(
        (t) => t.end <= m.quoteCodeStart && !exactNumericMatch(t.value, 1) && PRECEDING_QUANTIFIER_RE.test(m.spanText.slice(t.end, m.quoteCodeStart))
      );
      return !precededByContradiction;
    });
    return singularOk ? null : reject(candidate.observation_id, "ungrounded_measure_operand", "singular_instance measure contradicted by value_quote numerals");
  }
  const tokensOk = quoteMatches !== undefined
    ? quoteMatches.some((m) => m.spanTokens.some((t) => t.start >= m.quoteCodeStart && t.end <= m.quoteCodeEnd && exactNumericMatch(t.value, targetVal)))
    : groundedSpans.some((s) => extractCompleteNumericTokens(s.text).some((t) => exactNumericMatch(t.value, targetVal)));
  return tokensOk
    ? null
    : reject(candidate.observation_id, "ungrounded_measure_operand", `measure value ${targetVal} is not grounded in complete numeric tokens`);
}

function resolveEffectiveAtIso(
  effectiveAtIso: string | undefined, recordedAt: string | undefined,
  temporalReading: GroundedObservation["temporal_reading"], callerTimeQuote: string | undefined,
  quoteRange: readonly [number, number] | undefined, options?: ObservationAdmissionOptions
): Readonly<{ effectiveAtIso: string | undefined; matchedClockRange?: readonly [number, number] }> {
  if (effectiveAtIso === undefined || options?.verify_proposal_operands !== true) return { effectiveAtIso };
  if (temporalReading.kind === "interval") {
    const validatedWitness = callerTimeQuote ?? temporalReading.time_span.text;
    const dayBounds = parseIsoDayBounds(temporalReading.start_iso, temporalReading.end_iso);
    if (isFuzzyMultiDayRelativeWitness(validatedWitness) || (dayBounds !== undefined && dayBounds.spanDays >= 1)) {
      return { effectiveAtIso: undefined };
    }
  }
  const normEff = normalizeObservationInstantToUtc(effectiveAtIso);
  if (normEff === undefined) return { effectiveAtIso: undefined };
  const normRec = recordedAt !== undefined ? normalizeObservationInstantToUtc(recordedAt) : undefined;
  if (temporalReading.kind === "undated") {
    return { effectiveAtIso: normRec !== undefined && normEff.slice(0, 10) === normRec.slice(0, 10) ? recordedAt : undefined };
  }
  const geStart = compareObservationInstants(normEff, temporalReading.start_iso);
  const leEnd = compareObservationInstants(normEff, temporalReading.end_iso);
  if (geStart === undefined || leEnd === undefined || geStart < 0 || leEnd > 0) return { effectiveAtIso: undefined };
  const sameDayAsRecorded = normRec !== undefined && normEff.slice(0, 10) === normRec.slice(0, 10);
  if (sameDayAsRecorded && MIDNIGHT_UTC_RE.test(normEff) && !MIDNIGHT_UTC_RE.test(normRec!)) {
    const recGeStart = compareObservationInstants(normRec!, temporalReading.start_iso);
    const recLeEnd = compareObservationInstants(normRec!, temporalReading.end_iso);
    if (recGeStart !== undefined && recLeEnd !== undefined && recGeStart >= 0 && recLeEnd <= 0) return { effectiveAtIso: recordedAt };
  }
  if (!MIDNIGHT_UTC_RE.test(normEff)) {
    if (sameDayAsRecorded && normEff === normRec) return { effectiveAtIso: recordedAt };
    const fullClocks = extractClockWitnessSpecs(temporalReading.time_span.text);
    const eligibleClocks = quoteRange === undefined
      ? fullClocks
      : fullClocks.filter((c) => quoteRange[0] <= c.start && c.end <= quoteRange[1]);
    const matchedClock = findMatchingClockWitness(normEff, eligibleClocks);
    if (matchedClock === undefined) {
      const midnightIso = `${normEff.slice(0, 10)}T00:00:00.000Z`;
      const midGe = compareObservationInstants(midnightIso, temporalReading.start_iso);
      const midLe = compareObservationInstants(midnightIso, temporalReading.end_iso);
      return { effectiveAtIso: midGe !== undefined && midLe !== undefined && midGe >= 0 && midLe <= 0 ? midnightIso : undefined };
    }
    return { effectiveAtIso, matchedClockRange: [matchedClock.start, matchedClock.end] };
  }
  return { effectiveAtIso };
}

/** Finds exact UTF-8 byte-boundary occurrences of a trimmed non-empty substring inside an issued span. */
export function findUtf8QuoteByteOccurrences(
  span: IssuedSpanEntry,
  quote: string
): readonly Readonly<{ relStart: number; relEnd: number }>[] {
  const quoteBytes = Buffer.from(quote, "utf8");
  if (quoteBytes.length === 0 || quoteBytes.toString("utf8") !== quote || quote.trim().length === 0) return [];
  const spanBytes = Buffer.from(span.text, "utf8");
  const out: Array<{ relStart: number; relEnd: number }> = [];
  let bytePos = 0;
  while (bytePos <= spanBytes.length - quoteBytes.length) {
    const hit = spanBytes.indexOf(quoteBytes, bytePos);
    if (hit === -1) break;
    const end = hit + quoteBytes.length;
    if (isUtf8Boundary(spanBytes, hit) && isUtf8Boundary(spanBytes, end)) {
      out.push({ relStart: span.rel_start + hit, relEnd: span.rel_start + end });
    }
    bytePos = hit + 1;
  }
  return out;
}

type ResolvedTemporal = Readonly<{
  reading: GroundedObservation["temporal_reading"];
  usedSpanId?: string;
  usedSpanRanges: ReadonlyArray<readonly [number, number]>;
  quoteRange?: readonly [number, number];
}>;

function resolveTemporalReading(
  candidate: GroundedObservationInput,
  spanMap: ReadonlyMap<string, IssuedSpanEntry>,
  mentionSpan: IssuedSpanEntry,
  recordedAt: string | undefined,
  options?: ObservationAdmissionOptions
): ResolvedTemporal | (ObservationAdmissionResult & { status: "rejected" }) {
  const undated: ResolvedTemporal = { reading: { kind: "undated" }, usedSpanRanges: [] };
  if (candidate.temporal_reading.kind === "undated") return undated;
  const timeSpan = spanMap.get(candidate.temporal_reading.time_span_id);
  if (timeSpan === undefined) return reject(candidate.observation_id, "unknown_supporting_span", `time_span_id ${candidate.temporal_reading.time_span_id} not in catalog`);
  const intervalReading: GroundedObservation["temporal_reading"] = {
    kind: "interval", start_iso: candidate.temporal_reading.start_iso, end_iso: candidate.temporal_reading.end_iso, time_span: timeSpan
  };
  if (options?.allow_ungrounded_temporal_span === true) return { reading: intervalReading, usedSpanRanges: [] };
  const quote = candidate.temporal_reading.caller_time_quote;
  const strictProposalMode = options?.verify_proposal_operands === true;
  if (quote !== undefined) {
    if (timeSpan.span_id === mentionSpan.span_id && quote.trim() === mentionSpan.text.trim()) return undated;
    for (const qr of findUnsplitQuoteCodeRanges(timeSpan, quote)) {
      const check = resolveGroundedTemporalWitness({
        witnessText: quote, fullSpanText: timeSpan.text, quoteOffsetRange: [qr.start, qr.end],
        startIso: candidate.temporal_reading.start_iso, endIso: candidate.temporal_reading.end_iso,
        recordedAt, strictProposalMode, enforceRelativeAndAnchor: true
      });
      if (check.supported) {
        return { reading: intervalReading, usedSpanId: timeSpan.span_id, usedSpanRanges: check.usedSpanRanges, quoteRange: [qr.start, qr.end] };
      }
    }
    return undated;
  }
  const check = resolveGroundedTemporalWitness({
    witnessText: timeSpan.text, fullSpanText: timeSpan.text,
    startIso: candidate.temporal_reading.start_iso, endIso: candidate.temporal_reading.end_iso,
    recordedAt, strictProposalMode, enforceRelativeAndAnchor: strictProposalMode
  });
  if (strictProposalMode && !check.supported) return undated;
  return { reading: intervalReading, usedSpanId: timeSpan.span_id, usedSpanRanges: check.supported ? check.usedSpanRanges : [] };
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
    const rawCandidate = candidates.find((x) => x.observation_id === obs.observation_id);
    if (rawCandidate !== undefined) {
      const parsedCandidate = GroundedObservationInputSchema.parse(rawCandidate);
      const recheckFailure = verifyMeasureAndValueQuote(parsedCandidate, [obs.mention_span, ...obs.supporting_spans], undefined, [], options);
      if (recheckFailure !== null) {
        results[idx] = recheckFailure;
        continue;
      }
    }
    const resolvedEffective = resolveEffectiveAtIso(obs.effective_at_iso, obs.recorded_at, { kind: "undated" }, undefined, undefined, options).effectiveAtIso;
    const { effective_at_iso: _dropped, ...obsRest } = obs;
    const undated = GroundedObservationSchema.parse({
      ...obsRest,
      ...(resolvedEffective === undefined ? {} : { effective_at_iso: resolvedEffective }),
      temporal_reading: { kind: "undated" }
    });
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
