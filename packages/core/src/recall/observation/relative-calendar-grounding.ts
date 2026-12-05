import { normalizeObservationInstantToUtc } from "@do-soul/alaya-protocol";
import { monthIndexFromName } from "../../memory/object-keys/normalize/month-names.js";

type Granularity = "day" | "week" | "weekend" | "month" | "year";
type UnresolvedReason =
  | "missing_clock" | "no_temporal_expression" | "ambiguous_date" | "invalid_calendar_date"
  | "approximate_quantity" | "conflicting_anchors" | "yearless_unbound" | "non_exact_temporal_relation";

type CalendarInterval =
  | Readonly<{ status: "unresolved"; reason: UnresolvedReason }>
  | Readonly<{
      status: "resolved"; start_iso: string; end_iso: string; granularity: Granularity;
      anchorStartByte: number; anchorEndByte: number; verbatim_anchor: string;
    }>;

type CivilRange = Readonly<{ start: Date; end: Date; granularity: Granularity }>;
type Clock = Readonly<{ day: Date; zone: string }>;

const MONTH = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const INTEGERS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
  "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const ORDINAL_DAY = String.raw`\d{1,2}(?:st|nd|rd|th)?`;
const ISO_DAY = String.raw`\d{4}-\d{1,2}-\d{1,2}`;
const QUANTITY = String.raw`(?:a few|a couple of|(?:${TENS.join("|")})(?:[- ](?:${INTEGERS.slice(1, 10).join("|")}))?|[+-]?\d+(?:[./]\d+)?|[\p{L}-]+)`;
const QUANTITY_RANGE = String.raw`${QUANTITY}\s*(?:[-–—]|\b(?:to|or|and)\b)\s*${QUANTITY}`;
const TEMPORAL_COMPARISON = /\b(?:before|after|prior to|since|until|by|around|about|approximately|roughly|nearly|almost|earlier than|later than)\s*$/iu;
const ANCHORS = new RegExp([
  String.raw`(?<iso>${ISO_DAY})(?:\s*(?:\.\.|[–—]|\bthrough\b|\bto\b)\s*(?<isoEnd>${ISO_DAY})|[Tt]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:[Zz]|[+-]\d{2}:\d{2})?)?`,
  String.raw`(?<cjkUnbound>\d{1,2}月\d{1,2}日)`,
  String.raw`(?<cjk>\d{4})年(?:(?<cjkMonth>\d{1,2})月(?:(?<cjkDay>\d{1,2})日)?)?`,
  String.raw`(?<ambiguous>\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4})`,
  String.raw`(?<isoMonth>\d{4}-\d{2})(?![-/\d])`,
  String.raw`(?<month>${MONTH})(?:\.?\s+(?:(?<monthDay>${ORDINAL_DAY})(?:,?\s+(?<dateYear>\d{4}))?(?!\d)|(?<monthYear>\d{4})))`,
  String.raw`(?<dayFirst>${ORDINAL_DAY})\s+(?<dayMonth>${MONTH})\.?(?:,?\s+(?<dayYear>\d{4}))?`,
  String.raw`(?<shift>last|this|next)\s+(?<period>weekend|week|month|${WEEKDAYS.join("|")})`,
  String.raw`(?<day>yesterday|today|tomorrow)`,
  String.raw`(?<approx>(?:about|around|roughly|approximately|nearly|almost|at least|more than|over|under|at most|less than|minimum of|maximum of)\s+)?(?<quantity>${QUANTITY_RANGE}|${QUANTITY})\s+(?<unit>days?|weeks?|months?)\s+ago`,
  String.raw`(?<year>\d{4})`,
  String.raw`(?<yearless>(?<=\b(?:in|on|since|during)\s)(?:${MONTH}|${WEEKDAYS.join("|")}|\d{1,2}[/.-]\d{1,2})|^(?:${MONTH}|\d{1,2}[/.-]\d{1,2})$)`
].map((pattern) => pattern.includes("cjk")
  ? String.raw`(?<!\d)(?:${pattern})(?!\d)`
  : String.raw`(?<![\p{L}\p{N},$€£¥.])(?:${pattern})(?![\p{L}\p{N}]|[.,]\d)`).join("|"), "giu");

function civilDate(year: number, month: number, day: number): Date {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date;
}

function validDate(year: number, month: number, day: number): Date | undefined {
  const date = civilDate(year, month, day);
  return year >= 1 && year <= 9999 && date.getUTCFullYear() === year &&
    date.getUTCMonth() + 1 === month && date.getUTCDate() === day ? date : undefined;
}

function readClock(value: string | undefined): Clock | undefined {
  if (value === undefined) return undefined;
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T.*(Z|[+-]\d{2}:\d{2}))?$/u.exec(value);
  if (match === null || (match[4] !== undefined && normalizeObservationInstantToUtc(value) === undefined)) return undefined;
  const day = validDate(Number(match[1]), Number(match[2]), Number(match[3]));
  return day === undefined ? undefined : { day, zone: match[4] ?? "Z" };
}

function shiftDays(date: Date, days: number): Date {
  return civilDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate() + days);
}

function monthRange(date: Date, months: number): CivilRange {
  const year = date.getUTCFullYear(), month = date.getUTCMonth() + 1 + months;
  return { start: civilDate(year, month, 1), end: civilDate(year, month + 1, 0), granularity: "month" };
}

function dayRange(day: Date): CivilRange {
  return { start: day, end: day, granularity: "day" };
}

function absoluteRange(year: number, month?: number, day?: number): CivilRange | UnresolvedReason {
  const first = validDate(year, month ?? 1, day ?? 1);
  if (first === undefined) return "invalid_calendar_date";
  if (day !== undefined) return dayRange(first);
  if (month !== undefined) return monthRange(first, 0);
  return { start: first, end: civilDate(year, 12, 31), granularity: "year" };
}

function exactQuantity(quantity: string): number | undefined {
  if (quantity === "a" || quantity === "an") return 1;
  if (/^\d+$/u.test(quantity)) return Number(quantity);
  const [head = "", tail, ...remaining] = quantity.split(/[- ]/u);
  if (remaining.length > 0) return undefined;
  const tens = TENS.indexOf(head);
  const units = tail === undefined ? 0 : INTEGERS.indexOf(tail);
  if (tens >= 0) return tail === undefined || (units >= 1 && units <= 9) ? (tens + 2) * 10 + units : undefined;
  const small = INTEGERS.indexOf(quantity);
  return small < 0 ? undefined : small;
}

function relativeRange(groups: Record<string, string>, clock: Clock | undefined): CivilRange | UnresolvedReason {
  const { period, day, shift, quantity, approx, unit } = groups;
  const amount = quantity === undefined ? undefined : exactQuantity(quantity);
  if (approx !== undefined || (quantity !== undefined && (amount === undefined || !Number.isSafeInteger(amount)))) return "approximate_quantity";
  if (clock === undefined) return "missing_clock";
  const date = clock.day;
  if (day !== undefined) return dayRange(shiftDays(date, day === "yesterday" ? -1 : day === "tomorrow" ? 1 : 0));
  if (amount !== undefined) {
    if (unit?.startsWith("month")) {
      const range = monthRange(date, -amount);
      return dayRange(shiftDays(range.start, Math.min(date.getUTCDate(), range.end.getUTCDate()) - 1));
    }
    return dayRange(shiftDays(date, -amount * (unit?.startsWith("week") ? 7 : 1)));
  }
  const direction = shift === "last" ? -1 : shift === "next" ? 1 : 0;
  if (period === "month") return monthRange(date, direction);
  const weekday = date.getUTCDay();
  if (period === "week" || period === "weekend") {
    const monday = direction * 7 - ((weekday + 6) % 7);
    return { start: shiftDays(date, monday + (period === "weekend" ? 5 : 0)), end: shiftDays(date, monday + 6), granularity: period };
  }
  const target = WEEKDAYS.indexOf(period!);
  if (direction === 0) return "yearless_unbound";
  const distance = (7 + direction * (target - weekday)) % 7 || 7;
  return dayRange(shiftDays(date, direction * distance));
}

function resolveAnchor(match: RegExpMatchArray, clock: Clock | undefined): CivilRange | UnresolvedReason {
  const g = match.groups!;
  if (g.ambiguous !== undefined) return "ambiguous_date";
  if (g.yearless !== undefined || g.cjkUnbound !== undefined) return "yearless_unbound";
  if (g.iso !== undefined) {
    const [year, month, day] = g.iso.split("-").map(Number);
    const start = absoluteRange(year!, month, day);
    if (g.isoEnd === undefined || typeof start === "string") return start;
    const [endYear, endMonth, endDay] = g.isoEnd.split("-").map(Number);
    const end = validDate(endYear!, endMonth!, endDay!);
    return end === undefined || end < start.start ? "invalid_calendar_date" : { ...start, end };
  }
  if (g.cjk !== undefined) return absoluteRange(Number(g.cjk), g.cjkMonth === undefined ? undefined : Number(g.cjkMonth),
    g.cjkDay === undefined ? undefined : Number(g.cjkDay));
  if (g.isoMonth !== undefined) return absoluteRange(Number(g.isoMonth.slice(0, 4)), Number(g.isoMonth.slice(5)));
  if (g.year !== undefined) return absoluteRange(Number(g.year));
  const namedMonth = g.month ?? g.dayMonth;
  if (namedMonth !== undefined) {
    const year = g.dateYear ?? g.monthYear ?? g.dayYear;
    const day = g.monthDay ?? g.dayFirst;
    return year === undefined ? "yearless_unbound" : absoluteRange(Number(year), monthIndexFromName(namedMonth)!, day === undefined ? undefined : parseInt(day, 10));
  }
  return relativeRange(Object.fromEntries(Object.entries(g).map(([key, value]) => [key, value?.toLowerCase()])), clock);
}

function standaloneYear(match: RegExpMatchArray, text: string): boolean {
  if (match.groups?.year === undefined) return true;
  const before = text.slice(0, match.index).trimEnd();
  const after = text.slice(match.index! + match[0].length);
  if (/^-|^\s*[%\p{Sc}]|^\s+\p{Lu}{3}\b/u.test(after)) return false;
  return TEMPORAL_COMPARISON.test(before) || /\b(?:in|during|from|year)\s*$/iu.test(before) ||
    /^\s*(?:$|[,.;!?])/u.test(after) && (!before || /\b(?:place|was)\s*$/iu.test(before));
}

/** Resolves fully witnessed civil anchors in reopened bytes, with the recorded offset as their civil basis. */
export function deriveCalendarInterval(
  verifiedSpan: Readonly<{ text: string; rel_start: number; rel_end: number }>,
  utteranceClock: string | undefined
): CalendarInterval {
  const { text, rel_start } = verifiedSpan;
  const clock = readClock(utteranceClock);
  let interval: Extract<CalendarInterval, { status: "resolved" }> | undefined;
  for (const match of text.matchAll(ANCHORS)) {
    if (!standaloneYear(match, text)) continue;
    if (TEMPORAL_COMPARISON.test(text.slice(0, match.index))) {
      return { status: "unresolved", reason: "non_exact_temporal_relation" };
    }
    if (match.groups?.quantity !== undefined &&
      /\b(?:hundred|thousand|million)(?:\s+and)?\s*$/iu.test(text.slice(Math.max(0, match.index - 24), match.index))) {
      return { status: "unresolved", reason: "approximate_quantity" };
    }
    const range = resolveAnchor(match, clock);
    if (typeof range === "string") return { status: "unresolved", reason: range };
    const { start, end, granularity } = range;
    if (!(start.getUTCFullYear() >= 1 && end.getUTCFullYear() <= 9999)) {
      return { status: "unresolved", reason: "invalid_calendar_date" };
    }
    const relative = match.groups?.shift !== undefined || match.groups?.day !== undefined || match.groups?.quantity !== undefined;
    const zone = relative ? clock!.zone : "Z";
    const start_iso = `${start.toISOString().slice(0, 10)}T00:00:00.000${zone}`;
    const end_iso = `${end.toISOString().slice(0, 10)}T23:59:59.999${zone}`;
    if (interval !== undefined) {
      if (interval.start_iso !== start_iso || interval.end_iso !== end_iso || interval.granularity !== granularity) {
        return { status: "unresolved", reason: "conflicting_anchors" };
      }
      continue;
    }
    const anchorStartByte = rel_start + Buffer.byteLength(text.slice(0, match.index), "utf8");
    const verbatim_anchor = match[0];
    interval = { status: "resolved", start_iso, end_iso, granularity, anchorStartByte,
      anchorEndByte: anchorStartByte + Buffer.byteLength(verbatim_anchor, "utf8"), verbatim_anchor };
  }
  return interval ?? { status: "unresolved", reason: "no_temporal_expression" };
}
