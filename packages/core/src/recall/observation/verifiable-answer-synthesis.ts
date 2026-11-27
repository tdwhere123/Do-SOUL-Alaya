import type {
  AuthoritativeEvidenceSynthesis, GroundedDifferenceEdge, GroundedEqualityEdge, GroundedObservation,
  SourceExposureDescriptor, TaskContract, TaskEvidenceReduction
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";

export { computeUtcCalendarDayDiff } from "./verifiable-relational-algebra.js";
export type { ConsecutiveDateDelta, DisqualifiedMentionSummary, SynthesizedComponentSummary } from "@do-soul/alaya-protocol";
export type VerifiableEvidenceSynthesis = AuthoritativeEvidenceSynthesis;

export type SynthesizeVerifiableEvidenceInput = Readonly<{
  contract: TaskContract;
  reduction: TaskEvidenceReduction;
  observations: readonly GroundedObservation[];
  equality_edges?: readonly GroundedEqualityEdge[];
  difference_edges?: readonly GroundedDifferenceEdge[];
  exposures?: readonly SourceExposureDescriptor[];
}>;

export function synthesizeVerifiableEvidenceSummary(input: SynthesizeVerifiableEvidenceInput): VerifiableEvidenceSynthesis {
  const { contract, reduction } = input;
  if (contract.task_revision !== reduction.task_revision) {
    throw new CoreError("VALIDATION", "reduction.task_revision does not match contract.task_revision");
  }
  return { ...reduction.evidence_synthesis, task_revision: reduction.task_revision, semantic_status: reduction.semantic_status };
}

export function synthesizeVerifiableAnswerSupport(reduction: TaskEvidenceReduction): VerifiableEvidenceSynthesis {
  return reduction.evidence_synthesis;
}

export function formatVerifiableEvidencePromptBlock(
  synthesis: VerifiableEvidenceSynthesis, reduction: TaskEvidenceReduction,
  options?: Readonly<{ checked_calculations_only?: boolean }>
): string {
  const checkedOnly = options?.checked_calculations_only === true;
  const lines = ["[VERIFIABLE_EVIDENCE_SYNTHESIS]"];
  if (!checkedOnly) lines.push(
    `semantic_status=${synthesis.semantic_status} scope_status=${reduction.scope_status} abstention_guard=${synthesis.abstention_guard}`,
    `observed_distinct_bounds=[${reduction.observed_count_bounds.min}, ${reduction.observed_count_bounds.max}] confirmed_components=${synthesis.confirmed_component_count} candidate_unknown_components=${synthesis.candidate_unknown_component_count}`
  );
  if (reduction.task_answer_bounds.singleton_answer !== undefined) lines.push(`certified_singleton_answer=${JSON.stringify(reduction.task_answer_bounds.singleton_answer)}`);
  appendStateAndMeasureCalculations(lines, synthesis, checkedOnly);
  const join = synthesis.relational_join;
  if (join !== null) {
    if (!checkedOnly) {
      lines.push(`goal_satisfaction=${JSON.stringify(join.goal_satisfaction)}`);
      lines.push(`joined_bindings=${JSON.stringify(join.joined_bindings)} partial_bindings=${JSON.stringify(join.partial_bindings)}`);
    } else if (join.joined_bindings.length > 0) {
      lines.push(`joined_bindings=${JSON.stringify(join.joined_bindings)}`);
    }
    if (join.goal_pair_day_delta !== null) {
      const weeks = join.goal_pair_day_delta / 7;
      const weeksStr = Number.isInteger(weeks) ? String(weeks) : weeks.toFixed(2);
      lines.push(`goal_pair_day_delta=${join.goal_pair_day_delta} goal_pair_weeks=${weeksStr}`);
    } else if (join.goal_pair_day_range !== null) {
      lines.push(`goal_pair_day_range=[${join.goal_pair_day_range.join(", ")}]`);
    }
  }
  const unresolvedScopeConflict = synthesis.disqualified_mentions.some((d) => d.reason === "scope_conflict") &&
    (synthesis.confirmed_component_count === 0 || (join !== null && join.goal_satisfaction.some((g) => g.status !== "witnessed")));
  const missingDomainScope = reduction.operand_gaps.some((gap) =>
    gap.kind === "unwitnessed_premise_goal" && gap.missing_bindings.includes("domain_scope"));
  const scopeAbstentionRequired = (unresolvedScopeConflict || missingDomainScope) && synthesis.confirmed_component_count === 0;
  if (unresolvedScopeConflict || missingDomainScope) {
    lines.push("scope_abstention_notice=REQUIRED_DOMAIN_SCOPE_CONTRADICTED_OR_UNWITNESSED");
  }
  const hasRoleAttributionExclusion = synthesis.disqualified_mentions.some(
    ({ reason }) => reason === "subject_mismatch" || reason === "binding_conflict"
  );
  if (
    !(unresolvedScopeConflict || missingDomainScope) &&
    (hasRoleAttributionExclusion || synthesis.abstention_guard === "abstain_only_disqualified_mentions") &&
    synthesis.confirmed_components.length === 0 &&
    synthesis.candidate_components.length === 0
  ) {
    lines.push("role_attribution_notice=OTHER_SPEAKER_OR_HOLDER_MENTIONS_EXCLUDED_VERIFY_QUESTION_PREMISE");
  }
  if (checkedOnly) {
    const exactEndpointPairResolved = join?.goal_pair_day_delta !== null && join?.goal_pair_day_delta !== undefined;
    lines.push(...formatCheckedAnchors(synthesis.confirmed_components, exactEndpointPairResolved));
    return lines.length === 1 ? "" : [...lines, "[/VERIFIABLE_EVIDENCE_SYNTHESIS]"].join("\n");
  }
  const latest = scopeAbstentionRequired ? null : synthesis.latest_active_component;
  if (latest !== null) {
    const latestTimeTag = latest.resolved_interval !== null
      ? `date=${latest.effective_iso?.slice(0, 10) ?? "undated"}`
      : `utterance_date=${latest.recorded_at?.slice(0, 10) ?? "undated"}`;
    lines.push(`latest_observed_state=${JSON.stringify(latest.state_values[0] ?? latest.canonical_key)} ${latestTimeTag} quote=${JSON.stringify(latest.representative_quote)}`);
  }
  if (synthesis.span_days_earliest_to_latest !== null && synthesis.consecutive_date_deltas.length > 0) {
    const deltas = synthesis.consecutive_date_deltas.map((d) =>
      `${d.earlier_key} (${d.earlier_date}) -> ${d.later_key} (${d.later_date}): ${d.exact_days} days`).join("; ");
    lines.push(`deterministic_date_intervals=[total_span=${synthesis.span_days_earliest_to_latest} days | ${deltas}]`);
  }
  for (const rev of synthesis.ordered_state_revisions.slice(-18)) lines.push(`state_revision=${JSON.stringify(rev)}`);
  const visibleComponents = scopeAbstentionRequired
    ? synthesis.confirmed_components
    : [...synthesis.confirmed_components, ...synthesis.candidate_components];
  for (const comp of visibleComponents.slice(0, 18)) {
    const anchor = comp.resolved_interval === null ? ""
      : `resolved_time=${comp.resolved_interval.start_iso.slice(0, 10)}..${comp.resolved_interval.end_iso.slice(0, 10)} verbatim_time_phrase=${JSON.stringify(comp.resolved_interval.verbatim_anchor)} `;
    const role = comp.support_role === undefined || comp.support_role === "direct" ? "" : `:${comp.support_role.toUpperCase()}`;
    const qualifier = comp.qualification === "true" ? `QUALIFIED${role}` : "PARTIAL";
    lines.push(`- [${qualifier}] component=${comp.component_id} key=${comp.canonical_key} speaker=${comp.speaker ?? "unknown"} ${anchor}session_recorded=${comp.recorded_at?.slice(0, 10) ?? "unknown"} state=${JSON.stringify(comp.state_values)} quote=${JSON.stringify(comp.representative_quote)}`);
  }
  if (hasRoleAttributionExclusion && !lines.includes("role_attribution_notice=OTHER_SPEAKER_OR_HOLDER_MENTIONS_EXCLUDED_VERIFY_QUESTION_PREMISE")) {
    lines.push("role_attribution_notice=OTHER_SPEAKER_OR_HOLDER_MENTIONS_EXCLUDED_VERIFY_QUESTION_PREMISE");
  }
  if (synthesis.disqualified_mentions.length > 0) lines.push("[DISQUALIFIED_DO_NOT_ATTRIBUTE_TO_ASKED_SUBJECT]");
  for (const disq of synthesis.disqualified_mentions.slice(0, 8)) {
    lines.push(`- [EXCLUDED:${disq.reason}] speaker=${disq.speaker ?? "unknown"} key=${disq.canonical_key} quote=${JSON.stringify(disq.verbatim_quote)}`);
  }
  return [...lines, "[/VERIFIABLE_EVIDENCE_SYNTHESIS]"].join("\n");
}

function appendStateAndMeasureCalculations(lines: string[], synthesis: VerifiableEvidenceSynthesis, checkedOnly: boolean): void {
  if (synthesis.numeric_component_sum !== null && (checkedOnly || synthesis.extensive_sums.length === 0)) {
    const expr = synthesis.numeric_component_terms.map((t) => `${t.value} (${t.canonical_key})`).join(" + ");
    lines.push(`deterministic_numeric_sum=${synthesis.numeric_component_sum} [${expr}]`);
  }
  const byCompId = new Map([...synthesis.confirmed_components, ...synthesis.candidate_components].map((c) => [c.component_id, c]));
  for (const state of synthesis.intensive_state_resolutions) {
    if (checkedOnly && state.superseded_observation_ids.length === 0 && state.status !== "certified" &&
      synthesis.ordered_state_revisions.filter((revision) => revision.state_key === state.state_key).length < 2) continue;
    const comp = byCompId.get(state.active_component_id);
    const timeTag = comp?.resolved_interval !== null && comp?.resolved_interval !== undefined
      ? `date=${state.effective_iso?.slice(0, 10) ?? "undated"}`
      : `utterance_date=${state.recorded_at?.slice(0, 10) ?? "undated"}`;
    lines.push(`resolved_state state_key=${JSON.stringify(state.state_key)} value=${JSON.stringify(state.value)} ${timeTag} status=${state.status} superseded_count=${state.superseded_observation_ids.length} quote=${JSON.stringify(state.representative_quote)}`);
  }
  for (const { unit, total, terms, distinctness, lower_bound, upper_bound, state_key } of synthesis.extensive_sums) {
    if (checkedOnly && terms.length < 2) continue;
    const bounds = lower_bound === upper_bound ? "" : ` bounds=${lower_bound}..${upper_bound}`;
    const dimension = state_key === undefined ? "" : ` state_key=${JSON.stringify(state_key)}`;
    lines.push(`extensive_sum=${total ?? "unrepresentable"} unit=${JSON.stringify(unit)}${dimension}${bounds} distinctness=${distinctness} terms=${JSON.stringify(terms)}`);
  }
}

function formatCheckedAnchors(
  components: VerifiableEvidenceSynthesis["confirmed_components"],
  exactEndpointPairResolved = false
): string[] {
  const anchors = components.filter((comp) => {
    if (
      exactEndpointPairResolved &&
      comp.resolved_interval !== null &&
      comp.resolved_interval.start_iso.slice(0, 10) !== comp.resolved_interval.end_iso.slice(0, 10) &&
      comp.measure === null
    ) {
      return false;
    }
    return comp.resolved_interval !== null || comp.measure !== null || comp.support_role === "inference_anchor";
  }).slice(0, 12);
  return anchors.map(({ resolved_interval, recorded_at, measure, support_role, representative_quote }) => {
    const fields: string[] = [];
    if (resolved_interval !== null) {
      const { start_iso, end_iso, verbatim_anchor } = resolved_interval;
      fields.push(`resolved_time=${start_iso.slice(0, 10)}..${end_iso.slice(0, 10)} verbatim_time_phrase=${JSON.stringify(verbatim_anchor)}`);
      if (recorded_at !== null) fields.push(`utterance_date=${recorded_at.slice(0, 10)}`);
    }
    if (measure !== null) fields.push(`measure=${JSON.stringify(measure)}`);
    if (support_role !== undefined && support_role !== "direct") fields.push(`support_role=${support_role}`);
    return `- [VERIFIED_ANCHOR] ${fields.join(" ")} quote=${JSON.stringify(representative_quote)}`;
  });
}
