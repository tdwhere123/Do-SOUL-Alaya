import type { SourceSemanticResourceLedger } from "@do-soul/alaya-protocol";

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

/** Computes exact chi(G) for m <= 16 or greedy clique lower bound omega(G) for m > 16. */
export function computeChromaticLowerBound(
  adjacency: readonly (readonly number[])[],
  meter?: SourceSemanticResourceLedger
): Readonly<{ minDistinct: number; boundStatus: "exact_chromatic" | "clique_lower_bound" }> {
  const n = adjacency.length;
  if (n <= 1) return { minDistinct: n, boundStatus: "exact_chromatic" };
  const cliqueSize = greedyCliqueSize(adjacency);
  if (n > EXACT_CHROMATIC_VERTEX_LIMIT) {
    meter?.charge(n * n, n * 16, "greedy clique lower bound");
    return { minDistinct: cliqueSize, boundStatus: "clique_lower_bound" };
  }
  if (cliqueSize === n) return { minDistinct: n, boundStatus: "exact_chromatic" };
  return { minDistinct: exactChromaticNumber(adjacency, cliqueSize, meter), boundStatus: "exact_chromatic" };
}

function greedyCliqueSize(adjacency: readonly (readonly number[])[]): number {
  const n = adjacency.length;
  const neighborSets = adjacency.map((list) => new Set(list));
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => adjacency[b]!.length - adjacency[a]!.length);
  let best = 1;
  for (const seed of order) {
    const clique = [seed];
    for (const candidate of order) {
      if (candidate === seed) continue;
      if (clique.every((member) => neighborSets[member]!.has(candidate))) clique.push(candidate);
    }
    if (clique.length > best) best = clique.length;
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
