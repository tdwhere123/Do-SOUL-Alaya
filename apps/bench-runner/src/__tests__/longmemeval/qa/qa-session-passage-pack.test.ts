import { afterEach, describe, expect, it, vi } from "vitest";
import { reduceTaskEvidence } from "@do-soul/alaya-core";
import { buildQaAnswerContextReceipt } from "../../../runs/qa/qa-answer-context.js";
import { collectOpenPointerRows } from "../../../runs/qa/qa-public-recall.js";
import {
  compactLowerTierDistractors,
  formatIsoWithUtcWeekday,
  packDeliveredPassagesForReader
} from "../../../runs/qa/qa-session-passage-pack.js";
import { extractPublicCatalogs, groundingUserPrompt } from "../../../runs/qa/qa-task-evidence-catalog.js";
import { runGroundedTaskEvidenceRecall } from "../../../runs/qa/qa-task-evidence-grounding.js";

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
    expect(groundingUserPrompt({
      question: "When?",
      questionDate: "2023-05-25T13:14:00.000Z",
      spanLines: [],
      directoryLines: []
    })).toContain("question_date: 2023-05-25T13:14:00.000Z (2023-05-25 Thu)");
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

    const catalogs = extractPublicCatalogs(recall, "ws-pack");
    expect(catalogs.catalogs.map((c) => c.exposure.recorded_at)).toEqual([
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

describe("2-round adaptive grounding and adjacent walk continuation", () => {
  it("runs 2-hop chained <900B next_round_in_session continuation, Round-2 unseen expand_adjacent_sources walk, and Pass-3 re-grounding", async () => {
    const initialRecall = {
      delivery_id: "del-init",
      results: [makePinnedRow("host-session:s1:r1", "Long initial note " + "x".repeat(950), {
        sourceId: "host-session:s1:r1",
        sourceTime: { kind: "known", at: "2023-06-01T10:00:00.000Z" }
      })]
    };
    const bridgeResp = {
      delivery_id: "del-bridge",
      results: [makePinnedRow("host-session:s2:r7", "User: Working on my screenplay today.", {
        sourceId: "host-session:s2:r7",
        sourceTime: { kind: "known", at: "2023-06-02T10:00:00.000Z" }
      })]
    };
    const openR7 = {
      object_kind: "source_evidence",
      target: { kind: "source_evidence", workspace_id: "ws-pack", root_kind: "source_record", root_id: "host-session:s2:r7", source_version: "v1", content_digest: DIGEST_A },
      content: { object_kind: "source_evidence", content: "User: Working on my screenplay today.", source_time: { kind: "known", at: "2023-06-02T10:00:00.000Z" }, span: { content_start: 0, content_end: 37, retained_extent: "body", content_complete: true, original_complete: true } },
      adjacent_context: [{
        relation: "next_round_in_session", step: 2,
        target: { kind: "source_evidence", workspace_id: "ws-pack", root_kind: "source_record", root_id: "host-session:s2:r9", source_version: "v1", content_digest: DIGEST_B },
        content: "User: Let's keep going on the third act.",
        span: { content_start: 0, content_end: 40, retained_extent: "body", content_complete: true, original_complete: true },
        source_time: { kind: "known", at: "2023-06-02T10:02:00.000Z" }
      }]
    };
    const openR9 = {
      object_kind: "source_evidence",
      target: { kind: "source_evidence", workspace_id: "ws-pack", root_kind: "source_record", root_id: "host-session:s2:r9", source_version: "v1", content_digest: DIGEST_B },
      content: { object_kind: "source_evidence", content: "User: Let's keep going on the third act.", source_time: { kind: "known", at: "2023-06-02T10:02:00.000Z" }, span: { content_start: 0, content_end: 40, retained_extent: "body", content_complete: true, original_complete: true } },
      adjacent_context: [{
        relation: "next_round_in_session", step: 2,
        target: { kind: "source_evidence", workspace_id: "ws-pack", root_kind: "source_record", root_id: "host-session:s2:r11", source_version: "v1", content_digest: DIGEST_C },
        content: "User: Almost done with the final scene.",
        span: { content_start: 0, content_end: 39, retained_extent: "body", content_complete: true, original_complete: true },
        source_time: { kind: "known", at: "2023-06-02T10:04:00.000Z" }
      }]
    };
    const openR11 = {
      object_kind: "source_evidence",
      target: { kind: "source_evidence", workspace_id: "ws-pack", root_kind: "source_record", root_id: "host-session:s2:r11", source_version: "v1", content_digest: DIGEST_C },
      content: { object_kind: "source_evidence", content: "User: Almost done with the final scene.", source_time: { kind: "known", at: "2023-06-02T10:04:00.000Z" }, span: { content_start: 0, content_end: 39, retained_extent: "body", content_complete: true, original_complete: true } },
      adjacent_context: [{
        relation: "next_round_in_session", step: 2,
        target: { kind: "source_evidence", workspace_id: "ws-pack", root_kind: "source_record", root_id: "host-session:s2:r13", source_version: "v1", content_digest: DIGEST_A },
        content: "User: Ready to pick a title now.",
        span: { content_start: 0, content_end: 32, retained_extent: "body", content_complete: true, original_complete: true },
        source_time: { kind: "known", at: "2023-06-02T10:06:00.000Z" }
      }]
    };
    const openR13 = {
      object_kind: "source_evidence",
      target: { kind: "source_evidence", workspace_id: "ws-pack", root_kind: "source_record", root_id: "host-session:s2:r13", source_version: "v1", content_digest: DIGEST_A },
      content: { object_kind: "source_evidence", content: "User: Ready to pick a title now.", source_time: { kind: "known", at: "2023-06-02T10:06:00.000Z" }, span: { content_start: 0, content_end: 32, retained_extent: "body", content_complete: true, original_complete: true } },
      adjacent_context: [{
        relation: "next_round_in_session", step: 2,
        target: { kind: "source_evidence", workspace_id: "ws-pack", root_kind: "source_record", root_id: "host-session:s2:r15", source_version: "v1", content_digest: DIGEST_B },
        content: "User: I named the screenplay Cedar Echoes.",
        span: { content_start: 0, content_end: 42, retained_extent: "body", content_complete: true, original_complete: true },
        source_time: { kind: "known", at: "2023-06-02T10:08:00.000Z" }
      }]
    };
    const openR15 = {
      object_kind: "source_evidence",
      target: { kind: "source_evidence", workspace_id: "ws-pack", root_kind: "source_record", root_id: "host-session:s2:r15", source_version: "v1", content_digest: DIGEST_B },
      content: { object_kind: "source_evidence", content: "User: I named the screenplay Cedar Echoes.", source_time: { kind: "known", at: "2023-06-02T10:08:00.000Z" }, span: { content_start: 0, content_end: 42, retained_extent: "body", content_complete: true, original_complete: true } },
      adjacent_context: []
    };

    const openedRoots: string[] = [];
    const runOpenPointer = vi.fn(async (args: Record<string, unknown>) => {
      const rootId = (args.source_target as { root_id?: string } | undefined)?.root_id ?? "";
      openedRoots.push(rootId);
      if (rootId === "host-session:s2:r9") return openR9;
      if (rootId === "host-session:s2:r11") return openR11;
      if (rootId === "host-session:s2:r13") return openR13;
      if (rootId === "host-session:s2:r15") return openR15;
      return openR7;
    });
    const runBridgeRecall = vi.fn(async ({ query }: { readonly query: string }) =>
      query === "screenplay title" ? bridgeResp : { results: [] }
    );
    const runFollowupRecall = vi.fn(async () => ({ results: [] }));

    let chatPass = 0;
    const grounded = await runGroundedTaskEvidenceRecall({
      question: "What is the screenplay title?",
      questionDate: "2023-06-10T00:00:00.000Z",
      initialRecall,
      workspaceId: "ws-pack",
      runOpenPointer,
      runBridgeRecall,
      runFollowupRecall,
      chat: async (_sys, user) => {
        chatPass += 1;
        if (chatPass === 1) {
          return JSON.stringify({
            contract: { task_kind: "open_qa" },
            bridge_queries: ["screenplay title"],
            mentions: [], equality_edges: [], difference_edges: []
          });
        }
        if (chatPass === 2) {
          const r13Match = /\[(C\d+:S\d+)\s*\|\s*src=(\d+)[^\]]*\]:\s*User: Ready to pick a title now\./u.exec(user);
          return JSON.stringify({
            contract: { task_kind: "open_qa" },
            bridge_queries: ["screenplay title", "Cedar screenplay"],
            expand_adjacent_sources: [Number(r13Match?.[2] ?? 5)],
            mentions: [], equality_edges: [], difference_edges: []
          });
        }
        const r15Match = /\[(C\d+:S\d+)\s*\|\s*src=\d+[^\]]*\]:\s*User: I named the screenplay Cedar Echoes\./u.exec(user);
        return JSON.stringify({
          contract: { task_kind: "open_qa" },
          mentions: [{
            observation_id: "obs-title",
            span_id: r15Match?.[1] ?? "",
            verbatim_text: "Cedar Echoes",
            binding_key: "screenplay-title"
          }],
          equality_edges: [], difference_edges: []
        });
      }
    });

    expect(chatPass).toBe(3);
    expect(runBridgeRecall).toHaveBeenCalledTimes(2);
    expect(runOpenPointer).toHaveBeenCalledTimes(5);
    expect(openedRoots).toEqual([
      "host-session:s2:r7",
      "host-session:s2:r9",
      "host-session:s2:r11",
      "host-session:s2:r13",
      "host-session:s2:r15"
    ]);
    expect(grounded.admittedObservations.map((o) => o.root_id)).toEqual(["host-session:s2:r15"]);
    expect(grounded.roundBreakdown.pointerResponses).toHaveLength(5);
    expect(grounded.roundBreakdown.bridgeResponses).toHaveLength(2);
  });

  it("prioritizes postResps ahead of openResps in continuation and advances on step === 1 when step === 2 is absent", async () => {
    const initialRecall = {
      delivery_id: "del-init-step1",
      results: [makePinnedRow("host-session:s1:r1", "User: Short initial turn.", {
        sourceId: "host-session:s1:r1",
        sourceTime: { kind: "known", at: "2023-06-01T10:00:00.000Z" }
      })]
    };
    const bridgeResp = {
      delivery_id: "del-bridge-step1",
      results: [
        makePinnedRow("host-session:b1:r1", "User: Bridge hit one.", { sourceId: "host-session:b1:r1", digest: DIGEST_B }),
        makePinnedRow("host-session:b2:r1", "User: Bridge hit two.", { sourceId: "host-session:b2:r1", digest: DIGEST_C })
      ]
    };
    const makeStep1Resp = (rootId: string, text: string, nextRootId?: string, nextText?: string) => ({
      object_kind: "source_evidence",
      target: { kind: "source_evidence", workspace_id: "ws-pack", root_kind: "source_record", root_id: rootId, source_version: "v1", content_digest: DIGEST_A },
      content: { object_kind: "source_evidence", content: text, span: { content_start: 0, content_end: text.length, retained_extent: "body", content_complete: true, original_complete: true } },
      adjacent_context: nextRootId === undefined ? [] : [{
        relation: "next_round_in_session",
        step: 1,
        target: { kind: "source_evidence", workspace_id: "ws-pack", root_kind: "source_record", root_id: nextRootId, source_version: "v1", content_digest: DIGEST_B },
        content: nextText ?? "",
        span: { content_start: 0, content_end: (nextText ?? "").length, retained_extent: "body", content_complete: true, original_complete: true }
      }]
    });
    const openedRoots: string[] = [];
    const runOpenPointer = vi.fn(async (args: Record<string, unknown>) => {
      const rootId = (args.source_target as { root_id?: string } | undefined)?.root_id ?? "";
      openedRoots.push(rootId);
      if (rootId === "host-session:s1:r1") return makeStep1Resp(rootId, "User: Short initial turn.", "host-session:s1:r2", "User: Init next.");
      if (rootId === "host-session:b1:r1") return makeStep1Resp(rootId, "User: Bridge hit one.", "host-session:b1:r2", "User: Bridge 1 next.");
      if (rootId === "host-session:b2:r1") return makeStep1Resp(rootId, "User: Bridge hit two.", "host-session:b2:r2", "User: Bridge 2 next.");
      return makeStep1Resp(rootId, "User: Leaf turn.");
    });
    let pass = 0;
    await runGroundedTaskEvidenceRecall({
      question: "What happened next?",
      initialRecall,
      workspaceId: "ws-pack",
      runOpenPointer,
      runBridgeRecall: async () => bridgeResp,
      runFollowupRecall: async () => ({ results: [] }),
      chat: async () => {
        pass += 1;
        return JSON.stringify({
          contract: { task_kind: "open_qa" },
          ...(pass === 1 ? { bridge_queries: ["bridge step1"] } : {}),
          mentions: [], equality_edges: [], difference_edges: []
        });
      }
    });
    // Bridge post-open continuations (b1:r2, b2:r2) are requested ahead of openResp continuation (s1:r2), within limit=3.
    expect(openedRoots.slice(0, 6)).toEqual([
      "host-session:s1:r1",
      "host-session:b1:r1",
      "host-session:b2:r1",
      "host-session:b1:r2",
      "host-session:b2:r2",
      "host-session:s1:r2"
    ]);
  });
});

describe("tiered session passage packing, compaction, and unclipped calculation rendering", () => {
  it("groups host-session:<id>:r<turnIdx> turns chronologically by best (tier, order) and compacts lower tiers safely", () => {
    const r6Text = "User: Any fun plans for the summer? " + "a".repeat(1_300);
    const r7Text = "Assistant: Researching adoption agencies! " + "b".repeat(1_300);
    const distractor = "Assistant: Generic essay. " + "d".repeat(1_500);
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
      passageCharBudget: 16_000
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

  it("reduces cumulative multi-hop observations via reduceTaskEvidence with open scope", async () => {
    const r1 = {
      results: [makePinnedRow("root-1", "User spent 15 USD on coffee.", {
        sourceTime: { kind: "known", at: "2023-05-01T10:00:00.000Z" }
      })]
    };
    const r2 = {
      results: [makePinnedRow("root-2", "User spent 25 USD on lunch.", {
        sourceTime: { kind: "known", at: "2023-05-03T12:00:00.000Z" },
        digest: DIGEST_B
      })]
    };
    const grounded = await runGroundedTaskEvidenceRecall({
      question: "How much did I spend?",
      questionDate: "2023-05-10T00:00:00.000Z",
      initialRecall: r1,
      workspaceId: "ws-pack",
      runBridgeRecall: async () => r2,
      runFollowupRecall: async () => ({ results: [] }),
      chat: async (_sys, user) => {
        const m1 = /\[(C\d+:S\d+)[^\]]*\]:\s*User spent 15 USD on coffee\./u.exec(user);
        const m2 = /\[(C\d+:S\d+)[^\]]*\]:\s*User spent 25 USD on lunch\./u.exec(user);
        if (m2 === null) {
          return JSON.stringify({
            contract: { task_kind: "measure_sum", identity_sort: "occurrence" },
            bridge_queries: ["spent USD lunch"],
            mentions: [], equality_edges: [], difference_edges: []
          });
        }
        return JSON.stringify({
          contract: { task_kind: "measure_sum", identity_sort: "occurrence" },
          mentions: [
            { observation_id: "o1", span_id: m1![1], binding_key: "coffee", polarity: "affirmed", realization: "realized", measure: { value: 15, unit: "USD", extensive: true } },
            { observation_id: "o2", span_id: m2[1], binding_key: "lunch", polarity: "affirmed", realization: "realized", measure: { value: 25, unit: "USD", extensive: true } }
          ],
          equality_edges: [],
          difference_edges: [{ left_observation_id: "o1", right_observation_id: "o2", witness_span_id: m1![1] }]
        });
      }
    });
    const packed = packDeliveredPassagesForReader({
      finalRecall: grounded.finalRecall,
      initialRecall: grounded.roundBreakdown.initialRecall,
      pointerResponses: grounded.roundBreakdown.pointerResponses,
      bridgeResponses: grounded.roundBreakdown.bridgeResponses,
      admittedRootIds: new Set(grounded.admittedObservations.map((o) => o.root_id)),
      workspaceId: "ws-pack"
    });
    const reduction = reduceTaskEvidence({
      contract: grounded.taskEvidence!.contract,
      observations: grounded.admittedObservations,
      equality_edges: grounded.taskEvidence!.equality_edges ?? [],
      difference_edges: grounded.taskEvidence!.difference_edges ?? [],
      guard_constraints: [],
      delivered_intervals: packed.deliveredIntervals
    });
    expect(reduction.scope_status).toBe("open");
    expect(reduction.evidence_synthesis.extensive_sums[0]?.total).toBe(40);
    expect(reduction.evidence_synthesis.span_days_earliest_to_latest).toBe(2);
  });

  it("preserves middle User turns verbatim while compacting long Assistant essays across multi-turn sessions", () => {
    const midUserTurn = "User: Also, I bought a vintage Leica M6 last Tuesday for 440 euros.";
    const longAssistant1 = `Assistant: ${"Detailed camera history essay. ".repeat(30)}`;
    const longAssistant2 = `Assistant: ${"Further lens recommendation treatise. ".repeat(30)}`;
    const multiTurnSession = [
      "User: Hi there!",
      longAssistant1,
      midUserTurn,
      longAssistant2
    ].join("\n");
    const tier0MultiTurn = [
      "User: I moved from my home country four years ago.",
      `Assistant: ${"Welcoming essay about moving abroad. ".repeat(25)}`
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
      passageCharBudget: 1_800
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

  it("stages bridgeResponses top hits ahead of pointerResponses adjacent tail turns and fits > 48 short turns within 46_000 chars", () => {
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
    const bridgeIdx = packed.passages.findIndex((p) => p.objectId === "bridge-hit-1");
    const lateTailIdx = packed.passages.findIndex((p) => p.objectId === "host-session:ptr-4:r22");
    expect(bridgeIdx).toBeGreaterThanOrEqual(0);
    expect(lateTailIdx).toBeGreaterThan(bridgeIdx);
    expect(packed.tierByObjectId.get("host-session:ptr-4:r22")).toBe(2);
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
});
