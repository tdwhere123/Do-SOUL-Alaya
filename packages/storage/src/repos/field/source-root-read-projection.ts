import type { SourceDeliveryBoundaries, SourceEvidenceTarget, SourceRepresentation } from "@do-soul/alaya-protocol";
import type { BoundedCapsuleSource } from "../capsules/reads/bounded-capsule-source-reader.js";
import type { FieldSourceRecordRow } from "./ports.js";
import { trimUtf8Prefix, type BoundedSourceRecordRead } from "./source-repo.js";

export type SourceRootKind = "source_record" | "evidence_capsule";

export type SourceRootRow = Readonly<{
  readonly kind: SourceRootKind;
  readonly workspace_id: string;
  readonly root_id: string;
  readonly revision: string;
  readonly digest: string;
  readonly evidence_object_id: string | null;
  readonly evidence_verified?: boolean;
  readonly event_time: string | null;
  readonly role?: string;
  readonly content?: string;
  readonly content_start: number;
  readonly content_end: number;
  readonly content_complete: boolean;
  readonly original_complete: boolean;
  readonly retained_extent: "body" | "excerpt" | "gist";
  readonly source_representation?: SourceRepresentation;
  readonly delivery_boundaries?: SourceDeliveryBoundaries;
  readonly delivery_fallback_end?: number;
  readonly scope_class?: string;
  readonly valid_from?: string | null;
  readonly valid_to?: string | null;
}>;

export type SourceRootPage = Readonly<{
  readonly rows: readonly SourceRootRow[];
  readonly nativeVisits: number;
  readonly nativeBytes: number;
  readonly rowsRead: number;
  readonly bytesRead: number;
  readonly metadataBytes?: number;
  readonly nativeWork?: number;
  readonly truncated: boolean;
  readonly committedThrough: string | null;
  readonly unavailable: boolean;
  readonly resourceLimited?: boolean;
}>;

export type SourceRootHydratePage = Readonly<{
  readonly row: SourceRootRow | null;
  readonly rowsRead: number;
  readonly bytesRead: number;
  readonly metadataBytes?: number;
  readonly nativeWork?: number;
  readonly unavailable: boolean;
  readonly resourceLimited?: boolean;
  readonly contentWindowClipped?: boolean;
}>;

export function mergePages(left: SourceRootPage, right: SourceRootPage): SourceRootPage {
  return {
    rows: [...left.rows, ...right.rows],
    nativeVisits: left.nativeVisits + right.nativeVisits,
    nativeBytes: left.nativeBytes + right.nativeBytes,
    rowsRead: left.rowsRead + right.rowsRead,
    bytesRead: left.bytesRead + right.bytesRead,
    metadataBytes: (left.metadataBytes ?? 0) + (right.metadataBytes ?? 0),
    nativeWork: (left.nativeWork ?? left.nativeVisits) + (right.nativeWork ?? right.nativeVisits),
    truncated: left.truncated || right.truncated,
    committedThrough: right.committedThrough ?? left.committedThrough,
    unavailable: left.unavailable || right.unavailable
    , resourceLimited: left.resourceLimited || right.resourceLimited
  };
}

export function singleRowPage(
  row: SourceRootRow,
  bytesRead: number,
  committedThrough: string | null
): SourceRootPage {
  return {
    rows: [row],
    nativeVisits: 1,
    nativeBytes: bytesRead,
    rowsRead: 1,
    bytesRead,
    truncated: false,
    committedThrough,
    unavailable: false
  };
}

export function emptyPage(truncated: boolean, committedThrough: string | null): SourceRootPage {
  return {
    rows: [],
    nativeVisits: 0,
    nativeBytes: 0,
    rowsRead: 0,
    bytesRead: 0,
    truncated,
    committedThrough,
    unavailable: false
  };
}

export function mapBoundedRecord(read: BoundedSourceRecordRead, offset: number, firstDeliveryUnit = false): SourceRootRow | null {
  if (read.invalidOffset || read.record === null || read.record.source_body === null) return null;
  const end = offset + read.prefixBytes;
  return {
    ...sourceRecordRoot(read.record, read.evidenceVerified),
    content: read.record.source_body,
    content_start: offset,
    content_end: end,
    ...(!firstDeliveryUnit || read.chunkEnd === undefined ? {} : { delivery_fallback_end: read.chunkEnd }),
    content_complete: end === read.bodyBytes
  };
}

function sourceRecordRoot(row: FieldSourceRecordRow, evidenceVerified: boolean): Omit<
  SourceRootRow,
  "content" | "content_start" | "content_end" | "content_complete"
> {
  const role = speakerRole(row.speaker);
  const scopeClass = sourceScopeClass(row.scope_class);
  return {
    kind: "source_record",
    workspace_id: row.workspace_id,
    root_id: row.record_id,
    revision: row.source_version,
    digest: row.content_digest,
    evidence_object_id: evidenceVerified ? row.evidence_object_id : null,
    ...(evidenceVerified ? { evidence_verified: true } : {}),
    event_time: row.event_time,
    ...(role === undefined ? {} : { role }),
    original_complete: row.source_representation?.kind === "original_body",
    retained_extent: "body",
    ...(row.source_representation === undefined ? {} : { source_representation: row.source_representation }),
    ...(scopeClass === undefined ? {} : { scope_class: scopeClass }),
    valid_from: row.valid_from,
    valid_to: row.valid_to
  };
}

function speakerRole(value: string | null | undefined): "user" | "assistant" | "system" | undefined {
  if (value === "user" || value === "assistant" || value === "system") return value;
  return undefined;
}

function sourceScopeClass(
  value: string | null | undefined
): "project" | "global_domain" | "global_core" | undefined {
  if (value === "project" || value === "global_domain" || value === "global_core") return value;
  return undefined;
}

export function mapBoundedCapsule(
  capsule: BoundedCapsuleSource,
  byteLimit: number,
  offset: number,
  firstDeliveryUnit = false
): SourceRootRow | null {
  if (capsule.prefix === null || capsule.digest === null || capsule.body_bytes === null
    || offset > capsule.body_bytes || (capsule.prefix.length > 0 && (capsule.prefix[0]! & 0xc0) === 0x80)) return null;
  const text = trimUtf8Prefix(capsule.prefix, byteLimit).toString("utf8");
  return {
    kind: "evidence_capsule",
    workspace_id: capsule.workspace_id,
    root_id: capsule.object_id,
    revision: capsule.updated_at,
    digest: capsule.digest,
    evidence_object_id: capsule.object_id,
    evidence_verified: true,
    event_time: capsule.event_time,
    content: text,
    content_start: offset,
    content_end: offset + Buffer.byteLength(text, "utf8"),
    ...(!firstDeliveryUnit || capsule.chunkEnd === undefined ? {} : { delivery_fallback_end: capsule.chunkEnd }),
    content_complete: offset + Buffer.byteLength(text, "utf8") === capsule.body_bytes,
    // Capsule gist/excerpt are retained reductions, not the original body.
    original_complete: false,
    retained_extent: capsule.retained_extent
  };
}

export function capsuleMetadataBytes(row: BoundedCapsuleSource): number {
  return Object.entries(row).reduce((sum, [key, value]) =>
    sum + (key !== "prefix" && typeof value === "string" ? Buffer.byteLength(value, "utf8") : 0), row.metadataBytes ?? 0);
}

export function sameSourceIdentity(row: SourceRootRow, target: SourceEvidenceTarget): boolean {
  // Evidence id is a bind diagnostic; current source identity is root/revision/digest.
  return row.kind === target.root_kind
    && row.root_id === target.root_id
    && row.revision === target.source_version
    && row.digest === target.content_digest;
}

export function hydrateMapped(
  mapped: SourceRootRow | null,
  target: SourceEvidenceTarget,
  fallbackBytes: number
): SourceRootHydratePage {
  if (mapped === null || !sameSourceIdentity(mapped, target)) {
    return { row: null, rowsRead: 1, bytesRead: fallbackBytes, unavailable: true };
  }
  return {
    row: mapped,
    rowsRead: 1,
    bytesRead: fallbackBytes,
    unavailable: false,
    ...(mapped.content_complete ? {} : { resourceLimited: true, contentWindowClipped: true })
  };
}
