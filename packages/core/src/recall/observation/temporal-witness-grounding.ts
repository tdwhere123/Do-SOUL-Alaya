import { normalizeObservationInstantToUtc } from "@do-soul/alaya-protocol";

const MONTHS: Readonly<Record<string, number>> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12
};
const MONTH_PAT = "(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)";
const WEEKDAYS: Readonly<Record<string, number>> = {
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6
};
const CJK_WEEKDAYS: Readonly<Record<string, number>> = { 日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
const NUM_WORDS: Readonly<Record<string, number>> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  一: 1, 两: 2, 兩: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10
};
const EN_COUNT_PAT = "((?<![\\d.,])(?:\\d{1,3}(?:,\\d{3})+|\\d+)|\\b[a-z]+\\b)";
const CJK_COUNT_PAT = "((?<![\\d.,])(?:\\d{1,3}(?:,\\d{3})+|\\d+)|[一两兩二三四五六七八九十]+)";
export const RELATIVE_TEMPORAL_HINT_RE =
  /(?:\b(?:today|tonight|yesterday|tomorrow|ago|later|in\s+(?:\d{1,3}(?:,\d{3})+|\d+|[a-z]+)\s+days?|last\s+(?:week|month|year|night|weekend)|next\s+(?:week|month|year|weekend)|this\s+(?:week|month|year|morning|afternoon|evening|weekend)|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\b|今天|今日|本日|昨天|昨日|明天|明日|前天|后天|上周|上星期|下周|下星期|本周|这周|上个月|下个月|去年|明年|天前|天后|天後|周前|(?:星期|礼拜|周)[一二三四五六日天])/iu;
const FUZZY_MULTIDAY_RE = new RegExp(
  `(?:\\b(?:last|next|this)\\s+(?:week|month|year|weekend)\\b|${EN_COUNT_PAT}\\s+(?:week|weeks|month|months|year|years)\\s+(?:ago|later)\\b|上周|上星期|下周|下星期|本周|这周|上个月|下个月|去年|明年|${CJK_COUNT_PAT}\\s*(?:个|個)?\\s*(?:周|星期|月|年)(?:前|后|後))`,
  "iu"
);
const EXACT_DAY_OR_WEEKDAY_RE = new RegExp(
  `(?:\\b(?:today|tonight|yesterday|tomorrow|day\\s+(?:before\\s+yesterday|after\\s+tomorrow)|last\\s+night|this\\s+(?:morning|afternoon|evening)|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\\b|${EN_COUNT_PAT}\\s+(?:day|days)\\s+(?:ago|later)\\b|\\bin\\s+${EN_COUNT_PAT}\\s+(?:day|days)\\b|今天|今日|本日|昨天|昨日|明天|明日|前天|后天|天(?:前|后|後)|(?:星期|礼拜|周)[一二三四五六日天])`,
  "iu"
);
const FULL_UTC_DAY_START_RE = /^\d{4}-\d{2}-\d{2}T00:00:00(?:\.0+)?Z$/u;
const FULL_UTC_DAY_END_RE = /^\d{4}-\d{2}-\d{2}T23:59:59(?:\.\d+)?Z$/u;
const MONTH_YEAR_RE = new RegExp(`\\b${MONTH_PAT}\\s+((?:19|20)\\d{2})\\b`, "iu");
const CJK_MONTH_YEAR_RE = /((?:19|20)\d{2})\s*年\s*(\d{1,2})\s*月(?![\s\d]*[日号])/u;
const YEAR_ONLY_RE = /\b((?:19|20)\d{2})\b/u;
const DIRECT_RANGE_CONNECTOR_RE = /^\s*(?:to|through|thru|until|till|[-–—~]|至|到)\s*$/iu;
const AND_CONNECTOR_RE = /^\s*and\s*$/iu;
const RANGE_PREFIX_RE = /\b(?:between|from)\s*$/iu;

type CalendarDateMatch = Readonly<{ year?: number; month: number; day: number }>;
type CalendarDateOccurrence = Readonly<{ start: number; end: number; alternatives: readonly CalendarDateMatch[] }>;
export type ClockWitnessSpec = Readonly<{ start: number; end: number; allowedHours: readonly number[]; minute: number; second?: number }>;

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || year < 0 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

const formatDay = (y: number, mo: number, d: number): string =>
  `${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

const daysInUtcMonth = (year: number, month: number): number => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** Bounds-safe UTC day shift returning `undefined` on out-of-range offsets instead of throwing. */
export function addDaysToIsoDay(dayStr: string, deltaDays: number): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(dayStr) || !Number.isSafeInteger(deltaDays) || Math.abs(deltaDays) > 365_000) return undefined;
  const baseMs = Date.parse(`${dayStr}T00:00:00.000Z`);
  if (!Number.isFinite(baseMs)) return undefined;
  const d = new Date(baseMs + deltaDays * 86_400_000);
  const y = d.getUTCFullYear();
  if (!Number.isFinite(y) || y < 0 || y > 9999) return undefined;
  return formatDay(y, d.getUTCMonth() + 1, d.getUTCDate());
}

function buildAllowedHours(hour: number, meridiem: string | undefined): readonly number[] | undefined {
  if (meridiem !== undefined && meridiem.length > 0) {
    if (hour < 1 || hour > 12) return undefined;
    const isPm = meridiem.toLowerCase().startsWith("p");
    return [isPm ? (hour % 12) + 12 : hour % 12];
  }
  if (hour < 0 || hour > 23) return undefined;
  if (hour >= 1 && hour <= 11) return [hour, hour + 12];
  return hour === 12 ? [12, 0] : [hour];
}

export function extractClockWitnessSpecs(text: string): ClockWitnessSpec[] {
  const specs: ClockWitnessSpec[] = [];
  const mark = (s: number, e: number): boolean => !specs.some((c) => s < c.end && e > c.start);
  for (const m of text.matchAll(/(?<![\d:])(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(a\.?m\.?|p\.?m\.?)?(?![\d:])/giu)) {
    const hh = Number(m[1]), mm = Number(m[2]), ss = m[3] !== undefined ? Number(m[3]) : undefined, end = m.index + m[0].length;
    const allowedHours = mm <= 59 && (ss === undefined || ss <= 59) ? buildAllowedHours(hh, m[4]) : undefined;
    if (allowedHours !== undefined && mark(m.index, end)) specs.push({ start: m.index, end, allowedHours, minute: mm, ...(ss !== undefined ? { second: ss } : {}) });
  }
  for (const m of text.matchAll(/(?<![\d:])\b(\d{1,2})\s*(a\.?m\.?|p\.?m\.?|o'clock)\b/giu)) {
    const hh = Number(m[1]), end = m.index + m[0].length;
    const allowedHours = buildAllowedHours(hh, m[2]!.toLowerCase().startsWith("o") ? undefined : m[2]);
    if (allowedHours !== undefined && mark(m.index, end)) specs.push({ start: m.index, end, allowedHours, minute: 0 });
  }
  for (const m of text.matchAll(/(?<![\d:])(\d{1,2})\s*[点時时](?:\s*(\d{1,2})\s*分|(\s*半))?/gu)) {
    const hh = Number(m[1]), mm = m[2] !== undefined ? Number(m[2]) : (m[3] !== undefined ? 30 : 0), end = m.index + m[0].length;
    const allowedHours = mm <= 59 ? buildAllowedHours(hh, undefined) : undefined;
    if (allowedHours !== undefined && mark(m.index, end)) specs.push({ start: m.index, end, allowedHours, minute: mm });
  }
  return specs;
}

export function findMatchingClockWitness(utcIso: string, clocks: readonly ClockWitnessSpec[]): ClockWitnessSpec | undefined {
  const norm = normalizeObservationInstantToUtc(utcIso);
  if (norm === undefined) return undefined;
  const hh = Number(norm.slice(11, 13)), mm = Number(norm.slice(14, 16)), ss = Number(norm.slice(17, 19));
  return clocks.find((c) => c.allowedHours.includes(hh) && c.minute === mm && (c.second === undefined || c.second === ss || (c.second === undefined && ss === 59)));
}

export function isFullUtcCalendarDayInterval(startIso: string, endIso: string): boolean {
  const normStart = normalizeObservationInstantToUtc(startIso);
  const normEnd = normalizeObservationInstantToUtc(endIso);
  return normStart !== undefined && normEnd !== undefined && FULL_UTC_DAY_START_RE.test(normStart) && FULL_UTC_DAY_END_RE.test(normEnd);
}

export function parseIsoDayBounds(startIso: string, endIso: string): Readonly<{ minDay: string; maxDay: string; spanDays: number }> | undefined {
  const normStart = normalizeObservationInstantToUtc(startIso);
  const normEnd = normalizeObservationInstantToUtc(endIso);
  if (normStart === undefined || normEnd === undefined) return undefined;
  const sDay = normStart.slice(0, 10), eDay = normEnd.slice(0, 10);
  const minDay = sDay <= eDay ? sDay : eDay, maxDay = sDay <= eDay ? eDay : sDay;
  const spanDays = Math.round((Date.parse(`${maxDay}T00:00:00.000Z`) - Date.parse(`${minDay}T00:00:00.000Z`)) / 86_400_000);
  return Number.isFinite(spanDays) && spanDays >= 0 ? { minDay, maxDay, spanDays } : undefined;
}

const RANGE_SEP_PAT = "(?:to|through|thru|until|till|and|[-–—~])";
const SHARED_EN_MD_RANGE_RE = new RegExp(`\\b${MONTH_PAT}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\s*${RANGE_SEP_PAT}\\s*(\\d{1,2})(?:st|nd|rd|th)?(?:(?:\\s*,\\s*|\\s+)(\\d{4}))?\\b`, "giu");
const SHARED_EN_DM_RANGE_RE = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*${RANGE_SEP_PAT}\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_PAT}\\.?(?:(?:\\s*,\\s*|\\s+)(\\d{4}))?\\b`, "giu");
const SHARED_CJK_RANGE_RE = /(?:(\d{4})\s*年\s*)?(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?\s*(?:至|到|[-–—~])\s*(\d{1,2})\s*[日号]/gu;

function extractExplicitDates(text: string): CalendarDateOccurrence[] {
  const out: CalendarDateOccurrence[] = [];
  const covered: Array<readonly [number, number]> = [];
  const mark = (start: number, end: number): boolean =>
    covered.some(([a, b]) => start < b && end > a) ? false : (covered.push([start, end]), true);
  for (const m of text.matchAll(SHARED_EN_MD_RANGE_RE)) {
    const mo = MONTHS[m[1]!.toLowerCase()]!, d1 = Number(m[2]), d2 = Number(m[3]), y = m[4] ? Number(m[4]) : undefined, end = m.index + m[0].length;
    if (isValidCalendarDate(y ?? 2024, mo, d1) && isValidCalendarDate(y ?? 2024, mo, d2) && mark(m.index, end)) {
      const yPart = y !== undefined ? { year: y } : {};
      out.push({ start: m.index, end, alternatives: [{ ...yPart, month: mo, day: d1 }] }, { start: m.index, end, alternatives: [{ ...yPart, month: mo, day: d2 }] });
    }
  }
  for (const m of text.matchAll(SHARED_EN_DM_RANGE_RE)) {
    const d1 = Number(m[1]), d2 = Number(m[2]), mo = MONTHS[m[3]!.toLowerCase()]!, y = m[4] ? Number(m[4]) : undefined, end = m.index + m[0].length;
    if (isValidCalendarDate(y ?? 2024, mo, d1) && isValidCalendarDate(y ?? 2024, mo, d2) && mark(m.index, end)) {
      const yPart = y !== undefined ? { year: y } : {};
      out.push({ start: m.index, end, alternatives: [{ ...yPart, month: mo, day: d1 }] }, { start: m.index, end, alternatives: [{ ...yPart, month: mo, day: d2 }] });
    }
  }
  for (const m of text.matchAll(SHARED_CJK_RANGE_RE)) {
    const y = m[1] ? Number(m[1]) : undefined, mo = Number(m[2]), d1 = Number(m[3]), d2 = Number(m[4]), end = m.index + m[0].length;
    if (isValidCalendarDate(y ?? 2024, mo, d1) && isValidCalendarDate(y ?? 2024, mo, d2) && mark(m.index, end)) {
      const yPart = y !== undefined ? { year: y } : {};
      out.push({ start: m.index, end, alternatives: [{ ...yPart, month: mo, day: d1 }] }, { start: m.index, end, alternatives: [{ ...yPart, month: mo, day: d2 }] });
    }
  }
  for (const m of text.matchAll(/(?<!\d)(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?!\d)/gu)) {
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]), end = m.index + m[0].length;
    if (isValidCalendarDate(y, mo, d) && mark(m.index, end)) out.push({ start: m.index, end, alternatives: [{ year: y, month: mo, day: d }] });
  }
  for (const m of text.matchAll(new RegExp(`\\b${MONTH_PAT}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:(?:\\s*,\\s*|\\s+)(\\d{4}))?\\b`, "giu"))) {
    const mo = MONTHS[m[1]!.toLowerCase()]!, d = Number(m[2]), y = m[3] ? Number(m[3]) : undefined, end = m.index + m[0].length;
    if (isValidCalendarDate(y ?? 2024, mo, d) && mark(m.index, end)) out.push({ start: m.index, end, alternatives: [{ ...(y !== undefined ? { year: y } : {}), month: mo, day: d }] });
  }
  for (const m of text.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_PAT}\\.?(?:(?:\\s*,\\s*|\\s+)(\\d{4}))?\\b`, "giu"))) {
    const d = Number(m[1]), mo = MONTHS[m[2]!.toLowerCase()]!, y = m[3] ? Number(m[3]) : undefined, end = m.index + m[0].length;
    if (isValidCalendarDate(y ?? 2024, mo, d) && mark(m.index, end)) out.push({ start: m.index, end, alternatives: [{ ...(y !== undefined ? { year: y } : {}), month: mo, day: d }] });
  }
  for (const m of text.matchAll(/(?:(\d{4})\s*年\s*)?(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/gu)) {
    const y = m[1] ? Number(m[1]) : undefined, mo = Number(m[2]), d = Number(m[3]), end = m.index + m[0].length;
    if (isValidCalendarDate(y ?? 2024, mo, d) && mark(m.index, end)) out.push({ start: m.index, end, alternatives: [{ ...(y !== undefined ? { year: y } : {}), month: mo, day: d }] });
  }
  for (const m of text.matchAll(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?![\d/])/gu)) {
    const end = m.index + m[0].length;
    if (!mark(m.index, end)) continue;
    const rawY = m[3] ? Number(m[3]) : undefined;
    const y = rawY !== undefined ? (rawY < 100 ? 2000 + rawY : rawY) : undefined;
    const a = Number(m[1]), b = Number(m[2]);
    const alts: CalendarDateMatch[] = [];
    if (isValidCalendarDate(y ?? 2024, a, b)) alts.push({ ...(y !== undefined ? { year: y } : {}), month: a, day: b });
    if (a !== b && isValidCalendarDate(y ?? 2024, b, a)) alts.push({ ...(y !== undefined ? { year: y } : {}), month: b, day: a });
    if (alts.length > 0) out.push({ start: m.index, end, alternatives: alts });
  }
  return out.sort((x, y) => x.start - y.start);
}

function hasClippedSpanTemporalToken(fullSpanText: string, quoteStart: number, quoteEnd: number): boolean {
  const splits = (s: number, e: number): boolean => quoteStart < e && quoteEnd > s && !(quoteStart <= s && e <= quoteEnd);
  const spanDates = extractExplicitDates(fullSpanText);
  if (spanDates.some((d) => splits(d.start, d.end))) return true;
  for (let i = 0; i + 1 < spanDates.length; i += 1) {
    const left = spanDates[i]!, right = spanDates[i + 1]!;
    if (left.start === right.start && left.end === right.end) continue;
    const between = fullSpanText.slice(left.end, right.start);
    const isConnectedRange = DIRECT_RANGE_CONNECTOR_RE.test(between) ||
      (AND_CONNECTOR_RE.test(between) && RANGE_PREFIX_RE.test(fullSpanText.slice(Math.max(0, left.start - 24), left.start)));
    if (isConnectedRange && splits(left.start, right.end)) return true;
  }
  const spanClocks = extractClockWitnessSpecs(fullSpanText);
  if (spanClocks.some((c) => splits(c.start, c.end))) return true;
  for (let i = 0; i + 1 < spanClocks.length; i += 1) {
    const left = spanClocks[i]!, right = spanClocks[i + 1]!;
    const between = fullSpanText.slice(left.end, right.start);
    const isConnectedClock = DIRECT_RANGE_CONNECTOR_RE.test(between) ||
      (AND_CONNECTOR_RE.test(between) && RANGE_PREFIX_RE.test(fullSpanText.slice(Math.max(0, left.start - 24), left.start)));
    if (isConnectedClock && splits(left.start, right.end)) return true;
  }
  return false;
}

function candidateIsoDaysForMatch(m: CalendarDateMatch, minDay: string, maxDay: string, recYear: number | undefined): string[] {
  if (m.year !== undefined) {
    const iso = isValidCalendarDate(m.year, m.month, m.day) ? formatDay(m.year, m.month, m.day) : undefined;
    return iso !== undefined && iso >= minDay && iso <= maxDay ? [iso] : [];
  }
  const out: string[] = [];
  for (let y = Number(minDay.slice(0, 4)); y <= Number(maxDay.slice(0, 4)); y += 1) {
    if (recYear !== undefined && Math.abs(y - recYear) > 1) continue;
    if (isValidCalendarDate(y, m.month, m.day)) {
      const iso = formatDay(y, m.month, m.day);
      if (iso >= minDay && iso <= maxDay) out.push(iso);
    }
  }
  return out;
}

function explicitOccurrencesMatchBounds(
  occurrences: readonly CalendarDateOccurrence[], minDay: string, maxDay: string, recYear: number | undefined
): boolean {
  const perOcc = occurrences.map((o) => [...new Set(o.alternatives.flatMap((m) => candidateIsoDaysForMatch(m, minDay, maxDay, recYear)))]);
  if (perOcc.some((days) => days.length === 0)) return false;
  if (perOcc.length === 1) return minDay === maxDay && perOcc[0]!.includes(minDay);
  if (minDay === maxDay) return perOcc.every((days) => days.includes(minDay));
  return perOcc.some((days, i) => days.includes(minDay) && perOcc.some((other, j) => j !== i && other.includes(maxDay)));
}

function parseBoundedCount(raw: string): number | undefined {
  const ungrouped = raw.replace(/,/gu, "");
  if (/^\d+$/u.test(ungrouped)) {
    const n = Number(ungrouped);
    return Number.isSafeInteger(n) && n >= 0 && n <= 36_500 ? n : undefined;
  }
  const low = raw.toLowerCase();
  return Object.hasOwn(NUM_WORDS, low) ? NUM_WORDS[low] : undefined;
}

function containedInWindow(minDay: string, maxDay: string, spanDays: number, recDay: string, lo: number, hi: number, minSpanDays: number): boolean {
  const wMin = addDaysToIsoDay(recDay, lo), wMax = addDaysToIsoDay(recDay, hi);
  return wMin !== undefined && wMax !== undefined && minDay >= wMin && maxDay <= wMax && spanDays >= minSpanDays;
}

function relativeUnitMatches(signQty: number, unit: string, bounds: Readonly<{ minDay: string; maxDay: string; spanDays: number }>, recDay: string, strictMode: boolean): boolean {
  if (unit.startsWith("day") || unit === "天") return containedInWindow(bounds.minDay, bounds.maxDay, bounds.spanDays, recDay, signQty, signQty, 0);
  if (unit.startsWith("week") || unit === "周" || unit === "星期") {
    return containedInWindow(bounds.minDay, bounds.maxDay, bounds.spanDays, recDay, signQty * 7 - 6, signQty * 7 + 6, strictMode ? 6 : 0);
  }
  if (unit.startsWith("month") || unit === "月") {
    return containedInWindow(bounds.minDay, bounds.maxDay, bounds.spanDays, recDay, signQty * 30 - 20, signQty * 30 + 20, strictMode ? 27 : 0);
  }
  const y = Number(recDay.slice(0, 4)) + signQty;
  if (!Number.isInteger(y) || y < 0 || y > 9999) return false;
  const yMin = formatDay(y, 1, 1), yMax = formatDay(y, 12, 31);
  return strictMode ? bounds.minDay === yMin && bounds.maxDay === yMax : bounds.minDay >= yMin && bounds.maxDay <= yMax;
}

function matchRelativeWitness(
  witnessText: string, bounds: Readonly<{ minDay: string; maxDay: string; spanDays: number }>, recDay: string | undefined, strictMode: boolean
): Readonly<{ matched: boolean; usedRanges: ReadonlyArray<readonly [number, number]> }> {
  const lower = witnessText.toLowerCase();
  const inDays = new RegExp(`\\bin\\s+${EN_COUNT_PAT}\\s+(day|days)\\b`, "iu").exec(witnessText);
  if (inDays) {
    const qty = parseBoundedCount(inDays[1]!);
    const ok = qty !== undefined && (recDay === undefined ? !strictMode : relativeUnitMatches(qty, "day", bounds, recDay, strictMode));
    return { matched: ok, usedRanges: ok ? [[inDays.index, inDays.index + inDays[0].length]] : [] };
  }
  const enAgo = new RegExp(`${EN_COUNT_PAT}\\s+(day|days|week|weeks|month|months|year|years)\\s+(ago|later)\\b`, "iu").exec(witnessText);
  if (enAgo) {
    const qty = parseBoundedCount(enAgo[1]!);
    const ok = qty !== undefined && (recDay === undefined ? !strictMode : relativeUnitMatches((enAgo[3]!.toLowerCase() === "ago" ? -1 : 1) * qty, enAgo[2]!.toLowerCase(), bounds, recDay, strictMode));
    return { matched: ok, usedRanges: ok ? [[enAgo.index, enAgo.index + enAgo[0].length]] : [] };
  }
  const cjkAgo = new RegExp(`${CJK_COUNT_PAT}\\s*(?:个|個)?\\s*(天|周|星期|月|年)(前|后|後)`, "u").exec(witnessText);
  if (cjkAgo) {
    const qty = parseBoundedCount(cjkAgo[1]!);
    const ok = qty !== undefined && (recDay === undefined ? !strictMode : relativeUnitMatches((cjkAgo[3] === "前" ? -1 : 1) * qty, cjkAgo[2]!, bounds, recDay, strictMode));
    return { matched: ok, usedRanges: ok ? [[cjkAgo.index, cjkAgo.index + cjkAgo[0].length]] : [] };
  }
  if (recDay === undefined) return { matched: !strictMode, usedRanges: [] };
  const exact = (delta: number): Readonly<{ matched: boolean; usedRanges: readonly [] }> => ({
    matched: containedInWindow(bounds.minDay, bounds.maxDay, bounds.spanDays, recDay, delta, delta, 0), usedRanges: []
  });
  if (/(?:\bday\s+before\s+yesterday\b|前天)/u.test(lower)) return exact(-2);
  if (/(?:\bday\s+after\s+tomorrow\b|后天)/u.test(lower)) return exact(2);
  if (/(?:\btoday\b|\btonight\b|\bthis\s+(?:morning|afternoon|evening)\b|今天|今日|本日)/u.test(lower)) return exact(0);
  if (/(?:\byesterday\b|\blast\s+night\b|昨天|昨日)/u.test(lower)) return exact(-1);
  if (/(?:\btomorrow\b|明天|明日)/u.test(lower)) return exact(1);
  if (/(?:\blast\s+week\b|上周|上星期)/u.test(lower)) return { matched: containedInWindow(bounds.minDay, bounds.maxDay, bounds.spanDays, recDay, -14, -1, strictMode ? 6 : 0), usedRanges: [] };
  if (/(?:\bnext\s+week\b|下周|下星期)/u.test(lower)) return { matched: containedInWindow(bounds.minDay, bounds.maxDay, bounds.spanDays, recDay, 1, 14, strictMode ? 6 : 0), usedRanges: [] };
  if (/(?:\bthis\s+week\b|本周|这周)/u.test(lower)) return { matched: containedInWindow(bounds.minDay, bounds.maxDay, bounds.spanDays, recDay, -6, 6, strictMode ? 6 : 0), usedRanges: [] };
  if (/\blast\s+weekend\b/u.test(lower)) return { matched: containedInWindow(bounds.minDay, bounds.maxDay, bounds.spanDays, recDay, -10, -1, strictMode ? 1 : 0), usedRanges: [] };
  if (/\b(?:next|this)\s+weekend\b/u.test(lower)) return { matched: containedInWindow(bounds.minDay, bounds.maxDay, bounds.spanDays, recDay, 0, 10, strictMode ? 1 : 0), usedRanges: [] };
  if (/(?:\blast\s+month\b|上个月)/u.test(lower)) return { matched: containedInWindow(bounds.minDay, bounds.maxDay, bounds.spanDays, recDay, -62, -1, strictMode ? 27 : 0), usedRanges: [] };
  if (/(?:\bnext\s+month\b|下个月)/u.test(lower)) return { matched: containedInWindow(bounds.minDay, bounds.maxDay, bounds.spanDays, recDay, 1, 62, strictMode ? 27 : 0), usedRanges: [] };
  if (/\bthis\s+month\b/u.test(lower)) return { matched: containedInWindow(bounds.minDay, bounds.maxDay, bounds.spanDays, recDay, -31, 31, strictMode ? 27 : 0), usedRanges: [] };
  if (/(?:\blast\s+year\b|去年)/u.test(lower)) return { matched: relativeUnitMatches(-1, "year", bounds, recDay, strictMode), usedRanges: [] };
  if (/(?:\bnext\s+year\b|明年)/u.test(lower)) return { matched: relativeUnitMatches(1, "year", bounds, recDay, strictMode), usedRanges: [] };
  if (/\bthis\s+year\b/u.test(lower)) return { matched: relativeUnitMatches(0, "year", bounds, recDay, strictMode), usedRanges: [] };
  const enWd = /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\b/iu.exec(lower);
  const cjkWd = /(?:星期|礼拜|周)([一二三四五六日天])/u.exec(witnessText);
  const targetWd = enWd ? WEEKDAYS[enWd[1]!.toLowerCase()] : (cjkWd ? CJK_WEEKDAYS[cjkWd[1]!] : undefined);
  const wdOk = targetWd !== undefined && bounds.minDay === bounds.maxDay &&
    containedInWindow(bounds.minDay, bounds.maxDay, bounds.spanDays, recDay, -28, 28, 0) &&
    new Date(Date.parse(`${bounds.minDay}T00:00:00.000Z`)).getUTCDay() === targetWd;
  return { matched: wdOk, usedRanges: [] };
}

/** Returns true for imprecise multi-day witnesses (fuzzy weeks/months/years or calendar month/year without a day). */
export function isFuzzyMultiDayRelativeWitness(witnessText: string): boolean {
  if (extractExplicitDates(witnessText).length > 0 || EXACT_DAY_OR_WEEKDAY_RE.test(witnessText)) return false;
  return FUZZY_MULTIDAY_RE.test(witnessText) || MONTH_YEAR_RE.test(witnessText) || CJK_MONTH_YEAR_RE.test(witnessText) || YEAR_ONLY_RE.test(witnessText);
}

/** Validates temporal witness against interval bounds, clock precision, and range context, returning ONLY the ranges that established the interval. */
export function resolveGroundedTemporalWitness(params: Readonly<{
  witnessText: string; fullSpanText: string; quoteOffsetRange?: readonly [number, number];
  startIso: string; endIso: string; recordedAt: string | undefined; strictProposalMode: boolean; enforceRelativeAndAnchor: boolean;
}>): Readonly<{ supported: boolean; usedSpanRanges: ReadonlyArray<readonly [number, number]> }> {
  const { witnessText, fullSpanText, quoteOffsetRange, startIso, endIso, recordedAt, strictProposalMode, enforceRelativeAndAnchor } = params;
  const fail = { supported: false, usedSpanRanges: [] as const };
  const bounds = parseIsoDayBounds(startIso, endIso);
  if (!bounds) return fail;
  if (quoteOffsetRange !== undefined && hasClippedSpanTemporalToken(fullSpanText, quoteOffsetRange[0], quoteOffsetRange[1])) {
    return fail;
  }
  const baseOffset = quoteOffsetRange?.[0] ?? 0;
  const fullClocks = extractClockWitnessSpecs(fullSpanText);
  const clocks = quoteOffsetRange === undefined
    ? fullClocks
    : fullClocks.filter((c) => quoteOffsetRange[0] <= c.start && c.end <= quoteOffsetRange[1]);
  const clockRanges: Array<readonly [number, number]> = [];
  if (enforceRelativeAndAnchor && !isFullUtcCalendarDayInterval(startIso, endIso)) {
    const startClock = findMatchingClockWitness(startIso, clocks);
    const endClock = findMatchingClockWitness(endIso, clocks);
    if (startClock === undefined || endClock === undefined) return fail;
    clockRanges.push([startClock.start, startClock.end], [endClock.start, endClock.end]);
  }
  const normRec = recordedAt !== undefined ? normalizeObservationInstantToUtc(recordedAt) : undefined;
  const recDay = normRec !== undefined ? normRec.slice(0, 10) : undefined;
  const recYear = recDay !== undefined ? Number(recDay.slice(0, 4)) : undefined;
  const explicitDates = extractExplicitDates(witnessText);
  if (explicitDates.length >= 1) {
    if (!explicitOccurrencesMatchBounds(explicitDates, bounds.minDay, bounds.maxDay, recYear)) return fail;
    return { supported: true, usedSpanRanges: [...explicitDates.map((o) => [baseOffset + o.start, baseOffset + o.end] as const), ...clockRanges] };
  }
  if (!enforceRelativeAndAnchor) return { supported: true, usedSpanRanges: clockRanges };
  const myMatch = MONTH_YEAR_RE.exec(witnessText) ?? CJK_MONTH_YEAR_RE.exec(witnessText);
  if (myMatch) {
    const isCjk = /^\d{4}/u.test(myMatch[0]);
    const y = Number(isCjk ? myMatch[1] : myMatch[2]), mo = isCjk ? Number(myMatch[2]) : MONTHS[myMatch[1]!.toLowerCase()]!;
    if (mo >= 1 && mo <= 12) {
      const mMin = formatDay(y, mo, 1), mMax = formatDay(y, mo, daysInUtcMonth(y, mo));
      const ok = strictProposalMode ? bounds.minDay === mMin && bounds.maxDay === mMax : bounds.minDay >= mMin && bounds.maxDay <= mMax;
      return ok ? { supported: true, usedSpanRanges: [[baseOffset + myMatch.index, baseOffset + myMatch.index + myMatch[0].length], ...clockRanges] } : fail;
    }
  }
  const yearOnly = YEAR_ONLY_RE.exec(witnessText);
  if (yearOnly) {
    const yMin = `${yearOnly[1]!}-01-01`, yMax = `${yearOnly[1]!}-12-31`;
    const ok = strictProposalMode ? bounds.minDay === yMin && bounds.maxDay === yMax : bounds.minDay >= yMin && bounds.maxDay <= yMax;
    return ok ? { supported: true, usedSpanRanges: [[baseOffset + yearOnly.index, baseOffset + yearOnly.index + yearOnly[0].length], ...clockRanges] } : fail;
  }
  if (!RELATIVE_TEMPORAL_HINT_RE.test(witnessText)) return fail;
  if (strictProposalMode && isFuzzyMultiDayRelativeWitness(witnessText) && bounds.spanDays < 1) return fail;
  const rel = matchRelativeWitness(witnessText, bounds, recDay, strictProposalMode);
  if (!rel.matched) return fail;
  return { supported: true, usedSpanRanges: [...rel.usedRanges.map(([s, e]) => [baseOffset + s, baseOffset + e] as const), ...clockRanges] };
}
