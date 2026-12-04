import { afterEach, expect, it, vi } from "vitest";
import { TaskDeliveryReceiptSchema } from "@do-soul/alaya-protocol";
import { computeExposureSlicePin } from "@do-soul/alaya-core";
import { buildQaAnswerContextReceipt, MAX_PACKED_READER_PASSAGES } from "../../../runs/qa/qa-answer-context.js";
import { runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";
import { collectPublicQaEvidence } from "../../../runs/qa/qa-public-recall.js";
import { prepareQaTaskReaderContext } from "../../../runs/qa/qa-task-evidence-render.js";
import { measureQaTaskPassageNovelty } from "../../../runs/qa/qa-task-passage-novelty.js";

afterEach(() => vi.unstubAllEnvs());

it.each([
  { displacedByBudget: "slot_cap", extraChars: 25, cap: 18_000 },
  { displacedByBudget: "both", extraChars: 17_000, cap: 18_000 },
  { displacedByBudget: "char_cap", extraChars: 200, cap: 160 }
])("reports $displacedByBudget for the candidate the Reader cannot fit", async ({ displacedByBudget, extraChars, cap }) => {
  vi.stubEnv("ALAYA_BENCH_QA_CONTEXT_CHARS", String(cap));
  const keptCount = displacedByBudget === "char_cap" ? 1 : MAX_PACKED_READER_PASSAGES;
  const items = [
    ...Array.from({ length: keptCount }, (_, i) => ({ object_id: `turn-${i}`, content: `Distinct turn number ${i}.` })),
    { object_id: "conv-30:25", content: "Omitted candidate.".padEnd(extraChars, ".") }
  ];
  const selectorChat = vi.fn(async () => "unparseable");
  const result = await runPublicQaNavigation({ question: "What happened?", questionDate: "2026-01-01",
    selectorChat, runRecall: async () => ({ items }), runOpenPointer: vi.fn() });
  expect(result.delivered.map(({ objectId }) => objectId)).toEqual(items.slice(0, keptCount).map(({ object_id }) => object_id));
  expect(result.stats).toMatchObject({ executionStopReason: "thin_packed", curatorCalls: 0,
    displacedCandidateCount: 1, displacedByBudget });
  expect(buildQaAnswerContextReceipt(result.delivered).context.length).toBeLessThanOrEqual(cap);
  expect(selectorChat).toHaveBeenCalledTimes(1);
});

function openQaReceipt(workspace_id: string, rootId: string, end_byte: number) {
  return TaskDeliveryReceiptSchema.parse({
    schema_version: 1, receipt_digest: "receipt", workspace_id, request_digest: "request", delivery_id: "task", snapshot_id: "snapshot",
    program_kind: "task_evidence", task_contract_version: 1, task_revision: "task", observation_producer: "caller", selector_mode: "select",
    encoder_id: "passage_v1", within_wire_budget: true, exposure_digests: [], candidate_count: 1, selected_roots: [rootId],
    recoverable_observation_ids: [], recoverable_edge_ids: [], dropped_or_stale_observation_ids: [], unopened_directory_labels: [],
    semantic_status: "partial_with_bounds", has_informative_bound: false, execution_status: "budget_exhausted", scope_status: "open",
    certificate_assumptions: [], observed_count_bounds: { min: 0, max: 0, bound_status: "exact_chromatic" },
    task_answer_bounds: { min: 0, max: "unbounded" },
    stage_timings_ms: { compile_ms: 0, acquire_ms: 0, observe_ms: 0, select_ms: 0, encode_ms: 0, verify_ms: 0, total_ms: 0 },
    resource_vector: { wire_bytes: 1, max_encoded_bytes: 65536, max_total_tokens: 65536, max_total_tokens_unit: "utf8_bytes",
      delivered_slot_count: 1, page_budget: 2, interval_union_bytes: end_byte, work_units_spent: 0, memory_bytes_spent: 0,
      native_bytes_read: 0, provider_calls: 0, garden_enqueue: 0, open_actions_taken: 1 }
  });
}

it.each([
  { cap: 800, expanded: false, keepBackground: false },
  { cap: 1_100, expanded: true, keepBackground: false },
  { cap: 1_600, expanded: true, keepBackground: true }
])("retains selected witnesses and fits Core expansion before background at $cap chars", ({ cap, expanded, keepBackground }) => {
  vi.stubEnv("ALAYA_BENCH_QA_CONTEXT_CHARS", String(cap));
  const workspace_id = "workspace";
  const source_target = { root_kind: "source_record", root_id: "source", source_version: "1", content_digest: `sha256:${"a".repeat(64)}` };
  const original = "The witness trained for the race with Caroline.".padEnd(570, ".");
  const pinned = (end_byte: number) => {
    const text = original.slice(0, end_byte);
    const pin = computeExposureSlicePin({ workspace_id, ...source_target, start_byte: 0, end_byte });
    return collectPublicQaEvidence({ items: [{ source_target, fragments: [{ text, start_byte: 0, end_byte,
      issued_spans: [{ span_id: `sp_${pin}_S1`, kind: "exposure", rel_start: 0, rel_end: end_byte, abs_start: 0, abs_end: end_byte, text }]
    }] }] }).passages[0]!;
  };
  const [selected, background] = collectPublicQaEvidence({ items: [
    { object_id: "selected", content: "Another witness was selected by the curator.".padEnd(370, ".") },
    { object_id: "background", content: "Background conversation from the session.".padEnd(450, ".") }
  ] }).passages;
  const narrow = pinned(72), wide = pinned(original.length);
  const selectedWitnesses = [narrow, selected!];
  const backgroundPool = [background!];
  const receipt = openQaReceipt(workspace_id, source_target.root_id, original.length);
  const prepared = prepareQaTaskReaderContext({ objective: { kind: "open_qa" } }, receipt, [wide],
    [...selectedWitnesses, ...backgroundPool], { selectedWitnesses, backgroundPool });
  expect(prepared.delivered).toEqual([expanded ? wide : narrow, selected, ...(keepBackground ? backgroundPool : [])]);
  const rendered = buildQaAnswerContextReceipt(prepared.delivered, prepared.verifiedReductionBlock, prepared.bundleDelivery);
  expect(rendered.replayVerified).toBe(true);
  expect(rendered.clipped).toBe(false);
  expect(rendered.context.length).toBeLessThanOrEqual(cap);
});

it("admits Melanie's novel Core witness before background when synthesis is withheld", async () => {
  const items = Array.from({ length: 32 }, (_, i) => ({ object_id: `background-${i}`,
    content: `Navigation turn number ${i}.`.padEnd(965, ".") }));
  const nav = await runPublicQaNavigation({ question: "Did Melanie run the race?", questionDate: "2026-01-01",
    selectorChat: async () => '{"relevant":[1],"open_directory":[]}', runRecall: async () => ({ items }), runOpenPointer: vi.fn() });
  expect(nav.selectedWitnesses.map(({ objectId }) => objectId)).toEqual(["background-0"]);
  expect(nav.backgroundPool).toHaveLength(32);
  expect(buildQaAnswerContextReceipt(nav.delivered).context.length).toBeGreaterThan(17_000);
  const workspace_id = "workspace";
  const text = "I trained for the race with Caroline, but I did not start.";
  const source_target = { root_kind: "source_record", root_id: "race", source_version: "1", content_digest: `sha256:${"a".repeat(64)}` };
  const end_byte = Buffer.byteLength(text);
  const pin = computeExposureSlicePin({ workspace_id, ...source_target, start_byte: 0, end_byte });
  const task = collectPublicQaEvidence({ items: [{ source_target, fragments: [{
    text, speaker: "Melanie", start_byte: 0, end_byte,
    issued_spans: [{ span_id: `sp_${pin}_S1`, kind: "exposure", rel_start: 0, rel_end: end_byte, abs_start: 0, abs_end: end_byte, text }]
  }] }] }).passages;
  const receipt = openQaReceipt(workspace_id, source_target.root_id, end_byte);
  const contract = { objective: { kind: "open_qa" as const } };
  const prepared = prepareQaTaskReaderContext(contract, receipt, task, nav.delivered, nav);
  expect(prepared.withheldReason).toBe("no_grounded_reduction");
  expect(prepared.delivered.map(({ objectId }) => objectId).slice(0, 3)).toEqual(["background-0", "race", "background-1"]);
  const rendered = buildQaAnswerContextReceipt(prepared.delivered, prepared.verifiedReductionBlock, prepared.bundleDelivery);
  expect(rendered.replayVerified).toBe(true);
  expect(rendered.context).toContain("speaker=Melanie");
  expect(rendered.context).toContain(text);
  expect(measureQaTaskPassageNovelty(workspace_id, nav.delivered, task, rendered.exposures).task_novel_passages_reader_visible).toBe(1);
  expect(prepareQaTaskReaderContext(contract, receipt, [], nav.delivered, nav).delivered).toEqual(nav.delivered);
});

it("keeps the exact navigation order when every Core passage is covered and reduction is withheld", () => {
  const workspace_id = "workspace";
  const navigation = ["selected", "first-background", "second-background"].map((root_id) => {
    const text = `Grounded text for ${root_id}.`;
    const source_target = { root_kind: "source_record", root_id, source_version: "1", content_digest: `sha256:${"a".repeat(64)}` };
    const end_byte = Buffer.byteLength(text);
    const pin = computeExposureSlicePin({ workspace_id, ...source_target, start_byte: 0, end_byte });
    return collectPublicQaEvidence({ items: [{ source_target, fragments: [{ text, start_byte: 0, end_byte,
      issued_spans: [{ span_id: `sp_${pin}_S1`, kind: "exposure", rel_start: 0, rel_end: end_byte, abs_start: 0, abs_end: end_byte, text }]
    }] }] }).passages[0]!;
  });
  expect(navigation.every(({ pinned }) => pinned)).toBe(true);
  const [selected, firstBackground, secondBackground] = navigation;
  const prepared = prepareQaTaskReaderContext({ objective: { kind: "open_qa" } },
    openQaReceipt(workspace_id, secondBackground!.objectId, secondBackground!.content.length),
    [{ ...secondBackground! }, { ...firstBackground! }], navigation,
    { selectedWitnesses: [selected!], backgroundPool: [firstBackground!, secondBackground!] });
  expect(prepared.verifiedReductionBlock).toBeUndefined();
  expect(prepared.delivered).toEqual(navigation);
  prepared.delivered.forEach((passage, index) => expect(passage).toBe(navigation[index]));
});
