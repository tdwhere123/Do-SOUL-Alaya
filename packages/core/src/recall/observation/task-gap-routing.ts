import {
  GapLegalActionSchema, canonicalJson,
  type GapLegalAction, type GroundedObservation, type MissingDistinction,
  type ObservationReadTarget, type RoutableObservationReadTarget,
  type SourceExposureDescriptor, type TaskContract
} from "@do-soul/alaya-protocol";
import { matchesPremiseGoal, normalizeBindingValue, readJoinDomainValue } from "./premise-bindings.js";

const NEUTRAL_TOKEN_RE = /\p{Script=Han}+|[\p{L}\p{N}]+/gu;
const HAN_RE = /\p{Script=Han}/u;
const DIGIT_RE = /\p{N}/u;
const INTERROGATIVE_PUNCT_RE = /[?？¿؟]/u;

export type CorpusTokenStats = Readonly<{ n: number; df: ReadonlyMap<string, number>; idf: (t: string) => number }>;
export type UnaddressableClue = Extract<ObservationReadTarget, { kind: "unaddressable_clue" }>;
export type BridgeRecallHint = Readonly<{ query_hint: string; bridge_tokens: readonly string[] }>;

export type DirectoryClueLike = Readonly<{
  label: string; line: string; opening_quote?: string;
  delivery_id?: string; workspace_id?: string; tokens?: readonly string[];
}>;
export type UnreadSpanLike = Readonly<{
  root_id: string; next_offset: number; workspace_id?: string; source_version?: string; content_digest?: string;
  label?: string; delivery_id?: string; has_prev_turn?: boolean; has_next_turn?: boolean;
}>;
export type RouteCtx = Readonly<{
  queryTokens: readonly string[]; unreadByRoot: ReadonlyMap<string, readonly UnreadSpanLike[]>;
  exposuresByPin: ReadonlyMap<string, readonly SourceExposureDescriptor[]>; exposedSlots: ReadonlySet<string>;
  exposureWorkspaces: readonly string[]; directoryEntries: readonly DirectoryClueLike[];
  settledSet: ReadonlySet<string>; unaddressableClues: UnaddressableClue[]; stats: CorpusTokenStats;
}>;

export function tokenizeNeutral(text: string): readonly string[] {
  return (text.normalize("NFC").match(NEUTRAL_TOKEN_RE) ?? []).map((t) => t.toLowerCase()).filter((t) => t.length >= 2 || HAN_RE.test(t) || DIGIT_RE.test(t));
}

export function buildCorpusTokenStats(
  exposures: readonly SourceExposureDescriptor[], directoryEntries: readonly DirectoryClueLike[]
): CorpusTokenStats {
  const docs = [...exposures.map((e) => e.text), ...directoryEntries.map((d) => `${d.line} ${d.opening_quote ?? ""}`)];
  const df = new Map<string, number>();
  for (const doc of docs) for (const t of new Set(tokenizeNeutral(doc))) df.set(t, (df.get(t) ?? 0) + 1);
  const n = docs.length;
  return { n, df, idf: (t) => Math.log((n + 1) / ((df.get(t) ?? 0) + 1)) };
}

export function idfScore(tokens: readonly string[], stats: CorpusTokenStats, keySet?: ReadonlySet<string>): number {
  return tokens.reduce((s, t) => s + stats.idf(t) * (keySet?.has(t) ? 3 : 1), 0);
}

export function isDistinctiveInCorpus(t: string, stats: CorpusTokenStats): boolean {
  if (stats.n >= 8) return (stats.df.get(t) ?? 0) * 3 < stats.n;
  return stats.n < 4 || (stats.df.get(t) ?? 0) * 2 < stats.n;
}

export function filterDistinctive(tokens: readonly string[], stats: CorpusTokenStats): string[] {
  const uniq = [...new Set(tokens)], kept = uniq.filter((t) => isDistinctiveInCorpus(t, stats));
  return kept.length > 0 || uniq.length === 0 ? kept : [uniq.reduce((a, b) => ((stats.df.get(a) ?? 0) <= (stats.df.get(b) ?? 0) ? a : b))];
}

export function tokensMorphologicallyClose(a: string, b: string): boolean {
  if (a === b) return true;
  if (HAN_RE.test(a) || HAN_RE.test(b) || Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 3) return false;
  let i = 0, min = Math.min(a.length, b.length);
  while (i < min && a.charCodeAt(i) === b.charCodeAt(i)) i += 1;
  return i >= 4;
}

export function scoreQueryMatch(
  docTokens: ReadonlySet<string>, rawQuery: readonly string[], stats: CorpusTokenStats
): Readonly<{ matched: string[]; score: number; hasDistinctive: boolean }> {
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

export function exposureHasInterrogativePrompt(exposures: readonly SourceExposureDescriptor[]): boolean {
  return exposures.some((e) => INTERROGATIVE_PUNCT_RE.test(e.text));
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

/**
 * Multi-action residual router: returns both the best un-settled local action (`open_at`, `open_directory_entry`,
 * or `adjacent_turns`) AND an un-settled operand-seeded `bridge_recall` so cross-session hops are never starved.
 */
export function selectRoutableActions(params: Readonly<{
  obs: GroundedObservation; distinction: MissingDistinction; anchorTokens: readonly string[];
  keySet: ReadonlySet<string>; route: RouteCtx;
}>): Readonly<{ local: GapLegalAction | null; bridge: GapLegalAction | null }> {
  const { obs, distinction, anchorTokens, keySet, route } = params;
  const { stats, directoryEntries, unreadByRoot, exposuresByPin, exposedSlots, exposureWorkspaces, settledSet, unaddressableClues } = route;
  const effectiveKeySet = new Set(filterDistinctive([...keySet], stats));
  const usable = anchorTokens.filter((t) => effectiveKeySet.has(t) || isDistinctiveInCorpus(t, stats));
  const dirHits: Array<{ action: GapLegalAction; score: number; index: number }> = [];
  directoryEntries.forEach((entry, index) => {
    const entryTokens = new Set(entry.tokens ?? tokenizeNeutral(`${entry.line} ${entry.opening_quote ?? ""}`));
    const matched = usable.filter((t) => [...entryTokens].some((et) => tokensMorphologicallyClose(t, et)));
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
  const localCandidates: GapLegalAction[] = distinction === "holder_attribution"
    ? [...adjList, ...openList, ...dirActions] : [...openList, ...dirActions, ...adjList];
  const local = localCandidates.find((action) => !settledSet.has(computeActionKey(action))) ?? null;

  let bridge: GapLegalAction | null = null;
  const needsCrossSourceBridge =
    local === null || distinction !== "temporal_qualification" || obs.subject_match !== "true" || obs.category_match !== "true";
  if (anchorTokens.length > 0 && needsCrossSourceBridge) {
    const bridgeTokens = [...effectiveKeySet, ...anchorTokens.filter((t) => !effectiveKeySet.has(t))].slice(0, 6);
    const candidate = GapLegalActionSchema.parse({ kind: "bridge_recall", query_hint: bridgeTokens.join(" "), bridge_tokens: bridgeTokens });
    if (!settledSet.has(computeActionKey(candidate))) bridge = candidate;
  }
  return { local, bridge };
}

/** Synthesizes explicit caller bridge hints, unwitnessed premise subgoals, and relational semi-join counterpart probes. */
export function collectOpenScopeBridgeActions(params: Readonly<{
  contract: TaskContract; observations: readonly GroundedObservation[]; scopeStatus: "open" | "exhausted_under_contract";
  route: RouteCtx; bridgeHints?: readonly BridgeRecallHint[]; allowOpenScopeBridge?: boolean;
}>): Readonly<{ urgent: readonly GapLegalAction[]; fallback: readonly GapLegalAction[] }> {
  const { contract, observations, scopeStatus, route, bridgeHints, allowOpenScopeBridge } = params;
  const confirmedObs = observations.filter((o) => o.subject_match === "true" && o.category_match === "true");
  const allGoals = contract.premise_goals ?? [];
  const joinCounts = new Map<string, number>();
  for (const goal of allGoals) {
    for (const v of new Set(goal.join_vars)) joinCounts.set(v, (joinCounts.get(v) ?? 0) + 1);
  }
  const sharedJoinVars = [...joinCounts.entries()].filter(([, c]) => c > 1).map(([v]) => v);
  const unwitnessed = allGoals.filter((goal) => !confirmedObs.some((obs) =>
    matchesPremiseGoal(obs, goal, allGoals) &&
    (goal.join_vars ?? []).filter((v) => sharedJoinVars.includes(v)).every((v) => readJoinDomainValue(obs.bindings, v) !== undefined)
  ));
  const counterpartProbes = scopeStatus === "open" && sharedJoinVars.length > 0
    ? buildSemiJoinCounterpartProbes(allGoals, sharedJoinVars, confirmedObs) : [];
  const preferBridge = confirmedObs.length === 0 || unwitnessed.length > 0 || counterpartProbes.length > 0 ||
    (sharedJoinVars.length > 0 && contract.objective.kind === "enumerate");
  const urgent: GapLegalAction[] = [];
  const fallback: GapLegalAction[] = [];
  const addBridge = (queryHint: string, tokens: readonly string[]): void => {
    if (queryHint.length === 0 || tokens.length === 0) return;
    const action = GapLegalActionSchema.parse({ kind: "bridge_recall", query_hint: queryHint, bridge_tokens: tokens });
    if (!route.settledSet.has(computeActionKey(action))) (preferBridge ? urgent : fallback).push(action);
  };

  if (scopeStatus === "open") {
    for (const goal of unwitnessed) {
      const focusTokens = [...new Set((goal.focus_tokens ?? []).map(normalizeBindingValue).filter(Boolean))];
      const reqTokens = focusTokens.length > 0 ? [] : Object.values(goal.required_bindings ?? {}).flatMap(tokenizeNeutral).filter((t) => t !== "caller");
      const tokens = [...new Set([...reqTokens, ...focusTokens])].slice(0, 8);
      addBridge(tokens.join(" "), tokens);
    }
  }

  for (const rawHint of bridgeHints ?? []) {
    const toks = [...new Set(rawHint.bridge_tokens.flatMap((t) => tokenizeNeutral(t)))].slice(0, 12);
    addBridge(rawHint.query_hint.trim(), toks);
  }

  if (scopeStatus === "open") {
    for (const probe of counterpartProbes) addBridge(probe.join(" "), probe);
  }

  if (allowOpenScopeBridge === true && scopeStatus === "open" && route.queryTokens.length > 0) {
    const distinctive = filterDistinctive(route.queryTokens, route.stats).slice(0, 8);
    addBridge(distinctive.join(" "), distinctive);
  }
  return { urgent, fallback };
}

function buildSemiJoinCounterpartProbes(
  allGoals: readonly NonNullable<TaskContract["premise_goals"]>[number][],
  sharedJoinVars: readonly string[],
  confirmedObs: readonly GroundedObservation[]
): readonly (readonly string[])[] {
  const valuesByGoal = allGoals.map((goal) => {
    const set = new Set<string>();
    for (const obs of confirmedObs) {
      if (!matchesPremiseGoal(obs, goal, allGoals)) continue;
      for (const jv of sharedJoinVars) {
        const val = readJoinDomainValue(obs.bindings, jv);
        if (val !== undefined) set.add(val);
      }
    }
    return set;
  });
  const probes: string[][] = [];
  for (let targetIdx = 0; targetIdx < allGoals.length; targetIdx += 1) {
    const targetGoal = allGoals[targetIdx]!;
    const targetSeen = valuesByGoal[targetIdx]!;
    const actorTokens = Object.values(targetGoal.required_bindings ?? {}).flatMap(tokenizeNeutral).filter((t) => t !== "caller");
    const unseenVals = new Set<string>();
    valuesByGoal.forEach((otherSet, otherIdx) => {
      if (otherIdx === targetIdx) return;
      for (const v of otherSet) if (!targetSeen.has(v)) unseenVals.add(v);
    });
    for (const val of [...unseenVals].slice(0, 1)) {
      const valTokens = tokenizeNeutral(val);
      const combined = [...new Set([...actorTokens, ...valTokens, ...(targetGoal.focus_tokens ?? []).slice(0, 2)])].slice(0, 6);
      if (combined.length >= 2) probes.push(combined);
    }
  }
  return probes;
}

export function buildPinnedTarget(exposure: SourceExposureDescriptor, unread: UnreadSpanLike): RoutableObservationReadTarget {
  const atomicSlot = unread.delivery_id !== undefined && unread.label !== undefined
    ? { delivery_id: unread.delivery_id, label: unread.label } : exposure.delivery_slot;
  return {
    kind: "pinned_source", workspace_id: exposure.workspace_id, root_id: exposure.root_id,
    source_version: exposure.source_version, content_digest: exposure.content_digest,
    ...(atomicSlot === undefined ? {} : { delivery_id: atomicSlot.delivery_id, label: atomicSlot.label })
  };
}

export function resolveDirectorySlotIdentity(
  entry: DirectoryClueLike, exposureWorkspaces: readonly string[]
): Readonly<{ workspace_id: string; delivery_id: string }> | UnaddressableClue {
  if (entry.delivery_id === undefined) return { kind: "unaddressable_clue", label: entry.label, reason: "missing_delivery_id" };
  if (entry.workspace_id !== undefined) return { workspace_id: entry.workspace_id, delivery_id: entry.delivery_id };
  if (exposureWorkspaces.length === 1) return { workspace_id: exposureWorkspaces[0]!, delivery_id: entry.delivery_id };
  return { kind: "unaddressable_clue", label: entry.label, reason: exposureWorkspaces.length === 0 ? "missing_workspace_id" : "ambiguous_workspace_id" };
}

export function buildExposedSlotKeySet(exposures: readonly SourceExposureDescriptor[]): Set<string> {
  const set = new Set<string>();
  for (const exp of exposures) {
    if (exp.delivery_slot !== undefined) set.add(canonicalJson([exp.workspace_id, exp.delivery_slot.delivery_id, exp.delivery_slot.label]));
  }
  return set;
}

export function mergeExposureRanges(exposures: readonly SourceExposureDescriptor[]): readonly Readonly<{ start_byte: number; end_byte: number }>[] {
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
