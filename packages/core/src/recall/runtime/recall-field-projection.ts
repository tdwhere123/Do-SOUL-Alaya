import { releasableNavigationBytes } from "./native-navigation-projection.js";
import { captureRecallPageAttempt, deliveryBudgetOf, fitProjectedRecallPage, framingReserve, framingInterruption, pageResourceRefusal,
  type RecallPageAttempt, type RecallPageFit, type RecallPageFitObservation, type RecallPageInterruption } from "./recall-page-fit.js";
import type { RecallProgressDelivery } from "./recall-progress-delivery.js";
import { SourceSemanticResourceLedger,
  CONDITIONAL_FIELD_SCHEMA_VERSION, sharedProductIdentity, indexEntryCacheKey,
  stableCanonicalStringify,
  type InformationIndex, type QueryInterpretation } from "@do-soul/alaya-protocol";
import { interpretationIdentity } from "../conditional-field/query/compile-query.js";
import type { FieldEngineState } from "../conditional-field/engine/field-engine.js";
import { fieldProgressFingerprint, retainedProjectionPreparationAdvanced } from "../conditional-field/index/facet-visit-accounting.js";
import { BoundedIndexPayload } from "./index-payload.js";
import { deliveredPayloadEntry, recallDeliveryIdentity, issuedDeliveryRevoked,
  invalidateFieldDelivery, replayIssuedDelivery, replayIssuedIndex, resumeIndexProjection,
  observationSettled, facetIndexStillOpen, quoteIndexDeliveryRetention } from "./index-continuation.js";
import { attachIndexSurfaces, commitPreparedIndex, prepareIndexCommit, prepareFittedProgressCommit, replayIssuedSurfaces } from "./recall-index-commit.js";
import { enrichSettledPassagePage } from "./passage-match-enrichment.js";
import { refitPassageEnrichment } from "./passage-match-refit.js";
import { fitOptionalDependencies, projectPayloadPage, remainingWorkFields, type ProjectionContext } from "./recall-field-payload-projection.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import type { RequestCostLedger } from "./request-cost-ledger.js";
import { governanceManifestationCeilings, governanceManifestationFor } from "./governance-manifestation.js";
import { CoreError } from "../../shared/errors.js";
import { sourceDeliveryConditions } from "./source-delivery-prefix.js";
import { prepareInitialPageDeltaPacking } from "./page-delta-packing.js";
import { measureTaskDeliveryReceiptOverhead, recordIndexTaskSelection } from "./task-evidence-page-selection.js";

import { projectMembershipCandidate } from "./recall-membership-candidate.js";
import { fitAssistantOpening } from "./assistant-opening-fit.js";
import { annotatePublicIndex, invalidatedPublicIndex } from "./recall-public-index.js";

export function projectFromField(
  state: FieldEngineState,
  input: ConditionalFieldRecallRequest,
  interpretation: QueryInterpretation,
  retain: ((state: FieldEngineState) => void) | undefined,
  cost: RequestCostLedger,
  restored?: FieldEngineState,
  progressDelivery?: RecallProgressDelivery,
  recordRemainingWork?: (work: number) => void
): InformationIndex {
  const snapshot = state.binding.kind === "bound"
    ? state.binding.snapshot
    : {
      schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
      snapshot_id: state.snapshot_id,
      query_id: state.query_id,
      seeds: [...state.seeds],
      values: [],
      retained_transitions: [...state.transitions],
      facets: [...state.facets]
    };
  const ceilings = governanceManifestationCeilings(input.governance?.paths ?? []);
  const manifestationFor = (id: string) => input.governance === undefined ? "excerpt" as const
    : governanceManifestationFor(id, ceilings, input.governance.completeness === "complete"
      && !input.governance.temporal_uncertain);
  const retained = state;
  const projectionProgress = resumeIndexProjection(state, snapshot);
  const { query_key: queryKey, request_digest: requestDigest } = progressDelivery ?? recallDeliveryIdentity(input);
  const issued = input.continuation == null ? undefined : replayIssuedDelivery(requestDigest);
  if (issued !== undefined) {
    const eligible = new Set(snapshot.values
      .filter((value) => value.accepting)
      .map((value) => sharedProductIdentity(value.state)));
    if (issuedDeliveryRevoked(issued, eligible)) {
      invalidateFieldDelivery(queryKey);
      return annotatePublicIndex(invalidatedPublicIndex(interpretation, input), interpretation);
    }
    const replayed = replayIssuedIndex(issued);
    const surface = replayIssuedSurfaces(requestDigest);
    // Identity deliberately excludes delivery allowance. Recheck the actual current
    // envelope, without rehydrating or recharging the retained page's old work.
    const meter = new SourceSemanticResourceLedger({
      work_units: state.remaining_exploration + state.remaining_reserve,
      memory_bytes: state.remaining_memory_bytes });
    let fitted;
    try {
      fitted = fitProjectedRecallPage({ index: replayed, previews: surface?.previews ?? new Map(),
        metadata: surface?.metadata ?? {}, request: input, request_digest: requestDigest, meter });
    } finally {
      cost.add("index", { budget_work: meter.spentWork, charged_retained_bytes: meter.spentBytes });
      recordRemainingWork?.(meter.work);
    }
    if (fitted.interruption !== undefined) throw framingInterruption(fitted.interruption, fitted.observation);
    if (!fitted.fits || stableCanonicalStringify(fitted.index) !== stableCanonicalStringify(replayed)
      || stableCanonicalStringify(fitted.metadata) !== stableCanonicalStringify(surface?.metadata ?? {})
      || replayed.entries.some(entry => fitted.previews.get(indexEntryCacheKey(entry))
        !== surface?.previews.get(indexEntryCacheKey(entry)))) {
      throw pageResourceRefusal({ message: "Recall replay cannot fit its unchanged public envelope",
        fit: fitted.observation });
    }
    const refittedEnrichment = input.response_view === "passage"
      ? refitPassageEnrichment({
        enrichment: surface?.passageEnrichment,
        fitted,
        request: input,
        requestDigest,
        remainingMemoryBytes: meter.bytes,
        remainingWork: meter.work,
        onWork: ({ budget_work = 0 }) => {
          meter.charge(budget_work, 0, "passage replay framing");
          cost.add("index", { budget_work });
        }
      })
      : undefined;
    attachIndexSurfaces(replayed, fitted.previews, fitted.metadata, refittedEnrichment);
    retain?.({ ...retained, remaining_memory_bytes: meter.bytes, ...remainingWorkFields(retained, meter.work) });
    return replayed;
  }
  const payloadRequest = input.payload_continuation;
  const prior = payloadRequest?.dependency === undefined ? undefined : deliveredPayloadEntry(queryKey, payloadRequest.target);
  const payloadContinuation = prior?.entry.target.kind === "source_evidence" && payloadRequest !== undefined
    ? { ...payloadRequest, target: prior.entry.target } : payloadRequest;
  const deliveryBudget = deliveryBudgetOf(input);
  const payload = new BoundedIndexPayload({
    ...(payloadContinuation === undefined || input.task_evidence !== undefined
      ? { sourceFacts: state.source_facts, previewCache: state.preview_cache } : {}),
    readers: input.readers, workspaceId: input.workspace_id,
    authorizedScopes: input.authorized_scopes,
    asOf: interpretation.interpretation_clock,
    contentByteBudget: deliveryBudget.max_encoded_bytes,
    balanceMembershipHydration: input.response_view === "passage" && input.task_evidence === undefined
      && input.continuation == null && payloadContinuation === undefined && input.encode_page === undefined
      && input.readers.sourceRootChunkByteLimit !== undefined,
    ...(payloadContinuation === undefined ? { membershipTokenBudget: deliveryBudget.max_total_tokens } : {}),
    ordinaryDeliveryUnit: (sourceDeliveryConditions(interpretation)?.length ?? 0) > 0,
    openingQuery: input.query_text,
    openingSpeaker: input.continuation == null && input.task_evidence === undefined && interpretation.source_guard === undefined
      && (input.response_view === undefined || input.response_view === "full")
      ? interpretation.interpretation_proposal?.source_template?.asked_speaker : undefined,
    shortTurnBracket: state.native_sources?.short_turn_bracket,
    remainingMemoryBytes: state.remaining_memory_bytes, manifestationFor,
    onSourceReadFailure: work => cost.add("payload", work),
    ...(payloadContinuation === undefined
      ? {}
      : { payloadContinuation }) });
  const context = { state, input, interpretation, snapshot, payload, projectionProgress, queryKey, requestDigest, retain, cost, restored,
    recordRemainingWork,
    progress_delivery: progressDelivery, preparation_origin: state };
  return input.payload_continuation === undefined
    ? projectMembershipPage(context)
    : projectPayloadPage(context, annotatePublicIndex, invalidatedPublicIndex);
}

function projectMembershipPage(context: ProjectionContext): InformationIndex {
  let current = context;
  let width = context.input.budget.page_budget;
  let droppedNonEmpty = false;
  let refusedMembershipFit: RecallPageFitObservation | undefined;
  let allowPageDelta = true;
  // The same bounded opening policy applies when an ordinary source-template
  // request advances to another membership page.
  let capRetryMessages = context.input.continuation != null && context.input.task_evidence === undefined
    && context.interpretation.source_guard === undefined
    && (context.input.response_view === undefined || context.input.response_view === "full")
    && context.interpretation.interpretation_proposal?.source_template !== undefined;
  for (;;) {
    let candidate = projectMembershipCandidate({ ...current,
      input: { ...current.input, budget: { ...current.input.budget, page_budget: width } } });
    const candidateRemaining = candidate.retained.remaining_exploration + candidate.retained.remaining_reserve + candidate.framing;
    current.recordRemainingWork?.(candidateRemaining);
    refuseUnfundedPageWork(current, candidate);
    const packing = allowPageDelta
      ? prepareInitialPageDeltaPacking({
        input: current.input,
        projectionProgress: context.projectionProgress,
        candidate,
        cost: context.cost,
        remainingWorkFields,
        projectAtWidth: (nextAvailableWork, nextMemoryBytes, nextWidth) => {
          const nextContext: ProjectionContext = {
            ...current,
            state: {
              ...candidate.retained,
              ...remainingWorkFields(candidate.retained, nextAvailableWork),
              remaining_memory_bytes: nextMemoryBytes
            },
            input: { ...current.input, budget: { ...current.input.budget, page_budget: nextWidth } },
            projectionProgress: context.projectionProgress,
            navigation: candidate.navigation
          };
          const reprojected = projectMembershipCandidate(nextContext);
          refuseUnfundedPageWork(nextContext, reprojected);
          return reprojected;
        }
      })
      : { candidate, packed: false as const };
    allowPageDelta = false;
    candidate = packing.candidate;
    if (packing.packed) {
      width = packing.j;
    } else if (packing.capFallbackMessages === true) {
      capRetryMessages = true;
    }
    // Assemble the final page (continuation, sealed token, hydrated visible spans)
    // before measuring it, so the fit sees exactly what the caller would receive.
    const prepared = prepareIndexCommit({
      index: candidate.index,
      projected: candidate.projected,
      projectionProgress: candidate.projectionProgress,
      state: candidate.retained,
      first_retention: candidate.first_retention,
      payload: candidate.payload,
      request: current.input,
      queryKey: context.queryKey,
      requestDigest: context.requestDigest,
      close_when: (retained, index) => candidate.navigation?.status !== "resource_refused"
        && closeIdlePage(retained, index, current.input, context.restored)
    });
    const indexForFit = !packing.packed
      ? prepared.index
      : {
        ...prepared.index,
        representation: { ...prepared.index.representation, disclosure_codec: "page_delta" as const }
      };
    const available = candidate.retained.remaining_exploration + candidate.retained.remaining_reserve;
    // Delivery retention is already known, but not yet committed. Keep it out of
    // the codec allowance; a rejected/shrunk page releases this hold exactly once.
    const meter = new SourceSemanticResourceLedger({ work_units: available + candidate.framing,
      memory_bytes: candidate.payload.remainingMemoryBytes - prepared.retention_bytes });
    const allowance = { work_units: meter.work, memory_bytes: meter.bytes };
    const firstMessageOnly = !packing.packed && capRetryMessages && indexForFit.entries.length > 1;
    const observePageAttempt = current.input.observe_page_attempt;
    const preFitPreviews = observePageAttempt === undefined ? undefined : new Map(candidate.payload.previews);
    const preFitMetadata = observePageAttempt === undefined ? undefined : { ...candidate.payload.sourceMetadata };
    let fitted: RecallPageFit;
    try {
      fitted = context.cost.time("index", () => fitProjectedRecallPage({ index: indexForFit,
        previews: candidate.payload.previews, metadata: candidate.payload.sourceMetadata,
        request: current.input, request_digest: context.requestDigest, meter,
        ...(current.input.task_evidence === undefined ? {} : {
          receipt_headroom_bytes: (wire) => measureTaskDeliveryReceiptOverhead(current.input, wire, context.requestDigest, meter)
        }),
        ...(firstMessageOnly ? { first_recorded_message_only: true } : {}) }));
    } finally {
      context.cost.add("index", { budget_work: meter.spentWork, charged_retained_bytes: meter.spentBytes });
      context.recordRemainingWork?.(meter.work);
    }
    const preDepFit = fitted;
    const isPassage = current.input.response_view === "passage";
    const emitPageAttempt = (fitForAttempt: RecallPageFit,
      passage?: Pick<RecallPageAttempt, "passage_enrichment" | "passage_fit_resources">) => {
      if (observePageAttempt === undefined || preFitPreviews === undefined || preFitMetadata === undefined) return;
      try {
        observePageAttempt(() => captureRecallPageAttempt({ index: indexForFit,
          previews: preFitPreviews, metadata: preFitMetadata, request: current.input,
          request_digest: context.requestDigest, allowance, fit: fitForAttempt,
          ...(firstMessageOnly ? { first_recorded_message_only: true } : {}),
          ...passage }));
      } catch { /* Diagnostic consumers cannot change fitting or issuance. */ }
      finally { preFitPreviews.clear(); }
    };
    if (!isPassage) emitPageAttempt(preDepFit);
    if (candidate.payload.hasAssistantOpenings) fitted = fitAssistantOpening({ context: current, payload: candidate.payload, index: indexForFit,
      baseline: fitted, meter, firstMessageOnly });
    candidate.payload.remainingMemoryBytes = meter.bytes + prepared.retention_bytes;
    if (!candidate.payload.balancedMembershipHydration || fitted.fits) {
      candidate.payload.sourceMetadata = { ...fitted.metadata };
    }
    let remaining = meter.work;
    if (fitted.fits && fitted.interruption === undefined) {
      const optional = fitOptionalDependencies(current, candidate.payload, fitted, remaining, prepared.retention_bytes, firstMessageOnly);
      fitted = optional.fit; remaining = optional.remaining;
    }
    // A refused fit is never a committed delivery, including an empty membership.
    // Resource interruption is separate from a measured oversized envelope.
    const canRetryMemory = fitted.interruption === "memory" && candidate.index.entries.length > 1
      && remaining >= framingReserve(candidate.index.entries.length - 1);
    if (fitted.interruption !== undefined && !canRetryMemory) {
      if (isPassage) emitPageAttempt(preDepFit);
      return commitInterruptedMembership(current, candidate, remaining, fitted.interruption, fitted.observation);
    }
    // Dropping every member of a nonempty page is a resource refusal, not a
    // valid-empty delivery: the field still holds undelivered membership.
    if (fitted.fits && !(droppedNonEmpty && indexForFit.entries.length === 0)) {
      const dependencyMemoryBytes = meter.bytes + prepared.retention_bytes - candidate.payload.remainingMemoryBytes;
      candidate.payload.releaseSourceHydration();
      const isOrdinaryPassageMembershipPage =
        isPassage &&
        current.input.payload_continuation === undefined &&
        current.input.encode_page === undefined &&
        fitted.index.completeness.logical_index !== "invalidated" &&
        (fitted.index.page_purpose === undefined || fitted.index.page_purpose === "membership");
      let enriched: ReturnType<typeof enrichSettledPassagePage> | undefined;
      const workBeforeEnrichment = remaining;
      if (isOrdinaryPassageMembershipPage) {
        try {
          enriched = enrichSettledPassagePage({
            fitted,
            request: current.input,
            requestDigest: context.requestDigest,
            retentionBytes: prepared.retention_bytes,
            releasableSourceBytes: candidate.payload.releasableSourceBytes,
            remainingWork: remaining,
            remainingMemoryBytes: candidate.payload.remainingMemoryBytes,
            firstRecordedMessageOnly: firstMessageOnly,
            observeCapture: current.input.observe_page_attempt !== undefined,
            onWork: work => context.cost.add("payload", work)
          });
          remaining = enriched.remainingWork;
        } catch {
          enriched = undefined;
        }
      }
      if (isPassage) emitPageAttempt(preDepFit, enriched?.capture === undefined ? undefined : {
        passage_enrichment: enriched.capture,
        passage_fit_resources: {
          retention_bytes: prepared.retention_bytes,
          releasable_source_bytes: candidate.payload.releasableSourceBytes,
          dependency_work: meter.work - workBeforeEnrichment,
          dependency_memory_bytes: dependencyMemoryBytes
        }
      });
      const enrichmentRetention = enriched !== undefined && Object.keys(enriched.enrichmentByEntryKey).length > 0
        ? enriched.retentionBytes
        : 0;
      candidate.payload.remainingMemoryBytes += releasableNavigationBytes(candidate.navigation, fitted.index.entries,
        prepared.retained.explanation_progress?.page);
      const committed = commitPreparedIndex({
        prepared: {
          ...prepared,
          retention_bytes: prepared.retention_bytes + enrichmentRetention,
          retained: { ...prepared.retained, ...remainingWorkFields(prepared.retained, remaining) }
        },
        index: fitted.index, previews: fitted.previews, payload: candidate.payload, cost: context.cost,
        ...(enriched === undefined ? {} : { passageEnrichment: enriched.enrichmentByEntryKey })
      });
      context.retain?.(committed.retained);
      if (current.input.task_evidence?.mode === "select") {
        recordIndexTaskSelection(committed.index, context.preparation_origin);
      }
      return committed.index;
    }
    if (isPassage) emitPageAttempt(preDepFit);
    if (packing.packed) {
      packing.restoreFragments();
      if (packing.anyMessageCapped) capRetryMessages = true;
    }
    if (candidate.index.entries.length > 0) {
      droppedNonEmpty = true;
      refusedMembershipFit = fitted.observation;
    }
    if (!canRetryMemory && (width === 0 || candidate.index.entries.length === 0 || fitted.result_count === 0)) {
      throw pageResourceRefusal({ message: "Recall output budget cannot carry its required public envelope",
        fit: refusedMembershipFit ?? fitted.observation });
    }
    // A failed fit commits nothing. Carry the post-fit remaining allowance into the
    // narrower retry so framing and hydration work is never restored or double-spent.
    width = canRetryMemory ? candidate.index.entries.length - 1
      : packing.packed && packing.anyNextExtended
      ? width
      : Math.min(width - 1, fitted.result_count, candidate.index.entries.length - 1);
    if (candidate.payload.balancedMembershipHydration) candidate.payload.discardSourceHydration();
    current = { ...context, state: {
      ...candidate.retained, ...remainingWorkFields(candidate.retained, remaining),
      remaining_memory_bytes: candidate.payload.remainingMemoryBytes },
      projectionProgress: context.projectionProgress, navigation: candidate.navigation };
  }
}

/** A resource interruption acknowledges computation, not an unfitted data page.
 * The zero-width projector owns its cursor and pending state. No candidate member,
 * revision, preview or explanation is issued. The replacement must itself pass the
 * same paid fit; otherwise refuse without consuming the incoming token.
 * A subsequent request follows the new token; retrying this acknowledged token
 * still replays the exact interrupted control result, as with other prepared pages.
 */
function commitInterruptedMembership(context: ProjectionContext,
  candidate: ReturnType<typeof projectMembershipCandidate>, remaining: number,
  interruption: RecallPageInterruption, fit: RecallPageFitObservation): InformationIndex {
  refuseUnfundedPageWork(context, candidate, true);
  if (interruption === "work" && !retainedPageWorkAdvanced(context, candidate)
    && !candidate.retained.memory_exhausted && !(candidate.navigation?.status === "resource_refused"
      && (candidate.navigation.constraints === undefined || candidate.navigation.constraints.memory !== undefined))) {
    throw framingInterruption(interruption, fit);
  }
  const paid = context.progress_delivery;
  if (paid?.control !== undefined) {
    candidate.payload.remainingMemoryBytes += releasableNavigationBytes(candidate.navigation, paid.control.entries,
      candidate.retained.explanation_progress?.page);
    const prepared = prepareFittedProgressCommit({ index: paid.control,
      state: { ...candidate.retained, ...remainingWorkFields(candidate.retained, remaining) },
      // Facet preparation is computation even when the candidate cannot ship.
      // Only an empty candidate may advance its scan past nonmembers; unfitted
      // members/updates must remain behind the acknowledged frontier.
      progress: { ...context.projectionProgress,
        facet_index: candidate.projectionProgress.facet_index ?? context.projectionProgress.facet_index,
        ...(candidate.index.entries.length === 0 && (candidate.index.product_updates?.length ?? 0) === 0
          ? { offset: candidate.projectionProgress.offset, facet_offset: candidate.projectionProgress.facet_offset } : {}) },
      first_retention: candidate.first_retention,
      generation: paid.control_generation!,
      available_bytes: candidate.payload.remainingMemoryBytes + candidate.payload.releasableSourceBytes,
      queryKey: context.queryKey, requestDigest: context.requestDigest, request: context.input.continuation });
    const committed = commitPreparedIndex({ prepared, index: paid.control, previews: new Map(),
      payload: candidate.payload, cost: context.cost });
    context.retain?.(committed.retained);
    if (context.input.task_evidence?.mode === "select") {
      recordIndexTaskSelection(committed.index, context.preparation_origin);
    }
    return committed.index;
  }
  const control = projectMembershipCandidate({ ...context,
    state: { ...candidate.retained, ...remainingWorkFields(candidate.retained, 0) },
    input: { ...context.input, budget: { ...context.input.budget, page_budget: 0 } },
    navigation: candidate.navigation,
    projectionProgress: context.projectionProgress });
  const index = { ...control.index, entries: [], product_updates: [], explanations: [],
    completeness: { ...control.index.completeness, transport: "interrupted" as const, payload: "interrupted" as const } };
  const prepared = prepareIndexCommit({ index, projected: index, projectionProgress: context.projectionProgress,
    state: { ...control.retained, ...remainingWorkFields(control.retained, remaining) },
    first_retention: control.first_retention, payload: control.payload, request: context.input,
    queryKey: context.queryKey, requestDigest: context.requestDigest,
    close_when: (state, page) => context.projectionProgress.offset >= context.snapshot.values.length
      && closeIdlePage(state, page, context.input, context.restored) });
  const meter = new SourceSemanticResourceLedger({ work_units: remaining,
    memory_bytes: control.payload.remainingMemoryBytes - prepared.retention_bytes });
  let fitted;
  try {
    fitted = fitProjectedRecallPage({ index: prepared.index, previews: new Map(), metadata: {},
      request: context.input, request_digest: context.requestDigest, meter });
  } finally {
    context.cost.add("index", { budget_work: meter.spentWork, charged_retained_bytes: meter.spentBytes });
    context.recordRemainingWork?.(meter.work);
  }
  if (fitted.interruption !== undefined) throw framingInterruption(fitted.interruption, fitted.observation);
  if (!fitted.fits) throw pageResourceRefusal({ message: "Recall interruption cannot fit its public envelope",
    fit: fitted.observation });
  control.payload.remainingMemoryBytes = meter.bytes + prepared.retention_bytes;
  control.payload.remainingMemoryBytes += releasableNavigationBytes(control.navigation, fitted.index.entries,
    prepared.retained.explanation_progress?.page);
  const committed = commitPreparedIndex({ prepared: { ...prepared, retained: {
    ...prepared.retained, ...remainingWorkFields(prepared.retained, meter.work) } },
    index: fitted.index, previews: fitted.previews, payload: control.payload, cost: context.cost });
  attachIndexSurfaces(committed.index, new Map(), {});
  context.retain?.(committed.retained);
  if (context.input.task_evidence?.mode === "select") {
    recordIndexTaskSelection(committed.index, context.preparation_origin);
  }
  return committed.index;
}

/** A blocked atomic operation is a refusal only after other owners had a delivery or
 * preparation opportunity. Empty pages that advance those cursors remain usable. */
function refuseUnfundedPageWork(context: ProjectionContext,
  candidate: ReturnType<typeof projectMembershipCandidate>, interrupted = false): void {
  const hasMembers = candidate.index.entries.length > 0 || (candidate.index.product_updates?.length ?? 0) > 0;
  if ((!interrupted && hasMembers) || retainedPageWorkAdvanced(context, candidate)
    || candidate.retained.memory_exhausted) return;
  context.progress_delivery?.refuse_idle_observation?.();
  const available = context.progress_delivery?.execution_work_limit;
  const navigation = candidate.navigation;
  if (navigation?.status === "resource_refused" && navigation.constraints?.memory === undefined
    && navigation.constraints?.work !== undefined && available !== undefined
    && navigation.constraints.work.required + framingReserve(0) > available) {
    throw new CoreError("CONFLICT", "Recall navigation work budget cannot fund its unretained preparation", {
      details: { outcome: "resource_exhausted", resource: "navigation_work",
        required_work: navigation.constraints.work.required + framingReserve(0), available_work: available,
        residuals: candidate.retained.residuals }
    });
  }
  const block = candidate.work_block;
  if (block !== undefined && available !== undefined && block.required_work + candidate.framing > available) {
    throw new CoreError("CONFLICT", "Recall projection work budget cannot fund its next atomic operation", {
      details: { outcome: "resource_exhausted", resource: "projection_work", phase: block.phase,
        required_work: block.required_work + candidate.framing, available_work: available,
        remaining_work: block.available_work, residuals: candidate.retained.residuals }
    });
  }
}

function retainedPageWorkAdvanced(context: ProjectionContext,
  candidate: ReturnType<typeof projectMembershipCandidate>): boolean {
  const hasMembers = candidate.index.entries.length > 0 || (candidate.index.product_updates?.length ?? 0) > 0;
  // An interrupted nonempty candidate retains preparation, but rolls its scan
  // frontier back and ships no members through the prepaid control envelope.
  const preparationAdvanced = retainedProjectionPreparationAdvanced({
    grounding_progress: candidate.retained.grounding_progress,
    explanation_progress: candidate.retained.explanation_progress,
    facet_index: candidate.projectionProgress.facet_index }, {
    grounding_progress: context.preparation_origin.grounding_progress,
    explanation_progress: context.preparation_origin.explanation_progress,
    facet_index: context.projectionProgress.facet_index });
  return context.progress_delivery?.observation_advanced === true || preparationAdvanced
    || (!hasMembers && candidate.projectionProgress.offset > context.projectionProgress.offset);
}

function closeIdlePage(state: FieldEngineState, index: InformationIndex,
  input: ConditionalFieldRecallRequest, restored: FieldEngineState | undefined): boolean {
  if (index.entries.length !== 0 || (index.product_updates?.length ?? 0) !== 0) return false;
  if (input.budget.work_units <= 1) return true;
  if (restored === undefined || fieldProgressFingerprint(state) !== fieldProgressFingerprint(restored)) return false;
  // Keep the first resource interruption recoverable. A consumed continuation
  // that cannot advance under the same budget ends with its residual intact.
  const repeatedMemoryBlock = state.memory_exhausted && restored.memory_exhausted
    && stableCanonicalStringify(state.budget) === stableCanonicalStringify(restored.budget);
  return repeatedMemoryBlock || (observationSettled(state) && !facetIndexStillOpen(state));
}

export { annotatePublicIndex, invalidatedPublicIndex } from "./recall-public-index.js";
