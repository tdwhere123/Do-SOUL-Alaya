import {
  indexEntryCacheKey, indexMemoryObjectId, sameSourceEvidenceRoot,
  sourceDisclosure, sourceEvidenceRootKey, sourceRecallTarget, type IndexEntry, type InformationIndex,
  type ManifestationState, type PayloadContinuationRequest, type SourceDeliveredSpan,
  type SourceEvidenceTarget
} from "@do-soul/alaya-protocol";
import type { BoundSourceFacts } from "../conditional-field/engine/binding-environment.js";
import type { ObserverReaders, SourceRootObserverRow } from "../conditional-field/observers/observe-ports.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import { deliveredSpanFromHydrate, sourceMetadataFrom, rememberPreview, forgetPreview, rememberMetadata } from "./source-payload-metadata.js";
import { sourceDeliveryEnds } from "./source-delivery-prefix.js";
import { classifyNextExtensionDependencies } from "./source-dependency-delivery.js";
import { readSourcePayload } from "./source-payload-read.js";

type SourcePayloadInput = Readonly<{
  readonly sourceFacts?: ReadonlyMap<string, BoundSourceFacts>;
  readonly previewCache?: Readonly<Record<string, string>>;
  readonly readers: ObserverReaders;
  readonly workspaceId: string;
  readonly authorizedScopes?: readonly string[] | null;
  readonly asOf?: string;
  readonly remainingMemoryBytes: number;
  /** Surface delivery envelope in bytes; hydrated text is a bounded prefix of it. */
  readonly contentByteBudget?: number;
  /** Page token budget for membership pages; stops tail source hydration once filled. */
  readonly membershipTokenBudget?: number;
  /** Bounded native reads and page-local retention for initial ordinary passages. */
  readonly balanceMembershipHydration?: boolean;
  /** Admitted-condition delivery opens ordinary roots at one physical unit even without association. */
  readonly ordinaryDeliveryUnit?: boolean;
  readonly openingSpeaker?: "user" | "assistant";
  readonly openingQuery?: string;
  readonly shortTurnBracket?: NonNullable<import("../conditional-field/observers/observe-ports.js").NativeSourceNomination["short_turn_bracket"]>;
  readonly manifestationFor: (objectId: string) => ManifestationState;
  readonly payloadContinuation?: PayloadContinuationRequest;
  readonly onSourceReadFailure?: (work: Readonly<{ native_visits?: number; native_bytes?: number }>) => void;
}>;
export class SourceIndexPayload {
  public readonly previews: Map<string, string>;
  public sourceMetadata: Record<string, RecallSourceMetadata> = {};
  public remainingMemoryBytes: number;
  protected nativeVisits = 0;
  protected nativeRows = 0;
  protected nativeBytes = 0;
  protected admittedBytes = 0;
  protected readonly deliveredSpans = new Map<string, SourceDeliveredSpan>();
  protected readonly deliveryUnits = new Map<string, Readonly<{ start_byte: number; end_byte: number }>>();
  // Source previews are re-read on every page, so their bytes are page-local, not field retention.
  private sourceBytes = 0;
  private readonly sourcePreviewKeys = new Set<string>();
  private readonly snapshotDiscarders = new Set<() => void>();

  public constructor(protected readonly input: SourcePayloadInput) {
    this.previews = new Map(Object.entries(input.previewCache ?? {}));
    this.remainingMemoryBytes = input.remainingMemoryBytes;
  }

  protected consumeMemory(bytes: number): void {
    this.remainingMemoryBytes = Math.max(0, this.remainingMemoryBytes - bytes);
    this.admittedBytes += bytes;
  }

  protected consumeSourceMemory(bytes: number, cacheKey: string): void {
    const debited = Math.min(bytes, this.remainingMemoryBytes);
    this.consumeMemory(bytes);
    this.sourceBytes += debited;
    this.sourcePreviewKeys.add(cacheKey);
  }

  /** Bytes commit will return; retention checks before commit may count them. */
  public get releasableSourceBytes(): number { return this.sourceBytes; }

  public get balancedMembershipHydration(): boolean { return this.input.balanceMembershipHydration === true; }

  /** After the page is fitted: return source hydration bytes and drop those previews before the field is retained. */
  public releaseSourceHydration(): number {
    const released = this.sourceBytes;
    this.remainingMemoryBytes += released;
    this.sourceBytes = 0;
    for (const key of this.sourcePreviewKeys) this.previews.delete(key);
    this.sourcePreviewKeys.clear();
    for (const discard of this.snapshotDiscarders) discard();
    this.snapshotDiscarders.clear();
    return released;
  }

  public discardSourceHydration(): void {
    for (const key of this.sourcePreviewKeys) delete this.sourceMetadata[key];
    this.releaseSourceHydration();
    this.deliveredSpans.clear();
    this.deliveryUnits.clear();
  }

  public applyDeliveredSpans(index: InformationIndex): InformationIndex {
    if (this.deliveredSpans.size === 0) return index;
    return { ...index, entries: index.entries.map((entry) => this.stampDeliveredSpan(entry)) };
  }

  public lockDeliveredFragment(
    entry: IndexEntry,
    contentPreview: string,
    span?: SourceDeliveredSpan
  ): void {
    const cacheKey = indexEntryCacheKey(entry);
    const objectId = indexMemoryObjectId(entry);
    if (entry.target.kind === "source_evidence") {
      const rawPreview = contentPreview === "[empty source]" && this.previews.get(cacheKey) === ""
        ? ""
        : contentPreview;
      rememberPreview(this.previews, cacheKey, objectId, rawPreview);
      this.sourcePreviewKeys.add(cacheKey);
      if (span !== undefined) this.deliveredSpans.set(sourceEvidenceRootKey(entry.target), span);
      return;
    }
    rememberPreview(this.previews, cacheKey, objectId, contentPreview);
  }

  public deliveredSpanFor(entry: IndexEntry): SourceDeliveredSpan | undefined {
    return entry.target.kind !== "source_evidence" ? undefined
      : this.deliveredSpans.get(sourceEvidenceRootKey(entry.target)) ?? entry.target.span;
  }

  public applyVerifiedExtension(entry: IndexEntry, preview: string, span: SourceDeliveredSpan,
    deliveryBoundaries?: RecallSourceMetadata["delivery_boundaries"]): void {
    if (entry.target.kind !== "source_evidence") return;
    const rootKey = sourceEvidenceRootKey(entry.target), cacheKey = indexEntryCacheKey(entry);
    rememberPreview(this.previews, cacheKey, undefined, preview); this.sourcePreviewKeys.add(cacheKey);
    this.deliveredSpans.set(rootKey, span);
    if (this.deliveryUnits.has(rootKey) || entry.navigation?.evidence_variant !== undefined) this.deliveryUnits.set(rootKey, { start_byte: span.content_start, end_byte: span.content_end });
    if (deliveryBoundaries !== undefined && this.sourceMetadata[cacheKey] !== undefined)
      this.sourceMetadata[cacheKey] = { ...this.sourceMetadata[cacheKey], delivery_boundaries: deliveryBoundaries };
  }

  public omitDeliveredFragment(entry: IndexEntry): void {
    const cacheKey = indexEntryCacheKey(entry);
    const objectId = indexMemoryObjectId(entry);
    forgetPreview(this.previews, cacheKey, objectId);
    if (entry.target.kind === "source_evidence") {
      const rootKey = sourceEvidenceRootKey(entry.target);
      const existing = this.deliveredSpans.get(rootKey) ?? entry.target.span;
      if (existing !== undefined) {
        this.deliveredSpans.set(rootKey, {
          ...existing,
          content_end: existing.content_start,
          content_complete: false
        });
      }
    }
  }

  public snapshotDeliveredFragments(entries: readonly IndexEntry[]): () => void {
    const savedPreviews = new Map<string, string | undefined>();
    const savedSpans = new Map<string, SourceDeliveredSpan | undefined>();
    const savedUnits = new Map<string, Readonly<{ start_byte: number; end_byte: number }> | undefined>();
    const savedMetadata = new Map<string, RecallSourceMetadata | undefined>();
    const savedSourceKeys = new Map<string, boolean>();
    for (const entry of entries) {
      const cacheKey = indexEntryCacheKey(entry);
      const objectId = indexMemoryObjectId(entry);
      savedSourceKeys.set(cacheKey, this.sourcePreviewKeys.has(cacheKey));
      savedPreviews.set(cacheKey, this.previews.get(cacheKey));
      savedMetadata.set(cacheKey, this.sourceMetadata[cacheKey]);
      if (objectId !== undefined) {
        savedPreviews.set(objectId, this.previews.get(objectId));
        savedMetadata.set(objectId, this.sourceMetadata[objectId]);
      }
      if (entry.target.kind === "source_evidence") {
        const rootKey = sourceEvidenceRootKey(entry.target);
        savedSpans.set(rootKey, this.deliveredSpans.get(rootKey));
        savedUnits.set(rootKey, this.deliveryUnits.get(rootKey));
      }
    }
    let discarded = false;
    const discard = (): void => {
      discarded = true;
      savedPreviews.clear();
      savedMetadata.clear();
      savedSpans.clear();
      savedUnits.clear();
      savedSourceKeys.clear();
    };
    this.snapshotDiscarders.add(discard);
    return () => {
      if (discarded) return;
      for (const [key, value] of savedPreviews) {
        if (value === undefined) this.previews.delete(key);
        else this.previews.set(key, value);
      }
      for (const [key, value] of savedMetadata) {
        if (value === undefined) delete this.sourceMetadata[key];
        else this.sourceMetadata[key] = value;
      }
      for (const [rootKey, span] of savedSpans) {
        if (span === undefined) this.deliveredSpans.delete(rootKey);
        else this.deliveredSpans.set(rootKey, span);
      }
      for (const [rootKey, unit] of savedUnits) {
        if (unit === undefined) this.deliveryUnits.delete(rootKey);
        else this.deliveryUnits.set(rootKey, unit);
      }
      for (const [key, present] of savedSourceKeys) {
        if (present) this.sourcePreviewKeys.add(key); else this.sourcePreviewKeys.delete(key);
      }
    };
  }

  public extendNextMessageBoundary(input: Readonly<{
    entry: IndexEntry;
    residualBytes: number;
    availableWork: number;
    framingReserve: number;
    retentionBytes: number;
  }>): Readonly<{ extendedBytes: number; spentWork: number; reason?: "budget_deferred" }> {
    const { entry } = input;
    if (entry.target.kind !== "source_evidence" || entry.target.root_kind !== "source_record") {
      return { extendedBytes: 0, spentWork: 0 };
    }
    const rootKey = sourceEvidenceRootKey(entry.target);
    const cacheKey = indexEntryCacheKey(entry);
    const span = this.deliveredSpans.get(rootKey) ?? entry.target.span;
    const existingPreview = this.previews.get(cacheKey);
    const meta = this.sourceMetadata[cacheKey];
    const boundaries = meta?.delivery_boundaries;
    const repKind = meta?.source_disclosure === undefined
      ? undefined
      : sourceDisclosure(meta.source_disclosure).source_representation?.kind;
    const bodyExtensible = repKind !== "retained_excerpt" && (
      span?.original_complete === true
      || (boundaries?.status === "available" && (boundaries.spans.some(s => s.purpose === "message")
        || (boundaries.spans.length === 0 && boundaries.first_end_offset !== undefined)))
    );
    const reader = this.input.readers.sourceRoot;
    if (span === undefined || span.content_complete !== false || span.retained_extent !== "body"
      || !bodyExtensible || existingPreview === undefined || reader === undefined
      || this.input.readers.sourceDependencies === undefined || this.input.authorizedScopes === undefined
      || boundaries?.status !== "available"
      || (!boundaries.spans.some(s => s.purpose === "message")
        && !(boundaries.spans.length === 0 && boundaries.first_end_offset !== undefined))) {
      return { extendedBytes: 0, spentWork: 0 };
    }
    const availMem = this.remainingMemoryBytes - input.retentionBytes;
    const metadataReserve = this.input.readers.sourceRootMetadataByteLimit ?? 0;
    if (input.residualBytes < 1 || availMem <= metadataReserve || input.availableWork - input.framingReserve < 7) {
      return { extendedBytes: 0, spentWork: 0, reason: "budget_deferred" };
    }
    const extPage = reader({
      purpose: "payload",
      firstDeliveryUnit: true,
      workspaceId: this.input.workspaceId,
      rootKind: "source_record",
      rootId: entry.target.root_id,
      revision: entry.target.source_version,
      digest: entry.target.content_digest,
      evidenceObjectId: entry.target.evidence_object_id,
      offset: span.content_end,
      byteLimit: Math.max(1, Math.min(65536, input.residualBytes)),
      nativeByteLimit: Math.max(0, availMem),
      workLimit: Math.max(0, input.availableWork - input.framingReserve - 2)
    });
    const nativeVisits = Math.max(1, extPage.nativeWork ?? extPage.rowsRead);
    const readWork = nativeVisits + 2;
    this.nativeVisits += nativeVisits;
    this.nativeRows += extPage.rowsRead;
    this.nativeBytes += extPage.bytesRead + (extPage.metadataBytes ?? 0);
    const nativeBytes = extPage.bytesRead + (extPage.metadataBytes ?? 0);
    const balanced = this.input.balanceMembershipHydration === true;
    if (!balanced) this.consumeSourceMemory(nativeBytes, cacheKey);
    if (extPage.unavailable || extPage.row?.content === undefined
      || extPage.row.delivery_boundaries?.status !== "available") {
      const deferred = extPage.resourceLimited === true
        || (extPage.row?.delivery_boundaries?.status === "unavailable" && extPage.row.delivery_boundaries.reason === "resource_limited");
      return { extendedBytes: 0, spentWork: readWork, ...(deferred ? { reason: "budget_deferred" as const } : {}) };
    }
    const nextEnd = extPage.row.delivery_boundaries.spans.find(
      s => s.purpose === "message" && s.end_offset > span.content_end
    )?.end_offset;
    const extContentBytes = Buffer.byteLength(extPage.row.content, "utf8");
    const extraBytes = nextEnd === undefined ? 0 : nextEnd - span.content_end;
    if (nextEnd === undefined || extraBytes < 1 || extraBytes > input.residualBytes || extraBytes > extContentBytes) {
      return { extendedBytes: 0, spentWork: readWork };
    }
    // Keep the bounded extension read live while verifying its dependencies.
    const extensionBytes = balanced ? nativeBytes : 0;
    const depCheck = this.verifyNextExtensionDependencies(entry.target, span, nextEnd,
      input.availableWork - readWork - input.framingReserve - 2, input.retentionBytes + extensionBytes);
    if (!depCheck.safe) {
      return { extendedBytes: 0, spentWork: readWork + depCheck.work, ...(depCheck.budgetDeferred ? { reason: "budget_deferred" as const } : {}) };
    }
    if (balanced) {
      const retainedBytes = extraBytes * 2 + 128;
      if (retainedBytes > availMem) return { extendedBytes: 0, spentWork: readWork + depCheck.work, reason: "budget_deferred" };
      this.consumeSourceMemory(retainedBytes, cacheKey);
    }
    this.applyNextMessageExtension({ rootKey, cacheKey, span, existingPreview, nextEnd, extraBytes, extContent: extPage.row.content,
      extComplete: extPage.row.content_complete === true && extraBytes === extContentBytes, hasEvidenceVariant: entry.navigation?.evidence_variant !== undefined });
    return { extendedBytes: extraBytes, spentWork: readWork + depCheck.work };
  }

  private verifyNextExtensionDependencies(
    target: SourceEvidenceTarget, span: SourceDeliveredSpan,
    nextEnd: number, workLimit: number, retentionBytes: number
  ): Readonly<{ safe: boolean; work: number; budgetDeferred?: boolean }> {
    if (this.input.readers.sourceDependencies === undefined || this.input.authorizedScopes === undefined) {
      return { safe: false, work: 0 };
    }
    const memoryBudget = Math.max(0, this.remainingMemoryBytes - retentionBytes);
    const depRead = this.input.readers.sourceDependencies({
      target, span: [span.content_end, nextEnd], authorizedScopes: this.input.authorizedScopes, byteLimit: 0,
      budget: { work_units: Math.max(0, workLimit), memory_bytes: memoryBudget }
    });
    this.nativeVisits += depRead.resources.work;
    this.nativeBytes += depRead.resources.native_bytes;
    if (depRead.resources.memory_bytes > memoryBudget) {
      return { safe: false, work: depRead.resources.work, budgetDeferred: true };
    }
    const outcome = classifyNextExtensionDependencies(depRead, target, span.content_start, span.content_end, nextEnd);
    return { safe: outcome === "safe", work: depRead.resources.work,
      ...(outcome === "budget_deferred" ? { budgetDeferred: true } : {}) };
  }

  private applyNextMessageExtension(input: Readonly<{
    rootKey: string;
    cacheKey: string;
    span: SourceDeliveredSpan;
    existingPreview: string;
    nextEnd: number;
    extraBytes: number;
    extContent: string; extComplete: boolean; hasEvidenceVariant: boolean;
  }>): void {
    const extraText = Buffer.from(input.extContent, "utf8").subarray(0, input.extraBytes).toString("utf8");
    rememberPreview(this.previews, input.cacheKey, undefined, input.existingPreview + extraText);
    this.deliveredSpans.set(input.rootKey, {
      ...input.span,
      content_end: input.nextEnd,
      content_complete: input.extComplete
    });
    if (this.deliveryUnits.has(input.rootKey) || input.hasEvidenceVariant) {
      this.deliveryUnits.set(input.rootKey, { start_byte: input.span.content_start, end_byte: input.nextEnd });
    }
    const existingMeta = this.sourceMetadata[input.cacheKey];
    if (existingMeta?.delivery_boundaries?.status === "available") {
      const spans = existingMeta.delivery_boundaries.spans;
      if (!spans.some(s => s.purpose === "message" && s.end_offset === input.nextEnd)) {
        this.sourceMetadata[input.cacheKey] = {
          ...existingMeta,
          delivery_boundaries: {
            ...existingMeta.delivery_boundaries,
            spans: [...spans, { purpose: "message", end_offset: input.nextEnd }]
          }
        };
      }
    }
  }

  protected payloadContinuationFor(target: IndexEntry["target"]): PayloadContinuationRequest | undefined {
    const continuation = this.input.payloadContinuation;
    if (continuation === undefined || continuation.purpose !== "payload_expansion") return undefined;
    if (target.kind !== "source_evidence" || continuation.target.kind !== "source_evidence") return undefined;
    return sameSourceEvidenceRoot(target, continuation.target) ? continuation : undefined;
  }

  protected hydrateSourceTarget(
    target: SourceEvidenceTarget,
    cacheKey: string,
    remaining: number,
    location?: Readonly<{ start_byte: number; end_byte: number }>,
    framingBytes = 0,
    rank = 0,
    selectOpening?: (row: SourceRootObserverRow, remaining: number) =>
      Readonly<{ work: number; row?: SourceRootObserverRow & { content: string } }>
  ): Readonly<{ readonly ok: boolean; readonly remaining: number; readonly retryable: boolean }> {
    const reader = this.input.readers.sourceRoot;
    if (reader === undefined || remaining < 5 || this.remainingMemoryBytes < 1) {
      return { ok: false, remaining, retryable: false };
    }
    const continuation = this.payloadContinuationFor(target);
    let ordinaryUnit = continuation === undefined && location === undefined && this.input.ordinaryDeliveryUnit === true;
    const offset = continuation?.start_offset ?? location?.start_byte ?? 0;
    const nativeByteLimit = this.remainingMemoryBytes - framingBytes;
    const balanced = this.input.balanceMembershipHydration === true;
    const pageBytes = this.input.membershipTokenBudget ?? 0;
    const sliceLimit = balanced ? Math.min(2048, Math.max(512, Math.floor(pageBytes / 4))) : Infinity;
    const byteLimit = Math.min(sliceLimit, hydrateByteLimit(continuation, nativeByteLimit,
      this.input.readers.sourceRootMetadataByteLimit ?? 0, this.input.contentByteBudget),
      continuation === undefined && location !== undefined ? location.end_byte - location.start_byte : Infinity);
    if (byteLimit < 1) {
      return { ok: false, remaining, retryable: continuation?.byte_budget !== 0 };
    }
    const { page: hydratedPage, remaining: readRemaining } = readSourcePayload(reader, {
      purpose: "payload",
      ...(ordinaryUnit ? { firstDeliveryUnit: true } : {}),
      workspaceId: this.input.workspaceId,
      rootKind: target.root_kind,
      rootId: target.root_id,
      revision: target.source_version,
      digest: target.content_digest,
      evidenceObjectId: target.evidence_object_id,
      byteLimit,
      nativeByteLimit,
      workLimit: Math.max(0, remaining - 2),
      offset
    }, read => {
      const visits = Math.max(1, read.nativeWork ?? read.rowsRead);
      this.nativeVisits += visits;
      this.nativeRows += read.rowsRead;
      this.nativeBytes += read.bytesRead + (read.metadataBytes ?? 0);
      if (!balanced) this.consumeSourceMemory(read.bytesRead + (read.metadataBytes ?? 0), cacheKey);
      return visits + 2;
    }, balanced && rank < 3 && location === undefined && !ordinaryUnit && target.root_kind === "source_record"
      ? Math.min(4096, pageBytes) : undefined);
    const opening = hydratedPage.row === null || hydratedPage.unavailable ? undefined : selectOpening?.(hydratedPage.row, readRemaining);
    const page = opening?.row === undefined ? hydratedPage : { ...hydratedPage, row: opening.row };
    const nextRemaining = readRemaining - (opening?.work ?? 0);
    if (opening?.row !== undefined) ordinaryUnit = false;
    if (page.row?.content === undefined || page.unavailable) {
      return { ok: false, remaining: nextRemaining, retryable: page.resourceLimited === true };
    }
    if (ordinaryUnit && page.row.delivery_boundaries?.status === "unavailable"
      && page.row.delivery_boundaries.reason === "resource_limited") {
      return { ok: false, remaining: nextRemaining, retryable: true };
    }
    // Choose the ordinary unit before envelope fitting, independently of semantic key retention.
    // The chosen range survives an envelope clip; it is not the transmitted fragment.
    const boundaries = page.row.delivery_boundaries;
    const end = !ordinaryUnit ? undefined : boundaries?.status === "available"
      ? (sourceDeliveryEnds(boundaries, offset)?.find(value => value > 0)
        ?? boundaries.first_end_offset ?? page.row.delivery_fallback_end) : page.row.delivery_fallback_end;
    if (ordinaryUnit && end === undefined) return { ok: false, remaining: nextRemaining, retryable: true };
    if (end !== undefined) this.deliveryUnits.set(sourceEvidenceRootKey(target), { start_byte: offset, end_byte: end });
    const content = end === undefined ? page.row.content : Buffer.from(page.row.content).subarray(0, end).toString("utf8");
    const truncated = page.resourceLimited === true || page.row.content_complete === false || content !== page.row.content;
    const metadata = sourceMetadataFrom(page.row, this.input.asOf, target.root_kind);
    // page.metadataBytes already charged delivery_boundaries above; bill only retained disclosure/scalar metadata here.
    const { delivery_boundaries: _deliveryBoundaries, ...retainedMeta } = metadata;
    const requiredBytes = metadata.source_disclosure === undefined || this.sourceMetadata[cacheKey]?.source_disclosure !== undefined
      ? 0 : Buffer.byteLength(JSON.stringify([cacheKey, retainedMeta]), "utf8");
    // The native chunk and boundary scan are already gone. The next read only
    // competes with the retained preview and metadata from this one.
    const retainedBytes = balanced
      ? Buffer.byteLength(content, "utf8") * 2 + Buffer.byteLength(JSON.stringify([cacheKey, metadata]), "utf8")
      : requiredBytes;
    if (retainedBytes > nativeByteLimit) {
      forgetPreview(this.previews, cacheKey, undefined);
      return { ok: false, remaining: nextRemaining, retryable: true };
    }
    this.consumeSourceMemory(retainedBytes, cacheKey);
    this.deliveredSpans.set(sourceEvidenceRootKey(target), deliveredSpanFromHydrate({ ...page.row, content }, offset, !truncated));
    rememberPreview(this.previews, cacheKey, undefined, content);
    if (metadata.dimension !== undefined || metadata.scope_class !== undefined
      || metadata.evidence_refs !== undefined || metadata.staged_warnings !== undefined
      || metadata.source_disclosure !== undefined) {
      rememberMetadata(this.sourceMetadata, cacheKey, undefined, { ...this.sourceMetadata[cacheKey], ...metadata });
    }
    return { ok: !truncated, remaining: nextRemaining, retryable: truncated };
  }

  private stampDeliveredSpan(entry: IndexEntry): IndexEntry {
    if (entry.target.kind !== "source_evidence") return entry;
    const span = this.deliveredSpans.get(sourceEvidenceRootKey(entry.target));
    if (span === undefined) return entry;
    const stamped = sourceRecallTarget({
      workspace_id: entry.target.workspace_id,
      root_kind: entry.target.root_kind,
      root_id: entry.target.root_id,
      source_version: entry.target.source_version,
      content_digest: entry.target.content_digest,
      evidence_object_id: entry.target.evidence_object_id,
      span
    });
    const unit = this.deliveryUnits.get(sourceEvidenceRootKey(entry.target));
    const next = { ...entry, target: stamped,
      ...(unit === undefined || entry.navigation === undefined ? {} : {
        navigation: { ...entry.navigation, evidence_variant: { ...entry.navigation.evidence_variant, support_span: unit } } }) };
    const previousKey = indexEntryCacheKey(entry);
    const nextKey = indexEntryCacheKey(next);
    if (previousKey !== nextKey) {
      const preview = this.previews.get(previousKey);
      if (preview !== undefined) this.previews.set(nextKey, preview);
      if (this.sourcePreviewKeys.has(previousKey)) this.sourcePreviewKeys.add(nextKey);
      const metadata = this.sourceMetadata[previousKey];
      if (metadata !== undefined) this.sourceMetadata[nextKey] = metadata;
    }
    return next;
  }
}

function hydrateByteLimit(
  continuation: PayloadContinuationRequest | undefined,
  remainingMemoryBytes: number,
  metadataReserve: number,
  contentByteBudget?: number
): number {
  const memoryCap = Math.max(0, Math.min(65536, remainingMemoryBytes - metadataReserve,
    contentByteBudget ?? Number.MAX_SAFE_INTEGER));
  if (continuation === undefined) return memoryCap;
  const spanCap = continuation.end_offset === undefined ? memoryCap
    : continuation.end_offset - (continuation.start_offset ?? 0);
  return Math.max(0, Math.min(continuation.byte_budget ?? memoryCap, spanCap, memoryCap));
}
