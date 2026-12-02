import { describe, expect, it, vi } from "vitest";
import {
  acquirePublicQaPassages,
  collectShortTurnExpansions,
  collectZeroPrefixCoveredRootIds,
  planAdjacentFrontierContinuations,
  planDeterministicOpenPointers
} from "../../../runs/qa/qa-public-acquisition.js";

describe("qa-public-acquisition", () => {
  it("plans bounded deterministic open_pointer calls for incomplete passages, matching directory rows, and short turns", async () => {
    const initialRecall = {
      response_view: "passage",
      passage_version: 1,
      passage_kind: "page",
      delivery_id: "del-passage-1",
      total_count: 3,
      items: [
        {
          kind: "source_passage",
          rank: 1,
          label: "R01",
          payload_available: true,
          fragments: [{ start_byte: 0, end_byte: 620, text: "x".repeat(620) }],
          open_at: 4800,
          coverage: {
            covered_intervals: [{ start_byte: 0, end_byte: 620 }],
            retained_extent: "body",
            more_before: false,
            more_after: true,
            next_offset: 620,
            original_fidelity: "original_body"
          }
        },
        {
          kind: "source_passage",
          rank: 2,
          label: "R02",
          payload_available: true,
          fragments: [{ start_byte: 0, end_byte: 42, text: "User: Did you confirm the Berlin venue?" }],
          coverage: {
            covered_intervals: [{ start_byte: 0, end_byte: 42 }],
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
          label: "R09",
          date: "2026-09-12",
          line: "Confirmed Berlin conference venue booking for October.",
          producer: "source-statements-v1",
          in_pool: false
        },
        {
          kind: "directory_statement",
          label: "R02",
          date: "2026-09-10",
          line: "Berlin venue question already in pool.",
          producer: "source-statements-v1",
          in_pool: true
        }
      ]
    };

    const planned = planDeterministicOpenPointers(initialRecall, "Which Berlin venue was booked?");
    expect(planned).toEqual([
      {
        kind: "continue_incomplete",
        args: { delivery_id: "del-passage-1", label: "R01", start_offset: 4800, byte_budget: 24_576, adjacent_turns: 2 }
      },
      {
        kind: "open_directory",
        args: { delivery_id: "del-passage-1", label: "R09", byte_budget: 24_576, adjacent_turns: 2 }
      },
      {
        kind: "expand_short_turn",
        args: { delivery_id: "del-passage-1", label: "R02", byte_budget: 24_576, adjacent_turns: 2 }
      }
    ]);

    const runOpenPointer = vi.fn(async (args: Record<string, unknown>) => ({
      response_view: "passage",
      passage_version: 1,
      passage_kind: "read",
      delivery_id: args.delivery_id,
      label: args.label,
      item: {
        kind: "source_passage",
        label: args.label,
        payload_available: true,
        fragments: [{ start_byte: 0, end_byte: 18, text: "Opened turn slice." }],
        coverage: {
          covered_intervals: [{ start_byte: 0, end_byte: 18 }],
          retained_extent: "body",
          more_before: false,
          more_after: false,
          next_offset: null,
          original_fidelity: "original_body"
        }
      }
    }));

    const acquired = await acquirePublicQaPassages({
      question: "Which Berlin venue was booked?",
      initialRecall,
      runOpenPointer
    });
    expect(runOpenPointer).toHaveBeenCalledTimes(3);
    expect(acquired.pointerResponses).toHaveLength(3);
    expect(acquired.stats).toEqual({
      openPointerAttempts: 3,
      openPointerCalls: 3,
      openPointerFailures: 0,
      incompleteContinuations: 1,
      directoryOpens: 1,
      shortTurnExpansions: 1
    });

    const flakyAcquired = await acquirePublicQaPassages({
      question: "Which Berlin venue was booked?",
      initialRecall,
      runOpenPointer: async (args) => {
        if (args.label === "R09") throw new Error("transient pointer failure");
        return await runOpenPointer(args);
      }
    });
    expect(flakyAcquired.stats).toEqual({
      openPointerAttempts: 3,
      openPointerCalls: 2,
      openPointerFailures: 1,
      incompleteContinuations: 1,
      directoryOpens: 0,
      shortTurnExpansions: 1
    });
  });

  it("rewinds sub-threshold open_at to byte 0 when requested, matches language-neutral tokens without English stemming, and allows preferred in-pool neighbor opens", () => {
    const recall = {
      response_view: "passage",
      delivery_id: "del-hybrid-2",
      items: [
        {
          kind: "source_passage",
          label: "R01",
          payload_available: true,
          fragments: [{ start_byte: 0, end_byte: 620, text: "x".repeat(620) }],
          open_at: 2_200,
          coverage: { more_after: true, next_offset: 620 }
        },
        {
          kind: "source_passage",
          label: "R06",
          payload_available: true,
          fragments: [{ start_byte: 0, end_byte: 900, text: "y".repeat(900) }],
          coverage: { more_after: false, next_offset: null }
        }
      ],
      directory: [
        {
          kind: "directory_statement",
          label: "R17",
          line: "I returned from a solo camping trip to Yosemite today.",
          in_pool: false
        },
        {
          kind: "directory_statement",
          label: "R18",
          line: "Booked flights for next month.",
          in_pool: false
        }
      ]
    };

    // "flight" does not stem-match "flights" when scoring is strictly language-neutral
    const noStemPlanned = planDeterministicOpenPointers(
      recall,
      "What is the order of the three trips and flight I took?",
      8,
      ["R06"],
      18_432
    );
    expect(noStemPlanned.map((p) => p.args.label)).toEqual(["R01", "R06"]);

    const planned = planDeterministicOpenPointers(
      recall,
      "What is the order of the three trip entries to Yosemite I took?",
      8,
      ["R06"],
      18_432
    );
    expect(planned).toEqual([
      {
        kind: "continue_incomplete",
        args: { delivery_id: "del-hybrid-2", label: "R01", start_offset: 0, byte_budget: 24_576, adjacent_turns: 2 }
      },
      {
        kind: "open_directory",
        args: { delivery_id: "del-hybrid-2", label: "R06", byte_budget: 24_576, adjacent_turns: 2 }
      },
      {
        kind: "open_directory",
        args: { delivery_id: "del-hybrid-2", label: "R17", byte_budget: 24_576, adjacent_turns: 2 }
      }
    ]);
  });

  it("opens mid-turn passage fragments at byte 0 and records opened slot keys", async () => {
    const recall = {
      response_view: "passage",
      delivery_id: "del-mid",
      items: [
        {
          kind: "source_passage",
          label: "R04",
          payload_available: true,
          fragments: [{ start_byte: 180, end_byte: 420, text: "continued turn body without the opening speaker header" }],
          coverage: { more_after: false, next_offset: null }
        }
      ]
    };
    const planned = planDeterministicOpenPointers(recall, "Who spoke first in this turn?", 8, [], 18_432);
    expect(planned).toEqual([
      {
        kind: "continue_incomplete",
        args: { delivery_id: "del-mid", label: "R04", start_offset: 0, byte_budget: 24_576, adjacent_turns: 2 }
      }
    ]);

    const acquired = await acquirePublicQaPassages({
      question: "Who spoke first in this turn?",
      initialRecall: recall,
      preferZeroStartUnderBytes: 18_432,
      runOpenPointer: async () => ({
        object_kind: "source_evidence",
        target: {
          kind: "source_evidence",
          root_kind: "source_record",
          root_id: "sha256:opened-root",
          source_version: "v1",
          content_digest: `sha256:${"c".repeat(64)}`
        },
        content: {
          content: "User: Speaker: full turn recovered from byte 0.",
          span: { content_start: 0, content_end: 48, content_complete: true }
        }
      })
    });
    expect([...acquired.openedSlotKeys]).toEqual(["del-mid:R04"]);
    expect(acquired.openedSlotCoverage.get("del-mid:R04")).toEqual({
      completeFromZero: true,
      intervals: [{ start: 0, end: 48 }]
    });
    expect(acquired.openedSlotRootIds.get("del-mid:R04")).toBe("sha256:opened-root");

    const emptyOpened = await acquirePublicQaPassages({
      question: "Who spoke first in this turn?",
      initialRecall: recall,
      preferZeroStartUnderBytes: 18_432,
      runOpenPointer: async () => ({
        object_kind: "source_evidence",
        target: {
          kind: "source_evidence",
          root_kind: "source_record",
          root_id: "sha256:opened-root",
          source_version: "v1",
          content_digest: `sha256:${"c".repeat(64)}`
        },
        content: { content: "[source payload omitted]", span: { content_start: 0, content_end: 0, content_complete: false } }
      })
    });
    expect([...emptyOpened.openedSlotKeys]).toEqual([]);
    expect(emptyOpened.openedSlotCoverage.get("del-mid:R04")).toBeUndefined();
    expect(emptyOpened.openedSlotRootIds.get("del-mid:R04")).toBe("sha256:opened-root");
  });

  it("seeks byte 0 when coverage next_offset is 0 even if the first fragment starts above 18432", () => {
    const recall = {
      response_view: "passage",
      delivery_id: "del-prefix",
      items: [
        {
          kind: "source_passage",
          label: "R04",
          payload_available: true,
          fragments: [{ start_byte: 25_000, end_byte: 25_120, text: "x".repeat(120) }],
          coverage: { more_after: false, next_offset: 0 }
        }
      ]
    };
    const planned = planDeterministicOpenPointers(recall, "Who spoke first in this turn?", 8, [], 18_432);
    expect(planned).toEqual([
      {
        kind: "continue_incomplete",
        args: { delivery_id: "del-prefix", label: "R04", start_offset: 0, byte_budget: 24_576, adjacent_turns: 2 }
      }
    ]);
    const missingPrefixOnly = {
      ...recall,
      items: [{ ...recall.items[0], coverage: { more_after: false, next_offset: null } }]
    };
    expect(planDeterministicOpenPointers(missingPrefixOnly, "Who spoke first in this turn?", 8, [], 18_432)[0]?.args.start_offset).toBe(0);
    expect(planDeterministicOpenPointers(missingPrefixOnly, "Who spoke first in this turn?")[0]?.args.start_offset).toBe(0);
  });

  it("records partial byte-zero open coverage without marking the slot completeFromZero", async () => {
    const acquired = await acquirePublicQaPassages({
      question: "Who spoke first in this turn?",
      initialRecall: {
        response_view: "passage",
        delivery_id: "del",
        items: [{
          kind: "source_passage",
          label: "R04",
          payload_available: true,
          fragments: [{ start_byte: 180, end_byte: 420, text: "c".repeat(240) }],
          coverage: { more_after: false, next_offset: 0 }
        }]
      },
      preferZeroStartUnderBytes: 18_432,
      runOpenPointer: async () => ({
        object_kind: "source_evidence",
        target: {
          kind: "source_evidence",
          root_kind: "source_record",
          root_id: "sha256:opened-root",
          source_version: "v1",
          content_digest: `sha256:${"c".repeat(64)}`
        },
        content: {
          content: "opened prefix body",
          span: { content_start: 0, content_end: 24_576, content_complete: false }
        }
      })
    });
    expect([...acquired.openedSlotKeys]).toEqual([]);
    expect(acquired.openedSlotCoverage.get("del:R04")).toEqual({
      completeFromZero: false,
      intervals: [{ start: 0, end: 24_576 }]
    });
  });

  it("plans byte-0 prefix recovery alongside open_at >= 24576 continuation and merges both intervals in openedSlotCoverage", async () => {
    const recall = {
      response_view: "passage",
      delivery_id: "del-both",
      items: [
        {
          kind: "source_passage",
          label: "R04",
          payload_available: true,
          fragments: [{ start_byte: 25_000, end_byte: 25_120, text: "x".repeat(120) }],
          open_at: 30_000,
          coverage: { more_after: false, next_offset: 0 }
        }
      ]
    };
    const planned = planDeterministicOpenPointers(recall, "What happened across the whole turn?", 8, [], 18_432);
    expect(planned).toEqual([
      {
        kind: "continue_incomplete",
        args: { delivery_id: "del-both", label: "R04", start_offset: 0, byte_budget: 24_576, adjacent_turns: 2 }
      },
      {
        kind: "continue_incomplete",
        args: { delivery_id: "del-both", label: "R04", start_offset: 30_000, byte_budget: 24_576, adjacent_turns: 2 }
      }
    ]);

    const acquired = await acquirePublicQaPassages({
      question: "What happened across the whole turn?",
      initialRecall: recall,
      preferZeroStartUnderBytes: 18_432,
      runOpenPointer: async (args) => {
        const start = Number(args.start_offset);
        return {
          object_kind: "source_evidence",
          target: {
            kind: "source_evidence",
            root_kind: "source_record",
            root_id: "sha256:opened-both",
            source_version: "v1",
            content_digest: `sha256:${"d".repeat(64)}`
          },
          content: {
            content: start === 0 ? "prefix body" : "tail body",
            span: {
              content_start: start,
              content_end: start === 0 ? 24_576 : 36_000,
              content_complete: false
            }
          }
        };
      }
    });
    expect(acquired.stats.incompleteContinuations).toBe(2);
    expect(acquired.stats.shortTurnExpansions).toBe(0);
    expect(acquired.openedSlotCoverage.get("del-both:R04")).toEqual({
      completeFromZero: false,
      intervals: [
        { start: 0, end: 24_576 },
        { start: 30_000, end: 36_000 }
      ]
    });
  });

  it("plans bounded 2-hop radius-2 frontier continuations for short turns while skipping long or already-opened roots", () => {
    const digestA = `sha256:${"a".repeat(64)}`;
    const digestB = `sha256:${"b".repeat(64)}`;
    const digestC = `sha256:${"c".repeat(64)}`;
    const openedRootIds = new Set<string>(["root-already-open"]);
    const responses = [
      {
        target: { root_kind: "source_record", root_id: "root-short", source_version: "v1", content_digest: digestA },
        content: { content: "Short opening turn." },
        adjacent_context: [
          {
            step: 1,
            target: { workspace_id: "ws-1", root_kind: "source_record", root_id: "root-step1", source_version: "v1", content_digest: digestA },
            content: "Step 1 neighbor ignored."
          },
          {
            step: 2,
            target: { workspace_id: "ws-1", root_kind: "source_record", root_id: "root-already-open", source_version: "v1", content_digest: digestA },
            content: "Already opened step 2."
          },
          {
            step: 2,
            target: { workspace_id: "ws-1", root_kind: "source_record", root_id: "root-frontier-long", source_version: "v1", content_digest: digestB },
            content: "l".repeat(900)
          },
          {
            step: 2,
            target: { workspace_id: "ws-1", root_kind: "source_record", root_id: "root-frontier-1", source_version: "v1", content_digest: digestB, evidence_object_id: null },
            content: "Short step-2 frontier reply."
          },
          {
            step: 2,
            target: { workspace_id: "ws-1", root_kind: "source_record", root_id: "root-frontier-2", source_version: "v1", content_digest: digestC, evidence_object_id: "ev-2" },
            content: "Another short step-2 reply."
          }
        ]
      },
      {
        target: { root_kind: "source_record", root_id: "root-primary-long", source_version: "v1", content_digest: digestA },
        content: { content: "p".repeat(900) },
        adjacent_context: [
          {
            step: 2,
            target: { workspace_id: "ws-1", root_kind: "source_record", root_id: "root-ignored-from-long", source_version: "v1", content_digest: digestC },
            content: "Ignored because primary turn >= 900 bytes."
          }
        ]
      }
    ];

    const planned = planAdjacentFrontierContinuations(responses, openedRootIds, 4);
    expect(planned).toEqual([
      {
        source_target: {
          root_kind: "source_record",
          root_id: "root-frontier-1",
          source_version: "v1",
          content_digest: digestB
        },
        byte_budget: 24_576,
        adjacent_turns: 2
      },
      {
        source_target: {
          root_kind: "source_record",
          root_id: "root-frontier-2",
          source_version: "v1",
          content_digest: digestC,
          evidence_object_id: "ev-2"
        },
        byte_budget: 24_576,
        adjacent_turns: 2
      }
    ]);
    expect(openedRootIds.has("root-frontier-1")).toBe(true);
    expect(openedRootIds.has("root-frontier-2")).toBe(true);
    expect(openedRootIds.has("root-ignored-from-long")).toBe(false);
  });

  it("collectZeroPrefixCoveredRootIds marks byte-0 covered roots and keeps offset > 0 or omitted roots uncovered", () => {
    const covered = collectZeroPrefixCoveredRootIds(
      [
        {
          target: { root_id: "root-offset-only" },
          content: { content: "tail", span: { content_start: 24_576, content_end: 30_000, content_complete: false } }
        },
        {
          target: { root_id: "root-zero-prefix" },
          content: { content: "head", span: { content_start: 0, content_end: 200, content_complete: false } }
        },
        {
          response_view: "passage",
          item: {
            target: { root_id: "root-frag-offset" },
            payload_available: true,
            fragments: [{ start_byte: 24_576, end_byte: 24_620, text: "mid" }]
          }
        },
        {
          target: { root_id: "root-omitted" },
          content: { content: "[source payload omitted]", span: { content_start: 0, content_end: 0, content_complete: false } }
        }
      ],
      new Map([
        ["del:R1", "root-slot-offset"],
        ["del:R2", "root-slot-zero"]
      ]),
      new Map([
        ["del:R1", { completeFromZero: false, intervals: [{ start: 24_576, end: 25_000 }] }],
        ["del:R2", { completeFromZero: false, intervals: [{ start: 0, end: 500 }] }]
      ])
    );
    expect(covered.has("root-offset-only")).toBe(false);
    expect(covered.has("root-frag-offset")).toBe(false);
    expect(covered.has("root-omitted")).toBe(false);
    expect(covered.has("root-slot-offset")).toBe(false);
    expect(covered.has("root-zero-prefix")).toBe(true);
    expect(covered.has("root-slot-zero")).toBe(true);
  });

  it("prioritizes expand_short_turn anchors first and walks step-2 next_round_in_session breadth-first before prev_round_in_session", async () => {
    const digest = `sha256:${"e".repeat(64)}`;
    const recall = {
      response_view: "passage",
      delivery_id: "del-prio",
      items: [
        {
          kind: "source_passage",
          label: "R01",
          payload_available: true,
          fragments: [{ start_byte: 0, end_byte: 24, text: "User: R01 short prompt." }],
          coverage: { more_after: false, next_offset: null }
        },
        {
          kind: "source_passage",
          label: "R02",
          payload_available: true,
          fragments: [{ start_byte: 0, end_byte: 24, text: "User: R02 short prompt." }],
          coverage: { more_after: false, next_offset: null }
        }
      ],
      directory: [
        {
          kind: "directory_statement",
          label: "R25",
          line: "R25 directory match about prompt.",
          in_pool: false
        }
      ]
    };
    const acquired = await acquirePublicQaPassages({
      question: "What happened after the prompt?",
      initialRecall: recall,
      preferredDirectoryLabels: ["R25"],
      runOpenPointer: async (args) => {
        const label = String(args.label);
        if (label === "R25") {
          return {
            target: { root_kind: "source_record", root_id: "root-r25", source_version: "v1", content_digest: digest },
            content: { content: "Short R25 directory turn.", span: { content_start: 0, content_end: 25, content_complete: true } },
            adjacent_context: [
              { relation: "prev_round_in_session", step: 2, target: { root_kind: "source_record", root_id: "root-r25-prev", source_version: "v1", content_digest: digest }, content: "R25 prev2." },
              { relation: "next_round_in_session", step: 2, target: { root_kind: "source_record", root_id: "root-r25-next", source_version: "v1", content_digest: digest }, content: "R25 next2." }
            ]
          };
        }
        return {
          target: { root_kind: "source_record", root_id: `root-${label.toLowerCase()}`, source_version: "v1", content_digest: digest },
          content: { content: `Short ${label} turn.`, span: { content_start: 0, content_end: 15, content_complete: true } },
          adjacent_context: [
            { relation: "prev_round_in_session", step: 2, target: { root_kind: "source_record", root_id: `root-${label.toLowerCase()}-prev2`, source_version: "v1", content_digest: digest }, content: `${label} prev2.` },
            { relation: "next_round_in_session", step: 2, target: { root_kind: "source_record", root_id: `root-${label.toLowerCase()}-next2`, source_version: "v1", content_digest: digest }, content: `${label} next2.` }
          ]
        };
      }
    });
    // pointerResponses[0] is R25 directory open; [1], [2] are shortTurn expansions R01, R02
    expect(acquired.shortTurnResponseIndices).toEqual([1, 2]);
    const frontier = planAdjacentFrontierContinuations(
      acquired.pointerResponses,
      new Set(["root-r25", "root-r01", "root-r02"]),
      2,
      acquired.shortTurnResponseIndices
    );
    expect(frontier.map((c) => (c.source_target as { root_id: string }).root_id)).toEqual([
      "root-r01-next2",
      "root-r02-next2"
    ]);

    // When maxCalls = 6 (> 4), reserves up to 2 slots for prev_round_in_session so session openers are reachable alongside next hops
    const extraResponses = Array.from({ length: 5 }, (_, i) => ({
      target: { root_kind: "source_record", root_id: `root-e${i}`, source_version: "v1", content_digest: digest },
      content: { content: `Short E${i} turn.`, span: { content_start: 0, content_end: 15, content_complete: true } },
      adjacent_context: [
        { relation: "next_round_in_session", step: 2, target: { root_kind: "source_record", root_id: `root-e${i}-next2`, source_version: "v1", content_digest: digest }, content: `E${i} next2.` },
        ...(i === 0 ? [{ relation: "prev_round_in_session", step: 2, target: { root_kind: "source_record", root_id: "root-e0-prev2", source_version: "v1", content_digest: digest }, content: "E0 prev2." }] : [])
      ]
    }));
    const biFrontier = planAdjacentFrontierContinuations(extraResponses, new Set(), 6);
    expect(biFrontier.map((c) => (c.source_target as { root_id: string }).root_id)).toEqual([
      "root-e0-next2",
      "root-e1-next2",
      "root-e2-next2",
      "root-e3-next2",
      "root-e0-prev2",
      "root-e4-next2"
    ]);
  });

  it("plans shortTurnFirst with bounded maxDirectoryOpens expanding R01 first alongside 1 directory open", async () => {
    const recall = {
      delivery_id: "del-stf-1",
      results: [
        {
          label: "R01",
          rank: 1,
          source_time: { kind: "known", at: "2023-05-10T10:00:00.000Z" },
          content_preview: "User: Quick note about the Tuesday pottery kiln schedule.",
          target: {
            kind: "source_evidence",
            root_kind: "dialogue_turn",
            root_id: "root-stf-r01",
            source_version: "v1",
            content_digest: `sha256:${"c".repeat(64)}`,
            span: { content_start: 0, content_end: 56, content_complete: true }
          },
          payload_available: true
        },
        {
          label: "R02",
          rank: 2,
          source_time: { kind: "known", at: "2023-05-11T10:00:00.000Z" },
          content_preview: "User: Another short pottery glaze remark.",
          target: {
            kind: "source_evidence",
            root_kind: "dialogue_turn",
            root_id: "root-stf-r02",
            source_version: "v1",
            content_digest: `sha256:${"d".repeat(64)}`,
            span: { content_start: 0, content_end: 41, content_complete: true }
          },
          payload_available: true
        }
      ],
      directory: [
        { label: "R10", in_pool: false, line: "Tuesday pottery kiln schedule and glaze log." },
        { label: "R11", in_pool: false, line: "Tuesday pottery glaze temperature notes." },
        { label: "R12", in_pool: false, line: "Kiln schedule follow-up note." }
      ]
    };

    const planned = planDeterministicOpenPointers(recall, "What is the Tuesday pottery kiln schedule?", 2, [], 0, {
      maxDirectoryOpens: 1,
      shortTurnFirst: true
    });
    expect(planned).toHaveLength(2);
    expect(planned[0]!.kind).toBe("expand_short_turn");
    expect(planned[0]!.args).toMatchObject({ delivery_id: "del-stf-1", label: "R01", adjacent_turns: 2 });
    expect(planned[1]!.kind).toBe("open_directory");
    expect(planned[1]!.args).toMatchObject({ delivery_id: "del-stf-1", label: "R10", adjacent_turns: 2 });

    const openedCalls: Record<string, unknown>[] = [];
    const acq = await acquirePublicQaPassages({
      question: "What is the Tuesday pottery kiln schedule?",
      initialRecall: recall,
      maxOpenPointerCalls: 2,
      maxDirectoryOpens: 1,
      shortTurnFirst: true,
      runOpenPointer: async (args) => {
        openedCalls.push(args);
        return { content: { content: `Opened ${String(args.label)}` }, adjacent_context: [] };
      }
    });
    expect(openedCalls).toHaveLength(2);
    expect(acq.stats.shortTurnExpansions).toBe(1);
    expect(acq.stats.directoryOpens).toBe(1);
    expect(acq.shortTurnResponseIndices).toEqual([0]);
  });

  it("prioritizes deictic short turns within MAX_SHORT_TURN_ADJACENT and reserves one prev_round_in_session slot for maxCalls 3..5", () => {
    const shortRow = (label: string, text: string) => ({
      label, payload_available: true, fragments: [{ start_byte: 0, end_byte: text.length, text }]
    });
    const used = new Set<string>();
    const planned = collectShortTurnExpansions([
      ...["R01", "R02", "R03", "R04", "R05"].map((label, i) => shortRow(label, `User: ordinary short note ${i}.`)),
      shortRow("R06", "User: wanting to play this one tonight.")
    ], "del-deictic", used);
    expect(planned.map((step) => step.args.label)).toEqual(["R06", "R01", "R02", "R03", "R04"]);
    expect(planned).toHaveLength(5);
    expect(used.has("R06")).toBe(true);
    expect(used.has("R05")).toBe(false);

    const digest = `sha256:${"e".repeat(64)}`;
    const extraResponses = Array.from({ length: 5 }, (_, i) => ({
      target: { root_kind: "source_record", root_id: `root-e${i}`, source_version: "v1", content_digest: digest },
      content: { content: `Short E${i} turn.`, span: { content_start: 0, content_end: 15, content_complete: true } },
      adjacent_context: [
        { relation: "next_round_in_session", step: 2, target: { root_kind: "source_record", root_id: `root-e${i}-next2`, source_version: "v1", content_digest: digest }, content: `E${i} next2.` },
        ...(i === 0 ? [{ relation: "prev_round_in_session", step: 2, target: { root_kind: "source_record", root_id: "root-e0-prev2", source_version: "v1", content_digest: digest }, content: "E0 prev2." }] : [])
      ]
    }));
    const ids = (maxCalls: number) => planAdjacentFrontierContinuations(extraResponses, new Set(), maxCalls)
      .map((c) => (c.source_target as { root_id: string }).root_id);
    expect(ids(3)).toEqual(["root-e0-next2", "root-e1-next2", "root-e2-next2"]);
    expect(ids(4)).toEqual(["root-e0-next2", "root-e1-next2", "root-e2-next2", "root-e3-next2"]);
    expect(ids(5)).toEqual(["root-e0-next2", "root-e1-next2", "root-e2-next2", "root-e3-next2", "root-e0-prev2"]);
  });
});
