import {
  MemoryDimension,
  ScopeClass,
  indexEntryCacheKey,
  indexMemoryObjectId,
  sameSourceEvidenceRoot,
  sourceDisclosure,
  sourceEvidenceRootKey,
  sourceRecallTarget,
  type IndexEntry,
  type InformationIndex,
  type ManifestationState,
  type PayloadContinuationRequest,
  type SourceDeliveredSpan,
  type SourceEvidenceTarget,
  type SourceRepresentation
} from "@do-soul/alaya-protocol";
import { sourceFactKey, type BoundSourceFacts } from "../conditional-field/engine/binding-environment.js";
import type { ObserverReaders } from "../conditional-field/observers/observe.js";
import { versionedPinKey } from "../observation/physical-interval-coverage.js";
import { SOURCE_IDENTITY_HYDRATE_RESERVE, sourceNativeReadCounts, validateSourceObserverPage } from "../conditional-field/observers/observe-ports.js";
import { createContentPreview } from "./recall-service-helpers.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import { projectSourceDisclosure } from "./source-disclosure.js";
import { minHydratedSourceEntryBytes, sourceDeliveryEnds } from "./source-delivery-prefix.js";
import { classifyNextExtensionDependencies } from "./source-dependency-delivery.js";
import type { SelectedTaskWitnessWindow } from "./task-witness-windows.js";

export const MEMORY_PAYLOAD_READ_RESERVE = 2 + SOURCE_IDENTITY_HYDRATE_RESERVE;

export class BoundedIndexPayload {
  public readonly previews: Map<string, string>;
  public sourceMetadata: Record<string, RecallSourceMetadata> = {};
  public remainingMemoryBytes: number;
  private nativeVisits = 0;
  private nativeRows = 0;
  private nativeBytes = 0;
  private admittedBytes = 0;
  private readonly deliveredSpans = new Map<string, SourceDeliveredSpan>();
  private readonly deliveryUnits = new Map<string, Readonly<{ start_byte: number; end_byte: number }>>();
  // Source previews are re-read on every page, so their bytes are page-local, not field retention.
  private sourceBytes = 0;
  private readonly sourcePreviewKeys = new Set<string>();
  private readonly snapshotDiscarders = new Set<() => void>();

  public constructor(private readonly input: Readonly<{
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
    /** Admitted-condition delivery opens ordinary roots at one physical unit even without association. */
    readonly ordinaryDeliveryUnit?: boolean;
    readonly manifestationFor: (objectId: string) => ManifestationState;
    readonly payloadContinuation?: PayloadContinuationRequest;
    readonly onSourceReadFailure?: (work: Readonly<{ native_visits?: number; native_bytes?: number }>) => void;
  }>) {
    this.previews = new Map(Object.entries(input.previewCache ?? {}));
    this.remainingMemoryBytes = input.remainingMemoryBytes;
  }

  public finalize(entries: readonly IndexEntry[], allowance: number, witnessWindows?: ReadonlyMap<string, SelectedTaskWitnessWindow>): Readonly<{
    readonly remaining: number;
    readonly complete: boolean;
    readonly retryable: boolean;
  }> {
    let remaining = allowance;
    let complete = true;
    let retryable = false;
    let hydratedMinBytes = 0;
    let hydratedSourceCount = 0;
    const tokenBudget = this.input.membershipTokenBudget;
    const trackMinBytes = (entry: IndexEntry, cacheKey: string): void => {
      if (tokenBudget === undefined || entry.target.kind !== "source_evidence") return;
      hydratedSourceCount += 1;
      hydratedMinBytes += minHydratedSourceEntryBytes(
        this.previews.get(cacheKey),
        this.sourceMetadata[cacheKey]?.delivery_boundaries,
        this.deliveredSpans.get(sourceEvidenceRootKey(entry.target))?.content_start ?? 0
      );
    };
    for (const entry of entries) {
      const cacheKey = indexEntryCacheKey(entry);
      const objectId = indexMemoryObjectId(entry);
      const window = witnessWindows === undefined || entry.target.kind !== "source_evidence"
        ? undefined : witnessWindows.get(versionedPinKey(entry.target));
      if (window !== undefined) {
        const bytes = Buffer.byteLength(window.preview, "utf8") + Buffer.byteLength(JSON.stringify(window.metadata ?? {}), "utf8");
        if (remaining < 1 || bytes > this.remainingMemoryBytes) { complete = false; retryable = true; continue; }
        remaining -= 1;
        this.consumeSourceMemory(bytes, cacheKey);
        this.lockDeliveredFragment(entry, window.preview, window.span);
        this.sourceMetadata[cacheKey] = window.metadata ?? {};
        trackMinBytes(entry, cacheKey);
        continue;
      }
      if (entry.target.kind === "memory_entry" && objectId !== undefined && !this.previews.has(cacheKey)) {
        this.previews.delete(objectId);
      }
      if (objectId !== undefined && this.input.manifestationFor(objectId) === "hint") {
        const preview = `[memory ref: ${objectId}]`;
        if (this.previews.get(cacheKey) === preview) continue;
        const bytes = Buffer.byteLength(preview, "utf8");
        if (remaining < 1 || bytes > this.remainingMemoryBytes) {
          complete = false;
          forgetPreview(this.previews, cacheKey, objectId);
          continue;
        }
        remaining -= 1; this.consumeMemory(bytes);
        rememberPreview(this.previews, cacheKey, objectId, preview);
        continue;
      }
      const facts = this.input.sourceFacts?.get(sourceFactKey(entry.target));
      const factsMatchEntry = observedMemoryRevisionMatches(entry, facts?.source_revision);
      if (this.sourceMetadata[cacheKey] === undefined && facts !== undefined && factsMatchEntry) {
        const metadata = sourceMetadataFrom(facts, this.input.asOf, entry.target.kind === "source_evidence" ? entry.target.root_kind : undefined);
        const bytes = Buffer.byteLength(JSON.stringify([objectId, metadata]), "utf8");
        if (remaining < 1 || bytes > this.remainingMemoryBytes) {
          complete = false;
          forgetPreview(this.previews, cacheKey, objectId);
          continue;
        }
        remaining -= 1; this.consumeMemory(bytes);
        rememberMetadata(this.sourceMetadata, cacheKey, objectId, metadata);
      }
      const continued = this.payloadContinuationFor(entry.target);
      if (continued !== undefined) forgetPreview(this.previews, cacheKey, objectId);
      // A persisted preview does not retain its hydrated source span. Re-read the
      // pinned source on a later membership page rather than expose unbound bytes.
      if (entry.target.kind === "source_evidence" && !this.deliveredSpans.has(sourceEvidenceRootKey(entry.target))) {
        forgetPreview(this.previews, cacheKey, objectId);
      }
      const cachedPreview = this.previews.has(cacheKey)
        || (objectId !== undefined
          && entry.target.kind !== "memory_entry"
          && this.previews.has(objectId));
      if (continued === undefined && cachedPreview && (entry.target.kind !== "source_evidence"
        || this.sourceMetadata[cacheKey]?.source_disclosure !== undefined)) {
        trackMinBytes(entry, cacheKey);
        continue;
      }
      if (entry.target.kind === "source_evidence" && this.sourceMetadata[cacheKey]?.source_disclosure === undefined) {
        forgetPreview(this.previews, cacheKey, objectId);
      }
      const retainedContent = factsMatchEntry
        ? (facts?.content
          ?? (objectId === undefined ? undefined : this.input.sourceFacts?.get(objectId)?.content))
        : undefined;
      if (retainedContent !== undefined && entry.target.kind !== "source_evidence") {
        const preview = createContentPreview(retainedContent, "excerpt");
        const bytes = Buffer.byteLength(preview, "utf8");
        if (remaining < 1 || bytes > this.remainingMemoryBytes) { complete = false; continue; }
        remaining -= 1; this.consumeMemory(bytes);
        rememberPreview(this.previews, cacheKey, objectId, preview);
        continue;
      }
      if (entry.target.kind === "source_evidence") {
        if (continued === undefined && hydratedSourceCount > 0 && tokenBudget !== undefined && hydratedMinBytes > tokenBudget) {
          complete = false;
          continue;
        }
        // Navigation locates a root, not its evidence. Only an explicit proof support range or a
        // witness variant's host message narrows delivery; ordinary roots start in document order.
        const location = this.input.readers.sourceRootPayloadRange?.(entry.target)
          ?? entry.navigation?.task_observation?.conditional_binding?.support_span
          ?? entry.navigation?.evidence_variant?.support_span;
        const hydrated = this.hydrateSourceTarget(entry.target, cacheKey, remaining, location);
        remaining = hydrated.remaining;
        if (hydrated.retryable) retryable = true;
        if (hydrated.ok) { trackMinBytes(entry, cacheKey); continue; }
        complete = false;
        if (continued !== undefined || hydrated.retryable || this.previews.has(cacheKey) || retainedContent === undefined) continue;
        const preview = createContentPreview(retainedContent, "excerpt");
        const bytes = Buffer.byteLength(preview, "utf8");
        if (remaining < 1 || bytes > this.remainingMemoryBytes) continue;
        remaining -= 1; this.consumeSourceMemory(bytes, cacheKey);
        rememberPreview(this.previews, cacheKey, objectId, preview);
        continue;
      }
      if (objectId === undefined || this.input.readers.source === undefined
        || remaining < MEMORY_PAYLOAD_READ_RESERVE || this.remainingMemoryBytes < 1) { complete = false; continue; }
      const page = validateSourceObserverPage(this.input.readers.source({ workspaceId: this.input.workspaceId, objectId,
        byteLimit: Math.max(1, Math.min(65536, this.remainingMemoryBytes)) }), this.input.onSourceReadFailure);
      remaining -= Math.max(1, page.rowsRead) + 2;
      const native = sourceNativeReadCounts(page);
      this.nativeVisits += native.native_visits;
      this.nativeRows += native.native_rows;
      this.nativeBytes += native.native_bytes;
      this.consumeMemory(page.bytesRead);
      if (page.row?.content === undefined || page.unavailable || page.resourceLimited === true) { complete = false; continue; }
      // Object-id source lookup is current state, not the pinned product.
      if (!observedMemoryRevisionMatches(entry, page.row.sourceRevision)) {
        complete = false;
        forgetPreview(this.previews, cacheKey, objectId);
        continue;
      }
      const metadata = sourceMetadataFrom(page.row, this.input.asOf);
      const metadataBytes = Buffer.byteLength(JSON.stringify([objectId, metadata]), "utf8");
      if (metadataBytes > this.remainingMemoryBytes) { complete = false; continue; }
      this.consumeMemory(metadataBytes);
      rememberMetadata(this.sourceMetadata, cacheKey, objectId, metadata);
      rememberPreview(this.previews, cacheKey, objectId, createContentPreview(page.row.content, "excerpt"));
    }
    return { remaining: Math.max(0, remaining), complete, retryable: !complete && retryable };
  }

  /** Called only after ordinary explanation, commit preparation and envelope fitting.
   * The caller's exact ordinary retention reservation is unavailable to optional reads.
   */
  public prepareDependencies(entries: readonly IndexEntry[], remaining: number, retentionBytes = 0): number {
    const reader = this.input.readers.sourceDependencies;
    if (reader === undefined || this.input.authorizedScopes === undefined) return remaining;
    // Traversal work is at most two units per JSON byte, plus the codec and row entries.
    // Protect framing of the announced envelope before offering any optional read work.
    const framing = 2 * (2 + entries.length + Math.ceil(2 * (this.input.contentByteBudget ?? 0) / 1024));
    if (remaining <= framing) return remaining;
    let optionalBytes = Math.max(0, (this.input.contentByteBudget ?? this.remainingMemoryBytes)
      - entries.reduce((sum, entry) => sum + Buffer.byteLength(this.previews.get(indexEntryCacheKey(entry)) ?? ""), 0));
    for (const entry of entries) {
      if (entry.target.kind !== "source_evidence" || entry.target.root_kind !== "source_record") continue;
      const key = indexEntryCacheKey(entry), span = entry.target.span ?? this.deliveredSpans.get(sourceEvidenceRootKey(entry.target));
      if (span === undefined || this.sourceMetadata[key]?.semantic_dependencies !== undefined) continue;
      const dependency = this.input.payloadContinuation?.dependency;
      const origin = this.input.payloadContinuation?.target;
      const sourceSpan = origin?.kind === "source_evidence" ? origin.span : undefined;
      if (dependency !== undefined && sourceSpan === undefined) continue;
      const memoryBudget = Math.max(0, this.remainingMemoryBytes - retentionBytes);
      const read = reader({ target: entry.target, span: [span.content_start, span.content_end],
        authorizedScopes: this.input.authorizedScopes,
        byteLimit: Math.min(optionalBytes, dependency === undefined ? optionalBytes : this.input.payloadContinuation?.byte_budget ?? optionalBytes),
        ...(dependency === undefined || sourceSpan === undefined ? {} : { continuation: { ...dependency,
          source_span: [sourceSpan.content_start, sourceSpan.content_end] as const } }),
        budget: { work_units: Math.max(0, remaining - framing), memory_bytes: memoryBudget } });
      remaining -= read.resources.work;
      this.nativeVisits += read.resources.work; this.nativeBytes += read.resources.native_bytes;
      if (read.resources.memory_bytes > memoryBudget) continue;
      // No host inventory means no captured dependency declaration to encode.
      // Omitted response metadata remains unknown; explicit occurrence-level
      // unknown, known-empty and partial/failure exposures still cross the boundary.
      if (read.exposure.status === "unknown" && read.exposure.roots.length === 0
        && read.exposure.prerequisites.length === 0) continue;
      const bytes = Buffer.byteLength(JSON.stringify(read.exposure));
      if (bytes > this.remainingMemoryBytes - retentionBytes) continue;
      this.consumeSourceMemory(bytes, key);
      this.sourceMetadata[key] = { ...this.sourceMetadata[key], semantic_dependencies: read.exposure };
      optionalBytes = Math.max(0, optionalBytes - bytes);
    }
    return remaining;
  }

  public takeWork(): Readonly<{ readonly native_visits: number; readonly native_bytes: number; readonly native_rows: number;
    readonly charged_retained_bytes: number }> {
    const work = { native_visits: this.nativeVisits, native_rows: this.nativeRows, native_bytes: this.nativeBytes,
      charged_retained_bytes: this.admittedBytes };
    this.nativeVisits = 0;
    this.nativeRows = 0;
    this.nativeBytes = 0;
    this.admittedBytes = 0;
    return work;
  }

  private consumeMemory(bytes: number): void {
    this.remainingMemoryBytes = Math.max(0, this.remainingMemoryBytes - bytes);
    this.admittedBytes += bytes;
  }

  private consumeSourceMemory(bytes: number, cacheKey: string): void {
    const debited = Math.min(bytes, this.remainingMemoryBytes);
    this.consumeMemory(bytes);
    this.sourceBytes += debited;
    this.sourcePreviewKeys.add(cacheKey);
  }

  /** Bytes commit will return; retention checks before commit may count them. */
  public get releasableSourceBytes(): number { return this.sourceBytes; }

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
    this.consumeSourceMemory(extPage.bytesRead + (extPage.metadataBytes ?? 0), cacheKey);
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
    const depCheck = this.verifyNextExtensionDependencies(entry.target, span, nextEnd,
      input.availableWork - readWork - input.framingReserve - 2, input.retentionBytes);
    if (!depCheck.safe) {
      return { extendedBytes: 0, spentWork: readWork + depCheck.work, ...(depCheck.budgetDeferred ? { reason: "budget_deferred" as const } : {}) };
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

  private payloadContinuationFor(target: IndexEntry["target"]): PayloadContinuationRequest | undefined {
    const continuation = this.input.payloadContinuation;
    if (continuation === undefined || continuation.purpose !== "payload_expansion") return undefined;
    if (target.kind !== "source_evidence" || continuation.target.kind !== "source_evidence") return undefined;
    return sameSourceEvidenceRoot(target, continuation.target) ? continuation : undefined;
  }

  private hydrateSourceTarget(
    target: SourceEvidenceTarget,
    cacheKey: string,
    remaining: number,
    location?: Readonly<{ start_byte: number; end_byte: number }>
  ): Readonly<{ readonly ok: boolean; readonly remaining: number; readonly retryable: boolean }> {
    const reader = this.input.readers.sourceRoot;
    if (reader === undefined || remaining < 5 || this.remainingMemoryBytes < 1) {
      return { ok: false, remaining, retryable: false };
    }
    const continuation = this.payloadContinuationFor(target);
    const ordinaryUnit = continuation === undefined && location === undefined && this.input.ordinaryDeliveryUnit === true;
    const offset = continuation?.start_offset ?? location?.start_byte ?? 0;
    const byteLimit = Math.min(hydrateByteLimit(continuation, this.remainingMemoryBytes,
      this.input.readers.sourceRootMetadataByteLimit ?? 0, this.input.contentByteBudget),
      continuation === undefined && location !== undefined ? location.end_byte - location.start_byte : Infinity);
    if (byteLimit < 1) {
      return { ok: false, remaining, retryable: continuation?.byte_budget !== 0 };
    }
    const page = reader({
      purpose: "payload",
      ...(ordinaryUnit ? { firstDeliveryUnit: true } : {}),
      workspaceId: this.input.workspaceId,
      rootKind: target.root_kind,
      rootId: target.root_id,
      revision: target.source_version,
      digest: target.content_digest,
      evidenceObjectId: target.evidence_object_id,
      byteLimit,
      nativeByteLimit: this.remainingMemoryBytes,
      workLimit: Math.max(0, remaining - 2),
      offset
    });
    const nextRemaining = remaining - Math.max(1, page.nativeWork ?? page.rowsRead) - 2;
    this.nativeVisits += Math.max(1, page.nativeWork ?? page.rowsRead);
    this.nativeRows += page.rowsRead;
    this.nativeBytes += page.bytesRead + (page.metadataBytes ?? 0);
    this.consumeSourceMemory(page.bytesRead + (page.metadataBytes ?? 0), cacheKey);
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
    if (requiredBytes > this.remainingMemoryBytes) {
      forgetPreview(this.previews, cacheKey, undefined);
      return { ok: false, remaining: nextRemaining, retryable: true };
    }
    this.consumeSourceMemory(requiredBytes, cacheKey);
    this.deliveredSpans.set(sourceEvidenceRootKey(target), deliveredSpanFromHydrate({ ...page.row, content }, offset, !truncated));
    {
      rememberPreview(
        this.previews,
        cacheKey,
        undefined,
        content
      );
      if (metadata.dimension !== undefined || metadata.scope_class !== undefined
        || metadata.evidence_refs !== undefined || metadata.staged_warnings !== undefined
        || metadata.source_disclosure !== undefined) {
        rememberMetadata(this.sourceMetadata, cacheKey, undefined, { ...this.sourceMetadata[cacheKey], ...metadata });
      }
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

function rememberPreview(
  previews: Map<string, string>,
  cacheKey: string,
  objectId: string | undefined,
  preview: string
): void {
  previews.set(cacheKey, preview);
  if (objectId !== undefined && objectId !== cacheKey) previews.set(objectId, preview);
}

function forgetPreview(
  previews: Map<string, string>,
  cacheKey: string,
  objectId: string | undefined
): void {
  previews.delete(cacheKey);
  if (objectId !== undefined) previews.delete(objectId);
}

function rememberMetadata(
  metadata: Record<string, RecallSourceMetadata>,
  cacheKey: string,
  objectId: string | undefined,
  value: RecallSourceMetadata
): void {
  metadata[cacheKey] = value;
  if (objectId !== undefined && objectId !== cacheKey) metadata[objectId] = value;
}

function observedMemoryRevisionMatches(
  entry: IndexEntry,
  observedRevision: string | undefined
): boolean {
  if (entry.target.kind !== "memory_entry") return true;
  return observedRevision === entry.target.source_revision;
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

function deliveredSpanFromHydrate(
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
