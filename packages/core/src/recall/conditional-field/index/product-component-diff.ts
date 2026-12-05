import {
  CONDITIONAL_FIELD_SCHEMA_VERSION,
  EMITTED_REVISIONS_MAX,
  productStateKeyFromIndexEntry,
  sharedProductIdentity,
  sourceEvidenceRootTarget,
  structuralStampHex,
  type Continuation,
  type IndexEntry,
  type InformationIndex,
  type PagePurpose,
  type ProductStateKey,
  type ProductUpdate,
  type ProductUpdateKind
} from "@do-soul/alaya-protocol";
import { stableStringify } from "../../../shared/stable-stringify.js";
import { CoreError } from "../../../shared/errors.js";

export type ProductComponentState = Readonly<{
  readonly membership_revision: string;
  readonly proof_revision: string;
  readonly claim_revision: string;
  readonly explanation_revision: string;
  readonly payload_revision: string;
  readonly membership_present: boolean;
}>;

export type EmittedProductLedger = Readonly<Record<string, ProductComponentState>>;
export type EmittedRevisions = Readonly<Record<string, string>>;

type ActiveEntryRevision = Readonly<{
  readonly revision: string;
  readonly content_stamp: string;
}>;

/** Authoritative per-continuation-chain revision allocator state.
 * `next_revision_ordinal` only advances (never decrements across retractions),
 * and `active_entries` holds only entries active as of the last committed page. */
export type RevisionAllocatorState = Readonly<{
  readonly next_revision_ordinal: number;
  readonly active_entries: ReadonlyMap<string, ActiveEntryRevision>;
}>;

const INDEX_COMMITTED_REVISIONS = new WeakMap<InformationIndex, EmittedRevisions>();
const INDEX_COMMITTED_PRODUCTS = new WeakMap<InformationIndex, EmittedProductLedger>();
const INDEX_COMMITTED_ALLOCATOR = new WeakMap<InformationIndex, RevisionAllocatorState>();
const CONTINUATION_PRODUCTS = new WeakMap<Continuation, EmittedProductLedger>();
const CONTINUATION_ALLOCATOR = new WeakMap<Continuation, RevisionAllocatorState>();

const COMPONENT_KINDS: readonly (readonly [keyof ProductComponentState, ProductUpdateKind])[] = [
  ["proof_revision", "proof"],
  ["claim_revision", "claim"],
  ["explanation_revision", "payload"],
  ["payload_revision", "payload"]
];

function digestOf(value: unknown): string {
  return structuralStampHex("cmp", stableStringify(value));
}

function targetRoot(entry: IndexEntry): IndexEntry["target"] {
  return entry.target.kind === "source_evidence" ? sourceEvidenceRootTarget(entry.target) : entry.target;
}

function payloadIdentity(entry: IndexEntry): unknown {
  if (entry.target.kind === "source_evidence") {
    return entry.target.span ?? entry.target.content_digest;
  }
  return entry.target.source_revision;
}

export function indexEntryContentStamp(entry: IndexEntry): string {
  return componentStateStamp(productComponentState(entry));
}

function componentStateStamp(state: ProductComponentState): string {
  return `rev:${state.membership_revision}.${state.proof_revision}.${state.claim_revision}.${state.explanation_revision}.${state.payload_revision}`;
}

function parseComponentStateFromRevision(revision: string): ProductComponentState | undefined {
  const stamp = stripRevisionRatchetPrefix(revision);
  if (!/^rev:[a-f0-9]{32}(?:\.[a-f0-9]{32}){4}$/u.test(stamp)) return undefined;
  const [membership_revision, proof_revision, claim_revision, explanation_revision, payload_revision] =
    stamp.slice("rev:".length).split(".") as [string, string, string, string, string];
  return { membership_revision, proof_revision, claim_revision, explanation_revision, payload_revision,
    membership_present: true };
}

export function reconstructLedgerFromEmittedRevisions(emitted: EmittedRevisions): EmittedProductLedger {
  return Object.fromEntries(Object.entries(emitted).flatMap(([id, revision]) => {
    const state = parseComponentStateFromRevision(revision);
    return state === undefined ? [] : [[id, state]];
  }));
}

export function committedLedgerOf(input: Readonly<{
  readonly delivered_product_states?: EmittedProductLedger;
  readonly prior_continuation?: Continuation | null;
}>, emitted: EmittedRevisions): EmittedProductLedger {
  return input.delivered_product_states ?? committedProductStatesOf(input.prior_continuation)
    ?? reconstructLedgerFromEmittedRevisions(emitted);
}

export function stripRevisionRatchetPrefix(revision: string): string {
  return revision.replace(/^r\d+:/u, "");
}

export function revisionRatchetOrdinal(revision: string | undefined): number {
  const matched = revision === undefined ? null : /^r(\d+):/u.exec(revision);
  return matched === null ? 0 : Number(matched[1]);
}

export function initialRevisionAllocatorState(
  priorEmitted?: EmittedRevisions,
  priorProducts?: EmittedProductLedger,
  minNextOrdinal = 1
): RevisionAllocatorState {
  const active = new Map<string, ActiveEntryRevision>();
  let maxStep = 0;
  if (priorEmitted !== undefined) {
    for (const [id, revision] of Object.entries(priorEmitted)) {
      maxStep = Math.max(maxStep, revisionRatchetOrdinal(revision));
      if (revision.length === 0 || priorProducts?.[id]?.membership_present === false) continue;
      active.set(id, { revision, content_stamp: stripRevisionRatchetPrefix(revision) });
    }
  }
  return {
    next_revision_ordinal: Math.max(1, minNextOrdinal, maxStep + 1),
    active_entries: active
  };
}

export type AllocateProductRevisionsInput = Readonly<{
  readonly prior_state: RevisionAllocatorState;
  readonly prior_products?: EmittedProductLedger;
  readonly members: readonly IndexEntry[];
  readonly updates?: readonly IndexEntry[];
  readonly product_updates?: readonly ProductUpdate[];
}>;

export type AllocateProductRevisionsResult = Readonly<{
  readonly next_state: RevisionAllocatorState;
  readonly emitted_revisions: EmittedRevisions;
  readonly committed_products: EmittedProductLedger;
  readonly product_updates: readonly ProductUpdate[];
}>;

/** Single authoritative revision allocator for both wire `product_updates` and
 * committed `emitted_revisions` / `active_entries`. */
export function allocateProductRevisions(
  input: AllocateProductRevisionsInput
): AllocateProductRevisionsResult {
  let ordinal = Math.max(1, input.prior_state.next_revision_ordinal);
  const active = new Map(input.prior_state.active_entries);
  const products = { ...input.prior_products };
  const updateStates = new Map((input.updates ?? []).map((entry) => [
    sharedProductIdentity(productStateKeyFromIndexEntry(entry)), productComponentState(entry)
  ]));
  const allocate = (id: string, content_stamp: string) => {
    const revision = `r${ordinal}:${content_stamp}`;
    ordinal += 1;
    active.set(id, { revision, content_stamp });
    return revision;
  };

  for (const update of input.product_updates ?? []) {
    if (update.update_kind === "retraction") {
      const id = sharedProductIdentity(update.product);
      active.delete(id);
      const previous = products[id];
      if (previous !== undefined) products[id] = retractedComponentState(previous);
    }
  }

  for (const entry of input.members) {
    const id = sharedProductIdentity(productStateKeyFromIndexEntry(entry));
    const current = productComponentState(entry);
    const stamp = componentStateStamp(current);
    products[id] = current;
    if (active.get(id)?.content_stamp !== stamp) allocate(id, stamp);
  }

  const allocatedUpdates: ProductUpdate[] = [];
  for (const update of input.product_updates ?? []) {
    if (update.update_kind === "retraction") {
      allocatedUpdates.push(update);
      continue;
    }
    const id = sharedProductIdentity(update.product);
    const prev = active.get(id);
    const previous = products[id];
    const current = updateStates.get(id);
    const delivered = current === undefined ? previous
      : previous === undefined ? current : applyComponentUpdate(previous, current, update);
    if (delivered !== undefined) products[id] = delivered;
    const stamp = delivered === undefined ? prev?.content_stamp ?? `cmp:${update.revision}` : componentStateStamp(delivered);
    allocatedUpdates.push({
      ...update,
      revision: allocate(id, stamp),
      ...(prev === undefined ? {} : { previous_revision: prev.revision })
    });
  }

  const emitted_revisions: Record<string, string> = {};
  for (const [id, state] of active) {
    emitted_revisions[id] = state.revision;
  }
  assertCommittedLedgerCapacity(emitted_revisions);
  assertCommittedLedgerCapacity(products);

  return {
    next_state: { next_revision_ordinal: ordinal, active_entries: active },
    emitted_revisions,
    committed_products: products,
    product_updates: allocatedUpdates
  };
}

export function allocateRevisionEntryMap(
  prior: EmittedRevisions,
  entries: readonly IndexEntry[],
  minRatchet = 0
): Record<string, string> {
  const priorState = initialRevisionAllocatorState(prior, undefined, minRatchet + 1);
  return {
    ...allocateProductRevisions({
      prior_state: priorState,
      members: entries
    }).emitted_revisions
  };
}

export function allocateSingleProductUpdate(
  entry: IndexEntry,
  previousRevision: string | undefined,
  minRatchet = 0,
  updateKind?: ProductUpdateKind
): ProductUpdate {
  const id = sharedProductIdentity(productStateKeyFromIndexEntry(entry));
  const active = new Map<string, ActiveEntryRevision>();
  if (previousRevision !== undefined && previousRevision.length > 0) {
    active.set(id, {
      revision: previousRevision,
      content_stamp: stripRevisionRatchetPrefix(previousRevision)
    });
  }
  const priorOrdinal = Math.max(
    1,
    minRatchet + 1,
    revisionRatchetOrdinal(previousRevision) + 1
  );
  const kind: ProductUpdateKind = updateKind ?? (
    previousRevision === undefined || previousRevision.length === 0
      ? "proof"
      : entry.claim !== "unknown"
        ? "claim"
        : entry.explanation_ids.length > 0
          ? "payload"
          : "proof"
  );
  const draft: ProductUpdate = {
    schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
    product: productStateKeyFromIndexEntry(entry),
    update_kind: kind,
    revision: indexEntryContentStamp(entry),
    ...(previousRevision === undefined || previousRevision.length === 0
      ? {}
      : { previous_revision: previousRevision })
  };
  return allocateProductRevisions({
    prior_state: { next_revision_ordinal: priorOrdinal, active_entries: active },
    members: [],
    updates: [entry],
    product_updates: [draft]
  }).product_updates[0]!;
}

export function productComponentState(entry: IndexEntry): ProductComponentState {
  const root = targetRoot(entry);
  return {
    membership_revision: digestOf({
      target: root,
      ...(entry.interpretation_node === undefined ? {} : { interpretation_node: entry.interpretation_node }),
      hypothesis_id: entry.hypothesis_id,
      output_binding: entry.output_binding,
      program_state: entry.program_state,
      time_state: entry.time_state,
      role: entry.role
    }),
    proof_revision: digestOf({
      association_milligrades: entry.association_milligrades,
      role: entry.role,
      target: root,
      ...(entry.interpretation_node === undefined ? {} : { interpretation_node: entry.interpretation_node }),
      ...(entry.guaranteed_milligrades === undefined
        ? {}
        : { guaranteed_milligrades: entry.guaranteed_milligrades })
    }),
    claim_revision: digestOf({
      claim: entry.claim,
      claim_proposition_id: entry.claim_proposition_id,
      claim_proposition: entry.claim_proposition
    }),
    explanation_revision: digestOf(entry.explanation_ids),
    payload_revision: digestOf(payloadIdentity(entry)),
    membership_present: true
  };
}

function retractedComponentState(previous: ProductComponentState): ProductComponentState {
  return { ...previous, membership_present: false };
}

export function retractionUpdatesFor(
  retracted: readonly ProductStateKey[],
  ledger: EmittedProductLedger,
  emitted: EmittedRevisions
): ProductUpdate[] {
  return retracted.flatMap((product) => {
    const id = sharedProductIdentity(product);
    const previous = ledger[id];
    if (previous !== undefined) {
      return productUpdatesBetween(product, previous, retractedComponentState(previous));
    }
    const wireRevision = emitted[id];
    if (wireRevision === undefined || wireRevision.length === 0) return [];
    return [{
      schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
      product,
      update_kind: "retraction",
      revision: wireRevision,
      previous_revision: wireRevision
    }];
  });
}

export function productUpdatesBetween(
  product: ProductStateKey,
  previous: ProductComponentState | undefined,
  current: ProductComponentState | undefined
): ProductUpdate[] {
  if (previous?.membership_present === true && current?.membership_present !== true) {
    return [{
      schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
      product,
      update_kind: "retraction",
      revision: previous.membership_revision,
      previous_revision: previous.membership_revision
    }];
  }
  if (previous === undefined || current === undefined || previous.membership_present !== true) {
    return [];
  }
  const updates: ProductUpdate[] = [];
  for (const [field, kind] of COMPONENT_KINDS) {
    const revision = current[field];
    const previousRevision = previous[field];
    if (revision === previousRevision || typeof revision !== "string" || typeof previousRevision !== "string") {
      continue;
    }
    updates.push({
      schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
      product,
      update_kind: kind,
      revision,
      previous_revision: previousRevision
    });
  }
  return updates;
}

function applyComponentUpdate(
  previous: ProductComponentState,
  current: ProductComponentState,
  update: ProductUpdate
): ProductComponentState {
  const next = { ...previous };
  for (const [field, kind] of COMPONENT_KINDS) {
    if (update.update_kind === kind && update.revision === current[field]
      && update.previous_revision === previous[field]) {
      Object.assign(next, { [field]: current[field] });
    }
  }
  return next;
}

function assertCommittedLedgerCapacity(ledger: Readonly<Record<string, unknown>>): void {
  if (Object.keys(ledger).length > EMITTED_REVISIONS_MAX) {
    throw new CoreError("CONFLICT", "Recall delivery history capacity exhausted; prior delivery state was retained", {
      details: { outcome: "resource_exhausted", resource: "delivery_history", limit: EMITTED_REVISIONS_MAX }
    });
  }
}

export function pagePurposeFor(input: Readonly<{
  readonly member_count: number;
  readonly update_count: number;
}>): PagePurpose {
  if (input.member_count > 0) return "membership";
  if (input.update_count > 0) return "update";
  return "membership";
}

export function bindCommittedDelivery(
  index: InformationIndex,
  revisions: EmittedRevisions,
  products: EmittedProductLedger,
  allocator?: RevisionAllocatorState
): void {
  INDEX_COMMITTED_REVISIONS.set(index, revisions);
  INDEX_COMMITTED_PRODUCTS.set(index, products);
  if (allocator !== undefined) INDEX_COMMITTED_ALLOCATOR.set(index, allocator);
  if (index.continuation !== null) {
    CONTINUATION_PRODUCTS.set(index.continuation, products);
    if (allocator !== undefined) CONTINUATION_ALLOCATOR.set(index.continuation, allocator);
  }
}

export function committedRevisionsOf(index: InformationIndex): EmittedRevisions | undefined {
  return INDEX_COMMITTED_REVISIONS.get(index);
}

export function committedProductStatesOf(
  holder: InformationIndex | Continuation | null | undefined
): EmittedProductLedger | undefined {
  if (holder == null) return undefined;
  if ("entries" in holder) return INDEX_COMMITTED_PRODUCTS.get(holder);
  return CONTINUATION_PRODUCTS.get(holder);
}

export function committedAllocatorOf(
  holder: InformationIndex | Continuation | null | undefined
): RevisionAllocatorState | undefined {
  if (holder == null) return undefined;
  if ("entries" in holder) return INDEX_COMMITTED_ALLOCATOR.get(holder);
  return CONTINUATION_ALLOCATOR.get(holder);
}
