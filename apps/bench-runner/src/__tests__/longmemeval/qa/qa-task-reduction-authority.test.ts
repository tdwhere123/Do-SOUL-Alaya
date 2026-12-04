import { expect, it } from "vitest";
import {
  admitGroundedObservation, fieldContractSha256, issueHostSpanCatalog, issuePublicSpansForSlice, projectSourceDisclosure, requireHostSpan,
  verifyDecodedDeliveryEvidence
} from "@do-soul/alaya-core";
import {
  hashContentDigest, projectPassageRecallResponse,
  type GroundedObservationInput, type MemorySearchPageResultWire, type PremiseGoal,
  type ProjectPassageRecallOptions, type SoulMemorySearchResponseWire, type TaskContract
} from "@do-soul/alaya-protocol";
import { buildQaAnswerContextReceipt } from "../../../runs/qa/qa-answer-context.js";
import { collectPublicQaEvidence } from "../../../runs/qa/qa-public-recall.js";
import { prepareQaTaskReaderContext } from "../../../runs/qa/qa-task-evidence-render.js";

const workspaceId = "workspace";
const openContract: TaskContract = {
  contract_version: 1, task_revision: "rev-1", query_digest: "query", objective: { kind: "open_qa" },
  subject_requirement: "any", temporal_requirement: { kind: "any" },
  allowed_realization_states: ["realized_current", "realized_historical"],
  declared_scope: { domain_id: "open", scope_kind: "open_corpus" }
};

type Nomination = Pick<GroundedObservationInput, "bindings" | "goal_ids" | "state_value" | "measure" | "value_quote" | "category_match">;

function witness(id: string, text: string, fields: Partial<Nomination>, day?: string) {
  const pin = { root_id: id, source_version: "v1", content_digest: hashContentDigest(text, fieldContractSha256) };
  const end = Buffer.byteLength(text);
  const exposure = { ...pin, workspace_id: workspaceId, start_byte: 0, end_byte: end, text, more_after: false };
  const catalog = issueHostSpanCatalog(exposure, { pin_span_ids: true });
  const mention = requireHostSpan(catalog, text);
  const result = admitGroundedObservation(catalog, {
    observation_id: id, task_revision: openContract.task_revision, ...pin, mention_span_id: mention.span_id,
    subject_match: "true", category_match: "true", realization_state: "realized_historical",
    temporal_reading: day === undefined ? { kind: "undated" } : {
      kind: "interval", start_iso: `${day}T00:00:00Z`, end_iso: `${day}T23:59:59Z`, time_span_id: mention.span_id,
      caller_time_quote: day
    },
    ...fields
  }, { verify_proposal_operands: true });
  if (result.status !== "admitted") throw new Error(`Fixture witness ${id} was rejected: ${result.reason}`);
  const row: MemorySearchPageResultWire = {
    object_kind: "source_evidence", content_preview: text, payload_available: true,
    target: { ...pin, kind: "source_evidence", workspace_id: workspaceId, root_kind: "source_record", evidence_object_id: null,
      span: { content_start: 0, content_end: end, content_complete: true, original_complete: true, retained_extent: "body" } },
    relevance_score: 1, evidence_pointers: [], selection_reason: "Fixture source", source_channels: ["conditional_field"],
    score_factors: { activation: 1, relevance: 1 },
    budget_state: { token_estimate: end, max_entries: 8, max_total_tokens: 4_096,
      remaining_entries: 7, remaining_tokens: 4_096 - end, within_budget: true },
    source_disclosure: projectSourceDisclosure({ material_kind: "original_body", evaluated_as_of: "2023-09-06T00:00:00Z",
      source: { source_representation: { kind: "original_body" } } })
  };
  return { observation: result.observation, row };
}

function reduceForReader(contract: TaskContract, witnesses: readonly ReturnType<typeof witness>[]) {
  const companion: SoulMemorySearchResponseWire = {
    delivery_id: "del-1", total_count: witnesses.length, results: witnesses.map(({ row }) => row)
  };
  const projection: ProjectPassageRecallOptions = {
    issueFragmentSpans: ({ start_byte, end_byte, text }, pin, meter) => pin === undefined ? [] :
      issuePublicSpansForSlice({ workspaceId, rootId: pin.root_id, sourceVersion: pin.source_version, contentDigest: pin.content_digest,
        startByte: start_byte, endByte: end_byte, text }, meter)
  };
  const wire = projectPassageRecallResponse(companion, projection);
  const observations = witnesses.map(({ observation }) => observation);
  // The delivery verifier recovers the operands and runs Core's reducer before issuing the receipt.
  const receipt = verifyDecodedDeliveryEvidence({
    wire, companion_wire: companion, companion_projection_options: projection,
    workspace_id: workspaceId, request_digest: "request-1", snapshot_id: "snapshot-1",
    program_kind: "native_query", selector_mode: "select", candidate_count: observations.length,
    selected_roots: observations.map(({ root_id }) => root_id),
    task_evidence: { mode: "select", observation_producer: "caller_proposed", contract, observations },
    stage_timings_ms: { compile_ms: 0, acquire_ms: 0, observe_ms: 0, select_ms: 0, encode_ms: 0, verify_ms: 0, total_ms: 0 },
    resource_vector: { max_encoded_bytes: 32_768, max_total_tokens: 4_096, max_total_tokens_unit: "utf8_bytes",
      page_budget: witnesses.length, work_units_spent: 0, memory_bytes_spent: 0, native_bytes_read: 0,
      provider_calls: 0, garden_enqueue: 0, open_actions_taken: 0 }
  });
  expect(receipt).toMatchObject({
    within_wire_budget: true, scope_status: "open", conditional_on_extraction: true, dropped_or_stale_observation_ids: []
  });
  expect(receipt.recoverable_observation_ids).toHaveLength(observations.length);
  const navigation = collectPublicQaEvidence(wire).passages;
  const reader = prepareQaTaskReaderContext(contract, receipt, [], navigation);
  return { receipt, navigation, reader, reduction: reader.verifiedReductionBlock === undefined
    ? undefined : JSON.parse(reader.verifiedReductionBlock.split("\n")[1]!) };
}

const start = witness("start", "The hike began on 2023-09-01.", {
  goal_ids: ["start"], bindings: { event: "hike" }
}, "2023-09-01");
const end = witness("end", "The hike ended on 2023-09-05.", {
  goal_ids: ["end"], bindings: { event: "hike" }
}, "2023-09-05");
const endpointGoals: readonly PremiseGoal[] = [{ goal_id: "start", endpoint_order: 0 }, { goal_id: "end", endpoint_order: 1 }];

it.each([{ joinVars: [] }, { joinVars: ["event"] }])("withholds a dated span when a third premise is missing ($joinVars)", ({ joinVars }) => {
  const goals = [...endpointGoals, { goal_id: "permit" }].map((goal) => ({ ...goal, join_vars: joinVars }));
  const { receipt, reader, navigation } = reduceForReader({ ...openContract, premise_goals: goals }, [start, end]);
  expect(receipt.evidence_synthesis).toMatchObject({
    span_days_earliest_to_latest: 4,
    relational_join: {
      goal_satisfaction: expect.arrayContaining([expect.objectContaining({ goal_id: "permit", status: "unwitnessed" })]),
      goal_pair_day_delta: null, goal_pair_day_range: null, conditional_endpoint_alternatives: [], joined_bindings: []
    }
  });
  expect(reader.withheldReason).toBe("no_grounded_reduction");
  expect(reader.delivered).toHaveLength(navigation.length);
  expect(reader.delivered).toEqual(expect.arrayContaining(navigation));
});

it.each([
  ["implicit", [{ goal_id: "start" }, { goal_id: "end" }]],
  ["ordered", endpointGoals]
] as const)("renders the goal-bound delta for %s endpoints", (_kind, premise_goals) => {
  const { receipt, reader, reduction } = reduceForReader({ ...openContract, premise_goals }, [start, end]);
  expect(receipt.evidence_synthesis?.relational_join).toMatchObject({ goal_pair_day_delta: 4, goal_pair_day_range: [4, 4] });
  expect(reduction).toMatchObject({
    conditional_on_extraction: true, relational_join: { goal_pair_day_delta: 4, goal_pair_day_range: [4, 4] }
  });
  expect(reduction).not.toHaveProperty("span_days_earliest_to_latest");
  expect(reduction).not.toHaveProperty("chronological_timeline");
  expect(buildQaAnswerContextReceipt(reader.delivered, reader.verifiedReductionBlock, reader.bundleDelivery))
    .toMatchObject({ dependencyVerification: { allSatisfied: true } });
});

it("preserves a conditional endpoint alternative with its supporting pins", () => {
  const conditionalStart = witness("conditional-start", "The hike may have begun on 2023-09-01.", {
    goal_ids: ["start"], bindings: { actor: "hiker" },
    category_match: { kind: "guarded", guard: { op: "var", var_id: "same-hike" } }
  }, "2023-09-01");
  const { receipt, reader, reduction } = reduceForReader({ ...openContract, premise_goals: endpointGoals }, [conditionalStart, end]);
  const join = receipt.evidence_synthesis?.relational_join;
  expect(join).toMatchObject({
    goal_pair_day_delta: null, goal_pair_day_range: null, conditional_endpoint_alternatives: [{
      day_range: [4, 4], guards: [expect.objectContaining({ observation_id: "conditional-start", required_value: true })]
    }]
  });
  expect(reduction?.relational_join).toEqual(join);
  expect(buildQaAnswerContextReceipt(reader.delivered, reader.verifiedReductionBlock, reader.bundleDelivery))
    .toMatchObject({ dependencyVerification: { allSatisfied: true } });
});

it("withholds incidental arithmetic when all relational premises are unwitnessed", () => {
  const shells = witness("shells", "I collected 7 shells.", {
    measure: { kind: "extensive", value: 7, unit: "shells" }, value_quote: "7 shells"
  });
  const premise_goals = [
    { goal_id: "weather", predicate: "weather", join_vars: ["site"] },
    { goal_id: "shelter", predicate: "shelter", join_vars: ["site"] }
  ];
  const { receipt, reader } = reduceForReader({ ...openContract, premise_goals }, [shells]);
  expect(receipt.evidence_synthesis).toMatchObject({
    extensive_sums: [{ unit: "shells", total: 7 }],
    relational_join: {
      goal_satisfaction: [
        { goal_id: "weather", status: "unwitnessed" }, { goal_id: "shelter", status: "unwitnessed" }
      ],
      joined_bindings: [], partial_bindings: [], goal_pair_day_delta: null
    }
  });
  expect(reader.withheldReason).toBe("no_grounded_reduction");
  expect(reduceForReader(openContract, [shells]).reduction).toMatchObject({ extensive_sums: [{ unit: "shells", total: 7 }] });
});

it("renders a single intersection key backed by both holders' witnesses", () => {
  const mary = witness("mary", "Mary owns a bicycle.", { bindings: { holder: "Mary", item_class: "bicycle" } });
  const sam = witness("sam", "Sam owns a bicycle.", { bindings: { holder: "Sam", item_class: "bicycle" } });
  const { receipt, reader, reduction } = reduceForReader({
    ...openContract, objective: { kind: "enumerate" }, identity_sort: { kind: "holder_item_class", holders: ["Mary", "Sam"] }
  }, [mary, sam]);
  const quotient = { sort: "holder_item_class", witnessed: [{ key: "bicycle", observation_ids: ["mary", "sam"] }],
    observed_count_range: [1, 1] };
  expect(receipt.evidence_synthesis?.identity_quotient).toEqual(quotient);
  expect(reduction?.identity_quotient).toEqual(quotient);
  expect(buildQaAnswerContextReceipt(reader.delivered, reader.verifiedReductionBlock, reader.bundleDelivery))
    .toMatchObject({ dependencyVerification: { allSatisfied: true } });
});

it("withholds an open enumeration supported by one verbatim page-count observation", () => {
  const novel = witness("novel", "I just finished a 416-page novel.", {
    state_value: "416-page", bindings: { entity: "novel" }
  });
  const { receipt, reader } = reduceForReader({
    ...openContract, objective: { kind: "enumerate" }, identity_sort: { kind: "entity" }
  }, [novel]);
  expect(receipt.evidence_synthesis?.identity_quotient?.witnessed).toMatchObject([{ observation_ids: ["novel"] }]);
  expect(reader.withheldReason).toBe("no_grounded_reduction");
});
