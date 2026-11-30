import { describe, expect, it, vi } from "vitest";
import { runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";

describe("qa-public-navigator", () => {
  it("executes 2-call public coordinate + span-proposal navigation using hybrid passage recall and full open_pointer", async () => {
    const initialRecall = {
      response_view: "passage",
      passage_version: 1,
      passage_kind: "page",
      delivery_id: "del-init-1",
      total_count: 2,
      shared_qualifiers: {
        source_disclosure: {
          material_kind: "source_record",
          evaluated_as_of: "2023-06-10T00:00:00.000Z"
        }
      },
      items: [
        {
          kind: "source_passage",
          rank: 1,
          label: "R01",
          source_time: { kind: "known", at: "2023-06-09T19:55:00.000Z" },
          payload_available: true,
          fragments: [
            {
              start_byte: 0,
              end_byte: 85,
              text: "User: Caroline: I moved from my home country four years ago and love my friends here.",
              issued_spans: [
                {
                  span_id: "sp_0123456789abcdef_S1",
                  rel_start: 0,
                  rel_end: 85,
                  abs_start: 0,
                  abs_end: 85,
                  kind: "sentence",
                  text: "User: Caroline: I moved from my home country four years ago and love my friends here."
                }
              ]
            }
          ],
          coverage: {
            covered_intervals: [{ start_byte: 0, end_byte: 85 }],
            retained_extent: "body",
            more_before: false,
            more_after: false,
            next_offset: null,
            original_fidelity: "original_body"
          }
        }
      ],
      directory: [
        {
          kind: "directory_statement",
          label: "R08",
          date: "2023-06-27",
          line: "Necklace from grandma in Caroline's home country.",
          producer: "source-statements-v1",
          in_pool: false
        }
      ]
    };

    const bridgeRecall = {
      response_view: "passage",
      passage_version: 1,
      passage_kind: "page",
      delivery_id: "del-bridge-1",
      total_count: 1,
      items: [
        {
          kind: "source_passage",
          rank: 1,
          label: "R01",
          source_time: { kind: "known", at: "2023-06-27T10:37:00.000Z" },
          payload_available: true,
          fragments: [
            {
              start_byte: 0,
              end_byte: 76,
              text: "User: Caroline: This necklace is from my grandma in my home country, Sweden.",
              issued_spans: [
                {
                  span_id: "sp_fedcba9876543210_S1",
                  rel_start: 0,
                  rel_end: 76,
                  abs_start: 0,
                  abs_end: 76,
                  kind: "sentence",
                  text: "User: Caroline: This necklace is from my grandma in my home country, Sweden."
                }
              ]
            }
          ],
          coverage: {
            covered_intervals: [{ start_byte: 0, end_byte: 76 }],
            retained_extent: "body",
            more_before: false,
            more_after: false,
            next_offset: null,
            original_fidelity: "original_body"
          }
        }
      ]
    };

    const finalRecall = {
      ...initialRecall,
      total_count: 3,
      items: [
        ...initialRecall.items,
        {
          kind: "source_passage",
          rank: 2,
          label: "R02",
          source_time: { kind: "known", at: "2023-07-02T11:00:00.000Z" },
          payload_available: true,
          fragments: [
            {
              start_byte: 0,
              end_byte: 66,
              text: "User: Caroline: Final-only witness confirming Stockholm, Sweden.",
              issued_spans: []
            }
          ],
          coverage: {
            covered_intervals: [{ start_byte: 0, end_byte: 66 }],
            retained_extent: "body",
            more_before: false,
            more_after: false,
            next_offset: null,
            original_fidelity: "original_body"
          }
        }
      ],
      task_delivery_receipt: {
        contract_version: 1,
        task_revision: "caller-task-1",
        semantic_status: "partial_with_bounds",
        scope_status: "open",
        execution_status: "completed",
        execution_stop_reason: "no_unresolved_gaps",
        within_wire_budget: true,
        conditional_on_extraction: true,
        has_informative_bound: false
      }
    };

    const runRecall = vi.fn(async (args: Record<string, unknown>) => {
      if (args.task_evidence !== undefined) return finalRecall;
      if (args.query === "Caroline home country") return bridgeRecall;
      return initialRecall;
    });

    const runOpenPointer = vi.fn(async (args: Record<string, unknown>) => ({
      object_kind: "source_evidence",
      target: {
        kind: "source_evidence",
        workspace_id: "locomo10:conv-26",
        root_kind: "source_record",
        root_id: `sha256:root-${String(args.label)}`,
        source_version: "host-session-v1",
        content_digest: `sha256:${"a".repeat(64)}`,
        evidence_object_id: null
      },
      content: {
        content: "User: Caroline: Full opened turn from my home country, Sweden.",
        span: { content_start: 0, content_end: 62, content_complete: true },
        source_time: { kind: "known", at: "2023-06-27T10:37:00.000Z" },
        issued_spans: [
          {
            span_id: "sp_1111222233334444_S1",
            rel_start: 0,
            rel_end: 62,
            abs_start: 0,
            abs_end: 62,
            kind: "exposure",
            text: "User: Caroline: Full opened turn from my home country, Sweden."
          }
        ]
      },
      adjacent_context: [
        {
          relation: "next_round_in_session",
          step: 1,
          target: {
            kind: "source_evidence",
            workspace_id: "locomo10:conv-26",
            root_kind: "source_record",
            root_id: `sha256:adj-${String(args.label)}`,
            source_version: "host-session-v1",
            content_digest: `sha256:${"b".repeat(64)}`,
            evidence_object_id: null
          },
          content: "User: Melanie: Caroline moving from her home country is inspiring.",
          span: { content_start: 0, content_end: 66, content_complete: true },
          source_time: { kind: "known", at: "2023-06-27T10:38:00.000Z" },
          issued_spans: [
            {
              span_id: "sp_aaaabbbbccccdddd_S1",
              rel_start: 0,
              rel_end: 66,
              abs_start: 0,
              abs_end: 66,
              kind: "sentence",
              text: "User: Melanie: Caroline moving from her home country is inspiring."
            }
          ]
        }
      ]
    }));

    const chatCalls: { system: string; user: string }[] = [];
    const chat = vi.fn(async (system: string, user: string) => {
      chatCalls.push({ system, user });
      if (user.includes("Directory lines:")) {
        return JSON.stringify({
          question_time_intervals: [{ start: "2023-06-01", end: "2023-06-30" }],
          evidence_conditions: [{ statement: "Caroline named her home country", speaker: "user", anchors: ["home country"] }],
          bridge_queries: ["Caroline home country"],
          directory_labels: ["R08"],
          objective_kind: "open_qa",
          identity_sort: "entity"
        });
      }
      const ptrLine = user.split("\n").find((l) => l.includes("Full opened turn")) ?? "[C01]";
      const ptrRef = /^\[(C\d+)\]/u.exec(ptrLine)?.[1] ?? "C01";
      const adjLine = user.split("\n").find((l) => l.includes("Melanie: Caroline moving")) ?? "[C02]";
      const adjRef = /^\[(C\d+)\]/u.exec(adjLine)?.[1] ?? "C02";
      return JSON.stringify({
        observations: [
          { ref: ptrRef, subject_match: "true", category_match: "true", realization_state: "realized_historical", entity_slug: "sweden" },
          { ref: adjRef, subject_match: "false", category_match: "true", realization_state: "realized_historical", entity_slug: "" }
        ]
      });
    });

    const nav = await runPublicQaNavigation({
      question: "Where did Caroline move from 4 years ago?",
      questionDate: "2023-10-25T00:00:00.000Z",
      isoClock: "2023-10-25T00:00:00.000Z",
      workspaceId: "locomo10:conv-26",
      chat,
      runRecall,
      runOpenPointer
    });

    expect(chatCalls).toHaveLength(2);
    expect(nav.stats.plannerStatus).toBe("ok");
    expect(nav.stats.bridgeRecallCalls).toBe(1);
    expect(nav.stats.issuedSpansOffered).toBe(4);
    expect(nav.stats.admittedProposalsSent).toBe(2);
    expect(nav.taskEvidence.observation_proposals?.some((p) => p.mention_span_id === "sp_1111222233334444_S1" && p.source_target !== undefined)).toBe(true);
    expect(nav.taskEvidence.observation_proposals?.some((p) => p.mention_span_id === "sp_aaaabbbbccccdddd_S1" && p.source_target !== undefined)).toBe(true);
    expect(runOpenPointer).toHaveBeenCalledWith(expect.objectContaining({ response_view: "full", include_issued_spans: true }));
    const recallArgs = runRecall.mock.calls.map(([args]) => args as Record<string, unknown>);
    expect(recallArgs.filter((c) => c.task_evidence === undefined).every((c) =>
      c.response_view === "passage" && c.max_results === 24 && c.include_issued_spans === true
    )).toBe(true);
    expect(recallArgs.filter((c) => c.task_evidence !== undefined)).toEqual([
      expect.objectContaining({
        response_view: "full",
        max_results: 20,
        task_evidence: expect.objectContaining({ max_observation_steps: 4 })
      })
    ]);
    expect(nav.distilledPassages.some((p) => p.content.includes("Final-only witness confirming Stockholm"))).toBe(true);
    expect(nav.distilledPassages.some((p) => p.objectId === "del-init-1:R01")).toBe(false);
    expect(nav.distilledPassages.some((p) => p.objectId === "del-bridge-1:R01")).toBe(false);
    expect(nav.distilledPassages.some((p) => p.objectId === "sha256:root-R01")).toBe(true);
    expect(nav.distilledPassages.some((p) => p.content.includes("Full opened turn from my home country"))).toBe(true);
  });

  it("drops out-of-corpus historical question_time_intervals and fast-paths <=54 packed passages without redundant Map calls", async () => {
    const makeItem = (idx: number, text: string) => ({
      kind: "source_passage",
      rank: idx,
      label: `R${String(idx).padStart(2, "0")}`,
      source_time: { kind: "known", at: "2023-05-22T10:00:00.000Z" },
      payload_available: true,
      fragments: [{ start_byte: 0, end_byte: text.length, text, issued_spans: [] }],
      coverage: { covered_intervals: [{ start_byte: 0, end_byte: text.length }], retained_extent: "body", more_before: false, more_after: false, next_offset: null, original_fidelity: "original_body" }
    });
    const recallPage = {
      response_view: "passage",
      passage_version: 1,
      passage_kind: "page",
      delivery_id: "del-many",
      total_count: 12,
      items: Array.from({ length: 12 }, (_, i) =>
        makeItem(i + 1, i === 11 ? "User: Started a Wednesday yoga class after work." : `User: Unrelated filler note number ${i + 1} with enough length to stand alone.`)
      )
    };
    const recallCalls: Record<string, unknown>[] = [];
    const runRecall = vi.fn(async (args: Record<string, unknown>) => {
      recallCalls.push(args);
      return recallPage;
    });
    const chat = vi.fn(async (system: string) => {
      if (system.includes("bridge_queries")) {
        return JSON.stringify({
          question_time_intervals: [{ start: "2020-01-01", end: "2020-03-31" }],
          evidence_conditions: [],
          bridge_queries: [],
          directory_labels: [],
          objective_kind: "exact_count",
          identity_sort: "weekday_slot"
        });
      }
      return JSON.stringify({ observations: [] });
    });

    const nav = await runPublicQaNavigation({
      question: "How many days a week do I attend fitness classes?",
      questionDate: "2023-05-30T00:00:00.000Z",
      chat,
      runRecall,
      runOpenPointer: vi.fn(async () => ({}))
    });

    expect(recallCalls.every((c) => c.query_coordinates === undefined)).toBe(true);
    expect(recallCalls.filter((c) => c.task_evidence === undefined).every((c) => c.response_view === "passage")).toBe(true);
    expect(recallCalls.some((c) => c.response_view === "full" && (c.task_evidence as { max_observation_steps?: number } | undefined)?.max_observation_steps === 4)).toBe(true);
    expect(nav.mapInvoked).toBe(false);
    expect(nav.distilledPassages.length).toBeGreaterThanOrEqual(9);
    expect(nav.distilledPassages.length).toBeLessThanOrEqual(12);
    expect(nav.distilledPassages.some((p) => p.content.includes("Wednesday yoga class"))).toBe(true);
  });
});
