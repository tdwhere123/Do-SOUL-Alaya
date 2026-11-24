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
  type ByteInterval,
  type MatchWindowBounds,
  type PassageWorkReporter,
  type ReadableSourceWindow,
  type VerifiedMessageOccurrence
} from "./passage-match-intervals.js";
import {
  canTryPassageFragment,
  chargePassageCaptureFraming,
  commitTrackerFit,
  createPassageBudgetTracker,
  encodePassageBase,
  measureCandidateEnrichment,
  type BudgetTracker
} from "./passage-match-budget.js";
import type {
  PassageEnrichmentCapture,
  PassageItemEnrichment,
  PassageItemEnrichmentFragment,
  PassagePageEnrichmentAttempt
} from "./passage-match-replay.js";

export type { PassageEnrichmentCapture, PassageItemEnrichment };

export type PassageEnrichmentRequest = Pick<ConditionalFieldRecallRequest,
  "budget" | "requested_budget" | "delivery_budget" | "governance" | "workspace_id" | "authorized_scopes" | "readers">;

export type EnrichSettledPassageInput = Readonly<{
  readonly fitted: RecallPageFit;
  readonly request: PassageEnrichmentRequest;
  readonly requestDigest: string;
  readonly retentionBytes: number;
  readonly releasableSourceBytes?: number;
  readonly remainingWork: number;
  readonly remainingMemoryBytes: number;
  readonly firstRecordedMessageOnly?: boolean;
  readonly observeCapture?: boolean;
  /** Replay can refuse an impossible claimed window before the producer hydrates it. */
  readonly admitSourceRead?: (entryKey: string, bounds: MatchWindowBounds) => boolean;
  readonly onWork?: PassageWorkReporter;
}>;

/** Compute verified `open_at` and additive 3B inline match excerpts without mutating settled base intervals or membership. */
export function enrichSettledPassagePage(input: EnrichSettledPassageInput): Readonly<{
  readonly enrichmentByEntryKey: Readonly<Record<string, PassageItemEnrichment>>;
  readonly retentionBytes: number;
  readonly capture: PassageEnrichmentCapture | undefined;
  readonly remainingWork: number;
}> {
  const { fitted, request, requestDigest } = input;
  const work = { remainingWork: Math.max(0, input.remainingWork), onWork: input.onWork };
  const observeCapture = input.observeCapture === true;
  const firstRecordedMessageOnly = input.firstRecordedMessageOnly === true;
  let base;
  try { base = encodePassageBase(fitted, request, requestDigest, firstRecordedMessageOnly, work); }
  catch { /* Preserve the settled base and the work already charged to enrichment. */ }
  if (base === undefined) {
    return { enrichmentByEntryKey: {}, retentionBytes: 0, capture: undefined, remainingWork: work.remainingWork };
  }
  const availableRetentionBytes = Math.max(
    0,
    input.remainingMemoryBytes + (input.releasableSourceBytes ?? 0) - input.retentionBytes
  );
  const tracker = createPassageBudgetTracker({
    maxTotalTokens: base.budget.max_total_tokens,
    maxEncodedBytes: base.budget.max_encoded_bytes,
    baseUsedRowBytes: base.baseUsedRowBytes,
    basePassageJsonBytes: base.basePassageJsonBytes,
    basePassageTextBytes: base.basePassageTextBytes,
    work,
    baseWireBytes: fitted.bytes,
    availableSourceMemory: Math.max(0, input.remainingMemoryBytes - input.retentionBytes),
    availableRetentionBytes
  });
  const enrichmentByEntryKey: Record<string, PassageItemEnrichment> = {};
  const attempts: UnhashedAttempt[] = [];
  const rootIntervals = collectDeliveredIntervalsByRoot(fitted.index.entries, base.baseResults);
  const acceptedFragmentsByRoot = new Set<string>();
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
        admitSourceRead: input.admitSourceRead,
        onWork: input.onWork
      });
      if (observeCapture && attempt !== undefined) attempts.push(attempt);
    }
  } catch {
    // Any unexpected error falls back cleanly to the valid settled base.
    for (const key of Object.keys(enrichmentByEntryKey)) delete enrichmentByEntryKey[key];
    attempts.length = 0;
    tracker.basePassageJsonBytes = base.basePassageJsonBytes;
    tracker.basePassageTextBytes = base.basePassageTextBytes;
    tracker.retainedEnrichmentBytes = 0;
  }

  let capture: PassageEnrichmentCapture | undefined;
  if (observeCapture && chargePassageCaptureFraming(tracker, fitted.index.entries.length, attempts.length)) {
    try {
      capture = buildPassageEnrichmentCapture({ fitted, base, input, firstRecordedMessageOnly, enrichmentByEntryKey, attempts, tracker });
    } catch { /* Diagnostic capture cannot change the prepared delivery. */ }
  }
  return {
    enrichmentByEntryKey,
    retentionBytes: tracker.retainedEnrichmentBytes,
    capture,
    remainingWork: tracker.remainingWork
  };
}

type UnhashedAttempt = Omit<PassagePageEnrichmentAttempt, "accepted_fragment"> & Readonly<{
  readonly accepted_fragment?: Omit<NonNullable<PassagePageEnrichmentAttempt["accepted_fragment"]>, "text_sha256">;
}>;

function safeProcessEntry(params: Parameters<typeof processEntryForEnrichment>[0]): UnhashedAttempt | undefined {
  try {
    return processEntryForEnrichment(params);
  } catch {
    return undefined;
  }
}

function buildPassageEnrichmentCapture(params: Readonly<{
  readonly fitted: RecallPageFit;
  readonly base: NonNullable<ReturnType<typeof encodePassageBase>>;
  readonly input: EnrichSettledPassageInput;
  readonly firstRecordedMessageOnly: boolean;
  readonly enrichmentByEntryKey: Record<string, PassageItemEnrichment>;
  readonly attempts: UnhashedAttempt[];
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
      retention_bytes: input.retentionBytes,
      releasable_source_bytes: input.releasableSourceBytes ?? 0
    },
    by_entry_key: structuredClone(enrichmentByEntryKey),
    spent_work: input.remainingWork - tracker.remainingWork,
    attempts: attempts.map(({ accepted_fragment, ...attempt }) => accepted_fragment === undefined ? attempt : {
      ...attempt,
      accepted_fragment: {
        ...accepted_fragment,
        text_sha256: fieldContractSha256(enrichmentByEntryKey[attempt.entry_key]!.extra_fragments![0]!.text)
      }
    }),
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
  readonly request: PassageEnrichmentRequest;
  readonly baseWire: ReturnType<typeof encodeRecallPageResponse>;
  readonly enrichmentByEntryKey: Record<string, PassageItemEnrichment>;
  readonly tracker: BudgetTracker;
  readonly deliveredByRoot: Map<string, ByteInterval[]>;
  readonly completeEndByRoot: Map<string, number>;
  readonly acceptedFragmentsByRoot: Set<string>;
  readonly inventoryCache: Map<string, readonly VerifiedMessageOccurrence[] | null>;
  readonly admitSourceRead?: EnrichSettledPassageInput["admitSourceRead"];
  readonly onWork?: PassageWorkReporter;
}>): UnhashedAttempt | undefined {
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

  const canTryFragment = canTryPassageFragment(tracker, acceptedFragmentsByRoot, rootKey);
  const bounds = {
    occUnreadStart: unreadOccSpan.start,
    occUnreadEnd: unreadOccSpan.end,
    overlapStart,
    overlapEnd,
    wantInlineFragment: canTryFragment,
    delivered
  };
  if (params.admitSourceRead?.(entryKey, bounds) === false) return undefined;
  const read = readMatchSourceWindow({
    ...bounds,
    entry,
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
  if (read === undefined) return reject("source_read_unavailable", { verified_occurrence: verifiedOccSummary });
  const { sourceWindow, openAt } = read;
  const readWindowSummary = {
    content_start: sourceWindow.content_start,
    content_end: sourceWindow.content_end,
    bytes_read: sourceWindow.content_end - sourceWindow.content_start
  };
  const rejection = {
    verified_occurrence: verifiedOccSummary,
    read_window: { ...readWindowSummary, ...(canTryFragment ? { rejected_inline_read: true as const } : {}) }
  };
  if (openAt === undefined) {
    return reject("open_at_unverified", rejection);
  }

  const openAtFit = measureCandidateEnrichment({
    baseWire,
    candidateMap: { ...enrichmentByEntryKey, [entryKey]: { open_at: openAt } },
    fragBytes: 0,
    tracker
  });
  if (!openAtFit.fits) {
    return reject(`open_at:${openAtFit.reason}`, rejection);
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
    acceptedFragmentsByRoot.add(rootKey);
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
      if (measured.reason === "framing_work_exhausted") break;
      continue;
    }
    commitTrackerFit(tracker, measured);
    return fragment;
  }
  return undefined;
}
