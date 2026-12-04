import { SourceSemanticResourceLedger, type GapLegalAction, type PackCandidatePassage } from "@do-soul/alaya-protocol";
import { expect, it } from "vitest";
import { planTaskObservations, reduceTaskEvidence, selectJointIntervalUnionPack } from "../../../index.js";
import { mergeVersionedPhysicalIntervals } from "../../../recall/observation/physical-interval-coverage.js";
import { quoteObservationAction, type ActionCostQuoteOverride, type ActionCostQuoteProvider } from "../../../recall/observation/task-action-cost-quote.js";
import { pickNextObservationAction } from "../../../recall/observation/task-observation-loop.js";
import { createTaskObservationSession } from "../../../recall/observation/task-observation-session.js";
import type { TaskEvidenceWorkCounters } from "../../../recall/observation/task-evidence-work-counters.js";
import { admitObs, catWith, contractFor, makeExp } from "./task-selector-fixtures.js";

const exposure = { ...makeExp("recipe-root", "Nate made coconut milk ice cream."), more_after: true };
const { workspace_id, root_id, source_version, content_digest, end_byte } = exposure;
const pin = { workspace_id, root_id, source_version, content_digest };
const observations = [admitObs(catWith(exposure, []), "ice-cream", exposure.text)];
const contract = contractFor({ kind: "exact_count" });
const exposures = [exposure];
const reduction = reduceTaskEvidence({ contract, observations, exposures });
const bridge_hints = [{ query_hint: "independent probe", bridge_tokens: ["independent", "probe"] }];
const action: GapLegalAction = { kind: "open_at", root_id, byte_offset: 0, target: { kind: "pinned_source", ...pin } };

it("flips the order of the same local and bridge opportunities when their ranking quotes swap", () => {
  const session = createTaskObservationSession({ total_budget: 10, max_steps: 2 });
  const input = { contract, reduction, observations, exposures, session, bridge_hints };
  const rank = (cheap: GapLegalAction["kind"]) => {
    const initial = planTaskObservations(input);
    const action_cost_quotes: ActionCostQuoteProvider = new Map<string, ActionCostQuoteOverride>(
      initial.gaps.map(({ action_key, legal_action }) => [action_key, {
        ranking_estimate: legal_action.kind === cheap ? 0.001 : 1000
      }])
    );
    return planTaskObservations({ ...input, action_cost_quotes }).gaps.map(({ legal_action }) => legal_action.kind);
  };
  const localFirst = rank("open_at");
  const bridgeFirst = rank("bridge_recall");
  expect(localFirst).toContain("bridge_recall");
  expect(bridgeFirst).toContain("open_at");
  expect(localFirst[0]).toBe("open_at");
  expect(bridgeFirst[0]).toBe("bridge_recall");
});

it("counts an 80-byte logical gap independently of a 16 KiB native read and exact version coverage", () => {
  const coverage = mergeVersionedPhysicalIntervals([
    { ...pin, start_byte: 0, end_byte: 40 }, { ...pin, start_byte: 120, end_byte: 200 }
  ]);
  const interval = { ...pin, start_byte: 0, end_byte: 200 };
  expect(quoteObservationAction(action, { coverage, readInterval: interval })).toMatchObject({
    incremental_logical_bytes: 80, estimated_native_io_bytes: 16384
  });
  const newer = { ...pin, source_version: "v2" };
  expect(quoteObservationAction({ ...action, target: { kind: "pinned_source", ...newer } }, {
    coverage, readInterval: { ...interval, ...newer }
  })).toMatchObject({ incremental_logical_bytes: 200, estimated_native_io_bytes: 16384 });
});

it("protects finalization from a cheaply ranked action with an unaffordable execution prefix", () => {
  const session = createTaskObservationSession({ total_budget: 10, finalization_reserve: 4, max_steps: 2 });
  const plan = planTaskObservations({ contract, reduction, observations, exposures, session, bridge_hints,
    action_cost_quotes: () => ({ ranking_estimate: 0.001, enforceable_execution_prefix: 7 }) });
  expect(plan.gaps.length).toBeGreaterThan(0);
  expect(plan.execution_stop_reason).toBe("budget_exhausted");
  expect(pickNextObservationAction(plan, session, exposures, [])).toBeUndefined();
  expect(reduction.scope_status).toBe("open");
});

it("counts reduction, world, identity, and paid-fit work without changing selection or charges", () => {
  const candidate: PackCandidatePassage = {
    candidate_id: "witness", root_id, source_version, content_digest,
    intervals: [{ ...pin, start_byte: 0, end_byte }],
    unlocked_component_ids: ["ice-cream"], obligation_ids: [], access_position: 0
  };
  const input = {
    candidates: [candidate], max_slots: 1, max_source_bytes: 500, incumbent_candidate_ids: ["witness"],
    task_context: { contract, observations },
    fit_pack: (_pack: readonly PackCandidatePassage[], meter: SourceSemanticResourceLedger) => {
      meter.charge(3, 0, "fixture encoder fit");
      return true;
    }
  };
  const meter = () => new SourceSemanticResourceLedger({ work_units: 100_000, memory_bytes: 5_000_000 });
  const measuredMeter = meter();
  const baselineMeter = meter();
  const workCounters: TaskEvidenceWorkCounters = {
    reduce_calls: 0, reduce_cache_hits: 0, guard_world_evaluations: 0, identity_partition_calls: 0, pack_fit_calls: 0,
    pack_fit_cache_hits: 0, reduce_work_units: 0, pack_work_units: 0
  };
  const selected = selectJointIntervalUnionPack({ ...input, meter: measuredMeter, workCounters });
  expect(selected).toEqual(selectJointIntervalUnionPack({ ...input, meter: baselineMeter }));
  expect(selected.selected_candidate_ids).toEqual(["witness"]);
  expect(measuredMeter.spentWork).toBe(baselineMeter.spentWork);
  for (const key of ["reduce_calls", "reduce_cache_hits", "guard_world_evaluations", "identity_partition_calls",
    "pack_fit_calls", "reduce_work_units", "pack_work_units"] as const) expect(workCounters[key]).toBeGreaterThan(0);
});
