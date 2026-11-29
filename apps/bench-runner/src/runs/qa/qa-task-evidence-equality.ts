import { admitGroundedEqualityEdge, admitGroundedObservation } from "@do-soul/alaya-core";
import {
  type GroundedDifferenceEdge, type GroundedEqualityEdge, type GroundedObservation,
  type GroundedObservationInput, type HostSpanCatalog, type TaskContract
} from "@do-soul/alaya-protocol";
import type { GroundingCatalogs } from "./qa-task-evidence-catalog.js";

const ONE_DAY_MS = 86_400_000;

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

function canAutoEquate(
  a: GroundedObservation, b: GroundedObservation, explicitA: boolean, explicitB: boolean
): boolean {
  if (a.root_id === b.root_id && a.mention_span.span_id === b.mention_span.span_id && a.canonical_key !== b.canonical_key) return false;
  if (a.canonical_key === undefined || a.canonical_key.length === 0 || a.canonical_key !== b.canonical_key) return false;
  if (a.measure !== undefined && b.measure !== undefined && a.measure.value !== b.measure.value) return false;
  if (explicitA && explicitB && a.temporal_reading.kind === "interval" && b.temporal_reading.kind === "interval") {
    const aStart = Date.parse(a.temporal_reading.start_iso);
    const bStart = Date.parse(b.temporal_reading.start_iso);
    if (Number.isFinite(aStart) && Number.isFinite(bStart) && Math.abs(aStart - bStart) > ONE_DAY_MS) return false;
  }
  return true;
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
  const compKey = new Map<string, string>();
  const anchoredRoots = new Set<string>();
  for (const { obs, explicitTemporal } of entries) {
    const root = find(obs.observation_id);
    if (obs.temporal_reading.kind === "interval" && explicitTemporal) {
      anchoredRoots.add(root);
    }
    const val = keyField === undefined ? undefined : obs.bindings?.[keyField];
    if (val !== undefined && (!compKey.has(root) || val.localeCompare(compKey.get(root)!) < 0)) compKey.set(root, val);
  }
  return entries.map(({ obs, catalog, candidate, explicitTemporal }) => {
    const root = find(obs.observation_id), target = compKey.get(root);
    const canonicalTarget = target === undefined ? undefined : (asCanonicalId(target) ?? target);
    const dropDate = obs.temporal_reading.kind === "interval" && !explicitTemporal && anchoredRoots.has(root);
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
  contract: TaskContract | undefined, _rawTaskKind: string | undefined
): Readonly<{ equality_edges: GroundedEqualityEdge[]; difference_edges: GroundedDifferenceEdge[] }> {
  const admitted = entries.map((e) => e.obs);
  const explicitById = new Map(entries.map((e) => [e.obs.observation_id, e.explicitTemporal]));
  const diffPairs = new Set(existingDiff.map((d) => pairKey(d.left_observation_id, d.right_observation_id)));
  const { find, union } = buildEqUnionFind(admitted, existingEq);
  const active = admitted.filter((o) => o.subject_match !== "false" && o.category_match !== "false"
    && (contract === undefined || o.realization_state === "unknown" || contract.allowed_realization_states.includes(o.realization_state)));
  const eqOut: GroundedEqualityEdge[] = [];
  if (contract?.identity_sort?.kind === "entity" || contract?.identity_sort?.kind === "event_instance") {
    for (let i = 0; i < active.length; i += 1) {
      for (let j = i + 1; j < active.length; j += 1) {
        const a = active[i]!, b = active[j]!;
        if (find(a.observation_id) === find(b.observation_id) || diffPairs.has(pairKey(a.observation_id, b.observation_id))
          || !canAutoEquate(a, b, explicitById.get(a.observation_id) === true, explicitById.get(b.observation_id) === true)) continue;
        try {
          eqOut.push(admitGroundedEqualityEdge({
            edge_id: `auto-eq-${eqOut.length + 1}`,
            left_observation_id: a.observation_id,
            right_observation_id: b.observation_id,
            epistemic_status: "structural_exact"
          }, admitted, catalogs.catalogs));
          union(a.observation_id, b.observation_id);
        } catch { continue; }
      }
    }
  }
  return { equality_edges: eqOut, difference_edges: [] };
}
