import {
  GroundedObservationInputSchema,
  GroundedObservationSchema,
  canonicalJson,
  compareObservationInstants,
  type GroundedObservation,
  type GroundedObservationInput,
  type HostSpanCatalog,
  type IssuedSpanEntry,
  type ObservationAdmissionRefusalReason,
  type ObservationAdmissionResult,
  type ObservationIdentitySort,
  type ObservationReadTarget,
  type SourceExposureDescriptor,
  type SourceSemanticResourceLedger
} from "@do-soul/alaya-protocol";
import { isUtf8Boundary } from "../../memory/evidence-create/source-span-views.js";
import { admissionObservationId, reconcileObservationAdmission } from "./observation-admission-identity.js";
import { observationOperandSpans, observationSpanMatchesPin, readTargetMatchesObsPin } from "./physical-interval-coverage.js";
import { isProposalIdentifierGroundedInExposure, normalizeBindingValue, reconcileObservationBindings } from "./premise-bindings.js";
import { resolveSpanTurnAttribution, verifyCatalogBoundToExposure } from "./span-catalog.js";

const NUMERIC_LITERAL_RE = /[-+]?(?:(?:\d+(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?:[eE][-+]?\d+)?/gu;
const UNSPACED_SCRIPT_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

export type ObservationAdmissionOptions = Readonly<{
  reject_bare_count_summary?: boolean;
  allow_ungrounded_temporal_span?: boolean;
  verify_proposal_operands?: boolean;
  identity_sort?: ObservationIdentitySort;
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
  const individual = candidates.map((candidate) => admitObservationWithVerifiedCatalog(catalog, spanMap, candidate, options));
  const { rejections } = reconcileObservationAdmission(individual, options);
  const results = individual.map((result) => rejections.get(admissionObservationId(result)) ?? result);
  applyDisjointSiblingTemporalLocality(results, candidates, options);
  const { observations: admitted, rejections: finalRejections } = reconcileObservationAdmission(results, options);
  for (const [index, result] of results.entries()) {
    results[index] = finalRejections.get(admissionObservationId(result)) ?? result;
  }
  return { catalog, admitted, results };
}

/** Checks the full caller row before it can participate in binding or ID resolution. */
export function admitFullCallerObservation(
  obs: GroundedObservation,
  taskRevision: string,
  identitySort?: ObservationIdentitySort,
  meter?: SourceSemanticResourceLedger
): ObservationAdmissionResult {
  meter?.charge(1, 256, "full caller observation admission");
  const id = obs.observation_id;
  if (!readTargetMatchesObsPin(obs.read_target, obs) || !observationOperandSpans(obs).every((span) => observationSpanMatchesPin(span, obs))) {
    return reject(id, "version_or_digest_mismatch", "observation operands and read target must match the observation pin");
  }
  if (obs.verbatim_text !== obs.mention_span.text) {
    return reject(id, "quote_mismatch", "verbatim_text must match the mention span");
  }
  const groundingFailure = validateMentionKind(id, obs.observation_kind, obs.mention_span.text)
    ?? verifyExplicitNumericMeasure(obs, [obs.mention_span, ...obs.supporting_spans], { verify_proposal_operands: true, meter });
  if (groundingFailure !== null) return groundingFailure;
  const binding = reconcileObservationBindings(obs, identitySort);
  if ("reason" in binding) return reject(id, binding.reason, binding.detail);
  return { status: "admitted", observation: { ...obs, task_revision: obs.task_revision ?? taskRevision } };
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
  const temporal = resolveTemporalReading(candidate, spanMap, options, exposure);
  if ("reason" in temporal) return temporal;
  const operandFailure = verifyExplicitNumericMeasure(candidate, [mentionSpan, ...supporting.spans], options);
  if (operandFailure !== null) return operandFailure;
  const bindingResult = reconcileObservationBindings(candidate, options?.identity_sort);
  if ("reason" in bindingResult) return reject(candidate.observation_id, bindingResult.reason, bindingResult.detail);
  if (options?.verify_proposal_operands === true && !isProposalIdentifierGroundedInExposure(exposure.text, candidate.canonical_key, bindingResult.bindings)) {
    return reject(candidate.observation_id, "quote_mismatch", "proposed entity or canonical_key identifier has no lexical grounding in exposure text");
  }
  const effectiveAtIso = resolveEffectiveAtIso(candidate.effective_at_iso, temporal.reading, options);
  const subjectMatch = resolveAdmittedSubjectMatch(
    candidate.subject_match, exposure, mentionSpan, supporting.spans, bindingResult.bindings, options
  );

  const observation = GroundedObservationSchema.parse({
    observation_id: candidate.observation_id, workspace_id: exposure.workspace_id,
    root_id: exposure.root_id, source_version: exposure.source_version, content_digest: exposure.content_digest,
    mention_span: mentionSpan, supporting_spans: supporting.spans, verbatim_text: mentionSpan.text,
    observation_kind: candidate.observation_kind ?? "instance_mention",
    compatibility_keys: candidate.compatibility_keys ?? [],
    subject_match: subjectMatch, category_match: candidate.category_match, realization_state: candidate.realization_state,
    temporal_reading: temporal.reading, read_target: expectedReadTarget(exposure),
    ...(candidate.task_revision === undefined ? {} : { task_revision: candidate.task_revision }),
    ...(candidate.canonical_key === undefined ? {} : { canonical_key: candidate.canonical_key }),
    ...(candidate.realization_guard === undefined ? {} : { realization_guard: candidate.realization_guard }),
    ...(candidate.state_value === undefined ? {} : { state_value: candidate.state_value }),
    ...(bindingResult.bindings === undefined ? {} : { bindings: bindingResult.bindings }),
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
  return validateMentionKind(candidate.observation_id, candidate.observation_kind ?? "instance_mention", mentionSpan.text, options);
}

function validateMentionKind(
  id: string, kind: GroundedObservation["observation_kind"], mentionText: string, options?: ObservationAdmissionOptions
): Extract<ObservationAdmissionResult, { status: "rejected" }> | null {
  if (kind === "count_summary" && options?.reject_bare_count_summary === true) {
    return reject(id, "count_summary_rejected", "count_summary observations rejected under policy");
  }
  if (kind !== "count_summary" && isBareCountNumeral(mentionText)) {
    return reject(id, "count_numeral_without_referent", `bare count numeral ${JSON.stringify(mentionText)} lacks a referent`);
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

type NumericSpanToken = Readonly<{ start: number; end: number; value: number }>;
type QuoteCodeRange = Readonly<{ relStart: number; relEnd: number; start: number; end: number; spanTokens: readonly NumericSpanToken[] }>;

function exactNumericMatch(tokValue: number, targetVal: number): boolean {
  if (targetVal === 0 || tokValue === 0) return tokValue === 0 && targetVal === 0;
  if (Math.sign(tokValue) !== Math.sign(targetVal)) return false;
  return Math.abs(tokValue - targetVal) <= 1e-12 * Math.max(Math.abs(tokValue), Math.abs(targetVal));
}

function isIdentifierLetter(ch: string): boolean {
  return (ch === "_" || /\p{L}/u.test(ch)) && !UNSPACED_SCRIPT_RE.test(ch);
}

function hasTrailingIdentifierDigits(text: string, from: number): boolean {
  let sawIdLetter = false;
  for (let pos = from; pos < text.length; ) {
    const cp = text.codePointAt(pos)!;
    const ch = String.fromCodePoint(cp);
    pos += cp > 0xffff ? 2 : 1;
    if (isIdentifierLetter(ch)) {
      sawIdLetter = true;
      continue;
    }
    return sawIdLetter && /\p{Nd}/u.test(ch);
  }
  return false;
}

function extractCompleteNumericTokens(text: string, meter?: SourceSemanticResourceLedger): NumericSpanToken[] {
  meter?.charge(Math.max(1, Math.ceil(Math.max(1, text.length) / 64)), text.length * 2, "numeric token scan");
  const out: NumericSpanToken[] = [];
  for (const match of text.matchAll(NUMERIC_LITERAL_RE)) {
    let start = match.index;
    let raw = match[0];
    const end = start + raw.length;
    const prevSign = start > 0 ? text.slice(Math.max(0, start - 2), start).match(/[\s\S]$/u)?.[0] : undefined;
    if ((raw.startsWith("-") || raw.startsWith("+")) && prevSign !== undefined && (/\p{Nd}/u.test(prevSign) || isIdentifierLetter(prevSign) || prevSign === ")")) {
      start += 1;
      raw = raw.slice(1);
    }
    const prev = start > 0 ? text.slice(Math.max(0, start - 2), start).match(/[\s\S]$/u)?.[0] : undefined;
    if (prev !== undefined && (/\p{Nd}/u.test(prev) || isIdentifierLetter(prev) || prev === ".")) continue;
    const next = end < text.length ? text.slice(end, Math.min(text.length, end + 2)).match(/^[\s\S]/u)?.[0] : undefined;
    if (next !== undefined && (/\p{Nd}/u.test(next) || next === "_" || (next === "." && end + 1 < text.length && /\d/u.test(text[end + 1]!)))) continue;
    if (hasTrailingIdentifierDigits(text, end)) continue;
    const value = Number(raw.replace(/,/gu, ""));
    if (Number.isFinite(value)) out.push({ start, end, value });
  }
  return out;
}

function findUtf8QuoteMatchesLinear(
  span: IssuedSpanEntry,
  quote: string,
  meter?: SourceSemanticResourceLedger
): readonly Readonly<{ relStart: number; relEnd: number; start: number; end: number }>[] {
  meter?.charge(Math.max(1, Math.ceil(Math.max(1, quote.length) / 64)), quote.length * 2, "quote validation");
  const quoteBytes = Buffer.from(quote, "utf8");
  if (quoteBytes.length === 0 || quoteBytes.toString("utf8") !== quote || quote.trim().length === 0) return [];
  const text = span.text, n = text.length, m = quote.length;
  if (m > n) return [];
  const spanBytes = Buffer.from(text, "utf8");
  meter?.charge(Math.max(1, Math.ceil((spanBytes.length + quoteBytes.length) / 64)), spanBytes.length + (n + 1) * 4 + m * 4, "quote span scan");
  const cuToRelByte = new Int32Array(n + 1).fill(-1);
  let cu = 0;
  for (let b = 0; b < spanBytes.length && cu <= n; ) {
    cuToRelByte[cu] = span.rel_start + b;
    const lead = spanBytes[b]!;
    if (lead < 0x80) { b += 1; cu += 1; }
    else if (lead < 0xe0) { b += 2; cu += 1; }
    else if (lead < 0xf0) { b += 3; cu += 1; }
    else { b += 4; cu += 2; }
  }
  if (cu === n) cuToRelByte[n] = span.rel_start + spanBytes.length;
  const pi = new Int32Array(m);
  for (let i = 1, q = 0; i < m; i += 1) {
    while (q > 0 && quote.charCodeAt(q) !== quote.charCodeAt(i)) q = pi[q - 1]!;
    if (quote.charCodeAt(q) === quote.charCodeAt(i)) q += 1;
    pi[i] = q;
  }
  const out: Array<{ relStart: number; relEnd: number; start: number; end: number }> = [];
  for (let i = 0, q = 0; i < n; i += 1) {
    const ch = text.charCodeAt(i);
    while (q > 0 && quote.charCodeAt(q) !== ch) q = pi[q - 1]!;
    if (quote.charCodeAt(q) === ch) q += 1;
    if (q === m) {
      const start = i - m + 1, end = i + 1;
      const relStart = cuToRelByte[start]!, relEnd = cuToRelByte[end]!;
      if (relStart >= 0 && relEnd >= 0) {
        meter?.charge(1, 32, "quote match hit");
        out.push({ relStart, relEnd, start, end });
      }
      q = pi[q - 1]!;
    }
  }
  return out;
}

function findUnsplitQuoteCodeRanges(span: IssuedSpanEntry, quote: string, meter?: SourceSemanticResourceLedger): QuoteCodeRange[] {
  const occs = findUtf8QuoteMatchesLinear(span, quote, meter);
  if (occs.length === 0) return [];
  const spanTokens = extractCompleteNumericTokens(span.text, meter);
  const ranges: QuoteCodeRange[] = [];
  let leftIdx = 0, rightIdx = 0;
  for (const occ of occs) {
    while (leftIdx < spanTokens.length && spanTokens[leftIdx]!.end <= occ.start) leftIdx += 1;
    while (rightIdx < spanTokens.length && spanTokens[rightIdx]!.end <= occ.end) rightIdx += 1;
    const splitsLeft = leftIdx < spanTokens.length && spanTokens[leftIdx]!.start < occ.start;
    const splitsRight = rightIdx < spanTokens.length && spanTokens[rightIdx]!.start < occ.end;
    if (!splitsLeft && !splitsRight) ranges.push({ ...occ, spanTokens });
  }
  return ranges;
}

function rangesContainNumericTarget(ranges: readonly QuoteCodeRange[], targetVal: number): boolean {
  if (ranges.length === 0) return false;
  const matching = ranges[0]!.spanTokens.filter((t) => exactNumericMatch(t.value, targetVal));
  if (matching.length === 0) return false;
  let mIdx = 0;
  for (const r of ranges) {
    while (mIdx < matching.length && matching[mIdx]!.start < r.start) mIdx += 1;
    if (mIdx < matching.length && matching[mIdx]!.end <= r.end) return true;
  }
  return false;
}

/**
 * Enforces explicit numeric literal grounding for `measure` on caller proposals (`verify_proposal_operands === true`)
 * or whenever `value_quote` is supplied. Entity/event counting uses `identity_quotient`, not unnumbered `singular_instance` measures.
 */
function verifyExplicitNumericMeasure(
  candidate: Pick<GroundedObservationInput, "observation_id" | "measure" | "value_quote">,
  groundedSpans: readonly IssuedSpanEntry[],
  options?: ObservationAdmissionOptions
): (ObservationAdmissionResult & { status: "rejected" }) | null {
  const perSpanRanges = candidate.value_quote === undefined
    ? undefined
    : groundedSpans.map((span) => findUnsplitQuoteCodeRanges(span, candidate.value_quote!, options?.meter));
  if (perSpanRanges !== undefined && perSpanRanges.every((r) => r.length === 0)) {
    return reject(candidate.observation_id, "ungrounded_measure_operand", "value_quote must match unsplit grounded span UTF-8 bytes verbatim");
  }
  if (candidate.measure === undefined || (options?.verify_proposal_operands !== true && perSpanRanges === undefined)) return null;
  if (options?.verify_proposal_operands === true && candidate.measure.basis === "singular_instance") {
    return reject(candidate.observation_id, "ungrounded_measure_operand", "caller proposals must count singular instances via identity_quotient rather than unnumbered singular_instance measures");
  }
  const targetVal = candidate.measure.value;
  const tokensOk = perSpanRanges !== undefined
    ? perSpanRanges.some((ranges) => rangesContainNumericTarget(ranges, targetVal))
    : groundedSpans.some((s) => extractCompleteNumericTokens(s.text, options?.meter).some((t) => exactNumericMatch(t.value, targetVal)));
  return tokensOk
    ? null
    : reject(candidate.observation_id, "ungrounded_measure_operand", `measure value ${targetVal} is not grounded in complete numeric literal tokens`);
}

/**
 * Preserves physical `recorded_at` authority on `undated` proposals and prevents point `effective_at_iso`
 * from collapsing any non-point `[start_iso, end_iso]` interval (`start_iso < end_iso`).
 */
function resolveEffectiveAtIso(
  effectiveAtIso: string | undefined,
  temporalReading: GroundedObservation["temporal_reading"],
  options?: ObservationAdmissionOptions
): string | undefined {
  if (effectiveAtIso === undefined || options?.verify_proposal_operands !== true) return effectiveAtIso;
  if (temporalReading.kind === "undated") return undefined;
  const spanWidth = compareObservationInstants(temporalReading.start_iso, temporalReading.end_iso);
  const matchesPoint = compareObservationInstants(effectiveAtIso, temporalReading.start_iso);
  return spanWidth === 0 && matchesPoint === 0 ? effectiveAtIso : undefined;
}

function resolveTemporalReading(
  candidate: GroundedObservationInput,
  spanMap: ReadonlyMap<string, IssuedSpanEntry>,
  options?: ObservationAdmissionOptions,
  exposure?: SourceExposureDescriptor
): Readonly<{ reading: GroundedObservation["temporal_reading"] }> | (ObservationAdmissionResult & { status: "rejected" }) {
  if (candidate.temporal_reading.kind === "undated") return { reading: { kind: "undated" } };
  const timeSpan = spanMap.get(candidate.temporal_reading.time_span_id);
  if (timeSpan === undefined) return reject(candidate.observation_id, "unknown_supporting_span", `time_span_id ${candidate.temporal_reading.time_span_id} not in catalog`);
  if (options?.allow_ungrounded_temporal_span !== true) {
    const quote = candidate.temporal_reading.caller_time_quote;
    if (options?.verify_proposal_operands === true && quote === undefined) return { reading: { kind: "undated" } };
    if (quote !== undefined) {
      const ranges = findUnsplitQuoteCodeRanges(timeSpan, quote, options?.meter);
      if (ranges.length === 0 || quote.trim() === timeSpan.text.trim()) return { reading: { kind: "undated" } };
    }
  }
  if (options?.verify_proposal_operands === true && exposure?.recorded_at !== undefined
      && (candidate.realization_state === "realized_current" || candidate.realization_state === "realized_historical")) {
    const recMs = Date.parse(exposure.recorded_at), startMs = Date.parse(candidate.temporal_reading.start_iso);
    if (Number.isFinite(recMs) && Number.isFinite(startMs) && startMs > recMs + 86_400_000
        && !/\b\d{4}\b/u.test(candidate.temporal_reading.caller_time_quote ?? "")) {
      return { reading: { kind: "undated" } };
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
  for (const idx of admittedIdx) {
    const result = results[idx]!;
    if (result.status !== "admitted") continue;
    const obs = result.observation;
    if (obs.temporal_reading.kind !== "interval") continue;
    options?.meter?.charge(admittedIdx.length - 1, 0, "sibling locality scan");
    const timeSpan = obs.temporal_reading.time_span;
    const mention = obs.mention_span;
    const overlappingSiblings: GroundedObservation[] = [];
    for (const otherIdx of admittedIdx) {
      if (otherIdx === idx) continue;
      const other = results[otherIdx]!;
      if (other.status === "admitted" && disjoint(mention, other.observation.mention_span) && overlaps(timeSpan, other.observation.mention_span)) {
        overlappingSiblings.push(other.observation);
      }
    }
    if (overlappingSiblings.length === 0) continue;
    const cand = candidates[idx];
    const quote = cand !== undefined && cand.temporal_reading.kind === "interval" ? cand.temporal_reading.caller_time_quote : undefined;
    const downgrade = quote === undefined
      ? overlappingSiblings.some(
          (sib) => timeSpan.span_id === sib.mention_span.span_id ||
            (timeSpan.rel_start === sib.mention_span.rel_start && timeSpan.rel_end === sib.mention_span.rel_end)
        )
      : !findUnsplitQuoteCodeRanges(timeSpan, quote, options?.meter).some((occ) => {
          options?.meter?.charge(overlappingSiblings.length, 0, "sibling locality check");
          return overlappingSiblings.every((sib) => Math.max(occ.relStart, sib.mention_span.rel_start) >= Math.min(occ.relEnd, sib.mention_span.rel_end));
        });
    if (!downgrade) continue;
    const resolvedEffective = resolveEffectiveAtIso(obs.effective_at_iso, { kind: "undated" }, options);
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
    kind: "pinned_source", workspace_id: exposure.workspace_id, root_id: exposure.root_id,
    source_version: exposure.source_version, content_digest: exposure.content_digest,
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

function resolveAdmittedSubjectMatch(
  candidateSubjectMatch: GroundedObservationInput["subject_match"],
  exposure: SourceExposureDescriptor,
  mentionSpan: IssuedSpanEntry,
  supportingSpans: readonly IssuedSpanEntry[],
  bindings: GroundedObservation["bindings"],
  options?: ObservationAdmissionOptions
): GroundedObservationInput["subject_match"] {
  if (options?.verify_proposal_operands !== true || candidateSubjectMatch !== "true") return candidateSubjectMatch;
  const turnAttr = resolveSpanTurnAttribution(exposure, mentionSpan);
  const normSpeaker = turnAttr?.speaker !== undefined ? normalizeBindingValue(turnAttr.speaker) : undefined;
  const rawClaimed = bindings?.actor ?? bindings?.holder;
  const normClaimed = rawClaimed !== undefined ? normalizeBindingValue(rawClaimed) : undefined;
  if (normSpeaker !== undefined && normSpeaker !== "user" && normSpeaker !== "assistant" && normSpeaker !== "system"
      && normClaimed !== undefined && normClaimed !== "user" && normClaimed !== "assistant" && normClaimed !== normSpeaker) {
    const groundedText = [mentionSpan.text, ...supportingSpans.map((s) => s.text)].join("\n").normalize("NFKC").toLowerCase();
    if (!groundedText.includes(normClaimed) && !groundedText.includes(normClaimed.replace(/-/gu, " "))) {
      return "unknown";
    }
  }
  return candidateSubjectMatch;
}

function reject(observationId: string, reason: ObservationAdmissionRefusalReason, detail: string): ObservationAdmissionResult & { status: "rejected" } {
  return { status: "rejected", observation_id: observationId, reason, detail };
}
