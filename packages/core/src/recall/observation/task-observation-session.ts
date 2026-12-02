import {
  ScopeCertificateSchema, type GapLegalAction, type GroundedObservation, type ScopeCertificate,
  type ScopeExtractionReceipt, type ScopeInventoryPin, type SourceExposureDescriptor, type TaskContract, type TaskObservationSession
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import { computeExtractionCoverageDigest, computeInventoryManifestDigest } from "./dred-evidence-revision.js";
import { mergeExposureRanges } from "./task-gap-routing.js";

export type TaskObservationSessionInput = Readonly<{
  total_budget: number; spent_budget?: number; finalization_reserve?: number; min_envelope?: number;
  max_steps: number; steps_taken?: number; settled_action_keys?: readonly string[];
  failed_action_keys?: readonly string[]; applied_receipt_ids?: readonly string[];
  consecutive_local_steps?: number; zero_gain_action_keys?: readonly string[];
  attempted_action_keys?: readonly string[];
  delivered_action_gains?: TaskObservationSession["delivered_action_gains"];
  last_read_failed?: boolean; resource_limited?: boolean; cancelled?: boolean;
}>;
export type TaskObservationSessionStep = Readonly<{
  receipt_id?: string; action_key: string; attempt_identity?: string; cost: number;
  outcome: "observed" | "empty" | "read_failed" | "resource_limited" | "cancelled";
  action_kind?: GapLegalAction["kind"]; newly_covered_bytes?: number; newly_admitted_count?: number;
}>;
/** Theorem 2 Eq. (4.1): exact coarsest Brzozowski state count N_{n,k,h} under bounded insertion horizon h. */
export function thresholdCountingStateCount(n: number, k: number, h: number): bigint {
  if (!Number.isSafeInteger(n) || !Number.isSafeInteger(k) || !Number.isSafeInteger(h) || n < 0 || k < 1 || k > n || h < 0) {
    throw new CoreError("VALIDATION", `invalid thresholdCountingStateCount parameters (n=${n}, k=${k}, h=${h})`);
  }
  let sum = 0n;
  for (let j = Math.max(0, k - h); j <= k - 1; j += 1) sum += bigintBinomial(n, j);
  return 1n + (h < k ? 1n : 0n) + sum;
}

/** Creates a finite-validated immutable Brzozowski residual-horizon TaskObservationSession. */
export function createTaskObservationSession(input: TaskObservationSessionInput): TaskObservationSession {
  const spent = input.spent_budget ?? 0, reserve = input.finalization_reserve ?? 0, minEnv = input.min_envelope ?? 0, stepsTaken = input.steps_taken ?? 0;
  for (const [v, n] of [[input.total_budget, "total_budget"], [spent, "spent_budget"], [reserve, "finalization_reserve"], [minEnv, "min_envelope"]] as const) {
    assertFiniteNonNegative(v, n);
  }
  if (!Number.isFinite(spent + reserve) || !Number.isFinite(spent + minEnv)) throw new CoreError("VALIDATION", "session budget arithmetic overflow");
  if (![input.max_steps, stepsTaken, input.consecutive_local_steps ?? 0].every((x) => Number.isSafeInteger(x) && x >= 0)) {
    throw new CoreError("VALIDATION", "session step counts must be non-negative safe integers");
  }
  return {
    total_budget: input.total_budget, spent_budget: spent, finalization_reserve: reserve, min_envelope: minEnv,
    max_steps: input.max_steps, steps_taken: stepsTaken,
    remaining_budget: Math.max(0, input.total_budget - spent), remaining_steps: Math.max(0, input.max_steps - stepsTaken),
    settled_action_keys: [...new Set(input.settled_action_keys ?? [])],
    failed_action_keys: [...new Set(input.failed_action_keys ?? [])].sort(),
    applied_receipt_ids: [...new Set(input.applied_receipt_ids ?? [])].sort(),
    ...(input.consecutive_local_steps === undefined ? {} : { consecutive_local_steps: input.consecutive_local_steps }),
    ...(input.zero_gain_action_keys === undefined ? {} : { zero_gain_action_keys: [...new Set(input.zero_gain_action_keys)] }),
    ...(input.attempted_action_keys === undefined ? {} : { attempted_action_keys: [...new Set(input.attempted_action_keys)] }),
    ...(input.delivered_action_gains === undefined ? {} : { delivered_action_gains: [...input.delivered_action_gains] }),
    ...(input.resource_limited === undefined ? {} : { resource_limited: input.resource_limited }),
    last_read_failed: input.last_read_failed ?? false, cancelled: input.cancelled ?? false
  };
}

/** Theorem 6(3) reservation inequality check before executing an observation action. */
export function estimateActionWorkReserve(action: GapLegalAction): number {
  return action.kind === "bridge_recall" ? 2 : 1;
}

export function checkObservationReservation(session: TaskObservationSession, worstCaseActionCost: number): Readonly<{ allowed: boolean; reason?: string }> {
  assertFiniteNonNegative(worstCaseActionCost, "worstCaseActionCost");
  if (session.cancelled) return { allowed: false, reason: "session_cancelled" };
  if (session.resource_limited) return { allowed: false, reason: "observation_resource_limited" };
  if (session.remaining_steps <= 0) return { allowed: false, reason: "horizon_steps_exhausted" };
  const reservedSpend = session.spent_budget + worstCaseActionCost + session.finalization_reserve;
  const nextSpentEstimate = session.spent_budget + worstCaseActionCost;
  if (!Number.isFinite(reservedSpend) || !Number.isFinite(nextSpentEstimate)) throw new CoreError("VALIDATION", "session budget arithmetic overflow");
  if (reservedSpend > session.total_budget) return { allowed: false, reason: "reservation_exceeds_total_budget" };
  if (session.total_budget - nextSpentEstimate < session.min_envelope || session.remaining_budget < session.min_envelope) {
    return { allowed: false, reason: "below_min_envelope" };
  }
  return { allowed: true };
}

/** Charges the attempt before any acquired evidence is credited to final delivery. */
export function advanceTaskObservationSession(session: TaskObservationSession, step: TaskObservationSessionStep): TaskObservationSession {
  assertFiniteNonNegative(step.cost, "step.cost");
  if (step.receipt_id !== undefined && session.applied_receipt_ids.includes(step.receipt_id)) return session;
  const nextSpent = session.spent_budget + step.cost, nextSteps = session.steps_taken + 1;
  if (!Number.isFinite(nextSpent)) throw new CoreError("VALIDATION", "session budget arithmetic overflow");
  if (!Number.isSafeInteger(nextSteps)) throw new CoreError("VALIDATION", "session step arithmetic overflow");
  const nextReceipts = step.receipt_id === undefined ? session.applied_receipt_ids : [...session.applied_receipt_ids, step.receipt_id].sort();
  let failed = session.failed_action_keys, attempted = session.attempted_action_keys;
  let consecutiveLocalSteps = session.consecutive_local_steps;
  if (step.outcome === "observed" || step.outcome === "empty") {
    failed = failed.filter((k) => k !== step.action_key);
  } else if (step.outcome === "read_failed") {
    failed = [...new Set([...failed, step.action_key])].sort();
  }
  if (step.outcome === "observed" || step.outcome === "empty" || step.outcome === "read_failed") {
    attempted = [...new Set([...(attempted ?? []), step.action_key, step.attempt_identity ?? step.action_key])];
    if (step.action_kind === "bridge_recall") consecutiveLocalSteps = 0;
    else if (step.action_kind !== undefined) {
      consecutiveLocalSteps = (consecutiveLocalSteps ?? 0) + 1;
      if (!Number.isSafeInteger(consecutiveLocalSteps)) throw new CoreError("VALIDATION", "local step arithmetic overflow");
    }
  }
  const advanced: TaskObservationSession = {
    ...session, spent_budget: nextSpent, steps_taken: nextSteps,
    remaining_budget: Math.max(0, session.total_budget - nextSpent), remaining_steps: Math.max(0, session.max_steps - nextSteps),
    failed_action_keys: failed, applied_receipt_ids: nextReceipts,
    ...(consecutiveLocalSteps === undefined ? {} : { consecutive_local_steps: consecutiveLocalSteps }),
    ...(attempted === undefined ? {} : { attempted_action_keys: attempted }),
    ...(step.outcome === "resource_limited" ? { resource_limited: true } : {}),
    last_read_failed: step.outcome === "read_failed", cancelled: session.cancelled || step.outcome === "cancelled"
  };
  if (step.outcome === "empty") return settleTaskObservationDelivery(advanced, step.action_key, 0, 0, "empty");
  if (step.outcome !== "observed" || step.newly_covered_bytes === undefined || step.newly_admitted_count === undefined) return advanced;
  return settleTaskObservationDelivery(advanced, step.action_key, step.newly_covered_bytes, step.newly_admitted_count);
}

export function settleTaskObservationDelivery(
  session: TaskObservationSession, actionKey: string, coveredBytes: number, admittedCount: number,
  outcome: "observed" | "empty" | "resource_limited" = "observed"
): TaskObservationSession {
  const gain = coveredBytes > 0 || admittedCount > 0;
  return {
    ...session,
    ...(outcome === "empty" || (outcome === "observed" && gain)
      ? { settled_action_keys: [...new Set([...session.settled_action_keys, actionKey])] } : {}),
    ...(!gain && outcome !== "resource_limited"
      ? { zero_gain_action_keys: [...new Set([...(session.zero_gain_action_keys ?? []), actionKey])] } : {}),
    ...(gain ? { delivered_action_gains: [...(session.delivered_action_gains ?? []),
      { action_key: actionKey, covered_bytes: coveredBytes, admitted_observations: admittedCount }] } : {})
  };
}

/** Builds a cryptographically digested ScopeCertificate over verified fully-read workspace exposures. */
export function buildExhaustedScopeCertificate(params: Readonly<{
  contract: TaskContract; exposures: readonly SourceExposureDescriptor[];
  observations: readonly GroundedObservation[]; checked_through_iso?: string;
}>): ScopeCertificate {
  if (params.contract.declared_scope.scope_kind !== "frozen_authorized_subset" || params.exposures.length === 0) {
    return { status: "open", reason: "open_corpus_or_empty_inventory" };
  }
  const byRoot = groupBy(params.exposures, (e) => `${e.workspace_id}\0${e.root_id}\0${e.source_version}\0${e.content_digest}`);
  const pins: ScopeInventoryPin[] = [];
  const receipts: ScopeExtractionReceipt[] = [];
  for (const exps of byRoot.values()) {
    const rep = exps[0]!;
    const merged = mergeExposureRanges(exps);
    const byteLength = merged.reduce((max, r) => Math.max(max, r.end_byte), 0);
    if (merged.length !== 1 || merged[0]!.start_byte !== 0 || merged[0]!.end_byte < byteLength) {
      return { status: "open", reason: "incomplete_root_byte_coverage" };
    }
    pins.push({ workspace_id: rep.workspace_id, root_id: rep.root_id, source_version: rep.source_version, content_digest: rep.content_digest, byte_length: byteLength });
    const obsIds = params.observations
      .filter((o) => o.workspace_id === rep.workspace_id && o.root_id === rep.root_id && o.source_version === rep.source_version && o.content_digest === rep.content_digest)
      .map((o) => o.observation_id);
    receipts.push({
      workspace_id: rep.workspace_id, root_id: rep.root_id, source_version: rep.source_version, content_digest: rep.content_digest,
      covered_intervals: merged.map((r) => [r.start_byte, r.end_byte] as const), observation_ids: obsIds
    });
  }
  return ScopeCertificateSchema.parse({
    status: "exhausted_under_contract",
    domain_id: params.contract.declared_scope.domain_id,
    task_revision: params.contract.task_revision,
    manifest_digest: computeInventoryManifestDigest(pins),
    inventory_pins: pins,
    observed_coverage_digest: computeExtractionCoverageDigest(receipts),
    extraction_receipts: receipts,
    closure_basis: "complete_authorized_inventory",
    conditional_on_extraction: true,
    ...(params.checked_through_iso === undefined ? {} : {
      overwrite_window_closed: { checked_through_iso: params.checked_through_iso, task_revision: params.contract.task_revision }
    })
  });
}

function groupBy<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) { const key = keyOf(item), list = map.get(key) ?? []; list.push(item); map.set(key, list); }
  return map;
}

export function assertFiniteNonNegative(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) throw new CoreError("VALIDATION", `${name} must be finite and >= 0`);
}
function bigintBinomial(n: number, k: number): bigint {
  if (k < 0 || k > n) return 0n;
  const effK = Math.min(k, n - k);
  let num = 1n, den = 1n;
  for (let i = 1; i <= effK; i += 1) { num *= BigInt(n - effK + i); den *= BigInt(i); }
  return num / den;
}
