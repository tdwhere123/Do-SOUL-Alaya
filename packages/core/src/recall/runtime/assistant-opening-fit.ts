import { indexEntryCacheKey, SourceSemanticResourceLedger, type InformationIndex } from "@do-soul/alaya-protocol";
import type { BoundedIndexPayload } from "./index-payload.js";
import { fitProjectedRecallPage, type RecallPageFit } from "./recall-page-fit.js";
import type { ProjectionContext } from "./recall-field-payload-projection.js";
import { projectPayloadCompleteness } from "./recall-result-encoding.js";

/** The measured baseline already owns this membership page. A trial may replace
 * its fragments only when the same width fits with the other previews intact. */
export function fitAssistantOpening(input: Readonly<{
  context: Pick<ProjectionContext, "input" | "requestDigest" | "cost" | "recordRemainingWork">;
  payload: BoundedIndexPayload;
  index: InformationIndex;
  baseline: RecallPageFit;
  meter: SourceSemanticResourceLedger;
  firstMessageOnly: boolean;
}>): RecallPageFit {
  const { context, payload, index, baseline, meter, firstMessageOnly } = input;
  if (!payload.hasAssistantOpenings || !baseline.fits || baseline.interruption !== undefined
    || baseline.result_count !== index.entries.length) return baseline;
  const trialMemory = Math.floor(meter.bytes / 2);
  const opening = payload.tryAssistantOpenings(index.entries, meter.work, trialMemory);
  if (opening === undefined) return baseline;
  const probeWork = meter.work - opening.outcome.remaining;
  meter.charge(probeWork, 0, "assistant opening probes");
  if (opening.restore === undefined) {
    context.cost.add("payload", { ...payload.takeWork(), budget_work: probeWork });
    context.recordRemainingWork?.(meter.work);
    return baseline;
  }
  const trialMeter = new SourceSemanticResourceLedger({ work_units: meter.work, memory_bytes: trialMemory - opening.fragmentBytes });
  let accepted = false;
  try {
    const stamped = payload.applyDeliveredSpans(index);
    const complete = stamped.completeness.payload === "partial" && projectPayloadCompleteness(
      stamped.completeness.transport, baseline.previews.size < index.entries.length, !opening.outcome.complete
    ) === "complete";
    const trial = context.cost.time("index", () => fitProjectedRecallPage({
      index: complete ? { ...stamped, completeness: { ...stamped.completeness, payload: "complete" } } : stamped,
      previews: payload.previews, metadata: payload.sourceMetadata, request: context.input,
      request_digest: context.requestDigest, meter: trialMeter, first_recorded_message_only: firstMessageOnly
    }));
    accepted = trial.fits && trial.interruption === undefined && trial.result_count === baseline.result_count
      && stamped.entries.every(entry => {
        const key = indexEntryCacheKey(entry);
        const expected = opening.changed.has(key) ? payload.previews.get(key) : baseline.previews.get(key);
        return trial.previews.get(key) === expected;
      });
    if (accepted) opening.accept();
    return accepted ? trial : baseline;
  } finally {
    if (!accepted) opening.restore();
    meter.charge(trialMeter.spentWork, accepted ? opening.fragmentBytes : 0, "assistant opening fit");
    context.cost.add("payload", { ...payload.takeWork(), budget_work: probeWork });
    context.cost.add("index", { budget_work: trialMeter.spentWork, charged_retained_bytes: trialMeter.spentBytes });
    context.recordRemainingWork?.(meter.work);
  }
}
