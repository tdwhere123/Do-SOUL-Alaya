import { indexEntryCacheKey } from "@do-soul/alaya-protocol";
import { commitTrackerFit, createPassageBudgetTracker, encodePassageBase, measureCandidateEnrichment } from "./passage-match-budget.js";
import type { PassageWorkReporter } from "./passage-match-intervals.js";
import type { PassageItemEnrichment } from "./passage-match-replay.js";
import type { RecallPageFit } from "./recall-page-fit.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";

/** Refit retained passage enrichment cleanly under the current replay allowance. */
export function refitPassageEnrichment(params: Readonly<{
  readonly enrichment: Readonly<Record<string, PassageItemEnrichment>> | undefined;
  readonly fitted: RecallPageFit;
  readonly request: ConditionalFieldRecallRequest;
  readonly requestDigest: string;
  readonly remainingMemoryBytes: number;
  readonly remainingWork: number;
  readonly onWork?: PassageWorkReporter;
  readonly firstRecordedMessageOnly?: boolean;
}>): Readonly<Record<string, PassageItemEnrichment>> | undefined {
  const { enrichment, fitted, request, requestDigest, remainingMemoryBytes } = params;
  if (request.response_view !== "passage" || enrichment === undefined) return undefined;
  const keys = Object.keys(enrichment);
  if (keys.length === 0) return undefined;
  const work = { remainingWork: params.remainingWork, onWork: params.onWork };
  try {
    const base = encodePassageBase(fitted, request, requestDigest, params.firstRecordedMessageOnly === true, work);
    if (base === undefined) return undefined;
    const tracker = createPassageBudgetTracker({
      maxTotalTokens: base.budget.max_total_tokens,
      maxEncodedBytes: base.budget.max_encoded_bytes,
      baseUsedRowBytes: base.baseUsedRowBytes,
      basePassageJsonBytes: base.basePassageJsonBytes,
      basePassageTextBytes: base.basePassageTextBytes,
      work,
      baseWireBytes: fitted.bytes,
      availableSourceMemory: Math.max(0, remainingMemoryBytes),
      availableRetentionBytes: Math.max(0, remainingMemoryBytes)
    });
    const refitted: Record<string, PassageItemEnrichment> = {};
    for (const entry of fitted.index.entries) {
      const key = indexEntryCacheKey(entry);
      const item = enrichment[key];
      if (item === undefined) continue;
      if (item.extra_fragments !== undefined && item.extra_fragments.length > 0) {
        const fragBytes = item.extra_fragments.reduce((sum, f) => sum + (f.end_byte - f.start_byte), 0);
        const fullMeasure = measureCandidateEnrichment({
          baseWire: base.baseWire,
          candidateMap: { ...refitted, [key]: item },
          fragBytes,
          tracker
        });
        if (fullMeasure.fits) {
          refitted[key] = item;
          commitTrackerFit(tracker, fullMeasure);
          continue;
        }
      }
      if (item.open_at !== undefined) {
        const openAtOnly = { open_at: item.open_at };
        const openAtMeasure = measureCandidateEnrichment({
          baseWire: base.baseWire,
          candidateMap: { ...refitted, [key]: openAtOnly },
          fragBytes: 0,
          tracker
        });
        if (openAtMeasure.fits) {
          refitted[key] = openAtOnly;
          commitTrackerFit(tracker, openAtMeasure);
        }
      }
    }
    return Object.keys(refitted).length === 0 ? undefined : refitted;
  } catch {
    return undefined;
  }
}
