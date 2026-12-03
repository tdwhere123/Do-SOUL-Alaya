import { MemoryDimension, ScopeClass, type SourceDeliveredSpan, type SourceRepresentation } from "@do-soul/alaya-protocol";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import { projectSourceDisclosure } from "./source-disclosure.js";

export function rememberPreview(
  previews: Map<string, string>,
  cacheKey: string,
  objectId: string | undefined,
  preview: string
): void {
  previews.set(cacheKey, preview);
  if (objectId !== undefined && objectId !== cacheKey) previews.set(objectId, preview);
}

export function forgetPreview(
  previews: Map<string, string>,
  cacheKey: string,
  objectId: string | undefined
): void {
  previews.delete(cacheKey);
  if (objectId !== undefined) previews.delete(objectId);
}

export function rememberMetadata(
  metadata: Record<string, RecallSourceMetadata>,
  cacheKey: string,
  objectId: string | undefined,
  value: RecallSourceMetadata
): void {
  metadata[cacheKey] = value;
  if (objectId !== undefined && objectId !== cacheKey) metadata[objectId] = value;
}

export function sourceMetadataFrom(row: Readonly<{
  readonly source_lookup_reasons?: RecallSourceMetadata["source_lookup_reasons"];
  readonly evidence_refs?: readonly string[];
  readonly staged_warnings?: RecallSourceMetadata["staged_warnings"];
  readonly dimension?: string;
  readonly scope_class?: string;
  readonly retained_extent?: "body" | "excerpt" | "gist";
  readonly source_representation?: SourceRepresentation;
  readonly delivery_boundaries?: import("@do-soul/alaya-protocol").SourceDeliveryBoundaries;
  readonly valid_from?: string | null;
  readonly valid_to?: string | null;
}>, asOf?: string, rootKind?: "source_record" | "evidence_capsule"): RecallSourceMetadata {
  const dimension = knownEnum(row.dimension, MemoryDimension);
  const scopeClass = knownEnum(row.scope_class, ScopeClass);
  return {
    ...(row.delivery_boundaries === undefined ? {} : { delivery_boundaries: row.delivery_boundaries }),
    ...(row.source_lookup_reasons === undefined ? {} : { source_lookup_reasons: row.source_lookup_reasons }),
    ...(row.evidence_refs === undefined ? {} : { evidence_refs: row.evidence_refs }),
    ...(row.staged_warnings === undefined ? {} : { staged_warnings: row.staged_warnings }),
    ...(dimension === undefined ? {} : { dimension }),
    ...(scopeClass === undefined ? {} : { scope_class: scopeClass }),
    ...(rootKind === undefined || asOf === undefined ? {} : { source_disclosure: projectSourceDisclosure({
      material_kind: rootKind === "source_record" ? "original_body"
        : row.retained_extent === "gist" ? "retained_gist" : "retained_excerpt",
      evaluated_as_of: asOf,
      ...(rootKind === "source_record" ? { source: row } : {})
    }) })
  };
}

function knownEnum<T extends string>(
  value: string | undefined,
  allowed: Readonly<Record<string, T>>
): T | undefined {
  return (Object.values(allowed) as readonly string[]).includes(value ?? "")
    ? value as T
    : undefined;
}

type HydrateSpanRow = Readonly<{
  readonly content?: string;
  readonly content_start?: number;
  readonly content_end?: number;
  readonly content_complete?: boolean;
  readonly original_complete?: boolean;
  readonly retained_extent?: string;
}>;

export function deliveredSpanFromHydrate(
  row: HydrateSpanRow,
  offset: number,
  contentComplete: boolean
): SourceDeliveredSpan {
  const start = nonNegativeInt(row.content_start) ?? offset;
  const contentEnd = start + Buffer.byteLength(row.content ?? "", "utf8");
  const end = contentEnd;
  const originalComplete = row.original_complete ?? true;
  return {
    content_start: start,
    content_end: end,
    retained_extent: retainedExtentFromHydrate(row, originalComplete),
    content_complete: contentComplete,
    original_complete: originalComplete
  };
}

function nonNegativeInt(value: number | undefined): number | undefined {
  return Number.isSafeInteger(value) && value !== undefined && value >= 0 ? value : undefined;
}

function retainedExtentFromHydrate(
  row: HydrateSpanRow,
  originalComplete: boolean
): SourceDeliveredSpan["retained_extent"] {
  if (row.retained_extent === "body" || row.retained_extent === "excerpt" || row.retained_extent === "gist") {
    return row.retained_extent;
  }
  // Observer hydrate currently drops retained_extent; incomplete originals are
  // retained reductions, never the body.
  return originalComplete ? "body" : "excerpt";
}
