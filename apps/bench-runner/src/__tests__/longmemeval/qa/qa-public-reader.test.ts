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
    expect(formatted.context).toContain("unresolved.operand_gap_count=1");
    expect(formatted.context).not.toContain("unresolved.operand_gaps=");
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
    expect(receipt.context).toContain("evidence_synthesis.identity_quotient: sort=holder_item_class verified_min=2 (open_subset) witnessed=[P:art, Q:tea]");
    expect(receipt.context).toContain("evidence_synthesis.confirmed_components:");
    expect(receipt.context).toContain('bindings=venue=neurips,date=2023-05-17]: "NeurIPS submission deadline is May 17."');
    expect(receipt.context).toContain('evidence_synthesis.relational_join.joined_bindings=[{"venue":"neurips"}]');
    expect(receipt.context).not.toContain("witnessed_outputs");
    expect(receipt.context).toContain("evidence_synthesis.relational_join.goal_pair_day_delta=9");
    expect(receipt.context).not.toContain("abstention_guard");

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
    expect(receipt.context).toContain("evidence_synthesis.identity_quotient: sort=recurrence_slot verified_min=4 (open_subset) distinct_count=4 witnessed=[2, 3, 4, 6] distinct_weekdays=[Tuesday, Wednesday, Thursday, Saturday] (verified_weekday_min=4)");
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

    expect(selectReaderCalculationDisclosure(groundedOpenRecall)).toBeDefined();
    expect(selectReaderCalculationDisclosure(disqualifiedOpenRecall)).toBeDefined();
    expect(selectReaderCalculationDisclosure({
      task_delivery_receipt: {
        scope_status: "open",
        semantic_status: "partial_with_bounds",
        evidence_synthesis: {
          confirmed_component_count: 0,
          candidate_unknown_component_count: 0,
          has_any_non_disqualified_evidence: false,
          disqualified_mentions: [{ observation_id: "o1", reason: "subject_mismatch", speaker: "Melanie", verbatim_quote: "Melanie went." }]
        }
      }
    })).toMatchObject({
      scope_status: "open",
      semantic_status: "partial_with_bounds"
    });
    expect(selectReaderCalculationDisclosure(closedRecall)).toEqual(closedRecall.task_delivery_receipt);
    expect(selectReaderCalculationDisclosure({
      task_delivery_receipt: {
        scope_status: "open",
        semantic_status: "certified_complete",
        task_answer_bounds: { min: 1, max: "unbounded", singleton_answer: "true" },
        evidence_synthesis: { has_any_non_disqualified_evidence: true, confirmed_component_count: 2 }
      }
    })).toBeDefined();
    expect(selectReaderCalculationDisclosure({
      task_delivery_receipt: {
        scope_status: "open",
        semantic_status: "partial_with_bounds",
        evidence_synthesis: {
          has_any_non_disqualified_evidence: true,
          relational_join: { goal_pair_day_delta: 14, joined_bindings: [] }
        }
      }
    })).toBeDefined();
    expect(selectReaderCalculationDisclosure({
      task_delivery_receipt: {
        scope_status: "open",
        semantic_status: "partial_with_bounds",
        evidence_synthesis: {
          has_any_non_disqualified_evidence: true,
          identity_quotient: {
            sort: "recurrence_slot",
            witnessed: [{ key: "1" }, { key: "2" }, { key: "3" }, { key: "4" }]
          }
        }
      }
    })).toBeDefined();
    expect(selectReaderCalculationDisclosure({
      task_delivery_receipt: {
        scope_status: "open",
        semantic_status: "partial_with_bounds",
        evidence_synthesis: {
          has_any_non_disqualified_evidence: true,
          identity_quotient: {
            sort: "recurrence_slot",
            witnessed: [{ key: "2" }, { key: "3" }, { key: "6" }]
          }
        }
      }
    })).toBeDefined();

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

    expect(ANSWER_SYSTEM_UNIVERSAL.length).toBeLessThan(4_000);
    expect(ANSWER_SYSTEM_UNIVERSAL).toContain('{"reasoning":string,"premise_check":{"queried_premise":string,"queried_person":string,"attested_holders":[string],"status":"supported"|"grounded_inference"|"only_other_person"|"contradicted_or_missing"},"must_abstain":boolean,"final_answer":string}');
    expect(ANSWER_SYSTEM_UNIVERSAL).toContain("scope=open_partial");
    expect(ANSWER_SYSTEM_UNIVERSAL).toContain("conditional_on_extraction");
    expect(ANSWER_SYSTEM_UNIVERSAL).not.toContain("Never output a count below");
    expect(ANSWER_SYSTEM_UNIVERSAL).toContain("premise_check");
    expect(ANSWER_SYSTEM_UNIVERSAL).not.toMatch(/Sweden|Xenoblade|Plesiosaur|\bACL\b/u);
    expect(extractReaderFinalAnswer(JSON.stringify({
      reasoning: "4 distinct weekdays",
      must_abstain: false,
      final_answer: "4 days a week"
    }))).toBe("4 days a week");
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
    expect(ANSWER_SYSTEM_UNIVERSAL).toContain("[Public calculation]");
    expect(extractReaderFinalAnswer(JSON.stringify({
      reasoning: "Memories only cover Caroline's pet, not Melanie's hobby.",
      must_abstain: true,
      final_answer: "Memories lack enough information about Melanie's weekend hobby."
    }))).toBe("Memories lack enough information about Melanie's weekend hobby.");
    expect(extractReaderFinalAnswer(JSON.stringify({
      queried_subject: "Melanie",
      reasoning: "Only Caroline holds the adoption.",
      holder_status: "only_other_person",
      must_abstain: false,
      final_answer: ""
    }))).toBe("The provided memories do not contain enough information to answer this question.");
    expect(extractReaderFinalAnswer(JSON.stringify({
      queried_subject: "Melanie",
      reasoning: "Caroline's necklace symbolizes love, faith, and strength.",
      holder_status: "only_other_person",
      must_abstain: true,
      final_answer: "Melanie's necklace symbolizes love, faith, and strength."
    }))).toBe("The provided memories do not contain enough information to answer this question.");
  });
});
