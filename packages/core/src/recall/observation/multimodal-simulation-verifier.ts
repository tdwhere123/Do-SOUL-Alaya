import {
  MultimodalEvidenceBundleSchema,
  OutOfTreeExplorationSafetyInputSchema,
  type GroundedDifferenceEdge,
  type GroundedEqualityEdge,
  type GroundedObservation,
  type GuardConstraint,
  type ImageCropLocator,
  type IssuedSpanEntry,
  type MultimodalBundleItem,
  type MultimodalEvidenceBundle,
  type MultimodalSourcePin,
  type OutOfTreeExplorationSafetyInput,
  type PhysicalByteInterval,
  type ScopeCertificate,
  type SourceExposureDescriptor,
  type SourceSemanticResourceLedger,
  type TaskContract,
  type TaskEvidenceReduction,
  type TypedEvidenceLocator,
  type VideoSegmentLocator
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import { reduceTaskEvidence } from "./task-evidence-reducer.js";
import type { DirectoryClueEntry } from "./task-gap-operator.js";

export type MultimodalObservationRequirement = Readonly<{
  observation_id: string;
  required_locator?: TypedEvidenceLocator;
  required_min_scale_permille?: number;
  expected_clock_rate_hz?: number;
  required_reference_edges?: readonly (readonly [number, number])[];
}>;

export type VerifyMultimodalBundleInput = Readonly<{
  contract: TaskContract;
  bundle: MultimodalEvidenceBundle;
  observations: readonly GroundedObservation[];
  equality_edges?: readonly GroundedEqualityEdge[];
  difference_edges?: readonly GroundedDifferenceEdge[];
  guard_constraints?: readonly GuardConstraint[];
  scope_certificate?: ScopeCertificate;
  observation_requirements?: readonly MultimodalObservationRequirement[];
  exposures?: readonly SourceExposureDescriptor[];
  directory_entries?: readonly DirectoryClueEntry[];
  unread_span_count?: number;
  unopened_clue_count?: number;
  meter?: SourceSemanticResourceLedger;
}>;

export type MultimodalBundleVerificationResult = Readonly<{
  reduction: TaskEvidenceReduction;
  recoverable_observation_ids: readonly string[];
  unrecoverable_observation_ids: readonly string[];
  invalidation_reasons: readonly string[];
}>;

export type ExplorationSafetyViolation = Readonly<{ code: string; outcome_id?: string; detail: string }>;

export type OutOfTreeExplorationSafetyResult = Readonly<{
  safe: boolean;
  violation_codes: readonly string[];
  violations: readonly ExplorationSafetyViolation[];
  max_step_cost_delta: readonly number[];
  reserved_total: readonly number[];
}>;

const rootPinKey = (ws: string, rootId: string, ver?: string, dig?: string): string =>
  ver === undefined ? `${ws}\0${rootId}` : `${ws}\0${rootId}\0${ver}\0${dig}`;

function computeReferenceClosure(
  startFrame: number, endFrame: number, totalFrames: number, edges: readonly (readonly [number, number])[]
): ReadonlySet<number> {
  const preds: number[][] = Array.from({ length: totalFrames }, () => []);
  const succs: number[][] = Array.from({ length: totalFrames }, () => []);
  const inDeg = new Int32Array(totalFrames);
  for (const [u, v] of edges) {
    if (u < 0 || v < 0 || u >= totalFrames || v >= totalFrames || u === v) {
      throw new CoreError("VALIDATION", "invalid video reference edge in multimodal pin");
    }
    preds[v]!.push(u);
    succs[u]!.push(v);
    inDeg[v]! += 1;
  }
  const q: number[] = [];
  for (let i = 0; i < totalFrames; i += 1) if (inDeg[i] === 0) q.push(i);
  let visited = 0;
  for (let h = 0; h < q.length; h += 1) {
    visited += 1;
    for (const nxt of succs[q[h]!]!) if ((inDeg[nxt]! -= 1) === 0) q.push(nxt);
  }
  if (visited !== totalFrames) throw new CoreError("VALIDATION", "cyclic video reference edge in multimodal pin");

  const closure = new Set<number>();
  const stack: number[] = [];
  for (let f = startFrame; f < endFrame; f += 1) { closure.add(f); stack.push(f); }
  while (stack.length > 0) {
    const cur = stack.pop()!;
    for (const p of preds[cur]!) if (!closure.has(p)) { closure.add(p); stack.push(p); }
  }
  return closure;
}

function checkImageCropItem(
  loc: ImageCropLocator, item: MultimodalBundleItem, req: MultimodalObservationRequirement | undefined, reasons: string[]
): boolean {
  const minScale = req?.required_min_scale_permille ?? item.required_min_scale_permille;
  if (minScale !== undefined && loc.resolution_scale_permille < minScale) {
    reasons.push("scope_invalidated:resolution_degraded");
    return false;
  }
  const target = req?.required_locator ?? item.required_target_locator;
  if (target !== undefined && (
    target.modality !== "image_crop" || loc.image_width !== target.image_width || loc.image_height !== target.image_height ||
    loc.x_start > target.x_start || loc.x_end < target.x_end || loc.y_start > target.y_start || loc.y_end < target.y_end
  )) {
    reasons.push("scope_invalidated:crop_truncated");
    return false;
  }
  return true;
}

function checkVideoSegmentItem(
  loc: VideoSegmentLocator, item: MultimodalBundleItem, pin: MultimodalSourcePin | undefined,
  req: MultimodalObservationRequirement | undefined, reasons: string[]
): boolean {
  const expectedClock = req?.expected_clock_rate_hz ?? item.expected_clock_rate_hz ?? pin?.expected_clock_rate_hz;
  if (expectedClock !== undefined && loc.clock_rate_hz !== expectedClock) {
    reasons.push("scope_invalidated:clock_or_reference_closure_broken");
    return false;
  }
  const refEdges = req?.required_reference_edges ?? pin?.required_reference_edges;
  const closureSet = new Set(loc.reference_closure_frames);
  const requiredClosure = refEdges === undefined ? closureSet : computeReferenceClosure(loc.start_frame, loc.end_frame, loc.total_frames, refEdges);
  for (const frame of requiredClosure) {
    if (!closureSet.has(frame)) { reasons.push("scope_invalidated:clock_or_reference_closure_broken"); return false; }
  }
  if (item.delivered_decode_frames !== undefined) {
    const delivered = new Set(item.delivered_decode_frames);
    for (let f = loc.start_frame; f < loc.end_frame; f += 1) {
      if (!delivered.has(f)) { reasons.push("scope_invalidated:clock_or_reference_closure_broken"); return false; }
    }
    for (const frame of requiredClosure) {
      if (!delivered.has(frame)) { reasons.push("scope_invalidated:clock_or_reference_closure_broken"); return false; }
    }
  }
  const target = req?.required_locator ?? item.required_target_locator;
  if (target !== undefined && (
    target.modality !== "video_segment" || loc.total_frames !== target.total_frames || loc.clock_rate_hz !== target.clock_rate_hz ||
    loc.start_frame > target.start_frame || loc.end_frame < target.end_frame
  )) {
    reasons.push("scope_invalidated:clock_or_reference_closure_broken");
    return false;
  }
  return true;
}

function verifyItemPhysical(
  item: MultimodalBundleItem, bundleWorkspace: string, obs: GroundedObservation | undefined,
  pin: MultimodalSourcePin | undefined, req: MultimodalObservationRequirement | undefined,
  hasOtherLosslessFallback: boolean, reasons: string[]
): Readonly<{ ok: boolean; effectiveLocator?: TypedEvidenceLocator }> {
  const itemWs = item.workspace_id ?? bundleWorkspace;
  const pinMismatch =
    (obs !== undefined && (itemWs !== obs.workspace_id || item.root_id !== obs.root_id || item.source_version !== obs.source_version || item.content_digest !== obs.content_digest)) ||
    (pin !== undefined && (pin.source_version !== item.source_version || pin.content_digest !== item.content_digest));
  if (pinMismatch) {
    reasons.push(item.locator.modality === "video_segment" ? "scope_invalidated:clock_or_reference_closure_broken" : "scope_invalidated:snapshot_pin_mismatch");
    return { ok: false };
  }
  if (item.projection_fidelity === "lossy_irreversible") {
    reasons.push("scope_invalidated:lossy_projection_without_fallback");
    return { ok: false };
  }
  let effectiveLoc = item.locator;
  if (item.projection_fidelity === "lossy_with_raw_fallback") {
    if (item.raw_fallback_locator !== undefined) effectiveLoc = item.raw_fallback_locator;
    else {
      if (!hasOtherLosslessFallback) reasons.push("scope_invalidated:lossy_projection_without_fallback");
      return { ok: false };
    }
  }
  if (effectiveLoc.modality === "image_crop") {
    return checkImageCropItem(effectiveLoc, item, req, reasons) ? { ok: true, effectiveLocator: effectiveLoc } : { ok: false };
  }
  if (effectiveLoc.modality === "video_segment") {
    return checkVideoSegmentItem(effectiveLoc, item, pin, req, reasons) ? { ok: true, effectiveLocator: effectiveLoc } : { ok: false };
  }
  const target = req?.required_locator ?? item.required_target_locator;
  if (target !== undefined && (target.modality !== "text_utf8_span" || effectiveLoc.start_byte > target.start_byte || effectiveLoc.end_byte < target.end_byte)) {
    reasons.push("scope_invalidated:uncovered_observations");
    return { ok: false };
  }
  return { ok: true, effectiveLocator: effectiveLoc };
}

const spanInterval = (span: IssuedSpanEntry, workspaceId?: string): PhysicalByteInterval => ({
  ...(workspaceId === undefined && span.workspace_id === undefined ? {} : { workspace_id: span.workspace_id ?? workspaceId }),
  root_id: span.root_id, source_version: span.source_version, content_digest: span.content_digest,
  start_byte: span.abs_start, end_byte: span.abs_end
});

function collectObsIntervals(obs: GroundedObservation, validLocs: readonly TypedEvidenceLocator[]): readonly PhysicalByteInterval[] {
  const out: PhysicalByteInterval[] = [];
  for (const loc of validLocs) {
    if (loc.modality === "text_utf8_span") {
      out.push({ workspace_id: obs.workspace_id, root_id: obs.root_id, source_version: obs.source_version, content_digest: obs.content_digest, start_byte: loc.start_byte, end_byte: loc.end_byte });
    } else {
      out.push(spanInterval(obs.mention_span, obs.workspace_id));
      obs.supporting_spans.forEach((s) => out.push(spanInterval(s, obs.workspace_id)));
      if (obs.temporal_reading.kind === "interval") out.push(spanInterval(obs.temporal_reading.time_span, obs.workspace_id));
    }
  }
  return out;
}

/** Verifies multimodal delivery fidelity/containment/closure and delegates semantic reduction to `reduceTaskEvidence`. */
export function verifyMultimodalBundleSufficiency(input: VerifyMultimodalBundleInput): MultimodalBundleVerificationResult {
  const bundle = MultimodalEvidenceBundleSchema.parse(input.bundle);
  const { recoverableIds, unrecoverableIds, invalidations, deliveredIntervals } = collectBundleDeliveries(input, bundle);
  const rawReduction = reduceTaskEvidence({
    contract: input.contract,
    observations: input.observations,
    ...(input.equality_edges === undefined ? {} : { equality_edges: input.equality_edges }),
    ...(input.difference_edges === undefined ? {} : { difference_edges: input.difference_edges }),
    ...(input.guard_constraints === undefined ? {} : { guard_constraints: input.guard_constraints }),
    ...(input.scope_certificate === undefined ? {} : { scope_certificate: input.scope_certificate }),
    delivered_intervals: deliveredIntervals,
    ...(input.exposures === undefined ? {} : { exposures: input.exposures }),
    ...(input.directory_entries === undefined ? {} : { directory_entries: input.directory_entries }),
    ...(input.unread_span_count === undefined ? {} : { unread_span_count: input.unread_span_count }),
    ...(input.unopened_clue_count === undefined ? {} : { unopened_clue_count: input.unopened_clue_count }),
    ...(input.meter === undefined ? {} : { meter: input.meter })
  });

  const uniqueInvalidations = [...new Set(invalidations)];
  const mergedAssumptions = [...new Set([...rawReduction.certificate_assumptions, ...uniqueInvalidations])];
  const revoked = uniqueInvalidations.length > 0 && rawReduction.semantic_status === "certified_complete";
  let finalReduction: TaskEvidenceReduction;
  if (revoked) {
    const { singleton_answer: _omitted, ...restBounds } = rawReduction.task_answer_bounds;
    void _omitted;
    finalReduction = { ...rawReduction, semantic_status: "partial_with_bounds", scope_status: "open", task_answer_bounds: { ...restBounds, max: "unbounded" }, certificate_assumptions: mergedAssumptions };
  } else {
    finalReduction = { ...rawReduction, certificate_assumptions: mergedAssumptions };
  }

  return { reduction: finalReduction, recoverable_observation_ids: recoverableIds, unrecoverable_observation_ids: unrecoverableIds, invalidation_reasons: uniqueInvalidations };
}

function collectBundleDeliveries(input: VerifyMultimodalBundleInput, bundle: MultimodalEvidenceBundle) {
  const pinMap = new Map((bundle.pinned_sources ?? []).map((p) => [rootPinKey(p.workspace_id ?? bundle.workspace_id, p.root_id), p]));
  const reqMap = new Map((input.observation_requirements ?? []).map((r) => [r.observation_id, r]));
  const itemsByObs = new Map<string, MultimodalBundleItem[]>();
  const validNonTextRoots = new Set<string>(), failedRoots = new Set<string>();
  const invalidations: string[] = [], recoverableIds: string[] = [], unrecoverableIds: string[] = [];
  const deliveredIntervals: PhysicalByteInterval[] = [];

  for (const item of bundle.items) {
    const itemWs = item.workspace_id ?? bundle.workspace_id;
    const rKey = rootPinKey(itemWs, item.root_id, item.source_version, item.content_digest);
    if (item.observation_ids.length === 0) {
      const checked = verifyItemPhysical(item, bundle.workspace_id, undefined, pinMap.get(rootPinKey(itemWs, item.root_id)), undefined, false, invalidations);
      if (checked.ok && checked.effectiveLocator !== undefined) {
        if (checked.effectiveLocator.modality === "text_utf8_span") {
          deliveredIntervals.push({ workspace_id: itemWs, root_id: item.root_id, source_version: item.source_version, content_digest: item.content_digest, start_byte: checked.effectiveLocator.start_byte, end_byte: checked.effectiveLocator.end_byte });
        } else validNonTextRoots.add(rKey);
      } else failedRoots.add(rKey);
    }
    for (const obsId of item.observation_ids) {
      const bucket = itemsByObs.get(obsId) ?? [];
      bucket.push(item);
      itemsByObs.set(obsId, bucket);
    }
  }

  for (const obs of input.observations) {
    const items = itemsByObs.get(obs.observation_id) ?? [], pin = pinMap.get(rootPinKey(obs.workspace_id, obs.root_id)), req = reqMap.get(obs.observation_id);
    const hasLossless = items.some((it) => it.projection_fidelity === "lossless_exact"), obsReasons: string[] = [], validLocs: TypedEvidenceLocator[] = [];
    const obsRootKey = rootPinKey(obs.workspace_id, obs.root_id, obs.source_version, obs.content_digest);
    for (const item of items) {
      const checked = verifyItemPhysical(item, bundle.workspace_id, obs, pin, req, hasLossless, obsReasons);
      if (checked.ok && checked.effectiveLocator !== undefined) {
        validLocs.push(checked.effectiveLocator);
        if (checked.effectiveLocator.modality !== "text_utf8_span") validNonTextRoots.add(obsRootKey);
      }
    }
    if (validLocs.length > 0) { recoverableIds.push(obs.observation_id); deliveredIntervals.push(...collectObsIntervals(obs, validLocs)); }
    else { unrecoverableIds.push(obs.observation_id); failedRoots.add(obsRootKey); invalidations.push(...(obsReasons.length > 0 ? obsReasons : ["scope_invalidated:uncovered_observations"])); }
  }

  const cleanNonTextRoots = new Set([...validNonTextRoots].filter((k) => !failedRoots.has(k)));
  appendEdgeAndNonTextRootIntervals(input, bundle.workspace_id, recoverableIds, cleanNonTextRoots, deliveredIntervals);
  return { recoverableIds, unrecoverableIds, invalidations, deliveredIntervals };
}

function appendEdgeAndNonTextRootIntervals(
  input: VerifyMultimodalBundleInput, bundleWorkspace: string, recoverableIds: readonly string[],
  cleanNonTextRoots: ReadonlySet<string>, deliveredIntervals: PhysicalByteInterval[]
): void {
  const recoverableSet = new Set(recoverableIds);
  const creditCleanNonTextSpan = (s: IssuedSpanEntry): void => {
    const ws = s.workspace_id ?? bundleWorkspace;
    if (cleanNonTextRoots.has(rootPinKey(ws, s.root_id, s.source_version, s.content_digest))) {
      deliveredIntervals.push(spanInterval(s, ws));
    }
  };
  for (const edge of [...(input.equality_edges ?? []), ...(input.difference_edges ?? [])]) {
    if (recoverableSet.has(edge.left_observation_id) && recoverableSet.has(edge.right_observation_id)) {
      edge.supporting_spans.forEach(creditCleanNonTextSpan);
    }
  }
  for (const gc of input.guard_constraints ?? []) {
    if (gc.provenance.kind === "source_witness") gc.provenance.supporting_spans.forEach(creditCleanNonTextSpan);
  }
  if (input.scope_certificate?.status === "exhausted_under_contract") {
    for (const pin of input.scope_certificate.inventory_pins) {
      const rKey = rootPinKey(pin.workspace_id, pin.root_id, pin.source_version, pin.content_digest);
      if (cleanNonTextRoots.has(rKey) && pin.byte_length > 0) {
        deliveredIntervals.push({ workspace_id: pin.workspace_id, root_id: pin.root_id, source_version: pin.source_version, content_digest: pin.content_digest, start_byte: 0, end_byte: pin.byte_length });
      }
    }
  }
}

/** Verifies Theorem 7(3) out-of-tree exploration safety conditions: depth headroom, budget reservation, and monotone non-interference. */
export function verifyOutOfTreeExplorationSafety(input: OutOfTreeExplorationSafetyInput): OutOfTreeExplorationSafetyResult {
  const parsed = OutOfTreeExplorationSafetyInputSchema.parse(input);
  const violations: ExplorationSafetyViolation[] = [];
  const dim = parsed.budget_B.length;
  if (parsed.backup_tree_depth_d_t > parsed.remaining_horizon_h - 1) {
    violations.push({ code: "exploration_unsafe:depth_headroom_insufficient", detail: `backup_tree_depth_d_t (${parsed.backup_tree_depth_d_t}) must be <= remaining_horizon_h - 1 (${parsed.remaining_horizon_h - 1})` });
  }
  const maxDelta = new Array<number>(dim).fill(0);
  for (const outcome of parsed.exploration_outcomes) {
    for (let j = 0; j < dim; j += 1) maxDelta[j] = Math.max(maxDelta[j]!, outcome.step_cost_delta[j]!);
    checkOutcomeMonotonicity(outcome, dim, violations);
  }
  const reservedTotal = new Array<number>(dim);
  const exceededDims: number[] = [];
  for (let j = 0; j < dim; j += 1) {
    reservedTotal[j] = parsed.spent_W_t[j]! + maxDelta[j]! + parsed.backup_tree_supremum_H_t[j]!;
    if (reservedTotal[j]! > parsed.budget_B[j]!) exceededDims.push(j);
  }
  if (exceededDims.length > 0) {
    violations.push({ code: "exploration_unsafe:budget_reservation_exceeded", detail: `reserved budget exceeds budget_B on dimension(s): ${exceededDims.join(", ")}` });
  }
  return { safe: violations.length === 0, violation_codes: [...new Set(violations.map((v) => v.code))], violations, max_step_cost_delta: maxDelta, reserved_total: reservedTotal };
}

function checkOutcomeMonotonicity(outcome: OutOfTreeExplorationSafetyInput["exploration_outcomes"][number], dim: number, violations: ExplorationSafetyViolation[]): void {
  const push = (code: string, detail: string): void => { violations.push({ code, outcome_id: outcome.outcome_id, detail }); };
  if (!outcome.belief_shrunk_only) push("exploration_unsafe:belief_not_shrunk_only", "post-exploration belief is not a non-empty subset");
  if (!outcome.paid_set_monotone) push("exploration_unsafe:paid_set_not_monotone", "paid material set was not preserved");
  if (!outcome.backup_actions_preserved) push("exploration_unsafe:backup_actions_not_preserved", "backup tree action/outcome structure shrunk");
  if (!outcome.terminal_payloads_preserved) push("exploration_unsafe:terminal_payloads_not_preserved", "backup leaf terminal payload invalidated");
  if (outcome.step_costs_non_increasing === false) push("exploration_unsafe:backup_step_cost_increased", "backup step cost increased after exploration");
  if (outcome.terminal_costs_non_increasing === false) push("exploration_unsafe:terminal_cost_increased", "terminal payload cost increased after exploration");
  for (const nc of outcome.node_checks ?? []) {
    if (!nc.action_still_available || !nc.outcomes_subset_of_prior) push("exploration_unsafe:backup_actions_not_preserved", `node ${nc.node_id} violated action or outcome preservation`);
    for (let j = 0; j < dim; j += 1) if (nc.post_step_cost[j]! > nc.prior_step_cost[j]!) { push("exploration_unsafe:backup_step_cost_increased", `node ${nc.node_id} step cost increased on dim ${j}`); break; }
  }
  for (const lc of outcome.leaf_checks ?? []) {
    if (!lc.payload_still_admissible) push("exploration_unsafe:terminal_payloads_not_preserved", `leaf ${lc.leaf_id} payload became inadmissible`);
    for (let j = 0; j < dim; j += 1) if (lc.post_terminal_cost[j]! > lc.prior_terminal_cost[j]!) { push("exploration_unsafe:terminal_cost_increased", `leaf ${lc.leaf_id} terminal cost increased on dim ${j}`); break; }
  }
}
