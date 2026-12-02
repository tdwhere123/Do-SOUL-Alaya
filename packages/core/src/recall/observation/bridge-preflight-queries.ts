import {
  bridgeRecallQuery, SourceSemanticResourceExhausted, SourceSemanticResourceLedger,
  type GroundedObservation, type IssuedSpanEntry, type PhysicalByteInterval,
  type RecallTaskEvidenceContext, type SourceExposureDescriptor
} from "@do-soul/alaya-protocol";
import {
  inferDefaultWorkspaceId, isEdgePhysicallyCovered, isObservationPhysicallyCovered, isSpanPhysicallyCovered,
  mergeVersionedPhysicalIntervals, observationOperandPins, observationOperandSpans
} from "./physical-interval-coverage.js";
import { reduceTaskEvidence } from "./task-evidence-reducer.js";
import { planTaskObservations } from "./task-gap-operator.js";

function collectCoveredExposures(
  observations: readonly GroundedObservation[], eqEdges: RecallTaskEvidenceContext["equality_edges"],
  diffEdges: RecallTaskEvidenceContext["difference_edges"], guards: RecallTaskEvidenceContext["guard_constraints"], fallbackWs: string
): SourceExposureDescriptor[] {
  const seen = new Set<string>(), exposures: SourceExposureDescriptor[] = [];
  const addSpan = (span: IssuedSpanEntry, obsWs: string) => {
    const byteLen = Buffer.byteLength(span.text, "utf8");
    if (span.abs_end <= span.abs_start || byteLen !== span.abs_end - span.abs_start) return;
    const ws = span.workspace_id ?? obsWs;
    const key = `${ws}\0${span.root_id}\0${span.source_version}\0${span.content_digest}\0${span.abs_start}\0${span.abs_end}`;
    if (seen.has(key)) return;
    seen.add(key);
    exposures.push({ workspace_id: ws, root_id: span.root_id, source_version: span.source_version,
      content_digest: span.content_digest, start_byte: span.abs_start, end_byte: span.abs_end, text: span.text });
  };
  for (const obs of observations) {
    for (const span of observationOperandSpans(obs)) addSpan(span, obs.workspace_id);
  }
  for (const edge of [...(eqEdges ?? []), ...(diffEdges ?? [])]) for (const span of edge.supporting_spans) addSpan(span, fallbackWs);
  for (const guard of guards ?? []) if (guard.provenance.kind === "source_witness") for (const s of guard.provenance.supporting_spans) addSpan(s, fallbackWs);
  return exposures;
}

export type BridgePreflightPlanResult = Readonly<{
  queries: readonly string[];
  work_units_spent: number;
  memory_bytes_spent: number;
  exhausted: boolean;
  remaining_subset_count: number;
}>;

function collectSubsetBridgeQueries(
  te: RecallTaskEvidenceContext, subsetObs: readonly GroundedObservation[], addQuery: (query: string) => void,
  rootId?: string, meter?: SourceSemanticResourceLedger
): void {
  const obsIds = new Set(subsetObs.map((obs) => obs.observation_id));
  const edgeMatches = (edge: NonNullable<RecallTaskEvidenceContext["equality_edges"]>[number]) =>
    obsIds.has(edge.left_observation_id) && obsIds.has(edge.right_observation_id)
    && (rootId === undefined || edge.supporting_spans.every((span) => span.root_id === rootId));
  const eqEdges = te.equality_edges?.filter(edgeMatches), diffEdges = te.difference_edges?.filter(edgeMatches);
  const guards = rootId === undefined ? te.guard_constraints
    : te.guard_constraints?.filter((g) => g.provenance.kind !== "source_witness" || g.provenance.supporting_spans.every((s) => s.root_id === rootId));
  const defaultWs = inferDefaultWorkspaceId(subsetObs, te.contract.declared_scope.authorized_inventory_pins);
  const spanInterval = (span: IssuedSpanEntry): PhysicalByteInterval => ({
    workspace_id: span.workspace_id ?? defaultWs, root_id: span.root_id, source_version: span.source_version,
    content_digest: span.content_digest, start_byte: span.abs_start, end_byte: span.abs_end
  });
  const delivered_intervals: PhysicalByteInterval[] = [
    ...subsetObs.flatMap((obs) => observationOperandPins(obs, obs.workspace_id)),
    ...[...(eqEdges ?? []), ...(diffEdges ?? [])].flatMap((edge) => edge.supporting_spans.map(spanInterval)),
    ...(guards ?? []).flatMap((g) => (g.provenance.kind === "source_witness" ? g.provenance.supporting_spans.map(spanInterval) : []))
  ];
  meter?.charge(
    1 + subsetObs.length + (eqEdges?.length ?? 0) + (diffEdges?.length ?? 0) + (guards?.length ?? 0),
    128 + delivered_intervals.length * 32,
    "bridge preflight subset"
  );
  const merged = mergeVersionedPhysicalIntervals(delivered_intervals, defaultWs);
  const coveredObs = subsetObs.filter((obs) => isObservationPhysicallyCovered(obs, merged, defaultWs));
  const coveredIds = new Set(coveredObs.map((obs) => obs.observation_id));
  const coveredEq = eqEdges?.filter((edge) => isEdgePhysicallyCovered(edge, coveredIds, merged, defaultWs));
  const coveredDiff = diffEdges?.filter((edge) => isEdgePhysicallyCovered(edge, coveredIds, merged, defaultWs));
  const coveredGuards = guards?.filter((g) =>
    g.provenance.kind === "contract_prior" || g.provenance.supporting_spans.every((s) => isSpanPhysicallyCovered(s, merged, defaultWs)));
  const exposures = collectCoveredExposures(coveredObs, coveredEq, coveredDiff, coveredGuards, defaultWs);
  const reduction = reduceTaskEvidence({
    contract: te.contract, observations: coveredObs,
    ...(coveredEq === undefined ? {} : { equality_edges: coveredEq }),
    ...(coveredDiff === undefined ? {} : { difference_edges: coveredDiff }),
    ...(coveredGuards === undefined ? {} : { guard_constraints: coveredGuards }),
    ...(te.scope_certificate === undefined ? {} : { scope_certificate: te.scope_certificate }),
    delivered_intervals, exposures,
    ...(meter === undefined ? {} : { meter })
  });
  meter?.charge(1 + coveredObs.length + exposures.length, 64, "bridge preflight plan");
  const plan = planTaskObservations({
    contract: te.contract, reduction, observations: coveredObs, exposures,
    ...(coveredEq === undefined ? {} : { equality_edges: coveredEq }), allow_open_scope_bridge: true
  });
  for (const gap of plan.gaps) {
    if (gap.legal_action.kind === "bridge_recall") {
      addQuery(bridgeRecallQuery(gap.legal_action));
    }
  }
}

function buildPreflightSubsets(taskEvidence: RecallTaskEvidenceContext): Array<Readonly<{ subsetObs: readonly GroundedObservation[]; rootId?: string }>> {
  const subsets: Array<Readonly<{ subsetObs: readonly GroundedObservation[]; rootId?: string }>> = [{ subsetObs: [] }];
  if (taskEvidence.observations.length === 0) return subsets;
  subsets.push({ subsetObs: taskEvidence.observations });
  for (const goal of (taskEvidence.contract.premise_goals ?? []).slice(0, 4)) {
    const subsetObs = taskEvidence.observations.filter((obs) => !(obs.goal_ids ?? []).includes(goal.goal_id));
    if (subsetObs.length > 0 && subsetObs.length < taskEvidence.observations.length) subsets.push({ subsetObs });
  }
  const distinctRoots = [...new Set(taskEvidence.observations.map((obs) => obs.root_id))];
  if (distinctRoots.length >= 2 && distinctRoots.length <= 4) {
    for (const rootId of distinctRoots) {
      const subsetObs = taskEvidence.observations.filter((obs) => observationOperandPins(obs, obs.workspace_id).every((pin) => pin.root_id === rootId));
      if (subsetObs.length > 0 && subsetObs.length < taskEvidence.observations.length) subsets.push({ subsetObs, rootId });
    }
  }
  if (taskEvidence.observations.length > 1) {
    for (const obs of taskEvidence.observations.slice(0, 4)) {
      subsets.push({ subsetObs: [obs] });
    }
  }
  return subsets;
}

/** Plans up to `maxQueries` preflight bridge_recall queries under a shared resource ledger without mutating taskEvidence. */
export function planBridgePreflightWithBudget(
  taskEvidence: RecallTaskEvidenceContext,
  options?: Readonly<{ maxQueries?: number; meter?: SourceSemanticResourceLedger }>
): BridgePreflightPlanResult {
  const maxQueries = options?.maxQueries ?? 8;
  if (taskEvidence.mode === "produce_only" || (taskEvidence.max_observation_steps ?? 0) <= 0 || maxQueries <= 0) {
    return { queries: [], work_units_spent: 0, memory_bytes_spent: 0, exhausted: false, remaining_subset_count: 0 };
  }
  const meter = options?.meter ?? new SourceSemanticResourceLedger({ work_units: Number.MAX_SAFE_INTEGER, memory_bytes: Number.MAX_SAFE_INTEGER });
  const initialWork = meter.spentWork;
  const initialBytes = meter.spentBytes;
  const queries: string[] = [];
  const seen = new Set<string>();
  const addQuery = (query: string) => {
    if (queries.length >= maxQueries || query.trim().length === 0 || seen.has(query)) return;
    seen.add(query); queries.push(query);
  };
  const subsets = buildPreflightSubsets(taskEvidence);
  let exhausted = false;
  let remaining_subset_count = 0;
  for (let i = 0; i < subsets.length; i += 1) {
    if (queries.length >= maxQueries) break;
    const { subsetObs, rootId } = subsets[i]!;
    try {
      collectSubsetBridgeQueries(taskEvidence, subsetObs, addQuery, rootId, meter);
    } catch (error) {
      if (error instanceof SourceSemanticResourceExhausted) {
        exhausted = true;
        remaining_subset_count = subsets.length - i;
        break;
      }
      throw error;
    }
  }
  return {
    queries,
    work_units_spent: meter.spentWork - initialWork,
    memory_bytes_spent: meter.spentBytes - initialBytes,
    exhausted,
    remaining_subset_count
  };
}

/** Plans up to `maxQueries` preflight bridge_recall queries over physically covered operand pins without mutating taskEvidence. */
export function planBridgePreflightQueries(taskEvidence: RecallTaskEvidenceContext, maxQueries = 8): readonly string[] {
  return planBridgePreflightWithBudget(taskEvidence, { maxQueries }).queries;
}
