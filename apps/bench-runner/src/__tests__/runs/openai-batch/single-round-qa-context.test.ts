import { describe, expect, it } from "vitest";
import {
  parseSingleRoundDeliveryJsonl,
  prepareSingleRoundQaBatchWorkset,
  type SingleRoundDeliveryRow
} from "../../../runs/openai-batch/codecs/single-round-qa.js";
import { ANSWER_SYSTEM_UNIVERSAL } from "../../../runs/qa/qa-harness.js";
import { BATCH_QA_LIMITS } from "./openai-batch-codecs.test-support.js";

describe("single-round QA archive context", () => {
  it("restores known source_time=/event=/recorded= clocks across LME and LoCoMo single-round row shapes while leaving unknown dates omitted", () => {
    const knownDisclosure = [
      1,
      "original_body",
      "checked_record",
      null,
      "2023-08-10T00:00:00.000Z",
      { kind: "known", at: "2023-04-02T11:00:00.000Z" },
      { kind: "open", from: "2023-04-02T11:00:00.000Z" },
      "within_interval",
      { kind: "source_only", qualification: "not_current_proof" }
    ] as const;
    const unknownDisclosureDelta = {
      v: 2 as const,
      "5": { kind: "unknown" as const, reason: "not_recorded" as const },
      "6": { kind: "unknown" as const, reason: "not_recorded" as const },
      "7": "unknown" as const
    };
    const inheritedKnownDelta = { v: 2 as const };

    const jsonl = [
      // LME page1 shape with source_time known/unknown, source_disclosure v1 + v2 delta, recorded_at, and undisclosed
      JSON.stringify({
        question_id: "lme_dates_1",
        question_type: "temporal-reasoning",
        is_abstention: false,
        question: "How many weeks ago?",
        question_date: "2023/08/10 (Thu) 10:00",
        gold_answer: "18 weeks",
        page1: [
          {
            objectId: "root-st-known",
            content: "known via source_time",
            source_time: { kind: "known", at: "2023-03-15T09:30:00.000Z" },
            sourceRank: 1
          },
          {
            objectId: "root-sd-known",
            content: "known via source_disclosure",
            source_disclosure: knownDisclosure,
            sourceRank: 2
          },
          {
            objectId: "root-sd-delta-known",
            content: "known via delta inheriting anchor source_time",
            source_disclosure: inheritedKnownDelta,
            sourceRank: 3
          },
          {
            objectId: "root-sd-delta-unknown",
            content: "unknown via delta source_time",
            source_disclosure: unknownDisclosureDelta,
            recorded_at: "2023-08-10T00:00:00.000Z",
            sourceRank: 4
          },
          {
            objectId: "root-st-unknown",
            content: "unknown via source_time",
            source_time: { kind: "unknown", reason: "not_recorded" },
            recorded_at: "2023-08-10T00:00:00.000Z",
            sourceRank: 5
          },
          {
            objectId: "root-recorded-at",
            content: "known via recorded_at",
            recorded_at: "2023-05-01T08:00:00.000Z",
            sourceRank: 6
          },
          {
            objectId: "root-undisclosed",
            content: "genuinely undisclosed",
            sourceRank: 7
          }
        ]
      }),
      // LME raw first_page.results shape (as captured by recall-harness-d1)
      JSON.stringify({
        question_id: "lme_first_page_1",
        question_type: "temporal-reasoning",
        is_abstention: false,
        question: "When did I go?",
        question_date: "2023/08/10",
        gold_answer: "March 15",
        first_page: {
          results: [
            {
              target: { kind: "source_evidence", root_id: "fp-root-1" },
              object_kind: "source_evidence",
              content_preview: "first_page known date",
              source_time: { kind: "known", at: "2023-03-15T00:00:00.000Z" },
              source_disclosure: knownDisclosure
            },
            {
              target: { kind: "source_evidence", root_id: "fp-root-2" },
              object_kind: "source_evidence",
              content_preview: "first_page unknown date",
              source_time: { kind: "unknown", reason: "unbound" }
            }
          ]
        }
      }),
      // LoCoMo delivered shape with eventDate already populated + undated memory
      JSON.stringify({
        question_id: "conv-26:1",
        question_type: "temporal-reasoning",
        is_abstention: false,
        question: "When did Caroline go?",
        question_date: "2023-10-22T09:55:00.000Z",
        gold_answer: "7 May 2023",
        cohort: "locomo",
        category: 2,
        delivered: [
          {
            objectId: "locomo-1",
            content: "Caroline: I went yesterday.",
            eventDate: "2023-05-08T13:56:00.000Z",
            sourceRank: 1
          },
          {
            objectId: "locomo-2",
            content: "Undated snippet.",
            sourceRank: 2
          }
        ]
      })
    ].join("\n");

    const rows = parseSingleRoundDeliveryJsonl(jsonl);
    const workset = prepareSingleRoundQaBatchWorkset({ rows, limits: BATCH_QA_LIMITS });
    expect(workset.plan.lines).toHaveLength(3);

    const lmeUser = workset.plan.lines[0]!.body.messages[1]!.content;
    expect(lmeUser).toContain("[Memory 1 | source_time=2023-03-15T09:30:00.000Z (2023-03-15 Wed)]");
    expect(lmeUser).toContain("[Memory 2 | source_time=2023-04-02T11:00:00.000Z (2023-04-02 Sun)]");
    expect(lmeUser).toContain("[Memory 3 | source_time=2023-04-02T11:00:00.000Z (2023-04-02 Sun)]");
    expect(lmeUser).toContain("[Memory 4 | recorded=2023-05-01T08:00:00.000Z (2023-05-01 Mon)]");
    expect(lmeUser).toContain("[Memory 5]\nunknown via delta source_time");
    expect(lmeUser).toContain("[Memory 6]\nunknown via source_time");
    expect(lmeUser).toContain("[Memory 7]\ngenuinely undisclosed");
    // Must never substitute question_date for unknown/undisclosed memories
    expect(lmeUser).not.toContain("recorded=2023/08/10");
    expect(lmeUser).not.toContain("recorded=2023-08-10");

    const fpUser = workset.plan.lines[1]!.body.messages[1]!.content;
    expect(fpUser).toContain("[Memory 1 | source_time=2023-03-15T00:00:00.000Z (2023-03-15 Wed)]");
    expect(fpUser).toContain("[Memory 2]\nfirst_page unknown date");

    const locomoUser = workset.plan.lines[2]!.body.messages[1]!.content;
    expect(locomoUser).toContain("[Memory 1 | event=2023-05-08T13:56:00.000Z (2023-05-08 Mon)]");
    expect(locomoUser).toContain("[Memory 2]\nUndated snippet.");

    // The reader system prompt is identical regardless of questionType/isAbstention
    for (const line of workset.plan.lines) {
      expect(line.body.messages[0]!.content).toBe(ANSWER_SYSTEM_UNIVERSAL);
    }
    const universalAbstention = prepareSingleRoundQaBatchWorkset({
      rows: [{ ...rows[0]!, question_type: "single-session-preference", is_abstention: true }],
      limits: BATCH_QA_LIMITS
    });
    expect(universalAbstention.plan.lines[0]!.body.messages[0]!.content).toBe(ANSWER_SYSTEM_UNIVERSAL);
    expect(universalAbstention.plan.lines[0]!.body.messages[1]!.content).toBe(lmeUser);
  });

  it("captures the page source_disclosure anchor even when result 0 carries eventDate or source_time so v2 deltas inherit source_time=", () => {
    const anchorDisclosure = [
      1,
      "original_body",
      "checked_record",
      null,
      "2023-08-10T00:00:00.000Z",
      { kind: "known", at: "2023-04-02T11:00:00.000Z" },
      { kind: "open", from: "2023-04-02T11:00:00.000Z" },
      "within_interval",
      { kind: "source_only", qualification: "not_current_proof" }
    ] as const;
    const deltaOmittingSlot5 = { v: 2 as const };

    const rows = parseSingleRoundDeliveryJsonl([
      // Case A: result 0 has BOTH eventDate and a full v1 9-tuple source_disclosure; result 1 has only { v: 2 }.
      JSON.stringify({
        question_id: "anchor_event_date",
        question_type: "temporal-reasoning",
        is_abstention: false,
        question: "When did that happen?",
        question_date: "2023-08-10T00:00:00.000Z",
        gold_answer: "April 2",
        delivered: [
          {
            objectId: "r0-eventdate",
            content: "result 0 with eventDate + v1 disclosure",
            eventDate: "2023-04-01T08:00:00.000Z",
            source_disclosure: anchorDisclosure,
            sourceRank: 1
          },
          {
            objectId: "r1-delta",
            content: "result 1 with only v2 delta",
            source_disclosure: deltaOmittingSlot5,
            sourceRank: 2
          }
        ]
      }),
      // Case B: result 0 has BOTH source_time and a full v1 9-tuple source_disclosure; result 1 has only { v: 2 }.
      JSON.stringify({
        question_id: "anchor_source_time",
        question_type: "temporal-reasoning",
        is_abstention: false,
        question: "When did that happen?",
        question_date: "2023-08-10T00:00:00.000Z",
        gold_answer: "April 2",
        first_page: {
          results: [
            {
              target: { kind: "source_evidence", root_id: "fp-r0" },
              object_kind: "source_evidence",
              content_preview: "first_page result 0 with source_time + v1 disclosure",
              source_time: { kind: "known", at: "2023-04-02T11:00:00.000Z" },
              source_disclosure: anchorDisclosure
            },
            {
              target: { kind: "source_evidence", root_id: "fp-r1" },
              object_kind: "source_evidence",
              content_preview: "first_page result 1 with only v2 delta",
              source_disclosure: deltaOmittingSlot5
            }
          ]
        }
      })
    ].join("\n"));

    const workset = prepareSingleRoundQaBatchWorkset({ rows, limits: BATCH_QA_LIMITS });
    expect(workset.plan.lines).toHaveLength(2);

    const caseAUser = workset.plan.lines[0]!.body.messages[1]!.content;
    expect(caseAUser).toContain("[Memory 1 | event=2023-04-01T08:00:00.000Z (2023-04-01 Sat) | source_time=2023-04-02T11:00:00.000Z (2023-04-02 Sun)]\nresult 0 with eventDate + v1 disclosure");
    expect(caseAUser).toContain("[Memory 2 | source_time=2023-04-02T11:00:00.000Z (2023-04-02 Sun)]\nresult 1 with only v2 delta");

    const caseBUser = workset.plan.lines[1]!.body.messages[1]!.content;
    expect(caseBUser).toContain("[Memory 1 | source_time=2023-04-02T11:00:00.000Z (2023-04-02 Sun)]\nfirst_page result 0 with source_time + v1 disclosure");
    expect(caseBUser).toContain("[Memory 2 | source_time=2023-04-02T11:00:00.000Z (2023-04-02 Sun)]\nfirst_page result 1 with only v2 delta");
  });

  it("tolerates malformed source_disclosure slots on JSONL intake without losing later valid anchor or delta inheritance", () => {
    const validAnchorDisclosure = [
      1,
      "original_body",
      "checked_record",
      null,
      "2023-08-10T00:00:00.000Z",
      { kind: "known", at: "2023-04-02T11:00:00.000Z" },
      { kind: "open", from: "2023-04-02T11:00:00.000Z" },
      "within_interval",
      { kind: "source_only", qualification: "not_current_proof" }
    ] as const;
    const deltaOmittingSlot5 = { v: 2 as const };

    const rows = parseSingleRoundDeliveryJsonl([
      JSON.stringify({
        question_id: "malformed_array_slot",
        question_type: "temporal-reasoning",
        is_abstention: false,
        question: "When did that happen?",
        question_date: "2023-08-10T00:00:00.000Z",
        gold_answer: "April 2",
        delivered: [
          {
            objectId: "r0-malformed",
            content: "result 0 malformed array slot",
            source_disclosure: [1],
            sourceRank: 1
          },
          {
            objectId: "r1-anchor",
            content: "result 1 valid full anchor",
            source_disclosure: validAnchorDisclosure,
            sourceRank: 2
          },
          {
            objectId: "r2-delta",
            content: "result 2 v2 delta inheriting anchor",
            source_disclosure: deltaOmittingSlot5,
            sourceRank: 3
          }
        ]
      }),
      JSON.stringify({
        question_id: "malformed_delta_version_slot",
        question_type: "temporal-reasoning",
        is_abstention: false,
        question: "When did that happen?",
        question_date: "2023-08-10T00:00:00.000Z",
        gold_answer: "April 2",
        first_page: {
          results: [
            {
              target: { kind: "source_evidence", root_id: "fp-malformed" },
              object_kind: "source_evidence",
              content_preview: "first_page result 0 malformed delta v3",
              source_disclosure: { v: 3 }
            },
            {
              target: { kind: "source_evidence", root_id: "fp-anchor" },
              object_kind: "source_evidence",
              content_preview: "first_page result 1 valid full anchor",
              source_disclosure: validAnchorDisclosure
            },
            {
              target: { kind: "source_evidence", root_id: "fp-delta" },
              object_kind: "source_evidence",
              content_preview: "first_page result 2 v2 delta inheriting anchor",
              source_disclosure: deltaOmittingSlot5
            }
          ]
        }
      })
    ].join("\n"));

    const workset = prepareSingleRoundQaBatchWorkset({ rows, limits: BATCH_QA_LIMITS });
    expect(workset.plan.lines).toHaveLength(2);

    const arrayUser = workset.plan.lines[0]!.body.messages[1]!.content;
    expect(arrayUser).toContain("[Memory 1 | source_time=2023-04-02T11:00:00.000Z (2023-04-02 Sun)]\nresult 1 valid full anchor");
    expect(arrayUser).toContain("[Memory 2 | source_time=2023-04-02T11:00:00.000Z (2023-04-02 Sun)]\nresult 2 v2 delta inheriting anchor");
    expect(arrayUser).toContain("[Memory 3]\nresult 0 malformed array slot");

    const v3User = workset.plan.lines[1]!.body.messages[1]!.content;
    expect(v3User).toContain("[Memory 1 | source_time=2023-04-02T11:00:00.000Z (2023-04-02 Sun)]\nfirst_page result 1 valid full anchor");
    expect(v3User).toContain("[Memory 2 | source_time=2023-04-02T11:00:00.000Z (2023-04-02 Sun)]\nfirst_page result 2 v2 delta inheriting anchor");
    expect(v3User).toContain("[Memory 3]\nfirst_page result 0 malformed delta v3");
  });

  it("keeps batch plan identity independent of questionType and abstention labels", () => {
    const rows: SingleRoundDeliveryRow[] = [
      {
        question_id: "plan_compat_1",
        question_type: "temporal-reasoning",
        is_abstention: false,
        question: "How many days ago?",
        question_date: "2023/08/10",
        gold_answer: "9 days",
        delivered: [{ objectId: "m1", content: "Visited Paris.", eventDate: "2023/08/01", sourceRank: 1 }],
        cohort: "lme"
      }
    ];
    const preference: SingleRoundDeliveryRow[] = [{
      ...rows[0]!,
      question_type: "single-session-preference",
      is_abstention: true
    }];

    const factual = prepareSingleRoundQaBatchWorkset({ rows, limits: BATCH_QA_LIMITS, window: "w1" });
    const labeled = prepareSingleRoundQaBatchWorkset({
      rows: preference,
      limits: BATCH_QA_LIMITS,
      window: "w1"
    });

    expect(labeled.plan.lines[0]!.body.messages[0]!.content).toBe(
      factual.plan.lines[0]!.body.messages[0]!.content
    );
    expect(labeled.plan.lines[0]!.body.messages[0]!.content).toBe(ANSWER_SYSTEM_UNIVERSAL);
  });
});
