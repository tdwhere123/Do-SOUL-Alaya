import { bindCallerTaskEvidence, fieldContractSha256, issuePublicSpansForSlice, verifyDecodedDeliveryEvidence } from "@do-soul/alaya-core";
import {
  CallerTaskEvidenceRequestSchema, SoulRecallPassageResponseSchema, bridgeRecallQuery, projectPassageRecallResponse,
  type FragmentSpanIssuer, type PassageContinuity, type PublicIssuedSpan, type SoulMemorySearchResponseWire
} from "@do-soul/alaya-protocol";
import { expect, it, vi } from "vitest";
import { COORDINATE_PLANNER_SYSTEM } from "../../../runs/qa/qa-contract-compiler.js";
import { acquirePublicQaPassages } from "../../../runs/qa/qa-public-acquisition.js";
import { runPublicQaNavigation } from "../../../runs/qa/qa-public-navigator.js";
import { buildBridgeRowSkipper, hasNewReceiptSourceIntervals } from "../../../runs/qa/qa-receipt-feedback.js";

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
  const otherPin = target("other-source", seedText);
  const otherIssuedPassage = page("other-read", [], issuePublicSpansForSlice({
    workspaceId, rootId: otherPin.root_id, sourceVersion: otherPin.source_version,
    contentDigest: otherPin.content_digest, startByte: 0, endByte: seedText.length, text: seedText
  }));
  const splitAt = 17;
  const differentFragmentLayout = { results: [{ object_kind: "source_evidence", target: { kind: "source_evidence", ...pin },
    fragments: [
      { start_byte: 0, end_byte: splitAt, text: seedText.slice(0, splitAt) },
      { start_byte: splitAt, end_byte: seedText.length, text: seedText.slice(splitAt) }
    ] }] };

  expect(hasNewReceiptSourceIntervals([differentFragmentLayout], [seen], workspaceId)).toBe(false);
  expect(hasNewReceiptSourceIntervals([opened("other-source", seedText)], [opened(pin.root_id, seedText)], workspaceId)).toBe(true);
  expect(hasNewReceiptSourceIntervals([page("unbound")], [seen], workspaceId)).toBe(false);
  expect(hasNewReceiptSourceIntervals([otherIssuedPassage], [seen], workspaceId)).toBe(false);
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

it("expands newly issued continuity-signaled bridge turns and step-2 frontier targets under open native coverage", async () => {
  const issueFragmentSpans: FragmentSpanIssuer = ({ start_byte, end_byte, text }, sourcePin) =>
    sourcePin === undefined ? [] : issuePublicSpansForSlice({
      workspaceId, rootId: sourcePin.root_id, sourceVersion: sourcePin.source_version,
      contentDigest: sourcePin.content_digest, startByte: start_byte, endByte: end_byte, text
    });
  const wireRow = (rootId: string, text: string, complete = true): SoulMemorySearchResponseWire["results"][number] => {
    const bytes = Buffer.byteLength(text, "utf8");
    return {
      object_kind: "source_evidence",
      target: { ...target(rootId, text), kind: "source_evidence", workspace_id: workspaceId, evidence_object_id: null,
        span: { content_start: 0, content_end: bytes, retained_extent: "body", content_complete: complete, original_complete: true } },
      relevance_score: 1, content_preview: text, payload_available: true, evidence_pointers: [],
      selection_reason: "Source match", source_channels: ["conditional_field"],
      score_factors: { activation: 1, relevance: 1 },
      budget_state: { token_estimate: 32, max_entries: 24, max_total_tokens: 4_000, remaining_entries: 23, remaining_tokens: 3_968, within_budget: true },
      source_disclosure: [1, "original_body", "checked_record", null, isoClock, { kind: "known", at: isoClock },
        { kind: "open", from: isoClock }, "within_interval", { kind: "source_only", qualification: "not_current_proof" }]
    };
  };
  const issuedPage = (
    deliveryId: string, rows: readonly { rootId: string; text: string; complete?: boolean }[],
    continuityByLabel?: Readonly<Record<string, PassageContinuity>>, openAtByLabel?: Readonly<Record<string, { open_at?: number }>>
  ) => projectPassageRecallResponse(
    { delivery_id: deliveryId, total_count: rows.length, results: rows.map((r) => wireRow(r.rootId, r.text, r.complete ?? true)) },
    { issueFragmentSpans, ...(continuityByLabel === undefined ? {} : { continuityByLabel }), ...(openAtByLabel === undefined ? {} : { enrichmentByLabel: openAtByLabel }) }
  );
  const disclosureAt = (at: string) => [1, "original_body", "checked_record", null, at, { kind: "known", at },
    { kind: "open", from: at }, "within_interval", { kind: "source_only", qualification: "not_current_proof" }] as const;
  const openedSessionTurn = (rootId: string, text: string, adjacent: readonly { step: 1 | 2; rootId: string; text: string }[] = [], at = isoClock) => {
    const pin = target(rootId, text), bytes = Buffer.byteLength(text, "utf8");
    return {
      object_kind: "source_evidence", target: { kind: "source_evidence", workspace_id: workspaceId, ...pin },
      content: { content: text, span: { content_start: 0, content_end: bytes, content_complete: true }, source_disclosure: disclosureAt(at),
        issued_spans: issuePublicSpansForSlice({ workspaceId, rootId: pin.root_id, sourceVersion: pin.source_version, contentDigest: pin.content_digest, startByte: 0, endByte: bytes, text }) },
      adjacent_context: adjacent.map((adj) => {
        const adjPin = target(adj.rootId, adj.text), adjBytes = Buffer.byteLength(adj.text, "utf8");
        return { step: adj.step, relation: "next_round_in_session" as const,
          target: { kind: "source_evidence", workspace_id: workspaceId, ...adjPin },
          content: adj.text, span: { content_start: 0, content_end: adjBytes, content_complete: true }, source_disclosure: disclosureAt(at),
          issued_spans: issuePublicSpansForSlice({ workspaceId, rootId: adjPin.root_id, sourceVersion: adjPin.source_version, contentDigest: adjPin.content_digest, startByte: 0, endByte: adjBytes, text: adj.text }) };
      })
    };
  };

  const turn1Text = "User: Did Elena finalize her studio choice?";
  const turn2Text = "Assistant: Which kiln studio did she pick?";
  const turn3Text = "User: Checking the studio receipt she sent.";
  const turn4Text = "Assistant: Elena joined Lantern Clay Collective.";
  const incompleteTail = "Standalone archive continuation paragraph.";
  const seed = issuedPage("seed-page", [{ rootId: "seed-root", text: seedText }]);
  const early = page("contract-page", [{ label: "R17", line: "Elena kiln studio membership at Bluebell" }]);
  const coveredBridge = issuedPage("covered-bridge", [
    { rootId: "contract-open", text: nativeText },
    { rootId: "standalone-root", text: "User: Standalone studio note." }
  ], { R01: { has_next_turn: true } });
  const incompleteBridge = issuedPage("incomplete-bridge", [
    { rootId: "incomplete-root", text: "User: Standalone incomplete note prefix.", complete: false }
  ], undefined, { R01: { open_at: 24_576 } });
  const connected = issuedPage("connected-bridge", [{ rootId: "bridge-turn-1", text: turn1Text }], { R01: { has_next_turn: true } });
  const pointerCalls: Record<string, unknown>[] = [];

  const nav = await runPublicQaNavigation({
    question, questionDate: "2023-06-20", isoClock, workspaceId,
    runRecall: vi.fn(async (args: Record<string, unknown>) => {
      if (args.query === "covered and standalone") return coveredBridge;
      if (args.query === "incomplete standalone") return incompleteBridge;
      if (args.query === "connected session") return connected;
      if (args.query !== question) return coveredBridge;
      if (args.task_evidence === undefined) return seed;
      const taskEvidence = CallerTaskEvidenceRequestSchema.parse(args.task_evidence);
      if (args.max_results === 20) return page("grounded-page");
      const receipt = verifyDecodedDeliveryEvidence({
        wire: early, workspace_id: workspaceId, request_digest: "qa-read", snapshot_id: "qa-snapshot",
        program_kind: "native_query", selector_mode: "select", candidate_count: 1, selected_roots: ["seed"],
        task_evidence: bindCallerTaskEvidence(taskEvidence, { queryText: question }),
        stage_timings_ms: { compile_ms: 0, acquire_ms: 0, observe_ms: 0, select_ms: 0, encode_ms: 0, verify_ms: 0, total_ms: 0 },
        resource_vector: { max_encoded_bytes: 32_768, max_total_tokens: 4_000, max_total_tokens_unit: "utf8_bytes", page_budget: 24,
          work_units_spent: 0, memory_bytes_spent: 0, native_bytes_read: seedText.length, provider_calls: 0, garden_enqueue: 0,
          open_actions_taken: 0 }
      });
      expect(receipt.scope_status).toBe("open");
      return SoulRecallPassageResponseSchema.parse({ ...early, task_delivery_receipt: receipt });
    }),
    chat: vi.fn(async (system: string, user: string) => {
      if (system === COORDINATE_PLANNER_SYSTEM) {
        return JSON.stringify({ objective_kind: "enumerate", subject_requirement: "attributed_match", directory_labels: [],
          bridge_queries: ["covered and standalone", "incomplete standalone", "connected session"], premise_goals: premiseGoals,
          evidence_conditions: [{ statement: "Elena joined a kiln studio", speaker: "user", anchors: ["Elena", "kiln"] }] });
      }
      const row = user.split("\n").find((line) => line.includes(turn4Text));
      expect(row).toBeDefined();
      const ref = /^\[(C\d+)/u.exec(row!)?.[1];
      return JSON.stringify({ observations: [{ ref, entity_slug: "lantern-clay-collective", goal_ids: ["membership"] }] });
    }),
    runOpenPointer: vi.fn(async (args) => {
      pointerCalls.push(args);
      if (args.delivery_id === "contract-page" && args.label === "R17") {
        return openedSessionTurn("contract-open", nativeText, [
          { step: 1, rootId: "contract-next", text: "Assistant: Membership confirmed." }
        ]);
      }
      if (args.delivery_id === "incomplete-bridge" && args.label === "R01") {
        expect(args.adjacent_turns).toBeUndefined();
        const incPin = target("incomplete-root", incompleteTail), incBytes = Buffer.byteLength(incompleteTail, "utf8");
        return {
          object_kind: "source_evidence", target: { kind: "source_evidence", workspace_id: workspaceId, ...incPin },
          content: { content: incompleteTail, span: { content_start: 24_576, content_end: 24_576 + incBytes, content_complete: true },
            issued_spans: issuePublicSpansForSlice({ workspaceId, rootId: incPin.root_id, sourceVersion: incPin.source_version, contentDigest: incPin.content_digest, startByte: 24_576, endByte: 24_576 + incBytes, text: incompleteTail }) }
        };
      }
      if (args.delivery_id === "connected-bridge" && args.label === "R01") {
        return openedSessionTurn("bridge-turn-1", turn1Text, [
          { step: 1, rootId: "bridge-turn-2", text: turn2Text },
          { step: 2, rootId: "bridge-turn-3", text: turn3Text }
        ]);
      }
      if ((args.source_target as { root_id?: string } | undefined)?.root_id === "bridge-turn-3") {
        return openedSessionTurn("bridge-turn-3", turn3Text, [{ step: 1, rootId: "bridge-turn-4", text: turn4Text }]);
      }
      throw new Error(`Unexpected open_pointer call: ${JSON.stringify(args)}`);
    })
  });

  expect(pointerCalls).toEqual([
    expect.objectContaining({ delivery_id: "contract-page", label: "R17", byte_budget: 24_576, adjacent_turns: 2 }),
    expect.objectContaining({ delivery_id: "incomplete-bridge", label: "R01", start_offset: 24_576, byte_budget: 24_576 }),
    expect.objectContaining({ delivery_id: "connected-bridge", label: "R01", byte_budget: 24_576, adjacent_turns: 2 }),
    expect.objectContaining({ source_target: target("bridge-turn-3", turn3Text), byte_budget: 24_576, adjacent_turns: 2 })
  ]);
  expect(pointerCalls[1]?.adjacent_turns).toBeUndefined();
  expect(nav.taskEvidence.observation_proposals).toEqual([expect.objectContaining({ source_target: target("bridge-turn-4", turn4Text) })]);
  expect(nav.distilledPassages.map((candidate) => candidate.content)).toContain(turn4Text);
});

it("still expands open_at-only short turns and partial-prefix continuations while skipping verified complete bounds", async () => {
  const shortText = "User: Did Elena sign the glaze locker sheet?";
  const shortPin = target("open-at-turn", shortText), shortBytes = Buffer.byteLength(shortText, "utf8");
  const openAtOnlyResp = {
    object_kind: "source_evidence", target: { kind: "source_evidence", workspace_id: workspaceId, ...shortPin },
    content: { content: shortText, span: { content_start: 0, content_end: shortBytes, content_complete: true },
      issued_spans: issuePublicSpansForSlice({ workspaceId, rootId: shortPin.root_id, sourceVersion: shortPin.source_version, contentDigest: shortPin.content_digest, startByte: 0, endByte: shortBytes, text: shortText }) }
  };
  const bridgeShortPage = SoulRecallPassageResponseSchema.parse({
    response_view: "passage", passage_version: 1, passage_kind: "page", delivery_id: "open-at-bridge", total_count: 1,
    items: [{ kind: "source_passage", label: "R01", payload_available: true, continuity: { has_next_turn: true },
      fragments: [{ start_byte: 0, end_byte: shortBytes, text: shortText,
        issued_spans: issuePublicSpansForSlice({ workspaceId, rootId: shortPin.root_id, sourceVersion: shortPin.source_version, contentDigest: shortPin.content_digest, startByte: 0, endByte: shortBytes, text: shortText }) }],
      coverage: { covered_intervals: [{ start_byte: 0, end_byte: shortBytes }], retained_extent: "body", more_before: false, more_after: false, next_offset: null, original_fidelity: "original_body" } }]
  });
  const openAtCalls: Record<string, unknown>[] = [];
  await acquirePublicQaPassages({
    question, initialRecall: bridgeShortPage, preferZeroStartUnderBytes: 18_432, maxOpenPointerCalls: 2,
    maxDirectoryOpens: 0, shortTurnFirst: true, onlyWireSignaledContinuity: true,
    skipCandidate: buildBridgeRowSkipper({
      priorPages: [openAtOnlyResp], currentPage: bridgeShortPage, pointerResponses: [openAtOnlyResp],
      adjacentPointerActions: new Map(), workspaceId
    }),
    runOpenPointer: async (args) => { openAtCalls.push(args); return openAtOnlyResp; }
  });
  expect(openAtCalls).toEqual([{ delivery_id: "open-at-bridge", label: "R01", byte_budget: 24_576, adjacent_turns: 2 }]);

  const full32 = "0123456789abcdef0123456789abcdef", prefix16 = full32.slice(0, 16), docPin = target("doc-32", full32);
  const bridgeInc16 = SoulRecallPassageResponseSchema.parse({
    response_view: "passage", passage_version: 1, passage_kind: "page", delivery_id: "inc-16", total_count: 1,
    items: [{ kind: "source_passage", label: "R01", payload_available: true,
      fragments: [{ start_byte: 0, end_byte: 16, text: prefix16,
        issued_spans: issuePublicSpansForSlice({ workspaceId, rootId: docPin.root_id, sourceVersion: docPin.source_version, contentDigest: docPin.content_digest, startByte: 0, endByte: 16, text: prefix16 }) }],
      coverage: { covered_intervals: [{ start_byte: 0, end_byte: 16 }], retained_extent: "body", more_before: false, more_after: true, next_offset: 16, original_fidelity: "original_body" } }]
  });
  const makePrior32 = (complete: boolean) => ({
    object_kind: "source_evidence", target: { kind: "source_evidence", workspace_id: workspaceId, ...docPin },
    content: { content: full32, span: { content_start: 0, content_end: 32, content_complete: complete },
      issued_spans: issuePublicSpansForSlice({ workspaceId, rootId: docPin.root_id, sourceVersion: docPin.source_version, contentDigest: docPin.content_digest, startByte: 0, endByte: 32, text: full32 }) }
  });
  const runInc = async (complete: boolean) => {
    const calls: Record<string, unknown>[] = [], prior = makePrior32(complete);
    await acquirePublicQaPassages({
      question, initialRecall: bridgeInc16, preferZeroStartUnderBytes: 18_432, maxOpenPointerCalls: 2,
      maxDirectoryOpens: 0, shortTurnFirst: true, onlyWireSignaledContinuity: true,
      skipCandidate: buildBridgeRowSkipper({
        priorPages: [prior], currentPage: bridgeInc16, pointerResponses: [prior], adjacentPointerActions: new Map(), workspaceId
      }),
      runOpenPointer: async (args) => { calls.push(args); return prior; }
    });
    return calls;
  };
  expect(await runInc(false)).toEqual([{ delivery_id: "inc-16", label: "R01", start_offset: 0, byte_budget: 24_576 }]);
  expect(await runInc(true)).toEqual([]);

  const long2400 = "L".repeat(2400), prefix1200 = long2400.slice(0, 1200), longPin = target("long-turn", long2400);
  const priorLongOpenAt = {
    object_kind: "source_evidence", target: { kind: "source_evidence", workspace_id: workspaceId, ...longPin },
    content: { content: long2400, span: { content_start: 0, content_end: 2400, content_complete: true },
      issued_spans: issuePublicSpansForSlice({ workspaceId, rootId: longPin.root_id, sourceVersion: longPin.source_version, contentDigest: longPin.content_digest, startByte: 0, endByte: 2400, text: long2400 }) }
  };
  const bridgeLongInc = SoulRecallPassageResponseSchema.parse({
    response_view: "passage", passage_version: 1, passage_kind: "page", delivery_id: "inc-adj", as_of: isoClock, total_count: 1,
    items: [{ kind: "source_passage", label: "R01", payload_available: true, continuity: { has_next_turn: true },
      fragments: [{ start_byte: 0, end_byte: 1200, text: prefix1200,
        issued_spans: issuePublicSpansForSlice({ workspaceId, rootId: longPin.root_id, sourceVersion: longPin.source_version, contentDigest: longPin.content_digest, startByte: 0, endByte: 1200, text: prefix1200 }) }],
      coverage: { covered_intervals: [{ start_byte: 0, end_byte: 1200 }], retained_extent: "body", more_before: false, more_after: true, next_offset: 1200, original_fidelity: "original_body" } }]
  });
  const longAdjCalls: Record<string, unknown>[] = [];
  const longNeighborText = "Assistant: Elena picked shelf B12.";
  const longRes = await acquirePublicQaPassages({
    question, initialRecall: bridgeLongInc, preferZeroStartUnderBytes: 18_432, maxOpenPointerCalls: 2,
    maxDirectoryOpens: 0, shortTurnFirst: true, onlyWireSignaledContinuity: true,
    skipCandidate: buildBridgeRowSkipper({
      priorPages: [priorLongOpenAt], currentPage: bridgeLongInc, pointerResponses: [priorLongOpenAt], adjacentPointerActions: new Map(), workspaceId
    }),
    runOpenPointer: async (args) => {
      longAdjCalls.push(args);
      return { ...priorLongOpenAt, adjacent_context: [{ step: 1, relation: "next_round_in_session",
        target: { kind: "source_evidence", workspace_id: workspaceId, ...target("long-next", longNeighborText) },
        content: longNeighborText, span: { content_start: 0, content_end: longNeighborText.length, content_complete: true } }] };
    }
  });
  expect(longAdjCalls).toEqual([{ delivery_id: "inc-adj", label: "R01", start_offset: 0, byte_budget: 24_576, adjacent_turns: 2 }]);
  expect(longRes.pointerResponses).toHaveLength(1);

  const earlierClock = "2023-06-01T00:00:00.000Z", step1Text = "Assistant: Checking schedule.", step2Text = "User: Confirmed Lantern Clay.";
  const mkDisc = (at: string) => [1, "original_body", "checked_record", null, at, { kind: "known", at },
    { kind: "open", from: at }, "within_interval", { kind: "source_only", qualification: "not_current_proof" }];
  const staleDirectResp = {
    object_kind: "source_evidence", target: { kind: "source_evidence", workspace_id: workspaceId, ...shortPin },
    content: { content: shortText, span: { content_start: 0, content_end: shortBytes, content_complete: true }, source_disclosure: mkDisc(earlierClock),
      issued_spans: issuePublicSpansForSlice({ workspaceId, rootId: shortPin.root_id, sourceVersion: shortPin.source_version, contentDigest: shortPin.content_digest, startByte: 0, endByte: shortBytes, text: shortText }) },
    adjacent_context: [{ step: 1, relation: "next_round_in_session",
      target: { kind: "source_evidence", workspace_id: workspaceId, ...target("clock-step-1", step1Text) },
      content: step1Text, span: { content_start: 0, content_end: step1Text.length, content_complete: true }, source_disclosure: mkDisc(earlierClock),
      issued_spans: issuePublicSpansForSlice({ workspaceId, rootId: "clock-step-1", sourceVersion: "v1", contentDigest: target("clock-step-1", step1Text).content_digest, startByte: 0, endByte: step1Text.length, text: step1Text }) }]
  };
  const clockBridge = SoulRecallPassageResponseSchema.parse({ ...bridgeShortPage, delivery_id: "clock-bridge", as_of: isoClock });
  const staleActions = new Map<unknown, Record<string, unknown>>([[staleDirectResp, { source_target: shortPin, byte_budget: 24_576, adjacent_turns: 2 }]]);
  const clockCalls: Record<string, unknown>[] = [];
  const clockRes = await acquirePublicQaPassages({
    question, initialRecall: clockBridge, preferZeroStartUnderBytes: 18_432, maxOpenPointerCalls: 2,
    maxDirectoryOpens: 0, shortTurnFirst: true, onlyWireSignaledContinuity: true,
    skipCandidate: buildBridgeRowSkipper({
      priorPages: [staleDirectResp], currentPage: clockBridge, pointerResponses: [staleDirectResp], adjacentPointerActions: staleActions, workspaceId
    }),
    runOpenPointer: async (args) => {
      clockCalls.push(args);
      return { ...staleDirectResp, content: { ...staleDirectResp.content, source_disclosure: mkDisc(isoClock) },
        adjacent_context: [...staleDirectResp.adjacent_context, { step: 2, relation: "next_round_in_session",
          target: { kind: "source_evidence", workspace_id: workspaceId, ...target("clock-step-2", step2Text) },
          content: step2Text, span: { content_start: 0, content_end: step2Text.length, content_complete: true }, source_disclosure: mkDisc(isoClock) }] };
    }
  });
  expect(clockCalls).toEqual([{ delivery_id: "clock-bridge", label: "R01", byte_budget: 24_576, adjacent_turns: 2 }]);
  expect((clockRes.pointerResponses[0] as { adjacent_context: unknown[] }).adjacent_context).toHaveLength(2);
});

it("continues a same-clock bridge row when prior byte-0 open had < 16 spare bytes and delivers omitted step-2 prev turn to grounding", async () => {
  const bigText = "A".repeat(24_562), tailText = bigText.slice(20_000), prev1Text = "Ok.", prev2Text = "🏺 Elena joined Cinder Kiln Studio.";
  const bigPin = target("big-turn", bigText), prev1Pin = target("prev-1", prev1Text), prev2Pin = target("prev-2", prev2Text), prev2Bytes = Buffer.byteLength(prev2Text, "utf8");
  const mkDisc = (at: string) => [1, "original_body", "checked_record", null, at, { kind: "known", at }, { kind: "open", from: at }, "within_interval", { kind: "source_only", qualification: "not_current_proof" }] as const;
  const early = page("contract-page", [{ label: "R17", line: "Elena kiln studio membership log" }]);
  const slotBridge = SoulRecallPassageResponseSchema.parse({
    response_view: "passage", passage_version: 1, passage_kind: "page", delivery_id: "slot-budget-bridge", as_of: isoClock, total_count: 1,
    items: [{ kind: "source_passage", label: "R01", payload_available: true, open_at: 20_000, continuity: { has_prev_turn: true },
      fragments: [{ start_byte: 0, end_byte: 20_000, text: bigText.slice(0, 20_000),
        issued_spans: issuePublicSpansForSlice({ workspaceId, rootId: bigPin.root_id, sourceVersion: bigPin.source_version, contentDigest: bigPin.content_digest, startByte: 0, endByte: 20_000, text: bigText.slice(0, 20_000) }) }],
      coverage: { covered_intervals: [{ start_byte: 0, end_byte: 20_000 }], retained_extent: "body", more_before: false, more_after: true, next_offset: 20_000, original_fidelity: "original_body" } }]
  });
  const calls: Record<string, unknown>[] = [];
  const nav = await runPublicQaNavigation({
    question, questionDate: "2023-06-20", isoClock, workspaceId,
    runRecall: async (args) => {
      if (args.query === "tail continuation") return slotBridge;
      if (args.query !== question) return page("receipt-bridge");
      if (args.task_evidence === undefined) return page("seed-page");
      const taskEvidence = CallerTaskEvidenceRequestSchema.parse(args.task_evidence);
      if (args.max_results === 20) return page("grounded-page");
      const receipt = verifyDecodedDeliveryEvidence({
        wire: early, workspace_id: workspaceId, request_digest: "qa-read", snapshot_id: "qa-snapshot",
        program_kind: "native_query", selector_mode: "select", candidate_count: 1, selected_roots: ["seed"],
        task_evidence: bindCallerTaskEvidence(taskEvidence, { queryText: question }),
        stage_timings_ms: { compile_ms: 0, acquire_ms: 0, observe_ms: 0, select_ms: 0, encode_ms: 0, verify_ms: 0, total_ms: 0 },
        resource_vector: { max_encoded_bytes: 32_768, max_total_tokens: 4_000, max_total_tokens_unit: "utf8_bytes", page_budget: 24,
          work_units_spent: 0, memory_bytes_spent: 0, native_bytes_read: seedText.length, provider_calls: 0, garden_enqueue: 0, open_actions_taken: 0 }
      });
      return SoulRecallPassageResponseSchema.parse({ ...early, as_of: isoClock, task_delivery_receipt: receipt });
    },
    chat: async (system, user) => {
      if (system === COORDINATE_PLANNER_SYSTEM) {
        return JSON.stringify({ objective_kind: "enumerate", subject_requirement: "attributed_match", directory_labels: [],
          bridge_queries: ["tail continuation"], premise_goals: premiseGoals,
          evidence_conditions: [{ statement: "Elena joined a kiln studio", speaker: "user", anchors: ["Elena", "kiln"] }] });
      }
      const row = user.split("\n").find((line) => line.includes("Cinder Kiln Studio"));
      expect(row).toBeDefined();
      return JSON.stringify({ observations: [{ ref: /^\[(C\d+)/u.exec(row!)?.[1], entity_slug: "cinder-kiln-studio", goal_ids: ["membership"] }] });
    },
    runOpenPointer: async (args) => {
      calls.push(args);
      const prev1Adj = { step: 1, relation: "prev_round_in_session" as const, target: { kind: "source_evidence", workspace_id: workspaceId, ...prev1Pin },
        content: prev1Text, span: { content_start: 0, content_end: 3, content_complete: true }, source_disclosure: mkDisc(isoClock),
        issued_spans: issuePublicSpansForSlice({ workspaceId, rootId: prev1Pin.root_id, sourceVersion: prev1Pin.source_version, contentDigest: prev1Pin.content_digest, startByte: 0, endByte: 3, text: prev1Text }) };
      if (args.delivery_id === "contract-page") {
        return { object_kind: "source_evidence", target: { kind: "source_evidence", workspace_id: workspaceId, ...bigPin },
          content: { content: bigText, span: { content_start: 0, content_end: 24_562, content_complete: true }, source_disclosure: mkDisc(isoClock),
            issued_spans: issuePublicSpansForSlice({ workspaceId, rootId: bigPin.root_id, sourceVersion: bigPin.source_version, contentDigest: bigPin.content_digest, startByte: 0, endByte: 24_562, text: bigText }) },
          adjacent_context: [prev1Adj] };
      }
      return { object_kind: "source_evidence", target: { kind: "source_evidence", workspace_id: workspaceId, ...bigPin },
        content: { content: tailText, span: { content_start: 20_000, content_end: 24_562, content_complete: true }, source_disclosure: mkDisc(isoClock),
          issued_spans: issuePublicSpansForSlice({ workspaceId, rootId: bigPin.root_id, sourceVersion: bigPin.source_version, contentDigest: bigPin.content_digest, startByte: 20_000, endByte: 24_562, text: tailText }) },
        adjacent_context: [prev1Adj, { step: 2, relation: "prev_round_in_session" as const, target: { kind: "source_evidence", workspace_id: workspaceId, ...prev2Pin },
          content: prev2Text, span: { content_start: 0, content_end: prev2Bytes, content_complete: true }, source_disclosure: mkDisc(isoClock),
          issued_spans: issuePublicSpansForSlice({ workspaceId, rootId: prev2Pin.root_id, sourceVersion: prev2Pin.source_version, contentDigest: prev2Pin.content_digest, startByte: 0, endByte: prev2Bytes, text: prev2Text }) }] };
    }
  });
  expect(calls).toContainEqual(expect.objectContaining({ delivery_id: "slot-budget-bridge", label: "R01", start_offset: 20_000, byte_budget: 24_576, adjacent_turns: 2 }));
  expect(nav.taskEvidence.observation_proposals).toEqual([expect.objectContaining({ source_target: prev2Pin })]);
});
