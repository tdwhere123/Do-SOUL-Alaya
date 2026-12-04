import { expect, it, vi } from "vitest";
import { QUESTION_TIME_PROPOSAL_PRODUCER_ID, sourceRecallTarget, type TaskContract } from "@do-soul/alaya-protocol";
import type { SourceRootObserverRow } from "../../../recall/conditional-field/observers/observe-ports.js";
import { digestOriginalQuery } from "../../../recall/conditional-field/query/compile-query.js";
import { deliveryExposureDigest } from "../../../recall/observation/delivery-receipt-verifier.js";
import { runConditionalFieldRecallWithReceipt } from "../../../recall/runtime/recall-service-runner.js";
import type { ConditionalFieldRecallRequest } from "../../../recall/runtime/recall-service-runner-types.js";
import { RequestCostLedger } from "../../../recall/runtime/request-cost-ledger.js";
import { runTaskEvidenceObservationLoop } from "../../../recall/runtime/task-evidence-observation-loop.js";
import * as deliveryEvaluation from "../../../recall/runtime/task-observation-delivery-evaluation.js";
import { defaultBudget, FAR_FUTURE_EXPIRY, INTERPRETATION_CLOCK, SNAPSHOT_ID } from "../conditional-field/reference/deployment.fixture.js";

const WORKSPACE = "acquisition-continuity";
const DIGEST = `sha256:${"a".repeat(64)}`;
const contract: TaskContract = {
  contract_version: 1, task_revision: "fixture", query_digest: "fixture", query_tokens: ["glaze"],
  objective: { kind: "open_qa" }, subject_requirement: "any", temporal_requirement: { kind: "any" },
  allowed_realization_states: ["realized_current"], declared_scope: { domain_id: "fixture", scope_kind: "open_corpus" }
};

function row(rootId: string, content: string): SourceRootObserverRow {
  return {
    kind: "source_record", workspace_id: WORKSPACE, root_id: rootId, revision: "v1", digest: DIGEST,
    evidence_object_id: null, scope_class: "project", event_time: INTERPRETATION_CLOCK, content,
    content_start: 0, content_end: Buffer.byteLength(content), content_complete: true, original_complete: true
  };
}

it("admits only four ranked neighbors and delivers the matching pair with all twelve recall seeds", () => {
  const anchor = row("anchor", "Do you remember the porcelain glaze?");
  const seeds = [anchor, ...Array.from({ length: 11 }, (_, index) => row(`seed-${index}`, `Glaze reference note ${index}.`))];
  // Exercise the pool admission cap independently of SQLite's walk limit.
  const neighbors = [...[-8, -7, -6, -5, -4, -3, -2, -1], ...[1, 2, 3, 4, 5, 6, 7, 8]].map((offset) => ({
    row: row(`neighbor-${offset}`, offset === 4 ? "The porcelain glaze dried." : offset === -2 ? "Glaze glaze glaze." :
      `Off-topic conversation at offset ${offset}. Dust covered the shelves and storage cabinet.`),
    relation: offset < 0 ? "prev_round_in_session" as const : "next_round_in_session" as const, step: Math.abs(offset)
  }));
  const adjacentSourceRoots = vi.fn(() => ({ rows: neighbors, rowsRead: neighbors.length, bytesRead: 1_300, unavailable: false }));
  const base: ConditionalFieldRecallRequest = {
    workspace_id: WORKSPACE, query_text: "porcelain glaze", authorized_scopes: ["project"], response_view: "passage",
    result_kind_view: "source_only", enumeration_policy: "native_query", supports_source_evidence: true,
    snapshot_id: SNAPSHOT_ID, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK,
    expires_at: FAR_FUTURE_EXPIRY, budget: defaultBudget({ work_units: 200_000, memory_bytes: 1_000_000, page_budget: 16 }),
    delivery_budget: { max_total_tokens: 12_000, max_encoded_bytes: 36_864 },
    readers: {
      sourceRoots: () => ({ rows: seeds, rowsRead: seeds.length, nativeVisits: seeds.length, bytesRead: 400, nativeBytes: 400,
        truncated: false, unavailable: false }),
      sourceRoot: ({ rootId }) => ({ row: seeds.find((seed) => seed.root_id === rootId) ?? null, rowsRead: 1, bytesRead: 40, unavailable: false }),
      adjacentSourceRoots,
      renderMemberIndex: ({ deliveredSourceEntries }) => {
        const label = deliveredSourceEntries?.find(({ rootId }) => rootId === anchor.root_id)?.label;
        return { member_index: [], ...(label === undefined ? {} : { continuity_by_label: {
          [label]: { has_prev_turn: true, has_next_turn: true }
        } }) };
      }
    }
  };
  const initial = runConditionalFieldRecallWithReceipt(base);
  const seedIds = initial.index.entries.flatMap(({ target }) => target.kind === "source_evidence" ? [target.root_id] : []);
  expect(seedIds).toEqual(expect.arrayContaining(seeds.map(({ root_id }) => root_id)));
  expect(seedIds).toHaveLength(12);
  expect(initial.execution_receipt.task_delivery_receipt).toBeUndefined();
  expect(adjacentSourceRoots).not.toHaveBeenCalled();

  const result = runTaskEvidenceObservationLoop({
    input: { ...base, snapshot_id: initial.index.snapshot_id,
      task_evidence: { mode: "select", contract: { ...contract, query_tokens: ["porcelain", "glaze"] }, observations: [], max_observation_steps: 1 } },
    initialIndex: initial.index, executionReceipt: initial.execution_receipt, cost: new RequestCostLedger(),
    requestDigest: "continuity-flood-request", deliveryId: "delivery_continuity_flood"
  });
  expect(adjacentSourceRoots).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ rootId: anchor.root_id,
    adjacentWindow: "byte_budget", byteBudget: 1_536, maxWindowSteps: 4 }));
  expect(result.execution_receipt.task_delivery_receipt).toMatchObject({
    within_wire_budget: true, candidate_count: 16, resource_vector: { open_actions_taken: 1, delivered_slot_count: 14 },
    selected_roots: [...seedIds, "neighbor-4", "neighbor--2"]
  });
});

it("retains every seed while expanding only the four highest-ranked neighbors", () => {
  const anchor = row("anchor", "Do you remember the porcelain glaze?");
  const neighbors = [-4, -3, -2, -1, 1, 2, 3, 4].map((offset) => ({
    row: row(`neighbor-${offset}`, `Studio note ${offset}. The porcelain glaze was fired on Saturday.`),
    relation: offset < 0 ? "prev_round_in_session" as const : "next_round_in_session" as const, step: Math.abs(offset)
  }));
  const prefixBytes = 14;
  const seeds = [anchor, ...neighbors.map(({ row }) => ({ ...row,
    content: row.content!.slice(0, prefixBytes), content_end: prefixBytes, content_complete: false
  }))];
  const adjacentSourceRoots = vi.fn(() => ({ rows: neighbors, rowsRead: neighbors.length, bytesRead: 400, unavailable: false }));
  const input: ConditionalFieldRecallRequest = {
    workspace_id: WORKSPACE, query_text: "porcelain glaze", authorized_scopes: ["project"], response_view: "passage",
    result_kind_view: "source_only", enumeration_policy: "native_query", supports_source_evidence: true,
    snapshot_id: SNAPSHOT_ID, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK, expires_at: FAR_FUTURE_EXPIRY,
    budget: defaultBudget({ work_units: 200_000, memory_bytes: 1_000_000, page_budget: 16 }),
    delivery_budget: { max_total_tokens: 12_000, max_encoded_bytes: 36_864 },
    readers: {
      sourceRoots: () => ({ rows: seeds, rowsRead: seeds.length, nativeVisits: seeds.length, bytesRead: 180, nativeBytes: 180,
        truncated: false, unavailable: false }),
      sourceRoot: ({ rootId }) => ({ row: seeds.find((seed) => seed.root_id === rootId) ?? null, rowsRead: 1, bytesRead: 40, unavailable: false }),
      adjacentSourceRoots,
      renderMemberIndex: ({ deliveredSourceEntries }) => {
        const label = deliveredSourceEntries?.find(({ rootId }) => rootId === anchor.root_id)?.label;
        return { member_index: [], ...(label === undefined ? {} : { continuity_by_label: {
          [label]: { has_prev_turn: true, has_next_turn: true }
        } }) };
      }
    }
  };
  const initial = runConditionalFieldRecallWithReceipt(input);
  const initialSpans = initial.index.entries.flatMap(({ target }) => target.kind === "source_evidence"
    ? [[target.root_id, target.span?.content_end]] : []);
  expect(initialSpans).toHaveLength(seeds.length);
  expect(initialSpans).toEqual(expect.arrayContaining(seeds.map(({ root_id, content_end }) => [root_id, content_end])));

  const result = runTaskEvidenceObservationLoop({
    input: { ...input, snapshot_id: initial.index.snapshot_id,
      task_evidence: { mode: "select", contract: { ...contract, query_tokens: ["porcelain", "glaze"] }, observations: [], max_observation_steps: 1 } },
    initialIndex: initial.index, executionReceipt: initial.execution_receipt, cost: new RequestCostLedger(),
    requestDigest: "expanded-seed-request", deliveryId: "delivery_expanded_seeds"
  });
  expect(adjacentSourceRoots).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ rootId: anchor.root_id, maxWindowSteps: 4 }));
  const receipt = result.execution_receipt.task_delivery_receipt;
  expect(receipt).toMatchObject({ within_wire_budget: true, resource_vector: { open_actions_taken: 1, delivered_slot_count: 9 } });
  expect([...(receipt?.selected_roots ?? [])].sort()).toEqual(seeds.map(({ root_id }) => root_id).sort());
  const expandedRoots = new Set(["neighbor--2", "neighbor--1", "neighbor-1", "neighbor-2"]);
  const selected = [anchor, ...seeds.slice(1).map((seed, index) => expandedRoots.has(seed.root_id) ? neighbors[index]!.row : seed)];
  const expandedDigests = selected.map((source) => deliveryExposureDigest({
    workspace_id: WORKSPACE, root_id: source.root_id, source_version: source.revision, content_digest: source.digest,
    start_byte: 0, end_byte: source.content_end!, text: source.content!
  }));
  expect([...(receipt?.exposure_digests ?? [])].sort()).toEqual(expandedDigests.sort());
});

it.each(["bridge", "directory"])("expands a short %s hit, retains its topical neighbor and reuses accepted packet evaluations", (acquisition) => {
  const seed = row("seed", "Glaze schedule and studio hours.");
  const anchor = { ...row("anchor", "Do you remember the porcelain glaze?"), event_time: "2026-09-05T00:00:00.000Z" };
  const neighbor = row("neighbor", "We fired the porcelain glaze on Saturday.");
  const target = sourceRecallTarget({
    workspace_id: WORKSPACE, root_kind: "source_record", root_id: anchor.root_id,
    source_version: anchor.revision, content_digest: anchor.digest, evidence_object_id: null
  });
  const base: ConditionalFieldRecallRequest = {
    workspace_id: WORKSPACE, query_text: "glaze", authorized_scopes: ["project"], response_view: "passage",
    result_kind_view: "source_only", enumeration_policy: "native_query", supports_source_evidence: true,
    snapshot_id: SNAPSHOT_ID, interpretation_clock: INTERPRETATION_CLOCK, as_of: INTERPRETATION_CLOCK,
    expires_at: FAR_FUTURE_EXPIRY, budget: defaultBudget({ work_units: 200_000, memory_bytes: 1_000_000, page_budget: 3 }),
    delivery_budget: { max_total_tokens: 12_000, max_encoded_bytes: 36_864 },
    readers: {
      sourceRoots: () => ({ rows: [seed], rowsRead: 1, nativeVisits: 1, bytesRead: 40, nativeBytes: 40, truncated: false, unavailable: false }),
      sourceRoot: ({ rootId }) => ({ row: rootId === seed.root_id ? seed : anchor, rowsRead: 1, bytesRead: 40, unavailable: false })
    }
  };
  const evaluate = vi.spyOn(deliveryEvaluation, "evaluateCandidateDelivery");
  try {
    const initial = runConditionalFieldRecallWithReceipt(base);
    expect(evaluate).not.toHaveBeenCalled();
    expect(initial.execution_receipt.task_delivery_receipt).toBeUndefined();
    const adjacentSourceRoots = vi.fn(() => ({
      rows: [{ row: neighbor, relation: "next_round_in_session" as const, step: 1 }], rowsRead: 1, bytesRead: 40, unavailable: false
    }));
    const nominateSources = vi.fn(() => ({ result: null, admitted_roots: [target], witness: [] }));
    const result = runTaskEvidenceObservationLoop({
      input: {
        ...base, snapshot_id: initial.index.snapshot_id,
        ...(acquisition === "directory" ? { interpretation_proposal: {
          schema_version: 1, producer_id: QUESTION_TIME_PROPOSAL_PRODUCER_ID, original_query_digest: digestOriginalQuery(base.query_text),
          question_time: { interpretation_clock: INTERPRETATION_CLOCK, intervals: [{ start: "2026-09-05", end: "2026-09-05" }] }
        } } : {}),
        task_evidence: { mode: "select", contract, observations: [], max_observation_steps: 2,
          bridge_hints: [{ query_hint: "porcelain glaze", bridge_tokens: ["porcelain", "glaze"] }] },
        readers: {
          ...base.readers, nominateSources, adjacentSourceRoots,
          renderMemberIndex: ({ deliveredSourceEntries }) => {
            const shown = deliveredSourceEntries?.find(({ rootId }) => rootId === anchor.root_id);
            return {
              member_index: acquisition === "directory" && shown === undefined
                ? [{ label: "R32", date: "2026-09-05", line: "Porcelain glaze", root_id: anchor.root_id,
                  producer: "first-message", in_pool: false, source_target: {
                    root_kind: target.root_kind, root_id: target.root_id,
                    source_version: target.source_version, content_digest: target.content_digest
                  } }] : [],
              ...(shown === undefined ? {} : { continuity_by_label: {
                [shown.label]: { has_prev_turn: "unknown", has_next_turn: true }
              } })
            };
          }
        }
      },
      initialIndex: initial.index, executionReceipt: initial.execution_receipt, cost: new RequestCostLedger(),
      requestDigest: "continuity-request", deliveryId: "delivery_continuity"
    });
    expect(nominateSources).toHaveBeenCalledTimes(acquisition === "bridge" ? 1 : 0);
    expect(adjacentSourceRoots).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ rootId: anchor.root_id, steps: 2 }));
    expect(result.execution_receipt.task_delivery_receipt).toMatchObject({
      within_wire_budget: true, anytime_bounds: { encoder_fit_verified: true },
      resource_vector: { open_actions_taken: 2 }, selected_roots: expect.arrayContaining(["seed", "anchor", "neighbor"])
    });
    const expectedDigests = [seed, anchor, neighbor].map((source) => deliveryExposureDigest({
      workspace_id: WORKSPACE, root_id: source.root_id, source_version: source.revision, content_digest: source.digest,
      start_byte: 0, end_byte: source.content_end!, text: source.content!
    }));
    expect([...(result.execution_receipt.task_delivery_receipt?.exposure_digests ?? [])].sort()).toEqual(expectedDigests.sort());
    expect(evaluate.mock.calls.filter(([evaluation]) => evaluation.trialMeter !== undefined)).toHaveLength(2);
    expect(evaluate.mock.calls.filter(([evaluation]) => evaluation.trialMeter === undefined)).toHaveLength(2);
  } finally {
    evaluate.mockRestore();
  }
});
