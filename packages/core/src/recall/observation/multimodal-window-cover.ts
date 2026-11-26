import { CoreError } from "../../shared/errors.js";

export type Interval1D = Readonly<{ start: number; end: number }>;
export type ProperIntervalCoverInput = Readonly<{
  targets: readonly Interval1D[]; max_windows: number; max_window_length?: number;
  header_cost: number; cost_mode: "independent_sum" | "shared_union"; unit_weights?: readonly number[];
}>;
export type ProperIntervalCoverResult = Readonly<{
  feasible: boolean; optimal_cost: number; windows: readonly Interval1D[]; reduced_targets: readonly Interval1D[];
}>;
export type VideoSegment = Readonly<{ start_frame: number; end_frame: number }>;
export type VideoClosureCostInput = Readonly<{
  total_frames: number; reference_edges: readonly (readonly [number, number])[];
  display_segments: readonly VideoSegment[]; header_cost: number;
  display_weights?: readonly number[]; decode_weights?: readonly number[];
}>;
export type VideoClosureCostResult = Readonly<{
  clip_count: number; maximal_segments: readonly VideoSegment[];
  display_frames: readonly number[]; decode_frames: readonly number[];
  header_cost_total: number; display_cost_total: number; decode_cost_total: number; total_cost: number;
}>;
export type VideoSegmentCoverInput = Readonly<{
  total_frames: number; reference_edges: readonly (readonly [number, number])[];
  required_frames: readonly number[]; max_segments: number; max_segment_length?: number;
  header_cost: number; display_weights?: readonly number[]; decode_weights?: readonly number[];
}>;
export type VideoSegmentCoverResult = Readonly<{
  feasible: boolean; optimal_cost: number; clip_count: number;
  maximal_segments: readonly VideoSegment[]; display_frames: readonly number[]; decode_frames: readonly number[]; total_cost: number;
}>;
export type Box2D = Readonly<{ x_start: number; x_end: number; y_start: number; y_end: number }>;
export type QuadtreeCropNode = Readonly<{
  node_id: string; x_start: number; x_end: number; y_start: number; y_end: number; children_ids?: readonly string[];
}>;
export type QuadtreeCropCoverInput = Readonly<{
  targets: readonly Box2D[]; nodes: readonly QuadtreeCropNode[];
  max_crops: number; max_width: number; max_height: number; crop_header_cost: number;
}>;
export type GuillotineCropCoverInput = Readonly<{
  targets: readonly Box2D[]; max_crops: number; max_width: number; max_height: number; crop_header_cost: number;
}>;
export type ImageCropCoverResult = Readonly<{
  feasible: boolean; optimal_cost: number; crops: readonly Box2D[]; selected_node_ids?: readonly string[];
}>;

const assertNonNegInt = (v: number, label: string): void => { if (!Number.isInteger(v) || v < 0) throw new CoreError("VALIDATION", `${label} must be a non-negative integer`); };
const assertPosInt = (v: number, label: string): void => { if (!Number.isInteger(v) || v <= 0) throw new CoreError("VALIDATION", `${label} must be a positive integer`); };
const assertNonNegFinite = (v: number, label: string): void => { if (!Number.isFinite(v) || v < 0) throw new CoreError("VALIDATION", `${label} must be finite and >= 0`); };
const boxContains = (outer: Box2D, inner: Box2D): boolean =>
  outer.x_start <= inner.x_start && inner.x_end <= outer.x_end && outer.y_start <= inner.y_start && inner.y_end <= outer.y_end;

/** Removes inner/duplicate contained targets without pre-merging partially overlapping targets (Theorem 6(1), CE 18). */
function reduceProperIntervals(targets: readonly Interval1D[]): readonly Interval1D[] {
  const sorted = [...targets].sort((a, b) => a.start - b.start || b.end - a.end);
  const kept: Interval1D[] = [];
  let maxEnd = -1;
  for (const t of sorted) if (t.end > maxEnd) { kept.push(t); maxEnd = t.end; }
  return kept;
}

function buildPrefixMeasure(targets: readonly Interval1D[], unitWeights?: readonly number[]): (a: number, b: number) => number {
  if (unitWeights === undefined) return (a, b) => Math.max(0, b - a);
  const maxEnd = targets.reduce((acc, t) => Math.max(acc, t.end), 0);
  if (unitWeights.length < maxEnd) throw new CoreError("VALIDATION", `unit_weights length must cover max target end (${maxEnd})`);
  const prefix = new Array<number>(unitWeights.length + 1);
  prefix[0] = 0;
  for (let i = 0; i < unitWeights.length; i += 1) {
    assertNonNegFinite(unitWeights[i]!, `unit_weights[${i}]`);
    prefix[i + 1] = prefix[i]! + unitWeights[i]!;
  }
  return (a, b) => (b <= a ? 0 : prefix[b]! - prefix[a]!);
}

/** Exact O(k_win * m_tgt^2) 1D proper-interval window DP (Theorem 6(1) & Eq. 5.1). */
export function solveProperIntervalWindowCover(input: ProperIntervalCoverInput): ProperIntervalCoverResult {
  assertNonNegInt(input.max_windows, "max_windows");
  assertNonNegFinite(input.header_cost, "header_cost");
  if (input.max_window_length !== undefined) assertPosInt(input.max_window_length, "max_window_length");
  input.targets.forEach((t, idx) => {
    assertNonNegInt(t.start, `targets[${idx}].start`);
    assertNonNegInt(t.end, `targets[${idx}].end`);
    if (t.end <= t.start) throw new CoreError("VALIDATION", `targets[${idx}] must satisfy end > start`);
  });
  const measure = buildPrefixMeasure(input.targets, input.unit_weights);
  if (input.targets.length === 0) return { feasible: true, optimal_cost: 0, windows: [], reduced_targets: [] };
  const reduced = reduceProperIntervals(input.targets);
  if (input.max_windows === 0) return { feasible: false, optimal_cost: Infinity, windows: [], reduced_targets: reduced };
  const m = reduced.length, kCap = Math.min(input.max_windows, m);
  const dp = Array.from({ length: kCap + 1 }, () => new Array<number>(m + 1).fill(Infinity));
  const parent = Array.from({ length: kCap + 1 }, () => new Array<number>(m + 1).fill(-1));
  dp[0]![0] = 0;
  for (let k = 1; k <= kCap; k += 1) {
    for (let j = k; j <= m; j += 1) {
      const winEnd = reduced[j - 1]!.end;
      for (let i = k - 1; i < j; i += 1) {
        const prev = dp[k - 1]![i]!, winStart = reduced[i]!.start;
        if (!Number.isFinite(prev) || (input.max_window_length !== undefined && winEnd - winStart > input.max_window_length)) continue;
        const deltaStart = input.cost_mode === "shared_union" && i > 0 ? Math.max(winStart, reduced[i - 1]!.end) : winStart;
        const cand = prev + input.header_cost + measure(deltaStart, winEnd);
        if (cand < dp[k]![j]!) { dp[k]![j] = cand; parent[k]![j] = i; }
      }
    }
  }
  let bestK = -1, bestCost = Infinity;
  for (let k = 1; k <= kCap; k += 1) if (dp[k]![m]! < bestCost) { bestCost = dp[k]![m]!; bestK = k; }
  if (bestK < 0) return { feasible: false, optimal_cost: Infinity, windows: [], reduced_targets: reduced };
  const windows: Interval1D[] = [];
  for (let k = bestK, curJ = m; k >= 1; k -= 1) {
    const i = parent[k]![curJ]!;
    windows.push({ start: reduced[i]!.start, end: reduced[curJ - 1]!.end });
    curJ = i;
  }
  return { feasible: true, optimal_cost: bestCost, windows: windows.reverse(), reduced_targets: reduced };
}

type VideoDagData = Readonly<{ wordCount: number; ancMasks: readonly Uint32Array[] }>;

function buildVideoDag(totalFrames: number, edges: readonly (readonly [number, number])[]): VideoDagData {
  assertNonNegInt(totalFrames, "total_frames");
  const preds: number[][] = Array.from({ length: totalFrames }, () => []);
  const succs: number[][] = Array.from({ length: totalFrames }, () => []);
  const inDegree = new Int32Array(totalFrames);
  edges.forEach(([u, v], i) => {
    assertNonNegInt(u, `reference_edges[${i}][0]`);
    assertNonNegInt(v, `reference_edges[${i}][1]`);
    if (u >= totalFrames || v >= totalFrames) throw new CoreError("VALIDATION", "reference edge frame out of bounds");
    if (u === v) throw new CoreError("VALIDATION", "cyclic self-reference edge in video DAG");
    preds[v]!.push(u); succs[u]!.push(v); inDegree[v]! += 1;
  });
  const queue: number[] = [];
  for (let v = 0; v < totalFrames; v += 1) if (inDegree[v] === 0) queue.push(v);
  const wordCount = Math.max(1, Math.ceil(totalFrames / 32));
  const ancMasks = Array.from({ length: totalFrames }, () => new Uint32Array(wordCount));
  let visited = 0;
  for (let head = 0; head < queue.length; head += 1) {
    const v = queue[head]!;
    visited += 1;
    const mask = ancMasks[v]!;
    mask[v >>> 5]! |= 1 << (v & 31);
    for (const u of preds[v]!) for (let w = 0; w < wordCount; w += 1) mask[w]! |= ancMasks[u]![w]!;
    for (const next of succs[v]!) if ((inDegree[next]! -= 1) === 0) queue.push(next);
  }
  if (visited !== totalFrames) throw new CoreError("VALIDATION", "cyclic video reference DAG");
  return { wordCount, ancMasks };
}

function resolveFrameWeights(weights: readonly number[] | undefined, totalFrames: number, fallback: number, label: string): readonly number[] {
  if (weights === undefined) return new Array<number>(totalFrames).fill(fallback);
  if (weights.length !== totalFrames) throw new CoreError("VALIDATION", `${label} length must equal total_frames`);
  weights.forEach((w, i) => assertNonNegFinite(w, `${label}[${i}]`));
  return weights;
}

function mergeContiguousSegments(segments: readonly VideoSegment[], totalFrames: number): readonly VideoSegment[] {
  segments.forEach((s, i) => {
    assertNonNegInt(s.start_frame, `display_segments[${i}].start_frame`);
    assertNonNegInt(s.end_frame, `display_segments[${i}].end_frame`);
    if (s.end_frame <= s.start_frame || s.end_frame > totalFrames) throw new CoreError("VALIDATION", `invalid display_segments[${i}] bounds`);
  });
  if (segments.length === 0) return [];
  const sorted = [...segments].sort((a, b) => a.start_frame - b.start_frame || a.end_frame - b.end_frame);
  const merged: VideoSegment[] = [];
  let curS = sorted[0]!.start_frame, curE = sorted[0]!.end_frame;
  for (let i = 1; i < sorted.length; i += 1) {
    const nxt = sorted[i]!;
    if (nxt.start_frame <= curE) curE = Math.max(curE, nxt.end_frame);
    else { merged.push({ start_frame: curS, end_frame: curE }); curS = nxt.start_frame; curE = nxt.end_frame; }
  }
  merged.push({ start_frame: curS, end_frame: curE });
  return merged;
}

/** Computes video reference-closed union cost (Theorem 6(2)). */
export function computeVideoDecodeClosureCost(input: VideoClosureCostInput): VideoClosureCostResult {
  assertNonNegFinite(input.header_cost, "header_cost");
  const dag = buildVideoDag(input.total_frames, input.reference_edges);
  const dispW = resolveFrameWeights(input.display_weights, input.total_frames, 0, "display_weights");
  const decW = resolveFrameWeights(input.decode_weights, input.total_frames, 1, "decode_weights");
  const maximal = mergeContiguousSegments(input.display_segments, input.total_frames);
  const displayFrames: number[] = [];
  const decMask = new Uint32Array(dag.wordCount);
  let dispCost = 0;
  for (const seg of maximal) {
    for (let f = seg.start_frame; f < seg.end_frame; f += 1) {
      displayFrames.push(f);
      dispCost += dispW[f]!;
      for (let w = 0; w < dag.wordCount; w += 1) decMask[w]! |= dag.ancMasks[f]![w]!;
    }
  }
  const decodeFrames: number[] = [];
  for (let u = 0; u < input.total_frames; u += 1) if ((decMask[u >>> 5]! & (1 << (u & 31))) !== 0) decodeFrames.push(u);
  const decCost = decodeFrames.reduce((sum, u) => sum + decW[u]!, 0);
  const hdrCost = input.header_cost * maximal.length;
  return {
    clip_count: maximal.length, maximal_segments: maximal, display_frames: displayFrames, decode_frames: decodeFrames,
    header_cost_total: hdrCost, display_cost_total: dispCost, decode_cost_total: decCost, total_cost: hdrCost + dispCost + decCost
  };
}

function extractContiguousRuns(frames: readonly number[]): readonly VideoSegment[] {
  const runs: VideoSegment[] = [];
  let start = frames[0]!, end = start + 1;
  for (let i = 1; i < frames.length; i += 1) {
    if (frames[i] === end) end += 1;
    else { runs.push({ start_frame: start, end_frame: end }); start = frames[i]!; end = start + 1; }
  }
  runs.push({ start_frame: start, end_frame: end });
  return runs;
}

function greedyMinSegmentsFrom(runs: readonly VideoSegment[], startIdx: number, curLen: number, maxLen?: number): number {
  let segs = 1, len = curLen;
  for (let i = startIdx; i < runs.length; i += 1) {
    const gap = runs[i]!.start_frame - runs[i - 1]!.end_frame, runLen = runs[i]!.end_frame - runs[i]!.start_frame;
    if (maxLen === undefined || len + gap + runLen <= maxLen) len += gap + runLen;
    else { segs += 1; len = runLen; }
  }
  return segs;
}

const infeasibleVideoCover = (): VideoSegmentCoverResult => ({
  feasible: false, optimal_cost: Infinity, clip_count: 0, maximal_segments: [], display_frames: [], decode_frames: [], total_cost: Infinity
});

/** Exact optimal segment cover up to k_win maximal contiguous display intervals on a video reference DAG (Theorem 6(2)). */
export function solveVideoSegmentCover(input: VideoSegmentCoverInput): VideoSegmentCoverResult {
  assertNonNegInt(input.max_segments, "max_segments");
  assertNonNegFinite(input.header_cost, "header_cost");
  if (input.max_segment_length !== undefined) assertPosInt(input.max_segment_length, "max_segment_length");
  const dag = buildVideoDag(input.total_frames, input.reference_edges);
  const dispW = resolveFrameWeights(input.display_weights, input.total_frames, 0, "display_weights");
  const decW = resolveFrameWeights(input.decode_weights, input.total_frames, 1, "decode_weights");
  const reqSet = new Set<number>();
  input.required_frames.forEach((f, i) => {
    assertNonNegInt(f, `required_frames[${i}]`);
    if (f >= input.total_frames) throw new CoreError("VALIDATION", `required_frames[${i}] out of bounds`);
    reqSet.add(f);
  });
  const reqSorted = [...reqSet].sort((a, b) => a - b);
  if (reqSorted.length === 0) return { feasible: true, optimal_cost: 0, clip_count: 0, maximal_segments: [], display_frames: [], decode_frames: [], total_cost: 0 };
  const runs = extractContiguousRuns(reqSorted), maxLen = input.max_segment_length;
  if (input.max_segments === 0 || runs.some((r) => maxLen !== undefined && r.end_frame - r.start_frame > maxLen)) return infeasibleVideoCover();
  if (greedyMinSegmentsFrom(runs, 1, runs[0]!.end_frame - runs[0]!.start_frame, maxLen) > input.max_segments) return infeasibleVideoCover();
  return searchVideoGapMerges(input, dag, runs, dispW, decW);
}

function searchVideoGapMerges(
  input: VideoSegmentCoverInput, dag: VideoDagData, runs: readonly VideoSegment[], dispW: readonly number[], decW: readonly number[]
): VideoSegmentCoverResult {
  const gapCount = runs.length - 1;
  const baseEval = computeVideoDecodeClosureCost({
    total_frames: input.total_frames, reference_edges: input.reference_edges,
    display_segments: runs, header_cost: 0, display_weights: dispW, decode_weights: decW
  });
  if (gapCount === 0 || (runs.length <= input.max_segments && input.header_cost === 0)) {
    const total = input.header_cost * runs.length + baseEval.display_cost_total + baseEval.decode_cost_total;
    return { feasible: true, optimal_cost: total, clip_count: runs.length, maximal_segments: runs, display_frames: baseEval.display_frames, decode_frames: baseEval.decode_frames, total_cost: total };
  }
  const gapInfo = Array.from({ length: gapCount }, (_, i) => {
    const mask = new Uint32Array(dag.wordCount);
    let dispCost = 0;
    for (let f = runs[i]!.end_frame; f < runs[i + 1]!.start_frame; f += 1) {
      dispCost += dispW[f]!;
      for (let w = 0; w < dag.wordCount; w += 1) mask[w]! |= dag.ancMasks[f]![w]!;
    }
    return { mask, dispCost };
  });
  const baseMask = new Uint32Array(dag.wordCount);
  baseEval.decode_frames.forEach((u) => { baseMask[u >>> 5]! |= 1 << (u & 31); });
  let bestCost = Infinity, bestMerges = new Array<boolean>(gapCount).fill(false);
  const chosen = new Array<boolean>(gapCount).fill(false), maxLen = input.max_segment_length;

  const search = (idx: number, segs: number, curLen: number, curPaid: number, mask: Uint32Array): void => {
    if (segs > input.max_segments) return;
    if (idx === gapCount) {
      const total = curPaid + segs * input.header_cost;
      if (total < bestCost) { bestCost = total; bestMerges = [...chosen]; }
      return;
    }
    const minFinal = segs + greedyMinSegmentsFrom(runs, idx + 1, curLen, maxLen) - 1;
    if (minFinal > input.max_segments || curPaid + minFinal * input.header_cost >= bestCost) return;
    const gapLen = runs[idx + 1]!.start_frame - runs[idx]!.end_frame, nextRunLen = runs[idx + 1]!.end_frame - runs[idx + 1]!.start_frame;
    if (maxLen === undefined || curLen + gapLen + nextRunLen <= maxLen) {
      const nextMask = new Uint32Array(mask);
      let addedDec = 0;
      for (let u = 0; u < input.total_frames; u += 1) {
        const bit = 1 << (u & 31), w = u >>> 5;
        if ((gapInfo[idx]!.mask[w]! & bit) !== 0 && (nextMask[w]! & bit) === 0) { nextMask[w]! |= bit; addedDec += decW[u]!; }
      }
      chosen[idx] = true;
      search(idx + 1, segs, curLen + gapLen + nextRunLen, curPaid + gapInfo[idx]!.dispCost + addedDec, nextMask);
    }
    chosen[idx] = false;
    search(idx + 1, segs + 1, nextRunLen, curPaid, mask);
  };
  search(0, 1, runs[0]!.end_frame - runs[0]!.start_frame, baseEval.display_cost_total + baseEval.decode_cost_total, baseMask);
  if (!Number.isFinite(bestCost)) return infeasibleVideoCover();
  const segments: VideoSegment[] = [];
  let sStart = runs[0]!.start_frame, sEnd = runs[0]!.end_frame;
  for (let i = 0; i < gapCount; i += 1) {
    if (bestMerges[i]) sEnd = runs[i + 1]!.end_frame;
    else { segments.push({ start_frame: sStart, end_frame: sEnd }); sStart = runs[i + 1]!.start_frame; sEnd = runs[i + 1]!.end_frame; }
  }
  segments.push({ start_frame: sStart, end_frame: sEnd });
  const ev = computeVideoDecodeClosureCost({ total_frames: input.total_frames, reference_edges: input.reference_edges, display_segments: segments, header_cost: input.header_cost, display_weights: dispW, decode_weights: decW });
  return { feasible: true, optimal_cost: ev.total_cost, clip_count: ev.clip_count, maximal_segments: ev.maximal_segments, display_frames: ev.display_frames, decode_frames: ev.decode_frames, total_cost: ev.total_cost };
}

function validateBox2DList(boxes: readonly Box2D[], label: string): void {
  boxes.forEach((b, i) => {
    assertNonNegInt(b.x_start, `${label}[${i}].x_start`); assertNonNegInt(b.x_end, `${label}[${i}].x_end`);
    assertNonNegInt(b.y_start, `${label}[${i}].y_start`); assertNonNegInt(b.y_end, `${label}[${i}].y_end`);
    if (b.x_end <= b.x_start || b.y_end <= b.y_start) throw new CoreError("VALIDATION", `${label}[${i}] must be non-empty`);
  });
}

type QuadDpTable = Readonly<{ costs: readonly number[]; pickedSelf: readonly boolean[]; activeChildren: readonly string[]; childSplits: readonly (readonly number[])[] }>;

function convolveChildTables(children: readonly QuadDpTable[], maxCrops: number): Readonly<{ costs: number[]; splits: number[][] }> {
  let dp = new Array<number>(maxCrops + 1).fill(Infinity);
  dp[0] = 0;
  const splits: number[][] = [];
  for (const child of children) {
    const next = new Array<number>(maxCrops + 1).fill(Infinity), splitChoice = new Array<number>(maxCrops + 1).fill(0);
    for (let total = 0; total <= maxCrops; total += 1) {
      for (let j = 0; j <= total; j += 1) {
        const cand = dp[total - j]! + child.costs[j]!;
        if (cand < next[total]!) { next[total] = cand; splitChoice[total] = j; }
      }
    }
    dp = next; splits.push(splitChoice);
  }
  return { costs: dp, splits };
}

function buildQuadtreeForest(nodes: readonly QuadtreeCropNode[]): Readonly<{ byId: ReadonlyMap<string, QuadtreeCropNode>; hasParent: ReadonlySet<string> }> {
  const byId = new Map<string, QuadtreeCropNode>(), hasParent = new Set<string>();
  for (const node of nodes) {
    if (byId.has(node.node_id)) throw new CoreError("VALIDATION", `duplicate quadtree node_id: ${node.node_id}`);
    byId.set(node.node_id, node);
  }
  for (const node of nodes) {
    for (const cid of node.children_ids ?? []) {
      const child = byId.get(cid);
      if (child === undefined) throw new CoreError("VALIDATION", `unknown quadtree child ${cid}`);
      if (!boxContains(node, child)) throw new CoreError("VALIDATION", `quadtree child ${cid} not contained in ${node.node_id}`);
      if (hasParent.has(cid)) throw new CoreError("VALIDATION", `quadtree node ${cid} has multiple parents`);
      hasParent.add(cid);
    }
  }
  return { byId, hasParent };
}

function runQuadtreeDp(
  input: QuadtreeCropCoverInput, byId: ReadonlyMap<string, QuadtreeCropNode>, hasParent: ReadonlySet<string>, directNodes: ReadonlySet<string>
): ImageCropCoverResult {
  const tables = new Map<string, QuadDpTable>(), visiting = new Set<string>();
  const solveNode = (nodeId: string): Readonly<{ hasTarget: boolean; table: QuadDpTable }> => {
    const node = byId.get(nodeId)!;
    if (visiting.has(nodeId)) throw new CoreError("VALIDATION", `cycle in quadtree at ${nodeId}`);
    visiting.add(nodeId);
    const activeChildren: string[] = [], childTables: QuadDpTable[] = [];
    for (const cid of node.children_ids ?? []) {
      const res = solveNode(cid);
      if (res.hasTarget) { activeChildren.push(cid); childTables.push(res.table); }
    }
    visiting.delete(nodeId);
    const isDirect = directNodes.has(nodeId), hasTarget = isDirect || activeChildren.length > 0;
    const costs = new Array<number>(input.max_crops + 1).fill(hasTarget ? Infinity : 0);
    const pickedSelf = new Array<boolean>(input.max_crops + 1).fill(false);
    let childSplits: number[][] = [];
    if (hasTarget) {
      if (!isDirect) { const conv = convolveChildTables(childTables, input.max_crops); conv.costs.forEach((c, k) => { costs[k] = c; }); childSplits = conv.splits; }
      const w = node.x_end - node.x_start, h = node.y_end - node.y_start;
      if (w <= input.max_width && h <= input.max_height) {
        const selfCost = input.crop_header_cost + w * h;
        for (let k = 1; k <= input.max_crops; k += 1) if (selfCost <= costs[k]!) { costs[k] = selfCost; pickedSelf[k] = true; }
      }
    }
    const table: QuadDpTable = { costs, pickedSelf, activeChildren, childSplits };
    tables.set(nodeId, table);
    return { hasTarget, table };
  };
  const activeRoots: string[] = [], rootTables: QuadDpTable[] = [];
  for (const node of input.nodes) if (!hasParent.has(node.node_id)) { const res = solveNode(node.node_id); if (res.hasTarget) { activeRoots.push(node.node_id); rootTables.push(res.table); } }
  const combined = convolveChildTables(rootTables, input.max_crops);
  let bestK = -1, bestCost = Infinity;
  for (let k = 1; k <= input.max_crops; k += 1) if (combined.costs[k]! < bestCost) { bestCost = combined.costs[k]!; bestK = k; }
  if (bestK < 0) return { feasible: false, optimal_cost: Infinity, crops: [], selected_node_ids: [] };
  const selectedIds: string[] = [];
  const collect = (nodeId: string, budget: number): void => {
    const tbl = tables.get(nodeId)!;
    if (tbl.pickedSelf[budget]) { selectedIds.push(nodeId); return; }
    for (let i = tbl.activeChildren.length - 1, rem = budget; i >= 0; i -= 1) { const j = tbl.childSplits[i]![rem]!; collect(tbl.activeChildren[i]!, j); rem -= j; }
  };
  for (let i = activeRoots.length - 1, rem = bestK; i >= 0; i -= 1) { const j = combined.splits[i]![rem]!; collect(activeRoots[i]!, j); rem -= j; }
  return { feasible: true, optimal_cost: bestCost, selected_node_ids: selectedIds, crops: selectedIds.map((id) => { const n = byId.get(id)!; return { x_start: n.x_start, x_end: n.x_end, y_start: n.y_start, y_end: n.y_end }; }) };
}

/** Exact O(k_win^2 * M) fixed-quadtree crop hierarchy DP (Theorem 6(3)). */
export function solveQuadtreeImageCropCover(input: QuadtreeCropCoverInput): ImageCropCoverResult {
  assertNonNegInt(input.max_crops, "max_crops"); assertPosInt(input.max_width, "max_width");
  assertPosInt(input.max_height, "max_height"); assertNonNegFinite(input.crop_header_cost, "crop_header_cost");
  validateBox2DList(input.targets, "targets"); validateBox2DList(input.nodes, "nodes");
  const { byId, hasParent } = buildQuadtreeForest(input.nodes);
  if (input.targets.length === 0) return { feasible: true, optimal_cost: 0, crops: [], selected_node_ids: [] };
  if (input.max_crops === 0) return { feasible: false, optimal_cost: Infinity, crops: [], selected_node_ids: [] };
  const directNodes = new Set<string>();
  for (const target of input.targets) {
    let best: QuadtreeCropNode | undefined, bestArea = Infinity;
    for (const node of input.nodes) {
      if (!boxContains(node, target)) continue;
      const area = (node.x_end - node.x_start) * (node.y_end - node.y_start);
      if (area < bestArea) { bestArea = area; best = node; }
    }
    if (best === undefined) return { feasible: false, optimal_cost: Infinity, crops: [], selected_node_ids: [] };
    directNodes.add(best.node_id);
  }
  return runQuadtreeDp(input, byId, hasParent, directNodes);
}

type GuillotineEntry = Readonly<{ costs: readonly number[]; cropsByK: readonly (readonly Box2D[] | undefined)[] }>;

/** Exact axis-aligned guillotine-separable DP on coordinate-compressed grid (Theorem 6(3)). */
export function solveGuillotineImageCropCover(input: GuillotineCropCoverInput): ImageCropCoverResult {
  assertNonNegInt(input.max_crops, "max_crops"); assertPosInt(input.max_width, "max_width");
  assertPosInt(input.max_height, "max_height"); assertNonNegFinite(input.crop_header_cost, "crop_header_cost");
  validateBox2DList(input.targets, "targets");
  if (input.targets.length === 0) return { feasible: true, optimal_cost: 0, crops: [] };
  if (input.max_crops === 0) return { feasible: false, optimal_cost: Infinity, crops: [] };
  const xs = [...new Set(input.targets.flatMap((t) => [t.x_start, t.x_end]))].sort((a, b) => a - b);
  const ys = [...new Set(input.targets.flatMap((t) => [t.y_start, t.y_end]))].sort((a, b) => a - b);
  const xIdx = new Map(xs.map((x, i) => [x, i])), yIdx = new Map(ys.map((y, i) => [y, i])), memo = new Map<string, GuillotineEntry>();
  const solveRect = (subTargets: readonly Box2D[]): GuillotineEntry => {
    let minX = Infinity, maxX = -1, minY = Infinity, maxY = -1;
    for (const t of subTargets) { minX = Math.min(minX, t.x_start); maxX = Math.max(maxX, t.x_end); minY = Math.min(minY, t.y_start); maxY = Math.max(maxY, t.y_end); }
    const ba = xIdx.get(minX)!, bb = xIdx.get(maxX)!, bc = yIdx.get(minY)!, bd = yIdx.get(maxY)!, key = `${ba}:${bb}:${bc}:${bd}`;
    const cached = memo.get(key);
    if (cached !== undefined) return cached;
    const kMax = input.max_crops, costs = new Array<number>(kMax + 1).fill(Infinity), cropsByK: Array<readonly Box2D[] | undefined> = new Array(kMax + 1).fill(undefined);
    if (maxX - minX <= input.max_width && maxY - minY <= input.max_height) {
      const singleCost = input.crop_header_cost + (maxX - minX) * (maxY - minY), singleBox: Box2D = { x_start: minX, x_end: maxX, y_start: minY, y_end: maxY };
      for (let k = 1; k <= kMax; k += 1) { costs[k] = singleCost; cropsByK[k] = [singleBox]; }
    }
    const trySplit = (left: readonly Box2D[], right: readonly Box2D[]): void => {
      if (left.length === 0 || right.length === 0) return;
      const lRes = solveRect(left), rRes = solveRect(right);
      for (let k = 2; k <= kMax; k += 1) for (let k1 = 1; k1 < k; k1 += 1) {
        const cand = lRes.costs[k1]! + rRes.costs[k - k1]!;
        if (cand < costs[k]!) { costs[k] = cand; cropsByK[k] = [...lRes.cropsByK[k1]!, ...rRes.cropsByK[k - k1]!]; }
      }
    };
    for (let m = ba + 1; m < bb; m += 1) if (!subTargets.some((t) => t.x_start < xs[m]! && xs[m]! < t.x_end)) trySplit(subTargets.filter((t) => t.x_end <= xs[m]!), subTargets.filter((t) => t.x_start >= xs[m]!));
    for (let m = bc + 1; m < bd; m += 1) if (!subTargets.some((t) => t.y_start < ys[m]! && ys[m]! < t.y_end)) trySplit(subTargets.filter((t) => t.y_end <= ys[m]!), subTargets.filter((t) => t.y_start >= ys[m]!));
    const entry: GuillotineEntry = { costs, cropsByK };
    memo.set(key, entry);
    return entry;
  };
  const root = solveRect(input.targets);
  let bestK = -1, bestCost = Infinity;
  for (let k = 1; k <= input.max_crops; k += 1) if (root.costs[k]! < bestCost) { bestCost = root.costs[k]!; bestK = k; }
  return bestK < 0 ? { feasible: false, optimal_cost: Infinity, crops: [] } : { feasible: true, optimal_cost: bestCost, crops: root.cropsByK[bestK]! };
}
