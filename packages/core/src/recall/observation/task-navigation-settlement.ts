import {
  type GapLegalAction, type TaskObservationSession
} from "@do-soul/alaya-protocol";
import type { VerifiedDecodedDelivery } from "./delivery-receipt-verifier.js";
import type { MergedVersionedIntervalMap } from "./physical-interval-coverage.js";
import {
  computeActionKey, directoryActionKey, directoryOpeningActionKey, mergeExposureRanges, resolveDirectorySlotIdentity, type DirectoryClueLike
} from "./task-gap-routing.js";
import { settleTaskObservationDelivery } from "./task-observation-session.js";

/** Keys stay scoped to an exact slot unless the decoded delivery has a host-bound physical opening. */
export function navigationActionIdentity(
  directoryEntries: readonly DirectoryClueLike[], exposureWorkspaces: readonly string[]
): (action: GapLegalAction) => string {
  const directoryOpenings = new Map<string, string>();
  for (const entry of directoryEntries) {
    const slot = resolveDirectorySlotIdentity(entry, exposureWorkspaces);
    const opening = directoryOpeningActionKey(entry);
    if (!("reason" in slot) && opening !== undefined) {
      directoryOpenings.set(directoryActionKey({ kind: "delivery_slot", ...slot, label: entry.label }), opening);
    }
  }
  return (action) => {
    const key = computeActionKey(action);
    return directoryOpenings.get(key) ?? key;
  };
}

export function navigationSettlement(
  session: TaskObservationSession,
  identity: (action: GapLegalAction) => string
): (action: GapLegalAction) => boolean {
  const stopped = new Set([...session.settled_action_keys, ...session.failed_action_keys, ...(session.attempted_action_keys ?? [])]);
  return (action) => stopped.has(computeActionKey(action)) || stopped.has(identity(action));
}

type DeliveryProgress = Readonly<{
  intervals: MergedVersionedIntervalMap;
  observations: ReadonlySet<string>;
}>;

export function decodedDeliveryProgress(delivery: VerifiedDecodedDelivery): DeliveryProgress | undefined {
  if (!delivery.receipt.within_wire_budget || delivery.verified_intervals === undefined) return undefined;
  return {
    intervals: delivery.verified_intervals,
    observations: new Set(delivery.receipt.recoverable_observation_ids)
  };
}

export type ObservationDeliveryAttempt = Readonly<{
  action_key: string;
  outcome: "observed" | "resource_limited";
  progress: DeliveryProgress | undefined;
}>;

/** Credit each surviving byte or observation at its first verified appearance. */
export function settleFinalObservationDelivery(
  session: TaskObservationSession,
  initial: DeliveryProgress | undefined,
  attempts: readonly ObservationDeliveryAttempt[],
  delivered: DeliveryProgress | undefined
): TaskObservationSession {
  if (initial === undefined || delivered === undefined) return session;
  const seenIntervals = new Map(initial.intervals);
  const seenObservations = new Set(initial.observations);
  for (const attempt of attempts) {
    if (attempt.progress === undefined) continue;
    let coveredBytes = 0, admittedCount = 0;
    for (const [pin, ranges] of attempt.progress.intervals) {
      const finalRanges = delivered.intervals.get(pin);
      if (finalRanges === undefined) continue;
      const prior = seenIntervals.get(pin) ?? [];
      for (const range of ranges) {
        for (const final of finalRanges) {
          const start = Math.max(range.start_byte, final.start_byte), end = Math.min(range.end_byte, final.end_byte);
          if (start >= end) continue;
          const priorBytes = prior.reduce((sum, r) => sum + Math.max(0, Math.min(end, r.end_byte) - Math.max(start, r.start_byte)), 0);
          coveredBytes += end - start - priorBytes;
        }
      }
      seenIntervals.set(pin, mergeExposureRanges([...prior, ...ranges]));
    }
    for (const id of attempt.progress.observations) {
      if (delivered.observations.has(id) && !seenObservations.has(id)) admittedCount += 1;
      seenObservations.add(id);
    }
    session = settleTaskObservationDelivery(session, attempt.action_key, coveredBytes, admittedCount, attempt.outcome);
  }
  return session;
}
