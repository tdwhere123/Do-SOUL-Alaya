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
const RELATIVE_HINT_RE =
  /(?:\b(?:today|tonight|yesterday|tomorrow|ago|later|last\s+(?:week|month|year|night|weekend)|next\s+(?:week|month|year|weekend)|this\s+(?:week|month|year|morning|afternoon|evening|weekend)|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\b|今天|今日|昨天|昨日|明天|明日|前天|后天|上周|下周|本周|这周|上个月|下个月|去年|明年|天前|天后|周前|(?:星期|礼拜|周)[一二三四五六日天])/iu;
const FUZZY_MULTIDAY_RE =
  /(?:\b(?:last|next|this)\s+(?:week|month|year|weekend)\b|\b(?:\d+|[a-z]+)\s+(?:week|weeks|month|months|year|years)\s+(?:ago|later)\b|上周|下周|本周|这周|上个月|下个月|去年|明年|(?:\d+|[一两兩二三四五六七八九十]+)\s*(?:个|個)?\s*(?:周|星期|月|年)(?:前|后|後))/iu;
const EXACT_DAY_OR_WEEKDAY_RE =
  /(?:\b(?:today|tonight|yesterday|tomorrow|last\s+night|this\s+(?:morning|afternoon|evening)|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\b|\b(?:\d+|[a-z]+)\s+(?:day|days)\s+(?:ago|later)\b|今天|今日|昨天|昨日|明天|明日|前天|后天|天(?:前|后|後)|(?:星期|礼拜|周)[一二三四五六日天])/iu;

type CalendarDateMatch = Readonly<{ year?: number; month: number; day: number }>;

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

const formatDay = (y: number, mo: number, d: number): string =>
  `${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

const addDaysToDay = (dayStr: string, deltaDays: number): string =>
  new Date(Date.parse(`${dayStr}T00:00:00.000Z`) + deltaDays * 86_400_000).toISOString().slice(0, 10);

const intervalsOverlap = (aMin: string, aMax: string, bMin: string, bMax: string): boolean => aMin <= bMax && bMin <= aMax;

function parseIsoDayBounds(startIso: string, endIso: string): Readonly<{ minDay: string; maxDay: string }> | undefined {
  const sMs = Date.parse(startIso), eMs = Date.parse(endIso);
  if (!Number.isFinite(sMs) || !Number.isFinite(eMs)) return undefined;
  const days = [new Date(Math.min(sMs, eMs)).toISOString().slice(0, 10), new Date(Math.max(sMs, eMs)).toISOString().slice(0, 10)];
  for (const raw of [startIso, endIso]) {
    const m = /^(\d{4}-\d{2}-\d{2})/u.exec(raw.trim());
    if (m) days.push(m[1]!);
  }
  days.sort();
  return { minDay: days[0]!, maxDay: days[days.length - 1]! };
}

function extractExplicitDates(text: string): CalendarDateMatch[] {
  const out: CalendarDateMatch[] = [];
  const covered: Array<readonly [number, number]> = [];
  const mark = (start: number, end: number): boolean =>
    covered.some(([a, b]) => start < b && end > a) ? false : (covered.push([start, end]), true);
  for (const m of text.matchAll(/(?<!\d)(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?!\d)/gu)) {
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    if (isValidCalendarDate(y, mo, d) && mark(m.index, m.index + m[0].length)) out.push({ year: y, month: mo, day: d });
  }
  for (const m of text.matchAll(new RegExp(`\\b${MONTH_PAT}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:(?:\\s*,\\s*|\\s+)(\\d{4}))?\\b`, "giu"))) {
    const mo = MONTHS[m[1]!.toLowerCase()]!, d = Number(m[2]), y = m[3] ? Number(m[3]) : undefined;
    if (isValidCalendarDate(y ?? 2024, mo, d) && mark(m.index, m.index + m[0].length)) out.push({ ...(y !== undefined ? { year: y } : {}), month: mo, day: d });
  }
  for (const m of text.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_PAT}(?:(?:\\s*,\\s*|\\s+)(\\d{4}))?\\b`, "giu"))) {
    const d = Number(m[1]), mo = MONTHS[m[2]!.toLowerCase()]!, y = m[3] ? Number(m[3]) : undefined;
    if (isValidCalendarDate(y ?? 2024, mo, d) && mark(m.index, m.index + m[0].length)) out.push({ ...(y !== undefined ? { year: y } : {}), month: mo, day: d });
  }
  for (const m of text.matchAll(/(?:(\d{4})\s*年\s*)?(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/gu)) {
    const y = m[1] ? Number(m[1]) : undefined, mo = Number(m[2]), d = Number(m[3]);
    if (isValidCalendarDate(y ?? 2024, mo, d) && mark(m.index, m.index + m[0].length)) out.push({ ...(y !== undefined ? { year: y } : {}), month: mo, day: d });
  }
  for (const m of text.matchAll(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?![\d/])/gu)) {
    if (!mark(m.index, m.index + m[0].length)) continue;
    const rawY = m[3] ? Number(m[3]) : undefined;
    const y = rawY !== undefined ? (rawY < 100 ? 2000 + rawY : rawY) : undefined;
    const a = Number(m[1]), b = Number(m[2]);
    if (isValidCalendarDate(y ?? 2024, a, b)) out.push({ ...(y !== undefined ? { year: y } : {}), month: a, day: b });
    if (a !== b && isValidCalendarDate(y ?? 2024, b, a)) out.push({ ...(y !== undefined ? { year: y } : {}), month: b, day: a });
  }
  return out;
}

function dateMatchesBounds(m: CalendarDateMatch, minDay: string, maxDay: string, recYear: number | undefined): boolean {
  if (m.year !== undefined) {
    if (!isValidCalendarDate(m.year, m.month, m.day)) return false;
    const iso = formatDay(m.year, m.month, m.day);
    return iso >= minDay && iso <= maxDay;
  }
  for (let y = Number(minDay.slice(0, 4)); y <= Number(maxDay.slice(0, 4)); y += 1) {
    if (recYear !== undefined && Math.abs(y - recYear) > 1) continue;
    if (isValidCalendarDate(y, m.month, m.day)) {
      const iso = formatDay(y, m.month, m.day);
      if (iso >= minDay && iso <= maxDay) return true;
    }
  }
  return false;
}

const parseSmallNum = (raw: string): number | undefined =>
  Number.isInteger(Number(raw)) && Number(raw) >= 0 ? Number(raw) : NUM_WORDS[raw.toLowerCase()];

function relativeUnitMatches(signQty: number, unit: string, minDay: string, maxDay: string, recDay: string): boolean {
  const win = (lo: number, hi: number): boolean => intervalsOverlap(minDay, maxDay, addDaysToDay(recDay, lo), addDaysToDay(recDay, hi));
  if (unit.startsWith("day") || unit === "天") return win(signQty - 1, signQty + 1);
  if (unit.startsWith("week") || unit === "周" || unit === "星期") return win(signQty * 7 - 6, signQty * 7 + 6);
  if (unit.startsWith("month") || unit === "月") return win(signQty * 30 - 15, signQty * 30 + 15);
  return win(signQty * 365 - 60, signQty * 365 + 60);
}

function relativeWitnessMatchesRecordedAt(witnessText: string, minDay: string, maxDay: string, recDay: string): boolean {
  const lower = witnessText.toLowerCase();
  const win = (lo: number, hi: number): boolean => intervalsOverlap(minDay, maxDay, addDaysToDay(recDay, lo), addDaysToDay(recDay, hi));
  if (/\b(?:today|tonight)\b|今天|今日/u.test(lower)) return win(-1, 1);
  if (/\byesterday\b|昨天|昨日/u.test(lower)) return win(-2, 0);
  if (/\btomorrow\b|明天|明日/u.test(lower)) return win(0, 2);
  if (/前天/u.test(lower)) return win(-3, -1);
  if (/后天/u.test(lower)) return win(1, 3);
  const enAgo = /(\d+|[a-z]+)\s+(day|days|week|weeks|month|months|year|years)\s+(ago|later)/iu.exec(lower);
  if (enAgo) {
    const qty = parseSmallNum(enAgo[1]!);
    if (qty !== undefined) return relativeUnitMatches((enAgo[3]!.toLowerCase() === "ago" ? -1 : 1) * qty, enAgo[2]!.toLowerCase(), minDay, maxDay, recDay);
  }
  const cjkAgo = /(\d+|[一两兩二三四五六七八九十]+)\s*(?:个|個)?\s*(天|周|星期|月|年)(前|后|後)/u.exec(witnessText);
  if (cjkAgo) {
    const qty = parseSmallNum(cjkAgo[1]!);
    if (qty !== undefined) return relativeUnitMatches((cjkAgo[3] === "前" ? -1 : 1) * qty, cjkAgo[2]!, minDay, maxDay, recDay);
  }
  if (/\blast\s+week\b|上周/u.test(lower)) return win(-14, 0);
  if (/\bnext\s+week\b|下周/u.test(lower)) return win(0, 14);
  if (/\bthis\s+week\b|本周|这周/u.test(lower)) return win(-7, 7);
  if (/\blast\s+month\b|上个月/u.test(lower)) return win(-62, 0);
  if (/\bnext\s+month\b|下个月/u.test(lower)) return win(0, 62);
  if (/\blast\s+year\b|去年/u.test(lower)) { const y = String(Number(recDay.slice(0, 4)) - 1); return intervalsOverlap(minDay, maxDay, `${y}-01-01`, `${y}-12-31`); }
  if (/\bnext\s+year\b|明年/u.test(lower)) { const y = String(Number(recDay.slice(0, 4)) + 1); return intervalsOverlap(minDay, maxDay, `${y}-01-01`, `${y}-12-31`); }
  const enWd = /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\b/iu.exec(lower);
  const cjkWd = /(?:星期|礼拜|周)([一二三四五六日天])/u.exec(witnessText);
  const targetWd = enWd ? WEEKDAYS[enWd[1]!.toLowerCase()] : (cjkWd ? CJK_WEEKDAYS[cjkWd[1]!] : undefined);
  if (targetWd === undefined) return true;
  const spanDays = Math.round((Date.parse(`${maxDay}T00:00:00.000Z`) - Date.parse(`${minDay}T00:00:00.000Z`)) / 86_400_000);
  for (let i = 0; i <= Math.min(7, Math.max(0, spanDays)); i += 1) {
    if (new Date(Date.parse(`${minDay}T00:00:00.000Z`) + i * 86_400_000).getUTCDay() === targetWd) return true;
  }
  return false;
}

/** Returns true for imprecise multi-day relative spans (e.g. "last week") lacking a specific calendar date or weekday. */
export function isFuzzyMultiDayRelativeWitness(witnessText: string): boolean {
  return extractExplicitDates(witnessText).length === 0 && !EXACT_DAY_OR_WEEKDAY_RE.test(witnessText) && FUZZY_MULTIDAY_RE.test(witnessText);
}

/** Validates that a temporal witness text coheres with the proposed interval and anchor timestamp. */
export function temporalWitnessSupportsInterval(
  witnessText: string, startIso: string, endIso: string,
  recordedAt: string | undefined, strictProposalMode: boolean, enforceRelativeAndAnchor: boolean
): boolean {
  const bounds = parseIsoDayBounds(startIso, endIso);
  if (!bounds) return false;
  const recMs = recordedAt !== undefined ? Date.parse(recordedAt) : Number.NaN;
  const recDay = Number.isFinite(recMs) ? new Date(recMs).toISOString().slice(0, 10) : undefined;
  const explicitDates = extractExplicitDates(witnessText);
  if (explicitDates.length > 0) {
    return explicitDates.some((m) => dateMatchesBounds(m, bounds.minDay, bounds.maxDay, recDay !== undefined ? Number(recDay.slice(0, 4)) : undefined));
  }
  if (!enforceRelativeAndAnchor) return true;
  const myMatch = new RegExp(`\\b${MONTH_PAT}\\s+(\\d{4})\\b`, "iu").exec(witnessText) ?? /(\d{4})\s*年\s*(\d{1,2})\s*月/u.exec(witnessText);
  if (myMatch) {
    const isCjk = /^\d{4}/u.test(myMatch[0]);
    const y = Number(isCjk ? myMatch[1] : myMatch[2]), mo = isCjk ? Number(myMatch[2]) : MONTHS[myMatch[1]!.toLowerCase()]!;
    if (mo >= 1 && mo <= 12) {
      const ym = `${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}`;
      return intervalsOverlap(bounds.minDay.slice(0, 7), bounds.maxDay.slice(0, 7), ym, ym);
    }
  }
  const yearOnly = /\b((?:19|20)\d{2})\b/u.exec(witnessText);
  if (yearOnly) return intervalsOverlap(bounds.minDay.slice(0, 4), bounds.maxDay.slice(0, 4), yearOnly[1]!, yearOnly[1]!);
  if (!RELATIVE_HINT_RE.test(witnessText)) return false;
  if (strictProposalMode && isFuzzyMultiDayRelativeWitness(witnessText) && bounds.minDay >= bounds.maxDay) return false;
  return recDay === undefined ? !strictProposalMode : relativeWitnessMatchesRecordedAt(witnessText, bounds.minDay, bounds.maxDay, recDay);
}
