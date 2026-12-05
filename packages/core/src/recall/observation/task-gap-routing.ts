import {
  GapLegalActionSchema, bridgeRecallQuery, canonicalJson,
  type BridgeRecallHint, type GapLegalAction, type GroundedObservation, type MissingDistinction,
  type ObservationReadTarget, type PassageDirectoryAttribution, type PhysicalByteInterval, type RoutableObservationReadTarget,
  type SourceExposureDescriptor, type TaskContract
} from "@do-soul/alaya-protocol";
import { isSpanPhysicallyCovered, mergeByteRanges, versionedPinKey, type MergedVersionedIntervalMap } from "./physical-interval-coverage.js";

const NEUTRAL_TOKEN_RE = /\p{Script=Han}+|[\p{L}\p{N}]+/gu;
const HAN_RE = /\p{Script=Han}/u;
const DIGIT_RE = /\p{N}/u;
const INTERROGATIVE_PUNCT_RE = /[?？¿؟]/u;
const NON_DISTINCTIVE_QUERY_TOKENS = new Set(
  "about after again all also am an and are as at be been before being but by can could did do does for from had has have how if in is it its many me more most much my of on one or our please said say she should some than that the their them then there these they this those to up us was we were what when where which who why will with would you your user assistant system".split(" ")
);

export const MAX_DIRECTORY_QUERY_TOKENS = 256;
export type CorpusTokenStats = Readonly<{ n: number; df: ReadonlyMap<string, number>; idf: (t: string) => number }>;
export type UnaddressableClue = Extract<ObservationReadTarget, { kind: "unaddressable_clue" }>;
export type { BridgeRecallHint };
type NavigationPin = Required<Pick<PhysicalByteInterval, "workspace_id" | "root_id" | "source_version" | "content_digest">>;

export type DirectoryClueLike = Readonly<{
  label: string; line: string; opening_quote?: string;
  delivery_id?: string; workspace_id?: string; tokens?: readonly string[];
  statement_ids?: readonly string[];
  recorded_at?: string;
  // Bound by the host from the member index paired with the decoded delivery.
  opening?: Readonly<{ pin: NavigationPin; start_byte: number; end_byte?: number }>;
}>;
export type UnreadSpanLike = Readonly<{
  root_id: string; next_offset: number | null; workspace_id?: string; source_version?: string; content_digest?: string;
  label?: string; delivery_id?: string; has_prev_turn?: boolean; has_next_turn?: boolean;
  unpinned_public_slot?: true;
}>;
export type RouteCtx = Readonly<{
  queryTokens: readonly string[]; unreadByRoot: ReadonlyMap<string, readonly UnreadSpanLike[]>;
  exposuresByPin: ReadonlyMap<string, readonly SourceExposureDescriptor[]>; exposedSlots: ReadonlySet<string>;
  exposureWorkspaces: readonly string[]; directoryEntries: readonly DirectoryClueLike[];
  isSettled: (action: GapLegalAction) => boolean; actionIdentity: (action: GapLegalAction) => string;
  unaddressableClues: UnaddressableClue[]; stats: CorpusTokenStats;
  defaultWorkspaceId?: string;
  incumbentCoverage: MergedVersionedIntervalMap;
  discoveryCoverage: MergedVersionedIntervalMap;
}>;

export function tokenizeNeutral(text: string): readonly string[] {
  return (text.normalize("NFC").match(NEUTRAL_TOKEN_RE) ?? []).map((t) => t.toLowerCase()).filter((t) => t.length >= 2 || HAN_RE.test(t) || DIGIT_RE.test(t));
}

export function hintDirectoryTokens(bridgeHints?: readonly BridgeRecallHint[]): string[] {
  return [...new Set((bridgeHints ?? []).slice(0, 8)
    .flatMap((hint) => [...hint.bridge_tokens.slice(0, 16), hint.query_hint]).flatMap(tokenizeNeutral))].slice(0, 64);
}

export function directoryQueryTokens(contract: TaskContract, bridgeHints?: readonly BridgeRecallHint[]): string[] {
  return [...new Set([
    ...(contract.query_tokens ?? []),
    ...(contract.premise_goals ?? []).flatMap((goal) => goal.focus_tokens ?? []),
    ...hintDirectoryTokens(bridgeHints)
  ].flatMap(tokenizeNeutral))].slice(0, MAX_DIRECTORY_QUERY_TOKENS);
}

export function buildCorpusTokenStats(
  exposures: readonly SourceExposureDescriptor[], directoryEntries: readonly DirectoryClueLike[]
): CorpusTokenStats {
  return computeCorpusTokenStats([...exposures.map((e) => e.text), ...directoryEntries.map((d) => `${d.line} ${d.opening_quote ?? ""}`)]);
}

export function computeCorpusTokenStats(docs: readonly string[]): CorpusTokenStats {
  const df = new Map<string, number>();
  for (const doc of docs) for (const t of new Set(tokenizeNeutral(doc))) df.set(t, (df.get(t) ?? 0) + 1);
  const n = docs.length;
  return { n, df, idf: (t) => Math.log((n + 1) / ((df.get(t) ?? 0) + 1)) };
}

function idfScore(tokens: readonly string[], stats: CorpusTokenStats, keySet?: ReadonlySet<string>): number {
  return tokens.reduce((s, t) => s + stats.idf(t) * (keySet?.has(t) ? 3 : 1), 0);
}

export function isDistinctiveInCorpus(t: string, stats: CorpusTokenStats): boolean {
  if (stats.n >= 8) return (stats.df.get(t) ?? 0) * 3 < stats.n;
  return stats.n < 4 || (stats.df.get(t) ?? 0) * 2 < stats.n;
}

export function isTaskDistinctionToken(token: string): boolean {
  return !NON_DISTINCTIVE_QUERY_TOKENS.has(token);
}

function filterDistinctive(tokens: readonly string[], stats: CorpusTokenStats): string[] {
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
  docTokens: ReadonlySet<string>, rawQuery: readonly string[], stats: CorpusTokenStats,
  mode: "directory" | "task_distinction" = "directory"
): Readonly<{ matched: string[]; score: number; hasDistinctive: boolean }> {
  const matched: string[] = [];
  const docs = [...docTokens];
  let score = 0, hasDistinctive = false;
  for (const qt of rawQuery) {
    const strict = mode === "task_distinction";
    const { hit, distinctive } = strict ? bestTaskDistinctionHit(qt, docs, stats) : {
      hit: docs.find((dt) => tokensMorphologicallyClose(qt, dt)), distinctive: isDistinctiveInCorpus(qt, stats)
    };
    if (hit === undefined) continue;
    if (distinctive) hasDistinctive = true;
    matched.push(qt);
    score += (distinctive ? 1 : 0.01) * stats.idf(hit);
  }
  return { matched: matched.slice(0, 64), score, hasDistinctive };
}

function bestTaskDistinctionHit(query: string, tokens: readonly string[], stats: CorpusTokenStats) {
  const distinctiveQuery = isTaskDistinctionToken(query);
  let hit: string | undefined, distinctive = false, rank = -1, idf = -1;
  for (const token of tokens) {
    if (!tokensMorphologicallyClose(query, token)) continue;
    const distinct = distinctiveQuery && isTaskDistinctionToken(token) && isDistinctiveInCorpus(token, stats);
    const tokenRank = (distinct ? 2 : 0) + (token === query ? 1 : 0);
    const tokenIdf = stats.idf(token);
    if (tokenRank < rank || (tokenRank === rank && tokenIdf <= idf)) continue;
    hit = token; distinctive = distinct; rank = tokenRank; idf = tokenIdf;
  }
  return { hit, distinctive };
}

export function exposureHasInterrogativePrompt(exposures: readonly SourceExposureDescriptor[]): boolean {
  return exposures.some((e) => INTERROGATIVE_PUNCT_RE.test(e.text));
}

function canonicalPinnedActionTarget(target: RoutableObservationReadTarget): RoutableObservationReadTarget {
  return target.kind !== "pinned_source" ? target : {
    kind: "pinned_source",
    workspace_id: target.workspace_id,
    root_id: target.root_id,
    source_version: target.source_version,
    content_digest: target.content_digest
  };
}

/** Canonical action key excluding non-coordinate metadata like matched_tokens or shifting delivery slot labels. */
export function computeActionKey(action: GapLegalAction): string {
  switch (action.kind) {
    case "open_directory_entry": return directoryActionKey(action.target);
    case "open_at": return canonicalJson(["open_at", action.root_id, action.byte_offset, canonicalPinnedActionTarget(action.target)]);
    case "adjacent_turns": return canonicalJson(["adjacent_turns", action.root_id, action.adjacent_turns, canonicalPinnedActionTarget(action.target),
      ...(action.adjacent_window === undefined ? [] : [action.adjacent_window, action.byte_budget ?? null])]);
    case "bridge_recall": return canonicalJson(["bridge_recall", bridgeRecallQuery(action)]);
  }
}

export function byteWindowAdjacency(root_id: string, target: RoutableObservationReadTarget): GapLegalAction {
  return GapLegalActionSchema.parse({ kind: "adjacent_turns", root_id, adjacent_turns: 2, adjacent_window: "byte_budget", byte_budget: 1_536, target });
}

export function directoryActionKey(target: RoutableObservationReadTarget): string {
  return canonicalJson(["open_directory_entry", target]);
}

export function directoryOpeningWindow(attribution: PassageDirectoryAttribution | undefined): Readonly<{ start_byte: number; end_byte?: number }> {
  if (attribution?.status !== "quoted") return { start_byte: 0 };
  const start = attribution.start_byte ?? 0;
  return {
    start_byte: start,
    ...(attribution.end_byte === undefined || attribution.end_byte <= start ? {} : { end_byte: attribution.end_byte })
  };
}

export function directoryOpeningActionKey(entry: DirectoryClueLike): string | undefined {
  const opening = entry.opening;
  if (opening === undefined) return undefined;
  if (opening.end_byte !== undefined) {
    return canonicalJson(["open_directory_window", versionedPinKey(opening.pin), opening.start_byte, opening.end_byte]);
  }
  return computeActionKey({
    kind: "open_at", root_id: opening.pin.root_id, byte_offset: opening.start_byte,
    target: { kind: "pinned_source", ...opening.pin }
  });
}

export function isDirectoryOpeningExposed(
  entry: DirectoryClueLike, coverage: MergedVersionedIntervalMap,
  defaultWorkspaceId = ""
): boolean {
  const opening = entry.opening;
  if (opening?.end_byte === undefined || opening.end_byte <= opening.start_byte) return false;
  return isSpanPhysicallyCovered({ ...opening.pin, abs_start: opening.start_byte, abs_end: opening.end_byte }, coverage, defaultWorkspaceId);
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
  const { stats, directoryEntries, unreadByRoot, exposuresByPin, exposedSlots, exposureWorkspaces, isSettled, unaddressableClues } = route;
  const effectiveKeySet = new Set(filterDistinctive([...keySet], stats));
  const usable = anchorTokens.filter((t) => effectiveKeySet.has(t) || isDistinctiveInCorpus(t, stats));
  const dirHits: Array<{ action: GapLegalAction; score: number; index: number }> = [];
  directoryEntries.forEach((entry, index) => {
    const entryTokens = new Set(entry.tokens ?? tokenizeNeutral(`${entry.line} ${entry.opening_quote ?? ""}`));
    const matched = usable.filter((t) => [...entryTokens].some((et) => tokensMorphologicallyClose(t, et)));
    if (matched.length === 0 || (effectiveKeySet.size > 0 && !matched.some((t) => effectiveKeySet.has(t)))) return;
    const resolved = resolveDirectorySlotIdentity(entry, exposureWorkspaces.length > 0 ? exposureWorkspaces : [obs.workspace_id]);
    if ("reason" in resolved) { unaddressableClues.push(resolved); return; }
    if (exposedSlots.has(canonicalJson([resolved.workspace_id, resolved.delivery_id, entry.label])) ||
      isDirectoryOpeningExposed(entry, route.incumbentCoverage, route.defaultWorkspaceId)) return;
    dirHits.push({
      action: GapLegalActionSchema.parse({ kind: "open_directory_entry", label: entry.label, matched_tokens: matched.slice(0, 64), target: { kind: "delivery_slot", workspace_id: resolved.workspace_id, delivery_id: resolved.delivery_id, label: entry.label } }),
      score: idfScore(matched, stats, effectiveKeySet), index
    });
  });
  dirHits.sort((a, b) => b.score - a.score || a.index - b.index);
  const dirActions = dirHits.map((h) => h.action), openList: GapLegalAction[] = [], adjList: GapLegalAction[] = [];
  const obsPinExposures = exposuresByPin.get(versionedPinKey(obs, route.defaultWorkspaceId)) ?? [];
  const obsUnread = (unreadByRoot.get(obs.root_id) ?? []).filter((u) => (u.workspace_id === undefined || u.workspace_id === obs.workspace_id) &&
    (u.source_version === undefined || u.source_version === obs.source_version) && (u.content_digest === undefined || u.content_digest === obs.content_digest));
  for (const unread of obsUnread) {
    const exposure = obsPinExposures[0];
    if (exposure === undefined) continue;
    const target = buildUnreadTarget(unread, exposure, route.defaultWorkspaceId || obs.workspace_id);
    if (target === undefined) continue;
    const offset = unread.next_offset;
    if (offset !== null && offset >= 0 && !mergeByteRanges(obsPinExposures).some((e) => offset >= e.start_byte && offset < e.end_byte)) {
      openList.push(GapLegalActionSchema.parse({ kind: "open_at", root_id: unread.root_id, byte_offset: offset, target }));
    }
    if (unread.has_prev_turn === true || unread.has_next_turn === true) {
      adjList.push(byteWindowAdjacency(unread.root_id, target));
    }
  }
  const localCandidates: GapLegalAction[] = distinction === "holder_attribution"
    ? [...adjList, ...openList, ...dirActions] : [...openList, ...dirActions, ...adjList];
  const local = localCandidates.find((action) => !isSettled(action)) ?? null;

  let bridge: GapLegalAction | null = null;
  const needsCrossSourceBridge =
    local === null || distinction !== "temporal_qualification" || obs.subject_match !== "true" || obs.category_match !== "true";
  if (anchorTokens.length > 0 && needsCrossSourceBridge) {
    const bridgeTokens = [...effectiveKeySet, ...anchorTokens.filter((t) => !effectiveKeySet.has(t))].slice(0, 6);
    const candidate = GapLegalActionSchema.parse({ kind: "bridge_recall", query_hint: bridgeTokens.join(" "), bridge_tokens: bridgeTokens });
    if (!isSettled(candidate)) bridge = candidate;
  }
  return { local, bridge };
}

export function buildPinnedTarget(
  pin: NavigationPin & Pick<SourceExposureDescriptor, "delivery_slot">, unread: UnreadSpanLike, defaultWorkspaceId = ""
): RoutableObservationReadTarget {
  const atomicSlot = unread.delivery_id !== undefined && unread.label !== undefined
    ? { delivery_id: unread.delivery_id, label: unread.label } : pin.delivery_slot;
  return {
    kind: "pinned_source", workspace_id: pin.workspace_id || defaultWorkspaceId, root_id: pin.root_id,
    source_version: pin.source_version, content_digest: pin.content_digest,
    ...(atomicSlot === undefined ? {} : { delivery_id: atomicSlot.delivery_id, label: atomicSlot.label })
  };
}

export function buildUnreadTarget(
  unread: UnreadSpanLike, exposure?: SourceExposureDescriptor, defaultWorkspaceId = ""
): RoutableObservationReadTarget | undefined {
  if (unread.unpinned_public_slot === true) {
    return unread.workspace_id === undefined || unread.delivery_id === undefined || unread.label === undefined ? undefined
      : { kind: "delivery_slot", workspace_id: unread.workspace_id, delivery_id: unread.delivery_id, label: unread.label };
  }
  if (exposure !== undefined) return buildPinnedTarget(exposure, unread, defaultWorkspaceId);
  if (unread.workspace_id === undefined || unread.source_version === undefined || unread.content_digest === undefined) return undefined;
  return buildPinnedTarget({ ...unread, workspace_id: unread.workspace_id,
    source_version: unread.source_version, content_digest: unread.content_digest }, unread, defaultWorkspaceId);
}

export function resolveDirectorySlotIdentity(
  entry: DirectoryClueLike, exposureWorkspaces: readonly string[]
): Readonly<{ workspace_id: string; delivery_id: string }> | UnaddressableClue {
  if (entry.delivery_id === undefined) return { kind: "unaddressable_clue", label: entry.label, reason: "missing_delivery_id" };
  if (entry.workspace_id !== undefined) return { workspace_id: entry.workspace_id, delivery_id: entry.delivery_id };
  if (exposureWorkspaces.length === 1) return { workspace_id: exposureWorkspaces[0]!, delivery_id: entry.delivery_id };
  return { kind: "unaddressable_clue", label: entry.label, reason: exposureWorkspaces.length === 0 ? "missing_workspace_id" : "ambiguous_workspace_id" };
}

export function buildExposedSlotKeySet(exposures: readonly SourceExposureDescriptor[], defaultWorkspaceId = ""): Set<string> {
  const set = new Set<string>();
  for (const exp of exposures) {
    if (exp.delivery_slot !== undefined) set.add(canonicalJson([exp.workspace_id ?? defaultWorkspaceId, exp.delivery_slot.delivery_id, exp.delivery_slot.label]));
  }
  return set;
}
