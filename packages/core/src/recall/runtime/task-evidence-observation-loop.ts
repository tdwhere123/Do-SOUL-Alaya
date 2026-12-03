import {
  SourceSemanticResourceExhausted,
  SourceSemanticResourceLedger,
  type InformationIndex,
  type RecallTaskEvidenceContext,
  type ScopeCertificate,
  type SoulMemorySearchResponseWire
} from "@do-soul/alaya-protocol";
import type { ObserverMemberIndexSurface } from "../conditional-field/observers/observe-ports.js";
import { verifyDecodedDeliveryWithPlan, type VerifiedDecodedDelivery } from "../observation/delivery-receipt-verifier.js";
import { framedReceiptRepriceWork, repriceFramedReceipt } from "../observation/delivery-receipt-framing.js";
import { advanceTaskObservationSession } from "../observation/task-gap-operator.js";
import {
  decodedDeliveryProgress,
  navigationActionIdentity,
  settleFinalObservationDelivery,
  type ObservationDeliveryAttempt
} from "../observation/task-navigation-settlement.js";
import {
  buildVerifiedContainerScopeCertificate,
  initializeTaskObservationSession,
  pickNextObservationAction
} from "../observation/task-observation-loop.js";
import type { ConditionalFieldExecutionReceipt } from "./conditional-field-execution-receipt.js";
import { issuedDeliveryIdOf, preparedDeliveryId } from "./index-continuation.js";
import type { PassageItemEnrichment } from "./passage-match-enrichment.js";
import { attachIndexSurfaces, captureIndexPassageEnrichment, captureIndexPreviews, captureIndexSourceMetadata, discardPreparedIndexState, preparedIndexRevisionDelta, transferPreparedIndexStateWithRollback } from "./recall-index-commit.js";
import { deliveryBudgetOf, framingInterruption, framingReserve, pageResourceRefusal } from "./recall-page-fit.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import type { RequestCostLedger } from "./request-cost-ledger.js";
import type { sourceNominationCoordinates } from "./source-delivery-prefix.js";
import {
  buildInitialPool,
  buildProjectionOpts,
  buildResourceVector,
  buildStageTimings,
  clonePoolByRoot,
  refreshMemberSurface,
  repackWithAcquiredCandidates,
  restorePoolByRoot,
  wirePreservesPlannedEntries
} from "./task-evidence-loop-repack.js";
import { createRecallVerificationMeter, queryContainerManifest, verifyFinalRecallDeliveryReceipt, withRecallVerificationMeter } from "./task-evidence-loop-verify.js";
import { readSelectionDiagnostics, recordSelectionDiagnostics } from "./task-evidence-page-selection.js";
import { availableLoopWork, hydrateCallerPinnedObservations, remainingLoopMemoryBytes, remainingRequestWorkUnits } from "./task-pinned-hydration.js";
import { executeGapAction } from "./task-observation-actions.js";
import { projectCompactRecallWithinAllowance, projectRecallPassageWithinAllowance } from "./recall-final-projection.js";
import { encodeRecallAssembly } from "./recall-page-encoding.js";
import { RecallEnvelopeFraming } from "./recall-envelope-framing.js";
import { admitTaskDeliveryRetention } from "./task-delivery-retention.js";

export { verifyFinalRecallDeliveryReceipt };

type TaskObservationSession = NonNullable<RecallTaskEvidenceContext["session"]>;
type TrialDelivery = VerifiedDecodedDelivery | Readonly<{
  receipt?: never;
  verification_refusal: SourceSemanticResourceExhausted;
  verification_interruption: "work" | "memory";
}>;

function constructedDelivery(trial: TrialDelivery): VerifiedDecodedDelivery {
  if (trial.receipt !== undefined) return trial;
  throw framingInterruption(trial.verification_interruption, undefined, trial.verification_refusal);
}

export type TaskObservationLoopResult = Readonly<{
  index: InformationIndex;
  execution_receipt: ConditionalFieldExecutionReceipt;
  surface?: ObserverMemberIndexSurface;
}>;

/** Executes Core's bounded snapshot-consistent observation continuation loop over legal actions. */
export function runTaskEvidenceObservationLoop(params: Readonly<{
  input: ConditionalFieldRecallRequest;
  sourceNominationCoordinates?: ReturnType<typeof sourceNominationCoordinates>;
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
  let releasedPreLoopNativeBytes =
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
  const initialSeedRootIds = new Set(pool.byRoot.keys());
  let selectionDiagnostics = readSelectionDiagnostics(initialIndex);
  const evaluatedPins = new Set(selectionDiagnostics?.evaluated_pins ?? []);
  const acquiredRootIds = new Set<string>();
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
  let currentMetadata = captureIndexSourceMetadata(initialIndex);
  let currentEnrichment = captureIndexPassageEnrichment(initialIndex);
  let selectedRootIds: readonly string[] = [];
  let currentAssemblyBytes = 0;
  let peakVerifyWork = 0;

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
    worstCaseOverhead?: Readonly<{ extraWorkUnits: number; extraMemoryBytes: number; minStageMs: number }>,
    trialMeter?: SourceSemanticResourceLedger,
    reservedWork = 0
  ): TrialDelivery => {
    const activeSession = sessionOverride ?? session;
    const actual = cost.snapshot();
    const baseTimings = buildStageTimings(actual, diag?.select_ms ?? 0);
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
    const verifyPool = trialMeter === undefined
      ? createRecallVerificationMeter({
        work_units: Math.max(0, remainingRequestWorkUnits(input, cost) - reservedWork),
        memory_bytes: idx === initialIndex ? Math.max(0, input.budget.memory_bytes - actual.retained_bytes_current)
          : remainingLoopMemoryBytes(input, cost, releasedPreLoopNativeBytes)
      })
      : new SourceSemanticResourceLedger(trialMeter.remaining());
    let wire: SoulMemorySearchResponseWire | undefined;
    let passage: ReturnType<typeof projectRecallPassageWithinAllowance> | undefined;
    let deliveredPayload: SoulMemorySearchResponseWire | NonNullable<typeof passage> | ReturnType<typeof projectCompactRecallWithinAllowance> | undefined;
    const projectionOpts = buildProjectionOpts(enrichment, surface);
    const buildVerifyInput = (
      cert: ScopeCertificate | undefined,
      manifestVerified: boolean | undefined,
      meter: SourceSemanticResourceLedger,
      rv: typeof resourceVector
    ) => ({
      wire: passage ?? wire!,
      ...(passage === undefined ? {} : { companion_wire: wire }),
      companion_projection_options: projectionOpts,
      workspace_id: input.workspace_id, request_digest: requestDigest, snapshot_id: idx.snapshot_id,
      program_kind: input.enumeration_policy ?? "native_query", selector_mode: baseTask.mode,
      ...(diag?.anytime_bounds === undefined ? {} : { anytime_bounds: diag.anytime_bounds }),
      candidate_count: Math.max(pool.byRoot.size, candCount),
      selected_roots: idx === initialIndex ? selectedRootIds : selectedRoots,
      task_evidence: { ...baseTask, session: activeSession, ...(cert === undefined ? {} : { scope_certificate: cert }) },
      ...(manifestVerified === undefined ? {} : { container_manifest_verified: manifestVerified }),
      stage_timings_ms: stageTimings,
      meter,
      ...(trialMeter === undefined ? {} : { sizing_only: true }),
      defer_seal: trialMeter === undefined,
      envelope: deliveredPayload,
      resource_vector: rv
    });
    try {
      try {
        wire = encodeRecallAssembly(idx, previews, metadata, budget.max_total_tokens,
          effectiveDeliveryIdFor(idx), input.governance, surface?.member_index, verifyPool);
        if (idx === initialIndex) {
          verifyPool.charge(1 + wire.results.length, 64 + wire.results.length * 32, "recall trial selected roots");
          selectedRootIds = [...new Set(wire.results.flatMap(row =>
            row.payload_available === true && row.target.kind === "source_evidence" ? [row.target.root_id] : []))];
        }
        passage = input.response_view === "passage" ? projectRecallPassageWithinAllowance(wire, projectionOpts, verifyPool) : undefined;
        deliveredPayload = input.response_view === "compact" ? projectCompactRecallWithinAllowance(wire, verifyPool) : passage ?? wire;
      } catch (error) {
        if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
        return { verification_refusal: error, verification_interruption: error.constraints?.memory === undefined ? "work" : "memory" };
      }
      let rawEval = withRecallVerificationMeter(verifyPool, (meter) =>
        verifyDecodedDeliveryWithPlan(buildVerifyInput(verifiedCert, undefined, meter,
          { ...resourceVector, work_units_spent: resourceVector.work_units_spent + verifyPool.spentWork })));
      if (rawEval.verification_interruption === undefined &&
        baseTask.contract.declared_scope.scope_kind === "frozen_authorized_subset" && manifest !== undefined
        && rawEval.verified_intervals !== undefined) {
        const nextCert = buildVerifiedContainerScopeCertificate({
          contract: baseTask.contract, manifestStatus: manifest.status, manifestPins: manifest.pins,
          pendingRoundCount: manifest.pendingRoundCount, exposures: rawEval.exposures, observations: baseTask.observations, checkedThroughIso: input.as_of
        });
        rawEval = withRecallVerificationMeter(verifyPool, (meter) => verifyDecodedDeliveryWithPlan(buildVerifyInput(
          nextCert,
          manifest.status === "verified_complete",
          meter,
          {
            ...resourceVector,
            work_units_spent: resourceVector.work_units_spent + verifyPool.spentWork
          }
        )));
        if (updateCert && rawEval.receipt.within_wire_budget) verifiedCert = nextCert;
      }
      let { receipt } = rawEval;
      if (idx !== initialIndex && wire !== undefined && !wirePreservesPlannedEntries(idx, wire)) {
        receipt = { ...receipt, within_wire_budget: false };
      }
      return { ...rawEval, receipt };
    } finally {
      if (trialMeter !== undefined) {
        trialMeter.charge(verifyPool.spentWork, 0, "repack receipt verification");
        trialMeter.spentBytes += verifyPool.spentBytes;
      } else if (verifyPool.spentWork > 0 || verifyPool.spentBytes > 0) {
        if (verifyPool.spentWork > peakVerifyWork) peakVerifyWork = verifyPool.spentWork;
        cost.add("payload", { budget_work: verifyPool.spentWork, charged_retained_bytes: verifyPool.spentBytes });
        cost.addFieldBudgetWork(verifyPool.spentWork);
      }
    }
  };

  const runEval = (reservedWork = 0): TrialDelivery =>
    evaluateCandidateDelivery(
      currentIndex, currentPreviews, currentMetadata, currentEnrichment, currentSurface,
      selectedRootIds, selectionDiagnostics?.candidate_count ?? currentIndex.entries.length, selectionDiagnostics, true,
      undefined, undefined, undefined, reservedWork
    );

  const captureCheckpoint = () => ({
    index: currentIndex, previews: currentPreviews, metadata: currentMetadata, enrichment: currentEnrichment,
    surface: currentSurface, selectedRootIds, diagnostics: selectionDiagnostics, certificate: verifiedCert,
    assemblyBytes: currentAssemblyBytes,
    poolByRoot: clonePoolByRoot(pool.byRoot)
  });
  const restoreCheckpoint = (cp: ReturnType<typeof captureCheckpoint>, restorePool: boolean) => {
    if (restorePool) restorePoolByRoot(pool.byRoot, cp.poolByRoot);
    currentIndex = cp.index; currentPreviews = cp.previews; currentMetadata = cp.metadata;
    currentEnrichment = cp.enrichment; currentSurface = cp.surface;
    selectedRootIds = cp.selectedRootIds; selectionDiagnostics = cp.diagnostics;
    verifiedCert = cp.certificate;
    cost.adjustRetainedBytes(cp.assemblyBytes - currentAssemblyBytes);
    currentAssemblyBytes = cp.assemblyBytes;
  };

  let initialTrial = runEval();
  if (initialTrial.receipt?.within_wire_budget !== true && currentSurface !== undefined) {
    currentSurface = undefined;
    initialTrial = runEval();
  }
  const initialEval = constructedDelivery(initialTrial);
  const initialCheckpoint = captureCheckpoint();
  let latestEval = initialEval;
  let stoppedOnCheckpoint = false;
  const finalizationWork = (receipt: VerifiedDecodedDelivery["receipt"]) =>
    framedReceiptRepriceWork(receipt) + 1 + RecallEnvelopeFraming.workForBytes(receipt.resource_vector.wire_bytes);
  // Deferred delivery re-verifies the issued page in executeCapturedRecall and
  // recall-usage-handlers (base + issued-span overlay) under the same request work budget.
  const postLoopFinalizationWork = (receipt: VerifiedDecodedDelivery["receipt"]) =>
    pendingRequestDigest === undefined
      ? finalizationWork(receipt)
      : finalizationWork(receipt) + peakVerifyWork * 3 + Math.min(2_048, peakVerifyWork);
  if (initialEval.receipt.within_wire_budget) {
    session = { ...session, finalization_reserve: Math.max(session.finalization_reserve, postLoopFinalizationWork(initialEval.receipt)) };
  }
  const beforeHydration = cost.snapshot().native_bytes;
  const preHydrated = baseTask.mode === "select" && input.readers.sourceRoot !== undefined && input.cancelled !== true
    ? hydrateCallerPinnedObservations({
        input, observations: baseTask.observations, equalityEdges: baseTask.equality_edges,
        differenceEdges: baseTask.difference_edges, guardConstraints: baseTask.guard_constraints,
        pool, budgetMaxTokens: budget.max_total_tokens, cost, finalReserve: session.finalization_reserve,
        effectiveAsOf: input.as_of ?? initialIndex.as_of, excludedPins: evaluatedPins, releasedPreLoopNativeBytes
      })
    : { addedRootIds: [] as string[], newlyCoveredBytes: 0, hitResourceLimit: false };
  for (const id of preHydrated.addedRootIds) acquiredRootIds.add(id);
  if (preHydrated.addedRootIds.length > 0 || preHydrated.newlyCoveredBytes > 0) {
    const preRepackBudget = Math.max(0, Math.min(96_000, availableLoopWork(input, cost, session.finalization_reserve)));
    const preCapN = Math.max(99, pool.byRoot.size);
    const preAnytime = {
      lower_bound_L: preCapN, upper_bound_U: preCapN, stop_reason: "budget_interrupted" as const,
      frontier_summary: { unsplit_nodes: preCapN, pruned_by_upper_bound: preCapN, pruned_by_shared_dominance: preCapN, max_frontier_ub: preCapN },
      encoder_fit_verified: false
    };
    const preRepacked = repackWithAcquiredCandidates({
      input, baseTask, originIndex: initialIndex, baseIndex: currentIndex,
      basePreviews: currentPreviews, baseMetadata: currentMetadata, baseEnrichment: currentEnrichment,
      baseFits: initialEval.receipt.within_wire_budget, pool, incumbentRoots: selectedRootIds,
      budget, nonSourceEntries: pool.nonSourceEntries,
      cost, releasedPreLoopNativeBytes, finalizationReserve: session.finalization_reserve, ...(manifest?.status === "verified_complete" ? { manifestPins: manifest.pins } : {}),
      addedRootIds: preHydrated.addedRootIds, newlyCoveredBytes: preHydrated.newlyCoveredBytes, trialAcquiredRootIds: acquiredRootIds, initialSeedRootIds,
      fitCandidate: (trial, selected, trialMeter) => {
        const trialSurface = refreshMemberSurface(input, trial.index);
        const trialOverhead = {
          extraWorkUnits: preRepackBudget,
          extraMemoryBytes: Math.max(1024, Math.min(budget.max_encoded_bytes * 4, input.budget.memory_bytes)),
          minStageMs: 99_999
        };
        const fit = evaluateCandidateDelivery(
          trial.index, trial.previews, trial.metadata, trial.enrichment, trialSurface, selected, pool.byRoot.size,
          { anytime_bounds: preAnytime, candidate_count: pool.byRoot.size, selected_roots: selected, select_ms: 99_999 },
          false, session, trialOverhead, trialMeter
        );
        if (fit.verification_refusal !== undefined) throw fit.verification_refusal;
        return fit.receipt?.within_wire_budget === true;
      }
    });
    if (preRepacked.assembled !== undefined) {
      currentAssemblyBytes = preRepacked.assembled.bytes;
      cost.adjustRetainedBytes(currentAssemblyBytes);
      selectedRootIds = preRepacked.selectedRootIds; selectionDiagnostics = preRepacked.diagnostics;
      currentSurface = refreshMemberSurface(input, preRepacked.assembled.index); currentIndex = preRepacked.assembled.index;
      currentPreviews = preRepacked.assembled.previews; currentMetadata = preRepacked.assembled.metadata; currentEnrichment = preRepacked.assembled.enrichment;
      const repackedEval = runEval(session.finalization_reserve);
      if (repackedEval.receipt?.within_wire_budget === true) latestEval = constructedDelivery(repackedEval);
      else {
        restoreCheckpoint(initialCheckpoint, true);
        releasedPreLoopNativeBytes += cost.snapshot().native_bytes - beforeHydration;
        stoppedOnCheckpoint = true;
      }
    } else {
      restoreCheckpoint(initialCheckpoint, true);
      releasedPreLoopNativeBytes += cost.snapshot().native_bytes - beforeHydration;
    }
    session = initializeTaskObservationSession({
      maxObservationSteps: baseTask.max_observation_steps,
      remainingWorkUnits: remainingRequestWorkUnits(input, cost),
      finalizationReserve: Math.max(session.finalization_reserve, postLoopFinalizationWork(latestEval.receipt)),
      cancelled: input.cancelled === true
    });
  }
  if (preHydrated.hitResourceLimit) {
    session = { ...session, resource_limited: true };
  }
  const initialProgress = decodedDeliveryProgress(latestEval);
  const observationAttempts: ObservationDeliveryAttempt[] = [];
  while (!stoppedOnCheckpoint && latestEval.plan.execution_status === "action_available") {
    const gap = pickNextObservationAction(latestEval.plan, session, latestEval.exposures, latestEval.directory_entries);
    if (gap === undefined) break;
    const actionIdentity = navigationActionIdentity(latestEval.directory_entries, [input.workspace_id])(gap.legal_action);
    const prevFitsBudget = latestEval.receipt.within_wire_budget;
    const stepBackupEval = latestEval;
    const stepBackup = captureCheckpoint();
    const beforeAction = cost.snapshot().native_bytes;
    const stepOutcome = executeGapAction({
      input, gap: gap.legal_action, pool, budgetMaxTokens: budget.max_total_tokens,
      memberIndex: currentSurface?.member_index, directoryAttribution: currentSurface?.directory_attribution_by_label,
      cost, finalizationReserve: session.finalization_reserve,
      effectiveAsOf: input.as_of ?? initialIndex.as_of,
      sourceNominationCoordinates: params.sourceNominationCoordinates,
      releasedPreLoopNativeBytes
    });
    const actionNativeDelta = Math.max(0, cost.snapshot().native_bytes - beforeAction);
    const retainedActionBytes = Math.min(actionNativeDelta, Math.max(0, stepOutcome.newlyCoveredBytes));
    const transientScanBytes = actionNativeDelta - retainedActionBytes;
    releasedPreLoopNativeBytes += transientScanBytes;
    let repackWork = 0;
    let repackedAccepted = false;
    if (stepOutcome.outcome === "observed" && (stepOutcome.newlyCoveredBytes > 0 || stepOutcome.addedRootIds.length > 0)) {
      const maxRepackWork = Math.max(0, Math.min(96_000, availableLoopWork(input, cost, session.finalization_reserve)));
      const projectedSession = advanceTaskObservationSession(session, {
        action_key: gap.action_key, attempt_identity: actionIdentity, cost: stepOutcome.workCost + maxRepackWork,
        outcome: stepOutcome.interruptedByResourceLimit ? "resource_limited" : "observed", action_kind: gap.legal_action.kind
      });
      const capN = Math.max(99, pool.byRoot.size);
      const worstCaseAnytime = {
        lower_bound_L: capN, upper_bound_U: capN, stop_reason: "budget_interrupted" as const,
        frontier_summary: { unsplit_nodes: capN, pruned_by_upper_bound: capN, pruned_by_shared_dominance: capN, max_frontier_ub: capN },
        encoder_fit_verified: false
      };
      const trialAcquiredRootIds = new Set([...acquiredRootIds, ...stepOutcome.addedRootIds]);
      const repacked = repackWithAcquiredCandidates({
        input, baseTask, originIndex: initialIndex, baseIndex: currentIndex,
        basePreviews: currentPreviews, baseMetadata: currentMetadata, baseEnrichment: currentEnrichment, baseFits: prevFitsBudget,
        pool, incumbentRoots: selectedRootIds,
        budget, nonSourceEntries: pool.nonSourceEntries,
        cost, releasedPreLoopNativeBytes, finalizationReserve: session.finalization_reserve, ...(manifest?.status === "verified_complete" ? { manifestPins: manifest.pins } : {}),
        addedRootIds: stepOutcome.addedRootIds, newlyCoveredBytes: stepOutcome.newlyCoveredBytes, trialAcquiredRootIds, initialSeedRootIds,
        fitCandidate: (trial, selected, trialMeter) => {
          const trialSurface = refreshMemberSurface(input, trial.index);
          const trialOverhead = {
            extraWorkUnits: maxRepackWork,
            extraMemoryBytes: Math.max(1024, Math.min(budget.max_encoded_bytes * 4, input.budget.memory_bytes)),
            minStageMs: 99_999
          };
          const fit = evaluateCandidateDelivery(
            trial.index, trial.previews, trial.metadata, trial.enrichment, trialSurface, selected, pool.byRoot.size,
            { anytime_bounds: worstCaseAnytime, candidate_count: pool.byRoot.size, selected_roots: selected, select_ms: 99_999 },
            false, projectedSession, trialOverhead, trialMeter
          );
          if (fit.verification_refusal !== undefined) throw fit.verification_refusal;
          return fit.receipt?.within_wire_budget === true;
        }
      });
      repackWork = repacked.spentWork;
      if (repacked.assembled === undefined) {
        restorePoolByRoot(pool.byRoot, stepBackup.poolByRoot);
      } else {
        repackedAccepted = true;
        currentAssemblyBytes = repacked.assembled.bytes;
        cost.adjustRetainedBytes(currentAssemblyBytes);
        selectedRootIds = repacked.selectedRootIds; selectionDiagnostics = repacked.diagnostics;
        currentSurface = refreshMemberSurface(input, repacked.assembled.index); currentIndex = repacked.assembled.index;
        currentPreviews = repacked.assembled.previews; currentMetadata = repacked.assembled.metadata; currentEnrichment = repacked.assembled.enrichment;
      }
    }
    const outcome = stepOutcome.interruptedByResourceLimit === true ? "resource_limited" : stepOutcome.outcome;
    if (outcome === "resource_limited" && !repackedAccepted) restoreCheckpoint(stepBackup, true);
    if (!repackedAccepted) releasedPreLoopNativeBytes += retainedActionBytes;
    session = advanceTaskObservationSession(session, {
      action_key: gap.action_key, attempt_identity: actionIdentity, cost: stepOutcome.workCost + repackWork,
      outcome, action_kind: gap.legal_action.kind
    });
    const evaluated = runEval(session.finalization_reserve);
    if (prevFitsBudget && evaluated.receipt?.within_wire_budget !== true) {
      restoreCheckpoint(stepBackup, true);
      if (repackedAccepted) {
        cost.adjustRetainedBytes(-stepBackup.assemblyBytes);
        releasedPreLoopNativeBytes += retainedActionBytes;
      }
      latestEval = stepBackupEval;
      stoppedOnCheckpoint = true;
      break;
    }
    latestEval = constructedDelivery(evaluated);
    session = { ...session, finalization_reserve: Math.max(session.finalization_reserve, postLoopFinalizationWork(latestEval.receipt)) };
    if (repackedAccepted) {
      cost.adjustRetainedBytes(-stepBackup.assemblyBytes);
      for (const id of stepOutcome.addedRootIds) acquiredRootIds.add(id);
    }
    if (outcome === "observed" || (outcome === "resource_limited" && repackedAccepted)) {
      observationAttempts.push({ action_key: gap.action_key, outcome, progress: decodedDeliveryProgress(latestEval) });
    }
  }

  if (currentIndex !== initialIndex) {
    if (!latestEval.receipt.within_wire_budget) {
      restoreCheckpoint(initialCheckpoint, false);
      latestEval = initialEval;
      stoppedOnCheckpoint = true;
    } else {
      const retentionDelta = preparedIndexRevisionDelta(currentIndex);
      const rebindWork = Math.max(1, currentIndex.entries.length);
      const canTransfer = retentionDelta <= remainingLoopMemoryBytes(input, cost, releasedPreLoopNativeBytes) &&
        rebindWork <= availableLoopWork(input, cost, session.finalization_reserve);
      if (canTransfer) {
        cost.add("index", { budget_work: rebindWork });
        cost.addFieldBudgetWork(rebindWork);
        cost.adjustRetainedBytes(retentionDelta);
      }
      const transferred = canTransfer ? transferPreparedIndexStateWithRollback(initialIndex, currentIndex) : undefined;
      // Transfer may return the selected index unchanged. Its wire, spans and
      // session are already verified; only the final counters need repricing.
      const trialEval = transferred === undefined ? undefined : transferred.index === currentIndex ? latestEval : evaluateCandidateDelivery(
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
        retentionDelta > 0 ? { extraWorkUnits: 0, extraMemoryBytes: retentionDelta, minStageMs: 0 } : undefined,
        undefined, session.finalization_reserve
      );
      if (transferred === undefined || trialEval?.receipt?.within_wire_budget !== true) {
        if (transferred !== undefined) {
          cost.adjustRetainedBytes(-retentionDelta);
          transferred.rollback();
        }
        restoreCheckpoint(initialCheckpoint, false);
        latestEval = initialEval;
        stoppedOnCheckpoint = true;
      } else {
        cost.add("index", { charged_retained_bytes: retentionDelta });
        currentIndex = transferred.index;
        latestEval = constructedDelivery(trialEval);
      }
    }
  }
  const settlementMeter = createRecallVerificationMeter(
    input.budget,
    cost.fieldWorkSpent() + finalizationWork(latestEval.receipt),
    cost.snapshot().retained_bytes_current
  );
  const settlement = settleFinalObservationDelivery(
    session, initialProgress, observationAttempts, decodedDeliveryProgress(latestEval), settlementMeter
  );
  if (settlementMeter.spentWork > 0) {
    cost.add("payload", { budget_work: settlementMeter.spentWork });
    cost.addFieldBudgetWork(settlementMeter.spentWork);
  }
  if (latestEval.receipt.within_wire_budget) {
    const spentWork = cost.requestWorkSpent();
    const meter = createRecallVerificationMeter(input.budget, cost.fieldWorkSpent(), cost.snapshot().retained_bytes_current);
    try {
      latestEval = { ...latestEval, receipt: repriceFramedReceipt(latestEval.receipt, spentWork, meter,
        stoppedOnCheckpoint ? session.steps_taken : undefined) };
    } catch (error) {
      if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
      discardPreparedIndexState(currentIndex);
      throw framingInterruption(error.constraints?.memory === undefined ? "work" : "memory", undefined, error);
    } finally {
      cost.add("payload", { budget_work: meter.spentWork });
      cost.addFieldBudgetWork(meter.spentWork);
    }
  }
  if (!latestEval.receipt.within_wire_budget) {
    discardPreparedIndexState(currentIndex);
    if (latestEval.verification_interruption !== undefined) {
      throw framingInterruption(latestEval.verification_interruption, undefined, latestEval.verification_refusal);
    }
    throw pageResourceRefusal({
      message: "Recall output budget cannot carry its required public envelope",
      available_bytes: budget.max_encoded_bytes,
      required_bytes: latestEval.receipt.resource_vector.wire_bytes
    });
  }
  const remaining = remainingRequestWorkUnits(input, cost);
  session = { ...settlement.session, remaining_budget: remaining, total_budget: settlement.session.spent_budget + remaining,
    ...(stoppedOnCheckpoint ? { resource_limited: true } : {}) };
  const deliveryMeter = createRecallVerificationMeter(input.budget, cost.fieldWorkSpent(), cost.snapshot().retained_bytes_current);
  let deliveryBytes: number;
  try {
    deliveryBytes = admitTaskDeliveryRetention(deliveryMeter, {
      task_delivery_receipt: latestEval.receipt, verified_session: session
    }).retained;
  } catch (error) {
    discardPreparedIndexState(currentIndex);
    if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
    throw framingInterruption(error.constraints?.memory === undefined ? "work" : "memory", undefined, error);
  } finally {
    cost.add("payload", { budget_work: deliveryMeter.spentWork, charged_retained_bytes: deliveryMeter.spentBytes });
    cost.addFieldBudgetWork(deliveryMeter.spentWork);
  }
  cost.adjustRetainedBytes(deliveryBytes);
  const finalWork = remainingRequestWorkUnits(input, cost);
  session = { ...session, remaining_budget: finalWork, total_budget: session.spent_budget + finalWork };
  if (currentAssemblyBytes > 0) cost.add("index", { charged_retained_bytes: currentAssemblyBytes });
  attachIndexSurfaces(currentIndex, currentPreviews, currentMetadata, currentEnrichment);
  if (selectionDiagnostics !== undefined) recordSelectionDiagnostics(currentIndex, selectionDiagnostics);

  return {
    index: currentIndex,
    execution_receipt: {
      ...params.executionReceipt,
      actual: cost.snapshot(),
      ...(verifiedCert === undefined ? {} : { verified_scope_certificate: verifiedCert }),
      verified_session: session,
      task_delivery_retained_bytes: deliveryBytes,
      ...(settlement.proof.length === 0 ? {} : { verified_navigation_gains: settlement.proof }),
      task_delivery_receipt: latestEval.receipt
    },
    ...(currentSurface === undefined ? {} : { surface: currentSurface })
  };
}
