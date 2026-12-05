import { indexEntryCacheKey, type IndexEntry } from "@do-soul/alaya-protocol";
import type { BoundedIndexPayload } from "./index-payload.js";
import { firstRecordedMessageCapEnd } from "./recall-page-encoding.js";
import { sourceDeliveryEnds } from "./source-delivery-prefix.js";

const MAX_PASSAGE_UNIT_BYTES = 1024;

/** Keep the high-ranked opening message and, when modest, the complete
 * matching turn or its immediate reply. The virtual pack still fits these
 * literal units with the same row and envelope budgets as every other member.
 */
export function preferredPassageMessageEnds(
  entries: readonly IndexEntry[],
  payload: BoundedIndexPayload,
  pageBytes: number
): ReadonlyMap<string, number> {
  let remaining = Math.floor(pageBytes / 3);
  const preferred = new Map<string, number>();
  for (const entry of entries) {
    const span = entry.target.kind === "source_evidence" ? entry.target.span : undefined;
    if (span === undefined || span.retained_extent !== "body") continue;
    const key = indexEntryCacheKey(entry);
    const preview = payload.previews.get(key);
    const metadata = payload.sourceMetadata[key];
    const ends = sourceDeliveryEnds(metadata?.delivery_boundaries, span.content_start);
    const opening = firstRecordedMessageCapEnd(entry, preview, metadata, ends);
    if (opening === undefined || ends === undefined || preview === undefined) continue;
    const match = entry.navigation?.location;
    const matchEnd = match === undefined ? opening : match.end_byte - span.content_start;
    const end = ends.find(candidate => candidate > opening && candidate >= matchEnd);
    if (end === undefined || end > MAX_PASSAGE_UNIT_BYTES || end - opening > remaining) continue;
    const text = Buffer.from(preview);
    if (end > text.length || (end < text.length && (text[end]! & 0xc0) === 0x80)) continue;
    preferred.set(key, end);
    remaining -= end - opening;
  }
  return preferred;
}
