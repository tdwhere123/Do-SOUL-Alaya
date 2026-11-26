import { performance } from "node:perf_hooks";
import {
  TaskDeliveryReceiptSchema,
  canonicalJson,
  decodePageSourceDisclosure,
  indexEntryCacheKey,
  projectPassageRecallResponse,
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
  type SourceDisclosure,
  type SourceExposureDescriptor,
  type TaskDeliveryReceipt,
  type TaskEvidenceReduction
} from "@do-soul/alaya-protocol";
import { fieldContractSha256 } from "../../shared/field-hash.js";
import { mergeVersionedPhysicalIntervals, versionedPinKey } from "./physical-interval-coverage.js";
import { reduceTaskEvidence } from "./task-evidence-reducer.js";
import { hasInformativeTaskAnswerBound } from "./task-answer-resolution.js";
import {
  findUnopenedMatchingDirectoryClues,
  planTaskObservations,
  type DirectoryClueEntry,
  type UnreadSpanHint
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
}>;

type DeliveredByteFragment = Readonly<{
  workspace_id: string;
  root_id: string;
  source_version: string;
  content_digest: string;
  start_byte: number;
  end_byte: number;
  bytes: Buffer;
}>;

type ExtractedWireDelivery = Readonly<{
  encoder_id: TaskDeliveryReceipt["encoder_id"];
  delivery_id: string;
  delivered_slot_count: number;
  within_budget_rows: boolean;
  fragments: readonly DeliveredByteFragment[];
  exposures: readonly SourceExposureDescriptor[];
  unread_spans: readonly UnreadSpanHint[];
  directory_entries: readonly DirectoryClueEntry[];
  disclosure_invalid: boolean;
  disclosure_error?: string;
}>;

/** Reconstructs delivered bytes strictly from decoded wire surfaces, verifies UTF-8 spans, and mints TaskDeliveryReceipt. */
export function verifyDecodedDeliveryEvidence(input: VerifyDecodedDeliveryEvidenceInput): TaskDeliveryReceipt {
  const startedAt = performance.now();
  const extracted = isPassageWire(input.wire)
    ? extractPassageWire(input.wire, input.companion_wire, input.workspace_id, input.companion_projection_options)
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
    workspace_id: f.workspace_id,
    root_id: f.root_id,
    source_version: f.source_version,
    content_digest: f.content_digest,
    start_byte: f.start_byte,
    end_byte: f.end_byte
  }));
  const hasInvalidation = extracted.disclosure_invalid || droppedObsIds.length > 0 ||
    droppedEq > 0 || droppedDiff > 0 || droppedGuards > 0;

  let reduction = reduceTaskEvidence({
    contract: input.task_evidence.contract,
    observations: recoverableObs,
    equality_edges: recoverableEq,
    difference_edges: recoverableDiff,
    guard_constraints: recoverableGuards,
    ...(extracted.disclosure_invalid
      ? { scope_certificate: { status: "open", reason: extracted.disclosure_error ?? "disclosure_decode_failed" } }
      : input.task_evidence.scope_certificate === undefined ? {} : { scope_certificate: input.task_evidence.scope_certificate }),
    delivered_intervals: deliveredIntervals,
    exposures: extracted.exposures,
    directory_entries: extracted.directory_entries,
    unread_span_count: extracted.unread_spans.length
  });
  reduction = applyPostDecodeRevocation(reduction, input.task_evidence, hasInvalidation, extracted.disclosure_invalid,
    droppedEq + droppedDiff + droppedGuards > 0, droppedObsIds.length > 0);

  const plan = planTaskObservations({
    contract: input.task_evidence.contract,
    reduction,
    observations: recoverableObs,
    exposures: extracted.exposures,
    unread_spans: extracted.unread_spans,
    directory_entries: extracted.directory_entries,
    ...(input.task_evidence.session === undefined ? {} : { session: input.task_evidence.session })
  });

  const unopened = findUnopenedMatchingDirectoryClues(input.task_evidence.contract, extracted.exposures, extracted.directory_entries);
  const unopenedLabels = [...new Set([...unopened.routable.map((r) => r.entry.label), ...unopened.unaddressable.map((u) => u.label)])].sort();
  const wireBytes = input.resource_vector.wire_bytes ?? Buffer.byteLength(JSON.stringify(input.wire), "utf8");
  const intervalUnionBytes = input.resource_vector.interval_union_bytes ?? computeMergedByteLength(deliveredIntervals, input.workspace_id);
  const verifyMs = Math.max(0, performance.now() - startedAt);
  const totalMs = Math.max(input.stage_timings_ms.total_ms, input.stage_timings_ms.compile_ms +
    input.stage_timings_ms.acquire_ms + input.stage_timings_ms.observe_ms +
    input.stage_timings_ms.select_ms + input.stage_timings_ms.encode_ms + verifyMs);
  return buildFinalDeliveryReceipt({
    input, extracted, recoverableObs, recoverableEq, recoverableDiff, droppedObsIds,
    unopenedLabels, reduction, plan, wireBytes, intervalUnionBytes, verifyMs, totalMs
  });
}

function buildFinalDeliveryReceipt(args: Readonly<{
  input: VerifyDecodedDeliveryEvidenceInput;
  extracted: ExtractedWireDelivery;
  recoverableObs: readonly GroundedObservation[];
  recoverableEq: readonly GroundedEqualityEdge[];
  recoverableDiff: readonly GroundedDifferenceEdge[];
  droppedObsIds: readonly string[];
  unopenedLabels: readonly string[];
  reduction: TaskEvidenceReduction;
  plan: ReturnType<typeof planTaskObservations>;
  wireBytes: number;
  intervalUnionBytes: number;
  verifyMs: number;
  totalMs: number;
}>): TaskDeliveryReceipt {
  const { input, extracted, recoverableObs, recoverableEq, recoverableDiff, droppedObsIds, unopenedLabels, reduction, plan, wireBytes, intervalUnionBytes, verifyMs, totalMs } = args;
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
    recoverable_edge_ids: [...recoverableEq.map((e) => e.edge_id), ...recoverableDiff.map((d) => d.edge_id)].sort(),
    dropped_or_stale_observation_ids: [...droppedObsIds].sort(),
    unopened_directory_labels: [...unopenedLabels],
    semantic_status: reduction.semantic_status,
    has_informative_bound: reduction.has_informative_bound,
    execution_status: plan.execution_status,
    observed_count_bounds: reduction.observed_count_bounds,
    task_answer_bounds: reduction.task_answer_bounds,
    scope_status: reduction.scope_status,
    certificate_assumptions: reduction.certificate_assumptions,
    stage_timings_ms: { ...input.stage_timings_ms, verify_ms: verifyMs, total_ms: totalMs },
    resource_vector: {
      ...input.resource_vector,
      wire_bytes: wireBytes,
      delivered_slot_count: input.resource_vector.delivered_slot_count ?? extracted.delivered_slot_count,
      interval_union_bytes: intervalUnionBytes
    }
  };
  return TaskDeliveryReceiptSchema.parse({
    ...receiptBody,
    receipt_digest: fieldContractSha256(canonicalJson(receiptBody))
  });
}

function isPassageWire(wire: SoulMemorySearchResponseWire | SoulRecallPassageResponse): wire is SoulRecallPassageResponse {
  return "response_view" in wire && wire.response_view === "passage";
}

function extractOrdinaryWire(wire: SoulMemorySearchResponseWire, workspaceId: string): ExtractedWireDelivery {
  const deltaAllowed = wire.index === undefined || wire.index.representation.disclosure_codec === "page_delta";
  const fragments: DeliveredByteFragment[] = [];
  const exposures: SourceExposureDescriptor[] = [];
  const unreadSpans: UnreadSpanHint[] = [];
  let anchor: SourceDisclosure | undefined;
  let disclosureInvalid = false;
  let disclosureError: string | undefined;
  let totalRowTokens = 0;
  let maxRowTokens = Infinity;

  for (let i = 0; i < wire.results.length; i += 1) {
    const row = wire.results[i]!;
    totalRowTokens += row.budget_state.token_estimate;
    maxRowTokens = Math.min(maxRowTokens, row.budget_state.max_total_tokens);
    if (row.source_disclosure !== undefined) {
      if (!deltaAllowed && !Array.isArray(row.source_disclosure)) {
        disclosureInvalid = true;
        disclosureError = "page_delta_without_codec";
        continue;
      }
      try {
        const decoded = decodePageSourceDisclosure(row.source_disclosure, anchor);
        anchor ??= decoded;
      } catch (err) {
        disclosureInvalid = true;
        disclosureError = err instanceof Error ? err.message : "disclosure_decode_failed";
        continue;
      }
    } else if (row.target.kind === "source_evidence") {
      disclosureInvalid = true;
      disclosureError = "missing_source_disclosure";
      continue;
    }
    if (row.target.kind !== "source_evidence") continue;
    const label = `R${String(i + 1).padStart(2, "0")}`;
    const span = row.target.span;
    if (row.payload_available !== true || span === undefined) {
      unreadSpans.push({ workspace_id: row.target.workspace_id, root_id: row.target.root_id, source_version: row.target.source_version, content_digest: row.target.content_digest, next_offset: 0, label, delivery_id: wire.delivery_id });
      continue;
    }
    const bytes = Buffer.from(row.content_preview, "utf8");
    if (span.content_end <= span.content_start || bytes.length !== span.content_end - span.content_start) {
      if (span.content_end > span.content_start) { disclosureInvalid = true; disclosureError = "span_byte_length_mismatch"; }
      continue;
    }
    fragments.push({ workspace_id: row.target.workspace_id, root_id: row.target.root_id, source_version: row.target.source_version, content_digest: row.target.content_digest, start_byte: span.content_start, end_byte: span.content_end, bytes });
    exposures.push({ workspace_id: row.target.workspace_id, root_id: row.target.root_id, source_version: row.target.source_version, content_digest: row.target.content_digest, start_byte: span.content_start, end_byte: span.content_end, text: row.content_preview, delivery_slot: { delivery_id: wire.delivery_id, label } });
    if (!span.content_complete || span.content_start > 0) {
      unreadSpans.push({ workspace_id: row.target.workspace_id, root_id: row.target.root_id, source_version: row.target.source_version, content_digest: row.target.content_digest, next_offset: !span.content_complete ? span.content_end : 0, label, delivery_id: wire.delivery_id });
    }
  }
  const directoryEntries: DirectoryClueEntry[] = (wire.member_index ?? []).map((line) => ({ label: line.label, line: line.line, delivery_id: wire.delivery_id, workspace_id: workspaceId }));
  const withinBudgetRows = wire.results.every((r) => r.budget_state.within_budget) && (wire.results.length === 0 || totalRowTokens <= maxRowTokens);
  return {
    encoder_id: deltaAllowed && wire.index?.representation.disclosure_codec === "page_delta" ? "ordinary_page_delta_v2" : "ordinary_wire_v1",
    delivery_id: wire.delivery_id, delivered_slot_count: wire.results.length, within_budget_rows: withinBudgetRows,
    fragments, exposures, unread_spans: unreadSpans, directory_entries: directoryEntries, disclosure_invalid: disclosureInvalid,
    ...(disclosureError === undefined ? {} : { disclosure_error: disclosureError })
  };
}

function verifyCompanionWireForPassage(
  passage: SoulRecallPassageResponse,
  companionWire: SoulMemorySearchResponseWire,
  workspaceId: string,
  companionProjectionOptions?: ProjectPassageRecallOptions
): Readonly<{ ok: boolean; withinBudget: boolean; companion: ExtractedWireDelivery }> {
  const companion = extractOrdinaryWire(companionWire, workspaceId);
  if (companionWire.delivery_id !== passage.delivery_id || companion.disclosure_invalid ||
    companionWire.results.length !== passage.items.length) {
    return { ok: false, withinBudget: false, companion };
  }
  if (companionProjectionOptions?.enrichmentByEntryKey !== undefined) {
    const validEntryKeys = new Set((companionWire.index?.entries ?? []).map((entry) => indexEntryCacheKey(entry)));
    for (const [entryKey, enrichment] of Object.entries(companionProjectionOptions.enrichmentByEntryKey)) {
      const extras = enrichment.extra_fragments;
      if (extras === undefined || extras.length === 0) continue;
      if (!validEntryKeys.has(entryKey)) return { ok: false, withinBudget: false, companion };
      for (const ef of extras) {
        if (ef.end_byte <= ef.start_byte || Buffer.byteLength(ef.text, "utf8") !== ef.end_byte - ef.start_byte) {
          return { ok: false, withinBudget: false, companion };
        }
      }
    }
  }
  try {
    const expectedPassage = projectPassageRecallResponse(companionWire, companionProjectionOptions);
    if (canonicalJson(expectedPassage) !== canonicalJson(passage)) {
      return { ok: false, withinBudget: false, companion };
    }
  } catch {
    return { ok: false, withinBudget: false, companion };
  }
  return { ok: true, withinBudget: companion.within_budget_rows, companion };
}

function extractPassageWire(
  passage: SoulRecallPassageResponse,
  companionWire: SoulMemorySearchResponseWire | undefined,
  workspaceId: string,
  companionProjectionOptions?: ProjectPassageRecallOptions
): ExtractedWireDelivery {
  const directoryEntries: DirectoryClueEntry[] = (passage.directory ?? []).map((dir) => ({
    label: dir.label, line: dir.line, delivery_id: passage.delivery_id, workspace_id: workspaceId,
    ...(dir.attribution?.opening_quote === undefined ? {} : { opening_quote: dir.attribution.opening_quote })
  }));
  const compCheck = companionWire === undefined
    ? undefined
    : verifyCompanionWireForPassage(passage, companionWire, workspaceId, companionProjectionOptions);
  if (compCheck !== undefined && !compCheck.ok) {
    return {
      encoder_id: "passage_v1", delivery_id: passage.delivery_id, delivered_slot_count: passage.items.length,
      within_budget_rows: false, fragments: [], exposures: [], unread_spans: [], directory_entries: directoryEntries,
      disclosure_invalid: true, disclosure_error: "companion_wire_mismatch"
    };
  }
  const fragments: DeliveredByteFragment[] = [];
  const exposures: SourceExposureDescriptor[] = [];
  const unreadSpans: UnreadSpanHint[] = [];
  let disclosureInvalid = false;
  let disclosureError: string | undefined;
  for (let i = 0; i < passage.items.length; i += 1) {
    const item = passage.items[i]!;
    if (item.kind !== "source_passage") continue;
    const compTarget = companionWire?.results[(item.rank ?? i + 1) - 1]?.target;
    const pin = item.source_target !== undefined
      ? { workspace_id: compTarget?.kind === "source_evidence" ? compTarget.workspace_id : workspaceId,
          root_id: item.source_target.root_id, source_version: item.source_target.source_version, content_digest: item.source_target.content_digest }
      : compTarget?.kind === "source_evidence"
        ? { workspace_id: compTarget.workspace_id, root_id: compTarget.root_id, source_version: compTarget.source_version, content_digest: compTarget.content_digest }
        : undefined;
    if (pin === undefined) { disclosureInvalid = true; disclosureError = "passage_source_pin_unbound"; continue; }
    if (item.payload_available) {
      for (const frag of item.fragments) {
        const bytes = Buffer.from(frag.text, "utf8");
        if (frag.end_byte <= frag.start_byte || bytes.length !== frag.end_byte - frag.start_byte) {
          disclosureInvalid = true; disclosureError = "passage_fragment_byte_mismatch"; continue;
        }
        fragments.push({ ...pin, start_byte: frag.start_byte, end_byte: frag.end_byte, bytes });
        exposures.push({ ...pin, start_byte: frag.start_byte, end_byte: frag.end_byte, text: frag.text,
          ...(item.label === undefined ? {} : { delivery_slot: { delivery_id: passage.delivery_id, label: item.label } }) });
      }
    }
    const cov = item.coverage;
    if (!item.payload_available || item.open_at !== undefined || cov.more_before === true ||
      cov.more_after === true || cov.more_before === "unknown" || cov.more_after === "unknown") {
      unreadSpans.push({ ...pin, next_offset: item.open_at ?? cov.next_offset ?? 0,
        ...(item.label === undefined ? {} : { label: item.label }), delivery_id: passage.delivery_id });
    }
  }
  return {
    encoder_id: "passage_v1", delivery_id: passage.delivery_id, delivered_slot_count: passage.items.length,
    within_budget_rows: compCheck?.withinBudget ?? true, fragments, exposures, unread_spans: unreadSpans,
    directory_entries: directoryEntries, disclosure_invalid: disclosureInvalid,
    ...(disclosureError === undefined ? {} : { disclosure_error: disclosureError })
  };
}

function indexFragmentsByPin(
  fragments: readonly DeliveredByteFragment[],
  defaultWorkspaceId: string
): Map<string, readonly DeliveredByteFragment[]> {
  const map = new Map<string, DeliveredByteFragment[]>();
  for (const frag of fragments) {
    const key = versionedPinKey(frag, defaultWorkspaceId);
    const list = map.get(key) ?? [];
    list.push(frag);
    map.set(key, list);
  }
  for (const list of map.values()) list.sort((a, b) => a.start_byte - b.start_byte || a.end_byte - b.end_byte);
  return map;
}

function spanMatchesDeliveredBytes(
  span: IssuedSpanEntry,
  byPin: ReadonlyMap<string, readonly DeliveredByteFragment[]>,
  defaultWorkspaceId: string
): boolean {
  const frags = byPin.get(versionedPinKey(span, defaultWorkspaceId));
  if (frags === undefined || span.abs_end <= span.abs_start) return false;
  const expected = Buffer.from(span.text, "utf8");
  if (expected.length !== span.abs_end - span.abs_start) return false;
  const target = Buffer.alloc(expected.length);
  const filled = new Uint8Array(expected.length);
  for (const frag of frags) {
    const ovStart = Math.max(span.abs_start, frag.start_byte);
    const ovEnd = Math.min(span.abs_end, frag.end_byte);
    if (ovEnd <= ovStart) continue;
    for (let pos = ovStart; pos < ovEnd; pos += 1) {
      const byteVal = frag.bytes[pos - frag.start_byte]!;
      const rel = pos - span.abs_start;
      if (filled[rel] === 1 && target[rel] !== byteVal) return false;
      target[rel] = byteVal;
      filled[rel] = 1;
    }
  }
  for (let i = 0; i < filled.length; i += 1) if (filled[i] !== 1) return false;
  return target.equals(expected);
}

function partitionObservations(
  observations: readonly GroundedObservation[],
  byPin: ReadonlyMap<string, readonly DeliveredByteFragment[]>,
  defaultWorkspaceId: string
): Readonly<{ recoverableObs: readonly GroundedObservation[]; droppedObsIds: readonly string[] }> {
  const recoverableObs: GroundedObservation[] = [];
  const droppedObsIds: string[] = [];
  for (const obs of observations) {
    const checkSpan = (s: IssuedSpanEntry): boolean =>
      s.root_id === obs.root_id && s.source_version === obs.source_version && s.content_digest === obs.content_digest &&
      (s.workspace_id === undefined || s.workspace_id === obs.workspace_id) &&
      spanMatchesDeliveredBytes(s, byPin, obs.workspace_id ?? defaultWorkspaceId);
    const ok = checkSpan(obs.mention_span) && obs.supporting_spans.every(checkSpan) &&
      (obs.temporal_reading.kind !== "interval" || checkSpan(obs.temporal_reading.time_span));
    if (ok) recoverableObs.push(obs);
    else droppedObsIds.push(obs.observation_id);
  }
  return { recoverableObs, droppedObsIds };
}

function partitionEdges<T extends GroundedEqualityEdge | GroundedDifferenceEdge>(
  edges: readonly T[], obsIdSet: ReadonlySet<string>, byPin: ReadonlyMap<string, readonly DeliveredByteFragment[]>, defaultWorkspaceId: string
): Readonly<{ recoverable: readonly T[]; droppedCount: number }> {
  const recoverable: T[] = [];
  let droppedCount = 0;
  for (const edge of edges) {
    if (obsIdSet.has(edge.left_observation_id) && obsIdSet.has(edge.right_observation_id) &&
      edge.supporting_spans.every((s) => spanMatchesDeliveredBytes(s, byPin, defaultWorkspaceId))) recoverable.push(edge);
    else droppedCount += 1;
  }
  return { recoverable, droppedCount };
}

function partitionGuards(
  constraints: readonly GuardConstraint[], byPin: ReadonlyMap<string, readonly DeliveredByteFragment[]>, defaultWorkspaceId: string
): Readonly<{ recoverable: readonly GuardConstraint[]; droppedCount: number }> {
  const recoverable: GuardConstraint[] = [];
  let droppedCount = 0;
  for (const gc of constraints) {
    if (gc.provenance.kind === "contract_prior" || gc.provenance.supporting_spans.every((s) => spanMatchesDeliveredBytes(s, byPin, defaultWorkspaceId))) {
      recoverable.push(gc);
    } else droppedCount += 1;
  }
  return { recoverable, droppedCount };
}

function applyPostDecodeRevocation(
  reduction: TaskEvidenceReduction, taskEvidence: RecallTaskEvidenceContext, hasInvalidation: boolean,
  disclosureInvalid: boolean, hasDroppedEdgeOrGuard: boolean, hasDroppedObs: boolean
): TaskEvidenceReduction {
  if (!hasInvalidation) return reduction;
  const assumptions = [...reduction.certificate_assumptions];
  if (disclosureInvalid && !assumptions.includes("scope_invalidated:disclosure_decode_failed")) assumptions.push("scope_invalidated:disclosure_decode_failed");
  if (hasDroppedObs && !assumptions.includes("scope_invalidated:dropped_or_stale_observations")) assumptions.push("scope_invalidated:dropped_or_stale_observations");
  if (hasDroppedEdgeOrGuard && !assumptions.includes("scope_invalidated:dropped_edge_or_guard")) assumptions.push("scope_invalidated:dropped_edge_or_guard");
  if (reduction.semantic_status !== "certified_complete") return { ...reduction, scope_status: "open", certificate_assumptions: assumptions };
  const { singleton_answer: _singleton, ...restBounds } = reduction.task_answer_bounds;
  const bounds = { ...restBounds, max: taskEvidence.contract.objective.kind === "at_least_k" ? restBounds.max : "unbounded" as const };
  return {
    ...reduction,
    semantic_status: "partial_with_bounds",
    scope_status: "open",
    task_answer_bounds: bounds,
    has_informative_bound: hasInformativeTaskAnswerBound(taskEvidence.contract.objective, "partial_with_bounds", bounds),
    certificate_assumptions: assumptions
  };
}

function computeMergedByteLength(intervals: readonly PhysicalByteInterval[], defaultWorkspaceId: string): number {
  let total = 0;
  for (const ranges of mergeVersionedPhysicalIntervals(intervals, defaultWorkspaceId).values()) {
    for (const r of ranges) total += r.end_byte - r.start_byte;
  }
  return total;
}
