import {
  indexEntryCacheKey,
  sourceEvidenceRootKey,
  type InformationIndex
} from "@do-soul/alaya-protocol";
import { fieldContractSha256 } from "../../shared/field-hash.js";
import type { encodeIndexResults } from "./recall-page-encoding.js";
import {
  MATCH_ANCHOR_PREFIX_BYTES,
  MAX_OCCURRENCE_READ_BYTES,
  PASSAGE_FRAGMENT_CAP_LADDER,
  PROBE_BYTE_LIMIT,
  collectDeliveredIntervalsByRoot,
  findEarliestIntersectingOccurrence,
  mergeIntervals,
  readMatchWindow,
  sliceOccurrenceFragment,
  subtractIntervals,
  type ByteInterval,
  type ReadableSourceWindow,
  type VerifiedMessageOccurrence
} from "./passage-match-intervals.js";
import type {
  PassageItemEnrichment,
  PassagePageEnrichmentAttempt
} from "./passage-match-replay.js";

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
  target: BoundOccurrenceTarget
) => readonly VerifiedMessageOccurrence[] | null;

type BoundSourceTarget = BoundOccurrenceTarget & Readonly<{
  readonly root_kind: "source_record";
  readonly evidence_object_id: string | null;
}>;

export type BoundSourceWindowReader = (
  target: BoundSourceTarget,
  startByte: number,
  byteLimit: number
) => ReadableSourceWindow | null | undefined;

type IndexEntrySlot = Readonly<{
  readonly entry: InformationIndex["entries"][number];
  readonly idx: number;
}>;

/** Pass 1: validate claimed occurrences and bind every claimed root against its full source-revision host inventory. */
function collectKnownOccurrencesByRoot(
  attempts: readonly PassagePageEnrichmentAttempt[],
  entryByKey: ReadonlyMap<string, IndexEntrySlot>,
  readBoundOccurrences?: BoundOccurrenceReader
): Readonly<{ readonly ok: true; readonly byRoot: Map<string, readonly VerifiedMessageOccurrence[]> } | { readonly ok: false; readonly reason: string }> {
  const byRoot = new Map<string, readonly VerifiedMessageOccurrence[]>();
  for (const attempt of attempts) {
    const found = entryByKey.get(attempt.entry_key);
    if (found === undefined || found.entry.target.kind !== "source_evidence") continue;
    const occ = attempt.verified_occurrence;
    if (occ === undefined) continue;
    if (
      typeof occ.occurrence_id !== "string" ||
      !isNonNegSafeInt(occ.start_byte) ||
      !isNonNegSafeInt(occ.end_byte) ||
      occ.end_byte <= occ.start_byte ||
      (occ.recorded_role !== null && typeof occ.recorded_role !== "string")
    ) {
      return { ok: false, reason: "passage_enrichment attempt verified_occurrence is malformed" };
    }
    if (readBoundOccurrences === undefined) {
      return { ok: false, reason: "passage_enrichment replay requires bound host inventory reader for verified_occurrence" };
    }
    const rootKey = sourceEvidenceRootKey(found.entry.target);
    let fullInventory = byRoot.get(rootKey);
    if (fullInventory === undefined) {
      const bound = readBoundOccurrences({
        workspace_id: found.entry.target.workspace_id,
        root_id: found.entry.target.root_id,
        source_version: found.entry.target.source_version,
        content_digest: found.entry.target.content_digest
      });
      if (bound === null) {
        return { ok: false, reason: "passage_enrichment bound host inventory unavailable for verified_occurrence" };
      }
      for (let i = 1; i < bound.length; i += 1) {
        if (bound[i]!.start_byte < bound[i - 1]!.end_byte) {
          return { ok: false, reason: "passage_enrichment overlapping bound host occurrences for root" };
        }
      }
      fullInventory = bound;
      byRoot.set(rootKey, fullInventory);
    }
    const matched = fullInventory.find((item) => item.occurrence_id === occ.occurrence_id);
    if (
      matched === undefined ||
      matched.start_byte !== occ.start_byte ||
      matched.end_byte !== occ.end_byte ||
      matched.role !== occ.recorded_role
    ) {
      return { ok: false, reason: "passage_enrichment attempt verified_occurrence differs from bound host inventory" };
    }
  }
  return { ok: true, byRoot };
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
  readBoundSourceWindow: BoundSourceWindowReader,
  sourceTarget: BoundSourceTarget,
  overlapStart: number,
  windowStart: number
): boolean {
  const skipped = windowStart - overlapStart;
  if (skipped <= 0 || skipped > 3) return false;
  for (let back = 1; back <= 3; back += 1) {
    const leadStart = overlapStart - back;
    const scalarLen = windowStart - leadStart;
    if (leadStart < 0 || scalarLen < 2 || scalarLen > 4) continue;
    const scalar = readBoundSourceWindow(sourceTarget, leadStart, scalarLen);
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
  knownOccurrencesByRoot: ReadonlyMap<string, readonly VerifiedMessageOccurrence[]>,
  readBoundSourceWindow?: BoundSourceWindowReader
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
  if (attempt.verified_occurrence !== undefined) {
    const occ = attempt.verified_occurrence;
    const knownForRoot = knownOccurrencesByRoot.get(rootKey) ?? [];
    const earliest = findEarliestIntersectingOccurrence(knownForRoot, unreadMatchSub);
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
  const inlineRead = attempt.tried_caps.length > 0 || (!emitsOutput && rw?.rejected_inline_read === true);
  const minReadStart = unreadOccSpan === undefined ? 0 : Math.max(unreadOccSpan.start, overlapStart - MATCH_ANCHOR_PREFIX_BYTES);
  if (rw !== undefined) {
    if (
      unreadOccSpan === undefined ||
      rw.content_start < (inlineRead ? minReadStart : overlapStart) ||
      rw.content_end > unreadOccSpan.end ||
      rw.content_start >= overlapEnd ||
      rw.bytes_read > (inlineRead ? MAX_OCCURRENCE_READ_BYTES : PROBE_BYTE_LIMIT) ||
      (emitsOutput && rw.rejected_inline_read !== undefined)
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
      frag.start_byte < minReadStart ||
      frag.end_byte > unreadOccSpan.end ||
      frag.start_byte < rw.content_start ||
      frag.end_byte > rw.content_end ||
      frag.start_byte > attempt.open_at ||
      Math.min(frag.end_byte, overlapEnd) <= Math.max(frag.start_byte, overlapStart)
    ) {
      return "passage_enrichment attempt accepted_fragment outside unread match or read_window";
    }
  }
  let boundSlice: ReadableSourceWindow | undefined;
  let expectedOpenAt: number | undefined;
  if (emitsOutput || rw !== undefined) {
    if (unreadOccSpan === undefined || rw === undefined || readBoundSourceWindow === undefined) {
      return "passage_enrichment replay requires read_window and bound source window reader";
    }
    const sourceTarget: BoundSourceTarget = {
      workspace_id: entry.target.workspace_id,
      root_kind: "source_record",
      root_id: entry.target.root_id,
      source_version: entry.target.source_version,
      content_digest: entry.target.content_digest,
      evidence_object_id: entry.target.evidence_object_id
    };
    if (emitsOutput && rw.content_start > overlapStart) {
      if (!verifySkippedUtf8ContinuationBytes(readBoundSourceWindow, sourceTarget, overlapStart, rw.content_start)) {
        return "passage_enrichment attempt read_window skipped valid UTF-8 boundary at match start";
      }
    }
    const verified = readMatchWindow({
      occUnreadStart: unreadOccSpan.start,
      occUnreadEnd: unreadOccSpan.end,
      overlapStart,
      overlapEnd,
      wantInlineFragment: inlineRead,
      delivered
    }, (offset, byteLimit) => readBoundSourceWindow(sourceTarget, offset, byteLimit));
    boundSlice = verified?.sourceWindow;
    const matches = (window: ReadableSourceWindow | undefined) =>
      window?.content_start === rw.content_start && window.content_end === rw.content_end;
    // A rejected attempt can stop at its first window if the live allowance could not fund the retry.
    if (!matches(boundSlice) && (emitsOutput || !matches(verified?.initialWindow))) {
      return "passage_enrichment read_window differs from producer bounded source window";
    }
    if (emitsOutput) {
      expectedOpenAt = verified?.openAt;
      if (expectedOpenAt === undefined) {
        return "passage_enrichment attempt open_at cannot be verified against bound source";
      }
      if (attempt.open_at !== expectedOpenAt) {
        return "passage_enrichment attempt open_at differs from bound source boundary";
      }
    }
  }
  if (attempt.accepted_fragment !== undefined) {
    const frag = attempt.accepted_fragment;
    if (unreadOccSpan === undefined || rw === undefined || boundSlice === undefined || expectedOpenAt === undefined || acceptedCap === undefined) {
      return "passage_enrichment attempt accepted_fragment missing verified window";
    }
    const rwBuf = Buffer.from(boundSlice.content, "utf8");
    const expectedFrag = sliceOccurrenceFragment({
      contentStart: rw.content_start,
      contentBuf: rwBuf,
      occStart: Math.max(unreadOccSpan.start, rw.content_start),
      occEnd: Math.min(unreadOccSpan.end, rw.content_end),
      openAt: expectedOpenAt,
      match: attempt.match,
      cap: acceptedCap,
      role: attempt.verified_occurrence?.recorded_role ?? null,
      windowComplete: boundSlice.content_complete
    });
    if (
      expectedFrag === undefined ||
      frag.start_byte !== expectedFrag.start_byte ||
      frag.end_byte !== expectedFrag.end_byte ||
      frag.bytes !== expectedFrag.end_byte - expectedFrag.start_byte ||
      fieldContractSha256(expectedFrag.text) !== frag.text_sha256 ||
      (frag.content_complete === true) !== (expectedFrag.content_complete === true)
    ) {
      return "passage_enrichment attempt accepted_fragment differs from producer slicer";
    }
    deliveredByRoot.set(rootKey, mergeIntervals([...delivered, { start: frag.start_byte, end: frag.end_byte }]));
    if (frag.content_complete === true) {
      const prevComplete = completeEndByRoot.get(rootKey);
      if (prevComplete === undefined || frag.end_byte > prevComplete) {
        completeEndByRoot.set(rootKey, frag.end_byte);
      }
    }
  }
  return null;
}

/** Deterministic validation of enrichment attempts and `by_entry_key` against settled index entries and coverage evolution. */
export function verifyEnrichmentEntriesAgainstAttempts(
  settledIndex: InformationIndex,
  baseResults: ReturnType<typeof encodeIndexResults>,
  byEntryKey: Readonly<Record<string, PassageItemEnrichment>>,
  attempts: readonly PassagePageEnrichmentAttempt[],
  readBoundOccurrences?: BoundOccurrenceReader,
  readBoundSourceWindow?: BoundSourceWindowReader
): string | null {
  const entryByKey = new Map<string, IndexEntrySlot>(
    settledIndex.entries.map((entry, idx) => [indexEntryCacheKey(entry), { entry, idx }] as const)
  );
  const collected = collectKnownOccurrencesByRoot(attempts, entryByKey, readBoundOccurrences);
  if (!collected.ok) return collected.reason;
  const { deliveredByRoot, completeEndByRoot } = collectDeliveredIntervalsByRoot(settledIndex.entries, baseResults);
  const attemptByKey = new Map<string, PassagePageEnrichmentAttempt>();
  const attemptFragmentsByRoot = new Map<string, number>();
  let lastEntryIdx = -1;
  for (const attempt of attempts) {
    if (attemptByKey.has(attempt.entry_key)) {
      return "passage_enrichment duplicate attempt entry_key";
    }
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
      collected.byRoot,
      readBoundSourceWindow
    );
    if (attemptError !== null) return attemptError;
    if (attempt.accepted_fragment !== undefined && found.entry.target.kind === "source_evidence") {
      const rootKey = sourceEvidenceRootKey(found.entry.target);
      const count = (attemptFragmentsByRoot.get(rootKey) ?? 0) + 1;
      if (count > 1) return "passage_enrichment attempts exceed one fragment per root";
      attemptFragmentsByRoot.set(rootKey, count);
    }
    attemptByKey.set(attempt.entry_key, attempt);
  }
  const fragmentsByRoot = new Map<string, number>();
  for (const [entryKey, entryEnrich] of Object.entries(byEntryKey)) {
    const found = entryByKey.get(entryKey);
    if (found === undefined) {
      return "passage_enrichment references unknown index entry";
    }
    const entry = found.entry;
    const hasFrags = entryEnrich.extra_fragments !== undefined && entryEnrich.extra_fragments.length > 0;
    if (entryEnrich.open_at === undefined && !hasFrags) {
      return "passage_enrichment entry is empty";
    }
    const attempt = attemptByKey.get(entryKey);
    if (attempt === undefined) {
      return "passage_enrichment entry missing corresponding attempt";
    }
    if (attempt.verified_occurrence === undefined) {
      return "passage_enrichment emitted without verified_occurrence";
    }
    const occ = attempt.verified_occurrence;
    if (entryEnrich.open_at !== undefined) {
      if (!isNonNegSafeInt(entryEnrich.open_at) || attempt.open_at === undefined || entryEnrich.open_at !== attempt.open_at) {
        return "passage_enrichment open_at differs from attempt";
      }
    }
    if (hasFrags) {
      if (entryEnrich.extra_fragments!.length > 1 || attempt.accepted_fragment === undefined) {
        return "passage_enrichment fragment missing accepted_fragment attempt";
      }
      const frag = entryEnrich.extra_fragments![0]!;
      const expected = attempt.accepted_fragment;
      if (
        !isNonNegSafeInt(frag.start_byte) ||
        !isNonNegSafeInt(frag.end_byte) ||
        typeof frag.text !== "string" ||
        frag.start_byte !== expected.start_byte ||
        frag.end_byte !== expected.end_byte ||
        frag.end_byte - frag.start_byte !== expected.bytes ||
        Buffer.byteLength(frag.text, "utf8") !== expected.bytes ||
        fieldContractSha256(frag.text) !== expected.text_sha256 ||
        (frag.content_complete === true) !== (expected.content_complete === true)
      ) {
        return "passage_enrichment fragment differs from accepted_fragment";
      }
      if ((frag.recorded_role ?? null) !== occ.recorded_role) {
        return "passage_enrichment fragment role differs from verified_occurrence";
      }
      if (entry.target.kind === "source_evidence") {
        const rootKey = sourceEvidenceRootKey(entry.target);
        const count = (fragmentsByRoot.get(rootKey) ?? 0) + 1;
        if (count > 1) return "passage_enrichment exceeds one fragment per root";
        fragmentsByRoot.set(rootKey, count);
      }
    }
  }
  return null;
}
