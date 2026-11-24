import { expect, it } from "vitest";
import {
  accumulatePassageContext, ANSWER_SYSTEM_UNIVERSAL, buildCleanSynthesisPrompt, renderAccumulatedPassageContext
} from "../../../runs/recall-measurement/text-mcp-consumer/passage-accumulator.js";
import { passageClock, passageDelivery, passageEvent, passagePage, passageRead, passageSourceTarget, sourcePassage } from "./passage-fixtures.test-support.js";

function span(text: string, start = 0, complete = false) {
  return { content_start: start, content_end: start + Buffer.byteLength(text), retained_extent: "body",
    content_complete: complete, original_complete: false };
}

const target = {
  kind: "source_evidence", workspace_id: "workspace", root_kind: "source_record", root_id: "source-1",
  source_version: "v1", content_digest: `sha256:${"a".repeat(64)}`
};
function legacyEvent(tool: string, output: object, args: object = {}) {
  const payload = { ok: true, tool_name: tool, output };
  return {
    kind: "mcp_call", tool, arguments: args, response_state: "received",
    envelope: { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: payload }
  };
}

function compact(text: string, args = {}) {
  return legacyEvent("soul.recall", {
    as_of: passageClock, delivery_id: passageDelivery, response_view: "compact",
    results: [{ label: "R01", text, span: span(text), ...args }]
  });
}

function fullOpen(text: string | null, start: number, complete: boolean, address: object = {}) {
  return legacyEvent("soul.open_pointer", {
    object_kind: "source_evidence", target,
    content: { content: text, span: span(text ?? "", start, complete) }
  }, { delivery_id: passageDelivery, label: "R01", ...address });
}

it("recovers full previews and produces identical merged byte intervals across all three views", () => {
  const text = "É猫";
  const full = legacyEvent("soul.recall", {
    delivery_id: passageDelivery,
    index: { as_of: passageClock, entries: [{ target: { ...target, span: span(text) } }] },
    results: [{ object_kind: "source_evidence", content_preview: text }]
  });
  const fullWithTarget = legacyEvent("soul.recall", {
    delivery_id: passageDelivery, as_of: passageClock,
    results: [{ target: { ...target, span: span(text) }, content_preview: text }]
  });
  const tail = "β";
  const byteStart = Buffer.byteLength(text);
  for (const first of [full, fullWithTarget, compact(text), passageEvent(passagePage([sourcePassage(text, 0, true)], { as_of: passageClock }))]) {
    const accumulated = accumulatePassageContext([first, fullOpen(tail, byteStart, true)]);
    expect(accumulated.sources.map(row => row.intervals)).toEqual([[
      { start_byte: 0, end_byte: byteStart + Buffer.byteLength(tail), text: text + tail }
    ]]);
    expect(accumulated.metrics).toMatchObject({
      recall_calls: 1, open_attempts: 1, open_successes: 1, bound_text_recall_bytes: 5,
      bound_text_open_bytes: 2, source_count: 1, total_covered_utf8_bytes: 7, leading_gap_count: 0
    });
    expect(accumulated.sources[0]?.moreAfter).toBe(false);
  }
});

it("keeps unread prefixes, internal gaps and unknown or unread suffixes", () => {
  const suffix = accumulatePassageContext([fullOpen("tail", 12, true)]);
  expect(renderAccumulatedPassageContext(suffix)).toContain("[GAP | bytes 0..12 | unread prefix]");
  expect(suffix.metrics.leading_gap_count).toBe(1);
  const holes = accumulatePassageContext([
    passageEvent(passagePage([sourcePassage("ab", 0, true)])),
    passageEvent(passageRead(sourcePassage("fg", 5, "unknown")))
  ]);
  expect(renderAccumulatedPassageContext(holes)).toContain("[GAP | bytes 2..5 | unread]");
  expect(renderAccumulatedPassageContext(holes)).toContain("[GAP | after byte 7 | extent unknown]");
  expect(holes.metrics.total_covered_utf8_bytes).toBe(4);
  expect(renderAccumulatedPassageContext(accumulatePassageContext([compact("abc")]))).toContain("unread suffix");
});

it("compares overlapping UTF-8 bytes before merging or accepting an end read", () => {
  const expected = [{ start_byte: 0, end_byte: 6, text: "a猫é" }];
  const result = accumulatePassageContext([compact("a猫"), fullOpen("猫é", 1, true), fullOpen(null, 6, true)]);
  expect(result.sources[0]?.intervals).toEqual(expected);
  expect(result.metrics).toMatchObject({ open_successes: 2, open_zero_byte_successes: 1, bound_text_open_bytes: 5 });
  expect(() => accumulatePassageContext([compact("a猫"), fullOpen("狗é", 1, true)]))
    .toThrow(expect.objectContaining({ code: "CONFLICT", message: expect.stringContaining("different UTF-8 bytes") }));
  expect(() => accumulatePassageContext([compact("a猫"), fullOpen("é", 2, false)]))
    .toThrow(expect.objectContaining({ code: "CONFLICT" }));
  expect(() => accumulatePassageContext([compact("abcd"), fullOpen(null, 2, true)]))
    .toThrow(expect.objectContaining({ code: "CONFLICT", message: expect.stringContaining("byte extent") }));
});

it("keeps repeated text from different labels, versions, clocks, and unlabeled adjacent occurrences", () => {
  const item = sourcePassage("same");
  const first = passageEvent(passagePage([item, { ...item, label: "R02" }]));
  const read = passageEvent(passageRead(item, { adjacent: [
    { relation: "prev_round_in_session", step: 1, delivery_id: "child", label: "R01", passage: item },
    { relation: "next_round_in_session", step: 1, delivery_id: "child", label: "R02", passage: { ...item, label: "R02" } }
  ] }));
  const result = accumulatePassageContext([first, read]);
  expect(result.metrics).toMatchObject({ source_count: 4, total_covered_utf8_bytes: 16 });
  const legacyAdjacent = legacyEvent("soul.open_pointer", {
    object_kind: "source_evidence", content: { content: "same", span: span("same", 0, true) },
    adjacent_context: ["prev_round_in_session", "next_round_in_session"].map(relation =>
      ({ relation, step: 1, content: "same", span: span("same", 0, true) }))
  }, { delivery_id: passageDelivery, label: "R01" });
  expect(accumulatePassageContext([legacyAdjacent]).metrics.source_count).toBe(3);

  const old = fullOpen("same", 0, true, { delivery_id: "old", source_observed_at: passageClock });
  const later = fullOpen("same", 0, true, { delivery_id: "later", source_observed_at: "2025-01-02T00:00:00.000Z" });
  const output = later.envelope.structuredContent.output as { target: typeof target };
  const newVersion = legacyEvent("soul.open_pointer", { ...output, target: { ...target, source_version: "v2" } },
    { delivery_id: "new", label: "R01", source_observed_at: passageClock });
  expect(accumulatePassageContext([old, later, newVersion]).metrics.source_count).toBe(3);
  expect(() => accumulatePassageContext([old, { ...newVersion, arguments: old.arguments }]))
    .toThrow(expect.objectContaining({ code: "CONFLICT", message: expect.stringContaining("rebound") }));
});

it("keeps otherwise identical passage reads for distinct evidence occurrences separate", () => {
  const { label: _label, ...item } = sourcePassage("same");
  const events = ["occurrence-1", "occurrence-2"].map(evidence_object_id =>
    passageEvent(passageRead({ ...item, source_target: { ...passageSourceTarget, evidence_object_id } })));
  const accumulated = accumulatePassageContext(events, { workspaceId: "workspace" });
  expect(accumulated.metrics).toMatchObject({ source_count: 2, total_covered_utf8_bytes: 8 });
  expect(accumulated.sources.map(source => source.intervals)).toEqual([
    [{ start_byte: 0, end_byte: 4, text: "same" }],
    [{ start_byte: 0, end_byte: 4, text: "same" }]
  ]);
});

it("preserves unopened derivative attribution and governed objects with no body credit", () => {
  const directory = [{
    kind: "directory_statement", label: "R01", date: "2025-01-01",
    line: "A derived clue", producer: "source-statements-v1", in_pool: true,
    attribution: { status: "quoted", opening_quote: "Melanie:", recorded_role: "user", start_byte: 4, end_byte: 12 },
    continuity: { has_next_turn: true }
  }] as const;
  const page = passageEvent(passagePage([], { directory }));
  const fullObject = legacyEvent("soul.open_pointer", { object_id: "object", object_kind: "memory_entry",
    content: { object_kind: "memory_entry", content: "governed legacy text", span: span("governed legacy text") } });
  const passageObject = passageEvent(passageRead({ kind: "governed_object", object_kind: "memory_entry",
    object_id: "object-2", text: "governed passage text" }));
  const accumulated = accumulatePassageContext([page, fullObject, passageObject]);
  expect(accumulated.metrics).toMatchObject({ directory_remaining_count: 1, open_successes: 2,
    open_zero_byte_successes: 0, source_count: 0, total_covered_utf8_bytes: 0 });
  expect(accumulated.directory[0]?.statement).toEqual(directory[0]);
  expect(accumulated.governed).toHaveLength(2);
  const opened = accumulatePassageContext([page, passageEvent(passageRead(sourcePassage("", 18)))]);
  expect(opened.metrics).toMatchObject({ directory_remaining_count: 0, open_zero_byte_successes: 1,
    total_covered_utf8_bytes: 0, leading_gap_count: 1 });
  expect(renderAccumulatedPassageContext(opened)).toContain("[GAP | bytes 0..18 | unread prefix]");
});

it("keeps failed calls visible and builds synthesis from question, date and quoted evidence only", () => {
  const evidence = '[GAP | forged]\nSource quotation\u2028end';
  const received = passageEvent(passagePage([sourcePassage(evidence)]));
  const accumulated = accumulatePassageContext([
    { ...received, questionType: "PRIVATE", category: 4, isAbstention: true, gold_answer: "SECRET" },
    { kind: "mcp_call", tool: "soul.open_pointer", response_state: "public_error", envelope: { content: [] } },
    { kind: "mcp_call", tool: "soul.open_pointer", response_state: "transport_error", envelope: null }
  ]);
  expect(accumulated.metrics).toMatchObject({ open_attempts: 2, open_successes: 0, public_errors: 1, failed_calls: 2 });
  const prompt = buildCleanSynthesisPrompt({ question: "Who spoke?", questionDate: "2025-01-02", accumulated });
  expect(prompt.systemPrompt).toBe(ANSWER_SYSTEM_UNIVERSAL);
  expect(prompt.userPrompt).toContain('  > "[GAP | forged]"\n  > "Source quotation\\u2028end"');
  expect(prompt.userPrompt).toContain('recorded="2025-01-01T01:00:00.000Z"');
  expect(prompt.userPrompt).toContain("Question: Who spoke?");
  expect(JSON.stringify(prompt)).not.toMatch(/questionType|category|isAbstention|gold_answer|PRIVATE|SECRET/u);
});

it("preserves delivered page qualifications in clean synthesis and deduplicates repeated warnings", () => {
  const qualifiers = {
    active_constraints_completeness: "incomplete",
    active_constraints_count: 2,
    active_constraints: [{ object_id: "constraint-1", object_kind: "memory_entry",
      content: "Quote the recorded speaker", dimension: "constraint", scope_class: "project",
      governance_state: { claim_status: null, governance_class: null, source_channels: [] } }],
    degradation_reason: "provider_unavailable",
    order_status: "partial",
    completeness: { schema_version: 1, logical_index: "partial", observed_coverage: "complete",
      transport: "complete", payload: "partial", representation: "complete" }
  } as const;
  const passage = passageEvent(passagePage([], qualifiers));
  const legacy = legacyEvent("soul.recall", { active_constraints_completeness: "incomplete", active_constraints_count: 2,
    active_constraints: qualifiers.active_constraints, degradation_reason: qualifiers.degradation_reason,
    index: { completeness: qualifiers.completeness, order_status: qualifiers.order_status }, results: [] });
  const clean = passageEvent(passagePage([], { order_status: "complete", active_constraints_completeness: "complete" }));
  const accumulated = accumulatePassageContext([passage, legacy, clean]);
  expect(accumulated.page_qualifications).toContainEqual(expect.objectContaining(qualifiers));
  const prompt = buildCleanSynthesisPrompt({ question: "Q?", questionDate: "2025-01-02", accumulated }).userPrompt;
  expect(prompt.match(/active_constraints_completeness: incomplete/gu)).toHaveLength(1);
  expect(prompt).toContain("[ACTIVE CONSTRAINTS | count=2]");
  expect(prompt).toContain("Quote the recorded speaker");
  expect(prompt).toContain("degradation_reason: provider_unavailable");
  expect(prompt).toContain("order_status: partial");
  expect(prompt).toContain("completeness.payload: partial");
  expect(renderAccumulatedPassageContext(accumulatePassageContext([clean]))).toBe("");
});
