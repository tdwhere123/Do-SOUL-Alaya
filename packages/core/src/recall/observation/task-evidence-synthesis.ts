import {
  compareObservationInstants,
  type AuthoritativeEvidenceSynthesis, type ConsecutiveDateDelta, type DisqualifiedMentionSummary,
  type GroundedDifferenceEdge, type GroundedEqualityEdge, type GroundedObservation, type GuardConstraint,
  type SemanticStatus, type SourceExposureDescriptor, type SourceSemanticResourceLedger,
  type SynthesizedComponentSummary, type TaskContract, type TaskEvidenceReduction
} from "@do-soul/alaya-protocol";
import { evalGuard, evalGuard3, type GuardWorldModel } from "./guard-model.js";
import {
  evaluateComponentQualifications, evaluateSingleObservationDimensions, evaluateSingleObservationQualification,
  partitionEvidenceByLatestAsOf, partitionObservationsByEquality, resolveEffectiveObservationInstant,
  resolveExplicitObservationInterval, type WorldEvalContext
} from "./mention-component-contraction.js";
import {
  buildComponentAliasCanonicalizer, buildMayCoalesceChecker, projectIdentityQuotient, sortedIdentityKey, sortStructuralEdges, type BindingCanonicalizer
} from "./observation-identity-quotient.js";
import { inferDefaultWorkspaceId, verifiedDeliveredQuote, versionedPinKey } from "./physical-interval-coverage.js";
import { normalizeBindingValue, premiseBindingConflict, readJoinDomainValue } from "./premise-bindings.js";
import { attributeRelationalProof } from "./relational-proof-dependencies.js";
import { deriveCalendarInterval } from "./relative-calendar-grounding.js";
import { resolveSpanTurnAttribution } from "./span-catalog.js";
import { groupExtensiveSums, parsePureCardinalState, selectNumericTerms } from "./task-measure-reduction.js";
import { deriveOperandGaps } from "./task-operand-gaps.js";
import { isEffectiveSupersession, resolveIntensiveStates } from "./task-state-reduction.js";
import {
  computeUtcCalendarDayDiff, mergeConsistentBindings, summarizePremiseJoin, type RelationalComponent
} from "./verifiable-relational-algebra.js";

type SynthesisEvidence = Readonly<{
  contract: TaskContract;
  observations: readonly GroundedObservation[];
  postCutoffObservations?: readonly GroundedObservation[];
  eqEdges: readonly GroundedEqualityEdge[];
  diffEdges: readonly GroundedDifferenceEdge[];
  exposures: readonly SourceExposureDescriptor[];
  guardModel: GuardWorldModel;
  feasibleGuardModel: GuardWorldModel;
  constraints: readonly GuardConstraint[];
  receiptConstraints?: readonly GuardConstraint[];
  semanticStatus: SemanticStatus;
  scopeStatus: TaskEvidenceReduction["scope_status"];
  observedCountBounds?: Readonly<{ min: number; max: number }>;
  meter?: SourceSemanticResourceLedger;
}>;
type SpeakerAttribution = Pick<SynthesizedComponentSummary, "speaker" | "speaker_basis">;

export function emptyConflictSynthesis(taskRevision: string): AuthoritativeEvidenceSynthesis {
  return {
    task_revision: taskRevision, semantic_status: "model_conflict",
    confirmed_component_count: 0, candidate_unknown_component_count: 0,
    confirmed_canonical_keys: [], confirmed_components: [], candidate_components: [],
    disqualified_mentions: [], chronological_timeline: [], ordered_state_revisions: [],
    intensive_state_resolutions: [], latest_active_component: null, earliest_active_component: null,
    extensive_sums: [], relational_join: null, numeric_component_sum: null, numeric_component_terms: [],
    consecutive_date_deltas: [], span_days_earliest_to_latest: null,
    has_any_non_disqualified_evidence: false, abstention_guard: "abstain_no_mentions"
  };
}

export function assembleEvidenceSynthesis(input: SynthesisEvidence): Pick<TaskEvidenceReduction, "evidence_synthesis" | "operand_gaps"> {
  input.meter?.charge(1, 128 + input.observations.length * 16, "evidence synthesis");
  const { contract, semanticStatus, scopeStatus, guardModel } = input;
  const horizon = partitionEvidenceByLatestAsOf(input.observations, input.eqEdges, input.diffEdges, contract);
  const observations = horizon.inHorizonObservations;
  const postCutoffObservations = [...(input.postCutoffObservations ?? []), ...horizon.postCutoffObservations];
  const established = (edge: GroundedEqualityEdge | GroundedDifferenceEdge): boolean => {
    const guard = edge.guard;
    if (edge.epistemic_status !== "structural_exact") return false;
    if (guard === undefined) return true;
    return guardModel.mode === "exact_under_guard_model"
      ? guardModel.worlds.every((world) => evalGuard(guard, world))
      : evalGuard3(guard, guardModel.forcedLiterals) === "true";
  };
  const diffEdges = horizon.inHorizonDiffEdges.filter(established);
  const eqEdges = selectSynthesisEqualityEdges(observations, horizon.inHorizonEqEdges, established);
  const obsIdSet = new Set(observations.map((obs) => obs.observation_id));
  const establishedDiffPairs = new Set(diffEdges.flatMap((d) => [
    `${d.left_observation_id}\0${d.right_observation_id}`, `${d.right_observation_id}\0${d.left_observation_id}`
  ]));
  const mayEqEdges = horizon.inHorizonEqEdges.filter((edge) => {
    if (established(edge)) return false;
    if (!obsIdSet.has(edge.left_observation_id) || !obsIdSet.has(edge.right_observation_id)) return false;
    if (establishedDiffPairs.has(`${edge.left_observation_id}\0${edge.right_observation_id}`)) return false;
    if (edge.guard === undefined) return true;
    return guardModel.mode === "exact_under_guard_model"
      ? guardModel.worlds.some((world) => evalGuard(edge.guard!, world))
      : evalGuard3(edge.guard, guardModel.forcedLiterals) !== "false";
  });
  const ctx = synthesisContext(guardModel, input.exposures);
  const defaultWorkspaceId = inferDefaultWorkspaceId(input.observations, input.exposures);
  const exposuresByPin = new Map<string, SourceExposureDescriptor[]>();
  for (const exposure of input.exposures) {
    const key = versionedPinKey(exposure, defaultWorkspaceId);
    const group = exposuresByPin.get(key) ?? [];
    group.push(exposure);
    exposuresByPin.set(key, group);
  }
  const speakerFor = (obs: GroundedObservation): SpeakerAttribution => {
    const exposures = exposuresByPin.get(versionedPinKey(obs, defaultWorkspaceId)) ?? [];
    const exposure = exposures.find((exp) => exp.start_byte <= obs.mention_span.abs_start &&
      exp.end_byte >= obs.mention_span.abs_end) ?? exposures[0];
    const attribution = exposure === undefined ? undefined : resolveSpanTurnAttribution(exposure, obs.mention_span);
    if (attribution?.speaker !== undefined) return { speaker: attribution.speaker };
    const actor = obs.bindings?.actor;
    if (actor !== undefined && normalizeBindingValue(actor) === "assistant") {
      return { speaker: "assistant", speaker_basis: "caller_actor_fallback" };
    }
    return { speaker: attribution?.host_role ?? null };
  };
  const quoteFor = (obs: GroundedObservation): string => verifiedDeliveredQuote(obs, exposuresByPin, defaultWorkspaceId);
  const { components, disqualified, canonicalize, superseded, aliasEvidence } = summarizeComponents(
    contract, observations, postCutoffObservations, eqEdges, diffEdges, ctx, speakerFor, quoteFor
  );
  const summaries = components.map(({ summary }) => summary);
  const confirmed = summaries.filter((c) => c.qualification === "true");
  const candidates = summaries.filter((c) => c.qualification === "unknown");
  const attributedCandidateIds = new Set(
    components
      .filter(({ summary, representative }) =>
        summary.qualification === "unknown" &&
        (contract.subject_requirement === "any" ||
          evaluateSingleObservationDimensions(representative, contract, ctx).subject === "true")
      )
      .map(({ summary }) => summary.component_id)
  );
  const goals = contract.premise_goals ?? [];
  const allGoalsRequireScope = goals.length > 0 && goals.every((goal) => goal.required_bindings?.domain_scope !== undefined);
  const eligibleCandidates = candidates.filter((c) =>
    attributedCandidateIds.has(c.component_id) &&
    (!allGoalsRequireScope || readJoinDomainValue(c.bindings, "domain_scope") !== undefined)
  );
  const activePool = confirmed.length > 0 ? confirmed : eligibleCandidates;
  const nonSuperseded = activePool.filter((c) => !c.superseded);
  const timeline = activePool.filter((c) => c.effective_iso !== null)
    .sort((a, b) => (compareObservationInstants(a.effective_iso!, b.effective_iso!) ?? 0) || a.component_id.localeCompare(b.component_id));
  const activeTimeline = nonSuperseded.length > 0 ? timeline.filter((c) => !c.superseded) : timeline;
  const earliest = activeTimeline[0] ?? null;
  const chronologicalLatest = activeTimeline.at(-1);
  const state = resolveIntensiveStates(components, eqEdges, contract, semanticStatus,
    (summary, obs) => ({ ...summary, ...representativeFields(obs, speakerFor(obs), quoteFor(obs)) }));
  const latestCutoffIso = contract.objective.as_of_iso;
  const latestFallback = latestCutoffIso !== undefined
    ? activeTimeline.filter((c) => c.effective_iso !== null &&
        (compareObservationInstants(c.effective_iso, latestCutoffIso) ?? 1) <= 0).at(-1) ?? null
    : chronologicalLatest ?? nonSuperseded[0] ?? activePool[0] ?? null;
  const latest = contract.objective.kind === "latest" && state.resolutions.length === 0 ? latestFallback : state.primary;
  const extensiveSums = groupExtensiveSums(
    components,
    {
      scopeComplete: scopeStatus === "exhausted_under_contract" && candidates.length === 0,
      mustEqual: eqEdges,
      mayEqual: horizon.inHorizonEqEdges.filter((edge) => !established(edge)),
      mustDiffer: diffEdges,
      mayDiffer: horizon.inHorizonDiffEdges.filter((edge) => !established(edge)),
      superseded,
      guardModel: input.feasibleGuardModel,
      ...(input.meter === undefined ? {} : { meter: input.meter })
    }
  );
  const numericTerms = selectNumericTerms(extensiveSums);
  const numericTotal = numericTerms.reduce((acc, item) => acc + item.value, 0);

  const proof = input.receiptConstraints === undefined ? undefined
    : attributeRelationalProof(aliasEvidence, input.constraints, input.receiptConstraints);
  const relation = summarizePremiseJoin(contract, components, ctx, canonicalize, input.feasibleGuardModel, input.meter, proof);
  const identityEntries = contract.identity_sort === undefined
    ? []
    : observations.map((observation) => ({
        observation,
        qualification: evaluateSingleObservationQualification(observation, contract, ctx)
      }));
  const viableEntries = identityEntries.filter(({ qualification }) => qualification !== "false");
  const rawIdentity = contract.identity_sort === undefined
    ? undefined
    : projectIdentityQuotient(contract.identity_sort, identityEntries, eqEdges);
  const identityQuotient = refineIdentityQuotientWithMayEq(
    rawIdentity,
    viableEntries,
    observations,
    eqEdges,
    mayEqEdges,
    diffEdges,
    input.observedCountBounds,
    contract.identity_sort,
    input.meter
  );
  const confirmedCanonicalKeys = confirmedCanonicalKeysForSynthesis(contract, components, confirmed);
  const evidence_synthesis: AuthoritativeEvidenceSynthesis = {
    task_revision: contract.task_revision, semantic_status: semanticStatus,
    ...(contract.target_subject === undefined ? {} : { target_subject: contract.target_subject }),
    ...(scopeStatus === "open" && summaries.length + disqualified.length > 0 ? { qualification_basis: "conditional_on_extraction" } : {}),
    confirmed_component_count: confirmed.length, candidate_unknown_component_count: candidates.length,
    confirmed_canonical_keys: confirmedCanonicalKeys, confirmed_components: confirmed,
    candidate_components: candidates, disqualified_mentions: disqualified, chronological_timeline: timeline,
    ordered_state_revisions: state.revisions, intensive_state_resolutions: state.resolutions,
    latest_active_component: latest, earliest_active_component: earliest,
    extensive_sums: extensiveSums,
    ...(identityQuotient === undefined ? {} : { identity_quotient: identityQuotient }),
    relational_join: relation?.summary ?? null,
    numeric_component_sum: numericTerms.length >= 2 && Number.isFinite(numericTotal) ? numericTotal : null,
    numeric_component_terms: numericTerms, consecutive_date_deltas: computeConsecutiveDateDeltas(activeTimeline),
    span_days_earliest_to_latest: earliest?.effective_iso && chronologicalLatest?.effective_iso
      ? computeUtcCalendarDayDiff(earliest.effective_iso, chronologicalLatest.effective_iso) : null,
    has_any_non_disqualified_evidence: activePool.length > 0,
    abstention_guard: activePool.length > 0 ? "grounded_evidence_present"
      : disqualified.length > 0 ? "abstain_only_disqualified_mentions" : "abstain_no_mentions"
  };
  return {
    evidence_synthesis,
    operand_gaps: deriveOperandGaps(contract, components, relation?.relations ?? [], input.exposures, scopeStatus)
  };
}

function synthesisContext(guardModel: GuardWorldModel, exposures: readonly SourceExposureDescriptor[]): WorldEvalContext {
  if (guardModel.mode === "sound_interval_only") {
    return { kind: "conservative", forcedLiterals: guardModel.forcedLiterals, exposures };
  }
  const first = guardModel.worlds[0]!;
  if (guardModel.worlds.length === 1) return { kind: "exact", assignment: first, exposures };
  return { kind: "conservative", forcedLiterals: new Map(
    [...first].filter(([key, value]) => guardModel.worlds.every((world) => world.get(key) === value))
  ), exposures };
}

function summarizeComponents(
  contract: TaskContract, observations: readonly GroundedObservation[], postCutoffObservations: readonly GroundedObservation[],
  eqEdges: readonly GroundedEqualityEdge[], diffEdges: readonly GroundedDifferenceEdge[], ctx: WorldEvalContext,
  speakerFor: (obs: GroundedObservation) => SpeakerAttribution,
  quoteFor: (obs: GroundedObservation) => string
) {
  const qualifications = new Map(observations.map((obs) => [obs, evaluateSingleObservationQualification(obs, contract, ctx)]));
  const byId = new Map(observations.map((obs) => [obs.observation_id, obs]));
  const latestCutoffIso = contract.objective.as_of_iso;
  const completedByLatestCutoff = (obs: GroundedObservation): boolean => {
    if (latestCutoffIso === undefined) return true;
    const bounds = resolveExplicitObservationInterval(obs);
    const endIso = bounds?.end_iso ?? resolveEffectiveObservationInstant(obs);
    return endIso !== undefined && (compareObservationInstants(endIso, latestCutoffIso) ?? 1) <= 0;
  };
  const superseded = new Set(observations.flatMap((obs) => obs.supersedes_observation_id !== undefined &&
    qualifications.get(obs) === "true" &&
    completedByLatestCutoff(obs) &&
    isEffectiveSupersession(obs, byId.get(obs.supersedes_observation_id), contract, eqEdges) ? [obs.supersedes_observation_id] : []));
  const components: RelationalComponent[] = [];
  const disqualified: DisqualifiedMentionSummary[] = postCutoffObservations.map((obs) => {
    const verifiedQuote = quoteFor(obs);
    return {
      observation_id: obs.observation_id, canonical_key: obs.canonical_key ?? verifiedQuote.slice(0, 64),
      ...speakerFor(obs), reason: "outside_temporal_window", verbatim_quote: verifiedQuote.slice(0, 180)
    };
  });
  const aliasSortEdges = (contract.identity_sort?.kind === "entity" || contract.identity_sort?.kind === "event_instance")
    ? sortStructuralEdges(
        contract.identity_sort,
        observations.map((observation) => ({ observation, qualification: qualifications.get(observation)! })),
        eqEdges
      ).eqEdges
    : [];
  const aliasEqEdges = aliasSortEdges.length === 0 ? eqEdges : [...eqEdges, ...aliasSortEdges];
  const surviving: Array<{
    index: number; evaluation: ReturnType<typeof evaluateComponentQualifications>;
    viable: GroundedObservation[]; confirmed: GroundedObservation[]; representative: GroundedObservation;
  }> = [];
  partitionObservationsByEquality(observations, eqEdges).forEach((group, index) => {
    const evaluation = evaluateComponentQualifications(group, eqEdges, diffEdges, contract, ctx, []);
    for (const obs of group) {
      if (qualifications.get(obs) !== "false" && evaluation.qualification !== "false") continue;
      const verifiedQuote = quoteFor(obs);
      disqualified.push({
        observation_id: obs.observation_id, canonical_key: obs.canonical_key ?? verifiedQuote.slice(0, 64),
        ...speakerFor(obs),
        reason: classifyDisqualification(obs, contract, ctx),
        verbatim_quote: verifiedQuote.slice(0, 180)
      });
    }
    if (evaluation.qualification === "false") return;
    const viable = group.filter((obs) => qualifications.get(obs) !== "false");
    if (viable.length === 0) return;
    const confirmed = viable.filter((obs) => qualifications.get(obs) === "true" && completedByLatestCutoff(obs));
    const attributedViable = contract.subject_requirement === "attributed_match"
      ? viable.filter((obs) => evaluateSingleObservationDimensions(obs, contract, ctx).subject === "true")
      : viable;
    const pool = confirmed.length > 0 ? confirmed : attributedViable.length > 0 ? attributedViable : viable;
    const representative = selectRepresentative(pool, superseded, latestCutoffIso);
    surviving.push({ index, evaluation, viable, confirmed, representative });
  });
  const aliasObservations = observations.filter((obs) => qualifications.get(obs) !== "false");
  const aliasGroups = partitionObservationsByEquality(aliasObservations, aliasEqEdges);
  const canonicalize: BindingCanonicalizer = buildComponentAliasCanonicalizer(aliasGroups, contract.identity_sort);
  const goals = contract.premise_goals ?? [];
  for (const { index, evaluation, viable, confirmed, representative } of surviving) {
    const mergedBindings = mergeConsistentBindings(viable, canonicalize);
    const missingRequiredScopeOrOutput = goals.length > 0 && goals.every((goal) =>
      (goal.required_bindings?.domain_scope !== undefined && readJoinDomainValue(mergedBindings, "domain_scope") === undefined) ||
      (goal.output_vars ?? []).some((key) => readJoinDomainValue(mergedBindings, key) === undefined)
    );
    const straddlingOnly = evaluation.qualification === "true" && confirmed.length === 0;
    const qualification: "true" | "unknown" = evaluation.has_structural_conflict || evaluation.has_tentative_conflict || missingRequiredScopeOrOutput || straddlingOnly || evaluation.qualification !== "true"
      ? "unknown" : "true";
    const fields = representativeFields(representative, speakerFor(representative), quoteFor(representative));
    const interval = fields.resolved_interval;
    const competingInterval = interval !== null && confirmed.some(({ temporal_reading: time }) => time.kind === "interval" &&
      (compareObservationInstants(time.start_iso, interval.start_iso) !== 0 || compareObservationInstants(time.end_iso, interval.end_iso) !== 0));
    const summary: SynthesizedComponentSummary = {
      component_id: `C${index + 1}`, canonical_key: evaluation.canonical_key, qualification,
      observation_ids: viable.map((obs) => obs.observation_id), bindings: mergedBindings,
      superseded: superseded.has(representative.observation_id), ...fields, resolved_interval: competingInterval ? null : interval
    };
    const confirmedBindings = viable.length === confirmed.length ? summary.bindings : mergeConsistentBindings(confirmed, canonicalize);
    components.push({ summary, representative, viable, confirmed, confirmed_bindings: confirmedBindings });
  }
  const aliasEvidence = { observations: aliasObservations, equality: eqEdges, sortEquality: aliasSortEdges, identitySort: contract.identity_sort };
  return { components, disqualified, canonicalize, superseded, aliasEvidence };
}

function confirmedCanonicalKeysForSynthesis(
  contract: TaskContract,
  components: readonly RelationalComponent[],
  confirmed: readonly SynthesizedComponentSummary[]
): readonly string[] {
  const sort = contract.identity_sort;
  if (sort === undefined) return confirmed.map((c) => c.canonical_key);
  const keys: string[] = [];
  for (const comp of components) {
    if (comp.summary.qualification !== "true") continue;
    const memberKeys = new Set<string>();
    for (const obs of comp.confirmed) {
      const k = sortedIdentityKey(sort, obs);
      if (k !== undefined) memberKeys.add(k);
    }
    if (memberKeys.size > 0) keys.push([...memberKeys].sort()[0]!);
  }
  return keys;
}

function refineIdentityQuotientWithMayEq(
  rawIdentity: AuthoritativeEvidenceSynthesis["identity_quotient"] | undefined,
  viableEntries: readonly Readonly<{ observation: GroundedObservation; qualification: "true" | "false" | "unknown" }>[],
  observations: readonly GroundedObservation[],
  eqEdges: readonly GroundedEqualityEdge[],
  mayEqEdges: readonly GroundedEqualityEdge[],
  diffEdges: readonly GroundedDifferenceEdge[],
  observedCountBounds: Readonly<{ min: number; max: number }> | undefined,
  identitySort: TaskContract["identity_sort"],
  meter?: SourceSemanticResourceLedger
): AuthoritativeEvidenceSynthesis["identity_quotient"] | undefined {
  if (rawIdentity === undefined || observedCountBounds === undefined) return rawIdentity;
  const nextRange = [observedCountBounds.min, observedCountBounds.max] as const;
  if (mayEqEdges.length === 0) return { ...rawIdentity, observed_count_range: nextRange };
  const mustPairs: Array<readonly [string, string]> = eqEdges.map((e) => [e.left_observation_id, e.right_observation_id]);
  const viableKeyed: Array<{ id: string; rawKey: string }> = [];
  if (identitySort !== undefined) {
    const byKey = new Map<string, string[]>();
    for (const { observation } of viableEntries) {
      const rawKey = sortedIdentityKey(identitySort, observation);
      if (rawKey === undefined) continue;
      viableKeyed.push({ id: observation.observation_id, rawKey });
      const list = byKey.get(rawKey) ?? [];
      list.push(observation.observation_id);
      if (list.length === 1) byKey.set(rawKey, list);
      else mustPairs.push([list[0]!, observation.observation_id]);
    }
  }
  const checker = buildMayCoalesceChecker({
    observationIds: observations.map((o) => o.observation_id),
    mustPairs,
    mayEqEdges,
    diffEdges,
    ...(meter === undefined ? {} : { meter })
  });
  const rowRoots = rawIdentity.witnessed.map((row) => [
    ...new Set(row.observation_ids.map((id) => checker.mustRootOf(id)))
  ]);
  const competitors = buildIdentityCompetitors(identitySort, viableKeyed, checker);
  const filtered = rawIdentity.witnessed.filter((row, i) => {
    const rootsI = rowRoots[i]!;
    const collidesWithRow = rowRoots.some((rootsJ, j) => {
      if (j === i) return false;
      meter?.charge(1, 0, "identity quotient pair");
      return rootsI.some((rA) => rootsJ.some((rB) => checker.mayCoalesceRoots(rA, rB)));
    });
    if (collidesWithRow) return false;
    return !competitors.some(({ rawKey: otherKey, roots: competitorRoots }) => {
      if (otherKey === row.key) return false;
      meter?.charge(1, 0, "identity quotient pair");
      return rootsI.some((rA) => competitorRoots.some((rOther) => rA !== rOther && checker.mayCoalesceRoots(rA, rOther)));
    });
  });
  return { ...rawIdentity, witnessed: filtered, observed_count_range: nextRange };
}

function buildIdentityCompetitors(
  identitySort: TaskContract["identity_sort"],
  viableKeyed: readonly Readonly<{ id: string; rawKey: string }>[],
  checker: ReturnType<typeof buildMayCoalesceChecker>
): ReadonlyArray<{ rawKey: string; roots: readonly string[] }> {
  if (identitySort?.kind !== "holder_item_class") {
    return viableKeyed.map(({ id, rawKey }) => ({ rawKey, roots: [checker.mustRootOf(id)] }));
  }
  const holders = [...new Set(identitySort.holders.map(normalizeBindingValue))];
  const byItem = new Map<string, Map<string, string[]>>();
  for (const { id, rawKey } of viableKeyed) {
    const [holder, item] = JSON.parse(rawKey) as [string, string];
    if (!holders.includes(holder)) continue;
    const holderMap = byItem.get(item) ?? new Map<string, string[]>();
    const ids = holderMap.get(holder) ?? [];
    ids.push(id);
    holderMap.set(holder, ids);
    byItem.set(item, holderMap);
  }
  return [...byItem.entries()]
    .filter(([, holderMap]) => holders.length >= 2 && holderMap.size === holders.length)
    .map(([item, holderMap]) => ({
      rawKey: item,
      roots: [...new Set([...holderMap.values()].flat().map((id) => checker.mustRootOf(id)))]
    }));
}

function selectSynthesisEqualityEdges(
  observations: readonly GroundedObservation[],
  eqEdges: readonly GroundedEqualityEdge[],
  established: (edge: GroundedEqualityEdge | GroundedDifferenceEdge) => boolean
): readonly GroundedEqualityEdge[] {
  const obsIds = new Set(observations.map((obs) => obs.observation_id));
  return eqEdges.filter((edge) =>
    established(edge) && obsIds.has(edge.left_observation_id) && obsIds.has(edge.right_observation_id)
  );
}

function classifyDisqualification(obs: GroundedObservation, contract: TaskContract, ctx: WorldEvalContext): DisqualifiedMentionSummary["reason"] {
  const conflict = premiseBindingConflict(obs, contract.premise_goals ?? []);
  if (conflict !== undefined) return conflict;
  const evaluation = evaluateSingleObservationDimensions(obs, contract, ctx);
  if (evaluation.subject === "false") return "subject_mismatch";
  if (evaluation.category === "false") return "category_mismatch";
  if (evaluation.realization === "false") return "realization_mismatch";
  return "outside_temporal_window";
}

function selectRepresentative(
  group: readonly GroundedObservation[], superseded: ReadonlySet<string>, latestCutoffIso?: string
): GroundedObservation {
  const preCutoff = latestCutoffIso === undefined
    ? group
    : group.filter((obs) => {
        const bounds = resolveExplicitObservationInterval(obs);
        const start = bounds?.start_iso ?? resolveEffectiveObservationInstant(obs);
        return start !== undefined && (compareObservationInstants(start, latestCutoffIso) ?? 1) <= 0;
      });
  const effectiveGroup = preCutoff.length > 0 ? preCutoff : group;
  const ranked = effectiveGroup.map((obs) => ({ obs, instant: resolveEffectiveObservationInstant(obs) }));
  ranked.sort((left, right) => {
    const active = Number(superseded.has(left.obs.observation_id)) - Number(superseded.has(right.obs.observation_id));
    if (active !== 0) return active;
    if (left.instant === undefined || right.instant === undefined) {
      const dated = Number(right.instant !== undefined) - Number(left.instant !== undefined);
      if (dated !== 0) return dated;
    } else {
      const time = compareObservationInstants(left.instant, right.instant) ?? 0;
      if (time !== 0) return time;
    }
    const completeness = (obs: GroundedObservation): number =>
      Number(obs.state_value !== undefined) + Number(obs.measure !== undefined) + Number(obs.temporal_reading.kind === "interval");
    return completeness(right.obs) - completeness(left.obs) || left.obs.observation_id.localeCompare(right.obs.observation_id);
  });
  return ranked[0]!.obs;
}

function representativeFields(repObs: GroundedObservation, attribution: SpeakerAttribution, verifiedQuote: string) {
  const reading = repObs.temporal_reading, state = repObs.state_value?.trim();
  const anchor = reading.kind === "interval" ? deriveCalendarInterval(reading.time_span, repObs.recorded_at) : undefined;
  return {
    representative_quote: verifiedQuote.slice(0, 200), ...attribution, state_values: state ? [state] : [],
    numeric_value: repObs.measure?.value ?? parsePureCardinalState(state),
    measure: repObs.measure ?? null, effective_iso: resolveEffectiveObservationInstant(repObs) ?? null, recorded_at: repObs.recorded_at ?? null,
    resolved_interval: reading.kind === "interval"
      ? { start_iso: reading.start_iso, end_iso: reading.end_iso,
          verbatim_anchor: anchor?.status === "resolved" && anchor.start_iso === reading.start_iso && anchor.end_iso === reading.end_iso
            ? anchor.verbatim_anchor : reading.time_span.text.slice(0, 120) } : null,
    support_role: repObs.support_role ?? (repObs.realization_state === "planned_or_hypothetical" ? "scheduled" as const : undefined),
    referent_resolution: repObs.referent_resolution
  };
}

function computeConsecutiveDateDeltas(timeline: readonly SynthesizedComponentSummary[]): readonly ConsecutiveDateDelta[] {
  return timeline.slice(1).flatMap((right, i) => {
    const left = timeline[i]!;
    if (left.effective_iso === null || right.effective_iso === null) return [];
    const days = computeUtcCalendarDayDiff(left.effective_iso, right.effective_iso);
    return days === null ? [] : [{
      earlier_key: left.canonical_key, earlier_date: left.effective_iso.slice(0, 10),
      later_key: right.canonical_key, later_date: right.effective_iso.slice(0, 10), exact_days: days
    }];
  });
}
