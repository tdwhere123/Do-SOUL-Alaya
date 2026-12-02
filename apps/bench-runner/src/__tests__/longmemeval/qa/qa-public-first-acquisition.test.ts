import { bindCallerTaskEvidence, fieldContractSha256, issuePublicSpansForSlice, verifyDecodedDeliveryEvidence } from "@do-soul/alaya-core";
import { CallerTaskEvidenceRequestSchema, SoulRecallPassageResponseSchema, bridgeRecallQuery, type PublicIssuedSpan } from "@do-soul/alaya-protocol";
import { expect, it, vi } from "vitest";
import { COORDINATE_PLANNER_SYSTEM } from "../../../runs/qa/qa-contract-compiler.js";
import { runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";
import { hasNewReceiptSourceIntervals } from "../../../runs/qa/qa-receipt-feedback.js";

const question = "Which kiln studio did Elena join?";
const isoClock = "2023-06-20T00:00:00.000Z";
const workspaceId = "qa-fixture";
const seedText = "Elena looked at a kiln studio directory.";
const nativeText = "Elena joined Bluebell Kiln Studio in May.";
const fallbackText = "Elena saw a flyer for Bluebell Kiln Studio.";
const explicitText = "Elena kept the membership application with her class notes.";
const premiseGoals = [
  { goal_id: "membership", predicate: "joined studio", focus_tokens: ["Bluebell"] },
  { goal_id: "application", predicate: "kept application" }
];

function target(id: string, text: string) {
  return { root_kind: "source_record" as const, root_id: id, source_version: "v1", content_digest: `sha256:${fieldContractSha256(text)}` };
}

function page(deliveryId: string, directory: readonly { label: string; line: string }[] = [], issuedSpans?: readonly PublicIssuedSpan[]) {
  return SoulRecallPassageResponseSchema.parse({
    response_view: "passage", passage_version: 1, passage_kind: "page", delivery_id: deliveryId,
    total_count: 1, items: [{
      kind: "source_passage", label: "R01", payload_available: true,
      fragments: [{ start_byte: 0, end_byte: seedText.length, text: seedText,
        ...(issuedSpans === undefined ? {} : { issued_spans: issuedSpans }) }],
      coverage: { covered_intervals: [{ start_byte: 0, end_byte: seedText.length }], retained_extent: "body",
        more_before: false, more_after: false, next_offset: null, original_fidelity: "original_body" }
    }],
    directory: directory.map((row) => ({ ...row, kind: "directory_statement", producer: "first-message", date: null, in_pool: false }))
  });
}

function opened(id: string, text: string) {
  return {
    object_kind: "source_evidence", target: { kind: "source_evidence", ...target(id, text) },
    content: { content: text, span: { content_start: 0, content_end: text.length, content_complete: true },
      issued_spans: [{ span_id: `sp_${fieldContractSha256(id).slice(0, 16)}_S1`, kind: "exposure", rel_start: 0, rel_end: text.length,
        abs_start: 0, abs_end: text.length, text }] }
  };
}

it("distinguishes physical roots with identical text and excludes already exposed byte intervals", () => {
  const pin = target("known-source", seedText);
  const issued = issuePublicSpansForSlice({ workspaceId, rootId: pin.root_id, sourceVersion: pin.source_version,
    contentDigest: pin.content_digest, startByte: 0, endByte: seedText.length, text: seedText });
  const seen = page("already-read", [], issued);
  const splitAt = 17;
  const differentFragmentLayout = { results: [{ object_kind: "source_evidence", target: { kind: "source_evidence", ...pin },
    fragments: [
      { start_byte: 0, end_byte: splitAt, text: seedText.slice(0, splitAt) },
      { start_byte: splitAt, end_byte: seedText.length, text: seedText.slice(splitAt) }
    ] }] };

  expect(hasNewReceiptSourceIntervals([differentFragmentLayout], [seen], workspaceId)).toBe(false);
  expect(hasNewReceiptSourceIntervals([opened("other-source", seedText)], [opened(pin.root_id, seedText)], workspaceId)).toBe(true);
  expect(hasNewReceiptSourceIntervals([page("unbound")], [seen], workspaceId)).toBe(false);
});

it.each([true, false])("uses early Core actions before grounding and keeps the fallback for unreadable opens (%s)", async (readable) => {
  const seed = page("seed-page", [
    { label: "R03", line: "Elena's class notes" },
    { label: "R04", line: "Elena kiln studio directory" }
  ]);
  const early = page("contract-page", [
    { label: "R17", line: "Elena kiln studio membership at Bluebell" },
    { label: "R21", line: "Elena kiln studio renewal application" }
  ]);
  const phases: string[] = [];
  const openedLabels: string[] = [];
  let nativeLabels: string[] = [];
  let nativePhases: string[] = [];
  let earlyContract: unknown;
  const runRecall = vi.fn(async (args: Record<string, unknown>) => {
    if (args.query === "explicit firing log") {
      phases.push("planner-bridge");
      return page("bridge-page");
    }
    if (args.query !== question) {
      const phase = `receipt-bridge:${String(args.query)}`;
      expect(nativePhases).toContain(phase);
      phases.push(phase);
      return page("receipt-bridge-page");
    }
    if (args.task_evidence === undefined) {
      phases.push("ordinary-seed");
      expect(args.query_coordinates).toBeUndefined();
      return seed;
    }
    const taskEvidence = CallerTaskEvidenceRequestSchema.parse(args.task_evidence);
    if (args.max_results === 20) {
      phases.push("grounded");
      expect(taskEvidence.contract).toEqual(earlyContract);
      expect(taskEvidence.observation_proposals).toHaveLength(1);
      return page("grounded-page");
    }
    phases.push("contract-only");
    expect(args.max_results).toBe(24);
    expect(args.include_issued_spans).toBe(true);
    expect(args.query_coordinates).toEqual({ evidence_relation: "derived",
      evidence_conditions: [{ statement: "Elena joined a kiln studio", speaker: "user", anchors: ["Elena", "kiln"] }] });
    expect(taskEvidence.observation_proposals).toBeUndefined();
    expect(taskEvidence.max_observation_steps).toBe(4);
    expect(taskEvidence.contract).toMatchObject({ objective: { kind: "enumerate" }, subject_requirement: "attributed_match",
      premise_goals: premiseGoals });
    earlyContract = taskEvidence.contract;
    const receipt = verifyDecodedDeliveryEvidence({
      wire: early, workspace_id: workspaceId, request_digest: "qa-read", snapshot_id: "qa-snapshot",
      program_kind: "native_query", selector_mode: "select", candidate_count: 1, selected_roots: ["seed"],
      task_evidence: bindCallerTaskEvidence(taskEvidence, { queryText: question }),
      stage_timings_ms: { compile_ms: 0, acquire_ms: 0, observe_ms: 0, select_ms: 0, encode_ms: 0, verify_ms: 0, total_ms: 0 },
      resource_vector: { max_encoded_bytes: 32_768, max_total_tokens: 4_000, max_total_tokens_unit: "utf8_bytes", page_budget: 24,
        work_units_spent: 0, memory_bytes_spent: 0, native_bytes_read: seedText.length, provider_calls: 0, garden_enqueue: 0,
        // A metered internal attempt can leave the incumbent bytes unchanged.
        open_actions_taken: readable ? 0 : 1 }
    });
    nativeLabels = (receipt.next_actions ?? []).flatMap(({ legal_action }) =>
      legal_action.kind === "open_directory_entry" ? [legal_action.label] : []);
    expect(nativeLabels).toHaveLength(2);
    expect(new Set(nativeLabels)).toEqual(new Set(["R17", "R21"]));
    nativePhases = (receipt.next_actions ?? []).flatMap(({ legal_action }) => {
      if (legal_action.kind === "bridge_recall") return [`receipt-bridge:${bridgeRecallQuery(legal_action)}`];
      if (legal_action.kind === "open_directory_entry") return [`open-${legal_action.label}`];
      return [];
    });
    expect(nativePhases).toHaveLength(receipt.next_actions?.length ?? 0);
    expect(nativePhases.some((phase) => phase.startsWith("receipt-bridge:"))).toBe(true);
    return SoulRecallPassageResponseSchema.parse({ ...early, task_delivery_receipt: receipt });
  });
  const nav = await runPublicQaNavigation({
    question, questionDate: "2023-06-20", isoClock, workspaceId, runRecall,
    chat: vi.fn(async (system: string, user: string) => {
      if (system === COORDINATE_PLANNER_SYSTEM) {
        phases.push("planner");
        return JSON.stringify({ objective_kind: "enumerate", subject_requirement: "attributed_match", directory_labels: ["R03"],
          bridge_queries: ["explicit firing log"], premise_goals: premiseGoals,
          evidence_conditions: [{ statement: "Elena joined a kiln studio", speaker: "user", anchors: ["Elena", "kiln"] }] });
      }
      phases.push("grounding");
      const evidence = readable ? nativeText : fallbackText;
      const row = user.split("\n").find((line) => line.includes(evidence));
      expect(row).toBeDefined();
      const ref = /^\[(C\d+)/u.exec(row!)?.[1];
      return JSON.stringify({ observations: [{ ref, entity_slug: "bluebell", goal_ids: ["membership"] }] });
    }),
    runOpenPointer: vi.fn(async (args) => {
      const label = String(args.label);
      openedLabels.push(`${String(args.delivery_id)}:${label}`);
      phases.push(`open-${label}`);
      if (args.delivery_id === "contract-page") return readable ? opened(label, nativeText) : {};
      if (label === "R03") return opened("explicit", explicitText);
      if (label === "R04") return opened("fallback", fallbackText);
      return opened("seed", seedText);
    })
  });

  expect(phases.slice(0, 4 + nativePhases.length)).toEqual(["ordinary-seed", "planner", "contract-only", ...nativePhases, "planner-bridge"]);
  expect(phases.slice(-2)).toEqual(["grounding", "grounded"]);
  expect(runRecall).toHaveBeenCalledTimes(4 + nativePhases.filter((phase) => phase.startsWith("receipt-bridge:")).length);
  expect(openedLabels).toContain("seed-page:R03");
  if (readable) expect(openedLabels).toEqual([...nativeLabels.map((label) => `contract-page:${label}`), "seed-page:R03"]);
  else expect(openedLabels).toContain("seed-page:R04");
  expect(nav.distilledPassages.map((candidate) => candidate.content)).toEqual(expect.arrayContaining([seedText, explicitText, readable ? nativeText : fallbackText]));
});
