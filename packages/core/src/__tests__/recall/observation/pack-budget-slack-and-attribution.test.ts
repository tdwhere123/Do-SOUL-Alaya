import {
  SourceSemanticResourceLedger,
  type GroundedObservation,
  type HostSpanCatalog,
  type PackCandidatePassage,
  type RecallTaskEvidenceContext,
  type SoulRecallPassageResponse,
  type SourceExposureDescriptor,
  type TaskContract
} from "@do-soul/alaya-protocol";
import { describe, expect, it } from "vitest";
import {
  admitGroundedDifferenceEdge,
  admitGroundedObservation,
  completePackWithBudgetSlack,
  issueHostSpanCatalog,
  reduceTaskEvidence,
  requireHostSpan,
  resolveDeterministicSubjectMatch,
  selectJointIntervalUnionPack,
  verifyDecodedDeliveryEvidence
} from "../../../index.js";

function makeExposure(rootId: string, text: string, label?: string, speaker?: string): SourceExposureDescriptor {
  return {
    workspace_id: "ws-slack",
    root_id: rootId,
    source_version: "v1",
    content_digest: `dig-${rootId}`,
    start_byte: 0,
    end_byte: Buffer.byteLength(text, "utf8"),
    text,
    ...(speaker === undefined ? {} : { turn_attribution: { speaker, host_role: "user" } }),
    ...(label === undefined ? {} : { delivery_slot: { delivery_id: "del-slack", label } })
  };
}

function makeCatalog(exp: SourceExposureDescriptor, subspans: readonly string[]): HostSpanCatalog {
  return issueHostSpanCatalog(exp, {
    requested_subspans: subspans.map((sub) => {
      const idx = exp.text.indexOf(sub);
      if (idx < 0) throw new Error(`missing subspan ${sub}`);
      const rel_start = Buffer.byteLength(exp.text.slice(0, idx), "utf8");
      return { rel_start, rel_end: rel_start + Buffer.byteLength(sub, "utf8") };
    })
  });
}

function admitObs(cat: HostSpanCatalog, id: string, sub: string, subjectMatch: GroundedObservation["subject_match"] = "true"): GroundedObservation {
  const res = admitGroundedObservation(cat, {
    observation_id: id,
    task_revision: "rev-slack",
    root_id: cat.exposure.root_id,
    source_version: cat.exposure.source_version,
    content_digest: cat.exposure.content_digest,
    mention_span_id: requireHostSpan(cat, sub).span_id,
    caller_quote: sub,
    canonical_key: sub,
    subject_match: subjectMatch,
    category_match: "true",
    realization_state: "realized_current",
    temporal_reading: { kind: "undated" }
  });
  if (res.status !== "admitted") throw new Error(res.reason);
  return res.observation;
}

function candidateFromRanges(
  candidateId: string,
  exp: SourceExposureDescriptor,
  ranges: readonly Readonly<[number, number]>[],
  accessPosition: number
): PackCandidatePassage {
  return {
    candidate_id: candidateId,
    root_id: exp.root_id,
    source_version: exp.source_version,
    content_digest: exp.content_digest,
    ...(exp.delivery_slot?.label === undefined ? {} : { label: exp.delivery_slot.label }),
    intervals: ranges.map(([start_byte, end_byte]) => ({
      workspace_id: exp.workspace_id,
      root_id: exp.root_id,
      source_version: exp.source_version,
      content_digest: exp.content_digest,
      start_byte,
      end_byte
    })),
    unlocked_component_ids: [],
    obligation_ids: [],
    access_position: accessPosition
  };
}

function toPassageWire(
  deliveryId: string,
  pack: readonly PackCandidatePassage[],
  exposures: readonly SourceExposureDescriptor[]
): SoulRecallPassageResponse {
  const byRoot = new Map(exposures.map((e) => [e.root_id, e]));
  return {
    response_view: "passage",
    passage_version: 1,
    passage_kind: "page",
    delivery_id: deliveryId,
    total_count: pack.length,
    items: pack.map((c, idx) => {
      const exp = byRoot.get(c.root_id)!;
      const bytes = Buffer.from(exp.text, "utf8");
      const sorted = [...c.intervals].sort((a, b) => a.start_byte - b.start_byte);
      const fragments = sorted.map((iv) => ({
        start_byte: iv.start_byte,
        end_byte: iv.end_byte,
        text: bytes.subarray(iv.start_byte, iv.end_byte).toString("utf8")
      }));
      const firstStart = sorted[0]!.start_byte;
      const lastEnd = sorted[sorted.length - 1]!.end_byte;
      return {
        kind: "source_passage" as const,
        rank: idx + 1,
        label: c.label ?? `R${String(idx + 1).padStart(2, "0")}`,
        source_target: {
          root_kind: "source_record" as const,
          root_id: exp.root_id,
          source_version: exp.source_version,
          content_digest: exp.content_digest
        },
        payload_available: true,
        fragments,
        coverage: {
          covered_intervals: sorted.map((iv) => ({ start_byte: iv.start_byte, end_byte: iv.end_byte })),
          retained_extent: "body" as const,
          more_before: firstStart > exp.start_byte,
          more_after: lastEnd < exp.end_byte,
          next_offset: lastEnd < exp.end_byte ? lastEnd : null,
          original_fidelity: firstStart === exp.start_byte && lastEnd === exp.end_byte ? "original_body" as const : "reduced" as const
        }
      };
    })
  };
}

describe("Note 6.1 monotone budget-slack completion & language-agnostic attribution guard", () => {
  it("widens cropped single/multi-window selections monotonically (S >= P*) and prepends opening span when full fails budget", () => {
    const padMiddle = "x".repeat(140);
    const t1 = `Speaker: Melanie\nFirst window mentions Luna.\n${padMiddle}\nSecond window mentions Bailey.`;
    const t2 = "Speaker: Melanie\nAdopted Oliver in July extra.";
    const t3 = "Speaker: Melanie\nUnselected Tier-1 observation for Milo the dog.";
    const t4 = "Speaker: Bob\nPage-2 opened context without observations.";
    const t5 = "Speaker: Bob\nPage-1 leftover context.";

    const e1 = makeExposure("r1", t1, "R01", "Melanie");
    const e2 = makeExposure("r2", t2, "R02", "Melanie");
    const e3 = makeExposure("r3", t3, "R03", "Melanie");
    const e4 = makeExposure("r4", t4, "R04", "Bob");
    const e5 = makeExposure("r5", t5, "R05", "Bob");

    const cat1 = makeCatalog(e1, ["Luna", "Bailey"]);
    const cat2 = makeCatalog(e2, ["Oliver"]);
    const cat3 = makeCatalog(e3, ["Milo"]);
    const cat4 = makeCatalog(e4, ["Page-2 opened context"]);
    const cat5 = makeCatalog(e5, ["Page-1 leftover"]);

    const luna = admitObs(cat1, "obs-luna", "Luna");
    const bailey = admitObs(cat1, "obs-bailey", "Bailey");
    const oliver = admitObs(cat2, "obs-oliver", "Oliver");
    const milo = admitObs(cat3, "obs-milo", "Milo");

    const w1aStart = Buffer.byteLength("Speaker: Melanie\n", "utf8");
    const w1aEnd = w1aStart + Buffer.byteLength("First window mentions Luna.", "utf8");
    const w1bStart = Buffer.byteLength(`Speaker: Melanie\nFirst window mentions Luna.\n${padMiddle}\n`, "utf8");
    const w1bEnd = e1.end_byte;
    const w2Start = Buffer.byteLength("Speaker: Melanie\n", "utf8");
    const w2End = w2Start + Buffer.byteLength("Adopted Oliver in July", "utf8");

    const sel1 = candidateFromRanges("R01", e1, [[w1aStart, w1aEnd], [w1bStart, w1bEnd]], 0);
    const sel2 = candidateFromRanges("R02", e2, [[w2Start, w2End]], 1);
    const cand3 = candidateFromRanges("R03", e3, [[0, e3.end_byte]], 2);
    const cand4 = candidateFromRanges("R04", e4, [[0, e4.end_byte]], 3);
    const cand5 = candidateFromRanges("R05", e5, [[0, e5.end_byte]], 4);

    // Budget allows widening R02 to full, prepending opening line on R01 (full R01 does not fit),
    // and adding R03 (Tier 1 full) + R04 (Tier 2 catalog-aligned prefix) while strictly capping bytes & slots.
    const maxSourceBytes = 208;
    const completed = completePackWithBudgetSlack({
      selected: [sel1, sel2],
      candidates: [sel1, sel2, cand3, cand4, cand5],
      exposures: [e1, e2, e3, e4, e5],
      catalogs: [cat1, cat2, cat3, cat4, cat5],
      observations: [luna, bailey, oliver, milo],
      page1_count: 3,
      max_slots: 4,
      max_source_bytes: maxSourceBytes,
      min_prefix_slack_bytes: 10,
      min_prefix_span_bytes: 5
    });

    expect(completed.widened_candidate_ids).toEqual(["R02"]);
    expect(completed.prepended_prefix_candidate_ids).toEqual(["R01"]);
    expect(completed.added_exposure_candidate_ids).toEqual(["R03", "R04"]);
    expect(completed.total_slots).toBe(4);
    expect(completed.total_interval_union_bytes).toBeLessThanOrEqual(maxSourceBytes);

    // Monotone invariant S >= P*: every original interval of sel1 & sel2 remains 100% covered.
    const byRoot = new Map(completed.selected.map((c) => [c.root_id, c]));
    for (const orig of [sel1, sel2]) {
      const widened = byRoot.get(orig.root_id)!;
      for (const iv of orig.intervals) {
        expect(widened.intervals.some((w) => w.start_byte <= iv.start_byte && iv.end_byte <= w.end_byte)).toBe(true);
      }
    }
    // R01 opening span [0, w1aEnd) is now covered.
    expect(byRoot.get("r1")!.intervals[0]!.start_byte).toBe(0);
    // R04 prefix window is UTF-8 catalog-span aligned.
    const r4End = byRoot.get("r4")!.intervals[0]!.end_byte;
    expect(r4End).toBeGreaterThan(0);
    expect(r4End).toBeLessThan(e4.end_byte);
    expect(cat4.spans.some((s) => s.abs_end === r4End)).toBe(true);
  });

  it("preserves DeliveryReceipt witnesses & TaskEvidenceReducer bounds when widening P* -> S and respects fit_pack rollback", () => {
    const e1 = makeExposure("p1", "User: Melanie: Luna is playful. Extra filler words here.", "R01", "Melanie");
    const e2 = makeExposure("p2", "User: Melanie: Bailey arrived in August. More filler text.", "R02", "Melanie");
    const e3 = makeExposure("p3", "User: Melanie: Extra unrequested note.", "R03", "Melanie");
    const cat1 = makeCatalog(e1, ["Luna"]);
    const cat2 = makeCatalog(e2, ["Bailey"]);
    const cat3 = makeCatalog(e3, ["Extra unrequested note"]);

    const luna = admitObs(cat1, "o-luna", "Luna");
    const bailey = admitObs(cat2, "o-bailey", "Bailey");
    const diff = admitGroundedDifferenceEdge({
      edge_id: "d-lb",
      left_observation_id: "o-luna",
      right_observation_id: "o-bailey",
      epistemic_status: "structural_exact"
    }, [luna, bailey], [cat1, cat2]);

    const contract: TaskContract = {
      contract_version: 1,
      task_revision: "rev-slack",
      query_digest: "qd-slack",
      objective: { kind: "exact_count" },
      subject_requirement: "attributed_match",
      temporal_requirement: { kind: "any" },
      allowed_realization_states: ["realized_current"],
      declared_scope: { domain_id: "dom-slack", scope_kind: "open_corpus" }
    };

    const full1 = candidateFromRanges("R01", e1, [[0, e1.end_byte]], 0);
    const full2 = candidateFromRanges("R02", e2, [[0, e2.end_byte]], 1);
    const full3 = candidateFromRanges("R03", e3, [[0, e3.end_byte]], 2);

    const packed = selectJointIntervalUnionPack({
      candidates: [full1, full2, full3],
      max_slots: 3,
      max_source_bytes: 200,
      task_context: {
        contract,
        observations: [luna, bailey],
        difference_edges: [diff],
        exposures: [e1, e2, e3],
        catalogs: [cat1, cat2, cat3],
        max_window_bytes: 24,
        max_windows_per_exposure: 1
      },
      meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 })
    });
    expect(packed.status).toBe("optimal");
    expect(packed.certified_min_distinct).toBe(2);

    // Reconstruct cropped selected P* from projected_windows
    const pStar: PackCandidatePassage[] = packed.selected_candidate_ids.map((cid, idx) => {
      const exp = cid === "R01" ? e1 : e2;
      const proj = packed.projected_windows![cid]!;
      return candidateFromRanges(cid, exp, proj.fragments.map((f) => [f.start_byte, f.end_byte]), idx);
    });

    // Reject R03 via fit_pack while allowing widening of R01 and R02
    const completed = completePackWithBudgetSlack({
      selected: pStar,
      candidates: [full1, full2, full3],
      exposures: [e1, e2, e3],
      catalogs: [cat1, cat2, cat3],
      observations: [luna, bailey],
      max_slots: 3,
      max_source_bytes: 200,
      fit_pack: (pack) => pack.every((c) => c.root_id !== "p3")
    });
    expect(completed.selected.some((c) => c.root_id === "p3")).toBe(false);
    expect([...completed.widened_candidate_ids].sort()).toEqual(["R01", "R02"]);

    const taskEvidence: RecallTaskEvidenceContext = {
      mode: "select",
      contract,
      observations: [luna, bailey],
      difference_edges: [diff],
      observation_producer: "caller_supplied"
    };
    const resourceVector = {
      max_encoded_bytes: 8192,
      max_total_tokens: 2000,
      max_total_tokens_unit: "utf8_bytes" as const,
      page_budget: 1,
      work_units_spent: 10,
      memory_bytes_spent: 1024,
      native_bytes_read: 100,
      provider_calls: 0,
      garden_enqueue: 0 as const,
      open_actions_taken: 0
    };
    const baseReceipt = verifyDecodedDeliveryEvidence({
      wire: toPassageWire("del-base", pStar, [e1, e2]),
      workspace_id: "ws-slack",
      request_digest: "req-1",
      snapshot_id: "snap-1",
      program_kind: "native_query",
      selector_mode: "select",
      candidate_count: 3,
      selected_roots: pStar.map((c) => c.root_id),
      task_evidence: taskEvidence,
      stage_timings_ms: { compile_ms: 1, acquire_ms: 1, observe_ms: 1, select_ms: 1, encode_ms: 1, verify_ms: 0, total_ms: 5 },
      resource_vector: resourceVector
    });
    const completedReceipt = verifyDecodedDeliveryEvidence({
      wire: toPassageWire("del-comp", completed.selected, [e1, e2, e3]),
      workspace_id: "ws-slack",
      request_digest: "req-1",
      snapshot_id: "snap-1",
      program_kind: "native_query",
      selector_mode: "select",
      candidate_count: 3,
      selected_roots: completed.selected.map((c) => c.root_id),
      task_evidence: taskEvidence,
      stage_timings_ms: { compile_ms: 1, acquire_ms: 1, observe_ms: 1, select_ms: 1, encode_ms: 1, verify_ms: 0, total_ms: 5 },
      resource_vector: resourceVector
    });

    expect(completedReceipt.observed_count_bounds.min).toBeGreaterThanOrEqual(baseReceipt.observed_count_bounds.min);
    expect(completedReceipt.observed_count_bounds.max).toBeLessThanOrEqual(baseReceipt.observed_count_bounds.max);
    expect(completedReceipt.recoverable_observation_ids).toEqual(baseReceipt.recoverable_observation_ids);
    expect(completedReceipt.dropped_or_stale_observation_ids).toEqual([]);
    expect(completedReceipt.within_wire_budget).toBe(true);

    const redBase = reduceTaskEvidence({
      contract,
      observations: [luna, bailey],
      difference_edges: [diff],
      delivered_intervals: pStar.flatMap((c) => c.intervals)
    });
    const redComp = reduceTaskEvidence({
      contract,
      observations: [luna, bailey],
      difference_edges: [diff],
      delivered_intervals: completed.selected.flatMap((c) => c.intervals)
    });
    expect(redComp.observed_count_bounds.min).toBeGreaterThanOrEqual(redBase.observed_count_bounds.min);
    expect(redComp.observed_count_bounds.max).toBeLessThanOrEqual(redBase.observed_count_bounds.max);
  });

  it("separates English and CJK speaker/holder attribution without English lexeme lists", () => {
    // 1. Absent or generic asked_subject preserves declared_subject_match
    expect(resolveDeterministicSubjectMatch({
      declared_subject_match: "unknown",
      asked_subject: "caller",
      holder_name: "Melanie",
      turn_attribution: { speaker: "Caroline" },
      exposure_text: "Caroline: I adopted a cat."
    })).toBe("unknown");

    // 2. Mismatched concrete holder_name -> "false"
    expect(resolveDeterministicSubjectMatch({
      declared_subject_match: "true",
      asked_subject: "Melanie",
      holder_name: "Caroline",
      exposure_text: "I adopted a cat named Oscar."
    })).toBe("false");

    // Generic holder_name ("caller" / "unknown") does not trigger mismatch
    expect(resolveDeterministicSubjectMatch({
      declared_subject_match: "true",
      asked_subject: "Melanie",
      holder_name: "caller",
      turn_attribution: { speaker: "user" },
      exposure_text: "I adopted Luna."
    })).toBe("true");

    // 3. Concrete speaker != asked_subject and asked_subject absent from body (even with leading SpeakerName: prefix) -> "false"
    expect(resolveDeterministicSubjectMatch({
      declared_subject_match: "true",
      asked_subject: "Caroline",
      turn_attribution: { speaker: "Melanie", host_role: "user" },
      exposure_text: "User: Melanie: Caroline is great—no wait, I actually meant my own cat Luna."
    })).toBe("true");

    expect(resolveDeterministicSubjectMatch({
      declared_subject_match: "true",
      asked_subject: "Caroline",
      turn_attribution: { speaker: "Melanie", host_role: "user" },
      exposure_text: "User: Melanie: I adopted Luna and Bailey this summer."
    })).toBe("false");

    // Even if speaker's own prefix contains asked_subject? Wait: speaker="Melanie", prefix="Melanie:", body lacks "Melanie"
    // When asked_subject="Melanie" and speaker="Melanie", Rule 3 passes immediately.
    expect(resolveDeterministicSubjectMatch({
      declared_subject_match: "true",
      asked_subject: "Melanie",
      turn_attribution: { speaker: "Melanie", host_role: "user" },
      exposure_text: "Melanie: I adopted Luna."
    })).toBe("true");

    // CJK multilingual attribution separation (full-width NFKC normalization & ideographic substring check)
    expect(resolveDeterministicSubjectMatch({
      declared_subject_match: "true",
      asked_subject: "小红",
      holder_name: "小明",
      exposure_text: "小明：我昨天买了一只橘猫。"
    })).toBe("false");

    expect(resolveDeterministicSubjectMatch({
      declared_subject_match: "true",
      asked_subject: "小红",
      turn_attribution: { speaker: "小明", host_role: "user" },
      exposure_text: "小明：我今天去公园散步了。"
    })).toBe("false");

    expect(resolveDeterministicSubjectMatch({
      declared_subject_match: "true",
      asked_subject: "小红",
      turn_attribution: { speaker: "小明", host_role: "user" },
      exposure_text: "小明：小红昨天告诉我她养了两只猫。"
    })).toBe("true");

    // NFKC full-width / case-insensitive ASCII + matching concrete holder
    expect(resolveDeterministicSubjectMatch({
      declared_subject_match: "unknown",
      asked_subject: "Ａｌｉｃｅ",
      holder_name: "alice smith",
      turn_attribution: { speaker: "Bob" },
      exposure_text: "Bob: Alice went hiking."
    })).toBe("unknown");

    // Spaced Latin prefix/substring names ("Sam" vs "Samantha", "Dan" vs "Jordan") do NOT falsely match
    expect(resolveDeterministicSubjectMatch({
      declared_subject_match: "true",
      asked_subject: "Sam",
      holder_name: "Samantha",
      exposure_text: "Samantha: I bought a road bike."
    })).toBe("false");

    expect(resolveDeterministicSubjectMatch({
      declared_subject_match: "true",
      asked_subject: "Dan",
      turn_attribution: { speaker: "Jordan", host_role: "user" },
      exposure_text: "Jordan: I adopted a golden retriever."
    })).toBe("false");
  });
});
