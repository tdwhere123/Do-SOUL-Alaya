import { SOURCE_DISCLOSURE_DELTA_CODEC_VERSION, SourceDisclosureSchema, decodePageSourceDisclosure, sourceDisclosure, type PhysicalByteInterval, type SourceDisclosure } from "@do-soul/alaya-protocol";
import { versionedPinKey } from "@do-soul/alaya-core";
import type { QaDeliveredCandidate } from "./qa-harness.js";
import { resolveDialogueSpeaker } from "./qa-answer-context.js";
import { asPublicRecord, collectResponseRows, extractVerifiableRowFragments, sourceTargetOf, toQaPublicPassage, verifiableRowIntervals } from "./qa-public-recall.js";
import {
  buildCandidateSourceSegments, clampHighSurrogateBoundary, compactTextWithSegments, extractProtectedProofCharRanges,
  formatIsoWithUtcWeekday, mergeContainedSourceSegments, projectSegmentsThroughContentEdit, type QaContentKeptRange
} from "./qa-visible-calculation.js";

export { formatIsoWithUtcWeekday };

const SESSION_TURN_RE = /^(.+):r(\d+)$/u;
const SPEAKER_TURN_SPLIT_RE = /(?=\n(?:User|Assistant):\s)/u;
const MAX_PASSAGE_PACK_CHARS = 46_000, MAX_PACKED_PASSAGES = 144, ASSISTANT_BOILERPLATE_CAP_CHARS = 22_000, TOP_TIER1_VERBATIM_COUNT = 4;
const COMPACT_TRIGGER_CHARS = 1_300, COMPACT_HEAD_CHARS = 860, COMPACT_TAIL_CHARS = 300;
const USER_TURN_VERBATIM_LIMIT = 1_600, USER_TURN_HEAD_CHARS = 1_050, USER_TURN_TAIL_CHARS = 380;
const LOWER_ASST_LIMIT = 700, LOWER_ASST_HEAD = 460, LOWER_ASST_TAIL = 190;
const PROTECTED_ASST_LIMIT = 2_600, PROTECTED_ASST_HEAD = 1_850, PROTECTED_ASST_TAIL = 550;

export interface QaPublicPassage extends QaDeliveredCandidate {
  readonly source_time?: { readonly kind: "known"; readonly at: string } | { readonly kind: "unknown"; readonly reason: string };
  readonly source_disclosure?: unknown;
  readonly recorded_at?: string | null;
}
export interface PackDeliveredPassagesInput {
  readonly finalRecall: unknown; readonly initialRecall?: unknown; readonly pointerResponses?: readonly unknown[];
  readonly bridgeResponses?: readonly unknown[]; readonly fallbackAccumulated?: readonly unknown[];
  readonly admittedRootIds?: ReadonlySet<string>; readonly openedSlotKeys?: ReadonlySet<string>;
  readonly recoverableOperandPins?: readonly PhysicalByteInterval[];
  readonly openedSlotCoverage?: ReadonlyMap<string, Readonly<{ completeFromZero: boolean; intervals: readonly { start: number; end: number }[] }>>;
  readonly workspaceId?: string; readonly maxPackedPassages?: number; readonly passageCharBudget?: number;
}
export interface PackedDeliveredPassages {
  readonly passages: QaDeliveredCandidate[]; readonly deliveredIntervals: PhysicalByteInterval[];
  readonly tierByObjectId: ReadonlyMap<string, 0 | 1 | 2>; readonly pinnedObjectIds: ReadonlySet<string>;
}
interface NormalizedResponseRow {
  readonly candidate: QaDeliveredCandidate; readonly row: Record<string, unknown>;
  readonly target: Record<string, unknown> | undefined; readonly rootId: string | undefined;
  readonly intervals: readonly { start: number; end: number }[];
}
interface StagedPassageEntry {
  readonly candidate: QaDeliveredCandidate; readonly rootId: string | undefined; readonly pinKey: string | undefined;
  readonly tier: 0 | 1 | 2; readonly discoveryOrder: number; readonly byteStart: number;
  readonly sessionPrefix: string | undefined; readonly turnIndex: number | undefined;
}

export function normalizePublicQaPassages(delivered: readonly QaPublicPassage[]): QaDeliveredCandidate[] {
  const decodedDisclosures = decodePageDisclosures(delivered);
  return delivered.map((candidate, index) => {
    const eventDate = resolveCandidateEventDate(candidate, decodedDisclosures[index]);
    const sessionId = resolveCandidateSessionId(candidate, decodedDisclosures[index]);
    const speaker = typeof candidate.speaker === "string" && candidate.speaker.trim().length > 0 ? candidate.speaker.trim() : candidate.speaker;
    return {
      objectId: candidate.objectId, content: candidate.content,
      ...(candidate.objectKind === undefined ? {} : { objectKind: candidate.objectKind }),
      ...(sessionId === undefined ? {} : { sessionId }), ...(speaker === undefined ? {} : { speaker }),
      ...(candidate.sourceRank === undefined ? {} : { sourceRank: candidate.sourceRank }),
      ...(eventDate === undefined ? {} : { eventDate }),
      ...(candidate.sourceSegments === undefined ? {} : { sourceSegments: candidate.sourceSegments })
    };
  });
}

export function packDeliveredPassagesForReader(input: PackDeliveredPassagesInput): PackedDeliveredPassages {
  const hasRoundBreakdown = input.initialRecall !== undefined || (input.pointerResponses?.length ?? 0) > 0 || (input.bridgeResponses?.length ?? 0) > 0;
  const { staged, deliveredIntervals } = stagePassagesForPacking(input, hasRoundBreakdown);
  const grouped = deduplicateContainedPassages(orderBySessionGroups(staged));
  const ordered = hasRoundBreakdown ? boundOrderedPassages(grouped, input.maxPackedPassages ?? MAX_PACKED_PASSAGES) : grouped;
  const tierByObjectId = new Map<string, 0 | 1 | 2>(), pinnedObjectIds = new Set<string>();
  for (const entry of ordered) {
    const prev = tierByObjectId.get(entry.candidate.objectId);
    if (prev === undefined || entry.tier < prev) tierByObjectId.set(entry.candidate.objectId, entry.tier);
    if (entry.rootId !== undefined) pinnedObjectIds.add(entry.candidate.objectId);
  }
  const basePassages = ordered.map((entry, idx) =>
    hasRoundBreakdown ? { ...entry.candidate, sourceRank: entry.candidate.sourceRank ?? idx + 1 } : entry.candidate
  );
  const passages = input.passageCharBudget === undefined
    ? basePassages
    : compactLowerTierDistractors(basePassages, tierByObjectId, input.passageCharBudget, input.recoverableOperandPins, input.workspaceId);
  return { passages, deliveredIntervals, tierByObjectId, pinnedObjectIds };
}

function sameTurnOrDate(a: StagedPassageEntry, b: StagedPassageEntry): boolean {
  if (a.rootId !== undefined && b.rootId === undefined) return false;
  if (a.rootId !== undefined && b.rootId !== undefined) return a.rootId === b.rootId && a.pinKey === b.pinKey;
  if (a.sessionPrefix !== undefined && b.sessionPrefix !== undefined && a.turnIndex !== undefined && b.turnIndex !== undefined) {
    return a.sessionPrefix === b.sessionPrefix && a.turnIndex === b.turnIndex;
  }
  const sessOf = (e: StagedPassageEntry) => e.sessionPrefix ?? (typeof e.candidate.sessionId === "string" && e.candidate.sessionId.trim().length > 0 ? e.candidate.sessionId.trim() : undefined);
  const sessA = sessOf(a), sessB = sessOf(b);
  if (sessA !== undefined && sessB !== undefined && sessA !== sessB) return false;
  const speakerOf = (e: StagedPassageEntry): string | undefined => {
    const resolved = resolveDialogueSpeaker(e.candidate)?.trim().toLowerCase();
    return resolved !== undefined && resolved !== "user" ? resolved : /^(?:User:\s*)?([A-Za-z][A-Za-z0-9 _-]{0,30}):\s/u.exec(e.candidate.content)?.[1]?.trim().toLowerCase() ?? resolved;
  };
  const speakerA = speakerOf(a), speakerB = speakerOf(b);
  if (speakerA !== undefined && speakerB !== undefined && speakerA !== speakerB) return false;
  const dayA = /\d{4}-\d{2}-\d{2}/u.exec(a.candidate.eventDate ?? "")?.[0], dayB = /\d{4}-\d{2}-\d{2}/u.exec(b.candidate.eventDate ?? "")?.[0];
  return dayA !== undefined && dayA === dayB;
}
function isPassageTextSubsumed(shorter: string, longer: string): boolean {
  if (longer.includes(shorter)) return true;
  const parts = shorter.split("\n").map((s) => s.trim()).filter((s) => s.length > 0);
  return parts.length >= 2 && parts.every((part) => longer.includes(part));
}
function deduplicateContainedPassages(entries: readonly StagedPassageEntry[]): StagedPassageEntry[] {
  const trimmed = entries.map((e) => e.candidate.content.trim()), tiers: Array<0 | 1 | 2> = entries.map((e) => e.tier);
  const candidates = entries.map((e) => e.candidate), dropped = new Array<boolean>(entries.length).fill(false);
  const order = entries.map((_, idx) => idx).sort((a, b) => trimmed[a]!.length - trimmed[b]!.length || entries[b]!.discoveryOrder - entries[a]!.discoveryOrder);
  for (const i of order) {
    const textA = trimmed[i]!;
    if (dropped[i] || textA.length < 24) continue;
    for (let j = 0; j < entries.length; j += 1) {
      if (i === j || dropped[j]) continue;
      const textB = trimmed[j]!;
      if (textB.length < textA.length) continue;
      if (textB.length === textA.length && (entries[j]!.discoveryOrder > entries[i]!.discoveryOrder || (entries[j]!.discoveryOrder === entries[i]!.discoveryOrder && j > i))) continue;
      if (sameTurnOrDate(entries[i]!, entries[j]!) && isPassageTextSubsumed(textA, textB)) {
        dropped[i] = true; tiers[j] = Math.min(tiers[j]!, tiers[i]!) as 0 | 1 | 2;
        const mergedSegs = mergeContainedSourceSegments(candidates[i]!, candidates[j]!, entries[i]!.pinKey, entries[j]!.pinKey);
        if (mergedSegs !== undefined) candidates[j] = { ...candidates[j]!, sourceSegments: mergedSegs };
        break;
      }
    }
  }
  return entries.flatMap((entry, idx) => (dropped[idx] ? [] : [{ ...entry, candidate: candidates[idx]!, tier: tiers[idx]! }]));
}
function boundOrderedPassages(ordered: readonly StagedPassageEntry[], maxCount: number): StagedPassageEntry[] {
  if (ordered.length <= maxCount) return [...ordered];
  const protectedPrefixes = new Set(ordered.flatMap((e) => (e.tier === 0 && e.sessionPrefix !== undefined ? [e.sessionPrefix] : [])));
  const isProtected = (e: StagedPassageEntry): boolean => e.tier === 0 || (e.sessionPrefix !== undefined && protectedPrefixes.has(e.sessionPrefix));
  const dropped = new Set<number>(), excess = ordered.length - maxCount;
  for (const targetTier of [2, 1] as const) for (let i = ordered.length - 1; i >= 0 && dropped.size < excess; i -= 1) if (ordered[i]!.tier === targetTier && !isProtected(ordered[i]!)) dropped.add(i);
  return ordered.filter((_, idx) => !dropped.has(idx));
}

function stagePassagesForPacking(
  input: PackDeliveredPassagesInput, hasRoundBreakdown: boolean
): { readonly staged: StagedPassageEntry[]; readonly deliveredIntervals: PhysicalByteInterval[] } {
  const coveredByPin = new Map<string, Array<{ start: number; end: number }>>(), operandRanges = new Map<string, PhysicalByteInterval[]>();
  for (const pin of input.recoverableOperandPins ?? []) {
    const key = versionedPinKey(pin, input.workspaceId), ranges = operandRanges.get(key) ?? [];
    ranges.push(pin); operandRanges.set(key, ranges);
  }
  const seenFallback = new Set<string>(), deliveredIntervals: PhysicalByteInterval[] = [], staged: StagedPassageEntry[] = [];
  const sessionByRootId = new Map<string, string>();
  const finalRows = normalizeOneResponse(input.finalRecall, sessionByRootId, input.workspaceId);
  const pointerGroups = (input.pointerResponses ?? []).map((resp) => normalizeOneResponse(resp, sessionByRootId, input.workspaceId));
  const bridgeGroups = (input.bridgeResponses ?? []).map((resp) => normalizeOneResponse(resp, sessionByRootId, input.workspaceId));
  const initialRows = input.initialRecall !== undefined ? normalizeOneResponse(input.initialRecall, sessionByRootId, input.workspaceId) : [];
  const fallbackGroups = !hasRoundBreakdown ? (input.fallbackAccumulated ?? []).map((r) => normalizeOneResponse(r, sessionByRootId, input.workspaceId)) : [];
  assignPointerComponentSessions([...pointerGroups, ...fallbackGroups], sessionByRootId);

  const isAdmittedRow = (item: NormalizedResponseRow): boolean => {
    if (input.admittedRootIds?.has(item.candidate.objectId) || (item.rootId !== undefined && input.admittedRootIds?.has(item.rootId))) return true;
    const pin = physicalRowPin(item, input.workspaceId);
    return pin !== undefined && (operandRanges.get(versionedPinKey(pin)) ?? []).some((span) =>
      item.intervals.some((iv) => iv.start < span.end_byte && iv.end > span.start_byte));
  };
  const acceptEntry = (raw: NormalizedResponseRow, baseTier: 1 | 2): boolean => {
    const item = trimUnpinnedOpenedCoverage(raw, input); if (item === undefined) return false;
    const { candidate, rootId, intervals } = item, pin = physicalRowPin(item, input.workspaceId);
    const pinKey = pin === undefined ? undefined : versionedPinKey(pin);
    if (rootId !== undefined && intervals.length > 0) {
      const key = pinKey ?? JSON.stringify([rootId, candidate.objectId]), covered = coveredByPin.get(key) ?? [];
      if (intervals.every((iv) => isIntervalCovered(covered, iv))) return false;
      coveredByPin.set(key, coalesceIntervals([...covered, ...intervals]));
      if (pin !== undefined) for (const iv of intervals) deliveredIntervals.push({ ...pin, start_byte: iv.start, end_byte: iv.end });
    } else {
      const fallbackKey = `${candidate.objectId}\0${candidate.eventDate ?? ""}\0${candidate.content.trim()}`;
      if (seenFallback.has(fallbackKey)) return false;
      seenFallback.add(fallbackKey);
    }
    const enriched = enrichCandidateSession(candidate, rootId, sessionByRootId);
    const parsedTurn = parseSessionTurn(enriched.sessionId ?? enriched.objectId);
    staged.push({
      candidate: staged.length === 0 || (baseTier === 1 && !hasRoundBreakdown) ? enriched : { ...enriched, sourceRank: enriched.sourceRank ?? staged.length + 1 },
      rootId, pinKey, tier: isAdmittedRow(item) ? 0 : baseTier, discoveryOrder: staged.length, byteStart: intervals[0]?.start ?? 0,
      sessionPrefix: parsedTurn?.prefix, turnIndex: parsedTurn?.turnIndex
    });
    return true;
  };
  if (hasRoundBreakdown) {
    const deferredUnpinned: NormalizedResponseRow[] = [], extraFinal: NormalizedResponseRow[] = [], remainingBridgeRows: NormalizedResponseRow[] = [];
    const take = (item: NormalizedResponseRow, tier: 1 | 2): boolean => {
      if (item.rootId === undefined) { deferredUnpinned.push(item); return false; }
      return acceptEntry(item, tier);
    };
    let pinnedFinal = 0, initialTier2 = 0;
    for (const item of finalRows) { if (item.rootId !== undefined && pinnedFinal < 12) { take(item, 1); pinnedFinal += 1; } else extraFinal.push(item); }
    for (const rows of pointerGroups) {
      if (rows[0] !== undefined) take(rows[0], 1);
      for (const item of rows.slice(1)) take(item, isAdmittedRow(item) || staged.length < 40 ? 1 : 2);
    }
    for (const rows of bridgeGroups) {
      let novelTier1 = 0, keptTail = 0;
      for (const item of rows) {
        if (isAdmittedRow(item)) take(item, 1);
        else if (item.rootId !== undefined && novelTier1 < 3) { if (take(item, 1)) novelTier1 += 1; }
        else if (keptTail < 10) { remainingBridgeRows.push(item); keptTail += 1; }
      }
    }
    for (const item of [...extraFinal, ...remainingBridgeRows]) take(item, 2);
    for (const item of initialRows) { if (isAdmittedRow(item)) take(item, 2); else if (initialTier2 < 18 && take(item, 2)) initialTier2 += 1; }
    for (const item of deferredUnpinned) acceptEntry(item, 2);
  } else {
    for (const item of finalRows) acceptEntry(item, 1);
    for (const rows of fallbackGroups) for (const item of rows) acceptEntry(item, 2);
  }
  return { staged, deliveredIntervals };
}

function compactMultiTurnSegments(
  cand: QaDeliveredCandidate, compactLongUser: boolean, asstLimit: number, asstHead: number, asstTail: number,
  protectedRanges: readonly { readonly start: number; readonly end: number }[]
): QaDeliveredCandidate | undefined {
  const segments = cand.content.split(SPEAKER_TURN_SPLIT_RE);
  if (segments.length < 2) return undefined;
  const kept: QaContentKeptRange[] = [], parts: string[] = [], sep = "\n[...]\n";
  let origPos = 0, newPos = 0, changed = false;
  for (const rawSeg of segments) {
    const prefixLen = rawSeg.startsWith("\n") ? 1 : 0, turn = rawSeg.slice(prefixLen), turnStart = origPos + prefixLen;
    const rule = turn.startsWith("User:")
      ? (compactLongUser && turn.length > USER_TURN_VERBATIM_LIMIT ? { head: USER_TURN_HEAD_CHARS, tail: USER_TURN_TAIL_CHARS } : undefined)
      : (turn.length > asstLimit ? { head: asstHead, tail: asstTail } : undefined);
    const headEnd = rule === undefined ? -1 : clampHighSurrogateBoundary(cand.content, turnStart + rule.head, "floor");
    const tailStart = rule === undefined ? -1 : clampHighSurrogateBoundary(cand.content, origPos + rawSeg.length - rule.tail, "ceil");
    const overlapsProof = rule !== undefined && protectedRanges.some((r) => headEnd < r.end && tailStart > r.start);
    if (rule !== undefined && !overlapsProof && headEnd < tailStart) {
      changed = true;
      const headSlice = cand.content.slice(origPos, headEnd), tailSlice = cand.content.slice(tailStart, origPos + rawSeg.length);
      kept.push({ origStart: origPos, origEnd: headEnd, newStart: newPos });
      kept.push({ origStart: tailStart, origEnd: origPos + rawSeg.length, newStart: newPos + headSlice.length + sep.length });
      parts.push(`${headSlice}${sep}${tailSlice}`);
      newPos += headSlice.length + sep.length + tailSlice.length;
    } else {
      kept.push({ origStart: origPos, origEnd: origPos + rawSeg.length, newStart: newPos });
      parts.push(rawSeg);
      newPos += rawSeg.length;
    }
    origPos += rawSeg.length;
  }
  if (!changed) return cand;
  const content = parts.join("");
  const sourceSegments = projectSegmentsThroughContentEdit(cand.content, cand.sourceSegments, kept);
  return { ...cand, content, ...(sourceSegments === undefined ? {} : { sourceSegments }) };
}

function compactCandidateContent(
  cand: QaDeliveredCandidate, compactLongUser: boolean, asstLimit: number, asstHead: number, asstTail: number,
  protectedRanges: readonly { readonly start: number; readonly end: number }[]
): QaDeliveredCandidate {
  const multi = compactMultiTurnSegments(cand, compactLongUser, asstLimit, asstHead, asstTail, protectedRanges);
  if (multi !== undefined) return multi;
  const rule = cand.content.startsWith("Assistant:") && cand.content.length > asstLimit ? { head: asstHead, tail: asstTail }
    : compactLongUser && cand.content.length > COMPACT_TRIGGER_CHARS ? { head: COMPACT_HEAD_CHARS, tail: COMPACT_TAIL_CHARS } : undefined;
  if (rule === undefined) return cand;
  const headEnd = clampHighSurrogateBoundary(cand.content, rule.head, "floor");
  const tailStart = clampHighSurrogateBoundary(cand.content, cand.content.length - rule.tail, "ceil");
  if (headEnd >= tailStart || protectedRanges.some((r) => headEnd < r.end && tailStart > r.start)) return cand;
  return compactTextWithSegments(cand, rule.head, rule.tail);
}

export function compactLowerTierDistractors(
  passages: readonly QaDeliveredCandidate[], tierByObjectId: ReadonlyMap<string, 0 | 1 | 2>, passageCharBudget: number,
  proofPins?: readonly PhysicalByteInterval[], workspaceId?: string
): QaDeliveredCandidate[] {
  const effectiveCap = Math.min(passageCharBudget, MAX_PASSAGE_PACK_CHARS);
  const assistantBoilerplateCap = Math.min(effectiveCap, ASSISTANT_BOILERPLATE_CAP_CHARS);
  let totalChars = passages.reduce((sum, item) => sum + item.content.length, 0);
  if (totalChars <= assistantBoilerplateCap) return [...passages];
  let tier1KeptVerbatim = 0;
  const topTier1Indices: number[] = [], tier0Indices: number[] = [], overEffectiveCap = totalChars > effectiveCap;
  const protectedFor = (cand: QaDeliveredCandidate) =>
    proofPins !== undefined && proofPins.length > 0 ? extractProtectedProofCharRanges(cand, proofPins, workspaceId) : [];
  const result = passages.map((item, idx) => {
    const tier = tierByObjectId.get(item.objectId) ?? 2;
    if (tier === 0) { tier0Indices.push(idx); return item; }
    if (tier === 1 && tier1KeptVerbatim < TOP_TIER1_VERBATIM_COUNT) { tier1KeptVerbatim += 1; topTier1Indices.push(idx); return item; }
    const compacted = compactCandidateContent(item, overEffectiveCap, LOWER_ASST_LIMIT, LOWER_ASST_HEAD, LOWER_ASST_TAIL, protectedFor(item));
    totalChars -= item.content.length - compacted.content.length;
    return compacted;
  });
  for (const idx of [...topTier1Indices, ...tier0Indices]) {
    if (totalChars <= effectiveCap) break;
    const item = result[idx]!, compacted = compactCandidateContent(item, false, PROTECTED_ASST_LIMIT, PROTECTED_ASST_HEAD, PROTECTED_ASST_TAIL, protectedFor(item));
    if (compacted.content.length < item.content.length) { totalChars -= item.content.length - compacted.content.length; result[idx] = compacted; }
  }
  for (let i = result.length - 1; i >= 0 && totalChars > effectiveCap; i -= 1) {
    if ((tierByObjectId.get(result[i]!.objectId) ?? 2) === 0 || protectedFor(result[i]!).length > 0) continue;
    totalChars -= result[i]!.content.length;
    result.splice(i, 1);
  }
  return result;
}

function normalizeOneResponse(response: unknown, sessionByRootId: Map<string, string>, fallbackWorkspaceId?: string): NormalizedResponseRow[] {
  const rows = collectResponseRows(response);
  if (rows.length === 0) return [];
  const normalized = normalizePublicQaPassages(rows.map((row, index) => toQaPublicPassage(row, index)));
  const out: NormalizedResponseRow[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    const baseCand = normalized[i]!;
    if (baseCand.content.trim().length === 0) continue;
    const row = rows[i]!, target = sourceTargetOf(row);
    const rootId = typeof target?.root_id === "string" && target.root_id.length > 0 ? target.root_id : undefined;
    if (rootId !== undefined && typeof baseCand.sessionId === "string" && baseCand.sessionId.length > 0) sessionByRootId.set(rootId, baseCand.sessionId);
    const frags = extractVerifiableRowFragments(row);
    const pin = physicalRowPin({ target, rootId }, fallbackWorkspaceId);
    const sourceSegments = pin !== undefined ? buildCandidateSourceSegments(baseCand.content, frags, pin) : undefined;
    const candidate = sourceSegments === undefined ? baseCand : { ...baseCand, sourceSegments };
    out.push({ candidate, row, target, rootId, intervals: verifiableRowIntervals(row, target) });
  }
  inferAdjacentRowSessions(rows, out, sessionByRootId);
  return out;
}

function assignPointerComponentSessions(pointerGroups: readonly (readonly NormalizedResponseRow[])[], sessionByRootId: Map<string, string>): void {
  const adjEdges = new Map<string, Array<{ to: string; delta: number }>>();
  const addEdge = (from: string, to: string, delta: number): void => { const list = adjEdges.get(from) ?? []; list.push({ to, delta }); adjEdges.set(from, list); };
  for (const group of pointerGroups) {
    const primaryRoot = group[0]?.rootId;
    if (primaryRoot === undefined || group.length < 2) continue;
    for (let i = 1; i < group.length; i += 1) {
      const item = group[i]!, step = item.row.step;
      if (item.rootId === undefined || typeof step !== "number" || !Number.isSafeInteger(step)) continue;
      const delta = item.row.relation === "next_round_in_session" ? step : item.row.relation === "prev_round_in_session" ? -step : undefined;
      if (delta !== undefined) { addEdge(primaryRoot, item.rootId, delta); addEdge(item.rootId, primaryRoot, -delta); }
    }
  }
  const visited = new Set<string>();
  let compIdx = 0;
  for (const startRoot of adjEdges.keys()) {
    if (visited.has(startRoot)) continue;
    compIdx += 1;
    const offsets = new Map<string, number>([[startRoot, 0]]), queue: string[] = [startRoot];
    visited.add(startRoot);
    while (queue.length > 0) {
      const curr = queue.shift()!, base = offsets.get(curr)!;
      for (const edge of adjEdges.get(curr) ?? []) if (!visited.has(edge.to)) { visited.add(edge.to); offsets.set(edge.to, base + edge.delta); queue.push(edge.to); }
    }
    const anchor = [...offsets.entries()].find(([root]) => parseSessionTurn(sessionByRootId.get(root)) !== undefined);
    const parsedAnchor = anchor === undefined ? undefined : parseSessionTurn(sessionByRootId.get(anchor[0]));
    const minOffset = Math.min(...offsets.values());
    for (const [root, rel] of offsets) {
      if (sessionByRootId.has(root)) continue;
      if (parsedAnchor !== undefined && anchor !== undefined) {
        const idx = parsedAnchor.turnIndex + (rel - anchor[1]);
        if (idx >= 0) { sessionByRootId.set(root, `${parsedAnchor.prefix}:r${idx}`); continue; }
      }
      sessionByRootId.set(root, `pointer-session-${compIdx}:r${rel - minOffset}`);
    }
  }
}

function inferAdjacentRowSessions(rows: readonly Record<string, unknown>[], normalizedRows: readonly NormalizedResponseRow[], sessionByRootId: Map<string, string>): void {
  const primaryTarget = rows[0] === undefined ? undefined : sourceTargetOf(rows[0]);
  const parsedPrimary = parseSessionTurn(typeof primaryTarget?.root_id === "string" ? sessionByRootId.get(primaryTarget.root_id) : undefined);
  if (parsedPrimary === undefined) return;
  for (const item of normalizedRows) {
    if (item.rootId === undefined || sessionByRootId.has(item.rootId) || typeof item.row.step !== "number" || !Number.isSafeInteger(item.row.step)) continue;
    const delta = item.row.relation === "next_round_in_session" ? item.row.step : item.row.relation === "prev_round_in_session" ? -item.row.step : undefined;
    if (delta !== undefined && parsedPrimary.turnIndex + delta >= 0) sessionByRootId.set(item.rootId, `${parsedPrimary.prefix}:r${parsedPrimary.turnIndex + delta}`);
  }
}

function enrichCandidateSession(candidate: QaDeliveredCandidate, rootId: string | undefined, sessionByRootId: ReadonlyMap<string, string>): QaDeliveredCandidate {
  if (typeof candidate.sessionId === "string" && candidate.sessionId.length > 0) return candidate;
  const mapped = rootId === undefined ? undefined : sessionByRootId.get(rootId);
  if (mapped !== undefined) return { ...candidate, sessionId: mapped };
  return rootId !== undefined && SESSION_TURN_RE.test(rootId) ? { ...candidate, sessionId: rootId } : candidate;
}

function parseSessionTurn(value: string | null | undefined): { readonly prefix: string; readonly turnIndex: number } | undefined {
  if (typeof value !== "string") return undefined;
  const match = SESSION_TURN_RE.exec(value);
  if (match === null) return undefined;
  const turnIndex = Number(match[2]);
  return Number.isSafeInteger(turnIndex) ? { prefix: match[1]!, turnIndex } : undefined;
}

function orderBySessionGroups(entries: readonly StagedPassageEntry[]): StagedPassageEntry[] {
  const groups = new Map<string, { bestTier: 0 | 1 | 2; bestOrder: number; items: StagedPassageEntry[]; isSession: boolean }>();
  for (const entry of entries) {
    const isSession = entry.sessionPrefix !== undefined, key = isSession ? `sess:${entry.sessionPrefix}` : `solo:${entry.discoveryOrder}`;
    const existing = groups.get(key);
    if (existing === undefined) groups.set(key, { bestTier: entry.tier, bestOrder: entry.discoveryOrder, items: [entry], isSession });
    else {
      if (entry.tier < existing.bestTier || (entry.tier === existing.bestTier && entry.discoveryOrder < existing.bestOrder)) {
        existing.bestTier = entry.tier; existing.bestOrder = entry.discoveryOrder;
      }
      existing.items.push(entry);
    }
  }
  const out: StagedPassageEntry[] = [];
  for (const group of [...groups.values()].sort((l, r) => l.bestTier - r.bestTier || l.bestOrder - r.bestOrder)) {
    if (group.isSession && group.items.length > 1) group.items.sort((l, r) => (l.turnIndex ?? 0) - (r.turnIndex ?? 0) || l.byteStart - r.byteStart || l.discoveryOrder - r.discoveryOrder);
    out.push(...group.items);
  }
  return out;
}

function physicalRowPin({ target, rootId }: Pick<NormalizedResponseRow, "target" | "rootId">, fallbackWorkspaceId?: string): Omit<PhysicalByteInterval, "start_byte" | "end_byte"> | undefined {
  const sv = typeof target?.source_version === "string" ? target.source_version : undefined, cd = typeof target?.content_digest === "string" ? target.content_digest : undefined;
  if (rootId === undefined || sv === undefined || cd === undefined) return undefined;
  const ws = typeof target?.workspace_id === "string" && target.workspace_id.length > 0 ? target.workspace_id : fallbackWorkspaceId;
  return { ...(ws === undefined ? {} : { workspace_id: ws }), root_id: rootId, source_version: sv, content_digest: cd };
}
function decodePageDisclosures(delivered: readonly QaPublicPassage[]): (SourceDisclosure | undefined)[] {
  let anchor: SourceDisclosure | undefined;
  return delivered.map((candidate) => {
    const rawSlot = candidate.source_disclosure;
    if (rawSlot === undefined || rawSlot === null) return undefined;
    if (Array.isArray(rawSlot)) { const parsed = SourceDisclosureSchema.safeParse(rawSlot); if (parsed.success) { anchor ??= parsed.data; return parsed.data; } return undefined; }
    const record = asPublicRecord(rawSlot);
    if (record === undefined || record.v !== SOURCE_DISCLOSURE_DELTA_CODEC_VERSION || anchor === undefined) return undefined;
    try { return decodePageSourceDisclosure(rawSlot as Parameters<typeof decodePageSourceDisclosure>[0], anchor); } catch { return undefined; }
  });
}
const knownTime = (value: string | undefined): string | undefined => value !== undefined && value.trim().length > 0 ? value : undefined;
function resolveCandidateEventDate(candidate: QaPublicPassage, decodedDisclosure: SourceDisclosure | undefined): string | undefined {
  const fromEvent = knownTime(candidate.eventDate);
  if (fromEvent !== undefined) return fromEvent;
  const st = asPublicRecord(candidate.source_time);
  if (st?.kind === "known" && typeof st.at === "string") return knownTime(st.at);
  if (st?.kind === "unknown") return undefined;
  if (decodedDisclosure !== undefined) { const dt = sourceDisclosure(decodedDisclosure).source_time; return dt?.kind === "known" ? knownTime(dt.at) : undefined; }
  return typeof candidate.recorded_at === "string" ? knownTime(candidate.recorded_at) : undefined;
}
function resolveCandidateSessionId(candidate: QaPublicPassage, decodedDisclosure: SourceDisclosure | undefined): string | null | undefined {
  if (typeof candidate.sessionId === "string" && candidate.sessionId.trim().length > 0) return candidate.sessionId.trim();
  const disclosedId = decodedDisclosure === undefined ? undefined : (sourceDisclosure(decodedDisclosure) as Record<string, unknown>).source_id;
  return typeof disclosedId === "string" && disclosedId.trim().length > 0 ? disclosedId.trim() : candidate.sessionId;
}
function trimUnpinnedOpenedCoverage(item: NormalizedResponseRow, input: PackDeliveredPassagesInput): NormalizedResponseRow | undefined {
  if (item.rootId !== undefined) return item;
  const cov = input.openedSlotCoverage?.get(item.candidate.objectId);
  if (cov === undefined) return input.openedSlotKeys?.has(item.candidate.objectId) === true ? undefined : item;
  if (cov.completeFromZero || item.intervals.length === 0) return cov.completeFromZero ? undefined : item;
  const uncoveredIv = item.intervals.filter((iv) => !isIntervalCovered(cov.intervals, iv));
  if (uncoveredIv.length === 0 || uncoveredIv.length === item.intervals.length) return uncoveredIv.length === 0 ? undefined : item;
  const frags = extractVerifiableRowFragments(item.row).filter((frag) => !isIntervalCovered(cov.intervals, { start: frag.startByte, end: frag.endByte }));
  return frags.length === 0 ? { ...item, intervals: uncoveredIv } : { ...item, intervals: frags.map((f) => ({ start: f.startByte, end: f.endByte })), candidate: { ...item.candidate, content: frags.map((f) => f.text).join("\n") } };
}
const isIntervalCovered = (covered: readonly { start: number; end: number }[], iv: { start: number; end: number }): boolean => covered.some((c) => c.start <= iv.start && iv.end <= c.end);
export function coalesceIntervals(intervals: readonly { start: number; end: number }[]): { start: number; end: number }[] {
  if (intervals.length <= 1) return intervals.map((iv) => ({ ...iv }));
  const sorted = [...intervals].sort((a, b) => a.start - b.start || a.end - b.end), out: { start: number; end: number }[] = [{ ...sorted[0]! }];
  for (const curr of sorted.slice(1)) { const last = out[out.length - 1]!; if (curr.start <= last.end) last.end = Math.max(last.end, curr.end); else out.push({ ...curr }); }
  return out;
}
