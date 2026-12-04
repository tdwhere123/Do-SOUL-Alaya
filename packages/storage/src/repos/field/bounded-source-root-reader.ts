import { readAdjacentSourceRoots, type AdjacentSourceRootEntry } from "./adjacent-source-root-reader.js";
import type { SqliteRelationRecallReader } from "../path/reads/relation-assertion/bounded-reader.js";
import type { SourceEvidenceTarget } from "@do-soul/alaya-protocol";
import type { BoundedCapsuleSourceReader } from "../capsules/reads/bounded-capsule-source-reader.js";
import {
  encodeCapsuleCursor,
  parseCapsuleCursor,
  SqliteEvidenceCapsuleRepo
} from "../capsules/evidence-capsule-repo.js";
import {
  BOUNDED_CURRENT_SOURCE_PAGE_RECORD_WORK,
  BOUNDED_SOURCE_RECORD_READ_WORK,
  encodeRecordCursor,
  parseRecordCursor,
  SqliteFieldSourceRecordRepo
} from "./source-repo.js";
import {
  RETAINED_SOURCE_PAYLOAD_MIN_RESERVATION,
  RETAINED_SOURCE_READ_RESERVATION
} from "./retained-source-chunks.js";
import type { SourceRecordReadAllowance } from "./source-representation-read.js";
import { StorageError } from "../../shared/errors.js";

import {
  encodeFamilyCursor, parseContentCursor, parseFamilyCursor,
  type ContentCursor, type FamilyCursor
} from "./source-root-read-cursors.js";
import {
  capsuleMetadataBytes, emptyPage, hydrateMapped, mapBoundedCapsule, mapBoundedRecord, mergePages,
  sameSourceIdentity, singleRowPage, type SourceRootHydratePage, type SourceRootPage, type SourceRootRow
} from "./source-root-read-projection.js";

export { encodeRecordCursor, encodeCapsuleCursor };
export { encodeContentCursor, type ContentCursor } from "./source-root-read-cursors.js";
export type { SourceRootHydratePage, SourceRootKind, SourceRootPage, SourceRootRow } from "./source-root-read-projection.js";

const PAGE_MAX = 512;
const DEFAULT_BYTE_LIMIT = 65_536;

export type SourceRootPageInput = Readonly<{
  readonly workspaceId: string;
  readonly query?: string;
  readonly limit: number;
  readonly nativeLimit: number;
  readonly workLimit?: number;
  readonly afterCursor: string | null;
  readonly byteLimit?: number;
  /** Total physical chunk and metadata allowance; logical byteLimit only clips exposed content. */
  readonly nativeByteLimit?: number;
}>;

type ReadAdjacentSourceTargetsInput = Omit<Parameters<typeof readAdjacentSourceRoots>[0], "records" | "relations" | "openCurrent">;

export class SqliteSourceRootRecallReader {
  private readonly records: SqliteFieldSourceRecordRepo;
  private readonly boundedCapsules: BoundedCapsuleSourceReader;

  public constructor(
    records: SqliteFieldSourceRecordRepo,
    capsules: SqliteEvidenceCapsuleRepo,
    private readonly relations?: SqliteRelationRecallReader
  ) {
    this.records = records;
    this.boundedCapsules = capsules.boundedSourceReader();
  }

  public page(input: SourceRootPageInput): SourceRootPage {
    // Enumeration stays unqueried: `query` is accepted so mixed-seed callers can
    // pass a needle without a second SQL path. Membership interleave is the observer.
    void input.query;
    const limit = Math.min(input.limit, input.nativeLimit);
    if (!Number.isSafeInteger(input.limit) || input.limit < 0 || input.limit > PAGE_MAX ||
        !Number.isSafeInteger(input.nativeLimit) || input.nativeLimit < 0 || input.nativeLimit > PAGE_MAX) {
      throw new Error("invalid source-root page limit");
    }
    const byteLimit = input.byteLimit ?? DEFAULT_BYTE_LIMIT;
    const nativeByteLimit = input.nativeByteLimit ?? byteLimit;
    if (!Number.isSafeInteger(byteLimit) || byteLimit < 1 || byteLimit > DEFAULT_BYTE_LIMIT) {
      throw new Error("invalid source-root byte limit");
    }
    if (limit === 0) {
      return emptyPage(true, input.afterCursor);
    }
    if (!Number.isSafeInteger(nativeByteLimit) || nativeByteLimit < 0) throw new Error("invalid source-root native byte limit");
    if (nativeByteLimit < RETAINED_SOURCE_READ_RESERVATION) {
      return { ...emptyPage(true, input.afterCursor), resourceLimited: true };
    }
    const after = input.afterCursor;
    const pinned = parseContentCursor(after);
    if (pinned !== null) {
      if ((input.workLimit ?? Infinity) < BOUNDED_SOURCE_RECORD_READ_WORK) {
        return { ...emptyPage(true, after), resourceLimited: true };
      }
      return this.pageFromContentCursor(input.workspaceId, pinned, after!, byteLimit,
        { workLimit: input.workLimit, nativeByteLimit });
    }
    const family = parseFamilyCursor(after) ?? (
      after === null || after.startsWith("r:")
        ? {
          recordsAfter: after,
          capsulesAfter: null,
          recordsDone: false,
          capsulesDone: false
        }
        : null
    );
    if (family !== null) {
      parseRecordCursor(family.recordsAfter);
      parseCapsuleCursor(family.capsulesAfter);
      return this.pageFamilies(input.workspaceId, family, limit, byteLimit, input.workLimit, nativeByteLimit);
    }
    if (after !== null && after.startsWith("c:")) {
      parseCapsuleCursor(after);
      return this.pageFamilies(input.workspaceId, { recordsAfter: null, capsulesAfter: after,
        recordsDone: true, capsulesDone: false }, limit, byteLimit, input.workLimit, nativeByteLimit);
    }
    throw new StorageError("VALIDATION_FAILED", "invalid source-root cursor");
  }

  public load(
    workspaceId: string,
    target: SourceEvidenceTarget
  ): SourceRootHydratePage {
    return this.read(workspaceId, target, DEFAULT_BYTE_LIMIT, 0);
  }

  public isCurrentTarget(workspaceId: string, target: SourceEvidenceTarget): boolean {
    // Usage must resolve aliases and retained revisions exactly as Recall does.
    const offsets = target.span === undefined ? [0] : [target.span.content_start, target.span.content_end];
    return offsets.every((offset) => {
      const page = this.read(workspaceId, target, 1, offset);
      return !page.unavailable && page.row !== null;
    });
  }

  public readAdjacentSourceTargets(
    input: ReadAdjacentSourceTargetsInput & { readonly beforeSteps?: never; readonly afterSteps?: never; readonly adjacentWindow?: never }
  ): readonly AdjacentSourceRootEntry<1 | 2>[];
  public readAdjacentSourceTargets(input: ReadAdjacentSourceTargetsInput): readonly AdjacentSourceRootEntry[];
  public readAdjacentSourceTargets(input: ReadAdjacentSourceTargetsInput): readonly AdjacentSourceRootEntry[] {
    return readAdjacentSourceRoots({ ...input, records: this.records, relations: this.relations,
      openCurrent: this.openCurrentSourceTarget.bind(this) });
  }

  public openCurrentSourceTarget(
    workspaceId: string,
    target: SourceEvidenceTarget,
    byteLimit = DEFAULT_BYTE_LIMIT,
    offset = 0,
    onRead?: (read: Readonly<{ readonly nativeVisits: number; readonly bytesRead: number; readonly rowVisits: number }>) => void,
    allowance?: SourceRecordReadAllowance,
    adjacentWindow?: "byte_budget"
  ):
    | { readonly status: "ok"; readonly row: SourceRootRow }
    | { readonly status: "not_found" }
    | { readonly status: "conflict"; readonly reason: string }
    | { readonly status: "unavailable"; readonly reason: string } {
    if (target.workspace_id !== workspaceId) return { status: "not_found" };
    let workLimit = allowance?.workLimit ?? Number.MAX_SAFE_INTEGER;
    let nativeByteLimit = allowance?.nativeByteLimit ?? Math.max(byteLimit + 32_768, RETAINED_SOURCE_READ_RESERVATION);
    const reportAvailability = (rowVisits: number, bytesRead: number) => {
      workLimit -= 1;
      if (allowance?.nativeByteLimit !== undefined) nativeByteLimit -= bytesRead;
      onRead?.({ nativeVisits: 1, bytesRead, rowVisits });
    };
    const observeAvailability = onRead !== undefined || allowance !== undefined ? reportAvailability : undefined;
    // Availability returns one fixed-width status row.
    const canReadAvailability = () => workLimit >= 1 && nativeByteLimit >= 128;
    if (!canReadAvailability()) return { status: "unavailable", reason: "resource_limited" };
    const availability = target.root_kind === "source_record"
      ? this.records.readTargetAvailability(workspaceId, target.root_id, observeAvailability)
      : this.boundedCapsules.readTargetAvailability(workspaceId, target.root_id, observeAvailability);
    if (availability === "not_found") return { status: "not_found" };
    if (availability !== "ok") return { status: "conflict", reason: availability };
    if (target.root_kind === "source_record" && target.evidence_object_id !== null) {
      if (!canReadAvailability()) return { status: "unavailable", reason: "resource_limited" };
      const capAvail = this.boundedCapsules.readTargetAvailability(workspaceId, target.evidence_object_id, observeAvailability);
      if (capAvail === "erased_or_quarantined") {
        return { status: "conflict", reason: "erased_or_quarantined" };
      }
    }
    if (nativeByteLimit < RETAINED_SOURCE_READ_RESERVATION || workLimit < BOUNDED_SOURCE_RECORD_READ_WORK) {
      return { status: "unavailable", reason: "resource_limited" };
    }
    const windowed = adjacentWindow === "byte_budget" && target.root_kind === "source_record";
    const hydrate = (limit: number, start: number) => {
      const page = this.hydrate(workspaceId, target, limit, start, nativeByteLimit, workLimit, false, windowed);
      const nativeVisits = Math.max(1, page.nativeWork ?? page.rowsRead);
      const bytesRead = page.bytesRead + (page.metadataBytes ?? 0);
      workLimit -= nativeVisits;
      nativeByteLimit -= bytesRead;
      onRead?.({ nativeVisits, bytesRead, rowVisits: page.rowsRead });
      return page;
    };
    const page = hydrate(byteLimit, offset);
    if (windowed && page.row !== null && !page.unavailable) {
      let row = page.row;
      // Retained source is stored in UTF-8-aligned chunks. A window can cross a chunk boundary.
      while (!row.content_complete && row.content_end === row.delivery_fallback_end && row.content_end - offset < byteLimit) {
        const tail = hydrate(byteLimit - (row.content_end - offset), row.content_end);
        if (tail.resourceLimited && tail.row === null) return { status: "unavailable", reason: "resource_limited" };
        if (tail.unavailable || tail.row === null) return { status: "conflict", reason: "identity_or_dependency_unavailable" };
        if (tail.row.content_end === row.content_end) break;
        row = { ...row, content: (row.content ?? "") + (tail.row.content ?? ""),
          content_end: tail.row.content_end, content_complete: tail.row.content_complete,
          delivery_fallback_end: tail.row.delivery_fallback_end };
      }
      return { status: "ok", row };
    }
    if (page.row !== null && !page.unavailable) return { status: "ok", row: page.row };
    if (page.resourceLimited && !page.unavailable) return { status: "unavailable", reason: "resource_limited" };
    return { status: "conflict", reason: "identity_or_dependency_unavailable" };
  }

  public hydrate(
    workspaceId: string,
    target: SourceEvidenceTarget,
    byteLimit = DEFAULT_BYTE_LIMIT,
    offset = 0,
    nativeByteLimit = byteLimit,
    workLimit = Number.MAX_SAFE_INTEGER,
    deliveryBoundaries = false,
    firstDeliveryUnit = false
  ): SourceRootHydratePage {
    if (!Number.isSafeInteger(nativeByteLimit) || nativeByteLimit < 0) throw new Error("invalid source-root native byte limit");
    const boundedPayloadSourceRecord = deliveryBoundaries && target.root_kind === "source_record";
    const minReservation = boundedPayloadSourceRecord
      ? RETAINED_SOURCE_PAYLOAD_MIN_RESERVATION
      : RETAINED_SOURCE_READ_RESERVATION;
    if (nativeByteLimit < minReservation || workLimit < BOUNDED_SOURCE_RECORD_READ_WORK) return {
      row: null, rowsRead: 0, bytesRead: 0, unavailable: false, resourceLimited: true };
    const page = this.read(workspaceId, target, byteLimit, offset, {
      nativeByteLimit,
      workLimit,
      ...(boundedPayloadSourceRecord ? { baseByteReservation: RETAINED_SOURCE_PAYLOAD_MIN_RESERVATION } : {})
    }, firstDeliveryUnit);
    if (!deliveryBoundaries || page.row === null || page.unavailable) return page;
    const read = target.root_kind === "source_record"
      ? this.records.readDeliveryBoundaries(workspaceId, target.root_id,
        { start: page.row.content_start, end: page.row.content_end },
        Math.max(0, workLimit - (page.nativeWork ?? page.rowsRead)),
        Math.max(0, nativeByteLimit - page.bytesRead - (page.metadataBytes ?? 0)), firstDeliveryUnit)
      : { boundaries: { status: "available" as const, spans: [] }, nativeWork: 0, metadataBytes: 0, rowsRead: 0 };
    return { ...page, row: { ...page.row, delivery_boundaries: read.boundaries }, rowsRead: page.rowsRead + read.rowsRead,
      metadataBytes: (page.metadataBytes ?? 0) + read.metadataBytes,
      nativeWork: (page.nativeWork ?? page.rowsRead) + read.nativeWork };
  }

  private read(
    workspaceId: string,
    target: SourceEvidenceTarget,
    byteLimit: number,
    offset: number,
    allowance?: SourceRecordReadAllowance,
    firstDeliveryUnit = false
  ): SourceRootHydratePage {
    if (
      !Number.isSafeInteger(byteLimit) || byteLimit < 1 || byteLimit > DEFAULT_BYTE_LIMIT
    ) {
      throw new Error("invalid source-root byte limit");
    }
    if (target.workspace_id !== workspaceId) {
      return { row: null, rowsRead: 0, bytesRead: 0, unavailable: true };
    }
    if (target.root_kind === "source_record") {
      const bounded = this.records.findByIdBounded(workspaceId, target.root_id, byteLimit, offset, allowance);
      if (bounded === null) {
        return { row: null, rowsRead: 0, bytesRead: 0, unavailable: true };
      }
      const mapped = mapBoundedRecord(bounded, offset, firstDeliveryUnit);
      const rowsRead = bounded.rowsRead ?? 1;
      const baseWork = rowsRead === 0 ? 0 : BOUNDED_SOURCE_RECORD_READ_WORK;
      if (bounded.resourceLimited) return { row: null, rowsRead, bytesRead: bounded.nativeBytes,
        metadataBytes: bounded.metadataBytes, nativeWork: baseWork + bounded.dependencyWork, unavailable: false, resourceLimited: true };
      return { ...hydrateMapped(mapped, target, bounded.nativeBytes), metadataBytes: bounded.metadataBytes,
        nativeWork: baseWork + bounded.dependencyWork };
    }
    const capsule = this.boundedCapsules.read(workspaceId, target.root_id, byteLimit, offset);
    if (capsule === null) {
      return { row: null, rowsRead: 0, bytesRead: 0, unavailable: true };
    }
    const mapped = mapBoundedCapsule(capsule, byteLimit, offset, firstDeliveryUnit);
    if (mapped === null || !sameSourceIdentity(mapped, target)) {
      return { row: null, rowsRead: 1, bytesRead: capsule.nativeBytes,
        metadataBytes: capsuleMetadataBytes(capsule), nativeWork: 2, unavailable: true };
    }
    return {
      row: mapped,
      rowsRead: 1,
      bytesRead: capsule.nativeBytes,
      metadataBytes: capsuleMetadataBytes(capsule),
      nativeWork: 2,
      unavailable: false,
      ...(mapped.content_complete ? {} : { resourceLimited: true, contentWindowClipped: true })
    };
  }

  private pageFromContentCursor(
    workspaceId: string,
    pin: ContentCursor,
    originalCursor: string,
    byteLimit: number,
    allowance?: SourceRecordReadAllowance
  ): SourceRootPage {
    const continued = this.readPinnedChunk(workspaceId, pin, byteLimit, allowance);
    if (continued === null) return { ...emptyPage(true, originalCursor), unavailable: true };
    return { ...continued.page, truncated: true,
      // Refused content work must retain the observer's opaque literal and pending-root state.
      committedThrough: continued.page.resourceLimited || continued.page.unavailable
        ? originalCursor : pin.afterCursor ?? continued.collectionCursor };
  }

  private readPinnedChunk(
    workspaceId: string,
    pin: ContentCursor,
    byteLimit: number,
    allowance?: SourceRecordReadAllowance
  ): Readonly<{
    readonly page: SourceRootPage;
    readonly collectionCursor: string | null;
  }> | null {
    if (pin.kind === "source_record") {
      const bounded = this.records.findByIdBounded(workspaceId, pin.rootId, byteLimit, pin.offset, allowance);
      if (bounded === null) return null;
      const mapped = mapBoundedRecord(bounded, pin.offset);
      if (mapped === null || bounded.record === null) return { page: { ...emptyPage(true, pin.afterCursor ?? null),
        nativeVisits: 1, rowsRead: 1, nativeWork: BOUNDED_SOURCE_RECORD_READ_WORK + bounded.dependencyWork, metadataBytes: bounded.metadataBytes,
        nativeBytes: bounded.nativeBytes, bytesRead: bounded.nativeBytes,
        resourceLimited: bounded.resourceLimited === true, unavailable: bounded.resourceLimited !== true },
        collectionCursor: pin.afterCursor ?? null };
      const collectionCursor = encodeRecordCursor({
        afterRecordedAt: bounded.record.recorded_at,
        afterRecordId: bounded.record.record_id
      });
      return { page: { ...singleRowPage(mapped, bounded.nativeBytes, collectionCursor), metadataBytes: bounded.metadataBytes,
        nativeWork: BOUNDED_SOURCE_RECORD_READ_WORK + bounded.dependencyWork }, collectionCursor };
    }
    const capsule = this.boundedCapsules.read(workspaceId, pin.rootId, byteLimit, pin.offset);
    if (capsule === null) {
      return null;
    }
    const mapped = mapBoundedCapsule(capsule, byteLimit, pin.offset);
    if (mapped === null) return null;
    const collectionCursor = encodeCapsuleCursor({
      afterCreatedAt: capsule.created_at,
      afterObjectId: capsule.object_id
    });
    return {
      page: { ...singleRowPage(mapped, capsule.nativeBytes, collectionCursor),
        metadataBytes: capsuleMetadataBytes(capsule), nativeWork: 2 },
      collectionCursor
    };
  }

  private pageFamilies(
    workspaceId: string,
    family: FamilyCursor,
    limit: number,
    byteLimit: number,
    workLimit = Number.MAX_SAFE_INTEGER,
    nativeByteLimit = DEFAULT_BYTE_LIMIT
  ): SourceRootPage {
    let next = family;
    let result = emptyPage(true, encodeFamilyCursor(family));
    while (result.nativeVisits < limit && (!next.recordsDone || !next.capsulesDone)) {
      const takeCapsule = next.recordsDone || !next.capsulesDone && next.nextFamily === "capsule";
      const minimum = takeCapsule ? BOUNDED_SOURCE_RECORD_READ_WORK : BOUNDED_CURRENT_SOURCE_PAGE_RECORD_WORK;
      if (workLimit - (result.nativeWork ?? 0) < minimum) {
        result = { ...result, resourceLimited: true };
        break;
      }
      if (nativeByteLimit - result.bytesRead - (result.metadataBytes ?? 0) < RETAINED_SOURCE_READ_RESERVATION) {
        result = { ...result, resourceLimited: true };
        break;
      }
      const page = takeCapsule ? this.pageCapsules(workspaceId, next.capsulesAfter, 1, byteLimit)
        : this.pageRecords(workspaceId, next.recordsAfter, 1, byteLimit, {
          workLimit: workLimit - (result.nativeWork ?? 0), nativeByteLimit: nativeByteLimit - result.bytesRead - (result.metadataBytes ?? 0) });
      result = mergePages(result, page);
      if (page.unavailable || page.resourceLimited) break;
      next = { ...next, nextFamily: takeCapsule ? "record" : "capsule",
        ...(takeCapsule ? { capsulesAfter: page.committedThrough, capsulesDone: !page.truncated }
          : { recordsAfter: page.committedThrough, recordsDone: !page.truncated }) };
    }
    return { ...result, committedThrough: encodeFamilyCursor(next), truncated: !next.recordsDone || !next.capsulesDone };
  }

  private pageRecords(
    workspaceId: string,
    after: string | null,
    limit: number,
    byteLimit: number,
    allowance?: SourceRecordReadAllowance
  ): SourceRootPage {
    const cursor = parseRecordCursor(after);
    const page = this.records.listPageBounded(workspaceId, {
      limit,
      afterRecordedAt: cursor.afterRecordedAt,
      afterRecordId: cursor.afterRecordId,
      currentOnly: true
    }, byteLimit, allowance);
    const rows = page.rows.flatMap((read) => {
      const mapped = mapBoundedRecord(read, 0);
      return mapped === null ? [] : [mapped];
    });
    const bytesRead = page.rows.reduce((sum, read) => sum + read.nativeBytes, 0);
    return {
      rows,
      nativeVisits: page.rows.length,
      nativeBytes: bytesRead,
      rowsRead: page.rows.length,
      bytesRead,
      metadataBytes: page.rows.reduce((sum, row) => sum + row.metadataBytes, 0),
      nativeWork: Math.max(1, page.rows.reduce((sum, row) => sum + BOUNDED_CURRENT_SOURCE_PAGE_RECORD_WORK + row.dependencyWork, 0)),
      truncated: page.truncated,
      committedThrough: page.committedThrough,
      unavailable: page.unavailable === true && !page.rows.some(row => row.resourceLimited),
      resourceLimited: page.rows.some(row => row.resourceLimited)
    };
  }

  private pageCapsules(
    workspaceId: string,
    after: string | null,
    limit: number,
    byteLimit: number
  ): SourceRootPage {
    const cursor = parseCapsuleCursor(after);
    const candidates = this.boundedCapsules.page(workspaceId, cursor, limit, byteLimit);
    const rows = candidates.flatMap((row) => {
      const mapped = row.linked === 1 ? null : mapBoundedCapsule(row, byteLimit, 0);
      return mapped === null ? [] : [mapped];
    });
    const bytesRead = candidates.reduce(
      (sum, row) => sum + row.nativeBytes,
      0
    );
    return {
      rows,
      nativeVisits: candidates.length,
      nativeBytes: bytesRead,
      rowsRead: candidates.length,
      bytesRead,
      metadataBytes: candidates.reduce((sum, row) => sum + capsuleMetadataBytes(row), 0),
      nativeWork: Math.max(1, candidates.length * 5),
      truncated: candidates.length === limit,
      committedThrough: candidates.length === 0 ? after : encodeCapsuleCursor({
        afterCreatedAt: candidates.at(-1)!.created_at, afterObjectId: candidates.at(-1)!.object_id
      }),
      unavailable: candidates.some((row) => row.linked === 0 && (row.digest === null || row.prefix === null))
    };
  }
}
