import {
  compareObservationInstants, observationInstantOrderKey,
  type GroundedEqualityEdge, type GroundedObservation, type IntensiveStateResolution,
  type SemanticStatus, type StateRevisionSummary, type SynthesizedComponentSummary, type TaskContract
} from "@do-soul/alaya-protocol";
import { resolveEffectiveObservationInstant } from "./mention-component-contraction.js";
import { evaluatePremiseGoalRow, matchesPremiseGoal } from "./premise-bindings.js";
import type { RelationalComponent } from "./verifiable-relational-algebra.js";

type StateEntry = Readonly<{ obs: GroundedObservation; qualification: "true" | "unknown" }>;
type StateGroup = Readonly<{ key: string; entries: readonly StateEntry[] }>;
type StateOrder = Readonly<{ ordered: readonly StateEntry[]; superseded: ReadonlySet<string>; cyclic: boolean }>;
type OccurrenceInterval = Readonly<{ start_iso: string; end_iso: string }>;

function explicitStateKey(obs: GroundedObservation): string | undefined {
  return obs.measure?.state_key ?? obs.bindings?.state_key;
}

export function isWithinLatestCutoff(obs: GroundedObservation, contract: TaskContract): boolean {
  if (contract.objective.kind !== "latest" || contract.objective.as_of_iso === undefined) return true;
  const instant = resolveEffectiveObservationInstant(obs);
  return instant === undefined || (compareObservationInstants(instant, contract.objective.as_of_iso) ?? 1) <= 0;
}

function stateGroups(entries: readonly StateEntry[], equalities: readonly GroundedEqualityEdge[], contract: TaskContract): StateGroup[] {
  const byId = new Map<string, { key: string; explicit: boolean; entries: StateEntry[] }>();
  const byKey = new Map<string, NonNullable<ReturnType<typeof byId.get>>>();
  for (const entry of entries) {
    const { obs } = entry;
    if (obs.measure?.kind === "extensive" || (obs.measure === undefined &&
      (contract.objective.kind !== "latest" || obs.state_value === undefined))) continue;
    if (!isWithinLatestCutoff(obs, contract)) continue;
    const explicit = explicitStateKey(obs);
    const key = explicit ?? obs.canonical_key ?? "default_state";
    const group = byKey.get(key) ?? { key, explicit: false, entries: [] };
    group.explicit ||= explicit !== undefined;
    group.entries.push(entry);
    byKey.set(key, group);
    byId.set(obs.observation_id, group);
  }
  if (contract.objective.kind !== "latest") return [...new Set(byId.values())];
  const connect = (leftId: string, rightId: string): void => {
    const left = byId.get(leftId), right = byId.get(rightId);
    if (left === undefined || right === undefined || left === right || (left.explicit && right.explicit)) return;
    const keep = right.explicit ? right : left, move = keep === left ? right : left;
    for (const entry of move.entries) byId.set(entry.obs.observation_id, keep);
    keep.entries.push(...move.entries);
  };
  for (const { obs } of entries) {
    if (obs.supersedes_observation_id !== undefined) connect(obs.observation_id, obs.supersedes_observation_id);
  }
  for (const edge of equalities) connect(edge.left_observation_id, edge.right_observation_id);
  return [...new Set(byId.values())].map((group) => {
    const values = group.entries.filter(({ obs }) => obs.measure?.kind === "intensive" || hasDistinctStateValue(obs, group.key, contract));
    return values.length === 0 ? group : { ...group, entries: values };
  });
}

function hasDistinctStateValue(obs: GroundedObservation, groupKey: string, contract: TaskContract): boolean {
  const normalize = (value: string) => value.normalize("NFKC").trim().toLowerCase().replace(/[\s_-]+/gu, " ");
  const value = normalize(obs.state_value ?? "");
  if (!value || value === normalize(groupKey) || value === normalize(explicitStateKey(obs) ?? "")) return false;
  const goals = contract.premise_goals ?? [];
  const applicable = goals.filter((goal) => obs.goal_ids?.includes(goal.goal_id) || goals.length === 1);
  const topicLabels = applicable.flatMap((goal) => [goal.predicate ?? "", ...(goal.focus_tokens ?? [])]);
  return !topicLabels.some((label) => value === normalize(label));
}

function explicitOccurrenceInterval(obs: GroundedObservation): OccurrenceInterval | undefined {
  if (obs.temporal_reading.kind === "interval") return obs.temporal_reading;
  const instant = obs.effective_at_iso;
  return instant === undefined ? undefined : { start_iso: instant, end_iso: instant };
}

function compareStateOrder(left: StateEntry, right: StateEntry): number {
  const l = explicitOccurrenceInterval(left.obs);
  const r = explicitOccurrenceInterval(right.obs);
  if (l !== undefined && r !== undefined) {
    if (compareObservationInstants(l.end_iso, r.start_iso) === -1) return -1;
    if (compareObservationInstants(r.end_iso, l.start_iso) === -1) return 1;
    return (compareObservationInstants(l.start_iso, r.start_iso) ?? 0) ||
      (compareObservationInstants(l.end_iso, r.end_iso) ?? 0);
  }
  // A recording time bounds an undated occurrence from above. An overlap favors the explicit occurrence.
  if (l !== undefined) return 1;
  if (r !== undefined) return -1;
  const leftRecorded = left.obs.recorded_at && observationInstantOrderKey(left.obs.recorded_at);
  const rightRecorded = right.obs.recorded_at && observationInstantOrderKey(right.obs.recorded_at);
  return leftRecorded && rightRecorded
    ? leftRecorded.localeCompare(rightRecorded) : Number(Boolean(leftRecorded)) - Number(Boolean(rightRecorded));
}

/** An unanchored revision cannot establish an overwrite of an explicitly dated occurrence. */
export function hasUnanchoredSupersession(obs: GroundedObservation, prior: GroundedObservation | undefined): boolean {
  return prior !== undefined && explicitOccurrenceInterval(obs) === undefined && explicitOccurrenceInterval(prior) !== undefined;
}

function orderRevisions(group: StateGroup): StateOrder {
  const byId = new Map(group.entries.map((entry) => [entry.obs.observation_id, entry]));
  const children = new Map<string, StateEntry[]>(), ready: StateEntry[] = [];
  for (const entry of group.entries) {
    const prior = entry.obs.supersedes_observation_id;
    if (prior === undefined || !byId.has(prior) || hasUnanchoredSupersession(entry.obs, byId.get(prior)?.obs)) ready.push(entry);
    else {
      const bucket = children.get(prior) ?? [];
      bucket.push(entry);
      children.set(prior, bucket);
    }
  }
  const ordered: StateEntry[] = [], superseded = new Set<string>();
  while (ready.length > 0) {
    ready.sort((a, b) => compareStateOrder(a, b) || a.obs.observation_id.localeCompare(b.obs.observation_id));
    const entry = ready.shift()!;
    ordered.push(entry);
    ready.push(...(children.get(entry.obs.observation_id) ?? []));
    const prior = entry.obs.supersedes_observation_id;
    if (entry.qualification === "true" && prior !== undefined && byId.has(prior) &&
      !hasUnanchoredSupersession(entry.obs, byId.get(prior)?.obs)) {
      superseded.add(prior);
    }
  }
  const cyclic = ordered.length < group.entries.length;
  if (cyclic) {
    const visited = new Set(ordered);
    ordered.push(...group.entries.filter((entry) => !visited.has(entry)));
  }
  return { ordered, superseded, cyclic };
}

function stateValue(obs: GroundedObservation): string {
  return obs.state_value?.trim() || (obs.measure === undefined ? obs.canonical_key ?? obs.verbatim_text : String(obs.measure.value));
}

function selectPrimaryGroup(groups: readonly StateGroup[], contract: TaskContract): StateGroup | undefined {
  const goals = contract.premise_goals ?? [], primary = goals[0];
  const evidenceRank = (group: StateGroup): readonly [number, number, number] => {
    const primaryRows = primary === undefined ? [] : group.entries.filter(({ obs }) =>
      evaluatePremiseGoalRow(obs, primary, goals).status !== "unwitnessed");
    const confirmed = group.entries.filter((entry) => entry.qualification === "true");
    const witnessesPrimary = primary !== undefined && primaryRows.some(
      (entry) => entry.qualification === "true" && matchesPremiseGoal(entry.obs, primary, goals)
    );
    return [
      witnessesPrimary ? 2 : primaryRows.length > 0 ? 1 : 0, confirmed.length,
      Number(group.entries.some(({ obs }) => obs.measure?.kind === "intensive"))
    ];
  };
  const compareRank = (left: ReturnType<typeof evidenceRank>, right: ReturnType<typeof evidenceRank>): number =>
    left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
  const ranked = groups.map((group) => ({ group, rank: evidenceRank(group), newest: group.entries.reduce(
    (newest, entry) => compareStateOrder(entry, newest) > 0 ? entry : newest, group.entries[0]!
  ) })).sort((left, right) =>
    compareRank(right.rank, left.rank) || compareStateOrder(right.newest, left.newest) || left.group.key.localeCompare(right.group.key)
  );
  const [best, next] = ranked;
  if (best === undefined) return undefined;
  // Date order resolves revisions within a dimension. It cannot break a tie between explicit dimensions.
  if (next !== undefined && compareRank(best.rank, next.rank) === 0 &&
    [best, next].some(({ group }) => group.entries.some(({ obs }) => explicitStateKey(obs) !== undefined))) return undefined;
  return best.group;
}

function selectActiveRevision(order: StateOrder) {
  const active = order.ordered.filter(({ obs }) => !order.superseded.has(obs.observation_id));
  const winner = active.filter((entry) => entry.qualification === "true").at(-1) ?? active.at(-1)!;
  const ties = active.filter((other) => other !== winner && other.qualification === "true" &&
    compareStateOrder(other, winner) === 0 && stateValue(other.obs) !== stateValue(winner.obs));
  const occurrence = explicitOccurrenceInterval(winner.obs);
  const conflictingOverwrite = occurrence !== undefined && order.ordered.some(({ obs }) =>
    obs.supersedes_observation_id === winner.obs.observation_id && hasUnanchoredSupersession(obs, winner.obs));
  const blocked = conflictingOverwrite || active.some((other) => {
    if (other.qualification !== "unknown") return false;
    const supersedesWinner = other.obs.supersedes_observation_id === winner.obs.observation_id;
    if (other === winner || supersedesWinner) return true;
    const recorded = other.obs.recorded_at;
    if (occurrence !== undefined && explicitOccurrenceInterval(other.obs) === undefined) {
      return recorded === undefined || compareObservationInstants(recorded, occurrence.start_iso) !== -1;
    }
    return resolveEffectiveObservationInstant(other.obs) === undefined || compareStateOrder(other, winner) >= 0;
  });
  return { winner, ties, blocked };
}

export function hasScopedStateOperands(observations: readonly GroundedObservation[], contract: TaskContract): boolean {
  return contract.objective.kind === "latest" && ((contract.premise_goals?.length ?? 0) > 0 || observations.some(
    (obs) => obs.measure !== undefined || obs.supersedes_observation_id !== undefined || explicitStateKey(obs) !== undefined
  ));
}

export function evaluateScopedLatest(entries: readonly StateEntry[], equalities: readonly GroundedEqualityEdge[], contract: TaskContract) {
  const groups = stateGroups(entries, equalities, contract);
  const primary = selectPrimaryGroup(groups, contract);
  if (primary === undefined) return { stateValue: null, blockedByUnknown: groups.length > 0, tieIds: [] };
  const order = orderRevisions(primary);
  const { winner, blocked, ties } = selectActiveRevision(order);
  const undated = resolveEffectiveObservationInstant(winner.obs) === undefined;
  return {
    stateValue: order.cyclic || blocked || undated || ties.length > 0 ? null : stateValue(winner.obs),
    blockedByUnknown: order.cyclic || blocked || undated,
    tieIds: ties.length === 0 ? [] : [winner, ...ties].map(({ obs }) => obs.observation_id).sort()
  };
}

export function resolveIntensiveStates(
  components: readonly RelationalComponent[], equalities: readonly GroundedEqualityEdge[], contract: TaskContract, status: SemanticStatus,
  summarize: (source: SynthesizedComponentSummary, obs: GroundedObservation) => SynthesizedComponentSummary
): Readonly<{
  resolutions: readonly IntensiveStateResolution[];
  revisions: readonly StateRevisionSummary[];
  primary: SynthesizedComponentSummary | null;
}> {
  const byId = new Map<string, RelationalComponent>();
  const entries: StateEntry[] = [];
  for (const component of components) {
    for (const obs of component.viable) {
      byId.set(obs.observation_id, component);
      entries.push({ obs, qualification: component.summary.qualification === "true" && component.confirmed.includes(obs) ? "true" : "unknown" });
    }
  }
  const groups = stateGroups(entries, equalities, contract);
  const primaryGroup = selectPrimaryGroup(groups, contract);
  const revisions: StateRevisionSummary[] = [], resolutions: IntensiveStateResolution[] = [];
  let primary: SynthesizedComponentSummary | null = null;
  for (const group of groups) {
    const order = orderRevisions(group);
    const { winner, ties, blocked } = selectActiveRevision(order);
    const source = byId.get(winner.obs.observation_id)!.summary;
    const summary = { ...summarize(source, winner.obs), qualification: winner.qualification, superseded: false };
    if (group === primaryGroup) primary = summary;
    resolutions.push({
      state_key: group.key, active_component_id: summary.component_id, value: stateValue(winner.obs),
      numeric_value: summary.numeric_value, unit: summary.measure?.unit ?? null,
      effective_iso: summary.effective_iso, recorded_at: summary.recorded_at, representative_quote: summary.representative_quote,
      status: order.cyclic || ties.length > 0 || blocked ? "ambiguous" : summary.effective_iso === null ? "undated"
        : group === primaryGroup && status === "certified_complete" && contract.objective.kind === "latest" ? "certified" : "unique_observed",
      superseded_observation_ids: [...order.superseded]
    });
    for (const { obs, qualification } of order.ordered) {
      const instant = resolveEffectiveObservationInstant(obs);
      if (instant === undefined) continue;
      revisions.push({
        observation_id: obs.observation_id, state_key: group.key, effective_iso: instant, state_value: obs.state_value ?? null,
        measure: obs.measure ?? null, superseded: order.superseded.has(obs.observation_id), qualification
      });
    }
  }
  return { resolutions, revisions, primary };
}
