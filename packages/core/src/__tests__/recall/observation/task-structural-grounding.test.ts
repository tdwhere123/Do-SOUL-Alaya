import { SourceSemanticResourceLedger } from "@do-soul/alaya-protocol";
import { describe, expect, it } from "vitest";
import { admitGroundedObservation, admitGroundedObservations, requireHostSpan } from "../../../index.js";
import { catWith, makeExp } from "./task-selector-fixtures.js";

describe("structural task evidence grounding", () => {
  it("enforces pure structural/byte/algebraic invariants under verify_proposal_operands without prose date regexes", () => {
    const expSameDay = makeExp("r-op-1", "Purchased 2 laptops for 300 EUR (1e3 budget) and 416 and 341 EUR", "del-op1", "R01");
    const expDated = { ...expSameDay, recorded_at: "2023-05-20T05:26:00Z" };
    const cat1 = catWith(expDated, ["Purchased 2 laptops", "300 EUR (1e3 budget)", "416 and 341 EUR"]);
    const wordSpanId = requireHostSpan(cat1, "Purchased 2 laptops").span_id;
    const budgetSpanId = requireHostSpan(cat1, "300 EUR (1e3 budget)").span_id;
    const numsSpanId = requireHostSpan(cat1, "416 and 341 EUR").span_id;

    // 1. Rejects word-only value_quote, split numeric tokens ("3" in "300"), and ungrounded numeric values.
    expect(admitGroundedObservation(cat1, {
      observation_id: "op-smuggle-word", task_revision: "rev-op", root_id: expDated.root_id,
      source_version: expDated.source_version, content_digest: expDated.content_digest,
      mention_span_id: wordSpanId, value_quote: "Purchased",
      measure: { value: 440, unit: "EUR", kind: "extensive" },
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    }, { verify_proposal_operands: true })).toMatchObject({ status: "rejected", reason: "ungrounded_measure_operand" });

    expect(admitGroundedObservation(cat1, {
      observation_id: "op-split-3-300", task_revision: "rev-op", root_id: expDated.root_id,
      source_version: expDated.source_version, content_digest: expDated.content_digest,
      mention_span_id: budgetSpanId, value_quote: "3",
      measure: { value: 3, unit: "EUR", kind: "extensive" },
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    }, { verify_proposal_operands: true })).toMatchObject({ status: "rejected", reason: "ungrounded_measure_operand" });

    expect(admitGroundedObservation(cat1, {
      observation_id: "op-bad-num", task_revision: "rev-op", root_id: expDated.root_id,
      source_version: expDated.source_version, content_digest: expDated.content_digest,
      mention_span_id: numsSpanId, value_quote: "416 and 341 EUR",
      measure: { value: 440, unit: "EUR", kind: "extensive" },
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    }, { verify_proposal_operands: true })).toMatchObject({ status: "rejected", reason: "ungrounded_measure_operand" });

    expect(admitGroundedObservation(cat1, {
      observation_id: "op-bad-noquote", task_revision: "rev-op", root_id: expDated.root_id,
      source_version: expDated.source_version, content_digest: expDated.content_digest,
      mention_span_id: numsSpanId, measure: { value: 440, unit: "EUR", kind: "extensive" },
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    }, { verify_proposal_operands: true })).toMatchObject({ status: "rejected", reason: "ungrounded_measure_operand" });

    // 2. Admits scientific notation ("1e3" -> 1000) and ALWAYS strips effective_at_iso on undated proposals so recorded_at governs.
    const sciObs = admitGroundedObservation(cat1, {
      observation_id: "op-sci-1e3", task_revision: "rev-op", root_id: expDated.root_id,
      source_version: expDated.source_version, content_digest: expDated.content_digest,
      mention_span_id: budgetSpanId, value_quote: "1e3 budget",
      measure: { value: 1000, unit: "EUR", kind: "extensive" },
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "undated" }, effective_at_iso: "2023-05-20T23:59:59Z"
    }, { verify_proposal_operands: true });
    expect(sciObs.status).toBe("admitted");
    if (sciObs.status === "admitted") {
      expect(sciObs.observation.effective_at_iso).toBeUndefined();
      expect(sciObs.observation.recorded_at).toBe("2023-05-20T05:26:00Z");
    }

    // 3. Rejects ALL singular_instance measures under verify_proposal_operands (both contradicted "2 laptops" and unnumbered "bought a laptop"):
    // entity/event counting belongs strictly to identity_quotient, while measure requires explicit numeric literals.
    for (const [id, cat, exp, spanId, valueQuote] of [
      ["op-singular-2", cat1, expDated, wordSpanId, undefined],
      ["op-singular-word", cat1, expDated, wordSpanId, "Purchased"]
    ] as const) {
      expect(admitGroundedObservation(cat, {
        observation_id: id, task_revision: "rev-op", root_id: exp.root_id,
        source_version: exp.source_version, content_digest: exp.content_digest,
        mention_span_id: spanId, ...(valueQuote === undefined ? {} : { value_quote: valueQuote }),
        measure: { value: 1, unit: "laptop", kind: "extensive", basis: "singular_instance" },
        subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
      }, { verify_proposal_operands: true })).toMatchObject({ status: "rejected", reason: "ungrounded_measure_operand" });
    }

    const expZh = { ...makeExp("r-op-zh", "买了电脑用于测试", "del-opzh", "R02"), recorded_at: "2023-05-20T09:28:00Z" };
    const catZh = catWith(expZh, ["买了电脑"]);
    expect(admitGroundedObservation(catZh, {
      observation_id: "op-singular-zh", task_revision: "rev-op", root_id: expZh.root_id,
      source_version: expZh.source_version, content_digest: expZh.content_digest,
      mention_span_id: requireHostSpan(catZh, "买了电脑").span_id,
      measure: { value: 1, unit: "laptop", kind: "extensive", basis: "singular_instance" },
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    }, { verify_proposal_operands: true })).toMatchObject({ status: "rejected", reason: "ungrounded_measure_operand" });

    // 4. Exact zero vs tiny scientific literal, attached unit suffixes ("5km", ".5 km"), dashed tokens ("item-5"), and alphanumeric IDs ("3dd35ab").
    const expTok = makeExp("r-op-tok", "tiny 5e-10 delta; ran 5km and .5 km in item-5 ref 3dd35ab", "del-optok", "R05");
    const catTok = catWith(expTok, ["tiny 5e-10 delta; ran 5km and .5 km in item-5 ref 3dd35ab"]);
    const tokSpan = requireHostSpan(catTok, "tiny 5e-10 delta; ran 5km and .5 km in item-5 ref 3dd35ab").span_id;

    expect(admitGroundedObservation(catTok, {
      observation_id: "op-zero-not-5e-10", task_revision: "rev-op", root_id: expTok.root_id,
      source_version: expTok.source_version, content_digest: expTok.content_digest,
      mention_span_id: tokSpan, value_quote: "5e-10",
      measure: { value: 0, unit: "delta", kind: "extensive" },
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    }, { verify_proposal_operands: true })).toMatchObject({ status: "rejected", reason: "ungrounded_measure_operand" });

    for (const [id, vq, val, unit] of [
      ["op-unit-5km", "5km", 5, "km"],
      ["op-leading-dot", ".5 km", 0.5, "km"],
      ["op-dashed-item-5", "item-5", 5, "item"]
    ] as const) {
      expect(admitGroundedObservation(catTok, {
        observation_id: id, task_revision: "rev-op", root_id: expTok.root_id,
        source_version: expTok.source_version, content_digest: expTok.content_digest,
        mention_span_id: tokSpan, value_quote: vq,
        measure: { value: val, unit, kind: "extensive" },
        subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
      }, { verify_proposal_operands: true }).status).toBe("admitted");
    }

    expect(admitGroundedObservation(catTok, {
      observation_id: "op-id-3dd35ab", task_revision: "rev-op", root_id: expTok.root_id,
      source_version: expTok.source_version, content_digest: expTok.content_digest,
      mention_span_id: tokSpan, value_quote: "3dd35ab",
      measure: { value: 3, unit: "ref", kind: "extensive" },
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    }, { verify_proposal_operands: true })).toMatchObject({ status: "rejected", reason: "ungrounded_measure_operand" });

    // 5. Temporal structural invariants:
    // - Point interval [t, t] preserves matching effective_at_iso and strips mismatched effective_at_iso;
    // - Non-point intervals (full-day, intra-day 12:00..13:00, multi-day week) strip effective_at_iso against point-collapse;
    // - Missing caller_time_quote, full-span self-quote, or numeric-splitting caller_time_quote ("May 3" in "May 30") downgrades to undated;
    // - Split occurrence inside a shared time_span cannot claim sibling disjointness.
    const expInterval = {
      ...makeExp("r-op-int", "On May 30 Bob left; on May 3 Alice arrived; meeting 2023-05-19 at 12:00", "del-opint", "R03"),
      recorded_at: "2023-05-20T05:26:00Z"
    };
    const fullText = expInterval.text;
    const catInt = catWith(expInterval, [fullText, "On May 30 Bob left", "on May 3 Alice arrived", "meeting 2023-05-19 at 12:00"]);
    const fullSpanId = requireHostSpan(catInt, fullText).span_id;
    const bobSpanId = requireHostSpan(catInt, "On May 30 Bob left").span_id;
    const aliceSpanId = requireHostSpan(catInt, "on May 3 Alice arrived").span_id;
    const mtgSpanId = requireHostSpan(catInt, "meeting 2023-05-19 at 12:00").span_id;

    const pointInt = admitGroundedObservation(catInt, {
      observation_id: "op-point-int", task_revision: "rev-op", root_id: expInterval.root_id,
      source_version: expInterval.source_version, content_digest: expInterval.content_digest,
      mention_span_id: aliceSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2023-05-19T12:00:00Z", end_iso: "2023-05-19T12:00:00Z",
        time_span_id: mtgSpanId, caller_time_quote: "2023-05-19 at 12:00"
      },
      effective_at_iso: "2023-05-19T12:00:00Z"
    }, { verify_proposal_operands: true });
    if (pointInt.status === "admitted") {
      expect(pointInt.observation.temporal_reading.kind).toBe("interval");
      expect(pointInt.observation.effective_at_iso).toBe("2023-05-19T12:00:00Z");
    }

    for (const [id, tSpanId, startIso, endIso, effIso, quote, expectedKind] of [
      ["op-nonpoint-day", aliceSpanId, "2023-05-03T00:00:00Z", "2023-05-03T23:59:59Z", "2023-05-03T12:00:00Z", "May 3", "interval"],
      ["op-nonpoint-hour", mtgSpanId, "2023-05-19T12:00:00Z", "2023-05-19T13:00:00Z", "2023-05-19T12:30:00Z", "12:00", "interval"],
      ["op-nonpoint-week", aliceSpanId, "2023-05-01T00:00:00Z", "2023-05-07T23:59:59Z", "2023-05-03T00:00:00Z", "May 3", "interval"],
      ["op-missing-quote", aliceSpanId, "2023-05-03T00:00:00Z", "2023-05-03T23:59:59Z", "2023-05-03T00:00:00Z", undefined, "undated"]
    ] as const) {
      const res = admitGroundedObservation(catInt, {
        observation_id: id, task_revision: "rev-op", root_id: expInterval.root_id,
        source_version: expInterval.source_version, content_digest: expInterval.content_digest,
        mention_span_id: aliceSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
        temporal_reading: {
          kind: "interval", start_iso: startIso, end_iso: endIso, time_span_id: tSpanId,
          ...(quote === undefined ? {} : { caller_time_quote: quote })
        },
        effective_at_iso: effIso
      }, { verify_proposal_operands: true });
      expect(res.status).toBe("admitted");
      if (res.status === "admitted") {
        expect(res.observation.temporal_reading.kind).toBe(expectedKind);
        expect(res.observation.effective_at_iso).toBeUndefined();
      }
    }

    const splitMay30 = admitGroundedObservation(catInt, {
      observation_id: "op-split-may30", task_revision: "rev-op", root_id: expInterval.root_id,
      source_version: expInterval.source_version, content_digest: expInterval.content_digest,
      mention_span_id: bobSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2023-05-03T00:00:00Z", end_iso: "2023-05-03T23:59:59Z",
        time_span_id: bobSpanId, caller_time_quote: "May 3"
      }
    }, { verify_proposal_operands: true });
    if (splitMay30.status === "admitted") expect(splitMay30.observation.temporal_reading.kind).toBe("undated");

    // Batch sibling check: Bob citing shared fullSpanId with "May 3" cannot use the split "May 3" inside "May 30" to claim disjointness from Alice!
    const siblingBatch = admitGroundedObservations(catInt, [
      {
        observation_id: "sib-bob", task_revision: "rev-op", root_id: expInterval.root_id,
        source_version: expInterval.source_version, content_digest: expInterval.content_digest,
        mention_span_id: bobSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
        temporal_reading: {
          kind: "interval", start_iso: "2023-05-03T00:00:00Z", end_iso: "2023-05-03T23:59:59Z",
          time_span_id: fullSpanId, caller_time_quote: "May 3"
        }
      },
      {
        observation_id: "sib-alice", task_revision: "rev-op", root_id: expInterval.root_id,
        source_version: expInterval.source_version, content_digest: expInterval.content_digest,
        mention_span_id: aliceSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
        temporal_reading: {
          kind: "interval", start_iso: "2023-05-03T00:00:00Z", end_iso: "2023-05-03T23:59:59Z",
          time_span_id: fullSpanId, caller_time_quote: "May 3"
        }
      }
    ], { verify_proposal_operands: true });
    expect(siblingBatch.admitted.find((o) => o.observation_id === "sib-bob")?.temporal_reading.kind).toBe("undated");
    expect(siblingBatch.admitted.find((o) => o.observation_id === "sib-alice")?.temporal_reading.kind).toBe("interval");

    // 6. Unspaced CJK numeric boundaries ("在6月12日开会买了3台电脑；温度-5度"), whole-span time_span_id != mention_span_id check, and linear/sibling metering.
    const expCjk = makeExp("r-op-cjk", "在6月12日开会买了3台电脑；温度-5度；备注单句", "del-opcjk", "R09");
    const catCjk = catWith(expCjk, ["在6月12日开会买了3台电脑", "温度-5度", "备注单句"]);
    const cjkSpanId = requireHostSpan(catCjk, "在6月12日开会买了3台电脑").span_id;
    const negCjkSpanId = requireHostSpan(catCjk, "温度-5度").span_id;
    const noteSpanId = requireHostSpan(catCjk, "备注单句").span_id;

    expect(admitGroundedObservation(catCjk, {
      observation_id: "op-cjk-flip-sign", task_revision: "rev-op", root_id: expCjk.root_id,
      source_version: expCjk.source_version, content_digest: expCjk.content_digest,
      mention_span_id: negCjkSpanId, value_quote: "5度",
      measure: { value: 5, unit: "度", kind: "intensive" },
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    }, { verify_proposal_operands: true })).toMatchObject({ status: "rejected", reason: "ungrounded_measure_operand" });

    expect(admitGroundedObservation(catCjk, {
      observation_id: "op-cjk-keep-neg", task_revision: "rev-op", root_id: expCjk.root_id,
      source_version: expCjk.source_version, content_digest: expCjk.content_digest,
      mention_span_id: negCjkSpanId, value_quote: "-5度",
      measure: { value: -5, unit: "度", kind: "intensive" },
      subject_match: "true", category_match: "true", realization_state: "realized_current", temporal_reading: { kind: "undated" }
    }, { verify_proposal_operands: true }).status).toBe("admitted");

    const splitCjk = admitGroundedObservation(catCjk, {
      observation_id: "op-cjk-split-12", task_revision: "rev-op", root_id: expCjk.root_id,
      source_version: expCjk.source_version, content_digest: expCjk.content_digest,
      mention_span_id: cjkSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2023-06-01T00:00:00Z", end_iso: "2023-06-01T23:59:59Z",
        time_span_id: cjkSpanId, caller_time_quote: "6月1"
      }
    }, { verify_proposal_operands: true });
    if (splitCjk.status === "admitted") expect(splitCjk.observation.temporal_reading.kind).toBe("undated");

    const validCjk = admitGroundedObservation(catCjk, {
      observation_id: "op-cjk-valid-12", task_revision: "rev-op", root_id: expCjk.root_id,
      source_version: expCjk.source_version, content_digest: expCjk.content_digest,
      mention_span_id: cjkSpanId, value_quote: "3台",
      measure: { value: 3, unit: "台", kind: "extensive" },
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2023-06-12T00:00:00Z", end_iso: "2023-06-12T23:59:59Z",
        time_span_id: cjkSpanId, caller_time_quote: "6月12日"
      }
    }, { verify_proposal_operands: true });
    expect(validCjk.status).toBe("admitted");
    if (validCjk.status === "admitted") expect(validCjk.observation.temporal_reading.kind).toBe("interval");

    const wholeSeparateTimeSpan = admitGroundedObservation(catCjk, {
      observation_id: "op-whole-other-timespan", task_revision: "rev-op", root_id: expCjk.root_id,
      source_version: expCjk.source_version, content_digest: expCjk.content_digest,
      mention_span_id: cjkSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: {
        kind: "interval", start_iso: "2023-06-12T00:00:00Z", end_iso: "2023-06-12T23:59:59Z",
        time_span_id: noteSpanId, caller_time_quote: "备注单句"
      }
    }, { verify_proposal_operands: true });
    if (wholeSeparateTimeSpan.status === "admitted") expect(wholeSeparateTimeSpan.observation.temporal_reading.kind).toBe("undated");

    const repeated = "a".repeat(256);
    const expRep = makeExp("r-op-rep", repeated, "del-oprep", "R10");
    const catRep = catWith(expRep, [repeated]);
    const repSpanId = requireHostSpan(catRep, repeated).span_id;
    const tinyMeter = new SourceSemanticResourceLedger({ work_units: 20, memory_bytes: 65_536 });
    expect(() =>
      admitGroundedObservation(catRep, {
        observation_id: "op-rep-meter", task_revision: "rev-op", root_id: expRep.root_id,
        source_version: expRep.source_version, content_digest: expRep.content_digest,
        mention_span_id: repSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
        temporal_reading: {
          kind: "interval", start_iso: "2023-06-12T00:00:00Z", end_iso: "2023-06-12T23:59:59Z",
          time_span_id: repSpanId, caller_time_quote: "aa"
        }
      }, { verify_proposal_operands: true, meter: tinyMeter })
    ).toThrow(/quote (?:span scan|match hit)/);

    const noOverlapBatchMeter = new SourceSemanticResourceLedger({ work_units: 100, memory_bytes: 65_536 });
    admitGroundedObservations(catCjk, [
      {
        observation_id: "sib-m1", task_revision: "rev-op", root_id: expCjk.root_id,
        source_version: expCjk.source_version, content_digest: expCjk.content_digest,
        mention_span_id: cjkSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
        temporal_reading: { kind: "interval", start_iso: "2023-06-12T00:00:00Z", end_iso: "2023-06-12T23:59:59Z", time_span_id: cjkSpanId, caller_time_quote: "6月12日" }
      },
      {
        observation_id: "sib-m2", task_revision: "rev-op", root_id: expCjk.root_id,
        source_version: expCjk.source_version, content_digest: expCjk.content_digest,
        mention_span_id: noteSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
        temporal_reading: { kind: "undated" }
      }
    ], { verify_proposal_operands: true, meter: noOverlapBatchMeter });
    const singleMeter = new SourceSemanticResourceLedger({ work_units: 100, memory_bytes: 65_536 });
    admitGroundedObservation(catCjk, {
      observation_id: "sib-m1", task_revision: "rev-op", root_id: expCjk.root_id,
      source_version: expCjk.source_version, content_digest: expCjk.content_digest,
      mention_span_id: cjkSpanId, subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "interval", start_iso: "2023-06-12T00:00:00Z", end_iso: "2023-06-12T23:59:59Z", time_span_id: cjkSpanId, caller_time_quote: "6月12日" }
    }, { verify_proposal_operands: true, meter: singleMeter });
    // Even without overlapping siblings, batch interval locality debits sibling scan work (> single + 1 undated admission).
    expect(noOverlapBatchMeter.spentWork).toBeGreaterThan(singleMeter.spentWork + 1);
  });
});
