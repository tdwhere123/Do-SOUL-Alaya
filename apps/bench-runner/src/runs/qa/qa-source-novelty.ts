import { computeExposureSlicePin, mergeVersionedPhysicalIntervals, parsePinnedPublicSpanPin, versionedPinKey } from "@do-soul/alaya-core";
import type { PhysicalByteInterval, SourceOpenTarget } from "@do-soul/alaya-protocol";
import { asPublicRecord, collectResponseRows, extractRowFragments, sourceTargetOf } from "./qa-public-recall.js";
import { parseCleanSourceTarget } from "./qa-receipt-feedback.js";
import type { CandidateSpanMenuEntry } from "./qa-span-menu.js";

/** Renewal of an issued handle or a narrower slice alone does not add evidence. */
export function unseenGroundingSpan(prior: readonly CandidateSpanMenuEntry[], workspaceId?: string) {
  const seen = new Set(prior.map((span) => span.spanId));
  const pinKey = (span: Omit<CandidateSpanMenuEntry, "ref">) => span.sourceTarget === undefined
    ? undefined : versionedPinKey(span.sourceTarget, workspaceId);
  const bounds = (span: Omit<CandidateSpanMenuEntry, "ref">) =>
    [span.mentionStartByte ?? span.startByte, span.mentionEndByte ?? span.endByte] as const;
  const covered = new Map<string, Array<readonly [number, number]>>();
  for (const span of prior) {
    const key = pinKey(span);
    if (key === undefined) continue;
    const ranges = covered.get(key) ?? [];
    ranges.push(bounds(span));
    covered.set(key, ranges);
  }
  for (const ranges of covered.values()) ranges.sort((a, b) => a[0] - b[0]);
  return (span: Omit<CandidateSpanMenuEntry, "ref">): boolean => {
    if (seen.has(span.spanId)) return false;
    const [start, end] = bounds(span), key = pinKey(span);
    let cursor = start;
    for (const [lo, hi] of key === undefined ? [] : covered.get(key) ?? []) {
      if (lo > cursor) break;
      cursor = Math.max(cursor, hi);
      if (cursor >= end) return false;
    }
    const slice = parsePinnedPublicSpanPin(span.spanId);
    return !prior.some((old) => {
      const oldKey = pinKey(old);
      if (key !== undefined && oldKey !== undefined) return false;
      const [lo, hi] = bounds(old);
      if (lo > start || hi < end) return false;
      const oldSlice = parsePinnedPublicSpanPin(old.spanId);
      if (slice !== undefined && oldSlice !== undefined) {
        if (slice === oldSlice) return old.text.includes(span.text);
        if (span.startByte === old.startByte && span.endByte === old.endByte) return false;
      }
      if (span.recordedAt?.slice(0, 10) !== old.recordedAt?.slice(0, 10)) return false;
      // Passage views can hide physical identity. Equal byte-positioned text in
      // that view supplies no affirmative evidence that the source is new.
      return old.text.includes(span.text);
    });
  };
}

function fragmentSlicePin(issuedSpans: unknown): string | undefined {
  if (!Array.isArray(issuedSpans)) return undefined;
  for (const raw of issuedSpans) {
    const id = asPublicRecord(raw)?.span_id;
    const pin = typeof id === "string" ? parsePinnedPublicSpanPin(id) : undefined;
    if (pin !== undefined) return pin;
  }
  return undefined;
}

export function filterResponseToUncoveredSourceBytes(
  response: unknown,
  priorResponses: readonly unknown[],
  workspaceId?: string
): unknown | undefined {
  const rec = asPublicRecord(response);
  if (rec === undefined) return undefined;
  const priorPinnedIntervals: PhysicalByteInterval[] = [];
  const priorTargetsByPin = new Map<string, Readonly<{ clean: SourceOpenTarget; ws: string }>>();
  const priorUnpinnedSigned: Array<Readonly<{ slicePin: string; startByte: number; endByte: number }>> = [];
  const priorSliceRanges = new Map<string, Array<readonly [number, number]>>();
  const priorTexts: string[] = [];
  for (const prior of priorResponses) {
    for (const row of collectResponseRows(prior)) {
      const rawTarget = sourceTargetOf(row);
      const cleanTarget = parseCleanSourceTarget(rawTarget);
      const ws = typeof rawTarget?.workspace_id === "string" && rawTarget.workspace_id.length > 0 ? rawTarget.workspace_id : (workspaceId ?? "");
      if (cleanTarget !== undefined) {
        priorTargetsByPin.set(versionedPinKey(cleanTarget, ws), { clean: cleanTarget, ws });
        const span = asPublicRecord(rawTarget?.span);
        if (row.payload_available !== false && typeof span?.content_start === "number" && typeof span.content_end === "number" && span.content_end > span.content_start) {
          priorPinnedIntervals.push({
            workspace_id: ws, root_id: cleanTarget.root_id, source_version: cleanTarget.source_version,
            content_digest: cleanTarget.content_digest, start_byte: span.content_start, end_byte: span.content_end
          });
        }
      }
      for (const frag of extractRowFragments(row)) {
        if (frag.text.length > 0) priorTexts.push(frag.text);
        if (cleanTarget !== undefined && frag.endByte > frag.startByte) {
          priorPinnedIntervals.push({
            workspace_id: ws, root_id: cleanTarget.root_id, source_version: cleanTarget.source_version,
            content_digest: cleanTarget.content_digest, start_byte: frag.startByte, end_byte: frag.endByte
          });
        }
        const slicePin = fragmentSlicePin(frag.exactSlice?.issuedSpans);
        if (slicePin !== undefined && frag.endByte > frag.startByte) {
          if (cleanTarget === undefined) priorUnpinnedSigned.push({ slicePin, startByte: frag.startByte, endByte: frag.endByte });
          const list = priorSliceRanges.get(slicePin) ?? [];
          list.push([frag.startByte, frag.endByte]);
          priorSliceRanges.set(slicePin, list);
        }
      }
    }
  }
  const resolveSlicePinToPinKey = (slicePin: string, startByte: number, endByte: number): string | undefined => {
    let matched: string | undefined;
    for (const [pinKey, { clean, ws }] of priorTargetsByPin) {
      if (ws.length === 0) continue;
      if (computeExposureSlicePin({ ...clean, workspace_id: ws, start_byte: startByte, end_byte: endByte }) !== slicePin) continue;
      if (matched !== undefined && matched !== pinKey) return undefined;
      matched = pinKey;
    }
    return matched;
  };
  for (const signed of priorUnpinnedSigned) {
    const pinKey = resolveSlicePinToPinKey(signed.slicePin, signed.startByte, signed.endByte);
    const resolved = pinKey === undefined ? undefined : priorTargetsByPin.get(pinKey);
    if (resolved !== undefined) {
      priorPinnedIntervals.push({
        workspace_id: resolved.ws, root_id: resolved.clean.root_id, source_version: resolved.clean.source_version,
        content_digest: resolved.clean.content_digest, start_byte: signed.startByte, end_byte: signed.endByte
      });
    }
  }
  const mergedPrior = mergeVersionedPhysicalIntervals(priorPinnedIntervals, workspaceId ?? "");
  const isFragmentCovered = (
    pinKey: string | undefined, startByte: number, endByte: number, text: string, issuedSpans: unknown
  ): boolean => {
    const slicePin = fragmentSlicePin(issuedSpans);
    const effectivePinKey = pinKey ?? (slicePin !== undefined && endByte > startByte
      ? resolveSlicePinToPinKey(slicePin, startByte, endByte)
      : undefined);
    if (effectivePinKey !== undefined && endByte > startByte) {
      const covered = mergedPrior.get(effectivePinKey);
      if (covered !== undefined && covered.some((r) => r.start_byte <= startByte && r.end_byte >= endByte)) return true;
      return false;
    }
    if (slicePin !== undefined && endByte > startByte) {
      const ranges = priorSliceRanges.get(slicePin);
      if (ranges !== undefined && ranges.some(([a, b]) => a <= startByte && b >= endByte)) return true;
    }
    return text.length > 0 && priorTexts.some((priorText) => priorText.includes(text));
  };

  const rawItems = Array.isArray(rec.items) ? rec.items : Array.isArray(rec.passage) ? rec.passage : undefined;
  if (rawItems !== undefined) {
    const keptItems: unknown[] = [];
    for (const rawItem of rawItems) {
      const item = asPublicRecord(rawItem);
      if (item === undefined || item.payload_available === false) continue;
      const rawTarget = sourceTargetOf(item);
      const cleanTarget = parseCleanSourceTarget(rawTarget);
      const ws = typeof rawTarget?.workspace_id === "string" && rawTarget.workspace_id.length > 0 ? rawTarget.workspace_id : (workspaceId ?? "");
      const pinKey = cleanTarget === undefined ? undefined : versionedPinKey(cleanTarget, ws);
      const rawFrags = Array.isArray(item.fragments) ? item.fragments : undefined;
      if (rawFrags !== undefined) {
        const keptFrags = rawFrags.filter((rawFrag) => {
          const f = asPublicRecord(rawFrag);
          if (f === undefined || typeof f.text !== "string" || f.text.length === 0) return false;
          const start = typeof f.start_byte === "number" ? f.start_byte : 0;
          const end = typeof f.end_byte === "number" ? f.end_byte : start + Buffer.byteLength(f.text, "utf8");
          return !isFragmentCovered(pinKey, start, end, f.text, f.issued_spans);
        });
        if (keptFrags.length > 0) keptItems.push({ ...item, fragments: keptFrags });
      } else {
        const frags = extractRowFragments(item);
        if (frags.some((f) => !isFragmentCovered(pinKey, f.startByte, f.endByte, f.text, f.exactSlice?.issuedSpans))) {
          keptItems.push(item);
        }
      }
    }
    if (keptItems.length === 0) return undefined;
    return Array.isArray(rec.items) ? { ...rec, items: keptItems } : { ...rec, passage: keptItems };
  }
  if (Array.isArray(rec.results)) {
    const keptResults = rec.results.filter((rawRow) => {
      const row = asPublicRecord(rawRow);
      if (row === undefined || row.payload_available === false) return false;
      const rawTarget = sourceTargetOf(row);
      const cleanTarget = parseCleanSourceTarget(rawTarget);
      const ws = typeof rawTarget?.workspace_id === "string" && rawTarget.workspace_id.length > 0 ? rawTarget.workspace_id : (workspaceId ?? "");
      const pinKey = cleanTarget === undefined ? undefined : versionedPinKey(cleanTarget, ws);
      return extractRowFragments(row).some((f) => !isFragmentCovered(pinKey, f.startByte, f.endByte, f.text, f.exactSlice?.issuedSpans));
    });
    return keptResults.length === 0 ? undefined : { ...rec, results: keptResults };
  }
  return undefined;
}
