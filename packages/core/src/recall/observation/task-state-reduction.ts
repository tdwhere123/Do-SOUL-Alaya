import {
  compareObservationInstants, observationInstantOrderKey,
  type GroundedEqualityEdge, type GroundedObservation, type IntensiveStateResolution,
  type SemanticStatus, type StateRevisionSummary, type SynthesizedComponentSummary, type TaskContract
} from "@do-soul/alaya-protocol";
import { resolveEffectiveObservationInstant } from "./mention-component-contraction.js";
import { evaluatePremiseGoalRow, matchesPremiseGoal, normalizeBindingValue } from "./premise-bindings.js";
import type { RelationalComponent } from "./verifiable-relational-algebra.js";

type StateEntry = Readonly<{ obs: GroundedObservation; qualification: "true" | "unknown" }>;
type StateGroup = Readonly<{ key: string; entries: readonly StateEntry[] }>;
type StateOrder = Readonly<{ ordered: readonly StateEntry[]; superseded: ReadonlySet<string>; cyclic: boolean }>;
type OccurrenceInterval = Readonly<{ start_iso: string; end_iso: string }>;

type RevisionOperand = Pick<GroundedObservation, "measure" | "bindings" | "canonical_key">;

function explicitStateKey(obs: RevisionOperand): string | undefined {
  return obs.measure?.state_key ?? obs.bindings?.state_key;
}

export function sameStateRevisionDomain(next: RevisionOperand, prior: RevisionOperand): boolean {
  const nextKey = explicitStateKey(next), priorKey = explicitStateKey(prior);
  if (nextKey !== undefined || priorKey !== undefined) {
    return nextKey !== undefined && priorKey !== undefined && normalizeBindingValue(nextKey) === normalizeBindingValue(priorKey);
  }
  const left = next.canonical_key, right = prior.canonical_key;
  return left === undefined || right === undefined ? left === right : normalizeBindingValue(left) === normalizeBindingValue(right);
}

function stateAtCutoff(entry: StateEntry, cutoff: string | undefined): StateEntry | undefined {
  if (cutoff === undefined) return entry;
  const interval = explicitOccurrenceInterval(entry.obs);
  const earliest = interval?.start_iso ?? resolveEffectiveObservationInstant(entry.obs);
  if (earliest !== undefined && compareObservationInstants(earliest, cutoff) === 1) return undefined;
  return interval !== undefined && compareObservationInstants(interval.end_iso, cutoff) === 1
    ? { ...entry, qualification: "unknown" } : entry;
}

function stateGroups(entries: readonly StateEntry[], equalities: readonly GroundedEqualityEdge[], contract: TaskContract, useObjectiveCutoff = false): StateGroup[] {
  const byId = new Map<string, { key: string; explicit: boolean; entries: StateEntry[] }>();
  const byKey = new Map<string, NonNullable<ReturnType<typeof byId.get>>>();
  const cutoff = useObjectiveCutoff && contract.objective.kind === "latest" ? contract.objective.as_of_iso : undefined;
  for (const original of entries) {
    const entry = stateAtCutoff(original, cutoff);
    if (entry === undefined) continue;
    const { obs } = entry;
    if (obs.measure?.kind === "extensive" || (obs.measure === undefined && obs.state_value === undefined)) continue;
    const explicit = explicitStateKey(obs);
    // A legacy scalar task has one state dimension even when its values have distinct display keys.
    const key = explicit ?? (obs.measure?.kind === "intensive" ? obs.canonical_key : undefined) ?? "default_state";
    const normalizedKey = normalizeBindingValue(key);
    const group = byKey.get(normalizedKey) ?? { key, explicit: false, entries: [] };
    group.explicit ||= explicit !== undefined;
    group.entries.push(entry);
    byKey.set(normalizedKey, group);
    byId.set(obs.observation_id, group);
  }
  const connect = (leftId: string, rightId: string): void => {
    const left = byId.get(leftId), right = byId.get(rightId);
    if (left === undefined || right === undefined || left === right || (left.explicit && right.explicit)) return;
    const keep = right.explicit ? right : left, move = keep === left ? right : left;
    for (const entry of move.entries) byId.set(entry.obs.observation_id, keep);
    keep.entries.push(...move.entries);
  };
  const operands = new Map(entries.map(({ obs }) => [obs.observation_id, obs]));
  for (const { obs } of entries) {
    const prior = obs.supersedes_observation_id === undefined ? undefined : operands.get(obs.supersedes_observation_id);
    if (prior !== undefined && sameStateRevisionDomain(obs, prior)) connect(obs.observation_id, prior.observation_id);
  }
  for (const edge of equalities) connect(edge.left_observation_id, edge.right_observation_id);
  return [...new Set(byId.values())].map((group) => {
    const values = group.entries.filter(({ obs }) => obs.measure?.kind === "intensive" || hasDistinctStateValue(obs, group.key));
    return values.length === 0 ? group : { ...group, entries: values };
  });
}

function hasDistinctStateValue(obs: GroundedObservation, groupKey: string): boolean {
  const normalize = (value: string) => value.normalize("NFKC").trim().toLowerCase();
  const value = normalize(obs.state_value ?? "");
  return value !== "" && value !== normalize(groupKey) && value !== normalize(explicitStateKey(obs) ?? "");
}

function explicitOccurrenceInterval(obs: GroundedObservation): OccurrenceInterval | undefined {
  if (obs.temporal_reading.kind === "interval") {
    return { start_iso: obs.temporal_reading.start_iso, end_iso: obs.temporal_reading.end_iso };
  }
  const instant = obs.effective_at_iso;
  return instant === undefined ? undefined : { start_iso: instant, end_iso: instant };
}

function compareStateOrder(left: StateEntry, right: StateEntry): number {
  const l = explicitOccurrenceInterval(left.obs);
  const r = explicitOccurrenceInterval(right.obs);
  if (l !== undefined && r !== undefined) {
    if (compareObservationInstants(l.end_iso, r.start_iso) === -1) return -1;
    if (compareObservationInstants(r.end_iso, l.start_iso) === -1) return 1;
    return 0;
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
function hasUnanchoredSupersession(obs: GroundedObservation, prior: GroundedObservation): boolean {
  return explicitOccurrenceInterval(obs) === undefined && explicitOccurrenceInterval(prior) !== undefined;
}

export function isEffectiveSupersession(obs: GroundedObservation, prior: GroundedObservation | undefined): boolean {
  return prior !== undefined && sameStateRevisionDomain(obs, prior) && !hasUnanchoredSupersession(obs, prior);
}

function orderRevisions(group: StateGroup): StateOrder {
  const byId = new Map(group.entries.map((entry) => [entry.obs.observation_id, entry]));
  const children = new Map<string, StateEntry[]>(), ready: StateEntry[] = [];
  for (const entry of group.entries) {
    const prior = entry.obs.supersedes_observation_id;
    if (prior === undefined || !isEffectiveSupersession(entry.obs, byId.get(prior)?.obs)) ready.push(entry);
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
    if (entry.qualification === "true" && prior !== undefined && isEffectiveSupersession(entry.obs, byId.get(prior)?.obs)) {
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
  const confirmed = active.filter((entry) => entry.qualification === "true");
  const maximal = active.filter((entry) => !confirmed.some((other) => {
    if (other === entry) return false;
    const recorded = entry.obs.recorded_at;
    const otherInterval = explicitOccurrenceInterval(other.obs);
    if (otherInterval !== undefined && explicitOccurrenceInterval(entry.obs) === undefined && entry.qualification === "unknown") {
      return recorded !== undefined && compareObservationInstants(recorded, otherInterval.start_iso) === -1;
    }
    return compareStateOrder(entry, other) < 0;
  }));
  const winner = maximal.filter((entry) => entry.qualification === "true").at(-1) ?? maximal.at(-1)!;
  const ties = maximal.filter((other) => other !== winner && stateValue(other.obs) !== stateValue(winner.obs));
  const blocked = winner.qualification === "unknown" || ties.some((entry) => entry.qualification === "unknown") ||
    order.ordered.some(({ obs }) =>
      obs.supersedes_observation_id === winner.obs.observation_id && sameStateRevisionDomain(obs, winner.obs) && hasUnanchoredSupersession(obs, winner.obs));
  return { winner, ties, blocked, maximal };
}

export function evaluateScopedLatest(entries: readonly StateEntry[], equalities: readonly GroundedEqualityEdge[], contract: TaskContract) {
  const groups = stateGroups(entries, equalities, contract, true);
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
  const groups = stateGroups(entries, equalities, contract, true);
  const primaryGroup = selectPrimaryGroup(groups, contract);
  const revisions: StateRevisionSummary[] = [], resolutions: IntensiveStateResolution[] = [];
  let primary: SynthesizedComponentSummary | null = null;
  for (const group of groups) {
    const order = orderRevisions(group);
    const { winner, ties, blocked, maximal } = selectActiveRevision(order);
    const source = byId.get(winner.obs.observation_id)!.summary;
    const summary = { ...summarize(source, winner.obs), qualification: winner.qualification, superseded: false };
    if (group === primaryGroup && !order.cyclic && ties.length === 0 && !blocked) primary = summary;
    resolutions.push({
      state_key: group.key, active_component_id: summary.component_id, value: stateValue(winner.obs),
      numeric_value: summary.numeric_value, unit: summary.measure?.unit ?? null,
      effective_iso: summary.effective_iso, recorded_at: summary.recorded_at, representative_quote: summary.representative_quote,
      status: order.cyclic || ties.length > 0 || blocked ? "ambiguous" : summary.effective_iso === null ? "undated"
        : group === primaryGroup && status === "certified_complete" && contract.objective.kind === "latest" ? "certified" : "unique_observed",
      superseded_observation_ids: [...order.superseded],
      maximal_alternatives: (order.cyclic ? group.entries : maximal).map(({ obs, qualification }) => ({
        observation_id: obs.observation_id,
        value: stateValue(obs),
        qualification,
        occurrence_interval: explicitOccurrenceInterval(obs) ?? null
      }))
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
