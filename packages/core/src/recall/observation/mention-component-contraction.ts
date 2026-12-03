import {
  compareObservationInstants, observationInstantOrderKey,
  type EvidenceConflictRecord, type GroundedDifferenceEdge, type GroundedEqualityEdge, type GroundedObservation,
  type PremiseGuardExpr, type SourceExposureDescriptor, type TaskContract, type TaskTemporalRequirement, type TemporalReading
} from "@do-soul/alaya-protocol";
import {
  evalGuard, evalGuard3, resolveTruthConservative, resolveTruthInWorld, type ThreeValuedTruth
} from "./guard-model.js";
import { evaluatePremiseGoalRow, hasConflictingPremiseBindings, normalizeBindingValue } from "./premise-bindings.js";
import { findExposureForObservation, resolveGroundedSubjectMatch, resolveObservationTurnSpeaker } from "./subject-attribution.js";

type TemporalWindowStatus = "within_window" | "outside_window" | "ambiguous_overlap" | "undated";
type ComponentTemporalStatus = TemporalWindowStatus | "conflict";

export type WorldEvalContext =
  | Readonly<{ kind: "exact"; assignment: ReadonlyMap<string, boolean>; exposures?: readonly SourceExposureDescriptor[] }>
  | Readonly<{ kind: "conservative"; forcedLiterals: ReadonlyMap<string, boolean>; exposures?: readonly SourceExposureDescriptor[] }>;

export type ComponentEvaluation = Readonly<{
  observation_ids: readonly string[];
  qualification: ThreeValuedTruth;
  canonical_key: string;
  has_distinct_member_canonical_keys: boolean;
  has_tentative_conflict: boolean;
  has_structural_conflict: boolean;
  subject_truth: ThreeValuedTruth;
  category_truth: ThreeValuedTruth;
  realization_truth: ThreeValuedTruth;
  temporal_truth: ThreeValuedTruth;
  undated_or_ambiguous_ids: readonly string[];
  unknown_subject_ids: readonly string[];
  unknown_category_ids: readonly string[];
  unknown_realization_ids: readonly string[];
}>;

/** Evaluates a grounded temporal reading against a TaskContract's UTC ISO window(s) via pure interval arithmetic. */
export function evaluateTemporalReading(
  reading: Readonly<{ kind: "undated" }> | Readonly<{ kind: "interval"; start_iso: string; end_iso: string }>,
  requirement: TaskTemporalRequirement
): TemporalWindowStatus {
  if (requirement.kind === "any") return reading.kind === "undated" ? "undated" : "within_window";
  if (reading.kind === "undated") return "undated";
  const rawWindows = requirement.intervals !== undefined && requirement.intervals.length > 0
    ? requirement.intervals
    : [{ start_iso: requirement.start_iso, end_iso: requirement.end_iso }];
  const windows = coalesceTemporalWindows(rawWindows);
  const compared = windows.map((w) => ({
    startVsWinStart: compareObservationInstants(reading.start_iso, w.start_iso),
    endVsWinEnd: compareObservationInstants(reading.end_iso, w.end_iso),
    endVsWinStart: compareObservationInstants(reading.end_iso, w.start_iso),
    startVsWinEnd: compareObservationInstants(reading.start_iso, w.end_iso)
  }));
  if (compared.some((c) => c.startVsWinStart === undefined || c.endVsWinEnd === undefined || c.endVsWinStart === undefined || c.startVsWinEnd === undefined)) {
    return "undated";
  }
  if (compared.some((c) => c.startVsWinStart! >= 0 && c.endVsWinEnd! <= 0)) return "within_window";
  if (compared.every((c) => c.endVsWinStart! < 0 || c.startVsWinEnd! > 0)) return "outside_window";
  return "ambiguous_overlap";
}

function coalesceTemporalWindows(
  raw: readonly Readonly<{ start_iso: string; end_iso: string }>[]
): readonly Readonly<{ start_iso: string; end_iso: string }>[] {
  if (raw.length <= 1) return raw;
  const sorted = [...raw].sort((a, b) => compareObservationInstants(a.start_iso, b.start_iso) ?? 0);
  const merged: Array<{ start_iso: string; end_iso: string }> = [{ start_iso: sorted[0]!.start_iso, end_iso: sorted[0]!.end_iso }];
  for (let i = 1; i < sorted.length; i += 1) {
    const next = sorted[i]!;
    const cur = merged[merged.length - 1]!;
    if ((compareObservationInstants(next.start_iso, cur.end_iso) ?? 1) <= 0) {
      cur.end_iso = (compareObservationInstants(next.end_iso, cur.end_iso) ?? -1) > 0 ? next.end_iso : cur.end_iso;
    } else {
      merged.push({ start_iso: next.start_iso, end_iso: next.end_iso });
    }
  }
  return merged;
}

function combineComponentRealization(
  group: readonly GroundedObservation[],
  values: readonly ThreeValuedTruth[]
): ThreeValuedTruth | "conflict" {
  if (hasSameSpanInstantDisagreement(group, values)) return "conflict";
  if (values.includes("true")) return "true";
  if (values.includes("unknown")) return "unknown";
  return "false";
}

function combineComponentTemporalStatuses(
  group: readonly GroundedObservation[],
  statuses: readonly TemporalWindowStatus[]
): ComponentTemporalStatus {
  const bucketed = new Map<string, TemporalWindowStatus[]>();
  group.forEach((obs, idx) => {
    const key = sameSpanInstantKey(obs);
    const list = bucketed.get(key) ?? [];
    list.push(statuses[idx]!);
    bucketed.set(key, list);
  });
  for (const list of bucketed.values()) {
    if (list.includes("within_window") && list.includes("outside_window")) return "conflict";
  }
  if (statuses.includes("within_window")) return "within_window";
  if (statuses.includes("ambiguous_overlap")) return "ambiguous_overlap";
  if (statuses.includes("undated")) return "undated";
  return "outside_window";
}

function hasSameSpanInstantDisagreement(
  group: readonly GroundedObservation[],
  values: readonly ThreeValuedTruth[]
): boolean {
  const bySlot = new Map<string, ThreeValuedTruth[]>();
  group.forEach((obs, idx) => {
    const key = sameSpanInstantKey(obs);
    const list = bySlot.get(key) ?? [];
    list.push(values[idx]!);
    bySlot.set(key, list);
  });
  return [...bySlot.values()].some((vals) => vals.includes("true") && vals.includes("false"));
}

/** Stable per-span and instant key used to isolate genuine same-slot contradictions from evolution. */
export function sameSpanInstantKey(obs: GroundedObservation): string {
  const s = obs.mention_span;
  const ts = observationTimestamp(obs);
  const timeKey = ts !== undefined
    ? `inst:${String(observationInstantOrderKey(ts)!)}`
    : obs.temporal_reading.kind === "interval"
      ? `iv:${String(observationInstantOrderKey(obs.temporal_reading.start_iso) ?? obs.temporal_reading.start_iso)}..${String(observationInstantOrderKey(obs.temporal_reading.end_iso) ?? obs.temporal_reading.end_iso)}`
      : "undated";
  return `${obs.workspace_id}\0${s.root_id}\0${s.source_version}\0${s.content_digest}\0${s.abs_start}:${s.abs_end}\0${timeKey}`;
}

/** Resolves the hull of an observation's explicit temporal interval and effective_at_iso without falling back to recorded_at. */
export function resolveExplicitObservationInterval(
  obs: Pick<GroundedObservation, "temporal_reading" | "effective_at_iso">
): Readonly<{ start_iso: string; end_iso: string }> | undefined {
  const iv = obs.temporal_reading.kind === "interval" ? obs.temporal_reading : undefined;
  const eff = obs.effective_at_iso !== undefined && observationInstantOrderKey(obs.effective_at_iso) !== undefined
    ? obs.effective_at_iso
    : undefined;
  if (iv === undefined && eff === undefined) return undefined;
  if (iv === undefined) return { start_iso: eff!, end_iso: eff! };
  if (eff === undefined) return { start_iso: iv.start_iso, end_iso: iv.end_iso };
  return {
    start_iso: (compareObservationInstants(eff, iv.start_iso) ?? 0) < 0 ? eff : iv.start_iso,
    end_iso: (compareObservationInstants(eff, iv.end_iso) ?? 0) > 0 ? eff : iv.end_iso
  };
}

/** Grounds event coordinates before falling back to the carrier's recording time. */
export function resolveEffectiveObservationInstant(
  obs: Pick<GroundedObservation, "effective_at_iso" | "temporal_reading" | "recorded_at">
): string | undefined {
  const intervalEnd = obs.temporal_reading.kind === "interval" ? obs.temporal_reading.end_iso : undefined;
  return [obs.effective_at_iso, intervalEnd, obs.recorded_at]
    .find((candidate) => candidate !== undefined && observationInstantOrderKey(candidate) !== undefined);
}
const observationTimestamp = resolveEffectiveObservationInstant;

/** Partitions observations into connected components under active equality edges. */
export function partitionObservationsByEquality(
  observations: readonly GroundedObservation[],
  edges: readonly GroundedEqualityEdge[]
): GroundedObservation[][] {
  const parent = new Map<string, string>(observations.map((o) => [o.observation_id, o.observation_id]));
  const find = (id: string): string => {
    let cur = id;
    while (parent.get(cur) !== cur) cur = parent.get(cur)!;
    let node = id;
    while (node !== cur) {
      const next = parent.get(node)!;
      parent.set(node, cur);
      node = next;
    }
    return cur;
  };
  for (const edge of edges) {
    if (!parent.has(edge.left_observation_id) || !parent.has(edge.right_observation_id)) continue;
    const a = find(edge.left_observation_id);
    const b = find(edge.right_observation_id);
    if (a !== b) parent.set(a < b ? b : a, a < b ? a : b);
  }
  const groups = new Map<string, GroundedObservation[]>();
  for (const obs of observations) {
    const root = find(obs.observation_id);
    const bucket = groups.get(root) ?? [];
    bucket.push(obs);
    groups.set(root, bucket);
  }
  return [...groups.values()];
}

/** Independently checks the structural_exact (E_struct, Delta_struct) subgraph for unconditional contradictions first. */
export function hasStructuralSubgraphConflict(
  observations: readonly GroundedObservation[],
  activeEqEdges: readonly GroundedEqualityEdge[],
  activeDiffEdges: readonly GroundedDifferenceEdge[],
  contract: TaskContract,
  worldContext: WorldEvalContext,
  conflicts: EvidenceConflictRecord[]
): boolean {
  const structEq = activeEqEdges.filter((e) => e.epistemic_status === "structural_exact");
  const structDiff = activeDiffEdges.filter((d) => d.epistemic_status === "structural_exact");
  const structGroups = partitionObservationsByEquality(observations, structEq);
  let hasConflict = false;
  for (const group of structGroups) {
    const obsIdSet = new Set(group.map((o) => o.observation_id));
    for (const diff of structDiff) {
      if (obsIdSet.has(diff.left_observation_id) && obsIdSet.has(diff.right_observation_id)) {
        hasConflict = true;
        conflicts.push({
          kind: "internal_equality_difference_conflict",
          observation_ids: [diff.left_observation_id, diff.right_observation_id],
          edge_ids: [diff.edge_id],
          detail: `structural equality/difference conflict between ${diff.left_observation_id} and ${diff.right_observation_id}`
        });
      }
    }
    const dims = evaluateComponentDimensions(group, contract, worldContext, false, conflicts);
    if (dims.hasStructuralConflict) hasConflict = true;
  }
  return hasConflict;
}

/** Evaluates one equality component (after structural subgraph validation). */
export function evaluateComponentQualifications(
  group: readonly GroundedObservation[],
  activeEqEdges: readonly GroundedEqualityEdge[],
  activeDiffEdges: readonly GroundedDifferenceEdge[],
  contract: TaskContract,
  worldContext: WorldEvalContext,
  conflicts: EvidenceConflictRecord[]
): ComponentEvaluation {
  const obsIds = group.map((o) => o.observation_id);
  const obsIdSet = new Set(obsIds);
  const hasConditionalEq = activeEqEdges.some(
    (e) => obsIdSet.has(e.left_observation_id) && obsIdSet.has(e.right_observation_id) && e.epistemic_status === "conditional_hypothesis"
  );
  const diffStatus = checkInternalDifferences(obsIdSet, activeDiffEdges, hasConditionalEq, conflicts);
  const compatible = group.filter((obs) => !hasConflictingPremiseBindings(obs, contract.premise_goals ?? []));
  const dims = evaluateComponentDimensions(compatible.length > 0 ? compatible : group, contract, worldContext, hasConditionalEq, conflicts);
  detectSameEntityStateEvolution(group, contract, obsIdSet, activeDiffEdges, conflicts);

  const hasTentativeConflict = diffStatus.hasTentativeConflict || dims.hasTentativeConflict;
  const hasStructuralConflict = diffStatus.hasStructuralConflict || dims.hasStructuralConflict;
  let qualification: ThreeValuedTruth;
  if (compatible.length === 0 || dims.subjectTruth === "false" || dims.categoryTruth === "false" || dims.realizationTruth === "false" || dims.temporalTruth === "false") {
    qualification = "false";
  } else if (dims.subjectTruth === "true" && dims.categoryTruth === "true" && dims.realizationTruth === "true" && dims.temporalTruth === "true") {
    qualification = "true";
  } else {
    qualification = "unknown";
  }

  const canonicalKeys = [...new Set(group.map((o) => o.canonical_key ?? o.verbatim_text))].sort();
  return {
    observation_ids: obsIds,
    qualification,
    canonical_key: canonicalKeys[0]!,
    has_distinct_member_canonical_keys: canonicalKeys.length > 1,
    has_tentative_conflict: hasTentativeConflict,
    has_structural_conflict: hasStructuralConflict,
    subject_truth: dims.subjectTruth,
    category_truth: dims.categoryTruth,
    realization_truth: dims.realizationTruth,
    temporal_truth: dims.temporalTruth,
    undated_or_ambiguous_ids: dims.temporalTruth === "unknown" && qualification !== "false" ? obsIds : [],
    unknown_subject_ids: dims.subjectTruth === "unknown" && qualification !== "false" ? obsIds : [],
    unknown_category_ids: dims.categoryTruth === "unknown" && qualification !== "false" ? obsIds : [],
    unknown_realization_ids: dims.realizationTruth === "unknown" && qualification !== "false" ? obsIds : []
  };
}

/** Evaluates qualification on a single observation without cross-observation transfer (used for latest). */
export function evaluateSingleObservationQualification(
  obs: GroundedObservation,
  contract: TaskContract,
  worldContext: WorldEvalContext
): ThreeValuedTruth {
  if (hasConflictingPremiseBindings(obs, contract.premise_goals ?? [])) return "false";
  const dims = evaluateSingleObservationDimensions(obs, contract, worldContext);
  if (dims.subject === "false" || dims.category === "false" || dims.realization === "false" || dims.temporal === "false") {
    return "false";
  }
  if (dims.subject === "true" && dims.category === "true" && dims.realization === "true" && dims.temporal === "true") {
    return "true";
  }
  return "unknown";
}

const UNFIXED_GUARDS: WorldEvalContext = { kind: "conservative", forcedLiterals: new Map() };

/** Whether a mention can qualify on its own before guard premises are applied. */
export function canIndependentlyQualify(obs: GroundedObservation, contract: TaskContract): boolean {
  return obs.observation_kind === "instance_mention" &&
    evaluateSingleObservationQualification(obs, contract, UNFIXED_GUARDS) !== "false";
}

function checkInternalDifferences(
  obsIdSet: ReadonlySet<string>,
  activeDiffEdges: readonly GroundedDifferenceEdge[],
  hasConditionalEq: boolean,
  conflicts: EvidenceConflictRecord[]
): Readonly<{ hasTentativeConflict: boolean; hasStructuralConflict: boolean }> {
  let hasTentativeConflict = false;
  let hasStructuralConflict = false;
  for (const diff of activeDiffEdges) {
    if (!obsIdSet.has(diff.left_observation_id) || !obsIdSet.has(diff.right_observation_id)) continue;
    if (diff.epistemic_status === "conditional_hypothesis" || hasConditionalEq) {
      hasTentativeConflict = true;
      conflicts.push({
        kind: "tentative_merge_conflict",
        observation_ids: [diff.left_observation_id, diff.right_observation_id],
        edge_ids: [diff.edge_id],
        detail: `tentative merge/difference tension between ${diff.left_observation_id} and ${diff.right_observation_id}`
      });
    } else {
      hasStructuralConflict = true;
      conflicts.push({
        kind: "internal_equality_difference_conflict",
        observation_ids: [diff.left_observation_id, diff.right_observation_id],
        edge_ids: [diff.edge_id],
        detail: `structural equality/difference conflict between ${diff.left_observation_id} and ${diff.right_observation_id}`
      });
    }
  }
  return { hasTentativeConflict, hasStructuralConflict };
}

function detectSameEntityStateEvolution(
  group: readonly GroundedObservation[],
  contract: TaskContract,
  obsIdSet: ReadonlySet<string>,
  activeDiffEdges: readonly GroundedDifferenceEdge[],
  conflicts: EvidenceConflictRecord[]
): void {
  if (contract.objective.kind !== "latest" || group.length < 2) return;
  const hasInternalDiff = activeDiffEdges.some((d) => obsIdSet.has(d.left_observation_id) && obsIdSet.has(d.right_observation_id));
  if (hasInternalDiff) return;
  for (let i = 0; i < group.length; i += 1) {
    for (let j = i + 1; j < group.length; j += 1) {
      const left = group[i]!;
      const right = group[j]!;
      const lt = observationTimestamp(left);
      const rt = observationTimestamp(right);
      if (lt === undefined || rt === undefined || compareObservationInstants(lt, rt) === 0) continue;
      if (left.state_value !== undefined && right.state_value !== undefined && left.state_value !== right.state_value) {
        conflicts.push({
          kind: "state_evolution_candidate",
          observation_ids: [left.observation_id, right.observation_id],
          edge_ids: [],
          detail: `same-entity state evolution between ${left.observation_id} and ${right.observation_id}`
        });
      }
    }
  }
}

function evaluateComponentDimensions(
  group: readonly GroundedObservation[],
  contract: TaskContract,
  worldContext: WorldEvalContext,
  hasConditionalEq: boolean,
  conflicts: EvidenceConflictRecord[]
): Readonly<{
  subjectTruth: ThreeValuedTruth;
  categoryTruth: ThreeValuedTruth;
  realizationTruth: ThreeValuedTruth;
  temporalTruth: ThreeValuedTruth;
  hasTentativeConflict: boolean;
  hasStructuralConflict: boolean;
}> {
  const perObs = group.map((o) => evaluateSingleObservationDimensions(o, contract, worldContext));
  const subjectAgg = aggregateComponentDimension(perObs.map((d) => d.subject));
  const categoryAgg = aggregateComponentDimension(perObs.map((d) => d.category));
  const realizationAgg = combineComponentRealization(group, perObs.map((d) => d.realization));
  const combinedTemporal = combineComponentTemporalStatuses(group, group.map((o) => evaluateObservationTemporalStatus(o, contract)));
  const temporalTruth: ThreeValuedTruth =
    combinedTemporal === "within_window" ? "true" : combinedTemporal === "outside_window" ? "false" : "unknown";

  const hasQualifierConflict =
    subjectAgg === "conflict" || categoryAgg === "conflict" || realizationAgg === "conflict" || combinedTemporal === "conflict";
  let hasTentativeConflict = false;
  let hasStructuralConflict = false;
  if (hasQualifierConflict) {
    const obsIds = group.map((o) => o.observation_id);
    if (hasConditionalEq) {
      hasTentativeConflict = true;
      conflicts.push({
        kind: "tentative_merge_conflict",
        observation_ids: obsIds,
        edge_ids: [],
        detail: `tentative equality merge creates qualifier disagreement across ${obsIds.join(",")}`
      });
    } else {
      hasStructuralConflict = true;
      conflicts.push({
        kind: "internal_equality_difference_conflict",
        observation_ids: obsIds,
        edge_ids: [],
        detail: `qualifier conflict across equated observations ${obsIds.join(",")}`
      });
    }
  }
  return {
    subjectTruth: subjectAgg === "conflict" ? "unknown" : subjectAgg,
    categoryTruth: categoryAgg === "conflict" ? "unknown" : categoryAgg,
    realizationTruth: realizationAgg === "conflict" ? "unknown" : realizationAgg,
    temporalTruth,
    hasTentativeConflict,
    hasStructuralConflict
  };
}

/** Evaluates per-observation 3-valued qualification dimensions against contract and guard context. */
export function evaluateSingleObservationDimensions(
  obs: GroundedObservation,
  contract: TaskContract,
  worldContext: WorldEvalContext,
  establishedGuards?: PremiseGuardExpr[]
): Readonly<{ subject: ThreeValuedTruth; category: ThreeValuedTruth; realization: ThreeValuedTruth; temporal: ThreeValuedTruth }> {
  const evalTruth = (t: GroundedObservation["subject_match"]) =>
    worldContext.kind === "exact" ? resolveTruthInWorld(t, worldContext.assignment) : resolveTruthConservative(t, worldContext.forcedLiterals);
  const evalGuardExpr = (g: PremiseGuardExpr) =>
    worldContext.kind === "exact" ? (evalGuard(g, worldContext.assignment) ? "true" : "false") : evalGuard3(g, worldContext.forcedLiterals);
  const revisionMatches = obs.task_revision !== undefined && obs.task_revision === contract.task_revision;
  let subject: ThreeValuedTruth =
    contract.subject_requirement === "any" ? "true" : revisionMatches ? evalTruth(obs.subject_match) : "unknown";
  if (subject === "true" && contract.subject_requirement !== "any" && typeof obs.subject_match !== "string") {
    establishedGuards?.push(obs.subject_match.guard);
  }
  const goals = contract.premise_goals ?? [];
  const distinctGoalActors = new Set(goals.map((goal) => goal.required_bindings?.actor)
    .filter((actor): actor is string => actor !== undefined && normalizeBindingValue(actor) !== "caller"));
  if (contract.subject_requirement === "attributed_match" && revisionMatches &&
    subject === "false" && distinctGoalActors.size >= 2 && contract.objective.kind === "open_qa" &&
    !hasConflictingPremiseBindings(obs, goals) && goals.some((goal) => {
      if (goal.required_bindings?.actor === undefined && goal.required_bindings?.possessor === undefined) return false;
      return evaluatePremiseGoalRow(obs, goal, goals).status !== "unwitnessed";
    })) {
    // Keep non-primary actor rows from disqualifying in multi-actor open_qa joins,
    // without ever promoting unattributed/false rows into subject === "true" or confirmed_components.
    subject = "unknown";
  }
  if (contract.subject_requirement === "attributed_match" && contract.target_subject !== undefined && subject !== "false") {
    const hostExposure = findExposureForObservation(obs, worldContext.exposures);
    const resolved = resolveGroundedSubjectMatch({
      subject_match: subject,
      turn_speaker: resolveObservationTurnSpeaker(hostExposure, obs.mention_span, obs.supporting_spans),
      mention_span: obs.mention_span,
      supporting_spans: obs.supporting_spans,
      bindings: obs.bindings,
      goal_ids: obs.goal_ids,
      referent_resolution: obs.referent_resolution,
      support_role: obs.support_role,
      temporal_reading: obs.temporal_reading,
      target_subject: contract.target_subject,
      premise_goals: goals
    });
    if (typeof resolved === "string") subject = resolved;
  }
  const category: ThreeValuedTruth = revisionMatches ? evalTruth(obs.category_match) : "unknown";
  if (category === "true" && typeof obs.category_match !== "string") establishedGuards?.push(obs.category_match.guard);
  const realization = resolveRealizationTruth(obs, new Set(contract.allowed_realization_states), evalGuardExpr, establishedGuards);
  const tempStatus = evaluateObservationTemporalStatus(obs, contract);
  const temporal: ThreeValuedTruth =
    tempStatus === "within_window" ? "true" : tempStatus === "outside_window" ? "false" : "unknown";
  return { subject, category, realization, temporal };
}

function evaluateObservationTemporalStatus(obs: GroundedObservation, contract: TaskContract): TemporalWindowStatus {
  const bounds = resolveExplicitObservationInterval(obs);
  const readingForWindow: TemporalReading = obs.temporal_reading.kind === "interval" && bounds !== undefined
    ? { ...obs.temporal_reading, start_iso: bounds.start_iso, end_iso: bounds.end_iso }
    : obs.temporal_reading;
  const status: TemporalWindowStatus = contract.temporal_requirement.kind === "any"
    ? "within_window"
    : evaluateTemporalReading(readingForWindow, contract.temporal_requirement);
  const cutoff = contract.objective.as_of_iso;
  if (cutoff === undefined) return status;
  if (startsAfterLatestAsOf(obs, cutoff)) return "outside_window";
  if (resolveEffectiveObservationInstant(obs) === undefined) return status === "outside_window" ? "outside_window" : "undated";
  const latestCoord = bounds?.end_iso ?? resolveEffectiveObservationInstant(obs);
  if (latestCoord !== undefined && (compareObservationInstants(latestCoord, cutoff) ?? 0) > 0) {
    return status === "outside_window" ? "outside_window" : "ambiguous_overlap";
  }
  return status;
}

function startsAfterLatestAsOf(obs: GroundedObservation, asOfIso: string): boolean {
  const bounds = resolveExplicitObservationInterval(obs);
  const startIso = bounds?.start_iso ?? resolveEffectiveObservationInstant(obs);
  return startIso !== undefined && (compareObservationInstants(startIso, asOfIso) ?? 0) > 0;
}

export function partitionEvidenceByLatestAsOf(
  observations: readonly GroundedObservation[], eqEdges: readonly GroundedEqualityEdge[],
  diffEdges: readonly GroundedDifferenceEdge[], contract: TaskContract
): Readonly<{
  inHorizonObservations: readonly GroundedObservation[]; postCutoffObservations: readonly GroundedObservation[];
  inHorizonEqEdges: readonly GroundedEqualityEdge[]; inHorizonDiffEdges: readonly GroundedDifferenceEdge[];
}> {
  const asOfIso = contract.objective.as_of_iso;
  if (asOfIso === undefined) {
    return { inHorizonObservations: observations, postCutoffObservations: [], inHorizonEqEdges: eqEdges, inHorizonDiffEdges: diffEdges };
  }
  const inHorizonObservations: GroundedObservation[] = [], postCutoffObservations: GroundedObservation[] = [];
  for (const obs of observations) (startsAfterLatestAsOf(obs, asOfIso) ? postCutoffObservations : inHorizonObservations).push(obs);
  const inHorizonIds = new Set(inHorizonObservations.map((o) => o.observation_id));
  return {
    inHorizonObservations, postCutoffObservations,
    inHorizonEqEdges: eqEdges.filter((e) => inHorizonIds.has(e.left_observation_id) && inHorizonIds.has(e.right_observation_id)),
    inHorizonDiffEdges: diffEdges.filter((d) => inHorizonIds.has(d.left_observation_id) && inHorizonIds.has(d.right_observation_id))
  };
}

function resolveRealizationTruth(
  obs: GroundedObservation,
  allowedRealizations: ReadonlySet<string>,
  evalGuardExpr: (g: PremiseGuardExpr) => ThreeValuedTruth,
  establishedGuards?: PremiseGuardExpr[]
): ThreeValuedTruth {
  if (obs.realization_guard !== undefined) {
    const guardVal = evalGuardExpr(obs.realization_guard);
    if (guardVal === "unknown") return "unknown";
    const allowsTrue = allowedRealizations.has(obs.realization_state === "realized_historical" ? "realized_historical" : "realized_current");
    const allowsFalse = allowedRealizations.has("planned_or_hypothetical");
    if (!(guardVal === "true" ? allowsTrue : allowsFalse)) return "false";
    if (allowsTrue !== allowsFalse) {
      establishedGuards?.push(guardVal === "true" ? obs.realization_guard : { op: "not", arg: obs.realization_guard });
    }
    return "true";
  }
  const state = obs.support_role === "scheduled" && obs.realization_state === "unknown"
    ? "planned_or_hypothetical" : obs.realization_state;
  if (state === "unknown") {
    return allowedRealizations.has("realized_current") && allowedRealizations.has("realized_historical") &&
      allowedRealizations.has("planned_or_hypothetical") ? "true" : "unknown";
  }
  return allowedRealizations.has(state) ? "true" : "false";
}

function aggregateComponentDimension(values: readonly ThreeValuedTruth[]): ThreeValuedTruth | "conflict" {
  const hasTrue = values.includes("true");
  const hasFalse = values.includes("false");
  if (hasTrue && hasFalse) return "conflict";
  if (hasTrue) return "true";
  if (hasFalse) return "false";
  return "unknown";
}

/** Finds the maximal observation timestamp <= as_of_iso (when set). */
export function findMaxTimestamp(observations: readonly GroundedObservation[], contract: TaskContract): string | undefined {
  const asOf = contract.objective.as_of_iso;
  let maxTs: string | undefined;
  for (const obs of observations) {
    const ts = observationTimestamp(obs);
    if (ts === undefined) continue;
    if (asOf !== undefined && (compareObservationInstants(ts, asOf) ?? 1) > 0) continue;
    if (maxTs === undefined || (compareObservationInstants(ts, maxTs) ?? 0) > 0) maxTs = ts;
  }
  return maxTs;
}
