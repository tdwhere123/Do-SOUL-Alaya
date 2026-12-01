import {
  projectCompactRecallResponse,
  projectPassageRecallResponse,
  type InformationIndex,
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
import { advanceTaskObservationSession, checkObservationReservation } from "../observation/task-gap-operator.js";
import { estimateActionWorkReserve } from "../observation/task-observation-session.js";
import {
  buildVerifiedContainerScopeCertificate,
  initializeTaskObservationSession,
  pickNextObservationAction,
  reconcileAttachedReceiptWireBudget
} from "../observation/task-observation-loop.js";
import type { ConditionalFieldExecutionReceipt } from "./conditional-field-execution-receipt.js";
import { issuedDeliveryIdOf, preparedDeliveryId } from "./index-continuation.js";
import type { PassageItemEnrichment } from "./passage-match-enrichment.js";
import { attachIndexSurfaces, captureIndexPassageEnrichment, captureIndexPreviews, captureIndexSourceMetadata, committedRevisionRetentionBytes, discardPreparedIndexState, transferPreparedIndexStateWithRollback } from "./recall-index-commit.js";
import { deliveryBudgetOf, framingReserve, pageResourceRefusal } from "./recall-page-fit.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import type { RequestCostLedger } from "./request-cost-ledger.js";
import {
  buildInitialPool,
  buildProjectionOpts,
  buildResourceVector,
  buildStageTimings,
  buildWireForAssembly,
  clonePoolByRoot,
  fitsPassageHandlerEnvelope,
  refreshMemberSurface,
  repackWithAcquiredCandidates,
  restorePoolByRoot,
  wirePreservesPlannedEntries
} from "./task-evidence-loop-repack.js";
import { readSelectionDiagnostics, recordSelectionDiagnostics } from "./task-evidence-page-selection.js";
import { availableLoopWork, hydrateCallerPinnedObservations, remainingRequestWorkUnits } from "./task-pinned-hydration.js";
import { executeGapAction } from "./task-observation-actions.js";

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
  const entrySnap = cost.snapshot();
  const releasedPreLoopNativeBytes =
    (entrySnap.phases.acquire?.native_bytes ?? 0) +
    entrySnap.phases.observe.native_bytes +
    entrySnap.phases.seed.native_bytes +
    entrySnap.phases.adjacency.native_bytes +
    entrySnap.phases.measurement.native_bytes +
    entrySnap.phases.payload.native_bytes;
  const budget = deliveryBudgetOf(input);
  const finalReserve = framingReserve(input.budget.page_budget);
  const manifest = queryContainerManifest(input, baseTask, cost, finalReserve, releasedPreLoopNativeBytes);
  const pool = buildInitialPool(initialIndex, input);
  let selectionDiagnostics = readSelectionDiagnostics(initialIndex);
  const evaluatedPins = new Set(selectionDiagnostics?.evaluated_pins ?? []);
  const acquiredRootIds = new Set<string>();
  const preHydrated = baseTask.mode === "select" && input.readers.sourceRoot !== undefined && input.cancelled !== true
    ? hydrateCallerPinnedObservations({
        input,
        observations: baseTask.observations,
        equalityEdges: baseTask.equality_edges,
        differenceEdges: baseTask.difference_edges,
        guardConstraints: baseTask.guard_constraints,
        pool,
        budgetMaxTokens: budget.max_total_tokens,
        cost,
        finalReserve,
        effectiveAsOf: input.as_of ?? initialIndex.as_of,
        excludedPins: evaluatedPins,
        releasedPreLoopNativeBytes
      })
    : { addedRootIds: [] as string[], newlyCoveredBytes: 0, hitResourceLimit: false };
  for (const id of preHydrated.addedRootIds) acquiredRootIds.add(id);
  const effectiveDeliveryIdFor = (idx: InformationIndex): string =>
    (pendingRequestDigest !== undefined ? preparedDeliveryId(pendingRequestDigest, idx) : issuedDeliveryIdOf(idx)) ?? deliveryId;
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
  const initialWire = buildWireForAssembly(
    initialIndex, currentPreviews, currentMetadata, currentSurface,
    budget.max_total_tokens, effectiveDeliveryIdFor(initialIndex), input.governance
  );
  let selectedRootIds = [
    ...new Set(
      initialWire.results.flatMap((r) =>
        r.payload_available === true && r.target.kind === "source_evidence" ? [r.target.root_id] : []
      )
    )
  ];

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
    if (idx !== initialIndex && !wirePreservesPlannedEntries(idx, wire)) {
      receipt = { ...receipt, within_wire_budget: false };
    }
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
      input, baseTask, originIndex: initialIndex, baseIndex: currentIndex, baseEnrichment: currentEnrichment, pool, incumbentRoots: selectedRootIds,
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
    const exhaust = Math.max(0, session.total_budget - session.spent_budget - session.finalization_reserve);
    session = {
      ...session,
      spent_budget: session.spent_budget + exhaust,
      remaining_budget: Math.max(0, session.total_budget - (session.spent_budget + exhaust))
    };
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
      effectiveAsOf: input.as_of ?? initialIndex.as_of,
      releasedPreLoopNativeBytes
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
        input, baseTask, originIndex: initialIndex, baseIndex: currentIndex, baseEnrichment: currentEnrichment, pool, incumbentRoots: selectedRootIds,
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
      const fitsMemory = Math.max(0, snap.native_bytes - releasedPreLoopNativeBytes) + snap.charged_retained_bytes + retentionDelta <= input.budget.memory_bytes;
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
  finalizationReserve: number,
  releasedPreLoopNativeBytes = 0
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
  const availableBytes = Math.max(
    0,
    input.budget.memory_bytes - Math.max(0, snap.native_bytes - releasedPreLoopNativeBytes) - snap.charged_retained_bytes
  );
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
