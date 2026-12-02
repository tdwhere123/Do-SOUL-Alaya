import {
  SourceSemanticResourceExhausted, type GapLegalAction, type SourceSemanticResourceLedger, type TaskObservationSession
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
type ByteRange = NonNullable<ReturnType<MergedVersionedIntervalMap["get"]>>[number];
export type NavigationGainProof = readonly Readonly<{
  action_key: string;
  intervals: readonly Readonly<{ pin_key: string; ranges: readonly ByteRange[] }>[];
  observation_ids: readonly string[];
}>[];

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
  delivered: DeliveryProgress | undefined,
  meter: SourceSemanticResourceLedger
): Readonly<{ session: TaskObservationSession; proof: NavigationGainProof }> {
  if (initial === undefined || delivered === undefined || attempts.length === 0) return { session, proof: [] };
  const proof: NavigationGainProof[number][] = [];
  try {
    meter.charge(1 + initial.intervals.size + initial.observations.size, 32 * (initial.intervals.size + initial.observations.size), "initial navigation coverage");
    const seenIntervals = new Map(initial.intervals);
    const seenObservations = new Set(initial.observations);
    for (const attempt of attempts) {
      meter.charge(1, 0, "navigation attempt settlement");
      if (attempt.progress === undefined) continue;
      const intervals: NavigationGainProof[number]["intervals"][number][] = [], observation_ids: string[] = [];
      let coveredBytes = 0;
      for (const [pin, ranges] of attempt.progress.intervals) {
        meter.charge(1, 0, "navigation gain pin");
        const finalRanges = delivered.intervals.get(pin);
        if (finalRanges === undefined) continue;
        const prior = seenIntervals.get(pin) ?? [];
        meter.charge(ranges.length + finalRanges.length + prior.length, 16 * (prior.length + ranges.length), "navigation gain interval scan");
        const newRanges: ByteRange[] = [];
        visitNewlyDeliveredRanges(ranges, finalRanges, prior, (start_byte, end_byte) => {
          meter.charge(1, 24, "navigation gain interval");
          newRanges.push({ start_byte, end_byte });
          coveredBytes += end_byte - start_byte;
        });
        if (newRanges.length > 0) {
          meter.charge(0, 32, "navigation gain pin proof");
          intervals.push({ pin_key: pin, ranges: newRanges });
        }
        seenIntervals.set(pin, mergeExposureRanges([...prior, ...ranges]));
      }
      for (const id of attempt.progress.observations) {
        const known = seenObservations.has(id);
        meter.charge(1, known ? 0 : 24, "navigation gain observation");
        if (delivered.observations.has(id) && !known) observation_ids.push(id);
        seenObservations.add(id);
      }
      if (coveredBytes > 0 || observation_ids.length > 0) {
        meter.charge(0, 64, "navigation gain proof");
        proof.push({ action_key: attempt.action_key, intervals, observation_ids });
      }
      session = settleTaskObservationDelivery(session, attempt.action_key, coveredBytes, observation_ids.length, attempt.outcome);
    }
  } catch (error) {
    if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
  }
  return { session, proof };
}

/** Recheck only previously credited evidence, retaining native attempts and terminal empty probes. */
export function revalidateObservationDelivery(
  session: TaskObservationSession | undefined,
  proof: NavigationGainProof | undefined,
  intervals?: MergedVersionedIntervalMap,
  observations?: ReadonlySet<string>,
  meter?: SourceSemanticResourceLedger
): TaskObservationSession | undefined {
  if (session === undefined || !session.delivered_action_gains?.length) return session;
  const previousGains = new Set(session.delivered_action_gains.map((gain) => gain.action_key));
  const completed = new Set(session.settled_action_keys);
  let updated: TaskObservationSession = { ...session,
    settled_action_keys: session.settled_action_keys.filter((key) => !previousGains.has(key)), delivered_action_gains: [] };
  if (proof === undefined || intervals === undefined || observations === undefined) return updated;

  for (const gain of proof) {
    if (!previousGains.has(gain.action_key)) continue;
    meter?.charge(1 + gain.observation_ids.length, 0, "navigation gain verification");
    let admittedCount = 0;
    for (const id of gain.observation_ids) if (observations.has(id)) admittedCount += 1;
    let coveredBytes = 0;
    for (const pin of gain.intervals) {
      const finalRanges = intervals.get(pin.pin_key);
      meter?.charge(1 + pin.ranges.length + (finalRanges?.length ?? 0), 0, "navigation gain interval verification");
      if (finalRanges === undefined) continue;
      visitNewlyDeliveredRanges(pin.ranges, finalRanges, [], (start, end) => { coveredBytes += end - start; });
    }
    updated = settleTaskObservationDelivery(updated, gain.action_key, coveredBytes, admittedCount,
      completed.has(gain.action_key) ? "observed" : "resource_limited");
  }
  const surviving = new Set(updated.settled_action_keys);
  return { ...updated, settled_action_keys: session.settled_action_keys.filter((key) => surviving.has(key)) };
}

/** Intersect the attempted and delivered runs, subtracting prior coverage in the same byte order. */
function visitNewlyDeliveredRanges(
  candidate: readonly ByteRange[], delivered: readonly ByteRange[], prior: readonly ByteRange[], visit: (start: number, end: number) => void
): void {
  let c = 0, d = 0, p = 0;
  while (c < candidate.length && d < delivered.length) {
    const trial = candidate[c]!, final = delivered[d]!;
    let start = Math.max(trial.start_byte, final.start_byte);
    const end = Math.min(trial.end_byte, final.end_byte);
    if (start < end) {
      while (p < prior.length && prior[p]!.end_byte <= start) p += 1;
      while (p < prior.length && prior[p]!.start_byte < end) {
        const seen = prior[p]!;
        if (start < seen.start_byte) visit(start, seen.start_byte);
        start = Math.max(start, seen.end_byte);
        if (seen.end_byte > end) break;
        p += 1;
      }
      if (start < end) visit(start, end);
    }
    if (trial.end_byte <= final.end_byte) c += 1;
    if (final.end_byte <= trial.end_byte) d += 1;
  }
}
