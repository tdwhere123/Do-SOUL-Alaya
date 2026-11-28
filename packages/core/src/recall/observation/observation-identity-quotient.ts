import {
  canonicalJson, type AuthoritativeEvidenceSynthesis, type GroundedObservation, type ObservationIdentitySort
} from "@do-soul/alaya-protocol";
import type { ThreeValuedTruth } from "./guard-model.js";
import { normalizeBindingValue, readJoinDomainValue } from "./premise-bindings.js";

type IdentityEntry = Readonly<{ observation: GroundedObservation; qualification: ThreeValuedTruth }>;
type IdentityQuotient = NonNullable<AuthoritativeEvidenceSynthesis["identity_quotient"]>;

/** Contract-selected identity uses structured operands, never lexical equivalence or a display label. */
export function projectIdentityQuotient(sort: ObservationIdentitySort, entries: readonly IdentityEntry[]): IdentityQuotient {
  const witnessed = new Map<string, string[]>(), possible = new Map<string, string[]>();
  const holders = sort.kind === "holder_item_class" ? [...new Set(sort.holders.map(normalizeBindingValue))] : [];
  let unbound = 0;
  for (const { observation, qualification } of entries) {
    if (qualification === "false") continue;
    const key = sortedIdentityKey(sort, observation);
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

function sortedIdentityKey(sort: ObservationIdentitySort, observation: GroundedObservation): string | undefined {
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
  const activity = binding("activity"), slot = binding("recurrence_slot");
  return activity === undefined || slot === undefined ? undefined : canonicalJson([activity, slot]);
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
