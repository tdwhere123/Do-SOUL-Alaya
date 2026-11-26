import {
  canonicalJson,
  type GroundedDifferenceEdge,
  type GroundedEqualityEdge,
  type GroundedObservation,
  type IssuedSpanEntry,
  type PhysicalByteInterval
} from "@do-soul/alaya-protocol";

type MergedByteRange = Readonly<{ start_byte: number; end_byte: number }>;
export type MergedVersionedIntervalMap = ReadonlyMap<string, readonly MergedByteRange[]>;

/** Single canonical key for a workspace+versioned physical source pin across reducer, selector, dominance, and verifier. */
export function versionedPinKey(
  pin: Pick<PhysicalByteInterval, "workspace_id" | "root_id" | "source_version" | "content_digest">,
  defaultWorkspaceId = ""
): string {
  return canonicalJson([pin.workspace_id ?? defaultWorkspaceId, pin.root_id, pin.source_version, pin.content_digest]);
}

/** Infers a shared workspace fallback when all declared pins and observations belong to a single workspace. */
export function inferDefaultWorkspaceId(
  observations: readonly Pick<GroundedObservation, "workspace_id">[],
  pins?: readonly Pick<PhysicalByteInterval, "workspace_id">[]
): string {
  const ids = new Set<string>();
  for (const pin of pins ?? []) {
    if (pin.workspace_id !== undefined) ids.add(pin.workspace_id);
  }
  for (const obs of observations) ids.add(obs.workspace_id);
  return ids.size === 1 ? [...ids][0]! : "";
}

/** Merges overlapping or adjacent physical intervals per (workspace_id, root_id, source_version, content_digest). */
export function mergeVersionedPhysicalIntervals(
  intervals: readonly PhysicalByteInterval[],
  defaultWorkspaceId = ""
): MergedVersionedIntervalMap {
  const byRoot = new Map<string, PhysicalByteInterval[]>();
  for (const interval of intervals) {
    const key = versionedPinKey(interval, defaultWorkspaceId);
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
  span: Pick<IssuedSpanEntry, "workspace_id" | "root_id" | "source_version" | "content_digest" | "abs_start" | "abs_end">,
  mergedIntervals: MergedVersionedIntervalMap,
  defaultWorkspaceId = ""
): boolean {
  const ranges = mergedIntervals.get(versionedPinKey(span, defaultWorkspaceId));
  if (ranges === undefined) return false;
  return ranges.some((range) => range.start_byte <= span.abs_start && span.abs_end <= range.end_byte);
}

/** Checks whether a pinned span overlaps any byte range in the merged versioned interval map. */
export function spanOverlapsMergedIntervals(
  span: Pick<IssuedSpanEntry, "workspace_id" | "root_id" | "source_version" | "content_digest" | "abs_start" | "abs_end">,
  mergedIntervals: MergedVersionedIntervalMap,
  defaultWorkspaceId = ""
): boolean {
  const ranges = mergedIntervals.get(versionedPinKey(span, defaultWorkspaceId));
  return ranges !== undefined && ranges.some((range) => Math.max(span.abs_start, range.start_byte) < Math.min(span.abs_end, range.end_byte));
}

/** Checks that every span required by an observation (mention, supporting, time) is covered at its pinned version/digest. */
export function isObservationPhysicallyCovered(
  observation: GroundedObservation,
  mergedIntervals: MergedVersionedIntervalMap,
  defaultWorkspaceId = ""
): boolean {
  const matchesPinAndCovered = (span: IssuedSpanEntry): boolean =>
    span.root_id === observation.root_id &&
    span.source_version === observation.source_version &&
    span.content_digest === observation.content_digest &&
    (span.workspace_id === undefined || span.workspace_id === observation.workspace_id) &&
    isSpanPhysicallyCovered({ ...span, workspace_id: span.workspace_id ?? observation.workspace_id }, mergedIntervals, defaultWorkspaceId);

  if (!matchesPinAndCovered(observation.mention_span)) return false;
  for (const span of observation.supporting_spans) {
    if (!matchesPinAndCovered(span)) return false;
  }
  if (observation.temporal_reading.kind === "interval") {
    if (!matchesPinAndCovered(observation.temporal_reading.time_span)) return false;
  }
  return true;
}

/** Checks that both endpoints of an E/Delta edge are visible and all its supporting spans are physically covered. */
export function isEdgePhysicallyCovered(
  edge: Pick<GroundedEqualityEdge | GroundedDifferenceEdge, "left_observation_id" | "right_observation_id" | "supporting_spans">,
  visibleObservationIds: ReadonlySet<string>,
  mergedIntervals?: MergedVersionedIntervalMap,
  defaultWorkspaceId = ""
): boolean {
  if (!visibleObservationIds.has(edge.left_observation_id) || !visibleObservationIds.has(edge.right_observation_id)) {
    return false;
  }
  if (mergedIntervals === undefined) return true;
  return edge.supporting_spans.every((span) => isSpanPhysicallyCovered(span, mergedIntervals, defaultWorkspaceId));
}
