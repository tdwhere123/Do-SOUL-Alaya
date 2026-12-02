import type { SourceSemanticResourceLedger } from "@do-soul/alaya-protocol";
import type { ConditionalFieldExecutionReceipt } from "./conditional-field-execution-receipt.js";
import { RecallEnvelopeFraming, withRecallScratch } from "./recall-envelope-framing.js";

type DeliveryData = Readonly<{
  task_delivery_receipt?: object;
  verified_session?: ConditionalFieldExecutionReceipt["verified_session"];
}>;

/** The receipt and session travel together. Price their data frames once per
 * reachable object, including shared children when verification reuses a session.
 * The old delivery remains live until the caller replaces its reference. */
export function admitTaskDeliveryRetention(
  meter: SourceSemanticResourceLedger, next: DeliveryData, owned?: DeliveryData
): Readonly<{ allocated: number; retained: number; shared: number }> {
  const retention = withRecallScratch(meter, () => {
    const ownedFrames = new Map<object, number>();
    const seen = new Map<object, number>();
    let scanWeight = 0;
    const debitScan = (weight: number, bytes = 0) => {
      const work = RecallEnvelopeFraming.workForBytes(scanWeight + weight) - RecallEnvelopeFraming.workForBytes(scanWeight);
      meter.charge(work, bytes, "recall delivery retention sizing");
      scanWeight += weight;
    };
    const visit = (value: unknown, frames: Map<object, number>, borrowed?: ReadonlyMap<object, number>): void => {
      if (value === null || typeof value !== "object" || frames.has(value)) return;
      const frame = borrowed?.get(value);
      debitScan(24, 32);
      frames.set(value, 0);
      let bytes = 24;
      for (const key in value) {
        if (!Object.hasOwn(value, key)) continue;
        debitScan(8);
        bytes += 8;
        const child = (value as Record<string, unknown>)[key];
        if (typeof child === "string") bytes += child.length * 2;
        else visit(child, frames, borrowed);
      }
      frames.set(value, frame ?? bytes);
    };
    visit(owned?.task_delivery_receipt, ownedFrames);
    visit(owned?.verified_session, ownedFrames);
    visit(next.task_delivery_receipt, seen, ownedFrames);
    visit(next.verified_session, seen, ownedFrames);
    let retained = 0, allocated = 0;
    for (const [frame, bytes] of seen) {
      retained += bytes;
      if (!ownedFrames.has(frame)) allocated += bytes;
    }
    return { allocated, retained, shared: retained - allocated };
  });
  meter.charge(0, retention.allocated, "recall retained receipt and session");
  return retention;
}
