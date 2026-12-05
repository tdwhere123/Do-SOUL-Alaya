import { describe, expect, it } from "vitest";
import {
  CallerTaskEvidenceRequestSchema,
  sourceGoldRootIdentity,
  sourceIndexEntry,
  sourceRecallTarget,
  type GroundedObservation,
  type IssuedSpanEntry,
  type SoulRecallPassageResponse,
  type TaskContract
} from "@do-soul/alaya-protocol";
import { bindCallerTaskEvidence } from "../../../recall/observation/task-observation-loop.js";
import { reduceTaskEvidence } from "../../../recall/observation/task-evidence-reducer.js";
import { isStrictlyBetter, type PackScore } from "../../../recall/observation/pack-score-evaluation.js";
import { verifyDecodedDeliveryEvidence } from "../../../recall/observation/delivery-receipt-verifier.js";
import { RequestCostLedger } from "../../../recall/runtime/request-cost-ledger.js";
import type { ConditionalFieldRecallRequest } from "../../../recall/runtime/recall-service-runner-types.js";
import { executeGapAction } from "../../../recall/runtime/task-observation-actions.js";
import { slotsFitTokenBudget } from "../../../recall/runtime/task-repack-width-trials.js";
import type { PoolSlot } from "../../../recall/runtime/task-pinned-hydration.js";

function makeSpan(spanId: string, rootId: string, digest: string, text: string, start = 0): IssuedSpanEntry {
  const bytes = Buffer.byteLength(text, "utf8");
  return {
    span_id: spanId,
    workspace_id: "ws-1",
    root_id: rootId,
    source_version: "v1",
    content_digest: digest,
    rel_start: start,
    rel_end: start + bytes,
    abs_start: start,
    abs_end: start + bytes,
    kind: "sentence",
    text
  };
}

function makeEndpointObs(params: Readonly<{
  id: string; span: IssuedSpanEntry; startIso: string; endIso: string;
  goalId: string; actor: string; canonicalKey: string;
}>): GroundedObservation {
  return {
    observation_id: params.id,
    task_revision: "rev-1",
    workspace_id: "ws-1",
    root_id: params.span.root_id,
    source_version: params.span.source_version,
    content_digest: params.span.content_digest,
    mention_span: params.span,
    supporting_spans: [],
    verbatim_text: params.span.text,
    observation_kind: "instance_mention",
    canonical_key: params.canonicalKey,
    compatibility_keys: [],
    subject_match: "true",
    category_match: "true",
    realization_state: "realized_historical",
    temporal_reading: {
      kind: "interval",
      start_iso: params.startIso,
      end_iso: params.endIso,
      time_span: params.span
    },
    bindings: { actor: params.actor, entity: params.canonicalKey, event_instance: params.canonicalKey },
    goal_ids: [params.goalId],
    support_role: "direct",
    referent_resolution: "concrete",
    read_target: {
      kind: "pinned_source",
      workspace_id: "ws-1",
      root_id: params.span.root_id,
      source_version: params.span.source_version,
      content_digest: params.span.content_digest
    }
  };
}

describe("Unified Cross-Layer Contract, Algebra, PackScore & Receipt Closure", () => {
  it("compiles query_tokens, within_window temporal_requirement, and latest.as_of_iso in bindCallerTaskEvidence", () => {
    const req = CallerTaskEvidenceRequestSchema.parse({
      mode: "select",
      contract: { objective: { kind: "latest" } }
    });
    const bound = bindCallerTaskEvidence(req, {
      queryText: "Where is Maria's studio located right now?",
      questionTime: { intervals: [{ start: "2023-05-01", end: "2023-05-10" }] },
      interpretationClock: "2023-05-12T10:00:00.000Z"
    });
    expect(bound.contract.query_tokens).toEqual(expect.arrayContaining(["maria", "studio", "located"]));
    expect(bound.contract.temporal_requirement).toEqual({
      kind: "within_window",
      start_iso: "2023-05-01T00:00:00.000Z",
      end_iso: "2023-05-10T23:59:59.999Z",
      intervals: [{ start_iso: "2023-05-01T00:00:00.000Z", end_iso: "2023-05-10T23:59:59.999Z" }],
      interpretation_clock: "2023-05-12T10:00:00.000Z"
    });
    expect(bound.contract.objective).toEqual({
      kind: "latest",
      as_of_iso: "2023-05-12T10:00:00.000Z"
    });
  });

  it("joins dual start/end endpoints extracted from the exact same sentence span without self-exclusion", () => {
    const text = "Nate trained from June 1, 2023 until June 15, 2023 for the tournament.";
    const digest = `sha256:${"a".repeat(64)}`;
    const contract: TaskContract = bindCallerTaskEvidence(CallerTaskEvidenceRequestSchema.parse({
      mode: "select",
      contract: {
        objective: { kind: "open_qa" },
        identity_sort: { kind: "event_instance" },
        subject_requirement: "attributed_match",
        allowed_realization_states: ["realized_current", "realized_historical"],
        premise_goals: [
          { goal_id: "g1", endpoint_order: 0, join_vars: ["actor"], predicate: "started training" },
          { goal_id: "g2", endpoint_order: 1, join_vars: ["actor"], predicate: "finished training" }
        ]
      }
    }), { queryText: "How long did Nate train for the tournament?" }).contract;
    const sharedSpan = makeSpan("sp_0123456789abcdef_S1", "root-dual", digest, text);
    const obsStart = {
      ...makeEndpointObs({
        id: "obs-start", span: sharedSpan,
        startIso: "2023-06-01T00:00:00.000Z", endIso: "2023-06-01T23:59:59.999Z",
        goalId: "g1", actor: "nate", canonicalKey: "nate-start"
      }),
      task_revision: contract.task_revision
    };
    const obsEnd = {
      ...makeEndpointObs({
        id: "obs-end", span: sharedSpan,
        startIso: "2023-06-15T00:00:00.000Z", endIso: "2023-06-15T23:59:59.999Z",
        goalId: "g2", actor: "nate", canonicalKey: "nate-end"
      }),
      task_revision: contract.task_revision
    };

    const reduction = reduceTaskEvidence({
      contract,
      observations: [obsStart, obsEnd],
      equality_edges: [],
      difference_edges: [],
      guard_constraints: [],
      delivered_intervals: [{
        workspace_id: "ws-1", root_id: "root-dual", source_version: "v1", content_digest: digest,
        start_byte: 0, end_byte: Buffer.byteLength(text, "utf8")
      }]
    });
    expect(reduction.evidence_synthesis.relational_join?.joined_bindings).toEqual([{ actor: "nate" }]);
    expect(reduction.evidence_synthesis.relational_join?.goal_pair_day_delta).toBe(14);
  });

  it("prioritizes joined premise pairs over unjoined higher-count distractors in PackScore", () => {
    const base: PackScore = {
      certified_complete: false, scope_closed: false, min_distinct: 0, max_distinct: 0, ambiguity_width: 0,
      temporal_grounded_count: 1, residual_count: 0, latest_support: 0,
      joined_binding_count: 0, endpoint_delta_resolved: 0, endpoint_evidence_tier: 0, endpoint_temporal_witness_count: 0,
      witnessed_goal_count: 0, latest_order_key: "",
      unlocked_component_count: 0, obligation_count: 0, retention_priority_sum: 0, covered_obligations: [], slot_count: 2,
      interval_union_bytes: 200, access_position_sum: 2, has_tentative_conflict: false
    };
    const joinedPair: PackScore = {
      ...base, min_distinct: 1, max_distinct: 1, joined_binding_count: 1, endpoint_delta_resolved: 1,
      endpoint_evidence_tier: 2, endpoint_temporal_witness_count: 2, witnessed_goal_count: 2
    };
    const unjoinedDistractors: PackScore = {
      ...base, min_distinct: 2, max_distinct: 2, joined_binding_count: 0, endpoint_delta_resolved: 0, witnessed_goal_count: 1
    };
    expect(isStrictlyBetter(joinedPair, unjoinedDistractors, true, { kind: "open_qa" }, true)).toBe(true);
    expect(isStrictlyBetter(unjoinedDistractors, joinedPair, true, { kind: "open_qa" }, true)).toBe(false);
  });

  it("accounts for passage extra_fragments wrapper overhead in slotsFitTokenBudget and surfaces next_actions on TaskDeliveryReceipt", () => {
    const digest = `sha256:${"b".repeat(64)}`;
    const preview = "x".repeat(400);
    const baseEntry = sourceIndexEntry({
      workspace_id: "ws-1",
      root_kind: "source_record",
      root_id: "root-frag",
      source_version: "v1",
      content_digest: digest,
      evidence_object_id: null,
      association_milligrades: 500
    });
    if (baseEntry.target.kind !== "source_evidence") throw new Error("Expected a source index entry");
    const slot: PoolSlot = {
      entry: {
        ...baseEntry,
        target: {
          ...baseEntry.target,
          span: { content_start: 0, content_end: 400, retained_extent: "body", content_complete: false, original_complete: false }
        }
      },
      preview,
      start_byte: 0,
      end_byte: 400,
      retained_extent: "body",
      content_complete: false,
      original_complete: false,
      extra_fragments: [
        { start_byte: 800, end_byte: 1200, text: "y".repeat(400) },
        { start_byte: 1400, end_byte: 1800, text: "z".repeat(400) }
      ]
    };
    const pool = { byRoot: new Map([["root-frag", slot]]) };
    const baseIndex = { as_of: "2023-05-01T00:00:00.000Z", entries: [slot.entry] } as unknown as Parameters<typeof slotsFitTokenBudget>[3];
    // Without extra_fragments wrapper accounting, 400 + disclosure (~220) < 900 would falsely appear to fit!
    expect(slotsFitTokenBudget(["root-frag"], new Map(), pool, baseIndex, 0, "ws-1", 900, true)).toBe(false);
    expect(slotsFitTokenBudget(["root-frag"], new Map(), pool, baseIndex, 0, "ws-1", 2_000, true)).toBe(true);

    const text = "User: She mentioned visiting that museum.";
    const span = makeSpan("sp_fedcba9876543210_S1", "root-1", digest, text);
    const boundTask = bindCallerTaskEvidence(CallerTaskEvidenceRequestSchema.parse({
      mode: "select",
      max_observation_steps: 4,
      contract: {
        objective: { kind: "open_qa" },
        identity_sort: { kind: "entity" },
        subject_requirement: "attributed_match",
        allowed_realization_states: ["realized_current", "realized_historical"]
      }
    }), { queryText: "Which museum did she visit?" });
    const n = Buffer.byteLength(text, "utf8");
    const wire: SoulRecallPassageResponse = {
      response_view: "passage",
      passage_version: 1,
      passage_kind: "page",
      delivery_id: "del-1",
      total_count: 1,
      items: [{
        kind: "source_passage",
        label: "R01",
        payload_available: true,
        source_target: {
          root_kind: "source_record",
          root_id: "root-1",
          source_version: "v1",
          content_digest: digest,
          evidence_object_id: null
        },
        fragments: [{ start_byte: 0, end_byte: n, text }],
        coverage: {
          covered_intervals: [{ start_byte: 0, end_byte: n }],
          retained_extent: "body",
          more_before: false,
          more_after: true,
          next_offset: n,
          original_fidelity: "reduced"
        }
      }]
    };
    const obs: GroundedObservation = {
      ...makeEndpointObs({
        id: "obs-deictic", span,
        startIso: "2023-06-01T00:00:00.000Z", endIso: "2023-06-01T23:59:59.999Z",
        goalId: "g1", actor: "she", canonicalKey: "that-museum"
      }),
      task_revision: boundTask.contract.task_revision,
      temporal_reading: { kind: "undated" },
      goal_ids: [],
      referent_resolution: "collective_or_deictic"
    };
    const receipt = verifyDecodedDeliveryEvidence({
      wire,
      workspace_id: "ws-1",
      request_digest: `sha256:${"c".repeat(64)}`,
      snapshot_id: "snap-1",
      program_kind: "native_query",
      selector_mode: "select",
      candidate_count: 1,
      selected_roots: ["root-1"],
      task_evidence: {
        ...boundTask,
        observations: [obs]
      },
      stage_timings_ms: { compile_ms: 1, acquire_ms: 1, observe_ms: 1, select_ms: 1, encode_ms: 1, verify_ms: 1, total_ms: 6 },
      resource_vector: {
        max_encoded_bytes: 32_768,
        max_total_tokens: 4_000,
        max_total_tokens_unit: "utf8_bytes",
        page_budget: 10,
        work_units_spent: 100,
        memory_bytes_spent: 1024,
        native_bytes_read: 512,
        provider_calls: 0,
        garden_enqueue: 0,
        open_actions_taken: 0
      }
    });
    expect(receipt.next_actions).toBeDefined();
    expect(receipt.next_actions!.length).toBeGreaterThan(0);
  });

  it("contracts transitive sort + equality aliases to [1, 1] and joins same_as_ref identity bindings", () => {
    const digest = `sha256:${"d".repeat(64)}`;
    const text1 = "I picked up an art cube at the market.";
    const text2 = "Then I donated the art cube to the studio.";
    const text3 = "The art cube is displayed in the hall.";
    const span1 = makeSpan("sp_1111111111111111_S1", "root-1", digest, text1);
    const span2 = makeSpan("sp_2222222222222222_S1", "root-2", digest, text2);
    const span3 = makeSpan("sp_3333333333333333_S1", "root-3", digest, text3);
    const contract: TaskContract = bindCallerTaskEvidence(CallerTaskEvidenceRequestSchema.parse({
      mode: "select",
      contract: {
        objective: { kind: "open_qa" },
        identity_sort: { kind: "entity" },
        subject_requirement: "attributed_match",
        allowed_realization_states: ["realized_current", "realized_historical"],
        premise_goals: [
          { goal_id: "g1", join_vars: ["referent"], predicate: "picked up item" },
          { goal_id: "g2", join_vars: ["referent"], predicate: "donated item" }
        ]
      }
    }), { queryText: "What happened to the art cube?" }).contract;
    const obs1: GroundedObservation = {
      ...makeEndpointObs({
        id: "obs-1", span: span1, startIso: "2023-06-01T00:00:00.000Z", endIso: "2023-06-01T23:59:59.999Z",
        goalId: "g1", actor: "caller", canonicalKey: "art-cube"
      }),
      task_revision: contract.task_revision,
      bindings: { actor: "caller", referent: "art-cube", entity: "art-cube" }
    };
    const obs2: GroundedObservation = {
      ...makeEndpointObs({
        id: "obs-2", span: span2, startIso: "2023-06-02T00:00:00.000Z", endIso: "2023-06-02T23:59:59.999Z",
        goalId: "g2", actor: "caller", canonicalKey: "the-art-cube"
      }),
      task_revision: contract.task_revision,
      bindings: { actor: "caller", referent: "the-art-cube", entity: "the-art-cube" }
    };
    const obs3: GroundedObservation = {
      ...makeEndpointObs({
        id: "obs-3", span: span3, startIso: "2023-06-03T00:00:00.000Z", endIso: "2023-06-03T23:59:59.999Z",
        goalId: "g2", actor: "caller", canonicalKey: "the-art-cube"
      }),
      task_revision: contract.task_revision,
      bindings: { actor: "caller", entity: "the-art-cube" }
    };
    const reduction = reduceTaskEvidence({
      contract,
      observations: [obs1, obs2, obs3],
      equality_edges: [{
        edge_id: "eq-same-as-ref",
        left_observation_id: "obs-1",
        right_observation_id: "obs-2",
        epistemic_status: "structural_exact",
        supporting_spans: [span1, span2]
      }],
      difference_edges: [],
      guard_constraints: [],
      delivered_intervals: [
        { workspace_id: "ws-1", root_id: "root-1", source_version: "v1", content_digest: digest, start_byte: 0, end_byte: span1.abs_end },
        { workspace_id: "ws-1", root_id: "root-2", source_version: "v1", content_digest: digest, start_byte: 0, end_byte: span2.abs_end },
        { workspace_id: "ws-1", root_id: "root-3", source_version: "v1", content_digest: digest, start_byte: 0, end_byte: span3.abs_end }
      ]
    });
    expect(reduction.evidence_synthesis.identity_quotient?.observed_count_range).toEqual([1, 1]);
    expect(reduction.evidence_synthesis.relational_join?.joined_bindings).toEqual([{ referent: "art-cube" }]);
  });

  it("hydrates nom.association.openings spans on an already-pooled root via bridge_recall into extra_fragments", () => {
    const digest = `sha256:${"e".repeat(64)}`;
    const target = sourceRecallTarget({
      workspace_id: "ws-1", root_kind: "source_record", root_id: "root-long",
      source_version: "v1", content_digest: digest, evidence_object_id: null
    });
    const slot: PoolSlot = {
      entry: {
        ...sourceIndexEntry({
          workspace_id: "ws-1", root_kind: "source_record", root_id: "root-long",
          source_version: "v1", content_digest: digest, evidence_object_id: null, association_milligrades: 500
        }),
        target: {
          ...target,
          span: { content_start: 0, content_end: 4000, retained_extent: "body", content_complete: false, original_complete: false }
        }
      },
      preview: "a".repeat(4000),
      start_byte: 0,
      end_byte: 4000,
      retained_extent: "body",
      content_complete: false,
      original_complete: false
    };
    const pool = { byRoot: new Map([["root-long", slot]]) };
    const requestedOffsets: number[] = [];
    const input = {
      workspace_id: "ws-1",
      query_text: "late witness",
      authorized_scopes: ["project"],
      budget: { work_units: 64, memory_bytes: 65_536, page_budget: 2, max_tokens: 4096 },
      snapshot_id: "snap-1",
      interpretation_clock: "2023-06-10T00:00:00.000Z",
      as_of: "2023-06-10T00:00:00.000Z",
      expires_at: "2099-01-01T00:00:00.000Z",
      readers: {
        nominateSources: () => ({
          result: null,
          witness: [],
          admitted_roots: [target],
          association: {
            roots: [sourceGoldRootIdentity(target)],
            statements: 1,
            coverage: [[0.85]],
            openings: [{ statement: 0, span: [24_000, 24_200] as const }],
            decision: { refused: null, applied: false }
          }
        }),
        sourceRoot: (req: { offset?: number }) => {
          requestedOffsets.push(req.offset ?? 0);
          return {
            row: {
              kind: "source_record" as const, workspace_id: "ws-1", root_id: "root-long",
              revision: "v1", digest, evidence_object_id: null, scope_class: "project",
              content: "w".repeat(200), content_start: 24_000, content_end: 24_200,
              content_complete: false, original_complete: false, event_time: "2023-06-05T00:00:00.000Z"
            },
            unavailable: false, rowsRead: 1, bytesRead: 200
          };
        }
      }
    } as unknown as ConditionalFieldRecallRequest;
    const outcome = executeGapAction({
      input,
      gap: { kind: "bridge_recall", query_hint: "late witness", bridge_tokens: ["late", "witness"] },
      pool,
      budgetMaxTokens: 4096,
      cost: new RequestCostLedger()
    });
    expect(outcome.outcome).toBe("observed");
    expect(outcome.newlyCoveredBytes).toBe(200);
    expect(outcome.addedRootIds).toEqual(["root-long"]);
    expect(requestedOffsets).toEqual([24_000]);
    expect(slot.extra_fragments).toEqual([{
      start_byte: 24_000, end_byte: 24_200, text: "w".repeat(200), content_complete: false
    }]);
  });

  it("scopes alias canonicalization under entity identity_sort so distinct event_instance visits do not falsely join", () => {
    const digest = `sha256:${"f".repeat(64)}`;
    const text1 = "First visit to the art cube happened on June 1.";
    const text2 = "Second visit to the art cube happened on June 10.";
    const span1 = makeSpan("sp_4444444444444444_S1", "root-v1", digest, text1);
    const span2 = makeSpan("sp_5555555555555555_S1", "root-v2", digest, text2);
    const contract: TaskContract = bindCallerTaskEvidence(CallerTaskEvidenceRequestSchema.parse({
      mode: "select",
      contract: {
        objective: { kind: "open_qa" },
        identity_sort: { kind: "entity" },
        subject_requirement: "attributed_match",
        allowed_realization_states: ["realized_current", "realized_historical"],
        premise_goals: [
          { goal_id: "g1", join_vars: ["event_instance"], predicate: "first visit" },
          { goal_id: "g2", join_vars: ["event_instance"], predicate: "second visit" }
        ]
      }
    }), { queryText: "Did both events happen on the same visit to the art cube?" }).contract;
    const obs1: GroundedObservation = {
      ...makeEndpointObs({
        id: "obs-v1", span: span1, startIso: "2023-06-01T00:00:00.000Z", endIso: "2023-06-01T23:59:59.999Z",
        goalId: "g1", actor: "caller", canonicalKey: "art-cube"
      }),
      task_revision: contract.task_revision,
      bindings: { actor: "caller", referent: "art-cube", entity: "art-cube", event_instance: "visit-1" }
    };
    const obs2: GroundedObservation = {
      ...makeEndpointObs({
        id: "obs-v2", span: span2, startIso: "2023-06-10T00:00:00.000Z", endIso: "2023-06-10T23:59:59.999Z",
        goalId: "g2", actor: "caller", canonicalKey: "the-art-cube"
      }),
      task_revision: contract.task_revision,
      bindings: { actor: "caller", referent: "the-art-cube", entity: "the-art-cube", event_instance: "visit-2" }
    };
    const reduction = reduceTaskEvidence({
      contract,
      observations: [obs1, obs2],
      equality_edges: [{
        edge_id: "eq-venue",
        left_observation_id: "obs-v1",
        right_observation_id: "obs-v2",
        epistemic_status: "structural_exact",
        supporting_spans: [span1, span2]
      }],
      difference_edges: [],
      guard_constraints: [],
      delivered_intervals: [
        { workspace_id: "ws-1", root_id: "root-v1", source_version: "v1", content_digest: digest, start_byte: 0, end_byte: span1.abs_end },
        { workspace_id: "ws-1", root_id: "root-v2", source_version: "v1", content_digest: digest, start_byte: 0, end_byte: span2.abs_end }
      ]
    });
    expect(reduction.evidence_synthesis.relational_join?.joined_bindings).toEqual([]);
    expect(reduction.operand_gaps.some((gap) => gap.kind === "missing_join_counterpart")).toBe(true);
  });

  it("enforces operand restriction during alias lookup under event_instance identity_sort", () => {
    const digest = `sha256:${"9".repeat(64)}`;
    const span1 = makeSpan("sp_6666666666666666_S1", "root-ev-1", digest, "Opening night toast at the gallery.");
    const span2 = makeSpan("sp_7777777777777777_S1", "root-ev-2", digest, "Gallery opening toast.");
    const span3 = makeSpan("sp_8888888888888888_S1", "root-ev-3", digest, "Closing night speech referencing opening night.");
    const contract: TaskContract = bindCallerTaskEvidence(CallerTaskEvidenceRequestSchema.parse({
      mode: "select",
      contract: {
        objective: { kind: "open_qa" },
        identity_sort: { kind: "event_instance" },
        subject_requirement: "attributed_match",
        allowed_realization_states: ["realized_current", "realized_historical"],
        premise_goals: [
          { goal_id: "g1", join_vars: ["referent"], predicate: "toast" },
          { goal_id: "g2", join_vars: ["referent"], predicate: "speech" }
        ]
      }
    }), { queryText: "Did toast and speech share a referent?" }).contract;
    const obs1: GroundedObservation = {
      ...makeEndpointObs({
        id: "obs-ev-1", span: span1, startIso: "2023-06-01T00:00:00.000Z", endIso: "2023-06-01T23:59:59.999Z",
        goalId: "g1", actor: "caller", canonicalKey: "opening-night"
      }),
      task_revision: contract.task_revision,
      bindings: { actor: "caller", event_instance: "opening-night", referent: "opening-night" }
    };
    const obs2: GroundedObservation = {
      ...makeEndpointObs({
        id: "obs-ev-2", span: span2, startIso: "2023-06-01T00:00:00.000Z", endIso: "2023-06-01T23:59:59.999Z",
        goalId: "g1", actor: "caller", canonicalKey: "gallery-opening"
      }),
      task_revision: contract.task_revision,
      bindings: { actor: "caller", event_instance: "gallery-opening", referent: "gallery-opening" }
    };
    const obs3: GroundedObservation = {
      ...makeEndpointObs({
        id: "obs-ev-3", span: span3, startIso: "2023-06-05T00:00:00.000Z", endIso: "2023-06-05T23:59:59.999Z",
        goalId: "g2", actor: "caller", canonicalKey: "closing-night"
      }),
      task_revision: contract.task_revision,
      bindings: { actor: "caller", event_instance: "closing-night", referent: "opening-night" }
    };
    const reduction = reduceTaskEvidence({
      contract,
      observations: [obs1, obs2, obs3],
      equality_edges: [{
        edge_id: "eq-opening",
        left_observation_id: "obs-ev-1",
        right_observation_id: "obs-ev-2",
        epistemic_status: "structural_exact",
        supporting_spans: [span1, span2]
      }],
      difference_edges: [],
      guard_constraints: [],
      delivered_intervals: [
        { workspace_id: "ws-1", root_id: "root-ev-1", source_version: "v1", content_digest: digest, start_byte: 0, end_byte: span1.abs_end },
        { workspace_id: "ws-1", root_id: "root-ev-2", source_version: "v1", content_digest: digest, start_byte: 0, end_byte: span2.abs_end },
        { workspace_id: "ws-1", root_id: "root-ev-3", source_version: "v1", content_digest: digest, start_byte: 0, end_byte: span3.abs_end }
      ]
    });
    expect(reduction.evidence_synthesis.relational_join?.joined_bindings).toEqual([]);
    const closingComp = reduction.evidence_synthesis.confirmed_components.find((c) => c.observation_ids.includes("obs-ev-3"));
    expect(closingComp?.bindings.referent).toBe("opening-night");
  });
});
