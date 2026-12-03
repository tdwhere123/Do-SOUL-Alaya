import {
  canonicalJson,
  observationInstantOrderKey,
  type PackCandidatePassage,
  type PremiseGuardExpr
} from "@do-soul/alaya-protocol";
import { collectEvidenceGuards } from "./guard-model.js";
import { canIndependentlyQualify, resolveEffectiveObservationInstant } from "./mention-component-contraction.js";
import { upperBoundDistinctWithIdentitySort } from "./observation-identity-quotient.js";
import {
  isObservationPhysicallyCovered,
  isSpanPhysicallyCovered,
  mergeVersionedPhysicalIntervals,
  observationOperandSpans,
  versionedPinKey,
  type MergedVersionedIntervalMap
} from "./physical-interval-coverage.js";
import { evaluatePremiseGoalRow } from "./premise-bindings.js";
import { selectEndpointGoals } from "./verifiable-relational-algebra.js";
import { defaultWorkspaceForContext, hasExplicitEndpointOrder, scalarUtility, type PackScore } from "./pack-score-evaluation.js";
import type { PackTaskContext } from "./interval-union-pack-selector.js";

export type SuffixInteractionIndex = Readonly<{
  futureRoots: readonly ReadonlySet<string>[];
  futurePins: readonly ReadonlySet<string>[];
  futureObsIds: readonly ReadonlySet<string>[];
  futureGuardVars: readonly ReadonlySet<string>[];
  futureUnlockedIds: readonly ReadonlySet<string>[];
}>;

export type DominanceEntry = Readonly<{
  score: PackScore;
  privCost: number;
}>;

function collectGuardVars(expr: PremiseGuardExpr | undefined, out: Set<string>): void {
  if (expr === undefined) return;
  if (expr.op === "var") { out.add(expr.var_id); return; }
  if (expr.op === "not") { collectGuardVars(expr.arg, out); return; }
  if (expr.op === "and" || expr.op === "or") expr.args.forEach((a) => collectGuardVars(a, out));
}

/** Precomputes suffix interaction sets J_+(index) for sound shared-source dominance. */
export function buildSuffixInteractionIndex(
  ordered: readonly PackCandidatePassage[],
  taskContext: PackTaskContext | undefined
): SuffixInteractionIndex {
  const n = ordered.length;
  const defaultWs = defaultWorkspaceForContext(taskContext);
  const futureRoots: Set<string>[] = Array.from({ length: n + 1 }, () => new Set());
  const futurePins: Set<string>[] = Array.from({ length: n + 1 }, () => new Set());
  const futureObsIds: Set<string>[] = Array.from({ length: n + 1 }, () => new Set());
  const futureGuardVars: Set<string>[] = Array.from({ length: n + 1 }, () => new Set());
  const futureUnlockedIds: Set<string>[] = Array.from({ length: n + 1 }, () => new Set());

  for (let i = n - 1; i >= 0; i -= 1) {
    const c = ordered[i]!;
    const roots = new Set(futureRoots[i + 1]!);
    roots.add(c.root_id);
    futureRoots[i] = roots;

    const pins = new Set(futurePins[i + 1]!);
    for (const iv of c.intervals) pins.add(versionedPinKey(iv, defaultWs));
    futurePins[i] = pins;

    const obsIds = new Set(futureObsIds[i + 1]!);
    for (const id of taskContext?.candidate_observation_ids?.get(c.candidate_id) ?? []) obsIds.add(id);
    futureObsIds[i] = obsIds;

    const unlocked = new Set(futureUnlockedIds[i + 1]!);
    for (const u of c.unlocked_component_ids) unlocked.add(u);
    futureUnlockedIds[i] = unlocked;
  }
  if (taskContext !== undefined) propagateTaskInteractions(ordered, taskContext, futurePins, futureObsIds, futureGuardVars, defaultWs);
  return { futureRoots, futurePins, futureObsIds, futureGuardVars, futureUnlockedIds };
}

function propagateTaskInteractions(
  ordered: readonly PackCandidatePassage[],
  taskContext: PackTaskContext,
  futurePins: readonly Set<string>[],
  futureObsIds: readonly Set<string>[],
  futureGuardVars: readonly Set<string>[],
  defaultWs: string
): void {
  const edges = [...(taskContext.equality_edges ?? []), ...(taskContext.difference_edges ?? [])];
  for (let i = ordered.length - 1; i >= 0; i -= 1) {
    const pins = futurePins[i]!;
    const obsIds = futureObsIds[i]!;
    const vars = futureGuardVars[i]!;
    let changed = true;
    while (changed) {
      changed = false;
      for (const obs of taskContext.observations) {
        const obsWs = obs.workspace_id || defaultWs;
        const obsPins = observationOperandSpans(obs).map((span) => versionedPinKey(span, obsWs));
        const obsVars = new Set<string>();
        if (typeof obs.subject_match !== "string") collectGuardVars(obs.subject_match.guard, obsVars);
        if (typeof obs.category_match !== "string") collectGuardVars(obs.category_match.guard, obsVars);
        collectGuardVars(obs.realization_guard, obsVars);
        if (obsIds.has(obs.observation_id) || obsPins.some((p) => pins.has(p)) || [...obsVars].some((v) => vars.has(v))) {
          if (!obsIds.has(obs.observation_id)) { obsIds.add(obs.observation_id); changed = true; }
          for (const p of obsPins) if (!pins.has(p)) { pins.add(p); changed = true; }
          for (const v of obsVars) if (!vars.has(v)) { vars.add(v); changed = true; }
        }
      }
      for (const edge of edges) {
        const edgePins = edge.supporting_spans.map((s) => versionedPinKey(s, defaultWs));
        const edgeVars = new Set<string>();
        collectGuardVars(edge.guard, edgeVars);
        if (obsIds.has(edge.left_observation_id) || obsIds.has(edge.right_observation_id) ||
          edgePins.some((p) => pins.has(p)) || [...edgeVars].some((v) => vars.has(v))) {
          if (!obsIds.has(edge.left_observation_id)) { obsIds.add(edge.left_observation_id); changed = true; }
          if (!obsIds.has(edge.right_observation_id)) { obsIds.add(edge.right_observation_id); changed = true; }
          for (const p of edgePins) if (!pins.has(p)) { pins.add(p); changed = true; }
          for (const v of edgeVars) if (!vars.has(v)) { vars.add(v); changed = true; }
        }
      }
      for (const gc of taskContext.guard_constraints ?? []) {
        const gcVars = new Set<string>();
        collectGuardVars(gc.expr, gcVars);
        const gcPins = gc.provenance.kind === "source_witness" ? gc.provenance.supporting_spans.map((s) => versionedPinKey(s, defaultWs)) : [];
        if (gcPins.some((p) => pins.has(p)) || [...gcVars].some((v) => vars.has(v))) {
          for (const p of gcPins) if (!pins.has(p)) { pins.add(p); changed = true; }
          for (const v of gcVars) if (!vars.has(v)) { vars.add(v); changed = true; }
        }
      }
    }
  }
}

function buildSharedGuardPart(
  current: readonly PackCandidatePassage[],
  merged: MergedVersionedIntervalMap,
  index: number,
  suffix: SuffixInteractionIndex,
  taskContext: PackTaskContext,
  defaultWs: string
): unknown {
  const fVars = suffix.futureGuardVars[index]!;
  const fObs = suffix.futureObsIds[index]!;
  const allowedIds = taskContext.candidate_observation_ids === undefined ? null
    : new Set(current.flatMap((c) => taskContext.candidate_observation_ids!.get(c.candidate_id) ?? []));
  const coveredObs = taskContext.observations.filter((o) =>
    (allowedIds === null || allowedIds.has(o.observation_id)) && isObservationPhysicallyCovered(o, merged, defaultWs)
  );
  const coveredObsIds = new Set(coveredObs.map((o) => o.observation_id));
  const constraints = (taskContext.guard_constraints ?? [])
    .filter((gc) => gc.provenance.kind === "source_witness" && gc.provenance.supporting_spans.every((s) => isSpanPhysicallyCovered(s, merged, defaultWs)))
    .filter((gc) => {
      if (fVars.size === 0) return true;
      const gv = new Set<string>();
      collectGuardVars(gc.expr, gv);
      return [...gv].some((v) => fVars.has(v));
    })
    .map((gc) => canonicalJson(gc.expr))
    .sort();
  const guardedObs = coveredObs
    .filter((o) => fObs.has(o.observation_id) || typeof o.subject_match !== "string" || typeof o.category_match !== "string" || o.realization_guard !== undefined)
    .map((o) => canonicalJson([
      o.observation_id, o.subject_match, o.category_match, o.realization_state, o.realization_guard ?? null, o.temporal_reading
    ]))
    .sort();
  const mapCoveredEdges = (edges: readonly NonNullable<PackTaskContext["equality_edges"]>[number][] | readonly NonNullable<PackTaskContext["difference_edges"]>[number][]): string[] =>
    edges
      .filter((e) => coveredObsIds.has(e.left_observation_id) && coveredObsIds.has(e.right_observation_id) &&
        e.supporting_spans.every((s) => isSpanPhysicallyCovered(s, merged, defaultWs)))
      .map((e) => canonicalJson([e.edge_id, e.left_observation_id, e.right_observation_id, e.epistemic_status, e.guard ?? null]))
      .sort();
  return [constraints, guardedObs, mapCoveredEdges(taskContext.equality_edges ?? []), mapCoveredEdges(taskContext.difference_edges ?? [])];
}

/** Builds shared-source signature (A ∩ J_+) and private interval+framing cost c(A_priv). */
export function buildSharedSignatureAndPrivCost(
  current: readonly PackCandidatePassage[],
  usedRoots: ReadonlySet<string>,
  index: number,
  suffix: SuffixInteractionIndex,
  taskContext: PackTaskContext | undefined
): Readonly<{ key: string; privCost: number }> {
  const defaultWs = defaultWorkspaceForContext(taskContext);
  const fPins = suffix.futurePins[index]!;
  const fRoots = suffix.futureRoots[index]!;
  const intervals = current.flatMap((c) => c.intervals);
  const merged = mergeVersionedPhysicalIntervals(intervals, defaultWs);
  const sharedIntervals: Array<readonly [string, readonly { start_byte: number; end_byte: number }[]]> = [];
  for (const [pKey, ranges] of [...merged.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (fPins.has(pKey)) sharedIntervals.push([pKey, ranges]);
  }
  // The pack byte budget preserves the raw interval pins even when the reducer infers a workspace.
  const costMerged = defaultWs === "" ? merged : mergeVersionedPhysicalIntervals(intervals);
  const sharedCostPins = new Set(intervals.filter((iv) => fPins.has(versionedPinKey(iv, defaultWs))).map((iv) => versionedPinKey(iv)));
  const sharedCostIntervals: typeof sharedIntervals = [];
  let privIntervalBytes = 0;
  for (const [pKey, ranges] of [...costMerged.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (sharedCostPins.has(pKey)) sharedCostIntervals.push([pKey, ranges]);
    else for (const r of ranges) privIntervalBytes += r.end_byte - r.start_byte;
  }
  const framing = current.reduce((s, c) => s + (c.framing_bytes ?? 0), 0);
  const sharedRoots = [...usedRoots].filter((r) => fRoots.has(r)).sort();
  let sharedAllowed: readonly string[] | null = null;
  let sharedGuardPart: unknown = null;
  let latestTs: string | null = null;
  if (taskContext !== undefined) {
    if (taskContext.candidate_observation_ids !== undefined) {
      const fObs = suffix.futureObsIds[index]!;
      const allowed = new Set(current.flatMap((c) => taskContext.candidate_observation_ids!.get(c.candidate_id) ?? []));
      sharedAllowed = [...allowed].filter((id) => fObs.has(id)).sort();
    }
    sharedGuardPart = buildSharedGuardPart(current, merged, index, suffix, taskContext, defaultWs);
    if (taskContext.contract.objective.kind === "latest" && taskContext.scope_certificate?.status === "exhausted_under_contract") {
      latestTs = computeMaxCoveredOrderKey(taskContext, merged, defaultWs);
    }
  }
  let sharedUnlocked: readonly string[] | null = null;
  if (taskContext === undefined) {
    const fUnlocked = suffix.futureUnlockedIds[index]!;
    sharedUnlocked = [...new Set(current.flatMap((c) => c.unlocked_component_ids))].filter((id) => fUnlocked.has(id)).sort();
  }
  return {
    key: canonicalJson([index, sharedRoots, sharedIntervals, sharedCostIntervals, sharedAllowed, sharedGuardPart, latestTs, sharedUnlocked]),
    privCost: privIntervalBytes + framing
  };
}

function computeMaxCoveredOrderKey(
  taskContext: PackTaskContext,
  merged: MergedVersionedIntervalMap,
  defaultWs: string
): string | null {
  const asOf = taskContext.contract.objective.as_of_iso;
  const asOfKey = asOf === undefined ? undefined : observationInstantOrderKey(asOf);
  let maxKey: string | null = null;
  for (const obs of taskContext.observations) {
    if (!isObservationPhysicallyCovered(obs, merged, defaultWs)) continue;
    const rawTs = resolveEffectiveObservationInstant(obs);
    if (rawTs === undefined) continue;
    const orderKey = observationInstantOrderKey(rawTs);
    if (orderKey === undefined) continue;
    if (asOfKey !== undefined && orderKey > asOfKey) continue;
    if (maxKey === null || orderKey > maxKey) maxKey = orderKey;
  }
  return maxKey;
}

/** Checks that private task evidence remains independent of identical suffixes. */
export function allowsSharedDominance(taskContext: PackTaskContext | undefined): boolean {
  if (taskContext === undefined) return true;
  // Contraction, world elimination, scope closure, identity_sort edges, premise goals, supersession and latest ties can change private evidence value.
  return taskContext.contract.objective.kind !== "latest" &&
    (taskContext.contract.premise_goals?.length ?? 0) === 0 &&
    taskContext.contract.identity_sort === undefined &&
    taskContext.scope_certificate?.status !== "exhausted_under_contract" &&
    (taskContext.equality_edges?.length ?? 0) === 0 &&
    (taskContext.difference_edges?.length ?? 0) === 0 &&
    (taskContext.guard_constraints?.length ?? 0) === 0 &&
    !taskContext.observations.some((o) => o.supersedes_observation_id !== undefined) &&
    collectEvidenceGuards(taskContext.observations, []).length === 0 &&
    (taskContext.candidate_observation_ids === undefined || defaultWorkspaceForContext(taskContext) !== "");
}

/** Checks Theorem 3(1) dominance A1 >= A2 within the same (index, sharedSig) bucket. */
export function isDominatedByBucket(
  bucket: readonly DominanceEntry[],
  candScore: PackScore,
  candPrivCost: number,
  taskContext: PackTaskContext | undefined
): boolean {
  for (const prev of bucket) {
    const a1 = prev.score;
    const a2 = candScore;
    if (scalarUtility(a1, taskContext) < scalarUtility(a2, taskContext)) continue;
    if (prev.privCost > candPrivCost || a1.slot_count > a2.slot_count) continue;
    if (a1.access_position_sum > a2.access_position_sum) continue;
    if (a1.covered_obligations.length < a2.covered_obligations.length) continue;
    const obSet = new Set(a1.covered_obligations);
    if (!a2.covered_obligations.every((ob) => obSet.has(ob))) continue;

    if (taskContext === undefined) {
      if (a1.unlocked_component_count === 0 && a1.obligation_count === 0 && a1.slot_count !== a2.slot_count) continue;
      return true;
    }
    if (a1.endpoint_evidence_tier < a2.endpoint_evidence_tier ||
      a1.endpoint_temporal_witness_count < a2.endpoint_temporal_witness_count ||
      a1.joined_binding_count < a2.joined_binding_count || a1.endpoint_delta_resolved < a2.endpoint_delta_resolved ||
      a1.witnessed_goal_count < a2.witnessed_goal_count || a1.latest_order_key < a2.latest_order_key) continue;
    if (a1.scope_closed !== a2.scope_closed || (a2.certified_complete && !a1.certified_complete) || a1.latest_support < a2.latest_support) continue;
    if (a1.residual_count > a2.residual_count || a1.temporal_grounded_count < a2.temporal_grounded_count) continue;
    if (a1.scope_closed ? a1.ambiguity_width > a2.ambiguity_width : a1.max_distinct < a2.max_distinct) continue;
    if (a1.has_tentative_conflict && !a2.has_tentative_conflict) continue;
    if (a1.retention_priority_sum < a2.retention_priority_sum) continue;
    if (a1.min_distinct === 0 && a1.obligation_count === 0 && a1.slot_count !== a2.slot_count) continue;
    return true;
  }
  return false;
}

/** Computes admissible scalar upper bound and whether the subtree can beat `best`. */
export function evaluateSubtreeBound(params: Readonly<{
  current: readonly PackCandidatePassage[];
  currentScore: PackScore | null;
  currentBytes: number;
  ordered: readonly PackCandidatePassage[];
  startIndex: number;
  maxSlots: number;
  best: PackScore | null;
  taskContext: PackTaskContext | undefined;
  potentialByCandidate: ReadonlyMap<string, number>;
}>): Readonly<{ scalarUb: number; canBeat: boolean }> {
  const { current, currentScore, currentBytes, ordered, startIndex, maxSlots, best, taskContext, potentialByCandidate } = params;
  const remainingSlots = maxSlots - current.length;
  const remaining = ordered.slice(startIndex);
  if (remainingSlots <= 0 || remaining.length === 0) {
    const scalarUb = currentScore === null ? 0 : scalarUtility(currentScore, taskContext);
    return { scalarUb, canBeat: false };
  }
  if (taskContext === undefined) {
    const topGains = remaining.map((c) => potentialByCandidate.get(c.candidate_id) ?? 0).sort((a, b) => b - a);
    const maxUnlocked = (currentScore === null ? 0 : currentScore.unlocked_component_count) +
      topGains.slice(0, remainingSlots).reduce((s, v) => s + v, 0);
    if (best === null) return { scalarUb: maxUnlocked, canBeat: true };
    const unionObs = new Set(current.flatMap((c) => c.obligation_ids));
    remaining.forEach((c) => c.obligation_ids.forEach((ob) => unionObs.add(ob)));
    const canBeat = maxUnlocked > best.unlocked_component_count ||
      (maxUnlocked === best.unlocked_component_count && unionObs.size >= best.obligation_count);
    return { scalarUb: maxUnlocked, canBeat };
  }
  const defaultWs = defaultWorkspaceForContext(taskContext);
  const coverableQualifyingObs = collectCoverableMentionObservations([...current, ...remaining], taskContext, defaultWs);
  const maxPossibleMax = coverableQualifyingObs.length;
  // Bound chromatic min_distinct using both contract.identity_sort and explicit difference_edges.
  const maxPossibleMin = Math.min(
    maxPossibleMax,
    upperBoundDistinctWithIdentitySort(
      taskContext.contract.identity_sort,
      coverableQualifyingObs,
      taskContext.difference_edges?.length ?? 0
    )
  );
  const scalarUb = taskContext.contract.objective.kind === "at_least_k"
    ? Math.min(maxPossibleMin, taskContext.contract.objective.threshold_k)
    : maxPossibleMin;
  if (best === null) return { scalarUb, canBeat: true };
  const unionObs = new Set(current.flatMap((c) => c.obligation_ids));
  remaining.forEach((c) => c.obligation_ids.forEach((ob) => unionObs.add(ob)));
  const minExtBytes = current.length > 0 ? currentBytes : Math.min(...remaining.map((c) => candidateUnionBytes(c, defaultWs)));
  const minExtAccess = current.length > 0 ? current.reduce((s, c) => s + c.access_position, 0) : Math.min(...remaining.map((c) => c.access_position));
  const maxOrderKey = maxCoverableOrderKey(coverableQualifyingObs, taskContext);
  const maxRetention = maxCoverableRetentionPriority(current, remaining, remainingSlots, taskContext.root_retention_priority);
  const usedRoots = new Set(current.map((c) => c.root_id));
  const maxPossibleSlots = current.length + Math.min(remainingSlots, new Set(remaining.flatMap((c) => (usedRoots.has(c.root_id) ? [] : [c.root_id]))).size);
  return { scalarUb, canBeat: canReachBetterScore(taskContext, best, scalarUb, maxPossibleMax, unionObs.size, minExtBytes, minExtAccess, maxOrderKey, maxRetention, maxPossibleSlots, coverableQualifyingObs) };
}

function maxCoverableRetentionPriority(
  current: readonly PackCandidatePassage[], remaining: readonly PackCandidatePassage[],
  remainingSlots: number, priorityByRoot: ReadonlyMap<string, number> | undefined
): number {
  if (priorityByRoot === undefined || priorityByRoot.size === 0) return 0;
  const used = new Set<string>(), extra = new Map<string, number>();
  let total = 0;
  for (const c of current) if (!used.has(c.root_id)) { used.add(c.root_id); total += priorityByRoot.get(c.root_id) ?? 0; }
  for (const c of remaining) if (!used.has(c.root_id) && !extra.has(c.root_id)) {
    const p = priorityByRoot.get(c.root_id) ?? 0;
    if (p > 0) extra.set(c.root_id, p);
  }
  for (const p of [...extra.values()].sort((a, b) => b - a).slice(0, remainingSlots)) total += p;
  return total;
}

function maxCoverableOrderKey(observations: PackTaskContext["observations"], taskContext: PackTaskContext): string {
  const asOf = taskContext.contract.objective.as_of_iso;
  const asOfKey = asOf === undefined ? undefined : observationInstantOrderKey(asOf);
  let maxKey = "";
  for (const obs of observations) {
    const ts = resolveEffectiveObservationInstant(obs);
    if (ts === undefined) continue;
    const key = observationInstantOrderKey(ts);
    if (key !== undefined && (asOfKey === undefined || key <= asOfKey) && key > maxKey) maxKey = key;
  }
  return maxKey;
}

function checkPremiseGoalUpperBound(
  taskContext: PackTaskContext, best: PackScore, coverableObs: PackTaskContext["observations"]
): "beat" | "prune" | "tie" {
  const goals = taskContext.contract.premise_goals ?? [];
  if (goals.length === 0) return "tie";
  if ((taskContext.equality_edges?.length ?? 0) > 0) return "beat";
  const explicitEndpoints = hasExplicitEndpointOrder(goals);
  const endpoints = selectEndpointGoals(goals);
  const hasResolvedTemporal = (obs: PackTaskContext["observations"][number]) =>
    obs.temporal_reading.kind === "interval" || obs.effective_at_iso !== undefined;
  if (explicitEndpoints) {
    const anchorsGoal = (obs: PackTaskContext["observations"][number], goal: NonNullable<typeof endpoints>[number]) =>
      hasResolvedTemporal(obs) && evaluatePremiseGoalRow(obs, goal, goals).status !== "unwitnessed";
    const maxReachableTier: 0 | 2 = endpoints !== null &&
      coverableObs.some((obs) => anchorsGoal(obs, endpoints[0])) &&
      coverableObs.some((obs) => anchorsGoal(obs, endpoints[1])) ? 2 : 0;
    if (maxReachableTier < best.endpoint_evidence_tier) return "prune";
    if (maxReachableTier > best.endpoint_evidence_tier || maxReachableTier === 2) return "beat";
  }
  const reachableGoalIds = new Set<string>();
  for (const goal of goals) {
    if (coverableObs.some((obs) => evaluatePremiseGoalRow(obs, goal, goals).status !== "unwitnessed")) reachableGoalIds.add(goal.goal_id);
  }
  const canJoin = goals.some((g, i) => reachableGoalIds.has(g.goal_id) && (g.join_vars?.length ?? 0) > 0 &&
    goals.some((g2, j) => j !== i && reachableGoalIds.has(g2.goal_id) && (g2.join_vars ?? []).some((v) => (g.join_vars ?? []).includes(v))));
  if (canJoin) return "beat";
  if (best.joined_binding_count > 0) return "prune";
  if (!explicitEndpoints) {
    const canResolveDelta: 0 | 1 = endpoints !== null && reachableGoalIds.has(endpoints[0].goal_id) && reachableGoalIds.has(endpoints[1].goal_id) ? 1 : 0;
    if (canResolveDelta !== best.endpoint_delta_resolved) return canResolveDelta > best.endpoint_delta_resolved ? "beat" : "prune";
  }
  if (reachableGoalIds.size !== best.witnessed_goal_count) return reachableGoalIds.size > best.witnessed_goal_count ? "beat" : "prune";
  if (explicitEndpoints) {
    const endpointGoals = goals.filter((g) => g.endpoint_order === 0 || g.endpoint_order === 1);
    const maxTemporalWitnesses = coverableObs.filter((obs) =>
      hasResolvedTemporal(obs) && endpointGoals.some((g) => evaluatePremiseGoalRow(obs, g, goals).status !== "unwitnessed")
    ).length;
    if (maxTemporalWitnesses !== best.endpoint_temporal_witness_count) {
      return maxTemporalWitnesses > best.endpoint_temporal_witness_count ? "beat" : "prune";
    }
  }
  return "tie";
}

function candidateUnionBytes(candidate: PackCandidatePassage, defaultWs: string): number {
  let bytes = candidate.framing_bytes ?? 0;
  for (const ranges of mergeVersionedPhysicalIntervals(candidate.intervals, defaultWs).values()) {
    for (const r of ranges) bytes += r.end_byte - r.start_byte;
  }
  return bytes;
}

function collectCoverableMentionObservations(
  reachable: readonly PackCandidatePassage[], taskContext: PackTaskContext, defaultWs: string
) {
  const intervals = reachable.flatMap((c) => c.intervals);
  const merged = mergeVersionedPhysicalIntervals(intervals, defaultWs);
  // Nominations can narrow a multi-workspace context and change the reducer's default for unpinned intervals.
  const mayNarrowWorkspace = defaultWs === "" && taskContext.candidate_observation_ids !== undefined &&
    intervals.some((iv) => iv.workspace_id === undefined);
  const allowedIds = taskContext.candidate_observation_ids === undefined ? null
    : new Set(reachable.flatMap((c) => taskContext.candidate_observation_ids!.get(c.candidate_id) ?? []));
  const coverableObs = taskContext.observations.filter((o) =>
    o.observation_kind === "instance_mention" && (allowedIds === null || allowedIds.has(o.observation_id)) &&
    (mayNarrowWorkspace || isObservationPhysicallyCovered(o, merged, defaultWs))
  );
  const coverableIds = new Set(coverableObs.map((o) => o.observation_id));
  const equalityEndpoints = new Set<string>();
  for (const edge of taskContext.equality_edges ?? []) {
    if (!coverableIds.has(edge.left_observation_id) || !coverableIds.has(edge.right_observation_id)) continue;
    if (!mayNarrowWorkspace && !edge.supporting_spans.every((s) => isSpanPhysicallyCovered(s, merged, defaultWs))) continue;
    equalityEndpoints.add(edge.left_observation_id);
    equalityEndpoints.add(edge.right_observation_id);
  }
  // Equality can combine realization and time from separately disqualified mentions.
  return coverableObs.filter((o) => equalityEndpoints.has(o.observation_id) || canIndependentlyQualify(o, taskContext.contract));
}

function canReachBetterScore(
  taskContext: PackTaskContext, best: PackScore, scalarUb: number, maxPossibleMax: number,
  maxObligations: number, minExtBytes: number, minExtAccess: number, maxOrderKey: string,
  maxRetention: number, maxPossibleSlots: number, coverableObs: PackTaskContext["observations"]
): boolean {
  const premiseCheck = checkPremiseGoalUpperBound(taskContext, best, coverableObs);
  if (premiseCheck !== "tie") return premiseCheck === "beat";
  const bestUtility = scalarUtility(best, taskContext);
  if (scalarUb !== bestUtility) return scalarUb > bestUtility;
  const objective = taskContext.contract.objective;
  const closurePossible = taskContext.scope_certificate?.status === "exhausted_under_contract";
  if (!best.certified_complete && (closurePossible ||
    (objective.kind === "at_least_k" && scalarUb === objective.threshold_k))) return true;
  if (objective.kind === "at_least_k") {
    if (bestUtility < objective.threshold_k && !best.scope_closed) {
      if (closurePossible) return true;
      const maxUpper = Math.min(maxPossibleMax, objective.threshold_k);
      const bestUpper = Math.min(best.max_distinct, objective.threshold_k);
      if (maxUpper !== bestUpper) return maxUpper > bestUpper;
    }
  } else {
    if (objective.kind === "latest" && best.latest_support === 0 && bestUtility > 0) return true;
    if (!best.scope_closed) {
      if (closurePossible) return true;
      if (maxPossibleMax !== best.max_distinct) return maxPossibleMax > best.max_distinct;
      if (maxPossibleMax > 0 || best.residual_count > 1) return true;
    } else if (best.ambiguity_width > 0 || best.residual_count > 0 || maxPossibleMax > best.temporal_grounded_count) {
      return true;
    }
  }
  if (maxObligations !== best.obligation_count) return maxObligations > best.obligation_count;
  if (bestUtility === 0 && best.obligation_count === 0 && best.residual_count > 0) return true;
  if (maxOrderKey !== best.latest_order_key) return maxOrderKey > best.latest_order_key;
  if (maxRetention !== best.retention_priority_sum) return maxRetention > best.retention_priority_sum;
  if (bestUtility === 0 && best.obligation_count === 0 && maxPossibleSlots !== best.slot_count) return maxPossibleSlots > best.slot_count;
  return minExtAccess < best.access_position_sum || (minExtAccess === best.access_position_sum && minExtBytes < best.interval_union_bytes);
}
