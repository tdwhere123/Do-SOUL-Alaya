import { describe, expect, it } from "vitest";
import { calendarLiteralPattern, parseAbsoluteTemporalWindow, resolveRelativeTemporalWindow } from "../temporal-window.js";

describe("typed calendar windows", () => {
  it("validates leap days and explicit offset instants", () => {
    expect(parseAbsoluteTemporalWindow("2032-02-29")).toMatchObject({ precision: "day", startMs: Date.UTC(2032, 1, 29) });
    expect(parseAbsoluteTemporalWindow("2031-02-29")).toBeNull();
    expect(parseAbsoluteTemporalWindow("2032-02-29T01:02:03")).toBeNull();
    const instant = Date.UTC(2032, 1, 28, 19, 32, 3);
    expect(parseAbsoluteTemporalWindow("2032-02-29T01:02:03+05:30")).toEqual({
      precision: "instant", startMs: instant, endMs: instant
    });
    expect(parseAbsoluteTemporalWindow("2032-02")).toMatchObject({
      precision: "month", startMs: Date.UTC(2032, 1, 1), endMs: Date.UTC(2032, 2, 1) - 1
    });
  });

  it.each(["on 2032-02-29", "2032-02-29: summary", "日期2032-02-29", "2032-02-29に", "el 2032-02-29"])("discovers the same literal in %s", (text) => {
    expect([...text.matchAll(calendarLiteralPattern())].map(([value]) => value)).toEqual(["2032-02-29"]);
  });

  it("rejects colon-digit suffixes that look like malformed time fields", () => {
    expect([...("2032-02-29:12".matchAll(calendarLiteralPattern()))]).toEqual([]);
  });

  it("applies a calendar day offset against the local anchor clock", () => {
    const anchor = Date.UTC(2032, 1, 29, 23);
    expect(resolveRelativeTemporalWindow({ kind: "offset", unit: "day", amount: -1 }, anchor, 120)).toEqual({
      precision: "day", startMs: Date.UTC(2032, 1, 28, 22), endMs: Date.UTC(2032, 1, 29, 22) - 1
    });
  });
});
