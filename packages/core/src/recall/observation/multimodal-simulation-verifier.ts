import {
  MultimodalEvidenceBundleSchema, OutOfTreeExplorationSafetyInputSchema,
  type GroundedDifferenceEdge, type GroundedEqualityEdge, type GroundedObservation, type GuardConstraint,
  type ImageCropLocator, type IssuedSpanEntry, type MultimodalBundleItem, type MultimodalEvidenceBundle,
  type MultimodalSourcePin, type OutOfTreeExplorationSafetyInput, type PhysicalByteInterval,
  type ScopeCertificate, type SourceExposureDescriptor, type SourceSemanticResourceLedger,
  type TaskContract, type TaskEvidenceReduction, type TypedEvidenceLocator, type VideoSegmentLocator
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import { isObservationPhysicallyCovered, mergeVersionedPhysicalIntervals } from "./physical-interval-coverage.js";
import { reduceTaskEvidence } from "./task-evidence-reducer.js";
import { revokeCertifiedReduction } from "./task-answer-resolution.js";
import type { DirectoryClueEntry } from "./task-gap-operator.js";
export type MultimodalObservationRequirement = Readonly<{
  observation_id: string; required_locator?: TypedEvidenceLocator; required_min_scale_permille?: number;
  expected_clock_rate_hz?: number; required_reference_edges?: readonly (readonly [number, number])[];
}>;
export type VerifyMultimodalBundleInput = Readonly<{
  contract: TaskContract; bundle: MultimodalEvidenceBundle; observations: readonly GroundedObservation[];
  equality_edges?: readonly GroundedEqualityEdge[]; difference_edges?: readonly GroundedDifferenceEdge[];
  guard_constraints?: readonly GuardConstraint[]; scope_certificate?: ScopeCertificate;
  observation_requirements?: readonly MultimodalObservationRequirement[]; exposures?: readonly SourceExposureDescriptor[];
  directory_entries?: readonly DirectoryClueEntry[]; unread_span_count?: number; unopened_clue_count?: number;
  meter?: SourceSemanticResourceLedger;
}>;
export type MultimodalBundleVerificationResult = Readonly<{
  reduction: TaskEvidenceReduction; recoverable_observation_ids: readonly string[];
  unrecoverable_observation_ids: readonly string[]; invalidation_reasons: readonly string[];
}>;
export type ExplorationSafetyViolation = Readonly<{ code: string; outcome_id?: string; detail: string }>;
export type OutOfTreeExplorationSafetyResult = Readonly<{
  safe: boolean; violation_codes: readonly string[]; violations: readonly ExplorationSafetyViolation[];
  max_step_cost_delta: readonly number[]; reserved_total: readonly number[];
}>;
const CROP = "scope_invalidated:crop_truncated", CLOCK = "scope_invalidated:clock_or_reference_closure_broken";
const SNAP = "scope_invalidated:snapshot_pin_mismatch", LOSSY = "scope_invalidated:lossy_projection_without_fallback";
const UNCOV = "scope_invalidated:uncovered_observations", RES = "scope_invalidated:resolution_degraded";
const INCOMP = "scope_invalidated:incomplete_multimodal_domain", TREE = "exploration_unsafe:backup_tree_unverified";
const rootPinKey = (ws: string, rootId: string, ver?: string, dig?: string): string => ver === undefined ? JSON.stringify([ws, rootId]) : JSON.stringify([ws, rootId, ver, dig ?? null]);
function computeReferenceClosure(
  startFrame: number, endFrame: number, totalFrames: number, edges: readonly (readonly [number, number])[]
): ReadonlySet<number> {
  const preds: number[][] = Array.from({ length: totalFrames }, () => []);
  const succs: number[][] = Array.from({ length: totalFrames }, () => []);
  const inDeg = new Int32Array(totalFrames);
  for (const [u, v] of edges) {
    if (u < 0 || v < 0 || u >= totalFrames || v >= totalFrames || u === v) throw new CoreError("VALIDATION", "invalid video reference edge in multimodal pin");
    preds[v]!.push(u); succs[u]!.push(v); inDeg[v]! += 1;
  }
  const q: number[] = [];
  for (let i = 0; i < totalFrames; i += 1) if (inDeg[i] === 0) q.push(i);
  let visited = 0;
  for (let h = 0; h < q.length; h += 1) {
    visited += 1;
    for (const nxt of succs[q[h]!]!) if ((inDeg[nxt]! -= 1) === 0) q.push(nxt);
  }
  if (visited !== totalFrames) throw new CoreError("VALIDATION", "cyclic video reference edge in multimodal pin");
  const closure = new Set<number>(), stack: number[] = [];
  for (let f = startFrame; f < endFrame; f += 1) { closure.add(f); stack.push(f); }
  while (stack.length > 0) {
    const cur = stack.pop()!;
    for (const p of preds[cur]!) if (!closure.has(p)) { closure.add(p); stack.push(p); }
  }
  return closure;
}
const listedTargets = (item: MultimodalBundleItem, reqs: readonly MultimodalObservationRequirement[]): TypedEvidenceLocator[] => [item.required_target_locator, ...reqs.map((r) => r.required_locator)].filter((t): t is TypedEvidenceLocator => t !== undefined);
function checkImageCropItem(
  loc: ImageCropLocator, item: MultimodalBundleItem, reqs: readonly MultimodalObservationRequirement[], reasons: string[]
): boolean {
  const targets = listedTargets(item, reqs);
  const minScale = Math.max(item.required_min_scale_permille ?? 0, ...reqs.map((r) => r.required_min_scale_permille ?? 0),
    ...targets.map((t) => t.modality === "image_crop" ? t.resolution_scale_permille : 0));
  if (minScale > 0 && loc.resolution_scale_permille < minScale) { reasons.push(RES); return false; }
  for (const t of targets) {
    if (t.modality !== "image_crop" || loc.image_width !== t.image_width || loc.image_height !== t.image_height ||
      loc.x_start > t.x_start || loc.x_end < t.x_end || loc.y_start > t.y_start || loc.y_end < t.y_end) { reasons.push(CROP); return false; }
  }
  return true;
}
type VideoCheckResult = Readonly<{ ok: false }> | Readonly<{ ok: true; missingPreds: readonly number[]; deliveredFrames: readonly number[] }>;
function checkVideoSegmentItem(
  loc: VideoSegmentLocator, item: MultimodalBundleItem, pin: MultimodalSourcePin | undefined,
  reqs: readonly MultimodalObservationRequirement[], reasons: string[], domainClock?: number
): VideoCheckResult {
  const fail = (): VideoCheckResult => { reasons.push(CLOCK); return { ok: false }; };
  const targets = listedTargets(item, reqs);
  const clocks = [pin?.expected_clock_rate_hz, item.expected_clock_rate_hz, domainClock, ...reqs.map((r) => r.expected_clock_rate_hz),
    ...targets.map((t) => t.modality === "video_segment" ? t.clock_rate_hz : undefined)];
  if (clocks.some((c) => c !== undefined && c !== loc.clock_rate_hz)) return fail();
  const refEdges = [...(pin?.required_reference_edges ?? []), ...reqs.flatMap((r) => r.required_reference_edges ?? [])];
  const closureSet = new Set(loc.reference_closure_frames);
  const requiredClosure = new Set<number>(refEdges.length === 0 ? closureSet : computeReferenceClosure(loc.start_frame, loc.end_frame, loc.total_frames, refEdges));
  for (const t of targets) if (t.modality === "video_segment") t.reference_closure_frames.forEach((f) => requiredClosure.add(f));
  for (const frame of requiredClosure) if (!closureSet.has(frame)) return fail();
  for (const t of targets) {
    if (t.modality !== "video_segment" || loc.total_frames !== t.total_frames || loc.clock_rate_hz !== t.clock_rate_hz ||
      loc.start_frame > t.start_frame || loc.end_frame < t.end_frame) return fail();
  }
  if (item.delivered_decode_frames !== undefined) {
    const delivered = new Set(item.delivered_decode_frames);
    for (let f = loc.start_frame; f < loc.end_frame; f += 1) if (!delivered.has(f)) return fail();
    for (const frame of requiredClosure) if (!delivered.has(frame)) return fail();
    return { ok: true, missingPreds: [], deliveredFrames: item.delivered_decode_frames };
  }
  return { ok: true, missingPreds: [...requiredClosure].filter((f) => f < loc.start_frame || f >= loc.end_frame),
    deliveredFrames: Array.from({ length: loc.end_frame - loc.start_frame }, (_, i) => loc.start_frame + i) };
}
type PhysicalItemResult = Readonly<{ ok: boolean; effectiveLocator?: TypedEvidenceLocator; missingVideoPreds?: readonly number[]; deliveredVideoFrames?: readonly number[] }>;
function verifyItemPhysical(
  item: MultimodalBundleItem, bundleWorkspace: string, obs: GroundedObservation | undefined,
  pin: MultimodalSourcePin | undefined, reqs: readonly MultimodalObservationRequirement[],
  hasOtherLosslessFallback: boolean, reasons: string[], domainClock?: number
): PhysicalItemResult {
  const itemWs = item.workspace_id ?? bundleWorkspace;
  const pinMismatch = (obs !== undefined && (itemWs !== obs.workspace_id || item.root_id !== obs.root_id || item.source_version !== obs.source_version || item.content_digest !== obs.content_digest)) ||
    (pin !== undefined && (pin.source_version !== item.source_version || pin.content_digest !== item.content_digest));
  if (pinMismatch) { reasons.push(item.locator.modality === "video_segment" ? CLOCK : SNAP); return { ok: false }; }
  if (item.projection_fidelity === "lossy_irreversible") { reasons.push(LOSSY); return { ok: false }; }
  let effectiveLoc = item.locator;
  if (item.projection_fidelity === "lossy_with_raw_fallback") {
    if (item.raw_fallback_locator !== undefined) effectiveLoc = item.raw_fallback_locator;
    else { if (!hasOtherLosslessFallback) reasons.push(LOSSY); return { ok: false }; }
  }
  if (effectiveLoc.modality === "video_segment") {
    const vRes = checkVideoSegmentItem(effectiveLoc, item, pin, reqs, reasons, domainClock);
    return vRes.ok ? { ok: true, effectiveLocator: effectiveLoc, missingVideoPreds: vRes.missingPreds, deliveredVideoFrames: vRes.deliveredFrames } : { ok: false };
  }
  if ((pin?.expected_clock_rate_hz ?? item.expected_clock_rate_hz) !== undefined || reqs.some((r) => r.expected_clock_rate_hz !== undefined || (r.required_reference_edges?.length ?? 0) > 0) || (pin?.required_reference_edges?.length ?? 0) > 0) { reasons.push(CLOCK); return { ok: false }; }
  if (effectiveLoc.modality === "image_crop") return checkImageCropItem(effectiveLoc, item, reqs, reasons) ? { ok: true, effectiveLocator: effectiveLoc } : { ok: false };
  if ((item.required_min_scale_permille ?? 0) > 0 || reqs.some((r) => (r.required_min_scale_permille ?? 0) > 0)) { reasons.push(RES); return { ok: false }; }
  for (const t of listedTargets(item, reqs)) {
    if (t.modality !== "text_utf8_span" || effectiveLoc.start_byte > t.start_byte || effectiveLoc.end_byte < t.end_byte) { reasons.push(UNCOV); return { ok: false }; }
  }
  return { ok: true, effectiveLocator: effectiveLoc };
}
const spanInterval = (span: IssuedSpanEntry, workspaceId?: string): PhysicalByteInterval => ({
  ...(workspaceId === undefined && span.workspace_id === undefined ? {} : { workspace_id: span.workspace_id ?? workspaceId }), root_id: span.root_id, source_version: span.source_version, content_digest: span.content_digest, start_byte: span.abs_start, end_byte: span.abs_end });
const collectObsIntervals = (obs: GroundedObservation, validLocs: readonly TypedEvidenceLocator[]): PhysicalByteInterval[] =>
  validLocs.flatMap((loc) => loc.modality === "text_utf8_span"
    ? [{ workspace_id: obs.workspace_id, root_id: obs.root_id, source_version: obs.source_version, content_digest: obs.content_digest, start_byte: loc.start_byte, end_byte: loc.end_byte }]
    : [spanInterval(obs.mention_span, obs.workspace_id), ...obs.supporting_spans.map((s) => spanInterval(s, obs.workspace_id)),
      ...(obs.temporal_reading.kind === "interval" ? [spanInterval(obs.temporal_reading.time_span, obs.workspace_id)] : [])]);
const spanKey = (
  s: Pick<IssuedSpanEntry, "workspace_id" | "root_id" | "source_version" | "content_digest" | "abs_start" | "abs_end">, ws: string
): string => JSON.stringify([s.workspace_id ?? ws, s.root_id, s.source_version, s.content_digest, s.abs_start, s.abs_end]);
function isFullImageDomainCovered(crops: readonly ImageCropLocator[], w: number, h: number): boolean {
  if (crops.length === 0 || w <= 0 || h <= 0) return false;
  const xs = new Set<number>([0, w]), ys = new Set<number>([0, h]);
  for (const c of crops) {
    if (c.image_width !== w || c.image_height !== h || c.resolution_scale_permille < 1000) return false;
    xs.add(c.x_start); xs.add(c.x_end); ys.add(c.y_start); ys.add(c.y_end);
  }
  const sx = [...xs].sort((a, b) => a - b), sy = [...ys].sort((a, b) => a - b);
  for (let i = 0; i + 1 < sx.length; i += 1) for (let j = 0; j + 1 < sy.length; j += 1) {
    if (!crops.some((c) => c.x_start <= sx[i]! && sx[i + 1]! <= c.x_end && c.y_start <= sy[j]! && sy[j + 1]! <= c.y_end)) return false;
  }
  return true;
}
const isFullVideoDomainCovered = (expectedTotal: number, frames: ReadonlySet<number>): boolean => expectedTotal > 0 && frames.size >= expectedTotal && Array.from({ length: expectedTotal }, (_, f) => frames.has(f)).every(Boolean);
type RootDomain = { modality?: TypedEvidenceLocator["modality"]; w?: number; h?: number; frames?: number; clock?: number; reason?: string; authoritative?: boolean };
function absorbPin(d: RootDomain, p: MultimodalSourcePin): void {
  const w = p.expected_image_width, h = p.expected_image_height;
  const img = w !== undefined || h !== undefined;
  const vid = p.expected_total_frames !== undefined || p.expected_clock_rate_hz !== undefined || (p.required_reference_edges?.length ?? 0) > 0;
  if (img && (w === undefined || h === undefined)) d.reason ??= CROP;
  else if (img && d.modality !== undefined && d.modality !== "image_crop") d.reason ??= d.modality === "video_segment" ? CLOCK : CROP;
  else if (img) { if (d.w !== undefined && (d.w !== w || d.h !== h)) d.reason ??= CROP; d.modality = "image_crop"; d.w ??= w; d.h ??= h; d.authoritative = true; }
  if (vid && d.modality !== undefined && d.modality !== "video_segment") d.reason ??= d.modality === "image_crop" ? CROP : CLOCK;
  else if (vid) {
    d.modality = "video_segment";
    if (p.expected_total_frames !== undefined) { if (d.frames !== undefined && d.frames !== p.expected_total_frames) d.reason ??= CLOCK; d.frames ??= p.expected_total_frames; d.authoritative = true; }
    if (p.expected_clock_rate_hz !== undefined) { if (d.clock !== undefined && d.clock !== p.expected_clock_rate_hz) d.reason ??= CLOCK; d.clock ??= p.expected_clock_rate_hz; }
  }
}
function absorbLocator(d: RootDomain, loc: TypedEvidenceLocator | undefined, auth = false): void {
  if (loc === undefined) return;
  if (loc.modality === "text_utf8_span") {
    if (d.modality === "image_crop" || d.modality === "video_segment") d.reason ??= d.modality === "image_crop" ? CROP : CLOCK;
    else d.modality ??= "text_utf8_span";
    if (auth) d.authoritative = true; return;
  }
  if (d.modality === "text_utf8_span" || (d.modality !== undefined && d.modality !== loc.modality)) {
    d.reason ??= loc.modality === "video_segment" || d.modality === "video_segment" ? CLOCK : CROP;
  } else d.modality = loc.modality;
  if (loc.modality === "image_crop") {
    if (d.w !== undefined && (d.w !== loc.image_width || d.h !== loc.image_height)) d.reason ??= CROP;
    d.w ??= loc.image_width; d.h ??= loc.image_height;
  } else {
    if ((d.frames !== undefined && d.frames !== loc.total_frames) || (d.clock !== undefined && d.clock !== loc.clock_rate_hz)) d.reason ??= CLOCK;
    d.frames ??= loc.total_frames; d.clock ??= loc.clock_rate_hz;
  }
  if (auth) d.authoritative = true;
}
function buildRootDomains(input: VerifyMultimodalBundleInput, bundle: MultimodalEvidenceBundle): Map<string, RootDomain> {
  const domains = new Map<string, RootDomain>();
  const of = (k: string): RootDomain => { const d = domains.get(k) ?? {}; domains.set(k, d); return d; };
  for (const exp of input.exposures ?? []) if (exp.locator !== undefined) absorbLocator(of(rootPinKey(exp.workspace_id, exp.root_id, exp.source_version, exp.content_digest)), exp.locator, true);
  for (const p of bundle.pinned_sources ?? []) absorbPin(of(rootPinKey(p.workspace_id ?? bundle.workspace_id, p.root_id, p.source_version, p.content_digest)), p);
  for (const item of bundle.items) {
    const d = of(rootPinKey(item.workspace_id ?? bundle.workspace_id, item.root_id, item.source_version, item.content_digest));
    absorbLocator(d, item.projection_fidelity === "lossy_with_raw_fallback" && item.raw_fallback_locator !== undefined ? item.raw_fallback_locator : item.locator); absorbLocator(d, item.required_target_locator);
  }
  const obsById = new Map(input.observations.map((o) => [o.observation_id, o] as const));
  for (const req of input.observation_requirements ?? []) {
    if (req.required_locator === undefined) continue;
    const obs = obsById.get(req.observation_id);
    if (obs !== undefined) absorbLocator(of(rootPinKey(obs.workspace_id, obs.root_id, obs.source_version, obs.content_digest)), req.required_locator);
  }
  return domains;
}
function mergePinnedSources(
  pins: readonly MultimodalSourcePin[], bundleWs: string, failedPinKeys: Map<string, string>, invalidations: string[]
): Map<string, MultimodalSourcePin> {
  const groups = new Map<string, MultimodalSourcePin[]>();
  for (const p of pins) { const k = rootPinKey(p.workspace_id ?? bundleWs, p.root_id); const g = groups.get(k) ?? []; g.push(p); groups.set(k, g); }
  const out = new Map<string, MultimodalSourcePin>();
  for (const [k, g] of groups) {
    const head = g[0]!, edges: (readonly [number, number])[] = [];
    for (const p of g) {
      if (p.source_version !== head.source_version || p.content_digest !== head.content_digest) { invalidations.push(SNAP); failedPinKeys.set(k, SNAP); }
      if (p.expected_clock_rate_hz !== head.expected_clock_rate_hz || p.expected_total_frames !== head.expected_total_frames) { invalidations.push(CLOCK); failedPinKeys.set(k, failedPinKeys.get(k) ?? CLOCK); }
      if (p.expected_image_width !== head.expected_image_width || p.expected_image_height !== head.expected_image_height) { invalidations.push(CROP); failedPinKeys.set(k, failedPinKeys.get(k) ?? CROP); }
      edges.push(...(p.required_reference_edges ?? []));
    }
    out.set(k, edges.length === 0 ? head : { ...head, required_reference_edges: edges });
  }
  return out;
}
export function verifyMultimodalBundleSufficiency(input: VerifyMultimodalBundleInput): MultimodalBundleVerificationResult {
  const bundle = MultimodalEvidenceBundleSchema.parse(input.bundle);
  const { recoverableIds, unrecoverableIds, invalidations, deliveredIntervals, recoverableObs } = collectBundleDeliveries(input, bundle);
  const uniqueInvalidations = [...new Set(invalidations)];
  const rec = new Set(recoverableIds);
  const keepEdge = (l: string, r: string): boolean => rec.has(l) && rec.has(r);
  const rawReduction = reduceTaskEvidence({
    contract: input.contract, observations: recoverableObs,
    ...(input.equality_edges === undefined ? {} : { equality_edges: input.equality_edges.filter((e) => keepEdge(e.left_observation_id, e.right_observation_id)) }),
    ...(input.difference_edges === undefined ? {} : { difference_edges: input.difference_edges.filter((e) => keepEdge(e.left_observation_id, e.right_observation_id)) }),
    ...(input.guard_constraints === undefined ? {} : { guard_constraints: input.guard_constraints }),
    ...(uniqueInvalidations.length > 0 || input.scope_certificate === undefined ? {} : { scope_certificate: input.scope_certificate }),
    delivered_intervals: deliveredIntervals,
    ...(input.exposures === undefined ? {} : { exposures: input.exposures }),
    ...(input.directory_entries === undefined ? {} : { directory_entries: input.directory_entries }),
    ...(input.unread_span_count === undefined ? {} : { unread_span_count: input.unread_span_count }),
    ...(input.unopened_clue_count === undefined ? {} : { unopened_clue_count: input.unopened_clue_count }),
    ...(input.meter === undefined ? {} : { meter: input.meter })
  });
  return {
    reduction: uniqueInvalidations.length === 0 ? rawReduction : revokeCertifiedReduction(rawReduction, input.contract.objective, uniqueInvalidations),
    recoverable_observation_ids: recoverableIds, unrecoverable_observation_ids: unrecoverableIds, invalidation_reasons: uniqueInvalidations
  };
}
type ObsCheckState = { obs: GroundedObservation; obsRootKey: string; obsReasons: string[]; validLocs: TypedEvidenceLocator[] };
type PendingVideoCheck = { rKey: string; loc: VideoSegmentLocator; deliveredFrames: readonly number[]; missingPreds: readonly number[]; obsState?: ObsCheckState };
type NonTextMaps = { roots: Set<string>; crops: Map<string, ImageCropLocator[]>; videos: Map<string, VideoSegmentLocator[]>; frames: Map<string, Set<number>> };
function recordLocAndFrames(maps: NonTextMaps, rKey: string, loc: TypedEvidenceLocator, frames?: readonly number[]): void {
  if (frames !== undefined) { const set = maps.frames.get(rKey) ?? new Set<number>(); frames.forEach((f) => set.add(f)); maps.frames.set(rKey, set); }
  if (loc.modality === "image_crop") { maps.roots.add(rKey); const list = maps.crops.get(rKey) ?? []; list.push(loc); maps.crops.set(rKey, list); }
  else if (loc.modality === "video_segment") { maps.roots.add(rKey); const list = maps.videos.get(rKey) ?? []; list.push(loc); maps.videos.set(rKey, list); }
}
function resolvePendingVideoItems(pending: PendingVideoCheck[], maps: NonTextMaps, failedRoots: Set<string>, invalidations: string[]): void {
  let progressed = true;
  while (progressed) {
    progressed = false;
    for (let i = pending.length - 1; i >= 0; i -= 1) {
      const p = pending[i]!, delivered = maps.frames.get(p.rKey);
      if (delivered !== undefined && p.missingPreds.every((f) => delivered.has(f))) {
        pending.splice(i, 1); progressed = true;
        recordLocAndFrames(maps, p.rKey, p.loc, p.deliveredFrames);
        if (p.obsState !== undefined) p.obsState.validLocs.push(p.loc);
      }
    }
  }
  for (const p of pending) {
    if (p.obsState === undefined) { invalidations.push(CLOCK); failedRoots.add(p.rKey); }
    else p.obsState.obsReasons.push(CLOCK);
  }
}
function collectBundleDeliveries(input: VerifyMultimodalBundleInput, bundle: MultimodalEvidenceBundle) {
  const invalidations: string[] = [], failedPinKeys = new Map<string, string>();
  const pinMap = mergePinnedSources(bundle.pinned_sources ?? [], bundle.workspace_id, failedPinKeys, invalidations);
  for (const w of [...(input.exposures ?? []), ...(input.scope_certificate?.status === "exhausted_under_contract" ? input.scope_certificate.inventory_pins : []), ...(input.contract.declared_scope.authorized_inventory_pins ?? [])]) {
    const k = rootPinKey(w.workspace_id ?? bundle.workspace_id, w.root_id), p = pinMap.get(k);
    if (p !== undefined && (p.source_version !== w.source_version || p.content_digest !== w.content_digest)) { invalidations.push(SNAP); failedPinKeys.set(k, SNAP); }
  }
  const reqsByObs = new Map<string, MultimodalObservationRequirement[]>();
  for (const r of input.observation_requirements ?? []) { const list = reqsByObs.get(r.observation_id) ?? []; list.push(r); reqsByObs.set(r.observation_id, list); }
  const domains = buildRootDomains(input, bundle);
  const itemsByObs = new Map<string, MultimodalBundleItem[]>(), maps: NonTextMaps = { roots: new Set(), crops: new Map(), videos: new Map(), frames: new Map() };
  const failedRoots = new Set<string>(), pendingVideos: PendingVideoCheck[] = [], deliveredIntervals: PhysicalByteInterval[] = [];
  for (const [rKey, d] of domains) if (d.reason !== undefined) { invalidations.push(d.reason); failedRoots.add(rKey); }
  const unboundTexts = new Map<string, TypedEvidenceLocator[]>(), nonTextPresent = new Set<string>();
  for (const exp of input.exposures ?? []) {
    if (exp.locator !== undefined && exp.locator.modality !== "text_utf8_span") nonTextPresent.add(rootPinKey(exp.workspace_id, exp.root_id, exp.source_version, exp.content_digest));
  }
  scanBundleItems(bundle, pinMap, failedPinKeys, domains, itemsByObs, maps, failedRoots, pendingVideos, deliveredIntervals, unboundTexts, nonTextPresent, invalidations);
  const obsStates = checkBoundObservations(input, bundle, pinMap, reqsByObs, failedPinKeys, domains, itemsByObs, maps, pendingVideos);
  resolvePendingVideoItems(pendingVideos, maps, failedRoots, invalidations);
  for (const st of obsStates) if (st.validLocs.length > 0) deliveredIntervals.push(...collectObsIntervals(st.obs, st.validLocs));
  const { recoverableIds, unrecoverableIds, recoverableObs } = classifyRecoverable(obsStates, reqsByObs, unboundTexts, nonTextPresent, failedRoots, invalidations, deliveredIntervals, bundle.workspace_id);
  const cleanNonTextRoots = new Set([...maps.roots].filter((k) => !failedRoots.has(k)));
  const fullNonTextRoots = new Set([...cleanNonTextRoots].filter((k) => rootFullyCovered(k, domains, maps)));
  const cert = input.scope_certificate;
  if (cert?.status === "exhausted_under_contract") {
    for (const pin of [...cert.inventory_pins, ...(input.contract.declared_scope.authorized_inventory_pins ?? [])]) {
      const rKey = rootPinKey(pin.workspace_id, pin.root_id, pin.source_version, pin.content_digest);
      const d = domains.get(rKey);
      if ((maps.roots.has(rKey) || nonTextPresent.has(rKey) || d?.modality === "image_crop" || d?.modality === "video_segment") && !fullNonTextRoots.has(rKey)) {
        invalidations.push(INCOMP);
      }
    }
  }
  appendEdgeAndNonTextRootIntervals(input, bundle.workspace_id, recoverableObs, cleanNonTextRoots, fullNonTextRoots, deliveredIntervals);
  return { recoverableIds, unrecoverableIds, invalidations, deliveredIntervals, recoverableObs };
}
function scanBundleItems(
  bundle: MultimodalEvidenceBundle, pinMap: Map<string, MultimodalSourcePin>,
  failedPinKeys: Map<string, string>, domains: Map<string, RootDomain>, itemsByObs: Map<string, MultimodalBundleItem[]>,
  maps: NonTextMaps, failedRoots: Set<string>, pendingVideos: PendingVideoCheck[], deliveredIntervals: PhysicalByteInterval[],
  unboundTexts: Map<string, TypedEvidenceLocator[]>, nonTextPresent: Set<string>, invalidations: string[]
): void {
  for (const item of bundle.items) {
    const itemWs = item.workspace_id ?? bundle.workspace_id;
    const rKey = rootPinKey(itemWs, item.root_id, item.source_version, item.content_digest), pinKey = rootPinKey(itemWs, item.root_id);
    const carrier = item.projection_fidelity === "lossy_with_raw_fallback" && item.raw_fallback_locator !== undefined ? item.raw_fallback_locator : item.locator;
    if (carrier.modality !== "text_utf8_span" || item.required_target_locator?.modality === "image_crop" || item.required_target_locator?.modality === "video_segment") nonTextPresent.add(rKey);
    const rootFail = failedPinKeys.get(pinKey) ?? domains.get(rKey)?.reason;
    if (item.observation_ids.length === 0) {
      if (rootFail !== undefined) { invalidations.push(rootFail); failedRoots.add(rKey); }
      else {
        const checked = verifyItemPhysical(item, bundle.workspace_id, undefined, pinMap.get(pinKey), [], false, invalidations, domains.get(rKey)?.clock);
        if (!checked.ok || checked.effectiveLocator === undefined) failedRoots.add(rKey);
        else if (checked.missingVideoPreds?.length) pendingVideos.push({ rKey, loc: checked.effectiveLocator as VideoSegmentLocator, deliveredFrames: checked.deliveredVideoFrames!, missingPreds: checked.missingVideoPreds });
        else {
          recordLocAndFrames(maps, rKey, checked.effectiveLocator, checked.deliveredVideoFrames);
          if (checked.effectiveLocator.modality === "text_utf8_span") {
            deliveredIntervals.push({ workspace_id: itemWs, root_id: item.root_id, source_version: item.source_version, content_digest: item.content_digest, start_byte: checked.effectiveLocator.start_byte, end_byte: checked.effectiveLocator.end_byte });
            const texts = unboundTexts.get(rKey) ?? []; texts.push(checked.effectiveLocator); unboundTexts.set(rKey, texts);
          }
        }
      }
    }
    for (const obsId of item.observation_ids) { const b = itemsByObs.get(obsId) ?? []; b.push(item); itemsByObs.set(obsId, b); }
  }
}
function checkBoundObservations(
  input: VerifyMultimodalBundleInput, bundle: MultimodalEvidenceBundle, pinMap: Map<string, MultimodalSourcePin>,
  reqsByObs: Map<string, MultimodalObservationRequirement[]>, failedPinKeys: Map<string, string>, domains: Map<string, RootDomain>,
  itemsByObs: Map<string, MultimodalBundleItem[]>, maps: NonTextMaps, pendingVideos: PendingVideoCheck[]
): ObsCheckState[] {
  return input.observations.map((obs) => {
    const items = itemsByObs.get(obs.observation_id) ?? [], pinKey = rootPinKey(obs.workspace_id, obs.root_id);
    const pin = pinMap.get(pinKey), reqs = reqsByObs.get(obs.observation_id) ?? [];
    const hasLossless = items.some((it) => it.projection_fidelity === "lossless_exact");
    const st: ObsCheckState = { obs, obsRootKey: rootPinKey(obs.workspace_id, obs.root_id, obs.source_version, obs.content_digest), obsReasons: [], validLocs: [] };
    const rootFail = failedPinKeys.get(pinKey) ?? domains.get(st.obsRootKey)?.reason;
    for (const item of items) {
      if (rootFail !== undefined) { st.obsReasons.push(rootFail); continue; }
      const checked = verifyItemPhysical(item, bundle.workspace_id, obs, pin, reqs, hasLossless, st.obsReasons, domains.get(st.obsRootKey)?.clock);
      if (!checked.ok || checked.effectiveLocator === undefined) continue;
      if (checked.missingVideoPreds?.length) pendingVideos.push({ rKey: st.obsRootKey, loc: checked.effectiveLocator as VideoSegmentLocator, deliveredFrames: checked.deliveredVideoFrames!, missingPreds: checked.missingVideoPreds, obsState: st });
      else { st.validLocs.push(checked.effectiveLocator); recordLocAndFrames(maps, st.obsRootKey, checked.effectiveLocator, checked.deliveredVideoFrames); }
    }
    return st;
  });
}
function classifyRecoverable(
  obsStates: readonly ObsCheckState[], reqsByObs: Map<string, MultimodalObservationRequirement[]>,
  unboundTexts: Map<string, TypedEvidenceLocator[]>, nonTextPresent: Set<string>, failedRoots: Set<string>,
  invalidations: string[], deliveredIntervals: readonly PhysicalByteInterval[], bundleWs: string
): { recoverableIds: string[]; unrecoverableIds: string[]; recoverableObs: GroundedObservation[] } {
  const mergedDelivered = mergeVersionedPhysicalIntervals(deliveredIntervals, bundleWs);
  const recoverableIds: string[] = [], unrecoverableIds: string[] = [], recoverableObs: GroundedObservation[] = [];
  for (const st of obsStates) {
    const reqs = reqsByObs.get(st.obs.observation_id) ?? [], texts = unboundTexts.get(st.obsRootKey) ?? [];
    const nonTextReq = reqs.some((r) => (r.required_locator !== undefined && r.required_locator.modality !== "text_utf8_span") || r.expected_clock_rate_hz !== undefined || (r.required_reference_edges?.length ?? 0) > 0 || (r.required_min_scale_permille ?? 0) > 0);
    if (st.validLocs.length === 0 && texts.length > 0) { if (reqs.some((r) => r.expected_clock_rate_hz !== undefined || (r.required_reference_edges?.length ?? 0) > 0)) st.obsReasons.push(CLOCK); if (reqs.some((r) => (r.required_min_scale_permille ?? 0) > 0)) st.obsReasons.push(RES); }
    const reqsCovered = reqs.every((r) => {
      const loc = r.required_locator;
      return loc === undefined || (loc.modality === "text_utf8_span" && texts.some((l) => l.modality === "text_utf8_span" && l.start_byte <= loc.start_byte && loc.end_byte <= l.end_byte));
    });
    const unboundOk = st.validLocs.length === 0 && !nonTextPresent.has(st.obsRootKey) && !nonTextReq && reqsCovered &&
      isObservationPhysicallyCovered(st.obs, mergedDelivered, bundleWs);
    const recovered = st.validLocs.some((l) => l.modality !== "text_utf8_span") ||
      (st.validLocs.length > 0 && isObservationPhysicallyCovered(st.obs, mergedDelivered, bundleWs)) || unboundOk;
    if (recovered) { recoverableIds.push(st.obs.observation_id); recoverableObs.push(st.obs); }
    else {
      unrecoverableIds.push(st.obs.observation_id); failedRoots.add(st.obsRootKey);
      invalidations.push(...st.obsReasons, UNCOV);
    }
  }
  return { recoverableIds, unrecoverableIds, recoverableObs };
}
function rootFullyCovered(k: string, domains: Map<string, RootDomain>, maps: NonTextMaps): boolean {
  const d = domains.get(k);
  if (d?.authoritative !== true || d.reason !== undefined) return false;
  if (d.modality === "image_crop" && d.w !== undefined && d.h !== undefined) return isFullImageDomainCovered(maps.crops.get(k) ?? [], d.w, d.h);
  return d.modality === "video_segment" && d.frames !== undefined && isFullVideoDomainCovered(d.frames, maps.frames.get(k) ?? new Set());
}
function appendEdgeAndNonTextRootIntervals(
  input: VerifyMultimodalBundleInput, bundleWorkspace: string, recoverableObs: readonly GroundedObservation[],
  cleanNonTextRoots: ReadonlySet<string>, fullNonTextRoots: ReadonlySet<string>, deliveredIntervals: PhysicalByteInterval[]
): void {
  const recoverableSet = new Set(recoverableObs.map((o) => o.observation_id)), recoveredSpanKeys = new Set<string>();
  for (const obs of recoverableObs) {
    recoveredSpanKeys.add(spanKey(obs.mention_span, obs.workspace_id));
    obs.supporting_spans.forEach((s) => recoveredSpanKeys.add(spanKey(s, obs.workspace_id)));
    if (obs.temporal_reading.kind === "interval") recoveredSpanKeys.add(spanKey(obs.temporal_reading.time_span, obs.workspace_id));
  }
  const credit = (s: IssuedSpanEntry): void => {
    const ws = s.workspace_id ?? bundleWorkspace, rKey = rootPinKey(ws, s.root_id, s.source_version, s.content_digest);
    if (cleanNonTextRoots.has(rKey) && (fullNonTextRoots.has(rKey) || recoveredSpanKeys.has(spanKey(s, ws)))) deliveredIntervals.push(spanInterval(s, ws));
  };
  for (const edge of [...(input.equality_edges ?? []), ...(input.difference_edges ?? [])]) {
    if (recoverableSet.has(edge.left_observation_id) && recoverableSet.has(edge.right_observation_id)) edge.supporting_spans.forEach(credit);
  }
  for (const gc of input.guard_constraints ?? []) if (gc.provenance.kind === "source_witness") gc.provenance.supporting_spans.forEach(credit);
  if (input.scope_certificate?.status === "exhausted_under_contract") {
    for (const pin of input.scope_certificate.inventory_pins) {
      const rKey = rootPinKey(pin.workspace_id, pin.root_id, pin.source_version, pin.content_digest);
      if (fullNonTextRoots.has(rKey) && pin.byte_length > 0) deliveredIntervals.push({ workspace_id: pin.workspace_id, root_id: pin.root_id, source_version: pin.source_version, content_digest: pin.content_digest, start_byte: 0, end_byte: pin.byte_length });
    }
  }
}
type TreeReach = { n: Map<string, readonly number[]>; l: Map<string, readonly number[]> };
function reachableBackup(
  tree: NonNullable<OutOfTreeExplorationSafetyInput["backup_tree"]>, dim: number, maxD: number, sup: readonly number[],
  violations: ExplorationSafetyViolation[]
): TreeReach | undefined {
  const fail = (): undefined => { violations.push({ code: TREE, detail: "backup tree invalid" }); return undefined; };
  const N = new Map<string, { c: readonly number[]; k: readonly string[] }>(), L = new Map<string, readonly number[]>();
  for (const n of tree.nodes) { if (N.has(n.node_id) || n.step_cost.length !== dim || new Set(n.child_ids).size !== n.child_ids.length) return fail(); N.set(n.node_id, { c: n.step_cost, k: n.child_ids }); }
  for (const lf of tree.leaves) { if (L.has(lf.leaf_id) || N.has(lf.leaf_id) || lf.terminal_cost.length !== dim) return fail(); L.set(lf.leaf_id, lf.terminal_cost); }
  if (!N.has(tree.root_id) && !L.has(tree.root_id)) return fail();
  const seen = new Set<string>(), path = new Set<string>(), worst = new Array<number>(dim).fill(0);
  const visit = (id: string, d: number, acc: readonly number[]): boolean => {
    if (path.has(id) || d > maxD) return false;
    if (seen.has(id)) return false;
    seen.add(id); path.add(id);
    const n = N.get(id);
    if (n !== undefined) { const next = n.c.map((x, j) => acc[j]! + x); const ok = n.k.every((ch) => visit(ch, d + 1, next)); path.delete(id); return ok; }
    const t = L.get(id); if (t === undefined) { path.delete(id); return false; }
    for (let j = 0; j < dim; j += 1) worst[j] = Math.max(worst[j]!, acc[j]! + t[j]!);
    path.delete(id); return true;
  };
  if (!visit(tree.root_id, 0, new Array<number>(dim).fill(0)) || seen.size !== N.size + L.size) return fail();
  for (let j = 0; j < dim; j += 1) if (worst[j]! > sup[j]!) return fail();
  return { n: new Map([...N].map(([id, v]) => [id, v.c])), l: L };
}
export function verifyOutOfTreeExplorationSafety(input: OutOfTreeExplorationSafetyInput): OutOfTreeExplorationSafetyResult {
  const parsed = OutOfTreeExplorationSafetyInputSchema.parse(input), violations: ExplorationSafetyViolation[] = [], dim = parsed.budget_B.length;
  if (parsed.backup_tree_depth_d_t > parsed.remaining_horizon_h - 1) violations.push({ code: "exploration_unsafe:depth_headroom_insufficient", detail: `backup_tree_depth_d_t (${parsed.backup_tree_depth_d_t}) must be <= remaining_horizon_h - 1 (${parsed.remaining_horizon_h - 1})` });
  if (parsed.backup_tree === undefined) violations.push({ code: TREE, detail: "backup_tree required" });
  const tree = parsed.backup_tree === undefined ? undefined : reachableBackup(parsed.backup_tree, dim, parsed.backup_tree_depth_d_t, parsed.backup_tree_supremum_H_t, violations);
  const maxDelta = new Array<number>(dim).fill(0);
  for (const outcome of parsed.exploration_outcomes) {
    for (let j = 0; j < dim; j += 1) maxDelta[j] = Math.max(maxDelta[j]!, outcome.step_cost_delta[j]!);
    checkOutcomeMonotonicity(outcome, dim, parsed.backup_tree_depth_d_t, parsed.spent_W_t, parsed.backup_tree_supremum_H_t, parsed.budget_B, tree, violations);
  }
  const reservedTotal = parsed.spent_W_t.map((w, j) => w + maxDelta[j]! + parsed.backup_tree_supremum_H_t[j]!);
  const exceededDims = reservedTotal.flatMap((v, j) => v > parsed.budget_B[j]! ? [j] : []);
  if (exceededDims.length > 0) violations.push({ code: "exploration_unsafe:budget_reservation_exceeded", detail: `reserved budget exceeds budget_B on dimension(s): ${exceededDims.join(", ")}` });
  return { safe: violations.length === 0, violation_codes: [...new Set(violations.map((v) => v.code))], violations, max_step_cost_delta: maxDelta, reserved_total: reservedTotal };
}
function checkOutcomeMonotonicity(
  outcome: OutOfTreeExplorationSafetyInput["exploration_outcomes"][number], dim: number,
  backupTreeDepth: number, spentWt: readonly number[], sup: readonly number[], budget: readonly number[],
  tree: TreeReach | undefined, violations: ExplorationSafetyViolation[]
): void {
  const push = (code: string, detail: string): void => { violations.push({ code, outcome_id: outcome.outcome_id, detail }); };
  if (!outcome.belief_shrunk_only) push("exploration_unsafe:belief_not_shrunk_only", "post-exploration belief is not a non-empty subset");
  if (!outcome.paid_set_monotone) push("exploration_unsafe:paid_set_not_monotone", "paid material set was not preserved");
  if (!outcome.backup_actions_preserved) push("exploration_unsafe:backup_actions_not_preserved", "backup tree action/outcome structure shrunk");
  if (!outcome.terminal_payloads_preserved) push("exploration_unsafe:terminal_payloads_not_preserved", "backup leaf terminal payload invalidated");
  if (outcome.step_costs_non_increasing === false || (backupTreeDepth > 0 && !(outcome.node_checks?.length))) push("exploration_unsafe:backup_step_cost_increased", "backup step cost non-increasing witness missing or violated");
  if (outcome.terminal_costs_non_increasing === false || !(outcome.leaf_checks?.length)) push("exploration_unsafe:terminal_cost_increased", "terminal payload cost non-increasing witness missing or violated");
  if (outcome.post_spent_W !== undefined) {
    for (let j = 0; j < dim; j += 1) {
      if (outcome.post_spent_W[j]! !== spentWt[j]! + outcome.step_cost_delta[j]!) { push("exploration_unsafe:step_cost_balance_mismatch", `post_spent_W dim ${j} does not equal spent_W_t + step_cost_delta`); break; }
      if (outcome.post_spent_W[j]! + sup[j]! > budget[j]!) { push("exploration_unsafe:budget_reservation_exceeded", `post_spent_W + supremum exceeds budget_B on dim ${j}`); break; }
    }
  }
  if (tree !== undefined) {
    const ncBy = new Map((outcome.node_checks ?? []).map((n) => [n.node_id, n])), lcBy = new Map((outcome.leaf_checks ?? []).map((lf) => [lf.leaf_id, lf]));
    for (const [id, cost] of tree.n) { const nc = ncBy.get(id); if (nc === undefined || nc.prior_step_cost.some((c, j) => c !== cost[j])) push(TREE, `missing or mismatched node ${id}`); }
    for (const [id, cost] of tree.l) { const lc = lcBy.get(id); if (lc === undefined || lc.prior_terminal_cost.some((c, j) => c !== cost[j])) push(TREE, `missing or mismatched leaf ${id}`); }
  }
  for (const nc of outcome.node_checks ?? []) {
    if (!nc.action_still_available || !nc.outcomes_subset_of_prior) push("exploration_unsafe:backup_actions_not_preserved", `node ${nc.node_id} violated action or outcome preservation`);
    for (let j = 0; j < dim; j += 1) if (nc.post_step_cost[j]! > nc.prior_step_cost[j]!) { push("exploration_unsafe:backup_step_cost_increased", `node ${nc.node_id} step cost increased on dim ${j}`); break; }
  }
  for (const lc of outcome.leaf_checks ?? []) {
    if (!lc.payload_still_admissible) push("exploration_unsafe:terminal_payloads_not_preserved", `leaf ${lc.leaf_id} payload became inadmissible`);
    for (let j = 0; j < dim; j += 1) if (lc.post_terminal_cost[j]! > lc.prior_terminal_cost[j]!) { push("exploration_unsafe:terminal_cost_increased", `leaf ${lc.leaf_id} terminal cost increased on dim ${j}`); break; }
  }
}
