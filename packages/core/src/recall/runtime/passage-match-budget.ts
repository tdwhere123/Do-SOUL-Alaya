import { projectPassageRecallResponse, renderPassageRecallText } from "@do-soul/alaya-protocol";
import { preparedDeliveryId } from "./index-continuation.js";
import { recallRetentionBytes } from "./recall-execution-retention.js";
import { RecallEnvelopeFraming } from "./recall-envelope-framing.js";
import { encodeIndexResults, encodeRecallPageResponse } from "./recall-page-encoding.js";
import { deliveryBudgetOf, type RecallPageFit } from "./recall-page-fit.js";
import type { PassageItemEnrichment } from "./passage-match-replay.js";
import { PASSAGE_FRAGMENT_CAP_LADDER, type PassageWorkReporter } from "./passage-match-intervals.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";

const MIN_PASSAGE_FRAGMENT_CAP_BYTES = Math.min(...PASSAGE_FRAGMENT_CAP_LADDER);

export type BudgetTracker = {
  remainingRowBytes: number;
  remainingEnvelopeBytes: number;
  basePassageJsonBytes: number;
  basePassageTextBytes: number;
  remainingWork: number;
  readonly onWork?: PassageWorkReporter;
  readonly baseWireBytes: number;
  retainedEnrichmentBytes: number;
  readonly maxEncodedBytes: number;
  availableSourceMemory: number;
  readonly availableRetentionBytes: number;
};

function passageFramingWork(rows: number, inputBytes: number): number {
  return RecallEnvelopeFraming.minimumWork + rows + RecallEnvelopeFraming.workForBytes(inputBytes);
}

/** Reserve codec entry, row visits and byte scans before projecting or rendering. */
function chargeFramingWork(budget: Pick<BudgetTracker, "remainingWork" | "onWork">, work: number): boolean {
  if (work > budget.remainingWork) return false;
  budget.remainingWork -= work;
  budget.onWork?.({ budget_work: work });
  return true;
}

export function passageBaseFramingWork(rows: number, fittedBytes: number): number {
  // The fitted wire supplies the byte quote for the base encoding, JSON and text passes.
  return passageFramingWork(rows, 3 * fittedBytes);
}

export function passageCaptureFramingWork(tracker: Pick<BudgetTracker,
  "baseWireBytes" | "basePassageJsonBytes" | "basePassageTextBytes" | "retainedEnrichmentBytes">, rows: number, attempts: number): number {
  return passageFramingWork(rows + attempts,
    tracker.baseWireBytes + tracker.basePassageJsonBytes + tracker.basePassageTextBytes + tracker.retainedEnrichmentBytes);
}

export function chargePassageCaptureFraming(tracker: BudgetTracker, rows: number, attempts: number): boolean {
  return chargeFramingWork(tracker, passageCaptureFramingWork(tracker, rows, attempts));
}

export function candidateFramingWork(tracker: Pick<BudgetTracker,
  "baseWireBytes" | "basePassageJsonBytes" | "basePassageTextBytes">, rows: number, fragBytes: number): number {
  // Include both measured representations and the maximum escaping cost of new fragment bytes.
  const scanBytes = tracker.baseWireBytes + tracker.basePassageJsonBytes + tracker.basePassageTextBytes + 12 * fragBytes;
  return passageFramingWork(rows, scanBytes);
}

export function canTryPassageFragment(tracker: BudgetTracker, acceptedFragmentsByRoot: ReadonlySet<string>, rootKey: string): boolean {
  return !acceptedFragmentsByRoot.has(rootKey) &&
    tracker.remainingRowBytes >= MIN_PASSAGE_FRAGMENT_CAP_BYTES &&
    tracker.remainingEnvelopeBytes > 0;
}

/** Shared row-budget charge: address-only open_at has zero row charge; inline fragments charge max(fragBytes, jsonDelta). */
export function passageFragmentRowCharge(fragBytes: number, jsonDelta: number): number {
  return fragBytes > 0 ? Math.max(fragBytes, Math.max(0, jsonDelta)) : 0;
}

/** Shared row-budget charge across a settled enrichment map, isolating inline fragments from address-only open_at entries. */
export function passageEnrichmentRowCharge(params: Readonly<{
  readonly enrichment: Readonly<Record<string, PassageItemEnrichment>> | undefined;
  readonly jsonBytes: number;
  readonly projectBaselineJsonBytes: (addressOnlyEnrichment: Readonly<Record<string, PassageItemEnrichment>> | undefined) => number;
}>): number {
  const { enrichment, jsonBytes, projectBaselineJsonBytes } = params;
  if (enrichment === undefined) return 0;
  let fragBytes = 0;
  const addressOnlyEnrichment: Record<string, PassageItemEnrichment> = {};
  for (const [key, item] of Object.entries(enrichment)) {
    if (item.extra_fragments !== undefined && item.extra_fragments.length > 0) {
      fragBytes += item.extra_fragments.reduce((sum, f) => sum + (f.end_byte - f.start_byte), 0);
    } else if (item.open_at !== undefined) {
      addressOnlyEnrichment[key] = { open_at: item.open_at };
    }
  }
  if (fragBytes === 0) return 0;
  const baselineJsonBytes = projectBaselineJsonBytes(
    Object.keys(addressOnlyEnrichment).length === 0 ? undefined : addressOnlyEnrichment
  );
  return passageFragmentRowCharge(fragBytes, jsonBytes - baselineJsonBytes);
}

export function createPassageBudgetTracker(input: Readonly<{
  readonly maxTotalTokens: number;
  readonly maxEncodedBytes: number;
  readonly baseUsedRowBytes: number;
  readonly baseWireBytes: number;
  readonly basePassageJsonBytes: number;
  readonly basePassageTextBytes: number;
  readonly work: Pick<BudgetTracker, "remainingWork" | "onWork">;
  readonly availableSourceMemory: number;
  readonly availableRetentionBytes: number;
}>): BudgetTracker {
  return {
    ...input.work,
    remainingRowBytes: Math.max(0, input.maxTotalTokens - input.baseUsedRowBytes),
    remainingEnvelopeBytes: Math.max(0, input.maxEncodedBytes - input.baseWireBytes),
    basePassageJsonBytes: input.basePassageJsonBytes,
    basePassageTextBytes: input.basePassageTextBytes,
    baseWireBytes: input.baseWireBytes,
    retainedEnrichmentBytes: 0,
    maxEncodedBytes: input.maxEncodedBytes,
    availableSourceMemory: input.availableSourceMemory,
    availableRetentionBytes: input.availableRetentionBytes
  };
}

export type CandidateMeasure =
  | Readonly<{
      readonly fits: true;
      readonly rowCharge: number;
      readonly envelopeDelta: number;
      readonly jsonBytes: number;
      readonly textBytes: number;
      readonly retentionBytes: number;
    }>
  | Readonly<{ readonly fits: false; readonly reason: string }>;

/** Measure settled passage base JSON, rendered text, and row budget bytes before additive enrichment. */
export function encodePassageBase(
  fitted: RecallPageFit,
  request: Pick<ConditionalFieldRecallRequest, "budget" | "requested_budget" | "delivery_budget" | "governance">,
  requestDigest: string,
  firstRecordedMessageOnly: boolean,
  work: Pick<BudgetTracker, "remainingWork" | "onWork">
) {
  if (!chargeFramingWork(work, passageBaseFramingWork(fitted.index.entries.length, fitted.bytes))) return undefined;
  const budget = deliveryBudgetOf(request);
  const { baseResults, usedRowBytes: baseUsedRowBytes, baseWire } = encodeSettledBaseWire(
    fitted,
    budget.max_total_tokens,
    firstRecordedMessageOnly,
    request,
    requestDigest
  );
  const basePassage = projectPassageRecallResponse(baseWire);
  const basePassageJsonBytes = Buffer.byteLength(JSON.stringify(basePassage), "utf8");
  const basePassageTextBytes = Buffer.byteLength(renderPassageRecallText(basePassage), "utf8");
  return { budget, baseResults, baseUsedRowBytes, baseWire, basePassageJsonBytes, basePassageTextBytes };
}

/** Measure JSON, rendered text, and retention deltas for a candidate enrichment map. */
export function measureCandidateEnrichment(params: Readonly<{
  readonly baseWire: ReturnType<typeof encodeRecallPageResponse>;
  readonly candidateMap: Readonly<Record<string, PassageItemEnrichment>>;
  readonly fragBytes: number;
  readonly tracker: BudgetTracker;
}>): CandidateMeasure {
  const { baseWire, candidateMap, fragBytes, tracker } = params;
  if (!chargeFramingWork(tracker, candidateFramingWork(tracker, baseWire.results.length, fragBytes))) {
    return { fits: false, reason: "framing_work_exhausted" };
  }
  const retentionBytes = recallRetentionBytes(candidateMap);
  if (retentionBytes > tracker.availableRetentionBytes) {
    return { fits: false, reason: "retention_budget_exceeded" };
  }
  const candidatePassage = projectPassageRecallResponse(baseWire, { enrichmentByEntryKey: candidateMap });
  const jsonBytes = Buffer.byteLength(JSON.stringify(candidatePassage), "utf8");
  const textBytes = Buffer.byteLength(renderPassageRecallText(candidatePassage), "utf8");
  const jsonDelta = Math.max(0, jsonBytes - tracker.basePassageJsonBytes);
  const textDelta = Math.max(0, textBytes - tracker.basePassageTextBytes);
  const rowCharge = passageFragmentRowCharge(fragBytes, jsonDelta);
  const envelopeDelta = Math.max(jsonDelta, textDelta);
  if (rowCharge > tracker.remainingRowBytes) return { fits: false, reason: "row_budget_exceeded" };
  if (
    envelopeDelta > tracker.remainingEnvelopeBytes ||
    jsonBytes > tracker.maxEncodedBytes ||
    textBytes > tracker.maxEncodedBytes
  ) {
    return { fits: false, reason: "envelope_budget_exceeded" };
  }
  return { fits: true, rowCharge, envelopeDelta, jsonBytes, textBytes, retentionBytes };
}

export function commitTrackerFit(tracker: BudgetTracker, measure: Extract<CandidateMeasure, { readonly fits: true }>): void {
  const retentionDelta = Math.max(0, measure.retentionBytes - tracker.retainedEnrichmentBytes);
  tracker.remainingRowBytes -= measure.rowCharge;
  tracker.remainingEnvelopeBytes -= measure.envelopeDelta;
  tracker.basePassageJsonBytes = measure.jsonBytes;
  tracker.basePassageTextBytes = measure.textBytes;
  tracker.availableSourceMemory = Math.max(0, tracker.availableSourceMemory - retentionDelta);
  tracker.retainedEnrichmentBytes = measure.retentionBytes;
}

export function encodeSettledBaseWire(
  settledBase: Pick<RecallPageFit, "index" | "metadata" | "previews">,
  maxTotalTokens: number,
  firstRecordedMessageOnly: boolean,
  request: Pick<ConditionalFieldRecallRequest, "governance">,
  requestDigest: string
) {
  const baseResults = encodeIndexResults(
    settledBase.index,
    settledBase.previews,
    maxTotalTokens,
    settledBase.metadata,
    undefined,
    undefined,
    {
      dependency_byte_limit: Number.MAX_SAFE_INTEGER,
      ...(firstRecordedMessageOnly ? { first_recorded_message_only: true } : {})
    }
  );
  const usedRowBytes = baseResults.reduce((sum, row) => sum + row.budget_state.token_estimate, 0);
  const baseWire = encodeRecallPageResponse({
    delivery_id: `delivery_${preparedDeliveryId(requestDigest, settledBase.index)}`,
    index: settledBase.index,
    results: baseResults,
    active_constraints: request.governance?.constraints ?? [],
    active_constraints_count: request.governance?.total_count ?? null,
    active_constraints_completeness: request.governance?.completeness ?? "incomplete",
    degradation_reason: null
  });
  return { baseResults, usedRowBytes, baseWire };
}
