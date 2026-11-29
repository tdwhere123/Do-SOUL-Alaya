import { performance } from "node:perf_hooks";
import {
  SourceSemanticResourceLedger,
  indexEntryCacheKey,
  projectCompactRecallResponse,
  projectPassageRecallResponse,
  renderPassageRecallText,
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
import { computeVersionedIntervalUnionBytes, selectJointIntervalUnionPack } from "../observation/interval-union-pack-selector.js";
import { advanceTaskObservationSession, checkObservationReservation } from "../observation/task-gap-operator.js";
import { estimateActionWorkReserve } from "../observation/task-observation-session.js";
import {
  buildVerifiedContainerScopeCertificate,
  collectCandidateObligationIds,
  initializeTaskObservationSession,
  pickNextObservationAction,
  reconcileAttachedReceiptWireBudget
} from "../observation/task-observation-loop.js";
import type { ConditionalFieldExecutionReceipt } from "./conditional-field-execution-receipt.js";
import { issuedDeliveryIdOf, preparedDeliveryId } from "./index-continuation.js";
import { passageEnrichmentRowCharge } from "./passage-match-budget.js";
import type { PassageItemEnrichment } from "./passage-match-enrichment.js";
import { attachIndexSurfaces, captureIndexPassageEnrichment, captureIndexPreviews, captureIndexSourceMetadata, committedRevisionRetentionBytes, discardPreparedIndexState, previewPreparedIndexContinuation, transferPreparedIndexStateWithRollback } from "./recall-index-commit.js";
import { encodeIndexResults, encodeRecallPageResponse, frameEncodedIndex } from "./recall-page-encoding.js";
import { deliveryBudgetOf, framingReserve, pageResourceRefusal } from "./recall-page-fit.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import type { RequestActualCost, RequestCostLedger } from "./request-cost-ledger.js";
import { readSelectionDiagnostics, recordSelectionDiagnostics } from "./task-evidence-page-selection.js";
import { availableLoopWork, executeGapAction, hydrateCallerPinnedObservations, remainingRequestWorkUnits, type PoolSlot } from "./task-observation-actions.js";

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
  pendingRequestDigest?: string;
}>): TaskObservationLoopResult {
  const maybeTask = params.input.task_evidence;
  if (
    maybeTask === undefined
    || params.initialIndex.completeness.logical_index === "invalidated"
    || params.input.authorized_scopes === undefined
  ) {
    return { index: params.initialIndex, execution_receipt: params.executionReceipt };
  }
  const baseTask: RecallTaskEvidenceContext = maybeTask;
  const { input, initialIndex, cost, deliveryId, requestDigest, pendingRequestDigest } = params;
  const budget = deliveryBudgetOf(input);
  const finalReserve = framingReserve(input.budget.page_budget);
  const manifest = queryContainerManifest(input, baseTask, cost, finalReserve);
  const pool = buildInitialPool(initialIndex, input);
  let selectionDiagnostics = readSelectionDiagnostics(initialIndex);
  const evaluatedRoots = new Set(selectionDiagnostics?.evaluated_roots ?? []);
  const acquiredRootIds = new Set<string>();
  const preHydrated = baseTask.mode === "select" && input.readers.sourceRoot !== undefined && input.cancelled !== true
    ? hydrateCallerPinnedObservations({
        input,
        observations: baseTask.observations,
        pool,
        budgetMaxTokens: budget.max_total_tokens,
        cost,
        finalReserve,
        effectiveAsOf: input.as_of ?? initialIndex.as_of,
        excludedRootIds: evaluatedRoots
      })
    : { addedRootIds: [] as string[], newlyCoveredBytes: 0, hitResourceLimit: false };
  for (const id of preHydrated.addedRootIds) acquiredRootIds.add(id);
  let selectedRootIds = [...new Set(initialIndex.entries.flatMap((e) => (e.target.kind === "source_evidence" ? [e.target.root_id] : [])))];
  let currentSurface = refreshMemberSurface(input, initialIndex);
  let session = initializeTaskObservationSession({
    maxObservationSteps: baseTask.max_observation_steps,
    remainingWorkUnits: remainingRequestWorkUnits(input, cost),
    finalizationReserve: finalReserve,
    cancelled: input.cancelled === true
  });
  let verifiedCert = baseTask.scope_certificate;
  let currentIndex = initialIndex;
  let currentPreviews = captureIndexPreviews(initialIndex, input.readers, input.workspace_id);
  let currentMetadata: Record<string, RecallSourceMetadata> = { ...captureIndexSourceMetadata(initialIndex) };
  let currentEnrichment = captureIndexPassageEnrichment(initialIndex);

  const effectiveDeliveryIdFor = (idx: InformationIndex): string =>
    (pendingRequestDigest !== undefined ? preparedDeliveryId(pendingRequestDigest, idx) : issuedDeliveryIdOf(idx)) ?? deliveryId;

  const evaluateCandidateDelivery = (
    idx: InformationIndex,
    previews: ReadonlyMap<string, string>,
    metadata: Readonly<Record<string, RecallSourceMetadata>>,
    enrichment: Readonly<Record<string, PassageItemEnrichment>> | undefined,
    surface: ObserverMemberIndexSurface | undefined,
    selectedRoots: readonly string[],
    candCount: number,
    diag: typeof selectionDiagnostics,
    updateCert: boolean,
    sessionOverride?: TaskObservationSession,
    worstCaseOverhead?: Readonly<{ extraWorkUnits: number; extraMemoryBytes: number; minStageMs: number }>
  ): VerifiedDecodedDelivery => {
    const activeSession = sessionOverride ?? session;
    const wire = buildWireForAssembly(idx, previews, metadata, surface, budget.max_total_tokens, effectiveDeliveryIdFor(idx), input.governance);
    const projectionOpts = buildProjectionOpts(enrichment, surface);
    const passage = input.response_view === "passage" ? projectPassageRecallResponse(wire, projectionOpts) : undefined;
    const compact = input.response_view === "compact" ? projectCompactRecallResponse(wire) : undefined;
    const deliveredPayload = compact ?? passage ?? wire;
    const baseTimings = buildStageTimings(cost.snapshot(), diag?.select_ms ?? 0);
    const stageTimings = worstCaseOverhead === undefined ? baseTimings : {
      compile_ms: Math.max(baseTimings.compile_ms, worstCaseOverhead.minStageMs),
      acquire_ms: Math.max(baseTimings.acquire_ms, worstCaseOverhead.minStageMs),
      observe_ms: Math.max(baseTimings.observe_ms, worstCaseOverhead.minStageMs),
      select_ms: Math.max(baseTimings.select_ms, worstCaseOverhead.minStageMs),
      encode_ms: Math.max(baseTimings.encode_ms, worstCaseOverhead.minStageMs),
      verify_ms: worstCaseOverhead.minStageMs,
      total_ms: worstCaseOverhead.minStageMs * 6
    };
    const baseVector = buildResourceVector(input, budget, cost, activeSession.steps_taken);
    const resourceVector = worstCaseOverhead === undefined ? baseVector : {
      ...baseVector,
      work_units_spent: baseVector.work_units_spent + worstCaseOverhead.extraWorkUnits,
      memory_bytes_spent: baseVector.memory_bytes_spent + worstCaseOverhead.extraMemoryBytes
    };
    const buildVerifyInput = (cert: ScopeCertificate | undefined, manifestVerified?: boolean) => ({
      wire: passage ?? wire,
      ...(passage === undefined ? {} : { companion_wire: wire, companion_projection_options: projectionOpts }),
      workspace_id: input.workspace_id, request_digest: requestDigest, snapshot_id: idx.snapshot_id,
      program_kind: input.enumeration_policy ?? "native_query", selector_mode: baseTask.mode,
      ...(diag?.anytime_bounds === undefined ? {} : { anytime_bounds: diag.anytime_bounds }),
      candidate_count: Math.max(pool.byRoot.size, candCount),
      selected_roots: selectedRoots,
      task_evidence: { ...baseTask, session: activeSession, ...(cert === undefined ? {} : { scope_certificate: cert }) },
      ...(manifestVerified === undefined ? {} : { container_manifest_verified: manifestVerified }),
      stage_timings_ms: stageTimings,
      resource_vector: resourceVector
    });
    let rawEval = verifyDecodedDeliveryWithPlan(buildVerifyInput(verifiedCert));
    if (baseTask.contract.declared_scope.scope_kind === "frozen_authorized_subset" && manifest !== undefined) {
      const nextCert = buildVerifiedContainerScopeCertificate({
        contract: baseTask.contract, manifestStatus: manifest.status, manifestPins: manifest.pins,
        pendingRoundCount: manifest.pendingRoundCount, exposures: rawEval.exposures, observations: baseTask.observations, checkedThroughIso: input.as_of
      });
      if (updateCert) verifiedCert = nextCert;
      rawEval = verifyDecodedDeliveryWithPlan(buildVerifyInput(nextCert, manifest.status === "verified_complete"));
    }
    let receipt = reconcileAttachedReceiptWireBudget(deliveredPayload, rawEval.receipt, budget.max_encoded_bytes);
    if (passage !== undefined && receipt.within_wire_budget && !fitsPassageHandlerEnvelope(wire, passage, surface, enrichment, receipt, budget)) {
      receipt = { ...receipt, within_wire_budget: false };
    }
    return { ...rawEval, receipt };
  };

  const runEval = (): VerifiedDecodedDelivery =>
    evaluateCandidateDelivery(
      currentIndex, currentPreviews, currentMetadata, currentEnrichment, currentSurface,
      selectedRootIds, selectionDiagnostics?.candidate_count ?? currentIndex.entries.length, selectionDiagnostics, true
    );

  const captureCheckpoint = () => ({
    index: currentIndex, previews: new Map(currentPreviews), metadata: { ...currentMetadata },
    enrichment: currentEnrichment === undefined ? undefined : structuredClone(currentEnrichment),
    surface: currentSurface, selectedRootIds: [...selectedRootIds], diagnostics: selectionDiagnostics,
    poolByRoot: clonePoolByRoot(pool.byRoot)
  });
  const restoreCheckpoint = (cp: ReturnType<typeof captureCheckpoint>, restorePool: boolean) => {
    if (restorePool) restorePoolByRoot(pool.byRoot, cp.poolByRoot);
    currentIndex = cp.index; currentPreviews = cp.previews; currentMetadata = cp.metadata;
    currentEnrichment = cp.enrichment; currentSurface = cp.surface;
    selectedRootIds = cp.selectedRootIds; selectionDiagnostics = cp.diagnostics;
  };

  const initialCheckpoint = captureCheckpoint();
  if (preHydrated.addedRootIds.length > 0) {
    const preRepackBudget = Math.max(0, Math.min(64_000, availableLoopWork(input, cost, session.finalization_reserve)));
    const preCapN = Math.max(99, pool.byRoot.size);
    const preAnytime = {
      lower_bound_L: preCapN, upper_bound_U: preCapN, stop_reason: "budget_interrupted" as const,
      frontier_summary: { unsplit_nodes: preCapN, pruned_by_upper_bound: preCapN, pruned_by_shared_dominance: preCapN, max_frontier_ub: preCapN },
      encoder_fit_verified: false
    };
    const preRepacked = repackWithAcquiredCandidates({
      input, baseTask, originIndex: initialIndex, baseIndex: currentIndex, pool, incumbentRoots: selectedRootIds,
      budget, nonSourceEntries: pool.nonSourceEntries,
      cost, finalizationReserve: session.finalization_reserve, ...(manifest?.status === "verified_complete" ? { manifestPins: manifest.pins } : {}),
      addedRootIds: preHydrated.addedRootIds, newlyCoveredBytes: preHydrated.newlyCoveredBytes, trialAcquiredRootIds: acquiredRootIds,
      fitCandidate: (trial, selected, extraWorkOverride) => {
        const trialSurface = refreshMemberSurface(input, trial.index);
        const trialOverhead = {
          extraWorkUnits: extraWorkOverride ?? preRepackBudget,
          extraMemoryBytes: Math.max(1024, Math.min(budget.max_encoded_bytes * 4, input.budget.memory_bytes)),
          minStageMs: 99_999
        };
        return evaluateCandidateDelivery(
          trial.index, trial.previews, trial.metadata, trial.enrichment, trialSurface, selected, pool.byRoot.size,
          { anytime_bounds: preAnytime, candidate_count: pool.byRoot.size, selected_roots: selected, select_ms: 99_999 },
          false, session, trialOverhead
        ).receipt.within_wire_budget;
      }
    });
    if (!preRepacked.retainIncumbentBackup) {
      selectedRootIds = preRepacked.selectedRootIds; selectionDiagnostics = preRepacked.diagnostics;
      currentSurface = refreshMemberSurface(input, preRepacked.assembled.index); currentIndex = preRepacked.assembled.index;
      currentPreviews = preRepacked.assembled.previews; currentMetadata = preRepacked.assembled.metadata; currentEnrichment = preRepacked.assembled.enrichment;
    }
    session = initializeTaskObservationSession({
      maxObservationSteps: baseTask.max_observation_steps,
      remainingWorkUnits: remainingRequestWorkUnits(input, cost),
      finalizationReserve: finalReserve,
      cancelled: input.cancelled === true
    });
  }
  if (preHydrated.hitResourceLimit) {
    session = advanceTaskObservationSession(session, {
      action_key: "hydrate_caller_pinned",
      cost: 0,
      outcome: "resource_limited",
      newly_covered_bytes: preHydrated.newlyCoveredBytes,
      newly_admitted_count: preHydrated.addedRootIds.length
    });
  }
  let latestEval = runEval();
  while (!preHydrated.hitResourceLimit && session.remaining_steps > 0 && !session.cancelled && latestEval.plan.execution_status === "action_available") {
    const gap = pickNextObservationAction(latestEval.plan, session, latestEval.exposures, latestEval.directory_entries);
    if (gap === undefined || !checkObservationReservation(session, estimateActionWorkReserve(gap.legal_action)).allowed) break;
    const prevFitsBudget = latestEval.receipt.within_wire_budget;
    const stepBackup = captureCheckpoint();
    const stepOutcome = executeGapAction({
      input, gap: gap.legal_action, pool, budgetMaxTokens: budget.max_total_tokens,
      memberIndex: currentSurface?.member_index, cost, finalizationReserve: session.finalization_reserve,
      effectiveAsOf: input.as_of ?? initialIndex.as_of
    });
    if (stepOutcome.outcome === "resource_limited") {
      session = advanceTaskObservationSession(session, {
        action_key: gap.action_key, cost: stepOutcome.workCost, outcome: "resource_limited",
        action_kind: gap.legal_action.kind, newly_covered_bytes: 0, newly_admitted_count: 0
      });
      restoreCheckpoint(stepBackup, true);
      latestEval = runEval();
      break;
    }
    let repackWork = 0;
    let repackedAccepted = false;
    if (stepOutcome.outcome === "observed" && (stepOutcome.newlyCoveredBytes > 0 || stepOutcome.addedRootIds.length > 0)) {
      const maxRepackWork = Math.max(0, Math.min(64_000, availableLoopWork(input, cost, session.finalization_reserve)));
      const projectedSession = advanceTaskObservationSession(session, {
        action_key: gap.action_key, cost: Math.max(1, stepOutcome.workCost + maxRepackWork), outcome: stepOutcome.outcome,
        action_kind: gap.legal_action.kind, newly_covered_bytes: stepOutcome.newlyCoveredBytes, newly_admitted_count: stepOutcome.addedRootIds.length
      });
      const capN = Math.max(99, pool.byRoot.size);
      const worstCaseAnytime = {
        lower_bound_L: capN, upper_bound_U: capN, stop_reason: "budget_interrupted" as const,
        frontier_summary: { unsplit_nodes: capN, pruned_by_upper_bound: capN, pruned_by_shared_dominance: capN, max_frontier_ub: capN },
        encoder_fit_verified: false
      };
      const trialAcquiredRootIds = new Set([...acquiredRootIds, ...stepOutcome.addedRootIds]);
      const repacked = repackWithAcquiredCandidates({
        input, baseTask, originIndex: initialIndex, baseIndex: currentIndex, pool, incumbentRoots: selectedRootIds,
        budget, nonSourceEntries: pool.nonSourceEntries,
        cost, finalizationReserve: session.finalization_reserve, ...(manifest?.status === "verified_complete" ? { manifestPins: manifest.pins } : {}),
        addedRootIds: stepOutcome.addedRootIds, newlyCoveredBytes: stepOutcome.newlyCoveredBytes, trialAcquiredRootIds,
        fitCandidate: (trial, selected, extraWorkOverride) => {
          const trialSurface = refreshMemberSurface(input, trial.index);
          const trialOverhead = {
            extraWorkUnits: extraWorkOverride ?? maxRepackWork,
            extraMemoryBytes: Math.max(1024, Math.min(budget.max_encoded_bytes * 4, input.budget.memory_bytes)),
            minStageMs: 99_999
          };
          return evaluateCandidateDelivery(
            trial.index, trial.previews, trial.metadata, trial.enrichment, trialSurface, selected, pool.byRoot.size,
            { anytime_bounds: worstCaseAnytime, candidate_count: pool.byRoot.size, selected_roots: selected, select_ms: 99_999 },
            false, projectedSession, trialOverhead
          ).receipt.within_wire_budget;
        }
      });
      repackWork = repacked.spentWork;
      if (repacked.retainIncumbentBackup) restorePoolByRoot(pool.byRoot, stepBackup.poolByRoot);
      else {
        repackedAccepted = true;
        for (const id of stepOutcome.addedRootIds) acquiredRootIds.add(id);
        selectedRootIds = repacked.selectedRootIds; selectionDiagnostics = repacked.diagnostics;
        currentSurface = refreshMemberSurface(input, repacked.assembled.index); currentIndex = repacked.assembled.index;
        currentPreviews = repacked.assembled.previews; currentMetadata = repacked.assembled.metadata; currentEnrichment = repacked.assembled.enrichment;
      }
    }
    if (stepOutcome.interruptedByResourceLimit === true) {
      if (!repackedAccepted) {
        restoreCheckpoint(stepBackup, true);
        session = advanceTaskObservationSession(session, {
          action_key: gap.action_key, cost: Math.max(1, stepOutcome.workCost + repackWork), outcome: "resource_limited",
          action_kind: gap.legal_action.kind, newly_covered_bytes: 0, newly_admitted_count: 0
        });
        latestEval = runEval();
        break;
      }
      session = advanceTaskObservationSession(session, {
        action_key: gap.action_key, cost: Math.max(1, stepOutcome.workCost + repackWork), outcome: "resource_limited",
        action_kind: gap.legal_action.kind, newly_covered_bytes: stepOutcome.newlyCoveredBytes, newly_admitted_count: stepOutcome.addedRootIds.length
      });
      latestEval = runEval();
      if (prevFitsBudget && !latestEval.receipt.within_wire_budget) {
        restoreCheckpoint(stepBackup, true);
        latestEval = runEval();
      }
      break;
    }
    session = advanceTaskObservationSession(session, {
      action_key: gap.action_key, cost: Math.max(1, stepOutcome.workCost + repackWork), outcome: stepOutcome.outcome,
      action_kind: gap.legal_action.kind, newly_covered_bytes: stepOutcome.newlyCoveredBytes, newly_admitted_count: stepOutcome.addedRootIds.length
    });
    latestEval = runEval();
    if (prevFitsBudget && !latestEval.receipt.within_wire_budget) {
      restoreCheckpoint(stepBackup, true);
      latestEval = runEval();
    }
  }

  if (currentIndex !== initialIndex) {
    if (!latestEval.receipt.within_wire_budget) {
      restoreCheckpoint(initialCheckpoint, false);
      latestEval = runEval();
    } else {
      const prevRevisionBytes = committedRevisionRetentionBytes(initialIndex);
      const transferred = transferPreparedIndexStateWithRollback(initialIndex, currentIndex);
      const retentionDelta = Math.max(0, committedRevisionRetentionBytes(transferred.index) - prevRevisionBytes);
      const snap = cost.snapshot();
      const fitsMemory = snap.native_bytes + snap.charged_retained_bytes + retentionDelta <= input.budget.memory_bytes;
      const trialEval = evaluateCandidateDelivery(
        transferred.index,
        currentPreviews,
        currentMetadata,
        currentEnrichment,
        currentSurface,
        selectedRootIds,
        selectionDiagnostics?.candidate_count ?? transferred.index.entries.length,
        selectionDiagnostics,
        true,
        undefined,
        retentionDelta > 0 ? { extraWorkUnits: 0, extraMemoryBytes: retentionDelta, minStageMs: 0 } : undefined
      );
      if (!fitsMemory || !trialEval.receipt.within_wire_budget) {
        transferred.rollback();
        restoreCheckpoint(initialCheckpoint, false);
        latestEval = runEval();
      } else {
        if (retentionDelta > 0) {
          cost.add("index", { charged_retained_bytes: retentionDelta });
        }
        currentIndex = transferred.index;
        latestEval = runEval();
      }
    }
  }
  if (!latestEval.receipt.within_wire_budget && currentSurface !== undefined) {
    currentSurface = undefined;
    latestEval = runEval();
  }
  if (!latestEval.receipt.within_wire_budget) {
    discardPreparedIndexState(currentIndex);
    throw pageResourceRefusal({
      message: "Recall output budget cannot carry its required public envelope",
      available_bytes: budget.max_encoded_bytes,
      required_bytes: latestEval.receipt.resource_vector.wire_bytes
    });
  }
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
  priorReceipt?: Pick<TaskDeliveryReceipt, "request_digest" | "program_kind" | "selector_mode" | "candidate_count" | "selected_roots">
    & Partial<Pick<TaskDeliveryReceipt, "anytime_bounds" | "stage_timings_ms" | "resource_vector">>;
  verifiedScopeCertificate?: ScopeCertificate;
  verifiedSession?: TaskObservationSession;
  maxEncodedBytes: number;
  maxTotalTokens: number;
  pageBudget: number;
  providerCalls: number | null;
}>): TaskDeliveryReceipt {
  const { payload, companionWire, priorReceipt } = params;
  const isPassage = "response_view" in payload && payload.response_view === "passage";
  // Evaluate base row/span budget first with wire_bytes=0 so initial.within_wire_budget captures extracted.within_budget_rows.
  const baseReceipt = verifyDecodedDeliveryWithPlan({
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
      wire_bytes: 0,
      max_encoded_bytes: params.maxEncodedBytes,
      max_total_tokens: params.maxTotalTokens,
      max_total_tokens_unit: "utf8_bytes",
      delivered_slot_count: "items" in payload ? payload.items.length : payload.results.length,
      page_budget: params.pageBudget,
      work_units_spent: priorReceipt?.resource_vector?.work_units_spent ?? 0,
      memory_bytes_spent: priorReceipt?.resource_vector?.memory_bytes_spent ?? 0,
      native_bytes_read: priorReceipt?.resource_vector?.native_bytes_read ?? 0,
      provider_calls: params.providerCalls,
      garden_enqueue: 0,
      open_actions_taken: params.verifiedSession?.steps_taken ?? priorReceipt?.resource_vector?.open_actions_taken ?? 0
    }
  }).receipt;
  return reconcileAttachedReceiptWireBudget(payload, baseReceipt, params.maxEncodedBytes);
}

function queryContainerManifest(
  input: ConditionalFieldRecallRequest,
  task: RecallTaskEvidenceContext,
  cost: RequestCostLedger,
  finalizationReserve: number
): ContainerInventoryManifest | undefined {
  if (
    task.contract.declared_scope.scope_kind !== "frozen_authorized_subset"
    || input.readers.containerInventory === undefined
    || input.authorized_scopes === undefined
  ) {
    return undefined;
  }
  const available = availableLoopWork(input, cost, finalizationReserve);
  const snap = cost.snapshot();
  const availableBytes = Math.max(0, input.budget.memory_bytes - snap.native_bytes - snap.charged_retained_bytes);
  if (available < 1 || availableBytes < 24) {
    return {
      status: "open",
      domainId: task.contract.declared_scope.domain_id,
      pins: [],
      pendingRoundCount: 0,
      rowsRead: 0,
      bytesRead: 0,
      reason: "resource_limited"
    };
  }
  const manifest = input.readers.containerInventory({
    workspaceId: input.workspace_id, domainId: task.contract.declared_scope.domain_id,
    authorizedScopes: input.authorized_scopes, proposedPins: task.contract.declared_scope.authorized_inventory_pins,
    workLimit: available, nativeByteLimit: availableBytes
  });
  const manifestWork = Math.min(available, Math.max(0, manifest.rowsRead));
  cost.add("payload", {
    budget_work: manifestWork,
    native_visits: manifest.rowsRead,
    native_rows: manifest.rowsRead,
    native_bytes: manifest.bytesRead
  });
  if (manifestWork > 0) cost.addFieldBudgetWork(manifestWork);
  return manifest;
}

function clonePoolByRoot(source: ReadonlyMap<string, PoolSlot>): Map<string, PoolSlot> {
  const copy = new Map<string, PoolSlot>();
  for (const [k, v] of source) {
    copy.set(k, {
      ...v,
      ...(v.metadata === undefined ? {} : { metadata: { ...v.metadata } }),
      ...(v.extra_fragments === undefined ? {} : { extra_fragments: v.extra_fragments.map((f) => ({ ...f })) })
    });
  }
  return copy;
}

function restorePoolByRoot(target: Map<string, PoolSlot>, backup: ReadonlyMap<string, PoolSlot>): void {
  target.clear();
  for (const [k, v] of backup) target.set(k, v);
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
  const deliveredSourceEntries = index.entries.flatMap((entry, idx) =>
    entry.target.kind === "source_evidence"
      ? [{ label: `R${String(idx + 1).padStart(2, "0")}`, rootId: entry.target.root_id }]
      : []
  );
  return input.readers.renderMemberIndex({
    deliveredRootIds: deliveredSourceEntries.map((entry) => entry.rootId),
    deliveredSourceEntries,
    shownCount: index.entries.length,
    isPassage: input.response_view === "passage"
  });
}

function repackWithAcquiredCandidates(params: Readonly<{
  input: ConditionalFieldRecallRequest; baseTask: RecallTaskEvidenceContext; originIndex: InformationIndex; baseIndex: InformationIndex;
  pool: Readonly<{ byRoot: Map<string, PoolSlot>; nonSourceEntries: IndexEntry[] }>;
  incumbentRoots: readonly string[];
  budget: Readonly<{ max_total_tokens: number; max_encoded_bytes: number }>;
  nonSourceEntries: readonly IndexEntry[];
  cost: RequestCostLedger;
  finalizationReserve: number;
  manifestPins?: readonly import("@do-soul/alaya-protocol").ScopeInventoryPin[];
  addedRootIds: readonly string[];
  newlyCoveredBytes: number;
  trialAcquiredRootIds: ReadonlySet<string>;
  fitCandidate: (trial: ReturnType<typeof assembleCandidateIndex>, selectedRootIds: readonly string[], extraWorkOverride?: number) => boolean;
}>) {
  const {
    input, baseTask, originIndex, baseIndex, pool, incumbentRoots, budget, nonSourceEntries, cost, finalizationReserve,
    manifestPins, addedRootIds, newlyCoveredBytes, trialAcquiredRootIds, fitCandidate
  } = params;
  const maxSourceSlots = Math.max(0, input.budget.page_budget - nonSourceEntries.length);
  const remainingWork = Math.max(0, Math.min(64_000, availableLoopWork(input, cost, finalizationReserve)));
  const selectorWork = addedRootIds.length > 0
    ? (remainingWork >= 3 ? Math.min(4_000, remainingWork - 1) : 0)
    : (remainingWork >= 2 ? Math.min(4_000, remainingWork) : 0);
  if (maxSourceSlots === 0 || (selectorWork < 2 && !(addedRootIds.length > 0 || newlyCoveredBytes > 0))) {
    const fallbackRoots = maxSourceSlots === 0 ? ([] as string[]) : [...incumbentRoots];
    return {
      selectedRootIds: fallbackRoots,
      assembled: assembleCandidateIndex(originIndex, baseIndex, pool, fallbackRoots, nonSourceEntries),
      diagnostics: { candidate_count: pool.byRoot.size, selected_roots: fallbackRoots, select_ms: 0 },
      spentWork: 0,
      retainIncumbentBackup: maxSourceSlots > 0
    };
  }
  const byCandId = new Map<string, PoolSlot>(), candByRoot = new Map<string, PackCandidatePassage>();
  const candidates: PackCandidatePassage[] = [...pool.byRoot.values()].map((slot, pos) => {
    const t = slot.entry.target as Extract<IndexEntry["target"], { kind: "source_evidence" }>;
    const intervals = [{ workspace_id: t.workspace_id, root_id: t.root_id, source_version: t.source_version, content_digest: t.content_digest, start_byte: slot.start_byte, end_byte: slot.end_byte }];
    const baseObligations = collectCandidateObligationIds({ intervals, workspaceId: input.workspace_id, taskEvidence: baseTask, ...(manifestPins === undefined ? {} : { manifestPins }) });
    const cand: PackCandidatePassage = {
      candidate_id: `cand-loop-${pos}`, root_id: t.root_id, source_version: t.source_version, content_digest: t.content_digest,
      intervals, unlocked_component_ids: [], access_position: pos,
      obligation_ids: baseObligations.length === 0 && trialAcquiredRootIds.has(t.root_id) ? [`acquired:${t.root_id}`] : baseObligations
    };
    byCandId.set(cand.candidate_id, slot); candByRoot.set(t.root_id, cand);
    return cand;
  });
  const startedAt = performance.now();
  let spentWork = 0;
  let selection: ReturnType<typeof selectJointIntervalUnionPack> | undefined;
  let selectedRootIds: string[] = [];
  if (selectorWork >= 2) {
    const incumbentIds = incumbentRoots.flatMap((r) => { const c = candByRoot.get(r); return c === undefined ? [] : [c.candidate_id]; });
    const repackMeter = new SourceSemanticResourceLedger({
      work_units: selectorWork,
      memory_bytes: Math.max(1024, Math.min(budget.max_encoded_bytes * 4, input.budget.memory_bytes))
    });
    selection = selectJointIntervalUnionPack({
      candidates, max_slots: maxSourceSlots, max_source_bytes: budget.max_total_tokens,
      ...(incumbentIds.length === 0 ? {} : { incumbent_candidate_ids: incumbentIds }),
      task_context: {
        contract: baseTask.contract, observations: baseTask.observations,
        ...(baseTask.equality_edges === undefined ? {} : { equality_edges: baseTask.equality_edges }),
        ...(baseTask.difference_edges === undefined ? {} : { difference_edges: baseTask.difference_edges }),
        ...(baseTask.guard_constraints === undefined ? {} : { guard_constraints: baseTask.guard_constraints }),
        ...(baseTask.scope_certificate === undefined ? {} : { scope_certificate: baseTask.scope_certificate })
      },
      fit_pack: (selected) => {
        const assemblyWork = Math.max(1, selected.length);
        if (repackMeter.work < assemblyWork) return false;
        repackMeter.charge(assemblyWork, 0, "repack fit_pack candidate assembly");
        const selectedRoots = selected.map((c) => c.root_id);
        const trial = assembleCandidateIndex(originIndex, baseIndex, pool, selectedRoots, nonSourceEntries);
        const verifyWork = Math.max(1, selectedRoots.length + 1);
        if (repackMeter.work < verifyWork) {
          if (repackMeter.work > 0) repackMeter.charge(repackMeter.work, 0, "repack fit_pack exhausted");
          return false;
        }
        repackMeter.charge(verifyWork, 0, "repack fit_pack receipt verification");
        try { return fitCandidate(trial, selectedRoots); }
        catch { return false; }
      },
      meter: repackMeter
    });
    if (repackMeter.spentWork > 0) {
      cost.add("index", { budget_work: repackMeter.spentWork });
      cost.addFieldBudgetWork(repackMeter.spentWork);
      spentWork += repackMeter.spentWork;
    }
    selectedRootIds = selection.selected_candidate_ids.flatMap((id) => {
      const t = byCandId.get(id)?.entry.target;
      return t?.kind === "source_evidence" ? [t.root_id] : [];
    });
  }
  const needsIncrementalFallback = (addedRootIds.length > 0 || newlyCoveredBytes > 0)
    && (selectorWork < 2 || (selection?.anytime_bounds?.stop_reason === "budget_interrupted"
      && addedRootIds.some((id) => !selectedRootIds.includes(id))));
  if (needsIncrementalFallback) {
    const baseKeep = (selectedRootIds.length > 0 ? selectedRootIds : incumbentRoots)
      .filter((r) => pool.byRoot.has(r)).slice(0, maxSourceSlots);
    const incrementalRoots = [...baseKeep];
    for (const id of addedRootIds) {
      if (incrementalRoots.length >= maxSourceSlots) break;
      if (!incrementalRoots.includes(id) && pool.byRoot.has(id)) incrementalRoots.push(id);
    }
    const incrementalCands = incrementalRoots.flatMap((r) => { const c = candByRoot.get(r); return c === undefined ? [] : [c]; });
    if (incrementalRoots.length > 0 && availableLoopWork(input, cost, finalizationReserve) >= 1
      && computeVersionedIntervalUnionBytes(incrementalCands, input.workspace_id) <= budget.max_total_tokens) {
      cost.add("index", { budget_work: 1 });
      cost.addFieldBudgetWork(1);
      spentWork += 1;
      const trial = assembleCandidateIndex(originIndex, baseIndex, pool, incrementalRoots, nonSourceEntries);
      let fits = false;
      try { fits = fitCandidate(trial, incrementalRoots, 0); } catch { fits = false; }
      if (fits) {
        return {
          selectedRootIds: incrementalRoots, assembled: trial,
          diagnostics: { candidate_count: pool.byRoot.size, selected_roots: incrementalRoots, select_ms: Math.max(0, performance.now() - startedAt) },
          spentWork, retainIncumbentBackup: false
        };
      }
    }
  }
  const retainIncumbentBackup = selection === undefined || (selection.used_incumbent_fallback && selectedRootIds.length === 0 && incumbentRoots.length > 0);
  const finalRoots = selection === undefined ? [...incumbentRoots] : selectedRootIds;
  return {
    selectedRootIds: finalRoots, assembled: assembleCandidateIndex(originIndex, baseIndex, pool, finalRoots, nonSourceEntries),
    diagnostics: { ...(selection?.anytime_bounds === undefined ? {} : { anytime_bounds: selection.anytime_bounds }), candidate_count: candidates.length, selected_roots: finalRoots, select_ms: Math.max(0, performance.now() - startedAt) },
    spentWork, retainIncumbentBackup
  };
}

function fitsPassageHandlerEnvelope(
  wire: SoulMemorySearchResponseWire,
  passage: SoulRecallPassageResponse,
  surface: ObserverMemberIndexSurface | undefined,
  enrichment: Readonly<Record<string, PassageItemEnrichment>> | undefined,
  receipt: TaskDeliveryReceipt,
  budget: Readonly<{ max_total_tokens: number; max_encoded_bytes: number }>
): boolean {
  const envelope = { ...passage, task_delivery_receipt: receipt };
  if (Buffer.byteLength(renderPassageRecallText(envelope), "utf8") > budget.max_encoded_bytes) return false;
  if (enrichment !== undefined) {
    const baseUsedRowBytes = wire.results.reduce((sum, row) => sum + row.budget_state.token_estimate, 0);
    const remainingRowBytes = Math.max(0, budget.max_total_tokens - baseUsedRowBytes);
    const enrichCharge = passageEnrichmentRowCharge({
      enrichment,
      jsonBytes: Buffer.byteLength(JSON.stringify(passage), "utf8"),
      projectBaselineJsonBytes: (addressOnly) =>
        Buffer.byteLength(JSON.stringify(projectPassageRecallResponse(wire, buildProjectionOpts(addressOnly, surface))), "utf8")
    });
    if (enrichCharge > remainingRowBytes) return false;
  }
  return true;
}

function assembleCandidateIndex(
  originIndex: InformationIndex,
  baseIndex: InformationIndex,
  pool: Readonly<{ byRoot: Map<string, PoolSlot>; nonSourceEntries: IndexEntry[] }>,
  selectedRootIds: readonly string[],
  nonSourceOverride?: readonly IndexEntry[]
) {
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
  const rawIndex: InformationIndex = {
    ...baseIndex, entries,
    representation: { ...baseIndex.representation, ...(entries.length > 1 ? { disclosure_codec: "page_delta" as const } : {}) }
  };
  const index = previewPreparedIndexContinuation(originIndex, rawIndex);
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

function buildResourceVector(input: ConditionalFieldRecallRequest, budget: Readonly<{ max_encoded_bytes: number; max_total_tokens: number }>, cost: RequestCostLedger, openActionsTaken: number) {
  const actual = cost.snapshot();
  const workUnitsSpent = cost.totalBudgetWork() ?? Object.values(actual.phases).reduce((s, ph) => s + (ph?.budget_work ?? 0), 0);
  return {
    max_encoded_bytes: budget.max_encoded_bytes, max_total_tokens: budget.max_total_tokens, max_total_tokens_unit: "utf8_bytes" as const,
    page_budget: input.budget.page_budget, work_units_spent: Math.max(0, Math.trunc(workUnitsSpent)),
    memory_bytes_spent: Math.max(0, Math.trunc(actual.charged_retained_bytes)), native_bytes_read: Math.max(0, Math.trunc(actual.native_bytes)),
    provider_calls: input.prepared_query?.receipt.external_api_attempts === null ? null : Math.max(0, input.prepared_query?.receipt.external_api_attempts ?? 0),
    garden_enqueue: 0 as const, open_actions_taken: openActionsTaken
  };
}
