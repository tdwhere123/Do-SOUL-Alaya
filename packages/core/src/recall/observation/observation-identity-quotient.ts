import {
  canonicalJson, SourceSemanticResourceLedger, type AuthoritativeEvidenceSynthesis, type GroundedDifferenceEdge,
  type GroundedEqualityEdge, type GroundedObservation, type ObservationIdentitySort, type TaskContract
} from "@do-soul/alaya-protocol";
import type { ThreeValuedTruth } from "./guard-model.js";
import { normalizeBindingValue, readJoinDomainValue } from "./premise-bindings.js";

type IdentityEntry = Readonly<{ observation: GroundedObservation; qualification: ThreeValuedTruth }>;
type IdentityQuotient = NonNullable<AuthoritativeEvidenceSynthesis["identity_quotient"]>;

const WEEKLY_DAY_COUNT = /\b(?:days?|weekdays?)\s+(?:a|per|each|every)\s+week\b/iu;

export function isWeekdayRecurrence(contract: Pick<TaskContract, "identity_sort">): boolean {
  return contract.identity_sort?.kind === "recurrence_slot" && contract.identity_sort.projection === "weekday";
}

export function inferWeekdayIdentitySort(contract: Pick<TaskContract, "identity_sort" | "objective" | "query_tokens">, queryText?: string) {
  if (contract.identity_sort !== undefined || (contract.objective.kind !== "exact_count" && contract.objective.kind !== "at_least_k")) {
    return undefined;
  }
  if (WEEKLY_DAY_COUNT.test(queryText ?? "") || WEEKLY_DAY_COUNT.test(contract.query_tokens?.join(" ") ?? "")) {
    return { kind: "recurrence_slot", projection: "weekday" } as const;
  }
  return undefined;
}

/** Emits structural_exact edges from the selected identity_sort without fabricating edges for unbound mentions or equated aliases. */
export function sortStructuralEdges(
  sort: ObservationIdentitySort,
  entries: readonly IdentityEntry[],
  activeEqEdges: readonly GroundedEqualityEdge[] = []
): Readonly<{ eqEdges: GroundedEqualityEdge[]; diffEdges: GroundedDifferenceEdge[] }> {
  const qualifyingIds: string[] = [];
  const groups = new Map<string, GroundedObservation[]>();
  for (const { observation, qualification } of entries) {
    if (qualification === "false") continue;
    qualifyingIds.push(observation.observation_id);
    const key = sortedIdentityKey(sort, observation);
    if (key === undefined) continue;
    const list = groups.get(key) ?? [];
    list.push(observation);
    groups.set(key, list);
  }
  const uf = buildEqualityUnionFind(qualifyingIds, activeEqEdges);
  const eqEdges: GroundedEqualityEdge[] = [];
  const reps: { key: string; obs: GroundedObservation }[] = [];
  for (const [key, list] of groups) {
    const anchor = list[0]!;
    reps.push({ key, obs: anchor });
    for (let i = 1; i < list.length; i += 1) {
      const member = list[i]!;
      uf.union(anchor.observation_id, member.observation_id);
      eqEdges.push({
        edge_id: `sort:eq:${sort.kind}:${eqEdges.length}`,
        left_observation_id: anchor.observation_id,
        right_observation_id: member.observation_id,
        epistemic_status: "structural_exact",
        supporting_spans: [anchor.mention_span, member.mention_span]
      });
    }
  }
  const diffEdges: GroundedDifferenceEdge[] = [];
  if (sort.kind !== "holder_item_class") {
    for (let i = 0; i < reps.length; i += 1) {
      for (let j = i + 1; j < reps.length; j += 1) {
        const left = reps[i]!.obs, right = reps[j]!.obs;
        if (uf.find(left.observation_id) === uf.find(right.observation_id)) continue;
        diffEdges.push({
          edge_id: `sort:diff:${sort.kind}:${diffEdges.length}`,
          left_observation_id: left.observation_id,
          right_observation_id: right.observation_id,
          epistemic_status: "structural_exact",
          supporting_spans: [left.mention_span, right.mention_span],
          reason: `distinct ${sort.kind} quotient keys`
        });
      }
    }
  }
  return { eqEdges, diffEdges };
}

export type BindingCanonicalizer = (
  key: string,
  value: string | undefined,
  obs?: Pick<GroundedObservation, "bindings" | "referent_resolution" | "canonical_key">
) => string | undefined;

export function canCanonicalizeObservationKey(
  obs: Pick<GroundedObservation, "bindings" | "referent_resolution" | "canonical_key">,
  key: string,
  identitySort?: ObservationIdentitySort
): boolean {
  if (obs.referent_resolution === "collective_or_deictic") return false;
  if (key === "referent") {
    const referent = readJoinDomainValue(obs.bindings, "referent");
    if (identitySort?.kind === "event_instance") {
      return referent === readJoinDomainValue(obs.bindings, "event_instance");
    }
    const entity = readJoinDomainValue(obs.bindings, "entity");
    if (identitySort?.kind === "entity") {
      return entity === undefined || referent === entity;
    }
    if (identitySort === undefined) {
      return (entity === undefined || referent === entity)
        && (obs.canonical_key === undefined || referent === normalizeBindingValue(obs.canonical_key));
    }
    return false;
  }
  if (key === "entity") return identitySort === undefined || identitySort.kind === "entity";
  if (key === "event_instance") return identitySort?.kind === "event_instance";
  if (key === "activity") return identitySort?.kind === "recurrence_slot" && identitySort.projection === "activity_slot";
  return false;
}

function allowedAliasKeys(identitySort?: ObservationIdentitySort): ReadonlySet<string> {
  if (identitySort === undefined) return new Set(["referent", "entity"]);
  if (identitySort.kind === "entity") return new Set(["entity", "referent"]);
  if (identitySort.kind === "event_instance") return new Set(["event_instance", "referent"]);
  if (identitySort.kind === "recurrence_slot" && identitySort.projection === "activity_slot") {
    return new Set(["activity"]);
  }
  return new Set();
}

/** Builds a component-scoped alias canonicalizer strictly scoped to the equality-established operand. */
export function buildComponentAliasCanonicalizer(
  groups: readonly (readonly GroundedObservation[])[],
  identitySort?: ObservationIdentitySort
): BindingCanonicalizer {
  const allowedKeys = allowedAliasKeys(identitySort);
  if (allowedKeys.size === 0) return (_key, value) => value;
  const byKey = new Map<string, Map<string, string>>();
  for (const key of allowedKeys) {
    const parent = new Map<string, string>();
    const find = (value: string): string => {
      if (!parent.has(value)) parent.set(value, value);
      let cur = value;
      while (parent.get(cur) !== cur) cur = parent.get(cur)!;
      let node = value;
      while (node !== cur) {
        const next = parent.get(node)!;
        parent.set(node, cur);
        node = next;
      }
      return cur;
    };
    const union = (a: string, b: string): void => {
      const ra = find(a), rb = find(b);
      if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
    };
    for (const group of groups) {
      let anchor: string | undefined;
      for (const obs of group) {
        if (!canCanonicalizeObservationKey(obs, key, identitySort)) continue;
        const value = readJoinDomainValue(obs.bindings, key);
        if (value === undefined) continue;
        if (anchor === undefined) {
          anchor = value;
          find(anchor);
        } else {
          union(anchor, value);
        }
      }
    }
    if (parent.size > 0) {
      const mapping = new Map<string, string>();
      for (const value of parent.keys()) mapping.set(value, find(value));
      byKey.set(key, mapping);
    }
  }
  return (key, value, obs) => {
    if (value === undefined || !allowedKeys.has(key)) return value;
    if (obs !== undefined && !canCanonicalizeObservationKey(obs, key, identitySort)) return value;
    if (obs === undefined && key === "referent" && identitySort?.kind === "event_instance") return value;
    return byKey.get(key)?.get(value) ?? value;
  };
}

/** Contract-selected identity uses structured operands, never lexical equivalence or a display label. */
export function projectIdentityQuotient(
  sort: ObservationIdentitySort,
  entries: readonly IdentityEntry[],
  activeEqEdges: readonly GroundedEqualityEdge[] = []
): IdentityQuotient {
  const viable = entries.filter(({ qualification }) => qualification !== "false");
  const uf = buildEqualityUnionFind(viable.map(({ observation }) => observation.observation_id), activeEqEdges);
  const byKey = new Map<string, string>();
  const rawKeys = new Map<string, string>();
  for (const { observation } of viable) {
    const rawKey = sortedIdentityKey(sort, observation);
    if (rawKey === undefined) continue;
    rawKeys.set(observation.observation_id, rawKey);
    const anchorId = byKey.get(rawKey);
    if (anchorId === undefined) byKey.set(rawKey, observation.observation_id);
    else uf.union(anchorId, observation.observation_id);
  }
  const compMinKey = new Map<string, string>();
  const resolved = viable.map(({ observation, qualification }) => {
    const root = uf.find(observation.observation_id);
    const rawKey = rawKeys.get(observation.observation_id);
    if (rawKey !== undefined) {
      const prev = compMinKey.get(root);
      if (prev === undefined || rawKey < prev) compMinKey.set(root, rawKey);
    }
    return { observation, qualification, root };
  });
  const witnessed = new Map<string, string[]>(), possible = new Map<string, string[]>();
  const holders = sort.kind === "holder_item_class" ? [...new Set(sort.holders.map(normalizeBindingValue))] : [];
  let unbound = 0;
  for (const { observation, qualification, root } of resolved) {
    const key = compMinKey.get(root);
    if (key === undefined) { unbound += 1; continue; }
    recordIdentity(possible, key, observation.observation_id);
    if (qualification === "true") recordIdentity(witnessed, key, observation.observation_id);
  }
  const lower = sort.kind === "holder_item_class" ? intersectHolderItems(holders, witnessed) : witnessed;
  const upper = sort.kind === "holder_item_class" ? intersectHolderItems(holders, possible) : possible;
  const upperCount = sort.kind === "holder_item_class" && unbound > 0 ? possible.size + unbound : upper.size + unbound;
  return {
    sort: sort.kind,
    witnessed: [...lower].sort(([a], [b]) => a.localeCompare(b)).map(([key, observation_ids]) => ({ key, observation_ids })),
    observed_count_range: [lower.size, sort.kind === "recurrence_slot" && sort.projection === "weekday" ? Math.min(7, upperCount) : upperCount]
  };
}

export function buildPairUnionFind(
  observationIds: readonly string[], pairs: readonly (readonly [string, string])[], meter?: SourceSemanticResourceLedger
) {
  const parent = new Map<string, string>(observationIds.map((id) => [id, id]));
  const find = (id: string): string => {
    if (!parent.has(id)) parent.set(id, id);
    let cur = id;
    while (parent.get(cur) !== cur) {
      meter?.charge(1, 0, "observation equality traversal");
      cur = parent.get(cur)!;
    }
    let node = id;
    while (node !== cur) {
      meter?.charge(1, 0, "observation equality compression");
      const next = parent.get(node)!;
      parent.set(node, cur);
      node = next;
    }
    return cur;
  };
  const union = (leftId: string, rightId: string): void => {
    const a = find(leftId), b = find(rightId);
    if (a !== b) parent.set(a < b ? b : a, a < b ? a : b);
  };
  for (const [leftId, rightId] of pairs) union(leftId, rightId);
  return { find, union };
}

function buildEqualityUnionFind(observationIds: readonly string[], edges: readonly GroundedEqualityEdge[]) {
  return buildPairUnionFind(observationIds, edges.map((e) => [e.left_observation_id, e.right_observation_id] as const));
}

function addSymmetricPair(graph: Map<string, Set<string>>, a: string, b: string): void {
  if (a === b) return;
  const setA = graph.get(a) ?? new Set<string>();
  setA.add(b);
  graph.set(a, setA);
  const setB = graph.get(b) ?? new Set<string>();
  setB.add(a);
  graph.set(b, setB);
}

/** Checks whether two must-equivalence roots can coalesce along may-equality edges without violating any must-difference. */
export function buildMayCoalesceChecker(params: Readonly<{
  observationIds: readonly string[];
  mustPairs: readonly (readonly [string, string])[];
  mayEqEdges: readonly GroundedEqualityEdge[];
  diffEdges: readonly GroundedDifferenceEdge[];
  meter?: SourceSemanticResourceLedger;
}>): Readonly<{ mustRootOf: (id: string) => string; mayCoalesceRoots: (rA: string, rB: string) => boolean }> {
  const meter = params.meter ?? new SourceSemanticResourceLedger({ work_units: 65_536, memory_bytes: 16_777_216 });
  meter.charge(
    1 + params.observationIds.length + params.mustPairs.length + params.mayEqEdges.length + params.diffEdges.length,
    64 + params.observationIds.length * 24,
    "may-coalesce graph"
  );
  const mustUf = buildPairUnionFind(params.observationIds, params.mustPairs);
  const mustDistinct = new Map<string, Set<string>>();
  for (const d of params.diffEdges) {
    addSymmetricPair(mustDistinct, mustUf.find(d.left_observation_id), mustUf.find(d.right_observation_id));
  }
  const isMustDistinct = (a: string, b: string): boolean => mustDistinct.get(a)?.has(b) === true;
  const mayAdj = new Map<string, Set<string>>();
  for (const e of params.mayEqEdges) {
    const ra = mustUf.find(e.left_observation_id);
    const rb = mustUf.find(e.right_observation_id);
    if (ra !== rb && !isMustDistinct(ra, rb)) addSymmetricPair(mayAdj, ra, rb);
  }
  const compIdByRoot = new Map<string, number>();
  let nextCompId = 0;
  for (const root of mayAdj.keys()) {
    if (compIdByRoot.has(root)) continue;
    const compId = nextCompId++;
    const queue = [root];
    compIdByRoot.set(root, compId);
    for (let head = 0; head < queue.length; head += 1) {
      const neighbors = mayAdj.get(queue[head]!);
      meter.charge(1 + (neighbors?.size ?? 0), 0, "may-coalesce component bfs");
      for (const neighbor of neighbors ?? []) {
        if (!compIdByRoot.has(neighbor)) {
          compIdByRoot.set(neighbor, compId);
          queue.push(neighbor);
        }
      }
    }
  }
  const compHasInternalDiff = new Set<number>();
  const conflictBearing = new Set<string>();
  for (const [u, neighbors] of mustDistinct) {
    meter.charge(1 + neighbors.size, 16, "may-coalesce internal diff scan");
    const cu = compIdByRoot.get(u);
    if (cu === undefined) continue;
    for (const v of neighbors) {
      if (compIdByRoot.get(v) === cu) {
        compHasInternalDiff.add(cu);
        conflictBearing.add(u);
        break;
      }
    }
  }
  const mayCoalesceRoots = (rStart: string, rTarget: string): boolean => checkRootsMayCoalesce({
    rStart, rTarget, mayAdj, mustDistinct, isMustDistinct, compIdByRoot, compHasInternalDiff, conflictBearing, meter
  });
  return { mustRootOf: mustUf.find, mayCoalesceRoots };
}

function canReachTargetAvoiding(
  from: string,
  rTarget: string,
  forbiddenSet: ReadonlySet<string>,
  mayAdj: ReadonlyMap<string, ReadonlySet<string>>,
  meter: SourceSemanticResourceLedger
): boolean {
  if (from === rTarget) return true;
  const visited = new Set<string>([from]);
  const queue = [from];
  for (let head = 0; head < queue.length; head += 1) {
    const neighbors = mayAdj.get(queue[head]!);
    meter.charge(1 + (neighbors?.size ?? 0), 24, "may-coalesce reachability");
    for (const next of neighbors ?? []) {
      if (visited.has(next) || forbiddenSet.has(next)) continue;
      if (next === rTarget) return true;
      visited.add(next);
      queue.push(next);
    }
  }
  return false;
}

function checkRootsMayCoalesce(params: Readonly<{
  rStart: string;
  rTarget: string;
  mayAdj: ReadonlyMap<string, ReadonlySet<string>>;
  mustDistinct: ReadonlyMap<string, ReadonlySet<string>>;
  isMustDistinct: (a: string, b: string) => boolean;
  compIdByRoot: ReadonlyMap<string, number>;
  compHasInternalDiff: ReadonlySet<number>;
  conflictBearing: ReadonlySet<string>;
  meter: SourceSemanticResourceLedger;
}>): boolean {
  const { rStart, rTarget, mayAdj, mustDistinct, isMustDistinct, compIdByRoot, compHasInternalDiff, conflictBearing, meter } = params;
  if (rStart === rTarget) return true;
  if (isMustDistinct(rStart, rTarget)) return false;
  const cStart = compIdByRoot.get(rStart);
  if (cStart === undefined || cStart !== compIdByRoot.get(rTarget)) return false;
  if (!compHasInternalDiff.has(cStart)) {
    meter.charge(1, 0, "may-coalesce check");
    return true;
  }
  const visitedStates = new Set<string>();
  const stateKeyOf = (vertex: string, conflictKey: string) => `${vertex.length}:${vertex}\0${conflictKey}`;
  const search = (
    cur: string,
    conflictSet: ReadonlySet<string>,
    conflictArr: readonly string[],
    forbiddenSet: ReadonlySet<string>,
    conflictKey: string
  ): boolean => {
    const stateKey = stateKeyOf(cur, conflictKey);
    if (visitedStates.has(stateKey)) return false;
    visitedStates.add(stateKey);
    const neighbors = mayAdj.get(cur);
    meter.charge(1 + (neighbors?.size ?? 0), 32, "may-coalesce search state");
    for (const next of neighbors ?? []) {
      if (forbiddenSet.has(next)) continue;
      if (next === rTarget) return true;
      const addsConflict = conflictBearing.has(next) && !conflictSet.has(next);
      let nextSet = conflictSet;
      let nextArr = conflictArr;
      let nextForbidden = forbiddenSet;
      let nextKey = conflictKey;
      if (addsConflict) {
        const distinctOfNext = mustDistinct.get(next);
        meter.charge(
          1 + conflictArr.length + forbiddenSet.size + (distinctOfNext?.size ?? 0),
          64 + (conflictArr.length + 1) * 24 + (forbiddenSet.size + (distinctOfNext?.size ?? 0)) * 16,
          "may-coalesce conflict expansion"
        );
        const extendedSet = new Set(conflictSet);
        extendedSet.add(next);
        const extendedArr = [...conflictArr, next].sort();
        const extendedForbidden = new Set(forbiddenSet);
        if (distinctOfNext !== undefined) {
          for (const d of distinctOfNext) extendedForbidden.add(d);
        }
        nextSet = extendedSet;
        nextArr = extendedArr;
        nextForbidden = extendedForbidden;
        nextKey = canonicalJson(extendedArr);
      }
      if (visitedStates.has(stateKeyOf(next, nextKey))) continue;
      if (addsConflict && !canReachTargetAvoiding(next, rTarget, nextForbidden, mayAdj, meter)) continue;
      if (search(next, nextSet, nextArr, nextForbidden, nextKey)) return true;
    }
    return false;
  };
  const initArr = conflictBearing.has(rStart) ? [rStart] : [];
  const initDistinctCount = initArr.length > 0 ? (mustDistinct.get(rStart)?.size ?? 0) : 0;
  meter.charge(1 + initDistinctCount, 32 + initDistinctCount * 16, "may-coalesce init");
  const initForbidden = new Set<string>(initArr.length > 0 ? (mustDistinct.get(rStart) ?? []) : []);
  if (initArr.length > 0 && !canReachTargetAvoiding(rStart, rTarget, initForbidden, mayAdj, meter)) return false;
  return search(rStart, new Set(initArr), initArr, initForbidden, initArr.length === 0 ? "" : canonicalJson(initArr));
}

/** Sound upper bound on distinct count accounting for both explicit difference_edges and contract.identity_sort. */
export function upperBoundDistinctWithIdentitySort(
  sort: ObservationIdentitySort | undefined,
  observations: readonly GroundedObservation[],
  explicitDiffEdgeCount: number
): number {
  const instanceObs = observations.filter((o) => o.observation_kind === "instance_mention");
  if (instanceObs.length === 0) return 0;
  if (sort === undefined) return Math.min(instanceObs.length, explicitDiffEdgeCount + 1);
  if (sort.kind === "holder_item_class") {
    return projectIdentityQuotient(
      sort,
      instanceObs.map((observation) => ({ observation, qualification: "true" }))
    ).observed_count_range[0];
  }
  const distinctKeys = new Set<string>();
  for (const obs of instanceObs) {
    const key = sortedIdentityKey(sort, obs);
    if (key !== undefined) distinctKeys.add(key);
  }
  const raw = Math.min(instanceObs.length, Math.max(1, distinctKeys.size) + explicitDiffEdgeCount);
  return sort.kind === "recurrence_slot" && sort.projection === "weekday" ? Math.min(7, raw) : raw;
}

export function sortedIdentityKey(sort: ObservationIdentitySort, observation: GroundedObservation): string | undefined {
  if (observation.referent_resolution === "collective_or_deictic") return undefined;
  const binding = (key: string) => readJoinDomainValue(observation.bindings, key);
  if (sort.kind === "entity" || sort.kind === "event_instance") return binding(sort.kind);
  if (sort.kind === "holder_item_class") {
    const holder = binding("holder"), item = binding("item_class");
    return holder === undefined || item === undefined ? undefined : canonicalJson([holder, item]);
  }
  if (sort.projection === "weekday") {
    const weekday = binding("weekday");
    return weekday !== undefined && /^[1-7]$/u.test(weekday) ? weekday : undefined;
  }
  const activity = binding("activity"), slot = binding("recurrence_slot"), weekday = binding("weekday");
  const hasIsoWeekday = weekday !== undefined && /^[1-7]$/u.test(weekday);
  const effectiveSlot = hasIsoWeekday && (slot === undefined || slot === "weekly") ? `weekday:${weekday}` : slot;
  return activity === undefined || effectiveSlot === undefined ? undefined : canonicalJson([activity, effectiveSlot]);
}

function recordIdentity(index: Map<string, string[]>, key: string, id: string): void {
  const witnesses = index.get(key) ?? [];
  witnesses.push(id);
  index.set(key, witnesses);
}

function intersectHolderItems(holders: readonly string[], keys: ReadonlyMap<string, string[]>): Map<string, string[]> {
  const items = new Map<string, Map<string, string[]>>();
  for (const [key, ids] of keys) {
    const [holder, item] = JSON.parse(key) as [string, string];
    if (!holders.includes(holder)) continue;
    const group = items.get(item) ?? new Map<string, string[]>();
    group.set(holder, ids);
    items.set(item, group);
  }
  return new Map([...items].filter(([, group]) => holders.length >= 2 && group.size === holders.length)
    .map(([item, group]) => [item, [...group.values()].flat()]));
}
