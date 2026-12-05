import { describe, expect, it } from "vitest";
import { SourceSemanticResourceLedger } from "@do-soul/alaya-protocol";
import { keyTime, selectEvidenceWitnesses } from "../../source-index/statement-association.js";
import { statementEventIntervals } from "../../source-index/statement-event-time.js";

const session = Date.UTC(2032, 2, 2);
const day = Date.UTC(2032, 1, 29);
const window = { intervals: [[day, day]] as const, earliest: day };

describe("statement time qualification", () => {
  it.each([
    "I booked it on February 29.",
    "I booked it on 29 February, 2032.",
    "I booked it on 2032-02-29.",
    "I booked it on Sunday.",
    "I booked it last Sunday.",
    "I booked it two days ago.",
    "我在2月29日订的。"
  ])("grounds %s in an inclusive UTC civil day", text => {
    expect(statementEventIntervals(text, session)).toEqual([{ startDay: day, endDay: day }]);
    expect(keyTime(text, session, window)).toBe("satisfied");
  });

  it("distinguishes a stated out-of-window day from an unstated time", () => {
    expect(keyTime("We booked on March 1.", session, window)).toBe("violated");
    expect(keyTime("Version 3/4 was reviewed by 2032 people.", session, window)).toBe("unknown");
    expect(keyTime("The booking was complete.", day - 86_400_000, window)).toBe("violated");
    expect(keyTime("We booked two days ago.", null, window)).toBe("unknown");
  });

  it("admits a dated tail witness to the head while retaining the other source positions", () => {
    const roots = ["first", "second", "third", "fourth", "fifth", "sixth", "dated"];
    const statements = roots.map(root => root === "dated" ? "I booked it on February 29." : "I booked it.");
    const selected = selectEvidenceWitnesses(roots, {
      roots, statements: 1,
      coverage: statements.map(text => [keyTime(text, session, window) === "satisfied" ? 1 : null]),
      decision: { refused: null, applied: false }
    }, new SourceSemanticResourceLedger({ work_units: 1_000, memory_bytes: 1_000 }));
    expect(selected.order).toEqual(["first", "second", "third", "fourth", "dated", "sixth", "fifth"]);
  });
});
