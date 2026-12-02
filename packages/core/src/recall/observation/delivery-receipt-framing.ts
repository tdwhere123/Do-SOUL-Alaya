import {
  SourceSemanticResourceLedger,
  TaskDeliveryReceiptSchema,
  canonicalJsonChunks,
  renderPassageRecallText,
  type SoulRecallPassageResponse,
  type TaskDeliveryReceipt
} from "@do-soul/alaya-protocol";
import { fieldContractSha256Chunks } from "../../shared/field-hash.js";
import { RecallEnvelopeFraming } from "../runtime/recall-envelope-framing.js";

type ReceiptBody = Omit<TaskDeliveryReceipt, "receipt_digest">;
const ATTACHED_RECEIPT_KEY = '"task_delivery_receipt":';
const FRAMED_RECEIPT_BYTES = new WeakMap<TaskDeliveryReceipt, Readonly<{ size: number; maxString: number }>>();

/** Size the envelope once. Only decimal counters and the fit bit can change after sizing. */
export function reconcileAttachedReceiptWireBudget(
  payload: Record<string, unknown>, baseReceipt: TaskDeliveryReceipt, maxEncodedBytes: number,
  meter = new SourceSemanticResourceLedger({ work_units: 65_536, memory_bytes: 16_777_216 })
): TaskDeliveryReceipt {
  const startedWork = meter.spentWork;
  const startedBytes = meter.spentBytes;
  const framing = new RecallEnvelopeFraming(meter);
  const { task_delivery_receipt: _old, ...bare } = payload;
  const payloadBytes = framing.measure(bare);
  const attachmentBytes = payloadBytes + ATTACHED_RECEIPT_KEY.length + Number(payloadBytes > 2);
  let receipt = baseReceipt;
  let receiptBytes = framing.measure(receipt) - payloadBytes;
  while (attachmentBytes + receiptBytes > maxEncodedBytes && receipt.next_actions?.length) {
    const { next_actions, ...withoutActions } = receipt;
    const kept = next_actions.slice(0, -1);
    receipt = kept.length === 0 ? withoutActions : { ...withoutActions, next_actions: kept };
    const before = framing.measuredBytes;
    receiptBytes = framing.measure(receipt) - before;
  }
  let textFits = true;
  if (baseReceipt.within_wire_budget && attachmentBytes + receiptBytes <= maxEncodedBytes && bare.response_view === "passage") {
    const envelope = { ...bare, task_delivery_receipt: receipt } as SoulRecallPassageResponse;
    textFits = framing.withMaterialization(attachmentBytes + receiptBytes, "receipt passage text rendering",
      () => Buffer.byteLength(renderPassageRecallText(envelope), "utf8") <= maxEncodedBytes);
  }
  const maxString = framing.maxStringBytes;
  const framed = framing.withMaterialization(receiptBytes + 48, "receipt digest and validation", () =>
    updateMeasuredReceipt(receipt, attachmentBytes + receiptBytes, baseReceipt.within_wire_budget && textFits, maxEncodedBytes,
      baseReceipt.resource_vector.work_units_spent + meter.spentWork - startedWork,
      baseReceipt.resource_vector.memory_bytes_spent + meter.spentBytes - startedBytes), maxString * 2 + 128);
  FRAMED_RECEIPT_BYTES.set(framed, { size: framed.resource_vector.wire_bytes - attachmentBytes, maxString });
  return framed;
}

export function framedReceiptRepriceWork(receipt: TaskDeliveryReceipt): number {
  return RecallEnvelopeFraming.workForBytes((FRAMED_RECEIPT_BYTES.get(receipt)?.size ?? receipt.resource_vector.wire_bytes) + 48);
}

/** Carry an exact previously framed page across an aborted trial and report all consumed work. */
export function repriceFramedReceipt(receipt: TaskDeliveryReceipt, spentWork: number, meter: SourceSemanticResourceLedger): TaskDeliveryReceipt {
  if (receipt.resource_vector.work_units_spent === spentWork) return receipt;
  const prior = FRAMED_RECEIPT_BYTES.get(receipt);
  const receiptBytes = prior?.size ?? receipt.resource_vector.wire_bytes;
  const maxString = prior?.maxString ?? receiptBytes;
  const startedWork = meter.spentWork;
  const framed = new RecallEnvelopeFraming(meter).withMaterialization(receiptBytes + 48, "receipt checkpoint digest and validation", () =>
    updateMeasuredReceipt(receipt, receipt.resource_vector.wire_bytes, receipt.within_wire_budget,
      receipt.resource_vector.max_encoded_bytes, spentWork + meter.spentWork - startedWork, receipt.resource_vector.memory_bytes_spent), maxString * 2 + 128);
  FRAMED_RECEIPT_BYTES.set(framed, { size: receiptBytes + framed.resource_vector.wire_bytes - receipt.resource_vector.wire_bytes, maxString });
  return framed;
}

function updateMeasuredReceipt(
  receipt: TaskDeliveryReceipt, measuredBytes: number, contentFits: boolean, maxEncodedBytes: number,
  spentWork: number, spentBytes: number
): TaskDeliveryReceipt {
  const { receipt_digest: _digest, within_wire_budget: oldFit, resource_vector: old, ...body } = receipt;
  const fixedBytes = measuredBytes - String(old.wire_bytes).length - String(oldFit).length
    - String(old.work_units_spent).length - String(old.memory_bytes_spent).length
    + String(spentWork).length + String(spentBytes).length;
  // First solve with 'true'. If that cannot fit, 'false' adds one byte and cannot make it fit.
  const fittingBytes = settleWireBytes(fixedBytes + 4);
  const fits = contentFits && fittingBytes <= maxEncodedBytes;
  return sealDeliveryReceipt({
    ...body, within_wire_budget: fits,
    resource_vector: { ...old, wire_bytes: fits ? fittingBytes : settleWireBytes(fixedBytes + 5), work_units_spent: spentWork, memory_bytes_spent: spentBytes }
  });
}

function settleWireBytes(fixedBytes: number): number {
  let bytes = fixedBytes + 1;
  while (bytes !== fixedBytes + String(bytes).length) bytes = fixedBytes + String(bytes).length;
  return bytes;
}

export function sealDeliveryReceipt(body: ReceiptBody): TaskDeliveryReceipt {
  return TaskDeliveryReceiptSchema.parse({ ...body, receipt_digest: fieldContractSha256Chunks(canonicalJsonChunks(body)) });
}
