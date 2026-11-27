import {
  GapLegalActionSchema, canonicalJson, type GapLegalAction, type GroundedObservation, type MissingDistinction,
  type PremiseGoal, type TaskContract, type TaskEvidenceReduction, type TaskOperandGap
} from "@do-soul/alaya-protocol";
import { buildPinnedTarget, filterDistinctive, tokenizeNeutral, type BridgeRecallHint, type RouteCtx } from "./task-gap-routing.js";

export type ObservationOpportunity = Readonly<{
  obligation: string;
  action: GapLegalAction;
  cited: readonly string[];
  distinction: MissingDistinction;
  disagreement: readonly [string, string];
  incidence: number;
  weight?: number;
  tieScore?: number;
}>;

export const UNREAD_DISAGREEMENT = ["unread_contains_qualifying_evidence", "unread_has_no_qualifying_evidence"] as const;

type OperandRoute = Readonly<{
  contract: TaskContract; reduction: TaskEvidenceReduction; route: RouteCtx;
  observations: readonly GroundedObservation[]; hints?: readonly BridgeRecallHint[] | undefined;
  allowOpenScopeBridge?: boolean | undefined;
}>;

export function scoreOperandActions(input: OperandRoute): Readonly<{
  opportunities: readonly ObservationOpportunity[];
  hasTargetedProbe: boolean;
}> {
  const { contract, reduction, route } = input;
  const byId = new Map(input.observations.map((obs) => [obs.observation_id, obs]));
  const byGoal = new Map((contract.premise_goals ?? []).map((goal) => [goal.goal_id, goal]));
  const discovery = reduction.operand_gaps.find((gap) => gap.kind === "open_scope_discovery_obligation");
  const opportunities: ObservationOpportunity[] = [];
  let hasTargetedProbe = false;
  for (const gap of reduction.operand_gaps) {
    const goal = gap.goal_id === null ? undefined : byGoal.get(gap.goal_id);
    const routed = routeOperand(input, gap, goal, byId);
    if ((gap.kind === "unwitnessed_premise_goal" || gap.kind === "missing_join_counterpart") &&
      routed.some(({ action }) => action.kind === "bridge_recall" && !route.isSettled(action))) hasTargetedProbe = true;
    opportunities.push(...routed);
  }
  const urgentHint = reduction.evidence_synthesis.confirmed_component_count === 0 || reduction.operand_gaps.some(
    (gap) => gap.kind === "unwitnessed_premise_goal" || gap.kind === "missing_join_counterpart"
  );
  for (const [index, hint] of (input.hints ?? []).entries()) {
    const action = bridgeAction(hint.bridge_tokens.flatMap(tokenizeNeutral), hint.query_hint.trim());
    if (action !== null && !route.isSettled(action)) {
      hasTargetedProbe = true;
      opportunities.push({
        obligation: discovery?.gap_id ?? canonicalJson(["bridge_hint", index]), action,
        cited: [], distinction: "unread_span", disagreement: UNREAD_DISAGREEMENT, incidence: urgentHint ? 0.9 : 0.6, tieScore: urgentHint ? 1 : 0
      });
    }
  }
  if (input.allowOpenScopeBridge === true && reduction.scope_status === "open") {
    const action = bridgeAction(filterDistinctive(route.queryTokens, route.stats));
    if (action !== null) opportunities.push({
      obligation: discovery?.gap_id ?? "open_scope_discovery", action,
      cited: [], distinction: "unread_span", disagreement: UNREAD_DISAGREEMENT, incidence: 0.55
    });
  }
  return { opportunities, hasTargetedProbe };
}

function routeOperand(
  input: OperandRoute, gap: TaskOperandGap, goal: PremiseGoal | undefined, byId: ReadonlyMap<string, GroundedObservation>
): ObservationOpportunity[] {
  if (gap.kind === "unwitnessed_premise_goal" || gap.kind === "missing_join_counterpart") {
    if (input.reduction.scope_status !== "open") return [];
    const counterpart = gap.kind === "missing_join_counterpart";
    const action = bridgeAction(goalTokens(goal, counterpart ? gap.bound_value : undefined));
    if (action === null) return [];
    return [{
      obligation: gap.gap_id, action, cited: counterpart ? gap.witness_observation_ids : gap.candidate_observation_ids,
      distinction: "category_qualification", disagreement: ["premise_witnessed", "premise_unwitnessed"], incidence: 0.9
    }];
  }
  if (gap.kind !== "unresolved_collective_or_deictic_referent" && gap.kind !== "truncated_carrier_boundary") return [];
  const obs = byId.get(gap.observation_id);
  if (obs === undefined) return [];
  const pin = canonicalJson([obs.workspace_id, obs.root_id, obs.source_version, obs.content_digest]);
  const exposures = input.route.exposuresByPin.get(pin) ?? [];
  const common = { obligation: gap.gap_id, cited: [obs.observation_id] };
  if (gap.kind === "truncated_carrier_boundary") {
    const exposure = exposures.find((exp) => gap.direction === "before"
      ? exp.more_before === true && exp.start_byte === obs.mention_span.abs_start
      : exp.more_after === true && exp.end_byte === obs.mention_span.abs_end);
    if (exposure === undefined) return [];
    const offset = gap.direction === "before" ? 0 : exposure.end_byte;
    const action = GapLegalActionSchema.parse({
      kind: "open_at", root_id: obs.root_id, byte_offset: offset,
      target: buildPinnedTarget(exposure, { root_id: obs.root_id, next_offset: offset })
    });
    return [{ ...common, action, distinction: "unread_span", disagreement: UNREAD_DISAGREEMENT, incidence: 1 }];
  }
  const base = {
    ...common, distinction: "holder_attribution" as const,
    disagreement: ["referent_resolved", "referent_unresolved"] as const
  };
  const actions: ObservationOpportunity[] = [];
  const exposure = exposures.find((exp) => exp.start_byte <= obs.mention_span.abs_start && exp.end_byte >= obs.mention_span.abs_end);
  if (exposure !== undefined) {
    const action = GapLegalActionSchema.parse({
      kind: "adjacent_turns", root_id: obs.root_id, adjacent_turns: 2,
      target: buildPinnedTarget(exposure, { root_id: obs.root_id, next_offset: -1 })
    });
    actions.push({ ...base, action, incidence: 0.92 });
  }
  const focused = goalTokens(goal);
  const bridge = bridgeAction(focused.length > 0 ? focused
    : [...tokenizeNeutral(obs.canonical_key ?? obs.verbatim_text), ...input.route.queryTokens]);
  if (bridge !== null) actions.push({ ...base, action: bridge, incidence: 0.88 });
  return actions;
}

function goalTokens(goal: PremiseGoal | undefined, boundValue?: string): readonly string[] {
  const tokensForValue = (value: string): readonly string[] => {
    const normalized = value.normalize("NFKC").toLowerCase().trim();
    if (/^[\p{L}\p{N}]+(?:_[\p{L}\p{N}]+)+$/u.test(normalized)) return [normalized];
    const tokens = tokenizeNeutral(value);
    return tokens.length === 0 && /^[\p{L}\p{N}]$/u.test(normalized) ? [normalized] : tokens;
  };
  const required = Object.values(goal?.required_bindings ?? {}).flatMap(tokensForValue).filter((token) => token !== "caller");
  const focus = (goal?.focus_tokens ?? []).flatMap(tokensForValue);
  return [...(boundValue === undefined ? [] : tokensForValue(boundValue)), ...focus, ...required, ...tokenizeNeutral(goal?.predicate ?? "")];
}

function bridgeAction(tokens: readonly string[], queryHint?: string): GapLegalAction | null {
  const bridgeTokens = [...new Set(tokens)].slice(0, 12);
  if (bridgeTokens.length === 0 || queryHint === "") return null;
  return GapLegalActionSchema.parse({ kind: "bridge_recall", query_hint: queryHint ?? bridgeTokens.join(" "), bridge_tokens: bridgeTokens });
}
