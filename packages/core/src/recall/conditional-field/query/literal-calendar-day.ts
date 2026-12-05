import { QuestionTimeIntervalSchema } from "@do-soul/alaya-protocol";

const LOCALES = ["en-US", "en-GB", "fr", "de", "es", "it", "pt", "nl", "ru", "uk", "pl", "tr",
  "ar", "hi", "ja", "ko", "zh-CN", "zh-TW"];
const BEFORE = "(?<![\\p{L}\\p{N}/-])";
const AFTER = "(?![\\p{L}\\p{N}/-])";
const ISO_DAY = new RegExp(BEFORE + "\\d{4}-\\d{2}-\\d{2}" + AFTER, "gu");
const MAX_QUERY_LENGTH = 4096;
let formats: readonly { month: number; pattern: RegExp }[] | undefined;

function escapePattern(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&").replace(/\s+/gu, "\\s+");
}

function namedMonthFormats() {
  const distinct = new Map<string, { month: number; pattern: RegExp }>();
  for (const locale of Intl.DateTimeFormat.supportedLocalesOf(LOCALES)) {
    const format = new Intl.DateTimeFormat(locale, {
      calendar: "gregory", numberingSystem: "latn", timeZone: "UTC",
      year: "numeric", month: "long", day: "numeric"
    });
    for (let month = 1; month <= 12; month++) {
      const fields = format.formatToParts(new Date(Date.UTC(2000, month - 1, 21)));
      // A numeric month requires a locale's explicit calendar markers (e.g. 年月日).
      if (!fields.some(field => field.type !== "year" && field.type !== "day" && /\p{L}/u.test(field.value))) continue;
      const body = fields.map((field, i) => field.type === "year" ? "(?<year>\\d{4})"
        : field.type === "day" ? "(?<day>\\d{1,2})"
        : field.type === "literal" && /^\s+$/u.test(field.value) && fields[i + 1]?.type === "year"
          ? "(?:,\\s*|\\s+)" : escapePattern(field.value)).join("");
      distinct.set(month + ":" + body, { month, pattern: new RegExp(BEFORE + body + AFTER, "giu") });
    }
  }
  return [...distinct.values()];
}

/** A soft coordinate from a single literal Gregorian day agreed by the matching locale formats. */
export function literalCalendarDay(query: string): string | undefined {
  if (query.length > MAX_QUERY_LENGTH || !/\d{4}/u.test(query)) return undefined;
  const days = new Set<string>();
  const add = (day: string) => {
    if (!day.startsWith("0000-") && QuestionTimeIntervalSchema.safeParse({ start: day, end: day }).success) days.add(day);
  };
  const normalized = query.normalize("NFC");
  for (const match of normalized.matchAll(ISO_DAY)) add(match[0]);
  formats ??= namedMonthFormats();
  for (const { month, pattern } of formats) for (const { groups } of normalized.matchAll(pattern)) {
    add(`${groups!.year}-${String(month).padStart(2, "0")}-${groups!.day!.padStart(2, "0")}`);
  }
  return days.size === 1 ? days.values().next().value : undefined;
}
