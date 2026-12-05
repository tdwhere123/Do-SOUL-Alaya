import { describe, expect, it } from "vitest";
import {
  bridgeRecallQuery,
  type RecallTaskEvidenceContext,
  type SourceExposureDescriptor
} from "@do-soul/alaya-protocol";
import {
  admitGroundedObservations,
  planBridgePreflightWithBudget,
  planTaskObservations,
  reduceTaskEvidence,
  requireHostSpan
} from "../../../index.js";
import { scoreOperandActions } from "../../../recall/observation/task-operand-actions.js";
import { initializeTaskObservationSession } from "../../../recall/observation/task-observation-loop.js";
import { buildCorpusTokenStats, computeActionKey, type RouteCtx } from "../../../recall/observation/task-gap-routing.js";
import { admitObs, catWith, contractFor, makeExp } from "./task-selector-fixtures.js";

describe("gap pin workspace fallback and open-scope class-grounded discovery", () => {
  it("routes truncated_carrier_boundary and unresolved_collective_or_deictic_referent when exposure omits workspace_id", () => {
    const exp = {
      ...makeExp("trunc-root", "They made coconut milk ice cream", undefined, undefined, "ws-prod"),
      more_after: true
    };
    const cat = catWith(exp, ["They made coconut milk ice cream"]);
    const obs = {
      ...admitObs(cat, "obs-trunc", "They made coconut milk ice cream"),
      referent_resolution: "collective_or_deictic" as const
    };
    const exposure = { ...exp, workspace_id: undefined } as unknown as SourceExposureDescriptor;
    const contract = contractFor({ kind: "enumerate" });

    const reduction = reduceTaskEvidence({ contract, observations: [obs], exposures: [exposure] });
    expect(reduction.operand_gaps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "truncated_carrier_boundary",
          observation_id: obs.observation_id,
          root_id: exp.root_id,
          direction: "after"
        }),
        expect.objectContaining({
          kind: "unresolved_collective_or_deictic_referent",
          observation_id: obs.observation_id,
          root_id: exp.root_id
        })
      ])
    );

    const plan = planTaskObservations({ contract, reduction, observations: [obs], exposures: [exposure] });
    expect(plan.gaps.map((g) => g.legal_action)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "open_at",
          root_id: exp.root_id,
          byte_offset: exp.end_byte,
          target: expect.objectContaining({ kind: "pinned_source", workspace_id: "ws-prod", root_id: exp.root_id })
        }),
        expect.objectContaining({
          kind: "adjacent_turns",
          root_id: exp.root_id,
          adjacent_turns: 2,
          target: expect.objectContaining({ kind: "pinned_source", workspace_id: "ws-prod", root_id: exp.root_id })
        })
      ])
    );
  });

  it("aligns preflight and live open_scope_discovery_obligation bridge_recall strictly on observation class bindings", () => {
    const contract = {
      ...contractFor({ kind: "enumerate" }),
      query_tokens: ["what", "recipes", "has", "nate", "made"]
    };
    const baseTe: RecallTaskEvidenceContext = {
      mode: "select",
      max_observation_steps: 4,
      contract,
      observations: []
    };

    const emptyPreflight = planBridgePreflightWithBudget(baseTe);
    expect(emptyPreflight.queries).toEqual([]);
    const emptyReduction = reduceTaskEvidence({ contract, observations: [] });
    const emptyPlan = planTaskObservations({ contract, reduction: emptyReduction, observations: [], exposures: [] });
    expect(emptyPlan.gaps.filter((g) => g.legal_action.kind === "bridge_recall")).toEqual([]);

    const exp = makeExp("recipe-root", "Nate made coconut milk ice cream.", undefined, undefined, "ws-recipe");
    const cat = catWith(exp, ["coconut milk ice cream"]);
    const obsNoClass = {
      ...admitObs(cat, "obs-no-class", "coconut milk ice cream"),
      bindings: { actor: "nate", entity: "coconut-milk-ice-cream" }
    };

    const noClassPreflight = planBridgePreflightWithBudget({ ...baseTe, observations: [obsNoClass] });
    expect(noClassPreflight.queries).toEqual([]);
    const noClassReduction = reduceTaskEvidence({ contract, observations: [obsNoClass], exposures: [exp] });
    const noClassPlan = planTaskObservations({
      contract, reduction: noClassReduction, observations: [obsNoClass], exposures: [exp]
    });
    expect(noClassPlan.gaps.filter((g) => g.legal_action.kind === "bridge_recall")).toEqual([]);

    const obsWithClass = {
      ...admitObs(cat, "obs-with-class", "coconut milk ice cream"),
      bindings: { actor: "nate", item_class: "ice-cream", entity: "coconut-milk-ice-cream" }
    };
    const classPreflight = planBridgePreflightWithBudget({ ...baseTe, observations: [obsWithClass] });
    const classReduction = reduceTaskEvidence({ contract, observations: [obsWithClass], exposures: [exp] });
    const classPlan = planTaskObservations({
      contract, reduction: classReduction, observations: [obsWithClass], exposures: [exp]
    });
    const bridgeGaps = classPlan.gaps.filter(
      (g): g is typeof g & { legal_action: Extract<typeof g.legal_action, { kind: "bridge_recall" }> } =>
        g.legal_action.kind === "bridge_recall"
    );
    expect(bridgeGaps).toHaveLength(1);
    const bridgeAction = bridgeGaps[0]!.legal_action;
    expect(bridgeAction.bridge_tokens).toEqual(expect.arrayContaining(["nate", "ice", "cream"]));
    expect(classPreflight.queries).toEqual([bridgeRecallQuery(bridgeAction)]);
  });

  it("scopes open-discovery bridge_recall to enumerate/exact_count with 1..2 viable obs at incidence 0.78", () => {
    const exp = makeExp("disc-root", "Alice owns tabby cat Mochi, beagle Milo, and parrot Kiwi.", undefined, undefined, "ws-disc");
    const cat = catWith(exp, ["tabby cat Mochi", "beagle Milo", "parrot Kiwi"]);
    const obs = (id: string, sub: string) => ({ ...admitObs(cat, id, sub), bindings: { actor: "alice", item_class: "pet", entity: sub } });
    const [o1, o2, o3] = [obs("d1", "tabby cat Mochi"), obs("d2", "beagle Milo"), obs("d3", "parrot Kiwi")] as const;
    const route: RouteCtx = {
      queryTokens: ["pets"], unreadByRoot: new Map(), exposuresByPin: new Map(), exposedSlots: new Set(),
      incumbentCoverage: new Map(), discoveryCoverage: new Map(),
      exposureWorkspaces: ["ws-disc"], directoryEntries: [], isSettled: () => false,
      actionIdentity: computeActionKey, unaddressableClues: [], stats: buildCorpusTokenStats([exp], []), defaultWorkspaceId: "ws-disc"
    };
    const scoreFor = (kind: "enumerate" | "exact_count" | "open_qa" | "latest" | "at_least_k", list: readonly typeof o1[]) => {
      const contract = { ...contractFor(kind === "at_least_k" ? { kind: "at_least_k", threshold_k: 2 } : { kind }), query_tokens: ["pets"] };
      const reduction = reduceTaskEvidence({ contract, observations: list, exposures: [exp] });
      return scoreOperandActions({ contract, reduction, route, observations: list, consecutiveLocalSteps: 0 }).opportunities;
    };
    expect(scoreFor("enumerate", [o1])).toMatchObject([{ action: { kind: "bridge_recall" }, incidence: 0.78, tieScore: 8 }]);
    expect(scoreFor("exact_count", [o1, o2])).toMatchObject([{ action: { kind: "bridge_recall" }, incidence: 0.78, tieScore: 8 }]);
    expect(scoreFor("open_qa", [o1])).toEqual([]);
    expect(scoreFor("latest", [o1])).toEqual([]);
    expect(scoreFor("at_least_k", [o1])).toEqual([]);
    expect(scoreFor("enumerate", [o1, o2, o3])).toEqual([]);
  });

  it("does not supply a missing year and keeps an explicit weekday date when an as-of is set", () => {
    const text = "User: Event on June 10th. Last Monday we worked. On June 10, 2023 we left.";
    const exp = { ...makeExp("bound-rec", text), recorded_at: "2023-04-15T05:17:00.000Z" };
    const cat = catWith(exp, ["Event on June 10th", "June 10th", "Last Monday", "June 10, 2023", "On June 10, 2023 we left."]);
    const mentionId = requireHostSpan(cat, "Event on June 10th").span_id;
    const noYearSpan = requireHostSpan(cat, "Event on June 10th").span_id;
    const fullSpan = cat.spans.find((s) => s.text === text)!.span_id;
    const datedSpan = requireHostSpan(cat, "On June 10, 2023 we left.").span_id;
    const base = {
      task_revision: "rev-plan", root_id: exp.root_id, source_version: exp.source_version,
      content_digest: exp.content_digest, mention_span_id: mentionId, subject_match: "true" as const, category_match: "true" as const
    };
    const mkInterval = (quote: string, time_span_id = fullSpan, year = 2023) => ({
      kind: "interval" as const, start_iso: `${year}-06-10T00:00:00.000Z`, end_iso: `${year}-06-10T23:59:59.000Z`,
      time_span_id, caller_time_quote: quote
    });
    const { admitted } = admitGroundedObservations(cat, [
      { ...base, observation_id: "realized-no-year", realization_state: "realized_current", temporal_reading: mkInterval("June 10th", noYearSpan, 2023) },
      { ...base, observation_id: "relative-no-year", realization_state: "realized_historical", temporal_reading: mkInterval("last Monday", fullSpan, 2023) },
      { ...base, observation_id: "far-future-no-year", realization_state: "realized_current", temporal_reading: mkInterval("June 10th", noYearSpan, 2025) },
      { ...base, observation_id: "planned-no-year", realization_state: "planned_or_hypothetical", temporal_reading: mkInterval("June 10th", noYearSpan, 2023) },
      { ...base, mention_span_id: datedSpan, observation_id: "realized-with-year", realization_state: "realized_current", temporal_reading: mkInterval("June 10, 2023", datedSpan, 2023) }
    ], { verify_proposal_operands: true });
    const byId = new Map(admitted.map((o) => [o.observation_id, o.temporal_reading]));
    expect(byId.get("realized-no-year")).toEqual({ kind: "undated" });
    expect(byId.get("relative-no-year")).toEqual({ kind: "undated" });
    expect(byId.get("far-future-no-year")).toEqual({ kind: "undated" });
    expect(byId.get("planned-no-year")).toEqual({ kind: "undated" });
    expect(byId.get("realized-with-year")).toMatchObject({ kind: "interval", start_iso: "2023-06-10T00:00:00.000Z" });

    const weekdayWithAsOf = admitGroundedObservations(cat, [{
      ...base, mention_span_id: datedSpan, observation_id: "weekday-as-of", realization_state: "realized_current",
      temporal_reading: mkInterval("June 10, 2023", datedSpan, 2023)
    }], {
      verify_proposal_operands: true,
      identity_sort: { kind: "recurrence_slot", projection: "weekday" },
      temporal_requirement_kind: "any",
      objective_as_of_iso: "2023-06-15T00:00:00.000Z"
    });
    expect(weekdayWithAsOf.admitted[0]?.temporal_reading).toMatchObject({
      kind: "interval", start_iso: "2023-06-10T00:00:00.000Z"
    });
  });

  it("allows open-scope discovery when hints are unusable or settled and deduplicates identical bridge_tokens", () => {
    const exp = makeExp("disc-empty-hint", "Nate made coconut milk ice cream.", undefined, undefined, "ws-disc");
    const cat = catWith(exp, ["coconut milk ice cream"]);
    const obs = {
      ...admitObs(cat, "obs-disc-1", "coconut milk ice cream"),
      bindings: { actor: "nate", item_class: "ice-cream", entity: "coconut-milk-ice-cream" }
    };
    const contract = { ...contractFor({ kind: "enumerate" }), query_tokens: ["recipes"] };
    const reduction = reduceTaskEvidence({ contract, observations: [obs], exposures: [exp] });

    const emptyHintPlan = planTaskObservations({
      contract, reduction, observations: [obs], exposures: [exp],
      bridge_hints: [{ query_hint: "   ", bridge_tokens: ["ignored"] }]
    });
    expect(emptyHintPlan.gaps.some((g) => g.legal_action.kind === "bridge_recall" && g.legal_action.bridge_tokens.includes("ice"))).toBe(true);

    const settledHintAction = { kind: "bridge_recall" as const, query_hint: "settled", bridge_tokens: ["alreadydone"] };
    const settledHintPlan = planTaskObservations({
      contract, reduction, observations: [obs], exposures: [exp],
      bridge_hints: [{ query_hint: "settled", bridge_tokens: ["alreadydone"] }],
      session: {
        ...initializeTaskObservationSession({ maxObservationSteps: 4, remainingWorkUnits: 10, finalizationReserve: 1 }),
        settled_action_keys: [computeActionKey(settledHintAction)]
      }
    });
    expect(settledHintPlan.gaps.some((g) => g.legal_action.kind === "bridge_recall" && g.legal_action.bridge_tokens.includes("ice"))).toBe(true);

    const dupPlan = planTaskObservations({
      contract, reduction, observations: [obs], exposures: [exp],
      bridge_hints: [
        { query_hint: "first display label", bridge_tokens: ["same", "tokens"] },
        { query_hint: "second display label", bridge_tokens: ["same", "tokens"] }
      ]
    });
    const dupBridges = dupPlan.gaps.filter((g) => g.legal_action.kind === "bridge_recall" && g.legal_action.bridge_tokens.join(" ") === "same tokens");
    expect(dupBridges).toHaveLength(1);
  });
});
