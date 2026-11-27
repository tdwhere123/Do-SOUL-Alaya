import {
  compareObservationInstants,
  normalizeObservationInstantToUtc,
  type GroundedDifferenceEdge,
  type GroundedEqualityEdge,
  type GroundedObservation,
  type SourceExposureDescriptor,
  type TaskContract,
  type TaskEvidenceReduction
} from "@do-soul/alaya-protocol";
import {
  evaluateComponentQualifications,
  partitionObservationsByEquality,
  type WorldEvalContext
} from "./mention-component-contraction.js";

const CONSERVATIVE_EMPTY_CTX: WorldEvalContext = { kind: "conservative", forcedLiterals: new Map() };
const LEADING_NUMBER_RE = /^[-+]?(?:\d+(?:,\d{3})+|\d+)(?:\.\d+)?/u;
const PURE_CARDINAL_STATE_RE = /^\s*[-+]?(?:\d+(?:,\d{3})+|\d+)(?:\.\d+)?(?:\s+[\p{L}%$€£¥]+){0,3}\s*$/u;
const MS_PER_UTC_DAY = 86_400_000;

export type SynthesizedComponentSummary = Readonly<{
  component_id: string;
  canonical_key: string;
  qualification: "true" | "unknown";
  observation_ids: readonly string[];
  representative_quote: string;
  speaker: string | null;
  state_values: readonly string[];
  numeric_value: number | null;
  effective_iso: string | null;
  recorded_at: string | null;
  resolved_interval: Readonly<{ start_iso: string; end_iso: string; verbatim_anchor: string }> | null;
  superseded: boolean;
}>;

export type DisqualifiedMentionSummary = Readonly<{
  observation_id: string;
  canonical_key: string;
  speaker: string | null;
  reason: "subject_mismatch" | "category_mismatch" | "realization_mismatch" | "outside_temporal_window";
  verbatim_quote: string;
}>;

export type ConsecutiveDateDelta = Readonly<{
  earlier_key: string;
  earlier_date: string;
  later_key: string;
  later_date: string;
  exact_days: number;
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
  latest_active_component: SynthesizedComponentSummary | null;
  earliest_active_component: SynthesizedComponentSummary | null;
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

/**
 * Deterministic reducer-backed verifiable synthesis over contracted observation components:
 * computes exact component counts, numeric cardinal sums, chronological state revisions,
 * UTC calendar day intervals, session-anchored relative dates, and other-speaker abstention guards.
 */
export function synthesizeVerifiableEvidenceSummary(input: SynthesizeVerifiableEvidenceInput): VerifiableEvidenceSynthesis {
  const eqEdges = input.equality_edges ?? [];
  const diffEdges = input.difference_edges ?? [];
  const speakerByPin = indexExposureSpeakers(input.exposures ?? []);
  const supersededIds = collectSupersededIds(input.observations);

  const groups = partitionObservationsByEquality(input.observations, eqEdges);
  const confirmed: SynthesizedComponentSummary[] = [];
  const candidates: SynthesizedComponentSummary[] = [];
  const disqualified: DisqualifiedMentionSummary[] = [];

  groups.forEach((group, idx) => {
    const evalRes = evaluateComponentQualifications(group, eqEdges, diffEdges, input.contract, CONSERVATIVE_EMPTY_CTX, []);
    if (evalRes.qualification === "false") {
      for (const obs of group) {
        disqualified.push({
          observation_id: obs.observation_id,
          canonical_key: obs.canonical_key ?? obs.verbatim_text.slice(0, 64),
          speaker: lookupObsSpeaker(obs, speakerByPin),
          reason: classifyDisqualificationReason(evalRes),
          verbatim_quote: obs.verbatim_text.slice(0, 180)
        });
      }
      return;
    }
    const summary = summarizeComponent(`C${idx + 1}`, group, evalRes.canonical_key, evalRes.qualification, speakerByPin, supersededIds);
    if (evalRes.qualification === "true") confirmed.push(summary);
    else candidates.push(summary);
  });

  const activePool = confirmed.length > 0 ? confirmed : candidates;
  const nonSuperseded = activePool.filter((c) => !c.superseded);
  const datedTimeline = [...(nonSuperseded.length > 0 ? nonSuperseded : activePool)]
    .filter((c) => c.effective_iso !== null)
    .sort((a, b) => (compareObservationInstants(a.effective_iso!, b.effective_iso!) ?? 0) || a.component_id.localeCompare(b.component_id));

  const earliest = datedTimeline[0] ?? null;
  const latest = datedTimeline.length > 0 ? datedTimeline[datedTimeline.length - 1]! : (nonSuperseded[0] ?? activePool[0] ?? null);
  const deltas = computeConsecutiveDateDeltas(datedTimeline);
  const spanDays = earliest?.effective_iso && latest?.effective_iso
    ? computeUtcCalendarDayDiff(earliest.effective_iso, latest.effective_iso)
    : null;

  const numericTerms = input.contract.objective.kind === "latest"
    ? []
    : confirmed
        .filter((c) => !c.superseded && c.numeric_value !== null)
        .map((c) => ({ canonical_key: c.canonical_key, value: c.numeric_value! }));
  const numericSum = numericTerms.length >= 2
    ? numericTerms.reduce((acc, item) => acc + item.value, 0)
    : null;

  const hasNonDisq = confirmed.length > 0 || candidates.length > 0;
  const abstentionGuard = hasNonDisq
    ? "grounded_evidence_present"
    : disqualified.length > 0
      ? "abstain_only_disqualified_mentions"
      : "abstain_no_mentions";

  return {
    task_revision: input.contract.task_revision,
    semantic_status: input.reduction.semantic_status,
    confirmed_component_count: confirmed.length,
    candidate_unknown_component_count: candidates.length,
    confirmed_canonical_keys: confirmed.map((c) => c.canonical_key),
    confirmed_components: confirmed,
    candidate_components: candidates,
    disqualified_mentions: disqualified,
    chronological_timeline: datedTimeline,
    latest_active_component: latest,
    earliest_active_component: earliest,
    numeric_component_sum: numericSum,
    numeric_component_terms: numericTerms,
    consecutive_date_deltas: deltas,
    span_days_earliest_to_latest: spanDays,
    has_any_non_disqualified_evidence: hasNonDisq,
    abstention_guard: abstentionGuard
  };
}

/** Formats VerifiableEvidenceSynthesis into a compact, deterministic, leak-free prompt block for the QA reader. */
export function formatVerifiableEvidencePromptBlock(synthesis: VerifiableEvidenceSynthesis, reduction: TaskEvidenceReduction): string {
  const lines: string[] = [
    "[VERIFIABLE_EVIDENCE_SYNTHESIS]",
    `semantic_status=${synthesis.semantic_status} scope_status=${reduction.scope_status} abstention_guard=${synthesis.abstention_guard}`,
    `observed_distinct_bounds=[${reduction.observed_count_bounds.min}, ${reduction.observed_count_bounds.max}] confirmed_components=${synthesis.confirmed_component_count} candidate_unknown_components=${synthesis.candidate_unknown_component_count}`
  ];
  if (reduction.task_answer_bounds.singleton_answer !== undefined) {
    lines.push(`certified_singleton_answer=${JSON.stringify(reduction.task_answer_bounds.singleton_answer)}`);
  }
  if (synthesis.numeric_component_sum !== null) {
    const expr = synthesis.numeric_component_terms.map((t) => `${t.value} (${t.canonical_key})`).join(" + ");
    lines.push(`deterministic_numeric_sum=${synthesis.numeric_component_sum} [${expr}]`);
  }
  if (synthesis.latest_active_component !== null) {
    const lat = synthesis.latest_active_component;
    const latVal = lat.state_values[0] ?? lat.canonical_key;
    lines.push(`latest_observed_state=${JSON.stringify(latVal)} date=${lat.effective_iso?.slice(0, 10) ?? "undated"} quote=${JSON.stringify(lat.representative_quote)}`);
  }
  if (synthesis.span_days_earliest_to_latest !== null && synthesis.consecutive_date_deltas.length > 0) {
    const deltaStr = synthesis.consecutive_date_deltas
      .map((d) => `${d.earlier_key} (${d.earlier_date}) -> ${d.later_key} (${d.later_date}): ${d.exact_days} days`)
      .join("; ");
    lines.push(`deterministic_date_intervals=[total_span=${synthesis.span_days_earliest_to_latest} days | ${deltaStr}]`);
  }
  for (const comp of [...synthesis.confirmed_components, ...synthesis.candidate_components].slice(0, 18)) {
    const anchorPart = comp.resolved_interval !== null
      ? `resolved_time=${comp.resolved_interval.start_iso.slice(0, 10)}..${comp.resolved_interval.end_iso.slice(0, 10)} verbatim_time_phrase=${JSON.stringify(comp.resolved_interval.verbatim_anchor)} session_recorded=${comp.recorded_at?.slice(0, 10) ?? "unknown"}`
      : `session_recorded=${comp.recorded_at?.slice(0, 10) ?? "undated"}`;
    const statePart = comp.state_values.length > 0 ? ` state=${JSON.stringify(comp.state_values.join(" | "))}` : "";
    lines.push(`- [${comp.qualification === "true" ? "QUALIFIED" : "PARTIAL"}] key=${comp.canonical_key} speaker=${comp.speaker ?? "unknown"} ${anchorPart}${statePart} quote=${JSON.stringify(comp.representative_quote)}`);
  }
  if (synthesis.disqualified_mentions.length > 0) {
    lines.push("[DISQUALIFIED_DO_NOT_ATTRIBUTE_TO_ASKED_SUBJECT]");
    for (const disq of synthesis.disqualified_mentions.slice(0, 8)) {
      lines.push(`- [EXCLUDED:${disq.reason}] speaker=${disq.speaker ?? "unknown"} key=${disq.canonical_key} quote=${JSON.stringify(disq.verbatim_quote)}`);
    }
  }
  lines.push("[/VERIFIABLE_EVIDENCE_SYNTHESIS]");
  return lines.join("\n");
}

function summarizeComponent(
  componentId: string,
  group: readonly GroundedObservation[],
  canonicalKey: string,
  qualification: "true" | "unknown",
  speakerByPin: ReadonlyMap<string, string>,
  supersededIds: ReadonlySet<string>
): SynthesizedComponentSummary {
  const states = [...new Set(group.flatMap((o) => (o.state_value !== undefined && o.state_value.trim().length > 0 ? [o.state_value.trim()] : [])))];
  const datedObs = group.find((o) => o.temporal_reading.kind === "interval");
  const resolvedInterval = datedObs !== undefined && datedObs.temporal_reading.kind === "interval"
    ? {
        start_iso: datedObs.temporal_reading.start_iso,
        end_iso: datedObs.temporal_reading.end_iso,
        verbatim_anchor: datedObs.temporal_reading.time_span.text.slice(0, 120)
      }
    : null;
  const effectiveIso = pickLatestValidInstant(
    group.flatMap((o) => [
      o.effective_at_iso,
      o.temporal_reading.kind === "interval" ? o.temporal_reading.end_iso : undefined,
      o.recorded_at
    ])
  );
  const recordedAt = group.map((o) => o.recorded_at).find((r) => r !== undefined) ?? null;
  const numericValue = parsePureCardinalState(states[0]);
  return {
    component_id: componentId,
    canonical_key: canonicalKey,
    qualification,
    observation_ids: group.map((o) => o.observation_id),
    representative_quote: group[0]!.verbatim_text.slice(0, 200),
    speaker: lookupObsSpeaker(group[0]!, speakerByPin),
    state_values: states,
    numeric_value: numericValue,
    effective_iso: effectiveIso,
    recorded_at: recordedAt,
    resolved_interval: resolvedInterval,
    superseded: group.every((o) => supersededIds.has(o.observation_id))
  };
}

function parsePureCardinalState(raw: string | undefined): number | null {
  if (raw === undefined || !PURE_CARDINAL_STATE_RE.test(raw)) return null;
  const match = LEADING_NUMBER_RE.exec(raw.trim());
  if (match === null) return null;
  const value = Number(match[0].replace(/,/g, ""));
  return Number.isFinite(value) ? value : null;
}

function pickLatestValidInstant(candidates: readonly (string | undefined)[]): string | null {
  let best: string | null = null;
  for (const raw of candidates) {
    if (raw === undefined) continue;
    const norm = normalizeObservationInstantToUtc(raw);
    if (norm === undefined) continue;
    if (best === null || (compareObservationInstants(norm, best) ?? 0) > 0) best = norm;
  }
  return best;
}

function computeConsecutiveDateDeltas(timeline: readonly SynthesizedComponentSummary[]): readonly ConsecutiveDateDelta[] {
  const deltas: ConsecutiveDateDelta[] = [];
  for (let i = 0; i + 1 < timeline.length; i += 1) {
    const left = timeline[i]!;
    const right = timeline[i + 1]!;
    if (left.effective_iso === null || right.effective_iso === null) continue;
    const days = computeUtcCalendarDayDiff(left.effective_iso, right.effective_iso);
    if (days === null) continue;
    deltas.push({
      earlier_key: left.canonical_key,
      earlier_date: left.effective_iso.slice(0, 10),
      later_key: right.canonical_key,
      later_date: right.effective_iso.slice(0, 10),
      exact_days: days
    });
  }
  return deltas;
}

export function computeUtcCalendarDayDiff(earlierIso: string, laterIso: string): number | null {
  const eNorm = normalizeObservationInstantToUtc(earlierIso);
  const lNorm = normalizeObservationInstantToUtc(laterIso);
  if (eNorm === undefined || lNorm === undefined) return null;
  const eDay = Date.UTC(Number(eNorm.slice(0, 4)), Number(eNorm.slice(5, 7)) - 1, Number(eNorm.slice(8, 10)));
  const lDay = Date.UTC(Number(lNorm.slice(0, 4)), Number(lNorm.slice(5, 7)) - 1, Number(lNorm.slice(8, 10)));
  if (!Number.isFinite(eDay) || !Number.isFinite(lDay)) return null;
  return Math.round((lDay - eDay) / MS_PER_UTC_DAY);
}

function collectSupersededIds(observations: readonly GroundedObservation[]): Set<string> {
  const set = new Set<string>();
  for (const obs of observations) {
    if (obs.supersedes_observation_id !== undefined) set.add(obs.supersedes_observation_id);
  }
  return set;
}

function indexExposureSpeakers(exposures: readonly SourceExposureDescriptor[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const exp of exposures) {
    const speaker = exp.turn_attribution?.speaker ?? exp.turn_attribution?.host_role;
    if (speaker !== undefined) map.set(`${exp.workspace_id}\0${exp.root_id}\0${exp.content_digest}`, speaker);
  }
  return map;
}

function lookupObsSpeaker(obs: GroundedObservation, speakerByPin: ReadonlyMap<string, string>): string | null {
  return speakerByPin.get(`${obs.workspace_id}\0${obs.root_id}\0${obs.content_digest}`) ?? null;
}

function classifyDisqualificationReason(
  evalRes: ReturnType<typeof evaluateComponentQualifications>
): DisqualifiedMentionSummary["reason"] {
  if (evalRes.subject_truth === "false") return "subject_mismatch";
  if (evalRes.category_truth === "false") return "category_mismatch";
  if (evalRes.realization_truth === "false") return "realization_mismatch";
  return "outside_temporal_window";
}
