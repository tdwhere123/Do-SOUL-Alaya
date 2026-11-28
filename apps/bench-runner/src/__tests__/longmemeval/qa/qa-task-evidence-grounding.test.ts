import { describe, expect, it, vi } from "vitest";
import { runGroundedTaskEvidenceRecall } from "../../../runs/qa/qa-task-evidence-grounding.js";
import { scoreLongMemEvalQaIfRequested } from "../../../datasets/longmemeval/runner/question/runner-question-delivery.js";

const DIGEST = `sha256:${"a".repeat(64)}`;
const TEXT = "Alice owns a cat named Oscar.";

function sourceRecall() {
  return {
    results: [{
      object_id: "root-1",
      object_kind: "source_evidence",
      content_preview: TEXT,
      extra_fragments: [{ text: "Oscar is playful." }],
      source_time: { kind: "known", at: "2023-05-08T13:56:00.000Z" },
      target: {
        kind: "source_evidence",
        workspace_id: "ws-qa",
        root_kind: "source_record",
        root_id: "root-1",
        source_version: "v1",
        content_digest: DIGEST,
        evidence_object_id: null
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

  it("rejects unknown span ids and still follow-ups a valid contract", async () => {
    const followup = vi.fn(async (taskEvidence) => ({
      ...sourceRecall(),
      task_delivery_receipt: { scope_status: "open" },
      taskEvidence
    }));
    const result = await runGroundedTaskEvidenceRecall({
      question: "Who owns Oscar?",
      initialRecall: sourceRecall(),
      chat: async () => JSON.stringify({
        contract: { task_kind: "open_qa" },
        mentions: [{ observation_id: "obs-1", span_id: "missing-span", verbatim_text: "nope" }],
        equality_edges: [],
        difference_edges: []
      }),
      runFollowupRecall: followup
    });
    expect(result.groundingStats.rejectedMentions).toBe(1);
    expect(result.groundingStats.admittedMentions).toBe(0);
    expect(followup).toHaveBeenCalledTimes(1);
  });

  it("admits a mention bound to an issued host span", async () => {
    const followup = vi.fn(async () => ({ grounded: true }));
    const result = await runGroundedTaskEvidenceRecall({
      question: "Who owns Oscar?",
      questionDate: "2023-08-10T00:00:00.000Z",
      initialRecall: sourceRecall(),
      chat: async (_system, user) => {
        expect(user).toContain(TEXT);
        expect(user).toContain("Oscar is playful.");
        expect(_system).toContain("Return one JSON object only.");
        return JSON.stringify({
          contract: { task_kind: "open_qa" },
          mentions: [{
            observation_id: "obs-oscar",
            span_id: "S1",
            polarity: "affirmed",
            realization: "realized"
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
    expect(followup).toHaveBeenCalledTimes(1);
    expect(result.finalRecall).toEqual({ grounded: true });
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
      qaChat: async (system, user) => {
        chat();
        return system.includes("strict grader") ? "no" : "answer";
      },
      workspace: workspace as never
    });
    expect(chat).toHaveBeenCalledTimes(2);
    expect(workspace.recall).not.toHaveBeenCalled();
  });
});
