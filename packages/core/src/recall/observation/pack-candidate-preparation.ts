import { canonicalJson, SourceSemanticResourceExhausted, type
  GroundedDifferenceEdge, type GroundedEqualityEdge, type GroundedObservation, type GuardConstraint, type HostSpanCatalog,
  type IssuedSpanEntry, type PackCandidatePassage, type PhysicalByteInterval, type SourceExposureDescriptor,
  type SourceSemanticResourceLedger, type TaskContract
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import {
  computeVersionedIntervalUnionBytes, inferDefaultWorkspaceId, isObservationPhysicallyCovered, isSpanPhysicallyCovered, mergeVersionedPhysicalIntervals, solveProperIntervalWindowCover, versionedPinKey, type Interval1D,
  type ProperIntervalCoverInput, type ProperIntervalCoverResult
} from "./physical-interval-coverage.js";

type ExposureWindowProjectionOptions = Readonly<{
  candidate: PackCandidatePassage;
  max_windows?: number;
  max_window_bytes?: number;
  window_header_cost?: number;
  catalog?: HostSpanCatalog;
  meter?: SourceSemanticResourceLedger;
  cancelled?: () => boolean;
}>;
type ProjectedExposureWindowFragment = Readonly<{ start_byte: number; end_byte: number; text: string }>;
type ProjectedExposureWindowCandidate = Readonly<{
  candidate: PackCandidatePassage;
  projected_fragments: readonly ProjectedExposureWindowFragment[];
  projected_text: string;
  windowed: boolean;
}>;
export type PackExposureWindowContext = Readonly<{
  contract?: TaskContract;
  observations: readonly GroundedObservation[];
  equality_edges?: readonly GroundedEqualityEdge[];
  difference_edges?: readonly GroundedDifferenceEdge[];
  guard_constraints?: readonly GuardConstraint[];
  exposures?: readonly SourceExposureDescriptor[];
  catalogs?: readonly HostSpanCatalog[];
  max_window_bytes?: number;
  max_windows_per_exposure?: number;
  window_header_cost?: number;
}>;
type ProjectedPackWindow = Readonly<{ text: string; fragments: readonly ProjectedExposureWindowFragment[] }>;

function chargedWindowCover(
  coverArgs: ProperIntervalCoverInput, meter?: SourceSemanticResourceLedger, cancelled?: () => boolean
): ProperIntervalCoverResult | null {
  if (cancelled?.() === true) return null;
  const m = coverArgs.targets.length, kCap = Math.min(coverArgs.max_windows, m);
  meter?.charge(Math.max(1, kCap * m * m), (kCap + 1) * (m + 1) * 16 + 64, "window cover dp");
  return solveProperIntervalWindowCover(coverArgs);
}

/** Theorem 6(1): maps pack candidates through exposure-window projection when task_context carries exposures. */
export function projectPackCandidatesWithExposures(
  candidates: readonly PackCandidatePassage[],
  taskContext: PackExposureWindowContext,
  maxSourceBytes: number,
  meter?: SourceSemanticResourceLedger,
  cancelled?: () => boolean
): Readonly<{ candidates: readonly PackCandidatePassage[]; windows: Readonly<Record<string, ProjectedPackWindow>>; aliasMap: ReadonlyMap<string, string>; cancelled: boolean }> {
  const exposures = taskContext.exposures;
  const aliasMap = new Map<string, string>();
  if (exposures === undefined || exposures.length === 0) return { candidates, windows: {}, aliasMap, cancelled: false };
  const defaultWs = inferDefaultWorkspaceId(taskContext.observations, taskContext.contract?.declared_scope.authorized_inventory_pins);
  const usedIds = new Set(candidates.map((c) => c.candidate_id));
  const windows: Record<string, ProjectedPackWindow> = {};
  const mapped: PackCandidatePassage[] = [];
  for (const c of candidates) {
    if (cancelled?.() === true) return { candidates, windows: {}, aliasMap: new Map(), cancelled: true };
    const exp = matchPackExposure(c, exposures, defaultWs);
    if (exp === undefined) { mapped.push(c); continue; }
    const variants = projectExposureVariants(exp, taskContext, {
      candidate: c,
      max_windows: taskContext.max_windows_per_exposure ?? 2,
      max_window_bytes: taskContext.max_window_bytes ?? maxSourceBytes,
      window_header_cost: taskContext.window_header_cost ?? 8,
      catalog: matchPackCatalog(taskContext.catalogs, exp),
      ...(meter === undefined ? {} : { meter }), ...(cancelled === undefined ? {} : { cancelled })
    });
    if (variants === null) return { candidates, windows: {}, aliasMap: new Map(), cancelled: true };
    const [primary, secondary] = variants;
    windows[c.candidate_id] = { text: primary.projected_text, fragments: primary.projected_fragments };
    mapped.push({ ...primary.candidate, unlocked_component_ids: c.unlocked_component_ids, obligation_ids: c.obligation_ids });
    if (secondary !== undefined) {
      let altId = `${c.candidate_id}__obs`;
      while (usedIds.has(altId)) altId = `${altId}_`;
      usedIds.add(altId);
      aliasMap.set(altId, c.candidate_id);
      windows[altId] = { text: secondary.projected_text, fragments: secondary.projected_fragments };
      mapped.push({ ...secondary.candidate, candidate_id: altId, unlocked_component_ids: c.unlocked_component_ids, obligation_ids: c.obligation_ids });
    }
  }
  return { candidates: mapped, windows, aliasMap, cancelled: false };
}

function matchPackExposure(
  candidate: PackCandidatePassage, exposures: readonly SourceExposureDescriptor[], defaultWs: string
): SourceExposureDescriptor | undefined {
  const pinned = exposures.filter((exp) =>
    exp.root_id === candidate.root_id && exp.source_version === candidate.source_version && exp.content_digest === candidate.content_digest &&
    candidate.intervals.every((iv) =>
      (iv.workspace_id ?? defaultWs) === exp.workspace_id &&
      iv.root_id === exp.root_id && iv.source_version === exp.source_version && iv.content_digest === exp.content_digest &&
      exp.start_byte <= iv.start_byte && iv.end_byte <= exp.end_byte
    )
  );
  if (pinned.length === 0) return undefined;
  if (pinned.length === 1) return pinned[0];
  const labeled = pinned.filter((exp) =>
    exp.delivery_slot?.label !== undefined && (candidate.label === exp.delivery_slot.label || candidate.candidate_id === exp.delivery_slot.label)
  );
  return labeled.length === 1 ? labeled[0] : undefined;
}

function matchPackCatalog(catalogs: readonly HostSpanCatalog[] | undefined, exp: SourceExposureDescriptor): HostSpanCatalog | undefined {
  if (catalogs === undefined) return undefined;
  for (const catalog of catalogs) {
    const e = catalog.exposure;
    if (e.workspace_id === exp.workspace_id && e.root_id === exp.root_id && e.source_version === exp.source_version && e.content_digest === exp.content_digest) return catalog;
  }
  return undefined;
}

function mergeRelativeRanges(intervals: readonly PhysicalByteInterval[], offset: number): Interval1D[] {
  const ranges: Interval1D[] = [];
  for (const r of intervals.map((iv) => ({ start: iv.start_byte - offset, end: iv.end_byte - offset })).sort((a, b) => a.start - b.start || a.end - b.end)) {
    const last = ranges[ranges.length - 1];
    if (last !== undefined && r.start <= last.end) ranges[ranges.length - 1] = { start: last.start, end: Math.max(last.end, r.end) };
    else ranges.push(r);
  }
  return ranges;
}

function solveWindowVariant(
  exposure: SourceExposureDescriptor, bytes: Buffer, matchingObs: readonly GroundedObservation[],
  supportSpans: readonly IssuedSpanEntry[], rawTargets: readonly Interval1D[], options: ExposureWindowProjectionOptions
): ProjectedExposureWindowCandidate | null {
  const totalBytes = bytes.length, cap = options.max_window_bytes;
  if (rawTargets.length === 0 || cap === undefined || cap <= 0 || totalBytes <= cap) return unwindowedExposureCandidate(exposure, options, bytes);
  const candRanges = mergeRelativeRanges(options.candidate.intervals, exposure.start_byte);
  const stride = cap + Math.ceil(options.window_header_cost ?? 8) + 1;
  const shift = (targets: readonly Interval1D[]): Interval1D[] | null => {
    const out: Interval1D[] = [];
    for (const t of targets) {
      const k = candRanges.findIndex((r) => r.start <= t.start && t.end <= r.end);
      if (k < 0) return null;
      out.push({ start: t.start + k * stride, end: t.end + k * stride });
    }
    return out;
  };
  const shiftedExpanded = shift(rawTargets.map((t) => expandRelativeTarget(t, options.catalog, cap, exposure, totalBytes, candRanges))), shiftedRaw = shift(rawTargets);
  if (shiftedExpanded === null || shiftedRaw === null) return unwindowedExposureCandidate(exposure, options, bytes);
  const coverInput = { max_windows: options.max_windows ?? 2, max_window_length: cap, header_cost: options.window_header_cost ?? 8, cost_mode: "shared_union" as const };
  let cover = chargedWindowCover({ ...coverInput, targets: shiftedExpanded }, options.meter, options.cancelled);
  if (cover === null) return null;
  if (!cover.feasible) cover = chargedWindowCover({ ...coverInput, targets: shiftedRaw }, options.meter, options.cancelled);
  if (cover === null) return null;
  if (!cover.feasible || cover.windows.length === 0) return unwindowedExposureCandidate(exposure, options, bytes);
  const unshifted: Interval1D[] = [];
  for (const w of cover.windows) {
    const k = candRanges.findIndex((r, idx) => r.start + idx * stride <= w.start && w.end <= r.end + idx * stride);
    const u = k < 0 ? null : { start: w.start - k * stride, end: w.end - k * stride };
    if (u === null || !candRanges.some((r) => r.start <= u.start && u.end <= r.end)) return unwindowedExposureCandidate(exposure, options, bytes);
    unshifted.push(u);
  }
  const projected_fragments = unshifted.map((w) => ({ start_byte: exposure.start_byte + w.start, end_byte: exposure.start_byte + w.end, text: bytes.subarray(w.start, w.end).toString("utf8") }));
  const intervals = projected_fragments.map((f) => exposurePinInterval(exposure, f.start_byte, f.end_byte)), merged = mergeVersionedPhysicalIntervals(intervals, exposure.workspace_id);
  const obsOk = matchingObs.every((obs) => isObservationPhysicallyCovered(obs, merged, exposure.workspace_id));
  const supportOk = supportSpans.every((s) => isSpanPhysicallyCovered({ ...s, workspace_id: s.workspace_id ?? exposure.workspace_id }, merged, exposure.workspace_id));
  if (!obsOk || !supportOk) return unwindowedExposureCandidate(exposure, options, bytes);
  return { candidate: packCandidateFromExposure(exposure, options, intervals), projected_fragments, projected_text: projected_fragments.map((f) => f.text).join("\n"), windowed: true };
}

/** Theorem 6(1): projects witness-inclusive and (when smaller/distinct) mention-only exposure windows. */
function projectExposureVariants(
  exposure: SourceExposureDescriptor, taskContext: PackExposureWindowContext, options: ExposureWindowProjectionOptions
): readonly [ProjectedExposureWindowCandidate] | readonly [ProjectedExposureWindowCandidate, ProjectedExposureWindowCandidate] | null {
  const bytes = Buffer.from(exposure.text, "utf8");
  const candMerged = mergeVersionedPhysicalIntervals(options.candidate.intervals, exposure.workspace_id);
  const matchingObs = taskContext.observations.filter((obs) =>
    observationRequiredSpansFitExposure(obs, exposure) && isObservationPhysicallyCovered(obs, candMerged, exposure.workspace_id)
  );
  const supportSpans = collectInExposureSupportSpans(taskContext, exposure).filter((s) =>
    isSpanPhysicallyCovered({ ...s, workspace_id: s.workspace_id ?? exposure.workspace_id }, candMerged, exposure.workspace_id)
  );
  if (matchingObs.length === 0 && supportSpans.length === 0) return [unwindowedExposureCandidate(exposure, options, bytes)];
  const withSupportTargets = collectRelativeRequiredTargets(matchingObs, supportSpans, exposure, bytes.length);
  const withSupport = solveWindowVariant(exposure, bytes, matchingObs, supportSpans, withSupportTargets, options);
  if (withSupport === null) return null;
  if (matchingObs.length === 0) return [withSupport];
  const obsOnlyTargets = collectRelativeRequiredTargets(matchingObs, [], exposure, bytes.length);
  if (withSupportTargets.length <= obsOnlyTargets.length) return [withSupport];
  const obsOnly = solveWindowVariant(exposure, bytes, matchingObs, [], obsOnlyTargets, options);
  if (obsOnly === null) return null;
  if (canonicalJson(withSupport.candidate.intervals) === canonicalJson(obsOnly.candidate.intervals)) return [withSupport];
  return !withSupport.windowed && obsOnly.windowed ? [obsOnly, withSupport] : [withSupport, obsOnly];
}

function spanInsideExposure(span: IssuedSpanEntry, exposure: SourceExposureDescriptor): boolean {
  return (span.workspace_id === undefined || span.workspace_id === exposure.workspace_id) && span.root_id === exposure.root_id &&
    span.source_version === exposure.source_version && span.content_digest === exposure.content_digest &&
    exposure.start_byte <= span.abs_start && span.abs_end <= exposure.end_byte;
}

function collectInExposureSupportSpans(taskContext: PackExposureWindowContext, exposure: SourceExposureDescriptor): IssuedSpanEntry[] {
  const spans: IssuedSpanEntry[] = [];
  for (const edge of [...(taskContext.equality_edges ?? []), ...(taskContext.difference_edges ?? [])]) {
    for (const s of edge.supporting_spans) if (spanInsideExposure(s, exposure)) spans.push(s);
  }
  for (const gc of taskContext.guard_constraints ?? []) {
    if (gc.provenance.kind === "source_witness") for (const s of gc.provenance.supporting_spans) if (spanInsideExposure(s, exposure)) spans.push(s);
  }
  return spans;
}

function observationRequiredSpansFitExposure(obs: GroundedObservation, exposure: SourceExposureDescriptor): boolean {
  if (obs.workspace_id !== exposure.workspace_id || obs.root_id !== exposure.root_id ||
    obs.source_version !== exposure.source_version || obs.content_digest !== exposure.content_digest) return false;
  const inside = (span: IssuedSpanEntry): boolean => exposure.start_byte <= span.abs_start && span.abs_end <= exposure.end_byte;
  return inside(obs.mention_span) && obs.supporting_spans.every(inside) && (obs.temporal_reading.kind !== "interval" || inside(obs.temporal_reading.time_span));
}

function collectRelativeRequiredTargets(
  observations: readonly GroundedObservation[], supportSpans: readonly IssuedSpanEntry[], exposure: SourceExposureDescriptor, totalBytes: number
): Interval1D[] {
  const seen = new Set<string>(), targets: Interval1D[] = [];
  const push = (span: IssuedSpanEntry): void => {
    const start = span.abs_start - exposure.start_byte, end = span.abs_end - exposure.start_byte, key = `${start}:${end}`;
    if (end <= start || start < 0 || end > totalBytes || seen.has(key)) return;
    seen.add(key); targets.push({ start, end });
  };
  for (const obs of observations) {
    push(obs.mention_span); obs.supporting_spans.forEach(push);
    if (obs.temporal_reading.kind === "interval") push(obs.temporal_reading.time_span);
  }
  supportSpans.forEach(push);
  return targets;
}

function expandRelativeTarget(
  target: Interval1D, catalog: HostSpanCatalog | undefined, cap: number, exposure: SourceExposureDescriptor, totalBytes: number, candRanges: readonly Interval1D[]
): Interval1D {
  if (catalog === undefined) return target;
  const ce = catalog.exposure;
  if (ce.workspace_id !== exposure.workspace_id || ce.root_id !== exposure.root_id || ce.source_version !== exposure.source_version || ce.content_digest !== exposure.content_digest) return target;
  const clamp = candRanges.find((r) => r.start <= target.start && target.end <= r.end);
  const minS = clamp?.start ?? 0, maxE = clamp?.end ?? totalBytes;
  const enclosing = (kind: IssuedSpanEntry["kind"]): Interval1D | undefined => {
    let best: Interval1D | undefined;
    for (const span of catalog.spans) {
      if (span.kind !== kind) continue;
      const start = Math.max(minS, span.abs_start - exposure.start_byte), end = Math.min(maxE, span.abs_end - exposure.start_byte);
      if (start > target.start || target.end > end || end - start > cap || start < 0 || end > totalBytes) continue;
      if (best === undefined || end - start < best.end - best.start) best = { start, end };
    }
    return best;
  };
  return enclosing("line") ?? enclosing("sentence") ?? target;
}

function unwindowedExposureCandidate(exposure: SourceExposureDescriptor, options: ExposureWindowProjectionOptions, bytes: Buffer): ProjectedExposureWindowCandidate {
  const projected_fragments = options.candidate.intervals.map((iv) => ({
    start_byte: iv.start_byte, end_byte: iv.end_byte, text: bytes.subarray(iv.start_byte - exposure.start_byte, iv.end_byte - exposure.start_byte).toString("utf8")
  }));
  return { candidate: options.candidate, projected_fragments, projected_text: projected_fragments.map((f) => f.text).join("\n"), windowed: false };
}

function packCandidateFromExposure(exposure: SourceExposureDescriptor, options: ExposureWindowProjectionOptions, intervals: readonly PhysicalByteInterval[]): PackCandidatePassage {
  return {
    candidate_id: options.candidate.candidate_id, root_id: exposure.root_id, source_version: exposure.source_version, content_digest: exposure.content_digest,
    ...(exposure.delivery_slot?.label === undefined ? {} : { label: exposure.delivery_slot.label }), intervals: [...intervals],
    ...(options.candidate.framing_bytes === undefined ? {} : { framing_bytes: options.candidate.framing_bytes }),
    unlocked_component_ids: [], obligation_ids: [], access_position: options.candidate.access_position
  };
}

function exposurePinInterval(exposure: SourceExposureDescriptor, start_byte: number, end_byte: number): PhysicalByteInterval {
  return { workspace_id: exposure.workspace_id, root_id: exposure.root_id, source_version: exposure.source_version, content_digest: exposure.content_digest, start_byte, end_byte };
}

/** Indexes pack candidates by candidate_id and validates uniqueness. */
export function indexPackCandidates(candidates: readonly PackCandidatePassage[]): Map<string, PackCandidatePassage> {
  const byId = new Map<string, PackCandidatePassage>();
  for (const candidate of candidates) {
    if (byId.has(candidate.candidate_id)) throw new CoreError("VALIDATION", `duplicate pack candidate_id ${candidate.candidate_id}`);
    byId.set(candidate.candidate_id, candidate);
  }
  return byId;
}

/** Validates and resolves incumbent candidate IDs against slot, root, and byte budgets. */
export function resolvePackIncumbent(
  incumbentIds: readonly string[] | undefined, byId: ReadonlyMap<string, PackCandidatePassage>, maxSlots: number, maxSourceBytes: number,
  aliasMap?: ReadonlyMap<string, string>, allowBytePrefixBeforeProjection = false
): PackCandidatePassage[] {
  if (incumbentIds === undefined || incumbentIds.length === 0) return [];
  const primary = incumbentIds.map((id) => {
    const item = byId.get(id);
    if (item === undefined) throw new CoreError("NOT_FOUND", `incumbent candidate ${id} is absent`);
    return item;
  });
  const check = (list: PackCandidatePassage[]): boolean => {
    if (list.length > maxSlots || new Set(list.map((c) => c.root_id)).size !== list.length) {
      throw new CoreError("VALIDATION", "incumbent exceeds slot limit or repeats a source root");
    }
    return computeVersionedIntervalUnionBytes(list) <= maxSourceBytes;
  };
  if (check(primary)) return primary;
  if (allowBytePrefixBeforeProjection) {
    const prefix: PackCandidatePassage[] = [];
    for (const item of primary) {
      const next = [...prefix, item];
      if (computeVersionedIntervalUnionBytes(next) > maxSourceBytes) break;
      prefix.push(item);
    }
    return prefix;
  }
  const altByOrig = new Map<string, string>();
  for (const [altId, origId] of aliasMap ?? []) altByOrig.set(origId, altId);
  const fallback = incumbentIds.map((id) => {
    const p = byId.get(id)!, altId = altByOrig.get(id), alt = altId !== undefined ? byId.get(altId) : undefined;
    return alt !== undefined && computeVersionedIntervalUnionBytes([alt]) < computeVersionedIntervalUnionBytes([p]) ? alt : p;
  });
  if (!check(fallback)) throw new CoreError("VALIDATION", "incumbent exceeds max_source_bytes");
  return fallback;
}

/** Expand a selected window only to a same-pin superset that passes the live fit check. */
export function widenSelectedPack(selected: PackCandidatePassage[], originals: readonly PackCandidatePassage[],
  aliases: ReadonlyMap<string, string>, limits: { max_source_bytes: number; task_context?: PackExposureWindowContext },
  cancelled: (() => boolean) | undefined,
  accepts: (pack: readonly PackCandidatePassage[]) => boolean): ReadonlySet<PackCandidatePassage> {
  const byId = new Map(originals.map((candidate) => [candidate.candidate_id, candidate]));
  const widened = new Set<PackCandidatePassage>();
  for (const [i, candidate] of selected.entries()) {
    if (cancelled?.() === true) break;
    const original = byId.get(aliases.get(candidate.candidate_id) ?? candidate.candidate_id);
    if (original === undefined || original === candidate) continue;
    const maxWindowBytes = limits.task_context?.max_window_bytes ?? limits.max_source_bytes;
    if (original.intervals.length > (limits.task_context?.max_windows_per_exposure ?? 2) ||
      original.intervals.some(({ start_byte, end_byte }) => end_byte - start_byte > maxWindowBytes)) continue;
    const merged = mergeVersionedPhysicalIntervals(original.intervals, "");
    if (!candidate.intervals.every((interval) => (merged.get(versionedPinKey(interval)) ?? []).some((range) =>
      range.start_byte <= interval.start_byte && range.end_byte >= interval.end_byte))) continue;
    if (computeVersionedIntervalUnionBytes([original]) <= computeVersionedIntervalUnionBytes([candidate])) continue;
    const trial = selected.slice();
    trial[i] = original;
    if (computeVersionedIntervalUnionBytes(trial) > limits.max_source_bytes) continue;
    try {
      if (!accepts(trial)) continue;
      selected[i] = original;
      widened.add(original);
    } catch (error) {
      if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
      break;
    }
  }
  return widened;
}
