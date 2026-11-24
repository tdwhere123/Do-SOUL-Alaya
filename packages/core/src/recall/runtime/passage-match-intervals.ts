import {
  hostOccurrenceIsMessage,
  sourceEvidenceRootKey,
  type IndexEntry,
  type SourceScopeClass
} from "@do-soul/alaya-protocol";
import type { SourceRootObserverRow } from "../conditional-field/observers/observe.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import { recallRetentionBytes } from "./recall-execution-retention.js";
import type { BudgetTracker, PassageItemEnrichmentFragment } from "./passage-match-replay.js";

export const PASSAGE_FRAGMENT_CAP_LADDER = [768, 384, 192, 96] as const;
export const MATCH_ANCHOR_PREFIX_BYTES = 64;
const PROBE_BYTE_LIMIT = 64;
export const MAX_OCCURRENCE_READ_BYTES = PASSAGE_FRAGMENT_CAP_LADDER[0] + MATCH_ANCHOR_PREFIX_BYTES;

export type ByteInterval = Readonly<{ readonly start: number; readonly end: number }>;

export type VerifiedMessageOccurrence = Readonly<{
  readonly occurrence_id: string;
  readonly start_byte: number;
  readonly end_byte: number;
  readonly role: string | null;
}>;

export type ReadableSourceWindow = SourceRootObserverRow & Readonly<{
  readonly content: string;
  readonly content_start: number;
  readonly content_end: number;
}>;

export type PassageWorkReporter = (
  work: Readonly<{ readonly native_visits: number; readonly native_bytes: number; readonly native_rows: number }>
) => void;

/** Read verified recorded-message intervals from the pinned source's `host_occurrence_inventory`. */
export function readVerifiedMessageOccurrences(params: Readonly<{
  readonly entry: IndexEntry;
  readonly rootKey: string;
  readonly request: ConditionalFieldRecallRequest;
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
  const metadataReserve = request.readers.sourceRootMetadataByteLimit ?? 4096;
  if (tracker.remainingWork < 16 || tracker.availableSourceMemory < metadataReserve) {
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
  const work = Math.max(1, read.work);
  tracker.remainingWork = Math.max(0, tracker.remainingWork - work);
  onWork?.({
    native_visits: work,
    native_bytes: read.nativeBytes,
    native_rows: read.status === "captured" ? 1 : 0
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

/** Perform an actual bounded byte read on the pinned source inside the verified unread occurrence. */
export function readMatchSourceWindow(params: Readonly<{
  readonly entry: IndexEntry;
  readonly occUnreadStart: number;
  readonly occUnreadEnd: number;
  readonly overlapStart: number;
  readonly overlapEnd: number;
  readonly wantInlineFragment: boolean;
  readonly startAtOverlap?: boolean;
  readonly request: ConditionalFieldRecallRequest;
  readonly tracker: BudgetTracker;
  readonly onWork?: PassageWorkReporter;
}>): ReadableSourceWindow | undefined {
  const { entry, occUnreadStart, occUnreadEnd, overlapStart, overlapEnd, wantInlineFragment, request, tracker, onWork } = params;
  const reader = request.readers.sourceRoot;
  if (reader === undefined || entry.target.kind !== "source_evidence") return undefined;
  const metadataReserve = request.readers.sourceRootMetadataByteLimit ?? 0;
  if (tracker.remainingWork < 5 || tracker.availableSourceMemory <= metadataReserve) return undefined;
  const maxBytes = wantInlineFragment ? MAX_OCCURRENCE_READ_BYTES : PROBE_BYTE_LIMIT;
  const desiredStart = wantInlineFragment && params.startAtOverlap !== true
    ? Math.max(occUnreadStart, overlapStart - MATCH_ANCHOR_PREFIX_BYTES)
    : overlapStart;
  for (let delta = 0; delta <= 3; delta += 1) {
    const offset = desiredStart + delta;
    if (offset >= overlapEnd || offset >= occUnreadEnd) break;
    const byteLimit = Math.max(1, Math.min(maxBytes, occUnreadEnd - offset));
    if (tracker.remainingWork < 5) break;
    const page = reader({
      purpose: "payload",
      workspaceId: request.workspace_id,
      rootKind: entry.target.root_kind,
      rootId: entry.target.root_id,
      revision: entry.target.source_version,
      digest: entry.target.content_digest,
      evidenceObjectId: entry.target.evidence_object_id,
      offset,
      byteLimit,
      nativeByteLimit: tracker.availableSourceMemory,
      workLimit: Math.max(0, tracker.remainingWork - 2)
    });
    const visits = Math.max(1, page.nativeWork ?? page.rowsRead);
    tracker.remainingWork = Math.max(0, tracker.remainingWork - visits - 2);
    onWork?.({ native_visits: visits, native_bytes: page.bytesRead + (page.metadataBytes ?? 0), native_rows: page.rowsRead });
    if (!page.unavailable && hasReadableWindow(page.row)) {
      const row = page.row;
      if (Buffer.byteLength(row.content, "utf8") === row.content_end - row.content_start) {
        return row;
      }
    }
    if (page.resourceLimited) return undefined;
  }
  return undefined;
}

function hasReadableWindow(row: SourceRootObserverRow | null | undefined): row is ReadableSourceWindow {
  return (
    row != null &&
    row.content !== undefined &&
    row.content_start !== undefined &&
    row.content_end !== undefined &&
    row.content_end > row.content_start
  );
}

/** Verify an exact UTF-8 scalar boundary `open_at` strictly inside the unread occurrence window. */
export function verifyOpenAtOffset(params: Readonly<{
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
  const matchEndInOcc = Math.min(occEnd, match.end_byte);
  const matchLen = matchEndInOcc - openAt;
  let rawStart: number;
  if (matchLen <= cap) {
    const anchored = Math.max(occStart, openAt - MATCH_ANCHOR_PREFIX_BYTES);
    rawStart = matchEndInOcc - anchored > cap ? Math.max(occStart, Math.min(openAt, matchEndInOcc - cap)) : anchored;
  } else {
    rawStart = openAt;
  }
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
