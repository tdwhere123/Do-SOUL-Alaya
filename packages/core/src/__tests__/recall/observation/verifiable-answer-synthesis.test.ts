import { describe, expect, it } from "vitest";
import { TaskEvidenceReductionSchema, type TaskContract } from "@do-soul/alaya-protocol";
import {
  admitGroundedObservation,
  admitGroundedObservations,
  computeUtcCalendarDayDiff,
  formatVerifiableEvidencePromptBlock,
  reduceTaskEvidence,
  requireHostSpan,
  synthesizeVerifiableAnswerSupport,
  synthesizeVerifiableEvidenceSummary
} from "../../../index.js";
import { admitObs, catWith, contractFor, makeExp } from "./task-selector-fixtures.js";

const checkedOnly = { checked_calculations_only: true } as const;

describe("verifiable answer synthesis", () => {
  it("computes exact cardinal component sums (17 + 5 + 1 = 23) and UTC calendar day diffs", () => {
    const exp1 = { ...makeExp("r-w1", "Measured 17 units in January.", "del-1", "R01"), recorded_at: "2023-01-16T10:00:00Z" };
    const exp2 = { ...makeExp("r-w2", "Measured 5 units in February.", "del-2", "R02"), recorded_at: "2023-02-10T10:00:00Z" };
    const exp3 = { ...makeExp("r-w3", "Measured 1 unit.", "del-3", "R03"), recorded_at: "2023-02-12T10:00:00Z" };
    const c1 = catWith(exp1, ["17 units", "in January"]);
    const c2 = catWith(exp2, ["5 units", "in February"]);
    const c3 = catWith(exp3, ["1 unit"]);

    const b1 = admitGroundedObservations(c1, [{
      observation_id: "o1", task_revision: "rev-plan", root_id: exp1.root_id, source_version: "v1", content_digest: exp1.content_digest,
      mention_span_id: requireHostSpan(c1, "17 units").span_id, canonical_key: "batch-alpha", state_value: "17 units",
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "interval", start_iso: "2023-01-15T00:00:00Z", end_iso: "2023-01-15T23:59:59Z", time_span_id: requireHostSpan(c1, "in January").span_id }
    }]);
    const b2 = admitGroundedObservations(c2, [{
      observation_id: "o2", task_revision: "rev-plan", root_id: exp2.root_id, source_version: "v1", content_digest: exp2.content_digest,
      mention_span_id: requireHostSpan(c2, "5 units").span_id, canonical_key: "batch-beta", state_value: "5 units",
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "interval", start_iso: "2023-02-10T00:00:00Z", end_iso: "2023-02-10T23:59:59Z", time_span_id: requireHostSpan(c2, "in February").span_id }
    }]);
    const b3 = admitGroundedObservations(c3, [{
      observation_id: "o3", task_revision: "rev-plan", root_id: exp3.root_id, source_version: "v1", content_digest: exp3.content_digest,
      mention_span_id: requireHostSpan(c3, "1 unit").span_id, canonical_key: "item-gamma", state_value: "1 unit",
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    }]);
    const obs = [...b1.admitted, ...b2.admitted, ...b3.admitted];
    const contract = contractFor({ kind: "exact_count" });
    const reduction = reduceTaskEvidence({ contract, observations: obs, exposures: [exp1, exp2, exp3] });
    const synth = synthesizeVerifiableEvidenceSummary({ contract, reduction, observations: [] });

    expect(synth).toEqual(reduction.evidence_synthesis);
    expect(synthesizeVerifiableAnswerSupport(reduction)).toBe(reduction.evidence_synthesis);
    expect(TaskEvidenceReductionSchema.safeParse(reduction).success).toBe(true);
    expect(() => synthesizeVerifiableEvidenceSummary({ contract: { ...contract, task_revision: "other" }, reduction, observations: obs }))
      .toThrow("reduction.task_revision");
    const delivered = reduceTaskEvidence({ contract, observations: obs, delivered_intervals: [exp1] });
    expect(synthesizeVerifiableEvidenceSummary({ contract, reduction: delivered, observations: obs }).confirmed_component_count).toBe(1);

    expect(synth.confirmed_component_count).toBe(3);
    expect(synth.numeric_component_sum).toBe(23);
    expect(synth.consecutive_date_deltas[0]?.exact_days).toBe(26);
    expect(synth.span_days_earliest_to_latest).toBe(28);
    expect(computeUtcCalendarDayDiff("2023-05-01T23:50:00Z", "2023-05-02T00:10:00Z")).toBe(1);

    const rendered = formatVerifiableEvidencePromptBlock(synth, reduction);
    expect(rendered).toContain("deterministic_numeric_sum=23");
    expect(rendered).toContain("verbatim_time_phrase=\"in January\"");
    const checked = formatVerifiableEvidencePromptBlock(synth, reduction, checkedOnly);
    expect(checked).toContain("deterministic_numeric_sum=23");
    expect(checked).toContain('- [VERIFIED_ANCHOR] resolved_time=2023-01-15..2023-01-15 verbatim_time_phrase="in January" utterance_date=2023-01-16');
    expect(checked).not.toContain("deterministic_date_intervals=");
    expect(checked).not.toContain("quote=\"1 unit\"");
  });

  it("selects latest non-superseded state revision and isolates disqualified other-speaker mentions for wrong-subject abstention", () => {
    const expOld = { ...makeExp("r-old", "State changed to $350,000.", "del-o", "R01"), recorded_at: "2023-03-01T10:00:00Z" };
    const expNew = { ...makeExp("r-new", "State changed to $400,000.", "del-n", "R02"), recorded_at: "2023-04-12T10:00:00Z" };
    const cOld = catWith(expOld, ["$350,000"]);
    const cNew = catWith(expNew, ["$400,000"]);
    const oOld = admitGroundedObservation(cOld, {
      observation_id: "m-old", task_revision: "rev-plan", root_id: expOld.root_id, source_version: "v1", content_digest: expOld.content_digest,
      mention_span_id: requireHostSpan(cOld, "$350,000").span_id, canonical_key: "state_x", state_value: "$350,000",
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    const oNew = admitGroundedObservation(cNew, {
      observation_id: "m-new", task_revision: "rev-plan", root_id: expNew.root_id, source_version: "v1", content_digest: expNew.content_digest,
      mention_span_id: requireHostSpan(cNew, "$400,000").span_id, canonical_key: "state_x", state_value: "$400,000",
      supersedes_observation_id: "m-old",
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (oOld.status !== "admitted" || oNew.status !== "admitted") throw new Error("admit failed");
    const latestContract: TaskContract = { ...contractFor({ kind: "latest" }), subject_requirement: "attributed_match" };
    const obsList = [oOld.observation, oNew.observation];
    const red = reduceTaskEvidence({ contract: latestContract, observations: obsList, exposures: [expOld, expNew] });
    const synth = synthesizeVerifiableEvidenceSummary({ contract: latestContract, reduction: red, observations: obsList, exposures: [expOld, expNew] });
    expect(synth.latest_active_component?.state_values).toEqual(["$400,000"]);
    const checked = formatVerifiableEvidencePromptBlock(synth, red, checkedOnly);
    expect(checked).toContain('resolved_state state_key="state_x" value="$400,000"');
    expect(checked).toContain("superseded_count=1");
    expect(checked).not.toContain("state_revision=");

    // The mention is attributed to a different actor.
    const expActorB = {
      ...makeExp("r-actor-b", "actor_b: Recorded item_alpha.", "del-g", "R03"),
      turn_attribution: { speaker: "actor_b", host_role: "user" as const }
    };
    const cActorB = catWith(expActorB, ["Recorded item_alpha"]);
    const oActorB = admitGroundedObservation(cActorB, {
      observation_id: "actor-b-item", task_revision: "rev-plan", root_id: expActorB.root_id, source_version: "v1", content_digest: expActorB.content_digest,
      mention_span_id: requireHostSpan(cActorB, "Recorded item_alpha").span_id, canonical_key: "item_alpha",
      subject_match: "false", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (oActorB.status !== "admitted") throw new Error("admit failed");
    const subjectMismatchContract: TaskContract = { ...contractFor({ kind: "open_qa" }), subject_requirement: "attributed_match" };
    const subjectMismatchRed = reduceTaskEvidence({ contract: subjectMismatchContract, observations: [oActorB.observation], exposures: [expActorB] });
    const subjectMismatchSynth = synthesizeVerifiableEvidenceSummary({ contract: subjectMismatchContract, reduction: subjectMismatchRed, observations: [oActorB.observation], exposures: [expActorB] });
    expect(subjectMismatchSynth.has_any_non_disqualified_evidence).toBe(false);
    expect(subjectMismatchSynth.abstention_guard).toBe("abstain_only_disqualified_mentions");
    expect(subjectMismatchSynth.disqualified_mentions[0]?.reason).toBe("subject_mismatch");
  });

  it("joins witnessed aliases once without treating excluded aliases as join values", () => {
    const contract: TaskContract = {
      ...contractFor({ kind: "open_qa" }), premise_goals: [
        { goal_id: "left", required_bindings: { actor: "actor_a" }, join_vars: ["item"] },
        { goal_id: "right", required_bindings: { actor: "actor_b" }, join_vars: ["item"] }
      ]
    };
    const leftExposure = makeExp("left", "A recorded a collection.");
    const rightExposure = makeExp("right", "B cataloged a set.");
    const exposures = [leftExposure, rightExposure];
    const left = {
      ...admitObs(catWith(leftExposure, ["collection"]), "left", "collection", "true", [" AＡ　entry ", "second alias"]),
      effective_at_iso: "2024-01-01T00:00:00Z", bindings: { actor: "actor_a", item: "cataloged collection" }
    };
    const right = {
      ...admitObs(catWith(rightExposure, ["set"]), "right", "set", "true", ["aa_entry", "second-alias"]),
      effective_at_iso: "2024-01-15T00:00:00Z", bindings: { actor: "actor_b", item: "bound set" }
    };
    for (const observations of [[left, right], [right, left]]) {
      const reduction = reduceTaskEvidence({ contract, observations, exposures });
      expect(reduction.evidence_synthesis.relational_join).toMatchObject({
        joined_bindings: [{ item: "bound-set" }], partial_bindings: [], goal_pair_day_delta: null
      });
      expect(reduction.operand_gaps.map(({ kind }) => kind)).not.toContain("missing_join_counterpart");
      const checked = formatVerifiableEvidencePromptBlock(reduction.evidence_synthesis, reduction, checkedOnly);
      expect(checked).toContain('joined_bindings=[{"item":"bound-set"}]');
      expect(checked).not.toContain("partial_bindings=");
    }

    const excluded = reduceTaskEvidence({ contract, exposures, observations: [
      { ...left, compatibility_keys: ["ACTOR_A", "item", "unknown"] },
      { ...right, compatibility_keys: ["ITEM", "UNKNOWN"], bindings: { ...right.bindings, item: "actor-a" } }
    ] });
    expect(excluded.evidence_synthesis.relational_join?.joined_bindings).toEqual([]);
    expect(excluded.evidence_synthesis.relational_join?.partial_bindings).toHaveLength(2);
    expect(excluded.operand_gaps.filter(({ kind }) => kind === "missing_join_counterpart")).toHaveLength(2);
  });

  it("uses explicit endpoint order to report a difference and suppress duration sums", () => {
    const goals = [{ goal_id: "end", endpoint_order: 1 }, { goal_id: "start", endpoint_order: 0 }] as const;
    const contract: TaskContract = { ...contractFor({ kind: "open_qa" }), premise_goals: goals };
    const events = [
      { goal: "start", value: 6, date: "2024-02-05T00:00:00Z" },
      { goal: "end", value: 7, date: "2024-02-19T00:00:00Z" }
    ];
    const exposures = events.map(({ goal, value }) => makeExp(goal, `Reported ${value} weeks.`));
    const observations = events.map(({ goal, value, date }, index) => {
      const excerpt = `${value} weeks`, exposure = exposures[index]!;
      return {
        ...admitObs(catWith(exposure, [excerpt]), goal, excerpt), goal_ids: [goal],
        effective_at_iso: date, measure: { kind: "extensive" as const, value, unit: "weeks" }
      };
    });
    const reduction = reduceTaskEvidence({ contract, observations, exposures });
    const synthesis = reduction.evidence_synthesis;
    expect(synthesis.relational_join?.goal_pair_day_delta).toBe(14);
    expect(synthesis.extensive_sums).toEqual([]);
    expect(synthesis.numeric_component_terms).toEqual([]);
    expect(synthesis.numeric_component_sum).toBeNull();
    expect(formatVerifiableEvidencePromptBlock(synthesis, reduction)).toContain("goal_pair_day_delta=14 goal_pair_weeks=2");
    const checked = formatVerifiableEvidencePromptBlock(synthesis, reduction, checkedOnly);
    expect(checked).toContain("goal_pair_day_delta=14 goal_pair_weeks=2");
    expect(checked).not.toContain("deterministic_date_intervals=");

    const incompletePair = { ...contract, premise_goals: [goals[0], { goal_id: "start" }] };
    const controlReduction = reduceTaskEvidence({ contract: incompletePair, observations, exposures });
    const control = controlReduction.evidence_synthesis;
    expect(control.relational_join?.goal_pair_day_delta).toBeNull();
    expect(control.extensive_sums).toMatchObject([{ total: 13 }]);
    expect(control.numeric_component_sum).toBe(13);
    const checkedControl = formatVerifiableEvidencePromptBlock(control, controlReduction, checkedOnly);
    expect(checkedControl).toContain('extensive_sum=13 unit="weeks"');
    expect(checkedControl).toContain("deterministic_numeric_sum=13");

    const count = reduceTaskEvidence({
      contract: { ...contract, objective: { kind: "exact_count" } }, observations, exposures
    }).evidence_synthesis;
    expect(count.numeric_component_sum).toBe(13);
  });

  it.each(["explicit", "fallback"] as const)("requires distinct endpoint witnesses for %s selection", (selection) => {
    const contract: TaskContract = {
      ...contractFor({ kind: "open_qa" }),
      premise_goals: selection === "explicit"
        ? [{ goal_id: "start", endpoint_order: 0 }, { goal_id: "end", endpoint_order: 1 }]
        : [{ goal_id: "start" }, { goal_id: "end" }]
    };
    const exposure = makeExp("events", "Started the session. Closed the session.");
    const catalog = catWith(exposure, ["Started the session.", "Closed the session."]);
    const effective_at_iso = "2024-02-05T00:00:00Z";
    const start = { ...admitObs(catalog, "start", "Started the session."), goal_ids: ["start"], effective_at_iso };
    const end = { ...admitObs(catalog, "end", "Closed the session."), goal_ids: ["end"], effective_at_iso };
    const join = (observations: readonly (typeof start)[]) =>
      reduceTaskEvidence({ contract, observations, exposures: [exposure] }).evidence_synthesis.relational_join;
    for (const observations of [
      [{ ...start, goal_ids: ["start", "end"] }],
      [start, { ...start, observation_id: "duplicate", goal_ids: ["end"] }]
    ]) {
      expect(join(observations)).toMatchObject({
        goal_satisfaction: [{ status: "witnessed" }, { status: "witnessed" }],
        goal_pair_day_delta: null, goal_pair_day_range: null
      });
    }
    expect(join([start, end])).toMatchObject({ goal_pair_day_delta: 0, goal_pair_day_range: [0, 0] });
  });

  it("leaves plain undated mentions and subject mismatches out of the checked block", () => {
    const exposure = makeExp("entries", "Filed a ledger. Filed a register. Filed a roster.");
    const catalog = catWith(exposure, ["ledger", "register", "roster"]);
    const observations = [
      admitObs(catalog, "ledger", "ledger"),
      admitObs(catalog, "register", "register", "unknown"),
      admitObs(catalog, "roster", "roster", "false")
    ];
    const reduction = reduceTaskEvidence({ contract: contractFor({ kind: "open_qa" }), observations, exposures: [exposure] });
    const synthesis = reduction.evidence_synthesis;
    expect(synthesis).toMatchObject({
      confirmed_component_count: 1, candidate_unknown_component_count: 1, disqualified_mentions: [{ reason: "subject_mismatch" }]
    });
    expect(formatVerifiableEvidencePromptBlock(synthesis, reduction, checkedOnly)).toBe("");
  });

  it("keeps multi-term sums and repeated states while omitting isolated calculations", () => {
    const contract = { ...contractFor({ kind: "latest" }), query_tokens: ["record"] };
    const observations = [
      ...["pending", "ready", "idle"].map((value, index) => {
        const exposure = makeExp(value, `Status ${value}.`);
        return {
          ...admitObs(catWith(exposure, []), value, exposure.text),
          state_value: value, bindings: { state_key: index < 2 ? "primary" : "secondary" },
          effective_at_iso: `2032-02-0${index + 1}T00:00:00Z`
        };
      }),
      ...[2, 4, 1].map((value) => {
        const unit = value === 1 ? "box" : "items";
        const exposure = makeExp(`measure-${value}`, `Recorded ${value} ${unit}.`);
        return {
          ...admitObs(catWith(exposure, []), exposure.root_id, exposure.text),
          measure: { kind: "extensive" as const, value, unit }
        };
      })
    ];
    const reduction = reduceTaskEvidence({ contract, observations });
    const synthesis = reduction.evidence_synthesis;
    const full = formatVerifiableEvidencePromptBlock(synthesis, reduction);
    expect(full).toContain('extensive_sum=1 unit="box"');
    expect(full).toContain('resolved_state state_key="secondary" value="idle"');
    const checked = formatVerifiableEvidencePromptBlock(synthesis, reduction, checkedOnly);
    expect(checked).toContain('extensive_sum=6 unit="items"');
    expect(checked).toContain('resolved_state state_key="primary" value="ready"');
    expect(checked).toContain("superseded_count=0");
    expect(checked).not.toContain("extensive_sum=1");
    expect(checked).not.toContain('resolved_state state_key="secondary"');
  });

  it("keeps explicit state revisions ahead of a later topic echo in the same dimension", () => {
    const contract: TaskContract = {
      ...contractFor({ kind: "latest" }),
      premise_goals: [{ goal_id: "setting", predicate: "setting", focus_tokens: ["setting"] }]
    };
    const observations = ["12", "about 14", "setting"].map((value, index) => {
      const exposure = makeExp(`setting-${index}`, `Reported ${value}.`);
      return {
        ...admitObs(catWith(exposure, []), exposure.root_id, exposure.text),
        state_value: value, bindings: { state_key: "setting" }, goal_ids: ["setting"],
        effective_at_iso: `2032-02-04T0${index}:00:00Z`,
        ...(index === 0 ? { measure: { kind: "intensive" as const, value: 12, unit: "units", state_key: "setting" } } : {})
      };
    });
    const { evidence_synthesis: synthesis } = reduceTaskEvidence({ contract, observations });
    expect(synthesis.intensive_state_resolutions[0]).toMatchObject({ value: "about 14", status: "unique_observed" });
    expect(synthesis.ordered_state_revisions.map(({ observation_id }) => observation_id)).not.toContain("setting-2");
  });

  it.each(["scope_conflict", "missing_scope"] as const)("keeps the checked scope notice for %s", (reason) => {
    const contract: TaskContract = {
      ...contractFor({ kind: "open_qa" }),
      premise_goals: [{ goal_id: "local", required_bindings: { domain_scope: "local" } }]
    };
    const exposure = makeExp("ledger", "Filed a ledger.");
    const observation = {
      ...admitObs(catWith(exposure, ["ledger"]), "ledger", "ledger"), goal_ids: ["local"],
      ...(reason === "scope_conflict" ? { bindings: { domain_scope: "remote" } } : {})
    };
    const reduction = reduceTaskEvidence({ contract, observations: [observation], exposures: [exposure] });
    expect(formatVerifiableEvidencePromptBlock(reduction.evidence_synthesis, reduction, checkedOnly)).toBe([
      "[VERIFIABLE_EVIDENCE_SYNTHESIS]",
      "scope_abstention_notice=REQUIRED_DOMAIN_SCOPE_CONTRADICTED_OR_UNWITNESSED",
      "[/VERIFIABLE_EVIDENCE_SYNTHESIS]"
    ].join("\n"));
  });

  it("caps checked anchors at twelve confirmed components with explicit support", () => {
    const exposures = Array.from({ length: 14 }, (_, index) => makeExp(`anchor-${index}`, `Source entry ${index}.`));
    const observations = exposures.map((exposure, index) => ({
      ...admitObs(catWith(exposure, []), exposure.root_id, exposure.text, index === 0 ? "unknown" : "true"),
      support_role: "inference_anchor" as const
    }));
    const reduction = reduceTaskEvidence({ contract: contractFor({ kind: "open_qa" }), observations, exposures });
    const checked = formatVerifiableEvidencePromptBlock(reduction.evidence_synthesis, reduction, checkedOnly);
    expect(checked.match(/^- \[VERIFIED_ANCHOR\] support_role=inference_anchor/gmu)).toHaveLength(12);
    expect(checked).not.toContain('quote="Source entry 0."');
    expect(checked).not.toContain("[PARTIAL]");
  });

  it.each(["subject_mismatch", "binding_conflict"] as const)("renders a role attribution notice for %s", (reason) => {
    const contract: TaskContract = {
      ...contractFor({ kind: "open_qa" }), premise_goals: [{ goal_id: "target", required_bindings: { actor: "actor_a" } }]
    };
    const exposure = makeExp("entry", "A statement about the ledger.");
    const admitted = admitObs(catWith(exposure, ["ledger"]), "entry", "ledger", reason === "subject_mismatch" ? "false" : "true");
    const observation = reason === "binding_conflict"
      ? { ...admitted, goal_ids: ["target"], bindings: { actor: "actor_b" } } : admitted;
    const reduction = reduceTaskEvidence({ contract, observations: [observation], exposures: [exposure] });
    expect(reduction.evidence_synthesis.disqualified_mentions).toMatchObject([{ reason }]);
    const prompt = formatVerifiableEvidencePromptBlock(reduction.evidence_synthesis, reduction);
    expect(prompt).toContain([
      "role_attribution_notice=OTHER_SPEAKER_OR_HOLDER_MENTIONS_EXCLUDED_VERIFY_QUESTION_PREMISE",
      "[DISQUALIFIED_DO_NOT_ATTRIBUTE_TO_ASKED_SUBJECT]"
    ].join("\n"));
    const checkedPrompt = formatVerifiableEvidencePromptBlock(reduction.evidence_synthesis, reduction, checkedOnly);
    expect(checkedPrompt).toContain("role_attribution_notice=OTHER_SPEAKER_OR_HOLDER_MENTIONS_EXCLUDED_VERIFY_QUESTION_PREMISE");
  });
});
