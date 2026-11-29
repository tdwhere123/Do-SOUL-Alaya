import { admitGroundedDifferenceEdge, admitGroundedEqualityEdge, admitGroundedObservation } from "@do-soul/alaya-core";
import {
  ftsSurfaceTokens,
  type GroundedDifferenceEdge, type GroundedEqualityEdge, type GroundedObservation,
  type GroundedObservationInput, type HostSpanCatalog, type TaskContract
} from "@do-soul/alaya-protocol";
import type { GroundingCatalogs } from "./qa-task-evidence-catalog.js";

const SEVEN_DAYS_MS = 7 * 86_400_000;

export type AdmittedEntry = {
  readonly obs: GroundedObservation;
  readonly catalog: HostSpanCatalog;
  readonly candidate: GroundedObservationInput;
  readonly explicitTemporal: boolean;
};

export const normSlug = (v: string): string => v.normalize("NFKC").trim().toLowerCase().replace(/[\s_-]+/gu, "-");
const pairKey = (a: string, b: string): string => (a < b ? `${a}\0${b}` : `${b}\0${a}`);

export function asCanonicalId(value: unknown): string | undefined {
  if (typeof value !== "string" || value.trim().length === 0) return undefined;
  const slug = value.trim().normalize("NFKC").toLowerCase()
    .replace(/[_/\s.]+/gu, "-").replace(/(\p{L})(\p{N})/gu, "$1-$2")
    .replace(/(\p{N})(\p{L})/gu, "$1-$2").replace(/-+/gu, "-").replace(/^-|-$/gu, "").slice(0, 128);
  return slug.length > 0 ? slug : undefined;
}

export function tryAdmit(catalog: HostSpanCatalog, candidate: GroundedObservationInput): GroundedObservation | undefined {
  try { const result = admitGroundedObservation(catalog, candidate); return result.status === "admitted" ? result.observation : undefined; }
  catch { return undefined; }
}

const canonicalKeyTokens = (key: string): string[] =>
  key.normalize("NFKC").toLowerCase().split("-").flatMap((seg) =>
    seg.length === 0 ? [] : /^[\x00-\x7F]+$/u.test(seg) ? (seg.match(/[a-z0-9]+/gu) ?? [])
      : ftsSurfaceTokens(seg).map((t) => t.text).filter((t) => t.length >= 1)
  );

function computeDistinctiveTokens(active: readonly GroundedObservation[]): ReadonlySet<string>[] {
  const tokenLists = active.map((o) => o.canonical_key === undefined ? [] : canonicalKeyTokens(o.canonical_key));
  const keyFreq = new Map<string, number>(), seenKeys = new Set<string>();
  active.forEach((o, i) => {
    if (o.canonical_key === undefined || seenKeys.has(o.canonical_key)) return;
    seenKeys.add(o.canonical_key);
    for (const tok of new Set(tokenLists[i]!)) keyFreq.set(tok, (keyFreq.get(tok) ?? 0) + 1);
  });
  const boilerplate = seenKeys.size >= 3 ? new Set([...keyFreq].filter(([, c]) => c >= 3).map(([t]) => t)) : new Set<string>();
  return tokenLists.map((toks) => { const f = toks.filter((t) => !boilerplate.has(t)); return new Set(f.length >= 1 ? f : toks); });
}

const isPointMonthFirst = (tr: GroundedObservation["temporal_reading"]): boolean =>
  tr.kind === "interval" && tr.start_iso.slice(8, 10) === "01" && tr.start_iso.slice(0, 10) === tr.end_iso.slice(0, 10);
const isSpecificNonFirstInterval = (tr: GroundedObservation["temporal_reading"]): boolean =>
  tr.kind === "interval" && tr.start_iso.slice(8, 10) !== "01";

function canAutoEquate(
  a: GroundedObservation, b: GroundedObservation, tokA: ReadonlySet<string>, tokB: ReadonlySet<string>,
  explicitA: boolean, explicitB: boolean
): boolean {
  if (a.root_id === b.root_id && a.mention_span.span_id === b.mention_span.span_id && a.canonical_key !== b.canonical_key) return false;
  const keyMatch = (a.canonical_key !== undefined && a.canonical_key === b.canonical_key)
    || (tokA.size > 0 && tokB.size > 0 && ([...tokA].every((t) => tokB.has(t)) || [...tokB].every((t) => tokA.has(t))));
  if (!keyMatch || (a.measure !== undefined && b.measure !== undefined && a.measure.value !== b.measure.value)) return false;
  if (!(explicitA && explicitB && a.temporal_reading.kind === "interval" && b.temporal_reading.kind === "interval")) return true;
  if (Math.abs(Date.parse(a.temporal_reading.start_iso) - Date.parse(b.temporal_reading.start_iso)) <= SEVEN_DAYS_MS) return true;
  return (isPointMonthFirst(a.temporal_reading) && isSpecificNonFirstInterval(b.temporal_reading))
    || (isPointMonthFirst(b.temporal_reading) && isSpecificNonFirstInterval(a.temporal_reading));
}

function buildEqUnionFind(observations: readonly GroundedObservation[], eqEdges: readonly GroundedEqualityEdge[]) {
  const parent = new Map(observations.map((o) => [o.observation_id, o.observation_id]));
  const find = (id: string): string => { let cur = id; while (parent.get(cur) !== cur) cur = parent.get(cur)!; return cur; };
  const union = (a: string, b: string): void => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb); };
  for (const e of eqEdges) if (parent.has(e.left_observation_id) && parent.has(e.right_observation_id)) union(e.left_observation_id, e.right_observation_id);
  return { find, union };
}

export function unifyEquatedSortBindings(
  entries: readonly AdmittedEntry[], eqEdges: readonly GroundedEqualityEdge[], sort: TaskContract["identity_sort"]
): readonly GroundedObservation[] {
  if (eqEdges.length === 0) return entries.map((e) => e.obs);
  const keyField = sort?.kind === "entity" || sort?.kind === "event_instance" ? sort.kind : undefined;
  const { find } = buildEqUnionFind(entries.map((e) => e.obs), eqEdges);
  const compKey = new Map<string, string>(), anchoredRoots = new Set<string>();
  const strongAnchoredRoots = new Set<string>(), specificNonFirstRoots = new Set<string>();
  for (const { obs, explicitTemporal } of entries) {
    const root = find(obs.observation_id);
    if (obs.temporal_reading.kind === "interval") {
      if (isSpecificNonFirstInterval(obs.temporal_reading)) specificNonFirstRoots.add(root);
      if (explicitTemporal) {
        anchoredRoots.add(root);
        if (!isPointMonthFirst(obs.temporal_reading)) strongAnchoredRoots.add(root);
      }
    }
    const val = keyField === undefined ? undefined : obs.bindings?.[keyField];
    if (val !== undefined && (!compKey.has(root) || val.localeCompare(compKey.get(root)!) < 0)) compKey.set(root, val);
  }
  return entries.map(({ obs, catalog, candidate, explicitTemporal }) => {
    const root = find(obs.observation_id), target = compKey.get(root);
    const canonicalTarget = target === undefined ? undefined : (asCanonicalId(target) ?? target);
    const dropWeakMonthFirst = isPointMonthFirst(obs.temporal_reading) && specificNonFirstRoots.has(root);
    const effectiveAnchored = specificNonFirstRoots.has(root) ? strongAnchoredRoots.has(root) : anchoredRoots.has(root);
    const dropDate = obs.temporal_reading.kind === "interval" && (dropWeakMonthFirst || (!explicitTemporal && effectiveAnchored));
    const needsKey = keyField !== undefined && target !== undefined && (obs.bindings?.[keyField] !== target || obs.canonical_key !== canonicalTarget);
    if (!dropDate && !needsKey) return obs;
    const base = dropDate ? (({ effective_at_iso: _dropped, ...rest }) => rest)(candidate) : candidate;
    return tryAdmit(catalog, {
      ...base,
      ...(needsKey ? { canonical_key: canonicalTarget, bindings: { ...(base.bindings ?? {}), [keyField!]: target! } } : {}),
      ...(dropDate ? { temporal_reading: { kind: "undated" as const } } : {})
    }) ?? obs;
  });
}

export function synthesizeCrossChunkEdges(
  entries: readonly AdmittedEntry[], existingEq: readonly GroundedEqualityEdge[],
  existingDiff: readonly GroundedDifferenceEdge[], catalogs: GroundingCatalogs,
  contract: TaskContract | undefined, rawTaskKind: string | undefined
): Readonly<{ equality_edges: GroundedEqualityEdge[]; difference_edges: GroundedDifferenceEdge[] }> {
  const admitted = entries.map((e) => e.obs), explicitById = new Map(entries.map((e) => [e.obs.observation_id, e.explicitTemporal]));
  const diffPairs = new Set(existingDiff.map((d) => pairKey(d.left_observation_id, d.right_observation_id)));
  const { find, union } = buildEqUnionFind(admitted, existingEq);
  const active = admitted.filter((o) => o.subject_match !== "false" && o.category_match !== "false"
    && (contract === undefined || o.realization_state === "unknown" || contract.allowed_realization_states.includes(o.realization_state)));
  const eqOut: GroundedEqualityEdge[] = [], diffOut: GroundedDifferenceEdge[] = [];
  if (contract?.identity_sort?.kind === "entity" || contract?.identity_sort?.kind === "event_instance") {
    const tokSets = computeDistinctiveTokens(active);
    for (let i = 0; i < active.length; i += 1) {
      for (let j = i + 1; j < active.length; j += 1) {
        const a = active[i]!, b = active[j]!;
        if (find(a.observation_id) === find(b.observation_id) || diffPairs.has(pairKey(a.observation_id, b.observation_id))
          || !canAutoEquate(a, b, tokSets[i]!, tokSets[j]!, explicitById.get(a.observation_id) === true, explicitById.get(b.observation_id) === true)) continue;
        try { eqOut.push(admitGroundedEqualityEdge({ edge_id: `auto-eq-${eqOut.length + 1}`, left_observation_id: a.observation_id,
          right_observation_id: b.observation_id, epistemic_status: "structural_exact" }, admitted, catalogs.catalogs)); union(a.observation_id, b.observation_id); } catch { continue; }
      }
    }
  }
  if (rawTaskKind === "measure_sum") {
    const measured = active.filter((o) => o.measure?.kind === "extensive" && o.canonical_key !== undefined);
    for (let i = 0; i < measured.length; i += 1) {
      for (let j = i + 1; j < measured.length; j += 1) {
        const a = measured[i]!, b = measured[j]!, pk = pairKey(a.observation_id, b.observation_id);
        if (a.canonical_key === b.canonical_key || find(a.observation_id) === find(b.observation_id) || diffPairs.has(pk)) continue;
        try { diffOut.push(admitGroundedDifferenceEdge({ edge_id: `auto-diff-${diffOut.length + 1}`, left_observation_id: a.observation_id,
          right_observation_id: b.observation_id, epistemic_status: "structural_exact" }, admitted, catalogs.catalogs)); diffPairs.add(pk); } catch { continue; }
      }
    }
  }
  return { equality_edges: eqOut, difference_edges: diffOut };
}
