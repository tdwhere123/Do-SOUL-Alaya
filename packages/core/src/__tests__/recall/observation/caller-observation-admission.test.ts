import { describe, expect, it } from "vitest";
import {
  CallerTaskEvidenceRequestSchema, type GroundedObservationInput, type ObservationMeasure, type SourceExposureDescriptor
} from "@do-soul/alaya-protocol";
import { admitGroundedObservations, bindCallerTaskEvidence, reduceTaskEvidence, requireHostSpan } from "../../../index.js";
import type { GuardWorldModel } from "../../../recall/observation/guard-model.js";
import { resolveSpanTurnAttribution } from "../../../recall/observation/span-catalog.js";
import { assembleEvidenceSynthesis } from "../../../recall/observation/task-evidence-synthesis.js";
import { admitObs, catWith, closedCert, contractFor, makeExp } from "./task-selector-fixtures.js";

const contract = { task_revision: "rev-plan", objective: { kind: "enumerate" } };
const measure = (value: number): ObservationMeasure => ({ kind: "extensive", unit: "EUR", value });

describe("caller observation admission", () => {
  it("uses the same complete numeric literals for full and abbreviated records", () => {
    const exp = makeExp("ledger", "Compute spend: 42 EUR. Tax: 5 EUR. Receipt code A24B.");
    const cat = catWith(exp, ["Compute spend", "42 EUR", "5 EUR", "Receipt code A24B"]);
    const mention = requireHostSpan(cat, "42 EUR");
    const base = admitObs(cat, "old", "42 EUR");
    const proposal: GroundedObservationInput = {
      observation_id: "proposal", task_revision: "rev-plan", root_id: exp.root_id, source_version: exp.source_version,
      content_digest: exp.content_digest, mention_span_id: mention.span_id, canonical_key: "42 EUR",
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    };
    const { results } = admitGroundedObservations(cat, [
      { ...proposal, observation_id: "quoted", value_quote: "42", measure: measure(42) },
      { ...proposal, observation_id: "quoted-wrong", value_quote: "42", measure: measure(24) },
      { ...proposal, observation_id: "fragments", value_quote: "2 EUR", measure: measure(2) }
    ], { verify_proposal_operands: true });
    const legacySupport = {
      ...admitObs(cat, "in-support", "Compute spend"), supporting_spans: [mention], measure: measure(42)
    };
    const bound = bindCallerTaskEvidence(CallerTaskEvidenceRequestSchema.parse({
      contract, observations: [
        { ...base, measure: measure(42) },
        { ...base, observation_id: "wrong", measure: measure(24), supporting_spans: [requireHostSpan(cat, "Receipt code A24B")] },
        { ...base, observation_id: "singular", measure: { ...measure(42), basis: "singular_instance" } },
        legacySupport
      ]
    }), { resolvedObservationAdmissions: results });
    expect(bound.observations.map((obs) => [obs.observation_id, obs.measure?.value])).toEqual([
      ["old", 42], ["in-support", 42], ["quoted", 42]
    ]);
    expect(bound.rejected_observation_proposals).toEqual(
      ["wrong", "singular", "quoted-wrong", "fragments"].map((observation_id) => ({ observation_id, reason: "ungrounded_measure_operand" }))
    );
  });

  it("rejects ambiguous observation IDs with dependent edges and supersession while retaining identical rows once", () => {
    const a = catWith(makeExp("alpha", "Alpha cost 42 EUR"), ["Alpha cost 42 EUR"]);
    const b = catWith(makeExp("beta", "Beta cost 19 EUR"), ["Beta cost 19 EUR"]);
    const alpha = admitObs(a, "shared-id", "Alpha cost 42 EUR");
    const beta = admitObs(b, "shared-id", "Beta cost 19 EUR");
    const firstDependent = { ...alpha, observation_id: "first-dependent", supersedes_observation_id: alpha.observation_id };
    const finalDependent = { ...alpha, observation_id: "final-dependent", supersedes_observation_id: firstDependent.observation_id };
    const sibling = { ...beta, observation_id: "sibling" };
    const other = { ...alpha, observation_id: "other" };
    const keep = { edge_id: "keep", left_observation_id: other.observation_id, right_observation_id: sibling.observation_id,
      supporting_spans: [other.mention_span, sibling.mention_span], epistemic_status: "conditional_hypothesis" };
    const bound = bindCallerTaskEvidence(CallerTaskEvidenceRequestSchema.parse({
      contract,
      observations: [alpha, firstDependent, finalDependent, sibling, other, other],
      equality_edges: [keep, keep, { ...keep, edge_id: "dependent", left_observation_id: alpha.observation_id }, { ...keep, edge_id: "ambiguous-edge" }],
      difference_edges: [{ ...keep, edge_id: "ambiguous-edge" }]
    }), { resolvedObservationAdmissions: [
      { status: "admitted", observation: beta },
      { status: "admitted", observation: { ...other, read_target: undefined } }
    ] });
    expect(bound.observations.map((obs) => obs.observation_id)).toEqual(["sibling", "other"]);
    expect(bound.rejected_observation_proposals).toEqual([
      { observation_id: "shared-id", reason: "conflicting_observation_id" },
      { observation_id: "first-dependent", reason: "rejected_observation_dependency" },
      { observation_id: "final-dependent", reason: "rejected_observation_dependency" }
    ]);
    expect(bound.equality_edges).toEqual([keep]);
    expect(bound.difference_edges).toEqual([]);
  });

  it("preserves per-input results and gives one admitted row per ID in a single catalog", () => {
    const exp = makeExp("ledger", "Alpha 42 EUR. Beta 19 EUR.");
    const cat = catWith(exp, ["Alpha 42 EUR", "Beta 19 EUR"]);
    const first = requireHostSpan(cat, "Alpha 42 EUR");
    const second = requireHostSpan(cat, "Beta 19 EUR");
    const obs: GroundedObservationInput = {
      observation_id: "same-span-id", root_id: exp.root_id, source_version: exp.source_version,
      content_digest: exp.content_digest, mention_span_id: first.span_id, bindings: { entity: "alpha" },
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    };
    const sibling = { ...obs, observation_id: "same-row", mention_span_id: second.span_id, bindings: { entity: "beta" } };
    const batch = admitGroundedObservations(cat, [obs, { ...obs, bindings: { entity: "other" } }, sibling, sibling]);
    expect(batch.results).toMatchObject([
      { status: "rejected", reason: "conflicting_observation_id" }, { status: "rejected", reason: "conflicting_observation_id" },
      { status: "admitted" }, { status: "admitted" }
    ]);
    expect(batch.admitted.map((row) => row.observation_id)).toEqual(["same-row"]);
  });

  it("resolves span turn attribution from headers and downgrades unmentioned cross-speaker subject claims", () => {
    const text = [
      "User: Melanie: We could do a family outing next week.",
      "Assistant: That sounds lovely!",
      "User: Caroline: Congrats, Melanie!"
    ].join("\n");
    const exp = makeExp("turn-attr", text);
    const cat = catWith(exp, [
      "We could do a family outing next week.",
      "That sounds lovely!",
      "Congrats, Melanie!"
    ]);
    const melSpan = requireHostSpan(cat, "We could do a family outing next week.");
    const asstSpan = requireHostSpan(cat, "That sounds lovely!");
    const carSpan = requireHostSpan(cat, "Congrats, Melanie!");

    expect(resolveSpanTurnAttribution(exp, melSpan)).toEqual({ speaker: "Melanie", host_role: "user" });
    expect(resolveSpanTurnAttribution(exp, asstSpan)).toEqual({ speaker: "assistant", host_role: "assistant" });
    expect(resolveSpanTurnAttribution(exp, carSpan)).toEqual({ speaker: "Caroline", host_role: "user" });

    const bareText = "Note: summary\nAlice: I went hiking.";
    const bareExp = makeExp("bare-turn", bareText);
    const bareCat = catWith(bareExp, ["I went hiking."]);
    expect(resolveSpanTurnAttribution(bareExp, requireHostSpan(bareCat, "I went hiking."))).toEqual({ speaker: "Alice" });

    const urlText = "User: http://example.com has details";
    const urlExp = makeExp("url-turn", urlText);
    const urlCat = catWith(urlExp, ["http://example.com has details"]);
    expect(resolveSpanTurnAttribution(urlExp, requireHostSpan(urlCat, "http://example.com has details")))
      .toEqual({ speaker: "user", host_role: "user" });

    const admitted = admitGroundedObservations(cat, [
      {
        observation_id: "cross-speaker-false", task_revision: "rev-plan", root_id: exp.root_id,
        source_version: exp.source_version, content_digest: exp.content_digest,
        mention_span_id: melSpan.span_id, bindings: { actor: "Caroline" },
        subject_match: "true", category_match: "true", realization_state: "realized_current",
        temporal_reading: { kind: "undated" }
      },
      {
        observation_id: "cross-speaker-mentioned", task_revision: "rev-plan", root_id: exp.root_id,
        source_version: exp.source_version, content_digest: exp.content_digest,
        mention_span_id: carSpan.span_id, bindings: { actor: "Melanie" },
        subject_match: "true", category_match: "true", realization_state: "realized_current",
        temporal_reading: { kind: "undated" }
      }
    ], { verify_proposal_operands: true });

    const byId = new Map(admitted.admitted.map((obs) => [obs.observation_id, obs]));
    expect(byId.get("cross-speaker-false")?.subject_match).toBe("unknown");
    expect(byId.get("cross-speaker-mentioned")?.subject_match).toBe("true");

    const melObs = byId.get("cross-speaker-mentioned")!;
    const reduced = reduceTaskEvidence({
      contract: contractFor({ kind: "enumerate" }),
      observations: [melObs],
      exposures: [exp],
      scope_certificate: closedCert("dom-turn", "rev-plan", [exp], [melObs])
    });
    expect(reduced.evidence_synthesis.confirmed_components[0]?.speaker).toBe("Caroline");
  });

  it("rejects ungrounded canonical_key/entity proposals under verify_proposal_operands while admitting lexically grounded identifiers", () => {
    const drExp = makeExp("dr-patel", "User: I see Dr. Patel, it's every two weeks.");
    const drCat = catWith(drExp, ["User: I see Dr. Patel, it's every two weeks."]);
    const drSpan = requireHostSpan(drCat, "User: I see Dr. Patel, it's every two weeks.");
    const gradExp = makeExp("emma-grad", "User: I attended Emma's preschool graduation.");
    const gradCat = catWith(gradExp, ["User: I attended Emma's preschool graduation."]);
    const gradSpan = requireHostSpan(gradCat, "User: I attended Emma's preschool graduation.");

    const drRes = admitGroundedObservations(drCat, [{
      observation_id: "hallucinated-doctor", task_revision: "rev-plan", root_id: drExp.root_id,
      source_version: drExp.source_version, content_digest: drExp.content_digest,
      mention_span_id: drSpan.span_id, canonical_key: "dr-johnson", bindings: { entity: "dr.-johnson" },
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "undated" }
    }], { verify_proposal_operands: true });
    expect(drRes.results[0]).toMatchObject({ status: "rejected", reason: "quote_mismatch" });

    const gradRes = admitGroundedObservations(gradCat, [{
      observation_id: "grounded-grad", task_revision: "rev-plan", root_id: gradExp.root_id,
      source_version: gradExp.source_version, content_digest: gradExp.content_digest,
      mention_span_id: gradSpan.span_id, canonical_key: "emma-graduation-ceremony",
      bindings: { entity: "emma-graduation-ceremony" },
      subject_match: "true", category_match: "true", realization_state: "realized_historical",
      temporal_reading: { kind: "undated" }
    }], { verify_proposal_operands: true });
    expect(gradRes.results[0]?.status).toBe("admitted");
  });

  it("attributes speakers and slices verified quotes when exposure omits workspace_id", () => {
    const guardModel: GuardWorldModel = { mode: "exact_under_guard_model", variables: [], worlds: [new Map()] };
    const runWithOmittedExposureWorkspace = (rootId: string, text: string, phrase: string) => {
      const exp = makeExp(rootId, text, undefined, undefined, "ws-prod");
      const cat = catWith(exp, [phrase]);
      const rawObs = admitObs(cat, `obs-${rootId}`, phrase);
      const obs = { ...rawObs, mention_span: { ...rawObs.mention_span, text: "unverified-fallback" } };
      const exposure = { ...exp, workspace_id: undefined } as unknown as SourceExposureDescriptor;
      return assembleEvidenceSynthesis({
        contract: contractFor({ kind: "enumerate" }),
        observations: [obs],
        eqEdges: [],
        diffEdges: [],
        exposures: [exposure],
        guardModel,
        feasibleGuardModel: guardModel,
        constraints: [],
        semanticStatus: "certified_complete",
        scopeStatus: "exhausted_under_contract"
      }).evidence_synthesis;
    };

    const melSynth = runWithOmittedExposureWorkspace(
      "mel-yoga",
      "User: Melanie: I started taking yoga on Wednesdays.\n",
      "taking yoga on Wednesdays"
    );
    expect(melSynth.confirmed_components[0]?.speaker).toBe("Melanie");
    expect(melSynth.confirmed_components[0]?.representative_quote).toBe("taking yoga on Wednesdays");

    const userSynth = runWithOmittedExposureWorkspace(
      "user-zumba",
      "User: I attend Zumba on Tuesdays.\n",
      "attend Zumba on Tuesdays"
    );
    expect(userSynth.confirmed_components[0]?.speaker).toBe("user");
    expect(userSynth.confirmed_components[0]?.representative_quote).toBe("attend Zumba on Tuesdays");
  });
});
