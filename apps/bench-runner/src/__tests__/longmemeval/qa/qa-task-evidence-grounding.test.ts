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
import {
  collectOpenPointerRows,
  collectPublicRecallRows,
  extractVerifiableRowFragments,
  mergeDeliveredPassages,
  publicRecallContentText
} from "../../../runs/qa/qa-public-recall.js";
import {
  extractFocusedCatalogsForRoots,
  extractPublicCatalogs,
  issuedSpanPromptLines
} from "../../../runs/qa/qa-task-evidence-catalog.js";
import { partitionFocusedCatalogChunks, runFocusedTaskEvidenceExtraction } from "../../../runs/qa/qa-focused-chunk-extraction.js";
import { admitGroundingProposal, buildCallerTaskEvidence } from "../../../runs/qa/qa-task-evidence-admission.js";
import { extractQuestionTimeIntervals, runGroundedTaskEvidenceRecall } from "../../../runs/qa/qa-task-evidence-grounding.js";
import { reduceTaskEvidence } from "@do-soul/alaya-core";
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
          const spanMatches = [...user.matchAll(/\[([^|\s]+)\s*\|\s*src=(\d+)\s*\|[^\]]*\]:\s*(.+)/gu)];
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
      expect(capturedReaderPrompt).toContain("evidence_synthesis.extensive_sums:");
      expect(capturedReaderPrompt).toContain("total=50");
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

  it("binds C1:S1 and C2:S1 across distinct pins with identical quotes, decodes Codec v2 deltas, and rejects synthetic offsets", async () => {
    const sharedText = "I adopted Buddy at Northside Shelter.";
    const digestA = `sha256:${"a".repeat(64)}`;
    const digestB = `sha256:${"b".repeat(64)}`;
    const recall = {
      delivery_id: "del-cross-pin",
      results: [
        {
          object_kind: "source_evidence",
          payload_available: true,
          content_preview: sharedText,
          extra_fragments: ["unpositioned-note", { text: "also-unpositioned" }],
          source_disclosure: [
            1,
            "original_body",
            "checked_record",
            null,
            "2023-08-10T00:00:00.000Z",
            { kind: "known", at: "2023-05-02T10:00:00.000Z" },
            { kind: "open", from: "2023-05-02T10:00:00.000Z" },
            "within_interval",
            { kind: "source_only", qualification: "not_current_proof" }
          ],
          target: {
            kind: "source_evidence",
            workspace_id: "ws-qa",
            root_kind: "source_record",
            root_id: "root-alpha",
            source_version: "v1",
            content_digest: digestA,
            evidence_object_id: null,
            span: {
              content_start: 0,
              content_end: Buffer.byteLength(sharedText, "utf8"),
              retained_extent: "body",
              content_complete: true,
              original_complete: true
            }
          }
        },
        {
          object_kind: "source_evidence",
          payload_available: true,
          content_preview: sharedText,
          source_disclosure: {
            v: 2,
            "5": { kind: "known", at: "2023-05-09T14:30:00.000Z" },
            "6": { kind: "open", from: "2023-05-09T14:30:00.000Z" }
          },
          target: {
            kind: "source_evidence",
            workspace_id: "ws-qa",
            root_kind: "source_record",
            root_id: "root-beta",
            source_version: "v1",
            content_digest: digestB,
            evidence_object_id: null,
            span: {
              content_start: 0,
              content_end: Buffer.byteLength(sharedText, "utf8"),
              retained_extent: "body",
              content_complete: true,
              original_complete: true
            }
          }
        }
      ]
    };

    // Verifiable coordinates never invent 1_000_000 offsets, while reader text keeps untyped extras.
    const rows = collectPublicRecallRows(recall);
    expect(extractVerifiableRowFragments(rows[0]!)).toHaveLength(1);
    expect(publicRecallContentText(rows[0]!)).toContain("unpositioned-note");

    // Codec v2 delta preserves slot 2's timestamp instead of inheriting slot 1's anchor.
    const catalogs = extractPublicCatalogs(recall, "ws-qa");
    expect(catalogs.catalogs).toHaveLength(2);
    expect(catalogs.catalogs[0]!.exposure.recorded_at).toBe("2023-05-02T10:00:00.000Z");
    expect(catalogs.catalogs[1]!.exposure.recorded_at).toBe("2023-05-09T14:30:00.000Z");
    expect(catalogs.bySpanRef.has("S1")).toBe(false);
    expect(catalogs.bySpanRef.get("C1:S1")?.catalog.exposure.root_id).toBe("root-alpha");
    expect(catalogs.bySpanRef.get("C2:S1")?.catalog.exposure.root_id).toBe("root-beta");
    const promptLines = issuedSpanPromptLines(catalogs.catalogs);
    expect(promptLines[0]).toContain("[C1:S1 | src=1 | recorded=2023-05-02T10:00:00.000Z (2023-05-02 Tue) | speaker=]:");
    expect(promptLines[1]).toContain("[C2:S1 | src=2 | recorded=2023-05-09T14:30:00.000Z (2023-05-09 Tue) | speaker=]:");

    const followup = vi.fn(async (taskEvidence) => ({ ...recall, taskEvidence }));
    const grounded = await runGroundedTaskEvidenceRecall({
      question: "How many times was Buddy adopted?",
      questionDate: "2023-08-10T00:00:00.000Z",
      initialRecall: recall,
      workspaceId: "ws-qa",
      chat: async () => JSON.stringify({
        contract: { task_kind: "count", identity_sort: "occurrence" },
        mentions: [
          {
            observation_id: "obs-1",
            span_id: "C1:S1",
            verbatim_text: "adopted Buddy",
            binding_key: "adopt-1",
            polarity: "affirmed",
            realization: "realized"
          },
          {
            observation_id: "obs-2",
            span_id: "C2:S1",
            verbatim_text: "adopted Buddy",
            binding_key: "adopt-2",
            polarity: "affirmed",
            realization: "realized"
          },
          {
            observation_id: "obs-dup",
            span_id: "C1:S1",
            verbatim_text: "Northside Shelter",
            binding_key: "adopt-1",
            polarity: "affirmed",
            realization: "realized"
          },
          {
            observation_id: "obs-ambig",
            span_id: "S1",
            verbatim_text: "adopted Buddy",
            binding_key: "adopt-ambig"
          },
          {
            observation_id: "obs-bad-quote",
            span_id: "C1:S1",
            verbatim_text: "Southside Clinic",
            binding_key: "adopt-bad"
          }
        ],
        equality_edges: [],
        difference_edges: [{
          left_observation_id: "obs-1",
          right_observation_id: "obs-2",
          witness_span_id: "C1:S1"
        }]
      }),
      runFollowupRecall: followup
    });

    expect(grounded.groundingStats.admittedMentions).toBe(2);
    expect(grounded.groundingStats.rejectedMentions).toBe(2);
    expect(grounded.groundingStats.admittedDifferenceEdges).toBe(1);
    const observations = grounded.taskEvidence?.observations ?? [];
    expect(observations.map((o) => o.root_id)).toEqual(["root-alpha", "root-beta"]);
    expect(observations[0]?.verbatim_text).toBe(sharedText);
    expect(observations[1]?.verbatim_text).toBe(sharedText);
  });

  it("executes bridge recall, open_pointer expansion, Pass-2 re-grounding, and preserves cumulative passages without Hop-1 displacement", async () => {
    const hop1Prefix = "User: I went to Oakwood Clinic";
    const hop1Suffix = " yesterday for my eye checkup.";
    const hop1Adj = "Assistant: How did Oakwood Clinic go?";
    const dir17Text = "Dr. Patel prescribed Tobramycin drops.";
    const hop2Text = "Pick up Tobramycin at Main St Pharmacy.";
    const digest1 = `sha256:${"1".repeat(64)}`;
    const digestAdj = `sha256:${"2".repeat(64)}`;
    const digest17 = `sha256:${"3".repeat(64)}`;
    const digest2 = `sha256:${"4".repeat(64)}`;

    const initialRecall = {
      delivery_id: "del-hop1",
      results: [{
        object_kind: "source_evidence",
        payload_available: true,
        content_preview: hop1Prefix,
        source_id: "sess-1",
        speaker: "user",
        source_time: { kind: "known", at: "2023-06-01T09:00:00.000Z" },
        target: {
          kind: "source_evidence",
          workspace_id: "ws-qa",
          root_kind: "source_record",
          root_id: "root-hop1",
          source_version: "v1",
          content_digest: digest1,
          evidence_object_id: null,
          span: {
            content_start: 0,
            content_end: Buffer.byteLength(hop1Prefix, "utf8"),
            retained_extent: "body",
            content_complete: false,
            original_complete: true
          }
        }
      }],
      member_index: [{
        label: "R17",
        root_id: "root-dir17",
        date: "2023-06-01T09:05:00.000Z",
        line: "Dr. Patel prescribed eye drops",
        producer: "source-statements-v1",
        in_pool: false,
        source_target: {
          root_kind: "source_record",
          root_id: "root-dir17",
          source_version: "v1",
          content_digest: digest17,
          evidence_object_id: null
        }
      }]
    };

    const fullOpenContinuation = {
      object_kind: "source_evidence",
      target: {
        kind: "source_evidence",
        workspace_id: "ws-qa",
        root_kind: "source_record",
        root_id: "root-hop1",
        source_version: "v1",
        content_digest: digest1,
        evidence_object_id: null,
        span: {
          content_start: Buffer.byteLength(hop1Prefix, "utf8"),
          content_end: Buffer.byteLength(hop1Prefix + hop1Suffix, "utf8"),
          retained_extent: "body",
          content_complete: true,
          original_complete: true
        }
      },
      content: {
        object_kind: "source_evidence",
        schema_version: 1,
        content: hop1Suffix,
        domain_tags: [],
        evidence_refs: [],
        source_time: { kind: "known", at: "2023-06-01T09:00:00.000Z" },
        span: {
          content_start: Buffer.byteLength(hop1Prefix, "utf8"),
          content_end: Buffer.byteLength(hop1Prefix + hop1Suffix, "utf8"),
          retained_extent: "body",
          content_complete: true,
          original_complete: true
        }
      },
      adjacent_context: [{
        relation: "next_round_in_session",
        step: 1,
        target: {
          kind: "source_evidence",
          workspace_id: "ws-qa",
          root_kind: "source_record",
          root_id: "root-hop1-adj",
          source_version: "v1",
          content_digest: digestAdj,
          evidence_object_id: null
        },
        content: hop1Adj,
        span: {
          content_start: 0,
          content_end: Buffer.byteLength(hop1Adj, "utf8"),
          retained_extent: "body",
          content_complete: true,
          original_complete: true
        },
        source_time: { kind: "known", at: "2023-06-01T09:01:00.000Z" }
      }]
    };

    const passageOpenDir17 = {
      response_view: "passage",
      passage_version: 1,
      passage_kind: "read",
      delivery_id: "del-hop1",
      label: "R17",
      item: {
        kind: "source_passage",
        label: "R17",
        source_time: { kind: "known", at: "2023-06-01T09:05:00.000Z" },
        recorded_role: "assistant",
        payload_available: true,
        fragments: [{
          start_byte: 0,
          end_byte: Buffer.byteLength(dir17Text, "utf8"),
          text: dir17Text,
          recorded_role: "assistant"
        }],
        coverage: {
          covered_intervals: [{ start_byte: 0, end_byte: Buffer.byteLength(dir17Text, "utf8") }],
          retained_extent: "body",
          more_before: false,
          more_after: false,
          next_offset: null,
          original_fidelity: "original_body"
        },
        source_target: {
          root_kind: "source_record",
          root_id: "root-dir17",
          source_version: "v1",
          content_digest: digest17,
          evidence_object_id: null
        }
      }
    };

    expect(collectOpenPointerRows(fullOpenContinuation)).toHaveLength(2);
    expect(collectOpenPointerRows(passageOpenDir17)).toHaveLength(1);

    const bridgeRecallResp = {
      delivery_id: "del-bridge",
      results: [{
        object_kind: "source_evidence",
        payload_available: true,
        content_preview: hop2Text,
        source_id: "sess-2",
        recorded_role: "assistant",
        source_time: { kind: "known", at: "2023-06-02T11:00:00.000Z" },
        target: {
          kind: "source_evidence",
          workspace_id: "ws-qa",
          root_kind: "source_record",
          root_id: "root-hop2",
          source_version: "v1",
          content_digest: digest2,
          evidence_object_id: null,
          span: {
            content_start: 0,
            content_end: Buffer.byteLength(hop2Text, "utf8"),
            retained_extent: "body",
            content_complete: true,
            original_complete: true
          }
        }
      }]
    };

    const runOpenPointer = vi.fn(async (args: Record<string, unknown>) => {
      if (args.label === "R17") return passageOpenDir17;
      return fullOpenContinuation;
    });
    const runBridgeRecall = vi.fn(async () => bridgeRecallResp);
    const runFollowupRecall = vi.fn(async () => bridgeRecallResp);

    let chatPass = 0;
    const grounded = await runGroundedTaskEvidenceRecall({
      question: "Where should I pick up the drops prescribed after Oakwood Clinic?",
      questionDate: "2023-06-15T00:00:00.000Z",
      initialRecall,
      workspaceId: "ws-qa",
      runOpenPointer,
      runBridgeRecall,
      runFollowupRecall,
      chat: async (_sys, user) => {
        chatPass += 1;
        if (chatPass === 1) {
          return JSON.stringify({
            contract: {
              task_kind: "open_qa",
              time_window: { start_iso: "2023-06-01", end_iso: "2023-06-30" }
            },
            bridge_queries: ["Oakwood Clinic drops pharmacy"],
            open_directory_labels: ["R17"],
            expand_adjacent_sources: [1],
            mentions: [{
              observation_id: "obs-hop1",
              span_id: "C1:S1",
              verbatim_text: "Oakwood Clinic",
              binding_key: "clinic-visit"
            }],
            equality_edges: [],
            difference_edges: []
          });
        }
        const matches = [...user.matchAll(/\[([^|\s]+)\s*\|\s*src=(\d+)\s*\|[^\]]*\]:\s*(.+)/gu)];
        const hop1Span = matches.find((m) => m[3]?.includes("Oakwood Clinic"))?.[1] ?? "C1:S1";
        const hop2Span = matches.find((m) => m[3]?.includes("Main St Pharmacy"))?.[1] ?? "";
        return JSON.stringify({
          contract: {
            task_kind: "open_qa",
            time_window: { start_iso: "2023-06-01", end_iso: "2023-06-30" }
          },
          mentions: [
            {
              observation_id: "obs-hop1",
              span_id: hop1Span,
              verbatim_text: "Oakwood Clinic",
              binding_key: "clinic-visit"
            },
            {
              observation_id: "obs-hop2",
              span_id: hop2Span,
              verbatim_text: "Main St Pharmacy",
              binding_key: "pharmacy-pickup"
            }
          ],
          equality_edges: [],
          difference_edges: []
        });
      }
    });

    expect(chatPass).toBe(2);
    expect(runOpenPointer).toHaveBeenCalledTimes(4);
    expect(runBridgeRecall).toHaveBeenCalledWith({
      query: "Oakwood Clinic drops pharmacy",
      questionTimeIntervals: [{ start: "2023-06-01", end: "2023-06-30" }]
    });
    expect(runFollowupRecall).toHaveBeenCalledWith(
      expect.anything(),
      { questionTimeIntervals: [{ start: "2023-06-01", end: "2023-06-30" }] }
    );
    expect(grounded.groundingStats.regrounded).toBe(true);
    expect(grounded.groundingStats.admittedMentions).toBe(2);
    expect(grounded.taskEvidence?.observations?.map((o) => o.root_id)).toEqual(["root-hop1", "root-hop2"]);

    // Cumulative preservation retains Hop-1 prefix, continuation, adjacent turn, and R17 without duplicating Hop-2.
    const merged = mergeDeliveredPassages(grounded.finalRecall, grounded.accumulatedRecalls);
    expect(merged.map((p) => p.objectId)).toEqual([
      "root-hop2",
      "root-hop1",
      "root-hop1",
      "root-hop1-adj",
      "root-dir17"
    ]);
    expect(merged[0]).toMatchObject({ sessionId: "sess-2", speaker: "assistant" });
    expect(merged[1]).toMatchObject({ sessionId: "sess-1", speaker: "user" });
  });

  it("emits non-redundant leaf spans in issuedSpanPromptLines while preserving C1:S1 in bySpanRef and balancing catalogs round-robin", () => {
    const multiText = "First sentence here. Second sentence here.\nThird line alone.";
    const multiRecall = {
      delivery_id: "del-leaf-test",
      results: [{
        object_kind: "source_evidence",
        payload_available: true,
        content_preview: multiText,
        source_time: { kind: "known", at: "2023-06-05T10:00:00.000Z" },
        target: {
          kind: "source_evidence",
          workspace_id: "ws-qa",
          root_kind: "source_record",
          root_id: "root-multi",
          source_version: "v1",
          content_digest: DIGEST,
          evidence_object_id: null,
          span: {
            content_start: 0,
            content_end: Buffer.byteLength(multiText, "utf8"),
            retained_extent: "body",
            content_complete: true,
            original_complete: true
          }
        }
      }]
    };
    const catalogs = extractPublicCatalogs(multiRecall, "ws-qa");
    const exposureSpan = catalogs.catalogs[0]!.spans.find((span) => span.kind === "exposure");
    expect(exposureSpan).toBeDefined();
    expect(catalogs.bySpanRef.has("C1:S1")).toBe(true);
    expect(catalogs.bySpanRef.has(`C1:${exposureSpan!.span_id}`)).toBe(true);

    const promptLines = issuedSpanPromptLines(catalogs.catalogs);
    expect(promptLines).toHaveLength(3);
    expect(promptLines[0]).toMatch(/^\[C1:S\d+ \| .*?\]: First sentence here\.$/u);
    expect(promptLines[1]).toMatch(/^\[C1:S\d+ \| .*?\]: Second sentence here\.$/u);
    expect(promptLines[2]).toMatch(/^\[C1:S\d+ \| .*?\]: Third line alone\.$/u);
    expect(promptLines.some((line) => line.startsWith(`[C1:${exposureSpan!.span_id} `))).toBe(false);

    // Long earlier catalog does not starve later catalogs under MAX_PROMPT_SPAN_CHARS
    const longSentences = Array.from(
      { length: 28 },
      (_, idx) => `Sentence ${String(idx + 1).padStart(2, "0")} ${"x".repeat(1200)}.`
    ).join(" ");
    const cappedRecall = {
      delivery_id: "del-cap-test",
      results: [
        {
          object_kind: "source_evidence",
          payload_available: true,
          content_preview: longSentences,
          source_time: { kind: "known", at: "2023-06-05T10:00:00.000Z" },
          target: {
            kind: "source_evidence",
            workspace_id: "ws-qa",
            root_kind: "source_record",
            root_id: "root-long-1",
            source_version: "v1",
            content_digest: DIGEST,
            evidence_object_id: null,
            span: {
              content_start: 0,
              content_end: Buffer.byteLength(longSentences, "utf8"),
              retained_extent: "body",
              content_complete: true,
              original_complete: true
            }
          }
        },
        {
          object_kind: "source_evidence",
          payload_available: true,
          content_preview: "Buddy moved to Austin. Oscar likes tuna.",
          source_time: { kind: "known", at: "2023-06-06T10:00:00.000Z" },
          target: {
            kind: "source_evidence",
            workspace_id: "ws-qa",
            root_kind: "source_record",
            root_id: "root-short-2",
            source_version: "v1",
            content_digest: `sha256:${"b".repeat(64)}`,
            evidence_object_id: null,
            span: {
              content_start: 0,
              content_end: Buffer.byteLength("Buddy moved to Austin. Oscar likes tuna.", "utf8"),
              retained_extent: "body",
              content_complete: true,
              original_complete: true
            }
          }
        }
      ]
    };
    const cappedCatalogs = extractPublicCatalogs(cappedRecall, "ws-qa");
    const cappedLines = issuedSpanPromptLines(cappedCatalogs.catalogs);
    const totalChars = cappedLines.reduce((sum, line) => sum + line.length, 0);
    expect(cappedLines.length).toBeLessThanOrEqual(280);
    expect(totalChars).toBeLessThanOrEqual(36_000);
    expect(cappedLines.some((line) => line.startsWith("[C1:"))).toBe(true);
    expect(cappedLines.some((line) => line.includes("Buddy moved to Austin."))).toBe(true);
    expect(cappedLines.some((line) => line.includes("Oscar likes tuna."))).toBe(true);
    const firstC2Idx = cappedLines.findIndex((line) => line.startsWith("[C2:"));
    const lastC1Idx = cappedLines.reduce((last, line, idx) => (line.startsWith("[C1:") ? idx : last), -1);
    expect(firstC2Idx).toBeGreaterThan(lastC1Idx);
  });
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

  it("collects bridge queries from bridge_queries, contract.bridge_hints, and premise_goals up to 6 calls and auto-expands short <900B turns", async () => {
    const shortA = "User: We installed Marley flooring in the hallway.";
    const shortB = "User: I tried vanilla swirl yesterday.";
    const longC = `User: ${"long context ".repeat(90)}`;
    const makeRow = (id: string, text: string, idx: number) => ({
      object_kind: "source_evidence",
      payload_available: true,
      content_preview: text,
      source_time: { kind: "known", at: `2023-07-0${idx + 1}T10:00:00.000Z` },
      target: {
        kind: "source_evidence",
        workspace_id: "ws-qa",
        root_kind: "source_record",
        root_id: id,
        source_version: "v1",
        content_digest: `sha256:${String(idx + 1).repeat(64)}`,
        evidence_object_id: null,
        span: {
          content_start: 0,
          content_end: Buffer.byteLength(text, "utf8"),
          retained_extent: "body",
          content_complete: true,
          original_complete: true
        }
      }
    });
    const initialRecall = {
      delivery_id: "del-bridge-hints",
      results: [
        makeRow("root-short-a", shortA, 0),
        makeRow("root-long-c", longC, 1),
        makeRow("root-short-b", shortB, 2)
      ]
    };
    const openCalls: Record<string, unknown>[] = [];
    const bridgeQueries: string[] = [];
    const runOpenPointer = vi.fn(async (args: Record<string, unknown>) => {
      openCalls.push(args);
      return {};
    });
    const runBridgeRecall = vi.fn(async (args: { readonly query: string }) => {
      bridgeQueries.push(args.query);
      return { results: [] };
    });
    const runFollowupRecall = vi.fn(async () => initialRecall);

    const grounded = await runGroundedTaskEvidenceRecall({
      question: "What flooring did we install?",
      questionDate: "2023-08-01T00:00:00.000Z",
      initialRecall,
      workspaceId: "ws-qa",
      runOpenPointer,
      runBridgeRecall,
      runFollowupRecall,
      chat: async () => JSON.stringify({
        contract: {
          task_kind: "open_qa",
          bridge_hints: [
            "hallway renovation flooring",
            { query_hint: "Marley oak plank" },
            { bridge_tokens: ["flooring", "installer"] }
          ],
          premise_goals: [
            { goal_id: "g1", focus_tokens: ["hallway", "date", "quote"], join_vars: [], output_vars: [] },
            { goal_id: "g2", focus_tokens: ["extra", "ignored", "sixth"], join_vars: [], output_vars: [] }
          ]
        },
        bridge_queries: ["What flooring did we install?", "kitchen floor remodel"],
        mentions: [{
          observation_id: "obs-1",
          span_id: "C1:S1",
          verbatim_text: "Marley flooring",
          binding_key: "flooring"
        }],
        equality_edges: [],
        difference_edges: []
      })
    });

    expect(runBridgeRecall).toHaveBeenCalledTimes(6);
    expect(bridgeQueries).toEqual([
      "kitchen floor remodel",
      "hallway renovation flooring",
      "Marley oak plank",
      "flooring installer",
      "hallway date quote",
      "extra ignored sixth"
    ]);
    // Auto-expands only the 2 short (<900B) exposures, skipping longC (>=900B).
    expect(runOpenPointer).toHaveBeenCalledTimes(2);
    expect(openCalls).toEqual([
      expect.objectContaining({ adjacent_turns: 2, source_target: expect.objectContaining({ root_id: "root-short-a" }) }),
      expect.objectContaining({ adjacent_turns: 2, source_target: expect.objectContaining({ root_id: "root-short-b" }) })
    ]);
    expect(grounded.groundingStats.bridgeRecallCalls).toBe(6);
    expect(grounded.groundingStats.openPointerCalls).toBe(2);
  });

  it("prioritizes short catalogs cited in proposal.mentions ahead of generic expand_adjacent_sources up to maxAdj=5", async () => {
    const makeShortRow = (id: string, text: string, idx: number) => ({
      object_kind: "source_evidence",
      payload_available: true,
      content_preview: text,
      source_time: { kind: "known", at: `2023-07-${String(idx + 1).padStart(2, "0")}T10:00:00.000Z` },
      target: {
        kind: "source_evidence",
        workspace_id: "ws-qa",
        root_kind: "source_record",
        root_id: id,
        source_version: "v1",
        content_digest: `sha256:${String(idx + 1).repeat(64)}`,
        evidence_object_id: null,
        span: {
          content_start: 0,
          content_end: Buffer.byteLength(text, "utf8"),
          retained_extent: "body",
          content_complete: true,
          original_complete: true
        }
      }
    });
    const initialRecall = {
      delivery_id: "del-mentions-priority",
      results: [
        makeShortRow("root-1", "User: First short note.", 0),
        makeShortRow("root-2", "User: Second short note.", 1),
        makeShortRow("root-3", "User: Third short note.", 2),
        makeShortRow("root-4", "User: Fourth short note.", 3),
        makeShortRow("root-5", "User: Fifth short note mentions creative juices.", 4),
        makeShortRow("root-6", "User: Sixth short note.", 5)
      ]
    };
    const openedRoots: string[] = [];
    const runOpenPointer = vi.fn(async (args: Record<string, unknown>) => {
      const rootId = (args.source_target as { root_id?: string } | undefined)?.root_id ?? "";
      openedRoots.push(rootId);
      return {};
    });
    await runGroundedTaskEvidenceRecall({
      question: "What sparked creative juices?",
      questionDate: "2023-08-01T00:00:00.000Z",
      initialRecall,
      workspaceId: "ws-qa",
      runOpenPointer,
      runFollowupRecall: async () => initialRecall,
      chat: async () => JSON.stringify({
        contract: { task_kind: "open_qa" },
        expand_adjacent_sources: [1, 2, 3, 4],
        mentions: [{
          observation_id: "obs-c5",
          span_id: "C5:S1",
          verbatim_text: "creative juices",
          binding_key: "creative"
        }],
        equality_edges: [],
        difference_edges: []
      })
    });
    // C5 from proposal.mentions is expanded first, followed by [1, 2, 3, 4] up to maxAdj=5.
    expect(openedRoots).toEqual(["root-5", "root-1", "root-2", "root-3", "root-4"]);
  });

  it("applies all 6 admitGroundingProposal fixes and splits focused speaker-isolated UTF-8 sub-fragments without byte gaps", () => {
    const multiTurn =
      "User: Maya: I work out on Tuesdays and Thursdays, finished a 416-page novel, and bought a 1/72 B-29 bomber kit.\n" +
      "Assistant: Try adding a Sunday stretch!\n" +
      "User: Also, I plan to paint next week.";
    const recall = {
      delivery_id: "del-focused",
      results: [
        {
          object_kind: "source_evidence",
          payload_available: true,
          content_preview: multiTurn,
          speaker: "user",
          source_time: { kind: "known", at: "2023-03-15T10:00:00.000Z" },
          target: {
            kind: "source_evidence",
            workspace_id: "ws-qa",
            root_kind: "source_record",
            root_id: "root-multi",
            source_version: "v1",
            content_digest: DIGEST,
            evidence_object_id: null,
            span: { content_start: 0, content_end: Buffer.byteLength(multiTurn, "utf8"), content_complete: true, original_complete: true }
          }
        },
        {
          object_kind: "source_evidence",
          payload_available: true,
          content_preview: "User: Distractor root",
          source_time: { kind: "known", at: "2023-01-01T10:00:00.000Z" },
          target: {
            kind: "source_evidence",
            workspace_id: "ws-qa",
            root_kind: "source_record",
            root_id: "root-skip",
            source_version: "v1",
            content_digest: `sha256:${"c".repeat(64)}`,
            evidence_object_id: null,
            span: { content_start: 0, content_end: 21, content_complete: true, original_complete: true }
          }
        }
      ]
    };

    const focused = extractFocusedCatalogsForRoots([recall], "ws-qa", new Set(["root-multi"]));
    expect(focused.catalogs).toHaveLength(3);
    expect(focused.catalogs.map((c) => c.exposure.turn_attribution?.speaker)).toEqual(["Maya", "Assistant", "user"]);
    expect(focused.catalogs[0]!.exposure.end_byte).toBe(focused.catalogs[1]!.exposure.start_byte);
    expect(focused.catalogs[1]!.exposure.end_byte).toBe(focused.catalogs[2]!.exposure.start_byte);
    expect(focused.catalogs[2]!.exposure.end_byte).toBe(Buffer.byteLength(multiTurn, "utf8"));
    const spanLines = partitionFocusedCatalogChunks(focused.catalogs, "attributed_match", Date.UTC(2023, 2, 22))[0]!.spanLines;
    expect(spanLines[0]).toContain("delta_days=7d_before_current");

    const admission = admitGroundingProposal({
      contract: {
        task_kind: "count",
        identity_sort: "weekday_slot",
        subject_requirement: "attributed_match",
        include_planned: false,
        time_windows: [
          { start_iso: "2023-01-01", end_iso: "2023-01-31" },
          { start_iso: "2023-03-01", end_iso: "2023-03-31" }
        ]
      },
      mentions: [
        { observation_id: "w-tue", span_id: "C1:S1", binding_key: "workout", realization: "habitual", bindings: { weekday: 2 }, holder_binding: "self_user" },
        { observation_id: "w-thu", span_id: "C1:S1", binding_key: "workout", realization: "habitual", bindings: { weekday: 4 }, holder_binding: "self_user" },
        { observation_id: "m-kit", span_id: "C1:S1", binding_key: "1/72 B-29 bomber", holder_binding: "self_user", measure: { value: 416, unit: "Pages", extensive: true }, state_update: { attribute_key: "novel" } },
        { observation_id: "m-dup1", span_id: "C1:S1", binding_key: "adopt-1", holder_binding: "self_user" },
        { observation_id: "m-dup2", span_id: "C1:S1", binding_key: "adopt-1", holder_binding: "self_user" },
        { observation_id: "m-asst", span_id: "C2:S1", binding_key: "Sunday stretch", holder_binding: "assistant" },
        { observation_id: "m-plan", span_id: "C3:S1", binding_key: "paint plan", realization: "planned_or_intended", holder_binding: "self_user" }
      ],
      equality_edges: [],
      difference_edges: []
    }, focused, "How many days/items?", "2023/05/30 (Tue) 19:21");

    expect(admission.contract?.allowed_realization_states).toEqual(["realized_current", "realized_historical"]);
    expect(admission.contract?.identity_sort).toEqual({ kind: "recurrence_slot", projection: "weekday" });
    expect(admission.contract?.temporal_requirement).toMatchObject({
      kind: "within_window",
      interpretation_clock: "2023-05-30T19:21:00Z"
    });
    if (admission.contract?.temporal_requirement.kind === "within_window") {
      expect(admission.contract.temporal_requirement.intervals).toHaveLength(2);
    }
    // w-tue & w-thu kept on same span; m-dup2 deduped against m-dup1; m-kit got slugged key and weekday_slot strips measure
    expect(admission.observations.map((o) => o.observation_id)).toEqual(["w-tue", "w-thu", "m-kit", "m-dup1", "m-asst", "m-plan"]);
    expect(admission.observations.find((o) => o.observation_id === "w-tue")?.realization_state).toBe("realized_current");
    expect(admission.observations.find((o) => o.observation_id === "w-tue")?.bindings).toMatchObject({ weekday: "2" });
    expect(admission.observations.find((o) => o.observation_id === "m-kit")?.canonical_key).toBe("1-72-b-29-bomber");
    expect(admission.observations.find((o) => o.observation_id === "m-kit")?.measure).toBeUndefined();
    expect(admission.observations.find((o) => o.observation_id === "m-asst")?.subject_match).toBe("false");

    // holder_item_class & premise_goals output_vars clearing on bridge goals
    const joinAdmission = admitGroundingProposal({
      contract: {
        task_kind: "open_qa",
        identity_sort: "holder_item_class",
        required_holders: ["P", "Q"],
        premise_goals: [
          { goal_id: "g1", join_vars: ["venue"], output_vars: ["date"] },
          { goal_id: "g2", join_vars: ["venue"], output_vars: ["date"] }
        ]
      },
      mentions: [], equality_edges: [], difference_edges: []
    }, focused, "When was the deadline?");
    expect(joinAdmission.contract?.identity_sort).toEqual({ kind: "holder_item_class", holders: ["P", "Q"] });
    expect(joinAdmission.contract?.premise_goals?.[0]?.output_vars).toBeUndefined();
    expect(joinAdmission.contract?.premise_goals?.[1]?.output_vars).toEqual(["date"]);
  });

  it("closes all 5 micro-probe causal defects: verified quote-snapping, no questionDate echo, clean item_id, forced measure_sum extensive, no undated effective_at, and primary-first focusedSpanPromptLines", () => {
    const swedenBody = "User: Caroline: We moved from Sweden four years ago. Today we went hiking.";
    const assistantEssay = Array.from({ length: 12 }, (_, idx) => `Assistant point ${idx + 1}: ${"long essay ".repeat(350)}.`).join(" ");
    const recall = {
      delivery_id: "del-micro-probes",
      results: [
        {
          object_kind: "source_evidence", payload_available: true,
          content_preview: `Assistant: ${assistantEssay}\n${swedenBody}`,
          source_time: { kind: "known", at: "2023-04-01T10:00:00.000Z" },
          target: {
            kind: "source_evidence", workspace_id: "ws-qa", root_kind: "source_record", root_id: "root-probe-1",
            source_version: "v1", content_digest: DIGEST, evidence_object_id: null,
            span: { content_start: 0, content_end: Buffer.byteLength(`Assistant: ${assistantEssay}\n${swedenBody}`, "utf8"), content_complete: true, original_complete: true }
          }
        },
        {
          object_kind: "source_evidence", payload_available: true,
          content_preview: "User: Maya: I finished The Nightingale (440 pages) and another novel (416 pages).",
          source_time: { kind: "known", at: "2023-04-05T10:00:00.000Z" },
          target: {
            kind: "source_evidence", workspace_id: "ws-qa", root_kind: "source_record", root_id: "root-probe-2",
            source_version: "v1", content_digest: `sha256:${"d".repeat(64)}`, evidence_object_id: null,
            span: { content_start: 0, content_end: 82, content_complete: true, original_complete: true }
          }
        }
      ]
    };

    const focused = extractFocusedCatalogsForRoots([recall], "ws-qa", new Set(["root-probe-1", "root-probe-2"]));
    const lines = partitionFocusedCatalogChunks(focused.catalogs, "attributed_match", Date.UTC(2023, 5, 1)).flatMap((c) => c.spanLines);
    expect(lines.some((l) => l.startsWith("=== C2 |") && l.includes("speaker=Caroline"))).toBe(true);
    expect(lines.some((l) => l.includes("Sweden"))).toBe(true);
    expect(lines.some((l) => l.includes("The Nightingale"))).toBe(true);

    // Off-by-one span ref C2:S99 snaps inside C2 to the span containing "Sweden"; ambiguous/non-cited quote >= 16 chars snaps globally if unique
    const swedenAdmission = admitGroundingProposal({
      contract: {
        task_kind: "open_qa",
        time_window: { start_iso: "2023-06-01", end_iso: "2023-06-01" }
      },
      mentions: [
        { observation_id: "obs-sweden", span_id: "C2:S99", verbatim_text: "Sweden", item_id: "sweden", holder_binding: "self_user" },
        { observation_id: "obs-cross", span_id: "C1:S99", verbatim_text: "The Nightingale (440 pages)", binding_key: "self-user", entity_binding: "C17:S5", holder_binding: "self_user" }
      ],
      equality_edges: [],
      difference_edges: []
    }, focused, "Where did Caroline move from?", "2023-06-01T12:00:00Z");

    expect(swedenAdmission.contract?.temporal_requirement).toEqual({ kind: "any" });
    expect(swedenAdmission.observations).toHaveLength(2);
    expect(swedenAdmission.observations[0]?.canonical_key).toBe("sweden");
    expect(swedenAdmission.observations[0]?.effective_at_iso).toBeUndefined();
    expect(swedenAdmission.observations[1]?.canonical_key).toBeUndefined();
    expect(swedenAdmission.observations[1]?.bindings?.entity).toBeUndefined();

    // 0-second point time_window rejected, conjunction_intersection mapped, and measure_sum forces extensive=true
    const sumAdmission = admitGroundingProposal({
      contract: {
        task_kind: "measure_sum",
        identity_sort: "conjunction_intersection",
        required_predicates: ["relaxes", "energizes"],
        time_window: { start_iso: "2023-04-05T10:00:00Z", end_iso: "2023-04-05T10:00:00Z" }
      },
      mentions: [
        { observation_id: "b1", span_id: "C3:S1", verbatim_text: "440 pages", item_id: "nightingale-440p", measure: { value: 440, unit: "pages", extensive: false } },
        { observation_id: "b2", span_id: "C3:S1", verbatim_text: "416 pages", item_id: "jan-novel-416p", measure: { value: 416, unit: "pages", extensive: false } }
      ],
      equality_edges: [],
      difference_edges: []
    }, focused, "How many total pages did Maya read?", "2023-06-01");
    expect(sumAdmission.contract?.temporal_requirement).toEqual({ kind: "any" });
    expect(sumAdmission.contract?.identity_sort).toEqual({ kind: "holder_item_class", holders: ["relaxes", "energizes"] });
    expect(sumAdmission.observations.every((o) => o.measure?.kind === "extensive")).toBe(true);
  });

  it("handles lean mention keys, unique observation_id minting, state_latest questionDate precedence, count measure stripping, and byte-contained catalog deduplication", () => {
    const fullTurn = "User: Maya: I practice yoga on Tuesdays and Thursdays, finished a 416-page novel, and hope to visit Sweden.";
    const subSlice = "I practice yoga on Tuesdays and Thursdays";
    const subStart = Buffer.byteLength("User: Maya: ", "utf8");
    const subEnd = subStart + Buffer.byteLength(subSlice, "utf8");
    const makeRow = (text: string, start: number, end: number) => ({
      object_kind: "source_evidence",
      payload_available: true,
      content_preview: text,
      recorded_role: "Maya",
      source_time: { kind: "known", at: "2023-05-10T10:00:00.000Z" },
      target: {
        kind: "source_evidence",
        workspace_id: "ws-qa",
        root_kind: "source_record",
        root_id: "root-contained",
        source_version: "v1",
        content_digest: DIGEST,
        evidence_object_id: null,
        span: { content_start: start, content_end: end, content_complete: true, original_complete: true }
      }
    });
    const deduped = extractFocusedCatalogsForRoots(
      [{ results: [makeRow(subSlice, subStart, subEnd)] }, { results: [makeRow(fullTurn, 0, Buffer.byteLength(fullTurn, "utf8"))] }],
      "ws-qa",
      new Set(["root-contained"])
    );
    expect(deduped.catalogs).toHaveLength(1);
    expect(deduped.catalogs[0]!.exposure.start_byte).toBe(0);

    const leanWeekdayAdmission = admitGroundingProposal({
      contract: { task_kind: "count", identity_sort: "weekday_slot", subject_requirement: "attributed_match", include_planned: false },
      mentions: [
        { observation_id: "C1:S1", span_id: "C1:S1", quote: "Tuesdays", item_id: "yoga-tue", holder: "self_user", status: "habitual", weekday: 2, measure: { value: 2, unit: "days" }, date_iso: null },
        { observation_id: "C1:S1", span_id: "C1:S1", quote: "Thursdays", item_id: "yoga-thu", holder: "self_user", status: "habitual", weekday: 4, measure: { value: 2, unit: "days" }, date_iso: null },
        { span_id: "C1:S1", quote: "416-page novel", item_id: "novel-416p", holder: "self_user", status: "realized", date_iso: "2023-05-08", measure: { value: 416, unit: "pages" } },
        { span_id: "C1:S1", quote: "hope to visit Sweden", item_id: "sweden-trip", holder: "other_person", status: "planned", goal_ids: ["g1"] },
        { span_id: "C1:S1", quote: "yoga", item_id: "neg-yoga", holder: "self_user", status: "negated" },
        { span_id: "C1:S1", quote: "yoga", item_id: "disq-yoga", holder: "self_user", status: "disqualified" }
      ],
      equality_edges: [],
      difference_edges: []
    }, deduped, "How many days a week do I do yoga?", "2023-06-01");

    expect(leanWeekdayAdmission.observations).toHaveLength(6);
    expect(new Set(leanWeekdayAdmission.observations.map((o) => o.observation_id)).size).toBe(6);
    expect(leanWeekdayAdmission.observations[0]!.observation_id).toBe("C1:S1");
    expect(leanWeekdayAdmission.observations[1]!.observation_id).toBe("C1:S1_2");
    expect(leanWeekdayAdmission.observations[0]!.bindings).toMatchObject({ weekday: "2" });
    expect(leanWeekdayAdmission.observations[1]!.bindings).toMatchObject({ weekday: "4" });
    expect(leanWeekdayAdmission.observations.every((o) => o.measure === undefined)).toBe(true);
    expect(leanWeekdayAdmission.observations[2]!.temporal_reading.kind).toBe("interval");
    expect(leanWeekdayAdmission.observations[3]!.realization_state).toBe("planned_or_hypothetical");
    expect(leanWeekdayAdmission.observations[3]!.subject_match).toBe("false");
    expect(leanWeekdayAdmission.observations[3]!.goal_ids).toEqual(["g1"]);
    expect(leanWeekdayAdmission.observations[4]!.subject_match).toBe("false");
    expect(leanWeekdayAdmission.observations[5]!.category_match).toBe("false");

    const latestAdmission = admitGroundingProposal({
      contract: { task_kind: "state_latest", latest: { entity_key: "caroline", attribute_key: "home_country", as_of_iso: "2019-10-22" } },
      mentions: [{ span_id: "C1:S1", quote: "Sweden", item_id: "sweden", holder: "self_user", status: "realized" }],
      equality_edges: [],
      difference_edges: []
    }, deduped, "What is Caroline's home country?", "2023-06-01");
    expect(latestAdmission.contract?.objective).toEqual({ kind: "latest", as_of_iso: "2023-06-01T23:59:59Z" });
  });

  it("compiles contract haystack-free, chunks <=6 catalogs, expands conjunction predicates, applies causal session_logged windowing, synthesizes cross-chunk edges, and guards pre-corpus questionTimeIntervals", async () => {
    const makeEvRow = (id: string, text: string, recordedAt: string) => ({
      object_kind: "source_evidence", payload_available: true, content_preview: text, speaker: "user",
      source_time: { kind: "known", at: recordedAt },
      target: {
        kind: "source_evidence", workspace_id: "ws-qa", root_kind: "source_record", root_id: id,
        source_version: "v1", content_digest: DIGEST, evidence_object_id: null,
        span: { content_start: 0, content_end: Buffer.byteLength(text, "utf8"), content_complete: true, original_complete: true }
      }
    });

    // 1. Pre-corpus questionTimeIntervals guard: 2019-10-22 ignored when catalogs are in 2023, kept when within 180d or undated
    const recentCatalog = extractFocusedCatalogsForRoots(
      [{ results: [makeEvRow("root-t1", "User: Moved four years ago.", "2023-05-08T10:00:00.000Z")] }],
      "ws-qa", new Set(["root-t1"])
    ).catalogs;
    expect(extractQuestionTimeIntervals({ time_window: { start_iso: "2019-10-22", end_iso: "2019-10-22" } }, recentCatalog)).toEqual([]);
    expect(extractQuestionTimeIntervals({ time_window: { start_iso: "2023-03-01", end_iso: "2023-03-31" } }, recentCatalog)).toEqual([
      { start: "2023-03-01", end: "2023-03-31" }
    ]);
    expect(extractQuestionTimeIntervals({ time_window: { start_iso: "2019-10-22", end_iso: "2019-10-22" } })).toEqual([
      { start: "2019-10-22", end: "2019-10-22" }
    ]);

    // 2. Contract-first + multi-chunk (<=6 catalogs/chunk) extraction + cross-chunk equality merge across 8 catalogs
    const eightCatalogRecall = {
      delivery_id: "del-8",
      results: [
        makeEvRow("r1", "User: Recently got back from Yosemite.", "2023-03-05T10:00:00.000Z"),
        makeEvRow("r2", "User: Note two.", "2023-03-06T10:00:00.000Z"),
        makeEvRow("r3", "User: Note three.", "2023-03-07T10:00:00.000Z"),
        makeEvRow("r4", "User: Note four.", "2023-03-08T10:00:00.000Z"),
        makeEvRow("r5", "User: Note five.", "2023-03-09T10:00:00.000Z"),
        makeEvRow("r6", "User: Note six.", "2023-03-10T10:00:00.000Z"),
        makeEvRow("r7", "User: Got back from Yosemite today!", "2023-03-11T10:00:00.000Z"),
        makeEvRow("r8", "Assistant: Sounds fun!", "2023-03-11T10:05:00.000Z")
      ]
    };
    const chunkPrompts: string[] = [];
    const focusedRes = await runFocusedTaskEvidenceExtraction({
      question: "What trips did I take in March?",
      questionDate: "2023-06-01",
      responses: [eightCatalogRecall],
      convergedRootIds: new Set(["r1", "r2", "r3", "r4", "r5", "r6", "r7", "r8"]),
      workspaceId: "ws-qa",
      chat: async (_sys, user) => {
        if (!user.includes("spans:\n")) {
          return JSON.stringify({
            task_kind: "count", identity_sort: "event_episode", subject_requirement: "attributed_match",
            include_planned: false, time_window: { start_iso: "2023-03-01", end_iso: "2023-03-31" }
          });
        }
        chunkPrompts.push(user);
        const c1Ref = /\[(C1:S\d+)\]/u.exec(user)?.[1];
        if (c1Ref !== undefined) {
          return JSON.stringify({
            mentions: [{
              span_id: c1Ref, quote: "Recently got back from Yosemite.", item_id: "yosemite",
              holder: "self_user", status: "realized", date_iso: null, date_basis: "none"
            }]
          });
        }
        const c7Ref = /\[(C7:S\d+)\]/u.exec(user)?.[1];
        if (c7Ref !== undefined) {
          return JSON.stringify({
            mentions: [{
              span_id: c7Ref, quote: "Got back from Yosemite today!", item_id: "yosemite",
              holder: "self_user", status: "realized", date_iso: "2023-03-11", date_basis: "explicit_or_deictic"
            }]
          });
        }
        return JSON.stringify({ mentions: [] });
      }
    });
    expect(focusedRes.parseStatus).toBe("ok");
    expect(chunkPrompts).toHaveLength(3);
    expect(chunkPrompts[0]).not.toContain("=== C7 |");
    expect(chunkPrompts.some((p) => p.includes("=== C8 |"))).toBe(true); // Assistant catalog preserved
    expect(focusedRes.admission.observations).toHaveLength(2);
    expect(focusedRes.admission.equality_edges).toHaveLength(1);
    const eqReduced = reduceTaskEvidence({
      contract: focusedRes.admission.contract!,
      observations: focusedRes.admission.observations,
      equality_edges: focusedRes.admission.equality_edges,
      difference_edges: focusedRes.admission.difference_edges,
      guard_constraints: [],
      exposures: focusedRes.exposures
    });
    expect(eqReduced.evidence_synthesis.confirmed_component_count).toBe(1);

    // 3. Conjunction expansion (single predicate satisfied -> range [0, 0]; 0 predicates -> disqualified)
    const conjCatalogs = extractFocusedCatalogsForRoots([{
      results: [makeEvRow("rc1", "User: Reading helps me escape sadness, and painting is relaxing.", "2023-05-01T10:00:00.000Z")]
    }], "ws-qa", new Set(["rc1"]));
    const conjAdmission = admitGroundingProposal({
      contract: {
        task_kind: "open_qa", identity_sort: "conjunction_intersection",
        required_predicates: ["brings_sadness", "relaxing"], subject_requirement: "attributed_match"
      },
      mentions: [
        { span_id: "C1:S1", quote: "Reading helps me escape sadness", item_id: "reading", holder: "self_user", status: "realized", satisfied_predicates: [] },
        { span_id: "C1:S1", quote: "painting is relaxing", item_id: "painting", holder: "self_user", status: "realized", satisfied_predicates: ["relaxing"] }
      ],
      equality_edges: [], difference_edges: []
    }, conjCatalogs, "What activity brings sadness and is relaxing?");
    const conjReduced = reduceTaskEvidence({
      contract: conjAdmission.contract!, observations: conjAdmission.observations,
      equality_edges: conjAdmission.equality_edges, difference_edges: conjAdmission.difference_edges,
      guard_constraints: [], exposures: conjCatalogs.catalogs.map((c) => c.exposure)
    });
    expect(conjReduced.evidence_synthesis.identity_quotient).toMatchObject({
      sort: "holder_item_class", observed_count_range: [0, 0]
    });
    expect(conjReduced.evidence_synthesis.disqualified_mentions).toHaveLength(1);

    // 4. Causal session_logged rule: post-window session -> undated candidate; pre-window session -> outside_temporal_window disqualified
    const timeCatalogs = extractFocusedCatalogsForRoots([{
      results: [
        makeEvRow("rt-post", "User: I finished a 416-page novel.", "2023-05-10T10:00:00.000Z"),
        makeEvRow("rt-pre", "User: I finished a 300-page novel.", "2023-02-20T10:00:00.000Z")
      ]
    }], "ws-qa", new Set(["rt-post", "rt-pre"]));
    const timeAdmission = admitGroundingProposal({
      contract: {
        task_kind: "measure_sum", identity_sort: "entity", subject_requirement: "attributed_match",
        time_window: { start_iso: "2023-03-01", end_iso: "2023-03-31" }
      },
      mentions: [
        { span_id: "C2:S1", quote: "finished a 416-page novel", item_id: "novel-416", holder: "self_user", status: "realized", date_iso: "2023-05-10", date_basis: "session_logged", measure: { value: 416, unit: "pages" } },
        { span_id: "C1:S1", quote: "finished a 300-page novel", item_id: "novel-300", holder: "self_user", status: "realized", date_iso: "2023-02-20", date_basis: "session_logged", measure: { value: 300, unit: "pages" } }
      ],
      equality_edges: [], difference_edges: []
    }, timeCatalogs, "How many total pages did I read in March?");
    const postObs = timeAdmission.observations.find((o) => o.canonical_key === "novel-416");
    const preObs = timeAdmission.observations.find((o) => o.canonical_key === "novel-300");
    expect(postObs?.temporal_reading.kind).toBe("undated");
    expect(preObs?.temporal_reading.kind).toBe("interval");
    const timeReduced = reduceTaskEvidence({
      contract: timeAdmission.contract!, observations: timeAdmission.observations,
      equality_edges: timeAdmission.equality_edges, difference_edges: timeAdmission.difference_edges,
      guard_constraints: [], exposures: timeCatalogs.catalogs.map((c) => c.exposure)
    });
    expect(timeReduced.evidence_synthesis.candidate_components).toHaveLength(1);
    expect(timeReduced.evidence_synthesis.disqualified_mentions).toMatchObject([{ reason: "outside_temporal_window" }]);
  });

  it("normalizes underscore/alphanumeric slugs, preserves single-letter model tokens, tolerates punctuation in quotes, handles queried_subject/different_person, injects weekday_slot directive, and merges session_logged with explicit_or_deictic across >7d", async () => {
    const makeEvRow = (id: string, text: string, recordedAt: string) => ({
      object_kind: "source_evidence", payload_available: true, content_preview: text, speaker: "user",
      source_time: { kind: "known", at: recordedAt },
      target: {
        kind: "source_evidence", workspace_id: "ws-qa", root_kind: "source_record", root_id: id,
        source_version: "v1", content_digest: DIGEST, evidence_object_id: null,
        span: { content_start: 0, content_end: Buffer.byteLength(text, "utf8"), content_complete: true, original_complete: true }
      }
    });

    const catalogs = extractFocusedCatalogsForRoots([{
      results: [
        makeEvRow("r-kit-1", "User: Built an F15 kit and a '69 Camaro.", "2023-04-01T10:00:00.000Z"),
        makeEvRow("r-kit-2", "User: Painted the Revell F15 Eagle kit.", "2023-04-02T10:00:00.000Z"),
        makeEvRow("r-spit", "User: Working on a Spitfire Mk. V fighter.", "2023-04-03T10:00:00.000Z"),
        makeEvRow("r-trip-1", "User: Recently got back from Yosemite.", "2023-04-20T10:00:00.000Z"),
        makeEvRow("r-trip-2", "User: Got back from Yosemite today!", "2023-05-15T10:00:00.000Z")
      ]
    }], "ws-qa", new Set(["r-kit-1", "r-kit-2", "r-spit", "r-trip-1", "r-trip-2"]));

    // 1. Strict root filtering (0 matches -> 0 catalogs), distinct slugs never auto-equate, and exact-key auto-equate respects >1d explicit date conflict
    expect(extractFocusedCatalogsForRoots([{ results: [makeEvRow("r-kit-1", "User: Built an F15 kit.", "2023-04-01T10:00:00.000Z")] }], "ws-qa", new Set(["non-existent-root"])).catalogs).toHaveLength(0);

    const kitAdmission = admitGroundingProposal({
      contract: { task_kind: "count", identity_sort: "entity", subject_requirement: "attributed_match" },
      mentions: [
        { span_id: "C1:S1", quote: "F15 kit", item_id: "f15_kit", holder: "queried_subject", status: "realized", measure: { value: 1, unit: "kits" } },
        { span_id: "C1:S1", quote: "'69 Camaro", item_id: "camaro_69", holder: "queried_subject", status: "realized", measure: { value: 2, unit: "kits" } },
        { span_id: "C2:S1", quote: "Revell F15 Eagle kit", item_id: "revell_f15_eagle_kit", holder: "queried_subject", status: "realized" },
        { span_id: "C3:S3", quote: "Spitfire Mk.V", item_id: "spitfire_mk_v", holder: "queried_subject", status: "realized" },
        { span_id: "C3:S3", quote: "Working Spitfire", item_id: "other_fighter", holder: "different_person", status: "realized" }
      ],
      equality_edges: [],
      difference_edges: []
    }, catalogs, "How many model kits did Caroline build?");
    expect(kitAdmission.observations.map((o) => o.canonical_key)).toEqual([
      "f-15-kit", "camaro-69", "revell-f-15-eagle-kit", "spitfire-mk-v", "other-fighter"
    ]);
    expect(kitAdmission.observations[0]?.measure).toMatchObject({ value: 1, unit: "kits", kind: "extensive" });
    expect(kitAdmission.observations[1]?.measure).toMatchObject({ value: 2, unit: "kits", kind: "extensive" });
    expect(kitAdmission.observations[4]?.subject_match).toBe("false");
    expect(kitAdmission.equality_edges).toHaveLength(0);
    expect(kitAdmission.difference_edges).toHaveLength(0);

    // 2. Exact canonical_key equality merge clears session_logged date when another observation has explicit_or_deictic date
    const tripAdmission = admitGroundingProposal({
      contract: { task_kind: "open_qa", identity_sort: "event_episode", subject_requirement: "attributed_match" },
      mentions: [
        { span_id: "C4:S1", quote: "Recently got back from Yosemite.", item_id: "yosemite_trip", holder: "queried_subject", status: "realized", date_iso: "2023-04-20", date_basis: "session_logged" },
        { span_id: "C5:S1", quote: "Got back from Yosemite today!", item_id: "yosemite_trip", holder: "queried_subject", status: "realized", date_iso: "2023-05-15", date_basis: "explicit_or_deictic" }
      ],
      equality_edges: [],
      difference_edges: []
    }, catalogs, "When did I visit Yosemite?");
    expect(tripAdmission.equality_edges).toHaveLength(1);
    const earlierTrip = tripAdmission.observations.find((o) => o.root_id === "r-trip-1");
    const anchoredTrip = tripAdmission.observations.find((o) => o.root_id === "r-trip-2");
    expect(earlierTrip?.canonical_key).toBe("yosemite-trip");
    expect(anchoredTrip?.canonical_key).toBe("yosemite-trip");
    expect(earlierTrip?.temporal_reading.kind).toBe("undated");
    expect(earlierTrip?.effective_at_iso).toBeUndefined();
    expect(anchoredTrip?.temporal_reading.kind).toBe("interval");
    expect(anchoredTrip?.effective_at_iso).toContain("2023-05-15");

    // 3. existence without is_polar_yes_no=true maps to open_qa; with is_polar_yes_no=true maps to at_least_k=1
    const nonPolar = admitGroundingProposal({
      contract: { task_kind: "existence", is_polar_yes_no: false, subject_requirement: "attributed_match" },
      mentions: [], equality_edges: [], difference_edges: []
    }, catalogs, "When did I visit Yosemite?");
    expect(nonPolar.contract?.objective).toEqual({ kind: "open_qa" });
    const polar = admitGroundingProposal({
      contract: { task_kind: "existence", is_polar_yes_no: true, subject_requirement: "attributed_match" },
      mentions: [], equality_edges: [], difference_edges: []
    }, catalogs, "Did I visit Yosemite?");
    expect(polar.contract?.objective).toEqual({ kind: "at_least_k", threshold_k: 1 });
    const polarReq = buildCallerTaskEvidence(polar, 4, { maxSourceBytes: 42_000 });
    expect(polarReq?.max_source_bytes).toBe(42_000);

    // 4. weekday_slot directive injection in runFocusedTaskEvidenceExtraction
    const prompts: string[] = [];
    await runFocusedTaskEvidenceExtraction({
      question: "How many days a week do I do Zumba?",
      responses: [{ results: [makeEvRow("r-zumba", "User: I do Zumba on Tuesdays and Thursdays.", "2023-05-01T10:00:00.000Z")] }],
      convergedRootIds: new Set(["r-zumba"]),
      workspaceId: "ws-qa",
      chat: async (_sys, user) => {
        if (!user.includes("spans:\n")) {
          return JSON.stringify({ task_kind: "count", identity_sort: "weekday_slot", subject_requirement: "attributed_match", include_planned: false });
        }
        prompts.push(user);
        return JSON.stringify({ mentions: [] });
      }
    });
    expect(prompts[0]).toContain("weekday_slot directive:");
  });

  it("admits shared_or_world_fact and in_progress, does not equate conflicting >1d explicit dates, and runs pre-recall chunkedGrounding end-to-end", async () => {
    const makeEvRow = (id: string, text: string, recordedAt: string) => ({
      object_kind: "source_evidence", payload_available: true, content_preview: text, speaker: "user",
      source_time: { kind: "known", at: recordedAt },
      target: {
        kind: "source_evidence", workspace_id: "ws-qa", root_kind: "source_record", root_id: id,
        source_version: "v1", content_digest: DIGEST, evidence_object_id: null,
        span: { content_start: 0, content_end: Buffer.byteLength(text, "utf8"), content_complete: true, original_complete: true }
      }
    });
    const catalogs = extractFocusedCatalogsForRoots([{
      results: [
        makeEvRow("r-acl", "User: I'm reviewing for ACL, and their submission date was February 1st.", "2023-05-10T10:00:00.000Z"),
        makeEvRow("r-tiger", "User: I started working on a diorama featuring a 1/16 scale German Tiger I tank.", "2023-05-12T10:00:00.000Z"),
        makeEvRow("r-yos-1", "User: I went to Yosemite on April 1.", "2023-04-20T10:00:00.000Z"),
        makeEvRow("r-yos-2", "User: I went to Yosemite on May 15!", "2023-05-16T10:00:00.000Z")
      ]
    }], "ws-qa", new Set(["r-acl", "r-tiger", "r-yos-1", "r-yos-2"]));

    const mixedAdmission = admitGroundingProposal({
      contract: { task_kind: "open_qa", identity_sort: "event_episode", subject_requirement: "attributed_match", include_planned: false },
      mentions: [
        { span_id: "C1:S1", quote: "their submission date was February 1st", item_id: "acl-submission-date", holder: "shared_or_world_fact", status: "realized", date_iso: "2023-02-01", date_basis: "explicit_or_deictic" },
        { span_id: "C2:S1", quote: "1/16 scale German Tiger I tank", item_id: "1-16-german-tiger-i", holder: "queried_subject", status: "in_progress" },
        { span_id: "C3:S1", quote: "Yosemite on April 1", item_id: "yosemite", holder: "queried_subject", status: "realized", date_iso: "2023-04-01", date_basis: "explicit_or_deictic" },
        { span_id: "C4:S1", quote: "Yosemite on May 15", item_id: "yosemite", holder: "queried_subject", status: "realized", date_iso: "2023-05-15", date_basis: "explicit_or_deictic" }
      ],
      equality_edges: [],
      difference_edges: []
    }, catalogs, "When did I visit Yosemite?");

    const aclObs = mixedAdmission.observations.find((o) => o.root_id === "r-acl");
    const tigerObs = mixedAdmission.observations.find((o) => o.root_id === "r-tiger");
    expect(aclObs?.subject_match).toBe("true");
    expect(tigerObs?.realization_state).toBe("realized_current");
    expect(mixedAdmission.equality_edges).toHaveLength(0);

    // Pre-recall chunkedGrounding compiles contract once, extracts <=3-catalog chunks in Round 1 + Round 2, and attaches max_source_bytes=42_000
    const initialRecall = {
      delivery_id: "del-chunked-init",
      results: [makeEvRow("r-init", "User: Finished batch A with 17 items.", "2023-05-01T10:00:00.000Z")]
    };
    const bridgeRecall = {
      delivery_id: "del-chunked-bridge",
      results: [makeEvRow("r-bridge", "User: Finished batch B with 5 items.", "2023-05-02T10:00:00.000Z")]
    };
    let followupSeen: Record<string, unknown> | undefined;
    const chunkGrounded = await runGroundedTaskEvidenceRecall({
      question: "How many total items did I finish?",
      questionDate: "2023-06-01",
      initialRecall,
      workspaceId: "ws-qa",
      chunkedGrounding: true,
      runBridgeRecall: async () => bridgeRecall,
      runFollowupRecall: async (te) => {
        followupSeen = te as unknown as Record<string, unknown>;
        return { ...bridgeRecall, task_delivery_receipt: { scope_status: "open" } };
      },
      chat: async (_sys, user) => {
        if (!user.includes("spans:\n")) {
          return JSON.stringify({
            task_kind: "count", is_polar_yes_no: false, target_category: "item batches",
            identity_sort: "entity", subject_requirement: "attributed_match", include_planned: false,
            bridge_queries: ["batch items"]
          });
        }
        const c1 = /\[(C1:S\d+)\]/u.exec(user)?.[1];
        if (c1 !== undefined) {
          return JSON.stringify({
            mentions: [{ span_id: c1, quote: "batch A with 17 items", item_id: "batch-a", holder: "queried_subject", status: "realized", measure: { value: 17, unit: "items" } }],
            follow_up_queries: []
          });
        }
        const c2 = /\[(C2:S\d+)\]/u.exec(user)?.[1];
        if (c2 !== undefined) {
          return JSON.stringify({
            mentions: [{ span_id: c2, quote: "batch B with 5 items", item_id: "batch-b", holder: "queried_subject", status: "realized", measure: { value: 5, unit: "items" } }],
            follow_up_queries: []
          });
        }
        return JSON.stringify({ mentions: [], follow_up_queries: [] });
      }
    });
    expect(chunkGrounded.admittedObservations).toHaveLength(2);
    expect(chunkGrounded.admittedObservations.map((o) => o.measure?.value)).toEqual([17, 5]);
    expect(chunkGrounded.taskEvidence?.max_source_bytes).toBe(42_000);
    expect(followupSeen?.max_source_bytes).toBe(42_000);
    expect(chunkGrounded.admission?.rawTaskKind).toBe("count");
  });
});
