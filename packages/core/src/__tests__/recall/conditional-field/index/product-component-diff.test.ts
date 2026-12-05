import { describe, expect, it } from "vitest";
import {
  CONDITIONAL_FIELD_SCHEMA_VERSION,
  InformationIndexSchema,
  memoryProductStateKey,
  productStateKeyFromIndexEntry,
  sharedProductIdentity,
  sourceRecallTarget,
  type FieldSnapshot,
  type FieldValue,
  type IndexEntry,
  type RequestBudget
} from "@do-soul/alaya-protocol";
import {
  continueAcceptingIndex,
  projectAcceptingIndex,
  type AcceptingProjectionInput
} from "../../../../recall/conditional-field/index/project-accepting-index.js";
import { createConditionalField } from "../../../../recall/conditional-field/engine/field-engine.js";
import {
  allocateProductRevisions,
  bindCommittedDelivery,
  committedAllocatorOf,
  committedProductStatesOf,
  committedRevisionsOf,
  indexEntryContentStamp,
  initialRevisionAllocatorState,
  productComponentState,
  productUpdatesBetween
} from "../../../../recall/conditional-field/index/product-component-diff.js";
import {
  mergeCommittedRevisions,
  productUpdateFor,
  resumeIndexProjection,
  retainCommittedRevisions,
  revisionRatchetStep,
  sealIssuedContinuation
} from "../../../../recall/runtime/index-continuation.js";
import { capContractId } from "../../../../recall/conditional-field/cap-contract.js";
import { defaultView, identityAssociationCap, indexRoleMap, productIndexKey } from "../reference/deployment.fixture.js";

const SNAPSHOT_ID = `sha256:${"c".repeat(64)}`;
const DIGEST = `sha256:${"a".repeat(64)}`;
const QUERY_ID = "failed-deployment";
const EXPIRES_AT = "2099-01-01T00:00:00.000Z";

describe("product component diffs", () => {
  it.each([
    { reserve: 1, available: 0, cursor: "p1g0e1d0v2" },
    { reserve: 1, available: 1, cursor: "p2g0d0v2" },
    { reserve: 2, available: 2, cursor: "p2g0d0v2" }
  ])("resumes after a JSON retraction from $cursor with reserve $reserve", ({ reserve, available, cursor }) => {
    const a = fieldValue("a", 600);
    const b = fieldValue("b", 900);
    const original = inputOf({ snapshot: snapshotOf([a, b]),
      budget: budget({ page_budget: 1, finalization_reserve: reserve }), expires_at: EXPIRES_AT,
      observer: { outcome: { schema_version: 1, status: "exhausted" } } });
    const first = projectAcceptingIndex(original);
    const idA = sharedProductIdentity(a.state);
    const idB = sharedProductIdentity(b.state);
    expect(first.entries.map((row) => row.object_id)).toEqual(["a"]);
    expect(revisionRatchetStep(first.continuation?.emitted_revisions?.[idA])).toBe(1);

    const changed = { ...original, snapshot: snapshotOf([{ ...a, accepting: false }, b]) };
    const withdrawn = projectAcceptingIndex({ ...changed, remaining_reserve: available,
      prior_continuation: jsonContinuation(first) });
    expect(withdrawn.entries).toEqual([]);
    expect(withdrawn.product_updates?.map((update) => update.update_kind)).toEqual(["retraction"]);
    expect(withdrawn.continuation?.cursor).toBe(cursor);

    const last = projectAcceptingIndex({ ...changed, prior_continuation: jsonContinuation(withdrawn) });
    expect(last.entries.map((row) => row.object_id)).toEqual(["b"]);
    expect(last.product_updates ?? []).toEqual([]);
    expect(revisionRatchetStep(committedRevisionsOf(last)?.[idB])).toBe(2);
    expect(last.continuation).toBeNull();

    const returned = projectAcceptingIndex({ ...original, prior_continuation: jsonContinuation(withdrawn) });
    expect(returned.entries.map((row) => row.object_id)).toEqual(["a"]);
    expect(revisionRatchetStep(committedRevisionsOf(returned)?.[idA])).toBe(2);
  });

  it("delivers the next member after retracting an accepting row excluded by the view", () => {
    const a = fieldValue("a", 600);
    const b = fieldValue("b", 900);
    const input = inputOf({
      snapshot: snapshotOf([a, b]),
      budget: budget({ page_budget: 1, finalization_reserve: 1 }),
      expires_at: EXPIRES_AT,
      observer: { outcome: { schema_version: 1, status: "exhausted" } }
    });
    const first = projectAcceptingIndex(input);
    expect(first.entries.map((row) => row.object_id)).toEqual(["a"]);

    const changed = { ...input, roles: indexRoleMap([["a", "routing_only"]]) };
    const withdrawn = projectAcceptingIndex({ ...changed, prior_continuation: jsonContinuation(first) });
    expect(withdrawn.entries).toEqual([]);
    expect(withdrawn.product_updates?.map((update) => update.update_kind)).toEqual(["retraction"]);

    const last = projectAcceptingIndex({ ...changed, prior_continuation: jsonContinuation(withdrawn) });
    expect(last.entries.map((row) => row.object_id)).toEqual(["b"]);
    expect(last.product_updates ?? []).toEqual([]);
    expect(revisionRatchetStep(committedRevisionsOf(last)?.[sharedProductIdentity(b.state)])).toBe(2);
    expect(last.continuation).toBeNull();
  });

  it("recovers the settled prefix when the caller returns the reported scan offset", () => {
    const a = fieldValue("a", 600);
    const b = fieldValue("b", 900);
    let offset = 0;
    const input = inputOf({
      snapshot: snapshotOf([a, b]),
      budget: budget({ page_budget: 1, finalization_reserve: 1 }),
      expires_at: EXPIRES_AT,
      observer: { outcome: { schema_version: 1, status: "exhausted" } },
      on_projection_progress: (next) => { offset = next; }
    });
    const first = projectAcceptingIndex({ ...input, projection_scan_offset: offset });
    expect(first.entries.map((row) => row.object_id)).toEqual(["a"]);
    expect(offset).toBe(1);

    const changed = { ...input, snapshot: snapshotOf([{ ...a, accepting: false }, b]) };
    const withdrawn = projectAcceptingIndex({
      ...changed, prior_continuation: jsonContinuation(first), projection_scan_offset: offset
    });
    expect(withdrawn.entries).toEqual([]);
    expect(withdrawn.product_updates?.map((update) => update.update_kind)).toEqual(["retraction"]);
    expect(offset).toBe(2);

    const continuation = jsonContinuation(withdrawn);
    const last = projectAcceptingIndex({
      ...changed, prior_continuation: continuation, projection_scan_offset: offset
    });
    expect(last.entries.map((row) => row.object_id)).toEqual(["b"]);
    expect(last.product_updates ?? []).toEqual([]);
    expect(revisionRatchetStep(committedRevisionsOf(last)?.[sharedProductIdentity(b.state)])).toBe(2);
    expect(offset).toBe(2);
    expect(last.continuation).toBeNull();

    const rescanned = projectAcceptingIndex({
      ...changed, prior_continuation: continuation, projection_scan_offset: 0
    });
    expect(rescanned.entries).toEqual([]);
    expect(offset).toBe(1);
  });

  it.each([1, 2])("chains only delivered component revisions at JSON page width %i", (width) => {
    const a = fieldValue("a", 600);
    const id = sharedProductIdentity(a.state);
    const original = inputOf({ snapshot: snapshotOf([a]), budget: budget({ page_budget: width }), expires_at: EXPIRES_AT });
    const first = projectAcceptingIndex(original);
    const changed = { ...original, snapshot: snapshotOf([fieldValue("a", 950)]),
      claims: new Map([[productIndexKey("a"), "supported" as const]]) };
    const second = projectAcceptingIndex({ ...changed, prior_continuation: jsonContinuation(first) });
    expect(second.product_updates?.map((update) => update.update_kind)).toEqual(width === 1 ? ["proof"] : ["proof", "claim"]);
    const proof = second.product_updates![0]!;
    expect(proof.previous_revision).toBe(first.continuation?.emitted_revisions?.[id]);
    expect(proof.revision).toBe(`r2:${indexEntryContentStamp({ ...first.entries[0]!, association_milligrades: 950 })}`);

    const last = width === 1
      ? projectAcceptingIndex({ ...changed, prior_continuation: jsonContinuation(second) })
      : second;
    const claim = last.product_updates?.at(-1);
    expect(claim?.update_kind).toBe("claim");
    expect(claim?.previous_revision).toBe(proof.revision);
    expect(claim?.revision).toBe(`r3:${indexEntryContentStamp({ ...first.entries[0]!, association_milligrades: 950, claim: "supported" })}`);
    expect(last.continuation?.emitted_revisions?.[id]).toBe(claim?.revision);

    const closed = projectAcceptingIndex({ ...changed, prior_continuation: jsonContinuation(last),
      observer: { outcome: { schema_version: 1, status: "exhausted" } } });
    expect(closed.entries).toEqual([]);
    expect(closed.product_updates ?? []).toEqual([]);
    expect(closed.continuation).toBeNull();
  });

  it("refuses a 4097th delivery identity without evicting the oldest revision or product state", () => {
    const rows = Array.from({ length: 4096 }, (_, index) => entry(`member-${index}`));
    const { emitted_revisions: revisions, committed_products: products, next_state } = allocateProductRevisions({
      prior_state: initialRevisionAllocatorState(), members: rows
    });
    const first = productStateKeyFromIndexEntry(rows[0]!);
    const oldest = sharedProductIdentity(first);
    const extra = entry("overflow");
    expect(() => mergeCommittedRevisions(revisions, [extra])).toThrow(/capacity exhausted/u);
    expect(() => allocateProductRevisions({ prior_state: next_state, prior_products: products, members: [extra],
      product_updates: productUpdatesBetween(first, products[oldest], undefined) })).toThrow(/capacity exhausted/u);
    expect(Object.keys(revisions)).toHaveLength(4096);
    expect(Object.keys(products)).toHaveLength(4096);
    expect(revisions[oldest]).toBeDefined();
    expect(products[oldest]).toEqual(productComponentState(rows[0]!));
    expect(mergeCommittedRevisions(revisions, [rows[0]!])).toEqual(revisions);
    expect(productUpdatesBetween(productStateKeyFromIndexEntry(rows[0]!), products[oldest],
      productComponentState(entry("member-0", { claim: "supported" })))).toHaveLength(1);
  });
  it("emits unknown→supported, explanation-only, proof-only, payload-only, and multi-component rows", () => {
    const base = entry("a");
    const supported = entry("a", { claim: "supported" });
    const explained = entry("a", { explanation_ids: ["exp-1"] });
    const stronger = entry("a", { association_milligrades: 950 });
    const payload = entry("src", {
      target: {
        kind: "source_evidence",
        workspace_id: "ws",
        root_kind: "source_record",
        root_id: "src",
        source_version: "rev",
        content_digest: DIGEST,
        evidence_object_id: null,
        span: {
          content_start: 0,
          content_end: 8,
          retained_extent: "excerpt",
          content_complete: false,
          original_complete: false
        }
      },
      object_id: undefined
    });
    const payloadNext = {
      ...payload,
      target: sourceRecallTarget({
        workspace_id: "ws",
        root_kind: "source_record",
        root_id: "src",
        source_version: "rev",
        content_digest: DIGEST,
        evidence_object_id: null,
        span: {
          content_start: 8,
          content_end: 16,
          retained_extent: "excerpt",
          content_complete: false,
          original_complete: false
        }
      })
    };
    const claimAndProof = entry("a", { claim: "supported", association_milligrades: 950 });

    expect(kinds(base, supported)).toEqual(["claim"]);
    expect(kinds(base, entry("a", { claim: "unknown" }))).toEqual([]);
    expect(kinds(supported, entry("a", { claim: "unknown" }))).toEqual(["claim"]);
    expect(kinds(supported, entry("a", { claim: "refuted" }))).toEqual(["claim"]);
    expect(kinds(base, explained)).toEqual(["payload"]);
    expect(kinds(base, stronger)).toEqual(["proof"]);
    expect(kinds(base, entry("a"))).toEqual([]);
    expect(kinds(base, entry("a", { guaranteed_milligrades: 700 }))).toEqual(["proof"]);
    expect(kinds(
      entry("a", { guaranteed_milligrades: 700 }),
      entry("a", { guaranteed_milligrades: 800 })
    )).toEqual(["proof"]);
    expect(kinds(payload, payloadNext)).toEqual(["payload"]);
    expect(kinds(base, claimAndProof).sort()).toEqual(["claim", "proof"]);
  });

  it("records membership present→absent as retraction and keeps other members", () => {
    const a = fieldValue("a", 600);
    const b = fieldValue("b", 900);
    const first = projectAcceptingIndex(inputOf({
      snapshot: snapshotOf([a, b]),
      budget: budget({ page_budget: 1 }),
      expires_at: EXPIRES_AT
    }));
    expect(first.page_purpose).toBe("membership");
    const withdrawn = continueAcceptingIndex(first, inputOf({
      snapshot: snapshotOf([{ ...a, accepting: false }, b]),
      budget: budget({ page_budget: 1 }),
      expires_at: EXPIRES_AT
    }));
    expect(withdrawn.entries).toEqual([]);
    expect(withdrawn.page_purpose).toBe("update");
    const later = continueAcceptingIndex(withdrawn, inputOf({ snapshot: snapshotOf([{ ...a, accepting: false }, b]),
      budget: budget({ page_budget: 1 }), expires_at: EXPIRES_AT }));
    expect(later.entries.map((entry) => entry.object_id)).toEqual(["b"]);
    expect(later.product_updates ?? []).toEqual([]);
    expect(withdrawn.product_updates?.map((update) => update.update_kind)).toEqual(["retraction"]);
    expect(withdrawn.product_updates?.[0]?.product)
      .toEqual(productStateKeyFromIndexEntry(first.entries[0]!));
  });

  it("shares width zero and one across pending retractions, components and new members", () => {
    const original = [fieldValue("a", 600), fieldValue("b", 600), fieldValue("c", 600), fieldValue("d", 600)];
    const first = projectAcceptingIndex(inputOf({ snapshot: snapshotOf(original), budget: budget({ page_budget: 3 }),
      expires_at: EXPIRES_AT }));
    expect(first.entries.map((entry) => entry.object_id)).toEqual(["a", "b", "c"]);
    const changed = { snapshot: snapshotOf([{ ...original[0]!, accepting: false }, { ...original[1]!, accepting: false },
      fieldValue("c", 950), original[3]!]), claims: new Map([[productIndexKey("c"), "supported" as const]]),
      expires_at: EXPIRES_AT };
    const zero = continueAcceptingIndex(first, inputOf({ ...changed, budget: budget({ page_budget: 0 }) }));
    expect(zero.entries).toEqual([]);
    expect(zero.product_updates ?? []).toEqual([]);
    expect(committedProductStatesOf(zero)).toEqual(committedProductStatesOf(first));
    let prior = zero;
    const updates: string[] = [];
    const members: string[] = [];
    for (let count = 0; count < 6 && prior.continuation !== null; count += 1) {
      const next = continueAcceptingIndex(prior, inputOf({ ...changed, budget: budget({ page_budget: 1 }) }));
      expect(next.entries.length + (next.product_updates?.length ?? 0)).toBeLessThanOrEqual(1);
      const repeated = continueAcceptingIndex(prior, inputOf({ ...changed, budget: budget({ page_budget: 1 }) }));
      expect(repeated.entries).toEqual(next.entries);
      expect(repeated.product_updates).toEqual(next.product_updates);
      updates.push(...(next.product_updates ?? []).map((update) => update.update_kind));
      members.push(...next.entries.map((entry) => entry.object_id!));
      prior = next;
    }
    expect(updates).toEqual(["retraction", "retraction", "proof", "claim"]);
    expect(members).toEqual(["d"]);
    const final = committedProductStatesOf(prior)!;
    const id = (value: FieldValue) => sharedProductIdentity(value.state);
    expect(final[id(original[0]!)]?.membership_present).toBe(false);
    expect(final[id(original[1]!)]?.membership_present).toBe(false);
    expect(final[id(original[2]!)]).toEqual(productComponentState({ ...first.entries[2]!,
      claim: "supported", association_milligrades: 950 }));
  });

  it("retains every changed product after observation exhausts and closes after the final update", () => {
    const first = projectAcceptingIndex(inputOf({ snapshot: snapshotOf([fieldValue("a", 600), fieldValue("b", 600)]),
      budget: budget({ page_budget: 2 }), expires_at: EXPIRES_AT,
      view: { ...defaultView(), result_kind_view: "memory_only" } }));
    const changed = inputOf({ snapshot: snapshotOf([fieldValue("a", 950), fieldValue("b", 950)]),
      budget: budget({ page_budget: 1 }), expires_at: EXPIRES_AT,
      view: { ...defaultView(), result_kind_view: "memory_only" },
      observer: { outcome: { schema_version: 1, status: "exhausted" }, open_regions: [
        { schema_version: 1, region_id: "seed", kind: "seed", status: "exhausted", coverage_role: "required" },
        { schema_version: 1, region_id: "adjacency", kind: "adjacency", status: "exhausted", coverage_role: "required" }
      ] } });
    const second = continueAcceptingIndex(first, changed);
    expect(second.product_updates?.map((update) => update.product.target)).toEqual([first.entries[0]!.target]);
    expect(second.entries).toEqual([]);
    expect(second.continuation).not.toBeNull();
    expect(second.completeness.transport).toBe("partial");
    const last = continueAcceptingIndex(second, changed);
    expect(last.product_updates?.map((update) => update.product.target)).toEqual([first.entries[1]!.target]);
    expect(last.entries).toEqual([]);
    expect(last.completeness.transport).toBe("complete");
    expect(last.continuation).toBeNull();
  });

  it("does not hide a second component change behind kind priority", () => {
    const a = fieldValue("a", 600);
    const first = projectAcceptingIndex(inputOf({
      snapshot: snapshotOf([a]),
      budget: budget({ page_budget: 1 }),
      expires_at: EXPIRES_AT
    }));
    const risen = continueAcceptingIndex(first, inputOf({
      snapshot: snapshotOf([fieldValue("a", 950)]),
      claims: new Map([[productIndexKey("a"), "supported"]]),
      budget: budget({ page_budget: 1 }),
      expires_at: EXPIRES_AT
    }));
    expect(risen.page_purpose).toBe("update");
    expect(risen.product_updates?.map((update) => update.update_kind)).toEqual(["proof"]);
    const later = continueAcceptingIndex(risen, inputOf({ snapshot: snapshotOf([fieldValue("a", 950)]),
      claims: new Map([[productIndexKey("a"), "supported"]]), budget: budget({ page_budget: 1 }), expires_at: EXPIRES_AT }));
    expect(later.product_updates?.map((update) => update.update_kind)).toEqual(["claim"]);
    expect(later.entries).toEqual([]);
  });

  it("keeps claim+proof updates after parse and a sealed continuation echo", () => {
    const a = fieldValue("a", 600);
    const first = projectAcceptingIndex(inputOf({
      snapshot: snapshotOf([a]),
      budget: budget({ page_budget: 1 }),
      expires_at: EXPIRES_AT
    }));
    const parsed = InformationIndexSchema.parse(first);
    expect(committedProductStatesOf(parsed)).toBeUndefined();
    const retained = retainFromProjected(first);
    const sealed = sealIssuedContinuation(parsed.continuation!);
    const echoed = JSON.parse(JSON.stringify(sealed)) as typeof sealed;
    const second = projectAcceptingIndex(inputOf({
      snapshot: snapshotOf([fieldValue("a", 950)]),
      claims: new Map([[productIndexKey("a"), "supported"]]),
      budget: budget({ page_budget: 1 }),
      expires_at: EXPIRES_AT,
      prior_continuation: echoed,
      delivered_entry_revisions: retained.delivered_entries,
      delivered_product_states: retained.delivered_products
    }));
    expect(second.product_updates?.map((update) => update.update_kind)).toEqual(["proof"]);
    const committed = retainFromProjected(second);
    const third = projectAcceptingIndex(inputOf({ snapshot: snapshotOf([fieldValue("a", 950)]),
      claims: new Map([[productIndexKey("a"), "supported"]]), budget: budget({ page_budget: 1 }), expires_at: EXPIRES_AT,
      prior_continuation: JSON.parse(JSON.stringify(sealIssuedContinuation(second.continuation!))),
      delivered_entry_revisions: committed.delivered_entries, delivered_product_states: committed.delivered_products }));
    expect(third.product_updates?.map((update) => update.update_kind)).toEqual(["claim"]);
  });

  it("keeps the prior membership revision on retraction after parse", () => {
    const a = fieldValue("a", 600);
    const b = fieldValue("b", 900);
    const first = projectAcceptingIndex(inputOf({
      snapshot: snapshotOf([a, b]),
      budget: budget({ page_budget: 1 }),
      expires_at: EXPIRES_AT
    }));
    const membershipRevision = productComponentState(first.entries[0]!).membership_revision;
    const retained = retainFromProjected(first);
    const parsed = InformationIndexSchema.parse(first);
    const echoed = JSON.parse(JSON.stringify(sealIssuedContinuation(parsed.continuation!)));
    const withdrawn = projectAcceptingIndex(inputOf({
      snapshot: snapshotOf([{ ...a, accepting: false }, b]),
      budget: budget({ page_budget: 1 }),
      expires_at: EXPIRES_AT,
      prior_continuation: echoed,
      delivered_entry_revisions: retained.delivered_entries,
      delivered_product_states: retained.delivered_products
    }));
    expect(withdrawn.product_updates?.map((update) => update.update_kind)).toEqual(["retraction"]);
    expect(withdrawn.product_updates?.[0]?.previous_revision).toBe(membershipRevision);
    expect(withdrawn.product_updates?.[0]?.previous_revision).not.toBe("emitted");
  });

  it("does not let client emitted_revisions extras suppress a server-unknown member", () => {
    const a = fieldValue("a", 600);
    const b = fieldValue("b", 900);
    const first = projectAcceptingIndex(inputOf({
      snapshot: snapshotOf([a, b]),
      budget: budget({ page_budget: 1 }),
      expires_at: EXPIRES_AT
    }));
    const forged = {
      ...first,
      continuation: {
        ...first.continuation!,
        emitted_revisions: {
          ...first.continuation?.emitted_revisions,
          [sharedProductIdentity(b.state)]: "forged-revision"
        }
      }
    };
    bindCommittedDelivery(forged, committedRevisionsOf(first)!, committedProductStatesOf(first)!);
    const second = continueAcceptingIndex(forged, inputOf({
      snapshot: snapshotOf([a, b]),
      budget: budget({ page_budget: 1 }),
      expires_at: EXPIRES_AT
    }));
    expect(second.entries.map((entry) => entry.object_id)).toEqual(["b"]);
    expect(second.page_purpose).toBe("membership");
  });

  it("maintains a strictly monotonic one-way revision ratchet across A -> B -> A state reversions", () => {
    const stateA = entry("a", { association_milligrades: 600 });
    const stateB = entry("a", { association_milligrades: 900 });
    const id = sharedProductIdentity(productStateKeyFromIndexEntry(stateA));

    const r1 = mergeCommittedRevisions({}, [stateA]);
    expect(r1[id]).toBe(`r1:${indexEntryContentStamp(stateA)}`);
    expect(revisionRatchetStep(r1[id])).toBe(1);
    expect(mergeCommittedRevisions(r1, [stateA])).toEqual(r1);

    const r2 = mergeCommittedRevisions(r1, [stateB]);
    expect(r2[id]).toBe(`r2:${indexEntryContentStamp(stateB)}`);
    expect(revisionRatchetStep(r2[id])).toBe(2);

    // Reverting to stateA must produce a strictly higher ratchet prefix instead of colliding with r1[id].
    const r3 = mergeCommittedRevisions(r2, [stateA]);
    expect(r3[id]).toBe(`r3:${indexEntryContentStamp(stateA)}`);
    expect(revisionRatchetStep(r3[id])).toBe(3);
    expect(r3[id]).not.toBe(r1[id]);

    const update = productUpdateFor(stateA, r2[id], 2);
    expect(update.revision).toBe(`r3:${indexEntryContentStamp(stateA)}`);
    expect(update.previous_revision).toBe(r2[id]);

    const retained = retainCommittedRevisions({
      revision: "projection-generation:1",
      input_references: [],
      generation: 1,
      revision_ratchet: 1,
      offset: 0,
      delivered_entries: r1
    }, r3, false);
    expect(retained.progress.revision_ratchet).toBeGreaterThanOrEqual(4);
    const engine = createConditionalField({
      interpretation: {
        schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
        query_id: QUERY_ID,
        snapshot_id: SNAPSHOT_ID,
        status: "resolved",
        program: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, kind: "epsilon" },
        view: defaultView(),
        holes: [],
        hypotheses: [],
        interpretation_clock: "2026-09-06T12:00:00.000Z"
      },
      budget: budget()
    });
    expect(resumeIndexProjection({
      ...engine,
      projection_progress: retained.progress
    }, snapshotOf([fieldValue("a", 600)])).revision_ratchet).toBe(retained.progress.revision_ratchet);
  });

  it("allocates identical wire and ledger revisions across multi-item page updates, 600->900->600, and retraction ABA", () => {
    const a600 = fieldValue("a", 600);
    const b600 = fieldValue("b", 600);
    const idA = sharedProductIdentity(a600.state);
    const idB = sharedProductIdentity(b600.state);

    const page1 = projectAcceptingIndex(inputOf({
      snapshot: snapshotOf([a600, b600]),
      budget: budget({ page_budget: 4 }),
      expires_at: EXPIRES_AT
    }));
    expect(committedRevisionsOf(page1)).toEqual({
      [idA]: `r1:${indexEntryContentStamp(page1.entries[0]!)}`,
      [idB]: `r2:${indexEntryContentStamp(page1.entries[1]!)}`
    });
    expect(committedAllocatorOf(page1)?.next_revision_ordinal).toBe(3);

    // Multi-item update on ONE page must emit strictly sequential [r3, r4] on BOTH wire and committed ledger.
    const page2 = continueAcceptingIndex(page1, inputOf({
      snapshot: snapshotOf([fieldValue("a", 900), fieldValue("b", 900)]),
      budget: budget({ page_budget: 4 }),
      expires_at: EXPIRES_AT
    }));
    expect(page2.product_updates).toHaveLength(2);
    expect(revisionRatchetStep(page2.product_updates?.[0]?.revision)).toBe(3);
    expect(revisionRatchetStep(page2.product_updates?.[1]?.revision)).toBe(4);
    expect(committedRevisionsOf(page2)?.[idA]).toBe(page2.product_updates?.[0]?.revision);
    expect(committedRevisionsOf(page2)?.[idB]).toBe(page2.product_updates?.[1]?.revision);
    expect(page2.product_updates?.[0]?.previous_revision).toBe(committedRevisionsOf(page1)?.[idA]);
    expect(page2.product_updates?.[1]?.previous_revision).toBe(committedRevisionsOf(page1)?.[idB]);

    // Reverting A back 900 -> 600 emits r5 (distinct from r1), while unchanged B keeps r4.
    const page3 = continueAcceptingIndex(page2, inputOf({
      snapshot: snapshotOf([a600, fieldValue("b", 900)]),
      budget: budget({ page_budget: 4 }),
      expires_at: EXPIRES_AT
    }));
    expect(page3.product_updates).toHaveLength(1);
    expect(revisionRatchetStep(page3.product_updates?.[0]?.revision)).toBe(5);
    expect(page3.product_updates?.[0]?.revision).toBe(committedRevisionsOf(page3)?.[idA]);
    expect(page3.product_updates?.[0]?.revision).not.toBe(committedRevisionsOf(page1)?.[idA]);
    expect(committedRevisionsOf(page3)?.[idB]).toBe(committedRevisionsOf(page2)?.[idB]);

    // Retraction ABA: add(A) -> retract(A) -> add(A) emits r1 -> (absent) -> r2, never reusing r1.
    const add1 = projectAcceptingIndex(inputOf({
      snapshot: snapshotOf([a600]),
      budget: budget({ page_budget: 2 }),
      expires_at: EXPIRES_AT
    }));
    const rAdd1 = committedRevisionsOf(add1)?.[idA];
    expect(revisionRatchetStep(rAdd1)).toBe(1);

    const retracted = continueAcceptingIndex(add1, inputOf({
      snapshot: snapshotOf([{ ...a600, accepting: false }]),
      budget: budget({ page_budget: 2 }),
      expires_at: EXPIRES_AT
    }));
    expect(retracted.product_updates?.map((u) => u.update_kind)).toEqual(["retraction"]);
    expect(committedRevisionsOf(retracted)?.[idA]).toBeUndefined();
    expect(committedAllocatorOf(retracted)?.active_entries.has(idA)).toBe(false);
    expect(committedAllocatorOf(retracted)?.next_revision_ordinal).toBe(2);

    const readded = continueAcceptingIndex(retracted, inputOf({
      snapshot: snapshotOf([a600]),
      budget: budget({ page_budget: 2 }),
      expires_at: EXPIRES_AT
    }));
    expect(readded.entries.map((e) => e.object_id)).toEqual(["a"]);
    const rAdd2 = committedRevisionsOf(readded)?.[idA];
    expect(revisionRatchetStep(rAdd2)).toBe(2);
    expect(rAdd2).not.toBe(rAdd1);

    // Stateless JSON round-trip of empty retracted continuation preserves both rescan and r2 ratchet!
    const statelessCont = JSON.parse(JSON.stringify(retracted.continuation!)) as NonNullable<typeof retracted.continuation>;
    const statelessDefault = projectAcceptingIndex(inputOf({
      snapshot: snapshotOf([a600]),
      budget: budget({ page_budget: 2 }),
      expires_at: EXPIRES_AT,
      prior_continuation: statelessCont
    }));
    expect(statelessDefault.entries.map((e) => e.object_id)).toEqual(["a"]);
    expect(revisionRatchetStep(committedRevisionsOf(statelessDefault)?.[idA])).toBe(2);
    expect(committedRevisionsOf(statelessDefault)?.[idA]).not.toBe(rAdd1);

    const statelessExplicitZero = projectAcceptingIndex(inputOf({
      snapshot: snapshotOf([a600]),
      budget: budget({ page_budget: 2 }),
      expires_at: EXPIRES_AT,
      prior_continuation: statelessCont,
      projection_scan_offset: 0
    }));
    expect(statelessExplicitZero.entries.map((e) => e.object_id)).toEqual(["a"]);
    expect(revisionRatchetStep(committedRevisionsOf(statelessExplicitZero)?.[idA])).toBe(2);
    expect(committedRevisionsOf(statelessExplicitZero)?.[idA]).not.toBe(rAdd1);

    // Full two-hop stateless JSON chain ([A] -> JSON -> non-accepting A -> JSON -> [A]) across canonical/associative x default/explicit offset 0!
    const assocContract = {
      ...identityAssociationCap(),
      normalization: "l2.dot.v1",
      transfer_id: "policy.cosine.linear.milligrade.v1"
    };
    for (const enumeration_policy of ["canonical", "associative"] as const) {
      for (const explicitOffset of [undefined, 0] as const) {
        const view = {
          ...defaultView(),
          enumeration_policy,
          ...(enumeration_policy === "associative" ? { cap_contracts: [assocContract] } : {})
        };
        const aVal: FieldValue = enumeration_policy === "associative"
          ? { ...a600, cap_contract_id: capContractId(assocContract) }
          : a600;
        const p1 = projectAcceptingIndex(inputOf({
          view,
          snapshot: snapshotOf([aVal]),
          budget: budget({ page_budget: 2 }),
          expires_at: EXPIRES_AT
        }));
        const p1Rev = committedRevisionsOf(p1)?.[idA];
        expect(revisionRatchetStep(p1Rev)).toBe(1);
        const cont1 = JSON.parse(JSON.stringify(p1.continuation!)) as NonNullable<typeof p1.continuation>;

        const p2 = projectAcceptingIndex(inputOf({
          view,
          snapshot: snapshotOf([{ ...aVal, accepting: false }]),
          budget: budget({ page_budget: 2 }),
          expires_at: EXPIRES_AT,
          prior_continuation: cont1,
          ...(explicitOffset === undefined ? {} : { projection_scan_offset: explicitOffset })
        }));
        expect(p2.product_updates?.map((u) => u.update_kind)).toEqual(["retraction"]);
        expect(committedRevisionsOf(p2)?.[idA]).toBeUndefined();
        const cont2 = JSON.parse(JSON.stringify(p2.continuation!)) as NonNullable<typeof p2.continuation>;

        const p3 = projectAcceptingIndex(inputOf({
          view,
          snapshot: snapshotOf([aVal]),
          budget: budget({ page_budget: 2 }),
          expires_at: EXPIRES_AT,
          prior_continuation: cont2,
          ...(explicitOffset === undefined ? {} : { projection_scan_offset: explicitOffset })
        }));
        expect(p3.entries.map((e) => e.object_id)).toEqual(["a"]);
        expect(revisionRatchetStep(committedRevisionsOf(p3)?.[idA])).toBe(2);
        expect(committedRevisionsOf(p3)?.[idA]).not.toBe(p1Rev);
      }
    }
  });

});

function jsonContinuation(index: ReturnType<typeof projectAcceptingIndex>): NonNullable<typeof index.continuation> {
  expect(index.continuation).not.toBeNull();
  return JSON.parse(JSON.stringify(index.continuation)) as NonNullable<typeof index.continuation>;
}

function kinds(previous: IndexEntry, current: IndexEntry): string[] {
  return productUpdatesBetween(
    productStateKeyFromIndexEntry(current),
    productComponentState(previous),
    productComponentState(current)
  ).map((update) => update.update_kind);
}

function entry(objectId: string, extras: Partial<IndexEntry> = {}): IndexEntry {
  const target = extras.target ?? {
    kind: "memory_entry" as const,
    workspace_id: "ws",
    object_id: objectId,
    source_revision: "rev"
  };
  return {
    schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
    target,
    ...(target.kind === "memory_entry" ? { object_id: objectId } : {}),
    hypothesis_id: "h0",
    output_binding: "default",
    role: "associated",
    association_milligrades: 600,
    claim: "unknown",
    explanation_ids: [],
    ...extras
  };
}

function inputOf(overrides: Partial<AcceptingProjectionInput> = {}): AcceptingProjectionInput {
  return {
    snapshot: snapshotOf([]),
    view: defaultView(),
    query_id: QUERY_ID,
    snapshot_id: SNAPSHOT_ID,
    result_version: "v1",
    budget: budget(),
    observer: {
      outcome: { schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION, status: "open" },
      open_regions: [{
        schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
        region_id: "seed",
        kind: "seed",
        status: "open"
      }]
    },
    ...overrides
  };
}

function snapshotOf(values: readonly FieldValue[]): FieldSnapshot {
  return {
    schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
    snapshot_id: SNAPSHOT_ID,
    query_id: QUERY_ID,
    seeds: [],
    values,
    retained_transitions: [],
    facets: []
  };
}

function fieldValue(objectId: string, milligrades: number): FieldValue {
  return {
    schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
    state: memoryProductStateKey({
      workspace_id: "ws",
      object_id: objectId,
      source_revision: "rev",
      program_state: "accepting",
      hypothesis_id: "h0",
      binding_context: "default",
      time_state: "as_of"
    }),
    milligrades,
    accepting: true
  };
}

function retainFromProjected(index: ReturnType<typeof projectAcceptingIndex>): NonNullable<
  ReturnType<typeof retainCommittedRevisions>["progress"]
> {
  const revisions = committedRevisionsOf(index);
  const products = committedProductStatesOf(index);
  if (revisions === undefined || products === undefined) {
    throw new Error("projected index must bind committed product state");
  }
  bindCommittedDelivery(InformationIndexSchema.parse(index), revisions, products);
  return retainCommittedRevisions({
    revision: "projection-generation:1",
    input_references: [],
    generation: 1,
    offset: 0,
    delivered_entries: {}
  }, revisions, true, products).progress;
}

function budget(overrides: Partial<RequestBudget> = {}): RequestBudget {
  return {
    schema_version: CONDITIONAL_FIELD_SCHEMA_VERSION,
    work_units: 10_000,
    memory_bytes: 1_000_000,
    page_budget: 30,
    finalization_reserve: 100,
    min_envelope: 10,
    ...overrides
  };
}
