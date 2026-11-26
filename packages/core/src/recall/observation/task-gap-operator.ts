import {
  GapLegalActionSchema,
  TaskContractSchema,
  TaskExecutionStatusSchema,
  TaskObservationGapSchema,
  canonicalJson,
  type GapLegalAction,
  type GroundedObservation,
  type MissingDistinction,
  type ObservationReadTarget,
  type RoutableObservationReadTarget,
  type SemanticStatus,
  type SourceExposureDescriptor,
  type SourceSemanticResourceLedger,
  type TaskContract,
  type TaskEvidenceReduction,
  type TaskExecutionStatus,
  type TaskObservationGap,
  type TaskObservationSession
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";

const NEUTRAL_TOKEN_RE = /\p{Script=Han}+|[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu;

export type DirectoryClueEntry = Readonly<{
  label: string;
  line: string;
  opening_quote?: string;
  delivery_id?: string;
  workspace_id?: string;
  tokens?: readonly string[];
}>;

export type UnreadSpanHint = Readonly<{
  root_id: string;
  next_offset: number;
  workspace_id?: string;
  label?: string;
  delivery_id?: string;
  has_prev_turn?: boolean;
  has_next_turn?: boolean;
}>;

export type TaskObservationSessionInput = Readonly<{
  total_budget: number;
  spent_budget?: number;
  finalization_reserve?: number;
  min_envelope?: number;
  max_steps: number;
  steps_taken?: number;
  settled_action_keys?: readonly string[];
  last_read_failed?: boolean;
  cancelled?: boolean;
}>;

export type TaskObservationSessionStep = Readonly<{
  action_key: string;
  cost: number;
  outcome: "ok" | "read_failed" | "cancelled";
}>;

export type PlanTaskObservationsInput = Readonly<{
  contract: TaskContract;
  reduction: TaskEvidenceReduction;
  observations: readonly GroundedObservation[];
  exposures: readonly SourceExposureDescriptor[];
  unread_spans?: readonly UnreadSpanHint[];
  directory_entries?: readonly DirectoryClueEntry[];
  session?: TaskObservationSession;
  action_cost_estimate?: number;
  meter?: SourceSemanticResourceLedger;
}>;

export type TaskObservationPlan = Readonly<{
  semantic_status: SemanticStatus;
  execution_status: TaskExecutionStatus;
  gaps: readonly TaskObservationGap[];
  unaddressable_clues: readonly Extract<ObservationReadTarget, { kind: "unaddressable_clue" }>[];
  residual_horizon: Readonly<{
    remaining_budget: number;
    remaining_steps: number;
    settled_action_keys: readonly string[];
  }>;
}>;

/** Theorem 2 Eq. (4.1): exact coarsest Brzozowski state count N_{n,k,h} under bounded insertion horizon h. */
export function thresholdCountingStateCount(n: number, k: number, h: number): bigint {
  if (!Number.isInteger(n) || !Number.isInteger(k) || !Number.isInteger(h) || n < 0 || k < 1 || k > n || h < 0) {
    throw new CoreError("VALIDATION", `invalid thresholdCountingStateCount parameters (n=${n}, k=${k}, h=${h})`);
  }
  const indicator = h < k ? 1n : 0n;
  const start = Math.max(0, k - h);
  let sum = 0n;
  for (let j = start; j <= k - 1; j += 1) {
    sum += bigintBinomial(n, j);
  }
  return 1n + indicator + sum;
}

/** Creates an immutable Brzozowski residual-horizon TaskObservationSession. */
export function createTaskObservationSession(input: TaskObservationSessionInput): TaskObservationSession {
  const spent = input.spent_budget ?? 0;
  const reserve = input.finalization_reserve ?? 0;
  const minEnv = input.min_envelope ?? 0;
  const stepsTaken = input.steps_taken ?? 0;
  if (
    input.total_budget < 0 || spent < 0 || reserve < 0 || minEnv < 0 ||
    !Number.isInteger(input.max_steps) || input.max_steps < 0 ||
    !Number.isInteger(stepsTaken) || stepsTaken < 0
  ) {
    throw new CoreError("VALIDATION", "session budget and step parameters must be non-negative");
  }
  return {
    total_budget: input.total_budget,
    spent_budget: spent,
    finalization_reserve: reserve,
    min_envelope: minEnv,
    max_steps: input.max_steps,
    steps_taken: stepsTaken,
    remaining_budget: Math.max(0, input.total_budget - spent),
    remaining_steps: Math.max(0, input.max_steps - stepsTaken),
    settled_action_keys: [...new Set(input.settled_action_keys ?? [])].sort(),
    last_read_failed: input.last_read_failed ?? false,
    cancelled: input.cancelled ?? false
  };
}

/** Theorem 6(3) reservation inequality check before executing an observation action. */
export function checkObservationReservation(
  session: TaskObservationSession,
  worstCaseActionCost: number
): Readonly<{ allowed: boolean; reason?: string }> {
  if (session.cancelled) return { allowed: false, reason: "session_cancelled" };
  if (session.remaining_steps <= 0) return { allowed: false, reason: "horizon_steps_exhausted" };
  if (session.spent_budget + worstCaseActionCost + session.finalization_reserve > session.total_budget) {
    return { allowed: false, reason: "reservation_exceeds_total_budget" };
  }
  const remainingAfter = session.total_budget - (session.spent_budget + worstCaseActionCost);
  if (remainingAfter < session.min_envelope || session.remaining_budget < session.min_envelope) {
    return { allowed: false, reason: "below_min_envelope" };
  }
  return { allowed: true };
}

/** Advances a TaskObservationSession across one observed action outcome. */
export function advanceTaskObservationSession(
  session: TaskObservationSession,
  step: TaskObservationSessionStep
): TaskObservationSession {
  const nextSpent = session.spent_budget + Math.max(0, step.cost);
  const nextSteps = session.steps_taken + 1;
  const settled = [...new Set([...session.settled_action_keys, step.action_key])].sort();
  return {
    ...session,
    spent_budget: nextSpent,
    steps_taken: nextSteps,
    remaining_budget: Math.max(0, session.total_budget - nextSpent),
    remaining_steps: Math.max(0, session.max_steps - nextSteps),
    settled_action_keys: settled,
    last_read_failed: step.outcome === "read_failed",
    cancelled: session.cancelled || step.outcome === "cancelled"
  };
}

/** Single observation planner: preserves semantic_status verbatim and routes only to routable targets. */
export function planTaskObservations(input: PlanTaskObservationsInput): TaskObservationPlan {
  const contract = TaskContractSchema.parse(input.contract);
  const session = input.session ?? createTaskObservationSession({ total_budget: 1_000_000, max_steps: 64 });
  input.meter?.charge(input.observations.length + (input.directory_entries?.length ?? 0) + 1, 256, "task observation planning");

  const unaddressableClues: Array<Extract<ObservationReadTarget, { kind: "unaddressable_clue" }>> = [];
  const gapsByKey = new Map<string, TaskObservationGap>();
  const settledSet = new Set(session.settled_action_keys);

  if (input.reduction.semantic_status !== "model_conflict" && input.reduction.semantic_status !== "certified_complete") {
    collectResidualObservationGaps(input, contract, settledSet, gapsByKey, unaddressableClues);
    collectUnreadSpanGaps(input, contract, settledSet, gapsByKey);
    collectUnopenedDirectoryGaps(input, contract, settledSet, gapsByKey, unaddressableClues);
  }

  const gaps = [...gapsByKey.values()];
  const execution_status = TaskExecutionStatusSchema.parse(
    resolveExecutionStatus(session, gaps, input.action_cost_estimate ?? 1)
  );
  return {
    semantic_status: input.reduction.semantic_status,
    execution_status,
    gaps,
    unaddressable_clues: dedupeUnaddressable(unaddressableClues),
    residual_horizon: {
      remaining_budget: session.remaining_budget,
      remaining_steps: session.remaining_steps,
      settled_action_keys: session.settled_action_keys
    }
  };
}

function collectResidualObservationGaps(
  input: PlanTaskObservationsInput,
  contract: TaskContract,
  settledSet: ReadonlySet<string>,
  gapsByKey: Map<string, TaskObservationGap>,
  unaddressableClues: Array<Extract<ObservationReadTarget, { kind: "unaddressable_clue" }>>
): void {
  const obsById = new Map(input.observations.map((o) => [o.observation_id, o]));
  const queryTokenSet = new Set((contract.query_tokens ?? []).map((t) => t.toLowerCase()));
  const unreadByRoot = new Map((input.unread_spans ?? []).map((u) => [u.root_id, u]));
  const exposureByRoot = new Map(input.exposures.map((e) => [e.root_id, e]));
  const defaultWorkspaceId = input.exposures[0]?.workspace_id;

  const targets: Array<{ obs: GroundedObservation; distinction: MissingDistinction; disagreement: readonly [string, string] }> = [];
  const seenDistinction = new Set<string>();
  const pushObsDistinction = (id: string, distinction: MissingDistinction, disagreement: readonly [string, string]): void => {
    const key = `${id}\0${distinction}`;
    if (seenDistinction.has(key)) return;
    const obs = obsById.get(id);
    if (obs === undefined) return;
    seenDistinction.add(key);
    targets.push({ obs, distinction, disagreement });
  };

  const res = input.reduction.qualification_residual;
  res.ambiguous_or_undated_temporal_ids.forEach((id) => pushObsDistinction(id, "temporal_qualification", ["within_window", "outside_window"]));
  res.unknown_subject_ids.forEach((id) => pushObsDistinction(id, "holder_attribution", ["attributed_match", "non_matching_holder"]));
  res.unknown_category_ids.forEach((id) => pushObsDistinction(id, "category_qualification", ["category_match", "category_mismatch"]));
  res.unknown_realization_ids.forEach((id) => pushObsDistinction(id, "realization_state", ["realized", "planned_or_hypothetical"]));
  for (const obs of input.observations) {
    if (typeof obs.subject_match !== "string" || typeof obs.category_match !== "string" || obs.realization_guard !== undefined) {
      pushObsDistinction(obs.observation_id, "guard_premise", ["guard_true", "guard_false"]);
    }
  }
  for (const [leftId] of res.unresolved_identity_pairs) {
    pushObsDistinction(leftId, "instance_identity", ["same_instance", "distinct_instances"]);
  }

  for (const item of targets) {
    const tokens = extractObservationAnchorTokens(item.obs, queryTokenSet);
    const action = selectRoutableAction(
      item.obs,
      tokens,
      input.directory_entries ?? [],
      unreadByRoot,
      exposureByRoot,
      defaultWorkspaceId,
      unaddressableClues
    );
    if (action === null) continue;
    registerGap(contract.task_revision, [item.obs.observation_id], item.disagreement, item.distinction, action, settledSet, gapsByKey);
  }
}

function collectUnreadSpanGaps(
  input: PlanTaskObservationsInput,
  contract: TaskContract,
  settledSet: ReadonlySet<string>,
  gapsByKey: Map<string, TaskObservationGap>
): void {
  const exposureByRoot = new Map(input.exposures.map((e) => [e.root_id, e]));
  for (const unread of input.unread_spans ?? []) {
    if (unread.next_offset <= 0) continue;
    const exposure = exposureByRoot.get(unread.root_id);
    if (exposure === undefined) continue;
    const target: RoutableObservationReadTarget = {
      kind: "pinned_source",
      workspace_id: exposure.workspace_id,
      root_id: exposure.root_id,
      source_version: exposure.source_version,
      content_digest: exposure.content_digest,
      ...(unread.delivery_id ?? exposure.delivery_slot?.delivery_id ? { delivery_id: unread.delivery_id ?? exposure.delivery_slot?.delivery_id } : {}),
      ...(unread.label ?? exposure.delivery_slot?.label ? { label: unread.label ?? exposure.delivery_slot?.label } : {})
    };
    const action = GapLegalActionSchema.parse({
      kind: "open_at",
      root_id: unread.root_id,
      byte_offset: unread.next_offset,
      target
    });
    registerGap(
      contract.task_revision,
      [],
      ["unread_contains_qualifying_evidence", "unread_has_no_qualifying_evidence"],
      "unread_span",
      action,
      settledSet,
      gapsByKey
    );
  }
}

function collectUnopenedDirectoryGaps(
  input: PlanTaskObservationsInput,
  contract: TaskContract,
  settledSet: ReadonlySet<string>,
  gapsByKey: Map<string, TaskObservationGap>,
  unaddressableClues: Array<Extract<ObservationReadTarget, { kind: "unaddressable_clue" }>>
): void {
  const entries = input.directory_entries ?? [];
  const queryTokens = [...new Set((contract.query_tokens ?? []).map((t) => t.trim().toLowerCase()).filter((t) => t.length > 0))];
  if (entries.length === 0 || queryTokens.length === 0) return;

  const exposedLabels = new Set(input.exposures.flatMap((e) => (e.delivery_slot?.label ? [e.delivery_slot.label] : [])));
  const exposedDeliveryIds = new Set(input.exposures.flatMap((e) => (e.delivery_slot?.delivery_id ? [e.delivery_slot.delivery_id] : [])));
  const defaultWorkspaceId = input.exposures[0]?.workspace_id;

  for (const entry of entries) {
    if (exposedLabels.has(entry.label) || (entry.delivery_id !== undefined && exposedDeliveryIds.has(entry.delivery_id))) {
      continue;
    }
    const entryTokens = new Set(entry.tokens ?? tokenizeNeutral(`${entry.line} ${entry.opening_quote ?? ""}`));
    const matched = queryTokens.filter((qt) => entryTokens.has(qt));
    if (matched.length === 0) continue;

    if (entry.delivery_id === undefined) {
      unaddressableClues.push({ kind: "unaddressable_clue", label: entry.label, reason: "missing_delivery_id" });
      continue;
    }
    const workspaceId = entry.workspace_id ?? defaultWorkspaceId;
    if (workspaceId === undefined) {
      unaddressableClues.push({ kind: "unaddressable_clue", label: entry.label, reason: "missing_workspace_id" });
      continue;
    }
    const action = GapLegalActionSchema.parse({
      kind: "open_directory_entry",
      label: entry.label,
      matched_tokens: matched,
      target: { kind: "delivery_slot", workspace_id: workspaceId, delivery_id: entry.delivery_id, label: entry.label }
    });
    registerGap(
      contract.task_revision,
      [],
      ["unread_contains_qualifying_evidence", "unread_has_no_qualifying_evidence"],
      "unread_span",
      action,
      settledSet,
      gapsByKey
    );
  }
}

function selectRoutableAction(
  obs: GroundedObservation,
  anchorTokens: readonly string[],
  directoryEntries: readonly DirectoryClueEntry[],
  unreadByRoot: ReadonlyMap<string, UnreadSpanHint>,
  exposureByRoot: ReadonlyMap<string, SourceExposureDescriptor>,
  defaultWorkspaceId: string | undefined,
  unaddressableClues: Array<Extract<ObservationReadTarget, { kind: "unaddressable_clue" }>>
): GapLegalAction | null {
  for (const entry of directoryEntries) {
    const entryTokens = new Set(entry.tokens ?? tokenizeNeutral(`${entry.line} ${entry.opening_quote ?? ""}`));
    const matched = anchorTokens.filter((t) => entryTokens.has(t.toLowerCase()));
    if (matched.length === 0) continue;
    if (entry.delivery_id === undefined) {
      unaddressableClues.push({ kind: "unaddressable_clue", label: entry.label, reason: "missing_delivery_id" });
      continue;
    }
    const workspaceId = entry.workspace_id ?? defaultWorkspaceId ?? obs.workspace_id;
    return GapLegalActionSchema.parse({
      kind: "open_directory_entry",
      label: entry.label,
      matched_tokens: matched,
      target: { kind: "delivery_slot", workspace_id: workspaceId, delivery_id: entry.delivery_id, label: entry.label }
    });
  }

  const unread = unreadByRoot.get(obs.root_id);
  const exposure = exposureByRoot.get(obs.root_id);
  if (unread !== undefined && exposure !== undefined) {
    const target: RoutableObservationReadTarget = {
      kind: "pinned_source",
      workspace_id: exposure.workspace_id,
      root_id: exposure.root_id,
      source_version: exposure.source_version,
      content_digest: exposure.content_digest,
      ...(unread.delivery_id ?? exposure.delivery_slot?.delivery_id ? { delivery_id: unread.delivery_id ?? exposure.delivery_slot?.delivery_id } : {}),
      ...(unread.label ?? exposure.delivery_slot?.label ? { label: unread.label ?? exposure.delivery_slot?.label } : {})
    };
    if (unread.next_offset > 0) {
      return GapLegalActionSchema.parse({ kind: "open_at", root_id: unread.root_id, byte_offset: unread.next_offset, target });
    }
    if (unread.has_prev_turn || unread.has_next_turn) {
      return GapLegalActionSchema.parse({ kind: "adjacent_turns", root_id: unread.root_id, adjacent_turns: 2, target });
    }
  }

  const bridgeTokens = anchorTokens.slice(0, 6);
  if (bridgeTokens.length === 0) return null;
  return GapLegalActionSchema.parse({
    kind: "bridge_recall",
    query_hint: bridgeTokens.join(" "),
    bridge_tokens: bridgeTokens
  });
}

function registerGap(
  taskRevision: string,
  citedObsIds: readonly string[],
  disagreement: readonly [string, string],
  distinction: MissingDistinction,
  legalAction: GapLegalAction,
  settledSet: ReadonlySet<string>,
  gapsByKey: Map<string, TaskObservationGap>
): void {
  const actionKey = canonicalJson(legalAction);
  if (settledSet.has(actionKey) || gapsByKey.has(actionKey)) return;
  const gapId = canonicalJson([taskRevision, distinction, actionKey]);
  gapsByKey.set(actionKey, TaskObservationGapSchema.parse({
    gap_id: gapId,
    action_key: actionKey,
    task_revision: taskRevision,
    cited_observation_ids: citedObsIds,
    disagreement: [disagreement[0], disagreement[1]],
    missing_distinction: distinction,
    legal_action: legalAction,
    evidence_weight: 0
  }));
}

function extractObservationAnchorTokens(obs: GroundedObservation, queryTokenSet: ReadonlySet<string>): readonly string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (raw: string): void => {
    const trimmed = raw.trim();
    const lower = trimmed.toLowerCase();
    if (trimmed.length === 0 || queryTokenSet.has(lower) || seen.has(lower)) return;
    seen.add(lower);
    out.push(trimmed);
  };
  if (obs.canonical_key !== undefined) push(obs.canonical_key);
  for (const key of obs.compatibility_keys) push(key);
  for (const tok of tokenizeNeutral(obs.verbatim_text)) push(tok);
  return out;
}

function tokenizeNeutral(text: string): readonly string[] {
  return (text.normalize("NFC").match(NEUTRAL_TOKEN_RE) ?? []).map((t) => t.toLowerCase());
}

function resolveExecutionStatus(
  session: TaskObservationSession,
  gaps: readonly TaskObservationGap[],
  actionCostEstimate: number
): TaskExecutionStatus {
  if (session.cancelled) return "cancelled";
  if (session.last_read_failed) return "read_failed";
  if (gaps.length === 0) return "action_exhausted";
  const reservation = checkObservationReservation(session, actionCostEstimate);
  return reservation.allowed ? "action_available" : "budget_exhausted";
}

function dedupeUnaddressable(
  clues: readonly Extract<ObservationReadTarget, { kind: "unaddressable_clue" }>[]
): readonly Extract<ObservationReadTarget, { kind: "unaddressable_clue" }>[] {
  const seen = new Set<string>();
  const out: Array<Extract<ObservationReadTarget, { kind: "unaddressable_clue" }>> = [];
  for (const clue of clues) {
    const key = canonicalJson(clue);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clue);
    }
  }
  return out;
}

function bigintBinomial(n: number, k: number): bigint {
  if (k < 0 || k > n) return 0n;
  const effK = Math.min(k, n - k);
  let num = 1n;
  let den = 1n;
  for (let i = 1; i <= effK; i += 1) {
    num *= BigInt(n - effK + i);
    den *= BigInt(i);
  }
  return num / den;
}
