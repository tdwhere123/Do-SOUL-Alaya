import { SourceSemanticResourceLedger, type PackCandidatePassage } from "@do-soul/alaya-protocol";
import { expect, it } from "vitest";
import { reduceTaskEvidence, selectJointIntervalUnionPack } from "../../../index.js";
import { mergePhysicalCoverage, mergeVersionedPhysicalIntervals, uncoveredPhysicalBytes } from "../../../recall/observation/physical-interval-coverage.js";
import { planTaskObservations } from "../../../recall/observation/task-gap-operator.js";
import { settleFinalObservationDelivery } from "../../../recall/observation/task-navigation-settlement.js";
import { advanceTaskObservationSession, createTaskObservationSession } from "../../../recall/observation/task-observation-session.js";
import { contractFor, makeExp } from "./task-selector-fixtures.js";

const anchor = makeExp("anchor", "brass inventory?");
const { workspace_id, source_version, content_digest } = anchor;
const pin = { workspace_id, source_version, content_digest, root_id: anchor.root_id };
const contract = { ...contractFor({ kind: "open_qa" }), query_tokens: ["brass"] };
const interval = (start_byte: number, end_byte: number) => ({ ...pin, start_byte, end_byte });
const union = (...intervals: ReturnType<typeof interval>[]) => mergeVersionedPhysicalIntervals(intervals);
const meter = () => new SourceSemanticResourceLedger({ work_units: 10_000, memory_bytes: 100_000 });

it("credits only decoded bytes outside the caller and incumbent unions", () => {
  const baseline = mergePhysicalCoverage(union(interval(145, 165)), [interval(0, 155)]);
  const progress = (intervals: ReturnType<typeof union>) => ({ intervals, observations: new Set<string>() });
  const covered = progress(union(interval(6, 155)));
  const novel = progress(union(interval(100, 170), interval(166, 200)));
  expect(uncoveredPhysicalBytes(covered.intervals, baseline)).toBe(0);
  expect(uncoveredPhysicalBytes(novel.intervals, baseline)).toBe(35);
  const attempted = [
    { action_key: "failed", cost: 3, outcome: "read_failed" },
    { action_key: "covered", cost: 3, outcome: "observed" },
    { action_key: "novel", cost: 3, outcome: "resource_limited" }
  ] as const;
  const session = attempted.reduce(advanceTaskObservationSession,
    createTaskObservationSession({ total_budget: 12, max_steps: 3, finalization_reserve: 3 }));
  const final = settleFinalObservationDelivery(session, progress(baseline), [
    { action_key: "covered", outcome: "observed", progress: covered },
    { action_key: "novel", outcome: "resource_limited", progress: novel }
  ], progress(union(interval(100, 175))), meter());
  expect(final.session).toMatchObject({
    spent_budget: 9, remaining_steps: 0, resource_limited: true, failed_action_keys: ["failed"],
    zero_gain_action_keys: ["covered"], delivered_action_gains: [{ action_key: "novel", covered_bytes: 10, admitted_observations: 0 }]
  });
  expect(final.session.settled_action_keys).not.toContain("novel");
});

it("ranks a genuinely novel fitted candidate ahead of a covered sub-slice", () => {
  const candidate = (id: string, range: ReturnType<typeof interval>, access_position: number): PackCandidatePassage => ({
    root_id: pin.root_id, source_version, content_digest,
    candidate_id: id, intervals: [range], obligation_ids: [], unlocked_component_ids: [], access_position
  });
  // Both representations are from the same source and compete for the same slot.
  const covered = candidate("covered", interval(6, 155), 0);
  const novel = candidate("novel", interval(155, 165), 1);
  const selected = selectJointIntervalUnionPack({
    candidates: [covered, novel], max_slots: 1, max_source_bytes: 155,
    task_context: { contract, observations: [], discovery_baseline: union(interval(0, 155)),
      root_retention_priority: new Map([[pin.root_id, 10]]) },
    fit_pack: () => true, meter: meter()
  });
  expect(selected.selected_candidate_ids).toEqual(["novel"]);
});

it("drops a covered opening and keeps the covered anchor's adjacent action", () => {
  const alternate = { ...pin, root_id: "alternate" };
  const opening = { pin: alternate, start_byte: 0, end_byte: 155 };
  const plan = planTaskObservations({
    contract, reduction: reduceTaskEvidence({ contract, observations: [] }), observations: [], exposures: [anchor],
    caller_coverage: [interval(0, 155), { ...alternate, start_byte: 0, end_byte: 155 }],
    unread_spans: [{ ...pin, next_offset: 6, has_prev_turn: true }],
    directory_entries: [
      { label: "R02", line: "brass inventory covered", delivery_id: "delivery", workspace_id, opening },
      { label: "R03", line: "brass inventory unread", delivery_id: "delivery", workspace_id,
        opening: { ...opening, pin: { ...alternate, source_version: "new-version" } } }
    ]
  });
  expect(plan.gaps.map(({ legal_action }) => legal_action)).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: "adjacent_turns", adjacent_turns: 2, adjacent_window: "byte_budget", byte_budget: 1_536 }),
    expect.objectContaining({ kind: "open_directory_entry", label: "R03" })
  ]));
  expect(plan.gaps.map(({ legal_action }) => legal_action)).not.toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: "open_directory_entry", label: "R02" })
  ]));
  expect(plan.gaps.some(({ legal_action }) => legal_action.kind === "open_at")).toBe(false);
});

it("authorizes unbound local actions only on a distinctive query match", () => {
  const matched = makeExp("matched", "User: The porcelain glaze is");
  const unrelated = makeExp("unrelated", "User: The shelf is");
  const contract = { ...contractFor({ kind: "open_qa" }), query_tokens: ["user", "the", "porcelain", "glaze"] };
  const exposures = [matched, unrelated];
  const { gaps } = planTaskObservations({
    contract, reduction: reduceTaskEvidence({ contract, observations: [] }), observations: [], exposures,
    unread_spans: exposures.map((exposure) => ({
      root_id: exposure.root_id, workspace_id: exposure.workspace_id, source_version: exposure.source_version,
      content_digest: exposure.content_digest, next_offset: exposure.end_byte, has_next_turn: true
    }))
  });
  expect(gaps.map(({ legal_action }) => legal_action)).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: "open_at", root_id: "matched" }),
    expect.objectContaining({ kind: "adjacent_turns", root_id: "matched" })
  ]));
  expect(gaps.every(({ legal_action }) => !("root_id" in legal_action) || legal_action.root_id !== "unrelated")).toBe(true);
});

it("authorizes the same local actions when a distinctive morphological hit changes position", () => {
  const contract = { ...contractFor({ kind: "open_qa" }), query_tokens: ["painted"] };
  const neighbors = Array.from({ length: 5 }, (_, index) => makeExp(`common-${index}`, "paint supplies"));
  const actions = (text: string) => {
    const anchor = makeExp("room", text);
    return planTaskObservations({
      contract, reduction: reduceTaskEvidence({ contract, observations: [] }), observations: [],
      exposures: [anchor, ...neighbors],
      unread_spans: [{ ...anchor, next_offset: anchor.end_byte, has_next_turn: true }]
    }).gaps.map(({ legal_action }) => legal_action);
  };
  const early = actions("painted paint");
  expect(early.map(({ kind }) => kind).sort()).toEqual(["adjacent_turns", "open_at"]);
  expect(actions("paint painted")).toEqual(early);
  expect(actions("paint painter")).toEqual(early);
});
