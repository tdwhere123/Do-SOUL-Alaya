import { createHash } from "node:crypto";
import {
  SourceSemanticResourceLedger,
  type GroundedObservation,
  type HostSpanCatalog,
  type PackCandidatePassage,
  type ScopeCertificate,
  type SourceExposureDescriptor,
  type TaskContract
} from "@do-soul/alaya-protocol";
import { describe, expect, it } from "vitest";
import { bruteForcePackOracle } from "./pack-selection-oracle.js";
import {
  admitGroundedEqualityEdge,
  admitGroundedObservation,
  computeExtractionCoverageDigest,
  computeInventoryManifestDigest,
  issueHostSpanCatalog,
  requireHostSpan,
  selectJointIntervalUnionPack,
  type PackTaskContext
} from "../../../index.js";
import { buildSharedSignatureAndPrivCost, buildSuffixInteractionIndex } from "../../../recall/observation/pack-frontier-dominance.js";

function makeExp(root_id: string, text: string, workspace_id = "ws-dom"): SourceExposureDescriptor {
  return {
    workspace_id, root_id, source_version: "v1",
    content_digest: `sha256:${createHash("sha256").update(root_id, "utf8").digest("hex")}`,
    start_byte: 0, end_byte: Buffer.byteLength(text, "utf8"), text
  };
}

function catWith(exp: SourceExposureDescriptor, subs: readonly string[]): HostSpanCatalog {
  return issueHostSpanCatalog(exp, {
    requested_subspans: subs.map((s) => {
      const idx = exp.text.indexOf(s);
      const rel_start = Buffer.byteLength(exp.text.slice(0, idx), "utf8");
      return { rel_start, rel_end: rel_start + Buffer.byteLength(s, "utf8") };
    })
  });
}

function admitObs(
  cat: HostSpanCatalog, id: string, sub: string,
  subject_match: GroundedObservation["subject_match"] = "true", effectiveAtIso?: string, stateValue?: string
): GroundedObservation {
  const res = admitGroundedObservation(cat, {
    observation_id: id, task_revision: "rev-dom", root_id: cat.exposure.root_id,
    source_version: cat.exposure.source_version, content_digest: cat.exposure.content_digest,
    mention_span_id: requireHostSpan(cat, sub).span_id, canonical_key: sub,
    subject_match, category_match: "true", realization_state: "realized_current",
    temporal_reading: { kind: "undated" },
    ...(effectiveAtIso === undefined ? {} : { effective_at_iso: effectiveAtIso }),
    ...(stateValue === undefined ? {} : { state_value: stateValue })
  });
  if (res.status !== "admitted") throw new Error(res.reason);
  return res.observation;
}

function contractFor(objective: TaskContract["objective"]): TaskContract {
  return {
    contract_version: 1, task_revision: "rev-dom", query_digest: "qd-dom", query_tokens: ["dog"],
    objective, subject_requirement: "attributed_match", temporal_requirement: { kind: "any" },
    allowed_realization_states: ["realized_current"],
    declared_scope: { domain_id: "dom-dom", scope_kind: "open_corpus" }
  };
}

describe("WP3 Dominance Signature & Subtree Cost Bound Soundness", () => {
  const meter = () => new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 });

  it("selects the three plausible mentions ahead of a blind incumbent with three distractors", () => {
    const ids = ["R03", "R04", "R17", "R02", "R20", "R22"];
    const exposures = ids.map((id) => makeExp(id, `pet ${id}`));
    const observations = exposures.map((exp, i) => admitObs(catWith(exp, [exp.text]), exp.root_id, exp.text, i < 3 ? "false" : "unknown"));
    const candidates = exposures.map((exp, i): PackCandidatePassage => ({
      candidate_id: exp.root_id, root_id: exp.root_id, source_version: exp.source_version, content_digest: exp.content_digest,
      intervals: [{ workspace_id: exp.workspace_id, root_id: exp.root_id, source_version: exp.source_version,
        content_digest: exp.content_digest, start_byte: 0, end_byte: exp.end_byte }],
      unlocked_component_ids: [], obligation_ids: [], access_position: i
    }));
    for (const objective of [{ kind: "exact_count" }, { kind: "at_least_k", threshold_k: 3 }, { kind: "open_qa" }] as const) {
      const task_context = { contract: contractFor(objective), observations };
      const oracle = bruteForcePackOracle(candidates, 3, 100, task_context);
      const result = selectJointIntervalUnionPack({
        candidates, task_context, max_slots: 3, max_source_bytes: 100, incumbent_candidate_ids: ids.slice(0, 3), meter: meter()
      });
      expect(result.status).toBe("optimal");
      expect([...result.selected_candidate_ids].sort()).toEqual(oracle.bestIds);
      expect(result.selected_candidate_ids).toEqual(["R02", "R20", "R22"]);
      expect(result.certified_min_distinct).toBe(0);
      expect(result.certified_max_distinct).toBe(3);
    }
  });

  it("prefers temporally grounded evidence at equal open bounds and preserves the better incumbent prefix", () => {
    const exposures = ["undated", "dated", "later", "blind"].map((id) => makeExp(id, `pet ${id} today`));
    const day = "2026-01-02T00:00:00Z";
    const observations = exposures.map((exp, i): GroundedObservation => {
      const sub = `pet ${exp.root_id}`;
      const cat = catWith(exp, [sub, "today"]);
      const obs = admitObs(cat, exp.root_id, sub, i === 3 ? "false" : "unknown");
      return i === 0 ? obs : { ...obs, temporal_reading: {
        kind: "interval", start_iso: day, end_iso: day, time_span: requireHostSpan(cat, "today")
      } };
    });
    const candidates = exposures.map((exp, i): PackCandidatePassage => ({
      candidate_id: exp.root_id, root_id: exp.root_id, source_version: exp.source_version, content_digest: exp.content_digest,
      intervals: [{ workspace_id: exp.workspace_id, root_id: exp.root_id, source_version: exp.source_version,
        content_digest: exp.content_digest, start_byte: 0, end_byte: exp.end_byte }],
      unlocked_component_ids: [], obligation_ids: [], access_position: i
    }));
    const contract: TaskContract = {
      ...contractFor({ kind: "exact_count" }),
      temporal_requirement: {
        kind: "within_window", start_iso: "2026-01-01T00:00:00Z", end_iso: "2026-01-03T00:00:00Z",
        interpretation_clock: "2026-01-03T00:00:00Z"
      }
    };
    const task_context = { contract, observations };
    const oracle = bruteForcePackOracle(candidates, 2, 100, task_context);
    const result = selectJointIntervalUnionPack({ candidates, task_context, max_slots: 2, max_source_bytes: 100, meter: meter() });
    expect([...result.selected_candidate_ids].sort()).toEqual(oracle.bestIds);
    expect(result.selected_candidate_ids).toEqual(["dated", "later"]);
    const interrupted = selectJointIntervalUnionPack({
      candidates, task_context, max_slots: 2, max_source_bytes: 100, incumbent_candidate_ids: ["dated", "blind"],
      cancelled: () => true, meter: meter()
    });
    expect(interrupted.anytime_bounds?.stop_reason).toBe("cancelled");
    expect(interrupted.selected_candidate_ids).toEqual(["dated"]);
  });

  it("keeps a subtree that can combine time and realization across an equality edge", () => {
    const exposures = [makeExp("outside", "pet A yesterday"), makeExp("planned", "pet B today")];
    const cats = [catWith(exposures[0]!, ["pet A", "yesterday"]), catWith(exposures[1]!, ["pet B", "today"])];
    const observations = cats.map((cat, i): GroundedObservation => {
      const obs = admitObs(cat, `obs-${i}`, i === 0 ? "pet A" : "pet B");
      const day = i === 0 ? "2026-01-01T00:00:00Z" : "2026-01-02T00:00:00Z";
      return { ...obs, realization_state: i === 0 ? "realized_current" : "planned_or_hypothetical",
        temporal_reading: { kind: "interval", start_iso: day, end_iso: day, time_span: requireHostSpan(cat, i === 0 ? "yesterday" : "today") } };
    });
    const eq = admitGroundedEqualityEdge({
      edge_id: "eq-a-b", left_observation_id: "obs-0", right_observation_id: "obs-1", epistemic_status: "structural_exact"
    }, observations, cats);
    const candidates = exposures.map((exp, i): PackCandidatePassage => ({
      candidate_id: exp.root_id, root_id: exp.root_id, source_version: exp.source_version, content_digest: exp.content_digest,
      intervals: [{ workspace_id: exp.workspace_id, root_id: exp.root_id, source_version: exp.source_version,
        content_digest: exp.content_digest, start_byte: 0, end_byte: exp.end_byte }],
      unlocked_component_ids: [], obligation_ids: [], access_position: i
    }));
    const task_context: PackTaskContext = {
      contract: { ...contractFor({ kind: "exact_count" }), temporal_requirement: {
        kind: "within_window", start_iso: "2026-01-02T00:00:00Z", end_iso: "2026-01-03T00:00:00Z",
        interpretation_clock: "2026-01-03T00:00:00Z"
      } },
      observations, equality_edges: [eq]
    };
    const result = selectJointIntervalUnionPack({ candidates, task_context, max_slots: 2, max_source_bytes: 100, meter: meter() });
    expect([...result.selected_candidate_ids].sort()).toEqual(bruteForcePackOracle(candidates, 2, 100, task_context).bestIds);
    expect(result.certified_min_distinct).toBe(1);
    expect(result.certified_max_distinct).toBe(1);
  });

  it("preserves workspace-pinned A1 with shared suffix C3 on r1, and normalizes +08:00 vs Z instants", () => {
    const pinR1 = { workspace_id: "ws-dom", root_id: "r1", source_version: "v1", content_digest: "dig-r1" };
    const pinR2 = { workspace_id: "ws-dom", root_id: "r2", source_version: "v1", content_digest: "dig-r2" };
    const candidates: PackCandidatePassage[] = [
      { candidate_id: "A2", root_id: "r2", source_version: "v1", content_digest: "dig-r2", intervals: [{ ...pinR2, start_byte: 0, end_byte: 80 }], unlocked_component_ids: ["u-a"], obligation_ids: [], access_position: 0 },
      { candidate_id: "A1", root_id: "r1", source_version: "v1", content_digest: "dig-r1", intervals: [{ ...pinR1, start_byte: 0, end_byte: 100 }], unlocked_component_ids: ["u-a"], obligation_ids: [], access_position: 1 },
      {
        candidate_id: "C3", root_id: "r3", source_version: "v1", content_digest: "dig-r3",
        intervals: [{ ...pinR1, start_byte: 0, end_byte: 90 }, { workspace_id: "ws-dom", root_id: "r3-priv", source_version: "v1", content_digest: "dig-r3-priv", start_byte: 0, end_byte: 10 }],
        unlocked_component_ids: ["u-c"], obligation_ids: [], access_position: 2
      }
    ];
    const res = selectJointIntervalUnionPack({ candidates, max_slots: 2, max_source_bytes: 110, meter: meter() });
    expect([...res.selected_candidate_ids].sort()).toEqual(["A1", "C3"]);
    expect(res.total_interval_union_bytes).toBe(110);

    const expLate = makeExp("rlate", "dog Zeta"), expEarly = makeExp("rearly", "dog Y"), expEarlyUtc = makeExp("rearly-utc", "dog Y2");
    const obsLate = admitObs(catWith(expLate, ["dog Zeta"]), "o-late", "dog Zeta", "true", "2026-05-01T12:00:00Z", "Zeta");
    const obsEarly = admitObs(catWith(expEarly, ["dog Y"]), "o-early", "dog Y", "true", "2026-05-01T15:00:00+08:00", "Y");
    const obsEarlyUtc = admitObs(catWith(expEarlyUtc, ["dog Y2"]), "o-early-utc", "dog Y2", "true", "2026-05-01T07:00:00Z", "Y2");
    const pins = [expLate, expEarly, expEarlyUtc].map((e) => ({ workspace_id: e.workspace_id, root_id: e.root_id, source_version: e.source_version, content_digest: e.content_digest, byte_length: e.end_byte }));
    const receipts = [
      { workspace_id: "ws-dom", root_id: "rlate", source_version: "v1", content_digest: expLate.content_digest, covered_intervals: [[0, expLate.end_byte]] as const, observation_ids: ["o-late"] },
      { workspace_id: "ws-dom", root_id: "rearly", source_version: "v1", content_digest: expEarly.content_digest, covered_intervals: [[0, expEarly.end_byte]] as const, observation_ids: ["o-early"] },
      { workspace_id: "ws-dom", root_id: "rearly-utc", source_version: "v1", content_digest: expEarlyUtc.content_digest, covered_intervals: [[0, expEarlyUtc.end_byte]] as const, observation_ids: ["o-early-utc"] }
    ];
    const latestCert: ScopeCertificate = {
      status: "exhausted_under_contract", domain_id: "dom-dom", task_revision: "rev-dom",
      manifest_digest: computeInventoryManifestDigest(pins), inventory_pins: pins,
      observed_coverage_digest: computeExtractionCoverageDigest(receipts), extraction_receipts: receipts,
      closure_basis: "complete_authorized_inventory", conditional_on_extraction: true
    };
    const latestCtx: PackTaskContext = { contract: contractFor({ kind: "latest" }), observations: [obsEarly, obsEarlyUtc, obsLate], scope_certificate: latestCert };
    const mkCand = (id: string, exp: SourceExposureDescriptor, pos: number): PackCandidatePassage => ({
      candidate_id: id, root_id: exp.root_id, source_version: "v1", content_digest: exp.content_digest,
      intervals: [{ workspace_id: "ws-dom", root_id: exp.root_id, source_version: "v1", content_digest: exp.content_digest, start_byte: 0, end_byte: exp.end_byte }],
      unlocked_component_ids: [], obligation_ids: [], access_position: pos
    });
    const cEarly = mkCand("early", expEarly, 0), cEarlyUtc = mkCand("early-utc", expEarlyUtc, 1), cLate = mkCand("late", expLate, 2);
    const suffix = buildSuffixInteractionIndex([cEarly, cEarlyUtc, cLate], latestCtx);
    expect(buildSharedSignatureAndPrivCost([cEarly], new Set(["rearly"]), 3, suffix, latestCtx).key)
      .toBe(buildSharedSignatureAndPrivCost([cEarlyUtc], new Set(["rearly-utc"]), 3, suffix, latestCtx).key);
    expect(buildSharedSignatureAndPrivCost([cLate], new Set(["rlate"]), 3, suffix, latestCtx).key)
      .not.toBe(buildSharedSignatureAndPrivCost([cEarly], new Set(["rearly"]), 3, suffix, latestCtx).key);
  });

  it("keeps complementary guarded observations A(x) vs B(!x) in separate dominance buckets so B+C wins min_distinct = 1", () => {
    const expA = makeExp("r-ga", "dog Alpha " + "a".repeat(70));
    const expB = makeExp("r-gb", "dog Bravo " + "b".repeat(80));
    const expC = makeExp("r-gc", "dog Charlie " + "c".repeat(48));
    const oA = admitObs(catWith(expA, ["dog Alpha"]), "og-a", "dog Alpha", { kind: "guarded", guard: { op: "var", var_id: "x" } });
    const oB = admitObs(catWith(expB, ["dog Bravo"]), "og-b", "dog Bravo", { kind: "guarded", guard: { op: "not", arg: { op: "var", var_id: "x" } } });
    const oC = admitObs(catWith(expC, ["dog Charlie"]), "og-c", "dog Charlie", { kind: "guarded", guard: { op: "var", var_id: "x" } });
    const candidates: PackCandidatePassage[] = [expA, expB, expC].map((e, pos) => ({
      candidate_id: `G-${pos}`, root_id: e.root_id, source_version: e.source_version, content_digest: e.content_digest,
      intervals: [{ workspace_id: e.workspace_id, root_id: e.root_id, source_version: e.source_version, content_digest: e.content_digest, start_byte: 0, end_byte: e.end_byte }],
      unlocked_component_ids: [], obligation_ids: [], access_position: pos
    }));
    const res = selectJointIntervalUnionPack({
      candidates, max_slots: 2, max_source_bytes: 150,
      task_context: { contract: contractFor({ kind: "at_least_k", threshold_k: 1 }), observations: [oA, oB, oC] },
      meter: meter()
    });
    expect([...res.selected_candidate_ids].sort()).toEqual(["G-1", "G-2"]);
    expect(res.certified_min_distinct).toBe(1);
  });

  it("prefers earlier access before comparing merged interval bytes", () => {
    const expAlt = makeExp("r-alt", "dog Altdog 000001"); // 17B
    const expOv = makeExp("r-ov", "dog Ovdog 00001"); // 15B
    const oAlt = admitObs(catWith(expAlt, ["dog Altdog"]), "o-alt", "dog Altdog");
    const oOv = admitObs(catWith(expOv, ["dog Ovdog"]), "o-ov", "dog Ovdog");
    const candidates: PackCandidatePassage[] = [
      {
        candidate_id: "D-alt", root_id: expAlt.root_id, source_version: "v1", content_digest: expAlt.content_digest,
        intervals: [{ workspace_id: expAlt.workspace_id, root_id: expAlt.root_id, source_version: "v1", content_digest: expAlt.content_digest, start_byte: 0, end_byte: 17 }],
        unlocked_component_ids: ["u-1"], obligation_ids: [], access_position: 0
      },
      {
        candidate_id: "C-ov", root_id: expOv.root_id, source_version: "v1", content_digest: expOv.content_digest,
        // Overlapping intervals sum to 10 + 13 = 23B > 17B, while exact union is 15B < 17B
        intervals: [
          { workspace_id: expOv.workspace_id, root_id: expOv.root_id, source_version: "v1", content_digest: expOv.content_digest, start_byte: 0, end_byte: 10 },
          { workspace_id: expOv.workspace_id, root_id: expOv.root_id, source_version: "v1", content_digest: expOv.content_digest, start_byte: 2, end_byte: 15 }
        ],
        unlocked_component_ids: ["u-2"], obligation_ids: [], access_position: 1
      }
    ];
    for (const objective of [{ kind: "at_least_k", threshold_k: 1 }, { kind: "enumerate" }, { kind: "latest" }, { kind: "open_qa" }] as const) {
      const task_context = { contract: contractFor(objective), observations: [oAlt, oOv] };
      const earlier = selectJointIntervalUnionPack({
        candidates, max_slots: 1, max_source_bytes: 50, task_context, incumbent_candidate_ids: ["C-ov"], meter: meter()
      });
      expect(earlier.selected_candidate_ids).toEqual(["D-alt"]);
      const smaller = selectJointIntervalUnionPack({
        candidates: candidates.map((c) => ({ ...c, access_position: 0 })),
        max_slots: 1, max_source_bytes: 50, task_context, incumbent_candidate_ids: ["D-alt"], meter: meter()
      });
      expect(smaller.selected_candidate_ids).toEqual(["C-ov"]);
      expect(smaller.total_interval_union_bytes).toBe(15);
    }
  });

  it("disables shared-source dominance pruning under custom fit_pack so B+C is not pruned when A+C is rejected", () => {
    const candidates: PackCandidatePassage[] = [
      {
        candidate_id: "A", root_id: "r-a", source_version: "v1", content_digest: "dig-a",
        intervals: [{ workspace_id: "ws-dom", root_id: "r-a", source_version: "v1", content_digest: "dig-a", start_byte: 0, end_byte: 10 }],
        unlocked_component_ids: ["u-1"], obligation_ids: [], access_position: 0
      },
      {
        candidate_id: "B", root_id: "r-b", source_version: "v1", content_digest: "dig-b",
        intervals: [{ workspace_id: "ws-dom", root_id: "r-b", source_version: "v1", content_digest: "dig-b", start_byte: 0, end_byte: 10 }],
        unlocked_component_ids: ["u-1"], obligation_ids: [], access_position: 1
      },
      {
        candidate_id: "C", root_id: "r-c", source_version: "v1", content_digest: "dig-c",
        intervals: [{ workspace_id: "ws-dom", root_id: "r-c", source_version: "v1", content_digest: "dig-c", start_byte: 0, end_byte: 10 }],
        unlocked_component_ids: ["u-2"], obligation_ids: [], access_position: 2
      }
    ];
    const res = selectJointIntervalUnionPack({
      candidates,
      max_slots: 2,
      max_source_bytes: 100,
      fit_pack: (selected) => !(selected.some((c) => c.candidate_id === "A") && selected.some((c) => c.candidate_id === "C")),
      meter: meter()
    });
    expect([...res.selected_candidate_ids].sort()).toEqual(["B", "C"]);
    expect(res.anytime_bounds).toMatchObject({
      lower_bound_L: 2,
      upper_bound_U: 2,
      stop_reason: "optimal_exhausted",
      encoder_fit_verified: true
    });
  });

  it("explores extensions of fit_pack-rejected prefixes so [B, C] is found when [B] is rejected", () => {
    const candidates: PackCandidatePassage[] = [
      {
        candidate_id: "A", root_id: "r-na", source_version: "v1", content_digest: "dig-na",
        intervals: [{ workspace_id: "ws-dom", root_id: "r-na", source_version: "v1", content_digest: "dig-na", start_byte: 0, end_byte: 10 }],
        unlocked_component_ids: ["u-1"], obligation_ids: [], access_position: 0
      },
      {
        candidate_id: "B", root_id: "r-nb", source_version: "v1", content_digest: "dig-nb",
        intervals: [{ workspace_id: "ws-dom", root_id: "r-nb", source_version: "v1", content_digest: "dig-nb", start_byte: 0, end_byte: 10 }],
        unlocked_component_ids: ["u-1"], obligation_ids: [], access_position: 1
      },
      {
        candidate_id: "C", root_id: "r-nc", source_version: "v1", content_digest: "dig-nc",
        intervals: [{ workspace_id: "ws-dom", root_id: "r-nc", source_version: "v1", content_digest: "dig-nc", start_byte: 0, end_byte: 10 }],
        unlocked_component_ids: ["u-2"], obligation_ids: [], access_position: 2
      }
    ];
    const res = selectJointIntervalUnionPack({
      candidates,
      max_slots: 2,
      max_source_bytes: 100,
      fit_pack: (selected) => selected.map((c) => c.candidate_id).sort().join(",") === "B,C",
      meter: meter()
    });
    expect([...res.selected_candidate_ids].sort()).toEqual(["B", "C"]);
    expect(res.anytime_bounds).toMatchObject({
      lower_bound_L: 2,
      upper_bound_U: 2,
      stop_reason: "optimal_exhausted",
      encoder_fit_verified: true
    });
  });

  it("retains committed len=1 incumbent prefix when prefix len=2 exhausts the resource ledger", () => {
    const candidates: PackCandidatePassage[] = [
      {
        candidate_id: "A", root_id: "r-ia", source_version: "v1", content_digest: "dig-ia",
        intervals: [{ workspace_id: "ws-dom", root_id: "r-ia", source_version: "v1", content_digest: "dig-ia", start_byte: 0, end_byte: 10 }],
        unlocked_component_ids: ["u-1"], obligation_ids: [], access_position: 0
      },
      {
        candidate_id: "B", root_id: "r-ib", source_version: "v1", content_digest: "dig-ib",
        intervals: [{ workspace_id: "ws-dom", root_id: "r-ib", source_version: "v1", content_digest: "dig-ib", start_byte: 0, end_byte: 10 }],
        unlocked_component_ids: ["u-2"], obligation_ids: [], access_position: 1
      }
    ];
    const tightMeter = new SourceSemanticResourceLedger({ work_units: 1000, memory_bytes: 5_000_000 });
    const res = selectJointIntervalUnionPack({
      candidates,
      max_slots: 2,
      max_source_bytes: 100,
      incumbent_candidate_ids: ["A", "B"],
      fit_pack: (selected, m) => {
        m.charge(selected.length >= 2 ? 1000 : 10, 0, "tight incumbent fit");
        return true;
      },
      meter: tightMeter
    });
    expect(res.status).toBe("incumbent_retained_on_exhaustion");
    expect(res.selected_candidate_ids).toEqual(["A"]);
    expect(res.used_incumbent_fallback).toBe(true);
    expect(res.anytime_bounds).toMatchObject({
      lower_bound_L: 1,
      stop_reason: "budget_interrupted",
      encoder_fit_verified: true
    });
    expect(res.anytime_bounds!.lower_bound_L).toBeLessThanOrEqual(res.anytime_bounds!.upper_bound_U);
  });

  it("does not collide paidFitCache keys between candidate_id ['B\\u0000C'] and pair ['B', 'C']", () => {
    const candidates: PackCandidatePassage[] = [
      {
        candidate_id: "B\u0000C", root_id: "r-nu0", source_version: "v1", content_digest: "dig-nu0",
        intervals: [{ workspace_id: "ws-dom", root_id: "r-nu0", source_version: "v1", content_digest: "dig-nu0", start_byte: 0, end_byte: 10 }],
        unlocked_component_ids: ["u-1", "u-2"], obligation_ids: [], access_position: 0
      },
      {
        candidate_id: "B", root_id: "r-nu1", source_version: "v1", content_digest: "dig-nu1",
        intervals: [{ workspace_id: "ws-dom", root_id: "r-nu1", source_version: "v1", content_digest: "dig-nu1", start_byte: 0, end_byte: 10 }],
        unlocked_component_ids: ["u-1"], obligation_ids: [], access_position: 1
      },
      {
        candidate_id: "C", root_id: "r-nu2", source_version: "v1", content_digest: "dig-nu2",
        intervals: [{ workspace_id: "ws-dom", root_id: "r-nu2", source_version: "v1", content_digest: "dig-nu2", start_byte: 0, end_byte: 10 }],
        unlocked_component_ids: ["u-2"], obligation_ids: [], access_position: 2
      }
    ];
    const res = selectJointIntervalUnionPack({
      candidates,
      max_slots: 2,
      max_source_bytes: 100,
      fit_pack: (selected) => selected.length === 2 && selected.every((c) => c.candidate_id === "B" || c.candidate_id === "C"),
      meter: meter()
    });
    expect([...res.selected_candidate_ids].sort()).toEqual(["B", "C"]);
    expect(res.anytime_bounds).toMatchObject({
      lower_bound_L: 2,
      upper_bound_U: 2,
      stop_reason: "optimal_exhausted",
      encoder_fit_verified: true
    });
  });
});
