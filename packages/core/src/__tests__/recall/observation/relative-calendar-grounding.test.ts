import { describe, expect, it } from "vitest";
import { deriveCalendarInterval } from "../../../recall/observation/relative-calendar-grounding.js";
import { citedClauses } from "../../../recall/observation/cited-observation-clause.js";
import { resolveObservationCalendar } from "../../../recall/observation/temporal-quote-grounding.js";
import { requireHostSpan } from "../../../index.js";
import { catalogWithSubs, makeExposure } from "./task-evidence-fixtures.js";

const clock = "2024-03-31T19:30:00.000Z";

function derive(text: string, at: string | undefined) {
  const rel_start = 17;
  return deriveCalendarInterval({ text, rel_start, rel_end: rel_start + Buffer.byteLength(text) }, at);
}

describe("civil calendar derivation from reopened bytes", () => {
  it.each([
    ["last month", "2023-01-01", "2022-12-01", "2022-12-31", "month"],
    ["this month", "2024-02-17", "2024-02-01", "2024-02-29", "month"],
    ["next month", "2024-12-31", "2025-01-01", "2025-01-31", "month"],
    ["yesterday", "2024-03-01", "2024-02-29", "2024-02-29", "day"],
    ["today", clock, "2024-03-31", "2024-03-31", "day"],
    ["tomorrow", clock, "2024-04-01", "2024-04-01", "day"],
    ["last Sunday", clock, "2024-03-24", "2024-03-24", "day"],
    ["next Sunday", clock, "2024-04-07", "2024-04-07", "day"],
    ["last week", clock, "2024-03-18", "2024-03-24", "week"],
    ["this week", clock, "2024-03-25", "2024-03-31", "week"],
    ["next week", clock, "2024-04-01", "2024-04-07", "week"],
    ["last weekend", clock, "2024-03-23", "2024-03-24", "weekend"],
    ["this weekend", clock, "2024-03-30", "2024-03-31", "weekend"],
    ["next weekend", clock, "2024-04-06", "2024-04-07", "weekend"],
    ["3 days ago", clock, "2024-03-28", "2024-03-28", "day"],
    ["two weeks ago", clock, "2024-03-17", "2024-03-17", "day"],
    ["twenty-one days ago", clock, "2024-03-10", "2024-03-10", "day"],
    ["one month ago", clock, "2024-02-29", "2024-02-29", "day"],
    ["1 month ago", "2023-03-31", "2023-02-28", "2023-02-28", "day"],
    ["2024-02-29", undefined, "2024-02-29", "2024-02-29", "day"],
    ["2024-02-29..2024-03-02", undefined, "2024-02-29", "2024-03-02", "day"],
    ["Feb 29, 2024", undefined, "2024-02-29", "2024-02-29", "day"],
    ["2024年2月29日", undefined, "2024-02-29", "2024-02-29", "day"],
    ["December 2022", undefined, "2022-12-01", "2022-12-31", "month"],
    ["2022", undefined, "2022-01-01", "2022-12-31", "year"]
  ])("grounds %s at %s", (anchor, at, start, end, granularity) => {
    const prefix = /^\d{4}$/u.test(anchor!) ? "" : "Café ☕ was visited ";
    expect(derive(prefix + anchor, at)).toEqual({
      status: "resolved", start_iso: `${start}T00:00:00.000Z`, end_iso: `${end}T23:59:59.999Z`, granularity,
      anchorStartByte: 17 + Buffer.byteLength(prefix), anchorEndByte: 17 + Buffer.byteLength(prefix + anchor),
      verbatim_anchor: anchor
    });
  });

  it("respects the recording's fixed-offset civil day across a UTC date rollover", () => {
    expect(derive("We arrived yesterday.", "2024-04-01T01:00:00+02:00")).toMatchObject({
      status: "resolved", start_iso: "2024-03-31T00:00:00.000+02:00", end_iso: "2024-03-31T23:59:59.999+02:00"
    });
  });

  it.each([
    ["a few days ago", "approximate_quantity"], ["several weeks ago", "approximate_quantity"],
    ["some months ago", "approximate_quantity"], ["about 2 days ago", "approximate_quantity"],
    ["1/2 days ago", "approximate_quantity"], ["one hundred and two days ago", "approximate_quantity"],
    ["2-3 days ago", "approximate_quantity"], ["2–3 days ago", "approximate_quantity"],
    ["about two or three days ago", "approximate_quantity"], ["almost three days ago", "approximate_quantity"],
    ["twenty to thirty days ago", "approximate_quantity"], ["twenty or thirty days ago", "approximate_quantity"],
    ["twenty–thirty days ago", "approximate_quantity"],
    ["I took the photo before 2023", "non_exact_temporal_relation"],
    ["We left by June 20, 2023", "non_exact_temporal_relation"],
    ["03/04/2023", "ambiguous_date"], ["2023-02-29", "invalid_calendar_date"],
    ["Feb 29, 2023", "invalid_calendar_date"], ["June 31, 2024", "invalid_calendar_date"],
    ["on Feb 29", "yearless_unbound"], ["in December", "yearless_unbound"],
    ["yesterday and tomorrow", "conflicting_anchors"], ["The fee was $1,000.", "no_temporal_expression"]
  ])("keeps %s unresolved", (text, reason) => {
    expect(derive(text, clock)).toEqual({ status: "unresolved", reason });
  });

  it("requires a clock for a relative expression", () => {
    expect(derive("last month", undefined)).toEqual({ status: "unresolved", reason: "missing_clock" });
    expect(derive("today", "2023-02-29")).toEqual({ status: "unresolved", reason: "missing_clock" });
  });

  it.each([
    ["My colleagues and I went to a convention together last month.", "2023-04-18", "2023-03-01", "2023-03-31"],
    ["Alice and Bob visited the museum last month.", "2023-04-18", "2023-03-01", "2023-03-31"],
    ["I finished up my writing for my book last week.", "2022-10-06", "2022-09-26", "2022-10-02"]
  ])("keeps the local date of %s", (text, clock, start, end) => {
    const exposure = makeExposure({ root_id: "calendar", text, recorded_at: `${clock}T12:00:00Z` });
    const mention = requireHostSpan(catalogWithSubs(exposure, []), text);
    expect(citedClauses(text).map((clause) => clause.text)).toEqual([text]);
    expect(resolveObservationCalendar({ mention, exposure })).toMatchObject({
      kind: "interval", start_iso: `${start}T00:00:00.000Z`, end_iso: `${end}T23:59:59.999Z`
    });
  });

  it("does not assign the ice-cream-making time to a following shared predicate", () => {
    const text = "I made vegan ice cream last Friday and shared it with friends.";
    const share = "and shared it with friends.";
    const exposure = makeExposure({ root_id: "shared", text, recorded_at: clock });
    const catalog = catalogWithSubs(exposure, [share, "last Friday"]);
    expect(citedClauses(text).map((clause) => clause.text.trim())).toEqual(["I made vegan ice cream last Friday", share]);
    expect(resolveObservationCalendar({ mention: requireHostSpan(catalog, share), exposure,
      timeSpan: requireHostSpan(catalog, "last Friday") })).toEqual({ kind: "undated" });
  });
});
