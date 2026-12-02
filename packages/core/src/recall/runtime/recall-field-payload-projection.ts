import { payloadExpansionCompleteness } from "../conditional-field/completeness-report.js";
import type { FieldEngineState } from "../conditional-field/engine/field-engine.js";
import {
  SourceSemanticResourceExhausted,
  SourceSemanticResourceLedger,
  productStateKeyFromIndexEntry,
  sharedProductIdentity,
  sourceEvidenceRootTarget,
  type FieldSnapshot,
  type InformationIndex,
  type QueryInterpretation
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import type { BoundedIndexPayload } from "./index-payload.js";
import { deliveredPayloadEntry, type ProjectionProgress } from "./index-continuation.js";
import type { NativeFieldNavigation } from "./native-navigation-projection.js";
import { attachIndexSurfaces, stageIssuedDelivery } from "./recall-index-commit.js";
import {
  fitProjectedRecallPage,
  framingInterruption,
  framingReserve,
  pageResourceRefusal,
  type RecallPageFit,
  type RecallPageFitObservation,
  type RecallPageInterruption
} from "./recall-page-fit.js";
import type { RecallProgressDelivery } from "./recall-progress-delivery.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import type { RequestCostLedger } from "./request-cost-ledger.js";

export type ProjectionContext = Readonly<{
  navigationScratch?: { bytes: number };
  state: FieldEngineState;
  input: ConditionalFieldRecallRequest;
  interpretation: QueryInterpretation;
  snapshot: FieldSnapshot;
  payload: BoundedIndexPayload;
  projectionProgress: ProjectionProgress;
  queryKey: string;
  requestDigest: string;
  cost: RequestCostLedger;
  retain: ((state: FieldEngineState) => void) | undefined;
  /** An attempted page can spend work without producing a retainable state. */
  recordRemainingWork?: (work: number) => void;
  restored?: FieldEngineState;
  /** Reused across shrink attempts so a failed fit does not re-order the same capture. */
  navigation?: NativeFieldNavigation;
  progress_delivery?: RecallProgressDelivery;
  /** Stable across fit retries so only preparation retained by the final candidate counts. */
  preparation_origin: FieldEngineState;
}>;

export function projectPayloadPage(
  context: ProjectionContext,
  annotatePublicIndex: (index: InformationIndex, interpretation: QueryInterpretation) => InformationIndex,
  invalidatedPublicIndex: (interpretation: QueryInterpretation, input: ConditionalFieldRecallRequest) => InformationIndex
): InformationIndex {
  const { state, input, interpretation, snapshot, payload, projectionProgress, queryKey, requestDigest, retain, cost } = context;
  if (input.payload_continuation === undefined) throw new CoreError("VALIDATION", "payload continuation required");
  const delivered = input.continuation == null ? undefined
    : deliveredPayloadEntry(queryKey, input.payload_continuation.target);
  const productId = delivered === undefined ? undefined : sharedProductIdentity(productStateKeyFromIndexEntry(delivered.entry));
  if (delivered === undefined || productId === undefined || !projectionProgress.delivered_entries[productId]
    || !snapshot.values.some((value) => value.accepting && sharedProductIdentity(value.state) === productId)) {
    return annotatePublicIndex(invalidatedPublicIndex(interpretation, input), interpretation);
  }
  const entry = { ...delivered.entry, target: delivered.entry.target.kind === "source_evidence"
    ? sourceEvidenceRootTarget(delivered.entry.target) : delivered.entry.target };
  const total = state.remaining_exploration + state.remaining_reserve;
  const allowance = Math.min(total, input.budget.finalization_reserve);
  const finalized = cost.time("payload", () => {
    try { return payload.finalize([entry], allowance); }
    finally { cost.add("payload", payload.takeWork()); }
  });
  // The fit receives the request balance after hydration, including an
  // attempted range read that returned no bytes.
  const workAfterHydration = total - (allowance - finalized.remaining);
  context.recordRemainingWork?.(workAfterHydration);
  const assembled = payload.applyDeliveredSpans({
    ...delivered.index,
    entries: [entry],
    continuation: input.continuation ?? null,
    page_purpose: "payload",
    product_updates: [],
    completeness: payloadExpansionCompleteness(delivered.index.completeness, finalized.complete ? "complete" : "partial")
  });
  const fitted = fitPageEnvelope(context, assembled, workAfterHydration);
  if (fitted.interruption !== undefined) {
    if (context.progress_delivery?.control !== undefined) {
      const control = context.progress_delivery.control;
      attachIndexSurfaces(control, new Map(), {});
      retain?.({ ...state, remaining_memory_bytes: fitted.remaining_memory_bytes + payload.releaseSourceHydration(),
        memory_exhausted: fitted.interruption === "memory", ...remainingWorkFields(state, fitted.remaining_work) });
      return control;
    }
    if (fitted.remaining_work < framingReserve(assembled.entries.length)) {
      throw framingInterruption(fitted.interruption, fitted.observation);
    }
    payload.remainingMemoryBytes = fitted.remaining_memory_bytes;
    const interrupted = withInterruptedPayload(assembled);
    const controlMeter = new SourceSemanticResourceLedger({ work_units: fitted.remaining_work,
      memory_bytes: fitted.remaining_memory_bytes });
    let control;
    try {
      control = fitProjectedRecallPage({ index: interrupted, previews: new Map(), metadata: {},
        request: input, request_digest: requestDigest, meter: controlMeter });
    } finally {
      cost.add("index", { budget_work: controlMeter.spentWork, charged_retained_bytes: controlMeter.spentBytes });
      context.recordRemainingWork?.(controlMeter.work);
    }
    if (control.interruption !== undefined) throw framingInterruption(control.interruption, control.observation);
    if (!control.fits) throw pageResourceRefusal({ message: "Recall interruption cannot fit its public envelope",
      fit: control.observation });
    payload.remainingMemoryBytes = controlMeter.bytes;
    payload.releaseSourceHydration();
    attachIndexSurfaces(control.index, control.previews, control.metadata);
    retain?.({ ...state, remaining_memory_bytes: payload.remainingMemoryBytes,
      memory_exhausted: fitted.interruption === "memory",
      ...remainingWorkFields(state, controlMeter.work) });
    return control.index;
  }
  const expanded = fitted.index;
  attachIndexSurfaces(expanded, fitted.previews, payload.sourceMetadata);
  // A budget-limited range with no newly visible bytes remains retryable through
  // the incoming token. A deliberate zero-byte request may replay its own result.
  if (input.task_evidence !== undefined || finalized.complete || input.payload_continuation.byte_budget === 0 || fitted.previews.size > 0) {
    stageIssuedDelivery(expanded, { query_key: queryKey, request_digest: requestDigest, request: input.continuation });
  }
  payload.releaseSourceHydration();
  retain?.({ ...state, remaining_memory_bytes: payload.remainingMemoryBytes,
    ...remainingWorkFields(state, fitted.remaining_work) });
  return expanded;
}

/** The source was already delivered, but this unfitted expansion exposed no bytes. */
function withInterruptedPayload(index: InformationIndex): InformationIndex {
  return { ...index, entries: index.entries.map(entry => entry.target.kind === "source_evidence"
    ? { ...entry, target: sourceEvidenceRootTarget(entry.target) } : entry),
    completeness: payloadExpansionCompleteness(index.completeness, "interrupted", "interrupted"),
    continuation: index.continuation ?? null };
}

function fitPageEnvelope(context: ProjectionContext, assembled: InformationIndex, work_units: number): Readonly<{
  index: InformationIndex; previews: ReadonlyMap<string, string>;
  interruption?: RecallPageInterruption; observation: RecallPageFitObservation;
  remaining_work: number; remaining_memory_bytes: number;
}> {
  const { input, payload, requestDigest, cost } = context;
  const meter = new SourceSemanticResourceLedger({ work_units, memory_bytes: payload.remainingMemoryBytes });
  let fitted;
  try {
    fitted = cost.time("index", () => fitProjectedRecallPage({ index: assembled, previews: payload.previews,
      metadata: payload.sourceMetadata, request: input, request_digest: requestDigest, meter }));
  } finally {
    cost.add("index", { budget_work: meter.spentWork, charged_retained_bytes: meter.spentBytes });
    context.recordRemainingWork?.(meter.work);
  }
  payload.remainingMemoryBytes = meter.bytes;
  payload.sourceMetadata = { ...fitted.metadata };
  if (fitted.interruption !== undefined) {
    return { index: assembled, previews: payload.previews, interruption: fitted.interruption,
      observation: fitted.observation, remaining_work: meter.work, remaining_memory_bytes: meter.bytes };
  }
  if (!fitted.fits) {
    throw pageResourceRefusal({ message: "Recall page cannot fit its required public envelope",
      fit: fitted.observation });
  }
  const optional = fitOptionalDependencies(context, payload, fitted, meter.work);
  return { index: optional.fit.index, previews: optional.fit.previews, observation: optional.fit.observation,
    remaining_work: optional.remaining, remaining_memory_bytes: payload.remainingMemoryBytes };
}

/** The measured ordinary page is a valid fallback before optional native reads.
 * Its exact commit reservation remains unavailable to dependency reads and codecs.
 */
export function fitOptionalDependencies(context: Pick<ProjectionContext, "input" | "requestDigest" | "cost">,
  payload: BoundedIndexPayload, ordinary: RecallPageFit, allowance: number, retentionBytes = 0, firstMessageOnly = false) {
  let remaining = allowance;
  let failed = false;
  try { remaining = context.cost.time("payload", () => payload.prepareDependencies(ordinary.index.entries, remaining, retentionBytes)); }
  catch (error) {
    if (!(error instanceof SourceSemanticResourceExhausted) && !(error instanceof CoreError)) throw error;
    failed = true;
  } finally {
    const spent = payload.takeWork();
    context.cost.add("payload", spent);
    if (failed) remaining = Math.max(0, allowance - spent.native_visits);
  }
  if (failed) { payload.sourceMetadata = { ...ordinary.metadata }; return { fit: ordinary, remaining }; }
  if (!Object.values(payload.sourceMetadata).some(row => row.semantic_dependencies !== undefined)) {
    return { fit: ordinary, remaining };
  }
  const meter = new SourceSemanticResourceLedger({ work_units: remaining,
    memory_bytes: Math.max(0, payload.remainingMemoryBytes - retentionBytes) });
  let optional;
  try {
    optional = context.cost.time("index", () => fitProjectedRecallPage({ index: ordinary.index,
      previews: ordinary.previews, metadata: payload.sourceMetadata, request: context.input,
      request_digest: context.requestDigest, meter, ordinary_fit: ordinary,
      ...(firstMessageOnly ? { first_recorded_message_only: true } : {}) }));
  } catch (error) {
    if (!(error instanceof SourceSemanticResourceExhausted) && !(error instanceof CoreError)) throw error;
    optional = ordinary;
  } finally {
    context.cost.add("index", { budget_work: meter.spentWork, charged_retained_bytes: meter.spentBytes });
  }
  payload.remainingMemoryBytes = meter.bytes + retentionBytes;
  const fit = optional.fits && optional.interruption === undefined ? optional : ordinary;
  payload.sourceMetadata = { ...fit.metadata };
  return { fit, remaining: meter.work };
}

/** Preserve the resource split while carrying one cumulative remaining allowance. */
export function remainingWorkFields(
  state: FieldEngineState, total: number
): Pick<FieldEngineState, "remaining_reserve" | "remaining_exploration"> {
  const reserve = Math.min(state.remaining_reserve, total);
  return { remaining_reserve: reserve, remaining_exploration: Math.max(0, total - reserve) };
}
