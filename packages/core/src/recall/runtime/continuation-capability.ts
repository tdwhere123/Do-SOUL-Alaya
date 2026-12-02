import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { Continuation } from "@do-soul/alaya-protocol";
import { stableStringify } from "../../shared/stable-stringify.js";
import { recallExecutionRetention } from "./recall-execution-retention.js";

const ISSUED_FIELDS = [
  "schema_version",
  "continuation_id",
  "query_id",
  "snapshot_id",
  "result_version",
  "expires_at",
  "cursor",
  "interpretation_id",
  "interpretation_clock",
  "enumeration_policy",
  "result_kind_view",
  "authorized_scopes",
  "emitted_revisions",
  "cap_contracts",
  "claim_demands",
  "protocol_version",
  "supported_result_kinds"
] as const;

export function continuationCapabilityMatches(continuation: Continuation): boolean {
  const received = continuation.capability;
  if (received === undefined) return false;
  const expected = recallExecutionRetention.capabilityFor(continuation.continuation_id);
  if (expected === undefined) return false;
  const left = Buffer.from(expected, "utf8");
  const right = Buffer.from(received, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function sealIssuedContinuation(continuation: Continuation): Continuation {
  const sealed = newContinuationCapability(continuation);
  recallExecutionRetention.stageCapability(sealed.continuation_id, sealed.capability);
  return sealed;
}

/** The retained execution owns the emitted ledger for these capabilities. Keep stateless
 * projector continuations intact; only retained runtime commits use this form. */
export function sealRetainedContinuation(continuation: Continuation, stage = true): Continuation {
  const { emitted_revisions: _ledger, ...control } = continuation;
  return stage ? sealIssuedContinuation(control) : newContinuationCapability(control);
}

function newContinuationCapability(continuation: Continuation) {
  return { ...continuation, continuation_id: randomUUID(), capability: `cap_${randomBytes(16).toString("hex")}` };
}

export function issuedContinuationTampered(client: Continuation, issued: Continuation): boolean {
  for (const key of ISSUED_FIELDS) {
    const value = client[key];
    if (value === undefined) continue;
    if (stableStringify(value) !== stableStringify(issued[key])) return true;
  }
  return false;
}
