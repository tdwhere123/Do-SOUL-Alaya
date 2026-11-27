import {
  GapLegalActionSchema, ScopeCertificateSchema, TaskContractSchema, TaskExecutionStatusSchema, TaskObservationGapSchema,
  canonicalJson, compareObservationInstants,
  type GapLegalAction, type GroundedEqualityEdge, type GroundedObservation, type MissingDistinction,
  type ObservationReadTarget, type ScopeCertificate, type ScopeExtractionReceipt, type ScopeInventoryPin,
  type SemanticStatus, type SourceExposureDescriptor, type SourceSemanticResourceLedger, type TaskContract,
  type TaskEvidenceReduction, type TaskExecutionStatus, type TaskObservationGap, type TaskObservationSession
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import { computeExtractionCoverageDigest, computeInventoryManifestDigest } from "./dred-evidence-revision.js";
import {
  buildCorpusTokenStats, buildExposedSlotKeySet, buildPinnedTarget, collectOpenScopeBridgeActions, computeActionKey,
  exposureHasInterrogativePrompt, isDistinctiveInCorpus, mergeExposureRanges, resolveDirectorySlotIdentity,
  scoreQueryMatch, selectRoutableActions, tokenizeNeutral, tokensMorphologicallyClose,
  type BridgeRecallHint, type CorpusTokenStats, type RouteCtx, type UnaddressableClue
} from "./task-gap-routing.js";

export { computeActionKey, type BridgeRecallHint };

const HAN_RE = /\p{Script=Han}/u;
const isPrimaryDistinction = (d: MissingDistinction): boolean =>
  d === "temporal_qualification" || d === "holder_attribution" || d === "category_qualification" || d === "realization_state";

export type DirectoryClueEntry = Readonly<{
  label: string; line: string; opening_quote?: string;
  delivery_id?: string; workspace_id?: string; tokens?: readonly string[];
}>;
export type UnreadSpanHint = Readonly<{
  root_id: string; next_offset: number; workspace_id?: string; source_version?: string; content_digest?: string;
  label?: string; delivery_id?: string; has_prev_turn?: boolean; has_next_turn?: boolean;
}>;
export type TaskObservationSessionInput = Readonly<{
  total_budget: number; spent_budget?: number; finalization_reserve?: number; min_envelope?: number;
  max_steps: number; steps_taken?: number; settled_action_keys?: readonly string[];
  failed_action_keys?: readonly string[]; applied_receipt_ids?: readonly string[];
  consecutive_local_steps?: number; zero_gain_action_keys?: readonly string[];
  last_read_failed?: boolean; cancelled?: boolean;
}>;
export type TaskObservationSessionStep = Readonly<{
  receipt_id?: string; action_key: string; cost: number; outcome: "observed" | "read_failed" | "cancelled";
  action_kind?: GapLegalAction["kind"]; newly_covered_bytes?: number; newly_admitted_count?: number;
}>;
export type PlanTaskObservationsInput = Readonly<{
  contract: TaskContract; reduction: TaskEvidenceReduction; observations: readonly GroundedObservation[];
  exposures: readonly SourceExposureDescriptor[]; unread_spans?: readonly UnreadSpanHint[];
  directory_entries?: readonly DirectoryClueEntry[]; session?: TaskObservationSession;
  action_cost_estimate?: number; meter?: SourceSemanticResourceLedger;
  equality_edges?: readonly GroundedEqualityEdge[];
  bridge_hints?: readonly BridgeRecallHint[];
  allow_open_scope_bridge?: boolean;
}>;
export type TaskObservationPlan = Readonly<{
  semantic_status: SemanticStatus; execution_status: TaskExecutionStatus;
  gaps: readonly TaskObservationGap[];
  unaddressable_clues: readonly Extract<ObservationReadTarget, { kind: "unaddressable_clue" }>[];
  residual_horizon: Readonly<{
    remaining_budget: number; remaining_steps: number;
    settled_action_keys: readonly string[]; failed_action_keys: readonly string[];
  }>;
}>;

type ResidualItem = Readonly<{ obs: GroundedObservation; cited: readonly string[]; distinction: MissingDistinction; disagreement: readonly [string, string] }>;
type ScoredAction = Readonly<{ action: GapLegalAction; hasDistinctive: boolean; score: number; order: number }>;
type PlannedResidual = Readonly<{ item: ResidualItem; action: GapLegalAction }>;

/** Theorem 2 Eq. (4.1): exact coarsest Brzozowski state count N_{n,k,h} under bounded insertion horizon h. */
export function thresholdCountingStateCount(n: number, k: number, h: number): bigint {
  if (!Number.isSafeInteger(n) || !Number.isSafeInteger(k) || !Number.isSafeInteger(h) || n < 0 || k < 1 || k > n || h < 0) {
    throw new CoreError("VALIDATION", `invalid thresholdCountingStateCount parameters (n=${n}, k=${k}, h=${h})`);
  }
  let sum = 0n;
  for (let j = Math.max(0, k - h); j <= k - 1; j += 1) sum += bigintBinomial(n, j);
  return 1n + (h < k ? 1n : 0n) + sum;
}

/** Creates a finite-validated immutable Brzozowski residual-horizon TaskObservationSession. */
export function createTaskObservationSession(input: TaskObservationSessionInput): TaskObservationSession {
  const spent = input.spent_budget ?? 0, reserve = input.finalization_reserve ?? 0, minEnv = input.min_envelope ?? 0, stepsTaken = input.steps_taken ?? 0;
  for (const [v, n] of [[input.total_budget, "total_budget"], [spent, "spent_budget"], [reserve, "finalization_reserve"], [minEnv, "min_envelope"]] as const) {
    assertFiniteNonNegative(v, n);
  }
  if (!Number.isFinite(spent + reserve) || !Number.isFinite(spent + minEnv)) throw new CoreError("VALIDATION", "session budget arithmetic overflow");
  if (![input.max_steps, stepsTaken, input.consecutive_local_steps ?? 0].every((x) => Number.isSafeInteger(x) && x >= 0)) {
    throw new CoreError("VALIDATION", "session step counts must be non-negative safe integers");
  }
  return {
    total_budget: input.total_budget, spent_budget: spent, finalization_reserve: reserve, min_envelope: minEnv,
    max_steps: input.max_steps, steps_taken: stepsTaken,
    remaining_budget: Math.max(0, input.total_budget - spent), remaining_steps: Math.max(0, input.max_steps - stepsTaken),
    settled_action_keys: [...new Set(input.settled_action_keys ?? [])],
    failed_action_keys: [...new Set(input.failed_action_keys ?? [])].sort(),
    applied_receipt_ids: [...new Set(input.applied_receipt_ids ?? [])].sort(),
    ...(input.consecutive_local_steps === undefined ? {} : { consecutive_local_steps: input.consecutive_local_steps }),
    ...(input.zero_gain_action_keys === undefined ? {} : { zero_gain_action_keys: [...new Set(input.zero_gain_action_keys)] }),
    last_read_failed: input.last_read_failed ?? false, cancelled: input.cancelled ?? false
  };
}

/** Theorem 6(3) reservation inequality check before executing an observation action. */
export function checkObservationReservation(session: TaskObservationSession, worstCaseActionCost: number): Readonly<{ allowed: boolean; reason?: string }> {
  assertFiniteNonNegative(worstCaseActionCost, "worstCaseActionCost");
  if (session.cancelled) return { allowed: false, reason: "session_cancelled" };
  if (session.remaining_steps <= 0) return { allowed: false, reason: "horizon_steps_exhausted" };
  const reservedSpend = session.spent_budget + worstCaseActionCost + session.finalization_reserve;
  const nextSpentEstimate = session.spent_budget + worstCaseActionCost;
  if (!Number.isFinite(reservedSpend) || !Number.isFinite(nextSpentEstimate)) throw new CoreError("VALIDATION", "session budget arithmetic overflow");
  if (reservedSpend > session.total_budget) return { allowed: false, reason: "reservation_exceeds_total_budget" };
  if (session.total_budget - nextSpentEstimate < session.min_envelope || session.remaining_budget < session.min_envelope) {
    return { allowed: false, reason: "below_min_envelope" };
  }
  return { allowed: true };
}

/** Advances a TaskObservationSession idempotently per receipt_id, distinguishing observed from read_failed. */
export function advanceTaskObservationSession(session: TaskObservationSession, step: TaskObservationSessionStep): TaskObservationSession {
  assertFiniteNonNegative(step.cost, "step.cost");
  if (step.receipt_id !== undefined && session.applied_receipt_ids.includes(step.receipt_id)) return session;
  const nextSpent = session.spent_budget + step.cost, nextSteps = session.steps_taken + 1;
  if (!Number.isFinite(nextSpent)) throw new CoreError("VALIDATION", "session budget arithmetic overflow");
  if (!Number.isSafeInteger(nextSteps)) throw new CoreError("VALIDATION", "session step arithmetic overflow");
  const nextReceipts = step.receipt_id === undefined ? session.applied_receipt_ids : [...session.applied_receipt_ids, step.receipt_id].sort();
  let settled = session.settled_action_keys, failed = session.failed_action_keys;
  let consecutiveLocalSteps = session.consecutive_local_steps, zeroGainKeys = session.zero_gain_action_keys;
  if (step.outcome === "observed") {
    // Keep the most recently settled action last so zero gain applies to the correct step.
    settled = [...settled.filter((key) => key !== step.action_key), step.action_key];
    failed = failed.filter((k) => k !== step.action_key);
    if (step.action_kind === "bridge_recall") consecutiveLocalSteps = 0;
    else if (step.action_kind !== undefined) {
      consecutiveLocalSteps = (consecutiveLocalSteps ?? 0) + 1;
      if (!Number.isSafeInteger(consecutiveLocalSteps)) throw new CoreError("VALIDATION", "local step arithmetic overflow");
    }
    if (step.newly_covered_bytes === 0 && step.newly_admitted_count === 0) {
      zeroGainKeys = [...new Set([...(zeroGainKeys ?? []), step.action_key])];
    }
  } else if (step.outcome === "read_failed") {
    failed = [...new Set([...failed, step.action_key])].sort();
  }
  return {
    ...session, spent_budget: nextSpent, steps_taken: nextSteps,
    remaining_budget: Math.max(0, session.total_budget - nextSpent), remaining_steps: Math.max(0, inputMax(session.max_steps, nextSteps)),
    settled_action_keys: settled, failed_action_keys: failed, applied_receipt_ids: nextReceipts,
    ...(consecutiveLocalSteps === undefined ? {} : { consecutive_local_steps: consecutiveLocalSteps }),
    ...(zeroGainKeys === undefined ? {} : { zero_gain_action_keys: zeroGainKeys }),
    last_read_failed: step.outcome === "read_failed", cancelled: session.cancelled || step.outcome === "cancelled"
  };
}

/** Builds a cryptographically digested ScopeCertificate over verified fully-read workspace exposures. */
export function buildExhaustedScopeCertificate(params: Readonly<{
  contract: TaskContract; exposures: readonly SourceExposureDescriptor[];
  observations: readonly GroundedObservation[]; checked_through_iso?: string;
}>): ScopeCertificate {
  if (params.contract.declared_scope.scope_kind !== "frozen_authorized_subset" || params.exposures.length === 0) {
    return { status: "open", reason: "open_corpus_or_empty_inventory" };
  }
  const byRoot = groupBy(params.exposures, (e) => `${e.workspace_id}\0${e.root_id}\0${e.source_version}\0${e.content_digest}`);
  const pins: ScopeInventoryPin[] = [];
  const receipts: ScopeExtractionReceipt[] = [];
  for (const exps of byRoot.values()) {
    const rep = exps[0]!;
    const merged = mergeExposureRanges(exps);
    const byteLength = merged.reduce((max, r) => Math.max(max, r.end_byte), 0);
    if (merged.length !== 1 || merged[0]!.start_byte !== 0 || merged[0]!.end_byte < byteLength) {
      return { status: "open", reason: "incomplete_root_byte_coverage" };
    }
    pins.push({ workspace_id: rep.workspace_id, root_id: rep.root_id, source_version: rep.source_version, content_digest: rep.content_digest, byte_length: byteLength });
    const obsIds = params.observations
      .filter((o) => o.workspace_id === rep.workspace_id && o.root_id === rep.root_id && o.source_version === rep.source_version && o.content_digest === rep.content_digest)
      .map((o) => o.observation_id);
    receipts.push({
      workspace_id: rep.workspace_id, root_id: rep.root_id, source_version: rep.source_version, content_digest: rep.content_digest,
      covered_intervals: merged.map((r) => [r.start_byte, r.end_byte] as const), observation_ids: obsIds
    });
  }
  return ScopeCertificateSchema.parse({
    status: "exhausted_under_contract",
    domain_id: params.contract.declared_scope.domain_id,
    task_revision: params.contract.task_revision,
    manifest_digest: computeInventoryManifestDigest(pins),
    inventory_pins: pins,
    observed_coverage_digest: computeExtractionCoverageDigest(receipts),
    extraction_receipts: receipts,
    closure_basis: "complete_authorized_inventory",
    conditional_on_extraction: true,
    ...(params.checked_through_iso === undefined ? {} : {
      overwrite_window_closed: { checked_through_iso: params.checked_through_iso, task_revision: params.contract.task_revision }
    })
  });
}

/** Single authoritative discovery helper shared by reducer and planner for unopened matching directory clues. */
export function findUnopenedMatchingDirectoryClues(
  contract: TaskContract, exposures: readonly SourceExposureDescriptor[], directoryEntries: readonly DirectoryClueEntry[]
): Readonly<{
  routable: readonly Readonly<{ entry: DirectoryClueEntry; workspace_id: string; delivery_id: string; matched_tokens: readonly string[]; score: number; has_distinctive: boolean }>[];
  unaddressable: readonly UnaddressableClue[];
}> {
  const rawQuery = [...new Set((contract.query_tokens ?? []).flatMap((t) => tokenizeNeutral(t)))];
  if (directoryEntries.length === 0 || rawQuery.length === 0) return { routable: [], unaddressable: [] };
  const stats = buildCorpusTokenStats(exposures, directoryEntries), exposedSlots = buildExposedSlotKeySet(exposures), exposureWorkspaces = [...new Set(exposures.map((e) => e.workspace_id))];
  const scored: Array<{ entry: DirectoryClueEntry; workspace_id: string; delivery_id: string; matched_tokens: readonly string[]; score: number; has_distinctive: boolean; index: number }> = [];
  const unaddressable: UnaddressableClue[] = [];
  directoryEntries.forEach((entry, index) => {
    const m = scoreQueryMatch(new Set(entry.tokens ?? tokenizeNeutral(`${entry.line} ${entry.opening_quote ?? ""}`)), rawQuery, stats);
    if (m.matched.length === 0) return;
    const resolved = resolveDirectorySlotIdentity(entry, exposureWorkspaces);
    if ("reason" in resolved) { unaddressable.push(resolved); return; }
    if (exposedSlots.has(canonicalJson([resolved.workspace_id, resolved.delivery_id, entry.label]))) return;
    scored.push({ entry, workspace_id: resolved.workspace_id, delivery_id: resolved.delivery_id, matched_tokens: m.matched, score: m.score, has_distinctive: m.hasDistinctive, index });
  });
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return { routable: scored.map(({ entry, workspace_id, delivery_id, matched_tokens, score, has_distinctive }) => ({ entry, workspace_id, delivery_id, matched_tokens, score, has_distinctive })), unaddressable };
}

/** Single observation planner: preserves semantic_status verbatim and emits competing local + bridge actions. */
export function planTaskObservations(input: PlanTaskObservationsInput): TaskObservationPlan {
  const contract = TaskContractSchema.parse(input.contract);
  if (input.reduction.task_revision !== contract.task_revision) throw new CoreError("VALIDATION", "reduction.task_revision does not match contract.task_revision");
  const actionCost = input.action_cost_estimate ?? 1;
  assertFiniteNonNegative(actionCost, "action_cost_estimate");
  const session = input.session ?? createTaskObservationSession({ total_budget: 1_000_000, max_steps: 64 });
  input.meter?.charge(input.observations.length + (input.directory_entries?.length ?? 0) + 1, 256, "task observation planning");
  const unaddressableClues: UnaddressableClue[] = [];
  const gapsByKey = new Map<string, TaskObservationGap>();
  const settledSet = new Set(session.settled_action_keys);
  const stats = buildCorpusTokenStats(input.exposures, input.directory_entries ?? []);
  if (input.reduction.semantic_status !== "model_conflict" && input.reduction.semantic_status !== "certified_complete") {
    const queryTokens = [...new Set((contract.query_tokens ?? []).flatMap((t) => tokenizeNeutral(t)))];
    const residual = collectResidualObservationGaps(input, stats, queryTokens);
    const route: RouteCtx = {
      queryTokens, unreadByRoot: groupBy(input.unread_spans ?? [], (u) => u.root_id),
      exposuresByPin: groupBy(input.exposures, (e) => canonicalJson([e.workspace_id, e.root_id, e.source_version, e.content_digest])),
      exposedSlots: buildExposedSlotKeySet(input.exposures), exposureWorkspaces: [...new Set(input.exposures.map((e) => e.workspace_id))],
      directoryEntries: input.directory_entries ?? [], settledSet, unaddressableClues, stats
    };
    const primConf = resolveResidualGaps(route, residual.primConfirmed), primUnconf = resolveResidualGaps(route, residual.primUnconfirmed), sec = resolveResidualGaps(route, residual.secondary);
    const scored = collectScoredUnreadAndDirectoryGaps(input, contract, route);
    const openBridge = collectOpenScopeBridgeActions({
      contract, observations: input.observations, scopeStatus: input.reduction.scope_status, route,
      bridgeHints: input.bridge_hints, allowOpenScopeBridge: input.allow_open_scope_bridge
    });
    const pushRes = (list: readonly PlannedResidual[]): void => list.forEach((r) => registerGap(contract.task_revision, r.item.cited, r.item.disagreement, r.item.distinction, r.action, settledSet, gapsByKey));
    const pushScored = (list: readonly ScoredAction[]): void => list.forEach((c) => registerGap(contract.task_revision, [], ["unread_contains_qualifying_evidence", "unread_has_no_qualifying_evidence"], "unread_span", c.action, settledSet, gapsByKey));
    const pushOpenBridge = (list: readonly GapLegalAction[]): void => list.forEach((a) => registerGap(contract.task_revision, [], ["unread_contains_qualifying_evidence", "unread_has_no_qualifying_evidence"], "unread_span", a, settledSet, gapsByKey));
    const lastSettledKey = session.settled_action_keys.at(-1);
    const lastStepHadZeroGain = lastSettledKey !== undefined && session.zero_gain_action_keys?.includes(lastSettledKey) === true;
    if (input.reduction.scope_status === "open" && ((session.consecutive_local_steps ?? 0) >= 1 || lastStepHadZeroGain)) {
      pushRes(primConf.local.filter((r) => r.action.kind === "open_at" && r.action.target.kind === "pinned_source"));
      const topUrgent = openBridge.urgent[0], topResidual = primConf.bridge[0] ?? primUnconf.bridge[0];
      if (topUrgent !== undefined) pushOpenBridge([topUrgent]);
      else if (topResidual !== undefined) pushRes([topResidual]);
      else pushOpenBridge(openBridge.fallback.slice(0, 1));
    }
    pushRes(primConf.local); pushScored(scored.distinctive); pushOpenBridge(openBridge.urgent); pushRes(primConf.bridge);
    pushRes(primUnconf.local); pushRes(primUnconf.bridge); pushScored(scored.nonDistinctive); pushRes(sec.local); pushRes(sec.bridge); pushOpenBridge(openBridge.fallback);
  }
  const gaps = [...gapsByKey.values()];
  return {
    semantic_status: input.reduction.semantic_status, execution_status: TaskExecutionStatusSchema.parse(resolveExecutionStatus(session, gaps, actionCost)), gaps,
    unaddressable_clues: dedupeUnaddressable(unaddressableClues),
    residual_horizon: { remaining_budget: session.remaining_budget, remaining_steps: session.remaining_steps, settled_action_keys: session.settled_action_keys, failed_action_keys: session.failed_action_keys }
  };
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
    const obsPinExposures = route.exposuresByPin.get(canonicalJson([item.obs.workspace_id, item.obs.root_id, item.obs.source_version, item.obs.content_digest])) ?? [];
    const extracted = extractObservationAnchorTokens(item.obs, route.queryTokens, obsPinExposures);
    const chosen = selectRoutableActions({ obs: item.obs, distinction: item.distinction, anchorTokens: extracted.anchors, keySet: extracted.keySet, route });
    if (chosen.local !== null) local.push({ item, action: chosen.local });
    if (chosen.bridge !== null) bridge.push({ item, action: chosen.bridge });
  }
  return { local, bridge };
}

function collectScoredUnreadAndDirectoryGaps(
  input: PlanTaskObservationsInput, contract: TaskContract, route: RouteCtx
): Readonly<{ distinctive: readonly ScoredAction[]; nonDistinctive: readonly ScoredAction[] }> {
  const unreadSpans = input.unread_spans ?? [];
  const obsByPin = groupBy(input.observations, (o) => canonicalJson([o.workspace_id, o.root_id, o.source_version, o.content_digest]));
  const candidates: ScoredAction[] = [];
  unreadSpans.forEach((unread, uIdx) => {
    for (const [pinKey, exposures] of route.exposuresByPin) {
      const rep = exposures[0]!;
      if (rep.root_id !== unread.root_id || (unread.workspace_id !== undefined && rep.workspace_id !== unread.workspace_id) ||
        (unread.source_version !== undefined && rep.source_version !== unread.source_version) ||
        (unread.content_digest !== undefined && rep.content_digest !== unread.content_digest)) continue;
      const m = scoreQueryMatch(new Set(exposures.flatMap((e) => tokenizeNeutral(e.text))), route.queryTokens, route.stats);
      const target = buildPinnedTarget(rep, unread);
      if (unread.next_offset >= 0 && !mergeExposureRanges(exposures).some((r) => unread.next_offset >= r.start_byte && unread.next_offset < r.end_byte)) {
        candidates.push({ action: GapLegalActionSchema.parse({ kind: "open_at", root_id: unread.root_id, byte_offset: unread.next_offset, target }), hasDistinctive: m.hasDistinctive, score: m.score + 1e-6, order: uIdx });
      }
      if ((unread.has_prev_turn === true || unread.has_next_turn === true) && m.matched.length > 0) {
        const obsOnPin = obsByPin.get(pinKey) ?? [];
        if (obsOnPin.length === 0 || obsOnPin.some((o) => o.subject_match !== "false" && o.category_match !== "false")) {
          const promptBonus = m.hasDistinctive && exposureHasInterrogativePrompt(exposures) ? 0.25 : 0;
          candidates.push({ action: GapLegalActionSchema.parse({ kind: "adjacent_turns", root_id: unread.root_id, adjacent_turns: 2, target }), hasDistinctive: m.hasDistinctive, score: m.score + promptBonus, order: uIdx });
        }
      }
    }
  });
  const unopened = findUnopenedMatchingDirectoryClues(contract, input.exposures, input.directory_entries ?? []);
  route.unaddressableClues.push(...unopened.unaddressable);
  unopened.routable.forEach((item, idx) => candidates.push({
    action: GapLegalActionSchema.parse({ kind: "open_directory_entry", label: item.entry.label, matched_tokens: item.matched_tokens, target: { kind: "delivery_slot", workspace_id: item.workspace_id, delivery_id: item.delivery_id, label: item.entry.label } }),
    hasDistinctive: item.has_distinctive, score: item.score, order: unreadSpans.length + idx
  }));
  const byScore = (a: ScoredAction, b: ScoredAction): number => b.score - a.score || a.order - b.order;
  return { distinctive: candidates.filter((c) => c.hasDistinctive).sort(byScore), nonDistinctive: candidates.filter((c) => !c.hasDistinctive).sort(byScore) };
}

function registerGap(
  taskRevision: string, citedObsIds: readonly string[], disagreement: readonly [string, string],
  distinction: MissingDistinction, legalAction: GapLegalAction, settledSet: ReadonlySet<string>, gapsByKey: Map<string, TaskObservationGap>
): void {
  const actionKey = computeActionKey(legalAction);
  if (settledSet.has(actionKey) || gapsByKey.has(actionKey)) return;
  gapsByKey.set(actionKey, TaskObservationGapSchema.parse({
    gap_id: canonicalJson([taskRevision, distinction, actionKey]), action_key: actionKey, task_revision: taskRevision,
    cited_observation_ids: citedObsIds, disagreement: [disagreement[0], disagreement[1]], missing_distinction: distinction, legal_action: legalAction, evidence_weight: 0
  }));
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
    req.kind !== "within_window" || ((compareObservationInstants(tr.start_iso, req.start_iso) ?? -1) >= 0 &&
      (compareObservationInstants(tr.end_iso, req.end_iso) ?? 1) <= 0);
  return observations.some((other) => other.observation_id !== obs.observation_id && other.temporal_reading.kind === "interval" &&
    other.subject_match !== "false" && other.category_match !== "false" &&
    (linked.has(other.observation_id) || (
      other.root_id !== obs.root_id && inWin(other.temporal_reading) &&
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

function resolveExecutionStatus(session: TaskObservationSession, gaps: readonly TaskObservationGap[], actionCostEstimate: number): TaskExecutionStatus {
  if (session.cancelled) return "cancelled";
  if (session.last_read_failed) return "read_failed";
  if (gaps.length === 0) return "action_exhausted";
  return checkObservationReservation(session, actionCostEstimate).allowed ? "action_available" : "budget_exhausted";
}
function dedupeUnaddressable(clues: readonly UnaddressableClue[]): readonly UnaddressableClue[] {
  const seen = new Set<string>();
  return clues.filter((clue) => { const key = canonicalJson(clue); if (seen.has(key)) return false; seen.add(key); return true; });
}
function inputMax(maxSteps: number, nextSteps: number): number { return maxSteps - nextSteps; }
function assertFiniteNonNegative(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) throw new CoreError("VALIDATION", `${name} must be finite and >= 0`);
}
function bigintBinomial(n: number, k: number): bigint {
  if (k < 0 || k > n) return 0n;
  const effK = Math.min(k, n - k);
  let num = 1n, den = 1n;
  for (let i = 1; i <= effK; i += 1) { num *= BigInt(n - effK + i); den *= BigInt(i); }
  return num / den;
}
