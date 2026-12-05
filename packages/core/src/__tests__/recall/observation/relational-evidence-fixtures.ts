import type { GroundedObservationInput } from "@do-soul/alaya-protocol";
import { admitGroundedObservation, reduceTaskEvidence, requireHostSpan } from "../../../index.js";
import { catWith, makeExp } from "./task-selector-fixtures.js";

type ObservationFields = Pick<GroundedObservationInput,
  "bindings" | "goal_ids" | "measure" | "state_value" | "effective_at_iso" | "supersedes_observation_id" |
  "canonical_key" | "realization_state" | "subject_match" | "support_role" | "referent_resolution">;

export function makeRelationalObservation(
  id: string, fields: Partial<ObservationFields>,
  intervalEnd?: string, recordedAt?: string, intervalStart?: string
) {
  const quote = `Observation ${id}`;
  const exposure = { ...makeExp(id, `${quote} at the stated time.`), ...(recordedAt === undefined ? {} : { recorded_at: recordedAt }) };
  const catalog = catWith(exposure, [quote, "at the stated time"]);
  const { measure, ...premise } = fields;
  const result = admitGroundedObservation(catalog, {
    observation_id: id, task_revision: "rev-plan",
    root_id: exposure.root_id, source_version: exposure.source_version, content_digest: exposure.content_digest,
    mention_span_id: requireHostSpan(catalog, quote).span_id,
    subject_match: "true", category_match: "true", realization_state: "realized_current",
    temporal_reading: intervalEnd === undefined ? { kind: "undated" } : {
      kind: "interval", start_iso: intervalStart ?? intervalEnd, end_iso: intervalEnd, time_span_id: requireHostSpan(catalog, "at the stated time").span_id
    },
    ...premise
  });
  if (result.status !== "admitted") throw new Error(result.reason);
  // These reduction fixtures supply synthetic operands independently of the display quote.
  return measure === undefined ? result.observation : { ...result.observation, measure };
}

export function synthesizeRelationalEvidence(input: Parameters<typeof reduceTaskEvidence>[0]) {
  const reduction = reduceTaskEvidence(input);
  return { summary: reduction.evidence_synthesis, reduction };
}
