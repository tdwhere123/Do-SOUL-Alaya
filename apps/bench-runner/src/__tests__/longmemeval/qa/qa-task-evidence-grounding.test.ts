import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { deriveAddressableSpanViews } from "@do-soul/alaya-core";
import { SoulRecallPassageResponseSchema } from "@do-soul/alaya-protocol";
import { startBenchDaemon } from "../../../harness/daemon.js";
import { callMcpTool } from "../../../harness/daemon/runtime/daemon-mcp-support.js";
import { publicRecallReaderExtras } from "../../../runs/qa/qa-answer-context.js";
import { scoreQaQuestion } from "../../../runs/qa/qa-harness.js";
import { collectPublicRecallRows, publicRecallContentText } from "../../../runs/qa/qa-public-recall.js";
import { runGroundedTaskEvidenceRecall } from "../../../runs/qa/qa-task-evidence-grounding.js";
import { scoreLongMemEvalQaIfRequested } from "../../../datasets/longmemeval/runner/question/runner-question-delivery.js";
import { prepareSourceRecordLexicalIndex } from "../../harness/recall/source-records-worker-fixture.js";

const DIGEST = `sha256:${"a".repeat(64)}`;
const TEXT = "Alice owns a cat named Oscar.";

function sourceRecall(startOffset = 0, payloadAvailable = true) {
  return {
    delivery_id: "del-qa-1",
    results: [{
      object_id: "root-1",
      object_kind: "source_evidence",
      payload_available: payloadAvailable,
      content_preview: payloadAvailable ? TEXT : "[source payload omitted]",
      extra_fragments: payloadAvailable ? [{ start_byte: 120, end_byte: 137, text: "Oscar is playful." }] : [],
      source_time: { kind: "known", at: "2023-05-08T13:56:00.000Z" },
      target: {
        kind: "source_evidence",
        workspace_id: "ws-qa",
        root_kind: "source_record",
        root_id: "root-1",
        source_version: "v1",
        content_digest: DIGEST,
        evidence_object_id: null,
        span: {
          content_start: startOffset,
          content_end: startOffset + Buffer.byteLength(TEXT, "utf8"),
          content_complete: false
        }
      }
    }],
    member_index: [{
      label: "R01",
      root_id: "root-1",
      date: "2023-05-08T13:56:00.000Z",
      line: "Alice / Oscar",
      producer: "first-message",
      in_pool: true
    }]
  };
}

describe("runGroundedTaskEvidenceRecall", () => {
  it("skips chat when recall has only memory_entry rows", async () => {
    const chat = vi.fn(async () => "{}");
    const followup = vi.fn(async () => ({}));
    const initial = { results: [{ object_id: "m1", object_kind: "memory_entry", content_preview: "fact" }] };
    const result = await runGroundedTaskEvidenceRecall({
      question: "What happened?",
      initialRecall: initial,
      chat,
      runFollowupRecall: followup
    });
    expect(chat).not.toHaveBeenCalled();
    expect(followup).not.toHaveBeenCalled();
    expect(result.finalRecall).toBe(initial);
    expect(result.groundingStats.parseStatus).toBe("skipped");
  });

  it("ignores payload_available=false omitted markers instead of cataloging placeholder text", () => {
    const rows = collectPublicRecallRows(sourceRecall(0, false));
    expect(publicRecallContentText(rows[0]!)).toBe("");
  });

  it("fail-closes on unparseable JSON without throwing", async () => {
    const followup = vi.fn(async () => ({}));
    const result = await runGroundedTaskEvidenceRecall({
      question: "Who owns Oscar?",
      initialRecall: sourceRecall(),
      chat: async () => "not-json",
      runFollowupRecall: followup
    });
    expect(followup).not.toHaveBeenCalled();
    expect(result.groundingStats.parseStatus).toBe("unparseable");
    expect(result.groundingStats.rejectedMentions).toBe(0);
  });

  it("rejects unknown span ids and still follow-ups a valid contract with Unicode query_tokens", async () => {
    const followup = vi.fn(async (taskEvidence) => ({
      ...sourceRecall(),
      task_delivery_receipt: { scope_status: "open" },
      taskEvidence
    }));
    const result = await runGroundedTaskEvidenceRecall({
      question: "Who owns Oscar?",
      initialRecall: sourceRecall(),
      chat: async () => JSON.stringify({
        contract: { task_kind: "open_qa", bridge_hints: ["veterinary clinic"] },
        mentions: [{ observation_id: "obs-1", span_id: "missing-span", verbatim_text: "nope" }],
        equality_edges: [],
        difference_edges: []
      }),
      runFollowupRecall: followup
    });
    expect(result.groundingStats.rejectedMentions).toBe(1);
    expect(result.groundingStats.admittedMentions).toBe(0);
    expect(result.taskEvidence?.contract.query_tokens).toEqual(
      expect.arrayContaining(["who", "owns", "oscar", "veterinary", "clinic"])
    );
    expect(followup).toHaveBeenCalledTimes(1);
  });

  it("preserves non-zero span byte offsets, temporal intervals, canonical_key, and premise_goals", async () => {
    const followup = vi.fn(async () => ({ grounded: true }));
    const result = await runGroundedTaskEvidenceRecall({
      question: "How many days between adopting Oscar and his checkup?",
      questionDate: "2023-08-10T00:00:00.000Z",
      initialRecall: sourceRecall(40),
      chat: async (system, user) => {
        expect(user).toContain(TEXT);
        expect(user).toContain("Oscar is playful.");
        expect(system).toContain("Return one JSON object only.");
        const firstSpanId = /\[([^|\s]+)\s*\|/u.exec(user)?.[1] ?? "S1";
        return JSON.stringify({
          contract: {
            task_kind: "temporal_diff",
            identity_sort: "entity",
            premise_goals: [
              { goal_id: "g_adopt", focus_tokens: ["adopt", "oscar"], join_vars: ["pet"] },
              { goal_id: "g_checkup", focus_tokens: ["checkup", "oscar"], join_vars: ["pet"] }
            ],
            temporal_diff: { start_goal_id: "g_adopt", end_goal_id: "g_checkup" }
          },
          mentions: [{
            observation_id: "obs-oscar",
            span_id: firstSpanId,
            binding_key: "pet:oscar",
            polarity: "affirmed",
            realization: "realized",
            time_binding: { kind: "point", start_iso: "2023-05-08", end_iso: "2023-05-08" },
            bindings: { pet: "oscar" },
            satisfied_goal_ids: ["g_adopt"]
          }],
          equality_edges: [],
          difference_edges: []
        });
      },
      runFollowupRecall: followup
    });
    expect(result.groundingStats.parseStatus).toBe("ok");
    expect(result.groundingStats.admittedMentions).toBe(1);
    expect(result.groundingStats.rejectedMentions).toBe(0);
    const obs = result.taskEvidence?.observations?.[0];
    expect(obs?.mention_span.abs_start).toBe(40);
    expect(obs?.mention_span.abs_end).toBe(40 + Buffer.byteLength(TEXT, "utf8"));
    expect(obs?.canonical_key).toBe("pet:oscar");
    expect(obs?.goal_ids).toEqual(["g_adopt"]);
    expect(obs?.bindings).toMatchObject({ pet: "oscar" });
    expect(obs?.temporal_reading.kind).toBe("interval");
    expect(result.taskEvidence?.contract.premise_goals?.map((g) => g.endpoint_order)).toEqual([0, 1]);
    expect(followup).toHaveBeenCalledTimes(1);
  });

  it("executes end-to-end across real SQLite BenchDaemonHandle and MCP soul.recall", async () => {
    const dataDirRoot = await mkdtemp(join(tmpdir(), "qa-grounding-mcp-"));
    const now = "2026-09-13T00:00:00.000Z";
    const daemon = await startBenchDaemon({
      dataDirRoot,
      embeddingMode: "disabled",
      fieldProjectionAdmissionMode: "explicit_checkpoint"
    });
    try {
      const s1 = "项目基础支出 30 欧元。";
      const s2 = "项目额外支出 20 欧元。";
      await daemon.importSourceRecord({
        source_id: "zh-budget-1",
        source_version: "v1",
        content_bytes: s1,
        recorded_at: "2026-09-10T10:00:00.000Z",
        event_time: null,
        valid_from: null,
        valid_to: null,
        speaker: "user",
        scope_class: "project",
        spans: deriveAddressableSpanViews(s1)
      });
      await daemon.importSourceRecord({
        source_id: "zh-budget-2",
        source_version: "v1",
        content_bytes: s2,
        recorded_at: "2026-09-11T10:00:00.000Z",
        event_time: null,
        valid_from: null,
        valid_to: null,
        speaker: "user",
        scope_class: "project",
        spans: deriveAddressableSpanViews(s2)
      });
      await daemon.checkpointFieldProjection();
      prepareSourceRecordLexicalIndex(daemon.dataDir, daemon.workspaceId);

      const baseArgs = {
        query: "项目 支出 欧元",
        source_observed_at: now,
        scope_class: "project",
        enumeration_policy: "native_query",
        result_kind_view: "source_only",
        protocol_version: 1,
        supports_source_evidence: true
      };
      const initial = await callMcpTool(daemon.mcpClient, "soul.recall", {
        ...baseArgs,
        response_view: "full",
        max_results: 10
      });
      let capturedTaskEvidence: Parameters<NonNullable<Parameters<typeof runGroundedTaskEvidenceRecall>[0]["runFollowupRecall"]>>[0] | undefined;
      const grounded = await runGroundedTaskEvidenceRecall({
        question: "项目总支出多少欧元？",
        questionDate: now,
        initialRecall: initial,
        workspaceId: daemon.workspaceId,
        chat: async (_sys, user) => {
          const spanMatches = [...user.matchAll(/\[([^|\s]+)\s*\|\s*(\d+)\s*\|[^\]]*\]:\s*(.+)/gu)];
          const m1 = spanMatches.find((m) => m[3]?.includes("30 欧元"));
          const m2 = spanMatches.find((m) => m[3]?.includes("20 欧元"));
          return JSON.stringify({
            contract: { task_kind: "measure_sum", identity_sort: "occurrence" },
            mentions: [
              {
                observation_id: "obs-zh-1",
                span_id: m1?.[1] ?? "",
                binding_key: "spend-base",
                polarity: "affirmed",
                realization: "realized",
                measure: { value: 30, unit: "EUR", extensive: true }
              },
              {
                observation_id: "obs-zh-2",
                span_id: m2?.[1] ?? "",
                binding_key: "spend-extra",
                polarity: "affirmed",
                realization: "realized",
                measure: { value: 20, unit: "EUR", extensive: true }
              }
            ],
            equality_edges: [],
            difference_edges: [{
              left_observation_id: "obs-zh-1",
              right_observation_id: "obs-zh-2",
              witness_span_id: m1?.[1] ?? ""
            }]
          });
        },
        runFollowupRecall: async (taskEvidence) => {
          capturedTaskEvidence = taskEvidence;
          return callMcpTool(daemon.mcpClient, "soul.recall", {
            ...baseArgs,
            response_view: "passage",
            max_results: 10,
            task_evidence: taskEvidence
          });
        }
      });

      expect(grounded.groundingStats.followupError).toBeUndefined();
      expect(grounded.groundingStats.followupInvoked).toBe(true);
      expect(grounded.groundingStats.admittedMentions).toBe(2);
      const passage = SoulRecallPassageResponseSchema.parse(grounded.finalRecall);
      expect(passage.task_delivery_receipt?.observed_count_bounds).toMatchObject({ min: 2, max: 2 });
      expect(passage.task_delivery_receipt?.evidence_synthesis?.extensive_sums[0]?.total).toBe(50);

      const extras = publicRecallReaderExtras(grounded.finalRecall);
      let capturedReaderPrompt = "";
      const verdict = await scoreQaQuestion({
        questionId: "zh-q1",
        questionType: "multi-session",
        isAbstention: false,
        question: "项目总支出多少欧元？",
        questionDate: now,
        goldAnswer: "50 欧元",
        delivered: collectPublicRecallRows(grounded.finalRecall).map((row, idx) => ({
          objectId: String(row.object_id || `p-${idx}`),
          content: publicRecallContentText(row),
          sourceRank: idx + 1
        })),
        ...extras
      }, async (_sys, user) => {
        capturedReaderPrompt = user;
        return "50 欧元";
      }, async () => "yes");

      expect(capturedReaderPrompt).toContain("[Public calculation]");
      expect(capturedReaderPrompt).toContain("evidence_synthesis=");
      expect(capturedReaderPrompt).toContain("\"total\":50");
      expect(verdict.correct).toBe(true);

      // Direct BenchDaemonHandle.recall with task_evidence aligns response.delivery_id and wire_bytes with task_delivery_receipt
      const directBenchRecall = await daemon.recall("项目 支出 欧元", {
        interpretationClock: now,
        enumeration_policy: "native_query",
        result_kind_view: "source_only",
        maxResults: 10,
        task_evidence: capturedTaskEvidence
      });
      expect(directBenchRecall.task_delivery_receipt).toBeDefined();
      expect(directBenchRecall.delivery_id).toBe(directBenchRecall.task_delivery_receipt?.delivery_id);
      expect(directBenchRecall.task_delivery_receipt?.evidence_synthesis?.extensive_sums[0]?.total).toBe(50);
      const { encodeRecallPageResponse } = await import("@do-soul/alaya-core");
      const expectedWire = {
        ...encodeRecallPageResponse({
          delivery_id: directBenchRecall.delivery_id,
          index: directBenchRecall.index!,
          results: directBenchRecall.results,
          active_constraints: directBenchRecall.active_constraints ?? [],
          active_constraints_count: directBenchRecall.active_constraints_count ?? null,
          active_constraints_completeness: directBenchRecall.active_constraints_completeness ?? "incomplete",
          degradation_reason: directBenchRecall.degradation_reason ?? null,
          ...(directBenchRecall.member_index === undefined ? {} : { member_index: directBenchRecall.member_index })
        }),
        task_delivery_receipt: directBenchRecall.task_delivery_receipt
      };
      expect(directBenchRecall.task_delivery_receipt?.resource_vector.wire_bytes).toBe(Buffer.byteLength(JSON.stringify(expectedWire), "utf8"));
    } finally {
      await daemon.shutdown().catch(() => undefined);
      await rm(dataDirRoot, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("scoreLongMemEvalQaIfRequested grounding gate", () => {
  it("does not add a grounding chat call for memory-only synthetic recall", async () => {
    const chat = vi.fn(async () => "answer");
    const workspace = { workspaceId: "ws", recall: vi.fn() };
    await scoreLongMemEvalQaIfRequested({
      question: {
        question_id: "q",
        question_type: "multi-session",
        question: "What happened?",
        answer: "gold",
        question_date: "2026-10-28",
        haystack_session_ids: [],
        haystack_dates: [],
        haystack_sessions: [],
        answer_session_ids: []
      },
      isAbstention: false,
      results: [{ object_id: "m0", content_preview: "fact-0" }],
      goldMemoryIds: [],
      goldObjectIdentities: [],
      sidecar: new Map(),
      qaChat: async (system) => {
        chat();
        return system.includes("strict grader") ? "no" : "answer";
      },
      workspace: workspace as never
    });
    expect(chat).toHaveBeenCalledTimes(2);
    expect(workspace.recall).not.toHaveBeenCalled();
  });
});
