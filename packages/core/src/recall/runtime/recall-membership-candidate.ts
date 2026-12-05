import { nativeNavigationProjection, type NativeFieldNavigation } from "./native-navigation-projection.js";
import { framingReserve } from "./recall-page-fit.js";
import { ORDINARY_NATIVE_FIELD_RESULT_VERSION, CONDITIONAL_FIELD_SCHEMA_VERSION, InformationIndexSchema,
  SourceSemanticResourceLedger, type InformationIndex, type FieldValue } from "@do-soul/alaya-protocol";
import { interpretationIdentity } from "../conditional-field/query/compile-query.js";
import { orderedProjectionValues } from "../conditional-field/engine/field-solve.js";
import { projectAcceptingIndex, type AcceptingProjectionInput } from "../conditional-field/index/project-accepting-index.js";
import { MEMORY_PAYLOAD_READ_RESERVE } from "./index-payload.js";
import { issuedContinuationForState, quoteIndexDeliveryRetention, resumeIndexProjection } from "./index-continuation.js";
import { remainingWorkFields, type ProjectionContext } from "./recall-field-payload-projection.js";
import { annotatePublicIndex } from "./recall-public-index.js";
import { rolesFrom } from "./semantic-attribution.js";
import { selectTaskEvidencePageOrder, selectedTaskWitnessWindows } from "./task-evidence-page-selection.js";

const RESULT_VERSION = ORDINARY_NATIVE_FIELD_RESULT_VERSION;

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
    const targetSlots = Math.max(1, Math.min(input.budget.page_budget, snapshot.values.length));
    const baseReserve = framingReserve(targetSlots) + targetSlots * (2 + MEMORY_PAYLOAD_READ_RESERVE) + Math.min(snapshot.values.length, 8) + 16;
    const taskLoopReserve = input.task_evidence !== undefined && available > 1_024
      ? Math.min(Math.floor(available / 2), 8_000 + targetSlots * 256)
      : 0;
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
      reserveWorkForFraming: Math.max(baseReserve, taskLoopReserve),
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

export function projectMembershipCandidate(context: ProjectionContext) {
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
        const result = payload.finalize(entries, allowance, selectedTaskWitnessWindows(context.preparation_origin), true);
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
