import {
  SourceSemanticResourceLedger,
  SoulRecallPassageResponseSchema, indexEntryCacheKey, projectPassageRecallResponse, projectUnenrichedRecallPassageGeometry, sourceRecallTarget,
  type IndexEntry,
  type MemorySearchPageResultWire, type ProjectPassageRecallOptions, type RecallMemberIndexLine,
  type SoulMemorySearchResponseWire, type SourceDisclosure, type SourceOpenTarget, type TaskObservationSession
} from "@do-soul/alaya-protocol";
import { describe, expect, it } from "vitest";
import { extractOrdinaryWire, extractPassageWire } from "../../../recall/observation/delivery-wire-extraction.js";
import { indexFragmentsByPin, partitionObservations } from "../../../recall/observation/delivery-span-recovery.js";
import { verifyDecodedDeliveryWithPlan } from "../../../recall/observation/delivery-receipt-verifier.js";
import { navigationActionIdentity } from "../../../recall/observation/task-navigation-settlement.js";
import {
  advanceTaskObservationSession, createTaskObservationSession, issuePublicSpansForSlice, resolveDeliveredFragmentAttribution
} from "../../../index.js";
import type { SourceRootObserverRow } from "../../../recall/conditional-field/observers/observe-ports.js";
import { runConditionalFieldRecallWithReceipt } from "../../../recall/runtime/recall-service-runner.js";
import type { ConditionalFieldRecallRequest } from "../../../recall/runtime/recall-service-runner-types.js";
import { runTaskEvidenceObservationLoop } from "../../../recall/runtime/task-evidence-observation-loop.js";
import { RequestCostLedger } from "../../../recall/runtime/request-cost-ledger.js";
import { admitTaskDeliveryRetention } from "../../../recall/runtime/task-delivery-retention.js";
import { projectRecallPassageWithinAllowance } from "../../../recall/runtime/recall-final-projection.js";
import { captureIndexPreviews } from "../../../recall/runtime/recall-index-commit.js";
import { matchingRecallPassageProof, sealRecallWire } from "../../../recall/runtime/recall-projection-proof.js";
import { defaultBudget, FAR_FUTURE_EXPIRY, SNAPSHOT_ID } from "../conditional-field/reference/deployment.fixture.js";
import { admitObs, catWith, contractFor } from "./task-selector-fixtures.js";

const WORKSPACE = "ws-plan";
const AT = "2026-06-01T12:00:00.000Z";
const TIME = { kind: "known", at: AT } as const;
const contract = { ...contractFor({ kind: "open_qa" }), query_tokens: ["inventory"] };

function source(rootId: string, version = "v1", digestChar = "a"): SourceOpenTarget {
  return { root_id: rootId, root_kind: "source_record", source_version: version,
    content_digest: `sha256:${digestChar.repeat(64)}`, evidence_object_id: null };
}

function sourceRow(target: SourceOpenTarget, text: string | null, complete = true): MemorySearchPageResultWire {
  return {
    object_kind: "source_evidence",
    target: { ...target, kind: "source_evidence", workspace_id: WORKSPACE, evidence_object_id: null,
      span: { content_start: 0, content_end: Buffer.byteLength(text ?? ""), retained_extent: "body",
        content_complete: complete, original_complete: true } },
    relevance_score: 1, content_preview: text ?? "[payload omitted]", payload_available: text !== null,
    evidence_pointers: [], selection_reason: "Source match", source_channels: ["conditional_field"],
    score_factors: { activation: 1, relevance: 1 },
    budget_state: { token_estimate: 32, max_entries: 8, max_total_tokens: 2_000,
      remaining_entries: 7, remaining_tokens: 1_968, within_budget: true },
    source_disclosure: [
      1, "original_body", "checked_record", null, AT, TIME, { kind: "open", from: AT },
      "within_interval", { kind: "source_only", qualification: "not_current_proof" }
    ]
  };
}

function directoryRow(label: string, target: SourceOpenTarget): RecallMemberIndexLine {
  return { label, root_id: target.root_id, date: null, line: "Shared inventory template", producer: "source-statements-v1",
    in_pool: true, source_target: target, statement_ids: ["stmt-shared"] };
}

function verifyPage(
  wire: SoulMemorySearchResponseWire, options?: ProjectPassageRecallOptions, session?: TaskObservationSession
) {
  const passage = projectPassageRecallResponse(wire, options);
  const verification = verifyDecodedDeliveryWithPlan({
    wire: passage, companion_wire: wire, companion_projection_options: options, workspace_id: WORKSPACE,
    request_digest: "delivery-navigation", snapshot_id: "navigation-snapshot", program_kind: "native_query",
    selector_mode: "none", candidate_count: wire.total_count, selected_roots: [],
    task_evidence: { mode: "produce_only", contract, observations: [], session },
    stage_timings_ms: { compile_ms: 0, acquire_ms: 0, observe_ms: 0, select_ms: 0, encode_ms: 0, verify_ms: 0, total_ms: 0 },
    resource_vector: { max_encoded_bytes: 100_000, max_total_tokens: 2_000, max_total_tokens_unit: "utf8_bytes",
      page_budget: 8, work_units_spent: 0, memory_bytes_spent: 0, native_bytes_read: 0, provider_calls: 0,
      garden_enqueue: 0, open_actions_taken: session?.steps_taken ?? 0 }
  });
  return { passage, ...verification };
}

describe("literal grounding at the retained body end", () => {
  const meter = () => new SourceSemanticResourceLedger({ work_units: 64_000, memory_bytes: 256_000 });
  const handle = "@example";
  const ending = `Follow ${handle}.`;
  const legacy: SourceDisclosure = [1, "unknown", "checked_record", null, AT, TIME,
    { kind: "open", from: AT }, "within_interval", { kind: "source_only", qualification: "not_current_proof" }];

  function row(root: string, text = ending, complete = true, extent: "body" | "excerpt" | "gist" = "body") {
    const base = sourceRow(source(root), text, complete);
    if (base.target.kind !== "source_evidence" || base.target.span === undefined) throw new Error("Missing source target");
    return {
      ...base, source_disclosure: legacy,
      target: { ...base.target, span: { ...base.target.span, retained_extent: extent, original_complete: false } }
    };
  }

  it("decodes page deltas before checking the pin and classifying a stored end", () => {
    const results: MemorySearchPageResultWire[] = [
      row("full"),
      { ...row("excerpt"), source_disclosure: { v: 2, 1: "retained_excerpt", 3: { kind: "retained_excerpt" } } },
      { ...row("legacy"), source_disclosure: { v: 2 } },
      { ...row("unbound"), source_disclosure: { v: 2, 2: "unbound", 5: null, 6: { kind: "unknown", reason: "unbound" }, 7: "unknown" } },
      { ...row("projection"), source_disclosure: { v: 2, 1: "canonical_projection",
        3: { kind: "canonical_projection", source_record_ids: [source("contributor").content_digest] } } },
      row("continued", "Follow @example.", false),
      row("dangling", "Follow @example\\", false),
      row("gist", ending, true, "gist")
    ];
    const wire: SoulMemorySearchResponseWire = { delivery_id: "body-delta", total_count: results.length, results };
    const extracted = extractOrdinaryWire(wire, WORKSPACE, meter());
    expect(extracted.disclosure_invalid).toBe(false);
    expect(extracted.fragments.map(({ more_after }) => more_after)).toEqual([
      false, undefined, false, undefined, undefined, undefined, undefined, undefined
    ]);
    const passage = projectPassageRecallResponse(wire);
    expect(passage.items[2]).toMatchObject({ coverage: { original_fidelity: "unknown" } });
    expect(passage.shared_qualifiers?.source_disclosure?.proof_use).toEqual(legacy[8]);
    const decoded = extractPassageWire(passage, wire, WORKSPACE, meter(), undefined, [], 100_000);
    expect(decoded.disclosure_invalid).toBe(false);
    expect(decoded.fragments.map(({ more_after }) => more_after)).toEqual([
      false, undefined, false, undefined, undefined, true, true, undefined
    ]);
  });

  it("carries a verified terminal fragment into a merged run without certifying an interior edge or another pin", () => {
    const wire: SoulMemorySearchResponseWire = {
      delivery_id: "body-passage", total_count: 1, results: [row("merged", "Follow @exa", false)]
    };
    const options: ProjectPassageRecallOptions = { enrichmentByLabel: { R01: { extra_fragments: [{
      start_byte: 11, end_byte: 16, text: "mple.", content_complete: true
    }] } } };
    const passage = projectPassageRecallResponse(wire, options);
    const decoded = extractPassageWire(passage, wire, WORKSPACE, meter(), options, [], 100_000);
    expect(decoded.disclosure_invalid).toBe(false);
    expect(decoded.fragments.map(({ end_byte, more_after }) => [end_byte, more_after])).toEqual([[11, undefined], [16, false]]);
    const unbound = extractPassageWire(passage, undefined, WORKSPACE, meter(), undefined, [], 100_000);
    expect(unbound.fragments.map(({ more_after }) => more_after)).toEqual([undefined, undefined]);

    const joined = { ...decoded.fragments[0]!, text: ending, end_byte: 16 };
    const obs = { ...admitObs(catWith(joined, []), "handle", ending), state_value: handle };
    const recover = (fragments: typeof decoded.fragments) => {
      const accepted: typeof obs[] = [], dropped: string[] = [];
      partitionObservations([obs], indexFragmentsByPin(fragments, WORKSPACE, meter()), WORKSPACE, meter(), accepted, dropped, true);
      return { accepted, dropped };
    };
    expect(recover(decoded.fragments)).toMatchObject({ accepted: [{ state_value: handle }], dropped: [] });
    expect(recover(decoded.fragments.map((fragment) => ({ ...fragment, more_after: undefined }))))
      .toEqual({ accepted: [], dropped: ["handle"] });
    expect(recover([decoded.fragments[0]!, { ...decoded.fragments[1]!, content_digest: source("wrong", "v1", "b").content_digest }]))
      .toEqual({ accepted: [], dropped: ["handle"] });
  });
});

describe("navigation from decoded passage delivery", () => {
  it("prices the same base geometry for issued passage proofs and decoded copies at the row limit", () => {
    const meter = () => new SourceSemanticResourceLedger({ work_units: 64_000, memory_bytes: 256_000 });
    const opening = "User: Caroline: Inventory recorded.";
    const row = sourceRow(source("enriched"), opening, false);
    const entry: IndexEntry = {
      schema_version: 1, target: row.target, hypothesis_id: "h1", output_binding: "default",
      role: "requested", association_milligrades: 1000, claim: "unknown", explanation_ids: []
    };
    const wire = sealRecallWire({
      delivery_id: "enriched-dialogue", total_count: 1, results: [row],
      index: {
        schema_version: 1, query_id: "enriched-query", snapshot_id: SNAPSHOT_ID, result_version: "ordinary-native-field.v16",
        entries: [entry], continuation: null,
        completeness: {
          schema_version: 1, logical_index: "complete", observed_coverage: "complete",
          transport: "complete", payload: "partial", representation: "complete"
        },
        representation: {
          schema_version: 1, policy: "construct_index_then_page_then_payload", page_budget: 8, identity_tie_break: "serialization"
        }
      }
    }, meter());
    const extra = { start_byte: 100, end_byte: 105, text: "Reply", recorded_role: "assistant", content_complete: true };
    const projection = { enrichmentByEntryKey: { [indexEntryCacheKey(entry)]: { extra_fragments: [extra] } } };
    const options: ProjectPassageRecallOptions = {
      ...projection, resolveFragmentAttribution: resolveDeliveredFragmentAttribution,
      issueFragmentSpans: ({ start_byte, end_byte, text }, pin, ledger) => pin === undefined ? [] : issuePublicSpansForSlice({
        workspaceId: WORKSPACE, rootId: pin.root_id, sourceVersion: pin.source_version, contentDigest: pin.content_digest,
        startByte: start_byte, endByte: end_byte, text
      }, ledger)
    };
    const base = projectRecallPassageWithinAllowance(wire, projection, meter());
    const issued = projectRecallPassageWithinAllowance(wire, options, meter(), base);
    const decoded = SoulRecallPassageResponseSchema.parse(JSON.parse(JSON.stringify(issued)));
    expect(matchingRecallPassageProof(issued, wire, options, meter())?.base).toBe(base);
    expect(matchingRecallPassageProof(decoded, wire, options, meter())).toBeUndefined();
    expect(decoded.items[0]).toMatchObject({ fragments: [
      { text: opening, speaker: "Caroline", recorded_role: "user", issued_spans: expect.any(Array) },
      { text: extra.text, recorded_role: "assistant", issued_spans: expect.any(Array) }
    ] });
    const item = base.items[0];
    if (item?.kind !== "source_passage") throw new Error("Missing base passage");
    const jsonBytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
    const geometryBytes = jsonBytes({ fragments: item.fragments, coverage: item.coverage, payload_available: item.payload_available });
    const geometryDelta = geometryBytes - jsonBytes(projectUnenrichedRecallPassageGeometry(row));
    expect(geometryDelta).toBeGreaterThan(Buffer.byteLength(extra.text));
    const limit = row.budget_state.token_estimate + geometryDelta;
    for (const passage of [issued, decoded]) {
      expect(extractPassageWire(passage, wire, WORKSPACE, meter(), options, [], limit))
        .toMatchObject({ disclosure_invalid: false, within_budget_rows: true });
      expect(extractPassageWire(passage, wire, WORKSPACE, meter(), options, [], limit - 1))
        .toMatchObject({ disclosure_invalid: false, within_budget_rows: false });
    }
  });

  it("routes matched adjacency and interior gaps while leaving an unbound payload-free address unopened", () => {
    const wire: SoulMemorySearchResponseWire = {
      delivery_id: "nav-page", total_count: 3,
      results: [sourceRow(source("complete"), "inventory complete"),
        sourceRow(source("interior"), "inventory!", false), sourceRow(source("address"), null, false)]
    };
    const { passage, receipt } = verifyPage(wire, {
      continuityByLabel: { R01: { has_next_turn: true } },
      enrichmentByLabel: { R02: { extra_fragments: [{ start_byte: 20, end_byte: 30, text: "abcdefghij", content_complete: true }] } }
    });
    expect(passage.items[1]).toMatchObject({ coverage: { more_before: false, more_after: false, next_offset: 10 } });
    expect(passage.items[2]).toMatchObject({ payload_available: false, fragments: [] });
    expect(receipt.next_actions?.map(({ legal_action }) => legal_action)).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "adjacent_turns", root_id: "complete", adjacent_turns: 2 }),
      expect.objectContaining({ kind: "open_at", root_id: "interior", byte_offset: 10 })
    ]));
    expect(receipt.next_actions?.some(({ legal_action }) => legal_action.kind === "open_at" && legal_action.root_id === "complete")).toBe(false);
    expect(receipt.next_actions?.some(({ legal_action }) => legal_action.kind === "open_at" && legal_action.root_id === "address")).toBe(false);
  });

  it("remembers the host-bound opening across relabeling while shared statements, versions and windows stay independent", () => {
    const record = source("inventory-record");
    const exposed = source("exposed-record");
    const quote = "Shared inventory template";
    const sourceVersion = source("inventory-record", "v2", "b");
    const initial = verifyPage({
      delivery_id: "directory-first", total_count: 2,
      results: [sourceRow(exposed, quote)],
      member_index: [directoryRow("R02", record)]
    }, { directoryAttributionByLabel: { R02: { status: "quoted", start_byte: 20, end_byte: 45, opening_quote: quote } } });
    const firstAction = initial.receipt.next_actions?.find(({ legal_action }) => legal_action.kind === "open_directory_entry");
    if (firstAction?.legal_action.kind !== "open_directory_entry") throw new Error("expected an unopened directory slot");
    expect(firstAction.legal_action.target).toEqual({ kind: "delivery_slot", workspace_id: WORKSPACE, delivery_id: "directory-first", label: "R02" });
    const attemptIdentity = navigationActionIdentity(initial.directory_entries, [WORKSPACE])(firstAction.legal_action);
    const session = advanceTaskObservationSession(createTaskObservationSession({ total_budget: 100, max_steps: 8 }), {
      action_key: firstAction.action_key, attempt_identity: attemptIdentity, outcome: "observed", cost: 3,
      newly_covered_bytes: 0, newly_admitted_count: 0
    });
    const reranked = verifyPage({
      delivery_id: "directory-second", total_count: 6,
      results: [sourceRow(exposed, quote)],
      member_index: [directoryRow("R02", sourceVersion), directoryRow("R03", record),
        directoryRow("R04", source("separate-record")), directoryRow("R05", record), directoryRow("R06", record)]
    }, { directoryAttributionByLabel: {
      R02: { status: "quoted", start_byte: 20, end_byte: 45, opening_quote: quote },
      R03: { status: "quoted", start_byte: 20, end_byte: 45, opening_quote: quote },
      R04: { status: "quoted", start_byte: 20, end_byte: 45, opening_quote: quote },
      R05: { status: "quoted", start_byte: 90, end_byte: 115, opening_quote: quote },
      R06: { status: "quoted", start_byte: 20, end_byte: 65, opening_quote: quote }
    } }, session);
    expect(reranked.passage.directory?.every((dir) => !("source_target" in dir))).toBe(true);
    expect(reranked.receipt.next_actions?.flatMap(({ legal_action }) =>
      legal_action.kind === "open_directory_entry" ? [legal_action.label] : []).sort()).toEqual(["R02", "R04", "R05", "R06"]);
  });

  it("publishes another executable action after a valid empty read or a failed read", () => {
    const wire: SoulMemorySearchResponseWire = { delivery_id: "attempts", total_count: 2,
      results: [sourceRow(source("adjacent-inventory"), "inventory"), sourceRow(source("unread-inventory"), "inventory is", false)] };
    const options = { continuityByLabel: { R01: { has_next_turn: true as const } } };
    const first = verifyPage(wire, options);
    const action = first.receipt.next_actions?.find(({ legal_action }) => legal_action.kind === "adjacent_turns");
    if (action === undefined) throw new Error("expected a neighbor action");
    for (const outcome of ["empty", "read_failed"] as const) {
      const session = advanceTaskObservationSession(createTaskObservationSession({ total_budget: 10, max_steps: 4 }), {
        action_key: action.action_key, action_kind: action.legal_action.kind, outcome, cost: 2
      });
      const next = verifyPage(wire, options, session).receipt;
      expect(next.execution_status).toBe("action_available");
      expect(next.next_actions?.[0]?.legal_action).toMatchObject({ kind: "open_at", root_id: "unread-inventory" });
      expect(next.next_actions?.map(({ action_key }) => action_key)).not.toContain(action.action_key);
      expect(session.spent_budget).toBe(2);
      expect(session.failed_action_keys).toEqual(outcome === "read_failed" ? [action.action_key] : []);
    }
  });

  it("delivers a directory opening authorized by its clue even when the opened text omits the query token", () => {
    const anchor = source("studio-anchor");
    const locker = source("studio-locker", "v1", "b");
    const lockerText = "The locker code is 7391.";
    const makeRow = (pin: SourceOpenTarget, text: string): SourceRootObserverRow => ({
      kind: pin.root_kind, workspace_id: WORKSPACE, root_id: pin.root_id, revision: pin.source_version, digest: pin.content_digest,
      evidence_object_id: null, scope_class: "project", event_time: AT, content: text,
      content_start: 0, content_end: Buffer.byteLength(text), content_complete: true, original_complete: true
    });
    const seed = makeRow(anchor, "I made a note about the studio.");
    const opening = makeRow(locker, lockerText);
    const readRoots: string[] = [];
    const input: ConditionalFieldRecallRequest = {
      query_text: "yoga", workspace_id: WORKSPACE, authorized_scopes: ["project"],
      snapshot_id: SNAPSHOT_ID, interpretation_clock: AT, as_of: AT, expires_at: FAR_FUTURE_EXPIRY,
      enumeration_policy: "native_query", response_view: "passage",
      budget: defaultBudget({ work_units: 64_000, memory_bytes: 256_000, page_budget: 4, finalization_reserve: 50 }),
      delivery_budget: { max_total_tokens: 8_192, max_encoded_bytes: 32_768 },
      readers: {
        nominateSources: () => ({ result: null, witness: [], admitted_roots: [sourceRecallTarget({ ...anchor, workspace_id: WORKSPACE, evidence_object_id: anchor.evidence_object_id ?? null })] }),
        sourceRoots: () => ({ rows: [seed], nativeVisits: 1, nativeBytes: seed.content_end!, rowsRead: 1,
          bytesRead: seed.content_end!, truncated: false, unavailable: false }),
        sourceRoot: ({ rootId }) => {
          readRoots.push(rootId);
          const row = rootId === locker.root_id ? opening : seed;
          return { row, rowsRead: 1, bytesRead: row.content_end!, unavailable: false };
        },
        renderMemberIndex: ({ deliveredRootIds }) => ({
          member_index: deliveredRootIds.includes(locker.root_id) ? [] : [{ ...directoryRow("R02", locker), line: "Yoga locker code" }],
          directory_attribution_by_label: { R02: { status: "quoted", start_byte: 0,
            end_byte: Buffer.byteLength(lockerText), opening_quote: lockerText } }
        })
      }
    };
    const task = { mode: "select" as const, contract: { ...contract, query_tokens: ["yoga"] }, observations: [] };
    const incumbent = runConditionalFieldRecallWithReceipt({
      ...input, task_evidence: { ...task, max_observation_steps: 0 }
    }, { issue: "defer" });
    expect(incumbent.execution_receipt.task_delivery_receipt?.next_actions?.[0]?.legal_action)
      .toMatchObject({ kind: "open_directory_entry", label: "R02", matched_tokens: ["yoga"] });
    expect(readRoots).not.toContain(locker.root_id);
    const discovered = runTaskEvidenceObservationLoop({
      input: { ...input, task_evidence: { ...task, max_observation_steps: 1 } },
      initialIndex: incumbent.index, executionReceipt: incumbent.execution_receipt, cost: new RequestCostLedger(),
      deliveryId: "locker-discovery", requestDigest: "locker-task"
    });
    expect(readRoots).toContain(locker.root_id);
    expect(discovered.execution_receipt.task_delivery_receipt).toMatchObject({
      within_wire_budget: true, selected_roots: expect.arrayContaining([anchor.root_id, locker.root_id]),
      resource_vector: { open_actions_taken: 1 }
    });
    expect([...captureIndexPreviews(discovered.index, input.readers, WORKSPACE).values()]).toContain(lockerText);
  });

  it.each([
    { unavailable: false, rollback: false },
    { unavailable: true, rollback: false },
    { unavailable: false, rollback: true }
  ])("settles the delivered result after empty or failed adjacency ({ unavailable: $unavailable, rollback: $rollback })", ({ unavailable, rollback }) => {
    const seed = source("inventory-seed");
    const directory = source("inventory-opening", "v1", "b");
    const seedText = "inventory?";
    const openingText = "inventory numbers recorded";
    const openingOffset = 50;
    const row = (pin: SourceOpenTarget, content: string, start: number): SourceRootObserverRow => ({
      kind: pin.root_kind, workspace_id: WORKSPACE, root_id: pin.root_id, revision: pin.source_version,
      digest: pin.content_digest, evidence_object_id: null, scope_class: "project", event_time: AT,
      content, content_start: start, content_end: start + Buffer.byteLength(content),
      content_complete: true, original_complete: true
    });
    const seedRow = row(seed, seedText, 0);
    const directorySource = row(directory, openingText, openingOffset);
    const seedExposure = {
      workspace_id: WORKSPACE, root_id: seed.root_id, source_version: seed.source_version,
      content_digest: seed.content_digest, text: seedText, start_byte: 0, end_byte: Buffer.byteLength(seedText)
    };
    const seedObservation = admitObs(catWith(seedExposure, [seedText]), "inventory-seed-observation", seedText);
    const exposure = {
      workspace_id: WORKSPACE, root_id: directory.root_id, source_version: directory.source_version,
      content_digest: directory.content_digest, text: openingText, start_byte: openingOffset,
      end_byte: openingOffset + Buffer.byteLength(openingText)
    };
    const observation = admitObs(catWith(exposure, [openingText]), "observed-inventory", openingText);
    const request: ConditionalFieldRecallRequest = {
      workspace_id: WORKSPACE, query_text: "inventory", authorized_scopes: ["project"], snapshot_id: SNAPSHOT_ID,
      interpretation_clock: AT, as_of: AT, expires_at: FAR_FUTURE_EXPIRY,
      budget: defaultBudget({ work_units: 64_000, memory_bytes: 256_000, page_budget: 2, finalization_reserve: 50, min_envelope: 5 }),
      delivery_budget: { max_total_tokens: 8_192, max_encoded_bytes: 32_768 },
      enumeration_policy: "native_query", response_view: "passage",
      readers: {
        sourceRoots: () => ({ rows: [seedRow], nativeVisits: 1, nativeBytes: seedText.length, rowsRead: 1,
          bytesRead: seedText.length, truncated: false, unavailable: false }),
        sourceRoot: () => ({ row: seedRow, rowsRead: 1, bytesRead: seedText.length, unavailable: false })
      }
    };
    const initial = runConditionalFieldRecallWithReceipt({
      ...request, response_view: "full",
      readers: { ...request.readers, nominateSources: () => ({ result: null, witness: [],
        admitted_roots: [sourceRecallTarget({ ...seed, workspace_id: WORKSPACE, evidence_object_id: null })] }) },
      task_evidence: { mode: "select", contract, observations: [seedObservation], max_observation_steps: 0 }
    }, { issue: "defer" });
    expect(initial.index.entries.map(({ target }) => target.kind === "source_evidence" ? target.root_id : target.kind)).toEqual([seed.root_id]);
    const nativeCalls: (readonly [string, number])[] = [];
    const cost = new RequestCostLedger();
    const result = runTaskEvidenceObservationLoop({
      input: {
        ...request,
        readers: {
          ...request.readers,
          renderMemberIndex: ({ deliveredRootIds }) => {
            const directoryDelivered = deliveredRootIds.includes(directory.root_id);
            const overflow = rollback && directoryDelivered ? Array.from({ length: 12 }, (_, i) => ({
              ...directoryRow(`R${String(i + 3).padStart(2, "0")}`, source(`overflow-${i}`)),
              line: "following inventory row ".repeat(140)
            })) : [];
            return {
              continuity_by_label: { R01: { has_next_turn: true } },
              member_index: directoryDelivered ? overflow : [directoryRow("R02", directory)],
              directory_attribution_by_label: { R02: { status: "quoted", start_byte: openingOffset,
                end_byte: exposure.end_byte, opening_quote: openingText } }
            };
          },
          adjacentSourceRoots: ({ rootId, steps }) => {
            nativeCalls.push([rootId, steps]);
            return { rows: [], unavailable, rowsRead: 0, nativeWork: 2, bytesRead: 0 };
          },
          sourceRoot: ({ rootId, offset }) => {
            nativeCalls.push([rootId, offset ?? 0]);
            return offset === openingOffset && rootId === directory.root_id
              ? { row: directorySource, rowsRead: 1, nativeWork: 3, bytesRead: openingText.length, unavailable: false }
              : { row: null, rowsRead: 0, nativeWork: 3, bytesRead: 0, unavailable: true };
          }
        },
        task_evidence: { mode: "produce_only", contract, observations: [observation], max_observation_steps: 2 }
      },
      initialIndex: initial.index, executionReceipt: initial.execution_receipt, cost,
      deliveryId: "runtime-delivery", requestDigest: "runtime-navigation"
    });
    expect(nativeCalls).toEqual([[seed.root_id, 2], [directory.root_id, openingOffset]]);
    const session = result.execution_receipt.verified_session;
    expect(session?.steps_taken).toBe(2);
    const rebindWork = rollback ? 0 : Math.max(1, result.index.entries.length);
    expect(session?.spent_budget).toBe(5 + (cost.snapshot().phases.index?.budget_work ?? 0) - rebindWork);
    const retentionMeter = new SourceSemanticResourceLedger({ work_units: 64_000, memory_bytes: 256_000 });
    admitTaskDeliveryRetention(retentionMeter, {
      task_delivery_receipt: result.execution_receipt.task_delivery_receipt,
      verified_session: session
    });
    expect(result.execution_receipt.task_delivery_receipt?.resource_vector.work_units_spent).toBe(
      (cost.totalBudgetWork() ?? 0) - retentionMeter.spentWork
    );
    expect(session?.failed_action_keys).toHaveLength(unavailable ? 1 : 0);
    if (rollback) {
      expect(session?.delivered_action_gains ?? []).toEqual([]);
      expect(result.execution_receipt.task_delivery_receipt?.recoverable_observation_ids).toEqual([]);
      expect(result.index.entries).toEqual(initial.index.entries);
      expect(session?.zero_gain_action_keys).toHaveLength(2);
      return;
    }
    expect(session?.zero_gain_action_keys ?? []).toHaveLength(unavailable ? 0 : 1);
    expect(session?.delivered_action_gains).toEqual([
      expect.objectContaining({ covered_bytes: Buffer.byteLength(openingText), admitted_observations: 1 })
    ]);
    expect(result.execution_receipt.task_delivery_receipt?.recoverable_observation_ids).toEqual([observation.observation_id]);
  });
});
