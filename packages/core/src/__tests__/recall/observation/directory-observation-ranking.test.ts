import {
  SourceSemanticResourceLedger,
  type PackCandidatePassage,
  type SourceExposureDescriptor,
  type TaskContract
} from "@do-soul/alaya-protocol";
import { describe, expect, it } from "vitest";
import {
  admitGroundedObservation,
  admitGroundedObservations,
  advanceTaskObservationSession,
  createTaskObservationSession,
  planTaskObservations,
  reduceTaskEvidence,
  requireHostSpan,
  selectJointIntervalUnionPack
} from "../../../index.js";
import { admitObs, catWith, contractFor, makeExp } from "./task-selector-fixtures.js";

describe("directory and local observation ranking", () => {
  it("ranks 60159905 directory separators by local-corpus IDF: R22 then R20", () => {
    const fillers = Array.from({ length: 9 }, (_, i) => makeExp(`p1-${i}`, `User: I want to go to a gathering ${i}.`, `del-p1-${i}`, `P${i}`));
    const r02 = makeExp("p1-r02", "User: I want to go to a dinner. At Alex place yesterday we had a potluck, and at Mike place I want to go to a BBQ and football.", "del-r02", "R02");
    const exposures = [...fillers, r02];
    const cat = catWith(r02, ["Alex place yesterday", "yesterday", "Mike place I want to go to a BBQ and football"]);
    const alexRes = admitGroundedObservation(cat, {
      observation_id: "ev-alex", task_revision: "rev-plan", root_id: r02.root_id, source_version: r02.source_version, content_digest: r02.content_digest,
      mention_span_id: requireHostSpan(cat, "Alex place yesterday").span_id, canonical_key: "dinner-party-alex",
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "interval", start_iso: "2023-05-20T00:00:00Z", end_iso: "2023-05-20T23:59:59Z", time_span_id: requireHostSpan(cat, "yesterday").span_id }
    });
    const mikeRes = admitGroundedObservation(cat, {
      observation_id: "ev-mike", task_revision: "rev-plan", root_id: r02.root_id, source_version: r02.source_version, content_digest: r02.content_digest,
      mention_span_id: requireHostSpan(cat, "Mike place I want to go to a BBQ and football").span_id,
      canonical_key: "dinner-party-mike", compatibility_keys: ["Mike", "BBQ", "football"],
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    });
    if (alexRes.status !== "admitted" || mikeRes.status !== "admitted") throw new Error("admit failed");
    const alexObs = alexRes.observation, mikeObs = mikeRes.observation;
    if (alexObs.temporal_reading.kind !== "interval") throw new Error("expected dated alex");
    const contract: TaskContract = {
      ...contractFor({ kind: "exact_count" }),
      query_tokens: ["attended", "dinner", "party", "parties"],
      temporal_requirement: { kind: "within_window", start_iso: "2023-05-01T00:00:00Z", end_iso: "2023-05-31T23:59:59Z", interpretation_clock: "2023-05-31T23:59:59Z" }
    };
    const dir = [
      { label: "R11", delivery_id: "del-r11", line: "I want to go to a dinner parties at Sarah place undated" },
      { label: "R12", delivery_id: "del-r12", line: "games trivia board" },
      { label: "R20", delivery_id: "del-r20", line: "attended dinner party Italian feast at Sarah place last week" },
      { label: "R22", delivery_id: "del-r22", line: "BBQ football at Mike place two weeks ago" }
    ];
    const red1 = reduceTaskEvidence({ contract, observations: [alexObs, mikeObs], exposures, directory_entries: dir });
    const plan1 = planTaskObservations({ contract, reduction: red1, observations: [alexObs, mikeObs], exposures, directory_entries: dir });
    expect(plan1.gaps[0]?.missing_distinction).toBe("temporal_qualification");
    expect(plan1.gaps[0]?.legal_action).toMatchObject({ kind: "open_directory_entry", label: "R22" });
    const sess = advanceTaskObservationSession(
      createTaskObservationSession({ total_budget: 10, max_steps: 5 }),
      { action_key: plan1.gaps[0]!.action_key, cost: 1, outcome: "observed" }
    );
    const mikeDated = { ...mikeObs, temporal_reading: { kind: "interval" as const, start_iso: "2023-05-07T00:00:00Z", end_iso: "2023-05-07T23:59:59Z", time_span: alexObs.temporal_reading.time_span } };
    const red2 = reduceTaskEvidence({ contract, observations: [alexObs, mikeDated], exposures, directory_entries: dir });
    const plan2 = planTaskObservations({ contract, reduction: red2, observations: [alexObs, mikeDated], exposures, directory_entries: dir, session: sess });
    expect(plan2.gaps[0]?.legal_action).toMatchObject({ kind: "open_directory_entry", label: "R20" });
  });

  it("60159905: grounds disjoint temporal spans, ranks R23 then R18, and windows multi-KB opens into the 1093 B pack", () => {
    const padTo = (prefix: string, total: number): string => prefix + "x".repeat(Math.max(0, total - Buffer.byteLength(prefix, "utf8")));
    const r02Text = "At Alex's place yesterday we had a potluck, and also at Mike's place I want to go to a BBQ and football. I've also had a great experience with BBQ.";
    const r02 = makeExp("p1-r02", padTo(r02Text, 485), "del-r02", "R02");
    const page1 = [
      makeExp("p1-r01", "User: We planned a costume party with neighbors.", "del-r01", "R01"),
      r02,
      makeExp("p1-r03", padTo("User: We hosted a huge birthday party with games and cake. ", 2052), "del-r03", "R03"),
      makeExp("p1-r04", "User: Another block party recap from last summer.", "del-r04", "R04"),
      makeExp("p1-r05", "User: Office party notes and seating chart.", "del-r05", "R05"),
      makeExp("p1-r06", "User: Graduation party photos from the backyard.", "del-r06", "R06"),
      makeExp("p1-r07", "User: Housewarming party playlist drafts.", "del-r07", "R07"),
      makeExp("p1-r08", "User: Holiday party shopping list.", "del-r08", "R08"),
      makeExp("p1-r09", "User: Surprise party invitation wording.", "del-r09", "R09"),
      makeExp("p1-r10", "User: Family reunion party at the lake house.", "del-r10", "R10")
    ];
    const cat = catWith(r02, ["Alex's place yesterday", "yesterday", "and also at Mike's place", "I want to go to a BBQ and football"]);
    const temporal = {
      kind: "interval" as const, start_iso: "2023-05-20T00:00:00Z", end_iso: "2023-05-20T23:59:59Z",
      time_span_id: requireHostSpan(cat, "Alex's place yesterday").span_id, caller_time_quote: "yesterday"
    };
    const baseObs = {
      task_revision: "rev-plan", root_id: r02.root_id, source_version: r02.source_version, content_digest: r02.content_digest,
      subject_match: "true" as const, category_match: "true" as const, realization_state: "realized_current" as const
    };
    const batch = admitGroundedObservations(cat, [
      { ...baseObs, observation_id: "ev-alex", mention_span_id: requireHostSpan(cat, "Alex's place yesterday").span_id, canonical_key: "dinner-alex", temporal_reading: temporal },
      {
        ...baseObs, observation_id: "ev-mike", mention_span_id: requireHostSpan(cat, "I want to go to a BBQ and football").span_id,
        canonical_key: "dinner-mike", compatibility_keys: ["Mike", "BBQ", "football"], temporal_reading: temporal
      }
    ]);
    const alexObs = batch.admitted.find((o) => o.observation_id === "ev-alex");
    const mikeObs = batch.admitted.find((o) => o.observation_id === "ev-mike");
    if (alexObs === undefined || mikeObs === undefined) throw new Error("admit failed");
    expect(alexObs.temporal_reading.kind).toBe("interval");
    expect(mikeObs.temporal_reading.kind).toBe("undated");
    const quoteBatch = admitGroundedObservations(cat, [{
      ...baseObs, observation_id: "ev-mike-quote", mention_span_id: requireHostSpan(cat, "I want to go to a BBQ and football").span_id,
      canonical_key: "dinner-mike", compatibility_keys: ["Mike", "BBQ"],
      temporal_reading: {
        kind: "interval", start_iso: "2023-05-20T00:00:00Z", end_iso: "2023-05-20T23:59:59Z",
        time_span_id: requireHostSpan(cat, "and also at Mike's place").span_id, caller_time_quote: "yesterday"
      }
    }]);
    expect(quoteBatch.admitted[0]?.temporal_reading.kind).toBe("undated");

    const contract: TaskContract = {
      ...contractFor({ kind: "exact_count" }),
      query_tokens: ["attended", "dinner", "party", "parties"],
      temporal_requirement: { kind: "within_window", start_iso: "2023-05-01T00:00:00Z", end_iso: "2023-05-31T23:59:59Z", interpretation_clock: "2023-05-31T23:59:59Z" }
    };
    const dir = [
      { label: "R11", delivery_id: "del-r11", line: "I want to go to a dinner parties at Sarah place undated" },
      { label: "R12", delivery_id: "del-r12", line: "games trivia board" },
      { label: "R13", delivery_id: "del-r13", line: "library card renewal reminder" },
      { label: "R14", delivery_id: "del-r14", line: "gift ideas for the office party" },
      { label: "R15", delivery_id: "del-r15", line: "gifts for my party" },
      { label: "R16", delivery_id: "del-r16", line: "Looking for recipes for my party at the hall" },
      { label: "R17", delivery_id: "del-r17", line: "commute delay on the north line" },
      { label: "R18", delivery_id: "del-r18", line: "I'm looking for some Italian recipe ideas for a dinner party I'm hosting soon. I attended a lovely Italian feast at Sarah's place last week" },
      { label: "R19", delivery_id: "del-r19", line: "neighborhood watch party flyer" },
      { label: "R20", delivery_id: "del-r20", line: "plumbing quote for the downstairs sink" },
      { label: "R21", delivery_id: "del-r21", line: "many people have i been in the store today looking around" },
      { label: "R22", delivery_id: "del-r22", line: "yoga class waitlist update" },
      { label: "R23", delivery_id: "del-r23", line: "Do you have any BBQ recipe ideas. I've also had a great experience with a BBQ two weeks ago at Mike's place." },
      { label: "R24", delivery_id: "del-r24", line: "school party volunteer signup" },
      { label: "R25", delivery_id: "del-r25", line: "book club party snacks" },
      { label: "R26", delivery_id: "del-r26", line: "hardware store paint samples" },
      { label: "R27", delivery_id: "del-r27", line: "beach trip with Rachel and Mike" },
      { label: "R28", delivery_id: "del-r28", line: "potluck party dietary notes" },
      { label: "R29", delivery_id: "del-r29", line: "retirement party card list" },
      { label: "R30", delivery_id: "del-r30", line: "tailgate party parking pass" },
      { label: "R31", delivery_id: "del-r31", line: "dentist appointment reminder" },
      { label: "R32", delivery_id: "del-r32", line: "block party rain plan" }
    ];
    expect(page1.length + dir.length).toBe(32);
    const red1 = reduceTaskEvidence({ contract, observations: [alexObs, mikeObs], exposures: page1, directory_entries: dir });
    const plan1 = planTaskObservations({ contract, reduction: red1, observations: [alexObs, mikeObs], exposures: page1, directory_entries: dir });
    expect(plan1.gaps[0]?.legal_action).toMatchObject({ kind: "open_directory_entry", label: "R23" });

    const r23User = "Do you have any BBQ recipe ideas. I've also had a great experience with a BBQ two weeks ago at Mike's place.";
    const r23Open = makeExp("open-r23", padTo(`User: ${r23User}\nAssistant: `, 2687), "del-r23", "R23");
    const r23Cat = catWith(r23Open, ["BBQ two weeks ago at Mike's place", "two weeks ago"]);
    const mikeDatedRes = admitGroundedObservation(r23Cat, {
      observation_id: "ev-mike-dated", task_revision: "rev-plan", root_id: r23Open.root_id,
      source_version: r23Open.source_version, content_digest: r23Open.content_digest,
      mention_span_id: requireHostSpan(r23Cat, "BBQ two weeks ago at Mike's place").span_id,
      canonical_key: "dinner-mike", compatibility_keys: ["Mike", "BBQ"],
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2023-05-07T00:00:00Z", end_iso: "2023-05-07T23:59:59Z",
        time_span_id: requireHostSpan(r23Cat, "BBQ two weeks ago at Mike's place").span_id, caller_time_quote: "two weeks ago"
      }
    });
    if (mikeDatedRes.status !== "admitted") throw new Error(mikeDatedRes.reason);
    const sess = advanceTaskObservationSession(
      createTaskObservationSession({ total_budget: 10, max_steps: 5 }),
      { action_key: plan1.gaps[0]!.action_key, cost: 1, outcome: "observed" }
    );
    const opened = [...page1, r23Open];
    const red2 = reduceTaskEvidence({
      contract, observations: [alexObs, mikeObs, mikeDatedRes.observation], exposures: opened, directory_entries: dir
    });
    const plan2 = planTaskObservations({
      contract, reduction: red2, observations: [alexObs, mikeObs, mikeDatedRes.observation],
      exposures: opened, directory_entries: dir, session: sess
    });
    const plan2Top = plan2.gaps[0]?.legal_action;
    expect(plan2Top && plan2Top.kind === "open_directory_entry" ? plan2Top.label : undefined).toBe("R18");

    const r18User = "I'm looking for some Italian recipe ideas for a dinner party I'm hosting soon. I attended a lovely Italian feast at Sarah's place last week.";
    const r18Open = makeExp("open-r18", padTo(`User: ${r18User}\nAssistant: `, 2449), "del-r18", "R18");
    const r18Cat = catWith(r18Open, ["Italian feast at Sarah's place last week", "last week"]);
    const sarahRes = admitGroundedObservation(r18Cat, {
      observation_id: "ev-sarah", task_revision: "rev-plan", root_id: r18Open.root_id,
      source_version: r18Open.source_version, content_digest: r18Open.content_digest,
      mention_span_id: requireHostSpan(r18Cat, "Italian feast at Sarah's place last week").span_id,
      canonical_key: "dinner-sarah", subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2023-05-24T00:00:00Z", end_iso: "2023-05-24T23:59:59Z",
        time_span_id: requireHostSpan(r18Cat, "Italian feast at Sarah's place last week").span_id, caller_time_quote: "last week"
      }
    });
    if (sarahRes.status !== "admitted") throw new Error(sarahRes.reason);
    expect(Buffer.byteLength(r02.text, "utf8")).toBe(485);
    expect(Buffer.byteLength(r18Open.text, "utf8")).toBe(2449);
    expect(Buffer.byteLength(r23Open.text, "utf8")).toBe(2687);
    const toCand = (exp: SourceExposureDescriptor, pos: number, cid: string): PackCandidatePassage => ({
      candidate_id: cid, root_id: exp.root_id, source_version: exp.source_version, content_digest: exp.content_digest,
      label: exp.delivery_slot?.label,
      intervals: [{ root_id: exp.root_id, source_version: exp.source_version, content_digest: exp.content_digest, start_byte: exp.start_byte, end_byte: exp.end_byte }],
      unlocked_component_ids: [], obligation_ids: [], access_position: pos
    });
    const packed = selectJointIntervalUnionPack({
      candidates: [toCand(r02, 0, "R02"), toCand(r18Open, 1, "R18"), toCand(r23Open, 2, "R23")],
      max_slots: 3, max_source_bytes: 1093,
      task_context: {
        contract, observations: [alexObs, mikeObs, mikeDatedRes.observation, sarahRes.observation],
        exposures: [r02, r18Open, r23Open], catalogs: [cat, r18Cat, r23Cat], max_window_bytes: 400
      },
      meter: new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 })
    });
    expect(packed.selected_candidate_ids).toEqual(["R02", "R18", "R23"]);
    expect(packed.total_interval_union_bytes).toBeLessThanOrEqual(1093);
    expect(packed.projected_windows?.R18?.text).toEqual(expect.any(String));
    expect(packed.projected_windows?.R23?.text).toEqual(expect.any(String));
    expect(Buffer.byteLength(packed.projected_windows?.R18?.text ?? "", "utf8")).toBeLessThan(400);
    expect(Buffer.byteLength(packed.projected_windows?.R23?.text ?? "", "utf8")).toBeLessThan(400);
  });

  it("scores unread_spans open_at/adjacent_turns by IDF, preserves single digits, and keeps Theorem 6(3) tier order", () => {
    const fillers = Array.from({ length: 5 }, (_, i) => makeExp(`r-uf-${i}`, `melanie daily note ${i}`, `del-uf-${i}`, `U${i}`));
    const expMatch = makeExp("r-trunc-hit", "Our pets have cute names", "del-hit", "R01"), expZero = makeExp("r-trunc-miss", "Weather forecast sunny skies", "del-miss", "R02"), expAdj = makeExp("r-adj-hit", "Do your pets have names?", "del-adj", "R03");
    const dir = [{ label: "D-low", delivery_id: "del-dlow", line: "pets" }, { label: "D-mel", delivery_id: "del-dmel", line: "melanie talked about her weekend" }];
    const c1: TaskContract = { ...contractFor({ kind: "exact_count" }), query_tokens: ["pets", "names"] };
    const p1 = planTaskObservations({ contract: c1, reduction: reduceTaskEvidence({ contract: c1, observations: [] }), observations: [], exposures: [...fillers, expMatch, expZero], directory_entries: dir, unread_spans: [{ root_id: "r-trunc-hit", next_offset: expMatch.end_byte }, { root_id: "r-trunc-miss", next_offset: expZero.end_byte }] });
    expect(p1.gaps.map((g) => g.legal_action.kind)).toEqual(["open_at", "open_directory_entry"]);
    expect(p1.gaps[0]?.legal_action).toMatchObject({ kind: "open_at", root_id: "r-trunc-hit", byte_offset: expMatch.end_byte });
    const c2: TaskContract = { ...contractFor({ kind: "exact_count" }), query_tokens: ["melanie", "pets", "names"] };
    const p2 = planTaskObservations({ contract: c2, reduction: reduceTaskEvidence({ contract: c2, observations: [] }), observations: [], exposures: [...fillers, expAdj, expZero], directory_entries: [dir[1]!], unread_spans: [{ root_id: "r-adj-hit", next_offset: -1, has_next_turn: true }] });
    expect(p2.gaps.slice(0, 2).map((g) => g.legal_action)).toMatchObject([{ kind: "adjacent_turns", root_id: "r-adj-hit", adjacent_turns: 2 }, { kind: "open_directory_entry", label: "D-mel" }]);
    const disqObs = admitObs(catWith(expAdj, ["pets"]), "obs-disq", "pets", "false");
    expect(planTaskObservations({ contract: c2, reduction: reduceTaskEvidence({ contract: c2, observations: [disqObs] }), observations: [disqObs], exposures: [...fillers, expAdj, expZero], unread_spans: [{ root_id: "r-adj-hit", next_offset: -1, has_next_turn: true }] }).gaps.some((g) => g.legal_action.kind === "adjacent_turns")).toBe(false);

    const numContract: TaskContract = { ...contractFor({ kind: "exact_count" }), query_tokens: ["caroline", "move", "from", "4", "years", "ago"] };
    const numPlan = planTaskObservations({ contract: numContract, reduction: reduceTaskEvidence({ contract: numContract, observations: [] }), observations: [], exposures: [makeExp("r-num", "caroline daily note", "del-num", "R01")], directory_entries: [{ label: "D-move", delivery_id: "del-move", line: "quick move across town" }, { label: "D-4yr", delivery_id: "del-4yr", line: "4 years, since I moved from my home country" }] });
    expect(numPlan.gaps[0]?.legal_action).toMatchObject({ kind: "open_directory_entry", label: "D-4yr" });
    expect(numPlan.gaps[0]?.legal_action.kind === "open_directory_entry" ? numPlan.gaps[0].legal_action.matched_tokens : []).toContain("4");

    const carFillers = Array.from({ length: 4 }, (_, i) => makeExp(`r-b-${i}`, `caroline chat ${i}`, `del-bf-${i}`, `B${i}`)), expCar = makeExp("r-car", "caroline mentioned something important", "del-car", "C0"), catCar = catWith(expCar, ["something important"]);
    const carRes = admitGroundedObservation(catCar, { observation_id: "obs-car", task_revision: "rev-plan", root_id: expCar.root_id, source_version: expCar.source_version, content_digest: expCar.content_digest, mention_span_id: requireHostSpan(catCar, "something important").span_id, canonical_key: "caroline", compatibility_keys: ["home-country"], subject_match: "true", category_match: "unknown", realization_state: "realized_current", temporal_reading: { kind: "undated" } });
    if (carRes.status !== "admitted") throw new Error(carRes.reason);
    const carContract: TaskContract = { ...contractFor({ kind: "exact_count" }), query_tokens: ["caroline"] };
    const carDir = [{ label: "D-car-1", delivery_id: "del-d1", line: "caroline hobby update" }, { label: "D-other-1", delivery_id: "del-d2", line: "unrelated weather note" }, { label: "D-other-2", delivery_id: "del-d3", line: "unrelated grocery list" }];
    const carPlan = planTaskObservations({ contract: carContract, reduction: reduceTaskEvidence({ contract: carContract, observations: [carRes.observation], exposures: [...carFillers, expCar], directory_entries: carDir }), observations: [carRes.observation], exposures: [...carFillers, expCar], directory_entries: carDir });
    expect(carPlan.gaps[0]?.legal_action).toMatchObject({ kind: "bridge_recall", bridge_tokens: expect.arrayContaining(["home", "country"]) });
    if (carPlan.gaps[0]?.legal_action.kind === "bridge_recall") expect(carPlan.gaps[0].legal_action.bridge_tokens.slice(0, 2)).toEqual(["home", "country"]);
    expect(carPlan.gaps[1]?.legal_action).toMatchObject({ kind: "open_directory_entry", label: "D-car-1" });
  });
});
