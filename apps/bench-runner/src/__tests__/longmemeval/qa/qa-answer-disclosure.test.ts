import { describe, expect, it } from "vitest";
import { buildQaAnswerContextReceipt } from "../../../runs/qa/qa-answer-context.js";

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
});
