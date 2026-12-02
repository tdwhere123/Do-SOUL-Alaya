import {
  SourceSemanticResourceExhausted,
  SourceSemanticResourceLedger,
  JSON_STRING_CHUNK_UNITS,
  TaskDeliveryReceiptSchema,
  canonicalJsonChunks,
  renderPassageRecallText,
  renderValidatedPassageRecallText,
  type SoulRecallPassageResponse,
  type TaskDeliveryReceipt
} from "@do-soul/alaya-protocol";
import { fieldContractSha256Chunks } from "../../shared/field-hash.js";
import { RecallEnvelopeFraming } from "../runtime/recall-envelope-framing.js";
import { hasSealedRecallPassage } from "../runtime/recall-projection-proof.js";

export type DeliveryReceiptBody = Omit<TaskDeliveryReceipt, "receipt_digest">;
const DIGEST_PLACEHOLDER = "0".repeat(64);
const ATTACHED_RECEIPT_KEY = '"task_delivery_receipt":';
type ReceiptFrame = Readonly<{ size: number; maxString: number; traversalWeight: number; attachmentBytes: number;
  copyBytes: number; deferredSeal?: boolean; textBytes?: number }>;
const RECEIPT_FRAMES = new WeakMap<TaskDeliveryReceipt, ReceiptFrame>();

/** Size the envelope once. Only decimal counters and the fit bit can change after sizing. */
export function reconcileAttachedReceiptWireBudget(
  payload: Record<string, unknown>, baseReceipt: TaskDeliveryReceipt, maxEncodedBytes: number,
  meter = new SourceSemanticResourceLedger({ work_units: 65_536, memory_bytes: 16_777_216 }),
  validate = true,
  sizingOnly = false
): TaskDeliveryReceipt {
  const startedWork = meter.spentWork;
  const startedBytes = meter.spentBytes;
  const framing = new RecallEnvelopeFraming(meter);
  const bare = payload.task_delivery_receipt === undefined ? payload : withoutAttachedReceipt(payload);
  const payloadBytes = framing.measure(bare, bare.response_view === "passage");
  const payloadCopy = framing.structuralCopyBytes;
  const payloadString = framing.maxRenderAtomBytes;
  const attachmentBytes = payloadBytes + ATTACHED_RECEIPT_KEY.length + Number(payloadBytes > 2);
  let receipt = baseReceipt;
  let priorWeight = framing.traversalWeight;
  let receiptBytes = framing.measure(receipt) - payloadBytes;
  while (attachmentBytes + receiptBytes > maxEncodedBytes && receipt.next_actions?.length) {
    const { next_actions, ...withoutActions } = receipt;
    const kept = next_actions.slice(0, -1);
    receipt = kept.length === 0 ? withoutActions : { ...withoutActions, next_actions: kept };
    const before = framing.measuredBytes;
    priorWeight = framing.traversalWeight;
    receiptBytes = framing.measure(receipt) - before;
  }
  const traversalWeight = framing.traversalWeight - priorWeight;
  let textBytes: number | undefined;
  if (baseReceipt.within_wire_budget && attachmentBytes + receiptBytes <= maxEncodedBytes && bare.response_view === "passage") {
    const envelope = { ...bare, task_delivery_receipt: receipt } as SoulRecallPassageResponse;
    // A sealed page already passed its schema. Its attached receipt is owned
    // here and contributes only bounded enum tokens and decimal counters.
    const sealed = hasSealedRecallPassage(bare);
    const renderScratch = (sealed ? 0 : payloadCopy + framing.structuralCopyBytes)
      + Math.max(payloadString * 4, JSON_STRING_CHUNK_UNITS * 32) + 512;
    const render = sealed ? renderValidatedPassageRecallText : renderPassageRecallText;
    textBytes = framing.withMaterialization(attachmentBytes + receiptBytes, "receipt passage text rendering", () => {
      let bytes = 0;
      render(envelope, { writeChunk: chunk => { bytes += Buffer.byteLength(chunk, "utf8"); } });
      return bytes;
    }, renderScratch);
  }
  const maxString = framing.maxStringBytes;
  const update = () => updateMeasuredReceipt(receipt, attachmentBytes + receiptBytes,
    baseReceipt.within_wire_budget && (textBytes ?? 0) <= maxEncodedBytes, maxEncodedBytes,
      baseReceipt.resource_vector.work_units_spent + meter.spentWork - startedWork,
      baseReceipt.resource_vector.memory_bytes_spent + meter.spentBytes - startedBytes, validate, sizingOnly);
  const framed = sizingOnly ? framing.withMaterialization(0, "trial receipt counters", update, 384)
    : framing.withMaterialization(receiptBytes + 48, "receipt digest and validation", update,
      validate ? Math.max(maxString * 2 + 128, framing.structuralCopyBytes) : maxString * 2 + 384);
  RECEIPT_FRAMES.set(framed, { size: framed.resource_vector.wire_bytes - attachmentBytes, maxString, traversalWeight,
    attachmentBytes, copyBytes: framing.structuralCopyBytes, deferredSeal: sizingOnly, textBytes });
  return framed;
}

function withoutAttachedReceipt(payload: Record<string, unknown>): Record<string, unknown> {
  const { task_delivery_receipt: _old, ...bare } = payload;
  return bare;
}

export function frameVerifiedReceipt(
  body: DeliveryReceiptBody, payload: Record<string, unknown> | undefined, meter: SourceSemanticResourceLedger,
  sizingOnly = false
): TaskDeliveryReceipt {
  const startedWork = meter.spentWork;
  const startedBytes = meter.spentBytes;
  try { return frameReceiptBody(body, payload, meter, sizingOnly); }
  catch (error) {
    if (!(error instanceof SourceSemanticResourceExhausted) || error.constraints?.memory === undefined ||
      body.scope_status !== "open" || body.recoverable_observation_ids.length !== 0 || body.recoverable_edge_ids.length !== 0 ||
      (body.guard_conditions?.length ?? 0) !== 0 || body.evidence_synthesis === undefined) throw error;
    const { evidence_synthesis: _emptySynthesis, operand_pins: _emptyOperands, edge_pins: _emptyEdges, guard_conditions: _emptyGuards, ...core } = body;
    return frameReceiptBody({ ...core, resource_vector: { ...core.resource_vector,
      work_units_spent: core.resource_vector.work_units_spent + meter.spentWork - startedWork,
      memory_bytes_spent: core.resource_vector.memory_bytes_spent + meter.spentBytes - startedBytes }
    }, payload, meter, sizingOnly);
  }
}

function frameReceiptBody(body: DeliveryReceiptBody, payload: Record<string, unknown> | undefined,
  meter: SourceSemanticResourceLedger, sizingOnly: boolean): TaskDeliveryReceipt {
  if (payload !== undefined) {
    return reconcileAttachedReceiptWireBudget(payload, { ...body, receipt_digest: DIGEST_PLACEHOLDER },
      body.resource_vector.max_encoded_bytes, meter, !sizingOnly, sizingOnly);
  }
  const workBefore = meter.spentWork;
  const memoryBefore = meter.spentBytes;
  const framing = new RecallEnvelopeFraming(meter);
  const bytes = framing.measure(body);
  return framing.withMaterialization(bytes + 48, "receipt digest and validation", () => sealDeliveryReceipt({
    ...body, resource_vector: { ...body.resource_vector,
      work_units_spent: body.resource_vector.work_units_spent + meter.spentWork - workBefore,
      memory_bytes_spent: body.resource_vector.memory_bytes_spent + meter.spentBytes - memoryBefore }
  }), Math.max(framing.maxStringBytes * 2 + 128, framing.structuralCopyBytes));
}

export function verificationRefusal(body: DeliveryReceiptBody, maxPossible: number, spentWork: number, spentBytes: number): TaskDeliveryReceipt {
  const {
    anytime_bounds: _anytime, evidence_synthesis: _synthesis, next_actions: _actions,
    rejected_observation_proposals: _rejected, operand_pins: _operands, edge_pins: _edges,
    guard_conditions: _guards, unresolved_residuals: _gaps, scope_inventory_pins: _pins, ...summary
  } = body;
  // Only fixed metadata and identifiers already paid for during evidence partition survive refusal.
  return sealDeliveryReceipt({ ...summary, within_wire_budget: false, selected_roots: [], unopened_directory_labels: [],
    execution_status: "budget_exhausted", execution_stop_reason: "budget_exhausted", semantic_status: "partial_with_bounds",
    has_informative_bound: false, scope_status: "open", observed_count_bounds: { min: 0, max: maxPossible, bound_status: "clique_lower_bound" },
    task_answer_bounds: { min: 0, max: "unbounded" }, certificate_assumptions: ["scope_status:open", "verification_budget_exhausted"],
    resource_vector: { ...summary.resource_vector, work_units_spent: spentWork, memory_bytes_spent: spentBytes }
  });
}

export function framedReceiptRepriceWork(receipt: TaskDeliveryReceipt): number {
  const prior = RECEIPT_FRAMES.get(receipt);
  const size = prior?.size ?? receipt.resource_vector.wire_bytes;
  return RecallEnvelopeFraming.workForBytes(size + 128) + RecallEnvelopeFraming.workForBytes((prior?.traversalWeight ?? size) + 128);
}

/** Carry an exact previously framed page across an aborted trial and report all consumed work. */
export function repriceFramedReceipt(
  receipt: TaskDeliveryReceipt, spentWork: number, meter: SourceSemanticResourceLedger, stoppedAtActions?: number
): TaskDeliveryReceipt {
  const prior = RECEIPT_FRAMES.get(receipt);
  if (prior === undefined) return receipt;
  if (prior.deferredSeal !== true && receipt.resource_vector.work_units_spent === spentWork && stoppedAtActions === undefined) return receipt;
  const startedWork = meter.spentWork;
  const framing = new RecallEnvelopeFraming(meter);
  const draft = stoppedAtActions === undefined ? receipt : stoppedCheckpoint(receipt, stoppedAtActions);
  const receiptBytes = draft === receipt ? prior.size : framing.measure(draft);
  const maxString = draft === receipt ? prior.maxString : framing.maxStringBytes;
  const textBytes = prior.textBytes === undefined ? undefined : prior.textBytes + statusFooterBytes(draft) - statusFooterBytes(receipt);
  const maxBytes = receipt.resource_vector.max_encoded_bytes;
  const copyBytes = draft === receipt ? prior.copyBytes : framing.structuralCopyBytes;
  const framed = framing.withMaterialization(receiptBytes + 48, "receipt checkpoint digest and validation", () =>
    updateMeasuredReceipt(draft, prior.attachmentBytes + receiptBytes, receipt.within_wire_budget && (textBytes ?? 0) <= maxBytes,
      maxBytes, spentWork + meter.spentWork - startedWork, receipt.resource_vector.memory_bytes_spent, prior.deferredSeal === true),
    Math.max(maxString * 2 + 256, prior.deferredSeal === true ? copyBytes : 0));
  RECEIPT_FRAMES.set(framed, { ...prior, size: framed.resource_vector.wire_bytes - prior.attachmentBytes,
    maxString, textBytes, copyBytes, deferredSeal: false,
    traversalWeight: draft === receipt ? prior.traversalWeight : framing.traversalWeight });
  return framed;
}

function stoppedCheckpoint(receipt: TaskDeliveryReceipt, actions: number): TaskDeliveryReceipt {
  const { next_actions: _unused, ...evidence } = receipt;
  return {
    ...evidence, execution_status: "budget_exhausted", execution_stop_reason: "budget_exhausted",
    resource_vector: { ...evidence.resource_vector, open_actions_taken: actions }
  };
}

function statusFooterBytes(receipt: TaskDeliveryReceipt): number {
  // The renderer emits enum tokens as bare ASCII, with the stop field only when present.
  return receipt.execution_status.length + (receipt.execution_stop_reason ? ` | stop=${receipt.execution_stop_reason}`.length : 0);
}

function updateMeasuredReceipt(
  receipt: TaskDeliveryReceipt, measuredBytes: number, contentFits: boolean, maxEncodedBytes: number,
  spentWork: number, spentBytes: number, validate: boolean, sizingOnly = false
): TaskDeliveryReceipt {
  const { receipt_digest: _digest, within_wire_budget: oldFit, resource_vector: old, ...body } = receipt;
  const fixedBytes = measuredBytes - String(old.wire_bytes).length - String(oldFit).length
    - String(old.work_units_spent).length - String(old.memory_bytes_spent).length
    + String(spentWork).length + String(spentBytes).length;
  // First solve with 'true'. If that cannot fit, 'false' adds one byte and cannot make it fit.
  const fittingBytes = settleWireBytes(fixedBytes + 4);
  const fits = contentFits && fittingBytes <= maxEncodedBytes;
  const updated = {
    ...body, within_wire_budget: fits,
    resource_vector: Object.freeze({ ...old, wire_bytes: fits ? fittingBytes : settleWireBytes(fixedBytes + 5),
      work_units_spent: spentWork, memory_bytes_spent: spentBytes })
  };
  return sizingOnly ? { ...updated, receipt_digest: DIGEST_PLACEHOLDER } : sealDeliveryReceipt(updated, validate);
}

function settleWireBytes(fixedBytes: number): number {
  let bytes = fixedBytes + 1;
  while (bytes !== fixedBytes + String(bytes).length) bytes = fixedBytes + String(bytes).length;
  return bytes;
}

function sealDeliveryReceipt(body: DeliveryReceiptBody, validate = true): TaskDeliveryReceipt {
  const sealed = { ...body, receipt_digest: fieldContractSha256Chunks(canonicalJsonChunks(body)) };
  return validate ? TaskDeliveryReceiptSchema.parse(sealed) : Object.freeze(sealed);
}
