import {
  indexEntryCacheKey,
  projectPassageRecallResponse,
  renderPassageRecallText,
  type IndexEntry,
  type SourceDeliveredSpan
} from "@do-soul/alaya-protocol";

type ProjectPassageRecallOptions = NonNullable<Parameters<typeof projectPassageRecallResponse>[1]>;
export type PassageItemEnrichment = NonNullable<ProjectPassageRecallOptions["enrichmentByEntryKey"]>[string];
type PassageItemEnrichmentFragment = NonNullable<PassageItemEnrichment["extra_fragments"]>[number];
import type { SourceRootObserverRow } from "../conditional-field/observers/observe.js";
import { preparedDeliveryId } from "./index-continuation.js";
import { encodeIndexResults, encodeRecallPageResponse } from "./recall-page-encoding.js";
import { deliveryBudgetOf, type RecallPageFit } from "./recall-page-fit.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";

const PASSAGE_FRAGMENT_CAP_LADDER = [768, 384, 192, 96] as const;
const MATCH_ANCHOR_PREFIX_BYTES = 64;
const PROBE_BYTE_LIMIT = 64;
const MAX_OCCURRENCE_READ_BYTES = PASSAGE_FRAGMENT_CAP_LADDER[0] + MATCH_ANCHOR_PREFIX_BYTES;

type PassagePageEnrichmentAttempt = Readonly<{
  readonly entry_key: string;
  readonly root_id: string;
  readonly match: Readonly<{ readonly start_byte: number; readonly end_byte: number }>;
  readonly base_span: Readonly<{ readonly content_start: number; readonly content_end: number }>;
  readonly open_at?: number;
  readonly tried_caps: readonly number[];
  readonly rejected_reasons: readonly string[];
  readonly accepted_fragment?: Readonly<{ readonly start_byte: number; readonly end_byte: number; readonly bytes: number }>;
}>;

export type PassageEnrichmentCapture = Readonly<{
  readonly base_used_row_bytes: number;
  readonly base_envelope_bytes: number;
  readonly max_total_tokens: number;
  readonly max_encoded_bytes: number;
  readonly by_entry_key: Readonly<Record<string, PassageItemEnrichment>>;
  readonly attempts: readonly PassagePageEnrichmentAttempt[];
}>;

export type EnrichSettledPassageInput = Readonly<{
  readonly fitted: RecallPageFit;
  readonly request: ConditionalFieldRecallRequest;
  readonly requestDigest: string;
  readonly retentionBytes: number;
  readonly remainingWork: number;
  readonly remainingMemoryBytes: number;
  readonly onWork?: (work: Readonly<{ readonly native_visits: number; readonly native_bytes: number; readonly native_rows: number }>) => void;
}>;

type BudgetTracker = {
  remainingRowBytes: number;
  remainingEnvelopeBytes: number;
  basePassageJsonBytes: number;
  basePassageTextBytes: number;
  remainingWork: number;
  readonly maxEncodedBytes: number;
  readonly availableSourceMemory: number;
};

/** Compute verified `open_at` and additive 3B inline match excerpts without mutating settled base intervals or membership. */
export function enrichSettledPassagePage(input: EnrichSettledPassageInput): Readonly<{
  readonly enrichmentByEntryKey: Readonly<Record<string, PassageItemEnrichment>>;
  readonly capture: PassageEnrichmentCapture;
  readonly remainingWork: number;
}> {
  const { fitted, request, requestDigest } = input;
  const budget = deliveryBudgetOf(request);
  const baseResults = encodeIndexResults(fitted.index, fitted.previews, budget.max_total_tokens, fitted.metadata);
  const baseUsedRowBytes = baseResults.reduce((sum, row) => sum + row.budget_state.token_estimate, 0);
  const baseWire = encodeRecallPageResponse({
    delivery_id: `delivery_${preparedDeliveryId(requestDigest, fitted.index)}`,
    index: fitted.index,
    results: baseResults,
    active_constraints: request.governance?.constraints ?? [],
    active_constraints_count: request.governance?.total_count ?? null,
    active_constraints_completeness: request.governance?.completeness ?? "incomplete",
    degradation_reason: null
  });
  const basePassage = projectPassageRecallResponse(baseWire);
  const tracker: BudgetTracker = {
    remainingRowBytes: Math.max(0, budget.max_total_tokens - baseUsedRowBytes),
    remainingEnvelopeBytes: Math.max(0, budget.max_encoded_bytes - fitted.bytes),
    basePassageJsonBytes: Buffer.byteLength(JSON.stringify(basePassage), "utf8"),
    basePassageTextBytes: Buffer.byteLength(renderPassageRecallText(basePassage), "utf8"),
    remainingWork: Math.max(0, input.remainingWork),
    maxEncodedBytes: budget.max_encoded_bytes,
    availableSourceMemory: Math.max(0, input.remainingMemoryBytes - input.retentionBytes)
  };
  const enrichmentByEntryKey: Record<string, PassageItemEnrichment> = {};
  const attempts: PassagePageEnrichmentAttempt[] = [];
  for (let offset = 0; offset < fitted.index.entries.length; offset += 1) {
    const entry = fitted.index.entries[offset]!;
    const result = baseResults[offset];
    if (result === undefined || result.payload_available !== true) continue;
    const processed = processEntryForEnrichment({
      entry,
      fitted,
      request,
      baseWire,
      enrichmentByEntryKey,
      tracker,
      onWork: input.onWork
    });
    if (processed !== undefined) attempts.push(processed);
  }
  return {
    enrichmentByEntryKey,
    capture: {
      base_used_row_bytes: baseUsedRowBytes,
      base_envelope_bytes: fitted.bytes,
      max_total_tokens: budget.max_total_tokens,
      max_encoded_bytes: budget.max_encoded_bytes,
      by_entry_key: enrichmentByEntryKey,
      attempts
    },
    remainingWork: tracker.remainingWork
  };
}

function processEntryForEnrichment(params: Readonly<{
  readonly entry: IndexEntry;
  readonly fitted: RecallPageFit;
  readonly request: ConditionalFieldRecallRequest;
  readonly baseWire: ReturnType<typeof encodeRecallPageResponse>;
  readonly enrichmentByEntryKey: Record<string, PassageItemEnrichment>;
  readonly tracker: BudgetTracker;
  readonly onWork?: EnrichSettledPassageInput["onWork"];
}>): PassagePageEnrichmentAttempt | undefined {
  const { entry, fitted, request, baseWire, enrichmentByEntryKey, tracker } = params;
  if (entry.target.kind !== "source_evidence") return undefined;
  const span = entry.target.span;
  const match = entry.navigation?.location;
  if (span === undefined || match === undefined || match.end_byte <= match.start_byte) return undefined;
  const disjoint = match.end_byte <= span.content_start || match.start_byte >= span.content_end;
  if (!disjoint) return undefined;
  if (span.content_complete && match.start_byte >= span.content_end) return undefined;

  const entryKey = indexEntryCacheKey(entry);
  const meta = fitted.metadata[entryKey] ?? fitted.metadata[entry.target.root_id];
  const wantInlineFragment = tracker.remainingRowBytes > 0 && tracker.remainingEnvelopeBytes > 0;
  const sourceWindow = readMatchSourceWindow({
    entry,
    span,
    match,
    wantInlineFragment,
    request,
    tracker,
    onWork: params.onWork
  });
  const openAt = resolveVerifiedOpenAt({
    span,
    match,
    deliveryBoundaries: meta?.delivery_boundaries,
    sourceWindow
  });
  if (openAt === undefined) {
    return {
      entry_key: entryKey,
      root_id: entry.target.root_id,
      match,
      base_span: { content_start: span.content_start, content_end: span.content_end },
      tried_caps: [],
      rejected_reasons: ["open_at_unverified"]
    };
  }
  const triedCaps: number[] = [];
  const rejectedReasons: string[] = [];
  let accepted: PassageItemEnrichmentFragment | undefined;
  if (wantInlineFragment && hasReadableWindow(sourceWindow)) {
    const fittedFragment = fitInlineFragmentLadder({
      entryKey,
      span,
      match,
      openAt,
      sourceWindow,
      baseWire,
      enrichmentByEntryKey,
      tracker,
      triedCaps,
      rejectedReasons
    });
    accepted = fittedFragment;
  }
  const coveredOpenAt = accepted !== undefined && openAt >= accepted.start_byte && openAt < accepted.end_byte;
  if (accepted !== undefined || !coveredOpenAt) {
    enrichmentByEntryKey[entryKey] = {
      ...(coveredOpenAt ? {} : { open_at: openAt }),
      ...(accepted === undefined ? {} : { extra_fragments: [accepted] })
    };
  }
  return {
    entry_key: entryKey,
    root_id: entry.target.root_id,
    match,
    base_span: { content_start: span.content_start, content_end: span.content_end },
    ...(coveredOpenAt ? {} : { open_at: openAt }),
    tried_caps: triedCaps,
    rejected_reasons: rejectedReasons,
    ...(accepted === undefined ? {} : {
      accepted_fragment: {
        start_byte: accepted.start_byte,
        end_byte: accepted.end_byte,
        bytes: accepted.end_byte - accepted.start_byte
      }
    })
  };
}

function readMatchSourceWindow(params: Readonly<{
  readonly entry: IndexEntry;
  readonly span: SourceDeliveredSpan;
  readonly match: Readonly<{ readonly start_byte: number; readonly end_byte: number }>;
  readonly wantInlineFragment: boolean;
  readonly request: ConditionalFieldRecallRequest;
  readonly tracker: BudgetTracker;
  readonly onWork?: EnrichSettledPassageInput["onWork"];
}>): SourceRootObserverRow | undefined {
  const { entry, span, match, wantInlineFragment, request, tracker, onWork } = params;
  const reader = request.readers.sourceRoot;
  if (reader === undefined || entry.target.kind !== "source_evidence") return undefined;
  const metadataReserve = request.readers.sourceRootMetadataByteLimit ?? 0;
  const byteLimit = wantInlineFragment ? MAX_OCCURRENCE_READ_BYTES : PROBE_BYTE_LIMIT;
  if (tracker.remainingWork < 5 || tracker.availableSourceMemory <= metadataReserve) return undefined;
  const minBound = match.start_byte >= span.content_end ? span.content_end : 0;
  const desiredStart = wantInlineFragment
    ? Math.max(minBound, match.start_byte - MATCH_ANCHOR_PREFIX_BYTES)
    : match.start_byte;
  const maxEnd = match.end_byte <= span.content_start ? span.content_start : undefined;
  for (let delta = 0; delta <= 3; delta += 1) {
    const offset = desiredStart + delta;
    if (offset >= match.end_byte) break;
    if (maxEnd !== undefined && offset >= maxEnd) break;
    const boundedLimit = maxEnd === undefined ? byteLimit : Math.max(1, Math.min(byteLimit, maxEnd - offset));
    if (tracker.remainingWork < 5) break;
    const page = reader({
      purpose: "payload",
      workspaceId: request.workspace_id,
      rootKind: entry.target.root_kind,
      rootId: entry.target.root_id,
      revision: entry.target.source_version,
      digest: entry.target.content_digest,
      evidenceObjectId: entry.target.evidence_object_id,
      offset,
      byteLimit: boundedLimit,
      nativeByteLimit: tracker.availableSourceMemory,
      workLimit: Math.max(0, tracker.remainingWork - 2)
    });
    const visits = Math.max(1, page.nativeWork ?? page.rowsRead);
    tracker.remainingWork = Math.max(0, tracker.remainingWork - visits - 2);
    onWork?.({ native_visits: visits, native_bytes: page.bytesRead + (page.metadataBytes ?? 0), native_rows: page.rowsRead });
    if (!page.unavailable && page.row !== null) return page.row;
    if (page.resourceLimited) return undefined;
  }
  return undefined;
}

function hasReadableWindow(
  row: SourceRootObserverRow | undefined
): row is SourceRootObserverRow & Readonly<{
  readonly content: string;
  readonly content_start: number;
  readonly content_end: number;
}> {
  return (
    row !== undefined &&
    row.content !== undefined &&
    row.content_start !== undefined &&
    row.content_end !== undefined &&
    row.content_end > row.content_start
  );
}

function resolveVerifiedOpenAt(params: Readonly<{
  readonly span: SourceDeliveredSpan;
  readonly match: Readonly<{ readonly start_byte: number; readonly end_byte: number }>;
  readonly deliveryBoundaries: unknown;
  readonly sourceWindow: SourceRootObserverRow | undefined;
}>): number | undefined {
  const { span, match, sourceWindow } = params;
  if (sourceWindow !== undefined) {
    if (!hasReadableWindow(sourceWindow)) {
      return undefined;
    }
    const buf = Buffer.from(sourceWindow.content, "utf8");
    const relStart = Math.max(0, match.start_byte - sourceWindow.content_start);
    if (relStart >= buf.length) return undefined;
    const validRel = snapForwardUtf8(buf, relStart);
    const candidate = sourceWindow.content_start + validRel;
    if (candidate >= match.end_byte) return undefined;
    if (candidate >= span.content_start && candidate < span.content_end) return undefined;
    if (span.content_complete && candidate >= span.content_end) return undefined;
    return candidate;
  }
  const boundaries = params.deliveryBoundaries as
    | { readonly status: "available"; readonly spans: readonly { readonly end_offset: number }[]; readonly first_end_offset?: number }
    | { readonly status: "unavailable" }
    | undefined;
  if (boundaries?.status !== "available") return undefined;
  if (match.start_byte >= span.content_end) {
    const hasForwardBoundary = (boundaries.first_end_offset !== undefined && match.start_byte < boundaries.first_end_offset)
      || boundaries.spans.some((s) => s.end_offset > match.start_byte);
    return hasForwardBoundary ? match.start_byte : undefined;
  }
  if (match.end_byte <= span.content_start) {
    return boundaries.spans.some((s) => s.end_offset === match.start_byte) ? match.start_byte : undefined;
  }
  return undefined;
}

type ReadableSourceWindow = SourceRootObserverRow & Readonly<{
  readonly content: string;
  readonly content_start: number;
  readonly content_end: number;
}>;

function fitInlineFragmentLadder(params: Readonly<{
  readonly entryKey: string;
  readonly span: SourceDeliveredSpan;
  readonly match: Readonly<{ readonly start_byte: number; readonly end_byte: number }>;
  readonly openAt: number;
  readonly sourceWindow: ReadableSourceWindow;
  readonly baseWire: ReturnType<typeof encodeRecallPageResponse>;
  readonly enrichmentByEntryKey: Record<string, PassageItemEnrichment>;
  readonly tracker: BudgetTracker;
  readonly triedCaps: number[];
  readonly rejectedReasons: string[];
}>): PassageItemEnrichmentFragment | undefined {
  const { entryKey, span, match, openAt, sourceWindow, baseWire, enrichmentByEntryKey, tracker, triedCaps, rejectedReasons } = params;
  const contentBuf = Buffer.from(sourceWindow.content, "utf8");
  const { occStart, occEnd } = resolveContainingOccurrence(sourceWindow, span, match, openAt);
  if (occEnd <= occStart || openAt < occStart || openAt >= occEnd) return undefined;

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
      role: sourceWindow.role
    });
    if (fragment === undefined) {
      rejectedReasons.push(`cap_${cap}:no_new_matched_bytes`);
      continue;
    }
    const coveredOpenAt = openAt >= fragment.start_byte && openAt < fragment.end_byte;
    const candidateMap: Record<string, PassageItemEnrichment> = {
      ...enrichmentByEntryKey,
      [entryKey]: {
        ...(coveredOpenAt ? {} : { open_at: openAt }),
        extra_fragments: [fragment]
      }
    };
    const candidatePassage = projectPassageRecallResponse(baseWire, { enrichmentByEntryKey: candidateMap });
    const candidateJsonBytes = Buffer.byteLength(JSON.stringify(candidatePassage), "utf8");
    const candidateTextBytes = Buffer.byteLength(renderPassageRecallText(candidatePassage), "utf8");
    const jsonDelta = Math.max(0, candidateJsonBytes - tracker.basePassageJsonBytes);
    const textDelta = Math.max(0, candidateTextBytes - tracker.basePassageTextBytes);
    const fragBytes = fragment.end_byte - fragment.start_byte;
    const rowCharge = Math.max(fragBytes, jsonDelta);
    const envelopeDelta = Math.max(jsonDelta, textDelta);
    if (rowCharge > tracker.remainingRowBytes) {
      rejectedReasons.push(`cap_${cap}:row_budget_exceeded`);
      continue;
    }
    if (
      envelopeDelta > tracker.remainingEnvelopeBytes ||
      candidateJsonBytes > tracker.maxEncodedBytes ||
      candidateTextBytes > tracker.maxEncodedBytes
    ) {
      rejectedReasons.push(`cap_${cap}:envelope_budget_exceeded`);
      continue;
    }
    tracker.remainingRowBytes -= rowCharge;
    tracker.remainingEnvelopeBytes -= envelopeDelta;
    tracker.basePassageJsonBytes = candidateJsonBytes;
    tracker.basePassageTextBytes = candidateTextBytes;
    return fragment;
  }
  return undefined;
}

function resolveContainingOccurrence(
  sourceWindow: ReadableSourceWindow,
  span: SourceDeliveredSpan,
  match: Readonly<{ readonly start_byte: number; readonly end_byte: number }>,
  openAt: number
): Readonly<{ readonly occStart: number; readonly occEnd: number }> {
  const minFloor = match.start_byte >= span.content_end ? span.content_end : 0;
  const maxCeil = match.end_byte <= span.content_start
    ? Math.min(sourceWindow.content_end, span.content_start)
    : sourceWindow.content_end;
  let occStart = Math.max(sourceWindow.content_start, minFloor);
  let occEnd = maxCeil;
  const boundaries = sourceWindow.delivery_boundaries;
  if (boundaries?.status === "available") {
    const unitSpans = boundaries.spans.some((s) => s.purpose === "message")
      ? boundaries.spans.filter((s) => s.purpose === "message")
      : boundaries.spans.filter((s) => s.purpose === "line");
    for (const s of unitSpans) {
      if (s.end_offset <= openAt && s.end_offset > occStart) occStart = s.end_offset;
      if (s.end_offset > openAt && s.end_offset < occEnd) occEnd = s.end_offset;
    }
    if (boundaries.first_end_offset !== undefined && boundaries.first_end_offset > openAt && boundaries.first_end_offset < occEnd) {
      occEnd = boundaries.first_end_offset;
    }
  }
  return { occStart, occEnd };
}

function sliceOccurrenceFragment(params: Readonly<{
  readonly contentStart: number;
  readonly contentBuf: Buffer;
  readonly occStart: number;
  readonly occEnd: number;
  readonly openAt: number;
  readonly match: Readonly<{ readonly start_byte: number; readonly end_byte: number }>;
  readonly cap: number;
  readonly role?: string;
}>): PassageItemEnrichmentFragment | undefined {
  const { contentStart, contentBuf, occStart, occEnd, openAt, match, cap, role } = params;
  const matchEndInOcc = Math.min(occEnd, match.end_byte);
  const matchLen = matchEndInOcc - openAt;
  let rawStart: number;
  if (matchLen <= cap) {
    const anchored = Math.max(occStart, openAt - MATCH_ANCHOR_PREFIX_BYTES);
    rawStart = matchEndInOcc - anchored > cap ? Math.max(occStart, Math.min(openAt, matchEndInOcc - cap)) : anchored;
  } else {
    rawStart = openAt;
  }
  const relStart = snapForwardUtf8(contentBuf, Math.max(0, rawStart - contentStart));
  const winStart = contentStart + relStart;
  if (winStart < occStart || winStart >= occEnd || winStart > openAt) return undefined;
  const maxRelEnd = Math.min(contentBuf.length, occEnd - contentStart, relStart + cap);
  const relEnd = snapBackwardUtf8(contentBuf, maxRelEnd);
  const winEnd = contentStart + relEnd;
  if (winEnd <= winStart) return undefined;
  const newMatchedBytes = Math.max(0, Math.min(winEnd, match.end_byte) - Math.max(winStart, match.start_byte));
  if (newMatchedBytes <= 0) return undefined;
  const text = contentBuf.subarray(relStart, relEnd).toString("utf8");
  if (Buffer.byteLength(text, "utf8") !== winEnd - winStart) return undefined;
  return {
    start_byte: winStart,
    end_byte: winEnd,
    text,
    ...(role === undefined || winStart !== occStart ? {} : { recorded_role: role })
  };
}

function snapForwardUtf8(buf: Buffer, offset: number): number {
  let cursor = Math.max(0, offset);
  while (cursor < buf.length && (buf[cursor]! & 0xc0) === 0x80) cursor += 1;
  return cursor;
}

function snapBackwardUtf8(buf: Buffer, offset: number): number {
  if (offset <= 0) return 0;
  let cursor = Math.min(buf.length, offset);
  while (cursor > 0 && (buf[cursor]! & 0xc0) === 0x80) cursor -= 1;
  return cursor;
}
