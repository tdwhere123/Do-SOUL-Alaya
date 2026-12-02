import { indexEntryCacheKey, indexMemoryObjectId, type InformationIndex, type MemorySearchResult,
  type SourceSemanticResourceLedger } from "@do-soul/alaya-protocol";
import { RecallEnvelopeFraming } from "./recall-envelope-framing.js";
import type { ConditionalFieldRecallResult } from "./recall-service-runner.js";

function retainPreviewKey(entry: InformationIndex["entries"][number], meter: SourceSemanticResourceLedger, phase: string): string {
  const before = meter.bytes;
  let retained = 0;
  try {
    const key = indexEntryCacheKey(entry, fields => {
      const bytes = new RecallEnvelopeFraming(meter).measure(fields);
      // Sorting changes field order only. Its scratch and the new UTF-16 key must coexist.
      meter.charge(1 + RecallEnvelopeFraming.workForBytes(bytes), 128 + bytes * 6, phase);
    });
    retained = key.length * 2;
    return key;
  } finally { meter.bytes = before - retained; }
}

function* ownPreviewKeys(record: Readonly<Record<string, string>>) {
  for (const key in record) if (Object.hasOwn(record, key)) yield key;
}

/** Restore slot order across the Worker boundary. Production sends canonical keys
 * in that order, so the returned map can borrow the transferred strings. Legacy
 * and reordered records still resolve each slot by its canonical identity. */
export function captureWorkerRecallPreviews(index: InformationIndex, record: Readonly<Record<string, string>>,
  meter: SourceSemanticResourceLedger): Map<string, string> {
  const phase = "recall worker preview lookup";
  meter.charge(1 + index.entries.length, 64, phase);
  const previews = new Map<string, string>();
  const transferred = ownPreviewKeys(record);
  let next = transferred.next().value;
  if (next === undefined) return previews;
  for (const entry of index.entries) {
    const key = retainPreviewKey(entry, meter, phase);
    const id = indexMemoryObjectId(entry);
    const preview = record[key] ?? (id === undefined ? undefined : record[id]);
    const borrowed = key === next ? next : undefined;
    if (borrowed !== undefined) {
      next = transferred.next().value;
      if (id !== undefined && next === id) next = transferred.next().value;
    }
    const newSlot = typeof preview === "string" && !previews.has(key);
    if (borrowed !== undefined || !newSlot) meter.bytes += key.length * 2;
    if (typeof preview === "string") {
      if (newSlot) meter.charge(1, 64, phase);
      previews.set(borrowed ?? key, preview);
    }
  }
  return previews;
}

/** Bind only exposed bytes to ACK. An intact delivery reuses the paid Worker
 * map. Clipping retains a new slot map and borrows each matching identity. */
export function prepareRecallAcknowledgmentPreviews(index: InformationIndex,
  results: readonly Pick<MemorySearchResult, "payload_available" | "content_preview">[],
  meter: SourceSemanticResourceLedger, prepared?: ConditionalFieldRecallResult["prepared_preview_keys"]): ReadonlyMap<string, string> {
  const phase = "recall acknowledgment previews";
  meter.charge(1 + index.entries.length, 0, phase);
  const source = prepared?.entries === index.entries && prepared.previews.size ===
    prepared.candidates.reduce((sum, row) => sum + Number(row.payload_available === true), 0) ? prepared : undefined;
  let keys = source?.previews.keys();
  if (source !== undefined && index.entries.every((_, offset) => {
    const row = results[offset];
    const key = source.candidates[offset]?.payload_available === true ? keys!.next().value : undefined;
    if (row?.payload_available !== true) return key === undefined;
    meter.charge(RecallEnvelopeFraming.workForBytes(row.content_preview.length), 0, phase);
    return key !== undefined && source.previews.get(key) === row.content_preview;
  })) return source.previews;
  meter.charge(1, 64, phase);
  const previews = new Map<string, string>();
  keys = source?.previews.keys();
  for (const [offset, entry] of index.entries.entries()) {
    const row = results[offset];
    const retainedKey = source?.candidates[offset]?.payload_available === true ? keys!.next().value : undefined;
    if (row?.payload_available !== true) continue;
    meter.charge(1, 64, phase);
    previews.set(retainedKey ?? retainPreviewKey(entry, meter, phase), row.content_preview);
  }
  return previews;
}
