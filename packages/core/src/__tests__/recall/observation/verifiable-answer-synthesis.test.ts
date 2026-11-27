import { describe, expect, it } from "vitest";
import type { TaskContract } from "@do-soul/alaya-protocol";
import {
  admitGroundedObservation,
  admitGroundedObservations,
  computeUtcCalendarDayDiff,
  formatVerifiableEvidencePromptBlock,
  reduceTaskEvidence,
  requireHostSpan,
  synthesizeVerifiableEvidenceSummary
} from "../../../index.js";
import { catWith, contractFor, makeExp } from "./task-selector-fixtures.js";

describe("WP-D Verifiable Answer Synthesis Reducer", () => {
  it("computes exact cardinal component sums (17 + 5 + 1 = 23) and UTC calendar day diffs", () => {
    const exp1 = { ...makeExp("r-w1", "I wrote 17 poems in January.", "del-1", "R01"), recorded_at: "2023-01-15T10:00:00Z" };
    const exp2 = { ...makeExp("r-w2", "I finished 5 short stories in February.", "del-2", "R02"), recorded_at: "2023-02-10T10:00:00Z" };
    const exp3 = { ...makeExp("r-w3", "I wrote 1 challenge piece The Smell of Old Books.", "del-3", "R03"), recorded_at: "2023-02-12T10:00:00Z" };
    const c1 = catWith(exp1, ["17 poems", "in January"]);
    const c2 = catWith(exp2, ["5 short stories", "in February"]);
    const c3 = catWith(exp3, ["1 challenge piece The Smell of Old Books"]);

    const b1 = admitGroundedObservations(c1, [{
      observation_id: "o1", task_revision: "rev-plan", root_id: exp1.root_id, source_version: "v1", content_digest: exp1.content_digest,
      mention_span_id: requireHostSpan(c1, "17 poems").span_id, canonical_key: "january-poems", state_value: "17 poems",
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "interval", start_iso: "2023-01-15T00:00:00Z", end_iso: "2023-01-15T23:59:59Z", time_span_id: requireHostSpan(c1, "in January").span_id }
    }]);
    const b2 = admitGroundedObservations(c2, [{
      observation_id: "o2", task_revision: "rev-plan", root_id: exp2.root_id, source_version: "v1", content_digest: exp2.content_digest,
      mention_span_id: requireHostSpan(c2, "5 short stories").span_id, canonical_key: "february-stories", state_value: "5 stories",
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "interval", start_iso: "2023-02-10T00:00:00Z", end_iso: "2023-02-10T23:59:59Z", time_span_id: requireHostSpan(c2, "in February").span_id }
    }]);
    const b3 = admitGroundedObservations(c3, [{
      observation_id: "o3", task_revision: "rev-plan", root_id: exp3.root_id, source_version: "v1", content_digest: exp3.content_digest,
      mention_span_id: requireHostSpan(c3, "1 challenge piece The Smell of Old Books").span_id, canonical_key: "challenge-piece", state_value: "1 piece",
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    }]);
    const obs = [...b1.admitted, ...b2.admitted, ...b3.admitted];
    const contract = contractFor({ kind: "exact_count" });
    const reduction = reduceTaskEvidence({ contract, observations: obs, exposures: [exp1, exp2, exp3] });
    const synth = synthesizeVerifiableEvidenceSummary({ contract, reduction, observations: obs, exposures: [exp1, exp2, exp3] });

    expect(synth.confirmed_component_count).toBe(3);
    expect(synth.numeric_component_sum).toBe(23);
    expect(synth.consecutive_date_deltas[0]?.exact_days).toBe(26);
    expect(synth.span_days_earliest_to_latest).toBe(28);
    expect(computeUtcCalendarDayDiff("2023-05-01T23:50:00Z", "2023-05-02T00:10:00Z")).toBe(1);

    const rendered = formatVerifiableEvidencePromptBlock(synth, reduction);
    expect(rendered).toContain("deterministic_numeric_sum=23");
    expect(rendered).toContain("verbatim_time_phrase=\"in January\"");
  });

  it("selects latest non-superseded state revision and isolates disqualified other-speaker mentions for Cat-5 abstention", () => {
    const expOld = { ...makeExp("r-old", "Pre-approved for $350,000 in March.", "del-o", "R01"), recorded_at: "2023-03-01T10:00:00Z" };
    const expNew = { ...makeExp("r-new", "Updated pre-approval is $400,000 in April.", "del-n", "R02"), recorded_at: "2023-04-12T10:00:00Z" };
    const cOld = catWith(expOld, ["$350,000"]);
    const cNew = catWith(expNew, ["$400,000"]);
    const oOld = admitGroundedObservation(cOld, {
      observation_id: "m-old", task_revision: "rev-plan", root_id: expOld.root_id, source_version: "v1", content_digest: expOld.content_digest,
      mention_span_id: requireHostSpan(cOld, "$350,000").span_id, canonical_key: "mortgage-preapproval", state_value: "$350,000",
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    const oNew = admitGroundedObservation(cNew, {
      observation_id: "m-new", task_revision: "rev-plan", root_id: expNew.root_id, source_version: "v1", content_digest: expNew.content_digest,
      mention_span_id: requireHostSpan(cNew, "$400,000").span_id, canonical_key: "mortgage-preapproval", state_value: "$400,000",
      supersedes_observation_id: "m-old",
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (oOld.status !== "admitted" || oNew.status !== "admitted") throw new Error("admit failed");
    const latestContract: TaskContract = { ...contractFor({ kind: "latest" }), subject_requirement: "attributed_match" };
    const obsList = [oOld.observation, oNew.observation];
    const red = reduceTaskEvidence({ contract: latestContract, observations: obsList, exposures: [expOld, expNew] });
    const synth = synthesizeVerifiableEvidenceSummary({ contract: latestContract, reduction: red, observations: obsList, exposures: [expOld, expNew] });
    expect(synth.latest_active_component?.state_values).toEqual(["$400,000"]);

    // Cat-5 other-speaker exclusion: Gina's tattoo when asking about Jon's tattoo
    const expGina = {
      ...makeExp("r-gina", "Gina: I got a freedom tattoo on my wrist.", "del-g", "R03"),
      turn_attribution: { speaker: "Gina", host_role: "user" as const }
    };
    const cGina = catWith(expGina, ["freedom tattoo on my wrist"]);
    const oGina = admitGroundedObservation(cGina, {
      observation_id: "gina-tat", task_revision: "rev-plan", root_id: expGina.root_id, source_version: "v1", content_digest: expGina.content_digest,
      mention_span_id: requireHostSpan(cGina, "freedom tattoo on my wrist").span_id, canonical_key: "wrist-tattoo",
      subject_match: "false", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (oGina.status !== "admitted") throw new Error("admit failed");
    const cat5Contract: TaskContract = { ...contractFor({ kind: "open_qa" }), subject_requirement: "attributed_match" };
    const cat5Red = reduceTaskEvidence({ contract: cat5Contract, observations: [oGina.observation], exposures: [expGina] });
    const cat5Synth = synthesizeVerifiableEvidenceSummary({ contract: cat5Contract, reduction: cat5Red, observations: [oGina.observation], exposures: [expGina] });
    expect(cat5Synth.has_any_non_disqualified_evidence).toBe(false);
    expect(cat5Synth.abstention_guard).toBe("abstain_only_disqualified_mentions");
    expect(cat5Synth.disqualified_mentions[0]?.reason).toBe("subject_mismatch");
  });
});
