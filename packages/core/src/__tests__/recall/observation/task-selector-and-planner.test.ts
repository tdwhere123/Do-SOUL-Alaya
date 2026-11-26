import {
  SourceSemanticResourceLedger,
  type GroundedDifferenceEdge,
  type GroundedEqualityEdge,
  type GroundedObservation,
  type GuardConstraint,
  type HostSpanCatalog,
  type PackCandidatePassage,
  type PackSelectionResult,
  type PremiseGuardExpr,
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
  advanceTaskObservationSession,
  checkObservationReservation,
  computeActionKey,
  computeExtractionCoverageDigest,
  computeInventoryManifestDigest,
  createTaskObservationSession,
  issueHostSpanCatalog,
  planTaskObservations,
  reduceTaskEvidence,
  requireHostSpan,
  selectJointIntervalUnionPack,
  thresholdCountingStateCount
} from "../../../index.js";

function makeExp(root_id: string, text: string, deliveryId?: string, label?: string, workspace_id = "ws-plan"): SourceExposureDescriptor {
  return {
    workspace_id,
    root_id,
    source_version: "v1",
    content_digest: `dig-${root_id}`,
    start_byte: 0,
    end_byte: Buffer.byteLength(text, "utf8"),
    text,
    ...(deliveryId !== undefined && label !== undefined ? { delivery_slot: { delivery_id: deliveryId, label } } : {})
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
  cat: HostSpanCatalog,
  id: string,
  sub: string,
  subject_match: GroundedObservation["subject_match"] = "true",
  compatibility_keys: readonly string[] = [],
  task_revision = "rev-plan"
): GroundedObservation {
  const res = admitGroundedObservation(cat, {
    observation_id: id,
    task_revision,
    root_id: cat.exposure.root_id,
    source_version: cat.exposure.source_version,
    content_digest: cat.exposure.content_digest,
    mention_span_id: requireHostSpan(cat, sub).span_id,
    canonical_key: sub,
    compatibility_keys,
    subject_match,
    category_match: "true",
    realization_state: "realized_current",
    temporal_reading: { kind: "undated" }
  });
  if (res.status !== "admitted") throw new Error(res.reason);
  return res.observation;
}

function contractFor(objective: TaskContract["objective"], scopeKind: "open_corpus" | "frozen_authorized_subset" = "open_corpus"): TaskContract {
  return {
    contract_version: 1,
    task_revision: "rev-plan",
    query_digest: "qd-plan",
    query_tokens: ["pets", "animals"],
    objective,
    subject_requirement: "attributed_match",
    temporal_requirement: { kind: "any" },
    allowed_realization_states: ["realized_current"],
    declared_scope: { domain_id: "dom-plan", scope_kind: scopeKind }
  };
}

function closedCert(domain_id: string, task_revision: string, exposures: readonly SourceExposureDescriptor[], observations: readonly GroundedObservation[]): ScopeCertificate {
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

function explicitBrzozowskiCount(n: number, k: number, h: number): number {
  const allSubsets = Array.from({ length: 1 << n }, (_, m) => m);
  const popcount = (m: number): number => m.toString(2).split("1").length - 1;
  const traceMemo = new Map<string, string>();
  const trace = (mask: number, remH: number): string => {
    const out = popcount(mask) >= k ? "1" : "0";
    if (remH === 0) return out;
    const key = `${mask}:${remH}`;
    const cached = traceMemo.get(key);
    if (cached !== undefined) return cached;
    const parts = [out];
    for (let elem = 0; elem < n; elem += 1) parts.push(trace(mask | (1 << elem), remH - 1));
    const res = parts.join("|");
    traceMemo.set(key, res);
    return res;
  };
  return new Set(allSubsets.map((mask) => trace(mask, h))).size;
}

function bruteForcePackOracle(
  candidates: readonly PackCandidatePassage[],
  maxSlots: number,
  maxBytes: number,
  taskContext?: {
    contract: TaskContract;
    observations: readonly GroundedObservation[];
    equality_edges?: readonly GroundedEqualityEdge[];
    difference_edges?: readonly GroundedDifferenceEdge[];
    guard_constraints?: readonly GuardConstraint[];
    candidate_observation_ids?: ReadonlyMap<string, readonly string[]>;
  }
): { bestIds: string[]; scoreKey: number[] } {
  let bestIds: string[] = [];
  let bestKey: number[] = [-Infinity, -Infinity, -Infinity, -Infinity, Infinity, Infinity];
  const n = candidates.length;
  for (let mask = 0; mask < (1 << n); mask += 1) {
    const picked = candidates.filter((_, i) => ((mask >> i) & 1) === 1);
    if (picked.length > maxSlots || new Set(picked.map((c) => c.root_id)).size !== picked.length) continue;
    const intervals = picked.flatMap((c) => c.intervals);
    const byPin = new Map<string, { start: number; end: number }[]>();
    for (const iv of intervals) {
      const k = `${iv.root_id}\0${iv.source_version}\0${iv.content_digest}`;
      const list = byPin.get(k) ?? [];
      list.push({ start: iv.start_byte, end: iv.end_byte });
      byPin.set(k, list);
    }
    let unionBytes = 0;
    for (const list of byPin.values()) {
      list.sort((a, b) => a.start - b.start || a.end - b.end);
      let curStart = -1;
      let curEnd = -1;
      for (const iv of list) {
        if (iv.start > curEnd) {
          if (curEnd > curStart) unionBytes += curEnd - curStart;
          curStart = iv.start;
          curEnd = iv.end;
        } else if (iv.end > curEnd) curEnd = iv.end;
      }
      if (curEnd > curStart) unionBytes += curEnd - curStart;
    }
    const framing = picked.reduce((acc, c) => acc + (c.framing_bytes ?? 0), 0);
    const totalBytes = unionBytes + framing;
    if (totalBytes > maxBytes) continue;
    const obligations = new Set(picked.flatMap((c) => c.obligation_ids)).size;
    const components = new Set(picked.flatMap((c) => c.unlocked_component_ids)).size;
    const accessSum = picked.reduce((acc, c) => acc + c.access_position, 0);
    let key: number[];
    if (taskContext) {
      const allowed = taskContext.candidate_observation_ids === undefined
        ? null
        : new Set(picked.flatMap((c) => taskContext.candidate_observation_ids!.get(c.candidate_id) ?? []));
      const scopedObs = allowed === null ? taskContext.observations : taskContext.observations.filter((o) => allowed.has(o.observation_id));
      const red = reduceTaskEvidence({
        contract: taskContext.contract,
        observations: scopedObs,
        equality_edges: taskContext.equality_edges ?? [],
        difference_edges: taskContext.difference_edges ?? [],
        guard_constraints: taskContext.guard_constraints ?? [],
        delivered_intervals: intervals
      });
      if (red.semantic_status === "model_conflict") continue;
      const cert = red.semantic_status === "certified_complete" ? 1 : 0;
      const minD = red.observed_count_bounds.min;
      const maxD = red.observed_count_bounds.max;
      const width = maxD - minD;
      const res = red.qualification_residual;
      const resCount = res.unknown_subject_ids.length + res.unknown_category_ids.length + res.ambiguous_or_undated_temporal_ids.length +
        res.unknown_realization_ids.length + res.latest_tie_observation_ids.length + (res.unread_overwrite_risk ? 1 : 0);
      const latestSup = taskContext.contract.objective.kind === "latest" && minD > 0 &&
        res.ambiguous_or_undated_temporal_ids.length === 0 && res.latest_tie_observation_ids.length === 0 ? 1 : 0;
      const obj = taskContext.contract.objective;
      if (obj.kind === "at_least_k") {
        const cap = Math.min(minD, obj.threshold_k);
        const zeroSlots = cap === 0 && obligations === 0 ? picked.length : 0;
        key = [cap, obligations, zeroSlots, -totalBytes, -accessSum, 0, 0];
      } else if (obj.kind === "exact_count") {
        const zeroSlots = minD === 0 && maxD === 0 && obligations === 0 ? picked.length : 0;
        key = [cert, minD, -width, obligations, zeroSlots, -accessSum, -totalBytes];
      } else {
        const zeroSlots = minD === 0 && obligations === 0 ? picked.length : 0;
        key = [cert, obj.kind === "latest" ? latestSup : 0, minD, -(width + resCount), obligations, zeroSlots, -totalBytes, -accessSum];
      }
    } else {
      const zeroSlots = components === 0 && obligations === 0 ? picked.length : 0;
      key = [components, obligations, zeroSlots, -accessSum, -totalBytes, 0, 0, 0];
    }
    let better = false;
    for (let i = 0; i < key.length; i += 1) {
      if (key[i]! !== bestKey[i]!) {
        better = key[i]! > bestKey[i]!;
        break;
      }
    }
    if (better) {
      bestKey = key;
      bestIds = picked.map((c) => c.candidate_id);
    }
  }
  return { bestIds: [...bestIds].sort(), scoreKey: bestKey };
}

describe("TaskContract-aware Pack Selector & Brzozowski Observation Planner", () => {
  it("prefers [3, 3] over [3, 5] on exact_count, treats both equal on at_least_k(3), and clears certified bounds in untyped mode", () => {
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
    expect(exactWin.selected_candidate_ids).toEqual(["cand-A"]);
    expect(exactWin.certified_min_distinct).toBe(3);
    expect(exactWin.certified_max_distinct).toBe(3);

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

  it("enforces atomic [workspace_id, delivery_id, label] identity, complete reachable reads, and finite idempotent accounting", () => {
    const exp1 = makeExp("r-a", "Mike BBQ unknown entity X", "del-1", "R02", "ws-1");
    const exp2 = makeExp("r-b", "Mike BBQ other entity Y", "del-2", "R02", "ws-1");
    const cat1 = catWith(exp1, ["Mike BBQ", "entity X"]);
    const cat2 = catWith(exp2, ["Mike BBQ", "entity Y"]);
    const ox = admitObs(cat1, "ox", "entity X", "unknown");
    const oy = admitObs(cat2, "oy", "entity Y");
    const contract = contractFor({ kind: "exact_count" }, "frozen_authorized_subset");
    const dir = [
      { label: "R02", delivery_id: "del-1", line: "pets animals follow-up" },
      { label: "R02", delivery_id: "del-3", line: "pets animals duplicate label diff slot" }
    ];
    const expPartial = { ...exp1, start_byte: 4, end_byte: exp1.end_byte };
    const red = reduceTaskEvidence({
      contract,
      observations: [ox, oy],
      exposures: [expPartial, exp2],
      directory_entries: dir,
      unread_span_count: 1,
      scope_certificate: closedCert("dom-plan", "rev-plan", [exp1, exp2], [ox, oy])
    });
    const plan = planTaskObservations({
      contract,
      reduction: red,
      observations: [ox, oy],
      exposures: [expPartial, exp2],
      directory_entries: dir,
      unread_spans: [{ workspace_id: "ws-1", root_id: "r-a", source_version: "v1", content_digest: "dig-r-a", next_offset: 0, has_prev_turn: true }]
    });
    // exp2 has label R02 in del-2, which must NOT mask unopened del-3/R02 in dir
    expect(red.certificate_assumptions).toContain("scope_invalidated:unopened_clues_present");
    expect(plan.gaps.some((g) => g.legal_action.kind === "open_directory_entry" && g.legal_action.target.kind === "delivery_slot" && g.legal_action.target.delivery_id === "del-3")).toBe(true);
    expect(plan.gaps.some((g) => g.missing_distinction === "holder_attribution" && g.legal_action.kind === "adjacent_turns")).toBe(true);
    expect(plan.gaps.some((g) => g.legal_action.kind === "open_at" && g.legal_action.byte_offset === 0)).toBe(true);

    // action_key excludes matched_tokens so re-matching different tokens produces the exact same key
    const k1 = computeActionKey({ kind: "open_directory_entry", label: "R02", matched_tokens: ["pets"], target: { kind: "delivery_slot", workspace_id: "ws-1", delivery_id: "del-2", label: "R02" } });
    const k2 = computeActionKey({ kind: "open_directory_entry", label: "R02", matched_tokens: ["animals"], target: { kind: "delivery_slot", workspace_id: "ws-1", delivery_id: "del-2", label: "R02" } });
    expect(k1).toBe(k2);

    // Finite budget rejection, retryable read_failed, idempotent receipt_id, and settled action fallthrough
    expect(() => createTaskObservationSession({ total_budget: Number.POSITIVE_INFINITY, max_steps: 2 })).toThrow();
    const topGap = plan.gaps[0]!;
    let sess = createTaskObservationSession({ total_budget: 10, max_steps: 5 });
    sess = advanceTaskObservationSession(sess, { receipt_id: "rc-1", action_key: topGap.action_key, cost: 2, outcome: "read_failed" });
    expect(sess.last_read_failed).toBe(true);
    expect(sess.failed_action_keys).toEqual([topGap.action_key]);
    expect(sess.settled_action_keys).toEqual([]);
    // Retry via same receipt_id is idempotent (no extra spend); new receipt_id with observed clears failure & settles
    const idem = advanceTaskObservationSession(sess, { receipt_id: "rc-1", action_key: topGap.action_key, cost: 2, outcome: "observed" });
    expect(idem.spent_budget).toBe(2);
    const settled = advanceTaskObservationSession(sess, { receipt_id: "rc-2", action_key: topGap.action_key, cost: 1, outcome: "observed" });
    expect(settled.settled_action_keys).toEqual([topGap.action_key]);
    expect(settled.failed_action_keys).toEqual([]);
    const afterSettle = planTaskObservations({
      contract,
      reduction: red,
      observations: [ox, oy],
      exposures: [expPartial, exp2],
      directory_entries: dir,
      session: settled
    });
    expect(afterSettle.gaps.every((g) => g.action_key !== topGap.action_key)).toBe(true);
  });

  it("keeps semantic_status & certificates orthogonal to budget, unaddressable clues, and settled tentative conflicts", () => {
    const exp = makeExp("r-orth", "Mike BBQ undated", "del-r02", "R02");
    const cat = catWith(exp, ["Mike BBQ"]);
    const obs = admitObs(cat, "mike", "Mike BBQ", "true", ["Mike", "BBQ"]);
    const contract = contractFor({ kind: "exact_count" }, "frozen_authorized_subset");
    const temporalContract: TaskContract = {
      ...contract,
      temporal_requirement: {
        kind: "within_window",
        start_iso: "2023-05-01T00:00:00Z",
        end_iso: "2023-05-31T23:59:59Z",
        interpretation_clock: "2023-05-31T23:59:59Z"
      }
    };
    const reduction = reduceTaskEvidence({ contract: temporalContract, observations: [obs] });
    const dirClues = [{ label: "R22", line: "Mike BBQ two weeks ago", delivery_id: "del-r22" }];
    const zeroBudget = planTaskObservations({
      contract: temporalContract, reduction, observations: [obs], exposures: [exp], directory_entries: dirClues,
      session: createTaskObservationSession({ total_budget: 0, max_steps: 3 })
    });
    const posBudget = planTaskObservations({
      contract: temporalContract, reduction, observations: [obs], exposures: [exp], directory_entries: dirClues,
      session: createTaskObservationSession({ total_budget: 10, max_steps: 3 })
    });
    expect(zeroBudget.semantic_status).toBe("partial_with_bounds");
    expect(posBudget.semantic_status).toBe("partial_with_bounds");
    expect(zeroBudget.execution_status).toBe("budget_exhausted");
    expect(posBudget.execution_status).toBe("action_available");

    const exp2 = makeExp("r-tent", "pet A and pet A_alias");
    const cat2 = catWith(exp2, ["pet A", "pet A_alias"]);
    const a1 = admitObs(cat2, "a1", "pet A");
    const a2 = admitObs(cat2, "a2", "pet A_alias");
    const tentEq = { edge_id: "eq-tent", left_observation_id: "a1", right_observation_id: "a2", supporting_spans: [a1.mention_span, a2.mention_span], epistemic_status: "conditional_hypothesis" as const };
    const tentDiff = admitGroundedDifferenceEdge({ edge_id: "diff-tent", left_observation_id: "a1", right_observation_id: "a2", epistemic_status: "conditional_hypothesis" }, [a1, a2], [cat2]);
    const tentRed = reduceTaskEvidence({
      contract: contractFor({ kind: "exact_count" }, "frozen_authorized_subset"),
      observations: [a1, a2],
      equality_edges: [tentEq],
      difference_edges: [tentDiff],
      scope_certificate: closedCert("dom-plan", "rev-plan", [exp2], [a1, a2])
    });
    expect(tentRed.semantic_status).toBe("partial_with_bounds");
    expect(tentRed.observed_count_bounds.feasible_counts).toBeUndefined();
    const firstPlan = planTaskObservations({ contract: contractFor({ kind: "exact_count" }), reduction: tentRed, observations: [a1, a2], exposures: [exp2] });
    let sess = createTaskObservationSession({ total_budget: 10, max_steps: 10 });
    for (const gap of firstPlan.gaps) {
      sess = advanceTaskObservationSession(sess, { action_key: gap.action_key, cost: 1, outcome: "observed" });
    }
    const settledPlan = planTaskObservations({ contract: contractFor({ kind: "exact_count" }), reduction: tentRed, observations: [a1, a2], exposures: [exp2], session: sess });
    expect(settledPlan.semantic_status).toBe("partial_with_bounds");
    expect(settledPlan.execution_status).toBe("action_exhausted");
  });

  it("CE14 & Theorem 2 / CE16 / Theorem 6: retains XOR actions and enforces reservation bounds", () => {
    const exp = makeExp("r-xor", "clause one, clause two");
    const cat = catWith(exp, ["clause one", "clause two"]);
    const a1: PremiseGuardExpr = { op: "var", var_id: "alpha_1" };
    const a2: PremiseGuardExpr = { op: "var", var_id: "alpha_2" };
    const m1 = admitObs(cat, "m1", "clause one", { kind: "guarded", guard: { op: "and", args: [a1, { op: "not", arg: a2 }] } }, ["alpha_1"]);
    const m2 = admitObs(cat, "m2", "clause two", { kind: "guarded", guard: { op: "and", args: [{ op: "not", arg: a1 }, a2] } }, ["alpha_2"]);
    const red = reduceTaskEvidence({
      contract: contractFor({ kind: "exact_count" }, "frozen_authorized_subset"),
      observations: [m1, m2],
      scope_certificate: closedCert("dom-plan", "rev-plan", [exp], [m1, m2])
    });
    expect(red.observed_count_bounds).toEqual({ min: 0, max: 1, bound_status: "exact_chromatic", feasible_counts: [0, 1] });
    const plan = planTaskObservations({ contract: contractFor({ kind: "exact_count" }), reduction: red, observations: [m1, m2], exposures: [exp] });
    expect(plan.gaps.length).toBe(2);

    for (const k of [2, 3]) {
      for (let h = 0; h <= 4; h += 1) {
        expect(Number(thresholdCountingStateCount(4, k, h))).toBe(explicitBrzozowskiCount(4, k, h));
      }
    }
    const sessH2 = createTaskObservationSession({ total_budget: 10, max_steps: 2, finalization_reserve: 2, min_envelope: 1 });
    expect(checkObservationReservation(sessH2, 8)).toEqual({ allowed: true });
    expect(checkObservationReservation(sessH2, 9)).toEqual({ allowed: false, reason: "reservation_exceeds_total_budget" });
    const afterOne = advanceTaskObservationSession(sessH2, { action_key: "step1", cost: 7, outcome: "observed" });
    expect(afterOne.remaining_steps).toBe(1);
    expect(afterOne.remaining_budget).toBe(3);
    expect(checkObservationReservation(afterOne, 2)).toEqual({ allowed: false, reason: "reservation_exceeds_total_budget" });
  });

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
        candidates: cands, max_slots: 2, max_source_bytes: 200, task_context: ctx,
        meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 })
      });
      expect([...sel.selected_candidate_ids].sort()).toEqual(["equality-witness", "pair"]);
    }

    // Probe 6: task_revision mismatch & merged [5,10)+[30,35) fragment coverage
    const text = "01234itemF....................itemL";
    const fullCat = catWith(makeExp("r-frag", text), ["itemF"]);
    const obsF = admitObs(fullCat, "of", "itemF");
    const frag1: SourceExposureDescriptor = {
      workspace_id: "ws-frag", root_id: "r-frag", source_version: "v1", content_digest: "dig-frag",
      start_byte: 5, end_byte: 10, text: "itemF"
    };
    const frag2: SourceExposureDescriptor = {
      workspace_id: "ws-frag", root_id: "r-frag", source_version: "v1", content_digest: "dig-frag",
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
      unread_spans: [
        { workspace_id: "ws-frag", root_id: "r-frag", source_version: "v1", content_digest: "dig-frag", next_offset: 6 },
        { workspace_id: "ws-frag", root_id: "r-frag", source_version: "v1", content_digest: "dig-frag", next_offset: 31 },
        { workspace_id: "ws-frag", root_id: "r-frag", source_version: "v1", content_digest: "dig-frag", next_offset: 20 }
      ]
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
