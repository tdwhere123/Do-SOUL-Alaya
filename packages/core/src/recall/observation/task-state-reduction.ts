import {
  canonicalJson,
  compareObservationInstants, observationInstantOrderKey,
  type GroundedEqualityEdge, type GroundedObservation, type IntensiveStateResolution,
  type SemanticStatus, type StateRevisionSummary, type SynthesizedComponentSummary, type TaskContract
} from "@do-soul/alaya-protocol";
import { resolveEffectiveObservationInstant, resolveExplicitObservationInterval } from "./mention-component-contraction.js";
import { evaluatePremiseGoalRow, matchesPremiseGoal, normalizeBindingValue, readJoinDomainValue } from "./premise-bindings.js";
import { canonicalStateValue } from "./state-value-grounding.js";
import type { RelationalComponent } from "./verifiable-relational-algebra.js";

type StateEntry = Readonly<{ obs: GroundedObservation; qualification: "true" | "unknown" }>;
type StateGroup = Readonly<{ key: string; normDim: string; holder: string | undefined; unkeyed: boolean; entries: readonly StateEntry[] }>;
type StateOrder = Readonly<{ ordered: readonly StateEntry[]; superseded: ReadonlySet<string>; cyclic: boolean }>;
type OccurrenceInterval = Readonly<{ start_iso: string; end_iso: string }>;
export type LatestStateAnswer = Readonly<{ value: string; comparisonKey: string }>;

type RevisionOperand = Pick<GroundedObservation, "measure" | "bindings" | "canonical_key">
  & Partial<Pick<GroundedObservation, "observation_id" | "state_value" | "subject_match">>;
type RevisionContract = Pick<TaskContract, "subject_requirement"> & Partial<Pick<TaskContract, "objective">>;

function explicitStateKey(obs: RevisionOperand): string | undefined {
  return obs.measure?.state_key ?? obs.bindings?.state_key;
}

function stateDimension(obs: RevisionOperand): string | undefined {
  return explicitStateKey(obs) ?? (obs.measure?.kind === "intensive" ? obs.canonical_key : undefined);
}

function isUnkeyedIntensiveState(obs: RevisionOperand, contract?: RevisionContract): boolean {
  return contract?.objective !== undefined && contract.objective.kind !== "latest" &&
    obs.measure?.kind === "intensive" && stateDimension(obs) === undefined;
}

export function resolveStateHolderKey(
  obs: RevisionOperand,
  contract?: Pick<TaskContract, "subject_requirement">
): string | undefined {
  const explicitHolder = readJoinDomainValue(obs.bindings, "holder");
  if (explicitHolder !== undefined) return explicitHolder;
  const stateValNorm = obs.state_value === undefined ? undefined : normalizeBindingValue(obs.state_value);
  const stateKeyRaw = explicitStateKey(obs);
  const stateKeyNorm = stateKeyRaw === undefined ? undefined : normalizeBindingValue(stateKeyRaw);
  for (const key of ["entity", "event_instance", "activity"] as const) {
    const val = readJoinDomainValue(obs.bindings, key);
    if (val === undefined) continue;
    if ((stateValNorm === undefined || val !== stateValNorm) && (stateKeyNorm === undefined || val !== stateKeyNorm)) {
      return val;
    }
  }
  if (contract?.subject_requirement === "attributed_match" && obs.subject_match === "true") {
    return readJoinDomainValue(obs.bindings, "actor");
  }
  return undefined;
}

function areConnectedByEqualityEdges(leftId: string | undefined, rightId: string | undefined, equalities?: readonly GroundedEqualityEdge[]): boolean {
  if (leftId === undefined || rightId === undefined || equalities === undefined || equalities.length === 0) return false;
  if (leftId === rightId) return true;
  const parent = new Map<string, string>();
  const find = (id: string): string => {
    if (!parent.has(id)) parent.set(id, id);
    let cur = id;
    while (parent.get(cur) !== cur) cur = parent.get(cur)!;
    let node = id;
    while (node !== cur) {
      const next = parent.get(node)!;
      parent.set(node, cur);
      node = next;
    }
    return cur;
  };
  for (const edge of equalities) {
    const a = find(edge.left_observation_id), b = find(edge.right_observation_id);
    if (a !== b) parent.set(a < b ? b : a, a < b ? a : b);
  }
  return parent.has(leftId) && parent.has(rightId) && find(leftId) === find(rightId);
}

export function sameStateRevisionDomain(
  next: RevisionOperand,
  prior: RevisionOperand,
  contract?: RevisionContract,
  equalities?: readonly GroundedEqualityEdge[]
): boolean {
  if (isUnkeyedIntensiveState(next, contract) || isUnkeyedIntensiveState(prior, contract)) return false;
  const nextKey = explicitStateKey(next), priorKey = explicitStateKey(prior);
  if (nextKey !== undefined || priorKey !== undefined) {
    if (nextKey === undefined || priorKey === undefined || normalizeBindingValue(nextKey) !== normalizeBindingValue(priorKey)) {
      return false;
    }
  } else {
    const left = next.canonical_key, right = prior.canonical_key;
    const dimOk = left === undefined || right === undefined ? left === right : normalizeBindingValue(left) === normalizeBindingValue(right);
    if (!dimOk) return false;
  }
  const hNext = resolveStateHolderKey(next, contract);
  const hPrior = resolveStateHolderKey(prior, contract);
  if (hNext !== undefined && hPrior !== undefined) return hNext === hPrior;
  if (hNext !== undefined || hPrior !== undefined) {
    return areConnectedByEqualityEdges(next.observation_id, prior.observation_id, equalities);
  }
  return true;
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
  const byId = new Map<string, Omit<StateGroup, "entries" | "holder"> & { holder: string | undefined; explicit: boolean; entries: StateEntry[] }>();
  const byKey = new Map<string, NonNullable<ReturnType<typeof byId.get>>>();
  const cutoff = useObjectiveCutoff ? contract.objective.as_of_iso : undefined;
  const parsed: Array<{ entry: StateEntry; key: string; normDim: string; holder: string | undefined; unkeyed: boolean; explicit: string | undefined }> = [];
  const dimsWithGroundedHolder = new Set<string>();
  for (const original of entries) {
    if (original.obs.referent_resolution === "collective_or_deictic" && original.obs.measure === undefined) continue;
    const entry = stateAtCutoff(original, cutoff);
    if (entry === undefined) continue;
    const { obs } = entry;
    if (obs.measure?.kind === "extensive" || (obs.measure === undefined && obs.state_value === undefined)) continue;
    const explicit = explicitStateKey(obs);
    if (explicit === undefined && obs.measure?.kind !== "intensive" && contract.objective.kind !== "latest") continue;
    // A legacy scalar task has one state dimension even when its values have distinct display keys.
    const dimension = stateDimension(obs);
    const unkeyed = isUnkeyedIntensiveState(obs, contract);
    const key = dimension ?? (unkeyed ? obs.observation_id : "default_state");
    const normDim = unkeyed ? "" : normalizeBindingValue(key);
    const holder = resolveStateHolderKey(obs, contract);
    if (holder !== undefined && !unkeyed) dimsWithGroundedHolder.add(normDim);
    parsed.push({ entry, key, normDim, holder, explicit, unkeyed });
  }
  for (const { entry, key, normDim, holder, explicit, unkeyed } of parsed) {
    const groupKey = unkeyed ? canonicalJson(["unkeyed", key]) : holder !== undefined
      ? canonicalJson(["holder", holder, normDim])
      : dimsWithGroundedHolder.has(normDim)
        ? canonicalJson(["unbound", entry.obs.observation_id, normDim])
        : canonicalJson(["scalar", normDim]);
    const group = byKey.get(groupKey) ?? { key, normDim, holder, unkeyed, explicit: false, entries: [] };
    group.explicit ||= explicit !== undefined;
    group.entries.push(entry);
    byKey.set(groupKey, group);
    byId.set(entry.obs.observation_id, group);
  }
  const connect = (leftId: string, rightId: string, viaEqualityEdge: boolean): void => {
    const left = byId.get(leftId), right = byId.get(rightId);
    if (left === undefined || right === undefined || left === right || left.unkeyed || right.unkeyed) return;
    if (left.explicit && right.explicit && left.normDim !== right.normDim) return;
    if (left.holder !== undefined && right.holder !== undefined && left.holder !== right.holder) return;
    if ((left.holder !== undefined) !== (right.holder !== undefined) && !viaEqualityEdge) return;
    const keep = left.holder !== undefined ? left : right.holder !== undefined ? right : right.explicit ? right : left;
    const move = keep === left ? right : left;
    keep.holder ??= move.holder;
    keep.explicit ||= move.explicit;
    for (const entry of move.entries) byId.set(entry.obs.observation_id, keep);
    keep.entries.push(...move.entries);
  };
  for (const edge of equalities) connect(edge.left_observation_id, edge.right_observation_id, true);
  const operands = new Map(entries.map(({ obs }) => [obs.observation_id, obs]));
  for (const { obs } of entries) {
    const prior = obs.supersedes_observation_id === undefined ? undefined : operands.get(obs.supersedes_observation_id);
    if (prior !== undefined && sameStateRevisionDomain(obs, prior, contract, equalities)) {
      connect(obs.observation_id, prior.observation_id, areConnectedByEqualityEdges(obs.observation_id, prior.observation_id, equalities));
    }
  }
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
  return resolveExplicitObservationInterval(obs);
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

export function isEffectiveSupersession(
  obs: GroundedObservation,
  prior: GroundedObservation | undefined,
  contract?: RevisionContract,
  equalities?: readonly GroundedEqualityEdge[]
): boolean {
  return prior !== undefined && sameStateRevisionDomain(obs, prior, contract, equalities) && !hasUnanchoredSupersession(obs, prior);
}

function orderRevisions(group: StateGroup, contract: TaskContract, equalities: readonly GroundedEqualityEdge[]): StateOrder {
  const byId = new Map(group.entries.map((entry) => [entry.obs.observation_id, entry]));
  const children = new Map<string, StateEntry[]>(), ready: StateEntry[] = [];
  for (const entry of group.entries) {
    const prior = entry.obs.supersedes_observation_id;
    if (prior === undefined || !isEffectiveSupersession(entry.obs, byId.get(prior)?.obs, contract, equalities)) ready.push(entry);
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
    if (entry.qualification === "true" && prior !== undefined && isEffectiveSupersession(entry.obs, byId.get(prior)?.obs, contract, equalities)) {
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
  const evidenceRank = (group: StateGroup): readonly [number, number, number, number] => {
    const primaryRows = primary === undefined ? [] : group.entries.filter(({ obs }) =>
      evaluatePremiseGoalRow(obs, primary, goals).status !== "unwitnessed");
    const confirmed = group.entries.filter((entry) => entry.qualification === "true");
    const witnessesPrimary = primary !== undefined && primaryRows.some(
      (entry) => entry.qualification === "true" && matchesPremiseGoal(entry.obs, primary, goals)
    );
    return [
      witnessesPrimary ? 2 : primaryRows.length > 0 ? 1 : 0,
      Number(group.holder !== undefined),
      confirmed.length,
      Number(group.entries.some(({ obs }) => obs.measure?.kind === "intensive"))
    ];
  };
  const compareRank = (left: ReturnType<typeof evidenceRank>, right: ReturnType<typeof evidenceRank>): number =>
    left[0] - right[0] || left[1] - right[1] || left[2] - right[2] || left[3] - right[3];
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

function selectActiveRevision(order: StateOrder, contract: TaskContract, equalities: readonly GroundedEqualityEdge[]) {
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
  const winnerValue = canonicalStateValue(stateValue(winner.obs), winner.obs.measure);
  const ties = maximal.filter((other) => other !== winner && canonicalStateValue(stateValue(other.obs), other.obs.measure) !== winnerValue);
  const blocked = winner.qualification === "unknown" || ties.some((entry) => entry.qualification === "unknown") ||
    order.ordered.some(({ obs }) =>
      obs.supersedes_observation_id === winner.obs.observation_id
      && sameStateRevisionDomain(obs, winner.obs, contract, equalities)
      && hasUnanchoredSupersession(obs, winner.obs));
  return { winner, winnerValue, ties, blocked, maximal };
}

export function evaluateScopedLatest(entries: readonly StateEntry[], equalities: readonly GroundedEqualityEdge[], contract: TaskContract) {
  const groups = stateGroups(entries, equalities, contract, true);
  const primary = selectPrimaryGroup(groups, contract);
  if (primary === undefined) return { stateAnswer: null, blockedByUnknown: groups.length > 0, tieIds: [] };
  const order = orderRevisions(primary, contract, equalities);
  const { winner, winnerValue, blocked, ties } = selectActiveRevision(order, contract, equalities);
  const undated = resolveEffectiveObservationInstant(winner.obs) === undefined;
  return {
    stateAnswer: order.cyclic || blocked || undated || ties.length > 0
      ? null : { value: stateValue(winner.obs), comparisonKey: winnerValue },
    blockedByUnknown: order.cyclic || blocked || undated,
    tieIds: ties.length === 0 ? [] : [winner, ...ties].map(({ obs }) => obs.observation_id).sort()
  };
}

function escapeStateToken(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < raw.length) {
      const lo = raw.charCodeAt(i + 1);
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        out += raw.slice(i, i + 2);
        i += 1;
        continue;
      }
    }
    if (code >= 0xd800 && code <= 0xdfff) {
      out += `%u${code.toString(16).padStart(4, "0")}`;
    } else if (code === 0x25) {
      out += "%25";
    } else if (code === 0x3a) {
      out += "%3A";
    } else if (code === 0x23) {
      out += "%23";
    } else {
      out += raw[i]!;
    }
  }
  return out;
}

function formatGroupStateKey(group: StateGroup, dimGroupCount: number): string {
  const escapedKey = escapeStateToken(group.key);
  if (group.unkeyed) return `unkeyed#${escapedKey}`;
  if (dimGroupCount <= 1) return escapedKey === group.key ? group.key : `dim#${escapedKey}`;
  if (group.holder !== undefined) return `${escapeStateToken(group.holder)}:${escapedKey}`;
  return `unbound#${escapeStateToken(group.entries[0]!.obs.observation_id)}:${escapedKey}`;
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
  const groupsByDim = new Map<string, number>();
  for (const group of groups) {
    if (group.unkeyed) continue;
    groupsByDim.set(group.normDim, (groupsByDim.get(group.normDim) ?? 0) + 1);
  }
  const primaryGroup = selectPrimaryGroup(groups.filter((group) => !group.unkeyed), contract);
  const revisions: StateRevisionSummary[] = [], resolutions: IntensiveStateResolution[] = [];
  let primary: SynthesizedComponentSummary | null = null;
  for (const group of groups) {
    const order = orderRevisions(group, contract, equalities);
    const { winner, ties, blocked, maximal } = selectActiveRevision(order, contract, equalities);
    const source = byId.get(winner.obs.observation_id)!.summary;
    const summary = { ...summarize(source, winner.obs), qualification: winner.qualification, superseded: false };
    // Keep unresolved alternatives and their qualification without selecting an active state.
    const ambiguous = order.cyclic || ties.length > 0 || blocked;
    if (group === primaryGroup && !ambiguous) primary = summary;
    const stateKey = formatGroupStateKey(group, groupsByDim.get(group.normDim) ?? 0);
    resolutions.push({
      state_key: stateKey, active_component_id: summary.component_id, value: stateValue(winner.obs),
      numeric_value: summary.numeric_value, unit: summary.measure?.unit ?? null,
      effective_iso: summary.effective_iso, recorded_at: summary.recorded_at, representative_quote: summary.representative_quote,
      status: ambiguous ? "ambiguous" : summary.effective_iso === null ? "undated"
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
        observation_id: obs.observation_id, state_key: stateKey, effective_iso: instant, state_value: obs.state_value ?? null,
        measure: obs.measure ?? null, superseded: order.superseded.has(obs.observation_id), qualification
      });
    }
  }
  return { resolutions, revisions, primary };
}
