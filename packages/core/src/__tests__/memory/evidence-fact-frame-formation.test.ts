import { describe, expect, it } from "vitest";
import { verifyEvidenceFactFrameFormationCapture } from
  "@do-soul/alaya-protocol";
import { materializeEvidenceFactFrameFormation } from
  "../../memory/evidence-fact-frame-formation.js";
import { replayEvidenceFactFrameFormationCapture } from
  "../../memory/evidence-fact-frame-formation.js";
import { createHash } from "node:crypto";

const assertion = "I use Atlas for research.";
const proposal = {
  schema_version: 1 as const,
  producer_operator_id: "structured_formation_parser_v1",
  source_assertion: assertion,
  fact_frame: {
    schema_version: 1 as const,
    slots: [
      { role: "subject" as const, text: "I" },
      { role: "relation" as const, text: "use" },
      { role: "value" as const, text: "Atlas" },
      { role: "qualifier" as const, text: "for research" }
    ]
  }
};

describe("evidence fact-frame formation", () => {
  it("forms one sealed capture and derives the complete plus marginal keys", () => {
    const result = materializeEvidenceFactFrameFormation({
      sourceAssertion: assertion,
      sourceHash: "sha256:source",
      proposal
    });

    expect(result.capture).toMatchObject({
      status: "formed",
      producer_operator_id: "structured_formation_parser_v1",
      source_hash: "sha256:source",
      fact_frame: proposal.fact_frame
    });
    expect(result.searchProjections.map(({ content }) => content)).toEqual([
      "I use Atlas for research",
      "use Atlas for research",
      "I Atlas for research",
      "I use for research",
      "I use Atlas"
    ]);
    expect(() => verifyEvidenceFactFrameFormationCapture(
      result.capture,
      sha256
    )).not.toThrow();
  });

  it.each([
    {
      name: "ineligible",
      input: { sourceAssertion: null, sourceHash: null },
      expected: "ineligible"
    },
    {
      name: "unavailable",
      input: {
        sourceAssertion: assertion,
        sourceHash: "sha256:source",
        normalizer: null
      },
      expected: "unavailable"
    },
    {
      name: "rejected",
      input: {
        sourceAssertion: "I use Nova.",
        sourceHash: "sha256:source",
        proposal
      },
      expected: "rejected"
    }
  ])("seals $name without deriving projections", ({ input, expected }) => {
    const result = materializeEvidenceFactFrameFormation(input);

    expect(result.capture.status).toBe(expected);
    expect(result.capture.fact_frame).toBeNull();
    expect(result.searchProjections).toEqual([]);
  });

  it("retains an explicitly proposed leading qualifier in projections", () => {
    const sourceAssertion =
      "By the way, I took my niece to the Natural History Museum on 2/8";
    const result = materializeEvidenceFactFrameFormation({
      sourceAssertion,
      sourceHash: "sha256:source",
      proposal: { schema_version: 1, source_assertion: sourceAssertion, producer_operator_id: "explicit",
        fact_frame: { schema_version: 1, slots: [
          { role: "qualifier", text: "By the way," }, { role: "subject", text: "I" },
          { role: "relation", text: "took" }, { role: "value", text: "my niece to the Natural History Museum on 2/8" }
        ] } }
    });

    expect(result.capture.status).toBe("formed");
    expect(result.capture.fact_frame?.slots).toEqual([
      { role: "qualifier", text: "By the way," },
      { role: "subject", text: "I" },
      { role: "relation", text: "took" },
      { role: "value", text: "my niece to the Natural History Museum on 2/8" }
    ]);
    expect(result.searchProjections.map(({ content }) => content)).toEqual([
      "By the way, I took my niece to the Natural History Museum on 2/8",
      "I took my niece to the Natural History Museum on 2/8",
      "By the way, took my niece to the Natural History Museum on 2/8",
      "By the way, I my niece to the Natural History Museum on 2/8",
      "By the way, I took"
    ]);
    expect(result.searchProjections.every(
      (projection) => projection.projection_kind === "fact_key"
    )).toBe(true);
  });

  it("leaves formation unavailable until a normalizer is explicitly injected", () => {
    const normalized = materializeEvidenceFactFrameFormation({
      sourceAssertion: assertion,
      sourceHash: "sha256:source"
    });
    const injected = materializeEvidenceFactFrameFormation({
      sourceAssertion: assertion,
      sourceHash: "sha256:source",
      normalizer: { operator_id: proposal.producer_operator_id, propose: () => proposal }
    });
    const upstream = materializeEvidenceFactFrameFormation({
      sourceAssertion: assertion,
      sourceHash: "sha256:source",
      proposal
    });

    expect(normalized.capture).toMatchObject({ status: "unavailable", producer_operator_id: null });
    expect(injected.capture).toMatchObject({
      status: "formed",
      producer_operator_id: proposal.producer_operator_id
    });
    expect(upstream.capture.producer_operator_id)
      .toBe("structured_formation_parser_v1");
  });

  it("seals an injected normalizer identity and rejects mismatched output", () => {
    const result = materializeEvidenceFactFrameFormation({
      sourceAssertion: assertion,
      sourceHash: "sha256:source",
      normalizer: {
        operator_id: "injected_normalizer_v1",
        propose: () => proposal
      }
    });

    expect(result.capture).toMatchObject({
      status: "rejected",
      producer_operator_id: "injected_normalizer_v1"
    });
    expect(result.searchProjections).toEqual([]);
  });

  it("records a normalizer invocation failure as producer unavailability", () => {
    const result = materializeEvidenceFactFrameFormation({
      sourceAssertion: assertion,
      sourceHash: "sha256:source",
      normalizer: {
        operator_id: "throwing_normalizer_v1",
        propose: () => { throw new Error("normalizer failed"); }
      }
    });

    expect(result.capture).toMatchObject({
      status: "unavailable",
      producer_operator_id: "throwing_normalizer_v1"
    });
    expect(result.capture.status).not.toBe("rejected");
    expect(result.searchProjections).toEqual([]);
  });

  it("does not fabricate a producer identity for an oversized proposal id", () => {
    const result = materializeEvidenceFactFrameFormation({
      sourceAssertion: assertion,
      sourceHash: "sha256:source",
      proposal: {
        ...proposal,
        producer_operator_id: "x".repeat(129)
      }
    });

    expect(result.capture).toMatchObject({
      status: "rejected",
      producer_operator_id: null
    });
  });

  it("replays a sealed formed capture through the same projection owner", () => {
    const formed = materializeEvidenceFactFrameFormation({
      sourceAssertion: assertion,
      sourceHash: "sha256:source",
      proposal
    });

    const replayed = replayEvidenceFactFrameFormationCapture({
      sourceAssertion: assertion,
      sourceHash: "sha256:source",
      capture: formed.capture
    });

    expect(replayed).toEqual(formed);
    expect(() => replayEvidenceFactFrameFormationCapture({
      sourceAssertion: assertion,
      sourceHash: "sha256:other",
      capture: formed.capture
    })).toThrow("source hash mismatch");
  });
});

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
