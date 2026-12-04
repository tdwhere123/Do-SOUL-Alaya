import { BoundedIdSchema, RecallLabelSchema } from "@do-soul/alaya-protocol";
import type { collectOpenedQaPassages, QaDeliveredCandidate } from "./qa-public-recall.js";

export interface QaPointerAddress {
  readonly deliveryId: string;
  readonly label: string;
}

export type QaAdjacentDirection = "before" | "after" | "both";
type OpenPart = "body" | Exclude<QaAdjacentDirection, "both">;
type OpenStatus = "attempted" | "failed" | "partial" | "complete";
type Interval = readonly [start: number, end: number];

interface PartState {
  status: OpenStatus;
  attempts: number;
  covered: number;
}

type Target = QaPointerAddress & Partial<QaDeliveredCandidate>;
type OpenResult = ReturnType<typeof collectOpenedQaPassages>;
type OpenRequest = Readonly<Partial<Record<OpenPart, number>>>;
type TargetState = Partial<Record<OpenPart, PartState>>;

export function qaPointerKey({ deliveryId, label }: QaPointerAddress): string {
  return JSON.stringify([deliveryId, label]);
}

export function qaPointerAddress({ deliveryId, label }: QaDeliveredCandidate): QaPointerAddress | undefined {
  const delivery = BoundedIdSchema.safeParse(deliveryId);
  const parsed = RecallLabelSchema.safeParse(label);
  return delivery.success && parsed.success ? { deliveryId: delivery.data, label: parsed.data } : undefined;
}

export function physicalKey({ rootId, sourceVersion, contentDigest }: Partial<QaDeliveredCandidate>) {
  return rootId !== undefined && sourceVersion !== undefined && contentDigest !== undefined
    ? JSON.stringify([rootId, sourceVersion, contentDigest]) : undefined;
}

export function physicalIntervals(passage: Partial<QaDeliveredCandidate>): Interval[] {
  const intervals = (passage.fragments?.length ? passage.fragments.map(({ startByte, endByte, text }) =>
    [startByte, endByte, text] as const) : passage.byteSpan === undefined ? [] : [[...passage.byteSpan, passage.content] as const]);
  if (intervals.some(([start, end, text]) => !Number.isSafeInteger(start) || start < 0 ||
      !Number.isSafeInteger(end) || end <= start || text === undefined || Buffer.byteLength(text, "utf8") !== end - start)) return [];
  return intervals.map(([start, end]) => [start, end]);
}

export function mergeIntervals(intervals: readonly Interval[]): Interval[] {
  const merged: Interval[] = [];
  for (const [start, end] of [...intervals].sort(([a], [b]) => a - b)) {
    const last = merged.at(-1);
    if (last !== undefined && start <= last[1]) merged[merged.length - 1] = [last[0], Math.max(end, last[1])];
    else merged.push([start, end]);
  }
  return merged;
}

export class QaOpenStateTracker {
  readonly #states = new Map<string, TargetState>();
  readonly #coverage = new Map<string, Interval[]>();
  readonly #versionsByAddress = new Map<string, string>();

  #state(target: Target) {
    const address = qaPointerKey(target);
    const key = JSON.stringify([address, physicalKey(target) ?? this.#versionsByAddress.get(address)]);
    if (!this.#states.has(key)) this.#states.set(key, {});
    return this.#states.get(key)!;
  }

  status(target: Target, part: OpenPart): OpenStatus | undefined {
    return this.#state(target)[part]?.status;
  }

  canOpen(target: Target, part: OpenPart, count = 1): boolean {
    const state = this.#state(target)[part];
    if (state?.status === "attempted" || (state?.attempts ?? 0) >= 2 || (state?.covered ?? 0) >= count) return false;
    if (part !== "body" || target.isTruncated === true) return true;
    const key = physicalKey(target);
    const intervals = physicalIntervals(target);
    return key === undefined || intervals.length === 0 || !intervals.every(([start, end]) =>
      this.#coverage.get(key)?.some(([from, to]) => from <= start && to >= end));
  }

  attempt(target: Target, open: OpenRequest | "byte_budget"): (result?: OpenResult) => void {
    const window = open === "byte_budget";
    const request = window ? { body: 1, before: 1, after: 1 } : open;
    const state = this.#state(target);
    this.#markAttempt(state, request);
    return (result) => {
      const version = result?.passage === undefined ? undefined : physicalKey(result.passage);
      if (version !== undefined) this.#versionsByAddress.set(qaPointerKey(target), version);
      for (const passage of result === undefined ? [] : [
        ...(result.passage === undefined ? [] : [result.passage]), ...result.adjacent.map((row) => row.passage)
      ]) {
        const key = physicalKey(passage);
        if (key === undefined) continue;
        this.#coverage.set(key, mergeIntervals([...(this.#coverage.get(key) ?? []), ...physicalIntervals(passage)]));
      }
      const requestedVersion = physicalKey(target);
      this.#finish(state, request, requestedVersion !== undefined && version !== undefined && requestedVersion !== version
        ? undefined : result, window);
      if (version !== undefined) {
        const current = this.#state({ ...target, ...result!.passage, deliveryId: target.deliveryId, label: target.label });
        if (current !== state) {
          this.#markAttempt(current, request);
          this.#finish(current, request, result, window);
        }
      }
    };
  }

  #markAttempt(state: TargetState, request: OpenRequest): void {
    for (const [part, count] of Object.entries(request) as [OpenPart, number][]) {
      if (count <= 0) continue;
      const prior = state[part];
      state[part] = { status: "attempted", attempts: (prior?.attempts ?? 0) + 1, covered: prior?.covered ?? 0 };
    }
  }

  #finish(state: TargetState, request: OpenRequest, result: OpenResult | undefined, window: boolean): void {
    const focal = result?.passage;
    const body = state.body;
    if (request.body || focal !== undefined) {
      const covered = focal !== undefined && focal.isTruncated !== true ? 1 : body?.covered ?? 0;
      state.body = {
        attempts: body?.attempts ?? Number(Boolean(request.body)), covered,
        status: covered > 0 ? "complete" : focal === undefined ? "failed" : "partial"
      };
    }
    for (const part of ["before", "after"] as const) {
      const count = request[part] ?? 0;
      if (count === 0) continue;
      const prior = state[part];
      const sign = part === "before" ? -1 : 1;
      let covered = prior?.covered ?? 0;
      while (result?.adjacent.some(({ offset, passage }) =>
        offset === sign * (covered + 1) && passage.isTruncated !== true)) covered++;
      const hasNeighbor = result?.adjacent.some(({ offset }) => offset * sign > 0);
      const hasWindow = window && focal !== undefined;
      state[part] = {
        attempts: prior?.attempts ?? 1, covered,
        status: covered >= count ? "complete" : hasNeighbor || hasWindow || covered > 0 ? "partial" : "failed"
      };
    }
  }
}
