import { describe, expect, it } from "vitest";
import type { PackCandidatePassage } from "@do-soul/alaya-protocol";
import {
  admitGroundedObservation, completePackWithBudgetSlack, computeDirectionalPassageCursors,
  issueHostSpanCatalog, mergePassageByteFragments, requireHostSpan
} from "../../../index.js";
import { catWith, makeExp } from "./task-selector-fixtures.js";

describe("structural clause coverage", () => {
  it("keeps digit-delimited punctuation inside a clause", () => {
    const exposure = makeExp("pin", "Approved for $400,000 at 10:30, contingent on inspection.");
    const catalog = issueHostSpanCatalog(exposure);
    expect(catalog.spans.filter(({ kind }) => kind === "clause").map(({ text }) => text)).toEqual([
      "Approved for $400,000 at 10:30", "contingent on inspection"
    ]);
  });
});

describe("passage fragment coverage", () => {
  it("continues at the unread tail when both prefix and tail are open", () => {
    expect(computeDirectionalPassageCursors({
      covered_intervals: [{ start_byte: 6, end_byte: 507 }], more_before: true, more_after: true
    })).toEqual({ prefix_offset: 0, interior_gap_offset: -1, tail_offset: 507, content_continuation_offset: 507 });
  });

  it("preserves UTF-8 coordinates of disjoint runs, including when filling the interior hole", () => {
    const existing = [
      { start_byte: 15, end_byte: 18, text: "犬" },
      { start_byte: 6, end_byte: 9, text: "猫" },
      { start_byte: 9, end_byte: 12, text: "abc" }
    ];
    const merged = mergePassageByteFragments(existing, [{ start_byte: 9, end_byte: 13, text: "abcd" }]);
    expect(merged).toEqual({
      runs: [{ start_byte: 6, end_byte: 13, text: "猫abcd" }, { start_byte: 15, end_byte: 18, text: "犬" }],
      covered_intervals: [{ start_byte: 6, end_byte: 13 }, { start_byte: 15, end_byte: 18 }],
      newly_covered_bytes: 1, has_conflict: false
    });
    expect(computeDirectionalPassageCursors({
      covered_intervals: merged.covered_intervals, more_before: true, more_after: false
    })).toEqual({ prefix_offset: 0, interior_gap_offset: 13, tail_offset: -1, content_continuation_offset: 13 });
    const closed = mergePassageByteFragments(merged.runs, [{ start_byte: 13, end_byte: 15, text: "ef" }]);
    expect(closed.runs).toEqual([{ start_byte: 6, end_byte: 18, text: "猫abcdef犬" }]);
    expect(closed.newly_covered_bytes).toBe(2);
  });

  it("rejects invalid coordinates and does not commit conflicting input bytes", () => {
    const existing = [{ start_byte: 0, end_byte: 3, text: "猫" }];
    expect(() => mergePassageByteFragments(existing, [{ start_byte: 2, end_byte: 4, text: "犬" }])).toThrow();
    expect(mergePassageByteFragments(existing, [{ start_byte: 0, end_byte: 4, text: "犬z" }])).toEqual({
      runs: existing, covered_intervals: [{ start_byte: 0, end_byte: 3 }], newly_covered_bytes: 0, has_conflict: true
    });
  });
});

describe("witness-preserving pack slack", () => {
  it("recovers the supporting and temporal spans before spending slack on an opening prefix", () => {
    const exp = makeExp("pin", "Generic opening.\nitem\nLong unrelated text.\nanchor\ntime");
    const cat = catWith(exp, ["item", "anchor", "time"]);
    const [mention, support, time] = ["item", "anchor", "time"].map((quote) => requireHostSpan(cat, quote));
    const admitted = admitGroundedObservation(cat, {
      observation_id: "obs", task_revision: "rev-plan",
      root_id: exp.root_id, source_version: exp.source_version, content_digest: exp.content_digest,
      mention_span_id: mention!.span_id, supporting_span_ids: [support!.span_id],
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2023-01-01T00:00:00Z", end_iso: "2023-01-01T00:00:00Z", time_span_id: time!.span_id
      }
    });
    if (admitted.status !== "admitted") throw new Error(admitted.reason);
    const selected = {
      ...fullCandidate(exp, "pinned"), intervals: [{ ...fullCandidate(exp, "pinned").intervals[0]!,
        start_byte: mention!.abs_start, end_byte: mention!.abs_end }]
    };
    const completed = completePackWithBudgetSlack({
      selected: [selected], candidates: [selected], exposures: [exp], catalogs: [cat], observations: [admitted.observation],
      max_slots: 1, max_source_bytes: 14
    });
    expect(completed.widened_candidate_ids).toEqual(["pinned"]);
    expect(completed.prepended_prefix_candidate_ids).toEqual([]);
    expect(completed.selected[0]?.intervals).toMatchObject([mention!, support!, time!]
      .map((span) => ({ start_byte: span.abs_start, end_byte: span.abs_end })));
  });

  it("prioritizes newly opened candidate ids independently of filtered exposure order", () => {
    const primary = makeExp("primary", "Primary exposure");
    const opened = makeExp("opened", "Newly opened");
    const candidates = [fullCandidate(primary, "primary-id"), fullCandidate(opened, "opened-id")];
    const completion = completePackWithBudgetSlack({
      selected: [], candidates, exposures: [primary, opened], catalogs: [],
      page1_count: 2, primary_candidate_ids: new Set(["primary-id"]),
      max_slots: 1, max_source_bytes: 100
    });
    expect(completion.added_exposure_candidate_ids).toEqual(["opened-id"]);
  });
});

function fullCandidate(exp: ReturnType<typeof makeExp>, candidateId: string): PackCandidatePassage {
  const { root_id, source_version, content_digest, workspace_id, start_byte, end_byte } = exp;
  return {
    candidate_id: candidateId, root_id, source_version, content_digest,
    intervals: [{ root_id, source_version, content_digest, workspace_id, start_byte, end_byte }],
    unlocked_component_ids: [], obligation_ids: [], access_position: 0
  };
}
