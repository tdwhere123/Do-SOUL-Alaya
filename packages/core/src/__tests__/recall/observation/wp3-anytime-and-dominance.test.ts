import { createHash } from "node:crypto";
import {
  ORDINARY_NATIVE_FIELD_RESULT_VERSION,
  PackAnytimeBoundsSchema,
  SourceSemanticResourceLedger,
  indexEntryCacheKey,
  sourceIndexEntry,
  sourceRecallTarget,
  type GroundedDifferenceEdge,
  type GroundedObservation,
  type HostSpanCatalog,
  type InformationIndex,
  type PackCandidatePassage,
  type ScopeCertificate,
  type SourceExposureDescriptor,
  type TaskContract
} from "@do-soul/alaya-protocol";
import { describe, expect, it } from "vitest";
import {
  admitGroundedDifferenceEdge,
  admitGroundedObservation,
  computeExtractionCoverageDigest,
  computeInventoryManifestDigest,
  encodeIndexResults,
  encodeRecallPageResponse,
  frameEncodedIndex,
  issueHostSpanCatalog,
  reduceTaskEvidence,
  requireHostSpan,
  selectJointIntervalUnionPack,
  type PackTaskContext
} from "../../../index.js";
import { buildSharedSignatureAndPrivCost, buildSuffixInteractionIndex } from "../../../recall/observation/pack-frontier-dominance.js";

function makeExp(root_id: string, text: string, workspace_id = "ws-wp3"): SourceExposureDescriptor {
  return {
    workspace_id,
    root_id,
    source_version: "v1",
    content_digest: `sha256:${createHash("sha256").update(root_id, "utf8").digest("hex")}`,
    start_byte: 0,
    end_byte: Buffer.byteLength(text, "utf8"),
    text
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

function admitObs(cat: HostSpanCatalog, id: string, sub: string, subject_match: GroundedObservation["subject_match"] = "true", effectiveAtIso?: string, stateValue?: string): GroundedObservation {
  const res = admitGroundedObservation(cat, {
    observation_id: id,
    task_revision: "rev-wp3",
    root_id: cat.exposure.root_id,
    source_version: cat.exposure.source_version,
    content_digest: cat.exposure.content_digest,
    mention_span_id: requireHostSpan(cat, sub).span_id,
    canonical_key: sub,
    subject_match,
    category_match: "true",
    realization_state: "realized_current",
    temporal_reading: { kind: "undated" },
    ...(effectiveAtIso === undefined ? {} : { effective_at_iso: effectiveAtIso }),
    ...(stateValue === undefined ? {} : { state_value: stateValue })
  });
  if (res.status !== "admitted") throw new Error(res.reason);
  return res.observation;
}

function contractFor(objective: TaskContract["objective"]): TaskContract {
  return {
    contract_version: 1,
    task_revision: "rev-wp3",
    query_digest: "qd-wp3",
    query_tokens: ["pet", "dog"],
    objective,
    subject_requirement: "attributed_match",
    temporal_requirement: { kind: "any" },
    allowed_realization_states: ["realized_current"],
    declared_scope: { domain_id: "dom-wp3", scope_kind: "open_corpus" }
  };
}

function bruteForceOptimal(
  candidates: readonly PackCandidatePassage[],
  maxSlots: number,
  maxBytes: number,
  taskContext?: PackTaskContext,
  fitPack?: (selected: readonly PackCandidatePassage[]) => boolean
): { bestIds: string[]; optScalar: number } {
  let bestIds: string[] = [];
  let bestKey: number[] = [-Infinity, -Infinity, -Infinity, -Infinity, Infinity, Infinity];
  let optScalar = 0;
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
      let cs = -1, ce = -1;
      for (const iv of list) {
        if (iv.start > ce) { if (ce > cs) unionBytes += ce - cs; cs = iv.start; ce = iv.end; }
        else if (iv.end > ce) ce = iv.end;
      }
      if (ce > cs) unionBytes += ce - cs;
    }
    const totalBytes = unionBytes + picked.reduce((s, c) => s + (c.framing_bytes ?? 0), 0);
    if (totalBytes > maxBytes) continue;
    if (picked.length > 0 && fitPack !== undefined && !fitPack(picked)) continue;
    const obligations = new Set(picked.flatMap((c) => c.obligation_ids)).size;
    const components = new Set(picked.flatMap((c) => c.unlocked_component_ids)).size;
    const accessSum = picked.reduce((s, c) => s + c.access_position, 0);
    let key: number[];
    let scalar = components;
    if (taskContext !== undefined) {
      const allowed = taskContext.candidate_observation_ids === undefined ? null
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
      const resCount = res.unknown_subject_ids.length + res.unknown_category_ids.length +
        res.ambiguous_or_undated_temporal_ids.length + res.unknown_realization_ids.length +
        res.latest_tie_observation_ids.length + (res.unread_overwrite_risk ? 1 : 0);
      const latestSup = taskContext.contract.objective.kind === "latest" && minD > 0 &&
        res.ambiguous_or_undated_temporal_ids.length === 0 && res.latest_tie_observation_ids.length === 0 ? 1 : 0;
      const obj = taskContext.contract.objective;
      if (obj.kind === "at_least_k") {
        scalar = Math.min(minD, obj.threshold_k);
        const zeroSlots = scalar === 0 && obligations === 0 ? picked.length : 0;
        key = [scalar, obligations, zeroSlots, -totalBytes, -accessSum, 0, 0, 0];
      } else if (obj.kind === "exact_count") {
        scalar = minD;
        const zeroSlots = minD === 0 && maxD === 0 && obligations === 0 ? picked.length : 0;
        key = [cert, minD, -width, obligations, zeroSlots, -accessSum, -totalBytes, 0];
      } else {
        scalar = minD;
        const zeroSlots = minD === 0 && obligations === 0 ? picked.length : 0;
        key = [cert, obj.kind === "latest" ? latestSup : 0, minD, -(width + resCount), obligations, zeroSlots, -totalBytes, -accessSum];
      }
    } else {
      const zeroSlots = components === 0 && obligations === 0 ? picked.length : 0;
      key = [components, obligations, zeroSlots, -accessSum, -totalBytes, 0, 0, 0];
    }
    if (key.some((v, idx) => v !== bestKey[idx]!) && key.find((v, idx) => v !== bestKey[idx]!)! > bestKey[key.findIndex((v, idx) => v !== bestKey[idx]!)]!) {
      bestKey = key;
      bestIds = picked.map((c) => c.candidate_id);
      optScalar = scalar;
    }
  }
  return { bestIds: [...bestIds].sort(), optScalar };
}

describe("WP3 Shared-Source Dominance (CE 8), Encoder Fit & Anytime L <= OPT <= U", () => {
  it("Counterexample 8 (6 vs 8): preserves shared-interval candidate A2 over private-only A1 so A2 ∪ C achieves OPT = 2", () => {
    const sharedPin = { root_id: "r-shared", source_version: "v1", content_digest: "dig-shared" };
    const meter = () => new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 });

    // A1: private cost 6, utility 1. A2: shared 5 + private 3 = 8, utility 1. C: shared 5 + private 2, utility 1.
    // Max bytes = 10 -> A2 ∪ C = 5 + 3 + 2 = 10 <= 10 (utility 2), whereas A1 ∪ C = 6 + 5 + 2 = 13 > 10!
    // Also include A3 (private cost 7, utility 1) which SHOULD be dominated by A1!
    const ce8Candidates: PackCandidatePassage[] = [
      {
        candidate_id: "A1", root_id: "r-a1", source_version: "v1", content_digest: "dig-a1",
        intervals: [{ root_id: "r-a1", source_version: "v1", content_digest: "dig-a1", start_byte: 0, end_byte: 6 }],
        unlocked_component_ids: ["u-a"], obligation_ids: [], access_position: 0
      },
      {
        candidate_id: "A3-dom", root_id: "r-a3", source_version: "v1", content_digest: "dig-a3",
        intervals: [{ root_id: "r-a3", source_version: "v1", content_digest: "dig-a3", start_byte: 0, end_byte: 7 }],
        unlocked_component_ids: ["u-a"], obligation_ids: [], access_position: 1
      },
      {
        candidate_id: "A2", root_id: "r-a2", source_version: "v1", content_digest: "dig-a2",
        intervals: [
          { ...sharedPin, start_byte: 0, end_byte: 5 },
          { root_id: "r-a2-priv", source_version: "v1", content_digest: "dig-a2-priv", start_byte: 0, end_byte: 3 }
        ],
        unlocked_component_ids: ["u-a"], obligation_ids: [], access_position: 2
      },
      {
        candidate_id: "C", root_id: "r-c", source_version: "v1", content_digest: "dig-c",
        intervals: [
          { ...sharedPin, start_byte: 0, end_byte: 5 },
          { root_id: "r-c-priv", source_version: "v1", content_digest: "dig-c-priv", start_byte: 0, end_byte: 2 }
        ],
        unlocked_component_ids: ["u-c"], obligation_ids: [], access_position: 3
      }
    ];

    const untypedRes = selectJointIntervalUnionPack({ candidates: ce8Candidates, max_slots: 2, max_source_bytes: 10, meter: meter() });
    expect([...untypedRes.selected_candidate_ids].sort()).toEqual(["A2", "C"]);
    expect(untypedRes.unlocked_component_count).toBe(2);
    expect(untypedRes.total_interval_union_bytes).toBe(10);
    expect(untypedRes.anytime_bounds?.lower_bound_L).toBe(2);
    expect(untypedRes.anytime_bounds?.upper_bound_U).toBe(2);
    expect(untypedRes.anytime_bounds?.stop_reason).toBe("optimal_exhausted");

    // TaskContract mode CE 8 check
    const expShared = makeExp("r-shared", "12345");
    const expPriv1 = makeExp("r-a1", "dog123");
    const expPriv2 = makeExp("r-a2-priv", "dog");
    const expPrivC = makeExp("r-c-priv", "do");
    const cat1 = catWith(expPriv1, ["dog"]);
    const cat2 = catWith(expPriv2, ["dog"]);
    const catC = catWith(expPrivC, ["do"]);
    const o1 = admitObs(cat1, "o1", "dog");
    const o2 = admitObs(cat2, "o2", "dog");
    const oC = admitObs(catC, "oc", "do");
    const diff2C = admitGroundedDifferenceEdge(
      { edge_id: "d-2c", left_observation_id: "o2", right_observation_id: "oc", epistemic_status: "structural_exact" },
      [o2, oC],
      [cat2, catC]
    );
    const diff1C = admitGroundedDifferenceEdge(
      { edge_id: "d-1c", left_observation_id: "o1", right_observation_id: "oc", epistemic_status: "structural_exact" },
      [o1, oC],
      [cat1, catC]
    );
    const ce8TaskCands: PackCandidatePassage[] = ce8Candidates.map((c) => ({
      ...c,
      intervals: c.intervals.map((iv) => ({
        ...iv,
        content_digest: iv.root_id === "r-shared" ? expShared.content_digest
          : iv.root_id === "r-a1" ? expPriv1.content_digest
            : iv.root_id === "r-a2-priv" ? expPriv2.content_digest
              : iv.root_id === "r-c-priv" ? expPrivC.content_digest : iv.content_digest
      }))
    }));
    const taskCtx: PackTaskContext = {
      contract: contractFor({ kind: "exact_count" }),
      observations: [o1, o2, oC],
      difference_edges: [diff2C, diff1C],
      candidate_observation_ids: new Map([["A1", ["o1"]], ["A3-dom", ["o1"]], ["A2", ["o2"]], ["C", ["oc"]]])
    };
    const taskRes = selectJointIntervalUnionPack({
      candidates: ce8TaskCands, max_slots: 2, max_source_bytes: 10, task_context: taskCtx, meter: meter()
    });
    expect([...taskRes.selected_candidate_ids].sort()).toEqual(["A2", "C"]);
    expect(taskRes.certified_min_distinct).toBe(2);
    expect(taskRes.anytime_bounds).toEqual(expect.objectContaining({ lower_bound_L: 2, upper_bound_U: 2, stop_reason: "optimal_exhausted" }));
  });

  it("matches 2^|P| brute force on |P| <= 12 pools with real encoder fit_pack and enforces L_t <= OPT <= U_t at every work budget w", () => {
    const texts = [
      "dog Luna extra filler padding for byte length check 00001",
      "dog Milo",
      "dog Coco",
      "dog Toby",
      "cat Ghost unknown owner filler bytes padding 00000000005",
      "dog Ruby",
      "dog Otis",
      "dog Zara extra padding text 008",
      "dog Nala",
      "dog Leo"
    ];
    const exps = texts.map((t, idx) => makeExp(`rp${idx}`, t));
    const cats = exps.map((e, idx) => catWith(e, [texts[idx]!.slice(0, 8)]));
    const obs = cats.map((cat, idx) => admitObs(cat, `obs-${idx}`, texts[idx]!.slice(0, 8), idx === 4 ? "unknown" : "true"));
    const diffs: GroundedDifferenceEdge[] = [];
    for (let i = 0; i < obs.length; i += 1) {
      for (let j = i + 1; j < obs.length; j += 1) {
        if (i === 4 || j === 4) continue;
        diffs.push(admitGroundedDifferenceEdge(
          { edge_id: `df-${i}-${j}`, left_observation_id: obs[i]!.observation_id, right_observation_id: obs[j]!.observation_id, epistemic_status: "structural_exact" },
          [obs[i]!, obs[j]!],
          [cats[i]!, cats[j]!]
        ));
      }
    }
    const candidates: PackCandidatePassage[] = exps.map((exp, idx) => ({
      candidate_id: `cand-${idx}`,
      root_id: exp.root_id,
      source_version: exp.source_version,
      content_digest: exp.content_digest,
      intervals: [{ workspace_id: exp.workspace_id, root_id: exp.root_id, source_version: exp.source_version, content_digest: exp.content_digest, start_byte: 0, end_byte: exp.end_byte }],
      unlocked_component_ids: [`u-${idx}`],
      obligation_ids: idx < 3 ? ["ob-1"] : [],
      access_position: idx
    }));

    const maxEncodedBytes = 1450;
    const maxTotalTokens = 450;
    const realEncoderFit = (selected: readonly PackCandidatePassage[]): boolean => {
      if (selected.length === 0) return true;
      const entries = selected.map((c) => {
        const idx = Number(c.candidate_id.split("-")[1]);
        const exp = exps[idx]!;
        const base = sourceIndexEntry({
          workspace_id: exp.workspace_id, root_kind: "source_record", root_id: exp.root_id,
          source_version: exp.source_version, content_digest: exp.content_digest, evidence_object_id: null,
          association_milligrades: 900, hypothesis_id: "source", program_state: "accepting", time_state: "current"
        });
        return {
          ...base,
          target: sourceRecallTarget({
            workspace_id: exp.workspace_id, root_kind: "source_record", root_id: exp.root_id,
            source_version: exp.source_version, content_digest: exp.content_digest, evidence_object_id: null,
            span: { content_start: 0, content_end: exp.end_byte, retained_extent: "body", content_complete: true, original_complete: true }
          })
        };
      });
      const previews = new Map(entries.map((entry, pos) => [indexEntryCacheKey(entry), exps[Number(selected[pos]!.candidate_id.split("-")[1])]!.text]));
      const idxObj: InformationIndex = {
        schema_version: 1, query_id: "q-fit", snapshot_id: `sha256:${"a".repeat(64)}`, result_version: ORDINARY_NATIVE_FIELD_RESULT_VERSION,
        as_of: "2026-09-25T10:00:00.000Z", entries,
        completeness: { schema_version: 1, logical_index: "partial", observed_coverage: "partial", transport: "partial", payload: "complete", representation: "complete" },
        continuation: null,
        representation: { schema_version: 1, policy: "construct_index_then_page_then_payload", page_budget: entries.length, identity_tie_break: "serialization", ...(entries.length > 1 ? { disclosure_codec: "page_delta" as const } : {}) }
      };
      const encoded = encodeIndexResults(idxObj, previews, maxTotalTokens, {});
      if (encoded.length !== entries.length) return false;
      for (let i = 0; i < encoded.length; i += 1) {
        const row = encoded[i]!;
        const exp = exps[Number(selected[i]!.candidate_id.split("-")[1])]!;
        if (row.payload_available !== true || row.target.kind !== "source_evidence" || row.target.span === undefined) return false;
        if (row.target.span.content_end < exp.end_byte) return false;
      }
      const wire = encodeRecallPageResponse({
        delivery_id: "delivery_fit", index: frameEncodedIndex(idxObj, encoded), results: encoded,
        active_constraints: [], active_constraints_count: null, active_constraints_completeness: "incomplete", degradation_reason: null
      });
      return Buffer.byteLength(JSON.stringify(wire), "utf8") <= maxEncodedBytes;
    };

    const taskCtx: PackTaskContext = {
      contract: contractFor({ kind: "exact_count" }),
      observations: obs,
      difference_edges: diffs
    };
    const oracle = bruteForceOptimal(candidates, 3, maxTotalTokens, taskCtx, realEncoderFit);

    // Also pass an over-budget incumbent (cand-0 + cand-4 + cand-7 exceeds maxEncodedBytes) and confirm 0% survival
    const fullRun = selectJointIntervalUnionPack({
      candidates,
      max_slots: 3,
      max_source_bytes: maxTotalTokens,
      incumbent_candidate_ids: ["cand-0", "cand-4", "cand-7"],
      task_context: taskCtx,
      fit_pack: realEncoderFit,
      meter: new SourceSemanticResourceLedger({ work_units: 500_000, memory_bytes: 20_000_000 })
    });
    expect([...fullRun.selected_candidate_ids].sort()).toEqual(oracle.bestIds);
    expect(realEncoderFit(fullRun.selected_candidate_ids.map((id) => candidates.find((c) => c.candidate_id === id)!))).toBe(true);
    expect(fullRun.anytime_bounds).toEqual(expect.objectContaining({
      lower_bound_L: oracle.optScalar,
      upper_bound_U: oracle.optScalar,
      stop_reason: "optimal_exhausted",
      encoder_fit_verified: true
    }));

    // Sweep interruption work budgets w = 1 .. W_max across exact_count & at_least_k(2)
    for (const objective of [{ kind: "exact_count" }, { kind: "at_least_k", threshold_k: 2 }] as const) {
      const subCtx: PackTaskContext = { contract: contractFor(objective), observations: obs.slice(0, 7), difference_edges: diffs.filter((d) => !d.left_observation_id.endsWith("7") && !d.left_observation_id.endsWith("8") && !d.left_observation_id.endsWith("9") && !d.right_observation_id.endsWith("7") && !d.right_observation_id.endsWith("8") && !d.right_observation_id.endsWith("9")) };
      const subCands = candidates.slice(0, 7);
      const subOracle = bruteForceOptimal(subCands, 3, 250, subCtx);
      let completedAt = -1;
      for (let w = 1; w <= 5000; w = w < 200 ? w + 1 : w + 100) {
        const res = selectJointIntervalUnionPack({
          candidates: subCands,
          max_slots: 3,
          max_source_bytes: 250,
          task_context: subCtx,
          meter: new SourceSemanticResourceLedger({ work_units: w, memory_bytes: 10_000_000 })
        });
        const bounds = PackAnytimeBoundsSchema.parse(res.anytime_bounds);
        expect(bounds.lower_bound_L).toBeLessThanOrEqual(subOracle.optScalar);
        expect(subOracle.optScalar).toBeLessThanOrEqual(bounds.upper_bound_U);
        if (bounds.stop_reason === "optimal_exhausted") {
          expect(bounds.lower_bound_L).toBe(subOracle.optScalar);
          expect(bounds.upper_bound_U).toBe(subOracle.optScalar);
          expect(bounds.frontier_summary.unsplit_nodes).toBe(0);
          completedAt = w;
          break;
        }
        expect(bounds.stop_reason).toBe("budget_interrupted");
        expect(bounds.frontier_summary.unsplit_nodes).toBeGreaterThan(0);
      }
      expect(completedAt).toBeGreaterThan(0);

      // Cancelled after 3 nodes also preserves L <= OPT <= U
      let checks = 0;
      const cancelledRes = selectJointIntervalUnionPack({
        candidates: subCands,
        max_slots: 3,
        max_source_bytes: 250,
        task_context: subCtx,
        cancelled: () => { checks += 1; return checks > 3; },
        meter: new SourceSemanticResourceLedger({ work_units: 500_000, memory_bytes: 10_000_000 })
      });
      expect(cancelledRes.anytime_bounds?.stop_reason).toBe("cancelled");
      expect(cancelledRes.anytime_bounds!.lower_bound_L).toBeLessThanOrEqual(subOracle.optScalar);
      expect(subOracle.optScalar).toBeLessThanOrEqual(cancelledRes.anytime_bounds!.upper_bound_U);
    }

    // Verify closed scope certificate compatibility helper compiles cleanly
    const scopeCert: ScopeCertificate = {
      status: "exhausted_under_contract", domain_id: "dom-wp3", task_revision: "rev-wp3",
      manifest_digest: computeInventoryManifestDigest([]), inventory_pins: [],
      observed_coverage_digest: computeExtractionCoverageDigest([]), extraction_receipts: [],
      closure_basis: "complete_authorized_inventory", conditional_on_extraction: true
    };
    expect(scopeCert.status).toBe("exhausted_under_contract");
  });

  it("does not let private A2 falsely prune workspace-pinned A1 when suffix C3 overlaps [0, 90) on r1, and orders +08:00 vs Z instants properly", () => {
    const meter = () => new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 });
    const pinR1 = { workspace_id: "ws-wp3", root_id: "r1", source_version: "v1", content_digest: "dig-r1" };
    const pinR2 = { workspace_id: "ws-wp3", root_id: "r2", source_version: "v1", content_digest: "dig-r2" };
    // A2 (access 0, 80B on r2) runs BEFORE A1 (access 1, 100B on r1), both score 1.
    // Suffix C3 (root r3) overlaps [0, 90) on r1 plus 10B private: A1 u C3 = 110B <= B=110B (OPT=2), A2 u C3 = 80+90+10 = 180B > 110B.
    const candidates: PackCandidatePassage[] = [
      {
        candidate_id: "A2", root_id: "r2", source_version: "v1", content_digest: "dig-r2",
        intervals: [{ ...pinR2, start_byte: 0, end_byte: 80 }],
        unlocked_component_ids: ["u-a"], obligation_ids: [], access_position: 0
      },
      {
        candidate_id: "A1", root_id: "r1", source_version: "v1", content_digest: "dig-r1",
        intervals: [{ ...pinR1, start_byte: 0, end_byte: 100 }],
        unlocked_component_ids: ["u-a"], obligation_ids: [], access_position: 1
      },
      {
        candidate_id: "C3", root_id: "r3", source_version: "v1", content_digest: "dig-r3",
        intervals: [
          { ...pinR1, start_byte: 0, end_byte: 90 },
          { workspace_id: "ws-wp3", root_id: "r3-priv", source_version: "v1", content_digest: "dig-r3-priv", start_byte: 0, end_byte: 10 }
        ],
        unlocked_component_ids: ["u-c"], obligation_ids: [], access_position: 2
      }
    ];
    const res = selectJointIntervalUnionPack({ candidates, max_slots: 2, max_source_bytes: 110, meter: meter() });
    expect([...res.selected_candidate_ids].sort()).toEqual(["A1", "C3"]);
    expect(res.unlocked_component_count).toBe(2);
    expect(res.total_interval_union_bytes).toBe(110);

    // Latest instant normalization: 2026-05-01T12:00:00Z > 2026-05-01T15:00:00+08:00 (07:00Z),
    // and 2026-05-01T15:00:00+08:00 matches 2026-05-01T07:00:00Z identically in dominance bucket signature.
    const expLate = makeExp("rlate", "dog Zeta", "ws-wp3");
    const expEarly = makeExp("rearly", "dog Y", "ws-wp3");
    const expEarlyUtc = makeExp("rearly-utc", "dog Y2", "ws-wp3");
    const catLate = catWith(expLate, ["dog Zeta"]);
    const catEarly = catWith(expEarly, ["dog Y"]);
    const catEarlyUtc = catWith(expEarlyUtc, ["dog Y2"]);
    const obsLate = admitObs(catLate, "o-late", "dog Zeta", "true", "2026-05-01T12:00:00Z", "Zeta");
    const obsEarly = admitObs(catEarly, "o-early", "dog Y", "true", "2026-05-01T15:00:00+08:00", "Y");
    const obsEarlyUtc = admitObs(catEarlyUtc, "o-early-utc", "dog Y2", "true", "2026-05-01T07:00:00Z", "Y2");
    const pins = [expLate, expEarly, expEarlyUtc].map((e) => ({
      workspace_id: e.workspace_id, root_id: e.root_id, source_version: e.source_version, content_digest: e.content_digest, byte_length: e.end_byte
    }));
    const receipts = [
      { workspace_id: "ws-wp3", root_id: "rlate", source_version: "v1", content_digest: expLate.content_digest, covered_intervals: [[0, expLate.end_byte]] as const, observation_ids: ["o-late"] },
      { workspace_id: "ws-wp3", root_id: "rearly", source_version: "v1", content_digest: expEarly.content_digest, covered_intervals: [[0, expEarly.end_byte]] as const, observation_ids: ["o-early"] },
      { workspace_id: "ws-wp3", root_id: "rearly-utc", source_version: "v1", content_digest: expEarlyUtc.content_digest, covered_intervals: [[0, expEarlyUtc.end_byte]] as const, observation_ids: ["o-early-utc"] }
    ];
    const latestCert: ScopeCertificate = {
      status: "exhausted_under_contract", domain_id: "dom-wp3", task_revision: "rev-wp3",
      manifest_digest: computeInventoryManifestDigest(pins), inventory_pins: pins,
      observed_coverage_digest: computeExtractionCoverageDigest(receipts),
      extraction_receipts: receipts,
      closure_basis: "complete_authorized_inventory", conditional_on_extraction: true
    };
    const latestCtx: PackTaskContext = {
      contract: contractFor({ kind: "latest" }),
      observations: [obsEarly, obsEarlyUtc, obsLate],
      scope_certificate: latestCert
    };
    const cEarly: PackCandidatePassage = { candidate_id: "early", root_id: "rearly", source_version: "v1", content_digest: expEarly.content_digest, intervals: [{ workspace_id: "ws-wp3", root_id: "rearly", source_version: "v1", content_digest: expEarly.content_digest, start_byte: 0, end_byte: expEarly.end_byte }], unlocked_component_ids: [], obligation_ids: [], access_position: 0 };
    const cEarlyUtc: PackCandidatePassage = { candidate_id: "early-utc", root_id: "rearly-utc", source_version: "v1", content_digest: expEarlyUtc.content_digest, intervals: [{ workspace_id: "ws-wp3", root_id: "rearly-utc", source_version: "v1", content_digest: expEarlyUtc.content_digest, start_byte: 0, end_byte: expEarlyUtc.end_byte }], unlocked_component_ids: [], obligation_ids: [], access_position: 1 };
    const cLate: PackCandidatePassage = { candidate_id: "late", root_id: "rlate", source_version: "v1", content_digest: expLate.content_digest, intervals: [{ workspace_id: "ws-wp3", root_id: "rlate", source_version: "v1", content_digest: expLate.content_digest, start_byte: 0, end_byte: expLate.end_byte }], unlocked_component_ids: [], obligation_ids: [], access_position: 2 };
    const suffix = buildSuffixInteractionIndex([cEarly, cEarlyUtc, cLate], latestCtx);
    const sigEarlyOffset = buildSharedSignatureAndPrivCost([cEarly], new Set(["rearly"]), 3, suffix, latestCtx);
    const sigEarlyZ = buildSharedSignatureAndPrivCost([cEarlyUtc], new Set(["rearly-utc"]), 3, suffix, latestCtx);
    const sigLateZ = buildSharedSignatureAndPrivCost([cLate], new Set(["rlate"]), 3, suffix, latestCtx);
    expect(sigEarlyOffset.key).toBe(sigEarlyZ.key);
    expect(sigLateZ.key).not.toBe(sigEarlyOffset.key);
  });
});
