import {
  SourceSemanticResourceExhausted,
  SourceSemanticResourceLedger,
  type InformationIndex,
  type RecallTaskEvidenceContext,
} from "@do-soul/alaya-protocol";
import type { ObserverMemberIndexSurface } from "../conditional-field/observers/observe-ports.js";
import type { VerifiedDecodedDelivery } from "../observation/delivery-receipt-verifier.js";
import { framedReceiptRepriceWork, repriceFramedReceipt } from "../observation/delivery-receipt-framing.js";
import { advanceTaskObservationSession } from "../observation/task-gap-operator.js";
import { uncoveredPhysicalBytes } from "../observation/physical-interval-coverage.js";
import {
  decodedDeliveryProgress,
  navigationActionIdentity,
  settleFinalObservationDelivery,
  type ObservationDeliveryAttempt
} from "../observation/task-navigation-settlement.js";
import { initializeTaskObservationSession, pickNextObservationAction } from "../observation/task-observation-loop.js";
import type { ConditionalFieldExecutionReceipt } from "./conditional-field-execution-receipt.js";
import type { PassageItemEnrichment } from "./passage-match-enrichment.js";
import { attachIndexSurfaces, captureIndexPassageEnrichment, captureIndexPreviews, captureIndexSourceMetadata, discardPreparedIndexState, preparedIndexRevisionDelta, transferPreparedIndexStateWithRollback } from "./recall-index-commit.js";
import { deliveryBudgetOf, framingInterruption, framingReserve, pageResourceRefusal } from "./recall-page-fit.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import type { RequestCostLedger } from "./request-cost-ledger.js";
import type { sourceNominationCoordinates } from "./source-delivery-prefix.js";
import { buildInitialPool, repackWithAcquiredCandidates } from "./task-evidence-loop-repack.js";
import { evaluateCandidateDelivery, type TrialDelivery } from "./task-observation-delivery-evaluation.js";
import { clonePoolByRoot, refreshMemberSurface, restorePoolByRoot } from "./task-observation-page.js";
import { createRecallVerificationMeter, queryContainerManifest, verifyFinalRecallDeliveryReceipt } from "./task-evidence-loop-verify.js";
import { readSelectionDiagnostics, recordSelectionDiagnostics } from "./task-evidence-page-selection.js";
import { availableLoopWork, hydrateCallerPinnedObservations, remainingLoopMemoryBytes, remainingRequestWorkUnits } from "./task-pinned-hydration.js";
import { executeGapAction } from "./task-observation-actions.js";
import { RecallEnvelopeFraming } from "./recall-envelope-framing.js";
import { admitTaskDeliveryRetention } from "./task-delivery-retention.js";
import { promoteDistinctiveAdjacency, trialPreservesOrImprovesIncumbent } from "./task-trial-marginal-objective.js";

export { verifyFinalRecallDeliveryReceipt };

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
  let continuityRoots = new Set<string>();
  const candidateCache = new Map();
  const discoveryCache = new Map();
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

  const evaluate = (
    idx: InformationIndex, previews: ReadonlyMap<string, string>, metadata: Readonly<Record<string, RecallSourceMetadata>>,
    enrichment: Readonly<Record<string, PassageItemEnrichment>> | undefined,
    surface: ObserverMemberIndexSurface | undefined, selectedRoots: readonly string[], candidateCount: number,
    diagnostics: typeof selectionDiagnostics, activeSession = session, acquiredRoots: ReadonlySet<string> = acquiredRootIds,
    worstCaseOverhead?: Parameters<typeof evaluateCandidateDelivery>[0]["worstCaseOverhead"],
    trialMeter?: SourceSemanticResourceLedger, reservedWork = 0
  ) => evaluateCandidateDelivery({
    input, baseTask, initialIndex, budget, manifest, cost, releasedPreLoopNativeBytes, deliveryId, requestDigest, pendingRequestDigest,
    idx, previews, metadata, enrichment, surface, selectedRoots, candidateCount: Math.max(pool.byRoot.size, candidateCount),
    diagnostics, verifiedCert, session: activeSession,
    acquiredRoots, worstCaseOverhead, trialMeter, reservedWork, onVerifiedWork: (work) => { peakVerifyWork = Math.max(peakVerifyWork, work); }
  });

  const runEval = (reservedWork = 0): TrialDelivery => {
    const result = evaluate(
      currentIndex, currentPreviews, currentMetadata, currentEnrichment, currentSurface,
      selectedRootIds, selectionDiagnostics?.candidate_count ?? currentIndex.entries.length, selectionDiagnostics,
      session, acquiredRootIds, undefined, undefined, reservedWork
    );
    if (result.receipt?.within_wire_budget === true) verifiedCert = result.certificate;
    if (currentIndex === initialIndex && result.receipt !== undefined) selectedRootIds = result.receipt.selected_roots;
    return result;
  };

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
  let needsFinalEval = false;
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
      addedRootIds: preHydrated.addedRootIds, newlyCoveredBytes: preHydrated.newlyCoveredBytes, trialAcquiredRootIds: acquiredRootIds,
      initialSeedRootIds, continuityRoots, candidateCache, discoveryCache,
      discoveryBaseline: decodedDeliveryProgress(initialEval, baseTask.caller_coverage)?.intervals,
      fitCandidate: (trial, selected, trialMeter) => {
        const trialSurface = refreshMemberSurface(input, trial.index);
        const trialOverhead = {
          extraWorkUnits: preRepackBudget,
          extraMemoryBytes: Math.max(1024, Math.min(budget.max_encoded_bytes * 4, input.budget.memory_bytes)),
          minStageMs: 99_999
        };
        const fit = evaluate(
          trial.index, trial.previews, trial.metadata, trial.enrichment, trialSurface, selected, pool.byRoot.size,
          { anytime_bounds: preAnytime, candidate_count: pool.byRoot.size, selected_roots: selected, select_ms: 99_999 },
          session, acquiredRootIds, trialOverhead, trialMeter
        );
        if (fit.verification_refusal !== undefined) throw fit.verification_refusal;
        return fit.receipt?.within_wire_budget === true && trialPreservesOrImprovesIncumbent(fit.receipt, initialEval.receipt);
      }
    });
    if (preRepacked.assembled !== undefined) {
      currentAssemblyBytes = preRepacked.assembled.bytes;
      cost.adjustRetainedBytes(currentAssemblyBytes);
      selectedRootIds = preRepacked.selectedRootIds; selectionDiagnostics = preRepacked.diagnostics;
      currentSurface = refreshMemberSurface(input, preRepacked.assembled.index); currentIndex = preRepacked.assembled.index;
      currentPreviews = preRepacked.assembled.previews; currentMetadata = preRepacked.assembled.metadata; currentEnrichment = preRepacked.assembled.enrichment;
      const repackedEval = runEval(session.finalization_reserve);
      if (repackedEval.receipt?.within_wire_budget === true &&
          trialPreservesOrImprovesIncumbent(repackedEval.receipt, initialEval.receipt)) latestEval = constructedDelivery(repackedEval);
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
  const initialProgress = decodedDeliveryProgress(latestEval, baseTask.caller_coverage);
  const observationAttempts: ObservationDeliveryAttempt[] = [];
  while (!stoppedOnCheckpoint && latestEval.plan.execution_status === "action_available") {
    const gap = pickNextObservationAction(latestEval.plan, session, latestEval.exposures, latestEval.directory_entries);
    if (gap === undefined) break;
    const actionIdentity = navigationActionIdentity(latestEval.directory_entries, [input.workspace_id])(gap.legal_action);
    const prevFitsBudget = latestEval.receipt.within_wire_budget;
    const stepBackupEval = latestEval;
    const stepBackup = captureCheckpoint();
    const beforeAction = cost.snapshot().native_bytes;
    const readCoverage = decodedDeliveryProgress(latestEval, baseTask.caller_coverage)?.intervals;
    const stepOutcome = executeGapAction({
      input, gap: gap.legal_action, pool, budgetMaxTokens: budget.max_total_tokens,
      memberIndex: currentSurface?.member_index, directoryAttribution: currentSurface?.directory_attribution_by_label,
      cost, finalizationReserve: session.finalization_reserve,
      effectiveAsOf: input.as_of ?? initialIndex.as_of,
      sourceNominationCoordinates: params.sourceNominationCoordinates,
      releasedPreLoopNativeBytes, discoveryCoverage: readCoverage
    });
    const actionNativeDelta = Math.max(0, cost.snapshot().native_bytes - beforeAction);
    const retainedActionBytes = Math.min(actionNativeDelta, Math.max(0, stepOutcome.newlyCoveredBytes));
    const transientScanBytes = actionNativeDelta - retainedActionBytes;
    releasedPreLoopNativeBytes += transientScanBytes;
    let repackWork = 0;
    let repackedAccepted = false;
    let repackFit: TrialDelivery | undefined;
    let trialContinuityRoots = continuityRoots;
    if (stepOutcome.outcome === "observed" && (stepOutcome.newlyCoveredBytes > 0 || stepOutcome.addedRootIds.length > 0)) {
      const maxRepackWork = Math.max(0, Math.min(96_000, availableLoopWork(input, cost, session.finalization_reserve)));
      const projectedSession = advanceTaskObservationSession(session, {
        // Gaps depend on the action history. The fit prices conservative receipt counters
        // separately, and the next action still reserves against the actual session.
        action_key: gap.action_key, attempt_identity: actionIdentity, cost: stepOutcome.workCost,
        outcome: stepOutcome.interruptedByResourceLimit ? "resource_limited" : "observed", action_kind: gap.legal_action.kind
      });
      const capN = Math.max(99, pool.byRoot.size);
      const worstCaseAnytime = {
        lower_bound_L: capN, upper_bound_U: capN, stop_reason: "budget_interrupted" as const,
        frontier_summary: { unsplit_nodes: capN, pruned_by_upper_bound: capN, pruned_by_shared_dominance: capN, max_frontier_ub: capN },
        encoder_fit_verified: false
      };
      const trialAcquiredRootIds = new Set([...acquiredRootIds, ...stepOutcome.addedRootIds]);
      const { kind } = gap.legal_action;
      if (kind === "adjacent_turns") {
        trialContinuityRoots = promoteDistinctiveAdjacency(baseTask, input.query_text, pool.byRoot, stepBackupEval.receipt,
          continuityRoots, gap.legal_action.root_id, stepOutcome.addedRootIds);
      } else if (kind === "open_directory_entry") {
        trialContinuityRoots = new Set([...continuityRoots, ...stepOutcome.addedRootIds]);
      }
      let fitted: { index: InformationIndex; fit: TrialDelivery; surface?: ObserverMemberIndexSurface } | undefined;
      const repacked = repackWithAcquiredCandidates({
        input, baseTask, originIndex: initialIndex, baseIndex: currentIndex,
        basePreviews: currentPreviews, baseMetadata: currentMetadata, baseEnrichment: currentEnrichment, baseFits: prevFitsBudget,
        pool, incumbentRoots: selectedRootIds,
        budget, nonSourceEntries: pool.nonSourceEntries,
        cost, releasedPreLoopNativeBytes, finalizationReserve: session.finalization_reserve, ...(manifest?.status === "verified_complete" ? { manifestPins: manifest.pins } : {}),
        addedRootIds: stepOutcome.addedRootIds, newlyCoveredBytes: stepOutcome.newlyCoveredBytes, trialAcquiredRootIds, initialSeedRootIds,
        continuityRoots, trialContinuityRoots, candidateCache, discoveryCache, discoveryBaseline: initialProgress?.intervals,
        preserveAdjacentDiscoverySeeds: kind === "adjacent_turns",
        fitCandidate: (trial, selected, trialMeter, requireDiscovery) => {
          const trialSurface = refreshMemberSurface(input, trial.index);
          const trialOverhead = {
            extraWorkUnits: maxRepackWork,
            extraMemoryBytes: Math.max(1024, Math.min(budget.max_encoded_bytes * 4, input.budget.memory_bytes)),
            minStageMs: 99_999
          };
          const fit = evaluate(
            trial.index, trial.previews, trial.metadata, trial.enrichment, trialSurface, selected, pool.byRoot.size,
            { anytime_bounds: worstCaseAnytime, candidate_count: pool.byRoot.size, selected_roots: selected, select_ms: 99_999 },
            projectedSession, trialAcquiredRootIds, trialOverhead, trialMeter
          );
          if (fit.verification_refusal !== undefined) throw fit.verification_refusal;
          if (fit.receipt?.within_wire_budget !== true || !trialPreservesOrImprovesIncumbent(fit.receipt, stepBackupEval.receipt)) return false;
          if (requireDiscovery && readCoverage !== undefined) {
            const intervals = constructedDelivery(fit).verified_intervals;
            if (intervals === undefined) return false;
            trialMeter.charge(1 + intervals.size, 0, "decoded discovery fit");
            if (uncoveredPhysicalBytes(intervals, readCoverage) === 0) return false;
          }
          fitted = { index: trial.index, fit, surface: trialSurface };
          return true;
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
        currentIndex = repacked.assembled.index;
        const accepted = fitted?.index === currentIndex ? fitted : undefined;
        repackFit = accepted?.fit;
        currentSurface = accepted === undefined ? refreshMemberSurface(input, currentIndex) : accepted.surface;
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
    const evaluated = repackFit ?? runEval(session.finalization_reserve);
    if ((prevFitsBudget && evaluated.receipt?.within_wire_budget !== true) ||
        (evaluated.receipt !== undefined && !trialPreservesOrImprovesIncumbent(evaluated.receipt, stepBackupEval.receipt))) {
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
    needsFinalEval = repackFit !== undefined;
    session = { ...session, finalization_reserve: Math.max(session.finalization_reserve, postLoopFinalizationWork(latestEval.receipt)) };
    if (repackedAccepted) {
      cost.adjustRetainedBytes(-stepBackup.assemblyBytes);
      for (const id of stepOutcome.addedRootIds) acquiredRootIds.add(id);
      continuityRoots = trialContinuityRoots;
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
      const reusedFinal = transferred?.index === currentIndex && !needsFinalEval;
      const trialEval = transferred === undefined ? undefined : reusedFinal ? latestEval : evaluate(
        transferred.index,
        currentPreviews,
        currentMetadata,
        currentEnrichment,
        currentSurface,
        selectedRootIds,
        selectionDiagnostics?.candidate_count ?? transferred.index.entries.length,
        selectionDiagnostics,
        session,
        acquiredRootIds,
        retentionDelta > 0 ? { extraWorkUnits: 0, extraMemoryBytes: retentionDelta, minStageMs: 0 } : undefined,
        undefined, session.finalization_reserve
      );
      if (transferred === undefined || trialEval?.receipt?.within_wire_budget !== true ||
          !trialPreservesOrImprovesIncumbent(trialEval.receipt, latestEval.receipt)) {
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
        if (!reusedFinal) verifiedCert = (trialEval as TrialDelivery).certificate;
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
      ...(input.task_work_counters === undefined ? {} : { task_evidence_work: { ...input.task_work_counters } }),
      ...(verifiedCert === undefined ? {} : { verified_scope_certificate: verifiedCert }),
      verified_session: session,
      task_delivery_retained_bytes: deliveryBytes,
      ...(settlement.proof.length === 0 ? {} : { verified_navigation_gains: settlement.proof }),
      task_delivery_receipt: latestEval.receipt
    },
    ...(currentSurface === undefined ? {} : { surface: currentSurface })
  };
}
