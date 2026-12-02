import { nativeNavigationProjection, type NativeFieldNavigation } from "./native-navigation-projection.js";
import { captureRecallPageAttempt, deliveryBudgetOf, fitProjectedRecallPage, framingReserve, framingInterruption, pageResourceRefusal,
  type RecallPageAttempt, type RecallPageFit, type RecallPageFitObservation, type RecallPageInterruption } from "./recall-page-fit.js";
import type { RecallProgressDelivery } from "./recall-progress-delivery.js";
import { ORDINARY_NATIVE_FIELD_RESULT_VERSION, SourceSemanticResourceLedger,
  CONDITIONAL_FIELD_SCHEMA_VERSION, InformationIndexSchema, sharedProductIdentity, indexEntryCacheKey,
  stableCanonicalStringify,
  type FieldValue, type InformationIndex, type QueryInterpretation } from "@do-soul/alaya-protocol";
import { interpretationIdentity } from "../conditional-field/query/compile-query.js";
import { interpretationCoverageFor } from "../conditional-field/reference/interpret-query.js";
import type { FieldEngineState } from "../conditional-field/engine/field-engine.js";
import { orderedProjectionValues } from "../conditional-field/engine/field-solve.js";
import { projectAcceptingIndex, type AcceptingProjectionInput } from "../conditional-field/index/project-accepting-index.js";
import { fieldProgressFingerprint, retainedProjectionPreparationAdvanced } from "../conditional-field/index/facet-visit-accounting.js";
import { BoundedIndexPayload, MEMORY_PAYLOAD_READ_RESERVE } from "./index-payload.js";
import { deliveredPayloadEntry, recallDeliveryIdentity, issuedContinuationForState, issuedDeliveryRevoked,
  invalidateFieldDelivery, replayIssuedDelivery, replayIssuedIndex, resumeIndexProjection,
  observationSettled, facetIndexStillOpen, quoteIndexDeliveryRetention } from "./index-continuation.js";
import { attachIndexSurfaces, commitPreparedIndex, prepareIndexCommit, prepareFittedProgressCommit, replayIssuedSurfaces } from "./recall-index-commit.js";
import { enrichSettledPassagePage } from "./passage-match-enrichment.js";
import { refitPassageEnrichment } from "./passage-match-refit.js";
import { fitOptionalDependencies, projectPayloadPage, remainingWorkFields, type ProjectionContext } from "./recall-field-payload-projection.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import type { RequestCostLedger } from "./request-cost-ledger.js";
import { rolesFrom } from "./semantic-attribution.js";
import { governanceManifestationCeilings, governanceManifestationFor } from "./governance-manifestation.js";
import { continuationConsumerIdentity } from "./recall-consumer-compatibility.js";
import { CoreError } from "../../shared/errors.js";
import { sourceDeliveryConditions } from "./source-delivery-prefix.js";
import { prepareInitialPageDeltaPacking } from "./page-delta-packing.js";
import { measureTaskDeliveryReceiptOverhead, recordIndexTaskSelection, selectTaskEvidencePageOrder, selectedTaskWitnessWindows } from "./task-evidence-page-selection.js";

const RESULT_VERSION = ORDINARY_NATIVE_FIELD_RESULT_VERSION;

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
    ...(payloadContinuation === undefined ? { membershipTokenBudget: deliveryBudget.max_total_tokens } : {}),
    ordinaryDeliveryUnit: (sourceDeliveryConditions(interpretation)?.length ?? 0) > 0,
    remainingMemoryBytes: state.remaining_memory_bytes, manifestationFor,
    onSourceReadFailure: work => cost.add("payload", work),
    ...(payloadContinuation === undefined
      ? {}
      : { payloadContinuation }) });
  const context = { state, input, interpretation, snapshot, payload, projectionProgress, queryKey, requestDigest, retain, cost, restored,
    recordRemainingWork,
    progress_delivery: progressDelivery, preparation_origin: state,
    ...(input.task_evidence === undefined ? {} : { navigationScratch: { bytes: 0 } }) };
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
  let capRetryMessages = false;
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
    candidate.payload.remainingMemoryBytes = meter.bytes + prepared.retention_bytes;
    candidate.payload.sourceMetadata = { ...fitted.metadata };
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
      releaseNavigationScratch(current, fitted.index);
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
    releaseNavigationScratch(context, paid.control);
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
  releaseNavigationScratch(context, fitted.index);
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

function prepareMembershipNavigation(context: ProjectionContext) {
  const { state, input, interpretation, snapshot, payload, cost, projectionProgress } = context;
  const available = state.remaining_exploration + state.remaining_reserve;
  const navigationMeter = new SourceSemanticResourceLedger({
    work_units: available, memory_bytes: payload.remainingMemoryBytes });
  let navigation: NativeFieldNavigation | undefined;
  let orderedValues: Readonly<{ size: number; at(index: number): FieldValue | undefined }> | undefined;
  try {
    navigation = interpretation.view.enumeration_policy === "native_query"
      && interpretation.view.result_kind_view !== "memory_only"
      && ((state.native_sources?.admitted_roots?.length ?? state.native_sources?.result?.nominations.length ?? 0) > 0)
      && projectionProgress.offset < snapshot.values.length
      ? context.navigation
        ?? cost.time("index", () => nativeNavigationProjection(state, snapshot.values, navigationMeter, input.observe_navigation)) : undefined;
    if (context.navigationScratch !== undefined) context.navigationScratch.bytes += navigationMeter.spentBytes;
    const targetSlots = Math.max(1, Math.min(input.budget.page_budget, snapshot.values.length));
    orderedValues = selectTaskEvidencePageOrder({
      originState: context.preparation_origin,
      state,
      input,
      interpretation,
      snapshot,
      baseOrderedValues: navigation?.values ?? orderedProjectionValues(state),
      meter: navigationMeter,
      cost,
      requestDigest: context.requestDigest,
      reserveWorkForFraming: framingReserve(targetSlots) + targetSlots * (2 + MEMORY_PAYLOAD_READ_RESERVE) + Math.min(snapshot.values.length, 8) + 16,
      reserveMemoryBytes: Math.min(Math.max(32_768, (input.budget.page_budget + 2) * 8_192), Math.floor(navigationMeter.bytes / 2))
    });
  } finally {
    payload.remainingMemoryBytes = navigationMeter.bytes;
    cost.add("index", { budget_work: navigationMeter.spentWork, charged_retained_bytes: navigationMeter.spentBytes });
  }
  const population = snapshot.values.length + Object.keys(projectionProgress.delivered_entries).length;
  const frameWidth = Math.max(0, navigationMeter.work - framingReserve(0) - (1 + MEMORY_PAYLOAD_READ_RESERVE));
  const framing = Math.min(framingReserve(Math.min(input.budget.page_budget, population, frameWidth)), navigationMeter.work);
  return { navigation, orderedValues, framing, remaining: navigationMeter.work };
}

/** Native ordering tables and rejected witnesses end with membership projection.
 * An emitted entry can still borrow its navigation witness. */
function releaseNavigationScratch(context: ProjectionContext, index: InformationIndex): void {
  const scratch = context.navigationScratch;
  if (scratch === undefined) return;
  const emitted = index.entries.filter(entry => entry.navigation !== undefined).length;
  context.payload.remainingMemoryBytes += Math.max(0, scratch.bytes - emitted * 128);
  scratch.bytes = 0;
}

function projectMembershipCandidate(context: ProjectionContext) {
  const { state, input, interpretation, snapshot, payload, cost } = context;
  const { navigation, orderedValues, framing, remaining } = prepareMembershipNavigation(context);
  // Rejected/empty projection can return before its remaining-work callback.
  // Keep the framing hold in that path too; adding it back must not double it.
  let retained = { ...state, ...remainingWorkFields(state, remaining - framing),
    remaining_memory_bytes: payload.remainingMemoryBytes };
  let projectionProgress = context.projectionProgress;
  // The field retains immutable versions of these rows. The snapshot and derivation
  // arrays below are fresh page-local captures, not semantic input revisions.
  const priorGroundingReferences = state.grounding_input_references;
  const groundingInputUnchanged = state.grounding_progress !== undefined
    && priorGroundingReferences?.length === 4
    && priorGroundingReferences[0] === state.seeds && priorGroundingReferences[1] === state.transitions
    && priorGroundingReferences[2] === state.derivations
    && priorGroundingReferences[3] === state.transition_derivations;
  const groundingReferences = groundingInputUnchanged ? priorGroundingReferences
    : [state.seeds, state.transitions, state.derivations, state.transition_derivations];
  const blocked: { work?: Parameters<NonNullable<AcceptingProjectionInput["on_atomic_work_block"]>>[0] } = {};
  const firstRetention = state.projection_progress === undefined;
  const deliveryRetention: NonNullable<AcceptingProjectionInput["delivery_retention"]> = members => ({
    required_bytes: quoteIndexDeliveryRetention(context.projectionProgress.delivered_entries, members, firstRetention),
    releasable_bytes: payload.releasableSourceBytes
  });
  const projected = cost.time("index", () => projectAcceptingIndex({
    snapshot,
    binding_contexts: state.binding_contexts,
    // Native navigation owns the order only when it actually produced one. Without
    // it, keep the accepted canonical observation order instead of the identity
    // index order (which follows arrival sequence).
    ordered_values: orderedValues,
    navigationFor: navigation?.witnessFor,
    view: interpretation.view,
    query_id: interpretation.query_id,
    snapshot_id: interpretation.snapshot_id,
    result_version: RESULT_VERSION,
    budget: input.budget,
    cost,
    preparation_advanced: context.progress_delivery?.observation_advanced,
    projection_scan_offset: projectionProgress.offset,
    projection_generation: projectionProgress.generation,
    projection_facet_offset: projectionProgress.facet_offset,
    projection_facet_index: projectionProgress.facet_index,
    delivered_product_ids: new Set(Object.keys(projectionProgress.delivered_entries)),
    delivered_entry_revisions: projectionProgress.delivered_entries,
    delivered_product_states: projectionProgress.delivered_products,
    revision_allocator: projectionProgress.revision_allocator,
    on_projection_progress: (offset, facet) => {
      projectionProgress = { ...projectionProgress, offset,
        ...(facet === undefined ? {} : { facet_offset: facet.scan_offset, facet_index: facet.index }) };
    },
    explanation_progress: state.explanation_progress,
    on_explanation_progress: (progress, retainedBytes, work, admittedBytes) => {
      payload.remainingMemoryBytes = Math.max(0, payload.remainingMemoryBytes - retainedBytes);
      cost.add("index", { budget_work: work, charged_retained_bytes: admittedBytes ?? Math.max(0, retainedBytes) });
      retained = { ...retained, explanation_progress: progress,
        explanation_completed_work: (retained.explanation_completed_work ?? 0) + work,
        remaining_memory_bytes: payload.remainingMemoryBytes };
    },
    roles: rolesFrom(state),
    claims: state.claims,
    claim_propositions: state.claim_propositions,
    transition_derivations: state.transition_derivations,
    grounding_progress: state.grounding_progress,
    ...(groundingInputUnchanged ? { grounding_input_revision: state.grounding_progress!.input_digest } : {}),
    remaining_memory_bytes: payload.remainingMemoryBytes,
    grounding_transitions: state.transitions,
    grounding_seeds: state.seeds,
    grounding_derivations: state.derivations,
    on_grounding_progress: (progress, retainedBytes) => {
      payload.remainingMemoryBytes = Math.max(0, payload.remainingMemoryBytes - retainedBytes);
      retained = { ...retained, grounding_progress: progress, grounding_input_references: groundingReferences,
        remaining_memory_bytes: payload.remainingMemoryBytes };
      projectionProgress = resumeIndexProjection(retained, snapshot);
    },
    on_remaining_reserve: (remaining) => {
      retained = { ...retained, ...remainingWorkFields(state, remaining) };
    },
    on_atomic_work_block: block => { blocked.work = block; },
    delivery_retention: deliveryRetention,
    support: state.support,
    expires_at: input.expires_at,
    as_of: input.as_of,
    lifetime_now: input.lifetime_now,
    ...(input.authorized_scopes === undefined ? {} : { authorized_scopes: input.authorized_scopes }),
    payload_work_per_entry: MEMORY_PAYLOAD_READ_RESERVE,
    // Truncated source chunks stay retryable so payload_continuation can fetch the next offset.
    finalize_payload: (entries, allowance) => cost.time("payload", () => {
      // Reserve the membership delivery retention ledger across all response views before source hydration can spend its bytes.
      const hold = Math.min(payload.remainingMemoryBytes, deliveryRetention(entries).required_bytes);
      payload.remainingMemoryBytes -= hold;
      try {
        const result = payload.finalize(entries, allowance, selectedTaskWitnessWindows(context.preparation_origin));
        return { ...result, remaining_memory_bytes: payload.remainingMemoryBytes + hold };
      } finally {
        payload.remainingMemoryBytes += hold;
        cost.add("payload", payload.takeWork());
      }
    }),
    prior_continuation: input.continuation == null
      ? null
      : issuedContinuationForState(state) ?? input.continuation,
    observer: {
      outcome: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, status: state.closure.observation },
      open_regions: state.residuals
    },
    resume_cursors: state.resume_cursors,
    interpretation_status: interpretation.status,
    remaining_reserve: remaining - framing,
    interpretation_id: interpretationIdentity({
      interpretation_clock: interpretation.interpretation_clock
    }),
    ...(interpretation.interpretation_clock === undefined
      ? {}
      : { interpretation_clock: interpretation.interpretation_clock }),
    payload_generation: interpretation.snapshot_id,
    ...(state.support_work_status === undefined ? {} : { support_work_status: state.support_work_status }),
    ...(navigation?.status === "resource_refused" || state.memory_exhausted || state.remaining_work.length > 0
      ? { resource_work: "open" as const }
      : {})
  }));
  return { index: annotatePublicIndex(InformationIndexSchema.parse(
    withNavigationOrder(projected, navigation)), interpretation),
  projected, navigation, projectionProgress, payload, framing, work_block: blocked.work,
  retained: { ...retained, remaining_memory_bytes: payload.remainingMemoryBytes },
  first_retention: firstRetention };
}

/** A bound root without a captured catalog position leaves navigation non-total.
 * That is an ordering incompleteness, never an exhausted resource: the existing
 * order closure and resource-open flag stay independent facts.
 */
function withNavigationOrder(
  projected: InformationIndex,
  navigation: NativeFieldNavigation | undefined
): InformationIndex {
  if (navigation?.status !== "non_total") return projected;
  if (projected.order_status !== "complete" && projected.order_status !== "certified_prefix") return projected;
  const { certificate_id: _certificate, ...completeness } = projected.completeness;
  return { ...projected, order_status: "partial", completeness: { ...completeness, order_coverage: "open" } };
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

export function annotatePublicIndex(
  index: InformationIndex,
  interpretation: QueryInterpretation
): InformationIndex {
  const interpretationId = interpretationIdentity({ interpretation_clock: interpretation.interpretation_clock });
  const coverage = interpretationCoverageFor(interpretation.status, interpretation);
  const completeness = index.completeness.interpretation_coverage === undefined
    ? { ...index.completeness, interpretation_coverage: coverage }
    : index.completeness;
  const continuation = index.continuation === null
    ? null
    : {
      ...index.continuation,
      interpretation_id: index.continuation.interpretation_id ?? interpretationId,
      interpretation_clock: index.continuation.interpretation_clock
        ?? interpretation.interpretation_clock,
      enumeration_policy: index.continuation.enumeration_policy
        ?? interpretation.view.enumeration_policy,
      result_kind_view: index.continuation.result_kind_view
        ?? interpretation.view.result_kind_view,
      ...(index.continuation.authorized_scopes === undefined ? {} : {
        authorized_scopes: index.continuation.authorized_scopes
      }),
      ...(index.continuation.cap_contracts === undefined && interpretation.view.cap_contracts === undefined
        ? {}
        : { cap_contracts: index.continuation.cap_contracts ?? interpretation.view.cap_contracts }),
      ...(index.continuation.claim_demands === undefined && interpretation.view.claim_demands === undefined
        ? {}
        : { claim_demands: index.continuation.claim_demands ?? interpretation.view.claim_demands }),
      ...continuationConsumerIdentity(index.continuation, interpretation.view)
    };
  return { ...index, completeness, continuation, interpretation_id: interpretationId,
    as_of: interpretation.interpretation_clock };
}

export function invalidatedPublicIndex(
  interpretation: QueryInterpretation,
  input: ConditionalFieldRecallRequest
): InformationIndex {
  return {
    schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
    query_id: interpretation.query_id,
    snapshot_id: interpretation.snapshot_id,
    result_version: RESULT_VERSION,
    entries: [],
    completeness: {
      schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
      logical_index: "invalidated",
      observed_coverage: "invalidated",
      interpretation_coverage: interpretationCoverageFor(interpretation.status, interpretation),
      transport: "invalidated",
      payload: "invalidated",
      representation: "invalidated"
    },
    continuation: null,
    representation: {
      schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
      policy: "construct_index_then_page_then_payload",
      page_budget: input.budget.page_budget,
      identity_tie_break: "serialization"
    }
  };
}
