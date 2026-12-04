import { expect, it } from "vitest";
import { admitGroundedObservations, reduceTaskEvidence, requireHostSpan } from "../../../index.js";
import { baseContract, catalogWithSubs, makeClosedCert, makeExposure, mustAdmit } from "./task-evidence-fixtures.js";

it("counts all distinct weekday operands without treating recurrence as event time", () => {
  const first = "I swim Tuesdays and Thursdays and train on Saturdays.";
  const second = "I take a class on Wednesdays.";
  const exposure = makeExposure({
    root_id: "schedule", text: `${first}\n${second}`, recorded_at: "2023-06-16T10:00:00Z",
    turn_attribution: { speaker: "user" }
  });
  const catalog = catalogWithSubs(exposure, [first, second]);
  const identitySort = { kind: "recurrence_slot", projection: "weekday" } as const;
  const proposals = [["2", first], ["3", second], ["4", first], ["6", first]].map(([weekday, text]) => ({
    observation_id: `weekday-${weekday}`, task_revision: "rev-1",
    root_id: exposure.root_id, source_version: exposure.source_version, content_digest: exposure.content_digest,
    mention_span_id: requireHostSpan(catalog, text!).span_id,
    canonical_key: weekday!, bindings: { weekday: weekday! }, subject_match: "true" as const,
    category_match: "true" as const, realization_state: "realized_current" as const,
    temporal_reading: { kind: "undated" as const }
  }));
  const admission = admitGroundedObservations(catalog, proposals, {
    verify_proposal_operands: true, identity_sort: identitySort, temporal_requirement_kind: "any", target_subject: "user"
  });
  expect(admission.admitted).toHaveLength(4);
  expect(admission.admitted.every((obs) => obs.temporal_reading.kind === "undated")).toBe(true);
  const reduction = reduceTaskEvidence({
    contract: baseContract({
      identity_sort: identitySort, target_subject: "user", declared_scope: { domain_id: "dom-1", scope_kind: "open_corpus" }
    }),
    observations: admission.admitted, exposures: [exposure]
  });
  expect(reduction.observed_count_bounds).toMatchObject({ min: 4, max: 4 });
  expect(reduction.evidence_synthesis).toMatchObject({
    target_subject: "user", qualification_basis: "conditional_on_extraction",
    identity_quotient: { observed_count_range: [4, 4] }
  });
  expect(reduction.evidence_synthesis.identity_quotient?.witnessed.map(({ key }) => key).sort()).toEqual(["2", "3", "4", "6"]);
  for (const component of reduction.evidence_synthesis.confirmed_components) {
    expect(component).toMatchObject({ resolved_interval: null, recorded_at: exposure.recorded_at, speaker: "user" });
  }
});

it("keeps open-scope realization conditional and preserves the existing closed proof", () => {
  const text = "Pottery sounds like an enjoyable way to spend the afternoon.";
  const exposure = makeExposure({ root_id: "suggestion", text, turn_attribution: { speaker: "Riley" } });
  const catalog = catalogWithSubs(exposure, []);
  const result = admitGroundedObservations(catalog, [{
    observation_id: "suggestion", task_revision: "rev-1",
    root_id: exposure.root_id, source_version: exposure.source_version, content_digest: exposure.content_digest,
    mention_span_id: requireHostSpan(catalog, text).span_id,
    canonical_key: "pottery", subject_match: "true", category_match: "true", realization_state: "realized_current",
    temporal_reading: { kind: "undated" }
  }], { verify_proposal_operands: true, target_subject: "Riley" });
  const contract = baseContract({ target_subject: "Riley" });
  const evidence = { observations: result.admitted, exposures: [exposure] };
  const opened = reduceTaskEvidence({ ...evidence, contract });
  expect(opened.evidence_synthesis).toMatchObject({
    target_subject: "Riley", qualification_basis: "conditional_on_extraction",
    confirmed_components: [{ speaker: "Riley", representative_quote: text }]
  });

  const factualText = "I finished a pottery class this afternoon.";
  const factualExposure = makeExposure({ root_id: "class", text: factualText, turn_attribution: { speaker: "Riley" } });
  const observations = [mustAdmit(catalogWithSubs(factualExposure, []), "class", factualText)];
  const closed = reduceTaskEvidence({
    contract, observations, exposures: [factualExposure],
    scope_certificate: makeClosedCert("dom-1", "rev-1", [factualExposure], observations)
  });
  expect(closed).toMatchObject({ semantic_status: "certified_complete", task_answer_bounds: { min: 1, max: 1 } });
  expect(closed.certificate_assumptions).toContain("conditional_on_extraction:true");
});

const reportedAt = "2023-06-16T10:00:00Z";
const stateText = "My current status is active.";
const stateExposure = makeExposure({ root_id: "status", text: stateText, recorded_at: reportedAt });
const activeState = mustAdmit(catalogWithSubs(stateExposure, []), "status", stateText, { state_value: "active" });

it.each(["open_qa", "enumerate", "exact_count"] as const)(
  "retains a confirmed mention without inventing a state dimension for %s",
  (kind) => {
    const { evidence_synthesis } = reduceTaskEvidence({
      contract: baseContract({ objective: { kind } }), observations: [activeState], exposures: [stateExposure]
    });
    expect(evidence_synthesis).toMatchObject({
      confirmed_component_count: 1, ordered_state_revisions: [], intensive_state_resolutions: [], latest_active_component: null
    });
  }
);

it("still reduces named states and intensive measures for non-latest objectives", () => {
  const contract = baseContract({ objective: { kind: "open_qa" } });
  const named = reduceTaskEvidence({
    contract, observations: [{ ...activeState, bindings: { state_key: "status" } }]
  });
  expect(named.evidence_synthesis.intensive_state_resolutions).toMatchObject([{ state_key: "status", value: "active" }]);
  const text = "The humidity was 40%.";
  const exposure = makeExposure({ root_id: "humidity", text, recorded_at: reportedAt });
  const humidity = mustAdmit(catalogWithSubs(exposure, []), "humidity", text, { canonical_key: "humidity" });
  const intensive = reduceTaskEvidence({
    contract, observations: [{ ...humidity, measure: { kind: "intensive", value: 40, unit: "%" } }]
  });
  expect(intensive.evidence_synthesis.intensive_state_resolutions).toMatchObject([{ state_key: "humidity", numeric_value: 40, unit: "%" }]);
});

it("publishes qualified legacy revisions and preserves unknown alternatives and latest residuals", () => {
  const contract = baseContract({ objective: { kind: "latest" }, declared_scope: { domain_id: "dom-1", scope_kind: "open_corpus" } });
  const confirmed = reduceTaskEvidence({ contract, observations: [activeState] }).evidence_synthesis;
  expect(confirmed).toMatchObject({
    latest_active_component: { qualification: "true", state_values: ["active"] },
    ordered_state_revisions: [{ state_key: "default_state", qualification: "true" }],
    intensive_state_resolutions: [{ state_key: "default_state", status: "unique_observed", value: "active" }]
  });

  const unknownState = { ...activeState, category_match: "unknown" as const };
  const unknown = reduceTaskEvidence({ contract, observations: [unknownState] });
  expect(unknown.qualification_residual.unknown_category_ids).toEqual(["status"]);
  expect(unknown.evidence_synthesis).toMatchObject({
    confirmed_component_count: 0, latest_active_component: null,
    ordered_state_revisions: [{ qualification: "unknown" }],
    intensive_state_resolutions: [{ status: "ambiguous", maximal_alternatives: [{ observation_id: "status", qualification: "unknown" }] }]
  });

  const unknownRevision = { ...unknownState, observation_id: "revision", state_value: "inactive" };
  const mixed = reduceTaskEvidence({ contract, observations: [activeState, unknownRevision] });
  expect(mixed.qualification_residual.latest_tie_observation_ids).toEqual(["revision", "status"]);
  expect(mixed.evidence_synthesis).toMatchObject({
    latest_active_component: null,
    ordered_state_revisions: expect.arrayContaining([
      expect.objectContaining({ observation_id: "status", qualification: "true", superseded: false }),
      expect.objectContaining({ observation_id: "revision", qualification: "unknown" })
    ]),
    intensive_state_resolutions: [{ status: "ambiguous" }]
  });
});
