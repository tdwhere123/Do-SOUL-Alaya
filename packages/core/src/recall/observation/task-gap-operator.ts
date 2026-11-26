import {
  GapLegalActionSchema, TaskContractSchema, TaskExecutionStatusSchema, TaskObservationGapSchema, canonicalJson,
  type GapLegalAction, type GroundedObservation, type MissingDistinction, type ObservationReadTarget,
  type RoutableObservationReadTarget, type SemanticStatus, type SourceExposureDescriptor,
  type SourceSemanticResourceLedger, type TaskContract, type TaskEvidenceReduction,
  type TaskExecutionStatus, type TaskObservationGap, type TaskObservationSession
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";

const NEUTRAL_TOKEN_RE = /\p{Script=Han}+|[\p{L}\p{N}][\p{L}\p{N}'’]*/gu;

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

/** Theorem 2 Eq. (4.1): exact coarsest Brzozowski state count N_{n,k,h} under bounded insertion horizon h. */
export function thresholdCountingStateCount(n: number, k: number, h: number): bigint {
  if (!Number.isSafeInteger(n) || !Number.isSafeInteger(k) || !Number.isSafeInteger(h) || n < 0 || k < 1 || k > n || h < 0) {
    throw new CoreError("VALIDATION", `invalid thresholdCountingStateCount parameters (n=${n}, k=${k}, h=${h})`);
  }
  const indicator = h < k ? 1n : 0n;
  let sum = 0n;
  for (let j = Math.max(0, k - h); j <= k - 1; j += 1) sum += bigintBinomial(n, j);
  return 1n + indicator + sum;
}

/** Creates a finite-validated immutable Brzozowski residual-horizon TaskObservationSession. */
export function createTaskObservationSession(input: TaskObservationSessionInput): TaskObservationSession {
  const spent = input.spent_budget ?? 0, reserve = input.finalization_reserve ?? 0, minEnv = input.min_envelope ?? 0;
  const stepsTaken = input.steps_taken ?? 0;
  assertFiniteNonNegative(input.total_budget, "total_budget");
  assertFiniteNonNegative(spent, "spent_budget");
  assertFiniteNonNegative(reserve, "finalization_reserve");
  assertFiniteNonNegative(minEnv, "min_envelope");
  if (!Number.isFinite(spent + reserve) || !Number.isFinite(spent + minEnv)) {
    throw new CoreError("VALIDATION", "session budget arithmetic overflow");
  }
  if (!Number.isSafeInteger(input.max_steps) || input.max_steps < 0 || !Number.isSafeInteger(stepsTaken) || stepsTaken < 0) {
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
  if (!Number.isFinite(reservedSpend)) throw new CoreError("VALIDATION", "session budget arithmetic overflow");
  if (reservedSpend > session.total_budget) {
    return { allowed: false, reason: "reservation_exceeds_total_budget" };
  }
  const nextSpentEstimate = session.spent_budget + worstCaseActionCost;
  if (!Number.isFinite(nextSpentEstimate)) throw new CoreError("VALIDATION", "session budget arithmetic overflow");
  const remainingAfter = session.total_budget - nextSpentEstimate;
  if (remainingAfter < session.min_envelope || session.remaining_budget < session.min_envelope) {
    return { allowed: false, reason: "below_min_envelope" };
  }
  return { allowed: true };
}

/** Advances a TaskObservationSession idempotently per receipt_id, distinguishing observed from read_failed. */
export function advanceTaskObservationSession(session: TaskObservationSession, step: TaskObservationSessionStep): TaskObservationSession {
  assertFiniteNonNegative(step.cost, "step.cost");
  if (step.receipt_id !== undefined && session.applied_receipt_ids.includes(step.receipt_id)) return session;
  const nextSpent = session.spent_budget + step.cost;
  if (!Number.isFinite(nextSpent)) throw new CoreError("VALIDATION", "session budget arithmetic overflow");
  const nextSteps = session.steps_taken + 1;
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
    ...session,
    spent_budget: nextSpent, steps_taken: nextSteps,
    remaining_budget: Math.max(0, session.total_budget - nextSpent), remaining_steps: Math.max(0, session.max_steps - nextSteps),
    settled_action_keys: settled, failed_action_keys: failed, applied_receipt_ids: nextReceipts,
    last_read_failed: step.outcome === "read_failed", cancelled: session.cancelled || step.outcome === "cancelled"
  };
}

type CorpusTokenStats = Readonly<{ n: number; df: ReadonlyMap<string, number>; idf: (t: string) => number }>;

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

/** Single authoritative discovery helper shared by reducer and planner for unopened matching directory clues. */
export function findUnopenedMatchingDirectoryClues(
  contract: TaskContract,
  exposures: readonly SourceExposureDescriptor[],
  directoryEntries: readonly DirectoryClueEntry[]
): Readonly<{
  routable: readonly Readonly<{ entry: DirectoryClueEntry; workspace_id: string; delivery_id: string; matched_tokens: readonly string[] }>[];
  unaddressable: readonly Extract<ObservationReadTarget, { kind: "unaddressable_clue" }>[];
}> {
  const queryTokens = [...new Set((contract.query_tokens ?? []).map((t) => t.trim().toLowerCase()).filter((t) => t.length > 0))];
  if (directoryEntries.length === 0 || queryTokens.length === 0) return { routable: [], unaddressable: [] };
  const stats = buildCorpusTokenStats(exposures, directoryEntries);
  const exposedSlots = buildExposedSlotKeySet(exposures);
  const exposureWorkspaces = [...new Set(exposures.map((e) => e.workspace_id))];
  const scored: Array<{ entry: DirectoryClueEntry; workspace_id: string; delivery_id: string; matched_tokens: readonly string[]; index: number }> = [];
  const unaddressable: Array<Extract<ObservationReadTarget, { kind: "unaddressable_clue" }>> = [];
  directoryEntries.forEach((entry, index) => {
    const entryTokens = new Set(entry.tokens ?? tokenizeNeutral(`${entry.line} ${entry.opening_quote ?? ""}`));
    const matched = queryTokens.filter((qt) => entryTokens.has(qt));
    if (matched.length === 0) return;
    const resolved = resolveDirectorySlotIdentity(entry, exposureWorkspaces);
    if ("reason" in resolved) { unaddressable.push(resolved); return; }
    if (exposedSlots.has(canonicalJson([resolved.workspace_id, resolved.delivery_id, entry.label]))) return;
    scored.push({ entry, workspace_id: resolved.workspace_id, delivery_id: resolved.delivery_id, matched_tokens: matched, index });
  });
  scored.sort((a, b) => idfScore(b.matched_tokens, stats) - idfScore(a.matched_tokens, stats) || a.index - b.index);
  return { routable: scored.map((s) => ({ entry: s.entry, workspace_id: s.workspace_id, delivery_id: s.delivery_id, matched_tokens: s.matched_tokens })), unaddressable };
}

/** Single observation planner: preserves semantic_status verbatim and routes only to routable targets. */
export function planTaskObservations(input: PlanTaskObservationsInput): TaskObservationPlan {
  const contract = TaskContractSchema.parse(input.contract);
  if (input.reduction.task_revision !== contract.task_revision) {
    throw new CoreError("VALIDATION", "reduction.task_revision does not match contract.task_revision");
  }
  const actionCost = input.action_cost_estimate ?? 1;
  assertFiniteNonNegative(actionCost, "action_cost_estimate");
  const session = input.session ?? createTaskObservationSession({ total_budget: 1_000_000, max_steps: 64 });
  input.meter?.charge(input.observations.length + (input.directory_entries?.length ?? 0) + 1, 256, "task observation planning");

  const unaddressableClues: Array<Extract<ObservationReadTarget, { kind: "unaddressable_clue" }>> = [];
  const gapsByKey = new Map<string, TaskObservationGap>();
  const settledSet = new Set(session.settled_action_keys);
  const stats = buildCorpusTokenStats(input.exposures, input.directory_entries ?? []);

  if (input.reduction.semantic_status !== "model_conflict" && input.reduction.semantic_status !== "certified_complete") {
    collectResidualObservationGaps(input, contract, settledSet, gapsByKey, unaddressableClues, stats);
    collectUnreadSpanGaps(input, contract, settledSet, gapsByKey);
    const unopened = findUnopenedMatchingDirectoryClues(contract, input.exposures, input.directory_entries ?? []);
    unaddressableClues.push(...unopened.unaddressable);
    for (const item of unopened.routable) {
      const action = GapLegalActionSchema.parse({
        kind: "open_directory_entry", label: item.entry.label, matched_tokens: item.matched_tokens,
        target: { kind: "delivery_slot", workspace_id: item.workspace_id, delivery_id: item.delivery_id, label: item.entry.label }
      });
      registerGap(contract.task_revision, [], ["unread_contains_qualifying_evidence", "unread_has_no_qualifying_evidence"], "unread_span", action, settledSet, gapsByKey);
    }
  }

  const gaps = [...gapsByKey.values()].sort((a, b) => Number(a.legal_action.kind === "bridge_recall") - Number(b.legal_action.kind === "bridge_recall"));
  const execution_status = TaskExecutionStatusSchema.parse(resolveExecutionStatus(session, gaps, actionCost));
  return {
    semantic_status: input.reduction.semantic_status, execution_status, gaps,
    unaddressable_clues: dedupeUnaddressable(unaddressableClues),
    residual_horizon: {
      remaining_budget: session.remaining_budget, remaining_steps: session.remaining_steps,
      settled_action_keys: session.settled_action_keys, failed_action_keys: session.failed_action_keys
    }
  };
}

function collectResidualObservationGaps(
  input: PlanTaskObservationsInput, contract: TaskContract, settledSet: ReadonlySet<string>,
  gapsByKey: Map<string, TaskObservationGap>, unaddressableClues: Array<Extract<ObservationReadTarget, { kind: "unaddressable_clue" }>>,
  stats: CorpusTokenStats
): void {
  const obsById = new Map(input.observations.map((o) => [o.observation_id, o]));
  const queryTokenSet = new Set((contract.query_tokens ?? []).map((t) => t.toLowerCase()));
  const unreadByRoot = groupUnreadByRoot(input.unread_spans ?? []);
  const exposuresByPin = groupExposuresByPin(input.exposures);
  const exposedSlots = buildExposedSlotKeySet(input.exposures);
  const exposureWorkspaces = [...new Set(input.exposures.map((e) => e.workspace_id))];

  const items: Array<{ obs: GroundedObservation; cited: readonly string[]; distinction: MissingDistinction; disagreement: readonly [string, string] }> = [];
  const seen = new Set<string>();
  const pushItem = (id: string, cited: readonly string[], distinction: MissingDistinction, disagreement: readonly [string, string]): void => {
    const key = `${id}\0${distinction}\0${cited.join(",")}`;
    if (seen.has(key)) return;
    const obs = obsById.get(id);
    if (obs === undefined) return;
    seen.add(key);
    items.push({ obs, cited, distinction, disagreement });
  };

  const res = input.reduction.qualification_residual;
  res.ambiguous_or_undated_temporal_ids.forEach((id) => pushItem(id, [id], "temporal_qualification", ["within_window", "outside_window"]));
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

  for (const item of items) {
    const extracted = extractObservationAnchorTokens(item.obs, queryTokenSet);
    const action = selectRoutableAction({
      obs: item.obs, distinction: item.distinction, anchorTokens: extracted.anchors, keySet: extracted.keySet, stats,
      directoryEntries: input.directory_entries ?? [], unreadByRoot, exposuresByPin, exposedSlots,
      exposureWorkspaces, settledSet, unaddressableClues
    });
    if (action !== null) registerGap(contract.task_revision, item.cited, item.disagreement, item.distinction, action, settledSet, gapsByKey);
  }
}

function collectUnreadSpanGaps(
  input: PlanTaskObservationsInput, contract: TaskContract, settledSet: ReadonlySet<string>, gapsByKey: Map<string, TaskObservationGap>
): void {
  const exposuresByPin = groupExposuresByPin(input.exposures);
  const mergedRangesByPin = buildMergedExposureRangesByPin(exposuresByPin);
  for (const unread of input.unread_spans ?? []) {
    if (unread.next_offset < 0) continue;
    for (const [pinKey, exposures] of exposuresByPin) {
      const rep = exposures[0]!;
      if (rep.root_id !== unread.root_id) continue;
      if (unread.workspace_id !== undefined && rep.workspace_id !== unread.workspace_id) continue;
      if (unread.source_version !== undefined && rep.source_version !== unread.source_version) continue;
      if (unread.content_digest !== undefined && rep.content_digest !== unread.content_digest) continue;
      const merged = mergedRangesByPin.get(pinKey) ?? [];
      if (merged.some((r) => unread.next_offset >= r.start_byte && unread.next_offset < r.end_byte)) continue;
      const action = GapLegalActionSchema.parse({ kind: "open_at", root_id: unread.root_id, byte_offset: unread.next_offset, target: buildPinnedTarget(rep, unread) });
      registerGap(contract.task_revision, [], ["unread_contains_qualifying_evidence", "unread_has_no_qualifying_evidence"], "unread_span", action, settledSet, gapsByKey);
    }
  }
}

function selectRoutableAction(params: Readonly<{
  obs: GroundedObservation; distinction: MissingDistinction; anchorTokens: readonly string[];
  keySet: ReadonlySet<string>; stats: CorpusTokenStats;
  directoryEntries: readonly DirectoryClueEntry[]; unreadByRoot: ReadonlyMap<string, readonly UnreadSpanHint[]>;
  exposuresByPin: ReadonlyMap<string, readonly SourceExposureDescriptor[]>; exposedSlots: ReadonlySet<string>;
  exposureWorkspaces: readonly string[]; settledSet: ReadonlySet<string>;
  unaddressableClues: Array<Extract<ObservationReadTarget, { kind: "unaddressable_clue" }>>;
}>): GapLegalAction | null {
  const { obs, distinction, anchorTokens, keySet, stats, directoryEntries, unreadByRoot, exposuresByPin, exposedSlots, exposureWorkspaces, settledSet, unaddressableClues } = params;
  const usable = stats.n >= 4 ? anchorTokens.filter((t) => keySet.has(t) || ((stats.df.get(t) ?? 0) * 2 < stats.n)) : anchorTokens;
  const dirHits: Array<{ action: GapLegalAction; score: number; index: number }> = [];
  directoryEntries.forEach((entry, index) => {
    const entryTokens = new Set(entry.tokens ?? tokenizeNeutral(`${entry.line} ${entry.opening_quote ?? ""}`));
    const matched = usable.filter((t) => entryTokens.has(t.toLowerCase()));
    if (matched.length === 0 || (keySet.size > 0 && !matched.some((t) => keySet.has(t)))) return;
    const resolved = resolveDirectorySlotIdentity(entry, exposureWorkspaces.length > 0 ? exposureWorkspaces : [obs.workspace_id]);
    if ("reason" in resolved) { unaddressableClues.push(resolved); return; }
    if (exposedSlots.has(canonicalJson([resolved.workspace_id, resolved.delivery_id, entry.label]))) return;
    dirHits.push({
      action: GapLegalActionSchema.parse({
        kind: "open_directory_entry", label: entry.label, matched_tokens: matched,
        target: { kind: "delivery_slot", workspace_id: resolved.workspace_id, delivery_id: resolved.delivery_id, label: entry.label }
      }),
      score: idfScore(matched, stats, keySet), index
    });
  });
  dirHits.sort((a, b) => b.score - a.score || a.index - b.index);
  const candidates: GapLegalAction[] = dirHits.map((h) => h.action);

  const obsPinExposures = exposuresByPin.get(canonicalJson([obs.workspace_id, obs.root_id, obs.source_version, obs.content_digest])) ?? [];
  const obsUnread = (unreadByRoot.get(obs.root_id) ?? []).filter(
    (u) => (u.workspace_id === undefined || u.workspace_id === obs.workspace_id) &&
      (u.source_version === undefined || u.source_version === obs.source_version) &&
      (u.content_digest === undefined || u.content_digest === obs.content_digest)
  );
  for (const unread of obsUnread) {
    const exposure = obsPinExposures[0];
    if (exposure === undefined) continue;
    const target = buildPinnedTarget(exposure, unread);
    const hasAdjacent = unread.has_prev_turn === true || unread.has_next_turn === true;
    const mergedPinRanges = mergeExposureRanges(obsPinExposures);
    const hasOpenAt = unread.next_offset >= 0 && !mergedPinRanges.some((e) => unread.next_offset >= e.start_byte && unread.next_offset < e.end_byte);
    const adj = hasAdjacent ? GapLegalActionSchema.parse({ kind: "adjacent_turns", root_id: unread.root_id, adjacent_turns: 2, target }) : null;
    const open = hasOpenAt ? GapLegalActionSchema.parse({ kind: "open_at", root_id: unread.root_id, byte_offset: unread.next_offset, target }) : null;
    if (distinction === "holder_attribution") {
      if (adj !== null) candidates.push(adj);
      if (open !== null) candidates.push(open);
    } else {
      if (open !== null) candidates.push(open);
      if (adj !== null) candidates.push(adj);
    }
  }

  const bridgeTokens = anchorTokens.slice(0, 6);
  if (bridgeTokens.length > 0) {
    candidates.push(GapLegalActionSchema.parse({ kind: "bridge_recall", query_hint: bridgeTokens.join(" "), bridge_tokens: bridgeTokens }));
  }
  return candidates.find((action) => !settledSet.has(computeActionKey(action))) ?? null;
}

function registerGap(
  taskRevision: string, citedObsIds: readonly string[], disagreement: readonly [string, string],
  distinction: MissingDistinction, legalAction: GapLegalAction, settledSet: ReadonlySet<string>,
  gapsByKey: Map<string, TaskObservationGap>
): void {
  const actionKey = computeActionKey(legalAction);
  if (settledSet.has(actionKey) || gapsByKey.has(actionKey)) return;
  gapsByKey.set(actionKey, TaskObservationGapSchema.parse({
    gap_id: canonicalJson([taskRevision, distinction, actionKey]), action_key: actionKey, task_revision: taskRevision,
    cited_observation_ids: citedObsIds, disagreement: [disagreement[0], disagreement[1]],
    missing_distinction: distinction, legal_action: legalAction, evidence_weight: 0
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
    ? { delivery_id: unread.delivery_id, label: unread.label }
    : exposure.delivery_slot;
  return {
    kind: "pinned_source", workspace_id: exposure.workspace_id, root_id: exposure.root_id,
    source_version: exposure.source_version, content_digest: exposure.content_digest,
    ...(atomicSlot === undefined ? {} : { delivery_id: atomicSlot.delivery_id, label: atomicSlot.label })
  };
}

function resolveDirectorySlotIdentity(
  entry: DirectoryClueEntry, exposureWorkspaces: readonly string[]
): Readonly<{ workspace_id: string; delivery_id: string }> | Extract<ObservationReadTarget, { kind: "unaddressable_clue" }> {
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

function buildMergedExposureRangesByPin(
  exposuresByPin: ReadonlyMap<string, readonly SourceExposureDescriptor[]>
): Map<string, readonly Readonly<{ start_byte: number; end_byte: number }>[]> {
  const out = new Map<string, readonly Readonly<{ start_byte: number; end_byte: number }>[]>();
  for (const [key, list] of exposuresByPin) out.set(key, mergeExposureRanges(list));
  return out;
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

function groupExposuresByPin(exposures: readonly SourceExposureDescriptor[]): Map<string, SourceExposureDescriptor[]> {
  const map = new Map<string, SourceExposureDescriptor[]>();
  for (const exp of exposures) {
    const key = canonicalJson([exp.workspace_id, exp.root_id, exp.source_version, exp.content_digest]);
    const list = map.get(key) ?? [];
    list.push(exp);
    map.set(key, list);
  }
  return map;
}

function groupUnreadByRoot(hints: readonly UnreadSpanHint[]): Map<string, UnreadSpanHint[]> {
  const map = new Map<string, UnreadSpanHint[]>();
  for (const hint of hints) {
    const list = map.get(hint.root_id) ?? [];
    list.push(hint);
    map.set(hint.root_id, list);
  }
  return map;
}

function extractObservationAnchorTokens(
  obs: GroundedObservation, queryTokenSet: ReadonlySet<string>
): Readonly<{ anchors: readonly string[]; keySet: ReadonlySet<string> }> {
  const seen = new Set<string>(), anchors: string[] = [], keySet = new Set<string>();
  const push = (tok: string, asKey: boolean): void => {
    if (tok.length === 0 || queryTokenSet.has(tok) || seen.has(tok)) return;
    seen.add(tok); anchors.push(tok); if (asKey) keySet.add(tok);
  };
  const take = (text: string | undefined, asKey: boolean): void => {
    if (text !== undefined) for (const tok of tokenizeNeutral(text)) push(tok, asKey);
  };
  take(obs.canonical_key, true);
  for (const key of obs.compatibility_keys) take(key, true);
  take(obs.verbatim_text, false);
  return { anchors, keySet };
}

function tokenizeNeutral(text: string): readonly string[] {
  return (text.normalize("NFC").match(NEUTRAL_TOKEN_RE) ?? []).map((t) => t.toLowerCase());
}

function resolveExecutionStatus(session: TaskObservationSession, gaps: readonly TaskObservationGap[], actionCostEstimate: number): TaskExecutionStatus {
  if (session.cancelled) return "cancelled";
  if (session.last_read_failed) return "read_failed";
  if (gaps.length === 0) return "action_exhausted";
  return checkObservationReservation(session, actionCostEstimate).allowed ? "action_available" : "budget_exhausted";
}

function dedupeUnaddressable(clues: readonly Extract<ObservationReadTarget, { kind: "unaddressable_clue" }>[]): readonly Extract<ObservationReadTarget, { kind: "unaddressable_clue" }>[] {
  const seen = new Set<string>();
  const out: Array<Extract<ObservationReadTarget, { kind: "unaddressable_clue" }>> = [];
  for (const clue of clues) {
    const key = canonicalJson(clue);
    if (!seen.has(key)) { seen.add(key); out.push(clue); }
  }
  return out;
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
