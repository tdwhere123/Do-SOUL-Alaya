import {
  compareUtcInstants,
  utcInstantOrderKey,
  type EvidenceConflictRecord,
  type GroundedDifferenceEdge,
  type GroundedEqualityEdge,
  type GroundedObservation,
  type PremiseGuardExpr,
  type TaskContract,
  type TaskTemporalRequirement,
  type TemporalReading
} from "@do-soul/alaya-protocol";
import {
  evalGuard,
  evalGuard3,
  resolveTruthConservative,
  resolveTruthInWorld,
  type ThreeValuedTruth
} from "./guard-model.js";

type TemporalWindowStatus = "within_window" | "outside_window" | "ambiguous_overlap" | "undated";
type ComponentTemporalStatus = TemporalWindowStatus | "conflict";

export type ComponentEvaluation = Readonly<{
  observation_ids: readonly string[];
  qualification: ThreeValuedTruth;
  canonical_key: string;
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

/** Evaluates a grounded temporal reading against a TaskContract's UTC ISO window via pure interval arithmetic. */
function evaluateTemporalReading(
  reading: TemporalReading,
  requirement: TaskTemporalRequirement
): TemporalWindowStatus {
  if (requirement.kind === "any") return reading.kind === "undated" ? "undated" : "within_window";
  if (reading.kind === "undated") return "undated";
  const startVsWinStart = compareUtcInstants(reading.start_iso, requirement.start_iso);
  const endVsWinEnd = compareUtcInstants(reading.end_iso, requirement.end_iso);
  const endVsWinStart = compareUtcInstants(reading.end_iso, requirement.start_iso);
  const startVsWinEnd = compareUtcInstants(reading.start_iso, requirement.end_iso);
  if (startVsWinStart === undefined || endVsWinEnd === undefined || endVsWinStart === undefined || startVsWinEnd === undefined) {
    return "undated";
  }
  if (startVsWinStart >= 0 && endVsWinEnd <= 0) return "within_window";
  if (endVsWinStart < 0 || startVsWinEnd > 0) return "outside_window";
  return "ambiguous_overlap";
}

/** Combines member temporal statuses within one contracted equality component. */
function combineComponentTemporalStatuses(statuses: readonly TemporalWindowStatus[]): ComponentTemporalStatus {
  const hasWithin = statuses.includes("within_window");
  const hasOutside = statuses.includes("outside_window");
  if (hasWithin && hasOutside) return "conflict";
  if (hasWithin) return "within_window";
  if (hasOutside) return "outside_window";
  if (statuses.includes("ambiguous_overlap")) return "ambiguous_overlap";
  return "undated";
}

/** Returns the observation's effective_at_iso ?? recorded_at if it is a valid UTC ISO instant. */
export function observationTimestamp(obs: Pick<GroundedObservation, "effective_at_iso" | "recorded_at">): string | undefined {
  const candidate = obs.effective_at_iso ?? obs.recorded_at;
  if (candidate === undefined) return undefined;
  return utcInstantOrderKey(candidate) === undefined ? undefined : candidate;
}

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

/** Evaluates one equality component in either an exact world assignment or conservative 3-valued mode. */
export function evaluateComponentQualifications(
  group: readonly GroundedObservation[],
  activeEqEdges: readonly GroundedEqualityEdge[],
  activeDiffEdges: readonly GroundedDifferenceEdge[],
  contract: TaskContract,
  worldContext:
    | Readonly<{ kind: "exact"; assignment: ReadonlyMap<string, boolean> }>
    | Readonly<{ kind: "conservative"; forcedLiterals: ReadonlyMap<string, boolean> }>,
  conflicts: EvidenceConflictRecord[]
): ComponentEvaluation {
  const obsIds = group.map((o) => o.observation_id);
  const obsIdSet = new Set(obsIds);
  const hasConditionalEq = activeEqEdges.some(
    (e) => obsIdSet.has(e.left_observation_id) && obsIdSet.has(e.right_observation_id) && e.epistemic_status === "conditional_hypothesis"
  );
  const diffStatus = checkInternalDifferences(group, obsIdSet, activeDiffEdges, hasConditionalEq, contract, conflicts);
  const dims = evaluateComponentDimensions(group, contract, worldContext, hasConditionalEq, conflicts);
  const hasTentativeConflict = diffStatus.hasTentativeConflict || dims.hasTentativeConflict;
  const hasStructuralConflict = diffStatus.hasStructuralConflict || dims.hasStructuralConflict;

  let qualification: ThreeValuedTruth;
  if (dims.subjectTruth === "false" || dims.categoryTruth === "false" || dims.realizationTruth === "false" || dims.temporalTruth === "false") {
    qualification = "false";
  } else if (hasTentativeConflict) {
    qualification = "unknown";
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

function checkInternalDifferences(
  group: readonly GroundedObservation[],
  obsIdSet: ReadonlySet<string>,
  activeDiffEdges: readonly GroundedDifferenceEdge[],
  hasConditionalEq: boolean,
  contract: TaskContract,
  conflicts: EvidenceConflictRecord[]
): Readonly<{ hasTentativeConflict: boolean; hasStructuralConflict: boolean }> {
  const obsById = new Map(group.map((o) => [o.observation_id, o]));
  let hasTentativeConflict = false;
  let hasStructuralConflict = false;
  for (const diff of activeDiffEdges) {
    if (!obsIdSet.has(diff.left_observation_id) || !obsIdSet.has(diff.right_observation_id)) continue;
    const left = obsById.get(diff.left_observation_id)!;
    const right = obsById.get(diff.right_observation_id)!;
    if (isStateEvolutionCandidate(left, right, contract)) {
      conflicts.push({
        kind: "state_evolution_candidate",
        observation_ids: [left.observation_id, right.observation_id],
        edge_ids: [diff.edge_id],
        detail: `distinct timestamps with state change between ${left.observation_id} and ${right.observation_id}`
      });
    } else if (diff.epistemic_status === "conditional_hypothesis" || hasConditionalEq) {
      hasTentativeConflict = true;
      conflicts.push({
        kind: "tentative_merge_conflict",
        observation_ids: [left.observation_id, right.observation_id],
        edge_ids: [diff.edge_id],
        detail: `tentative merge/difference tension between ${left.observation_id} and ${right.observation_id}`
      });
    } else {
      hasStructuralConflict = true;
      conflicts.push({
        kind: "internal_equality_difference_conflict",
        observation_ids: [left.observation_id, right.observation_id],
        edge_ids: [diff.edge_id],
        detail: `structural equality/difference conflict between ${left.observation_id} and ${right.observation_id}`
      });
    }
  }
  return { hasTentativeConflict, hasStructuralConflict };
}

function evaluateComponentDimensions(
  group: readonly GroundedObservation[],
  contract: TaskContract,
  worldContext:
    | Readonly<{ kind: "exact"; assignment: ReadonlyMap<string, boolean> }>
    | Readonly<{ kind: "conservative"; forcedLiterals: ReadonlyMap<string, boolean> }>,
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
  const evalTruth = (t: GroundedObservation["subject_match"]) =>
    worldContext.kind === "exact"
      ? resolveTruthInWorld(t, worldContext.assignment)
      : resolveTruthConservative(t, worldContext.forcedLiterals);
  const evalGuardExpr = (g: PremiseGuardExpr) =>
    worldContext.kind === "exact"
      ? (evalGuard(g, worldContext.assignment) ? "true" : "false")
      : evalGuard3(g, worldContext.forcedLiterals);

  const allowedRealizations = new Set(contract.allowed_realization_states);
  const subjectAgg = aggregateComponentDimension(
    group.map((o) => {
      const raw = evalTruth(o.subject_match);
      return contract.subject_requirement === "any" && raw === "unknown" ? "true" : raw;
    })
  );
  const categoryAgg = aggregateComponentDimension(group.map((o) => evalTruth(o.category_match)));
  const realizationAgg = aggregateComponentDimension(
    group.map((o) => resolveRealizationTruth(o, allowedRealizations, evalGuardExpr))
  );
  const combinedTemporal = combineComponentTemporalStatuses(
    group.map((o) => evaluateTemporalReading(o.temporal_reading, contract.temporal_requirement))
  );
  const temporalTruth: ThreeValuedTruth =
    contract.temporal_requirement.kind === "any" ? "true"
      : combinedTemporal === "within_window" ? "true"
        : combinedTemporal === "outside_window" ? "false" : "unknown";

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

function resolveRealizationTruth(
  obs: GroundedObservation,
  allowedRealizations: ReadonlySet<string>,
  evalGuardExpr: (g: PremiseGuardExpr) => ThreeValuedTruth
): ThreeValuedTruth {
  if (obs.realization_guard !== undefined) {
    const guardVal = evalGuardExpr(obs.realization_guard);
    if (guardVal === "unknown") return "unknown";
    const eff = guardVal === "true"
      ? (obs.realization_state === "realized_historical" ? "realized_historical" : "realized_current")
      : "planned_or_hypothetical";
    return allowedRealizations.has(eff) ? "true" : "false";
  }
  if (obs.realization_state === "unknown") return "unknown";
  return allowedRealizations.has(obs.realization_state) ? "true" : "false";
}

function aggregateComponentDimension(values: readonly ThreeValuedTruth[]): ThreeValuedTruth | "conflict" {
  const hasTrue = values.includes("true");
  const hasFalse = values.includes("false");
  if (hasTrue && hasFalse) return "conflict";
  if (hasTrue) return "true";
  if (hasFalse) return "false";
  return "unknown";
}

function isStateEvolutionCandidate(
  left: GroundedObservation,
  right: GroundedObservation,
  contract: TaskContract
): boolean {
  if (contract.objective.kind !== "latest") return false;
  const lt = observationTimestamp(left);
  const rt = observationTimestamp(right);
  if (lt === undefined || rt === undefined || lt === rt) return false;
  if (left.state_value === undefined || right.state_value === undefined) return false;
  return left.state_value !== right.state_value;
}
