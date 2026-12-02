import { describe, expect, it, vi } from "vitest";
import { AlayaError, TaskDeliveryReceiptSchema } from "@do-soul/alaya-protocol";
import {
  admitGroundedObservations, bindCallerTaskEvidence, issueHostSpanCatalog, reduceTaskEvidence
} from "@do-soul/alaya-core";
import { buildQaAnswerContextReceipt } from "../../../runs/qa/qa-answer-context.js";
import { convergeQaCandidates, extractVerbatimTurnSlice, locateVerbatimQuoteSpan } from "../../../runs/qa/qa-chunked-reader.js";
import {
  buildPostMergePinnedExcerpts,
  compactPostMapDistilledPassages,
  MAX_DISTILLED_UNION_CHARS,
  MAX_DISTILLED_UNION_PASSAGES,
  mergeTopAnchorsWithMapHits
} from "../../../runs/qa/qa-navigator-pack.js";
import { adaptCoordinatesForQuery, runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";
import { COORDINATE_PLANNER_SYSTEM, planPublicRecallNavigation } from "../../../runs/qa/qa-contract-compiler.js";
import { isProduciblePremiseVarKey, normalizePremiseVarKey } from "../../../runs/qa/qa-proposal-grounding.js";
import {
  collectReceiptFollowupQueries, collectReceiptOpenPointerPlans, inspectTaskDeliveryReceipt
} from "../../../runs/qa/qa-receipt-feedback.js";
import { collectCandidateSpanMenu, collectUnopenedDirectoryMenu, surfaceTokenSet } from "../../../runs/qa/qa-span-menu.js";
import {
  buildTaskEvidenceProposals, mergeTaskEvidenceRequests, normalizeCanonicalEntitySlug
} from "../../../runs/qa/qa-task-evidence-proposals.js";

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
      const ptrRef = /^\[(C\d+)(?:\s*\|[^\]]*)?\]/u.exec(ptrLine)?.[1] ?? "C01";
      const adjLine = user.split("\n").find((l) => l.includes("Melanie: Caroline moving")) ?? "[C02]";
      const adjRef = /^\[(C\d+)(?:\s*\|[^\]]*)?\]/u.exec(adjLine)?.[1] ?? "C02";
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
    expect(nav.stats.bridgeRecallCalls).toBe(2);
    expect(nav.stats.issuedSpansOffered).toBe(4);
    expect(nav.stats.admittedProposalsSent).toBe(2);
    expect(nav.taskEvidence.observation_proposals?.some((p) => p.mention_span_id === "sp_1111222233334444_S1" && p.source_target !== undefined)).toBe(true);
    expect(nav.taskEvidence.observation_proposals?.some((p) => p.mention_span_id === "sp_aaaabbbbccccdddd_S1" && p.source_target !== undefined)).toBe(true);
    expect(runOpenPointer).toHaveBeenCalledWith(expect.objectContaining({ response_view: "full", include_issued_spans: true }));
    const recallArgs = runRecall.mock.calls.map(([args]) => args as Record<string, unknown>);
    expect(recallArgs.filter((c) => c.task_evidence === undefined).every((c) =>
      c.response_view === "passage" && c.max_results === 24 && c.include_issued_spans === true
    )).toBe(true);
    const expectedCoords = {
      question_time: { intervals: [{ start: "2023-06-01", end: "2023-06-30" }] },
      evidence_conditions: [{ statement: "Caroline named her home country", speaker: "user", anchors: [] }],
      evidence_relation: "derived"
    };
    const primaryCoordCall = recallArgs.find((c) => c.query === "Where did Caroline move from 4 years ago?" && c.query_coordinates !== undefined);
    expect(primaryCoordCall?.query_coordinates).toEqual(expectedCoords);
    const bridgeArgs = recallArgs.find((c) => c.query === "Caroline home country");
    expect(bridgeArgs?.query_coordinates).toEqual(expectedCoords);
    expect(recallArgs.filter((c) => c.task_evidence !== undefined)).toEqual([
      expect.objectContaining({
        response_view: "passage",
        max_results: 20,
        query_coordinates: expectedCoords,
        task_evidence: expect.objectContaining({ max_observation_steps: 4 })
      })
    ]);
    expect(nav.distilledPassages.some((p) => p.content.includes("Final-only witness confirming Stockholm"))).toBe(true);
    expect(nav.distilledPassages.some((p) => p.objectId === "del-init-1:R01")).toBe(false);
    expect(nav.distilledPassages.some((p) => p.objectId === "del-bridge-1:R01")).toBe(false);
    expect(nav.distilledPassages.some((p) => p.objectId === "sha256:root-R01")).toBe(true);
    expect(nav.distilledPassages.some((p) => p.content.includes("Full opened turn from my home country"))).toBe(true);
  });

  it("preserves valid ISO question_time_intervals outside initialRecall dates (while rejecting invalid calendar dates) and fast-paths <=54 packed passages without redundant Map calls", async () => {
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
          question_time_intervals: [{ start: "2020-01-01", end: "2020-03-31" }, { start: "2023-02-30", end: "2023-03-01" }],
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

    const coordRecalls = recallCalls.filter((c) => c.query_coordinates !== undefined);
    expect(coordRecalls).toHaveLength(2);
    expect(coordRecalls[0]?.query_coordinates).toEqual({ question_time: { intervals: [{ start: "2020-01-01", end: "2020-03-31" }] } });
    expect(nav.taskEvidence.contract.temporal_requirement).toEqual({ kind: "any" });
    expect(recallCalls.filter((c) => c.task_evidence === undefined).every((c) => c.response_view === "passage")).toBe(true);
    expect(recallCalls.some((c) => c.response_view === "passage" && (c.task_evidence as { max_observation_steps?: number } | undefined)?.max_observation_steps === 4)).toBe(true);
    expect(nav.mapInvoked).toBe(false);
    expect(nav.distilledPassages.length).toBeGreaterThanOrEqual(9);
    expect(nav.distilledPassages.length).toBeLessThanOrEqual(12);
    expect(nav.distilledPassages.some((p) => p.content.includes("Wednesday yoga class"))).toBe(true);
  });

  it("walks step-2 short-turn frontiers, prioritizes Map hits first, and indexes post-merge pinnedExcerpts by final Memory k", async () => {
    const digestA = `sha256:${"a".repeat(64)}`;
    const digestB = `sha256:${"b".repeat(64)}`;
    const initialRecall = {
      response_view: "passage",
      delivery_id: "del-front",
      items: Array.from({ length: 18 }, (_, i) => {
        const text = i === 0
          ? "User: Sam: Short opening question?"
          : i === 16
            ? "User: Elena: I joined a coastal rowing club in harbor town."
            : `User: Sam: Routine daily log entry number ${i + 1} with filler words.`.padEnd(1_600, " x");
        return {
          kind: "source_passage",
          rank: i + 1,
          label: `R${String(i + 1).padStart(2, "0")}`,
          source_time: { kind: "known", at: `2023-05-${String(i + 1).padStart(2, "0")}T10:00:00.000Z` },
          payload_available: true,
          target: {
            kind: "source_evidence",
            root_kind: "source_record",
            root_id: `sha256:root-r${String(i + 1).padStart(2, "0")}`,
            source_version: "v1",
            content_digest: digestA
          },
          fragments: [{ start_byte: 0, end_byte: text.length, text }]
        };
      })
    };

    const runOpenPointer = vi.fn(async (args: Record<string, unknown>) => {
      if (args.label === "R01") {
        return {
          object_kind: "source_evidence",
          target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:root-r01", source_version: "v1", content_digest: digestA },
          content: { content: "User: Sam: Short opening question?", span: { content_start: 0, content_end: 34, content_complete: true }, source_time: { kind: "known", at: "2023-05-01T10:00:00.000Z" } },
          adjacent_context: [{
            relation: "next_round_in_session",
            step: 2,
            target: { kind: "source_evidence", workspace_id: "ws-front", root_kind: "source_record", root_id: "sha256:frontier-r3", source_version: "v1", content_digest: digestB },
            content: "User: Elena: Frontier turn revealed the exact club boatyard.",
            span: { content_start: 0, content_end: 58, content_complete: true },
            source_time: { kind: "known", at: "2023-05-01T10:02:00.000Z" }
          }]
        };
      }
      const sourceTarget = args.source_target as { root_id?: string } | undefined;
      return {
        object_kind: "source_evidence",
        target: { kind: "source_evidence", root_kind: "source_record", root_id: sourceTarget?.root_id ?? `sha256:open-${String(args.label ?? "x")}`, source_version: "v1", content_digest: digestB },
        content: {
          content: sourceTarget?.root_id === "sha256:frontier-r3"
            ? "User: Elena: Frontier turn revealed the exact club boatyard."
            : `User: Sam: Opened turn ${String(args.label ?? "")}.`,
          span: { content_start: 0, content_end: 58, content_complete: true },
          source_time: { kind: "known", at: "2023-05-01T10:02:00.000Z" }
        }
      };
    });

    const chat = vi.fn(async (system: string, user: string) => {
      if (system.includes("bridge_queries")) {
        return JSON.stringify({ question_time_intervals: [], evidence_conditions: [], bridge_queries: [], directory_labels: [], objective_kind: "open_qa", identity_sort: "entity" });
      }
      if (user.includes("Memory batch:")) {
        const hits: { handle: string; quote: string; reason: string }[] = [];
        for (const m of user.matchAll(/\[(B\d+)\s*\|[^\]]*\]\n([^\n]+)/gu)) {
          if (m[2]!.includes("coastal rowing club") || m[2]!.includes("club boatyard")) {
            hits.push({ handle: m[1]!, quote: m[2]!, reason: "rowing club clue" });
          }
        }
        return JSON.stringify({ hits });
      }
      return JSON.stringify({ observations: [] });
    });

    const nav = await runPublicQaNavigation({
      question: "Where did Elena join a rowing club?",
      questionDate: "2023-06-01T00:00:00.000Z",
      chat,
      runRecall: vi.fn(async () => initialRecall),
      runOpenPointer
    });

    expect(runOpenPointer).toHaveBeenCalledWith(expect.objectContaining({
      source_target: expect.objectContaining({ root_id: "sha256:frontier-r3" }),
      byte_budget: 24_576,
      adjacent_turns: 2
    }));
    expect(nav.mapInvoked).toBe(true);
    const frontierIdx = nav.distilledPassages.findIndex((p) => p.content.includes("club boatyard")) + 1;
    const rowingIdx = nav.distilledPassages.findIndex((p) => p.content.includes("coastal rowing club")) + 1;
    const unhitAnchorIdx = nav.distilledPassages.findIndex((p) => p.content.includes("Routine daily log entry number 2")) + 1;
    const unhitNonAnchorIdx = nav.distilledPassages.findIndex((p) => p.content.includes("Routine daily log entry number 8"));
    expect(frontierIdx).toBeGreaterThan(0);
    expect(rowingIdx).toBeGreaterThan(0);
    expect(unhitAnchorIdx).toBe(0);
    expect(nav.distilledPassages.filter((p) => p.content.includes("Routine daily log entry")).length).toBeLessThanOrEqual(2);
    expect(unhitNonAnchorIdx).toBe(-1);
    expect(nav.pinnedExcerpts.some((line) => line.startsWith(`[Memory ${frontierIdx} | recorded=`) && line.includes("speaker=Elena]"))).toBe(true);
    expect(nav.pinnedExcerpts.some((line) => line.startsWith(`[Memory ${rowingIdx} | recorded=`) && line.includes("speaker=Elena]"))).toBe(true);
  });

  it("binds post-merge excerpts to the exact disjoint passage and turn speaker when objectId repeats", () => {
    const firstSpan = {
      objectId: "src_shared_doc",
      content: "User: Marco: Morning coffee at the station.\nAssistant: Sounds relaxing!",
      eventDate: "2023-05-20T09:00:00.000Z",
      sourceRank: 1
    };
    const secondSpan = {
      objectId: "src_shared_doc",
      content: "User: Marco: Signed up for the ceramics workshop.\nAssistant: The kiln orientation starts on Friday.",
      eventDate: "2023-05-20T18:00:00.000Z",
      sourceRank: 2
    };
    const excerpts = buildPostMergePinnedExcerpts(
      [firstSpan, secondSpan],
      [
        { objectId: "src_shared_doc", quote: "kiln orientation starts on Friday", candidate: secondSpan },
        { objectId: "src_shared_doc", quote: "ceramics workshop" }
      ],
      "2023-05-25T00:00:00.000Z"
    );
    expect(excerpts).toHaveLength(2);
    expect(excerpts[0]).toContain("[Memory 2 |");
    expect(excerpts[0]).toContain("delta_days=5");
    expect(excerpts[0]).toContain("speaker=Assistant]");
    expect(excerpts[1]).toContain("[Memory 2 |");
    expect(excerpts[1]).toContain("speaker=Marco]");

    // Non-occurring quote across repeated objectId returns [] instead of falling back to bucket[0]
    expect(buildPostMergePinnedExcerpts(
      [firstSpan, secondSpan],
      [{ objectId: "src_shared_doc", quote: "totally absent phrase" }],
      "2023-05-25T00:00:00.000Z"
    )).toEqual([]);
  });

  it("keeps all 14 Map-quoted candidates alongside 2 unquoted anchors within MAX_DISTILLED_UNION_PASSAGES/CHARS", () => {
    expect(MAX_DISTILLED_UNION_PASSAGES).toBe(32);
    expect(MAX_DISTILLED_UNION_CHARS).toBe(26_000);
    const anchors = Array.from({ length: 2 }, (_, i) => ({
      objectId: `anchor-${i + 1}`,
      content: `User: Unquoted anchor ${i + 1} `.padEnd(1_500, "a"),
      sourceRank: i + 1
    }));
    const quoted = Array.from({ length: 14 }, (_, i) => ({
      objectId: `quoted-${i + 1}`,
      content: `User: Map-quoted candidate ${i + 1} `.padEnd(1_500, "b"),
      sourceRank: 10 + i
    }));
    const allPacked = [...anchors, ...quoted];
    const matchedQuotes = quoted.map((candidate, i) => ({
      objectId: candidate.objectId,
      quote: `Map-quoted candidate ${i + 1}`,
      candidate
    }));
    const merged = mergeTopAnchorsWithMapHits(quoted, allPacked, matchedQuotes);
    expect(merged).toHaveLength(16);
    for (const q of quoted) expect(merged).toContain(q);
    for (const a of anchors) expect(merged).toContain(a);

    // Near char ceiling: unquoted anchors must NOT evict Map-quoted candidates
    const tightQuoted = Array.from({ length: 18 }, (_, i) => ({
      objectId: `tight-q-${i + 1}`,
      content: `User: Tight quote ${i + 1} `.padEnd(1_400, "c"),
      sourceRank: 10 + i
    }));
    const tightAnchors = Array.from({ length: 2 }, (_, i) => ({
      objectId: `tight-a-${i + 1}`,
      content: `User: Heavy unquoted anchor ${i + 1} `.padEnd(1_500, "d"),
      sourceRank: i + 1
    }));
    const tightMerged = mergeTopAnchorsWithMapHits(
      tightQuoted,
      [...tightAnchors, ...tightQuoted],
      tightQuoted.map((c, i) => ({ objectId: c.objectId, quote: `Tight quote ${i + 1}`, candidate: c }))
    );
    expect(tightMerged.reduce((sum, c) => sum + c.content.length, 0)).toBeLessThanOrEqual(MAX_DISTILLED_UNION_CHARS);
    for (const q of tightQuoted) expect(tightMerged).toContain(q);
    expect(tightMerged.filter((c) => c.objectId.startsWith("tight-a-")).length).toBe(0);
  });

  it("does not suppress step-2 byte-0 frontier opens for roots previously opened only at start_offset 24576", async () => {
    const digestA = `sha256:${"a".repeat(64)}`;
    const digestB = `sha256:${"b".repeat(64)}`;
    const digestC = `sha256:${"c".repeat(64)}`;
    const initialRecall = {
      response_view: "passage",
      delivery_id: "del-cov",
      items: [
        {
          kind: "source_passage",
          rank: 1,
          label: "R01",
          source_time: { kind: "known", at: "2023-05-01T10:00:00.000Z" },
          payload_available: true,
          open_at: 24_576,
          target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:partial-frontier", source_version: "v1", content_digest: digestA },
          fragments: [{ start_byte: 0, end_byte: 25, text: "User: R01 short intro." }],
          coverage: { more_after: true, next_offset: 24_576 }
        },
        {
          kind: "source_passage",
          rank: 2,
          label: "R02",
          source_time: { kind: "known", at: "2023-05-01T10:01:00.000Z" },
          payload_available: true,
          target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:anchor-short", source_version: "v1", content_digest: digestB },
          fragments: [{ start_byte: 0, end_byte: 24, text: "User: R02 short turn." }],
          coverage: { more_after: false, next_offset: null }
        },
        {
          kind: "source_passage",
          rank: 3,
          label: "R03",
          source_time: { kind: "known", at: "2023-05-01T10:02:00.000Z" },
          payload_available: true,
          target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:zero-already", source_version: "v1", content_digest: digestC },
          fragments: [{ start_byte: 0, end_byte: 24, text: "User: R03 short turn." }],
          coverage: { more_after: false, next_offset: null }
        }
      ]
    };

    const runOpenPointer = vi.fn(async (args: Record<string, unknown>) => {
      if (args.label === "R01") {
        return {
          object_kind: "source_evidence",
          target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:partial-frontier", source_version: "v1", content_digest: digestA },
          content: { content: "Tail opened at 24576", span: { content_start: 24_576, content_end: 24_620, content_complete: false } }
        };
      }
      if (args.label === "R02") {
        return {
          object_kind: "source_evidence",
          target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:anchor-short", source_version: "v1", content_digest: digestB },
          content: { content: "User: R02 short turn.", span: { content_start: 0, content_end: 21, content_complete: true } },
          adjacent_context: [
            {
              relation: "next_round_in_session",
              step: 2,
              target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:partial-frontier", source_version: "v1", content_digest: digestA },
              content: "User: Frontier byte-0 prefix turn.",
              span: { content_start: 0, content_end: 34, content_complete: false }
            },
            {
              relation: "next_round_in_session",
              step: 2,
              target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:zero-already", source_version: "v1", content_digest: digestC },
              content: "User: Zero already turn.",
              span: { content_start: 0, content_end: 24, content_complete: true }
            }
          ]
        };
      }
      if (args.label === "R03") {
        return {
          object_kind: "source_evidence",
          target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:zero-already", source_version: "v1", content_digest: digestC },
          content: { content: "User: R03 short turn.", span: { content_start: 0, content_end: 21, content_complete: true } }
        };
      }
      const sourceTarget = args.source_target as { root_id?: string };
      return {
        object_kind: "source_evidence",
        target: { kind: "source_evidence", root_kind: "source_record", root_id: sourceTarget?.root_id ?? "unknown", source_version: "v1", content_digest: digestA },
        content: { content: "User: Frontier byte-0 prefix turn.", span: { content_start: 0, content_end: 34, content_complete: false } }
      };
    });

    const chat = vi.fn(async (system: string) => {
      if (system.includes("bridge_queries")) {
        return JSON.stringify({ question_time_intervals: [], evidence_conditions: [], bridge_queries: [], directory_labels: [], objective_kind: "open_qa" });
      }
      return JSON.stringify({ observations: [] });
    });

    await runPublicQaNavigation({
      question: "What happened at byte 0?",
      questionDate: "2023-06-01T00:00:00.000Z",
      chat,
      runRecall: vi.fn(async () => initialRecall),
      runOpenPointer
    });

    const frontierCalls = runOpenPointer.mock.calls
      .map(([args]) => args as { source_target?: { root_id?: string } })
      .filter((args) => args.source_target !== undefined);
    expect(frontierCalls.map((c) => c.source_target?.root_id)).toEqual(["sha256:partial-frontier"]);
  });

  it("bounds oversized first quoted candidates to 10,000 chars within 34,000 and omits excluded candidate refs without rebinding", () => {
    const oversizedFirst = {
      objectId: "oversized-1",
      content: `User: First oversized quote marker ${"x".repeat(40_000)}`,
      eventDate: "2023-05-10T10:00:00.000Z",
      sourceRank: 1
    };
    const followUp = {
      objectId: "followup-2",
      content: "User: Second Map-quoted evidence turn.",
      eventDate: "2023-05-11T10:00:00.000Z",
      sourceRank: 2
    };
    const merged = mergeTopAnchorsWithMapHits(
      [oversizedFirst, followUp],
      [oversizedFirst, followUp],
      [
        { objectId: oversizedFirst.objectId, quote: "First oversized quote marker", candidate: oversizedFirst },
        { objectId: followUp.objectId, quote: "Second Map-quoted evidence turn.", candidate: followUp }
      ]
    );
    expect(merged).toHaveLength(2);
    expect(merged[0]!.content.length).toBe(10_000);
    expect(merged.reduce((sum, c) => sum + c.content.length, 0)).toBeLessThanOrEqual(MAX_DISTILLED_UNION_CHARS);
    const excerpts = buildPostMergePinnedExcerpts(
      merged,
      [
        { objectId: oversizedFirst.objectId, quote: "First oversized quote marker", candidate: oversizedFirst },
        { objectId: followUp.objectId, quote: "Second Map-quoted evidence turn.", candidate: followUp }
      ],
      "2023-06-01T00:00:00.000Z"
    );
    expect(excerpts).toHaveLength(2);
    expect(excerpts[0]).toContain("[Memory 1 |");
    expect(excerpts[1]).toContain("[Memory 2 |");

    // Excluded candidate ref sharing objectId with a retained disjoint passage must NOT rebind
    const retainedDisjoint = {
      objectId: "shared-obj",
      content: "User: Retained span with shared phrase inside.",
      eventDate: "2023-05-12T10:00:00.000Z"
    };
    const excludedCandidate = {
      objectId: "shared-obj",
      content: "User: Excluded span with shared phrase inside.",
      eventDate: "2023-05-13T10:00:00.000Z"
    };
    expect(buildPostMergePinnedExcerpts(
      [retainedDisjoint],
      [{ objectId: "shared-obj", quote: "shared phrase inside", candidate: excludedCandidate }],
      "2023-06-01T00:00:00.000Z"
    )).toEqual([]);
  });

  it("fair-share bounds four 10,000-char Map-quoted candidates including a quote at char 9,200 within 34,000 chars", () => {
    const pad9180 = "p".repeat(9_180);
    const makeTenK = (idx: number, tailQuote: boolean) => ({
      objectId: `tenk-${idx}`,
      content: tailQuote
        ? `User: Speaker${idx}: Opening turn summary.\nUser: Speaker${idx}: ${pad9180} crucial late fact ${idx} at 9200.`.padEnd(10_000, "q")
        : `User: Speaker${idx}: crucial early fact ${idx} `.padEnd(10_000, "r"),
      eventDate: `2023-05-1${idx}T10:00:00.000Z`,
      sourceRank: idx
    });
    const candidates = [
      makeTenK(1, false),
      makeTenK(2, false),
      makeTenK(3, false),
      makeTenK(4, true)
    ];
    const matchedQuotes = candidates.map((candidate, idx) => ({
      objectId: candidate.objectId,
      quote: idx === 3 ? "crucial late fact 4 at 9200" : `crucial early fact ${idx + 1}`,
      candidate
    }));
    const merged = mergeTopAnchorsWithMapHits(candidates, candidates, matchedQuotes);
    expect(merged).toHaveLength(4);
    expect(merged.reduce((sum, c) => sum + c.content.length, 0)).toBeLessThanOrEqual(MAX_DISTILLED_UNION_CHARS);
    expect(merged[3]!.content).toContain("crucial late fact 4 at 9200");

    const excerpts = buildPostMergePinnedExcerpts(merged, matchedQuotes, "2023-06-01T00:00:00.000Z");
    expect(excerpts).toHaveLength(4);
    expect(excerpts[0]).toContain("[Memory 1 |");
    expect(excerpts[1]).toContain("[Memory 2 |");
    expect(excerpts[2]).toContain("[Memory 3 |");
    expect(excerpts[3]).toContain("[Memory 4 |");
    expect(excerpts[3]).toContain("speaker=Speaker4]");
    expect(excerpts[3]).toContain("crucial late fact 4 at 9200");
  });

  it("reserves minimal quote cores across 32 quoted candidates so 4 multi-turn quotes in one 10k passage stay pinned and unclipped", () => {
    const turnPad = "m".repeat(190);
    const tailPad = "n".repeat(190);
    const quotePhrases = [
      "verified clue alpha one",
      "verified clue beta two",
      "verified clue gamma three",
      "verified clue delta four"
    ];
    const turns = quotePhrases.map(
      (phrase, i) => `User: MultiSpeaker${i + 1}: ${turnPad} ${phrase} ${tailPad}`
    );
    expect(turns.every((t) => t.length > 380)).toBe(true);
    const multiQuoteCand = {
      objectId: "cand-multi-1",
      content: `${turns.join("\n")}\n${"z".repeat(8_500)}`.slice(0, 10_000),
      eventDate: "2023-05-01T10:00:00.000Z",
      sourceRank: 1
    };
    const otherCands = Array.from({ length: 31 }, (_, i) => ({
      objectId: `cand-${i + 2}`,
      content: `User: OtherSpeaker${i + 2}: isolated fact ${i + 2} `.padEnd(10_000, "k"),
      eventDate: `2023-05-${String((i % 20) + 2).padStart(2, "0")}T10:00:00.000Z`,
      sourceRank: i + 2
    }));
    const all32 = [multiQuoteCand, ...otherCands];
    const matchedQuotes = [
      ...quotePhrases.map((quote) => {
        const ext = extractVerbatimTurnSlice(multiQuoteCand.content, quote)!;
        expect(ext.slice.length).toBeGreaterThanOrEqual(320);
        return { objectId: multiQuoteCand.objectId, quote, candidate: multiQuoteCand, seg: ext.seg, slice: ext.slice };
      }),
      ...otherCands.map((cand, i) => {
        const quote = `isolated fact ${i + 2}`;
        const ext = extractVerbatimTurnSlice(cand.content, quote)!;
        return { objectId: cand.objectId, quote, candidate: cand, seg: ext.seg, slice: ext.slice };
      })
    ];

    const merged = mergeTopAnchorsWithMapHits(all32, all32, matchedQuotes);
    expect(merged).toHaveLength(32);
    expect(merged.reduce((sum, c) => sum + c.content.length, 0)).toBeLessThanOrEqual(MAX_DISTILLED_UNION_CHARS);
    for (const phrase of quotePhrases) {
      expect(merged[0]!.content).toContain(phrase);
    }

    const excerpts = buildPostMergePinnedExcerpts(merged, matchedQuotes, "2023-06-01T00:00:00.000Z");
    const mem1Excerpts = excerpts.filter((line) => line.startsWith("[Memory 1 |"));
    expect(mem1Excerpts).toHaveLength(4);
    for (const [idx, phrase] of quotePhrases.entries()) {
      expect(mem1Excerpts[idx]).toContain(phrase);
      expect(mem1Excerpts[idx]).toContain(`speaker=MultiSpeaker${idx + 1}]`);
    }

    const receipt = buildQaAnswerContextReceipt(merged, {
      questionDate: "2023-06-01T00:00:00.000Z",
      pinnedExcerpts: excerpts,
      maxChars: 42_000
    });
    for (const phrase of quotePhrases) {
      expect(receipt.context).toContain(phrase);
    }
    const pinnedBlock = receipt.context.slice(receipt.context.indexOf("[Pinned Verbatim Excerpts]"));
    for (const phrase of quotePhrases) {
      expect(pinnedBlock).toContain(phrase);
    }
  });

  it("retains a full 240-char late quote verbatim across extractVerbatimTurnSlice, fair-share union, and pinned excerpts", () => {
    const quoteLead = "Exact 240-char late witness clause ";
    const quoteTail = " end-tail-marker.";
    const longQuote240 = `${quoteLead}${"q".repeat(240 - quoteLead.length - quoteTail.length)}${quoteTail}`;
    expect(longQuote240.length).toBe(240);
    const lateTurn = `User: LateSpeaker: ${"a".repeat(250)} ${longQuote240} ${"b".repeat(130)}`;
    expect(lateTurn.length).toBeGreaterThan(600);
    const secondTurn = `User: SecondSpeaker: ${"c".repeat(200)} secondary witness clue ${"d".repeat(200)}`;
    const cand1 = {
      objectId: "cand-late-240",
      content: `${lateTurn}\n${secondTurn}\n${"z".repeat(9_000)}`.slice(0, 10_000),
      eventDate: "2023-05-01T10:00:00.000Z",
      sourceRank: 1
    };
    const other31 = Array.from({ length: 31 }, (_, i) => ({
      objectId: `late-other-${i + 2}`,
      content: `User: Other${i + 2}: isolated fact ${i + 2} `.padEnd(10_000, "k"),
      eventDate: `2023-05-${String((i % 20) + 2).padStart(2, "0")}T10:00:00.000Z`,
      sourceRank: i + 2
    }));
    const all32 = [cand1, ...other31];
    const ext240 = extractVerbatimTurnSlice(cand1.content, longQuote240)!;
    expect(ext240.slice).toContain(longQuote240);
    const extSecond = extractVerbatimTurnSlice(cand1.content, "secondary witness clue")!;
    const matchedQuotes = [
      { objectId: cand1.objectId, quote: longQuote240, candidate: cand1, seg: ext240.seg, slice: ext240.slice },
      { objectId: cand1.objectId, quote: "secondary witness clue", candidate: cand1, seg: extSecond.seg, slice: extSecond.slice },
      ...other31.map((c, i) => {
        const quote = `isolated fact ${i + 2}`;
        const ext = extractVerbatimTurnSlice(c.content, quote)!;
        return { objectId: c.objectId, quote, candidate: c, seg: ext.seg, slice: ext.slice };
      })
    ];

    const merged = mergeTopAnchorsWithMapHits(all32, all32, matchedQuotes);
    expect(merged).toHaveLength(32);
    expect(merged.reduce((sum, c) => sum + c.content.length, 0)).toBeLessThanOrEqual(MAX_DISTILLED_UNION_CHARS);
    expect(merged[0]!.content).toContain(longQuote240);
    expect(merged[0]!.content).toContain("secondary witness clue");

    const excerpts = buildPostMergePinnedExcerpts(merged, matchedQuotes, "2023-06-01T00:00:00.000Z");
    const mem1Excerpts = excerpts.filter((line) => line.startsWith("[Memory 1 |"));
    expect(mem1Excerpts).toHaveLength(2);
    expect(mem1Excerpts[0]).toContain("speaker=LateSpeaker]");
    expect(mem1Excerpts[0]).toContain(longQuote240);
    expect(mem1Excerpts[1]).toContain("secondary witness clue");

    const receipt = buildQaAnswerContextReceipt(merged, {
      questionDate: "2023-06-01T00:00:00.000Z",
      pinnedExcerpts: excerpts,
      maxChars: 42_000
    });
    const pinnedBlock = receipt.context.slice(receipt.context.indexOf("[Pinned Verbatim Excerpts]"));
    expect(pinnedBlock).toContain(longQuote240);
    expect(pinnedBlock).toContain("secondary witness clue");
  });

  it("maps lowercase UTF-16 offset drift from Turkish 'İ' accurately across extractVerbatimTurnSlice, union, and pinned excerpts", () => {
    const turkishPrefix = "İ".repeat(80);
    const quoteLead = "Exact 240-char Turkish-I drift guard ";
    const quoteTail = " final-ascii-end.";
    const longQuote240 = `${quoteLead}${"x".repeat(240 - quoteLead.length - quoteTail.length)}${quoteTail}`;
    expect(longQuote240.length).toBe(240);
    const turkishTurn = `User: TurkishSpeaker: ${turkishPrefix} ${"a".repeat(120)} ${longQuote240} ${"b".repeat(80)}`;
    const cand1 = {
      objectId: "cand-turkish-i",
      content: `${turkishTurn}\n${"z".repeat(9_500)}`.slice(0, 10_000),
      eventDate: "2023-05-01T10:00:00.000Z",
      sourceRank: 1
    };
    const other31 = Array.from({ length: 31 }, (_, i) => ({
      objectId: `tr-other-${i + 2}`,
      content: `User: Other${i + 2}: isolated fact ${i + 2} `.padEnd(10_000, "k"),
      eventDate: `2023-05-${String((i % 20) + 2).padStart(2, "0")}T10:00:00.000Z`,
      sourceRank: i + 2
    }));
    const all32 = [cand1, ...other31];
    const ext = extractVerbatimTurnSlice(cand1.content, longQuote240)!;
    expect(ext.slice).toContain(longQuote240);

    const matchedQuotes = [
      { objectId: cand1.objectId, quote: longQuote240, candidate: cand1, seg: ext.seg, slice: ext.slice },
      ...other31.map((c, i) => {
        const quote = `isolated fact ${i + 2}`;
        const otherExt = extractVerbatimTurnSlice(c.content, quote)!;
        return { objectId: c.objectId, quote, candidate: c, seg: otherExt.seg, slice: otherExt.slice };
      })
    ];
    const merged = mergeTopAnchorsWithMapHits(all32, all32, matchedQuotes);
    expect(merged).toHaveLength(32);
    expect(merged[0]!.content).toContain(longQuote240);

    const excerpts = buildPostMergePinnedExcerpts(merged, matchedQuotes, "2023-06-01T00:00:00.000Z");
    expect(excerpts[0]).toContain("[Memory 1 |");
    expect(excerpts[0]).toContain("speaker=TurkishSpeaker]");
    expect(excerpts[0]).toContain(longQuote240);

    const receipt = buildQaAnswerContextReceipt(merged, {
      questionDate: "2023-06-01T00:00:00.000Z",
      pinnedExcerpts: excerpts,
      maxChars: 42_000
    });
    const pinnedBlock = receipt.context.slice(receipt.context.indexOf("[Pinned Verbatim Excerpts]"));
    expect(pinnedBlock).toContain(longQuote240);
  });

  it("handles Greek final sigma across exact words ('ΟΣ', 'ΛΟΓΟΣ') and prefix probes ending at 'Σ' inside 'ΟΣΑ'", async () => {
    const lineExact = "User: Νίκος: Το κλειδί είναι ΟΣ και ΛΟΓΟΣ.";
    const linePrefix = "User: Νίκος: Το κλειδί είναι ΟΣΑ και άλλα.";
    const spanStandaloneOs = locateVerbatimQuoteSpan("User: Άννα: Το κλειδί είναι ΟΣ και ΛΟΓΟΣ.", "ΟΣ");
    const spanEinaiOs = locateVerbatimQuoteSpan(lineExact, "είναι ΟΣ");
    const spanLogos = locateVerbatimQuoteSpan(lineExact, "ΛΟΓΟΣ");
    const spanOsaPrefix = locateVerbatimQuoteSpan(linePrefix, "Το κλειδί είναι ΟΣ... και άλλα");
    expect(spanStandaloneOs).toBeDefined();
    expect("User: Άννα: Το κλειδί είναι ΟΣ και ΛΟΓΟΣ.".slice(spanStandaloneOs!.start, spanStandaloneOs!.end)).toBe("ΟΣ");
    expect(spanEinaiOs).toBeDefined();
    expect(lineExact.slice(spanEinaiOs!.start, spanEinaiOs!.end)).toBe("είναι ΟΣ");
    expect(spanLogos).toBeDefined();
    expect(lineExact.slice(spanLogos!.start, spanLogos!.end)).toBe("ΛΟΓΟΣ");
    expect(spanOsaPrefix).toBeDefined();
    expect(linePrefix.slice(spanOsaPrefix!.start, spanOsaPrefix!.end)).toBe("Το κλειδί είναι ΟΣ");

    expect(extractVerbatimTurnSlice(lineExact, "ΟΣ")?.slice).toBe(lineExact);
    expect(extractVerbatimTurnSlice(linePrefix, "Το κλειδί είναι ΟΣ... και άλλα")?.slice).toBe(linePrefix);

    const passages = [
      { objectId: "gr-exact", content: lineExact, eventDate: "2023-05-01T10:00:00.000Z", speaker: "user", sourceRank: 1 },
      { objectId: "gr-prefix", content: linePrefix, eventDate: "2023-05-02T10:00:00.000Z", speaker: "user", sourceRank: 2 },
      ...Array.from({ length: 8 }, (_, i) => ({
        objectId: `gr-pad-${i + 3}`,
        content: `User: Γιώργος: Σημείωση ${i + 3}.`,
        eventDate: `2023-05-0${i + 3}T10:00:00.000Z`,
        sourceRank: i + 3
      }))
    ];
    const converged = await convergeQaCandidates({
      delivered: passages,
      question: "Ποιο είναι το κλειδί;",
      questionDate: "2023-06-01",
      forceMap: true,
      chat: async (_sys, user) => {
        const hits: { handle: string; quote: string; reason: string }[] = [];
        for (const m of user.matchAll(/\[(B\d+)\s*\|[^\]]*\]\n([^\n]+)/gu)) {
          if (m[2]!.includes("ΛΟΓΟΣ")) hits.push({ handle: m[1]!, quote: "ΟΣ", reason: "exact" });
          if (m[2]!.includes("ΟΣΑ")) hits.push({ handle: m[1]!, quote: "Το κλειδί είναι ΟΣ... και άλλα", reason: "prefix" });
        }
        return JSON.stringify({ hits });
      }
    });
    expect(converged.matchedQuotes).toHaveLength(2);
    const excerpts = buildPostMergePinnedExcerpts(converged.candidates, converged.matchedQuotes, "2023-06-01");
    expect(excerpts).toHaveLength(2);
    expect(excerpts[0]).toContain("speaker=Νίκος]");
    expect(excerpts[0]).toContain("ΟΣ και ΛΟΓΟΣ");
    expect(excerpts[1]).toContain("speaker=Νίκος]");
    expect(excerpts[1]).toContain("ΟΣΑ και άλλα");
  });

  it("offers Unopened directory lines (D01..) from bridgeResponses to Call 2, opens selected directory_refs as Tier 0, and compacts post-Map", async () => {
    const digestA = `sha256:${"a".repeat(64)}`;
    const digestB = `sha256:${"b".repeat(64)}`;
    const longRelevantAsst = `Assistant: ${"Historical context before key clue. ".repeat(40)}Key target organization is Pacific Marine Reserve. ${"Additional filler prose. ".repeat(30)}`;
    const longDistractorAsst = `Assistant: ${"Unrelated long assistant essay about gardening techniques and soil chemistry. ".repeat(35)}`;
    expect(longRelevantAsst.length).toBeGreaterThan(2_000);
    expect(longRelevantAsst.length).toBeLessThanOrEqual(2_600);
    expect(longDistractorAsst.length).toBeGreaterThan(2_000);

    const initialRecall = {
      response_view: "passage",
      delivery_id: "del-init-dir",
      items: Array.from({ length: 16 }, (_, i) => ({
        kind: "source_passage",
        rank: i + 1,
        label: `R${String(i + 1).padStart(2, "0")}`,
        source_time: { kind: "known", at: `2023-05-${String(i + 1).padStart(2, "0")}T10:00:00.000Z` },
        payload_available: true,
        target: { kind: "source_evidence", root_kind: "source_record", root_id: `sha256:init-${i + 1}`, source_version: "v1", content_digest: digestA },
        fragments: [{ start_byte: 0, end_byte: 3000, text: `User: Filler note ${i + 1}.\n${longDistractorAsst}` }],
        coverage: { covered_intervals: [{ start_byte: 0, end_byte: 3000 }], more_after: false, next_offset: null }
      }))
    };
    const bridgeRecall = {
      response_view: "passage",
      delivery_id: "del-bridge-dir",
      items: [
        {
          kind: "source_passage",
          rank: 1,
          label: "R01",
          source_time: { kind: "known", at: "2023-05-20T10:00:00.000Z" },
          payload_available: true,
          target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:br-r01", source_version: "v1", content_digest: digestA },
          fragments: [{ start_byte: 0, end_byte: 60, text: "User: We visited a coastal reserve on Tuesday." }],
          coverage: { covered_intervals: [{ start_byte: 0, end_byte: 60 }], more_after: false, next_offset: null }
        }
      ],
      directory: [
        {
          kind: "directory_statement",
          label: "R32",
          date: "2023-05-21",
          line: "Talked about Pacific Marine Sanctuary.",
          in_pool: false
        }
      ]
    };

    const openedLabels: string[] = [];
    const runOpenPointer = vi.fn(async (args: Record<string, unknown>) => {
      openedLabels.push(`${String(args.delivery_id)}:${String(args.label)}`);
      if (args.delivery_id === "del-bridge-dir" && args.label === "R32") {
        return {
          object_kind: "source_evidence",
          target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:dir-r32-root", source_version: "v1", content_digest: digestB },
          content: {
            content: `User: Tell me about the sanctuary.\n${longRelevantAsst}`,
            span: { content_start: 0, content_end: 2400, content_complete: true },
            source_time: { kind: "known", at: "2023-05-21T10:00:00.000Z" }
          }
        };
      }
      return {
        object_kind: "source_evidence",
        target: { kind: "source_evidence", root_kind: "source_record", root_id: `sha256:ptr-${String(args.label)}`, source_version: "v1", content_digest: digestA },
        content: { content: "User: Short opened turn.", span: { content_start: 0, content_end: 24, content_complete: true } }
      };
    });

    let call2UserPrompt = "";
    let mapSawUncompactedDistractor = false;
    const chat = vi.fn(async (system: string, user: string) => {
      if (system.includes("bridge_queries")) {
        return JSON.stringify({
          question_time_intervals: [],
          evidence_conditions: [],
          bridge_queries: ["coastal habitat trip"],
          directory_labels: [],
          objective_kind: "open_qa",
          identity_sort: "entity"
        });
      }
      if (user.includes("Candidate spans:")) {
        call2UserPrompt = user;
        return JSON.stringify({ observations: [], directory_refs: ["D01"] });
      }
      if (user.includes("Memory batch:")) {
        if (user.includes("Unrelated long assistant essay about gardening techniques and soil chemistry.")) {
          mapSawUncompactedDistractor = true;
        }
        const hits: { handle: string; quote: string; reason: string }[] = [];
        for (const m of user.matchAll(/\[(B\d+)\s*\|[^\]]*\]\n([^\n]+(?:\nAssistant:[^\n]+)?)/gu)) {
          if (m[2]!.includes("Pacific Marine Reserve")) {
            hits.push({ handle: m[1]!, quote: "Key target organization is Pacific Marine Reserve.", reason: "target org" });
          } else if (
            ["5", "6", "7", "8", "9", "10", "11", "12"].some((n) => m[2]!.includes(`Filler note ${n}.`))
          ) {
            hits.push({ handle: m[1]!, quote: "", reason: "unquoted distractor check" });
          }
        }
        return JSON.stringify({ hits });
      }
      return JSON.stringify({});
    });

    const nav = await runPublicQaNavigation({
      question: "Which reserve did Elena visit?",
      questionDate: "2023-06-01T00:00:00.000Z",
      chat,
      runRecall: vi.fn(async (args: Record<string, unknown>) => {
        if (args.query === "coastal habitat trip") return bridgeRecall;
        return initialRecall;
      }),
      runOpenPointer
    });

    expect(call2UserPrompt).toContain("Unopened directory lines:");
    expect(call2UserPrompt).toContain("[D01 | date=2023-05-21] Talked about Pacific Marine Sanctuary.");
    expect(openedLabels).toContain("del-bridge-dir:R32");
    expect(mapSawUncompactedDistractor).toBe(true);
    expect(nav.mapInvoked).toBe(true);
    const r32 = nav.distilledPassages.find((p) => p.objectId === "sha256:dir-r32-root");
    expect(r32).toBeDefined();
    expect(r32!.content).toContain("Pacific Marine Reserve");
    const totalDistilledChars = nav.distilledPassages.reduce((s, p) => s + p.content.length, 0);
    expect(totalDistilledChars).toBeLessThanOrEqual(22_000);
    // Lower-ranked unquoted distractor (#5+ in unquoted queue) compacts post-Map while Tier-0 R32 (>2000 chars) stays unclipped
    const keptDistractor = nav.distilledPassages.find((p) => p.objectId === "sha256:init-8");
    expect(keptDistractor).toBeDefined();
    expect(keptDistractor!.content).toContain("\n[...]\n");
    expect(nav.pinnedExcerpts.some((line) => line.includes("Pacific Marine Reserve"))).toBe(true);
  });

  it("round-robins bridge-first directory menus across 30-row initialRecall and keeps 4000-char Map-quoted Assistant turns unclipped", () => {
    const initialRecall = {
      delivery_id: "del-init-30",
      directory: Array.from({ length: 30 }, (_, i) => ({
        label: `R${String(i + 1).padStart(2, "0")}`,
        date: "2023-05-01",
        line: `Initial directory filler ${i + 1}`,
        in_pool: false
      }))
    };
    const bridge0 = {
      delivery_id: "del-b0",
      directory: [
        { label: "R01", date: "2023-05-02", line: "Same date and text summary", statement_ids: ["st-2", "st-1"], in_pool: false },
        { label: "R02", date: "2023-05-02", line: "Same date and text summary", in_pool: false } // distinct slot without statement_ids
      ]
    };
    const bridge1 = {
      delivery_id: "del-b1",
      directory: [
        { label: "R01", date: "2023-05-02", line: "Same date and text summary", statement_ids: ["st-1", "st-2"], in_pool: false }, // same sorted statement_ids -> deduped
        { label: "R03", date: "2023-05-02", line: "Same date and text summary", statement_ids: ["st-3"], in_pool: false } // distinct statement_ids -> kept
      ]
    };
    const bridge2 = {
      delivery_id: "del-b2",
      directory: [{ label: "R32", date: "2023-05-03", line: "Bridge two crucial venue clue", in_pool: false }]
    };
    const menu = collectUnopenedDirectoryMenu([bridge0, bridge1, bridge2, initialRecall], new Set());
    expect(menu).toHaveLength(24);
    expect(menu.some((e) => e.deliveryId === "del-b2" && e.label === "R32")).toBe(true);
    expect(menu.filter((e) => e.line === "Same date and text summary")).toHaveLength(3);
    expect(menu.some((e) => e.deliveryId === "del-b1" && e.label === "R01")).toBe(false);
    expect(menu.some((e) => e.deliveryId === "del-b1" && e.label === "R03")).toBe(true);

    const lateQuote = "verified quote at char 2200";
    const paddedAsst = `Assistant: ${"a".repeat(2_189)}${lateQuote}${"b".repeat(1_800)}`;
    expect(paddedAsst.length).toBeGreaterThan(3_900);
    expect(paddedAsst.indexOf(lateQuote)).toBe(2_200);
    const quotedCand = { objectId: "quoted-4k", content: paddedAsst, sourceRank: 1 };
    const distractors = Array.from({ length: 12 }, (_, i) => ({
      objectId: `dist-${i + 1}`,
      content: `User: Note ${i + 1}\nAssistant: ${"Distractor filler prose. ".repeat(120)}`,
      sourceRank: i + 2
    }));
    const raw = [quotedCand, ...distractors];
    const postMap = compactPostMapDistilledPassages(
      raw,
      new Map(raw.map((c, idx) => [c.objectId, idx === 0 ? 0 : 2])),
      [{ objectId: "quoted-4k", quote: lateQuote, candidate: quotedCand }],
      22_000
    );
    expect(postMap[0]).toBe(quotedCand);
    expect(postMap[0]!.content).toBe(paddedAsst);
    expect(postMap[0]!.content).toContain(lateQuote);
  });

  it("executes deduplicated followup_queries with question_time-only coords and opens up to 2 followup pointers", async () => {
    const chat = vi.fn(async (_system: string, user: string) => {
      if (user.includes("Directory lines:")) {
        return JSON.stringify({
          question_time_intervals: [{ start: "2023-06-01", end: "2023-06-15" }],
          evidence_conditions: [{ statement: "User named work title", speaker: "user", anchors: ["title"] }],
          bridge_queries: ["project milestone notebook"],
          directory_labels: [],
          objective_kind: "open_qa"
        });
      }
      if (user.includes("Candidate spans:")) {
        return JSON.stringify({
          observations: [{ ref: "C01", subject_match: "true", category_match: "true", realization_state: "realized_current", entity_slug: "atlas" }],
          directory_refs: [],
          followup_queries: ["Project Milestone Notebook", "Atlas conference deadline", "Atlas venue city", "extra fourth ignored"]
        });
      }
      return JSON.stringify({ quotes: [] });
    });
    const digestA = `sha256:${"a".repeat(64)}`;
    const recallCalls: Array<Record<string, unknown>> = [];
    const runRecall = vi.fn(async (args: Record<string, unknown>) => {
      recallCalls.push(args);
      if (args.query === "Atlas conference deadline") {
        return {
          response_view: "passage",
          delivery_id: "del-f1",
          items: [{
            kind: "source_passage", rank: 1, label: "R01", source_time: { kind: "known", at: "2023-06-08T10:00:00.000Z" },
            payload_available: false,
            target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:followup-r1", source_version: "v1", content_digest: digestA },
            fragments: [{ start_byte: 0, end_byte: 38, text: "User: Atlas submission deadline snippet", issued_spans: [] }],
            coverage: { covered_intervals: [], more_after: true, next_offset: 0 }
          }],
          directory: []
        };
      }
      return {
        response_view: "passage",
        delivery_id: `del-${recallCalls.length}`,
        items: [{
          kind: "source_passage", rank: 1, label: "R01", source_time: { kind: "known", at: "2023-06-05T10:00:00.000Z" },
          payload_available: true,
          target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:init-atlas", source_version: "v1", content_digest: digestA },
          fragments: [{
            start_byte: 0, end_byte: 37, text: "User: Working on project Atlas notes.",
            issued_spans: [{ span_id: "sp_1111222233334444_S1", start_byte: 0, end_byte: 37, text: "User: Working on project Atlas notes.", root_id: "sha256:init-atlas" }]
          }],
          coverage: { covered_intervals: [{ start_byte: 0, end_byte: 37 }], more_after: false, next_offset: null }
        }],
        directory: []
      };
    });
    const runOpenPointer = vi.fn(async () => ({
      object_kind: "source_evidence",
      target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:followup-r1", source_version: "v1", content_digest: digestA },
      content: {
        content: "User: Atlas conference submission closes June 20.",
        span: { content_start: 0, content_end: 49, content_complete: true },
        source_time: { kind: "known", at: "2023-06-08T10:00:00.000Z" }
      }
    }));
    const nav = await runPublicQaNavigation({
      question: "When is my Atlas deadline?",
      questionDate: "2023-06-12T00:00:00.000Z",
      isoClock: "2023-06-12T00:00:00.000Z",
      chat, runRecall, runOpenPointer
    });
    const queries = recallCalls.filter((c) => c.task_evidence === undefined).map((c) => c.query);
    expect(queries).toEqual([
      "When is my Atlas deadline?",
      "When is my Atlas deadline?",
      "project milestone notebook",
      "Atlas conference deadline",
      "Atlas venue city"
    ]);
    for (const c of recallCalls.filter((x) => x.query !== "When is my Atlas deadline?")) {
      expect(c.query_coordinates).toEqual({
        question_time: { intervals: [{ start: "2023-06-01", end: "2023-06-15" }] },
        evidence_conditions: [{ statement: "User named work title", speaker: "user", anchors: [] }],
        evidence_relation: "derived"
      });
    }
    expect(runOpenPointer).toHaveBeenCalledWith(expect.objectContaining({
      delivery_id: "del-f1",
      label: "R01"
    }));
    expect(nav.stats.bridgeRecallCalls).toBe(4);
    expect(nav.distilledPassages.some((p) => p.content.includes("closes June 20"))).toBe(true);
  });

  it("compacts >560-char unquoted Assistant essays in User-quoted passages while preserving User/Assistant-quoted turns and BOUNDED_ORIGIN", () => {
    const userQuotedEssay = `User: My verified camping gear fact.\nAssistant: ${"L".repeat(260)} midpoint details ${"R".repeat(360)}`;
    const asstQuotedEssay = `User: Short question.\nAssistant: ${"A".repeat(220)} critical assistant tip ${"B".repeat(380)}`;
    const candA = { objectId: "cand-user-quoted", content: userQuotedEssay, sourceRank: 1, eventDate: "2023-06-01T10:00:00.000Z" };
    const candB = { objectId: "cand-asst-quoted", content: asstQuotedEssay, sourceRank: 2, eventDate: "2023-06-02T10:00:00.000Z" };
    const padCands = Array.from({ length: 14 }, (_, i) => ({
      objectId: `pad-${i}`,
      content: `User: Quoted filler fact ${i} ${"x".repeat(950)}`,
      sourceRank: 3 + i
    }));
    const raw = [candA, candB, ...padCands];
    expect(raw.reduce((s, c) => s + c.content.length, 0)).toBeGreaterThan(14_000);
    const matchedQuotes = [
      { objectId: "cand-user-quoted", seg: "User: My verified camping gear fact.", slice: "My verified camping gear fact.", quote: "verified camping gear fact", candidate: candA },
      { objectId: "cand-asst-quoted", seg: `Assistant: ${"A".repeat(220)} critical assistant tip ${"B".repeat(380)}`, slice: "critical assistant tip", quote: "critical assistant tip", candidate: candB },
      ...padCands.map((c, i) => ({ objectId: c.objectId, seg: c.content, slice: `Quoted filler fact ${i}`, quote: `Quoted filler fact ${i}`, candidate: c }))
    ];
    const compacted = compactPostMapDistilledPassages(
      raw,
      new Map(raw.map((c) => [c.objectId, 1 as const])),
      matchedQuotes,
      22_000
    );
    expect(compacted[0]!.content).toContain("User: My verified camping gear fact.");
    expect(compacted[0]!.content).toContain("\n[...]\n");
    expect(compacted[0]!.content.length).toBeLessThan(candA.content.length);
    expect(compacted[1]).toBe(candB);
    expect(compacted[1]!.content).toBe(asstQuotedEssay);
    const excerpts = buildPostMergePinnedExcerpts(compacted, matchedQuotes, "2023-06-10");
    expect(excerpts.some((e) => e.includes("My verified camping gear fact"))).toBe(true);
    expect(excerpts.some((e) => e.includes("critical assistant tip"))).toBe(true);

    // Also preserves Assistant: turns verbatim when callers supply { objectId, quote } without q.seg or q.candidate
    const noSegCompacted = compactPostMapDistilledPassages(
      raw,
      new Map(raw.map((c) => [c.objectId, 1 as const])),
      [
        { objectId: "cand-user-quoted", quote: "verified camping gear fact" },
        { objectId: "cand-asst-quoted", quote: "critical assistant tip" },
        ...padCands.map((c, i) => ({ objectId: c.objectId, quote: `Quoted filler fact ${i}`, candidate: c }))
      ],
      22_000
    );
    expect(noSegCompacted[0]!.content).toContain("\n[...]\n");
    expect(noSegCompacted[1]).toBe(candB);
    expect(noSegCompacted[1]!.content).toBe(asstQuotedEssay);
  });

  it("allocates follow-up pointers round-robin across eligible pages before spending a second open on one page", async () => {
    const digestA = `sha256:${"a".repeat(64)}`;
    const makePage = (deliveryId: string, slots: string[]) => ({
      response_view: "passage",
      delivery_id: deliveryId,
      items: slots.map((rootId, idx) => ({
        kind: "source_passage",
        rank: idx + 1,
        label: `R${String(idx + 1).padStart(2, "0")}`,
        source_time: { kind: "known", at: "2023-06-08T10:00:00.000Z" },
        payload_available: false,
        target: { kind: "source_evidence", root_kind: "source_record", root_id: rootId, source_version: "v1", content_digest: digestA },
        fragments: [{ start_byte: 0, end_byte: 24, text: `User: Snippet ${rootId}`, issued_spans: [] }],
        coverage: { covered_intervals: [], more_after: true, next_offset: 0 }
      })),
      directory: []
    });
    const runScenario = async (fq2Slots: string[]) => {
      const opened: Array<{ deliveryId: string; label: string }> = [];
      const chat = vi.fn(async (_sys: string, user: string) => {
        if (user.includes("Directory lines:")) {
          return JSON.stringify({ question_time_intervals: [], bridge_queries: [], directory_labels: [], objective_kind: "open_qa" });
        }
        if (user.includes("Candidate spans:")) {
          return JSON.stringify({
            observations: [{ ref: "C01", subject_match: "true", category_match: "true", realization_state: "realized_current" }],
            directory_refs: [],
            followup_queries: ["followup alpha", "followup beta"]
          });
        }
        return JSON.stringify({ hits: [] });
      });
      const runRecall = vi.fn(async (args: Record<string, unknown>) => {
        if (args.query === "followup alpha") return makePage("del-fq0", ["sha256:fq0-a", "sha256:fq0-b"]);
        if (args.query === "followup beta") return makePage("del-fq1", fq2Slots);
        return {
          response_view: args.response_view ?? "passage",
          delivery_id: args.task_evidence ? "del-final" : "del-init",
          items: [{
            kind: "source_passage", rank: 1, label: "R01", source_time: { kind: "known", at: "2023-06-05T10:00:00.000Z" },
            payload_available: true,
            target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:init-root", source_version: "v1", content_digest: digestA },
            fragments: [{
              start_byte: 0, end_byte: 38, text: "User: Initial followup details anchor.",
              issued_spans: [{ span_id: "sp_2222333344445555_S1", start_byte: 0, end_byte: 38, text: "User: Initial followup details anchor.", root_id: "sha256:init-root" }]
            }],
            coverage: { covered_intervals: [{ start_byte: 0, end_byte: 38 }], more_after: false, next_offset: null }
          }],
          directory: []
        };
      });
      const runOpenPointer = vi.fn(async (args: Record<string, unknown>) => {
        const deliveryId = String(args.delivery_id);
        const label = String(args.label);
        opened.push({ deliveryId, label });
        return {
          object_kind: "source_evidence",
          target: { kind: "source_evidence", root_kind: "source_record", root_id: `sha256:${deliveryId}-${label}`, source_version: "v1", content_digest: digestA },
          content: { content: `User: Opened ${deliveryId} ${label}.`, span: { content_start: 0, content_end: 30, content_complete: true } }
        };
      });
      await runPublicQaNavigation({
        question: "Find both followup details",
        questionDate: "2023-06-12T00:00:00.000Z",
        chat, runRecall, runOpenPointer
      });
      return opened.filter((o) => o.deliveryId === "del-fq0" || o.deliveryId === "del-fq1");
    };

    expect(await runScenario(["sha256:fq1-a", "sha256:fq1-b"])).toEqual([
      { deliveryId: "del-fq0", label: "R01" },
      { deliveryId: "del-fq1", label: "R01" }
    ]);
    expect(await runScenario([])).toEqual([
      { deliveryId: "del-fq0", label: "R01" },
      { deliveryId: "del-fq0", label: "R02" }
    ]);
  });

  it("preserves Assistant turns >560 chars per-turn across shared objectIds even without q.seg or q.candidate", () => {
    const sharedP1 = {
      objectId: "shared-obj",
      content: `User: My verified clay wheel studio note.\nAssistant: ${"X".repeat(260)} unquoted assistant essay ${"Y".repeat(360)}`,
      sourceRank: 1
    };
    const sharedP2 = {
      objectId: "shared-obj",
      content: `User: Short unrelated prompt.\nAssistant: ${"Z".repeat(260)} verified clay wheel studio note ${"W".repeat(360)}`,
      sourceRank: 2
    };
    const pads = Array.from({ length: 14 }, (_, i) => ({
      objectId: `p-pad-${i}`,
      content: `User: Padding line ${i} ${"k".repeat(950)}`,
      sourceRank: 3 + i
    }));
    const raw = [sharedP1, sharedP2, ...pads];
    expect(raw.reduce((s, c) => s + c.content.length, 0)).toBeGreaterThan(14_000);
    const compacted = compactPostMapDistilledPassages(
      raw,
      new Map(raw.map((c) => [c.objectId, 1 as const])),
      [
        { objectId: "shared-obj", quote: "verified clay wheel studio note" },
        ...pads.map((c, i) => ({ objectId: c.objectId, quote: `Padding line ${i}`, candidate: c }))
      ],
      22_000
    );
    expect(compacted[0]!.content).toContain("User: My verified clay wheel studio note.");
    expect(compacted[0]!.content).toContain("\n[...]\n");
    expect(compacted[1]).toBe(sharedP2);
    expect(compacted[1]!.content).toBe(sharedP2.content);
  });

  it("advances past pre-opened R01/R02 slots on fq[0] so fq[0]'s R03 reaches round-robin dispatch alongside fq[1]", async () => {
    const digestA = `sha256:${"a".repeat(64)}`;
    const makeItem = (idx: number, rootId: string) => ({
      kind: "source_passage", rank: idx + 1, label: `R${String(idx + 1).padStart(2, "0")}`,
      source_time: { kind: "known", at: "2023-06-08T10:00:00.000Z" }, payload_available: false,
      target: { kind: "source_evidence", root_kind: "source_record", root_id: rootId, source_version: "v1", content_digest: digestA },
      fragments: [{ start_byte: 0, end_byte: 24, text: `User: Snippet ${rootId}`, issued_spans: [] }],
      coverage: { covered_intervals: [], more_after: true, next_offset: 0 }
    });
    const chat = vi.fn(async (_sys: string, user: string) => {
      if (user.includes("Directory lines:")) {
        return JSON.stringify({ question_time_intervals: [], bridge_queries: ["preopen bridge"], directory_labels: [], objective_kind: "open_qa" });
      }
      if (user.includes("Candidate spans:")) {
        return JSON.stringify({
          observations: [{ ref: "C01", subject_match: "true", category_match: "true", realization_state: "realized_current" }],
          directory_refs: [], followup_queries: ["followup alpha", "followup beta"]
        });
      }
      return JSON.stringify({ hits: [] });
    });
    const runRecall = vi.fn(async (args: Record<string, unknown>) => {
      if (args.query === "preopen bridge") {
        return { response_view: "passage", delivery_id: "del-fq0", items: [makeItem(0, "sha256:fq0-a"), makeItem(1, "sha256:fq0-b")], directory: [] };
      }
      if (args.query === "followup alpha") {
        return { response_view: "passage", delivery_id: "del-fq0", items: [makeItem(0, "sha256:fq0-a"), makeItem(1, "sha256:fq0-b"), makeItem(2, "sha256:fq0-c")], directory: [] };
      }
      if (args.query === "followup beta") {
        return { response_view: "passage", delivery_id: "del-fq1", items: [makeItem(0, "sha256:fq1-a")], directory: [] };
      }
      return {
        response_view: args.response_view ?? "passage", delivery_id: args.task_evidence ? "del-final" : "del-init",
        items: [{
          kind: "source_passage", rank: 1, label: "R01", source_time: { kind: "known", at: "2023-06-05T10:00:00.000Z" }, payload_available: true,
          target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:init-root", source_version: "v1", content_digest: digestA },
          fragments: [{
            start_byte: 0, end_byte: 38, text: "User: Initial followup details anchor.",
            issued_spans: [{ span_id: "sp_2222333344445555_S1", start_byte: 0, end_byte: 38, text: "User: Initial followup details anchor.", root_id: "sha256:init-root" }]
          }],
          coverage: { covered_intervals: [{ start_byte: 0, end_byte: 38 }], more_after: false, next_offset: null }
        }], directory: []
      };
    });
    const opened: Array<{ deliveryId: string; label: string }> = [];
    const runOpenPointer = vi.fn(async (args: Record<string, unknown>) => {
      const deliveryId = String(args.delivery_id), label = String(args.label);
      opened.push({ deliveryId, label });
      return {
        object_kind: "source_evidence",
        target: { kind: "source_evidence", root_kind: "source_record", root_id: `sha256:${deliveryId}-${label}`, source_version: "v1", content_digest: digestA },
        content: { content: `User: Opened ${deliveryId} ${label}.`, span: { content_start: 0, content_end: 30, content_complete: true } }
      };
    });
    await runPublicQaNavigation({
      question: "Find both followup details", questionDate: "2023-06-12T00:00:00.000Z", chat, runRecall, runOpenPointer
    });
    expect(opened.filter((o) => o.deliveryId === "del-fq0" || o.deliveryId === "del-fq1")).toEqual([
      { deliveryId: "del-fq0", label: "R01" },
      { deliveryId: "del-fq0", label: "R02" },
      { deliveryId: "del-fq0", label: "R03" },
      { deliveryId: "del-fq1", label: "R01" }
    ]);
  });

  it("uses directory-first Call-2 schema, deterministically fills >=2-overlap D<m> refs, and skips Map when <=24 passages and <=12_000 chars", async () => {
    const digestA = `sha256:${"a".repeat(64)}`;
    let call2System = "";
    const openedDirs: string[] = [];
    const makeSmallItem = (idx: number, text: string, available = true) => ({
      kind: "source_passage", rank: idx, label: `R${String(idx).padStart(2, "0")}`,
      source_time: { kind: "known", at: "2023-06-05T10:00:00.000Z" }, payload_available: available,
      target: { kind: "source_evidence", root_kind: "source_record", root_id: `sha256:pack-${idx}-${available}`, source_version: "v1", content_digest: digestA },
      fragments: [{ start_byte: 0, end_byte: text.length, text, issued_spans: idx === 1 ? [{ span_id: "sp_3333444455556666_S1", start_byte: 0, end_byte: text.length, text, root_id: `sha256:pack-${idx}-${available}` }] : [] }],
      coverage: { covered_intervals: available ? [{ start_byte: 0, end_byte: text.length }] : [], more_after: !available, next_offset: available ? null : 0 }
    });
    const chat = vi.fn(async (system: string, user: string) => {
      if (user.includes("Directory lines:")) {
        return JSON.stringify({ question_time_intervals: [], bridge_queries: ["pottery kiln studio"], directory_labels: [], objective_kind: "open_qa" });
      }
      if (user.includes("Candidate spans:")) {
        call2System = system;
        return JSON.stringify({ directory_refs: user.includes("Ceramic studio pottery kiln") ? ["D01"] : [], followup_queries: [], observations: [] });
      }
      throw new Error("Map should NOT be called when totalPackedChars <= 22_000 even with 18+ passages");
    });
    const runRecall = vi.fn(async (args: Record<string, unknown>) => {
      if (args.query === "pottery kiln studio") {
        return {
          response_view: "full", delivery_id: "del-bridge-e",
          items: [makeSmallItem(1, "User: Bridge kiln stub 1.", false), makeSmallItem(2, "User: Bridge kiln stub 2.", false)],
          directory: [
            { label: "R21", date: "2023-06-01", line: "Ceramic studio pottery kiln temperature log", in_pool: false },
            { label: "R22", date: "2023-06-02", line: "Ceramic kiln shelving inventory", in_pool: false },
            { label: "R23", date: "2023-06-03", line: "Ceramic museum brochure", in_pool: false },
            { label: "R24", date: "2023-06-04", line: "Ceramic glaze recipe studio binder", in_pool: false }
          ]
        };
      }
      return {
        response_view: "full", delivery_id: args.task_evidence ? "del-final-e" : "del-wave-e",
        items: Array.from({ length: 12 }, (_, i) => makeSmallItem(i + 1, `User: Ceramic pottery kiln glaze note #${i + 1}.`)),
        directory: []
      };
    });
    const runOpenPointer = vi.fn(async (args: Record<string, unknown>) => {
      const lbl = String(args.label ?? "");
      if (String(args.delivery_id) === "del-bridge-e" && lbl.startsWith("R2")) openedDirs.push(lbl);
      return {
        object_kind: "source_evidence",
        target: { kind: "source_evidence", root_kind: "source_record", root_id: `sha256:${String(args.delivery_id)}-${lbl}`, source_version: "v1", content_digest: digestA },
        content: { content: `User: Opened directory ${lbl}.`, span: { content_start: 0, content_end: 25, content_complete: true } }
      };
    });
    const nav = await runPublicQaNavigation({
      question: "What ceramic pottery kiln glaze notes do I have in my studio?",
      questionDate: "2023-06-12T00:00:00.000Z", chat, runRecall, runOpenPointer
    });
    expect(call2System.indexOf('"directory_refs"')).toBeLessThan(call2System.indexOf('"observations"'));
    expect(call2System.indexOf('"followup_queries"')).toBeLessThan(call2System.indexOf('"observations"'));
    expect(openedDirs).toEqual(["R21", "R24", "R22"]);
    expect(openedDirs).not.toContain("R23");
    expect(nav.mapInvoked).toBe(false);
    expect(nav.distilledPassages.length).toBeGreaterThanOrEqual(12);
    expect(nav.distilledPassages.length).toBeLessThanOrEqual(24);
  });

  it("collects issued_spans from response_view=full results[] wire envelopes without items and emits observation_proposals", async () => {
    const digestA = `sha256:${"a".repeat(64)}`;
    const turnText = "User: Submitted draft article on estuary acoustics yesterday.";
    const longPreview = `${turnText} ${"Background telemetry log. ".repeat(40)}`;
    let call2Prompt = "";
    const chat = vi.fn(async (_sys: string, user: string) => {
      if (user.includes("Directory lines:")) {
        return JSON.stringify({ question_time_intervals: [], bridge_queries: [], directory_labels: [], objective_kind: "open_qa" });
      }
      call2Prompt = user;
      const ref = /^\[(C\d+)(?:\s*\|[^\]]*)?\]/mu.exec(user)?.[1] ?? "C01";
      return JSON.stringify({
        directory_refs: [], followup_queries: [],
        observations: [{ ref, subject_match: "true", category_match: "true", realization_state: "realized_current", entity_slug: "estuary" }]
      });
    });
    const runRecall = vi.fn(async () => ({
      response_view: "full",
      delivery_id: "del-full-results",
      index: { entries: [{ label: "R01" }] },
      results: [{
        target: {
          kind: "source_evidence", root_kind: "source_record", root_id: "sha256:full-turn-1",
          source_version: "v1", content_digest: digestA,
          span: { content_start: 0, content_end: longPreview.length, content_complete: true }
        },
        content_preview: longPreview,
        payload_available: true,
        issued_spans: [{ span_id: "sp_4444555566667777_S1", kind: "sentence", text: turnText }]
      }]
    }));
    const runOpenPointer = vi.fn(async () => {
      throw new Error("pointer open not needed when full wire row is already available");
    });
    const nav = await runPublicQaNavigation({
      question: "What draft article did I submit about estuary acoustics?",
      questionDate: "2023-06-12T00:00:00.000Z", chat, runRecall, runOpenPointer
    });
    expect(call2Prompt).toMatch(/\[C01(?:\s*\|[^\]]*)?\]/u);
    expect(call2Prompt).toContain("estuary acoustics");
    expect(nav.taskEvidence.observation_proposals).toHaveLength(1);
    expect(nav.taskEvidence.observation_proposals?.[0]?.mention_span_id).toBe("sp_4444555566667777_S1");
    expect(runOpenPointer).not.toHaveBeenCalled();
  });

  it("keeps lower-tier 1100-char Assistant turns 100% verbatim in <=12_000-char non-lossy packs without Map", async () => {
    const digestA = `sha256:${"a".repeat(64)}`;
    const asst1100 = `Assistant: ${"Exact ceramic kiln firing schedule notes and cone temperatures. ".repeat(18)}`.slice(0, 1_100);
    expect(asst1100.length).toBe(1_100);
    const fillerRow = (idx: number, body: string) => ({
      target: {
        kind: "source_evidence", root_kind: "dialogue_turn", root_id: `sha256:pack12k-${idx}`,
        source_version: "v1", content_digest: digestA,
        span: { content_start: 0, content_end: body.length, content_complete: true }
      },
      label: `R${String(idx).padStart(2, "0")}`,
      rank: idx,
      source_time: { kind: "known", at: `2023-06-${String(idx).padStart(2, "0")}T10:00:00.000Z` },
      content_preview: body,
      payload_available: true,
      issued_spans: []
    });
    // 10 rows * ~1150 chars = ~11,500 chars total (<= 12_000)
    const rows = Array.from({ length: 10 }, (_, i) =>
      fillerRow(i + 1, i === 6 ? `User: Kiln turn ${i + 1}.\n${asst1100}` : `User: Daily journal entry #${i + 1}.\n${"U".repeat(1_110)}`)
    );
    const nav = await runPublicQaNavigation({
      question: "What kiln cone notes did I review?",
      questionDate: "2023-06-20T00:00:00.000Z",
      chat: vi.fn(async (_sys: string, user: string) => {
        if (user.includes("Directory lines:")) {
          return JSON.stringify({ question_time_intervals: [], bridge_queries: [], directory_labels: [], objective_kind: "open_qa" });
        }
        if (user.includes("Candidate spans:")) {
          return JSON.stringify({ directory_refs: [], followup_queries: [], observations: [] });
        }
        throw new Error("Map should NOT run when <= 24 passages and totalPackedChars <= 12_000");
      }),
      runRecall: vi.fn(async () => ({ response_view: "full", delivery_id: "del-12k", results: rows, directory: [] })),
      runOpenPointer: vi.fn(async () => ({}))
    });
    expect(nav.mapInvoked).toBe(false);
    const totalChars = nav.distilledPassages.reduce((s, p) => s + p.content.length, 0);
    expect(totalChars).toBeGreaterThan(10_000);
    expect(totalChars).toBeLessThanOrEqual(12_000);
    const rank7 = nav.distilledPassages.find((p) => p.objectId === "sha256:pack12k-7");
    expect(rank7).toBeDefined();
    expect(rank7!.content).toContain(asst1100);
    expect(rank7!.content).not.toContain("[...]");
  });

  it("maps ISO weekdays 1..7 and identitySort bindings cleanly without client-forged edges, and round-trips through Core reduceTaskEvidence", async () => {
    const digest = `sha256:${"e".repeat(64)}`;
    const sliceText = [
      "User: Workout run 5 km Tuesday, city Boston.",
      "User: Workout run 5 km tuesday morning.",
      "User: Workout swim 2 km Sat evening.",
      "User: Workout update moved city to Seattle.",
      "User: Planned workout marathon run next month."
    ].join("\n");
    const catalog = issueHostSpanCatalog({
      workspace_id: "ws-test", root_id: "sha256:typed-root", source_version: "v1", content_digest: digest,
      start_byte: 0, end_byte: Buffer.byteLength(sliceText, "utf8"), text: sliceText, recorded_at: "2023-06-05T10:00:00.000Z"
    });
    const issued = catalog.spans.filter((s) => s.kind === "line");
    expect(issued).toHaveLength(5);
    const items = issued.map((sp, idx) => ({
      kind: "source_passage", rank: idx + 1, label: `R${String(idx + 1).padStart(2, "0")}`,
      source_time: { kind: "known", at: "2023-06-05T10:00:00.000Z" }, payload_available: true,
      target: { kind: "source_evidence", root_kind: "dialogue_turn", root_id: "sha256:typed-root", source_version: "v1", content_digest: digest },
      fragments: [{ start_byte: 0, end_byte: Buffer.byteLength(sliceText, "utf8"), text: sp.text, issued_spans: [{ span_id: sp.span_id, kind: sp.kind, text: sp.text }] }]
    }));
    const recallCalls: Record<string, unknown>[] = [];
    const nav = await runPublicQaNavigation({
      question: "How many workout days and distance did I run?",
      questionDate: "2023-06-15T00:00:00.000Z",
      chat: vi.fn(async (_sys: string, user: string) => {
        if (user.includes("Directory lines:")) {
          return JSON.stringify({
            question_time_intervals: [],
            evidence_conditions: [{ statement: "User logged workouts", speaker: "user", anchors: ["Tuesday", "km"] }],
            bridge_queries: [], directory_labels: [], objective_kind: "exact_count", identity_sort: "weekday_slot"
          });
        }
        if (user.includes("Candidate spans:")) {
          return JSON.stringify({
            directory_refs: [], followup_queries: [],
            observations: [
              { ref: "C01", subject_match: "true", category_match: "true", realization_state: "realized_current", entity_slug: "", weekday: "tuesday", effective_date: "2023-06-06", time_quote: "Tuesday", measure: { value: 5, unit: "km", kind: "extensive", state_key: "run_dist" }, state_value: "Boston", supersedes_ref: "C04" },
              { ref: "C02", subject_match: "true", category_match: "true", realization_state: "realized_current", entity_slug: "", weekday: "Tuesday", effective_date: "2023-02-29", measure: { value: 5, unit: "km", kind: "extensive" }, state_value: "" },
              { ref: "C03", subject_match: "true", category_match: "true", realization_state: "realized_current", entity_slug: "", weekday: "Sat", effective_date: "2023-06-10", measure: { value: 2, unit: "km", kind: "extensive" } },
              { ref: "C04", subject_match: "true", category_match: "true", realization_state: "realized_current", entity_slug: "seattle", weekday: "", effective_date: "2023-06-11", state_value: "Seattle", supersedes_ref: "C01" },
              { ref: "C05", subject_match: "true", category_match: "true", realization_state: "planned_or_hypothetical", entity_slug: "marathon" }
            ]
          });
        }
        return JSON.stringify({ hits: [] });
      }),
      runRecall: vi.fn(async (args: Record<string, unknown>) => {
        recallCalls.push(args);
        return { response_view: args.response_view ?? "passage", delivery_id: args.task_evidence ? "del-final" : "del-init", items, directory: [] };
      }),
      runOpenPointer: vi.fn(async () => ({}))
    });

    const props = nav.taskEvidence.observation_proposals ?? [];
    expect(props).toHaveLength(5);
    expect(props[0]).toMatchObject({
      observation_id: "prop-1", canonical_key: "2",
      temporal_reading: { kind: "interval", start_iso: "2023-06-06T00:00:00.000Z", end_iso: "2023-06-06T23:59:59.999Z", caller_time_quote: "Tuesday" },
      measure: { value: 5, unit: "km", kind: "extensive", state_key: "run_dist" },
      state_value: "Boston", bindings: { weekday: "2", state_key: "run_dist" }
    });
    expect(props[0]?.effective_at_iso).toBeUndefined();
    expect(props[0]?.supersedes_observation_id).toBeUndefined();
    expect(props[1]?.effective_at_iso).toBeUndefined();
    expect(props[1]?.canonical_key).toBe("2");
    expect(props[1]?.bindings).toEqual({ weekday: "2" });
    expect(props[2]?.canonical_key).toBe("6");
    expect(props[2]?.bindings).toEqual({ weekday: "6" });
    expect(props[3]?.supersedes_observation_id).toBeUndefined();

    // Never mints client-side structural_exact equality/difference edges from model slugs
    expect(nav.taskEvidence.equality_proposals).toBeUndefined();
    expect(nav.taskEvidence.difference_proposals).toBeUndefined();
    expect(recallCalls.some((c) => c.response_view === "passage" && c.task_evidence !== undefined)).toBe(true);

    // Round-trip weekday proposals (C01..C03) through Core admitGroundedObservations + reduceTaskEvidence
    const taskRevision = nav.taskEvidence.contract.task_revision ?? "caller-task-1";
    const weekdayBatch = admitGroundedObservations(catalog, props.slice(0, 3).map((p) => ({
      observation_id: p.observation_id, task_revision: p.task_revision ?? taskRevision,
      root_id: catalog.exposure.root_id, source_version: catalog.exposure.source_version,
      content_digest: catalog.exposure.content_digest, mention_span_id: p.mention_span_id,
      subject_match: p.subject_match, category_match: p.category_match, realization_state: p.realization_state,
      temporal_reading: p.temporal_reading,
      ...(p.canonical_key === undefined ? {} : { canonical_key: p.canonical_key }),
      ...(p.bindings === undefined ? {} : { bindings: p.bindings }),
      ...(p.effective_at_iso === undefined ? {} : { effective_at_iso: p.effective_at_iso }),
      ...(p.measure === undefined ? {} : { measure: p.measure })
    })));
    const admittedObs = weekdayBatch.results.flatMap((r) => (r.status === "admitted" ? [r.observation] : []));
    expect(admittedObs).toHaveLength(3);
    const bound = bindCallerTaskEvidence({ mode: "select", contract: nav.taskEvidence.contract }, { queryText: "workout days", resolvedObservations: admittedObs });
    const reduction = reduceTaskEvidence({ contract: bound.contract, observations: bound.observations, exposures: [catalog.exposure] });
    expect(reduction.observed_count_bounds).toMatchObject({ min: 2, max: 2, bound_status: "exact_chromatic" });
    expect(reduction.evidence_synthesis?.confirmed_component_count).toBe(3);
    expect(reduction.evidence_synthesis?.identity_quotient).toEqual({
      sort: "recurrence_slot",
      observed_count_range: [2, 2],
      witnessed: [{ key: "2", observation_ids: ["prop-1", "prop-2"] }, { key: "6", observation_ids: ["prop-3"] }]
    });

    // Verify event_instance & activity_slot identitySort bindings directly
    const menuEntry = { ref: "C01", spanId: issued[0]!.span_id, startByte: 0, endByte: 10, deliveryId: "del-1", label: "R01", text: issued[0]!.text };
    const eventBuilt = await buildTaskEvidenceProposals({
      question: "Which trip?", questionDate: "2023-06-15", objective: { kind: "enumerate" },
      identitySort: { kind: "event_instance" }, priorQueries: [], menu: [menuEntry], dirMenu: [],
      chat: async () => JSON.stringify({ observations: [{ ref: "C01", entity_slug: "tokyo-trip" }] })
    });
    expect(eventBuilt.request.observation_proposals?.[0]?.bindings).toEqual({ event_instance: "tokyo-trip" });
    expect(eventBuilt.request.equality_proposals).toBeUndefined();
    expect(eventBuilt.request.difference_proposals).toBeUndefined();

    const actWeekdayOnly = await buildTaskEvidenceProposals({
      question: "Which weekly classes?", questionDate: "2023-06-15", objective: { kind: "enumerate" },
      identitySort: { kind: "recurrence_slot", projection: "activity_slot" }, priorQueries: [], menu: [menuEntry], dirMenu: [],
      chat: async () => JSON.stringify({ observations: [{ ref: "C01", entity_slug: "yoga", weekday: "Thursday" }] })
    });
    expect(actWeekdayOnly.request.observation_proposals?.[0]?.bindings).toEqual({ activity: "yoga", weekday: "4" });

    const actExplicitSlot = await buildTaskEvidenceProposals({
      question: "Which weekly classes?", questionDate: "2023-06-15", objective: { kind: "enumerate" },
      identitySort: { kind: "recurrence_slot", projection: "activity_slot" }, priorQueries: [], menu: [menuEntry], dirMenu: [],
      chat: async () => JSON.stringify({ observations: [{ ref: "C01", entity_slug: "yoga", weekday: "Thursday", recurrence_slot: "thu-evening" }] })
    });
    expect(actExplicitSlot.request.observation_proposals?.[0]?.bindings).toEqual({
      activity: "yoga", recurrence_slot: "thu-evening", weekday: "4"
    });
  });

  it("invokes Map on >54 compact passages (<=22000 chars), orders Map hits first, tops up unseen passages <=56/<=15500 chars, and emits pinnedExcerpts", async () => {
    const digestB = `sha256:${"b".repeat(64)}`;
    const makeRow = (idx: number) => {
      const body = idx === 40
        ? `User: On May 14 I renewed the studio kiln permit #KP-409 at City Hall.`
        : `User: Compact studio daily log entry #${idx} covering routine shelf cleanup and inventory.`;
      return {
        target: {
          kind: "source_evidence", root_kind: "dialogue_turn", root_id: `sha256:compact58-${idx}`,
          source_version: "v1", content_digest: digestB,
          span: { content_start: 0, content_end: body.length, content_complete: true }
        },
        label: `R${String(idx).padStart(2, "0")}`,
        rank: idx,
        source_time: { kind: "known", at: `2023-05-${String((idx % 28) + 1).padStart(2, "0")}T10:00:00.000Z` },
        content_preview: body,
        payload_available: true,
        issued_spans: []
      };
    };
    const rows = Array.from({ length: 58 }, (_, i) => makeRow(i + 1));
    let mapCalls = 0;
    const nav = await runPublicQaNavigation({
      question: "What permit number did I renew at City Hall?",
      questionDate: "2023-06-01T00:00:00.000Z",
      chat: vi.fn(async (_sys: string, user: string) => {
        if (user.includes("Directory lines:")) {
          return JSON.stringify({ question_time_intervals: [], bridge_queries: [], directory_labels: [], objective_kind: "open_qa" });
        }
        if (user.includes("Candidate spans:")) {
          return JSON.stringify({ directory_refs: [], followup_queries: [], observations: [] });
        }
        mapCalls += 1;
        if (user.includes("On May 14 I renewed the studio kiln permit #KP-409 at City Hall.")) {
          const handleMatch = /\[(B\d+)\s*\|[^\]]*\]\n[^\n]*#KP-409/u.exec(user);
          return JSON.stringify({
            hits: [{ handle: handleMatch?.[1] ?? "B1", quote: "On May 14 I renewed the studio kiln permit #KP-409 at City Hall." }]
          });
        }
        return JSON.stringify({ hits: [] });
      }),
      runRecall: vi.fn(async () => ({ response_view: "full", delivery_id: "del-compact58", results: rows, directory: [] })),
      runOpenPointer: vi.fn(async () => ({}))
    });

    expect(mapCalls).toBeGreaterThan(0);
    expect(nav.mapInvoked).toBe(true);
    expect(nav.pinnedExcerpts.length).toBeGreaterThan(0);
    expect(nav.pinnedExcerpts.join("\n")).toContain("#KP-409");
    // Top 2 recall anchors stay [0..1], and the Map-quoted rank-40 hit promotes immediately after them at index 2
    expect(nav.distilledPassages[2]!.objectId).toBe("sha256:compact58-40");
    expect(nav.distilledPassages.length).toBe(56);
    expect(nav.distilledPassages.reduce((s, p) => s + p.content.length, 0)).toBeLessThanOrEqual(15_500);
  });

  it("retains unseen second disjoint span sharing root_id, sourceRank=5, date, and session during compact top-up", async () => {
    const digestD = `sha256:${"d".repeat(64)}`;
    const sharedTarget = (start: number, end: number) => ({
      kind: "source_evidence", root_kind: "dialogue_turn", root_id: "sha256:dual-span-root",
      source_version: "v1", content_digest: digestD,
      span: { content_start: start, content_end: end, content_complete: false }
    });
    const span1Text = `User: Part one mentions booking the north studio Annex #A1 for Friday. ${"Details on Annex #A1 equipment check and access hours. ".repeat(11)}`.slice(0, 650);
    const span2Text = `User: Part two reveals the north studio keycode #K92 is inside the locker. ${"Locker combination notes for studio keycode #K92 usage. ".repeat(11)}`.slice(0, 650);
    const makeFiller = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => {
      const idx = i + 1;
      const body = `User: Studio ${prefix} entry #${idx} routine inventory check.`;
      return {
        target: {
          kind: "source_evidence", root_kind: "dialogue_turn", root_id: `sha256:dual-${prefix}-${idx}`,
          source_version: "v1", content_digest: digestD,
          span: { content_start: 0, content_end: body.length, content_complete: true }
        },
        label: `R${String(idx).padStart(2, "0")}`, rank: idx,
        source_time: { kind: "known", at: "2023-05-10T10:00:00.000Z" },
        content_preview: body, payload_available: true, issued_spans: []
      };
    });
    // Place span1 at row index 4 (sourceRank=5) of initialRecall and span2 at row index 4 (sourceRank=5) of bridgeRecall with identical root_id/date/session
    const recall1 = {
      response_view: "full", delivery_id: "del-span1",
      results: [
        ...makeFiller("a", 4),
        {
          target: sharedTarget(0, span1Text.length), source_id: "sess-dual", session_id: "sess-dual",
          label: "R05", rank: 5, source_time: { kind: "known", at: "2023-05-10T10:00:00.000Z" },
          content_preview: span1Text, payload_available: true, issued_spans: []
        }
      ],
      directory: []
    };
    const recallBridge = {
      response_view: "full", delivery_id: "del-span2",
      results: [
        ...makeFiller("b", 4),
        {
          target: sharedTarget(700, 700 + span2Text.length), source_id: "sess-dual", session_id: "sess-dual",
          label: "R05", rank: 5, source_time: { kind: "known", at: "2023-05-10T10:00:00.000Z" },
          content_preview: span2Text, payload_available: true, issued_spans: []
        }
      ],
      directory: []
    };
    const recallFinal = {
      response_view: "full", delivery_id: "del-span-final",
      results: makeFiller("c", 46),
      directory: []
    };
    let recallCount = 0;
    const nav = await runPublicQaNavigation({
      question: "Where is the north studio keycode?",
      questionDate: "2023-06-01T00:00:00.000Z",
      chat: vi.fn(async (_sys: string, user: string) => {
        if (user.includes("Directory lines:")) {
          return JSON.stringify({ question_time_intervals: [], bridge_queries: ["studio keycode note"], directory_labels: [], objective_kind: "open_qa" });
        }
        if (user.includes("Candidate spans:")) {
          return JSON.stringify({ directory_refs: [], followup_queries: [], observations: [] });
        }
        const m = /\[(B\d+)\s*\|[^\]]*\]\n[^\n]*Annex #A1/u.exec(user);
        return JSON.stringify(m ? { hits: [{ handle: m[1]!, quote: span1Text }] } : { hits: [] });
      }),
      runRecall: vi.fn(async () => {
        recallCount += 1;
        return recallCount === 1 ? recall1 : recallCount === 2 ? recallBridge : recallFinal;
      }),
      runOpenPointer: vi.fn(async () => ({}))
    });

    expect(nav.mapInvoked).toBe(true);
    const matchesSpan = nav.distilledPassages.filter((p) => p.objectId === "sha256:dual-span-root");
    expect(matchesSpan).toHaveLength(2);
    expect(matchesSpan.map((p) => p.sourceRank)).toEqual([5, 5]);
    const allTexts = nav.distilledPassages.map((p) => p.content);
    expect(allTexts.some((t) => t.includes("Annex #A1"))).toBe(true);
    expect(allTexts.some((t) => t.includes("keycode #K92"))).toBe(true);
  });

  it("retains <=2 numeric/date sibling spans per hit slice with recordedAt/speaker and scales menu to 32 entries", () => {
    const digest = `sha256:${"f".repeat(64)}`;
    const sliceSpans = [
      { span_id: "sp_1111222233334444_S1", kind: "sentence", text: "User: Caroline: My adoption paperwork moved forward." },
      { span_id: "sp_1111222233334444_S2", kind: "sentence", text: "The agency interview is scheduled for February 1st." },
      { span_id: "sp_1111222233334444_S3", kind: "sentence", text: "Total processing fee was $450." },
      { span_id: "sp_1111222233334444_S4", kind: "sentence", text: "Third numeric note 999 should cap at 2 siblings." },
      { span_id: "sp_1111222233334444_S5", kind: "sentence", text: "Unrelated text without digits or focus tokens." }
    ];
    const extraItems = Array.from({ length: 32 }, (_, idx) => ({
      kind: "source_passage", rank: idx + 2, label: `R${String(idx + 2).padStart(2, "0")}`,
      source_time: { kind: "known", at: "2023-05-12T08:00:00.000Z" }, payload_available: true,
      fragments: [{
        start_byte: 0, end_byte: 40, text: `User: Adoption update item ${idx + 2}`,
        issued_spans: [{ span_id: `sp_${String(idx + 2).padStart(16, "0")}_S1`, kind: "sentence", text: `User: Adoption update item ${idx + 2}` }]
      }]
    }));
    const recall = {
      delivery_id: "del-sib",
      items: [
        {
          kind: "source_passage", rank: 1, label: "R01",
          source_time: { kind: "known", at: "2023-01-20T14:30:00.000Z" }, payload_available: true,
          target: { kind: "source_evidence", root_kind: "dialogue_turn", root_id: "sha256:sib-1", source_version: "v1", content_digest: digest },
          fragments: [{ start_byte: 0, end_byte: 180, text: sliceSpans.map((s) => s.text).join(" "), issued_spans: sliceSpans }]
        },
        ...extraItems
      ]
    };
    const menu = collectCandidateSpanMenu([recall], [], surfaceTokenSet("adoption paperwork"));
    expect(menu).toHaveLength(32);
    expect(menu.some((m) => m.text.includes("February 1st") && m.recordedAt === "2023-01-20T14:30:00.000Z" && m.speaker === "Caroline")).toBe(true);
    expect(menu.some((m) => m.text.includes("$450"))).toBe(true);
    expect(menu.some((m) => m.text.includes("Third numeric note 999"))).toBe(false);
    expect(menu.some((m) => m.text.includes("Unrelated text without digits"))).toBe(false);
  });

  it("supports multi-operand same-span proposals, time_quote/value_quote gating, and questionDate stripping", async () => {
    const spanText = "User: Caroline: Adopted two dogs named Bailey and Oliver on February 1st for $300.";
    const menu = [{
      ref: "C01", spanId: "sp_1111222233334444_S1", startByte: 0, endByte: spanText.length,
      deliveryId: "del-1", label: "R01", text: spanText, recordedAt: "2023-02-01T09:15:00.000Z", speaker: "Caroline"
    }, {
      ref: "C02", spanId: "sp_2222333344445555_S1", startByte: 0, endByte: 42,
      deliveryId: "del-1", label: "R02", text: "User: Attends yoga on Tuesday and Thursday.", recordedAt: "2023-03-01T10:00:00.000Z", speaker: "User"
    }];
    let call2User = "";
    const built = await buildTaskEvidenceProposals({
      question: "What pets did Caroline adopt and what days is yoga?",
      questionDate: "2023-12-01",
      objective: { kind: "enumerate" },
      identitySort: { kind: "entity" },
      premiseGoals: [{ goal_id: "g1", join_vars: ["referent"] }, { goal_id: "g2", join_vars: ["referent"] }],
      premiseDescriptions: ["adopted dog", "paid fee"],
      priorQueries: [],
      menu,
      dirMenu: [],
      chat: async (_sys, user) => {
        call2User = user;
        return JSON.stringify({
          observations: [
            { ref: "C01", subject_match: "true", category_match: "true", entity_slug: "bailey", bindings: { referent: "bailey" }, effective_date: "2023-02-01", time_quote: "February 1st", measure: { value: 300, unit: "USD", kind: "extensive" }, value_quote: "$300", goal_ids: ["g1", "g2"] },
            { ref: "C01", subject_match: "true", category_match: "true", entity_slug: "oliver", effective_date: "2023-12-01", time_quote: "not in span", measure: { value: 999, unit: "USD", kind: "extensive" }, value_quote: "300" },
            { ref: "C01", subject_match: "true", category_match: "true", entity_slug: "partial_split", measure: { value: 30, unit: "USD", kind: "extensive" }, value_quote: "30" },
            { ref: "C01", subject_match: "true", category_match: "true", entity_slug: "no_measure", value_quote: "adopted" }
          ]
        });
      }
    });
    expect(call2User).toContain("recorded=2023-02-01T09:15:00.000Z (2023-02-01 Wed) | speaker=Caroline");
    expect(call2User).toContain("[Premise goals]\ng1: adopted dog | join_vars=[referent]\ng2: paid fee | join_vars=[referent]");
    const props = built.request.observation_proposals ?? [];
    expect(props).toHaveLength(4);
    expect(props[0]).toMatchObject({
      observation_id: "prop-1", canonical_key: "bailey", value_quote: "$300",
      measure: { value: 300, unit: "USD", kind: "extensive" },
      temporal_reading: { kind: "interval", start_iso: "2023-02-01T00:00:00.000Z", end_iso: "2023-02-01T23:59:59.999Z", time_span_id: "sp_1111222233334444_S1", caller_time_quote: "February 1st" },
      goal_ids: ["g1", "g2"],
      bindings: { referent: "bailey" }
    });
    expect(props[0]?.effective_at_iso).toBeUndefined();
    // Hallucinated questionDate (2023-12-01 != recordedAt 2023-02-01), ungrounded measure (999 not in span), split-token 30 in 300, and value_quote on unmeasured observation are stripped
    expect(props[1]?.canonical_key).toBe("oliver");
    expect(props[1]?.effective_at_iso).toBeUndefined();
    expect(props[1]?.temporal_reading).toEqual({ kind: "undated" });
    expect(props[1]?.measure).toBeUndefined();
    expect(props[1]?.value_quote).toBeUndefined();
    expect(props[2]?.canonical_key).toBe("partial_split");
    expect(props[2]?.measure).toBeUndefined();
    expect(props[2]?.value_quote).toBeUndefined();
    expect(props[3]?.canonical_key).toBe("no_measure");
    expect(props[3]?.value_quote).toBeUndefined();
    // Multi-weekday expansion deduplicates duplicate Tuesday
    const weekdayExpanded = await buildTaskEvidenceProposals({
      question: "What days is yoga?",
      questionDate: "2023-12-01",
      objective: { kind: "enumerate" },
      identitySort: { kind: "recurrence_slot", projection: "weekday" },
      priorQueries: [],
      menu,
      dirMenu: [],
      chat: async () => JSON.stringify({
        observations: [{ ref: "C02", subject_match: "true", category_match: "true", weekdays: ["Tuesday", "Thursday", "Tuesday"] }]
      })
    });
    expect((weekdayExpanded.request.observation_proposals ?? []).map((p) => p.canonical_key)).toEqual(["2", "4"]);
  });

  it("compiles full TaskContract (attributed_match, hypothetical, endpoint_delta, same_referent_join), adapts derived and non-derived coordinates, and runs open-before-ground ordering", async () => {
    const digest = `sha256:${"c".repeat(64)}`;
    const events: string[] = [];
    const coords = {
      evidence_conditions: [{ statement: "User discussed deadlines", speaker: "user" as const, anchors: ["conference", "deadline"] }],
      evidence_relation: "derived" as const
    };
    expect(adaptCoordinatesForQuery(coords, "conference paper venue")).toEqual({
      evidence_conditions: [{ statement: "User discussed deadlines", speaker: "user", anchors: ["conference"] }],
      evidence_relation: "derived"
    });
    expect(adaptCoordinatesForQuery(coords, "unrelated bridge topic")?.evidence_conditions?.[0]?.anchors).toEqual([]);
    const nonDerived = {
      question_time: { intervals: [{ start: "2023-06-01", end: "2023-06-30" }] },
      evidence_conditions: [{ statement: "User discussed deadlines", speaker: "user" as const, anchors: ["conference", "deadline"] }]
    };
    expect(adaptCoordinatesForQuery(nonDerived, "unrelated bridge topic")).toEqual({
      question_time: { intervals: [{ start: "2023-06-01", end: "2023-06-30" }] }
    });
    expect(adaptCoordinatesForQuery({ evidence_conditions: nonDerived.evidence_conditions }, "unrelated bridge topic")).toBeUndefined();

    const nav = await runPublicQaNavigation({
      question: "How many days elapsed between submitting my paper and conference notification?",
      questionDate: "2023-06-20T00:00:00.000Z",
      chat: vi.fn(async (_sys, user) => {
        if (user.includes("Directory lines:")) {
          events.push("planner");
          return JSON.stringify({
            question_time_intervals: [],
            evidence_conditions: [{ statement: "User submitted paper", speaker: "user", anchors: ["submitting", "conference", "invented"] }],
            bridge_queries: ["paper submission venue"],
            directory_labels: [],
            objective_kind: "open_qa",
            identity_sort: "event_instance",
            subject_requirement: "attributed_match",
            include_hypothetical: true,
            premise_mode: "endpoint_delta",
            premise_descriptions: ["paper submitted", "conference notification"]
          });
        }
        if (user.includes("Candidate spans:")) {
          events.push(`call2:${user.includes("Opened directory R21") ? "saw_dir" : "missed_dir"}`);
          const refs = [...user.matchAll(/^\[(C\d+)[^\]]*\]/gmu)].map((m) => m[1]!);
          return JSON.stringify({
            observations: refs.map((ref, i) => ({
              ref, subject_match: "true", category_match: "true", entity_slug: i === 0 ? "submit" : "notify",
              goal_ids: [i === 0 ? "g1" : "g2"]
            }))
          });
        }
        return JSON.stringify({ hits: [] });
      }),
      runRecall: vi.fn(async (args) => {
        if (args.task_evidence !== undefined) {
          events.push("finalRecall");
          return { response_view: "passage", delivery_id: "del-final", items: [] };
        }
        if (args.query === "paper submission venue") {
          events.push("bridgeRecall");
          return {
            response_view: "passage", delivery_id: "del-br",
            items: [],
            directory: [{ label: "R21", date: "2023-05-01", line: "Conference paper notification submission log", in_pool: false }]
          };
        }
        events.push("initialRecall");
        return {
          response_view: "passage", delivery_id: "del-init",
          items: [{
            kind: "source_passage", rank: 1, label: "R01", source_time: { kind: "known", at: "2023-04-01T10:00:00.000Z" },
            payload_available: true,
            target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:init-1", source_version: "v1", content_digest: digest },
            fragments: [{ start_byte: 0, end_byte: 30, text: "User: Submitted my paper today.", issued_spans: [{ span_id: "sp_1111222233334444_S1", kind: "sentence", text: "User: Submitted my paper today." }] }]
          }]
        };
      }),
      runOpenPointer: vi.fn(async (args) => {
        events.push(`openPointer:${String(args.label)}`);
        const text = "User: Opened directory R21 conference notification received.";
        return {
          object_kind: "source_evidence",
          target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:dir-r21", source_version: "v1", content_digest: digest },
          content: {
            content: text, span: { content_start: 0, content_end: text.length, content_complete: true },
            issued_spans: [{ span_id: "sp_aaaabbbbccccdddd_S1", kind: "sentence", text }]
          }
        };
      })
    });

    // Open-Before-Ground: R21 is opened BEFORE Call-2 runs
    expect(events.indexOf("openPointer:R21")).toBeGreaterThan(-1);
    expect(events.indexOf("openPointer:R21")).toBeLessThan(events.indexOf("call2:saw_dir"));
    expect(nav.taskEvidence.contract.subject_requirement).toBe("attributed_match");
    expect(nav.taskEvidence.contract.allowed_realization_states).toEqual(["realized_current", "realized_historical", "planned_or_hypothetical"]);
    expect(nav.taskEvidence.contract.premise_goals).toEqual([
      { goal_id: "g1", endpoint_order: 0, predicate: "paper submitted" },
      { goal_id: "g2", endpoint_order: 1, predicate: "conference notification" }
    ]);
    expect(nav.taskEvidence.observation_proposals?.map((p) => p.goal_ids)).toEqual([["g1"], ["g2"]]);
  });

  it("enforces unsplit time_quote/value_quote bounds, multi-day event intervals, explicit numeric measures, acyclic state_key supersession, and initialDeliveryId binding", async () => {
    const digest = `sha256:${"f".repeat(64)}`;
    const menu = [
      { ref: "C01", spanId: "sp_1111222233334444_S1", startByte: 0, endByte: 90, deliveryId: "del-1", label: "R01", recordedAt: "2023-06-10T09:00:00.000Z", speaker: "User", text: "User: May 30 shipment cost 30 dollars, May 30 also had 30 minutes walk and -5 C temp, bonus 1e3 pts yesterday." },
      { ref: "C02", spanId: "sp_aaaabbbbccccdddd_S1", startByte: 0, endByte: 85, deliveryId: "del-1", label: "R02", recordedAt: "2023-06-10T09:00:00.000Z", speaker: "User", text: "User: Updated 6/10 May 3 shipment status, 温度-5度, and 在6月12日开会 note for 3 dollars." }
    ];
    const built = await buildTaskEvidenceProposals({
      question: "Check dates and values",
      questionDate: "2023-06-20",
      objective: { kind: "open_qa" },
      priorQueries: [],
      menu,
      dirMenu: [],
      chat: async () => JSON.stringify({
        observations: [
          { ref: "C01", entity_slug: "split_date", event_start_date: "2023-05-03", event_end_date: "2023-05-03", time_quote: "May 3" },
          { ref: "C02", entity_slug: "cjk_split_date", event_start_date: "2023-06-01", event_end_date: "2023-06-01", time_quote: "6月1" },
          { ref: "C02", entity_slug: "cjk_flip_sign", measure: { value: 5, unit: "C", kind: "intensive" }, value_quote: "5度" },
          { ref: "C02", entity_slug: "cjk_neg_ok", measure: { value: -5, unit: "C", kind: "intensive" }, value_quote: "-5度" },
          { ref: "C01", entity_slug: "invalid_end_date", event_start_date: "2023-06-05", event_end_date: "2023-06-31", time_quote: "yesterday" },
          { ref: "C01", entity_slug: "inverted_range", event_start_date: "2023-06-10", event_end_date: "2023-06-09", time_quote: "yesterday" },
          { ref: "C01", entity_slug: "sameday_noquote", event_start_date: "2023-06-10", event_end_date: "2023-06-10" },
          { ref: "C01", entity_slug: "dur", measure: { value: 30, unit: "min", kind: "extensive", state_key: "dur" }, value_quote: "30 minutes" },
          { ref: "C01", entity_slug: "cost", measure: { value: 30, unit: "USD", kind: "extensive", state_key: "cost" }, value_quote: "30 dollars" },
          { ref: "C01", entity_slug: "temp", measure: { value: -5, unit: "C", kind: "intensive", state_key: "temp" }, value_quote: "-5 C" },
          { ref: "C01", entity_slug: "sci", event_start_date: "2023-06-09", event_end_date: "2023-06-09", time_quote: "yesterday", measure: { value: 1000, unit: "pts", kind: "extensive", state_key: "pts" }, value_quote: "1e3 pts" },
          { ref: "C02", entity_slug: "cost", measure: { value: 3, unit: "USD", kind: "extensive", state_key: "cost" }, event_start_date: "2023-06-12", event_end_date: "2023-06-12", time_quote: "6月12日", supersedes_ref: "C01" },
          { ref: "C02", entity_slug: "ambig", event_start_date: "2023-06-10", event_end_date: "2023-06-10", time_quote: "6/10", supersedes_ref: "C01" }
        ]
      })
    });
    const props = built.request.observation_proposals ?? [];
    expect(props.find((p) => p.canonical_key === "split_date")?.temporal_reading).toEqual({ kind: "undated" });
    expect(props.find((p) => p.canonical_key === "cjk_split_date")?.temporal_reading).toEqual({ kind: "undated" });
    expect(props.find((p) => p.canonical_key === "cjk_flip_sign")?.measure).toBeUndefined();
    expect(props.find((p) => p.canonical_key === "cjk_neg_ok")).toMatchObject({ measure: { value: -5, unit: "C" }, value_quote: "-5度" });
    expect(props.find((p) => p.canonical_key === "invalid_end_date")?.temporal_reading).toEqual({ kind: "undated" });
    expect(props.find((p) => p.canonical_key === "inverted_range")?.temporal_reading).toEqual({ kind: "undated" });
    expect(props.find((p) => p.canonical_key === "sameday_noquote")?.temporal_reading).toEqual({ kind: "undated" });
    expect(props.find((p) => p.canonical_key === "dur")?.measure).toMatchObject({ value: 30, unit: "min" });
    expect(props.find((p) => p.canonical_key === "temp")?.measure).toMatchObject({ value: -5, unit: "C" });
    expect(props.find((p) => p.canonical_key === "sci")).toMatchObject({
      temporal_reading: { kind: "interval", start_iso: "2023-06-09T00:00:00.000Z", end_iso: "2023-06-09T23:59:59.999Z", caller_time_quote: "yesterday" },
      measure: { value: 1000, unit: "pts" },
      value_quote: "1e3 pts"
    });
    expect(props.find((p) => p.canonical_key === "sci")?.effective_at_iso).toBeUndefined();
    const costC01 = props.find((p) => p.canonical_key === "cost" && p.measure?.value === 30);
    const costC02 = props.find((p) => p.canonical_key === "cost" && p.measure?.value === 3);
    expect(costC01).toBeDefined();
    expect(costC02?.temporal_reading).toMatchObject({ kind: "interval", start_iso: "2023-06-12T00:00:00.000Z", end_iso: "2023-06-12T23:59:59.999Z", caller_time_quote: "6月12日" });
    expect(costC02?.supersedes_observation_id).toBe(costC01?.observation_id);
    expect(props.find((p) => p.canonical_key === "ambig")?.supersedes_observation_id).toBeUndefined();

    // The incremental batch has its own budget and its own observation IDs.
    const first = Array.from({ length: 23 }, (_, i) => ({
      observation_id: `prop-${i + 1}`, delivery_id: "del-1", label: "R01", mention_span_id: "sp_1111222233334444_S1",
      subject_match: "true" as const, category_match: "true" as const, realization_state: "realized_current" as const,
      temporal_reading: { kind: "undated" as const }
    }));
    const second = [
      { ...first[0]!, observation_id: "prop-1", supersedes_observation_id: "prop-2" },
      { ...first[0]!, observation_id: "prop-2" }
    ];
    const merged = mergeTaskEvidenceRequests({ ...built.request, observation_proposals: first }, {
      ...built.request, observation_proposals: second,
      difference_proposals: [{ edge_id: "d", left_observation_id: "prior:prop-1", right_observation_id: "prop-2", epistemic_status: "structural_exact" }]
    });
    expect(merged.observation_proposals).toHaveLength(25);
    expect(merged.observation_proposals?.[23]?.supersedes_observation_id).toBe("prop-25");
    expect(merged.difference_proposals?.[0]).toMatchObject({ left_observation_id: "prop-1", right_observation_id: "prop-25" });

    // initialDeliveryId binds plan.directoryLabels ("R21") to initialRecall's delivery_id even when bridge R21 appears earlier in preDirMenu
    const openedDirs: string[] = [];
    await runPublicQaNavigation({
      question: "Find my studio update?",
      questionDate: "2023-06-20T00:00:00.000Z",
      chat: vi.fn(async (_sys, user) => {
        if (user.includes("Directory lines:")) {
          return JSON.stringify({ question_time_intervals: [], bridge_queries: ["unrelated topic"], directory_labels: ["R21"], objective_kind: "open_qa", premise_mode: "same_referent_join", premise_descriptions: ["dup", "dup"] });
        }
        return JSON.stringify({ observations: [] });
      }),
      runRecall: vi.fn(async (args) => {
        if (args.task_evidence !== undefined) return { response_view: "passage", delivery_id: "del-final", items: [] };
        if (args.query === "unrelated topic") {
          return { response_view: "passage", delivery_id: "del-bridge", items: [], directory: [{ label: "R21", date: "2023-05-01", line: "Bridge R21 decoy", in_pool: false }] };
        }
        return { response_view: "passage", delivery_id: "del-init", items: [], directory: [{ label: "R21", date: "2023-05-02", line: "Initial R21 clue", in_pool: false }] };
      }),
      runOpenPointer: vi.fn(async (args) => {
        openedDirs.push(`${String(args.delivery_id)}:${String(args.label)}`);
        return { object_kind: "source_evidence", target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:r21", source_version: "v1", content_digest: digest }, content: { content: "User: Opened R21.", span: { content_start: 0, content_end: 17, content_complete: true } } };
      })
    });
    expect(openedDirs).toContain("del-init:R21");
    expect(openedDirs).not.toContain("del-bridge:R21");

    // Explicit numeric token grounding + caller-declared multi-day interval + unconditional state_key supersession alignment
    const numMenu = [
      { ref: "C01", spanId: "sp_5555666677778888_S1", startByte: 0, endByte: 95, deliveryId: "del-n", label: "R01", recordedAt: "2023-06-12T09:00:00.000Z", speaker: "User", text: "User: Last week on 2023-06-09 ran 5km in 5e-10s and Purchased 2 laptops; weight 70kg." },
      { ref: "C02", spanId: "sp_9999000011112222_S1", startByte: 0, endByte: 40, deliveryId: "del-n", label: "R02", recordedAt: "2023-06-12T09:00:00.000Z", speaker: "User", text: "User: Last week temp 37 C." }
    ];
    const numBuilt = await buildTaskEvidenceProposals({
      question: "Check measures", questionDate: "2023-06-20", objective: { kind: "open_qa" },
      priorQueries: [], menu: numMenu, dirMenu: [],
      chat: async () => JSON.stringify({
        observations: [
          { ref: "C01", entity_slug: "entity-a", measure: { value: 70, unit: "kg", kind: "intensive", state_key: "weight" }, value_quote: "70kg" },
          { ref: "C01", entity_slug: "run", measure: { value: 5, unit: "km", kind: "extensive" }, value_quote: "5km" },
          { ref: "C01", entity_slug: "zero_fail", measure: { value: 0, unit: "s", kind: "extensive" }, value_quote: "5e-10s" },
          { ref: "C01", entity_slug: "neg_date_fail", measure: { value: -6, unit: "d", kind: "intensive" }, value_quote: "-06" },
          { ref: "C01", entity_slug: "laptops_no_digit_vq", measure: { value: 1, unit: "laptop", kind: "extensive", basis: "singular_instance" }, value_quote: "Purchased" },
          { ref: "C02", entity_slug: "entity-a", measure: { value: 37, unit: "C", kind: "intensive", state_key: "temperature" }, value_quote: "37 C", event_start_date: "2023-05-30", event_end_date: "2023-06-11", time_quote: "Last week", supersedes_ref: "C01" }
        ]
      })
    });
    const numProps = numBuilt.request.observation_proposals ?? [];
    expect(numProps.find((p) => p.canonical_key === "run")).toMatchObject({ measure: { value: 5, unit: "km" }, value_quote: "5km" });
    expect(numProps.find((p) => p.canonical_key === "zero_fail")?.measure).toBeUndefined();
    expect(numProps.find((p) => p.canonical_key === "neg_date_fail")?.measure).toBeUndefined();
    expect(numProps.find((p) => p.canonical_key === "laptops_no_digit_vq")?.measure).toBeUndefined();
    expect(numProps.find((p) => p.canonical_key === "laptops_no_digit_vq")?.value_quote).toBeUndefined();
    const tempC02 = numProps.find((p) => p.measure?.state_key === "temperature");
    expect(tempC02?.effective_at_iso).toBeUndefined();
    expect(tempC02?.temporal_reading).toEqual({
      kind: "interval", start_iso: "2023-05-30T00:00:00.000Z", end_iso: "2023-06-11T23:59:59.999Z",
      time_span_id: "sp_9999000011112222_S1", caller_time_quote: "Last week"
    });
    // entity-a/temperature must NOT supersede entity-a/weight despite matching canonical_key
    expect(tempC02?.supersedes_observation_id).toBeUndefined();

    // Matching canonical_key + state_key supersession succeeds and stays acyclic on mutual supersedes_ref
    const cycleBuilt = await buildTaskEvidenceProposals({
      question: "Latest weight?", questionDate: "2023-06-20", objective: { kind: "latest" },
      priorQueries: [], menu: [
        { ref: "C01", spanId: "sp_1111222233334444_S1", startByte: 0, endByte: 20, deliveryId: "del-n", label: "R01", text: "User: Weight 70kg." },
        { ref: "C02", spanId: "sp_aaaabbbbccccdddd_S1", startByte: 0, endByte: 20, deliveryId: "del-n", label: "R02", text: "User: Weight 68kg." }
      ], dirMenu: [],
      chat: async () => JSON.stringify({
        observations: [
          { ref: "C01", entity_slug: "entity-a", measure: { value: 70, unit: "kg", kind: "intensive", state_key: "weight" }, supersedes_ref: "C02" },
          { ref: "C02", entity_slug: "entity-a", measure: { value: 68, unit: "kg", kind: "intensive", state_key: "weight" }, supersedes_ref: "C01" }
        ]
      })
    });
    expect(cycleBuilt.request.observation_proposals?.[0]?.supersedes_observation_id).toBe("prop-2");
    expect(cycleBuilt.request.observation_proposals?.[1]?.supersedes_observation_id).toBeUndefined();
  });

  it("normalizes Unicode entity slugs, separates actor/referent/state_key, enforces unknown defaults & strict value_quote, and builds same_as_ref equality_proposals", async () => {
    expect(normalizeCanonicalEntitySlug("The Art Cube")).toBe("the-art-cube");
    expect(normalizeCanonicalEntitySlug("Natural History Museum")).toBe("natural-history-museum");
    expect(normalizeCanonicalEntitySlug("Dr. Smith's Clinic")).toBe("dr-smith-s-clinic");
    expect(normalizeCanonicalEntitySlug("东京大学")).toBe("东京大学");
    expect(normalizeCanonicalEntitySlug("partial_split")).toBe("partial_split");
    expect(normalizeCanonicalEntitySlug("  ---  ")).toBeUndefined();

    const built = await buildTaskEvidenceProposals({
      question: "Where did Caroline visit and what is her latest home city?",
      questionDate: "2023-06-20",
      objective: { kind: "latest", as_of_iso: "2023-06-20T00:00:00.000Z" },
      identitySort: { kind: "entity" },
      premiseGoals: [{ goal_id: "g1", join_vars: ["referent"] }, { goal_id: "g2", join_vars: ["referent"] }],
      priorQueries: [],
      menu: [
        { ref: "C01", spanId: "sp_1111222233334444_S1", startByte: 0, endByte: 40, deliveryId: "del-1", label: "R01", text: "On May 3rd, visited The Art Cube." },
        { ref: "C02", spanId: "sp_1111222233334444_S2", startByte: 0, endByte: 40, deliveryId: "del-1", label: "R01", text: "Bought 2 tickets at Natural History Museum." },
        { ref: "C03", spanId: "sp_2222333344445555_S1", startByte: 0, endByte: 40, deliveryId: "del-1", label: "R02", text: "Caroline lived in Boston first." },
        { ref: "C04", spanId: "sp_3333444455556666_S1", startByte: 0, endByte: 45, deliveryId: "del-1", label: "R03", text: "Caroline moved to Seattle and saw Art Cube." }
      ],
      dirMenu: [],
      chat: async () => JSON.stringify({
        observations: [
          { ref: "C01", actor: "User", entity_slug: "The Art Cube", weekday: "Wed", measure: { value: 2, unit: "tickets", kind: "extensive" }, value_quote: "The Art Cube" },
          { ref: "C02", entity_slug: "Natural History Museum", event_start_date: "2023-05-03", event_end_date: "2023-05-03", time_quote: "May 3rd", same_as_ref: "C01" },
          { ref: "C03", actor: "Caroline", entity_slug: "Boston", state_key: "Home City", state_value: "Boston" },
          { ref: "C04", actor: "Caroline", entity_slug: "Seattle", state_key: "Home City", state_value: "Seattle", supersedes_ref: "C03", same_as_ref: "C01" }
        ]
      })
    });

    const props = built.request.observation_proposals ?? [];
    expect(props).toHaveLength(4);
    // Epistemic defaults are "unknown", NOT "true"/"realized_current"; value_quote without matching numeric token drops measure+value_quote
    expect(props[0]).toMatchObject({
      canonical_key: "the-art-cube",
      subject_match: "unknown",
      category_match: "unknown",
      realization_state: "unknown",
      bindings: { entity: "the-art-cube", actor: "user", weekday: "3" }
    });
    expect(props[0]?.measure).toBeUndefined();
    expect(props[0]?.value_quote).toBeUndefined();
    expect(props[0]?.bindings?.referent).toBeUndefined();

    // C02 cites sibling C01's time_span_id (same 16-hex pin 1111222233334444) when time_quote="May 3rd" is in C01
    expect(props[1]?.canonical_key).toBe("natural-history-museum");
    expect(props[1]?.temporal_reading).toEqual({
      kind: "interval",
      start_iso: "2023-05-03T00:00:00.000Z",
      end_iso: "2023-05-03T23:59:59.999Z",
      time_span_id: "sp_1111222233334444_S1",
      caller_time_quote: "May 3rd"
    });

    // Cross-slug supersession succeeds when state_key matches ("home-city")
    expect(props[2]?.bindings).toEqual({ entity: "boston", actor: "caroline", state_key: "home-city" });
    expect(props[3]?.supersedes_observation_id).toBe("prop-3");

    // Witnessed equality_proposals emit retractable conditional_hypothesis; same-slice cites both mention_span_ids, cross-slice omits supporting_span_ids
    expect(built.request.equality_proposals).toEqual([
      {
        edge_id: "eq-1",
        left_observation_id: "prop-2",
        right_observation_id: "prop-1",
        supporting_span_ids: ["sp_1111222233334444_S2", "sp_1111222233334444_S1"],
        epistemic_status: "conditional_hypothesis"
      },
      {
        edge_id: "eq-2",
        left_observation_id: "prop-4",
        right_observation_id: "prop-1",
        epistemic_status: "conditional_hypothesis"
      }
    ]);

    // Negative observations and newly discovered witnesses both reach Core.
    const distractors = Array.from({ length: 20 }, (_, i) => ({
      observation_id: `prop-${i + 1}`, delivery_id: "del-1", label: "R01", mention_span_id: "sp_1111222233334444_S1",
      subject_match: "false" as const, category_match: "true" as const, realization_state: "realized_current" as const,
      temporal_reading: { kind: "undated" as const }, canonical_key: `distractor-${i + 1}`
    }));
    const qualifying = Array.from({ length: 8 }, (_, i) => ({
      observation_id: `prop-${i + 1}`, delivery_id: "del-2", label: "R02", mention_span_id: "sp_2222333344445555_S1",
      subject_match: "true" as const, category_match: "true" as const, realization_state: "realized_current" as const,
      temporal_reading: { kind: "undated" as const }, canonical_key: `qualifying-${i + 1}`
    }));
    const combined = mergeTaskEvidenceRequests({ ...built.request, observation_proposals: distractors }, { ...built.request, observation_proposals: qualifying });
    expect(combined.observation_proposals).toHaveLength(28);
    expect(combined.observation_proposals?.slice(20).map((p) => p.canonical_key)).toEqual(qualifying.map((q) => q.canonical_key));
  });

  it("compiles premise_goals (multi-condition derived, single-desc fallback, actor_endpoint_delta, structured combined fields), latest.as_of_iso, and case-insensitive anchors", async () => {
    const baseInput = { questionDate: "2023-06-20", isoClock: "2023-06-20T15:00:00.000Z", initialRecall: { items: [], directory: [] } };

    // Multiple discovery conditions alone carry no claim of a shared referent.
    const multiCondPlan = await planPublicRecallNavigation({
      ...baseInput,
      question: "Which studio near the River offers both wheel-throwing and kiln firing?",
      chat: async () => JSON.stringify({
        evidence_conditions: [
          { statement: "Studio offers wheel-throwing", speaker: "user", anchors: ["WHEEL-THROWING"] },
          { statement: "Studio offers kiln firing", speaker: "user", anchors: ["Kiln Firing"] },
          { statement: "Studio is near the river", speaker: "user", anchors: ["river"] }
        ],
        bridge_queries: [],
        directory_labels: [],
        objective_kind: "latest",
        premise_mode: "none",
        premise_descriptions: []
      })
    });
    expect(multiCondPlan.objective).toEqual({ kind: "latest", as_of_iso: "2023-06-20T15:00:00.000Z" });
    expect(multiCondPlan.queryCoordinates?.evidence_conditions).toHaveLength(3);
    expect(multiCondPlan.queryCoordinates?.evidence_conditions?.map((c) => c.anchors)).toEqual([["wheel-throwing"], ["kiln firing"], ["River"]]);
    expect(multiCondPlan.premiseGoals).toBeUndefined();

    // A declared delta supplies endpoint order for the two conditions.
    const singleDescEndpointPlan = await planPublicRecallNavigation({
      ...baseInput,
      question: "How many days between buying and glazing the vase?",
      chat: async () => JSON.stringify({
        evidence_conditions: [
          { statement: "User bought the vase", speaker: "user", anchors: ["buying", "vase"] },
          { statement: "User glazed the vase", speaker: "user", anchors: ["glazing", "vase"] }
        ],
        premise_mode: "endpoint_delta",
        premise_descriptions: ["Only one description"]
      })
    });
    expect(singleDescEndpointPlan.premiseGoals).toEqual([
      { goal_id: "g1", endpoint_order: 0, predicate: "User bought the vase" },
      { goal_id: "g2", endpoint_order: 1, predicate: "User glazed the vase" }
    ]);

    // 3. actor_endpoint_delta & structured combined PremiseGoal (endpoint_order + join_vars + output_vars + focus_tokens)
    const actorPlan = await planPublicRecallNavigation({
      ...baseInput,
      question: "How many days between Caroline's move and graduation?",
      chat: async () => JSON.stringify({
        evidence_conditions: [],
        premise_mode: "actor_endpoint_delta",
        premise_descriptions: ["Caroline moved", "Caroline graduated"]
      })
    });
    expect(actorPlan.premiseGoals).toEqual([
      { goal_id: "g1", endpoint_order: 0, join_vars: ["actor"], predicate: "Caroline moved" },
      { goal_id: "g2", endpoint_order: 1, join_vars: ["actor"], predicate: "Caroline graduated" }
    ]);

    const structuredPlan = await planPublicRecallNavigation({
      ...baseInput,
      question: "Combined goal fields",
      chat: async () => JSON.stringify({
        evidence_conditions: [],
        premise_goals: [
          { goal_id: "start", endpoint_order: 0, join_vars: ["actor"], output_vars: ["venue"], focus_tokens: ["arrival"], predicate: "Actor arrived" },
          { goal_id: "end", endpoint_order: 1, join_vars: ["actor"], output_vars: ["venue"], focus_tokens: ["departure"], predicate: "Actor departed" }
        ]
      })
    });
    expect(structuredPlan.premiseGoals).toEqual([
      { goal_id: "start", endpoint_order: 0, join_vars: ["actor"], output_vars: ["venue"], focus_tokens: ["arrival"], predicate: "Actor arrived" },
      { goal_id: "end", endpoint_order: 1, join_vars: ["actor"], output_vars: ["venue"], focus_tokens: ["departure"], predicate: "Actor departed" }
    ]);
  });

  it("filters excludeSpanKeys before MAX_SPAN_MENU=32 cap and includes min-6-char + adjacent non-numeric sibling spans", () => {
    const spans = Array.from({ length: 34 }, (_, idx) => ({
      span_id: `sp_1111222233334444_S${idx + 1}`,
      kind: "sentence",
      text: idx === 32 ? "Italy!" : idx === 33 ? "Natural History Museum" : `Visited gallery number ${idx + 1} with guide.`
    }));
    const recall = {
      delivery_id: "del-menu",
      items: [{
        kind: "source_passage", rank: 1, label: "R01", payload_available: true,
        fragments: [{ start_byte: 0, end_byte: 500, text: spans.map((s) => s.text).join(" "), issued_spans: spans }]
      }]
    };
    const round1Menu = collectCandidateSpanMenu([recall], [], surfaceTokenSet("visited gallery italy"));
    expect(round1Menu).toHaveLength(32);
    expect(round1Menu.some((m) => m.spanId === "sp_1111222233334444_S33")).toBe(false);

    // Passing excludeSpanKeys of round1Menu skips seen spans BEFORE .slice(0, 32), surfacing S33 ("Italy!") and adjacent non-numeric S34 ("Natural History Museum")
    const round2Menu = collectCandidateSpanMenu([recall], [], surfaceTokenSet("visited gallery italy"), new Set(round1Menu.map((m) => m.spanId)));
    expect(round2Menu.map((m) => m.text)).toEqual(["Italy!", "Natural History Museum"]);
  });

  it.each([undefined, "VALIDATION", "RESOURCE_EXHAUSTED"])("preserves the settled first delivery when the incremental submission returns %s", async (failure) => {
    const digest = `sha256:${"d".repeat(64)}`;
    const call2Prompts: string[] = [];
    const recallCalls: Array<{ query: unknown; hasTaskEvidence: boolean; obsCount: number }> = [];
    const nav = await runPublicQaNavigation({
      question: "Which studio did Elena join and when?",
      questionDate: "2023-06-20T00:00:00.000Z",
      isoClock: "2023-06-20T00:00:00.000Z",
      chat: vi.fn(async (_sys, user) => {
        if (user.includes("Directory lines:")) {
          return JSON.stringify({
            question_time_intervals: [],
            evidence_conditions: [{ statement: "Elena joined studio", speaker: "user", anchors: ["Elena", "studio"] }],
            bridge_queries: [],
            directory_labels: [],
            objective_kind: "open_qa",
            premise_mode: "same_referent_join",
            premise_descriptions: ["Elena picked studio", "Studio membership active"]
          });
        }
        if (user.includes("Candidate spans:")) {
          call2Prompts.push(user);
          if (user.includes("[Receipt gaps]")) {
            return JSON.stringify({
              observations: [
                { ref: "C01", actor: "Elena", entity_slug: "The Art Cube", state_key: "studio", state_value: "The Art Cube", goal_ids: ["g2"], same_as_ref: "P01" }
              ]
            });
          }
          return JSON.stringify({
            observations: [
              { ref: "C01", actor: "Elena", entity_slug: "Art Cube", state_key: "studio", goal_ids: ["g1"], subject_match: "true", category_match: "true", realization_state: "realized_current" }
            ]
          });
        }
        return JSON.stringify({ hits: [] });
      }),
      runRecall: vi.fn(async (args) => {
        const te = args.task_evidence as { observation_proposals?: unknown[]; equality_proposals?: unknown[] } | undefined;
        recallCalls.push({ query: args.query, hasTaskEvidence: te !== undefined, obsCount: te?.observation_proposals?.length ?? 0 });
        if (te !== undefined) {
          if ((te.observation_proposals?.length ?? 0) === 1) {
            return {
              response_view: "passage",
              delivery_id: "del-r1-task",
              items: [],
              directory: [{ label: "R15", date: "2023-06-10", line: "Art Cube membership confirmation", in_pool: false }],
              task_delivery_receipt: {
                semantic_status: "partial_with_bounds",
                scope_status: "open",
                unopened_directory_labels: ["R15"],
                dropped_or_stale_observation_ids: [],
                unresolved_residuals: [{ kind: "unwitnessed_premise_goal", goal_id: "g2", missing_bindings: ["referent"], missing_output_vars: [], candidate_observation_ids: [] }],
                evidence_synthesis: {
                  relational_join: {
                    goal_satisfaction: [{ goal_id: "g1", status: "witnessed", component_ids: ["C1"] }, { goal_id: "g2", status: "unwitnessed", component_ids: [] }],
                    joined_bindings: [],
                    partial_bindings: [{ goal_id: "g1", component_id: "C1", status: "witnessed", bindings: { referent: "art-cube" } }],
                    goal_pair_day_delta: null
                  }
                }
              }
            };
          }
          if (failure !== undefined) throw Object.assign(new Error("incremental submission failed"), { code: failure });
          return {
            response_view: "passage",
            delivery_id: "del-r2-final",
            items: [],
            task_delivery_receipt: { semantic_status: "certified_complete", scope_status: "exhausted_under_contract" }
          };
        }
        return {
          response_view: "passage",
          delivery_id: "del-init",
          items: [{
            kind: "source_passage", rank: 1, label: "R01", source_time: { kind: "known", at: "2023-06-05T10:00:00.000Z" }, payload_available: true,
            target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:init-e", source_version: "v1", content_digest: digest },
            fragments: [{ start_byte: 0, end_byte: 30, text: "User: Elena liked Art Cube studio.", issued_spans: [{ span_id: "sp_1111222233334444_S1", kind: "sentence", text: "User: Elena liked Art Cube studio." }] }]
          }]
        };
      }),
      runOpenPointer: vi.fn(async (args) => {
        if (args.label === "R15") {
          const text = "User: Elena joined The Art Cube studio on June 10.";
          return {
            object_kind: "source_evidence",
            target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:dir-r15", source_version: "v1", content_digest: digest },
            content: { content: text, span: { content_start: 0, content_end: text.length, content_complete: true }, issued_spans: [{ span_id: "sp_aaaabbbbccccdddd_S1", kind: "sentence", text }] }
          };
        }
        return { object_kind: "source_evidence", target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:init-e", source_version: "v1", content_digest: digest }, content: { content: "User: Elena liked Art Cube studio.", span: { content_start: 0, content_end: 34, content_complete: true } } };
      })
    });

    expect(call2Prompts).toHaveLength(2);
    expect(call2Prompts[1]).toContain("[Prior observations]");
    expect(call2Prompts[1]).toContain("[Receipt gaps]");
    expect(call2Prompts[1]).toContain("missing_premise_goals=g2(unwitnessed)");
    expect(call2Prompts[1]).not.toContain("Elena liked Art Cube studio.");
    expect(recallCalls.filter((c) => c.hasTaskEvidence).map((c) => c.obsCount)).toEqual([1, 2]);
    if (failure !== undefined) {
      expect(nav.stats).toMatchObject({ proposalRecovery: "retained_first_round", proposalRecoveryCode: failure });
      expect(nav.taskEvidence.observation_proposals).toHaveLength(1);
      expect(nav.finalRecall).toMatchObject({ delivery_id: "del-r1-task", task_delivery_receipt: { semantic_status: "partial_with_bounds" } });
      return;
    }
    expect(nav.taskEvidence.equality_proposals).toEqual([
      { edge_id: "eq-1", left_observation_id: "prop-2", right_observation_id: "prop-1", epistemic_status: "conditional_hypothesis" }
    ]);
    expect((nav.finalRecall as { delivery_id?: string }).delivery_id).toBe("del-r2-final");
  });

  it("decodes canonical TaskObservationGap legal_action entries in real schema-valid TaskDeliveryReceipt to drive Round-2 reads, recalls, and Call-2b merge", async () => {
    const digest = `sha256:${"e".repeat(64)}`;
    const schemaValidReceipt = TaskDeliveryReceiptSchema.parse({
      schema_version: 1,
      receipt_digest: "sha256:receipt-r1",
      workspace_id: "ws-qa",
      request_digest: "sha256:req-r1",
      delivery_id: "del-r1-task",
      snapshot_id: "snap-1",
      program_kind: "passage_select",
      task_contract_version: 1,
      task_revision: "caller-task-1",
      observation_producer: "caller_or_host",
      selector_mode: "select",
      encoder_id: "passage_v1",
      within_wire_budget: true,
      exposure_digests: [],
      candidate_count: 1,
      selected_roots: [],
      recoverable_observation_ids: ["prop-1"],
      recoverable_edge_ids: [],
      dropped_or_stale_observation_ids: [],
      unopened_directory_labels: [],
      semantic_status: "partial_with_bounds",
      has_informative_bound: false,
      execution_status: "action_available",
      execution_stop_reason: null,
      unresolved_residuals: [],
      next_actions: [
        {
          gap_id: "gap-open-at",
          action_key: "act-open-at",
          task_revision: "caller-task-1",
          cited_observation_ids: ["prop-1"],
          disagreement: ["unread_contains_qualifying_evidence", "unread_has_no_qualifying_evidence"],
          missing_distinction: "unread_span",
          legal_action: {
            kind: "open_at",
            root_id: "sha256:root-cont",
            byte_offset: 1024,
            target: {
              kind: "pinned_source",
              workspace_id: "ws-qa",
              root_id: "sha256:root-cont",
              source_version: "v1",
              content_digest: digest
            }
          },
          evidence_weight: 0
        },
        {
          gap_id: "gap-adj",
          action_key: "act-adj",
          task_revision: "caller-task-1",
          cited_observation_ids: ["prop-1"],
          disagreement: ["referent_resolved", "referent_unresolved"],
          missing_distinction: "holder_attribution",
          legal_action: {
            kind: "adjacent_turns",
            root_id: "sha256:root-adj",
            adjacent_turns: 1,
            target: {
              kind: "pinned_source",
              workspace_id: "ws-qa",
              root_id: "sha256:root-adj",
              source_version: "v1",
              content_digest: digest
            }
          },
          evidence_weight: 0
        },
        {
          gap_id: "gap-dir",
          action_key: "act-dir",
          task_revision: "caller-task-1",
          cited_observation_ids: ["prop-1"],
          disagreement: ["unread_contains_qualifying_evidence", "unread_has_no_qualifying_evidence"],
          missing_distinction: "unread_span",
          legal_action: {
            kind: "open_directory_entry",
            label: "R19",
            matched_tokens: ["kiln"],
            target: {
              kind: "delivery_slot",
              workspace_id: "ws-qa",
              delivery_id: "del-r1-task",
              label: "R19"
            }
          },
          evidence_weight: 0
        },
        {
          gap_id: "gap-bridge",
          action_key: "act-bridge",
          task_revision: "caller-task-1",
          cited_observation_ids: ["prop-1"],
          disagreement: ["premise_witnessed", "premise_unwitnessed"],
          missing_distinction: "category_qualification",
          legal_action: {
            kind: "bridge_recall",
            query_hint: "pottery studio kiln schedule",
            bridge_tokens: ["pottery", "kiln"]
          },
          evidence_weight: 0
        }
      ],
      observed_count_bounds: { min: 1, max: 2, bound_status: "exact_chromatic" },
      task_answer_bounds: { min: 1, max: "unbounded" },
      scope_status: "open",
      certificate_assumptions: [],
      stage_timings_ms: { compile_ms: 1, acquire_ms: 1, observe_ms: 1, select_ms: 1, encode_ms: 1, verify_ms: 1, total_ms: 6 },
      resource_vector: {
        wire_bytes: 512, max_encoded_bytes: 65536, max_total_tokens: 16384, max_total_tokens_unit: "utf8_bytes",
        delivered_slot_count: 1, page_budget: 20, interval_union_bytes: 128, work_units_spent: 1,
        memory_bytes_spent: 1024, native_bytes_read: 128, provider_calls: null, garden_enqueue: 0, open_actions_taken: 0
      }
    });

    const parsedReceipt = inspectTaskDeliveryReceipt({ task_delivery_receipt: schemaValidReceipt });
    expect(parsedReceipt.nextActions.map((a) => a.kind)).toEqual(["open_at", "adjacent_turns", "open_directory_entry", "bridge_recall"]);
    const emptyProposals = {
      request: { mode: "select" as const, contract: { objective: { kind: "open_qa" as const }, subject_requirement: "any" as const, temporal_requirement: { kind: "any" as const }, allowed_realization_states: ["realized_current" as const], declared_scope: { domain_id: "recall-open", scope_kind: "open_corpus" as const }, contract_version: 1 as const, task_revision: "caller-task-1" } },
      status: "ok" as const, count: 1, directoryRefs: [], followupQueries: []
    };
    expect(collectReceiptFollowupQueries(parsedReceipt, emptyProposals, undefined, ["When is kiln firing?"])).toEqual([
      "pottery kiln"
    ]);
    const directPlans = collectReceiptOpenPointerPlans({
      receipt: parsedReceipt, proposals1: emptyProposals, dirMenu: [], recalls: [], openedSlotKeys: new Set(), openedRootIds: new Set()
    });
    expect(directPlans).toEqual([
      { kind: "continue_incomplete", isDirectory: false, args: { source_target: { root_kind: "source_record", root_id: "sha256:root-cont", source_version: "v1", content_digest: digest }, start_offset: 1024, byte_budget: 24_576 } },
      { kind: "expand_short_turn", isDirectory: false, args: { source_target: { root_kind: "source_record", root_id: "sha256:root-adj", source_version: "v1", content_digest: digest }, adjacent_turns: 1, byte_budget: 24_576 } },
      { kind: "open_directory", isDirectory: true, slotKey: "del-r1-task:R19", args: { delivery_id: "del-r1-task", label: "R19", byte_budget: 24_576, adjacent_turns: 2 } }
    ]);

    const call2Prompts: string[] = [];
    const recallCalls: Array<{ query: unknown; hasTaskEvidence: boolean; obsCount: number }> = [];
    const round2OpenCalls: Record<string, unknown>[] = [];
    let sawRound1Receipt = false;

    const nav = await runPublicQaNavigation({
      question: "Which studio fires kilns on Fridays?",
      questionDate: "2023-06-20T00:00:00.000Z",
      isoClock: "2023-06-20T00:00:00.000Z",
      chat: vi.fn(async (_sys, user) => {
        if (user.includes("Directory lines:")) {
          return JSON.stringify({
            question_time_intervals: [],
            evidence_conditions: [],
            bridge_queries: [],
            directory_labels: [],
            objective_kind: "open_qa"
          });
        }
        if (user.includes("Candidate spans:")) {
          call2Prompts.push(user);
          if (user.includes("[Receipt gaps]")) {
            return JSON.stringify({
              observations: [
                { ref: "C01", actor: "Elena", entity_slug: "Art Cube Kiln", subject_match: "true", category_match: "true", realization_state: "realized_current" }
              ]
            });
          }
          return JSON.stringify({
            observations: [
              { ref: "C01", actor: "Elena", entity_slug: "Art Cube", subject_match: "true", category_match: "true", realization_state: "realized_current" }
            ]
          });
        }
        return JSON.stringify({ hits: [] });
      }),
      runRecall: vi.fn(async (args) => {
        const te = args.task_evidence as { observation_proposals?: unknown[] } | undefined;
        recallCalls.push({ query: args.query, hasTaskEvidence: te !== undefined, obsCount: te?.observation_proposals?.length ?? 0 });
        if (te !== undefined) {
          if ((te.observation_proposals?.length ?? 0) === 1) {
            sawRound1Receipt = true;
            return {
              response_view: "passage",
              delivery_id: "del-r1-task",
              items: [],
              task_delivery_receipt: schemaValidReceipt
            };
          }
          return {
            response_view: "passage",
            delivery_id: "del-r2-final",
            items: [],
            task_delivery_receipt: { ...schemaValidReceipt, semantic_status: "certified_complete", scope_status: "exhausted_under_contract", next_actions: [] }
          };
        }
        if (args.query === "pottery kiln") {
          const text = "User: Bridge hit: Art Cube Kiln schedule opens Fridays.";
          return {
            response_view: "passage",
            delivery_id: "del-r2-bridge",
            items: [{
              kind: "source_passage", rank: 1, label: "R02", source_time: { kind: "known", at: "2023-06-11T10:00:00.000Z" }, payload_available: true,
              target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:bridge-r2", source_version: "v1", content_digest: digest },
              fragments: [{ start_byte: 0, end_byte: text.length, text, issued_spans: [{ span_id: "sp_5555666677778888_S1", kind: "sentence", text }] }]
            }]
          };
        }
        const initText = "User: Elena visited Art Cube pottery studio.";
        return {
          response_view: "passage",
          delivery_id: "del-init",
          items: [{
            kind: "source_passage", rank: 1, label: "R01", source_time: { kind: "known", at: "2023-06-05T10:00:00.000Z" }, payload_available: true,
            target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:init-pottery", source_version: "v1", content_digest: digest },
            fragments: [{ start_byte: 0, end_byte: initText.length, text: initText, issued_spans: [{ span_id: "sp_1111222233334444_S1", kind: "sentence", text: initText }] }]
          }]
        };
      }),
      runOpenPointer: vi.fn(async (args) => {
        if (sawRound1Receipt) round2OpenCalls.push(args);
        const st = args.source_target as { root_id?: string } | undefined;
        if (args.label === "R19") {
          const text = "User: Directory R19 confirms Friday kiln firing at Art Cube.";
          return {
            object_kind: "source_evidence",
            target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:dir-r19", source_version: "v1", content_digest: digest },
            content: { content: text, span: { content_start: 0, content_end: text.length, content_complete: true }, issued_spans: [{ span_id: "sp_2222333344445555_S1", kind: "sentence", text }] }
          };
        }
        if (st?.root_id === "sha256:root-cont") {
          const text = "User: Continuation at 1024 says Art Cube fires kilns Friday nights.";
          return {
            object_kind: "source_evidence",
            target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:root-cont", source_version: "v1", content_digest: digest },
            content: { content: text, span: { content_start: 1024, content_end: 1024 + text.length, content_complete: true }, issued_spans: [{ span_id: "sp_3333444455556666_S1", kind: "sentence", text }] }
          };
        }
        if (st?.root_id === "sha256:root-adj") {
          const text = "User: Adjacent turn confirms Elena runs the Art Cube kiln.";
          return {
            object_kind: "source_evidence",
            target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:root-adj", source_version: "v1", content_digest: digest },
            content: { content: text, span: { content_start: 0, content_end: text.length, content_complete: true }, issued_spans: [{ span_id: "sp_4444555566667777_S1", kind: "sentence", text }] }
          };
        }
        const initText = "User: Elena visited Art Cube pottery studio.";
        return {
          object_kind: "source_evidence",
          target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:init-pottery", source_version: "v1", content_digest: digest },
          content: { content: initText, span: { content_start: 0, content_end: initText.length, content_complete: true } }
        };
      })
    });

    expect(recallCalls.some((c) => c.query === "pottery kiln" && !c.hasTaskEvidence)).toBe(true);
    expect(round2OpenCalls).toEqual(expect.arrayContaining([
      expect.objectContaining({ delivery_id: "del-r1-task", label: "R19" }),
      expect.objectContaining({ source_target: expect.objectContaining({ root_id: "sha256:root-cont" }), start_offset: 1024 }),
      expect.objectContaining({ source_target: expect.objectContaining({ root_id: "sha256:root-adj" }), adjacent_turns: 1 })
    ]));
    expect(call2Prompts).toHaveLength(2);
    expect(call2Prompts[1]).toContain("[Receipt gaps]");
    expect(call2Prompts[1]).toContain("next_actions=");
    expect(recallCalls.filter((c) => c.hasTaskEvidence).map((c) => c.obsCount)).toEqual([1, 2]);
    expect((nav.finalRecall as { delivery_id?: string }).delivery_id).toBe("del-r2-final");
  });

  it("preserves source-attributed custom roles and leaves an unasserted role missing", async () => {
    expect(COORDINATE_PLANNER_SYSTEM).toContain('"premise_goals":[');
    expect(isProduciblePremiseVarKey("venue")).toBe(true);
    expect(isProduciblePremiseVarKey(" Venue ")).toBe(true);
    expect(isProduciblePremiseVarKey("bad key")).toBe(false);
    expect(isProduciblePremiseVarKey("1venue")).toBe(false);
    expect(normalizePremiseVarKey("Event_Instance")).toBe("event_instance");
    expect(normalizePremiseVarKey("venue-name")).toBeUndefined();

    const baseInput = { questionDate: "2023-06-20", isoClock: "2023-06-20T15:00:00.000Z", initialRecall: { items: [], directory: [] } };
    // Rejects invalid/unproducible keys in structured premise_goals and falls back cleanly when <2 valid goals remain
    const invalidGoalPlan = await planPublicRecallNavigation({
      ...baseInput,
      question: "Where did Elena sketch and fire ceramics?",
      chat: async () => JSON.stringify({
        evidence_conditions: [],
        premise_mode: "same_referent_join",
        premise_descriptions: ["Elena sketched pottery", "Elena fired ceramics"],
        premise_goals: [
          { goal_id: "g1", join_vars: ["bad key"], predicate: "Elena sketched pottery" },
          { goal_id: "g2", join_vars: ["Venue"], output_vars: ["Venue"], required_bindings: { Actor: "Elena" }, predicate: "Elena fired ceramics" }
        ]
      })
    });
    expect(invalidGoalPlan.premiseGoals).toEqual([
      { goal_id: "g1", join_vars: ["referent"], predicate: "Elena sketched pottery" },
      { goal_id: "g2", join_vars: ["referent"], predicate: "Elena fired ceramics" }
    ]);

    // Accepts clean normalized custom keys when >=2 structured goals are valid
    const customGoalPlan = await planPublicRecallNavigation({
      ...baseInput,
      question: "Where did Elena sketch and fire ceramics?",
      chat: async () => JSON.stringify({
        evidence_conditions: [],
        premise_goals: [
          { goal_id: "g1", join_vars: ["Venue"], output_vars: ["Venue"], required_bindings: { Actor: "Elena" }, predicate: "Elena sketched pottery" },
          { goal_id: "g2", join_vars: ["Venue"], output_vars: ["Venue"], required_bindings: { Actor: "Elena" }, predicate: "Elena fired ceramics" }
        ]
      })
    });
    expect(customGoalPlan.premiseGoals).toEqual([
      { goal_id: "g1", join_vars: ["venue"], output_vars: ["venue"], required_bindings: { actor: "elena" }, predicate: "Elena sketched pottery" },
      { goal_id: "g2", join_vars: ["venue"], output_vars: ["venue"], required_bindings: { actor: "elena" }, predicate: "Elena fired ceramics" }
    ]);

    let call2System = "";
    let call2User = "";
    const built = await buildTaskEvidenceProposals({
      question: "Where did Elena sketch and fire ceramics?",
      questionDate: "2023-06-20",
      objective: { kind: "open_qa" },
      premiseGoals: customGoalPlan.premiseGoals,
      priorQueries: [],
      menu: [
        { ref: "C01", spanId: "sp_1111222233334444_S1", startByte: 0, endByte: 44, deliveryId: "del-1", label: "R01", text: "Elena sketched pottery at The Art Cube." },
        { ref: "C02", spanId: "sp_2222333344445555_S1", startByte: 0, endByte: 44, deliveryId: "del-1", label: "R02", text: "Elena fired ceramics at The Art Cube." }
      ],
      dirMenu: [],
      chat: async (sys, user) => {
        call2System = sys;
        call2User = user;
        return JSON.stringify({
          observations: [
            { ref: "C01", subject_match: "true", category_match: "true", actor: "Elena", bindings: { venue: "The Art Cube", "bad key": "drop" }, goal_ids: ["g1"] },
            { ref: "C01", subject_match: "true", category_match: "true", actor: "Elena", bindings: { venue: "Other Studio" }, goal_ids: ["g1"] },
            { ref: "C02", subject_match: "true", category_match: "true", actor: "Elena", entity_slug: "The Art Cube", goal_ids: ["g2"] }
          ]
        });
      }
    });

    expect(call2System).toContain('"bindings":{string:string}');
    expect(call2User).toContain('g1: Elena sketched pottery | join_vars=[venue] | output_vars=[venue] | required_bindings={"actor":"elena"}');
    const props = built.request.observation_proposals ?? [];
    expect(props).toHaveLength(3);
    expect(props[0]?.bindings).toEqual({ actor: "elena", venue: "the-art-cube" });
    expect(props[1]?.bindings).toEqual({ actor: "elena", venue: "other-studio" });
    expect(props[2]?.bindings).toEqual({ entity: "the-art-cube", actor: "elena" });
  });

  it("carries independent weekday assertions to Core for row-local admission before identity reduction", async () => {
    const digest = `sha256:${"a".repeat(64)}`;
    const sliceText = [
      "User: Attends Monday yoga class.",
      "User: Attends Wednesday swim class.",
      "User: Contradictory weekday entry."
    ].join("\n");
    const catalog = issueHostSpanCatalog({
      workspace_id: "ws-weekday-bindings", root_id: "sha256:weekday-bindings-root", source_version: "v1", content_digest: digest,
      start_byte: 0, end_byte: Buffer.byteLength(sliceText, "utf8"), text: sliceText, recorded_at: "2023-06-05T10:00:00.000Z"
    });
    const issued = catalog.spans.filter((s) => s.kind === "line");
    expect(issued).toHaveLength(3);
    const menu = issued.map((sp, idx) => ({
      ref: `C0${idx + 1}`, spanId: sp.span_id, startByte: 0, endByte: Buffer.byteLength(sliceText, "utf8"),
      deliveryId: "del-wk-1", label: `R0${idx + 1}`, text: sp.text
    }));

    const weekdayBuilt = await buildTaskEvidenceProposals({
      question: "Which days do I attend classes?",
      questionDate: "2023-06-15",
      objective: { kind: "exact_count" },
      identitySort: { kind: "recurrence_slot", projection: "weekday" },
      priorQueries: [],
      menu,
      dirMenu: [],
      chat: async () => JSON.stringify({
        observations: [
          { ref: "C01", subject_match: "true", category_match: "true", realization_state: "realized_current", weekday: "Monday", bindings: { weekday: "Monday" } },
          { ref: "C02", subject_match: "true", category_match: "true", bindings: { weekday: "Wednesday" } },
          { ref: "C03", subject_match: "true", category_match: "true", weekday: "Monday", bindings: { weekday: "Friday" } }
        ]
      })
    });
    const weekdayProps = weekdayBuilt.request.observation_proposals ?? [];
    expect(weekdayProps).toHaveLength(3);
    expect(weekdayProps[0]?.bindings).toEqual({ weekday: "1" });
    expect(weekdayProps[0]?.canonical_key).toBe("1");
    expect(weekdayProps[1]?.bindings).toEqual({ weekday: "3" });
    expect(weekdayProps[1]?.canonical_key).toBe("3");
    expect(weekdayProps[2]).toMatchObject({ bindings: { weekday: "1" }, binding_assertions: { weekday: "5" } });

    const admittedBatch = admitGroundedObservations(catalog, [weekdayProps[0]!, weekdayProps[2]!].map((p) => ({
      observation_id: p.observation_id, task_revision: p.task_revision ?? "caller-task-1",
      root_id: catalog.exposure.root_id, source_version: catalog.exposure.source_version,
      content_digest: catalog.exposure.content_digest, mention_span_id: p.mention_span_id,
      subject_match: p.subject_match, category_match: p.category_match, realization_state: p.realization_state,
      temporal_reading: p.temporal_reading,
      ...(p.canonical_key === undefined ? {} : { canonical_key: p.canonical_key }),
      ...(p.bindings === undefined ? {} : { bindings: p.bindings }),
      ...(p.binding_assertions === undefined ? {} : { binding_assertions: p.binding_assertions })
    })));
    const admittedObs = admittedBatch.results.flatMap((r) => (r.status === "admitted" ? [r.observation] : []));
    expect(admittedObs).toHaveLength(1);
    expect(admittedBatch.results[1]).toMatchObject({ status: "rejected", reason: "conflicting_bindings" });
    const bound = bindCallerTaskEvidence(
      { mode: "select", contract: weekdayBuilt.request.contract },
      { queryText: "class days", resolvedObservations: admittedObs }
    );
    const reduction = reduceTaskEvidence({ contract: bound.contract, observations: bound.observations, exposures: [catalog.exposure] });
    expect(reduction.evidence_synthesis?.identity_quotient).toEqual({
      sort: "recurrence_slot",
      observed_count_range: [1, 1],
      witnessed: [{ key: "1", observation_ids: ["prop-1"] }]
    });

    const conflictBuilt = await buildTaskEvidenceProposals({
      question: "Which studio classes?",
      questionDate: "2023-06-15",
      objective: { kind: "enumerate" },
      identitySort: { kind: "entity" },
      premiseGoals: [{ goal_id: "g1", join_vars: ["entity"] }],
      priorQueries: [],
      menu,
      dirMenu: [],
      chat: async () => JSON.stringify({
        observations: [
          {
            ref: "C01", subject_match: "true", category_match: "true",
            actor: "Alice", entity_slug: "Yoga", state_key: "city", weekday: "Monday", goal_ids: ["g1"],
            bindings: { actor: "Bob", entity: "Pilates", state_key: "town", weekday: "someday" }
          },
          {
            ref: "C02", subject_match: "true", category_match: "true",
            bindings: { weekday: "someday", venue: "Art Cube" }
          }
        ]
      })
    });
    const conflictProps = conflictBuilt.request.observation_proposals ?? [];
    expect(conflictProps).toHaveLength(2);
    expect(conflictProps[0]?.binding_assertions).toEqual({ actor: "bob", entity: "pilates", state_key: "town" });
    expect(conflictProps[1]?.bindings).toEqual({ venue: "art-cube" });

    const equivBuilt = await buildTaskEvidenceProposals({
      question: "Which studio classes?",
      questionDate: "2023-06-15",
      objective: { kind: "enumerate" },
      identitySort: { kind: "entity" },
      priorQueries: [],
      menu,
      dirMenu: [],
      chat: async () => JSON.stringify({
        observations: [
          { ref: "C01", subject_match: "true", category_match: "true", entity_slug: "Art Cube", bindings: { entity: "art_cube" } },
          { ref: "C02", subject_match: "true", category_match: "true", entity_slug: "Art Cube", bindings: { entity: "Clay Hub" } }
        ]
      })
    });
    expect(equivBuilt.request.observation_proposals?.[0]?.bindings).toEqual({ entity: "art-cube" });
    expect(equivBuilt.request.observation_proposals?.[0]?.canonical_key).toBe("art-cube");
    expect(equivBuilt.request.observation_proposals?.[1]).toMatchObject({ bindings: { entity: "art-cube" }, binding_assertions: { entity: "clay-hub" } });

    const weekdaySoleBuilt = await buildTaskEvidenceProposals({
      question: "Which days is yoga?",
      questionDate: "2023-06-15",
      objective: { kind: "exact_count" },
      identitySort: { kind: "recurrence_slot", projection: "weekday" },
      priorQueries: [],
      menu,
      dirMenu: [],
      chat: async () => JSON.stringify({
        observations: [
          { ref: "C01", subject_match: "true", category_match: "true", entity_slug: "yoga", weekday: "Monday" },
          { ref: "C03", subject_match: "true", category_match: "true", entity_slug: "yoga", weekday: "Monday", bindings: { weekday: "Friday" } }
        ]
      })
    });
    expect(weekdaySoleBuilt.request.observation_proposals?.[0]?.canonical_key).toBe("1");
    expect(weekdaySoleBuilt.request.observation_proposals?.[0]?.bindings).toEqual({ entity: "yoga", weekday: "1" });
    expect(weekdaySoleBuilt.request.observation_proposals?.[1]).toMatchObject({ bindings: { entity: "yoga", weekday: "1" }, binding_assertions: { weekday: "5" } });
  });

  it("dispatches nonzero delivery_slot open_at continuation in collectReceiptOpenPointerPlans and runPublicQaNavigation", async () => {
    const digest = `sha256:${"f".repeat(64)}`;
    const schemaValidReceipt = TaskDeliveryReceiptSchema.parse({
      schema_version: 1,
      receipt_digest: "sha256:receipt-slot-r1",
      workspace_id: "ws-qa",
      request_digest: "sha256:req-slot-r1",
      delivery_id: "del-r1-task",
      snapshot_id: "snap-1",
      program_kind: "passage_select",
      task_contract_version: 1,
      task_revision: "caller-task-1",
      observation_producer: "caller_or_host",
      selector_mode: "select",
      encoder_id: "passage_v1",
      within_wire_budget: true,
      exposure_digests: [],
      candidate_count: 1,
      selected_roots: [],
      recoverable_observation_ids: ["prop-1"],
      recoverable_edge_ids: [],
      dropped_or_stale_observation_ids: [],
      unopened_directory_labels: [],
      semantic_status: "partial_with_bounds",
      has_informative_bound: false,
      execution_status: "action_available",
      execution_stop_reason: null,
      unresolved_residuals: [],
      next_actions: [
        {
          gap_id: "gap-slot-open-at",
          action_key: "act-slot-open-at",
          task_revision: "caller-task-1",
          cited_observation_ids: ["prop-1"],
          disagreement: ["unread_contains_qualifying_evidence", "unread_has_no_qualifying_evidence"],
          missing_distinction: "unread_span",
          legal_action: {
            kind: "open_at",
            root_id: "r-slot",
            byte_offset: 1024,
            target: {
              kind: "delivery_slot",
              workspace_id: "ws-qa",
              delivery_id: "del-r1-task",
              label: "R01"
            }
          },
          evidence_weight: 0
        }
      ],
      observed_count_bounds: { min: 1, max: 2, bound_status: "exact_chromatic" },
      task_answer_bounds: { min: 1, max: "unbounded" },
      scope_status: "open",
      certificate_assumptions: [],
      stage_timings_ms: { compile_ms: 1, acquire_ms: 1, observe_ms: 1, select_ms: 1, encode_ms: 1, verify_ms: 1, total_ms: 6 },
      resource_vector: {
        wire_bytes: 512, max_encoded_bytes: 65536, max_total_tokens: 16384, max_total_tokens_unit: "utf8_bytes",
        delivered_slot_count: 1, page_budget: 20, interval_union_bytes: 128, work_units_spent: 1,
        memory_bytes_spent: 1024, native_bytes_read: 128, provider_calls: null, garden_enqueue: 0, open_actions_taken: 0
      }
    });

    const parsedReceipt = inspectTaskDeliveryReceipt({ task_delivery_receipt: schemaValidReceipt });
    const emptyProposals = {
      request: { mode: "select" as const, contract: { objective: { kind: "open_qa" as const }, subject_requirement: "any" as const, temporal_requirement: { kind: "any" as const }, allowed_realization_states: ["realized_current" as const], declared_scope: { domain_id: "recall-open", scope_kind: "open_corpus" as const }, contract_version: 1 as const, task_revision: "caller-task-1" } },
      status: "ok" as const, count: 1, directoryRefs: [], followupQueries: []
    };
    const slotPlans = collectReceiptOpenPointerPlans({
      receipt: parsedReceipt, proposals1: emptyProposals, dirMenu: [], recalls: [], openedSlotKeys: new Set(), openedRootIds: new Set()
    });
    expect(slotPlans).toEqual([
      {
        kind: "continue_incomplete",
        isDirectory: false,
        args: { delivery_id: "del-r1-task", label: "R01", start_offset: 1024, byte_budget: 24_576 }
      }
    ]);

    const call2Prompts: string[] = [];
    const round2OpenCalls: Record<string, unknown>[] = [];
    let sawRound1Receipt = false;
    const nav = await runPublicQaNavigation({
      question: "Which studio fires kilns on Fridays?",
      questionDate: "2023-06-20T00:00:00.000Z",
      isoClock: "2023-06-20T00:00:00.000Z",
      chat: vi.fn(async (_sys, user) => {
        if (user.includes("Directory lines:")) {
          return JSON.stringify({ question_time_intervals: [], evidence_conditions: [], bridge_queries: [], directory_labels: [], objective_kind: "open_qa" });
        }
        if (user.includes("Candidate spans:")) {
          call2Prompts.push(user);
          if (user.includes("[Receipt gaps]")) {
            return JSON.stringify({
              observations: [{ ref: "C01", actor: "Elena", entity_slug: "Art Cube Kiln", subject_match: "true", category_match: "true", realization_state: "realized_current" }]
            });
          }
          return JSON.stringify({
            observations: [{ ref: "C01", actor: "Elena", entity_slug: "Art Cube", subject_match: "true", category_match: "true", realization_state: "realized_current" }]
          });
        }
        return JSON.stringify({ hits: [] });
      }),
      runRecall: vi.fn(async (args) => {
        const te = args.task_evidence as { observation_proposals?: unknown[] } | undefined;
        if (te !== undefined) {
          if ((te.observation_proposals?.length ?? 0) === 1) {
            sawRound1Receipt = true;
            return { response_view: "passage", delivery_id: "del-r1-task", items: [], task_delivery_receipt: schemaValidReceipt };
          }
          return {
            response_view: "passage", delivery_id: "del-r2-final", items: [],
            task_delivery_receipt: { ...schemaValidReceipt, semantic_status: "certified_complete", scope_status: "exhausted_under_contract", next_actions: [] }
          };
        }
        const initText = "User: Elena visited Art Cube pottery studio.";
        return {
          response_view: "passage",
          delivery_id: "del-init",
          items: [{
            kind: "source_passage", rank: 1, label: "R01", source_time: { kind: "known", at: "2023-06-05T10:00:00.000Z" }, payload_available: true,
            target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:init-slot", source_version: "v1", content_digest: digest },
            fragments: [{ start_byte: 0, end_byte: initText.length, text: initText, issued_spans: [{ span_id: "sp_1111222233334444_S1", kind: "sentence", text: initText }] }]
          }]
        };
      }),
      runOpenPointer: vi.fn(async (args) => {
        if (sawRound1Receipt) round2OpenCalls.push(args);
        if (args.delivery_id === "del-r1-task" && args.label === "R01" && args.start_offset === 1024) {
          const text = "User: Continuation at 1024 confirms Art Cube fires kilns Friday nights.";
          return {
            object_kind: "source_evidence",
            target: { kind: "source_evidence", root_kind: "source_record", root_id: "r-slot", source_version: "v1", content_digest: digest },
            content: { content: text, span: { content_start: 1024, content_end: 1024 + text.length, content_complete: true }, issued_spans: [{ span_id: "sp_3333444455556666_S1", kind: "sentence", text }] }
          };
        }
        const initText = "User: Elena visited Art Cube pottery studio.";
        return {
          object_kind: "source_evidence",
          target: { kind: "source_evidence", root_kind: "source_record", root_id: "sha256:init-slot", source_version: "v1", content_digest: digest },
          content: { content: initText, span: { content_start: 0, content_end: initText.length, content_complete: true } }
        };
      })
    });

    expect(round2OpenCalls).toEqual([
      expect.objectContaining({ delivery_id: "del-r1-task", label: "R01", start_offset: 1024, byte_budget: 24_576 })
    ]);
    expect(call2Prompts).toHaveLength(2);
    expect(call2Prompts[1]).toContain("[Receipt gaps]");
    expect(nav.taskEvidence.observation_proposals).toHaveLength(2);
    expect((nav.finalRecall as { delivery_id?: string }).delivery_id).toBe("del-r2-final");
  });

  it("grounds explicit state holder and passes up to 64 distinct bindings without pre-truncating at 16", async () => {
    const built = await buildTaskEvidenceProposals({
      question: "What is the current battery charge of the blue sedan?",
      questionDate: "2023-06-20",
      objective: { kind: "latest", as_of_iso: "2023-06-20T00:00:00.000Z" },
      priorQueries: [],
      menu: [
        { ref: "C01", spanId: "sp_1111222233334444_S1", startByte: 0, endByte: 55, deliveryId: "del-1", label: "R01", text: "The blue sedan had battery charge 40% on June 5." },
        { ref: "C02", spanId: "sp_2222333344445555_S1", startByte: 0, endByte: 58, deliveryId: "del-1", label: "R02", text: "The red coupe had battery charge 90% on June 8." },
        { ref: "C03", spanId: "sp_3333444455556666_S1", startByte: 0, endByte: 56, deliveryId: "del-1", label: "R03", text: "The blue sedan charged to 85% on June 10." }
      ],
      dirMenu: [],
      chat: async () => JSON.stringify({
        observations: [
          { ref: "C01", holder: "Blue Sedan", state_key: "battery_charge", state_value: "40%", subject_match: "true", category_match: "true", realization_state: "realized_historical" },
          { ref: "C02", holder: "Red Coupe", state_key: "battery_charge", state_value: "90%", subject_match: "true", category_match: "true", realization_state: "realized_current", supersedes_ref: "C01" },
          { ref: "C03", holder: "Blue Sedan", state_key: "battery_charge", state_value: "85%", subject_match: "true", category_match: "true", realization_state: "realized_current", supersedes_ref: "C01" },
          { ref: "C03", bindings: Object.fromEntries(Array.from({ length: 18 }, (_, i) => [`k_${i}`, `v_${i}`])) }
        ]
      })
    });
    const props = built.request.observation_proposals ?? [];
    expect(props[0]?.bindings).toMatchObject({ holder: "blue-sedan", state_key: "battery-charge" });
    // Distinct holders (red-coupe vs blue-sedan) cannot supersede across holder domains; matching holder supersedes cleanly.
    expect(props[1]?.supersedes_observation_id).toBeUndefined();
    expect(props[2]?.supersedes_observation_id).toBe("prop-1");
    expect(Object.keys(props[3]?.bindings ?? {})).toHaveLength(18);
  });

  it("reserves space in mergeTopAnchorsWithMapHits for unquoted rank-10 receipt proof witnesses above 22,000 packed chars", async () => {
    const digest = `sha256:${"d".repeat(64)}`;
    const fillerBody = (idx: number) => `User: Routine filler entry #${idx} about daily chores and weather notes. ${"x".repeat(2_750)}`;
    const witnessText = "User: On May 4 I visited the Botanical Conservatory and sketched orchids.";
    const items = [
      ...Array.from({ length: 9 }, (_, i) => ({
        kind: "source_passage", rank: i + 1, label: `R${String(i + 1).padStart(2, "0")}`,
        source_time: { kind: "known", at: `2023-05-0${Math.min(9, i + 1)}T10:00:00.000Z` }, payload_available: true,
        target: { kind: "source_evidence", root_kind: "source_record", root_id: `r-fill-${i + 1}`, source_version: "v1", content_digest: digest },
        fragments: [{ start_byte: 0, end_byte: Buffer.byteLength(fillerBody(i + 1), "utf8"), text: fillerBody(i + 1), issued_spans: [{ span_id: `sp_${String(i + 1).repeat(16).slice(0, 16)}_S1`, kind: "sentence", text: fillerBody(i + 1).slice(0, 60) }] }]
      })),
      {
        kind: "source_passage", rank: 10, label: "R10",
        source_time: { kind: "known", at: "2023-05-04T15:00:00.000Z" }, payload_available: true,
        target: { kind: "source_evidence", root_kind: "source_record", root_id: "r-rank10-witness", source_version: "v1", content_digest: digest },
        fragments: [{ start_byte: 0, end_byte: Buffer.byteLength(witnessText, "utf8"), text: witnessText, issued_spans: [{ span_id: "sp_abababababababab_S1", kind: "sentence", text: witnessText }] }]
      }
    ];
    const proofStart = Buffer.byteLength("User: On May 4 I visited the ", "utf8");
    const proofEnd = Buffer.byteLength("User: On May 4 I visited the Botanical Conservatory", "utf8");
    const receipt = {
      schema_version: 1,
      workspace_id: "ws-nav-proof",
      scope_status: "open",
      semantic_status: "partial_with_bounds",
      recoverable_observation_ids: ["prop-1"],
      recoverable_edge_ids: [],
      operand_pins: [{ observation_id: "prop-1", spans: [{ workspace_id: "ws-nav-proof", root_id: "r-rank10-witness", source_version: "v1", content_digest: digest, start_byte: proofStart, end_byte: proofEnd }] }],
      edge_pins: [],
      observed_count_bounds: { min: 1, max: 1, bound_status: "exact_chromatic" },
      evidence_synthesis: {
        confirmed_component_count: 1,
        has_any_non_disqualified_evidence: true,
        confirmed_components: [{
          component_id: "c1", canonical_key: "botanical-conservatory", qualification: "true", observation_ids: ["prop-1"],
          representative_quote: "Botanical Conservatory", speaker: "user", state_values: [], numeric_value: null, bindings: {}, measure: null,
          effective_iso: null, recorded_at: null, resolved_interval: null, superseded: false
        }]
      }
    };
    const nav = await runPublicQaNavigation({
      question: "Where did I sketch orchids?",
      questionDate: "2023-05-20T00:00:00.000Z",
      workspaceId: "ws-nav-proof",
      chat: vi.fn(async (_sys, user) => {
        if (user.includes("Directory lines:")) return JSON.stringify({ bridge_queries: [], directory_labels: [], objective_kind: "open_qa" });
        if (user.includes("Candidate spans:")) return JSON.stringify({ observations: [{ ref: "C01", actor: "User", entity_slug: "Botanical Conservatory", subject_match: "true", category_match: "true", realization_state: "realized_current" }] });
        // Map LLM deliberately quotes ONLY B1 (ignoring rank-10 witness)!
        return JSON.stringify({ hits: [{ handle: "B1", quote: "Routine filler entry #1" }] });
      }),
      runRecall: vi.fn(async (args) => args.task_evidence !== undefined
        ? { response_view: "passage", delivery_id: "del-task", items, task_delivery_receipt: receipt }
        : { response_view: "passage", delivery_id: "del-init", items }),
      runOpenPointer: vi.fn(async () => ({ object_kind: "source_evidence", target: { root_id: "r-fill-1", source_version: "v1", content_digest: digest }, content: { content: fillerBody(1), span: { content_start: 0, content_end: fillerBody(1).length, content_complete: true } } }))
    });
    expect(nav.mapInvoked).toBe(true);
    expect(nav.distilledPassages.some((p) => p.objectId === "r-rank10-witness")).toBe(true);
    const { selectReaderCalculationDisclosure } = await import("../../../runs/qa/qa-answer-context.js");
    const readerCtx = buildQaAnswerContextReceipt(nav.distilledPassages, {
      calculation: selectReaderCalculationDisclosure(nav.finalRecall)
    });
    expect(readerCtx.calculationDisclosed).toBe(true);
    expect(readerCtx.context).toContain("[Public calculation]");
    expect(readerCtx.context).toContain("Botanical Conservatory");

    // Also verify mergeTopAnchorsWithMapHits directly when the unquoted witness is at index 9 (rank 10) in >25k allPacked.
    const packedRank10 = [
      ...Array.from({ length: 9 }, (_, i) => ({
        objectId: `f-${i + 1}`, content: fillerBody(i + 1), sourceRank: i + 1,
        sourceSegments: [{ workspace_id: "ws-nav-proof", root_id: `f-${i + 1}`, source_version: "v1", content_digest: digest, char_start: 0, char_end: fillerBody(i + 1).length, start_byte: 0, end_byte: Buffer.byteLength(fillerBody(i + 1), "utf8") }]
      })),
      {
        objectId: "r-rank10-witness", content: witnessText, sourceRank: 10,
        sourceSegments: [{ workspace_id: "ws-nav-proof", root_id: "r-rank10-witness", source_version: "v1", content_digest: digest, char_start: 0, char_end: witnessText.length, start_byte: 0, end_byte: Buffer.byteLength(witnessText, "utf8") }]
      }
    ];
    const proofPins = receipt.operand_pins[0]!.spans;
    const mergedRank10 = mergeTopAnchorsWithMapHits(packedRank10.slice(0, 8), packedRank10, [{ objectId: "f-1", quote: "Routine filler entry #1", candidate: packedRank10[0]! }], { recoverableProofPins: proofPins, workspaceId: "ws-nav-proof" });
    const compactedRank10 = compactPostMapDistilledPassages(mergedRank10, new Map(packedRank10.map((p) => [p.objectId, p.objectId === "r-rank10-witness" ? 0 as const : 2 as const])), [], 22_000, { recoverableProofPins: proofPins, workspaceId: "ws-nav-proof" });
    expect(compactedRank10.some((p) => p.objectId === "r-rank10-witness")).toBe(true);
    expect(buildQaAnswerContextReceipt(compactedRank10, { calculation: selectReaderCalculationDisclosure(nav.finalRecall) }).calculationDisclosed).toBe(true);
  });

  it("handles Round-2 per-action recoverable errors (VALIDATION/RESOURCE_EXHAUSTED) while rejecting on AbortError or transport errors", async () => {
    const digest = `sha256:${"c".repeat(64)}`;
    const makeRound1Receipt = () => ({
      delivery_id: "del-r1-task",
      semantic_status: "partial_with_bounds",
      scope_status: "open",
      unopened_directory_labels: [],
      dropped_or_stale_observation_ids: [],
      unresolved_residuals: [],
      next_actions: [
        { gap_id: "g-1", action_key: "a-1", task_revision: "t1", cited_observation_ids: ["prop-1"], disagreement: ["a", "b"], missing_distinction: "missing_bridge", legal_action: { kind: "bridge_recall", bridge_tokens: ["pottery"], query_hint: "pottery studio" }, evidence_weight: 0 },
        { gap_id: "g-2", action_key: "a-2", task_revision: "t1", cited_observation_ids: ["prop-1"], disagreement: ["a", "b"], missing_distinction: "missing_bridge", legal_action: { kind: "bridge_recall", bridge_tokens: ["kiln"], query_hint: "kiln schedule" }, evidence_weight: 0 }
      ]
    });
    const runNavWithRound2Fault = (faultMode: "partial_bridge" | "all_bridges" | "abort" | "transport_ptr") => runPublicQaNavigation({
      question: "Which pottery kiln fires on Fridays?",
      questionDate: "2023-06-20T00:00:00.000Z",
      chat: vi.fn(async (_sys, user) => {
        if (user.includes("Directory lines:")) return JSON.stringify({ bridge_queries: [], directory_labels: [], objective_kind: "open_qa" });
        if (user.includes("Candidate spans:")) {
          return JSON.stringify({
            observations: [{ ref: "C01", actor: "Elena", entity_slug: user.includes("[Receipt gaps]") ? "Kiln Schedule" : "Pottery Studio", subject_match: "true", category_match: "true", realization_state: "realized_current" }]
          });
        }
        return JSON.stringify({ hits: [] });
      }),
      runRecall: vi.fn(async (args) => {
        const te = args.task_evidence as { observation_proposals?: unknown[] } | undefined;
        if (te !== undefined) {
          if ((te.observation_proposals?.length ?? 0) === 1) {
            const receipt = makeRound1Receipt();
            if (faultMode === "transport_ptr") {
              (receipt.next_actions as unknown[]).push({ gap_id: "g-3", action_key: "a-3", task_revision: "t1", cited_observation_ids: ["prop-1"], disagreement: ["a", "b"], missing_distinction: "unread_span", legal_action: { kind: "open_directory_entry", label: "R09", matched_tokens: ["kiln"], target: { kind: "delivery_slot", workspace_id: "ws", delivery_id: "del-r1-task", label: "R09" } }, evidence_weight: 0 });
            }
            return { response_view: "passage", delivery_id: "del-r1-task", items: [], task_delivery_receipt: receipt };
          }
          return { response_view: "passage", delivery_id: "del-r2-final", items: [], task_delivery_receipt: { semantic_status: "certified_complete", scope_status: "exhausted_under_contract" } };
        }
        if (args.query === "pottery") {
          if (faultMode === "abort") throw Object.assign(new Error("aborted"), { name: "AbortError" });
          if (faultMode === "partial_bridge" || faultMode === "all_bridges") throw new AlayaError("VALIDATION", "oversized issued spans");
        }
        if (args.query === "kiln") {
          if (faultMode === "all_bridges") throw new AlayaError("RESOURCE_EXHAUSTED", "rate limit");
          const kilnText = "User: Kiln schedule is Friday nights.";
          return {
            response_view: "passage", delivery_id: "del-bridge-kiln",
            items: [{ kind: "source_passage", rank: 1, label: "R02", payload_available: true, target: { kind: "source_evidence", root_kind: "source_record", root_id: "r-kiln", source_version: "v1", content_digest: digest }, fragments: [{ start_byte: 0, end_byte: kilnText.length, text: kilnText, issued_spans: [{ span_id: "sp_4444555566667777_S1", kind: "sentence", text: kilnText }] }] }]
          };
        }
        const initText = "User: Elena visited Pottery Studio.";
        return {
          response_view: "passage", delivery_id: "del-init",
          items: [{ kind: "source_passage", rank: 1, label: "R01", payload_available: true, target: { kind: "source_evidence", root_kind: "source_record", root_id: "r-init", source_version: "v1", content_digest: digest }, fragments: [{ start_byte: 0, end_byte: initText.length, text: initText, issued_spans: [{ span_id: "sp_1111222233334444_S1", kind: "sentence", text: initText }] }] }]
        };
      }),
      runOpenPointer: vi.fn(async (args) => {
        if (faultMode === "transport_ptr" && args.label === "R09") throw new Error("ECONNRESET");
        const initText = "User: Elena visited Pottery Studio.";
        return { object_kind: "source_evidence", target: { root_id: "r-init", source_version: "v1", content_digest: digest }, content: { content: initText, span: { content_start: 0, content_end: initText.length, content_complete: true } } };
      })
    });

    const partial = await runNavWithRound2Fault("partial_bridge");
    expect((partial.finalRecall as { delivery_id?: string }).delivery_id).toBe("del-r2-final");
    expect(partial.stats.retained_first_round).toBeUndefined();
    expect(partial.stats.proposalRecovery).not.toBe("retained_first_round");
    expect(partial.stats.round2PartialRecoveryCode).toBe("VALIDATION");

    const allFailed = await runNavWithRound2Fault("all_bridges");
    expect((allFailed.finalRecall as { delivery_id?: string }).delivery_id).toBe("del-r1-task");
    expect(allFailed.stats.retained_first_round).toBe(true);
    expect(allFailed.stats.proposalRecovery).toBe("retained_first_round");

    await expect(runNavWithRound2Fault("abort")).rejects.toThrow("aborted");
    await expect(runNavWithRound2Fault("transport_ptr")).rejects.toThrow("ECONNRESET");
  });
});
