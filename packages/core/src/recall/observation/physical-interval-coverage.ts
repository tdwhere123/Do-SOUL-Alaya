import {
  canonicalJson,
  type GroundedDifferenceEdge,
  type GroundedEqualityEdge,
  type GroundedObservation,
  type HostSpanCatalog,
  type IssuedSpanEntry,
  type PackCandidatePassage,
  type PhysicalByteInterval,
  type SourceExposureDescriptor
} from "@do-soul/alaya-protocol";
import { solveProperIntervalWindowCover, type Interval1D } from "./multimodal-window-cover.js";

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

type ExposureWindowProjectionOptions = Readonly<{
  candidate_id?: string;
  access_position: number;
  max_windows?: number;
  max_window_bytes?: number;
  window_header_cost?: number;
  catalog?: HostSpanCatalog;
  framing_bytes?: number;
}>;

type ProjectedExposureWindowFragment = Readonly<{
  start_byte: number;
  end_byte: number;
  text: string;
}>;

type ProjectedExposureWindowCandidate = Readonly<{
  candidate: PackCandidatePassage;
  projected_fragments: readonly ProjectedExposureWindowFragment[];
  projected_text: string;
  windowed: boolean;
}>;

type PackExposureWindowContext = Readonly<{
  observations: readonly GroundedObservation[];
  exposures?: readonly SourceExposureDescriptor[];
  catalogs?: readonly HostSpanCatalog[];
  max_window_bytes?: number;
  max_windows_per_exposure?: number;
  window_header_cost?: number;
}>;

type ProjectedPackWindow = Readonly<{
  text: string;
  fragments: readonly ProjectedExposureWindowFragment[];
}>;

/** Theorem 6(1): maps pack candidates through exposure-window projection when task_context carries exposures. */
export function projectPackCandidatesWithExposures(
  candidates: readonly PackCandidatePassage[],
  taskContext: PackExposureWindowContext,
  maxSourceBytes: number
): Readonly<{ candidates: readonly PackCandidatePassage[]; windows: Readonly<Record<string, ProjectedPackWindow>> }> {
  const exposures = taskContext.exposures;
  if (exposures === undefined || exposures.length === 0) return { candidates, windows: {} };
  const windows: Record<string, ProjectedPackWindow> = {};
  const mapped = candidates.map((c) => {
    const exp = matchPackExposure(c, exposures);
    if (exp === undefined) return c;
    const projected = projectExposureWindowCandidate(exp, taskContext.observations, {
      candidate_id: c.candidate_id,
      access_position: c.access_position,
      max_windows: taskContext.max_windows_per_exposure ?? 2,
      max_window_bytes: taskContext.max_window_bytes ?? maxSourceBytes,
      window_header_cost: taskContext.window_header_cost ?? 8,
      catalog: matchPackCatalog(taskContext.catalogs, exp),
      framing_bytes: c.framing_bytes
    });
    windows[c.candidate_id] = { text: projected.projected_text, fragments: projected.projected_fragments };
    return {
      ...projected.candidate,
      unlocked_component_ids: c.unlocked_component_ids,
      obligation_ids: c.obligation_ids
    };
  });
  return { candidates: mapped, windows };
}

function matchPackExposure(
  candidate: PackCandidatePassage, exposures: readonly SourceExposureDescriptor[]
): SourceExposureDescriptor | undefined {
  const labeled: SourceExposureDescriptor[] = [];
  const pinned: SourceExposureDescriptor[] = [];
  const interval = candidate.intervals.length === 1 ? candidate.intervals[0] : undefined;
  for (const exp of exposures) {
    if (candidate.candidate_id === exp.delivery_slot?.label) labeled.push(exp);
    if (
      interval !== undefined && candidate.root_id === exp.root_id &&
      candidate.source_version === exp.source_version && candidate.content_digest === exp.content_digest &&
      interval.start_byte === exp.start_byte && interval.end_byte === exp.end_byte
    ) pinned.push(exp);
  }
  return labeled.length === 1 ? labeled[0] : pinned.length === 1 ? pinned[0] : undefined;
}

function matchPackCatalog(
  catalogs: readonly HostSpanCatalog[] | undefined, exp: SourceExposureDescriptor
): HostSpanCatalog | undefined {
  if (catalogs === undefined) return undefined;
  for (const catalog of catalogs) {
    const e = catalog.exposure;
    if (
      e.workspace_id === exp.workspace_id && e.root_id === exp.root_id &&
      e.source_version === exp.source_version && e.content_digest === exp.content_digest
    ) return catalog;
  }
  return undefined;
}

/** Theorem 6(1): projects a multi-kilobyte exposure onto a proper-interval cover of admitted observation spans. */
function projectExposureWindowCandidate(
  exposure: SourceExposureDescriptor,
  observations: readonly GroundedObservation[],
  options: ExposureWindowProjectionOptions
): ProjectedExposureWindowCandidate {
  const bytes = Buffer.from(exposure.text, "utf8");
  const totalBytes = bytes.length;
  const cap = options.max_window_bytes;
  const matchingObs = observations.filter((obs) => observationRequiredSpansFitExposure(obs, exposure));
  if (matchingObs.length === 0 || cap === undefined || cap <= 0 || totalBytes <= cap) {
    return unwindowedExposureCandidate(exposure, options, bytes);
  }
  const rawTargets = collectRelativeRequiredTargets(matchingObs, exposure, totalBytes);
  if (rawTargets.length === 0) return unwindowedExposureCandidate(exposure, options, bytes);
  const expanded = rawTargets.map((t) => expandRelativeTarget(t, options.catalog, cap, exposure, totalBytes));
  const coverInput = {
    max_windows: options.max_windows ?? 2, max_window_length: cap,
    header_cost: options.window_header_cost ?? 8, cost_mode: "shared_union" as const
  };
  let cover = solveProperIntervalWindowCover({ ...coverInput, targets: expanded });
  if (!cover.feasible) cover = solveProperIntervalWindowCover({ ...coverInput, targets: rawTargets });
  if (!cover.feasible || cover.windows.length === 0) return unwindowedExposureCandidate(exposure, options, bytes);
  const projected_fragments = cover.windows.map((w) => ({
    start_byte: exposure.start_byte + w.start,
    end_byte: exposure.start_byte + w.end,
    text: bytes.subarray(w.start, w.end).toString("utf8")
  }));
  const intervals = projected_fragments.map((f) => exposurePinInterval(exposure, f.start_byte, f.end_byte));
  const merged = mergeVersionedPhysicalIntervals(intervals, exposure.workspace_id);
  if (!matchingObs.every((obs) => isObservationPhysicallyCovered(obs, merged, exposure.workspace_id))) {
    return unwindowedExposureCandidate(exposure, options, bytes);
  }
  return {
    candidate: packCandidateFromExposure(exposure, options, intervals),
    projected_fragments,
    projected_text: projected_fragments.map((f) => f.text).join("\n"),
    windowed: true
  };
}

function observationRequiredSpansFitExposure(obs: GroundedObservation, exposure: SourceExposureDescriptor): boolean {
  if (
    obs.workspace_id !== exposure.workspace_id || obs.root_id !== exposure.root_id ||
    obs.source_version !== exposure.source_version || obs.content_digest !== exposure.content_digest
  ) return false;
  const inside = (span: IssuedSpanEntry): boolean => exposure.start_byte <= span.abs_start && span.abs_end <= exposure.end_byte;
  if (!inside(obs.mention_span) || !obs.supporting_spans.every(inside)) return false;
  return obs.temporal_reading.kind !== "interval" || inside(obs.temporal_reading.time_span);
}

function collectRelativeRequiredTargets(
  observations: readonly GroundedObservation[], exposure: SourceExposureDescriptor, totalBytes: number
): Interval1D[] {
  const seen = new Set<string>(), targets: Interval1D[] = [];
  const push = (span: IssuedSpanEntry): void => {
    const start = span.abs_start - exposure.start_byte, end = span.abs_end - exposure.start_byte;
    if (end <= start || start < 0 || end > totalBytes) return;
    const key = `${start}:${end}`;
    if (seen.has(key)) return;
    seen.add(key);
    targets.push({ start, end });
  };
  for (const obs of observations) {
    push(obs.mention_span);
    for (const span of obs.supporting_spans) push(span);
    if (obs.temporal_reading.kind === "interval") push(obs.temporal_reading.time_span);
  }
  return targets;
}

function expandRelativeTarget(
  target: Interval1D, catalog: HostSpanCatalog | undefined, cap: number,
  exposure: SourceExposureDescriptor, totalBytes: number
): Interval1D {
  if (catalog === undefined) return target;
  const catExp = catalog.exposure;
  if (
    catExp.workspace_id !== exposure.workspace_id || catExp.root_id !== exposure.root_id ||
    catExp.source_version !== exposure.source_version || catExp.content_digest !== exposure.content_digest
  ) return target;
  const enclosing = (kind: IssuedSpanEntry["kind"]): Interval1D | undefined => {
    let best: Interval1D | undefined;
    for (const span of catalog.spans) {
      if (span.kind !== kind) continue;
      const start = span.abs_start - exposure.start_byte, end = span.abs_end - exposure.start_byte;
      if (start > target.start || target.end > end || end - start > cap || start < 0 || end > totalBytes) continue;
      if (best === undefined || end - start < best.end - best.start) best = { start, end };
    }
    return best;
  };
  return enclosing("line") ?? enclosing("sentence") ?? target;
}

function unwindowedExposureCandidate(
  exposure: SourceExposureDescriptor, options: ExposureWindowProjectionOptions, bytes: Buffer
): ProjectedExposureWindowCandidate {
  const interval = exposurePinInterval(exposure, exposure.start_byte, exposure.end_byte);
  return {
    candidate: packCandidateFromExposure(exposure, options, [interval]),
    projected_fragments: [{ start_byte: exposure.start_byte, end_byte: exposure.end_byte, text: bytes.toString("utf8") }],
    projected_text: exposure.text,
    windowed: false
  };
}

function packCandidateFromExposure(
  exposure: SourceExposureDescriptor, options: ExposureWindowProjectionOptions, intervals: readonly PhysicalByteInterval[]
): PackCandidatePassage {
  return {
    candidate_id: options.candidate_id ?? exposure.delivery_slot?.label ?? exposure.root_id,
    root_id: exposure.root_id, source_version: exposure.source_version, content_digest: exposure.content_digest,
    ...(exposure.delivery_slot?.label === undefined ? {} : { label: exposure.delivery_slot.label }),
    intervals: [...intervals],
    ...(options.framing_bytes === undefined ? {} : { framing_bytes: options.framing_bytes }),
    unlocked_component_ids: [], obligation_ids: [], access_position: options.access_position
  };
}

function exposurePinInterval(exposure: SourceExposureDescriptor, start_byte: number, end_byte: number): PhysicalByteInterval {
  return {
    workspace_id: exposure.workspace_id, root_id: exposure.root_id, source_version: exposure.source_version,
    content_digest: exposure.content_digest, start_byte, end_byte
  };
}
