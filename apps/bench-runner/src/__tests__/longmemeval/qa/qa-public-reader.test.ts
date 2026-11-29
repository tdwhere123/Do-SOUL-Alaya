import { describe, expect, it } from "vitest";
import {
  ANSWER_SYSTEM_UNIVERSAL,
  buildAnswerPrompt,
  buildJudgePrompt,
  extractReaderFinalAnswer,
  scoreQaQuestion
} from "../../../runs/qa/qa-harness.js";
import {
  buildQaAnswerContextReceipt,
  formatPublicRecallContext,
  publicRecallReaderExtras,
  readPublicCalculationDisclosure
} from "../../../runs/qa/qa-answer-context.js";
import type { QaChatFn } from "../../../runs/qa/qa-chat.js";

function fakeChat(replies: readonly string[]): {
  chat: QaChatFn;
  calls: { system: string; user: string }[];
} {
  const calls: { system: string; user: string }[] = [];
  let i = 0;
  const chat: QaChatFn = async (system, user) => {
    calls.push({ system, user });
    return replies[i++] ?? "";
  };
  return { chat, calls };
}

const PASSAGES = [
  {
    objectId: "src-1",
    objectKind: "source_evidence" as const,
    content: "Caroline went yesterday.",
    eventDate: "2023-05-08T13:56:00.000Z",
    sourceRank: 1,
    source_disclosure: [
      1,
      "original_body",
      "checked_record",
      null,
      "2023-08-10T00:00:00.000Z",
      { kind: "known", at: "2023-05-08T13:56:00.000Z" },
      { kind: "open", from: "2023-05-08T13:56:00.000Z" },
      "within_interval",
      { kind: "source_only", qualification: "not_current_proof" }
    ]
  },
  {
    objectId: "src-2",
    objectKind: "memory_entry" as const,
    content: "Caroline packed a blue suitcase.",
    sourceRank: 2
  }
] as const;

describe("label-blind reader prompt", () => {
  it("builds an identical reader prompt for every questionType and abstention label", () => {
    const base = {
      questionDate: "2023/08/10",
      context: "[Memory 1 | rank=1]\nCaroline went yesterday.",
      question: "When did Caroline go?"
    };
    const prompts = [
      buildAnswerPrompt(base),
      buildAnswerPrompt(base),
      buildAnswerPrompt(base)
    ];
    for (const prompt of prompts) {
      expect(prompt.system).toBe(ANSWER_SYSTEM_UNIVERSAL);
      expect(prompt.user).toBe(prompts[0]!.user);
    }
  });

  it("does not change the frozen reader when scoring different evaluation labels", async () => {
    const labels = [
      { questionType: "temporal-reasoning", isAbstention: false },
      { questionType: "single-session-preference", isAbstention: false },
      { questionType: "multi-session", isAbstention: true },
      { questionType: "knowledge-update", isAbstention: false }
    ] as const;
    const systems: string[] = [];
    const users: string[] = [];
    for (const label of labels) {
      const { chat, calls } = fakeChat(["answer", "yes"]);
      await scoreQaQuestion(
        {
          questionId: "q",
          questionType: label.questionType,
          isAbstention: label.isAbstention,
          question: "When did Caroline go?",
          questionDate: "2023/08/10",
          goldAnswer: "7 May 2023",
          delivered: PASSAGES
        },
        chat
      );
      systems.push(calls[0]!.system);
      users.push(calls[0]!.user);
    }
    expect(new Set(systems)).toEqual(new Set([ANSWER_SYSTEM_UNIVERSAL]));
    expect(new Set(users).size).toBe(1);
    expect(users[0]).toContain("Caroline went yesterday.");
    expect(users[0]).toContain("Caroline packed a blue suitcase.");
  });
});

describe("public recall passages reach the reader intact", () => {
  it("keeps issued passages and optional calculation/scope residuals without truncation", () => {
    const calculation = readPublicCalculationDisclosure({
      scope_status: "exhausted_under_contract",
      semantic_status: "partial_with_bounds",
      has_informative_bound: true,
      observed_count_bounds: { min: 1, max: 2, bound_status: "exact_chromatic" },
      task_answer_bounds: { min: 1, max: "unbounded", singleton_answer: "7 May 2023" },
      dropped_or_stale_observation_ids: ["obs-stale"],
      unopened_directory_labels: ["dir-a"],
      recoverable_observation_ids: ["obs-keep"]
    });
    expect(calculation).toMatchObject({
      scope_status: "exhausted_under_contract",
      semantic_status: "partial_with_bounds",
      unresolved: {
        dropped_or_stale_observation_ids: ["obs-stale"],
        unopened_directory_labels: ["dir-a"],
        recoverable_observation_ids: ["obs-keep"]
      }
    });
    const formatted = formatPublicRecallContext(PASSAGES, {
      memberIndex: [{ label: "R02", date: "2023-05-09", line: "packed a suitcase" }],
      calculation
    });
    expect(formatted.clipped).toBe(false);
    expect(formatted.context).toContain("Caroline went yesterday.");
    expect(formatted.context).toContain("Caroline packed a blue suitcase.");
    expect(formatted.context).toContain("[R02 | recorded=2023-05-09] packed a suitcase");
    expect(formatted.context).toContain("scope_status=exhausted_under_contract");
    expect(formatted.context).toContain("semantic_status=partial_with_bounds");
    expect(formatted.context).toContain("task_answer_bounds.singleton_answer=7 May 2023");
    expect(formatted.context).toContain("unresolved.dropped_or_stale_observation_ids=[\"obs-stale\"]");
  });

  it("extracts top-level public task_delivery_receipt and evidence_synthesis from MCP responses", () => {
    const extras = publicRecallReaderExtras({
      member_index: [{ label: "R03", date: "2026-09-14", line: "Voucher batch date is 2026-09-14" }],
      task_delivery_receipt: {
        scope_status: "open",
        semantic_status: "partial_with_bounds",
        execution_status: "budget_exhausted",
        execution_stop_reason: "budget_exhausted",
        conditional_on_extraction: false,
        has_informative_bound: true,
        observed_count_bounds: { min: 2, max: 2, bound_status: "exact_chromatic", feasible_counts: [2] },
        task_answer_bounds: { min: 2, max: "unbounded" },
        evidence_synthesis: { extensive_sums: [{ unit: "EUR", total: 200, lower_bound: 200, upper_bound: 200 }] },
        unresolved_residuals: [{ kind: "missing_time_anchor", observation_id: "obs-1" }]
      }
    });
    const formatted = formatPublicRecallContext(PASSAGES, extras);
    expect(formatted.context).toContain("scope_status=open");
    expect(formatted.context).toContain("execution_stop_reason=budget_exhausted");
    expect(formatted.context).toContain("evidence_synthesis.extensive_sums:");
    expect(formatted.context).toContain("- EUR: total=200 bounds=[200, 200]");
    expect(formatted.context).toContain("unresolved.operand_gaps=[{\"kind\":\"missing_time_anchor\",\"observation_id\":\"obs-1\"}]");
  });

  it("does not invent a calculation block when none is attached", () => {
    const receipt = buildQaAnswerContextReceipt(PASSAGES);
    expect(receipt.context).toContain("Caroline went yesterday.");
    expect(receipt.context).not.toContain("[Public calculation]");
  });

  it("does not substitute recorded_at when source_time or disclosure is unknown", () => {
    const formatted = formatPublicRecallContext([
      {
        objectId: "unknown-source-time",
        content: "unknown via source_time",
        source_time: { kind: "unknown", reason: "not_recorded" },
        recorded_at: "2023-08-10T00:00:00.000Z",
        sourceRank: 1
      },
      {
        objectId: "unknown-disclosure",
        content: "unknown via disclosure",
        source_disclosure: [
          1,
          "original_body",
          "checked_record",
          null,
          "2023-08-10T00:00:00.000Z",
          { kind: "unknown", reason: "not_recorded" },
          { kind: "unknown", reason: "not_recorded" },
          "unknown",
          { kind: "source_only", qualification: "not_current_proof" }
        ],
        recorded_at: "2023-08-10T00:00:00.000Z",
        sourceRank: 2
      },
      {
        objectId: "recorded-at-only",
        content: "known via recorded_at",
        recorded_at: "2023-05-01T08:00:00.000Z",
        sourceRank: 3
      }
    ]);
    expect(formatted.context).toContain("[Memory 1 | rank=1]\nunknown via source_time");
    expect(formatted.context).toContain("[Memory 2 | rank=2]\nunknown via disclosure");
    expect(formatted.context).toContain("[Memory 3 | recorded=2023-05-01T08:00:00.000Z (2023-05-01 Mon) | rank=3]");
    expect(formatted.context).not.toContain("recorded=2023-08-10");
  });
});

describe("post-answer judge still dispatches official rubrics", () => {
  it("uses the abstention explanation rubric only after the answer is frozen", () => {
    const prompt = buildJudgePrompt({
      questionType: "single-session-user",
      isAbstention: true,
      question: "What is the PIN?",
      goldAnswer: "The information provided is not enough.",
      modelAnswer: "I don't know."
    });
    expect(prompt.user).toContain("Explanation: The information provided is not enough.");
    expect(prompt.user).toContain("Model Response: I don't know.");
    expect(prompt.user).not.toContain("Correct Answer:");
  });

  it("uses the preference rubric and per-type temporal/knowledge-update clauses", () => {
    const preference = buildJudgePrompt({
      questionType: "single-session-preference",
      isAbstention: false,
      question: "Recommend a tool.",
      goldAnswer: "The user would prefer Premiere.",
      modelAnswer: "Try Premiere."
    });
    expect(preference.user).toContain("Rubric: The user would prefer Premiere.");
    expect(preference.user).not.toContain("Correct Answer:");

    const temporal = buildJudgePrompt({
      questionType: "temporal-reasoning",
      isAbstention: false,
      question: "How many days ago?",
      goldAnswer: "18 days",
      modelAnswer: "19 days"
    });
    expect(temporal.user).toContain("off-by-one error");
    expect(temporal.user).toContain("Correct Answer: 18 days");

    const update = buildJudgePrompt({
      questionType: "knowledge-update",
      isAbstention: false,
      question: "Where do I live now?",
      goldAnswer: "Seattle",
      modelAnswer: "Seattle, previously Boston"
    });
    expect(update.user).toContain("updated answer is the required one");
    expect(update.user).toContain("Correct Answer: Seattle");
  });
});

describe("structured reader JSON extraction and abstention_guard suppression", () => {
  it("extracts final_answer from structured JSON (answered, abstained, and fenced) and falls back to plain text", async () => {
    const answeredJson = JSON.stringify({
      evidence_ledger: [{ memory: "Memory 1", recorded: "2023-05-08", holder: "Caroline", fact: "packed suitcase" }],
      coreference_and_calculations: "Direct match",
      premise_checks: [{ queried_premise: "suitcase", queried_person: "Caroline", attested_holders: ["Caroline"], status: "supported_for_queried_person" }],
      must_abstain: false,
      final_answer: "  Blue suitcase  "
    });
    const abstainedJson = "```json\n" + JSON.stringify({
      evidence_ledger: [{ memory: "Memory 1", recorded: "2023-05-08", holder: "Caroline", fact: "went yesterday" }],
      coreference_and_calculations: "Asked about Melanie, evidence only attests Caroline",
      premise_checks: [{ queried_premise: "went", queried_person: "Melanie", attested_holders: ["Caroline"], status: "only_other_person" }],
      must_abstain: true,
      final_answer: "The provided memories do not contain this information for Melanie (only Caroline is attested)."
    }) + "\n```";
    expect(extractReaderFinalAnswer(answeredJson)).toBe("Blue suitcase");
    expect(extractReaderFinalAnswer(abstainedJson)).toBe(
      "The provided memories do not contain this information for Melanie (only Caroline is attested)."
    );
    expect(extractReaderFinalAnswer("Plain text Paris")).toBe("Plain text Paris");
    expect(extractReaderFinalAnswer(JSON.stringify({ final_answer: "   " }))).toBe(JSON.stringify({ final_answer: "   " }));

    const { chat } = fakeChat([abstainedJson, "yes"]);
    const verdict = await scoreQaQuestion(
      {
        questionId: "q-abs",
        questionType: "single-session-user",
        isAbstention: true,
        question: "Where did Melanie go?",
        questionDate: "2023/08/10",
        goldAnswer: "Only Caroline went.",
        delivered: PASSAGES
      },
      chat
    );
    expect(verdict.modelAnswer).toBe(
      "The provided memories do not contain this information for Melanie (only Caroline is attested)."
    );
    expect(verdict.correct).toBe(true);
  });

  it("never emits evidence_synthesis.abstention_guard in [Public calculation]", () => {
    const receipt = buildQaAnswerContextReceipt(PASSAGES, {
      calculation: {
        scope_status: "open",
        semantic_status: "partial_with_bounds",
        evidence_synthesis: {
          confirmed_component_count: 1,
          candidate_unknown_component_count: 0,
          abstention_guard: "grounded_evidence_present"
        }
      }
    });
    expect(receipt.context).toContain("evidence_synthesis.confirmed_component_count=1");
    expect(receipt.context).not.toContain("abstention_guard");
    expect(receipt.context).not.toContain("grounded_evidence_present");

    const onlyGuard = buildQaAnswerContextReceipt(PASSAGES, {
      calculation: {
        scope_status: "open",
        evidence_synthesis: {
          abstention_guard: "grounded_evidence_present"
        }
      }
    });
    expect(onlyGuard.context).not.toContain("abstention_guard");
    expect(onlyGuard.context).not.toContain("grounded_evidence_present");
  });
});
