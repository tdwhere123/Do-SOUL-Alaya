import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { EVIDENCE_FACT_FRAME_FORMATION_OPERATOR_ID, evidenceFactFrameFormationCapturePreimage, formatVerifiedUserAssertionSourceHash,
  type AssociativeFactFrame } from "@do-soul/alaya-protocol";
import { materializeEvidenceFactFrameFormation, replayEvidenceFactFrameFormationCapture } from
  "../../../memory/evidence-fact-frame-formation.js";

const sourceHash = formatVerifiedUserAssertionSourceHash("b".repeat(64));
const enterFrame: AssociativeFactFrame = { schema_version: 1, slots: [
  { role: "subject", text: "I" }, { role: "qualifier", text: "can" },
  { role: "relation", text: "enter" }, { role: "value", text: "the lab" }
] };

function materialize(source: string, fact_frame: AssociativeFactFrame) {
  return materializeEvidenceFactFrameFormation({ sourceAssertion: source, sourceHash,
    proposal: { schema_version: 1, producer_operator_id: "explicit_source_frame",
      source_assertion: source, fact_frame } });
}

function historicalCapture(frame: AssociativeFactFrame, producer = "rule_based_evidence_fact_frame_normalizer_v2") {
  const preimage = { schema_version: 1 as const, operator_id: EVIDENCE_FACT_FRAME_FORMATION_OPERATOR_ID,
    status: "formed" as const, source_hash: sourceHash, fact_frame: frame,
    producer_operator_id: producer };
  return { ...preimage, capture_digest: `sha256:${createHash("sha256")
    .update(evidenceFactFrameFormationCapturePreimage(preimage)).digest("hex")}` };
}

it.each([
  ["I might enter the lab.", "I", "enter", "the lab", "might"],
  ["我可能进入实验室。", "我", "进入", "实验室", "可能"],
  ["私はたぶん実験室に入る。", "私は", "入る", "実験室に", "たぶん"],
  ["Yo quizá entre al laboratorio.", "Yo", "entre", "al laboratorio", "quizá"]
])("admits complete literal slots and rejects an omitted qualifier in %s", (source, subject, relation, value, qualifier) => {
  const slots = [
    { role: "subject" as const, text: subject }, { role: "relation" as const, text: relation },
    { role: "value" as const, text: value }, { role: "qualifier" as const, text: qualifier }
  ].sort((a, b) => source.indexOf(a.text) - source.indexOf(b.text));
  const frame = { schema_version: 1 as const, slots };
  expect(materialize(source, frame).capture.status).toBe("formed");
  const capture = historicalCapture(frame);
  expect(replayEvidenceFactFrameFormationCapture({ sourceAssertion: source, sourceHash, capture }).capture).toEqual(capture);
  const omitted = { ...frame, slots: slots.filter((slot) => slot.role !== "qualifier") };
  expect(materialize(source, omitted).capture.status).toBe("rejected");
  expect(() => replayEvidenceFactFrameFormationCapture({ sourceAssertion: source, sourceHash, capture: historicalCapture(omitted) })).toThrow();
});

it("rejects omitted non-punctuation source text before and after the supplied frame", () => {
  for (const source of ["Before noon I can enter the lab.", "I can enter the lab under supervision."]) {
    expect(materialize(source, enterFrame).capture.status).toBe("rejected");
    expect(() => replayEvidenceFactFrameFormationCapture({ sourceAssertion: source, sourceHash,
      capture: historicalCapture(enterFrame) })).toThrow();
  }
});
