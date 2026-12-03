import { describe, expect, it } from "vitest";
import { admitGroundedObservation, requireHostSpan } from "../../../index.js";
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
