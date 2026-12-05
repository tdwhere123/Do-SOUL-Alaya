import { hostOccurrenceIsMessage, indexEntryCacheKey, indexMemoryObjectId, sameSourceEvidenceRoot,
  sourceEvidenceRootKey, SourceScopeClassSchema, type HostOccurrence, type IndexEntry, type SourceEvidenceTarget } from "@do-soul/alaya-protocol";
import { sourceFactKey } from "../conditional-field/engine/binding-environment.js";
import { versionedPinKey } from "../observation/physical-interval-coverage.js";
import { SOURCE_IDENTITY_HYDRATE_RESERVE, sourceNativeReadCounts, validateSourceObserverPage,
  type SourceRootObserverRow } from "../conditional-field/observers/observe-ports.js";
import { isTaskDistinctionToken, tokenizeNeutral } from "../observation/task-gap-routing.js";
import { createContentPreview } from "./recall-service-helpers.js";
import { RecallEnvelopeFraming } from "./recall-envelope-framing.js";
import { minHydratedSourceEntryBytes } from "./source-delivery-prefix.js";
import type { SelectedTaskWitnessWindow } from "./task-witness-windows.js";
import { SourceIndexPayload } from "./source-index-payload.js";
import { sourceMetadataFrom, rememberPreview, forgetPreview, rememberMetadata } from "./source-payload-metadata.js";

export { sourceMetadataFrom } from "./source-payload-metadata.js";

export const MEMORY_PAYLOAD_READ_RESERVE = 2 + SOURCE_IDENTITY_HYDRATE_RESERVE;
const ASSISTANT_OPENING_WORK_LIMIT = 16_384;
type SpeakerOpening = Readonly<{ work: number; first?: HostOccurrence; match?: HostOccurrence }>;

export class BoundedIndexPayload extends SourceIndexPayload {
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
    // Keep optional inventory work in a small share of the page allowance.
    let openingWork = Math.min(ASSISTANT_OPENING_WORK_LIMIT, Math.floor(allowance / 16));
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
        const bracket = this.input.shortTurnBracket;
        if (bracket !== undefined && sameSourceEvidenceRoot(entry.target, bracket.target)
          && (tokenBudget === undefined || hydratedMinBytes + bracket.body_bytes > tokenBudget)) {
          complete = false;
          continue;
        }
        if (continued === undefined && hydratedSourceCount > 0 && tokenBudget !== undefined && hydratedMinBytes > tokenBudget) {
          complete = false;
          continue;
        }
        // An explicit support range takes priority over the requested speaker's opening.
        // Roots without a bound range start in document order.
        let location = this.input.readers.sourceRootPayloadRange?.(entry.target)
          ?? entry.navigation?.task_observation?.conditional_binding?.support_span
          ?? entry.navigation?.evidence_variant?.support_span;
        const target = entry.target;
        const unbound = continued === undefined && location === undefined;
        const head = position === 0 && unbound ? this.readSpeakerOpening(target, Math.floor(remaining / 2),
          Math.floor(this.remainingMemoryBytes / 2)) : undefined;
        remaining -= head?.work ?? 0;
        if (head?.match !== undefined && tokenBudget !== undefined) {
          const [start_byte, end_byte] = head.match.utf8_span;
          if (end_byte - start_byte < tokenBudget) location = { start_byte, end_byte };
        }
        const compareOpening = unbound && location === undefined && this.input.openingSpeaker === "assistant"
          && target.root_kind === "source_record" && tokenBudget !== undefined;
        const hydrated = this.hydrateSourceTarget(target, cacheKey, remaining, location, framingBytes, position,
          !compareOpening ? undefined : (row, available) => {
            const opening = this.selectAssistantOpening(target, row, tokenBudget - hydratedMinBytes, head,
              Math.min(openingWork, Math.floor(available / 16)), Math.floor((this.remainingMemoryBytes - framingBytes) / 8));
            openingWork -= opening.work;
            return opening;
          });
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

  /** The page head can open on the requested speaker's physical message when
   * the ordinary opening belongs to a different speaker. */
  private readSpeakerOpening(target: SourceEvidenceTarget, workLimit: number, memoryLimit: number): SpeakerOpening {
    const { openingSpeaker, authorizedScopes, readers, membershipTokenBudget } = this.input;
    const readInventory = readers.sourceHostInventory;
    if (openingSpeaker === undefined || authorizedScopes === undefined || readInventory === undefined
      || membershipTokenBudget === undefined || target.root_kind !== "source_record") return { work: 0 };
    const read = readInventory({ workspaceId: this.input.workspaceId, rootId: target.root_id,
      sourceVersion: target.source_version, contentDigest: target.content_digest,
      authorizedScopes: authorizedScopes === null ? null : SourceScopeClassSchema.options.filter(scope => authorizedScopes.includes(scope)),
      workLimit, nativeByteLimit: memoryLimit, memoryLimit });
    this.nativeVisits += read.work;
    this.nativeRows += read.rowsRead;
    this.nativeBytes += read.nativeBytes;
    if (read.status !== "captured" || read.inventory === undefined) return { work: read.work };
    const occurrences = read.inventory.occurrences;
    const work = read.work + occurrences.length;
    if (work > workLimit) return { work: read.work };
    const first = occurrences.find(hostOccurrenceIsMessage);
    if (first === undefined || first.role === openingSpeaker) return { work };
    return { work, first, match: occurrences.find(row => row.role === openingSpeaker && hostOccurrenceIsMessage(row)) };
  }

  private selectAssistantOpening(target: SourceEvidenceTarget, row: SourceRootObserverRow, tokenBudget: number,
    head: SpeakerOpening | undefined, workLimit: number, memoryLimit: number):
    Readonly<{ work: number; row?: SourceRootObserverRow & { content: string } }> {
    const query = this.input.openingQuery;
    if (!query || workLimit < 1024 || memoryLimit < 4096 || tokenBudget < 1 || row.content_start !== 0
      || row.content === undefined || row.content_end === undefined) return { work: 0 };
    const opening = head ?? this.readSpeakerOpening(target, workLimit, memoryLimit);
    const work = head === undefined ? opening.work : 0;
    if (opening.first?.role !== "user" || opening.match === undefined) return { work };
    const [userStart, userEnd] = opening.first.utf8_span, [start, end] = opening.match.utf8_span;
    const compareBytes = 4 * end + 4 * query.length;
    const compareWork = RecallEnvelopeFraming.workForBytes(compareBytes);
    // Compare complete occurrences from the existing pinned hydration read.
    if (start < userEnd || end > row.content_end || end - start > tokenBudget
      || compareBytes * 4 > memoryLimit || work + compareWork > workLimit) return { work };
    const bytes = Buffer.from(row.content.slice(0, end));
    const terms = new Set(tokenizeNeutral(query).filter(isTaskDistinctionToken));
    const overlap = (text: string) => new Set(tokenizeNeutral(text).filter(term => terms.has(term))).size;
    const content = bytes.subarray(start, end).toString("utf8");
    const spent = work + compareWork;
    if (overlap(content) <= overlap(bytes.subarray(userStart, userEnd).toString("utf8"))) return { work: spent };
    return { work: spent, row: { ...row, content, content_start: start, content_end: end,
      content_complete: row.content_complete === true && end === row.content_end,
      delivery_boundaries: { status: "available", spans: [{ purpose: "message", end_offset: end }] } } };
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

function observedMemoryRevisionMatches(
  entry: IndexEntry,
  observedRevision: string | undefined
): boolean {
  if (entry.target.kind !== "memory_entry") return true;
  return observedRevision === entry.target.source_revision;
}
