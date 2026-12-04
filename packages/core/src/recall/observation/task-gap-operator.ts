import {
  GapLegalActionSchema, QuestionTimeIntervalSchema, TaskContractSchema, TaskExecutionStatusSchema, TaskObservationGapSchema,
  canonicalJson, normalizeObservationInstantToUtc,
  type GapLegalAction, type GroundedEqualityEdge, type GroundedObservation, type MissingDistinction,
  type ObservationReadTarget, type PhysicalByteInterval, type QuestionTimePreference,
  type SemanticStatus, type SourceExposureDescriptor, type SourceSemanticResourceLedger, type TaskContract,
  type TaskEvidenceReduction, type TaskExecutionStatus, type TaskExecutionStopReason, type TaskObservationGap,
  type TaskObservationSession, type TaskTemporalRequirement
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import { evaluateTemporalReading } from "./mention-component-contraction.js";
import { inferDefaultWorkspaceId, mergePhysicalCoverage, mergeVersionedPhysicalIntervals, versionedPinKey, type MergedVersionedIntervalMap } from "./physical-interval-coverage.js";
import { OBSERVATION_READ_PAGE_BYTES, quoteObservationAction, type ActionCostQuote, type ActionCostQuoteProvider } from "./task-action-cost-quote.js";
import { navigationActionIdentity, navigationSettlement } from "./task-navigation-settlement.js";
import { scoreOperandActions, UNREAD_DISAGREEMENT, type ObservationOpportunity } from "./task-operand-actions.js";
import { assertFiniteNonNegative, checkObservationReservation, createTaskObservationSession } from "./task-observation-session.js";

import {
  buildCorpusTokenStats, buildExposedSlotKeySet, buildUnreadTarget, byteWindowAdjacency, computeActionKey,
  exposureHasInterrogativePrompt, isDirectoryOpeningExposed, isDistinctiveInCorpus, resolveDirectorySlotIdentity,
  scoreQueryMatch, selectRoutableActions, tokenizeNeutral, tokensMorphologicallyClose,
  type BridgeRecallHint, type CorpusTokenStats, type DirectoryClueLike, type RouteCtx, type UnaddressableClue, type UnreadSpanLike
} from "./task-gap-routing.js";

export {
  advanceTaskObservationSession, buildExhaustedScopeCertificate, checkObservationReservation, createTaskObservationSession,
  thresholdCountingStateCount, type TaskObservationSessionInput, type TaskObservationSessionStep
} from "./task-observation-session.js";
export { computeActionKey, type BridgeRecallHint };

const HAN_RE = /\p{Script=Han}/u;
const isPrimaryDistinction = (d: MissingDistinction): boolean =>
  d === "temporal_qualification" || d === "holder_attribution" || d === "category_qualification" || d === "realization_state";

export type DirectoryClueEntry = DirectoryClueLike;
export type UnreadSpanHint = UnreadSpanLike;
export type PlanTaskObservationsInput = Readonly<{
  contract: TaskContract; reduction: TaskEvidenceReduction; observations: readonly GroundedObservation[];
  exposures: readonly SourceExposureDescriptor[]; unread_spans?: readonly UnreadSpanHint[];
  caller_coverage?: readonly PhysicalByteInterval[];
  directory_entries?: readonly DirectoryClueEntry[]; session?: TaskObservationSession;
  action_cost_estimate?: number; action_cost_quotes?: ActionCostQuoteProvider; meter?: SourceSemanticResourceLedger;
  equality_edges?: readonly GroundedEqualityEdge[];
  bridge_hints?: readonly BridgeRecallHint[];
  question_time?: QuestionTimePreference;
  acquired_roots?: ReadonlySet<string>;
}>;
export type TaskObservationPlan = Readonly<{
  semantic_status: SemanticStatus; execution_status: TaskExecutionStatus;
  execution_stop_reason: TaskExecutionStopReason | null;
  gaps: readonly TaskObservationGap[];
  actionCostQuotes?: ReadonlyMap<string, ActionCostQuote>;
  unaddressable_clues: readonly Extract<ObservationReadTarget, { kind: "unaddressable_clue" }>[];
  residual_horizon: Readonly<{
    remaining_budget: number; remaining_steps: number;
    settled_action_keys: readonly string[]; failed_action_keys: readonly string[];
  }>;
}>;

type ResidualItem = Readonly<{ obs: GroundedObservation; cited: readonly string[]; distinction: MissingDistinction; disagreement: readonly [string, string] }>;
type NavigationMatch = Readonly<{ action: GapLegalAction; incidence: number; tieScore: number }>;
type PlannedResidual = Readonly<{ item: ResidualItem; action: GapLegalAction }>;

export type RoutableDirectoryClue = Readonly<{
  entry: DirectoryClueEntry; workspace_id: string; delivery_id: string;
  matched_tokens: readonly string[]; score: number; has_distinctive: boolean;
  matched_via_hint?: boolean; matched_via_temporal?: boolean;
}>;

function evaluateDirectoryTemporalMatch(
  recordedAt: string,
  requirement: TaskTemporalRequirement
): "within_window" | "ambiguous_overlap" | "outside_window" | "undated" {
  if (requirement.kind !== "within_window") return "undated";
  const utc = normalizeObservationInstantToUtc(recordedAt);
  if (utc !== undefined) {
    return evaluateTemporalReading({ kind: "interval", start_iso: utc, end_iso: utc }, requirement);
  }
  if (QuestionTimeIntervalSchema.safeParse({ start: recordedAt, end: recordedAt }).success) {
    return evaluateTemporalReading({
      kind: "interval", start_iso: `${recordedAt}T00:00:00.000Z`, end_iso: `${recordedAt}T23:59:59.999Z`
    }, requirement);
  }
  return "undated";
}

/** Single authoritative discovery helper shared by reducer and planner for unopened matching directory clues. */
export function findUnopenedMatchingDirectoryClues(
  contract: TaskContract, exposures: readonly SourceExposureDescriptor[], directoryEntries: readonly DirectoryClueEntry[],
  defaultWorkspaceId = "", bridgeHints?: readonly BridgeRecallHint[], questionTime?: QuestionTimePreference,
  coverage?: MergedVersionedIntervalMap
): Readonly<{
  routable: readonly RoutableDirectoryClue[];
  unaddressable: readonly UnaddressableClue[];
}> {
  const hasTemporalWindow = contract.temporal_requirement.kind === "within_window";
  const hintQuery = hintDirectoryTokens(bridgeHints);
  const rawQuery = directoryQueryTokens(contract, bridgeHints);
  if (directoryEntries.length === 0 || (rawQuery.length === 0 && !hasTemporalWindow && questionTime === undefined)) return { routable: [], unaddressable: [] };
  const effWs = defaultWorkspaceId || inferDefaultWorkspaceId([], exposures);
  const stats = buildCorpusTokenStats(exposures, directoryEntries), exposedSlots = buildExposedSlotKeySet(exposures, effWs);
  const exposureWorkspaces = [...new Set(exposures.map((e) => e.workspace_id ?? effWs).filter((w): w is string => typeof w === "string" && w.length > 0))];
  const openingCoverage = coverage ?? mergeVersionedPhysicalIntervals(exposures, effWs);
  const scored: Array<RoutableDirectoryClue & { index: number }> = [];
  const unaddressable: UnaddressableClue[] = [];
  directoryEntries.forEach((entry, index) => {
    const entryTokens = new Set(entry.tokens ?? tokenizeNeutral(`${entry.line} ${entry.opening_quote ?? ""}`));
    const m = rawQuery.length > 0 ? scoreQueryMatch(entryTokens, rawQuery, stats) : { matched: [], score: 0, hasDistinctive: false };
    const hintMatch = hintQuery.length > 0 ? scoreQueryMatch(entryTokens, hintQuery, stats) : undefined;
    const temporalStatus = hasTemporalWindow && entry.recorded_at !== undefined
      ? evaluateDirectoryTemporalMatch(entry.recorded_at, contract.temporal_requirement)
      : "undated";
    const day = entry.recorded_at === undefined ? undefined
      : normalizeObservationInstantToUtc(entry.recorded_at)?.slice(0, 10) ?? entry.recorded_at;
    const recordingHit = day !== undefined && questionTime?.intervals.some((iv) => iv.start <= day && day <= iv.end) === true;
    const temporalHit = recordingHit || temporalStatus === "within_window" || temporalStatus === "ambiguous_overlap";
    if (m.matched.length === 0 && !temporalHit) return;
    const resolved = resolveDirectorySlotIdentity(entry, exposureWorkspaces);
    if ("reason" in resolved) { unaddressable.push(resolved); return; }
    if (exposedSlots.has(canonicalJson([resolved.workspace_id, resolved.delivery_id, entry.label])) ||
      isDirectoryOpeningExposed(entry, openingCoverage, effWs)) return;
    const matchedTokens = temporalHit
      ? [...new Set([...m.matched, entry.recorded_at!])].slice(0, 64)
      : m.matched;
    const temporalBonus = recordingHit || temporalStatus === "within_window" ? 2 : temporalStatus === "ambiguous_overlap" ? 1 : 0;
    const matchedViaHint = hintMatch !== undefined && hintMatch.matched.length > 0 && hintMatch.hasDistinctive;
    scored.push({
      entry, workspace_id: resolved.workspace_id, delivery_id: resolved.delivery_id,
      matched_tokens: matchedTokens, score: m.score + temporalBonus,
      has_distinctive: m.hasDistinctive || temporalHit,
      ...(matchedViaHint ? { matched_via_hint: true } : {}),
      ...(temporalHit ? { matched_via_temporal: true } : {}),
      index
    });
  });
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return {
    routable: scored.map(({ index: _index, ...clue }) => clue),
    unaddressable
  };
}

/** Single observation planner: preserves semantic_status verbatim and emits competing local + bridge actions. */
export function planTaskObservations(input: PlanTaskObservationsInput): TaskObservationPlan {
  const contract = TaskContractSchema.parse(input.contract);
  const { reduction } = input;
  if (reduction.task_revision !== contract.task_revision) throw new CoreError("VALIDATION", "reduction.task_revision does not match contract.task_revision");
  const actionCost = input.action_cost_estimate ?? 1;
  assertFiniteNonNegative(actionCost, "action_cost_estimate");
  const session = input.session ?? createTaskObservationSession({ total_budget: 1_000_000, max_steps: 64 });
  const callerCoverageCount = input.caller_coverage?.length ?? 0;
  input.meter?.charge(input.observations.length + (input.directory_entries?.length ?? 0) + callerCoverageCount + 1,
    256 + callerCoverageCount * 96, "task observation planning");
  const unaddressableClues: UnaddressableClue[] = [];
  const quotes = new Map<string, ActionCostQuote>();
  const gaps = reduction.semantic_status === "partial_with_bounds" ? planUnsettledActions(input, contract, session, quotes, unaddressableClues) : [];
  const minRequiredReserve = gaps.length > 0
    ? Math.min(...gaps.map((g) => quotes.get(g.action_key)!.enforceable_execution_prefix))
    : 1;
  const unresolved = reduction.semantic_status !== "certified_complete" && (
    reduction.conflicts.length > 0 || reduction.scope_status === "open" || reduction.operand_gaps.length > 0 || gaps.length > 0);
  const status = TaskExecutionStatusSchema.parse(resolveExecutionStatus(session, gaps, minRequiredReserve, unresolved));
  const stopReason = status === "action_available" ? null : status !== "action_exhausted" ? status
    : !unresolved ? "no_unresolved_gaps"
      : session.settled_action_keys.length === 0 && (session.attempted_action_keys?.length ?? 0) === 0
        ? "no_distinguishing_actions" : "action_exhausted";
  return {
    semantic_status: reduction.semantic_status, execution_status: status, execution_stop_reason: stopReason, gaps,
    ...(quotes.size === 0 ? {} : { actionCostQuotes: quotes }),
    unaddressable_clues: dedupeUnaddressable(unaddressableClues),
    residual_horizon: { remaining_budget: session.remaining_budget, remaining_steps: session.remaining_steps,
      settled_action_keys: session.settled_action_keys, failed_action_keys: session.failed_action_keys }
  };
}

function planUnsettledActions(
  input: PlanTaskObservationsInput, contract: TaskContract, session: TaskObservationSession,
  quotes: Map<string, ActionCostQuote>, unaddressableClues: UnaddressableClue[]
): readonly TaskObservationGap[] {
  const queryTokens = [...new Set((contract.query_tokens ?? []).flatMap(tokenizeNeutral))];
  const directoryEntries = input.directory_entries ?? [];
  const stats = buildCorpusTokenStats(input.exposures, directoryEntries);
  const defaultWs = inferDefaultWorkspaceId(
    input.observations, [...input.exposures, ...(contract.declared_scope.authorized_inventory_pins ?? [])]
  );
  const exposuresByPin = groupBy(input.exposures, (e) => versionedPinKey(e, defaultWs));
  const exposureWorkspaces = [...new Set([
    ...input.exposures.map((e) => e.workspace_id ?? defaultWs),
    ...(defaultWs ? [defaultWs] : [])
  ].filter((w): w is string => typeof w === "string" && w.length > 0))];
  const actionIdentity = navigationActionIdentity(directoryEntries, exposureWorkspaces);
  const incumbentCoverage = mergeVersionedPhysicalIntervals(input.exposures, defaultWs);
  const route: RouteCtx = {
    queryTokens, unreadByRoot: groupBy(input.unread_spans ?? [], (u) => u.root_id),
    exposuresByPin, exposedSlots: buildExposedSlotKeySet(input.exposures, defaultWs),
    exposureWorkspaces,
    directoryEntries, isSettled: navigationSettlement(session, actionIdentity), actionIdentity,
    unaddressableClues, stats, defaultWorkspaceId: defaultWs, incumbentCoverage,
    discoveryCoverage: mergePhysicalCoverage(incumbentCoverage, input.caller_coverage)
  };
  const residual = collectResidualObservationGaps(input, stats, queryTokens);
  const operands = scoreOperandActions({ contract, reduction: input.reduction, route, observations: input.observations,
    consecutiveLocalSteps: session.consecutive_local_steps ?? 0,
    hints: input.bridge_hints });
  const residualOps = scoreResidualActions(route, residual, operands.hasTargetedProbe);
  const specific = [...residualOps, ...operands.opportunities];
  const navigation = collectScoredUnreadAndDirectoryGaps(input, contract, route, operands.hasTargetedProbe)
    .map(({ action, incidence, tieScore }) => ({
      action, incidence, tieScore, obligation: "unread_navigation", cited: [],
      distinction: "unread_span" as const, disagreement: UNREAD_DISAGREEMENT
    }));
  const context = {
    coverage: route.discoveryCoverage,
    directoryEntries, rankingScale: input.action_cost_estimate, overrides: input.action_cost_quotes
  };
  return rankObservationActions(contract.task_revision, [...specific, ...navigation], route, (action) => {
    const quote = quoteObservationAction(action, context);
    quotes.set(computeActionKey(action), quote);
    return quote;
  });
}

function hintDirectoryTokens(bridgeHints?: readonly BridgeRecallHint[]): string[] {
  if (bridgeHints === undefined || bridgeHints.length === 0) return [];
  return [...new Set(
    bridgeHints.slice(0, 8).flatMap((hint) => [...hint.bridge_tokens.slice(0, 16), hint.query_hint]).flatMap(tokenizeNeutral)
  )].slice(0, 64);
}

function directoryQueryTokens(contract: TaskContract, bridgeHints?: readonly BridgeRecallHint[]): string[] {
  return [...new Set([
    ...(contract.query_tokens ?? []),
    ...(contract.premise_goals ?? []).flatMap((goal) => goal.focus_tokens ?? []),
    ...hintDirectoryTokens(bridgeHints)
  ].flatMap(tokenizeNeutral))].slice(0, 256);
}

function scoreResidualActions(
  route: RouteCtx, residual: ReturnType<typeof collectResidualObservationGaps>, hasTargetedProbe: boolean
): ObservationOpportunity[] {
  const result: ObservationOpportunity[] = [];
  for (const { items, local, bridge, weight } of [
    { items: residual.primConfirmed, local: 1, bridge: 0.81, weight: 1 },
    { items: residual.primUnconfirmed, local: 0.78, bridge: 0.7, weight: 1 },
    { items: residual.secondary, local: 0.5, bridge: 0.4, weight: 0.25 / Math.max(1, residual.secondary.length) }
  ]) {
    const actions = resolveResidualGaps(route, items);
    for (const [incidence, selected] of [[local, actions.local], [bridge, actions.bridge]] as const) {
      for (const { item, action } of selected) {
        const { obs } = item;
        const cappedIncidence = action.kind === "open_directory_entry" && hasTargetedProbe ? Math.min(incidence, 0.8) : incidence;
        const obligation = action.kind === "open_at" || action.kind === "adjacent_turns"
          ? canonicalJson(["carrier_residual", obs.workspace_id, obs.root_id, obs.source_version, obs.content_digest])
          : action.kind === "open_directory_entry"
            ? canonicalJson(["dir_residual", action.target])
            : canonicalJson(["obs_residual", obs.observation_id]);
        result.push({ obligation, action, cited: item.cited, distinction: item.distinction, disagreement: item.disagreement, incidence: cappedIncidence, weight });
      }
    }
  }
  return result;
}

type RankedAction = { best: ObservationOpportunity; terms: Map<string, number>; cited: Set<string>; tieScore: number };

function rankObservationActions(
  taskRevision: string, opportunities: readonly ObservationOpportunity[], route: RouteCtx,
  quoteAction: (action: GapLegalAction) => ActionCostQuote
): readonly TaskObservationGap[] {
  const byAction = new Map<string, RankedAction>();
  for (const item of opportunities) {
    if (route.isSettled(item.action)) continue;
    const key = route.actionIdentity(item.action);
    const score = item.incidence * (item.weight ?? 1);
    const group: RankedAction = byAction.get(key) ?? { best: item, terms: new Map(), cited: new Set(), tieScore: 0 };
    group.terms.set(item.obligation, Math.max(group.terms.get(item.obligation) ?? 0, score));
    for (const cited of item.cited) group.cited.add(cited);
    if (score > group.best.incidence * (group.best.weight ?? 1)) group.best = item;
    group.tieScore = Math.max(group.tieScore, item.tieScore ?? 0);
    byAction.set(key, group);
  }
  const score = (group: RankedAction): number => {
    const navFloor = group.terms.get("unread_navigation") ?? 0;
    const specificSum = [...group.terms.entries()]
      .filter(([key]) => key !== "unread_navigation")
      .reduce((sum, [, value]) => sum + value, 0);
    return Math.max(navFloor, specificSum) / Math.max(1e-6, quoteAction(group.best.action).ranking_estimate);
  };
  return [...byAction.values()].map((group) => ({ group, score: score(group) }))
    .sort((a, b) => b.score - a.score || b.group.tieScore - a.group.tieScore)
    .map(({ group: { best, cited } }) => {
      const actionKey = computeActionKey(best.action);
      return TaskObservationGapSchema.parse({
        gap_id: canonicalJson([taskRevision, best.distinction, actionKey]), action_key: actionKey, task_revision: taskRevision,
        cited_observation_ids: [...cited], disagreement: [...best.disagreement],
        missing_distinction: best.distinction, legal_action: best.action, evidence_weight: 0
      });
    });
}

function collectResidualObservationGaps(
  input: PlanTaskObservationsInput, stats: CorpusTokenStats, queryTokens: readonly string[]
): Readonly<{ primConfirmed: ResidualItem[]; primUnconfirmed: ResidualItem[]; secondary: ResidualItem[] }> {
  const obsById = new Map(input.observations.map((o) => [o.observation_id, o]));
  const items: ResidualItem[] = [], seen = new Set<string>();
  const pushItem = (id: string, cited: readonly string[], distinction: MissingDistinction, disagreement: readonly [string, string]): void => {
    const key = `${id}\0${distinction}\0${cited.join(",")}`, obs = obsById.get(id);
    if (obs === undefined || seen.has(key)) return;
    seen.add(key); items.push({ obs, cited, distinction, disagreement });
  };
  const res = input.reduction.qualification_residual, equalityEdges = input.equality_edges ?? [];
  res.ambiguous_or_undated_temporal_ids.forEach((id) => {
    const obs = obsById.get(id);
    if (obs !== undefined && hasDatedCounterpart(obs, input.observations, equalityEdges, stats, queryTokens, input.contract)) return;
    pushItem(id, [id], "temporal_qualification", ["within_window", "outside_window"]);
  });
  for (const gap of input.reduction.operand_gaps) {
    if (gap.kind === "undated_temporal_endpoint" &&
      (gap.goal_id !== null || input.contract.objective.kind === "latest") &&
      !res.ambiguous_or_undated_temporal_ids.includes(gap.observation_id)) {
      pushItem(gap.observation_id, [gap.observation_id], "temporal_qualification", ["dated_endpoint", "undated_endpoint"]);
    }
  }
  res.unknown_subject_ids.forEach((id) => pushItem(id, [id], "holder_attribution", ["attributed_match", "non_matching_holder"]));
  res.unknown_category_ids.forEach((id) => pushItem(id, [id], "category_qualification", ["category_match", "category_mismatch"]));
  res.unknown_realization_ids.forEach((id) => pushItem(id, [id], "realization_state", ["realized", "planned_or_hypothetical"]));
  for (const obs of input.observations) {
    if (typeof obs.subject_match !== "string" || typeof obs.category_match !== "string" || obs.realization_guard !== undefined) {
      pushItem(obs.observation_id, [obs.observation_id], "guard_premise", ["guard_true", "guard_false"]);
    }
  }
  for (const [leftId, rightId] of res.unresolved_identity_pairs) {
    pushItem(leftId, [leftId, rightId], "instance_identity", ["same_instance", "distinct_instances"]);
    pushItem(rightId, [leftId, rightId], "instance_identity", ["same_instance", "distinct_instances"]);
  }
  const primary = items.filter((i) => isPrimaryDistinction(i.distinction));
  const isConfirmed = (i: ResidualItem): boolean => i.obs.subject_match === "true" && i.obs.category_match === "true";
  return { primConfirmed: primary.filter(isConfirmed), primUnconfirmed: primary.filter((i) => !isConfirmed(i)), secondary: items.filter((i) => !isPrimaryDistinction(i.distinction)) };
}

function resolveResidualGaps(route: RouteCtx, items: readonly ResidualItem[]): Readonly<{ local: PlannedResidual[]; bridge: PlannedResidual[] }> {
  const local: PlannedResidual[] = [], bridge: PlannedResidual[] = [];
  for (const item of items) {
    const obsPinExposures = route.exposuresByPin.get(versionedPinKey(item.obs, route.defaultWorkspaceId)) ?? [];
    const extracted = extractObservationAnchorTokens(item.obs, route.queryTokens, obsPinExposures);
    const chosen = selectRoutableActions({ obs: item.obs, distinction: item.distinction, anchorTokens: extracted.anchors, keySet: extracted.keySet, route });
    if (chosen.local !== null) local.push({ item, action: chosen.local });
    if (chosen.bridge !== null) bridge.push({ item, action: chosen.bridge });
  }
  return { local, bridge };
}

function collectScoredUnreadAndDirectoryGaps(
  input: PlanTaskObservationsInput, contract: TaskContract, route: RouteCtx, hasTargetedProbe: boolean
): readonly NavigationMatch[] {
  const obsByPin = groupBy(input.observations, (o) => versionedPinKey(o, route.defaultWorkspaceId));
  const candidates: NavigationMatch[] = [];
  const query = directoryQueryTokens(contract, input.bridge_hints);
  const representativesByRoot = groupBy([...route.exposuresByPin.values()].map((exposures) => exposures[0]!), (e) => e.root_id);
  for (const unread of input.unread_spans ?? []) {
    const targetWithPin = buildUnreadTarget(unread, undefined, route.defaultWorkspaceId);
    const targets = targetWithPin !== undefined ? [targetWithPin] : (representativesByRoot.get(unread.root_id) ?? [])
      .filter((e) => (unread.workspace_id === undefined || (e.workspace_id ?? route.defaultWorkspaceId) === unread.workspace_id) &&
        (unread.source_version === undefined || e.source_version === unread.source_version) &&
        (unread.content_digest === undefined || e.content_digest === unread.content_digest))
      .flatMap((e) => buildUnreadTarget(unread, e, route.defaultWorkspaceId) ?? []);
    for (const target of targets) {
      const pinKey = target.kind === "pinned_source" ? versionedPinKey(target, route.defaultWorkspaceId) : undefined;
      const exposures = pinKey === undefined ? [] : route.exposuresByPin.get(pinKey) ?? [];
      const obsOnPin = pinKey === undefined ? [] : obsByPin.get(pinKey) ?? [];
      const match = scoreQueryMatch(new Set(exposures.flatMap((e) => tokenizeNeutral(e.text))), query, route.stats);
      const incidence = !hasTargetedProbe && obsOnPin.length === 0 && match.hasDistinctive ? 0.95 : 0.35;
      const offset = discoveryOpenOffset(unread.next_offset, pinKey, exposures, route);
      if (offset !== undefined) {
        const action = GapLegalActionSchema.parse({ kind: "open_at", root_id: unread.root_id, byte_offset: offset, target });
        candidates.push({ action, incidence, tieScore: match.score + 1e-6 });
      }
      if ((unread.has_prev_turn === true || unread.has_next_turn === true) &&
        (obsOnPin.length === 0 || obsOnPin.some((obs) => obs.subject_match !== "false" && obs.category_match !== "false"))) {
        const promptBonus = match.hasDistinctive && exposureHasInterrogativePrompt(exposures) ? 0.25 : 0;
        const acquiredShortTurn = input.acquired_roots?.has(unread.root_id) === true && match.hasDistinctive &&
          exposures.some((exposure) => exposure.start_byte === 0 && exposure.more_after !== true && exposure.text.length <= 240);
        const action = byteWindowAdjacency(unread.root_id, target);
        candidates.push({ action, incidence: acquiredShortTurn ? 0.97 : incidence, tieScore: match.score + promptBonus });
      }
    }
  }
  const unopened = findUnopenedMatchingDirectoryClues(contract, input.exposures, input.directory_entries ?? [],
    route.defaultWorkspaceId, input.bridge_hints, input.question_time, route.discoveryCoverage);
  route.unaddressableClues.push(...unopened.unaddressable);
  for (const item of unopened.routable) {
    const action = GapLegalActionSchema.parse({
      kind: "open_directory_entry", label: item.entry.label, matched_tokens: item.matched_tokens,
      target: { kind: "delivery_slot", workspace_id: item.workspace_id, delivery_id: item.delivery_id, label: item.entry.label }
    });
    const incidence = item.matched_via_temporal && item.matched_tokens.length > 1 ? 0.98
      : !hasTargetedProbe && item.has_distinctive ? 0.95
      : item.matched_via_temporal ? 0.86
        : item.matched_via_hint && item.has_distinctive ? 0.84
          : 0.35;
    candidates.push({ action, incidence, tieScore: item.score });
  }
  return candidates;
}

function discoveryOpenOffset(
  offset: number | null, pin: string | undefined, exposures: readonly SourceExposureDescriptor[], route: RouteCtx
): number | undefined {
  if (offset === null || offset < 0) return undefined;
  if (pin === undefined) return offset;
  const containsOffset = (range: { start_byte: number; end_byte: number }) => range.start_byte <= offset && offset < range.end_byte;
  if (route.incumbentCoverage.get(pin)?.some(containsOffset)) return undefined;
  const covered = route.discoveryCoverage.get(pin)?.find(containsOffset);
  if (covered === undefined) return offset;
  const eof = exposures.find(({ more_after }) => more_after === false)?.end_byte ?? Infinity;
  const readEnd = Math.min(eof, offset + OBSERVATION_READ_PAGE_BYTES);
  // A covered prefix can advance to a still-reachable byte in this opening.
  return covered.end_byte < readEnd ? covered.end_byte : undefined;
}

function groupBy<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) { const key = keyOf(item), list = map.get(key) ?? []; list.push(item); map.set(key, list); }
  return map;
}

function hasDatedCounterpart(
  obs: GroundedObservation, observations: readonly GroundedObservation[],
  equalityEdges: readonly GroundedEqualityEdge[], stats: CorpusTokenStats, queryTokens: readonly string[], contract: TaskContract
): boolean {
  const compat = (o: GroundedObservation): string[] => o.compatibility_keys.flatMap((k) => [...tokenizeNeutral(k)])
    .filter((t) => !/^\p{N}+$/u.test(t) && (t.length >= 2 || HAN_RE.test(t)) &&
      !queryTokens.some((qt) => tokensMorphologicallyClose(t, qt)) &&
      (stats.n < 3 || (stats.df.get(t) ?? 0) * 2 < stats.n) && isDistinctiveInCorpus(t, stats));
  const obsCompat = new Set(compat(obs)), linked = new Set<string>();
  for (const edge of equalityEdges) {
    if (edge.left_observation_id === obs.observation_id) linked.add(edge.right_observation_id);
    if (edge.right_observation_id === obs.observation_id) linked.add(edge.left_observation_id);
  }
  const req = contract.temporal_requirement;
  const inWin = (tr: Extract<GroundedObservation["temporal_reading"], { kind: "interval" }>): boolean =>
    req.kind !== "within_window" || evaluateTemporalReading(tr, req) === "within_window";
  return observations.some((other) => other.observation_id !== obs.observation_id && other.temporal_reading.kind === "interval" &&
    other.subject_match !== "false" && other.category_match !== "false" && inWin(other.temporal_reading) &&
    (linked.has(other.observation_id) || (
      other.root_id !== obs.root_id &&
      ((obs.canonical_key !== undefined && obs.canonical_key === other.canonical_key) ||
        (obs.compatibility_keys.length > 0 && other.compatibility_keys.length > 0 && compat(other).some((t) => obsCompat.has(t)))))));
}

function extractObservationAnchorTokens(
  obs: GroundedObservation, queryTokens: readonly string[], obsPinExposures: readonly SourceExposureDescriptor[]
): Readonly<{ anchors: readonly string[]; keySet: ReadonlySet<string> }> {
  const seen = new Set<string>(), anchors: string[] = [], keySet = new Set<string>();
  const take = (text: string | undefined, asKey: boolean): void => {
    if (text === undefined) return;
    for (const tok of tokenizeNeutral(text)) {
      if (tok.length === 0 || seen.has(tok) || queryTokens.some((qt) => tokensMorphologicallyClose(tok, qt))) continue;
      seen.add(tok); anchors.push(tok); if (asKey) keySet.add(tok);
    }
  };
  take(obs.canonical_key, true);
  for (const key of obs.compatibility_keys) take(key, true);
  take(obs.verbatim_text, false);
  for (const span of obs.supporting_spans) take(span.text, false);
  for (const exp of obsPinExposures) take(exp.text, false);
  return { anchors, keySet };
}

function resolveExecutionStatus(
  session: TaskObservationSession,
  executableGaps: readonly TaskObservationGap[],
  minRequiredReserve: number,
  unresolved: boolean
): TaskExecutionStatus {
  if (session.cancelled) return "cancelled";
  if (session.resource_limited === true) return "budget_exhausted";
  if (executableGaps.length > 0 && !checkObservationReservation(session, minRequiredReserve).allowed) {
    return "budget_exhausted";
  }
  if (executableGaps.length === 0 && unresolved && (session.last_read_failed || session.failed_action_keys.length > 0)) return "read_failed";
  if (unresolved && (session.remaining_steps === 0 || !checkObservationReservation(session, minRequiredReserve).allowed)) {
    return "budget_exhausted";
  }
  if (executableGaps.length === 0) return "action_exhausted";
  return "action_available";
}
function dedupeUnaddressable(clues: readonly UnaddressableClue[]): readonly UnaddressableClue[] {
  const seen = new Set<string>();
  return clues.filter((clue) => { const key = canonicalJson(clue); if (seen.has(key)) return false; seen.add(key); return true; });
}
