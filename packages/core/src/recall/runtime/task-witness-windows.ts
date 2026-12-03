import {
  sourceRecallTarget,
  type PhysicalByteInterval,
  type RecallTaskEvidenceContext,
  type SourceDeliveredSpan
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import {
  mergePinnedByteRuns,
  mergeVersionedPhysicalIntervals,
  observationOperandSpans,
  observationSpanMatchesPin,
  versionedPinKey
} from "../observation/physical-interval-coverage.js";
import { sourceDeliveryEnds } from "./source-delivery-prefix.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import type { ExtraFragment, PoolSlot } from "./task-pinned-hydration.js";

export type WitnessRange = Readonly<{ start_byte: number; end_byte: number }>;
export type SelectedTaskWitnessWindow = Readonly<{ preview: string; span: SourceDeliveredSpan; metadata?: RecallSourceMetadata }>;
type WitnessTask = Pick<RecallTaskEvidenceContext, "observations" | "equality_edges" | "difference_edges" | "guard_constraints">;

/** Indexes the physical operands of observations, edges, and guards by the exact source pin. */
export function taskWitnessRanges(task: WitnessTask, workspaceId: string) {
  const intervals: PhysicalByteInterval[] = [];
  const add = (span: { workspace_id?: string; root_id: string; source_version: string; content_digest: string; abs_start: number; abs_end: number }) => {
    if ((span.workspace_id ?? workspaceId) !== workspaceId || !Number.isSafeInteger(span.abs_start)
      || !Number.isSafeInteger(span.abs_end) || span.abs_start < 0 || span.abs_end <= span.abs_start) return;
    intervals.push({
      workspace_id: workspaceId, root_id: span.root_id, source_version: span.source_version, content_digest: span.content_digest,
      start_byte: span.abs_start, end_byte: span.abs_end
    });
  };
  for (const obs of task.observations) {
    if (obs.workspace_id !== workspaceId) continue;
    for (const span of observationOperandSpans(obs)) if (observationSpanMatchesPin(span, obs)) add(span);
  }
  for (const edge of task.equality_edges ?? []) for (const span of edge.supporting_spans) add(span);
  for (const edge of task.difference_edges ?? []) for (const span of edge.supporting_spans) add(span);
  for (const guard of task.guard_constraints ?? []) {
    if (guard.provenance.kind === "source_witness") for (const span of guard.provenance.supporting_spans) add(span);
  }
  const pins = new Map<string, PhysicalByteInterval>();
  const operands = new Map<string, WitnessRange[]>();
  for (const i of intervals) {
    const key = versionedPinKey(i);
    pins.set(key, i);
    const group = operands.get(key) ?? [];
    group.push(i);
    operands.set(key, group);
  }
  return { pins, operands, ranges: mergeVersionedPhysicalIntervals(intervals) };
}

export function slotIntervals(slot: PoolSlot, isPassage: boolean): PhysicalByteInterval[] {
  const target = slot.entry.target;
  if (target.kind !== "source_evidence") return [];
  const fragments = [{ start_byte: slot.start_byte, end_byte: slot.end_byte, text: slot.preview },
    ...(isPassage ? passageSlotExtras(slot) : [])];
  return fragments.flatMap(({ start_byte, end_byte, text }) =>
    end_byte <= start_byte || Buffer.byteLength(text, "utf8") !== end_byte - start_byte ? [] : [{
      workspace_id: target.workspace_id, root_id: target.root_id, source_version: target.source_version,
      content_digest: target.content_digest, start_byte, end_byte
    }]);
}

export function slotWithWindow(slot: PoolSlot, primary: ExtraFragment, extras?: ExtraFragment[]): PoolSlot {
  const { extra_fragments: _extras, ...base } = slot;
  const target = slot.entry.target;
  if (target.kind !== "source_evidence") return slot;
  return {
    ...base, preview: primary.text, start_byte: primary.start_byte, end_byte: primary.end_byte,
    content_complete: primary.content_complete === true,
    entry: { ...slot.entry, target: sourceRecallTarget({
      ...target, span: {
        content_start: primary.start_byte, content_end: primary.end_byte, content_complete: primary.content_complete === true,
        retained_extent: slot.retained_extent, original_complete: slot.original_complete
      }
    }) },
    ...(extras === undefined || extras.length === 0 ? {} : { extra_fragments: extras })
  };
}

type ByteRun = NonNullable<ReturnType<typeof mergePinnedByteRuns>>[number];

function slotByteRuns(slot: PoolSlot): ByteRun[] {
  const fragments = [{ start_byte: slot.start_byte, end_byte: slot.end_byte, text: slot.preview }, ...(slot.extra_fragments ?? [])];
  const runs = mergePinnedByteRuns(fragments.map(({ text, ...range }) => ({ ...range, bytes: Buffer.from(text, "utf8") })));
  if (runs === undefined) throw new CoreError("CONFLICT", "Conflicting byte windows under pinned source");
  return runs;
}

export function passageSlotExtras(slot: PoolSlot): readonly ExtraFragment[] {
  const extras = slot.extra_fragments;
  if (extras === undefined || extras.length === 0) return [];
  const ordered = [...extras].sort((a, b) => a.start_byte - b.start_byte);
  if (ordered.every((f, i) => (f.end_byte <= slot.start_byte || f.start_byte >= slot.end_byte)
    && (i === 0 || ordered[i - 1]!.end_byte <= f.start_byte))) return ordered;
  return slotByteRuns(slot).flatMap((run) => {
    const parts = [
      { start_byte: run.start_byte, end_byte: Math.min(slot.start_byte, run.end_byte) },
      { start_byte: Math.max(slot.end_byte, run.start_byte), end_byte: run.end_byte }
    ];
    return parts.filter((r) => r.start_byte < r.end_byte).map((r) => extractWitness(run, r, slot, false));
  });
}

function extractWitness(run: ByteRun, range: WitnessRange, slot: PoolSlot, alignPrimary: boolean): ExtraFragment {
  let start = range.start_byte - run.start_byte;
  let end = range.end_byte - run.start_byte;
  while (start > 0 && (run.bytes[start]! & 0xc0) === 0x80) start -= 1;
  while (end < run.bytes.length && (run.bytes[end]! & 0xc0) === 0x80) end += 1;
  // The primary encoder prefers a recorded end when one lies inside the preview.
  // Include the next available end only if it would otherwise clip a witness.
  const boundaries = alignPrimary ? sourceDeliveryEnds(slot.metadata?.delivery_boundaries, run.start_byte) : undefined;
  if (boundaries?.some((offset) => start < offset && offset < end)) {
    const next = boundaries.find((offset) => Number.isSafeInteger(offset) && offset >= end && offset <= run.bytes.length
      && (offset === run.bytes.length || (run.bytes[offset]! & 0xc0) !== 0x80));
    if (next !== undefined) end = next;
  }
  const endByte = run.start_byte + end;
  const role = slot.extra_fragments?.find((f) => f.start_byte <= run.start_byte + start && f.end_byte >= endByte)?.recorded_role;
  return {
    start_byte: run.start_byte + start, end_byte: endByte, text: run.bytes.subarray(start, end).toString("utf8"),
    content_complete: (slot.content_complete && endByte === slot.end_byte)
      || (slot.extra_fragments ?? []).some((f) => f.content_complete === true && endByte === f.end_byte),
    ...(role === undefined ? {} : { recorded_role: role })
  };
}

const MAX_PACK_CANDIDATE_INTERVALS = 64;
const MAX_PASSAGE_EXTRA_FRAGMENTS = MAX_PACK_CANDIDATE_INTERVALS - 1;

function coalesceToMaxFragments(
  fragments: readonly ExtraFragment[],
  runs: readonly ByteRun[],
  slot: PoolSlot,
  maxCount: number
): ExtraFragment[] | undefined {
  if (fragments.length <= maxCount) return [...fragments];
  const out = [...fragments].sort((a, b) => a.start_byte - b.start_byte);
  while (out.length > maxCount) {
    let bestIdx = -1;
    let bestGap = Infinity;
    let bestRun: ByteRun | undefined;
    for (let i = 0; i + 1 < out.length; i += 1) {
      const left = out[i]!, right = out[i + 1]!;
      const run = runs.find((r) => r.start_byte <= left.start_byte && right.end_byte <= r.end_byte);
      if (run === undefined) continue;
      const gap = right.start_byte - left.end_byte;
      if (gap < bestGap) { bestGap = gap; bestIdx = i; bestRun = run; }
    }
    if (bestIdx === -1 || bestRun === undefined) return undefined;
    const merged = extractWitness(bestRun, { start_byte: out[bestIdx]!.start_byte, end_byte: out[bestIdx + 1]!.end_byte }, slot, false);
    out.splice(bestIdx, 2, merged);
  }
  return out;
}

/** Ensures a slot's intervals fit PackCandidatePassageSchema (1..64) losslessly via same-run coalescing, or returns undefined if unrepresentable. */
export function fitSlotToMaxIntervals(slot: PoolSlot, isPassage: boolean): Readonly<{ slot: PoolSlot; intervals: PhysicalByteInterval[] }> | undefined {
  const intervals = slotIntervals(slot, isPassage);
  if (intervals.length >= 1 && intervals.length <= MAX_PACK_CANDIDATE_INTERVALS) return { slot, intervals };
  if (!isPassage || intervals.length === 0) return undefined;
  const extras = passageSlotExtras(slot);
  const primary = { start_byte: slot.start_byte, end_byte: slot.end_byte, text: slot.preview, content_complete: slot.content_complete };
  const coalesced = coalesceToMaxFragments(extras, slotByteRuns(slot), slot, MAX_PASSAGE_EXTRA_FRAGMENTS);
  if (coalesced === undefined) return undefined;
  const fittedSlot = slotWithWindow(slot, primary, coalesced);
  const fittedIntervals = slotIntervals(fittedSlot, isPassage);
  return fittedIntervals.length >= 1 && fittedIntervals.length <= MAX_PACK_CANDIDATE_INTERVALS
    ? { slot: fittedSlot, intervals: fittedIntervals }
    : undefined;
}

/** Produces deliverable alternatives from observed bytes. Adjacent/overlapping storage chunks
 * can form one contiguous window. Passage can also carry disjoint signed windows. */
export function witnessSlotVariants(slot: PoolSlot, required: readonly WitnessRange[], isPassage: boolean): PoolSlot[] {
  if (required.length === 0) return [];
  const primary = { start_byte: slot.start_byte, end_byte: slot.end_byte, text: slot.preview, content_complete: slot.content_complete };
  const runs = slotByteRuns(slot);
  const windows = runs.flatMap((run) => {
    const covered = required.filter((r) => run.start_byte <= r.start_byte && r.end_byte <= run.end_byte)
      .sort((a, b) => a.start_byte - b.start_byte || a.end_byte - b.end_byte);
    if (covered.length === 0) return [];
    const range = { start_byte: covered[0]!.start_byte, end_byte: covered.reduce((end, r) => Math.max(end, r.end_byte), 0) };
    return [{ run, range, covered }];
  });
  const variants: PoolSlot[] = [];
  if (isPassage) {
    const extraWindows = windows.flatMap(({ run, covered }) => {
      const merged: Array<{ start_byte: number; end_byte: number }> = [];
      for (const next of covered) {
        const last = merged.at(-1);
        if (last !== undefined && next.start_byte <= last.end_byte) last.end_byte = Math.max(last.end_byte, next.end_byte);
        else merged.push({ ...next });
      }
      return merged.map((r) => extractWitness(run, r, slot, false));
    });
    const outsidePrimary = coalesceToMaxFragments(
      extraWindows.filter((w) => w.start_byte >= primary.end_byte || w.end_byte <= primary.start_byte),
      runs, slot, MAX_PASSAGE_EXTRA_FRAGMENTS
    );
    if (outsidePrimary !== undefined && outsidePrimary.length > 0) variants.push(slotWithWindow(slot, primary, outsidePrimary));
    const first = windows[0];
    if (first !== undefined) {
      const firstWindow = extractWitness(first.run, first.covered[0]!, slot, true);
      const restExtras = coalesceToMaxFragments(
        extraWindows.filter((w) => w.start_byte >= firstWindow.end_byte || w.end_byte <= firstWindow.start_byte),
        runs, slot, MAX_PASSAGE_EXTRA_FRAGMENTS
      );
      if (restExtras !== undefined) variants.push(slotWithWindow(slot, firstWindow, restExtras));
    }
  }
  for (const { run, range, covered } of windows) {
    variants.push(slotWithWindow(slot, extractWitness(run, range, slot, true)));
    if (covered.length > 1) {
      for (const witness of covered) variants.push(slotWithWindow(slot, extractWitness(run, witness, slot, true)));
    }
  }
  return variants;
}

export function slotWindowKey(slot: PoolSlot, isPassage: boolean): string {
  return JSON.stringify(slotIntervals(slot, isPassage).map(({ start_byte, end_byte }) => [start_byte, end_byte]));
}
