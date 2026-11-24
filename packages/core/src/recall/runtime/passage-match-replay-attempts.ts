import {
  indexEntryCacheKey,
  sourceEvidenceRootKey,
  type InformationIndex
} from "@do-soul/alaya-protocol";
import {
  canTryPassageFragment,
  type BudgetTracker
} from "./passage-match-budget.js";
import type { encodeIndexResults, encodeRecallPageResponse } from "./recall-page-encoding.js";
import {
  MAX_OCCURRENCE_READ_BYTES,
  MIN_PASSAGE_INVENTORY_WORK,
  MIN_PASSAGE_SOURCE_READ_WORK,
  PASSAGE_FRAGMENT_CAP_LADDER,
  PASSAGE_SOURCE_READ_FRAMING_WORK,
  UTF8_FORWARD_SNAP_BYTES,
  cacheInventoryEntry,
  collectDeliveredIntervalsByRoot,
  debitPassageReadWork,
  findEarliestIntersectingOccurrence,
  matchWindowPlan,
  mergeIntervals,
  readMatchWindow,
  subtractIntervals,
  type ByteInterval,
  type ReadableSourceWindow,
  type VerifiedMessageOccurrence
} from "./passage-match-intervals.js";
import type {
  PassageItemEnrichment,
  PassagePageEnrichmentAttempt
} from "./passage-match-replay.js";
import { minimumAttemptWork, replayAttemptMeasurements } from "./passage-match-replay-work.js";

function isNonNegSafeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

type BoundOccurrenceTarget = Readonly<{
  readonly workspace_id: string;
  readonly root_id: string;
  readonly source_version: string;
  readonly content_digest: string;
}>;

export type BoundOccurrenceReader = (
  target: BoundOccurrenceTarget,
  allowance: BoundReadAllowance
) => MeteredBoundRead<readonly VerifiedMessageOccurrence[] | null>;

type MeteredBoundRead<T> = Readonly<{ readonly value: T; readonly nativeWork: number }>;

type BoundReadAllowance = Readonly<{
  readonly workLimit: number;
  readonly nativeByteLimit: number;
}>;

type BoundSourceTarget = BoundOccurrenceTarget & Readonly<{
  readonly root_kind: "source_record";
  readonly evidence_object_id: string | null;
}>;

export type BoundSourceWindowReader = (
  target: BoundSourceTarget,
  startByte: number,
  byteLimit: number,
  allowance: BoundReadAllowance
) => MeteredBoundRead<ReadableSourceWindow | null | undefined>;

type IndexEntrySlot = Readonly<{
  readonly entry: InformationIndex["entries"][number];
  readonly idx: number;
}>;

type AttemptReplay = Readonly<{
  readonly baseWire: ReturnType<typeof encodeRecallPageResponse>;
  readonly tracker: BudgetTracker;
  readonly prepared: Record<string, PassageItemEnrichment>;
  readonly acceptedFragmentsByRoot: Set<string>;
  readonly inventoryCache: Map<string, readonly VerifiedMessageOccurrence[] | null>;
  readonly readBoundOccurrences?: BoundOccurrenceReader;
  readonly readBoundSourceWindow?: BoundSourceWindowReader;
}>;

function readReplayInventory(replay: AttemptReplay, rootKey: string, target: BoundOccurrenceTarget) {
  const { tracker, inventoryCache, readBoundOccurrences } = replay;
  const cached = inventoryCache.get(rootKey);
  if (cached !== undefined) return cached;
  let inventory = null;
  if (readBoundOccurrences !== undefined && tracker.remainingWork >= MIN_PASSAGE_INVENTORY_WORK) {
    const read = readBoundOccurrences(target, {
      workLimit: tracker.remainingWork,
      nativeByteLimit: tracker.availableSourceMemory
    });
    inventory = read.value;
    debitPassageReadWork(tracker, read.nativeWork);
  }
  cacheInventoryEntry(inventoryCache, rootKey, inventory, tracker);
  return inventory;
}

function verifyOccurrence(occ: NonNullable<PassagePageEnrichmentAttempt["verified_occurrence"]>,
  inventory: readonly VerifiedMessageOccurrence[] | null): string | null {
  if (inventory === null) {
    return "passage_enrichment bound host inventory unavailable for verified_occurrence";
  }
  for (let i = 1; i < inventory.length; i += 1) {
    if (inventory[i]!.start_byte < inventory[i - 1]!.end_byte) {
      return "passage_enrichment overlapping bound host occurrences for root";
    }
  }
  const matched = inventory.find((item) => item.occurrence_id === occ.occurrence_id);
  if (matched === undefined || matched.start_byte !== occ.start_byte || matched.end_byte !== occ.end_byte || matched.role !== occ.recorded_role) {
    return "passage_enrichment attempt verified_occurrence differs from bound host inventory";
  }
  return null;
}

function validateReadWindow(
  readWindow: PassagePageEnrichmentAttempt["read_window"]
): string | null {
  if (readWindow === undefined) return null;
  if (
    !isNonNegSafeInt(readWindow.content_start) ||
    !isNonNegSafeInt(readWindow.content_end) ||
    !isNonNegSafeInt(readWindow.bytes_read) ||
    readWindow.content_end <= readWindow.content_start ||
    (readWindow.rejected_inline_read !== undefined && readWindow.rejected_inline_read !== true) ||
    readWindow.bytes_read > MAX_OCCURRENCE_READ_BYTES ||
    readWindow.content_end - readWindow.content_start !== readWindow.bytes_read
  ) {
    return "passage_enrichment attempt read_window is malformed";
  }
  return null;
}

/** Positively prove every byte in `[overlapStart, windowStart)` is a continuation byte of one valid UTF-8 scalar. */
function verifySkippedUtf8ContinuationBytes(
  read: (offset: number, limit: number) => ReadableSourceWindow | null | undefined,
  overlapStart: number,
  windowStart: number
): boolean {
  const skipped = windowStart - overlapStart;
  if (skipped <= 0 || skipped > UTF8_FORWARD_SNAP_BYTES) return false;
  for (let back = 1; back <= UTF8_FORWARD_SNAP_BYTES; back += 1) {
    const leadStart = overlapStart - back;
    const scalarLen = windowStart - leadStart;
    if (leadStart < 0 || scalarLen < 2 || scalarLen > 4) continue;
    const scalar = read(leadStart, scalarLen);
    if (scalar == null || scalar.content_start !== leadStart || scalar.content_end !== windowStart) continue;
    const buf = Buffer.from(scalar.content, "utf8");
    if (buf.length !== scalarLen) continue;
    if ((buf[0]! & 0xc0) === 0x80) continue;
    let allContinuation = true;
    for (let i = 1; i < buf.length; i += 1) {
      if ((buf[i]! & 0xc0) !== 0x80) {
        allContinuation = false;
        break;
      }
    }
    if (allContinuation) return true;
  }
  return false;
}

function validateTriedCaps(triedCaps: unknown): string | null {
  if (!Array.isArray(triedCaps) || triedCaps.length > PASSAGE_FRAGMENT_CAP_LADDER.length) {
    return "passage_enrichment attempt tried_caps is malformed";
  }
  for (let i = 0; i < triedCaps.length; i += 1) {
    if (triedCaps[i] !== PASSAGE_FRAGMENT_CAP_LADDER[i]) {
      return "passage_enrichment attempt tried_caps diverges from fragment cap ladder";
    }
  }
  return null;
}

function verifySingleEnrichmentAttempt(
  attempt: PassagePageEnrichmentAttempt,
  entry: InformationIndex["entries"][number],
  payloadAvailable: boolean,
  deliveredByRoot: Map<string, ByteInterval[]>,
  completeEndByRoot: Map<string, number>,
  replay: AttemptReplay
): string | null {
  if (
    !payloadAvailable ||
    entry.target.kind !== "source_evidence" ||
    entry.target.root_kind !== "source_record" ||
    entry.target.root_id !== attempt.root_id ||
    entry.target.span === undefined
  ) {
    return "passage_enrichment attempt target differs from index entry";
  }
  const navLoc = entry.navigation?.location;
  if (
    !isNonNegSafeInt(attempt.base_span.content_start) ||
    !isNonNegSafeInt(attempt.base_span.content_end) ||
    !isNonNegSafeInt(attempt.match.start_byte) ||
    !isNonNegSafeInt(attempt.match.end_byte) ||
    attempt.match.end_byte <= attempt.match.start_byte ||
    navLoc === undefined ||
    attempt.match.start_byte !== navLoc.start_byte ||
    attempt.match.end_byte !== navLoc.end_byte ||
    attempt.base_span.content_start !== entry.target.span.content_start ||
    attempt.base_span.content_end !== entry.target.span.content_end
  ) {
    return "passage_enrichment attempt span or match differs from index entry";
  }
  const capsError = validateTriedCaps(attempt.tried_caps);
  if (capsError !== null) return capsError;
  const rwError = validateReadWindow(attempt.read_window);
  if (rwError !== null) return rwError;
  const rootKey = sourceEvidenceRootKey(entry.target);
  const delivered = deliveredByRoot.get(rootKey) ?? [];
  const completeEnd = completeEndByRoot.get(rootKey);
  const effectiveMatchEnd = completeEnd === undefined ? attempt.match.end_byte : Math.min(attempt.match.end_byte, completeEnd);
  const unreadMatchSub = subtractIntervals({ start: attempt.match.start_byte, end: effectiveMatchEnd }, delivered);
  if (unreadMatchSub.length === 0) {
    return "passage_enrichment attempt match is already covered or beyond complete extent";
  }
  let overlapStart = 0;
  let overlapEnd = 0;
  let unreadOccSpan: ByteInterval | undefined;
  const inventory = readReplayInventory(replay, rootKey, entry.target);
  if (attempt.verified_occurrence !== undefined) {
    const occ = attempt.verified_occurrence;
    const inventoryError = verifyOccurrence(occ, inventory);
    if (inventoryError !== null) return inventoryError;
    const earliest = findEarliestIntersectingOccurrence(inventory!, unreadMatchSub);
    if (earliest === undefined) {
      return "passage_enrichment attempt verified_occurrence does not intersect unread match";
    }
    if (earliest.occurrence.occurrence_id !== occ.occurrence_id) {
      return "passage_enrichment attempt skipped earlier verified_occurrence";
    }
    overlapStart = earliest.overlapStart;
    overlapEnd = earliest.overlapEnd;
    unreadOccSpan = subtractIntervals({ start: occ.start_byte, end: occ.end_byte }, delivered)
      .find((sub) => overlapStart >= sub.start && overlapStart < sub.end);
    if (unreadOccSpan === undefined) {
      return "passage_enrichment attempt verified_occurrence lacks unread span at match overlap";
    }
  }
  const rw = attempt.read_window;
  const emitsOutput = attempt.open_at !== undefined || attempt.accepted_fragment !== undefined;
  const canTryFragment = canTryPassageFragment(replay.tracker, replay.acceptedFragmentsByRoot, rootKey);
  if ((!canTryFragment && (attempt.tried_caps.length > 0 || attempt.accepted_fragment !== undefined)) ||
      (canTryFragment && attempt.open_at !== undefined && attempt.tried_caps.length === 0) ||
      (attempt.open_at === undefined && attempt.tried_caps.length > 0)) {
    return "passage_enrichment attempt tried_caps differs from producer fragment eligibility";
  }
  const windowPlan = matchWindowPlan({ occUnreadStart: unreadOccSpan?.start ?? 0, overlapStart, wantInlineFragment: canTryFragment });
  const startsAtFirstWindow = rw !== undefined && rw.content_start >= windowPlan.start &&
    rw.content_start <= windowPlan.start + UTF8_FORWARD_SNAP_BYTES;
  const startsAtRetry = rw !== undefined && canTryFragment && rw.content_start >= overlapStart &&
    rw.content_start <= overlapStart + UTF8_FORWARD_SNAP_BYTES;
  if (rw !== undefined) {
    if (
      unreadOccSpan === undefined ||
      (!startsAtFirstWindow && !startsAtRetry) ||
      rw.content_start >= overlapEnd ||
      rw.bytes_read > Math.min(windowPlan.maxBytes, unreadOccSpan.end - rw.content_start) ||
      (rw.rejected_inline_read === true) !== (!emitsOutput && canTryFragment)
    ) {
      return "passage_enrichment attempt read_window outside unread occurrence";
    }
  }
  // Reject all decidable open_at / accepted_fragment bounds BEFORE hydrating source bytes.
  if (attempt.open_at !== undefined) {
    if (
      !isNonNegSafeInt(attempt.open_at) ||
      unreadOccSpan === undefined ||
      rw === undefined ||
      attempt.open_at < overlapStart ||
      attempt.open_at >= overlapEnd ||
      attempt.open_at < unreadOccSpan.start ||
      attempt.open_at >= unreadOccSpan.end ||
      attempt.open_at < rw.content_start ||
      attempt.open_at >= rw.content_end
    ) {
      return "passage_enrichment attempt open_at out of bounds";
    }
  }
  let acceptedCap: number | undefined;
  if (attempt.accepted_fragment !== undefined) {
    const frag = attempt.accepted_fragment;
    acceptedCap = attempt.tried_caps.length > 0 ? attempt.tried_caps[attempt.tried_caps.length - 1] : undefined;
    if (
      unreadOccSpan === undefined ||
      rw === undefined ||
      acceptedCap === undefined ||
      attempt.open_at === undefined ||
      !isNonNegSafeInt(frag.start_byte) ||
      !isNonNegSafeInt(frag.end_byte) ||
      !isNonNegSafeInt(frag.bytes) ||
      typeof frag.text_sha256 !== "string" ||
      (frag.content_complete !== undefined && typeof frag.content_complete !== "boolean") ||
      frag.bytes <= 0 ||
      frag.bytes > acceptedCap ||
      frag.end_byte - frag.start_byte !== frag.bytes ||
      frag.start_byte < windowPlan.start ||
      frag.end_byte > unreadOccSpan.end ||
      frag.start_byte < rw.content_start ||
      frag.end_byte > rw.content_end ||
      frag.start_byte > attempt.open_at ||
      Math.min(frag.end_byte, overlapEnd) <= Math.max(frag.start_byte, overlapStart)
    ) {
      return "passage_enrichment attempt accepted_fragment outside unread match or read_window";
    }
  }
  if (emitsOutput || rw !== undefined || attempt.verified_occurrence !== undefined) {
    const { tracker, readBoundSourceWindow } = replay;
    if (unreadOccSpan === undefined || (emitsOutput && rw === undefined) || (rw !== undefined && readBoundSourceWindow === undefined)) {
      return "passage_enrichment replay requires read_window and bound source window reader";
    }
    if (rw !== undefined) {
      const firstWindowReads = startsAtFirstWindow ? rw.content_start - windowPlan.start + 1 : Infinity;
      const minimumReads = startsAtRetry ? Math.min(firstWindowReads, 2) : firstWindowReads;
      if (tracker.remainingWork < minimumAttemptWork(replay, attempt, minimumReads)) {
        return "passage_enrichment attempt exceeds work allowance before source read";
      }
    }
    const sourceTarget: BoundSourceTarget = {
      workspace_id: entry.target.workspace_id,
      root_kind: "source_record",
      root_id: entry.target.root_id,
      source_version: entry.target.source_version,
      content_digest: entry.target.content_digest,
      evidence_object_id: entry.target.evidence_object_id
    };
    if (emitsOutput && rw!.content_start > overlapStart && readBoundSourceWindow !== undefined) {
      // These short proof reads are specific to replay. The producer's reads are metered below.
      const proofAllowance = { workLimit: tracker.remainingWork - PASSAGE_SOURCE_READ_FRAMING_WORK,
        nativeByteLimit: tracker.availableSourceMemory };
      if (!verifySkippedUtf8ContinuationBytes((offset, limit) => readBoundSourceWindow(sourceTarget, offset, limit, proofAllowance).value,
        overlapStart, rw!.content_start)) {
        return "passage_enrichment attempt read_window skipped valid UTF-8 boundary at match start";
      }
    }
    const verified = readMatchWindow({
      occUnreadStart: unreadOccSpan.start,
      occUnreadEnd: unreadOccSpan.end,
      overlapStart,
      overlapEnd,
      wantInlineFragment: canTryFragment,
      delivered
    }, (offset, byteLimit) => {
      if (readBoundSourceWindow === undefined || tracker.remainingWork < MIN_PASSAGE_SOURCE_READ_WORK) return null;
      const read = readBoundSourceWindow(sourceTarget, offset, byteLimit, {
        workLimit: tracker.remainingWork - PASSAGE_SOURCE_READ_FRAMING_WORK,
        nativeByteLimit: tracker.availableSourceMemory
      });
      debitPassageReadWork(tracker, read.nativeWork, PASSAGE_SOURCE_READ_FRAMING_WORK);
      return read.value;
    });
    const boundSlice = verified?.sourceWindow;
    if (rw === undefined) return boundSlice === undefined ? null : "passage_enrichment attempt omitted available source window";
    if (boundSlice === undefined || boundSlice.content_start !== rw.content_start || boundSlice.content_end !== rw.content_end) {
      return "passage_enrichment read_window differs from producer bounded source window";
    }
    if (emitsOutput && attempt.open_at !== verified?.openAt) {
      return "passage_enrichment attempt open_at differs from bound source boundary";
    }
    const measurement = replayAttemptMeasurements(replay, attempt, boundSlice, verified?.openAt);
    if ("error" in measurement) return measurement.error;
    const frag = measurement.fragment;
    if (frag !== undefined) {
      replay.acceptedFragmentsByRoot.add(rootKey);
      deliveredByRoot.set(rootKey, mergeIntervals([...delivered, { start: frag.start_byte, end: frag.end_byte }]));
      if (frag.content_complete === true) {
        completeEndByRoot.set(rootKey, Math.max(completeEnd ?? 0, frag.end_byte));
      }
    }
  }
  return null;
}

/** Reconstruct the producer's prepared map before handler settlement can trim delivery. */
export function replayPreparedPassageEnrichment(
  settledIndex: InformationIndex,
  baseResults: ReturnType<typeof encodeIndexResults>,
  attempts: readonly PassagePageEnrichmentAttempt[],
  budget: Pick<AttemptReplay, "baseWire" | "tracker">,
  readBoundOccurrences?: BoundOccurrenceReader,
  readBoundSourceWindow?: BoundSourceWindowReader
): string | Readonly<Record<string, PassageItemEnrichment>> {
  const entryByKey = new Map<string, IndexEntrySlot>(
    settledIndex.entries.map((entry, idx) => [indexEntryCacheKey(entry), { entry, idx }] as const)
  );
  const replay: AttemptReplay = { ...budget, readBoundOccurrences, readBoundSourceWindow, prepared: {},
    acceptedFragmentsByRoot: new Set(), inventoryCache: new Map() };
  const { deliveredByRoot, completeEndByRoot } = collectDeliveredIntervalsByRoot(settledIndex.entries, baseResults);
  let lastEntryIdx = -1;
  for (const attempt of attempts) {
    const found = entryByKey.get(attempt.entry_key);
    if (found === undefined) {
      return "passage_enrichment attempt references unknown index entry";
    }
    if (found.idx <= lastEntryIdx) {
      return "passage_enrichment attempts out of settled index order";
    }
    lastEntryIdx = found.idx;
    const attemptError = verifySingleEnrichmentAttempt(
      attempt,
      found.entry,
      baseResults[found.idx]?.payload_available === true,
      deliveredByRoot,
      completeEndByRoot,
      replay
    );
    if (attemptError !== null) return attemptError;
  }
  return replay.prepared;
}
