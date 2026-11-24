import {
  indexEntryCacheKey,
  projectPassageRecallResponse,
  renderPassageRecallText,
  sourceEvidenceRootKey,
  type IndexEntry
} from "@do-soul/alaya-protocol";
import { fieldContractSha256 } from "../../shared/field-hash.js";
import type { encodeRecallPageResponse } from "./recall-page-encoding.js";
import type { RecallPageFit } from "./recall-page-fit.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import {
  PASSAGE_FRAGMENT_CAP_LADDER,
  collectDeliveredIntervalsByRoot,
  findEarliestIntersectingOccurrence,
  mergeIntervals,
  readMatchSourceWindow,
  readVerifiedMessageOccurrences,
  sliceOccurrenceFragment,
  subtractIntervals,
  verifyOpenAtOffset,
  type ByteInterval,
  type PassageWorkReporter,
  type ReadableSourceWindow,
  type VerifiedMessageOccurrence
} from "./passage-match-intervals.js";
import {
  commitTrackerFit,
  encodePassageBase,
  measureCandidateEnrichment,
  type BudgetTracker,
  type PassageEnrichmentCapture,
  type PassageItemEnrichment,
  type PassageItemEnrichmentFragment,
  type PassagePageEnrichmentAttempt
} from "./passage-match-replay.js";

export type { PassageEnrichmentCapture, PassageItemEnrichment };

export type EnrichSettledPassageInput = Readonly<{
  readonly fitted: RecallPageFit;
  readonly request: ConditionalFieldRecallRequest;
  readonly requestDigest: string;
  readonly retentionBytes: number;
  readonly releasableSourceBytes?: number;
  readonly remainingWork: number;
  readonly remainingMemoryBytes: number;
  readonly firstRecordedMessageOnly?: boolean;
  readonly onWork?: PassageWorkReporter;
}>;

/** Compute verified `open_at` and additive 3B inline match excerpts without mutating settled base intervals or membership. */
export function enrichSettledPassagePage(input: EnrichSettledPassageInput): Readonly<{
  readonly enrichmentByEntryKey: Readonly<Record<string, PassageItemEnrichment>>;
  readonly retentionBytes: number;
  readonly capture: PassageEnrichmentCapture;
  readonly remainingWork: number;
}> {
  const { fitted, request, requestDigest } = input;
  const firstRecordedMessageOnly = input.firstRecordedMessageOnly === true;
  const base = encodePassageBase(fitted, request, requestDigest, firstRecordedMessageOnly);
  const availableRetentionBytes = Math.max(
    0,
    input.remainingMemoryBytes + (input.releasableSourceBytes ?? 0) - input.retentionBytes
  );
  const tracker: BudgetTracker = {
    remainingRowBytes: Math.max(0, base.budget.max_total_tokens - base.baseUsedRowBytes),
    remainingEnvelopeBytes: Math.max(0, base.budget.max_encoded_bytes - fitted.bytes),
    basePassageJsonBytes: base.basePassageJsonBytes,
    basePassageTextBytes: base.basePassageTextBytes,
    remainingWork: Math.max(0, input.remainingWork),
    retainedEnrichmentBytes: 0,
    maxEncodedBytes: base.budget.max_encoded_bytes,
    availableSourceMemory: Math.max(0, input.remainingMemoryBytes - input.retentionBytes),
    availableRetentionBytes
  };
  const enrichmentByEntryKey: Record<string, PassageItemEnrichment> = {};
  const attempts: PassagePageEnrichmentAttempt[] = [];
  const rootIntervals = collectDeliveredIntervalsByRoot(fitted.index.entries, base.baseResults);
  const acceptedFragmentsByRoot = new Map<string, number>();
  const inventoryCache = new Map<string, readonly VerifiedMessageOccurrence[] | null>();

  try {
    for (let offset = 0; offset < fitted.index.entries.length; offset += 1) {
      const entry = fitted.index.entries[offset]!;
      const result = base.baseResults[offset];
      if (result === undefined || result.payload_available !== true) continue;
      const attempt = safeProcessEntry({
        entry,
        request,
        baseWire: base.baseWire,
        enrichmentByEntryKey,
        tracker,
        deliveredByRoot: rootIntervals.deliveredByRoot,
        completeEndByRoot: rootIntervals.completeEndByRoot,
        acceptedFragmentsByRoot,
        inventoryCache,
        onWork: input.onWork
      });
      if (attempt !== undefined) attempts.push(attempt);
    }
  } catch {
    // Any unexpected error falls back cleanly to the valid settled base.
    for (const key of Object.keys(enrichmentByEntryKey)) delete enrichmentByEntryKey[key];
    tracker.basePassageJsonBytes = base.basePassageJsonBytes;
    tracker.basePassageTextBytes = base.basePassageTextBytes;
    tracker.retainedEnrichmentBytes = 0;
  }

  return {
    enrichmentByEntryKey,
    retentionBytes: tracker.retainedEnrichmentBytes,
    capture: buildPassageEnrichmentCapture({
      fitted,
      base,
      input,
      firstRecordedMessageOnly,
      enrichmentByEntryKey,
      attempts,
      tracker
    }),
    remainingWork: tracker.remainingWork
  };
}

function safeProcessEntry(params: Parameters<typeof processEntryForEnrichment>[0]): PassagePageEnrichmentAttempt | undefined {
  try {
    return processEntryForEnrichment(params);
  } catch {
    return undefined;
  }
}

function buildPassageEnrichmentCapture(params: Readonly<{
  readonly fitted: RecallPageFit;
  readonly base: ReturnType<typeof encodePassageBase>;
  readonly input: EnrichSettledPassageInput;
  readonly firstRecordedMessageOnly: boolean;
  readonly enrichmentByEntryKey: Record<string, PassageItemEnrichment>;
  readonly attempts: PassagePageEnrichmentAttempt[];
  readonly tracker: BudgetTracker;
}>): PassageEnrichmentCapture {
  const { fitted, base, input, firstRecordedMessageOnly, enrichmentByEntryKey, attempts, tracker } = params;
  const finalPassage = projectPassageRecallResponse(
    base.baseWire,
    Object.keys(enrichmentByEntryKey).length === 0 ? undefined : { enrichmentByEntryKey }
  );
  const finalPassageJson = JSON.stringify(finalPassage);
  const finalPassageText = renderPassageRecallText(finalPassage);
  const finalPassageJsonBytes = Buffer.byteLength(finalPassageJson, "utf8");
  const finalPassageTextBytes = Buffer.byteLength(finalPassageText, "utf8");
  return {
    settled_base: {
      index: fitted.index,
      previews: [...fitted.previews.entries()],
      metadata: fitted.metadata,
      bytes: fitted.bytes,
      result_count: fitted.result_count,
      used_row_bytes: base.baseUsedRowBytes,
      base_passage_json_bytes: base.basePassageJsonBytes,
      base_passage_text_bytes: base.basePassageTextBytes
    },
    allowance: {
      max_total_tokens: base.budget.max_total_tokens,
      max_encoded_bytes: base.budget.max_encoded_bytes,
      remaining_work: Math.max(0, input.remainingWork),
      remaining_memory_bytes: Math.max(0, input.remainingMemoryBytes),
      retention_bytes: input.retentionBytes
    },
    by_entry_key: structuredClone(enrichmentByEntryKey),
    attempts,
    representation: {
      response_view: "passage",
      disclosure_codec: fitted.index.representation.disclosure_codec === "page_delta" ? "page_delta" : "default",
      page_budget: fitted.index.representation.page_budget,
      first_recorded_message_only: firstRecordedMessageOnly,
      final_passage_json_bytes: finalPassageJsonBytes,
      final_passage_text_bytes: finalPassageTextBytes,
      final_passage_sha256: fieldContractSha256(finalPassageJson),
      final_passage_text_sha256: fieldContractSha256(finalPassageText),
      enrichment_retention_bytes: tracker.retainedEnrichmentBytes
    }
  };
}

function processEntryForEnrichment(params: Readonly<{
  readonly entry: IndexEntry;
  readonly request: ConditionalFieldRecallRequest;
  readonly baseWire: ReturnType<typeof encodeRecallPageResponse>;
  readonly enrichmentByEntryKey: Record<string, PassageItemEnrichment>;
  readonly tracker: BudgetTracker;
  readonly deliveredByRoot: Map<string, ByteInterval[]>;
  readonly completeEndByRoot: Map<string, number>;
  readonly acceptedFragmentsByRoot: Map<string, number>;
  readonly inventoryCache: Map<string, readonly VerifiedMessageOccurrence[] | null>;
  readonly onWork?: PassageWorkReporter;
}>): PassagePageEnrichmentAttempt | undefined {
  const { entry, request, baseWire, enrichmentByEntryKey, tracker, deliveredByRoot, completeEndByRoot, acceptedFragmentsByRoot, inventoryCache } = params;
  if (entry.target.kind !== "source_evidence" || entry.target.root_kind !== "source_record") return undefined;
  const rootId = entry.target.root_id;
  const span = entry.target.span;
  const match = entry.navigation?.location;
  if (span === undefined || match === undefined || match.end_byte <= match.start_byte) return undefined;

  const entryKey = indexEntryCacheKey(entry);
  const rootKey = sourceEvidenceRootKey(entry.target);
  const delivered = deliveredByRoot.get(rootKey) ?? [];
  const completeEnd = completeEndByRoot.get(rootKey);
  const effectiveMatchEnd = completeEnd === undefined ? match.end_byte : Math.min(match.end_byte, completeEnd);
  const unreadMatchSub = subtractIntervals({ start: match.start_byte, end: effectiveMatchEnd }, delivered);
  if (unreadMatchSub.length === 0) return undefined;

  const reject = (
    reason: string,
    extra: Partial<Pick<PassagePageEnrichmentAttempt, "verified_occurrence" | "read_window" | "tried_caps">> = {}
  ): PassagePageEnrichmentAttempt => ({
    entry_key: entryKey,
    root_id: rootId,
    match,
    base_span: { content_start: span.content_start, content_end: span.content_end },
    tried_caps: extra.tried_caps ?? [],
    rejected_reasons: [reason],
    ...(extra.verified_occurrence === undefined ? {} : { verified_occurrence: extra.verified_occurrence }),
    ...(extra.read_window === undefined ? {} : { read_window: extra.read_window })
  });

  const occurrences = readVerifiedMessageOccurrences({ entry, rootKey, request, tracker, inventoryCache, onWork: params.onWork });
  if (occurrences === null) return reject("host_inventory_unavailable");

  const earliest = findEarliestIntersectingOccurrence(occurrences, unreadMatchSub);
  if (earliest === undefined) return reject("match_outside_message_occurrence");

  const { occurrence, overlapStart, overlapEnd } = earliest;
  const unreadOccSpan = subtractIntervals({ start: occurrence.start_byte, end: occurrence.end_byte }, delivered)
    .find((sub) => overlapStart >= sub.start && overlapStart < sub.end);
  if (unreadOccSpan === undefined) return reject("match_outside_unread_occurrence");

  const canTryFragment =
    (acceptedFragmentsByRoot.get(rootKey) ?? 0) === 0 &&
    tracker.remainingRowBytes > 0 &&
    tracker.remainingEnvelopeBytes > 0;
  let sourceWindow = readMatchSourceWindow({
    entry,
    occUnreadStart: unreadOccSpan.start,
    occUnreadEnd: unreadOccSpan.end,
    overlapStart,
    overlapEnd,
    wantInlineFragment: canTryFragment,
    request,
    tracker,
    onWork: params.onWork
  });
  const verifiedOccSummary = {
    occurrence_id: occurrence.occurrence_id,
    start_byte: occurrence.start_byte,
    end_byte: occurrence.end_byte,
    recorded_role: occurrence.role
  };
  if (sourceWindow === undefined) return reject("source_read_unavailable", { verified_occurrence: verifiedOccSummary });

  let openAt = verifyOpenAtOffset({
    sourceWindow,
    occUnreadStart: unreadOccSpan.start,
    occUnreadEnd: unreadOccSpan.end,
    overlapStart,
    overlapEnd,
    delivered
  });
  // When the 64B-anchored inline read stops at a retained chunk boundary before `overlapStart`,
  // retry directly at `overlapStart` under the remaining allowance so chunk splits never drop `open_at`.
  if (
    openAt === undefined &&
    canTryFragment &&
    sourceWindow.content_start < overlapStart &&
    sourceWindow.content_end <= overlapStart
  ) {
    const directWindow = readMatchSourceWindow({
      entry,
      occUnreadStart: unreadOccSpan.start,
      occUnreadEnd: unreadOccSpan.end,
      overlapStart,
      overlapEnd,
      wantInlineFragment: canTryFragment,
      startAtOverlap: true,
      request,
      tracker,
      onWork: params.onWork
    });
    if (directWindow !== undefined) {
      sourceWindow = directWindow;
      openAt = verifyOpenAtOffset({
        sourceWindow,
        occUnreadStart: unreadOccSpan.start,
        occUnreadEnd: unreadOccSpan.end,
        overlapStart,
        overlapEnd,
        delivered
      });
    }
  }
  const readWindowSummary = {
    content_start: sourceWindow.content_start,
    content_end: sourceWindow.content_end,
    bytes_read: sourceWindow.content_end - sourceWindow.content_start
  };
  if (openAt === undefined) {
    return reject("open_at_unverified", { verified_occurrence: verifiedOccSummary, read_window: readWindowSummary });
  }

  const openAtFit = measureCandidateEnrichment({
    baseWire,
    candidateMap: { ...enrichmentByEntryKey, [entryKey]: { open_at: openAt } },
    fragBytes: 0,
    tracker
  });
  if (!openAtFit.fits) {
    return reject(`open_at:${openAtFit.reason}`, { verified_occurrence: verifiedOccSummary, read_window: readWindowSummary });
  }

  const triedCaps: number[] = [];
  const rejectedReasons: string[] = [];
  let accepted: PassageItemEnrichmentFragment | undefined;
  if (canTryFragment) {
    accepted = fitInlineFragmentLadder({
      entryKey,
      occStart: Math.max(unreadOccSpan.start, sourceWindow.content_start),
      occEnd: Math.min(unreadOccSpan.end, sourceWindow.content_end),
      openAt,
      match,
      role: occurrence.role,
      sourceWindow,
      baseWire,
      enrichmentByEntryKey,
      tracker,
      triedCaps,
      rejectedReasons
    });
  }

  // Always retain the verified `open_at` through preparation so final fitting / refit can fall back
  // to the address when dropping fragments; public projection suppresses `open_at` while covered.
  if (accepted !== undefined) {
    enrichmentByEntryKey[entryKey] = {
      open_at: openAt,
      extra_fragments: [accepted]
    };
    deliveredByRoot.set(rootKey, mergeIntervals([...delivered, { start: accepted.start_byte, end: accepted.end_byte }]));
    if (accepted.content_complete === true) {
      completeEndByRoot.set(rootKey, Math.max(completeEnd ?? 0, accepted.end_byte));
    }
    acceptedFragmentsByRoot.set(rootKey, (acceptedFragmentsByRoot.get(rootKey) ?? 0) + 1);
  } else {
    enrichmentByEntryKey[entryKey] = { open_at: openAt };
    commitTrackerFit(tracker, openAtFit);
  }

  return {
    entry_key: entryKey,
    root_id: entry.target.root_id,
    match,
    base_span: { content_start: span.content_start, content_end: span.content_end },
    verified_occurrence: verifiedOccSummary,
    read_window: readWindowSummary,
    open_at: openAt,
    tried_caps: triedCaps,
    rejected_reasons: rejectedReasons,
    ...(accepted === undefined ? {} : {
      accepted_fragment: {
        start_byte: accepted.start_byte,
        end_byte: accepted.end_byte,
        bytes: accepted.end_byte - accepted.start_byte,
        text_sha256: fieldContractSha256(accepted.text),
        ...(accepted.content_complete === true ? { content_complete: true } : {})
      }
    })
  };
}

function fitInlineFragmentLadder(params: Readonly<{
  readonly entryKey: string;
  readonly occStart: number;
  readonly occEnd: number;
  readonly openAt: number;
  readonly match: Readonly<{ readonly start_byte: number; readonly end_byte: number }>;
  readonly role: string | null;
  readonly sourceWindow: ReadableSourceWindow;
  readonly baseWire: ReturnType<typeof encodeRecallPageResponse>;
  readonly enrichmentByEntryKey: Record<string, PassageItemEnrichment>;
  readonly tracker: BudgetTracker;
  readonly triedCaps: number[];
  readonly rejectedReasons: string[];
}>): PassageItemEnrichmentFragment | undefined {
  const { entryKey, occStart, occEnd, openAt, match, role, sourceWindow, baseWire, enrichmentByEntryKey, tracker, triedCaps, rejectedReasons } = params;
  if (occEnd <= occStart || openAt < occStart || openAt >= occEnd) return undefined;
  const contentBuf = Buffer.from(sourceWindow.content, "utf8");
  for (const cap of PASSAGE_FRAGMENT_CAP_LADDER) {
    triedCaps.push(cap);
    const fragment = sliceOccurrenceFragment({
      contentStart: sourceWindow.content_start,
      contentBuf,
      occStart,
      occEnd,
      openAt,
      match,
      cap,
      role,
      windowComplete: sourceWindow.content_complete === true
    });
    if (fragment === undefined) {
      rejectedReasons.push(`cap_${cap}:no_new_matched_bytes`);
      continue;
    }
    const candidateMap: Record<string, PassageItemEnrichment> = {
      ...enrichmentByEntryKey,
      [entryKey]: {
        open_at: openAt,
        extra_fragments: [fragment]
      }
    };
    const measured = measureCandidateEnrichment({
      baseWire,
      candidateMap,
      fragBytes: fragment.end_byte - fragment.start_byte,
      tracker
    });
    if (!measured.fits) {
      rejectedReasons.push(`cap_${cap}:${measured.reason}`);
      continue;
    }
    commitTrackerFit(tracker, measured);
    return fragment;
  }
  return undefined;
}
