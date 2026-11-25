import {
  CONDITIONAL_FIELD_SCHEMA_VERSION,
  guaranteedMilligradesOf,
  productStateKeyFromIndexEntry,
  productSubjectId,
  reachableMilligradesOf,
  sharedProductIdentity,
  type FacetMode,
  type FacetVector,
  type FieldValue,
  type IndexEntry,
  type ProductStateKey
} from "@do-soul/alaya-protocol";
import { stableStringify } from "../../../shared/stable-stringify.js";
import { viewIdentityMaterial } from "../query/compile-query-identity.js";
import { claimObligationAccepts } from "./claim-obligation.js";
import {
  facetObligationsAccept,
  queryRequiresFacetMeasurement
} from "./facet-obligation-join.js";
import { productStateNodeId } from "../reference/bind-max-min.js";
import {
  accountFacetPreparation,
  indexedFacetsForCandidate,
  type FacetVisitProgress
} from "./facet-visit-accounting.js";
import {
  PROJECTION_CURSOR,
  cursorNextRevisionOrdinal,
  identityDigest,
  revisionMatchesEntry,
  sortFieldValues,
  type EmittedRevisions
} from "../../runtime/index-continuation.js";
import {
  explanationIdsForEntry,
  mixedPayloadGeneration,
  outputDerivationRootKey
} from "./explanation.js";
import type { AcceptingProjectionInput } from "./project-accepting-index.js";
import {
  productComponentState,
  productUpdatesBetween,
  type EmittedProductLedger
} from "./product-component-diff.js";

export {
  evaluateFacetPredicate,
  evaluateSamePathPredicate
} from "../engine/facet-predicates.js";

function projectionValuesOf(input: AcceptingProjectionInput, useEmittedSet: boolean) {
  const policy = useEmittedSet ? input.view.enumeration_policy ?? "canonical" : "canonical";
  if (input.ordered_values !== undefined && (!useEmittedSet || policy === "native_query")) return input.ordered_values;
  const sorted = sortFieldValues(input.snapshot.values, policy);
  return { size: sorted.length, at: (index: number) => sorted[index] };
}

export function projectionPrefixIdentity(
  input: AcceptingProjectionInput,
  offset: number,
  useEmittedSet: boolean,
  values = projectionValuesOf(input, useEmittedSet)
): string {
  const prefix = [stableStringify(viewIdentityMaterial(input.view))];
  for (let index = 0; index < offset; index += 1) {
    const value = values.at(index);
    if (value === undefined) break;
    const node = productStateNodeId(value.state);
    prefix.push(stableStringify([value, input.roles?.get(node) ?? "associated", input.claims?.get(node) ?? "unknown",
      facetsForCandidate(value, input), facetModeForValue(value, input)]));
  }
  return `projection-${identityDigest(prefix)}`;
}

export function acceptingEntries(
  input: AcceptingProjectionInput,
  emitted: EmittedRevisions | undefined,
  ledger: EmittedProductLedger,
  pageEnd: number
): {
  readonly entries: IndexEntry[];
  readonly members: IndexEntry[];
  readonly updates: IndexEntry[];
  readonly retracted: ProductStateKey[];
  readonly unemitted: number;
  readonly truncated: boolean;
  readonly next: number;
  readonly remaining: number;
  readonly facet: FacetVisitProgress;
  readonly has_incomparable_activations: boolean | undefined;
} {
  const entries: IndexEntry[] = [];
  const members: IndexEntry[] = [];
  const updates: IndexEntry[] = [];
  const retracted: ProductStateKey[] = [];
  let allowance = input.remaining_reserve ?? input.budget.finalization_reserve;
  let truncated = false;
  let groundingDeferred = false;
  const cursorMatch = PROJECTION_CURSOR.exec(input.prior_continuation?.cursor ?? "");
  const cursorOffset = Number(cursorMatch?.[1] ?? 0);
  const hasDeliveryHistory = (emitted !== undefined && Object.keys(emitted).length > 0)
    || Object.keys(ledger).length > 0
    || (input.revision_allocator?.next_revision_ordinal ?? 1) > 1
    || cursorNextRevisionOrdinal(input.prior_continuation?.cursor) > 1;
  let start = hasDeliveryHistory ? 0 : input.projection_scan_offset ?? cursorOffset;
  const values = projectionValuesOf(input, emitted !== undefined);
  const payloadWork = input.finalize_payload === undefined ? 0 : input.payload_work_per_entry ?? 1;
  const pageLimited = input.projection_scan_offset !== undefined || input.delivered_product_ids !== undefined
    || input.delivered_entry_revisions !== undefined || input.grounding_complete === false
    || PROJECTION_CURSOR.test(input.prior_continuation?.cursor ?? "")
    || allowance < values.size * (1 + payloadWork);
  const scanOffset = input.projection_facet_offset ?? Number(cursorMatch?.[4] ?? 0);
  if (input.budget.page_budget === 0) {
    return {
      entries, members, updates, retracted, unemitted: values.size,
      has_incomparable_activations: input.snapshot.has_incomparable_activations ?? (values.size === 0 ? false : undefined),
      truncated: start < values.size, next: start, remaining: allowance,
      facet: accountFacetPreparation(input.snapshot.facets, input.snapshot.seeds, 0,
        input.projection_facet_index, scanOffset).facet
    };
  }
  const prepared = accountFacetPreparation(
    input.snapshot.facets, input.snapshot.seeds, allowance, input.projection_facet_index, scanOffset,
    Math.min(input.budget.page_budget, Math.max(1, values.size))
      * (1 + (input.finalize_payload === undefined ? 0 : input.payload_work_per_entry ?? 1))
  );
  allowance = prepared.remaining;
  let facet = prepared.facet;
  truncated = prepared.truncated;
  const indexed = { ...input, projection_facet_index: prepared.facet.index };
  if (prepared.truncated && allowance <= 0) {
    input.on_atomic_work_block?.({ phase: "facet_index", required_work: 1, available_work: allowance });
    return {
      entries, members, updates, retracted, unemitted: values.size,
      has_incomparable_activations: input.snapshot.has_incomparable_activations,
      truncated: true, next: start, remaining: allowance, facet
    };
  }
  let encounteredConflict = false;
  const targetOffset = input.projection_scan_offset === undefined
    ? cursorOffset
    : Math.min(input.projection_scan_offset, cursorOffset);
  if (hasDeliveryHistory && targetOffset > 0 && cursorOffset > 0 && cursorOffset <= values.size
    && input.prior_continuation?.continuation_id === projectionPrefixIdentity(indexed, cursorOffset, emitted !== undefined, values)) {
    const prefix = settledProjectionPrefix(indexed, values, targetOffset, emitted, ledger);
    start = prefix.end;
    encounteredConflict = prefix.hasIncomparable;
  }
  let next = start;
  ({ next, truncated, groundingDeferred, allowance, facet } = scanAcceptingValues({
    input: indexed, emitted, ledger, pageEnd, pageLimited, values, start, next, truncated,
    groundingDeferred, allowance, facet, entries, members, updates,
    onConflict: () => { encounteredConflict = true; }
  }));
  const unemitted = emitted === undefined
    ? Math.max(0, entries.length)
    : members.length + (truncated ? 1 : 0);
  if (emitted !== undefined && input.budget.page_budget > 0) {
    collectRetractions(emitted, ledger, values, indexed, retracted);
  }
  return {
    entries,
    members: emitted === undefined ? entries : members,
    updates,
    retracted,
    unemitted,
    truncated: truncated || groundingDeferred,
    next,
    remaining: allowance,
    facet,
    has_incomparable_activations: encounteredConflict ? true : input.snapshot.has_incomparable_activations
      ?? ((start === 0 || hasDeliveryHistory) && next === values.size && !truncated ? false : undefined)
  };
}

function settledProjectionPrefix(
  input: AcceptingProjectionInput,
  values: NonNullable<AcceptingProjectionInput["ordered_values"]>,
  offset: number,
  emitted: EmittedRevisions | undefined,
  ledger: EmittedProductLedger
): { end: number; hasIncomparable: boolean } {
  let end = 0;
  let hasIncomparable = false;
  for (; end < offset; end += 1) {
    const value = values.at(end);
    if (value === undefined) break;
    const key = sharedProductIdentity(value.state);
    const prior = emitted?.[key];
    const previousState = ledger[key];
    const delivered = prior !== undefined && previousState?.membership_present !== false;
    const grounded = input.grounding_complete !== false || groundedSeedAccepts(value, input);
    const entry = grounded ? indexEntryForValue(value, input) : null;
    const couldBeEligible = grounded
      ? entry !== null
      : value.accepting && indexEntryForValue(value, input, { holdIncompleteFacets: true }) !== null;
    // The cursor records scans. An earlier row can still be waiting for a delivery slot.
    if (!couldBeEligible) {
      if (delivered) break;
    } else if (!grounded || entry === null || !delivered || !productUnchanged(entry, prior, previousState)) {
      break;
    }
    hasIncomparable ||= value.activation?.kind === "incomparable";
  }
  return { end, hasIncomparable };
}

function scanAcceptingValues(scan: {
  readonly input: AcceptingProjectionInput;
  readonly emitted: EmittedRevisions | undefined;
  readonly ledger: EmittedProductLedger;
  readonly pageEnd: number;
  readonly pageLimited: boolean;
  readonly values: { readonly size: number; at(index: number): FieldValue | undefined };
  start: number;
  next: number;
  truncated: boolean;
  groundingDeferred: boolean;
  allowance: number;
  facet: FacetVisitProgress;
  readonly entries: IndexEntry[];
  readonly members: IndexEntry[];
  readonly updates: IndexEntry[];
  readonly onConflict: () => void;
}): {
  next: number;
  truncated: boolean;
  groundingDeferred: boolean;
  allowance: number;
  facet: FacetVisitProgress;
} {
  const { input, emitted, ledger, pageEnd, pageLimited, values, entries, members, updates } = scan;
  let { next, truncated, groundingDeferred, allowance, facet } = scan;
  for (let index = scan.start; index < values.size; index += 1) {
    const value = values.at(index);
    if (value === undefined) break;
    // Snapshot rows are already materialized; incomparable detection must not
    // bill skipped identities as projection visits.
    if (value.activation?.kind === "incomparable") scan.onConflict();
    const key = sharedProductIdentity(value.state);
    if (emitted !== undefined) {
      const prior = emitted[key];
      const previousState = ledger[key];
      if (prior !== undefined && previousState?.membership_present !== false) {
        const grounded = input.grounding_complete !== false || groundedSeedAccepts(value, input);
        const entry = grounded ? indexEntryForValue(value, input) : null;
        if (entry === null || productUnchanged(entry, prior, previousState)) {
          next += 1;
          continue;
        }
        if (allowance < 1 || updates.length >= input.budget.page_budget) {
          if (allowance < 1) input.on_atomic_work_block?.({ phase: "refinement", required_work: 1, available_work: allowance });
          truncated = true; break;
        }
        allowance -= 1;
        updates.push(entry);
        next += 1;
        continue;
      }
      if (input.delivered_product_ids?.has(key)) {
        next += 1;
        continue;
      }
    } else if (input.delivered_entry_revisions === undefined
      && input.delivered_product_ids?.has(key)) {
      next += 1;
      continue;
    }
    const grounded = input.grounding_complete !== false || groundedSeedAccepts(value, input);
    const entry = grounded ? indexEntryForValue(value, input) : null;
    if (value.accepting && grounded && input.snapshot.facets.length > 0
      && input.projection_facet_index?.complete !== true && !facetsAccept(value, input)) {
      truncated = true;
      break;
    }
    if (entry !== null && revisionMatchesEntry(input.delivered_entry_revisions?.[key], entry)) {
      next += 1; facet = { ...facet, scan_offset: 0 };
      continue;
    }
    const collected = emitted === undefined ? entries.length : members.length;
    const payloadReserve = input.finalize_payload === undefined ? 0
      : (input.payload_work_per_entry ?? 1) * (collected + (value.accepting && grounded ? 1 : 0));
    if (allowance < 1 + payloadReserve) {
      input.on_atomic_work_block?.({ phase: "membership", required_work: 1 +
        (input.finalize_payload === undefined || !value.accepting || !grounded ? 0 : input.payload_work_per_entry ?? 1),
        available_work: allowance });
      truncated = true;
      facet = { ...facet, scan_offset: Math.max(facet.scan_offset, 1) };
      break;
    }
    allowance -= 1;
    if (!grounded) {
      groundingDeferred ||= value.accepting;
      if (value.accepting && input.delivered_product_ids === undefined && emitted === undefined) break;
      next += 1; facet = { ...facet, scan_offset: 0 };
      continue;
    }
    if (entry !== null) {
      entries.push(entry);
      if (emitted !== undefined && members.length < input.budget.page_budget) members.push(entry);
    }
    next += 1; facet = { ...facet, scan_offset: 0 };
    if (emitted !== undefined) {
      if (members.length >= input.budget.page_budget) {
        truncated = truncated || next < values.size;
        break;
      }
      continue;
    }
    if (pageLimited && entries.length >= pageEnd && next < values.size) { truncated = true; break; }
  }
  return { next, truncated, groundingDeferred, allowance, facet };
}

function groundedSeedAccepts(value: FieldValue, input: AcceptingProjectionInput): boolean {
  const key = outputDerivationRootKey(value);
  const seedMatches = (seed: { state: FieldValue["state"]; milligrades: number; cap_contract_id?: string }) =>
    outputDerivationRootKey(seed) === key && seed.milligrades >= (value.milligrades ?? 0);
  if (input.derivation_forest !== undefined) {
    const roots = input.output_derivation_roots?.get(key) ?? [];
    return roots.some(id => {
      const root = input.derivation_forest!.get(id);
      return root?.kind === "leaf" && root.observation_ids.includes(productSubjectId(value.state))
        && (root.association_milligrades ?? 0) >= (value.milligrades ?? 0);
    }) && input.snapshot.seeds.some(seedMatches);
  }
  const roots = new Set(input.output_derivations?.[key] ?? []);
  return input.derivations?.some((root) => roots.has(root.derivation_id) && root.kind === "leaf"
      && root.observation_ids.includes(productSubjectId(value.state))
      && (root.association_milligrades ?? 0) >= (value.milligrades ?? 0)) === true
    && input.snapshot.seeds.some(seedMatches);
}

function productUnchanged(
  entry: IndexEntry,
  prior: string,
  previous: EmittedProductLedger[string] | undefined
): boolean {
  if (previous === undefined) return revisionMatchesEntry(prior, entry);
  return productUpdatesBetween(
    productStateKeyFromIndexEntry(entry),
    previous,
    productComponentState(entry)
  ).length === 0;
}

function collectRetractions(
  emitted: EmittedRevisions,
  ledger: EmittedProductLedger,
  values: Readonly<{ size: number; at(index: number): FieldValue | undefined }>,
  input: AcceptingProjectionInput,
  retracted: ProductStateKey[]
): void {
  for (let index = 0; index < values.size; index += 1) {
    const value = values.at(index);
    if (value === undefined) continue;
    const key = sharedProductIdentity(value.state);
    if (emitted[key] === undefined || ledger[key]?.membership_present === false) continue;
    if (indexEntryForValue(value, input) === null
      && indexEntryForValue(value, input, { holdIncompleteFacets: true }) === null) {
      retracted.push(value.state);
    }
  }
}

export function indexEntryForValue(
  value: FieldValue,
  input: AcceptingProjectionInput,
  options?: Readonly<{ readonly holdIncompleteFacets?: boolean }>
): IndexEntry | null {
  if (!value.accepting) return null;
  const milligrades = reachableMilligradesOf(value);
  if (milligrades === undefined) return null;
  if (!facetsAccept(value, input, options?.holdIncompleteFacets === true)) return null;
  const kindView = input.view.result_kind_view ?? "mixed";
  if (kindView === "memory_only" && value.state.target.kind !== "memory_entry") return null;
  if (kindView === "source_only" && value.state.target.kind !== "source_evidence") return null;
  const key = productStateNodeId(value.state);
  const role = input.roles?.get(key) ?? "associated";
  if (role === "routing_only" && !input.view.include_routing_only) return null;
  if (!input.view.requested_roles.includes(role)) return null;
  const mixedPayload = mixedPayloadGeneration(input.snapshot_id, input.payload_generation);
  const expandPayload = input.expand_payload !== false && !mixedPayload;
  const claim = input.claims?.get(key) ?? "unknown";
  if (!claimObligationAccepts(value, input.view, claim, input.binding_contexts)) return null;
  const proposition = input.claim_propositions?.get(key);
  const guaranteed = guaranteedMilligradesOf(value);
  return {
    schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
    target: value.state.target,
    ...(value.state.interpretation_node === undefined ? {} : { interpretation_node: value.state.interpretation_node }),
    ...(value.state.target.kind === "memory_entry" ? { object_id: value.state.target.object_id } : {}),
    hypothesis_id: value.state.hypothesis_id,
    output_binding: value.state.binding_context,
    program_state: value.state.program_state,
    time_state: value.state.time_state,
    role,
    ...(input.navigationFor?.(value.state.target) === undefined ? {} : { navigation: input.navigationFor!(value.state.target) }),
    association_milligrades: milligrades,
    ...(guaranteed === undefined ? {} : { guaranteed_milligrades: guaranteed }),
    claim,
    ...(proposition === undefined ? {} : {
      claim_proposition_id: proposition.proposition_id,
      claim_proposition: proposition
    }),
    explanation_ids: explanationIdsForEntry({
      value,
      support: input.support,
      derivations: input.derivations,
      derivation_forest: input.derivation_forest,
      output_derivation_roots: input.output_derivation_roots,
      output_derivations: input.output_derivations,
      page_budget: input.budget.page_budget,
      expand_payload: expandPayload
    })
  };
}

function facetsAccept(
  value: FieldValue,
  input: AcceptingProjectionInput,
  holdIncompleteFacets = false
): boolean {
  if (!queryRequiresFacetMeasurement(input.view.facet_obligations)) return true;
  if (input.snapshot.facets.length === 0) return false;
  if (input.projection_facet_index?.complete !== true) return holdIncompleteFacets;
  const vectors = facetsForCandidate(value, input);
  if (vectors.length === 0) return false;
  return facetObligationsAccept(
    input.view.facet_obligations,
    vectors,
    facetModeForValue(value, input)
  );
}

function facetsForCandidate(
  value: FieldValue,
  input: AcceptingProjectionInput
): readonly FacetVector[] {
  if (input.snapshot.facets.length === 0 || input.projection_facet_index === undefined) return [];
  return indexedFacetsForCandidate(value, input.projection_facet_index, input.snapshot.facets);
}

function facetModeForValue(value: FieldValue, input: AcceptingProjectionInput): FacetMode {
  for (const transition of input.snapshot.retained_transitions) {
    if (productStateNodeId(transition.to) !== productStateNodeId(value.state)) continue;
    const override = input.relation_facet_modes?.get(transition.relation_kind);
    if (override !== undefined) return override;
  }
  return input.view.facet_mode;
}
