import { describe, expect, it } from "vitest";
import { bindCallerQueryCoordinates } from "../../../../recall/conditional-field/query/caller-query-coordinates.js";

const clock = "2024-12-31T00:00:00.000Z";
const bind = (queryText: string) => bindCallerQueryCoordinates({
  queryText, interpretationClock: clock, recognizeLiteralDay: true
});

describe("literal calendar-day coordinates", () => {
  it.each([
    ["What happened on 31 July 2023?", "2023-07-31"],
    ["What happened on 31 July, 2023?", "2023-07-31"],
    ["Que s'est-il passé le 31 juillet 2023 ?", "2023-07-31"],
    ["¿Qué pasó el 31 de julio de 2023?", "2023-07-31"],
    ["发生了什么？2023年7月31日。", "2023-07-31"],
    ["On 2024-02-29?", "2024-02-29"]
  ])("recognizes the exact Gregorian day in %s", (question, date) => {
    expect(bind(question)?.question_time).toEqual({ interpretation_clock: clock, intervals: [], literal_day: date });
  });

  it.each(["03/04/2023", "2023-02-30", "30 February 2023", "2023-07",
    "2023-07-30 or 31 July 2023", "2023-07-31T00:00:00Z"])("abstains for %s", question => {
    expect(bind(question)).toBeUndefined();
  });

  it("keeps the caller's interval and the recognized day independently", () => {
    const intervals = [{ start: "2023-07-25", end: "2023-08-02" }];
    const proposal = bindCallerQueryCoordinates({ queryText: "31 July 2023", interpretationClock: clock,
      recognizeLiteralDay: true, coordinates: { question_time: { intervals } } });
    expect(proposal?.question_time).toEqual({ interpretation_clock: clock, intervals, literal_day: "2023-07-31" });
  });
});
