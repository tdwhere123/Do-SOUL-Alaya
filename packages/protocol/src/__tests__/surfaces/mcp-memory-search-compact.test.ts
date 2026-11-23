import { describe, expect, it } from "vitest";
import {
  SoulMemorySearchCompactResponseSchema,
  SoulMemorySearchRequestSchema,
  SoulMemorySearchResponseWireSchema,
  SoulOpenPointerRequestSchema,
  projectCompactRecallResponse
} from "../../surfaces/mcp-types.js";
import { encodePageSourceDisclosure } from "../../recall/source-disclosure.js";

const DIGEST_A = `sha256:${"a".repeat(64)}`;
const DIGEST_B = `sha256:${"b".repeat(64)}`;
const DIGEST_C = `sha256:${"c".repeat(64)}`;
const SNAPSHOT = `sha256:${"d".repeat(64)}`;
const CLOCK = "2026-06-01T12:00:00.000Z";
const TIME_A = { kind: "known" as const, at: "2026-05-01T10:00:00.000Z" };
const TIME_B = { kind: "known" as const, at: "2026-05-02T10:00:00.000Z" };

const FULL_DISCLOSURE_A = [
  1,
  "original_body",
  "checked_record",
  null,
  CLOCK,
  TIME_A,
  { kind: "open", from: TIME_A.at },
  "within_interval",
  { kind: "source_only", qualification: "not_current_proof" }
] as const;

const FULL_DISCLOSURE_B = [
  1,
  "original_body",
  "checked_record",
  null,
  CLOCK,
  TIME_B,
  { kind: "open", from: TIME_B.at },
  "within_interval",
  { kind: "source_only", qualification: "not_current_proof" }
] as const;

const CONTINUATION = {
  schema_version: 1,
  continuation_id: "cont-1",
  query_id: "q-1",
  snapshot_id: SNAPSHOT,
  result_version: "ordinary-native-field.v16",
  expires_at: "2026-06-02T00:00:00.000Z",
  cursor: "cursor-1"
} as const;

describe("compact soul.recall protocol contract", () => {
  it("parses optional response_view on SoulMemorySearchRequestSchema without altering default parsed output", () => {
    const omitted = SoulMemorySearchRequestSchema.parse({ query: "hello" });
    expect(omitted).not.toHaveProperty("response_view");
    expect(SoulMemorySearchRequestSchema.parse({ query: "hello", response_view: "compact" }).response_view)
      .toBe("compact");
    expect(SoulMemorySearchRequestSchema.parse({ query: "hello", response_view: "full" }).response_view)
      .toBe("full");
    expect(SoulMemorySearchRequestSchema.safeParse({ query: "hello", response_view: "minimal" }).success)
      .toBe(false);
  });

  it("losslessly projects full wire response with v2 page_delta disclosure, distinct match/support, warnings, dependencies, memory_entry fallback, and member_index dedup", () => {
    const targetA = {
      kind: "source_evidence" as const,
      workspace_id: "ws-secret",
      root_kind: "source_record" as const,
      root_id: "root-a",
      source_version: "v1",
      content_digest: DIGEST_A,
      evidence_object_id: "ev-a",
      span: {
        content_start: 0,
        content_end: 42,
        retained_extent: "body" as const,
        content_complete: false,
        original_complete: true
      }
    };
    const targetB = {
      kind: "source_evidence" as const,
      workspace_id: "ws-secret",
      root_kind: "source_record" as const,
      root_id: "root-b",
      source_version: "v1",
      content_digest: DIGEST_B,
      evidence_object_id: null
    };
    const targetMem = {
      kind: "memory_entry" as const,
      workspace_id: "ws-secret",
      object_id: "mem-1",
      source_revision: "rev-1"
    };

    const deltaB = encodePageSourceDisclosure(FULL_DISCLOSURE_B, FULL_DISCLOSURE_A);
    const wire = SoulMemorySearchResponseWireSchema.parse({
      delivery_id: "delivery_1",
      protocol_version: 2,
      active_constraints: [],
      active_constraints_count: 0,
      active_constraints_completeness: "complete",
      total_count: 3,
      degradation_reason: null,
      order_status: "open",
      page_purpose: "membership",
      index: {
        schema_version: 1,
        query_id: "q-1",
        snapshot_id: SNAPSHOT,
        result_version: "ordinary-native-field.v16",
        as_of: CLOCK,
        entries: [
          {
            schema_version: 1,
            target: targetA,
            hypothesis_id: "h0",
            output_binding: "default",
            role: "requested",
            association_milligrades: 900,
            claim: "unknown",
            explanation_ids: [],
            program_state: "accepting",
            time_state: CLOCK,
            navigation: {
              contract: "native-query-navigation.v1",
              query_digest: DIGEST_A,
              view: "original",
              operator: "source_lexical",
              ordinal: 0,
              reference: "ref-0",
              location: { start_byte: 10, end_byte: 25 },
              evidence_variant: {
                condition: 0,
                support_span: { start_byte: 100, end_byte: 180 }
              }
            }
          },
          {
            schema_version: 1,
            target: targetB,
            hypothesis_id: "h0",
            output_binding: "default",
            role: "associated",
            association_milligrades: 700,
            claim: "unknown",
            explanation_ids: [],
            program_state: "accepting",
            time_state: CLOCK
          },
          {
            schema_version: 1,
            target: targetMem,
            object_id: "mem-1",
            hypothesis_id: "h0",
            output_binding: "default",
            role: "associated",
            association_milligrades: 600,
            claim: "unknown",
            explanation_ids: []
          }
        ],
        completeness: {
          schema_version: 1,
          logical_index: "complete",
          observed_coverage: "complete",
          transport: "complete",
          payload: "partial",
          representation: "complete"
        },
        continuation: CONTINUATION,
        representation: {
          schema_version: 1,
          policy: "construct_index_then_page_then_payload",
          page_budget: 10,
          identity_tie_break: "serialization",
          disclosure_codec: "page_delta"
        }
      },
      results: [
        {
          object_kind: "source_evidence",
          target: targetA,
          relevance_score: 0.9,
          content_preview: "User: We visited Lantern Archive.",
          payload_available: true,
          semantic_dependencies: {
            status: "complete",
            roots: [],
            prerequisites: []
          },
          evidence_pointers: [],
          hypothesis_id: "h0",
          program_state: "accepting",
          time_state: CLOCK,
          output_binding: "default",
          selection_reason: "Associated at 900 milligrades; claim unknown.",
          source_channels: ["conditional_field"],
          score_factors: { activation: 0.9, relevance: 0.9 },
          budget_state: {
            token_estimate: 64,
            max_entries: 10,
            max_total_tokens: 2000,
            remaining_entries: 9,
            remaining_tokens: 1936,
            within_budget: true
          },
          pending_incomplete: true,
          staged_warnings: [{
            kind: "low_confidence",
            severity: "warning",
            policy: "confidence_floor",
            summary: "Check date",
            target_object_id: "root-a",
            resolution_options: ["accept_pending", "defer"]
          }],
          source_time: TIME_A,
          source_disclosure: FULL_DISCLOSURE_A
        },
        {
          object_kind: "source_evidence",
          target: targetB,
          relevance_score: 0.7,
          content_preview: "Assistant: Atlas is in vault 3.",
          payload_available: true,
          evidence_pointers: ["ptr-1"],
          hypothesis_id: "h0",
          program_state: "accepting",
          time_state: CLOCK,
          output_binding: "default",
          selection_reason: "Associated at 700 milligrades; claim unknown.",
          source_channels: ["conditional_field"],
          score_factors: { activation: 0.7, relevance: 0.7 },
          budget_state: {
            token_estimate: 64,
            max_entries: 10,
            max_total_tokens: 2000,
            remaining_entries: 8,
            remaining_tokens: 1872,
            within_budget: true
          },
          source_time: TIME_B,
          source_disclosure: deltaB
        },
        {
          object_id: "mem-1",
          object_kind: "memory_entry",
          target: targetMem,
          relevance_score: 0.6,
          content_preview: "Prefers dark roast coffee.",
          payload_available: true,
          evidence_pointers: [],
          hypothesis_id: "h0",
          program_state: "accepting",
          time_state: CLOCK,
          output_binding: "default",
          selection_reason: "Associated at 600 milligrades; claim unknown.",
          source_channels: ["conditional_field"],
          score_factors: { activation: 0.6, relevance: 0.6 },
          budget_state: {
            token_estimate: 64,
            max_entries: 10,
            max_total_tokens: 2000,
            remaining_entries: 7,
            remaining_tokens: 1808,
            within_budget: true
          }
        }
      ],
      member_index: [
        {
          label: "R04",
          root_id: "root-m1",
          date: "2026-05-03",
          line: "Matching root_id omitted from outer line",
          producer: "source-statements-v1",
          in_pool: true,
          source_target: {
            root_kind: "source_record",
            root_id: "root-m1",
            source_version: "v1",
            content_digest: DIGEST_C,
            evidence_object_id: null
          }
        },
        {
          label: "R05",
          root_id: "root-m2",
          date: null,
          line: "Legacy line without source_target retains root_id",
          producer: "first-message",
          in_pool: false
        }
      ]
    });

    const wireSnapshot = structuredClone(wire);
    const compact = projectCompactRecallResponse(wire);
    expect(wire).toEqual(wireSnapshot);

    const parsed = SoulMemorySearchCompactResponseSchema.parse(compact);
    expect(parsed.response_view).toBe("compact");
    expect(parsed.as_of).toBe(CLOCK);
    expect(parsed.disclosure_codec).toBe("page_delta");
    expect(parsed.continuation).toEqual(CONTINUATION);
    expect(parsed).not.toHaveProperty("index");

    const r0 = parsed.results[0]!;
    expect(r0.rank).toBe(1);
    expect(r0.text).toBe("User: We visited Lantern Archive.");
    expect(r0.source_target).toEqual({
      root_kind: "source_record",
      root_id: "root-a",
      source_version: "v1",
      content_digest: DIGEST_A,
      evidence_object_id: "ev-a"
    });
    expect(r0.source_target).not.toHaveProperty("workspace_id");
    expect(SoulOpenPointerRequestSchema.parse({ source_target: r0.source_target })).toEqual({
      source_target: r0.source_target
    });
    expect(r0.span).toEqual(targetA.span);
    expect(r0.match).toEqual({ start_byte: 10, end_byte: 25 });
    expect(r0.support).toEqual({ start_byte: 100, end_byte: 180 });
    expect(r0.pending_incomplete).toBe(true);
    expect(r0.staged_warnings).toHaveLength(1);
    expect(r0.semantic_dependencies).toEqual({ status: "complete", roots: [], prerequisites: [] });
    expect(r0).not.toHaveProperty("evidence_pointers");
    for (const omitted of [
      "budget_state", "program_state", "output_binding", "score_factors",
      "hypothesis_id", "source_channels", "selection_reason", "time_state"
    ]) {
      expect(r0).not.toHaveProperty(omitted);
    }

    const r1 = parsed.results[1]!;
    expect(r1.source_target).toEqual({
      root_kind: "source_record",
      root_id: "root-b",
      source_version: "v1",
      content_digest: DIGEST_B
    });
    expect(r1.source_target).not.toHaveProperty("evidence_object_id");
    expect(r1.source_disclosure).toEqual(deltaB);
    expect(r1.evidence_pointers).toEqual(["ptr-1"]);
    expect(SoulOpenPointerRequestSchema.parse({ source_target: r1.source_target })).toEqual({
      source_target: r1.source_target
    });

    const r2 = parsed.results[2]!;
    expect(r2.object_id).toBe("mem-1");
    expect(r2.target).toEqual({ kind: "memory_entry", object_id: "mem-1", source_revision: "rev-1" });
    expect(r2.target).not.toHaveProperty("workspace_id");

    expect(parsed.member_index?.[0]).not.toHaveProperty("root_id");
    expect(parsed.member_index?.[0]?.source_target).toEqual({
      root_kind: "source_record",
      root_id: "root-m1",
      source_version: "v1",
      content_digest: DIGEST_C
    });
    expect(SoulOpenPointerRequestSchema.parse({ source_target: parsed.member_index?.[0]?.source_target }))
      .toBeDefined();
    expect(parsed.member_index?.[1]?.root_id).toBe("root-m2");
  });
});
