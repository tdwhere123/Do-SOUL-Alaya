import { expect, it } from "vitest";
import { fixture, publishIndexed, QUERY_BUDGET, WORKSPACE } from "./source-index-query-fixture.js";

it("uses only recorded event time for exact-day FTS and keeps unrestricted BM25 ranks available", () => {
  const env = fixture();
  try {
    publishIndexed(env, "needle", "same-day", { event_time: "2023-07-31T23:59:59.999Z" });
    publishIndexed(env, "needle needle", "later", { event_time: "2023-08-01T00:00:00.000Z" });
    publishIndexed(env, "needle needle needle", "no-event-time", {
      event_time: null, recorded_at: "2023-07-31T00:00:00.000Z"
    });
    env.database.connection.transaction(() => {
      const day = { interpretation_clock: "2023-09-01T00:00:00.000Z", intervals: [], literal_day: "2023-07-31" };
      const all = env.index.readLexicalCandidates(WORKSPACE, "needle", 8, QUERY_BUDGET);
      const exact = env.index.readLexicalCandidates(WORKSPACE, "needle", 8, QUERY_BUDGET, day);
      expect(new Set(all.candidates.map(row => row.source.source_id))).toEqual(new Set(["same-day", "later", "no-event-time"]));
      expect(exact.candidates.map(row => row.source.source_id)).toEqual(["same-day"]);
      expect(exact.candidates[0]?.lexical.bm25).toBe(all.candidates.find(row => row.source.source_id === "same-day")?.lexical.bm25);
    })();
  } finally { env.database.close(); }
});
