import { describe, expect, it } from "vitest";
import { GroundedObservationSchema } from "../../recall/grounded-mention-observation.js";

describe("GroundedObservationSchema verbatim_text integrity", () => {
  it("rejects payloads whose verbatim_text disagrees with mention_span.text", () => {
    const valid = {
      observation_id: "obs-1",
      observation_kind: "instance_mention" as const,
      task_revision: "rev-1",
      workspace_id: "ws-1",
      root_id: "root-1",
      source_version: "v1",
      content_digest: `sha256:${"a".repeat(64)}`,
      verbatim_text: "42 EUR",
      mention_span: {
        span_id: "span-1",
        workspace_id: "ws-1",
        root_id: "root-1",
        source_version: "v1",
        content_digest: `sha256:${"a".repeat(64)}`,
        rel_start: 0,
        rel_end: 6,
        abs_start: 0,
        abs_end: 6,
        kind: "clause" as const,
        text: "42 EUR"
      },
      supporting_spans: [],
      compatibility_keys: [],
      category_match: "true" as const,
      subject_match: "true" as const,
      realization_state: "realized_current" as const,
      temporal_reading: { kind: "undated" as const }
    };

    expect(GroundedObservationSchema.parse(valid).verbatim_text).toBe("42 EUR");
    expect(() => GroundedObservationSchema.parse({ ...valid, verbatim_text: "tampered 999 EUR" })).toThrow(/verbatim_text/u);
  });
});
