import { describe, expect, it } from "vitest";
import {
  GapLegalActionSchema,
  encodeSourceDisclosure,
  type RecallMemberIndexLine,
  type SoulMemorySearchResponseWire,
  type TaskContract
} from "@do-soul/alaya-protocol";
import {
  findUnopenedMatchingDirectoryClues,
  planTaskObservations,
  reduceTaskEvidence
} from "../../../index.js";
import { verifyDecodedDeliveryWithPlan } from "../../../recall/observation/delivery-receipt-verifier.js";
import { contractFor, makeExp } from "./task-selector-fixtures.js";

describe("bridge-hint and temporal-window directory clue discovery", () => {
  it("discovers unread directory entries via bridge hints while withholding unmatched local reads", () => {
    const fillers = Array.from({ length: 8 }, (_, i) =>
      makeExp(`r-fill-${i}`, `Routine daily check-in number ${i}`, "del-dir", `F${i}`)
    );
    const contract: TaskContract = {
      ...contractFor({ kind: "open_qa" }),
      query_tokens: ["relationship", "advice"]
    };
    const directoryEntries = [
      { label: "D-unrelated", delivery_id: "del-dir", line: "Grocery receipt for milk and apples" },
      { label: "D-breakup", delivery_id: "del-dir", line: "Talked through a tough breakup last Friday" }
    ];
    const bridgeHints = [
      { query_hint: "tough breakup", bridge_tokens: ["tough", "breakup"] }
    ];

    expect(
      findUnopenedMatchingDirectoryClues(contract, fillers, directoryEntries, "ws-plan").routable
    ).toEqual([]);

    const hinted = findUnopenedMatchingDirectoryClues(
      contract, fillers, directoryEntries, "ws-plan", bridgeHints
    );
    expect(hinted.routable).toHaveLength(1);
    expect(hinted.routable[0]).toMatchObject({
      entry: { label: "D-breakup" },
      matched_via_hint: true
    });
    expect(hinted.routable[0]!.matched_tokens).toEqual(expect.arrayContaining(["tough", "breakup"]));

    const reduction = reduceTaskEvidence({ contract, observations: [], exposures: fillers });
    const plan = planTaskObservations({
      contract,
      reduction,
      observations: [],
      exposures: fillers,
      directory_entries: directoryEntries,
      unread_spans: [{ root_id: fillers[0]!.root_id, next_offset: fillers[0]!.end_byte, has_next_turn: true }],
      bridge_hints: bridgeHints
    });
    const dirIdx = plan.gaps.findIndex(
      (g) => g.legal_action.kind === "open_directory_entry" && g.legal_action.label === "D-breakup"
    );
    const adjIdx = plan.gaps.findIndex((g) => g.legal_action.kind === "adjacent_turns");
    const openAtIdx = plan.gaps.findIndex((g) => g.legal_action.kind === "open_at");
    expect(dirIdx).toBeGreaterThanOrEqual(0);
    expect(adjIdx).toBe(-1);
    expect(openAtIdx).toBe(-1);
  });

  it("admits unread directory clues matching temporal_requirement within_window via recorded_at even with zero lexical overlap", () => {
    const fillers = Array.from({ length: 6 }, (_, i) =>
      makeExp(`r-tfill-${i}`, `Unrelated session log ${i}`, "del-win", `F${i}`)
    );
    const contract: TaskContract = {
      ...contractFor({ kind: "enumerate" }),
      query_tokens: ["concert", "tickets"],
      temporal_requirement: {
        kind: "within_window",
        start_iso: "2023-06-01T00:00:00.000Z",
        end_iso: "2023-06-30T23:59:59.999Z",
        intervals: [{ start_iso: "2023-06-15T00:00:00.000Z", end_iso: "2023-06-15T23:59:59.999Z" }],
        interpretation_clock: "2023-07-01T00:00:00.000Z"
      }
    };
    const directoryEntries = [
      { label: "D-outside", delivery_id: "del-win", line: "Earlier spring catchup", recorded_at: "2023-05-01" },
      { label: "D-invalid", delivery_id: "del-win", line: "Malformed date note", recorded_at: "not-a-date" },
      { label: "D-date", delivery_id: "del-win", line: "Casual afternoon chat", recorded_at: "2023-06-15" },
      { label: "D-iso", delivery_id: "del-win", line: "Evening check-in", recorded_at: "2023-06-15T18:30:00Z" }
    ];

    const res = findUnopenedMatchingDirectoryClues(contract, fillers, directoryEntries, "ws-plan");
    expect(res.routable.map((r) => r.entry.label).sort()).toEqual(["D-date", "D-iso"]);
    for (const hit of res.routable) {
      expect(hit.matched_via_temporal).toBe(true);
      expect(hit.score).toBeGreaterThanOrEqual(2);
      expect(() => GapLegalActionSchema.parse({
        kind: "open_directory_entry",
        label: hit.entry.label,
        matched_tokens: hit.matched_tokens,
        target: { kind: "delivery_slot", workspace_id: hit.workspace_id, delivery_id: hit.delivery_id, label: hit.entry.label }
      })).not.toThrow();
    }

    // Directory timestamps can authorize a clue independently of lexical query and bridge hints.
    const emptyQueryContract: TaskContract = {
      ...contractFor({ kind: "enumerate" }),
      temporal_requirement: contract.temporal_requirement
    };
    expect(
      findUnopenedMatchingDirectoryClues(emptyQueryContract, fillers, directoryEntries, "ws-plan").routable.map((r) => r.entry.label).sort()
    ).toEqual(["D-date", "D-iso"]);

    const reduction = reduceTaskEvidence({ contract, observations: [], exposures: fillers });
    const plan = planTaskObservations({
      contract,
      reduction,
      observations: [],
      exposures: fillers,
      directory_entries: directoryEntries,
      unread_spans: [{ root_id: fillers[0]!.root_id, next_offset: fillers[0]!.end_byte, has_next_turn: true }],
      bridge_hints: [{ query_hint: "live show", bridge_tokens: ["live", "show"] }]
    });
    const temporalDirIdx = plan.gaps.findIndex(
      (g) => g.legal_action.kind === "open_directory_entry" && g.legal_action.label === "D-date"
    );
    const adjIdx = plan.gaps.findIndex((g) => g.legal_action.kind === "adjacent_turns");
    expect(temporalDirIdx).toBeGreaterThanOrEqual(0);
    expect(adjIdx).toBe(-1);
  });

  it("extracts member_index date into recorded_at during wire verification for temporal and bridge-hinted directory clues", () => {
    const text = "Session anchor text.";
    const memberIndex: readonly RecallMemberIndexLine[] = [
      { label: "R02", root_id: "unopened-date", date: "2023-06-15", line: "Afternoon conversation", producer: "first-message", in_pool: true },
      { label: "R03", root_id: "unopened-hint", date: null, line: "Went through a tough breakup", producer: "first-message", in_pool: true },
      { label: "R04", root_id: "unopened-miss", date: "2023-01-10", line: "Old weather chat", producer: "first-message", in_pool: true }
    ];
    const wire: SoulMemorySearchResponseWire = {
      delivery_id: "del-wire-dir",
      total_count: 1,
      degradation_reason: null,
      results: [{
        object_id: "obj-r01",
        object_kind: "source_evidence",
        relevance_score: 0.9, evidence_pointers: [], selection_reason: "Source match",
        source_channels: ["conditional_field"], score_factors: { activation: 1, relevance: 0.9 },
        payload_available: true,
        content_preview: text,
        target: {
          kind: "source_evidence",
          workspace_id: "ws-plan",
          root_kind: "source_record",
          root_id: "root-r01",
          source_version: "v1",
          content_digest: `sha256:${"a".repeat(64)}`,
          evidence_object_id: null,
          span: {
            content_start: 0,
            content_end: Buffer.byteLength(text, "utf8"),
            retained_extent: "body",
            content_complete: true,
            original_complete: true
          }
        },
        source_disclosure: encodeSourceDisclosure({
          material_kind: "original_body",
          source_binding: "checked_record",
          evaluated_as_of: "2023-07-01T00:00:00.000Z",
          validity: { kind: "unknown", reason: "unbound" },
          temporal_state: "unknown",
          proof_use: { kind: "source_only", qualification: "not_current_proof" }
        }),
        budget_state: { token_estimate: 64, max_entries: 1, max_total_tokens: 4096,
          remaining_entries: 0, remaining_tokens: 4032, within_budget: true }
      }],
      member_index: memberIndex
    };
    const contract: TaskContract = {
      ...contractFor({ kind: "enumerate" }),
      query_tokens: ["anchor"],
      temporal_requirement: {
        kind: "within_window",
        start_iso: "2023-06-15T00:00:00.000Z",
        end_iso: "2023-06-15T23:59:59.999Z",
        interpretation_clock: "2023-07-01T00:00:00.000Z"
      }
    };
    const verified = verifyDecodedDeliveryWithPlan({
      wire,
      workspace_id: "ws-plan",
      request_digest: "req-wire-dir",
      snapshot_id: "snap-wire-dir",
      program_kind: "native_query",
      selector_mode: "select",
      candidate_count: 4,
      selected_roots: ["root-r01"],
      task_evidence: {
        mode: "select",
        contract,
        observations: [],
        bridge_hints: [{ query_hint: "tough breakup", bridge_tokens: ["tough", "breakup"] }]
      },
      stage_timings_ms: { compile_ms: 1, acquire_ms: 1, observe_ms: 1, select_ms: 1, encode_ms: 1, verify_ms: 0, total_ms: 5 },
      resource_vector: {
        max_encoded_bytes: 32_768,
        max_total_tokens: 4096,
        max_total_tokens_unit: "utf8_bytes",
        page_budget: 1,
        work_units_spent: 10,
        memory_bytes_spent: 1024,
        native_bytes_read: 512,
        provider_calls: 0,
        garden_enqueue: 0,
        open_actions_taken: 0
      }
    });
    expect(verified.receipt.unopened_directory_labels).toEqual(["R02", "R03"]);
    expect(verified.plan.gaps.flatMap((g) => g.legal_action.kind === "open_directory_entry" ? [g.legal_action.label] : []).sort())
      .toEqual(["R02", "R03"]);
  });
});
