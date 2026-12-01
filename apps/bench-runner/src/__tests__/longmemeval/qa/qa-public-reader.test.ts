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
      relevant_memories: ["M1 (2023-05-08, holder=Caroline): went yesterday"],
      reasoning_and_calculations: "Asked about Melanie, evidence only attests Caroline",
      premise_checks: [{ queried_premise: "went", queried_person: "Melanie", attested_holders: ["Caroline"], status: "only_other_person" }],
      must_abstain: true,
      final_answer: "The provided memories do not contain this information for Melanie (only Caroline is attested)."
    }) + "\n```";
    expect(extractReaderFinalAnswer(answeredJson)).toBe("Blue suitcase");
    expect(extractReaderFinalAnswer(abstainedJson)).toBe(
      "The provided memories do not contain sufficient information to answer this question for Melanie."
    );
    expect(extractReaderFinalAnswer("Plain text Paris")).toBe("Plain text Paris");
    expect(extractReaderFinalAnswer(JSON.stringify({ final_answer: "   " }))).toBe(JSON.stringify({ final_answer: "   " }));
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          joins_and_calendar_math: "May 13-14, the weekend after May 5",
          final_answer: "  when   did  the event happen? "
        }),
        "When did the event happen?"
      )
    ).toBe("May 13-14, the weekend after May 5");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          reasoning_and_calculations: "Computed legacy field answer",
          final_answer: ""
        }),
        "What is the answer?"
      )
    ).toBe("Computed legacy field answer");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          qualifying_operands: [{ operand: "Item A", status: "qualifying" }],
          reasoning_and_math: "1. Item A = 12 pages",
          final_answer: ""
        }),
        "How many pages?"
      )
    ).toBe("1. Item A = 12 pages");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          qualifying_operands: [
            { operand: "Excluded plan", status: "excluded_future_or_missed" },
            { operand: "Duplicate kit", status: "duplicate_same_item" },
            { operand: "Sketchbook", status: "qualifying" },
            { operand: "Sketchbook", status: "qualifying" },
            { operand: "Watercolor set", status: "qualifying" }
          ]
        }),
        "What items?"
      )
    ).toBe("Sketchbook, Watercolor set");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          qualifying_operands: [
            { operand: "Fallback item A", status: "excluded_future_or_missed" },
            { operand: "Fallback item B" }
          ]
        }),
        "What items?"
      )
    ).toBe("Fallback item A, Fallback item B");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          distinct_items: [{ item: "Item A" }],
          synthesis_and_calculation: "1. Item A = 12 pages",
          final_answer: ""
        }),
        "How many pages?"
      )
    ).toBe("1. Item A = 12 pages");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          distinct_items: [{ item: "Sketchbook" }, { item: "Sketchbook" }, { item: "Watercolor set" }]
        }),
        "What items?"
      )
    ).toBe("Sketchbook, Watercolor set");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          memory_scan: [
            "M1 (2023-05-08, 7d_before_current, holder=user): Bought brushes.",
            "M2 (2023-05-09, holder=user): Painted landscape."
          ]
        }),
        "What did I do?"
      )
    ).toBe("Bought brushes. Painted landscape.");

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
      "The provided memories do not contain sufficient information to answer this question for Melanie."
    );
    expect(verdict.correct).toBe(true);

    // must_abstain=true never falls back to reasoning when final_answer is empty and frames affirmative non-abstaining final_answer
    expect(extractReaderFinalAnswer(JSON.stringify({
      reasoning: "Caroline adopted, Melanie did not.",
      must_abstain: true,
      final_answer: ""
    }), "What did Melanie adopt?")).toBe("The provided memories do not contain sufficient information to answer this question.");
    expect(extractReaderFinalAnswer(JSON.stringify({
      must_abstain: true,
      final_answer: "Melanie is excited about Caroline's adoption journey."
    }), "What did Melanie adopt?")).toBe(
      "The provided memories do not contain sufficient information to answer this question."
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
    expect(capped.context).toContain("delta_days=7d_before_current");
    expect(capped.exposures).toHaveLength(2);
    expect(capped.exposures[1]!.includedContentChars).toBe(0);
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

    const openRecall = {
      task_delivery_receipt: {
        scope_status: "open",
        semantic_status: "partial_with_bounds",
        evidence_synthesis: { confirmed_component_count: 1, relational_join: { joined_bindings: [] } }
      }
    };
    const closedRecall = {
      task_delivery_receipt: {
        scope_status: "exhausted_under_contract",
        semantic_status: "certified_complete",
        evidence_synthesis: { confirmed_component_count: 1 }
      }
    };
    expect(selectReaderCalculationDisclosure(openRecall)).toBeUndefined();
    expect(selectReaderCalculationDisclosure(closedRecall)).toBeDefined();

    expect(ANSWER_SYSTEM_UNIVERSAL).toContain('{"qualifying_operands":');
    expect(ANSWER_SYSTEM_UNIVERSAL).toContain('"reasoning_and_math"');
    expect(ANSWER_SYSTEM_UNIVERSAL).toContain('"premise_checks"');
    expect(ANSWER_SYSTEM_UNIVERSAL).toContain("is_polar_yes_no");
    expect(ANSWER_SYSTEM_UNIVERSAL).toContain("singular_exclusive_object");
    expect(ANSWER_SYSTEM_UNIVERSAL).toContain("is_third_person_named_subject");
    expect(ANSWER_SYSTEM_UNIVERSAL).toContain("exclusive_other_person_counter_evidence");
    expect(ANSWER_SYSTEM_UNIVERSAL).not.toMatch(/Sweden|Xenoblade|Plesiosaur|\bACL\b/u);
    expect(extractReaderFinalAnswer(JSON.stringify({
      qualifying_operands: [{ operand: "Tuesday", status: "qualifying", source: "Memory 1" }],
      reasoning_and_math: "4 distinct weekdays",
      premise_checks: [{ queried_premise: "yoga days", queried_person: "User", attested_holders: ["User"], status: "grounded" }],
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

  it("enforces deterministic premise_checks accountability and polar exclusive counter-attribution in extractReaderFinalAnswer", () => {
    // 1. Forces abstention when is_third_person_named_subject=true has mismatched queried_person vs attested_holders even if must_abstain=false
    const mismatch = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [{
          queried_premise: "adopted a child",
          is_polar_yes_no: false,
          singular_exclusive_object: false,
          is_third_person_named_subject: true,
          queried_person: "Melanie",
          attested_holders: ["Caroline"],
          utterance_kind: "asserted_state_or_action",
          status: "attested_for_queried_person"
        }],
        must_abstain: false,
        final_answer: "Caroline adopted a child."
      }),
      "When did Melanie adopt a child?"
    );
    expect(mismatch).toContain("do not contain sufficient information to answer this question");

    // 2. Forces abstention when LLM overwrites queried_person="Anna" + attested_holders=["Anna"] for question about Clara
    const overwrittenSubject = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [{
          queried_premise: "researched agency",
          is_polar_yes_no: false,
          singular_exclusive_object: false,
          is_third_person_named_subject: true,
          queried_person: "Anna",
          attested_holders: ["Anna"],
          utterance_kind: "asserted_state_or_action",
          status: "attested_for_queried_person"
        }],
        must_abstain: false,
        final_answer: "Anna researched Horizon Agency."
      }),
      "What agency did Clara research?"
    );
    expect(overwrittenSubject).toContain("do not contain sufficient information to answer this question");

    // 3. Forces abstention on status="split_across_referents" or "only_other_person_or_friend" even alongside attested check
    const splitPremise = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [
          {
            queried_premise: "started ceramics",
            is_polar_yes_no: false,
            singular_exclusive_object: false,
            is_third_person_named_subject: true,
            queried_person: "Clara",
            attested_holders: ["Clara"],
            status: "attested_for_queried_person"
          },
          {
            queried_premise: "conjoined event hosted by Clara",
            is_polar_yes_no: false,
            singular_exclusive_object: false,
            is_third_person_named_subject: true,
            queried_person: "Clara",
            attested_holders: ["Anna"],
            status: "split_across_referents"
          }
        ],
        must_abstain: false,
        final_answer: "Clara congratulated Anna."
      }),
      "Where did Clara take ceramics?"
    );
    expect(splitPremise).toContain("do not contain sufficient information to answer this question");

    // 4. Overrides false must_abstain=true to "No — ..." on polar singular exclusive counter-evidence
    const polarOverride = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [{
          queried_premise: "painted the sunset canvas",
          is_polar_yes_no: true,
          singular_exclusive_object: true,
          is_third_person_named_subject: true,
          queried_person: "Marco",
          attested_holders: ["Elena"],
          utterance_kind: "asserted_state_or_action",
          status: "exclusive_other_person_counter_evidence"
        }],
        must_abstain: true,
        final_answer: "Cannot be determined."
      }),
      "Did Marco paint the sunset canvas?"
    );
    expect(polarOverride).toBe("No — Elena (painted the sunset canvas).");

    // 5. Filters out assistant suggestions and unexecuted plans in distinct_items fallback
    const distinctFallback = extractReaderFinalAnswer(
      JSON.stringify({
        distinct_items: [
          { item: "Assistant yoga plan", is_assistant_suggestion: true, is_unexecuted_plan_or_missed: false },
          { item: "Missed pottery class", is_assistant_suggestion: false, is_unexecuted_plan_or_missed: true },
          { item: "Watercolor sketchbook", is_assistant_suggestion: false, is_unexecuted_plan_or_missed: false }
        ]
      }),
      "What items did I use?"
    );
    expect(distinctFallback).toBe("Watercolor sketchbook");

    // 6. Matches inflected Greek proper name ("Νίκος" in ledger vs "Νίκου" in question) without false abstention
    const inflectedGreek = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [{
          queried_premise: "έφτιαξε το σκίτσο",
          is_polar_yes_no: false,
          singular_exclusive_object: false,
          is_third_person_named_subject: true,
          queried_person: "Νίκος",
          attested_holders: ["Νίκος"],
          utterance_kind: "asserted_state_or_action",
          status: "attested_for_queried_person"
        }],
        must_abstain: false,
        final_answer: "Στο εργαστήριο."
      }),
      "Πού έφτιαξε το σκίτσο του Νίκου;"
    );
    expect(inflectedGreek).toBe("Στο εργαστήριο.");

    // 7. Refuses polar counter-attribution override when a second premise check is unattested
    const conjoinedPolarUnattested = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [
          {
            queried_premise: "painted the sunset canvas",
            is_polar_yes_no: true,
            singular_exclusive_object: true,
            is_third_person_named_subject: true,
            queried_person: "Marco",
            attested_holders: ["Elena"],
            utterance_kind: "asserted_state_or_action",
            status: "exclusive_other_person_counter_evidence"
          },
          {
            queried_premise: "sold it in Rome",
            is_polar_yes_no: true,
            singular_exclusive_object: false,
            is_third_person_named_subject: true,
            queried_person: "Marco",
            attested_holders: [],
            utterance_kind: "none",
            status: "unattested"
          }
        ],
        must_abstain: true,
        final_answer: "The provided memories do not contain enough information to answer this combined question."
      }),
      "Did Marco paint the sunset canvas and sell it in Rome?"
    );
    expect(conjoinedPolarUnattested).toBe("The provided memories do not contain sufficient information to answer this question for Marco.");

    // 8. Exact holder identity rejects near-prefix English names ("Maria" vs "Marina") and 1-char Han ("王" vs "李")
    const nearPrefixMismatch = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [{
          queried_premise: "visited Berlin",
          is_polar_yes_no: false,
          singular_exclusive_object: false,
          is_third_person_named_subject: true,
          queried_person: "Maria",
          attested_holders: ["Marina"],
          utterance_kind: "asserted_state_or_action",
          status: "attested_for_queried_person"
        }],
        must_abstain: false,
        final_answer: "Marina visited Berlin."
      }),
      "When did Maria visit Berlin?"
    );
    expect(nearPrefixMismatch).toContain("do not contain sufficient information to answer this question");

    const singleHanMismatch = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [{
          queried_premise: "去了图书馆",
          is_polar_yes_no: false,
          singular_exclusive_object: false,
          is_third_person_named_subject: true,
          queried_person: "王",
          attested_holders: ["李"],
          utterance_kind: "asserted_state_or_action",
          status: "attested_for_queried_person"
        }],
        must_abstain: false,
        final_answer: "李去了图书馆。"
      }),
      "王去了哪里？"
    );
    expect(singleHanMismatch).toBe("提供的记忆中没有关于王回答此问题的足够信息。");

    // 9. Polar counter-attribution does NOT override must_abstain when queried_person is also in attested_holders
    const sharedPolarHolders = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [{
          queried_premise: "painted the sunset canvas",
          is_polar_yes_no: true,
          singular_exclusive_object: true,
          is_third_person_named_subject: true,
          queried_person: "Marco",
          attested_holders: ["Marco", "Elena"],
          utterance_kind: "asserted_state_or_action",
          status: "exclusive_other_person_counter_evidence"
        }],
        must_abstain: true,
        final_answer: "Cannot confirm sole attribution."
      }),
      "Did Marco paint the sunset canvas?"
    );
    expect(sharedPolarHolders).toBe("The provided memories do not contain sufficient information to answer this question for Marco.");
    expect(sharedPolarHolders).not.toMatch(/^No\b/u);

    // 10. Unfiltered "User" in attested_holders prevents polar override when queried_person is "User"
    const userPolarHolders = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [{
          queried_premise: "painted the sunset canvas",
          is_polar_yes_no: true,
          singular_exclusive_object: true,
          is_third_person_named_subject: false,
          queried_person: "User",
          attested_holders: ["User", "Elena"],
          utterance_kind: "asserted_state_or_action",
          status: "exclusive_other_person_counter_evidence"
        }],
        must_abstain: true,
        final_answer: "Cannot confirm sole attribution."
      }),
      "Did I paint the sunset canvas?"
    );
    expect(userPolarHolders).toBe("The provided memories do not contain sufficient information to answer this question.");
    expect(userPolarHolders).not.toMatch(/^No\b/u);

    // 11. Full-name / leading-given-name holder identity ("Ana García" != "Luis García", "Ana García" == "Ana")
    const sharedSurnameMismatch = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [{
          queried_premise: "traveled to Lisbon",
          is_polar_yes_no: false,
          singular_exclusive_object: false,
          is_third_person_named_subject: true,
          queried_person: "Ana García",
          attested_holders: ["Luis García"],
          utterance_kind: "asserted_state_or_action",
          status: "attested_for_queried_person"
        }],
        must_abstain: false,
        final_answer: "Luis García traveled to Lisbon."
      }),
      "Where did Ana García travel?"
    );
    expect(sharedSurnameMismatch).toContain("do not contain sufficient information to answer this question");

    const overwrittenSharedSurname = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [{
          queried_premise: "traveled to Lisbon",
          is_polar_yes_no: false,
          singular_exclusive_object: false,
          is_third_person_named_subject: true,
          queried_person: "Luis García",
          attested_holders: ["Luis García"],
          utterance_kind: "asserted_state_or_action",
          status: "attested_for_queried_person"
        }],
        must_abstain: false,
        final_answer: "Lisbon."
      }),
      "Where did Ana García travel?"
    );
    expect(overwrittenSharedSurname).toContain("do not contain sufficient information to answer this question");

    const givenNameMatch = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [{
          queried_premise: "traveled to Lisbon",
          is_polar_yes_no: false,
          singular_exclusive_object: false,
          is_third_person_named_subject: true,
          queried_person: "Ana García",
          attested_holders: ["Ana"],
          utterance_kind: "asserted_state_or_action",
          status: "attested_for_queried_person"
        }],
        must_abstain: false,
        final_answer: "Lisbon."
      }),
      "Where did Ana García travel?"
    );
    expect(givenNameMatch).toBe("Lisbon.");

    // 12. Polar override binds queried_person to question's subject
    const polarSubstitutedSubject = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [{
          queried_premise: "painted the canvas",
          is_polar_yes_no: true,
          singular_exclusive_object: true,
          is_third_person_named_subject: true,
          queried_person: "Elena",
          attested_holders: ["Marco"],
          utterance_kind: "asserted_state_or_action",
          status: "exclusive_other_person_counter_evidence"
        }],
        must_abstain: true,
        final_answer: "Cannot confirm whether Marco painted the canvas."
      }),
      "Did Marco paint the canvas?"
    );
    expect(polarSubstitutedSubject).toBe("The provided memories do not contain sufficient information to answer this question.");
    expect(polarSubstitutedSubject).not.toMatch(/^No\b/u);

    const polarBoundSubject = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [{
          queried_premise: "painted this canvas",
          is_polar_yes_no: true,
          singular_exclusive_object: true,
          is_third_person_named_subject: true,
          queried_person: "Marco",
          attested_holders: ["Elena"],
          utterance_kind: "asserted_state_or_action",
          status: "exclusive_other_person_counter_evidence"
        }],
        must_abstain: true,
        final_answer: "Cannot confirm."
      }),
      "Did Marco paint this canvas?"
    );
    expect(polarBoundSubject).toBe("No — Elena (painted this canvas).");

    // 13. Preserves 1-character initials ("A. Chen" != "B. Chen") and avoids matching lowercase article "a"
    const initialMismatch = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [{
          queried_premise: "bought a car",
          is_polar_yes_no: false,
          singular_exclusive_object: false,
          is_third_person_named_subject: true,
          queried_person: "A. Chen",
          attested_holders: ["B. Chen"],
          utterance_kind: "asserted_state_or_action",
          status: "attested_for_queried_person"
        }],
        must_abstain: false,
        final_answer: "B. Chen bought a car."
      }),
      "What car did A. Chen buy?"
    );
    expect(initialMismatch).toContain("do not contain sufficient information to answer this question");

    const overwrittenInitialArticleTrap = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [{
          queried_premise: "bought a ticket",
          is_polar_yes_no: false,
          singular_exclusive_object: false,
          is_third_person_named_subject: true,
          queried_person: "A. Chen",
          attested_holders: ["A. Chen"],
          utterance_kind: "asserted_state_or_action",
          status: "attested_for_queried_person"
        }],
        must_abstain: false,
        final_answer: "A. Chen bought a sedan."
      }),
      "What car did B. Chen buy a ticket for?"
    );
    expect(overwrittenInitialArticleTrap).toContain("do not contain sufficient information to answer this question");

    const validInitialPass = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [{
          queried_premise: "traveled",
          is_polar_yes_no: false,
          singular_exclusive_object: false,
          is_third_person_named_subject: true,
          queried_person: "A. Chen",
          attested_holders: ["A. Chen"],
          utterance_kind: "asserted_state_or_action",
          status: "attested_for_queried_person"
        }],
        must_abstain: false,
        final_answer: "Kyoto."
      }),
      "Where did A. Chen travel?"
    );
    expect(validInitialPass).toBe("Kyoto.");

    // 14. Contiguous name-span matching rejects split "A" + "Chen" across "Did B. Chen buy ticket A?"
    const splitInitialTrap = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [{
          queried_premise: "bought ticket A",
          is_polar_yes_no: false,
          singular_exclusive_object: false,
          is_third_person_named_subject: true,
          queried_person: "A. Chen",
          attested_holders: ["A. Chen"],
          utterance_kind: "asserted_state_or_action",
          status: "attested_for_queried_person"
        }],
        must_abstain: false,
        final_answer: "A. Chen took route 5."
      }),
      "What route did B. Chen take to gate A?"
    );
    expect(splitInitialTrap).toContain("do not contain sufficient information to answer this question");

    // 15. Polar override preserves abstention when holder also appears in question (uncertain grammatical role)
    const bothInQuestionPolar = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [{
          queried_premise: "painted this canvas",
          is_polar_yes_no: true,
          singular_exclusive_object: true,
          is_third_person_named_subject: true,
          queried_person: "Elena",
          attested_holders: ["Marco"],
          utterance_kind: "asserted_state_or_action",
          status: "exclusive_other_person_counter_evidence"
        }],
        must_abstain: true,
        final_answer: "Cannot confirm whether Elena painted this canvas."
      }),
      "Did Marco paint this canvas for Elena?"
    );
    expect(bothInQuestionPolar).toBe("The provided memories do not contain sufficient information to answer this question for Elena.");
    expect(bothInQuestionPolar).not.toMatch(/^No\b/u);

    // 16. Symmetry guard: "Marco Rossi" matches shorter form "Marco" in question and preserves abstention
    const fullHolderInQuestionPolar = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [{
          queried_premise: "painted this canvas",
          is_polar_yes_no: true,
          singular_exclusive_object: true,
          is_third_person_named_subject: true,
          queried_person: "Elena",
          attested_holders: ["Marco Rossi"],
          utterance_kind: "asserted_state_or_action",
          status: "exclusive_other_person_counter_evidence"
        }],
        must_abstain: true,
        final_answer: "Cannot confirm whether Elena painted this canvas."
      }),
      "Did Marco paint this canvas for Elena?"
    );
    expect(fullHolderInQuestionPolar).toBe("The provided memories do not contain sufficient information to answer this question for Elena.");
    expect(fullHolderInQuestionPolar).not.toMatch(/^No\b/u);

    // 17. Bijection guard: ordered-subsequence "A. Ming Chen" matches "A. Chen" in question and preserves abstention
    const subseqHolderInQuestionPolar = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [{
          queried_premise: "painted this canvas",
          is_polar_yes_no: true,
          singular_exclusive_object: true,
          is_third_person_named_subject: true,
          queried_person: "Elena",
          attested_holders: ["A. Ming Chen"],
          utterance_kind: "asserted_state_or_action",
          status: "exclusive_other_person_counter_evidence"
        }],
        must_abstain: true,
        final_answer: "Cannot confirm whether Elena painted this canvas."
      }),
      "Did A. Chen paint this canvas for Elena?"
    );
    expect(subseqHolderInQuestionPolar).toBe("The provided memories do not contain sufficient information to answer this question for Elena.");
    expect(subseqHolderInQuestionPolar).not.toMatch(/^No\b/u);

    // 18. Bidirectional guard: 3-token "A. Ming Chen" in question matches 2-token "A. Chen" holder and preserves abstention
    const reverseSubseqHolderInQuestionPolar = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [{
          queried_premise: "painted this canvas",
          is_polar_yes_no: true,
          singular_exclusive_object: true,
          is_third_person_named_subject: true,
          queried_person: "Elena",
          attested_holders: ["A. Chen"],
          utterance_kind: "asserted_state_or_action",
          status: "exclusive_other_person_counter_evidence"
        }],
        must_abstain: true,
        final_answer: "Cannot confirm whether Elena painted this canvas."
      }),
      "Did A. Ming Chen paint this canvas for Elena?"
    );
    expect(reverseSubseqHolderInQuestionPolar).toBe("The provided memories do not contain sufficient information to answer this question for Elena.");
    expect(reverseSubseqHolderInQuestionPolar).not.toMatch(/^No\b/u);
  });

  it("enforces Wave E ledger rules: qualifying_operands schema ordering, conjunction soundness, witnessed_referent=none, non-polar guard, and clean abstention", () => {
    expect(ANSWER_SYSTEM_UNIVERSAL).not.toContain("utterance_kind");
    const operandsIdx = ANSWER_SYSTEM_UNIVERSAL.indexOf('"qualifying_operands"');
    const reasonIdx = ANSWER_SYSTEM_UNIVERSAL.indexOf('"reasoning_and_math"');
    const checksIdx = ANSWER_SYSTEM_UNIVERSAL.indexOf('"premise_checks"');
    expect(operandsIdx).toBeGreaterThan(-1);
    expect(reasonIdx).toBeGreaterThan(operandsIdx);
    expect(checksIdx).toBeGreaterThan(reasonIdx);
    expect(ANSWER_SYSTEM_UNIVERSAL).toContain('"witnessed_referent"');
    expect(ANSWER_SYSTEM_UNIVERSAL).toContain("unsupported_conjunction_or_missing");
    expect(ANSWER_SYSTEM_UNIVERSAL).toContain("grounded_inference_for_queried_person");
    expect(ANSWER_SYSTEM_UNIVERSAL).not.toMatch(/Sweden|Xenoblade|Nintendo|Switch|PlayStation|Xbox|Plesiosaur|Caroline|Melanie|Marley|Joanna|Nate|\bJon\b|Gina|\bACL\b/u);

    // 2-check conjunction [supported_for_queried_person, unsupported_conjunction_or_missing] forces clean abstention without leaking final_answer
    const splitConjunction = extractReaderFinalAnswer(
      JSON.stringify({
        qualifying_operands: [{ operand: "Burr espresso grinder", memory_ref: "M1", speaker: "user", status: "qualifying" }],
        reasoning_and_math: "User owns a burr grinder, but second required ongoing process check was never attested.",
        premise_checks: [
          { queried_premise: "owns coffee equipment", is_polar_yes_no: false, singular_exclusive_object: false, is_third_person_named_subject: false, queried_person: "user", witnessed_referent: "user", attested_holders: ["user"], status: "supported_for_queried_person" },
          { queried_premise: "since starting barista course", is_polar_yes_no: false, singular_exclusive_object: false, is_third_person_named_subject: false, queried_person: "user", witnessed_referent: "none", attested_holders: [], status: "unsupported_conjunction_or_missing" }
        ],
        must_abstain: false,
        final_answer: "Using medium-roast beans since starting the barista course."
      }),
      "What beans have I been using since starting my barista course?"
    );
    expect(splitConjunction).toBe("The provided memories do not contain sufficient information to answer this question.");
    expect(splitConjunction).not.toContain("medium-roast");

    // Recommendation/advice grounded in user items does not abstain
    const recommendation = extractReaderFinalAnswer(
      JSON.stringify({
        qualifying_operands: [{ operand: "Fresh basil and chickpeas", memory_ref: "M2", speaker: "user", status: "qualifying" }],
        reasoning_and_math: "1. Fresh basil and chickpeas match user's pantry without mushrooms.",
        premise_checks: [{ queried_premise: "has user pantry ingredients", is_polar_yes_no: false, singular_exclusive_object: false, is_third_person_named_subject: false, queried_person: "user", witnessed_referent: "user", attested_holders: ["user"], status: "grounded_inference_for_queried_person" }],
        must_abstain: false,
        final_answer: "Make a warm chickpea and basil skillet, leaving out mushrooms."
      }),
      "What should I cook tonight?"
    );
    expect(recommendation).toBe("Make a warm chickpea and basil skillet, leaving out mushrooms.");

    // Directed actor X -> Y succeeds when X is queried_person and attested holder
    const directedActor = extractReaderFinalAnswer(
      JSON.stringify({
        reasoning_and_math: "Iris specifically recommended this handbook to Julian.",
        premise_checks: [{ queried_premise: "Iris recommended a book to Julian", is_polar_yes_no: false, singular_exclusive_object: false, is_third_person_named_subject: true, queried_person: "Iris", witnessed_referent: "Iris", attested_holders: ["Iris"], status: "supported_for_queried_person" }],
        must_abstain: false,
        final_answer: "The Coastal Field Guide."
      }),
      "What book did Iris recommend to Julian?"
    );
    expect(directedActor).toBe("The Coastal Field Guide.");

    // Unqueried bystander holding premise (queried_person="Lena", attested_holders=["Noah"]) forces holder-specific abstention without leaking Green hull
    const bystander = extractReaderFinalAnswer(
      JSON.stringify({
        reasoning_and_math: "Noah owns the kayak, not Lena.",
        premise_checks: [{ queried_premise: "owns a touring kayak", is_polar_yes_no: false, singular_exclusive_object: false, is_third_person_named_subject: true, queried_person: "Lena", witnessed_referent: "none", attested_holders: ["Noah"], status: "only_other_person_or_friend" }],
        must_abstain: false,
        final_answer: "Green hull."
      }),
      "What color is Lena's touring kayak?"
    );
    expect(bystander).toBe("The provided memories do not contain sufficient information to answer this question for Lena.");
    expect(bystander).not.toContain("Green hull");

    // Non-polar wh-question blocks is_polar_yes_no=true "No — ..." override and emits clean holder-specific abstention
    const nonPolarGuarded = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [{
          queried_premise: "type of paint Elena used",
          is_polar_yes_no: true,
          singular_exclusive_object: true,
          is_third_person_named_subject: true,
          queried_person: "Elena",
          witnessed_referent: "Marco",
          attested_holders: ["Marco"],
          status: "exclusive_other_person_counter_evidence"
        }],
        must_abstain: true,
        final_answer: "Marco used watercolor."
      }),
      "What type of paint did Elena use on the mural?"
    );
    expect(nonPolarGuarded).toBe("The provided memories do not contain sufficient information to answer this question for Elena.");
    expect(nonPolarGuarded).not.toMatch(/^No\b/u);

    // witnessed_referent="none" forces abstention even when status="supported_for_queried_person" and must_abstain=false
    const noneReferent = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [{
          queried_premise: "started piano lessons",
          is_polar_yes_no: false,
          singular_exclusive_object: false,
          is_third_person_named_subject: true,
          queried_person: "Nora",
          witnessed_referent: "none",
          attested_holders: ["Nora"],
          status: "supported_for_queried_person"
        }],
        must_abstain: false,
        final_answer: "On Thursdays."
      }),
      "When did Nora start piano lessons?"
    );
    expect(noneReferent).toBe("The provided memories do not contain sufficient information to answer this question for Nora.");

    // (a) Single-check witnessed_referent="none" with qualifying_operands preserves final_answer, whereas 2-check conjunction with clause-2 "none" forces abstention
    const noneReferentWithOperands = extractReaderFinalAnswer(
      JSON.stringify({
        qualifying_operands: [{ operand: "3 notebooks", memory_ref: "M1", speaker: "user", status: "qualifying" }],
        premise_checks: [{
          queried_premise: "count of notebooks bought",
          is_polar_yes_no: false,
          singular_exclusive_object: false,
          is_third_person_named_subject: false,
          queried_person: "user",
          witnessed_referent: "none",
          attested_holders: ["user"],
          status: "supported_for_queried_person"
        }],
        must_abstain: false,
        final_answer: "3 notebooks in total."
      }),
      "How many notebooks did I buy?"
    );
    expect(noneReferentWithOperands).toBe("3 notebooks in total.");

    const multiCheckNoneMaskedByOperands = extractReaderFinalAnswer(
      JSON.stringify({
        qualifying_operands: [{ operand: "Burr grinder", memory_ref: "M1", speaker: "user", status: "qualifying" }],
        premise_checks: [
          {
            queried_premise: "owns coffee equipment",
            is_polar_yes_no: false,
            singular_exclusive_object: false,
            is_third_person_named_subject: false,
            queried_person: "user",
            witnessed_referent: "Burr grinder",
            attested_holders: ["user"],
            status: "supported_for_queried_person"
          },
          {
            queried_premise: "missing second premise",
            is_polar_yes_no: false,
            singular_exclusive_object: false,
            is_third_person_named_subject: false,
            queried_person: "user",
            witnessed_referent: "none",
            attested_holders: [],
            status: "supported_for_queried_person"
          }
        ],
        must_abstain: false,
        final_answer: "Medium-roast beans."
      }),
      "What beans have I been using?"
    );
    expect(multiCheckNoneMaskedByOperands).toBe("The provided memories do not contain sufficient information to answer this question.");

    // (b) Two legitimate singular_exclusive_object clauses with distinct referents preserve final_answer
    const dualExclusiveConjunction = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [
          {
            queried_premise: "where Marco bought his guitar",
            is_polar_yes_no: false,
            singular_exclusive_object: true,
            is_third_person_named_subject: true,
            queried_person: "Marco",
            witnessed_referent: "guitar",
            attested_holders: ["Marco"],
            status: "supported_for_queried_person"
          },
          {
            queried_premise: "where Marco bought his amplifier",
            is_polar_yes_no: false,
            singular_exclusive_object: true,
            is_third_person_named_subject: true,
            queried_person: "Marco",
            witnessed_referent: "amplifier",
            attested_holders: ["Marco"],
            status: "supported_for_queried_person"
          }
        ],
        must_abstain: false,
        final_answer: "He bought the guitar downtown and the amplifier online."
      }),
      "Where did Marco buy his guitar and where did he buy his amplifier?"
    );
    expect(dualExclusiveConjunction).toBe("He bought the guitar downtown and the amplifier online.");

    // (c) Polar counter-evidence on must_abstain=false returns canonical counter-holder override unconditionally and keeps must_abstain=true strict
    const polarUnflaggedBound = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [{
          queried_premise: "made the black and white bowl",
          is_polar_yes_no: false,
          singular_exclusive_object: true,
          is_third_person_named_subject: true,
          queried_person: "Marco",
          witnessed_referent: "Elena",
          attested_holders: ["Elena"],
          status: "exclusive_other_person_counter_evidence"
        }],
        must_abstain: false,
        final_answer: "No, Elena made the black and white bowl."
      }),
      "Did Marco make the black and white bowl?"
    );
    expect(polarUnflaggedBound).toBe("No — Elena (made the black and white bowl).");

    const polarUnflaggedMisleading = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [{
          queried_premise: "made the black and white bowl",
          is_polar_yes_no: false,
          singular_exclusive_object: true,
          is_third_person_named_subject: true,
          queried_person: "Marco",
          witnessed_referent: "Elena",
          attested_holders: ["Elena"],
          status: "exclusive_other_person_counter_evidence"
        }],
        must_abstain: false,
        final_answer: "Marco made the black and white bowl. Elena was there."
      }),
      "Did Marco make the black and white bowl?"
    );
    expect(polarUnflaggedMisleading).toBe("No — Elena (made the black and white bowl).");

    // 2-check ledger [validPolarCounterCheck, nonPolarCheck(witnessed_referent="none")] still forces abstention even with qualifying_operands
    const polarPlusMissingSecondCheck = extractReaderFinalAnswer(
      JSON.stringify({
        qualifying_operands: [{ operand: "Elena's bowl", memory_ref: "M1", speaker: "user", status: "qualifying" }],
        premise_checks: [
          {
            queried_premise: "made the black and white bowl",
            is_polar_yes_no: true,
            singular_exclusive_object: true,
            is_third_person_named_subject: true,
            queried_person: "Marco",
            witnessed_referent: "Elena",
            attested_holders: ["Elena"],
            status: "exclusive_other_person_counter_evidence"
          },
          {
            queried_premise: "exhibited in gallery",
            is_polar_yes_no: false,
            singular_exclusive_object: false,
            is_third_person_named_subject: true,
            queried_person: "Marco",
            witnessed_referent: "none",
            attested_holders: [],
            status: "supported_for_queried_person"
          }
        ],
        must_abstain: false,
        final_answer: "No, Elena made it and displayed it in a gallery."
      }),
      "Did Marco make the black and white bowl?"
    );
    expect(polarPlusMissingSecondCheck).toBe("The provided memories do not contain sufficient information to answer this question for Marco.");

    const polarUnflaggedContradictionRepaired = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [{
          queried_premise: "made the black and white bowl",
          is_polar_yes_no: false,
          singular_exclusive_object: true,
          is_third_person_named_subject: true,
          queried_person: "Marco",
          witnessed_referent: "Elena",
          attested_holders: ["Elena"],
          status: "exclusive_other_person_counter_evidence"
        }],
        must_abstain: false,
        final_answer: "Yes, Marco made the black and white bowl."
      }),
      "Did Marco make the black and white bowl?"
    );
    expect(polarUnflaggedContradictionRepaired).toBe("No — Elena (made the black and white bowl).");

    const polarAbstainStillRequiresFlag = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [{
          queried_premise: "made the black and white bowl",
          is_polar_yes_no: false,
          singular_exclusive_object: true,
          is_third_person_named_subject: true,
          queried_person: "Marco",
          witnessed_referent: "Elena",
          attested_holders: ["Elena"],
          status: "exclusive_other_person_counter_evidence"
        }],
        must_abstain: true,
        final_answer: "Cannot determine."
      }),
      "Did Marco make the black and white bowl?"
    );
    expect(polarAbstainStillRequiresFlag).toBe("The provided memories do not contain sufficient information to answer this question for Marco.");

    const polarUnflaggedUnbound = extractReaderFinalAnswer(
      JSON.stringify({
        premise_checks: [{
          queried_premise: "bought the ceramic pitcher",
          is_polar_yes_no: false,
          singular_exclusive_object: true,
          is_third_person_named_subject: true,
          queried_person: "Marco",
          witnessed_referent: "Elena",
          attested_holders: ["Elena"],
          status: "exclusive_other_person_counter_evidence"
        }],
        must_abstain: false,
        final_answer: "No, Elena bought the ceramic pitcher."
      }),
      "Did Marco make the black and white bowl?"
    );
    expect(polarUnflaggedUnbound).toBe("The provided memories do not contain sufficient information to answer this question for Marco.");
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

  it("enforces positive polar evidence (ES/CJK wh vs yes/no), sentence-level abstention leak scrub, and split excluded_other_person/excluded_wrong_date", () => {
    expect(ANSWER_SYSTEM_UNIVERSAL).toContain("excluded_other_person");
    expect(ANSWER_SYSTEM_UNIVERSAL).toContain("excluded_wrong_date");
    expect(ANSWER_SYSTEM_UNIVERSAL).toContain('"question_language":string');
    expect(ANSWER_SYSTEM_UNIVERSAL).not.toContain("post-breakup");

    const fakePolarCheck = [{
      queried_premise: "painted this canvas",
      is_polar_yes_no: true,
      singular_exclusive_object: true,
      is_third_person_named_subject: true,
      queried_person: "Marco",
      witnessed_referent: "Elena",
      attested_holders: ["Elena"],
      status: "exclusive_other_person_counter_evidence"
    }];
    const rawReply = JSON.stringify({
      premise_checks: fakePolarCheck,
      must_abstain: true,
      final_answer: "Elena painted it."
    });

    // Non-polar Spanish ¿Qué..., prepositional ¿Con qué..., English prepositional wh, and CJK wh-in-situ preserve abstention
    const esWh = extractReaderFinalAnswer(rawReply, "¿Qué pintó Marco?");
    expect(esWh).toBe(
      "Los recuerdos proporcionados no contienen información suficiente para responder esta pregunta sobre Marco."
    );
    expect(esWh).not.toMatch(/^No\b/u);

    const esPrepWh = extractReaderFinalAnswer(rawReply, "¿Con qué herramienta pintó Marco este cuadro?");
    expect(esPrepWh).toBe(
      "Los recuerdos proporcionados no contienen información suficiente para responder esta pregunta sobre Marco."
    );
    expect(esPrepWh).not.toMatch(/^No\b/u);

    const esEmbeddedWh = extractReaderFinalAnswer(rawReply, "¿Puedes decirme cuándo pintó Marco este lienzo?");
    expect(esEmbeddedWh).toBe(
      "Los recuerdos proporcionados no contienen información suficiente para responder esta pregunta sobre Marco."
    );
    expect(esEmbeddedWh).not.toMatch(/^No\b/u);

    const enPrepWh = extractReaderFinalAnswer(rawReply, "With what brush did Marco paint this canvas?");
    expect(enPrepWh).toBe("The provided memories do not contain sufficient information to answer this question for Marco.");
    expect(enPrepWh).not.toMatch(/^No\b/u);

    const zhWh = extractReaderFinalAnswer(rawReply, "Marco 在哪里买了这幅画？");
    expect(zhWh).toBe("提供的记忆中没有关于Marco回答此问题的足够信息。");
    expect(zhWh).not.toMatch(/^No\b/u);

    const indirectEmbeddedWh = extractReaderFinalAnswer(
      rawReply,
      "Could you tell me what Marco painted on this canvas?"
    );
    expect(indirectEmbeddedWh).toBe(
      "The provided memories do not contain sufficient information to answer this question for Marco."
    );
    expect(indirectEmbeddedWh).not.toMatch(/^No\b/u);

    const epistemicEmbeddedWhen = extractReaderFinalAnswer(
      rawReply,
      "Do you know when Marco painted this canvas?"
    );
    expect(epistemicEmbeddedWhen).toBe(
      "The provided memories do not contain sufficient information to answer this question for Marco."
    );
    expect(epistemicEmbeddedWhen).not.toMatch(/^No\b/u);

    const askedEmbeddedWhere = extractReaderFinalAnswer(
      rawReply,
      "Did Elena ask where Marco lives?"
    );
    expect(askedEmbeddedWhere).toBe(
      "The provided memories do not contain sufficient information to answer this question for Marco."
    );
    expect(askedEmbeddedWhere).not.toMatch(/^No\b/u);

    const interveningAdverbWhen = extractReaderFinalAnswer(
      rawReply,
      "Do you remember exactly when Marco painted this canvas?"
    );
    expect(interveningAdverbWhen).toBe(
      "The provided memories do not contain sufficient information to answer this question for Marco."
    );
    expect(interveningAdverbWhen).not.toMatch(/^No\b/u);

    // Valid polar Spanish ¿Pintó..., CJK ...吗？, and English/Spanish polar questions with adverbial modifiers or matching premise allow polar counter-attribution; mismatched premises preserve abstention
    const esPolarReply = JSON.stringify({
      premise_checks: [{ ...fakePolarCheck[0], queried_premise: "pintó este lienzo" }],
      must_abstain: true,
      final_answer: "Elena lo pintó."
    });
    const zhPolarReply = JSON.stringify({
      premise_checks: [{ ...fakePolarCheck[0], queried_premise: "画了这幅画" }],
      must_abstain: true,
      final_answer: "是Elena画的。"
    });
    const frPolarReply = JSON.stringify({
      premise_checks: [{ ...fakePolarCheck[0], queried_premise: "a peint cette toile" }],
      must_abstain: true,
      final_answer: "Elena l'a peint."
    });
    expect(extractReaderFinalAnswer(esPolarReply, "¿Pintó Marco este lienzo?")).toBe("No — Elena (pintó este lienzo).");
    expect(extractReaderFinalAnswer(zhPolarReply, "这幅画是Marco画的吗？")).toBe("不是 — Elena (画了这幅画)。");
    expect(extractReaderFinalAnswer(frPolarReply, "Est-ce que Marco a peint cette toile ?")).toBe("Non — Elena (a peint cette toile).");
    expect(extractReaderFinalAnswer(rawReply, "Did Marco paint this canvas when he lived in Rome?")).toBe(
      "No — Elena (painted this canvas)."
    );
    expect(extractReaderFinalAnswer(rawReply, "Did Marco paint this canvas for a showcase when he lived in Rome?")).toBe(
      "No — Elena (painted this canvas)."
    );
    expect(extractReaderFinalAnswer(esPolarReply, "¿Pintó Marco este lienzo cuando vivía en Roma?")).toBe(
      "No — Elena (pintó este lienzo)."
    );
    expect(extractReaderFinalAnswer(rawReply, "Did Marco buy ‘What Dreams May Come’?")).toBe(
      "The provided memories do not contain sufficient information to answer this question for Marco."
    );
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ ...fakePolarCheck[0], queried_premise: "painted ‘What Dreams May Come’" }],
          must_abstain: true,
          final_answer: "Elena painted it."
        }),
        "Did Marco buy ‘What Dreams May Come’?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question for Marco.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ ...fakePolarCheck[0], queried_premise: "bought ‘What Dreams May Come’" }],
          must_abstain: true,
          final_answer: "Elena bought it."
        }),
        "Did Marco buy ‘What Dreams May Come’?"
      )
    ).toBe("No — Elena (bought ‘What Dreams May Come’).");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ ...fakePolarCheck[0], queried_premise: "painted this ceramic canvas" }],
          must_abstain: true,
          final_answer: "Elena painted it."
        }),
        "Did Marco buy this ceramic canvas?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question for Marco.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ ...fakePolarCheck[0], queried_premise: "this ceramic canvas" }],
          must_abstain: true,
          final_answer: "Elena had it."
        }),
        "Did Marco buy this ceramic canvas?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question for Marco.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ ...fakePolarCheck[0], queried_premise: "bought this ceramic canvas" }],
          must_abstain: true,
          final_answer: "Elena bought it."
        }),
        "Did Marco buy this ceramic canvas?"
      )
    ).toBe("No — Elena (bought this ceramic canvas).");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ ...fakePolarCheck[0], queried_premise: "bought ‘The Woman’" }],
          must_abstain: true,
          final_answer: "Elena bought it."
        }),
        "Did Marco buy ‘The Woman in Black’?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question for Marco.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ ...fakePolarCheck[0], queried_premise: "bought ‘The Woman in Black’" }],
          must_abstain: true,
          final_answer: "Elena bought it."
        }),
        "Did Marco buy ‘The Woman in Black’?"
      )
    ).toBe("No — Elena (bought ‘The Woman in Black’).");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ ...fakePolarCheck[0], queried_premise: "bought ‘War and Love’" }],
          must_abstain: true,
          final_answer: "Elena bought it."
        }),
        "Did Marco buy ‘Love and War’?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question for Marco.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ ...fakePolarCheck[0], queried_premise: "bought ‘Love and War’" }],
          must_abstain: true,
          final_answer: "Elena bought it."
        }),
        "Did Marco buy ‘Love and War’?"
      )
    ).toBe("No — Elena (bought ‘Love and War’).");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ ...fakePolarCheck[0], queried_premise: "played the lead" }],
          must_abstain: true,
          final_answer: "Elena played the lead."
        }),
        "Did Marco play the lead in ‘Love and War’?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question for Marco.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ ...fakePolarCheck[0], queried_premise: "played the lead in ‘Love and War’" }],
          must_abstain: true,
          final_answer: "Elena played the lead."
        }),
        "Did Marco play the lead in ‘Love and War’?"
      )
    ).toBe("No — Elena (played the lead in ‘Love and War’).");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ ...fakePolarCheck[0], queried_premise: "bought ‘A Writer’s Room’" }],
          must_abstain: true,
          final_answer: "Elena bought it."
        }),
        "Did Marco buy ‘A Writer’s Room in Paris’?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question for Marco.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ ...fakePolarCheck[0], queried_premise: "bought ‘A Writer’s Room in Paris’" }],
          must_abstain: true,
          final_answer: "Elena bought it."
        }),
        "Did Marco buy ‘A Writer’s Room in Paris’?"
      )
    ).toBe("No — Elena (bought ‘A Writer’s Room in Paris’).");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ ...fakePolarCheck[0], queried_premise: "bought ‘The Writers’ Room’" }],
          must_abstain: true,
          final_answer: "Elena bought it."
        }),
        "Did Marco buy ‘The Writers’ Room in Paris’?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question for Marco.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ ...fakePolarCheck[0], queried_premise: "bought ‘The Writers’ Room in Paris’" }],
          must_abstain: true,
          final_answer: "Elena bought it."
        }),
        "Did Marco buy ‘The Writers’ Room in Paris’?"
      )
    ).toBe("No — Elena (bought ‘The Writers’ Room in Paris’).");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ ...fakePolarCheck[0], queried_premise: "compared ‘The Writers’ Room’ and ‘A Writer’s Life’" }],
          must_abstain: true,
          final_answer: "Elena compared them."
        }),
        "Did Marco compare ‘The Writers’ Room’ and ‘A Writer’s Life’?"
      )
    ).toBe("No — Elena (compared ‘The Writers’ Room’ and ‘A Writer’s Life’).");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ ...fakePolarCheck[0], queried_premise: 'bought "Love and War" at the publishers\' sale' }],
          must_abstain: true,
          final_answer: "Elena bought it."
        }),
        "Did Marco buy ‘Love and War’ at the publishers’ sale?"
      )
    ).toBe('No — Elena (bought "Love and War" at the publishers\' sale).');
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ ...fakePolarCheck[0], queried_premise: "bought ‘The Writers’ room’" }],
          must_abstain: true,
          final_answer: "Elena bought it."
        }),
        "Did Marco buy ‘The Writers’ room in Paris’?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question for Marco.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ ...fakePolarCheck[0], queried_premise: "bought ‘The Writers’ room in Paris’" }],
          must_abstain: true,
          final_answer: "Elena bought it."
        }),
        "Did Marco buy ‘The Writers’ room in Paris’?"
      )
    ).toBe("No — Elena (bought ‘The Writers’ room in Paris’).");
    for (const [premise, question, expected] of [
      ["bought ‘War or Peace’", "Did Marco buy ‘War and Peace’?", "The provided memories do not contain sufficient information to answer this question for Marco."],
      ["bought ‘War and Peace’", "Did Marco buy ‘War and Peace’?", "No — Elena (bought ‘War and Peace’)."],
      ["watched ‘A Room’", "Did Marco watch ‘The Room’?", "The provided memories do not contain sufficient information to answer this question for Marco."],
      ["watched ‘Room’", "Did Marco watch ‘The Room’?", "The provided memories do not contain sufficient information to answer this question for Marco."],
      ["watched ‘The Room’", "Did Marco watch ‘The Room’?", "No — Elena (watched ‘The Room’)."],
      ["watched ‘Dune 1’", "Did Marco watch ‘Dune 2’?", "The provided memories do not contain sufficient information to answer this question for Marco."],
      ["watched ‘Dune 2’", "Did Marco watch ‘Dune 2’?", "No — Elena (watched ‘Dune 2’)."],
      ["went without tea", "Did Marco go with tea?", "The provided memories do not contain sufficient information to answer this question for Marco."],
      ["watched ‘Flying’", "Did Marco watch ‘Fly’?", "The provided memories do not contain sufficient information to answer this question for Marco."],
      ["watched ‘Fly’", "Did Marco watch ‘Fly’?", "No — Elena (watched ‘Fly’)."],
      ["bought ‘雨后’", "Did Marco buy ‘雨以后’?", "The provided memories do not contain sufficient information to answer this question for Marco."],
      ["bought ‘雨以后’", "Did Marco buy ‘雨以后’?", "No — Elena (bought ‘雨以后’)."],
      ["bought ‘2020年后’", "Did Marco buy ‘2020年以后’?", "The provided memories do not contain sufficient information to answer this question for Marco."],
      ["bought ‘2020年以后’", "Did Marco buy ‘2020年以后’?", "No — Elena (bought ‘2020年以后’)."]
    ] as const) {
      expect(
        extractReaderFinalAnswer(
          JSON.stringify({
            premise_checks: [{ ...fakePolarCheck[0], queried_premise: premise }],
            must_abstain: true,
            final_answer: "Elena did it."
          }),
          question
        )
      ).toBe(expected);
    }
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{
            queried_premise: "买了那幅画",
            is_polar_yes_no: true,
            singular_exclusive_object: true,
            is_third_person_named_subject: true,
            queried_person: "王",
            attested_holders: ["李"],
            status: "exclusive_other_person_counter_evidence"
          }],
          must_abstain: true,
          final_answer: "是李买的。"
        }),
        "王买了那幅画吗？"
      )
    ).toBe("不是 — 李 (买了那幅画)。");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{
            queried_premise: "买了那幅画",
            is_polar_yes_no: true,
            singular_exclusive_object: true,
            is_third_person_named_subject: true,
            queried_person: "王",
            attested_holders: ["李"],
            status: "exclusive_other_person_counter_evidence"
          }],
          must_abstain: false,
          question_language: "zh",
          final_answer: "不是，是李买的。"
        }),
        "王买了那幅画吗？"
      )
    ).toBe("不是 — 李 (买了那幅画)。");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{
            queried_premise: "买了那幅画",
            is_polar_yes_no: true,
            singular_exclusive_object: true,
            is_third_person_named_subject: true,
            queried_person: "Christopher Johnson",
            attested_holders: ["李"],
            status: "exclusive_other_person_counter_evidence"
          }],
          must_abstain: false,
          question_language: "zh",
          final_answer: "不是，是李买的。"
        }),
        "Christopher Johnson 买了那幅画吗？"
      )
    ).toBe("不是 — 李 (买了那幅画)。");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{
            queried_premise: "买了另一幅画",
            is_polar_yes_no: true,
            singular_exclusive_object: true,
            is_third_person_named_subject: true,
            queried_person: "Christopher Johnson",
            attested_holders: ["李"],
            status: "exclusive_other_person_counter_evidence"
          }],
          must_abstain: true,
          question_language: "zh",
          final_answer: "不知道。"
        }),
        "Christopher Johnson 买了那幅画吗？"
      )
    ).toBe("提供的记忆中没有关于Christopher Johnson回答此问题的足够信息。");
    for (const questionLanguage of ["en", "zh"] as const) {
      expect(
        extractReaderFinalAnswer(
          JSON.stringify({
            premise_checks: [{
              queried_premise: "visited 北京市海淀区中关村",
              is_polar_yes_no: true,
              singular_exclusive_object: true,
              is_third_person_named_subject: true,
              queried_person: "Christopher Johnson",
              attested_holders: ["李"],
              status: "exclusive_other_person_counter_evidence"
            }],
            must_abstain: true,
            question_language: questionLanguage,
            final_answer: "Li visited instead."
          }),
          "Did Christopher Johnson visit 北京市海淀区中关村?"
        )
      ).toBe("No — 李 (visited 北京市海淀区中关村).");
    }
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{
            queried_premise: "visited another place",
            is_polar_yes_no: true,
            singular_exclusive_object: true,
            is_third_person_named_subject: true,
            queried_person: "Christopher Johnson",
            attested_holders: ["李"],
            status: "exclusive_other_person_counter_evidence"
          }],
          must_abstain: true,
          question_language: "en",
          final_answer: "Unknown."
        }),
        "Did Christopher Johnson visit 北京市海淀区中关村?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question for Christopher Johnson.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{
            queried_premise: "visited another place",
            is_polar_yes_no: false,
            singular_exclusive_object: false,
            is_third_person_named_subject: true,
            queried_person: "Christopher Johnson",
            attested_holders: ["李"],
            status: "only_other_person_or_friend"
          }],
          must_abstain: true,
          question_language: "en",
          final_answer: "Unknown."
        }),
        "Christopher Johnson visited 北京市海淀区中关村?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question for Christopher Johnson.");
    for (const questionLanguage of ["en", "ko"] as const) {
      expect(
        extractReaderFinalAnswer(
          JSON.stringify({
            premise_checks: [{
              queried_premise: "visited 서울특별시 종로구 세종로",
              is_polar_yes_no: true,
              singular_exclusive_object: true,
              is_third_person_named_subject: true,
              queried_person: "Christopher Johnson",
              attested_holders: ["李"],
              status: "exclusive_other_person_counter_evidence"
            }],
            must_abstain: true,
            question_language: questionLanguage,
            final_answer: "Li visited instead."
          }),
          "Did Christopher Johnson visit 서울특별시 종로구 세종로?"
        )
      ).toBe("No — 李 (visited 서울특별시 종로구 세종로).");
    }
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{
            queried_premise: "visited another place",
            is_polar_yes_no: true,
            singular_exclusive_object: true,
            is_third_person_named_subject: true,
            queried_person: "Christopher Johnson",
            attested_holders: ["李"],
            status: "exclusive_other_person_counter_evidence"
          }],
          must_abstain: true,
          question_language: "en",
          final_answer: "Unknown."
        }),
        "Did Christopher Johnson visit 서울특별시 종로구 세종로?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question for Christopher Johnson.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [],
          must_abstain: true,
          question_language: "en",
          final_answer: "Unknown."
        }),
        "Did I visit さいたま市中央区?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{
            queried_premise: "missing premise",
            is_polar_yes_no: true,
            singular_exclusive_object: true,
            is_third_person_named_subject: true,
            queried_person: "Christopher Johnson",
            attested_holders: ["이"],
            status: "only_other_person_or_friend"
          }],
          must_abstain: true,
          question_language: "ko",
          final_answer: "모릅니다."
        }),
        "Christopher Johnson은 그 그림을 샀습니까?"
      )
    ).toBe("제공된 기억에는 Christopher Johnson에 관한 이 질문에 답하기에 충분한 정보가 없습니다.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{
            queried_premise: "missing premise",
            is_polar_yes_no: true,
            singular_exclusive_object: true,
            is_third_person_named_subject: true,
            queried_person: "Christopher Johnson",
            attested_holders: ["이"],
            status: "only_other_person_or_friend"
          }],
          must_abstain: true,
          question_language: "ko",
          final_answer: "모릅니다."
        }),
        "Christopher Johnson에게 그 그림을 줬습니까?"
      )
    ).toBe("제공된 기억에는 Christopher Johnson에 관한 이 질문에 답하기에 충분한 정보가 없습니다.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{
            queried_premise: "그 그림을 샀다",
            is_polar_yes_no: true,
            singular_exclusive_object: true,
            is_third_person_named_subject: true,
            queried_person: "Christopher Johnson",
            attested_holders: ["이"],
            status: "exclusive_other_person_counter_evidence"
          }],
          must_abstain: true,
          question_language: "ko",
          final_answer: "아닙니다."
        })
      )
    ).toBe("아니요 — 이 (그 그림을 샀다).");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{
            queried_premise: "bought that painting",
            is_polar_yes_no: true,
            singular_exclusive_object: true,
            is_third_person_named_subject: true,
            queried_person: "Christopher Johnson",
            attested_holders: ["이"],
            status: "exclusive_other_person_counter_evidence"
          }],
          must_abstain: true,
          question_language: "ko",
          final_answer: "모릅니다."
        }),
        "Did Christopher Johnson buy that painting?"
      )
    ).toBe("No — 이 (bought that painting).");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{
            queried_premise: "写了《春雨》",
            is_polar_yes_no: true,
            singular_exclusive_object: true,
            is_third_person_named_subject: true,
            queried_person: "王",
            attested_holders: ["李"],
            status: "exclusive_other_person_counter_evidence"
          }],
          must_abstain: true,
          final_answer: "是李写的。"
        }),
        "《春雨》是王写的吗？"
      )
    ).toBe("不是 — 李 (写了《春雨》)。");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{
            queried_premise: "写了《雨春》",
            is_polar_yes_no: true,
            singular_exclusive_object: true,
            is_third_person_named_subject: true,
            queried_person: "王",
            attested_holders: ["李"],
            status: "exclusive_other_person_counter_evidence"
          }],
          must_abstain: true,
          final_answer: "是李写的。"
        }),
        "《春雨》是王写的吗？"
      )
    ).toBe("提供的记忆中没有关于王回答此问题的足够信息。");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{
            queried_premise: "2021年写了《春雨》",
            is_polar_yes_no: true,
            singular_exclusive_object: true,
            is_third_person_named_subject: true,
            queried_person: "王",
            attested_holders: ["李"],
            status: "exclusive_other_person_counter_evidence"
          }],
          must_abstain: true,
          final_answer: "是李写的。"
        }),
        "《春雨》是王在2020年写的吗？"
      )
    ).toBe("提供的记忆中没有关于王回答此问题的足够信息。");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{
            queried_premise: "2020年写了《春雨》",
            is_polar_yes_no: true,
            singular_exclusive_object: true,
            is_third_person_named_subject: true,
            queried_person: "王",
            attested_holders: ["李"],
            status: "exclusive_other_person_counter_evidence"
          }],
          must_abstain: true,
          final_answer: "是李写的。"
        }),
        "《春雨》是王在2020年写的吗？"
      )
    ).toBe("不是 — 李 (2020年写了《春雨》)。");
    for (const [premise, question, expected] of [
      ["2020年写了《春雨2》", "《春雨2》是王在2020年写的吗？", "不是 — 李 (2020年写了《春雨2》)。"],
      ["2021年写了《春雨2》", "《春雨2》是王在2020年写的吗？", "提供的记忆中没有关于王回答此问题的足够信息。"],
      ["2月第3次演出了《春雨》", "王第2次在3月演出《春雨》了吗？", "提供的记忆中没有关于王回答此问题的足够信息。"],
      ["第2次在3月演出了《春雨》", "王第2次在3月演出《春雨》了吗？", "不是 — 李 (第2次在3月演出了《春雨》)。"],
      ["3月第2次演出了《春雨》", "王第2次在3月演出《春雨》了吗？", "不是 — 李 (3月第2次演出了《春雨》)。"],
      ["2021年而不是2020年写了《春雨》", "《春雨》是王在2020年而不是2021年写的吗？", "提供的记忆中没有关于王回答此问题的足够信息。"],
      ["不是2020年而是2021年写了《春雨》", "《春雨》是王在2020年而不是2021年写的吗？", "提供的记忆中没有关于王回答此问题的足够信息。"],
      ["2020年而不是2021年写了《春雨》", "《春雨》是王在2020年而不是2021年写的吗？", "不是 — 李 (2020年而不是2021年写了《春雨》)。"],
      ["不是2021年而是2020年写了《春雨》", "《春雨》是王在2020年而不是2021年写的吗？", "提供的记忆中没有关于王回答此问题的足够信息。"],
      ["2020 年写了《春雨》", "《春雨》是王在2020年写的吗？", "不是 — 李 (2020 年写了《春雨》)。"],
      ["2020年之前而不是2020年之后写了《春雨》", "《春雨》是王在2020年之后而不是2020年之前写的吗？", "提供的记忆中没有关于王回答此问题的足够信息。"],
      ["2020年之后而不是2020年之前写了《春雨》", "《春雨》是王在2020年之后而不是2020年之前写的吗？", "不是 — 李 (2020年之后而不是2020年之前写了《春雨》)。"],
      ["2020年后而不是2020年前写了《春雨》", "《春雨》是王在2020年之后而不是2020年之前写的吗？", "不是 — 李 (2020年后而不是2020年前写了《春雨》)。"],
      ["2020年5月而不是2021年3月写了《春雨》", "《春雨》是王在2020年3月而不是2021年5月写的吗？", "提供的记忆中没有关于王回答此问题的足够信息。"],
      ["2020年3月而不是2021年5月写了《春雨》", "《春雨》是王在2020年3月而不是2021年5月写的吗？", "不是 — 李 (2020年3月而不是2021年5月写了《春雨》)。"],
      ["2020年的5月而不是2021年的3月写了《春雨》", "《春雨》是王在2020年的3月而不是2021年的5月写的吗？", "提供的记忆中没有关于王回答此问题的足够信息。"],
      ["2020年3月而不是2021年5月写了《春雨》", "《春雨》是王在2020年的3月而不是2021年的5月写的吗？", "不是 — 李 (2020年3月而不是2021年5月写了《春雨》)。"],
      ["2020年后出版了《春雨》", "《春雨》是王在2020年之後出版的嗎？", "不是 — 李 (2020年后出版了《春雨》)。"],
      ["2020年前出版了《春雨》", "《春雨》是王在2020年之後出版的嗎？", "提供的记忆中没有关于王回答此问题的足够信息。"],
      ["2020年以前而不是2020年以后写了《春雨》", "《春雨》是王在2020年以后而不是2020年以前写的吗？", "提供的记忆中没有关于王回答此问题的足够信息。"],
      ["2020年以后而不是2020年以前写了《春雨》", "《春雨》是王在2020年以后而不是2020年以前写的吗？", "不是 — 李 (2020年以后而不是2020年以前写了《春雨》)。"],
      ["2020年后而不是2020年前写了《春雨》", "《春雨》是王在2020年以后而不是2020年以前写的吗？", "不是 — 李 (2020年后而不是2020年前写了《春雨》)。"],
      ["买了春雨这幅画", "王买了春之雨这幅画吗？", "提供的记忆中没有关于王回答此问题的足够信息。"],
      ["买了雨后这幅画", "王买了雨以后这幅画吗？", "提供的记忆中没有关于王回答此问题的足够信息。"],
      ["3天以前而不是3天以后写了《春雨》", "《春雨》是王在3天以后而不是3天以前写的吗？", "提供的记忆中没有关于王回答此问题的足够信息。"],
      ["3天以后而不是3天以前写了《春雨》", "《春雨》是王在3天以后而不是3天以前写的吗？", "不是 — 李 (3天以后而不是3天以前写了《春雨》)。"],
      ["3天后而不是3天前写了《春雨》", "《春雨》是王在3天以后而不是3天以前写的吗？", "不是 — 李 (3天后而不是3天前写了《春雨》)。"],
      ["3个月以前而不是3个月以后写了《春雨》", "《春雨》是王在3个月以后而不是3个月以前写的吗？", "提供的记忆中没有关于王回答此问题的足够信息。"],
      ["3个月后而不是3个月前写了《春雨》", "《春雨》是王在3个月以后而不是3个月以前写的吗？", "不是 — 李 (3个月后而不是3个月前写了《春雨》)。"],
      ["3個月以前而不是3個月以後出版了《春雨》", "《春雨》是王在3個月以後而不是3個月以前出版的嗎？", "提供的记忆中没有关于王回答此问题的足够信息。"],
      ["3個月后而不是3個月前出版了《春雨》", "《春雨》是王在3個月以後而不是3個月以前出版的嗎？", "不是 — 李 (3個月后而不是3個月前出版了《春雨》)。"],
      ["3個月以後而不是3個月以前出版了《春雨》", "《春雨》是王在3個月以後而不是3個月以前出版的嗎？", "不是 — 李 (3個月以後而不是3個月以前出版了《春雨》)。"],
      ["3小时30分钟以前而不是3小时30分钟以后写了《春雨》", "《春雨》是王在3小时30分钟以后而不是3小时30分钟以前写的吗？", "提供的记忆中没有关于王回答此问题的足够信息。"],
      ["3小时30分钟后而不是3小时30分钟前写了《春雨》", "《春雨》是王在3小时30分钟以后而不是3小时30分钟以前写的吗？", "不是 — 李 (3小时30分钟后而不是3小时30分钟前写了《春雨》)。"],
      ["3小时30分钟以后而不是3小时30分钟以前写了《春雨》", "《春雨》是王在3小时30分钟以后而不是3小时30分钟以前写的吗？", "不是 — 李 (3小时30分钟以后而不是3小时30分钟以前写了《春雨》)。"],
      ["1年半以前而不是1年半以后写了《春雨》", "《春雨》是王在1年半以后而不是1年半以前写的吗？", "提供的记忆中没有关于王回答此问题的足够信息。"],
      ["1年半后而不是1年半前写了《春雨》", "《春雨》是王在1年半以后而不是1年半以前写的吗？", "不是 — 李 (1年半后而不是1年半前写了《春雨》)。"],
      ["1天又半个小时以前而不是1天又半个小时以后写了《春雨》", "《春雨》是王在1天又半个小时以后而不是1天又半个小时以前写的吗？", "提供的记忆中没有关于王回答此问题的足够信息。"],
      ["1天又半个小时后而不是1天又半个小时前写了《春雨》", "《春雨》是王在1天又半个小时以后而不是1天又半个小时以前写的吗？", "不是 — 李 (1天又半个小时后而不是1天又半个小时前写了《春雨》)。"],
      ["1天又半个小时以后而不是1天又半个小时以前写了《春雨》", "《春雨》是王在1天又半个小时以后而不是1天又半个小时以前写的吗？", "不是 — 李 (1天又半个小时以后而不是1天又半个小时以前写了《春雨》)。"],
      ["春天以前而不是春天以后写了《春雨》", "《春雨》是王在春天以后而不是春天以前写的吗？", "提供的记忆中没有关于王回答此问题的足够信息。"],
      ["不是2021年而是2020年以后写了《春雨》", "《春雨》是王在2020年而不是2021年以后写的吗？", "提供的记忆中没有关于王回答此问题的足够信息。"],
      ["2020年而不是2021年后写了《春雨》", "《春雨》是王在2020年而不是2021年以后写的吗？", "不是 — 李 (2020年而不是2021年后写了《春雨》)。"],
      ["2020年而不是2021年以后写了《春雨》", "《春雨》是王在2020年而不是2021年以后写的吗？", "不是 — 李 (2020年而不是2021年以后写了《春雨》)。"],
      ["不是2021年而是2020年前，往北京寄出了《春雨》", "《春雨》是王在2020年而不是2021年前，往北京寄出的吗？", "提供的记忆中没有关于王回答此问题的足够信息。"],
      ["2020年而不是2021年前，往北京寄出了《春雨》", "《春雨》是王在2020年而不是2021年前，往北京寄出的吗？", "不是 — 李 (2020年而不是2021年前，往北京寄出了《春雨》)。"],
      ["不是2021年而是2020年以前 往北京寄出了《春雨》", "《春雨》是王在2020年而不是2021年以前 往北京寄出的吗？", "提供的记忆中没有关于王回答此问题的足够信息。"],
      ["2020年而不是2021年前 往北京寄出了《春雨》", "《春雨》是王在2020年而不是2021年以前 往北京寄出的吗？", "不是 — 李 (2020年而不是2021年前 往北京寄出了《春雨》)。"],
      ["不是2021年而是2020年左右写了《春雨》", "《春雨》是王在2020年而不是2021年左右写的吗？", "提供的记忆中没有关于王回答此问题的足够信息。"],
      ["2020年而不是2021年左右写了《春雨》", "《春雨》是王在2020年而不是2021年左右写的吗？", "不是 — 李 (2020年而不是2021年左右写了《春雨》)。"],
      ["不是2021年而是2020年过后写了《春雨》", "《春雨》是王在2020年而不是2021年过后写的吗？", "提供的记忆中没有关于王回答此问题的足够信息。"],
      ["不是2021年而是2020年底以前写了《春雨》", "《春雨》是王在2020年而不是2021年底以前写的吗？", "提供的记忆中没有关于王回答此问题的足够信息。"],
      ["2020年底前而不是2021年底前写了《春雨》", "《春雨》是王在2020年底以前而不是2021年底以前写的吗？", "不是 — 李 (2020年底前而不是2021年底前写了《春雨》)。"],
      ["2020年初后而不是2021年初后写了《春雨》", "《春雨》是王在2020年初以后而不是2021年初以后写的吗？", "不是 — 李 (2020年初后而不是2021年初后写了《春雨》)。"],
      ["2021年初后而不是2020年初后写了《春雨》", "《春雨》是王在2020年初以后而不是2021年初以后写的吗？", "提供的记忆中没有关于王回答此问题的足够信息。"]
    ] as const) {
      expect(
        extractReaderFinalAnswer(
          JSON.stringify({
            premise_checks: [{
              queried_premise: premise,
              is_polar_yes_no: true,
              singular_exclusive_object: true,
              is_third_person_named_subject: true,
              queried_person: "王",
              attested_holders: ["李"],
              status: "exclusive_other_person_counter_evidence"
            }],
            must_abstain: true,
            final_answer: "是李的。"
          }),
          question
        )
      ).toBe(expected);
    }

    // Script-proportion & language-marker selection prevents Han proper nouns from flipping English abstentions and handles Spanish/JA/ZH/record.question_language
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Unknown" }),
        "When did I visit 東京?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Desconocido" }),
        "¿Dónde vive Ana?"
      )
    ).toBe("Los recuerdos proporcionados no contienen información suficiente para responder esta pregunta.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{
            queried_premise: "vive en Madrid",
            queried_person: "Ana",
            status: "unsupported_conjunction_or_missing"
          }],
          must_abstain: true,
          final_answer: "Desconocido"
        }),
        "¿Dónde vive Ana?"
      )
    ).toBe("Los recuerdos proporcionados no contienen información suficiente para responder esta pregunta sobre Ana.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "不明" }),
        "PyConはどこで開催されましたか？"
      )
    ).toBe("提供された記憶にはこの質問に答えるための十分な情報がありません。");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Unknown" }),
        "When did I visit トーキョー for conference?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Inconnu" }),
        "Où habite Claire ?"
      )
    ).toBe("Les souvenirs fournis ne contiennent pas suffisamment d'informations pour répondre à cette question.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Unbekannt", question_language: "es" })
      )
    ).toBe("Los recuerdos proporcionados no contienen información suficiente para responder esta pregunta.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Unknown", question_language: "zh" }),
        "When did I visit 東京?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Unknown", question_language: "en" }),
        "Where did Ana display ‘¿Qué ves?’"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Unknown", question_language: "es" }),
        "Where did Ana display ‘¿Qué ves?’"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Unknown", question_language: "en" }),
        "¿Dónde vive Ana?"
      )
    ).toBe("Los recuerdos proporcionados no contienen información suficiente para responder esta pregunta.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Unknown" }),
        "Where did Ana display ‘¿Qué ves?’"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Unbekannt" }),
        "Was hat Marco gemalt?"
      )
    ).toBe("Die vorliegenden Erinnerungen enthalten nicht genügend Informationen, um diese Frage zu beantworten.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Desconhecido" }),
        "Onde Marco pintou isso?"
      )
    ).toBe("As memórias fornecidas não contêm informações suficientes para responder a esta pergunta.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Desconhecido", question_language: "pt" }),
        "Marco foi ao museu?"
      )
    ).toBe("As memórias fornecidas não contêm informações suficientes para responder a esta pergunta.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ queried_premise: "vive a Roma", queried_person: "Ana", status: "unattested" }],
          must_abstain: true,
          final_answer: "Ignoto",
          question_language: "it"
        }),
        "Dove vive Ana?"
      )
    ).toBe("I ricordi forniti non contengono informazioni sufficienti per rispondere a questa domanda su Ana.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ queried_premise: "vive a Roma", queried_person: "Ana", status: "unattested" }],
          must_abstain: true,
          final_answer: "Ignoto"
        }),
        "Dove vive Ana?"
      )
    ).toBe("I ricordi forniti non contengono informazioni sufficienti per rispondere a questa domanda su Ana.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ queried_premise: "saw a dove", queried_person: "Ana", status: "unattested" }],
          must_abstain: true,
          final_answer: "Unknown",
          question_language: "en"
        }),
        "Where did Ana see a dove?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question for Ana.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ queried_premise: "saw a dove", queried_person: "Ana", status: "unattested" }],
          must_abstain: true,
          final_answer: "Unknown"
        }),
        "Where did Ana see a dove?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question for Ana.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ queried_premise: "met Jürgen", queried_person: "Ana", status: "unattested" }],
          must_abstain: true,
          final_answer: "Unknown",
          question_language: "en"
        }),
        "Where did Ana meet Jürgen?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question for Ana.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ queried_premise: "met Jürgen", queried_person: "Ana", status: "unattested" }],
          must_abstain: true,
          final_answer: "Unknown"
        }),
        "Where did Ana meet Jürgen?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question for Ana.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ queried_premise: "hat Bild gemalt", queried_person: "Jürgen", status: "unattested" }],
          must_abstain: true,
          final_answer: "Unbekannt"
        }),
        "Für wen hat Jürgen dieses Bild gemalt?"
      )
    ).toBe("Die vorliegenden Erinnerungen enthalten nicht genügend Informationen, um diese Frage zu Jürgen zu beantworten.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ queried_premise: "was invited", queried_person: "Chi", status: "unattested" }],
          must_abstain: true,
          final_answer: "Unknown",
          question_language: "en"
        }),
        "Was Chi invited?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question for Chi.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ queried_premise: "was invited", queried_person: "Chi", status: "unattested" }],
          must_abstain: true,
          final_answer: "Unknown"
        }),
        "Was Chi invited?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question for Chi.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ queried_premise: "ha invitato Marco", queried_person: "Marco", status: "unattested" }],
          must_abstain: true,
          final_answer: "Ignoto"
        }),
        "Chi ha invitato Marco?"
      )
    ).toBe("I ricordi forniti non contengono informazioni sufficienti per rispondere a questa domanda su Marco.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ queried_premise: "is coming", queried_person: "Chi", status: "unattested" }],
          must_abstain: true,
          final_answer: "Unknown",
          question_language: "en"
        }),
        "Chi is coming?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question for Chi.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ queried_premise: "is coming", queried_person: "Chi", status: "unattested" }],
          must_abstain: true,
          final_answer: "Unknown"
        }),
        "Chi is coming?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question for Chi.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [],
          must_abstain: true,
          final_answer: "Unknown"
        }),
        "Chi left?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ queried_premise: "left", queried_person: "Chi", status: "unattested" }],
          must_abstain: true,
          final_answer: "Unknown"
        }),
        "Chi left?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question for Chi.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Inconnu" }),
        "Pourquoi Ana est partie ?"
      )
    ).toBe("Les souvenirs fournis ne contiennent pas suffisamment d'informations pour répondre à cette question.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Inconnu" }),
        "Comment va Ana ?"
      )
    ).toBe("Les souvenirs fournis ne contiennent pas suffisamment d'informations pour répondre à cette question.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Unbekannt" }),
        "Warum ist Ana gegangen?"
      )
    ).toBe("Die vorliegenden Erinnerungen enthalten nicht genügend Informationen, um diese Frage zu beantworten.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Ignoto" }),
        "Quale quadro ha dipinto Marco?"
      )
    ).toBe("I ricordi forniti non contengono informazioni sufficienti per rispondere a questa domanda.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [{ queried_premise: "commented", queried_person: "Ana", status: "unattested" }],
          must_abstain: true,
          final_answer: "Unknown"
        }),
        "Did Ana comment?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question for Ana.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Inconnu" }),
        "Alors, comment va Ana ?"
      )
    ).toBe("Les souvenirs fournis ne contiennent pas suffisamment d'informations pour répondre à cette question.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Unknown", question_language: "en" }),
        "A no-comment policy?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Unknown" }),
        "A no-comment policy?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Unknown" }),
        "Comment on this policy?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Inconnu" }),
        "Comment allez-vous ?"
      )
    ).toBe("Les souvenirs fournis ne contiennent pas suffisamment d'informations pour répondre à cette question.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Inconnu" }),
        "Comment s’appelle Ana ?"
      )
    ).toBe("Les souvenirs fournis ne contiennent pas suffisamment d'informations pour répondre à cette question.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Inconnu" }),
        "Comment Ana parle-t-elle ?"
      )
    ).toBe("Les souvenirs fournis ne contiennent pas suffisamment d'informations pour répondre à cette question.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Inconnu" }),
        "Comment te sens-tu ?"
      )
    ).toBe("Les souvenirs fournis ne contiennent pas suffisamment d'informations pour répondre à cette question.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Inconnu" }),
        "Comment as-tu fait ?"
      )
    ).toBe("Les souvenirs fournis ne contiennent pas suffisamment d'informations pour répondre à cette question.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Unknown" }),
        "Comment as a guest?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Inconnu" }),
        "Comment as\u2011tu dormi ?"
      )
    ).toBe("Les souvenirs fournis ne contiennent pas suffisamment d'informations pour répondre à cette question.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Unknown", question_language: "en" }),
        "A no\u2011comment policy?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question.");
    expect(
      extractReaderFinalAnswer(
        JSON.stringify({ premise_checks: [], must_abstain: true, final_answer: "Unknown" }),
        "A no\u2011comment policy?"
      )
    ).toBe("The provided memories do not contain sufficient information to answer this question.");

    // Mixed abstention + affirmative second sentence, em-dash, or contrastive clause renders ledger abstention cleanly
    for (const leakedFinalAnswer of [
      "There is no evidence Marco painted it. Elena painted it.",
      "There is no evidence Marco painted it—Elena painted it."
    ]) {
      const leaked = extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: [],
          must_abstain: true,
          final_answer: leakedFinalAnswer
        }),
        "Did Marco paint the canvas?"
      );
      expect(leaked).toBe("The provided memories do not contain sufficient information to answer this question.");
      expect(leaked).not.toContain("Elena painted it");
    }

    for (const checks of [
      [{
        queried_premise: "painted for Elena",
        is_polar_yes_no: false,
        singular_exclusive_object: false,
        is_third_person_named_subject: true,
        queried_person: "Marco",
        witnessed_referent: "Elena",
        attested_holders: ["Elena"],
        status: "only_other_person_or_friend"
      }],
      []
    ]) {
      const compoundLeak = extractReaderFinalAnswer(
        JSON.stringify({
          premise_checks: checks,
          must_abstain: true,
          final_answer: "There is no evidence Marco painted it, but Elena painted it."
        }),
        "What did Marco paint for Elena?"
      );
      expect(compoundLeak).toBe(
        checks.length > 0
          ? "The provided memories do not contain sufficient information to answer this question for Marco."
          : "The provided memories do not contain sufficient information to answer this question."
      );
      expect(compoundLeak).not.toContain("Elena painted it");
    }
  });
});
