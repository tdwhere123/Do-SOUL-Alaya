import { isDeepStrictEqual } from "node:util";
import type {
  GroundedObservation, ObservationAdmissionResult, SourceSemanticResourceLedger
} from "@do-soul/alaya-protocol";

type Rejection = Extract<ObservationAdmissionResult, { status: "rejected" }>;

export function admissionObservationId(result: ObservationAdmissionResult): string {
  return result.status === "admitted" ? result.observation.observation_id : result.observation_id;
}

/** The physical operand identifies the evidence. A delivery label is a route back to it. */
function sameObservation(left: GroundedObservation, right: GroundedObservation): boolean {
  return isDeepStrictEqual({ ...left, read_target: undefined }, { ...right, read_target: undefined });
}

/** Resolves IDs before any consumer can select an arbitrary row for an observation reference. */
export function reconcileObservationAdmission(
  results: readonly ObservationAdmissionResult[],
  options?: Readonly<{ meter?: SourceSemanticResourceLedger; rejectDependencies?: boolean }>
): Readonly<{ observations: readonly GroundedObservation[]; rejections: ReadonlyMap<string, Rejection> }> {
  const byId = new Map<string, ObservationAdmissionResult>();
  for (const result of results) {
    options?.meter?.charge(1, 32, "observation admission identity");
    const id = admissionObservationId(result);
    const prior = byId.get(id);
    if (prior === undefined) {
      byId.set(id, result);
    } else if (prior.status === "admitted" && result.status === "admitted" && sameObservation(prior.observation, result.observation)) {
      if (prior.observation.read_target === undefined) byId.set(id, result);
    } else if (prior.status !== "rejected" || result.status !== "rejected" || prior.reason !== result.reason) {
      byId.set(id, {
        status: "rejected", observation_id: id, reason: "conflicting_observation_id",
        detail: "submissions sharing this observation ID do not identify one admitted observation"
      });
    }
  }
  const rejections = new Map<string, Rejection>();
  const dependents = new Map<string, string[]>();
  for (const [id, result] of byId) {
    if (result.status === "rejected") rejections.set(id, result);
    else if (options?.rejectDependencies === true && result.observation.supersedes_observation_id !== undefined) {
      const target = result.observation.supersedes_observation_id;
      const ids = dependents.get(target) ?? [];
      ids.push(id);
      dependents.set(target, ids);
    }
  }
  // New rejections extend this iteration, walking each supersession dependency only once.
  for (const target of rejections.keys()) {
    for (const id of dependents.get(target) ?? []) {
      if (!rejections.has(id)) {
        rejections.set(id, {
          status: "rejected", observation_id: id, reason: "rejected_observation_dependency",
          detail: `supersedes rejected observation ${target}`
        });
      }
    }
  }
  const observations = [...byId.values()].flatMap((result) =>
    result.status === "admitted" && !rejections.has(result.observation.observation_id) ? [result.observation] : []);
  return { observations, rejections };
}
