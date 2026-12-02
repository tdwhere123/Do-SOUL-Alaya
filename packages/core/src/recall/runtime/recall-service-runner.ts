import {
  CONDITIONAL_FIELD_SCHEMA_VERSION,
  SNAPSHOT_PIN_NATIVE_WORK,
  QueryViewSchema,
  RecallTaskEvidenceContextSchema,
  type Continuation,
  type BoundedActiveConstraintsResult,
  type InformationIndex,
  type PassageContinuity,
  type PassageDirectoryAttribution,
  type QueryInterpretation,
  type RecallMemberIndexLine
} from "@do-soul/alaya-protocol";
import type { PassageItemEnrichment } from "./passage-match-enrichment.js";
import type { PassageProjectionChoice } from "./passage-match-replay.js";
import {
  compileConditionalFieldQuery,
  continuationViewMismatch,
  interpretationIdentity
} from "../conditional-field/query/compile-query.js";
import { type ObserverReaders } from "../conditional-field/observers/observe.js";
import type { FieldEngineState } from "../conditional-field/engine/field-engine.js";
import { projectFromField, annotatePublicIndex, invalidatedPublicIndex } from "./recall-field-projection.js";
import { deliveryBudgetOf, framingInterruption, pageResourceRefusal } from "./recall-page-fit.js";
import { observedRecallProgressDelivery, prepareRecallProgressDelivery, progressExecutionBudget,
  type RecallObservationWorkBlock, type RecallProgressDelivery } from "./recall-progress-delivery.js";
import {
  captureEffectiveAsOf,
  normalizeQueryText,
  nullableTime,
  validSnapshot
} from "./recall-service-helpers.js";
import type { RecallResult } from "./recall-service-types.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import {
  bindIssuedDeliveryId,
  fieldExecutionId,
  issuedDeliveryIdOf,
  prepareFieldCommit,
  preparedDeliveryId,
  recallDeliveryIdentity,
  invalidateFieldDelivery,
  restoreField,
  assertMembershipContinuation
} from "./index-continuation.js";
import {
  captureIndexPassageEnrichment,
  captureIndexPreviews,
  captureIndexSourceMetadata,
  discardPreparedIndexState,
  issueRetainedIndex,
  stageIndexSourceValidation,
  stageIndexField,
  preparedFieldRetentionBytes,
  preparedFieldDeadline,
  pendingIssuedDeliveryOf
} from "./recall-index-commit.js";
import type { ConditionalFieldExecutionReceipt, VerifiedRecallDelivery } from "./conditional-field-execution-receipt.js";
import { attachIncurredExecutionReceipt } from "./conditional-field-execution-receipt.js";
import { sumPreparedProviderCalls } from "./task-evidence-loop-repack.js";
import { captureRecallData, captureRecallRequest, withRecallEnvironment } from "./captured-recall-request.js";
import { CoreError } from "../../shared/errors.js";
import { PASSAGE_MEMORY_SEARCH_MAX_TOTAL_TOKENS } from "../../shared/recall-policy.js";
import { RECALL_RETENTION_TTL_MS } from "./recall-execution-retention.js";
import { startRequestCost, type RequestCostLedger } from "./request-cost-ledger.js";
import { restoredFieldFootprint, retainedFieldLevels, stampRetainedFieldLevel, thisRequestObservedWork } from "./request-cost-engine-snapshot.js";
import type {
  ConditionalFieldRecallRequest,
  RecallExecutionContext,
  RecallExecutionParams
} from "./recall-service-runner-types.js";
import { withRecallReadSnapshot } from "./recall-read-snapshot.js";
import { assertRecallZeroLiveExtraction } from "./zero-live-extraction.js";
import {
  emptyField,
  observeField
} from "./conditional-field-observe.js";
import { assessUnknownCause } from "./semantic-attribution.js";
import { readRequestGovernance } from "./request-governance.js";
import { captureRequestSnapshot, reserveSnapshotPinWork, snapshotIdFromPin } from "./snapshot-pin-budget.js";
import { encodeRecallResult } from "./recall-result-encoding.js";
import {
  assertRecallConsumerCompatibility,
  recallConsumerViewIdentity
} from "./recall-consumer-compatibility.js";
import { verifyTaskDeliveryForExecution } from "./task-evidence-page-selection.js";
import { runTaskEvidenceObservationLoop } from "./task-evidence-observation-loop.js";
import { createRecallVerificationMeter } from "./task-evidence-loop-verify.js";
import { sourceNominationCoordinates } from "./source-delivery-prefix.js";

export type {
  ConditionalFieldRecallRequest,
  RecallExecutionContext,
  RecallExecutionParams
} from "./recall-service-runner-types.js";

const DEFAULT_WORK_UNITS = 200_000;
const DEFAULT_MEMORY_BYTES = 1_000_000;
const DEFAULT_RESERVE = 100;
const DEFAULT_MIN_ENVELOPE = 10;
const CONTINUATION_MS = 5 * 60_000;
const FIELD_SOURCE_PINS = new WeakMap<FieldEngineState, string>();

export type ConditionalFieldRecallResult = RecallResult & Readonly<{
  readonly index: InformationIndex;
  readonly provider_calls: number | null;
  readonly garden_enqueue: 0;
  readonly issued_delivery_id?: string;
  readonly member_index?: readonly RecallMemberIndexLine[];
  readonly passage_enrichment?: Readonly<Record<string, PassageItemEnrichment>>;
  readonly continuity_by_label?: Readonly<Record<string, PassageContinuity>>;
  readonly directory_attribution_by_label?: Readonly<Record<string, PassageDirectoryAttribution>>;
  readonly acknowledge_delivery?: (
    index: InformationIndex,
    previews: ReadonlyMap<string, string>,
    passageEnrichment?: Readonly<Record<string, PassageItemEnrichment>> | null,
    passageProjection?: PassageProjectionChoice,
    verifiedDelivery?: VerifiedRecallDelivery
  ) => Promise<void>;
  readonly discard_delivery?: () => Promise<void>;
}>;

export type ConditionalFieldRecallPortResult = Readonly<{
  readonly execution_receipt?: ConditionalFieldExecutionReceipt;
  readonly index: InformationIndex;
  readonly previews: Readonly<Record<string, string>>;
  readonly source_metadata?: Readonly<Record<string, RecallSourceMetadata>>;
  readonly issued_delivery_id?: string;
  readonly preparation_id?: string;
  readonly member_index?: readonly RecallMemberIndexLine[];
  readonly passage_enrichment?: Readonly<Record<string, PassageItemEnrichment>>;
  readonly continuity_by_label?: Readonly<Record<string, PassageContinuity>>;
  readonly directory_attribution_by_label?: Readonly<Record<string, PassageDirectoryAttribution>>;
}>;

export type ConditionalFieldRecallPort = Readonly<{
  withPreparedExecution?<T>(input: Omit<ConditionalFieldRecallRequest, "readers">,
    execute: (captured: Omit<ConditionalFieldRecallRequest, "readers">) => Promise<T>, signal?: AbortSignal): Promise<T>;
  acknowledge?(
    preparationId: string,
    index: InformationIndex,
    previews: ReadonlyMap<string, string>,
    signal?: AbortSignal,
    passageEnrichment?: Readonly<Record<string, PassageItemEnrichment>> | null,
    passageProjection?: PassageProjectionChoice,
    verifiedDelivery?: VerifiedRecallDelivery
  ): Promise<ConditionalFieldExecutionReceipt | void>;
  discard?(preparationId: string): Promise<void>;
  recall(
    input: Omit<ConditionalFieldRecallRequest, "readers">
  ): Promise<ConditionalFieldRecallPortResult>;
}>;

export async function executeRecall(
  context: RecallExecutionContext,
  params: RecallExecutionParams
): Promise<ConditionalFieldRecallResult> {
  // Capture intent and controls before even the clock/default-policy callbacks.
  // Service and cancellation capabilities are references, never frozen caller data.
  const { abortSignal, ...domain } = params;
  abortSignal?.throwIfAborted();
  params = { ...captureRecallData(domain), ...(abortSignal === undefined ? {} : { abortSignal }) };
  context = { ...context, dependencies: { ...context.dependencies } };
  if (params.policyOverride?.scoring_weight_overrides !== undefined
    || params.policyOverride?.domain_weight_overrides !== undefined) {
    throw new TypeError("Recall scoring_weight_overrides and domain_weight_overrides are retired for conditional-field requests");
  }
  if (params.querySemanticFactorFormationCapture !== undefined
    || params.querySemanticFactorCompletenessReceipt !== undefined) {
    throw new TypeError("Recall query semantic factor capture and completeness receipt overrides are retired for conditional-field requests");
  }
  if (params.enumeration_policy !== undefined && params.enumeration_policy !== "native_query") {
    throw new TypeError("Legacy Recall enumeration policies are read-only; ordinary execution requires native_query");
  }
  assertRecallZeroLiveExtraction();
  const sent = withRecallEnvironment(captureRecallRequest(buildRecallRequest(context, params)));
  assertRecallConsumerCompatibility(sent);
  const port = fieldDeps(context).conditionalFieldPort;
  return port?.withPreparedExecution === undefined ? executeCapturedRecall(context, params, sent)
    : port.withPreparedExecution(withoutReaders(sent), captured =>
      executeCapturedRecall(context, params,
        withRecallEnvironment(captureRecallRequest({ ...captured, readers: sent.readers }))), abortSignal);
}

async function executeCapturedRecall(context: RecallExecutionContext, params: RecallExecutionParams,
  sent: ConditionalFieldRecallRequest): Promise<ConditionalFieldRecallResult> {
  let previews = new Map<string, string>();
  let sourceMetadata: Readonly<Record<string, RecallSourceMetadata>> = {};
  let governance: BoundedActiveConstraintsResult | undefined;
  let executionReceipt: ConditionalFieldExecutionReceipt | undefined;
  let issueDeferred: ReturnType<typeof runConditionalFieldRecallWithReceipt>["issue"];
  let preparedId: string | undefined;
  let acknowledge: ConditionalFieldRecallResult["acknowledge_delivery"];
  let discard: ConditionalFieldRecallResult["discard_delivery"];
  let memberIndex: ConditionalFieldRecallResult["member_index"];
  let passageEnrichment: ConditionalFieldRecallResult["passage_enrichment"];
  let continuityByLabel: ConditionalFieldRecallResult["continuity_by_label"];
  let directoryAttributionByLabel: ConditionalFieldRecallResult["directory_attribution_by_label"];
  let governedRequest: ConditionalFieldRecallRequest = sent;
  try {
    const index = await withRecallReadSnapshot(context.readSnapshot, async () => {
      const port = fieldDeps(context).conditionalFieldPort;
      const original = captureRequestSnapshot(sent, port === undefined);
      const governed = await readRequestGovernance(original, context.dependencies.activeConstraintsPort,
        params.activeConstraintsCap, port !== undefined);
      governance = governed.governance;
      governedRequest = { ...original, snapshot_id: governance.binding.snapshot_id,
        budget: governed.budget, requested_budget: sent.budget, governance };
      if (port !== undefined) {
        const response = await port.recall(withoutReaders(governedRequest));
        const recalled = portIndexAndPreviews(response);
        preparedId = response.issued_delivery_id;
        if (response.preparation_id !== undefined) {
          const preparationId = response.preparation_id;
          if (port.acknowledge === undefined || port.discard === undefined) throw new Error("Recall delivery acknowledgment port missing");
          acknowledge = async (issued, captured, settledEnrichment, passageProjection, verifiedDelivery) => {
            params.abortSignal?.throwIfAborted();
            const settled = await port.acknowledge!(
              preparationId, issued, captured, params.abortSignal, settledEnrichment, passageProjection, verifiedDelivery
            );
            if (executionReceipt !== undefined) {
              const verifiedTaskReceipt = executionReceipt.task_delivery_receipt;
              const verifiedSession = executionReceipt.verified_session;
              Object.assign(
                executionReceipt,
                settled,
                verifiedTaskReceipt === undefined ? {} : { task_delivery_receipt: verifiedTaskReceipt },
                verifiedSession === undefined ? {} : { verified_session: verifiedSession },
                verifiedDelivery === undefined ? {} : { ...verifiedDelivery, verified_session: verifiedDelivery.verified_session }
              );
            }
          };
          discard = async () => { await port.discard!(preparationId); };
        }
        previews = recalled.previews;
        sourceMetadata = recalled.source_metadata;
        memberIndex = response.member_index;
        passageEnrichment = response.passage_enrichment;
        continuityByLabel = response.continuity_by_label;
        directoryAttributionByLabel = response.directory_attribution_by_label;
        executionReceipt = recalled.execution_receipt;
        return recalled.index;
      }
      const executed = runConditionalFieldRecallWithReceipt(governedRequest, { issue: "defer" });
      const recalled = executed.index;
      executionReceipt = executed.execution_receipt;
      issueDeferred = executed.issue;
      preparedId = executed.delivery_id;
      memberIndex = executed.surface?.member_index;
      continuityByLabel = executed.surface?.continuity_by_label;
      directoryAttributionByLabel = executed.surface?.directory_attribution_by_label;
      previews = captureIndexPreviews(recalled, governedRequest.readers, governedRequest.workspace_id);
      sourceMetadata = captureIndexSourceMetadata(recalled);
      passageEnrichment = captureIndexPassageEnrichment(recalled);
      return recalled;
    }, params.continuation?.continuation_id);
    const encoded = encodeRecallResult(index, previews, governance, sourceMetadata);
    acknowledge ??= async (issued, captured, settledEnrichment, _passageProjection, verifiedDelivery) => {
      params.abortSignal?.throwIfAborted();
      const effectiveEnrichment = settledEnrichment !== undefined ? settledEnrichment : passageEnrichment;
      issueDeferred?.({ index: issued, previews: captured, metadata: sourceMetadata,
        ...(effectiveEnrichment === undefined ? {} : { passageEnrichment: effectiveEnrichment }) });
      if (executionReceipt !== undefined && verifiedDelivery !== undefined) {
        Object.assign(executionReceipt, verifiedDelivery, { verified_session: verifiedDelivery.verified_session });
      }
    };
    const settledDeliveryId = preparedId ?? issuedDeliveryIdOf(index);
    const actual = executionReceipt?.actual;
    const priorVerificationWork = Math.max(executionReceipt?.task_delivery_receipt?.resource_vector.work_units_spent ?? 0,
      Object.values(actual?.phases ?? {}).reduce((sum, phase) => sum + (phase?.budget_work ?? 0), 0));
    const verificationMeter = createRecallVerificationMeter(governedRequest.budget, priorVerificationWork, actual?.retained_bytes_current);
    let finalVerifiedSession = executionReceipt?.verified_session;
    const buildFinalTaskReceipt = (deliveryId: string | undefined, dir: typeof memberIndex) =>
      verifyTaskDeliveryForExecution({
        input: governedRequest, index: encoded.index, selectionIndex: index, priorReceipt: executionReceipt?.task_delivery_receipt,
        previews, metadata: sourceMetadata, governance,
        deliveryId, memberIndex: dir, passageEnrichment, continuityByLabel,
        directoryAttributionByLabel, actual, authoritativeBudgetWork: priorVerificationWork, verificationMeter,
        requestDigest: executionReceipt?.task_delivery_receipt?.request_digest ?? recallDeliveryIdentity(governedRequest).request_digest,
        programKind: governedRequest.enumeration_policy ?? "native_query",
        ...(executionReceipt?.verified_scope_certificate === undefined ? {} : { verifiedScopeCertificate: executionReceipt.verified_scope_certificate }),
        ...(executionReceipt?.verified_session === undefined ? {} : { verifiedSession: executionReceipt.verified_session }),
        verifiedNavigationGains: executionReceipt?.verified_navigation_gains,
        captureVerifiedSession: (session) => { finalVerifiedSession = session; }
      });
    let finalTaskReceipt = executionReceipt?.task_delivery_receipt;
    if (sent.task_evidence !== undefined && executionReceipt !== undefined) {
      let final = buildFinalTaskReceipt(settledDeliveryId, memberIndex);
      const first = final;
      if (final !== undefined && final.status !== "fit" && (memberIndex?.length ?? 0) > 0) {
        memberIndex = undefined;
        final = buildFinalTaskReceipt(settledDeliveryId, undefined);
      }
      finalTaskReceipt = final?.receipt;
      if (actual !== undefined && verificationMeter.spentWork > 0) {
        Object.assign(executionReceipt, { actual: {
          ...actual, phases: { ...actual.phases, payload: { ...actual.phases.payload,
            budget_work: (actual.phases.payload.budget_work ?? 0) + verificationMeter.spentWork } }
        } });
      }
      if (final !== undefined && final.status !== "fit") {
        if (discard === undefined) discardPreparedIndexState(index);
        if (final.status === "interrupted") throw framingInterruption(final.resource);
        if (first?.status === "interrupted") throw framingInterruption(first.resource);
        throw pageResourceRefusal({
          message: "Recall output budget cannot carry its required public envelope",
          available_bytes: final.receipt.resource_vector.max_encoded_bytes,
          required_bytes: final.receipt.resource_vector.wire_bytes
        });
      }
      Object.assign(executionReceipt, { task_delivery_receipt: finalTaskReceipt },
        finalVerifiedSession === undefined ? {} : { verified_session: finalVerifiedSession });
    }
    if (!params.defer_delivery) await acknowledge(encoded.index, previews);
    const issuedDeliveryId = settledDeliveryId ?? issuedDeliveryIdOf(index);
    if (sent.task_evidence !== undefined && executionReceipt !== undefined) {
      Object.assign(executionReceipt, { task_delivery_receipt: finalTaskReceipt });
    }
    return {
      ...encoded,
      provider_calls: sumPreparedProviderCalls(sent.prepared_query),
      execution_receipt: executionReceipt,
      ...(params.defer_delivery ? { acknowledge_delivery: acknowledge, discard_delivery: discard ?? (async () => {}) } : {}),
      ...(issuedDeliveryId === undefined ? {} : { issued_delivery_id: issuedDeliveryId }),
      ...(memberIndex === undefined ? {} : { member_index: memberIndex }),
      ...(passageEnrichment === undefined ? {} : { passage_enrichment: passageEnrichment }),
      ...(continuityByLabel === undefined ? {} : { continuity_by_label: continuityByLabel }),
      ...(directoryAttributionByLabel === undefined ? {} : { directory_attribution_by_label: directoryAttributionByLabel })
    };
  } catch (error) {
    try { await discard?.(); } catch { /* Preserve the original delivery failure. */ }
    throw error;
  }
}

export function runConditionalFieldRecall(input: ConditionalFieldRecallRequest): InformationIndex {
  return runConditionalFieldRecallWithReceipt(input).index;
}

export function runConditionalFieldRecallWithReceipt(
  input: ConditionalFieldRecallRequest,
  options?: Readonly<{ readonly issue?: "now" | "defer";
    /** The native worker projects inferred structural neighbors after ranked delivery. */
    readonly structural_discovery?: "member_index";
    /** Internal debit transfer before result publication; not a wire receipt field. */
    readonly capture_budget_work?: (work: number | undefined) => void }>
): Readonly<{
  readonly index: InformationIndex;
  readonly execution_receipt: ConditionalFieldExecutionReceipt;
  readonly delivery_id?: string;
  readonly execution_id?: string;
  readonly retained_bytes?: number;
  readonly retain_until?: number;
  readonly surface?: import("../conditional-field/observers/observe-ports.js").ObserverMemberIndexSurface;
  readonly issue?: (issued: Readonly<{
    readonly index: InformationIndex;
    readonly previews: ReadonlyMap<string, string>;
    readonly metadata: Readonly<Record<string, RecallSourceMetadata>>;
    readonly passageEnrichment?: Readonly<Record<string, PassageItemEnrichment>> | null;
  }>) => string | undefined;
}> {
  // Capture the caller's domain request and authorization before validation, identity
  // compilation or any port call. Every later step (receipt, nomination, projection,
  // async or sync callback) reads this owned copy, never the caller object.
  const { issue = "now", capture_budget_work } = options ?? {};
  const captured = captureRecallRequest(input);
  if (captured.request.enumeration_policy !== undefined && captured.request.enumeration_policy !== "native_query") {
    throw new TypeError("Legacy Recall enumeration policies are read-only; ordinary execution requires native_query");
  }
  const cost = startRequestCost();
  const requestedBudget = captured.request.requested_budget ?? captured.request.budget;
  const capturedBudget = captured.request.budget;
  // The announced envelope becomes an explicit request field so the public view and
  // the page fit derive it from one owner instead of two defaults.
  input = withRecallEnvironment(captured, {
    ...(captured.environment.readers.snapshotPin === undefined
      ? {}
      // Both immediate and deferred issuance validate the generation again.
      // Neither validation may borrow work already spent by the field.
      : { budget: reserveSnapshotPinWork(reserveSnapshotPinWork(capturedBudget).budget).budget }),
    requested_budget: requestedBudget,
    ...(captured.request.response_view === "passage" && captured.request.delivery_budget === undefined
      ? { delivery_budget: { max_total_tokens: PASSAGE_MEMORY_SEARCH_MAX_TOTAL_TOKENS,
        max_encoded_bytes: requestedBudget.memory_bytes } }
      : {})
  });
  const preflightCost = input.prepared_query?.bridge_preflight_cost;
  const preflightWork = preflightCost?.work_units_spent ?? 0;
  const preflightMem = preflightCost?.memory_bytes_spent ?? 0;
  if (preflightCost !== undefined && (preflightWork > 0 || preflightMem > 0)) {
    cost.add("compile", { budget_work: preflightWork, charged_retained_bytes: preflightMem });
    cost.recordReservedBudgetWork(preflightWork);
  }
  const hasEvidenceConditions =
    (input.interpretation_proposal?.evidence_conditions?.length ?? 0) >= 1;
  const availableRelationKinds = options?.structural_discovery !== "member_index"
    && hasEvidenceConditions && input.readers.relationKinds !== undefined
    ? input.readers.relationKinds({
      workspaceId: input.workspace_id, subject: null, limit: 32, asOf: input.as_of
    })
    : undefined;
  const compileInput = {
    source: "ordinary" as const,
    text: input.query_text,
    snapshot_id: input.snapshot_id,
    budget: preflightWork > 0
      ? { ...input.budget, work_units: Math.max(0, input.budget.work_units - preflightWork) }
      : input.budget,
    interpretation_clock: input.interpretation_clock,
    ...(availableRelationKinds === undefined || availableRelationKinds.length === 0
      ? {}
      : { available_relation_kinds: availableRelationKinds }),
    ...(input.since === undefined ? {} : { since: input.since }),
    ...(input.until === undefined ? {} : { until: input.until }),
    ...(input.time_field === undefined ? {} : { time_field: input.time_field }),
    ...(input.dimension_filter === undefined ? {} : { dimension_filter: input.dimension_filter }),
    ...(input.domain_tag_filter === undefined ? {} : { domain_tag_filter: input.domain_tag_filter }),
    ...(input.authorized_scopes === undefined ? {} : { authorized_scopes: input.authorized_scopes }),
    ...(input.source_id === undefined ? {} : { source_id: input.source_id }),
    ...(input.access_hint === undefined ? {} : { access_hint: input.access_hint }),
    view: QueryViewSchema.parse({
      schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
      requested_roles: ["requested", "associated"],
      enumeration_policy: input.enumeration_policy ?? "native_query",
      ...(input.delivery_context === undefined ? {} : { delivery_context: input.delivery_context }),
      delivery_budget: deliveryBudgetOf(input),
      result_kind_view: input.result_kind_view ?? "mixed",
      ...(input.cap_contracts === undefined ? {} : { cap_contracts: input.cap_contracts }),
      ...(input.claim_demands === undefined ? {} : { claim_demands: input.claim_demands }),
      ...recallConsumerViewIdentity(input)
    }),
    ...(input.interpretation_proposal === undefined
      ? {}
      : { interpretation_proposal: input.interpretation_proposal })
  };
  const interpretation = cost.time("compile", () => compileConditionalFieldQuery(compileInput));
  const bridgeRoutes = input.prepared_query?.bridge_routes;
  const receiptBase = {
    schema_version: 1 as const, workspace_id: input.workspace_id, requested_budget: requestedBudget,
    compile_input: compileInput, query_id: interpretation.query_id,
    interpretation_id: interpretationIdentity({ interpretation_clock: input.interpretation_clock }),
    snapshot_id: input.snapshot_id, interpretation_clock: input.interpretation_clock,
    ...(input.prepared_query === undefined ? {} : { query_preparation: input.prepared_query.receipt }),
    ...(bridgeRoutes === undefined || Object.keys(bridgeRoutes).length === 0 ? {} : {
      bridge_query_preparations: Object.fromEntries(Object.entries(bridgeRoutes).map(([q, r]) => [q, r.receipt]))
    })
  };
  let index: InformationIndex;
  try {
    index = runCompiledConditionalFieldRecall(input, interpretation, cost);
  } catch (error) {
    cost.invalidateBudgetWork();
    // Request, preparation and projection work already incurred stays visible when
    // the page is refused. Existing measured worker/library snapshots keep their
    // own authority on the same error.
    throw attachIncurredExecutionReceipt(error, { ...receiptBase, actual: cost.snapshot() });
  }
  cost.markAfterProjection();
  let execution_receipt: ConditionalFieldExecutionReceipt = { ...receiptBase, actual: cost.snapshot() };
  const pending = pendingIssuedDeliveryOf(index);
  const captureAuthoritativeWork = (): void => {
    cost.captureBudgetWork((work) => {
      capture_budget_work?.(work);
    });
  };
  let loopSurface: import("../conditional-field/observers/observe-ports.js").ObserverMemberIndexSurface | undefined;
  const attachTaskReceipt = (): void => {
    if (
      input.task_evidence === undefined
      || input.authorized_scopes === undefined
      || index.completeness.logical_index === "invalidated"
      || interpretation.status === "resource_rejected"
      || interpretation.status === "malformed"
      || interpretation.status === "unsupported"
    ) {
      return;
    }
    const preLoopDeliveryId = pending === undefined ? issuedDeliveryIdOf(index) : preparedDeliveryId(pending.request_digest, index);
    const loopResult = runTaskEvidenceObservationLoop({
      input, sourceNominationCoordinates: sourceNominationCoordinates(interpretation),
      initialIndex: index,
      cost,
      executionReceipt: execution_receipt,
      deliveryId: preLoopDeliveryId ?? "delivery_unset",
      requestDigest: recallDeliveryIdentity(input).request_digest,
      ...(pending?.request_digest === undefined ? {} : { pendingRequestDigest: pending.request_digest })
    });
    index = loopResult.index;
    execution_receipt = loopResult.execution_receipt;
    loopSurface = loopResult.surface;
  };
  if (issue === "defer") {
    attachTaskReceipt();
    captureAuthoritativeWork();
    const deliveryIdForReceipt = pending === undefined ? issuedDeliveryIdOf(index) : preparedDeliveryId(pending.request_digest, index);
    return { index, execution_receipt, delivery_id: deliveryIdForReceipt, execution_id: pending?.query_key,
      ...(loopSurface === undefined ? {} : { surface: loopSurface }),
      retained_bytes: preparedFieldRetentionBytes(index), retain_until: preparedFieldDeadline(index), issue: (issued) => {
      try { return issueRetainedIndex(index, issued); }
      catch (error) {
        cost.invalidateBudgetWork();
        throw attachIncurredExecutionReceipt(error, { ...execution_receipt, actual: cost.snapshot() });
      } finally { Object.assign(execution_receipt, { actual: cost.snapshot() }); }
    } };
  }
  attachTaskReceipt();
  try { issueRetainedIndex(index); }
  catch (error) {
    cost.invalidateBudgetWork();
    throw attachIncurredExecutionReceipt(error, { ...execution_receipt, actual: cost.snapshot() });
  }
  Object.assign(execution_receipt, { actual: cost.snapshot() });
  captureAuthoritativeWork();
  return { index, execution_receipt, ...(loopSurface === undefined ? {} : { surface: loopSurface }) };
}


function runCompiledConditionalFieldRecall(
  input: ConditionalFieldRecallRequest,
  interpretation: QueryInterpretation,
  cost: RequestCostLedger
): InformationIndex {
  cost.addFieldBudgetWork(0);
  if (input.authorized_scopes === undefined
    || continuationEpochMismatch(input.continuation, interpretation, input.authorized_scopes)
    || (input.continuation != null && (
      input.continuation.snapshot_id !== input.snapshot_id
      || Date.parse(input.continuation.expires_at) <= Date.parse(input.lifetime_now ?? new Date().toISOString())
    ))) {
    return annotatePublicIndex(invalidatedPublicIndex(interpretation, input), interpretation);
  }
  if (interpretation.status === "resource_rejected" || interpretation.status === "malformed"
    || interpretation.status === "unsupported") {
    return projectMeasuredField(emptyField(interpretation, input), input, interpretation, cost).index;
  }
  const restored = restoreField(
    input.continuation,
    interpretation.interpretation_clock,
    interpretationIdentity({ interpretation_clock: interpretation.interpretation_clock })
  );
  if (input.continuation != null && restored === undefined) {
    return annotatePublicIndex(invalidatedPublicIndex(interpretation, input), interpretation);
  }
  const pin = input.readers.snapshotPin?.(input.workspace_id);
  if (pin !== undefined) {
    cost.add("observe", { native_visits: SNAPSHOT_PIN_NATIVE_WORK });
    cost.recordReservedBudgetWork(SNAPSHOT_PIN_NATIVE_WORK);
  }
  const currentPin = pin === undefined ? undefined : JSON.stringify([
    snapshotIdFromPin(input.workspace_id, pin), [...(input.readers.permittedTimelessPolicyIds?.() ?? [])].sort()
  ]);
  if (restored !== undefined && FIELD_SOURCE_PINS.get(restored) !== currentPin) {
    invalidateFieldDelivery(fieldExecutionId(restored)!);
    return annotatePublicIndex(invalidatedPublicIndex(interpretation, input), interpretation);
  }
  if (input.payload_continuation === undefined) assertMembershipContinuation(input.continuation);
  const progressDelivery = prepareRecallProgressDelivery(input, interpretation, restored, cost);
  const executionBudget = progressExecutionBudget(input.budget, progressDelivery);
  const freshExploration = Math.max(0, executionBudget.work_units - executionBudget.finalization_reserve);
  const observation: { block?: RecallObservationWorkBlock } = {};
  const recordWorkBlock = (block: RecallObservationWorkBlock) => {
    if (observation.block === undefined || block.required_exploration_work > observation.block.required_exploration_work) {
      observation.block = block;
    }
  };
  let observationAdvanced = false;
  let reusedCostOwner: FieldEngineState | undefined;
  const field = cost.time("observe", () => observeField(interpretation, {
    workspace_id: input.workspace_id,
    query_text: input.query_text,
    budget: executionBudget,
    as_of: input.as_of,
    readers: input.readers,
    observe_source_association: input.observe_source_association,
    cost,
    initial_passage_page: input.response_view === "passage" && input.continuation == null
      && input.payload_continuation === undefined,
    on_atomic_work_block: recordWorkBlock,
    on_retained_progress: () => { observationAdvanced = true; },
    on_reused_cost_owner: (owner) => { reusedCostOwner = owner; },
    ...(input.authorized_scopes === undefined ? {} : { authorized_scopes: input.authorized_scopes }),
    ...(input.source_id === undefined ? {} : { source_id: input.source_id }),
    ...(input.access_hint === undefined ? {} : { access_hint: input.access_hint }),
    ...(input.cancelled === undefined ? {} : { cancelled: input.cancelled }),
    ...(restored === undefined ? {} : { resume_field: restored }),
    ...(pin === undefined ? {} : { expected_source_revision: pin.source_revision }),
    ...(input.payload_continuation === undefined ? {} : { payload_expansion: true })
  }));
  // Max-min bind runs inside observe; lifetime solver_completed_work is not this request's solve work.
  const observedWork = thisRequestObservedWork(reusedCostOwner, field, input.budget.memory_bytes);
  cost.add("observe", observedWork);
  // Release the uncommitted retention hold into projection; its commit owner
  // will debit it exactly once for whichever fitted response is acknowledged.
  const assessed = assessUnknownCause({ ...field,
    remaining_memory_bytes: field.remaining_memory_bytes + progressDelivery.retention_hold },
    { ...input, on_retained_progress: () => { observationAdvanced = true; },
      on_atomic_work_block: recordWorkBlock });
  const solverAdvanced = (field.solver_retained_work ?? 0) > (reusedCostOwner?.solver_retained_work ?? 0);
  const progress = observedRecallProgressDelivery(progressDelivery, field, { block: observation.block,
    advanced: observationAdvanced || solverAdvanced || observedWork.state_creates > 0,
    fresh_exploration: freshExploration, fresh_execution: executionBudget.work_units });
  cost.add("index", { charged_retained_bytes: Math.max(0,
    (assessed.admitted_allocation_bytes ?? 0) - (field.admitted_allocation_bytes ?? 0)) });
  const projected = projectMeasuredField(assessed, input, interpretation, cost, restored, progress);
  const index = projected.index;
  let retained = projected.retained;
  if (restoredFieldFootprint(retained) <= input.budget.memory_bytes) {
    retained = stampRetainedFieldLevel(retained, input.budget.memory_bytes);
  }
  stageIndexSourceValidation(index, () => {
    const latest = input.readers.snapshotPin?.(input.workspace_id);
    if (latest !== undefined) {
      cost.add("index", { native_visits: SNAPSHOT_PIN_NATIVE_WORK });
      cost.recordReservedBudgetWork(SNAPSHOT_PIN_NATIVE_WORK);
    }
    const latestPin = latest === undefined ? undefined : JSON.stringify([
      snapshotIdFromPin(input.workspace_id, latest), [...(input.readers.permittedTimelessPolicyIds?.() ?? [])].sort()
    ]);
    if (latestPin !== currentPin) {
      invalidateFieldDelivery(progressDelivery.query_key);
      // A typed refusal keeps its classification and cause so the caller's incurred
      // receipt (already spent on this request) survives the boundary.
      throw new CoreError("CONFLICT", "Recall source generation changed before delivery", {
        details: { outcome: "stale_generation", resource: "source_generation" }
      });
    }
  }, { retained, restored, input, progressDelivery, cost });
  if (currentPin !== undefined) FIELD_SOURCE_PINS.set(retained, currentPin);
  // Keep resume under the request token so a last page (response continuation
  // null) can still replay the same issued delivery_id.
  if (pendingIssuedDeliveryOf(index) !== undefined) {
    const leaseMs = Math.max(0, Math.min(RECALL_RETENTION_TTL_MS,
      Date.parse(input.expires_at) - Date.parse(input.lifetime_now ?? new Date().toISOString())));
    const deadline = Date.now() + leaseMs;
    stageIndexField(index, prepareFieldCommit(retained, index.continuation ?? input.continuation ?? null,
      index, progressDelivery.query_key, input.workspace_id, deadline), retained, input, deadline,
      progressDelivery.query_key, assessed.projection_progress, (prev, next) => {
        const pinVal = FIELD_SOURCE_PINS.get(prev);
        if (pinVal !== undefined) FIELD_SOURCE_PINS.set(next, pinVal);
      });
  }
  cost.recordRetainedLevels(retainedFieldLevels(retained, input.budget.memory_bytes));
  return index;
}


/** The field balance owns total budget expenditure; phase operation counters
 * cannot reconstruct it by adding visits, joins or partial ledger subtotals. */
function projectMeasuredField(state: FieldEngineState, input: ConditionalFieldRecallRequest,
  interpretation: QueryInterpretation, cost: RequestCostLedger, restored?: FieldEngineState,
  progressDelivery?: RecallProgressDelivery) {
  let retained = state;
  const index = projectFromField(state, input, interpretation, next => { retained = next; }, cost, restored, progressDelivery);
  cost.addFieldBudgetWork(state.remaining_exploration + state.remaining_reserve
    - retained.remaining_exploration - retained.remaining_reserve);
  return { index, retained };
}

export { encodeRecallResult } from "./recall-result-encoding.js";

export { captureIndexPassageEnrichment, captureIndexPreviews, captureIndexSourceMetadata };

function portIndexAndPreviews(
  recalled: ConditionalFieldRecallPortResult
): Readonly<{ readonly index: InformationIndex; readonly previews: Map<string, string>;
  readonly source_metadata: Readonly<Record<string, RecallSourceMetadata>>;
  readonly execution_receipt?: ConditionalFieldExecutionReceipt }> {
  if (recalled.issued_delivery_id !== undefined) {
    bindIssuedDeliveryId(recalled.index, recalled.issued_delivery_id);
  }
  return {
    index: recalled.index,
    previews: new Map(Object.entries(recalled.previews)),
    source_metadata: recalled.source_metadata ?? {},
    execution_receipt: recalled.execution_receipt
  };
}

function interpretationIdOf(interpretation: QueryInterpretation): string {
  return interpretationIdentity({ interpretation_clock: interpretation.interpretation_clock });
}

function continuationEpochMismatch(
  continuation: Continuation | null | undefined,
  interpretation: QueryInterpretation,
  authorizedScopes?: readonly string[] | null
): boolean {
  if (continuation === undefined || continuation === null) return false;
  if (continuation.query_id !== interpretation.query_id || continuation.interpretation_id === undefined) return true;
  if (continuation.interpretation_id !== interpretationIdOf(interpretation)) return true;
  return continuationViewMismatch(continuation, interpretation.view, authorizedScopes);
}


function buildRecallRequest(
  context: RecallExecutionContext,
  params: RecallExecutionParams
): ConditionalFieldRecallRequest {
  const extra = params as RecallExecutionParams & Partial<ConditionalFieldRecallRequest> & {
    readonly pageBudget?: number;
    readonly queryText?: string;
    readonly interpretationClock?: string;
  };
  const now = context.now();
  const policy = params.policyOverride ?? context.buildDefaultPolicy(params.strategy, params.taskSurface.runtime_id, now);
  const isPassage = extra.response_view === "passage";
  const scopeFilter = policy.coarse_filter.deterministic_match.scope_filter;
  const queryText = extra.queryText ?? normalizeQueryText(params.taskSurface.display_name) ?? "";
  const pageBudget = extra.pageBudget
    ?? extra.budget?.page_budget
    ?? params.policyOverride?.fine_assessment.budgets.max_entries
    ?? 30;
  const maxTotalTokens = isPassage && params.policyOverride === undefined
    ? PASSAGE_MEMORY_SEARCH_MAX_TOTAL_TOKENS : policy.fine_assessment.budgets.max_total_tokens;
  const snapshotId = validSnapshot(params.snapshotDigest) ?? snapshotIdFromPin(params.workspaceId, undefined);
  const continued = extra.continuation;
  const clock = captureEffectiveAsOf(extra.interpretationClock
    ?? params.referenceTime
    ?? continued?.interpretation_clock
    ?? now, context.now);
  return {
    workspace_id: params.workspaceId,
    query_text: queryText,
    delivery_budget: extra.delivery_budget ?? { max_total_tokens: maxTotalTokens,
      max_encoded_bytes: extra.budget?.memory_bytes ?? DEFAULT_MEMORY_BYTES },
    budget: extra.budget ?? {
      schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
      work_units: DEFAULT_WORK_UNITS,
      memory_bytes: DEFAULT_MEMORY_BYTES,
      page_budget: pageBudget,
      finalization_reserve: DEFAULT_RESERVE,
      min_envelope: DEFAULT_MIN_ENVELOPE
    },
    snapshot_id: snapshotId,
    interpretation_clock: clock,
    as_of: clock,
    lifetime_now: now,
    expires_at: new Date(Date.parse(now) + CONTINUATION_MS).toISOString(),
    readers: fieldDeps(context).observerReaders ?? {},
    ...(nullableTime(params.timeFilter?.since) === undefined
      ? {}
      : { since: nullableTime(params.timeFilter?.since) }),
    ...(nullableTime(params.timeFilter?.until) === undefined
      ? {}
      : { until: nullableTime(params.timeFilter?.until) }),
    ...(extra.since === undefined ? {} : { since: extra.since }),
    ...(extra.until === undefined ? {} : { until: extra.until }),
    ...(params.timeFilter?.field === undefined ? {} : { time_field: params.timeFilter.field }),
    continuation: extra.continuation ?? null,
    cancelled: extra.cancelled === true,
    ...(scopeFilter === undefined ? {} : { authorized_scopes: scopeFilter }),
    ...nullableStringList(
      params.policyOverride?.coarse_filter.deterministic_match.dimension_filter,
      "dimension_filter"
    ),
    ...nullableStringList(
      params.policyOverride?.coarse_filter.deterministic_match.domain_tag_filter,
      "domain_tag_filter"
    ),
    ...(extra.enumeration_policy === undefined ? {} : { enumeration_policy: extra.enumeration_policy }),
    ...(extra.result_kind_view === undefined ? {} : { result_kind_view: extra.result_kind_view }),
    ...(extra.interpretation_proposal === undefined
      ? {}
      : { interpretation_proposal: extra.interpretation_proposal }),
    ...(extra.payload_continuation === undefined ? {} : { payload_continuation: extra.payload_continuation }),
    ...(extra.cap_contracts === undefined ? {} : { cap_contracts: extra.cap_contracts }),
    ...(extra.claim_demands === undefined ? {} : { claim_demands: extra.claim_demands }),
    ...recallConsumerViewIdentity(extra),
    ...(extra.supports_source_evidence === undefined
      ? {}
      : { supports_source_evidence: extra.supports_source_evidence }),
    ...(extra.supports_product_updates === undefined
      ? {}
      : { supports_product_updates: extra.supports_product_updates }),
    ...(extra.response_view === undefined ? {} : { response_view: extra.response_view }),
    ...(extra.task_evidence === undefined ? {} : { task_evidence: RecallTaskEvidenceContextSchema.parse(extra.task_evidence) })
  };
}

function nullableStringList(
  values: readonly string[] | null | undefined,
  key: "dimension_filter" | "domain_tag_filter"
): Partial<Pick<ConditionalFieldRecallRequest, "dimension_filter" | "domain_tag_filter">> {
  if (values === undefined || values === null || values.length === 0) return {};
  return { [key]: values };
}

function fieldDeps(context: RecallExecutionContext): Readonly<{
  readonly observerReaders?: ObserverReaders;
  readonly conditionalFieldPort?: ConditionalFieldRecallPort;
}> {
  return context.dependencies as typeof context.dependencies & {
    readonly observerReaders?: ObserverReaders;
    readonly conditionalFieldPort?: ConditionalFieldRecallPort;
  };
}

function withoutReaders(
  input: ConditionalFieldRecallRequest
): Omit<ConditionalFieldRecallRequest, "readers"> {
  const { readers: _readers, ...rest } = input;
  return rest;
}
