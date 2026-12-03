import { performance } from "node:perf_hooks";
import {
  SourceSemanticResourceExhausted,
  SourceSemanticResourceLedger,
  JSON_STRING_CHUNK_UNITS,
  jsonStringChunks,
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
import { fieldContractSha256Chunks } from "../../shared/field-hash.js";
import { RecallEnvelopeFraming } from "../runtime/recall-envelope-framing.js";
import { frameVerifiedReceipt, verificationRefusal, type DeliveryReceiptBody } from "./delivery-receipt-framing.js";
import {
  copyVerifiedUtf8,
  extractOrdinaryWire,
  extractPassageWire,
  isPassageWire,
  matchesUtf8Length,
  type DeliveredByteFragment,
  type ExtractedWireDelivery
} from "./delivery-wire-extraction.js";
import {
  mergePinnedByteRuns, mergeVersionedPhysicalIntervals, observationOperandPins, observationOperandSpans,
  observationSpanMatchesPin, readTargetMatchesObsPin, versionedPinKey, type MergedVersionedIntervalMap
} from "./physical-interval-coverage.js";
import { reduceTaskEvidenceWithGrounding } from "./task-evidence-reducer.js";
import { budgetExhaustedReduction, revokeCertifiedReduction } from "./task-answer-resolution.js";
import {
  findUnopenedMatchingDirectoryClues,
  planTaskObservations,
  type DirectoryClueEntry
} from "./task-gap-operator.js";
import { revalidateObservationDelivery, type NavigationGainProof } from "./task-navigation-settlement.js";

/** Commits a delivered exposure's versioned coordinates and exact UTF-8 text to its receipt. */
export function deliveryExposureDigest(
  exposure: Pick<SourceExposureDescriptor, "workspace_id" | "root_id" | "source_version" | "content_digest" | "start_byte" | "end_byte" | "text">
): string {
  const { workspace_id, root_id, source_version, content_digest, start_byte, end_byte, text } = exposure;
  return fieldContractSha256Chunks(exposureDigestChunks([workspace_id, root_id, source_version, content_digest, start_byte, end_byte, text]));
}

/** A fixed JSON tuple can stream scalar string escapes without materializing
 * its potentially long source text or changing its canonical preimage. */
function* exposureDigestChunks(tuple: readonly (string | number)[]): Generator<string> {
  yield "[";
  for (let offset = 0; offset < tuple.length; offset++) {
    if (offset > 0) yield ",";
    const value = tuple[offset]!;
    if (typeof value === "number") yield JSON.stringify(value);
    else yield* jsonStringChunks(value);
  }
  yield "]";
}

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
  navigation_gain_proof?: NavigationGainProof;
  stage_timings_ms: DeliveryStageTimingsMs;
  resource_vector: Omit<DeliveryResourceVector, "wire_bytes" | "delivered_slot_count" | "interval_union_bytes"> &
    Partial<Pick<DeliveryResourceVector, "wire_bytes" | "delivered_slot_count" | "interval_union_bytes">>;
  encoder_id?: TaskDeliveryReceipt["encoder_id"];
  container_manifest_verified?: boolean;
  meter?: SourceSemanticResourceLedger;
  /** When supplied, measure the attached public envelope on the same allowance as verification. */
  envelope?: Record<string, unknown>;
  /** Selector trials verify the evidence and measure the fixed-width digest fields without issuing a receipt. */
  sizing_only?: boolean;
  /** Intermediate observation checkpoints seal their receipt only if chosen for delivery. */
  defer_seal?: boolean;
}>;

export type VerifiedDecodedDelivery = Readonly<{
  receipt: TaskDeliveryReceipt;
  plan: ReturnType<typeof planTaskObservations>;
  exposures: readonly SourceExposureDescriptor[];
  directory_entries: readonly DirectoryClueEntry[];
  verified_intervals?: MergedVersionedIntervalMap;
  verified_session?: RecallTaskEvidenceContext["session"];
  verification_interruption?: "work" | "memory";
  verification_refusal?: SourceSemanticResourceExhausted;
}>;

/** Reconstructs delivered bytes strictly from decoded wire surfaces, verifies UTF-8 spans, and mints TaskDeliveryReceipt. */
export function verifyDecodedDeliveryEvidence(input: VerifyDecodedDeliveryEvidenceInput): TaskDeliveryReceipt {
  return verifyDecodedDeliveryWithPlan(input).receipt;
}

/** Verifies decoded delivery bytes and returns the resulting TaskDeliveryReceipt together with the observation plan. */
export function verifyDecodedDeliveryWithPlan(input: VerifyDecodedDeliveryEvidenceInput): VerifiedDecodedDelivery {
  const startedAt = performance.now();
  const meter = input.meter ?? new SourceSemanticResourceLedger({ work_units: 65_536, memory_bytes: 16_777_216 });
  const initialSpentWork = meter.spentWork;
  const initialSpentBytes = meter.spentBytes;
  const rawSlotCount = isPassageWire(input.wire) ? input.wire.items.length : input.wire.results.length;
  let extracted = emptyExtractedFallback(input.wire, rawSlotCount);
  const recoverableObs: GroundedObservation[] = [];
  const droppedObsIds: string[] = [];
  let recoverableEq: readonly GroundedEqualityEdge[] = [];
  let recoverableDiff: readonly GroundedDifferenceEdge[] = [];
  let recoverableGuards: readonly GuardConstraint[] = [];
  let effectiveCert = input.task_evidence.scope_certificate;
  let unopenedLabels: string[] = [];
  let intervalUnionBytes = input.resource_vector.interval_union_bytes ?? 0;
  let verifiedIntervals: MergedVersionedIntervalMap | undefined;
  let verifiedSession = input.task_evidence.session;
  let reduction!: TaskEvidenceReduction;
  let plan!: ReturnType<typeof planTaskObservations>;
  const exposureDigests: string[] = [];
  let interruption: VerifiedDecodedDelivery["verification_interruption"];
  let refusal: SourceSemanticResourceExhausted | undefined;
  let wireBytes = input.envelope === undefined ? input.resource_vector.wire_bytes : 0;

  try {
    meter.charge(1 + rawSlotCount, 64 + rawSlotCount * 32, "receipt wire decode");
    extracted = isPassageWire(input.wire)
      ? extractPassageWire(input.wire, input.companion_wire, input.workspace_id, meter, input.companion_projection_options,
        input.task_evidence.observations, input.resource_vector.max_total_tokens)
      : extractOrdinaryWire(input.wire, input.workspace_id, meter, input.companion_projection_options);
    let byPin: ReturnType<typeof indexFragmentsByPin> | undefined = indexFragmentsByPin(extracted.fragments, input.workspace_id, meter);
    partitionObservations(input.task_evidence.observations, byPin, input.workspace_id, meter, recoverableObs, droppedObsIds);
    const obsIdSet = new Set(recoverableObs.map((o) => o.observation_id));
    const eqPart = partitionEdges(input.task_evidence.equality_edges ?? [], obsIdSet, byPin, input.workspace_id, meter);
    const diffPart = partitionEdges(input.task_evidence.difference_edges ?? [], obsIdSet, byPin, input.workspace_id, meter);
    const guardPart = partitionGuards(input.task_evidence.guard_constraints ?? [], byPin, input.workspace_id, meter);
    byPin = undefined;
    meter.bytes += extracted.fragments.length * 48;
    recoverableEq = eqPart.recoverable;
    recoverableDiff = diffPart.recoverable;
    recoverableGuards = guardPart.recoverable;
    const deliveredIntervals: readonly PhysicalByteInterval[] = extracted.fragments;
    const unpinnedPublic = extracted.unpinned_public_passage === true;
    if (input.resource_vector.interval_union_bytes === undefined || !extracted.disclosure_invalid) {
      meter.charge(1 + deliveredIntervals.length, 32, "receipt interval union");
      const intervals = mergeVersionedPhysicalIntervals(deliveredIntervals, input.workspace_id);
      if (!extracted.disclosure_invalid && !unpinnedPublic) verifiedIntervals = intervals;
      if (input.resource_vector.interval_union_bytes === undefined) intervalUnionBytes = computeMergedByteLength(intervals);
    }
    verifiedSession = revalidateObservationDelivery(verifiedSession, input.navigation_gain_proof, verifiedIntervals, obsIdSet, meter);
    const forcedOpen = extracted.disclosure_invalid
      ? { status: "open" as const, reason: extracted.disclosure_error ?? "disclosure_decode_failed" }
      : unpinnedPublic ? { status: "open" as const, reason: "public_passage_without_source_target" } : undefined;
    const hasInvalidation = extracted.disclosure_invalid || droppedObsIds.length > 0 ||
      eqPart.droppedCount > 0 || diffPart.droppedCount > 0 || guardPart.droppedCount > 0 ||
      (unpinnedPublic && input.task_evidence.scope_certificate?.status === "exhausted_under_contract");
    effectiveCert = forcedOpen !== undefined ? forcedOpen : input.task_evidence.scope_certificate;
    const certExposures = input.container_manifest_verified === true && effectiveCert?.status === "exhausted_under_contract"
      ? (() => {
          const inventory = new Set(effectiveCert.inventory_pins.map((pin) => versionedPinKey(pin)));
          return extracted.exposures.filter((exposure) => inventory.has(versionedPinKey(exposure)));
        })()
      : extracted.exposures;
    const beforeReductionBytes = meter.bytes;
    try {
      ({ reduction, plan } = reduceAndPlanWithMeter({
        input, extracted, recoverableObs, recoverableEq, recoverableDiff, recoverableGuards,
        droppedObsIds, droppedEq: eqPart.droppedCount, droppedDiff: diffPart.droppedCount, droppedGuards: guardPart.droppedCount,
        deliveredIntervals, effectiveCert, certExposures, hasInvalidation, unpinnedPublic, meter, verifiedSession
      }));
    } finally {
      // Reduction and planning scratch ends here. Framing prices the structured output copy separately.
      meter.bytes = beforeReductionBytes;
    }
    if (extracted.directory_entries.length > 0) {
      meter.charge(1 + extracted.directory_entries.length, 32, "receipt directory scan");
      const unopened = findUnopenedMatchingDirectoryClues(
        input.task_evidence.contract, extracted.exposures, extracted.directory_entries, input.workspace_id, input.task_evidence.bridge_hints
      );
      unopenedLabels = [...new Set([...unopened.routable.map((r) => r.entry.label), ...unopened.unaddressable.map((u) => u.label)])].sort();
    }
    wireBytes ??= new RecallEnvelopeFraming(meter).measure(input.wire);
    const digestFraming = new RecallEnvelopeFraming(meter);
    for (const exposure of extracted.exposures) {
      if (input.sizing_only === true) {
        meter.charge(1, 8, "trial exposure digest reference");
        exposureDigests.push("0".repeat(64));
        continue;
      }
      const before = digestFraming.measuredBytes;
      const size = digestFraming.measure([exposure.workspace_id, exposure.root_id, exposure.source_version, exposure.content_digest,
        exposure.start_byte, exposure.end_byte, exposure.text]) - before;
      meter.charge(0, 144, "receipt exposure digest row");
      const chunkHandoffWeight = 16 * Math.ceil(size / JSON_STRING_CHUNK_UNITS);
      exposureDigests.push(digestFraming.withMaterialization(size + chunkHandoffWeight, "receipt exposure digest",
        () => deliveryExposureDigest(exposure), 256 + 26 * JSON_STRING_CHUNK_UNITS));
    }
  } catch (err) {
    if (!(err instanceof SourceSemanticResourceExhausted)) throw err;
    refusal = err;
    interruption = err.constraints?.memory === undefined ? "work" : "memory";
    reduction = budgetExhaustedReduction(input.task_evidence.contract, input.task_evidence.observations.length - droppedObsIds.length);
    verifiedSession = revalidateObservationDelivery(verifiedSession, undefined);
    plan = budgetExhaustedPlan(verifiedSession);
    unopenedLabels = [];
    intervalUnionBytes = input.resource_vector.interval_union_bytes ?? 0;
  }

  const verifyMs = Math.max(0, performance.now() - startedAt);
  const { compile_ms, acquire_ms, observe_ms, select_ms, encode_ms, total_ms } = input.stage_timings_ms;
  const totalMs = Math.max(total_ms, compile_ms + acquire_ms + observe_ms + select_ms + encode_ms + verifyMs);
  const receiptBody = buildDeliveryReceiptBody({
    input, extracted, recoverableObs, recoverableEq, recoverableDiff, droppedObsIds,
    unopenedLabels, reduction, effectiveCert, plan, wireBytes, intervalUnionBytes, verifyMs, totalMs, recoverableGuards, exposureDigests,
    verificationWorkUnits: Math.max(0, meter.spentWork - initialSpentWork),
    verificationMemoryBytes: Math.max(0, meter.spentBytes - initialSpentBytes)
  });
  let receipt: TaskDeliveryReceipt | undefined;
  if (interruption === undefined && extracted.within_budget_rows !== undefined) {
    try {
      receipt = frameVerifiedReceipt(receiptBody, input.envelope, meter, input.sizing_only === true || input.defer_seal === true);
    } catch (error) {
      if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
      refusal = error;
      interruption = error.constraints?.memory === undefined ? "work" : "memory";
      verifiedSession = revalidateObservationDelivery(verifiedSession, undefined);
      plan = budgetExhaustedPlan(verifiedSession);
    }
  }
  receipt ??= verificationRefusal(receiptBody,
    input.task_evidence.observations.length - droppedObsIds.length,
    input.resource_vector.work_units_spent + meter.spentWork - initialSpentWork,
    input.resource_vector.memory_bytes_spent + meter.spentBytes - initialSpentBytes);
  return { receipt, plan, exposures: extracted.exposures, directory_entries: extracted.directory_entries,
    ...(interruption === undefined ? {} : { verification_interruption: interruption }),
    ...(refusal === undefined ? {} : { verification_refusal: refusal }),
    ...(verifiedIntervals === undefined ? {} : { verified_intervals: verifiedIntervals }),
    ...(verifiedSession === undefined ? {} : { verified_session: verifiedSession }) };
}

function emptyExtractedFallback(
  wire: VerifyDecodedDeliveryEvidenceInput["wire"],
  rawSlotCount: number
): ExtractedWireDelivery {
  return {
    delivery_id: "delivery_id" in wire && typeof wire.delivery_id === "string" ? wire.delivery_id : "delivery_exhausted",
    encoder_id: isPassageWire(wire) ? "passage_v1" : "ordinary_wire_v1",
    within_budget_rows: undefined,
    delivered_slot_count: rawSlotCount,
    fragments: [],
    exposures: [],
    directory_entries: [],
    unread_spans: [],
    disclosure_invalid: false
  };
}

function budgetExhaustedPlan(session: RecallTaskEvidenceContext["session"]): ReturnType<typeof planTaskObservations> {
  return {
    semantic_status: "partial_with_bounds",
    execution_status: "budget_exhausted",
    execution_stop_reason: "budget_exhausted",
    gaps: [],
    unaddressable_clues: [],
    residual_horizon: {
      remaining_budget: 0,
      remaining_steps: session?.remaining_steps ?? 0,
      settled_action_keys: session?.settled_action_keys ?? [],
      failed_action_keys: session?.failed_action_keys ?? []
    }
  };
}

function reduceAndPlanWithMeter(args: Readonly<{
  input: VerifyDecodedDeliveryEvidenceInput; extracted: ExtractedWireDelivery;
  recoverableObs: readonly GroundedObservation[]; recoverableEq: readonly GroundedEqualityEdge[];
  recoverableDiff: readonly GroundedDifferenceEdge[]; recoverableGuards: readonly GuardConstraint[];
  droppedObsIds: readonly string[]; droppedEq: number; droppedDiff: number; droppedGuards: number;
  deliveredIntervals: readonly PhysicalByteInterval[];
  effectiveCert: RecallTaskEvidenceContext["scope_certificate"]; certExposures: readonly SourceExposureDescriptor[];
  hasInvalidation: boolean; unpinnedPublic: boolean; meter: SourceSemanticResourceLedger;
  verifiedSession?: RecallTaskEvidenceContext["session"];
}>): Readonly<{ reduction: TaskEvidenceReduction; plan: ReturnType<typeof planTaskObservations> }> {
  const {
    input, extracted, recoverableObs, recoverableEq, recoverableDiff, recoverableGuards,
    droppedObsIds, deliveredIntervals, effectiveCert, certExposures, hasInvalidation, unpinnedPublic, meter, verifiedSession
  } = args;
  let { reduction } = reduceTaskEvidenceWithGrounding({
    contract: input.task_evidence.contract,
    observations: recoverableObs,
    equality_edges: recoverableEq,
    difference_edges: recoverableDiff,
    guard_constraints: recoverableGuards,
    ...(effectiveCert === undefined ? {} : { scope_certificate: effectiveCert }),
    delivered_intervals: deliveredIntervals,
    exposures: certExposures,
    directory_entries: extracted.directory_entries,
    unread_span_count: extracted.unread_spans.filter((span) => span.next_offset !== null).length,
    meter
  }, "receipt");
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
    ...(input.task_evidence.bridge_hints === undefined ? {} : { bridge_hints: input.task_evidence.bridge_hints }),
    ...(verifiedSession === undefined ? {} : { session: verifiedSession }),
    meter
  });
  return { reduction, plan };
}

function buildDeliveryReceiptBody(args: Readonly<{
  input: VerifyDecodedDeliveryEvidenceInput; extracted: ExtractedWireDelivery;
  recoverableObs: readonly GroundedObservation[]; recoverableEq: readonly GroundedEqualityEdge[];
  recoverableDiff: readonly GroundedDifferenceEdge[]; recoverableGuards: readonly GuardConstraint[]; droppedObsIds: readonly string[];
  unopenedLabels: readonly string[]; reduction: TaskEvidenceReduction;
  effectiveCert: RecallTaskEvidenceContext["scope_certificate"];
  plan: ReturnType<typeof planTaskObservations>; wireBytes: number | undefined; intervalUnionBytes: number; verifyMs: number; totalMs: number;
  exposureDigests: string[];
  verificationWorkUnits: number; verificationMemoryBytes: number;
}>): DeliveryReceiptBody {
  const {
    input, extracted, recoverableObs, recoverableEq, recoverableDiff, recoverableGuards, droppedObsIds,
    unopenedLabels, reduction, effectiveCert, plan, wireBytes, intervalUnionBytes, verifyMs, totalMs,
    verificationWorkUnits, verificationMemoryBytes, exposureDigests
  } = args;
  return {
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
    within_wire_budget: wireBytes !== undefined && wireBytes <= input.resource_vector.max_encoded_bytes && extracted.within_budget_rows === true,
    exposure_digests: exposureDigests,
    candidate_count: input.candidate_count,
    selected_roots: input.selected_roots,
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
      ...input.resource_vector, wire_bytes: wireBytes ?? 0,
      delivered_slot_count: input.resource_vector.delivered_slot_count ?? extracted.delivered_slot_count,
      interval_union_bytes: intervalUnionBytes,
      work_units_spent: input.resource_vector.work_units_spent + verificationWorkUnits,
      memory_bytes_spent: input.resource_vector.memory_bytes_spent + verificationMemoryBytes
    }
  };
}

function indexFragmentsByPin(
  fragments: readonly DeliveredByteFragment[],
  defaultWorkspaceId: string,
  meter: SourceSemanticResourceLedger
): Map<string, readonly DeliveredByteFragment[]> {
  meter.charge(1 + fragments.length, fragments.length * 48, "receipt fragment index");
  const map = new Map<string, DeliveredByteFragment[]>();
  for (const frag of fragments) {
    const key = versionedPinKey(frag, defaultWorkspaceId);
    const list = map.get(key) ?? []; list.push(frag); map.set(key, list);
  }
  for (const list of map.values()) list.sort((a, b) => a.start_byte - b.start_byte || a.end_byte - b.end_byte);
  return map;
}

function spanMatchesDeliveredBytes(
  span: IssuedSpanEntry,
  byPin: ReadonlyMap<string, readonly DeliveredByteFragment[]>,
  defaultWorkspaceId: string,
  meter: SourceSemanticResourceLedger,
  quote?: string
): boolean {
  const frags = byPin.get(versionedPinKey(span, defaultWorkspaceId));
  if (frags === undefined || span.abs_end <= span.abs_start) return false;
  const size = span.abs_end - span.abs_start;
  const available = meter.bytes;
  try {
    meter.charge(1 + frags.length, size, "receipt span byte recovery");
    if (!matchesUtf8Length(span.text, size, meter)) return false;
    const expected = copyVerifiedUtf8(span.text, size, meter);
    const overlaps = frags.flatMap((frag) => {
      const start_byte = Math.max(span.abs_start, frag.start_byte);
      const end_byte = Math.min(span.abs_end, frag.end_byte);
      if (end_byte <= start_byte) return [];
      const bytes = copyVerifiedUtf8(frag.text, frag.end_byte - frag.start_byte, meter);
      return [{ start_byte, end_byte, bytes: bytes.subarray(start_byte - frag.start_byte, end_byte - frag.start_byte) }];
    });
    const runs = mergePinnedByteRuns(overlaps);
    const run = runs?.[0];
    return runs?.length === 1 && run?.start_byte === span.abs_start && run.end_byte === span.abs_end && run.bytes.equals(expected)
      && (quote === undefined || quote === span.text || (matchesUtf8Length(quote, size, meter) && copyVerifiedUtf8(quote, size, meter).equals(expected)));
  } finally { meter.bytes = available; }
}

function partitionObservations(
  observations: readonly GroundedObservation[],
  byPin: ReadonlyMap<string, readonly DeliveredByteFragment[]>,
  defaultWorkspaceId: string,
  meter: SourceSemanticResourceLedger,
  recoverableObs: GroundedObservation[],
  droppedObsIds: string[]
): void {
  for (const obs of observations) {
    meter.charge(1, 32, "receipt observation partition");
    const ok = readTargetMatchesObsPin(obs.read_target, obs) && observationOperandSpans(obs).every((span) => {
      if (!observationSpanMatchesPin(span, obs)) return false;
      const quote = span === obs.mention_span ? obs.verbatim_text : undefined;
      return spanMatchesDeliveredBytes(span, byPin, obs.workspace_id ?? defaultWorkspaceId, meter, quote);
    });
    if (ok) recoverableObs.push(obs);
    else droppedObsIds.push(obs.observation_id);
  }
}

function partitionEdges<T extends GroundedEqualityEdge | GroundedDifferenceEdge>(
  edges: readonly T[],
  obsIdSet: ReadonlySet<string>,
  byPin: ReadonlyMap<string, readonly DeliveredByteFragment[]>,
  defaultWorkspaceId: string,
  meter: SourceSemanticResourceLedger
): Readonly<{ recoverable: readonly T[]; droppedCount: number }> {
  const recoverable: T[] = [];
  for (const edge of edges) {
    meter.charge(1 + edge.supporting_spans.length, 16, "receipt edge partition");
    if (obsIdSet.has(edge.left_observation_id) && obsIdSet.has(edge.right_observation_id) &&
      edge.supporting_spans.every((s) => spanMatchesDeliveredBytes(s, byPin, defaultWorkspaceId, meter))) {
      recoverable.push(edge);
    }
  }
  return { recoverable, droppedCount: edges.length - recoverable.length };
}

function partitionGuards(
  constraints: readonly GuardConstraint[],
  byPin: ReadonlyMap<string, readonly DeliveredByteFragment[]>,
  defaultWorkspaceId: string,
  meter: SourceSemanticResourceLedger
): Readonly<{ recoverable: readonly GuardConstraint[]; droppedCount: number }> {
  const recoverable: GuardConstraint[] = [];
  for (const gc of constraints) {
    const spans = gc.provenance.kind === "contract_prior" ? [] : gc.provenance.supporting_spans;
    meter.charge(1 + spans.length, 16, "receipt guard partition");
    if (gc.provenance.kind === "contract_prior" || spans.every((s) => spanMatchesDeliveredBytes(s, byPin, defaultWorkspaceId, meter))) {
      recoverable.push(gc);
    }
  }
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

function computeMergedByteLength(intervals: MergedVersionedIntervalMap): number {
  let total = 0;
  for (const ranges of intervals.values()) {
    for (const r of ranges) total += r.end_byte - r.start_byte;
  }
  return total;
}
