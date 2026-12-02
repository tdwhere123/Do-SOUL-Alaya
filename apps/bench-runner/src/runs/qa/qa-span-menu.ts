import { ftsSurfaceTokens, type SourceOpenTarget } from "@do-soul/alaya-protocol";
import { parseCleanSourceTarget } from "./qa-public-acquisition.js";
import { asPublicRecord, collectDeliveredLabelsForRecall, collectDirectoryRows } from "./qa-public-recall.js";

const RECALL_LABEL_RE = /^R\d{2,4}$/u;
const DIALOGUE_SPEAKER_RE = /^User:\s*([^:\r\n]{1,32}):\s/u;
const TURN_ROLE_RE = /^(User|Assistant):\s/u;
const MAX_SPAN_MENU = 32;
const MAX_DIRECTORY_MENU = 24;
const MAX_SIBLINGS_PER_SLICE = 2;
const MIN_SPAN_MENU_CHARS = 6;

export interface CandidateSpanMenuEntry {
  readonly ref: string;
  readonly text: string;
  readonly deliveryId?: string;
  readonly label?: string;
  readonly sourceTarget?: SourceOpenTarget;
  readonly startByte: number;
  readonly endByte: number;
  readonly spanId: string;
  readonly recordedAt?: string;
  readonly speaker?: string;
}

export interface UnopenedDirectoryMenuEntry {
  readonly ref: string;
  readonly deliveryId: string;
  readonly label: string;
  readonly date?: string;
  readonly line: string;
}

export const surfaceTokenSet = (text: string): Set<string> =>
  new Set(ftsSurfaceTokens(text.normalize("NFKC").toLowerCase()).map((tok) => tok.text).filter((tok) => tok.length >= 2));

const nonEmptyStr = (v: unknown): string | undefined => typeof v === "string" && v.trim().length > 0 ? v.trim() : undefined;

function sourceTimeAt(value: unknown): string | undefined {
  const rec = asPublicRecord(value);
  return rec?.kind === "known" ? nonEmptyStr(rec.at) : undefined;
}

function disclosureSourceTimeAt(value: unknown): string | undefined {
  if (Array.isArray(value) && value.length >= 6) return sourceTimeAt(value[5]);
  return sourceTimeAt(asPublicRecord(value)?.source_time);
}

function extractRecordedAt(primary: Record<string, unknown>, fallback?: Record<string, unknown>, sharedDisclosure?: unknown): string | undefined {
  return sourceTimeAt(primary.source_time) ??
    disclosureSourceTimeAt(primary.source_disclosure) ??
    sourceTimeAt(fallback?.source_time) ??
    disclosureSourceTimeAt(fallback?.source_disclosure) ??
    disclosureSourceTimeAt(sharedDisclosure) ??
    nonEmptyStr(primary.recorded_at) ??
    nonEmptyStr(fallback?.recorded_at);
}

function dialoguePrefixSpeaker(text: string): string | undefined {
  const named = DIALOGUE_SPEAKER_RE.exec(text)?.[1]?.trim();
  if (named !== undefined && named.length > 0) return named;
  return TURN_ROLE_RE.exec(text)?.[1];
}

function extractDirectorySpeakers(rec: Record<string, unknown>): Map<string, string> {
  const speakers = new Map<string, string>();
  const attr = asPublicRecord(rec.directory_attribution_by_label);
  if (attr !== undefined) {
    for (const [label, raw] of Object.entries(attr)) {
      const r = asPublicRecord(raw);
      const sp = nonEmptyStr(raw) ?? nonEmptyStr(r?.speaker) ?? nonEmptyStr(r?.recorded_role) ?? nonEmptyStr(r?.host_role);
      if (sp !== undefined) speakers.set(label, sp);
    }
  }
  for (const row of collectDirectoryRows(rec)) {
    const label = typeof row.label === "string" ? row.label : "";
    if (label.length === 0 || speakers.has(label)) continue;
    const nested = asPublicRecord(row.attribution);
    const sp = nonEmptyStr(row.speaker) ?? nonEmptyStr(row.recorded_role) ?? nonEmptyStr(row.attribution) ??
      nonEmptyStr(nested?.speaker) ?? nonEmptyStr(nested?.recorded_role) ?? nonEmptyStr(nested?.host_role);
    if (sp !== undefined) speakers.set(label, sp);
  }
  return speakers;
}

function resolveSliceSpeaker(primary: Record<string, unknown>, fallback?: Record<string, unknown>, dirSpeaker?: string, sliceText = ""): string | undefined {
  const attr = asPublicRecord(primary.turn_attribution) ?? asPublicRecord(fallback?.turn_attribution);
  const direct = nonEmptyStr(primary.speaker) ?? nonEmptyStr(primary.recorded_role) ?? nonEmptyStr(attr?.speaker) ??
    nonEmptyStr(fallback?.speaker) ?? nonEmptyStr(fallback?.recorded_role) ?? dirSpeaker;
  const hostRole = nonEmptyStr(primary.host_role) ?? nonEmptyStr(attr?.host_role) ?? nonEmptyStr(fallback?.host_role);
  if (direct !== undefined && direct.toLowerCase() !== "user") return direct;
  return dialoguePrefixSpeaker(sliceText) ?? direct ?? hostRole;
}

export function collectCandidateSpanMenu(
  passageRecalls: readonly unknown[], pointerResponses: readonly unknown[], focusTokens: ReadonlySet<string>,
  excludeSpanKeys?: ReadonlySet<string>, extraFocusBySource?: ReadonlyMap<unknown, ReadonlySet<string>>
): CandidateSpanMenuEntry[] {
  const scored: Array<CandidateSpanMenuEntry & { readonly score: number }> = [];
  const seenSpanIds = new Set<string>();
  const processSlice = (
    rawSpans: unknown,
    base: Omit<CandidateSpanMenuEntry, "ref" | "spanId" | "text" | "speaker">,
    sliceSpeaker: string | undefined,
    bridgeFocus?: ReadonlySet<string>
  ): void => {
    if (!Array.isArray(rawSpans)) return;
    type ParsedSpan = { readonly idx: number; readonly spanId: string; readonly text: string; readonly trimmed: string; readonly kind: unknown; readonly overlap: number; readonly score: number };
    const hits: ParsedSpan[] = [], zeroNumericSiblings: ParsedSpan[] = [], zeroNonNumericSiblings: ParsedSpan[] = [];
    for (const [idx, rawSpan] of rawSpans.entries()) {
      const sp = asPublicRecord(rawSpan);
      if (typeof sp?.span_id !== "string" || typeof sp.text !== "string" || seenSpanIds.has(sp.span_id) || excludeSpanKeys?.has(sp.span_id)) continue;
      const trimmed = sp.text.trim();
      if (trimmed.length < MIN_SPAN_MENU_CHARS || trimmed.length > 420) continue;
      let primaryHits = 0, bridgeOnlyHits = 0;
      for (const tok of surfaceTokenSet(trimmed)) {
        if (focusTokens.has(tok)) primaryHits += 1;
        else if (bridgeFocus?.has(tok) === true) bridgeOnlyHits += 1;
      }
      const overlap = primaryHits + bridgeOnlyHits;
      const kindBonus = sp.kind === "sentence" || sp.kind === "clause" ? 2 : sp.kind === "line" ? 1 : 0;
      const parsed: ParsedSpan = { idx, spanId: sp.span_id, text: sp.text, trimmed, kind: sp.kind, overlap, score: primaryHits * 3 + bridgeOnlyHits * 2 + kindBonus };
      if (overlap > 0) hits.push(parsed);
      else if ((sp.kind === "sentence" || sp.kind === "clause" || sp.kind === "line") && trimmed.length <= 240) {
        if (/\d/u.test(trimmed)) zeroNumericSiblings.push(parsed);
        else zeroNonNumericSiblings.push(parsed);
      }
    }
    if (hits.length === 0) return;
    let maxSliceScore = 0;
    const emit = (item: ParsedSpan, score: number): void => {
      if (seenSpanIds.has(item.spanId)) return;
      seenSpanIds.add(item.spanId);
      const speaker = dialoguePrefixSpeaker(item.text) ?? sliceSpeaker;
      scored.push({ ...base, spanId: item.spanId, text: item.text, ...(speaker === undefined ? {} : { speaker }), ref: "", score });
    };
    for (const hit of hits) {
      if (hit.score > maxSliceScore) maxSliceScore = hit.score;
      emit(hit, hit.score);
    }
    const minHitDistance = (idx: number): number => hits.reduce((best, h) => Math.min(best, Math.abs(idx - h.idx)), Infinity);
    const adjacentNonNumeric = zeroNonNumericSiblings
      .filter((sib) => minHitDistance(sib.idx) <= 2)
      .sort((a, b) => minHitDistance(a.idx) - minHitDistance(b.idx) || a.idx - b.idx);
    const siblingScore = Math.max(1, maxSliceScore - 2);
    for (const sib of [...zeroNumericSiblings, ...adjacentNonNumeric].slice(0, MAX_SIBLINGS_PER_SLICE)) emit(sib, siblingScore);
  };

  for (const recall of passageRecalls) {
    const rec = asPublicRecord(recall);
    if (rec === undefined) continue;
    const bridgeFocus = extraFocusBySource?.get(recall);
    const deliveryId = typeof rec.delivery_id === "string" ? rec.delivery_id : undefined;
    const sharedDisclosure = asPublicRecord(rec.shared_qualifiers)?.source_disclosure;
    const dirSpeakers = extractDirectorySpeakers(rec);
    if (deliveryId !== undefined && Array.isArray(rec.items)) {
      for (const rawItem of rec.items) {
        const item = asPublicRecord(rawItem);
        const label = typeof item?.label === "string" && RECALL_LABEL_RE.test(item.label) ? item.label : undefined;
        if (label === undefined || !Array.isArray(item?.fragments)) continue;
        const itemRecordedAt = extractRecordedAt(item, undefined, sharedDisclosure);
        for (const rawFrag of item.fragments) {
          const frag = asPublicRecord(rawFrag);
          if (typeof frag?.start_byte !== "number" || typeof frag?.end_byte !== "number" || !Array.isArray(frag.issued_spans)) continue;
          const recordedAt = extractRecordedAt(frag, item, sharedDisclosure) ?? itemRecordedAt;
          const speaker = resolveSliceSpeaker(frag, item, dirSpeakers.get(label), typeof frag.text === "string" ? frag.text : "");
          processSlice(frag.issued_spans, { deliveryId, label, startByte: frag.start_byte, endByte: frag.end_byte, ...(recordedAt === undefined ? {} : { recordedAt }) }, speaker, bridgeFocus);
        }
      }
    }
    if (Array.isArray(rec.results)) {
      const idxEntries = Array.isArray(asPublicRecord(rec.index)?.entries) ? (asPublicRecord(rec.index)!.entries as unknown[]) : [];
      for (const [rowIdx, rawRow] of rec.results.entries()) {
        const row = asPublicRecord(rawRow), target = asPublicRecord(row?.target), span = asPublicRecord(target?.span);
        if (row?.payload_available === false || typeof span?.content_start !== "number" || typeof span?.content_end !== "number" || !Array.isArray(row?.issued_spans)) continue;
        const idxEntry = asPublicRecord(idxEntries[rowIdx]);
        const label = typeof row.label === "string" && RECALL_LABEL_RE.test(row.label) ? row.label
          : typeof idxEntry?.label === "string" && RECALL_LABEL_RE.test(idxEntry.label) ? idxEntry.label : `R${String(rowIdx + 1).padStart(2, "0")}`;
        const cleanTarget = deliveryId === undefined ? parseCleanSourceTarget(target) : undefined;
        if (deliveryId === undefined && cleanTarget === undefined) continue;
        const recordedAt = extractRecordedAt(row, undefined, sharedDisclosure);
        const speaker = resolveSliceSpeaker(row, undefined, dirSpeakers.get(label), typeof row.content_preview === "string" ? row.content_preview : "");
        const base = deliveryId !== undefined
          ? { deliveryId, label, startByte: span.content_start, endByte: span.content_end, ...(recordedAt === undefined ? {} : { recordedAt }) }
          : { sourceTarget: cleanTarget!, startByte: span.content_start, endByte: span.content_end, ...(recordedAt === undefined ? {} : { recordedAt }) };
        processSlice(row.issued_spans, base, speaker, bridgeFocus);
      }
    }
  }
  for (const ptr of pointerResponses) {
    const rec = asPublicRecord(ptr);
    if (rec === undefined) continue;
    const bridgeFocus = extraFocusBySource?.get(ptr);
    const collectPtrSlice = (rawTarget: unknown, holder: Record<string, unknown> | undefined, fallback?: Record<string, unknown>): void => {
      const target = parseCleanSourceTarget(rawTarget), span = asPublicRecord(holder?.span);
      if (target === undefined || typeof span?.content_start !== "number" || typeof span?.content_end !== "number" || !Array.isArray(holder?.issued_spans)) return;
      const recordedAt = extractRecordedAt(holder!, fallback);
      const speaker = resolveSliceSpeaker(holder!, fallback, undefined, typeof holder!.content === "string" ? holder!.content : "");
      processSlice(holder!.issued_spans, { sourceTarget: target, startByte: span.content_start, endByte: span.content_end, ...(recordedAt === undefined ? {} : { recordedAt }) }, speaker, bridgeFocus);
    };
    collectPtrSlice(rec.target, asPublicRecord(rec.content), rec);
    for (const rawAdj of Array.isArray(rec.adjacent_context) ? rec.adjacent_context : []) {
      const adj = asPublicRecord(rawAdj);
      collectPtrSlice(adj?.target, adj, rec);
    }
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, MAX_SPAN_MENU).map(({ score: _s, ...entry }, idx) => ({
    ...entry, ref: `C${String(idx + 1).padStart(2, "0")}`
  }));
}

/** Collects up to 24 unique unopened undelivered directory lines round-robin across recall pages (`D01..D24`). */
export function collectUnopenedDirectoryMenu(
  recalls: readonly unknown[], openedSlotKeys: ReadonlySet<string>
): readonly UnopenedDirectoryMenuEntry[] {
  type RawMenuEntry = Omit<UnopenedDirectoryMenuEntry, "ref"> & { readonly stmtKey?: string };
  const queues: RawMenuEntry[][] = [];
  for (const recall of recalls) {
    const rec = asPublicRecord(recall);
    const deliveryId = typeof rec?.delivery_id === "string" && rec.delivery_id.length > 0 ? rec.delivery_id : undefined;
    if (deliveryId === undefined) continue;
    const deliveredLabels = collectDeliveredLabelsForRecall(recall);
    const items: RawMenuEntry[] = [];
    for (const entry of collectDirectoryRows(recall)) {
      const label = typeof entry.label === "string" && RECALL_LABEL_RE.test(entry.label) ? entry.label : undefined;
      const line = typeof entry.line === "string" ? entry.line.trim() : "";
      if (label === undefined || line.length === 0 || deliveredLabels.has(label)) continue;
      const date = typeof entry.date === "string" && entry.date.trim().length > 0 ? entry.date.trim().slice(0, 10) : undefined;
      const rawIds = entry.statement_ids;
      const stmtKey = Array.isArray(rawIds) && rawIds.length > 0 && rawIds.every((s): s is string => typeof s === "string" && s.length > 0)
        ? [...rawIds].sort().join("\0") : undefined;
      items.push({ deliveryId, label, ...(date === undefined ? {} : { date }), line, ...(stmtKey === undefined ? {} : { stmtKey }) });
    }
    if (items.length > 0) queues.push(items);
  }
  const seenSlots = new Set<string>(), seenStmts = new Set<string>(), out: UnopenedDirectoryMenuEntry[] = [], cursors = queues.map(() => 0);
  while (out.length < MAX_DIRECTORY_MENU) {
    let progressed = false;
    for (let i = 0; i < queues.length && out.length < MAX_DIRECTORY_MENU; i += 1) {
      const q = queues[i]!;
      while (cursors[i]! < q.length) {
        const { stmtKey, ...item } = q[cursors[i]!]!; cursors[i] = cursors[i]! + 1;
        const slotKey = `${item.deliveryId}:${item.label}`;
        if (openedSlotKeys.has(slotKey) || seenSlots.has(slotKey) || (stmtKey !== undefined && seenStmts.has(stmtKey))) continue;
        seenSlots.add(slotKey); if (stmtKey !== undefined) seenStmts.add(stmtKey);
        out.push({ ref: `D${String(out.length + 1).padStart(2, "0")}`, ...item });
        progressed = true; break;
      }
    }
    if (!progressed) break;
  }
  return out;
}
