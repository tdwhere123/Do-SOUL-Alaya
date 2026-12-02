import { describe, expect, it } from "vitest";
import { TaskObservationSessionSchema, type TaskContract } from "@do-soul/alaya-protocol";
import {
  admitGroundedObservation, advanceTaskObservationSession, createTaskObservationSession, planTaskObservations, reduceTaskEvidence, requireHostSpan
} from "../../../index.js";
import { evaluatePremiseGoalRow } from "../../../recall/observation/premise-bindings.js";
import { admitObs, catWith, contractFor, makeExp } from "./task-selector-fixtures.js";

describe("premise-goal observation planning", () => {
  it("checks source tokens before accepting same-actor goal nominations", () => {
    const required_bindings = { actor: "caller" };
    const start = { goal_id: "g1", required_bindings, focus_tokens: ["alpha", "start"] };
    const instrument = { goal_id: "g2", required_bindings, focus_tokens: ["alpha", "instrument"] };
    const goals = [start, instrument];
    const nomination = { goal_ids: ["g1", "g2"], bindings: required_bindings };
    const observation = { ...nomination, verbatim_text: "Started alpha session." };
    expect(evaluatePremiseGoalRow(observation, start, goals)).toMatchObject({ status: "witnessed", targeted: true });
    expect(evaluatePremiseGoalRow(observation, instrument, goals)).toEqual({
      status: "unwitnessed", targeted: false, missing_bindings: [], missing_output_vars: []
    });
    const withActorToken = { ...instrument, focus_tokens: [...instrument.focus_tokens, "caller"] };
    expect(evaluatePremiseGoalRow({
      ...observation, verbatim_text: "Caller started alpha session."
    }, withActorToken, [start, withActorToken]).status).toBe("unwitnessed");
    expect(evaluatePremiseGoalRow(nomination, instrument, goals).status).toBe("witnessed");
    expect(evaluatePremiseGoalRow({
      ...observation, supporting_spans: [{ text: "ＩＮＳＴＲＵＭＥＮＴ recorded separately." }]
    }, instrument, goals).status).toBe("witnessed");
    for (const [predicate, text] of [["琴", "鋼琴演奏"], ["피아노", "피아노연주"], ["ピアノ", "ピアノ演奏"]] as const) {
      const goal = { goal_id: "g2", required_bindings, predicate };
      expect(evaluatePremiseGoalRow({
        ...observation, supporting_spans: [{ text }]
      }, goal, [start, goal]).status).toBe("witnessed");
    }

    const support = "Instrument recorded separately.";
    const exposure = makeExp("session", `${observation.verbatim_text} ${support}`);
    const catalog = catWith(exposure, [observation.verbatim_text, support]);
    const grounded = { ...admitObs(catalog, "session", observation.verbatim_text), ...nomination };
    const contract = { ...contractFor({ kind: "open_qa" }), premise_goals: goals };
    const satisfaction = (obs: typeof grounded) =>
      reduceTaskEvidence({ contract, observations: [obs], exposures: [exposure] }).evidence_synthesis.relational_join?.goal_satisfaction;
    expect(satisfaction(grounded)).toMatchObject([{ status: "witnessed" }, { status: "unwitnessed" }]);
    expect(satisfaction({ ...grounded, supporting_spans: [requireHostSpan(catalog, support)] }))
      .toMatchObject([{ status: "witnessed" }, { status: "witnessed" }]);
  });

  it("schedules missing premises ahead of speculative local reads at every step", () => {
    const exposures = ["alpha", "bravo", "charlie"].map((term) => makeExp(term, `Evidence for ${term}.`));
    const contract: TaskContract = {
      ...contractFor({ kind: "open_qa" }), query_tokens: ["alpha", "bravo", "charlie"],
      premise_goals: [
        { goal_id: "known", required_bindings: { premise: "known" }, focus_tokens: ["already-seen"] },
        { goal_id: "first", required_bindings: { premise: "first" }, focus_tokens: ["aperture"] },
        { goal_id: "second", required_bindings: { premise: "second" }, focus_tokens: ["beacon"] },
        { goal_id: "third", required_bindings: { premise: "third" }, focus_tokens: ["corona"] }
      ]
    };
    const observations = [{
      ...admitObs(catWith(exposures[0]!, ["alpha"]), "known-obs", "alpha"),
      bindings: { premise: "known" }
    }];
    const reduction = reduceTaskEvidence({ contract, observations, exposures });
    const unread_spans = exposures.map(({ root_id, end_byte }) => ({ root_id, next_offset: end_byte }));
    let session = createTaskObservationSession({ total_budget: 10, max_steps: 6 });
    const expected = [
      ["bridge_recall", "aperture first", 0], ["bridge_recall", "beacon second", 0], ["bridge_recall", "corona third", 0],
      ["open_at", "bravo", 1], ["open_at", "charlie", 2], ["open_at", "alpha", 3]
    ] as const;
    for (const [index, [kind, target, localSteps]] of expected.entries()) {
      const plan = planTaskObservations({ contract, reduction, observations, exposures, unread_spans, session });
      expect(plan.gaps.some((gap) => gap.legal_action.kind === "bridge_recall" &&
        gap.legal_action.bridge_tokens.includes("already-seen"))).toBe(false);
      const gap = plan.gaps[0]!;
      const action = gap.legal_action;
      expect(plan.execution_status).toBe("action_available");
      expect(action.kind).toBe(kind);
      expect(action.kind === "bridge_recall" ? action.query_hint : action.kind === "open_at" ? action.root_id : null).toBe(target);
      const step = {
        receipt_id: `receipt-${index}`, action_key: gap.action_key, cost: 1, outcome: "observed" as const,
        action_kind: action.kind, newly_covered_bytes: index === 1 ? 0 : 3, newly_admitted_count: 0
      };
      const advanced = advanceTaskObservationSession(session, step);
      expect(advanceTaskObservationSession(advanced, step)).toBe(advanced);
      session = TaskObservationSessionSchema.parse(advanced);
      expect(session.consecutive_local_steps).toBe(localSteps);
      expect(session.attempted_action_keys).toContain(gap.action_key);
      if (index === 1) {
        expect(session.settled_action_keys).not.toContain(gap.action_key);
        expect(session.zero_gain_action_keys).toEqual([gap.action_key]);
      } else expect(session.settled_action_keys.at(-1)).toBe(gap.action_key);
    }
    expect(session.remaining_steps).toBe(0);
  });

  it("prioritizes a witnessed semi-join counterpart over speculative reads", () => {
    const exp = makeExp("e1", "actor_a observed item_alpha.");
    const contract: TaskContract = {
      ...contractFor({ kind: "enumerate" }),
      premise_goals: [
        { goal_id: "g1", required_bindings: { actor: "actor_a" }, join_vars: ["entity"] },
        { goal_id: "g2", required_bindings: { actor: "actor_b" }, join_vars: ["entity"] }
      ]
    };
    const obs1 = { ...admitObs(catWith(exp, ["item_alpha"]), "o-a1", "item_alpha"), bindings: { actor: "actor_a", entity: "term_shared" } };
    const obs2 = { ...admitObs(catWith(exp, ["item_alpha"]), "o-b1", "item_alpha"), bindings: { actor: "actor_b", entity: "term_shared" } };
    const obs3 = { ...admitObs(catWith(exp, ["item_alpha"]), "o-a2", "item_alpha"), bindings: { actor: "actor_a", entity: "term_local" } };
    const observations = [obs1, obs2, obs3];
    const reduction = reduceTaskEvidence({ contract, observations, exposures: [exp] });
    expect(reduction.operand_gaps).toContainEqual(expect.objectContaining({
      kind: "missing_join_counterpart", goal_id: "g2", join_var: "entity", bound_value: "term-local",
      witness_goal_id: "g1", witness_observation_ids: ["o-a2"]
    }));
    const plan = planTaskObservations({
      contract, reduction, observations, exposures: [exp], unread_spans: [{ root_id: exp.root_id, next_offset: exp.end_byte }]
    });
    expect(plan.gaps[0]).toMatchObject({
      cited_observation_ids: ["o-a2"],
      legal_action: { kind: "bridge_recall", bridge_tokens: expect.arrayContaining(["actor_b", "term", "local"]) }
    });
    expect(plan.gaps[1]?.legal_action.kind).toBe("open_at");
  });

  it("routes an unbound output to adjacent turns and a goal-focused bridge", () => {
    const exposure = makeExp("collective", "actor_a reported those members.", "d1", "R01");
    const catalog = catWith(exposure, ["those members"]);
    const admitted = admitGroundedObservation(catalog, {
      observation_id: "collective", task_revision: "rev-plan",
      root_id: exposure.root_id, source_version: exposure.source_version, content_digest: exposure.content_digest,
      mention_span_id: requireHostSpan(catalog, "those members").span_id,
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "undated" }, bindings: { actor: "actor_a" }, referent_resolution: "collective_or_deictic"
    });
    if (admitted.status !== "admitted") throw new Error(admitted.reason);
    const contract: TaskContract = { ...contractFor({ kind: "open_qa" }), premise_goals: [{
      goal_id: "identify_members", required_bindings: { actor: "actor_a" }, focus_tokens: ["membership"], output_vars: ["member"]
    }] };
    const observations = [admitted.observation];
    const input = { contract, observations, exposures: [exposure] };
    const reduction = reduceTaskEvidence(input);
    expect(reduction.evidence_synthesis.relational_join).toMatchObject({
      goal_satisfaction: [{ goal_id: "identify_members", status: "candidate" }],
      partial_bindings: [{ goal_id: "identify_members", status: "candidate", missing_vars: ["member"] }]
    });
    expect(reduction.evidence_synthesis.disqualified_mentions).toEqual([]);
    expect(reduction.operand_gaps).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "unwitnessed_premise_goal", missing_output_vars: ["member"] }),
      expect.objectContaining({ kind: "unresolved_collective_or_deictic_referent", unbound_vars: ["member"] })
    ]));
    const plan = planTaskObservations({ ...input, reduction });
    expect(plan.gaps).toEqual(expect.arrayContaining([
      expect.objectContaining({ cited_observation_ids: ["collective"], missing_distinction: "holder_attribution",
        legal_action: expect.objectContaining({ kind: "adjacent_turns", adjacent_turns: 2 }) }),
      expect.objectContaining({ cited_observation_ids: ["collective"], legal_action: expect.objectContaining({
        kind: "bridge_recall", bridge_tokens: expect.arrayContaining(["membership", "actor_a"])
      }) })
    ]));
  });

  it("prioritizes an urgent bridge hint when a collective referent has no confirmed evidence", () => {
    const exposure = makeExp("collective", "actor_a reported those members.", "delivery_a", "R01");
    const obs = {
      ...admitObs(catWith(exposure, ["those members"]), "collective", "those members", "unknown"),
      referent_resolution: "collective_or_deictic" as const
    };
    const contract = { ...contractFor({ kind: "open_qa" }), query_tokens: ["service"] };
    const input = { contract, observations: [obs], exposures: [exposure] };
    const reduction = reduceTaskEvidence(input);
    const plan = planTaskObservations({
      ...input, reduction, bridge_hints: [{ query_hint: "target_probe", bridge_tokens: ["target_probe"] }]
    });
    expect(plan.gaps[0]?.legal_action).toMatchObject({ kind: "bridge_recall", query_hint: "target_probe" });
    expect(plan.gaps[1]?.legal_action).toMatchObject({ kind: "adjacent_turns", adjacent_turns: 2 });
  });

  it("interleaves open discovery with diminishing adjacent reads for the same collective goal", () => {
    const exposures = ["carrier_a", "carrier_b", "carrier_c"].map((id) => makeExp(id, "Observed those members."));
    const observations = exposures.map((exposure, index) => ({
      ...admitObs(catWith(exposure, ["those members"]), `mention_${index}`, "those members"),
      bindings: { actor: "actor_a", activity: "activity-alpha" }, referent_resolution: "collective_or_deictic" as const
    }));
    const contract: TaskContract = {
      ...contractFor({ kind: "enumerate" }),
      premise_goals: [{ goal_id: "g1", required_bindings: { actor: "actor_a" }, join_vars: ["activity"] }]
    };
    const input = { contract, observations, exposures };
    const reduction = reduceTaskEvidence(input);
    const request = { ...input, reduction, bridge_hints: [
      { query_hint: "probe_one", bridge_tokens: ["probe_one"] },
      { query_hint: "probe_two", bridge_tokens: ["probe_two"] }
    ] };
    const initial = planTaskObservations(request);
    expect(initial.gaps.slice(0, 6).map(({ legal_action }) => legal_action)).toMatchObject([
      { kind: "adjacent_turns", root_id: "carrier_a" },
      { kind: "bridge_recall", query_hint: "probe_one" },
      { kind: "bridge_recall", query_hint: "probe_two" },
      { kind: "adjacent_turns", root_id: "carrier_b" },
      { kind: "adjacent_turns", root_id: "carrier_c" },
      { kind: "bridge_recall", query_hint: "actor_a" }
    ]);
    const first = initial.gaps[0]!;
    const session = createTaskObservationSession({
      total_budget: 5, max_steps: 5, settled_action_keys: [first.action_key]
    });
    expect(planTaskObservations({ ...request, session }).gaps[0]?.legal_action)
      .toMatchObject({ kind: "adjacent_turns", root_id: "carrier_b" });
    expect(planTaskObservations({ ...request, session: { ...session, consecutive_local_steps: 0 } }).gaps[0]?.legal_action)
      .toMatchObject({ kind: "adjacent_turns", root_id: "carrier_b" });

    const advanced = advanceTaskObservationSession(createTaskObservationSession({ total_budget: 5, max_steps: 5 }), {
      action_key: first.action_key, action_kind: "adjacent_turns", cost: 1, outcome: "observed",
      newly_covered_bytes: 3, newly_admitted_count: 0
    });
    expect(advanced.consecutive_local_steps).toBe(1);
    expect(planTaskObservations({ ...request, session: advanced }).gaps.slice(0, 3).map(({ legal_action }) => legal_action))
      .toMatchObject([
        { kind: "bridge_recall", query_hint: "probe_one" },
        { kind: "bridge_recall", query_hint: "probe_two" },
        { kind: "adjacent_turns", root_id: "carrier_b" }
      ]);
  });

  it("counts settled collective reads while a join counterpart still needs discovery", () => {
    const contract: TaskContract = {
      ...contractFor({ kind: "open_qa" }), premise_goals: [
        { goal_id: "left", required_bindings: { actor: "actor_a" }, join_vars: ["item"] },
        {
          goal_id: "right", required_bindings: { actor: "actor_b" }, join_vars: ["item"],
          focus_tokens: ["catalogue"], predicate: "references inventory"
        }
      ]
    };
    const exposures = [
      makeExp("first", "Observed the entries."), makeExp("second", "Reported those records."),
      makeExp("third", "Noted these listings."), makeExp("right", "Recorded a separate entry.")
    ];
    const observations = exposures.map((exposure, index) => {
      const obs = admitObs(catWith(exposure, []), exposure.root_id, exposure.text);
      return index < 3 ? {
        ...obs, bindings: { actor: "actor_a", item: "entry-alpha" }, referent_resolution: "collective_or_deictic" as const
      } : { ...obs, bindings: { actor: "actor_b", item: "entry-bravo" } };
    });
    const input = { contract, observations, exposures };
    const reduction = reduceTaskEvidence(input);
    expect(reduction.evidence_synthesis.confirmed_component_count).toBeGreaterThan(0);
    expect(reduction.operand_gaps).toContainEqual(expect.objectContaining({
      kind: "missing_join_counterpart", goal_id: "right", bound_value: "entry-alpha"
    }));
    const request = { ...input, reduction, bridge_hints: ["probe_one", "probe_two", "probe_three"].map((probe) => ({
      query_hint: probe, bridge_tokens: [probe]
    })) };
    const initial = planTaskObservations(request);
    expect(initial.gaps.map(({ legal_action }) => legal_action)).toContainEqual({
      kind: "bridge_recall", query_hint: "entry alpha actor_b", bridge_tokens: ["entry", "alpha", "actor_b"]
    });
    const competing = (plan: typeof initial) => plan.gaps.filter(({ legal_action }) => legal_action.kind === "adjacent_turns" ||
      (legal_action.kind === "bridge_recall" && legal_action.query_hint.startsWith("probe_")));
    const first = competing(initial).slice(0, 2);
    expect(first.map(({ legal_action }) => legal_action)).toMatchObject([
      { kind: "bridge_recall", query_hint: "probe_one" }, { kind: "adjacent_turns", root_id: "first" }
    ]);
    const session = createTaskObservationSession({
      total_budget: 5, max_steps: 5, settled_action_keys: first.map(({ action_key }) => action_key)
    });
    expect(competing(planTaskObservations({ ...request, session })).map(({ legal_action }) => legal_action)).toMatchObject([
      { kind: "bridge_recall", query_hint: "probe_two" }, { kind: "bridge_recall", query_hint: "probe_three" },
      { kind: "adjacent_turns", root_id: "second" }, { kind: "adjacent_turns", root_id: "third" }
    ]);
  });

  it("ranks one open-discovery bridge above multiple unknown mentions on a shared carrier", () => {
    const carrier = makeExp("carrier_a", "Observed alpha, bravo, and charlie.");
    const confirmed = makeExp("carrier_b", "Observed delta.");
    const terms = ["alpha", "bravo", "charlie"];
    const catalog = catWith(carrier, terms);
    const observations = [
      ...terms.map((term) => admitObs(catalog, term, term, "unknown")),
      { ...admitObs(catWith(confirmed, ["delta"]), "delta", "delta"), canonical_key: "confirmed-delta" }
    ];
    const input = { contract: contractFor({ kind: "enumerate" }), observations, exposures: [carrier, confirmed] };
    const reduction = reduceTaskEvidence(input);
    const plan = planTaskObservations({
      ...input, reduction, unread_spans: [{ root_id: carrier.root_id, next_offset: carrier.end_byte }],
      bridge_hints: [{ query_hint: "probe_one", bridge_tokens: ["probe_one"] }]
    });
    expect(plan.gaps[0]?.legal_action).toMatchObject({ kind: "bridge_recall", query_hint: "probe_one" });
    expect(plan.gaps[1]).toMatchObject({
      legal_action: { kind: "open_at", root_id: carrier.root_id },
      cited_observation_ids: [...terms, "delta"]
    });
  });

  it("prioritizes a distinctive unread carrier after the targeted hint settles", () => {
    const exposure = makeExp("carrier_a", "Evidence for service_alpha.");
    const contract = { ...contractFor({ kind: "open_qa" }), query_tokens: ["service"] };
    const input = { contract, observations: [], exposures: [exposure] };
    const reduction = reduceTaskEvidence(input);
    const request = {
      ...input, reduction, unread_spans: [{ root_id: exposure.root_id, next_offset: exposure.end_byte }],
      bridge_hints: [{ query_hint: "target_probe", bridge_tokens: ["target_probe"] }], allow_open_scope_bridge: true
    };
    const first = planTaskObservations(request).gaps[0]!;
    expect(first.legal_action).toMatchObject({ kind: "bridge_recall", query_hint: "target_probe" });
    const session = createTaskObservationSession({
      total_budget: 5, max_steps: 5, settled_action_keys: [first.action_key]
    });
    expect(planTaskObservations({ ...request, session }).gaps.map(({ legal_action }) => legal_action)).toMatchObject([
      { kind: "open_at", root_id: "carrier_a", byte_offset: exposure.end_byte },
      { kind: "bridge_recall", query_hint: "service" }
    ]);
  });

  it("keeps distinct source pins actionable when their text and byte coordinates match", () => {
    const exposures = [
      makeExp("copy_a", "Observed item alpha", "d1", "R01"),
      makeExp("copy_b", "Observed item alpha", "d2", "R01"),
      makeExp("item_c", "Observed item gamma", "d3", "R01")
    ];
    const contract = { ...contractFor({ kind: "open_qa" }), query_tokens: ["observed"] };
    const input = { contract, observations: [], exposures };
    const reduction = reduceTaskEvidence(input);
    const unread_spans = exposures.map(({ root_id, end_byte }) => ({ root_id, next_offset: end_byte, has_next_turn: true }));
    const initial = planTaskObservations({ ...input, reduction, unread_spans });
    const firstCarrierActions = initial.gaps.filter(({ legal_action }) =>
      (legal_action.kind === "open_at" || legal_action.kind === "adjacent_turns") && legal_action.root_id === "copy_a");
    expect(firstCarrierActions).toHaveLength(2);
    const session = createTaskObservationSession({
      total_budget: 5, max_steps: 5, settled_action_keys: firstCarrierActions.map(({ action_key }) => action_key)
    });
    const next = planTaskObservations({ ...input, reduction, unread_spans: unread_spans.slice(1), session });
    expect(next.gaps.flatMap(({ legal_action }) => "root_id" in legal_action ? [legal_action.root_id] : []).sort())
      .toEqual(["copy_b", "copy_b", "item_c", "item_c"]);
  });

  it("keeps unbound directory lines scoped to their exact delivery slot", () => {
    const exposure = makeExp("carrier_a", "Observed alpha.");
    const obs = admitObs(catWith(exposure, ["alpha"]), "obs_a", "alpha", "unknown");
    const contract = { ...contractFor({ kind: "open_qa" }), query_tokens: ["service"] };
    const input = { contract, observations: [obs], exposures: [exposure] };
    const reduction = reduceTaskEvidence(input);
    const entry = { label: "R01", delivery_id: "delivery_a", line: "[R01] : Service alpha", opening_quote: "dir_line_1" };
    const initial = planTaskObservations({ ...input, reduction, directory_entries: [entry] });
    const opened = initial.gaps.find(({ legal_action }) => legal_action.kind === "open_directory_entry")!;
    expect(opened.legal_action).toMatchObject({ target: { delivery_id: "delivery_a", label: "R01" } });
    const session = createTaskObservationSession({ total_budget: 5, max_steps: 5, settled_action_keys: [opened.action_key] });
    const next = planTaskObservations({
      ...input, reduction, session, directory_entries: [
        entry,
        { label: "R02", delivery_id: "delivery_b", line: " Ｒ０２ | SERVICE ALPHA " },
        { ...entry, label: "R03", delivery_id: "delivery_b", line: "Service bravo" },
        { ...entry, label: "R04", delivery_id: "delivery_c", workspace_id: "workspace_b" }
      ]
    });
    expect(next.gaps.flatMap(({ legal_action }) => legal_action.kind === "open_directory_entry" ? [legal_action.label] : []).sort())
      .toEqual(["R02", "R03", "R04"]);
  });

  it("keeps directory lines with equal statement IDs actionable at separate unbound slots", () => {
    const exposure = makeExp("carrier_a", "Observed alpha.");
    const contract = { ...contractFor({ kind: "open_qa" }), query_tokens: ["service"] };
    const input = { contract, observations: [], exposures: [exposure] };
    const reduction = reduceTaskEvidence(input);
    const entry = {
      label: "R01", delivery_id: "delivery_a", line: "Service alpha", statement_ids: ["stmt_1", "stmt_2"]
    };
    const initial = planTaskObservations({ ...input, reduction, directory_entries: [entry] });
    const session = createTaskObservationSession({
      total_budget: 5, max_steps: 5, settled_action_keys: [initial.gaps[0]!.action_key]
    });
    const plan = planTaskObservations({
      ...input, reduction, session, directory_entries: [
        entry,
        { ...entry, label: "R02", delivery_id: "delivery_b", line: "Service bravo", statement_ids: [" stmt_2 ", "stmt_1", "stmt_2"] },
        { ...entry, label: "R03", delivery_id: "delivery_b", statement_ids: ["stmt_3"] }
      ]
    });
    expect(plan.gaps.flatMap(({ legal_action }) => legal_action.kind === "open_directory_entry" ? [legal_action.label] : []).sort())
      .toEqual(["R02", "R03"]);
  });

  it("keeps unbound directory clues actionable when quotes match text from an exposed source", () => {
    const exposure = makeExp("carrier_a", "Header. A service record references the same prior statement. Footer.");
    const contract = { ...contractFor({ kind: "open_qa" }), query_tokens: ["service"] };
    const input = { contract, observations: [], exposures: [exposure] };
    const reduction = reduceTaskEvidence(input);
    const entry = {
      label: "R01", delivery_id: "delivery_a", line: "Service alpha",
      opening_quote: " Ａ SERVICE RECORD\n  REFERENCES THE SAME PRIOR STATEMENT "
    };
    const plan = planTaskObservations({
      ...input, reduction, directory_entries: [
        entry,
        { ...entry, label: "R02", line: "Service bravo", opening_quote: "service record" },
        { ...entry, label: "R03", workspace_id: "workspace_b" }
      ]
    });
    expect(plan.residual_horizon.settled_action_keys).toEqual([]);
    expect(plan.gaps.flatMap(({ legal_action }) => legal_action.kind === "open_directory_entry" ? [legal_action.label] : []).sort())
      .toEqual(["R01", "R02", "R03"]);
  });

  it("prioritizes a grounded carrier boundary at the exact unread offset", () => {
    const exposure = { ...makeExp("state_x", "Observed item alpha", "d1", "R01"), more_after: true };
    const obs = admitObs(catWith(exposure, []), "boundary", exposure.text);
    const contract = contractFor({ kind: "exact_count" });
    const input = { contract, observations: [obs], exposures: [exposure] };
    const reduction = reduceTaskEvidence(input);
    expect(reduction.operand_gaps).toContainEqual(expect.objectContaining({
      kind: "truncated_carrier_boundary", observation_id: "boundary", direction: "after"
    }));
    expect(planTaskObservations({ ...input, reduction }).gaps[0]).toMatchObject({
      cited_observation_ids: ["boundary"],
      legal_action: { kind: "open_at", root_id: exposure.root_id, byte_offset: exposure.end_byte }
    });
  });

  it.each([0, 1])("interleaves unique carrier reads and bridge hints after %i local steps", (localSteps) => {
    const exposures = ["first", "second"].map((id) => ({ ...makeExp(id, `Observed fragment ${id}`), more_after: true }));
    const observations = [0, 1, 1].map((index, id) => {
      const exposure = exposures[index]!;
      return admitObs(catWith(exposure, []), `fragment-${id}`, exposure.text);
    });
    const input = { contract: contractFor({ kind: "exact_count" }), observations, exposures };
    const session = { ...createTaskObservationSession({ total_budget: 5, max_steps: 5 }), consecutive_local_steps: localSteps };
    const plan = planTaskObservations({
      ...input, session, reduction: reduceTaskEvidence(input),
      bridge_hints: [{ query_hint: "independent_probe", bridge_tokens: ["independent_probe"] }]
    });
    const first = { legal_action: { kind: "open_at", root_id: "first" } };
    const second = { legal_action: { kind: "open_at", root_id: "second" }, cited_observation_ids: ["fragment-1", "fragment-2"] };
    const bridge = { legal_action: { kind: "bridge_recall", query_hint: "independent_probe" } };
    expect(plan.gaps.slice(0, 3)).toMatchObject(localSteps === 0 ? [first, bridge, second] : [bridge, first, second]);
  });

  it("interleaves open-discovery bridge hints with diminishing join-counterpart probes on one goal", () => {
    const exp = makeExp("e1", "actor_a observed alpha, bravo, and charlie.");
    const cat = catWith(exp, ["alpha", "bravo", "charlie"]);
    const contract: TaskContract = {
      ...contractFor({ kind: "enumerate" }),
      premise_goals: [
        { goal_id: "g1", required_bindings: { actor: "actor_a" }, join_vars: ["entity"] },
        { goal_id: "g2", required_bindings: { actor: "actor_b" }, join_vars: ["entity"] }
      ]
    };
    const observations = ["alpha", "bravo"].map((term, i) => ({
      ...admitObs(cat, `o-a${i}`, term), bindings: { actor: "actor_a", entity: `item-${term}` }
    }));
    const reduction = reduceTaskEvidence({ contract, observations, exposures: [exp] });
    const request = {
      contract, reduction, observations, exposures: [exp],
      bridge_hints: [
        { query_hint: "facet_one", bridge_tokens: ["facet_one"] },
        { query_hint: "facet_two", bridge_tokens: ["facet_two"] }
      ]
    };
    const initial = planTaskObservations(request);
    expect(initial.gaps.slice(0, 5).map(({ legal_action }) => legal_action)).toMatchObject([
      { kind: "bridge_recall", query_hint: "facet_one" },
      { kind: "bridge_recall", query_hint: "actor_b" },
      { kind: "bridge_recall", bridge_tokens: expect.arrayContaining(["actor_b", "item", "alpha"]) },
      { kind: "bridge_recall", query_hint: "facet_two" },
      { kind: "bridge_recall", bridge_tokens: expect.arrayContaining(["actor_b", "item", "bravo"]) }
    ]);
  });
});
