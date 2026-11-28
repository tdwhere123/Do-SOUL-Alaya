import { performance } from "node:perf_hooks";
import {
  SourceSemanticResourceLedger,
  indexEntryCacheKey,
  projectPassageRecallResponse,
  type BoundedActiveConstraintsResult,
  type DeliveryStageTimingsMs,
  type IndexEntry,
  type InformationIndex,
  type PackCandidatePassage,
  type ProjectPassageRecallOptions,
  type RecallTaskEvidenceContext,
  type ScopeCertificate,
  type SoulMemorySearchCompactResponse,
  type SoulMemorySearchResponseWire,
  type SoulRecallPassageResponse,
  type TaskDeliveryReceipt
} from "@do-soul/alaya-protocol";
import type { ContainerInventoryManifest, ObserverMemberIndexSurface } from "../conditional-field/observers/observe-ports.js";
import { verifyDecodedDeliveryWithPlan, type VerifiedDecodedDelivery } from "../observation/delivery-receipt-verifier.js";
import { selectJointIntervalUnionPack } from "../observation/interval-union-pack-selector.js";
import { advanceTaskObservationSession, checkObservationReservation } from "../observation/task-gap-operator.js";
import {
  buildVerifiedContainerScopeCertificate,
  collectCandidateObligationIds,
  initializeTaskObservationSession,
  pickNextObservationAction
} from "../observation/task-observation-loop.js";
import type { ConditionalFieldExecutionReceipt } from "./conditional-field-execution-receipt.js";
import type { PassageItemEnrichment } from "./passage-match-enrichment.js";
import { attachIndexSurfaces, captureIndexPassageEnrichment, captureIndexPreviews, captureIndexSourceMetadata, transferPreparedIndexState } from "./recall-index-commit.js";
import { encodeIndexResults, encodeRecallPageResponse, frameEncodedIndex } from "./recall-page-encoding.js";
import { deliveryBudgetOf } from "./recall-page-fit.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import type { RequestActualCost, RequestCostLedger } from "./request-cost-ledger.js";
import { readSelectionDiagnostics, recordSelectionDiagnostics } from "./task-evidence-page-selection.js";
import { executeGapAction, remainingRequestWorkUnits, type PoolSlot } from "./task-observation-actions.js";

type TaskObservationSession = NonNullable<RecallTaskEvidenceContext["session"]>;

export type TaskObservationLoopResult = Readonly<{
  index: InformationIndex;
  execution_receipt: ConditionalFieldExecutionReceipt;
  surface?: ObserverMemberIndexSurface;
}>;

/** Executes Core's bounded snapshot-consistent observation continuation loop over legal actions. */
export function runTaskEvidenceObservationLoop(params: Readonly<{
  input: ConditionalFieldRecallRequest;
  initialIndex: InformationIndex;
  cost: RequestCostLedger;
  executionReceipt: ConditionalFieldExecutionReceipt;
  deliveryId: string;
  requestDigest: string;
  authoritativeBudgetWork?: number;
}>): TaskObservationLoopResult {
  const maybeTask = params.input.task_evidence;
  if (maybeTask === undefined) return { index: params.initialIndex, execution_receipt: params.executionReceipt };
  const baseTask: RecallTaskEvidenceContext = maybeTask;
  const { input, initialIndex, cost, deliveryId, requestDigest } = params;
  const budget = deliveryBudgetOf(input);
  const manifest = queryContainerManifest(input, baseTask, cost);
  const pool = buildInitialPool(initialIndex, input);
  let selectedRootIds = [...new Set(initialIndex.entries.flatMap((e) => (e.target.kind === "source_evidence" ? [e.target.root_id] : [])))];
  let currentSurface = refreshMemberSurface(input, initialIndex);
  let session = initializeTaskObservationSession({
    maxObservationSteps: baseTask.max_observation_steps,
    remainingWorkUnits: remainingRequestWorkUnits(input, cost),
    cancelled: input.cancelled === true
  });
  let verifiedCert = baseTask.scope_certificate;
  let selectionDiagnostics = readSelectionDiagnostics(initialIndex);
  let currentIndex = initialIndex;
  let currentPreviews = captureIndexPreviews(initialIndex, input.readers, input.workspace_id);
  let currentMetadata: Record<string, RecallSourceMetadata> = { ...captureIndexSourceMetadata(initialIndex) };
  let currentEnrichment = captureIndexPassageEnrichment(initialIndex);

  const runEval = (): VerifiedDecodedDelivery => {
    const wire = buildWireForAssembly(currentIndex, currentPreviews, currentMetadata, currentSurface, budget.max_total_tokens, deliveryId, input.governance);
    const projectionOpts = buildProjectionOpts(currentEnrichment, currentSurface);
    const passage = input.response_view === "passage" ? projectPassageRecallResponse(wire, projectionOpts) : undefined;
    const baseEval = verifyDecodedDeliveryWithPlan({
      wire: passage ?? wire,
      ...(passage === undefined ? {} : { companion_wire: wire, companion_projection_options: projectionOpts }),
      workspace_id: input.workspace_id,
      request_digest: requestDigest,
      snapshot_id: currentIndex.snapshot_id,
      program_kind: input.enumeration_policy ?? "native_query",
      selector_mode: baseTask.mode,
      ...(selectionDiagnostics?.anytime_bounds === undefined ? {} : { anytime_bounds: selectionDiagnostics.anytime_bounds }),
      candidate_count: Math.max(pool.byRoot.size, selectionDiagnostics?.candidate_count ?? currentIndex.entries.length),
      selected_roots: selectedRootIds,
      task_evidence: { ...baseTask, session, ...(verifiedCert === undefined ? {} : { scope_certificate: verifiedCert }) },
      stage_timings_ms: buildStageTimings(cost.snapshot(), selectionDiagnostics?.select_ms ?? 0),
      resource_vector: buildResourceVector(input, budget, params.authoritativeBudgetWork, cost.snapshot(), session.steps_taken)
    });
    if (baseTask.contract.declared_scope.scope_kind !== "frozen_authorized_subset" || manifest === undefined) return baseEval;
    const candidateCert = buildVerifiedContainerScopeCertificate({
      contract: baseTask.contract, manifestStatus: manifest.status, manifestPins: manifest.pins,
      pendingRoundCount: manifest.pendingRoundCount, exposures: baseEval.exposures, observations: baseTask.observations, checkedThroughIso: input.as_of
    });
    verifiedCert = candidateCert;
    return verifyDecodedDeliveryWithPlan({
      wire: passage ?? wire,
      ...(passage === undefined ? {} : { companion_wire: wire, companion_projection_options: projectionOpts }),
      workspace_id: input.workspace_id,
      request_digest: requestDigest,
      snapshot_id: currentIndex.snapshot_id,
      program_kind: input.enumeration_policy ?? "native_query",
      selector_mode: baseTask.mode,
      ...(selectionDiagnostics?.anytime_bounds === undefined ? {} : { anytime_bounds: selectionDiagnostics.anytime_bounds }),
      candidate_count: Math.max(pool.byRoot.size, selectionDiagnostics?.candidate_count ?? currentIndex.entries.length),
      selected_roots: selectedRootIds,
      task_evidence: { ...baseTask, session, scope_certificate: candidateCert },
      container_manifest_verified: manifest.status === "verified_complete",
      stage_timings_ms: buildStageTimings(cost.snapshot(), selectionDiagnostics?.select_ms ?? 0),
      resource_vector: buildResourceVector(input, budget, params.authoritativeBudgetWork, cost.snapshot(), session.steps_taken)
    });
  };

  let latestEval = runEval();
  while (session.remaining_steps > 0 && !session.cancelled && latestEval.plan.execution_status === "action_available") {
    const gap = pickNextObservationAction(latestEval.plan, session, latestEval.exposures, latestEval.directory_entries);
    if (gap === undefined) break;
    if (!checkObservationReservation(session, 1).allowed) break;
    const stepOutcome = executeGapAction({ input, gap: gap.legal_action, pool, budgetMaxTokens: budget.max_total_tokens, memberIndex: currentSurface?.member_index, cost });
    session = advanceTaskObservationSession(session, {
      action_key: gap.action_key, cost: Math.max(1, stepOutcome.workCost), outcome: stepOutcome.outcome,
      action_kind: gap.legal_action.kind, newly_covered_bytes: stepOutcome.newlyCoveredBytes, newly_admitted_count: stepOutcome.addedRootIds.length
    });
    if (stepOutcome.outcome === "observed" && (stepOutcome.newlyCoveredBytes > 0 || stepOutcome.addedRootIds.length > 0)) {
      const repacked = repackWithAcquiredCandidates({
        input, baseTask, baseIndex: currentIndex, pool, incumbentRoots: selectedRootIds, acquiredRoots: stepOutcome.addedRootIds,
        budget, nonSourceEntries: pool.nonSourceEntries, deliveryId,
        ...(manifest?.status === "verified_complete" ? { manifestPins: manifest.pins } : {})
      });
      selectedRootIds = repacked.selectedRootIds;
      selectionDiagnostics = repacked.diagnostics;
      currentSurface = refreshMemberSurface(input, repacked.assembled.index);
      currentIndex = repacked.assembled.index;
      currentPreviews = repacked.assembled.previews;
      currentMetadata = repacked.assembled.metadata;
      currentEnrichment = repacked.assembled.enrichment;
    }
    latestEval = runEval();
  }

  if (currentIndex !== initialIndex) transferPreparedIndexState(initialIndex, currentIndex);
  attachIndexSurfaces(currentIndex, currentPreviews, currentMetadata, currentEnrichment);
  if (selectionDiagnostics !== undefined) recordSelectionDiagnostics(currentIndex, selectionDiagnostics);

  return {
    index: currentIndex,
    execution_receipt: {
      ...params.executionReceipt,
      actual: cost.snapshot(),
      ...(verifiedCert === undefined ? {} : { verified_scope_certificate: verifiedCert }),
      verified_session: session,
      task_delivery_receipt: latestEval.receipt
    },
    ...(currentSurface === undefined ? {} : { surface: currentSurface })
  };
}

/** Re-runs verifyDecodedDeliveryEvidence against the final delivered payload (wire, passage, or compact) with verified Core session & certificate. */
export function verifyFinalRecallDeliveryReceipt(params: Readonly<{
  payload: SoulMemorySearchResponseWire | SoulRecallPassageResponse | SoulMemorySearchCompactResponse;
  companionWire: SoulMemorySearchResponseWire;
  companionProjectionOptions?: ProjectPassageRecallOptions;
  workspaceId: string;
  snapshotId: string;
  taskEvidence: RecallTaskEvidenceContext;
  priorReceipt?: TaskDeliveryReceipt;
  verifiedScopeCertificate?: ScopeCertificate;
  verifiedSession?: TaskObservationSession;
  maxEncodedBytes: number;
  maxTotalTokens: number;
  pageBudget: number;
  providerCalls: number | null;
}>): TaskDeliveryReceipt {
  const { payload, companionWire, priorReceipt } = params;
  const isPassage = "response_view" in payload && payload.response_view === "passage";
  return verifyDecodedDeliveryWithPlan({
    wire: isPassage ? payload : companionWire,
    ...(isPassage ? { companion_wire: companionWire, companion_projection_options: params.companionProjectionOptions } : {}),
    workspace_id: params.workspaceId,
    request_digest: priorReceipt?.request_digest ?? "final_delivery",
    snapshot_id: params.snapshotId,
    program_kind: priorReceipt?.program_kind ?? "native_query",
    selector_mode: priorReceipt?.selector_mode ?? params.taskEvidence.mode,
    ...(priorReceipt?.anytime_bounds === undefined ? {} : { anytime_bounds: priorReceipt.anytime_bounds }),
    candidate_count: priorReceipt?.candidate_count ?? companionWire.results.length,
    selected_roots: priorReceipt?.selected_roots ?? [],
    task_evidence: {
      ...params.taskEvidence,
      ...(params.verifiedScopeCertificate === undefined ? {} : { scope_certificate: params.verifiedScopeCertificate }),
      ...(params.verifiedSession === undefined ? {} : { session: params.verifiedSession })
    },
    ...(params.verifiedScopeCertificate?.status === "exhausted_under_contract"
      && params.verifiedScopeCertificate.closure_basis === "complete_authorized_inventory"
      ? { container_manifest_verified: true }
      : {}),
    stage_timings_ms: priorReceipt?.stage_timings_ms ?? { compile_ms: 0, acquire_ms: 0, observe_ms: 0, select_ms: 0, encode_ms: 0, verify_ms: 0, total_ms: 0 },
    resource_vector: {
      wire_bytes: Buffer.byteLength(JSON.stringify(payload), "utf8"),
      max_encoded_bytes: params.maxEncodedBytes,
      max_total_tokens: params.maxTotalTokens,
      max_total_tokens_unit: "utf8_bytes",
      delivered_slot_count: "items" in payload ? payload.items.length : payload.results.length,
      page_budget: params.pageBudget,
      work_units_spent: priorReceipt?.resource_vector.work_units_spent ?? 0,
      memory_bytes_spent: priorReceipt?.resource_vector.memory_bytes_spent ?? 0,
      native_bytes_read: priorReceipt?.resource_vector.native_bytes_read ?? 0,
      provider_calls: params.providerCalls,
      garden_enqueue: 0,
      open_actions_taken: params.verifiedSession?.steps_taken ?? priorReceipt?.resource_vector.open_actions_taken ?? 0
    }
  }).receipt;
}

function queryContainerManifest(input: ConditionalFieldRecallRequest, task: RecallTaskEvidenceContext, cost: RequestCostLedger): ContainerInventoryManifest | undefined {
  if (task.contract.declared_scope.scope_kind !== "frozen_authorized_subset" || input.readers.containerInventory === undefined) return undefined;
  const manifest = input.readers.containerInventory({
    workspaceId: input.workspace_id, domainId: task.contract.declared_scope.domain_id,
    authorizedScopes: input.authorized_scopes, proposedPins: task.contract.declared_scope.authorized_inventory_pins
  });
  cost.add("payload", { native_rows: manifest.rowsRead, native_bytes: manifest.bytesRead });
  return manifest;
}

function buildInitialPool(index: InformationIndex, input: ConditionalFieldRecallRequest) {
  const previews = captureIndexPreviews(index, input.readers, input.workspace_id);
  const metadata = captureIndexSourceMetadata(index);
  const enrichment = captureIndexPassageEnrichment(index);
  const byRoot = new Map<string, PoolSlot>();
  const nonSourceEntries: IndexEntry[] = [];
  let templateEntry: IndexEntry | undefined;
  for (const entry of index.entries) {
    if (entry.target.kind !== "source_evidence") { nonSourceEntries.push(entry); continue; }
    templateEntry ??= entry;
    const key = indexEntryCacheKey(entry);
    const preview = previews.get(key) ?? "";
    const span = entry.target.span;
    const startByte = span?.content_start ?? 0;
    const extra = enrichment?.[key]?.extra_fragments;
    byRoot.set(entry.target.root_id, {
      entry, preview, start_byte: startByte, end_byte: span?.content_end ?? (startByte + Buffer.byteLength(preview, "utf8")),
      retained_extent: span?.retained_extent ?? "body", content_complete: span?.content_complete ?? true, original_complete: span?.original_complete ?? true,
      ...(metadata[key] === undefined ? {} : { metadata: metadata[key] }), ...(extra === undefined ? {} : { extra_fragments: [...extra] })
    });
  }
  return { byRoot, nonSourceEntries, templateEntry };
}

function refreshMemberSurface(input: ConditionalFieldRecallRequest, index: InformationIndex): ObserverMemberIndexSurface | undefined {
  if (input.readers.renderMemberIndex === undefined) return undefined;
  return input.readers.renderMemberIndex({
    deliveredRootIds: index.entries.flatMap((e) => (e.target.kind === "source_evidence" ? [e.target.root_id] : [])),
    shownCount: index.entries.length, isPassage: input.response_view === "passage"
  });
}

function repackWithAcquiredCandidates(params: Readonly<{
  input: ConditionalFieldRecallRequest; baseTask: RecallTaskEvidenceContext; baseIndex: InformationIndex;
  pool: Readonly<{ byRoot: Map<string, PoolSlot>; nonSourceEntries: IndexEntry[] }>;
  incumbentRoots: readonly string[]; acquiredRoots: readonly string[];
  budget: Readonly<{ max_total_tokens: number; max_encoded_bytes: number }>;
  nonSourceEntries: readonly IndexEntry[]; deliveryId: string;
  manifestPins?: readonly import("@do-soul/alaya-protocol").ScopeInventoryPin[];
}>) {
  const { input, baseTask, baseIndex, pool, incumbentRoots, acquiredRoots, budget, nonSourceEntries, deliveryId, manifestPins } = params;
  const byCandId = new Map<string, PoolSlot>(), candByRoot = new Map<string, PackCandidatePassage>();
  const candidates: PackCandidatePassage[] = [...pool.byRoot.values()].map((slot, pos) => {
    const t = slot.entry.target as Extract<IndexEntry["target"], { kind: "source_evidence" }>;
    const intervals = [{ workspace_id: t.workspace_id, root_id: t.root_id, source_version: t.source_version, content_digest: t.content_digest, start_byte: slot.start_byte, end_byte: slot.end_byte }];
    const cand: PackCandidatePassage = {
      candidate_id: `cand-loop-${pos}`, root_id: t.root_id, source_version: t.source_version, content_digest: t.content_digest,
      intervals, unlocked_component_ids: [], access_position: pos,
      obligation_ids: collectCandidateObligationIds({ intervals, workspaceId: input.workspace_id, taskEvidence: baseTask, ...(manifestPins === undefined ? {} : { manifestPins }) })
    };
    byCandId.set(cand.candidate_id, slot); candByRoot.set(t.root_id, cand);
    return cand;
  });
  const targetSlots = Math.max(1, input.budget.page_budget, new Set([...incumbentRoots, ...acquiredRoots]).size);
  const incumbentIds = incumbentRoots.flatMap((r) => { const c = candByRoot.get(r); return c === undefined ? [] : [c.candidate_id]; });
  const startedAt = performance.now();
  const selection = selectJointIntervalUnionPack({
    candidates, max_slots: targetSlots, max_source_bytes: budget.max_total_tokens,
    ...(incumbentIds.length === 0 ? {} : { incumbent_candidate_ids: incumbentIds }),
    task_context: {
      contract: baseTask.contract, observations: baseTask.observations,
      ...(baseTask.equality_edges === undefined ? {} : { equality_edges: baseTask.equality_edges }),
      ...(baseTask.difference_edges === undefined ? {} : { difference_edges: baseTask.difference_edges }),
      ...(baseTask.guard_constraints === undefined ? {} : { guard_constraints: baseTask.guard_constraints }),
      ...(baseTask.scope_certificate === undefined ? {} : { scope_certificate: baseTask.scope_certificate })
    },
    fit_pack: (selected) => {
      const trial = assembleCandidateIndex(baseIndex, pool, selected.map((c) => c.root_id), nonSourceEntries);
      const trialSurface = refreshMemberSurface(input, trial.index);
      const wire = buildWireForAssembly(trial.index, trial.previews, trial.metadata, trialSurface, budget.max_total_tokens, deliveryId, input.governance);
      if (Buffer.byteLength(JSON.stringify(wire), "utf8") > budget.max_encoded_bytes) return false;
      if (input.response_view === "passage") {
        try {
          const passage = projectPassageRecallResponse(wire, buildProjectionOpts(trial.enrichment, trialSurface));
          if (Buffer.byteLength(JSON.stringify(passage), "utf8") > budget.max_encoded_bytes) return false;
        } catch {
          return false;
        }
      }
      return true;
    },
    meter: new SourceSemanticResourceLedger({ work_units: 64_000, memory_bytes: budget.max_encoded_bytes * 4 })
  });
  const selectedRootIds = selection.selected_candidate_ids.flatMap((id) => {
    const t = byCandId.get(id)?.entry.target;
    return t?.kind === "source_evidence" ? [t.root_id] : [];
  });
  return {
    selectedRootIds, assembled: assembleCandidateIndex(baseIndex, pool, selectedRootIds, nonSourceEntries),
    diagnostics: { ...(selection.anytime_bounds === undefined ? {} : { anytime_bounds: selection.anytime_bounds }), candidate_count: candidates.length, selected_roots: selectedRootIds, select_ms: Math.max(0, performance.now() - startedAt) }
  };
}

function assembleCandidateIndex(baseIndex: InformationIndex, pool: Readonly<{ byRoot: Map<string, PoolSlot>; nonSourceEntries: IndexEntry[] }>, selectedRootIds: readonly string[], nonSourceOverride?: readonly IndexEntry[]) {
  const entries: IndexEntry[] = [];
  const previews = new Map<string, string>();
  const metadata: Record<string, RecallSourceMetadata> = {};
  const enrichment: Record<string, PassageItemEnrichment> = {};
  for (const rootId of selectedRootIds) {
    const slot = pool.byRoot.get(rootId);
    if (slot === undefined) continue;
    entries.push(slot.entry);
    const key = indexEntryCacheKey(slot.entry);
    previews.set(key, slot.preview);
    if (slot.metadata !== undefined) metadata[key] = slot.metadata;
    if (slot.extra_fragments !== undefined && slot.extra_fragments.length > 0) enrichment[key] = { extra_fragments: slot.extra_fragments };
  }
  entries.push(...(nonSourceOverride ?? pool.nonSourceEntries));
  const index: InformationIndex = {
    ...baseIndex, entries,
    representation: { ...baseIndex.representation, page_budget: Math.max(baseIndex.representation.page_budget, entries.length), ...(entries.length > 1 ? { disclosure_codec: "page_delta" as const } : {}) }
  };
  return { index, previews, metadata, ...(Object.keys(enrichment).length === 0 ? {} : { enrichment }) };
}

function buildWireForAssembly(index: InformationIndex, previews: ReadonlyMap<string, string>, metadata: Readonly<Record<string, RecallSourceMetadata>>, surface: ObserverMemberIndexSurface | undefined, maxTotalTokens: number, deliveryId: string, governance?: BoundedActiveConstraintsResult): SoulMemorySearchResponseWire {
  const results = encodeIndexResults(index, previews, maxTotalTokens, metadata);
  return encodeRecallPageResponse({
    delivery_id: deliveryId.startsWith("delivery_") ? deliveryId : `delivery_${deliveryId}`,
    index: frameEncodedIndex(index, results), results,
    active_constraints: governance?.constraints ?? [], active_constraints_count: governance?.total_count ?? null,
    active_constraints_completeness: governance?.completeness ?? "incomplete", degradation_reason: null,
    ...(surface?.member_index === undefined || surface.member_index.length === 0 ? {} : { member_index: surface.member_index })
  });
}

function buildProjectionOpts(enrichment: Readonly<Record<string, PassageItemEnrichment>> | undefined, surface: ObserverMemberIndexSurface | undefined): ProjectPassageRecallOptions {
  return {
    ...(surface?.continuity_by_label === undefined ? {} : { continuityByLabel: surface.continuity_by_label }),
    ...(surface?.directory_attribution_by_label === undefined ? {} : { directoryAttributionByLabel: surface.directory_attribution_by_label }),
    ...(enrichment === undefined ? {} : { enrichmentByEntryKey: enrichment })
  };
}

function buildStageTimings(actual: RequestActualCost, selectMs: number): DeliveryStageTimingsMs {
  return { compile_ms: actual.phases.compile.inclusive_ms, acquire_ms: actual.phases.acquire?.inclusive_ms ?? 0, observe_ms: actual.phases.observe.inclusive_ms, select_ms: selectMs, encode_ms: actual.phases.payload.inclusive_ms, verify_ms: 0, total_ms: 0 };
}

function buildResourceVector(input: ConditionalFieldRecallRequest, budget: Readonly<{ max_encoded_bytes: number; max_total_tokens: number }>, authoritativeBudgetWork: number | undefined, actual: RequestActualCost, openActionsTaken: number) {
  const workUnitsSpent = authoritativeBudgetWork ?? Object.values(actual.phases).reduce((s, ph) => s + (ph?.budget_work ?? 0), 0);
  return {
    max_encoded_bytes: budget.max_encoded_bytes, max_total_tokens: budget.max_total_tokens, max_total_tokens_unit: "utf8_bytes" as const,
    page_budget: input.budget.page_budget, work_units_spent: Math.max(0, Math.trunc(workUnitsSpent)),
    memory_bytes_spent: Math.max(0, Math.trunc(actual.charged_retained_bytes)), native_bytes_read: Math.max(0, Math.trunc(actual.native_bytes)),
    provider_calls: input.prepared_query?.receipt.external_api_attempts === null ? null : Math.max(0, input.prepared_query?.receipt.external_api_attempts ?? 0),
    garden_enqueue: 0 as const, open_actions_taken: openActionsTaken
  };
}
