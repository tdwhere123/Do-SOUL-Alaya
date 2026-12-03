import { describe, expect, it } from "vitest";
import {
  CallerTaskEvidenceRequestSchema,
  SourceSemanticResourceLedger,
  type GroundedObservation,
  type PackCandidatePassage
} from "@do-soul/alaya-protocol";
import {
  bindCallerTaskEvidence,
  reduceTaskEvidence,
  selectJointIntervalUnionPack
} from "../../../index.js";
import { evaluatePremiseGoalRow } from "../../../recall/observation/premise-bindings.js";
import { catalogWithSubs, makeExposure, mustAdmit } from "./task-evidence-fixtures.js";

function makeDatedObs(
  id: string, rootId: string, text: string, sub: string, goalId: string, actor: string, taskRevision: string, dayIso?: string
): { obs: GroundedObservation; cand: PackCandidatePassage } {
  const exp = makeExposure({ root_id: rootId, text });
  const cat = catalogWithSubs(exp, [sub]);
  const obs = {
    ...mustAdmit(cat, id, sub, {
      task_revision: taskRevision,
      canonical_key: `${actor}-${id}`,
      realization_state: "realized_historical",
      ...(dayIso === undefined ? {} : {
        temporal_reading: { kind: "interval" as const, start_iso: `${dayIso}T00:00:00.000Z`, end_iso: `${dayIso}T23:59:59.999Z`, time_sub: sub }
      })
    }),
    bindings: { actor, entity: `${actor}-${id}`, event_instance: `${actor}-${id}` },
    goal_ids: [goalId]
  };
  const cand: PackCandidatePassage = {
    candidate_id: `cand-${id}`,
    root_id: exp.root_id,
    source_version: exp.source_version,
    content_digest: exp.content_digest,
    intervals: [{
      workspace_id: exp.workspace_id, root_id: exp.root_id, source_version: exp.source_version,
      content_digest: exp.content_digest, start_byte: 0, end_byte: exp.end_byte
    }],
    unlocked_component_ids: [],
    obligation_ids: [],
    access_position: 0
  };
  return { obs, cand };
}

describe("counterfactual temporal contract, explicit endpoint priority & lexical classification", () => {
  it("preserves explicit temporal_requirement: any and latest.as_of_iso while compiling omitted temporal_requirement", () => {
    const questionTime = { intervals: [{ start: "2023-07-10", end: "2023-07-22" }] };
    const explicitAny = bindCallerTaskEvidence(
      CallerTaskEvidenceRequestSchema.parse({
        mode: "select",
        contract: { objective: { kind: "open_qa" }, temporal_requirement: { kind: "any" } }
      }),
      { questionTime, interpretationClock: "2023-07-20T00:00:00.000Z" }
    );
    expect(explicitAny.contract.temporal_requirement).toEqual({ kind: "any" });

    const omitted = bindCallerTaskEvidence(
      CallerTaskEvidenceRequestSchema.parse({
        mode: "select",
        contract: { objective: { kind: "open_qa" } }
      }),
      { questionTime, interpretationClock: "2023-07-20T00:00:00.000Z" }
    );
    expect(omitted.contract.temporal_requirement).toMatchObject({ kind: "within_window" });

    const latestBound = bindCallerTaskEvidence(
      CallerTaskEvidenceRequestSchema.parse({
        mode: "select",
        contract: {
          objective: { kind: "latest", as_of_iso: "2023-07-05T23:59:59.999Z" },
          temporal_requirement: { kind: "any" }
        }
      }),
      { questionTime, interpretationClock: "2023-07-20T00:00:00.000Z" }
    );
    expect(latestBound.contract.objective).toEqual({ kind: "latest", as_of_iso: "2023-07-05T23:59:59.999Z" });
    expect(latestBound.contract.temporal_requirement).toEqual({ kind: "any" });

    const expJune = makeExposure({ root_id: "r-ada-6", text: "Ada moved to Boston on June 1, 2023." });
    const expJuly = makeExposure({ root_id: "r-ada-7", text: "Ada moved to Seattle on July 10, 2023." });
    const obsJune = {
      ...mustAdmit(catalogWithSubs(expJune, ["Boston", "June 1, 2023"]), "obs-ada-6", "Boston", {
        task_revision: latestBound.contract.task_revision, canonical_key: "ada-city", state_value: "Boston",
        effective_at_iso: "2023-06-01T12:00:00.000Z",
        temporal_reading: { kind: "interval", start_iso: "2023-06-01T00:00:00.000Z", end_iso: "2023-06-01T23:59:59.999Z", time_sub: "June 1, 2023" }
      }),
      bindings: { entity: "ada", state_key: "ada-city" }
    };
    const obsJuly = {
      ...mustAdmit(catalogWithSubs(expJuly, ["Seattle", "July 10, 2023"]), "obs-ada-7", "Seattle", {
        task_revision: latestBound.contract.task_revision, canonical_key: "ada-city", state_value: "Seattle",
        effective_at_iso: "2023-07-10T12:00:00.000Z",
        temporal_reading: { kind: "interval", start_iso: "2023-07-10T00:00:00.000Z", end_iso: "2023-07-10T23:59:59.999Z", time_sub: "July 10, 2023" }
      }),
      bindings: { entity: "ada", state_key: "ada-city" }
    };
    const reduction = reduceTaskEvidence({
      contract: latestBound.contract,
      observations: [obsJune, obsJuly],
      exposures: [expJune, expJuly]
    });
    expect(reduction.observed_count_bounds).toMatchObject({ min: 1, max: 1 });
    expect(reduction.evidence_synthesis.intensive_state_resolutions[0]?.value).toBe("Boston");
  });

  it("prioritizes explicit endpoint evidence over undated joins and preserves 3rd feasible dated endpoint", () => {
    const u1 = makeDatedObs("u1", "r-u1", "Bob arrived early.", "Bob arrived", "g1", "bob", "rev-1");
    const u2 = makeDatedObs("u2", "r-u2", "Bob departed later.", "Bob departed", "g2", "bob", "rev-1");
    const u3 = makeDatedObs("u3", "r-u3", "Cara arrived early.", "Cara arrived", "g1", "cara", "rev-1");
    const u4 = makeDatedObs("u4", "r-u4", "Cara departed later.", "Cara departed", "g2", "cara", "rev-1");
    const d1 = makeDatedObs("d1", "r-d1", "Dan started June 1.", "Dan started", "g1", "dan", "rev-1", "2023-06-01");
    const d2 = makeDatedObs("d2", "r-d2", "Dan finished June 5.", "Dan finished", "g2", "dan", "rev-1", "2023-06-05");
    const d3 = makeDatedObs("d3", "r-d3", "Dan finished June 8.", "Dan finished", "g2", "dan", "rev-1", "2023-06-08");
    d1.cand = { ...d1.cand, access_position: 2 };
    d2.cand = { ...d2.cand, access_position: 3 };
    d3.cand = { ...d3.cand, access_position: 4 };
    const twoActorUndatedA = { ...u1.cand, candidate_id: "undated-a", access_position: 0, intervals: [...u1.cand.intervals, ...u2.cand.intervals] };
    const twoActorUndatedB = { ...u3.cand, candidate_id: "undated-b", access_position: 1, intervals: [...u3.cand.intervals, ...u4.cand.intervals] };
    const obsList = [u1.obs, u2.obs, u3.obs, u4.obs, d1.obs, d2.obs];
    const candObsMap = new Map<string, readonly string[]>([
      ["undated-a", ["u1", "u2"]],
      ["undated-b", ["u3", "u4"]],
      [d1.cand.candidate_id, ["d1"]],
      [d2.cand.candidate_id, ["d2"]]
    ]);
    const baseContract = {
      contract_version: 1 as const,
      task_revision: "rev-1",
      query_digest: "qd-ep",
      objective: { kind: "open_qa" as const },
      identity_sort: { kind: "event_instance" as const },
      subject_requirement: "attributed_match" as const,
      temporal_requirement: { kind: "any" as const },
      allowed_realization_states: ["realized_current" as const, "realized_historical" as const],
      declared_scope: { domain_id: "dom-ep", scope_kind: "open_corpus" as const }
    };

    const explicitContract = {
      ...baseContract,
      premise_goals: [
        { goal_id: "g1", endpoint_order: 0 as const, join_vars: ["actor"], predicate: "arrived started" },
        { goal_id: "g2", endpoint_order: 1 as const, join_vars: ["actor"], predicate: "departed finished" }
      ]
    };
    const explicitResult = selectJointIntervalUnionPack({
      candidates: [twoActorUndatedA, twoActorUndatedB, d1.cand, d2.cand],
      max_slots: 2,
      max_source_bytes: 2048,
      task_context: { contract: explicitContract, observations: obsList, candidate_observation_ids: candObsMap },
      meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 })
    });
    expect([...explicitResult.selected_candidate_ids].sort()).toEqual(["cand-d1", "cand-d2"]);

    const pureJoinContract = {
      ...baseContract,
      premise_goals: [
        { goal_id: "g1", join_vars: ["actor"], predicate: "arrived started" },
        { goal_id: "g2", join_vars: ["actor"], predicate: "departed finished" }
      ]
    };
    const pureJoinResult = selectJointIntervalUnionPack({
      candidates: [twoActorUndatedA, twoActorUndatedB, d1.cand, d2.cand],
      max_slots: 2,
      max_source_bytes: 2048,
      task_context: { contract: pureJoinContract, observations: obsList, candidate_observation_ids: candObsMap },
      meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 })
    });
    expect([...pureJoinResult.selected_candidate_ids].sort()).toEqual(["undated-a", "undated-b"]);

    const threeEndpointMap = new Map<string, readonly string[]>([
      [d1.cand.candidate_id, ["d1"]],
      [d2.cand.candidate_id, ["d2"]],
      [d3.cand.candidate_id, ["d3"]]
    ]);
    const threePack = selectJointIntervalUnionPack({
      candidates: [d1.cand, d2.cand, d3.cand],
      max_slots: 3,
      max_source_bytes: 2048,
      task_context: { contract: explicitContract, observations: [d1.obs, d2.obs, d3.obs], candidate_observation_ids: threeEndpointMap },
      meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 })
    });
    expect([...threePack.selected_candidate_ids].sort()).toEqual(["cand-d1", "cand-d2", "cand-d3"]);
    const threeReduction = reduceTaskEvidence({
      contract: explicitContract,
      observations: [d1.obs, d2.obs, d3.obs],
      delivered_intervals: [d1.cand, d2.cand, d3.cand].flatMap((c) => c.intervals)
    });
    expect(threeReduction.evidence_synthesis.relational_join?.goal_pair_day_range).toEqual([4, 7]);
    expect(threeReduction.evidence_synthesis.relational_join?.goal_pair_day_delta).toBeNull();
  });

  it("blocks false 4-char prefix witness matches while preserving inconclusive single-goal candidates", () => {
    const required_bindings = { actor: "caller" };
    const paintGoal = { goal_id: "g1", required_bindings, predicate: "painting" };
    const donateGoal = { goal_id: "g2", required_bindings, predicate: "donating" };
    expect(evaluatePremiseGoalRow(
      { goal_ids: ["g1"], bindings: required_bindings, verbatim_text: "I had a painful day" },
      paintGoal,
      [paintGoal, donateGoal]
    )).toMatchObject({ status: "candidate", targeted: true });

    const startGoal = { goal_id: "g1", required_bindings, focus_tokens: ["alpha", "start"] };
    const instrumentGoal = { goal_id: "g2", required_bindings, focus_tokens: ["alpha", "instrument"] };
    expect(evaluatePremiseGoalRow(
      { goal_ids: ["g2"], bindings: required_bindings, verbatim_text: "Started alpha session." },
      instrumentGoal,
      [startGoal, instrumentGoal]
    )).toMatchObject({ status: "unwitnessed", targeted: false });

    const boughtGoal = { goal_id: "g1", required_bindings, predicate: "bought" };
    const donatedGoal = { goal_id: "g2", required_bindings, predicate: "donated" };
    expect(evaluatePremiseGoalRow(
      { goal_ids: ["g1"], bindings: required_bindings, verbatim_text: "I purchased the vase" },
      boughtGoal,
      [boughtGoal, donatedGoal]
    )).toMatchObject({ status: "candidate", targeted: true });

    const startEp = { goal_id: "ep-start", endpoint_order: 0 as const, required_bindings, predicate: "started" };
    const endEp = { goal_id: "ep-end", endpoint_order: 1 as const, required_bindings, predicate: "finished" };
    expect(evaluatePremiseGoalRow(
      {
        goal_ids: ["ep-start"],
        bindings: required_bindings,
        verbatim_text: "Dan finished June 5.",
        temporal_reading: {
          kind: "interval",
          start_iso: "2023-06-05T00:00:00.000Z",
          end_iso: "2023-06-05T23:59:59.999Z",
          time_span: {
            span_id: "s-1", root_id: "r-1", source_version: "v1", content_digest: "d-1",
            rel_start: 0, rel_end: 20, abs_start: 0, abs_end: 20, kind: "sentence", text: "Dan finished June 5."
          }
        }
      },
      startEp,
      [startEp, endEp]
    )).toMatchObject({ status: "unwitnessed", targeted: false });
  });
});
