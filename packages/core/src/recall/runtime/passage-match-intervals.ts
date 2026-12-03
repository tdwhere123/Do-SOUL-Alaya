import {
  hostOccurrenceIsMessage,
  sourceEvidenceRootKey,
  type IndexEntry,
  type SourceScopeClass
} from "@do-soul/alaya-protocol";
import type { SourceRootObserverRow } from "../conditional-field/observers/observe.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import { recallRetentionBytes } from "./recall-execution-retention.js";
import type { BudgetTracker } from "./passage-match-budget.js";
import type { PassageItemEnrichmentFragment } from "./passage-match-replay.js";

export const PASSAGE_FRAGMENT_CAP_LADDER = [768, 384, 192, 96] as const;
const MATCH_ANCHOR_PREFIX_BYTES = 64;
const PROBE_BYTE_LIMIT = 64;
export const MAX_OCCURRENCE_READ_BYTES = PASSAGE_FRAGMENT_CAP_LADDER[0] + MATCH_ANCHOR_PREFIX_BYTES;
export const UTF8_FORWARD_SNAP_BYTES = 3;
const MIN_PASSAGE_INVENTORY_WORK = 16;
const MIN_PASSAGE_INVENTORY_MEMORY = 384;
const MIN_PASSAGE_SOURCE_READ_WORK = 5;
const MIN_PASSAGE_SOURCE_PAYLOAD_RESERVE = 512;
export const PASSAGE_SOURCE_READ_FRAMING_WORK = 2;
export const MIN_PASSAGE_NATIVE_READ_WORK = 1;

function passageNativeReadWork(nativeWork: number): number {
  return Math.max(MIN_PASSAGE_NATIVE_READ_WORK, nativeWork);
}

function debitPassageReadWork(tracker: BudgetTracker, nativeWork: number, framingWork = 0): number {
  const visits = passageNativeReadWork(nativeWork);
  tracker.remainingWork = Math.max(0, tracker.remainingWork - visits - framingWork);
  return visits;
}

export type ByteInterval = Readonly<{ readonly start: number; readonly end: number }>;

export type VerifiedMessageOccurrence = Readonly<{
  readonly occurrence_id: string;
  readonly start_byte: number;
  readonly end_byte: number;
  readonly role: string | null;
}>;

export type ReadableSourceWindow = Readonly<{
  readonly content: string;
  readonly content_start: number;
  readonly content_end: number;
  readonly content_complete?: boolean;
}>;

export type PassageWorkReporter = (
  work: Readonly<{ readonly native_visits?: number; readonly native_bytes?: number; readonly native_rows?: number;
    readonly budget_work?: number }>
) => void;

/** Read verified recorded-message intervals from the pinned source's `host_occurrence_inventory`. */
export function readVerifiedMessageOccurrences(params: Readonly<{
  readonly entry: IndexEntry;
  readonly rootKey: string;
  readonly request: Pick<ConditionalFieldRecallRequest, "readers" | "workspace_id" | "authorized_scopes">;
  readonly tracker: BudgetTracker;
  readonly inventoryCache: Map<string, readonly VerifiedMessageOccurrence[] | null>;
  readonly onWork?: PassageWorkReporter;
}>): readonly VerifiedMessageOccurrence[] | null {
  const { entry, rootKey, request, tracker, inventoryCache, onWork } = params;
  const cached = inventoryCache.get(rootKey);
  if (cached !== undefined) return cached;
  const reader = request.readers.sourceHostInventory;
  if (
    entry.target.kind !== "source_evidence" ||
    entry.target.root_kind !== "source_record" ||
    reader === undefined ||
    request.authorized_scopes === undefined
  ) {
    cacheInventoryEntry(inventoryCache, rootKey, null, tracker);
    return null;
  }
  if (tracker.remainingWork < MIN_PASSAGE_INVENTORY_WORK || tracker.availableSourceMemory < MIN_PASSAGE_INVENTORY_MEMORY) {
    cacheInventoryEntry(inventoryCache, rootKey, null, tracker);
    return null;
  }
  const read = reader({
    workspaceId: request.workspace_id,
    rootId: entry.target.root_id,
    sourceVersion: entry.target.source_version,
    contentDigest: entry.target.content_digest,
    authorizedScopes: request.authorized_scopes as readonly SourceScopeClass[] | null,
    workLimit: tracker.remainingWork,
    nativeByteLimit: tracker.availableSourceMemory,
    memoryLimit: tracker.availableSourceMemory
  });
  const work = debitPassageReadWork(tracker, read.work);
  onWork?.({
    native_visits: work,
    native_bytes: read.nativeBytes,
    native_rows: read.rowsRead
  });
  if (read.status !== "captured" || read.inventory === undefined) {
    cacheInventoryEntry(inventoryCache, rootKey, null, tracker);
    return null;
  }
  const messages = read.inventory.occurrences
    .filter(hostOccurrenceIsMessage)
    .map((occ) => ({
      occurrence_id: occ.occurrence_id,
      start_byte: occ.utf8_span[0],
      end_byte: occ.utf8_span[1],
      role: occ.role
    }));
  cacheInventoryEntry(inventoryCache, rootKey, messages, tracker);
  return messages;
}

function cacheInventoryEntry(
  inventoryCache: Map<string, readonly VerifiedMessageOccurrence[] | null>,
  rootKey: string,
  value: readonly VerifiedMessageOccurrence[] | null,
  tracker: BudgetTracker
): void {
  const charge = recallRetentionBytes(value === null ? rootKey : { rootKey, value });
  if (charge <= tracker.availableSourceMemory) {
    inventoryCache.set(rootKey, value);
    tracker.availableSourceMemory -= charge;
  }
}

/** Select the earliest recorded-message occurrence intersecting the unread match interval. */
export function findEarliestIntersectingOccurrence(
  occurrences: readonly VerifiedMessageOccurrence[],
  unreadMatchSub: readonly ByteInterval[]
): Readonly<{ readonly occurrence: VerifiedMessageOccurrence; readonly overlapStart: number; readonly overlapEnd: number }> | undefined {
  for (const occurrence of occurrences) {
    for (const sub of unreadMatchSub) {
      const overlapStart = Math.max(occurrence.start_byte, sub.start);
      const overlapEnd = Math.min(occurrence.end_byte, sub.end);
      if (overlapStart < overlapEnd) {
        return { occurrence, overlapStart, overlapEnd };
      }
    }
  }
  return undefined;
}

export type MatchWindowBounds = Readonly<{
  readonly occUnreadStart: number;
  readonly occUnreadEnd: number;
  readonly overlapStart: number;
  readonly overlapEnd: number;
  readonly wantInlineFragment: boolean;
  readonly delivered: readonly ByteInterval[];
}>;

// Null stops a bounded read. Undefined allows trying the next UTF-8 boundary.
type MatchWindowReader = (offset: number, byteLimit: number) => ReadableSourceWindow | null | undefined;

export function matchWindowPlan(bounds: Pick<MatchWindowBounds, "occUnreadStart" | "overlapStart" | "wantInlineFragment">
  & Partial<Pick<MatchWindowBounds, "occUnreadEnd">>) {
  const startsAtBoundary = bounds.occUnreadEnd !== undefined
    && bounds.occUnreadEnd - bounds.occUnreadStart <= PASSAGE_FRAGMENT_CAP_LADDER[0];
  return {
    start: !bounds.wantInlineFragment ? bounds.overlapStart : startsAtBoundary ? bounds.occUnreadStart
      : Math.max(bounds.occUnreadStart, bounds.overlapStart - MATCH_ANCHOR_PREFIX_BYTES),
    maxBytes: bounds.wantInlineFragment ? MAX_OCCURRENCE_READ_BYTES : PROBE_BYTE_LIMIT
  };
}

function readMatchWindow(bounds: MatchWindowBounds, read: MatchWindowReader) {
  const { occUnreadEnd, overlapStart, overlapEnd } = bounds;
  const { start: desiredStart, maxBytes } = matchWindowPlan(bounds);
  const stop = Math.min(overlapEnd, occUnreadEnd);
  const readAt = (start: number) => {
    for (let offset = start; offset <= start + UTF8_FORWARD_SNAP_BYTES && offset < stop; offset += 1) {
      const window = read(offset, Math.min(maxBytes, occUnreadEnd - offset));
      if (window === null) break;
      if (window !== undefined) return window;
    }
    return undefined;
  };
  let sourceWindow = readAt(desiredStart);
  if (sourceWindow === undefined) return undefined;
  let openAt = verifyOpenAtOffset({ ...bounds, sourceWindow });
  // A retained chunk can end before the match, or at the end of a scalar containing its start.
  if (openAt === undefined && sourceWindow.content_complete !== true && sourceWindow.content_end < stop) {
    const retry = readAt(Math.max(overlapStart, sourceWindow.content_end));
    if (retry !== undefined) {
      sourceWindow = retry;
      openAt = verifyOpenAtOffset({ ...bounds, sourceWindow });
    }
  }
  return { sourceWindow, openAt };
}

/** Read inside the verified unread occurrence using the remaining producer allowance. */
export function readMatchSourceWindow(params: MatchWindowBounds & Readonly<{
  readonly entry: IndexEntry;
  readonly request: Pick<ConditionalFieldRecallRequest, "readers" | "workspace_id">;
  readonly tracker: BudgetTracker;
  readonly onWork?: PassageWorkReporter;
}>) {
  const { entry, request, tracker, onWork } = params;
  const reader = request.readers.sourceRoot;
  if (reader === undefined || entry.target.kind !== "source_evidence") return undefined;
  const target = entry.target;
  const payloadReserve = (request.readers.sourceRootChunkByteLimit ?? 4096) + MIN_PASSAGE_SOURCE_PAYLOAD_RESERVE;
  if (tracker.remainingWork < MIN_PASSAGE_SOURCE_READ_WORK || tracker.availableSourceMemory < payloadReserve) return undefined;
  return readMatchWindow(params, (offset, byteLimit) => {
    if (tracker.remainingWork < MIN_PASSAGE_SOURCE_READ_WORK) return null;
    const page = reader({
      purpose: "payload",
      workspaceId: request.workspace_id,
      rootKind: target.root_kind,
      rootId: target.root_id,
      revision: target.source_version,
      digest: target.content_digest,
      evidenceObjectId: target.evidence_object_id,
      offset,
      byteLimit,
      nativeByteLimit: tracker.availableSourceMemory,
      workLimit: tracker.remainingWork - PASSAGE_SOURCE_READ_FRAMING_WORK
    });
    const visits = debitPassageReadWork(tracker, page.nativeWork ?? page.rowsRead, PASSAGE_SOURCE_READ_FRAMING_WORK);
    onWork?.({ native_visits: visits, native_bytes: page.bytesRead + (page.metadataBytes ?? 0), native_rows: page.rowsRead });
    return (!page.unavailable ? readableSourceWindow(page.row, offset, byteLimit) : undefined) ??
      (page.resourceLimited ? null : undefined);
  });
}

function readableSourceWindow(row: SourceRootObserverRow | null | undefined, offset: number, byteLimit: number): ReadableSourceWindow | undefined {
  if (
    row != null &&
    typeof row.content === "string" &&
    row.content_start === offset &&
    row.content_end !== undefined &&
    row.content_end > offset && row.content_end <= offset + byteLimit &&
    Buffer.byteLength(row.content, "utf8") === row.content_end - offset
  ) {
    return { content: row.content, content_start: offset, content_end: row.content_end, content_complete: row.content_complete === true };
  }
  return undefined;
}

/** Verify an exact UTF-8 scalar boundary `open_at` strictly inside the unread occurrence window. */
function verifyOpenAtOffset(params: Readonly<{
  readonly sourceWindow: ReadableSourceWindow;
  readonly occUnreadStart: number;
  readonly occUnreadEnd: number;
  readonly overlapStart: number;
  readonly overlapEnd: number;
  readonly delivered: readonly ByteInterval[];
}>): number | undefined {
  const { sourceWindow, occUnreadStart, occUnreadEnd, overlapStart, overlapEnd, delivered } = params;
  const buf = Buffer.from(sourceWindow.content, "utf8");
  const relStart = Math.max(0, overlapStart - sourceWindow.content_start);
  if (relStart >= buf.length) return undefined;
  const validRel = snapForwardUtf8(buf, relStart);
  const candidate = sourceWindow.content_start + validRel;
  if (candidate < occUnreadStart || candidate >= occUnreadEnd || candidate >= overlapEnd) return undefined;
  if (candidate < sourceWindow.content_start || candidate >= sourceWindow.content_end) return undefined;
  if (delivered.some((iv) => candidate >= iv.start && candidate < iv.end)) return undefined;
  return candidate;
}

/** Clamp an additive 3B fragment strictly inside the verified `[occStart, occEnd)` message occurrence. */
export function sliceOccurrenceFragment(params: Readonly<{
  readonly contentStart: number;
  readonly contentBuf: Buffer;
  readonly occStart: number;
  readonly occEnd: number;
  readonly openAt: number;
  readonly match: Readonly<{ readonly start_byte: number; readonly end_byte: number }>;
  readonly cap: number;
  readonly role: string | null;
  readonly windowComplete?: boolean;
}>): PassageItemEnrichmentFragment | undefined {
  const { contentStart, contentBuf, occStart, occEnd, openAt, match, cap, role } = params;
  const rawStart = fragmentStartBeforeUtf8Snap(occStart, occEnd, openAt, match.end_byte, cap);
  const relStart = snapForwardUtf8(contentBuf, Math.max(0, rawStart - contentStart));
  const winStart = contentStart + relStart;
  if (winStart < occStart || winStart >= occEnd || winStart > openAt) return undefined;
  const maxRelEnd = Math.min(contentBuf.length, occEnd - contentStart, relStart + cap);
  const relEnd = snapBackwardUtf8(contentBuf, maxRelEnd);
  const winEnd = contentStart + relEnd;
  if (winEnd <= winStart) return undefined;
  const newMatchedBytes = Math.max(0, Math.min(winEnd, match.end_byte) - Math.max(winStart, match.start_byte));
  if (newMatchedBytes <= 0) return undefined;
  const text = contentBuf.subarray(relStart, relEnd).toString("utf8");
  if (Buffer.byteLength(text, "utf8") !== winEnd - winStart) return undefined;
  const reachesRetainedEnd = params.windowComplete === true && relEnd === contentBuf.length;
  return {
    start_byte: winStart,
    end_byte: winEnd,
    text,
    ...(role === null || role.length === 0 ? {} : { recorded_role: role }),
    ...(reachesRetainedEnd ? { content_complete: true } : {})
  };
}

function fragmentStartBeforeUtf8Snap(occStart: number, occEnd: number, openAt: number, matchEnd: number, cap: number): number {
  if (occEnd - occStart <= cap) return occStart;
  const matchEndInOcc = Math.min(occEnd, matchEnd);
  if (matchEndInOcc - openAt > cap) return openAt;
  return Math.max(occStart, openAt - MATCH_ANCHOR_PREFIX_BYTES, matchEndInOcc - cap);
}

export function mergeIntervals(intervals: readonly ByteInterval[]): ByteInterval[] {
  if (intervals.length <= 1) return [...intervals];
  const sorted = [...intervals].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: ByteInterval[] = [sorted[0]!];
  for (let i = 1; i < sorted.length; i += 1) {
    const curr = sorted[i]!;
    const prev = merged[merged.length - 1]!;
    if (curr.start <= prev.end) {
      merged[merged.length - 1] = { start: prev.start, end: Math.max(prev.end, curr.end) };
    } else {
      merged.push(curr);
    }
  }
  return merged;
}

export function collectDeliveredIntervalsByRoot(
  entries: readonly IndexEntry[],
  baseResults: readonly Readonly<{ readonly payload_available?: boolean }>[]
): Readonly<{
  readonly deliveredByRoot: Map<string, ByteInterval[]>;
  readonly completeEndByRoot: Map<string, number>;
}> {
  const deliveredByRoot = new Map<string, ByteInterval[]>();
  const completeEndByRoot = new Map<string, number>();
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    if (baseResults[i]?.payload_available !== true) continue;
    if (entry.target.kind !== "source_evidence" || entry.target.span === undefined) continue;
    const rootKey = sourceEvidenceRootKey(entry.target);
    const { content_start, content_end, content_complete } = entry.target.span;
    if (content_end > content_start) {
      const list = deliveredByRoot.get(rootKey) ?? [];
      list.push({ start: content_start, end: content_end });
      deliveredByRoot.set(rootKey, mergeIntervals(list));
    }
    if (content_complete) {
      const prev = completeEndByRoot.get(rootKey);
      if (prev === undefined || content_end > prev) completeEndByRoot.set(rootKey, content_end);
    }
  }
  return { deliveredByRoot, completeEndByRoot };
}

export function subtractIntervals(target: ByteInterval, excluded: readonly ByteInterval[]): ByteInterval[] {
  if (target.end <= target.start) return [];
  let cursor = target.start;
  const result: ByteInterval[] = [];
  for (const iv of excluded) {
    if (iv.end <= cursor) continue;
    if (iv.start >= target.end) break;
    if (iv.start > cursor) {
      result.push({ start: cursor, end: Math.min(target.end, iv.start) });
    }
    cursor = Math.max(cursor, iv.end);
    if (cursor >= target.end) break;
  }
  if (cursor < target.end) result.push({ start: cursor, end: target.end });
  return result;
}

function snapForwardUtf8(buf: Buffer, offset: number): number {
  let cursor = Math.max(0, offset);
  while (cursor < buf.length && (buf[cursor]! & 0xc0) === 0x80) cursor += 1;
  return cursor;
}

function snapBackwardUtf8(buf: Buffer, offset: number): number {
  if (offset <= 0) return 0;
  let cursor = Math.min(buf.length, offset);
  while (cursor > 0 && (buf[cursor]! & 0xc0) === 0x80) cursor -= 1;
  return cursor;
}
