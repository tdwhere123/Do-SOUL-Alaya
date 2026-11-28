import { PersistentStringMap } from "./persistent-string-map.js";
import { MaxMinWorkQueue } from "./max-min-work-queue.js";

export interface MaxMinTransition {
  readonly from: string;
  readonly to: string;
  readonly strength: number;
}

export interface MaxMinHyperedge {
  readonly id: string;
  readonly from: readonly string[];
  readonly to: string;
  readonly strength: number;
  readonly kind: "and" | "or";
}

export type MaxMinWitness =
  | { readonly kind: "seed"; readonly grade: number }
  | { readonly kind: "rule"; readonly ruleId: string; readonly grade: number; readonly premises: readonly string[] };

type MaxMinEdge = MaxMinTransition | MaxMinHyperedge;

interface MaxMinSettlement {
  readonly settledValues: PersistentStringMap<number>;
  readonly witnesses: PersistentStringMap<MaxMinWitness>;
}

export interface MaxMinWorkItem {
  readonly nodeId: string;
  readonly strength: number;
  readonly edgeOffset?: number;
  readonly premiseOffset?: number;
  readonly premiseGrade?: number;
}

export interface MaxMinInput {
  readonly nodeIds: readonly string[];
  readonly seeds: ReadonlyMap<string, number>;
  readonly transitions: readonly MaxMinTransition[];
  readonly hyperedges?: readonly MaxMinHyperedge[];
  readonly bottom: 0;
  readonly top: number;
  readonly priorValues?: ReadonlyMap<string, number>;
  readonly worklist?: readonly MaxMinWorkItem[];
  readonly workLimit?: number;
  readonly preparedGraph?: MaxMinPreparedGraph;
  readonly workQueue?: MaxMinWorkQueue;
  readonly settlement?: MaxMinSettlement;
}

export interface MaxMinPreparedGraph {
  readonly nodeIds: PersistentStringMap<true>;
  readonly edges: PersistentStringMap<MaxMinOutgoingEdges>;
  readonly maxStrength: number;
  readonly axioms: PersistentStringMap<MaxMinHyperedge>;
  readonly hasHyperedges: boolean;
}

class MaxMinOutgoingEdges {
  public constructor(public readonly length = 0, private readonly items = new PersistentStringMap<MaxMinEdge>()) {}
  public at(offset: number): MaxMinEdge | undefined { return this.items.get(String(offset)); }
  public append(edge: MaxMinEdge): MaxMinOutgoingEdges {
    return new MaxMinOutgoingEdges(this.length + 1, this.items.with(String(this.length), edge));
  }
}

export function extendMaxMinGraph(prior: MaxMinPreparedGraph | undefined,
  nodeIds: readonly string[], transitions: readonly MaxMinTransition[], hyperedges: readonly MaxMinHyperedge[] = []): MaxMinPreparedGraph {
  let nodes = prior?.nodeIds ?? new PersistentStringMap<true>();
  let edges = prior?.edges ?? new PersistentStringMap<MaxMinOutgoingEdges>();
  let axioms = prior?.axioms ?? new PersistentStringMap<MaxMinHyperedge>();
  let maxStrength = prior?.maxStrength ?? 0;
  for (const id of nodeIds) nodes = nodes.with(id, true);
  for (const edge of transitions) {
    if (!nodes.has(edge.from) || !nodes.has(edge.to)) continue;
    const strength = requireGrade(edge.strength, Number.MAX_SAFE_INTEGER);
    maxStrength = Math.max(maxStrength, edge.strength);
    edges = edges.with(edge.from, (edges.get(edge.from) ?? new MaxMinOutgoingEdges()).append({ ...edge, strength }));
  }
  for (const rule of hyperedges) {
    const from = [...new Set(rule.from)];
    if (!nodes.has(rule.to) || from.some((id) => !nodes.has(id))) continue;
    const strength = requireGrade(rule.strength, Number.MAX_SAFE_INTEGER);
    const edge = { ...rule, from, strength };
    maxStrength = Math.max(maxStrength, strength);
    const axiomKey = JSON.stringify([rule.id, rule.to]);
    if (from.length === 0 && rule.kind === "and" && strength > (axioms.get(axiomKey)?.strength ?? -1)) {
      axioms = axioms.with(axiomKey, edge);
    }
    for (const id of from) edges = edges.with(id, (edges.get(id) ?? new MaxMinOutgoingEdges()).append(edge));
  }
  return { nodeIds: nodes, edges, maxStrength, axioms, hasHyperedges: prior?.hasHyperedges === true || hyperedges.length > 0 };
}

function requireGrade(value: number, top: number): number {
  if (!Number.isFinite(value) || value < 0 || value > top) {
    throw new RangeError(`max-min grade must be finite and within [0, ${top}]`);
  }
  return Math.trunc(value);
}

export interface MaxMinResult {
  readonly values: ReadonlyMap<string, number>;
  /** Only coordinates changed by this invocation, for bounded downstream projection. */
  readonly changedValues: ReadonlyMap<string, number>;
  readonly retainedTransitions: readonly MaxMinTransition[];
  readonly remainingWorklist: readonly MaxMinWorkItem[];
  readonly steps: number;
  readonly complete: boolean;
  readonly workQueue: MaxMinWorkQueue;
  readonly settlement: MaxMinSettlement;
}

export function solveMaxMinField(input: MaxMinInput): MaxMinResult {
  const changedValues = new Map<string, number>();
  const top = input.top;
  if (input.bottom !== 0 || !Number.isSafeInteger(top) || top < 0) {
    throw new Error("max-min top must be a safe nonnegative integer with bottom 0");
  }
  const prepared = input.preparedGraph ?? (input.hyperedges?.length
    ? extendMaxMinGraph(undefined, input.nodeIds, input.transitions, input.hyperedges) : undefined);
  if (prepared !== undefined) requireGrade(prepared.maxStrength, top);
  const nodeIds = input.preparedGraph === undefined ? uniqueNodeIds(input.nodeIds) : [];
  const trackSettlement = prepared?.hasHyperedges === true || input.settlement !== undefined;
  const seeds = prepared?.axioms.size ? new Map(input.seeds) : input.seeds;
  const origins = new Map<string, MaxMinWitness>();
  for (const [, rule] of prepared?.axioms ?? []) {
    if ((seeds.get(rule.to) ?? -1) >= rule.strength) continue;
    (seeds as Map<string, number>).set(rule.to, rule.strength);
    origins.set(rule.to, { kind: "rule", ruleId: rule.id, grade: rule.strength, premises: [] });
  }
  const values = initialValues(prepared?.nodeIds ?? new Set(nodeIds), seeds, top, input.priorValues, changedValues);
  const retainedTransitions = input.preparedGraph === undefined
    ? legalTransitions(nodeIds, input.transitions, top) : input.transitions;
  const workQueue = initialQueue(values, changedValues, top, input.workQueue, input.worklist);
  let witnesses = input.settlement?.witnesses ?? new PersistentStringMap<MaxMinWitness>();
  if (trackSettlement) for (const [id, grade] of changedValues) {
    witnesses = witnesses.with(id, origins.get(id) ?? { kind: "seed", grade });
  }
  const relaxed = relaxMaxMin(
    values,
    prepared?.edges ?? adjacency(retainedTransitions),
    input.workLimit,
    workQueue,
    changedValues,
    { settledValues: input.settlement?.settledValues ?? new PersistentStringMap<number>(), witnesses },
    trackSettlement
  );
  return {
    values: bindTrustedTop(relaxed.values, top),
    changedValues,
    retainedTransitions,
    get remainingWorklist() { return [...relaxed.workQueue]; },
    workQueue: relaxed.workQueue,
    settlement: relaxed.settlement,
    steps: relaxed.steps,
    complete: relaxed.complete
  };
}

function uniqueNodeIds(nodeIds: readonly string[]): readonly string[] {
  return [...new Set(nodeIds)];
}

function trustedTop(values: PersistentStringMap<number>): number | undefined {
  const bound = (values as PersistentStringMap<number> & { readonly top?: unknown }).top;
  return typeof bound === "number" && Number.isSafeInteger(bound) ? bound : undefined;
}

function bindTrustedTop(values: PersistentStringMap<number>, top: number): PersistentStringMap<number> {
  if (trustedTop(values) === top) return values;
  Object.defineProperty(values, "top", { value: top, configurable: true, enumerable: false, writable: false });
  return values;
}

function initialValues(
  nodeIds: Readonly<{ has(key: string): boolean }>,
  seeds: ReadonlyMap<string, number>,
  top: number,
  priorValues: ReadonlyMap<string, number> | undefined,
  changedValues: Map<string, number>
): PersistentStringMap<number> {
  const bound = priorValues instanceof PersistentStringMap ? trustedTop(priorValues) : undefined;
  if (bound !== undefined && bound !== top) {
    throw new RangeError(`max-min trusted state top ${bound} disagrees with ${top}`);
  }
  const reuse = priorValues instanceof PersistentStringMap && bound === top;
  let values = reuse ? priorValues : new PersistentStringMap<number>();
  for (const [nodeId, value] of reuse ? [] : priorValues ?? []) {
    if (!nodeIds.has(nodeId)) continue;
    const grade = requireGrade(value, top);
    const current = values.get(nodeId);
    if (current === undefined || grade > current) values = values.with(nodeId, grade);
  }
  for (const [nodeId, value] of seeds) {
    if (!nodeIds.has(nodeId)) continue;
    const grade = requireGrade(value, top);
    if (!values.has(nodeId) || grade > values.get(nodeId)!) {
      values = values.with(nodeId, grade);
      changedValues.set(nodeId, grade);
    }
  }
  return values;
}

function legalTransitions(
  nodeIds: readonly string[],
  transitions: readonly MaxMinTransition[],
  top: number
): readonly MaxMinTransition[] {
  const nodeSet = new Set(nodeIds);
  const legal: MaxMinTransition[] = [];
  for (const transition of transitions) {
    if (!nodeSet.has(transition.from) || !nodeSet.has(transition.to)) continue;
    legal.push({
      from: transition.from,
      to: transition.to,
      strength: requireGrade(transition.strength, top)
    });
  }
  return legal;
}

function adjacency(
  transitions: readonly MaxMinTransition[]
): ReadonlyMap<string, MaxMinOutgoingEdges> {
  const edges = new Map<string, MaxMinOutgoingEdges>();
  for (const transition of transitions) {
    edges.set(transition.from, (edges.get(transition.from) ?? new MaxMinOutgoingEdges()).append(transition));
  }
  return edges;
}

function initialQueue(values: ReadonlyMap<string, number>, raisedSeeds: ReadonlyMap<string, number>, top: number,
  retainedQueue: MaxMinWorkQueue | undefined, worklist: readonly MaxMinWorkItem[] | undefined): MaxMinWorkQueue {
  let queue = retainedQueue ?? new MaxMinWorkQueue();
  for (const item of worklist ?? []) queue = queue.push({ ...item, strength: requireGrade(item.strength, top) });
  const pendingSeeds = retainedQueue === undefined && worklist === undefined ? values : raisedSeeds;
  for (const [nodeId, strength] of pendingSeeds) queue = queue.push({ nodeId, strength });
  return queue;
}

function relaxMaxMin(
  priorValues: PersistentStringMap<number>,
  edges: ReadonlyMap<string, MaxMinOutgoingEdges>,
  workLimit: number | undefined,
  heap: MaxMinWorkQueue,
  changedValues: Map<string, number>,
  priorSettlement: MaxMinSettlement,
  trackSettlement: boolean
) {
  let values = priorValues;
  let { settledValues, witnesses } = priorSettlement;
  let steps = 0;
  while (heap.size > 0) {
    if (workLimit !== undefined && steps >= workLimit) {
      return { values, workQueue: heap, steps, complete: false, settlement: { settledValues, witnesses } };
    }
    const popped = heap.pop()!;
    const current = popped.item;
    heap = popped.queue;
    if (current.strength !== values.get(current.nodeId)) { steps += 1; continue; }
    const outgoing = edges.get(current.nodeId);
    const offset = current.edgeOffset ?? 0;
    const transition = outgoing?.at(offset);
    if (trackSettlement && (offset === 0 || !settledValues.has(current.nodeId))) {
      settledValues = settledValues.with(current.nodeId, current.strength);
    }
    steps += 1;
    if (transition !== undefined) {
      let conjunctionGrade: number | undefined;
      if ("kind" in transition && transition.kind === "and") {
        const scan = scanSettledPremises(transition, current, settledValues, workLimit === undefined ? Infinity : workLimit - steps + 1);
        steps += Math.max(0, scan.steps - 1);
        if (scan.kind === "interrupted") {
          heap = heap.push({ ...current, premiseOffset: scan.offset, premiseGrade: scan.grade });
          continue;
        }
        conjunctionGrade = scan.kind === "complete" ? scan.grade : undefined;
      }
      if (offset + 1 < outgoing!.length) heap = heap.push({ nodeId: current.nodeId, strength: current.strength, edgeOffset: offset + 1 });
      const witness = trackSettlement ? ruleWitness(transition, current, conjunctionGrade) : undefined;
      if (witness === null) continue;
      const next = witness?.grade ?? Math.min(current.strength, transition.strength);
      const prior = values.get(transition.to);
      if (prior !== undefined && next <= prior) continue;
      values = values.with(transition.to, next);
      if (witness !== undefined) witnesses = witnesses.with(transition.to, witness);
      changedValues.set(transition.to, next);
      heap = heap.push({ strength: next, nodeId: transition.to });
    }
  }
  return { values, workQueue: heap, steps, complete: true, settlement: { settledValues, witnesses } };
}

function scanSettledPremises(edge: MaxMinHyperedge, current: MaxMinWorkItem, settled: ReadonlyMap<string, number>, budget: number):
  Readonly<{ kind: "interrupted"; offset: number; grade: number; steps: number }> |
  Readonly<{ kind: "complete"; grade: number; steps: number }> | Readonly<{ kind: "unmet"; steps: number }> {
  let offset = current.premiseOffset ?? 0, grade = current.premiseGrade ?? edge.strength;
  let steps = 0;
  while (offset < edge.from.length) {
    if (steps >= budget) return { kind: "interrupted", offset, grade, steps };
    const strength = settled.get(edge.from[offset++]!);
    steps += 1;
    if (strength === undefined) return { kind: "unmet", steps };
    grade = Math.min(grade, strength);
  }
  return { kind: "complete", grade, steps };
}

function ruleWitness(edge: MaxMinEdge, current: MaxMinWorkItem, conjunctionGrade: number | undefined): MaxMinWitness | null {
  if (!("kind" in edge)) return {
    kind: "rule", ruleId: JSON.stringify([edge.from, edge.to]),
    grade: Math.min(current.strength, edge.strength), premises: [edge.from]
  };
  if (edge.kind === "or") return {
    kind: "rule", ruleId: edge.id, grade: Math.min(current.strength, edge.strength), premises: [current.nodeId]
  };
  return conjunctionGrade === undefined ? null
    : { kind: "rule", ruleId: edge.id, grade: conjunctionGrade, premises: edge.from };
}
