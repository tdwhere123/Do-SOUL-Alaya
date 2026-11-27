import { describe, expect, it } from "vitest";
import type { GroundedDifferenceEdge, GroundedObservationInput, TaskContract } from "@do-soul/alaya-protocol";
import {
  admitGroundedObservation, computeUtcCalendarDayDiff, formatVerifiableEvidencePromptBlock,
  reduceTaskEvidence, requireHostSpan, resolveEffectiveObservationInstant, synthesizeVerifiableEvidenceSummary
} from "../../../index.js";
import { catWith, contractFor, makeExp } from "./task-selector-fixtures.js";

type ObservationFields = Pick<GroundedObservationInput,
  "bindings" | "goal_ids" | "measure" | "state_value" | "effective_at_iso" | "supersedes_observation_id">;

function observation(id: string, fields: ObservationFields, intervalEnd?: string, recordedAt?: string) {
  const quote = `Observation ${id}`;
  const exposure = { ...makeExp(id, `${quote} at the stated time.`), ...(recordedAt === undefined ? {} : { recorded_at: recordedAt }) };
  const catalog = catWith(exposure, [quote, "at the stated time"]);
  const result = admitGroundedObservation(catalog, {
    observation_id: id, task_revision: "rev-plan",
    root_id: exposure.root_id, source_version: exposure.source_version, content_digest: exposure.content_digest,
    mention_span_id: requireHostSpan(catalog, quote).span_id,
    subject_match: "true", category_match: "true", realization_state: "realized_current",
    temporal_reading: intervalEnd === undefined ? { kind: "undated" } : {
      kind: "interval", start_iso: intervalEnd, end_iso: intervalEnd, time_span_id: requireHostSpan(catalog, "at the stated time").span_id
    },
    ...fields
  });
  if (result.status !== "admitted") throw new Error(result.reason);
  return result.observation;
}

type SynthesisInput = Omit<Parameters<typeof synthesizeVerifiableEvidenceSummary>[0], "reduction">;
function synthesize(input: SynthesisInput) {
  const reduction = reduceTaskEvidence(input);
  return { summary: synthesizeVerifiableEvidenceSummary({ ...input, reduction }), reduction };
}

describe("relational evidence synthesis", () => {
  const overlapContract: TaskContract = {
    ...contractFor({ kind: "open_qa" }),
    premise_goals: [
      { goal_id: "left", required_bindings: { actor: "a" }, join_vars: ["topic"] },
      { goal_id: "right", required_bindings: { actor: "b" }, join_vars: ["topic"] }
    ]
  };

  it("intersects actor relations on the shared topic and preserves unjoined rows", () => {
    const observations = [
      observation("a-shared", { bindings: { actor: "A", topic: " ＳＨＡＲＥＤ " } }),
      observation("b-shared", { bindings: { actor: "b", topic: "shared" } }),
      observation("a-local", { bindings: { actor: "a", topic: "local" } }),
      { ...observation("b-unknown", { bindings: { actor: "b", topic: "local" } }), category_match: "unknown" as const }
    ];
    expect(observations[0]?.bindings).toEqual({ actor: "A", topic: " ＳＨＡＲＥＤ " });
    const { summary } = synthesize({ contract: overlapContract, observations });
    expect(summary.relational_join).toMatchObject({
      joined_bindings: [{ topic: "shared" }],
      goal_satisfaction: [
        { goal_id: "left", status: "witnessed", component_ids: ["C1", "C3"] },
        { goal_id: "right", status: "witnessed", component_ids: ["C2", "C4"] }
      ],
      partial_bindings: [
        { goal_id: "left", component_id: "C3", status: "witnessed", bindings: { topic: "local" } },
        { goal_id: "right", component_id: "C4", status: "candidate", bindings: { topic: "local" } }
      ]
    });
  });

  it("joins two premise hops through the same entity and rejects a conflicting explicit goal citation", () => {
    const contract: TaskContract = {
      ...overlapContract,
      premise_goals: [
        { goal_id: "link", required_bindings: { source: "n1" }, join_vars: ["entity"] },
        { goal_id: "attribute", required_bindings: { possessor: "a" }, join_vars: ["entity"] }
      ]
    };
    const observations = [
      observation("link", { goal_ids: ["link"], bindings: { source: "n1", entity: "n2" } }),
      observation("match", { goal_ids: ["attribute"], bindings: { possessor: "a", entity: "n2" } }),
      observation("conflict", { goal_ids: ["attribute"], bindings: { possessor: "b", entity: "n2" } })
    ];
    const { summary, reduction } = synthesize({ contract, observations });
    expect(observations[2]?.goal_ids).toEqual(["attribute"]);
    expect(reduction.observed_count_bounds.max).toBe(2);
    expect(summary.relational_join?.joined_bindings).toEqual([{ entity: "n2" }]);
    expect(summary.disqualified_mentions).toMatchObject([{ observation_id: "conflict", reason: "binding_conflict" }]);
    const missing = synthesize({ contract, observations: [observations[0]!, observations[2]!] }).summary;
    expect(missing.relational_join?.joined_bindings).toEqual([]);
    expect(missing.relational_join?.goal_satisfaction[1]).toEqual({
      goal_id: "attribute", status: "unwitnessed", component_ids: []
    });
  });

  it("requires a tuple witnessed across all goals, even when every pair has an overlap", () => {
    const contract: TaskContract = {
      ...overlapContract,
      premise_goals: ["a", "b", "c"].map((actor) => ({ goal_id: actor, required_bindings: { actor }, join_vars: ["topic"] }))
    };
    const rows = { a: ["x", "y"], b: ["x", "z"], c: ["y", "z"] };
    const observations = Object.entries(rows).flatMap(([actor, topics]) => topics.map((topic) =>
      observation(`${actor}-${topic}`, { bindings: { actor, topic } })));
    const { summary } = synthesize({ contract, observations });
    expect(summary.relational_join?.goal_satisfaction.map((g) => g.status)).toEqual(["witnessed", "witnessed", "witnessed"]);
    expect(summary.relational_join?.joined_bindings).toEqual([]);
    expect(summary.relational_join?.partial_bindings).toHaveLength(6);
  });
});

describe("bound temporal coordinates", () => {
  it("differences two bound event coordinates without using later carrier retellings", () => {
    const contract: TaskContract = {
      ...contractFor({ kind: "open_qa" }), premise_goals: [{ goal_id: "first" }, { goal_id: "second" }]
    };
    const first = observation("first", { goal_ids: ["first"] }, "2023-04-01T08:00:00+08:00", "2023-06-01T00:00:00Z");
    const second = observation("second", { goal_ids: ["second"] }, "2023-04-22T00:00:00Z");
    const { summary, reduction } = synthesize({ contract, observations: [first, second] });
    expect(resolveEffectiveObservationInstant(first)).toBe("2023-04-01T08:00:00+08:00");
    expect(resolveEffectiveObservationInstant({ ...first, effective_at_iso: "invalid" })).toBe("2023-04-01T08:00:00+08:00");
    expect(resolveEffectiveObservationInstant({ ...first, effective_at_iso: "2023-04-02T00:00:00Z" })).toBe("2023-04-02T00:00:00Z");
    expect(summary.relational_join?.goal_pair_day_delta).toBe(21);
    expect(formatVerifiableEvidencePromptBlock(summary, reduction)).toContain("goal_pair_day_delta=21");
    expect(computeUtcCalendarDayDiff("0099-12-31T00:00:00Z", "0100-01-01T00:00:00Z")).toBe(1);

    const sameActorGoals: TaskContract = {
      ...contractFor({ kind: "open_qa" }),
      premise_goals: [
        { goal_id: "g1", required_bindings: { actor: "alpha" } },
        { goal_id: "g2", required_bindings: { actor: "alpha" } }
      ]
    };
    const startObs = observation("g1-start", { goal_ids: ["g1"], bindings: { actor: "alpha" } }, "2023-02-11T00:00:00Z");
    const endObs = observation("g2-end", { goal_ids: ["g2"], bindings: { actor: "alpha" } }, "2023-03-04T00:00:00Z");
    const distractorDur = observation("untargeted-dur", {
      bindings: { actor: "alpha" }, state_value: "6 weeks", measure: { value: 6, unit: "weeks", kind: "intensive" }
    });
    const sameActorSynth = synthesize({ contract: sameActorGoals, observations: [startObs, endObs, distractorDur] }).summary;
    expect(sameActorSynth.relational_join?.goal_pair_day_delta).toBe(21);
    expect(sameActorSynth.numeric_component_sum).toBeNull();

    // Duplicate witness on same endpoint day still resolves unique 21-day delta; missing required constant is rejected even with goal_ids
    const startDup = observation("g1-start-dup", { goal_ids: ["g1"], bindings: { actor: "alpha" } }, "2023-02-11T12:00:00Z");
    const dupDaySynth = synthesize({ contract: sameActorGoals, observations: [startObs, startDup, endObs] }).summary;
    expect(dupDaySynth.relational_join?.goal_pair_day_delta).toBe(21);

    const missingConstContract: TaskContract = {
      ...contractFor({ kind: "open_qa" }),
      premise_goals: [{ goal_id: "owned", required_bindings: { actor: "alpha", possessor: "alpha" } }]
    };
    const missingPoss = observation("missing-poss", { goal_ids: ["owned"], bindings: { actor: "alpha" } });
    const missingSynth = synthesize({ contract: missingConstContract, observations: [missingPoss] }).summary;
    expect(missingSynth.relational_join?.goal_satisfaction[0]?.status).toBe("unwitnessed");

    // Degenerate variable-identifier self-binding ("topic": "topic") is rejected from natural join
    const degenSynth = synthesize({
      contract: {
        ...contractFor({ kind: "open_qa" }),
        premise_goals: [
          { goal_id: "left", required_bindings: { actor: "a" }, join_vars: ["topic"] },
          { goal_id: "right", required_bindings: { actor: "b" }, join_vars: ["topic"] }
        ]
      },
      observations: [
        observation("deg-a", { bindings: { actor: "a", topic: "topic" } }),
        observation("deg-b", { bindings: { actor: "b", topic: "topic" } })
      ]
    }).summary;
    expect(degenSynth.relational_join?.joined_bindings).toEqual([]);
  });
});

describe("typed observation measures", () => {
  it("adds same-unit extensive terms and distinguishes quotient sums from pairwise difference certificates", () => {
    const contract = contractFor({ kind: "open_qa" });
    const observations = [17, 5, 1].map((value, index) => observation(`count-${index}`, {
      measure: { value, unit: index === 0 ? " items " : "items", kind: "extensive" }
    }));
    const { summary, reduction } = synthesize({ contract, observations });
    expect(observations[0]?.measure).toEqual({ value: 17, unit: " items ", kind: "extensive" });
    expect(summary.numeric_component_sum).toBe(23);
    expect(summary.extensive_sums).toMatchObject([{ unit: "items", total: 23, distinctness: "e_quotient_distinct" }]);
    expect(formatVerifiableEvidencePromptBlock(summary, reduction)).toContain('extensive_sum=23 unit="items"');
    const difference_edges: GroundedDifferenceEdge[] = observations.flatMap((left, index) =>
      observations.slice(index + 1).map((right) => ({
        edge_id: `${left.observation_id}-${right.observation_id}`,
        left_observation_id: left.observation_id, right_observation_id: right.observation_id,
        supporting_spans: [left.mention_span, right.mention_span], epistemic_status: "structural_exact"
      })));
    expect(synthesize({ contract, observations, difference_edges }).summary.extensive_sums[0]?.distinctness).toBe("delta_certified");
  });

  it("refuses intensive and mixed-unit sums while reporting each extensive unit separately", () => {
    const contract = contractFor({ kind: "open_qa" });
    const intensive = ["duration-a", "duration-b"].map((id) => observation(id, {
      state_value: "6 weeks", measure: { value: 6, unit: "weeks", kind: "intensive" }
    }));
    const intensiveSummary = synthesize({ contract, observations: intensive }).summary;
    expect(intensiveSummary.numeric_component_sum).toBeNull();
    expect(intensiveSummary.extensive_sums).toEqual([]);

    const mixed = ["mW", "MW"].map((unit) => observation(unit, { measure: { value: 2, unit, kind: "extensive" } }));
    const mixedSummary = synthesize({ contract, observations: mixed }).summary;
    expect(mixedSummary.numeric_component_sum).toBeNull();
    expect(mixedSummary.extensive_sums).toMatchObject([{ unit: "mW", total: 2 }, { unit: "MW", total: 2 }]);
  });

  it("keeps the representative quote, value, and date coherent across equated state revisions", () => {
    const old = observation("old", {
      state_value: "$350,000", measure: { value: 350_000, unit: "USD", kind: "intensive" }, bindings: { subject: "holder" }
    }, "2023-04-01T00:00:00Z", "2023-08-02T00:00:00Z");
    const current = observation("current", {
      state_value: "$400,000", measure: { value: 400_000, unit: "USD", kind: "intensive" }, bindings: { entity: "account" },
      supersedes_observation_id: "old"
    }, "2023-04-22T00:00:00Z", "2023-05-05T00:00:00Z");
    const { summary, reduction } = synthesize({
      contract: contractFor({ kind: "latest" }), observations: [old, current],
      equality_edges: [{
        edge_id: "state-identity", left_observation_id: old.observation_id, right_observation_id: current.observation_id,
        supporting_spans: [old.mention_span, current.mention_span], epistemic_status: "structural_exact"
      }]
    });
    expect(summary.latest_active_component).toMatchObject({
      representative_quote: "Observation current", state_values: ["$400,000"],
      bindings: { subject: "holder", entity: "account" }, measure: { value: 400_000 },
      effective_iso: "2023-04-22T00:00:00Z", recorded_at: "2023-05-05T00:00:00Z",
      resolved_interval: { end_iso: "2023-04-22T00:00:00Z" }
    });
    expect(summary.numeric_component_sum).toBeNull();
    expect(summary.ordered_state_revisions.map(({ observation_id, superseded }) => [observation_id, superseded]))
      .toEqual([["old", true], ["current", false]]);
    expect(formatVerifiableEvidencePromptBlock(summary, reduction)).toContain('"superseded":true');
  });
});
