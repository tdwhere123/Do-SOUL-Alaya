import { indexEntryCacheKey, indexMemoryObjectId, sameSourceEvidenceRoot,
  sourceEvidenceRootKey, type IndexEntry, type SourceEvidenceTarget } from "@do-soul/alaya-protocol";
import { sourceFactKey } from "../conditional-field/engine/binding-environment.js";
import { versionedPinKey } from "../observation/physical-interval-coverage.js";
import { SOURCE_IDENTITY_HYDRATE_RESERVE, sourceNativeReadCounts, validateSourceObserverPage } from "../conditional-field/observers/observe-ports.js";
import { createContentPreview } from "./recall-service-helpers.js";
import { readAssistantOpening, readUserHeadOpening, type OpeningVariant } from "./assistant-opening-reader.js";
import { minHydratedSourceEntryBytes } from "./source-delivery-prefix.js";
import type { SelectedTaskWitnessWindow } from "./task-witness-windows.js";
import { SourceIndexPayload } from "./source-index-payload.js";
import { sourceMetadataFrom, rememberPreview, forgetPreview, rememberMetadata } from "./source-payload-metadata.js";

export { sourceMetadataFrom } from "./source-payload-metadata.js";

export const MEMORY_PAYLOAD_READ_RESERVE = 2 + SOURCE_IDENTITY_HYDRATE_RESERVE;
const ASSISTANT_OPENING_WORK_LIMIT = 16_384;
type OpeningCandidate = Readonly<{ target: SourceEvidenceTarget; variant?: OpeningVariant }>;
type OpeningState = Readonly<{ candidates: ReadonlyMap<string, OpeningCandidate>; incomplete: ReadonlyMap<string, boolean> }>;

export class BoundedIndexPayload extends SourceIndexPayload {
  private assistantOpenings?: OpeningState;

  public get hasAssistantOpenings(): boolean { return this.assistantOpenings !== undefined; }

  public finalize(entries: readonly IndexEntry[], allowance: number, witnessWindows?: ReadonlyMap<string, SelectedTaskWitnessWindow>,
    deferAssistantOpenings = false): Readonly<{ remaining: number; complete: boolean; retryable: boolean }> {
    let remaining = allowance;
    const incomplete = new Map<string, boolean>();
    const candidates = this.input.openingSpeaker === "assistant" ? new Map<string, OpeningCandidate>() : undefined;
    this.assistantOpenings = undefined;
    let hydratedMinBytes = 0;
    let hydratedSourceCount = 0;
    const tokenBudget = this.input.membershipTokenBudget;
    // The fully assembled page needs row and schema copies in addition to its
    // previews. Hold this inside the request allowance while reading sources.
    const framingBytes = this.input.balanceMembershipHydration === true
      ? Math.min(Math.floor(this.remainingMemoryBytes * 0.65), 24_576 + entries.length * 4096)
      : 0;
    const trackMinBytes = (entry: IndexEntry, cacheKey: string): void => {
      if (tokenBudget === undefined || entry.target.kind !== "source_evidence") return;
      hydratedSourceCount += 1;
      hydratedMinBytes += minHydratedSourceEntryBytes(
        this.previews.get(cacheKey),
        this.sourceMetadata[cacheKey]?.delivery_boundaries,
        this.deliveredSpans.get(sourceEvidenceRootKey(entry.target))?.content_start ?? 0
      );
    };
    for (const [position, entry] of entries.entries()) {
      const cacheKey = indexEntryCacheKey(entry);
      const objectId = indexMemoryObjectId(entry);
      const window = witnessWindows === undefined || entry.target.kind !== "source_evidence"
        ? undefined : witnessWindows.get(versionedPinKey(entry.target));
      if (window !== undefined) {
        const bytes = Buffer.byteLength(window.preview, "utf8") + Buffer.byteLength(JSON.stringify(window.metadata ?? {}), "utf8");
        if (remaining < 1 || bytes > this.remainingMemoryBytes) { incomplete.set(cacheKey, true); continue; }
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
          incomplete.set(cacheKey, false);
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
          incomplete.set(cacheKey, false);
          forgetPreview(this.previews, cacheKey, objectId);
          continue;
        }
        remaining -= 1;
        if (this.input.balanceMembershipHydration === true && entry.target.kind === "source_evidence") {
          this.consumeSourceMemory(bytes, cacheKey);
        } else this.consumeMemory(bytes);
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
      const useCached = continued === undefined && cachedPreview && (entry.target.kind !== "source_evidence"
        || this.sourceMetadata[cacheKey]?.source_disclosure !== undefined);
      const verified = entry.target.kind !== "source_evidence" || (useCached && candidates === undefined) ? undefined
        : this.input.readers.sourceRootPayloadRange?.(entry.target)
          ?? entry.navigation?.task_observation?.conditional_binding?.support_span;
      if (candidates !== undefined && continued === undefined && entry.target.kind === "source_evidence"
        && entry.target.root_kind === "source_record") {
        if (verified === undefined) candidates.set(cacheKey, { target: entry.target, variant: entry.navigation?.evidence_variant });
      }
      if (useCached) {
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
        if (remaining < 1 || bytes > this.remainingMemoryBytes) { incomplete.set(cacheKey, false); continue; }
        remaining -= 1; this.consumeMemory(bytes);
        rememberPreview(this.previews, cacheKey, objectId, preview);
        continue;
      }
      if (entry.target.kind === "source_evidence") {
        const bracket = this.input.shortTurnBracket;
        if (bracket !== undefined && sameSourceEvidenceRoot(entry.target, bracket.target)
          && (tokenBudget === undefined || hydratedMinBytes + bracket.body_bytes > tokenBudget)) {
          incomplete.set(cacheKey, false);
          continue;
        }
        if (continued === undefined && hydratedSourceCount > 0 && tokenBudget !== undefined && hydratedMinBytes > tokenBudget) {
          incomplete.set(cacheKey, false);
          continue;
        }
        const target = entry.target;
        const variant = entry.navigation?.evidence_variant;
        let location = verified ?? variant?.support_span;
        if (position === 0 && continued === undefined && location === undefined
          && this.input.openingSpeaker === "user" && tokenBudget !== undefined) {
          const head = readUserHeadOpening(this.openingReadContext(), target, tokenBudget,
            Math.floor(remaining / 2), Math.floor(this.remainingMemoryBytes / 2));
          remaining -= head.work;
          location = head.range;
        }
        const hydrated = this.hydrateSourceTarget(target, cacheKey, remaining, location, framingBytes, position);
        remaining = hydrated.remaining;
        if (hydrated.ok) { trackMinBytes(entry, cacheKey); continue; }
        incomplete.set(cacheKey, hydrated.retryable);
        if (continued !== undefined || hydrated.retryable || this.previews.has(cacheKey) || retainedContent === undefined) continue;
        const preview = createContentPreview(retainedContent, "excerpt");
        const bytes = Buffer.byteLength(preview, "utf8");
        if (remaining < 1 || bytes > this.remainingMemoryBytes) continue;
        remaining -= 1; this.consumeSourceMemory(bytes, cacheKey);
        rememberPreview(this.previews, cacheKey, objectId, preview);
        continue;
      }
      if (objectId === undefined || this.input.readers.source === undefined
        || remaining < MEMORY_PAYLOAD_READ_RESERVE || this.remainingMemoryBytes < 1) { incomplete.set(cacheKey, false); continue; }
      const page = validateSourceObserverPage(this.input.readers.source({ workspaceId: this.input.workspaceId, objectId,
        byteLimit: Math.max(1, Math.min(65536, this.remainingMemoryBytes)) }), this.input.onSourceReadFailure);
      remaining -= Math.max(1, page.rowsRead) + 2;
      const native = sourceNativeReadCounts(page);
      this.nativeVisits += native.native_visits;
      this.nativeRows += native.native_rows;
      this.nativeBytes += native.native_bytes;
      this.consumeMemory(page.bytesRead);
      if (page.row?.content === undefined || page.unavailable || page.resourceLimited === true) { incomplete.set(cacheKey, false); continue; }
      // Object-id source lookup is current state, not the pinned product.
      if (!observedMemoryRevisionMatches(entry, page.row.sourceRevision)) {
        incomplete.set(cacheKey, false);
        forgetPreview(this.previews, cacheKey, objectId);
        continue;
      }
      const metadata = sourceMetadataFrom(page.row, this.input.asOf);
      const metadataBytes = Buffer.byteLength(JSON.stringify([objectId, metadata]), "utf8");
      if (metadataBytes > this.remainingMemoryBytes) { incomplete.set(cacheKey, false); continue; }
      this.consumeMemory(metadataBytes);
      rememberMetadata(this.sourceMetadata, cacheKey, objectId, metadata);
      rememberPreview(this.previews, cacheKey, objectId, createContentPreview(page.row.content, "excerpt"));
    }
    if (candidates?.size && tokenBudget !== undefined && this.input.openingQuery) {
      this.assistantOpenings = { candidates, incomplete };
      if (!deferAssistantOpenings) {
        const opened = this.tryAssistantOpenings(entries, remaining, this.remainingMemoryBytes - framingBytes);
        opened?.accept();
        if (opened !== undefined) return opened.outcome;
      }
    }
    return payloadOutcome(remaining, incomplete);
  }

  private openingReadContext() {
    return { readers: this.input.readers, workspaceId: this.input.workspaceId, authorizedScopes: this.input.authorizedScopes,
      report: (work: number, rows: number, bytes: number) => {
        this.nativeVisits += work;
        this.nativeRows += rows;
        this.nativeBytes += bytes;
      } };
  }

  public tryAssistantOpenings(entries: readonly IndexEntry[], remaining: number, memory: number) {
    const staged = this.assistantOpenings;
    const query = this.input.openingQuery, tokenBudget = this.input.membershipTokenBudget;
    let openingWork = Math.min(ASSISTANT_OPENING_WORK_LIMIT, Math.floor(remaining / 16));
    if (staged === undefined || !query || tokenBudget === undefined || openingWork < 1024 || memory < 32_768) return undefined;
    this.assistantOpenings = undefined;
    // Only widen with literal slack. Leave delta savings available to the page packer.
    let slack = this.literalOpeningSlack(entries, tokenBudget);
    const incomplete = new Map(staged.incomplete);
    const changed = new Map<string, number>();
    let restore: (() => void) | undefined;
    let fragmentBytes = 0;
    for (const entry of entries) {
      const key = indexEntryCacheKey(entry), candidate = staged.candidates.get(key);
      const preview = this.previews.get(key), span = this.deliveredSpanFor(entry);
      if (candidate === undefined || !preview || span === undefined) continue;
      const bytes = Buffer.byteLength(preview);
      const opening = readAssistantOpening(this.openingReadContext(), { ...candidate, query,
        tokenBudget: Math.min(tokenBudget, bytes + Math.max(0, slack), this.input.contentByteBudget ?? Infinity),
        workLimit: Math.min(openingWork, Math.floor(remaining / 16)), memoryLimit: Math.floor((memory - fragmentBytes) / 4),
        baseline: { content: preview, start: span.content_start, end: span.content_end, complete: span.content_complete } });
      remaining -= opening.work;
      openingWork -= opening.work;
      if (opening.fragment === undefined) continue;
      const { range, content, complete } = opening.fragment;
      const size = range.end_byte - range.start_byte;
      restore ??= this.snapshotDeliveredFragments(entries);
      slack -= size - bytes;
      fragmentBytes += size;
      changed.set(key, size);
      if (complete) incomplete.delete(key);
      else incomplete.set(key, true);
      this.lockDeliveredFragment(entry, content, { ...span, content_start: range.start_byte, content_end: range.end_byte,
        content_complete: complete });
      this.sourceMetadata[key] = { ...this.sourceMetadata[key], delivery_boundaries: {
        status: "available", spans: [{ purpose: "message", end_offset: range.end_byte }]
      } };
      if (candidate.variant?.condition === undefined) this.deliveryUnits.set(sourceEvidenceRootKey(candidate.target), range);
    }
    return { outcome: payloadOutcome(remaining, incomplete), fragmentBytes, changed, restore,
      accept: () => { for (const [key, bytes] of changed) this.consumeSourceMemory(bytes, key); } };
  }

  private literalOpeningSlack(entries: readonly IndexEntry[], tokenBudget: number): number {
    let slack = tokenBudget;
    for (const entry of entries) {
      const key = indexEntryCacheKey(entry), preview = this.previews.get(key), meta = this.sourceMetadata[key];
      if (!preview || (entry.target.kind === "source_evidence" && !meta?.source_disclosure)
        || meta?.evidence_refs?.length || meta?.staged_warnings?.length) return -Infinity;
      slack -= Buffer.byteLength(preview);
      if (meta?.source_disclosure !== undefined) {
        slack -= Buffer.byteLength(JSON.stringify({ source_disclosure: meta.source_disclosure }));
      }
    }
    return slack;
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

}

function payloadOutcome(remaining: number, incomplete: ReadonlyMap<string, boolean>) {
  return { remaining: Math.max(0, remaining), complete: incomplete.size === 0,
    retryable: [...incomplete.values()].some(value => value) };
}

function observedMemoryRevisionMatches(
  entry: IndexEntry,
  observedRevision: string | undefined
): boolean {
  if (entry.target.kind !== "memory_entry") return true;
  return observedRevision === entry.target.source_revision;
}
