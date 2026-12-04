import type { QaChatFn } from "./qa-chat.js";
import type { optionalQaStep, QaHostTaskState } from "./qa-host-task-state.js";
import { runGroundedMemoryNavigation, type QaMemoryNavigationResult } from "./qa-memory-nav-bridge.js";
import { mergeIntervals, physicalIntervals, physicalKey, QaOpenStateTracker, type QaAdjacentDirection, type QaPointerAddress } from "./qa-open-state.js";
import {
  asPublicRecord, buildQaSourceRecallArgs, collectOpenedQaPassages, collectPublicQaEvidence,
  novelQaPassages, qaPassageText, type QaDeliveredCandidate
} from "./qa-public-recall.js";
import type { QaCandidateObligation } from "./qa-witness-curator.js";

export interface QaNavigationInput {
  readonly question: string;
  readonly questionDate: string;
  readonly isoClock?: string;
  readonly memoryProbeAvailable?: boolean;
  readonly selectorChat: QaChatFn;
  readonly curatorChat?: QaChatFn;
  readonly finalCuratorChat?: QaChatFn;
  readonly budgetGuard?: typeof optionalQaStep;
  readonly trackMcp?: QaHostTaskState["call"];
  readonly runRecall: (args: Record<string, unknown>) => Promise<unknown>;
  readonly runOpenPointer: (args: Record<string, unknown>) => Promise<unknown>;
}

type OpenedPassages = ReturnType<typeof collectOpenedQaPassages>;
type QaDirectionalOpen = Readonly<{ adjacentBefore: number; adjacentAfter: number; direction?: QaAdjacentDirection }>;
type QaByteBudgetOpen = Readonly<{ adjacentWindow: "byte_budget"; byteBudget: number }>;
export interface QaNavigationAction {
  readonly step: 0 | 1 | 2;
  readonly kind: "primary_recall" | "selector" | "open_directory" | "complete_primary" | "followup_recall" |
    "curator" | "expand_adjacent" | "bridge_query" | "memory_nav_probe" | "final_curator";
  readonly status: "ok" | "empty" | "error";
  readonly novelCount: number;
  readonly detail?: Readonly<{
    deliveryId?: string;
    label?: string;
    adjacentTurns?: 0 | 2;
    adjacentBefore?: number;
    adjacentAfter?: number;
    adjacentWindow?: QaByteBudgetOpen["adjacentWindow"];
    byteBudget?: number;
    direction?: QaAdjacentDirection;
    query?: string;
    code?: string | number;
    message?: string;
    memoryHits?: number;
    boundStatements?: number;
    groundedCount?: number;
    corroboratedCount?: number;
    fullBoundCoverageCount?: number;
    partialBoundCoverageCount?: number;
    capsuleOpens?: number;
    sourceOpens?: number;
    openPointerFailures?: number;
    failures?: number;
    errors?: readonly string[];
  }>;
}

type SemanticDistinction = Readonly<{ change: "proposed" | "resolved"; obligation: QaCandidateObligation }>;
export interface QaNavigationDelta {
  readonly step: number;
  readonly actionKind: QaNavigationAction["kind"] | "task_evidence";
  readonly newBytes: number;
  readonly newPassages: number;
  readonly proposalsSubmitted: number;
  readonly admittedCount: number | null;
  readonly rejectedCount: number | null;
  readonly semanticDistinctions: readonly SemanticDistinction[];
  readonly unresolvedObligations: readonly QaCandidateObligation[];
}

function addedBytes(known: readonly QaDeliveredCandidate[], novel: readonly QaDeliveredCandidate[]): number {
  const coverage = new Map<string, ReturnType<typeof physicalIntervals>>();
  let total = 0;
  for (const [passages, count] of [[known, false], [novel, true]] as const) {
    for (const passage of passages) {
      const key = physicalKey(passage);
      const intervals = physicalIntervals(passage);
      if (key === undefined || !intervals.length) {
        if (count) total += Buffer.byteLength(qaPassageText(passage), "utf8");
        continue;
      }
      const before = coverage.get(key) ?? [];
      const after = mergeIntervals([...before, ...intervals]);
      const size = (intervals: ReturnType<typeof physicalIntervals>) => intervals.reduce((sum, [start, end]) => sum + end - start, 0);
      if (count) total += size(after) - size(before);
      coverage.set(key, after);
    }
  }
  return total;
}

export function navigationDelta(
  step: number, actionKind: QaNavigationDelta["actionKind"], known: readonly QaDeliveredCandidate[],
  received: readonly QaDeliveredCandidate[], unresolvedObligations: readonly QaCandidateObligation[],
  semanticDistinctions: readonly SemanticDistinction[] = []
): QaNavigationDelta {
  const novel = novelQaPassages(known, received);
  return { step, actionKind, newBytes: addedBytes(known, novel), newPassages: novel.length,
    proposalsSubmitted: 0, admittedCount: 0, rejectedCount: 0, semanticDistinctions, unresolvedObligations };
}

export function orderedOpen(open: OpenedPassages, focal = open.passage): QaDeliveredCandidate[] {
  return [
    ...open.adjacent.filter(({ offset }) => offset < 0).map((row) => row.passage),
    ...(focal === undefined ? [] : [focal]),
    ...open.adjacent.filter(({ offset }) => offset > 0).map((row) => row.passage)
  ];
}

export function createObserver(input: QaNavigationInput) {
  const timings = {
    primary_recall_ms: 0, selector_ms: 0, pointer_ms: 0, followup_recall_ms: 0,
    curator_ms: 0, step2_recall_ms: 0, step2_memory_nav_ms: 0
  };
  const actions: QaNavigationAction[] = [];
  const stepDeltas: QaNavigationDelta[] = [];
  const observedPassages: QaDeliveredCandidate[] = [];
  const openState = new QaOpenStateTracker();
  let memoryNav: QaMemoryNavigationResult | undefined;
  let obligations: readonly QaCandidateObligation[] = [];

  const record = (
    action: Omit<QaNavigationAction, "novelCount">,
    known: readonly QaDeliveredCandidate[] = [], received: readonly QaDeliveredCandidate[] = [],
    update?: Readonly<{ unresolved: readonly QaCandidateObligation[]; distinctions: readonly SemanticDistinction[] }>
  ) => {
    obligations = update?.unresolved ?? obligations;
    const delta = navigationDelta(action.step, action.kind, known, received, obligations, update?.distinctions);
    observedPassages.push(...received);
    actions.push({ ...action, novelCount: delta.newPassages });
    stepDeltas.push(delta);
  };

  const timed = async <T>(phase: keyof typeof timings, run: () => Promise<T>): Promise<T> => {
    const start = performance.now();
    try { return await run(); }
    finally { timings[phase] += performance.now() - start; }
  };

  const observe = async <T>(
    step: 1 | 2, kind: QaNavigationAction["kind"], detail: NonNullable<QaNavigationAction["detail"]>,
    known: readonly QaDeliveredCandidate[], acquire: () => Promise<T>, evidence: (result: T) => QaDeliveredCandidate[]
  ): Promise<T | undefined> => {
    try {
      const result = await acquire();
      const passages = evidence(result);
      record({ step, kind, detail, status: passages.length > 0 ? "ok" : "empty" }, known, passages);
      return result;
    } catch (error) {
      const { code, message } = asPublicRecord(error) ?? {};
      record({ step, kind, status: "error", detail: {
        ...detail, message: typeof message === "string" ? message : String(error),
        ...(typeof code === "string" || typeof code === "number" ? { code } : {})
      } });
      return undefined;
    }
  };

  const open = async (
    address: QaPointerAddress & Partial<QaDeliveredCandidate>, adjacent: 0 | 2 | QaDirectionalOpen | QaByteBudgetOpen,
    kind: "open_directory" | "complete_primary" | "expand_adjacent",
    known: readonly QaDeliveredCandidate[]
  ) => {
    const { deliveryId, label } = address;
    const read = (detail: NonNullable<QaNavigationAction["detail"]>, args: Record<string, unknown>,
      coverage: Parameters<QaOpenStateTracker["attempt"]>[1]) =>
      observe(kind === "expand_adjacent" ? 2 : 1, kind, { deliveryId, label, ...detail }, known, async () => {
        const finish = openState.attempt(address, coverage);
        let result: OpenedPassages | undefined;
        try {
          const call = input.trackMcp?.(kind, input.runOpenPointer) ?? input.runOpenPointer;
          const response = await timed("pointer_ms", () => call({
            delivery_id: deliveryId, label, response_view: "full", ...args, include_issued_spans: true
          }));
          result = collectOpenedQaPassages(response, deliveryId, label);
          return result;
        } finally {
          finish(result);
        }
      }, orderedOpen);
    if (typeof adjacent !== "number" && "adjacentWindow" in adjacent) {
      if (openState.status(address, "before") !== undefined || openState.status(address, "after") !== undefined) return undefined;
      return read(adjacent, { adjacent_window: adjacent.adjacentWindow, byte_budget: adjacent.byteBudget }, adjacent.adjacentWindow);
    }
    const before = typeof adjacent === "number" ? adjacent : adjacent.adjacentBefore;
    const after = typeof adjacent === "number" ? adjacent : adjacent.adjacentAfter;
    const adjacentBefore = before > 0 && openState.canOpen(address, "before", before) ? before : 0;
    const adjacentAfter = after > 0 && openState.canOpen(address, "after", after) ? after : 0;
    const withAdjacent = adjacentBefore > 0 || adjacentAfter > 0;
    if (adjacent === 0 ? !openState.canOpen(address, "body") : !withAdjacent) return undefined;
    const symmetric = typeof adjacent === "number" && adjacentBefore === adjacentAfter;
    const detail = symmetric ? { adjacentTurns: adjacent } : {
      adjacentBefore, adjacentAfter,
      ...(typeof adjacent === "number" ? {} : { direction: adjacent.direction })
    };
    const adjacencyArgs = symmetric ? { adjacent_turns: adjacent } : { adjacent_before: adjacentBefore, adjacent_after: adjacentAfter };
    return read(detail, { ...adjacencyArgs, byte_budget: withAdjacent ? 4_096 : 8_192 }, {
      body: Number(openState.canOpen(address, "body")), before: adjacentBefore, after: adjacentAfter
    });
  };

  const recall = async (step: 1 | 2, query: string, known: readonly QaDeliveredCandidate[]) =>
    observe(step, step === 1 ? "followup_recall" : "bridge_query", { query }, known, async () => {
      const phase = step === 1 ? "followup_recall" : "bridge_query";
      const call = input.trackMcp?.(phase, input.runRecall) ?? input.runRecall;
      const response = await timed(step === 1 ? "followup_recall_ms" : "step2_recall_ms", () =>
        call(buildQaSourceRecallArgs(query, 16, input.isoClock)));
      return collectPublicQaEvidence(response).passages;
    }, (passages) => passages);

  const probeMemory = async (query: string, knownCovered: readonly QaDeliveredCandidate[]) => {
    const phase = "memory_nav_probe";
    memoryNav = await timed("step2_memory_nav_ms", () => runGroundedMemoryNavigation({
      ...input, query, knownCovered,
      runRecall: input.trackMcp?.(phase, input.runRecall) ?? input.runRecall,
      runOpenPointer: input.trackMcp?.(phase, input.runOpenPointer) ?? input.runOpenPointer
    }));
    const { passages, corroborated, errors, ...counts } = memoryNav;
    record({
      step: 2, kind: "memory_nav_probe",
      status: counts.groundedCount + counts.corroboratedCount > 0 ? "ok" : counts.failures > 0 ? "error" : "empty",
      detail: { query, ...counts, ...(errors.length > 0 ? { errors } : {}) }
    }, knownCovered, passages);
    return { passages, corroborated };
  };

  return { actions, timings, timed, record, stepDeltas, observedPassages, openState, open, recall, probeMemory,
    get memoryProbeAvailable() { return input.memoryProbeAvailable !== false && memoryNav === undefined; },
    get memoryNav() { return memoryNav; } };
}

export type Observer = ReturnType<typeof createObserver>;
