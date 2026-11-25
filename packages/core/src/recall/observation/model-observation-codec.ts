import {
  type HostSpanCatalog,
  type IssuedSpanEntry,
  type MentionAdmissionResult,
  type MentionCandidateInput,
  type MentionRealizationState,
  type SourceSemanticResourceLedger
} from "@do-soul/alaya-protocol";
import {
  admitSourceExposureMentions,
  type MentionObservationStore
} from "./mention-relation-graph.js";
import { verifyCatalogBoundToExposure } from "./span-catalog.js";

export type ModelMentionProposal = Readonly<{
  mention_span: string | number;
  holder_span?: string | number | null;
  target_matches_question_subject: boolean;
  instance_matches_question_category?: boolean;
  realization_state: MentionRealizationState;
  temporal_status: "within_window" | "outside_window" | "undated";
  time_span?: string | number | null;
  compatibility_keys?: readonly string[];
}>;

/** Renders a host span catalog using only local S1..Sk handles, kinds, and quoted verbatim text. */
export function formatSpanCatalogForModel(catalog: HostSpanCatalog): string {
  return catalog.spans
    .map((span) => `[${span.span_id}] (${span.kind}) ${JSON.stringify(span.text)}`)
    .join("\n");
}

/** Normalizes model span proposals into grounded MentionCandidateInputs and admits them under sequential M1..Mn IDs. */
export function admitModelMentionProposals(
  store: MentionObservationStore,
  catalog: HostSpanCatalog,
  proposals: readonly ModelMentionProposal[],
  meter?: SourceSemanticResourceLedger
): Readonly<{ exposure_ref: string; catalog: HostSpanCatalog; admissions: readonly MentionAdmissionResult[] }> {
  const verifiedCatalog = verifyCatalogBoundToExposure(catalog);
  const { exposure } = verifiedCatalog;
  const spanById = new Map(verifiedCatalog.spans.map((span) => [span.span_id, span]));
  const sentenceRanges = computeSentenceByteRanges(exposure.text);
  const seenAdmissibleSpanIds = new Set<string>();
  let nextOrdinal = store.nextMentionOrdinal;
  const candidates: MentionCandidateInput[] = [];
  for (const proposal of proposals) {
    if (proposal.instance_matches_question_category === false) continue;
    const mentionSpanId = normalizeModelSpanRef(proposal.mention_span);
    const mentionSpan = spanById.get(mentionSpanId);
    if (mentionSpan !== undefined && sentenceRanges.length >= 2) {
      const containedSentences = sentenceRanges.filter(
        (sent) => sent.rel_start >= mentionSpan.rel_start && sent.rel_end <= mentionSpan.rel_end
      );
      if (containedSentences.length >= 2) continue;
    }
    const holderSpanId = normalizeOptionalModelSpanRef(proposal.holder_span);
    let timeSpanId = proposal.temporal_status === "undated"
      ? undefined
      : normalizeOptionalModelSpanRef(proposal.time_span);
    if (timeSpanId !== undefined && mentionSpan !== undefined) {
      const timeSpan = spanById.get(timeSpanId);
      if (timeSpan !== undefined && !isTimeSpanLocallyScoped(exposure.text, sentenceRanges, mentionSpan, timeSpan)) {
        timeSpanId = undefined;
      }
    }
    // An unanchored or cross-clause/cross-sentence temporal claim degrades to undated.
    const effectiveTemporalStatus = timeSpanId === undefined ? "undated" : proposal.temporal_status;
    const allRefsExist =
      spanById.has(mentionSpanId) &&
      (holderSpanId === undefined || spanById.has(holderSpanId)) &&
      (timeSpanId === undefined || spanById.has(timeSpanId));
    if (allRefsExist && seenAdmissibleSpanIds.has(mentionSpanId)) continue;
    if (allRefsExist) seenAdmissibleSpanIds.add(mentionSpanId);
    const mentionId = `M${nextOrdinal}`;
    nextOrdinal += 1;
    const keys = normalizeCompatibilityKeys(proposal.compatibility_keys);
    candidates.push({
      mention_id: mentionId,
      root_id: exposure.root_id,
      source_version: exposure.source_version,
      content_digest: exposure.content_digest,
      mention_span_id: mentionSpanId,
      ...(keys.length === 0 ? {} : { compatibility_keys: keys }),
      holder_role: holderSpanId === undefined
        ? { status: "unattributed" }
        : {
            status: "attributed",
            holder_span_id: holderSpanId,
            target_matches_question_subject: proposal.target_matches_question_subject
          },
      realization_state: proposal.realization_state,
      temporal_qualification: effectiveTemporalStatus === "undated"
        ? { status: "undated" }
        : {
            status: "qualified",
            time_span_id: timeSpanId!,
            compatibility: effectiveTemporalStatus
          }
    });
  }
  const outcome = admitSourceExposureMentions(store, verifiedCatalog, candidates, undefined, meter);
  store.nextMentionOrdinal = nextOrdinal;
  return outcome;
}

type ByteRange = Readonly<{ rel_start: number; rel_end: number }>;

const EXPLICIT_ISO_DATE_RE = /(?<![\d/-])(?:19|20)\d{2}[-/](?:0?[1-9]|1[0-2])[-/](?:0?[1-9]|[12]\d|3[01])(?![\d/-])/u;
const EXPLICIT_MDY_DATE_RE = /(?<![\d/-])(?:0?[1-9]|1[0-2])\/(?:0?[1-9]|[12]\d|3[01])\/(?:\d{2}|(?:19|20)\d{2})(?![\d/-])/u;
const CLOCK_TIME_RE =
  /\b(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:\s*(?:am|pm|a\.m\.|p\.m\.))?(?![\p{L}\p{N}])|\b(?:1[0-2]|0?[1-9])\s*(?:am|pm|a\.m\.|p\.m\.|o'clock|o’clock)(?![\p{L}\p{N}])/iu;
const SLASH_MD_DATE_RE = /(?<![\d/-])(?:0?[1-9]|1[0-2])\/(?:0?[1-9]|[12]\d|3[01])(?![\d/-])/gu;
const FRACTION_RIGHT_UNIT_RE = /^\s+(?:of|a|an|the|cup|cups|tsp|tbsp|oz|lb|lbs|gallon|gallons|liter|liters|mile|miles|inch|inches|guest|guests|person|people|rating|score|stars|points|split|scale|vision)\b/iu;
const SMALL_FRACTION_RE = /^(?:1\/[234568]|2\/[35]|3\/[458])$/;
const PROPER_FRACTION_OR_TEN_SCALE_RE = /^(?:[1-9]\/[2-9]|(?:[1-9]|10)\/10)$/;
const DATE_LEFT_CUE_RE = /(?:\b(?:on|by|since|from|until|till|before|after|around)|[(,:\[])\s*$/iu;
const UNAMBIGUOUS_TEMPORAL_LEXEME_RE = /\b(?:yesterday|today|tomorrow|tonight|currently|recently|lately|ago|earlier|later|seconds|secs|minute|minutes|mins|hour|hours|hr|hrs|day|days|daily|week|weeks|weekly|weekend|weekends|fortnight|month|months|monthly|quarters|season|seasons|year|years|annual|annually|decade|decades|morning|afternoon|evening|night|noon|midnight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|thu|thur|thurs|fri|january|february|april|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|summer|autumn|winter)\b/iu;
const CAPITALIZED_TEMPORAL_LEXEME_RE = /\b(?:May|Sat|Sun|Wed|March|Spring|Fall)\b/u;
const CONTEXTUAL_MAY_RE = /\b(?:in|on|by|since|during|from|until|early|mid|late|of|last|next|this)\s+may\b|\bmay\s+(?:[12]?\d|3[01]|(?:19|20)\d{2})\b/iu;
const CONTEXTUAL_SEASON_OR_MONTH_RE = /\b(?:in|on|by|since|during|from|until|early|mid|late|of|last|next|this|every|first|second|third|fourth|1st|2nd|3rd|4th)\s+(?:the\s+)?(?:march|spring|fall|quarter)\b|\bmarch\s+(?:[12]?\d|3[01]|(?:19|20)\d{2})(?:st|nd|rd|th)?\b|\b(?:spring|fall)\s+(?:of\s+)?(?:19|20)\d{2}\b/iu;
const YEAR_OR_DECADE_RE = /(?:19|20)\d{2}s?/gu;
const CONTIGUOUS_NUMERIC_RANGE_RE = /\d+s?(?:\s*[-–—~]\s*\d+s?)*/gu;
const YEAR_PART_RE = /^(?:19|20)\d{2}s?$/;
const YEAR_DISQUALIFYING_LEFT_RE = /(?:[$€£¥#]|\b(?:for|with|over|under|nearly|almost|room|apt|apartment|suite|unit|model|port|id|no|num|number)\s+(?:about\s+|around\s+|over\s+|under\s+)?)\s*$/iu;
const YEAR_DISQUALIFYING_RIGHT_RE = /^\s*(?:%(?![\p{L}\p{N}])|(?:people|person|folk|staff|crew|crowd|children|men|women|fish|cattle|deer|sheep|head|pair|dozen|hundred|thousand|sqft|sq|ft|yd|mi|km|cm|mm|mg|kg|lb|oz|ml|gal|cal|kcal|kw|mw|hz|kb|mb|gb|tb|px|rpm|mph|kph|usd|eur|gbp|cad|aud|jpy|cny|percent)\b)/iu;
const YEAR_QUALIFYING_LEFT_RE = /(?:\b(?:in|on|since|during|from|between|until|till|through|throughout|by|before|after|around|circa|of|early|mid|late|the)\s+(?:the\s+)?|\bmid-)$/iu;
const YEAR_DELIMITED_LEFT_RE = /(?:^|[\n([{,;:])\s*$/u;
const YEAR_DELIMITED_RIGHT_RE = /^\s*(?:$|[\n)\]},;:.])/u;
const YEAR_COUNTED_PLURAL_RIGHT_RE = /^\s+(?!(?:and|or|to|through|until|till|we|us|i|you|he|she|they|it|my|our|your|his|her|their|its|this|that|these|those|the|a|an|there|here|when|where|while|who|which|was|were|is|are|had|have|has|did|went|came|moved|started|hosted|held|met|saw)\b)([a-z]{2,}s)\b/iu;

function computeSentenceByteRanges(text: string): readonly ByteRange[] {
  const ranges: ByteRange[] = [];
  for (const match of text.matchAll(/[^.!?\n]+(?:[.!?]+|(?=$|\n))/gu)) {
    const rawStart = match.index ?? 0;
    const rawEnd = rawStart + match[0].length;
    const range = trimmedCodeUnitToByteRange(text, rawStart, rawEnd);
    if (range !== null) ranges.push(range);
  }
  return ranges;
}

function computeCoordinatedClauseRanges(sentence: ByteRange, exposureBytes: Buffer): readonly ByteRange[] {
  const sentenceText = exposureBytes.subarray(sentence.rel_start, sentence.rel_end).toString("utf8");
  const segments: ByteRange[] = [];
  let segStartUnit = 0;
  for (const sep of sentenceText.matchAll(/,(?=\s*(?:and|but|or)(?:\s+also)?\b)|;/giu)) {
    const sepIdx = sep.index ?? 0;
    const sub = trimmedCodeUnitToByteRange(sentenceText, segStartUnit, sepIdx);
    if (sub !== null) {
      segments.push({ rel_start: sentence.rel_start + sub.rel_start, rel_end: sentence.rel_start + sub.rel_end });
    }
    segStartUnit = sepIdx + sep[0].length;
  }
  if (segStartUnit > 0) {
    const tail = trimmedCodeUnitToByteRange(sentenceText, segStartUnit, sentenceText.length);
    if (tail !== null) {
      segments.push({ rel_start: sentence.rel_start + tail.rel_start, rel_end: sentence.rel_start + tail.rel_end });
    }
  }
  return segments;
}

function trimmedCodeUnitToByteRange(text: string, startUnit: number, endUnit: number): ByteRange | null {
  let left = startUnit;
  let right = endUnit;
  while (left < right && /\s/u.test(text.charAt(left))) left += 1;
  while (right > left && /\s/u.test(text.charAt(right - 1))) right -= 1;
  if (right <= left) return null;
  return {
    rel_start: Buffer.byteLength(text.slice(0, left), "utf8"),
    rel_end: Buffer.byteLength(text.slice(0, right), "utf8")
  };
}

function isTimeSpanLocallyScoped(
  exposureText: string,
  sentenceRanges: readonly ByteRange[],
  mentionSpan: IssuedSpanEntry,
  timeSpan: IssuedSpanEntry
): boolean {
  const exposureBytes = Buffer.from(exposureText, "utf8");
  if (!hasLocallyValidTemporalEvidence(exposureBytes, timeSpan)) return false;
  const enclosingSentence = sentenceRanges.find(
    (sent) => sent.rel_start <= mentionSpan.rel_start && sent.rel_end >= mentionSpan.rel_end
  );
  if (enclosingSentence === undefined && sentenceRanges.length > 0) return false;
  if (
    enclosingSentence !== undefined &&
    (timeSpan.rel_start < enclosingSentence.rel_start || timeSpan.rel_end > enclosingSentence.rel_end)
  ) {
    return false;
  }
  if (enclosingSentence !== undefined) {
    const clauseRanges = computeCoordinatedClauseRanges(enclosingSentence, exposureBytes);
    if (clauseRanges.length >= 2) {
      const enclosingClause = clauseRanges.find(
        (clause) => clause.rel_start <= mentionSpan.rel_start && clause.rel_end >= mentionSpan.rel_end
      );
      if (
        enclosingClause !== undefined &&
        (timeSpan.rel_start < enclosingClause.rel_start || timeSpan.rel_end > enclosingClause.rel_end)
      ) {
        return false;
      }
    }
  }
  if (timeSpan.rel_end <= mentionSpan.rel_start || mentionSpan.rel_end <= timeSpan.rel_start) {
    const leftSpan = timeSpan.rel_end <= mentionSpan.rel_start ? timeSpan : mentionSpan;
    const rightSpan = timeSpan.rel_end <= mentionSpan.rel_start ? mentionSpan : timeSpan;
    const between = exposureBytes.subarray(leftSpan.rel_end, rightSpan.rel_start).toString("utf8");
    if (
      /(?:,\s*(?:and|but|or)\b|;)/iu.test(between) ||
      (/,\s*$/u.test(between) && /^(?:and|but|or)\b/iu.test(rightSpan.text))
    ) {
      return false;
    }
  }
  return true;
}

function hasLocallyValidTemporalEvidence(exposureBytes: Buffer, timeSpan: IssuedSpanEntry): boolean {
  const spanText = timeSpan.text;
  if (
    EXPLICIT_ISO_DATE_RE.test(spanText) || EXPLICIT_MDY_DATE_RE.test(spanText) ||
    CLOCK_TIME_RE.test(spanText) || UNAMBIGUOUS_TEMPORAL_LEXEME_RE.test(spanText) ||
    CAPITALIZED_TEMPORAL_LEXEME_RE.test(spanText) || CONTEXTUAL_MAY_RE.test(spanText) ||
    CONTEXTUAL_SEASON_OR_MONTH_RE.test(spanText)
  ) return true;
  const prefix = exposureBytes.subarray(0, timeSpan.rel_start).toString("utf8");
  const suffix = exposureBytes.subarray(timeSpan.rel_end).toString("utf8");
  const fullText = `${prefix}${spanText}${suffix}`;
  const spanUnitStart = prefix.length;
  for (const match of spanText.matchAll(SLASH_MD_DATE_RE)) {
    const absStart = spanUnitStart + (match.index ?? 0);
    if (isValidSlashDateContext(fullText.slice(0, absStart), match[0], fullText.slice(absStart + match[0].length))) {
      return true;
    }
  }
  for (const match of spanText.matchAll(YEAR_OR_DECADE_RE)) {
    const absStart = spanUnitStart + (match.index ?? 0);
    if (isValidYearInContext(fullText, absStart, absStart + match[0].length)) return true;
  }
  return false;
}

function isValidSlashDateContext(leftContext: string, token: string, rightContext: string): boolean {
  if (FRACTION_RIGHT_UNIT_RE.test(rightContext)) return false;
  if (SMALL_FRACTION_RE.test(token) && !DATE_LEFT_CUE_RE.test(leftContext)) return false;
  if (PROPER_FRACTION_OR_TEN_SCALE_RE.test(token)) {
    const [numStr, denStr] = token.split("/");
    if ((Number(denStr) === 10 || Number(numStr) < Number(denStr)) && leftContext.trim().length > 0 && !DATE_LEFT_CUE_RE.test(leftContext)) {
      return false;
    }
  }
  return true;
}

function isValidYearInContext(fullText: string, absStart: number, absEnd: number): boolean {
  for (const rangeMatch of fullText.matchAll(CONTIGUOUS_NUMERIC_RANGE_RE)) {
    const rangeStart = rangeMatch.index ?? 0;
    const rangeEnd = rangeStart + rangeMatch[0].length;
    if (rangeEnd < absStart) continue;
    if (rangeStart > absStart) break;
    if (rangeEnd < absEnd) return false;
    const parts = rangeMatch[0].split(/\s*[-–—~]\s*/u);
    if (!parts.every((part) => YEAR_PART_RE.test(part))) return false;
    if (parts.length >= 2) {
      const firstYear = Number(parts[0]!.replace(/s$/iu, ""));
      const lastYear = Number(parts[parts.length - 1]!.replace(/s$/iu, ""));
      if (firstYear > lastYear || lastYear - firstYear > 50) return false;
    }
    const leftContext = fullText.slice(0, rangeStart);
    const rightContext = fullText.slice(rangeEnd);
    if (YEAR_DISQUALIFYING_LEFT_RE.test(leftContext) || YEAR_DISQUALIFYING_RIGHT_RE.test(rightContext)) return false;
    const hasLeftCue = YEAR_QUALIFYING_LEFT_RE.test(leftContext);
    const isDelimited = YEAR_DELIMITED_LEFT_RE.test(leftContext) && YEAR_DELIMITED_RIGHT_RE.test(rightContext);
    if (!hasLeftCue && !isDelimited) return false;
    const pluralMatch = YEAR_COUNTED_PLURAL_RIGHT_RE.exec(rightContext);
    if (pluralMatch !== null && !UNAMBIGUOUS_TEMPORAL_LEXEME_RE.test(pluralMatch[1]!)) return false;
    return true;
  }
  return false;
}

function normalizeOptionalModelSpanRef(raw: string | number | null | undefined): string | undefined {
  if (raw == null) return undefined;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed.length === 0 || /^(?:null|none|n\/a)$/iu.test(trimmed)) return undefined;
  }
  return normalizeModelSpanRef(raw);
}

function normalizeModelSpanRef(raw: string | number): string {
  if (typeof raw === "number") {
    return Number.isSafeInteger(raw) && raw >= 1 ? `S${raw}` : "__invalid_span_ref__";
  }
  const unwrapped = raw.trim().replace(/^\[(.+)\]$/u, "$1").trim();
  const numeric = /^s?([1-9]\d*)$/iu.exec(unwrapped);
  if (numeric !== null) return `S${numeric[1]!}`;
  return unwrapped.length > 0 ? unwrapped.slice(0, 256) : "__invalid_span_ref__";
}

/** Normalizes and deduplicates model-proposed compatibility keys (bounded to 32 keys of <= 256 chars). */
export function normalizeCompatibilityKeys(keys: readonly string[] | undefined): string[] {
  if (keys === undefined) return [];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const key of keys) {
    const trimmed = key.trim();
    if (trimmed.length === 0 || trimmed.length > 256 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    normalized.push(trimmed);
    if (normalized.length >= 32) break;
  }
  return normalized;
}
