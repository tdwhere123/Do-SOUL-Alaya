import {
  sourceIndexEntry,
  sourceRecallTarget,
  type GroundedDifferenceEdge,
  type GroundedEqualityEdge,
  type GroundedObservation,
  type GuardConstraint,
  type IndexEntry,
  type IssuedSpanEntry,
  type SourceEvidenceRootKind
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import { sourceObservationRowEligible } from "../conditional-field/observers/observation-admission.js";
import type { SourceRootObserverRow } from "../conditional-field/observers/observe-ports.js";
import { sourceFactsSatisfyFilters } from "../conditional-field/query/ordinary-language.js";
import { mergePinnedByteRuns, observationOperandSpans, observationSpanMatchesPin, versionedPinKey } from "../observation/physical-interval-coverage.js";
import { sourceMetadataFrom } from "./index-payload.js";
import type { PassageItemEnrichment } from "./passage-match-enrichment.js";
import { consumerSupportsSourceEvidence } from "./recall-consumer-compatibility.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import type { RequestCostLedger } from "./request-cost-ledger.js";

export type ExtraFragment = NonNullable<PassageItemEnrichment["extra_fragments"]>[number];

export type PoolSlot = {
  entry: IndexEntry;
  preview: string;
  start_byte: number;
  end_byte: number;
  retained_extent: "body" | "excerpt" | "gist";
  content_complete: boolean;
  original_complete: boolean;
  metadata?: RecallSourceMetadata;
  extra_fragments?: ExtraFragment[];
};

type ByteInterval = Readonly<{ start_byte: number; end_byte: number }>;
type PinTarget = Readonly<{ root_id: string; source_version: string; content_digest: string; pinKey: string }>;

const MAX_WINDOWS_PER_PIN = 8;

/** Computes remaining work budget on RequestCostLedger from budgeted work minus spent phases and field work. */
export function remainingRequestWorkUnits(input: ConditionalFieldRecallRequest, cost: RequestCostLedger): number {
  const snapshot = cost.snapshot();
  const phaseSpent = Object.values(snapshot.phases).reduce((sum, ph) => sum + (ph?.budget_work ?? 0), 0);
  const spent = Math.max(phaseSpent, cost.totalBudgetWork() ?? 0);
  return Math.max(0, input.budget.work_units - Math.trunc(spent));
}

export function availableLoopWork(input: ConditionalFieldRecallRequest, cost: RequestCostLedger, finalizationReserve: number): number {
  return Math.max(0, remainingRequestWorkUnits(input, cost) - Math.max(0, finalizationReserve));
}

export function remainingLoopMemoryBytes(
  input: ConditionalFieldRecallRequest,
  cost: RequestCostLedger,
  releasedPreLoopNativeBytes = 0
): number {
  const snap = cost.snapshot();
  // Allocation totals record request history. Released allocations do not occupy the live field.
  return Math.max(
    0,
    input.budget.memory_bytes - Math.max(0, snap.native_bytes - releasedPreLoopNativeBytes) - snap.retained_bytes_current
  );
}

export function hydratedSourceRowEligible(
  input: ConditionalFieldRecallRequest,
  effectiveAsOf: string | undefined,
  row: SourceRootObserverRow
): boolean {
  if (input.result_kind_view === "memory_only" || !consumerSupportsSourceEvidence(input)) return false;
  if (input.source_id !== undefined && row.root_id !== input.source_id) return false;
  if ((input.claim_demands?.length ?? 0) > 0) return false;
  if (!sourceObservationRowEligible(input.authorized_scopes, effectiveAsOf, row)) return false;
  return sourceFactsSatisfyFilters(
    {
      ...(input.since === undefined ? {} : { since: input.since }),
      ...(input.until === undefined ? {} : { until: input.until }),
      ...(input.time_field === undefined ? {} : { time_field: input.time_field }),
      ...(input.dimension_filter === undefined ? {} : { dimension_filter: input.dimension_filter }),
      ...(input.domain_tag_filter === undefined ? {} : { domain_tag_filter: input.domain_tag_filter })
    },
    {
      root_kind: row.kind, event_time: row.event_time ?? null, content: row.content,
      content_complete: row.content_complete, original_complete: row.original_complete, content_start: row.content_start
    }
  ) === "true";
}

export function sourceEvidenceDisallowed(input: ConditionalFieldRecallRequest): boolean {
  return input.result_kind_view === "memory_only" || !consumerSupportsSourceEvidence(input) || (input.claim_demands?.length ?? 0) > 0;
}

export function chargedPageBytes(page: Readonly<{ bytesRead: number; metadataBytes?: number; nativeBytes?: number }>): number {
  return Math.max(page.bytesRead + (page.metadataBytes ?? 0), page.nativeBytes ?? 0);
}

export function chargePayloadWork(
  cost: RequestCostLedger, work: number, rowsRead: number, bytesRead: number, nativeVisits = work
): void {
  cost.add("payload", { budget_work: work, native_visits: nativeVisits, native_rows: rowsRead, native_bytes: bytesRead });
  if (work > 0) cost.addFieldBudgetWork(work);
}

/** Returns the largest byte offset <= maxBytes on a UTF-8 codepoint boundary. */
function sliceUtf8BufferEnd(buf: Buffer, maxBytes: number): number {
  if (maxBytes <= 0) return 0;
  if (buf.length <= maxBytes) return buf.length;
  let end = maxBytes;
  while (end > 0 && (buf[end]! & 0xc0) === 0x80) end -= 1;
  return end;
}

function updateSlotSpanTarget(slot: PoolSlot, startByte: number, endByte: number, complete: boolean): void {
  slot.start_byte = startByte;
  slot.end_byte = endByte;
  slot.content_complete = complete;
  if (slot.entry.target.kind === "source_evidence") {
    slot.entry = {
      ...slot.entry,
      target: sourceRecallTarget({
        ...slot.entry.target,
        span: {
          content_start: startByte, content_end: endByte, retained_extent: slot.retained_extent,
          content_complete: slot.content_complete, original_complete: slot.original_complete
        }
      })
    };
  }
}

/** Merges a verified UTF-8 chunk into an existing pool slot, expanding contiguously or adding an extra fragment. */
export function mergeChunkIntoSlot(
  slot: PoolSlot, chunkStart: number, chunkEnd: number, chunkText: string, chunkComplete: boolean, role: string | undefined, budgetMaxTokens: number
): number {
  const incomingBytes = Buffer.from(chunkText, "utf8");
  if (chunkEnd <= chunkStart || incomingBytes.length !== chunkEnd - chunkStart) {
    throw new CoreError("CONFLICT", "Invalid byte span dimensions in observation slice");
  }
  const existingFragments = [
    { start_byte: slot.start_byte, end_byte: slot.end_byte, bytes: Buffer.from(slot.preview, "utf8") },
    ...(slot.extra_fragments ?? []).map((f) => ({
      start_byte: f.start_byte, end_byte: f.end_byte, bytes: Buffer.from(f.text, "utf8")
    }))
  ];
  const mergedRuns = mergePinnedByteRuns([...existingFragments, { start_byte: chunkStart, end_byte: chunkEnd, bytes: incomingBytes }]);
  if (mergedRuns === undefined) {
    throw new CoreError("CONFLICT", "Conflicting overlapping byte slices under pinned source");
  }
  const prevSpan = slot.end_byte - slot.start_byte;
  if (chunkStart <= slot.end_byte && chunkEnd >= slot.start_byte && Math.max(slot.end_byte, chunkEnd) - Math.min(slot.start_byte, chunkStart) <= budgetMaxTokens) {
    const newStart = Math.min(slot.start_byte, chunkStart);
    const newEnd = Math.max(slot.end_byte, chunkEnd);
    const contiguous = mergedRuns.find((run) => run.start_byte <= newStart && run.end_byte >= newEnd);
    if (contiguous !== undefined && contiguous.bytes.length <= budgetMaxTokens) {
      slot.preview = contiguous.bytes.toString("utf8");
      updateSlotSpanTarget(slot, contiguous.start_byte, contiguous.end_byte, slot.content_complete || chunkComplete);
      if (slot.extra_fragments !== undefined) {
        slot.extra_fragments = slot.extra_fragments.filter(
          (f) => f.start_byte < contiguous.start_byte || f.end_byte > contiguous.end_byte
        );
        if (slot.extra_fragments.length === 0) delete slot.extra_fragments;
      }
      return Math.max(0, (contiguous.end_byte - contiguous.start_byte) - prevSpan);
    }
  }
  const existing = slot.extra_fragments ?? [];
  const mergedExtra = mergedRuns.find(
    (run) => run.start_byte <= chunkStart && run.end_byte >= chunkEnd &&
      (run.start_byte !== slot.start_byte || run.end_byte !== slot.end_byte) && run.bytes.length <= budgetMaxTokens
  );
  if (mergedExtra !== undefined) {
    const absorbed = existing.filter((f) => f.start_byte >= mergedExtra.start_byte && f.end_byte <= mergedExtra.end_byte);
    const kept = existing.filter((f) => f.start_byte < mergedExtra.start_byte || f.end_byte > mergedExtra.end_byte);
    const alreadyExact = existing.some((f) => f.start_byte === mergedExtra.start_byte && f.end_byte === mergedExtra.end_byte);
    if (!alreadyExact) {
      const mergedRole = role ?? absorbed.find((f) => f.recorded_role !== undefined)?.recorded_role;
      const mergedComplete = chunkComplete || absorbed.some((f) => f.content_complete === true);
      slot.extra_fragments = [...kept, {
        start_byte: mergedExtra.start_byte,
        end_byte: mergedExtra.end_byte,
        text: mergedExtra.bytes.toString("utf8"),
        content_complete: mergedComplete,
        ...(mergedRole === undefined ? {} : { recorded_role: mergedRole })
      }];
      const prevFragBytes = absorbed.reduce((s, f) => s + Math.max(0, f.end_byte - f.start_byte), 0);
      return Math.max(0, mergedExtra.bytes.length - prevFragBytes);
    }
    return 0;
  }
  if (!existing.some((f) => f.start_byte <= chunkStart && f.end_byte >= chunkEnd)) {
    slot.extra_fragments = [...existing, {
      start_byte: chunkStart, end_byte: chunkEnd, text: chunkText, content_complete: chunkComplete,
      ...(role === undefined ? {} : { recorded_role: role })
    }];
    return Math.max(0, chunkEnd - chunkStart);
  }
  return 0;
}

function extractBoundedRowChunk(
  row: SourceRootObserverRow,
  requestedOffset: number,
  budgetMaxTokens: number
): Readonly<{ chunkStart: number; chunkEnd: number; chunkText: string; isComplete: boolean }> {
  const content = row.content ?? "";
  const buf = Buffer.from(content, "utf8");
  const rowStart = row.content_start ?? 0;
  const rowEnd = row.content_end ?? (rowStart + buf.length);
  if (buf.length <= budgetMaxTokens) {
    return { chunkStart: rowStart, chunkEnd: rowEnd, chunkText: content, isComplete: row.content_complete !== false };
  }
  let relStart = requestedOffset > rowStart && requestedOffset < rowEnd ? Math.min(buf.length, requestedOffset - rowStart) : 0;
  while (relStart > 0 && (buf[relStart]! & 0xc0) === 0x80) relStart -= 1;
  const relEnd = sliceUtf8BufferEnd(buf, Math.min(buf.length, relStart + budgetMaxTokens));
  const useRelStart = relEnd > relStart ? relStart : 0;
  const useRelEnd = relEnd > relStart ? relEnd : sliceUtf8BufferEnd(buf, budgetMaxTokens);
  const chunkText = buf.subarray(useRelStart, useRelEnd).toString("utf8");
  const chunkStart = rowStart + useRelStart;
  const chunkBytes = Buffer.byteLength(chunkText, "utf8");
  const isFullRow = useRelStart === 0 && useRelEnd === buf.length;
  const chunkEnd = isFullRow ? rowEnd : chunkStart + chunkBytes;
  return { chunkStart, chunkEnd, chunkText, isComplete: isFullRow && row.content_complete !== false };
}

/** Inserts or updates a hydrated source row into the observation pool at UTF-8 codepoint boundaries. */
export function upsertHydratedRowIntoPool(
  input: ConditionalFieldRecallRequest,
  pool: Readonly<{ byRoot: Map<string, PoolSlot>; templateEntry?: IndexEntry }>,
  row: SourceRootObserverRow,
  budgetMaxTokens: number, requestedOffset = 0, maxChunkBytes = budgetMaxTokens
): number {
  const { chunkStart, chunkEnd, chunkText, isComplete } = extractBoundedRowChunk(row, requestedOffset, maxChunkBytes);
  const existing = pool.byRoot.get(row.root_id);
  if (existing !== undefined) {
    if (existing.entry.target.kind === "source_evidence" &&
      (existing.entry.target.source_version !== row.revision || existing.entry.target.content_digest !== row.digest)) {
      throw new CoreError("CONFLICT", `Pin mismatch while hydrating root ${row.root_id}`);
    }
    return mergeChunkIntoSlot(existing, chunkStart, chunkEnd, chunkText, isComplete, row.role, budgetMaxTokens);
  }
  const entry = sourceIndexEntry({
    workspace_id: row.workspace_id, root_kind: row.kind, root_id: row.root_id,
    source_version: row.revision, content_digest: row.digest, evidence_object_id: row.evidence_object_id,
    association_milligrades: 500,
    ...(pool.templateEntry === undefined ? {} : {
      hypothesis_id: pool.templateEntry.hypothesis_id,
      program_state: pool.templateEntry.program_state,
      output_binding: pool.templateEntry.output_binding
    }),
    time_state: row.event_time ?? input.as_of
  });
  const target = entry.target;
  if (target.kind !== "source_evidence") return 0;
  const spannedEntry: IndexEntry = {
    ...entry,
    target: sourceRecallTarget({
      ...target,
      span: {
        content_start: chunkStart, content_end: chunkEnd,
        retained_extent: row.retained_extent ?? "body", content_complete: isComplete,
        original_complete: row.original_complete ?? true
      }
    })
  };
  pool.byRoot.set(row.root_id, {
    entry: spannedEntry, preview: chunkText, start_byte: chunkStart, end_byte: chunkEnd,
    retained_extent: row.retained_extent ?? "body", content_complete: isComplete,
    original_complete: row.original_complete ?? true, metadata: sourceMetadataFrom(row, input.as_of, row.kind)
  });
  return Math.max(0, chunkEnd - chunkStart);
}

function mergeByteIntervals(raw: readonly ByteInterval[]): ByteInterval[] {
  if (raw.length === 0) return [];
  const sorted = [...raw].sort((a, b) => a.start_byte - b.start_byte || a.end_byte - b.end_byte);
  const out: ByteInterval[] = [sorted[0]!];
  for (let i = 1; i < sorted.length; i += 1) {
    const next = sorted[i]!;
    const last = out[out.length - 1]!;
    if (next.start_byte <= last.end_byte) {
      if (next.end_byte > last.end_byte) out[out.length - 1] = { start_byte: last.start_byte, end_byte: next.end_byte };
    } else out.push(next);
  }
  return out;
}

function collectPinnedTargetsAndIntervals(
  input: ConditionalFieldRecallRequest,
  observations: readonly GroundedObservation[],
  equalityEdges: readonly GroundedEqualityEdge[],
  differenceEdges: readonly GroundedDifferenceEdge[],
  guardConstraints: readonly GuardConstraint[],
  pool: Readonly<{ byRoot: Map<string, PoolSlot> }>,
  excludedPins: ReadonlySet<string> | undefined,
  isPassage: boolean
): Readonly<{ targets: PinTarget[]; intervalsByPin: Map<string, ByteInterval[]> }> {
  const rawByPin = new Map<string, { target: PinTarget; intervals: ByteInterval[] }>();
  const addSpan = (sp: Pick<IssuedSpanEntry, "workspace_id" | "root_id" | "source_version" | "content_digest" | "abs_start" | "abs_end">): void => {
    if ((sp.workspace_id ?? input.workspace_id) !== input.workspace_id || (input.source_id !== undefined && sp.root_id !== input.source_id)) return;
    if (!Number.isSafeInteger(sp.abs_start) || !Number.isSafeInteger(sp.abs_end) || sp.abs_start < 0 || sp.abs_end <= sp.abs_start) return;
    const pinKey = versionedPinKey(sp, input.workspace_id);
    let entry = rawByPin.get(pinKey);
    if (entry === undefined) {
      entry = { target: { root_id: sp.root_id, source_version: sp.source_version, content_digest: sp.content_digest, pinKey }, intervals: [] };
      rawByPin.set(pinKey, entry);
    }
    entry.intervals.push({ start_byte: sp.abs_start, end_byte: sp.abs_end });
  };
  for (const obs of observations) {
    if (obs.workspace_id !== input.workspace_id) continue;
    for (const span of observationOperandSpans(obs)) {
      if (observationSpanMatchesPin(span, obs)) addSpan(span);
    }
  }
  for (const eq of equalityEdges) for (const sp of eq.supporting_spans) addSpan(sp);
  for (const df of differenceEdges) for (const sp of df.supporting_spans) addSpan(sp);
  for (const gc of guardConstraints) if (gc.provenance.kind === "source_witness") for (const sp of gc.provenance.supporting_spans) addSpan(sp);
  const maxTargets = Math.min(64, Math.max(16, input.budget.page_budget * 2));
  const targets: PinTarget[] = [];
  const intervalsByPin = new Map<string, ByteInterval[]>();
  for (const [pinKey, entry] of rawByPin) {
    const merged = mergeByteIntervals(entry.intervals);
    intervalsByPin.set(pinKey, merged);
    if (excludedPins?.has(pinKey) === true || uncoveredIntervalsForSlot(pool.byRoot.get(entry.target.root_id), merged, entry.target, isPassage).length === 0) continue;
    targets.push(entry.target);
    if (targets.length >= maxTargets) break;
  }
  return { targets, intervalsByPin };
}

function coveredRangesForSlot(
  slot: PoolSlot | undefined, target: Pick<PinTarget, "source_version" | "content_digest">, isPassage: boolean
): ByteInterval[] {
  if (slot === undefined || slot.entry.target.kind !== "source_evidence") return [];
  if (slot.entry.target.source_version !== target.source_version || slot.entry.target.content_digest !== target.content_digest) return [];
  const ranges: ByteInterval[] = [{ start_byte: slot.start_byte, end_byte: slot.content_complete ? Number.MAX_SAFE_INTEGER : slot.end_byte }];
  if (isPassage && slot.extra_fragments !== undefined) {
    for (const f of slot.extra_fragments) ranges.push({ start_byte: f.start_byte, end_byte: f.content_complete === true ? Number.MAX_SAFE_INTEGER : f.end_byte });
  }
  return mergeByteIntervals(ranges);
}

function subtractByteIntervals(required: readonly ByteInterval[], covered: readonly ByteInterval[]): ByteInterval[] {
  if (covered.length === 0) return [...required];
  const out: ByteInterval[] = [];
  for (const req of required) {
    let cur = req.start_byte;
    for (const c of covered) {
      if (c.end_byte <= cur) continue;
      if (c.start_byte >= req.end_byte) break;
      if (c.start_byte > cur) out.push({ start_byte: cur, end_byte: c.start_byte });
      cur = Math.max(cur, c.end_byte);
      if (cur >= req.end_byte) break;
    }
    if (cur < req.end_byte) out.push({ start_byte: cur, end_byte: req.end_byte });
  }
  return out;
}

function uncoveredIntervalsForSlot(
  slot: PoolSlot | undefined, required: readonly ByteInterval[], target: Pick<PinTarget, "source_version" | "content_digest">, isPassage: boolean
): ByteInterval[] {
  return subtractByteIntervals(required, coveredRangesForSlot(slot, target, isPassage));
}

function rewindowSlotForWitness(
  slot: PoolSlot,
  row: SourceRootObserverRow,
  asOf: string,
  chunk: Readonly<{ chunkStart: number; chunkEnd: number; chunkText: string; isComplete: boolean }>
): number {
  slot.preview = chunk.chunkText;
  updateSlotSpanTarget(slot, chunk.chunkStart, chunk.chunkEnd, chunk.isComplete);
  delete slot.extra_fragments;
  slot.metadata ??= sourceMetadataFrom(row, asOf, row.kind);
  return Math.max(1, chunk.chunkEnd - chunk.chunkStart);
}

function readPinnedRootWithFallback(
  params: Readonly<{
    input: ConditionalFieldRecallRequest; target: PinTarget; readOffset: number; budgetMaxTokens: number;
    maxChunkBytes: number; cost: RequestCostLedger; finalReserve: number; releasedPreLoopNativeBytes: number;
  }>
) {
  const { input, target, readOffset, budgetMaxTokens, maxChunkBytes, cost, finalReserve, releasedPreLoopNativeBytes } = params;
  const attempt = (rootKind: SourceEvidenceRootKind) => {
    const rem = availableLoopWork(input, cost, finalReserve);
    const remBytes = remainingLoopMemoryBytes(input, cost, releasedPreLoopNativeBytes);
    if (rem < 2 || remBytes < 1) return { hitResourceLimit: true as const, page: undefined };
    const page = input.readers.sourceRoot!({
      purpose: "payload", workspaceId: input.workspace_id, rootKind, rootId: target.root_id,
      revision: target.source_version, digest: target.content_digest, offset: readOffset,
      byteLimit: Math.min(16_384, maxChunkBytes, remBytes),
      nativeByteLimit: Math.min(remBytes, Math.min(32_768, Math.max(12_288, budgetMaxTokens * 2))),
      workLimit: rem - 1
    });
    const hasPrefix = !page.unavailable && page.row !== null && (page.row.content?.length ?? 0) > 0;
    const resourceLimited = page.resourceLimited === true && !page.unavailable;
    const work = hasPrefix || !resourceLimited ? Math.max(1, page.nativeWork ?? page.rowsRead) : Math.max(0, page.nativeWork ?? page.rowsRead);
    chargePayloadWork(cost, work, page.rowsRead, chargedPageBytes(page));
    return { hitResourceLimit: resourceLimited && !hasPrefix, page };
  };
  const primary = attempt("source_record");
  if (primary.hitResourceLimit || primary.page === undefined) return primary;
  if (primary.page.row === null && primary.page.resourceLimited !== true) return attempt("evidence_capsule");
  return primary;
}

/** Hydrates caller-submitted pinned observation, edge, and guard witness intervals across multi-window chunks. */
export function hydrateCallerPinnedObservations(params: Readonly<{
  input: ConditionalFieldRecallRequest; observations: readonly GroundedObservation[];
  equalityEdges?: readonly GroundedEqualityEdge[]; differenceEdges?: readonly GroundedDifferenceEdge[];
  guardConstraints?: readonly GuardConstraint[];
  pool: Readonly<{ byRoot: Map<string, PoolSlot>; templateEntry?: IndexEntry }>;
  budgetMaxTokens: number; cost: RequestCostLedger; finalReserve: number;
  effectiveAsOf: string | undefined; excludedPins?: ReadonlySet<string>; releasedPreLoopNativeBytes?: number;
}>): Readonly<{ addedRootIds: string[]; newlyCoveredBytes: number; hitResourceLimit: boolean }> {
  const {
    input, observations, equalityEdges = [], differenceEdges = [], guardConstraints = [],
    pool, budgetMaxTokens, cost, finalReserve, effectiveAsOf, excludedPins, releasedPreLoopNativeBytes = 0
  } = params;
  if (input.readers.sourceRoot === undefined || sourceEvidenceDisallowed(input)) {
    return { addedRootIds: [], newlyCoveredBytes: 0, hitResourceLimit: false };
  }
  const isPassage = input.response_view === "passage";
  const { targets, intervalsByPin } = collectPinnedTargetsAndIntervals(
    input, observations, equalityEdges, differenceEdges, guardConstraints, pool, excludedPins, isPassage
  );
  const addedRootIds: string[] = [];
  const addedRootSet = new Set<string>();
  let newlyCoveredBytes = 0;
  let hitResourceLimit = false;

  for (const t of targets) {
    const reqIntervals = intervalsByPin.get(t.pinKey) ?? [];
    for (let windowAttempt = 0; windowAttempt < MAX_WINDOWS_PER_PIN; windowAttempt += 1) {
      const existingSlot = pool.byRoot.get(t.root_id);
      const matchingSlot = existingSlot?.entry.target.kind === "source_evidence" &&
        existingSlot.entry.target.source_version === t.source_version &&
        existingSlot.entry.target.content_digest === t.content_digest ? existingSlot : undefined;
      const uncovered = uncoveredIntervalsForSlot(matchingSlot, reqIntervals, t, isPassage);
      if (uncovered.length === 0) break;

      const remBytes = remainingLoopMemoryBytes(input, cost, releasedPreLoopNativeBytes);
      const windowCap = Math.min(16_384, budgetMaxTokens, remBytes);
      if (availableLoopWork(input, cost, finalReserve) < 2 || windowCap < 1) { hitResourceLimit = true; break; }
      const nextInterval = uncovered[0]!;
      const coveredCount = reqIntervals.length - uncovered.length;
      let readOffset = nextInterval.start_byte;
      if (!isPassage && matchingSlot !== undefined && coveredCount > 0) {
        if (matchingSlot.content_complete || nextInterval.start_byte < matchingSlot.end_byte || nextInterval.end_byte - matchingSlot.start_byte > budgetMaxTokens) break;
        readOffset = matchingSlot.end_byte;
      } else if (matchingSlot !== undefined && matchingSlot.start_byte === 0 && matchingSlot.end_byte > 0 && !matchingSlot.content_complete && nextInterval.start_byte >= matchingSlot.end_byte && nextInterval.end_byte <= windowCap) {
        readOffset = matchingSlot.end_byte;
      } else if (matchingSlot === undefined && nextInterval.end_byte <= windowCap) {
        readOffset = 0;
      }
      const chunkCap = matchingSlot !== undefined && readOffset === matchingSlot.end_byte &&
        nextInterval.end_byte - matchingSlot.start_byte <= budgetMaxTokens
        ? Math.min(windowCap, Math.max(0, budgetMaxTokens - (matchingSlot.end_byte - matchingSlot.start_byte))) : windowCap;
      if (chunkCap < 1) break;
      const readRes = readPinnedRootWithFallback({ input, target: t, readOffset, budgetMaxTokens, maxChunkBytes: chunkCap, cost, finalReserve, releasedPreLoopNativeBytes });
      if (readRes.hitResourceLimit) { hitResourceLimit = true; break; }
      const page = readRes.page;
      if (page === undefined || page.unavailable || page.row === null || (page.row.content?.length ?? 0) === 0) break;
      if (page.row.revision !== t.source_version || page.row.digest !== t.content_digest) break;
      if (!hydratedSourceRowEligible(input, effectiveAsOf, page.row)) break;

      const effectiveRow: SourceRootObserverRow = { ...page.row, content_complete: page.resourceLimited !== true && page.row.content_complete !== false };
      const chunk = extractBoundedRowChunk(effectiveRow, readOffset, chunkCap);
      let added = 0;
      if (!isPassage && matchingSlot !== undefined && coveredCount === 0) {
        const contiguous = chunk.chunkStart <= matchingSlot.end_byte && chunk.chunkEnd >= matchingSlot.start_byte &&
          Math.max(matchingSlot.end_byte, chunk.chunkEnd) - Math.min(matchingSlot.start_byte, chunk.chunkStart) <= budgetMaxTokens;
        added = !contiguous && reqIntervals.some((req) => chunk.chunkStart <= req.start_byte && req.end_byte <= chunk.chunkEnd)
          ? rewindowSlotForWitness(matchingSlot, effectiveRow, input.as_of, chunk)
          : upsertHydratedRowIntoPool(input, pool, effectiveRow, budgetMaxTokens, readOffset, chunkCap);
      } else {
        added = upsertHydratedRowIntoPool(input, pool, effectiveRow, budgetMaxTokens, readOffset, chunkCap);
      }

      if (added > 0 && !addedRootSet.has(effectiveRow.root_id)) {
        addedRootSet.add(effectiveRow.root_id);
        addedRootIds.push(effectiveRow.root_id);
      }
      newlyCoveredBytes += added;
      if (page.resourceLimited === true) {
        const stillUncovered = uncoveredIntervalsForSlot(pool.byRoot.get(t.root_id), reqIntervals, t, isPassage);
        if (stillUncovered.length > 0 && (input.task_evidence?.max_observation_steps ?? 0) === 0) hitResourceLimit = true;
      }
      if (hitResourceLimit || added === 0) break;
    }
    if (hitResourceLimit) break;
  }

  return { addedRootIds, newlyCoveredBytes, hitResourceLimit };
}
