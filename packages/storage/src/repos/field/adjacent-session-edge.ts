import { isRelationValidityActiveAt } from "@do-soul/alaya-protocol";
import type { RecallAssertionObservation, RelationReadResult } from "../path/reads/relation-assertion/bounded-reader.js";

const NO_TIMELESS_POLICIES = new Set<string>();

export function selectUnambiguousAdjacentCandidate(input: Readonly<{
  readonly workspaceId: string;
  readonly read: RelationReadResult | undefined;
  readonly direction: "prev_round_in_session" | "next_round_in_session";
  readonly sourceRootId: string;
  readonly asOf: string;
  readonly hasConsecutiveHostSessionRounds: (sourceRootId: string, targetRootId: string, direction: "prev_round_in_session" | "next_round_in_session") => boolean;
  readonly canAttestFallback?: (obs: RecallAssertionObservation) => boolean;
}>): RecallAssertionObservation | null {
  const { read, sourceRootId, asOf } = input;
  if (read === undefined || read.truncated || read.observations.length === 0) return null;
  const rawByAssertionId = new Map<string, Record<string, unknown>>();
  for (const row of read.rawRows) {
    const id = String(row.assertion_id);
    if (!rawByAssertionId.has(id)) rawByAssertionId.set(id, row);
  }
  const byTarget = new Map<string, RecallAssertionObservation>();
  for (const obs of read.observations) {
    if (obs.targetObjectId === sourceRootId) continue;
    if (
      obs.resolvedAt !== null ||
      obs.resolutionKind !== null ||
      !isRelationValidityActiveAt(obs.validity, asOf, NO_TIMELESS_POLICIES)
    ) {
      continue;
    }
    if (byTarget.has(obs.targetObjectId)) continue;
    const attestation = isAttestedSessionRoundEdge(input, obs, rawByAssertionId.get(obs.assertionId));
    if (attestation === "indeterminate") return null;
    if (attestation === "unattested") continue;
    byTarget.set(obs.targetObjectId, obs);
  }
  if (byTarget.size !== 1) return null;
  return byTarget.values().next().value ?? null;
}

function isAttestedSessionRoundEdge(
  input: Readonly<{
    readonly direction: "prev_round_in_session" | "next_round_in_session";
    readonly hasConsecutiveHostSessionRounds: (sourceRootId: string, targetRootId: string, direction: "prev_round_in_session" | "next_round_in_session") => boolean;
    readonly canAttestFallback?: (obs: RecallAssertionObservation) => boolean;
  }>,
  obs: RecallAssertionObservation,
  rawRow: Record<string, unknown> | undefined
): "attested" | "unattested" | "indeterminate" {
  const rawReceipt = rawRow?.formation_receipt_json;
  if (rawReceipt !== null && rawReceipt !== undefined) {
    try {
      const parsed = JSON.parse(String(rawReceipt)) as {
        readonly operator_id?: unknown;
        readonly parameters?: { readonly container_key?: unknown; readonly prev_round?: unknown; readonly next_round?: unknown };
        readonly decision?: { readonly relation_kind?: unknown; readonly source_object_id?: unknown; readonly target_object_id?: unknown };
      };
      if (parsed.operator_id === "session_structural_relation_v1") {
        const params = parsed.parameters;
        const decision = parsed.decision;
        const valid =
          typeof params?.container_key === "string" &&
          params.container_key.length > 0 &&
          Number.isSafeInteger(params.prev_round) &&
          Number.isSafeInteger(params.next_round) &&
          Number(params.next_round) === Number(params.prev_round) + 1 &&
          decision?.relation_kind === input.direction &&
          decision?.source_object_id === obs.sourceObjectId &&
          decision?.target_object_id === obs.targetObjectId &&
          obs.sourceObservations.length > 0;
        return valid ? "attested" : "unattested";
      }
    } catch {
      return "unattested";
    }
  }
  if (input.canAttestFallback !== undefined && !input.canAttestFallback(obs)) return "indeterminate";
  return input.hasConsecutiveHostSessionRounds(obs.sourceObjectId, obs.targetObjectId, input.direction)
    ? "attested"
    : "unattested";
}
