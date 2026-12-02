import { admitGroundedObservation, fieldContractSha256, issueHostSpanCatalog, issuePublicSpansForSlice, requireHostSpan, verifyDecodedDeliveryEvidence } from "@do-soul/alaya-core";
import {
  projectPassageRecallResponse, SoulMemorySearchResponseWireSchema, SoulOpenPointerResponseSchema, SoulRecallPassageResponseSchema,
  type FragmentSpanIssuer, type GroundedObservation, type SourceExposureDescriptor, type TaskContract
} from "@do-soul/alaya-protocol";
import { describe, expect, it, vi } from "vitest";
import { mergeMemberIndex } from "../../../cli/manifest-qa/execute.js";
import { buildQaAnswerContextReceipt, selectReaderCalculationDisclosure } from "../../../runs/qa/qa-answer-context.js";
import { buildDistilledQaAnswerContext } from "../../../runs/qa/qa-chunked-reader.js";
import { packDeliveredPassagesForReader } from "../../../runs/qa/qa-session-passage-pack.js";
import { collectVisibleIntervalsFromExposures, projectCandidateSlice } from "../../../runs/qa/qa-visible-calculation.js";

const WORKSPACE = "ws-reader-proof", DELIVERY = "delivery-reader", REVISION = "reader-task";
const WHEN = "2025-04-09T12:00:00Z";
const FLOWER = "Jun tended the orchid bed.";
const UNKNOWN = "Jun may visit the water garden.";
const WITNESS_TEXT = `🐈 看见花圃。\n${FLOWER}\nNo special supplies.`;
const DISCLOSURE = [1, "original_body", "checked_record", null, WHEN, { kind: "known", at: WHEN }, { kind: "open", from: WHEN },
  "within_interval", { kind: "source_only", qualification: "not_current_proof" }] as const;

function source(root_id: string, text: string, start_byte = 0): SourceExposureDescriptor {
  return {
    workspace_id: WORKSPACE, root_id, source_version: "v1", content_digest: `sha256:${fieldContractSha256(root_id + text)}`,
    start_byte, end_byte: start_byte + Buffer.byteLength(text), text
  };
}

const WITNESS = source("orchid-source", WITNESS_TEXT, 17);
const CANDIDATE = source("unresolved-source", UNKNOWN);

function target(exposure: SourceExposureDescriptor) {
  return {
    kind: "source_evidence", root_kind: "source_record", workspace_id: exposure.workspace_id, root_id: exposure.root_id,
    source_version: exposure.source_version, content_digest: exposure.content_digest, evidence_object_id: null,
    span: {
      content_start: exposure.start_byte, content_end: exposure.end_byte, retained_extent: "body",
      content_complete: true, original_complete: true
    }
  } as const;
}

const issueFragmentSpans: FragmentSpanIssuer = (fragment, pin) => pin === undefined ? [] : issuePublicSpansForSlice({
  workspaceId: WORKSPACE, rootId: pin.root_id, sourceVersion: pin.source_version, contentDigest: pin.content_digest,
  startByte: fragment.start_byte, endByte: fragment.end_byte, text: fragment.text
});

function ordinaryWire(exposures: readonly SourceExposureDescriptor[]) {
  return SoulMemorySearchResponseWireSchema.parse({
    delivery_id: DELIVERY, total_count: exposures.length,
    results: exposures.map((exposure) => ({
      object_kind: "source_evidence", target: target(exposure), content_preview: exposure.text, relevance_score: 0.9,
      payload_available: true, evidence_pointers: [], selection_reason: "Source hit", source_channels: ["conditional_field"],
      score_factors: { activation: 0.9, relevance: 0.9 },
      budget_state: {
        token_estimate: Buffer.byteLength(exposure.text), max_entries: 100, max_total_tokens: 200_000,
        remaining_entries: 100 - exposures.length, remaining_tokens: 100_000, within_budget: true
      },
      source_disclosure: DISCLOSURE
    }))
  });
}

function admitted(exposure: SourceExposureDescriptor, label: string, quote: string, observationId: string, categoryMatch: "true" | "unknown") {
  const catalog = issueHostSpanCatalog({ ...exposure, delivery_slot: { delivery_id: DELIVERY, label } }, { pin_span_ids: true });
  const result = admitGroundedObservation(catalog, {
    observation_id: observationId, task_revision: REVISION, root_id: exposure.root_id, source_version: exposure.source_version,
    content_digest: exposure.content_digest, mention_span_id: requireHostSpan(catalog, quote).span_id,
    canonical_key: observationId, subject_match: "true", category_match: categoryMatch, realization_state: "realized_current",
    temporal_reading: { kind: "undated" }
  });
  if (result.status !== "admitted") throw new Error(result.reason);
  return result.observation;
}

function verifiedPage(
  exposures: readonly SourceExposureDescriptor[], observations: readonly GroundedObservation[],
  objective: TaskContract["objective"] = { kind: "at_least_k", threshold_k: 1 }
) {
  const companion_wire = ordinaryWire(exposures);
  const projection = { issueFragmentSpans };
  const wire = SoulRecallPassageResponseSchema.parse(projectPassageRecallResponse(companion_wire, projection));
  const receipt = verifyDecodedDeliveryEvidence({
    wire, companion_wire, companion_projection_options: projection, workspace_id: WORKSPACE, request_digest: "reader-test",
    snapshot_id: "reader-snapshot", program_kind: "native_query", selector_mode: "select", candidate_count: exposures.length,
    selected_roots: exposures.map((exposure) => exposure.root_id),
    task_evidence: {
      mode: "select", observations,
      contract: {
        contract_version: 1, task_revision: REVISION, query_digest: "reader-query", query_tokens: ["Jun", "garden"],
        objective, subject_requirement: "attributed_match", temporal_requirement: { kind: "any" },
        allowed_realization_states: ["realized_current"], declared_scope: { domain_id: "reader-domain", scope_kind: "open_corpus" }
      }
    },
    stage_timings_ms: { compile_ms: 0, acquire_ms: 0, observe_ms: 0, select_ms: 0, encode_ms: 0, verify_ms: 0, total_ms: 0 },
    resource_vector: {
      max_encoded_bytes: 1_000_000, max_total_tokens: 200_000, max_total_tokens_unit: "utf8_bytes", page_budget: exposures.length,
      work_units_spent: 0, memory_bytes_spent: 0, native_bytes_read: 0, provider_calls: 0, garden_enqueue: 0, open_actions_taken: 0
    }
  });
  return SoulRecallPassageResponseSchema.parse({ ...wire, task_delivery_receipt: receipt });
}

function renderPage(finalRecall: unknown, pointerResponses?: readonly unknown[]) {
  const { passages } = packDeliveredPassagesForReader({ finalRecall, ...(pointerResponses === undefined ? {} : { pointerResponses }) });
  const calculation = selectReaderCalculationDisclosure(finalRecall);
  return buildQaAnswerContextReceipt(passages, { ...(calculation === undefined ? {} : { calculation }) });
}

it("deduplicates repeated directory slots and preserves equal summaries from distinct recall deliveries", () => {
  const line = "Attended a ceramics class.";
  const first = { delivery_id: "delivery-a", directory: [{ label: "R02", date: "2025-01-01", line }, { label: "R03", date: null, line }] };
  const second = { delivery_id: "delivery-b", directory: [{ label: "R02", date: "2025-01-04", line }] };
  const unaddressed = { member_index: [{ date: "2025-01-05", line }, { date: "2025-01-06", line }] };
  const memberIndex = mergeMemberIndex([first, first, second, unaddressed, unaddressed], "When was ceramics class?", [], false);
  expect(memberIndex).toHaveLength(5);
  expect(memberIndex.map((entry) => entry.date)).toEqual(["2025-01-01", null, "2025-01-04", "2025-01-05", "2025-01-06"]);
  const reader = buildQaAnswerContextReceipt([], { memberIndex });
  expect(reader.context).toContain("[R02 | delivery=delivery-a | recorded=2025-01-01]");
  expect(reader.context).toContain("[R02 | delivery=delivery-b | recorded=2025-01-04]");
  expect(reader.context).toContain(`[R03] ${line}`);
  expect(reader.exposures).toEqual([]);
});

describe("public reader proof projection", () => {
  it("discloses Core's open positive singleton from a strict label-only passage, with the actual UTF-8 operand visible", () => {
    const page = verifiedPage([WITNESS], [admitted(WITNESS, "R01", FLOWER, "orchid", "true")]);
    expect(page.items[0]).not.toHaveProperty("source_target");
    expect(page.items[0]).not.toHaveProperty("target");
    expect(page.task_delivery_receipt).toMatchObject({
      recoverable_observation_ids: ["orchid"], scope_status: "open", semantic_status: "certified_complete",
      task_answer_bounds: { min: 1, max: "unbounded", singleton_answer: "true" }
    });
    const output = renderPage(page);
    expect(output.calculationDisclosed).toBe(true);
    expect(output.context).toContain("semantic_status=certified_complete");
    expect(output.context).toContain("task_answer_bounds.singleton_answer=true");
    expect(output.context).toContain(WITNESS_TEXT);
  });

  it.each([
    ["root", { root_id: "same-text-different-root" }],
    ["version", { source_version: "v2" }],
    ["digest", { content_digest: `sha256:${"e".repeat(64)}` }],
    ["text", { text: WITNESS_TEXT.replace("orchid", "dahlia") }]
  ])("rejects a substituted passage with altered %s, and accepts a matching full public open", (_name, change) => {
    const verified = verifiedPage([WITNESS], [admitted(WITNESS, "R01", FLOWER, "orchid", "true")]);
    const alternate = projectPassageRecallResponse(ordinaryWire([{ ...WITNESS, ...change }]), { issueFragmentSpans });
    const substituted = SoulRecallPassageResponseSchema.parse({ ...alternate, task_delivery_receipt: verified.task_delivery_receipt });
    expect(renderPage(substituted).calculationDisclosed).toBe(false);
    const open = SoulOpenPointerResponseSchema.parse({
      object_kind: "source_evidence", target: target(WITNESS),
      content: {
        object_kind: "source_evidence", schema_version: 1, content: WITNESS.text, domain_tags: [], evidence_refs: [],
        span: target(WITNESS).span, source_disclosure: DISCLOSURE
      }
    });
    expect(renderPage(substituted, [open]).context).toContain("task_answer_bounds.singleton_answer=true");
  });

  it("requires the entire operand subspan and avoids crediting a UTF-16 cut inside a multi-byte character", () => {
    const page = verifiedPage([WITNESS], [admitted(WITNESS, "R01", FLOWER, "orchid", "true")]);
    const [passage] = packDeliveredPassagesForReader({ finalRecall: page }).passages;
    expect(passage!.sourceSegments).toHaveLength(1);
    expect(collectVisibleIntervalsFromExposures([passage!], [{ includedContentChars: 1 }])).toEqual([]);
    const start = WITNESS_TEXT.indexOf(FLOWER);
    const calculation = selectReaderCalculationDisclosure(page)!;
    expect(buildQaAnswerContextReceipt([projectCandidateSlice(passage!, start, start + FLOWER.length - 1)], { calculation }).calculationDisclosed).toBe(false);
    expect(buildQaAnswerContextReceipt([projectCandidateSlice(passage!, start, start + FLOWER.length)], { calculation }).context).toContain("task_answer_bounds.singleton_answer=true");
  });

  it("removes both bounds and their informative flag when only the unknown component remains visible", () => {
    const page = verifiedPage([CANDIDATE, WITNESS], [
      admitted(CANDIDATE, "R01", UNKNOWN, "tentative", "unknown"), admitted(WITNESS, "R02", FLOWER, "orchid", "true")
    ], { kind: "exact_count" });
    expect(page.task_delivery_receipt?.has_informative_bound).toBe(true);
    expect(page.task_delivery_receipt?.task_answer_bounds).not.toHaveProperty("singleton_answer");
    const { passages } = packDeliveredPassagesForReader({ finalRecall: page });
    const calculation = selectReaderCalculationDisclosure(page)!;
    const output = buildQaAnswerContextReceipt(passages.filter((passage) => passage.content.includes(UNKNOWN)), { calculation });
    expect(output.calculationDisclosed).toBe(true);
    expect(output.context).toContain("candidate_components");
    expect(output.context).toContain('unresolved.dropped_or_stale_observation_ids=["orchid"]');
    expect(output.context).not.toMatch(/has_informative_bound|task_answer_bounds|observed_count_bounds/);
    expect(output.context).not.toContain(FLOWER);
  });

  it("reserves an unquoted witness beyond the generic multi-Map budget and grounds the final calculation in its visible bytes", async () => {
    const distractors = Array.from({ length: 18 }, (_, index) => source(`filler-${index}`, `Ordinary unrelated filler ${index}. ${"x".repeat(3000)}`));
    const page = verifiedPage([...distractors, WITNESS], [admitted(WITNESS, "R19", FLOWER, "orchid", "true")]);
    const { passages } = packDeliveredPassagesForReader({ finalRecall: page });
    const ordered = [...passages.filter((passage) => !passage.content.includes(FLOWER)), ...passages.filter((passage) => passage.content.includes(FLOWER))];
    expect(ordered.slice(0, -1).reduce((chars, item) => chars + item.content.length, 0)).toBeGreaterThan(42_000);
    const chat = vi.fn(async (_system: string, prompt: string) => JSON.stringify({
      hits: prompt.includes("Ordinary unrelated filler") ? [{ handle: "B1", quote: "Ordinary unrelated filler" }] : []
    }));
    const output = await buildDistilledQaAnswerContext({
      delivered: ordered, extras: { calculation: selectReaderCalculationDisclosure(page)! },
      chat, question: "Did Jun plant any flowers?", questionDate: "2025-05-01"
    });
    expect(chat.mock.calls.length).toBeGreaterThan(1);
    expect(output.context).toContain("task_answer_bounds.singleton_answer=true");
    expect(output.exposures.some((exposure) => exposure.objectId === `${DELIVERY}:R19` && exposure.includedContentChars > 0)).toBe(true);
    expect(output.context).toContain(FLOWER);
  });
});
