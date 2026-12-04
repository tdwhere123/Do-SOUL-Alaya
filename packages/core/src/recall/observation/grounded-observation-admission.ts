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
  type PremiseGoal,
  type SourceExposureDescriptor,
  type SourceSemanticResourceLedger
} from "@do-soul/alaya-protocol";
import { isUtf8Boundary } from "../../memory/evidence-create/source-span-views.js";
import {
  exactNumericMatch,
  extractCompleteNumericTokens,
  findUnsplitQuoteCodeRanges,
  rangesContainNumericTarget
} from "./numeric-quote-grounding.js";
import { admissionObservationId, reconcileObservationAdmission } from "./observation-admission-identity.js";
import { observationOperandSpans, observationSpanMatchesPin, readTargetMatchesObsPin } from "./physical-interval-coverage.js";
import { isProposalIdentifierGroundedInExposure, reconcileObservationBindings } from "./premise-bindings.js";
import { computeExposureSlicePin, parsePinnedPublicSpanPin, verifyCatalogBoundToExposure } from "./span-catalog.js";
import { groundStateValue } from "./state-value-grounding.js";
import { findExposureForObservation, resolveGroundedSubjectMatch, resolveObservationTurnSpeaker } from "./subject-attribution.js";
import { hasTemporalExpressionCue } from "./temporal-quote-grounding.js";

export type ObservationAdmissionOptions = Readonly<{
  reject_bare_count_summary?: boolean;
  allow_ungrounded_temporal_span?: boolean;
  verify_proposal_operands?: boolean;
  identity_sort?: ObservationIdentitySort;
  target_subject?: string;
  premise_goals?: readonly PremiseGoal[];
  temporal_requirement_kind?: "any" | "within_window";
  objective_as_of_iso?: string;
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
  meter?: SourceSemanticResourceLedger,
  attribution?: Pick<ObservationAdmissionOptions, "target_subject" | "premise_goals"> & Readonly<{ exposures?: readonly SourceExposureDescriptor[] }>
): ObservationAdmissionResult {
  meter?.charge(1, 256, "full caller observation admission");
  const id = obs.observation_id;
  if (!readTargetMatchesObsPin(obs.read_target, obs) || !observationOperandSpans(obs).every((span) => observationSpanMatchesPin(span, obs))) {
    return reject(id, "version_or_digest_mismatch", "observation operands and read target must match the observation pin");
  }
  if (obs.verbatim_text !== obs.mention_span.text) {
    return reject(id, "quote_mismatch", "verbatim_text must match the mention span");
  }
  const spans = [obs.mention_span, ...obs.supporting_spans];
  const hostExposure = findExposureForObservation(obs, attribution?.exposures);
  const groundingFailure = validateMentionKind(id, obs.observation_kind, obs.mention_span.text)
    ?? verifyExplicitNumericMeasure(obs, spans, { verify_proposal_operands: true, meter });
  if (groundingFailure !== null) return groundingFailure;
  const stateValue = resolveProposalStateValue(obs, spans, (span) => enclosingStateExposure(obs, span, attribution?.exposures), meter);
  if (typeof stateValue === "object") return stateValue;
  const binding = reconcileObservationBindings(obs, identitySort);
  if ("reason" in binding) return reject(id, binding.reason, binding.detail);
  const subjectMatch = attribution !== undefined && obs.subject_match === "true"
    ? resolveGroundedSubjectMatch({
        subject_match: obs.subject_match,
        turn_speaker: resolveObservationTurnSpeaker(hostExposure, obs.mention_span, obs.supporting_spans),
        mention_span: obs.mention_span,
        supporting_spans: obs.supporting_spans,
        bindings: binding.bindings,
        goal_ids: obs.goal_ids,
        referent_resolution: obs.referent_resolution,
        support_role: obs.support_role,
        temporal_reading: obs.temporal_reading,
        ...(attribution.target_subject === undefined ? {} : { target_subject: attribution.target_subject }),
        ...(attribution.premise_goals === undefined ? {} : { premise_goals: attribution.premise_goals })
      })
    : obs.subject_match;
  return {
    status: "admitted",
    observation: {
      ...obs,
      ...(stateValue === undefined ? {} : { state_value: stateValue }),
      ...(binding.bindings === undefined ? {} : { bindings: binding.bindings }),
      subject_match: subjectMatch,
      task_revision: obs.task_revision ?? taskRevision
    }
  };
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
  const spans = [mentionSpan, ...supporting.spans];
  const verifyOperands = options?.verify_proposal_operands === true ||
    (candidate.state_value !== undefined && candidate.measure !== undefined);
  const operandFailure = verifyExplicitNumericMeasure(candidate, spans, verifyOperands ? { ...options, verify_proposal_operands: true } : options);
  if (operandFailure !== null) return operandFailure;
  const stateValue = verifyOperands ? resolveProposalStateValue(candidate, spans, () => exposure, options?.meter) : candidate.state_value;
  if (typeof stateValue === "object") return stateValue;
  const bindingResult = reconcileObservationBindings(candidate, options?.identity_sort);
  if ("reason" in bindingResult) return reject(candidate.observation_id, bindingResult.reason, bindingResult.detail);
  if (options?.verify_proposal_operands === true && !isProposalIdentifierGroundedInExposure(exposure.text, candidate.canonical_key, bindingResult.bindings)) {
    return reject(candidate.observation_id, "quote_mismatch", "proposed entity or canonical_key identifier has no lexical grounding in exposure text");
  }
  const effectiveAtIso = resolveEffectiveAtIso(candidate.effective_at_iso, temporal.reading, options);
  const subjectMatch = options?.verify_proposal_operands === true && candidate.subject_match === "true"
    ? resolveGroundedSubjectMatch({
        subject_match: candidate.subject_match,
        turn_speaker: resolveObservationTurnSpeaker(exposure, mentionSpan, supporting.spans),
        mention_span: mentionSpan,
        supporting_spans: supporting.spans,
        bindings: bindingResult.bindings,
        goal_ids: candidate.goal_ids,
        referent_resolution: candidate.referent_resolution,
        support_role: candidate.support_role,
        temporal_reading: temporal.reading,
        ...(options.target_subject === undefined ? {} : { target_subject: options.target_subject }),
        ...(options.premise_goals === undefined ? {} : { premise_goals: options.premise_goals })
      })
    : candidate.subject_match;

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
    ...(stateValue === undefined ? {} : { state_value: stateValue }),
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

function enclosingStateExposure(
  obs: GroundedObservation, span: IssuedSpanEntry, exposures?: readonly SourceExposureDescriptor[]
): SourceExposureDescriptor | null | undefined {
  const slicePin = parsePinnedPublicSpanPin(span.span_id);
  if (slicePin === undefined) return findExposureForObservation({ ...obs, mention_span: span }, exposures);
  const sliceStart = span.abs_start - span.rel_start;
  return exposures?.find((exp) => exp.start_byte === sliceStart && exp.end_byte >= span.abs_end &&
    computeExposureSlicePin(exp) === slicePin) ?? null;
}

function resolveProposalStateValue(
  candidate: Pick<GroundedObservationInput, "observation_id" | "state_value" | "measure" | "value_quote">,
  spans: readonly IssuedSpanEntry[],
  exposureFor: (span: IssuedSpanEntry) => SourceExposureDescriptor | null | undefined,
  meter?: SourceSemanticResourceLedger
): string | (ObservationAdmissionResult & { status: "rejected" }) | undefined {
  if (candidate.state_value === undefined) return undefined;
  const byExposure = new Map<SourceExposureDescriptor, IssuedSpanEntry[]>();
  let pendingDelivery = false;
  for (const span of spans) {
    // Legacy rows are checked against their enclosing bytes when delivery is verified.
    const exposure = exposureFor(span);
    pendingDelivery ||= exposure === undefined;
    if (exposure == null) continue;
    const group = byExposure.get(exposure) ?? [];
    group.push(span);
    byExposure.set(exposure, group);
  }
  if (byExposure.size === 0 && pendingDelivery) return candidate.state_value;
  return groundStateValue(candidate, [...byExposure].map(([source, spans]) => ({ source, spans })), meter)
    ?? reject(candidate.observation_id, "quote_mismatch", "state_value and its measure must be grounded in the cited spans");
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
      if (options?.verify_proposal_operands === true && !hasTemporalExpressionCue(quote)) return { reading: { kind: "undated" } };
    }
  }
  if (options?.verify_proposal_operands === true && options.identity_sort?.kind === "recurrence_slot" &&
      options.identity_sort.projection === "weekday" && options.temporal_requirement_kind === "any" &&
      options.objective_as_of_iso === undefined) {
    return { reading: { kind: "undated" } };
  }
  const startIso = candidate.temporal_reading.start_iso;
  const endIso = candidate.temporal_reading.end_iso;
  if (options?.verify_proposal_operands === true && exposure?.recorded_at !== undefined &&
      (candidate.realization_state === "realized_current" || candidate.realization_state === "realized_historical")) {
    const recMs = Date.parse(exposure.recorded_at), startMs = Date.parse(startIso);
    if (Number.isFinite(recMs) && Number.isFinite(startMs) && startMs > recMs + 86_400_000 &&
        !/\b\d{4}\b/u.test(candidate.temporal_reading.caller_time_quote ?? "")) {
      return { reading: { kind: "undated" } };
    }
  }
  return { reading: { kind: "interval", start_iso: startIso, end_iso: endIso, time_span: timeSpan } };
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

function reject(observationId: string, reason: ObservationAdmissionRefusalReason, detail: string): ObservationAdmissionResult & { status: "rejected" } {
  return { status: "rejected", observation_id: observationId, reason, detail };
}
