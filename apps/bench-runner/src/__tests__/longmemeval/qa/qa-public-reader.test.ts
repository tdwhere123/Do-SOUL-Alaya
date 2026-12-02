import { describe, expect, it, vi } from "vitest";
import {
  ANSWER_SYSTEM_UNIVERSAL,
  buildAnswerPrompt,
  buildJudgePrompt,
  extractReaderFinalAnswer,
  scoreQaQuestion
} from "../../../runs/qa/qa-harness.js";
import {
  buildQaAnswerContextReceipt,
  formatPassageHeaderParts,
  formatPublicRecallContext,
  parseUtcCalendarDayMs,
  publicRecallReaderExtras,
  readPublicCalculationDisclosure,
  selectReaderCalculationDisclosure
} from "../../../runs/qa/qa-answer-context.js";
import { buildDistilledQaAnswerContext, buildBridgeEntityHint, convergeQaCandidates, extractVerbatimTurnSlice, parseMapBatchHits } from "../../../runs/qa/qa-chunked-reader.js";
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
      relevant_memories: ["M1 (2023-05-08, holder=Caroline): packed suitcase"],
      reasoning_and_calculations: "Direct match",
      premise_checks: [{ queried_premise: "suitcase", queried_person: "Caroline", attested_holders: ["Caroline"], status: "supported_for_queried_person" }],
      must_abstain: false,
      final_answer: "  Blue suitcase  "
    });
    const abstainedJson = "```json\n" + JSON.stringify({
      reasoning: "Asked about Melanie, evidence only attests Caroline",
      must_abstain: true,
      final_answer: "The provided memories do not contain this information for Melanie (only Caroline is attested)."
    }) + "\n```";
    const hedgedAbstainedJson = JSON.stringify({
      reasoning: "Not enough details",
      must_abstain: true,
      final_answer: "Memories lack specific details to answer who attended."
    });
    const emptyAbstainedJson = JSON.stringify({
      reasoning: "Only Caroline is attested",
      must_abstain: true,
      final_answer: ""
    });
    const spanishAbstainedJson = JSON.stringify({
      reasoning: "Solo hay datos de Caroline",
      must_abstain: true,
      final_answer: "Las memorias proporcionadas no contienen informacion suficiente."
    });
    const nonAsciiAbstainedJson = JSON.stringify({
      reasoning: "Only Caroline is attested",
      must_abstain: true,
      final_answer: "提供的记忆中没有关于Melanie的信息。"
    });
    expect(extractReaderFinalAnswer(answeredJson)).toBe("Blue suitcase");
    expect(extractReaderFinalAnswer(abstainedJson)).toBe(
      "The provided memories do not contain this information for Melanie (only Caroline is attested)."
    );
    expect(extractReaderFinalAnswer(hedgedAbstainedJson)).toBe(
      "Memories lack specific details to answer who attended."
    );
    expect(extractReaderFinalAnswer(spanishAbstainedJson)).toBe(
      "Las memorias proporcionadas no contienen informacion suficiente."
    );
    expect(extractReaderFinalAnswer(nonAsciiAbstainedJson)).toBe("提供的记忆中没有关于Melanie的信息。");
    expect(extractReaderFinalAnswer("Plain text Paris")).toBe("Plain text Paris");
    expect(extractReaderFinalAnswer(JSON.stringify({ final_answer: "   " }))).toBe(JSON.stringify({ final_answer: "   " }));
    expect(extractReaderFinalAnswer(JSON.stringify({ answer: "Fallback answer" }))).toBe("Fallback answer");

    const { chat } = fakeChat([emptyAbstainedJson, "yes"]);
    const disclosedEvents: boolean[] = [];
    const verdict = await scoreQaQuestion(
      {
        questionId: "q-abs",
        questionType: "single-session-user",
        isAbstention: true,
        question: "Where did Melanie go?",
        questionDate: "2023/08/10",
        goldAnswer: "Only Caroline went.",
        delivered: PASSAGES,
        calculation: { scope_status: "open", semantic_status: "partial_with_bounds", evidence_synthesis: { confirmed_component_count: 1 } },
        onReaderAnswered: ({ calculationDisclosed }) => disclosedEvents.push(calculationDisclosed)
      },
      chat
    );
    expect(verdict.modelAnswer).toBe(
      "The provided memories do not contain enough information to answer this question."
    );
    expect(verdict.calculationDisclosed).toBe(true);
    expect(disclosedEvents).toEqual([true]);
    expect(verdict.correct).toBe(true);

    // must_abstain=true falls back cleanly when final_answer is empty or leaks internal JSON
    expect(extractReaderFinalAnswer(JSON.stringify({
      reasoning: "Caroline adopted, Melanie did not.",
      must_abstain: true,
      final_answer: ""
    }), "What did Melanie adopt?")).toBe("The provided memories do not contain enough information to answer this question.");
    expect(extractReaderFinalAnswer(JSON.stringify({
      must_abstain: true,
      final_answer: '{"must_abstain":true,"final_answer":"leak"}'
    }), "What did Melanie adopt?")).toBe(
      "The provided memories do not contain enough information to answer this question."
    );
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
  it("formats delta_days headers, resolves dialogue speaker names, and enforces maxChars", () => {
    expect(parseUtcCalendarDayMs("2023-06-01T15:00:00.000Z")).toBe(Date.UTC(2023, 5, 1));
    expect(parseUtcCalendarDayMs("2023/06/01 (Thu) 09:00")).toBe(Date.UTC(2023, 5, 1));
    expect(parseUtcCalendarDayMs("2023-02-30")).toBeUndefined();
    const parts = formatPassageHeaderParts(
      {
        objectId: "dlg-1",
        content: "User: Alice: Let's meet at noon.",
        eventDate: "2023-05-25T10:00:00.000Z",
        sessionId: "sess-dlg",
        speaker: "user",
        sourceRank: 4
      },
      1,
      parseUtcCalendarDayMs("2023-06-01")
    );
    expect(parts).toEqual([
      "Memory 1",
      "recorded=2023-05-25T10:00:00.000Z (2023-05-25 Thu)",
      "delta_days=7d_before_current",
      "session=sess-dlg",
      "speaker=Alice",
      "rank=4"
    ]);

    const futureParts = formatPassageHeaderParts(
      { objectId: "fut-1", content: "Upcoming event", eventDate: "2023-06-04T00:00:00.000Z" },
      2,
      parseUtcCalendarDayMs("2023-06-01"),
      "B2"
    );
    expect(futureParts).toContain("B2");
    expect(futureParts).toContain("delta_days=3d_after_current");

    const capped = buildQaAnswerContextReceipt(
      [
        { objectId: "c1", content: "A".repeat(400), eventDate: "2023-05-25T10:00:00.000Z" },
        { objectId: "c2", content: "B".repeat(400), eventDate: "2023-05-26T10:00:00.000Z" }
      ],
      { questionDate: "2023-06-01", maxChars: 500 }
    );
    expect(capped.context.length).toBeLessThanOrEqual(500);
    expect(capped.clipped).toBe(true);
    expect(capped.calculationDisclosed).toBe(false);
    expect(capped.context).toContain("delta_days=7d_before_current");
    expect(capped.exposures).toHaveLength(2);
    expect(capped.exposures[1]!.includedContentChars).toBe(0);

    const clippedCalc = buildQaAnswerContextReceipt(PASSAGES, {
      calculation: { scope_status: "open", semantic_status: "partial_with_bounds", evidence_synthesis: { confirmed_component_count: 1 } },
      maxChars: 12
    });
    expect(clippedCalc.calculationDisclosed).toBe(false);
  });
});

describe("chunked map-reduce reader", () => {
  it("parses batch-local B1..Bm hits with explicit states and rejects out-of-batch handles", () => {
    expect(parseMapBatchHits('{"hits":[]}', 12)).toEqual({ status: "valid_empty", localIndices: [] });
    expect(
      parseMapBatchHits(
        '```json\n{"hits":[{"handle":"B1","quote":"q1","reason":"r1"},{"handle":"b12","quote":"q12","reason":"r12"},{"handle":"B13","quote":"bad","reason":"oob"}]}\n```',
        12
      )
    ).toEqual({
      status: "valid_hits",
      localIndices: [0, 11],
      acceptedHits: [
        { localIdx: 0, quote: "q1" },
        { localIdx: 11, quote: "q12" }
      ]
    });
    expect(parseMapBatchHits('{"hits":[{"handle":"B13"},{"handle":"B0"},{"handle":"Memory 1"}]}', 12)).toEqual({
      status: "invalid_output",
      localIndices: []
    });
    expect(parseMapBatchHits("not json", 12)).toEqual({ status: "invalid_output", localIndices: [] });
    expect(parseMapBatchHits('{"memory_nums":[1,12,13]}', 12)).toEqual({
      status: "valid_hits",
      localIndices: [0, 11]
    });
  });

  it("verifies Map quotes against batch passages, snaps off-by-one handles, and isolates out-of-batch hallucinations", () => {
    const chunkContents = [
      "User: I attended a local workshop in March.",
      "User: My camera lens arrived in April.",
      "User: I visited the botanical conservatory yesterday."
    ];
    // Exact quote in B1 keeps idx 0
    expect(
      parseMapBatchHits(
        JSON.stringify({ hits: [{ handle: "B1", quote: "attended a local workshop in March", reason: "match" }] }),
        3,
        chunkContents
      )
    ).toEqual({
      status: "valid_hits",
      localIndices: [0],
      acceptedHits: [{
        localIdx: 0,
        quote: "attended a local workshop in March",
        seg: "User: I attended a local workshop in March.",
        slice: "User: I attended a local workshop in March."
      }]
    });
    // Off-by-one handle B2 whose quote actually lives in B3 snaps to idx 2
    expect(
      parseMapBatchHits(
        JSON.stringify({ hits: [{ handle: "B2", quote: "visited the botanical conservatory yesterday", reason: "off-by-one" }] }),
        3,
        chunkContents
      )
    ).toEqual({
      status: "valid_hits",
      localIndices: [2],
      acceptedHits: [{
        localIdx: 2,
        quote: "visited the botanical conservatory yesterday",
        seg: "User: I visited the botanical conservatory yesterday.",
        slice: "User: I visited the botanical conservatory yesterday."
      }]
    });
    // Out-of-batch hallucinated quote with valid B<k> handle becomes valid_empty (no B1..B2 fallback pollution)
    expect(
      parseMapBatchHits(
        JSON.stringify({ hits: [{ handle: "B1", quote: "completely fabricated sentence outside this batch", reason: "hallucinated" }] }),
        3,
        chunkContents
      )
    ).toEqual({ status: "valid_empty", localIndices: [] });
    // Invalid handle or malformed JSON remains invalid_output
    expect(
      parseMapBatchHits(
        JSON.stringify({ hits: [{ handle: "Memory 1", quote: "attended a local workshop in March", reason: "bad handle" }] }),
        3,
        chunkContents
      )
    ).toEqual({ status: "invalid_output", localIndices: [] });
    expect(parseMapBatchHits("{bad json", 3, chunkContents)).toEqual({ status: "invalid_output", localIndices: [] });
  });

  it("extracts token-only bridge entity hints from top 8 candidates without sentences", () => {
    const hint = buildBridgeEntityHint(
      [
        { objectId: "1", content: "User: We met at Oakwood Clinic about IEEE review." },
        { objectId: "2", content: "Assistant: Check UNESCO dates with Dr. Patel." },
        { objectId: "3", content: "User: Also visited Harbor Park and Oakwood Clinic." },
        { objectId: "4", content: "User: Spoken with Acme Labs on Tuesday." },
        { objectId: "5", content: "User: Fifth candidate placeholder." },
        { objectId: "6", content: "User: Sixth candidate placeholder." },
        { objectId: "7", content: "User: Seventh candidate placeholder." },
        { objectId: "8", content: "User: Eighth candidate had NASA briefing." },
        { objectId: "9", content: "User: Ignored ninth candidate NinthEntity." }
      ],
      "When is the UNESCO deadline?"
    );
    expect(hint).toContain("Oakwood Clinic");
    expect(hint).toContain("IEEE");
    expect(hint).toContain("Harbor Park");
    expect(hint).toContain("NASA");
    expect(hint).not.toContain("User");
    expect(hint).not.toContain("Assistant");
    expect(hint).not.toContain("UNESCO");
    expect(hint).not.toContain("NinthEntity");
    expect(hint.length).toBeLessThanOrEqual(320);
    expect(buildBridgeEntityHint([{ objectId: "1", content: "user: only lowercase words here." }], "anything?")).toBe("");
  });

  it("bypasses chunked Map calls for small passage lists (<=16 passages and <=12000 chars)", async () => {
    const smallPassages = Array.from({ length: 16 }, (_, idx) => ({
      objectId: `sm-${idx + 1}`,
      content: `Short passage ${idx + 1}`,
      eventDate: `2023-05-${String(idx + 1).padStart(2, "0")}T10:00:00.000Z`,
      sourceRank: idx + 1
    }));
    const { chat, calls } = fakeChat([
      JSON.stringify({ final_answer: "Short passage 1" }),
      "yes"
    ]);
    const verdict = await scoreQaQuestion(
      {
        questionId: "small-pack",
        questionType: "single-session-user",
        isAbstention: false,
        question: "What happened first?",
        questionDate: "2023-06-01",
        goldAnswer: "Short passage 1",
        delivered: smallPassages
      },
      chat
    );
    expect(calls).toHaveLength(2);
    expect(calls[0]!.system).toBe(ANSWER_SYSTEM_UNIVERSAL);
    expect(calls[0]!.user).not.toContain("[Candidate Evidence Map]");
    expect(verdict.correct).toBe(true);
    expect(verdict.contextExposure).toHaveLength(16);
  });

  it("uses B1..Bm batch handles, unnumbered Bridge context, >64 passage retention, and exact distilled exposures", async () => {
    const largePassages = Array.from({ length: 68 }, (_, idx) => {
      const num = idx + 1;
      if (num === 2) {
        return {
          objectId: "lg-2",
          content: "User bought watercolor brushes in May.",
          eventDate: "2023-05-08T10:00:00.000Z",
          speaker: "user",
          sourceRank: 2
        };
      }
      if (num === 23) {
        return {
          objectId: "lg-23",
          content: "User started oil painting in January.",
          eventDate: "2023-01-10T10:00:00.000Z",
          speaker: "user",
          sourceRank: 23
        };
      }
      return {
        objectId: `lg-${num}`,
        content: `Painting log entry ${num}`,
        eventDate: `2023-03-${String((num % 28) + 1).padStart(2, "0")}T10:00:00.000Z`,
        sourceRank: num
      };
    });

    const calls: { system: string; user: string }[] = [];
    const chat: QaChatFn = async (system, user) => {
      calls.push({ system, user });
      if (system === ANSWER_SYSTEM_UNIVERSAL) {
        return JSON.stringify({ final_answer: "Oil painting in January, watercolor brushes in May." });
      }
      if (user.includes("Memory batch:")) {
        const hits: { handle: string; quote: string; reason: string }[] = [];
        for (const match of user.matchAll(/\[(B\d+)\s*\|[^\]]*\]\n([^\n]+)/gu)) {
          hits.push({ handle: match[1]!, quote: match[2]!, reason: "synthetic note never leaked" });
        }
        return JSON.stringify({ hits });
      }
      return "yes";
    };

    const verdict = await scoreQaQuestion(
      {
        questionId: "large-pack",
        questionType: "multi-session",
        isAbstention: false,
        question: "What painting activities did I do?",
        questionDate: "2023-06-01",
        goldAnswer: "Oil painting and watercolor brushes",
        delivered: largePassages,
        memberIndex: [{ label: "R14", date: "2023-01-10", line: "Synthetic index line" }]
      },
      chat
    );

    const mapCalls = calls.filter((c) => c.user.includes("Memory batch:"));
    const reduceCalls = calls.filter((c) => c.system === ANSWER_SYSTEM_UNIVERSAL);
    expect(mapCalls).toHaveLength(6);
    for (const mapCall of mapCalls) {
      const bridgeSection = mapCall.user.split("Memory batch:")[0]!;
      expect(bridgeSection).toContain("Related entity names in top memories: May");
      expect(bridgeSection).not.toContain("Bridge context");
      expect(bridgeSection).not.toContain("User bought watercolor brushes in May.");
      expect(bridgeSection).not.toMatch(/\[Memory \d+|\[B\d+/u);
      expect(mapCall.user).not.toContain("[Member Index]");
      expect(mapCall.user).toContain("[B1 |");
      expect(mapCall.user).not.toContain("[Memory 1 |");
    }
    expect(reduceCalls).toHaveLength(1);
    expect(calls).toHaveLength(8);

    const reduceUser = reduceCalls[0]!.user;
    expect(reduceUser).not.toContain("synthetic witness quote");
    expect(reduceUser).not.toContain("synthetic note never leaked");
    expect(reduceUser).toContain("[Member Index]");
    expect(reduceUser).toContain("Synthetic index line");
    expect(reduceUser).toContain("User started oil painting in January.");
    expect(reduceUser).toContain("User bought watercolor brushes in May.");
    expect(reduceUser).toContain("delta_days=142d_before_current");
    expect(reduceUser).toContain("delta_days=24d_before_current");
    expect(verdict.contextExposure).toHaveLength(68);
    expect(verdict.contextExposure[0]!.objectId).toBe("lg-23");
    expect(verdict.contextExposure[verdict.contextExposure.length - 1]!.objectId).toBe("lg-2");
    expect(verdict.correct).toBe(true);
  });

  it("preserves full context on <=64 passages and <=42000 chars without invoking Map, and runs Map when >64 passages", async () => {
    const mediumPassages = Array.from({ length: 20 }, (_, idx) => ({
      objectId: `fb-${idx + 1}`,
      content: `Fallback passage ${idx + 1}`,
      eventDate: `2023-05-${String((idx % 20) + 1).padStart(2, "0")}T10:00:00.000Z`,
      sourceRank: idx + 1
    }));
    const mediumChat = fakeChat([]);
    const mediumResult = await buildDistilledQaAnswerContext({
      delivered: mediumPassages,
      question: "Anything?",
      questionDate: "2023-06-01",
      chat: mediumChat.chat
    });
    expect(mediumChat.calls).toHaveLength(0);
    expect(mediumResult.exposures).toHaveLength(20);

    const largePassages = Array.from({ length: 66 }, (_, idx) => ({
      objectId: `fb-${idx + 1}`,
      content: `Fallback passage ${idx + 1}`,
      eventDate: new Date(Date.UTC(2023, 3, 1 + idx, 10, 0, 0)).toISOString(),
      sourceRank: idx + 1
    }));
    const fullReceipt = buildQaAnswerContextReceipt(largePassages);

    const emptyHitsChat = fakeChat(Array.from({ length: 6 }, () => JSON.stringify({ hits: [] })));
    const emptyResult = await buildDistilledQaAnswerContext({
      delivered: largePassages,
      question: "Anything?",
      questionDate: "2023-06-01",
      chat: emptyHitsChat.chat
    });
    expect(emptyHitsChat.calls).toHaveLength(6);
    expect(emptyResult.context).toBe(fullReceipt.context);
    expect(emptyResult.exposures).toHaveLength(66);

    const malformedChat = fakeChat(["not json at all", "{broken", "{broken", "{broken", "{broken", "{broken"]);
    const malformedResult = await buildDistilledQaAnswerContext({
      delivered: largePassages,
      question: "Anything?",
      questionDate: "2023-06-01",
      chat: malformedChat.chat
    });
    expect(malformedChat.calls).toHaveLength(6);
    expect(malformedResult.exposures.slice(0, 6).map((e) => e.objectId)).toEqual(["fb-1", "fb-2", "fb-3", "fb-4", "fb-13", "fb-14"]);
    expect(malformedResult.context).toContain("Fallback passage 13");
    expect(malformedResult.context).toContain("Fallback passage 14");
    expect(malformedResult.clipped).toBe(false);
  });

  it("pins verbatim Map excerpts without crossing User/Assistant turn boundaries and tags deterministic segment speakers", async () => {
    const longPrefix = "Earlier context ".repeat(14); // 224 chars before matched clause
    const longSuffix = " trailing reflection ".repeat(10); // 210 chars after matched clause
    const passages = Array.from({ length: 66 }, (_, idx) => {
      if (idx === 5) {
        return {
          objectId: "dlg-named",
          content:
            `User: Maya: ${longPrefix}I just finished a 416-page novel, but before that, I read another paperback.${longSuffix}\n` +
            "Assistant: That sounds like a great reading streak! Have you considered journaling your notes?",
          eventDate: "2023-05-10T10:00:00.000Z",
          speaker: "user",
          sourceRank: 6
        };
      }
      if (idx === 14) {
        return {
          objectId: "dlg-asst",
          content:
            "User: Tell me a brief tip for evening focus.\n" +
            "Assistant: Dim warm lights thirty minutes before reading and keep a single notebook nearby.",
          eventDate: "2023-05-12T10:00:00.000Z",
          speaker: "user",
          sourceRank: 15
        };
      }
      return {
        objectId: `pad-${idx + 1}`,
        content: `Unrelated log entry ${idx + 1}`,
        eventDate: `2023-05-${String((idx % 20) + 1).padStart(2, "0")}T10:00:00.000Z`,
        sourceRank: idx + 1
      };
    });

    const calls: { system: string; user: string }[] = [];
    const chat: QaChatFn = async (system, user) => {
      calls.push({ system, user });
      if (user.includes("Memory batch:")) {
        const hits: { handle: string; quote: string; reason: string }[] = [];
        for (const match of user.matchAll(/\[(B\d+)\s*\|[^\]]*\]\n([^\n]+(?:\nAssistant:[^\n]+)?)/gu)) {
          if (match[2]!.includes("416-page novel")) {
            hits.push({ handle: match[1]!, quote: "I read another paperback", reason: "book count" });
          } else if (match[2]!.includes("Dim warm lights")) {
            hits.push({ handle: match[1]!, quote: "Dim warm lights thirty minutes before reading", reason: "tip" });
          }
        }
        return JSON.stringify({ hits });
      }
      return "yes";
    };

    const distilled = await buildDistilledQaAnswerContext({
      delivered: passages,
      extras: { calculation: { scope_status: "open" } },
      question: "What did Maya read?",
      questionDate: "2023-06-01",
      chat
    });

    const mapCalls = calls.filter((c) => c.user.includes("Memory batch:"));
    expect(mapCalls).toHaveLength(6);
    expect(mapCalls[0]!.system).toContain('{"hits":[{"handle":"B<k>","quote":string,"reason":string}]}');

    const pinnedIdx = distilled.context.indexOf("[Pinned Verbatim Excerpts]");
    const calcIdx = distilled.context.indexOf("[Public calculation]");
    const mem1Idx = distilled.context.indexOf("\n[Memory 1 |");
    expect(calcIdx).toBeGreaterThanOrEqual(0);
    expect(mem1Idx).toBeGreaterThan(calcIdx);
    expect(pinnedIdx).toBeGreaterThan(mem1Idx);

    const pinnedBlock = distilled.context.slice(pinnedIdx);
    expect(pinnedBlock).toContain("speaker=Maya]: \"...");
    expect(pinnedBlock).toContain("Earlier context");
    expect(pinnedBlock).toContain("I just finished a 416-page novel, but before that, I read another paperback.");
    expect(pinnedBlock).not.toContain("great reading streak");
    expect(pinnedBlock).toContain('speaker=Assistant]: "Assistant: Dim warm lights thirty minutes before reading and keep a single notebook nearby."');
    expect(pinnedBlock).not.toContain("Tell me a brief tip");
  });

  it("pins primary non-Assistant turn slices (<= 260 chars) for anchor and +-1 neighbor passages without direct mapHits", async () => {
    const longAnchorBody = "Detailed context about weekend travel plans and camping equipment ".repeat(6);
    const passages = Array.from({ length: 66 }, (_, idx) => {
      if (idx === 0) {
        return {
          objectId: "anchor-long",
          content: `Assistant: Welcome back!\nUser: Elena: ${longAnchorBody}`,
          eventDate: "2023-05-01T10:00:00.000Z",
          speaker: "user",
          sourceRank: 1
        };
      }
      if (idx === 1) {
        return {
          objectId: "anchor-asst-only",
          content: "Assistant: Here is a brief summary of your previous notes.",
          eventDate: "2023-05-02T10:00:00.000Z",
          speaker: "assistant",
          sourceRank: 2
        };
      }
      if (idx === 10) {
        return {
          objectId: "sess-prompt",
          sessionId: "sess-summer:r1",
          content: "User: Sam: Any fun plans for the summer?",
          eventDate: "2023-05-10T10:00:00.000Z",
          speaker: "user",
          sourceRank: 11
        };
      }
      if (idx === 11) {
        return {
          objectId: "sess-neighbor-reply",
          sessionId: "sess-summer:r2",
          content: "User: Maya: Yes! I am heading to Oregon for a ten-day coastal camping trip.",
          eventDate: "2023-05-10T10:05:00.000Z",
          speaker: "user",
          sourceRank: 12
        };
      }
      return {
        objectId: `filler-${idx + 1}`,
        content: `Neutral log entry ${idx + 1}`,
        eventDate: `2023-05-${String((idx % 20) + 1).padStart(2, "0")}T10:00:00.000Z`,
        sourceRank: idx + 1
      };
    });

    const chat: QaChatFn = async (_system, user) => {
      if (user.includes("Memory batch:")) {
        const hits: { handle: string; quote: string; reason: string }[] = [];
        for (const match of user.matchAll(/\[(B\d+)\s*\|[^\]]*\]\n([^\n]+)/gu)) {
          if (match[2]!.includes("Any fun plans for the summer?")) {
            hits.push({ handle: match[1]!, quote: "Any fun plans for the summer?", reason: "summer query" });
          }
        }
        return JSON.stringify({ hits });
      }
      return "yes";
    };

    const distilled = await buildDistilledQaAnswerContext({
      delivered: passages,
      question: "What are the summer plans?",
      questionDate: "2023-06-01",
      chat
    });

    const pinnedIdx = distilled.context.indexOf("[Pinned Verbatim Excerpts]");
    const mem1Idx = distilled.context.indexOf("[Memory 1 |");
    expect(mem1Idx).toBeGreaterThanOrEqual(0);
    expect(pinnedIdx).toBeGreaterThan(mem1Idx);

    const pinnedLines = distilled.context
      .slice(pinnedIdx)
      .split("\n")
      .filter((line) => line.startsWith("- [Memory "));
    // 4 anchors (indices 0..3) + sess-prompt (idx 10) + +-1 neighbor sess-neighbor-reply (idx 11) = 6 memories
    expect(pinnedLines).toHaveLength(6);
    expect(pinnedLines[0]).toContain("Memory 1");
    expect(pinnedLines[0]).toContain("speaker=Elena]: \"User: Elena: Detailed context");
    const anchorQuote = /\]: "(.+)"$/u.exec(pinnedLines[0]!)?.[1] ?? "";
    expect(anchorQuote.length).toBeGreaterThan(200);
    expect(anchorQuote.length).toBeLessThanOrEqual(260);
    expect(anchorQuote.endsWith("...")).toBe(true);
    expect(pinnedLines[1]).toContain('speaker=Assistant]: "Assistant: Here is a brief summary of your previous notes."');
    expect(pinnedLines[4]).toContain('Memory 5 | recorded=2023-05-10T10:00:00.000Z (2023-05-10 Wed) | delta_days=22d_before_current | speaker=Sam]: "User: Sam: Any fun plans for the summer?"');
    expect(pinnedLines[5]).toContain('Memory 6 | recorded=2023-05-10T10:05:00.000Z (2023-05-10 Wed) | delta_days=22d_before_current | speaker=Maya]: "User: Maya: Yes! I am heading to Oregon for a ten-day coastal camping trip."');
  });

  it("renders identity_quotient, confirmed_components, and relational_join in [Public calculation] while omitting abstention_guard, and extracts CJK bridge entity hints", async () => {
    const receipt = buildQaAnswerContextReceipt(PASSAGES, {
      calculation: {
        scope_status: "open",
        semantic_status: "partial_with_bounds",
        evidence_synthesis: {
          confirmed_component_count: 2,
          candidate_unknown_component_count: 0,
          abstention_guard: "grounded_evidence_present",
          identity_quotient: {
            sort: "holder_item_class",
            observed_count_range: [2, 2],
            witnessed: [{ key: "P:art", observation_ids: ["o1"] }, { key: "Q:tea", observation_ids: ["o2"] }]
          },
          confirmed_components: [{
            component_id: "C1", canonical_key: "venue-deadline", speaker: "Maya",
            effective_iso: "2023-05-08T10:00:00.000Z", bindings: { venue: "neurips", date: "2023-05-17" },
            representative_quote: "NeurIPS submission deadline is May 17."
          }],
          relational_join: {
            joined_bindings: [{ venue: "neurips" }],
            goal_pair_day_delta: 9,
            goal_pair_day_range: [9, 9]
          }
        }
      }
    });
    expect(receipt.context).toContain("evidence_synthesis.identity_quotient: sort=holder_item_class range=[2, 2] witnessed=[P:art, Q:tea]");
    expect(receipt.context).toContain("evidence_synthesis.confirmed_components:");
    expect(receipt.context).toContain('bindings=venue=neurips,date=2023-05-17]: "NeurIPS submission deadline is May 17."');
    expect(receipt.context).toContain('evidence_synthesis.relational_join.joined_bindings=[{"venue":"neurips"}]');
    expect(receipt.context).not.toContain("witnessed_outputs");
    expect(receipt.context).toContain("evidence_synthesis.relational_join.goal_pair_day_delta=9");
    expect(receipt.context).not.toContain("abstention_guard");

    const zhHint = buildBridgeEntityHint(
      [{ objectId: "zh-1", content: "用户昨天在东京大学参加了人工智能研讨会。" }],
      "研讨会在哪里举行？"
    );
    expect(zhHint.length).toBeGreaterThan(0);
    expect(zhHint).toContain("东京");

    const mapChat = vi.fn(async () => JSON.stringify({ hits: [{ handle: "B1", quote: "Passage 1", reason: "hit" }] }));
    const large = Array.from({ length: 66 }, (_, i) => ({
      objectId: `cv-${i + 1}`,
      content: `Passage ${i + 1} with detail`,
      eventDate: `2023-05-${String((i % 20) + 1).padStart(2, "0")}T10:00:00.000Z`
    }));
    const converged = await convergeQaCandidates({ delivered: large, question: "Which passage?", questionDate: "2023-06-01", chat: mapChat });
    expect(converged.mapInvoked).toBe(true);
    const mapCallsBefore = mapChat.mock.calls.length;
    const reused = await buildDistilledQaAnswerContext({
      delivered: converged.candidates,
      extras: {
        alreadyConverged: true,
        pinnedExcerpts: converged.pinnedExcerpts,
        memberIndex: [{ label: "R01", date: "2023-05-01", line: "Index entry" }],
        calculation: { scope_status: "open" }
      },
      question: "Which passage?",
      questionDate: "2023-06-01",
      chat: mapChat
    });
    expect(mapChat.mock.calls.length).toBe(mapCallsBefore);
    const calcPos = reused.context.indexOf("[Public calculation]");
    const memPos = reused.context.indexOf("[Memory 1 |");
    const pinPos = reused.context.indexOf("[Pinned Verbatim Excerpts]");
    const idxPos = reused.context.indexOf("[Member Index]");
    expect(calcPos).toBe(0);
    expect(memPos).toBeGreaterThan(calcPos);
    expect(pinPos).toBeGreaterThan(memPos);
    expect(idxPos).toBeGreaterThan(pinPos);
  });

  it("distinguishes event_date= vs chat_recorded= in confirmed_components and gates chronological_timeline on explicit intervals or >=2 dated components", () => {
    const singleUndatedInterval = buildQaAnswerContextReceipt(PASSAGES, {
      calculation: {
        scope_status: "open",
        evidence_synthesis: {
          confirmed_components: [{
            component_id: "c1", canonical_key: "book-1", speaker: "Maya",
            effective_iso: "2023-05-10T10:00:00.000Z", resolved_interval: null,
            representative_quote: "I finished an older 856-page novel."
          }],
          chronological_timeline: [{
            component_id: "c1", canonical_key: "book-1", qualification: "true",
            effective_iso: "2023-05-10T10:00:00.000Z", resolved_interval: null,
            speaker: "Maya", representative_quote: "I finished an older 856-page novel."
          }]
        }
      }
    });
    expect(singleUndatedInterval.context).toContain("chat_recorded=2023-05-10T10:00:00.000Z");
    expect(singleUndatedInterval.context).not.toContain("event_date=");
    expect(singleUndatedInterval.context).not.toContain("evidence_synthesis.chronological_timeline:");

    const explicitAndMixed = buildQaAnswerContextReceipt(PASSAGES, {
      calculation: {
        scope_status: "open",
        evidence_synthesis: {
          confirmed_components: [
            {
              component_id: "c1", canonical_key: "book-1", speaker: "Maya",
              effective_iso: "2023-05-10T10:00:00.000Z", resolved_interval: null,
              representative_quote: "Finished an older novel."
            },
            {
              component_id: "c2", canonical_key: "book-2", speaker: "Maya",
              effective_iso: "2023-04-02T00:00:00.000Z",
              resolved_interval: { start_iso: "2023-04-02T00:00:00Z", end_iso: "2023-04-02T23:59:59Z", verbatim_anchor: "April 2" },
              representative_quote: "Finished second book on April 2."
            }
          ],
          chronological_timeline: [
            {
              component_id: "c2", canonical_key: "book-2", qualification: "true",
              effective_iso: "2023-04-02T00:00:00.000Z",
              resolved_interval: { start_iso: "2023-04-02T00:00:00Z", end_iso: "2023-04-02T23:59:59Z", verbatim_anchor: "April 2" },
              speaker: "Maya", representative_quote: "Finished second book on April 2."
            },
            {
              component_id: "c1", canonical_key: "book-1", qualification: "true",
              effective_iso: "2023-05-10T10:00:00.000Z", resolved_interval: null,
              speaker: "Maya", representative_quote: "Finished an older novel."
            }
          ]
        }
      }
    });
    expect(explicitAndMixed.context).toContain("evidence_synthesis.chronological_timeline:");
    expect(explicitAndMixed.context).toContain("[event_date=2023-04-02T00:00:00.000Z (2023-04-02 Sun) | speaker=Maya | key=book-2 | qual=true]");
    expect(explicitAndMixed.context).toContain("[chat_recorded=2023-05-10T10:00:00.000Z (2023-05-10 Wed) | speaker=Maya | key=book-1 | qual=true]");
  });

  it("renders candidate_components without client-side candidate_measure_sum while omitting abstention_guard, and preserves memberIndex in buildDistilledQaAnswerContext", async () => {
    const candReceipt = buildQaAnswerContextReceipt(PASSAGES, {
      calculation: {
        scope_status: "open",
        evidence_synthesis: {
          confirmed_component_count: 0,
          candidate_unknown_component_count: 2,
          abstention_guard: "grounded_evidence_present",
          confirmed_components: [],
          candidate_components: [
            {
              component_id: "C1", canonical_key: "novel-416", speaker: "Maya",
              effective_iso: "2023-05-10T10:00:00.000Z", resolved_interval: null,
              measure: { value: 416, unit: "pages", kind: "extensive" },
              representative_quote: "I finished a 416-page novel."
            },
            {
              component_id: "C2", canonical_key: "second-novel", speaker: "Maya",
              effective_iso: "2023-05-12T10:00:00.000Z", resolved_interval: null,
              measure: { value: 384, unit: "pages", kind: "extensive" },
              representative_quote: "Also read another novel (384 pages)."
            }
          ]
        }
      }
    });
    expect(candReceipt.context).toContain("evidence_synthesis.candidate_components:");
    expect(candReceipt.context).toContain("measure=416 pages");
    expect(candReceipt.context).not.toContain("candidate_measure_sum");
    expect(candReceipt.context).not.toContain("abstention_guard");

    const large = Array.from({ length: 66 }, (_, i) => ({
      objectId: `mi-${i + 1}`,
      content: `Passage ${i + 1} with detail`,
      eventDate: `2023-05-${String((i % 20) + 1).padStart(2, "0")}T10:00:00.000Z`
    }));
    const distilled = await buildDistilledQaAnswerContext({
      delivered: large,
      extras: { memberIndex: [{ label: "R19", date: "2023-05-01", line: "4 years, since I moved from my home country" }] },
      question: "Where did I move from?",
      questionDate: "2023-06-01",
      chat: async () => JSON.stringify({ hits: [{ handle: "B1", quote: "Passage 1", reason: "hit" }] })
    });
    expect(distilled.context).toContain("[Member Index]");
    expect(distilled.context).toContain("[R19 | recorded=2023-05-01] 4 years, since I moved from my home country");
  });

  it("emits distinct_count for recurrence_slot weekdays without synthetic recap, gates disclosure via selectReaderCalculationDisclosure, and exposes qualifying_operands schema", () => {
    const longFiller = "Detailed conversation turn padding about weekly schedule and events. ".repeat(75);
    const receipt = buildQaAnswerContextReceipt(
      [{ objectId: "p-long", content: longFiller, eventDate: "2023-05-10T10:00:00.000Z" }],
      {
        memberIndex: [{ label: "R01", date: "2023-05-10", line: "Yoga on Tuesday, Wednesday, Thursday, Saturday" }],
        calculation: {
          scope_status: "open",
          semantic_status: "partial_with_bounds",
          evidence_synthesis: {
            confirmed_component_count: 4,
            candidate_unknown_component_count: 0,
            identity_quotient: {
              sort: "recurrence_slot",
              observed_count_range: [4, 4],
              witnessed: [
                { key: "2", observation_ids: ["o1"] },
                { key: "3", observation_ids: ["o2"] },
                { key: "4", observation_ids: ["o3"] },
                { key: "6", observation_ids: ["o4"] }
              ]
            },
            confirmed_components: [
              { component_id: "c1", canonical_key: "yoga-class-wednesday", representative_quote: "I have yoga on Wednesday mornings as well as Tuesday, Thursday, and Saturday." }
            ]
          }
        }
      }
    );
    expect(receipt.context.indexOf("[Public calculation]")).toBe(0);
    expect(receipt.context).toContain("evidence_synthesis.identity_quotient: sort=recurrence_slot range=[4, 4] distinct_count=4 witnessed=[2, 3, 4, 6]");
    expect(receipt.context).not.toContain("[Verified Synthesis Recap]");
    const memberIdx = receipt.context.indexOf("[Member Index]");
    expect(memberIdx).toBeGreaterThan(0);

    const vacuousOpenRecall = {
      task_delivery_receipt: {
        scope_status: "open",
        semantic_status: "partial_with_bounds",
        evidence_synthesis: {
          confirmed_component_count: 0,
          has_any_non_disqualified_evidence: false,
          disqualified_mentions: []
        }
      }
    };
    const groundedOpenRecall = {
      task_delivery_receipt: {
        scope_status: "open",
        semantic_status: "certified_complete",
        task_answer_bounds: { min: 2, max: 3, singleton_answer: 3 },
        evidence_synthesis: {
          semantic_status: "certified_complete",
          abstention_guard: "grounded_evidence_present",
          confirmed_component_count: 1,
          has_any_non_disqualified_evidence: true,
          disqualified_mentions: [],
          intensive_state_resolutions: [
            { state_key: "city", active_component_id: "C1", value: "Seattle", numeric_value: null, unit: null, effective_iso: "2023-06-10", recorded_at: null, representative_quote: "Moved to Seattle", status: "certified", superseded_observation_ids: [] }
          ],
          extensive_sums: [
            { unit: "km", total: 12, lower_bound: 12, upper_bound: 12, terms: [{ component_id: "C1", canonical_key: "run", value: 12 }], distinctness: "delta_certified", certified_complete: true }
          ]
        }
      }
    };
    const disqualifiedOpenRecall = {
      task_delivery_receipt: {
        scope_status: "open",
        semantic_status: "partial_with_bounds",
        evidence_synthesis: {
          confirmed_component_count: 0,
          has_any_non_disqualified_evidence: false,
          disqualified_mentions: [{ observation_id: "o1", reason: "subject_mismatch", speaker: "Melanie", verbatim_quote: "Melanie went." }]
        }
      }
    };
    const closedRecall = {
      task_delivery_receipt: {
        scope_status: "exhausted_under_contract",
        semantic_status: "certified_complete",
        task_answer_bounds: { min: 1, max: 1, singleton_answer: 1 },
        evidence_synthesis: { confirmed_component_count: 1 }
      }
    };
    expect(selectReaderCalculationDisclosure(vacuousOpenRecall)).toBeUndefined();
    const openDisclosed = selectReaderCalculationDisclosure(groundedOpenRecall);
    expect(openDisclosed).toMatchObject({
      scope_status: "open",
      semantic_status: "partial_with_bounds",
      task_answer_bounds: { min: 2, max: "unbounded" },
      evidence_synthesis: {
        semantic_status: "partial_with_bounds",
        confirmed_component_count: 1,
        has_any_non_disqualified_evidence: true,
        intensive_state_resolutions: [{ state_key: "city", value: "Seattle", status: "unique_observed" }],
        extensive_sums: [{ unit: "km", total: null, lower_bound: 12, upper_bound: 12, certified_complete: false }]
      }
    });
    expect(openDisclosed?.task_answer_bounds?.singleton_answer).toBeUndefined();
    expect((openDisclosed?.evidence_synthesis as Record<string, unknown> | undefined)?.abstention_guard).toBeUndefined();
    expect(selectReaderCalculationDisclosure(disqualifiedOpenRecall)).toMatchObject({
      scope_status: "open",
      semantic_status: "partial_with_bounds"
    });
    expect(selectReaderCalculationDisclosure(closedRecall)).toEqual(closedRecall.task_delivery_receipt);

    const splitJoinCtx = formatPublicRecallContext(PASSAGES, {
      calculation: {
        scope_status: "open",
        semantic_status: "partial_with_bounds",
        evidence_synthesis: {
          confirmed_component_count: 2,
          has_any_non_disqualified_evidence: true,
          relational_join: {
            goal_satisfaction: [
              { goal_id: "g1", status: "witnessed", component_ids: ["C1"] },
              { goal_id: "g2", status: "witnessed", component_ids: ["C2"] }
            ],
            joined_bindings: [],
            partial_bindings: [
              { goal_id: "g1", component_id: "C1", status: "witnessed", bindings: { referent: "book-a" } },
              { goal_id: "g2", component_id: "C2", status: "witnessed", bindings: { referent: "book-b" } }
            ],
            goal_pair_day_delta: null
          }
        }
      }
    });
    expect(splitJoinCtx.context).toContain("evidence_synthesis.relational_join.joined_bindings=[]");
    expect(splitJoinCtx.context).toContain("evidence_synthesis.relational_join.partial_bindings=");
    expect(splitJoinCtx.context).toContain("evidence_synthesis.relational_join.goal_satisfaction=");

    expect(ANSWER_SYSTEM_UNIVERSAL.length).toBeLessThan(1_500);
    expect(ANSWER_SYSTEM_UNIVERSAL).toContain('{"reasoning":string,"must_abstain":boolean,"final_answer":string}');
    expect(ANSWER_SYSTEM_UNIVERSAL).toContain("scope_status=open");
    expect(ANSWER_SYSTEM_UNIVERSAL).not.toMatch(/Sweden|Xenoblade|Plesiosaur|\bACL\b/u);
    expect(extractReaderFinalAnswer(JSON.stringify({
      reasoning: "4 distinct weekdays",
      must_abstain: false,
      final_answer: "4 days a week"
    }))).toBe("4 days a week");
  });

  it("filters [Pinned Verbatim Excerpts] for zero-included or partially-clipped [Memory k] citations", () => {
    const receipt = buildQaAnswerContextReceipt(
      [
        {
          objectId: "m1",
          content: "User: First memory opening clause. ".padEnd(320, "a") + " Tail phrase clipped away.",
          eventDate: "2023-05-01T10:00:00.000Z"
        },
        {
          objectId: "m2",
          content: "User: Second memory completely omitted under maxChars budget.",
          eventDate: "2023-05-02T10:00:00.000Z"
        }
      ],
      {
        questionDate: "2023-06-01",
        maxChars: 520,
        pinnedExcerpts: [
          "[Memory 1 | speaker=User]: \"First memory opening clause.\"",
          "[Memory 1 | speaker=User]: \"...Tail phrase clipped away.\"",
          "[Memory 2 | speaker=User]: \"Second memory completely omitted under maxChars budget.\""
        ]
      }
    );
    expect(receipt.context.length).toBeLessThanOrEqual(520);
    expect(receipt.exposures[0]!.includedContentChars).toBeGreaterThan(0);
    expect(receipt.exposures[0]!.includedContentChars).toBeLessThan(receipt.exposures[0]!.contentChars);
    expect(receipt.exposures[1]!.includedContentChars).toBe(0);
    expect(receipt.context).toContain("[Pinned Verbatim Excerpts]");
    expect(receipt.context).toContain("First memory opening clause.");
    expect(receipt.context).not.toContain("Tail phrase clipped away.");
    expect(receipt.context).not.toContain("[Memory 2 |");
  });

  it("never falls back to segments[0] on non-occurring Map quotes and excludes them from matchedQuotes and pinnedExcerpts", async () => {
    const twoTurnContent = "User: Turn zero unrelated greeting.\nAssistant: Turn one unrelated reply.";
    expect(extractVerbatimTurnSlice(twoTurnContent, "nonexistent phrase")).toBeUndefined();

    const chunkParsed = parseMapBatchHits(
      JSON.stringify({ hits: [{ handle: "B1", quote: "absent phrase", reason: "x" }] }),
      1,
      [twoTurnContent]
    );
    expect(chunkParsed).toEqual({ status: "valid_hits", localIndices: [0] });

    const passages = Array.from({ length: 10 }, (_, idx) => ({
      objectId: `p-${idx + 1}`,
      content: idx === 5 ? twoTurnContent : `User: Neutral log ${idx + 1}`,
      eventDate: `2023-05-${String(idx + 1).padStart(2, "0")}T10:00:00.000Z`,
      sourceRank: idx + 1
    }));
    const converged = await convergeQaCandidates({
      delivered: passages,
      question: "What happened?",
      questionDate: "2023-06-01",
      forceMap: true,
      chat: async () => JSON.stringify({ hits: [{ handle: "B6", quote: "absent phrase", reason: "x" }] })
    });
    expect(converged.candidates.some((c) => c.objectId === "p-6")).toBe(true);
    expect(converged.matchedQuotes).toEqual([]);
  });

  it("verifies Map quotes strictly against the 10,000-char prefix sent to Map", async () => {
    const beyondSliceQuote = "hidden detail beyond ten thousand chars";
    const oversizedContent = `User: Opening summary ${"a".repeat(10_050)} ${beyondSliceQuote}`;
    const passages = Array.from({ length: 10 }, (_, idx) => ({
      objectId: `slice-${idx + 1}`,
      content: idx === 5 ? oversizedContent : `User: Neutral log ${idx + 1}`,
      eventDate: `2023-05-${String(idx + 1).padStart(2, "0")}T10:00:00.000Z`,
      sourceRank: idx + 1
    }));
    let sawOpeningSummary = false;
    const converged = await convergeQaCandidates({
      delivered: passages,
      question: "What detail was mentioned?",
      questionDate: "2023-06-01",
      forceMap: true,
      chat: async (_system, user) => {
        const m = /\[(B\d+)\s*\|[^\]]*\]\n[^\n]*Opening summary/u.exec(user);
        if (m !== null) {
          sawOpeningSummary = true;
          return JSON.stringify({ hits: [{ handle: m[1]!, quote: beyondSliceQuote, reason: "past 10k" }] });
        }
        return JSON.stringify({ hits: [] });
      }
    });
    expect(sawOpeningSummary).toBe(true);
    expect(converged.candidates.some((c) => c.objectId === "slice-6")).toBe(true);
    expect(converged.matchedQuotes).toEqual([]);
    expect(converged.pinnedExcerpts.some((line) => line.includes(beyondSliceQuote))).toBe(false);
  });

  it("carries verified seg/slice from the <10,000 Map slice without speaker hijacking from turns past 10,000", async () => {
    const visibleAliceTurn = `User: Alice: The ceramics studio orientation ... starts Friday. ${"z".repeat(9_960)}`;
    expect(visibleAliceTurn.length).toBeGreaterThan(10_000);
    const hiddenBobTurn = "\nUser: Bob: The ceramics studio orientation actually moved to noon.";
    const passage = {
      objectId: "turn-hijack-test",
      content: `${visibleAliceTurn}${hiddenBobTurn}`,
      eventDate: "2023-05-15T10:00:00.000Z",
      speaker: "user",
      sourceRank: 1
    };
    const passages = [
      passage,
      ...Array.from({ length: 9 }, (_, i) => ({
        objectId: `pad-${i + 2}`,
        content: `User: Filler log ${i + 2}`,
        eventDate: `2023-05-${String(i + 16).padStart(2, "0")}T10:00:00.000Z`,
        sourceRank: i + 2
      }))
    ];
    const probeQuote = "ceramics studio orientation actually moved to noon";
    const converged = await convergeQaCandidates({
      delivered: passages,
      question: "When is the ceramics studio orientation?",
      questionDate: "2023-06-01",
      forceMap: true,
      chat: async (_system, user) => {
        const m = /\[(B\d+)\s*\|[^\]]*\]\n[^\n]*ceramics studio orientation/u.exec(user);
        return m !== null
          ? JSON.stringify({ hits: [{ handle: m[1]!, quote: probeQuote, reason: "orientation clue" }] })
          : JSON.stringify({ hits: [] });
      }
    });
    expect(converged.matchedQuotes).toHaveLength(1);
    expect(converged.pinnedExcerpts.some((line) => line.includes("speaker=Alice]"))).toBe(true);
    expect(converged.pinnedExcerpts.some((line) => line.includes("speaker=Bob]"))).toBe(false);

    const { buildPostMergePinnedExcerpts } = await import("../../../runs/qa/qa-navigator-pack.js");
    const postMerged = buildPostMergePinnedExcerpts([passage], converged.matchedQuotes, "2023-06-01");
    expect(postMerged).toHaveLength(1);
    expect(postMerged[0]).toContain("speaker=Alice]");
    expect(postMerged[0]).not.toContain("speaker=Bob]");
  });

  it("removes hitPrefixes sibling expansion in selectDistilledIndices while keeping <=600-char immediate neighbors", async () => {
    const delivered = [
      { objectId: "sess-1", sessionId: "sess_alpha:r0", content: `User: Unrelated opener in same session. ${"x".repeat(650)}`, eventDate: "2023-06-01T10:00:00.000Z" },
      { objectId: "sess-2", sessionId: "sess_alpha:r1", content: "User: Short neighbor before hit.", eventDate: "2023-06-01T10:01:00.000Z" },
      { objectId: "sess-3", sessionId: "sess_alpha:r2", content: "User: Exact passport renewal fee was $130.", eventDate: "2023-06-01T10:02:00.000Z" },
      { objectId: "sess-4", sessionId: "sess_alpha:r3", content: `User: Long unrelated turn after hit. ${"y".repeat(650)}`, eventDate: "2023-06-01T10:03:00.000Z" },
      { objectId: "sess-5", sessionId: "sess_alpha:r4", content: "User: Distant short turn in same session prefix.", eventDate: "2023-06-01T10:04:00.000Z" }
    ];
    const { chat } = fakeChat([
      JSON.stringify({ hits: [{ handle: "B3", quote: "Exact passport renewal fee was $130." }] })
    ]);
    const res = await convergeQaCandidates({
      delivered,
      question: "How much was my passport renewal fee?",
      questionDate: "2023-06-10T00:00:00.000Z",
      chat,
      forceMap: true
    });
    const keptIds = res.candidates.map((c) => c.objectId);
    expect(keptIds).toEqual(["sess-2", "sess-3"]);
    expect(keptIds).not.toContain("sess-1");
    expect(keptIds).not.toContain("sess-4");
    expect(keptIds).not.toContain("sess-5");
  });

  it("emits scope=open_partial header on non-exhausted calculations, preserves negative preferences in Map prompt, and enforces specific abstention vs open-preference rules", async () => {
    const openCtx = buildQaAnswerContextReceipt(PASSAGES, {
      calculation: { scope_status: "open", semantic_status: "partial_with_bounds" }
    });
    expect(openCtx.context).toContain(
      "scope=open_partial: verified subset — combine with any additional qualifying facts directly attested in Memories below"
    );

    const closedCtx = buildQaAnswerContextReceipt(PASSAGES, {
      calculation: { scope_status: "exhausted_under_contract", semantic_status: "certified_complete" }
    });
    expect(closedCtx.context).not.toContain("scope=open_partial:");

    let mapSystemPrompt = "";
    await convergeQaCandidates({
      delivered: PASSAGES,
      question: "What snacks should I avoid?",
      questionDate: "2023-06-10T00:00:00.000Z",
      chat: async (sys) => {
        mapSystemPrompt = sys;
        return JSON.stringify({ hits: [] });
      },
      forceMap: true
    });
    expect(mapSystemPrompt).toContain("negative preference/restriction/exclusion");
    expect(mapSystemPrompt).toContain("date, speaker, quantity, completed work");

    expect(ANSWER_SYSTEM_UNIVERSAL).toContain("state specifically WHICH person, topic, or detail is missing");
    expect(ANSWER_SYSTEM_UNIVERSAL).toContain("open recommendation/idea/preference questions");
    expect(extractReaderFinalAnswer(JSON.stringify({
      reasoning: "Memories only cover Caroline's pet, not Melanie's hobby.",
      must_abstain: true,
      final_answer: "Memories lack enough information about Melanie's weekend hobby."
    }))).toBe("Memories lack enough information about Melanie's weekend hobby.");
  });

  it("suppresses [Public calculation] when calculation prefix pushes a tail witness past maxChars, while keeping it when clipping an unrelated tail distractor", () => {
    const digest = `sha256:${"a".repeat(64)}`;
    const distText = `User: ${"z".repeat(380)}`;
    const witText = "User: Visited Clay Studio.";
    const witStart = Buffer.byteLength("User: ", "utf8");
    const witEnd = Buffer.byteLength("User: Visited Clay Studio", "utf8");
    const distCand = {
      objectId: "r-dist", content: distText, sourceRank: 1,
      sourceSegments: [{ workspace_id: "ws-clip", root_id: "r-dist", source_version: "v1", content_digest: digest, char_start: 0, char_end: distText.length, start_byte: 0, end_byte: Buffer.byteLength(distText, "utf8") }]
    };
    const witCand = {
      objectId: "r-wit", content: witText, sourceRank: 2,
      sourceSegments: [{ workspace_id: "ws-clip", root_id: "r-wit", source_version: "v1", content_digest: digest, char_start: 0, char_end: witText.length, start_byte: 0, end_byte: Buffer.byteLength(witText, "utf8") }]
    };
    const calculation = selectReaderCalculationDisclosure({
      task_delivery_receipt: {
        schema_version: 1, workspace_id: "ws-clip", scope_status: "open", semantic_status: "partial_with_bounds",
        recoverable_observation_ids: ["obs-1"], recoverable_edge_ids: [],
        operand_pins: [{ observation_id: "obs-1", spans: [{ workspace_id: "ws-clip", root_id: "r-wit", source_version: "v1", content_digest: digest, start_byte: witStart, end_byte: witEnd }] }],
        edge_pins: [],
        observed_count_bounds: { min: 1, max: 1, bound_status: "exact_chromatic" },
        evidence_synthesis: {
          confirmed_component_count: 1, has_any_non_disqualified_evidence: true,
          confirmed_components: [{ component_id: "c1", canonical_key: "clay-studio", qualification: "true", observation_ids: ["obs-1"], representative_quote: "Visited Clay Studio", speaker: "user", state_values: [], numeric_value: null, bindings: {}, measure: null, effective_iso: null, recorded_at: null, resolved_interval: null, superseded: false }]
        }
      }
    });

    const tailWitnessClipped = buildQaAnswerContextReceipt([distCand, witCand], { calculation, maxChars: 600 });
    expect(tailWitnessClipped.calculationDisclosed).toBe(false);
    expect(tailWitnessClipped.context).not.toContain("[Public calculation]");
    expect(tailWitnessClipped.context).toContain(witText);

    const tailDistractorClipped = buildQaAnswerContextReceipt([{ ...witCand, sourceRank: 1 }, { ...distCand, sourceRank: 2 }], { calculation, maxChars: 600 });
    expect(tailDistractorClipped.calculationDisclosed).toBe(true);
    expect(tailDistractorClipped.context).toContain("[Public calculation]");
    expect(tailDistractorClipped.clipped).toBe(true);
  });

  it("verifies CJK and 4-byte emoji UTF-8 byte spans, avoids surrogate splits, rejects version/digest mismatches, and never substitutes pinnedExcerpts", () => {
    const digestA = `sha256:${"a".repeat(64)}`, digestB = `sha256:${"b".repeat(64)}`;
    const text = "User: 在景德镇陶艺展买了🎨🏺陶瓷杯。";
    const spanStart = Buffer.byteLength("User: 在景德镇陶艺展买了", "utf8");
    const spanEnd = Buffer.byteLength("User: 在景德镇陶艺展买了🎨🏺陶瓷杯", "utf8");
    const makeCand = (source_version: string, content_digest: string) => ({
      objectId: "r-cjk", content: text, sourceRank: 1,
      sourceSegments: [{ workspace_id: "ws-utf8", root_id: "r-cjk", source_version, content_digest, char_start: 0, char_end: text.length, start_byte: 0, end_byte: Buffer.byteLength(text, "utf8") }]
    });
    const calculation = selectReaderCalculationDisclosure({
      task_delivery_receipt: {
        schema_version: 1, workspace_id: "ws-utf8", scope_status: "open", semantic_status: "partial_with_bounds",
        recoverable_observation_ids: ["obs-cjk"], recoverable_edge_ids: [],
        operand_pins: [{ observation_id: "obs-cjk", spans: [{ workspace_id: "ws-utf8", root_id: "r-cjk", source_version: "v1", content_digest: digestA, start_byte: spanStart, end_byte: spanEnd }] }],
        edge_pins: [],
        observed_count_bounds: { min: 1, max: 1, bound_status: "exact_chromatic" },
        evidence_synthesis: {
          confirmed_component_count: 1, has_any_non_disqualified_evidence: true,
          confirmed_components: [{ component_id: "c1", canonical_key: "ceramic-cup", qualification: "true", observation_ids: ["obs-cjk"], representative_quote: "🎨🏺陶瓷杯", speaker: "user", state_values: [], numeric_value: null, bindings: {}, measure: null, effective_iso: null, recorded_at: null, resolved_interval: null, superseded: false }]
        }
      }
    });

    const unclipped = buildQaAnswerContextReceipt([makeCand("v1", digestA)], { calculation });
    expect(unclipped.calculationDisclosed).toBe(true);
    const contentOffset = unclipped.context.indexOf(text);
    expect(contentOffset).toBeGreaterThan(0);

    // Clipping mid-surrogate of '🏺' (char 18) or 1 char inside the span (char 21) fails closed without lone UTF-16 surrogates.
    const clippedMidEmoji = buildQaAnswerContextReceipt([makeCand("v1", digestA)], { calculation, maxChars: contentOffset + 18 });
    expect(clippedMidEmoji.calculationDisclosed).toBe(false);
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(clippedMidEmoji.context)).toBe(false);

    const clipped1Char = buildQaAnswerContextReceipt([makeCand("v1", digestA)], { calculation, maxChars: contentOffset + 21 });
    expect(clipped1Char.calculationDisclosed).toBe(false);

    // Different source_version or content_digest + pinnedExcerpts summary NEVER satisfies the proof pin.
    const wrongVersion = buildQaAnswerContextReceipt([makeCand("v2", digestA)], {
      calculation, pinnedExcerpts: ['[Memory 1 | speaker=User]: "🎨🏺陶瓷杯"']
    });
    expect(wrongVersion.calculationDisclosed).toBe(false);
    const wrongDigest = buildQaAnswerContextReceipt([makeCand("v1", digestB)], {
      calculation, pinnedExcerpts: ['[Memory 1 | speaker=User]: "🎨🏺陶瓷杯"']
    });
    expect(wrongDigest.calculationDisclosed).toBe(false);
  });

  it("suppresses observed_count_bounds and extensive_sums when edge_pins bridgeSpan is dropped even if both observation operands are visible", () => {
    const digest = `sha256:${"e".repeat(64)}`;
    const t1 = "User: Bought a mug for $20.", t2 = "User: Bought a vase for $30.", t3 = "User: Mug and vase were separate orders.";
    const makeC = (id: string, text: string, rank: number) => ({
      objectId: id, content: text, sourceRank: rank,
      sourceSegments: [{ workspace_id: "ws-edge", root_id: id, source_version: "v1", content_digest: digest, char_start: 0, char_end: text.length, start_byte: 0, end_byte: Buffer.byteLength(text, "utf8") }]
    });
    const calculation = selectReaderCalculationDisclosure({
      task_delivery_receipt: {
        schema_version: 1, workspace_id: "ws-edge", scope_status: "open", semantic_status: "partial_with_bounds",
        recoverable_observation_ids: ["obs-1", "obs-2"], recoverable_edge_ids: ["diff-1-2"],
        operand_pins: [
          { observation_id: "obs-1", spans: [{ workspace_id: "ws-edge", root_id: "r1", source_version: "v1", content_digest: digest, start_byte: 0, end_byte: Buffer.byteLength(t1, "utf8") }] },
          { observation_id: "obs-2", spans: [{ workspace_id: "ws-edge", root_id: "r2", source_version: "v1", content_digest: digest, start_byte: 0, end_byte: Buffer.byteLength(t2, "utf8") }] }
        ],
        edge_pins: [{ edge_id: "diff-1-2", spans: [{ workspace_id: "ws-edge", root_id: "r3", source_version: "v1", content_digest: digest, start_byte: 0, end_byte: Buffer.byteLength(t3, "utf8") }] }],
        observed_count_bounds: { min: 2, max: 2, bound_status: "exact_chromatic" },
        evidence_synthesis: {
          confirmed_component_count: 2, has_any_non_disqualified_evidence: true,
          confirmed_components: [
            { component_id: "c1", canonical_key: "mug", qualification: "true", observation_ids: ["obs-1"], representative_quote: t1, speaker: "user", state_values: [], numeric_value: 20, bindings: {}, measure: { value: 20, unit: "USD", kind: "extensive" }, effective_iso: null, recorded_at: null, resolved_interval: null, superseded: false },
            { component_id: "c2", canonical_key: "vase", qualification: "true", observation_ids: ["obs-2"], representative_quote: t2, speaker: "user", state_values: [], numeric_value: 30, bindings: {}, measure: { value: 30, unit: "USD", kind: "extensive" }, effective_iso: null, recorded_at: null, resolved_interval: null, superseded: false }
          ],
          extensive_sums: [{ unit: "USD", total: 50, lower_bound: 50, upper_bound: 50, terms: [{ component_id: "c1", canonical_key: "mug", value: 20 }, { component_id: "c2", canonical_key: "vase", value: 30 }], distinctness: "delta_certified", certified_complete: true }]
        }
      }
    });

    const missingBridge = buildQaAnswerContextReceipt([makeC("r1", t1, 1), makeC("r2", t2, 2)], { calculation });
    expect(missingBridge.calculationDisclosed).toBe(false);
    expect(missingBridge.context).not.toContain("observed_count_bounds");
    expect(missingBridge.context).not.toContain("extensive_sums");

    const withBridge = buildQaAnswerContextReceipt([makeC("r1", t1, 1), makeC("r2", t2, 2), makeC("r3", t3, 3)], { calculation });
    expect(withBridge.calculationDisclosed).toBe(true);
    expect(withBridge.context).toContain("observed_count_bounds.min=2");
    expect(withBridge.context).toContain("evidence_synthesis.extensive_sums:");
  });
});
