import { computeExposureSlicePin, mergeVersionedPhysicalIntervals, parsePinnedPublicSpanPin, versionedPinKey } from "@do-soul/alaya-core";
import { PublicIssuedSpanSchema, ftsSurfaceTokens, type PhysicalByteInterval, type PublicIssuedSpan, type SourceOpenTarget } from "@do-soul/alaya-protocol";
import { parseCleanSourceTarget } from "./qa-receipt-feedback.js";
import { asPublicRecord, collectDeliveredLabelsForRecall, collectDirectoryRows, collectResponseRows, extractRowFragments, sourceTargetOf } from "./qa-public-recall.js";

const RECALL_LABEL_RE = /^R\d{2,4}$/u;
const DIALOGUE_SPEAKER_RE = /^User:\s*([^:\r\n]{1,32}):\s/u;
const TURN_ROLE_RE = /^(User|Assistant):\s/u;
const MAX_SPAN_MENU = 40;
const MAX_DIRECTORY_MENU = 24;
const MAX_SIBLINGS_PER_SLICE = 2;
const MIN_SPAN_MENU_CHARS = 6;
const MAX_SPAN_MENU_CHARS = 420;
const MAX_ADJACENT_SPAN_SLOTS = 2;
const MAX_SHORT_ADJACENT_TURN_CHARS = 160;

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
  readonly adjacentContext?: Readonly<{ relation: "prev_round_in_session" | "next_round_in_session"; anchorText: string }>;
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
  return Array.isArray(value) && value.length >= 6 ? sourceTimeAt(value[5]) : sourceTimeAt(asPublicRecord(value)?.source_time);
}

function extractRecordedAt(primary: Record<string, unknown>, fallback?: Record<string, unknown>, sharedDisclosure?: unknown): string | undefined {
  return sourceTimeAt(primary.source_time) ?? disclosureSourceTimeAt(primary.source_disclosure) ??
    sourceTimeAt(fallback?.source_time) ?? disclosureSourceTimeAt(fallback?.source_disclosure) ??
    disclosureSourceTimeAt(sharedDisclosure) ?? nonEmptyStr(primary.recorded_at) ?? nonEmptyStr(fallback?.recorded_at);
}
function dialoguePrefixSpeaker(text: string): string | undefined {
  const named = DIALOGUE_SPEAKER_RE.exec(text)?.[1]?.trim();
  return named !== undefined && named.length > 0 ? named : TURN_ROLE_RE.exec(text)?.[1];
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

type OpenedSourceSlice = Readonly<{ target: SourceOpenTarget; workspaceId: string; startByte: number; endByte: number; content: string; issuedSpans: readonly unknown[] }>;

function openedSourceSlice(rawTarget: unknown, holder: Record<string, unknown> | undefined): OpenedSourceSlice | undefined {
  const source = asPublicRecord(rawTarget), target = parseCleanSourceTarget(source), span = asPublicRecord(holder?.span);
  if (source?.kind !== "source_evidence" || typeof source.workspace_id !== "string" || target === undefined ||
      typeof span?.content_start !== "number" || typeof span.content_end !== "number" ||
      typeof holder?.content !== "string" || !Array.isArray(holder.issued_spans)) return undefined;
  if (span.content_end <= span.content_start || Buffer.byteLength(holder.content) !== span.content_end - span.content_start) return undefined;
  return { target, workspaceId: source.workspace_id, startByte: span.content_start, endByte: span.content_end, content: holder.content, issuedSpans: holder.issued_spans };
}

function findIssuedSpan(slice: OpenedSourceSlice, matches: (span: PublicIssuedSpan) => boolean): PublicIssuedSpan | undefined {
  const pin = computeExposureSlicePin({ ...slice.target, workspace_id: slice.workspaceId, start_byte: slice.startByte, end_byte: slice.endByte });
  for (const raw of slice.issuedSpans) {
    const parsed = PublicIssuedSpanSchema.safeParse(raw);
    if (parsed.success && parsePinnedPublicSpanPin(parsed.data.span_id) === pin && matches(parsed.data)) return parsed.data;
  }
  return undefined;
}

function recallMatchRanges(recalls: readonly unknown[], action: Record<string, unknown>): readonly Record<string, unknown>[] {
  if (typeof action.delivery_id !== "string" || typeof action.label !== "string") return [];
  for (const recall of recalls) {
    const page = asPublicRecord(recall);
    if (page?.delivery_id !== action.delivery_id || !Array.isArray(page.items)) continue;
    const item = page.items.map(asPublicRecord).find((row) => row?.label === action.label);
    if (item !== undefined) return [item.support, item.match].map(asPublicRecord).filter((range) => range !== undefined);
  }
  return [];
}

function overlapsFocus(text: string, focus: ReadonlySet<string>, extra?: ReadonlySet<string>): boolean {
  for (const token of surfaceTokenSet(text)) if (focus.has(token) || extra?.has(token) === true) return true;
  return false;
}

function supportedPointerAnchor(
  slice: OpenedSourceSlice, action: Record<string, unknown>, recalls: readonly unknown[],
  focus: ReadonlySet<string>, extraFocus?: ReadonlySet<string>
): PublicIssuedSpan | undefined {
  if (typeof action.adjacent_turns !== "number" || action.adjacent_turns < 1) return undefined;
  const requested = parseCleanSourceTarget(action.source_target);
  if (requested !== undefined && versionedPinKey(requested) !== versionedPinKey(slice.target)) return undefined;
  if (requested === undefined && (typeof action.delivery_id !== "string" || typeof action.label !== "string")) return undefined;
  const ranges = recallMatchRanges(recalls, action);
  return findIssuedSpan(slice, (span) => {
    if (span.text.trim().length > MAX_SPAN_MENU_CHARS) return false;
    return ranges.some((range) => typeof range.start_byte === "number" && typeof range.end_byte === "number" &&
      range.start_byte < range.end_byte && span.abs_start < range.end_byte && range.start_byte < span.abs_end) ||
      overlapsFocus(span.text, focus, extraFocus);
  });
}

function shortAdjacentCandidate(
  adj: Record<string, unknown> | undefined, workspaceId: string, anchor: PublicIssuedSpan
): Omit<CandidateSpanMenuEntry, "ref"> | undefined {
  const relation = adj?.relation;
  if (adj?.step !== 1 || (relation !== "prev_round_in_session" && relation !== "next_round_in_session")) return undefined;
  const slice = openedSourceSlice(adj.target, adj);
  if (slice === undefined || slice.workspaceId !== workspaceId ||
      asPublicRecord(adj.span)?.content_complete !== true || slice.startByte !== 0) return undefined;
  if (slice.content.trim().length > MAX_SHORT_ADJACENT_TURN_CHARS) return undefined;
  const span = findIssuedSpan(slice, (issued) => issued.kind === "exposure" &&
    issued.abs_start === slice.startByte && issued.abs_end === slice.endByte && issued.text === slice.content &&
    /[\p{L}\p{N}]/u.test(issued.text));
  if (span === undefined) return undefined;
  const recordedAt = extractRecordedAt(adj);
  const speaker = resolveSliceSpeaker(adj, undefined, undefined, span.text);
  return {
    spanId: span.span_id, text: span.text, sourceTarget: slice.target, startByte: slice.startByte, endByte: slice.endByte,
    ...(recordedAt === undefined ? {} : { recordedAt }), ...(speaker === undefined ? {} : { speaker }),
    adjacentContext: { relation, anchorText: anchor.text.trim().slice(0, MAX_SHORT_ADJACENT_TURN_CHARS) }
  };
}

function selectDiverseScoredSpans<T extends CandidateSpanMenuEntry & { readonly score: number }>(
  scored: readonly T[], reserved: number
): Array<Omit<T, "score">> {
  const budget = Math.max(0, MAX_SPAN_MENU - reserved);
  const ranked = [...scored].sort((a, b) => b.score - a.score);
  const groups: T[][] = [], seenRoot = new Map<string, number>(), picked = new Set<string>(), selected: T[] = [];
  for (const entry of ranked) {
    const key = entry.sourceTarget?.root_id ?? (entry.deliveryId !== undefined && entry.label !== undefined ? `${entry.deliveryId}:${entry.label}` : entry.spanId);
    const idx = seenRoot.get(key);
    if (idx === undefined) { seenRoot.set(key, groups.length); groups.push([entry]); } else groups[idx]!.push(entry);
  }
  for (const nth of [0, 1]) for (const group of groups) {
    const item = group[nth];
    if (item !== undefined && selected.length < budget && !picked.has(item.spanId)) { picked.add(item.spanId); selected.push(item); }
  }
  for (const entry of ranked) {
    if (selected.length >= budget) break;
    if (!picked.has(entry.spanId)) { picked.add(entry.spanId); selected.push(entry); }
  }
  return selected.map(({ score: _score, ...entry }) => entry);
}

export function collectCandidateSpanMenu(
  passageRecalls: readonly unknown[], pointerResponses: readonly unknown[], focusTokens: ReadonlySet<string>,
  excludeSpanKeys?: ReadonlySet<string>, extraFocusBySource?: ReadonlyMap<unknown, ReadonlySet<string>>,
  adjacentPointerActions?: ReadonlyMap<unknown, Record<string, unknown>>
): CandidateSpanMenuEntry[] {
  const scored: Array<CandidateSpanMenuEntry & { readonly score: number }> = [];
  const seenSpanIds = new Set<string>();
  const adjacentCandidates = new Map<string, Omit<CandidateSpanMenuEntry, "ref">>();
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
      if (trimmed.length < MIN_SPAN_MENU_CHARS || trimmed.length > MAX_SPAN_MENU_CHARS) continue;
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
    const mainContent = asPublicRecord(rec.content);
    collectPtrSlice(rec.target, mainContent, rec);
    const action = adjacentPointerActions?.get(ptr);
    const primary = action === undefined || adjacentCandidates.size >= MAX_ADJACENT_SPAN_SLOTS ? undefined : openedSourceSlice(rec.target, mainContent);
    const anchor = primary !== undefined && action !== undefined
      ? supportedPointerAnchor(primary, action, passageRecalls, focusTokens, bridgeFocus) : undefined;
    for (const rawAdj of Array.isArray(rec.adjacent_context) ? rec.adjacent_context : []) {
      const adj = asPublicRecord(rawAdj);
      collectPtrSlice(adj?.target, adj, rec);
      if (primary === undefined || anchor === undefined || adjacentCandidates.size >= MAX_ADJACENT_SPAN_SLOTS) continue;
      const candidate = shortAdjacentCandidate(adj, primary.workspaceId, anchor);
      if (candidate !== undefined && !excludeSpanKeys?.has(candidate.spanId)) adjacentCandidates.set(candidate.spanId, candidate);
    }
  }
  const selected = selectDiverseScoredSpans(
    scored.filter((entry) => !adjacentCandidates.has(entry.spanId)), adjacentCandidates.size
  );
  return [...selected, ...adjacentCandidates.values()].map((entry, idx) => ({
    ...entry, ref: `C${String(idx + 1).padStart(2, "0")}`
  }));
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
