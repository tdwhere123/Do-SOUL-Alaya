import { describe, expect, it } from "vitest";
import type { GroundedDifferenceEdge, GroundedObservationInput, TaskContract } from "@do-soul/alaya-protocol";
import {
  admitGroundedObservation, computeUtcCalendarDayDiff,
  reduceTaskEvidence, requireHostSpan, resolveEffectiveObservationInstant
} from "../../../index.js";
import { readJoinDomainValue } from "../../../recall/observation/premise-bindings.js";
import { admitObs, catWith, contractFor, makeExp } from "./task-selector-fixtures.js";

type ObservationFields = Pick<GroundedObservationInput,
  "bindings" | "goal_ids" | "measure" | "state_value" | "effective_at_iso" | "supersedes_observation_id" |
  "canonical_key" | "realization_state" | "subject_match" | "support_role" | "referent_resolution">;

function observation(
  id: string, fields: Partial<ObservationFields>,
  intervalEnd?: string, recordedAt?: string, intervalStart?: string
) {
  const quote = `Observation ${id}`;
  const exposure = { ...makeExp(id, `${quote} at the stated time.`), ...(recordedAt === undefined ? {} : { recorded_at: recordedAt }) };
  const catalog = catWith(exposure, [quote, "at the stated time"]);
  const result = admitGroundedObservation(catalog, {
    observation_id: id, task_revision: "rev-plan",
    root_id: exposure.root_id, source_version: exposure.source_version, content_digest: exposure.content_digest,
    mention_span_id: requireHostSpan(catalog, quote).span_id,
    subject_match: "true", category_match: "true", realization_state: "realized_current",
    temporal_reading: intervalEnd === undefined ? { kind: "undated" } : {
      kind: "interval", start_iso: intervalStart ?? intervalEnd, end_iso: intervalEnd, time_span_id: requireHostSpan(catalog, "at the stated time").span_id
    },
    ...fields
  });
  if (result.status !== "admitted") throw new Error(result.reason);
  return result.observation;
}

type SynthesisInput = Parameters<typeof reduceTaskEvidence>[0];
function synthesize(input: SynthesisInput) {
  const reduction = reduceTaskEvidence(input);
  return { summary: reduction.evidence_synthesis, reduction };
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

  it("witnesses each actor's premise from its own bindings when the overall subject is unknown", () => {
    const contract: TaskContract = {
      ...overlapContract,
      query_tokens: ["topic"],
      premise_goals: ["actor_a", "actor_b"].map((actor) => ({ goal_id: actor, required_bindings: { actor }, join_vars: ["topic"] }))
    };
    const observations = ["actor_a", "actor_b"].map((actor) =>
      observation(actor, { subject_match: "unknown", bindings: { actor, topic: "topic_shared" } }));
    const excluded = observation("excluded", { subject_match: "false", bindings: { topic: "topic_shared" } });
    const { summary } = synthesize({ contract, observations: [...observations, excluded] });
    expect(summary.relational_join).toMatchObject({
      joined_bindings: [{ topic: "topic-shared" }],
      goal_satisfaction: [
        { goal_id: "actor_a", status: "witnessed", component_ids: ["C1"] },
        { goal_id: "actor_b", status: "witnessed", component_ids: ["C2"] }
      ]
    });
    expect(summary.disqualified_mentions).toMatchObject([{ observation_id: "excluded", reason: "subject_mismatch" }]);
  });

  it("joins concretely bound collective mentions across actor goals and separator spellings", () => {
    const goals: NonNullable<TaskContract["premise_goals"]> = [
      { goal_id: "g1", required_bindings: { actor: "actor_a" }, join_vars: ["activity"], output_vars: [] },
      { goal_id: "g2", required_bindings: { actor: "actor_b" }, join_vars: ["activity"], output_vars: [] }
    ];
    const contract: TaskContract = { ...overlapContract, premise_goals: goals };
    const observations = [
      { actor: "actor-a", activity: "activity_alpha", member: "member_one" },
      { actor: "actor_b", activity: "activity-alpha", member: "member_two" }
    ].map((bindings, index) => observation(`mention_${index}`, {
      bindings, goal_ids: ["g1", "g2"], subject_match: "false", referent_resolution: "collective_or_deictic"
    }));
    const { summary } = synthesize({ contract, observations });
    expect(summary.disqualified_mentions).toEqual([]);
    expect(summary.relational_join).toMatchObject({
      joined_bindings: [{ activity: "activity-alpha" }],
      goal_satisfaction: [{ goal_id: "g1", status: "witnessed" }, { goal_id: "g2", status: "witnessed" }]
    });
    const withOutputs = { ...contract, premise_goals: goals.map((goal) => ({ ...goal, output_vars: ["member"] })) };
    const candidates = synthesize({ contract: withOutputs, observations }).summary.relational_join;
    expect(candidates?.goal_satisfaction.map(({ status }) => status)).toEqual(["candidate", "candidate"]);
    expect(candidates?.joined_bindings).toEqual([]);
  });

  it.each(["actor_a", "caller"])("preserves negative subject evidence on a single-actor contract for %s", (actor) => {
    const contract: TaskContract = {
      ...overlapContract, premise_goals: [{ goal_id: "g1", required_bindings: { actor }, join_vars: ["activity"] }]
    };
    const observations = [observation("mention", { subject_match: "false", bindings: { actor, activity: "activity-alpha" } })];
    expect(synthesize({ contract, observations }).summary.disqualified_mentions).toMatchObject([{ reason: "subject_mismatch" }]);
  });

  it.each(["", "   ", "\t\n"])(
    "keeps empty/whitespace %s out of the concrete join domain",
    (value) => expect(readJoinDomainValue({ activity: value }, "activity")).toBeUndefined()
  );

  it.each(["unknown", "unbound", "none", "null", "undefined", "n/a", "placeholder", "?x", "$x", "<x>", "不明", "未定", "ninguno"])(
    "preserves non-empty concrete strings like %s without an English word blacklist",
    (value) => expect(readJoinDomainValue({ activity: value }, "activity")).toBe(value)
  );

  it("qualifies an unknown realization only when every concrete state is allowed", () => {
    const contract: TaskContract = {
      ...contractFor({ kind: "enumerate" }),
      allowed_realization_states: ["realized_current", "realized_historical", "planned_or_hypothetical"]
    };
    const observations = [observation("mention", { realization_state: "unknown" })];
    expect(synthesize({ contract, observations }).summary.confirmed_components).toMatchObject([{ qualification: "true" }]);
    const restricted: TaskContract = { ...contract, allowed_realization_states: ["realized_current", "realized_historical"] };
    expect(synthesize({ contract: restricted, observations }).summary.candidate_components).toMatchObject([{ qualification: "unknown" }]);
  });

  it("uses covering attribution and an assistant actor fallback on a shared source pin", () => {
    const first = "Statement one.", second = "Statement two.";
    const carrier = makeExp("carrier_a", first + second);
    const named = { ...carrier, end_byte: Buffer.byteLength(first), text: first, turn_attribution: { speaker: "actor_a" } };
    const unnamed = {
      ...carrier, start_byte: named.end_byte, text: second, turn_attribution: { host_role: "user" as const }
    };
    const observations = [
      admitObs(catWith(named, []), "mention_one", first),
      { ...admitObs(catWith(unnamed, []), "mention_two", second), bindings: { actor: " ＡＳＳＩＳＴＡＮＴ " } }
    ];
    const { summary } = synthesize({ contract: contractFor({ kind: "enumerate" }), observations, exposures: [named, unnamed] });
    expect(summary.confirmed_components).toMatchObject([{ speaker: "actor_a" }, { speaker: "assistant" }]);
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

  it("excludes an explicit scope contradiction from all premise support", () => {
    const contract: TaskContract = {
      ...contractFor({ kind: "open_qa" }),
      premise_goals: [{ goal_id: "target", required_bindings: { domain_scope: "scope_a" } }]
    };
    const obs = observation("scope-b", { goal_ids: ["target"], bindings: { domain_scope: "scope_b" } });
    const { summary, reduction } = synthesize({ contract, observations: [obs] });
    expect(summary.disqualified_mentions).toMatchObject([{ observation_id: "scope-b", reason: "scope_conflict" }]);
    expect(summary.abstention_guard).toBe("abstain_only_disqualified_mentions");
    expect(reduction.observed_count_bounds.max).toBe(0);
  });

  it("reports the missing binding for an unwitnessed required domain", () => {
    const contract: TaskContract = {
      ...contractFor({ kind: "open_qa" }),
      premise_goals: [{ goal_id: "g1", required_bindings: { actor: "actor_a", domain_scope: "scope_local" } }]
    };
    const observations = [observation("mention", { goal_ids: ["g1"], bindings: { actor: "actor_a" } })];
    const { summary, reduction } = synthesize({ contract, observations });
    expect(summary.disqualified_mentions).toEqual([]);
    expect(summary.abstention_guard).toBe("abstain_no_mentions");
    expect(reduction.operand_gaps).toContainEqual(expect.objectContaining({
      kind: "unwitnessed_premise_goal", missing_bindings: ["domain_scope"]
    }));
  });

  it("keeps a candidate goal without a scope contradiction", () => {
    const contract: TaskContract = {
      ...contractFor({ kind: "open_qa" }), query_tokens: ["item"],
      premise_goals: [{ goal_id: "target", required_bindings: { actor: "actor_a" }, output_vars: ["item"] }]
    };
    const obs = observation("item-unknown", { bindings: { actor: "actor_a" } });
    const { summary } = synthesize({ contract, observations: [obs] });
    expect(summary.relational_join?.goal_satisfaction).toMatchObject([{ goal_id: "target", status: "candidate" }]);
  });

  it("keeps attributed enumeration evidence qualified without the goal's possessor binding", () => {
    const contract: TaskContract = {
      ...contractFor({ kind: "enumerate" }), query_tokens: ["item"],
      premise_goals: [{ goal_id: "target", required_bindings: { possessor: "actor_a" } }]
    };
    const obs = observation("item-alpha", {});
    const { summary } = synthesize({ contract, observations: [obs] });
    expect(summary.confirmed_component_count).toBe(1);
  });
});

describe("bound temporal coordinates", () => {
  it("prefers an occurrence interval to a recording-time bound and retains order between undated reports", () => {
    const contract = { ...contractFor({ kind: "latest" }), query_tokens: ["service"] };
    const bindings = { state_key: "service_state" };
    const onset = observation("onset", { state_value: "service_alpha", bindings },
      "2023-04-30T00:00:00Z", "2023-05-26T08:25:00Z", "2023-04-01T00:00:00Z");
    const retelling = observation("retelling", { state_value: "service_beta", bindings }, undefined, "2023-05-26T08:25:00Z");
    const earlier = observation("report_a", { state_value: "service_alpha", bindings }, undefined, "2023-05-24T00:00:00Z");
    const later = observation("report_b", { state_value: "service_beta", bindings }, undefined, "2023-05-27T00:00:00Z");
    const anchoredLater = observation("onset_b", {
      state_value: "service_beta", bindings, effective_at_iso: "2023-05-27T00:00:00Z"
    });
    const resolve = (observations: readonly typeof onset[]) =>
      synthesize({ contract, observations }).summary.intensive_state_resolutions[0];

    expect(resolve([onset, retelling])).toMatchObject({ value: "service_alpha", status: "unique_observed" });
    expect(resolve([later, earlier])).toMatchObject({ value: "service_beta", status: "unique_observed" });
    expect(resolve([anchoredLater, { ...earlier, category_match: "unknown" }]))
      .toMatchObject({ value: "service_beta", status: "unique_observed" });
    expect(resolve([onset, { ...retelling, category_match: "unknown" }]))
      .toMatchObject({ value: "service_alpha", status: "ambiguous" });
    expect(resolve([onset, { ...retelling, supersedes_observation_id: onset.observation_id }]))
      .toMatchObject({ value: "service_alpha", status: "ambiguous", superseded_observation_ids: [] });
  });

  it("differences two bound event coordinates without using later carrier retellings", () => {
    const contract: TaskContract = {
      ...contractFor({ kind: "open_qa" }), premise_goals: [{ goal_id: "first" }, { goal_id: "second" }]
    };
    const first = observation("first", { goal_ids: ["first"] }, "2023-04-01T08:00:00+08:00", "2023-06-01T00:00:00Z");
    const second = observation("second", { goal_ids: ["second"] }, "2023-04-22T00:00:00Z");
    const { summary } = synthesize({ contract, observations: [first, second] });
    expect(resolveEffectiveObservationInstant(first)).toBe("2023-04-01T08:00:00+08:00");
    expect(resolveEffectiveObservationInstant({ ...first, effective_at_iso: "invalid" })).toBe("2023-04-01T08:00:00+08:00");
    expect(resolveEffectiveObservationInstant({ ...first, effective_at_iso: "2023-04-02T00:00:00Z" })).toBe("2023-04-02T00:00:00Z");
    expect(summary.relational_join?.goal_pair_day_delta).toBe(21);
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

    // Literal values equal to a binding slot name ("topic": "topic") remain ordinary concrete join values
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
    expect(degenSynth.relational_join?.joined_bindings).toEqual([{ topic: "topic" }]);
  });

  it.each([
    ["a retrospective interval", "2032-02-01", "2032-02-10", [9, 18]],
    ["an earlier interval", "2032-02-01", "2032-02-02", [14, 18]],
    ["a conflicting exact day", "2032-02-10", "2032-02-10", [9, 14]]
  ])("preserves the endpoint range when there is %s", (_case, start, end, range) => {
    const contract: TaskContract = {
      ...contractFor({ kind: "open_qa" }),
      premise_goals: [{ goal_id: "start", endpoint_order: 0 }, { goal_id: "end", endpoint_order: 1 }]
    };
    const iso = (day: string) => `${day}T00:00:00Z`;
    const observations = [
      observation("start", { goal_ids: ["start"] }, iso("2032-02-05")),
      observation("other", { goal_ids: ["start"] }, iso(end), iso("2032-02-25"), iso(start)),
      observation("end", { goal_ids: ["end"] }, iso("2032-02-19"))
    ];
    expect(synthesize({ contract, observations }).summary.relational_join)
      .toMatchObject({ goal_pair_day_delta: null, goal_pair_day_range: range });
  });

  it("uses declared endpoints and preserves a scheduled interval's date range", () => {
    const contract: TaskContract = {
      ...contractFor({ kind: "open_qa" }), allowed_realization_states: ["realized_current", "planned_or_hypothetical"],
      premise_goals: [
        { goal_id: "anchor" }, { goal_id: "end", endpoint_order: 1 }, { goal_id: "start", endpoint_order: 0 }
      ]
    };
    const observations = [
      observation("anchor", { goal_ids: ["anchor"], support_role: "inference_anchor" }),
      observation("start", { goal_ids: ["start"], support_role: "prerequisite" }, "2023-04-01T00:00:00Z"),
      observation("end", { goal_ids: ["end"], realization_state: "planned_or_hypothetical" },
        "2023-05-31T00:00:00Z", "2023-06-01T00:00:00Z", "2023-05-01T00:00:00Z")
    ];
    const { summary } = synthesize({ contract, observations });
    expect(summary.relational_join).toMatchObject({ goal_pair_day_delta: null, goal_pair_day_range: [30, 60] });
    expect(summary.confirmed_components[2]?.support_role).toBe("scheduled");
  });
});

describe("typed observation measures", () => {
  it("adds same-unit extensive terms and distinguishes quotient sums from pairwise difference certificates", () => {
    const contract = contractFor({ kind: "open_qa" });
    const observations = [17, 5, 1].map((value, index) => observation(`count-${index}`, {
      measure: { value, unit: index === 0 ? " items " : "items", kind: "extensive" }
    }));
    const { summary } = synthesize({ contract, observations });
    expect(observations[0]?.measure).toEqual({ value: 17, unit: " items ", kind: "extensive" });
    expect(summary.numeric_component_sum).toBe(23);
    expect(summary.extensive_sums).toMatchObject([{ unit: "items", total: 23, distinctness: "e_quotient_distinct" }]);
    const difference_edges: GroundedDifferenceEdge[] = observations.flatMap((left, index) =>
      observations.slice(index + 1).map((right) => ({
        edge_id: `${left.observation_id}-${right.observation_id}`,
        left_observation_id: left.observation_id, right_observation_id: right.observation_id,
        supporting_spans: [left.mention_span, right.mention_span], epistemic_status: "structural_exact"
      })));
    expect(synthesize({ contract, observations, difference_edges }).summary.extensive_sums[0]?.distinctness).toBe("delta_certified");
    const sharedUnit = [
      observation("batch-17", { measure: { value: 17, unit: "items", kind: "extensive", state_key: "count" } }, "2023-05-21T00:00:00Z"),
      observation("batch-5", { measure: { value: 5, unit: "items", kind: "extensive", state_key: "count" } }, "2023-05-28T00:00:00Z"),
      observation("single-1", { measure: { value: 1, unit: "items", kind: "extensive", basis: "singular_instance", state_key: "count" } }, "2023-05-30T00:00:00Z")
    ];
    expect(synthesize({ contract, observations: sharedUnit }).summary.extensive_sums).toMatchObject([{ total: 23, lower_bound: 23, upper_bound: 23 }]);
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
    const { summary } = synthesize({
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
  });

  it("deduplicates restatements and bounds possible batch membership", () => {
    const contract = contractFor({ kind: "exact_count" });
    const day1 = "2023-01-01T00:00:00Z", day2 = "2023-01-02T00:00:00Z", day3 = "2023-01-03T00:00:00Z";
    const batch = (id: string, value: number, day: string) => observation(id, {
      canonical_key: `batch-${value}`, bindings: { measure_id: `operand-${day}` },
      measure: { kind: "extensive", unit: "items", value, state_key: "count_x" }
    }, day);
    const single = (day?: string) => observation("item_alpha", {
      measure: { kind: "extensive", unit: "items", value: 1, basis: "singular_instance", state_key: "count_x" }
    }, day);
    const first = batch("d1:R01", 17, day1), restatement = batch("d2:R01", 17, day1), second = batch("d2:R02", 5, day2);
    const result = (observations: readonly ReturnType<typeof observation>[]) => synthesize({ contract, observations }).summary.extensive_sums[0];
    expect(result([first, restatement])).toMatchObject({
      total: 17, lower_bound: 17, upper_bound: 17, distinctness: "restatement_deduped", certified_complete: false
    });
    expect(result([first, { ...restatement, bindings: {} }])).toMatchObject({ distinctness: "e_quotient_distinct" });
    expect(result([first, restatement, second, single(day3)])).toMatchObject({
      total: 23, lower_bound: 23, upper_bound: 23, state_key: "count_x"
    });
    expect(result([first, second])).toMatchObject({ total: 22, lower_bound: 22, upper_bound: 22 });
    const singleOnDay1 = single(day1);
    const overlapping = synthesize({ contract, observations: [first, second, singleOnDay1] }).summary;
    expect(overlapping.extensive_sums[0]).toMatchObject({ total: null, lower_bound: 22, upper_bound: 23 });
    expect(overlapping.numeric_component_sum).toBeNull();
    expect(result([first, second, single()])).toMatchObject({ total: null, lower_bound: 22, upper_bound: 23 });
    const diff: GroundedDifferenceEdge = {
      edge_id: "batch-exclusion", left_observation_id: first.observation_id, right_observation_id: singleOnDay1.observation_id,
      supporting_spans: [first.mention_span, singleOnDay1.mention_span], epistemic_status: "structural_exact"
    };
    expect(synthesize({ contract, observations: [first, second, singleOnDay1], difference_edges: [diff] }).summary.extensive_sums[0])
      .toMatchObject({ total: 23, lower_bound: 23, upper_bound: 23 });
  });

  it("resolves independent intensive dimensions without overwriting the primary state", () => {
    const contract: TaskContract = {
      ...contractFor({ kind: "latest" }), premise_goals: [{ goal_id: "primary" }]
    };
    const old = observation("old-primary", {
      goal_ids: ["primary"], state_value: "$350,000", measure: { value: 350_000, unit: "USD", kind: "intensive", state_key: "state_x" }
    }, "2023-04-01T00:00:00Z", "2023-07-01T00:00:00Z");
    const current = observation("current-primary", {
      goal_ids: ["primary"], state_value: "$400,000", measure: { value: 400_000, unit: "USD", kind: "intensive", state_key: "state_x" },
      supersedes_observation_id: old.observation_id
    }, "2023-04-20T00:00:00Z");
    const side = observation("side", {
      state_value: "$15,000", measure: { value: 15_000, unit: "USD", kind: "intensive", state_key: "state_y" }
    }, "2023-06-01T00:00:00Z");
    const { summary } = synthesize({ contract, observations: [old, current, side] });
    expect(summary.intensive_state_resolutions).toMatchObject([
      { state_key: "state_x", numeric_value: 400_000, superseded_observation_ids: ["old-primary"] },
      { state_key: "state_y", numeric_value: 15_000, superseded_observation_ids: [] }
    ]);
    expect(summary.latest_active_component?.numeric_value).toBe(400_000);
    expect(summary.numeric_component_sum).toBeNull();
  });

  it("only retires a named state through a revision with the same normalized dimension", () => {
    const contract = contractFor({ kind: "latest" });
    const old = observation("old-city", { bindings: { state_key: "home_city" }, state_value: "Boston" }, "2023-03-01T00:00:00Z");
    const revision = { state_value: "Cambridge", supersedes_observation_id: old.observation_id };
    const unbound = observation("unbound", revision, "2023-04-01T00:00:00Z");
    const bound = observation("new-city", { ...revision, bindings: { state_key: "Home City" } }, "2023-04-01T00:00:00Z");
    expect(synthesize({ contract, observations: [old, unbound] }).summary.ordered_state_revisions)
      .toContainEqual(expect.objectContaining({ observation_id: old.observation_id, superseded: false }));
    expect(synthesize({ contract, observations: [old, bound] }).summary.intensive_state_resolutions)
      .toMatchObject([{ value: "Cambridge", superseded_observation_ids: [old.observation_id] }]);
  });

  it("enforces contract as_of_iso in both resolveIntensiveStates and evaluateScopedLatest", () => {
    const asOf = "2032-01-05T00:00:00Z";
    const contract = contractFor({ kind: "latest", as_of_iso: asOf });
    const before = observation("before-cutoff", {
      state_value: "alpha",
      bindings: { state_key: "mode" }
    }, "2032-01-01T00:00:00Z");
    const after = observation("after-cutoff", {
      state_value: "beta",
      bindings: { state_key: "mode" }
    }, "2032-01-10T00:00:00Z");
    const { reduction, summary } = synthesize({ contract, observations: [before, after] });
    expect(reduction.observed_count_bounds.min).toBe(1);
    expect(summary.intensive_state_resolutions[0]).toMatchObject({ status: "unique_observed", value: "alpha" });
    expect(summary.latest_active_component?.observation_ids).toEqual(["before-cutoff"]);
  });

  it("sources representative and disqualified quotes from verified span/exposure bytes rather than tampered verbatim_text", () => {
    const exp = makeExp("verified_src", "Delivered source states 42 units.");
    const obs = admitObs(catWith(exp, ["42 units"]), "obs-verified", "42 units");
    const tampered = { ...obs, verbatim_text: "tampered ungrounded string" };
    const { summary } = synthesize({ contract: contractFor({ kind: "enumerate" }), observations: [tampered], exposures: [exp] });
    expect(summary.confirmed_components[0]?.representative_quote).toBe("42 units");
    const disqualified = synthesize({
      contract: contractFor({ kind: "enumerate" }),
      observations: [{ ...tampered, subject_match: "false" }],
      exposures: [exp]
    }).summary.disqualified_mentions;
    expect(disqualified[0]?.verbatim_quote).toBe("42 units");
  });
});
