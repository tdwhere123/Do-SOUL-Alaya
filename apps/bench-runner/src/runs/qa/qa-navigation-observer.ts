import type { QaChatFn } from "./qa-chat.js";
import type { QaHostTaskState } from "./qa-host-task-state.js";
import { mergeIntervals, physicalIntervals, physicalKey, QaOpenStateTracker, type QaPointerAddress } from "./qa-open-state.js";
import {
  asPublicRecord, buildQaSourceRecallArgs, collectOpenedQaPassages, collectPublicQaEvidence,
  novelQaPassages, qaPassageText, type QaDeliveredCandidate
} from "./qa-public-recall.js";

export interface QaNavigationInput {
  readonly workspaceId?: string;
  readonly question: string;
  readonly questionDate: string;
  readonly isoClock?: string;
  readonly selectorChat: QaChatFn;
  readonly trackMcp?: QaHostTaskState["call"];
  readonly runRecall: (args: Record<string, unknown>) => Promise<unknown>;
  readonly runOpenPointer: (args: Record<string, unknown>) => Promise<unknown>;
}

type OpenedPassages = ReturnType<typeof collectOpenedQaPassages>;
export interface QaNavigationAction {
  readonly step: 0 | 1;
  readonly kind: "primary_recall" | "selector" | "open_directory" | "complete_primary" | "followup_recall";
  readonly status: "ok" | "empty" | "error";
  readonly novelCount: number;
  readonly detail?: Readonly<{
    deliveryId?: string;
    label?: string;
    adjacentTurns?: 0 | 2;
    adjacentBefore?: number;
    adjacentAfter?: number;
    query?: string;
    code?: string | number;
    message?: string;
  }>;
}

export interface QaNavigationDelta {
  readonly step: number;
  readonly actionKind: QaNavigationAction["kind"] | "task_evidence";
  readonly newBytes: number;
  readonly newPassages: number;
  readonly proposalsSubmitted: number;
  readonly admittedCount: number | null;
  readonly rejectedCount: number | null;
  readonly semanticDistinctions: readonly [];
  readonly unresolvedObligations: readonly [];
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
  received: readonly QaDeliveredCandidate[]
): QaNavigationDelta {
  const novel = novelQaPassages(known, received);
  return { step, actionKind, newBytes: addedBytes(known, novel), newPassages: novel.length,
    proposalsSubmitted: 0, admittedCount: 0, rejectedCount: 0, semanticDistinctions: [], unresolvedObligations: [] };
}

export function orderedOpen(open: OpenedPassages, focal = open.passage): QaDeliveredCandidate[] {
  return [
    ...open.adjacent.filter(({ offset }) => offset < 0).map((row) => row.passage),
    ...(focal === undefined ? [] : [focal]),
    ...open.adjacent.filter(({ offset }) => offset > 0).map((row) => row.passage)
  ];
}

export function createObserver(input: QaNavigationInput) {
  const timings = { primary_recall_ms: 0, selector_ms: 0, pointer_ms: 0, followup_recall_ms: 0 };
  const actions: QaNavigationAction[] = [];
  const stepDeltas: QaNavigationDelta[] = [];
  const observedPassages: QaDeliveredCandidate[] = [];
  const openState = new QaOpenStateTracker();

  const record = (
    action: Omit<QaNavigationAction, "novelCount">,
    known: readonly QaDeliveredCandidate[] = [], received: readonly QaDeliveredCandidate[] = []
  ) => {
    const delta = navigationDelta(action.step, action.kind, known, received);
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
    step: 1, kind: QaNavigationAction["kind"], detail: NonNullable<QaNavigationAction["detail"]>,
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
    address: QaPointerAddress & Partial<QaDeliveredCandidate>, adjacent: 0 | 2,
    kind: "open_directory" | "complete_primary",
    known: readonly QaDeliveredCandidate[]
  ) => {
    const { deliveryId, label } = address;
    const read = (detail: NonNullable<QaNavigationAction["detail"]>, args: Record<string, unknown>,
      coverage: Parameters<QaOpenStateTracker["attempt"]>[1]) =>
      observe(1, kind, { deliveryId, label, ...detail }, known, async () => {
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
    const adjacentBefore = adjacent > 0 && openState.canOpen(address, "before", adjacent) ? adjacent : 0;
    const adjacentAfter = adjacent > 0 && openState.canOpen(address, "after", adjacent) ? adjacent : 0;
    const withAdjacent = adjacentBefore > 0 || adjacentAfter > 0;
    if (adjacent === 0 ? !openState.canOpen(address, "body") : !withAdjacent) return undefined;
    const symmetric = adjacentBefore === adjacentAfter;
    const detail = symmetric ? { adjacentTurns: adjacent } : { adjacentBefore, adjacentAfter };
    const adjacencyArgs = symmetric ? { adjacent_turns: adjacent } : { adjacent_before: adjacentBefore, adjacent_after: adjacentAfter };
    return read(detail, { ...adjacencyArgs, byte_budget: withAdjacent ? 4_096 : 8_192 }, {
      body: Number(openState.canOpen(address, "body")), before: adjacentBefore, after: adjacentAfter
    });
  };

  const recall = async (query: string, known: readonly QaDeliveredCandidate[]) =>
    observe(1, "followup_recall", { query }, known, async () => {
      const call = input.trackMcp?.("followup_recall", input.runRecall) ?? input.runRecall;
      const response = await timed("followup_recall_ms", () =>
        call(buildQaSourceRecallArgs(query, 16, input.isoClock)));
      return collectPublicQaEvidence(response).passages;
    }, (passages) => passages);

  return { actions, timings, timed, record, stepDeltas, observedPassages, openState, open, recall };
}

export type Observer = ReturnType<typeof createObserver>;
