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
import { bruteForcePackOracle } from "./pack-selection-oracle.js";
import { isStrictlyBetter } from "../../../recall/observation/interval-union-pack-selector.js";
import type { PackScore } from "../../../recall/observation/pack-score-evaluation.js";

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

describe("WP3 Shared-Source Dominance, Encoder Fit & Anytime Bounds", () => {
  it("prefers the narrower envelope at an equal lower bound in closed scope", () => {
    const wide: PackScore = {
      certified_complete: false, scope_closed: true, min_distinct: 3, max_distinct: 5, ambiguity_width: 2,
      temporal_grounded_count: 0, residual_count: 1, latest_support: 0,
      joined_binding_count: 0, endpoint_delta_resolved: 0, endpoint_evidence_tier: 0, endpoint_temporal_witness_count: 0,
      witnessed_goal_count: 0, latest_order_key: "",
      unlocked_component_count: 0,
      obligation_count: 0, retention_priority_sum: 0, covered_obligations: [], slot_count: 1, interval_union_bytes: 10,
      access_position_sum: 0, has_tentative_conflict: false
    };
    const narrow = { ...wide, max_distinct: 3, ambiguity_width: 0 };
    expect(isStrictlyBetter(narrow, wide, true, { kind: "exact_count" })).toBe(true);
    expect(isStrictlyBetter(wide, narrow, true, { kind: "exact_count" })).toBe(false);
    const certifiedLatest = { ...narrow, min_distinct: 2, max_distinct: 2, latest_support: 1, certified_complete: true };
    expect(isStrictlyBetter(narrow, certifiedLatest, true, { kind: "latest" })).toBe(true);
  });

  it("keeps the incumbent lower bound attainable when a separate pack certifies zero", () => {
    const exposures = [makeExp("positive", "dog Luna"), makeExp("empty-scope", "no matches")];
    const observation = admitObs(catWith(exposures[0]!, ["dog Luna"]), "positive", "dog Luna");
    const candidates = exposures.map((exp, i): PackCandidatePassage => ({
      candidate_id: exp.root_id, root_id: exp.root_id, source_version: exp.source_version, content_digest: exp.content_digest,
      intervals: [{ workspace_id: exp.workspace_id, root_id: exp.root_id, source_version: exp.source_version,
        content_digest: exp.content_digest, start_byte: 0, end_byte: exp.end_byte }],
      unlocked_component_ids: [], obligation_ids: [], access_position: i
    }));
    const { workspace_id, root_id, source_version, content_digest, end_byte } = exposures[1]!;
    const pin = { workspace_id, root_id, source_version, content_digest };
    const pins = [{ ...pin, byte_length: end_byte }];
    const receipts = [{ ...pin, covered_intervals: [[0, end_byte]] as const, observation_ids: [] }];
    const scope_certificate: ScopeCertificate = {
      status: "exhausted_under_contract", task_revision: "rev-wp3", domain_id: "dom-wp3",
      closure_basis: "complete_authorized_inventory", conditional_on_extraction: true,
      manifest_digest: computeInventoryManifestDigest(pins), inventory_pins: pins,
      observed_coverage_digest: computeExtractionCoverageDigest(receipts), extraction_receipts: receipts
    };
    const candidate_observation_ids = new Map([["positive", ["positive"]], ["empty-scope", []]]);
    for (const objective of [{ kind: "exact_count" }, { kind: "at_least_k", threshold_k: 3 }, { kind: "enumerate" }] as const) {
      const contract = { ...contractFor(objective), declared_scope: { domain_id: "dom-wp3", scope_kind: "frozen_authorized_subset" as const } };
      expect(reduceTaskEvidence({
        contract, scope_certificate, observations: [], delivered_intervals: candidates[1]!.intervals
      })).toMatchObject({ semantic_status: "certified_complete", observed_count_bounds: { min: 0, max: 0 } });
      const task_context = { contract, scope_certificate, observations: [observation], candidate_observation_ids };
      const select = (cancelled: () => boolean) => selectJointIntervalUnionPack({
        candidates, task_context, max_slots: 1, max_source_bytes: 20, incumbent_candidate_ids: ["positive"], cancelled,
        meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 })
      });
      const interrupted = select(() => true);
      const complete = select(() => false);
      expect(interrupted.anytime_bounds).toMatchObject({ lower_bound_L: 1, upper_bound_U: 1, stop_reason: "cancelled" });
      expect(complete.anytime_bounds).toMatchObject({ lower_bound_L: 1, upper_bound_U: 1, stop_reason: "optimal_exhausted" });
      expect(complete.selected_candidate_ids).toEqual(["positive"]);
    }
  });

  it("matches exhaustive selection on open and closed pools with split temporal spans", () => {
    let seed = 17;
    const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
    const day = "2026-01-02T00:00:00Z";
    const temporal_requirement = {
      kind: "within_window" as const, start_iso: "2026-01-01T00:00:00Z",
      end_iso: "2026-01-03T00:00:00Z", interpretation_clock: "2026-01-03T00:00:00Z"
    };
    for (let trial = 0; trial < 8; trial += 1) {
      const exps = Array.from({ length: 6 }, (_, i) => makeExp(`r-${i}`, `pet ${i} time token`));
      const observations = exps.map((exp, i): GroundedObservation => {
        const sub = `pet ${i}`;
        const cat = catWith(exp, [sub, "time token"]);
        const truth = i === 0 ? "true" : i === 1 ? "unknown" : (["false", "unknown", "true"] as const)[Math.floor(random() * 3)]!;
        const obs = admitObs(cat, `obs-${i}`, sub, truth);
        if (i > 1 && random() < 0.5) return obs;
        return { ...obs, temporal_reading: { kind: "interval", start_iso: day, end_iso: day, time_span: requireHostSpan(cat, "time token") } };
      });
      const interval = (exp: SourceExposureDescriptor, start_byte: number, end_byte: number) => ({
        workspace_id: exp.workspace_id, root_id: exp.root_id, source_version: exp.source_version, content_digest: exp.content_digest,
        start_byte, end_byte
      });
      const candidates = exps.map((exp, i): PackCandidatePassage => ({
        candidate_id: `c-${i}`, root_id: exp.root_id, source_version: exp.source_version, content_digest: exp.content_digest,
        intervals: i === 2
          ? [interval(exps[1]!, 7, exps[1]!.end_byte)]
          : [interval(exp, 0, i === 1 ? 8 : exp.end_byte)],
        obligation_ids: i > 2 && random() < 0.5 ? ["extra"] : [],
        unlocked_component_ids: [], access_position: 2 ** i
      }));
      const pins = exps.slice(0, 2).map((exp) => ({
        workspace_id: exp.workspace_id, root_id: exp.root_id, source_version: exp.source_version, content_digest: exp.content_digest,
        byte_length: exp.end_byte
      }));
      const receipts = pins.map(({ byte_length, ...pin }, i) => ({
        ...pin, covered_intervals: [[0, byte_length]] as const, observation_ids: [`obs-${i}`]
      }));
      const closed: ScopeCertificate = {
        status: "exhausted_under_contract", task_revision: "rev-wp3", domain_id: "dom-wp3",
        closure_basis: "complete_authorized_inventory", conditional_on_extraction: true,
        manifest_digest: computeInventoryManifestDigest(pins), inventory_pins: pins,
        observed_coverage_digest: computeExtractionCoverageDigest(receipts), extraction_receipts: receipts
      };
      const candidate_observation_ids = new Map(candidates.map((c, i) => [c.candidate_id, i === 2 ? [] : [`obs-${i}`]] as const));
      const maxBytes = trial % 2 === 0 ? 35 : 52;
      for (const scope_certificate of [{ status: "open" } as const, closed]) {
        for (const objective of [{ kind: "exact_count" }, { kind: "at_least_k", threshold_k: 2 }, { kind: "enumerate" }] as const) {
          const contract: TaskContract = {
            ...contractFor(objective), temporal_requirement,
            declared_scope: { domain_id: "dom-wp3", scope_kind: "frozen_authorized_subset" }
          };
          const task_context = { contract, scope_certificate, observations, candidate_observation_ids };
          const oracle = bruteForcePackOracle(candidates, 3, maxBytes, task_context);
          const result = selectJointIntervalUnionPack({
            candidates, max_slots: 3, max_source_bytes: maxBytes, task_context,
            meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 })
          });
          expect(result.status).toBe("optimal");
          expect([...result.selected_candidate_ids].sort()).toEqual(oracle.bestIds);
          if (scope_certificate.status === "exhausted_under_contract") expect(oracle.bestIds).toEqual(["c-0", "c-1", "c-2"]);
        }
      }
    }
  });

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
    const oracle = bruteForcePackOracle(candidates, 3, maxTotalTokens, taskCtx, realEncoderFit);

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
      const subOracle = bruteForcePackOracle(subCands, 3, 250, subCtx);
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
});
