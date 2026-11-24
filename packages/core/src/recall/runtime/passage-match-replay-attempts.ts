import {
  indexEntryCacheKey,
  sourceEvidenceRootKey,
  type InformationIndex
} from "@do-soul/alaya-protocol";
import { fieldContractSha256 } from "../../shared/field-hash.js";
import type { encodeIndexResults } from "./recall-page-encoding.js";
import {
  PASSAGE_FRAGMENT_CAP_LADDER,
  collectDeliveredIntervalsByRoot,
  findEarliestIntersectingOccurrence,
  mergeIntervals,
  subtractIntervals,
  type ByteInterval,
  type VerifiedMessageOccurrence
} from "./passage-match-intervals.js";
import type {
  PassageItemEnrichment,
  PassagePageEnrichmentAttempt
} from "./passage-match-replay.js";

function isNonNegSafeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

type IndexEntrySlot = Readonly<{
  readonly entry: InformationIndex["entries"][number];
  readonly idx: number;
}>;

/** Pass 1: validate and collect all verified occurrences established per source root across page attempts. */
function collectKnownOccurrencesByRoot(
  attempts: readonly PassagePageEnrichmentAttempt[],
  entryByKey: ReadonlyMap<string, IndexEntrySlot>
): Readonly<{ readonly ok: true; readonly byRoot: Map<string, readonly VerifiedMessageOccurrence[]> } | { readonly ok: false; readonly reason: string }> {
  const byRootId = new Map<string, Map<string, VerifiedMessageOccurrence>>();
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
    const rootKey = sourceEvidenceRootKey(found.entry.target);
    let rootMap = byRootId.get(rootKey);
    if (rootMap === undefined) {
      rootMap = new Map();
      byRootId.set(rootKey, rootMap);
    }
    const existing = rootMap.get(occ.occurrence_id);
    if (existing !== undefined) {
      if (
        existing.start_byte !== occ.start_byte ||
        existing.end_byte !== occ.end_byte ||
        existing.role !== occ.recorded_role
      ) {
        return { ok: false, reason: "passage_enrichment inconsistent verified_occurrence for root" };
      }
    } else {
      rootMap.set(occ.occurrence_id, {
        occurrence_id: occ.occurrence_id,
        start_byte: occ.start_byte,
        end_byte: occ.end_byte,
        role: occ.recorded_role
      });
    }
  }
  const sortedByRoot = new Map<string, readonly VerifiedMessageOccurrence[]>();
  for (const [rootKey, rootMap] of byRootId) {
    const sorted = [...rootMap.values()].sort((a, b) => a.start_byte - b.start_byte || a.end_byte - b.end_byte);
    for (let i = 1; i < sorted.length; i += 1) {
      if (sorted[i]!.start_byte < sorted[i - 1]!.end_byte) {
        return { ok: false, reason: "passage_enrichment overlapping verified_occurrences for root" };
      }
    }
    sortedByRoot.set(rootKey, sorted);
  }
  return { ok: true, byRoot: sortedByRoot };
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
    readWindow.content_end - readWindow.content_start !== readWindow.bytes_read
  ) {
    return "passage_enrichment attempt read_window is malformed";
  }
  return null;
}

function verifySingleEnrichmentAttempt(
  attempt: PassagePageEnrichmentAttempt,
  entry: InformationIndex["entries"][number],
  payloadAvailable: boolean,
  deliveredByRoot: Map<string, ByteInterval[]>,
  completeEndByRoot: ReadonlyMap<string, number>,
  knownOccurrencesByRoot: ReadonlyMap<string, readonly VerifiedMessageOccurrence[]>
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
      return "passage_enrichment attempt open_at outside unread match or read_window";
    }
  }
  if (attempt.accepted_fragment !== undefined) {
    const frag = attempt.accepted_fragment;
    if (
      unreadOccSpan === undefined ||
      rw === undefined ||
      !isNonNegSafeInt(frag.start_byte) ||
      !isNonNegSafeInt(frag.end_byte) ||
      !isNonNegSafeInt(frag.bytes) ||
      typeof frag.text_sha256 !== "string" ||
      frag.bytes <= 0 ||
      frag.bytes > PASSAGE_FRAGMENT_CAP_LADDER[0] ||
      frag.end_byte - frag.start_byte !== frag.bytes ||
      frag.start_byte < unreadOccSpan.start ||
      frag.end_byte > unreadOccSpan.end ||
      frag.start_byte < rw.content_start ||
      frag.end_byte > rw.content_end ||
      Math.min(frag.end_byte, overlapEnd) <= Math.max(frag.start_byte, overlapStart)
    ) {
      return "passage_enrichment attempt accepted_fragment outside unread match or read_window";
    }
    if (attempt.open_at !== undefined && attempt.open_at >= frag.start_byte && attempt.open_at < frag.end_byte) {
      return "passage_enrichment attempt open_at already covered by accepted_fragment";
    }
    deliveredByRoot.set(rootKey, mergeIntervals([...delivered, { start: frag.start_byte, end: frag.end_byte }]));
  }
  return null;
}

/** Deterministic validation of enrichment attempts and `by_entry_key` against settled index entries and coverage evolution. */
export function verifyEnrichmentEntriesAgainstAttempts(
  settledIndex: InformationIndex,
  baseResults: ReturnType<typeof encodeIndexResults>,
  byEntryKey: Readonly<Record<string, PassageItemEnrichment>>,
  attempts: readonly PassagePageEnrichmentAttempt[]
): string | null {
  const entryByKey = new Map<string, IndexEntrySlot>(
    settledIndex.entries.map((entry, idx) => [indexEntryCacheKey(entry), { entry, idx }] as const)
  );
  const collected = collectKnownOccurrencesByRoot(attempts, entryByKey);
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
      collected.byRoot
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
        fieldContractSha256(frag.text) !== expected.text_sha256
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
