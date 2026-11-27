import {
  compareObservationInstants,
  type GroundedDifferenceEdge, type GroundedEqualityEdge, type GroundedObservation, type ObservationMeasure,
  type SourceExposureDescriptor, type TaskContract, type TaskEvidenceReduction, type VariableBindings
} from "@do-soul/alaya-protocol";
import { evalGuard3 } from "./guard-model.js";
import {
  evaluateComponentQualifications, evaluateSingleObservationQualification, partitionObservationsByEquality,
  resolveEffectiveObservationInstant, type WorldEvalContext
} from "./mention-component-contraction.js";
import { versionedPinKey } from "./physical-interval-coverage.js";
import { hasConflictingPremiseBindings } from "./premise-bindings.js";
import {
  computeUtcCalendarDayDiff, groupExtensiveSums, mergeConsistentBindings, summarizePremiseJoin,
  type ExtensiveSum, type RelationalComponent, type RelationalJoinSummary
} from "./verifiable-relational-algebra.js";

export { computeUtcCalendarDayDiff };

const CONSERVATIVE_EMPTY_CTX = { kind: "conservative", forcedLiterals: new Map<string, boolean>() } satisfies WorldEvalContext;
const PURE_CARDINAL_STATE_RE = /^\s*([-+]?(?:\d+(?:,\d{3})+|\d+)(?:\.\d+)?)(?:\s+[\p{L}%$€£¥]+){0,3}\s*$/u;

export type SynthesizedComponentSummary = Readonly<{
  component_id: string;
  canonical_key: string;
  qualification: "true" | "unknown";
  observation_ids: readonly string[];
  representative_quote: string;
  speaker: string | null;
  state_values: readonly string[];
  numeric_value: number | null;
  bindings: Readonly<VariableBindings>;
  measure: Readonly<ObservationMeasure> | null;
  effective_iso: string | null;
  recorded_at: string | null;
  resolved_interval: Readonly<{ start_iso: string; end_iso: string; verbatim_anchor: string }> | null;
  superseded: boolean;
}>;

export type DisqualifiedMentionSummary = Readonly<{
  observation_id: string;
  canonical_key: string;
  speaker: string | null;
  reason: "subject_mismatch" | "category_mismatch" | "realization_mismatch" | "outside_temporal_window" | "binding_conflict";
  verbatim_quote: string;
}>;

export type ConsecutiveDateDelta = Readonly<{
  earlier_key: string; earlier_date: string; later_key: string; later_date: string; exact_days: number;
}>;

type StateRevision = Readonly<{
  observation_id: string; effective_iso: string; state_value: string | null;
  measure: Readonly<ObservationMeasure> | null; superseded: boolean; qualification: "true" | "unknown";
}>;

export type VerifiableEvidenceSynthesis = Readonly<{
  task_revision: string;
  semantic_status: TaskEvidenceReduction["semantic_status"];
  confirmed_component_count: number;
  candidate_unknown_component_count: number;
  confirmed_canonical_keys: readonly string[];
  confirmed_components: readonly SynthesizedComponentSummary[];
  candidate_components: readonly SynthesizedComponentSummary[];
  disqualified_mentions: readonly DisqualifiedMentionSummary[];
  chronological_timeline: readonly SynthesizedComponentSummary[];
  ordered_state_revisions: readonly StateRevision[];
  latest_active_component: SynthesizedComponentSummary | null;
  earliest_active_component: SynthesizedComponentSummary | null;
  extensive_sums: readonly ExtensiveSum[];
  relational_join: RelationalJoinSummary | null;
  numeric_component_sum: number | null;
  numeric_component_terms: readonly Readonly<{ canonical_key: string; value: number }>[];
  consecutive_date_deltas: readonly ConsecutiveDateDelta[];
  span_days_earliest_to_latest: number | null;
  has_any_non_disqualified_evidence: boolean;
  abstention_guard: "grounded_evidence_present" | "abstain_only_disqualified_mentions" | "abstain_no_mentions";
}>;

export type SynthesizeVerifiableEvidenceInput = Readonly<{
  contract: TaskContract;
  reduction: TaskEvidenceReduction;
  observations: readonly GroundedObservation[];
  equality_edges?: readonly GroundedEqualityEdge[];
  difference_edges?: readonly GroundedDifferenceEdge[];
  exposures?: readonly SourceExposureDescriptor[];
}>;

export function synthesizeVerifiableEvidenceSummary(input: SynthesizeVerifiableEvidenceInput): VerifiableEvidenceSynthesis {
  const { contract, observations, reduction } = input;
  const diffEdges = (input.difference_edges ?? []).filter(isEstablishedEdge);
  const { components, disqualified, revisions } = summarizeComponents(input, diffEdges);
  const summaries = components.map(({ summary }) => summary);
  const confirmed = summaries.filter((c) => c.qualification === "true");
  const candidates = summaries.filter((c) => c.qualification === "unknown");
  const activePool = confirmed.length > 0 ? confirmed : candidates;
  const nonSuperseded = activePool.filter((c) => !c.superseded);
  const timeline = activePool.filter((c) => c.effective_iso !== null)
    .sort((a, b) => (compareObservationInstants(a.effective_iso!, b.effective_iso!) ?? 0) || a.component_id.localeCompare(b.component_id));
  const activeTimeline = nonSuperseded.length > 0 ? timeline.filter((c) => !c.superseded) : timeline;
  const earliest = activeTimeline[0] ?? null;
  const latest = activeTimeline.at(-1) ?? nonSuperseded[0] ?? activePool[0] ?? null;
  const extensiveSums = groupExtensiveSums(confirmed, diffEdges);
  const numericTerms = selectNumericTerms(input, confirmed, extensiveSums);
  const numericTotal = numericTerms.reduce((acc, item) => acc + item.value, 0);

  return {
    task_revision: contract.task_revision, semantic_status: reduction.semantic_status,
    confirmed_component_count: confirmed.length, candidate_unknown_component_count: candidates.length,
    confirmed_canonical_keys: confirmed.map((c) => c.canonical_key), confirmed_components: confirmed,
    candidate_components: candidates, disqualified_mentions: disqualified, chronological_timeline: timeline,
    ordered_state_revisions: revisions, latest_active_component: latest, earliest_active_component: earliest,
    extensive_sums: extensiveSums, relational_join: summarizePremiseJoin(contract.premise_goals ?? [], components),
    numeric_component_sum: numericTerms.length >= 2 && Number.isFinite(numericTotal) ? numericTotal : null,
    numeric_component_terms: numericTerms, consecutive_date_deltas: computeConsecutiveDateDeltas(activeTimeline),
    span_days_earliest_to_latest: earliest?.effective_iso && latest?.effective_iso
      ? computeUtcCalendarDayDiff(earliest.effective_iso, latest.effective_iso) : null,
    has_any_non_disqualified_evidence: activePool.length > 0,
    abstention_guard: activePool.length > 0 ? "grounded_evidence_present"
      : disqualified.length > 0 ? "abstain_only_disqualified_mentions" : "abstain_no_mentions"
  };
}

function isEstablishedEdge(edge: GroundedEqualityEdge | GroundedDifferenceEdge): boolean {
  return edge.epistemic_status === "structural_exact" &&
    (edge.guard === undefined || evalGuard3(edge.guard, CONSERVATIVE_EMPTY_CTX.forcedLiterals) === "true");
}

function selectCompatibleEqualityEdges(
  observations: readonly GroundedObservation[],
  equalityEdges: readonly GroundedEqualityEdge[],
  diffEdges: readonly GroundedDifferenceEdge[]
): readonly GroundedEqualityEdge[] {
  const byId = new Map(observations.map((o) => [o.observation_id, o] as const));
  const diffPairs = new Set(diffEdges.flatMap((d) => [
    `${d.left_observation_id}\0${d.right_observation_id}`,
    `${d.right_observation_id}\0${d.left_observation_id}`
  ]));
  return equalityEdges.filter((edge) => {
    if (edge.guard !== undefined && evalGuard3(edge.guard, CONSERVATIVE_EMPTY_CTX.forcedLiterals) !== "true") return false;
    if (edge.epistemic_status === "structural_exact") return true;
    if (diffPairs.has(`${edge.left_observation_id}\0${edge.right_observation_id}`)) return false;
    const left = byId.get(edge.left_observation_id), right = byId.get(edge.right_observation_id);
    if (left === undefined || right === undefined) return false;
    if ((left.subject_match === "false") !== (right.subject_match === "false")) return false;
    if ((left.category_match === "false") !== (right.category_match === "false")) return false;
    return true;
  });
}

function summarizeComponents(input: SynthesizeVerifiableEvidenceInput, diffEdges: readonly GroundedDifferenceEdge[]) {
  const { contract, observations } = input;
  const eqEdges = selectCompatibleEqualityEdges(observations, input.equality_edges ?? [], diffEdges);
  const qualifications = new Map(observations.map((obs) => [obs,
    evaluateSingleObservationQualification(obs, contract, CONSERVATIVE_EMPTY_CTX)] as const));
  const superseded = new Set(observations.flatMap((obs) =>
    obs.supersedes_observation_id !== undefined && qualifications.get(obs) === "true" ? [obs.supersedes_observation_id] : []));
  const speakerByPin = new Map((input.exposures ?? []).map((exp) =>
    [versionedPinKey(exp), exp.turn_attribution?.speaker ?? exp.turn_attribution?.host_role] as const));
  const components: RelationalComponent[] = [], disqualified: DisqualifiedMentionSummary[] = [], revisions: StateRevision[] = [];

  partitionObservationsByEquality(observations, eqEdges).forEach((group, index) => {
    const evaluation = evaluateComponentQualifications(group, eqEdges, diffEdges, contract, CONSERVATIVE_EMPTY_CTX, []);
    const compatible = group.filter((obs) => !hasConflictingPremiseBindings(obs, contract.premise_goals ?? []));
    for (const obs of group) {
      const bindingConflict = !compatible.includes(obs);
      if (!bindingConflict && evaluation.qualification !== "false") continue;
      disqualified.push({
        observation_id: obs.observation_id, canonical_key: obs.canonical_key ?? obs.verbatim_text.slice(0, 64),
        speaker: speakerByPin.get(versionedPinKey(obs)) ?? null,
        reason: bindingConflict ? "binding_conflict" : classifyDisqualificationReason(evaluation),
        verbatim_quote: obs.verbatim_text.slice(0, 180)
      });
    }
    if (evaluation.qualification === "false") return;
    const viable = compatible.filter((obs) => qualifications.get(obs) !== "false");
    const confirmed = viable.filter((obs) => qualifications.get(obs) === "true");
    const pool = confirmed.length > 0 ? confirmed : viable.length > 0 ? viable : compatible;
    const representative = selectRepresentative(pool, superseded, contract.objective.kind === "latest");
    const qualification = evaluation.has_structural_conflict ? "unknown" : evaluation.qualification;
    const summary = summarizeComponent(`C${index + 1}`, group, representative, evaluation.canonical_key,
      qualification, speakerByPin.get(versionedPinKey(representative)) ?? null, superseded, viable);
    const confirmedBindings = viable.length === confirmed.length ? summary.bindings : mergeConsistentBindings(confirmed);
    components.push({ summary, viable, confirmed, confirmed_bindings: confirmedBindings });
    for (const obs of viable) {
      if (contract.objective.kind !== "latest" && obs.measure?.kind !== "intensive") continue;
      const instant = resolveEffectiveObservationInstant(obs);
      if (instant === undefined || (obs.state_value === undefined && obs.measure === undefined)) continue;
      revisions.push({
        observation_id: obs.observation_id, effective_iso: instant, state_value: obs.state_value ?? null, measure: obs.measure ?? null,
        superseded: superseded.has(obs.observation_id), qualification: qualification === "true" && confirmed.includes(obs) ? "true" : "unknown"
      });
    }
  });
  revisions.sort((a, b) => (compareObservationInstants(a.effective_iso, b.effective_iso) ?? 0) || a.observation_id.localeCompare(b.observation_id));
  return { components, disqualified, revisions };
}

function selectRepresentative(
  group: readonly GroundedObservation[], superseded: ReadonlySet<string>, latest: boolean
): GroundedObservation {
  const ranked = group.map((obs) => ({ obs, instant: resolveEffectiveObservationInstant(obs) }));
  ranked.sort((left, right) => {
    const active = Number(superseded.has(left.obs.observation_id)) - Number(superseded.has(right.obs.observation_id));
    if (active !== 0) return active;
    if (left.instant === undefined || right.instant === undefined) {
      const dated = Number(right.instant !== undefined) - Number(left.instant !== undefined);
      if (dated !== 0) return dated;
    } else {
      const time = compareObservationInstants(left.instant, right.instant) ?? 0;
      if (time !== 0) return latest ? -time : time;
    }
    const completeness = (obs: GroundedObservation): number =>
      Number(obs.state_value !== undefined) + Number(obs.measure !== undefined) + Number(obs.temporal_reading.kind === "interval");
    return completeness(right.obs) - completeness(left.obs) || left.obs.observation_id.localeCompare(right.obs.observation_id);
  });
  return ranked[0]!.obs;
}

function summarizeComponent(
  componentId: string, group: readonly GroundedObservation[], repObs: GroundedObservation, canonicalKey: string,
  qualification: "true" | "unknown", speaker: string | null, superseded: ReadonlySet<string>, viable: readonly GroundedObservation[]
): SynthesizedComponentSummary {
  const reading = repObs.temporal_reading, state = repObs.state_value?.trim();
  return {
    component_id: componentId, canonical_key: canonicalKey, qualification, observation_ids: group.map((obs) => obs.observation_id),
    representative_quote: repObs.verbatim_text.slice(0, 200), speaker, state_values: state ? [state] : [],
    numeric_value: repObs.measure?.value ?? parsePureCardinalState(state), bindings: mergeConsistentBindings(viable),
    measure: repObs.measure ?? null, effective_iso: resolveEffectiveObservationInstant(repObs) ?? null, recorded_at: repObs.recorded_at ?? null,
    resolved_interval: reading.kind === "interval"
      ? { start_iso: reading.start_iso, end_iso: reading.end_iso, verbatim_anchor: reading.time_span.text.slice(0, 120) } : null,
    superseded: superseded.has(repObs.observation_id)
  };
}

function selectNumericTerms(
  input: SynthesizeVerifiableEvidenceInput, confirmed: readonly SynthesizedComponentSummary[], groups: readonly ExtensiveSum[]
): VerifiableEvidenceSynthesis["numeric_component_terms"] {
  const active = confirmed.filter((c) => !c.superseded);
  if (input.observations.some((obs) => obs.measure !== undefined)) {
    if (groups.length !== 1 || groups[0]!.terms.length < 2 || active.some((c) => c.measure?.kind === "intensive")) return [];
    return groups[0]!.terms.map(({ canonical_key, value }) => ({ canonical_key, value }));
  }
  return input.contract.objective.kind === "latest" ? [] : active.flatMap((c) =>
    c.numeric_value === null ? [] : [{ canonical_key: c.canonical_key, value: c.numeric_value }]);
}

function parsePureCardinalState(raw: string | undefined): number | null {
  const number = raw === undefined ? undefined : PURE_CARDINAL_STATE_RE.exec(raw)?.[1];
  const value = number === undefined ? Number.NaN : Number(number.replace(/,/g, ""));
  return Number.isFinite(value) ? value : null;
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

function classifyDisqualificationReason(evaluation: ReturnType<typeof evaluateComponentQualifications>): DisqualifiedMentionSummary["reason"] {
  if (evaluation.subject_truth === "false") return "subject_mismatch";
  if (evaluation.category_truth === "false") return "category_mismatch";
  if (evaluation.realization_truth === "false") return "realization_mismatch";
  return "outside_temporal_window";
}

export function formatVerifiableEvidencePromptBlock(synthesis: VerifiableEvidenceSynthesis, reduction: TaskEvidenceReduction): string {
  const lines = [
    "[VERIFIABLE_EVIDENCE_SYNTHESIS]",
    `semantic_status=${synthesis.semantic_status} scope_status=${reduction.scope_status} abstention_guard=${synthesis.abstention_guard}`,
    `observed_distinct_bounds=[${reduction.observed_count_bounds.min}, ${reduction.observed_count_bounds.max}] confirmed_components=${synthesis.confirmed_component_count} candidate_unknown_components=${synthesis.candidate_unknown_component_count}`
  ];
  if (reduction.task_answer_bounds.singleton_answer !== undefined) lines.push(`certified_singleton_answer=${JSON.stringify(reduction.task_answer_bounds.singleton_answer)}`);
  if (synthesis.numeric_component_sum !== null && synthesis.extensive_sums.length === 0) {
    const expr = synthesis.numeric_component_terms.map((t) => `${t.value} (${t.canonical_key})`).join(" + ");
    lines.push(`deterministic_numeric_sum=${synthesis.numeric_component_sum} [${expr}]`);
  }
  for (const { unit, total, terms, distinctness } of synthesis.extensive_sums) {
    lines.push(`extensive_sum=${total ?? "unrepresentable"} unit=${JSON.stringify(unit)} distinctness=${distinctness} terms=${JSON.stringify(terms)}`);
  }
  const join = synthesis.relational_join;
  if (join !== null) {
    lines.push(`goal_satisfaction=${JSON.stringify(join.goal_satisfaction)}`);
    lines.push(`joined_bindings=${JSON.stringify(join.joined_bindings)} partial_bindings=${JSON.stringify(join.partial_bindings)}`);
    if (join.goal_pair_day_delta !== null) {
      const weeks = join.goal_pair_day_delta / 7;
      const weeksStr = Number.isInteger(weeks) ? String(weeks) : weeks.toFixed(2);
      lines.push(`goal_pair_day_delta=${join.goal_pair_day_delta} goal_pair_weeks=${weeksStr}`);
    }
  }
  const latest = synthesis.latest_active_component;
  if (latest !== null) {
    lines.push(`latest_observed_state=${JSON.stringify(latest.state_values[0] ?? latest.canonical_key)} date=${latest.effective_iso?.slice(0, 10) ?? "undated"} quote=${JSON.stringify(latest.representative_quote)}`);
  }
  if (synthesis.span_days_earliest_to_latest !== null && synthesis.consecutive_date_deltas.length > 0) {
    const deltas = synthesis.consecutive_date_deltas.map((d) =>
      `${d.earlier_key} (${d.earlier_date}) -> ${d.later_key} (${d.later_date}): ${d.exact_days} days`).join("; ");
    lines.push(`deterministic_date_intervals=[total_span=${synthesis.span_days_earliest_to_latest} days | ${deltas}]`);
  }
  for (const rev of synthesis.ordered_state_revisions.slice(-18)) lines.push(`state_revision=${JSON.stringify(rev)}`);
  for (const comp of [...synthesis.confirmed_components, ...synthesis.candidate_components].slice(0, 18)) {
    const anchor = comp.resolved_interval === null ? ""
      : `resolved_time=${comp.resolved_interval.start_iso.slice(0, 10)}..${comp.resolved_interval.end_iso.slice(0, 10)} verbatim_time_phrase=${JSON.stringify(comp.resolved_interval.verbatim_anchor)} `;
    const qualifier = comp.qualification === "true" ? "QUALIFIED" : "PARTIAL";
    lines.push(`- [${qualifier}] component=${comp.component_id} key=${comp.canonical_key} speaker=${comp.speaker ?? "unknown"} ${anchor}session_recorded=${comp.recorded_at?.slice(0, 10) ?? "unknown"} state=${JSON.stringify(comp.state_values)} quote=${JSON.stringify(comp.representative_quote)}`);
  }
  if (synthesis.disqualified_mentions.length > 0) lines.push("[DISQUALIFIED_DO_NOT_ATTRIBUTE_TO_ASKED_SUBJECT]");
  for (const disq of synthesis.disqualified_mentions.slice(0, 8)) {
    lines.push(`- [EXCLUDED:${disq.reason}] speaker=${disq.speaker ?? "unknown"} key=${disq.canonical_key} quote=${JSON.stringify(disq.verbatim_quote)}`);
  }
  return [...lines, "[/VERIFIABLE_EVIDENCE_SYNTHESIS]"].join("\n");
}
