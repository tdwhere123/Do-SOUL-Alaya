import { describe, expect, it } from "vitest";
import { buildQaAnswerContextReceipt, selectReaderCalculationDisclosure } from "../../../runs/qa/qa-answer-context.js";
import { parseNavigationPlan } from "../../../runs/qa/qa-contract-compiler.js";
import { extractReaderFinalAnswer } from "../../../runs/qa/qa-reader-ledger.js";
import { buildTaskEvidenceProposals } from "../../../runs/qa/qa-task-evidence-proposals.js";

const PASSAGES = [
  { objectId: "p1", content: "User: Caroline went yesterday.", eventDate: "2023-05-10T10:00:00.000Z" }
];

describe("QA answer disclosure", () => {
  it("omits open-partial observed max/status/feasible counts while keeping min and compacting operand gaps", () => {
    const receipt = buildQaAnswerContextReceipt(PASSAGES, {
      calculation: {
        scope_status: "open",
        semantic_status: "partial_with_bounds",
        observed_count_bounds: { min: 2, max: 2, bound_status: "exact_chromatic", feasible_counts: [2] },
        unresolved: { operand_gaps: [{ kind: "missing_time_anchor", observation_id: "obs-1" }, { kind: "missing_time_anchor", observation_id: "obs-2" }] }
      }
    });
    expect(receipt.context).toContain("scope=open_partial:");
    expect(receipt.context).toContain("observed_count_bounds.min=2");
    expect(receipt.context).not.toContain("observed_count_bounds.max=");
    expect(receipt.context).not.toContain("observed_count_bounds.bound_status=");
    expect(receipt.context).not.toContain("observed_count_bounds.feasible_counts=");
    expect(receipt.context).toContain("unresolved.operand_gap_count=2");
    expect(receipt.context).not.toContain("unresolved.operand_gaps=");
  });

  it("keeps observed max on certified calculations and surfaces intensive_state maximal_alternatives", () => {
    const receipt = buildQaAnswerContextReceipt(PASSAGES, {
      calculation: {
        scope_status: "exhausted_under_contract",
        semantic_status: "certified_complete",
        observed_count_bounds: { min: 1, max: 1, bound_status: "exact_chromatic", feasible_counts: [1] },
        evidence_synthesis: {
          intensive_state_resolutions: [{
            state_key: "salary",
            value: "1250",
            unit: "USD",
            status: "unique_observed",
            effective_iso: "2023-05-10T10:00:00.000Z",
            representative_quote: "almost 1250 now",
            maximal_alternatives: [
              { value: "1250", qualification: "approximate" },
              { value: "1300", qualification: "prior" }
            ]
          }]
        }
      }
    });
    expect(receipt.context).toContain("observed_count_bounds.max=1");
    expect(receipt.context).toContain("observed_count_bounds.bound_status=exact_chromatic");
    expect(receipt.context).toContain("alternatives=[1250(approximate), 1300(prior)]");
  });

  it("renders recurrence_slot distinct_weekdays and omits combine-with-memories when the verified subset is empty", () => {
    const weekdays = buildQaAnswerContextReceipt(PASSAGES, {
      calculation: {
        scope_status: "open",
        semantic_status: "partial_with_bounds",
        evidence_synthesis: {
          identity_quotient: {
            sort: "recurrence_slot",
            observed_count_range: [4, 4],
            witnessed: [{ key: "2" }, { key: "weekday:3" }, { key: "4" }, { key: "6" }]
          }
        }
      }
    });
    expect(weekdays.context).toContain("distinct_weekdays=[Tuesday, Wednesday, Thursday, Saturday] (verified_weekday_min=4)");

    const threeWeekdays = buildQaAnswerContextReceipt(PASSAGES, {
      calculation: {
        scope_status: "open",
        semantic_status: "partial_with_bounds",
        evidence_synthesis: {
          identity_quotient: {
            sort: "recurrence_slot",
            observed_count_range: [3, 3],
            witnessed: [{ key: "2" }, { key: "4" }, { key: "6" }]
          }
        }
      }
    });
    expect(threeWeekdays.context).toContain("distinct_weekdays=[Tuesday, Thursday, Saturday] (verified_weekday_min=3)");

    const emptyVerified = buildQaAnswerContextReceipt(PASSAGES, {
      calculation: {
        scope_status: "open",
        semantic_status: "partial_with_bounds",
        evidence_synthesis: {
          confirmed_component_count: 0,
          disqualified_mentions: [{ reason: "subject_mismatch", speaker: "Melanie", verbatim_quote: "Melanie went." }]
        }
      }
    });
    expect(emptyVerified.context).toContain(
      "scope=open_partial: zero qualifying components in verified subset (disqualified mentions below failed subject/scope checks — verify speaker/holder strictly)"
    );
    expect(emptyVerified.context).not.toContain("combine with any additional qualifying facts");
  });

  it("places [Pinned Verbatim Excerpts] after [Memory 1] under full context budgets, deduplicates identical confirmed_components, and enforces premise_check holder disjointness", () => {
    const fullReceipt = buildQaAnswerContextReceipt(PASSAGES, {
      maxChars: 12_000,
      calculation: {
        scope_status: "open",
        semantic_status: "partial_with_bounds",
        evidence_synthesis: {
          identity_quotient: {
            sort: "recurrence_slot",
            observed_count_range: [4, 4],
            witnessed: [{ key: "2" }, { key: "3" }, { key: "4" }, { key: "6" }]
          },
          confirmed_components: [
            { component_id: "c1", canonical_key: "2", speaker: "user", representative_quote: "Long noisy preamble before Zumba" },
            { component_id: "c2", canonical_key: "2", speaker: "user", resolved_interval: { start: "2023-05-30", end: "2023-05-30" }, representative_quote: "Zumba on Tuesdays and Thursdays" },
            { component_id: "c3", canonical_key: "3", speaker: "user", resolved_interval: { start: "2023-05-31", end: "2023-05-31" }, representative_quote: "yoga on Wednesdays" }
          ],
          chronological_timeline: [
            { component_id: "c2", canonical_key: "2", speaker: "user", effective_iso: "2023-05-30T00:00:00.000Z", resolved_interval: { start: "2023-05-30", end: "2023-05-30" }, representative_quote: "Zumba on Tuesdays and Thursdays" }
          ]
        }
      },
      memberIndex: [{ label: "M1", line: "session summary" }]
    });
    expect(fullReceipt.calculationDisclosed).toBe(true);
    expect(fullReceipt.context).toContain("evidence_synthesis.distinct_weekdays=[Tuesday, Wednesday, Thursday, Saturday] (verified_weekday_count=4)");
    expect(fullReceipt.context).toContain("Zumba on Tuesdays and Thursdays");
    expect(fullReceipt.context).not.toContain("Long noisy preamble before Zumba");
    expect(fullReceipt.context).not.toContain("evidence_synthesis.chronological_timeline:");
    const calcIdx = fullReceipt.context.indexOf("[Public calculation]");
    const pinnedIdx = fullReceipt.context.indexOf("[Pinned Verbatim Excerpts]");
    const memIdx = fullReceipt.context.indexOf("[Memory 1 ");
    const memberIdx = fullReceipt.context.indexOf("[Member Index]");
    expect(calcIdx).toBe(0);
    expect(memIdx).toBeGreaterThan(calcIdx);
    expect(memberIdx).toBeGreaterThan(memIdx);
    expect(fullReceipt.exposures[0]?.includedContentChars).toBe(PASSAGES[0]!.content.length);

    expect(extractReaderFinalAnswer(
      JSON.stringify({
        reasoning: "Caroline mentioned researching LGBTQ+-friendly adoption agencies; Melanie did not.",
        premise_check: {
          queried_premise: "adoption agency Melanie is considering",
          queried_person: "Melanie",
          attested_holders: ["Caroline"],
          status: "supported"
        },
        must_abstain: false,
        final_answer: "The adoption agency Melanie is considering supports LGBTQ+ individuals."
      }),
      "What type of individuals does the adoption agency Melanie is considering support?"
    )).toBe("The adoption agency Melanie is considering supports LGBTQ+ individuals.");

    expect(extractReaderFinalAnswer(
      JSON.stringify({
        reasoning: "Caroline mentioned researching LGBTQ+-friendly adoption agencies.",
        premise_check: {
          queried_premise: "The adoption agency Melanie is considering supports LGBTQ+ individuals.",
          queried_person: "Caroline",
          attested_holders: ["Caroline"],
          status: "supported"
        },
        must_abstain: false,
        final_answer: "The adoption agency supports LGBTQ+ individuals."
      }),
      "What type of individuals does the adoption agency Melanie is considering support?"
    )).toBe("The adoption agency supports LGBTQ+ individuals.");

    expect(extractReaderFinalAnswer(
      JSON.stringify({
        reasoning: "Caroline adopted, not Melanie.",
        premise_check: {
          queried_premise: "adoption",
          queried_person: "Melanie",
          attested_holders: ["Caroline"],
          status: "supported"
        },
        must_abstain: false,
        final_answer: "No, Caroline is adopting, not Melanie."
      }),
      "Did Melanie adopt a child?"
    )).toBe("No, Caroline is adopting, not Melanie.");
  });

  it("does not overwrite a planner target_subject", () => {
    const plan = parseNavigationPlan(JSON.stringify({
      objective_kind: "open_qa",
      subject_requirement: "attributed_match",
      target_subject: "Caroline"
    }), "What was grandma's gift to Melanie?", new Set());
    expect(plan.subjectRequirement).toBe("attributed_match");
    expect(plan.targetSubject).toBe("caroline");
  });
  it("caps target_subject at 128 chars so compiled contracts do not throw", () => {
    const plan = parseNavigationPlan(JSON.stringify({
      objective_kind: "open_qa",
      subject_requirement: "attributed_match",
      target_subject: `Caroline-${"x".repeat(200)}`
    }), "What was grandma's gift to Melanie?", new Set());
    expect(plan.status).toBe("ok");
    expect(plan.targetSubject?.length).toBeLessThanOrEqual(128);
  });

  it("maps positional goal aliases, disqualifies a mismatched holder, and shifts a prior-year date", async () => {
    const built = await buildTaskEvidenceProposals({
      question: "What was grandma's gift to Melanie?",
      questionDate: "2023-07-01",
      objective: { kind: "open_qa" },
      targetSubject: "melanie",
      temporalRequirement: { kind: "any" },
      premiseGoals: [
        { goal_id: "gift_event", predicate: "gift given" },
        { goal_id: "gift_item", predicate: "gift item" }
      ],
      menu: [
        {
          ref: "C01", spanId: "sp_gift", startByte: 0, endByte: 80,
          deliveryId: "del-1", label: "R01", recordedAt: "2023-04-15T05:17:00Z", speaker: "Melanie",
          text: "User: Melanie: Grandma gave me a necklace on June 10th."
        },
        {
          ref: "C02", spanId: "sp_hold", startByte: 0, endByte: 70,
          deliveryId: "del-1", label: "R02", recordedAt: "2023-04-15T05:17:00Z", speaker: "Caroline",
          text: "User: Caroline: I keep Melanie's necklace in my drawer."
        }
      ],
      chat: async () => JSON.stringify({
        observations: [
          {
            ref: "C01", subject_match: "true", category_match: "true",
            realization_state: "realized_historical", actor: "melanie", entity_slug: "necklace",
            event_start_date: "2023-06-10", event_end_date: "2023-06-10",
            time_quote: "June 10th", goal_ids: ["g1", "g2"]
          },
          {
            ref: "C02", subject_match: "true", category_match: "true",
            actor: "melanie", holder: "caroline", entity_slug: "necklace"
          }
        ]
      })
    });
    const props = built.request.observation_proposals ?? [];
    expect(props.find((p) => p.canonical_key === "necklace" && p.goal_ids !== undefined)?.goal_ids).toEqual(["g1", "g2"]);
    expect(props.find((p) => p.canonical_key === "necklace" && p.goal_ids !== undefined)?.temporal_reading).toMatchObject({
      kind: "interval", start_iso: "2023-06-10T00:00:00.000Z", end_iso: "2023-06-10T23:59:59.999Z"
    });
    expect(props.find((p) => p.bindings?.holder === "caroline")?.subject_match).toBe("true");
  });

  it("keeps habitual weekday recurrence_slot observations undated", async () => {
    const built = await buildTaskEvidenceProposals({
      question: "Which days is yoga?",
      questionDate: "2023-07-01",
      objective: { kind: "exact_count" },
      identitySort: { kind: "recurrence_slot", projection: "weekday" },
      temporalRequirement: { kind: "any" },
      menu: [{
        ref: "C01", spanId: "sp_week", startByte: 0, endByte: 50,
        deliveryId: "del-1", label: "R01", recordedAt: "2023-04-15T05:17:00Z", speaker: "User",
        text: "User: Yoga on Wednesday every week."
      }],
      chat: async () => JSON.stringify({
        observations: [{
          ref: "C01", subject_match: "true", category_match: "true",
          weekday: "Wednesday", recurrence_slot: "wed-yoga",
          event_start_date: "2023-04-19", event_end_date: "2023-04-19", time_quote: "Wednesday"
        }]
      })
    });
    expect(built.request.observation_proposals?.[0]?.temporal_reading).toMatchObject({
      kind: "interval", start_iso: "2023-04-19T00:00:00.000Z", end_iso: "2023-04-19T23:59:59.999Z"
    });
  });

  it("discloses multi-term sums and outside_temporal_window zeros under open scope", () => {
    expect(selectReaderCalculationDisclosure({
      task_delivery_receipt: {
        scope_status: "open",
        semantic_status: "partial_with_bounds",
        evidence_synthesis: {
          has_any_non_disqualified_evidence: true,
          extensive_sums: [{ unit: "km", total: 15, terms: [{ value: 5 }, { value: 10 }] }]
        }
      }
    })).toBeDefined();
    expect(selectReaderCalculationDisclosure({
      task_delivery_receipt: {
        scope_status: "open",
        semantic_status: "partial_with_bounds",
        evidence_synthesis: {
          confirmed_component_count: 0,
          disqualified_mentions: [{ reason: "outside_temporal_window", verbatim_quote: "June picnic" }]
        }
      }
    })).toBeDefined();
  });
});
