import type { SourceSemanticResourceLedger } from "../garden/source-semantic-resources.js";
import type { SourceDeliveredSpan } from "../recall/conditional-field/product-identity.js";
import type { PublicIssuedSpan } from "../recall/task-delivery-receipt.js";
import { BoundedLabelSchema } from "../shared/schema-primitives.js";
import type { PassageByteInterval, PassageCoverage, PassageFragment } from "./mcp-passage.js";

export type PassageItemEnrichmentFragment = Readonly<{
  readonly start_byte: number;
  readonly end_byte: number;
  readonly text: string;
  readonly recorded_role?: string;
  readonly content_complete?: boolean;
}>;

export type FragmentSpanIssuer = (
  fragment: Readonly<{ start_byte: number; end_byte: number; text: string }>,
  sourcePin?: Readonly<{ root_id: string; source_version: string; content_digest: string }>,
  meter?: SourceSemanticResourceLedger
) => readonly PublicIssuedSpan[];

export type FragmentAttributionResolver = (
  text: string, startByte: number, meter?: SourceSemanticResourceLedger
) => Readonly<{ speaker: string; recorded_role?: string }> | undefined;

export function resolveValidOpenAt(openAt: number | undefined, coverage: PassageCoverage): number | undefined {
  if (openAt === undefined) return undefined;
  const insideCovered = coverage.covered_intervals.some(
    (iv) => openAt >= iv.start_byte && openAt < iv.end_byte
  );
  if (insideCovered) return undefined;
  if (coverage.more_after === false) {
    const lastInterval = coverage.covered_intervals[coverage.covered_intervals.length - 1];
    const knownRetainedEnd = lastInterval !== undefined ? lastInterval.end_byte : coverage.requested_offset;
    if (knownRetainedEnd !== undefined && openAt >= knownRetainedEnd) return undefined;
  }
  return openAt;
}

function mergeSortedFragments(
  base: PassageFragment,
  extras: readonly PassageItemEnrichmentFragment[] | undefined
): readonly PassageFragment[] {
  if (extras === undefined || extras.length === 0) return [base];
  const candidates: PassageFragment[] = [base];
  for (const extra of extras) {
    if (extra.end_byte <= extra.start_byte) continue;
    if (extra.start_byte < base.end_byte && extra.end_byte > base.start_byte) continue;
    candidates.push({
      start_byte: extra.start_byte,
      end_byte: extra.end_byte,
      text: extra.text,
      ...(extra.recorded_role === undefined ? {} : { recorded_role: extra.recorded_role })
    });
  }
  candidates.sort((left, right) => left.start_byte - right.start_byte || left.end_byte - right.end_byte);
  const nonOverlapping: PassageFragment[] = [];
  for (const frag of candidates) {
    const prev = nonOverlapping[nonOverlapping.length - 1];
    if (prev !== undefined && frag.start_byte < prev.end_byte) continue;
    nonOverlapping.push(frag);
  }
  return nonOverlapping;
}

export function deriveCoverageAndFragments(input: Readonly<{
  readonly text: string | null;
  readonly payloadAvailable: boolean;
  readonly span?: SourceDeliveredSpan;
  readonly sourcePin?: Readonly<{ root_id: string; source_version: string; content_digest: string }>;
  readonly extraFragments?: readonly PassageItemEnrichmentFragment[];
  readonly issueFragmentSpans?: FragmentSpanIssuer;
  readonly resolveFragmentAttribution?: FragmentAttributionResolver;
}>): { readonly payload_available: boolean; readonly fragments: readonly PassageFragment[]; readonly coverage: PassageCoverage } {
  const span = input.span;
  const fidelity: PassageCoverage["original_fidelity"] = span === undefined
    ? "unknown"
    : span.original_complete
      ? "original_body"
      : span.retained_extent === "excerpt" || span.retained_extent === "gist" ? "reduced" : "unknown";
  const unavailable = (retainedExtent: PassageCoverage["retained_extent"]) => ({
    payload_available: false,
    fragments: [] as readonly PassageFragment[],
    coverage: {
      covered_intervals: [],
      retained_extent: retainedExtent,
      more_before: "unknown" as const,
      more_after: "unknown" as const,
      next_offset: null,
      original_fidelity: fidelity
    }
  });
  if (!input.payloadAvailable || span === undefined) return unavailable(span?.retained_extent ?? "unknown");
  if (span.content_end === span.content_start) {
    if (!span.content_complete) return unavailable(span.retained_extent);
    const moreBefore = span.content_start > 0;
    return {
      payload_available: true,
      fragments: [],
      coverage: {
        covered_intervals: [],
        retained_extent: span.retained_extent,
        more_before: moreBefore,
        more_after: false,
        next_offset: moreBefore ? 0 : null,
        original_fidelity: fidelity,
        requested_offset: span.content_start
      }
    };
  }
  if (span.content_end < span.content_start || input.text === null || input.text.length === 0) {
    return unavailable(span.retained_extent);
  }
  const rawFragments = mergeSortedFragments(
    { start_byte: span.content_start, end_byte: span.content_end, text: input.text },
    input.extraFragments
  );
  const fragments = input.issueFragmentSpans === undefined || input.sourcePin === undefined
    ? rawFragments
    : rawFragments.map((fragment) => withIssuedFragmentSpans(
        fragment, input.sourcePin!, input.issueFragmentSpans!, input.resolveFragmentAttribution));
  const completeFragmentEnds = new Set<number>();
  if (input.extraFragments !== undefined) {
    for (const extra of input.extraFragments) {
      if (
        extra.content_complete === true &&
        fragments.some((frag) => frag.start_byte === extra.start_byte && frag.end_byte === extra.end_byte)
      ) {
        completeFragmentEnds.add(extra.end_byte);
      }
    }
  }
  const coveredIntervals: PassageByteInterval[] = [];
  for (const frag of fragments) {
    const prev = coveredIntervals[coveredIntervals.length - 1];
    if (prev !== undefined && prev.end_byte === frag.start_byte) {
      coveredIntervals[coveredIntervals.length - 1] = { start_byte: prev.start_byte, end_byte: frag.end_byte };
    } else {
      coveredIntervals.push({ start_byte: frag.start_byte, end_byte: frag.end_byte });
    }
  }
  const moreBefore = coveredIntervals[0]!.start_byte > 0;
  const lastInterval = coveredIntervals[coveredIntervals.length - 1]!;
  const moreAfter = !(span.content_complete || completeFragmentEnds.has(lastInterval.end_byte));
  const firstInteriorGap = coveredIntervals.find((iv, idx) =>
    idx + 1 < coveredIntervals.length && coveredIntervals[idx + 1]!.start_byte > iv.end_byte
  );
  const nextOffset = moreBefore
    ? 0
    : firstInteriorGap !== undefined
      ? firstInteriorGap.end_byte
      : moreAfter
        ? lastInterval.end_byte
        : null;
  return {
    payload_available: true,
    fragments,
    coverage: {
      covered_intervals: coveredIntervals,
      retained_extent: span.retained_extent,
      more_before: moreBefore,
      more_after: moreAfter,
      next_offset: nextOffset,
      original_fidelity: fidelity
    }
  };
}

export function withIssuedFragmentSpans(
  fragment: PassageFragment, pin: NonNullable<Parameters<FragmentSpanIssuer>[1]>, issue: FragmentSpanIssuer,
  resolveAttribution?: FragmentAttributionResolver
): PassageFragment {
  const issued = issue({ start_byte: fragment.start_byte, end_byte: fragment.end_byte, text: fragment.text }, pin);
  const attribution = resolveAttribution?.(fragment.text, fragment.start_byte);
  if (issued.length === 0 && attribution === undefined) return fragment;
  const recordedRole = fragment.recorded_role === undefined ? attribution?.recorded_role : undefined;
  return {
    ...fragment,
    ...(issued.length === 0 ? {} : { issued_spans: issued }),
    ...(attribution === undefined ? {} : { speaker: BoundedLabelSchema.parse(attribution.speaker) }),
    ...(recordedRole === undefined ? {} : { recorded_role: BoundedLabelSchema.parse(recordedRole) })
  };
}
