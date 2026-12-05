import {
  indexEntryCacheKey, type IndexEntry, type InformationIndex, type ProjectPassageRecallOptions, type SoulMemorySearchResponseWire
} from "@do-soul/alaya-protocol";
import type { ObserverMemberIndexSurface } from "../conditional-field/observers/observe-ports.js";
import { versionedPinKey } from "../observation/physical-interval-coverage.js";
import type { PassageItemEnrichment } from "./passage-match-enrichment.js";
import { previewPreparedIndexContinuation } from "./recall-index-commit.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import type { PoolSlot } from "./task-pinned-hydration.js";
import { passageSlotExtras, slotIntervals } from "./task-witness-windows.js";

/** Verifies encoded wire rows preserve every planned source entry without omission or span truncation. */
export function wirePreservesPlannedEntries(idx: InformationIndex, wire: SoulMemorySearchResponseWire): boolean {
  if (wire.results.length !== idx.entries.length) return false;
  for (let i = 0; i < idx.entries.length; i += 1) {
    const entry = idx.entries[i]!;
    if (entry.target.kind !== "source_evidence") continue;
    const row = wire.results[i];
    if (row?.payload_available !== true || row.target.kind !== "source_evidence" || row.target.span === undefined) {
      return false;
    }
    if (versionedPinKey(row.target) !== versionedPinKey(entry.target)) return false;
    if (entry.target.span !== undefined) {
      if (
        row.target.span.content_start !== entry.target.span.content_start ||
        row.target.span.content_end !== entry.target.span.content_end
      ) {
        return false;
      }
    }
  }
  return true;
}

export function captureOpenAtByPin(
  slots: ReadonlyMap<string, PoolSlot>,
  enrichment: Readonly<Record<string, PassageItemEnrichment>> | undefined
): ReadonlyMap<string, number> {
  const offsets = new Map<string, number>();
  for (const slot of slots.values()) {
    if (slot.entry.target.kind !== "source_evidence") continue;
    const openAt = enrichment?.[indexEntryCacheKey(slot.entry)]?.open_at;
    if (openAt !== undefined && !slotCoversOffset(slot, openAt)) offsets.set(versionedPinKey(slot.entry.target), openAt);
  }
  return offsets;
}

function slotCoversOffset(slot: PoolSlot, offset: number): boolean {
  return slotIntervals(slot, true).some(({ start_byte, end_byte }) => start_byte <= offset && offset < end_byte);
}

/** Assembles a candidate InformationIndex and its associated previews, metadata, and enrichment maps. */
export function assembleCandidateIndex(
  originIndex: InformationIndex,
  baseIndex: InformationIndex,
  pool: Readonly<{ byRoot: Map<string, PoolSlot>; nonSourceEntries: IndexEntry[] }>,
  selectedRootIds: readonly string[],
  pageBudget: number,
  nonSourceOverride?: readonly IndexEntry[],
  slotOverrides?: ReadonlyMap<string, PoolSlot>,
  passageOpenAt?: ReadonlyMap<string, number>
) {
  const entries: IndexEntry[] = [];
  const previews = new Map<string, string>();
  const metadata: Record<string, RecallSourceMetadata> = {};
  const enrichment: Record<string, PassageItemEnrichment> = {};
  for (const rootId of selectedRootIds) {
    const slot = slotOverrides?.get(rootId) ?? pool.byRoot.get(rootId);
    if (slot === undefined) continue;
    entries.push(slot.entry);
    const key = indexEntryCacheKey(slot.entry);
    previews.set(key, slot.preview);
    if (slot.metadata !== undefined) metadata[key] = slot.metadata;
    if (passageOpenAt === undefined || slot.entry.target.kind !== "source_evidence") continue;
    const oldOpenAt = passageOpenAt.get(versionedPinKey(slot.entry.target));
    const openAt = oldOpenAt === undefined || slotCoversOffset(slot, oldOpenAt) ? undefined : oldOpenAt;
    const extras = passageSlotExtras(slot);
    if (openAt !== undefined || extras.length > 0) enrichment[key] = {
      ...(openAt === undefined ? {} : { open_at: openAt }),
      ...(extras.length === 0 ? {} : { extra_fragments: extras })
    };
  }
  entries.push(...(nonSourceOverride ?? pool.nonSourceEntries));
  const rawIndex: InformationIndex = {
    ...baseIndex, entries,
    representation: { ...baseIndex.representation, page_budget: pageBudget,
      ...(entries.length > 1 ? { disclosure_codec: "page_delta" as const } : {}) }
  };
  const index = previewPreparedIndexContinuation(originIndex, rawIndex);
  return { index, previews, metadata, ...(Object.keys(enrichment).length === 0 ? {} : { enrichment }) };
}

/** Builds passage-projection options from enrichment and directory-surface state. */
export function buildProjectionOpts(
  enrichment: Readonly<Record<string, PassageItemEnrichment>> | undefined,
  surface: ObserverMemberIndexSurface | undefined
): ProjectPassageRecallOptions {
  return {
    ...(surface?.continuity_by_label === undefined ? {} : { continuityByLabel: surface.continuity_by_label }),
    ...(surface?.directory_attribution_by_label === undefined ? {} : { directoryAttributionByLabel: surface.directory_attribution_by_label }),
    ...(enrichment === undefined ? {} : { enrichmentByEntryKey: enrichment })
  };
}

/** Clones the mutable candidate pool map for step-level checkpoint rollback. */
export function clonePoolByRoot(source: ReadonlyMap<string, PoolSlot>): Map<string, PoolSlot> {
  const copy = new Map<string, PoolSlot>();
  for (const [k, v] of source) {
    copy.set(k, {
      ...v,
      ...(v.metadata === undefined ? {} : { metadata: { ...v.metadata } }),
      ...(v.extra_fragments === undefined ? {} : { extra_fragments: v.extra_fragments.map((f) => ({ ...f })) })
    });
  }
  return copy;
}

/** Restores the mutable candidate pool map from a captured checkpoint. */
export function restorePoolByRoot(target: Map<string, PoolSlot>, backup: ReadonlyMap<string, PoolSlot>): void {
  target.clear();
  for (const [k, v] of backup) target.set(k, v);
}

/** Refreshes the directory member-index surface for the current delivered source entries. */
export function refreshMemberSurface(input: ConditionalFieldRecallRequest, index: InformationIndex): ObserverMemberIndexSurface | undefined {
  if (input.readers.renderMemberIndex === undefined) return undefined;
  const deliveredSourceEntries = index.entries.flatMap((entry, idx) =>
    entry.target.kind === "source_evidence"
      ? [{ label: `R${String(idx + 1).padStart(2, "0")}`, rootId: entry.target.root_id }]
      : []
  );
  return input.readers.renderMemberIndex({
    deliveredRootIds: deliveredSourceEntries.map((entry) => entry.rootId),
    deliveredSourceEntries,
    shownCount: index.entries.length,
    isPassage: input.response_view === "passage"
  });
}
