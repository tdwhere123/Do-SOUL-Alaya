import {
  GapLegalActionSchema, canonicalJson, type GapLegalAction, type GroundedObservation, type MissingDistinction,
  type PremiseGoal, type TaskContract, type TaskEvidenceReduction, type TaskOperandGap
} from "@do-soul/alaya-protocol";
import { versionedPinKey } from "./physical-interval-coverage.js";
import { buildPinnedTarget, computeActionKey, tokenizeNeutral, type BridgeRecallHint, type RouteCtx } from "./task-gap-routing.js";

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
  consecutiveLocalSteps: number;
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
  const collectiveReadsByGoal = new Map<string | null, Set<string>>();
  const counterpartProbesByGoal = new Map<string | null, number>();
  const truncatedBoundaryIncidences = new Map<string, number>();
  const urgentHint = reduction.evidence_synthesis.confirmed_component_count === 0 || reduction.operand_gaps.some(
    (gap) => gap.kind === "unwitnessed_premise_goal" || gap.kind === "missing_join_counterpart"
  );
  const openDiscoveryNeeded = reduction.scope_status === "open" && (urgentHint ||
    contract.objective.kind === "enumerate" || contract.objective.kind === "exact_count" ||
    contract.objective.kind === "latest" || contract.objective.kind === "open_qa" ||
    (contract.premise_goals ?? []).some((goal) => goal.support_role === "prerequisite"));
  const hintOpportunities: ObservationOpportunity[] = [];
  for (const [index, hint] of (input.hints ?? []).entries()) {
    const action = bridgeAction(hint.bridge_tokens.flatMap(tokenizeNeutral), hint.query_hint.trim());
    if (action !== null && !route.isSettled(action)) {
      hintOpportunities.push({
        obligation: discovery?.gap_id ?? canonicalJson(["bridge_hint", index]), action,
        cited: [], distinction: "unread_span", disagreement: UNREAD_DISAGREEMENT,
        incidence: urgentHint ? Math.max(0.83, 0.91 - index * 0.02) : openDiscoveryNeeded ? Math.max(0.82, 0.88 - index * 0.01) : 0.60,
        tieScore: Math.max(0, 10 - index)
      });
    }
  }
  const hasUnsettledHintProbe = hintOpportunities.length > 0;
  let hasTargetedProbe = hasUnsettledHintProbe;
  for (const gap of reduction.operand_gaps) {
    if (gap.kind === "truncated_carrier_boundary") {
      const boundary = routeTruncatedBoundary(input, gap, byId.get(gap.observation_id), truncatedBoundaryIncidences);
      if (boundary !== null) opportunities.push(boundary);
      continue;
    }
    const goal = gap.goal_id === null ? undefined : byGoal.get(gap.goal_id);
    const routed = routeOperand(input, gap, goal, byId, collectiveReadsByGoal, counterpartProbesByGoal, urgentHint, hasUnsettledHintProbe);
    if ((gap.kind === "unwitnessed_premise_goal" || gap.kind === "missing_join_counterpart" || gap.kind === "open_scope_discovery_obligation") &&
      routed.some(({ action }) => action.kind === "bridge_recall" && !route.isSettled(action))) hasTargetedProbe = true;
    opportunities.push(...routed);
  }
  opportunities.push(...hintOpportunities);
  return { opportunities, hasTargetedProbe };
}

function routeTruncatedBoundary(
  input: OperandRoute, gap: Extract<TaskOperandGap, { kind: "truncated_carrier_boundary" }>,
  obs: GroundedObservation | undefined, incidences: Map<string, number>
): ObservationOpportunity | null {
  if (obs === undefined) return null;
  const exposures = input.route.exposuresByPin.get(versionedPinKey(obs, input.route.defaultWorkspaceId)) ?? [];
  const exposure = exposures.find((exp) => gap.direction === "before"
    ? exp.more_before === true && exp.start_byte === obs.mention_span.abs_start
    : exp.more_after === true && exp.end_byte === obs.mention_span.abs_end);
  if (exposure === undefined) return null;
  const offset = gap.direction === "before" ? 0 : exposure.end_byte;
  const action = GapLegalActionSchema.parse({
    kind: "open_at", root_id: obs.root_id, byte_offset: offset,
    target: buildPinnedTarget(exposure, { root_id: obs.root_id, next_offset: offset }, obs.workspace_id || input.route.defaultWorkspaceId)
  });
  if (input.route.isSettled(action)) return null;
  const actionKey = computeActionKey(action);
  const truncatedBoundaryCount = incidences.size;
  const firstFreshRead = truncatedBoundaryCount === 0 && input.consecutiveLocalSteps === 0;
  const incidence = incidences.get(actionKey) ?? (firstFreshRead ? 0.94 : 0.80);
  incidences.set(actionKey, incidence);
  // Citations for the same unread boundary share one scoring obligation.
  return {
    obligation: canonicalJson([gap.kind, actionKey]), action, cited: [obs.observation_id],
    distinction: "unread_span", disagreement: UNREAD_DISAGREEMENT, incidence
  };
}

function routeOperand(
  input: OperandRoute, gap: TaskOperandGap, goal: PremiseGoal | undefined, byId: ReadonlyMap<string, GroundedObservation>,
  collectiveReadsByGoal: Map<string | null, Set<string>>, counterpartProbesByGoal: Map<string | null, number>, urgentHint: boolean,
  hasUnsettledHintProbe: boolean
): ObservationOpportunity[] {
  if (gap.kind === "unwitnessed_premise_goal" || gap.kind === "missing_join_counterpart") {
    if (input.reduction.scope_status !== "open") return [];
    const counterpart = gap.kind === "missing_join_counterpart";
    const action = bridgeAction(goalTokens(goal, counterpart ? gap.bound_value : undefined));
    if (action === null) return [];
    let incidence = 0.9;
    if (counterpart) {
      const prior = counterpartProbesByGoal.get(gap.goal_id) ?? 0;
      incidence = prior === 0 ? 0.90 : prior === 1 ? 0.88 : 0.85;
      counterpartProbesByGoal.set(gap.goal_id, prior + 1);
    }
    return [{
      obligation: gap.gap_id, action, cited: counterpart ? gap.witness_observation_ids : gap.candidate_observation_ids,
      distinction: "category_qualification", disagreement: ["premise_witnessed", "premise_unwitnessed"], incidence
    }];
  }
  if (gap.kind === "open_scope_discovery_obligation") return routeOpenScopeDiscovery(input, gap, hasUnsettledHintProbe);
  if (gap.kind !== "unresolved_collective_or_deictic_referent") return [];
  const obs = byId.get(gap.observation_id);
  if (obs === undefined) return [];
  const exposures = input.route.exposuresByPin.get(versionedPinKey(obs, input.route.defaultWorkspaceId)) ?? [];
  const base = {
    cited: [obs.observation_id], obligation: canonicalJson(["collective_referent", gap.goal_id]), distinction: "holder_attribution" as const,
    disagreement: ["referent_resolved", "referent_unresolved"] as const
  };
  const actions: ObservationOpportunity[] = [];
  const exposure = exposures.find((exp) => exp.start_byte <= obs.mention_span.abs_start && exp.end_byte >= obs.mention_span.abs_end);
  if (exposure !== undefined) {
    const action = GapLegalActionSchema.parse({
      kind: "adjacent_turns", root_id: obs.root_id, adjacent_turns: 2,
      target: buildPinnedTarget(exposure, { root_id: obs.root_id, next_offset: -1 }, obs.workspace_id || input.route.defaultWorkspaceId)
    });
    const reads = collectiveReadsByGoal.get(gap.goal_id) ?? new Set<string>();
    collectiveReadsByGoal.set(gap.goal_id, reads);
    const incidence = reads.size === 0 ? 0.90 : reads.size === 1 ? 0.84 : 0.76;
    const settled = input.route.isSettled(action);
    const countSettled = urgentHint || input.consecutiveLocalSteps >= 1;
    if (countSettled || !settled) reads.add(computeActionKey(action));
    if (!settled) actions.push({ ...base, action, incidence });
  }
  const focused = goalTokens(goal);
  const bridge = bridgeAction(focused.length > 0 ? focused
    : [...tokenizeNeutral(obs.canonical_key ?? obs.verbatim_text), ...input.route.queryTokens]);
  if (bridge !== null) actions.push({ ...base, action: bridge, incidence: 0.74 });
  return actions;
}

function routeOpenScopeDiscovery(
  input: OperandRoute,
  gap: Extract<TaskOperandGap, { kind: "open_scope_discovery_obligation" }>,
  hasUnsettledHintProbe: boolean
): ObservationOpportunity[] {
  const objKind = input.contract.objective.kind;
  if (input.reduction.scope_status !== "open" || (objKind !== "enumerate" && objKind !== "exact_count") || input.observations.length === 0 || hasUnsettledHintProbe) return [];
  const viable = input.observations.filter((o) => o.subject_match !== "false" && o.category_match !== "false");
  if (viable.length === 0 || viable.length > 2) return [];
  const queryTokenSet = new Set((input.contract.query_tokens ?? []).flatMap(tokenizeNeutral));
  const isGenericRole = (t: string): boolean => t === "caller" || t === "user" || t === "assistant";
  const actorOrHolderTokens = viable.flatMap((o) => [o.bindings?.actor, o.bindings?.holder]
    .flatMap((v) => (v === undefined ? [] : tokenizeNeutral(v)))
    .filter((t) => !isGenericRole(t)));
  const classTokens = viable.flatMap((o) => [o.bindings?.item_class, o.bindings?.activity, o.bindings?.state_key]
    .flatMap((v) => (v === undefined ? [] : tokenizeNeutral(v)))
    .filter((t) => !queryTokenSet.has(t) && !isGenericRole(t)));
  if (classTokens.length === 0) return [];
  const action = bridgeAction([...actorOrHolderTokens, ...classTokens, ...queryTokenSet]);
  if (action === null) return [];
  return [{
    obligation: gap.gap_id, action, cited: viable.map((o) => o.observation_id),
    distinction: "unread_span", disagreement: UNREAD_DISAGREEMENT, incidence: 0.78, tieScore: 8
  }];
}

function goalTokens(goal: PremiseGoal | undefined, boundValue?: string): readonly string[] {
  const tokensForValue = (value: string): readonly string[] => {
    const normalized = value.normalize("NFKC").toLowerCase().trim();
    if (/^[\p{L}\p{N}]+(?:_[\p{L}\p{N}]+)+$/u.test(normalized)) return [normalized];
    const tokens = tokenizeNeutral(value);
    return tokens.length === 0 && /^[\p{L}\p{N}]$/u.test(normalized) ? [normalized] : tokens;
  };
  const required = Object.values(goal?.required_bindings ?? {}).flatMap(tokensForValue).filter((token) => token !== "caller");
  const bound = boundValue === undefined ? [] : tokensForValue(boundValue);
  if (boundValue !== undefined && required.length > 0) return [...bound, ...required];
  const focus = (goal?.focus_tokens ?? []).flatMap(tokensForValue);
  return [...bound, ...focus, ...required, ...tokenizeNeutral(goal?.predicate ?? "")];
}

function bridgeAction(tokens: readonly string[], queryHint?: string): GapLegalAction | null {
  const bridgeTokens = [...new Set(tokens)].slice(0, 12);
  if (bridgeTokens.length === 0 || queryHint === "") return null;
  return GapLegalActionSchema.parse({ kind: "bridge_recall", query_hint: queryHint ?? bridgeTokens.join(" "), bridge_tokens: bridgeTokens });
}
