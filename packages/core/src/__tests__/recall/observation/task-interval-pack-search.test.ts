import {
  SourceSemanticResourceLedger, type GroundedDifferenceEdge, type GroundedObservation, type GuardConstraint,
  type PackCandidatePassage, type PackSelectionResult, type PremiseGuardExpr, type SourceExposureDescriptor
} from "@do-soul/alaya-protocol";
import { describe, expect, it } from "vitest";
import { admitGroundedDifferenceEdge, admitGroundedEqualityEdge, requireHostSpan, selectJointIntervalUnionPack } from "../../../index.js";
import { bruteForcePackOracle } from "./pack-selection-oracle.js";
import { admitObs, catWith, contractFor, makeExp } from "./task-selector-fixtures.js";

describe("Task interval pack search", () => {
  it("prefers [3, 5] on open exact_count, treats both equal on at_least_k(3), and clears certified bounds in untyped mode", () => {
    const expA = makeExp("ra", "dog Luna, dog Oliver, dog Bailey");
    const expB = makeExp("rb", "pet X and pet Y with unknown owners, extra padding bytes here");
    const catA = catWith(expA, ["dog Luna", "dog Oliver", "dog Bailey"]);
    const catB = catWith(expB, ["pet X", "pet Y"]);

    const l = admitObs(catA, "oL", "dog Luna");
    const o = admitObs(catA, "oO", "dog Oliver");
    const b = admitObs(catA, "oB", "dog Bailey");
    const x = admitObs(catB, "oX", "pet X", "unknown");
    const y = admitObs(catB, "oY", "pet Y", "unknown");
    const diffs: GroundedDifferenceEdge[] = [
      admitGroundedDifferenceEdge({ edge_id: "d1", left_observation_id: "oL", right_observation_id: "oO", epistemic_status: "structural_exact" }, [l, o], [catA]),
      admitGroundedDifferenceEdge({ edge_id: "d2", left_observation_id: "oL", right_observation_id: "oB", epistemic_status: "structural_exact" }, [l, b], [catA]),
      admitGroundedDifferenceEdge({ edge_id: "d3", left_observation_id: "oO", right_observation_id: "oB", epistemic_status: "structural_exact" }, [o, b], [catA])
    ];

    const candA: PackCandidatePassage = {
      candidate_id: "cand-A", root_id: "ra", source_version: "v1", content_digest: "dig-ra",
      intervals: [{ root_id: "ra", source_version: "v1", content_digest: "dig-ra", start_byte: 0, end_byte: expA.end_byte }],
      unlocked_component_ids: ["comp-a1", "comp-a2"], obligation_ids: ["ob1"], access_position: 1
    };
    const candB: PackCandidatePassage = {
      candidate_id: "cand-B", root_id: "rb", source_version: "v1", content_digest: "dig-rb",
      intervals: [{ root_id: "rb", source_version: "v1", content_digest: "dig-rb", start_byte: 0, end_byte: expB.end_byte }],
      unlocked_component_ids: ["comp-b1"], obligation_ids: ["ob1"], access_position: 0
    };
    const meter = () => new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 });

    const untyped: PackSelectionResult = selectJointIntervalUnionPack({
      candidates: [candA, candB],
      max_slots: 2,
      max_source_bytes: 500,
      meter: meter()
    });
    expect(untyped.certified_min_distinct).toBe(0);
    expect(untyped.certified_max_distinct).toBe(0);
    expect(untyped.unlocked_component_count).toBe(3);

    const exactWin = selectJointIntervalUnionPack({
      candidates: [candB, candA],
      max_slots: 2,
      max_source_bytes: 500,
      task_context: { contract: contractFor({ kind: "exact_count" }), observations: [l, o, b, x, y], difference_edges: diffs },
      meter: meter()
    });
    expect(exactWin.selected_candidate_ids).toEqual(["cand-A", "cand-B"]);
    expect(exactWin.certified_min_distinct).toBe(3);
    expect(exactWin.certified_max_distinct).toBe(5);

    const atLeast3 = selectJointIntervalUnionPack({
      candidates: [candB, candA],
      max_slots: 2,
      max_source_bytes: 500,
      task_context: { contract: contractFor({ kind: "at_least_k", threshold_k: 3 }), observations: [l, o, b, x, y], difference_edges: diffs },
      meter: meter()
    });
    expect(atLeast3.selected_candidate_ids).toEqual(["cand-A"]);
  });

  it("matches 2^|P| brute-force oracle across exact_count, at_least_k, enumerate, latest & untyped objectives", () => {
    const exp1 = makeExp("p1", "dog Alpha dog Beta");
    const exp2 = makeExp("p2", "dog Alpha again");
    const exp3 = makeExp("p3", "dog Gamma");
    const exp4 = makeExp("p4", "dog Delta extra filler text here");
    const cat1 = catWith(exp1, ["dog Alpha", "dog Beta"]);
    const cat2 = catWith(exp2, ["dog Alpha again"]);
    const cat3 = catWith(exp3, ["dog Gamma"]);
    const cat4 = catWith(exp4, ["dog Delta"]);
    const o1a = admitObs(cat1, "o1a", "dog Alpha");
    const o1b = admitObs(cat1, "o1b", "dog Beta");
    const o2 = admitObs(cat2, "o2", "dog Alpha again");
    const o3 = admitObs(cat3, "o3", "dog Gamma");
    const o4 = admitObs(cat4, "o4", "dog Delta", "unknown");
    const obs = [o1a, o1b, o2, o3, o4];
    const diffs = [
      admitGroundedDifferenceEdge({ edge_id: "d1", left_observation_id: "o1a", right_observation_id: "o1b", epistemic_status: "structural_exact" }, obs, [cat1]),
      admitGroundedDifferenceEdge({ edge_id: "d2", left_observation_id: "o1a", right_observation_id: "o3", epistemic_status: "structural_exact" }, obs, [cat1, cat3]),
      admitGroundedDifferenceEdge({ edge_id: "d3", left_observation_id: "o1b", right_observation_id: "o3", epistemic_status: "structural_exact" }, obs, [cat1, cat3])
    ];
    const candidates: PackCandidatePassage[] = [
      {
        candidate_id: "c1-full", root_id: "p1", source_version: "v1", content_digest: "dig-p1",
        intervals: [{ root_id: "p1", source_version: "v1", content_digest: "dig-p1", start_byte: 0, end_byte: exp1.end_byte }],
        unlocked_component_ids: ["u1"], obligation_ids: ["ob1"], access_position: 0
      },
      {
        candidate_id: "c1-part", root_id: "p1", source_version: "v1", content_digest: "dig-p1",
        intervals: [{ root_id: "p1", source_version: "v1", content_digest: "dig-p1", start_byte: 0, end_byte: 10 }],
        unlocked_component_ids: ["u1"], obligation_ids: [], access_position: 1
      },
      {
        candidate_id: "c2", root_id: "p2", source_version: "v1", content_digest: "dig-p2",
        intervals: [{ root_id: "p2", source_version: "v1", content_digest: "dig-p2", start_byte: 0, end_byte: exp2.end_byte }],
        unlocked_component_ids: ["u2"], obligation_ids: ["ob2"], access_position: 2
      },
      {
        candidate_id: "c3", root_id: "p3", source_version: "v1", content_digest: "dig-p3",
        intervals: [{ root_id: "p3", source_version: "v1", content_digest: "dig-p3", start_byte: 0, end_byte: exp3.end_byte }],
        unlocked_component_ids: ["u3"], obligation_ids: ["ob2"], access_position: 3
      },
      {
        candidate_id: "c4", root_id: "p4", source_version: "v1", content_digest: "dig-p4",
        intervals: [{ root_id: "p4", source_version: "v1", content_digest: "dig-p4", start_byte: 0, end_byte: exp4.end_byte }],
        unlocked_component_ids: ["u4"], obligation_ids: [], access_position: 4
      }
    ];
    for (const objective of [{ kind: "exact_count" }, { kind: "at_least_k", threshold_k: 2 }, { kind: "enumerate" }, { kind: "latest" }] as const) {
      const ctx = { contract: contractFor(objective), observations: obs, difference_edges: diffs };
      const got = selectJointIntervalUnionPack({
        candidates, max_slots: 3, max_source_bytes: 55, task_context: ctx,
        meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 })
      });
      const oracle = bruteForcePackOracle(candidates, 3, 55, ctx);
      expect([...got.selected_candidate_ids].sort()).toEqual(oracle.bestIds);
    }
    const gotUntyped = selectJointIntervalUnionPack({
      candidates, max_slots: 3, max_source_bytes: 55,
      meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 })
    });
    expect([...gotUntyped.selected_candidate_ids].sort()).toEqual(bruteForcePackOracle(candidates, 3, 55).bestIds);
  });

  it("Round-4 Probe 3: admissible B&B selector across split equality spans, split guard witnesses, world-eliminating diffs & seeded random parity", () => {
    const meter = () => new SourceSemanticResourceLedger({ work_units: 200_000, memory_bytes: 10_000_000 });
    // 3a: Equality witness span [0, 20) split cleanly across [0, 10) + [10, 20)
    const expSplitEq: SourceExposureDescriptor = { workspace_id: "ws-plan", root_id: "r-eqs", source_version: "v1", content_digest: "dig-eqs", start_byte: 0, end_byte: 20, text: "0123456789abcdefghij" };
    const catSplitEq = catWith(expSplitEq, ["0123456789abcdefghij"]);
    const catPair = catWith(makeExp("r-pab", "cat A cat B"), ["cat A", "cat B"]);
    const catInc = catWith(makeExp("r-i1", "cat Incumbent padding text here for size"), ["cat Incumbent"]);
    const pA = admitObs(catPair, "pa", "cat A", "true");
    const pB: GroundedObservation = { ...admitObs(catPair, "pb", "cat B", "unknown"), category_match: "true" };
    const pA2: GroundedObservation = { ...pA, category_match: "unknown" };
    const eqSplit = admitGroundedEqualityEdge({ edge_id: "eq-sp", left_observation_id: "pa", right_observation_id: "pb", supporting_spans: [requireHostSpan(catSplitEq, "0123456789abcdefghij")], epistemic_status: "structural_exact" }, [pA2, pB], [catSplitEq]);
    const obsInc = admitObs(catInc, "pi", "cat Incumbent");
    const splitCands: PackCandidatePassage[] = [
      { candidate_id: "pair", root_id: "r-pab", source_version: "v1", content_digest: "dig-r-pab", intervals: [{ root_id: "r-pab", source_version: "v1", content_digest: "dig-r-pab", start_byte: 0, end_byte: 11 }], unlocked_component_ids: [], obligation_ids: [], access_position: 0 },
      { candidate_id: "wit-1", root_id: "r-eqs", source_version: "v1", content_digest: "dig-eqs", intervals: [{ root_id: "r-eqs", source_version: "v1", content_digest: "dig-eqs", start_byte: 0, end_byte: 10 }], unlocked_component_ids: [], obligation_ids: [], access_position: 1 },
      { candidate_id: "wit-2", root_id: "r-eqs-2", source_version: "v1", content_digest: "dig-eqs", intervals: [{ root_id: "r-eqs", source_version: "v1", content_digest: "dig-eqs", start_byte: 10, end_byte: 20 }], unlocked_component_ids: [], obligation_ids: [], access_position: 2 },
      { candidate_id: "inc", root_id: "r-i1", source_version: "v1", content_digest: "dig-r-i1", intervals: [{ root_id: "r-i1", source_version: "v1", content_digest: "dig-r-i1", start_byte: 0, end_byte: 40 }], unlocked_component_ids: [], obligation_ids: [], access_position: 3 }
    ];
    for (const objective of [{ kind: "exact_count" }, { kind: "at_least_k", threshold_k: 1 }] as const) {
      const sel = selectJointIntervalUnionPack({
        candidates: splitCands, max_slots: 3, max_source_bytes: 35,
        task_context: { contract: contractFor(objective), observations: [pA2, pB, obsInc], equality_edges: [eqSplit] },
        meter: meter()
      });
      expect([...sel.selected_candidate_ids].sort()).toEqual(["pair", "wit-1", "wit-2"]);
    }

    // 3b & 3c: Split source_witness guard constraint & world-eliminating difference_edge ([1, 3] -> [3, 3])
    const va: PremiseGuardExpr = { op: "var", var_id: "ga" };
    const vb: PremiseGuardExpr = { op: "var", var_id: "gb" };
    const catTri = catWith(makeExp("r-tri", "dog U1 dog U2 dog U3"), ["dog U1", "dog U2", "dog U3"]);
    const u1 = admitObs(catTri, "u1", "dog U1");
    const u2 = admitObs(catTri, "u2", "dog U2", { kind: "guarded", guard: va });
    const u3 = admitObs(catTri, "u3", "dog U3", { kind: "guarded", guard: vb });
    const expW = makeExp("r-gw", "0123456789abcdefghij");
    const catW = catWith(expW, ["0123456789abcdefghij"]);
    const diffElim1 = admitGroundedDifferenceEdge({ edge_id: "de1", left_observation_id: "u1", right_observation_id: "u2", epistemic_status: "structural_exact" }, [u1, u2], [catTri]);
    const diffElim2 = admitGroundedDifferenceEdge({ edge_id: "de2", left_observation_id: "u1", right_observation_id: "u3", epistemic_status: "structural_exact" }, [u1, u3], [catTri]);
    const diffSep23 = admitGroundedDifferenceEdge({ edge_id: "de3", left_observation_id: "u2", right_observation_id: "u3", supporting_spans: [requireHostSpan(catW, "0123456789abcdefghij")], epistemic_status: "structural_exact" }, [u2, u3], [catW]);
    const gcSplit: GuardConstraint = { expr: { op: "and", args: [va, vb] }, provenance: { kind: "source_witness", supporting_spans: [requireHostSpan(catW, "0123456789abcdefghij")] } };
    const worldCands: PackCandidatePassage[] = [
      { candidate_id: "tri", root_id: "r-tri", source_version: "v1", content_digest: "dig-r-tri", intervals: [{ root_id: "r-tri", source_version: "v1", content_digest: "dig-r-tri", start_byte: 0, end_byte: 20 }], unlocked_component_ids: [], obligation_ids: [], access_position: 0 },
      { candidate_id: "gw-1", root_id: "r-gw-1", source_version: "v1", content_digest: "dig-r-gw", intervals: [{ root_id: "r-gw", source_version: "v1", content_digest: "dig-r-gw", start_byte: 0, end_byte: 10 }], unlocked_component_ids: [], obligation_ids: [], access_position: 1 },
      { candidate_id: "gw-2", root_id: "r-gw-2", source_version: "v1", content_digest: "dig-r-gw", intervals: [{ root_id: "r-gw", source_version: "v1", content_digest: "dig-r-gw", start_byte: 10, end_byte: 20 }], unlocked_component_ids: [], obligation_ids: [], access_position: 2 },
      { candidate_id: "inc2", root_id: "r-i2", source_version: "v1", content_digest: "dig-r-i1", intervals: [{ root_id: "r-i1", source_version: "v1", content_digest: "dig-r-i1", start_byte: 0, end_byte: 15 }], unlocked_component_ids: [], obligation_ids: [], access_position: 3 }
    ];
    const selElim = selectJointIntervalUnionPack({
      candidates: worldCands, max_slots: 3, max_source_bytes: 50,
      task_context: { contract: contractFor({ kind: "exact_count" }), observations: [u1, u2, u3, obsInc], difference_edges: [diffElim1, diffElim2, diffSep23], guard_constraints: [gcSplit] },
      meter: meter()
    });
    expect([...selElim.selected_candidate_ids].sort()).toEqual(["gw-1", "gw-2", "tri"]);
    expect(selElim.certified_min_distinct).toBe(3);

    // Pure world-eliminating standalone difference_edge jumping [1, 3] -> [3, 3] past a [2, 2] incumbent
    const catTri2 = catWith(makeExp("r-tri2", "pet Q1 pet Q2 pet Q3"), ["pet Q1", "pet Q2", "pet Q3"]);
    const q1 = admitObs(catTri2, "q1", "pet Q1");
    const q2 = admitObs(catTri2, "q2", "pet Q2", { kind: "guarded", guard: va });
    const q3 = admitObs(catTri2, "q3", "pet Q3", { kind: "guarded", guard: va });
    const eqConflictLow = admitGroundedEqualityEdge({ edge_id: "eq-low", left_observation_id: "q1", right_observation_id: "q2", guard: { op: "not", arg: va }, epistemic_status: "structural_exact" }, [q1, q2], [catTri2]);
    const diffElimOnly = admitGroundedDifferenceEdge({ edge_id: "de-elim", left_observation_id: "q1", right_observation_id: "q2", supporting_spans: [requireHostSpan(catW, "0123456789abcdefghij")], epistemic_status: "structural_exact" }, [q1, q2], [catW]);
    const diff13 = admitGroundedDifferenceEdge({ edge_id: "de-13", left_observation_id: "q1", right_observation_id: "q3", epistemic_status: "structural_exact" }, [q1, q3], [catTri2]);
    const diff23q = admitGroundedDifferenceEdge({ edge_id: "de-23q", left_observation_id: "q2", right_observation_id: "q3", epistemic_status: "structural_exact" }, [q2, q3], [catTri2]);
    const pureElimCands: PackCandidatePassage[] = [
      { candidate_id: "q-pack", root_id: "r-tri2", source_version: "v1", content_digest: "dig-r-tri2", intervals: [{ root_id: "r-tri2", source_version: "v1", content_digest: "dig-r-tri2", start_byte: 0, end_byte: 20 }], unlocked_component_ids: [], obligation_ids: [], access_position: 0 },
      { candidate_id: "diff-w", root_id: "r-gw-w", source_version: "v1", content_digest: "dig-r-gw", intervals: [{ root_id: "r-gw", source_version: "v1", content_digest: "dig-r-gw", start_byte: 0, end_byte: 20 }], unlocked_component_ids: [], obligation_ids: [], access_position: 1 },
      { candidate_id: "inc2", root_id: "r-i2", source_version: "v1", content_digest: "dig-r-i1", intervals: [{ root_id: "r-i1", source_version: "v1", content_digest: "dig-r-i1", start_byte: 0, end_byte: 15 }], unlocked_component_ids: [], obligation_ids: [], access_position: 2 }
    ];
    const selPureElim = selectJointIntervalUnionPack({
      candidates: pureElimCands, max_slots: 2, max_source_bytes: 50,
      task_context: { contract: contractFor({ kind: "exact_count" }), observations: [q1, q2, q3, obsInc], equality_edges: [eqConflictLow], difference_edges: [diffElimOnly, diff13, diff23q] },
      meter: meter()
    });
    expect([...selPureElim.selected_candidate_ids].sort()).toEqual(["diff-w", "q-pack"]);
    expect(selPureElim.certified_min_distinct).toBe(3);

    // Seeded random 2^|P| parity across exact_count, at_least_k, enumerate & latest
    let seed = 421337;
    const nextRand = (): number => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const objectives = [{ kind: "exact_count" }, { kind: "at_least_k", threshold_k: 2 }, { kind: "enumerate" }, { kind: "latest" }] as const;
    for (let trial = 0; trial < 12; trial += 1) {
      const subset = splitCands.filter((_, idx) => idx === 0 || idx === 3 || nextRand() > 0.25);
      const maxSlots = 2 + Math.floor(nextRand() * 2);
      const maxBytes = 25 + Math.floor(nextRand() * 45);
      const objective = objectives[trial % objectives.length]!;
      // Split candidate_observation_ids independently of intervals on odd trials
      const candObsIds = trial % 2 === 1
        ? new Map<string, readonly string[]>([
            ["pair", nextRand() > 0.5 ? ["pa"] : ["pb"]],
            ["wit-1", ["pa", "pb"]],
            ["wit-2", []],
            ["inc", ["pi"]]
          ])
        : undefined;
      const ctx = { contract: contractFor(objective), observations: [pA2, pB, obsInc], equality_edges: [eqSplit], ...(candObsIds === undefined ? {} : { candidate_observation_ids: candObsIds }) };
      const got = selectJointIntervalUnionPack({ candidates: subset, max_slots: maxSlots, max_source_bytes: maxBytes, task_context: ctx, meter: meter() });
      const oracle = bruteForcePackOracle(subset, maxSlots, maxBytes, ctx);
      expect([...got.selected_candidate_ids].sort()).toEqual(oracle.bestIds);
    }

    // Final Probe 1: split nomination (cand A nominates o with disjoint 1 B range, cand B supplies o's 5 B bytes, cand_obs(B)=[]) beats 14 B incumbent
    const expNom = makeExp("r-nom", "cat O");
    const catNom = catWith(expNom, ["cat O"]);
    const obsO = admitObs(catNom, "o-split", "cat O");
    const expInc14 = makeExp("r-inc14", "cat Inc14 size");
    const catInc14 = catWith(expInc14, ["cat Inc14"]);
    const obsInc14 = admitObs(catInc14, "o-inc14", "cat Inc14");
    const nomCands: PackCandidatePassage[] = [
      { candidate_id: "A-nom", root_id: "r-nom-meta", source_version: "v1", content_digest: "dig-meta", intervals: [{ root_id: "r-meta", source_version: "v1", content_digest: "dig-meta", start_byte: 0, end_byte: 1 }], unlocked_component_ids: [], obligation_ids: [], access_position: 0 },
      { candidate_id: "B-bytes", root_id: "r-nom", source_version: "v1", content_digest: "dig-r-nom", intervals: [{ root_id: "r-nom", source_version: "v1", content_digest: "dig-r-nom", start_byte: 0, end_byte: 5 }], unlocked_component_ids: [], obligation_ids: [], access_position: 1 },
      { candidate_id: "C-inc14", root_id: "r-inc14", source_version: "v1", content_digest: "dig-r-inc14", intervals: [{ root_id: "r-inc14", source_version: "v1", content_digest: "dig-r-inc14", start_byte: 0, end_byte: 14 }], unlocked_component_ids: [], obligation_ids: [], access_position: 2 }
    ];
    const nomMap = new Map<string, readonly string[]>([
      ["A-nom", ["o-split"]],
      ["B-bytes", []],
      ["C-inc14", ["o-inc14"]]
    ]);
    for (const objective of [{ kind: "at_least_k", threshold_k: 1 }, { kind: "exact_count" }, { kind: "enumerate" }] as const) {
      const ctx = { contract: contractFor(objective), observations: [obsO, obsInc14], candidate_observation_ids: nomMap };
      const sel = selectJointIntervalUnionPack({ candidates: nomCands, max_slots: 2, max_source_bytes: 20, task_context: ctx, meter: meter() });
      const oracle = bruteForcePackOracle(nomCands, 2, 20, ctx);
      expect([...sel.selected_candidate_ids].sort()).toEqual(oracle.bestIds);
      expect([...sel.selected_candidate_ids].sort()).toEqual(["A-nom", "B-bytes"]);
      expect(sel.total_interval_union_bytes).toBe(6);
    }
  });
});
