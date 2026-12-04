import {
  canonicalJson,
  type GroundedDifferenceEdge,
  type GroundedEqualityEdge,
  type GroundedObservation,
  type IssuedSpanEntry,
  type PackCandidatePassage,
  type PhysicalByteInterval,
  type SourceExposureDescriptor
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";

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
    merged.set(key, mergeByteRanges(list));
  }
  return merged;
}

export function mergeByteRanges(ranges: readonly MergedByteRange[]): readonly MergedByteRange[] {
  const merged: MergedByteRange[] = [];
  for (const range of [...ranges].sort((a, b) => a.start_byte - b.start_byte || a.end_byte - b.end_byte)) {
    const last = merged.at(-1);
    if (last === undefined || last.end_byte < range.start_byte) {
      merged.push({ start_byte: range.start_byte, end_byte: range.end_byte });
    } else if (last.end_byte < range.end_byte) {
      merged[merged.length - 1] = { start_byte: last.start_byte, end_byte: range.end_byte };
    }
  }
  return merged;
}

export function mergePhysicalCoverage(
  incumbent: MergedVersionedIntervalMap, caller: readonly PhysicalByteInterval[] | undefined
): MergedVersionedIntervalMap {
  if (caller === undefined || caller.length === 0) return incumbent;
  const coverage = new Map(incumbent);
  for (const [pin, ranges] of mergeVersionedPhysicalIntervals(caller)) {
    coverage.set(pin, mergeByteRanges([...(coverage.get(pin) ?? []), ...ranges]));
  }
  return coverage;
}

export function uncoveredPhysicalBytes(candidate: MergedVersionedIntervalMap, baseline: MergedVersionedIntervalMap): number {
  let bytes = 0;
  for (const [pin, ranges] of candidate) {
    visitNewlyDeliveredRanges(ranges, ranges, baseline.get(pin) ?? [], (start, end) => { bytes += end - start; });
  }
  return bytes;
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

export function observationOperandSpans(obs: GroundedObservation): readonly IssuedSpanEntry[] {
  return [obs.mention_span, ...obs.supporting_spans, ...(obs.temporal_reading.kind === "interval" ? [obs.temporal_reading.time_span] : [])];
}

export function observationSpanMatchesPin(span: IssuedSpanEntry, obs: GroundedObservation): boolean {
  return span.root_id === obs.root_id && span.source_version === obs.source_version && span.content_digest === obs.content_digest &&
    (span.workspace_id === undefined || span.workspace_id === obs.workspace_id);
}

export function readTargetMatchesObsPin(rt: GroundedObservation["read_target"], obs: GroundedObservation): boolean {
  return rt?.kind !== "pinned_source" || (rt.workspace_id === obs.workspace_id && rt.root_id === obs.root_id &&
    rt.source_version === obs.source_version && rt.content_digest === obs.content_digest);
}

/** Checks that every span required by an observation (mention, supporting, time) is covered at its pinned version/digest. */
export function isObservationPhysicallyCovered(
  observation: GroundedObservation,
  mergedIntervals: MergedVersionedIntervalMap,
  defaultWorkspaceId = ""
): boolean {
  return readTargetMatchesObsPin(observation.read_target, observation) && observationOperandSpans(observation).every((span) =>
    observationSpanMatchesPin(span, observation) && isSpanPhysicallyCovered(span, mergedIntervals, observation.workspace_id ?? defaultWorkspaceId));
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

/** Computes exact union byte size over version-consistent physical intervals plus candidate framing bytes. */
export function computeVersionedIntervalUnionBytes(selected: readonly PackCandidatePassage[], defaultWorkspaceId = ""): number {
  let framing = 0;
  const intervals: PhysicalByteInterval[] = [];
  for (const candidate of selected) { framing += candidate.framing_bytes ?? 0; intervals.push(...candidate.intervals); }
  let intervalBytes = 0;
  for (const ranges of mergeVersionedPhysicalIntervals(intervals, defaultWorkspaceId).values()) {
    for (const range of ranges) intervalBytes += range.end_byte - range.start_byte;
  }
  return intervalBytes + framing;
}

export type Interval1D = Readonly<{ start: number; end: number }>;
export type ProperIntervalCoverInput = Readonly<{
  targets: readonly Interval1D[]; max_windows: number; max_window_length?: number;
  header_cost: number; cost_mode: "independent_sum" | "shared_union"; unit_weights?: readonly number[];
}>;
export type ProperIntervalCoverResult = Readonly<{
  feasible: boolean; optimal_cost: number; windows: readonly Interval1D[]; reduced_targets: readonly Interval1D[];
}>;
const assertNonNegInt = (v: number, label: string): void => { if (!Number.isInteger(v) || v < 0) throw new CoreError("VALIDATION", `${label} must be a non-negative integer`); };
const assertPosInt = (v: number, label: string): void => { if (!Number.isInteger(v) || v <= 0) throw new CoreError("VALIDATION", `${label} must be a positive integer`); };
const assertNonNegFinite = (v: number, label: string): void => { if (!Number.isFinite(v) || v < 0) throw new CoreError("VALIDATION", `${label} must be finite and >= 0`); };
/** Removes inner/duplicate contained targets without pre-merging partially overlapping targets. */
function reduceProperIntervals(targets: readonly Interval1D[]): readonly Interval1D[] {
  const sorted = [...targets].sort((a, b) => a.start - b.start || b.end - a.end);
  const kept: Interval1D[] = [];
  let maxEnd = -1;
  for (const t of sorted) if (t.end > maxEnd) { kept.push(t); maxEnd = t.end; }
  return kept;
}

function buildPrefixMeasure(targets: readonly Interval1D[], unitWeights?: readonly number[]): (a: number, b: number) => number {
  if (unitWeights === undefined) return (a, b) => Math.max(0, b - a);
  const maxEnd = targets.reduce((acc, t) => Math.max(acc, t.end), 0);
  if (unitWeights.length < maxEnd) throw new CoreError("VALIDATION", `unit_weights length must cover max target end (${maxEnd})`);
  const prefix = new Array<number>(unitWeights.length + 1);
  prefix[0] = 0;
  for (let i = 0; i < unitWeights.length; i += 1) {
    assertNonNegFinite(unitWeights[i]!, `unit_weights[${i}]`);
    prefix[i + 1] = prefix[i]! + unitWeights[i]!;
  }
  return (a, b) => (b <= a ? 0 : prefix[b]! - prefix[a]!);
}

/** Exact O(k_win * m_tgt^2) 1D proper-interval window DP. */
export function solveProperIntervalWindowCover(input: ProperIntervalCoverInput): ProperIntervalCoverResult {
  assertNonNegInt(input.max_windows, "max_windows");
  assertNonNegFinite(input.header_cost, "header_cost");
  if (input.max_window_length !== undefined) assertPosInt(input.max_window_length, "max_window_length");
  input.targets.forEach((t, idx) => {
    assertNonNegInt(t.start, `targets[${idx}].start`);
    assertNonNegInt(t.end, `targets[${idx}].end`);
    if (t.end <= t.start) throw new CoreError("VALIDATION", `targets[${idx}] must satisfy end > start`);
  });
  const measure = buildPrefixMeasure(input.targets, input.unit_weights);
  if (input.targets.length === 0) return { feasible: true, optimal_cost: 0, windows: [], reduced_targets: [] };
  const reduced = reduceProperIntervals(input.targets);
  if (input.max_windows === 0) return { feasible: false, optimal_cost: Infinity, windows: [], reduced_targets: reduced };
  const m = reduced.length, kCap = Math.min(input.max_windows, m);
  const dp = Array.from({ length: kCap + 1 }, () => new Array<number>(m + 1).fill(Infinity));
  const parent = Array.from({ length: kCap + 1 }, () => new Array<number>(m + 1).fill(-1));
  dp[0]![0] = 0;
  for (let k = 1; k <= kCap; k += 1) {
    for (let j = k; j <= m; j += 1) {
      const winEnd = reduced[j - 1]!.end;
      for (let i = k - 1; i < j; i += 1) {
        const prev = dp[k - 1]![i]!, winStart = reduced[i]!.start;
        if (!Number.isFinite(prev) || (input.max_window_length !== undefined && winEnd - winStart > input.max_window_length)) continue;
        const deltaStart = input.cost_mode === "shared_union" && i > 0 ? Math.max(winStart, reduced[i - 1]!.end) : winStart;
        const cand = prev + input.header_cost + measure(deltaStart, winEnd);
        if (cand < dp[k]![j]!) { dp[k]![j] = cand; parent[k]![j] = i; }
      }
    }
  }
  let bestK = -1, bestCost = Infinity;
  for (let k = 1; k <= kCap; k += 1) if (dp[k]![m]! < bestCost) { bestCost = dp[k]![m]!; bestK = k; }
  if (bestK < 0) return { feasible: false, optimal_cost: Infinity, windows: [], reduced_targets: reduced };
  const windows: Interval1D[] = [];
  for (let k = bestK, curJ = m; k >= 1; k -= 1) {
    const i = parent[k]![curJ]!;
    windows.push({ start: reduced[i]!.start, end: reduced[curJ - 1]!.end });
    curJ = i;
  }
  return { feasible: true, optimal_cost: bestCost, windows: windows.reverse(), reduced_targets: reduced };
}


type ByteFragment = MergedByteRange & Readonly<{ bytes: Buffer }>;

/** Canonical byte runs for one version pin, with gaps preserved and conflicting overlaps rejected. */
export function mergePinnedByteRuns(fragments: readonly ByteFragment[]): ByteFragment[] | undefined {
  for (const f of fragments) {
    if (f.end_byte > f.start_byte && f.bytes.length !== f.end_byte - f.start_byte) return undefined;
  }
  const sorted = fragments.filter((f) => f.end_byte > f.start_byte).sort((a, b) => a.start_byte - b.start_byte || a.end_byte - b.end_byte);
  const runs: ByteFragment[] = [];
  for (let first = 0; first < sorted.length;) {
    const start = sorted[first]!.start_byte;
    let last = first + 1;
    let end = sorted[first]!.end_byte;
    while (last < sorted.length && sorted[last]!.start_byte <= end) {
      end = Math.max(end, sorted[last]!.end_byte);
      last += 1;
    }
    const bytes = Buffer.allocUnsafe(end - start);
    let filled = 0;
    for (let index = first; index < last; index += 1) {
      const fragment = sorted[index]!;
      const offset = fragment.start_byte - start;
      const overlap = Math.min(filled - offset, fragment.bytes.length);
      if (!bytes.subarray(offset, offset + overlap).equals(fragment.bytes.subarray(0, overlap))) return undefined;
      fragment.bytes.copy(bytes, offset + overlap, overlap);
      filled = Math.max(filled, fragment.end_byte - start);
    }
    runs.push({ start_byte: start, end_byte: end, bytes });
    first = last;
  }
  return runs;
}


/** Slices verified quote bytes from delivered exposures when covered, never raw untrusted verbatim_text. */
export function verifiedDeliveredQuote(
  obs: GroundedObservation,
  exposuresByPin: ReadonlyMap<string, readonly SourceExposureDescriptor[]>,
  defaultWorkspaceId: string
): string {
  const span = obs.mention_span;
  const exps = exposuresByPin.get(versionedPinKey(span, obs.workspace_id || defaultWorkspaceId)) ?? [];
  if (exps.length > 0 && span.abs_end > span.abs_start) {
    const overlaps = exps.flatMap((exp) => {
      const start_byte = Math.max(span.abs_start, exp.start_byte);
      const end_byte = Math.min(span.abs_end, exp.end_byte);
      if (end_byte <= start_byte) return [];
      const buf = Buffer.from(exp.text, "utf8");
      if (buf.length !== exp.end_byte - exp.start_byte) return [];
      return [{ start_byte, end_byte, bytes: buf.subarray(start_byte - exp.start_byte, end_byte - exp.start_byte) }];
    });
    const runs = mergePinnedByteRuns(overlaps);
    if (runs?.length === 1 && runs[0]!.start_byte === span.abs_start && runs[0]!.end_byte === span.abs_end) {
      return runs[0]!.bytes.toString("utf8");
    }
  }
  return span.text;
}

export function observationOperandPins(obs: GroundedObservation, workspaceId: string): PhysicalByteInterval[] {
  return observationOperandSpans(obs).map((span) => ({
    workspace_id: span.workspace_id ?? obs.workspace_id ?? workspaceId, root_id: span.root_id,
    source_version: span.source_version, content_digest: span.content_digest,
    start_byte: span.abs_start, end_byte: span.abs_end
  }));
}

/** Intersect the attempted and delivered runs, subtracting prior coverage in the same byte order. */
export function visitNewlyDeliveredRanges(
  candidate: readonly MergedByteRange[], delivered: readonly MergedByteRange[], prior: readonly MergedByteRange[], visit: (start: number, end: number) => void
): void {
  let c = 0, d = 0, p = 0;
  while (c < candidate.length && d < delivered.length) {
    const trial = candidate[c]!, final = delivered[d]!;
    let start = Math.max(trial.start_byte, final.start_byte);
    const end = Math.min(trial.end_byte, final.end_byte);
    if (start < end) {
      while (p < prior.length && prior[p]!.end_byte <= start) p += 1;
      while (p < prior.length && prior[p]!.start_byte < end) {
        const seen = prior[p]!;
        if (start < seen.start_byte) visit(start, seen.start_byte);
        start = Math.max(start, seen.end_byte);
        if (seen.end_byte > end) break;
        p += 1;
      }
      if (start < end) visit(start, end);
    }
    if (trial.end_byte <= final.end_byte) c += 1;
    if (final.end_byte <= trial.end_byte) d += 1;
  }
}
