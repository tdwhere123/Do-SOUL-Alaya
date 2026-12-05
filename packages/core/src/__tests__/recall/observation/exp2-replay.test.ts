import {
  SourceSemanticResourceLedger,
  type GroundedObservation,
  type HostSpanCatalog,
  type PackCandidatePassage,
  type ScopeCertificate,
  type ScopeExtractionReceipt,
  type ScopeInventoryPin,
  type SourceExposureDescriptor,
  type TaskContract
} from "@do-soul/alaya-protocol";
import { describe, expect, it } from "vitest";
import {
  admitGroundedDifferenceEdge,
  admitGroundedEqualityEdge,
  admitGroundedObservation,
  computeExtractionCoverageDigest,
  computeInventoryManifestDigest,
  issueHostSpanCatalog,
  planTaskObservations,
  reduceTaskEvidence,
  requireHostSpan,
  retractRootObservations,
  selectJointIntervalUnionPack
} from "../../../index.js";

function makeExp(root_id: string, text: string, opts?: { recorded_at?: string; speaker?: string; delivery_id?: string; label?: string }): SourceExposureDescriptor {
  return {
    workspace_id: "ws-exp2",
    root_id,
    source_version: "v1",
    content_digest: `dig-${root_id}`,
    start_byte: 0,
    end_byte: Buffer.byteLength(text, "utf8"),
    text,
    ...(opts?.recorded_at === undefined ? {} : { recorded_at: opts.recorded_at }),
    ...(opts?.speaker === undefined ? {} : { turn_attribution: { speaker: opts.speaker, host_role: "user" } }),
    ...(opts?.delivery_id !== undefined && opts?.label !== undefined ? { delivery_slot: { delivery_id: opts.delivery_id, label: opts.label } } : {})
  };
}

function spanCatalog(exp: SourceExposureDescriptor, subs: readonly string[]): HostSpanCatalog {
  return issueHostSpanCatalog(exp, {
    requested_subspans: subs.map((s) => {
      const idx = exp.text.indexOf(s);
      if (idx < 0) throw new Error(`missing substring ${s}`);
      const rel_start = Buffer.byteLength(exp.text.slice(0, idx), "utf8");
      return { rel_start, rel_end: rel_start + Buffer.byteLength(s, "utf8") };
    })
  });
}

function admit(cat: HostSpanCatalog, taskRevision: string, id: string, sub: string, opts: Partial<{
  subject_match: GroundedObservation["subject_match"];
  realization_state: GroundedObservation["realization_state"];
  canonical_key: string;
  compatibility_keys: readonly string[];
  temporal: { start_iso: string; end_iso: string; time_sub: string };
}> = {}): GroundedObservation {
  const res = admitGroundedObservation(cat, {
    observation_id: id,
    task_revision: taskRevision,
    root_id: cat.exposure.root_id,
    source_version: cat.exposure.source_version,
    content_digest: cat.exposure.content_digest,
    mention_span_id: requireHostSpan(cat, sub).span_id,
    caller_quote: sub,
    canonical_key: opts.canonical_key ?? sub,
    compatibility_keys: opts.compatibility_keys ?? [],
    subject_match: opts.subject_match ?? "true",
    category_match: "true",
    realization_state: opts.realization_state ?? "realized_current",
    temporal_reading: opts.temporal === undefined
      ? { kind: "undated" }
      : { kind: "interval", start_iso: opts.temporal.start_iso, end_iso: opts.temporal.end_iso, time_span_id: requireHostSpan(cat, opts.temporal.time_sub).span_id }
  });
  if (res.status !== "admitted") throw new Error(res.reason);
  return res.observation;
}

function buildCert(domain_id: string, task_revision: string, exposures: readonly SourceExposureDescriptor[], observations: readonly GroundedObservation[]): ScopeCertificate {
  const pins: ScopeInventoryPin[] = exposures.map((e) => ({
    workspace_id: e.workspace_id,
    root_id: e.root_id,
    source_version: e.source_version,
    content_digest: e.content_digest,
    byte_length: e.end_byte
  }));
  const receipts: ScopeExtractionReceipt[] = exposures.map((e) => ({
    workspace_id: e.workspace_id,
    root_id: e.root_id,
    source_version: e.source_version,
    content_digest: e.content_digest,
    covered_intervals: [[e.start_byte, e.end_byte]],
    observation_ids: observations.filter((o) => o.workspace_id === e.workspace_id && o.root_id === e.root_id).map((o) => o.observation_id)
  }));
  return {
    status: "exhausted_under_contract",
    domain_id,
    task_revision,
    manifest_digest: computeInventoryManifestDigest(pins),
    inventory_pins: pins,
    observed_coverage_digest: computeExtractionCoverageDigest(receipts),
    extraction_receipts: receipts,
    closure_basis: "complete_authorized_inventory",
    conditional_on_extraction: true
  };
}

describe("EXP2 3-case representation & selection replay ($0.00)", () => {
  it("conv-26:53 pets: recovers Luna, Oliver, Bailey while excluding Caroline's Oscar", () => {
    const rev = "conv26-rev1";
    const r17 = makeExp("conv26-r17", "User: Melanie: Luna and Oliver! They are so sweet and playful - they really liven up the house!", {
      recorded_at: "2023-07-12T16:33:00.000Z", speaker: "Melanie", delivery_id: "d-r17", label: "R17"
    });
    const r08 = makeExp("conv26-r08", "User: Melanie: Yeah, it's normal to be both excited and nervous with a big decision. And thanks for asking, they're good- we got another cat named Bailey too. Here's a pic of Oliver. Can you show me one of Oscar?", {
      recorded_at: "2023-08-23T15:31:00.000Z", speaker: "Melanie", delivery_id: "d-r08", label: "R08"
    });
    const cat17 = spanCatalog(r17, ["Luna", "Oliver"]);
    const cat08 = spanCatalog(r08, ["Bailey", "Oliver", "Oscar"]);
    const luna = admit(cat17, rev, "m-luna", "Luna");
    const oliver17 = admit(cat17, rev, "m-oliver-17", "Oliver");
    const bailey = admit(cat08, rev, "m-bailey", "Bailey");
    const oliver08 = admit(cat08, rev, "m-oliver-08", "Oliver");
    const oscar = admit(cat08, rev, "m-oscar", "Oscar", { subject_match: "false" });
    const allObs = [luna, oliver17, bailey, oliver08, oscar];
    const eqOliver = admitGroundedEqualityEdge({ edge_id: "eq-oliver", left_observation_id: "m-oliver-17", right_observation_id: "m-oliver-08", epistemic_status: "structural_exact" }, allObs, [cat17, cat08]);
    const diffs = [
      admitGroundedDifferenceEdge({ edge_id: "d-lo", left_observation_id: "m-luna", right_observation_id: "m-oliver-17", epistemic_status: "structural_exact" }, allObs, [cat17]),
      admitGroundedDifferenceEdge({ edge_id: "d-lb", left_observation_id: "m-luna", right_observation_id: "m-bailey", epistemic_status: "structural_exact" }, allObs, [cat17, cat08]),
      admitGroundedDifferenceEdge({ edge_id: "d-ob", left_observation_id: "m-oliver-08", right_observation_id: "m-bailey", epistemic_status: "structural_exact" }, allObs, [cat08])
    ];
    const contract: TaskContract = {
      contract_version: 1,
      task_revision: rev,
      query_digest: "conv26-q",
      objective: { kind: "enumerate" },
      subject_requirement: "attributed_match",
      temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"],
      declared_scope: { domain_id: "conv-26:53", scope_kind: "frozen_authorized_subset" }
    };
    const res = reduceTaskEvidence({
      contract,
      observations: allObs,
      equality_edges: [eqOliver],
      difference_edges: diffs,
      scope_certificate: buildCert("conv-26:53", rev, [r17, r08], allObs)
    });
    expect(res.semantic_status).toBe("certified_complete");
    expect(res.observed_count_bounds.min).toBe(3);
    expect(res.task_answer_bounds.singleton_answer).toEqual(["Bailey", "Luna", "Oliver"]);
  });

  it("46a3abf7 tanks: contracts repeated tank descriptions, separates unrealized quarantine plan, and rejects bare '1'", () => {
    const rev = "tank-rev1";
    const r01 = makeExp("tank-r01", "User: I've also been taking care of a small 1-gallon tank that I set up for a friend's kid, and 1 other note.", { recorded_at: "2023-05-21T12:06:00.000Z" });
    const r02 = makeExp("tank-r02", "User: My old tank was a 5-gallon one that I got from my cousin, and I kept a solitary betta fish named Finley. I've since set up a new 20-gallon community tank.", { recorded_at: "2023-05-23T08:19:00.000Z" });
    const r03 = makeExp("tank-r03", "User: I'm thinking about setting up a separate quarantine tank for my new fish before introducing them to my main tank.", { recorded_at: "2023-05-23T08:19:00.000Z" });
    const r04 = makeExp("tank-r04", "User: By the way, I've finally set up my 20-gallon freshwater community tank, which I've named \"Amazonia\".", { recorded_at: "2023-05-27T05:14:00.000Z" });
    const r06 = makeExp("tank-r06", "User: I have a 5-gallon tank with a solitary betta fish named Finley, which I got from my cousin.", { recorded_at: "2023-05-23T08:19:00.000Z" });

    const cat01 = spanCatalog(r01, ["1-gallon tank", "1"]);
    const cat02 = spanCatalog(r02, ["5-gallon one", "20-gallon community tank"]);
    const cat03 = spanCatalog(r03, ["quarantine tank"]);
    const cat04 = spanCatalog(r04, ["20-gallon freshwater community tank"]);
    const cat06 = spanCatalog(r06, ["5-gallon tank"]);

    const bare1 = admitGroundedObservation(cat01, {
      observation_id: "t-bare1",
      task_revision: rev,
      root_id: "tank-r01",
      source_version: "v1",
      content_digest: "dig-tank-r01",
      mention_span_id: requireHostSpan(cat01, "1").span_id,
      subject_match: "true",
      category_match: "true",
      realization_state: "realized_current",
      temporal_reading: { kind: "undated" }
    });
    expect(bare1).toMatchObject({ status: "rejected", reason: "count_numeral_without_referent" });

    const t1 = admit(cat01, rev, "t1", "1-gallon tank", { canonical_key: "1-gallon tank" });
    const t5a = admit(cat02, rev, "t5a", "5-gallon one", { canonical_key: "5-gallon Finley tank", realization_state: "realized_historical" });
    const t20a = admit(cat02, rev, "t20a", "20-gallon community tank", { canonical_key: "20-gallon community tank" });
    const tq = admit(cat03, rev, "tq", "quarantine tank", { realization_state: "planned_or_hypothetical" });
    const t20b = admit(cat04, rev, "t20b", "20-gallon freshwater community tank", { canonical_key: "20-gallon community tank" });
    const t5b = admit(cat06, rev, "t5b", "5-gallon tank", { canonical_key: "5-gallon Finley tank", realization_state: "realized_historical" });

    const obs = [t1, t5a, t20a, tq, t20b, t5b];
    const eqs = [
      admitGroundedEqualityEdge({ edge_id: "eq-5", left_observation_id: "t5a", right_observation_id: "t5b", epistemic_status: "structural_exact" }, obs, [cat02, cat06]),
      admitGroundedEqualityEdge({ edge_id: "eq-20", left_observation_id: "t20a", right_observation_id: "t20b", epistemic_status: "structural_exact" }, obs, [cat02, cat04])
    ];
    const diffs = [
      admitGroundedDifferenceEdge({ edge_id: "d-1-5", left_observation_id: "t1", right_observation_id: "t5a", epistemic_status: "structural_exact" }, obs, [cat01, cat02]),
      admitGroundedDifferenceEdge({ edge_id: "d-1-20", left_observation_id: "t1", right_observation_id: "t20a", epistemic_status: "structural_exact" }, obs, [cat01, cat02]),
      admitGroundedDifferenceEdge({ edge_id: "d-5-20", left_observation_id: "t5a", right_observation_id: "t20a", epistemic_status: "structural_exact" }, obs, [cat02])
    ];

    const res = reduceTaskEvidence({
      contract: {
        contract_version: 1,
        task_revision: rev,
        query_digest: "tank-q",
        objective: { kind: "exact_count" },
        subject_requirement: "attributed_match",
        temporal_requirement: { kind: "any" },
        allowed_realization_states: ["realized_current", "realized_historical"],
        declared_scope: { domain_id: "46a3abf7", scope_kind: "frozen_authorized_subset" }
      },
      observations: obs,
      equality_edges: eqs,
      difference_edges: diffs,
      scope_certificate: buildCert("46a3abf7", rev, [r01, r02, r03, r04, r06], obs)
    });
    expect(res.semantic_status).toBe("certified_complete");
    expect(res.observed_count_bounds).toMatchObject({ min: 3, max: 3, bound_status: "exact_chromatic", feasible_counts: [3] });
    expect(res.task_answer_bounds.singleton_answer).toBe(3);

    const conflictEq = admitGroundedEqualityEdge({ edge_id: "eq-conflict", left_observation_id: "t1", right_observation_id: "t5a", epistemic_status: "structural_exact" }, obs, [cat01, cat02]);
    const conflicted = reduceTaskEvidence({
      contract: {
        contract_version: 1,
        task_revision: rev,
        query_digest: "tank-q",
        objective: { kind: "exact_count" },
        subject_requirement: "attributed_match",
        temporal_requirement: { kind: "any" },
        allowed_realization_states: ["realized_current", "realized_historical"],
        declared_scope: { domain_id: "46a3abf7", scope_kind: "frozen_authorized_subset" }
      },
      observations: obs,
      equality_edges: [...eqs, conflictEq],
      difference_edges: diffs
    });
    expect(conflicted.semantic_status).toBe("model_conflict");
    expect(conflicted.conflicts[0]?.kind).toBe("internal_equality_difference_conflict");
  });

  it("60159905 dinner: rejects '足球赛' quote, tracks Mike BBQ undated until R22 arrives, DRed-withdraws/restores, and packs {R02,R20,R22} in 1,067 B <= 1,093 B", () => {
    const rev = "60159905-rev1";
    const p01 = "User: Tell me about fun summer outdoor party ideas for friends.";
    const p02 = "User: That's great! I think I'll have a mix of grilled and non-grilled dishes to cater to different tastes. By the way, I've also had experience with dinner parties that are more low-key, like the ones we had at Alex's place yesterday, where we had a potluck and tried out different cuisines from around the world, and also at Mike's place, where we had a BBQ and watched a football game together. Do you have any tips on how to make the party more interactive and engaging for guests?";
    const p03 = "User: Maybe we could add board games and trivia questions for dessert.";
    const p20 = "User: I'm looking for some Italian recipe ideas for a dinner party I'm hosting soon. I attended a lovely Italian feast at Sarah's place last week, and it inspired me to try out some new dishes. Do you have any recommendations for a beginner like me?";
    const p22 = "User: I love these ideas! I'm definitely going to consider the Global Street Food theme. By the way, I've also had a great experience with a BBQ theme, like the one we had at Mike's place two weeks ago, where we watched a football game together. Do you have any BBQ recipe ideas that would fit well with the Global Street Food theme?";

    expect(Buffer.byteLength(p02, "utf8") + Buffer.byteLength(p20, "utf8") + Buffer.byteLength(p22, "utf8")).toBe(1067);

    const r01 = makeExp("d-r01", p01, { delivery_id: "del-01", label: "R01" });
    const r02 = makeExp("d-r02", p02, { recorded_at: "2023-05-21T19:16:00.000Z", delivery_id: "del-02", label: "R02" });
    const r03 = makeExp("d-r03", p03, { delivery_id: "del-03", label: "R03" });
    const r20 = makeExp("d-r20", p20, { recorded_at: "2023-05-22T10:28:00.000Z", delivery_id: "del-20", label: "R20" });
    const r22 = makeExp("d-r22", p22, { recorded_at: "2023-05-21T19:16:00.000Z", delivery_id: "del-22", label: "R22" });

    const cat02 = spanCatalog(r02, ["Alex's place yesterday", "yesterday", "Mike's place, where we had a BBQ and watched a football game together", "football game"]);
    const cat20 = spanCatalog(r20, ["Italian feast at Sarah's place last week", "last week"]);
    const cat22 = spanCatalog(r22, ["Mike's place two weeks ago", "two weeks ago"]);

    const badQuote = admitGroundedObservation(cat02, {
      observation_id: "bad-quote",
      task_revision: rev,
      root_id: "d-r02",
      source_version: "v1",
      content_digest: "dig-d-r02",
      mention_span_id: requireHostSpan(cat02, "football game").span_id,
      caller_quote: "足球赛",
      subject_match: "true",
      category_match: "true",
      realization_state: "realized_current",
      temporal_reading: { kind: "undated" }
    });
    expect(badQuote).toMatchObject({ status: "rejected", reason: "quote_mismatch" });

    const alex = admit(cat02, rev, "ev-alex", "Alex's place yesterday", {
      temporal: { start_iso: "2023-05-20T00:00:00.000Z", end_iso: "2023-05-20T23:59:59.000Z", time_sub: "yesterday" }
    });
    const mike02 = admit(cat02, rev, "ev-mike-02", "Mike's place, where we had a BBQ and watched a football game together", {
      compatibility_keys: ["Mike", "BBQ", "football game"]
    });
    const sarah = admit(cat20, rev, "ev-sarah", "Italian feast at Sarah's place last week", {
      temporal: { start_iso: "2023-05-12T00:00:00.000Z", end_iso: "2023-05-18T23:59:59.000Z", time_sub: "last week" }
    });
    const mike22 = admit(cat22, rev, "ev-mike-22", "Mike's place two weeks ago", {
      compatibility_keys: ["Mike", "BBQ", "football game"],
      temporal: { start_iso: "2023-05-07T00:00:00.000Z", end_iso: "2023-05-07T23:59:59.000Z", time_sub: "two weeks ago" }
    });

    const contract: TaskContract = {
      contract_version: 1,
      task_revision: rev,
      query_digest: "60159905-q",
      query_tokens: ["dinner", "parties", "month"],
      objective: { kind: "exact_count" },
      subject_requirement: "attributed_match",
      temporal_requirement: {
        kind: "within_window",
        start_iso: "2023-05-01T00:00:00.000Z",
        end_iso: "2023-05-23T00:00:00.000Z",
        interpretation_clock: "2023-05-23T12:00:00.000Z"
      },
      allowed_realization_states: ["realized_current", "realized_historical"],
      declared_scope: { domain_id: "60159905", scope_kind: "open_corpus" }
    };

    const preObs = [alex, mike02, sarah];
    const preDiff = admitGroundedDifferenceEdge({ edge_id: "d-as", left_observation_id: "ev-alex", right_observation_id: "ev-sarah", epistemic_status: "structural_exact" }, preObs, [cat02, cat20]);
    const preRed = reduceTaskEvidence({ contract, observations: preObs, difference_edges: [preDiff] });
    expect(preRed.observed_count_bounds.min).toBe(2);
    expect(preRed.observed_count_bounds.max).toBe(3);
    expect(preRed.qualification_residual.ambiguous_or_undated_temporal_ids).toEqual(["ev-mike-02"]);
    const prePlan = planTaskObservations({
      contract,
      reduction: preRed,
      observations: preObs,
      exposures: [r02, r20],
      directory_entries: [{ label: "R22", line: "Mike BBQ theme football game", delivery_id: "del-22" }]
    });
    expect(prePlan.gaps.some((g) => g.missing_distinction === "temporal_qualification" && g.evidence_weight === 0)).toBe(true);

    const fullObs = [alex, mike02, sarah, mike22];
    const eqMike = admitGroundedEqualityEdge({ edge_id: "eq-mike", left_observation_id: "ev-mike-02", right_observation_id: "ev-mike-22", epistemic_status: "structural_exact" }, fullObs, [cat02, cat22]);
    const fullDiffs = [
      preDiff,
      admitGroundedDifferenceEdge({ edge_id: "d-am", left_observation_id: "ev-alex", right_observation_id: "ev-mike-02", epistemic_status: "structural_exact" }, fullObs, [cat02]),
      admitGroundedDifferenceEdge({ edge_id: "d-sm", left_observation_id: "ev-sarah", right_observation_id: "ev-mike-22", epistemic_status: "structural_exact" }, fullObs, [cat20, cat22])
    ];
    const fullRed = reduceTaskEvidence({ contract, observations: fullObs, equality_edges: [eqMike], difference_edges: fullDiffs });
    expect(fullRed.observed_count_bounds).toMatchObject({ min: 3, max: 3, bound_status: "exact_chromatic", feasible_counts: [3] });
    expect(fullRed.qualification_residual.ambiguous_or_undated_temporal_ids).toEqual([]);

    const withdrawn = retractRootObservations({ observations: fullObs, equality_edges: [eqMike], difference_edges: fullDiffs }, "d-r22");
    const afterWithdraw = reduceTaskEvidence({
      contract,
      observations: withdrawn.observations,
      equality_edges: withdrawn.equality_edges,
      difference_edges: withdrawn.difference_edges
    });
    expect(afterWithdraw.observed_count_bounds.min).toBe(2);
    expect(afterWithdraw.observed_count_bounds.max).toBe(3);
    expect(afterWithdraw.qualification_residual.ambiguous_or_undated_temporal_ids).toEqual(["ev-mike-02"]);

    const restored = reduceTaskEvidence({ contract, observations: fullObs, equality_edges: [eqMike], difference_edges: fullDiffs });
    expect(restored.observed_count_bounds).toMatchObject({ min: 3, max: 3, bound_status: "exact_chromatic", feasible_counts: [3] });

    const toCand = (exp: SourceExposureDescriptor, pos: number, cid: string): PackCandidatePassage => ({
      candidate_id: cid,
      root_id: exp.root_id,
      source_version: exp.source_version,
      content_digest: exp.content_digest,
      label: exp.delivery_slot?.label,
      intervals: [{ root_id: exp.root_id, source_version: exp.source_version, content_digest: exp.content_digest, start_byte: 0, end_byte: exp.end_byte }],
      unlocked_component_ids: [],
      obligation_ids: [],
      access_position: pos
    });
    const packed = selectJointIntervalUnionPack({
      candidates: [toCand(r01, 0, "R01"), toCand(r02, 1, "R02"), toCand(r03, 2, "R03"), toCand(r20, 3, "R20"), toCand(r22, 4, "R22")],
      max_slots: 3,
      max_source_bytes: 1093,
      task_context: { contract, observations: fullObs, equality_edges: [eqMike], difference_edges: fullDiffs },
      meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 })
    });
    expect(packed.status).toBe("optimal");
    expect([...packed.selected_candidate_ids].sort()).toEqual(["R02", "R20", "R22"]);
    expect(packed.total_slots).toBe(3);
    expect(packed.total_interval_union_bytes).toBe(1067);
    expect(packed.certified_min_distinct).toBe(3);
    expect(packed.certified_max_distinct).toBe(3);
  });
});
