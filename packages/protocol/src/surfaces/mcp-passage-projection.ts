import { z } from "zod";
import { type StagedWarningArray } from "../governance/staged-warning.js";
import { indexEntryCacheKey, type IndexEntry } from "../recall/conditional-field/index-view.js";
import {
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
  type PassageContinuity,
  type PassageDependencyExposure, type PassageDirectoryAttribution, type PassageGovernedItem, type PassageSourceDisclosure,
  type PassageItem, type PassageProductUpdate,
  type PassageSourceItem, type PassageSourceLookupReason, type SoulOpenPointerPassageResponse,
  type SoulRecallPassageResponse
} from "./mcp-passage.js";

import {
  deriveCoverageAndFragments, resolveValidOpenAt, withIssuedFragmentSpans,
  type FragmentAttributionResolver, type FragmentSpanIssuer, type PassageItemEnrichmentFragment
} from "./mcp-passage-geometry.js";
import {
  hoistSharedQualifiers, sanitizeDependencyExposure, sanitizeLookupReason, sanitizeWarnings, toPassageDisclosure
} from "./mcp-passage-qualifiers.js";

export type { FragmentSpanIssuer } from "./mcp-passage-geometry.js";

type PassageItemEnrichment = Readonly<{
  readonly open_at?: number;
  readonly extra_fragments?: readonly PassageItemEnrichmentFragment[];
}>;

export type ProjectPassageRecallOptions = Readonly<{
  readonly continuityByLabel?: Readonly<Record<string, PassageContinuity>>;
  readonly directoryAttributionByLabel?: Readonly<Record<string, PassageDirectoryAttribution>>;
  readonly enrichmentByEntryKey?: Readonly<Record<string, PassageItemEnrichment>>;
  readonly enrichmentByLabel?: Readonly<Record<string, PassageItemEnrichment>>;
  readonly issueFragmentSpans?: FragmentSpanIssuer;
  readonly resolveFragmentAttribution?: FragmentAttributionResolver;
}>;

export type ProjectPassageOpenPointerOptions =
  | Readonly<{
      readonly address_mode: "label";
      readonly delivery_id: string;
      readonly label: string;
      readonly as_of?: string;
      readonly adjacent_bindings?: readonly Readonly<{ readonly delivery_id: string; readonly label: string }>[];
      readonly issueFragmentSpans?: FragmentSpanIssuer;
      readonly resolveFragmentAttribution?: FragmentAttributionResolver;
    }>
  | Readonly<{
      readonly address_mode: "source_target" | "object_id";
      readonly as_of?: string;
      readonly issueFragmentSpans?: FragmentSpanIssuer;
      readonly resolveFragmentAttribution?: FragmentAttributionResolver;
    }>;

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
    return projectRecallPassageIssuedSpans(wire, issuedSpanBase, options, allocation?.reuseIssuedSpans);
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

/** Add opt-in metadata to the base already projected from this wire and the same options. */
function projectRecallPassageIssuedSpans(
  wire: SoulMemorySearchResponseWire,
  base: SoulRecallPassageResponse,
  options: ProjectPassageRecallOptions | undefined,
  canReuse: ((spans: readonly PublicIssuedSpan[]) => boolean) | undefined
): SoulRecallPassageResponse {
  if (options?.issueFragmentSpans === undefined) return base;
  const { issueFragmentSpans, resolveFragmentAttribution } = options;
  if (base.delivery_id !== wire.delivery_id || base.items.length !== wire.results.length) {
    throw new TypeError("Issued spans must be projected onto the base recall page");
  }
  const items = base.items.map((item, offset) => {
    const target = wire.results[offset]?.target;
    if (item.kind !== "source_passage" || target?.kind !== "source_evidence" || item.fragments.length === 0) return item;
    const { root_id, source_version, content_digest } = target;
    const pin = { root_id, source_version, content_digest };
    const fragments = item.fragments.map((fragment) => {
      const issued = withIssuedFragmentSpans(fragment, pin, issueFragmentSpans, resolveFragmentAttribution);
      if (issued === fragment) return fragment;
      return issued.issued_spans !== undefined && canReuse?.(issued.issued_spans) === true
        ? Object.freeze(issued) : PassageFragmentSchema.parse(issued);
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
    issueFragmentSpans: options?.issueFragmentSpans,
    resolveFragmentAttribution: options?.resolveFragmentAttribution
  });
  const adjacent = (response.adjacent_context ?? []).map((adj, idx) => {
    const binding = isLabelMode ? options.adjacent_bindings?.[idx] : undefined;
    const adjDisclosure = toPassageDisclosure(sourceDisclosure(adj.source_disclosure));
    const adjTarget = !isLabelMode && adj.target.kind === "source_evidence"
      ? toCompactSourceTarget(adj.target)
      : undefined;
    return {
      relation: adj.relation,
      step: adj.step,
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
        issueFragmentSpans: options?.issueFragmentSpans,
        resolveFragmentAttribution: options?.resolveFragmentAttribution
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
    issueFragmentSpans: options?.issueFragmentSpans,
    resolveFragmentAttribution: options?.resolveFragmentAttribution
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
  readonly resolveFragmentAttribution?: FragmentAttributionResolver;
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
