import {
  CONDITIONAL_FIELD_SCHEMA_VERSION, ORDINARY_NATIVE_FIELD_RESULT_VERSION, SourceSemanticResourceExhausted,
  indexEntryCacheKey, sourceIndexEntry, sourceRecallTarget, type Continuation, type FieldValue,
  type InformationIndex, type PackCandidatePassage, type QueryInterpretation, type SoulMemorySearchResponseWire, type SourceSemanticResourceLedger
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import { sourceFactKey } from "../conditional-field/engine/binding-environment.js";
import type { FieldEngineState } from "../conditional-field/engine/field-engine.js";
import { interpretationIdentity } from "../conditional-field/query/compile-query.js";
import { verifyDecodedDeliveryWithPlan } from "../observation/delivery-receipt-verifier.js";
import { computeVersionedIntervalUnionBytes } from "../observation/interval-union-pack-selector.js";
import { versionedPinKey } from "../observation/physical-interval-coverage.js";
import { collectCandidateObligationIds, initializeTaskObservationSession } from "../observation/task-observation-loop.js";
import { preparedDeliveryId } from "./index-continuation.js";
import { sourceMetadataFrom } from "./index-payload.js";
import { RecallEnvelopeFraming, withRecallScratch } from "./recall-envelope-framing.js";
import { projectCompactRecallWithinAllowance, projectRecallPassageWithinAllowance } from "./recall-final-projection.js";
import { encodeIndexResults, encodeRecallPageResponse, frameEncodedIndex } from "./recall-page-encoding.js";
import { deliveryBudgetOf } from "./recall-page-fit.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import type { RequestCostLedger } from "./request-cost-ledger.js";
import { createRecallVerificationMeter, withRecallVerificationMeter } from "./task-evidence-loop-verify.js";
import { slotWindowKey, taskWitnessRanges, witnessSlotVariants } from "./task-witness-windows.js";

type CandidatePayloadInfo = Readonly<{
  candidate: PackCandidatePassage;
  value: FieldValue;
  preview: string;
  start_byte: number;
  end_byte: number;
  retained_extent: "body" | "excerpt" | "gist";
  content_complete: boolean;
  original_complete: boolean;
  usable_coverage: boolean;
  witness_window?: boolean;
  metadata?: RecallSourceMetadata;
}>;

export function candidatePayloadBytes(info: Pick<CandidatePayloadInfo, "preview" | "metadata">): number {
  return Buffer.byteLength(info.preview, "utf8")
    + (info.metadata === undefined ? 0 : Buffer.byteLength(JSON.stringify(info.metadata), "utf8")) + 128;
}

export function buildCandidateInfos(
  allValues: readonly FieldValue[],
  state: FieldEngineState,
  input: ConditionalFieldRecallRequest,
  meter: SourceSemanticResourceLedger,
  cost: RequestCostLedger
): Readonly<{ infos: CandidatePayloadInfo[]; remainingCandidateBytes: number }> {
  const budget = deliveryBudgetOf(input);
  const task = input.task_evidence!;
  const { pins, operands } = taskWitnessRanges(task, input.workspace_id);
  const referencedRootIds = new Set([...pins.values(), ...(task.contract.declared_scope.authorized_inventory_pins ?? [])].map((pin) => pin.root_id));
  const maxRankedCandidates = Math.min(64, Math.max(48, input.budget.page_budget * 2));
  const infos: CandidatePayloadInfo[] = [];
  let remainingCandidateBytes = Math.max(0, meter.bytes - allValues.length * 8);
  let acceptingSourceRank = 0;
  let accessPos = 0;
  for (const value of allValues) {
    if (!value.accepting || value.state.target.kind !== "source_evidence") continue;
    const t = value.state.target;
    const rank = acceptingSourceRank;
    acceptingSourceRank += 1;
    if (rank >= maxRankedCandidates && !referencedRootIds.has(t.root_id)) continue;
    const candidateId = `cand-${accessPos}`;
    const range = input.readers.sourceRootPayloadRange?.(t);
    const facts = state.source_facts?.get(sourceFactKey(t));
    const reuseFacts = facts?.content !== undefined && range === undefined;
    let preview = facts?.content ?? "";
    let startByte = range?.start_byte ?? (reuseFacts ? (facts.content_start ?? 0) : 0);
    let contentComplete = reuseFacts ? (facts.content_complete ?? true) : true;
    let originalComplete = reuseFacts ? (facts.original_complete ?? true) : true;
    let retainedExtent: "body" | "excerpt" | "gist" = reuseFacts ? (facts.retained_extent ?? "body") : "body";
    let candMeta = facts === undefined ? undefined : sourceMetadataFrom(facts, input.as_of, t.root_kind);
    let calledSourceRoot = false;
    let sourceRootUsablePage = false;

    if (input.readers.sourceRoot !== undefined && !reuseFacts) {
      if (remainingCandidateBytes <= 128) break;
      calledSourceRoot = true;
      try {
        const isReferenced = referencedRootIds.has(t.root_id);
        const rawByteLimit = range !== undefined
          ? Math.max(1, range.end_byte - range.start_byte)
          : Math.min(isReferenced ? 16_384 : 8_192, budget.max_total_tokens, budget.max_encoded_bytes);
        const byteLimit = Math.min(rawByteLimit, remainingCandidateBytes - 128);
        const page = input.readers.sourceRoot({
          purpose: "payload", workspaceId: input.workspace_id, rootKind: t.root_kind, rootId: t.root_id,
          revision: t.source_version, digest: t.content_digest, evidenceObjectId: t.evidence_object_id,
          offset: startByte, byteLimit, nativeByteLimit: remainingCandidateBytes - 128, workLimit: meter.work
        });
        const work = Math.max(1, page.nativeWork ?? page.rowsRead);
        cost.add("payload", { native_visits: work, native_rows: page.rowsRead, native_bytes: page.bytesRead });
        meter.charge(work, 0, "task-evidence candidate read");
        if (!page.unavailable && page.row?.content !== undefined && page.row.workspace_id === t.workspace_id
          && page.row.root_id === t.root_id && page.row.revision === t.source_version && page.row.digest === t.content_digest) {
          preview = page.row.content;
          startByte = page.row.content_start ?? startByte;
          contentComplete = page.resourceLimited !== true && page.row.content_complete !== false;
          originalComplete = page.row.original_complete ?? true;
          retainedExtent = page.row.retained_extent === "excerpt" || page.row.retained_extent === "gist" ? page.row.retained_extent : "body";
          candMeta = { ...candMeta, ...sourceMetadataFrom(page.row, input.as_of, t.root_kind) };
          sourceRootUsablePage = page.resourceLimited !== true && page.row !== null;
        }
      } catch (err) {
        if (!(err instanceof SourceSemanticResourceExhausted)) throw err;
        break;
      }
    }
    const infoBytes = candidatePayloadBytes({ preview, ...(candMeta === undefined ? {} : { metadata: candMeta }) });
    if (infoBytes > remainingCandidateBytes) {
      if (remainingCandidateBytes <= 128) break;
      continue;
    }
    remainingCandidateBytes -= infoBytes;
    const endByte = startByte + Buffer.byteLength(preview, "utf8");
    const usableCoverage = reuseFacts
      ? endByte > startByte
      : (calledSourceRoot ? (sourceRootUsablePage && endByte > startByte) : false);
    const intervals = [{ workspace_id: t.workspace_id, root_id: t.root_id, source_version: t.source_version, content_digest: t.content_digest, start_byte: startByte, end_byte: endByte }];
    const obligationIds = collectCandidateObligationIds({
      intervals, workspaceId: input.workspace_id, taskEvidence: task
    });
    const info: CandidatePayloadInfo = {
      candidate: {
        candidate_id: candidateId, root_id: t.root_id, source_version: t.source_version, content_digest: t.content_digest,
        intervals, unlocked_component_ids: [], obligation_ids: obligationIds, access_position: rank * 2
      },
      value, preview, start_byte: startByte, end_byte: endByte, retained_extent: retainedExtent,
      content_complete: contentComplete, original_complete: originalComplete, usable_coverage: usableCoverage,
      ...(candMeta === undefined ? {} : { metadata: candMeta })
    };
    infos.push(info);
    const required = operands.get(versionedPinKey(t));
    if (usableCoverage && required !== undefined) {
      const witnessBase = { ...info, entry: sourceIndexEntry({ ...t, association_milligrades: value.milligrades ?? 1000 }) };
      const seen = new Set([slotWindowKey(witnessBase, false)]);
      for (const window of witnessSlotVariants(witnessBase, required, false)) {
        const key = slotWindowKey(window, false);
        if (seen.has(key)) continue;
        const windowBytes = candidatePayloadBytes(window);
        if (windowBytes > remainingCandidateBytes) break;
        seen.add(key);
        remainingCandidateBytes -= windowBytes;
        const windowIntervals = [{ ...intervals[0]!, start_byte: window.start_byte, end_byte: window.end_byte }];
        infos.push({
          ...info, preview: window.preview, start_byte: window.start_byte, end_byte: window.end_byte,
          content_complete: window.content_complete, witness_window: true,
          candidate: { ...info.candidate, candidate_id: `${candidateId}-witness-${seen.size}`, intervals: windowIntervals, access_position: rank * 2 + 1,
            obligation_ids: collectCandidateObligationIds({ intervals: windowIntervals, workspaceId: input.workspace_id, taskEvidence: task }) }
        });
      }
    }
    accessPos += 1;
  }
  return { infos, remainingCandidateBytes };
}

export function buildValidIncumbentIds(
  infos: readonly CandidatePayloadInfo[], maxSlots: number, maxBytes: number
): string[] {
  const picked: CandidatePayloadInfo[] = [];
  const roots = new Set<string>();
  for (const info of infos) {
    if (picked.length >= maxSlots) break;
    if (roots.has(info.candidate.root_id)) continue;
    const next = [...picked, info];
    const cands = next.map((x) => x.candidate);
    if (computeVersionedIntervalUnionBytes(cands) > maxBytes) break;
    picked.push(info);
    roots.add(info.candidate.root_id);
  }
  return picked.map((x) => x.candidate.candidate_id);
}

export function checkRealEncoderFit(
  selected: readonly PackCandidatePassage[], infoById: ReadonlyMap<string, CandidatePayloadInfo>,
  input: ConditionalFieldRecallRequest, interpretation: QueryInterpretation,
  budget: Readonly<{ max_total_tokens: number; max_encoded_bytes: number }>,
  requestDigest: string, totalValues: number, packMeter: SourceSemanticResourceLedger
): boolean {
  if (selected.length === 0) return true;
  return withRecallScratch(packMeter, () => checkTrialEncoderFit(selected, infoById, input, interpretation,
    budget, requestDigest, totalValues, packMeter));
}

function checkTrialEncoderFit(
  selected: readonly PackCandidatePassage[], infoById: ReadonlyMap<string, CandidatePayloadInfo>,
  input: ConditionalFieldRecallRequest, interpretation: QueryInterpretation,
  budget: Readonly<{ max_total_tokens: number; max_encoded_bytes: number }>,
  requestDigest: string, totalValues: number, packMeter: SourceSemanticResourceLedger
): boolean {
  packMeter.charge(1, 384 + selected.length * 448, "recall selector trial index");
  const entries = selected.map((c) => {
    const info = infoById.get(c.candidate_id)!;
    const t = info.value.state.target;
    if (t.kind !== "source_evidence") throw new CoreError("VALIDATION", "expected source_evidence target");
    const baseEntry = sourceIndexEntry({
      workspace_id: t.workspace_id, root_kind: t.root_kind, root_id: t.root_id, source_version: t.source_version,
      content_digest: t.content_digest, evidence_object_id: t.evidence_object_id,
      association_milligrades: info.value.milligrades ?? 1000, hypothesis_id: info.value.state.hypothesis_id,
      program_state: info.value.state.program_state, time_state: info.value.state.time_state, output_binding: info.value.state.binding_context
    });
    return {
      ...baseEntry,
      target: sourceRecallTarget({
        workspace_id: t.workspace_id, root_kind: t.root_kind, root_id: t.root_id, source_version: t.source_version,
        content_digest: t.content_digest, evidence_object_id: t.evidence_object_id,
        span: { content_start: info.start_byte, content_end: info.end_byte, retained_extent: info.retained_extent, content_complete: info.content_complete, original_complete: info.original_complete }
      })
    };
  });
  const previews = new Map<string, string>();
  const trialMetadata: Record<string, RecallSourceMetadata> = {};
  entries.forEach((entry, i) => {
    const info = infoById.get(selected[i]!.candidate_id)!;
    const key = indexEntryCacheKey(entry);
    previews.set(key, info.preview);
    if (info.metadata !== undefined) trialMetadata[key] = info.metadata;
  });
  const trialContinuation: Continuation | null = entries.some((e) => e.target.kind === "source_evidence") ? {
    schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, continuation_id: "00000000-0000-4000-8000-000000000000",
    capability: `cap_${"0".repeat(32)}`, query_id: interpretation.query_id, snapshot_id: interpretation.snapshot_id,
    result_version: ORDINARY_NATIVE_FIELD_RESULT_VERSION, expires_at: input.expires_at, cursor: `p${totalValues}r1`,
    interpretation_id: interpretationIdentity({ interpretation_clock: input.interpretation_clock }),
    interpretation_clock: input.interpretation_clock,
    ...(input.authorized_scopes === undefined ? {} : { authorized_scopes: input.authorized_scopes }),
    ...(input.enumeration_policy === undefined ? {} : { enumeration_policy: input.enumeration_policy }),
    ...(input.result_kind_view === undefined ? {} : { result_kind_view: input.result_kind_view }),
    ...(input.protocol_version === undefined ? {} : { protocol_version: input.protocol_version }),
    ...(input.supported_result_kinds === undefined ? {} : { supported_result_kinds: input.supported_result_kinds }),
    ...(input.cap_contracts === undefined ? {} : { cap_contracts: input.cap_contracts }),
    ...(input.claim_demands === undefined ? {} : { claim_demands: input.claim_demands })
  } : null;
  const trialIndex: InformationIndex = {
    schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, query_id: interpretation.query_id, snapshot_id: interpretation.snapshot_id,
    result_version: ORDINARY_NATIVE_FIELD_RESULT_VERSION, as_of: input.as_of, entries,
    completeness: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, logical_index: "partial", observed_coverage: "partial", transport: "partial", payload: "complete", representation: "complete" },
    continuation: trialContinuation,
    representation: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, policy: "construct_index_then_page_then_payload", page_budget: entries.length, identity_tie_break: "serialization", ...(entries.length > 1 ? { disclosure_codec: "page_delta" as const } : {}) }
  };
  const framing = new RecallEnvelopeFraming(packMeter);
  const encoded = encodeIndexResults(trialIndex, previews, budget.max_total_tokens, trialMetadata, undefined, undefined,
    { dependency_byte_limit: 0, meter: packMeter });
  if (encoded.length !== entries.length) return false;
  for (let i = 0; i < encoded.length; i += 1) {
    const row = encoded[i]!;
    const info = infoById.get(selected[i]!.candidate_id)!;
    if (row.payload_available !== true || row.target.kind !== "source_evidence" || row.target.span === undefined) return false;
    if (row.target.span.content_start > info.start_byte || row.target.span.content_end < info.end_byte) return false;
  }
  const framed = frameEncodedIndex(trialIndex, encoded, packMeter);
  const wire = encodeRecallPageResponse({
    delivery_id: `delivery_${preparedDeliveryId(requestDigest, framed)}`, index: framed, results: encoded,
    active_constraints: input.governance?.constraints ?? [],
    active_constraints_count: input.governance?.total_count ?? null,
    active_constraints_completeness: input.governance?.completeness ?? "incomplete",
    degradation_reason: null
  }, packMeter);
  const passage = input.response_view === "passage" ? projectRecallPassageWithinAllowance(wire, undefined, packMeter) : undefined;
  const compact = input.response_view === "compact" ? projectCompactRecallWithinAllowance(wire, packMeter) : undefined;
  const targetPayload = compact ?? passage ?? wire;
  const worstCaseAnytime = {
    lower_bound_L: selected.length,
    upper_bound_U: Math.max(selected.length, totalValues),
    stop_reason: "budget_interrupted" as const,
    frontier_summary: { unsplit_nodes: totalValues, pruned_by_upper_bound: totalValues, pruned_by_shared_dominance: 0, max_frontier_ub: totalValues },
    encoder_fit_verified: false
  };
  const sessionStub = input.task_evidence === undefined ? undefined : initializeTaskObservationSession({
    maxObservationSteps: input.task_evidence.max_observation_steps,
    remainingWorkUnits: 0,
    finalizationReserve: 1,
    cancelled: false
  });
  const trial = input.task_evidence === undefined ? undefined : withRecallVerificationMeter(packMeter, (meter) => verifyDecodedDeliveryWithPlan({
    workCounters: input.task_work_counters,
    wire: passage ?? wire,
    ...(passage === undefined ? {} : { companion_wire: wire }),
    workspace_id: input.workspace_id,
    request_digest: requestDigest,
    snapshot_id: framed.snapshot_id,
    program_kind: input.enumeration_policy ?? "native_query",
    selector_mode: input.task_evidence!.mode,
    anytime_bounds: worstCaseAnytime,
    candidate_count: totalValues,
    selected_roots: selected.map((c) => c.root_id),
    task_evidence: { ...input.task_evidence!, ...(sessionStub === undefined ? {} : { session: sessionStub }) },
    stage_timings_ms: { compile_ms: 99999, acquire_ms: 99999, observe_ms: 99999, select_ms: 99999, encode_ms: 99999, verify_ms: 99999, total_ms: 599994 },
    meter,
    sizing_only: true,
    envelope: targetPayload,
    resource_vector: {
      wire_bytes: 0,
      max_encoded_bytes: budget.max_encoded_bytes, max_total_tokens: budget.max_total_tokens, max_total_tokens_unit: "utf8_bytes",
      page_budget: input.budget.page_budget, work_units_spent: 999999, memory_bytes_spent: 9999999, native_bytes_read: 9999999,
      provider_calls: 99, garden_enqueue: 0, open_actions_taken: 0
    }
  }));
  if (trial?.verification_refusal !== undefined) throw trial.verification_refusal;
  return trial?.receipt.within_wire_budget ?? framing.measure(targetPayload) <= budget.max_encoded_bytes;
}

/** Measures serialized TaskDeliveryReceipt overhead so page fitting reserves receipt headroom. */
export function measureTaskDeliveryReceiptOverhead(
  input: Pick<ConditionalFieldRecallRequest, "workspace_id" | "enumeration_policy" | "task_evidence" | "budget" | "response_view">,
  wire: SoulMemorySearchResponseWire,
  requestDigest: string,
  meter?: SourceSemanticResourceLedger
): number {
  if (input.task_evidence === undefined) return 0;
  const budget = deliveryBudgetOf(input);
  const receiptMeter = createRecallVerificationMeter(meter === undefined ? input.budget : {
    work_units: meter.work, memory_bytes: meter.bytes
  });
  try {
    receiptMeter.charge(1 + wire.results.length, 128 + wire.results.length * 8, "recall receipt headroom inputs");
    const verified = verifyDecodedDeliveryWithPlan({
      wire,
      workspace_id: input.workspace_id,
      request_digest: requestDigest,
      snapshot_id: wire.index?.snapshot_id ?? "snap_unknown",
      program_kind: input.enumeration_policy ?? "native_query",
      selector_mode: input.task_evidence.mode,
      anytime_bounds: {
        lower_bound_L: wire.results.length, upper_bound_U: Math.max(2, wire.results.length), stop_reason: "budget_interrupted",
        frontier_summary: { unsplit_nodes: 2, pruned_by_upper_bound: 2, pruned_by_shared_dominance: 0, max_frontier_ub: 2 },
        encoder_fit_verified: false
      },
      candidate_count: Math.max(2, wire.results.length),
      selected_roots: wire.results.flatMap((r) => (r.target.kind === "source_evidence" ? [r.target.root_id] : [])),
      task_evidence: {
        ...input.task_evidence,
        session: initializeTaskObservationSession({
          maxObservationSteps: input.task_evidence.max_observation_steps,
          remainingWorkUnits: 0,
          finalizationReserve: 1,
          cancelled: false
        })
      },
      stage_timings_ms: { compile_ms: 10, acquire_ms: 10, observe_ms: 10, select_ms: 10, encode_ms: 10, verify_ms: 10, total_ms: 60 },
      meter: receiptMeter,
      envelope: wire,
      resource_vector: {
        wire_bytes: 0,
        max_encoded_bytes: budget.max_encoded_bytes, max_total_tokens: budget.max_total_tokens, max_total_tokens_unit: "utf8_bytes",
        page_budget: input.budget.page_budget, work_units_spent: 100, memory_bytes_spent: 4096, native_bytes_read: 4096,
        provider_calls: 0, garden_enqueue: 0, open_actions_taken: 0
      }
    });
    if (verified.verification_refusal !== undefined) {
      throw verified.verification_refusal;
    }
    const baseBytes = new RecallEnvelopeFraming(receiptMeter).measure(wire);
    return Math.max(0, verified.receipt.resource_vector.wire_bytes - baseBytes);
  } finally {
    meter?.charge(receiptMeter.spentWork, 0, "receipt headroom measurement");
    if (meter !== undefined) meter.spentBytes += receiptMeter.spentBytes;
  }
}
