import { expect, it, vi } from "vitest";
import { computeExposureSlicePin } from "@do-soul/alaya-core";
import { CallerTaskContractInputSchema, CallerTaskEvidenceRequestSchema, type TaskDeliveryReceipt } from "@do-soul/alaya-protocol";
import { buildQaAnswerContextReceipt, qaReductionPrefix } from "../../../runs/qa/qa-answer-context.js";
import { ANSWER_SYSTEM_UNIVERSAL } from "../../../runs/qa/qa-harness.js";
import { runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";
import { optionalQaStep, QaExitReserveProtected } from "../../../runs/qa/qa-host-task-state.js";
import { collectPublicQaEvidence } from "../../../runs/qa/qa-public-recall.js";
import { buildQaTaskProposals } from "../../../runs/qa/qa-task-evidence-proposals.js";
import { prepareQaTaskReaderContext } from "../../../runs/qa/qa-task-evidence-render.js";
import { runQaTaskEvidence } from "../../../runs/qa/qa-task-evidence.js";

const target = { root_kind: "source_record", root_id: "record", source_version: "version",
  content_digest: `sha256:${"a".repeat(64)}` } as const;
const PIN_A = "0123456789abcdef";
const PIN_B = "fedcba9876543210";
const first = "I counted 7 baskets yesterday.";
const second = "I counted 5 boxes today.";
const clock = "2023-09-13T00:00:00.000Z";

function issued(pin: string, ordinal: number, kind: "clause" | "exposure" | "line" | "sentence", start: number, text: string) {
  return { span_id: `sp_${pin}_S${ordinal}`, kind, rel_start: 0, rel_end: Buffer.byteLength(text),
    abs_start: start, abs_end: start + Buffer.byteLength(text), text };
}
function fragment(pin: string, start: number, text: string) {
  const exposure = issued(pin, 1, "exposure", start, text);
  const sentence = issued(pin, 2, "sentence", start, text);
  return { start_byte: start, end_byte: exposure.abs_end, text, issued_spans: [exposure, sentence] };
}

const part = fragment(PIN_A, 10, first);
const neighboring = fragment(PIN_B, 45, second);
const wrongPin = issued(PIN_B, 3, "line", 10, first);

function deliveredPassages() {
  return collectPublicQaEvidence({ items: [
    { source_target: target, event_date: "2023-09-12", source_time: { kind: "known", at: clock },
      source_disclosure: { material_kind: "retained_excerpt", validity: { kind: "open" }, proof_use: { kind: "source_only" } },
      fragments: [{ ...part, issued_spans: [
      ...part.issued_spans, wrongPin, { ...part.issued_spans[1], span_id: `sp_${PIN_A}_S3`, abs_start: 0 }
    ] }] },
    { delivery_id: "delivery", label: "R02", fragments: [neighboring] }
  ] }).passages;
}

it("retains the validated same-pin public catalog and a source-only address", () => {
  expect(deliveredPassages()[0]).toMatchObject({
    sourceTarget: target, pinned: true,
    fragments: [{ slicePin: PIN_A, issuedSpans: part.issued_spans, issuedSpanIds: part.issued_spans.map(({ span_id }) => span_id) }]
  });
  expect(deliveredPassages()[0]?.deliveryId).toBeUndefined();
});
it("labels proposal span rows with the speaker of each pinned fragment", async () => {
  const { passages } = collectPublicQaEvidence({ items: [{
    source_target: target,
    fragments: [
      { ...part, speaker: "Caroline", recorded_role: "user" },
      { ...neighboring, speaker: "Melanie", recorded_role: "user" }
    ]
  }] });
  expect(passages[0]).toMatchObject({ pinned: true, speaker: undefined });
  const chat = vi.fn(async (_system: string, _prompt: string) => '{"observations":[]}');
  await buildQaTaskProposals({
    contract: CallerTaskContractInputSchema.parse({ objective: { kind: "open_qa" } }),
    question: "Who counted the baskets and boxes?", questionDate: clock, delivered: passages, chat
  });
  const table = chat.mock.calls[0]![1].split("\nSpan table:\n")[1]!;
  expect(chat.mock.calls[0]![0]).toContain("Use exact verbatim source spelling for every literal state_value");
  const rows = table.split("\n").map((line): { text: string; speaker?: string } => JSON.parse(line));
  expect(rows.filter(({ text }) => text === first).map(({ speaker }) => speaker)).toEqual(["Caroline", "Caroline"]);
  expect(rows.filter(({ text }) => text === second).map(({ speaker }) => speaker)).toEqual(["Melanie", "Melanie"]);
});

it("packs licensed Core proof before selected witnesses, expanded passages, and background", async () => {
  const operand = { workspace_id: "workspace", root_id: target.root_id, source_version: target.source_version,
    content_digest: target.content_digest, start_byte: part.start_byte, end_byte: part.end_byte };
  const proof = { source_target: target, fragments: [fragment(computeExposureSlicePin(operand), operand.start_byte, first)] };
  const curated = Array.from({ length: 20 }, (_, i) => `Curated basket delivery ${i + 1}.`.padEnd(175, "."));
  const recallHits = Array.from({ length: 15 }, (_, i) => `Uncurated recall hit ${i + 1}.`.padEnd(2_000, "."));
  const taskItems = recallHits.map((text, i) => ({ object_id: `task-${i + 1}`,
    fragments: [fragment((i + 101).toString(16).padStart(16, "0"), 0, text)] }));
  const curatedItems = curated.map((text, i) => ({ object_id: `curated-${i + 1}`,
    fragments: [fragment((i + 1).toString(16).padStart(16, "0"), 0, text)] }));
  const navigation = collectPublicQaEvidence({ items: [...curatedItems, proof] }).passages;
  const component = {
    component_id: "component", canonical_key: "basket-count", qualification: "true", observation_ids: ["obs-1"],
    representative_quote: first, speaker: null, state_values: [], numeric_value: null, bindings: {}, measure: null,
    effective_iso: null, recorded_at: null, resolved_interval: null, superseded: false
  } as const;
  const receipt = {
    schema_version: 1, receipt_digest: "receipt", workspace_id: operand.workspace_id, request_digest: "request",
    delivery_id: "task-delivery", snapshot_id: "snapshot", program_kind: "task_evidence", task_contract_version: 1,
    task_revision: "qa-task-1", observation_producer: "caller", selector_mode: "select", encoder_id: "passage_v1",
    within_wire_budget: true, exposure_digests: [], candidate_count: 16, selected_roots: [target.root_id],
    recoverable_observation_ids: ["obs-1"], recoverable_edge_ids: [], dropped_or_stale_observation_ids: [],
    unopened_directory_labels: [], semantic_status: "partial_with_bounds", has_informative_bound: true,
    execution_status: "action_exhausted", scope_status: "open", certificate_assumptions: [],
    observed_count_bounds: { min: 1, max: 1, bound_status: "exact_chromatic" },
    task_answer_bounds: { min: 1, max: "unbounded" }, operand_pins: [{ observation_id: "obs-1", spans: [operand] }],
    evidence_synthesis: {
      task_revision: "qa-task-1", semantic_status: "partial_with_bounds", confirmed_component_count: 1,
      candidate_unknown_component_count: 0, confirmed_canonical_keys: [component.canonical_key], confirmed_components: [component],
      candidate_components: [], disqualified_mentions: [], chronological_timeline: [], ordered_state_revisions: [],
      intensive_state_resolutions: [], latest_active_component: null, earliest_active_component: null, extensive_sums: [],
      relational_join: null, numeric_component_sum: null, numeric_component_terms: [], consecutive_date_deltas: [],
      span_days_earliest_to_latest: null, has_any_non_disqualified_evidence: true, abstention_guard: "grounded_evidence_present"
    },
    stage_timings_ms: { compile_ms: 0, acquire_ms: 0, observe_ms: 0, select_ms: 0, encode_ms: 0, verify_ms: 0, total_ms: 0 },
    resource_vector: {
      wire_bytes: 1, max_encoded_bytes: 65_536, max_total_tokens: 65_536, max_total_tokens_unit: "utf8_bytes",
      delivered_slot_count: 16, page_budget: 65_536, interval_union_bytes: first.length, work_units_spent: 0,
      memory_bytes_spent: 0, native_bytes_read: 0, provider_calls: 0, garden_enqueue: 0, open_actions_taken: 0
    }
  } satisfies TaskDeliveryReceipt;
  const result = await runQaTaskEvidence({
    question: "How many baskets?", questionDate: clock, delivered: navigation,
    chat: async () => '{"status":"contract","contract":{"objective":{"kind":"exact_count"}}}',
    proposalChat: async () => '{"observations":[{"mention_row":"S1","subject_match":"true","category_match":"true","realization_state":"realized_current"}]}',
    runRecall: async () => ({ delivery_id: receipt.delivery_id, task_delivery_receipt: receipt,
      items: [...taskItems, proof, { content: "Unpinned response text" }] })
  });
  expect(result.outcome.status).toBe("attached");
  const attached = result.attached!;
  const packed = prepareQaTaskReaderContext(attached.contract, attached.receipt, attached.passages, navigation, {
    selectedWitnesses: navigation.slice(0, 2), backgroundPool: navigation
  });
  expect(packed.verifiedReductionBlock).toContain("Verified Core Evidence Reduction:");
  expect(packed.bundleDelivery.admittedBundles[0]).toMatchObject({ purpose: "core_proof_closure", authoritative: true });
  expect(packed.delivered.slice(0, 12).map(({ content }) => content)).toEqual([first, ...curated.slice(0, 2), ...recallHits.slice(0, 8), curated[2]]);
  const reader = buildQaAnswerContextReceipt(packed.delivered, packed.verifiedReductionBlock, packed.bundleDelivery);
  expect(reader).toMatchObject({ clipped: false, replayVerified: true,
    dependencyVerification: { allSatisfied: true, missingDependencies: [] } });
  expect(reader.exposures.filter(({ pinned }) => pinned)).toHaveLength(packed.delivered.length);
  const withNextRecall = buildQaAnswerContextReceipt([...packed.delivered, attached.passages[8]!]);
  const prefixChars = qaReductionPrefix(packed.verifiedReductionBlock).length;
  expect(prefixChars).toBeLessThan(1_000);
  expect(reader.context.length + prefixChars).toBeLessThanOrEqual(18_000);
  const threshold = prepareQaTaskReaderContext({ objective: { kind: "at_least_k", threshold_k: 1 } },
    { ...attached.receipt, task_answer_bounds: { min: 1, max: "unbounded", singleton_answer: "true" } }, attached.passages, navigation);
  expect(threshold.verifiedReductionBlock).toContain('"singleton_answer":"true"');
  expect(buildQaAnswerContextReceipt(threshold.delivered, threshold.verifiedReductionBlock, threshold.bundleDelivery))
    .toMatchObject({ dependencyVerification: { allSatisfied: true } });
  expect(withNextRecall.clipped || withNextRecall.context.length + prefixChars > 18_000).toBe(true);
});

it("bounds proposal addresses, removes invalid quotes, downgrades time, and preserves explicit unknown qualifications", async () => {
  const runRecall = vi.fn(async (args: Record<string, unknown>) => {
    const request = CallerTaskEvidenceRequestSchema.parse(args.task_evidence);
    expect(args).toMatchObject({ query: "How many baskets?", source_observed_at: clock, include_issued_spans: true,
      protocol_version: 1, max_results: 16 });
    expect(request).toMatchObject({
      contract: { contract_version: 1, task_revision: "qa-task-1", declared_scope: { domain_id: "recall-open", scope_kind: "open_corpus" } },
      mode: "select", max_observation_steps: 0, max_source_bytes: 65_536, max_delivery_bytes: 65_536
    });
    expect(request.observation_proposals).toHaveLength(3);
    const [badPin, invalidDate, validDate] = request.observation_proposals!;
    expect(badPin).toMatchObject({
      source_target: target, exposure_start_byte: part.start_byte, exposure_end_byte: part.end_byte,
      mention_span_id: part.issued_spans[1]!.span_id, supporting_span_ids: [part.issued_spans[0]!.span_id],
      subject_match: "unknown", category_match: "true", realization_state: "unknown", temporal_reading: { kind: "undated" }
    });
    expect(badPin?.caller_quote).toBeUndefined();
    expect(badPin?.value_quote).toBeUndefined();
    expect(invalidDate?.temporal_reading).toEqual({ kind: "undated" });
    expect(validDate).toMatchObject({ caller_quote: first, value_quote: "7",
      measure: { value: 7, unit: "baskets", kind: "extensive" },
      temporal_reading: { kind: "interval", time_span_id: part.issued_spans[0]!.span_id, caller_time_quote: "yesterday" }
    });
    expect(request.equality_proposals).toMatchObject([{ left_observation_id: "obs-1", right_observation_id: "obs-7" }]);
    expect(request.difference_proposals).toBeUndefined();
    return {};
  });
  const result = await runQaTaskEvidence({
    question: "How many baskets?", questionDate: clock, isoClock: clock, delivered: deliveredPassages(), runRecall,
    chat: async (system, prompt, options) => {
      if (options?.maxOutputTokens === 280) {
        expect(system).toContain('Top-level "status" must be "ordinary" or "contract"');
        expect(system).toContain('Use "open_qa" and "latest" only as "contract.objective.kind"');
        expect(system).toContain('"allowed_realization_states" must always be a JSON array');
        expect(system).toContain('"subject_requirement" must be a string, never an object');
        expect(system).toContain('Its only allowed strings are "any" and "attributed_match"');
        expect(system).toContain('use "any" or omit it');
        expect(system).toContain('{"status":"contract","contract":{"objective":{"kind":"enumerate"},"subject_requirement":"attributed_match","target_subject":"<Exact Person Name>","allowed_realization_states":["realized_current","realized_historical"]}}');
        expect(system).toContain('"join_vars", and "output_vars"');
        expect(system).not.toContain("shared join_vars");
        expect(system).toContain('{"kind":"at_least_k","threshold_k":1}');
        expect(system).toContain('"interpretation_clock" copied from ISO clock');
        expect(prompt).toBe(`Question: How many baskets?\nCurrent date: ${clock}\nISO clock: ${clock}`);
        return JSON.stringify({ status: "contract", contract: {
          objective: { kind: "open_qa" }, task_revision: "model-revision", declared_scope: { scope_kind: "frozen_authorized_subset" }
        } });
      }
      expect(prompt).not.toContain(PIN_A);
      expect(prompt).not.toContain("source_target");
      const rows = (prompt.split("Span table:\n")[1] ?? "").split("\n").map((line) =>
        JSON.parse(line) as { row: string; text: string; kind: string });
      expect(rows.find(({ text }) => text === first)).toMatchObject({
        event_date: "2023-09-12 (Tue)", source_time: `${clock} (2023-09-13 Wed)`,
        disclosure: "material_kind:retained_excerpt"
      });
      expect(rows.find(({ text }) => text === first)).not.toHaveProperty("recorded");
      const mention = rows.find(({ text, kind }) => text === first && kind === "sentence")?.row;
      const sameSlice = rows.find(({ text, kind }) => text === first && kind === "exposure")?.row;
      const otherSlice = rows.find(({ text }) => text === second)?.row;
      const fields = { mention_row: mention, subject_match: "unknown", category_match: "true", realization_state: "unknown" };
      const interval = { kind: "interval", start_iso: "2023-09-12T00:00:00Z", end_iso: "2023-09-12T00:00:00Z", caller_time_quote: "yesterday" };
      return JSON.stringify({
        observations: [
          { ...fields, supporting_rows: [otherSlice, sameSlice, "S999"], caller_quote: "I counted", value_quote: "700",
            time_row: otherSlice, temporal_reading: interval },
          { ...fields, mention_row: "S999" },
          { ...fields, subject_match: undefined },
          { ...fields, category_match: undefined },
          { ...fields, realization_state: undefined },
          { ...fields, time_row: sameSlice, temporal_reading: { ...interval, start_iso: "bad date" } },
          { ...fields, time_row: sameSlice, temporal_reading: interval, caller_quote: first, value_quote: "7",
            measure: { value: 7, unit: "baskets", quantity_kind: "extensive" } }
        ],
        equality_proposals: [{ left: 1, right: 7 }],
        difference_proposals: [{ left: 1, right: 2 }]
      });
    }
  });
  expect(runRecall).toHaveBeenCalledOnce();
  expect(result).toEqual({ outcome: expect.objectContaining({
    status: "invalid_receipt", attempted: true, proposals_submitted: 3, rejected_before_transport: 5,
    dropped_invalid_rows: 2, downgraded_temporal_count: 2, reader_synthesis_consumed: false
  }) });
});

it.each([
  ['{"status":"ordinary"}', "ordinary"],
  ['{"status":"open_qa"}', "invalid_contract"],
  ['{"status":"latest"}', "invalid_contract"],
  ['{"status":"contract","contract":{"objective":{"kind":"open_qa"},"allowed_realization_states":"realized_current"}}', "invalid_contract"],
  ['{"status":"contract","contract":{"objective":{"kind":"open_qa"},"subject_requirement":"Caroline"}}', "invalid_contract"],
  ['{"status":"contract","contract":{"objective":{"kind":"open_qa"},"subject_requirement":"attributed_match","target_subject":"I"}}', "invalid_contract"],
  ['{"status":"contract","contract":{"objective":{"kind":"unknown"}}}', "invalid_contract"],
  ['{"status":"contract","contract":{"objective":{"kind":"exact_count","at_least_k":1}}}', "invalid_contract"],
  ['{"status":"contract","contract":{"objective":{"kind":"open_qa"},"subject_requirement":{}}}', "invalid_contract"],
  ['{"status":"contract","contract":{"objective":{"kind":"open_qa"},"premise_goals":[{"goal_id":"g","predicate":"count","shared_join_vars":["actor"]}]}}', "invalid_contract"],
  ['{"status":"contract","contract":{"objective":{"kind":"open_qa"},"subject_requirement":"attributed_match","target_subject":"Someone else"}}', "invalid_contract"],
  ['{"status":"contract","contract":{"objective":{"kind":"latest"}}}', "no_valid_proposals"]
])("skips task transport when the interpreter or proposer yields no admissible task (%s)", async (contractReply, status) => {
  const runRecall = vi.fn();
  const result = await runQaTaskEvidence({
    question: "What baskets did Caroline and I count?", questionDate: clock, delivered: deliveredPassages(), runRecall,
    chat: async (_system, _user, options) => options?.maxOutputTokens === 280 ? contractReply : '{"observations":[]}'
  });
  expect(result.outcome).toMatchObject({ status, attempted: false, proposals_submitted: 0, reader_synthesis_consumed: false });
  expect(runRecall).not.toHaveBeenCalled();
});

it.each([
  ['{"status":"ordinary"}', "open_qa", 0],
  ['{"status":"contract","contract":{"objective":{"kind":"latest"}}}', "latest", 1]
] as const)("submits bounded discovery with no valid proposals (%s)", async (reply, kind, proposalCalls) => {
  const proposalChat = vi.fn(async () => '{"observations":[]}');
  const runRecall = vi.fn(async (args: Record<string, unknown>) => {
    const task = CallerTaskEvidenceRequestSchema.parse(args.task_evidence);
    expect(task).toMatchObject({ contract: { objective: { kind },
      declared_scope: { scope_kind: "open_corpus" } }, observation_proposals: [], max_observation_steps: 1 });
    expect(task.caller_coverage).toEqual([
      { source_target: target, exposure_span_id: part.issued_spans[0]!.span_id, exposure_start_byte: 10, exposure_end_byte: part.end_byte },
      { delivery_id: "delivery", label: "R02", exposure_span_id: neighboring.issued_spans[0]!.span_id, exposure_start_byte: 45, exposure_end_byte: neighboring.end_byte }
    ]);
    throw new Error("transport fault");
  });
  const { outcome } = await runQaTaskEvidence({ question: "What happened?", questionDate: clock,
    delivered: deliveredPassages(), maxObservationSteps: 2, chat: async () => reply, proposalChat, runRecall });
  expect(outcome).toMatchObject({ status: "transport_error", attempted: true, proposals_submitted: 0, error: "transport fault" });
  expect(proposalChat).toHaveBeenCalledTimes(proposalCalls);
});

it.each([
  [undefined, clock, clock],
  ["2023-09-14T00:00:00Z", clock, "2023-09-14T00:00:00Z"],
  [undefined, undefined, undefined],
  [null, clock, undefined]
])("binds only a missing interpretation clock (reply %s, host %s)", async (interpretation_clock, isoClock, expected) => {
  const temporal_requirement = { kind: "within_window", start_iso: "2023-09-12T00:00:00Z", end_iso: clock, interpretation_clock };
  const runRecall = vi.fn(async (args: Record<string, unknown>) => {
    expect(CallerTaskEvidenceRequestSchema.parse(args.task_evidence).contract.temporal_requirement)
      .toEqual({ ...temporal_requirement, interpretation_clock: expected });
    return {};
  });
  const result = await runQaTaskEvidence({
    question: "What did I count in this window?", questionDate: clock, isoClock, delivered: deliveredPassages(), runRecall,
    chat: async (_system, _user, options) => options?.maxOutputTokens === 280
      ? JSON.stringify({ status: "contract", contract: { objective: { kind: "open_qa" }, temporal_requirement } })
      : '{"observations":[{"mention_row":"S1","subject_match":"true","category_match":"true","realization_state":"realized_current"}]}'
  });
  expect(result.outcome.status).toBe(expected === undefined ? "invalid_contract" : "invalid_receipt");
  expect(runRecall).toHaveBeenCalledTimes(expected === undefined ? 0 : 1);
});

it("reports task transport errors without attaching a receipt", async () => {
  const result = await runQaTaskEvidence({
    question: "What is the latest basket count?", questionDate: clock, delivered: deliveredPassages(),
    chat: async (_system, _user, options) => options?.maxOutputTokens === 280
      ? '{"status":"contract","contract":{"objective":{"kind":"latest"}}}'
      : '{"observations":[{"mention_row":"S1","subject_match":"true","category_match":"true","realization_state":"realized_current"}]}',
    runRecall: async () => { throw new Error("MCP offline"); }
  });
  expect(result.attached).toBeUndefined();
  expect(result.outcome).toMatchObject({ status: "transport_error", attempted: true, proposals_submitted: 1,
    accepted_observations: null, recoverable_observations: null, error: "MCP offline" });
});

it("records an exit-reserve refusal before submitting a valid optional task request", async () => {
  const result = await runQaTaskEvidence({
    question: "What is the latest basket count?", questionDate: clock, delivered: deliveredPassages(),
    chat: async (_system, _user, options) => options?.maxOutputTokens === 280
      ? '{"status":"contract","contract":{"objective":{"kind":"latest"}}}'
      : '{"observations":[{"mention_row":"S1","subject_match":"true","category_match":"true","realization_state":"realized_current"}]}',
    budgetGuard: optionalQaStep,
    runRecall: async () => { throw new QaExitReserveProtected(); }
  });
  expect(result.attached).toBeUndefined();
  expect(result.outcome).toMatchObject({ status: "budget_exhausted", attempted: false, proposals_submitted: 0 });
});

it("gives navigation and answering distinct semantic instructions", async () => {
  const selectorChat = vi.fn(async (_system: string) => '{"relevant":[1]}');
  await runPublicQaNavigation({
    question: "What did I count?", questionDate: clock, selectorChat,
    runRecall: async () => ({ items: [{ content: first }] }), runOpenPointer: vi.fn()
  });
  expect(selectorChat.mock.calls[0]![0]).toContain("A later recording can describe an older event.");
  expect(ANSWER_SYSTEM_UNIVERSAL).toContain("A later recording that recalls an older event does not supersede a more recent event.");
  expect(ANSWER_SYSTEM_UNIVERSAL).toContain('treat it as a partial check of nominated mentions');
});

it("withholds candidate-only open reductions and renders confirmed evidence with Core state qualifications", () => {
  const operand = { workspace_id: "workspace", root_id: target.root_id, source_version: target.source_version,
    content_digest: target.content_digest, start_byte: part.start_byte, end_byte: part.end_byte };
  const proof = { source_target: target, fragments: [fragment(computeExposureSlicePin(operand), operand.start_byte, first)] };
  const navigation = collectPublicQaEvidence({ items: [proof] }).passages;
  const candidate = {
    component_id: "cand-1", canonical_key: "status", qualification: "unknown" as const, observation_ids: ["obs-1"],
    representative_quote: first, speaker: null, state_values: [], numeric_value: null, bindings: {}, measure: null,
    effective_iso: null, recorded_at: clock, resolved_interval: null, superseded: false
  };
  const revision = {
    observation_id: "obs-1", state_key: "default_state", effective_iso: clock, state_value: first,
    measure: null, superseded: false, qualification: "unknown" as const
  };
  const resolution = {
    state_key: "default_state", active_component_id: "cand-1", value: first,
    numeric_value: 61, unit: "%", effective_iso: clock, recorded_at: clock,
    representative_quote: first, status: "ambiguous" as const,
    maximal_alternatives: [{ observation_id: "obs-1", value: first, qualification: "unknown" as const, occurrence_interval: null }],
    superseded_observation_ids: []
  };
  const receipt = {
    schema_version: 1 as const, receipt_digest: "d".repeat(64), workspace_id: operand.workspace_id,
    request_digest: "request", delivery_id: "delivery-open-cand-only", snapshot_id: "snapshot",
    program_kind: "task_evidence", task_contract_version: 1 as const, task_revision: "qa-task-1",
    observation_producer: "caller", selector_mode: "select" as const, encoder_id: "passage_v1" as const,
    within_wire_budget: true, exposure_digests: [], candidate_count: 1, selected_roots: [target.root_id],
    recoverable_observation_ids: ["obs-1"], recoverable_edge_ids: [], dropped_or_stale_observation_ids: [],
    unopened_directory_labels: [], semantic_status: "partial_with_bounds" as const, has_informative_bound: true,
    execution_status: "budget_exhausted" as const, execution_stop_reason: "budget_exhausted" as const,
    scope_status: "open" as const, certificate_assumptions: [], conditional_on_extraction: true,
    observed_count_bounds: { min: 0, max: 1, bound_status: "exact_chromatic" as const },
    task_answer_bounds: { min: 0, max: "unbounded" as const },
    operand_pins: [{ observation_id: "obs-1", spans: [operand] }], edge_pins: [], guard_conditions: [],
    unresolved_residuals: [],
    evidence_synthesis: {
      task_revision: "qa-task-1", semantic_status: "partial_with_bounds" as const, confirmed_component_count: 0,
      candidate_unknown_component_count: 1, confirmed_canonical_keys: [], confirmed_components: [],
      candidate_components: [candidate], disqualified_mentions: [], chronological_timeline: [],
      ordered_state_revisions: [revision], intensive_state_resolutions: [resolution], latest_active_component: candidate,
      earliest_active_component: candidate, extensive_sums: [], relational_join: null, numeric_component_sum: null,
      numeric_component_terms: [], consecutive_date_deltas: [], span_days_earliest_to_latest: null,
      has_any_non_disqualified_evidence: true, abstention_guard: "grounded_evidence_present" as const
    },
    stage_timings_ms: { compile_ms: 0, acquire_ms: 0, observe_ms: 0, select_ms: 0, encode_ms: 0, verify_ms: 0, total_ms: 0 },
    resource_vector: {
      wire_bytes: 1, max_encoded_bytes: 65_536, max_total_tokens: 65_536, max_total_tokens_unit: "utf8_bytes" as const,
      delivered_slot_count: 1, page_budget: 65_536, interval_union_bytes: first.length, work_units_spent: 0,
      memory_bytes_spent: 0, native_bytes_read: 0, provider_calls: 0, garden_enqueue: 0 as const, open_actions_taken: 0
    }
  } satisfies TaskDeliveryReceipt;
  const latest = { objective: { kind: "latest" } } as const;
  const enumerate = { objective: { kind: "enumerate" }, identity_sort: { kind: "entity" } } as const;
  const openQa = { objective: { kind: "open_qa" } } as const;
  const endpoints = { ...openQa, premise_goals: [{ goal_id: "start", endpoint_order: 0 }, { goal_id: "end", endpoint_order: 1 }] } as const;
  const withheld = prepareQaTaskReaderContext(latest, receipt, navigation, navigation);
  expect(withheld.withheldReason).toBe("no_grounded_reduction");
  expect(withheld.verifiedReductionBlock).toBeUndefined();
  const confirmedReceipt = {
    ...receipt,
    observed_count_bounds: { ...receipt.observed_count_bounds, min: 1, max: 2 },
    task_answer_bounds: { ...receipt.task_answer_bounds, min: 1 },
    recoverable_observation_ids: ["obs-1", "obs-2"],
    operand_pins: [...receipt.operand_pins!, { observation_id: "obs-2", spans: [operand] }],
    evidence_synthesis: {
      ...receipt.evidence_synthesis!,
      confirmed_component_count: 1,
      confirmed_components: [{ ...candidate, component_id: "confirmed-2", observation_ids: ["obs-2"], qualification: "true" as const }]
    }
  };
  const datedReceipt: TaskDeliveryReceipt = {
    ...confirmedReceipt,
    evidence_synthesis: {
      ...confirmedReceipt.evidence_synthesis,
      ordered_state_revisions: [], intensive_state_resolutions: [], latest_active_component: null,
      chronological_timeline: [
        { ...confirmedReceipt.evidence_synthesis.confirmed_components[0]!, component_id: "confirmed-1", observation_ids: ["obs-1"],
          canonical_key: "arrival", effective_iso: clock },
        { ...confirmedReceipt.evidence_synthesis.confirmed_components[0]!, canonical_key: "departure", effective_iso: "2023-09-15T00:00:00Z" }
      ],
      span_days_earliest_to_latest: 3
    }
  };
  for (const [question, days, endpointCount] of [["conv-26:153", 44, 2], ["conv-26:86", 0, 1], ["conv-26:157", 0, 1]] as const) {
    const incidentalTimeline = datedReceipt.evidence_synthesis!.chronological_timeline.slice(0, endpointCount).map((item, i) =>
      i === 0 ? item : { ...item, effective_iso: "2023-10-27T00:00:00.000Z" });
    const echo: TaskDeliveryReceipt = { ...datedReceipt, evidence_synthesis: {
      ...datedReceipt.evidence_synthesis!, chronological_timeline: incidentalTimeline, span_days_earliest_to_latest: days
    } };
    expect(prepareQaTaskReaderContext(openQa, echo, navigation, navigation), question)
      .toMatchObject({ withheldReason: "no_grounded_reduction", delivered: navigation });
  }
  const emptyJoin: TaskDeliveryReceipt = { ...receipt, evidence_synthesis: { ...receipt.evidence_synthesis!,
    relational_join: { goal_satisfaction: [], joined_bindings: [], partial_bindings: [], goal_pair_day_delta: null, goal_pair_day_range: null }
  } };
  expect(prepareQaTaskReaderContext(endpoints, emptyJoin, navigation, navigation).withheldReason).toBe("no_grounded_reduction");
  const joined: TaskDeliveryReceipt = { ...emptyJoin, evidence_synthesis: { ...emptyJoin.evidence_synthesis!,
    relational_join: { ...emptyJoin.evidence_synthesis!.relational_join!, joined_bindings: [{ boat: "aster" }] }
  } };
  expect(prepareQaTaskReaderContext(openQa, joined, navigation, navigation).withheldReason).toBe("no_grounded_reduction");
  const joinContract = { ...openQa, premise_goals: [{ goal_id: "boat" }] };
  const joinContext = prepareQaTaskReaderContext(joinContract, joined, navigation, navigation);
  expect(joinContext.verifiedReductionBlock).toContain('"joined_bindings":[{"boat":"aster"}]');
  expect(buildQaAnswerContextReceipt(joinContext.delivered, joinContext.verifiedReductionBlock, joinContext.bundleDelivery))
    .toMatchObject({ dependencyVerification: { allSatisfied: true } });
  const guardSpan = { ...issued(PIN_A, 1, "exposure", part.start_byte, first), workspace_id: "workspace",
    root_id: "missing-guard-root", source_version: target.source_version, content_digest: target.content_digest };
  const guarded = { ...joined, guard_conditions: [{ expr: { op: "var", var_id: "dated" } as const,
    provenance: { kind: "source_witness", supporting_spans: [guardSpan] } as const }] };
  expect(prepareQaTaskReaderContext(joinContract, guarded, navigation, navigation)).toMatchObject({
    withheldReason: "operand_pins_missing_from_reader_context",
    withheldDependencyVerification: { missingDependencies: [{ dependencyId: "guard:0" }] }
  });
  const closedEmpty = prepareQaTaskReaderContext(enumerate, {
    ...receipt, scope_status: "exhausted_under_contract", conditional_on_extraction: false, semantic_status: "certified_complete",
    task_answer_bounds: { min: 0, max: 0, singleton_answer: [] },
    recoverable_observation_ids: [], operand_pins: [],
    evidence_synthesis: { ...receipt.evidence_synthesis!, abstention_guard: "abstain_no_mentions" }
  }, [], []);
  expect(closedEmpty.verifiedReductionBlock).toContain('"conditional_on_extraction":false');
  expect(closedEmpty.verifiedReductionBlock).toContain('"abstention_guard":"abstain_no_mentions"');
  const datedCandidates = [
    { ...candidate, canonical_key: "possible arrival", effective_iso: clock },
    { ...candidate, component_id: "cand-2", observation_ids: ["obs-2"],
      canonical_key: "possible departure", effective_iso: "2023-09-15T00:00:00Z" }
  ];
  const candidateChronology = prepareQaTaskReaderContext(endpoints, {
    ...receipt, recoverable_observation_ids: confirmedReceipt.recoverable_observation_ids, operand_pins: confirmedReceipt.operand_pins,
    evidence_synthesis: {
      ...receipt.evidence_synthesis!,
      candidate_unknown_component_count: 2, candidate_components: datedCandidates, chronological_timeline: datedCandidates,
      span_days_earliest_to_latest: 3, identity_quotient: { sort: "entity", witnessed: [], observed_count_range: [0, 2] }
    }
  }, navigation, navigation);
  expect(candidateChronology.withheldReason).toBe("no_grounded_reduction");
  const withStates = prepareQaTaskReaderContext(latest, {
    ...confirmedReceipt,
    evidence_synthesis: {
      ...confirmedReceipt.evidence_synthesis,
      intensive_state_resolutions: [{
        ...resolution, maximal_alternatives: [
          ...resolution.maximal_alternatives,
          { observation_id: "obs-2", value: "x".repeat(90), qualification: "true", occurrence_interval: null }
        ]
      }]
    }
  }, navigation, navigation);
  expect(withStates.verifiedReductionBlock).toContain(`"effective_iso":"${clock}","time_basis":"utterance_recording_time","qualification":"unknown"`);
  const rendered = JSON.parse(withStates.verifiedReductionBlock!.split("\n").at(-1)!);
  expect(rendered.intensive_state_resolutions).toEqual([{
    state_key: "default_state", status: "ambiguous",
    maximal_alternatives: [{ value: first, qualification: "unknown" }, { value: `${"x".repeat(79)}…`, qualification: "true" }]
  }]);
  expect(withStates.verifiedReductionBlock).not.toContain("latest_active_component");
  expect("Verified Core Evidence Reduction:\n".length + JSON.stringify(rendered).length).toBeLessThan(1_000);

  for (const candidateOnly of [false, true]) {
    const emptyQuotient = prepareQaTaskReaderContext(enumerate, {
      ...receipt, evidence_synthesis: {
        ...receipt.evidence_synthesis!,
        has_any_non_disqualified_evidence: candidateOnly,
        candidate_unknown_component_count: candidateOnly ? 1 : 0,
        candidate_components: candidateOnly ? [candidate] : [],
        disqualified_mentions: candidateOnly ? [] : [{
          observation_id: "obs-1", canonical_key: candidate.canonical_key, speaker: null,
          reason: "realization_mismatch", verbatim_quote: first
        }],
        ordered_state_revisions: [], intensive_state_resolutions: [],
        abstention_guard: candidateOnly ? "grounded_evidence_present" : "abstain_only_disqualified_mentions",
        identity_quotient: { sort: "entity", witnessed: [], observed_count_range: [0, 0] }
      }
    }, navigation, navigation);
    expect(emptyQuotient.withheldReason).toBe("no_grounded_reduction");
  }
});
