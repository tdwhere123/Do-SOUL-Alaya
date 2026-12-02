import { z } from "zod";
import { sameRecallProjectionData } from "./mcp-recall-projection-data.js";
import { type StagedWarningArray } from "../governance/staged-warning.js";
import type { SourceSemanticResourceLedger } from "../garden/source-semantic-resources.js";
import { indexEntryCacheKey, type IndexEntry } from "../recall/conditional-field/index-view.js";
import {
  stableCanonicalStringify,
  type SourceDeliveredSpan
} from "../recall/conditional-field/product-identity.js";
import { type PublicIssuedSpan } from "../recall/task-delivery-receipt.js";
import {
  decodePageSourceDisclosure,
  sourceDisclosure,
  type SourceDisclosureSemantic
} from "../recall/source-disclosure.js";
import {
  buildIndexEntryLookup,
  alignedRecallIndexEntries,
  CompactByteSpanSchema,
  consumeMatchingIndexEntry,
  toCompactSourceTarget
} from "./mcp-memory-search-compact.js";
import {
  type MemorySearchPageResultWire,
  type SoulMemorySearchResponseWire,
  type SourceOpenTarget
} from "./mcp-memory-search-types.js";
import { type SoulOpenPointerResponse } from "./mcp-open-pointer-types.js";
import {
  PassageFragmentSchema, SoulOpenPointerPassageResponseSchema, SoulRecallPassageResponseSchema,
  type PassageByteInterval, type PassageContinuity, type PassageCoverage, type PassageDependencyExposure,
  type PassageDirectoryAttribution, type PassageFragment, type PassageGovernedItem,
  type PassageItem, type PassageProductUpdate, type PassageSharedQualifiers, type PassageSourceDisclosure,
  type PassageSourceItem, type PassageSourceLookupReason, type SoulOpenPointerPassageResponse,
  type SoulRecallPassageResponse
} from "./mcp-passage.js";

const DISCLOSURE_FIELDS = [
  "material_kind", "source_binding", "source_representation",
  "evaluated_as_of", "validity", "temporal_state", "proof_use"
] as const;

type PassageItemEnrichmentFragment = Readonly<{
  readonly start_byte: number;
  readonly end_byte: number;
  readonly text: string;
  readonly recorded_role?: string;
  readonly content_complete?: boolean;
}>;

type PassageItemEnrichment = Readonly<{
  readonly open_at?: number;
  readonly extra_fragments?: readonly PassageItemEnrichmentFragment[];
}>;

export type FragmentSpanIssuer = (
  fragment: Readonly<{ start_byte: number; end_byte: number; text: string }>,
  sourcePin?: Readonly<{ root_id: string; source_version: string; content_digest: string }>,
  meter?: SourceSemanticResourceLedger
) => readonly PublicIssuedSpan[];

export type ProjectPassageRecallOptions = Readonly<{
  readonly continuityByLabel?: Readonly<Record<string, PassageContinuity>>;
  readonly directoryAttributionByLabel?: Readonly<Record<string, PassageDirectoryAttribution>>;
  readonly enrichmentByEntryKey?: Readonly<Record<string, PassageItemEnrichment>>;
  readonly enrichmentByLabel?: Readonly<Record<string, PassageItemEnrichment>>;
  readonly issueFragmentSpans?: FragmentSpanIssuer;
}>;

export type ProjectPassageOpenPointerOptions =
  | Readonly<{
      readonly address_mode: "label";
      readonly delivery_id: string;
      readonly label: string;
      readonly as_of?: string;
      readonly adjacent_bindings?: readonly Readonly<{ readonly delivery_id: string; readonly label: string }>[];
      readonly issueFragmentSpans?: FragmentSpanIssuer;
    }>
  | Readonly<{ readonly address_mode: "source_target" | "object_id"; readonly as_of?: string; readonly issueFragmentSpans?: FragmentSpanIssuer }>;

/** Lossless reading projection of a full `soul.recall` wire response into `passage` view. */
export function projectPassageRecallResponse(
  wire: SoulMemorySearchResponseWire,
  options?: ProjectPassageRecallOptions,
  issuedSpanBase?: SoulRecallPassageResponse,
  allocation?: Readonly<{
    beforeValidation?: (projection: unknown) => void;
    reuseIssuedSpans?: (spans: readonly PublicIssuedSpan[]) => boolean;
  }>
): SoulRecallPassageResponse {
  if (issuedSpanBase !== undefined) {
    return projectRecallPassageIssuedSpans(wire, issuedSpanBase, options?.issueFragmentSpans, allocation?.reuseIssuedSpans);
  }
  const projection = buildRecallPassageProjection(wire, options);
  allocation?.beforeValidation?.(projection);
  return SoulRecallPassageResponseSchema.parse(projection);
}

function buildRecallPassageProjection(wire: SoulMemorySearchResponseWire, options?: ProjectPassageRecallOptions) {
  const asOf = wire.index?.as_of ?? wire.results[0]?.time_state;
  const aligned = alignedRecallIndexEntries(wire);
  const indexLookup = aligned === undefined ? buildIndexEntryLookup(wire.index?.entries) : undefined;
  const decodedDisclosures = decodeRowDisclosures(wire.results);
  const rawItems = wire.results.map((row, offset) =>
    projectRecallPassageItem(row, decodedDisclosures[offset],
      indexLookup === undefined ? aligned?.[offset] : consumeMatchingIndexEntry(row, indexLookup), offset + 1, options)
  );
  const { shared_qualifiers, items } = hoistSharedQualifiers(rawItems);
  return {
    response_view: "passage",
    passage_version: 1,
    passage_kind: "page",
    delivery_id: wire.delivery_id,
    ...(wire.protocol_version === undefined ? {} : { protocol_version: wire.protocol_version }),
    ...(asOf === undefined ? {} : { as_of: asOf }),
    total_count: wire.total_count,
    ...(wire.degradation_reason === undefined ? {} : { degradation_reason: wire.degradation_reason }),
    ...(wire.order_status === undefined ? {} : { order_status: wire.order_status }),
    ...(wire.page_purpose === undefined ? {} : { page_purpose: wire.page_purpose }),
    ...(wire.active_constraints === undefined ? {} : { active_constraints: wire.active_constraints }),
    ...(wire.active_constraints_count === undefined ? {} : { active_constraints_count: wire.active_constraints_count }),
    ...(wire.active_constraints_completeness === undefined
      ? {} : { active_constraints_completeness: wire.active_constraints_completeness }),
    ...(wire.index === undefined ? {} : {
      completeness: wire.index.completeness,
      continuation: wire.index.continuation
    }),
    ...(wire.product_updates === undefined ? {} : {
      product_updates: wire.product_updates.map((update) => projectPassageProductUpdate(update, wire))
    }),
    ...(shared_qualifiers === undefined ? {} : { shared_qualifiers }),
    items,
    ...(wire.member_index === undefined ? {} : {
      directory: wire.member_index.map((line) => {
        const attribution = options?.directoryAttributionByLabel?.[line.label];
        const continuity = options?.continuityByLabel?.[line.label];
        return {
          kind: "directory_statement" as const,
          label: line.label,
          date: line.date,
          line: line.line,
          producer: line.producer,
          in_pool: line.in_pool,
          ...(line.statement_ids === undefined ? {} : { statement_ids: line.statement_ids }),
          ...(attribution === undefined ? {} : { attribution }),
          ...(continuity === undefined ? {} : { continuity })
        };
      })
    }),
    ...(wire.task_delivery_receipt === undefined ? {} : { task_delivery_receipt: wire.task_delivery_receipt })
  };
}

/** Add spans to the base already projected from this wire and the same options. */
function projectRecallPassageIssuedSpans(
  wire: SoulMemorySearchResponseWire,
  base: SoulRecallPassageResponse,
  issue: FragmentSpanIssuer | undefined,
  canReuse: ((spans: readonly PublicIssuedSpan[]) => boolean) | undefined
): SoulRecallPassageResponse {
  if (issue === undefined) return base;
  if (base.delivery_id !== wire.delivery_id || base.items.length !== wire.results.length) {
    throw new TypeError("Issued spans must be projected onto the base recall page");
  }
  const items = base.items.map((item, offset) => {
    const target = wire.results[offset]?.target;
    if (item.kind !== "source_passage" || target?.kind !== "source_evidence" || item.fragments.length === 0) return item;
    const { root_id, source_version, content_digest } = target;
    const pin = { root_id, source_version, content_digest };
    const fragments = item.fragments.map((fragment) => {
      const issued = withIssuedFragmentSpans(fragment, pin, issue);
      if (issued === fragment) return fragment;
      return canReuse?.(issued.issued_spans!) === true ? Object.freeze(issued) : PassageFragmentSchema.parse(issued);
    });
    return Object.freeze({ ...item, fragments: Object.freeze(fragments) });
  });
  return Object.freeze({ ...base, items: Object.freeze(items) });
}

/** Lossless reading projection of a `soul.open_pointer` response into `passage` view. */
export function projectPassageOpenPointerResponse(
  response: SoulOpenPointerResponse,
  options?: ProjectPassageOpenPointerOptions
): SoulOpenPointerPassageResponse {
  if (response.object_kind !== "source_evidence") {
    return SoulOpenPointerPassageResponseSchema.parse({
      response_view: "passage",
      passage_version: 1,
      passage_kind: "read",
      ...(options?.as_of === undefined ? {} : { as_of: options.as_of }),
      item: projectOpenedGovernedItem(response)
    });
  }
  const disclosure = response.content.source_disclosure === undefined
    ? undefined
    : toPassageDisclosure(sourceDisclosure(response.content.source_disclosure));
  const asOf = options?.as_of ?? disclosure?.evaluated_as_of;
  const isLabelMode = options?.address_mode === "label";
  const sourceTarget = !isLabelMode && response.target?.kind === "source_evidence"
    ? toCompactSourceTarget(response.target)
    : undefined;
  const item = projectSourceSliceItem({
    label: isLabelMode ? options.label : undefined,
    sourceTarget,
    sourcePin: response.target?.kind === "source_evidence"
      ? { root_id: response.target.root_id, source_version: response.target.source_version, content_digest: response.target.content_digest }
      : undefined,
    text: response.content.content,
    payloadAvailable: response.content.content !== null || response.content.span?.content_complete === true,
    span: response.content.span,
    sourceTime: response.content.source_time,
    disclosure,
    issueFragmentSpans: options?.issueFragmentSpans
  });
  const adjacent = (response.adjacent_context ?? []).map((adj, idx) => {
    const binding = isLabelMode ? options.adjacent_bindings?.[idx] : undefined;
    const adjDisclosure = toPassageDisclosure(sourceDisclosure(adj.source_disclosure));
    const adjTarget = !isLabelMode && adj.target.kind === "source_evidence"
      ? toCompactSourceTarget(adj.target)
      : undefined;
    return {
      relation: adj.relation,
      step: adj.step as 1 | 2,
      ...(binding === undefined ? {} : { delivery_id: binding.delivery_id, label: binding.label }),
      passage: projectSourceSliceItem({
        label: binding?.label,
        sourceTarget: adjTarget,
        sourcePin: adj.target.kind === "source_evidence"
          ? { root_id: adj.target.root_id, source_version: adj.target.source_version, content_digest: adj.target.content_digest }
          : undefined,
        text: adj.content,
        payloadAvailable: adj.content !== null || adj.span.content_complete === true,
        span: adj.span,
        sourceTime: adj.source_time,
        disclosure: adjDisclosure,
        issueFragmentSpans: options?.issueFragmentSpans
      })
    };
  });
  return SoulOpenPointerPassageResponseSchema.parse({
    response_view: "passage",
    passage_version: 1,
    passage_kind: "read",
    ...(isLabelMode ? { delivery_id: options.delivery_id, label: options.label } : {}),
    ...(asOf === undefined ? {} : { as_of: asOf }),
    item,
    ...(adjacent.length === 0 ? {} : { adjacent })
  });
}

function decodeRowDisclosures(
  results: readonly MemorySearchPageResultWire[]
): readonly (SourceDisclosureSemantic | undefined)[] {
  let anchor: ReturnType<typeof decodePageSourceDisclosure> | undefined;
  return results.map((row) => {
    if (row.source_disclosure === undefined) return undefined;
    const decoded = decodePageSourceDisclosure(row.source_disclosure, anchor);
    anchor ??= decoded;
    return sourceDisclosure(decoded);
  });
}

function governedKind(objectKind: string): PassageGovernedItem["kind"] {
  if (objectKind === "memory_entry") return "memory_entry";
  if (objectKind === "evidence_capsule") return "evidence_capsule";
  return "governed_object";
}

function projectRecallPassageItem(
  row: MemorySearchPageResultWire,
  disclosure: SourceDisclosureSemantic | undefined,
  indexEntry: IndexEntry | undefined,
  rank: number,
  options?: ProjectPassageRecallOptions
): PassageItem {
  if (row.target.kind !== "source_evidence") {
    const payloadUnavailable = row.payload_available === false;
    return {
      kind: governedKind(row.object_kind),
      rank,
      object_id: row.object_id ?? row.target.object_id,
      object_kind: row.object_kind,
      ...(row.payload_available === undefined ? {} : { payload_available: row.payload_available }),
      text: payloadUnavailable ? null : row.content_preview,
      ...(row.pending_incomplete === undefined ? {} : { pending_incomplete: row.pending_incomplete }),
      ...(row.staged_warnings === undefined || row.staged_warnings.length === 0
        ? {} : { staged_warnings: sanitizeWarnings(row.staged_warnings) }),
      ...(row.source_lookup_reasons === undefined ? {} : {
        source_lookup_reasons: row.source_lookup_reasons.map(sanitizeLookupReason)
      }),
      ...(row.evidence_pointers.length === 0 ? {} : { evidence_pointers: row.evidence_pointers })
    };
  }
  const label = `R${String(rank).padStart(2, "0")}`;
  const span = row.target.span;
  const payloadAvailable = row.payload_available !== false && span !== undefined;
  const text = span !== undefined && span.content_end > span.content_start ? row.content_preview : null;
  const enrichment = (indexEntry === undefined ? undefined : options?.enrichmentByEntryKey?.[indexEntryCacheKey(indexEntry)])
    ?? options?.enrichmentByLabel?.[label];
  return projectSourceSliceItem({
    rank,
    label,
    sourcePin: {
      root_id: row.target.root_id,
      source_version: row.target.source_version,
      content_digest: row.target.content_digest
    },
    text,
    payloadAvailable,
    span,
    sourceTime: row.source_time,
    disclosure: disclosure === undefined ? undefined : toPassageDisclosure(disclosure),
    match: indexEntry?.navigation?.location,
    support: indexEntry?.navigation?.evidence_variant?.support_span,
    openAt: enrichment?.open_at,
    extraFragments: enrichment?.extra_fragments,
    continuity: options?.continuityByLabel?.[label],
    dependencies: sanitizeDependencyExposure(row.semantic_dependencies),
    pendingIncomplete: row.pending_incomplete,
    warnings: sanitizeWarnings(
      row.staged_warnings,
      row.target.root_id,
      row.target.content_digest,
      row.target.workspace_id
    ),
    lookupReasons: row.source_lookup_reasons?.map(sanitizeLookupReason),
    evidencePointers: row.evidence_pointers,
    issueFragmentSpans: options?.issueFragmentSpans
  });
}

function projectOpenedGovernedItem(response: SoulOpenPointerResponse): PassageGovernedItem {
  const { content } = response;
  return {
    kind: governedKind(response.object_kind),
    object_id: response.object_id ?? content.object_id!,
    object_kind: response.object_kind,
    text: content.content,
    ...(content.gist === undefined ? {} : { gist: content.gist }),
    ...(content.excerpt === undefined ? {} : { excerpt: content.excerpt }),
    domain_tags: content.domain_tags,
    evidence_refs: content.evidence_refs,
    ...(content.text_disclosures === undefined ? {} : { text_disclosures: content.text_disclosures })
  };
}

function projectSourceSliceItem(input: Readonly<{
  readonly rank?: number;
  readonly label?: string;
  readonly sourceTarget?: SourceOpenTarget;
  readonly sourcePin?: Readonly<{ root_id: string; source_version: string; content_digest: string }>;
  readonly text: string | null;
  readonly payloadAvailable: boolean;
  readonly span?: SourceDeliveredSpan;
  readonly sourceTime?: MemorySearchPageResultWire["source_time"];
  readonly disclosure?: PassageSourceDisclosure;
  readonly match?: z.infer<typeof CompactByteSpanSchema>;
  readonly support?: z.infer<typeof CompactByteSpanSchema>;
  readonly openAt?: number;
  readonly extraFragments?: readonly PassageItemEnrichmentFragment[];
  readonly continuity?: PassageContinuity;
  readonly dependencies?: PassageDependencyExposure;
  readonly pendingIncomplete?: boolean;
  readonly warnings?: StagedWarningArray;
  readonly lookupReasons?: readonly PassageSourceLookupReason[];
  readonly evidencePointers?: readonly string[];
  readonly issueFragmentSpans?: FragmentSpanIssuer;
}>): PassageSourceItem {
  const coverageAndFragments = deriveCoverageAndFragments(input);
  const openAt = resolveValidOpenAt(input.openAt, coverageAndFragments.coverage);
  return {
    kind: "source_passage",
    ...(input.rank === undefined ? {} : { rank: input.rank }),
    ...(input.label === undefined ? {} : { label: input.label }),
    ...(input.sourceTarget === undefined ? {} : { source_target: input.sourceTarget }),
    ...(input.sourceTime === undefined ? {} : { source_time: input.sourceTime }),
    payload_available: coverageAndFragments.payload_available,
    fragments: coverageAndFragments.fragments,
    coverage: coverageAndFragments.coverage,
    ...(openAt === undefined ? {} : { open_at: openAt }),
    ...(input.match === undefined ? {} : { match: input.match }),
    ...(input.support === undefined ? {} : { support: input.support }),
    ...(input.continuity === undefined ? {} : { continuity: input.continuity }),
    ...(input.disclosure === undefined ? {} : { source_disclosure: input.disclosure }),
    ...(input.dependencies === undefined ? {} : { semantic_dependencies: input.dependencies }),
    ...(input.pendingIncomplete === undefined ? {} : { pending_incomplete: input.pendingIncomplete }),
    ...(input.warnings === undefined || input.warnings.length === 0 ? {} : { staged_warnings: input.warnings }),
    ...(input.lookupReasons === undefined ? {} : { source_lookup_reasons: input.lookupReasons }),
    ...(input.evidencePointers === undefined || input.evidencePointers.length === 0
      ? {} : { evidence_pointers: input.evidencePointers })
  };
}

/** Recompute only the geometry changed by inline enrichment. The row's other
 * values, including its hoisted qualifiers, are independent of its fragments. */
export function projectUnenrichedRecallPassageGeometry(row: MemorySearchPageResultWire) {
  if (row.target.kind !== "source_evidence") throw new TypeError("Passage geometry requires a source row");
  const span = row.target.span;
  return deriveCoverageAndFragments({
    span, payloadAvailable: row.payload_available !== false && span !== undefined,
    text: span !== undefined && span.content_end > span.content_start ? row.content_preview : null
  });
}

function resolveValidOpenAt(openAt: number | undefined, coverage: PassageCoverage): number | undefined {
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

function deriveCoverageAndFragments(input: Readonly<{
  readonly text: string | null;
  readonly payloadAvailable: boolean;
  readonly span?: SourceDeliveredSpan;
  readonly sourcePin?: Readonly<{ root_id: string; source_version: string; content_digest: string }>;
  readonly extraFragments?: readonly PassageItemEnrichmentFragment[];
  readonly issueFragmentSpans?: FragmentSpanIssuer;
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
    : rawFragments.map((fragment) => withIssuedFragmentSpans(fragment, input.sourcePin!, input.issueFragmentSpans!));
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

function withIssuedFragmentSpans(
  fragment: PassageFragment, pin: NonNullable<Parameters<FragmentSpanIssuer>[1]>, issue: FragmentSpanIssuer
): PassageFragment {
  const issued = issue({ start_byte: fragment.start_byte, end_byte: fragment.end_byte, text: fragment.text }, pin);
  return issued.length === 0 ? fragment : { ...fragment, issued_spans: issued };
}

function hoistSharedQualifiers(items: readonly PassageItem[]): {
  readonly shared_qualifiers?: PassageSharedQualifiers;
  readonly items: readonly PassageItem[];
} {
  const sourceItems = items.filter((item): item is PassageSourceItem => item.kind === "source_passage");
  if (sourceItems.length === 0) return { items };
  const sharedDisclosure = hoistDisclosureFields(sourceItems);
  const sharedDeps = hoistSharedDependencies(sourceItems);
  if (sharedDisclosure === undefined && sharedDeps === undefined) return { items };
  const sharedKeys = new Map<string, string>(
    Object.entries(sharedDisclosure ?? {}).map(([key, value]) => [key, stableCanonicalStringify(value)])
  );
  return {
    shared_qualifiers: {
      ...(sharedDisclosure === undefined ? {} : { source_disclosure: sharedDisclosure }),
      ...(sharedDeps === undefined ? {} : { semantic_dependencies: sharedDeps })
    },
    items: items.map((item) => stripSharedFromItem(item, sharedKeys, sharedDeps))
  };
}

function hoistDisclosureFields(sourceItems: readonly PassageSourceItem[]): PassageSourceDisclosure | undefined {
  const result: Record<string, unknown> = {};
  for (const field of DISCLOSURE_FIELDS) {
    const counts = new Map<string, { readonly value: unknown; count: number }>();
    let presentCount = 0;
    for (const item of sourceItems) {
      const value = item.source_disclosure?.[field];
      if (value === undefined) continue;
      presentCount += 1;
      const key = stableCanonicalStringify(value);
      const existing = counts.get(key);
      if (existing === undefined) counts.set(key, { value, count: 1 });
      else existing.count += 1;
    }
    if (presentCount !== sourceItems.length) continue;
    const winner = pickModalValue(counts, sourceItems.length);
    if (winner !== undefined) result[field] = winner;
  }
  return Object.keys(result).length === 0 ? undefined : (result as PassageSourceDisclosure);
}

function pickModalValue(
  counts: ReadonlyMap<string, { readonly value: unknown; readonly count: number }>,
  total: number
): unknown {
  let best: { readonly value: unknown; readonly count: number } | undefined;
  for (const candidate of counts.values()) {
    if (best === undefined || candidate.count > best.count) best = candidate;
  }
  if (best === undefined) return undefined;
  return total === 1 || (best.count >= 2 && best.count > total / 2) ? best.value : undefined;
}

function hoistSharedDependencies(sourceItems: readonly PassageSourceItem[]): PassageDependencyExposure | undefined {
  const first = sourceItems[0]?.semantic_dependencies;
  if (first === undefined) return undefined;
  return sourceItems.every((item) => sameRecallProjectionData(item.semantic_dependencies, first))
    ? first
    : undefined;
}

function stripSharedFromItem(
  item: PassageItem,
  sharedDisclosureKeys: ReadonlyMap<string, string>,
  sharedDeps: PassageDependencyExposure | undefined
): PassageItem {
  if (item.kind !== "source_passage") return item;
  const nextDisclosure: Record<string, unknown> = {};
  if (item.source_disclosure !== undefined) {
    for (const [key, value] of Object.entries(item.source_disclosure)) {
      if (value !== undefined && sharedDisclosureKeys.get(key) !== stableCanonicalStringify(value)) {
        nextDisclosure[key] = value;
      }
    }
  }
  const { source_disclosure: _d, semantic_dependencies: _s, ...rest } = item;
  const keepDeps = item.semantic_dependencies !== undefined &&
    (sharedDeps === undefined || !sameRecallProjectionData(item.semantic_dependencies, sharedDeps));
  return {
    ...rest,
    ...(Object.keys(nextDisclosure).length === 0 ? {} : { source_disclosure: nextDisclosure as PassageSourceDisclosure }),
    ...(keepDeps ? { semantic_dependencies: item.semantic_dependencies } : {})
  };
}

function toPassageDisclosure(semantic: SourceDisclosureSemantic): PassageSourceDisclosure {
  const rep = semantic.source_representation;
  const passageRep = rep === undefined
    ? undefined
    : rep.kind === "canonical_projection"
      ? { kind: "canonical_projection" as const, source_record_count: rep.source_record_ids.length }
      : rep;
  return {
    material_kind: semantic.material_kind,
    source_binding: semantic.source_binding,
    ...(passageRep === undefined ? {} : { source_representation: passageRep }),
    evaluated_as_of: semantic.evaluated_as_of,
    validity: semantic.validity,
    temporal_state: semantic.temporal_state,
    proof_use: semantic.proof_use
  };
}

function sanitizeDependencyExposure(
  exposure: MemorySearchPageResultWire["semantic_dependencies"]
): PassageDependencyExposure | undefined {
  if (exposure === undefined) return undefined;
  const sanitizeRef = (dep: NonNullable<NonNullable<typeof exposure>["prerequisites"][number]["reference"]>) => ({
    occurrence_id: dep.occurrence_id,
    source_id: dep.source_id
  });
  return {
    status: exposure.status,
    roots: exposure.roots.map((root) => ({
      occurrence_id: root.occurrence_id,
      utf8_span: root.utf8_span,
      ...(root.previously_delivered === undefined ? {} : { previously_delivered: root.previously_delivered }),
      ...(root.dependencies === undefined ? {} : { dependencies: root.dependencies.map(sanitizeRef) })
    })),
    prerequisites: exposure.prerequisites.map((prereq) => ({
      ...(prereq.reference === undefined ? {} : { reference: sanitizeRef(prereq.reference) }),
      status: prereq.status,
      ...(prereq.utf8_span === undefined ? {} : { utf8_span: prereq.utf8_span }),
      ...(prereq.content_span === undefined ? {} : { content_span: prereq.content_span }),
      ...(prereq.content === undefined ? {} : { content: prereq.content }),
      ...(prereq.next_offset === undefined ? {} : { next_offset: prereq.next_offset }),
      ...(prereq.dependencies === undefined ? {} : { dependencies: prereq.dependencies.map(sanitizeRef) })
    }))
  };
}

function sanitizeWarnings(
  warnings: StagedWarningArray | undefined,
  rootId?: string,
  contentDigest?: string,
  workspaceId?: string
): StagedWarningArray | undefined {
  if (warnings === undefined) return undefined;
  return warnings.map((warning) => {
    const targetId = warning.target_object_id;
    const hideTarget = targetId !== undefined && (
      targetId === rootId ||
      targetId === contentDigest ||
      targetId === workspaceId ||
      targetId.startsWith("sha256:")
    );
    if (!hideTarget) return warning;
    const { target_object_id: _omitted, ...rest } = warning;
    return rest;
  });
}

function sanitizeLookupReason(
  reason: NonNullable<MemorySearchPageResultWire["source_lookup_reasons"]>[number]
): PassageSourceLookupReason {
  return {
    kind: reason.kind,
    predicate_key: reason.predicate_key,
    arguments: reason.arguments,
    qualifiers: reason.qualifiers
  };
}

type SourceUpdateCoordinates = Readonly<{
  readonly root_kind: string;
  readonly root_id: string;
  readonly source_version: string;
  readonly content_digest: string;
  readonly evidence_object_id?: string | null;
}>;

function matchesSourceUpdate(left: SourceUpdateCoordinates, right: SourceUpdateCoordinates): boolean {
  return left.root_kind === right.root_kind && left.root_id === right.root_id
    && left.source_version === right.source_version && left.content_digest === right.content_digest
    && (left.evidence_object_id ?? null) === (right.evidence_object_id ?? null);
}

function projectPassageProductUpdate(
  update: NonNullable<SoulMemorySearchResponseWire["product_updates"]>[number],
  wire: SoulMemorySearchResponseWire
): PassageProductUpdate {
  const target = update.product.target;
  if (target.kind === "memory_entry") {
    return {
      ...update,
      product: {
        ...update.product,
        target: {
          kind: target.kind,
          object_id: target.object_id,
          source_revision: target.source_revision
        }
      }
    };
  }
  const rank = wire.results.findIndex(row => row.target.kind === "source_evidence" && matchesSourceUpdate(row.target, target));
  const label = rank >= 0 ? `R${String(rank + 1).padStart(2, "0")}` :
    wire.member_index?.find(line => line.source_target !== undefined && matchesSourceUpdate(line.source_target, target))?.label;
  return {
    ...update,
    product: {
      ...update.product,
      target: {
        kind: "source_evidence",
        ...(label === undefined ? {} : { label }),
        ...(target.evidence_object_id === undefined ? {} : { evidence_object_id: target.evidence_object_id })
      }
    }
  };
}
