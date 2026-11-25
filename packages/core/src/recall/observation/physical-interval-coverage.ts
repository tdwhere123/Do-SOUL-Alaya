import {
  canonicalJson,
  type AdmittedMention,
  type IssuedSpanEntry,
  type PhysicalByteInterval
} from "@do-soul/alaya-protocol";

type MergedByteRange = Readonly<{ start_byte: number; end_byte: number }>;
type MergedVersionedIntervalMap = ReadonlyMap<string, readonly MergedByteRange[]>;

function versionedPhysicalKey(rootId: string, sourceVersion: string, contentDigest: string): string {
  return canonicalJson([rootId, sourceVersion, contentDigest]);
}

/** Merges overlapping or adjacent physical intervals per (root_id, source_version, content_digest). */
export function mergeVersionedPhysicalIntervals(
  intervals: readonly PhysicalByteInterval[]
): MergedVersionedIntervalMap {
  const byRoot = new Map<string, PhysicalByteInterval[]>();
  for (const interval of intervals) {
    const key = versionedPhysicalKey(interval.root_id, interval.source_version, interval.content_digest);
    const bucket = byRoot.get(key) ?? [];
    bucket.push(interval);
    byRoot.set(key, bucket);
  }
  const merged = new Map<string, readonly MergedByteRange[]>();
  for (const [key, list] of byRoot) {
    const sorted = [...list].sort((a, b) => a.start_byte - b.start_byte || a.end_byte - b.end_byte);
    const ranges: MergedByteRange[] = [];
    let curStart = sorted[0]!.start_byte;
    let curEnd = sorted[0]!.end_byte;
    for (let i = 1; i < sorted.length; i += 1) {
      const next = sorted[i]!;
      if (next.start_byte <= curEnd) {
        if (next.end_byte > curEnd) curEnd = next.end_byte;
      } else {
        ranges.push({ start_byte: curStart, end_byte: curEnd });
        curStart = next.start_byte;
        curEnd = next.end_byte;
      }
    }
    ranges.push({ start_byte: curStart, end_byte: curEnd });
    merged.set(key, ranges);
  }
  return merged;
}

/** Checks whether a pinned span's [abs_start, abs_end) is covered by the merged versioned interval map. */
export function isSpanPhysicallyCovered(
  span: Pick<IssuedSpanEntry, "root_id" | "source_version" | "content_digest" | "abs_start" | "abs_end">,
  mergedIntervals: MergedVersionedIntervalMap
): boolean {
  const ranges = mergedIntervals.get(
    versionedPhysicalKey(span.root_id, span.source_version, span.content_digest)
  );
  if (ranges === undefined) return false;
  return ranges.some((range) => range.start_byte <= span.abs_start && span.abs_end <= range.end_byte);
}

/** Checks that every span required by a mention (mention, qualifiers, holder, time) is covered at its pinned version/digest. */
export function isMentionPhysicallyCovered(
  mention: AdmittedMention,
  activeSpansById: ReadonlyMap<string, IssuedSpanEntry>,
  mergedIntervals: MergedVersionedIntervalMap
): boolean {
  const matchesPinAndCovered = (span: IssuedSpanEntry): boolean =>
    span.root_id === mention.root_id &&
    span.source_version === mention.source_version &&
    span.content_digest === mention.content_digest &&
    isSpanPhysicallyCovered(span, mergedIntervals);

  if (!matchesPinAndCovered(mention.mention_span)) return false;
  for (const qSpan of mention.qualifier_spans) {
    if (!matchesPinAndCovered(qSpan)) return false;
  }
  if (mention.holder_role.status === "attributed") {
    const holderSpan = mention.holder_span ?? activeSpansById.get(mention.holder_role.holder_span_id);
    if (holderSpan === undefined || !matchesPinAndCovered(holderSpan)) return false;
  }
  if (mention.temporal_qualification.status === "qualified") {
    const timeSpan = mention.time_span ?? activeSpansById.get(mention.temporal_qualification.time_span_id);
    if (timeSpan === undefined || !matchesPinAndCovered(timeSpan)) return false;
  }
  return true;
}
