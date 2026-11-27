import {
  assertValidTop,
  canonicalRuleStructureKey,
  requireGrade,
  type BottleneckHyperedge,
  type BottleneckWitness
} from "./bottleneck-hypergraph.js";

export interface MonotonicMaintainerStats {
  readonly premiseInspections: number;
  readonly edgeRescans: number;
  readonly watcherRemovals: number;
  readonly relaxations: number;
}

export interface MonotonicMaintainerInput {
  readonly nodeIds: readonly string[];
  readonly bottom: 0;
  readonly top: number;
  readonly seeds?: ReadonlyMap<string, number>;
  readonly edges?: readonly BottleneckHyperedge[];
  readonly initialValues?: ReadonlyMap<string, number>;
  readonly initialWitnesses?: ReadonlyMap<string, BottleneckWitness>;
}

interface DirectRuleEntry {
  readonly ruleId: string;
  readonly kind: "unary" | "identity" | "or";
  readonly premises: readonly number[];
  readonly to: number;
  cap: number;
}

interface AndRuleEntry {
  readonly ruleId: string;
  readonly premises: readonly number[];
  readonly to: number;
  cap: number;
  mu: number;
  readonly heap: Int32Array;
  readonly posInHeap: Int32Array;
  readonly slotGrades: Float64Array;
}

interface AxiomEntry {
  readonly ruleId: string;
  readonly to: number;
  cap: number;
}

type EdgeRef =
  | { readonly kind: "direct"; readonly idx: number }
  | { readonly kind: "and"; readonly idx: number }
  | { readonly kind: "axiom"; readonly idx: number };

/** Algorithm B: monotonic hypergraph maintainer with per-AND-edge indexed binary min-heaps (Lemma 1.1(3)). */
export class MonotonicHypergraphMaintainer {
  public readonly top: number;
  private readonly nodeIds: string[] = [];
  private readonly indexById = new Map<string, number>();
  private readonly valuesArr: number[] = [];
  private readonly witnessesArr: (BottleneckWitness | undefined)[] = [];
  private readonly inQueue: number[] = [];
  private readonly queue: number[] = [];
  private queueHead = 0;

  private readonly directByPremise: number[][] = [];
  private readonly directEdges: DirectRuleEntry[] = [];
  private readonly andEdges: AndRuleEntry[] = [];
  private readonly axioms: AxiomEntry[] = [];
  private readonly andIdxByPremise: number[][] = [];
  private readonly andSlotByPremise: number[][] = [];
  private readonly edgeRefByStructAndId = new Map<string, EdgeRef>();
  private readonly edgeRefsByUserId = new Map<string, EdgeRef[]>();
  private anonymousEdgeCounter = 0;

  private premiseInspections = 0;
  private edgeRescans = 0;
  private watcherRemovals = 0;
  private relaxations = 0;

  public constructor(input: MonotonicMaintainerInput) {
    this.top = assertValidTop(input.top, input.bottom);
    this.addNodes(input.nodeIds);
    if (input.initialValues !== undefined) {
      for (const [id, raw] of input.initialValues) {
        const idx = this.indexById.get(id);
        if (idx === undefined) continue;
        this.valuesArr[idx] = requireGrade(raw, this.top);
        const w = input.initialWitnesses?.get(id);
        if (w !== undefined) this.witnessesArr[idx] = w;
      }
    }
    if (input.seeds !== undefined) {
      for (const [id, raw] of input.seeds) {
        const idx = this.indexById.get(id);
        if (idx === undefined) continue;
        const grade = requireGrade(raw, this.top);
        this.raiseNode(idx, grade, { kind: "seed", grade });
      }
    }
    if (input.edges !== undefined) {
      this.registerEdgesBatch(input.edges);
    }
    this.propagate();
  }

  public get stats(): MonotonicMaintainerStats {
    return {
      premiseInspections: this.premiseInspections,
      edgeRescans: this.edgeRescans,
      watcherRemovals: this.watcherRemovals,
      relaxations: this.relaxations
    };
  }

  public get values(): ReadonlyMap<string, number> {
    const out = new Map<string, number>();
    for (let i = 0; i < this.nodeIds.length; i += 1) {
      if (this.valuesArr[i]! >= 0) out.set(this.nodeIds[i]!, this.valuesArr[i]!);
    }
    return out;
  }

  public get witnesses(): ReadonlyMap<string, BottleneckWitness> {
    const out = new Map<string, BottleneckWitness>();
    for (let i = 0; i < this.nodeIds.length; i += 1) {
      const w = this.witnessesArr[i];
      if (this.valuesArr[i]! >= 0 && w !== undefined) out.set(this.nodeIds[i]!, w);
    }
    return out;
  }

  public addNodes(nodeIds: readonly string[]): void {
    for (const id of nodeIds) {
      if (this.indexById.has(id)) continue;
      this.indexById.set(id, this.nodeIds.length);
      this.nodeIds.push(id);
      this.valuesArr.push(-1);
      this.witnessesArr.push(undefined);
      this.inQueue.push(0);
      this.directByPremise.push([]);
      this.andIdxByPremise.push([]);
      this.andSlotByPremise.push([]);
    }
  }

  public raiseSeed(nodeId: string, grade: number, options?: { readonly propagate?: boolean }): void {
    const idx = this.indexById.get(nodeId);
    if (idx === undefined) return;
    grade = requireGrade(grade, this.top);
    this.raiseNode(idx, grade, { kind: "seed", grade });
    if (options?.propagate !== false) this.propagate();
  }

  public raiseSeeds(seeds: ReadonlyMap<string, number>, options?: { readonly propagate?: boolean }): void {
    for (const [id, grade] of seeds) {
      this.raiseSeed(id, grade, { propagate: false });
    }
    if (options?.propagate !== false) this.propagate();
  }

  public addEdge(edge: BottleneckHyperedge, options?: { readonly propagate?: boolean }): void {
    this.registerEdge(edge);
    if (options?.propagate !== false) this.propagate();
  }

  public addEdges(edges: readonly BottleneckHyperedge[], options?: { readonly propagate?: boolean }): void {
    this.registerEdgesBatch(edges);
    if (options?.propagate !== false) this.propagate();
  }

  public upgradeEdge(edgeId: string, newStrength: number, options?: { readonly propagate?: boolean }): void {
    const refs = this.edgeRefsByUserId.get(edgeId);
    if (refs === undefined) return;
    const nextCap = requireGrade(newStrength, this.top);
    for (const ref of refs) this.upgradeEdgeRef(ref, nextCap);
    if (options?.propagate !== false) this.propagate();
  }

  private registerEdgesBatch(edges: readonly BottleneckHyperedge[]): void {
    // Counterexample C02: merge 0-premise axioms before non-empty edges heapify initial premise grades.
    const deferred: BottleneckHyperedge[] = [];
    for (const edge of edges) {
      if (edge.kind === "and" && edge.from.length === 0) this.registerEdge(edge);
      else deferred.push(edge);
    }
    for (const edge of deferred) this.registerEdge(edge);
  }

  private upgradeEdgeRef(ref: EdgeRef, nextCap: number): void {
    if (ref.kind === "axiom") {
      const entry = this.axioms[ref.idx]!;
      if (nextCap <= entry.cap) return;
      entry.cap = nextCap;
      this.raiseNode(entry.to, nextCap, { kind: "rule", ruleId: entry.ruleId, grade: nextCap, premises: [] });
    } else if (ref.kind === "direct") {
      const entry = this.directEdges[ref.idx]!;
      if (entry.kind === "identity" || nextCap <= entry.cap) return;
      entry.cap = nextCap;
      this.relaxDirectRule(entry);
    } else {
      const entry = this.andEdges[ref.idx]!;
      if (nextCap <= entry.cap) return;
      entry.cap = nextCap;
      this.relaxAndRule(entry);
    }
  }

  public propagate(): void {
    while (this.queueHead < this.queue.length) {
      const p = this.queue[this.queueHead++]!;
      this.inQueue[p] = 0;
      const val = this.valuesArr[p]!;
      for (const directIdx of this.directByPremise[p]!) {
        const entry = this.directEdges[directIdx]!;
        const candidate = Math.min(entry.cap, val);
        this.relaxations += 1;
        this.raiseNode(entry.to, candidate, {
          kind: "rule",
          ruleId: entry.ruleId,
          grade: candidate,
          premises: [this.nodeIds[p]!]
        });
      }
      this.notifyAndEdges(p, val);
    }
    this.queue.length = 0;
    this.queueHead = 0;
  }

  private notifyAndEdges(p: number, val: number): void {
    const edgeIndices = this.andIdxByPremise[p]!;
    const slotIndices = this.andSlotByPremise[p]!;
    for (let i = 0; i < edgeIndices.length; i += 1) {
      const entry = this.andEdges[edgeIndices[i]!]!;
      const slotIdx = slotIndices[i]!;
      if (val <= entry.slotGrades[slotIdx]!) continue;
      entry.slotGrades[slotIdx] = val;
      this.siftDownAndHeap(entry, entry.posInHeap[slotIdx]!);
      const nextMu = entry.slotGrades[entry.heap[0]!]!;
      if (nextMu > entry.mu) {
        entry.mu = nextMu;
        this.relaxAndRule(entry);
      }
    }
  }

  private heapifyAndRule(andIdx: number, entry: AndRuleEntry): void {
    const { premises, heap, posInHeap, slotGrades } = entry;
    const len = premises.length;
    for (let s = 0; s < len; s += 1) {
      const p = premises[s]!;
      this.premiseInspections += 1;
      slotGrades[s] = this.valuesArr[p]!;
      heap[s] = s;
      posInHeap[s] = s;
      this.andIdxByPremise[p]!.push(andIdx);
      this.andSlotByPremise[p]!.push(s);
    }
    for (let pos = (len >> 1) - 1; pos >= 0; pos -= 1) {
      this.siftDownAndHeap(entry, pos);
    }
    entry.mu = slotGrades[heap[0]!]!;
    this.relaxAndRule(entry);
  }

  private siftDownAndHeap(entry: AndRuleEntry, startPos: number): void {
    const { heap, posInHeap, slotGrades, premises } = entry;
    const len = heap.length;
    let pos = startPos;
    const movingSlot = heap[pos]!;
    const movingGrade = slotGrades[movingSlot]!;
    const movingNode = premises[movingSlot]!;
    while (true) {
      const left = pos * 2 + 1;
      if (left >= len) break;
      const right = left + 1;
      let smallestPos = left;
      let smallestSlot = heap[left]!;
      let smallestGrade = slotGrades[smallestSlot]!;
      let smallestNode = premises[smallestSlot]!;
      this.premiseInspections += 1;
      if (right < len) {
        this.premiseInspections += 1;
        const rightSlot = heap[right]!;
        const rightGrade = slotGrades[rightSlot]!;
        const rightNode = premises[rightSlot]!;
        if (rightGrade < smallestGrade || (rightGrade === smallestGrade && rightNode < smallestNode)) {
          smallestPos = right;
          smallestSlot = rightSlot;
          smallestGrade = rightGrade;
          smallestNode = rightNode;
        }
      }
      if (movingGrade < smallestGrade || (movingGrade === smallestGrade && movingNode <= smallestNode)) {
        break;
      }
      heap[pos] = smallestSlot;
      posInHeap[smallestSlot] = pos;
      pos = smallestPos;
    }
    heap[pos] = movingSlot;
    posInHeap[movingSlot] = pos;
  }

  private relaxAndRule(entry: AndRuleEntry): void {
    if (entry.mu < 0) return;
    const candidate = Math.min(entry.cap, entry.mu);
    this.relaxations += 1;
    if (candidate <= this.valuesArr[entry.to]!) return;
    this.raiseNode(entry.to, candidate, {
      kind: "rule",
      ruleId: entry.ruleId,
      grade: candidate,
      premises: entry.premises.map((p) => this.nodeIds[p]!)
    });
  }

  private relaxDirectRule(entry: DirectRuleEntry): void {
    let bestPremise = -1;
    let bestVal = -1;
    for (const p of entry.premises) {
      this.premiseInspections += 1;
      const v = this.valuesArr[p]!;
      if (v > bestVal) {
        bestVal = v;
        bestPremise = p;
      }
    }
    if (bestVal < 0) return;
    const candidate = Math.min(entry.cap, bestVal);
    this.relaxations += 1;
    this.raiseNode(entry.to, candidate, {
      kind: "rule",
      ruleId: entry.ruleId,
      grade: candidate,
      premises: [this.nodeIds[bestPremise]!]
    });
  }

  private registerEdge(edge: BottleneckHyperedge): void {
    const to = this.indexById.get(edge.to);
    if (to === undefined) return;
    const premises = resolveUniquePremises(this.indexById, edge);
    if (premises === undefined) return;
    const cap = edge.kind === "identity" ? this.top : requireGrade(edge.strength, this.top);
    const structKey = canonicalRuleStructureKey(edge.kind, edge.to, premises.map((p) => this.nodeIds[p]!));
    const compositeKey = edge.id === undefined ? undefined : JSON.stringify([edge.id, structKey]);
    if (compositeKey !== undefined && this.edgeRefByStructAndId.has(compositeKey)) {
      this.upgradeEdgeRef(this.edgeRefByStructAndId.get(compositeKey)!, cap);
      return;
    }
    const ruleId = edge.id ?? `inc#${this.anonymousEdgeCounter++}`;
    if (edge.kind === "and" && premises.length === 0) {
      const ref: EdgeRef = { kind: "axiom", idx: this.axioms.length };
      this.axioms.push({ ruleId, to, cap });
      this.trackEdgeRef(edge.id, compositeKey, ref);
      this.raiseNode(to, cap, { kind: "rule", ruleId, grade: cap, premises: [] });
      return;
    }
    if (edge.kind === "or" && premises.length === 0) return;
    if (edge.kind === "and") {
      const idx = this.andEdges.length;
      const entry: AndRuleEntry = {
        ruleId,
        premises,
        to,
        cap,
        mu: -1,
        heap: new Int32Array(premises.length),
        posInHeap: new Int32Array(premises.length),
        slotGrades: new Float64Array(premises.length)
      };
      this.andEdges.push(entry);
      this.trackEdgeRef(edge.id, compositeKey, { kind: "and", idx });
      this.heapifyAndRule(idx, entry);
      return;
    }
    const idx = this.directEdges.length;
    const entry: DirectRuleEntry = { ruleId, kind: edge.kind, premises, to, cap };
    this.directEdges.push(entry);
    this.trackEdgeRef(edge.id, compositeKey, { kind: "direct", idx });
    for (const p of premises) this.directByPremise[p]!.push(idx);
    this.relaxDirectRule(entry);
  }

  private trackEdgeRef(userId: string | undefined, compositeKey: string | undefined, ref: EdgeRef): void {
    if (userId === undefined || compositeKey === undefined) return;
    this.edgeRefByStructAndId.set(compositeKey, ref);
    const list = this.edgeRefsByUserId.get(userId);
    if (list === undefined) this.edgeRefsByUserId.set(userId, [ref]);
    else list.push(ref);
  }

  private raiseNode(idx: number, grade: number, witness: BottleneckWitness): void {
    if (grade <= this.valuesArr[idx]!) return;
    this.valuesArr[idx] = grade;
    this.witnessesArr[idx] = witness;
    if (this.inQueue[idx] === 0) {
      this.inQueue[idx] = 1;
      this.queue.push(idx);
    }
  }
}

function resolveUniquePremises(
  indexById: ReadonlyMap<string, number>,
  edge: BottleneckHyperedge
): readonly number[] | undefined {
  const raw = edge.kind === "and" || edge.kind === "or" ? edge.from : [edge.from];
  const premises: number[] = [];
  const seen = new Set<number>();
  for (const id of raw) {
    const idx = indexById.get(id);
    if (idx === undefined) return undefined;
    if (!seen.has(idx)) {
      seen.add(idx);
      premises.push(idx);
    }
  }
  return premises;
}
