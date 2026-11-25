import {
  CONDITIONAL_FIELD_SCHEMA_VERSION,
  productStateKeyFromIndexEntry,
  reachableMilligradesOf,
  sharedProductIdentity,
  sameSourceEvidenceRoot, sourceSemanticSlotNodeId, sourceSemanticInterpretationIdentity, sourceSemanticContextIdentity,
  type SourceSemanticInterpretation, type SourceSemanticEvaluationContext, type SourceEvidenceTarget, type InterpretationNodeCoordinate,
  type PublishedSourceInterpretationPacket,
  type ClaimState,
  type Continuation,
  type Derivation,
  type FacetMode,
  type FieldSnapshot,
  type FieldValue,
  type IndexEntry,
  type IndexRole,
  type InformationIndex,
  type ProductStateKey,
  type ProductUpdate,
  type QueryInterpretationStatus,
  type QueryView,
  type Proposition,
  type RequestBudget,
  type SupportRecord
} from "@do-soul/alaya-protocol";
import { associativeCapDomainAdmission } from "../query/query-admission.js";
import { capContractId, composeCapContracts, isHardIdentityContractId, normalizeFieldPartitionContract } from "../cap-contract.js";
import { CoreError } from "../../../shared/errors.js";
import { fieldContractSha256 } from "../../../shared/field-hash.js";
import { groundedOutputDerivations, type GroundingProgress } from "../engine/output-derivations.js";
import {
  type FacetVisitIndex,
  type FacetVisitProgress
} from "./facet-visit-accounting.js";
import type { RequestCostLedger } from "../../runtime/request-cost-ledger.js";
import {
  PROJECTION_CURSOR,
  continuationCursorInvalid,
  continuationPolicyMismatch,
  cursorNextRevisionOrdinal,
  emittedRevisionsOf,
  identityDigest,
  missingEmittedIdentities,
  productIdOfEntry,
  sortIndexEntries
} from "../../runtime/index-continuation.js";
import {
  admitIndexBudget,
  completenessForInterpretationStatus,
  composeCompleteness,
  continuationInvalidated,
  invalidatedCompleteness,
  resourceRejectedCompleteness,
  withCapContractConflict,
  type ObserverCoverage
} from "./completeness.js";
import { hasDerivationForest, mixedPayloadGeneration, omittedStructuredPayload } from "./explanation.js";
import { SeedProofIndex } from "./seed-proof-index.js";
import { projectPageExplanations } from "./project-page-explanations.js";
import { acceptingEntries } from "./project-accepting-entries.js";
import {
  allocateProductRevisions,
  allocateSingleProductUpdate,
  bindCommittedDelivery,
  committedAllocatorOf,
  committedProductStatesOf,
  committedRevisionsOf,
  initialRevisionAllocatorState,
  mergeCommittedProductStates,
  pagePurposeFor,
  productComponentState,
  productUpdatesBetween,
  type EmittedProductLedger,
  type RevisionAllocatorState
} from "./product-component-diff.js";
import { orderClosureFromProjection } from "./order-closure.js";
import {
  continuationPrefixUnverified,
  continuationSetMismatch,
  nextContinuation,
  resolvePageOffset,
  usesEmittedSet
} from "./project-accepting-continuation.js";

export {
  outputAttributionHandle,
  selectFeasibleWitnesses,
  witnessAttributionHandle
} from "./explanation.js";
export { indexEntryRevision } from "../../runtime/index-continuation.js";
export {
  evaluateFacetPredicate,
  evaluateSamePathPredicate
} from "./project-accepting-entries.js";
export {
  facetObligationsAccept
} from "./facet-obligation-join.js";

export type AcceptingProjectionInput = Readonly<{
  readonly navigationFor?: (target: import("@do-soul/alaya-protocol").RecallTargetRef) => import("@do-soul/alaya-protocol").RecallNavigationWitness | undefined;
  readonly binding_contexts?: import("../engine/binding-environment.js").BindingContextStore;
  readonly snapshot: FieldSnapshot;
  readonly view: QueryView;
  readonly query_id: string;
  readonly snapshot_id: string;
  readonly result_version: string;
  readonly budget: RequestBudget;
  readonly roles?: Readonly<{ get(id: string): IndexRole | undefined }>;
  readonly claims?: ReadonlyMap<string, ClaimState>;
  readonly support?: readonly SupportRecord[];
  readonly page_offset?: number;
  readonly projection_scan_offset?: number;
  readonly projection_generation?: number;
  readonly delivered_product_ids?: ReadonlySet<string>;
  readonly delivered_entry_revisions?: Readonly<Record<string, string>>;
  readonly delivered_product_states?: EmittedProductLedger;
  readonly revision_allocator?: RevisionAllocatorState;
  readonly ordered_values?: Readonly<{ size: number; at(index: number): FieldValue | undefined }>;
  readonly on_projection_progress?: (offset: number, facet?: FacetVisitProgress) => void;
  readonly projection_facet_offset?: number;
  readonly projection_facet_index?: FacetVisitIndex;
  readonly cost?: RequestCostLedger;
  readonly on_semantic_entries?: (entries: readonly IndexEntry[]) => void;
  /** An owner-issued immutable revision covering the entire supplied forest and support.
   * It must change whenever either input changes. Without one, changed references reset proof progress. */
  readonly explanation_source_revision?: string;
  readonly explanation_progress?: import("./explanation-delivery.js").ExplanationDelivery;
  /** Owner-confirmed retained work before projection can leave only a transient copy shortage. */
  readonly preparation_advanced?: boolean;
  readonly on_explanation_progress?: (
    progress: import("./explanation-delivery.js").ExplanationDelivery | undefined,
    retainedBytes: number,
    work: number,
    admittedBytes?: number
  ) => void;
  readonly expires_at?: string;
  readonly as_of?: string;
  readonly lifetime_now?: string;
  readonly authorized_scopes?: readonly string[] | null;
  readonly prior_continuation?: Continuation | null;
  readonly observer?: ObserverCoverage;
  readonly interpretation_status?: QueryInterpretationStatus;
  readonly selected_interpretation?: PublishedSourceInterpretationPacket;
  readonly selected_semantics?: Readonly<{ source_interpretation: SourceSemanticInterpretation; context: SourceSemanticEvaluationContext;
    source_target: SourceEvidenceTarget; compiled_nodes?: ReadonlyMap<string, InterpretationNodeCoordinate> }>;
  readonly interpretation_id?: string;
  readonly interpretation_clock?: string;
  readonly model_id?: string;
  readonly derivations?: readonly Derivation[];
  readonly derivation_forest?: ReadonlyMap<string, Derivation>;
  readonly output_derivation_roots?: Readonly<{ get(key: string): readonly string[] | undefined }>;
  readonly output_derivations?: Readonly<Record<string, readonly string[]>>;
  readonly transition_derivations?: import("../engine/path-derivation.js").DerivationRootLookup;
  readonly grounding_progress?: GroundingProgress;
  /** Revision of immutable grounding inputs, not of the page-local projection arrays. */
  readonly grounding_input_revision?: string;
  readonly grounding_transitions?: Readonly<{ length: number; at(index: number): FieldSnapshot["retained_transitions"][number] | undefined }>;
  readonly grounding_seeds?: Readonly<{ length: number; at(index: number): FieldSnapshot["seeds"][number] | undefined }>;
  readonly grounding_derivations?: Readonly<{ length: number; at(index: number): Derivation | undefined }>;
  readonly grounding_complete?: boolean;
  readonly remaining_memory_bytes?: number;
  readonly on_grounding_progress?: (progress: GroundingProgress, retainedBytes: number) => void;
  readonly seed_proof_index?: SeedProofIndex;
  readonly on_seed_proof_index?: (progress: SeedProofIndex, retainedBytes: number, work: number) => void;
  readonly claim_propositions?: ReadonlyMap<string, Proposition>;
  readonly on_remaining_reserve?: (remaining: number) => void;
  /** The delivery owner quotes the mandatory ledger; page-local hydration is released before its commit. */
  readonly delivery_retention?: (members: readonly IndexEntry[]) => Readonly<{ required_bytes: number; releasable_bytes: number }>;
  readonly on_atomic_work_block?: (block: Readonly<{
    phase: "grounding" | "facet_index" | "membership" | "refinement" | "proof_index" | "explanation";
    required_work: number; available_work: number;
  }>) => void;
  readonly finalize_payload?: (entries: readonly IndexEntry[], remaining: number) => {
    readonly remaining: number; readonly complete: boolean; readonly retryable?: boolean; readonly remaining_memory_bytes?: number };
  readonly payload_work_per_entry?: number;
  readonly payload_generation?: string;
  readonly relation_facet_modes?: ReadonlyMap<string, FacetMode>;
  readonly expand_payload?: boolean;
  readonly resume_cursors?: Readonly<Record<string, string | null>>;
  readonly support_work_status?: "complete" | "open";
  readonly remaining_reserve?: number;
  readonly resource_work?: "complete" | "open";
  readonly payload_work?: "complete" | "open";
  readonly explanation_materialization_refused?: boolean;
}>;

const REPRESENTATION_POLICY = "construct_index_then_page_then_payload" as const;
const MAX_PAYLOAD_MEMORY_BYTES = 16_384;

type EncodedAcceptingPage = Readonly<{
  readonly projected: ReturnType<typeof acceptingEntries>;
  readonly emitted: ReturnType<typeof emittedRevisionsOf>;
  readonly useEmittedSet: boolean;
  readonly entries: readonly IndexEntry[];
  readonly members: readonly IndexEntry[];
  readonly updates: readonly IndexEntry[];
  readonly remaining: number;
  readonly offset: number;
  readonly productUpdates: readonly ProductUpdate[];
  readonly explanations?: readonly Derivation[];
}>;

function workIsOpen(status: "complete" | "open" | undefined): boolean {
  return status === "open";
}

function finalizationAllowance(input: AcceptingProjectionInput): number {
  return input.remaining_reserve ?? input.budget.finalization_reserve;
}

function availableMemory(input: AcceptingProjectionInput): number {
  return input.remaining_memory_bytes ?? input.budget.memory_bytes;
}

function committedLedgerOf(input: AcceptingProjectionInput): EmittedProductLedger {
  return input.delivered_product_states ?? committedProductStatesOf(input.prior_continuation) ?? {};
}

export function projectAcceptingIndex(input: AcceptingProjectionInput): InformationIndex {
  const representation = representationDecision(input.budget.page_budget);
  if (input.selected_interpretation !== undefined || input.selected_semantics !== undefined) {
    const scoped = admitSelectedInterpretation(input);
    if (scoped === null) return closedIndex(input, representation, resourceRejectedCompleteness());
    input = scoped;
  }
  const interpretationId = resolveInterpretationId(input);
  const epochInput = { ...input, interpretation_id: interpretationId };
  if (continuationInvalidated(epochInput) || continuationCursorInvalid(input)
    || continuationPolicyMismatch(input)) {
    return closedIndex(epochInput, representation, invalidatedCompleteness());
  }
  const admission = input.interpretation_status === undefined
    ? undefined
    : completenessForInterpretationStatus(input.interpretation_status);
  if (admission !== undefined) return closedIndex(epochInput, representation, admission);
  if ((input.view.enumeration_policy ?? "canonical") === "associative") {
    assertAssociativeMilligradeContract(input.snapshot.values, input.view);
  }
  if (admitIndexBudget(input.budget) === "resource_rejected") {
    return closedIndex(epochInput, representation, resourceRejectedCompleteness());
  }
  return pageAcceptingIndex(epochInput, representation);
}

/** A finite source packet defines this computation domain; a hypothesis string alone does not. */
function admitSelectedInterpretation(input: AcceptingProjectionInput): AcceptingProjectionInput | null {
  const semantic = input.selected_semantics;
  const bound = input.selected_interpretation;
  if ((semantic === undefined) === (bound === undefined)) throw new CoreError("VALIDATION", "select exactly one interpretation domain");
  const packetId = semantic?.context.source_interpretation_id ?? bound!.packet_id;
  const hypothesisId = semantic === undefined ? bound!.hypothesis_id : sourceSemanticContextIdentity(semantic.context, fieldContractSha256);
  const target = semantic?.source_target ?? bound!.source_target;
  const ids = semantic === undefined
    ? [...bound!.packet.referents, ...bound!.packet.propositions, ...bound!.packet.operators].map((row) => row.id)
    : [...semantic.source_interpretation.referents, ...semantic.source_interpretation.frames, ...semantic.source_interpretation.operators].map((row) => row.id)
      .concat(semantic.source_interpretation.frames.flatMap((frame, fi) => frame.slots.map((_slot, si) => sourceSemanticSlotNodeId(fi, si))));
  for (const [id, coordinate] of semantic?.compiled_nodes ?? []) {
    if (id !== coordinate.node_id || coordinate.packet_id !== packetId || coordinate.hypothesis_id !== hypothesisId) {
      throw new CoreError("VALIDATION", "compiled coordinate leaves its selected interpretation");
    }
    ids.push(id);
  }
  const count = ids.length;
  const work = count + input.snapshot.seeds.length + input.snapshot.values.length + 2 * input.snapshot.retained_transitions.length + 1;
  const allowance = finalizationAllowance(input);
  if (semantic === undefined ? packetId !== hypothesisId : sourceSemanticInterpretationIdentity(semantic.source_interpretation, fieldContractSha256) !== packetId) {
    throw new CoreError("VALIDATION", "selected interpretation identity mismatch");
  }
  if (work > allowance || count * 128 > availableMemory(input)) return null;
  const nodes = new Set(ids);
  const check = (product: ProductStateKey) => {
    const node = product.interpretation_node;
    if (node === undefined || node.packet_id !== packetId || node.hypothesis_id !== hypothesisId ||
        product.hypothesis_id !== hypothesisId || !nodes.has(node.node_id) || product.target.kind !== "source_evidence" ||
        !sameSourceEvidenceRoot(product.target, target)) {
      throw new CoreError("VALIDATION", "projection leaves its selected interpretation domain");
    }
  };
  for (const seed of input.snapshot.seeds) check(seed.state);
  for (const value of input.snapshot.values) check(value.state);
  for (const transition of input.snapshot.retained_transitions) { check(transition.from); check(transition.to); }
  input.on_remaining_reserve?.(allowance - work);
  return { ...input, remaining_reserve: allowance - work };
}

export function continueAcceptingIndex(
  previous: InformationIndex,
  input: Omit<AcceptingProjectionInput, "query_id" | "snapshot_id" | "result_version" | "prior_continuation">
): InformationIndex {
  const continuation = previous.continuation;
  if (continuation === null) {
    return closedIndex({
      query_id: previous.query_id,
      snapshot_id: previous.snapshot_id,
      result_version: previous.result_version
    }, previous.representation, invalidatedCompleteness());
  }
  const emitted = committedRevisionsOf(previous)
    ?? input.delivered_entry_revisions
    ?? continuation.emitted_revisions
    ?? {};
  const products = committedProductStatesOf(previous)
    ?? committedProductStatesOf(continuation)
    ?? {};
  const allocator = committedAllocatorOf(previous)
    ?? committedAllocatorOf(continuation);
  return projectAcceptingIndex({
    ...input,
    query_id: previous.query_id,
    snapshot_id: previous.snapshot_id,
    result_version: previous.result_version,
    prior_continuation: continuation,
    delivered_entry_revisions: emitted,
    delivered_product_states: { ...products, ...input.delivered_product_states },
    ...(allocator === undefined ? {} : { revision_allocator: allocator }),
    delivered_product_ids: new Set([
      ...input.delivered_product_ids ?? [],
      ...Object.keys(emitted)
    ]),
    interpretation_id: input.interpretation_id ?? continuation.interpretation_id
  });
}

function applyProjectionGrounding(input: AcceptingProjectionInput): AcceptingProjectionInput {
  if (input.transition_derivations === undefined || input.output_derivations !== undefined) {
    return input;
  }
  const allowance = finalizationAllowance(input);
  const deliveryWork = 1 + (input.finalize_payload === undefined ? 0 : input.payload_work_per_entry ?? 1);
  // Preserve one delivery opportunity when grounding can still advance; smaller requests resume after grounding.
  const groundingAllowance = allowance > deliveryWork ? allowance - deliveryWork : allowance;
  const memory = availableMemory(input);
  const payloadMemory = input.finalize_payload === undefined ? 0
    : Math.min(MAX_PAYLOAD_MEMORY_BYTES, Math.floor(memory / 4));
  const groundingInput = { seeds: input.grounding_seeds ?? input.snapshot.seeds,
    transitions: input.grounding_transitions ?? input.snapshot.retained_transitions,
    derivations: input.grounding_derivations ?? input.derivations ?? [],
    transition_derivations: input.transition_derivations ?? {},
    progress: input.grounding_progress, memory_bytes: memory - payloadMemory,
    ...(input.grounding_input_revision === undefined ? {} : { input_revision: input.grounding_input_revision }),
    allowance: groundingAllowance };
  const grounded = input.cost === undefined
    ? groundedOutputDerivations(groundingInput)
    : input.cost.time("solve", () => groundedOutputDerivations(groundingInput));
  // Grounding forest work this page; field max-min is observed separately.
  input.cost?.add("solve", {
    relaxations: grounded.work,
    charged_retained_bytes: grounded.admitted_bytes
  });
  input.on_grounding_progress?.(grounded.progress, grounded.retained_bytes);
  if (!grounded.complete && groundingAllowance < 1) input.on_atomic_work_block?.({
    phase: "grounding", required_work: 1, available_work: groundingAllowance });
  return { ...input, derivations: undefined,
    derivation_forest: grounded.progress.forest.size === 0 ? undefined : grounded.progress.forest,
    ...(input.explanation_source_revision === undefined ? {} : { explanation_source_revision: JSON.stringify([
      input.explanation_source_revision, grounded.progress.input_digest, grounded.progress.completed_work
    ]) }),
    output_derivation_roots: grounded.progress.root_map, grounding_progress: grounded.progress,
    grounding_complete: grounded.complete,
    ...(grounded.work > 0 && input.delivered_product_ids !== undefined ? { projection_scan_offset: 0 } : {}),
    remaining_reserve: allowance - grounded.work,
    remaining_memory_bytes: Math.max(0, memory - grounded.retained_bytes),
    ...(!grounded.complete ? { resource_work: "open" } : {}) };
}

function pageAcceptingIndex(
  input: AcceptingProjectionInput,
  representation: InformationIndex["representation"]
): InformationIndex {
  const policy = input.view.enumeration_policy ?? "canonical";
  const preparationOrigin = { grounding_progress: input.grounding_progress,
    explanation_progress: input.explanation_progress, facet_index: input.projection_facet_index };
  const emitted = emittedRevisionsOf(input);
  const useEmittedSet = usesEmittedSet(input, policy);
  if (useEmittedSet && missingEmittedIdentities(emitted, input.snapshot.values).length > 0) {
    return closedIndex(input, representation, invalidatedCompleteness());
  }
  input = prepareProjectionInput(input);
  // Offset lives with continuation; pass pageEnd so scan/entry does not import it.
  const scanSize = !useEmittedSet && input.ordered_values !== undefined
    ? input.ordered_values.size
    : input.snapshot.values.length;
  const pageEnd = resolvePageOffset(input, scanSize) + input.budget.page_budget;
  const projected = acceptingEntries(input, useEmittedSet ? emitted : undefined, pageEnd);
  const entries = useEmittedSet ? projected.entries : sortIndexEntries(projected.entries, policy);
  const blocked = blockedProjectedContinuation(input, representation, entries, projected, useEmittedSet);
  if (blocked !== undefined) return blocked;
  input.on_projection_progress?.(projected.next, projected.facet);
  if (projected.facet !== undefined) {
    input.cost?.add("index", {
      native_visits: projected.facet.visits,
      cache_hits: projected.facet.cache_hits,
      cache_misses: projected.facet.cache_misses
    });
  }
  const allocated = allocateAcceptingPage(input, projected, entries, emitted, useEmittedSet);
  const finalized = input.finalize_payload?.(allocated.members, projected.remaining);
  if (finalized !== undefined) input = { ...input, payload_work: finalized.complete ? "complete" : "open" };
  const explanation = projectPageExplanations({
    input, members: allocated.members, updates: allocated.updates,
    productUpdates: allocated.productUpdates, retractions: allocated.retractions,
    remaining: allocated.remaining, preparation_origin: preparationOrigin, facet_index: projected.facet?.index,
    available: finalized?.remaining ?? projected.remaining,
    memory: finalized?.remaining_memory_bytes ?? availableMemory(input),
    updatesFor: entry => componentUpdatesFor(entry, emitted, allocated.ledger)
  });
  input = explanation.input;
  if (explanation.terminal !== undefined) {
    input.on_remaining_reserve?.(explanation.available);
    return closedIndex(input, representation, explanation.terminal === "invalid"
      ? invalidatedCompleteness() : resourceRejectedCompleteness());
  }
  if (!useEmittedSet || explanation.members.length > 0) input.on_semantic_entries?.(explanation.members);
  input.on_remaining_reserve?.(explanation.available);
  return encodeAcceptingIndex(input, representation, {
    projected, emitted, useEmittedSet, entries,
    members: explanation.members, updates: explanation.updates,
    remaining: explanation.remaining, offset: allocated.offset,
    productUpdates: explanation.productUpdates, explanations: explanation.explanations
  });
}

function prepareProjectionInput(input: AcceptingProjectionInput): AcceptingProjectionInput {
  return prepareExplanationProgress(prepareSeedProofIndex(applyProjectionGrounding(input)));
}

function prepareSeedProofIndex(input: AcceptingProjectionInput): AcceptingProjectionInput {
  if (input.grounding_complete === false && input.derivation_forest === undefined && (input.derivations?.length ?? 0) > 0) {
    const rows = input.derivations!;
    const previous = input.seed_proof_index;
    const same = previous?.matchesSource(rows, input.explanation_source_revision) === true;
    const owner = same && previous !== undefined ? previous.fork() : new SeedProofIndex(rows, input.explanation_source_revision);
    const released = previous !== undefined && !same ? previous.retainedBytes : 0;
    const allowance = finalizationAllowance(input);
    const memory = availableMemory(input) + released;
    const step = owner.advance(allowance, memory);
    if (!step.complete && allowance < 1) input.on_atomic_work_block?.({
      phase: "proof_index", required_work: 1, available_work: allowance });
    input.cost?.add("index", { budget_work: step.work, charged_retained_bytes: step.bytes });
    input.on_seed_proof_index?.(owner, step.bytes - released, step.work);
    const roots = input.output_derivations;
    return { ...input, derivations: undefined, derivation_forest: owner.forest, seed_proof_index: owner,
      output_derivation_roots: { get: key => roots?.[key] }, remaining_reserve: allowance - step.work,
      remaining_memory_bytes: memory - step.bytes, ...(!step.complete ? { expand_payload: false, resource_work: "open" as const } : {}) };
  }
  return input;
}

function prepareExplanationProgress(input: AcceptingProjectionInput): AcceptingProjectionInput {
  if (input.explanation_progress !== undefined && !input.explanation_progress.matchesSource(
    input.derivation_forest ?? input.derivations, input.support, input.explanation_source_revision)) {
    const released = input.explanation_progress.retainedBytes;
    input.on_explanation_progress?.(undefined, -released, 0);
    input = { ...input, explanation_progress: undefined,
      remaining_memory_bytes: availableMemory(input) + released };
  }
  if (input.explanation_progress !== undefined) {
    // A one-unit continuation must be able to advance its retained proof before
    // the same update is scanned again; otherwise projection can consume every page.
    const allowance = finalizationAllowance(input);
    const memory = availableMemory(input);
    const owner = input.explanation_progress.fork();
    const progress = owner.advance(allowance, memory);
    if (!progress.complete && allowance < 1) input.on_atomic_work_block?.({
      phase: "explanation", required_work: 1, available_work: allowance });
    input.on_explanation_progress?.(owner, progress.bytes, progress.work);
    input = { ...input, explanation_progress: owner, remaining_reserve: allowance - progress.work,
      remaining_memory_bytes: memory - progress.bytes };
  }
  return input;
}

function blockedProjectedContinuation(
  input: AcceptingProjectionInput,
  representation: InformationIndex["representation"],
  entries: readonly IndexEntry[],
  projected: ReturnType<typeof acceptingEntries>,
  useEmittedSet: boolean
): InformationIndex | undefined {
  if (useEmittedSet) return undefined;
  if (continuationPrefixUnverified(input, entries, projected.truncated)) {
    input.on_remaining_reserve?.(projected.remaining);
    return { ...closedIndex(input, representation, indexCompleteness(input, {
      total: entries.length, remaining: 1, omitted_payload: false,
      expand_payload: input.expand_payload !== false, resource_work: "open"
    })),
      continuation: input.prior_continuation ?? null };
  }
  if (continuationSetMismatch(input, entries)) {
    input.on_remaining_reserve?.(projected.remaining);
    return closedIndex(input, representation, invalidatedCompleteness());
  }
  return undefined;
}

function allocateAcceptingPage(
  input: AcceptingProjectionInput,
  projected: ReturnType<typeof acceptingEntries>,
  entries: readonly IndexEntry[],
  emitted: ReturnType<typeof emittedRevisionsOf>,
  useEmittedSet: boolean
): Readonly<{
  readonly offset: number;
  readonly members: readonly IndexEntry[];
  readonly updates: readonly IndexEntry[];
  readonly productUpdates: readonly ProductUpdate[];
  readonly retractions: readonly ProductUpdate[];
  readonly remaining: number;
  readonly ledger: EmittedProductLedger;
}> {
  const offset = useEmittedSet ? 0 : resolvePageOffset(input, entries.length);
  const candidateMembers = useEmittedSet
    ? projected.members
    : entries.slice(offset, offset + input.budget.page_budget);
  const candidates = useEmittedSet ? projected.updates : [];
  const ledger = committedLedgerOf(input);
  const retractions = retractionUpdates(projected.retracted, ledger);
  const pendingUpdates = [...retractions, ...candidates.flatMap((entry) => componentUpdatesFor(entry, emitted, ledger))];
  // Retractions and retained refinements precede new exposure; only selected
  // envelopes spend page width or advance the component ledger.
  const productUpdates = pendingUpdates.slice(0, input.budget.page_budget);
  const members = candidateMembers.slice(0, input.budget.page_budget - productUpdates.length);
  const updates = candidates.filter((entry) => productUpdates.some((update) =>
    sharedProductIdentity(update.product) === productIdOfEntry(entry)));
  const deliveryPending = pendingUpdates.length - productUpdates.length + candidateMembers.length - members.length;
  const remaining = useEmittedSet
    ? Math.max(projected.truncated ? 1 : 0, projected.unemitted - members.length, deliveryPending)
    : Math.max(projected.truncated ? 1 : 0, entries.length - offset - members.length);
  return { offset, members, updates, productUpdates, retractions, remaining, ledger };
}

function encodeAcceptingIndex(
  input: AcceptingProjectionInput,
  representation: InformationIndex["representation"],
  page: EncodedAcceptingPage
): InformationIndex {
  const { projected, emitted, useEmittedSet, entries, members, updates, remaining, offset, productUpdates } = page;
  const mixedPayload = mixedPayloadGeneration(input.snapshot_id, input.payload_generation);
  const expandPayload = input.expand_payload !== false && !mixedPayload;
  const retryableOmission = mixedPayload || input.payload_work === "open"
    || (expandPayload && !hasDerivationForest(input) && omittedStructuredPayload(
      input.support,
      input.derivations,
      input.budget.page_budget
    ));
  const omittedPayload = retryableOmission || input.explanation_materialization_refused === true;
  const resourceOpen = projected.truncated || input.resource_work === "open";
  const assessedCompleteness = indexCompleteness(input, {
    total: members.length + updates.length + Object.keys(emitted).length,
    remaining,
    omitted_payload: omittedPayload,
    expand_payload: expandPayload,
    ...(mixedPayload ? { mixed_generation: true } : {}),
    ...(input.support_work_status === undefined ? {} : { explanation_work: input.support_work_status }),
    ...(resourceOpen ? { resource_work: "open" as const } : {})
  }, projected.has_incomparable_activations);
  const refused = input.explanation_materialization_refused === true;
  const completeness = refused ? { ...assessedCompleteness, payload: "resource_rejected" as const,
    ...(remaining > 0 || resourceOpen ? { logical_index: "resource_rejected" as const,
      transport: "resource_rejected" as const } : {}) } : assessedCompleteness;

  const nextOffset = offset + members.length;
  const scanOffset = projected.truncated || useEmittedSet
      || PROJECTION_CURSOR.test(input.prior_continuation?.cursor ?? "") ? projected.next : undefined;
  const priorProducts = committedLedgerOf(input);
  const committedProducts = mergeCommittedProductStates(priorProducts, members, updates, productUpdates);
  const priorAllocator = input.revision_allocator
    ?? (input.delivered_entry_revisions === undefined ? committedAllocatorOf(input.prior_continuation) : undefined)
    ?? initialRevisionAllocatorState(
      emitted,
      priorProducts,
      cursorNextRevisionOrdinal(input.prior_continuation?.cursor)
    );
  const allocated = allocateProductRevisions({
    prior_state: priorAllocator,
    members,
    updates,
    product_updates: productUpdates
  });
  const committedRevisions = allocated.emitted_revisions;
  const finalProductUpdates = allocated.product_updates;
  const order = orderClosureFromProjection({
    view: input.view,
    query_id: input.query_id,
    snapshot_id: input.snapshot_id,
    interpretation_id: input.interpretation_id,
    observer: input.observer,
    remaining,
    resource_open: resourceOpen,
    pending_semantic_work: omittedPayload || workIsOpen(input.support_work_status)
      || workIsOpen(input.payload_work)
  });
  const index = {
    schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
    query_id: input.query_id,
    snapshot_id: input.snapshot_id,
    result_version: input.result_version,
    entries: members,
    explanations: page.explanations ?? [],
    completeness: completenessWithOrder(completeness, order),
    continuation: refused ? null : nextContinuation({
      ...input,
      projection_facet_offset: projected.facet.scan_offset,
      projection_facet_index: projected.facet.index,
      ...(resourceOpen || retryableOmission ? { resource_work: "open" } : {}),
      delivered_entry_revisions: committedRevisions
    }, remaining, nextOffset, useEmittedSet ? [...members, ...updates] : entries, scanOffset,
      committedRevisions, useEmittedSet, allocated.next_state.next_revision_ordinal),
    representation,
    page_purpose: pagePurposeFor({
      member_count: members.length,
      update_count: finalProductUpdates.length
    }),
    ...(finalProductUpdates.length === 0 ? {} : { product_updates: finalProductUpdates }),
    order_status: order.order_status
  };
  bindCommittedDelivery(index, committedRevisions, committedProducts, allocated.next_state);
  return index;
}

function componentUpdatesFor(
  entry: IndexEntry,
  emitted: Readonly<Record<string, string>>,
  ledger: EmittedProductLedger
): ReturnType<typeof productUpdatesBetween> {
  const id = productIdOfEntry(entry);
  const previous = ledger[id];
  if (previous !== undefined) {
    return productUpdatesBetween(
      productStateKeyFromIndexEntry(entry),
      previous,
      productComponentState(entry)
    );
  }
  return [allocateSingleProductUpdate(entry, emitted[id])];
}

function completenessWithOrder(
  completeness: InformationIndex["completeness"],
  order: ReturnType<typeof orderClosureFromProjection>
): InformationIndex["completeness"] {
  if (order.certificate === undefined) return completeness;
  return {
    ...completeness,
    certificate_id: order.certificate.certificate_id,
    ...(order.order_status === "complete" ? { order_coverage: "complete" as const } : {})
  };
}

function retractionUpdates(
  retracted: readonly ProductStateKey[],
  ledger: EmittedProductLedger
): ReturnType<typeof productUpdatesBetween> {
  return retracted.flatMap((product) => {
    const previous = ledger[sharedProductIdentity(product)];
    if (previous === undefined) return [];
    return productUpdatesBetween(product, previous, { ...previous, membership_present: false });
  });
}

function indexCompleteness(
  input: AcceptingProjectionInput,
  extra: Parameters<typeof composeCompleteness>[0], scannedConflict?: boolean
): ReturnType<typeof composeCompleteness> {
  const residuals = withCapContractConflict(extra.residuals ?? input.observer?.open_regions ?? [],
    (scannedConflict ?? input.snapshot.has_incomparable_activations) === true);
  return composeCompleteness({
    ...extra,
    observer: extra.observer ?? input.observer,
    interpretation_status: extra.interpretation_status ?? input.interpretation_status,
    selected_hypothesis_domain: input.selected_interpretation !== undefined || input.selected_semantics !== undefined,
    query_id: extra.query_id ?? input.query_id,
    residuals,
    result_kind_view: extra.result_kind_view ?? input.view.result_kind_view,
    program_id: extra.program_id ?? input.interpretation_id
  });
}

function assertAssociativeMilligradeContract(values: readonly FieldValue[], view: QueryView): void {
  if (associativeCapDomainAdmission(view) === "incompatible") {
    throw new CoreError(
      "VALIDATION",
      "unsupported-policy: associative requires a shared milligrade cap contract"
    );
  }
  const expected = view.cap_contracts === undefined || view.cap_contracts.length === 0
    ? undefined
    : capContractId(view.cap_contracts[0]!);
  const seen = new Set<string>();
  for (const value of values) {
    if (reachableMilligradesOf(value) === undefined) continue;
    const id = value.cap_contract_id
      ?? (value.activation?.kind === "reachable" ? value.activation.cap_contract_id : undefined);
    seen.add(normalizeFieldPartitionContract(id));
  }
  if (composeCapContracts([...seen]).kind === "incomparable"
    || expected !== undefined && [...seen].some(id => id !== expected && !isHardIdentityContractId(id))) {
    throw new CoreError(
      "VALIDATION",
      "unsupported-policy: associative requires a shared milligrade cap contract"
    );
  }
}

function resolveInterpretationId(input: AcceptingProjectionInput): string | undefined {
  if (input.interpretation_id !== undefined) return input.interpretation_id;
  const clock = input.interpretation_clock;
  const model = input.model_id;
  if (clock !== undefined && model !== undefined) {
    const joined = `${clock}+${model}`;
    return joined.length <= 256 ? joined : identityDigest([clock, model]);
  }
  return clock ?? model;
}

function representationDecision(pageBudget: number): InformationIndex["representation"] {
  return {
    schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
    policy: REPRESENTATION_POLICY,
    page_budget: pageBudget,
    identity_tie_break: "serialization"
  };
}

function closedIndex(
  input: Readonly<{
    readonly query_id: string;
    readonly snapshot_id: string;
    readonly result_version: string;
  }>,
  representation: InformationIndex["representation"],
  completeness: InformationIndex["completeness"]
): InformationIndex {
  return {
    schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
    query_id: input.query_id,
    snapshot_id: input.snapshot_id,
    result_version: input.result_version,
    entries: [],
    completeness,
    continuation: null,
    representation
  };
}
