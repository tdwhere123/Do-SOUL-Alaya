import { describe, expect, it } from "vitest";
import {
  CoreError,
  computeVideoDecodeClosureCost,
  solveGuillotineImageCropCover,
  solveProperIntervalWindowCover,
  solveQuadtreeImageCropCover,
  solveVideoSegmentCover,
  type Box2D,
  type Interval1D,
  type QuadtreeCropNode
} from "../../../index.js";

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

function bruteForceVideoCover(
  totalFrames: number,
  edges: readonly (readonly [number, number])[],
  requiredFrames: readonly number[],
  maxSegs: number,
  maxLen: number | undefined,
  headerCost: number,
  dispW?: readonly number[],
  decW?: readonly number[]
): number {
  const reqMask = requiredFrames.reduce((acc, f) => acc | (1 << f), 0);
  let best = Infinity;
  for (let mask = 0; mask < 1 << totalFrames; mask += 1) {
    if ((mask & reqMask) !== reqMask) continue;
    const segs: { start_frame: number; end_frame: number }[] = [];
    let f = 0;
    while (f < totalFrames) {
      if ((mask & (1 << f)) === 0) { f += 1; continue; }
      const start = f;
      while (f < totalFrames && (mask & (1 << f)) !== 0) f += 1;
      segs.push({ start_frame: start, end_frame: f });
    }
    if (segs.length > maxSegs) continue;
    if (maxLen !== undefined && segs.some((s) => s.end_frame - s.start_frame > maxLen)) continue;
    const evalRes = computeVideoDecodeClosureCost({
      total_frames: totalFrames, reference_edges: edges, display_segments: segs,
      header_cost: headerCost, display_weights: dispW, decode_weights: decW
    });
    best = Math.min(best, evalRes.total_cost);
  }
  return best;
}

const boxContains = (o: Box2D, i: Box2D): boolean =>
  o.x_start <= i.x_start && i.x_end <= o.x_end && o.y_start <= i.y_start && i.y_end <= o.y_end;

function bruteForceQuadtree(
  targets: readonly Box2D[], nodes: readonly QuadtreeCropNode[], maxCrops: number,
  maxW: number, maxH: number, headerCost: number
): number {
  const legal = nodes.filter((n) => n.x_end - n.x_start <= maxW && n.y_end - n.y_start <= maxH);
  let best = Infinity;
  const chosen: QuadtreeCropNode[] = [];
  const dfs = (idx: number): void => {
    if (targets.every((t) => chosen.some((c) => boxContains(c, t)))) {
      const cost = chosen.reduce((acc, c) => acc + headerCost + (c.x_end - c.x_start) * (c.y_end - c.y_start), 0);
      best = Math.min(best, cost);
    }
    if (chosen.length === maxCrops) return;
    for (let i = idx; i < legal.length; i += 1) {
      chosen.push(legal[i]!);
      dfs(i + 1);
      chosen.pop();
    }
  };
  dfs(0);
  return best;
}

describe("WP4a Theorem 6 multimodal window-cover solvers", () => {
  it("handles C22 / CE 18 overlapping targets without pre-merging under length cap", () => {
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

  it("solves closed dyadic hierarchical-B-frame GOP video cover with brute-force parity", () => {
    // 2 closed GOPs of 5 frames each (0..4, 5..9): I0->P4->B2->{B1,B3}, I0->{B2,B1}, B2->B3
    const totalFrames = 10;
    const edges: readonly (readonly [number, number])[] = [
      [0, 4], [0, 2], [4, 2], [0, 1], [2, 1], [2, 3], [4, 3],
      [5, 9], [5, 7], [9, 7], [5, 6], [7, 6], [7, 8], [9, 8]
    ];
    const refOnlyWeights = [1, 0, 1, 0, 1, 1, 0, 1, 0, 1];
    const uniformWeights = new Array<number>(10).fill(1);
    const dispWeights = [1, 1, 1, 1, 1, 1, 1, 1, 1, 1];

    const configs = [
      { req: [1, 3, 6, 8], maxSegs: 2, maxLen: 5, hdr: 5, decW: refOnlyWeights },
      { req: [1, 3, 6, 8], maxSegs: 4, maxLen: 3, hdr: 4, decW: uniformWeights },
      { req: [1, 4, 7], maxSegs: 2, maxLen: 4, hdr: 6, decW: refOnlyWeights },
      { req: [0, 4, 8], maxSegs: 1, maxLen: 6, hdr: 2, decW: uniformWeights }
    ];

    for (const cfg of configs) {
      const res = solveVideoSegmentCover({
        total_frames: totalFrames, reference_edges: edges, required_frames: cfg.req,
        max_segments: cfg.maxSegs, max_segment_length: cfg.maxLen,
        header_cost: cfg.hdr, display_weights: dispWeights, decode_weights: cfg.decW
      });
      const bf = bruteForceVideoCover(
        totalFrames, edges, cfg.req, cfg.maxSegs, cfg.maxLen, cfg.hdr, dispWeights, cfg.decW
      );
      expect(res.feasible).toBe(Number.isFinite(bf));
      expect(res.optimal_cost).toBe(bf);
      if (res.feasible) {
        for (const f of cfg.req) expect(res.display_frames).toContain(f);
        for (const [u, v] of edges) {
          if (res.decode_frames.includes(v)) expect(res.decode_frames).toContain(u);
        }
      }
    }

    expect(() =>
      computeVideoDecodeClosureCost({
        total_frames: 4,
        reference_edges: [[0, 1], [1, 2], [2, 0]],
        display_segments: [{ start_frame: 1, end_frame: 2 }],
        header_cost: 1
      })
    ).toThrow(CoreError);
  });

  it("matches brute-force on 2D quadtree and guillotine crop DP including multi-crop same root", () => {
    const nodes: QuadtreeCropNode[] = [
      { node_id: "root", x_start: 0, x_end: 8, y_start: 0, y_end: 8, children_ids: ["q00", "q10", "q01", "q11"] },
      { node_id: "q00", x_start: 0, x_end: 4, y_start: 0, y_end: 4, children_ids: ["q00a", "q00b"] },
      { node_id: "q00a", x_start: 0, x_end: 2, y_start: 0, y_end: 2 },
      { node_id: "q00b", x_start: 2, x_end: 4, y_start: 2, y_end: 4 },
      { node_id: "q10", x_start: 4, x_end: 8, y_start: 0, y_end: 4 },
      { node_id: "q01", x_start: 0, x_end: 4, y_start: 4, y_end: 8 },
      { node_id: "q11", x_start: 4, x_end: 8, y_start: 4, y_end: 8 }
    ];
    const targets: Box2D[] = [
      { x_start: 0, x_end: 2, y_start: 0, y_end: 2 },
      { x_start: 2, x_end: 4, y_start: 2, y_end: 4 },
      { x_start: 5, x_end: 7, y_start: 5, y_end: 7 }
    ];

    for (const [maxCrops, maxW, maxH, hdr] of [[2, 4, 4, 10], [3, 4, 4, 2], [1, 8, 8, 10]] as const) {
      const qt = solveQuadtreeImageCropCover({
        targets, nodes, max_crops: maxCrops, max_width: maxW, max_height: maxH, crop_header_cost: hdr
      });
      const bf = bruteForceQuadtree(targets, nodes, maxCrops, maxW, maxH, hdr);
      expect(qt.feasible).toBe(Number.isFinite(bf));
      expect(qt.optimal_cost).toBe(bf);
    }

    // Guillotine DP on separable targets vs non-separable cross targets
    const gRes = solveGuillotineImageCropCover({
      targets, max_crops: 3, max_width: 4, max_height: 4, crop_header_cost: 3
    });
    expect(gRes.feasible).toBe(true);
    expect(gRes.crops.length).toBe(3);
    expect(gRes.optimal_cost).toBe(3 * 3 + 4 + 4 + 4);

    // Merged tight bounding crop when header cost is huge
    const gMerged = solveGuillotineImageCropCover({
      targets: targets.slice(0, 2), max_crops: 2, max_width: 4, max_height: 4, crop_header_cost: 20
    });
    expect(gMerged.feasible).toBe(true);
    expect(gMerged.crops).toEqual([{ x_start: 0, x_end: 4, y_start: 0, y_end: 4 }]);
    expect(gMerged.optimal_cost).toBe(20 + 16);

    // Cross targets cannot be cut without slicing an atomic box -> requires single 10x10 crop
    const crossTargets: Box2D[] = [
      { x_start: 0, x_end: 10, y_start: 4, y_end: 6 },
      { x_start: 4, x_end: 6, y_start: 0, y_end: 10 }
    ];
    expect(
      solveGuillotineImageCropCover({ targets: crossTargets, max_crops: 2, max_width: 6, max_height: 6, crop_header_cost: 1 }).feasible
    ).toBe(false);
  });
});
