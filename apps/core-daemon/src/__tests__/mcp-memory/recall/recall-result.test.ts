import { describe, expect, it } from "vitest";
import {
  encodeSourceDisclosure, MemorySearchResultSchema,
  SoulMemorySearchRequestSchema,
  SoulMemorySearchResponseSchema,
  SourceLookupReasonsSchema,
  SourceSemanticResourceLedger,
  indexEntryCacheKey,
  sourceIndexEntry,
  type InformationIndex
} from "@do-soul/alaya-protocol";
import {
  RECALL_PROTOCOL_VERSION_INCOMPATIBLE_MESSAGE,
  RECALL_SOURCE_EVIDENCE_INCOMPATIBLE_MESSAGE,
  encodeIndexResults, frameEncodedIndex,
  encodeRecallResult,
  capableRecallConsumerDeclaration
} from "@do-soul/alaya-core";
import { createRecallHandler } from "../../../mcp-memory/recall/recall-usage-handlers.js";
import { createMcpMemoryToolHandler } from "../../../mcp-memory/tool/tool-handler.js";
import {
  prepareRecallAcknowledgmentPreviews,
  resolveMcpDegradationReason,
  selectRecallMcpHonestyDiagnostics
} from "../../../mcp-memory/recall/recall-result.js";

import { capableRecallRequest, context, createDeps, stubRecallIndex } from "../tool/mcp-memory-tool-handler-fixture.js";

function memoryEntry(objectId = "memory-1") {
  return stubRecallIndex([objectId]).entries[0]!;
}

describe("conditional-field result encoding", () => {
  it("borrows the prepared keys only for the same slot order and acknowledges each issued preview", () => {
    const index = stubRecallIndex(["left", "right"]);
    const keys = index.entries.map(indexEntryCacheKey);
    const previews = new Map([[keys[0]!, "left body"], [keys[1]!, "right body"]]);
    const meter = (bytes: number) => new SourceSemanticResourceLedger({ work_units: 1000, memory_bytes: bytes });
    const rows = ["left body", "right body"].map(content_preview => ({ payload_available: true, content_preview }));
    const prepared = { entries: index.entries, candidates: rows, previews };
    expect(prepareRecallAcknowledgmentPreviews(index, rows, meter(0), prepared)).toBe(previews);
    const clipped = [{ payload_available: false, content_preview: "" }, { payload_available: true, content_preview: "right" }];
    expect([...prepareRecallAcknowledgmentPreviews(index, clipped, meter(128), prepared)]).toEqual([[keys[1], "right"]]);
    const reordered = { ...index, entries: [...index.entries].reverse() };
    expect(() => prepareRecallAcknowledgmentPreviews(reordered, clipped, meter(128), prepared)).toThrow();
    expect([...prepareRecallAcknowledgmentPreviews(reordered, clipped, meter(8192), prepared)]).toEqual([[keys[0], "right"]]);
  });

  it.each(["literal", "unavailable", "historical"] as const)(
    "preserves %s payload state through the Core encoder, MCP dispatch, and delivery acknowledgment", async mode => {
      const entry = sourceIndexEntry({ workspace_id: context.workspaceId, root_kind: "source_record", root_id: "marker-source",
        source_version: "v1", content_digest: `sha256:${"a".repeat(64)}`, evidence_object_id: null,
        association_milligrades: 500, hypothesis_id: "h0", output_binding: "source", program_state: "matched", time_state: "current" });
      const index = { ...stubRecallIndex([]), as_of: "2026-09-25T00:00:00Z", entries: [entry] };
      const key = indexEntryCacheKey(entry);
      const result = encodeRecallResult(index, mode === "unavailable" ? new Map() : new Map([[key, "[payload omitted]"]]));
      if (mode === "historical") Reflect.deleteProperty(result.candidates[0]!, "payload_available");
      const acknowledged: ReadonlyMap<string, string>[] = [];
      const deps = createDeps();
      deps.recallService.recall = async () => ({ ...result,
        acknowledge_delivery: async (_issued: InformationIndex, captured: ReadonlyMap<string, string>) => { acknowledged.push(captured); } });
      const handler = createMcpMemoryToolHandler(deps);
      const delivered = await handler.call({ toolName: "soul.recall", context, arguments: capableRecallRequest({
        query: "marker", scope_class: null, dimension: null, domain_tags: null, max_results: 1
      }) });
      if (!delivered.ok) throw new Error(JSON.stringify(delivered.error));
      const response = SoulMemorySearchResponseSchema.parse(delivered.output);
      expect(response.results[0]).toMatchObject({ content_preview: "[payload omitted]", payload_available: mode !== "unavailable" });
      expect(response.index?.completeness.payload).toBe(mode === "unavailable" ? "omitted" : "complete");
      expect([...acknowledged[0]!.entries()]).toEqual(mode === "unavailable" ? [] : [[key, "[payload omitted]"]]);
    }
  );

  it("keeps original text, disclosure, and later rows ahead of optional lookup diagnostics", () => {
    const sources = ["first", "second"].map((rootId) => sourceIndexEntry({
      workspace_id: "ws", root_kind: "source_record", root_id: rootId,
      source_version: "v1", content_digest: `sha256:${"a".repeat(64)}`, evidence_object_id: null,
      association_milligrades: 1000, hypothesis_id: "h0", output_binding: "source-evidence",
      role: "requested", claim: "unknown", explanation_ids: []
    }));
    const index = { ...stubRecallIndex([]), as_of: "2026-09-25T00:00:00Z", entries: sources,
      representation: { ...stubRecallIndex([]).representation, page_budget: 2 } };
    const disclosure = encodeSourceDisclosure({ material_kind: "original_body", source_binding: "checked_record",
      evaluated_as_of: "2026-09-25T00:00:00Z", validity: { kind: "unknown", reason: "not_recorded" },
      temporal_state: "unknown", proof_use: { kind: "source_only", qualification: "not_current_proof" } });
    const previews = new Map(sources.map((source, offset) => [indexEntryCacheKey(source),
      `Exact ${offset === 0 ? "first" : "second"} original bytes.`]));
    const reason = (predicate_key: string) => SourceLookupReasonsSchema.parse([{
      kind: "proposal", predicate_key, arguments: [], qualifiers: [], candidate_id: "candidate",
      context_id: "context", source_target: sources[0]!.target
    }]);
    const firstKey = indexEntryCacheKey(sources[0]!);
    const secondKey = indexEntryCacheKey(sources[1]!);
    const metadata = { [firstKey]: { source_disclosure: disclosure, source_lookup_reasons: reason("p".repeat(1300)) },
      [secondKey]: { source_disclosure: disclosure } };
    const results = encodeIndexResults(index, previews, 2_000, metadata);
    expect(results).toHaveLength(2);
    expect(results.map((row) => row.content_preview)).toEqual([...previews.values()]);
    expect(results.map((row) => row.source_disclosure)).toEqual([disclosure, disclosure]);
    expect(results[0]?.source_lookup_reasons).toBeUndefined();
    expect(results[1]?.target).toEqual(sources[1]?.target);
    expect(encodeIndexResults(index, previews, 2_000, {
      ...metadata, [firstKey]: { source_disclosure: disclosure, source_lookup_reasons: reason("use") }
    })[0]?.source_lookup_reasons).toEqual(reason("use"));
  });

  it("binds a clipped source span to final UTF-8 exposure", () => {
    const root = sourceIndexEntry({ workspace_id: "ws", root_kind: "source_record", root_id: "root",
      source_version: "v1", content_digest: `sha256:${"a".repeat(64)}`, evidence_object_id: null,
      association_milligrades: 1000, hypothesis_id: "h0", output_binding: "default", program_state: "accepting", time_state: "now" });
    const entry = { ...root, target: { ...root.target,
      span: { content_start: 0, content_end: 8, content_complete: true, original_complete: true, retained_extent: "body" as const } } };
    const index = { ...stubRecallIndex([]), as_of: "2026-09-25T00:00:00Z", entries: [entry] };
    const disclosure = encodeSourceDisclosure({ material_kind: "original_body", source_binding: "checked_record",
      evaluated_as_of: "2026-09-25T00:00:00Z", validity: { kind: "unknown", reason: "not_recorded" },
      temporal_state: "unknown", proof_use: { kind: "source_only", qualification: "not_current_proof" } });
    const disclosureBytes = Buffer.byteLength(JSON.stringify({ source_disclosure: disclosure }));
    const results = encodeIndexResults(index, new Map([[indexEntryCacheKey(entry), "😀😀"]]), disclosureBytes + 4,
      { [indexEntryCacheKey(entry)]: { source_disclosure: disclosure } });
    expect(results[0]?.content_preview).toBe("😀");
    expect(results[0]?.target).toMatchObject({ span: { content_start: 0,
      content_end: Buffer.byteLength(results[0]!.content_preview), content_complete: false } });
    const framed = frameEncodedIndex(index, results);
    expect(framed.entries[0]?.target).toEqual(results[0]?.target);
    expect(framed.completeness.payload).toBe("partial");
    const omittedBytes = Buffer.byteLength("[payload omitted]");
    const omitted = encodeIndexResults(index, new Map(), disclosureBytes + omittedBytes,
      { [indexEntryCacheKey(entry)]: { source_disclosure: disclosure } });
    expect(omitted[0]).toMatchObject({ content_preview: "[payload omitted]",
      budget_state: { token_estimate: disclosureBytes + omittedBytes, remaining_tokens: 0 },
      source_disclosure: disclosure });
  });
  it("rejects a missing authoritative index before recording any delivery", async () => {
    const deps = createDeps();
    const recall = deps.recallService.recall;
    deps.recallService.recall = async (input) => {
      const malformed = { ...await recall(input) };
      Reflect.deleteProperty(malformed, "index");
      return malformed;
    };
    const handler = createRecallHandler({
      deps,
      now: () => "2026-09-08T00:00:00.000Z",
      generateId: () => "00000000-0000-4000-8000-000000000001",
      warn: () => undefined
    });
    await expect(handler(SoulMemorySearchRequestSchema.parse({
      query: "needle", max_results: 5, scope_class: null, dimension: null, domain_tags: null,
      ...capableRecallConsumerDeclaration()
    }), context)).rejects.toThrow(/requires an authoritative index/);
    expect(deps.trustStateRecorder.recordDelivery).not.toHaveBeenCalled();
  });

  it("encodes only the authoritative index in product order", () => {
    const index = {
      ...stubRecallIndex([]),
      entries: [{
        ...memoryEntry(),
        association_milligrades: 500,
        role: "requested" as const,
        hypothesis_id: "h1",
        program_state: "accepting",
        time_state: "present",
        output_binding: "memory-1"
      }],
      representation: { ...stubRecallIndex([]).representation, page_budget: 1 }
    };
    const results = encodeIndexResults(index, new Map([["memory-1", "Recall content"]]));
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      object_id: "memory-1",
      hypothesis_id: "h1",
      program_state: "accepting",
      time_state: "present",
      output_binding: "memory-1",
      source_channels: ["conditional_field"],
      evidence_pointers: []
    });
    expect(results[0]?.selection_reason).not.toContain("fusion");
    expect(frameEncodedIndex(index, results)).toBe(index);
  });

  it("preserves the index and exposes payload omission when encoding cannot fit", () => {
    const index = {
      ...stubRecallIndex([]),
      entries: [{
        ...memoryEntry(),
        hypothesis_id: "h1",
        output_binding: "memory-1",
        role: "requested" as const,
        association_milligrades: 500,
        program_state: "accepting",
        time_state: "present"
      }],
      representation: { ...stubRecallIndex([]).representation, page_budget: 1 }
    };
    const omittedBytes = Buffer.byteLength("[payload omitted]");
    const results = encodeIndexResults(index, new Map(), omittedBytes);
    expect(results).toHaveLength(1);
    expect(results[0]?.object_id).toBe(index.entries[0]?.object_id);
    expect(results[0]?.content_preview).toBe("[payload omitted]");
    expect(frameEncodedIndex(index, results).entries).toEqual(index.entries);
    expect(frameEncodedIndex(index, results).completeness.payload).toBe("omitted");
    const dropped = encodeIndexResults(index, new Map([["memory-1", "too large"]]), 1);
    expect(dropped).toEqual([]);
    expect(frameEncodedIndex(index, dropped).entries).toEqual(index.entries);
    expect(frameEncodedIndex(index, dropped).completeness.payload).toBe("omitted");
  });

  it("truncates the first preview to fit remaining tokens instead of omitting the row", () => {
    const index = {
      ...stubRecallIndex([]),
      entries: [{
        ...memoryEntry(),
        hypothesis_id: "h1",
        output_binding: "memory-1",
        role: "requested" as const,
        association_milligrades: 500,
        program_state: "accepting",
        time_state: "present"
      }],
      representation: { ...stubRecallIndex([]).representation, page_budget: 1 }
    };
    const preview = "x".repeat(3_000);
    const results = encodeIndexResults(index, new Map([["memory-1", preview]]), 2_000);
    expect(results).toHaveLength(1);
    expect(results[0]?.object_id).toBe("memory-1");
    expect(results[0]?.content_preview.length).toBeGreaterThanOrEqual(1);
    expect(results[0]?.content_preview.length).toBeLessThan(preview.length);
    expect(results[0]?.budget_state.within_budget).toBe(true);
    expect(results[0]?.budget_state.token_estimate).toBeLessThanOrEqual(2_000);
    expect(Buffer.byteLength(results[0]!.content_preview, "utf8")).toBeLessThanOrEqual(2_000);
    expect(frameEncodedIndex(index, results).entries).toEqual(index.entries);
  });

  it("encodes a source-record-only index row with its native target and no fake memory id", () => {
    const digest = `sha256:${"a".repeat(64)}`;
    const entry = sourceIndexEntry({
      workspace_id: "ws",
      root_kind: "source_record",
      root_id: "rec-1",
      source_version: "v1",
      content_digest: digest,
      evidence_object_id: null,
      association_milligrades: 700,
      hypothesis_id: "h1",
      output_binding: "default",
      program_state: "accepting",
      time_state: "present"
    });
    const index = {
      ...stubRecallIndex([]),
      as_of: "2026-09-25T00:00:00Z",
      entries: [entry],
      representation: { ...stubRecallIndex([]).representation, page_budget: 1 }
    };
    const results = encodeIndexResults(index, new Map([[
      // keyed by canonical identity in production; object_id fallback must not invent a memory id
      "rec-1",
      "quoted source excerpt"
    ]]));
    expect(results).toHaveLength(1);
    const parsed = MemorySearchResultSchema.parse(results[0]);
    expect(parsed.object_kind).toBe("source_evidence");
    expect(parsed.object_id).toBeUndefined();
    expect(parsed.target).toEqual(entry.target);
    expect(parsed.object_kind).not.toBe("memory_entry");
    const tooTight = encodeIndexResults(index, new Map([["rec-1", "quoted source excerpt"]]), 8);
    expect(tooTight).toEqual([]);
    expect(frameEncodedIndex(index, tooTight).completeness.payload).toBe("omitted");
  });

  it("executes plain MCP mixed recall without capability headers and rejects explicit incompatibilities before execute", async () => {
    const deps = createDeps();
    const handler = createRecallHandler({
      deps,
      now: () => "2026-09-08T00:00:00.000Z",
      generateId: () => "00000000-0000-4000-8000-000000000001",
      warn: () => undefined
    });
    const plainToolHandler = createMcpMemoryToolHandler(deps);
    const plainToolResult = await plainToolHandler.call({
      toolName: "soul.recall",
      arguments: { query: "needle", max_results: 5, scope_class: null, dimension: null, domain_tags: null },
      context
    });
    expect(plainToolResult.ok).toBe(true);
    expect(deps.recallService.recall).toHaveBeenCalledTimes(1);

    (deps.recallService.recall as ReturnType<typeof vi.fn>).mockClear();
    await expect(handler(SoulMemorySearchRequestSchema.parse({
      query: "needle", max_results: 5, scope_class: null, dimension: null, domain_tags: null,
      supports_source_evidence: false
    }), context)).rejects.toThrow(RECALL_SOURCE_EVIDENCE_INCOMPATIBLE_MESSAGE);
    await expect(handler(SoulMemorySearchRequestSchema.parse({
      query: "needle", max_results: 5, scope_class: null, dimension: null, domain_tags: null,
      supported_result_kinds: ["memory_entry"]
    }), context)).rejects.toThrow(RECALL_SOURCE_EVIDENCE_INCOMPATIBLE_MESSAGE);
    await expect(handler(SoulMemorySearchRequestSchema.parse({
      query: "needle", max_results: 5, scope_class: null, dimension: null, domain_tags: null,
      protocol_version: 2
    }), context)).rejects.toThrow(RECALL_PROTOCOL_VERSION_INCOMPATIBLE_MESSAGE);
    expect(deps.recallService.recall).not.toHaveBeenCalled();
  });

  it("executes mixed recall when the consumer declares source_evidence support", async () => {
    const deps = createDeps();
    const handler = createRecallHandler({
      deps,
      now: () => "2026-09-08T00:00:00.000Z",
      generateId: () => "00000000-0000-4000-8000-000000000001",
      warn: () => undefined
    });
    const response = await handler(SoulMemorySearchRequestSchema.parse({
      query: "needle",
      max_results: 5,
      scope_class: null,
      dimension: null,
      domain_tags: null,
      ...capableRecallConsumerDeclaration()
    }), context);
    expect(deps.recallService.recall).toHaveBeenCalled();
    expect(response.results.every((row) => row.object_kind === "memory_entry" || row.object_kind === "source_evidence"))
      .toBe(true);
  });

  it("allows explicit memory_only without source_evidence support", async () => {
    const deps = createDeps();
    const handler = createRecallHandler({
      deps,
      now: () => "2026-09-08T00:00:00.000Z",
      generateId: () => "00000000-0000-4000-8000-000000000001",
      warn: () => undefined
    });
    await handler(SoulMemorySearchRequestSchema.parse({
      query: "needle",
      max_results: 5,
      scope_class: null,
      dimension: null,
      domain_tags: null,
      result_kind_view: "memory_only"
    }), context);
    expect(deps.recallService.recall).toHaveBeenCalledWith(
      expect.objectContaining({ result_kind_view: "memory_only" })
    );
  });
});

describe("resolveMcpDegradationReason", () => {
  it("maps provider_missing and no_stored_vectors to non-null MCP degradation_reason", () => {
    expect(
      resolveMcpDegradationReason(
        {
          diagnostics: {
            embedding_supplement_status: "provider_missing"
          }
        },
        false
      )
    ).toBe("provider_missing");

    expect(
      resolveMcpDegradationReason(
        {
          diagnostics: {
            embedding_supplement_status: "not_attempted",
            provider_degradation_reason: "no_stored_vectors"
          }
        },
        false
      )
    ).toBe("no_stored_vectors");
  });

  it("maps provider unavailable/failed diagnostics without leaving null", () => {
    expect(
      resolveMcpDegradationReason(
        {
          diagnostics: {
            embedding_supplement_status: "requested",
            provider_degradation_reason: "provider_unavailable"
          }
        },
        false
      )
    ).toBe("provider_unavailable");

    expect(
      resolveMcpDegradationReason(
        {
          diagnostics: {
            embedding_supplement_status: "requested",
            embedding_provider_status: "provider_failed"
          }
        },
        false
      )
    ).toBe("provider_failed");
  });

  it("maps query_embedding_unusable to MCP provider_failed instead of null", () => {
    expect(
      resolveMcpDegradationReason(
        {
          diagnostics: {
            embedding_supplement_status: "requested",
            embedding_provider_status: "query_embedding_unusable",
            provider_degradation_reason: "query_embedding_unusable"
          }
        },
        false
      )
    ).toBe("provider_failed");

    expect(
      resolveMcpDegradationReason(
        {
          diagnostics: {
            embedding_supplement_status: "requested",
            embedding_provider_status: "query_embedding_unusable"
          }
        },
        false
      )
    ).toBe("provider_failed");
  });

  it("does not invent degradation when embedding was intentionally disabled", () => {
    expect(
      resolveMcpDegradationReason(
        {
          diagnostics: {
            embedding_supplement_status: "disabled",
            embedding_provider_status: "provider_not_requested",
            provider_degradation_reason: null
          }
        },
        false
      )
    ).toBeNull();
  });

  it("does not invent provider_unavailable from provider_warmup_pending when embedding is disabled", () => {
    expect(
      resolveMcpDegradationReason(
        {
          diagnostics: {
            embedding_supplement_status: "disabled",
            provider_degradation_reason: "provider_warmup_pending"
          }
        },
        false
      )
    ).toBeNull();
  });

  it("still surfaces hard embedding failures when supplement status is disabled", () => {
    expect(
      resolveMcpDegradationReason(
        {
          diagnostics: {
            embedding_supplement_status: "disabled",
            provider_degradation_reason: "query_embedding_failed"
          }
        },
        false
      )
    ).toBe("provider_failed");
  });

  it("does not invent MCP degradation_reason for unknown provider_degradation_reason strings", () => {
    expect(
      resolveMcpDegradationReason(
        {
          diagnostics: {
            embedding_supplement_status: "requested",
            provider_degradation_reason: "totally_unknown_diagnostic"
          }
        },
        false
      )
    ).toBeNull();
  });

  it("preserves cascade degradation_reason over embedding mapping", () => {
    expect(
      resolveMcpDegradationReason(
        {
          degradation_reason: "cold_cascade_engaged",
          diagnostics: {
            embedding_supplement_status: "provider_missing"
          }
        },
        false
      )
    ).toBe("cold_cascade_engaged");
  });

  it("emits schema-valid SoulMemorySearchResponse degradation_reason values", () => {
    for (const reason of [
      "provider_missing",
      "provider_unavailable",
      "provider_failed",
      "no_stored_vectors"
    ] as const) {
      const parsed = SoulMemorySearchResponseSchema.parse({
        delivery_id: "delivery-1",
        results: [],
        total_count: 0,
        degradation_reason: reason
      });
      expect(parsed.degradation_reason).toBe(reason);
    }
  });
});

describe("selectRecallMcpHonestyDiagnostics", () => {
  it("keeps embedding honesty fields and drops candidate dumps", () => {
    const honesty = selectRecallMcpHonestyDiagnostics({
      embedding_supplement_status: "requested",
      embedding_provider_status: "provider_ready",
      provider_degradation_reason: null,
      candidates: [{ candidate_key: "should-not-leak" }],
      fusion_breakdown: [{ candidate_key: "should-not-leak" }]
    } as Parameters<typeof selectRecallMcpHonestyDiagnostics>[0] & {
      readonly candidates: readonly unknown[];
      readonly fusion_breakdown: readonly unknown[];
    });
    expect(honesty).toEqual({
      embedding_supplement_status: "requested",
      embedding_provider_status: "provider_ready",
      provider_degradation_reason: null
    });
    expect(honesty).not.toHaveProperty("candidates");
    expect(honesty).not.toHaveProperty("fusion_breakdown");
  });

  it("returns null when recall diagnostics are absent", () => {
    expect(selectRecallMcpHonestyDiagnostics(undefined)).toBeNull();
    expect(selectRecallMcpHonestyDiagnostics(null)).toBeNull();
  });
});
