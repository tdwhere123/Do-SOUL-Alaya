import { performance } from "node:perf_hooks";
import {
  SourceSemanticResourceExhausted,
  SourceSemanticResourceLedger,
  indexEntryCacheKey,
  projectPassageRecallResponse,
  renderPassageRecallText,
  type BoundedActiveConstraintsResult,
  type DeliveryStageTimingsMs,
  type IndexEntry,
  type InformationIndex,
  type PackCandidatePassage,
  type ProjectPassageRecallOptions,
  type RecallTaskEvidenceContext,
  type ScopeInventoryPin,
  type SoulMemorySearchResponseWire,
  type SoulRecallPassageResponse,
  type TaskDeliveryReceipt
} from "@do-soul/alaya-protocol";
import type { ObserverMemberIndexSurface } from "../conditional-field/observers/observe-ports.js";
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
import { versionedPinKey } from "../observation/physical-interval-coverage.js";
import { passageEnrichmentRowCharge } from "./passage-match-budget.js";
import type { PassageItemEnrichment } from "./passage-match-enrichment.js";
import { captureIndexPassageEnrichment, captureIndexPreviews, captureIndexSourceMetadata, previewPreparedIndexContinuation } from "./recall-index-commit.js";
import { encodeIndexResults, encodeRecallPageResponse, frameEncodedIndex } from "./recall-page-encoding.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import type { RequestActualCost, RequestCostLedger } from "./request-cost-ledger.js";
import { availableLoopWork, type PoolSlot } from "./task-pinned-hydration.js";
import {
  buildPackCandidatesForEvaluation,
  buildRepackCandidates,
  captureBaseIndexSlots
} from "./task-repack-candidates.js";
import { buildFallbackIncrementalRoots, dropTrailingLowestTierRoot, nextFittingWidthTrials } from "./task-repack-width-trials.js";
import { passageSlotExtras, slotIntervals } from "./task-witness-windows.js";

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
  addedRootIds: readonly string[]; newlyCoveredBytes: number; trialAcquiredRootIds: ReadonlySet<string>;
  fitCandidate: (trial: RepackCandidateAssembly, selectedRootIds: readonly string[], extraWorkOverride?: number) => boolean;
}>;

/** Verifies encoded wire rows preserve every planned source entry without omission or span truncation. */
export function wirePreservesPlannedEntries(idx: InformationIndex, wire: SoulMemorySearchResponseWire): boolean {
  if (wire.results.length !== idx.entries.length) return false;
  for (let i = 0; i < idx.entries.length; i += 1) {
    const entry = idx.entries[i]!;
    if (entry.target.kind !== "source_evidence") continue;
    const row = wire.results[i];
    if (row?.payload_available !== true || row.target.kind !== "source_evidence" || row.target.span === undefined) {
      return false;
    }
    if (versionedPinKey(row.target) !== versionedPinKey(entry.target)) return false;
    if (entry.target.span !== undefined) {
      if (
        row.target.span.content_start !== entry.target.span.content_start ||
        row.target.span.content_end !== entry.target.span.content_end
      ) {
        return false;
      }
    }
  }
  return true;
}

/** Repacks the candidate pool with newly observed slices while honoring work, token, and wire limits. */
export function repackWithAcquiredCandidates(params: RepackWithAcquiredParams) {
  const {
    input, baseTask, originIndex, baseIndex, baseEnrichment, basePreviews, baseMetadata, pool, incumbentRoots, budget, nonSourceEntries, cost, finalizationReserve,
    manifestPins, addedRootIds, newlyCoveredBytes, trialAcquiredRootIds, fitCandidate
  } = params;
  const isPassage = input.response_view === "passage";
  const incumbentSlots = captureBaseIndexSlots(baseIndex, input.workspace_id, baseEnrichment, basePreviews, baseMetadata);
  const incumbentCands = buildPackCandidatesForEvaluation(
    incumbentRoots, incumbentSlots, incumbentSlots, input.workspace_id, baseTask, isPassage, trialAcquiredRootIds, manifestPins
  ).map((cand) => ({ ...cand, candidate_id: `incumbent-${cand.candidate_id}` }));
  const completeIncumbent = incumbentCands.length === incumbentRoots.length;
  const priorOpenAt = isPassage ? captureOpenAtByPin(incumbentSlots, baseEnrichment ?? captureIndexPassageEnrichment(baseIndex)) : undefined;
  const assemble = (roots: readonly string[], slots?: ReadonlyMap<string, PoolSlot>) =>
    assembleCandidateIndex(originIndex, baseIndex, pool, roots, nonSourceEntries, slots, priorOpenAt);
  const maxSourceSlots = Math.max(0, input.budget.page_budget - nonSourceEntries.length);
  const admissibleIncumbent = params.baseFits !== false && incumbentRoots.length <= maxSourceSlots &&
    computeVersionedIntervalUnionBytes(incumbentCands, input.workspace_id) <= budget.max_total_tokens;
  const remainingWork = Math.max(0, Math.min(64_000, availableLoopWork(input, cost, finalizationReserve)));
  const obsCount = baseTask.observations.length;
  const singleEvalWork = obsCount + (baseTask.equality_edges?.length ?? 0) + (baseTask.difference_edges?.length ?? 0) + (baseTask.guard_constraints?.length ?? 0) + 1 + 2 * Math.min(32, obsCount * obsCount);
  const wireFitAllowance = Math.max(2, 2 * maxSourceSlots + 1);
  const fallbackReserve = addedRootIds.length > 0 ? Math.min(256, Math.max(8, 3 * (singleEvalWork + wireFitAllowance) + 12)) : 0;
  const selectorWork = addedRootIds.length > 0
    ? (remainingWork >= fallbackReserve + 2 ? Math.min(4_000, remainingWork - fallbackReserve) : 0)
    : (remainingWork >= 2 ? Math.min(4_000, remainingWork) : 0);
  if (maxSourceSlots === 0 || (selectorWork < 2 && !(addedRootIds.length > 0 || newlyCoveredBytes > 0))) {
    const fallbackRoots = maxSourceSlots === 0 ? ([] as string[]) : [...incumbentRoots];
    return {
      selectedRootIds: fallbackRoots,
      assembled: assemble(fallbackRoots, incumbentSlots),
      diagnostics: { candidate_count: pool.byRoot.size, selected_roots: fallbackRoots, select_ms: 0 },
      spentWork: 0,
      retainIncumbentBackup: maxSourceSlots > 0
    };
  }
  const { candidates, byCandId, candsByRoot, singletonSlotByRoot, witnessSlotByRoot } = buildRepackCandidates(
    input, baseTask, baseIndex, pool, budget.max_total_tokens, maxSourceSlots, trialAcquiredRootIds, manifestPins
  );
  for (const cand of incumbentCands) {
    candidates.push(cand);
    byCandId.set(cand.candidate_id, incumbentSlots.get(cand.root_id)!);
  }
  const startedAt = performance.now();
  let spentWork = 0;
  let selection: ReturnType<typeof selectJointIntervalUnionPack> | undefined;
  let selectedRootIds: string[] = [];
  const selectedSlotByRoot = new Map<string, PoolSlot>();
  if (selectorWork >= 2) {
    const repackMeter = new SourceSemanticResourceLedger({
      work_units: selectorWork,
      memory_bytes: Math.max(1024, Math.min(budget.max_encoded_bytes * 4, input.budget.memory_bytes))
    });
    selection = runRepackSelection({
      candidates, byCandId, maxSourceSlots, budget,
      incumbentIds: completeIncumbent && admissibleIncumbent ? incumbentCands.map((c) => c.candidate_id) : [],
      incumbentFitVerified: admissibleIncumbent, baseTask, repackMeter, assemble, fitCandidate
    });
    if (repackMeter.spentWork > 0) {
      cost.add("index", { budget_work: repackMeter.spentWork });
      cost.addFieldBudgetWork(repackMeter.spentWork);
      spentWork += repackMeter.spentWork;
    }
    selectedRootIds = selection.selected_candidate_ids.flatMap((id) => {
      const slot = byCandId.get(id);
      const t = slot?.entry.target;
      if (t?.kind !== "source_evidence") return [];
      selectedSlotByRoot.set(t.root_id, slot!);
      return [t.root_id];
    });
  }
  const incremental = tryIncrementalRepackFallback({
    input, baseTask, baseIndex, pool, incumbentRoots, incumbentSlots, incumbentCands, budget, nonSourceEntries, cost, finalizationReserve,
    manifestPins, trialAcquiredRootIds, addedRootIds, newlyCoveredBytes, maxSourceSlots, selectorWork, selection,
    selectedRootIds, selectedSlotByRoot, singletonSlotByRoot, witnessSlotByRoot, candsByRoot, assemble, fitCandidate, startedAt,
    incumbentFitVerified: admissibleIncumbent
  });
  spentWork += incremental.extraWork;
  if (incremental.accepted !== undefined) {
    return { ...incremental.accepted, spentWork };
  }
  const retainedSelected = incumbentCands.length > 0 && selection?.selected_candidate_ids.length === incumbentCands.length
    && selection.selected_candidate_ids.every((id, i) => id === incumbentCands[i]?.candidate_id);
  const retainIncumbentBackup = selection === undefined || (admissibleIncumbent && incumbentRoots.length > 0 &&
    (retainedSelected || !completeIncumbent || !selection.score_verified || !selection.anytime_bounds?.encoder_fit_verified));
  const finalRoots = retainIncumbentBackup ? [...incumbentRoots] : selectedRootIds;
  return {
    selectedRootIds: finalRoots,
    assembled: assemble(finalRoots, retainIncumbentBackup ? incumbentSlots : selectedSlotByRoot),
    diagnostics: { ...(selection?.anytime_bounds === undefined ? {} : { anytime_bounds: selection.anytime_bounds }), candidate_count: candidates.length, selected_roots: finalRoots, select_ms: Math.max(0, performance.now() - startedAt) },
    spentWork, retainIncumbentBackup
  };
}

function runRepackSelection(params: Readonly<{
  candidates: readonly PackCandidatePassage[];
  byCandId: ReadonlyMap<string, PoolSlot>;
  maxSourceSlots: number;
  budget: Readonly<{ max_total_tokens: number }>;
  incumbentIds: readonly string[];
  incumbentFitVerified: boolean;
  baseTask: RecallTaskEvidenceContext;
  repackMeter: SourceSemanticResourceLedger;
  assemble: (roots: readonly string[], slots: ReadonlyMap<string, PoolSlot>) => RepackCandidateAssembly;
  fitCandidate: RepackWithAcquiredParams["fitCandidate"];
}>) {
  const { candidates, byCandId, maxSourceSlots, budget, incumbentIds, incumbentFitVerified, baseTask, repackMeter, assemble, fitCandidate } = params;
  return selectJointIntervalUnionPack({
    candidates, max_slots: maxSourceSlots, max_source_bytes: budget.max_total_tokens,
    ...(incumbentIds.length === 0 ? {} : { incumbent_candidate_ids: incumbentIds }),
    ...(incumbentFitVerified ? { incumbent_fit_verified: true } : {}),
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
      const selectedSlots = new Map<string, PoolSlot>();
      for (const c of selected) {
        const slot = byCandId.get(c.candidate_id);
        if (slot !== undefined) selectedSlots.set(c.root_id, slot);
      }
      const trial = assemble(selectedRoots, selectedSlots);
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
}

function tryIncrementalRepackFallback(params: Readonly<{
  input: ConditionalFieldRecallRequest; baseTask: RecallTaskEvidenceContext; baseIndex: InformationIndex;
  pool: Readonly<{ byRoot: Map<string, PoolSlot>; nonSourceEntries: IndexEntry[] }>; incumbentRoots: readonly string[];
  incumbentSlots: ReadonlyMap<string, PoolSlot>; incumbentCands: readonly PackCandidatePassage[]; incumbentFitVerified: boolean;
  budget: Readonly<{ max_total_tokens: number; max_encoded_bytes: number }>; nonSourceEntries: readonly IndexEntry[];
  cost: RequestCostLedger; finalizationReserve: number; manifestPins?: readonly ScopeInventoryPin[];
  trialAcquiredRootIds: ReadonlySet<string>; addedRootIds: readonly string[]; newlyCoveredBytes: number;
  maxSourceSlots: number; selectorWork: number; selection: ReturnType<typeof selectJointIntervalUnionPack> | undefined;
  selectedRootIds: readonly string[]; selectedSlotByRoot: ReadonlyMap<string, PoolSlot>;
  singletonSlotByRoot: ReadonlyMap<string, PoolSlot>; witnessSlotByRoot: ReadonlyMap<string, PoolSlot>;
  assemble: (roots: readonly string[], slots: ReadonlyMap<string, PoolSlot>) => RepackCandidateAssembly;
  candsByRoot: ReadonlyMap<string, readonly PackCandidatePassage[]>; fitCandidate: RepackWithAcquiredParams["fitCandidate"]; startedAt: number;
}>) {
  const {
    input, baseTask, baseIndex, pool, incumbentRoots, incumbentSlots, incumbentCands, incumbentFitVerified, budget, nonSourceEntries, cost, finalizationReserve,
    manifestPins, trialAcquiredRootIds, addedRootIds, newlyCoveredBytes, maxSourceSlots, selectorWork, selection,
    selectedRootIds, selectedSlotByRoot, singletonSlotByRoot, witnessSlotByRoot, candsByRoot, assemble, fitCandidate, startedAt
  } = params;
  const needsFallback = (addedRootIds.length > 0 || newlyCoveredBytes > 0)
    && (selectorWork < 2 || selection?.anytime_bounds?.stop_reason === "budget_interrupted");
  const initialWork = availableLoopWork(input, cost, finalizationReserve);
  if (!needsFallback || initialWork < 1) return { extraWork: 0 };
  const hasVerifiedSelection = selection?.score_verified === true && selection.anytime_bounds?.encoder_fit_verified === true;
  const baseIncumbentRoots = (hasVerifiedSelection ? selectedRootIds : incumbentRoots).filter((r) => pool.byRoot.has(r)).slice(0, maxSourceSlots);
  const pendingAdditions = addedRootIds.filter((id) => pool.byRoot.has(id) && !baseIncumbentRoots.includes(id));
  const incrementalRoots = buildFallbackIncrementalRoots(baseIncumbentRoots, pendingAdditions, maxSourceSlots, candsByRoot);
  if (incrementalRoots.length === 0) return { extraWork: 0 };
  const isPassage = input.response_view === "passage";
  const taskContext: PackTaskContext = {
    contract: baseTask.contract, observations: baseTask.observations,
    ...(baseTask.equality_edges === undefined ? {} : { equality_edges: baseTask.equality_edges }),
    ...(baseTask.difference_edges === undefined ? {} : { difference_edges: baseTask.difference_edges }),
    ...(baseTask.guard_constraints === undefined ? {} : { guard_constraints: baseTask.guard_constraints }),
    ...(baseTask.scope_certificate === undefined ? {} : { scope_certificate: baseTask.scope_certificate })
  };
  const fallbackMeter = new SourceSemanticResourceLedger({ work_units: initialWork, memory_bytes: Math.max(1024, Math.min(budget.max_encoded_bytes * 4, input.budget.memory_bytes)) });
  let syncedWork = 0;
  const syncFallbackWork = (): void => {
    const delta = Math.max(0, fallbackMeter.spentWork - syncedWork);
    if (delta <= 0) return;
    cost.add("index", { budget_work: delta });
    cost.addFieldBudgetWork(delta);
    syncedWork += delta;
  };
  const obsCount = baseTask.observations.length;
  const singleTrialWork = obsCount + (baseTask.equality_edges?.length ?? 0) + (baseTask.difference_edges?.length ?? 0) + (baseTask.guard_constraints?.length ?? 0) + 1 + 2 * Math.min(32, obsCount * obsCount) + Math.max(2, 2 * Math.max(1, maxSourceSlots) + 1);
  try {
    if (incumbentFitVerified && incumbentRoots.length !== incumbentCands.length) return { extraWork: 0 };
    const prior = hasVerifiedSelection ? buildPackCandidatesForEvaluation(
      baseIncumbentRoots, selectedSlotByRoot, incumbentSlots, input.workspace_id, baseTask, isPassage, trialAcquiredRootIds, manifestPins
    ) : incumbentFitVerified ? incumbentCands : [];
    const incumbentScore = prior.length === 0 ? emptyPackScore(true) : evaluatePack(prior, taskContext, undefined, fallbackMeter);
    const trimmed = [...incrementalRoots];
    const preferredRoots = new Set(addedRootIds);
    const hasPremiseGoals = (baseTask.contract.premise_goals?.length ?? 0) > 0;
    const explicitEndpoints = hasExplicitEndpointOrder(baseTask.contract.premise_goals);
    for (let trimSteps = 0; trimmed.length > 0 && trimSteps < incrementalRoots.length && fallbackMeter.work >= 1; trimSteps += 1) {
      const fitted = nextFittingWidthTrials({
        trimmed, pool, baseIndex, baseTask, input, maxTotalTokens: budget.max_total_tokens, maxEncodedBytes: budget.max_encoded_bytes,
        meter: fallbackMeter, nonSourceCount: nonSourceEntries.length, isPassage, selectedSlotByRoot, singletonSlotByRoot,
        witnessSlotByRoot, candsByRoot, preferredRoots
      });
      if (fitted.length === 0) break;
      const slotTrials = fallbackMeter.work < singleTrialWork * 2
        ? [...fitted].reverse()
        : (fallbackMeter.work < singleTrialWork * 3 && fitted.length === 3 ? [fitted[0]!, fitted[2]!, fitted[1]!] : fitted);
      for (const { roots: trialRoots, slotMap } of slotTrials) {
        const trialCands = buildPackCandidatesForEvaluation(trialRoots, slotMap, pool.byRoot, input.workspace_id, baseTask, isPassage, trialAcquiredRootIds, manifestPins);
        const trialScore = evaluatePack(trialCands, taskContext, undefined, fallbackMeter);
        if (trialScore === null || (incumbentScore !== null && !isStrictlyBetter(trialScore, incumbentScore, true,
          baseTask.contract.objective, hasPremiseGoals, explicitEndpoints))) continue;
        const assemblyWork = Math.max(1, trialCands.length);
        const verifyWork = Math.max(1, trialRoots.length + 1);
        if (fallbackMeter.work < assemblyWork + verifyWork) {
          if (fallbackMeter.work > 0) fallbackMeter.charge(fallbackMeter.work, 0, "repack fallback fit exhausted");
          syncFallbackWork();
          continue;
        }
        fallbackMeter.charge(assemblyWork, 0, "repack fallback candidate assembly");
        const trial = assemble(trialRoots, slotMap);
        fallbackMeter.charge(verifyWork, 0, "repack fallback receipt verification");
        syncFallbackWork();
        let fits = false;
        try { fits = fitCandidate(trial, trialRoots, 0); } catch { fits = false; }
        if (fits) {
          const lowerBoundL = Math.max(0, Math.trunc(scalarUtility(trialScore, taskContext)));
          const upperBoundU = Math.max(lowerBoundL, Math.trunc(selection?.anytime_bounds?.upper_bound_U ?? computeFallbackInterruptedUb(trialCands, maxSourceSlots, taskContext)));
          const prevF = selection?.anytime_bounds?.frontier_summary;
          return {
            extraWork: syncedWork,
            accepted: {
              selectedRootIds: trialRoots, assembled: trial, retainIncumbentBackup: false,
              diagnostics: {
                candidate_count: pool.byRoot.size, selected_roots: trialRoots, select_ms: Math.max(0, performance.now() - startedAt),
                anytime_bounds: { lower_bound_L: lowerBoundL, upper_bound_U: upperBoundU, stop_reason: "budget_interrupted" as const, encoder_fit_verified: true, frontier_summary: { unsplit_nodes: prevF?.unsplit_nodes ?? Math.max(1, pool.byRoot.size), pruned_by_upper_bound: prevF?.pruned_by_upper_bound ?? 0, pruned_by_shared_dominance: prevF?.pruned_by_shared_dominance ?? 0, max_frontier_ub: upperBoundU } }
              }
            }
          };
        }
      }
      if (!dropTrailingLowestTierRoot(trimmed, candsByRoot, preferredRoots)) break;
    }
  } catch (err) {
    if (!(err instanceof SourceSemanticResourceExhausted)) throw err;
  } finally {
    syncFallbackWork();
  }
  return { extraWork: syncedWork };
}

/** Verifies rendered passage text and passage enrichment charges fit within the encoded envelope budget. */
export function fitsPassageHandlerEnvelope(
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
    const entries = wire.index?.entries ?? [];
    for (const [i, entry] of entries.entries()) {
      const extras = enrichment[indexEntryCacheKey(entry)]?.extra_fragments;
      if (extras === undefined || extras.length === 0) continue;
      const item = passage.items[i];
      if (item?.kind !== "source_passage" || extras.some((extra) => !item.fragments.some((fragment) =>
        fragment.start_byte === extra.start_byte && fragment.end_byte === extra.end_byte && fragment.text === extra.text))) return false;
    }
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

function captureOpenAtByPin(
  slots: ReadonlyMap<string, PoolSlot>,
  enrichment: Readonly<Record<string, PassageItemEnrichment>> | undefined
): ReadonlyMap<string, number> {
  const offsets = new Map<string, number>();
  for (const slot of slots.values()) {
    if (slot.entry.target.kind !== "source_evidence") continue;
    const openAt = enrichment?.[indexEntryCacheKey(slot.entry)]?.open_at;
    if (openAt !== undefined && !slotCoversOffset(slot, openAt)) offsets.set(versionedPinKey(slot.entry.target), openAt);
  }
  return offsets;
}

function slotCoversOffset(slot: PoolSlot, offset: number): boolean {
  return slotIntervals(slot, true).some(({ start_byte, end_byte }) => start_byte <= offset && offset < end_byte);
}

/** Assembles a candidate InformationIndex and its associated previews, metadata, and enrichment maps. */
function assembleCandidateIndex(
  originIndex: InformationIndex,
  baseIndex: InformationIndex,
  pool: Readonly<{ byRoot: Map<string, PoolSlot>; nonSourceEntries: IndexEntry[] }>,
  selectedRootIds: readonly string[],
  nonSourceOverride?: readonly IndexEntry[],
  slotOverrides?: ReadonlyMap<string, PoolSlot>,
  passageOpenAt?: ReadonlyMap<string, number>
) {
  const entries: IndexEntry[] = [];
  const previews = new Map<string, string>();
  const metadata: Record<string, RecallSourceMetadata> = {};
  const enrichment: Record<string, PassageItemEnrichment> = {};
  for (const rootId of selectedRootIds) {
    const slot = slotOverrides?.get(rootId) ?? pool.byRoot.get(rootId);
    if (slot === undefined) continue;
    entries.push(slot.entry);
    const key = indexEntryCacheKey(slot.entry);
    previews.set(key, slot.preview);
    if (slot.metadata !== undefined) metadata[key] = slot.metadata;
    if (passageOpenAt === undefined || slot.entry.target.kind !== "source_evidence") continue;
    const oldOpenAt = passageOpenAt.get(versionedPinKey(slot.entry.target));
    const openAt = oldOpenAt === undefined || slotCoversOffset(slot, oldOpenAt) ? undefined : oldOpenAt;
    const extras = passageSlotExtras(slot);
    if (openAt !== undefined || extras.length > 0) enrichment[key] = {
      ...(openAt === undefined ? {} : { open_at: openAt }),
      ...(extras.length === 0 ? {} : { extra_fragments: extras })
    };
  }
  entries.push(...(nonSourceOverride ?? pool.nonSourceEntries));
  const rawIndex: InformationIndex = {
    ...baseIndex, entries,
    representation: { ...baseIndex.representation, ...(entries.length > 1 ? { disclosure_codec: "page_delta" as const } : {}) }
  };
  const index = previewPreparedIndexContinuation(originIndex, rawIndex);
  return { index, previews, metadata, ...(Object.keys(enrichment).length === 0 ? {} : { enrichment }) };
}

/** Encodes a candidate index assembly into the public wire response surface. */
export function buildWireForAssembly(
  index: InformationIndex,
  previews: ReadonlyMap<string, string>,
  metadata: Readonly<Record<string, RecallSourceMetadata>>,
  surface: ObserverMemberIndexSurface | undefined,
  maxTotalTokens: number,
  deliveryId: string,
  governance?: BoundedActiveConstraintsResult
): SoulMemorySearchResponseWire {
  const results = encodeIndexResults(index, previews, maxTotalTokens, metadata);
  return encodeRecallPageResponse({
    delivery_id: deliveryId.startsWith("delivery_") ? deliveryId : `delivery_${deliveryId}`,
    index: frameEncodedIndex(index, results), results,
    active_constraints: governance?.constraints ?? [], active_constraints_count: governance?.total_count ?? null,
    active_constraints_completeness: governance?.completeness ?? "incomplete", degradation_reason: null,
    ...(surface?.member_index === undefined || surface.member_index.length === 0 ? {} : { member_index: surface.member_index })
  });
}

/** Builds passage-projection options from enrichment and directory-surface state. */
export function buildProjectionOpts(
  enrichment: Readonly<Record<string, PassageItemEnrichment>> | undefined,
  surface: ObserverMemberIndexSurface | undefined
): ProjectPassageRecallOptions {
  return {
    ...(surface?.continuity_by_label === undefined ? {} : { continuityByLabel: surface.continuity_by_label }),
    ...(surface?.directory_attribution_by_label === undefined ? {} : { directoryAttributionByLabel: surface.directory_attribution_by_label }),
    ...(enrichment === undefined ? {} : { enrichmentByEntryKey: enrichment })
  };
}

/** Clones the mutable candidate pool map for step-level checkpoint rollback. */
export function clonePoolByRoot(source: ReadonlyMap<string, PoolSlot>): Map<string, PoolSlot> {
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

/** Restores the mutable candidate pool map from a captured checkpoint. */
export function restorePoolByRoot(target: Map<string, PoolSlot>, backup: ReadonlyMap<string, PoolSlot>): void {
  target.clear();
  for (const [k, v] of backup) target.set(k, v);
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

/** Refreshes the directory member-index surface for the current delivered source entries. */
export function refreshMemberSurface(input: ConditionalFieldRecallRequest, index: InformationIndex): ObserverMemberIndexSurface | undefined {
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
  const workUnitsSpent = cost.totalBudgetWork() ?? Object.values(actual.phases).reduce((s, ph) => s + (ph?.budget_work ?? 0), 0);
  return {
    max_encoded_bytes: budget.max_encoded_bytes, max_total_tokens: budget.max_total_tokens, max_total_tokens_unit: "utf8_bytes" as const,
    page_budget: input.budget.page_budget, work_units_spent: Math.max(0, Math.trunc(workUnitsSpent)),
    memory_bytes_spent: Math.max(0, Math.trunc(actual.charged_retained_bytes)), native_bytes_read: Math.max(0, Math.trunc(actual.native_bytes)),
    provider_calls: sumPreparedProviderCalls(input.prepared_query),
    garden_enqueue: 0 as const, open_actions_taken: openActionsTaken
  };
}
