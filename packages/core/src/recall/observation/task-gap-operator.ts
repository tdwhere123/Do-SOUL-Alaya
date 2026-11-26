import {
  GapLegalActionSchema, TaskContractSchema, TaskExecutionStatusSchema, TaskObservationGapSchema,
  canonicalJson, compareObservationInstants,
  type GapLegalAction, type GroundedEqualityEdge, type GroundedObservation, type MissingDistinction,
  type ObservationReadTarget, type RoutableObservationReadTarget, type SemanticStatus,
  type SourceExposureDescriptor, type SourceSemanticResourceLedger, type TaskContract,
  type TaskEvidenceReduction, type TaskExecutionStatus, type TaskObservationGap, type TaskObservationSession
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";

const NEUTRAL_TOKEN_RE = /\p{Script=Han}+|[\p{L}\p{N}]+/gu;
const HAN_RE = /\p{Script=Han}/u;
const DIGIT_RE = /\p{N}/u;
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
  last_read_failed?: boolean; cancelled?: boolean;
}>;
export type TaskObservationSessionStep = Readonly<{
  receipt_id?: string; action_key: string; cost: number; outcome: "observed" | "read_failed" | "cancelled";
}>;
export type PlanTaskObservationsInput = Readonly<{
  contract: TaskContract; reduction: TaskEvidenceReduction; observations: readonly GroundedObservation[];
  exposures: readonly SourceExposureDescriptor[]; unread_spans?: readonly UnreadSpanHint[];
  directory_entries?: readonly DirectoryClueEntry[]; session?: TaskObservationSession;
  action_cost_estimate?: number; meter?: SourceSemanticResourceLedger;
  equality_edges?: readonly GroundedEqualityEdge[];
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
type CorpusTokenStats = Readonly<{ n: number; df: ReadonlyMap<string, number>; idf: (t: string) => number }>;
type UnaddressableClue = Extract<ObservationReadTarget, { kind: "unaddressable_clue" }>;
type ScoredAction = Readonly<{ action: GapLegalAction; hasDistinctive: boolean; score: number; order: number }>;
type PlannedResidual = Readonly<{ item: ResidualItem; action: GapLegalAction }>;
type RouteCtx = Readonly<{
  queryTokens: readonly string[]; unreadByRoot: ReadonlyMap<string, readonly UnreadSpanHint[]>;
  exposuresByPin: ReadonlyMap<string, readonly SourceExposureDescriptor[]>; exposedSlots: ReadonlySet<string>;
  exposureWorkspaces: readonly string[]; directoryEntries: readonly DirectoryClueEntry[];
  settledSet: ReadonlySet<string>; unaddressableClues: UnaddressableClue[]; stats: CorpusTokenStats;
}>;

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
  if (![input.max_steps, stepsTaken].every((x) => Number.isSafeInteger(x) && x >= 0)) {
    throw new CoreError("VALIDATION", "max_steps and steps_taken must be non-negative safe integers");
  }
  return {
    total_budget: input.total_budget, spent_budget: spent, finalization_reserve: reserve, min_envelope: minEnv,
    max_steps: input.max_steps, steps_taken: stepsTaken,
    remaining_budget: Math.max(0, input.total_budget - spent), remaining_steps: Math.max(0, input.max_steps - stepsTaken),
    settled_action_keys: [...new Set(input.settled_action_keys ?? [])].sort(),
    failed_action_keys: [...new Set(input.failed_action_keys ?? [])].sort(),
    applied_receipt_ids: [...new Set(input.applied_receipt_ids ?? [])].sort(),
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
  if (step.outcome === "observed") {
    settled = [...new Set([...settled, step.action_key])].sort();
    failed = failed.filter((k) => k !== step.action_key);
  } else if (step.outcome === "read_failed") {
    failed = [...new Set([...failed, step.action_key])].sort();
  }
  return {
    ...session, spent_budget: nextSpent, steps_taken: nextSteps,
    remaining_budget: Math.max(0, session.total_budget - nextSpent), remaining_steps: Math.max(0, session.max_steps - nextSteps),
    settled_action_keys: settled, failed_action_keys: failed, applied_receipt_ids: nextReceipts,
    last_read_failed: step.outcome === "read_failed", cancelled: session.cancelled || step.outcome === "cancelled"
  };
}

function buildCorpusTokenStats(
  exposures: readonly SourceExposureDescriptor[], directoryEntries: readonly DirectoryClueEntry[]
): CorpusTokenStats {
  const docs = [...exposures.map((e) => e.text), ...directoryEntries.map((d) => `${d.line} ${d.opening_quote ?? ""}`)];
  const df = new Map<string, number>();
  for (const doc of docs) for (const t of new Set(tokenizeNeutral(doc))) df.set(t, (df.get(t) ?? 0) + 1);
  const n = docs.length;
  return { n, df, idf: (t) => Math.log((n + 1) / ((df.get(t) ?? 0) + 1)) };
}

function idfScore(tokens: readonly string[], stats: CorpusTokenStats, keySet?: ReadonlySet<string>): number {
  return tokens.reduce((s, t) => s + stats.idf(t) * (keySet?.has(t) ? 3 : 1), 0);
}
function isDistinctiveInCorpus(t: string, stats: CorpusTokenStats): boolean {
  if (stats.n >= 8) return (stats.df.get(t) ?? 0) * 3 < stats.n;
  return stats.n < 4 || (stats.df.get(t) ?? 0) * 2 < stats.n;
}
function filterDistinctive(tokens: readonly string[], stats: CorpusTokenStats): string[] {
  const uniq = [...new Set(tokens)], kept = uniq.filter((t) => isDistinctiveInCorpus(t, stats));
  return kept.length > 0 || uniq.length === 0 ? kept : [uniq.reduce((a, b) => ((stats.df.get(a) ?? 0) <= (stats.df.get(b) ?? 0) ? a : b))];
}
function tokensMorphologicallyClose(a: string, b: string): boolean {
  if (a === b) return true;
  if (HAN_RE.test(a) || HAN_RE.test(b) || Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 2) return false;
  let i = 0, min = Math.min(a.length, b.length);
  while (i < min && a.charCodeAt(i) === b.charCodeAt(i)) i += 1;
  return i >= 4;
}

function scoreQueryMatch(docTokens: ReadonlySet<string>, rawQuery: readonly string[], stats: CorpusTokenStats): Readonly<{ matched: string[]; score: number; hasDistinctive: boolean }> {
  const matched: string[] = [];
  let score = 0, hasDistinctive = false;
  for (const qt of rawQuery) {
    const hit = [...docTokens].find((dt) => tokensMorphologicallyClose(qt, dt));
    if (hit === undefined) continue;
    const dist = isDistinctiveInCorpus(qt, stats);
    if (dist) hasDistinctive = true;
    matched.push(qt);
    score += (dist ? 1 : 0.01) * stats.idf(hit);
  }
  return { matched: matched.slice(0, 64), score, hasDistinctive };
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

/** Single observation planner: preserves semantic_status verbatim and routes only to routable targets. */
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
    const pushRes = (list: readonly PlannedResidual[]): void => list.forEach((r) => registerGap(contract.task_revision, r.item.cited, r.item.disagreement, r.item.distinction, r.action, settledSet, gapsByKey));
    const pushScored = (list: readonly ScoredAction[]): void => list.forEach((c) => registerGap(contract.task_revision, [], ["unread_contains_qualifying_evidence", "unread_has_no_qualifying_evidence"], "unread_span", c.action, settledSet, gapsByKey));
    pushRes(primConf.local); pushScored(scored.distinctive); pushRes(primConf.bridge);
    pushRes(primUnconf.local); pushRes(primUnconf.bridge); pushScored(scored.nonDistinctive); pushRes(sec.local); pushRes(sec.bridge);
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
  const items: ResidualItem[] = [];
  const seen = new Set<string>();
  const pushItem = (id: string, cited: readonly string[], distinction: MissingDistinction, disagreement: readonly [string, string]): void => {
    const key = `${id}\0${distinction}\0${cited.join(",")}`;
    const obs = obsById.get(id);
    if (obs === undefined || seen.has(key)) return;
    seen.add(key);
    items.push({ obs, cited, distinction, disagreement });
  };
  const res = input.reduction.qualification_residual;
  const equalityEdges = input.equality_edges ?? [];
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
    const action = selectRoutableAction({ obs: item.obs, distinction: item.distinction, anchorTokens: extracted.anchors, keySet: extracted.keySet, route });
    if (action !== null) (action.kind === "bridge_recall" ? bridge : local).push({ item, action });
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
          candidates.push({ action: GapLegalActionSchema.parse({ kind: "adjacent_turns", root_id: unread.root_id, adjacent_turns: 2, target }), hasDistinctive: m.hasDistinctive, score: m.score, order: uIdx });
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

function selectRoutableAction(params: Readonly<{
  obs: GroundedObservation; distinction: MissingDistinction; anchorTokens: readonly string[];
  keySet: ReadonlySet<string>; route: RouteCtx;
}>): GapLegalAction | null {
  const { obs, distinction, anchorTokens, keySet, route } = params;
  const { stats, directoryEntries, unreadByRoot, exposuresByPin, exposedSlots, exposureWorkspaces, settledSet, unaddressableClues } = route;
  const effectiveKeySet = new Set(filterDistinctive([...keySet], stats));
  const usable = anchorTokens.filter((t) => effectiveKeySet.has(t) || isDistinctiveInCorpus(t, stats));
  const dirHits: Array<{ action: GapLegalAction; score: number; index: number }> = [];
  directoryEntries.forEach((entry, index) => {
    const entryTokens = new Set(entry.tokens ?? tokenizeNeutral(`${entry.line} ${entry.opening_quote ?? ""}`));
    const matched = usable.filter((t) => entryTokens.has(t));
    if (matched.length === 0 || (effectiveKeySet.size > 0 && !matched.some((t) => effectiveKeySet.has(t)))) return;
    const resolved = resolveDirectorySlotIdentity(entry, exposureWorkspaces.length > 0 ? exposureWorkspaces : [obs.workspace_id]);
    if ("reason" in resolved) { unaddressableClues.push(resolved); return; }
    if (exposedSlots.has(canonicalJson([resolved.workspace_id, resolved.delivery_id, entry.label]))) return;
    dirHits.push({
      action: GapLegalActionSchema.parse({ kind: "open_directory_entry", label: entry.label, matched_tokens: matched.slice(0, 64), target: { kind: "delivery_slot", workspace_id: resolved.workspace_id, delivery_id: resolved.delivery_id, label: entry.label } }),
      score: idfScore(matched, stats, effectiveKeySet), index
    });
  });
  dirHits.sort((a, b) => b.score - a.score || a.index - b.index);
  const dirActions = dirHits.map((h) => h.action), openList: GapLegalAction[] = [], adjList: GapLegalAction[] = [];
  const obsPinExposures = exposuresByPin.get(canonicalJson([obs.workspace_id, obs.root_id, obs.source_version, obs.content_digest])) ?? [];
  const obsUnread = (unreadByRoot.get(obs.root_id) ?? []).filter((u) => (u.workspace_id === undefined || u.workspace_id === obs.workspace_id) &&
    (u.source_version === undefined || u.source_version === obs.source_version) && (u.content_digest === undefined || u.content_digest === obs.content_digest));
  for (const unread of obsUnread) {
    const exposure = obsPinExposures[0];
    if (exposure === undefined) continue;
    const target = buildPinnedTarget(exposure, unread);
    const hasOpenAt = unread.next_offset >= 0 && !mergeExposureRanges(obsPinExposures).some((e) => unread.next_offset >= e.start_byte && unread.next_offset < e.end_byte);
    if (hasOpenAt) openList.push(GapLegalActionSchema.parse({ kind: "open_at", root_id: unread.root_id, byte_offset: unread.next_offset, target }));
    if (unread.has_prev_turn === true || unread.has_next_turn === true) {
      adjList.push(GapLegalActionSchema.parse({ kind: "adjacent_turns", root_id: unread.root_id, adjacent_turns: 2, target }));
    }
  }
  const candidates: GapLegalAction[] = distinction === "holder_attribution"
    ? [...adjList, ...openList, ...dirActions] : [...openList, ...dirActions, ...adjList];
  if (anchorTokens.length > 0) {
    const bridgeTokens = [...effectiveKeySet, ...anchorTokens.filter((t) => !effectiveKeySet.has(t))].slice(0, 6);
    candidates.push(GapLegalActionSchema.parse({ kind: "bridge_recall", query_hint: bridgeTokens.join(" "), bridge_tokens: bridgeTokens }));
  }
  return candidates.find((action) => !settledSet.has(computeActionKey(action))) ?? null;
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

/** Canonical action key excluding non-coordinate metadata like matched_tokens. */
export function computeActionKey(action: GapLegalAction): string {
  switch (action.kind) {
    case "open_directory_entry": return canonicalJson(["open_directory_entry", action.target]);
    case "open_at": return canonicalJson(["open_at", action.root_id, action.byte_offset, action.target]);
    case "adjacent_turns": return canonicalJson(["adjacent_turns", action.root_id, action.adjacent_turns, action.target]);
    case "bridge_recall": return canonicalJson(["bridge_recall", action.query_hint, action.bridge_tokens]);
  }
}

function buildPinnedTarget(exposure: SourceExposureDescriptor, unread: UnreadSpanHint): RoutableObservationReadTarget {
  const atomicSlot = unread.delivery_id !== undefined && unread.label !== undefined
    ? { delivery_id: unread.delivery_id, label: unread.label } : exposure.delivery_slot;
  return {
    kind: "pinned_source", workspace_id: exposure.workspace_id, root_id: exposure.root_id,
    source_version: exposure.source_version, content_digest: exposure.content_digest,
    ...(atomicSlot === undefined ? {} : { delivery_id: atomicSlot.delivery_id, label: atomicSlot.label })
  };
}

function resolveDirectorySlotIdentity(
  entry: DirectoryClueEntry, exposureWorkspaces: readonly string[]
): Readonly<{ workspace_id: string; delivery_id: string }> | UnaddressableClue {
  if (entry.delivery_id === undefined) return { kind: "unaddressable_clue", label: entry.label, reason: "missing_delivery_id" };
  if (entry.workspace_id !== undefined) return { workspace_id: entry.workspace_id, delivery_id: entry.delivery_id };
  if (exposureWorkspaces.length === 1) return { workspace_id: exposureWorkspaces[0]!, delivery_id: entry.delivery_id };
  return { kind: "unaddressable_clue", label: entry.label, reason: exposureWorkspaces.length === 0 ? "missing_workspace_id" : "ambiguous_workspace_id" };
}

function buildExposedSlotKeySet(exposures: readonly SourceExposureDescriptor[]): Set<string> {
  const set = new Set<string>();
  for (const exp of exposures) {
    if (exp.delivery_slot !== undefined) set.add(canonicalJson([exp.workspace_id, exp.delivery_slot.delivery_id, exp.delivery_slot.label]));
  }
  return set;
}

function mergeExposureRanges(exposures: readonly SourceExposureDescriptor[]): readonly Readonly<{ start_byte: number; end_byte: number }>[] {
  if (exposures.length === 0) return [];
  const sorted = [...exposures].sort((a, b) => a.start_byte - b.start_byte || a.end_byte - b.end_byte);
  const ranges: Array<{ start_byte: number; end_byte: number }> = [];
  let curStart = sorted[0]!.start_byte, curEnd = sorted[0]!.end_byte;
  for (let i = 1; i < sorted.length; i += 1) {
    const next = sorted[i]!;
    if (next.start_byte <= curEnd) curEnd = Math.max(curEnd, next.end_byte);
    else { ranges.push({ start_byte: curStart, end_byte: curEnd }); curStart = next.start_byte; curEnd = next.end_byte; }
  }
  ranges.push({ start_byte: curStart, end_byte: curEnd });
  return ranges;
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

function tokenizeNeutral(text: string): readonly string[] {
  return (text.normalize("NFC").match(NEUTRAL_TOKEN_RE) ?? []).map((t) => t.toLowerCase()).filter((t) => t.length >= 2 || HAN_RE.test(t) || DIGIT_RE.test(t));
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
