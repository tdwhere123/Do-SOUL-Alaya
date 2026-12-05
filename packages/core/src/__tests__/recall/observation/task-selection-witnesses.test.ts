import {
  SourceSemanticResourceLedger,
  type PackCandidatePassage,
  type SourceExposureDescriptor,
  type TaskContract
} from "@do-soul/alaya-protocol";
import { describe, expect, it } from "vitest";
import {
  admitGroundedDifferenceEdge,
  admitGroundedEqualityEdge,
  admitGroundedObservation,
  admitGroundedObservations,
  advanceTaskObservationSession,
  checkObservationReservation,
  createTaskObservationSession,
  planTaskObservations,
  reduceTaskEvidence,
  requireHostSpan,
  selectJointIntervalUnionPack,
  verifyDecodedDeliveryEvidence
} from "../../../index.js";
import { admitObs, catWith, closedCert, contractFor, makeExp } from "./task-selector-fixtures.js";

describe("task pack selection and witness recovery", () => {
  it("Probes 5, 6 & 8: preserves equality witnesses in selector B&B, merges pin fragments cleanly, checks reduction.task_revision, and guards float spend overflow", () => {
    // Probe 5: {pair, equality-witness} vs {incumbent} 2^3 check across exact_count, at_least_k(1), latest
    const expPair = makeExp("rw-pair", "mention A mention B");
    const expWitness = makeExp("rw-wit", "coref proof link");
    const expInc = makeExp("rw-inc", "direct C with lots of padding bytes to lose tie-break");
    const catPair = catWith(expPair, ["mention A", "mention B"]);
    const catWit = catWith(expWitness, ["coref proof link"]);
    const catInc = catWith(expInc, ["direct C"]);

    const obsA = admitGroundedObservation(catPair, {
      observation_id: "w-a", task_revision: "rev-plan", root_id: "rw-pair", source_version: "v1", content_digest: "dig-rw-pair",
      mention_span_id: requireHostSpan(catPair, "mention A").span_id, subject_match: "true", category_match: "unknown",
      realization_state: "realized_current", temporal_reading: { kind: "undated" }, state_value: "v1", effective_at_iso: "2024-01-05T00:00:00Z"
    });
    const obsB = admitGroundedObservation(catPair, {
      observation_id: "w-b", task_revision: "rev-plan", root_id: "rw-pair", source_version: "v1", content_digest: "dig-rw-pair",
      mention_span_id: requireHostSpan(catPair, "mention B").span_id, subject_match: "unknown", category_match: "true",
      realization_state: "realized_current", temporal_reading: { kind: "undated" }, state_value: "v1", effective_at_iso: "2024-01-05T00:00:00Z"
    });
    const obsC = admitObs(catInc, "w-c", "direct C");
    if (obsA.status !== "admitted" || obsB.status !== "admitted") throw new Error("admit failed");
    const eqWit = admitGroundedEqualityEdge({
      edge_id: "eq-wit", left_observation_id: "w-a", right_observation_id: "w-b",
      supporting_spans: [requireHostSpan(catWit, "coref proof link")], epistemic_status: "structural_exact"
    }, [obsA.observation, obsB.observation], [catWit]);

    const cands: PackCandidatePassage[] = [
      {
        candidate_id: "pair", root_id: "rw-pair", source_version: "v1", content_digest: "dig-rw-pair",
        intervals: [{ root_id: "rw-pair", source_version: "v1", content_digest: "dig-rw-pair", start_byte: 0, end_byte: expPair.end_byte }],
        unlocked_component_ids: [], obligation_ids: [], access_position: 0
      },
      {
        candidate_id: "equality-witness", root_id: "rw-wit", source_version: "v1", content_digest: "dig-rw-wit",
        intervals: [{ root_id: "rw-wit", source_version: "v1", content_digest: "dig-rw-wit", start_byte: 0, end_byte: expWitness.end_byte }],
        unlocked_component_ids: [], obligation_ids: [], access_position: 1
      },
      {
        candidate_id: "incumbent", root_id: "rw-inc", source_version: "v1", content_digest: "dig-rw-inc",
        intervals: [{ root_id: "rw-inc", source_version: "v1", content_digest: "dig-rw-inc", start_byte: 0, end_byte: expInc.end_byte }],
        unlocked_component_ids: [], obligation_ids: [], access_position: 2
      }
    ];
    for (const objective of [{ kind: "exact_count" }, { kind: "at_least_k", threshold_k: 1 }, { kind: "latest" }] as const) {
      const ctx = { contract: contractFor(objective), observations: [obsA.observation, obsB.observation, obsC], equality_edges: [eqWit] };
      const sel = selectJointIntervalUnionPack({
        candidates: cands, max_slots: 2, max_source_bytes: 55, task_context: ctx,
        meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 })
      });
      expect([...sel.selected_candidate_ids].sort()).toEqual(["equality-witness", "pair"]);
    }

    // Probe 6: task_revision mismatch & merged [5,10)+[30,35) fragment coverage
    const text = "01234itemF....................itemL";
    const exposure = makeExp("r-frag", text, undefined, undefined, "ws-frag");
    const { workspace_id, root_id, source_version, content_digest } = exposure;
    const pin = { workspace_id, root_id, source_version, content_digest };
    const fullCat = catWith(exposure, ["itemF"]);
    const obsF = admitObs(fullCat, "of", "itemF");
    const frag1: SourceExposureDescriptor = {
      ...pin,
      start_byte: 5, end_byte: 10, text: "itemF"
    };
    const frag2: SourceExposureDescriptor = {
      ...pin,
      start_byte: 30, end_byte: 35, text: "itemL"
    };
    const redFrag = reduceTaskEvidence({ contract: contractFor({ kind: "exact_count" }), observations: [obsF], unread_span_count: 1 });
    expect(() => planTaskObservations({
      contract: { ...contractFor({ kind: "exact_count" }), task_revision: "rev-other" },
      reduction: redFrag, observations: [obsF], exposures: [frag1, frag2]
    })).toThrow();
    const planFrag = planTaskObservations({
      contract: contractFor({ kind: "exact_count" }),
      reduction: redFrag,
      observations: [obsF],
      exposures: [frag1, frag2],
      unread_spans: [6, 31, 20].map((next_offset) => ({ ...pin, next_offset }))
    });
    const openOffsets = planFrag.gaps.flatMap((g) => (g.legal_action.kind === "open_at" ? [g.legal_action.byte_offset] : []));
    expect(openOffsets).not.toContain(6);
    expect(openOffsets).not.toContain(31);
    expect(openOffsets).toContain(20);

    // Probe 8: Number.MAX_VALUE float overflow guard
    expect(() => createTaskObservationSession({
      total_budget: Number.MAX_VALUE, spent_budget: Number.MAX_VALUE, finalization_reserve: Number.MAX_VALUE, max_steps: 2
    })).toThrow();
    const maxSess = createTaskObservationSession({ total_budget: Number.MAX_VALUE, max_steps: 3 });
    const midSess = advanceTaskObservationSession(maxSess, { action_key: "a1", cost: Number.MAX_VALUE, outcome: "observed" });
    expect(() => checkObservationReservation(midSess, Number.MAX_VALUE)).toThrow();
    expect(() => advanceTaskObservationSession(midSess, { action_key: "a2", cost: Number.MAX_VALUE, outcome: "observed" })).toThrow();
  });

  it("recovers public compact_v2 passage observations when source_target is omitted", () => {
    const text = "dog Luna sat on the porch";
    const exp = makeExp("r-public", text, "del-public", "R01");
    const obs = admitObs(catWith(exp, ["dog Luna"]), "pub-obs", "dog Luna");
    const n = Buffer.byteLength(text, "utf8");
    const coverage = {
      covered_intervals: [{ start_byte: 0, end_byte: n }], retained_extent: "body" as const,
      more_before: false, more_after: false, next_offset: null, original_fidelity: "original_body" as const
    };
    const passage = {
      response_view: "passage" as const, passage_version: 1 as const, passage_kind: "page" as const,
      delivery_id: "del-public", total_count: 1,
      items: [{ kind: "source_passage" as const, label: "R01", payload_available: true, fragments: [{ start_byte: 0, end_byte: n, text }], coverage }]
    };
    const contract = contractFor({ kind: "exact_count" }, "frozen_authorized_subset");
    const evidence = {
      mode: "select" as const, contract, observations: [obs],
      scope_certificate: closedCert("dom-plan", "rev-plan", [exp], [obs])
    };
    const base = {
      workspace_id: "ws-plan", request_digest: "req-public", snapshot_id: "snap-public", program_kind: "native_query",
      selector_mode: "select" as const, candidate_count: 1, selected_roots: [obs.root_id], task_evidence: evidence,
      stage_timings_ms: { compile_ms: 1, acquire_ms: 0, observe_ms: 1, select_ms: 1, encode_ms: 1, verify_ms: 0, total_ms: 4 },
      resource_vector: {
        max_encoded_bytes: 1_000_000, max_total_tokens: 2000, max_total_tokens_unit: "utf8_bytes" as const, page_budget: 1,
        work_units_spent: 1, memory_bytes_spent: 100, native_bytes_read: 50, provider_calls: 0, garden_enqueue: 0 as const, open_actions_taken: 0
      }
    };
    const recovered = verifyDecodedDeliveryEvidence({ ...base, wire: passage });
    expect(recovered.recoverable_observation_ids).toEqual(["pub-obs"]);
    expect(recovered.scope_status).toBe("open");
    expect(recovered.has_informative_bound).toBe(true);
    const truncated = {
      ...passage,
      items: [{
        ...passage.items[0]!,
        fragments: [{ start_byte: 0, end_byte: 4, text: "dog " }],
        coverage: {
          covered_intervals: [{ start_byte: 0, end_byte: 4 }], retained_extent: "body" as const,
          more_before: false, more_after: true, next_offset: 4, original_fidelity: "reduced" as const
        }
      }]
    };
    const dropped = verifyDecodedDeliveryEvidence({ ...base, wire: truncated });
    expect(dropped.dropped_or_stale_observation_ids).toContain("pub-obs");
    expect(dropped.scope_status).toBe("open");

    // Fix 10: contradictory observation read_target pin fails closed on both public slot and pinned source_target wire
    const badObs = { ...obs, read_target: { kind: "pinned_source" as const, workspace_id: "ws-other", root_id: "r-other", source_version: "v1", content_digest: "dig-other", delivery_id: "del-public", label: "R01" } };
    const badPin = verifyDecodedDeliveryEvidence({ ...base, task_evidence: { ...evidence, observations: [badObs] }, wire: passage });
    expect(badPin.scope_status).toBe("open");
    expect(badPin.dropped_or_stale_observation_ids).toContain("pub-obs");
    const pinnedPassage = {
      ...passage,
      items: [{ kind: "source_passage" as const, source_target: { root_kind: "source_record" as const, root_id: exp.root_id, source_version: exp.source_version, content_digest: exp.content_digest }, payload_available: true, fragments: [{ start_byte: 0, end_byte: n, text }], coverage }]
    };
    const badPinnedObs = { ...obs, read_target: { kind: "pinned_source" as const, workspace_id: "ws-plan", root_id: "r-wrong", source_version: "v1", content_digest: "dig-wrong" } };
    const badPinnedRes = verifyDecodedDeliveryEvidence({ ...base, task_evidence: { ...evidence, observations: [badPinnedObs] }, wire: pinnedPassage });
    expect(badPinnedRes.recoverable_observation_ids).toEqual([]);
    expect(badPinnedRes.dropped_or_stale_observation_ids).toContain("pub-obs");
    expect(badPinnedRes.scope_status).toBe("open");
  });

  it("Sol High fixes 1, 2, 4-8: window witness variants, strict interval pin match, DP pre-charge & interrupted U, UTF-8 surrogate rejection, ubiquitous clues, and >64 tokens", () => {
    // Fix 1: intra-exposure witness preservation + distant witness obs-only fallback variant
    const pad = ".".repeat(220);
    const wText = `dog alpha${pad}witness dog!=cat`;
    const wExp = makeExp("r-win-edge", wText, "del-we", "R01");
    const wCat = catWith(wExp, ["dog alpha", "witness dog!=cat"]);
    const wObs1 = admitObs(wCat, "wo1", "dog alpha");
    const wExp2 = makeExp("r-win-other", "cat beta", "del-w2", "R02");
    const wCat2 = catWith(wExp2, ["cat beta"]);
    const wObs2 = admitObs(wCat2, "wo2", "cat beta");
    const wDiff = admitGroundedDifferenceEdge({
      edge_id: "wd12", left_observation_id: "wo1", right_observation_id: "wo2",
      supporting_spans: [requireHostSpan(wCat, "witness dog!=cat")], epistemic_status: "structural_exact"
    }, [wObs1, wObs2], [wCat, wCat2]);
    const cand1: PackCandidatePassage = {
      candidate_id: "R01", root_id: wExp.root_id, source_version: wExp.source_version, content_digest: wExp.content_digest,
      label: "R01", intervals: [{ workspace_id: wExp.workspace_id, root_id: wExp.root_id, source_version: wExp.source_version, content_digest: wExp.content_digest, start_byte: 0, end_byte: wExp.end_byte }],
      unlocked_component_ids: [], obligation_ids: [], access_position: 0
    };
    const cand2: PackCandidatePassage = {
      candidate_id: "R02", root_id: wExp2.root_id, source_version: wExp2.source_version, content_digest: wExp2.content_digest,
      label: "R02", intervals: [{ workspace_id: wExp2.workspace_id, root_id: wExp2.root_id, source_version: wExp2.source_version, content_digest: wExp2.content_digest, start_byte: 0, end_byte: wExp2.end_byte }],
      unlocked_component_ids: [], obligation_ids: [], access_position: 1
    };
    const winRes = selectJointIntervalUnionPack({
      candidates: [cand1, cand2], max_slots: 2, max_source_bytes: 120,
      task_context: { contract: contractFor({ kind: "exact_count" }), observations: [wObs1, wObs2], difference_edges: [wDiff], exposures: [wExp, wExp2], max_window_bytes: 40, max_windows_per_exposure: 2 },
      meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 })
    });
    expect(winRes.projected_windows?.R01?.text).toContain("witness dog!=cat");
    expect(winRes.certified_min_distinct).toBe(2);

    // Distant (B,C) witness blows max_source_bytes=18; obs-only variant ("dog alpha", 9B) still fits alongside R02 (8B)
    const distExp = makeExp("r-dist", `dog alpha${pad}witness B!=C`, "del-dist", "R01");
    const distCat = catWith(distExp, ["dog alpha", "witness B!=C"]);
    const dObs1 = admitObs(distCat, "do1", "dog alpha");
    const dExpB = makeExp("r-b-dist", "dog b", "del-db", "RB");
    const dExpC = makeExp("r-c-dist", "cat c", "del-dc", "RC");
    const dObsB = admitObs(catWith(dExpB, ["dog b"]), "doB", "dog b");
    const dObsC = admitObs(catWith(dExpC, ["cat c"]), "doC", "cat c");
    const dDiffBC = admitGroundedDifferenceEdge({
      edge_id: "dd-bc", left_observation_id: "doB", right_observation_id: "doC",
      supporting_spans: [requireHostSpan(distCat, "witness B!=C")], epistemic_status: "structural_exact"
    }, [dObsB, dObsC], [distCat]);
    const distCand: PackCandidatePassage = {
      candidate_id: "R01", root_id: distExp.root_id, source_version: distExp.source_version, content_digest: distExp.content_digest,
      label: "R01", intervals: [{ workspace_id: distExp.workspace_id, root_id: distExp.root_id, source_version: distExp.source_version, content_digest: distExp.content_digest, start_byte: 0, end_byte: distExp.end_byte }],
      unlocked_component_ids: [], obligation_ids: [], access_position: 0
    };
    const distFallback = selectJointIntervalUnionPack({
      candidates: [distCand, cand2], max_slots: 2, max_source_bytes: 18,
      task_context: { contract: contractFor({ kind: "exact_count" }), observations: [dObs1, wObs2, dObsB, dObsC], difference_edges: [dDiffBC], exposures: [distExp, wExp2], max_window_bytes: 20, max_windows_per_exposure: 2 },
      meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 })
    });
    expect(distFallback.selected_candidate_ids).toEqual(["R01", "R02"]);
    expect(distFallback.projected_windows?.R01?.text).toBe("dog alpha");
    expect(distFallback.certified_min_distinct).toBeGreaterThanOrEqual(1);
    // Round-tripping selected_candidate_ids into incumbent_candidate_ids resolves the feasible __obs variant instead of throwing
    const roundTripInc = selectJointIntervalUnionPack({
      candidates: [distCand, cand2], max_slots: 2, max_source_bytes: 18, incumbent_candidate_ids: distFallback.selected_candidate_ids,
      task_context: { contract: contractFor({ kind: "exact_count" }), observations: [dObs1, wObs2, dObsB, dObsC], difference_edges: [dDiffBC], exposures: [distExp, wExp2], max_window_bytes: 20, max_windows_per_exposure: 2 },
      meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 })
    });
    expect(roundTripInc.selected_candidate_ids).toEqual(["R01", "R02"]);

    // Fix 2: never cross-substitute exposure pin by label, and reject mixed interval pin A/v1 inside A/v2 exposure
    const crossExp = makeExp("r-foreign", "unrelated foreign text", "del-x", "R01");
    const crossRes = selectJointIntervalUnionPack({
      candidates: [cand2], max_slots: 1, max_source_bytes: 500,
      task_context: { contract: contractFor({ kind: "exact_count" }), observations: [wObs2], exposures: [{ ...crossExp, delivery_slot: { delivery_id: "del-x", label: "R02" } }], max_window_bytes: 10 },
      meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 })
    });
    expect(crossRes.selected_candidate_ids).toEqual(["R02"]);
    expect(crossRes.projected_windows).toEqual({});
    const mixedPinCand: PackCandidatePassage = {
      candidate_id: "M01", root_id: wExp2.root_id, source_version: "v2", content_digest: "dig-v2",
      intervals: [
        { workspace_id: wExp2.workspace_id, root_id: wExp2.root_id, source_version: "v2", content_digest: "dig-v2", start_byte: 0, end_byte: 4 },
        { workspace_id: wExp2.workspace_id, root_id: wExp2.root_id, source_version: "v1", content_digest: "dig-v1", start_byte: 4, end_byte: 8 }
      ],
      unlocked_component_ids: [], obligation_ids: [], access_position: 0
    };
    const mixedExp = { ...wExp2, source_version: "v2", content_digest: "dig-v2", delivery_slot: { delivery_id: "del-m", label: "M01" } };
    const mixedRes = selectJointIntervalUnionPack({
      candidates: [mixedPinCand], max_slots: 1, max_source_bytes: 500,
      task_context: { contract: contractFor({ kind: "exact_count" }), observations: [wObs2], exposures: [mixedExp], max_window_bytes: 4 },
      meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 })
    });
    expect(mixedRes.projected_windows).toEqual({});
    // Multi-workspace context (defaultWs === "") must not match unpinned candidate interval to a non-empty exposure workspace
    const multiWsCand: PackCandidatePassage = {
      candidate_id: "MW1", root_id: wExp2.root_id, source_version: wExp2.source_version, content_digest: wExp2.content_digest,
      intervals: [{ root_id: wExp2.root_id, source_version: wExp2.source_version, content_digest: wExp2.content_digest, start_byte: 0, end_byte: wExp2.end_byte }],
      unlocked_component_ids: [], obligation_ids: [], access_position: 0
    };
    const otherWsObs = { ...wObs1, workspace_id: "ws-other-2" };
    const multiWsRes = selectJointIntervalUnionPack({
      candidates: [multiWsCand], max_slots: 1, max_source_bytes: 500,
      task_context: { contract: contractFor({ kind: "exact_count" }), observations: [wObs2, otherWsObs], exposures: [wExp2], max_window_bytes: 4 },
      meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 })
    });
    expect(multiWsRes.projected_windows).toEqual({});

    // Fix 4: cancel before DP (U >= 1) & 512-target O(kCap * m^2) pre-charge exhaustion before DP allocation
    const cancelMeter = new SourceSemanticResourceLedger({ work_units: 10, memory_bytes: 5_000 });
    const preCancel = selectJointIntervalUnionPack({
      candidates: [cand1], max_slots: 1, max_source_bytes: 500,
      task_context: { contract: contractFor({ kind: "exact_count" }), observations: [wObs1], exposures: [wExp], max_window_bytes: 40 },
      meter: cancelMeter, cancelled: () => true
    });
    expect(preCancel.anytime_bounds?.stop_reason).toBe("cancelled");
    expect(preCancel.anytime_bounds?.upper_bound_U).toBeGreaterThanOrEqual(1);
    expect(cancelMeter.spentWork).toBe(0);
    // Cancelling mid-projection skips stack initialization so stack.length===0 and upper_bound_U uses fallbackInterruptedUb
    let projCancelCalls = 0;
    const midCancel = selectJointIntervalUnionPack({
      candidates: [cand1], max_slots: 1, max_source_bytes: 500,
      task_context: { contract: contractFor({ kind: "exact_count" }), observations: [wObs1], exposures: [wExp], max_window_bytes: 40 },
      meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 }),
      cancelled: () => { projCancelCalls += 1; return projCancelCalls >= 2; }
    });
    expect(midCancel.anytime_bounds).toMatchObject({ stop_reason: "cancelled", frontier_summary: { unsplit_nodes: 0 } });
    expect(midCancel.anytime_bounds?.upper_bound_U).toBeGreaterThanOrEqual(1);
    const bigSubs = Array.from({ length: 512 }, (_, i) => `k${String(i).padStart(3, "0")}`);
    const bigExp = makeExp("r-512", bigSubs.join(" "), "del-512", "B01");
    const bigCat = catWith(bigExp, bigSubs);
    const bigObs = bigSubs.map((s, i) => admitObs(bigCat, `bo-${i}`, s));
    const bigCand: PackCandidatePassage = {
      candidate_id: "B01", root_id: bigExp.root_id, source_version: bigExp.source_version, content_digest: bigExp.content_digest,
      intervals: [{ workspace_id: bigExp.workspace_id, root_id: bigExp.root_id, source_version: bigExp.source_version, content_digest: bigExp.content_digest, start_byte: 0, end_byte: bigExp.end_byte }],
      unlocked_component_ids: [], obligation_ids: [], access_position: 0
    };
    const exh = selectJointIntervalUnionPack({
      candidates: [bigCand], max_slots: 1, max_source_bytes: 1000,
      task_context: { contract: contractFor({ kind: "exact_count" }), observations: bigObs, exposures: [bigExp], max_window_bytes: 20, max_windows_per_exposure: 512 },
      meter: new SourceSemanticResourceLedger({ work_units: 100, memory_bytes: 5_000 })
    });
    expect(exh.anytime_bounds?.stop_reason).toBe("budget_interrupted");
    expect(exh.anytime_bounds?.upper_bound_U).toBeGreaterThanOrEqual(1);

    // Fix 5: unquoted shared header span preserved, non-ASCII masked sibling not manufactured, lone UTF-16 surrogate rejected
    const hdrExp = makeExp("r-hdr", "On 2026-11-10 we served soup and salad", "del-h", "R01");
    const hdrCat = catWith(hdrExp, ["On 2026-11-10", "On 2026-11-10 we served soup", "salad"]);
    const hdrBatch = admitGroundedObservations(hdrCat, [
      { task_revision: "rev-plan", root_id: hdrExp.root_id, source_version: hdrExp.source_version, content_digest: hdrExp.content_digest, observation_id: "soup", mention_span_id: requireHostSpan(hdrCat, "On 2026-11-10 we served soup").span_id, canonical_key: "soup", subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "interval", start_iso: "2026-11-10T00:00:00Z", end_iso: "2026-11-10T23:59:59Z", time_span_id: requireHostSpan(hdrCat, "On 2026-11-10").span_id } },
      { task_revision: "rev-plan", root_id: hdrExp.root_id, source_version: hdrExp.source_version, content_digest: hdrExp.content_digest, observation_id: "salad", mention_span_id: requireHostSpan(hdrCat, "salad").span_id, canonical_key: "salad", subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "interval", start_iso: "2026-11-10T00:00:00Z", end_iso: "2026-11-10T23:59:59Z", time_span_id: requireHostSpan(hdrCat, "On 2026-11-10").span_id } }
    ]);
    expect(hdrBatch.admitted.find((o) => o.observation_id === "salad")?.temporal_reading.kind).toBe("interval");
    const emojiExp = makeExp("r-emo", "May  10 and Mayé10 event", "del-e", "R01");
    const emojiCat = catWith(emojiExp, ["May  10", "é", "event"]);
    const emojiBatch = admitGroundedObservations(emojiCat, [
      { task_revision: "rev-plan", root_id: emojiExp.root_id, source_version: emojiExp.source_version, content_digest: emojiExp.content_digest, observation_id: "emo-sib1", mention_span_id: requireHostSpan(emojiCat, "May  10").span_id, canonical_key: "sib1", subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" } },
      { task_revision: "rev-plan", root_id: emojiExp.root_id, source_version: emojiExp.source_version, content_digest: emojiExp.content_digest, observation_id: "emo-sib2", mention_span_id: requireHostSpan(emojiCat, "é").span_id, canonical_key: "sib2", subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" } },
      { task_revision: "rev-plan", root_id: emojiExp.root_id, source_version: emojiExp.source_version, content_digest: emojiExp.content_digest, observation_id: "emo-ev", mention_span_id: requireHostSpan(emojiCat, "event").span_id, canonical_key: "ev", subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "interval", start_iso: "2026-05-10T00:00:00Z", end_iso: "2026-05-10T23:59:59Z", time_span_id: emojiCat.spans[0]!.span_id, caller_time_quote: "May  10" } }
    ]);
    expect(emojiBatch.admitted.find((o) => o.observation_id === "emo-ev")?.temporal_reading.kind).toBe("undated");
    const surExp = makeExp("r-sur", "May 🐈 event", "del-sur", "R01");
    const surCat = catWith(surExp, ["event"]);
    const surRes = admitGroundedObservation(surCat, {
      task_revision: "rev-plan", root_id: surExp.root_id, source_version: surExp.source_version, content_digest: surExp.content_digest,
      observation_id: "sur-ev", mention_span_id: requireHostSpan(surCat, "event").span_id, canonical_key: "sur", subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "interval", start_iso: "2026-05-10T00:00:00Z", end_iso: "2026-05-10T23:59:59Z", time_span_id: surCat.spans[0]!.span_id, caller_time_quote: "\uDC08" }
    });
    expect(surRes.status === "admitted" ? surRes.observation.temporal_reading.kind : undefined).toBe("undated");

    // Fix 6 & 8: ubiquitous token clue still blocks false certified_complete, and >64 matched tokens do not throw
    const manyExps = [0, 1, 2, 3].map((i) => makeExp(`r-cat-${i}`, `cats note ${i}`, `del-c${i}`, `C${i}`));
    const catContract: TaskContract = { ...contractFor({ kind: "exact_count" }, "frozen_authorized_subset"), query_tokens: ["cats"] };
    const catDir = [{ label: "D1", delivery_id: "del-d1", line: "cats from the south shelter" }];
    const catRed = reduceTaskEvidence({ contract: catContract, observations: [], exposures: manyExps, directory_entries: catDir, scope_certificate: closedCert("dom-plan", "rev-plan", manyExps, []) });
    expect(catRed.semantic_status).toBe("partial_with_bounds");
    expect(catRed.certificate_assumptions).toContain("scope_invalidated:unopened_clues_present");
    const longTokens = Array.from({ length: 70 }, (_, i) => `tok${String(i).padStart(2, "0")}`);
    const longContract: TaskContract = { ...contractFor({ kind: "exact_count" }), query_tokens: longTokens };
    const longPlan = planTaskObservations({ contract: longContract, reduction: reduceTaskEvidence({ contract: longContract, observations: [] }), observations: [], exposures: [manyExps[0]!], directory_entries: [{ label: "D65", delivery_id: "del-d65", line: longTokens.join(" ") }] });
    expect(longPlan.gaps[0]?.legal_action.kind).toBe("open_directory_entry");

    // Fix 7: out-of-window dated observation or same-root fragment cannot suppress undated temporal gap
    const winContract: TaskContract = {
      ...contractFor({ kind: "exact_count" }),
      temporal_requirement: { kind: "within_window", start_iso: "2023-05-01T00:00:00Z", end_iso: "2023-05-31T23:59:59Z", interpretation_clock: "2023-05-31T23:59:59Z" }
    };
    const octExp = makeExp("r-oct", "luna on 2023-04-10", "del-oct", "R01");
    const octCat = catWith(octExp, ["luna", "2023-04-10"]);
    const octObsRes = admitGroundedObservation(octCat, {
      observation_id: "oct", task_revision: "rev-plan", root_id: octExp.root_id, source_version: octExp.source_version, content_digest: octExp.content_digest,
      mention_span_id: requireHostSpan(octCat, "luna").span_id, canonical_key: "luna", subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "interval", start_iso: "2023-04-10T00:00:00Z", end_iso: "2023-04-10T23:59:59Z", time_span_id: requireHostSpan(octCat, "2023-04-10").span_id }
    });
    const novExp = makeExp("r-nov", "luna undated", "del-nov", "R02");
    const novObs = admitObs(catWith(novExp, ["luna"]), "nov", "luna");
    if (octObsRes.status !== "admitted") throw new Error("admit failed");
    const winPlan = planTaskObservations({
      contract: winContract, reduction: reduceTaskEvidence({ contract: winContract, observations: [octObsRes.observation, novObs] }),
      observations: [octObsRes.observation, novObs], exposures: [octExp, novExp],
      directory_entries: [{ label: "D-nov", delivery_id: "del-dnov", line: "luna date" }]
    });
    expect(winPlan.gaps.some((g) => g.missing_distinction === "temporal_qualification")).toBe(true);
  });

  it("closes Sol High static soundness checks: disjoint interval clamping, aliasMap incumbent, mid-projection cancel incumbent, numeric compat_keys", () => {
    const djExp = makeExp("r-dj", `aaaaaXbbbbb${".".repeat(20)}`, "del-dj", "DJ"), djCat = catWith(djExp, ["aaaaa", "bbbbb"]);
    const djCand: PackCandidatePassage = { candidate_id: "DJ", root_id: djExp.root_id, source_version: djExp.source_version, content_digest: djExp.content_digest, label: "DJ", intervals: [{ workspace_id: djExp.workspace_id, root_id: djExp.root_id, source_version: djExp.source_version, content_digest: djExp.content_digest, start_byte: 0, end_byte: 5 }, { workspace_id: djExp.workspace_id, root_id: djExp.root_id, source_version: djExp.source_version, content_digest: djExp.content_digest, start_byte: 6, end_byte: 11 }], unlocked_component_ids: [], obligation_ids: [], access_position: 0 };
    const djRes = selectJointIntervalUnionPack({ candidates: [djCand], max_slots: 1, max_source_bytes: 50, task_context: { contract: contractFor({ kind: "exact_count" }), observations: [admitObs(djCat, "dj1", "aaaaa"), admitObs(djCat, "dj2", "bbbbb")], exposures: [djExp], max_window_bytes: 11, max_windows_per_exposure: 1 }, meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 }) });
    expect(djRes.projected_windows?.DJ?.text).not.toContain("X");
    expect(djRes.projected_windows?.DJ?.fragments).toHaveLength(2);

    const alExp = makeExp("r-al", `dog alpha${".".repeat(40)}witness B!=C`, "del-al", "R01"), alCat = catWith(alExp, ["dog alpha", "witness B!=C"]);
    const alObs1 = admitObs(alCat, "ao1", "dog alpha"), alObsB = admitObs(catWith(makeExp("r-alb", "dog b"), ["dog b"]), "aoB", "dog b"), alObsC = admitObs(catWith(makeExp("r-alc", "cat c"), ["cat c"]), "aoC", "cat c");
    const alDiff = admitGroundedDifferenceEdge({ edge_id: "al-bc", left_observation_id: "aoB", right_observation_id: "aoC", supporting_spans: [requireHostSpan(alCat, "witness B!=C")], epistemic_status: "structural_exact" }, [alObsB, alObsC], [alCat]);
    const alCand: PackCandidatePassage = { candidate_id: "R01", root_id: alExp.root_id, source_version: alExp.source_version, content_digest: alExp.content_digest, intervals: [{ workspace_id: alExp.workspace_id, root_id: alExp.root_id, source_version: alExp.source_version, content_digest: alExp.content_digest, start_byte: 0, end_byte: alExp.end_byte }], unlocked_component_ids: [], obligation_ids: [], access_position: 0 };
    const colCand: PackCandidatePassage = { candidate_id: "R01__obs", root_id: "r-al-col", source_version: "v1", content_digest: "dig-col", intervals: [{ workspace_id: alExp.workspace_id, root_id: "r-al-col", source_version: "v1", content_digest: "dig-col", start_byte: 0, end_byte: 13 }], unlocked_component_ids: [], obligation_ids: [], access_position: 1 };
    const alRes = selectJointIntervalUnionPack({ candidates: [alCand, colCand], max_slots: 1, max_source_bytes: 12, incumbent_candidate_ids: ["R01"], task_context: { contract: contractFor({ kind: "exact_count" }), observations: [alObs1, alObsB, alObsC], difference_edges: [alDiff], exposures: [alExp], max_window_bytes: 20, max_windows_per_exposure: 2 }, meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 }) });
    expect(alRes.selected_candidate_ids).toEqual(["R01"]);
    let cCalls = 0;
    const cancRes = selectJointIntervalUnionPack({ candidates: [alCand], max_slots: 1, max_source_bytes: 100, incumbent_candidate_ids: ["R01"], task_context: { contract: contractFor({ kind: "exact_count" }), observations: [alObs1], exposures: [alExp], max_window_bytes: 20 }, meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 }), cancelled: () => { cCalls += 1; return cCalls >= 2; } });
    expect(cancRes.anytime_bounds?.stop_reason).toBe("cancelled");
    expect(cancRes.selected_candidate_ids).toEqual(["R01"]);

    const famExp = makeExp("r-fam7", "family 7 undated"), clubExp = makeExp("r-club7", "club 7 on 2023-05-10"), clubCat = catWith(clubExp, ["club 7", "2023-05-10"]);
    const famObs = admitObs(catWith(famExp, ["family 7"]), "fam7", "family 7", "true", ["7"]);
    const clubRes = admitGroundedObservation(clubCat, { observation_id: "club7", task_revision: "rev-plan", root_id: clubExp.root_id, source_version: clubExp.source_version, content_digest: clubExp.content_digest, mention_span_id: requireHostSpan(clubCat, "club 7").span_id, canonical_key: "club 7", compatibility_keys: ["7"], subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "interval", start_iso: "2023-05-10T00:00:00Z", end_iso: "2023-05-10T23:59:59Z", time_span_id: requireHostSpan(clubCat, "2023-05-10").span_id } });
    if (clubRes.status !== "admitted") throw new Error(clubRes.reason);
    const wContract: TaskContract = { ...contractFor({ kind: "exact_count" }), temporal_requirement: { kind: "within_window", start_iso: "2023-05-01T00:00:00Z", end_iso: "2023-05-31T23:59:59Z", interpretation_clock: "2023-05-31T23:59:59Z" } };
    expect(planTaskObservations({ contract: wContract, reduction: reduceTaskEvidence({ contract: wContract, observations: [famObs, clubRes.observation] }), observations: [famObs, clubRes.observation], exposures: [famExp, clubExp] }).gaps.some((g) => g.missing_distinction === "temporal_qualification")).toBe(true);
  });
});
