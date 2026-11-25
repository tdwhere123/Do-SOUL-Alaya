import { randomUUID } from "node:crypto";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import {
  CONDITIONAL_FIELD_SCHEMA_VERSION,
  stableCanonicalStringify,
  canonicalIndexEntryIdentity,
  guaranteedMilligradesOf,
  productStateKeyFromIndexEntry,
  reachableMilligradesOf,
  sharedProductIdentity,
  sameSourceEvidenceRoot,
  structuralStamp,
  structuralStampHex,
  type RecallTargetRef,
  type Continuation,
  type EnumerationPolicy,
  type FieldSnapshot,
  type FieldValue,
  type IndexEntry,
  type InformationIndex,
  type ProductUpdate
} from "@do-soul/alaya-protocol";
import type { FieldEngineState } from "../conditional-field/engine/field-engine.js";
import {
  authorizedScopesMismatch,
  interpretationIdentity
} from "../conditional-field/query/compile-query-identity.js";
import { compareText } from "../../shared/compare-text.js";
import { stableStringify } from "../../shared/stable-stringify.js";
import { CoreError } from "../../shared/errors.js";
import {
  allocateRevisionEntryMap,
  allocateSingleProductUpdate,
  indexEntryContentStamp,
  revisionRatchetOrdinal,
  stripRevisionRatchetPrefix,
  type EmittedProductLedger,
  type RevisionAllocatorState
} from "../conditional-field/index/product-component-diff.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import { recallExecutionRetention, recallRetentionBytes } from "./recall-execution-retention.js";
import {
  continuationCapabilityMatches,
  issuedContinuationTampered,
  sealIssuedContinuation,
  sealRetainedContinuation
} from "./continuation-capability.js";

export { continuationCapabilityMatches, issuedContinuationTampered, sealIssuedContinuation, sealRetainedContinuation };

export type ProjectionProgress = NonNullable<FieldEngineState["projection_progress"]>;
export type EmittedRevisions = Readonly<Record<string, string>>;

export const OFFSET_CURSOR = /^offset-(\d+)$/u;
export const RESUME_CURSOR = /^o(\d+)(?:v(\d+))?(?:\|(.*))?$/u;
export const PROJECTION_CURSOR = /^p(\d+)(?:g(\d+))?(?:r(\d+))?(?:e(\d+))?(?:x(\d+))?(?:d(\d+))?(?:v(\d+))?$/u;

export function cursorNextRevisionOrdinal(cursor: string | undefined): number {
  if (cursor === undefined) return 1;
  const proj = PROJECTION_CURSOR.exec(cursor);
  if (proj?.[7] !== undefined) return Math.max(1, Number(proj[7]));
  const res = RESUME_CURSOR.exec(cursor);
  if (res?.[2] !== undefined) return Math.max(1, Number(res[2]));
  return 1;
}

const INDEX_ISSUED_DELIVERY = new WeakMap<InformationIndex, string>();
const FIELD_EXECUTIONS = new WeakMap<FieldEngineState, string>();
const REQUEST_EXECUTIONS = new WeakMap<ConditionalFieldRecallRequest, string>();
type RetainedField = Readonly<{
  state: FieldEngineState;
  issued: Continuation;
  purpose: "membership" | "payload_only";
}>;

export type IssuedDelivery = Readonly<{
  readonly query_key: string;
  readonly request_digest: string;
  readonly delivery_id: string;
  readonly member_ids: readonly string[];
  readonly index: InformationIndex;
  readonly request?: Continuation;
  readonly surfaces?: Readonly<{
    readonly previews: ReadonlyMap<string, string>;
    readonly metadata: Readonly<Record<string, RecallSourceMetadata>>;
    readonly passageEnrichment?: Readonly<Record<string, import("./passage-match-enrichment.js").PassageItemEnrichment>>;
  }>;
}>;

export function indexEntryRevision(entry: IndexEntry): string {
  return indexEntryContentStamp(entry);
}

export function revisionRatchetStep(revision: string | undefined): number {
  return revisionRatchetOrdinal(revision);
}

export function revisionMatchesEntry(revision: string | undefined, entry: IndexEntry): boolean {
  return revision !== undefined && stripRevisionRatchetPrefix(revision) === indexEntryRevision(entry);
}

export function productIdOfEntry(entry: IndexEntry): string {
  return sharedProductIdentity(productStateKeyFromIndexEntry(entry));
}

export function compareIndexEntries(
  left: IndexEntry,
  right: IndexEntry,
  policy: EnumerationPolicy
): number {
  if (policy === "native_query") {
    // Coordinates are assigned by the native opportunity owner over the captured
    // pool. A consumer must not reconstruct its scheduling from route ranks.
    const navigation = (left.navigation?.access_ordinal ?? Number.MAX_SAFE_INTEGER)
      - (right.navigation?.access_ordinal ?? Number.MAX_SAFE_INTEGER);
    if (navigation !== 0) return navigation;
  }
  if (policy === "associative") {
    const grade = (guaranteedMilligradesOf(right) ?? 0) - (guaranteedMilligradesOf(left) ?? 0);
    if (grade !== 0) return grade;
  }
  return compareText(canonicalIndexEntryIdentity(left), canonicalIndexEntryIdentity(right));
}

export function sortIndexEntries(
  entries: readonly IndexEntry[],
  policy: EnumerationPolicy = "canonical"
): IndexEntry[] {
  return [...entries].sort((left, right) => compareIndexEntries(left, right, policy));
}

export function compareFieldValues(
  left: FieldValue,
  right: FieldValue,
  policy: EnumerationPolicy
): number {
  if (policy === "associative") {
    const grade = (guaranteedMilligradesOf(right) ?? 0) - (guaranteedMilligradesOf(left) ?? 0);
    if (grade !== 0) return grade;
  }
  return compareText(canonicalFieldIdentity(left), canonicalFieldIdentity(right));
}

export function sortFieldValues(
  values: readonly FieldValue[],
  policy: EnumerationPolicy
): FieldValue[] {
  return [...values].sort((left, right) => compareFieldValues(left, right, policy));
}

export function emittedRevisionsOf(input: Readonly<{
  readonly delivered_product_ids?: ReadonlySet<string>;
  readonly delivered_entry_revisions?: EmittedRevisions;
  readonly prior_continuation?: Continuation | null;
}>): EmittedRevisions {
  if (input.delivered_entry_revisions !== undefined) return input.delivered_entry_revisions;
  return input.prior_continuation?.emitted_revisions ?? {};
}

export function mergeCommittedRevisions(
  prior: EmittedRevisions,
  entries: readonly IndexEntry[],
  minRatchet = 0
): Record<string, string> {
  return allocateRevisionEntryMap(prior, entries, minRatchet);
}

export function productUpdateFor(
  entry: IndexEntry,
  previousRevision: string | undefined,
  minRatchet = 0
): ProductUpdate {
  return allocateSingleProductUpdate(entry, previousRevision, minRatchet);
}

export function missingEmittedIdentities(
  emitted: EmittedRevisions,
  values: readonly FieldValue[]
): readonly string[] {
  if (Object.keys(emitted).length === 0) return [];
  const present = new Set(values.map((value) => sharedProductIdentity(value.state)));
  return Object.keys(emitted).filter((id) => !present.has(id));
}

export function encodeResumeCursor(
  count: number,
  emittedKeys: readonly string[],
  nextRevisionOrdinal = 1
): string | null {
  const revTag = nextRevisionOrdinal > 1 ? `v${String(nextRevisionOrdinal)}` : "";
  const cursor = `o${String(count)}${revTag}|${identityDigest(emittedKeys)}`;
  return cursor.length >= 1 && cursor.length <= 256 ? cursor : null;
}

export function resumeDigest(cursor: string): string | undefined {
  const resume = RESUME_CURSOR.exec(cursor);
  const suffix = resume?.[3];
  return suffix === undefined || suffix.length === 0 ? undefined : suffix;
}

export function identityDigest(keys: readonly string[]): string {
  return structuralStampHex("id", JSON.stringify(keys));
}

export function continuationCursorInvalid(input: Readonly<{
  readonly page_offset?: number;
  readonly view: Readonly<{ readonly enumeration_policy?: EnumerationPolicy }>;
  readonly prior_continuation?: Continuation | null;
  readonly delivered_product_ids?: ReadonlySet<string>;
  readonly delivered_entry_revisions?: EmittedRevisions;
}>): boolean {
  if (input.page_offset !== undefined) return false;
  const cursor = input.prior_continuation?.cursor;
  if (cursor === undefined) return false;
  const associative = (input.view.enumeration_policy ?? "canonical") === "associative";
  const serverLedger = input.delivered_entry_revisions !== undefined
    || input.delivered_product_ids !== undefined;
  const hasEmitted = input.prior_continuation?.emitted_revisions !== undefined || serverLedger;
  if (associative && OFFSET_CURSOR.test(cursor) && !hasEmitted) return true;
  if (associative && RESUME_CURSOR.test(cursor) && !hasEmitted) return true;
  return !OFFSET_CURSOR.test(cursor) && !RESUME_CURSOR.test(cursor) && !PROJECTION_CURSOR.test(cursor);
}

export function continuationPolicyMismatch(input: Readonly<{
  readonly view: Readonly<{
    readonly enumeration_policy?: EnumerationPolicy;
    readonly result_kind_view?: "mixed" | "memory_only" | "source_only";
    readonly protocol_version?: number;
    readonly supported_result_kinds?: Continuation["supported_result_kinds"];
    readonly cap_contracts?: Continuation["cap_contracts"];
    readonly claim_demands?: Continuation["claim_demands"];
  }>;
  readonly authorized_scopes?: readonly string[] | null;
  readonly prior_continuation?: Continuation | null;
}>): boolean {
  const prior = input.prior_continuation;
  if (prior === undefined || prior === null) return false;
  if ((prior.enumeration_policy ?? "canonical") !== (input.view.enumeration_policy ?? "canonical")) return true;
  if ((prior.result_kind_view ?? "mixed") !== (input.view.result_kind_view ?? "mixed")) return true;
  if ((prior.protocol_version ?? null) !== (input.view.protocol_version ?? null)) return true;
  if (stableStringify([...(prior.supported_result_kinds ?? [])].sort(compareText))
    !== stableStringify([...(input.view.supported_result_kinds ?? [])].sort(compareText))) return true;
  if (stableStringify(prior.cap_contracts ?? null) !== stableStringify(input.view.cap_contracts ?? null)) return true;
  if (stableStringify(prior.claim_demands ?? null) !== stableStringify(input.view.claim_demands ?? null)) return true;
  return authorizedScopesMismatch(prior.authorized_scopes, input.authorized_scopes);
}

export function resumeIndexProjection(state: FieldEngineState, snapshot: FieldSnapshot): ProjectionProgress {
  const references = [state.binding.kind === "bound" ? state.binding.values : snapshot.values,
    state.binding.kind === "bound" ? state.binding.guaranteed_values : null,
    state.binding.kind === "bound" ? state.binding.possible_complete : null,
    state.binding.kind === "bound" ? state.binding.guaranteed_complete : null,
    state.residuals,
    state.ordered_identities, state.seeds, state.facets,
    state.claims, state.claim_propositions, state.transitions, state.derivations, state.transition_derivations
  ];
  const prior = state.projection_progress;
  const same = prior !== undefined && references.every((reference, index) => reference === prior.input_references[index]);
  const generation = (prior?.generation ?? 0) + (same ? 0 : 1);
  const revision_ratchet = Math.max(prior?.revision_ratchet ?? 0, generation);
  return {
    revision: `projection-generation:${generation}`,
    input_references: references,
    generation,
    revision_ratchet,
    ...(prior?.revision_allocator === undefined ? {} : { revision_allocator: prior.revision_allocator }),
    offset: same ? prior!.offset : 0,
    delivered_entries: prior?.delivered_entries ?? {},
    ...(prior?.delivered_products === undefined ? {} : { delivered_products: prior.delivered_products }),
    ...(same && prior?.facet_offset !== undefined ? { facet_offset: prior.facet_offset } : {}),
    ...(prior?.facet_index !== undefined ? { facet_index: prior.facet_index } : {})
  };
}

export function retainCommittedRevisions(
  progress: ProjectionProgress,
  committed: EmittedRevisions,
  first: boolean,
  products?: EmittedProductLedger,
  allocator?: RevisionAllocatorState
): Readonly<{ progress: ProjectionProgress; bytes: number }> {
  const bytes = revisionRetentionBytes(progress.delivered_entries, committed, first);
  const maxEntryStep = Object.values(committed).reduce((max, rev) => Math.max(max, revisionRatchetStep(rev)), 0);
  const nextAllocator = allocator ?? progress.revision_allocator;
  const changed = Object.keys(committed).some((key) => progress.delivered_entries[key] !== committed[key])
    || Object.keys(progress.delivered_entries).some((key) => committed[key] === undefined);
  const revision_ratchet = Math.max(
    progress.revision_ratchet ?? 0,
    progress.generation,
    maxEntryStep,
    (nextAllocator?.next_revision_ordinal ?? 1) - 1
  ) + (changed ? 1 : 0);
  return {
    progress: {
      ...progress,
      revision_ratchet,
      ...(nextAllocator === undefined ? {} : { revision_allocator: nextAllocator }),
      delivered_entries: committed,
      ...(products === undefined ? {} : { delivered_products: products })
    },
    bytes
  };
}

export function revisionRetentionBytes(prior: EmittedRevisions, committed: EmittedRevisions, first: boolean): number {
  return revisionKeyRetentionBytes(prior, Object.keys(committed), first);
}

export function quoteIndexDeliveryRetention(prior: EmittedRevisions, members: readonly IndexEntry[], first: boolean): number {
  return revisionKeyRetentionBytes(prior, members.map(productIdOfEntry), first);
}

function revisionKeyRetentionBytes(prior: EmittedRevisions, keys: Iterable<string>, first: boolean): number {
  let bytes = first ? 256 : 0;
  for (const key of new Set(keys)) {
    if (prior[key] === undefined) bytes += 128 + Buffer.byteLength(key, "utf8");
  }
  return bytes;
}

export function rememberIssuedDelivery(input: Readonly<{
  readonly query_key: string;
  readonly workspace?: string;
  readonly deadline?: number;
  readonly request_digest: string;
  readonly index: InformationIndex;
  readonly request?: Continuation | null;
  readonly surfaces?: IssuedDelivery["surfaces"];
}>): string {
  const delivery_id = preparedDeliveryId(input.request_digest, input.index);
  const issued: IssuedDelivery = {
    query_key: input.query_key,
    request_digest: input.request_digest,
    delivery_id,
    member_ids: input.index.entries.map(productIdOfEntry),
    index: input.index,
    surfaces: input.surfaces,
    ...(input.request == null ? {} : { request: input.request })
  };
  const capabilities: Record<string, string> = {};
  if (input.request?.capability !== undefined) {
    capabilities[input.request.continuation_id] = input.request.capability;
  }
  if (input.index.continuation?.capability !== undefined) {
    capabilities[input.index.continuation.continuation_id] = input.index.continuation.capability;
  }
  recallExecutionRetention.set(`page:${input.request_digest}`, { execution: input.query_key,
    deadline: input.deadline,
    workspace: input.workspace ?? recallExecutionRetention.workspaceFor(input.query_key), bytes: recallRetentionBytes(issued),
    handles: [delivery_id, ...(input.request == null ? [] : [input.request.continuation_id]),
      ...(input.index.continuation === null ? [] : [input.index.continuation.continuation_id])],
    ...(Object.keys(capabilities).length === 0 ? {} : { capabilities }),
    value: issued });
  return delivery_id;
}

export function preparedDeliveryId(requestDigest: string, index: InformationIndex): string {
  return structuralStampHex("dlv", JSON.stringify([
    requestDigest, index.query_id, index.snapshot_id, index.entries.map(productIdOfEntry)
  ]));
}

export function bindIssuedDeliveryId(index: InformationIndex, deliveryId: string): void {
  INDEX_ISSUED_DELIVERY.set(index, deliveryId);
}

export function issuedDeliveryIdOf(index: InformationIndex): string | undefined {
  return INDEX_ISSUED_DELIVERY.get(index);
}

export function replayIssuedDelivery(requestDigest: string): IssuedDelivery | undefined {
  return recallExecutionRetention.get<IssuedDelivery>(`page:${requestDigest}`);
}

export function deliveredPayloadEntry(queryKey: string, target: RecallTargetRef): Readonly<{
  readonly index: InformationIndex;
  readonly entry: IndexEntry;
}> | undefined {
  for (const issued of recallExecutionRetention.valuesForExecution<IssuedDelivery>(queryKey, "page:").reverse()) {
    const entry = issued.index.entries.find((candidate) => candidate.target.kind === "source_evidence"
      && target.kind === "source_evidence" && sameSourceEvidenceRoot(candidate.target, target));
    if (entry !== undefined) return { index: issued.index, entry };
  }
  return undefined;
}

/** A terminal proof receipt may retain a capability for independent source bytes. */
export function assertMembershipContinuation(continuation: Continuation | null | undefined): void {
  if (continuation == null) return;
  const retained = lookupResume(continuation);
  if (retained?.purpose === "payload_only" && continuationCapabilityMatches(continuation)
    && !issuedContinuationTampered(continuation, retained.issued)) {
    throw new CoreError("CONFLICT", "Recall continuation permits source payload expansion only", {
      details: { outcome: "payload_only", resource: "continuation_purpose" }
    });
  }
}

export function evictIssuedDeliveries(queryKey: string): readonly string[] {
  const removed: string[] = [];
  for (const issued of recallExecutionRetention.valuesForExecution<IssuedDelivery>(queryKey, "page:")) {
    recallExecutionRetention.delete(`page:${issued.request_digest}`);
    removed.push(issued.request_digest);
  }
  return removed;
}

export function invalidateFieldDelivery(queryKey: string): void {
  recallExecutionRetention.invalidate(queryKey);
}

export function issuedDeliveryRevoked(
  issued: IssuedDelivery,
  eligibleIds: ReadonlySet<string>
): boolean {
  return issued.member_ids.some((id) => !eligibleIds.has(id));
}

export function replayIssuedIndex(issued: IssuedDelivery): InformationIndex {
  const replayed = { ...issued.index, page_purpose: "retry" as const };
  bindIssuedDeliveryId(replayed, issued.delivery_id);
  return replayed;
}

export function recallDeliveryIdentity(input: ConditionalFieldRecallRequest) {
  // Semantic identity stays deterministic; each independent request gets its own
  // mutable execution. Only owner-issued capabilities can select an existing one.
  const query_key = input.continuation == null
    ? REQUEST_EXECUTIONS.get(input) ?? randomUUID()
    : recallExecutionRetention.executionFor(input.continuation.continuation_id) ?? randomUUID();
  REQUEST_EXECUTIONS.set(input, query_key);
  const base = input.continuation == null ? `${query_key}:root` : input.continuation.continuation_id;
  return { query_key, request_digest: input.payload_continuation === undefined ? base
    : structuralStamp("req", stableCanonicalStringify([base, input.payload_continuation])) };
}

export function fieldExecutionId(state: FieldEngineState): string | undefined {
  return FIELD_EXECUTIONS.get(state);
}

export function rememberField(state: FieldEngineState, continuation: Continuation | null,
  purpose: RetainedField["purpose"] = "membership", execution = FIELD_EXECUTIONS.get(state) ?? randomUUID(),
  workspace = "", deadline?: number): void {
  const key = `field:${execution}`;
  FIELD_EXECUTIONS.set(state, execution);
  if (continuation === null) { recallExecutionRetention.delete(key); return; }
  const retained: RetainedField = {
    state,
    issued: continuation,
    purpose
  };
  recallExecutionRetention.set(key, { execution, workspace, deadline, bytes: recallRetentionBytes(retained),
    handles: [continuation.continuation_id],
    ...(continuation.capability === undefined ? {} : { capabilities: { [continuation.continuation_id]: continuation.capability } }),
    value: retained });
}

export function prepareFieldCommit(
  state: FieldEngineState,
  continuation: Continuation | null,
  index: InformationIndex,
  execution: string,
  workspace: string,
  deadline: number
): () => void {
  const key = `field:${execution}`;
  const expected = recallExecutionRetention.get<RetainedField>(key);
  FIELD_EXECUTIONS.set(state, execution);
  let committed = false;
  return () => {
    if (committed) return;
    if (recallExecutionRetention.get(key) !== expected) throw new Error("stale prepared Recall delivery");
    rememberField(state, continuation, index.continuation !== null && index.completeness.payload === "resource_rejected"
      ? "payload_only" : "membership", execution, workspace, deadline);
    committed = true;
  };
}

export function issuedContinuationForState(state: FieldEngineState): Continuation | undefined {
  return recallExecutionRetention.get<RetainedField>(`field:${FIELD_EXECUTIONS.get(state)}`)?.issued;
}

export function restoreField(
  continuation: Continuation | null | undefined,
  interpretationClock?: string,
  interpretationId?: string
): FieldEngineState | undefined {
  if (continuation === undefined || continuation === null) return undefined;
  if (!continuationCapabilityMatches(continuation)) return undefined;
  const retained = lookupResume(continuation, interpretationClock, interpretationId);
  if (retained === undefined) return undefined;
  const replayed = replayIssuedDelivery(continuation.continuation_id);
  if (replayed !== undefined) {
    if (replayed.request !== undefined && issuedContinuationTampered(continuation, replayed.request)) {
      return undefined;
    }
    return retained.state;
  }
  if (issuedContinuationTampered(continuation, retained.issued)) return undefined;
  return retained.state;
}

export function observationSettled(state: FieldEngineState): boolean {
  return state.pending_path_effects === undefined
    && state.last_observer_status !== "interrupted"
    && state.last_observer_status !== "open"
    && !state.memory_exhausted
    && state.remaining_work.length === 0;
}

export function facetIndexStillOpen(state: FieldEngineState): boolean {
  const facets = state.binding.kind === "bound" ? state.binding.snapshot.facets : state.facets;
  return facets.length > 0 && state.projection_progress?.facet_index?.complete !== true;
}

function lookupResume(
  continuation: Continuation,
  interpretationClock?: string,
  interpretationId?: string
): RetainedField | undefined {
  const execution = recallExecutionRetention.executionFor(continuation.continuation_id);
  if (execution === undefined) return undefined;
  const retained = recallExecutionRetention.get<RetainedField>(`field:${execution}`);
  if (retained === undefined || retained.state.query_id !== continuation.query_id
    || retained.state.snapshot_id !== continuation.snapshot_id
    || (continuation.interpretation_id ?? interpretationId
      ?? interpretationIdentity({ interpretation_clock: interpretationClock })) !== retained.issued.interpretation_id) return undefined;
  return retained;
}

function canonicalFieldIdentity(value: FieldValue): string {
  return canonicalIndexEntryIdentity({
    schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
    target: value.state.target,
    ...(value.state.target.kind === "memory_entry" ? { object_id: value.state.target.object_id } : {}),
    hypothesis_id: value.state.hypothesis_id,
    output_binding: value.state.binding_context,
    program_state: value.state.program_state,
    time_state: value.state.time_state,
    role: "associated",
    association_milligrades: reachableMilligradesOf(value) ?? 0,
    claim: "unknown",
    explanation_ids: []
  });
}
