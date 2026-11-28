import { describe, expect, it } from "vitest";
import { inspectObservedTemporalProjection } from "../../../garden/extraction/temporal/observed-projection.js";
import { parseOfficialApiTemporalProjection } from "../../../garden/extraction/temporal/projection-draft.js";
import { resolveTemporalProjection } from "../../../garden/extraction/time-concern-projection.js";
import { resolveSourceTemporalCandidates } from "../../../garden/extraction/temporal/source-time.js";

const january = {
  projection_schema_version: 1 as const,
  event_time_start: "2016-01-01T00:00:00.000Z",
  event_time_end: "2016-01-31T23:59:59.999Z",
  time_precision: "month" as const,
  time_source: "explicit" as const
};

describe("machine-format calendar evidence", () => {
  it.each(["I released it today.", "我昨天发布。", "先週に公表した。", "Lo publiqué ayer."])(
    "does not infer an occurrence interval from a prose expression: %s", (source) => {
      expect(resolveSourceTemporalCandidates(source)).toEqual([]);
      expect(inspectObservedTemporalProjection(source, undefined, "2023-05-29T10:31:00Z").projection).toBeUndefined();
    });

  it.each(["2023-05-01-2023-05-03", "2023-05-01–2023-05-03", "2023-05-01—2023-05-03"])(
    "binds both endpoints of the closed range %s", (text) => {
      expect(inspectObservedTemporalProjection("We worked " + text + ".", undefined, undefined).projection).toMatchObject({
        time_precision: "range", event_time_start: "2023-05-01T00:00:00.000Z",
        event_time_end: "2023-05-03T23:59:59.999Z"
      });
    });
});

describe("temporal evidence inventory", () => {
  const laterJanuary = { ...january, event_time_start: "2017-01-01T00:00:00.000Z", event_time_end: "2017-01-31T23:59:59.999Z" };
  const laterValidity = { projection_schema_version: 1 as const, valid_from: laterJanuary.event_time_start,
    time_precision: "month" as const, time_source: "explicit" as const };

  it.each(["effective", "valid"])("retains a directly governing %s construction after an earlier date", async (role) => {
    const source = `I announced in 2016-01 a policy ${role} from 2017-01.`;
    expect(resolveSourceTemporalCandidates(source).map((candidate) => candidate.role)).toEqual(["event", "validity"]);
    expect(inspectObservedTemporalProjection(source, undefined, undefined).projection).toBeUndefined();
    expect(inspectObservedTemporalProjection(source, laterJanuary, undefined)).toMatchObject({ audit: { status: "rejected" } });
    expect(inspectObservedTemporalProjection(source, laterJanuary, undefined).projection).toBeUndefined();
    expect(inspectObservedTemporalProjection(source, laterValidity, undefined)).toEqual({
      projection: laterValidity, audit: { status: "formed", reason: "valid_time_source_verified" }
    });
    expect(inspectObservedTemporalProjection(source, january, undefined).projection).toEqual(january);
  });

  it.each([
    "I released the product in 2016/17 or in 2017-01.",
    "I released the product on 2016/02/03 or in 2017-01.",
    "I released the product on Christmas or in 2017-01.",
    "I released the product on Christmas or maybe in 2017-01.",
    "I released the product on Christmas or, by and large, in 2017-01.",
    "I released the product on Christmas or e.g. in 2017-01.",
    "I released the product on Christmas, or perhaps in 2017-01.",
    "I released the product on Christmas or, perhaps, in 2017-01.",
    "I released the product on Christmas, perhaps, or maybe in 2017-01.",
    "I released the product in an unknown year or in 2017-01.",
    "I released the product in 2017-01 or on Christmas.",
    "I released the product in 2017-01 with a partner or on Christmas.",
    "I worked from Christmas to 2017-01.",
    "I worked from Christmas to perhaps in 2017-01.",
    "I have a permit valid from 2017-01 to Christmas.",
    "I released the product on Christmas or Easter. I moved in 2017-01.",
    "我在2016/02/03或在2017年发布产品。",
    "我在未知年份或在2017年发布产品。",
    "我在未知年份或可能在2017年发布产品。",
    "I released the product on 2016-02/03 or in 2017-01.",
    "I released the product on 2016-02/03, or in 2017-01.",
    "I released the product on 2016-02-03x or in 2017-01.",
    "I released the product on 2016-02_03 or in 2017-01.",
    "I released the product on 2016-13 or in 2017-01.",
    "I worked from 2016-02/03 to 2017-01.",
    "I worked from 2016-02-03x through 2017-01.",
    "我在2016-02/03或在2017年发布产品。",
    "我在2016-02/03，或在2017年发布产品。",
    "我在2016-02-03x或于2017年发布产品。",
    "我从2016-02/03至2017年工作。"
  ])("retains an unsupported branch in alternative or range evidence: %s", async (source) => {
    expect(resolveSourceTemporalCandidates(source)).toEqual([]);
    expect(inspectObservedTemporalProjection(source, undefined, undefined).projection).toBeUndefined();
    for (const nomination of [laterJanuary, laterValidity]) {
      const result = inspectObservedTemporalProjection(source, nomination, undefined);
      expect(result.audit.status).toBe("rejected");
      expect(result.projection).toBeUndefined();
    }
  });

  it("preserves a governing role across whitespace allowed by date discovery", async () => {
    const source = `I have a permit valid from ${"\t ".repeat(64)}2017-01.`;
    expect(inspectObservedTemporalProjection(source, undefined, undefined)).toEqual({
      projection: laterValidity, audit: { status: "formed", reason: "source_valid_time_derived" }
    });
    expect(inspectObservedTemporalProjection(source, laterJanuary, undefined).audit.status).toBe("rejected");
  });

  it("keeps isolated invalid tokens, descriptive adjectives and separate clauses independent", () => {
    for (const source of ["I own model 2016.", "I paid 2016 dollars.", "I processed 2016 requests.", "I used 2016-02/03."]) {
      expect(resolveSourceTemporalCandidates(source)).toEqual([]);
    }
    for (const source of ["I used 2016-02/03. I launched an effective product in 2017-01.",
      "I released the product on Christmas. I moved in 2017-01.",
      "Product code 2016/02/03. I released the product in 2017-01.",
      "我在未知年份发布产品。我在 2017-01 搬家。",
      "I released a product or a service in 2017-01.",
      "I announced in 2016-01 a policy and released a product in 2017-01."]) {
      expect(inspectObservedTemporalProjection(source, laterJanuary, undefined).audit.status).toBe("formed");
    }
    expect(inspectObservedTemporalProjection("I released an effective product in 2017-01.", undefined, undefined).projection).toEqual(laterJanuary);
    expect(inspectObservedTemporalProjection("我在 2017-01 发布产品。", undefined, undefined).projection).toEqual(laterJanuary);
  });

  it("retains the accepted calendar grammar without creating local candidates for unknown words", async () => {
    expect(inspectObservedTemporalProjection("I worked from 2016-01 through 2017-01.", undefined, undefined).projection)
      .toMatchObject({ event_time_start: january.event_time_start, event_time_end: laterJanuary.event_time_end, time_precision: "range" });
    expect(inspectObservedTemporalProjection("I have a permit valid from 2016-01 to 2017-01.", undefined, undefined).projection)
      .toMatchObject({ valid_from: january.event_time_start, valid_to: laterJanuary.event_time_end, time_precision: "range" });
    for (const source of ["I released the product on Christmas.", "I released the product in an unknown year."]) {
      expect(resolveSourceTemporalCandidates(source)).toEqual([]);
    }
  });

  it.each([
    "I released the product in 2016-01 to help people.",
    "SHADOW’s original product was released in 2016-01 with the promise of allowing all individuals to enjoy the power of a high-end PC from the cloud."
  ])("retains an occurrence year without turning a purpose or object to into a range: %s", async (source) => {
    expect(inspectObservedTemporalProjection(source, undefined, undefined).projection).toEqual(january);
    expect(inspectObservedTemporalProjection(source, january, undefined).audit.status).toBe("formed");
  });

});

describe("source calendar windows and temporal roles", () => {
  it.each([
    "I released the product in 2016-01.",
    "The original product was released in 2016-01 with a promise of cloud access.",
    "In 2016-01, I released the product.",
    "我在 2016-01 发布产品。"
  ])("derives and verifies a closed explicit month without an observation clock: %s", (source) => {
    expect(inspectObservedTemporalProjection(source, undefined, undefined)).toEqual({
      projection: january, audit: { status: "formed", reason: "source_event_time_derived" }
    });
    expect(inspectObservedTemporalProjection(source, january, undefined)).toEqual({
      projection: january, audit: { status: "formed", reason: "event_time_source_verified" }
    });
  });

  it.each([
    "I own model 2016.", "I own model 2016 or 2017.", "I paid 2016 dollars.", "I processed 2016 requests.",
    "I live in 2016 houses.", "I use version 2016.2.", "I released model X2016.",
    "I waited in 2016-01.5 seconds.", "I released the product before 2016.",
    "I released the product after 2016.", "I released the product by 2016.",
    "I worked from 2016-01.", "I worked until 2016-01.",
    "I released the product in 2016-01 or 2017.", "I released the product in 2016-01 and 2017.",
    "I released the product in 2016-01 or 2017 models.",
    "I released the product in 2016-01 or the year 2017.", "I worked to 2016-01.",
    "I released the product last year or in 2016-01.", "I released the product in 2016-01 or after 2017.",
    "I worked last year or from 2016-01 to 2017-01.",
    "I released the product in 2016-01, or possibly 2017.",
    "我在2016年或2017年发布产品。", "我在2016年前发布产品。",
    "I released the product in 2016-02-30.", "I released the product in 2016-13.",
    "I released the product in 2016-02-03-04.", "I use version2016-02.",
    "I released the product in 2016-02x."
  ])("does not promote a numeral, unresolved bound or date fragment into an event: %s", (source) => {
    expect(inspectObservedTemporalProjection(source, undefined, undefined).projection).toBeUndefined();
    expect(inspectObservedTemporalProjection(source, january, undefined).audit.status).toBe("rejected");
  });

  it("retains month and day precision instead of selecting their year prefix", () => {
    for (const source of ["I released the product in 2016-02."]) {
      expect(inspectObservedTemporalProjection(source, undefined, undefined).projection).toMatchObject({
        event_time_start: "2016-02-01T00:00:00.000Z", event_time_end: "2016-02-29T23:59:59.999Z", time_precision: "month"
      });
    }
    expect(inspectObservedTemporalProjection("I released the product in 2016-02-29.", undefined, undefined).projection)
      .toMatchObject({ event_time_start: "2016-02-29T00:00:00.000Z", event_time_end: "2016-02-29T23:59:59.999Z", time_precision: "day" });
  });

  it("binds both range endpoints and rejects an individual endpoint nomination", () => {
    const source = "I worked from 2016-01 to 2017-01.";
    expect(inspectObservedTemporalProjection(source, undefined, undefined).projection).toMatchObject({
      event_time_start: january.event_time_start, event_time_end: "2017-01-31T23:59:59.999Z", time_precision: "range"
    });
    expect(inspectObservedTemporalProjection(source, january, undefined).audit.status).toBe("rejected");
    expect(inspectObservedTemporalProjection("I worked from 2016-12 to 2017-01.", undefined, undefined).projection)
      .toMatchObject({ event_time_start: "2016-12-01T00:00:00.000Z", event_time_end: "2017-01-31T23:59:59.999Z" });
  });

  it("keeps v1 inclusive endpoints and canonicalizes historical final-day nominations", () => {
    const source = "I released the product in 2016-01.";
    const legacy = parseOfficialApiTemporalProjection({ ...january, version: "1", projection_schema_version: undefined,
      event_time_start: "2016-01-01", event_time_end: "2016-01-31" });
    expect(inspectObservedTemporalProjection(source, legacy!, undefined).projection).toEqual(january);
    expect(inspectObservedTemporalProjection(source, { ...january, event_time_end: "2017-01-01T00:00:00.000Z" }, undefined)
      .audit.status).toBe("rejected");
    expect(resolveTemporalProjection("9999")?.event_time_end).toBe("9999-12-31T23:59:59.999Z");
    expect(resolveTemporalProjection("0099")).toBeNull();
  });

  it("derives open and bounded validity without copying a date into event time", () => {
    for (const source of ["This policy is valid from 2023-05.", "I have worked here since 2023-05."]) {
      expect(inspectObservedTemporalProjection(source, undefined, undefined)).toEqual({
        projection: { projection_schema_version: 1, valid_from: "2023-05-01T00:00:00.000Z", time_precision: "month", time_source: "explicit" },
        audit: { status: "formed", reason: "source_valid_time_derived" }
      });
    }
    expect(inspectObservedTemporalProjection("This policy is valid from 2016-01 to 2017-01.", undefined, undefined).projection).toEqual({
      projection_schema_version: 1, valid_from: january.event_time_start, valid_to: "2017-01-31T23:59:59.999Z", time_precision: "range", time_source: "explicit"
    });
    expect(inspectObservedTemporalProjection("This policy is valid from 2016-01.", january, undefined).audit.status).toBe("rejected");
    expect(inspectObservedTemporalProjection("This policy is valid from 2016-01.", {
      projection_schema_version: 1, valid_from: january.event_time_start, valid_to: january.event_time_end,
      time_precision: "month", time_source: "explicit"
    }, undefined).audit.status).toBe("rejected");
  });

  it("does not borrow an undated neighboring clause's validity role", () => {
    expect(inspectObservedTemporalProjection("This policy was announced in 2016-01 and is effective indefinitely.", undefined, undefined).projection)
      .toEqual(january);
  });

  it.each([
    "I launched an effective product in 2016-01.",
    "I launched the product in 2016-01 with an effective team."
  ])("does not turn a descriptive adjective into validity: %s", (source) => {
    expect(inspectObservedTemporalProjection(source, undefined, undefined).projection).toEqual(january);
  });

  it("rejects omitted or wrong closed validity ends and preserves the independently derived complete range", () => {
    const source = "I have a permit valid from 2016-01 to 2017-01.";
    const open = { projection_schema_version: 1 as const, valid_from: january.event_time_start,
      time_precision: "month" as const, time_source: "explicit" as const };
    const complete = { ...open, valid_to: "2017-01-31T23:59:59.999Z", time_precision: "range" as const };
    for (const nomination of [open, { ...open, valid_to: january.event_time_end }]) {
      const parsed = parseOfficialApiTemporalProjection(nomination)!;
      expect(inspectObservedTemporalProjection(source, parsed, undefined)).toEqual({
        projection: complete, audit: { status: "rejected", reason: "valid_time_role_not_source_grounded" }
      });
    }
    expect(inspectObservedTemporalProjection(source, complete, undefined)).toEqual({
      projection: complete, audit: { status: "formed", reason: "valid_time_source_verified" }
    });
    expect(inspectObservedTemporalProjection("I have a permit valid from 2016-01.", open, undefined)).toEqual({
      projection: open, audit: { status: "formed", reason: "valid_time_source_verified" }
    });
  });

  it.each([
    "I worked from 2016-01 until 2017-01.",
    "I worked from 2016-01-01 until 2016-01-03 (exclusive).",
    "I worked from 2016-01-01 to 2016-01-03 (exclusive).",
    "I worked from 2016-01-01 through 2016-01-03, not including 2016-01-03."
  ])("abstains when an endpoint is unresolved or explicitly excluded: %s", (source) => {
    expect(inspectObservedTemporalProjection(source, undefined, undefined).projection).toBeUndefined();
    const nomination = { ...january, time_precision: "range" as const,
      event_time_start: "2016-01-01T00:00:00.000Z", event_time_end: "2016-01-03T23:59:59.999Z" };
    expect(inspectObservedTemporalProjection(source, nomination, undefined)).toMatchObject({
      audit: { status: "rejected" }
    });
    expect(inspectObservedTemporalProjection(source, nomination, undefined).projection).toBeUndefined();
  });

  it.each(["to", "through"])("keeps the supported closed %s endpoint inclusive", (connector) => {
    expect(inspectObservedTemporalProjection(`I worked from 2016-01-01 ${connector} 2016-01-03.`, undefined, undefined).projection)
      .toMatchObject({ event_time_start: january.event_time_start, event_time_end: "2016-01-03T23:59:59.999Z", time_precision: "range" });
  });


});
