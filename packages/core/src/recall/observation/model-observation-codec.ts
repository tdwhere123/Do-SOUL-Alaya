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

const EXPLICIT_ISO_DATE_RE = /(?<![\d/-])(?:19|20)\d{2}[-/](?:0?[1-9]|1[0-2])[-/](?:0?[1-9]|[12]\d|3[01])(?![\d/-])/dgu;
const EXPLICIT_MDY_DATE_RE = /(?<![\d/-])(?:0?[1-9]|1[0-2])\/(?:0?[1-9]|[12]\d|3[01])\/(?:\d{2}|(?:19|20)\d{2})(?![\d/-])/dgu;
const CLOCK_TIME_RE =
  /(?<![\p{L}\p{M}\p{N}_])(?:(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:\s*(?:am|pm|a\.m\.|p\.m\.))?|(?:1[0-2]|0?[1-9])\s*(?:am|pm|a\.m\.|p\.m\.|o'clock|o’clock))(?![\p{L}\p{M}\p{N}_])/dgiu;
const WORD_START = String.raw`(?<![\p{L}\p{M}\p{N}_])`;
const WORD_END = String.raw`(?![\p{L}\p{M}\p{N}_])`;
const CALENDAR_WORD_END = String.raw`${WORD_END}(?!['’]\p{L})`;
const DAY_OF_MONTH = String.raw`(?:0?[1-9]|[12]\d|3[01])`;
const SLASH_MD_TOKEN = String.raw`(?:0?[1-9]|1[0-2])/${DAY_OF_MONTH}(?![\p{L}\p{M}\p{N}_/])`;
const SLASH_MD_DATE_RE = new RegExp(String.raw`(?<!/)${WORD_START}${SLASH_MD_TOKEN}`, "gu");
const FRACTION_RIGHT_UNIT_RE = /^\s+(?:of|cup|cups|tsp|tbsp|oz|lb|lbs|gallon|gallons|liter|liters|mile|miles|inch|inches|foot|feet|guest|guests|person|people|rating|score|stars|points|split|scale|vision|correct|right|wrong|questions|problems|games|matches|sets|rounds|votes|seats|(?:a|an)\s+(?:cup|tsp|tbsp|oz|lb|gallon|liter|mile|inch|foot|hour|minute|second))\b/iu;
const NON_DATE_SLASH_LEFT_RE = /\b(?:score|scored|scoring|rating|rated|grade|graded|ranked|ratio|odds|split|scale|vote|voted|record|result|results|chance|gave(?:\s+it)?|got|earned|received|achieved|answered|solved|passed|missed|won|lost|went|hit|out\s+of)\s*:?\s*$/iu;
const CALENDAR_SLASH_LEFT_RE = /\b(?:on|by|since|until|till|before|after|date|dated|(?:scheduled|planned|set)\s+for)\s*:?\s*$/iu;
const FROM_SLASH_LEFT_RE = /\bfrom\s+$/iu;
const SLASH_RANGE_RIGHT_RE = new RegExp(String.raw`^\s*(?:(?:to|through|until|till)\s+|[-–—]\s*)${SLASH_MD_TOKEN}`, "iu");
const SLASH_DELIMITED_RIGHT_RE = /^\s*(?:$|[\n)\]},;:.—–-])/u;
const UNAMBIGUOUS_TEMPORAL_LEXEME_RE = new RegExp(
  `${WORD_START}(?:(?:yesterday|today|tomorrow|tonight|currently|recently|lately|ago|earlier|later|seconds|secs|minutes?|mins|hours?|hrs?|days?|daily|weeks?|weekly|weekends?|fortnight|months?|monthly|quarters|seasons?|years?|annual|annually|decades?|morning|afternoon|evening|night|noon|midnight)${WORD_END}|(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|july|september|october|november|december|summer|autumn|winter)${CALENDAR_WORD_END})`,
  "dgiu"
);
const CALENDAR_MODIFIER = String.raw`\b(?:in|on|by|since|during|from|until|till|through|throughout|before|after|around|early|mid|late|of|last|next|this|every)\s+`;
const MONTH_WORD = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const MONTH_HEAD = `${WORD_START}(${MONTH_WORD})${CALENDAR_WORD_END}`;
const MONTH_RANGE_SEPARATOR = String.raw`(?:\s*[-–—]\s*|\s+(?:to|through|until|till)\s+)`;
const DATE_FIELD_SEPARATOR = String.raw`(?:\s*,\s*|\s+)`;
const DATE_DAY_OR_YEAR = String.raw`(?:${DAY_OF_MONTH}(?:st|nd|rd|th)?|(?:19|20)\d{2})`;
const TRAILING_DATE_NUMBER = String.raw`${DATE_FIELD_SEPARATOR}${DATE_DAY_OR_YEAR}${WORD_END}(?!/)`;
const WEEKDAY_HEAD = `${WORD_START}(mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)${CALENDAR_WORD_END}`;
const DATED_WEEKDAY_RE = new RegExp(
  String.raw`${WEEKDAY_HEAD}\.?(?=${TRAILING_DATE_NUMBER}|\s*,\s*${MONTH_WORD}${CALENDAR_WORD_END}` +
    String.raw`|${DATE_FIELD_SEPARATOR}(?:${MONTH_WORD}${CALENDAR_WORD_END}${TRAILING_DATE_NUMBER}|${SLASH_MD_TOKEN}|(?:morning|afternoon|evening|night|\d{1,2}(?::\d{2}|\s*(?:am|pm)))${WORD_END}))`,
  "dgiu"
);
const CONTEXTUAL_TEMPORAL_HEAD_RES = [
  new RegExp(String.raw`(?<=${CALENDAR_MODIFIER}|\bmid-|${WORD_START}${DATE_DAY_OR_YEAR}${DATE_FIELD_SEPARATOR}(?:of\s+)?|${WORD_START}${MONTH_WORD}${CALENDAR_WORD_END}${MONTH_RANGE_SEPARATOR})${MONTH_HEAD}`, "dgiu"),
  new RegExp(`${MONTH_HEAD}(?=${TRAILING_DATE_NUMBER}|${MONTH_RANGE_SEPARATOR}${MONTH_WORD}${CALENDAR_WORD_END})`, "dgiu"),
  new RegExp(String.raw`(?<=(?:${CALENDAR_MODIFIER}|\b(?:first|second|third|fourth|1st|2nd|3rd|4th)\s+)(?:the\s+)?)${WORD_START}(spring|fall|quarter)${CALENDAR_WORD_END}`, "dgiu"),
  new RegExp(String.raw`${WORD_START}(spring|fall)${CALENDAR_WORD_END}(?=\s+(?:of\s+)?(?:19|20)\d{2}${WORD_END})`, "dgiu"),
  new RegExp(String.raw`(?<=${CALENDAR_MODIFIER})${WEEKDAY_HEAD}`, "dgiu"),
  DATED_WEEKDAY_RE
];
const TEMPORAL_HEAD_RES = [
  EXPLICIT_ISO_DATE_RE, EXPLICIT_MDY_DATE_RE, CLOCK_TIME_RE, UNAMBIGUOUS_TEMPORAL_LEXEME_RE, ...CONTEXTUAL_TEMPORAL_HEAD_RES
];
const YEAR_OR_DECADE_RE = /(?<![\d/])(?:19|20)\d{2}s?(?![\d/s])/gu;
const CONTIGUOUS_NUMERIC_RANGE_RE = /\d+s?(?:\s*[-–—~]\s*\d+s?)*/gu;
const YEAR_PART_RE = /^(?:19|20)\d{2}s?$/;
const YEAR_DISQUALIFYING_LEFT_RE = /(?:[$€£¥#]\s*|\b(?:for|with|over|under|nearly|almost|approximately|approx\.?|roughly|than|room|apt|apartment|suite|unit|model|port|id|no|num|number|score|rating|count|total|capacity|price|cost|population)\s*:?\s*(?:about\s+|around\s+|over\s+|under\s+)?|\b(?:attended|visited|joined|watched|seen|viewed|eaten|hosted|followed|staffed|populated|increased|decreased|grew|rose|fell|dropped|missed|won|lost|beat|exceeded|multiplied|divided)\s+by\s*)$/iu;
const YEAR_PARTITIVE_LEFT_RE = /\b(?:a|an|the|one|two|three|four|five|six|seven|eight|nine|ten|\d+|some|many|most|all|half|few|several|both|each|any|no)\s+(?:of\s+(?:(?:the|my|our|their|his|her)\s+)?)?$/iu;
const YEAR_STRONG_LEFT_RE = /\b(?:in|since|during|throughout|from|between|until|till|through|before|after|circa|early|mid|late|by)\s+$|\bmid-$/iu;
const YEAR_DECADE_LEFT_RE = /(?:\b(?:in|during|throughout|from|since|by|before|after|around|of)\s+the|(?:^|[\s(,;:])the)\s+$/iu;
const YEAR_TEMPORAL_OF_LEFT_RE = new RegExp(
  String.raw`\b(?:start|beginning|middle|mid|end|turn|close|rest|(?:first|second)\s+half|q[1-4]|quarter|spring|summer|autumn|fall|winter|${MONTH_WORD})\s+of\s+$`, "iu"
);
const YEAR_APPROXIMATE_LEFT_RE = /\baround\s+$/iu;
const DATE_STAMP_LEFT_RE = /(?:^|[\n([{,;:])\s*$/u;
const YEAR_DELIMITED_RIGHT_RE = /^\s*(?:$|[\n)\]},;:.])/u;
const YEAR_MEASUREMENT_RIGHT_RE = /^\s*(?:%|(?:sqft|sq|ft|yd|mi|km|cm|mm|mg|kg|lb|oz|ml|gal|cal|kcal|kw|mw|hz|kb|mb|gb|tb|px|rpm|mph|kph|usd|eur|gbp|cad|aud|jpy|cny|percent|acres|dollars|calories|miles|tons|bytes|tokens)\b)/iu;
const YEAR_DISQUALIFYING_RIGHT_RE = /^\s+(?:person|guest|crowd|head|pair|dozen|hundred|thousand)\b/iu;
const YEAR_COUNTED_PLURAL_RIGHT_RE = /^\s+(?!(?:and|or|to|through|until|till|we|us|i|you|he|she|they|it|my|our|your|his|her|their|its|this|that|these|those|the|a|an|there|here|when|where|while|who|which)\b)(?:[a-z]{2,}\s+)?(?!(?:us|his|its|ours|yours|theirs|this|as|was|is|has|does|goes)\b)([a-z]{2,}s|people|folk|staff|crew|children|men|women|fish|cattle|deer|sheep)\b/iu;
const YEAR_CLAUSE_PREDICATE_RE = /^\s+(?:had|have|has|was|were|is|are|did|do|does|can|could|will|would|should|might|must|may|rose|fell|grew|dropped|doubled|tripled|increased|decreased|arrived|left|came|went|started|ended|began|continued|remained|became|seemed|looked|cost|took|made|gave|got|saw|held|hosted|[a-z]{3,}ed)\b/iu;

function computeSentenceByteRanges(text: string): readonly ByteRange[] {
  const ranges: ByteRange[] = [];
  // Internal abbreviation periods must not split the context that disambiguates the date or count.
  const boundaryText = text.replaceAll(DATED_WEEKDAY_RE, (weekday) => weekday.replace(".", " "))
    .replaceAll(CLOCK_TIME_RE, (clock, start: number) => {
      const normalized = clock.replace(".", " ");
      return clock.endsWith(".") && /^(?:\s*[,;)\]}]|\s+\p{Ll})/u.test(text.slice(start + clock.length))
        ? normalized.replace(".", " ")
        : normalized;
    })
    .replace(/\bapprox\.(?=\s+(?:19|20)\d{2})/giu, "approx ");
  for (const match of boundaryText.matchAll(/[^.!?\n]+(?:[.!?]+|(?=$|\n))/gu)) {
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
  const enclosingSentence = sentenceRanges.find(
    (sent) => sent.rel_start <= mentionSpan.rel_start && sent.rel_end >= mentionSpan.rel_end
  );
  if (enclosingSentence === undefined && sentenceRanges.length > 0) return false;
  const clauseRanges = enclosingSentence === undefined ? [] : computeCoordinatedClauseRanges(enclosingSentence, exposureBytes);
  const enclosingClause = clauseRanges.length < 2 ? undefined : clauseRanges.find(
    (clause) => clause.rel_start <= mentionSpan.rel_start && clause.rel_end >= mentionSpan.rel_end
  );
  const scope = enclosingClause ?? enclosingSentence ?? { rel_start: 0, rel_end: exposureBytes.length };
  if (timeSpan.rel_start < scope.rel_start || timeSpan.rel_end > scope.rel_end) return false;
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
  return hasLocallyValidTemporalEvidence(exposureBytes, scope, timeSpan);
}

function hasLocallyValidTemporalEvidence(exposureBytes: Buffer, scope: ByteRange, timeSpan: IssuedSpanEntry): boolean {
  const scopeText = exposureBytes.subarray(scope.rel_start, scope.rel_end).toString("utf8");
  const spanStart = exposureBytes.subarray(scope.rel_start, timeSpan.rel_start).toString("utf8").length;
  const spanEnd = spanStart + timeSpan.text.length;
  const contains = (start: number, end: number) => start >= spanStart && end <= spanEnd;
  // Context may sit outside the selected span. The complete head must sit inside it.
  for (const pattern of TEMPORAL_HEAD_RES) {
    for (const match of scopeText.matchAll(pattern)) {
      const [headStart, headEnd] = match.indices![1] ?? match.indices![0]!;
      if (contains(headStart, headEnd)) return true;
    }
  }
  for (const match of scopeText.matchAll(SLASH_MD_DATE_RE)) {
    const start = match.index!;
    const end = start + match[0].length;
    if (contains(start, end) &&
      isValidSlashDateContext(scopeText.slice(0, start), match[0], scopeText.slice(end))) {
      return true;
    }
  }
  for (const match of scopeText.matchAll(YEAR_OR_DECADE_RE)) {
    const start = match.index!;
    const end = start + match[0].length;
    if (contains(start, end) && isValidYearInContext(scopeText, start, end)) return true;
  }
  return false;
}

function isValidSlashDateContext(leftContext: string, token: string, rightContext: string): boolean {
  if (NON_DATE_SLASH_LEFT_RE.test(leftContext) || FRACTION_RIGHT_UNIT_RE.test(rightContext)) return false;
  if (CALENDAR_SLASH_LEFT_RE.test(leftContext) ||
    (FROM_SLASH_LEFT_RE.test(leftContext) && SLASH_RANGE_RIGHT_RE.test(rightContext))) return true;
  if (!DATE_STAMP_LEFT_RE.test(leftContext) || !SLASH_DELIMITED_RIGHT_RE.test(rightContext)) return false;
  const [numerator, denominator] = token.split("/").map(Number);
  return numerator! > denominator! || (denominator! > 12 && denominator! % 5 !== 0);
}

function isValidYearInContext(scopeText: string, start: number, end: number): boolean {
  for (const rangeMatch of scopeText.matchAll(CONTIGUOUS_NUMERIC_RANGE_RE)) {
    const rangeStart = rangeMatch.index!;
    const rangeEnd = rangeStart + rangeMatch[0].length;
    if (rangeEnd <= start) continue;
    if (rangeStart > start || rangeEnd < end) return false;
    const parts = rangeMatch[0].split(/\s*[-–—~]\s*/u);
    if (!parts.every((part) => YEAR_PART_RE.test(part))) return false;
    if (parts.length >= 2) {
      const firstYear = Number(parts[0]!.replace(/s$/iu, ""));
      const lastYear = Number(parts[parts.length - 1]!.replace(/s$/iu, ""));
      if (firstYear > lastYear || lastYear - firstYear > 50) return false;
    }
    const isDecade = parts.length === 1 && /s$/iu.test(parts[0]!);
    return hasCalendarYearContext(scopeText.slice(0, rangeStart), scopeText.slice(rangeEnd), isDecade);
  }
  return false;
}

function hasCalendarYearContext(leftContext: string, rightContext: string, isDecade: boolean): boolean {
  const hasTemporalOfCue = YEAR_TEMPORAL_OF_LEFT_RE.test(leftContext);
  if (YEAR_DISQUALIFYING_LEFT_RE.test(leftContext) || (!isDecade && !hasTemporalOfCue && YEAR_PARTITIVE_LEFT_RE.test(leftContext)) ||
    YEAR_MEASUREMENT_RIGHT_RE.test(rightContext) || YEAR_DISQUALIFYING_RIGHT_RE.test(rightContext)) return false;
  const hasStrongCue = YEAR_STRONG_LEFT_RE.test(leftContext);
  const isApproxLeft = YEAR_APPROXIMATE_LEFT_RE.test(leftContext);
  const isDelimited = DATE_STAMP_LEFT_RE.test(leftContext) && YEAR_DELIMITED_RIGHT_RE.test(rightContext);
  if (!hasStrongCue && !isApproxLeft && !isDelimited &&
    !(isDecade && YEAR_DECADE_LEFT_RE.test(leftContext)) && !hasTemporalOfCue) return false;

  const countedPlural = YEAR_COUNTED_PLURAL_RIGHT_RE.exec(rightContext);
  if (countedPlural === null || countedPlural[1]!.search(UNAMBIGUOUS_TEMPORAL_LEXEME_RE) >= 0) return true;
  // A strong year cue can lead into a plural subject when its predicate follows the subject.
  return hasStrongCue && YEAR_CLAUSE_PREDICATE_RE.test(rightContext.slice(countedPlural[0].length));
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
