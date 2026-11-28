type RelativeTemporalUnit = "day" | "week" | "month" | "year";

export type RelativeTemporalTerm =
  | { readonly kind: "offset"; readonly unit: RelativeTemporalUnit; readonly amount: number }
  | { readonly kind: "lookback"; readonly unit: RelativeTemporalUnit; readonly amount: number }
  | { readonly kind: "named_month"; readonly month0: number }
  | { readonly kind: "season"; readonly startMonth0: number; readonly yearOffset: number }
  | { readonly kind: "weekday"; readonly weekday: number; readonly weekOffset: number };

export interface TemporalWindow {
  readonly startMs: number;
  readonly endMs: number;
  readonly precision: "instant" | "day" | "month" | "year" | "range";
}

const DAY_MS = 86_400_000;

const ISO_TIME = String.raw`T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)`;
const ISO_CALENDAR = new RegExp(String.raw`^(\d{4})(?:-(\d{2})(?:-(\d{2})(${ISO_TIME})?)?)?$`, "u");

export function parseAbsoluteTemporalWindow(value: string, offsetMinutes = 0): TemporalWindow | null {
  const match = ISO_CALENDAR.exec(value);
  if (match === null || !Number.isInteger(offsetMinutes) || Math.abs(offsetMinutes) >= 1440) return null;
  const [, year, month, day, time] = match;
  if (month === undefined) return yearWindow(Number(year), offsetMinutes);
  if (day === undefined) return monthWindow(Number(year), Number(month), offsetMinutes);
  const window = dayWindow(Number(year), Number(month), Number(day), offsetMinutes);
  if (window === null || time === undefined) return window;
  const instant = Date.parse(value);
  return { startMs: instant, endMs: instant, precision: "instant" };
}

/** Discover unambiguous machine-format navigation literals. Bare numbers are not dates in free text. */
export function calendarLiteralPattern(): RegExp {
  return new RegExp(String.raw`(?<!\p{N})\d{4}-\d{2}(?:-\d{2}(?:${ISO_TIME})?)?(?![\p{N}T+]|:\p{N}|\.\p{N}|-(?!\d{4}-\d{2}))`, "gu");
}

export function resolveRelativeTemporalWindow(
  term: RelativeTemporalTerm,
  anchorMs: number,
  offsetMinutes = 0
): TemporalWindow {
  if (term.kind === "lookback") {
    return lookbackWindow(term.unit, term.amount, anchorMs, offsetMinutes);
  }
  if (term.kind === "named_month") {
    return namedMonthWindow(term.month0, anchorMs, offsetMinutes);
  }
  if (term.kind === "season") {
    return seasonWindow(term.startMonth0, anchorMs, term.yearOffset, offsetMinutes);
  }
  if (term.kind === "weekday") {
    return weekdayWindow(term.weekday, anchorMs, term.weekOffset, offsetMinutes);
  }
  switch (term.unit) {
    case "day":
      return dayOffsetWindow(anchorMs, term.amount, offsetMinutes);
    case "week":
      return weekOffsetWindow(anchorMs, term.amount, offsetMinutes);
    case "month":
      return monthOffsetWindow(anchorMs, term.amount, offsetMinutes);
    case "year":
      return yearOffsetWindow(anchorMs, term.amount, offsetMinutes);
  }
}

function dayOffsetWindow(anchorMs: number, amount: number, offsetMinutes: number): TemporalWindow {
  const date = civilDate(anchorMs, offsetMinutes);
  const startMs = civilMidnightMs(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + amount, offsetMinutes);
  return { startMs, endMs: startMs + DAY_MS - 1, precision: "day" };
}

function weekOffsetWindow(anchorMs: number, amount: number, offsetMinutes: number): TemporalWindow {
  const date = civilDate(anchorMs, offsetMinutes);
  const dayStartMs = civilMidnightMs(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), offsetMinutes);
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  const startMs = dayStartMs - daysSinceMonday * DAY_MS + amount * 7 * DAY_MS;
  return { startMs, endMs: startMs + 7 * DAY_MS - 1, precision: "range" };
}

function weekdayWindow(
  weekday: number,
  anchorMs: number,
  weekOffset: number,
  offsetMinutes: number
): TemporalWindow {
  const date = civilDate(anchorMs, offsetMinutes);
  const dayStartMs = civilMidnightMs(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), offsetMinutes);
  const anchorWeekday = (date.getUTCDay() + 6) % 7;
  const dayOffset = weekOffset === 0
    ? weekday - anchorWeekday
    : weekOffset < 0
      ? -(((anchorWeekday - weekday + 6) % 7) + 1)
      : ((weekday - anchorWeekday + 6) % 7) + 1;
  const startMs = dayStartMs + dayOffset * DAY_MS;
  return { startMs, endMs: startMs + DAY_MS - 1, precision: "day" };
}

function monthOffsetWindow(anchorMs: number, amount: number, offsetMinutes: number): TemporalWindow {
  const date = civilDate(anchorMs, offsetMinutes);
  const startMs = civilMidnightMs(date.getUTCFullYear(), date.getUTCMonth() + amount, 1, offsetMinutes);
  const endMs = civilMidnightMs(date.getUTCFullYear(), date.getUTCMonth() + amount + 1, 1, offsetMinutes) - 1;
  return { startMs, endMs, precision: "month" };
}

function yearOffsetWindow(anchorMs: number, amount: number, offsetMinutes: number): TemporalWindow {
  const year = civilDate(anchorMs, offsetMinutes).getUTCFullYear() + amount;
  return {
    startMs: civilMidnightMs(year, 0, 1, offsetMinutes),
    endMs: civilMidnightMs(year + 1, 0, 1, offsetMinutes) - 1,
    precision: "year"
  };
}

function lookbackWindow(
  unit: RelativeTemporalUnit,
  amount: number,
  anchorMs: number,
  offsetMinutes: number
): TemporalWindow {
  const anchor = civilDate(anchorMs, offsetMinutes);
  const endMs = civilMidnightMs(
    anchor.getUTCFullYear(), anchor.getUTCMonth(), anchor.getUTCDate() + 1, offsetMinutes
  ) - 1;
  const startMs = lookbackStartMs(unit, amount, anchor, offsetMinutes);
  return { startMs, endMs, precision: "range" };
}

function lookbackStartMs(
  unit: RelativeTemporalUnit,
  amount: number,
  anchor: Date,
  offsetMinutes: number
): number {
  const year = anchor.getUTCFullYear();
  const month = anchor.getUTCMonth();
  const day = anchor.getUTCDate();
  if (unit === "day") return civilMidnightMs(year, month, day - amount + 1, offsetMinutes);
  if (unit === "month") return civilMidnightMs(year, month - amount + 1, 1, offsetMinutes);
  if (unit === "year") return civilMidnightMs(year - amount + 1, 0, 1, offsetMinutes);
  const weekday = (anchor.getUTCDay() + 6) % 7;
  return civilMidnightMs(year, month, day - weekday - (amount - 1) * 7, offsetMinutes);
}

function namedMonthWindow(
  month0: number,
  anchorMs: number,
  offsetMinutes: number
): TemporalWindow {
  const anchor = civilDate(anchorMs, offsetMinutes);
  const year = anchor.getUTCFullYear() - (month0 > anchor.getUTCMonth() ? 1 : 0);
  return {
    startMs: civilMidnightMs(year, month0, 1, offsetMinutes),
    endMs: civilMidnightMs(year, month0 + 1, 1, offsetMinutes) - 1,
    precision: "month"
  };
}

function seasonWindow(
  startMonth0: number,
  anchorMs: number,
  yearOffset: number,
  offsetMinutes: number
): TemporalWindow {
  const anchor = civilDate(anchorMs, offsetMinutes);
  const winterAdjustment = startMonth0 + 3 > 12 && anchor.getUTCMonth() < 2 ? -1 : 0;
  const seasonYear = anchor.getUTCFullYear() + winterAdjustment + yearOffset;
  const startMs = civilMidnightMs(seasonYear, startMonth0, 1, offsetMinutes);
  const endMs = civilMidnightMs(seasonYear, startMonth0 + 3, 1, offsetMinutes) - 1;
  return { startMs, endMs, precision: "range" };
}

function civilDate(anchorMs: number, offsetMinutes: number): Date {
  return new Date(anchorMs + offsetMinutes * 60_000);
}

function civilMidnightMs(year: number, month0: number, day: number, offsetMinutes: number): number {
  return Date.UTC(year, month0, day) - offsetMinutes * 60_000;
}

function dayWindow(
  year: number,
  month: number,
  day: number,
  offsetMinutes: number
): TemporalWindow | null {
  if (!isSupportedYear(year) || !isValidCivilDate(year, month, day)) {
    return null;
  }
  const startMs = civilMidnightMs(year, month - 1, day, offsetMinutes);
  return { startMs, endMs: startMs + DAY_MS - 1, precision: "day" };
}

function monthWindow(year: number, month: number, offsetMinutes: number): TemporalWindow | null {
  if (!isSupportedYear(year) || month < 1 || month > 12) {
    return null;
  }
  const startMs = civilMidnightMs(year, month - 1, 1, offsetMinutes);
  const endMs = civilMidnightMs(year, month, 1, offsetMinutes) - 1;
  return { startMs, endMs, precision: "month" };
}

function yearWindow(year: number, offsetMinutes: number): TemporalWindow | null {
  if (!isSupportedYear(year)) {
    return null;
  }
  return {
    startMs: civilMidnightMs(year, 0, 1, offsetMinutes),
    endMs: civilMidnightMs(year + 1, 0, 1, offsetMinutes) - 1,
    precision: "year"
  };
}

function isSupportedYear(year: number): boolean {
  return Number.isInteger(year) && year >= 1000 && year <= 9999;
}

function isValidCivilDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const resolved = new Date(Date.UTC(year, month - 1, day));
  return resolved.getUTCFullYear() === year &&
    resolved.getUTCMonth() === month - 1 &&
    resolved.getUTCDate() === day;
}
