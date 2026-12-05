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
  type CallerTaskContractInput,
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
import { spanReopenedIn } from "./cited-observation-clause.js";
import { applySiblingCalendarLocality, resolveObservationCalendar } from "./temporal-quote-grounding.js";
import { observationOperandSpans, observationSpanMatchesPin, readTargetMatchesObsPin } from "./physical-interval-coverage.js";
import { isProposalIdentifierGroundedInExposure, reconcileObservationBindings } from "./premise-bindings.js";
import { compilePositiveRequirement, groundObservationRealization, verifyPositiveConstraint, type CurrencyWitness } from "./positive-constraint-grounding.js";
import { inferWeekdayIdentitySort } from "./observation-identity-quotient.js";
import { computeExposureSlicePin, parsePinnedPublicSpanPin, verifyCatalogBoundToExposure } from "./span-catalog.js";
import { groundObservationMeasure, groundStateValue } from "./state-value-grounding.js";
import { findExposureForObservation, groundEventActor, resolveGroundedSubjectMatch, resolveObservationTurnSpeaker } from "./subject-attribution.js";

export type ObservationAdmissionOptions = Readonly<{
  reject_bare_count_summary?: boolean;
  allow_ungrounded_temporal_span?: boolean;
  verify_proposal_operands?: boolean;
  identity_sort?: ObservationIdentitySort;
  target_subject?: string;
  premise_goals?: readonly PremiseGoal[];
  temporal_requirement_kind?: "any" | "within_window";
  objective_as_of_iso?: string;
  host_question?: Readonly<{ text?: string; contract: CallerTaskContractInput }>;
  meter?: SourceSemanticResourceLedger;
}>;
type PositiveRequirement = ReturnType<typeof compilePositiveRequirement>;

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
  return admitObservationWithVerifiedCatalog(catalog, spanMap, candidateInput, options, compileAdmissionRequirement(options));
}

/** Admits a batch of candidate observations, verifying the HostSpanCatalog once per batch. */
export function admitGroundedObservations(
  catalogInput: HostSpanCatalog,
  candidates: readonly GroundedObservationInput[],
  options?: ObservationAdmissionOptions
): Readonly<{ catalog: HostSpanCatalog; admitted: readonly GroundedObservation[]; results: readonly ObservationAdmissionResult[] }> {
  const catalog = verifyCatalogBoundToExposure(catalogInput);
  const spanMap = new Map(catalog.spans.map((span) => [span.span_id, span]));
  const requirement = compileAdmissionRequirement(options);
  const individual = candidates.map((candidate) => admitObservationWithVerifiedCatalog(catalog, spanMap, candidate, options, requirement));
  const { rejections } = reconcileObservationAdmission(individual, options);
  const reconciled = individual.map((result) => rejections.get(admissionObservationId(result)) ?? result);
  const submitted = options?.verify_proposal_operands === true ? undefined : new Map(candidates.map((candidate) => [
    candidate.observation_id, candidate.temporal_reading.kind === "interval" ? candidate.temporal_reading.caller_time_quote : undefined
  ]));
  const results = options?.allow_ungrounded_temporal_span === true ? reconciled : applySiblingCalendarLocality(reconciled, options?.meter, submitted);
  const { observations: admitted, rejections: finalRejections } = reconcileObservationAdmission(results, options);
  for (const [index, result] of results.entries()) {
    results[index] = finalRejections.get(admissionObservationId(result)) ?? result;
  }
  return { catalog, admitted, results };
}

function compileAdmissionRequirement(options?: ObservationAdmissionOptions): PositiveRequirement | undefined {
  const context = options?.host_question;
  if (context === undefined) return undefined;
  const identity_sort = options?.identity_sort ?? context.contract.identity_sort ?? inferWeekdayIdentitySort(context.contract, context.text);
  return compilePositiveRequirement(context.text, { ...context.contract, identity_sort });
}

/** Checks the full caller row before it can participate in binding or ID resolution. */
export function admitFullCallerObservation(
  obs: GroundedObservation,
  taskRevision: string,
  identitySort?: ObservationIdentitySort,
  meter?: SourceSemanticResourceLedger,
  attribution?: Pick<ObservationAdmissionOptions, "target_subject" | "premise_goals" | "temporal_requirement_kind" | "objective_as_of_iso"> & Readonly<{
    exposures?: readonly SourceExposureDescriptor[]; requirement?: PositiveRequirement; requireHostExposure?: boolean
  }>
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
  const hostExposure = enclosingStateExposure(obs, obs.mention_span, attribution?.exposures) ?? undefined;
  if (hostExposure === undefined && attribution?.requireHostExposure === true) {
    return reject(id, "unknown_mention_span", "caller observation has no reopened source exposure");
  }
  if (attribution?.requireHostExposure === true && !observationOperandSpans(obs).every((span) => {
    const source = enclosingStateExposure(obs, span, attribution.exposures);
    if (source == null) return false;
    meter?.charge(1 + Math.ceil(source.text.length / 64), 0, "reopened full operand bytes");
    return spanReopenedIn(span, source, Buffer.from(source.text, "utf8"));
  })) return reject(id, "quote_mismatch", "observation operands must match reopened source bytes");
  if (hostExposure !== undefined && obs.recorded_at !== undefined && obs.recorded_at !== hostExposure.recorded_at) {
    return reject(id, "exposure_metadata_mismatch", "caller recorded_at contradicts exposure recorded_at");
  }
  const groundingFailure = validateMentionKind(id, obs.observation_kind, obs.mention_span.text)
    ?? verifyExplicitNumericMeasure(obs, spans, { verify_proposal_operands: true, meter });
  if (groundingFailure !== null) return groundingFailure;
  const exposureFor = (span: IssuedSpanEntry) => enclosingStateExposure(obs, span, attribution?.exposures);
  const operands = groundProposalOperands(obs, spans, exposureFor, meter);
  if ("reason" in operands) return operands;
  const binding = reconcileObservationBindings(obs, identitySort);
  if ("reason" in binding) return reject(id, binding.reason, binding.detail);
  if (hostExposure !== undefined && obs.canonical_key !== undefined &&
      !isProposalIdentifierGroundedInExposure(hostExposure.text, obs.canonical_key, undefined, identitySort)) {
    return reject(id, "quote_mismatch", "proposed canonical_key has no lexical grounding in exposure text");
  }
  const temporalReading = resolveObservationCalendar({
    mention: obs.mention_span, timeSpan: obs.temporal_reading.kind === "interval" ? obs.temporal_reading.time_span : undefined,
    exposure: hostExposure, identitySort, temporalKind: attribution?.temporal_requirement_kind, asOf: attribution?.objective_as_of_iso, meter
  });
  const { state, eventActor, ...qualification } = groundCallerQualification({ ...obs, ...operands }, attribution?.requirement, hostExposure, meter);
  const grounded = state === undefined ? binding : reconcileObservationBindings({
    bindings: { ...binding.bindings, holder: state.holder, state_key: state.state_key }
  });
  if ("reason" in grounded) return reject(id, grounded.reason, grounded.detail);
  const actor = groundEventActor(eventActor, hostExposure, obs.mention_span, obs.supporting_spans, grounded.bindings, meter);
  if ("reason" in actor) return reject(id, actor.reason, actor.detail);
  const { bindings, supporting_spans } = actor;
  const subjectMatch = attribution !== undefined && obs.subject_match === "true"
    ? resolveGroundedSubjectMatch({
        subject_match: obs.subject_match,
        turn_speaker: resolveObservationTurnSpeaker(hostExposure, obs.mention_span, obs.supporting_spans),
        mention_span: obs.mention_span,
        supporting_spans,
        bindings,
        goal_ids: obs.goal_ids,
        referent_resolution: obs.referent_resolution,
        support_role: obs.support_role,
        temporal_reading: temporalReading,
        ...(attribution.target_subject === undefined ? {} : { target_subject: attribution.target_subject }),
        ...(attribution.premise_goals === undefined ? {} : { premise_goals: attribution.premise_goals })
      })
    : obs.subject_match;
  const { effective_at_iso: proposedEffective, state_value: _state, measure: _measure, realization_guard: _guard, ...rest } = obs;
  const recordedAt = hostExposure?.recorded_at ?? obs.recorded_at;
  const effectiveAtIso = hostExposure === undefined && attribution?.requirement === undefined ? proposedEffective
    : resolveEffectiveAtIso(proposedEffective, temporalReading, { verify_proposal_operands: true });
  return {
    status: "admitted",
    observation: {
      ...rest, ...qualification, supporting_spans, temporal_reading: temporalReading,
      ...(recordedAt === undefined ? {} : { recorded_at: recordedAt }),
      ...(operands.measure === undefined ? {} : { measure: operands.measure }),
      ...(effectiveAtIso === undefined ? {} : { effective_at_iso: effectiveAtIso }),
      ...(operands.state_value === undefined ? {} : { state_value: operands.state_value }),
      ...(bindings === undefined ? {} : { bindings }),
      subject_match: subjectMatch,
      task_revision: obs.task_revision ?? taskRevision
    }
  };
}

function admitObservationWithVerifiedCatalog(
  catalog: HostSpanCatalog,
  spanMap: ReadonlyMap<string, IssuedSpanEntry>,
  candidateInput: GroundedObservationInput,
  options?: ObservationAdmissionOptions,
  requirement?: PositiveRequirement
): ObservationAdmissionResult {
  const candidate = GroundedObservationInputSchema.parse(candidateInput);
  options?.meter?.charge(1, 256, "grounded observation admission");
  const { exposure } = catalog;
  const mentionFailure = validateMentionSpanAndMetadata(exposure, candidate, spanMap, options);
  if (mentionFailure !== null) return mentionFailure;

  const mentionSpan = spanMap.get(candidate.mention_span_id)!;
  const supporting = resolveSupportingSpans(candidate, spanMap);
  if ("reason" in supporting) return supporting;
  const temporal = resolveTemporalReading(candidate, mentionSpan, spanMap, options, exposure);
  if ("reason" in temporal) return temporal;
  const spans = [mentionSpan, ...supporting.spans];
  const verifyOperands = options?.verify_proposal_operands === true ||
    (candidate.state_value !== undefined && candidate.measure !== undefined);
  const operandFailure = verifyExplicitNumericMeasure(candidate, spans, verifyOperands ? { ...options, verify_proposal_operands: true } : options);
  if (operandFailure !== null) return operandFailure;
  const operands = verifyOperands ? groundProposalOperands(candidate, spans, () => exposure, options?.meter) : candidate;
  if ("reason" in operands) return operands;
  const bindingResult = reconcileObservationBindings(candidate, options?.identity_sort);
  if ("reason" in bindingResult) return reject(candidate.observation_id, bindingResult.reason, bindingResult.detail);
  if (options?.verify_proposal_operands === true &&
      !isProposalIdentifierGroundedInExposure(exposure.text, candidate.canonical_key, bindingResult.bindings, options.identity_sort)) {
    return reject(candidate.observation_id, "quote_mismatch", "proposed entity or canonical_key identifier has no lexical grounding in exposure text");
  }
  const effectiveAtIso = resolveEffectiveAtIso(candidate.effective_at_iso, temporal.reading, options);
  const { state, eventActor, ...qualification } = options?.verify_proposal_operands === true
    ? groundCallerQualification({ ...candidate, ...operands, mention_span: mentionSpan, supporting_spans: supporting.spans }, requirement, exposure, options.meter)
    : { category_match: candidate.category_match, realization_state: candidate.realization_state, state: undefined, eventActor: undefined,
        ...(candidate.realization_guard === undefined ? {} : { realization_guard: candidate.realization_guard }) };
  const grounded = state === undefined ? bindingResult : reconcileObservationBindings({
    bindings: { ...bindingResult.bindings, holder: state.holder, state_key: state.state_key }
  });
  if ("reason" in grounded) return reject(candidate.observation_id, grounded.reason, grounded.detail);
  const actor = groundEventActor(eventActor, exposure, mentionSpan, supporting.spans, grounded.bindings, options?.meter);
  if ("reason" in actor) return reject(candidate.observation_id, actor.reason, actor.detail);
  const { bindings, supporting_spans } = actor;
  const subjectMatch = options?.verify_proposal_operands === true && candidate.subject_match === "true"
    ? resolveGroundedSubjectMatch({
        subject_match: candidate.subject_match,
        turn_speaker: resolveObservationTurnSpeaker(exposure, mentionSpan, supporting.spans),
        mention_span: mentionSpan,
        supporting_spans,
        bindings,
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
    mention_span: mentionSpan, supporting_spans, verbatim_text: mentionSpan.text,
    observation_kind: candidate.observation_kind ?? "instance_mention",
    compatibility_keys: candidate.compatibility_keys ?? [],
    subject_match: subjectMatch, ...qualification,
    temporal_reading: temporal.reading, read_target: expectedReadTarget(exposure),
    ...(candidate.task_revision === undefined ? {} : { task_revision: candidate.task_revision }),
    ...(candidate.canonical_key === undefined ? {} : { canonical_key: candidate.canonical_key }),
    ...(operands.state_value === undefined ? {} : { state_value: operands.state_value }),
    ...(bindings === undefined ? {} : { bindings }),
    ...(candidate.goal_ids === undefined ? {} : { goal_ids: candidate.goal_ids }),
    ...(operands.measure === undefined ? {} : { measure: operands.measure }),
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

function groundProposalOperands(
  candidate: Pick<GroundedObservationInput, "observation_id" | "measure" | "value_quote" | "state_value">,
  spans: readonly IssuedSpanEntry[],
  exposureFor: (span: IssuedSpanEntry) => SourceExposureDescriptor | null | undefined,
  meter?: SourceSemanticResourceLedger
): Pick<GroundedObservation, "measure" | "state_value"> & { currencyWitness?: CurrencyWitness } |
  Extract<ObservationAdmissionResult, { status: "rejected" }> {
  if (candidate.measure === undefined && candidate.state_value === undefined) return {};
  const byExposure = new Map<SourceExposureDescriptor, IssuedSpanEntry[]>();
  let pendingDelivery = false;
  for (const span of spans) {
    const exposure = exposureFor(span);
    pendingDelivery ||= exposure === undefined;
    if (exposure == null) continue;
    const group = byExposure.get(exposure) ?? [];
    group.push(span);
    byExposure.set(exposure, group);
  }
  if (byExposure.size === 0 && pendingDelivery) return candidate;
  const evidence = [...byExposure].map(([source, spans]) => ({ source, spans }));
  const statuses = candidate.measure === undefined ? [] : evidence.map((item) =>
    groundObservationMeasure(candidate.measure!, candidate.value_quote, item, meter));
  const exact = statuses.find((status) => typeof status === "object");
  const measure = candidate.measure !== undefined && exact !== undefined && !statuses.includes("bounded") && !statuses.includes("non_additive")
    ? { ...candidate.measure, unit: exact.unit } : undefined;
  const state = groundStateValue({ ...candidate, measure }, evidence, meter);
  if (candidate.state_value !== undefined && state === undefined) {
    return reject(candidate.observation_id, "quote_mismatch", "state_value must be grounded in the cited spans");
  }
  return { measure, state_value: state ?? undefined, currencyWitness: measure === undefined ? undefined : exact?.currency };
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
  candidate: GroundedObservationInput, mention: IssuedSpanEntry, spanMap: ReadonlyMap<string, IssuedSpanEntry>,
  options: ObservationAdmissionOptions | undefined, exposure: SourceExposureDescriptor
): Readonly<{ reading: GroundedObservation["temporal_reading"] }> | (ObservationAdmissionResult & { status: "rejected" }) {
  const proposed = candidate.temporal_reading;
  const timeSpan = proposed.kind === "interval" ? spanMap.get(proposed.time_span_id) : undefined;
  if (proposed.kind === "interval" && timeSpan === undefined) {
    return reject(candidate.observation_id, "unknown_supporting_span", `time_span_id ${proposed.time_span_id} not in catalog`);
  }
  if (options?.verify_proposal_operands !== true && proposed.kind === "interval") {
    // Host-produced inputs can already carry typed intervals. MCP proposals always use calendar verification.
    if (options?.allow_ungrounded_temporal_span !== true && proposed.caller_time_quote !== undefined &&
        !findUnsplitQuoteCodeRanges(timeSpan!, proposed.caller_time_quote, options?.meter).length) {
      return { reading: { kind: "undated" } };
    }
    return { reading: { kind: "interval", start_iso: proposed.start_iso, end_iso: proposed.end_iso, time_span: timeSpan! } };
  }
  const context = options?.host_question;
  const identitySort = options?.identity_sort ?? (context === undefined ? undefined : inferWeekdayIdentitySort(context.contract, context.text));
  return { reading: resolveObservationCalendar({
    mention, timeSpan, quote: proposed.kind === "interval" ? proposed.caller_time_quote : undefined, exposure, identitySort,
    temporalKind: options?.temporal_requirement_kind, asOf: options?.objective_as_of_iso, meter: options?.meter
  }) };
}

function groundCallerQualification(
  candidate: Pick<GroundedObservation, "category_match" | "realization_state" | "realization_guard" |
    "mention_span" | "supporting_spans" | "goal_ids" | "state_value"> & { currencyWitness?: CurrencyWitness },
  requirement: PositiveRequirement | undefined, exposure: SourceExposureDescriptor | undefined, meter?: SourceSemanticResourceLedger
) {
  const predicate = requirement?.predicate;
  const mayQualify = predicate?.stateSlot === true || (predicate?.event === true && requirement?.subject !== undefined);
  const verify = candidate.category_match !== "false" && (candidate.category_match !== "unknown" || mayQualify);
  const witness = verify ? verifyPositiveConstraint(candidate, requirement, exposure, meter) : undefined;
  const state = witness?.state;
  const category_match = candidate.category_match === "unknown"
    ? state !== undefined || witness?.assertedEvent === true ? "true" : "unknown"
    : witness === undefined || witness.status === "true" ? candidate.category_match : witness.status;
  const realization = state === undefined ? groundObservationRealization(candidate, candidate.mention_span, exposure, requirement)
    : { realization_state: state.realization };
  return { category_match, ...realization, state, eventActor: witness?.eventActor };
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
