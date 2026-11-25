import {
  HostSpanCatalogSchema,
  MentionCandidateInputSchema,
  SourceExposureDescriptorSchema,
  type AdmittedMention,
  type HostSpanCatalog,
  type IssuedSpanEntry,
  type IssuedSpanKind,
  type MentionAdmissionResult,
  type MentionCandidateInput,
  type SourceExposureDescriptor,
  type SourceSemanticResourceLedger
} from "@do-soul/alaya-protocol";
import { assertSpanInContent, isUtf8Boundary } from "../../memory/evidence-create/source-span-views.js";
import { CoreError } from "../../shared/errors.js";

const ROLE_HEADER_ONLY_RE = /^(?:user|assistant|system):?$/iu;

const ENGLISH_NUMBER_WORDS = new Set([
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
  "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety", "hundred", "thousand"
]);

const TEMPORAL_PHRASE_RE = /\b(?:yesterday|today|tomorrow|last\s+(?:week|month|year|weekend)|this\s+(?:week|month|year)|next\s+(?:week|month|year)|(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|several|a\s+few)\s+(?:days?|weeks?|months?|years?)\s+ago|(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2}(?:st|nd|rd|th)?)\b/gu;
const PROPER_OR_SPEAKER_RE = /\b[A-Z][A-Za-z0-9'’-]+(?:\s+[A-Z][A-Za-z0-9'’-]+)*\b/gu;
const SINGLE_PROPER_TOKEN_RE = /\b[A-Z][A-Za-z0-9'’-]+\b/gu;
const FIRST_PERSON_HOLDER_RE = /\b(?:I|I've|I'm|I'd|my|mine|we|we've|our|ours)\b/giu;
const UNIT_ENTITY_RE = /\b(?:\w+\s+)*\d+-[A-Za-z]+(?:\s+[A-Za-z]+){1,3}\b/gu;
const NUMERAL_TOKEN_RE = /\b\d+\b/gu;

const KIND_PRIORITY: Record<IssuedSpanKind, number> = {
  exposure: 0,
  line: 1,
  sentence: 2,
  clause: 3
};

export type SpanCatalogOptions = Readonly<{
  requested_subspans?: readonly Readonly<{ rel_start: number; rel_end: number; kind?: IssuedSpanKind }>[];
}>;

/** Deterministically issues host-grounded UTF-8 span IDs inside an authorized versioned exposure. */
export function issueHostSpanCatalog(
  exposureInput: SourceExposureDescriptor,
  options?: SpanCatalogOptions,
  meter?: SourceSemanticResourceLedger
): HostSpanCatalog {
  const exposure = SourceExposureDescriptorSchema.parse(exposureInput);
  meter?.retain(exposure, "host span catalog exposure");
  const bytes = Buffer.from(exposure.text, "utf8");
  const byRange = new Map<string, IssuedSpanEntry>();

  const addCodeUnitRange = (startUnit: number, endUnit: number, kind: IssuedSpanKind): void => {
    const trimmed = trimCodeUnitRange(exposure.text, startUnit, endUnit);
    if (trimmed === null) return;
    const relStart = Buffer.byteLength(exposure.text.slice(0, trimmed.start), "utf8");
    const relEnd = Buffer.byteLength(exposure.text.slice(0, trimmed.end), "utf8");
    addByteRange(relStart, relEnd, kind);
  };

  const addByteRange = (relStart: number, relEnd: number, kind: IssuedSpanKind): void => {
    if (relEnd <= relStart || relStart < 0 || relEnd > bytes.length) return;
    if (!isUtf8Boundary(bytes, relStart) || !isUtf8Boundary(bytes, relEnd)) {
      throw new CoreError("VALIDATION", `sub-span [${relStart}, ${relEnd}) does not align to UTF-8 boundaries`);
    }
    const key = `${relStart}:${relEnd}`;
    const existing = byRange.get(key);
    if (existing !== undefined && KIND_PRIORITY[existing.kind] <= KIND_PRIORITY[kind]) return;
    const absStart = exposure.start_byte + relStart;
    const absEnd = exposure.start_byte + relEnd;
    byRange.set(key, {
      span_id: "S0",
      root_id: exposure.root_id,
      source_version: exposure.source_version,
      content_digest: exposure.content_digest,
      rel_start: relStart,
      rel_end: relEnd,
      abs_start: absStart,
      abs_end: absEnd,
      kind,
      text: bytes.subarray(relStart, relEnd).toString("utf8")
    });
  };

  if (bytes.length > 0) {
    addByteRange(0, bytes.length, "exposure");
    emitStructuralSpans(exposure.text, addCodeUnitRange);
  }
  for (const custom of options?.requested_subspans ?? []) {
    const checked = assertSpanInContent(exposure.text, {
      start_offset: custom.rel_start,
      end_offset: custom.rel_end,
      purpose: "proposed_subspan"
    });
    addByteRange(checked.start_offset, checked.end_offset, custom.kind ?? "clause");
  }

  const spans = [...byRange.values()]
    .sort((left, right) => left.rel_start - right.rel_start || left.rel_end - right.rel_end)
    .map((span, index) => ({ ...span, span_id: `S${index + 1}` }));
  meter?.retain(spans, "host span catalog entries");
  return HostSpanCatalogSchema.parse({ exposure, spans });
}

/** Finds an issued span in a host catalog matching exact text (or throws if absent). */
export function requireHostSpan(catalog: HostSpanCatalog, exactText: string): IssuedSpanEntry {
  const match = catalog.spans.find((span) => span.text === exactText);
  if (match === undefined) {
    throw new CoreError("NOT_FOUND", `host span not issued for exact text: ${JSON.stringify(exactText)}`);
  }
  return match;
}

/** Verifies that every span in a supplied HostSpanCatalog binds verbatim to its exposure's bytes and version/digest pins. */
export function verifyCatalogBoundToExposure(catalogInput: HostSpanCatalog): HostSpanCatalog {
  const parsed = HostSpanCatalogSchema.safeParse(catalogInput);
  if (!parsed.success) {
    throw new CoreError("VALIDATION", `invalid host span catalog: ${parsed.error.message}`);
  }
  const catalog = parsed.data;
  const { exposure } = catalog;
  const exposureBytes = Buffer.from(exposure.text, "utf8");
  const seenSpanIds = new Set<string>();
  for (const span of catalog.spans) {
    if (seenSpanIds.has(span.span_id)) {
      throw new CoreError("VALIDATION", `duplicate catalog span_id ${span.span_id}`);
    }
    seenSpanIds.add(span.span_id);
    if (
      span.root_id !== exposure.root_id ||
      span.source_version !== exposure.source_version ||
      span.content_digest !== exposure.content_digest
    ) {
      throw new CoreError("VALIDATION", `catalog span ${span.span_id} pin mismatch against exposure`);
    }
    if (
      span.rel_start < 0 ||
      span.rel_end <= span.rel_start ||
      span.rel_end > exposureBytes.length ||
      span.abs_start !== exposure.start_byte + span.rel_start ||
      span.abs_end !== exposure.start_byte + span.rel_end
    ) {
      throw new CoreError("VALIDATION", `catalog span ${span.span_id} offsets outside exposure bounds`);
    }
    if (!isUtf8Boundary(exposureBytes, span.rel_start) || !isUtf8Boundary(exposureBytes, span.rel_end)) {
      throw new CoreError("VALIDATION", `catalog span ${span.span_id} does not align to UTF-8 boundaries`);
    }
    const expectedText = exposureBytes.subarray(span.rel_start, span.rel_end).toString("utf8");
    if (span.text !== expectedText) {
      throw new CoreError("VALIDATION", `catalog span ${span.span_id} text does not match exposure bytes`);
    }
  }
  return catalog;
}

/** Admits a candidate mention only when catalog spans, version/digest, verbatim bytes, and non-numeral referent hold. */
export function admitGroundedMention(
  catalogInput: HostSpanCatalog,
  candidateInput: MentionCandidateInput,
  meter?: SourceSemanticResourceLedger
): MentionAdmissionResult {
  const catalog = verifyCatalogBoundToExposure(catalogInput);
  const candidate = MentionCandidateInputSchema.parse(candidateInput);
  meter?.charge(1, 256, "grounded mention admission");
  const { exposure } = catalog;
  if (
    candidate.root_id !== exposure.root_id ||
    candidate.source_version !== exposure.source_version ||
    candidate.content_digest !== exposure.content_digest
  ) {
    return reject(
      candidate.mention_id,
      "version_or_digest_mismatch",
      `candidate (${candidate.root_id}@${candidate.source_version}) does not match exposure (${exposure.root_id}@${exposure.source_version})`
    );
  }

  const spanMap = new Map(catalog.spans.map((span) => [span.span_id, span]));
  const mentionSpan = spanMap.get(candidate.mention_span_id);
  if (mentionSpan === undefined) {
    return reject(candidate.mention_id, "unknown_mention_span", `span_id ${candidate.mention_span_id} not in exposure catalog`);
  }
  const boundaryFailure = checkSpanBoundaries(exposure, mentionSpan, candidate.mention_id);
  if (boundaryFailure !== null) return boundaryFailure;

  if (candidate.caller_quote !== undefined && candidate.caller_quote !== mentionSpan.text) {
    return reject(
      candidate.mention_id,
      "quote_mismatch",
      `caller_quote does not match host span bytes for ${mentionSpan.span_id}`
    );
  }

  if (candidate.kind === "count_summary") {
    return reject(candidate.mention_id, "count_summary_rejected", "count_summary mentions cannot enter instance counting");
  }
  if (ROLE_HEADER_ONLY_RE.test(mentionSpan.text.trim())) {
    return reject(
      candidate.mention_id,
      "role_header_only_rejected",
      `role header ${JSON.stringify(mentionSpan.text)} cannot be admitted as a mention span`
    );
  }
  if (isBareCountNumeral(mentionSpan.text)) {
    return reject(
      candidate.mention_id,
      "count_numeral_without_referent",
      `bare count numeral ${JSON.stringify(mentionSpan.text)} lacks a non-numeral referent head`
    );
  }

  const qualifierSpans: IssuedSpanEntry[] = [];
  for (const qSpanId of candidate.qualifier_span_ids ?? []) {
    const qSpan = spanMap.get(qSpanId);
    if (qSpan === undefined) {
      return reject(candidate.mention_id, "unknown_qualifier_span", `qualifier span_id ${qSpanId} not in exposure catalog`);
    }
    qualifierSpans.push(qSpan);
  }

  let holderSpan: IssuedSpanEntry | undefined;
  let holderText: string | undefined;
  if (candidate.holder_role.status === "attributed") {
    holderSpan = spanMap.get(candidate.holder_role.holder_span_id);
    if (holderSpan === undefined) {
      return reject(
        candidate.mention_id,
        "unknown_qualifier_span",
        `holder_span_id ${candidate.holder_role.holder_span_id} not in exposure catalog`
      );
    }
    holderText = holderSpan.text;
  }

  let timeSpan: IssuedSpanEntry | undefined;
  let timeText: string | undefined;
  if (candidate.temporal_qualification.status === "qualified") {
    timeSpan = spanMap.get(candidate.temporal_qualification.time_span_id);
    if (timeSpan === undefined) {
      return reject(
        candidate.mention_id,
        "unknown_qualifier_span",
        `time_span_id ${candidate.temporal_qualification.time_span_id} not in exposure catalog`
      );
    }
    timeText = timeSpan.text;
  }

  const admitted: AdmittedMention = {
    mention_id: candidate.mention_id,
    workspace_id: exposure.workspace_id,
    root_id: exposure.root_id,
    source_version: exposure.source_version,
    content_digest: exposure.content_digest,
    mention_span: mentionSpan,
    qualifier_spans: qualifierSpans,
    ...(holderSpan === undefined ? {} : { holder_span: holderSpan }),
    ...(timeSpan === undefined ? {} : { time_span: timeSpan }),
    verbatim_text: mentionSpan.text,
    ...(candidate.canonical_key === undefined ? {} : { canonical_key: candidate.canonical_key }),
    compatibility_keys: candidate.compatibility_keys ?? [],
    holder_role: candidate.holder_role,
    ...(holderText === undefined ? {} : { holder_text: holderText }),
    realization_state: candidate.realization_state,
    temporal_qualification: candidate.temporal_qualification,
    ...(timeText === undefined ? {} : { time_text: timeText }),
    ...(exposure.recorded_at === undefined ? {} : { recorded_at: exposure.recorded_at }),
    ...(exposure.label === undefined ? {} : { label: exposure.label }),
    ...(exposure.delivery_id === undefined ? {} : { delivery_id: exposure.delivery_id })
  };
  meter?.retain(admitted, "admitted grounded mention");
  return { status: "admitted", mention: admitted };
}

/** Rejects bare integer/word numerals without a distinct non-numeral referent head. */
export function isBareCountNumeral(text: string): boolean {
  const normalized = text.trim().replace(/^[([{"'`]+|[.,!?;:\])}"'`]+$/gu, "").trim().toLowerCase();
  if (normalized.length === 0) return true;
  if (/^\d+(?:[.,]\d+)?$/u.test(normalized)) return true;
  const tokens = normalized.split(/[\s-]+/u).filter((token) => token.length > 0);
  return tokens.length > 0 && tokens.every((token) => ENGLISH_NUMBER_WORDS.has(token));
}

function checkSpanBoundaries(
  exposure: SourceExposureDescriptor,
  span: IssuedSpanEntry,
  mentionId: string
): MentionAdmissionResult | null {
  if (span.abs_start < exposure.start_byte || span.abs_end > exposure.end_byte || span.rel_end <= span.rel_start) {
    return reject(mentionId, "span_outside_exposure", `span ${span.span_id} lies outside exposure byte range`);
  }
  const bytes = Buffer.from(exposure.text, "utf8");
  if (!isUtf8Boundary(bytes, span.rel_start) || !isUtf8Boundary(bytes, span.rel_end)) {
    return reject(mentionId, "invalid_utf8_boundary", `span ${span.span_id} has non-UTF-8 boundary offsets`);
  }
  return null;
}

function emitStructuralSpans(
  text: string,
  emit: (startUnit: number, endUnit: number, kind: IssuedSpanKind) => void
): void {
  let lineStart = 0;
  while (lineStart <= text.length) {
    const newline = text.indexOf("\n", lineStart);
    const lineEnd = newline === -1 ? text.length : newline;
    if (lineEnd > lineStart) emit(lineStart, lineEnd, "line");
    if (newline === -1) break;
    lineStart = lineEnd + 1;
  }

  for (const sentMatch of text.matchAll(/[^.!?\n]+(?:[.!?]+|(?=$|\n))/gu)) {
    const sentStart = sentMatch.index ?? 0;
    const sentEnd = sentStart + sentMatch[0].length;
    emit(sentStart, sentEnd, "sentence");
    emitSubClauseMatches(text, sentStart, sentEnd, emit);
  }
}

function emitSubClauseMatches(
  text: string,
  sentStart: number,
  sentEnd: number,
  emit: (startUnit: number, endUnit: number, kind: IssuedSpanKind) => void
): void {
  const rawSentence = text.slice(sentStart, sentEnd);
  const bodyLen = rawSentence.replace(/[.!?]+$/u, "").length;
  const sentence = rawSentence.slice(0, bodyLen);
  const bodyEnd = sentStart + bodyLen;
  let coordStart = 0;
  for (const coord of sentence.matchAll(/,\s+(?:and|but|or)(?:\s+also)?\s+|;\s+/giu)) {
    const coordIdx = coord.index ?? 0;
    emitCoordinatedSegment(text, sentStart + coordStart, sentStart + coordIdx, emit);
    coordStart = coordIdx + coord[0].length;
  }
  if (coordStart > 0) emitCoordinatedSegment(text, sentStart + coordStart, bodyEnd, emit);

  let clauseStart = 0;
  for (const sep of sentence.matchAll(/[,;:\u2013\u2014]|\s+-\s+|-\s+/gu)) {
    const sepIndex = sep.index ?? 0;
    emitClauseSlice(text, sentStart + clauseStart, sentStart + sepIndex, emit);
    clauseStart = sepIndex + sep[0].length;
  }
  emitClauseSlice(text, sentStart + clauseStart, bodyEnd, emit);

  for (const re of [
    TEMPORAL_PHRASE_RE,
    PROPER_OR_SPEAKER_RE,
    SINGLE_PROPER_TOKEN_RE,
    FIRST_PERSON_HOLDER_RE,
    UNIT_ENTITY_RE,
    NUMERAL_TOKEN_RE
  ]) {
    for (const match of sentence.matchAll(re)) {
      const idx = match.index ?? 0;
      emit(sentStart + idx, sentStart + idx + match[0].length, "clause");
    }
  }
}

function emitCoordinatedSegment(
  text: string,
  absStart: number,
  absEnd: number,
  emit: (startUnit: number, endUnit: number, kind: IssuedSpanKind) => void
): void {
  emit(absStart, absEnd, "clause");
  const seg = text.slice(absStart, absEnd);
  for (const intro of seg.matchAll(/,\s+(?=(?:like|such\s+as|including)\b)/giu)) {
    const idx = (intro.index ?? 0) + intro[0].length;
    if (absStart + idx < absEnd) emit(absStart + idx, absEnd, "clause");
  }
}

function emitClauseSlice(
  text: string,
  absUnitStart: number,
  absUnitEnd: number,
  emit: (startUnit: number, endUnit: number, kind: IssuedSpanKind) => void
): void {
  emit(absUnitStart, absUnitEnd, "clause");
  const slice = text.slice(absUnitStart, absUnitEnd);
  let partStart = 0;
  for (const conj of slice.matchAll(/\s+(?:and|or|where|which|while|with|that)\s+/giu)) {
    const idx = conj.index ?? 0;
    emit(absUnitStart + partStart, absUnitStart + idx, "clause");
    partStart = idx + conj[0].length;
  }
  if (partStart > 0) emit(absUnitStart + partStart, absUnitEnd, "clause");
}

function trimCodeUnitRange(text: string, start: number, end: number): { start: number; end: number } | null {
  let left = start;
  let right = end;
  while (left < right && /\s/u.test(text.charAt(left))) left += 1;
  while (right > left && /\s/u.test(text.charAt(right - 1))) right -= 1;
  return right > left ? { start: left, end: right } : null;
}

function reject(
  mentionId: string,
  reason: MentionAdmissionResult & { status: "rejected" } extends { reason: infer R } ? R : never,
  detail: string
): MentionAdmissionResult {
  return { status: "rejected", mention_id: mentionId, reason, detail };
}
