import { afterEach, describe, expect, it, vi } from "vitest";
import { buildQaAnswerContextReceipt } from "../../../runs/qa/qa-answer-context.js";
import { collectOpenPointerRows, collectPublicRecallRows, toQaPublicPassage } from "../../../runs/qa/qa-public-recall.js";
import {
  compactLowerTierDistractors,
  formatIsoWithUtcWeekday,
  normalizePublicQaPassages,
  packDeliveredPassagesForReader
} from "../../../runs/qa/qa-session-passage-pack.js";

const DIGEST_A = `sha256:${"a".repeat(64)}`;
const DIGEST_B = `sha256:${"b".repeat(64)}`;
const DIGEST_C = `sha256:${"c".repeat(64)}`;

afterEach(() => vi.unstubAllEnvs());

function makePinnedRow(id: string, text: string, opts: {
  readonly sourceId?: string;
  readonly sourceTime?: unknown;
  readonly sourceDisclosure?: unknown;
  readonly recordedAt?: string;
  readonly digest?: string;
  readonly speaker?: string;
} = {}) {
  return {
    object_id: id,
    object_kind: "source_evidence",
    payload_available: true,
    content_preview: text,
    ...(opts.sourceId === undefined ? {} : { source_id: opts.sourceId }),
    ...(opts.speaker === undefined ? {} : { speaker: opts.speaker }),
    ...(opts.sourceTime === undefined ? {} : { source_time: opts.sourceTime }),
    ...(opts.sourceDisclosure === undefined ? {} : { source_disclosure: opts.sourceDisclosure }),
    ...(opts.recordedAt === undefined ? {} : { recorded_at: opts.recordedAt }),
    target: {
      kind: "source_evidence",
      workspace_id: "ws-pack",
      root_kind: "source_record",
      root_id: id,
      source_version: "v1",
      content_digest: opts.digest ?? DIGEST_A,
      evidence_object_id: null,
      span: {
        content_start: 0,
        content_end: Buffer.byteLength(text, "utf8"),
        retained_extent: "body",
        content_complete: true,
        original_complete: true
      }
    }
  };
}

describe("source_time strict priority and UTC weekday formatting", () => {
  it("formats valid ISO instants with UTC date and weekday while leaving non-ISO strings untouched", () => {
    expect(formatIsoWithUtcWeekday("2023-05-25T13:14:00.000Z")).toBe("2023-05-25T13:14:00.000Z (2023-05-25 Thu)");
    expect(formatIsoWithUtcWeekday("2023-05-25T23:00:00-04:00")).toBe("2023-05-25T23:00:00-04:00 (2023-05-26 Fri)");
    expect(formatIsoWithUtcWeekday("2023/05/30 (Tue) 21:36")).toBe("2023/05/30 (Tue) 21:36");
    expect(formatIsoWithUtcWeekday("2023-05-09")).toBe("2023-05-09");
    expect(formatIsoWithUtcWeekday(undefined)).toBeUndefined();
  });

  it("prioritizes source_time and Codec v2 source_disclosure over batch recorded_at and never falls back on unknown", () => {
    const recall = {
      delivery_id: "del-time-prio",
      results: [
        makePinnedRow("r-known", "Row 1 known source_time", {
          sourceTime: { kind: "known", at: "2023-05-25T13:14:00.000Z" },
          recordedAt: "2026-10-26T00:00:00.000Z"
        }),
        makePinnedRow("r-unknown", "Row 2 unknown source_time", {
          sourceTime: { kind: "unknown", reason: "not_recorded" },
          recordedAt: "2026-10-26T00:00:00.000Z",
          digest: DIGEST_B
        }),
        makePinnedRow("r-delta-anchor", "Row 3 full disclosure anchor", {
          sourceDisclosure: [
            1, "original_body", "checked_record", null, "2026-10-26T00:00:00.000Z",
            { kind: "known", at: "2023-05-01T10:00:00.000Z" }, { kind: "open", from: "2023-05-01T10:00:00.000Z" },
            "within_interval", { kind: "source_only", qualification: "not_current_proof" }
          ],
          recordedAt: "2026-10-26T00:00:00.000Z",
          digest: DIGEST_C
        }),
        makePinnedRow("r-delta-child", "Row 4 codec v2 delta", {
          sourceDisclosure: { v: 2, "5": { kind: "known", at: "2023-05-03T12:00:00.000Z" } },
          recordedAt: "2026-10-26T00:00:00.000Z",
          digest: DIGEST_C
        }),
        makePinnedRow("r-fallback", "Row 5 recorded_at fallback only", {
          recordedAt: "2023-05-04T09:00:00.000Z",
          digest: DIGEST_B
        })
      ]
    };

    const normalized = normalizePublicQaPassages(recall.results.map((row, idx) => toQaPublicPassage(row, idx)));
    expect(normalized.map((c) => c.eventDate)).toEqual([
      "2023-05-25T13:14:00.000Z",
      undefined,
      "2023-05-01T10:00:00.000Z",
      "2023-05-03T12:00:00.000Z",
      "2023-05-04T09:00:00.000Z"
    ]);
  });

  it("preserves source_time and source_disclosure on open_pointer content and adjacent_context", () => {
    const rows = collectOpenPointerRows({
      object_kind: "source_evidence",
      target: {
        kind: "source_evidence", workspace_id: "ws-pack", root_kind: "source_record",
        root_id: "r-main", source_version: "v1", content_digest: DIGEST_A
      },
      content: {
        object_kind: "source_evidence",
        content: "Main turn text",
        source_time: { kind: "known", at: "2023-05-10T10:00:00.000Z" },
        source_disclosure: [
          1, "original_body", "checked_record", null, "2026-10-26T00:00:00.000Z",
          { kind: "known", at: "2023-05-10T10:00:00.000Z" }, { kind: "open", from: "2023-05-10T10:00:00.000Z" },
          "within_interval", { kind: "source_only", qualification: "not_current_proof" }
        ]
      },
      adjacent_context: [{
        relation: "next_round_in_session",
        step: 1,
        target: {
          kind: "source_evidence", workspace_id: "ws-pack", root_kind: "source_record",
          root_id: "r-adj", source_version: "v1", content_digest: DIGEST_B
        },
        content: "Adjacent turn text",
        source_time: { kind: "unknown", reason: "not_recorded" },
        recorded_at: "2026-10-26T00:00:00.000Z"
      }]
    });
    expect(rows).toHaveLength(2);
    expect(rows[0]!.source_time).toEqual({ kind: "known", at: "2023-05-10T10:00:00.000Z" });
    expect(rows[1]!.source_time).toEqual({ kind: "unknown", reason: "not_recorded" });
    expect(rows[1]!.recorded_at).toBeUndefined();
  });
});

describe("tiered session passage packing, compaction, and unclipped calculation rendering", () => {
  it("groups host-session:<id>:r<turnIdx> turns chronologically by best (tier, order) and compacts lower tiers safely", () => {
    const r6Text = "User: Any fun plans for the summer? " + "a".repeat(3_000);
    const r7Text = "Assistant: Researching adoption agencies! " + "b".repeat(1_300);
    const distractor = "Assistant: Generic essay. " + "d".repeat(3_000);
    const tier1Items = Array.from({ length: 9 }, (_, i) =>
      makePinnedRow(`other-${i + 1}`, distractor, { sourceId: `host-session:other-${i + 1}:r1`, digest: DIGEST_B })
    );
    const finalRecall = {
      results: [
        ...tier1Items,
        makePinnedRow("host-session:s1:r7", r7Text, { sourceId: "host-session:s1:r7", digest: DIGEST_C })
      ]
    };
    const initialRecall = {
      results: [
        makePinnedRow("host-session:s1:r6", r6Text, { sourceId: "host-session:s1:r6", digest: DIGEST_A })
      ]
    };
    const packed = packDeliveredPassagesForReader({
      finalRecall,
      initialRecall,
      pointerResponses: [],
      bridgeResponses: [],
      admittedRootIds: new Set(["host-session:s1:r7"]),
      workspaceId: "ws-pack",
      passageCharBudget: 31_000
    });
    expect(packed.passages.slice(0, 2).map((p) => p.objectId)).toEqual(["host-session:s1:r6", "host-session:s1:r7"]);
    expect(packed.passages[1]!.content).toBe(r7Text);
    expect(packed.passages[0]!.content).toContain("\n[...]\n");
    expect(packed.passages[2]!.content).toBe(distractor);
    expect(packed.passages[10]!.content).toContain("\n[...]\n");
    expect(packed.deliveredIntervals.length).toBe(11);

    const compacted = compactLowerTierDistractors(packed.passages, packed.tierByObjectId, 100_000);
    expect(compacted[0]!.content).toBe(packed.passages[0]!.content);

    const droppedToBudget = compactLowerTierDistractors(packed.passages, packed.tierByObjectId, 2_500);
    expect(droppedToBudget.some((p) => p.objectId === "host-session:s1:r7")).toBe(true);
    expect(droppedToBudget.reduce((sum, p) => sum + p.content.length, 0)).toBeLessThanOrEqual(2_500);
  });

  it("groups sha256 root_id turns chronologically via transitive open_pointer prev/next adjacency without source_id", () => {
    const shaR6 = `sha256:${"6".repeat(64)}`;
    const shaR7 = `sha256:${"7".repeat(64)}`;
    const shaR8 = `sha256:${"8".repeat(64)}`;
    const shaR9 = `sha256:${"9".repeat(64)}`;
    const initialRecall = { results: [makePinnedRow(shaR6, "Melanie: Any fun plans for the summer?", { digest: shaR6 })] };
    const bridgeResp = { results: [makePinnedRow(shaR8, "Melanie: Wow, that agency looks great!", { digest: shaR8 })] };
    const openR7 = {
      object_kind: "source_evidence",
      target: { kind: "source_evidence", workspace_id: "ws-pack", root_kind: "source_record", root_id: shaR7, source_version: "v1", content_digest: shaR7 },
      content: { object_kind: "source_evidence", content: "Caroline: Researching adoption agencies.", span: { content_start: 0, content_end: 40, retained_extent: "body", content_complete: true, original_complete: true } },
      adjacent_context: [
        { relation: "prev_round_in_session", step: 1, target: { kind: "source_evidence", workspace_id: "ws-pack", root_kind: "source_record", root_id: shaR6, source_version: "v1", content_digest: shaR6 }, content: "Melanie: Any fun plans for the summer?", span: { content_start: 0, content_end: 38, retained_extent: "body", content_complete: true, original_complete: true } },
        { relation: "next_round_in_session", step: 1, target: { kind: "source_evidence", workspace_id: "ws-pack", root_kind: "source_record", root_id: shaR8, source_version: "v1", content_digest: shaR8 }, content: "Melanie: Wow, that agency looks great!", span: { content_start: 0, content_end: 38, retained_extent: "body", content_complete: true, original_complete: true } },
        { relation: "next_round_in_session", step: 2, target: { kind: "source_evidence", workspace_id: "ws-pack", root_kind: "source_record", root_id: shaR9, source_version: "v1", content_digest: shaR9 }, content: "Caroline: Thanks, Mel!", span: { content_start: 0, content_end: 22, retained_extent: "body", content_complete: true, original_complete: true } }
      ]
    };
    const packed = packDeliveredPassagesForReader({
      finalRecall: { results: [] },
      initialRecall,
      pointerResponses: [openR7],
      bridgeResponses: [bridgeResp],
      admittedRootIds: new Set([shaR7]),
      workspaceId: "ws-pack"
    });
    expect(packed.passages.map((p) => p.objectId)).toEqual([shaR6, shaR7, shaR8, shaR9]);
  });

  it("places [Public calculation] before passages so it is never clipped and renders structured synthesis + cumulative reduction", () => {
    vi.stubEnv("ALAYA_BENCH_QA_CONTEXT_CHARS", "8200");
    const longFiller = "Filler paragraph. ".repeat(600);
    const receipt = buildQaAnswerContextReceipt(
      [{ objectId: "p1", content: longFiller, eventDate: "2023-05-25T13:14:00.000Z" }],
      {
        memberIndex: [{ label: "R01", date: "2023-05-25T13:14:00.000Z", line: "First entry" }],
        calculation: {
          scope_status: "open",
          semantic_status: "partial_with_bounds",
          evidence_synthesis: {
            confirmed_component_count: 2,
            candidate_unknown_component_count: 0,
            abstention_guard: "grounded_evidence_present",
            extensive_sums: [{ unit: "USD", total: 42, lower_bound: 42, upper_bound: 42, terms: [{ component_id: "c1", canonical_key: "ticket", value: 42 }] }],
            numeric_component_sum: 42,
            numeric_component_terms: [{ canonical_key: "ticket", value: 42 }],
            chronological_timeline: [{
              component_id: "c1", canonical_key: "ticket", qualification: "true",
              effective_iso: "2023-05-25T13:14:00.000Z",
              resolved_interval: { start_iso: "2023-05-25T13:14:00.000Z", end_iso: "2023-05-25T13:14:00.000Z", verbatim_anchor: "Bought ticket" },
              speaker: "user", representative_quote: "Bought ticket"
            }],
            consecutive_date_deltas: [{
              earlier_key: "start", earlier_date: "2023-05-20T00:00:00.000Z",
              later_key: "ticket", later_date: "2023-05-25T13:14:00.000Z", exact_days: 5
            }],
            span_days_earliest_to_latest: 5,
            disqualified_mentions: [{ reason: "subject_mismatch", speaker: "assistant", verbatim_quote: "Assistant suggestion" }]
          }
        }
      }
    );
    expect(receipt.context.length).toBeLessThanOrEqual(8_200);
    expect(receipt.clipped).toBe(true);
    expect(receipt.context.indexOf("[Public calculation]")).toBe(0);
    expect(receipt.context).toContain("[Member Index]");
    expect(receipt.context).toContain("2023-05-25T13:14:00.000Z (2023-05-25 Thu)");
    expect(receipt.context).toContain("evidence_synthesis.chronological_timeline:");
    expect(receipt.context).toContain("evidence_synthesis.consecutive_date_deltas:");
    expect(receipt.context).toContain("evidence_synthesis.disqualified_mentions:");
    const includedLen = receipt.exposures[0]!.includedContentChars;
    expect(includedLen).toBeGreaterThan(0);
    expect(includedLen).toBeLessThan(longFiller.length);
    expect(receipt.context).toContain(longFiller.slice(0, includedLen));
  });

  it("preserves middle User turns verbatim while compacting long Assistant essays across multi-turn sessions", () => {
    const midUserTurn = "User: Also, I bought a vintage Leica M6 last Tuesday for 440 euros.";
    const longAssistant1 = `Assistant: ${"Detailed camera history essay. ".repeat(100)}`;
    const longAssistant2 = `Assistant: ${"Further lens recommendation treatise. ".repeat(100)}`;
    const multiTurnSession = [
      "User: Hi there!",
      longAssistant1,
      midUserTurn,
      longAssistant2
    ].join("\n");
    const tier0MultiTurn = [
      "User: I moved from my home country four years ago.",
      `Assistant: ${"Welcoming essay about moving abroad. ".repeat(80)}`
    ].join("\n");

    const packed = packDeliveredPassagesForReader({
      finalRecall: {
        results: [
          makePinnedRow("tier0-session", tier0MultiTurn, { sourceId: "host-session:t0:r1", digest: DIGEST_A }),
          makePinnedRow("tier2-session", multiTurnSession, { sourceId: "host-session:t2:r1", digest: DIGEST_B })
        ]
      },
      initialRecall: { results: [] },
      admittedRootIds: new Set(["tier0-session"]),
      workspaceId: "ws-pack",
      passageCharBudget: 8_000
    });

    const t0 = packed.passages.find((p) => p.objectId === "tier0-session")!;
    const t2 = packed.passages.find((p) => p.objectId === "tier2-session")!;
    expect(t2.content).toContain(midUserTurn);
    expect(t2.content).toContain("\n[...]");
    expect(t2.content.length).toBeLessThan(multiTurnSession.length);
    expect(t0.content).toContain("User: I moved from my home country four years ago.");
  });

  it("bounds noisy bridge tail rows to <= 144 passages while preserving all Tier 0 witnesses and same-session siblings", () => {
    const bridgeResponses = Array.from({ length: 16 }, (_, bIdx) => ({
      results: Array.from({ length: 12 }, (__, rIdx) => {
        const id = `bridge-${bIdx}-rank-${rIdx}`;
        return makePinnedRow(id, `Bridge ${bIdx} rank ${rIdx} content.`, {
          sourceId: bIdx === 15 && (rIdx === 10 || rIdx === 11) ? "host-session:witness-sess:r1" : `host-session:b${bIdx}-r${rIdx}:r1`,
          digest: DIGEST_C
        });
      })
    }));
    const finalRecall = {
      results: Array.from({ length: 24 }, (_, i) =>
        makePinnedRow(`final-${i}`, `Final ${i} content.`, {
          sourceId: i === 23 ? "host-session:witness-sess:r0" : `host-session:fin-${i}:r1`,
          digest: DIGEST_A
        })
      )
    };
    const initialRecall = {
      results: Array.from({ length: 20 }, (_, i) =>
        makePinnedRow(`init-${i}`, `Init ${i} content.`, {
          sourceId: `host-session:init-${i}:r1`,
          digest: DIGEST_B
        })
      )
    };
    const admittedId = "bridge-15-rank-11";
    const packed = packDeliveredPassagesForReader({
      finalRecall,
      initialRecall,
      bridgeResponses,
      admittedRootIds: new Set([admittedId]),
      workspaceId: "ws-pack"
    });
    expect(packed.passages.length).toBeLessThanOrEqual(144);
    expect(packed.passages.some((p) => p.objectId === admittedId)).toBe(true);
    expect(packed.passages.some((p) => p.objectId === "final-23")).toBe(true);
  });

  it("stages pinned pointer groups ahead of pinned bridge hits and fits > 48 short turns within 46_000 chars", () => {
    const pointerResponses = Array.from({ length: 5 }, (_, pIdx) => ({
      object_kind: "source_evidence",
      target: {
        kind: "source_evidence", workspace_id: "ws-pack", root_kind: "source_record",
        root_id: `host-session:ptr-${pIdx}:r10`, source_version: "v1", content_digest: DIGEST_A
      },
      content: {
        object_kind: "source_evidence",
        content: `Speaker: Pointer anchor ${pIdx} short turn.`,
        span: { content_start: 0, content_end: 38, retained_extent: "body", content_complete: true, original_complete: true }
      },
      adjacent_context: Array.from({ length: 12 }, (__, adjIdx) => ({
        relation: "next_round_in_session",
        step: adjIdx + 1,
        target: {
          kind: "source_evidence", workspace_id: "ws-pack", root_kind: "source_record",
          root_id: `host-session:ptr-${pIdx}:r${11 + adjIdx}`, source_version: "v1", content_digest: DIGEST_B
        },
        content: `Speaker: Pointer ${pIdx} adjacent tail turn ${adjIdx}.`,
        span: { content_start: 0, content_end: 45, retained_extent: "body", content_complete: true, original_complete: true }
      }))
    }));
    const bridgeResponses = [{
      results: [
        makePinnedRow("bridge-hit-1", "Speaker: Met by the water at Muir Woods.", { sourceId: "host-session:locomo-b1:r1", digest: DIGEST_C }),
        makePinnedRow("bridge-hit-2", "Speaker: Ordered chocolate and vanilla swirl.", { sourceId: "host-session:locomo-b2:r1", digest: DIGEST_C })
      ]
    }];
    const packed = packDeliveredPassagesForReader({
      finalRecall: { results: [] },
      initialRecall: { results: [] },
      pointerResponses,
      bridgeResponses,
      workspaceId: "ws-pack",
      passageCharBudget: 46_000
    });
    expect(packed.passages.length).toBeGreaterThan(48);
    expect(packed.passages.length).toBeLessThanOrEqual(144);
    expect(packed.passages.reduce((sum, p) => sum + p.content.length, 0)).toBeLessThanOrEqual(46_000);
    expect(packed.tierByObjectId.get("bridge-hit-1")).toBe(1);
    expect(packed.tierByObjectId.get("bridge-hit-2")).toBe(1);
    const pointerIdx = packed.passages.findIndex((p) => p.objectId === "host-session:ptr-0:r10");
    const bridgeIdx = packed.passages.findIndex((p) => p.objectId === "bridge-hit-1");
    expect(pointerIdx).toBeGreaterThanOrEqual(0);
    expect(bridgeIdx).toBeGreaterThan(pointerIdx);
    expect(packed.passages.some((p) => p.objectId === "host-session:ptr-4:r22")).toBe(true);
  });

  it("deduplicates substring-contained passages sharing the same date or turn while upgrading tier", () => {
    const subTurn = "User: I adopted a rescued greyhound named Pepper last weekend.";
    const fullTurn = `${subTurn}\nAssistant: Congratulations on adopting Pepper!`;
    const shortSub = "User: Yes, thank you!"; // < 24 chars, should NOT be dropped
    const shortFull = `${shortSub}\nAssistant: Anytime.`;
    const packed = packDeliveredPassagesForReader({
      finalRecall: {
        results: [
          {
            object_id: "mem-sub",
            object_kind: "memory_entry",
            content_preview: subTurn,
            source_id: "host-session:s9:r1",
            source_time: { kind: "known", at: "2023-07-12T10:00:00.000Z" }
          },
          {
            object_id: "mem-short",
            object_kind: "memory_entry",
            content_preview: shortSub,
            source_id: "host-session:s9:r2",
            source_time: { kind: "known", at: "2023-07-12T10:05:00.000Z" }
          }
        ]
      },
      initialRecall: {
        results: [
          makePinnedRow("src-full", fullTurn, {
            sourceId: "host-session:s9:r1",
            sourceTime: { kind: "known", at: "2023-07-12T10:00:00.000Z" },
            digest: DIGEST_A
          }),
          makePinnedRow("src-short-full", shortFull, {
            sourceId: "host-session:s9:r2",
            sourceTime: { kind: "known", at: "2023-07-12T10:05:00.000Z" },
            digest: DIGEST_B
          })
        ]
      },
      admittedRootIds: new Set(["mem-sub"]),
      workspaceId: "ws-pack"
    });
    expect(packed.passages.some((p) => p.objectId === "mem-sub")).toBe(false);
    expect(packed.passages.some((p) => p.objectId === "src-full")).toBe(true);
    expect(packed.tierByObjectId.get("src-full")).toBe(0);
    expect(packed.passages.some((p) => p.objectId === "mem-short")).toBe(true);
    expect(packed.passages.some((p) => p.objectId === "src-short-full")).toBe(true);
  });

  it("keeps distinct turns sharing a session timestamp and preserves previews with short uncontained lines", () => {
    const sharedIso = "2023-05-25T13:14:00.000Z";
    const packed = packDeliveredPassagesForReader({
      finalRecall: {
        response_view: "passage",
        passage_version: 1,
        passage_kind: "page",
        delivery_id: "del-p",
        total_count: 1,
        items: [
          {
            kind: "source_passage",
            label: "R01",
            source_time: { kind: "known", at: sharedIso },
            payload_available: true,
            fragments: [
              { start_byte: 0, end_byte: 34, text: "First shared line in the dialogue." },
              { start_byte: 50, end_byte: 63, text: "I did not go." },
              { start_byte: 80, end_byte: 115, text: "Second shared line in the dialogue." }
            ],
            coverage: {
              covered_intervals: [{ start_byte: 0, end_byte: 115 }],
              retained_extent: "body",
              more_before: false,
              more_after: false,
              next_offset: null,
              original_fidelity: "original_body"
            }
          }
        ]
      },
      pointerResponses: [
        {
          object_kind: "source_evidence",
          target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:turn-a", source_version: "v1", content_digest: DIGEST_A, evidence_object_id: null },
          content: {
            content: "First shared line in the dialogue.\nMiddle filler without negation.\nSecond shared line in the dialogue.",
            span: { content_start: 0, content_end: 102, content_complete: true },
            source_time: { kind: "known", at: sharedIso }
          },
          adjacent_context: [
            {
              relation: "next_round_in_session",
              step: 1,
              target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:turn-b", source_version: "v1", content_digest: DIGEST_B, evidence_object_id: null },
              content: "First shared line in the dialogue.",
              span: { content_start: 0, content_end: 34, content_complete: true },
              source_time: { kind: "known", at: sharedIso }
            }
          ]
        }
      ],
      workspaceId: "ws-pack"
    });
    expect(packed.passages.some((p) => p.content.includes("I did not go."))).toBe(true);
    expect(packed.passages.some((p) => p.objectId === "sha256:turn-a")).toBe(true);
    expect(packed.passages.some((p) => p.objectId === "sha256:turn-b")).toBe(true);
  });

  it("suppresses opened unpinned slots, stages pinned turns first, matches calendar days, and keeps long assistant turns", () => {
    const deliveryId = "del-open";
    const label = "R03";
    const slotKey = `${deliveryId}:${label}`;
    const pinnedId = `sha256:${"e".repeat(64)}`;
    const snippet = "mid-turn snippet missing the speaker header";
    const longAssistant = `Assistant: ${"Named work description with setting, characters, and plot. ".repeat(50)}`;
    expect(longAssistant.length).toBeGreaterThan(2_000);
    const fullTurn = `User: Speaker: opening header.\n${snippet}\n${longAssistant}`;

    const packed = packDeliveredPassagesForReader({
      finalRecall: {
        response_view: "passage",
        delivery_id: deliveryId,
        items: [
          {
            kind: "source_passage",
            label,
            source_time: { kind: "known", at: "2023-06-27" },
            payload_available: true,
            fragments: [{ start_byte: 40, end_byte: 40 + snippet.length, text: snippet }]
          },
          {
            kind: "source_passage",
            label: "R09",
            source_time: { kind: "known", at: "2023-06-28" },
            payload_available: true,
            fragments: [{ start_byte: 0, end_byte: 27, text: "Unpinned later filler turn." }]
          }
        ]
      },
      pointerResponses: [{
        object_kind: "source_evidence",
        target: {
          kind: "source_evidence",
          root_kind: "source_record",
          root_id: pinnedId,
          source_version: "v1",
          content_digest: DIGEST_A
        },
        content: {
          content: fullTurn,
          span: { content_start: 0, content_end: Buffer.byteLength(fullTurn, "utf8"), content_complete: true },
          source_time: { kind: "known", at: "2023-06-27T10:37:00.000Z" }
        }
      }],
      openedSlotKeys: new Set([slotKey]),
      workspaceId: "ws-pack",
      passageCharBudget: 44_000
    });
    expect(packed.passages.some((p) => p.objectId === slotKey)).toBe(false);
    expect(packed.passages[0]?.objectId).toBe(pinnedId);
    expect(packed.passages[0]?.content).toBe(fullTurn.trim());
    expect(packed.passages[0]!.content.length).toBeGreaterThan(2_000);
    expect(packed.passages.some((p) => p.objectId === `${deliveryId}:R09`)).toBe(true);

    const dated = packDeliveredPassagesForReader({
      finalRecall: {
        results: [{
          object_id: "mem-short-date",
          object_kind: "memory_entry",
          content_preview: snippet,
          source_time: { kind: "known", at: "2023-06-27" }
        }]
      },
      pointerResponses: [{
        object_kind: "source_evidence",
        target: {
          kind: "source_evidence",
          root_kind: "source_record",
          root_id: pinnedId,
          source_version: "v1",
          content_digest: DIGEST_A,
          evidence_object_id: null
        },
        content: {
          content: fullTurn,
          span: { content_start: 0, content_end: Buffer.byteLength(fullTurn, "utf8"), content_complete: true },
          source_time: { kind: "known", at: "2023-06-27T10:37:00.000Z (2023-06-27 Tue)" }
        }
      }],
      workspaceId: "ws-pack"
    });
    expect(dated.passages.some((p) => p.objectId === "mem-short-date")).toBe(false);
    expect(dated.passages.some((p) => p.objectId === pinnedId)).toBe(true);
  });

  it("preserves uncovered disjoint discovery fragments after a partial byte-zero open", () => {
    const covered = "c".repeat(240);
    const disjoint = "d".repeat(200);
    const packed = packDeliveredPassagesForReader({
      finalRecall: {
        response_view: "passage",
        delivery_id: "del",
        items: [{
          kind: "source_passage",
          label: "R04",
          payload_available: true,
          fragments: [
            { start_byte: 180, end_byte: 420, text: covered },
            { start_byte: 30_000, end_byte: 30_200, text: disjoint }
          ]
        }]
      },
      openedSlotCoverage: new Map([
        ["del:R04", { completeFromZero: false, intervals: [{ start: 0, end: 24_576 }] }]
      ])
    });
    const row = packed.passages.find((p) => p.objectId === "del:R04");
    expect(row?.content).toBe(disjoint);
    expect(row?.content.includes(covered)).toBe(false);
  });

  it("does not calendar-day-deduplicate distinct speakers or session prefixes", () => {
    const shared = "I adopted a rescued greyhound named Pepper last weekend.";
    const longer = `${shared}\nWe also bought a new leash the same afternoon.`;
    const speakers = packDeliveredPassagesForReader({
      finalRecall: {
        results: [
          {
            object_id: "mem-alice",
            object_kind: "memory_entry",
            speaker: "Alice",
            content_preview: shared,
            source_time: { kind: "known", at: "2023-07-12T10:00:00.000Z" }
          },
          {
            object_id: "mem-bob",
            object_kind: "memory_entry",
            speaker: "Bob",
            content_preview: longer,
            source_time: { kind: "known", at: "2023-07-12T11:00:00.000Z" }
          }
        ]
      }
    });
    expect(speakers.passages.map((p) => p.objectId).sort()).toEqual(["mem-alice", "mem-bob"]);

    const headerSpeakers = packDeliveredPassagesForReader({
      finalRecall: {
        results: [
          {
            object_id: "mem-header-a",
            object_kind: "memory_entry",
            content_preview: `User: Alice: ${shared}`,
            source_time: { kind: "known", at: "2023-07-12T10:00:00.000Z" }
          },
          {
            object_id: "mem-header-b",
            object_kind: "memory_entry",
            content_preview: `User: Bob: ${longer}`,
            source_time: { kind: "known", at: "2023-07-12T11:00:00.000Z" }
          }
        ]
      }
    });
    expect(headerSpeakers.passages.map((p) => p.objectId).sort()).toEqual(["mem-header-a", "mem-header-b"]);

    const sessions = packDeliveredPassagesForReader({
      finalRecall: {
        results: [
          {
            object_id: "mem-a",
            object_kind: "memory_entry",
            content_preview: shared,
            source_id: "chat-alpha:r1",
            source_time: { kind: "known", at: "2023-07-12T10:00:00.000Z" }
          },
          {
            object_id: "mem-b",
            object_kind: "memory_entry",
            content_preview: longer,
            source_id: "chat-beta:r1",
            source_time: { kind: "known", at: "2023-07-12T11:00:00.000Z" }
          }
        ]
      }
    });
    expect(sessions.passages.map((p) => p.objectId).sort()).toEqual(["mem-a", "mem-b"]);
  });

  it("does not stack-overflow on cyclic directory attribution objects", () => {
    const attrB: Record<string, unknown> = {};
    const attrA: Record<string, unknown> = { attribution: attrB };
    attrB.attribution = attrA;
    expect(() => collectPublicRecallRows({
      delivery_id: "del-cycle",
      directory_attribution_by_label: { R01: attrA },
      items: [{
        kind: "source_passage",
        label: "R01",
        payload_available: true,
        fragments: [{ start_byte: 0, end_byte: 12, text: "hello world!" }]
      }]
    })).not.toThrow();
  });

  it("keeps same-day passages with generic speaker 'user' and named dialogue speakers or continuity session aliases", () => {
    const shared = "We visited the museum together after lunch.";
    const longer = `${shared}\nThen we walked along the river.`;
    const namedWithUserSpeaker = packDeliveredPassagesForReader({
      finalRecall: {
        results: [
          {
            object_id: "mem-caroline",
            object_kind: "memory_entry",
            speaker: "user",
            content_preview: `User: Caroline: ${shared}`,
            source_time: { kind: "known", at: "2023-07-12T10:00:00.000Z" }
          },
          {
            object_id: "mem-melanie",
            object_kind: "memory_entry",
            speaker: "user",
            content_preview: `User: Melanie: ${longer}`,
            source_time: { kind: "known", at: "2023-07-12T11:00:00.000Z" }
          }
        ]
      }
    });
    expect(namedWithUserSpeaker.passages.map((p) => p.objectId).sort()).toEqual(["mem-caroline", "mem-melanie"]);

    const continuityAliases = packDeliveredPassagesForReader({
      finalRecall: {
        results: [
          {
            object_id: "mem-s1",
            object_kind: "memory_entry",
            source_id: "del:S1",
            content_preview: shared,
            source_time: { kind: "known", at: "2023-07-12T10:00:00.000Z" }
          },
          {
            object_id: "mem-s2",
            object_kind: "memory_entry",
            source_id: "del:S2",
            content_preview: longer,
            source_time: { kind: "known", at: "2023-07-12T11:00:00.000Z" }
          }
        ]
      }
    });
    expect(continuityAliases.passages.map((p) => p.objectId).sort()).toEqual(["mem-s1", "mem-s2"]);
  });

  it("compacts rank > 4 Assistant boilerplate above 18000 chars while keeping Tier-0, top-4 Tier-1, and <=1600-char User turns verbatim", () => {
    const longAsst = `Assistant: ${"Detailed explanation of unrelated background steps. ".repeat(45)}`;
    const userQuestion = "User: I bought two ceramic mugs at the harbor market yesterday.";
    const longUserWithin1600 = `User: ${"Specific user activity log entry. ".repeat(35)}`;
    expect(longUserWithin1600.length).toBeLessThanOrEqual(1_600);

    const results = [
      makePinnedRow("tier0-long", `${userQuestion}\n${longAsst}`, { sourceId: "host-session:t0:r1", digest: DIGEST_A }),
      ...Array.from({ length: 4 }, (_, i) =>
        makePinnedRow(`top4-${i + 1}`, `User: Top anchor ${i + 1}.\n${longAsst}`, { sourceId: `host-session:top${i + 1}:r1`, digest: DIGEST_B })
      ),
      makePinnedRow("rank5-long-asst", `${longUserWithin1600}\n${longAsst}`, { sourceId: "host-session:rank5:r1", digest: DIGEST_C }),
      ...Array.from({ length: 4 }, (_, i) =>
        makePinnedRow(`tail-${i + 1}`, `User: Tail turn ${i + 1}.\n${longAsst}`, { sourceId: `host-session:tail${i + 1}:r1`, digest: DIGEST_B })
      )
    ];

    const packed = packDeliveredPassagesForReader({
      finalRecall: { results },
      admittedRootIds: new Set(["tier0-long"]),
      workspaceId: "ws-pack",
      passageCharBudget: 44_000
    });

    const tier0 = packed.passages.find((p) => p.objectId === "tier0-long")!;
    const top4 = packed.passages.find((p) => p.objectId === "top4-4")!;
    const rank5 = packed.passages.find((p) => p.objectId === "rank5-long-asst")!;
    expect(tier0.content).toBe(`${userQuestion}\n${longAsst}`);
    expect(top4.content).toBe(`User: Top anchor 4.\n${longAsst}`);
    expect(rank5.content).toContain(longUserWithin1600);
    expect(rank5.content).toContain("\n[...]\n");
    expect(rank5.content.length).toBeLessThan(`${longUserWithin1600}\n${longAsst}`.length);
  });

  it("keeps <=700-char lower-rank Assistant turns unclipped and keeps 1800-char protected Assistant turns verbatim above effectiveCap", () => {
    const asst650 = `Assistant: ${"Concise 650-char background turn. ".repeat(20)}`.slice(0, 650);
    expect(asst650.length).toBe(650);
    const asst1800 = `Assistant: ${"Important protected assistant evidence turn. ".repeat(40)}`.slice(0, 1_800);
    expect(asst1800.length).toBe(1_800);
    const distractorAsst = `Assistant: ${"Verbose lower-rank assistant essay. ".repeat(45)}`;
    const results = [
      makePinnedRow("tier0-asst-1800", asst1800, { sourceId: "host-session:p0:r1", digest: DIGEST_A }),
      ...Array.from({ length: 4 }, (_, i) =>
        makePinnedRow(`top4-asst-${i + 1}`, i === 0 ? `User: Ask\n${asst1800}` : `User: Top ${i + 1}`, {
          sourceId: `host-session:ptop${i + 1}:r1`,
          digest: DIGEST_B
        })
      ),
      makePinnedRow("rank5-asst-650", `User: Quick question.\n${asst650}`, { sourceId: "host-session:r5:r1", digest: DIGEST_C }),
      ...Array.from({ length: 12 }, (_, i) =>
        makePinnedRow(`lower-distractor-${i + 1}`, `User: Filler ${i + 1}.\n${distractorAsst}`, {
          sourceId: `host-session:ld${i + 1}:r1`,
          digest: DIGEST_B
        })
      )
    ];

    const packed = packDeliveredPassagesForReader({
      finalRecall: { results },
      admittedRootIds: new Set(["tier0-asst-1800"]),
      workspaceId: "ws-pack",
      passageCharBudget: 12_000
    });

    const tier0 = packed.passages.find((p) => p.objectId === "tier0-asst-1800")!;
    const top1 = packed.passages.find((p) => p.objectId === "top4-asst-1")!;
    const rank5 = packed.passages.find((p) => p.objectId === "rank5-asst-650")!;
    const lowerDistractor = packed.passages.find((p) => p.objectId === "lower-distractor-1");
    expect(tier0.content).toBe(asst1800);
    expect(top1.content).toBe(`User: Ask\n${asst1800}`);
    expect(rank5.content).toBe(`User: Quick question.\n${asst650}`);
    if (lowerDistractor !== undefined) {
      expect(lowerDistractor.content).toContain("\n[...]\n");
    }
  });

  it("measures multi-turn Assistant segments without leading newline at exact 700 and 2600 boundaries", () => {
    const asstExact700 = `Assistant: ${"Exact 700 lower-rank segment. ".repeat(30)}`.slice(0, 700);
    expect(asstExact700.length).toBe(700);
    const asstExact2600 = `Assistant: ${"Exact 2600 protected segment. ".repeat(90)}`.slice(0, 2_600);
    expect(asstExact2600.length).toBe(2_600);
    const distractorAsst = `Assistant: ${"Verbose lower-rank assistant essay. ".repeat(45)}`;
    const results = [
      makePinnedRow("tier0-exact-2600", `User: Prompt\n${asstExact2600}`, { sourceId: "host-session:ex0:r1", digest: DIGEST_A }),
      ...Array.from({ length: 4 }, (_, i) =>
        makePinnedRow(`top4-ex-${i + 1}`, `User: Top ${i + 1}`, { sourceId: `host-session:extop${i + 1}:r1`, digest: DIGEST_B })
      ),
      makePinnedRow("rank5-exact-700", `User: Quick question.\n${asstExact700}`, { sourceId: "host-session:exr5:r1", digest: DIGEST_C }),
      ...Array.from({ length: 12 }, (_, i) =>
        makePinnedRow(`ex-distractor-${i + 1}`, `User: Filler ${i + 1}.\n${distractorAsst}`, {
          sourceId: `host-session:exld${i + 1}:r1`,
          digest: DIGEST_B
        })
      )
    ];

    const packed = packDeliveredPassagesForReader({
      finalRecall: { results },
      admittedRootIds: new Set(["tier0-exact-2600"]),
      workspaceId: "ws-pack",
      passageCharBudget: 12_000
    });

    const tier0 = packed.passages.find((p) => p.objectId === "tier0-exact-2600")!;
    const rank5 = packed.passages.find((p) => p.objectId === "rank5-exact-700")!;
    expect(tier0.content).toBe(`User: Prompt\n${asstExact2600}`);
    expect(rank5.content).toBe(`User: Quick question.\n${asstExact700}`);
  });
});
