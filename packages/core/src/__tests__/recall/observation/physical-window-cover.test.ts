import { describe, expect, it } from "vitest";
import { solveProperIntervalWindowCover, type Interval1D } from "../../../recall/observation/physical-interval-coverage.js";

function bruteForce1DCover(
  targets: readonly Interval1D[],
  maxWin: number,
  maxLen: number | undefined,
  headerCost: number,
  mode: "independent_sum" | "shared_union",
  unitWeights?: readonly number[]
): number {
  if (targets.length === 0) return 0;
  const maxCoord = Math.max(...targets.map((t) => t.end));
  const candidateWindows: Interval1D[] = [];
  for (let a = 0; a < maxCoord; a += 1) {
    for (let b = a + 1; b <= maxCoord; b += 1) {
      if (maxLen === undefined || b - a <= maxLen) candidateWindows.push({ start: a, end: b });
    }
  }
  const measure = (a: number, b: number): number =>
    unitWeights === undefined ? b - a : unitWeights.slice(a, b).reduce((acc, w) => acc + w, 0);

  let best = Infinity;
  const chosen: Interval1D[] = [];
  const dfs = (startIdx: number): void => {
    if (chosen.length > 0 && targets.every((t) => chosen.some((w) => w.start <= t.start && t.end <= w.end))) {
      let cost = chosen.length * headerCost;
      if (mode === "independent_sum") {
        cost += chosen.reduce((acc, w) => acc + measure(w.start, w.end), 0);
      } else {
        for (let u = 0; u < maxCoord; u += 1) {
          if (chosen.some((w) => w.start <= u && u < w.end)) cost += unitWeights === undefined ? 1 : unitWeights[u]!;
        }
      }
      best = Math.min(best, cost);
    }
    if (chosen.length === maxWin) return;
    for (let i = startIdx; i < candidateWindows.length; i += 1) {
      chosen.push(candidateWindows[i]!);
      dfs(i + 1);
      chosen.pop();
    }
  };
  dfs(0);
  return best;
}

describe("physical interval window cover", () => {
  it("handles overlapping targets without pre-merging under length cap", () => {
    const targets: Interval1D[] = [{ start: 0, end: 60 }, { start: 40, end: 100 }];
    const oneWin = solveProperIntervalWindowCover({
      targets, max_windows: 1, max_window_length: 60, header_cost: 15, cost_mode: "shared_union"
    });
    expect(oneWin.feasible).toBe(false);

    const sharedTwo = solveProperIntervalWindowCover({
      targets, max_windows: 2, max_window_length: 60, header_cost: 15, cost_mode: "shared_union"
    });
    expect(sharedTwo.feasible).toBe(true);
    expect(sharedTwo.optimal_cost).toBe(2 * 15 + 100);
    expect(sharedTwo.windows).toEqual([{ start: 0, end: 60 }, { start: 40, end: 100 }]);

    const indepTwo = solveProperIntervalWindowCover({
      targets, max_windows: 2, max_window_length: 60, header_cost: 15, cost_mode: "independent_sum"
    });
    expect(indepTwo.feasible).toBe(true);
    expect(indepTwo.optimal_cost).toBe(2 * 15 + 120);
  });

  it("matches brute-force on 1D proper-interval DP with containment removal & weighted union", () => {
    const cases: ReadonlyArray<{
      targets: readonly Interval1D[]; maxWin: number; maxLen?: number; hdr: number; weights?: readonly number[];
    }> = [
      { targets: [{ start: 0, end: 5 }, { start: 1, end: 3 }, { start: 3, end: 7 }, { start: 6, end: 9 }], maxWin: 2, maxLen: 5, hdr: 4 },
      { targets: [{ start: 0, end: 4 }, { start: 2, end: 6 }, { start: 4, end: 8 }, { start: 5, end: 7 }], maxWin: 3, maxLen: 4, hdr: 3, weights: [2, 1, 5, 1, 2, 4, 1, 3] },
      { targets: [{ start: 1, end: 3 }, { start: 1, end: 3 }, { start: 5, end: 8 }], maxWin: 2, maxLen: 7, hdr: 2 },
      { targets: [{ start: 0, end: 4 }, { start: 2, end: 7 }, { start: 5, end: 9 }], maxWin: 2, maxLen: 4, hdr: 5 }
    ];
    for (const c of cases) {
      for (const mode of ["independent_sum", "shared_union"] as const) {
        const dp = solveProperIntervalWindowCover({
          targets: c.targets, max_windows: c.maxWin, max_window_length: c.maxLen,
          header_cost: c.hdr, cost_mode: mode, unit_weights: c.weights
        });
        const bf = bruteForce1DCover(c.targets, c.maxWin, c.maxLen, c.hdr, mode, c.weights);
        expect(dp.feasible).toBe(Number.isFinite(bf));
        expect(dp.optimal_cost).toBe(bf);
        if (dp.feasible) {
          for (const t of c.targets) {
            expect(dp.windows.some((w) => w.start <= t.start && t.end <= w.end)).toBe(true);
          }
        }
      }
    }
  });
});
