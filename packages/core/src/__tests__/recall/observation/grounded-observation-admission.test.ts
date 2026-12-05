import { SourceSemanticResourceLedger, type GroundedObservationInput } from "@do-soul/alaya-protocol";
import { describe, expect, it } from "vitest";
import { admitGroundedObservation, issueHostSpanCatalog, reduceTaskEvidence, requireHostSpan } from "../../../index.js";
import { admitFullCallerObservation } from "../../../recall/observation/grounded-observation-admission.js";
import { partitionObservations } from "../../../recall/observation/delivery-span-recovery.js";
import { versionedPinKey } from "../../../recall/observation/physical-interval-coverage.js";
import { citedClauses } from "../../../recall/observation/cited-observation-clause.js";
import { compilePositiveRequirement, groundObservationRealization } from "../../../recall/observation/positive-constraint-grounding.js";
import { baseContract, catalogWithSubs, makeExposure } from "./task-evidence-fixtures.js";

const recordedAt = "2023-06-15T19:26:00.000Z";

function admitTemporalProposal(text: string, quote: string, startIso = recordedAt) {
  const exposure = makeExposure({ root_id: "carrier", text, recorded_at: recordedAt });
  const catalog = catalogWithSubs(exposure, []);
  const span = requireHostSpan(catalog, text);
  return admitGroundedObservation(catalog, {
    observation_id: "observation", root_id: exposure.root_id, source_version: exposure.source_version,
    content_digest: exposure.content_digest, mention_span_id: span.span_id,
    subject_match: "true", category_match: "true", realization_state: "realized_current",
    temporal_reading: {
      kind: "interval", start_iso: startIso, end_iso: startIso,
      time_span_id: span.span_id, caller_time_quote: quote
    },
    effective_at_iso: startIso
  }, { verify_proposal_operands: true });
}

describe("caller event time admission", () => {
  it.each([
    ["I read the edition with 440 pages last year.", "440 pages"],
    ["This edition has 352 pages.", "352 pages"],
    ["We enjoyed the conversation at your cousin Rachel's baby shower.", "at your cousin Rachel's baby shower"],
    ["The shipment weighed 1300 kilograms.", "1300 kilograms"]
  ])("keeps the quote %s but removes the proposed recording-time event interval", (text, quote) => {
    const result = admitTemporalProposal(text, quote);
    expect(result).toMatchObject({
      status: "admitted", observation: {
        verbatim_text: text, recorded_at: recordedAt, temporal_reading: { kind: "undated" }
      }
    });
    expect(result.status === "admitted" && result.observation.effective_at_iso).toBeUndefined();
  });

  it.each([
    ["February 14, 2023", "2023-02-14", "2023-02-14"],
    ["last Saturday", "2023-06-10", "2023-06-10"],
    ["2023-05-20", "2023-05-20", "2023-05-20"],
    ["December 2022", "2022-12-01", "2022-12-31"],
    ["two weeks ago", "2023-06-01", "2023-06-01"],
    ["2023年5月20日", "2023-05-20", "2023-05-20"],
    ["2023", "2023-01-01", "2023-12-31"]
  ])("recomputes the civil interval for %s despite different nominated bounds", (quote, start, end) => {
    expect(admitTemporalProposal(`The event took place ${quote}.`, quote, "2040-01-01T12:30:00.000Z")).toMatchObject({
      status: "admitted", observation: {
        recorded_at: recordedAt, temporal_reading: { kind: "interval", start_iso: `${start}T00:00:00.000Z`, end_iso: `${end}T23:59:59.999Z` }
      }
    });
  });

  it.each(["February 14", "in December", "１２：３０"])("does not use caller bounds to complete %s", (quote) => {
    expect(admitTemporalProposal(`The event took place ${quote}.`, quote)).toMatchObject({
      status: "admitted", observation: { temporal_reading: { kind: "undated" } }
    });
  });
});

describe("caller state value admission", () => {
  function admitState(
    source: string, stateValue: string, measure?: GroundedObservationInput["measure"],
    { mention = source, support, valueQuote, startByte = 0, moreAfter = false, pinned = false }:
      { mention?: string; support?: string; valueQuote?: string; startByte?: number; moreAfter?: boolean; pinned?: boolean } = {}
  ) {
    const exposure = makeExposure({ root_id: "state-source", text: source,
      start_byte: startByte, end_byte: startByte + Buffer.byteLength(source), more_after: moreAfter });
    const catalog = pinned ? issueHostSpanCatalog(exposure, { pin_span_ids: true })
      : catalogWithSubs(exposure, support === undefined ? [mention] : [mention, support]);
    const input = {
      observation_id: "observation", root_id: exposure.root_id, source_version: exposure.source_version,
      content_digest: exposure.content_digest, mention_span_id: requireHostSpan(catalog, mention).span_id,
      ...(support === undefined ? {} : { supporting_span_ids: [requireHostSpan(catalog, support).span_id] }),
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "undated" }, state_value: stateValue
    } as const;
    const direct = admitGroundedObservation(catalog, input);
    if (direct.status !== "admitted") throw new Error(direct.detail);
    // Construct the full caller row independently of both proposal admission paths.
    const legacyRow = { ...direct.observation, ...(measure === undefined ? {} : { measure }) };
    const proposalInput = { ...input, measure, ...(valueQuote === undefined ? {} : { value_quote: valueQuote }) };
    return {
      proposal: admitGroundedObservation(catalog, proposalInput, { verify_proposal_operands: true }),
      direct: admitGroundedObservation(catalog, proposalInput),
      fullCallerRow: admitFullCallerObservation(legacyRow, "rev-1", undefined, undefined, { exposures: [exposure] }),
      legacyRow, exposure
    };
  }

  const handle = String.raw`@jessica\_poole\_jewellery`;
  const measure = (value: number, unit: string) => ({ kind: "intensive", value, unit } as const);

  it.each([
    ["I took a 5-day camping trip.", "5-day", 5, "days", "days"],
    ["I took a 3-day camping trip.", "3-day", 3, "days", "days"],
    ["I took a 5-Day camping trip.", "5-Day", 5, "days", "days"],
    ["I helped raise $2,000 for the library.", "$2,000", 2000, "money", "USD"],
    ["I donated $500 to the food bank.", "$500", 500, "dollars", "USD"],
    ["I spent $250 on supplies.", "$250", 250, "USD", "USD"]
  ])("grounds the complete literal in %s", (text, literal, value, proposedUnit, groundedUnit) => {
    const { proposal, fullCallerRow } = admitState(text, literal, measure(value, proposedUnit), { valueQuote: literal });
    for (const result of [proposal, fullCallerRow]) expect(result).toMatchObject({
      status: "admitted", observation: { state_value: literal, measure: { value, unit: groundedUnit } }
    });
  });

  it.each([
    ["I took a trip for about 5-day stretches.", "about 5-day", 5, "days"],
    ["I took a 2-3-day trip.", "2-3-day", 3, "days"],
    ["I took a 5-day to 7-day camping trip.", "5-day to 7-day", 7, "days"],
    ["I took a 5-day to 7-day camping trip.", "5-day to 7-day", 5, "days"],
    ["I took a 5- to 7-day camping trip.", "5- to 7-day", 7, "days"],
    ["I took a 5-7-day camping trip.", "5-7-day", 7, "days"],
    ["I spent 5 dollars.", "5 dollars", 5, "days"],
    ["The tag was X-5-day.", "X-5-day", 5, "days"],
    ["The date code was 2023-05-day.", "2023-05-day", 5, "days"],
    ["The test label was +5-day.", "+5-day", 5, "days"],
    ["The test label was -5-day.", "-5-day", -5, "days"],
    ["I will donate $500 to the library.", "$500", 500, "money"],
    ["I donated $500 CAD to the library.", "$500 CAD", 500, "USD"],
    ["Remember when I got pre-approved for $400,000?", "$400,000", 400000, "dollars"],
    ["I raised over $1,000.", "over $1,000", 1000, "USD"],
    ["I raised $500 or so.", "$500 or so", 500, "USD"],
    ["I raised $500 ish.", "$500 ish", 500, "USD"],
    ["I raised $500 plus.", "$500 plus", 500, "USD"],
    ["I raised $500+.", "$500+", 500, "USD"],
    ["I raised $500 or more.", "$500 or more", 500, "USD"],
    ["I raised $500 or less.", "$500 or less", 500, "USD"],
    ["I raised $500 approx.", "$500 approx", 500, "USD"],
    ["I raised $5 million.", "$5 million", 5, "USD"],
    ["I raised $5M.", "$5M", 5, "USD"],
    ["I raised between $900 and $1,000.", "between $900 and $1,000", 1000, "USD"]
  ])("keeps %s out of exact arithmetic", (text, literal, value, unit) => {
    const { proposal, fullCallerRow } = admitState(text, literal, measure(value, unit), { valueQuote: literal });
    for (const result of [proposal, fullCallerRow]) expect(result).toMatchObject({
      status: "admitted", observation: { state_value: literal }
    });
    for (const result of [proposal, fullCallerRow]) {
      expect(result.status === "admitted" && result.observation.measure).toBeUndefined();
    }
  });

  it.each([
    [`Follow ${handle}.`, handle, undefined],
    [`Follow ${handle}.`, "@jessica_poole_jewellery", undefined, handle],
    ["Moved to NEW\n  YORK.", "New York", undefined, "NEW\n  YORK"],
    ["Humidity is 61%.", "61 percent", measure(61, "%")],
    ["Humidity is 40 percent.", "40%", measure(40, "%")],
    ["The shipment weighed 1,300 kilograms.", "1300", measure(1300, "kilograms")],
    ["The shipment weighed 1,300kg.", "1300", measure(1300, "kg")],
    ["水溫為61.0度。", "61度", measure(61, "度")]
  ] as const)("admits a grounded state value %s / %s", (text, value, operand, display = value) => {
    const { proposal, fullCallerRow } = admitState(text, value, operand);
    for (const result of [proposal, fullCallerRow]) {
      expect(result).toMatchObject({ status: "admitted", observation: { state_value: display } });
    }
  });

  it.each([
    [`Follow ${handle}.`, "@jessica_pole_jewellery", undefined],
    [`Follow ${handle}.`, "@jessica_poole", undefined],
    ["Follow @example.shop.", "@example", undefined],
    ["Follow @shop_24.", "@shop_2", undefined],
    ["The shipment weighed 1300 kilograms.", "300", undefined],
    ["The temperature was -40 degrees.", "40 degrees", undefined],
    ["Humidity is 61%.", "60 percent", measure(61, "%")],
    ["The counter shows 9,007,199,254,740,992.", "9007199254740993", measure(9_007_199_254_740_992, "items")],
    ["The shipment weighed 40 kilograms.", "40%", measure(40, "kilograms")]
  ] as const)("rejects an ungrounded state value %s / %s", (text, value, operand) => {
    const { proposal, fullCallerRow } = admitState(text, value, operand);
    for (const result of [proposal, fullCallerRow]) {
      expect(result).toMatchObject({ status: "rejected", reason: "quote_mismatch", detail: expect.stringContaining("state_value") });
    }
  });

  it("grounds a state value in an explicitly cited supporting span", () => {
    const text = `Here is my new handle. Follow ${handle}.`;
    const value = "@jessica_poole_jewellery";
    const mention = "Here is my new handle.";
    expect(admitState(text, value, undefined, { mention }).proposal).toMatchObject({ status: "rejected" });
    expect(admitState(text, value, undefined, { mention, support: handle }).proposal).toMatchObject({ status: "admitted" });
  });

  it.each([
    ["追蹤 @example.shop.", "追蹤 @example.", "@example"],
    ["The temperature is 12.5 degrees.", "The temperature is 12.", "12"]
  ])("rejects a partial token from a sentence-split citation in %s", (text, mention, value) => {
    const { proposal, fullCallerRow, legacyRow, exposure } = admitState(text, value, undefined, { mention });
    for (const result of [proposal, fullCallerRow]) expect(result).toMatchObject({ status: "rejected", reason: "quote_mismatch" });
    const recoverable: typeof legacyRow[] = [], dropped: string[] = [];
    partitionObservations([legacyRow], new Map([[versionedPinKey(exposure, exposure.workspace_id), [exposure]]]),
      exposure.workspace_id, new SourceSemanticResourceLedger({ work_units: 10000, memory_bytes: 100000 }), recoverable, dropped, true);
    expect(recoverable).toEqual([]);
    expect(dropped).toEqual([legacyRow.observation_id]);
  });

  it("checks the enclosing token even when supporting spans carry the state value", () => {
    const text = "Check my profile. Follow @example.shop.";
    expect(admitState(text, "@example", undefined, { mention: "Check my profile.", support: "Follow @example." }).fullCallerRow)
      .toMatchObject({ status: "rejected", reason: "quote_mismatch" });
    expect(admitState(text, "@example.shop", undefined, { mention: "Check my profile.", support: "@example.shop" }).proposal)
      .toMatchObject({ status: "admitted" });
  });

  it("checks a full caller row against its issued slice when a wider overlapping exposure stops at the citation", () => {
    const text = "Follow @example.shop.";
    const citation = "Follow @example.";
    const prefix = "See the account. ";
    const exposure = makeExposure({ root_id: "handle", start_byte: prefix.length, end_byte: prefix.length + text.length, text });
    const other = { ...exposure, start_byte: 0, end_byte: prefix.length + citation.length, text: prefix + citation };
    const catalog = issueHostSpanCatalog(exposure, { pin_span_ids: true, requested_subspans: [{ rel_start: 0, rel_end: citation.length }] });
    const span = requireHostSpan(catalog, citation);
    const row = admitGroundedObservation(catalog, {
      observation_id: "handle", root_id: exposure.root_id, source_version: exposure.source_version,
      content_digest: exposure.content_digest, mention_span_id: span.span_id,
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "undated" }, state_value: "@example"
    });
    if (row.status !== "admitted") throw new Error(row.detail);
    expect(admitFullCallerObservation(row.observation, "rev-1", undefined, undefined, { exposures: [exposure, other] }))
      .toMatchObject({ status: "rejected", reason: "quote_mismatch" });
  });

  it("rejects a contradictory state value and strips a measure with an unwitnessed unit", () => {
    const earlier = admitState("Humidity was 40%, now 61%.", "40%", measure(61, "%"), { valueQuote: "61%" });
    const wrongUnit = admitState("The distance was 61 kilometers.", "61 kilometers", measure(61, "miles"));
    for (const result of [earlier.proposal, earlier.fullCallerRow]) {
      expect(result).toMatchObject({ status: "rejected", reason: "quote_mismatch" });
    }
    for (const result of [wrongUnit.proposal, wrongUnit.fullCallerRow]) {
      expect(result).toMatchObject({ status: "admitted", observation: { state_value: "61 kilometers" } });
      expect(result.status === "admitted" && result.observation.measure).toBeUndefined();
    }
  });

  it("accepts an exact decimal restatement of the quoted measure", () => {
    const results = admitState("The humidity is 61.0%.", "61 percent", measure(61, "percent"), { valueQuote: "61.0%" });
    for (const result of [results.proposal, results.fullCallerRow]) {
      expect(result).toMatchObject({ status: "admitted", observation: { state_value: "61 percent", measure: { unit: "percent" } } });
    }
  });

  it("requires the exact decimal in the cited value_quote even when another number rounds to it", () => {
    const { proposal } = admitState("Readings: 61% and 61.00000000000001%.", "61 percent", measure(61, "%"),
      { valueQuote: "61.00000000000001%" });
    expect(proposal).toMatchObject({ status: "rejected", reason: "quote_mismatch" });
  });

  it.each([false, true])("rejects clipped state tokens at admission and recovery with pinned handles set to %s", (pinned) => {
    const scenarios = [
      { text: "Follow @example.", value: "@example", startByte: 0, moreAfter: true },
      { text: "Follow @example\\", value: "@example", startByte: 0, moreAfter: true },
      { text: "Value 12.", value: "12", startByte: 0, moreAfter: true },
      { text: "shop is my handle.", value: "shop", startByte: 18, moreAfter: false },
      { text: "12 is the number.", value: "12", startByte: 6, moreAfter: false }
    ];
    for (const { text, value, startByte, moreAfter } of scenarios) {
      const { proposal, fullCallerRow, legacyRow, exposure } = admitState(text, value, undefined, { pinned, startByte, moreAfter });
      expect(proposal).toMatchObject({ status: "rejected", reason: "quote_mismatch" });
      expect(fullCallerRow).toMatchObject({ status: "rejected", reason: "quote_mismatch" });
      const recoverable: typeof legacyRow[] = [], dropped: string[] = [];
      partitionObservations([legacyRow], new Map([[versionedPinKey(exposure, exposure.workspace_id), [exposure]]]),
        exposure.workspace_id, new SourceSemanticResourceLedger({ work_units: 10000, memory_bytes: 100000 }), recoverable, dropped, true);
      expect(recoverable).toEqual([]);
      expect(dropped).toEqual([legacyRow.observation_id]);
    }
  });

  it("admits state tokens with an in-slice delimiter or a verified source end", () => {
    for (const [text, startByte, moreAfter] of [["Follow @example.", 0, false], [" @example is the", 12, true]] as const) {
      const result = admitState(text, "@example", undefined, { startByte, moreAfter, pinned: true });
      expect(result.proposal).toMatchObject({ status: "admitted" });
      expect(result.fullCallerRow).toMatchObject({ status: "admitted" });
    }
  });

  it("requires the verbatim hyphenated page count when no matching measure is supplied", () => {
    const text = "I just finished a 416-page novel.";
    expect(admitState(text, "416 pages").proposal).toMatchObject({ status: "rejected", reason: "quote_mismatch" });
    expect(admitState(text, "416-page").proposal).toMatchObject({ status: "admitted", observation: { state_value: "416-page" } });
  });

  it("grounds the measure unit when a scalar state omits it", () => {
    const result = admitState("Distance was 61 kilometers", "61", measure(61, "miles"), { valueQuote: "61" });
    for (const path of [result.proposal, result.direct, result.fullCallerRow]) {
      expect(path).toMatchObject({ status: "admitted", observation: { state_value: "61" } });
      expect(path.status === "admitted" && path.observation.measure).toBeUndefined();
    }
    expect(admitState("Distance was 61 kilometers", "61", measure(61, "kilometers")).proposal)
      .toMatchObject({ status: "admitted" });
    expect(admitState("Price was USD 61", "USD 61", measure(61, "EUR")).proposal)
      .toMatchObject({ status: "admitted", observation: { state_value: "USD 61" } });
  });

  it.each(["over", "more than", "at least", "under", "less than", "about", "around", "~"])(
    "strips a scalar state whose enclosing source qualifies it with %s", (qualifier) => {
      const { proposal, fullCallerRow } = admitState(`The fee was ${qualifier} $1,000.`, "1,000");
      for (const result of [proposal, fullCallerRow]) {
        expect(result.status).toBe("admitted");
        expect(result.status === "admitted" && result.observation.state_value).toBeUndefined();
      }
    }
  );

  it.each(["between 900 and 1,000", "from 900 to 1,000", "900 to 1,000", "900-1,000", "900–1,000", "between 900 US dollars and 1,000"])(
    "withholds both exact endpoints of %s from state and measure", (range) => {
      for (const [display, value] of [["900", 900], ["1,000", 1000]] as const) {
        for (const operand of [undefined, measure(value, "dollars")]) {
          const { proposal, fullCallerRow } = admitState(`The fee was ${range} dollars.`, display, operand);
          for (const result of [proposal, fullCallerRow]) {
            expect(result.status).toBe("admitted");
            expect(result.status === "admitted" && result.observation.state_value).toBeUndefined();
            expect(result.status === "admitted" && result.observation.measure).toBeUndefined();
          }
        }
      }
    }
  );

  it("grounds qualitative state and numeric measure independently", () => {
    const text = "Pump is online at 61 rpm";
    const result = admitState(text, "online", measure(61, "rpm"), { valueQuote: "61 rpm" });
    for (const path of [result.proposal, result.direct, result.fullCallerRow]) {
      expect(path).toMatchObject({ status: "admitted", observation: { state_value: "online", measure: { value: 61, unit: "rpm" } } });
    }
    expect(admitState(text, "offline", measure(61, "rpm")).proposal).toMatchObject({ status: "rejected", reason: "quote_mismatch" });
    expect(admitState(text, "online", measure(60, "rpm")).proposal).toMatchObject({ status: "rejected", reason: "ungrounded_measure_operand" });
  });

  it("keeps a witnessed qualitative state while stripping a measure with an absent unit", () => {
    const { proposal, direct, fullCallerRow } = admitState("Pump is online at 61 rpm", "online", measure(61, "miles"),
      { valueQuote: "61 rpm" });
    for (const path of [proposal, direct, fullCallerRow]) {
      expect(path).toMatchObject({ status: "admitted", observation: { state_value: "online" } });
      expect(path.status === "admitted" && path.observation.measure).toBeUndefined();
    }
  });
});

describe("governing event clauses", () => {
  it.each(["and", "and then", "but", "then"])("keeps time attached to a predicate after %s", (connector) => {
    const parts = citedClauses(`I attended a dinner party long ago ${connector} painted the studio yesterday.`);
    expect(parts.map(({ text }) => text.trim())).toEqual([
      "I attended a dinner party long ago", `${connector} painted the studio yesterday.`
    ]);
  });

  it("keeps a coordinated object in one event clause", () => {
    expect(citedClauses("I bought paint and brushes yesterday.")).toHaveLength(1);
  });

  it("keeps the date after an explicit sequence marker local regardless of verb spelling", () => {
    for (const connector of [" and then", "; then", ", then"]) {
      const text = `I attended a dinner party long ago${connector} swam yesterday.`;
      expect(admitTemporalProposal(text, "yesterday")).toMatchObject({
        status: "admitted", observation: { temporal_reading: { kind: "undated" } }
      });
    }
  });

  it("inherits the modal or negation on a coordinated predicate with a shared subject", () => {
    for (const [prefix, state] of [
      ["would have skipped", "planned_or_hypothetical"],
      ["never skipped", "unknown"], ["didn't skip", "unknown"],
      ["skipped", "realized_current"]
    ] as const) {
      const exposure = makeExposure({ root_id: "event", text: `I ${prefix} class and attended a dinner party instead.` });
      const mention = requireHostSpan(catalogWithSubs(exposure, ["attended a dinner party"]), "attended a dinner party");
      expect(groundObservationRealization({ realization_state: "realized_current" }, mention, exposure))
        .toEqual({ realization_state: state });
    }
  });

  it.each([
    "decided against attending", "opted out of attending", "skipped", "missed", "cancelled", "was supposed to attend",
    "meant to attend", "wanted to attend", "hoped to attend", "tried to attend", "failed to attend", "forgot to attend",
    "almost attended"
  ])("does not realize an event governed by %s", (frame) => {
    const exposure = makeExposure({ root_id: "event", text: `I ${frame} the dinner party.` });
    const catalog = catalogWithSubs(exposure, ["the dinner party"]);
    const mention = requireHostSpan(catalog, "the dinner party");
    expect(groundObservationRealization({
      realization_state: "realized_current", realization_guard: { op: "const", value: true }
    }, mention, exposure)).toEqual({ realization_state: "planned_or_hypothetical" });
  });
});

describe("caller category qualification", () => {
  const exposureFor = (text: string) => makeExposure({ root_id: "category", text, more_after: false });

  function admit(text: string, question: string, canonicalKey?: string, category_match: GroundedObservationInput["category_match"] = "true",
    state?: { value: string; quote: string }) {
    const exposure = exposureFor(text);
    const mention = state?.quote ?? text;
    const catalog = catalogWithSubs(exposure, state === undefined ? [] : [mention]);
    return admitGroundedObservation(catalog, {
      observation_id: "observation", root_id: exposure.root_id, source_version: exposure.source_version,
      content_digest: exposure.content_digest, mention_span_id: requireHostSpan(catalog, mention).span_id,
      task_revision: "rev-1",
      subject_match: "true", category_match, realization_state: "realized_current",
      temporal_reading: { kind: "undated" }, canonical_key: canonicalKey, state_value: state?.value
    }, { verify_proposal_operands: true, host_question: {
      text: question, contract: baseContract(state === undefined ? {} : { target_subject: "Rachel" })
    } });
  }

  it.each([
    ["I'm thinking about whether Rachel moved to Boston.", "Rachel moved to Boston.", "Boston", "unknown"],
    ["I imagined a fictional Rachel who moved to Boston.", "Rachel who moved to Boston.", "Boston", "unknown"],
    ["I'm thinking about visiting my friend Rachel who recently moved to a new apartment in the city.",
      "Rachel who recently moved to a new apartment in the city.", "a new apartment in the city", "true"]
  ] as const)("grounds the state category of a clipped clause in %s", (text, quote, value, category_match) => {
    expect(admit(text, "Where did Rachel move to?", undefined, "unknown", { value, quote }))
      .toMatchObject({ status: "admitted", observation: { category_match } });
  });

  it("rejects an invented suffix on a witnessed CJK canonical key", () => {
    const text = "I read a book called 沙丘.";
    expect(admit(text, "Which book did I read?", "沙丘虚构")).toMatchObject({ status: "rejected", reason: "quote_mismatch" });
    expect(admit(text, "Which book did I read?", "沙丘")).toMatchObject({ status: "admitted", observation: { canonical_key: "沙丘" } });
  });

  it("retains a category guard on an independently witnessed predicate", () => {
    const category = { kind: "guarded", guard: { op: "var", var_id: "actual-trip" } } as const;
    expect(admit("I took a camping trip.", "How many camping trips did I take?", undefined, category))
      .toMatchObject({ status: "admitted", observation: { category_match: category } });
  });

  it.each([
    ["I attended a dinner party with Miss Jones.", "realized_current", 1],
    ["A conflict with work forced me to miss the dinner party.", "planned_or_hypothetical", 0],
    ["I always miss both dinner parties.", "planned_or_hypothetical", 0]
  ])("grounds attendance realization and count for %s", (text, realization, count) => {
    const result = admit(text, "How many dinner parties did I attend?");
    expect(result).toMatchObject({ status: "admitted", observation: { realization_state: realization } });
    if (result.status !== "admitted") throw new Error(result.detail);
    const reduction = reduceTaskEvidence({
      contract: baseContract(), observations: [result.observation], exposures: [exposureFor(text)]
    });
    expect(reduction.observed_count_bounds.min).toBe(count);
  });

  it("admits standalone titles with either apostrophe and still rejects a finite clause as a title", () => {
    const question = "Which book did I read?";
    for (const title of ["Charlotte's Web", "Charlotte’s Web"]) {
      expect(admit(title, question)).toMatchObject({ status: "admitted", observation: { category_match: "true" } });
    }
    expect(admit("The thermometer broke.", question)).toMatchObject({ status: "admitted", observation: { category_match: "unknown" } });
  });
});

it("reads the grammatical subject from a reopened clause when the cited event starts at its verb", () => {
  const text = "User: Mike: Sarah attended a dinner party yesterday.";
  const clip = "attended a dinner party yesterday.";
  const question = "When did Mike attend a dinner party?";
  const exposure = makeExposure({ root_id: "dinner", text, recorded_at: recordedAt, more_after: false });
  const contract = baseContract({ objective: { kind: "open_qa" }, target_subject: "Mike" });
  const requested = [{ rel_start: Buffer.byteLength(text.slice(0, text.indexOf(clip))), rel_end: Buffer.byteLength(text) }];
  for (const pin_span_ids of [false, true]) {
    const catalog = issueHostSpanCatalog(exposure, { pin_span_ids, requested_subspans: requested });
    const input = {
      observation_id: "dinner", root_id: exposure.root_id, source_version: exposure.source_version,
      content_digest: exposure.content_digest, mention_span_id: requireHostSpan(catalog, clip).span_id,
      category_match: "unknown", subject_match: "true", realization_state: "realized_historical", temporal_reading: { kind: "undated" }
    } as const;
    const row = admitGroundedObservation(catalog, input);
    if (row.status !== "admitted") throw new Error(row.detail);
    const full = admitFullCallerObservation(row.observation, contract.task_revision, undefined, undefined, {
      exposures: [exposure], requireHostExposure: true, requirement: compilePositiveRequirement(question, contract), target_subject: "Mike"
    });
    expect(full).toMatchObject({ status: "admitted", observation: { category_match: "unknown" } });
  }
});

it.each([
  ["How much money did I raise for the library?", "I raised $500 for the animal shelter.", "unknown"],
  ["How much money did I raise for the library?", "I raised $500 for the shelter and $250 for the library.", "unknown"],
  ["How much money did I raise for the library?", "I raised $500 for the library.", "true"],
  ["How much money did I raise for charity?", "I raised $500 for a charity fundraiser.", "true"],
  ["How much money did I raise for charity?", "I raised $500 at the charity fundraiser.", "true"]
] as const)("qualifies %s against the beneficiary of the cited amount in %s", (question, text, category_match) => {
  const exposure = makeExposure({ root_id: "fundraiser", text, more_after: false });
  const catalog = catalogWithSubs(exposure, []);
  const row = admitGroundedObservation(catalog, {
    observation_id: "fundraiser", root_id: exposure.root_id, source_version: exposure.source_version,
    content_digest: exposure.content_digest, mention_span_id: requireHostSpan(catalog, text).span_id,
    category_match: "true", subject_match: "true", realization_state: "realized_historical", temporal_reading: { kind: "undated" },
    measure: { kind: "extensive", unit: "money", value: 500 }, value_quote: "$500"
  }, { verify_proposal_operands: true, host_question: { text: question, contract: baseContract({ objective: { kind: "open_qa" } }) } });
  expect(row).toMatchObject({ status: "admitted", observation: { category_match, measure: { unit: "USD", value: 500 } } });
});
