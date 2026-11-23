import { describe, expect, it } from "vitest";
import {
  CompactPayloadContinuationRequestSchema,
  DeliveryLabelPayloadContinuationRequestSchema,
  RecallMemberIndexLineSchema,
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
    expect(r0.label).toBe("R01");
    expect(r0.text).toBe("User: We visited Lantern Archive.");
    expect(r0.source_target).toBeUndefined();
    expect(SoulOpenPointerRequestSchema.parse({ delivery_id: parsed.delivery_id, label: r0.label })).toEqual({
      delivery_id: parsed.delivery_id,
      label: "R01"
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
      "hypothesis_id", "source_channels", "selection_reason", "time_state", "source_target"
    ]) {
      expect(r0).not.toHaveProperty(omitted);
    }

    const r1 = parsed.results[1]!;
    expect(r1.label).toBe("R02");
    expect(r1.source_target).toBeUndefined();
    expect(r1.source_disclosure).toEqual(deltaB);
    expect(r1.evidence_pointers).toEqual(["ptr-1"]);
    expect(SoulOpenPointerRequestSchema.parse({ delivery_id: parsed.delivery_id, label: r1.label })).toEqual({
      delivery_id: parsed.delivery_id,
      label: "R02"
    });

    const r2 = parsed.results[2]!;
    expect(r2.label).toBeUndefined();
    expect(r2.object_id).toBe("mem-1");
    expect(r2.target).toEqual({ kind: "memory_entry", object_id: "mem-1", source_revision: "rev-1" });
    expect(r2.target).not.toHaveProperty("workspace_id");

    expect(parsed.member_index?.[0]).not.toHaveProperty("root_id");
    expect(parsed.member_index?.[0]).not.toHaveProperty("source_target");
    expect(parsed.member_index?.[0]?.label).toBe("R04");
    expect(SoulOpenPointerRequestSchema.parse({
      delivery_id: parsed.delivery_id,
      label: parsed.member_index?.[0]?.label
    })).toEqual({ delivery_id: parsed.delivery_id, label: "R04" });
    expect(parsed.member_index?.[1]?.root_id).toBe("root-m2");
    // In ordinary label mode without provenance diagnostics, top-level addressing omits source_target digests
    // (while optional source_lookup_reasons and semantic_dependencies contracts remain intact).
    expect(JSON.stringify(parsed.results)).not.toContain("sha256:");
    expect(JSON.stringify(parsed.member_index)).not.toContain("sha256:");

    // Explicit compatibility mode preserves source_target on results and member_index.
    const sourceTargetCompat = projectCompactRecallResponse(wire, { address_mode: "source_target" });
    expect(sourceTargetCompat.results[0]!.source_target).toEqual({
      root_kind: "source_record",
      root_id: "root-a",
      source_version: "v1",
      content_digest: DIGEST_A,
      evidence_object_id: "ev-a"
    });
    expect(sourceTargetCompat.results[0]!.label).toBeUndefined();
    expect(sourceTargetCompat.results[1]!.source_target).toEqual({
      root_kind: "source_record",
      root_id: "root-b",
      source_version: "v1",
      content_digest: DIGEST_B
    });
    expect(sourceTargetCompat.member_index?.[0]).not.toHaveProperty("root_id");
    expect(sourceTargetCompat.member_index?.[0]?.source_target).toEqual({
      root_kind: "source_record",
      root_id: "root-m1",
      source_version: "v1",
      content_digest: DIGEST_C
    });
  });

  it("accepts compact source_target payload_continuation on SoulMemorySearchRequestSchema without workspace_id and enforces strict mutual exclusion and span/dependency rules", () => {
    const sourceTarget = {
      root_kind: "source_record" as const,
      root_id: "root-a",
      source_version: "v1",
      content_digest: DIGEST_A,
      evidence_object_id: "ev-a"
    };
    const span = {
      content_start: 0,
      content_end: 42,
      retained_extent: "body" as const,
      content_complete: false,
      original_complete: true
    };
    const compactReq = SoulMemorySearchRequestSchema.parse({
      query: "hello",
      continuation: CONTINUATION,
      response_view: "compact",
      payload_continuation: {
        schema_version: 1,
        purpose: "payload_expansion",
        source_target: sourceTarget,
        span,
        start_offset: 42,
        end_offset: 100,
        byte_budget: 256
      }
    });
    expect(CompactPayloadContinuationRequestSchema.parse(compactReq.payload_continuation)).toEqual({
      schema_version: 1,
      purpose: "payload_expansion",
      source_target: sourceTarget,
      span,
      start_offset: 42,
      end_offset: 100,
      byte_budget: 256
    });

    // Backward compatibility with legacy target variant.
    const fullReq = SoulMemorySearchRequestSchema.parse({
      query: "hello",
      continuation: CONTINUATION,
      payload_continuation: {
        schema_version: 1,
        purpose: "payload_expansion",
        target: { kind: "source_evidence", workspace_id: "ws-1", ...sourceTarget },
        start_offset: 42
      }
    });
    expect(fullReq.payload_continuation).toBeDefined();

    // Rejects workspace_id on compact source_target (§29).
    expect(SoulMemorySearchRequestSchema.safeParse({
      query: "hello",
      payload_continuation: {
        schema_version: 1,
        purpose: "payload_expansion",
        source_target: { ...sourceTarget, workspace_id: "ws-secret" },
        start_offset: 42
      }
    }).success).toBe(false);

    // Rejects passing both target and source_target.
    expect(SoulMemorySearchRequestSchema.safeParse({
      query: "hello",
      payload_continuation: {
        schema_version: 1,
        purpose: "payload_expansion",
        target: { kind: "source_evidence", workspace_id: "ws-1", ...sourceTarget },
        source_target: sourceTarget,
        start_offset: 42
      }
    }).success).toBe(false);

    // Rejects passing neither target nor source_target.
    expect(SoulMemorySearchRequestSchema.safeParse({
      query: "hello",
      payload_continuation: {
        schema_version: 1,
        purpose: "payload_expansion",
        start_offset: 42
      }
    }).success).toBe(false);

    // Rejects non-half-open offsets (end_offset <= start_offset).
    expect(SoulMemorySearchRequestSchema.safeParse({
      query: "hello",
      payload_continuation: {
        schema_version: 1,
        purpose: "payload_expansion",
        source_target: sourceTarget,
        start_offset: 50,
        end_offset: 50
      }
    }).success).toBe(false);

    // Valid dependency without top-level offsets parses cleanly first.
    const validDependency = {
      reference: {
        source_id: "src-dep-1",
        root_id: "root-dep-1",
        source_version: "v1",
        content_digest: DIGEST_B,
        occurrence_id: "occ-dep-1"
      },
      start_offset: 0,
      source_occurrence_id: "occ-1"
    };
    const dependencyOnlyReq = SoulMemorySearchRequestSchema.safeParse({
      query: "hello",
      continuation: CONTINUATION,
      payload_continuation: {
        schema_version: 1,
        purpose: "payload_expansion",
        source_target: sourceTarget,
        dependency: validDependency
      }
    });
    expect(dependencyOnlyReq.success).toBe(true);

    // Rejects dependency paired with start_offset or end_offset with the exact refinement message.
    for (const badOffset of [{ start_offset: 10 }, { end_offset: 20 }] as const) {
      const compactContinuationBad = CompactPayloadContinuationRequestSchema.safeParse({
        schema_version: 1,
        purpose: "payload_expansion",
        source_target: sourceTarget,
        ...badOffset,
        dependency: validDependency
      });
      expect(compactContinuationBad.success).toBe(false);
      if (!compactContinuationBad.success) {
        expect(compactContinuationBad.error.issues.map((issue) => issue.message).join(" | "))
          .toContain("dependency continuation uses its own offset");
      }

      const fullReqBad = SoulMemorySearchRequestSchema.safeParse({
        query: "hello",
        continuation: CONTINUATION,
        payload_continuation: {
          schema_version: 1,
          purpose: "payload_expansion",
          source_target: sourceTarget,
          ...badOffset,
          dependency: validDependency
        }
      });
      expect(fullReqBad.success).toBe(false);
      if (!fullReqBad.success) {
        expect(JSON.stringify(fullReqBad.error.issues))
          .toContain("dependency continuation uses its own offset");
      }
    }
  });

  it("rejects compact source_evidence rows missing source_disclosure or carrying contradicting proof_use", () => {
    const sourceTarget = {
      root_kind: "source_record" as const,
      root_id: "root-a",
      source_version: "v1",
      content_digest: DIGEST_A
    };

    const missingDisclosure = SoulMemorySearchCompactResponseSchema.safeParse({
      response_view: "compact",
      delivery_id: "delivery_1",
      total_count: 1,
      results: [{
        rank: 1,
        object_kind: "source_evidence",
        text: "Missing disclosure",
        source_target: sourceTarget
      }]
    });
    expect(missingDisclosure.success).toBe(false);

    const conditionalSupportOnSourceEvidence = [
      1, "original_body", "checked_record", null, CLOCK, TIME_A,
      { kind: "open", from: TIME_A.at }, "within_interval",
      { kind: "conditional_support", qualification: "not_current_proof" }
    ] as const;
    expect(SoulMemorySearchCompactResponseSchema.safeParse({
      response_view: "compact",
      delivery_id: "delivery_1",
      total_count: 1,
      results: [{
        rank: 1,
        object_kind: "source_evidence",
        text: "Contradicting proof_use",
        source_target: sourceTarget,
        source_time: TIME_A,
        source_disclosure: conditionalSupportOnSourceEvidence
      }]
    }).success).toBe(false);

    expect(SoulMemorySearchCompactResponseSchema.safeParse({
      response_view: "compact",
      delivery_id: "delivery_1",
      total_count: 1,
      results: [{
        rank: 1,
        object_kind: "semantic_proof",
        text: "Contradicting source_only on semantic_proof",
        source_target: sourceTarget,
        source_time: TIME_A,
        source_disclosure: FULL_DISCLOSURE_A
      }]
    }).success).toBe(false);
  });

  it("matches match/support spans by canonical target identity even when wire.results and wire.index.entries have different orders", () => {
    const targetA = {
      kind: "source_evidence" as const,
      workspace_id: "ws-secret",
      root_kind: "source_record" as const,
      root_id: "root-a",
      source_version: "v1",
      content_digest: DIGEST_A,
      evidence_object_id: "ev-a"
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
    const wire = SoulMemorySearchResponseWireSchema.parse({
      delivery_id: "delivery_reorder",
      total_count: 2,
      index: {
        schema_version: 1,
        query_id: "q-reorder",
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
            navigation: {
              contract: "native-query-navigation.v1",
              query_digest: DIGEST_A,
              view: "original",
              operator: "source_lexical",
              ordinal: 0,
              reference: "ref-a",
              location: { start_byte: 5, end_byte: 15 },
              evidence_variant: { condition: 0, support_span: { start_byte: 100, end_byte: 140 } }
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
            navigation: {
              contract: "native-query-navigation.v1",
              query_digest: DIGEST_B,
              view: "original",
              operator: "source_lexical",
              ordinal: 1,
              reference: "ref-b",
              location: { start_byte: 25, end_byte: 40 },
              evidence_variant: { condition: 0, support_span: { start_byte: 200, end_byte: 260 } }
            }
          }
        ],
        completeness: {
          schema_version: 1,
          logical_index: "complete",
          observed_coverage: "complete",
          transport: "complete",
          payload: "complete",
          representation: "complete"
        },
        continuation: null,
        representation: {
          schema_version: 1,
          policy: "construct_index_then_page_then_payload",
          page_budget: 10,
          identity_tie_break: "serialization",
          disclosure_codec: "literal"
        }
      },
      results: [
        {
          object_kind: "source_evidence",
          target: targetB,
          relevance_score: 0.7,
          content_preview: "Row B",
          evidence_pointers: [],
          selection_reason: "Associated",
          source_channels: ["conditional_field"],
          score_factors: { activation: 0.7, relevance: 0.7 },
          budget_state: {
            token_estimate: 10, max_entries: 10, max_total_tokens: 2000,
            remaining_entries: 9, remaining_tokens: 1990, within_budget: true
          },
          source_time: TIME_B,
          source_disclosure: FULL_DISCLOSURE_B
        },
        {
          object_kind: "source_evidence",
          target: targetA,
          relevance_score: 0.9,
          content_preview: "Row A",
          evidence_pointers: [],
          selection_reason: "Requested",
          source_channels: ["conditional_field"],
          score_factors: { activation: 0.9, relevance: 0.9 },
          budget_state: {
            token_estimate: 10, max_entries: 10, max_total_tokens: 2000,
            remaining_entries: 8, remaining_tokens: 1980, within_budget: true
          },
          source_time: TIME_A,
          source_disclosure: FULL_DISCLOSURE_A
        }
      ]
    });

    const compact = projectCompactRecallResponse(wire);
    expect(compact.results[0]!.label).toBe("R01");
    expect(compact.results[0]!.source_target).toBeUndefined();
    expect(compact.results[0]!.match).toEqual({ start_byte: 25, end_byte: 40 });
    expect(compact.results[0]!.support).toEqual({ start_byte: 200, end_byte: 260 });
    expect(compact.results[1]!.label).toBe("R02");
    expect(compact.results[1]!.source_target).toBeUndefined();
    expect(compact.results[1]!.match).toEqual({ start_byte: 5, end_byte: 15 });
    expect(compact.results[1]!.support).toEqual({ start_byte: 100, end_byte: 140 });

    const compactCompat = projectCompactRecallResponse(wire, { address_mode: "source_target" });
    expect(compactCompat.results[0]!.source_target?.root_id).toBe("root-b");
    expect(compactCompat.results[1]!.source_target?.root_id).toBe("root-a");
  });

  it("omits workspace_id from nested source_lookup_reasons and product_updates while preserving all non-workspace target fields", () => {
    const sourceSpan = {
      content_start: 10,
      content_end: 55,
      retained_extent: "excerpt" as const,
      content_complete: false,
      original_complete: true
    };
    const wireSourceTarget = {
      kind: "source_evidence" as const,
      workspace_id: "ws-secret",
      root_kind: "source_record" as const,
      root_id: "root-a",
      source_version: "v2",
      content_digest: DIGEST_A,
      evidence_object_id: "ev-a",
      span: sourceSpan
    };
    const wireMemoryTarget = {
      kind: "memory_entry" as const,
      workspace_id: "ws-secret",
      object_id: "mem-42",
      source_revision: "rev-7"
    };

    const wire = SoulMemorySearchResponseWireSchema.parse({
      delivery_id: "delivery_nested_targets",
      total_count: 1,
      product_updates: [
        {
          schema_version: 1,
          product: {
            schema_version: 1,
            target: wireSourceTarget,
            program_state: "accepting",
            hypothesis_id: "h0",
            binding_context: "default",
            time_state: CLOCK,
            interpretation_node: {
              packet_id: "pkt-1",
              hypothesis_id: "h0",
              node_id: "node-1"
            }
          },
          update_kind: "proof",
          revision: "rev-2",
          previous_revision: "rev-1"
        },
        {
          schema_version: 1,
          product: {
            schema_version: 1,
            target: wireMemoryTarget,
            program_state: "accepting",
            hypothesis_id: "h0",
            binding_context: "default",
            time_state: CLOCK
          },
          update_kind: "claim",
          revision: "rev-7"
        }
      ],
      results: [
        {
          object_kind: "source_evidence",
          target: wireSourceTarget,
          relevance_score: 0.9,
          content_preview: "User: Lantern Archive note.",
          payload_available: true,
          evidence_pointers: [],
          source_lookup_reasons: [
            {
              kind: "proposal",
              predicate_key: "visited(user, place)",
              arguments: [{ role: "agent", phrase: "User" }],
              qualifiers: [{ role: "time", phrase: "May" }],
              candidate_id: "cand-1",
              context_id: "ctx-1",
              source_target: wireSourceTarget
            }
          ],
          selection_reason: "Associated",
          source_channels: ["conditional_field"],
          score_factors: { activation: 0.9, relevance: 0.9 },
          budget_state: {
            token_estimate: 32,
            max_entries: 10,
            max_total_tokens: 2000,
            remaining_entries: 9,
            remaining_tokens: 1968,
            within_budget: true
          },
          source_time: TIME_A,
          source_disclosure: FULL_DISCLOSURE_A
        }
      ]
    });

    const compact = projectCompactRecallResponse(wire);
    const parsed = SoulMemorySearchCompactResponseSchema.parse(compact);

    expect(JSON.stringify(parsed)).not.toContain("workspace_id");
    expect(parsed.product_updates?.[0]?.product.target).toEqual({
      kind: "source_evidence",
      root_kind: "source_record",
      root_id: "root-a",
      source_version: "v2",
      content_digest: DIGEST_A,
      evidence_object_id: "ev-a",
      span: sourceSpan
    });
    expect(parsed.product_updates?.[1]?.product.target).toEqual({
      kind: "memory_entry",
      object_id: "mem-42",
      source_revision: "rev-7"
    });
    expect(parsed.results[0]?.source_lookup_reasons?.[0]?.source_target).toEqual({
      kind: "source_evidence",
      root_kind: "source_record",
      root_id: "root-a",
      source_version: "v2",
      content_digest: DIGEST_A,
      evidence_object_id: "ev-a",
      span: sourceSpan
    });

    // Compact schema strictly rejects workspace_id on nested targets as well.
    expect(SoulMemorySearchCompactResponseSchema.safeParse({
      ...parsed,
      product_updates: [
        {
          ...parsed.product_updates![0]!,
          product: {
            ...parsed.product_updates![0]!.product,
            target: { ...parsed.product_updates![0]!.product.target, workspace_id: "ws-leak" }
          }
        }
      ]
    }).success).toBe(false);
    expect(SoulMemorySearchCompactResponseSchema.safeParse({
      ...parsed,
      results: [
        {
          ...parsed.results[0]!,
          source_lookup_reasons: [
            {
              ...parsed.results[0]!.source_lookup_reasons![0]!,
              source_target: {
                ...parsed.results[0]!.source_lookup_reasons![0]!.source_target,
                workspace_id: "ws-leak"
              }
            }
          ]
        }
      ]
    }).success).toBe(false);
  });

  it("leaves match and support undefined when memory_entry source_revision or single-candidate qualifiers do not match", () => {
    const wire = SoulMemorySearchResponseWireSchema.parse({
      delivery_id: "delivery_revision_mismatch",
      total_count: 2,
      index: {
        schema_version: 1,
        query_id: "q-rev-mismatch",
        snapshot_id: SNAPSHOT,
        result_version: "ordinary-native-field.v16",
        as_of: CLOCK,
        entries: [
          {
            schema_version: 1,
            target: {
              kind: "memory_entry",
              workspace_id: "ws-secret",
              object_id: "mem-1",
              source_revision: "rev-B"
            },
            object_id: "mem-1",
            hypothesis_id: "h0",
            output_binding: "default",
            role: "requested",
            association_milligrades: 900,
            claim: "unknown",
            explanation_ids: [],
            navigation: {
              contract: "native-query-navigation.v1",
              query_digest: DIGEST_A,
              view: "original",
              operator: "source_lexical",
              ordinal: 0,
              reference: "ref-rev-b",
              location: { start_byte: 12, end_byte: 24 },
              evidence_variant: { condition: 0, support_span: { start_byte: 120, end_byte: 240 } }
            }
          },
          {
            schema_version: 1,
            target: {
              kind: "source_evidence",
              workspace_id: "ws-secret",
              root_kind: "source_record",
              root_id: "root-a",
              source_version: "v1",
              content_digest: DIGEST_A,
              evidence_object_id: null
            },
            hypothesis_id: "h0",
            output_binding: "default",
            role: "associated",
            association_milligrades: 700,
            claim: "unknown",
            explanation_ids: [],
            navigation: {
              contract: "native-query-navigation.v1",
              query_digest: DIGEST_B,
              view: "original",
              operator: "source_lexical",
              ordinal: 1,
              reference: "ref-h0",
              location: { start_byte: 30, end_byte: 45 },
              evidence_variant: { condition: 0, support_span: { start_byte: 300, end_byte: 360 } }
            }
          }
        ],
        completeness: {
          schema_version: 1,
          logical_index: "complete",
          observed_coverage: "complete",
          transport: "complete",
          payload: "complete",
          representation: "complete"
        },
        continuation: null,
        representation: {
          schema_version: 1,
          policy: "construct_index_then_page_then_payload",
          page_budget: 10,
          identity_tie_break: "serialization",
          disclosure_codec: "literal"
        }
      },
      results: [
        {
          object_id: "mem-1",
          object_kind: "memory_entry",
          target: {
            kind: "memory_entry",
            workspace_id: "ws-secret",
            object_id: "mem-1",
            source_revision: "rev-A"
          },
          relevance_score: 0.9,
          content_preview: "Memory row rev-A",
          evidence_pointers: [],
          hypothesis_id: "h0",
          output_binding: "default",
          selection_reason: "Requested",
          source_channels: ["conditional_field"],
          score_factors: { activation: 0.9, relevance: 0.9 },
          budget_state: {
            token_estimate: 10, max_entries: 10, max_total_tokens: 2000,
            remaining_entries: 9, remaining_tokens: 1990, within_budget: true
          }
        },
        {
          object_kind: "source_evidence",
          target: {
            kind: "source_evidence",
            workspace_id: "ws-secret",
            root_kind: "source_record",
            root_id: "root-a",
            source_version: "v1",
            content_digest: DIGEST_A,
            evidence_object_id: null
          },
          relevance_score: 0.7,
          content_preview: "Source row h1",
          evidence_pointers: [],
          hypothesis_id: "h1",
          output_binding: "default",
          selection_reason: "Associated",
          source_channels: ["conditional_field"],
          score_factors: { activation: 0.7, relevance: 0.7 },
          budget_state: {
            token_estimate: 10, max_entries: 10, max_total_tokens: 2000,
            remaining_entries: 8, remaining_tokens: 1980, within_budget: true
          },
          source_time: TIME_A,
          source_disclosure: FULL_DISCLOSURE_A
        }
      ]
    });

    const compact = projectCompactRecallResponse(wire);
    expect(compact.results[0]!.target).toEqual({
      kind: "memory_entry",
      object_id: "mem-1",
      source_revision: "rev-A"
    });
    expect(compact.results[0]!.match).toBeUndefined();
    expect(compact.results[0]!.support).toBeUndefined();

    expect(compact.results[1]!.match).toBeUndefined();
    expect(compact.results[1]!.support).toBeUndefined();
  });

  it("rejects missing evidence_object_id on nested compact source targets and refuses span-mismatched match/support attachment", () => {
    const missingEvidenceIdTarget = {
      kind: "source_evidence",
      root_kind: "source_record",
      root_id: "root-a",
      source_version: "v1",
      content_digest: DIGEST_A
    };
    const withMissingLookupEvidenceId = SoulMemorySearchCompactResponseSchema.safeParse({
      response_view: "compact",
      delivery_id: "delivery_missing_ev",
      total_count: 1,
      results: [
        {
          rank: 1,
          object_kind: "source_evidence",
          text: "Row A",
          source_target: {
            root_kind: "source_record",
            root_id: "root-a",
            source_version: "v1",
            content_digest: DIGEST_A
          },
          source_time: TIME_A,
          source_disclosure: FULL_DISCLOSURE_A,
          source_lookup_reasons: [
            {
              schema_version: 1,
              source_target: missingEvidenceIdTarget,
              reasons: [{ kind: "source_only_mode" }]
            }
          ]
        }
      ]
    });
    expect(withMissingLookupEvidenceId.success).toBe(false);

    const withMissingProductEvidenceId = SoulMemorySearchCompactResponseSchema.safeParse({
      response_view: "compact",
      delivery_id: "delivery_missing_prod_ev",
      total_count: 0,
      product_updates: [
        {
          schema_version: 1,
          product: {
            schema_version: 1,
            target: missingEvidenceIdTarget,
            program_state: "p0",
            hypothesis_id: "h0",
            binding_context: "b0",
            time_state: CLOCK
          },
          update_kind: "evidence_added",
          revision: "rev-2"
        }
      ],
      results: []
    });
    expect(withMissingProductEvidenceId.success).toBe(false);

    const wire = SoulMemorySearchResponseWireSchema.parse({
      delivery_id: "delivery_span_mismatch",
      total_count: 1,
      index: {
        schema_version: 1,
        query_id: "q-span-mismatch",
        snapshot_id: SNAPSHOT,
        result_version: "ordinary-native-field.v16",
        as_of: CLOCK,
        entries: [
          {
            schema_version: 1,
            target: {
              kind: "source_evidence",
              workspace_id: "ws-secret",
              root_kind: "source_record",
              root_id: "root-a",
              source_version: "v1",
              content_digest: DIGEST_A,
              evidence_object_id: null,
              span: {
                content_start: 40,
                content_end: 80,
                retained_extent: "body",
                content_complete: false,
                original_complete: true
              }
            },
            hypothesis_id: "h0",
            output_binding: "default",
            role: "requested",
            association_milligrades: 900,
            claim: "unknown",
            explanation_ids: [],
            navigation: {
              contract: "native-query-navigation.v1",
              query_digest: DIGEST_A,
              view: "original",
              operator: "source_lexical",
              ordinal: 0,
              reference: "ref-40-80",
              location: { start_byte: 45, end_byte: 70 },
              evidence_variant: { condition: 0, support_span: { start_byte: 40, end_byte: 80 } }
            }
          }
        ],
        completeness: {
          schema_version: 1,
          logical_index: "complete",
          observed_coverage: "complete",
          transport: "complete",
          payload: "complete",
          representation: "complete"
        },
        continuation: null,
        representation: {
          schema_version: 1,
          policy: "construct_index_then_page_then_payload",
          page_budget: 10,
          identity_tie_break: "serialization",
          disclosure_codec: "literal"
        }
      },
      results: [
        {
          object_kind: "source_evidence",
          target: {
            kind: "source_evidence",
            workspace_id: "ws-secret",
            root_kind: "source_record",
            root_id: "root-a",
            source_version: "v1",
            content_digest: DIGEST_A,
            evidence_object_id: null,
            span: {
              content_start: 0,
              content_end: 40,
              retained_extent: "body",
              content_complete: false,
              original_complete: true
            }
          },
          relevance_score: 0.9,
          content_preview: "Bytes 0..40",
          evidence_pointers: [],
          hypothesis_id: "h0",
          output_binding: "default",
          selection_reason: "Requested",
          source_channels: ["conditional_field"],
          score_factors: { activation: 0.9, relevance: 0.9 },
          budget_state: {
            token_estimate: 10, max_entries: 10, max_total_tokens: 2000,
            remaining_entries: 9, remaining_tokens: 1990, within_budget: true
          },
          source_time: TIME_A,
          source_disclosure: FULL_DISCLOSURE_A
        }
      ]
    });
    const compact = projectCompactRecallResponse(wire);
    expect(compact.results[0]!.match).toBeUndefined();
    expect(compact.results[0]!.support).toBeUndefined();
  });

  it("strictly validates label-addressed compact source results and member_index lines while rejecting invalid shapes", () => {
    const conditionalSupportDisclosure = [
      1, "original_body", "checked_record", null, CLOCK, TIME_A,
      { kind: "open", from: TIME_A.at }, "within_interval",
      { kind: "conditional_support", qualification: "not_world_claim" }
    ] as const;

    const validLabelCompact = SoulMemorySearchCompactResponseSchema.parse({
      response_view: "compact",
      delivery_id: "delivery_label_only",
      total_count: 2,
      results: [
        {
          rank: 1,
          label: "R01",
          object_kind: "source_evidence",
          text: "User: We visited Lantern Archive.",
          source_time: TIME_A,
          source_disclosure: FULL_DISCLOSURE_A
        },
        {
          rank: 2,
          label: "R02",
          object_kind: "semantic_proof",
          text: "Assistant: Vault 3.",
          source_time: TIME_A,
          source_disclosure: conditionalSupportDisclosure
        }
      ],
      member_index: [
        {
          label: "R03",
          date: "2026-05-03",
          line: "Next round summary",
          producer: "source-statements-v1",
          in_pool: true
        }
      ]
    });
    expect(validLabelCompact.results[0]!.label).toBe("R01");
    expect(validLabelCompact.member_index?.[0]?.label).toBe("R03");

    // Rejects missing source_disclosure on label-addressed source_evidence.
    expect(SoulMemorySearchCompactResponseSchema.safeParse({
      response_view: "compact",
      delivery_id: "delivery_label_no_disc",
      total_count: 1,
      results: [{ rank: 1, label: "R01", object_kind: "source_evidence", text: "No disclosure" }]
    }).success).toBe(false);

    // Rejects contradicting proof_use on label-addressed source_evidence and semantic_proof.
    expect(SoulMemorySearchCompactResponseSchema.safeParse({
      response_view: "compact",
      delivery_id: "delivery_label_bad_proof",
      total_count: 1,
      results: [{
        rank: 1,
        label: "R01",
        object_kind: "source_evidence",
        text: "Bad proof_use",
        source_time: TIME_A,
        source_disclosure: conditionalSupportDisclosure
      }]
    }).success).toBe(false);
    expect(SoulMemorySearchCompactResponseSchema.safeParse({
      response_view: "compact",
      delivery_id: "delivery_label_bad_sem_proof",
      total_count: 1,
      results: [{
        rank: 1,
        label: "R01",
        object_kind: "semantic_proof",
        text: "Bad source_only on semantic_proof",
        source_time: TIME_A,
        source_disclosure: FULL_DISCLOSURE_A
      }]
    }).success).toBe(false);

    // Rejects object_id on label-addressed source result, target mixing, label on memory_entry, and workspace_id.
    expect(SoulMemorySearchCompactResponseSchema.safeParse({
      response_view: "compact",
      delivery_id: "delivery_label_obj_id",
      total_count: 1,
      results: [{
        rank: 1,
        label: "R01",
        object_id: "minted-1",
        object_kind: "source_evidence",
        text: "Bad object_id",
        source_time: TIME_A,
        source_disclosure: FULL_DISCLOSURE_A
      }]
    }).success).toBe(false);
    expect(SoulMemorySearchCompactResponseSchema.safeParse({
      response_view: "compact",
      delivery_id: "delivery_label_mem_target",
      total_count: 1,
      results: [{
        rank: 1,
        label: "R01",
        object_kind: "source_evidence",
        target: { kind: "memory_entry", object_id: "mem-1", source_revision: "rev-1" },
        text: "Mixed target",
        source_time: TIME_A,
        source_disclosure: FULL_DISCLOSURE_A
      }]
    }).success).toBe(false);
    expect(SoulMemorySearchCompactResponseSchema.safeParse({
      response_view: "compact",
      delivery_id: "delivery_label_on_mem",
      total_count: 1,
      results: [{
        rank: 1,
        label: "R01",
        object_id: "mem-1",
        object_kind: "memory_entry",
        target: { kind: "memory_entry", object_id: "mem-1", source_revision: "rev-1" },
        text: "Label on memory_entry"
      }]
    }).success).toBe(false);
    // Rejects duplicate labels and colliding labels, rows with both label and source_target,
    // and accepts a 1,000-row wire page projecting R01..R1000.
    expect(SoulMemorySearchCompactResponseSchema.safeParse({
      response_view: "compact",
      delivery_id: "delivery_label_and_source_target",
      total_count: 1,
      results: [{
        rank: 1,
        label: "R01",
        object_kind: "source_evidence",
        text: "Both label and source_target",
        source_target: {
          root_kind: "source_record",
          root_id: "root-a",
          source_version: "v1",
          content_digest: DIGEST_A
        },
        source_time: TIME_A,
        source_disclosure: FULL_DISCLOSURE_A
      }]
    }).success).toBe(false);

    expect(SoulMemorySearchCompactResponseSchema.safeParse({
      response_view: "compact",
      delivery_id: "delivery_dup_results_label",
      total_count: 2,
      results: [
        {
          rank: 1,
          label: "R01",
          object_kind: "source_evidence",
          text: "First",
          source_time: TIME_A,
          source_disclosure: FULL_DISCLOSURE_A
        },
        {
          rank: 2,
          label: "R01",
          object_kind: "source_evidence",
          text: "Second duplicate",
          source_time: TIME_A,
          source_disclosure: FULL_DISCLOSURE_A
        }
      ]
    }).success).toBe(false);

    expect(SoulMemorySearchCompactResponseSchema.safeParse({
      response_view: "compact",
      delivery_id: "delivery_colliding_member_label",
      total_count: 2,
      results: [{
        rank: 1,
        label: "R01",
        object_kind: "source_evidence",
        text: "Ranked",
        source_time: TIME_A,
        source_disclosure: FULL_DISCLOSURE_A
      }],
      member_index: [{
        label: "R01",
        date: null,
        line: "Colliding member_index label",
        producer: "first-message",
        in_pool: true
      }]
    }).success).toBe(false);

    expect(SoulMemorySearchCompactResponseSchema.safeParse({
      response_view: "compact",
      delivery_id: "delivery_dup_member_label",
      total_count: 0,
      results: [],
      member_index: [
        { label: "R10", date: null, line: "M1", producer: "first-message", in_pool: true },
        { label: "R10", date: null, line: "M2", producer: "first-message", in_pool: false }
      ]
    }).success).toBe(false);

    // 1,000-row wire page projects R01..R1000 and validates cleanly.
    const thousandWire = SoulMemorySearchResponseWireSchema.parse({
      delivery_id: "delivery_1000",
      total_count: 1000,
      results: Array.from({ length: 1000 }, (_, i) => ({
        object_kind: "source_evidence",
        target: {
          kind: "source_evidence" as const,
          workspace_id: "ws-secret",
          root_kind: "source_record" as const,
          root_id: `root-${i + 1}`,
          source_version: "v1",
          content_digest: DIGEST_A,
          evidence_object_id: null
        },
        relevance_score: 0.5,
        content_preview: `Preview ${i + 1}`,
        evidence_pointers: [],
        selection_reason: "Requested",
        source_channels: ["conditional_field"],
        score_factors: { activation: 0.5, relevance: 0.5 },
        budget_state: {
          token_estimate: 10, max_entries: 1000, max_total_tokens: 100000,
          remaining_entries: 999 - i, remaining_tokens: 90000, within_budget: true
        },
        source_time: TIME_A,
        source_disclosure: FULL_DISCLOSURE_A
      }))
    });
    const compactThousand = projectCompactRecallResponse(thousandWire);
    expect(compactThousand.results).toHaveLength(1000);
    expect(compactThousand.results[999]!.label).toBe("R1000");
    expect(SoulOpenPointerRequestSchema.parse({
      delivery_id: compactThousand.delivery_id,
      label: "R1000"
    })).toEqual({ delivery_id: compactThousand.delivery_id, label: "R1000" });
    expect(RecallMemberIndexLineSchema.parse({
      label: "R1001",
      root_id: "root-1001",
      date: null,
      line: "Member 1001",
      producer: "first-message",
      in_pool: false
    }).label).toBe("R1001");

    // Delivery-label payload_continuation mode validation & mutual exclusion.
    const labelCont = SoulMemorySearchRequestSchema.parse({
      query: "hello",
      continuation: CONTINUATION,
      response_view: "compact",
      payload_continuation: {
        schema_version: 1,
        purpose: "payload_expansion",
        delivery_id: "delivery_1000",
        label: "R1000",
        start_offset: 12,
        byte_budget: 256
      }
    });
    expect(DeliveryLabelPayloadContinuationRequestSchema.parse(labelCont.payload_continuation)).toEqual({
      schema_version: 1,
      purpose: "payload_expansion",
      delivery_id: "delivery_1000",
      label: "R1000",
      start_offset: 12,
      byte_budget: 256
    });
    for (const invalidLabelCont of [
      { schema_version: 1, purpose: "payload_expansion", delivery_id: "delivery_1", start_offset: 0 },
      { schema_version: 1, purpose: "payload_expansion", label: "R01", start_offset: 0 },
      {
        schema_version: 1,
        purpose: "payload_expansion",
        delivery_id: "delivery_1",
        label: "R01",
        source_target: { root_kind: "source_record", root_id: "r1", source_version: "v1", content_digest: DIGEST_A }
      },
      {
        schema_version: 1,
        purpose: "payload_expansion",
        delivery_id: "delivery_1",
        label: "R01",
        target: {
          kind: "source_evidence",
          workspace_id: "ws-1",
          root_kind: "source_record",
          root_id: "r1",
          source_version: "v1",
          content_digest: DIGEST_A,
          evidence_object_id: null
        }
      }
    ]) {
      expect(SoulMemorySearchRequestSchema.safeParse({
        query: "hello",
        continuation: CONTINUATION,
        payload_continuation: invalidLabelCont
      }).success).toBe(false);
    }

    expect(SoulMemorySearchCompactResponseSchema.safeParse({
      response_view: "compact",
      delivery_id: "delivery_label_ws",
      total_count: 0,
      results: [],
      member_index: [{
        label: "R03",
        workspace_id: "ws-leak",
        date: null,
        line: "Leak",
        producer: "first-message",
        in_pool: false
      }]
    }).success).toBe(false);
  });
});
