import { describe, expect, it } from "vitest";
import {
  bridgeRecallQuery,
  type RecallTaskEvidenceContext,
  type SourceExposureDescriptor
} from "@do-soul/alaya-protocol";
import {
  planBridgePreflightWithBudget,
  planTaskObservations,
  reduceTaskEvidence
} from "../../../index.js";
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
});
