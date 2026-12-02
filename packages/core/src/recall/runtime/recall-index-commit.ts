import { InformationIndexSchema, sharedProductIdentity, productStateKeyFromIndexEntry, indexEntryCacheKey, indexMemoryObjectId, type Continuation, type InformationIndex } from "@do-soul/alaya-protocol";
import { projectFieldDelta, type FieldEngineState } from "../conditional-field/engine/field-engine.js";
import { compareText } from "../../shared/compare-text.js";
import { CoreError } from "../../shared/errors.js";
import {
  bindCommittedDelivery,
  committedAllocatorOf,
  committedProductStatesOf,
  committedRevisionsOf,
  productComponentState,
  type EmittedProductLedger
} from "../conditional-field/index/product-component-diff.js";
import type { ObserverReaders } from "../conditional-field/observers/observe.js";
import {
  encodeResumeCursor,
  facetIndexStillOpen,
  mergeCommittedRevisions,
  bindIssuedDeliveryId,
  type EmittedRevisions,
  issuedDeliveryIdOf,
  observationSettled,
  prepareFieldCommit,
  productIdOfEntry,
  replayIssuedDelivery,
  rememberIssuedDelivery,
  retainCommittedRevisions,
  sealRetainedContinuation,
  type ProjectionProgress
} from "./index-continuation.js";
import { BoundedIndexPayload } from "./index-payload.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import type { RequestCostLedger } from "./request-cost-ledger.js";
import { recallExecutionRetention, recallRetentionBytes } from "./recall-execution-retention.js";
import { isPassageEnrichmentSubset } from "./passage-match-replay.js";

const INDEX_PREVIEWS = new WeakMap<InformationIndex, ReadonlyMap<string, string>>();
const INDEX_SOURCE_METADATA = new WeakMap<InformationIndex, Readonly<Record<string, RecallSourceMetadata>>>();
const INDEX_PASSAGE_ENRICHMENT = new WeakMap<InformationIndex, Readonly<Record<string, import("./passage-match-enrichment.js").PassageItemEnrichment>>>();
const PENDING_ISSUE = new WeakMap<InformationIndex, PendingIssuedDelivery>();
const PREPARED_FIELD = new WeakMap<InformationIndex, () => void>();
const PREPARED_FIELD_REBIND = new WeakMap<InformationIndex, (nextIndex: InformationIndex) => InformationIndex>();
const PREPARED_CONTINUATION_PREVIEW = new WeakMap<InformationIndex, (nextIndex: InformationIndex) => {
  continuation: Continuation | null; revisionBytes: number;
}>();
const REPACK_REVISION_DELTA = new WeakMap<InformationIndex, number>();
const PREPARED_BYTES = new WeakMap<InformationIndex, number>();
const COMMITTED_REVISION_BYTES = new WeakMap<InformationIndex, number>();
const PREPARED_WORKSPACE = new WeakMap<InformationIndex, string>();
const PREPARED_DEADLINE = new WeakMap<InformationIndex, number>();
const VALIDATE_SOURCE = new WeakMap<InformationIndex, () => void>();

export function issueRetainedIndex(
  retained: InformationIndex,
  issued?: Readonly<{
    readonly index: InformationIndex;
    readonly previews: ReadonlyMap<string, string>;
    readonly metadata: Readonly<Record<string, RecallSourceMetadata>>;
    readonly passageEnrichment?: Readonly<Record<string, import("./passage-match-enrichment.js").PassageItemEnrichment>> | null;
  }>
): string | undefined {
  VALIDATE_SOURCE.get(retained)?.();
  const preparedEnrichment = captureIndexPassageEnrichment(retained);
  if (issued?.passageEnrichment !== undefined && !isPassageEnrichmentSubset(issued.passageEnrichment, preparedEnrichment)) {
    throw new CoreError("CONFLICT", "Recall acknowledgment passage_enrichment is not a subset of prepared enrichment");
  }
  const settledEnrichment = issued?.passageEnrichment !== undefined
    ? issued.passageEnrichment
    : preparedEnrichment;
  const syncIndexEnrichment = (target: InformationIndex): void => {
    if (settledEnrichment === undefined || settledEnrichment === null || Object.keys(settledEnrichment).length === 0) {
      INDEX_PASSAGE_ENRICHMENT.delete(target);
    } else {
      INDEX_PASSAGE_ENRICHMENT.set(target, settledEnrichment);
    }
  };
  const alreadyIssued = issuedDeliveryIdOf(retained);
  if (alreadyIssued !== undefined) {
    syncIndexEnrichment(retained);
    if (issued?.index !== undefined) syncIndexEnrichment(issued.index);
    releasePreparation(retained);
    return alreadyIssued;
  }
  const pending = pendingIssuedDeliveryOf(retained);
  if (pending === undefined) {
    syncIndexEnrichment(retained);
    if (issued?.index !== undefined) syncIndexEnrichment(issued.index);
    return issuedDeliveryIdOf(issued?.index ?? retained);
  }
  const index = InformationIndexSchema.parse(issued?.index ?? retained);
  const members = (page: InformationIndex) => page.entries.map((entry) => sharedProductIdentity(productStateKeyFromIndexEntry(entry)));
  if (index.query_id !== retained.query_id || index.snapshot_id !== retained.snapshot_id
    || JSON.stringify(members(index)) !== JSON.stringify(members(retained))) {
    throw new Error("Recall envelope changed prepared membership");
  }
  // Admit the page before changing the field CAS. Roll it back on a stale or
  // over-cap field so failed acknowledgements never advance committed progress.
  const deliveryId = recallExecutionRetention.transaction(() => {
    const id = commitIssuedDelivery({
      ...pending,
      workspace: PREPARED_WORKSPACE.get(retained),
      deadline: PREPARED_DEADLINE.get(retained),
      index,
      previews: issued?.previews ?? captureIndexPreviews(retained, {}, ""),
      metadata: issued?.metadata ?? captureIndexSourceMetadata(retained),
      passageEnrichment: settledEnrichment
    });
    commitIndexField(retained);
    return id;
  });
  syncIndexEnrichment(retained);
  syncIndexEnrichment(index);
  bindIssuedDeliveryId(retained, deliveryId);
  bindIssuedDeliveryId(index, deliveryId);
  releasePreparation(retained);
  return deliveryId;
}

function releasePreparation(retained: InformationIndex): void {
  // Settled retry records retain the result, never the source-reader or field
  // preparation closures. WeakMap values otherwise remain live through index.
  PREPARED_FIELD.delete(retained);
  PREPARED_FIELD_REBIND.delete(retained);
  PREPARED_CONTINUATION_PREVIEW.delete(retained);
  VALIDATE_SOURCE.delete(retained);
  PENDING_ISSUE.delete(retained);
  PREPARED_BYTES.delete(retained);
  COMMITTED_REVISION_BYTES.delete(retained);
  PREPARED_WORKSPACE.delete(retained);
  PREPARED_DEADLINE.delete(retained);
}

export function stageIndexSourceValidation(index: InformationIndex, validate: () => void, retainedInputs: unknown): void {
  VALIDATE_SOURCE.set(index, validate);
  PREPARED_BYTES.set(index, recallRetentionBytes(retainedInputs));
}

export function stageIndexField(index: InformationIndex, commit: () => void, state: FieldEngineState,
  request: ConditionalFieldRecallRequest, deadline: number, executionKey?: string,
  priorProgress?: ProjectionProgress,
  onRebindState?: (previous: FieldEngineState, next: FieldEngineState) => void): void {
  PREPARED_FIELD.set(index, () => {
    if (Date.now() >= deadline) throw new CoreError("CONFLICT", "Recall preparation expired");
    commit();
  });
  const origRevisionBytes = COMMITTED_REVISION_BYTES.get(index) ?? (state.projection_progress === undefined ? 0 : retainCommittedRevisions(
    state.projection_progress,
    state.projection_progress.delivered_entries,
    priorProgress === undefined,
    state.projection_progress.delivered_products,
    state.projection_progress.revision_allocator
  ).bytes);
  COMMITTED_REVISION_BYTES.set(index, origRevisionBytes);
  if (executionKey !== undefined) {
    const computeReboundPlan = (nextIndex: InformationIndex) => {
      const progress = state.projection_progress;
      const fieldValues = state.binding.kind === "bound" ? state.binding.snapshot.values : projectFieldDelta(state).accepted_states;
      const fieldProductIds = new Set(fieldValues.map((value) => sharedProductIdentity(value.state)));
      const acceptingFieldIds = new Set(fieldValues.filter((value) => value.accepting).map((value) => sharedProductIdentity(value.state)));
      const inFieldEntries = nextIndex.entries.filter((entry) => fieldProductIds.has(productIdOfEntry(entry)));
      const nextInFieldIds = new Set(inFieldEntries.map(productIdOfEntry));
      const evictedInField = index.entries.some((entry) =>
        fieldProductIds.has(productIdOfEntry(entry)) && !nextInFieldIds.has(productIdOfEntry(entry)));
      let nextRevisionBytes = origRevisionBytes;
      const updatedState: FieldEngineState = progress === undefined ? state : (() => {
        const baseDelivered = priorProgress?.delivered_entries ?? {};
        const baseProducts = priorProgress?.delivered_products;
        const baseAllocator = priorProgress?.revision_allocator;
        const baseRatchet = priorProgress?.revision_ratchet ?? 0;
        const merged = mergeCommittedRevisions(baseDelivered, inFieldEntries, baseRatchet);
        const nextProducts: Record<string, import("../conditional-field/index/product-component-diff.js").ProductComponentState> = { ...(baseProducts ?? {}) };
        for (const entry of inFieldEntries) {
          nextProducts[productIdOfEntry(entry)] = productComponentState(entry);
        }
        const baseProgress: ProjectionProgress = {
          ...progress,
          offset: evictedInField ? 0 : progress.offset,
          delivered_entries: baseDelivered,
          revision_ratchet: baseRatchet,
          ...(baseProducts === undefined ? {} : { delivered_products: baseProducts }),
          ...(baseAllocator === undefined ? {} : { revision_allocator: baseAllocator })
        };
        const retained = retainCommittedRevisions(baseProgress, merged, priorProgress === undefined, nextProducts, baseAllocator);
        nextRevisionBytes = retained.bytes;
        const revisionByteDelta = Math.max(0, nextRevisionBytes - origRevisionBytes);
        return {
          ...state,
          projection_progress: retained.progress,
          ...(state.remaining_memory_bytes === undefined ? {} : {
            remaining_memory_bytes: Math.max(0, state.remaining_memory_bytes - revisionByteDelta)
          })
        };
      })();
      const committedMap = updatedState.projection_progress?.delivered_entries ?? {};
      const remainingInField = [...acceptingFieldIds].filter((id) => committedMap[id] === undefined).length;
      const needsContinuation = nextIndex.completeness.logical_index !== "invalidated" &&
        (remainingInField > 0 || !observationSettled(updatedState) || facetIndexStillOpen(updatedState));
      const view = state.interpretation.view;
      const nextOrd = updatedState.projection_progress?.revision_allocator?.next_revision_ordinal ?? 1;
      const emittedKeys = Object.keys(committedMap).sort(compareText);
      const nextCursor = encodeResumeCursor(emittedKeys.length, emittedKeys, nextOrd)
        ?? `p${updatedState.projection_progress?.offset ?? 0}r${updatedState.projection_progress?.generation ?? 0}`;
      const unsealedControl: Omit<Continuation, "emitted_revisions"> = {
        schema_version: 1, continuation_id: "00000000-0000-4000-8000-000000000000",
        query_id: nextIndex.query_id, snapshot_id: nextIndex.snapshot_id, result_version: nextIndex.result_version,
        expires_at: request.expires_at, cursor: nextCursor, interpretation_id: nextIndex.interpretation_id,
        interpretation_clock: request.interpretation_clock, authorized_scopes: request.authorized_scopes,
        enumeration_policy: view.enumeration_policy, result_kind_view: view.result_kind_view,
        ...(view.protocol_version === undefined ? {} : { protocol_version: view.protocol_version }),
        ...(view.supported_result_kinds === undefined ? {} : { supported_result_kinds: view.supported_result_kinds }),
        ...(view.cap_contracts === undefined ? {} : { cap_contracts: view.cap_contracts }),
        ...(view.claim_demands === undefined ? {} : { claim_demands: view.claim_demands })
      };
      return { updatedState, committedMap, needsContinuation, unsealedControl, nextRevisionBytes };
    };
    PREPARED_CONTINUATION_PREVIEW.set(index, (nextIndex) => {
      const plan = computeReboundPlan(nextIndex);
      return { continuation: plan.needsContinuation ? { ...plan.unsealedControl, capability: `cap_${"0".repeat(32)}` } : null,
        revisionBytes: plan.nextRevisionBytes };
    });
    PREPARED_FIELD_REBIND.set(index, (nextIndex) => {
      const plan = computeReboundPlan(nextIndex);
      if (plan.updatedState !== state) onRebindState?.(state, plan.updatedState);
      const reboundContinuation = plan.needsContinuation
        ? sealRetainedContinuation({ ...plan.unsealedControl, continuation_id: "payload", emitted_revisions: plan.committedMap })
        : null;
      const reboundIndex: InformationIndex = reboundContinuation === nextIndex.continuation ? nextIndex : { ...nextIndex, continuation: reboundContinuation };
      const nextCommit = prepareFieldCommit(plan.updatedState, reboundIndex.continuation ?? request.continuation ?? null, reboundIndex, executionKey, request.workspace_id, deadline);
      COMMITTED_REVISION_BYTES.set(reboundIndex, plan.nextRevisionBytes);
      stageIndexField(reboundIndex, nextCommit, plan.updatedState, request, deadline, executionKey, priorProgress, onRebindState);
      return reboundIndex;
    });
  }
  PREPARED_BYTES.set(index, Math.max(PREPARED_BYTES.get(index) ?? 0, recallRetentionBytes({ state, request })));
  PREPARED_WORKSPACE.set(index, request.workspace_id);
  PREPARED_DEADLINE.set(index, deadline);
}

export function committedRevisionRetentionBytes(index: InformationIndex): number { return COMMITTED_REVISION_BYTES.get(index) ?? 0; }
export function preparedFieldRetentionBytes(index: InformationIndex): number { return PREPARED_BYTES.get(index) ?? 0; }
export function preparedFieldDeadline(index: InformationIndex): number | undefined { return PREPARED_DEADLINE.get(index); }

function commitIndexField(index: InformationIndex): void {
  PREPARED_FIELD.get(index)?.();
}

export type PendingIssuedDelivery = Readonly<{
  readonly query_key: string;
  readonly request_digest: string;
  readonly request?: Continuation | null;
}>;

export function captureIndexPreviews(
  index: InformationIndex,
  _readers: ObserverReaders,
  _workspaceId: string
): Map<string, string> {
  return new Map(INDEX_PREVIEWS.get(index) ?? []);
}

export function captureIndexSourceMetadata(
  index: InformationIndex
): Readonly<Record<string, RecallSourceMetadata>> {
  return INDEX_SOURCE_METADATA.get(index) ?? {};
}

export function captureIndexPassageEnrichment(
  index: InformationIndex
): Readonly<Record<string, import("./passage-match-enrichment.js").PassageItemEnrichment>> | undefined {
  return INDEX_PASSAGE_ENRICHMENT.get(index);
}

export function attachIndexSurfaces(
  index: InformationIndex,
  previews: ReadonlyMap<string, string>,
  metadata: Readonly<Record<string, RecallSourceMetadata>>,
  passageEnrichment?: Readonly<Record<string, import("./passage-match-enrichment.js").PassageItemEnrichment>>
): void {
  const pagePreviews = new Map<string, string>();
  const pageMetadata: Record<string, RecallSourceMetadata> = {};
  for (const entry of index.entries) {
    const key = indexEntryCacheKey(entry);
    const objectId = indexMemoryObjectId(entry);
    const preview = previews.get(key) ?? (objectId === undefined ? undefined : previews.get(objectId));
    const source = metadata[key] ?? (objectId === undefined ? undefined : metadata[objectId]);
    if (preview !== undefined) pagePreviews.set(key, preview);
    if (source !== undefined) pageMetadata[key] = source;
    if (objectId !== undefined) {
      if (preview !== undefined) pagePreviews.set(objectId, preview);
      if (source !== undefined) pageMetadata[objectId] = source;
    }
  }
  INDEX_PREVIEWS.set(index, pagePreviews);
  INDEX_SOURCE_METADATA.set(index, pageMetadata);
  if (passageEnrichment !== undefined && Object.keys(passageEnrichment).length > 0) {
    INDEX_PASSAGE_ENRICHMENT.set(index, passageEnrichment);
  }
}

export function replayIssuedSurfaces(requestDigest: string): Readonly<{
  readonly previews: ReadonlyMap<string, string>;
  readonly metadata: Readonly<Record<string, RecallSourceMetadata>>;
  readonly passageEnrichment?: Readonly<Record<string, import("./passage-match-enrichment.js").PassageItemEnrichment>>;
}> | undefined {
  return replayIssuedDelivery(requestDigest)?.surfaces;
}

export function pendingIssuedDeliveryOf(index: InformationIndex): PendingIssuedDelivery | undefined {
  return PENDING_ISSUE.get(index);
}

export function stageIssuedDelivery(index: InformationIndex, pending: PendingIssuedDelivery): void {
  PENDING_ISSUE.set(index, pending);
}

/** Previews the exact wire-sized rebound continuation for candidate entries without mutating retained capabilities. */
export function previewPreparedIndexContinuation(fromIndex: InformationIndex, candidateIndex: InformationIndex): InformationIndex {
  const preview = PREPARED_CONTINUATION_PREVIEW.get(fromIndex);
  if (preview === undefined) return candidateIndex;
  const { continuation, revisionBytes } = preview(candidateIndex);
  const index = continuation === candidateIndex.continuation
    ? candidateIndex
    : { ...candidateIndex, continuation };
  REPACK_REVISION_DELTA.set(index, Math.max(0, revisionBytes - committedRevisionRetentionBytes(fromIndex)));
  return index;
}

export function preparedIndexRevisionDelta(index: InformationIndex): number {
  return REPACK_REVISION_DELTA.get(index) ?? 0;
}

/** Transfers prepared commit/validation/retention bindings with a lossless rollback handle. */
export function transferPreparedIndexStateWithRollback(
  fromIndex: InformationIndex,
  toIndex: InformationIndex
): Readonly<{ readonly index: InformationIndex; readonly rollback: () => void }> {
  if (fromIndex === toIndex) return { index: toIndex, rollback: () => {} };
  const origField = PREPARED_FIELD.get(fromIndex);
  const origRebind = PREPARED_FIELD_REBIND.get(fromIndex);
  const origPreview = PREPARED_CONTINUATION_PREVIEW.get(fromIndex);
  const origPending = PENDING_ISSUE.get(fromIndex);
  const origValidate = VALIDATE_SOURCE.get(fromIndex);
  const origBytes = PREPARED_BYTES.get(fromIndex);
  const origRevBytes = COMMITTED_REVISION_BYTES.get(fromIndex);
  const origWs = PREPARED_WORKSPACE.get(fromIndex);
  const origDeadline = PREPARED_DEADLINE.get(fromIndex);

  let targetIndex = toIndex;
  if (origRebind !== undefined) {
    targetIndex = origRebind(toIndex);
    PREPARED_FIELD.delete(fromIndex);
    PREPARED_FIELD_REBIND.delete(fromIndex);
    PREPARED_CONTINUATION_PREVIEW.delete(fromIndex);
  } else {
    if (origField !== undefined) { PREPARED_FIELD.set(targetIndex, origField); PREPARED_FIELD.delete(fromIndex); }
    PREPARED_CONTINUATION_PREVIEW.delete(fromIndex);
    if (origRevBytes !== undefined) COMMITTED_REVISION_BYTES.set(targetIndex, origRevBytes);
  }
  COMMITTED_REVISION_BYTES.delete(fromIndex);
  if (origPending !== undefined) { PENDING_ISSUE.set(targetIndex, origPending); PENDING_ISSUE.delete(fromIndex); }
  if (origValidate !== undefined) { VALIDATE_SOURCE.set(targetIndex, origValidate); VALIDATE_SOURCE.delete(fromIndex); }
  if (origBytes !== undefined) {
    PREPARED_BYTES.set(targetIndex, Math.max(PREPARED_BYTES.get(targetIndex) ?? 0, origBytes));
    PREPARED_BYTES.delete(fromIndex);
  }
  if (origWs !== undefined) { PREPARED_WORKSPACE.set(targetIndex, origWs); PREPARED_WORKSPACE.delete(fromIndex); }
  if (origDeadline !== undefined) { PREPARED_DEADLINE.set(targetIndex, origDeadline); PREPARED_DEADLINE.delete(fromIndex); }

  const rollback = (): void => {
    if (targetIndex.continuation !== null) {
      recallExecutionRetention.discardStagedCapability(targetIndex.continuation.continuation_id);
    }
    releasePreparation(targetIndex);
    if (origField !== undefined) PREPARED_FIELD.set(fromIndex, origField);
    if (origRebind !== undefined) PREPARED_FIELD_REBIND.set(fromIndex, origRebind);
    if (origPreview !== undefined) PREPARED_CONTINUATION_PREVIEW.set(fromIndex, origPreview);
    if (origPending !== undefined) PENDING_ISSUE.set(fromIndex, origPending);
    if (origValidate !== undefined) VALIDATE_SOURCE.set(fromIndex, origValidate);
    if (origBytes !== undefined) PREPARED_BYTES.set(fromIndex, origBytes);
    if (origRevBytes !== undefined) COMMITTED_REVISION_BYTES.set(fromIndex, origRevBytes);
    if (origWs !== undefined) PREPARED_WORKSPACE.set(fromIndex, origWs);
    if (origDeadline !== undefined) PREPARED_DEADLINE.set(fromIndex, origDeadline);
  };
  return { index: targetIndex, rollback };
}

/** Releases unissued prepared state and any staged continuation capability when final envelope fitting refuses delivery. */
export function discardPreparedIndexState(index: InformationIndex): void {
  if (index.continuation !== null) {
    recallExecutionRetention.discardStagedCapability(index.continuation.continuation_id);
  }
  releasePreparation(index);
}

export function commitIssuedDelivery(input: Readonly<{
  readonly query_key: string;
  readonly workspace?: string;
  readonly deadline?: number;
  readonly request_digest: string;
  readonly index: InformationIndex;
  readonly request?: Continuation | null;
  readonly previews?: ReadonlyMap<string, string>;
  readonly metadata?: Readonly<Record<string, RecallSourceMetadata>>;
  readonly passageEnrichment?: Readonly<Record<string, import("./passage-match-enrichment.js").PassageItemEnrichment>> | null;
}>): string {
  const passageEnrichment = input.passageEnrichment === undefined
    ? INDEX_PASSAGE_ENRICHMENT.get(input.index)
    : input.passageEnrichment === null || Object.keys(input.passageEnrichment).length === 0
      ? undefined
      : input.passageEnrichment;
  // Selected rows must already have survived encode/preview; retain only stages this.
  const deliveryId = rememberIssuedDelivery({
    query_key: input.query_key,
    workspace: input.workspace,
    deadline: input.deadline,
    request_digest: input.request_digest,
    index: input.index,
    request: input.request,
    surfaces: {
      previews: input.previews ?? INDEX_PREVIEWS.get(input.index) ?? new Map(),
      metadata: input.metadata ?? INDEX_SOURCE_METADATA.get(input.index) ?? {},
      ...(passageEnrichment === undefined ? {} : { passageEnrichment })
    }
  });
  return deliveryId;
}

export type PreparedIndexCommit = Readonly<{
  readonly index: InformationIndex;
  readonly retained: FieldEngineState;
  readonly retention_bytes: number;
  readonly revisions?: EmittedRevisions;
  readonly products?: EmittedProductLedger;
  readonly pending?: PendingIssuedDelivery;
}>;

/** Assemble the exact page that will be fitted: committed progress, payload
 * continuation, sealed token and hydrated visible spans. Nothing is charged or
 * staged here, so a page that does not fit leaves no committed effect. */
export function prepareIndexCommit(input: Readonly<{
  readonly index: InformationIndex;
  readonly projected: InformationIndex;
  readonly projectionProgress: ProjectionProgress;
  readonly state: FieldEngineState;
  readonly first_retention: boolean;
  readonly payload: BoundedIndexPayload;
  readonly request: ConditionalFieldRecallRequest;
  readonly queryKey: string;
  readonly requestDigest: string;
  readonly close_when?: (state: FieldEngineState, index: InformationIndex) => boolean;
}>): PreparedIndexCommit {
  const revisions = committedRevisionsOf(input.projected);
  const products = committedProductStatesOf(input.projected);
  const allocator = committedAllocatorOf(input.projected);
  let index = input.index;
  const invalidated = index.completeness.logical_index === "invalidated";
  const committed = invalidated
    ? input.projectionProgress.delivered_entries
    : revisions ?? mergeCommittedRevisions(
      input.projectionProgress.delivered_entries,
      index.entries,
      input.projectionProgress.revision_ratchet
    );
  const delivery = retainCommittedRevisions(
    input.projectionProgress,
    committed,
    input.first_retention,
    invalidated ? input.projectionProgress.delivered_products : products,
    invalidated ? input.projectionProgress.revision_allocator : allocator
  );
  // Commit releases this page's source hydration before it retains the ledger.
  assertDeliveryRetention(delivery.bytes, input.payload.remainingMemoryBytes + input.payload.releasableSourceBytes);
  let retained = { ...input.state, projection_progress: delivery.progress };
  if (index.continuation === null && !invalidated && index.entries.some((entry) => entry.target.kind === "source_evidence")) {
    const view = input.state.interpretation.view;
    index = { ...index, continuation: {
      schema_version: 1, continuation_id: "payload", query_id: index.query_id, snapshot_id: index.snapshot_id,
      result_version: index.result_version, expires_at: input.request.expires_at,
      cursor: `p${delivery.progress.offset}r${delivery.progress.generation}`,
      interpretation_id: index.interpretation_id,
      interpretation_clock: input.request.interpretation_clock,
      authorized_scopes: input.request.authorized_scopes,
      enumeration_policy: view.enumeration_policy, result_kind_view: view.result_kind_view,
      ...(view.protocol_version === undefined ? {} : { protocol_version: view.protocol_version }),
      ...(view.supported_result_kinds === undefined ? {} : { supported_result_kinds: view.supported_result_kinds }),
      ...(view.cap_contracts === undefined ? {} : { cap_contracts: view.cap_contracts }),
      ...(view.claim_demands === undefined ? {} : { claim_demands: view.claim_demands }),
      emitted_revisions: committed
    } };
  }
  if (input.close_when?.(retained, index)) index = { ...index, continuation: null };
  if (index.continuation !== null) {
    index = { ...index, continuation: sealRetainedContinuation(index.continuation) };
  }
  index = input.payload.applyDeliveredSpans(index);
  return { index, retained, retention_bytes: delivery.bytes, revisions, products,
    ...(index.completeness.logical_index !== "invalidated" && retained.projection_progress === delivery.progress
      ? { pending: { query_key: input.queryKey, request_digest: input.requestDigest,
        request: input.request.continuation } }
      : {}) };
}

/** The progress envelope was fitted before computation. Retain its newly computed
 * field without changing or re-sealing that paid response, and without advancing
 * any membership/component ledger from an unfitted candidate. */
export function prepareFittedProgressCommit(input: Readonly<{
  index: InformationIndex; state: FieldEngineState; progress: ProjectionProgress;
  first_retention: boolean; generation: number; available_bytes: number;
  queryKey: string; requestDigest: string; request: Continuation | null | undefined;
}>): PreparedIndexCommit {
  const delivery = retainCommittedRevisions(input.progress, input.progress.delivered_entries,
    input.first_retention, input.progress.delivered_products);
  assertDeliveryRetention(delivery.bytes, input.available_bytes);
  return { index: input.index, retention_bytes: delivery.bytes,
    retained: { ...input.state, projection_progress: { ...delivery.progress,
      generation: input.generation, revision: `projection-generation:${input.generation}` } },
    pending: { query_key: input.queryKey, request_digest: input.requestDigest, request: input.request } };
}

function assertDeliveryRetention(required: number, available: number): void {
  if (required > available) {
    throw new CoreError("CONFLICT", "Recall delivery retention budget exhausted; page was not committed", {
      details: { outcome: "resource_exhausted", resource: "delivery_retention",
        required_bytes: required, available_bytes: available }
    });
  }
}

/** Commit exactly the fitted page. The caller must pass the page returned by the
 * full-envelope fit; this function never re-expands or re-encodes it. */
export function commitPreparedIndex(input: Readonly<{
  readonly prepared: PreparedIndexCommit;
  readonly index: InformationIndex;
  readonly previews: ReadonlyMap<string, string>;
  readonly payload: BoundedIndexPayload;
  readonly cost: RequestCostLedger;
  readonly passageEnrichment?: Readonly<Record<string, import("./passage-match-enrichment.js").PassageItemEnrichment>>;
}>): Readonly<{ readonly index: InformationIndex; readonly retained: FieldEngineState }> {
  const { prepared } = input;
  input.payload.releaseSourceHydration();
  assertDeliveryRetention(prepared.retention_bytes, input.payload.remainingMemoryBytes);
  if (prepared.revisions !== undefined && prepared.products !== undefined) {
    bindCommittedDelivery(input.index, prepared.revisions, prepared.products);
  }
  input.payload.remainingMemoryBytes -= prepared.retention_bytes;
  input.cost.add("index", { charged_retained_bytes: prepared.retention_bytes });
  COMMITTED_REVISION_BYTES.set(input.index, prepared.retention_bytes);
  if (prepared.pending !== undefined) PENDING_ISSUE.set(input.index, prepared.pending);
  // The fitted previews are exactly what the public surface displays for this page;
  // the payload retains the full hydrated previews so a later page never reuses a
  // shortened preview as complete content.
  attachIndexSurfaces(input.index, input.previews, input.payload.sourceMetadata, input.passageEnrichment);
  return { index: input.index, retained: {
    ...prepared.retained,
    preview_cache: Object.fromEntries(input.payload.previews),
    remaining_memory_bytes: input.payload.remainingMemoryBytes
  } };
}
