import type { GroundedObservationInput } from "@do-soul/alaya-protocol";
import { describe, expect, it } from "vitest";
import { admitGroundedObservation, requireHostSpan } from "../../../index.js";
import { admitFullCallerObservation } from "../../../recall/observation/grounded-observation-admission.js";
import { catalogWithSubs, makeExposure } from "./task-evidence-fixtures.js";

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
    ["February 14", "2023-02-14"],
    ["last Saturday", "2023-06-10"],
    ["2023-05-20", "2023-05-20"],
    ["in December", "2022-12-01"],
    ["two weeks ago", "2023-06-01"],
    ["2023年5月20日", "2023-05-20"],
    ["2023", "2023-01-01"],
    ["１２：３０", "2023-06-15"]
  ])("keeps a byte-backed interval with temporal cue %s", (quote, date) => {
    const start = `${date}T12:30:00.000Z`;
    expect(admitTemporalProposal(`The event took place ${quote}.`, quote, start)).toMatchObject({
      status: "admitted", observation: {
        recorded_at: recordedAt, temporal_reading: { kind: "interval", start_iso: start, end_iso: start }
      }
    });
  });
});

describe("caller state value admission", () => {
  function admitState(
    source: string, stateValue: string, measure?: GroundedObservationInput["measure"], mention = source, support?: string
  ) {
    const exposure = makeExposure({ root_id: "state-source", text: source });
    const catalog = catalogWithSubs(exposure, support === undefined ? [mention] : [mention, support]);
    const input = {
      observation_id: "observation", root_id: exposure.root_id, source_version: exposure.source_version,
      content_digest: exposure.content_digest, mention_span_id: requireHostSpan(catalog, mention).span_id,
      ...(support === undefined ? {} : { supporting_span_ids: [requireHostSpan(catalog, support).span_id] }),
      subject_match: "true", category_match: "true", realization_state: "realized_current",
      temporal_reading: { kind: "undated" }, state_value: stateValue,
      ...(measure === undefined ? {} : { measure })
    } as const;
    const direct = admitGroundedObservation(catalog, input);
    expect(direct).toMatchObject({ status: "admitted", observation: { state_value: stateValue } });
    if (direct.status !== "admitted") throw new Error(direct.detail);
    return {
      proposal: admitGroundedObservation(catalog, input, { verify_proposal_operands: true }),
      fullCallerRow: admitFullCallerObservation(direct.observation, "rev-1")
    };
  }

  const handle = String.raw`@jessica\_poole\_jewellery`;
  const measure = (value: number, unit: string) => ({ kind: "intensive", value, unit } as const);

  it.each([
    [`Follow ${handle}.`, handle, undefined],
    [`Follow ${handle}.`, "@jessica_poole_jewellery", undefined],
    ["Moved to NEW\n  YORK.", "New York", undefined],
    ["Humidity is 61%.", "61 percent", measure(61, "%")],
    ["Humidity is 40 percent.", "40%", measure(40, "%")],
    ["The shipment weighed 1,300 kilograms.", "1300", measure(1300, "kilograms")]
  ] as const)("admits a grounded state value %s / %s", (text, value, operand) => {
    const { proposal, fullCallerRow } = admitState(text, value, operand);
    for (const result of [proposal, fullCallerRow]) {
      expect(result).toMatchObject({ status: "admitted", observation: { state_value: value } });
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
    expect(admitState(text, value, undefined, "Here is my new handle.").proposal).toMatchObject({ status: "rejected" });
    expect(admitState(text, value, undefined, "Here is my new handle.", handle).proposal).toMatchObject({ status: "admitted" });
  });
});
