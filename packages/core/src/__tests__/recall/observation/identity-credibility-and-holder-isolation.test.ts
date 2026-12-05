import { describe, expect, it } from "vitest";
import {
  CallerDifferenceEdgeProposalSchema,
  CallerEqualityEdgeProposalSchema,
  CallerObservationProposalSchema,
  CallerTaskEvidenceRequestSchema,
  GroundedObservationInputSchema,
  type GroundedObservation,
  type SoulRecallPassageResponse,
  type TaskContract
} from "@do-soul/alaya-protocol";
import {
  admitGroundedObservation,
  admitGroundedObservations,
  bindCallerTaskEvidence,
  issueHostSpanCatalog,
  reduceTaskEvidence,
  requireHostSpan,
  verifyDecodedDeliveryEvidence
} from "../../../index.js";
import { contractFor, makeExp } from "./task-selector-fixtures.js";

describe("identity admission, binding limits, hypothesis synthesis, per-occurrence algebra, holder state, and edge pins", () => {
  it("rejects contradictory canonical_key vs typed identity per-row while distinguishing C++ vs C and preserving untyped [1, 2]", () => {
    const exp = makeExp("id-root", "Art Cube clay studio C++ and C alpha-spend beta-spend", undefined, undefined, "ws-id");
    const cat = issueHostSpanCatalog(exp, {
      requested_subspans: ["Art Cube", "C++", "C", "alpha-spend", "beta-spend"].map((sub) => {
        const idx = exp.text.indexOf(sub);
        const rel_start = Buffer.byteLength(exp.text.slice(0, idx), "utf8");
        return { rel_start, rel_end: rel_start + Buffer.byteLength(sub, "utf8") };
      })
    });
    const base = (id: string, sub: string) => ({
      observation_id: id,
      task_revision: "rev-plan",
      root_id: exp.root_id,
      source_version: exp.source_version,
      content_digest: exp.content_digest,
      mention_span_id: requireHostSpan(cat, sub).span_id,
      subject_match: "true" as const,
      category_match: "true" as const,
      realization_state: "realized_current" as const,
      temporal_reading: { kind: "undated" as const }
    });

    // 1a. Contradictory canonical_key vs bindings.entity rejected per-row while valid sibling survives.
    const batch = admitGroundedObservations(cat, [
      { ...base("obs-bad-entity", "Art Cube"), canonical_key: "art-cube", bindings: { entity: "clay-hub" } },
      { ...base("obs-good-entity", "Art Cube"), canonical_key: "art-cube", bindings: { entity: "art-cube" } }
    ], { identity_sort: { kind: "entity" } });
    expect(batch.results[0]).toMatchObject({ status: "rejected", observation_id: "obs-bad-entity", reason: "conflicting_bindings" });
    expect(batch.results[1]).toMatchObject({ status: "admitted" });
    expect(batch.admitted.map((o) => o.observation_id)).toEqual(["obs-good-entity"]);

    // 1b. C++ vs C share display slug "c" but stay distinct typed identities [2, 2].
    const langBatch = admitGroundedObservations(cat, [
      { ...base("obs-cpp", "C++"), canonical_key: "c", bindings: { entity: "C++" } },
      { ...base("obs-c", "C"), canonical_key: "c", bindings: { entity: "C" } }
    ], { identity_sort: { kind: "entity" } });
    expect(langBatch.admitted).toHaveLength(2);
    const langReduction = reduceTaskEvidence({
      contract: { ...contractFor({ kind: "enumerate" }), identity_sort: { kind: "entity" } },
      observations: langBatch.admitted
    });
    expect(langReduction.observed_count_bounds).toMatchObject({ min: 2, max: 2 });
    expect(langReduction.evidence_synthesis.confirmed_canonical_keys.slice().sort()).toEqual(["c", "c++"]);

    // 1c. canonical_key-only proposals never backfill bindings.entity and retain [1, 2].
    const untypedBatch = admitGroundedObservations(cat, [
      { ...base("obs-alpha", "alpha-spend"), canonical_key: "alpha-spend" },
      { ...base("obs-beta", "beta-spend"), canonical_key: "beta-spend" }
    ], { identity_sort: { kind: "entity" } });
    expect(untypedBatch.admitted.every((o) => o.bindings?.entity === undefined)).toBe(true);
    const untypedReduction = reduceTaskEvidence({
      contract: { ...contractFor({ kind: "exact_count" }), identity_sort: { kind: "entity" } },
      observations: untypedBatch.admitted
    });
    expect(untypedReduction.observed_count_bounds).toMatchObject({ min: 1, max: 2 });
    expect(untypedReduction.evidence_synthesis.confirmed_canonical_keys).toEqual([]);

    // 1d. Weekday compatibility rejects monday vs weekday=3 while direct observations in bindCallerTaskEvidence cannot bypass.
    const badWeekday = admitGroundedObservation(cat, {
      ...base("obs-wd-bad", "Art Cube"), canonical_key: "monday", bindings: { weekday: "3" }
    }, { identity_sort: { kind: "recurrence_slot", projection: "weekday" } });
    expect(badWeekday).toMatchObject({ status: "rejected", reason: "conflicting_bindings" });

    const boundDirect = bindCallerTaskEvidence(CallerTaskEvidenceRequestSchema.parse({
      mode: "select",
      contract: { objective: { kind: "exact_count" }, identity_sort: { kind: "entity" } },
      observations: [
        { ...batch.admitted[0]!, observation_id: "direct-bad", canonical_key: "art-cube", bindings: { entity: "clay-hub" } },
        batch.admitted[0]!
      ]
    }));
    expect(boundDirect.observations.map((o) => o.observation_id)).toEqual(["obs-good-entity"]);
    expect(boundDirect.rejected_observation_proposals).toEqual([{ observation_id: "direct-bad", reason: "conflicting_bindings" }]);
  });

  it("enforces per-row too_many_bindings (>16 distinct) while deduplicating equivalent assertions and rejecting >64 at schema parse", () => {
    const exp = makeExp("bind-root", "Binding limit probe span", undefined, undefined, "ws-bind");
    const cat = issueHostSpanCatalog(exp, { requested_subspans: [{ rel_start: 0, rel_end: exp.end_byte }] });
    const spanId = cat.spans[0]!.span_id;
    const makeMap = (prefix: string, count: number, start = 0) =>
      Object.fromEntries(Array.from({ length: count }, (_, i) => [`${prefix}_${start + i}`, `Val_${start + i}`]));
    const base = {
      task_revision: "rev-plan",
      root_id: exp.root_id,
      source_version: exp.source_version,
      content_digest: exp.content_digest,
      mention_span_id: spanId,
      subject_match: "true" as const,
      category_match: "true" as const,
      realization_state: "realized_current" as const,
      temporal_reading: { kind: "undated" as const }
    };

    // >64 keys fails request-level Zod parsing
    expect(GroundedObservationInputSchema.safeParse({
      ...base, observation_id: "obs-65", bindings: makeMap("k", 65)
    }).success).toBe(false);
    expect(CallerObservationProposalSchema.safeParse({
      observation_id: "prop-65",
      delivery_id: "del-1",
      label: "R01",
      mention_span_id: spanId,
      bindings: makeMap("k", 65)
    }).success).toBe(false);

    // 17 keys in bindings, 10+7 distinct split, 16+5 equivalent, and valid sibling
    const res = admitGroundedObservations(cat, [
      { ...base, observation_id: "obs-17-single", bindings: makeMap("k", 17) },
      { ...base, observation_id: "obs-10-plus-7", bindings: makeMap("k", 10), binding_assertions: makeMap("k", 7, 10) },
      {
        ...base,
        observation_id: "obs-16-equiv",
        bindings: makeMap("k", 16),
        binding_assertions: Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`k_${i}`, ` val_${i} `]))
      },
      { ...base, observation_id: "obs-ok", bindings: { entity: "ok" } }
    ]);
    expect(res.results[0]).toMatchObject({ status: "rejected", observation_id: "obs-17-single", reason: "too_many_bindings" });
    expect(res.results[1]).toMatchObject({ status: "rejected", observation_id: "obs-10-plus-7", reason: "too_many_bindings" });
    expect(res.results[2]).toMatchObject({ status: "admitted" });
    expect(res.results[3]).toMatchObject({ status: "admitted" });
  });

  it("prevents hypothesis equality chains from collapsing confirmed synthesis, count bounds, or extensive sums", () => {
    expect(CallerEqualityEdgeProposalSchema.parse({
      edge_id: "e1", left_observation_id: "a", right_observation_id: "b"
    }).epistemic_status).toBe("conditional_hypothesis");
    expect(CallerDifferenceEdgeProposalSchema.parse({
      edge_id: "d1", left_observation_id: "a", right_observation_id: "b"
    }).epistemic_status).toBe("conditional_hypothesis");

    const exp = makeExp("hyp-root", "A spend 120 EUR; B spend 120 EUR; C spend 80 EUR", undefined, undefined, "ws-hyp");
    const cat = issueHostSpanCatalog(exp, {
      requested_subspans: ["120 EUR", "80 EUR"].map((sub) => {
        const idx = exp.text.indexOf(sub);
        const rel_start = Buffer.byteLength(exp.text.slice(0, idx), "utf8");
        return { rel_start, rel_end: rel_start + Buffer.byteLength(sub, "utf8") };
      })
    });
    const span120 = requireHostSpan(cat, "120 EUR");
    const span80 = requireHostSpan(cat, "80 EUR");
    const makeObs = (id: string, span: typeof span120, value: number, bindings?: Record<string, string>): GroundedObservation => {
      const r = admitGroundedObservation(cat, {
        observation_id: id,
        task_revision: "caller-task-1",
        root_id: exp.root_id,
        source_version: exp.source_version,
        content_digest: exp.content_digest,
        mention_span_id: span.span_id,
        subject_match: "true",
        category_match: "true",
        realization_state: "realized_current",
        temporal_reading: { kind: "undated" },
        measure: { kind: "extensive", value, unit: "EUR" },
        ...(bindings === undefined ? {} : { bindings })
      });
      if (r.status !== "admitted") throw new Error(r.reason);
      return r.observation;
    };
    const obsA = makeObs("obs-a", span120, 120, { entity: "A" });
    const obsB = makeObs("obs-b", span120, 120);
    const obsC = makeObs("obs-c", span80, 80, { entity: "C" });

    const bound = bindCallerTaskEvidence(CallerTaskEvidenceRequestSchema.parse({
      mode: "select",
      contract: {
        objective: { kind: "exact_count" },
        identity_sort: { kind: "entity" },
        premise_goals: [
          { goal_id: "g1", join_vars: ["entity"] },
          { goal_id: "g2", join_vars: ["entity"] }
        ]
      },
      observations: [obsA, obsB, obsC],
      equality_edges: [
        { edge_id: "eq-ab", left_observation_id: "obs-a", right_observation_id: "obs-b", supporting_spans: [span120], epistemic_status: "conditional_hypothesis" },
        { edge_id: "eq-bc", left_observation_id: "obs-b", right_observation_id: "obs-c", supporting_spans: [span120, span80], epistemic_status: "conditional_hypothesis" },
        { edge_id: "eq-untrusted", left_observation_id: "obs-a", right_observation_id: "obs-c", supporting_spans: [span120, span80], epistemic_status: "structural_exact" }
      ],
      difference_edges: [
        { edge_id: "diff-ac", left_observation_id: "obs-a", right_observation_id: "obs-c", supporting_spans: [span120, span80], epistemic_status: "structural_exact" }
      ]
    }));
    // Untrusted structural_exact equality between distinct A and C is downgraded to conditional_hypothesis
    expect(bound.equality_edges?.find((e) => e.edge_id === "eq-untrusted")?.epistemic_status).toBe("conditional_hypothesis");
    expect(bound.difference_edges?.find((e) => e.edge_id === "diff-ac")?.epistemic_status).toBe("structural_exact");

    const reduction = reduceTaskEvidence({
      contract: bound.contract,
      observations: bound.observations,
      equality_edges: bound.equality_edges,
      difference_edges: bound.difference_edges
    });
    expect(reduction.semantic_status).toBe("partial_with_bounds");
    expect(reduction.observed_count_bounds).toMatchObject({ min: 2, max: 3 });
    expect(reduction.evidence_synthesis.confirmed_component_count).toBe(3);
    expect(reduction.evidence_synthesis.identity_quotient?.observed_count_range).toEqual([2, 3]);
    expect(reduction.evidence_synthesis.identity_quotient!.witnessed.length).toBeLessThanOrEqual(2);
    expect(reduction.evidence_synthesis.relational_join?.joined_bindings).toEqual([]);
    // A and C are distinct. If B coalesces with either, the 120 EUR and
    // 80 EUR operands can still coexist. With all three distinct, 320 EUR is attainable.
    expect(reduction.evidence_synthesis.extensive_sums[0]).toMatchObject({
      unit: "EUR", total: null, lower_bound: 120 + 80, upper_bound: 120 + 120 + 80, certified_complete: false
    });
    expect(reduction.evidence_synthesis.numeric_component_sum).toBeNull();
  });

  it("evaluates relational algebra per occurrence without leaking roles across equated observations", () => {
    const exp1 = makeExp("rel-1", "Sketched moon vase.", undefined, undefined, "ws-rel");
    const exp2 = makeExp("rel-2", "Fired moon vase at art cube.", undefined, undefined, "ws-rel");
    const cat1 = issueHostSpanCatalog(exp1, { requested_subspans: [{ rel_start: 0, rel_end: exp1.end_byte }] });
    const cat2 = issueHostSpanCatalog(exp2, { requested_subspans: [{ rel_start: 0, rel_end: exp2.end_byte }] });
    const sketchRes = admitGroundedObservation(cat1, {
      observation_id: "obs-sketch",
      task_revision: "rev-plan",
      root_id: exp1.root_id,
      source_version: exp1.source_version,
      content_digest: exp1.content_digest,
      mention_span_id: cat1.spans[0]!.span_id,
      goal_ids: ["g1"],
      bindings: { actor: "a", entity: "moon-vase" },
      subject_match: "true",
      category_match: "true",
      realization_state: "realized_current",
      temporal_reading: { kind: "undated" }
    });
    const firedRes = admitGroundedObservation(cat2, {
      observation_id: "obs-fired",
      task_revision: "rev-plan",
      root_id: exp2.root_id,
      source_version: exp2.source_version,
      content_digest: exp2.content_digest,
      mention_span_id: cat2.spans[0]!.span_id,
      goal_ids: ["g2"],
      bindings: { actor: "b", entity: "moon-vase", venue: "art-cube" },
      subject_match: "true",
      category_match: "true",
      realization_state: "realized_current",
      temporal_reading: { kind: "undated" }
    });
    if (sketchRes.status !== "admitted" || firedRes.status !== "admitted") throw new Error("admission failed");
    const contract: TaskContract = {
      ...contractFor({ kind: "open_qa" }),
      premise_goals: [
        { goal_id: "g1", required_bindings: { actor: "a" }, join_vars: ["entity", "venue"] },
        { goal_id: "g2", required_bindings: { actor: "b" }, join_vars: ["entity", "venue"] }
      ]
    };
    const noLeak = reduceTaskEvidence({
      contract,
      observations: [sketchRes.observation, firedRes.observation],
      equality_edges: [{
        edge_id: "eq-vase",
        left_observation_id: "obs-sketch",
        right_observation_id: "obs-fired",
        supporting_spans: [sketchRes.observation.mention_span, firedRes.observation.mention_span],
        epistemic_status: "structural_exact"
      }]
    });
    expect(noLeak.evidence_synthesis.relational_join?.joined_bindings).toEqual([]);
    expect(noLeak.evidence_synthesis.relational_join?.partial_bindings).toContainEqual(expect.objectContaining({
      goal_id: "g1",
      status: "candidate",
      missing_vars: ["venue"]
    }));

    const completeSketch = { ...sketchRes.observation, bindings: { actor: "a", entity: "moon-vase", venue: "art-cube" } };
    const joined = reduceTaskEvidence({
      contract,
      observations: [completeSketch, firedRes.observation]
    });
    expect(joined.evidence_synthesis.relational_join?.joined_bindings).toEqual([{ entity: "moon-vase", venue: "art-cube" }]);
  });

  it("keys intensive state revision chains by (grounded holder, state_dimension) without cross-holder bleed", () => {
    const exp = makeExp("state-root", "State probe text", undefined, undefined, "ws-state");
    const cat = issueHostSpanCatalog(exp, { requested_subspans: [{ rel_start: 0, rel_end: exp.end_byte }] });
    const spanId = cat.spans[0]!.span_id;
    const obsState = (
      id: string,
      stateValue: string,
      bindings: Record<string, string>,
      iso: string,
      supersedes?: string
    ): GroundedObservation => {
      const r = admitGroundedObservation(cat, {
        observation_id: id,
        task_revision: "rev-plan",
        root_id: exp.root_id,
        source_version: exp.source_version,
        content_digest: exp.content_digest,
        mention_span_id: spanId,
        subject_match: "true",
        category_match: "true",
        realization_state: "realized_current",
        state_value: stateValue,
        bindings,
        temporal_reading: { kind: "interval", start_iso: iso, end_iso: iso, time_span_id: spanId },
        ...(supersedes === undefined ? {} : { supersedes_observation_id: supersedes })
      });
      if (r.status !== "admitted") throw new Error(r.reason);
      return r.observation;
    };

    // (a) Caroline self-reported move Boston -> Seattle updates cleanly
    const carolineMove = reduceTaskEvidence({
      contract: contractFor({ kind: "latest" }),
      observations: [
        obsState("car-1", "Boston", { actor: "caroline", state_key: "city" }, "2024-01-01T00:00:00Z"),
        obsState("car-2", "Seattle", { actor: "caroline", state_key: "city" }, "2024-06-01T00:00:00Z", "car-1")
      ]
    });
    expect(carolineMove.evidence_synthesis.intensive_state_resolutions).toMatchObject([
      { state_key: "city", value: "Seattle", superseded_observation_ids: ["car-1"] }
    ]);

    // (b) Same actor maintaining 2 cars stays in 2 independent groups without cross-car supersession
    const twoCars = reduceTaskEvidence({
      contract: contractFor({ kind: "latest" }),
      observations: [
        obsState("c1", "40%", { actor: "alex", holder: "car-1", state_key: "battery-charge" }, "2024-01-01T00:00:00Z"),
        obsState("c2", "85%", { actor: "alex", holder: "car-2", state_key: "battery-charge" }, "2024-02-01T00:00:00Z", "c1")
      ]
    });
    expect(twoCars.evidence_synthesis.intensive_state_resolutions).toMatchObject([
      { state_key: "car-1:battery-charge", value: "40%", superseded_observation_ids: [] },
      { state_key: "car-2:battery-charge", value: "85%", superseded_observation_ids: [] }
    ]);

    // (c) 2 technicians maintaining the same car supersede cleanly
    const sameCarTwoTechs = reduceTaskEvidence({
      contract: contractFor({ kind: "latest" }),
      observations: [
        obsState("t1", "40%", { actor: "tech-1", holder: "car-1", state_key: "battery-charge" }, "2024-01-01T00:00:00Z"),
        obsState("t2", "95%", { actor: "tech-2", holder: "car-1", state_key: "battery-charge" }, "2024-02-01T00:00:00Z", "t1")
      ]
    });
    expect(sameCarTwoTechs.evidence_synthesis.intensive_state_resolutions).toMatchObject([
      { state_key: "battery-charge", value: "95%", superseded_observation_ids: ["t1"] }
    ]);

    // (d) Unbound-holder observation cannot bridge two distinct bound holders even with equality edges
    const c1Obs = obsState("h-c1", "40%", { holder: "car-1", state_key: "battery-charge" }, "2024-01-01T00:00:00Z");
    const c2Obs = obsState("h-c2", "85%", { holder: "car-2", state_key: "battery-charge" }, "2024-02-01T00:00:00Z");
    const unboundObs = obsState("h-unbound", "50%", { state_key: "battery-charge" }, "2024-03-01T00:00:00Z", "h-c1");
    const bridged = reduceTaskEvidence({
      contract: { ...contractFor({ kind: "latest" }), subject_requirement: "any" },
      observations: [c1Obs, c2Obs, unboundObs],
      equality_edges: [
        { edge_id: "eq-u1", left_observation_id: "h-unbound", right_observation_id: "h-c1", supporting_spans: [c1Obs.mention_span], epistemic_status: "structural_exact" },
        { edge_id: "eq-u2", left_observation_id: "h-unbound", right_observation_id: "h-c2", supporting_spans: [c2Obs.mention_span], epistemic_status: "structural_exact" }
      ]
    });
    const keys = bridged.evidence_synthesis.intensive_state_resolutions.map((r) => r.state_key);
    expect(keys).toContain("car-1:battery-charge");
    expect(keys).toContain("car-2:battery-charge");
  });

  it("emits edge_pins with exact PhysicalByteInterval spans on TaskDeliveryReceipt", () => {
    const exp = makeExp("edge-pin-root", "Item A and Item B", undefined, undefined, "ws-pin");
    const cat = issueHostSpanCatalog(exp, {
      requested_subspans: ["Item A", "Item B"].map((sub) => {
        const idx = exp.text.indexOf(sub);
        const rel_start = Buffer.byteLength(exp.text.slice(0, idx), "utf8");
        return { rel_start, rel_end: rel_start + Buffer.byteLength(sub, "utf8") };
      })
    });
    const spanA = requireHostSpan(cat, "Item A");
    const spanB = requireHostSpan(cat, "Item B");
    const obsA = admitGroundedObservation(cat, {
      observation_id: "obs-a", task_revision: "rev-pin", root_id: exp.root_id, source_version: exp.source_version,
      content_digest: exp.content_digest, mention_span_id: spanA.span_id, bindings: { entity: "A" },
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    const obsB = admitGroundedObservation(cat, {
      observation_id: "obs-b", task_revision: "rev-pin", root_id: exp.root_id, source_version: exp.source_version,
      content_digest: exp.content_digest, mention_span_id: spanB.span_id, bindings: { entity: "B" },
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (obsA.status !== "admitted" || obsB.status !== "admitted") throw new Error("admission failed");
    const wire: SoulRecallPassageResponse = {
      response_view: "passage",
      passage_version: 1,
      passage_kind: "page",
      delivery_id: "del-edge-pins",
      total_count: 1,
      items: [{
        kind: "source_passage",
        label: "R01",
        payload_available: true,
        source_target: {
          root_kind: "source_record", root_id: exp.root_id, source_version: exp.source_version,
          content_digest: exp.content_digest, evidence_object_id: null
        },
        fragments: [{ start_byte: 0, end_byte: exp.end_byte, text: exp.text }],
        coverage: {
          covered_intervals: [{ start_byte: 0, end_byte: exp.end_byte }],
          retained_extent: "body", more_before: false, more_after: false, next_offset: null, original_fidelity: "original_body"
        }
      }]
    };
    const receipt = verifyDecodedDeliveryEvidence({
      wire,
      workspace_id: "ws-pin",
      request_digest: `sha256:${"a".repeat(64)}`,
      snapshot_id: "snap-pin",
      program_kind: "native_query",
      selector_mode: "select",
      candidate_count: 1,
      selected_roots: [exp.root_id],
      task_evidence: {
        mode: "select",
        contract: { ...contractFor({ kind: "exact_count" }), task_revision: "rev-pin", identity_sort: { kind: "entity" } },
        observations: [obsA.observation, obsB.observation],
        difference_edges: [{
          edge_id: "diff-a-b", left_observation_id: "obs-a", right_observation_id: "obs-b",
          supporting_spans: [spanA, spanB], epistemic_status: "structural_exact"
        }]
      },
      stage_timings_ms: { compile_ms: 1, acquire_ms: 1, observe_ms: 1, select_ms: 1, encode_ms: 1, verify_ms: 1, total_ms: 6 },
      resource_vector: {
        max_encoded_bytes: 32_768, max_total_tokens: 4000, max_total_tokens_unit: "utf8_bytes",
        page_budget: 4, work_units_spent: 10, memory_bytes_spent: 100, native_bytes_read: 50,
        provider_calls: 0, garden_enqueue: 0, open_actions_taken: 0
      }
    });
    expect(receipt.edge_pins).toEqual([{
      edge_id: "diff-a-b", left_observation_id: "obs-a", right_observation_id: "obs-b",
      spans: [
        { workspace_id: "ws-pin", root_id: exp.root_id, source_version: exp.source_version, content_digest: exp.content_digest, start_byte: spanA.abs_start, end_byte: spanA.abs_end },
        { workspace_id: "ws-pin", root_id: exp.root_id, source_version: exp.source_version, content_digest: exp.content_digest, start_byte: spanB.abs_start, end_byte: spanB.abs_end }
      ]
    }]);
  });
});
