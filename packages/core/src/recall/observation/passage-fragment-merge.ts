import { CoreError } from "../../shared/errors.js";

type ByteRange = Readonly<{ start_byte: number; end_byte: number }>;
export type PassageByteFragment = Readonly<{ start_byte: number; end_byte: number; text: string }>;

type ByteFragment = ByteRange & { bytes: Buffer };
type PassageFragmentMerge = Readonly<{
  runs: readonly PassageByteFragment[];
  covered_intervals: readonly ByteRange[];
  newly_covered_bytes: number;
  has_conflict: boolean;
}>;

/** Merges fragments for one pin, rejecting the incoming batch when overlapping bytes disagree. */
export function mergePassageByteFragments(
  existing: readonly PassageByteFragment[],
  incoming: readonly PassageByteFragment[]
): PassageFragmentMerge {
  const previous = existing.map(encodeFragment);
  const added = incoming.map(encodeFragment);
  const baseline = mergeByteRuns(previous);
  const updated = baseline === undefined ? undefined : mergeByteRuns([...baseline, ...added]);
  const result = updated ?? baseline ?? [];
  const coveredIntervals = result.map(({ start_byte, end_byte }) => ({ start_byte, end_byte }));
  const byteCount = (ranges: readonly ByteRange[]): number =>
    ranges.reduce((total, range) => total + range.end_byte - range.start_byte, 0);
  return {
    runs: result.map(({ start_byte, end_byte, bytes }) => ({ start_byte, end_byte, text: bytes.toString("utf8") })),
    covered_intervals: coveredIntervals,
    newly_covered_bytes: updated === undefined ? 0 : byteCount(updated) - byteCount(baseline ?? []),
    has_conflict: updated === undefined
  };
}

function encodeFragment({ start_byte, end_byte, text }: PassageByteFragment): ByteFragment {
  const bytes = Buffer.from(text, "utf8");
  if (!Number.isSafeInteger(start_byte) || !Number.isSafeInteger(end_byte) ||
    start_byte < 0 || end_byte < start_byte || bytes.length !== end_byte - start_byte) {
    throw new CoreError("VALIDATION", "invalid passage fragment byte bounds or UTF-8 byte length");
  }
  return { start_byte, end_byte, bytes };
}

function mergeByteRuns(fragments: readonly ByteFragment[]): ByteFragment[] | undefined {
  const sorted = fragments.filter((f) => f.end_byte > f.start_byte).sort(compareByteRanges);
  const runs: ByteFragment[] = [];
  for (let first = 0; first < sorted.length;) {
    const start = sorted[first]!.start_byte;
    let last = first + 1;
    let end = sorted[first]!.end_byte;
    while (last < sorted.length && sorted[last]!.start_byte <= end) {
      end = Math.max(end, sorted[last]!.end_byte);
      last += 1;
    }
    const bytes = Buffer.allocUnsafe(end - start);
    let filled = 0;
    for (let index = first; index < last; index += 1) {
      const fragment = sorted[index]!;
      const offset = fragment.start_byte - start;
      const overlap = Math.min(filled - offset, fragment.bytes.length);
      if (!bytes.subarray(offset, offset + overlap).equals(fragment.bytes.subarray(0, overlap))) return undefined;
      fragment.bytes.copy(bytes, offset + overlap, overlap);
      filled = Math.max(filled, fragment.end_byte - start);
    }
    runs.push({ start_byte: start, end_byte: end, bytes });
    first = last;
  }
  return runs;
}

function compareByteRanges(a: ByteRange, b: ByteRange): number {
  return a.start_byte - b.start_byte || a.end_byte - b.end_byte;
}

export function computeDirectionalPassageCursors(input: Readonly<{
  covered_intervals: readonly ByteRange[];
  more_before: boolean;
  more_after: boolean;
}>): Readonly<{
  prefix_offset: number;
  interior_gap_offset: number;
  tail_offset: number;
  content_continuation_offset: number;
}> {
  const intervals = input.covered_intervals.filter((range) => range.end_byte > range.start_byte).sort(compareByteRanges);
  const first = intervals[0];
  let interiorGap = -1;
  let end = first?.end_byte ?? -1;
  for (const range of intervals.slice(1)) {
    if (interiorGap < 0 && range.start_byte > end) interiorGap = end;
    end = Math.max(end, range.end_byte);
  }
  const tail = input.more_after ? end : -1;
  return {
    prefix_offset: input.more_before && first !== undefined && first.start_byte > 0 ? 0 : -1,
    interior_gap_offset: interiorGap,
    tail_offset: tail,
    content_continuation_offset: tail >= 0 ? tail : interiorGap
  };
}
