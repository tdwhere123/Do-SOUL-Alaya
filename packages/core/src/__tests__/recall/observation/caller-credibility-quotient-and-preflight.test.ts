import { describe, expect, it } from "vitest";
import {
  CallerTaskEvidenceRequestSchema,
  SourceSemanticResourceLedger,
  type GroundedEqualityEdge,
  type GroundedObservation,
  type GroundedObservationInput,
  type HostSpanCatalog,
  type SoulRecallPassageResponse
} from "@do-soul/alaya-protocol";
import {
  admitGroundedObservation,
  bindCallerTaskEvidence,
  issueHostSpanCatalog,
  planBridgePreflightWithBudget,
  reduceTaskEvidence,
  requireHostSpan,
  verifyDecodedDeliveryEvidence
} from "../../../index.js";
import { evaluateScopedLatest } from "../../../recall/observation/task-state-reduction.js";
import { catWith, closedCert, contractFor, makeExp } from "./task-selector-fixtures.js";

function mustAdmitObs(
  cat: HostSpanCatalog,
  id: string,
  spanId: string,
  extra: Partial<Omit<GroundedObservationInput, "observation_id" | "root_id" | "source_version" | "content_digest" | "mention_span_id">> = {}
): GroundedObservation {
  const res = admitGroundedObservation(cat, {
    observation_id: id,
    task_revision: "rev-plan",
    root_id: cat.exposure.root_id,
    source_version: cat.exposure.source_version,
    content_digest: cat.exposure.content_digest,
    mention_span_id: spanId,
    subject_match: "true",
    category_match: "true",
    realization_state: "realized_current",
    temporal_reading: { kind: "undated" },
    ...extra
  });
  if (res.status !== "admitted") throw new Error(res.reason);
  return res.observation;
}

describe("caller edge credibility, quotient may-eq closure, holder isolation, scope pins, as_of_iso, and preflight metering", () => {
  it("downgrades caller structural_exact equality edges between untyped observations on the same span", () => {
    const exp = makeExp("same-span-root", "I bought apples and oranges.", undefined, undefined, "ws-span");
    const cat = catWith(exp, ["I bought apples and oranges."]);
    const span = requireHostSpan(cat, "I bought apples and oranges.");
    const obs1 = mustAdmitObs(cat, "obs-apples", span.span_id, { task_revision: "caller-task-1", canonical_key: "apples" });
    const obs2 = mustAdmitObs(cat, "obs-oranges", span.span_id, { task_revision: "caller-task-1", canonical_key: "oranges" });

    const bound = bindCallerTaskEvidence(CallerTaskEvidenceRequestSchema.parse({
      mode: "select",
      contract: { objective: { kind: "exact_count" } },
      observations: [obs1, obs2],
      equality_edges: [{
        edge_id: "eq-same-span",
        left_observation_id: obs1.observation_id,
        right_observation_id: obs2.observation_id,
        supporting_spans: [span],
        epistemic_status: "structural_exact"
      }]
    }));

    expect(bound.equality_edges?.[0]?.epistemic_status).toBe("conditional_hypothesis");
    const reduction = reduceTaskEvidence({
      contract: bound.contract,
      observations: bound.observations,
      equality_edges: bound.equality_edges
    });
    expect(reduction.observed_count_bounds).toMatchObject({ min: 1, max: 2 });
  });

  it("drops quotient witnessed rows when full-membership typed groups collide via conditional_hypothesis", () => {
    const exp = makeExp("quotient-root", "Item A1, Item A2, Item B", undefined, undefined, "ws-quot");
    const cat = catWith(exp, ["Item A1", "Item A2", "Item B"]);
    const obsA1 = mustAdmitObs(cat, "obs-a1", requireHostSpan(cat, "Item A1").span_id, { bindings: { entity: "A" } });
    const obsA2 = mustAdmitObs(cat, "obs-a2", requireHostSpan(cat, "Item A2").span_id, { bindings: { entity: "A" }, subject_match: "unknown" });
    const obsB = mustAdmitObs(cat, "obs-b", requireHostSpan(cat, "Item B").span_id, { bindings: { entity: "B" } });

    const reduction = reduceTaskEvidence({
      contract: { ...contractFor({ kind: "exact_count" }), identity_sort: { kind: "entity" } },
      observations: [obsA1, obsA2, obsB],
      equality_edges: [{
        edge_id: "eq-a2-b",
        left_observation_id: obsA2.observation_id,
        right_observation_id: obsB.observation_id,
        supporting_spans: [obsA2.mention_span, obsB.mention_span],
        epistemic_status: "conditional_hypothesis"
      }]
    });

    expect(reduction.observed_count_bounds).toMatchObject({ min: 1, max: 2 });
    expect(reduction.evidence_synthesis.identity_quotient?.witnessed).toEqual([]);
    expect(reduction.evidence_synthesis.identity_quotient?.witnessed.length ?? 0).toBeLessThanOrEqual(1);
  });

  it("detects transitive extensive sum uncertainty through an unmeasured bridge observation", () => {
    const exp = makeExp("ext-root", "Basket A 2, Bridge B, Basket C 2", undefined, undefined, "ws-ext");
    const cat = catWith(exp, ["Basket A 2", "Bridge B", "Basket C 2"]);
    const obsA = mustAdmitObs(cat, "ext-a", requireHostSpan(cat, "Basket A 2").span_id, { measure: { kind: "extensive", value: 2, unit: "apples" } });
    const obsB = mustAdmitObs(cat, "ext-b", requireHostSpan(cat, "Bridge B").span_id);
    const obsC = mustAdmitObs(cat, "ext-c", requireHostSpan(cat, "Basket C 2").span_id, { measure: { kind: "extensive", value: 2, unit: "apples" } });

    const reduction = reduceTaskEvidence({
      contract: contractFor({ kind: "exact_count" }),
      observations: [obsA, obsB, obsC],
      equality_edges: [
        {
          edge_id: "eq-ab", left_observation_id: obsA.observation_id, right_observation_id: obsB.observation_id,
          supporting_spans: [obsA.mention_span, obsB.mention_span], epistemic_status: "conditional_hypothesis"
        },
        {
          edge_id: "eq-bc", left_observation_id: obsB.observation_id, right_observation_id: obsC.observation_id,
          supporting_spans: [obsB.mention_span, obsC.mention_span], epistemic_status: "conditional_hypothesis"
        }
      ]
    });

    expect(reduction.evidence_synthesis.extensive_sums[0]).toMatchObject({
      unit: "apples", lower_bound: 2, upper_bound: 4, total: null, certified_complete: false
    });
    expect(reduction.evidence_synthesis.numeric_component_sum).toBeNull();
  });

  it("isolates unattached unbound-holder state observations from grounded holders", () => {
    const exp = makeExp("holder-root", "Alice matcha; U matcha; V sencha", undefined, undefined, "ws-holder");
    const cat = issueHostSpanCatalog(exp, { requested_subspans: [{ rel_start: 0, rel_end: exp.end_byte }] });
    const spanId = cat.spans[0]!.span_id;
    const obsState = (id: string, state_value: string, iso: string, bindings: Record<string, string>) =>
      mustAdmitObs(cat, id, spanId, {
        state_value, bindings,
        temporal_reading: { kind: "interval", start_iso: iso, end_iso: iso, time_span_id: spanId }
      });
    const obsAlice = obsState("obs-alice", "matcha", "2024-01-01T00:00:00Z", { holder: "alice", state_key: "tea" });
    const obsU = obsState("obs-u", "matcha", "2024-01-05T00:00:00Z", { state_key: "tea" });
    const obsV = obsState("obs-v", "sencha", "2024-02-01T00:00:00Z", { state_key: "tea" });
    const equalities: GroundedEqualityEdge[] = [{
      edge_id: "eq-alice-u", left_observation_id: obsAlice.observation_id, right_observation_id: obsU.observation_id,
      supporting_spans: [obsAlice.mention_span], epistemic_status: "structural_exact"
    }];
    const contract = { ...contractFor({ kind: "latest" }), subject_requirement: "any" as const };

    const reduction = reduceTaskEvidence({ contract, observations: [obsAlice, obsU, obsV], equality_edges: equalities });
    expect(reduction.evidence_synthesis.latest_active_component?.state_values).toEqual(["matcha"]);
    expect(reduction.evidence_synthesis.intensive_state_resolutions.find((r) => r.state_key === "alice:tea")?.value).toBe("matcha");

    const scopedLatest = evaluateScopedLatest(
      [{ obs: obsAlice, qualification: "true" }, { obs: obsU, qualification: "true" }, { obs: obsV, qualification: "true" }],
      equalities,
      contract
    );
    expect(scopedLatest.stateValue).toBe("matcha");
  });

  it("emits scope_inventory_pins on closed receipts and enforces as_of_iso on exact_count", () => {
    const exp = makeExp("pin-asof-root", "Visit May 2023 and Visit July 2023", undefined, undefined, "ws-asof");
    const cat = catWith(exp, ["Visit May 2023", "Visit July 2023"]);
    const spanMay = requireHostSpan(cat, "Visit May 2023");
    const spanJuly = requireHostSpan(cat, "Visit July 2023");
    const obsMay = mustAdmitObs(cat, "obs-may", spanMay.span_id, {
      realization_state: "realized_historical",
      temporal_reading: { kind: "interval", start_iso: "2023-05-01T00:00:00Z", end_iso: "2023-05-01T23:59:59Z", time_span_id: spanMay.span_id }
    });
    const obsJuly = mustAdmitObs(cat, "obs-july", spanJuly.span_id, {
      realization_state: "realized_historical",
      temporal_reading: { kind: "interval", start_iso: "2023-07-10T00:00:00Z", end_iso: "2023-07-10T23:59:59Z", time_span_id: spanJuly.span_id }
    });

    const contract = {
      ...contractFor({ kind: "exact_count", as_of_iso: "2023-06-01T23:59:59.999Z" }),
      allowed_realization_states: ["realized_current" as const, "realized_historical" as const]
    };
    const asOfReduction = reduceTaskEvidence({ contract, observations: [obsMay, obsJuly] });
    expect(asOfReduction.observed_count_bounds).toMatchObject({ min: 1, max: 1 });
    expect(asOfReduction.evidence_synthesis.disqualified_mentions.map((d) => d.observation_id)).toEqual(["obs-july"]);

    const cert = closedCert("dom-plan", "rev-plan", [exp], [obsMay]);
    const wire: SoulRecallPassageResponse = {
      response_view: "passage", passage_version: 1, passage_kind: "page", delivery_id: "del-scope-pins", total_count: 1,
      items: [{
        kind: "source_passage", label: "R01", payload_available: true,
        source_target: { root_kind: "source_record", root_id: exp.root_id, source_version: exp.source_version, content_digest: exp.content_digest, evidence_object_id: null },
        fragments: [{ start_byte: 0, end_byte: exp.end_byte, text: exp.text }],
        coverage: { covered_intervals: [{ start_byte: 0, end_byte: exp.end_byte }], retained_extent: "body", more_before: false, more_after: false, next_offset: null, original_fidelity: "original_body" }
      }]
    };
    const receipt = verifyDecodedDeliveryEvidence({
      wire, workspace_id: "ws-asof", request_digest: `sha256:${"b".repeat(64)}`, snapshot_id: "snap-asof",
      program_kind: "native_query", selector_mode: "select", candidate_count: 1, selected_roots: [exp.root_id],
      task_evidence: { mode: "select", contract: { ...contract, declared_scope: { domain_id: "dom-plan", scope_kind: "frozen_authorized_subset" } }, observations: [obsMay], scope_certificate: cert },
      stage_timings_ms: { compile_ms: 1, acquire_ms: 1, observe_ms: 1, select_ms: 1, encode_ms: 1, verify_ms: 1, total_ms: 6 },
      resource_vector: {
        max_encoded_bytes: 32_768, max_total_tokens: 4000, max_total_tokens_unit: "utf8_bytes",
        page_budget: 4, work_units_spent: 10, memory_bytes_spent: 100, native_bytes_read: 50,
        provider_calls: 0, garden_enqueue: 0, open_actions_taken: 0
      }
    });
    expect(receipt.scope_status).toBe("exhausted_under_contract");
    if (cert.status !== "exhausted_under_contract") throw new Error("expected closed cert");
    expect(receipt.scope_inventory_pins).toEqual(cert.inventory_pins);
  });

  it("exhausts preflight immediately under tight work_units without scanning 200 caller equality edges un-metered", () => {
    const exp = makeExp("budget-root", "Item one and item two", undefined, undefined, "ws-budget");
    const cat = catWith(exp, ["Item one", "item two"]);
    const span1 = requireHostSpan(cat, "Item one");
    const span2 = requireHostSpan(cat, "item two");
    const bound = bindCallerTaskEvidence(CallerTaskEvidenceRequestSchema.parse({
      mode: "select", max_observation_steps: 4,
      contract: { objective: { kind: "exact_count" }, identity_sort: { kind: "entity" } }
    }), { queryText: "How many items?" });
    const obs1 = mustAdmitObs(cat, "obs-b1", span1.span_id, { task_revision: bound.contract.task_revision, bindings: { entity: "item-1" } });
    const obs2 = mustAdmitObs(cat, "obs-b2", span2.span_id, { task_revision: bound.contract.task_revision, bindings: { entity: "item-2" } });
    const edges: GroundedEqualityEdge[] = Array.from({ length: 200 }, (_, i) => ({
      edge_id: `eq-many-${i}`, left_observation_id: obs1.observation_id, right_observation_id: obs2.observation_id,
      supporting_spans: [span1, span2], epistemic_status: "conditional_hypothesis"
    }));
    const meter = new SourceSemanticResourceLedger({ work_units: 20, memory_bytes: 1_000_000 });
    const res = planBridgePreflightWithBudget(
      { ...bound, observations: [obs1, obs2], equality_edges: edges },
      { maxQueries: 8, meter }
    );
    expect(res.exhausted).toBe(true);
    expect(res.remaining_subset_count).toBeGreaterThanOrEqual(1);
    expect(res.queries).toEqual(["how many items"]);
    expect(res.work_units_spent).toBeLessThanOrEqual(20);

    const guardMeter = new SourceSemanticResourceLedger({ work_units: 20, memory_bytes: 1_000_000 });
    const guardConstraints = Array.from({ length: 200 }, (_, i) => ({
      expr: { op: "var" as const, var_id: `g_${i}` },
      provenance: { kind: "contract_prior" as const, basis_ref: "prior" }
    }));
    const guardRes = planBridgePreflightWithBudget(
      { ...bound, observations: [obs1, obs2], guard_constraints: guardConstraints },
      { maxQueries: 8, meter: guardMeter }
    );
    expect(guardRes.exhausted).toBe(true);
    expect(guardRes.queries).toEqual([]);
    expect(guardRes.work_units_spent).toBeLessThanOrEqual(20);
  });
});
