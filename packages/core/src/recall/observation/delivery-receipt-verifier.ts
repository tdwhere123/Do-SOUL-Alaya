import { performance } from "node:perf_hooks";
import {
  SourceSemanticResourceExhausted,
  SourceSemanticResourceLedger,
  TaskDeliveryReceiptSchema,
  canonicalJson,
  type DeliveryResourceVector,
  type DeliveryStageTimingsMs,
  type GroundedDifferenceEdge,
  type GroundedEqualityEdge,
  type GroundedObservation,
  type GuardConstraint,
  type IssuedSpanEntry,
  type PackAnytimeBounds,
  type PhysicalByteInterval,
  type ProjectPassageRecallOptions,
  type RecallTaskEvidenceContext,
  type SoulMemorySearchResponseWire,
  type SoulRecallPassageResponse,
  type SourceExposureDescriptor,
  type TaskDeliveryReceipt,
  type TaskEvidenceReduction
} from "@do-soul/alaya-protocol";
import { fieldContractSha256 } from "../../shared/field-hash.js";
import {
  extractOrdinaryWire,
  extractPassageWire,
  isPassageWire,
  type DeliveredByteFragment,
  type ExtractedWireDelivery
} from "./delivery-wire-extraction.js";
import {
  mergePinnedByteRuns, mergeVersionedPhysicalIntervals, observationOperandPins, observationOperandSpans,
  observationSpanMatchesPin, readTargetMatchesObsPin, versionedPinKey
} from "./physical-interval-coverage.js";
import { reduceTaskEvidence } from "./task-evidence-reducer.js";
import { budgetExhaustedReduction, revokeCertifiedReduction } from "./task-answer-resolution.js";
import {
  findUnopenedMatchingDirectoryClues,
  planTaskObservations,
  type DirectoryClueEntry
} from "./task-gap-operator.js";

export type VerifyDecodedDeliveryEvidenceInput = Readonly<{
  wire: SoulMemorySearchResponseWire | SoulRecallPassageResponse;
  companion_wire?: SoulMemorySearchResponseWire;
  companion_projection_options?: ProjectPassageRecallOptions;
  workspace_id: string;
  request_digest: string;
  snapshot_id: string;
  program_kind: string;
  selector_mode: "none" | "produce_only" | "select";
  anytime_bounds?: PackAnytimeBounds;
  candidate_count: number;
  selected_roots: readonly string[];
  task_evidence: RecallTaskEvidenceContext;
  stage_timings_ms: DeliveryStageTimingsMs;
  resource_vector: Omit<DeliveryResourceVector, "wire_bytes" | "delivered_slot_count" | "interval_union_bytes"> &
    Partial<Pick<DeliveryResourceVector, "wire_bytes" | "delivered_slot_count" | "interval_union_bytes">>;
  encoder_id?: TaskDeliveryReceipt["encoder_id"];
  container_manifest_verified?: boolean;
  meter?: SourceSemanticResourceLedger;
}>;

export type VerifiedDecodedDelivery = Readonly<{
  receipt: TaskDeliveryReceipt;
  plan: ReturnType<typeof planTaskObservations>;
  exposures: readonly SourceExposureDescriptor[];
  directory_entries: readonly DirectoryClueEntry[];
}>;

/** Reconstructs delivered bytes strictly from decoded wire surfaces, verifies UTF-8 spans, and mints TaskDeliveryReceipt. */
export function verifyDecodedDeliveryEvidence(input: VerifyDecodedDeliveryEvidenceInput): TaskDeliveryReceipt {
  return verifyDecodedDeliveryWithPlan(input).receipt;
}

/** Verifies decoded delivery bytes and returns the resulting TaskDeliveryReceipt together with the observation plan. */
export function verifyDecodedDeliveryWithPlan(input: VerifyDecodedDeliveryEvidenceInput): VerifiedDecodedDelivery {
  const startedAt = performance.now();
  const extracted = isPassageWire(input.wire)
    ? extractPassageWire(input.wire, input.companion_wire, input.workspace_id, input.companion_projection_options, input.task_evidence.observations)
    : extractOrdinaryWire(input.wire, input.workspace_id);

  const byPin = indexFragmentsByPin(extracted.fragments, input.workspace_id);
  const { recoverableObs, droppedObsIds } = partitionObservations(input.task_evidence.observations, byPin, input.workspace_id);
  const obsIdSet = new Set(recoverableObs.map((o) => o.observation_id));
  const { recoverable: recoverableEq, droppedCount: droppedEq } = partitionEdges(
    input.task_evidence.equality_edges ?? [], obsIdSet, byPin, input.workspace_id
  );
  const { recoverable: recoverableDiff, droppedCount: droppedDiff } = partitionEdges(
    input.task_evidence.difference_edges ?? [], obsIdSet, byPin, input.workspace_id
  );
  const { recoverable: recoverableGuards, droppedCount: droppedGuards } = partitionGuards(
    input.task_evidence.guard_constraints ?? [], byPin, input.workspace_id
  );

  const deliveredIntervals: PhysicalByteInterval[] = extracted.fragments.map((f) => ({
    workspace_id: f.workspace_id, root_id: f.root_id, source_version: f.source_version, content_digest: f.content_digest,
    start_byte: f.start_byte, end_byte: f.end_byte
  }));
  const unpinnedPublic = extracted.unpinned_public_passage === true;
  const forcedOpen = extracted.disclosure_invalid
    ? { status: "open" as const, reason: extracted.disclosure_error ?? "disclosure_decode_failed" }
    : unpinnedPublic ? { status: "open" as const, reason: "public_passage_without_source_target" } : undefined;
  const hasInvalidation = extracted.disclosure_invalid || droppedObsIds.length > 0 ||
    droppedEq > 0 || droppedDiff > 0 || droppedGuards > 0 ||
    (unpinnedPublic && input.task_evidence.scope_certificate?.status === "exhausted_under_contract");

  const effectiveCert = forcedOpen !== undefined ? forcedOpen : input.task_evidence.scope_certificate;
  const certExposures = input.container_manifest_verified === true && effectiveCert?.status === "exhausted_under_contract"
    ? (() => {
        const inventory = new Set(effectiveCert.inventory_pins.map((pin) => versionedPinKey(pin)));
        return extracted.exposures.filter((exposure) => inventory.has(versionedPinKey(exposure)));
      })()
    : extracted.exposures;

  const meter = input.meter ?? new SourceSemanticResourceLedger({ work_units: 65_536, memory_bytes: 16_777_216 });
  const { reduction, plan } = reduceAndPlanWithMeter({
    input, extracted, recoverableObs, recoverableEq, recoverableDiff, recoverableGuards,
    droppedObsIds, droppedEq, droppedDiff, droppedGuards,
    deliveredIntervals, effectiveCert, certExposures, hasInvalidation, unpinnedPublic, meter
  });

  const unopened = findUnopenedMatchingDirectoryClues(input.task_evidence.contract, extracted.exposures, extracted.directory_entries);
  const unopenedLabels = [...new Set([...unopened.routable.map((r) => r.entry.label), ...unopened.unaddressable.map((u) => u.label)])].sort();
  const wireBytes = input.resource_vector.wire_bytes ?? Buffer.byteLength(JSON.stringify(input.wire), "utf8");
  const intervalUnionBytes = input.resource_vector.interval_union_bytes ?? computeMergedByteLength(deliveredIntervals, input.workspace_id);
  const verifyMs = Math.max(0, performance.now() - startedAt);
  const { compile_ms, acquire_ms, observe_ms, select_ms, encode_ms, total_ms } = input.stage_timings_ms;
  const totalMs = Math.max(total_ms, compile_ms + acquire_ms + observe_ms + select_ms + encode_ms + verifyMs);
  const receipt = buildFinalDeliveryReceipt({
    input, extracted, recoverableObs, recoverableEq, recoverableDiff, droppedObsIds,
    unopenedLabels, reduction, effectiveCert, plan, wireBytes, intervalUnionBytes, verifyMs, totalMs, recoverableGuards
  });
  return { receipt, plan, exposures: extracted.exposures, directory_entries: extracted.directory_entries };
}

function reduceAndPlanWithMeter(args: Readonly<{
  input: VerifyDecodedDeliveryEvidenceInput; extracted: ExtractedWireDelivery;
  recoverableObs: readonly GroundedObservation[]; recoverableEq: readonly GroundedEqualityEdge[];
  recoverableDiff: readonly GroundedDifferenceEdge[]; recoverableGuards: readonly GuardConstraint[];
  droppedObsIds: readonly string[]; droppedEq: number; droppedDiff: number; droppedGuards: number;
  deliveredIntervals: readonly PhysicalByteInterval[];
  effectiveCert: RecallTaskEvidenceContext["scope_certificate"]; certExposures: readonly SourceExposureDescriptor[];
  hasInvalidation: boolean; unpinnedPublic: boolean; meter: SourceSemanticResourceLedger;
}>): Readonly<{ reduction: TaskEvidenceReduction; plan: ReturnType<typeof planTaskObservations> }> {
  const {
    input, extracted, recoverableObs, recoverableEq, recoverableDiff, recoverableGuards,
    droppedObsIds, deliveredIntervals, effectiveCert, certExposures, hasInvalidation, unpinnedPublic, meter
  } = args;
  try {
    let reduction = reduceTaskEvidence({
      contract: input.task_evidence.contract,
      observations: recoverableObs,
      equality_edges: recoverableEq,
      difference_edges: recoverableDiff,
      guard_constraints: recoverableGuards,
      ...(effectiveCert === undefined ? {} : { scope_certificate: effectiveCert }),
      delivered_intervals: deliveredIntervals,
      exposures: certExposures,
      directory_entries: extracted.directory_entries,
      unread_span_count: extracted.unread_spans.length,
      meter
    });
    reduction = applyPostDecodeRevocation(
      reduction, input.task_evidence, hasInvalidation, extracted.disclosure_invalid,
      args.droppedEq + args.droppedDiff + args.droppedGuards > 0, droppedObsIds.length > 0, unpinnedPublic
    );
    const plan = planTaskObservations({
      contract: input.task_evidence.contract,
      reduction,
      observations: recoverableObs,
      exposures: extracted.exposures,
      unread_spans: extracted.unread_spans,
      directory_entries: extracted.directory_entries,
      equality_edges: recoverableEq,
      ...(input.task_evidence.session === undefined ? {} : { session: input.task_evidence.session }),
      meter
    });
    return { reduction, plan };
  } catch (error) {
    if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
    const maxInstances = recoverableObs.filter((o) => o.observation_kind === "instance_mention").length;
    return {
      reduction: budgetExhaustedReduction(input.task_evidence.contract, maxInstances),
      plan: {
        semantic_status: "partial_with_bounds",
        execution_status: "budget_exhausted",
        execution_stop_reason: "budget_exhausted",
        gaps: [],
        unaddressable_clues: [],
        residual_horizon: {
          remaining_budget: 0,
          remaining_steps: input.task_evidence.session?.remaining_steps ?? 0,
          settled_action_keys: input.task_evidence.session?.settled_action_keys ?? [],
          failed_action_keys: input.task_evidence.session?.failed_action_keys ?? []
        }
      }
    };
  }
}

function buildFinalDeliveryReceipt(args: Readonly<{
  input: VerifyDecodedDeliveryEvidenceInput; extracted: ExtractedWireDelivery;
  recoverableObs: readonly GroundedObservation[]; recoverableEq: readonly GroundedEqualityEdge[];
  recoverableDiff: readonly GroundedDifferenceEdge[]; recoverableGuards: readonly GuardConstraint[]; droppedObsIds: readonly string[];
  unopenedLabels: readonly string[]; reduction: TaskEvidenceReduction;
  effectiveCert: RecallTaskEvidenceContext["scope_certificate"];
  plan: ReturnType<typeof planTaskObservations>; wireBytes: number; intervalUnionBytes: number; verifyMs: number; totalMs: number;
}>): TaskDeliveryReceipt {
  const { input, extracted, recoverableObs, recoverableEq, recoverableDiff, recoverableGuards, droppedObsIds, unopenedLabels, reduction, effectiveCert, plan, wireBytes, intervalUnionBytes, verifyMs, totalMs } = args;
  const receiptBody = {
    schema_version: 1 as const,
    workspace_id: input.workspace_id,
    request_digest: input.request_digest,
    delivery_id: extracted.delivery_id,
    snapshot_id: input.snapshot_id,
    program_kind: input.program_kind,
    task_contract_version: 1 as const,
    task_revision: input.task_evidence.contract.task_revision,
    observation_producer: input.task_evidence.observation_producer ?? "caller_supplied",
    selector_mode: input.selector_mode,
    encoder_id: input.encoder_id ?? extracted.encoder_id,
    within_wire_budget: wireBytes <= input.resource_vector.max_encoded_bytes && extracted.within_budget_rows,
    exposure_digests: extracted.exposures.map((e) =>
      fieldContractSha256(canonicalJson([e.workspace_id, e.root_id, e.source_version, e.content_digest, e.start_byte, e.end_byte, e.text]))
    ),
    candidate_count: input.candidate_count,
    selected_roots: [...input.selected_roots],
    ...(input.anytime_bounds === undefined ? {} : { anytime_bounds: input.anytime_bounds }),
    recoverable_observation_ids: recoverableObs.map((o) => o.observation_id).sort(),
    ...(input.task_evidence.rejected_observation_proposals === undefined ? {} : {
      rejected_observation_proposals: input.task_evidence.rejected_observation_proposals
    }),
    recoverable_edge_ids: [...recoverableEq.map((e) => e.edge_id), ...recoverableDiff.map((d) => d.edge_id)].sort(),
    dropped_or_stale_observation_ids: [...droppedObsIds].sort(),
    unopened_directory_labels: [...unopenedLabels],
    semantic_status: reduction.semantic_status,
    has_informative_bound: reduction.has_informative_bound,
    execution_status: plan.execution_status,
    execution_stop_reason: plan.execution_stop_reason,
    ...(plan.gaps.length > 0 ? { next_actions: plan.gaps.slice(0, 8) } : {}),
    evidence_synthesis: reduction.evidence_synthesis,
    operand_pins: recoverableObs.map((obs) => ({ observation_id: obs.observation_id, spans: observationOperandPins(obs, input.workspace_id) })),
    edge_pins: [...recoverableEq, ...recoverableDiff]
      .sort((a, b) => a.edge_id.localeCompare(b.edge_id))
      .map((edge) => ({
        edge_id: edge.edge_id,
        left_observation_id: edge.left_observation_id,
        right_observation_id: edge.right_observation_id,
        spans: edge.supporting_spans.map((span) => ({
          workspace_id: span.workspace_id ?? input.workspace_id,
          root_id: span.root_id,
          source_version: span.source_version,
          content_digest: span.content_digest,
          start_byte: span.abs_start,
          end_byte: span.abs_end
        }))
      })),
    guard_conditions: recoverableGuards,
    conditional_on_extraction:
      reduction.certificate_assumptions.includes("conditional_on_extraction:true") ||
      (reduction.scope_status === "open" && recoverableObs.length > 0),
    unresolved_residuals: reduction.operand_gaps,
    observed_count_bounds: reduction.observed_count_bounds,
    task_answer_bounds: reduction.task_answer_bounds,
    scope_status: reduction.scope_status,
    ...(reduction.scope_status === "exhausted_under_contract" && effectiveCert?.status === "exhausted_under_contract"
      ? { scope_inventory_pins: effectiveCert.inventory_pins }
      : {}),
    certificate_assumptions: reduction.certificate_assumptions,
    stage_timings_ms: { ...input.stage_timings_ms, verify_ms: verifyMs, total_ms: totalMs },
    resource_vector: {
      ...input.resource_vector, wire_bytes: wireBytes,
      delivered_slot_count: input.resource_vector.delivered_slot_count ?? extracted.delivered_slot_count,
      interval_union_bytes: intervalUnionBytes
    }
  };
  return TaskDeliveryReceiptSchema.parse({ ...receiptBody, receipt_digest: fieldContractSha256(canonicalJson(receiptBody)) });
}

function indexFragmentsByPin(fragments: readonly DeliveredByteFragment[], defaultWorkspaceId: string): Map<string, readonly DeliveredByteFragment[]> {
  const map = new Map<string, DeliveredByteFragment[]>();
  for (const frag of fragments) {
    const key = versionedPinKey(frag, defaultWorkspaceId);
    const list = map.get(key) ?? []; list.push(frag); map.set(key, list);
  }
  for (const list of map.values()) list.sort((a, b) => a.start_byte - b.start_byte || a.end_byte - b.end_byte);
  return map;
}

function recoverDeliveredSpanBytes(
  span: IssuedSpanEntry,
  byPin: ReadonlyMap<string, readonly DeliveredByteFragment[]>,
  defaultWorkspaceId: string
): Buffer | undefined {
  const frags = byPin.get(versionedPinKey(span, defaultWorkspaceId));
  if (frags === undefined || span.abs_end <= span.abs_start) return undefined;
  const expected = Buffer.from(span.text, "utf8");
  if (expected.length !== span.abs_end - span.abs_start) return undefined;
  const overlaps = frags.flatMap((frag) => {
    const start_byte = Math.max(span.abs_start, frag.start_byte);
    const end_byte = Math.min(span.abs_end, frag.end_byte);
    return end_byte <= start_byte ? [] : [{
      start_byte, end_byte, bytes: frag.bytes.subarray(start_byte - frag.start_byte, end_byte - frag.start_byte)
    }];
  });
  const runs = mergePinnedByteRuns(overlaps);
  const run = runs?.[0];
  return runs?.length === 1 && run?.start_byte === span.abs_start && run.end_byte === span.abs_end && run.bytes.equals(expected)
    ? run.bytes
    : undefined;
}

function spanMatchesDeliveredBytes(
  span: IssuedSpanEntry,
  byPin: ReadonlyMap<string, readonly DeliveredByteFragment[]>,
  defaultWorkspaceId: string
): boolean {
  return recoverDeliveredSpanBytes(span, byPin, defaultWorkspaceId) !== undefined;
}

function partitionObservations(
  observations: readonly GroundedObservation[],
  byPin: ReadonlyMap<string, readonly DeliveredByteFragment[]>,
  defaultWorkspaceId: string
): Readonly<{ recoverableObs: readonly GroundedObservation[]; droppedObsIds: readonly string[] }> {
  const recoverableObs: GroundedObservation[] = [];
  const droppedObsIds: string[] = [];
  for (const obs of observations) {
    const ok = readTargetMatchesObsPin(obs.read_target, obs) && observationOperandSpans(obs).every((span) => {
      if (!observationSpanMatchesPin(span, obs)) return false;
      const bytes = recoverDeliveredSpanBytes(span, byPin, obs.workspace_id ?? defaultWorkspaceId);
      return bytes !== undefined && (span !== obs.mention_span || obs.verbatim_text === undefined || Buffer.from(obs.verbatim_text, "utf8").equals(bytes));
    });
    if (ok) recoverableObs.push(obs);
    else droppedObsIds.push(obs.observation_id);
  }
  return { recoverableObs, droppedObsIds };
}

function partitionEdges<T extends GroundedEqualityEdge | GroundedDifferenceEdge>(
  edges: readonly T[], obsIdSet: ReadonlySet<string>, byPin: ReadonlyMap<string, readonly DeliveredByteFragment[]>, defaultWorkspaceId: string
): Readonly<{ recoverable: readonly T[]; droppedCount: number }> {
  const recoverable = edges.filter((edge) => obsIdSet.has(edge.left_observation_id) && obsIdSet.has(edge.right_observation_id) &&
    edge.supporting_spans.every((s) => spanMatchesDeliveredBytes(s, byPin, defaultWorkspaceId)));
  return { recoverable, droppedCount: edges.length - recoverable.length };
}

function partitionGuards(
  constraints: readonly GuardConstraint[], byPin: ReadonlyMap<string, readonly DeliveredByteFragment[]>, defaultWorkspaceId: string
): Readonly<{ recoverable: readonly GuardConstraint[]; droppedCount: number }> {
  const recoverable = constraints.filter((gc) =>
    gc.provenance.kind === "contract_prior" || gc.provenance.supporting_spans.every((s) => spanMatchesDeliveredBytes(s, byPin, defaultWorkspaceId)));
  return { recoverable, droppedCount: constraints.length - recoverable.length };
}

function applyPostDecodeRevocation(
  reduction: TaskEvidenceReduction, taskEvidence: RecallTaskEvidenceContext, hasInvalidation: boolean,
  disclosureInvalid: boolean, hasDroppedEdgeOrGuard: boolean, hasDroppedObs: boolean, unpinnedPublicPassage: boolean
): TaskEvidenceReduction {
  if (!hasInvalidation) return reduction;
  const extra: string[] = [];
  if (disclosureInvalid) extra.push("scope_invalidated:disclosure_decode_failed");
  if (hasDroppedObs) extra.push("scope_invalidated:dropped_or_stale_observations");
  if (hasDroppedEdgeOrGuard) extra.push("scope_invalidated:dropped_edge_or_guard");
  if (unpinnedPublicPassage && taskEvidence.scope_certificate?.status === "exhausted_under_contract") {
    extra.push("scope_invalidated:unpinned_public_passage");
  }
  return extra.length === 0 ? reduction : revokeCertifiedReduction(reduction, taskEvidence.contract.objective, extra);
}

function computeMergedByteLength(intervals: readonly PhysicalByteInterval[], defaultWorkspaceId: string): number {
  let total = 0;
  for (const ranges of mergeVersionedPhysicalIntervals(intervals, defaultWorkspaceId).values()) {
    for (const r of ranges) total += r.end_byte - r.start_byte;
  }
  return total;
}
