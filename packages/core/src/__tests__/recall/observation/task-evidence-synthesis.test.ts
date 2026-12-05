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
  const unwitnessed = { ...proposals[0]!, observation_id: "weekday-1", canonical_key: "1", bindings: { weekday: "1" } };
  const admission = admitGroundedObservations(catalog, [...proposals, unwitnessed], {
    verify_proposal_operands: true, identity_sort: identitySort, temporal_requirement_kind: "any", target_subject: "user"
  });
  expect(admission.admitted).toHaveLength(4);
  expect(admission.results.at(-1)).toMatchObject({ status: "rejected", reason: "quote_mismatch" });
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

it.each([
  [String.raw`@jessica\_poole\_jewellery`, "@jessica_poole_jewellery", undefined],
  ["61.0%", "61 percent", { kind: "intensive", value: 61, unit: "%" }]
] as const)("keeps equally dated equivalent state spellings out of latest tie residuals", (left, right, measure) => {
  const contract = baseContract({ objective: { kind: "latest" } });
  const observations = [left, right].map((value, i) => {
    const text = `Current value is ${value}.`;
    const exposure = makeExposure({ root_id: `same-state-${i}`, text, recorded_at: reportedAt });
    const admitted = mustAdmit(catalogWithSubs(exposure, []), `state-${i}`, text, { state_value: value, canonical_key: "status" });
    return measure === undefined ? admitted : { ...admitted, measure };
  });
  const result = reduceTaskEvidence({ contract, observations });
  expect(result.qualification_residual.latest_tie_observation_ids).toEqual([]);
  expect(result.evidence_synthesis.intensive_state_resolutions).toMatchObject([{
    status: "unique_observed", value: right,
    maximal_alternatives: [{ value: left, qualification: "true" }, { value: right, qualification: "true" }]
  }]);
});

it("retains a latest tie between distinct unmeasured numeric codes", () => {
  const contract = baseContract({ objective: { kind: "latest" } });
  const observations = ["0012", "12"].map((value, i) => {
    const id = `locker-${i}`, text = `My locker code is ${value}.`;
    const exposure = makeExposure({ root_id: id, text, recorded_at: reportedAt });
    return mustAdmit(catalogWithSubs(exposure, []), id, text, { state_value: value });
  });
  const result = reduceTaskEvidence({ contract, observations });
  expect(result.qualification_residual.latest_tie_observation_ids).toEqual(["locker-0", "locker-1"]);
  expect(result.evidence_synthesis.intensive_state_resolutions).toMatchObject([{
    status: "ambiguous",
    maximal_alternatives: [{ value: "0012" }, { value: "12" }]
  }]);
});

it("certifies a common handle across guard worlds and keeps a source spelling for display", () => {
  const escaped = String.raw`@jessica\_poole\_jewellery`;
  const spellings = [escaped, "@jessica_poole_jewellery"];
  const exposures = spellings.map((value, i) => makeExposure({
    root_id: `handle-${i}`, text: `My handle is ${value}.`, recorded_at: reportedAt
  }));
  const guard = { op: "var", var_id: "first_report" } as const;
  const observations = exposures.map((exposure, i) => mustAdmit(catalogWithSubs(exposure, []), exposure.root_id, exposure.text, {
    state_value: spellings[i]!,
    category_match: { kind: "guarded", guard: i === 0 ? guard : { op: "not", arg: guard } }
  }));
  const contract = baseContract({ objective: { kind: "latest" } });
  const scope_certificate = makeClosedCert("dom-1", "rev-1", exposures, observations,
    { checked_through_iso: reportedAt, task_revision: "rev-1" });
  const result = reduceTaskEvidence({ contract, observations, exposures, scope_certificate });
  expect(result.semantic_status).toBe("certified_complete");
  expect(spellings).toContain(result.task_answer_bounds.singleton_answer);
  expect(result.qualification_residual.latest_tie_observation_ids).toEqual([]);
});

it("keeps unnamed intensive measures isolated on enumeration", () => {
  const contract = baseContract({ objective: { kind: "enumerate" } });
  const readings = [["humidity", "40%", 40, "%"], ["temperature", "18 °C", 18, "°C"]] as const;
  const observations = readings.map(([id, text, value, unit], i) => {
    const exposure = makeExposure({ root_id: id, text, recorded_at: `2023-06-${16 + i}T10:00:00Z` });
    const { canonical_key: _unused, ...unnamed } = mustAdmit(catalogWithSubs(exposure, []), id, text);
    return { ...unnamed, measure: { kind: "intensive" as const, value, unit },
      ...(i === 1 ? { supersedes_observation_id: readings[0][0] } : {}) };
  });
  const { evidence_synthesis } = reduceTaskEvidence({ contract, observations });
  expect(evidence_synthesis.latest_active_component).toBeNull();
  expect(evidence_synthesis.intensive_state_resolutions).toMatchObject([
    { state_key: "unkeyed#humidity", value: "40", unit: "%" },
    { state_key: "unkeyed#temperature", value: "18", unit: "°C" }
  ]);
  expect(evidence_synthesis.confirmed_components).toMatchObject([{ superseded: false }, { superseded: false }]);
});

it("computes the chronology span from dated enumeration events independently of state", () => {
  const contract = baseContract({ objective: { kind: "enumerate" } });
  const observations = ["A visit to the lake", "A visit to the museum"].map((text, i) => {
    const id = `visit-${i}`;
    const exposure = makeExposure({ root_id: id, text, recorded_at: `2023-06-${16 + i * 3}T10:00:00Z` });
    return mustAdmit(catalogWithSubs(exposure, []), id, text);
  });
  const { evidence_synthesis } = reduceTaskEvidence({ contract, observations });
  expect(evidence_synthesis).toMatchObject({
    latest_active_component: null, ordered_state_revisions: [], span_days_earliest_to_latest: 3,
    chronological_timeline: [{ canonical_key: "A visit to the lake" }, { canonical_key: "A visit to the museum" }]
  });
});
