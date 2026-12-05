import {
  SourceSemanticResourceExhausted, SourceSemanticResourceLedger, canonicalIndexEntryIdentity,
  indexEntryCacheKey, indexMemoryObjectId, sourceDisclosureFieldByteSavings, type IndexEntry, type InformationIndex,
  type MemorySearchResult, type SourceDeliveredSpan, type SourceDisclosure
} from "@do-soul/alaya-protocol";
import type { FieldEngineState } from "../conditional-field/engine/field-engine.js";
import { CoreError } from "../../shared/errors.js";
import { quoteIndexDeliveryRetention, type ProjectionProgress } from "./index-continuation.js";
import { MEMORY_PAYLOAD_READ_RESERVE, type BoundedIndexPayload } from "./index-payload.js";
import { encodeIndexResults, firstRecordedMessageCapEnd } from "./recall-page-encoding.js";
import { deliveryBudgetOf, framingReserve } from "./recall-page-fit.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import type { RequestCostLedger } from "./request-cost-ledger.js";
import { preferredPassageMessageEnds } from "./passage-message-units.js";

const PAGE_DELTA_PREFIX_LIMIT = 16;
const PASSAGE_PAGE_DELTA_PREFIX_LIMIT = 24;
const ORDINARY_PASSAGE_PAGE_DELTA_PREFIX_LIMIT = 32;
const CORE_MATCH_PRIORITY_SLOTS = 5;
const MAX_MATCH_REACH_PASSES = 4;
const MAX_RESIDUAL_NEXT_PASSES = 4;

type VerifiedCoreExtension = Readonly<{
  entry: IndexEntry; preview: string; span: SourceDeliveredSpan;
  deliveryBoundaries?: RecallSourceMetadata["delivery_boundaries"];
}>;

export interface PackableMembershipCandidate {
  readonly index: InformationIndex; readonly payload: BoundedIndexPayload; readonly framing: number;
  readonly retained: FieldEngineState; readonly first_retention: boolean;
}

export type PageDeltaPackingResult<TCandidate extends PackableMembershipCandidate> =
  | Readonly<{ candidate: TCandidate; packed: false; capFallbackMessages?: boolean }>
  | Readonly<{ candidate: TCandidate; packed: true; j: number; anyNextExtended: boolean; anyMessageCapped: boolean; restoreFragments: () => void }>;

function isInitialOrdinaryMembershipPage(input: ConditionalFieldRecallRequest, progress: ProjectionProgress): boolean {
  return input.continuation == null && progress.offset === 0
    && input.payload_continuation === undefined && input.encode_page === undefined;
}

function unreachedMatchStart(entry: IndexEntry, span: SourceDeliveredSpan | undefined): number | undefined {
  if (entry.target.kind !== "source_evidence" || entry.target.root_kind !== "source_record") return undefined;
  if (span?.content_complete !== false) return undefined;
  const startByte = entry.navigation?.location?.start_byte;
  return startByte !== undefined && startByte >= span.content_end ? startByte : undefined;
}

function isEntryMessageCapped(entry: IndexEntry, payload: BoundedIndexPayload): boolean {
  const cacheKey = indexEntryCacheKey(entry), objectId = indexMemoryObjectId(entry);
  const retainedPreview = payload.previews.get(cacheKey) ?? (objectId === undefined ? undefined : payload.previews.get(objectId));
  const metadata = payload.sourceMetadata[cacheKey] ?? (objectId === undefined ? undefined : payload.sourceMetadata[objectId]);
  return firstRecordedMessageCapEnd(entry, retainedPreview, metadata) !== undefined;
}

function lockFragmentsRange(
  payload: BoundedIndexPayload, entries: readonly IndexEntry[], fragments: readonly MemorySearchResult[], start: number, end: number
): void {
  for (let i = start; i < end; i++) {
    const frag = fragments[i]!;
    if (frag.payload_available !== true) { payload.omitDeliveredFragment(entries[i]!); continue; }
    payload.lockDeliveredFragment(entries[i]!, frag.content_preview, frag.target.kind === "source_evidence" ? frag.target.span : undefined);
  }
}

export function prepareInitialPageDeltaPacking<TCandidate extends PackableMembershipCandidate>(params: Readonly<{
  input: ConditionalFieldRecallRequest; projectionProgress: ProjectionProgress; candidate: TCandidate; cost: RequestCostLedger;
  remainingWorkFields: (state: FieldEngineState, total: number) => Pick<FieldEngineState, "remaining_reserve" | "remaining_exploration">;
  projectAtWidth: (nextAvailableWork: number, nextMemoryBytes: number, width: number) => TCandidate;
}>): PageDeltaPackingResult<TCandidate> {
  const { input, projectionProgress, cost, remainingWorkFields, projectAtWidth } = params;
  let candidate = params.candidate;
  if (!isInitialOrdinaryMembershipPage(input, projectionProgress)) return { candidate, packed: false };
  if (candidate.index.entries.length === 0 || candidate.index.completeness.logical_index === "invalidated") {
    return { candidate, packed: false };
  }
  const stampedIndex = candidate.payload.applyDeliveredSpans(candidate.index);
  const ordinaryPassage = candidate.payload.balancedMembershipHydration;
  const prefixLimit = Math.min(stampedIndex.entries.length, ordinaryPassage ? ORDINARY_PASSAGE_PAGE_DELTA_PREFIX_LIMIT
    : input.response_view === "passage" ? PASSAGE_PAGE_DELTA_PREFIX_LIMIT : PAGE_DELTA_PREFIX_LIMIT);
  const available = candidate.retained.remaining_exploration + candidate.retained.remaining_reserve;
  const stage1WorkBudget = Math.max(0, available - framingReserve(prefixLimit + 1));
  if (stage1WorkBudget < prefixLimit) return { candidate, packed: false };

  const maxTotalTokens = deliveryBudgetOf(input).max_total_tokens;
  const ledger = new SourceSemanticResourceLedger({ work_units: stage1WorkBudget, memory_bytes: candidate.payload.remainingMemoryBytes });
  const preferredEnds = ordinaryPassage
    ? preferredPassageMessageEnds(stampedIndex.entries.slice(0, CORE_MATCH_PRIORITY_SLOTS), candidate.payload, maxTotalTokens)
    : undefined;
  const partitioned = partitionVirtualLiteralPages(stampedIndex, prefixLimit, maxTotalTokens, candidate.payload, ledger, cost, preferredEnds);
  const postStage1Work = Math.max(0, available - ledger.spentWork);
  const withStage1Spend = (target: TCandidate): TCandidate => ({
    ...target, retained: { ...target.retained, ...remainingWorkFields(target.retained, postStage1Work) }
  });
  if (partitioned === null || partitioned.fragments.length === 0 || partitioned.firstVirtualWidth === 0) {
    return { candidate: withStage1Spend(candidate), packed: false };
  }
  if (partitioned.exceedsPrefixLimit) {
    return {
      candidate: withStage1Spend(candidate), packed: false,
      capFallbackMessages: stampedIndex.entries.length > 1
        && stampedIndex.entries.some(entry => isEntryMessageCapped(entry, candidate.payload))
    };
  }
  const coreLimit = Math.max(partitioned.firstVirtualWidth, Math.min(CORE_MATCH_PRIORITY_SLOTS, partitioned.fragments.length));
  const core = selectWidenedDeltaPrefix(partitioned.fragments.slice(0, coreLimit), maxTotalTokens);
  if (core.j < partitioned.firstVirtualWidth || core.j === 0) return { candidate: withStage1Spend(candidate), packed: false };
  const cappedMask = stampedIndex.entries.slice(0, partitioned.fragments.length)
    .map(entry => stampedIndex.entries.length > 1 && isEntryMessageCapped(entry, candidate.payload));
  // If multi-candidate capping still narrows Page 1 to one row, drop the cap immediately so the outer uncapped fit delivers all hydrated messages that fit.
  if (core.j === 1 && cappedMask[0] === true) return { candidate: withStage1Spend(candidate), packed: false };

  const hasCoreUnreachedMatch = partitioned.fragments.slice(0, core.j).some((frag, i) =>
    unreachedMatchStart(stampedIndex.entries[i]!, frag.target.kind === "source_evidence" ? frag.target.span : undefined) !== undefined
  );
  // Ordinary passage pages fund the ordered membership prefix first. A distant
  // match can extend in the residual pass without removing already-fitted roots.
  const packedPlan = hasCoreUnreachedMatch && !ordinaryPassage
    ? prepareMatchReachingPlan({ candidate, stampedEntries: stampedIndex.entries, partitioned, prefixLimit, core, postStage1Work,
      deliveredEntries: projectionProgress.delivered_entries, cost, remainingWorkFields, projectAtWidth })
    : prepareFastPathPlan({ candidate, partitioned, prefixLimit, maxTotalTokens, postStage1Work, withStage1Spend,
      remainingWorkFields, projectAtWidth });
  if (!packedPlan.ok) return { candidate: packedPlan.candidate, packed: false };

  const nextOutcome = runResidualNextCompletions({
    candidate: packedPlan.candidate, j: packedPlan.widenedJ, initialResidualBytes: packedPlan.widenedResidualBytes,
    initialStopped: packedPlan.rejectedCoreSlots,
    deliveredEntries: projectionProgress.delivered_entries, cost, remainingWorkFields
  });
  const anyExtended = packedPlan.anyCoreExtended || nextOutcome.anyNextExtended;
  const anyMessageCapped = packedPlan.widenedJ > 1 && cappedMask.slice(0, packedPlan.widenedJ).some(Boolean);
  if (packedPlan.widenedJ === partitioned.firstVirtualWidth && !anyExtended && packedPlan.widenedTotalSavings === 0 && !anyMessageCapped) {
    packedPlan.restoreFragments();
    return { candidate: nextOutcome.candidate, packed: false };
  }
  return {
    candidate: nextOutcome.candidate, packed: true, j: packedPlan.widenedJ,
    anyNextExtended: anyExtended, anyMessageCapped, restoreFragments: packedPlan.restoreFragments
  };
}

type PlanOutcome<TCandidate extends PackableMembershipCandidate> =
  | Readonly<{ ok: false; candidate: TCandidate }>
  | Readonly<{ ok: true; candidate: TCandidate; widenedJ: number; widenedResidualBytes: number;
    widenedTotalSavings: number; anyCoreExtended: boolean; rejectedCoreSlots?: ReadonlySet<number>;
    restoreFragments: () => void }>;

function totalWorkOf(candidate: PackableMembershipCandidate): number {
  return candidate.retained.remaining_exploration + candidate.retained.remaining_reserve + candidate.framing;
}

function withRemainingWork<TCandidate extends PackableMembershipCandidate>(
  candidate: TCandidate,
  remainingTotalWork: number,
  remainingWorkFields: (state: FieldEngineState, total: number) => Pick<FieldEngineState, "remaining_reserve" | "remaining_exploration">
): TCandidate {
  const total = Math.max(0, remainingTotalWork);
  const nextFraming = Math.min(candidate.framing, total);
  return {
    ...candidate,
    framing: nextFraming,
    retained: { ...candidate.retained, ...remainingWorkFields(candidate.retained, Math.max(0, total - nextFraming)) }
  };
}

function prepareFastPathPlan<TCandidate extends PackableMembershipCandidate>(params: Readonly<{
  candidate: TCandidate; partitioned: NonNullable<ReturnType<typeof partitionVirtualLiteralPages>>;
  prefixLimit: number; maxTotalTokens: number; postStage1Work: number;
  withStage1Spend: (target: TCandidate) => TCandidate;
  remainingWorkFields: (state: FieldEngineState, total: number) => Pick<FieldEngineState, "remaining_reserve" | "remaining_exploration">;
  projectAtWidth: (nextAvailableWork: number, nextMemoryBytes: number, width: number) => TCandidate;
}>): PlanOutcome<TCandidate> {
  const { partitioned, prefixLimit, maxTotalTokens, postStage1Work, withStage1Spend, remainingWorkFields, projectAtWidth } = params;
  let candidate = params.candidate;
  const widened = selectWidenedDeltaPrefix(partitioned.fragments, maxTotalTokens);
  if (widened.j < partitioned.firstVirtualWidth || widened.j === 0) return { ok: false, candidate: withStage1Spend(candidate) };
  const originalEntries = candidate.index.entries;
  if (widened.j < originalEntries.length) {
    const preReprojectRestore = candidate.payload.snapshotDeliveredFragments(originalEntries.slice(0, prefixLimit));
    const inputWork = postStage1Work + candidate.framing;
    const reprojected = projectAtWidth(inputWork, candidate.payload.remainingMemoryBytes, widened.j);
    if (!matchesPrefixIdentity(reprojected.index.entries, originalEntries, widened.j)) {
      preReprojectRestore();
      return {
        ok: false,
        candidate: withRemainingWork(candidate, Math.min(inputWork, totalWorkOf(reprojected)), remainingWorkFields)
      };
    }
    candidate = reprojected;
  } else {
    candidate = withStage1Spend(candidate);
  }
  const restoreFragments = candidate.payload.snapshotDeliveredFragments(candidate.index.entries);
  lockFragmentsRange(candidate.payload, candidate.index.entries, partitioned.fragments, 0, widened.j);
  return {
    ok: true, candidate, widenedJ: widened.j, widenedResidualBytes: widened.residualBytes,
    widenedTotalSavings: widened.totalSavings, anyCoreExtended: false, restoreFragments
  };
}

function prepareMatchReachingPlan<TCandidate extends PackableMembershipCandidate>(params: Readonly<{
  candidate: TCandidate; stampedEntries: readonly IndexEntry[];
  partitioned: NonNullable<ReturnType<typeof partitionVirtualLiteralPages>>;
  prefixLimit: number; core: ReturnType<typeof selectWidenedDeltaPrefix>; postStage1Work: number;
  deliveredEntries: ProjectionProgress["delivered_entries"]; cost: RequestCostLedger;
  remainingWorkFields: (state: FieldEngineState, total: number) => Pick<FieldEngineState, "remaining_reserve" | "remaining_exploration">;
  projectAtWidth: (nextAvailableWork: number, nextMemoryBytes: number, width: number) => TCandidate;
}>): PlanOutcome<TCandidate> {
  const { stampedEntries, partitioned, prefixLimit, core, postStage1Work, deliveredEntries, cost, remainingWorkFields, projectAtWidth } = params;
  let candidate = params.candidate;
  const originalEntries = candidate.index.entries;
  // Snapshot only the prefix entries that match-reaching or widening can touch.
  const preCoreRestore = candidate.payload.snapshotDeliveredFragments(originalEntries.slice(0, prefixLimit));
  const reprojectWidth = originalEntries.length > core.j ? Math.min(prefixLimit, originalEntries.length) : 0;
  // Reserve framing + per-entry projection/payload hold for widened reprojection so optional match-reaching cannot starve it.
  const reprojectWorkHold = reprojectWidth * (1 + MEMORY_PAYLOAD_READ_RESERVE);
  const coreReach = runCoreMatchReaching({
    candidate, stampedEntries, fragments: partitioned.fragments, coreJ: core.j,
    coreResidualBytes: core.residualBytes, initialWork: postStage1Work + candidate.framing,
    reprojectWidth, reprojectWorkHold, deliveredEntries, cost
  });
  const tail = selectWidenedDeltaPrefix(
    partitioned.fragments.slice(core.j), Math.max(0, core.residualBytes - coreReach.extendedCoreBytes), core.anchorDisclosure
  );
  const widenedJ = core.j + tail.j;
  let restoreFragments = preCoreRestore;
  if (widenedJ < originalEntries.length) {
    preCoreRestore();
    const reprojected = projectAtWidth(coreReach.currentWork, candidate.payload.remainingMemoryBytes, widenedJ);
    if (!matchesPrefixIdentity(reprojected.index.entries, originalEntries, widenedJ)) {
      preCoreRestore();
      return {
        ok: false,
        candidate: withRemainingWork(candidate, Math.min(coreReach.currentWork, totalWorkOf(reprojected)), remainingWorkFields)
      };
    }
    candidate = reprojected;
    restoreFragments = candidate.payload.snapshotDeliveredFragments(candidate.index.entries);
    lockFragmentsRange(candidate.payload, candidate.index.entries, partitioned.fragments, 0, widenedJ);
    for (const ext of coreReach.verifiedExtensions) {
      candidate.payload.applyVerifiedExtension(ext.entry, ext.preview, ext.span, ext.deliveryBoundaries);
    }
  } else {
    lockFragmentsRange(candidate.payload, candidate.index.entries, partitioned.fragments, core.j, widenedJ);
    candidate = withRemainingWork(candidate, coreReach.currentWork, remainingWorkFields);
  }
  return {
    ok: true, candidate, widenedJ, widenedResidualBytes: tail.residualBytes,
    widenedTotalSavings: core.totalSavings + tail.totalSavings,
    anyCoreExtended: coreReach.extendedCoreBytes > 0, rejectedCoreSlots: coreReach.rejectedSlots, restoreFragments
  };
}

function matchesPrefixIdentity(entries: readonly IndexEntry[], originalEntries: readonly IndexEntry[], width: number): boolean {
  return entries.length === width && entries.every((entry, idx) =>
    canonicalIndexEntryIdentity(entry) === canonicalIndexEntryIdentity(originalEntries[idx]!)
  );
}

function virtualIndexSlice(stampedIndex: InformationIndex, entries: readonly IndexEntry[]): InformationIndex {
  return {
    ...stampedIndex, entries: [...entries],
    representation: {
      schema_version: stampedIndex.representation.schema_version, policy: stampedIndex.representation.policy,
      page_budget: entries.length, identity_tie_break: stampedIndex.representation.identity_tie_break
    }
  };
}

function deltaStepBytes(
  fragments: readonly MemorySearchResult[], initialAnchor: SourceDisclosure | undefined
): Readonly<{ deltaBytes: number; anchorDisclosure: SourceDisclosure | undefined }> {
  let anchorDisclosure = initialAnchor, deltaBytes = 0;
  for (const frag of fragments) {
    let savings = 0;
    if (frag.source_disclosure !== undefined) {
      if (anchorDisclosure === undefined) anchorDisclosure = frag.source_disclosure;
      else savings = sourceDisclosureFieldByteSavings(frag.source_disclosure, anchorDisclosure);
    }
    deltaBytes += frag.budget_state.token_estimate - savings;
  }
  return { deltaBytes, anchorDisclosure };
}

function partitionVirtualLiteralPages(
  stampedIndex: InformationIndex, prefixLimit: number, maxTotalTokens: number,
  payload: BoundedIndexPayload, ledger: SourceSemanticResourceLedger, cost: RequestCostLedger,
  preferredEnds?: ReadonlyMap<string, number>
): Readonly<{ fragments: readonly MemorySearchResult[]; firstVirtualWidth: number; exceedsPrefixLimit: boolean }> | null {
  const entries = stampedIndex.entries, fragments: MemorySearchResult[] = [];
  let firstVirtualWidth = 0, exceedsPrefixLimit = false, cursor = 0, exhausted = false;
  let anchorDisclosure: SourceDisclosure | undefined, runningDeltaBytes = 0;
  try {
    cost.time("index", () => {
      while (cursor < prefixLimit) {
        const slice = entries.slice(cursor, prefixLimit);
        let w = slice.length, fittedSlice: readonly MemorySearchResult[] = [];
        for (;;) {
          const enc = encodeIndexResults(
            virtualIndexSlice(stampedIndex, slice.slice(0, w)), payload.previews, maxTotalTokens, payload.sourceMetadata,
            () => ledger.charge(1, 0, "virtual page fragment partition"), undefined,
            { dependency_byte_limit: 0, first_recorded_message_only: entries.length > 1, preferred_message_ends: preferredEnds }
          );
          if (enc.length === w || w <= 1) { fittedSlice = enc; break; }
          const nextW = Math.min(w - 1, enc.length, slice.length - 1);
          if (nextW < 1) { fittedSlice = enc; break; }
          w = nextW;
        }
        if (fittedSlice.length === 0) break;
        if (cursor === 0) firstVirtualWidth = fittedSlice.length;
        const step = deltaStepBytes(fittedSlice, anchorDisclosure);
        anchorDisclosure = step.anchorDisclosure;
        runningDeltaBytes += step.deltaBytes;
        fragments.push(...fittedSlice);
        cursor += fittedSlice.length;
        if (cursor >= firstVirtualWidth && runningDeltaBytes > maxTotalTokens) break;
      }
      if (firstVirtualWidth === prefixLimit && entries.length > prefixLimit) {
        const probeWidth = prefixLimit + 1;
        const probe = encodeIndexResults(
          virtualIndexSlice(stampedIndex, entries.slice(0, probeWidth)), payload.previews, maxTotalTokens,
          payload.sourceMetadata, () => ledger.charge(1, 0, "virtual page prefix limit probe"), undefined,
          { dependency_byte_limit: 0, first_recorded_message_only: entries.length > 1, preferred_message_ends: preferredEnds }
        );
        exceedsPrefixLimit = probe.length === probeWidth;
      }
    });
  } catch (error) {
    if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
    exhausted = true;
  } finally {
    cost.add("index", { budget_work: ledger.spentWork, charged_retained_bytes: ledger.spentBytes });
  }
  return exhausted ? null : { fragments, firstVirtualWidth, exceedsPrefixLimit };
}

function selectWidenedDeltaPrefix(
  fragments: readonly MemorySearchResult[], maxTotalTokens: number, initialAnchor?: SourceDisclosure
): Readonly<{ j: number; residualBytes: number; totalSavings: number; anchorDisclosure: SourceDisclosure | undefined }> {
  let anchorDisclosure = initialAnchor, cumulativeBytes = 0, j = 0, profiledUsedBytes = 0, totalSavings = 0;
  for (let i = 0; i < fragments.length; i++) {
    const frag = fragments[i]!;
    let savings = 0;
    if (frag.source_disclosure !== undefined) {
      if (anchorDisclosure === undefined) anchorDisclosure = frag.source_disclosure;
      else savings = sourceDisclosureFieldByteSavings(frag.source_disclosure, anchorDisclosure);
    }
    const nextUsed = cumulativeBytes + frag.budget_state.token_estimate - savings;
    if (nextUsed > maxTotalTokens) break;
    cumulativeBytes = nextUsed;
    j = i + 1;
    profiledUsedBytes = cumulativeBytes;
    totalSavings += savings;
  }
  return { j, residualBytes: Math.max(0, maxTotalTokens - profiledUsedBytes), totalSavings, anchorDisclosure };
}

function tryExtendSlot(params: Readonly<{
  payload: BoundedIndexPayload; entry: IndexEntry; residualBytes: number; currentWork: number;
  framingHold: number; retentionBytes: number; cost: RequestCostLedger;
}>): Readonly<{ extendedBytes: number; nextWork: number; failed: boolean; budgetDeferred: boolean }> {
  let failed = false, budgetDeferred = false, spentWork = 0, extendedBytes = 0, nextWork = params.currentWork;
  try {
    const ext = params.cost.time("payload", () => params.payload.extendNextMessageBoundary({
      entry: params.entry, residualBytes: params.residualBytes, availableWork: params.currentWork,
      framingReserve: params.framingHold, retentionBytes: params.retentionBytes
    }));
    spentWork = ext.spentWork; extendedBytes = ext.extendedBytes;
    budgetDeferred = ext.reason === "budget_deferred";
  } catch (error) {
    if (!(error instanceof SourceSemanticResourceExhausted) && !(error instanceof CoreError)) throw error;
    failed = true;
    budgetDeferred = error instanceof SourceSemanticResourceExhausted;
  } finally {
    const work = params.payload.takeWork();
    params.cost.add("payload", work);
    const deducted = failed ? Math.max(spentWork, work.native_visits) : spentWork;
    nextWork = Math.max(0, params.currentWork - deducted);
  }
  return { extendedBytes, nextWork, failed, budgetDeferred };
}

function runCoreMatchReaching<TCandidate extends PackableMembershipCandidate>(params: Readonly<{
  candidate: TCandidate; stampedEntries: readonly IndexEntry[]; fragments: readonly MemorySearchResult[];
  coreJ: number; coreResidualBytes: number; initialWork: number;
  reprojectWidth: number; reprojectWorkHold: number;
  deliveredEntries: ProjectionProgress["delivered_entries"]; cost: RequestCostLedger;
}>): Readonly<{
  extendedCoreBytes: number; currentWork: number;
  verifiedExtensions: readonly VerifiedCoreExtension[]; rejectedSlots: ReadonlySet<number>;
}> {
  const { candidate, stampedEntries, fragments, coreJ, deliveredEntries, cost } = params;
  lockFragmentsRange(candidate.payload, candidate.index.entries, fragments, 0, coreJ);
  let residualBytes = params.coreResidualBytes, currentWork = params.initialWork, extendedCoreBytes = 0;
  const retentionBytes = quoteIndexDeliveryRetention(
    deliveredEntries, candidate.index.entries.slice(0, fragments.length), candidate.first_retention
  );
  const framingHold = framingReserve(Math.max(fragments.length, params.reprojectWidth)) + params.reprojectWorkHold;
  const extendedSlots = new Set<number>(), stoppedSlots = new Set<number>(), rejectedSlots = new Set<number>();
  for (let pass = 0; pass < MAX_MATCH_REACH_PASSES && residualBytes > 0; pass++) {
    let passExtended = false, failed = false;
    for (let i = 0; i < coreJ && residualBytes > 0; i++) {
      if (stoppedSlots.has(i)) continue;
      const entry = candidate.index.entries[i]!, stamped = stampedEntries[i]!;
      if (unreachedMatchStart(stamped, candidate.payload.deliveredSpanFor(entry)) === undefined) {
        stoppedSlots.add(i); continue;
      }
      const attempt = tryExtendSlot({
        payload: candidate.payload, entry, residualBytes, currentWork, framingHold, retentionBytes, cost
      });
      currentWork = attempt.nextWork;
      if (attempt.failed) { if (!attempt.budgetDeferred) rejectedSlots.add(i); failed = true; break; }
      if (attempt.extendedBytes > 0) {
        residualBytes -= attempt.extendedBytes; extendedCoreBytes += attempt.extendedBytes;
        extendedSlots.add(i); passExtended = true;
        if (unreachedMatchStart(stamped, candidate.payload.deliveredSpanFor(entry)) === undefined) stoppedSlots.add(i);
      } else { stoppedSlots.add(i); if (!attempt.budgetDeferred) rejectedSlots.add(i); }
    }
    if (failed || !passExtended) break;
  }
  const verifiedExtensions: VerifiedCoreExtension[] = [];
  for (const i of extendedSlots) {
    const entry = candidate.index.entries[i]!, cacheKey = indexEntryCacheKey(entry);
    const preview = candidate.payload.previews.get(cacheKey), span = candidate.payload.deliveredSpanFor(entry);
    if (preview !== undefined && span !== undefined) {
      verifiedExtensions.push({
        entry, preview, span, deliveryBoundaries: candidate.payload.sourceMetadata[cacheKey]?.delivery_boundaries
      });
    }
  }
  return { extendedCoreBytes, currentWork, verifiedExtensions, rejectedSlots };
}

function runResidualNextCompletions<TCandidate extends PackableMembershipCandidate>(params: Readonly<{
  candidate: TCandidate; j: number; initialResidualBytes: number;
  initialStopped?: ReadonlySet<number>;
  deliveredEntries: ProjectionProgress["delivered_entries"]; cost: RequestCostLedger;
  remainingWorkFields: (state: FieldEngineState, total: number) => Pick<FieldEngineState, "remaining_reserve" | "remaining_exploration">;
}>): Readonly<{ candidate: TCandidate; anyNextExtended: boolean }> {
  const { candidate, j, deliveredEntries, cost, remainingWorkFields } = params;
  let residualBytes = params.initialResidualBytes, anyNextExtended = false;
  if (residualBytes <= 0) return { candidate, anyNextExtended };
  let currentWork = totalWorkOf(candidate);
  const retentionBytes = quoteIndexDeliveryRetention(deliveredEntries, candidate.index.entries, candidate.first_retention);
  const framingHold = framingReserve(j), stoppedSlots = new Set<number>(params.initialStopped);
  for (let pass = 0; pass < MAX_RESIDUAL_NEXT_PASSES && residualBytes > 0; pass++) {
    const unreachedOrder: number[] = [], fallbackOrder: number[] = [];
    for (let i = 0; i < j; i++) {
      if (stoppedSlots.has(i)) continue;
      const entry = candidate.index.entries[i]!, span = candidate.payload.deliveredSpanFor(entry);
      if (span?.content_complete === true) { stoppedSlots.add(i); continue; }
      if (unreachedMatchStart(entry, span) !== undefined) unreachedOrder.push(i);
      else fallbackOrder.push(i);
    }
    let passExtended = false, failed = false;
    for (const i of [...unreachedOrder, ...fallbackOrder]) {
      if (residualBytes <= 0) break;
      const attempt = tryExtendSlot({
        payload: candidate.payload, entry: candidate.index.entries[i]!, residualBytes, currentWork,
        framingHold, retentionBytes, cost
      });
      currentWork = attempt.nextWork;
      if (attempt.failed) { failed = true; break; }
      if (attempt.extendedBytes > 0) {
        residualBytes -= attempt.extendedBytes; anyNextExtended = true; passExtended = true;
      } else { stoppedSlots.add(i); }
    }
    if (failed || !passExtended) break;
  }
  return {
    candidate: withRemainingWork(candidate, currentWork, remainingWorkFields),
    anyNextExtended
  };
}
