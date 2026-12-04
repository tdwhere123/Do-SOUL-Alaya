import { parsePinnedPublicSpanPin } from "@do-soul/alaya-core";
import {
  decodePageSourceDisclosure,
  MAX_BYTE_BUDGET_ADJACENT_TURNS,
  PublicIssuedSpanSchema,
  RecallLabelSchema,
  SourceEvidenceTargetSchema,
  SourceOpenTargetSchema,
  sourceDisclosure,
  type PublicIssuedSpan,
  type SourceDisclosure,
  type SourceOpenTarget
} from "@do-soul/alaya-protocol";
import { compatibleQaClocks } from "./qa-evidence-metadata.js";
import { physicalIntervals } from "./qa-open-state.js";
import { resolveQaSliceSource } from "./qa-passage-identity.js";

export interface QaEvidenceFragment {
  readonly startByte: number;
  readonly endByte: number;
  readonly text: string;
  readonly speaker?: string;
  readonly recordedRole?: string;
  readonly exposureSpanId?: string;
  readonly slicePin?: string;
  readonly issuedSpanIds: readonly string[];
  readonly issuedSpans?: readonly PublicIssuedSpan[];
}

export interface QaSourceDisclosureSummary {
  readonly materialKind?: string;
  readonly sourceBinding?: string;
  readonly sourceRepresentationKind?: string;
  readonly validity?: string;
  readonly temporalState?: string;
  readonly proofUse?: string;
}

export interface QaDeliveredCandidate {
  readonly objectId: string;
  readonly objectKind?: "memory_entry" | "synthesis_capsule" | "evidence_capsule" | "source_evidence";
  readonly content: string;
  readonly eventDate?: string;
  readonly recordedAt?: string;
  readonly sourceTime?: string;
  readonly sourceDisclosure?: QaSourceDisclosureSummary;
  readonly speaker?: string | null;
  readonly sessionId?: string | null;
  readonly sourceId?: string;
  readonly rootId?: string;
  readonly sourceVersion?: string;
  readonly contentDigest?: string;
  readonly sourceRank?: number;
  readonly turnIndex?: number;
  readonly deliveryId?: string;
  readonly label?: string;
  readonly sourceTarget?: SourceOpenTarget;
  readonly isTruncated?: boolean;
  readonly byteSpan?: readonly [start: number, end: number];
  readonly fragments?: readonly QaEvidenceFragment[];
  readonly pinned?: boolean;
  readonly continuity?: Readonly<{
    sessionAlias?: string;
    prevLabel?: string;
    nextLabel?: string;
    hasPrevTurn?: boolean | "unknown";
    hasNextTurn?: boolean | "unknown";
    turnOffset?: number;
    anchorDeliveryId?: string;
    anchorLabel?: string;
  }>;
}

interface DirectoryEntry extends Pick<QaDeliveredCandidate, "recordedAt" | "eventDate" | "sourceTime" | "sourceDisclosure"> {
  readonly label: string;
  readonly line: string;
  readonly speaker: string | undefined;
}

export function asPublicRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(asPublicRecord).filter((row) => row !== undefined) : [];
}

function firstText(...values: unknown[]): string | undefined {
  return values.find((value): value is string => typeof value === "string" && value.trim().length > 0);
}

function payload(text: unknown): string | undefined {
  return text === "[source payload omitted]" ? undefined : firstText(text);
}

function passageText(row: Record<string, unknown>, fragments: Record<string, unknown>[]): string {
  if (row.payload_available === false) return "";
  if (fragments.length > 0) return fragments.map((fragment) => payload(fragment.text) ?? "").join("\n");
  const main = payload(row.content) ?? payload(row.content_preview) ?? payload(row.text);
  const extras = Array.isArray(row.extra_fragments)
    ? row.extra_fragments.map((extra) => payload(asPublicRecord(extra)?.text ?? extra))
    : [];
  return [main ?? payload(row.excerpt) ?? payload(row.gist), ...extras].filter(Boolean).join("\n");
}

function knownSourceTime(sourceTime: unknown): string | undefined {
  const time = asPublicRecord(sourceTime);
  return time?.kind === "known" ? firstText(time.at) : undefined;
}

export function buildQaSourceRecallArgs(query: string, maxResults: number, isoClock?: string): Record<string, unknown> {
  return {
    query, scope_class: "project", enumeration_policy: "native_query", result_kind_view: "source_only",
    max_results: maxResults, response_view: "passage", protocol_version: 1, supports_source_evidence: true,
    include_issued_spans: true,
    ...(isoClock === undefined ? {} : { source_observed_at: isoClock })
  };
}

function byteSpan(start: unknown, end: unknown): QaDeliveredCandidate["byteSpan"] {
  return typeof start === "number" && Number.isSafeInteger(start) && start >= 0 &&
    typeof end === "number" && Number.isSafeInteger(end) && end > start ? [start, end] : undefined;
}

function objectKind(value: unknown): QaDeliveredCandidate["objectKind"] {
  return value === "memory_entry" || value === "synthesis_capsule" ||
    value === "evidence_capsule" || value === "source_evidence" ? value : undefined;
}

function readFragment(
  row: Record<string, unknown>, extent: QaDeliveredCandidate["byteSpan"], value: unknown
): QaEvidenceFragment | undefined {
  if (extent === undefined || typeof value !== "string" || value.length === 0 || value === "[source payload omitted]") return undefined;
  const [startByte, endByte] = extent;
  const bytes = Buffer.from(value, "utf8");
  const fragment = { startByte, endByte, text: value, speaker: firstText(row.speaker), recordedRole: firstText(row.recorded_role) };
  if (bytes.length !== endByte - startByte) return { ...fragment, issuedSpanIds: [] };

  const spans = records(row.issued_spans).flatMap((raw) => {
    const parsed = PublicIssuedSpanSchema.safeParse(raw);
    if (!parsed.success) return [];
    const span = parsed.data;
    const pin = parsePinnedPublicSpanPin(span.span_id);
    const whole = span.rel_start === 0 && span.rel_end === bytes.length;
    if (pin === undefined || span.rel_start >= span.rel_end || span.rel_end > bytes.length ||
        span.abs_start !== startByte + span.rel_start || span.abs_end !== startByte + span.rel_end ||
        !bytes.subarray(span.rel_start, span.rel_end).equals(Buffer.from(span.text, "utf8")) ||
        (span.kind === "exposure" && (!whole || span.text !== value))) return [];
    return [{ span, pin }];
  });
  const exposures = spans.filter(({ span }) => span.kind === "exposure");
  const exposure = exposures.length === 1 ? exposures[0] : undefined;
  const samePin = exposure === undefined ? undefined : spans.filter(({ pin }) => pin === exposure.pin);
  return {
    ...fragment, exposureSpanId: exposure?.span.span_id, slicePin: exposure?.pin,
    issuedSpanIds: [...new Set((samePin ?? spans).map(({ span }) => span.span_id))],
    issuedSpans: samePin?.map(({ span }) => span)
  };
}

function readFragments(
  row: Record<string, unknown>, parts: Record<string, unknown>[], span: Record<string, unknown> | undefined
): QaEvidenceFragment[] {
  if (row.payload_available === false) return [];
  if (Array.isArray(row.fragments)) {
    const fragments = parts.map((part) => readFragment(part, byteSpan(part.start_byte, part.end_byte), part.text));
    // Preserve the whole legacy text when a row cannot be represented as physical fragments.
    return fragments.length === row.fragments.length && fragments.every((part) => part !== undefined) ? fragments : [];
  }
  const fragment = readFragment(row, byteSpan(span?.content_start, span?.content_end), row.content);
  return fragment === undefined ? [] : [fragment];
}

function triStateBool(value: unknown): boolean | "unknown" | undefined {
  return value === true || value === false || value === "unknown" ? value : undefined;
}

function readContinuity(value: unknown): QaDeliveredCandidate["continuity"] {
  const row = asPublicRecord(value);
  if (row === undefined) return undefined;
  const sessionAlias = firstText(row.session_alias);
  const prev = RecallLabelSchema.safeParse(row.prev_label);
  const next = RecallLabelSchema.safeParse(row.next_label);
  const hasPrevTurn = triStateBool(row.has_prev_turn);
  const hasNextTurn = triStateBool(row.has_next_turn);
  if (sessionAlias === undefined && !prev.success && !next.success &&
      hasPrevTurn === undefined && hasNextTurn === undefined) return undefined;
  return { sessionAlias, prevLabel: prev.data, nextLabel: next.data, hasPrevTurn, hasNextTurn };
}

function readSourceTarget(raw: unknown): SourceOpenTarget | undefined {
  const open = SourceOpenTargetSchema.safeParse(raw);
  if (open.success) return open.data;
  // Full open_pointer returns a typed reference with workspace and span metadata.
  const full = SourceEvidenceTargetSchema.safeParse(raw);
  if (!full.success) return undefined;
  const { root_kind, root_id, source_version, content_digest, evidence_object_id } = full.data;
  return { root_kind, root_id, source_version, content_digest, evidence_object_id };
}

function readPassage(
  row: Record<string, unknown>, index: number, disclosure: Record<string, unknown> | undefined, deliveryId?: string,
  label?: string, directorySpeaker?: string
): QaDeliveredCandidate {
  const target = asPublicRecord(row.source_target ?? row.target);
  const span = asPublicRecord(row.span ?? target?.span);
  const parts = records(row.fragments);
  const fragments = readFragments(row, parts, span);
  const roles = new Set(parts.map((fragment) => firstText(fragment.recorded_role)).filter(Boolean));
  const content = fragments.length > 0 ? fragments.map((fragment) => fragment.text).join("\n") : passageText(row, parts);
  const speakers = parts.map((fragment) => firstText(fragment.speaker));
  const fragmentSpeaker = speakers.every((name) => name === speakers[0]) ? speakers[0] : undefined;
  const legacySpeaker = speakers.some((name) => name !== undefined) ? undefined
    : firstText(directorySpeaker, row.recorded_role, roles.size === 1 ? [...roles][0] : undefined);
  const speaker = firstText(row.speaker, fragmentSpeaker, legacySpeaker);
  const sourceId = firstText(row.source_id, target?.source_id);
  const continuity = readContinuity(row.continuity);
  const alias = continuity?.sessionAlias;
  const sessionId = firstText(row.session_id, sourceId) ??
    (alias === undefined || deliveryId === undefined ? undefined : `${deliveryId}:${alias}`);
  const rootId = firstText(row.root_id, target?.root_id);
  const single = fragments.length === 1 ? fragments[0] : undefined;
  const extent = single === undefined
    ? Array.isArray(row.fragments) ? undefined : byteSpan(span?.content_start, span?.content_end)
    : byteSpan(single.startByte, single.endByte);
  const kind = objectKind(row.object_kind ?? row.kind) ?? (row.kind === "source_passage" ? "source_evidence"
    : objectKind(target?.kind) ?? (rootId === undefined ? "memory_entry" : "source_evidence"));
  return {
    objectId: firstText(row.object_id, target?.object_id, rootId) ?? `${deliveryId ?? "passage"}:${label ?? index + 1}`,
    objectKind: kind, content, sourceRank: typeof row.rank === "number" ? row.rank : index + 1,
    sourceTime: knownSourceTime(row.source_time ?? disclosure?.source_time),
    recordedAt: firstText(row.recorded_at), eventDate: firstText(row.event_date), sourceDisclosure: summarizeDisclosure(disclosure),
    speaker, rootId, sourceId, sessionId,
    deliveryId, label, sourceTarget: readSourceTarget(target), byteSpan: extent, continuity,
    sourceVersion: firstText(target?.source_version), contentDigest: firstText(target?.content_digest),
    fragments: fragments.length > 0 ? fragments : undefined,
    pinned: fragments.length > 0 && fragments.every((fragment) => fragment.exposureSpanId !== undefined),
    turnIndex: typeof row.turn_index === "number" ? row.turn_index : undefined,
    isTruncated: row.content_complete === false || span?.content_complete === false ||
      asPublicRecord(row.coverage)?.more_after === true || asPublicRecord(row.coverage)?.more_before === true
  };
}

function summarizeDisclosure(disclosure: Record<string, unknown> | undefined): QaSourceDisclosureSummary | undefined {
  if (disclosure === undefined) return undefined;
  return {
    materialKind: firstText(disclosure.material_kind),
    sourceBinding: firstText(disclosure.source_binding),
    sourceRepresentationKind: firstText(asPublicRecord(disclosure.source_representation)?.kind),
    validity: firstText(asPublicRecord(disclosure.validity)?.kind),
    temporalState: firstText(disclosure.temporal_state),
    proofUse: firstText(asPublicRecord(disclosure.proof_use)?.kind)
  };
}

// Full rows use a page-local tuple/delta. Passage rows carry named qualifiers.
function pageDisclosures(slots: readonly unknown[]) {
  let anchor: SourceDisclosure | undefined;
  return slots.map((slot) => {
    const named = asPublicRecord(slot);
    if (!Array.isArray(slot) && named?.v === undefined) return named;
    try {
      const decoded = decodePageSourceDisclosure(slot as Parameters<typeof decodePageSourceDisclosure>[0], anchor);
      if (Array.isArray(slot)) anchor ??= decoded;
      return { ...sourceDisclosure(decoded) };
    } catch {
      return undefined;
    }
  });
}

export function normalizeArchivedQaPassages<T extends QaDeliveredCandidate>(rows: readonly (T & {
  readonly source_time?: unknown; readonly source_disclosure?: unknown; readonly recorded_at?: string | null;
})[]): T[] {
  const disclosures = pageDisclosures(rows.map((row) => row.source_disclosure));
  return rows.map((row, index) => {
    const time = row.source_time ?? disclosures[index]?.source_time;
    // Legacy archives could supply a fallback recorded_at even when the source explicitly reported unknown time.
    const archivedRecordedAt = asPublicRecord(time)?.kind === "unknown" ? undefined : firstText(row.recorded_at);
    return {
      ...row, recordedAt: row.recordedAt ?? archivedRecordedAt, sourceTime: row.sourceTime ?? knownSourceTime(time),
      sourceDisclosure: row.sourceDisclosure ?? summarizeDisclosure(disclosures[index])
    };
  });
}

export function collectPublicQaEvidence(response: unknown) {
  const page = asPublicRecord(response) ?? {};
  const deliveryId = firstText(page.delivery_id);
  const index = records(asPublicRecord(page.index)?.entries);
  const directoryByLabel = new Map<string, DirectoryEntry>();
  const attribution = asPublicRecord(page.directory_attribution_by_label);
  for (const entry of [...records(page.member_index), ...records(page.directory)]) {
    const label = firstText(entry.label);
    const line = firstText(entry.line);
    if (label === undefined || line === undefined) continue;
    const role = asPublicRecord(entry.attribution ?? attribution?.[label])?.recorded_role;
    const disclosure = asPublicRecord(entry.source_disclosure);
    directoryByLabel.set(label, {
      label, line, speaker: firstText(entry.speaker, role),
      recordedAt: firstText(entry.recorded_at), eventDate: firstText(entry.event_date),
      // The member index's date is the source record's event_time at day precision.
      sourceTime: knownSourceTime(entry.source_time ?? disclosure?.source_time) ?? firstText(entry.date),
      sourceDisclosure: summarizeDisclosure(disclosure)
    });
  }
  const rows = [page.items, page.passage, page.results].map(records).find((entries) => entries.length > 0) ?? [];
  const shared = asPublicRecord(asPublicRecord(page.shared_qualifiers)?.source_disclosure);
  const disclosures = pageDisclosures(rows.map((row) => row.source_disclosure));
  const parsed = rows.map((row, rank) => {
    const target = asPublicRecord(row.source_target ?? row.target);
    const governed = [row.kind, row.object_kind, target?.kind].some((kind) =>
      kind === "memory_entry" || kind === "evidence_capsule" || kind === "synthesis_capsule" || kind === "governed_object");
    const disclosure = governed || shared === undefined ? disclosures[rank] : { ...shared, ...disclosures[rank] };
    const label = firstText(row.label, index[rank]?.label);
    const passage = readPassage(row, rank, disclosure, firstText(row.delivery_id, deliveryId), label,
      label === undefined ? undefined : directoryByLabel.get(label)?.speaker);
    return { passage, governed };
  });
  // The legacy runner uses ranked pointers for governed-object accounting.
  const rankedPointers = parsed.map(({ passage }) => passage);
  const passages = parsed.flatMap(({ passage, governed }) => !governed && passage.content.trim().length > 0 ? [passage] : []);
  const readLabels = new Set(passages.map((passage) => passage.label));
  const directory = [...directoryByLabel.values()].filter((entry) => !readLabels.has(entry.label));
  return { deliveryId, passages, directory, rankedPointers };
}

export function collectOpenedQaPassages(response: unknown, deliveryId?: string, label?: string) {
  const result = asPublicRecord(response) ?? {};
  const item = asPublicRecord(result.item);
  const content = asPublicRecord(result.content);
  const focal = item ?? (content === undefined ? undefined : { ...result, ...content });
  const neighbors = item === undefined ? records(result.adjacent_context) : records(result.adjacent);
  const rows = focal === undefined ? neighbors : [focal, ...neighbors];
  const disclosures = pageDisclosures(rows.map((row) => (asPublicRecord(row.passage) ?? row).source_disclosure));
  const withAnchor = (passage: QaDeliveredCandidate, turnOffset: number): QaDeliveredCandidate =>
    deliveryId === undefined || label === undefined ? passage : {
      ...passage, continuity: { ...passage.continuity, turnOffset, anchorDeliveryId: deliveryId, anchorLabel: label }
    };
  const passage = focal === undefined ? undefined : withAnchor(readPassage(focal, 0, disclosures[0], deliveryId, label), 0);
  const adjacent = neighbors.flatMap((row, index) => {
    if (typeof row.step !== "number" || !Number.isInteger(row.step) || row.step < 1 || row.step > MAX_BYTE_BUDGET_ADJACENT_TURNS ||
        (row.relation !== "prev_round_in_session" && row.relation !== "next_round_in_session")) return [];
    const offset = row.relation === "prev_round_in_session" ? -row.step : row.step;
    const opened = readPassage(asPublicRecord(row.passage) ?? row, index, disclosures[index + Number(focal !== undefined)],
      firstText(row.delivery_id), firstText(row.label));
    return opened.content.trim().length > 0 ? [{ offset, passage: withAnchor(opened, offset) }] : [];
  }).sort((a, b) => a.offset - b.offset);
  return { passage: passage?.content.trim() ? passage : undefined, adjacent };
}

function normalized(text: string): string {
  return text.normalize("NFC").replace(/\s+/gu, " ").trim();
}

function describeDelivery<T extends QaDeliveredCandidate>(passage: T) {
  const pins = new Set(passage.fragments?.flatMap(({ slicePin }) => slicePin === undefined ? [] : [slicePin]));
  return { passage, text: normalized(qaPassageText(passage)), pins, intervals: physicalIntervals(passage) };
}

export function qaPassageText(passage: QaDeliveredCandidate): string {
  return passage.fragments?.length ? passage.fragments.map(({ text }) => text).join("\n") : passage.content;
}

type Delivery = ReturnType<typeof describeDelivery>;

function coversDelivery(a: Delivery, b: Delivery, resolve: ReturnType<typeof resolveQaSliceSource>): boolean {
  const left = a.passage;
  const right = b.passage;
  const roleOnly = left.speaker != null && /^(?:user|assistant|system|developer|tool)$/iu.test(left.speaker) &&
    (left.fragments?.length ?? 0) > 0 && left.fragments?.every((fragment) =>
    fragment.speaker === undefined && fragment.recordedRole === left.speaker) === true;
  if ((left.rootId !== undefined && right.rootId !== undefined && left.rootId !== right.rootId) ||
      (left.sourceVersion !== undefined && right.sourceVersion !== undefined && left.sourceVersion !== right.sourceVersion) ||
      (left.contentDigest !== undefined && right.contentDigest !== undefined && left.contentDigest !== right.contentDigest) ||
      (left.pinned === true && right.pinned !== true) ||
      (left.speaker != null && left.speaker !== right.speaker && !roleOnly) ||
      (["recordedAt", "eventDate", "sourceTime"] as const).some((clock) => left[clock] !== undefined && left[clock] !== right[clock])) return false;

  const sameSource = left.rootId !== undefined && left.rootId === right.rootId &&
    left.sourceVersion !== undefined && left.sourceVersion === right.sourceVersion &&
    left.contentDigest !== undefined && left.contentDigest === right.contentDigest;
  const sameAddress = left.deliveryId !== undefined && left.label !== undefined &&
    left.deliveryId === right.deliveryId && left.label === right.label;
  if (a.intervals.length > 0 && b.intervals.length > 0) {
    return a.intervals.every((range, i) => b.intervals.some((cover, j) => {
      const [start, end] = range, [from, to] = cover;
      if (from > start || to < end) return false;
      const narrow = left.fragments?.[i], wide = right.fragments?.[j];
      if (narrow?.speaker !== undefined && narrow.speaker !== (wide?.speaker ?? right.speaker)) return false;
      if (narrow?.recordedRole !== undefined && narrow.recordedRole !== (wide?.recordedRole ?? right.speaker)) return false;
      const pin = resolve(left, range, narrow?.slicePin);
      const samePin = narrow?.slicePin !== undefined && narrow.slicePin === wide?.slicePin;
      const resolvedSource = pin !== undefined && pin === resolve(right, cover, wide?.slicePin);
      if (!sameSource && !sameAddress && !samePin && !resolvedSource) return false;
      return Buffer.from(wide?.text ?? right.content, "utf8").subarray(start - from, end - from)
        .equals(Buffer.from(narrow?.text ?? left.content, "utf8"));
    }));
  }
  return left.sourceVersion === undefined && right.sourceVersion === undefined && a.pins.size === 0 && b.pins.size === 0 &&
    !(left.rootId !== undefined && a.intervals.length > 0) &&
    !(right.rootId !== undefined && b.intervals.length > 0) &&
    left.objectId === right.objectId && left.speaker === right.speaker && a.text === b.text &&
    compatibleQaClocks(left, right, sameAddress);
}

function prefersDelivery(candidate: QaDeliveredCandidate, prior: QaDeliveredCandidate): boolean {
  if (Boolean(candidate.pinned) !== Boolean(prior.pinned)) return candidate.pinned === true;
  if (Boolean(candidate.isTruncated) !== Boolean(prior.isTruncated)) return candidate.isTruncated !== true;
  const anchored = ({ continuity }: QaDeliveredCandidate) => continuity?.anchorDeliveryId !== undefined &&
    continuity.anchorLabel !== undefined && continuity.turnOffset !== undefined;
  if (anchored(candidate) !== anchored(prior)) return anchored(candidate);
  const metadata = (passage: QaDeliveredCandidate) => [
    passage.rootId, passage.sourceVersion, passage.contentDigest, passage.recordedAt, passage.eventDate,
    passage.sourceTime, passage.sourceDisclosure, passage.speaker,
    passage.sessionId, passage.turnIndex, passage.deliveryId, passage.label,
    passage.continuity?.prevLabel, passage.continuity?.nextLabel, passage.fragments
  ].filter((value) => value != null).length;
  return metadata(candidate) > metadata(prior);
}

export function deduplicateQaPassages<T extends QaDeliveredCandidate>(passages: readonly T[], workspaceId?: string): T[] {
  const unique: ReturnType<typeof describeDelivery<T>>[] = [];
  const resolve = resolveQaSliceSource(workspaceId, passages);
  for (const passage of passages) {
    const delivery = describeDelivery(passage);
    if (delivery.text.length === 0) continue;
    const redundant: number[] = [];
    let covered = false;
    for (const [index, other] of unique.entries()) {
      const below = coversDelivery(delivery, other, resolve);
      const above = coversDelivery(other, delivery, resolve);
      if (below && (!above || !prefersDelivery(passage, other.passage))) {
        covered = true;
        break;
      }
      if (above) redundant.push(index);
    }
    if (covered) continue;
    const position = redundant[0] ?? unique.length;
    for (const index of redundant.reverse()) unique.splice(index, 1);
    unique.splice(position, 0, delivery);
  }
  return unique.map(({ passage }) => passage);
}

export function novelQaPassages(
  known: readonly QaDeliveredCandidate[], candidates: readonly QaDeliveredCandidate[], workspaceId?: string
): QaDeliveredCandidate[] {
  const prior = known.map(describeDelivery);
  const resolve = resolveQaSliceSource(workspaceId, [...known, ...candidates]);
  return deduplicateQaPassages(candidates, workspaceId).filter((passage) => {
    const delivery = describeDelivery(passage);
    return !prior.some((other) => coversDelivery(delivery, other, resolve) &&
      (passage.pinned !== true || other.passage.pinned === true));
  });
}

export function limitQaWitnessPool(
  pool: readonly QaDeliveredCandidate[], initial: readonly QaDeliveredCandidate[], limit: number
): readonly QaDeliveredCandidate[] {
  if (pool.length <= limit) return pool;
  const deliveries = pool.map(describeDelivery);
  const resolve = resolveQaSliceSource(undefined, [...pool, ...initial]);
  // Reserve a slot for each initial witness's surviving representative before filling from acquisitions.
  const required = new Set(initial.map((passage) => {
    const delivery = describeDelivery(passage);
    return deliveries.findIndex((candidate) => coversDelivery(delivery, candidate, resolve));
  }).filter((index) => index >= 0));
  let remaining = limit - required.size;
  return pool.filter((_, index) => required.has(index) || remaining-- > 0).slice(0, limit);
}
