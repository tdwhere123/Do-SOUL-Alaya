import { describe, expect, it } from "vitest";
import { digestRecallFieldIdentity } from "../../../recall/field/field-identity.js";
import {
  createRecallFiniteFieldChannelCapture,
  verifyRecallFiniteFieldChannelCapture
} from "../../../recall/field/finite-field-capture.js";
import {
  assertRecallFiniteFieldRefinement,
  createRecallFiniteFieldSeal,
  verifyRecallFiniteFieldSeal
} from "../../../recall/field/finite-field-seal.js";

const SNAPSHOT = `sha256:${"a".repeat(64)}` as const;

describe("finite recall field seal", () => {
  it("binds channel order, observations, bounds and upstream snapshot", () => {
    const seal = createRecallFiniteFieldSeal({
      channel_catalog: ["semantic", "lexical"],
      upstream_snapshot_digest: SNAPSHOT,
      channels: [
        channel("lexical", "complete", 2, 0, [
          observation("lexical:a", "candidate-a", 1),
          observation("lexical:b", "candidate-b", 2)
        ]),
        channel("semantic", "unavailable", 0, null, [])
      ]
    });

    expect(seal.channels.map(({ channel_id }) => channel_id)).toEqual([
      "semantic",
      "lexical"
    ]);
    expect(seal.seal_digest).toMatch(/^rseal:v1:[0-9a-f]{32}$/u);
    expect(seal.channels.every(({ channel_digest }) =>
      /^rseal:v1:[0-9a-f]{32}$/u.test(channel_digest))).toBe(true);
    expect(() => verifyRecallFiniteFieldSeal(seal)).not.toThrow();
    const ratchetSeal = createRecallFiniteFieldSeal({
      channel_catalog: ["lexical"],
      upstream_snapshot_digest: "snap:v1:12:tg-v1:0123456789abcdef0123456789abcdef",
      channels: [channel("lexical", "complete", 1, 0, [observation("lexical:a", "candidate-a", 1)])]
    });
    expect(ratchetSeal.seal_digest).toMatch(/^rseal:v1:[0-9a-f]{32}$/u);
    expect(() => verifyRecallFiniteFieldSeal(ratchetSeal)).not.toThrow();
    expect(() => verifyRecallFiniteFieldSeal({
      ...seal,
      upstream_snapshot_digest: `sha256:${"b".repeat(64)}`
    })).toThrow(/digest/u);
    expect(() => verifyRecallFiniteFieldSeal({
      ...seal,
      operator_id: "tampered_operator"
    } as unknown as typeof seal)).toThrow(/operator/u);
  });

  it("accepts only prefix-preserving depth growth with a tighter unseen bound", () => {
    const previous = sealWithLexical(
      "truncated",
      1,
      0.4,
      [observation("lexical:a", "candidate-a", 1)]
    );
    const refined = sealWithLexical(
      "complete",
      2,
      0,
      [
        observation("lexical:a", "candidate-a", 1),
        observation("lexical:b", "candidate-b", 2)
      ]
    );

    expect(() => assertRecallFiniteFieldRefinement(previous, refined)).not.toThrow();
    expect(() => assertRecallFiniteFieldRefinement(previous, sealWithLexical(
      "truncated",
      2,
      0.5,
      [
        observation("lexical:a", "candidate-a", 1),
        observation("lexical:b", "candidate-b", 2)
      ]
    ))).toThrow(/unseen/u);
    expect(() => assertRecallFiniteFieldRefinement(previous, sealWithLexical(
      "complete",
      2,
      0,
      [
        observation("lexical:changed", "candidate-a", 1),
        observation("lexical:b", "candidate-b", 2)
      ]
    ))).toThrow(/prefix/u);
  });

  it("requires complete channels to prove a zero unseen bound", () => {
    expect(() => sealWithLexical("complete", 1, 0.1, [
      observation("lexical:a", "candidate-a", 1)
    ])).toThrow(/complete/u);
  });

  it("rejects empty channel_catalog with non-empty channels, detects mutated prefix on deserialized seals, and verifies legacy sha256 digests", () => {
    const valid = sealWithLexical("truncated", 1, 0.4, [observation("lexical:a", "candidate-a", 1)]);
    expect(() => verifyRecallFiniteFieldSeal({
      ...valid,
      channel_catalog: []
    })).toThrow(/catalog/u);

    // Mutating observation 0 even on a JSON-deserialized seal with larger depth and smaller unseen bound throws.
    const prevJson = JSON.parse(JSON.stringify(valid)) as typeof valid;
    const mutatedObs0 = JSON.parse(JSON.stringify(sealWithLexical("complete", 3, 0, [
      observation("lexical:forged", "candidate-a", 1),
      observation("lexical:b", "candidate-b", 2),
      observation("lexical:c", "candidate-c", 3)
    ]))) as typeof valid;
    expect(() => assertRecallFiniteFieldRefinement(prevJson, mutatedObs0)).toThrow(/prefix/u);

    // Legacy sha256: seal verification + tampering rejection.
    const legacyChannelBody = {
      channel_id: "explicit_pointer" as const,
      status: "complete" as const,
      depth: 1,
      observations: [observation("explicit:1", "candidate-a", 1)],
      unseen_upper_bound: 0
    };
    const legacyChannelDigest = digestRecallFieldIdentity({
      upstream_snapshot_digest: SNAPSHOT,
      ...legacyChannelBody
    });
    const legacySealBody = {
      schema_version: 1 as const,
      operator_id: "recall_finite_field_seal_v1" as const,
      upstream_snapshot_digest: SNAPSHOT,
      channel_catalog: ["explicit_pointer"],
      channels: [{ ...legacyChannelBody, channel_digest: legacyChannelDigest }]
    };
    const legacySeal = {
      ...legacySealBody,
      seal_digest: digestRecallFieldIdentity(legacySealBody)
    };
    expect(() => verifyRecallFiniteFieldSeal(legacySeal)).not.toThrow();
    expect(() => verifyRecallFiniteFieldSeal({
      ...legacySeal,
      seal_digest: `sha256:${"f".repeat(64)}`
    })).toThrow(/digest/u);

    // Capture verification supports both rcap:v1: and legacy sha256:.
    const capture = createRecallFiniteFieldChannelCapture({
      source_snapshot_digest: SNAPSHOT,
      channel: legacyChannelBody
    });
    expect(capture.capture_digest).toMatch(/^rcap:v1:[0-9a-f]{32}$/u);
    expect(() => verifyRecallFiniteFieldChannelCapture(capture)).not.toThrow();

    const legacyCaptureBody = {
      schema_version: 1 as const,
      operator_id: "recall_finite_field_channel_capture_v1" as const,
      source_snapshot_digest: SNAPSHOT,
      channel: capture.channel
    };
    const legacyCapture = {
      ...legacyCaptureBody,
      capture_digest: digestRecallFieldIdentity(legacyCaptureBody)
    };
    expect(() => verifyRecallFiniteFieldChannelCapture(legacyCapture)).not.toThrow();
    expect(() => verifyRecallFiniteFieldChannelCapture({
      ...legacyCapture,
      capture_digest: `sha256:${"e".repeat(64)}`
    })).toThrow(/digest/u);

    // Cross-format refinement between legacy sha256: seal and current rseal:v1: seal succeeds iff verified channel content is identical.
    const currentSameSeal = createRecallFiniteFieldSeal({
      channel_catalog: ["explicit_pointer"],
      upstream_snapshot_digest: SNAPSHOT,
      channels: [legacyChannelBody]
    });
    expect(() => assertRecallFiniteFieldRefinement(legacySeal, currentSameSeal)).not.toThrow();
    expect(() => assertRecallFiniteFieldRefinement(currentSameSeal, legacySeal)).not.toThrow();
    const currentDifferentCompleteSeal = createRecallFiniteFieldSeal({
      channel_catalog: ["explicit_pointer"],
      upstream_snapshot_digest: SNAPSHOT,
      channels: [{
        ...legacyChannelBody,
        observations: [observation("explicit:1", "candidate-mutated", 1)]
      }]
    });
    expect(() => assertRecallFiniteFieldRefinement(legacySeal, currentDifferentCompleteSeal)).toThrow(/cannot change/u);
  });
});

function sealWithLexical(
  status: "complete" | "truncated",
  depth: number,
  unseenUpperBound: number,
  observations: readonly ReturnType<typeof observation>[]
) {
  return createRecallFiniteFieldSeal({
    channel_catalog: ["lexical"],
    upstream_snapshot_digest: SNAPSHOT,
    channels: [channel("lexical", status, depth, unseenUpperBound, observations)]
  });
}

function channel(
  channel_id: string,
  status: "complete" | "truncated" | "unavailable" | "ineligible",
  depth: number,
  unseen_upper_bound: number | null,
  observations: readonly ReturnType<typeof observation>[]
) {
  return { channel_id, status, depth, unseen_upper_bound, observations } as const;
}

function observation(observation_id: string, candidate_key: string, rank: number) {
  return { observation_id, candidate_key, rank } as const;
}
