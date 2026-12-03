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

type SubsetDescriptor =
  | Readonly<{ kind: "empty" }>
  | Readonly<{ kind: "all" }>
  | Readonly<{ kind: "without_goal"; goalId: string }>
  | Readonly<{ kind: "root"; rootId: string }>
  | Readonly<{ kind: "single"; index: number }>;

function obsSpanCount(obs: GroundedObservation): number {
  return 1 + obs.supporting_spans.length + (obs.temporal_reading.kind === "interval" ? 1 : 0);
}

function collectSubsetBridgeQueries(
  te: RecallTaskEvidenceContext, subsetObs: readonly GroundedObservation[], addQuery: (query: string) => void,
  rootId?: string, meter?: SourceSemanticResourceLedger
): void {
  meter?.charge(1 + subsetObs.length, 64 + subsetObs.length * 32, "bridge preflight observation index");
  const obsIds = new Set(subsetObs.map((obs) => obs.observation_id));
  const edgeScanWork = subsetObs.length > 0
    ? (te.equality_edges?.length ?? 0) + (te.difference_edges?.length ?? 0)
    : 0;
  const guardScanWork = te.guard_constraints?.length ?? 0;
  meter?.charge(edgeScanWork + guardScanWork, (edgeScanWork + guardScanWork) * 16, "bridge preflight edge scan");
  const edgeMatches = (edge: NonNullable<RecallTaskEvidenceContext["equality_edges"]>[number]) => {
    if (!obsIds.has(edge.left_observation_id) || !obsIds.has(edge.right_observation_id)) return false;
    if (rootId === undefined) return true;
    meter?.charge(edge.supporting_spans.length, 0, "bridge preflight edge spans");
    return edge.supporting_spans.every((span) => span.root_id === rootId);
  };
  const eqEdges = subsetObs.length === 0 ? undefined : te.equality_edges?.filter(edgeMatches);
  const diffEdges = subsetObs.length === 0 ? undefined : te.difference_edges?.filter(edgeMatches);
  const guards = rootId === undefined
    ? te.guard_constraints
    : te.guard_constraints?.filter((g) => {
        if (g.provenance.kind !== "source_witness") return true;
        meter?.charge(g.provenance.supporting_spans.length, 0, "bridge preflight guard spans");
        return g.provenance.supporting_spans.every((s) => s.root_id === rootId);
      });
  const totalSpans =
    subsetObs.reduce((sum, obs) => sum + obsSpanCount(obs), 0) +
    (eqEdges ?? []).reduce((sum, edge) => sum + edge.supporting_spans.length, 0) +
    (diffEdges ?? []).reduce((sum, edge) => sum + edge.supporting_spans.length, 0) +
    (guards ?? []).reduce((sum, g) => sum + (g.provenance.kind === "source_witness" ? g.provenance.supporting_spans.length : 0), 0);
  meter?.charge(1 + totalSpans, 128 + totalSpans * 64, "bridge preflight intervals");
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
    64 + totalSpans * 64,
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
  const hintCount = te.bridge_hints?.length ?? 0;
  const hintTokenCount = (te.bridge_hints ?? []).reduce((sum, hint) => sum + hint.bridge_tokens.length, 0);
  meter?.charge(1 + coveredObs.length + exposures.length + hintCount + hintTokenCount,
    64 + hintCount * 32 + hintTokenCount * 16, "bridge preflight plan");
  const plan = planTaskObservations({
    contract: te.contract, reduction, observations: coveredObs, exposures,
    ...(coveredEq === undefined ? {} : { equality_edges: coveredEq }),
    ...(te.bridge_hints === undefined ? {} : { bridge_hints: te.bridge_hints })
  });
  for (const gap of plan.gaps) {
    if (gap.legal_action.kind === "bridge_recall") {
      addQuery(bridgeRecallQuery(gap.legal_action));
    }
  }
}

function buildSubsetDescriptors(
  taskEvidence: RecallTaskEvidenceContext,
  meter: SourceSemanticResourceLedger
): SubsetDescriptor[] {
  const descriptors: SubsetDescriptor[] = [{ kind: "empty" }];
  const n = taskEvidence.observations.length;
  if (n === 0) return descriptors;
  meter.charge(1 + n, 64 + n * 16, "bridge preflight descriptor scan");
  const distinctRoots = new Set<string>();
  for (const obs of taskEvidence.observations) {
    distinctRoots.add(obs.root_id);
    if (distinctRoots.size > 4) break;
  }
  descriptors.push({ kind: "all" });
  for (const goal of (taskEvidence.contract.premise_goals ?? []).slice(0, 4)) {
    descriptors.push({ kind: "without_goal", goalId: goal.goal_id });
  }
  if (distinctRoots.size >= 2 && distinctRoots.size <= 4) {
    for (const rootId of distinctRoots) descriptors.push({ kind: "root", rootId });
  }
  if (n > 1) {
    const singleCount = Math.min(4, n);
    for (let index = 0; index < singleCount; index += 1) descriptors.push({ kind: "single", index });
  }
  return descriptors;
}

function materializeSubset(
  taskEvidence: RecallTaskEvidenceContext,
  desc: SubsetDescriptor,
  meter: SourceSemanticResourceLedger
): Readonly<{ subsetObs: readonly GroundedObservation[]; rootId?: string }> | undefined {
  const n = taskEvidence.observations.length;
  switch (desc.kind) {
    case "empty":
      meter.charge(1, 32, "bridge preflight empty subset");
      return { subsetObs: [] };
    case "all":
      meter.charge(1, 32, "bridge preflight all subset");
      return { subsetObs: taskEvidence.observations };
    case "single":
      meter.charge(1, 48, "bridge preflight single subset");
      return { subsetObs: [taskEvidence.observations[desc.index]!] };
    case "without_goal": {
      meter.charge(1 + n, 64 + n * 8, "bridge preflight goal subset");
      const subsetObs = taskEvidence.observations.filter((obs) => !(obs.goal_ids ?? []).includes(desc.goalId));
      return subsetObs.length === 0 || subsetObs.length === n ? undefined : { subsetObs };
    }
    case "root": {
      meter.charge(1 + n, 64 + n * 16, "bridge preflight root subset");
      const subsetObs = taskEvidence.observations.filter((obs) => {
        const spanCount = obsSpanCount(obs);
        meter.charge(spanCount, spanCount * 16, "bridge preflight root operand pins");
        return observationOperandPins(obs, obs.workspace_id).every((pin) => pin.root_id === desc.rootId);
      });
      return subsetObs.length === 0 || subsetObs.length === n ? undefined : { subsetObs, rootId: desc.rootId };
    }
  }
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
  let descriptors: SubsetDescriptor[];
  try {
    descriptors = buildSubsetDescriptors(taskEvidence, meter);
  } catch (error) {
    if (error instanceof SourceSemanticResourceExhausted) {
      return {
        queries: [],
        work_units_spent: meter.spentWork - initialWork,
        memory_bytes_spent: meter.spentBytes - initialBytes,
        exhausted: true,
        remaining_subset_count: 2
      };
    }
    throw error;
  }
  let exhausted = false;
  let remaining_subset_count = 0;
  for (let i = 0; i < descriptors.length; i += 1) {
    if (queries.length >= maxQueries) break;
    try {
      const materialized = materializeSubset(taskEvidence, descriptors[i]!, meter);
      if (materialized === undefined) continue;
      collectSubsetBridgeQueries(taskEvidence, materialized.subsetObs, addQuery, materialized.rootId, meter);
    } catch (error) {
      if (error instanceof SourceSemanticResourceExhausted) {
        exhausted = true;
        remaining_subset_count = descriptors.length - i;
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
