import type {
  GroundedDifferenceEdge,
  GroundedObservation,
  SourceSemanticResourceLedger,
  TaskContract
} from "@do-soul/alaya-protocol";
import {
  evaluateSingleObservationDimensions,
  evaluateTemporalReading,
  sameSpanInstantKey,
  type ComponentEvaluation,
  type WorldEvalContext
} from "./mention-component-contraction.js";

const EXACT_CHROMATIC_VERTEX_LIMIT = 16;

/** Builds undirected adjacency list on qualifying contracted components from Delta edges. */
export function buildReducedAdjacency(
  qualifyingIndices: readonly number[],
  deltaPairs: ReadonlySet<string>
): number[][] {
  const n = qualifyingIndices.length;
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const origI = qualifyingIndices[i]!;
      const origJ = qualifyingIndices[j]!;
      const key = origI < origJ ? `${origI}:${origJ}` : `${origJ}:${origI}`;
      if (deltaPairs.has(key)) {
        adj[i]!.push(j);
        adj[j]!.push(i);
      }
    }
  }
  return adj;
}

type ChromaticBound = Readonly<{
  minDistinct: number;
  boundStatus: "exact_chromatic" | "clique_lower_bound";
  bound_precision: "exact_chromatic" | "witnessed_clique_lower_bound";
  clique_vertices: readonly number[];
}>;

/** Exact coloring for small graphs, with a separate, explicitly witnessed clique lower bound. */
export function computeChromaticLowerBound(
  adjacency: readonly (readonly number[])[],
  meter?: SourceSemanticResourceLedger
): ChromaticBound {
  const n = adjacency.length;
  meter?.charge(n * n, n * 16, "greedy clique lower bound");
  const clique_vertices = greedyCliqueWitness(adjacency);
  if (n > EXACT_CHROMATIC_VERTEX_LIMIT && clique_vertices.length < n) {
    return { minDistinct: clique_vertices.length, boundStatus: "clique_lower_bound",
      bound_precision: "witnessed_clique_lower_bound", clique_vertices };
  }
  const minDistinct = clique_vertices.length === n ? n : exactChromaticNumber(adjacency, clique_vertices.length, meter);
  return { minDistinct, boundStatus: "exact_chromatic", bound_precision: "exact_chromatic", clique_vertices };
}

function greedyCliqueWitness(adjacency: readonly (readonly number[])[]): readonly number[] {
  const n = adjacency.length;
  const neighborSets = adjacency.map((list) => new Set(list));
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => adjacency[b]!.length - adjacency[a]!.length);
  let best: number[] = [];
  for (const seed of order) {
    const clique = [seed];
    for (const candidate of order) {
      if (candidate === seed) continue;
      if (clique.every((member) => neighborSets[member]!.has(candidate))) clique.push(candidate);
    }
    if (clique.length > best.length) best = clique;
  }
  return best;
}

function exactChromaticNumber(
  adjacency: readonly (readonly number[])[],
  lowerBound: number,
  meter?: SourceSemanticResourceLedger
): number {
  const n = adjacency.length;
  const colors = new Int32Array(n).fill(-1);
  let best = greedyColorUpperBound(adjacency);
  if (best <= lowerBound) return best;

  const search = (coloredCount: number, maxColorUsed: number): void => {
    meter?.charge(1, 0, "exact chromatic coloring step");
    if (maxColorUsed + 1 >= best) return;
    if (coloredCount === n) {
      best = maxColorUsed + 1;
      return;
    }
    const next = selectDsaturVertex(adjacency, colors);
    const forbidden = new Set<number>();
    for (const neighbor of adjacency[next]!) {
      const c = colors[neighbor]!;
      if (c >= 0) forbidden.add(c);
    }
    const limit = Math.min(maxColorUsed + 1, best - 1);
    for (let c = 0; c <= limit; c += 1) {
      if (forbidden.has(c)) continue;
      colors[next] = c;
      search(coloredCount + 1, Math.max(maxColorUsed, c));
      colors[next] = -1;
      if (best <= lowerBound) return;
    }
  };
  search(0, -1);
  return best;
}

function greedyColorUpperBound(adjacency: readonly (readonly number[])[]): number {
  const n = adjacency.length;
  const colors = new Int32Array(n).fill(-1);
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => adjacency[b]!.length - adjacency[a]!.length);
  let maxColor = 0;
  for (const v of order) {
    const used = new Set(adjacency[v]!.map((u) => colors[u]!).filter((c) => c >= 0));
    let c = 0;
    while (used.has(c)) c += 1;
    colors[v] = c;
    if (c > maxColor) maxColor = c;
  }
  return maxColor + 1;
}

function selectDsaturVertex(adjacency: readonly (readonly number[])[], colors: Int32Array): number {
  let bestVertex = -1;
  let bestSat = -1;
  let bestDeg = -1;
  for (let v = 0; v < adjacency.length; v += 1) {
    if (colors[v] !== -1) continue;
    const neighborColors = new Set<number>();
    for (const u of adjacency[v]!) {
      const c = colors[u]!;
      if (c >= 0) neighborColors.add(c);
    }
    const sat = neighborColors.size;
    const deg = adjacency[v]!.length;
    if (sat > bestSat || (sat === bestSat && deg > bestDeg)) {
      bestSat = sat;
      bestDeg = deg;
      bestVertex = v;
    }
  }
  return bestVertex;
}

/** Computes graph-monotonic conservative [min, max] distinct counts across >6-variable guard uncertainty. */
export function computeConservativeGraphBounds(params: Readonly<{
  mayGroups: readonly (readonly GroundedObservation[])[];
  mustGroups: readonly (readonly GroundedObservation[])[];
  mustEval: readonly ComponentEvaluation[];
  mayDiff: readonly GroundedDifferenceEdge[];
  deltaPairs: ReadonlySet<string>;
  contract: TaskContract;
  ctx: WorldEvalContext;
  meter?: SourceSemanticResourceLedger;
}>): ChromaticBound & Readonly<{ maxDistinct: number; clique_witness_ids: readonly string[] }> {
  const { mayGroups, mustGroups, mustEval, mayDiff, deltaPairs, contract, ctx, meter } = params;
  const mayCompByObs = new Map<string, number>();
  mayGroups.forEach((grp, idx) => grp.forEach((o) => mayCompByObs.set(o.observation_id, idx)));
  const blocked = findBlockedConservativeMayComps(mayGroups, mayCompByObs, mayDiff, contract, ctx);
  const reps = pickConservativeLowerRepresentatives(mustEval, mayCompByObs, blocked, deltaPairs);
  const bound = computeChromaticLowerBound(buildReducedAdjacency(reps, deltaPairs), meter);
  const maxDistinct = computeConservativeMaxDistinct(mayGroups, mustGroups, contract, ctx);
  return { ...bound, maxDistinct, clique_witness_ids: bound.clique_vertices.map((vertex) => mustEval[reps[vertex]!]!.observation_ids[0]!) };
}

function findBlockedConservativeMayComps(
  mayGroups: readonly (readonly GroundedObservation[])[],
  mayCompByObs: ReadonlyMap<string, number>,
  mayDiff: readonly GroundedDifferenceEdge[],
  contract: TaskContract,
  ctx: WorldEvalContext
): Set<number> {
  const blocked = new Set<number>();
  for (const diff of mayDiff) {
    const l = mayCompByObs.get(diff.left_observation_id);
    if (l !== undefined && l === mayCompByObs.get(diff.right_observation_id)) blocked.add(l);
  }
  mayGroups.forEach((grp, idx) => {
    if (blocked.has(idx)) return;
    const realBySlot = new Map<string, string[]>();
    const tempBySlot = new Map<string, string[]>();
    for (const o of grp) {
      const dims = evaluateSingleObservationDimensions(o, contract, ctx);
      if (dims.subject !== "true" || dims.category !== "true") { blocked.add(idx); return; }
      const slot = sameSpanInstantKey(o);
      (realBySlot.get(slot) ?? (realBySlot.set(slot, []), realBySlot.get(slot)!)).push(dims.realization);
      (tempBySlot.get(slot) ?? (tempBySlot.set(slot, []), tempBySlot.get(slot)!)).push(evaluateTemporalReading(o.temporal_reading, contract.temporal_requirement));
    }
    const slotConflict = [...realBySlot.values()].some((vs) => vs.length > 1 && vs.some((v) => v !== "false") && vs.some((v) => v !== "true")) ||
      (contract.temporal_requirement.kind === "within_window" &&
        [...tempBySlot.values()].some((vs) => vs.length > 1 && vs.some((v) => v !== "outside_window") && vs.some((v) => v !== "within_window")));
    if (slotConflict) blocked.add(idx);
  });
  return blocked;
}

function pickConservativeLowerRepresentatives(
  mustEval: readonly ComponentEvaluation[],
  mayCompByObs: ReadonlyMap<string, number>,
  blockedMayComps: ReadonlySet<number>,
  deltaPairs: ReadonlySet<string>
): readonly number[] {
  const candidatesByMay = new Map<number, number[]>();
  mustEval.forEach((c, idx) => {
    const mayIdx = mayCompByObs.get(c.observation_ids[0]!)!;
    if (c.qualification === "true" && !c.has_tentative_conflict && !blockedMayComps.has(mayIdx)) {
      (candidatesByMay.get(mayIdx) ?? (candidatesByMay.set(mayIdx, []), candidatesByMay.get(mayIdx)!)).push(idx);
    }
  });
  const allValid = new Set([...candidatesByMay.values()].flat());
  const reps: number[] = [];
  for (const list of candidatesByMay.values()) {
    let bestIdx = list[0]!, bestDeg = -1;
    for (const a of list) {
      let deg = 0;
      for (const b of allValid) if (a !== b && deltaPairs.has(a < b ? `${a}:${b}` : `${b}:${a}`)) deg += 1;
      if (deg > bestDeg) { bestDeg = deg; bestIdx = a; }
    }
    reps.push(bestIdx);
  }
  return reps;
}

function computeConservativeMaxDistinct(
  mayGroups: readonly (readonly GroundedObservation[])[],
  mustGroups: readonly (readonly GroundedObservation[])[],
  contract: TaskContract,
  ctx: WorldEvalContext
): number {
  const mustCompByObs = new Map<string, number>();
  mustGroups.forEach((grp, idx) => grp.forEach((o) => mustCompByObs.set(o.observation_id, idx)));
  let totalMax = 0;
  for (const mGrp of mayGroups) {
    const memberMustIds = [...new Set(mGrp.map((o) => mustCompByObs.get(o.observation_id)!))];
    let subjCap = 0, catCap = 0, realCap = 0, tempCap = 0;
    for (const mustIdx of memberMustIds) {
      const dims = mustGroups[mustIdx]!.map((o) => evaluateSingleObservationDimensions(o, contract, ctx));
      if (dims.some((d) => d.subject !== "false")) subjCap += 1;
      if (dims.some((d) => d.category !== "false")) catCap += 1;
      if (dims.some((d) => d.realization !== "false")) realCap += 1;
      if (contract.temporal_requirement.kind === "any" ||
        mustGroups[mustIdx]!.some((o) => evaluateTemporalReading(o.temporal_reading, contract.temporal_requirement) !== "outside_window")) {
        tempCap += 1;
      }
    }
    totalMax += Math.min(memberMustIds.length, subjCap, catCap, realCap, tempCap);
  }
  return totalMax;
}
