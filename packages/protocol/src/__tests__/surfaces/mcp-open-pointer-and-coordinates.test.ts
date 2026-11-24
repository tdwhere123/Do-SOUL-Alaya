import { describe, expect, it } from "vitest";
import {
  CallerQueryCoordinatesSchema,
  MemorySearchResultSchema,
  RecallMemberIndexLineSchema,
  SoulMemorySearchRequestSchema,
  SoulMemorySearchResponseWireSchema,
  SoulOpenPointerRequestSchema,
  SoulOpenPointerResponseSchema,
  SourceOpenTargetSchema,
  soulToolJsonSchemas
} from "../../surfaces/mcp-types.js";
import { deriveJsonSchema } from "../../surfaces/mcp-json-schema.js";
import { sourceDisclosure } from "../../recall/source-disclosure.js";

const DIGEST = `sha256:${"a".repeat(64)}`;
const BASE_SEARCH = {
  query: "Which café did Alice visit in May?",
  scope_class: null,
  dimension: null,
  domain_tags: null,
  max_results: 5
} as const;

describe("caller query_coordinates and open_pointer schemas", () => {
  it("accepts a query-only call and advertises the exact caller coordinate schema", () => {
    expect(SoulMemorySearchRequestSchema.parse({ query: BASE_SEARCH.query })).toEqual({
      query: BASE_SEARCH.query, scope_class: null, dimension: null, domain_tags: null,
      max_results: 10, enumeration_policy: "native_query", result_kind_view: "mixed"
    });
    expect(soulToolJsonSchemas["soul.recall"]).toMatchObject({
      required: ["query"], additionalProperties: false,
      properties: {
        scope_class: { default: null }, dimension: { default: null }, domain_tags: { default: null },
        max_results: { type: "integer", minimum: 0, maximum: 1000 }
      }
    });
    expect(
      (soulToolJsonSchemas["soul.recall"].properties as Record<string, Record<string, unknown>>).max_results
    ).not.toHaveProperty("default");
    expect(soulToolJsonSchemas["soul.recall"].properties).toHaveProperty(
      "query_coordinates", deriveJsonSchema(CallerQueryCoordinatesSchema)
    );
  });

  it("recovers bounded valid items and preserves intentionally unanchored conditions", () => {
    const interval = { start: "2026-05-01", end: "2026-05-31" };
    const anchors = ["Alice", "a", "b", "c", "d", "e", "f", "g", "h"];
    const validCondition = { statement: "Alice visited a café.", speaker: "user", anchors: anchors.slice(0, 8) };
    const unanchored = { statement: "A café was visited.", speaker: "assistant", anchors: [] };
    const result = SoulMemorySearchRequestSchema.parse({
      query: BASE_SEARCH.query,
      question_time: { intervals: [{ start: "2027-01-01", end: "2027-01-02" }] },
      query_coordinates: {
        unknown: "ignored",
        question_time: {
          interpretation_clock: "ignored",
          intervals: [{ start: "2026-05-32", end: "2026-05-31" }, null, ...Array(33).fill(interval)]
        },
        evidence_conditions: [
          { ...validCondition, speaker: "system" },
          { ...validCondition, anchors: [42, "  "] },
          { ...validCondition, anchors: [null, " Alice ", ...anchors], ignored: true },
          unanchored, unanchored, unanchored, validCondition
        ],
        evidence_relation: "derived"
      }
    });
    expect(result).not.toHaveProperty("question_time");
    expect(result.query_coordinates).toEqual({
      question_time: { intervals: Array(32).fill(interval) },
      evidence_conditions: [validCondition, unanchored, unanchored, unanchored],
      evidence_relation: "derived"
    });
  });

  it.each([null, [], "mistake", { question_time: { intervals: [{ start: "bad", end: "bad" }] } }])(
    "degrades unusable coordinates %j to raw recall",
    query_coordinates => {
      const result = SoulMemorySearchRequestSchema.parse({
        query: BASE_SEARCH.query, query_coordinates, question_time: 1, evidence_conditions: 2, evidence_relation: 3
      });
      expect(result).toEqual(SoulMemorySearchRequestSchema.parse({ query: BASE_SEARCH.query }));
    }
  );

  it.each([
    {}, { query: "q", delivery_id: "unknown" }, { query: "q", since: "bad" }, { query: "q", until: "bad" },
    { query: "q", scope_class: "unknown" }, { query: "q", dimension: "unknown" },
    ...["original_query_digest", "producer_id", "producer_version", "schema_version"].map(field => ({ query: "q", [field]: "bad" }))
  ])("keeps unrelated ingress validation strict for %j", input => {
    expect(SoulMemorySearchRequestSchema.safeParse(input).success).toBe(false);
  });

  it("rejects both coordinate channels before repairing either one", () => {
    const parsed = SoulMemorySearchRequestSchema.safeParse({
      query: BASE_SEARCH.query, query_coordinates: null, interpretation_proposal: null
    });
    expect(parsed.error?.issues).toEqual([{
      code: "custom", path: ["query_coordinates"],
      message: "query_coordinates and interpretation_proposal cannot both be provided."
    }]);
  });

  it("keeps replay packet fields and the surrounding replay request strict", () => {
    const interpretation_proposal = {
      schema_version: 1,
      original_query_digest: DIGEST,
      producer_id: "alaya.query.question-time.v1",
      question_time: {
        interpretation_clock: "2026-06-01T00:00:00Z",
        intervals: [{ start: "2026-05-01", end: "2026-05-31" }]
      }
    };
    const request = { query: BASE_SEARCH.query, interpretation_proposal };
    expect(SoulMemorySearchRequestSchema.safeParse(request).success).toBe(true);
    expect(SoulMemorySearchRequestSchema.safeParse({ ...request, question_time: {} }).success).toBe(false);
    expect(SoulMemorySearchRequestSchema.safeParse({
      ...request, interpretation_proposal: { ...interpretation_proposal, unexpected: true }
    }).success).toBe(false);
  });

  it("accepts query_coordinates without sha256 or interpretation_clock and rejects simultaneous interpretation_proposal", () => {
    const parsed = SoulMemorySearchRequestSchema.parse({
      ...BASE_SEARCH,
      query_coordinates: {
        question_time: { intervals: [{ start: "2026-05-01", end: "2026-05-31" }] },
        evidence_conditions: [{ statement: "Alice visited a café.", speaker: "user", anchors: ["Alice"] }],
        evidence_relation: "derived"
      }
    });
    expect(parsed.query_coordinates?.question_time?.intervals).toHaveLength(1);
    expect(
      SoulMemorySearchRequestSchema.safeParse({
        ...BASE_SEARCH,
        query_coordinates: { question_time: { intervals: [{ start: "2026-05-01", end: "2026-05-31" }] } },
        interpretation_proposal: {
          schema_version: 1,
          original_query_digest: DIGEST,
          producer_id: "alaya.query.question-time.v1"
        }
      }).success
    ).toBe(false);
  });

  it("keeps RecallMemberIndexLine backward-compatible and forbids workspace_id on source_target", () => {
    const legacyLine = {
      label: "R06",
      root_id: "rec-1",
      date: "2026-05-01",
      line: "Alice visited Café Lumière",
      producer: "first-message" as const,
      statement_ids: [],
      in_pool: false
    };
    expect(RecallMemberIndexLineSchema.parse(legacyLine)).toEqual(legacyLine);
    const withTarget = {
      ...legacyLine,
      source_target: {
        root_kind: "source_record" as const,
        root_id: "rec-1",
        source_version: "v1",
        content_digest: DIGEST,
        evidence_object_id: null
      }
    };
    expect(RecallMemberIndexLineSchema.parse(withTarget)).toEqual(withTarget);
    expect(
      RecallMemberIndexLineSchema.safeParse({
        ...legacyLine,
        source_target: { ...withTarget.source_target, workspace_id: "ws-foreign" }
      }).success
    ).toBe(false);
  });

  it("extends SoulOpenPointerRequestSchema without default keys on object_id", () => {
    expect(SoulOpenPointerRequestSchema.parse({ object_id: "mem-1" })).toEqual({ object_id: "mem-1" });
    expect(SoulOpenPointerRequestSchema.safeParse({}).success).toBe(false);
    const sourceTarget = {
      root_kind: "source_record" as const,
      root_id: "rec-1",
      source_version: "v1",
      content_digest: DIGEST,
      evidence_object_id: null
    };
    expect(
      SoulOpenPointerRequestSchema.safeParse({ object_id: "mem-1", source_target: sourceTarget }).success
    ).toBe(false);
    expect(
      SoulOpenPointerRequestSchema.safeParse({ object_id: "mem-1", start_offset: 0 }).success
    ).toBe(false);
    expect(
      SoulOpenPointerRequestSchema.safeParse({ object_id: "mem-1", byte_budget: 1024 }).success
    ).toBe(false);
    expect(
      SoulOpenPointerRequestSchema.safeParse({
        source_target: { ...sourceTarget, workspace_id: "ws-foreign" }
      }).success
    ).toBe(false);
    expect(
      SoulOpenPointerRequestSchema.safeParse({ source_target: sourceTarget, byte_budget: 65537 }).success
    ).toBe(false);
    expect(
      SoulOpenPointerRequestSchema.parse({ source_target: sourceTarget, start_offset: 128, byte_budget: 4096 })
    ).toEqual({ source_target: sourceTarget, start_offset: 128, byte_budget: 4096 });
  });

  it("strips only an echoed source_evidence discriminator and advertises the strict handle", () => {
    const sourceTarget = { root_kind: "source_record", root_id: "rec-1", source_version: "v1", content_digest: DIGEST };
    const echoed = { ...sourceTarget, kind: "source_evidence" };
    const nullPrototype = Object.assign(Object.create(null), echoed);
    for (const source_target of [echoed, nullPrototype]) {
      expect(SoulOpenPointerRequestSchema.parse({ source_target })).toEqual({ source_target: sourceTarget });
    }
    expect(echoed.kind).toBe("source_evidence");
    for (const source_target of [
      { ...echoed, workspace_id: "ws-foreign" },
      { ...echoed, span: {} },
      { ...echoed, unexpected: true },
      { ...echoed, kind: "memory_entry" },
      Object.assign(Object.create({ inherited: true }), echoed)
    ]) {
      expect(SoulOpenPointerRequestSchema.safeParse({ source_target }).success).toBe(false);
    }
    expect(SoulOpenPointerRequestSchema.safeParse({ object_id: "mem-1", source_target: echoed }).success).toBe(false);
    expect(
      SoulOpenPointerRequestSchema.parse({ object_id: sourceTarget.root_id, source_target: echoed, start_offset: 64, byte_budget: 2048 })
    ).toEqual({ source_target: sourceTarget, start_offset: 64, byte_budget: 2048 });
    expect(
      SoulOpenPointerRequestSchema.safeParse({
        object_id: sourceTarget.root_id,
        source_target: { ...echoed, workspace_id: "ws-foreign" }
      }).success
    ).toBe(false);
    expect(soulToolJsonSchemas["soul.open_pointer"].properties).toHaveProperty("source_target", deriveJsonSchema(SourceOpenTargetSchema));
  });

  it("handles all 7 historical conv-26 invalid shapes plus evidence_object_id normalization and strict rejections", () => {
    const baseTarget = {
      root_kind: "source_record" as const,
      root_id: "root-conv26-1",
      source_version: "v1",
      content_digest: DIGEST
    };
    const targetWithEvidence = { ...baseTarget, evidence_object_id: "ev-conv26-1" };

    // 4x object_id === source_target.content_digest -> now normalize cleanly (including with optional fields)
    const digestEchoShapes = [
      { object_id: DIGEST, source_target: baseTarget },
      { object_id: DIGEST, source_target: { ...baseTarget, kind: "source_evidence" } },
      { object_id: DIGEST, source_target: baseTarget, start_offset: 512, byte_budget: 4096 },
      { object_id: DIGEST, source_target: targetWithEvidence, adjacent_turns: 1 }
    ];
    expect(digestEchoShapes).toHaveLength(4);
    for (const shape of digestEchoShapes) {
      const parsed = SoulOpenPointerRequestSchema.parse(shape);
      expect(parsed).not.toHaveProperty("object_id");
      expect(parsed.source_target).toMatchObject(baseTarget);
    }

    // evidence_object_id echo also normalizes when non-null string; null evidence_object_id never strips "null"
    expect(
      SoulOpenPointerRequestSchema.parse({ object_id: "ev-conv26-1", source_target: targetWithEvidence })
    ).toEqual({ source_target: targetWithEvidence });
    expect(
      SoulOpenPointerRequestSchema.safeParse({
        object_id: "null",
        source_target: { ...baseTarget, evidence_object_id: null }
      }).success
    ).toBe(false);

    // 1x distinct mismatched object_id -> strictly rejected
    expect(
      SoulOpenPointerRequestSchema.safeParse({ object_id: "unrelated-other-id", source_target: baseTarget }).success
    ).toBe(false);

    // 1x workspace_id inside source_target -> strictly rejected with unrecognized_keys
    const foreignWorkspace = SoulOpenPointerRequestSchema.safeParse({
      source_target: { ...baseTarget, workspace_id: "ws-foreign" }
    });
    expect(foreignWorkspace.success).toBe(false);
    expect(foreignWorkspace.error?.issues.some((issue) => issue.code === "unrecognized_keys")).toBe(true);

    // 1x {object_id, start_offset: 0} without source_target -> strictly rejected
    const offsetWithoutTarget = SoulOpenPointerRequestSchema.safeParse({
      object_id: "mem-conv26-1",
      start_offset: 0
    });
    expect(offsetWithoutTarget.success).toBe(false);
  });

  it("forbids minted object_id on source_evidence open_pointer responses", () => {
    const validDisclosure = [
      1,
      "original_body",
      "unbound",
      null,
      "2026-05-01T00:00:00.000Z",
      { kind: "unknown", reason: "unbound" },
      { kind: "unknown", reason: "unbound" },
      "unknown",
      { kind: "source_only", qualification: "not_current_proof" }
    ] as const;
    expect(sourceDisclosure(validDisclosure).proof_use.kind).toBe("source_only");
    const span = {
      content_start: 0,
      content_end: 12,
      retained_extent: "body" as const,
      content_complete: true,
      original_complete: true
    };
    const response = {
      object_kind: "source_evidence",
      target: {
        kind: "source_evidence" as const,
        workspace_id: "ws-1",
        root_kind: "source_record" as const,
        root_id: "rec-1",
        source_version: "v1",
        content_digest: DIGEST,
        evidence_object_id: null,
        span
      },
      content: {
        object_kind: "source_evidence",
        schema_version: 1,
        content: "hello source",
        domain_tags: [],
        evidence_refs: [],
        text_disclosures: { content: validDisclosure, gist: validDisclosure },
        source_disclosure: validDisclosure,
        span
      }
    };
    expect(SoulOpenPointerResponseSchema.parse(response).object_id).toBeUndefined();
    expect(
      SoulOpenPointerResponseSchema.safeParse({ ...response, object_id: "minted-1" }).success
    ).toBe(false);
  });

  it("validates adjacent_turns bounds, compact member_index, and literal/wire source_time consistency", () => {
    const sourceTarget = {
      root_kind: "source_record" as const,
      root_id: "rec-1",
      source_version: "v1",
      content_digest: DIGEST,
      evidence_object_id: null
    };
    expect(SoulOpenPointerRequestSchema.parse({ source_target: sourceTarget, adjacent_turns: 2 }).adjacent_turns).toBe(2);
    expect(SoulOpenPointerRequestSchema.safeParse({ object_id: "mem-1", adjacent_turns: 1 }).success).toBe(false);
    expect(SoulOpenPointerRequestSchema.safeParse({ source_target: sourceTarget, adjacent_turns: 3 }).success).toBe(false);
    expect(SoulOpenPointerRequestSchema.safeParse({ source_target: sourceTarget, adjacent_turns: -1 }).success).toBe(false);

    // Mode 3: delivery_id + label addressing (allows start_offset, byte_budget, adjacent_turns)
    expect(SoulOpenPointerRequestSchema.parse({ delivery_id: "delivery_1", label: "R01" })).toEqual({
      delivery_id: "delivery_1",
      label: "R01"
    });
    expect(
      SoulOpenPointerRequestSchema.parse({
        delivery_id: "delivery_1",
        label: "R17",
        start_offset: 171,
        byte_budget: 2048,
        adjacent_turns: 2
      })
    ).toEqual({
      delivery_id: "delivery_1",
      label: "R17",
      start_offset: 171,
      byte_budget: 2048,
      adjacent_turns: 2
    });
    expect(SoulOpenPointerRequestSchema.parse({ delivery_id: "delivery_1", label: "R100" }).label).toBe("R100");
    expect(SoulOpenPointerRequestSchema.parse({ delivery_id: "delivery_1", label: "R1000" }).label).toBe("R1000");

    // Half-specified, mixed, and malformed (delivery_id, label) requests must fail strictly.
    for (const bad of [
      { delivery_id: "delivery_1" },
      { label: "R01" },
      { delivery_id: "delivery_1", label: "R01", object_id: "mem-1" },
      { delivery_id: "delivery_1", label: "R01", source_target: sourceTarget },
      { delivery_id: "delivery_1", label: "R01", object_id: sourceTarget.root_id, source_target: sourceTarget },
      { delivery_id: "delivery_1", object_id: "mem-1" },
      { label: "R01", source_target: sourceTarget },
      { delivery_id: "delivery_1", label: "R1" },
      { delivery_id: "delivery_1", label: "r01" },
      { delivery_id: "delivery_1", label: "M01" },
      { delivery_id: "delivery_1", label: "R10000" },
      { delivery_id: "", label: "R01" }
    ]) {
      expect(SoulOpenPointerRequestSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }

    const compactLine = {
      label: "R06",
      root_id: "rec-1",
      date: "2026-05-01",
      line: "Alice visited Café Lumière",
      producer: "source-statements-v1" as const,
      in_pool: false,
      source_target: sourceTarget
    };
    expect(RecallMemberIndexLineSchema.parse(compactLine)).not.toHaveProperty("statement_ids");

    const knownTime = { kind: "known" as const, at: "2026-05-01T10:00:00.000Z" };
    const knownDisclosure = [
      1,
      "original_body",
      "checked_record",
      { kind: "original_body" },
      "2026-05-01T12:00:00.000Z",
      knownTime,
      { kind: "open", from: "2026-05-01T10:00:00.000Z" },
      "within_interval",
      { kind: "source_only", qualification: "not_current_proof" }
    ] as const;
    const span = {
      content_start: 0,
      content_end: 12,
      retained_extent: "body" as const,
      content_complete: true,
      original_complete: true
    };
    const target = {
      kind: "source_evidence" as const,
      workspace_id: "ws-1",
      root_kind: "source_record" as const,
      root_id: "rec-1",
      source_version: "v1",
      content_digest: DIGEST,
      evidence_object_id: null,
      span
    };

    const searchRow = {
      object_kind: "source_evidence",
      target,
      relevance_score: 0.9,
      content_preview: "hello source",
      payload_available: true,
      source_disclosure: knownDisclosure,
      source_time: knownTime,
      evidence_pointers: [],
      hypothesis_id: "h0",
      program_state: "accepting",
      time_state: "as_of",
      output_binding: "default",
      selection_reason: "Associated at 900 milligrades; claim unknown.",
      source_channels: ["conditional_field"],
      score_factors: { activation: 0.9, relevance: 0.9 },
      budget_state: {
        token_estimate: 64,
        max_entries: 5,
        max_total_tokens: 2000,
        remaining_entries: 4,
        remaining_tokens: 1936,
        within_budget: true
      }
    };
    expect(MemorySearchResultSchema.parse(searchRow).source_time).toEqual(knownTime);
    expect(
      MemorySearchResultSchema.safeParse({
        ...searchRow,
        source_time: { kind: "unknown", reason: "not_recorded" }
      }).success
    ).toBe(false);

    const literalWire = {
      protocol_version: 1,
      delivery_id: "del-1",
      total_count: 1,
      active_constraints: [],
      active_constraints_count: null,
      degradation_reason: null,
      index: {
        schema_version: 1,
        query_id: "q-1",
        snapshot_id: DIGEST,
        result_version: "ordinary-native-field.v1",
        entries: [{
          schema_version: 1,
          target,
          hypothesis_id: "h0",
          output_binding: "default",
          role: "associated",
          association_milligrades: 900,
          claim: "unknown",
          explanation_ids: [],
          program_state: "accepting",
          time_state: "as_of"
        }],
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
          page_budget: 5,
          identity_tie_break: "serialization",
          disclosure_codec: "literal"
        }
      },
      results: [searchRow]
    };
    expect(SoulMemorySearchResponseWireSchema.parse(literalWire).results[0]?.source_time).toEqual(knownTime);
    expect(
      SoulMemorySearchResponseWireSchema.safeParse({
        ...literalWire,
        results: [{ ...searchRow, source_time: { kind: "known", at: "2026-05-02T10:00:00.000Z" } }]
      }).success
    ).toBe(false);

    const openResponse = {
      object_kind: "source_evidence",
      target,
      content: {
        object_kind: "source_evidence",
        schema_version: 1,
        content: "hello source",
        domain_tags: [],
        evidence_refs: [],
        text_disclosures: { content: knownDisclosure, gist: knownDisclosure },
        source_disclosure: knownDisclosure,
        source_time: knownTime,
        span
      },
      adjacent_context: [{
        relation: "next_round_in_session" as const,
        step: 1,
        target,
        content: "next turn",
        span,
        source_disclosure: knownDisclosure,
        source_time: knownTime
      }]
    };
    expect(SoulOpenPointerResponseSchema.parse(openResponse).adjacent_context?.[0]?.source_time).toEqual(knownTime);
    expect(
      SoulOpenPointerResponseSchema.safeParse({
        ...openResponse,
        content: { ...openResponse.content, source_time: { kind: "unknown", reason: "not_recorded" } }
      }).success
    ).toBe(false);
    expect(
      SoulOpenPointerResponseSchema.safeParse({
        ...openResponse,
        adjacent_context: [{
          ...openResponse.adjacent_context[0],
          source_time: { kind: "unknown", reason: "not_recorded" }
        }]
      }).success
    ).toBe(false);
  });
});
