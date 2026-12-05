import { afterEach, expect, it, vi } from "vitest";
import { computeExposureSlicePin } from "@do-soul/alaya-core";
import { CallerTaskContractInputSchema, type SynthesizedComponentSummary, type TaskDeliveryReceipt } from "@do-soul/alaya-protocol";
import { qaReductionPrefix } from "../../../runs/qa/qa-answer-context.js";
import { ANSWER_SYSTEM_UNIVERSAL, buildAnswerPrompt, prepareQaReaderRequest } from "../../../runs/qa/qa-harness.js";
import { collectPublicQaEvidence } from "../../../runs/qa/qa-public-recall.js";
import { buildQaTaskProposals } from "../../../runs/qa/qa-task-evidence-proposals.js";
import { runQaTaskEvidence } from "../../../runs/qa/qa-task-evidence.js";
import { prepareQaTaskReaderContext } from "../../../runs/qa/qa-task-evidence-render.js";

const clock = "2023-01-01T18:12:00.000Z";
const target = { root_kind: "source_record", root_id: "root", source_version: "1", content_digest: `sha256:${"a".repeat(64)}` } as const;
const eventText = "I photographed the coast last month.";
const operand = { workspace_id: "workspace", ...target, start_byte: 0, end_byte: Buffer.byteLength(eventText) };

function passage(text: string) {
  const bounds = { ...operand, end_byte: Buffer.byteLength(text) };
  const pin = computeExposureSlicePin(bounds);
  return collectPublicQaEvidence({ items: [{ source_target: target, fragments: [{
    text, start_byte: 0, end_byte: bounds.end_byte, issued_spans: [{
      span_id: `sp_${pin}_S1`, kind: "exposure", text, abs_start: 0, abs_end: bounds.end_byte, rel_start: 0, rel_end: bounds.end_byte
    }]
  }] }] }).passages;
}

function component(key: string, id: string): SynthesizedComponentSummary {
  return {
    component_id: key, canonical_key: key, qualification: "true", observation_ids: [id], representative_quote: eventText,
    speaker: null, state_values: [], numeric_value: null, bindings: {}, measure: null,
    effective_iso: null, recorded_at: null, resolved_interval: null, superseded: false
  };
}

function receiptFor(components: readonly SynthesizedComponentSummary[]): TaskDeliveryReceipt {
  const ids = components.flatMap(({ observation_ids }) => observation_ids);
  return {
    schema_version: 1, receipt_digest: "d".repeat(64), workspace_id: "workspace", request_digest: "request",
    delivery_id: "delivery", snapshot_id: "snapshot", program_kind: "task_evidence", task_contract_version: 1,
    task_revision: "revision", observation_producer: "caller", selector_mode: "select", encoder_id: "passage_v1",
    within_wire_budget: true, exposure_digests: [], candidate_count: components.length, selected_roots: [target.root_id],
    recoverable_observation_ids: ids, recoverable_edge_ids: [], dropped_or_stale_observation_ids: [],
    unopened_directory_labels: [], semantic_status: "partial_with_bounds", has_informative_bound: true,
    execution_status: "budget_exhausted", execution_stop_reason: "budget_exhausted", scope_status: "open",
    certificate_assumptions: [], conditional_on_extraction: true,
    observed_count_bounds: { min: components.length, max: components.length, bound_status: "exact_chromatic" },
    task_answer_bounds: { min: components.length, max: "unbounded" },
    operand_pins: ids.map((observation_id) => ({ observation_id, spans: [operand] })), edge_pins: [], guard_conditions: [],
    unresolved_residuals: [],
    evidence_synthesis: {
      task_revision: "revision", semantic_status: "partial_with_bounds", confirmed_component_count: components.length,
      candidate_unknown_component_count: 0, confirmed_canonical_keys: components.map(({ canonical_key }) => canonical_key),
      confirmed_components: components, candidate_components: [], disqualified_mentions: [], chronological_timeline: [],
      ordered_state_revisions: [], intensive_state_resolutions: [], latest_active_component: null, earliest_active_component: null,
      extensive_sums: [], relational_join: null, numeric_component_sum: null, numeric_component_terms: [], consecutive_date_deltas: [],
      span_days_earliest_to_latest: null, has_any_non_disqualified_evidence: true, abstention_guard: "grounded_evidence_present"
    },
    stage_timings_ms: { compile_ms: 0, acquire_ms: 0, observe_ms: 0, select_ms: 0, encode_ms: 0, verify_ms: 0, total_ms: 0 },
    resource_vector: {
      wire_bytes: 1, max_encoded_bytes: 65_536, max_total_tokens: 65_536, max_total_tokens_unit: "utf8_bytes",
      delivered_slot_count: components.length, page_budget: 65_536, interval_union_bytes: eventText.length,
      work_units_spent: 0, memory_bytes_spent: 0, native_bytes_read: 0, provider_calls: 0, garden_enqueue: 0,
      open_actions_taken: 0
    }
  };
}

afterEach(() => vi.unstubAllEnvs());

it.each([
  [{ goal_ids: "one" }, "invalid_goal_ids"],
  [{ bindings: 42 }, "invalid_bindings"]
])("preserves a substantive mention when an optional claim is malformed (%s)", async (fields, reason) => {
  const built = await buildQaTaskProposals({
    contract: CallerTaskContractInputSchema.parse({ objective: { kind: "open_qa" } }),
    question: "Which book did I read?", questionDate: clock, delivered: passage("Dune"),
    chat: async () => JSON.stringify({ observations: [{
      mention_row: "S1", subject_match: "true", category_match: "true", realization_state: "realized_current", ...fields
    }] })
  });
  expect(built.rejectedBeforeTransport).toBe(0);
  expect(built.proposals).toHaveLength(1);
  expect(built.proposals[0]?.goal_ids).toBeUndefined();
  expect(built.proposals[0]?.bindings).toBeUndefined();
  expect(built.optionalFieldDiagnostics).toEqual([{ observationId: "obs-1", reason }]);
});

it("keeps a valid nomination and diagnoses malformed optional operands individually", async () => {
  const text = "The application fee was over $1,000.";
  const built = await buildQaTaskProposals({
    contract: CallerTaskContractInputSchema.parse({ objective: { kind: "open_qa" } }),
    question: "What was the application fee?", questionDate: clock, delivered: passage(text),
    chat: async () => JSON.stringify({ observations: [{
      mention_row: "S1", subject_match: "true", category_match: "true", realization_state: "realized_current",
      state_value: { value: 1000, unit: "USD", quantity_kind: "intensive" },
      canonical_key: "unwitnessed fee", measure: { value: "1000", unit: "USD" }, temporal_reading: { kind: "garbage" }
    }, {
      mention_row: "S1", subject_match: "true", category_match: "true", realization_state: "realized_current",
      canonical_key: "application-fee", state_value: "over $1,000"
    }] })
  });
  expect(built.rejectedBeforeTransport).toBe(0);
  expect(built.proposals).toMatchObject([
    { observation_id: "obs-1", temporal_reading: { kind: "undated" } },
    { observation_id: "obs-2", canonical_key: "application-fee", state_value: "over $1,000" }
  ]);
  expect(built.proposals[0]?.canonical_key).toBeUndefined();
  expect(built.proposals[0]?.state_value).toBeUndefined();
  expect(built.proposals[0]?.measure).toBeUndefined();
  expect(built.optionalFieldDiagnostics).toEqual(expect.arrayContaining(
    ["invalid_state_value", "unwitnessed_canonical_key", "invalid_measure", "invalid_temporal_reading"]
      .map((reason) => ({ observationId: "obs-1", reason }))
  ));
});

it.each([
  ["I took a 5-day camping trip.", { value: 5, unit: "days" }, "5-day", "days"],
  ["I took a 3-day camping trip.", { value: 3, unit: "days" }, "3-day", "days"],
  ["I helped raise $2,000 for the library.", { value: 2000, unit: "money" }, "$2,000", "USD"],
  ["I helped raise over $1,000.", { value: 1000, unit: "USD" }, undefined, undefined],
  ["The displayed price was $500.", { value: 500, unit: "$" }, undefined, undefined],
  ["I gave the hotel a 5-star rating.", { value: 5, unit: "stars" }, undefined, undefined],
  ["I gave the hotel a 5-star rating.", { value: 5, unit: "stars", quantity_kind: "intensive" }, undefined, undefined],
  ["The hotel cost $500.", { value: 500, unit: "USD" }, undefined, undefined],
  ["I paid $500 in total.", { value: 500, unit: "USD" }, "$500", "USD"],
  ["I paid $500 a night.", { value: 500, unit: "USD" }, undefined, undefined],
  ["I paid $500 per night.", { value: 500, unit: "USD" }, undefined, undefined],
  ["I paid $500/hr.", { value: 500, unit: "USD" }, undefined, undefined],
  ["A 5-day camping trip is planned.", { value: 5, unit: "days" }, undefined, undefined],
  ["I read a 5-day forecast.", { value: 5, unit: "days" }, undefined, undefined],
  ["I took a 5-day to 7-day camping trip.", { value: 7, unit: "days" }, undefined, undefined],
  ["I raised $500 or so.", { value: 500, unit: "USD" }, undefined, undefined],
  ["I raised $500, or so.", { value: 500, unit: "USD" }, undefined, undefined],
  ["I raised $5 million.", { value: 5, unit: "USD" }, undefined, undefined],
  ["I helped raise $2,000 for the library.", { value: 2000, unit: "USD", label: "unrelated" }, undefined, undefined],
  ["I spent 5 dollars.", { value: 5, unit: "days" }, undefined, undefined]
] as const)("only decodes a witnessed explicit measure from malformed state in %s", async (text, state_value, quote, unit) => {
  const built = await buildQaTaskProposals({
    contract: CallerTaskContractInputSchema.parse({ objective: { kind: "open_qa" } }),
    question: "What was the total?", questionDate: clock, delivered: passage(text),
    chat: async () => JSON.stringify({ observations: [{
      mention_row: "S1", subject_match: "true", category_match: "true", realization_state: "realized_historical", state_value
    }] })
  });
  expect(built.optionalFieldDiagnostics).toEqual([{ observationId: "obs-1", reason: "invalid_state_value" }]);
  expect(built.proposals).toHaveLength(1);
  expect(built.proposals[0]?.state_value).toBeUndefined();
  expect(built.proposals[0]?.value_quote).toBe(quote);
  expect(built.proposals[0]?.measure).toEqual(unit === undefined ? undefined :
    { value: state_value.value, unit, kind: "extensive", basis: "explicit_quantity" });
});

it("drops a typed extensive rate while preserving a typed intensive rate", async () => {
  const built = await buildQaTaskProposals({
    contract: CallerTaskContractInputSchema.parse({ objective: { kind: "open_qa" } }),
    question: "What was the hotel charge?", questionDate: clock, delivered: passage("I paid $500 a night."),
    chat: async () => JSON.stringify({ observations: ["extensive", "intensive"].map((quantity_kind) => ({
      mention_row: "S1", subject_match: "true", category_match: "true", realization_state: "realized_historical",
      measure: { value: 500, unit: "USD", quantity_kind }, value_quote: "$500"
    })) })
  });
  expect(built.proposals[0]?.measure).toBeUndefined();
  expect(built.proposals[1]?.measure).toMatchObject({ kind: "intensive", unit: "USD", value: 500 });
  expect(built.optionalFieldDiagnostics).toEqual([{ observationId: "obs-1", reason: "invalid_measure" }]);
});

it.each([
  ["When did Mike attend each of the three dinner parties? List all three dates.", "enumerate"],
  ["When did Mike attend both dinner parties?", "enumerate"],
  ["When did Mike attend the conferences?", "enumerate"],
  ["When did Mike attend the conferences in Berlin?", "enumerate"],
  ["When did Mike take the trips to Berlin?", "enumerate"],
  ["When did Mike run with the dog?", "enumerate"],
  ["When did Mike attend the conference in Berlin?", "open_qa"],
  ["When did Mike go on a trip to Berlin?", "open_qa"],
  ["When did Mike take a bus?", "open_qa"],
  ["When did Mike attend the dinner party?", "open_qa"]
] as const)("routes the dated contract for %s to %s", async (question, expected) => {
  const runRecall = vi.fn(async (_args: Record<string, unknown>) => undefined);
  await runQaTaskEvidence({ question, questionDate: clock, delivered: passage("Mike attended a dinner party yesterday."),
    runRecall,
    chat: async () => JSON.stringify({ status: "contract", contract: {
      objective: { kind: "enumerate" }, identity_sort: { kind: "event_instance" },
      target_subject: "Mike", subject_requirement: "attributed_match"
    } }),
    proposalChat: async () => JSON.stringify({ observations: [{
      mention_row: "S1", subject_match: "true", category_match: "true", realization_state: "realized_historical"
    }] })
  });
  expect(runRecall).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    task_evidence: expect.objectContaining({
      contract: expect.objectContaining({ objective: { kind: expected }, identity_sort: { kind: "event_instance" } })
    })
  }));
});

it("names verified weekdays and expresses the open task as a lower bound", () => {
  const keys = ["2", "3", "4", "6"];
  const components = keys.map((key) => component(key, `obs-${key}`));
  const receipt = receiptFor(components);
  const context = prepareQaTaskReaderContext({
    objective: { kind: "exact_count" }, identity_sort: { kind: "recurrence_slot", projection: "weekday" }
  }, {
    ...receipt, evidence_synthesis: {
      ...receipt.evidence_synthesis!, identity_quotient: { sort: "recurrence_slot", observed_count_range: [4, 4],
        witnessed: components.map(({ canonical_key: key, observation_ids }) => ({ key, observation_ids })) }
    }
  }, passage(eventText), []);
  const block = context.verifiedReductionBlock!;
  expect(block).toContain("Verified observed count: 4 distinct components — Tuesday, Wednesday, Thursday, Saturday.");
  expect(block).toContain("Observed bounds: 4..4. Task answer: at least 4 (upper bound unbounded). Scope: open. Conditional on extraction: true.");
  expect(block).not.toContain("Task answer: 4.");
  const [heading, count, cue, structured] = block.split("\n");
  expect(heading).toBe("Verified Core Evidence Reduction:");
  expect(count).toMatch(/^Verified observed count: 4 distinct components/u);
  expect(cue).toContain("Keep verified components and lower bounds");
  expect(JSON.parse(structured!)).toMatchObject({ scope_status: "open", task_answer_bounds: { min: 4, max: "unbounded" } });
  const question = "How many days per week did I take photographs?";
  const rendered = prepareQaReaderRequest({ question, questionDate: clock, ...context });
  expect(rendered.render).toMatchObject({ replayVerified: true, clipped: false, deliveredTexts: [eventText],
    dependencyVerification: { allSatisfied: true } });
  expect(rendered.answerPrompt.user).toBe(
    `Current date: ${clock}\n\nMemory context:\n${rendered.render.context}\n\n${qaReductionPrefix(block)}Question: ${question}\nAnswer:`
  );
  expect(buildAnswerPrompt({ question, questionDate: clock, context: rendered.render.context, verifiedReductionBlock: "" })).toEqual({
    system: ANSWER_SYSTEM_UNIVERSAL,
    user: `Current date: ${clock}\n\nMemory context:\n${rendered.render.context}\n\nQuestion: ${question}\nAnswer:`
  });
});

it("renders a qualified event interval separately from recording time and withholds the proof atomically", () => {
  const contract = { objective: { kind: "open_qa" } } as const;
  const receipt = receiptFor([{
    ...component("coast photograph", "photo"), recorded_at: clock,
    resolved_interval: { start_iso: "2022-12-01T00:00:00.000Z", end_iso: "2022-12-31T23:59:59.999Z", verbatim_anchor: "last month" }
  }]);
  const witnesses = passage(eventText);
  const block = prepareQaTaskReaderContext(contract, receipt, witnesses, []).verifiedReductionBlock!;
  expect(block).toContain("Verified event interval for coast photograph: 2022-12-01T00:00:00.000Z to 2022-12-31T23:59:59.999Z.");
  expect(block).toContain(`Verbatim anchor: "last month". Utterance recording time: ${clock}.`);
  const missing = prepareQaTaskReaderContext(contract, receipt, passage("Other source"), []);
  expect(missing.withheldReason).toBe("operand_pins_missing_from_reader_context");
  expect(missing.verifiedReductionBlock).toBeUndefined();
  vi.stubEnv("ALAYA_BENCH_QA_CONTEXT_CHARS", String(qaReductionPrefix(block).length + 1));
  const overBudget = prepareQaTaskReaderContext(contract, receipt, witnesses, []);
  expect(overBudget.withheldReason).toBe("operand_pins_missing_from_reader_context");
  expect(overBudget.verifiedReductionBlock).toBeUndefined();
});

it("renders ordered revisions and preserves all maximal alternatives when state is ambiguous", () => {
  const prior = { ...component("prior", "old"), recorded_at: "2022-12-01T00:00:00.000Z", superseded: true };
  const next = { ...component("next", "new"), recorded_at: clock };
  const receipt = receiptFor([prior, next]);
  const revision = (observation_id: string, state_value: string, effective_iso: string, superseded: boolean) =>
    ({ state_key: "mode", observation_id, state_value, effective_iso, superseded, qualification: "true" as const, measure: null });
  const block = prepareQaTaskReaderContext({ objective: { kind: "latest" } }, {
    ...receipt, evidence_synthesis: {
      ...receipt.evidence_synthesis!,
      ordered_state_revisions: [revision("old", "staging", prior.recorded_at, true), revision("new", "production", clock, false)],
      intensive_state_resolutions: [{
        state_key: "mode", active_component_id: "next", value: "production", numeric_value: null, unit: null,
        effective_iso: clock, recorded_at: clock, representative_quote: "production", status: "ambiguous",
        maximal_alternatives: ["production", "maintenance"].map((value) => ({
          observation_id: "new", value, qualification: "true", occurrence_interval: null
        })), superseded_observation_ids: ["old"]
      }]
    }
  }, passage(eventText), []).verifiedReductionBlock;
  const structured = JSON.parse(block!.split("\n").at(-1)!);
  expect(structured.ordered_state_revisions).toMatchObject([
    { state_key: "mode", state_value: "staging", revision_order: 1, time_basis: "utterance_recording_time", superseded: true, qualification: "true" },
    { state_key: "mode", state_value: "production", revision_order: 2, time_basis: "utterance_recording_time", superseded: false, qualification: "true" }
  ]);
  expect(structured.intensive_state_resolutions[0]).toMatchObject({
    status: "ambiguous", maximal_alternatives: [{ value: "production" }, { value: "maintenance" }], superseded_observation_ids: ["old"]
  });
  expect(structured.intensive_state_resolutions[0]).not.toHaveProperty("effective_iso");
});

it.each([false, true])("renders same-unit terms and only certifies equality when Core does (%s)", (certified_complete) => {
  const components = [component("course", "course"), component("trip", "trip")];
  const receipt = receiptFor(components);
  const block = prepareQaTaskReaderContext({ objective: { kind: "open_qa" } }, {
    ...receipt, evidence_synthesis: {
      ...receipt.evidence_synthesis!, numeric_component_sum: 8, extensive_sums: [{
        unit: "days", lower_bound: 8, upper_bound: 8, total: 8, distinctness: "e_quotient_distinct", certified_complete,
        terms: components.map(({ component_id, canonical_key }, i) =>
          ({ component_id, canonical_key, value: i === 0 ? 5 : 3, basis: "explicit_quantity" }))
      }]
    }
  }, passage(eventText), []).verifiedReductionBlock;
  expect(block).toContain("Same-unit terms: course: 5 days (explicit_quantity), trip: 3 days (explicit_quantity). Bounds: 8..8 days.");
  expect(block).toContain(`Distinctness: e_quotient_distinct. Certified complete: ${certified_complete}.`);
  expect(block?.includes("Certified total: 8 days.")).toBe(certified_complete);
  expect(block?.includes('"total":8')).toBe(certified_complete);
});
