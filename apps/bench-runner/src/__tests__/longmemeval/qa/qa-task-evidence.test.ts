import { expect, it, vi } from "vitest";
import { CallerTaskEvidenceRequestSchema } from "@do-soul/alaya-protocol";
import { ANSWER_SYSTEM_UNIVERSAL } from "../../../runs/qa/qa-harness.js";
import { runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";
import { optionalQaStep, QaExitReserveProtected } from "../../../runs/qa/qa-host-task-state.js";
import { collectPublicQaEvidence } from "../../../runs/qa/qa-public-recall.js";
import { runQaTaskEvidence } from "../../../runs/qa/qa-task-evidence.js";
import { CURATOR_SYSTEM, FINAL_CURATOR_SYSTEM } from "../../../runs/qa/qa-witness-curator.js";

const target = { root_kind: "source_record", root_id: "record", source_version: "version",
  content_digest: `sha256:${"a".repeat(64)}` } as const;
const PIN_A = "0123456789abcdef";
const PIN_B = "fedcba9876543210";
const first = "I counted 7 baskets yesterday.";
const second = "I counted 5 boxes today.";
const clock = "2023-09-13T00:00:00.000Z";

function issued(pin: string, ordinal: number, kind: string, start: number, text: string) {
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
        expect(system).toContain('"allowed_realization_states" must always be a JSON array');
        expect(system).toContain('"subject_requirement" must be a string, never an object');
        expect(system).toContain('use "any" or omit it');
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
  ['{"status":"contract","contract":{"objective":{"kind":"open_qa"},"allowed_realization_states":"realized_current"}}', "invalid_contract"],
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
    question: "What baskets did I count?", questionDate: clock, delivered: deliveredPassages(), runRecall,
    chat: async (_system, _user, options) => options?.maxOutputTokens === 280 ? contractReply : '{"observations":[]}'
  });
  expect(result.outcome).toMatchObject({ status, attempted: false, proposals_submitted: 0, reader_synthesis_consumed: false });
  expect(runRecall).not.toHaveBeenCalled();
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

it("gives navigation, curation, and answering distinct semantic instructions", async () => {
  const selectorChat = vi.fn(async (_system: string) => '{"relevant":[1]}');
  await runPublicQaNavigation({
    question: "What did I count?", questionDate: clock, selectorChat,
    runRecall: async () => ({ items: [{ content: first }] }), runOpenPointer: vi.fn()
  });
  expect(selectorChat.mock.calls[0]![0]).toContain("A later recording can describe an older event.");
  expect(CURATOR_SYSTEM).toContain('obligations: up to 8 unresolved candidate gaps');
  expect(FINAL_CURATOR_SYSTEM).toContain("prior gap IDs resolved by corroborating passages in keep");
  expect(ANSWER_SYSTEM_UNIVERSAL).toContain("A later recording that recalls an older event does not supersede a more recent event.");
});
