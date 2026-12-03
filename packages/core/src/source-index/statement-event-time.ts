import { calendarLiteralPattern, parseAbsoluteTemporalWindow, resolveRelativeTemporalWindow,
  type RelativeTemporalTerm } from "@do-soul/alaya-graph-algorithms";

type RelativeTemporalUnit = Extract<RelativeTemporalTerm, { kind: "offset" }>["unit"];

const unitOffset = (unit: RelativeTemporalUnit, amount: number): RelativeTemporalTerm => ({ kind: "offset", unit, amount });
const dayOffset = (amount: number): RelativeTemporalTerm => unitOffset("day", amount);

const ENGLISH_MONTH_SOURCE =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";

const RELATIVE_COUNT_SOURCE =
  "(?:(?:a\\s+)?couple\\s+of|an?|\\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)";

const TEMPORAL_TERM_PATTERN = new RegExp([
  String.raw`\b${ENGLISH_MONTH_SOURCE}\.?\s+\d{4}\b`,
  String.raw`\b(?:in\s+(?:the\s+month\s+of\s+)?|(?:the\s+)?month\s+of\s+)${ENGLISH_MONTH_SOURCE}\b(?!\s+\d{4}\b)`,
  String.raw`\b(?:today|yesterday|tomorrow|tonight|last\s+(?:week|month|year)|next\s+(?:week|month|year)|this\s+(?:week|month|year)|(?:last|this|next)\s+(?:spring|summer|autumn|fall|winter|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|(?:past|last)\s+${RELATIVE_COUNT_SOURCE}\s+(?:days?|weeks?|months?|years?)|${RELATIVE_COUNT_SOURCE}\s+(?:days?|weeks?|months?|years?)\s+ago)\b`,
  String.raw`(?:昨天|今天|明天|今晚|上周|上个月|去年|下周|下个月|明年|今年|\d{1,3}(?:天|周|个月|年)前)`,
  String.raw`\b(?:in|during|since|until)\s+\d{4}\b(?![-/\d])`
].join("|"), "giu");

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
  seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12
};

const MONTH_INDEX: Readonly<Record<string, number>> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11
};

const WEEKDAY_INDEX: Readonly<Record<string, number>> = {
  monday: 0, tuesday: 1, wednesday: 2, thursday: 3,
  friday: 4, saturday: 5, sunday: 6
};

const SEASON_START_MONTH0: Readonly<Record<string, number>> = {
  spring: 2,
  summer: 5,
  autumn: 8,
  fall: 8,
  winter: 11
};

const FIXED_RELATIVE_TERMS: ReadonlyMap<string, RelativeTemporalTerm> = new Map([
  ["today", dayOffset(0)], ["今天", dayOffset(0)],
  ["yesterday", dayOffset(-1)], ["昨天", dayOffset(-1)],
  ["tomorrow", dayOffset(1)], ["明天", dayOffset(1)],
  ["tonight", dayOffset(0)], ["今晚", dayOffset(0)],
  ["this week", unitOffset("week", 0)],
  ["last week", unitOffset("week", -1)], ["上周", unitOffset("week", -1)],
  ["next week", unitOffset("week", 1)], ["下周", unitOffset("week", 1)],
  ["this month", unitOffset("month", 0)],
  ["last month", unitOffset("month", -1)], ["上个月", unitOffset("month", -1)],
  ["next month", unitOffset("month", 1)], ["下个月", unitOffset("month", 1)],
  ["this year", unitOffset("year", 0)], ["今年", unitOffset("year", 0)],
  ["last year", unitOffset("year", -1)], ["去年", unitOffset("year", -1)],
  ["next year", unitOffset("year", 1)], ["明年", unitOffset("year", 1)]
]);

function parseRelativeTemporalTerm(raw: string): RelativeTemporalTerm | null {
  const normalized = raw.trim().replace(/\s+/gu, " ").toLowerCase();
  return FIXED_RELATIVE_TERMS.get(normalized)
    ?? parseAgoTerm(normalized)
    ?? parseLookbackTerm(normalized)
    ?? parseNamedMonthTerm(normalized)
    ?? parseSeasonTerm(normalized)
    ?? parseWeekdayTerm(normalized);
}

function parseAgoTerm(normalized: string): RelativeTemporalTerm | null {
  const match =
    /^((?:a )?couple of|an?|\d{1,3}|[a-z]+) (days?|weeks?|months?|years?) ago$/u.exec(normalized) ??
    /^(\d{1,3})(天|周|个月|年)前$/u.exec(normalized);
  if (match === null) {
    return null;
  }
  const unit = agoUnit(match[2]!);
  const amount = parseRelativeCount(match[1]!);
  return unit === null || amount === null ? null : unitOffset(unit, -amount);
}

function parseLookbackTerm(normalized: string): RelativeTemporalTerm | null {
  const match = /^(?:past|last) ((?:a )?couple of|an?|\d{1,3}|[a-z]+) (days?|weeks?|months?|years?)$/u
    .exec(normalized);
  if (match === null) return null;
  const unit = agoUnit(match[2]!);
  const amount = parseRelativeCount(match[1]!);
  return unit === null || amount === null || amount < 1
    ? null
    : { kind: "lookback", unit, amount };
}

function parseNamedMonthTerm(normalized: string): RelativeTemporalTerm | null {
  const match = /^(?:in (?:the month of )?|(?:the )?month of )([a-z]+)$/u.exec(normalized);
  if (match === null) return null;
  const month0 = MONTH_INDEX[match[1]!.slice(0, 3)];
  return month0 === undefined ? null : { kind: "named_month", month0 };
}

function parseRelativeCount(token: string): number | null {
  if (/^\d{1,3}$/u.test(token)) {
    return Number(token);
  }
  if (token === "a" || token === "an") return 1;
  if (token === "couple of" || token === "a couple of") return 2;
  return NUMBER_WORDS[token] ?? null;
}

function agoUnit(token: string): RelativeTemporalUnit | null {
  if (token === "天" || token.startsWith("day")) return "day";
  if (token === "周" || token.startsWith("week")) return "week";
  if (token === "个月" || token.startsWith("month")) return "month";
  if (token === "年" || token.startsWith("year")) return "year";
  return null;
}

function parseSeasonTerm(normalized: string): RelativeTemporalTerm | null {
  const match = /^(last|this|next) (spring|summer|autumn|fall|winter)$/u.exec(normalized);
  if (match === null) {
    return null;
  }
  const yearOffset = match[1] === "last" ? -1 : match[1] === "next" ? 1 : 0;
  return { kind: "season", startMonth0: SEASON_START_MONTH0[match[2]!]!, yearOffset };
}

function parseWeekdayTerm(normalized: string): RelativeTemporalTerm | null {
  const match = /^(last|this|next) (monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/u
    .exec(normalized);
  if (match === null) return null;
  return {
    kind: "weekday",
    weekday: WEEKDAY_INDEX[match[2]!]!,
    weekOffset: match[1] === "last" ? -1 : match[1] === "next" ? 1 : 0
  };
}

function parseNamedCalendarWindow(term: string) {
  const named = /^([a-z]+)\.?\s+(\d{4})$/iu.exec(term);
  if (named !== null) {
    const month0 = month(named[1]!);
    return month0 < 0 ? null : parseAbsoluteTemporalWindow(`${named[2]}-${String(month0 + 1).padStart(2, "0")}`);
  }
  const year = /^(?:in|during|since|until)\s+(\d{4})$/iu.exec(term);
  return year === null ? null : parseAbsoluteTemporalWindow(year[1]!);
}

/** Inclusive UTC civil-day interval as epoch milliseconds of each day's midnight. */
type EventDayInterval = Readonly<{ startDay: number; endDay: number }>;

const DAY_MS = 86_400_000;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = String.raw`(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)`;
const DAY = String.raw`([1-9]|[12]\d|3[01])(?:st|nd|rd|th)?`;
const DATED = [
  [new RegExp(String.raw`\b${MONTH}\.?\s+${DAY},?\s+(\d{4})\b`, "giu"), (m: RegExpMatchArray) => [+m[3]!, month(m[1]!), +m[2]!]],
  [new RegExp(String.raw`\b${DAY}\s+(?:of\s+)?${MONTH}\.?,?\s+(\d{4})\b`, "giu"), (m: RegExpMatchArray) => [+m[3]!, month(m[2]!), +m[1]!]]
] as const;
const YEARLESS = [
  [new RegExp(String.raw`\b${MONTH}\.?\s+${DAY}\b(?!,?\s*\d{4})`, "giu"), (m: RegExpMatchArray) => [month(m[1]!), +m[2]!]],
  [new RegExp(String.raw`\b${DAY}\s+of\s+${MONTH}\b`, "giu"), (m: RegExpMatchArray) => [month(m[2]!), +m[1]!]],
  [/\b(?:on|dated)\s+(1[0-2]|0?[1-9])\/([12]\d|3[01]|0?[1-9])(?![\d/])/gu, (m: RegExpMatchArray) => [+m[1]! - 1, +m[2]!]],
  [/(?<!\d|年)(\d{1,2})月(\d{1,2})[日号]/gu, (m: RegExpMatchArray) => [+m[1]! - 1, +m[2]!]]
] as const;
const WEEKDAYS = [
  [/\b(sun|mon|tues|wednes|thurs|fri|satur)day\b/giu, (m: RegExpMatchArray) => ["sun", "mon", "tues", "wednes", "thurs", "fri", "satur"].indexOf(m[1]!.toLowerCase())],
  [/(?:周|星期|礼拜)([日天一二三四五六])/gu, (m: RegExpMatchArray) => "日一二三四五六".indexOf(m[1] === "天" ? "日" : m[1]!)]
] as const;
const CJK_DIGITS: Readonly<Record<string, number>> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const CJK_RELATIVE = /([一二两三四五六七八九十]{1,3})(天|周|个月|年)前/gu;

function month(name: string): number { return MONTHS.indexOf(name.slice(0, 3).toLowerCase()); }

function cjkNumber(text: string): number | null {
  if (text === "十") return 10;
  const [tens, ones] = text.includes("十") ? text.split("十") : ["", text];
  const value = (text.includes("十") ? (tens === "" ? 1 : CJK_DIGITS[tens!] ?? NaN) * 10 : 0) + (ones === "" ? 0 : CJK_DIGITS[ones!] ?? NaN);
  return Number.isInteger(value) && value > 0 ? value : null;
}

function validDay(year: number, month0: number, day: number): number | null {
  const ms = Date.UTC(year, month0, day);
  return month0 >= 0 && month0 < 12 && new Date(ms).getUTCDate() === day ? ms : null;
}

/** Event days a statement states, read against its session day: relative terms resolve from the session,
 * dated calendar terms stand, year-less dates and bare weekdays take their latest occurrence on or
 * before the session (a report of the past). No stated time yields none; unknown is not irrelevant. */
export function statementEventIntervals(text: string, sessionDay: number): readonly EventDayInterval[] {
  const out: EventDayInterval[] = [];
  const push = (startMs: number, endMs: number) => out.push({
    startDay: Math.floor(startMs / DAY_MS) * DAY_MS, endDay: Math.floor(endMs / DAY_MS) * DAY_MS });
  const consumed = new Uint8Array(text.length);
  const overlaps = (match: RegExpMatchArray) =>
    consumed.subarray(match.index!, match.index! + match[0].length).includes(1);
  const consume = (match: RegExpMatchArray) => consumed.fill(1, match.index!, match.index! + match[0].length);
  for (const [pattern, parts] of DATED) for (const match of text.matchAll(pattern)) {
    if (overlaps(match)) continue;
    consume(match);
    const [year, month0, day] = parts(match), ms = validDay(year!, month0!, day!);
    if (ms !== null) push(ms, ms);
  }
  takeChineseSpecificity(text, sessionDay, overlaps, consume, push);
  const terms = new Set<string>();
  for (const match of text.matchAll(calendarLiteralPattern())) {
    if (overlaps(match)) continue;
    consume(match);
    const window = parseAbsoluteTemporalWindow(match[0]);
    if (window !== null) push(window.startMs, window.endMs);
  }
  for (const match of text.matchAll(TEMPORAL_TERM_PATTERN)) {
    if (overlaps(match)) continue;
    consume(match);
    const term = match[0].trim();
    if (terms.has(term) || terms.size >= 64) continue;
    terms.add(term);
    const relative = parseRelativeTemporalTerm(term.replace(/^a\s+(?=(?:day|week|month|year)s?\s+ago$)/iu, "one "));
    const window = relative === null ? parseNamedCalendarWindow(term) : resolveRelativeTemporalWindow(relative, sessionDay);
    if (window !== null) push(window.startMs, window.endMs);
  }
  const year = new Date(sessionDay).getUTCFullYear();
  for (const [pattern, parts] of YEARLESS) for (const match of text.matchAll(pattern)) {
    if (overlaps(match)) continue;
    const [month0, day] = parts(match);
    const past = [year, year - 1].map(y => validDay(y, month0!, day!)).find(ms => ms !== null && ms <= sessionDay);
    if (past !== undefined && past !== null) push(past, past);
  }
  const weekday = new Date(sessionDay).getUTCDay();
  for (const [pattern, index] of WEEKDAYS) for (const match of text.matchAll(pattern)) {
    if (overlaps(match)) continue;
    const target = index(match);
    if (target >= 0) { const ms = sessionDay - ((weekday - target + 7) % 7) * DAY_MS; push(ms, ms); }
  }
  for (const match of text.matchAll(CJK_RELATIVE)) {
    if (overlaps(match)) continue;
    const amount = cjkNumber(match[1]!), unit = match[2] === "天" ? "day" : match[2] === "周" ? "week" : match[2] === "年" ? "year" : "month";
    if (amount !== null) { const window = resolveRelativeTemporalWindow({ kind: "offset", unit, amount: -amount }, sessionDay); push(window.startMs, window.endMs); }
  }
  return out;
}

/** Most specific Chinese calendar and relative-week spans first, so a day is not eaten by its month or week. */
function takeChineseSpecificity(
  text: string, sessionDay: number,
  overlaps: (match: RegExpMatchArray) => boolean, consume: (match: RegExpMatchArray) => void,
  push: (startMs: number, endMs: number) => void
): void {
  const take = (pattern: RegExp, bind: (match: RegExpMatchArray) => void) => {
    for (const match of text.matchAll(pattern)) {
      if (overlaps(match)) continue;
      consume(match);
      bind(match);
    }
  };
  take(/(\d{4})年(\d{1,2})月(\d{1,2})[日号]/gu, match => {
    const ms = validDay(+match[1]!, +match[2]! - 1, +match[3]!);
    if (ms !== null) push(ms, ms);
  });
  take(/(\d{4})年(\d{1,2})月/gu, match => {
    const month = +match[2]!;
    if (month >= 1 && month <= 12) push(Date.UTC(+match[1]!, month - 1, 1), Date.UTC(+match[1]!, month, 0));
  });
  take(/(\d{4})年/gu, match => { push(Date.UTC(+match[1]!, 0, 1), Date.UTC(+match[1]!, 11, 31)); });
  take(/(上|下|这)(周|星期|礼拜)([日天一二三四五六])/gu, match => {
    const weekday = ("日一二三四五六".indexOf(match[3] === "天" ? "日" : match[3]!) + 6) % 7;
    const weekOffset = match[1] === "上" ? -1 : match[1] === "下" ? 1 : 0;
    const window = resolveRelativeTemporalWindow({ kind: "weekday", weekday, weekOffset }, sessionDay);
    push(window.startMs, window.endMs);
  });
  take(/(上|下|这)周/gu, match => {
    const amount = match[1] === "上" ? -1 : match[1] === "下" ? 1 : 0;
    const window = resolveRelativeTemporalWindow({ kind: "offset", unit: "week", amount }, sessionDay);
    push(window.startMs, window.endMs);
  });
}
