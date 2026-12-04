import { indexEntryCacheKey, sourceIndexNativeRootKey, SourceSemanticResourceLedger, SNAPSHOT_PIN_NATIVE_WORK,
  SourceSemanticResourceExhausted, type SourceIndexQueryVector,
  type SourceSemanticAcquisitionPhase, type SourceIndexNominationAllowance } from "@do-soul/alaya-protocol";
import {
  SourceIndexAcquisition,
  restrictStatementAssociation,
  bindEvidenceDemands,
  authorizeSourceIndexScope,
  assertRecallConsumerCompatibility,
  authorizedScopesFromAdmission,
  captureIndexPassageEnrichment,
  captureIndexPreviews,
  captureIndexSourceMetadata,
  fieldContractSha256,
  issuedDeliveryIdOf,
  type NativeSourceNomination,
  runConditionalFieldRecallWithReceipt,
  reserveSnapshotPinWork,
  snapshotIdFromPin,
  type ConditionalFieldRecallPortResult,
  type ConditionalFieldRecallRequest,
  type ObserverReaders
} from "@do-soul/alaya-core";
import { SqliteSourceIndexRepository, type StorageDatabase } from "@do-soul/alaya-storage";
import { withWorkerActualCost } from "../recall/worker-actual-cost.js";
import { coreFieldSqliteReaders } from "./source-root-readers.js";
import type { ConditionalFieldRecallWorkerPayload } from "./protocol.js";
import type { RecallReadWorkerRuntime } from "./runtime.js";
import { prepareWorkerDelivery } from "./prepared-delivery.js";
import { MEMBER_INDEX_OVERFLOW, MEMBER_INDEX_ROOTS, renderPageMemberIndexWithAttribution, type MemberIndexInputs } from "./member-index.js";
import { resolveVisibleMemberContinuity } from "./member-index-continuity.js";
import {
  computeBridgeMaxVectorWindows,
  nominationFromCaptures,
  retainBaseNomination,
  sourceSemanticAcquisitionOutcome,
  type NominationCapture
} from "./source-semantic-index-acquisition.js";
import { taskInterpretationReader } from "./source-semantic-discovery.js";
import type { SourceSemanticObserver } from "./source-semantic-observation.js";
import { captureBracketedShortTurn } from "./short-turn-continuity.js";
import { capturePassageFitRequest } from "./passage-fit-request.js";

const readersByRuntime = new WeakMap<RecallReadWorkerRuntime, Readonly<{ version: number; readers: ObserverReaders }>>();

/** Nomination allowances for the field's source-index frontier. */
export const NATIVE_SOURCE_NOMINATION_ALLOWANCE = Object.freeze({
  max_attempts: 128, max_roots: 16, max_vector_windows: 4096
} as const);
export const PASSAGE_SOURCE_NOMINATION_ALLOWANCE = Object.freeze({
  max_attempts: 128, max_roots: 24, max_vector_windows: 4096
} as const);
const ORDINARY_PASSAGE_NOMINATION_ALLOWANCE = Object.freeze({
  ...PASSAGE_SOURCE_NOMINATION_ALLOWANCE, max_roots: MEMBER_INDEX_ROOTS
});
const PASSAGE_MEMBER_INDEX_OVERFLOW = MEMBER_INDEX_ROOTS - PASSAGE_SOURCE_NOMINATION_ALLOWANCE.max_roots;

/** Structural discovery policy shared between live worker dispatch and passage-fit replay. */
export const WORKER_STRUCTURAL_DISCOVERY = "member_index" as const;

export function runConditionalFieldWorkerRecall(
  runtime: RecallReadWorkerRuntime,
  payload: ConditionalFieldRecallWorkerPayload,
  adapters: Readonly<{ readers?: ObserverReaders; encode_page?: ConditionalFieldRecallRequest["encode_page"];
    observe_page_fit?: ConditionalFieldRecallRequest["observe_page_fit"];
    observe_page_attempt?: ConditionalFieldRecallRequest["observe_page_attempt"];
    observe_navigation?: ConditionalFieldRecallRequest["observe_navigation"];
    observe_source_association?: ConditionalFieldRecallRequest["observe_source_association"];
    structural_discovery?: "member_index";
    observer?: SourceSemanticObserver;
    capture_budget_work?: (work: number | undefined) => void }> = {}
): ConditionalFieldRecallPortResult {
  assertRecallConsumerCompatibility(payload);
  const workspaceId = payload.workspace_id;
  const reserved = reserveSnapshotPinWork(payload.budget);
  const observer = adapters.observer;
  observer?.queryVector(payload.prepared_query?.vector);
  const firstPage = payload.continuation == null && payload.payload_continuation === undefined;
  const isPassage = payload.response_view === "passage";
  const assembled = reserved.permitted && payload.cancelled !== true
    ? workerReaders(runtime, payload, adapters.readers, observer, firstPage, isPassage) : undefined;
  const readers: ObserverReaders = assembled?.readers ?? {};
  let governance = payload.governance;
  const snapshotId = "snapshotPin" in readers && readers.snapshotPin !== undefined
    ? snapshotIdFromPin(workspaceId, readers.snapshotPin(workspaceId))
    : payload.snapshot_id;
  if (governance?.completeness === "incomplete" && governance.work.native_visits === 0
    && governance.paths.length === 0 && governance.constraints.length === 0) {
    governance = { ...governance, binding: { ...governance.binding, snapshot_id: snapshotId } };
  }
  if (reserved.permitted && governance !== undefined && (governance.binding.workspace_id !== workspaceId
    || governance.binding.snapshot_id !== snapshotId || governance.binding.as_of !== payload.as_of)) {
    throw new Error("conditional field governance snapshot mismatch");
  }
  const authorizedScopes = authorizedScopesFromAdmission(payload.authorized_scopes).authorized_scopes;
  const sourceFilters = {
    ...(payload.since === undefined ? {} : { since: payload.since }),
    ...(payload.until === undefined ? {} : { until: payload.until }),
    ...(payload.time_field === undefined ? {} : { time_field: payload.time_field }),
    ...(payload.dimension_filter === undefined ? {} : { dimension_filter: payload.dimension_filter }),
    ...(payload.domain_tag_filter === undefined ? {} : { domain_tag_filter: payload.domain_tag_filter })
  };
  const inReadSnapshot = <T>(fn: () => T): T =>
    runtime.database.connection.inTransaction ? fn() : runtime.database.connection.transaction(fn)();
  const measured = withWorkerActualCost(readers, (instrumented, recordExternalRead) => {
    const computeMemberSurface = (
      deliveredSourceEntries: readonly Readonly<{ readonly label: string; readonly rootId: string }>[],
      shownCount: number
    ) => {
      const inputs = firstPage ? assembled?.memberInputs() : undefined;
      if (inputs === undefined && (!isPassage || deliveredSourceEntries.length === 0)) return undefined;
      return inReadSnapshot(() => {
        const renderedMembers = inputs === undefined ? undefined : renderPageMemberIndexWithAttribution(
          new SqliteSourceIndexRepository(runtime.database, fieldContractSha256),
          runtime.database,
          {
            workspaceId, asOf: payload.as_of, sourceId: payload.source_id, authorizedScopes,
            sourceFilters, readSourceRoot: instrumented.sourceRoot,
            delivered: new Set(deliveredSourceEntries.map((entry) => entry.rootId)), shown: shownCount,
            memberInputs: isPassage ? { ...inputs, includeAttribution: true } : inputs
          }
        );
        const lines = renderedMembers?.lines;
        const visibleEntries = !isPassage ? [] : [
          ...deliveredSourceEntries,
          ...(lines ?? []).map((line) => ({ label: line.label, rootId: line.root_id }))
        ];
        const continuity = isPassage && visibleEntries.length > 0
          ? resolveVisibleMemberContinuity(runtime.database, {
            workspaceId, asOf: payload.as_of, authorizedScopes, visibleEntries, onRead: recordExternalRead
          })
          : undefined;
        return {
          member_index: lines ?? [],
          ...(isPassage && renderedMembers?.attributionByLabel !== undefined
            ? { directory_attribution_by_label: renderedMembers.attributionByLabel } : {}),
          ...(continuity === undefined ? {} : { continuity_by_label: continuity })
        };
      });
    };
    const ordinaryPassage = firstPage && isPassage && payload.task_evidence === undefined && adapters.readers === undefined;
    const observedReaders: ObserverReaders = instrumented.nominateSources === undefined || (!ordinaryPassage && observer === undefined)
      ? instrumented : { ...instrumented, nominateSources: input => {
        const acquire = () => instrumented.nominateSources!(input);
        const nomination = ordinaryPassage && payload.budget.page_budget > 5 && input.funding !== "request"
          ? inReadSnapshot(() => captureBracketedShortTurn(acquire(), runtime.database, input, payload.as_of)) : acquire();
        if (input.funding !== "request") observer?.nomination(nomination);
        return nomination;
      } };
    const readersWithSurface: ObserverReaders = (firstPage || isPassage) && payload.task_evidence !== undefined
      ? {
          ...observedReaders,
          renderMemberIndex: ({ deliveredRootIds, deliveredSourceEntries, shownCount }) => computeMemberSurface(
            deliveredSourceEntries ?? deliveredRootIds.map((rootId, offset) => ({
              label: `R${String(offset + 1).padStart(2, "0")}`,
              rootId
            })),
            shownCount
          )
        }
      : observedReaders;
    const recallExecuted = runConditionalFieldRecallWithReceipt({
      workspace_id: workspaceId,
      query_text: payload.query_text,
      encode_page: adapters.encode_page,
      observe_page_fit: adapters.observe_page_fit,
      observe_page_attempt: adapters.observe_page_attempt ?? (observer?.capturesPageAttempts === true
        ? capture => observer.pageAttempt(capture) : undefined),
      observe_navigation: adapters.observe_navigation ?? (observer === undefined ? undefined
        : capture => observer.event("field_access_order", "index", capture)),
      observe_source_association: adapters.observe_source_association ?? (observer === undefined ? undefined
        : capture => observer.associationRetention(capture)),
      ...(observer?.capturesExecutionResources !== true || payload.task_evidence === undefined ? {} : {
        task_work_counters: {
          reduce_calls: 0, reduce_cache_hits: 0, guard_world_evaluations: 0, identity_partition_calls: 0,
          pack_fit_calls: 0, pack_fit_cache_hits: 0, reduce_work_units: 0, pack_work_units: 0
        }
      }),
      delivery_budget: payload.delivery_budget,
      delivery_context: payload.delivery_context,
      ...(payload.prepared_query === undefined ? {} : { prepared_query: payload.prepared_query }),
      budget: reserved.budget,
      ...(payload.requested_budget === undefined ? {} : {
        requested_budget: payload.requested_budget
      }),
      ...(payload.source_id === undefined ? {} : { source_id: payload.source_id }),
      ...(payload.access_hint === undefined ? {} : { access_hint: payload.access_hint }),
      snapshot_id: snapshotId,
      ...(governance === undefined ? {} : { governance }),
      interpretation_clock: payload.interpretation_clock,
      as_of: payload.as_of,
      expires_at: payload.expires_at,
      ...(payload.lifetime_now === undefined ? {} : { lifetime_now: payload.lifetime_now }),
      readers: readersWithSurface,
      ...sourceFilters,
      continuation: payload.continuation ?? null,
      cancelled: payload.cancelled === true,
      ...authorizedScopesFromAdmission(payload.authorized_scopes),
      ...(payload.enumeration_policy === undefined
        ? {}
        : { enumeration_policy: payload.enumeration_policy }),
      ...(payload.result_kind_view === undefined
        ? {}
        : { result_kind_view: payload.result_kind_view }),
      ...(payload.interpretation_proposal === undefined
        ? {}
        : { interpretation_proposal: payload.interpretation_proposal }),
      ...(payload.payload_continuation === undefined
        ? {}
        : { payload_continuation: payload.payload_continuation }),
      ...(payload.cap_contracts === undefined ? {} : { cap_contracts: payload.cap_contracts }),
      ...(payload.claim_demands === undefined ? {} : { claim_demands: payload.claim_demands }),
      ...(payload.protocol_version === undefined ? {} : { protocol_version: payload.protocol_version }),
      ...(payload.supported_result_kinds === undefined
        ? {}
        : { supported_result_kinds: payload.supported_result_kinds }),
      ...(payload.supports_source_evidence === undefined
        ? {}
        : { supports_source_evidence: payload.supports_source_evidence }),
      ...(payload.supports_product_updates === undefined
        ? {}
        : { supports_product_updates: payload.supports_product_updates }),
      ...(payload.response_view === undefined ? {} : { response_view: payload.response_view }),
      ...(payload.task_evidence === undefined ? {} : { task_evidence: payload.task_evidence })
    }, { issue: "defer", capture_budget_work: adapters.capture_budget_work, effective_budget: payload.budget,
      ...(readers.snapshotPin === undefined ? {} : { prepaid_snapshot_work: SNAPSHOT_PIN_NATIVE_WORK }),
      structural_discovery: adapters.structural_discovery });
    const surface = recallExecuted.surface ?? computeMemberSurface(
      recallExecuted.index.entries.flatMap((entry, idx) =>
        entry.target.kind === "source_evidence"
          ? [{ label: `R${String(idx + 1).padStart(2, "0")}`, rootId: entry.target.root_id }]
          : []
      ),
      recallExecuted.index.entries.length
    ) ?? { member_index: [] };
    return { ...recallExecuted, surface };
  });
  const executed = measured;
  const { member_index, directory_attribution_by_label, continuity_by_label } = measured.surface;
  const index = executed.index;
  const previews = captureIndexPreviews(executed.index, readers, workspaceId);
  const source_metadata = captureIndexSourceMetadata(executed.index);
  const passage_enrichment = payload.response_view === "passage"
    ? captureIndexPassageEnrichment(executed.index)
    : undefined;
  const issuedDeliveryId = executed.delivery_id ?? issuedDeliveryIdOf(executed.index);
  const preparationId = prepareWorkerDelivery(
    runtime,
    executed,
    source_metadata,
    isPassage
      ? {
          ...(member_index === undefined || member_index.length === 0 ? {} : { member_index }),
          ...(continuity_by_label === undefined || Object.keys(continuity_by_label).length === 0 ? {} : { continuity_by_label }),
          ...(directory_attribution_by_label === undefined || Object.keys(directory_attribution_by_label).length === 0
            ? {} : { directory_attribution_by_label })
        }
      : undefined
  );
  if (observer?.capturesExecutionResources) observer.event("field_execution_resources", "index", () => {
    const { actual, task_evidence_work } = executed.execution_receipt;
    return { work_units_spent: actual?.request_work_units_spent, native_bytes_read: actual?.native_bytes,
      memory_bytes_spent: actual?.charged_retained_bytes, worker_rss_peak_bytes: actual?.rss.peak_bytes, task_evidence_work };
  });
  observer?.event("field_page_metadata", "index", () => ({
    entries: index.entries.map(entry => ({
      entry, metadata: source_metadata[indexEntryCacheKey(entry)] ?? null
    })),
    ...(isPassage ? { preparation_id: preparationId } : {}),
    ...(isPassage && observer?.capturesPassageFitRequest === true ? { passage_fit_request: capturePassageFitRequest(payload) } : {})
  }));
  return {
    execution_receipt: executed.execution_receipt,
    index,
    previews: Object.fromEntries(previews),
    source_metadata,
    preparation_id: preparationId,
    ...(issuedDeliveryId === undefined ? {} : { issued_delivery_id: issuedDeliveryId }),
    ...(member_index === undefined || member_index.length === 0 ? {} : { member_index }),
    ...(passage_enrichment === undefined || Object.keys(passage_enrichment).length === 0 ? {} : { passage_enrichment }),
    ...(continuity_by_label === undefined || Object.keys(continuity_by_label).length === 0 ? {} : { continuity_by_label }),
    ...(directory_attribution_by_label === undefined || Object.keys(directory_attribution_by_label).length === 0
      ? {} : { directory_attribution_by_label })
  };
}

/** Reuse compiled DB readers per runtime connection version, swapping only query-bound nomination. */
function workerReaders(runtime: RecallReadWorkerRuntime, payload: ConditionalFieldRecallWorkerPayload,
  injected: ObserverReaders | undefined, observer: SourceSemanticObserver | undefined, firstPage: boolean, isPassage: boolean) {
  let memberInputs: MemberIndexInputs | undefined;
  const shared = injected ?? readersFor(runtime);
  const base: ObserverReaders = injected !== undefined
    || (payload.prepared_query === undefined && observer === undefined && !firstPage && !isPassage)
    ? shared
    : {
      ...shared,
      nominateSources: input => nominateNativeSources(
        runtime.database,
        input,
        input.funding === "request"
          ? (payload.prepared_query?.bridge_routes?.[input.query]?.vector
            ?? (input.query === payload.query_text ? payload.prepared_query?.vector : undefined)
            ?? { status: "unavailable", reason: "embedding_preparation_unwired" })
          : (payload.prepared_query?.vector ?? { status: "unavailable", reason: "embedding_preparation_unwired" }),
        observer,
        input.funding === "request" ? "request" : "allowance",
        payload.prepared_query?.evidence,
        input.funding === "request" ? undefined : (firstPage ? inputs => { memberInputs ??= inputs; } : undefined),
        input.funding === "request" ? false : isPassage, payload.task_evidence === undefined
      )
    };
  return { readers: base, memberInputs: () => memberInputs };
}

type NominationInput = Parameters<NonNullable<ObserverReaders["nominateSources"]>>[0];
type AcquisitionFunding = "allowance" | "request";
type PreparedEvidence = Parameters<typeof bindEvidenceDemands>[1];

/** Native acquisition is the only source filter and cost owner. A prepared hint is a
 * second route under the same allowance, never a replacement for original work; a
 * query-lease source restriction narrows the acquired membership, not only identity.
 * Request-funded bridge pages associate only when `canFundVector` holds within `input.budget`;
 * keys yield evidence coverage only for the admitted statements' bound prepared vectors.
 */
export function nominateNativeSources(database: StorageDatabase, input: NominationInput,
  queryVector: SourceIndexQueryVector, observer?: SourceSemanticObserver,
  funding: AcquisitionFunding = "allowance", evidence?: PreparedEvidence,
  onMemberIndex?: (inputs: MemberIndexInputs) => void, isPassage = false, ordinary = false): NativeSourceNomination {
  const repository = new SqliteSourceIndexRepository(database, fieldContractSha256, { captureReadTargets: true });
  const acquisition = new SourceIndexAcquisition(repository, fieldContractSha256);
  const admit: Parameters<SourceIndexAcquisition["nominateWithWitness"]>[1] = (scope, source) => {
    try { authorizeSourceIndexScope(scope, source, input.authorizedScopes); return "admitted" as const; }
    catch { return "denied" as const; }
  };
  const isBridgeRequest = input.funding === "request";
  const canFundVector = isBridgeRequest && input.budget.work_units >= 65_536 && input.budget.memory_bytes >= 393_216;
  const effectiveVector: SourceIndexQueryVector = isBridgeRequest && !canFundVector && queryVector.status === "available"
    ? { status: "unavailable", reason: "request_budget_insufficient" }
    : queryVector;
  const demands = bindEvidenceDemands(input.evidenceConditions, evidence, effectiveVector, input.evidenceRelation);
  const bridgeMaxVectorWindows = canFundVector
    ? computeBridgeMaxVectorWindows(input.budget, effectiveVector, evidence, demands.status === "ready")
    : 0;
  const allowance: SourceIndexNominationAllowance = isBridgeRequest
    ? { max_attempts: 48, max_roots: 8, max_vector_windows: bridgeMaxVectorWindows }
    : (isPassage ? (ordinary ? ORDINARY_PASSAGE_NOMINATION_ALLOWANCE : PASSAGE_SOURCE_NOMINATION_ALLOWANCE) : NATIVE_SOURCE_NOMINATION_ALLOWANCE);
  const fields = { workspace_id: input.workspaceId, vector: effectiveVector,
    allowance,
    ...(input.questionTime === undefined ? {} : { question_time: input.questionTime }),
    ...(input.sourceTemplate === undefined ? {} : { source_template: input.sourceTemplate }),
    ...(input.sourceTaskObservation === undefined ? {} : { source_task_observation: input.sourceTaskObservation }) };
  const capacity = funding === "allowance" ? repository.quoteQueryCapacity(input.workspaceId, fields.allowance) : undefined;
  const budget = capacity === undefined ? input.budget
    : SourceIndexAcquisition.quoteAllowanceBudget({ ...fields, navigation_text: input.query }, capacity);
  const meter = new SourceSemanticResourceLedger(budget);
  let prepaidCapture: NativeSourceNomination | undefined;
  if (capacity !== undefined) meter.charge(capacity.resources.work, capacity.resources.memory_bytes, "source acquisition capacity reads");
  const run = (navigation_text: string, allowance: SourceIndexNominationAllowance, invocation: "original" | "hint") => {
    const capture = acquisition.nominateWithWitness({ ...fields, allowance, navigation_text, budget: meter.remaining(),
      ...(invocation === "hint" ? { question_time: undefined, source_template: undefined, source_task_observation: undefined } : {}) }, admit, invocation,
      observer === undefined ? undefined : (capture, kind) =>
        observer.sourceIndexAcquisition(invocation, "field", () => {
          const fact = capture();
          return fact.kind !== "source_task_inventory" ? fact : { ...fact, context: {
            block: input.taskObservationBlock ?? (input.sourceTemplate !== undefined ? "source_template"
              : funding !== "allowance" ? "request_funded" : null),
            source_id: input.sourceId ?? null } };
        }, kind), invocation === "original" && (capacity !== undefined || canFundVector) ? demands : undefined,
      invocation !== "original" || capacity === undefined || input.sourceTemplate === undefined && input.sourceTaskObservation === undefined ? undefined : {
        ...(input.sourceId === undefined ? {} : { source_id: input.sourceId }),
        readInterpretation: taskInterpretationReader(database, input.workspaceId, input.authorizedScopes),
        retain: (capture, retentionMeter) => {
          const retained = nominationFromCaptures([capture], input.sourceId, { charged_by_caller: true });
          const bytes = retainBaseNomination(retained, retentionMeter);
          prepaidCapture = retained;
          return bytes;
        }
      }, observer === undefined ? undefined : input.sourceId,
      invocation === "original" && capacity !== undefined
        ? (isPassage ? PASSAGE_MEMBER_INDEX_OVERFLOW : MEMBER_INDEX_OVERFLOW) : 0,
      isBridgeRequest ? "request" : "allowance", ordinary && isPassage && !isBridgeRequest
        && input.sourceId === undefined && input.taskObservationBlock === undefined && input.hint === undefined
        && input.sourceTemplate === undefined && input.sourceTaskObservation === undefined);
    meter.charge(capture.result.resources.work, capture.result.resources.memory_bytes, "source native acquisition");
    return capture;
  };
  const originalBudget = meter.remaining(), original = run(input.query, fields.allowance, "original");
  const hintBudget = meter.remaining(), hintAllowance = {
    max_attempts: fields.allowance.max_attempts - original.result.accounting.attempted,
    max_roots: Math.min(fields.allowance.max_roots - original.result.nominations.length,
      fields.allowance.max_attempts - original.result.accounting.attempted),
    max_vector_windows: fields.allowance.max_vector_windows - original.result.vector.inspected_windows
  };
  const hint = input.hint === undefined || input.hint === input.query || hintAllowance.max_attempts === 0
    || hintAllowance.max_roots === 0 ? undefined : run(input.hint, hintAllowance, "hint");
  observer?.event("source_index_routes", "field", () => {
    const phase = (captured: NominationCapture, budget: typeof input.budget,
      allowance: SourceIndexNominationAllowance): SourceSemanticAcquisitionPhase => ({
      policy: "source-index-interleaved-prefix.v1", ...sourceSemanticAcquisitionOutcome(captured.result),
      allowance, budget, result: captured.result
    });
    return { original: { ...phase(original, originalBudget, fields.allowance),
      ...(hint === undefined ? {} : { supplemental: [phase(hint, hintBudget, hintAllowance)] }) },
      beyond_observed_prefix: "unknown_not_nomination_limit" };
  });
  const captured = prepaidCapture === undefined ? nominationFromCaptures(hint === undefined ? [original] : [original, hint], input.sourceId,
    capacity === undefined ? undefined : { charged_by_caller: true }) : {
    ...prepaidCapture, result: { ...original.result, nominations: prepaidCapture.result!.nominations },
    ...(original.association === undefined ? {} : { association: restrictStatementAssociation(original.association,
      key => prepaidCapture!.result!.nominations.some(row => sourceIndexNativeRootKey(row.source) === key)) }),
    ...(original.question_time_agreed_prefix === undefined ? {} : { question_time_agreed_prefix:
      original.question_time_agreed_prefix.filter(key => prepaidCapture!.result!.nominations.some(row =>
        sourceIndexNativeRootKey(row.source) === key)) })
  };
  // Library requests already have an explicit outer resource ledger; their field
  // must continue paying acquisition from that request, without an ordinary allowance.
  if (capacity === undefined) {
    observer?.associationRetention(() => ({ stage: "source_retention", status: captured.association === undefined ? "absent" : "retained",
      reason: "request_funded_acquisition", required_bytes: null, available_bytes: meter.bytes, retained_bytes: null }));
    return captured;
  }
  const result = captured.result!;
  const { association, ...baseCapture } = captured;
  const baseRetainedBytes = original.prepaid_base_bytes ?? retainBaseNomination(captured, meter);
  let retainedAssociation = association, associationRetainedBytes = 0;
  const associationAvailableBytes = meter.bytes;
  if (association !== undefined) {
    const beforeAssociation = meter.spentBytes;
    try {
      meter.retain(association, "source retained statement association");
      associationRetainedBytes = meter.spentBytes - beforeAssociation;
    } catch (error) {
      if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
      retainedAssociation = undefined;
    }
  }
  observer?.associationRetention(() => ({ stage: "source_retention",
    status: retainedAssociation !== undefined ? "retained" : association !== undefined ? "discarded" : "absent",
    reason: retainedAssociation !== undefined ? null : association !== undefined ? "source_retained_statement_association" : "association_not_provided",
    required_bytes: retainedAssociation === undefined ? null : associationRetainedBytes,
    available_bytes: associationAvailableBytes, retained_bytes: associationRetainedBytes }));
  const resources = {
    ...result.resources, work: meter.spentWork,
    native_bytes: result.resources.native_bytes + capacity.resources.native_bytes,
    memory_bytes: meter.spentBytes
  };
  const nomination: NativeSourceNomination = { ...baseCapture, ...(retainedAssociation === undefined ? {} : { association: retainedAssociation }),
    association_retained_bytes: associationRetainedBytes, retained_bytes: baseRetainedBytes + associationRetainedBytes,
    acquisition_resources: resources, result: { ...result, resources,
      resource_refusals: association !== undefined && retainedAssociation === undefined
        ? [...result.resource_refusals, { stage: "admission", phase: "source retained statement association" }] : result.resource_refusals } };
  const binding = original.result.vector.state !== null && "binding" in original.result.vector.state ? original.result.vector.state.binding : null;
  onMemberIndex?.({ pool: result.nominations.map(row => row.source),
    overflow: (original.index_members ?? []).filter(source => input.sourceId === undefined || source.source_id === input.sourceId),
    conditions: demands.status === "ready" ? demands.vectors : [],
    vectors: binding === null ? null : { generation_id: binding.generation_id, dimensions: binding.dimensions } });
  return nomination;
}

export function createConditionalFieldObserverReaders(database: StorageDatabase, permittedTimelessPolicyIds: readonly string[] = [],
  queryVector: SourceIndexQueryVector = { status: "unavailable", reason: "embedding_preparation_unwired" },
  observer?: SourceSemanticObserver, acquisitionFunding: AcquisitionFunding = "allowance", evidence?: PreparedEvidence,
  onMemberIndex?: (inputs: MemberIndexInputs) => void): ObserverReaders {
  return {
    ...coreFieldSqliteReaders(database, permittedTimelessPolicyIds),
    nominateSources: input => nominateNativeSources(
      database,
      input,
      input.funding === "request"
        ? { status: "unavailable", reason: "embedding_preparation_unwired" }
        : queryVector,
      observer,
      input.funding ?? acquisitionFunding,
      evidence,
      input.funding === "request" ? undefined : onMemberIndex
    )
  };
}

function readersFor(runtime: RecallReadWorkerRuntime): ObserverReaders {
  const version = runtime.database.getConnectionVersion();
  const existing = readersByRuntime.get(runtime);
  if (existing !== undefined && existing.version === version) return existing.readers;
  const created = createConditionalFieldObserverReaders(runtime.database);
  readersByRuntime.set(runtime, { version, readers: created });
  return created;
}
