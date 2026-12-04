import { performance } from "node:perf_hooks";
import {
  SourceSemanticResourceExhausted,
  SourceSemanticResourceLedger,
  indexEntryCacheKey,
  type DeliveryStageTimingsMs,
  type IndexEntry,
  type InformationIndex,
  type PackCandidatePassage,
  type RecallTaskEvidenceContext,
  type ScopeInventoryPin,
  type SourceExposureDescriptor
} from "@do-soul/alaya-protocol";
import {
  computeFallbackInterruptedUb,
  computeVersionedIntervalUnionBytes,
  emptyPackScore,
  evaluatePack,
  isStrictlyBetter,
  selectJointIntervalUnionPack,
  type PackTaskContext
} from "../observation/interval-union-pack-selector.js";
import { hasExplicitEndpointOrder, scalarUtility } from "../observation/pack-score-evaluation.js";
import type { PassageItemEnrichment } from "./passage-match-enrichment.js";
import { captureIndexPassageEnrichment, captureIndexPreviews, captureIndexSourceMetadata } from "./recall-index-commit.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import type { RequestActualCost, RequestCostLedger } from "./request-cost-ledger.js";
import { availableLoopWork, remainingLoopMemoryBytes, type PoolSlot } from "./task-pinned-hydration.js";
import {
  buildAttributionExposuresFromSlots,
  buildPackCandidatesForEvaluation,
  buildRepackCandidates,
  buildRootRetentionPriority,
  captureBaseIndexSlots,
  repackSlotCacheKey,
  type RepackCandidateCache
} from "./task-repack-candidates.js";
import { buildFallbackIncrementalRoots, dropTrailingLowestTierRoot, fitSlotPrefixToAllowance, nextFittingWidthTrials } from "./task-repack-width-trials.js";
import { assembleCandidateIndex, captureOpenAtByPin } from "./task-observation-page.js";
import { fitSlotToMaxIntervals, slotWithWindow } from "./task-witness-windows.js";

type RepackCandidateAssembly = ReturnType<typeof assembleCandidateIndex>;

type RepackWithAcquiredParams = Readonly<{
  input: ConditionalFieldRecallRequest; baseTask: RecallTaskEvidenceContext;
  originIndex: InformationIndex; baseIndex: InformationIndex;
  baseEnrichment?: Readonly<Record<string, PassageItemEnrichment>>;
  basePreviews?: ReadonlyMap<string, string>;
  baseMetadata?: Readonly<Record<string, RecallSourceMetadata>>;
  baseFits?: boolean;
  pool: Readonly<{ byRoot: Map<string, PoolSlot>; nonSourceEntries: IndexEntry[] }>;
  incumbentRoots: readonly string[]; budget: Readonly<{ max_total_tokens: number; max_encoded_bytes: number }>;
  nonSourceEntries: readonly IndexEntry[]; cost: RequestCostLedger;
  finalizationReserve: number; manifestPins?: readonly ScopeInventoryPin[];
  releasedPreLoopNativeBytes?: number;
  addedRootIds: readonly string[]; newlyCoveredBytes: number; trialAcquiredRootIds: ReadonlySet<string>;
  initialSeedRootIds?: ReadonlySet<string>;
  continuityRoots?: ReadonlySet<string>;
  candidateCache?: RepackCandidateCache;
  discoveryCache?: Map<string, Readonly<{ key: string; fitted: PoolSlot; estimate: number }>>;
  fitCandidate: (trial: RepackCandidateAssembly, selectedRootIds: readonly string[], meter: SourceSemanticResourceLedger) => boolean;
}>;

/** Repacks the candidate pool with newly observed slices while honoring work, token, and wire limits. */
export function repackWithAcquiredCandidates(params: RepackWithAcquiredParams) {
  const {
    input, baseTask, originIndex, baseIndex, baseEnrichment, basePreviews, baseMetadata, pool, incumbentRoots, budget, nonSourceEntries, cost, finalizationReserve,
    manifestPins, addedRootIds, newlyCoveredBytes, trialAcquiredRootIds, fitCandidate
  } = params;
  const isPassage = input.response_view === "passage";
  const initialSeedRootIds = params.initialSeedRootIds ?? new Set(incumbentRoots);
  const rootRetentionPriority = buildRootRetentionPriority(trialAcquiredRootIds, initialSeedRootIds, params.continuityRoots);
  const incumbentSlots = captureBaseIndexSlots(baseIndex, input.workspace_id, baseEnrichment, basePreviews, baseMetadata);
  const priorOpenAt = isPassage ? captureOpenAtByPin(incumbentSlots, baseEnrichment ?? captureIndexPassageEnrichment(baseIndex)) : undefined;
  const assemble = (roots: readonly string[], slots: ReadonlyMap<string, PoolSlot>, meter: SourceSemanticResourceLedger) => {
    // Entry, preview and metadata values borrow the pool. This hold pays for the
    // new index, entry references and lookup frames, including non-source slots.
    const bytes = 128 + (roots.length + nonSourceEntries.length) * 240;
    meter.charge(Math.max(1, roots.length + nonSourceEntries.length), bytes, "repack candidate assembly");
    return { ...assembleCandidateIndex(originIndex, baseIndex, pool, roots, input.budget.page_budget, nonSourceEntries, slots, priorOpenAt), bytes };
  };
  const maxSourceSlots = Math.max(0, input.budget.page_budget - nonSourceEntries.length);
  const remainingWork = Math.max(0, Math.min(96_000, availableLoopWork(input, cost, finalizationReserve)));
  const obsCount = baseTask.observations.length;
  const singleEvalWork = obsCount + (baseTask.equality_edges?.length ?? 0) + (baseTask.difference_edges?.length ?? 0) + (baseTask.guard_constraints?.length ?? 0) + 1 + 2 * Math.min(32, obsCount * obsCount);
  const wireFitAllowance = Math.max(2, 2 * maxSourceSlots + 1);
  // Preserve tight-budget proportions for synthetic tests (<8k) while funding multi-probe verification on real pages.
  const tightBudget = remainingWork < 8_000;
  const fallbackReserve = addedRootIds.length > 0
    ? (tightBudget
      ? Math.min(256, Math.max(8, 3 * (singleEvalWork + wireFitAllowance) + 12))
      : Math.min(16_000, Math.max(4_096, 3 * (singleEvalWork + wireFitAllowance) + 4_096)))
    : 0;
  const selectorCap = tightBudget ? 4_000 : 28_000;
  const selectorWork = addedRootIds.length > 0
    ? (remainingWork >= fallbackReserve + 2 ? Math.min(selectorCap, remainingWork - fallbackReserve) : 0)
    : (remainingWork >= 2 ? Math.min(selectorCap, remainingWork) : 0);
  if (remainingWork === 0 || maxSourceSlots === 0 || (selectorWork < 2 && !(addedRootIds.length > 0 || newlyCoveredBytes > 0))) {
    const fallbackRoots = [...incumbentRoots];
    return {
      selectedRootIds: fallbackRoots,
      assembled: undefined,
      diagnostics: { candidate_count: pool.byRoot.size, selected_roots: fallbackRoots, select_ms: 0 },
      spentWork: 0,
      retainIncumbentBackup: true
    };
  }
  const startedAt = performance.now();
  const meter = new SourceSemanticResourceLedger({
    work_units: remainingWork,
    memory_bytes: remainingLoopMemoryBytes(input, cost, params.releasedPreLoopNativeBytes)
  });
  const startedBytes = meter.bytes;
  try {
    if (maxSourceSlots > 1 && obsCount === 0 && singleEvalWork === 1 && manifestPins === undefined &&
        (baseTask.contract.declared_scope.authorized_inventory_pins?.length ?? 0) === 0 &&
        baseTask.scope_certificate?.status !== "exhausted_under_contract") {
      return repackDiscovery(params, maxSourceSlots, rootRetentionPriority, assemble, meter, startedAt);
    }
    const attributionExposures = buildAttributionExposuresFromSlots([pool.byRoot.values(), incumbentSlots.values()], input.workspace_id);
    const incumbentBuilt = buildPackCandidatesForEvaluation(
      incumbentRoots, incumbentSlots, incumbentSlots, input.workspace_id, baseTask, isPassage, manifestPins
    );
    const incumbentCands = incumbentBuilt.candidates.map((cand) => ({ ...cand, candidate_id: `incumbent-${cand.candidate_id}` }));
    const completeIncumbent = incumbentBuilt.complete;
    const admissibleIncumbent = params.baseFits !== false && incumbentRoots.length <= maxSourceSlots &&
      computeVersionedIntervalUnionBytes(incumbentCands, input.workspace_id) <= budget.max_total_tokens;
    const { candidates, byCandId, candsByRoot, singletonSlotByRoot, witnessSlotByRoot } = buildRepackCandidates(
      input, baseTask, baseIndex, pool, budget.max_total_tokens, maxSourceSlots, manifestPins, params.candidateCache ?? new Map()
    );
    for (const cand of incumbentCands) {
      candidates.push(cand);
      byCandId.set(cand.candidate_id, incumbentBuilt.fittedSlots.get(cand.root_id) ?? incumbentSlots.get(cand.root_id)!);
    }
    let selection: ReturnType<typeof selectJointIntervalUnionPack> | undefined;
    let fittedAssembly: ReturnType<typeof assemble> | undefined;
    let selectedRootIds: string[] = [];
    const selectedSlotByRoot = new Map<string, PoolSlot>();
    if (selectorWork >= 2) {
      const repackMeter = new SourceSemanticResourceLedger({
        work_units: selectorWork,
        memory_bytes: meter.bytes
      });
      const result = runRepackSelection({
        candidates, byCandId, maxSourceSlots, budget,
        incumbentIds: completeIncumbent && admissibleIncumbent ? incumbentCands.map((c) => c.candidate_id) : [],
        incumbentFitVerified: admissibleIncumbent, baseTask, rootRetentionPriority, attributionExposures, repackMeter, assemble, fitCandidate,
        workCounters: input.task_work_counters
      });
      selection = result.selection;
      fittedAssembly = result.fittedAssembly;
      meter.charge(repackMeter.spentWork, 0, "repack interval selection");
      meter.spentBytes += repackMeter.spentBytes;
      selectedRootIds = selection.selected_candidate_ids.flatMap((id) => {
        const slot = byCandId.get(id);
        const t = slot?.entry.target;
        if (t?.kind !== "source_evidence") return [];
        selectedSlotByRoot.set(t.root_id, slot!);
        return [t.root_id];
      });
    }
    const incremental = tryIncrementalRepackFallback({
      input, baseTask, baseIndex, pool, incumbentRoots, incumbentSlots, incumbentCands, budget, nonSourceEntries, meter,
      manifestPins, trialAcquiredRootIds, rootRetentionPriority, attributionExposures, addedRootIds, newlyCoveredBytes, maxSourceSlots, selectorWork, selection,
      selectedRootIds, selectedSlotByRoot, singletonSlotByRoot, witnessSlotByRoot, candsByRoot, assemble, fitCandidate, startedAt,
      incumbentFitVerified: admissibleIncumbent
    });
    if (incremental !== undefined) {
      return { ...incremental, spentWork: meter.spentWork };
    }
    const retainedSelected = incumbentCands.length > 0 && selection?.selected_candidate_ids.length === incumbentCands.length
      && selection.selected_candidate_ids.every((id, i) => id === incumbentCands[i]?.candidate_id);
    const selectionFitted = selection?.score_verified === true && selection.anytime_bounds?.encoder_fit_verified === true;
    let assembled: ReturnType<typeof assemble> | undefined;
    if (selectionFitted && !retainedSelected && (completeIncumbent || !admissibleIncumbent)) {
      try {
        // The selector's probe ended with its scratch. Pay for this actual
        // assembly from the remaining request allowance before retaining it.
        if (fittedAssembly !== undefined) {
          meter.charge(0, fittedAssembly.bytes, "retain fitted repack assembly");
          assembled = fittedAssembly;
        } else {
          assembled = assemble(selectedRootIds, selectedSlotByRoot, meter);
        }
      } catch (error) {
        if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
      }
    }
    const retainIncumbentBackup = assembled === undefined;
    const finalRoots = retainIncumbentBackup ? [...incumbentRoots] : selectedRootIds;
    return {
      selectedRootIds: finalRoots,
      assembled,
      diagnostics: { ...(selection?.anytime_bounds === undefined ? {} : { anytime_bounds: selection.anytime_bounds }), candidate_count: candidates.length, selected_roots: finalRoots, select_ms: Math.max(0, performance.now() - startedAt) },
      spentWork: meter.spentWork, retainIncumbentBackup
    };
  } finally {
    cost.add("index", { budget_work: meter.spentWork });
    cost.add("payload", { charged_retained_bytes: meter.spentBytes - (startedBytes - meter.bytes) });
    cost.addFieldBudgetWork(meter.spentWork);
  }
}

type AssembleCandidate = (roots: readonly string[], slots: ReadonlyMap<string, PoolSlot>, meter: SourceSemanticResourceLedger) =>
  RepackCandidateAssembly & { bytes: number };

function repackDiscovery(
  params: RepackWithAcquiredParams, maxSlots: number, priority: ReadonlyMap<string, number>,
  assemble: AssembleCandidate, meter: SourceSemanticResourceLedger, startedAt: number
) {
  const { input, pool, budget, addedRootIds, discoveryCache = new Map() } = params;
  const preferred = new Set(addedRootIds);
  const ordered = [...pool.byRoot].sort(([a], [b]) =>
    (priority.get(b) ?? 0) - (priority.get(a) ?? 0) || Number(preferred.has(b)) - Number(preferred.has(a)));
  const isPassage = input.response_view === "passage";
  // Leave room for per-slot disclosure, continuity, receipt and directory frames.
  // This estimate chooses a single starting width. Only the actual encoder admits it.
  const sourceAllowance = Math.min(budget.max_total_tokens, budget.max_encoded_bytes);
  const maxWidth = Math.max(256, Math.floor(sourceAllowance / Math.max(1, maxSlots)));
  for (const width of [maxWidth, Math.floor(maxWidth / 2)]) {
    const before = meter.bytes;
    let fits = false;
    try {
      meter.charge(1 + ordered.length, 32 + ordered.length * 32, "discovery repack priority");
      const selected = new Map<string, PoolSlot>();
      let left = Math.floor(sourceAllowance * 0.8);
      for (const [root, slot] of ordered) {
        if (selected.size === maxSlots || left <= 0) break;
        if (left < 64 || slot.entry.target.kind !== "source_evidence") continue;
        const key = `${width}:${repackSlotCacheKey(slot, isPassage)}`;
        let prepared = discoveryCache.get(root);
        if (prepared?.key !== key) {
          const prefix = fitSlotPrefixToAllowance(slot, params.baseIndex, width, undefined, isPassage);
          const narrowed = prefix === undefined ? { ...slot } : slotWithWindow(slot, {
            start_byte: slot.start_byte, end_byte: slot.start_byte + Buffer.byteLength(prefix, "utf8"), text: prefix
          }, slot.extra_fragments);
          const fitted = fitSlotToMaxIntervals(narrowed, isPassage);
          if (fitted === undefined) continue;
          prepared = { key, fitted: fitted.slot,
            estimate: 160 + fitted.intervals.reduce((bytes, range) => bytes + range.end_byte - range.start_byte, 0) };
          discoveryCache.set(root, prepared);
        }
        if (prepared.estimate > left) continue;
        left -= prepared.estimate;
        selected.set(root, prepared.fitted);
      }
      if (selected.size === 0 || !addedRootIds.some((id) => selected.has(id))) break;
      const selectedRootIds = [...selected.keys()];
      const assembly = assemble(selectedRootIds, selected, meter);
      fits = params.fitCandidate(assembly, selectedRootIds, meter);
      if (fits) return {
        selectedRootIds, assembled: assembly, spentWork: meter.spentWork, retainIncumbentBackup: false,
        diagnostics: { candidate_count: pool.byRoot.size, selected_roots: selectedRootIds,
          select_ms: Math.max(0, performance.now() - startedAt), anytime_bounds: {
            lower_bound_L: 0, upper_bound_U: 0, stop_reason: "budget_interrupted" as const, encoder_fit_verified: true,
            frontier_summary: { unsplit_nodes: 0, pruned_by_upper_bound: 0, pruned_by_shared_dominance: 0, max_frontier_ub: 0 }
          } }
      };
    } catch (error) {
      if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
    } finally {
      if (!fits) meter.bytes = before;
    }
  }
  return { selectedRootIds: [...params.incumbentRoots], assembled: undefined, spentWork: meter.spentWork, retainIncumbentBackup: true,
    diagnostics: { candidate_count: pool.byRoot.size, selected_roots: params.incumbentRoots, select_ms: Math.max(0, performance.now() - startedAt),
      anytime_bounds: undefined } };
}

function runRepackSelection(params: Readonly<{
  candidates: readonly PackCandidatePassage[];
  byCandId: ReadonlyMap<string, PoolSlot>;
  maxSourceSlots: number;
  budget: Readonly<{ max_total_tokens: number }>;
  incumbentIds: readonly string[];
  incumbentFitVerified: boolean;
  baseTask: RecallTaskEvidenceContext;
  rootRetentionPriority: ReadonlyMap<string, number>;
  attributionExposures: readonly SourceExposureDescriptor[];
  repackMeter: SourceSemanticResourceLedger;
  workCounters?: ConditionalFieldRecallRequest["task_work_counters"];
  assemble: (roots: readonly string[], slots: ReadonlyMap<string, PoolSlot>, meter: SourceSemanticResourceLedger) => RepackCandidateAssembly & { bytes: number };
  fitCandidate: RepackWithAcquiredParams["fitCandidate"];
}>) {
  const { candidates, byCandId, maxSourceSlots, budget, incumbentIds, incumbentFitVerified, baseTask, rootRetentionPriority, attributionExposures, repackMeter, assemble, fitCandidate } = params;
  const fitted: { best?: Readonly<{ ids: readonly string[]; assembly: ReturnType<typeof assemble> }> } = {};
  const selection = selectJointIntervalUnionPack({
    candidates, max_slots: maxSourceSlots, max_source_bytes: budget.max_total_tokens,
    workCounters: params.workCounters,
    ...(incumbentIds.length === 0 ? {} : { incumbent_candidate_ids: incumbentIds }),
    ...(incumbentFitVerified ? { incumbent_fit_verified: true } : {}),
    task_context: {
      contract: baseTask.contract, observations: baseTask.observations,
      ...(baseTask.equality_edges === undefined ? {} : { equality_edges: baseTask.equality_edges }),
      ...(baseTask.difference_edges === undefined ? {} : { difference_edges: baseTask.difference_edges }),
      ...(baseTask.guard_constraints === undefined ? {} : { guard_constraints: baseTask.guard_constraints }),
      ...(baseTask.scope_certificate === undefined ? {} : { scope_certificate: baseTask.scope_certificate }),
      ...(attributionExposures.length === 0 ? {} : { attribution_exposures: attributionExposures }),
      root_retention_priority: rootRetentionPriority
    },
    fit_pack: (selected) => {
      const available = repackMeter.bytes;
      try {
        const selectedRoots = selected.map((c) => c.root_id);
        const selectedSlots = new Map<string, PoolSlot>();
        for (const c of selected) {
          const slot = byCandId.get(c.candidate_id);
          if (slot !== undefined) selectedSlots.set(c.root_id, slot);
        }
        const assembly = assemble(selectedRoots, selectedSlots, repackMeter);
        repackMeter.reserve(1, 0, "repack candidate verification");
        const fits = fitCandidate(assembly, selectedRoots, repackMeter);
        if (fits) fitted.best = { ids: selected.map((c) => c.candidate_id), assembly };
        return fits;
      } finally { repackMeter.bytes = available; }
    },
    meter: repackMeter
  });
  const winner = fitted.best;
  return { selection, fittedAssembly: winner?.ids.length === selection.selected_candidate_ids.length &&
    winner.ids.every((id, i) => id === selection.selected_candidate_ids[i]) ? winner.assembly : undefined };
}

function tryIncrementalRepackFallback(params: Readonly<{
  input: ConditionalFieldRecallRequest; baseTask: RecallTaskEvidenceContext; baseIndex: InformationIndex;
  pool: Readonly<{ byRoot: Map<string, PoolSlot>; nonSourceEntries: IndexEntry[] }>; incumbentRoots: readonly string[];
  incumbentSlots: ReadonlyMap<string, PoolSlot>; incumbentCands: readonly PackCandidatePassage[]; incumbentFitVerified: boolean;
  budget: Readonly<{ max_total_tokens: number; max_encoded_bytes: number }>; nonSourceEntries: readonly IndexEntry[];
  meter: SourceSemanticResourceLedger; manifestPins?: readonly ScopeInventoryPin[];
  trialAcquiredRootIds: ReadonlySet<string>; rootRetentionPriority: ReadonlyMap<string, number>;
  attributionExposures: readonly SourceExposureDescriptor[]; addedRootIds: readonly string[]; newlyCoveredBytes: number;
  maxSourceSlots: number; selectorWork: number; selection: ReturnType<typeof selectJointIntervalUnionPack> | undefined;
  selectedRootIds: readonly string[]; selectedSlotByRoot: ReadonlyMap<string, PoolSlot>;
  singletonSlotByRoot: ReadonlyMap<string, PoolSlot>; witnessSlotByRoot: ReadonlyMap<string, PoolSlot>;
  assemble: (roots: readonly string[], slots: ReadonlyMap<string, PoolSlot>, meter: SourceSemanticResourceLedger) => RepackCandidateAssembly & { bytes: number };
  candsByRoot: ReadonlyMap<string, readonly PackCandidatePassage[]>; fitCandidate: RepackWithAcquiredParams["fitCandidate"]; startedAt: number;
}>) {
  const {
    input, baseTask, baseIndex, pool, incumbentRoots, incumbentSlots, incumbentCands, incumbentFitVerified, budget, nonSourceEntries, meter: fallbackMeter,
    manifestPins, trialAcquiredRootIds, rootRetentionPriority, attributionExposures, addedRootIds, newlyCoveredBytes, maxSourceSlots, selectorWork, selection,
    selectedRootIds, selectedSlotByRoot, singletonSlotByRoot, witnessSlotByRoot, candsByRoot, assemble, fitCandidate, startedAt
  } = params;
  const needsFallback = (addedRootIds.length > 0 || newlyCoveredBytes > 0)
    && (selectorWork < 2 || selection?.anytime_bounds?.stop_reason === "budget_interrupted");
  if (!needsFallback || fallbackMeter.work < 1) return undefined;
  const hasVerifiedSelection = selection?.score_verified === true && selection.anytime_bounds?.encoder_fit_verified === true;
  const baseIncumbentRoots = (hasVerifiedSelection ? selectedRootIds : incumbentRoots).filter((r) => pool.byRoot.has(r)).slice(0, maxSourceSlots);
  const pendingAdditions = addedRootIds.filter((id) => pool.byRoot.has(id) && !baseIncumbentRoots.includes(id));
  const incrementalRoots = buildFallbackIncrementalRoots(
    baseIncumbentRoots, pendingAdditions, maxSourceSlots, candsByRoot, trialAcquiredRootIds, rootRetentionPriority
  );
  if (incrementalRoots.length === 0) return undefined;
  const isPassage = input.response_view === "passage";
  const taskContext: PackTaskContext = {
    contract: baseTask.contract, observations: baseTask.observations,
    ...(baseTask.equality_edges === undefined ? {} : { equality_edges: baseTask.equality_edges }),
    ...(baseTask.difference_edges === undefined ? {} : { difference_edges: baseTask.difference_edges }),
    ...(baseTask.guard_constraints === undefined ? {} : { guard_constraints: baseTask.guard_constraints }),
    ...(baseTask.scope_certificate === undefined ? {} : { scope_certificate: baseTask.scope_certificate }),
    ...(attributionExposures.length === 0 ? {} : { attribution_exposures: attributionExposures }),
    root_retention_priority: rootRetentionPriority
  };
  const obsCount = baseTask.observations.length;
  const singleTrialWork = obsCount + (baseTask.equality_edges?.length ?? 0) + (baseTask.difference_edges?.length ?? 0) + (baseTask.guard_constraints?.length ?? 0) + 1 + 2 * Math.min(32, obsCount * obsCount) + Math.max(2, 2 * Math.max(1, maxSourceSlots) + 1);
  try {
    if (incumbentFitVerified && incumbentRoots.length !== incumbentCands.length) return undefined;
    const prior = hasVerifiedSelection ? buildPackCandidatesForEvaluation(
      baseIncumbentRoots, selectedSlotByRoot, incumbentSlots, input.workspace_id, baseTask, isPassage, manifestPins
    ).candidates : incumbentFitVerified ? incumbentCands : [];
    const incumbentScore = prior.length === 0 ? emptyPackScore(true) : evaluatePack(prior, taskContext, undefined, fallbackMeter);
    const trimmed = [...incrementalRoots];
    const preferredRoots = new Set(addedRootIds);
    const hasPremiseGoals = (baseTask.contract.premise_goals?.length ?? 0) > 0;
    const explicitEndpoints = hasExplicitEndpointOrder(baseTask.contract.premise_goals);
    for (let trimSteps = 0; trimmed.length > 0 && trimSteps < incrementalRoots.length && fallbackMeter.work >= 1; trimSteps += 1) {
      const fitted = nextFittingWidthTrials({
        trimmed, pool, baseIndex, baseTask, input, maxTotalTokens: budget.max_total_tokens, maxEncodedBytes: budget.max_encoded_bytes,
        meter: fallbackMeter, nonSourceCount: nonSourceEntries.length, isPassage, selectedSlotByRoot, singletonSlotByRoot,
        witnessSlotByRoot, candsByRoot, acquiredRootIds: trialAcquiredRootIds, preferredRoots, rootRetentionPriority
      });
      if (fitted.length === 0) break;
      const effectiveTrialWork = fallbackMeter.work >= 4_096 ? Math.max(singleTrialWork, 4_500) : singleTrialWork;
      const slotTrials = fallbackMeter.work < effectiveTrialWork * 2
        ? [...fitted].reverse()
        : (fallbackMeter.work < effectiveTrialWork * 3 && fitted.length === 3 ? [fitted[0]!, fitted[2]!, fitted[1]!] : fitted);
      for (const { roots: trialRoots, slotMap } of slotTrials) {
        const trialBuilt = buildPackCandidatesForEvaluation(trialRoots, slotMap, pool.byRoot, input.workspace_id, baseTask, isPassage, manifestPins);
        if (!trialBuilt.complete) continue;
        const trialCands = trialBuilt.candidates;
        const assemblyWork = Math.max(1, trialCands.length);
        const verifyWork = Math.max(1, trialRoots.length + 1);
        if (fallbackMeter.work < assemblyWork + verifyWork) continue;
        const trialScore = evaluatePack(trialCands, taskContext, undefined, fallbackMeter);
        if (trialScore === null || (incumbentScore !== null && !isStrictlyBetter(trialScore, incumbentScore, true,
          baseTask.contract.objective, hasPremiseGoals, explicitEndpoints))) continue;
        if (fallbackMeter.work < assemblyWork + verifyWork) continue;
        const available = fallbackMeter.bytes;
        let trial: ReturnType<typeof assemble> | undefined;
        let fits = false;
        try {
          trial = assemble(trialRoots, trialBuilt.fittedSlots, fallbackMeter);
          fallbackMeter.reserve(1, 0, "repack fallback verification");
          fits = fitCandidate(trial, trialRoots, fallbackMeter);
        } catch (error) {
          if (!(error instanceof SourceSemanticResourceExhausted) || error.constraints?.memory === undefined) throw error;
          continue;
        } finally {
          if (!fits) fallbackMeter.bytes = available;
        }
        if (fits && trial !== undefined) {
          const lowerBoundL = Math.max(0, Math.trunc(scalarUtility(trialScore, taskContext)));
          const upperBoundU = Math.max(lowerBoundL, Math.trunc(selection?.anytime_bounds?.upper_bound_U ?? computeFallbackInterruptedUb(trialCands, maxSourceSlots, taskContext)));
          const prevF = selection?.anytime_bounds?.frontier_summary;
          return {
            selectedRootIds: trialRoots, assembled: trial, retainIncumbentBackup: false,
            diagnostics: {
              candidate_count: pool.byRoot.size, selected_roots: trialRoots, select_ms: Math.max(0, performance.now() - startedAt),
              anytime_bounds: { lower_bound_L: lowerBoundL, upper_bound_U: upperBoundU, stop_reason: "budget_interrupted" as const, encoder_fit_verified: true, frontier_summary: { unsplit_nodes: prevF?.unsplit_nodes ?? Math.max(1, pool.byRoot.size), pruned_by_upper_bound: prevF?.pruned_by_upper_bound ?? 0, pruned_by_shared_dominance: prevF?.pruned_by_shared_dominance ?? 0, max_frontier_ub: upperBoundU } }
            }
          };
        }
      }
      if (!dropTrailingLowestTierRoot(trimmed, candsByRoot, trialAcquiredRootIds, preferredRoots, rootRetentionPriority)) break;
    }
  } catch (err) {
    if (!(err instanceof SourceSemanticResourceExhausted)) throw err;
  }
  return undefined;
}

/** Builds the initial pool of source slots and non-source entries from the starting index. */
export function buildInitialPool(index: InformationIndex, input: ConditionalFieldRecallRequest) {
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

/** Projects phase timings from RequestActualCost for DeliveryStageTimingsMs. */
export function buildStageTimings(actual: RequestActualCost, selectMs: number): DeliveryStageTimingsMs {
  return { compile_ms: actual.phases.compile.inclusive_ms, acquire_ms: actual.phases.acquire?.inclusive_ms ?? 0, observe_ms: actual.phases.observe.inclusive_ms, select_ms: selectMs, encode_ms: actual.phases.payload.inclusive_ms, verify_ms: 0, total_ms: 0 };
}

/** Sums known external_api_attempts across primary and bridge preparation routes, returning null if any route is unknown. */
export function sumPreparedProviderCalls(prepared: ConditionalFieldRecallRequest["prepared_query"]): number | null {
  if (prepared === undefined) return 0;
  const receipts = [prepared.receipt, ...Object.values(prepared.bridge_routes ?? {}).map((r) => r.receipt)];
  let total = 0;
  for (const receipt of receipts) {
    if (receipt.external_api_attempts === null) return null;
    total += Math.max(0, receipt.external_api_attempts);
  }
  return total;
}

/** Projects the delivery resource vector from RequestCostLedger without double-counting released pre-loop I/O. */
export function buildResourceVector(
  input: ConditionalFieldRecallRequest,
  budget: Readonly<{ max_encoded_bytes: number; max_total_tokens: number }>,
  cost: RequestCostLedger,
  openActionsTaken: number
) {
  const actual = cost.snapshot();
  return {
    max_encoded_bytes: budget.max_encoded_bytes, max_total_tokens: budget.max_total_tokens, max_total_tokens_unit: "utf8_bytes" as const,
    page_budget: input.budget.page_budget, work_units_spent: cost.requestWorkSpent(),
    memory_bytes_spent: Math.max(0, Math.trunc(actual.charged_retained_bytes)), native_bytes_read: Math.max(0, Math.trunc(actual.native_bytes)),
    provider_calls: sumPreparedProviderCalls(input.prepared_query),
    garden_enqueue: 0 as const, open_actions_taken: openActionsTaken
  };
}
