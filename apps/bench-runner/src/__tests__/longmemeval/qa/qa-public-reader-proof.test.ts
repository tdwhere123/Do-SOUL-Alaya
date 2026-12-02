import { admitGroundedObservation, fieldContractSha256, issueHostSpanCatalog, issuePublicSpansForSlice, requireHostSpan, verifyDecodedDeliveryEvidence } from "@do-soul/alaya-core";
import {
  projectPassageRecallResponse, SoulMemorySearchResponseWireSchema, SoulOpenPointerResponseSchema, SoulRecallPassageResponseSchema,
  type FragmentSpanIssuer, type GroundedObservation, type GroundedObservationInput, type PremiseGuardExpr, type RecallTaskEvidenceContext,
  type SourceExposureDescriptor, type TaskContract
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

function admitted(
  exposure: SourceExposureDescriptor, label: string, quote: string, observationId: string,
  categoryMatch: GroundedObservationInput["category_match"], fields: Partial<GroundedObservationInput> = {}, day?: string
) {
  const catalog = issueHostSpanCatalog({ ...exposure, delivery_slot: { delivery_id: DELIVERY, label } }, { pin_span_ids: true });
  const result = admitGroundedObservation(catalog, {
    observation_id: observationId, task_revision: REVISION, root_id: exposure.root_id, source_version: exposure.source_version,
    content_digest: exposure.content_digest, mention_span_id: requireHostSpan(catalog, quote).span_id,
    canonical_key: observationId, subject_match: "true", category_match: categoryMatch, realization_state: "realized_current",
    temporal_reading: day === undefined ? { kind: "undated" } : {
      kind: "interval", start_iso: `${day}T00:00:00Z`, end_iso: `${day}T23:59:59Z`,
      time_span_id: requireHostSpan(catalog, day).span_id
    }, ...fields
  });
  if (result.status !== "admitted") throw new Error(result.reason);
  return result.observation;
}

function verifiedPage(
  exposures: readonly SourceExposureDescriptor[], observations: readonly GroundedObservation[],
  objective: TaskContract["objective"] = { kind: "at_least_k", threshold_k: 1 },
  premises?: TaskContract["premise_goals"],
  evidence?: Pick<RecallTaskEvidenceContext, "equality_edges" | "difference_edges" | "guard_constraints">
) {
  const companion_wire = ordinaryWire(exposures);
  const projection = { issueFragmentSpans };
  const wire = SoulRecallPassageResponseSchema.parse(projectPassageRecallResponse(companion_wire, projection));
  const receipt = verifyDecodedDeliveryEvidence({
    wire, companion_wire, companion_projection_options: projection, workspace_id: WORKSPACE, request_digest: "reader-test",
    snapshot_id: "reader-snapshot", program_kind: "native_query", selector_mode: "select", candidate_count: exposures.length,
    selected_roots: exposures.map((exposure) => exposure.root_id),
    task_evidence: {
      mode: "select", observations, ...evidence,
      contract: {
        contract_version: 1, task_revision: REVISION, query_digest: "reader-query", query_tokens: ["Jun", "garden"],
        objective, ...(premises === undefined ? {} : { premise_goals: premises }),
        subject_requirement: "attributed_match", temporal_requirement: { kind: "any" },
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

function conditionalJoinPage(options: { aliasShape?: "chain"; branchSpecificArrival?: boolean; relayName?: string } = {}) {
  const startDay = "2025-04-01", endDay = "2025-04-05";
  const branch = { op: "var", var_id: "branch" } as const;
  const otherBranch = { op: "not", arg: branch } as const;
  const approved = { op: "var", var_id: "confirmed-arrival" } as const;
  const loggedArrival = { op: "var", var_id: "arrival-log" } as const;
  const verifiedAlias = { op: "var", var_id: "verified-alias" } as const;
  const cabinet = { op: "var", var_id: "cabinet-unlocked" } as const;
  const guard = (expr: PremiseGuardExpr) => ({ kind: "guarded", guard: expr }) as const;
  const rows: { exposure: SourceExposureDescriptor; observation: GroundedObservation }[] = [];
  const add = (
    id: string, quote: string, goal: string, entity: string, category: GroundedObservationInput["category_match"],
    day?: string, site?: string
  ) => {
    const exposure = source(id, day === undefined ? quote : `${quote} ${day}`);
    const observation = admitted(exposure, `R${String(rows.length + 1).padStart(2, "0")}`, quote, id, category,
      { canonical_key: entity, goal_ids: [goal], bindings: { entity, ...(site === undefined ? {} : { site }) } }, day);
    rows.push({ exposure, observation });
    return observation;
  };
  const span = (exposure: SourceExposureDescriptor) => requireHostSpan(issueHostSpanCatalog(exposure), exposure.text);
  add("start-alias", "The relay may open.", "start", "relay-z", guard(branch), startDay);
  const aliasPeer = add("alias-peer", "The earlier designation was retained.", "notes", "relay-z", "unknown");
  const relayName = options.relayName ?? "relay-a";
  const anchor = add("alias-anchor", "The relay designation was logged.", "notes", relayName, "unknown");
  const plain = add("start-plain", "The relay may open under the other procedure.", "start", relayName, guard(otherBranch), startDay);
  add("end", "The relay reached its destination.", "end", relayName, guard(approved), endDay);
  add("premise-north", "The north depot was selected.", "route", relayName, guard(branch), undefined, "north");
  add("premise-south", "The south depot was selected.", "route", relayName, guard(otherBranch), undefined, "south");
  add("control-start", "The backup relay opened.", "start", "backup", "true", startDay);
  add("control-end", "The backup relay arrived.", "end", "backup", "true", endDay);
  add("control-route", "The backup relay used the west depot.", "route", "backup", "true", undefined, "west");
  const extraLeft = add("extra-left", "The seal was packed.", "notes", "seal", "true");
  const extraRight = add("extra-right", "A tag was packed.", "notes", "tag", "true");
  const extraEqualityLeft = add("extra-eq-left", "The first bracket was checked.", "notes", "bracket", "true");
  const extraEqualityRight = add("extra-eq-right", "The bracket was inspected again.", "notes", "bracket", "true");
  const impossiblePeer = add("impossible-peer", "An unrelated relay was mentioned.", "notes", "relay-other", "unknown");
  const chain = options.aliasShape === "chain";
  const sparePeer = add("spare-peer", "Another account used an interim relay name.", "notes",
    chain ? "relay-middle" : "relay-z", "unknown");
  const aliasSource = source("alias-proof", "Relay Z and relay A designate the same relay.");
  const guardSource = source("guard-proof", options.branchSpecificArrival
    ? "The relay arrival under the north procedure was confirmed." : "The relay arrival was confirmed.");
  const aliasGuardSource = source("alias-guard-proof", "The designation cross-check was approved.");
  const extraDifference = source("unrelated-diff", "The seal and the tag are separate items.");
  const extraEquality = source("unrelated-eq", "The two bracket reports concern the same bracket.");
  const extraGuard = source("unrelated-guard", "The storage cabinet was unlocked.");
  const impossible = source("impossible-edge", "Two relay designations were equated under contradictory terms.");
  const otherBranchEdge = source("other-branch-edge", "The other relay designation applies only to the north procedure.");
  const hypothesis = source("hypothetical-alias", "The designations might name the same relay.");
  const otherBranchGuard = source("other-branch-guard", options.branchSpecificArrival
    ? "The relay arrival under the south procedure was confirmed." : "Only the north procedure requires an unlocked cabinet.");
  const duplicate = source("duplicate-alias", "A second note confirmed the same relay names.");
  const spare = source("spare-alias-path", "The other account used the same relay designation.");
  const aliasEquation = {
    edge_id: "relay-alias", left_observation_id: aliasPeer.observation_id,
    right_observation_id: chain ? sparePeer.observation_id : anchor.observation_id,
    epistemic_status: "structural_exact", guard: verifiedAlias, supporting_spans: [span(aliasSource)]
  } as const;
  return verifiedPage([
    ...rows.map(({ exposure }) => exposure), aliasSource, guardSource, aliasGuardSource, extraDifference, extraEquality,
    extraGuard, impossible, otherBranchEdge, hypothesis, otherBranchGuard, duplicate, spare
  ], rows.map(({ observation }) => observation), { kind: "open_qa" }, [
    { goal_id: "start", endpoint_order: 0, join_vars: ["entity"] },
    { goal_id: "end", endpoint_order: 1, join_vars: ["entity"] },
    { goal_id: "route", join_vars: ["entity"], output_vars: ["site"] }
  ], {
    equality_edges: [aliasEquation, ...(!chain ? [{
      ...aliasEquation, edge_id: "relay-alias-copy", supporting_spans: [span(duplicate)]
    }] : []), {
      edge_id: "relay-alias-interim", left_observation_id: sparePeer.observation_id,
      right_observation_id: chain ? anchor.observation_id : aliasPeer.observation_id,
      epistemic_status: "structural_exact", supporting_spans: [span(spare)]
    }, {
      edge_id: "impossible-relay-alias", left_observation_id: plain.observation_id, right_observation_id: impossiblePeer.observation_id,
      epistemic_status: "structural_exact", guard: { op: "and", args: [branch, otherBranch] }, supporting_spans: [span(impossible)]
    }, {
      edge_id: "other-branch-relay-alias", left_observation_id: plain.observation_id, right_observation_id: impossiblePeer.observation_id,
      epistemic_status: "structural_exact", guard: branch, supporting_spans: [span(otherBranchEdge)]
    }, {
      edge_id: "hypothetical-relay-alias", left_observation_id: plain.observation_id, right_observation_id: impossiblePeer.observation_id,
      epistemic_status: "conditional_hypothesis", supporting_spans: [span(hypothesis)]
    }, {
      edge_id: "bracket-equality", left_observation_id: extraEqualityLeft.observation_id, right_observation_id: extraEqualityRight.observation_id,
      epistemic_status: "structural_exact", supporting_spans: [span(extraEquality)]
    }],
    difference_edges: [{
      edge_id: "seal-difference", left_observation_id: extraLeft.observation_id, right_observation_id: extraRight.observation_id,
      epistemic_status: "structural_exact", supporting_spans: [span(extraDifference)]
    }],
    guard_constraints: [{
      expr: { op: "or", args: [{ op: "not", arg: loggedArrival }, approved] },
      provenance: { kind: "contract_prior", basis_ref: "verified-log-confirms-arrival" }
    }, {
      expr: cabinet,
      provenance: { kind: "source_witness", supporting_spans: [span(extraGuard)] }
    }, {
      expr: options.branchSpecificArrival ? { op: "or", args: [otherBranch, approved] } : loggedArrival,
      provenance: { kind: "source_witness", supporting_spans: [span(guardSource)] }
    }, {
      expr: verifiedAlias, provenance: { kind: "source_witness", supporting_spans: [span(aliasGuardSource)] }
    }, {
      expr: options.branchSpecificArrival ? { op: "or", args: [branch, approved] } : { op: "or", args: [otherBranch, cabinet] },
      provenance: { kind: "source_witness", supporting_spans: [span(otherBranchGuard)] }
    }]
  });
}

describe("Core-issued conditional joins in the final reader", () => {
  const altPrefix = "evidence_synthesis.relational_join.conditional_endpoint_alternatives=";
  const alternativeLine = (context: string) => context.split("\n").find((line) => line.startsWith(altPrefix));
  function renderClipped(page: ReturnType<typeof conditionalJoinPage>, clippedRoots: readonly string[]) {
    const { passages } = packDeliveredPassagesForReader({ finalRecall: page });
    for (const root of clippedRoots) {
      expect(passages.some((passage) => passage.sourceSegments?.some(({ root_id }) => root_id === root))).toBe(true);
    }
    const visible = passages.map((passage) => passage.sourceSegments?.some(({ root_id }) => clippedRoots.includes(root_id))
      ? projectCandidateSlice(passage, 0, passage.content.length - 1) : passage);
    const calculation = selectReaderCalculationDisclosure(page);
    return buildQaAnswerContextReceipt(visible, { calculation }).context;
  }

  it.each(["unrelated-eq", "unrelated-diff", "unrelated-guard"])("retains complete alternatives when %s is clipped", (root) => {
    const page = conditionalJoinPage();
    expect(page.task_delivery_receipt?.evidence_synthesis?.relational_join).toMatchObject({
      goal_pair_day_delta: 4, joined_bindings: [{ entity: "backup" }],
      conditional_endpoint_alternatives: [
        { bindings: { entity: "relay-a", site: "north" }, premises: [{ observation_id: "premise-north" }],
          proof_dependencies: { observation_ids: ["alias-anchor", "alias-peer"], edge_ids: ["relay-alias"], guard_condition_indices: [2, 3] } },
        { bindings: { entity: "relay-a", site: "south" }, premises: [{ observation_id: "premise-south" }],
          proof_dependencies: { observation_ids: [], edge_ids: [], guard_condition_indices: [2] } }
      ]
    });
    const context = renderClipped(page, [root]);
    expect(alternativeLine(context)).toContain('"site":"north"');
    expect(alternativeLine(context)).toContain('"site":"south"');
    expect(context).not.toContain("proof_dependencies");
    expect(context).not.toContain("relational_join.goal_pair_day_delta=");
    expect(context).not.toContain("relational_join.goal_pair_day_range=");
    expect(context).not.toContain("relational_join.joined_bindings=");
    expect(context).not.toContain("observed_count_bounds.");
  });

  it.each([
    "impossible-edge", "impossible-peer", "other-branch-edge", "hypothetical-alias",
    "other-branch-guard", "duplicate-alias", "spare-alias-path", "spare-peer"
  ])(
    "retains independently supported branches when %s loses bytes", (root) => {
      const line = alternativeLine(renderClipped(conditionalJoinPage(), [root]));
      expect(line).toContain('"site":"north"');
      expect(line).toContain('"site":"south"');
    }
  );

  it.each(["alias-proof", "alias-guard-proof"])("withdraws only the alternative that needs %s", (root) => {
    const context = renderClipped(conditionalJoinPage(), [root, "unrelated-guard"]);
    expect(alternativeLine(context)).toContain('"site":"south"');
    expect(alternativeLine(context)).not.toContain('"site":"north"');
  });

  it("requires each alternative's forced guard and its own coherent endpoints and remainder", () => {
    const page = conditionalJoinPage();
    expect(alternativeLine(renderClipped(page, ["guard-proof"]))).toBeUndefined();
    expect(alternativeLine(renderClipped(page, ["start-plain", "premise-north"]))).toBeUndefined();
    const withoutAliasAnchor = alternativeLine(renderClipped(page, ["alias-anchor"]));
    expect(withoutAliasAnchor).toContain('"site":"south"');
    expect(withoutAliasAnchor).not.toContain('"site":"north"');
    const withoutNorthPremise = alternativeLine(renderClipped(page, ["premise-north"]));
    expect(withoutNorthPremise).toContain('"site":"south"');
    expect(withoutNorthPremise).not.toContain('"site":"north"');
  });

  it("requires both equations and the intermediate observation in a transitive alias", () => {
    const page = conditionalJoinPage({ aliasShape: "chain" });
    expect(page.task_delivery_receipt?.evidence_synthesis?.relational_join?.conditional_endpoint_alternatives?.[0]?.proof_dependencies)
      .toEqual({
        observation_ids: ["alias-anchor", "alias-peer", "spare-peer"],
        edge_ids: ["relay-alias", "relay-alias-interim"],
        guard_condition_indices: [2, 3]
      });
    for (const root of ["alias-proof", "spare-alias-path", "spare-peer"]) {
      const clipped = alternativeLine(renderClipped(page, [root]));
      expect(clipped).toContain('"site":"south"');
      expect(clipped).not.toContain('"site":"north"');
    }
  });

  it("uses the source that establishes arrival in each branch", () => {
    const page = conditionalJoinPage({ branchSpecificArrival: true });
    expect(page.task_delivery_receipt?.evidence_synthesis?.relational_join?.conditional_endpoint_alternatives?.map(
      ({ proof_dependencies }) => proof_dependencies?.guard_condition_indices
    )).toEqual([[2, 3], [4]]);
    const withoutNorthLog = alternativeLine(renderClipped(page, ["guard-proof"]));
    expect(withoutNorthLog).toContain('"site":"south"');
    expect(withoutNorthLog).not.toContain('"site":"north"');
    const withoutSouthLog = alternativeLine(renderClipped(page, ["other-branch-guard"]));
    expect(withoutSouthLog).toContain('"site":"north"');
    expect(withoutSouthLog).not.toContain('"site":"south"');
  });

  it("attributes alias decisions before normalizing projected Unicode bindings", () => {
    const page = conditionalJoinPage({ relayName: "J\u030c Relay" });
    const alternatives = page.task_delivery_receipt?.evidence_synthesis?.relational_join?.conditional_endpoint_alternatives;
    expect(alternatives?.map(({ bindings, proof_dependencies }) => [bindings.entity, proof_dependencies?.edge_ids]))
      .toEqual([["ǰ-relay", ["relay-alias"]], ["ǰ-relay", []]]);
    const clipped = alternativeLine(renderClipped(page, ["alias-proof"]));
    expect(clipped).toContain('"site":"south"');
    expect(clipped).not.toContain('"site":"north"');
  });

  it("requires all recoverable observations, edges and guards for legacy alternatives without provenance", () => {
    const page = conditionalJoinPage();
    const receipt = page.task_delivery_receipt!;
    const synthesis = receipt.evidence_synthesis!;
    const join = synthesis.relational_join!;
    const legacy = SoulRecallPassageResponseSchema.parse({
      ...page, task_delivery_receipt: {
        ...receipt, evidence_synthesis: { ...synthesis, relational_join: {
          ...join, conditional_endpoint_alternatives: join.conditional_endpoint_alternatives!.map(({ proof_dependencies: _proof, ...alternative }) => alternative)
        } }
      }
    });
    expect(alternativeLine(renderClipped(legacy, []))).toBeDefined();
    expect(alternativeLine(renderClipped(legacy, ["unrelated-diff"]))).toBeUndefined();
    expect(alternativeLine(renderClipped(legacy, ["unrelated-guard"]))).toBeUndefined();
    expect(alternativeLine(renderClipped(legacy, ["control-start"]))).toBeUndefined();
  });
});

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
    expect(page.task_delivery_receipt?.recoverable_observation_ids).toContain("orchid");
    expect(page.task_delivery_receipt?.dropped_or_stale_observation_ids).toEqual([]);
    const { passages } = packDeliveredPassagesForReader({ finalRecall: page });
    const calculation = selectReaderCalculationDisclosure(page)!;
    const output = buildQaAnswerContextReceipt(passages.filter((passage) => passage.content.includes(UNKNOWN)), { calculation });
    expect(output.calculationDisclosed).toBe(true);
    expect(output.context).toContain("candidate_components");
    expect(output.context).toContain('unresolved.recoverable_observation_ids=["tentative"]');
    expect(output.context).not.toMatch(/unresolved\.dropped_or_stale_observation_ids=[^\n]*"orchid"/u);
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
