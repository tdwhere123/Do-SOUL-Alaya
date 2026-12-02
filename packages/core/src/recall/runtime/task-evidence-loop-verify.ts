import {
  SourceSemanticResourceLedger,
  type ProjectPassageRecallOptions,
  type RecallTaskEvidenceContext,
  type ScopeCertificate,
  type SoulMemorySearchCompactResponse,
  type SoulMemorySearchResponseWire,
  type SoulRecallPassageResponse,
  type TaskDeliveryReceipt
} from "@do-soul/alaya-protocol";
import type { ContainerInventoryManifest } from "../conditional-field/observers/observe-ports.js";
import { verifyDecodedDeliveryWithPlan, type VerifiedDecodedDelivery } from "../observation/delivery-receipt-verifier.js";
import { revalidateObservationDelivery, type NavigationGainProof } from "../observation/task-navigation-settlement.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import type { RequestCostLedger } from "./request-cost-ledger.js";
import { availableLoopWork, remainingLoopMemoryBytes } from "./task-pinned-hydration.js";

type TaskObservationSession = NonNullable<RecallTaskEvidenceContext["session"]>;

type VerificationBudget = Readonly<{ work_units: number; memory_bytes: number }>;

export function createRecallVerificationMeter(budget: VerificationBudget | undefined, spentWork = 0, retainedBytes = 0): SourceSemanticResourceLedger {
  return new SourceSemanticResourceLedger({
    work_units: budget === undefined ? 65_536 : Math.max(0, Math.trunc(budget.work_units - spentWork)),
    memory_bytes: Math.max(0, Math.trunc((budget?.memory_bytes ?? 16_777_216) - retainedBytes))
  });
}

/** Work carries across attempts. Each synchronous attempt releases its verification scratch. */
export function withRecallVerificationMeter<T>(pool: SourceSemanticResourceLedger, run: (attempt: SourceSemanticResourceLedger) => T): T {
  const attempt = new SourceSemanticResourceLedger({ work_units: Math.min(65_536, pool.work), memory_bytes: Math.min(16_777_216, pool.bytes) });
  try { return run(attempt); }
  finally { pool.charge(attempt.spentWork, 0, "recall receipt verification"); }
}

export type FinalRecallDeliveryVerification =
  | Readonly<{ status: "fit" | "overflow"; receipt: TaskDeliveryReceipt }>
  | Readonly<{ status: "interrupted"; resource: "work" | "memory"; receipt: TaskDeliveryReceipt }>;

export function finalRecallDeliveryVerification(verified: VerifiedDecodedDelivery): FinalRecallDeliveryVerification {
  const { receipt, verification_interruption } = verified;
  return verification_interruption === undefined
    ? { status: receipt.within_wire_budget ? "fit" : "overflow", receipt }
    : { status: "interrupted", resource: verification_interruption, receipt };
}

/** Verify the final wire, passage or compact payload with the verified Core session and certificate. */
export function verifyFinalRecallDelivery(params: Readonly<{
  payload: SoulMemorySearchResponseWire | SoulRecallPassageResponse | SoulMemorySearchCompactResponse;
  companionWire: SoulMemorySearchResponseWire;
  companionProjectionOptions?: ProjectPassageRecallOptions;
  workspaceId: string;
  snapshotId: string;
  taskEvidence: RecallTaskEvidenceContext;
  priorReceipt?: Pick<TaskDeliveryReceipt, "request_digest" | "program_kind" | "selector_mode" | "candidate_count" | "selected_roots">
    & Partial<Pick<TaskDeliveryReceipt, "anytime_bounds" | "stage_timings_ms" | "resource_vector">>;
  verifiedScopeCertificate?: ScopeCertificate;
  verifiedSession?: TaskObservationSession;
  verifiedNavigationGains?: NavigationGainProof;
  captureVerifiedSession?: (session: TaskObservationSession | undefined) => void;
  maxEncodedBytes: number;
  maxTotalTokens: number;
  pageBudget: number;
  providerCalls: number | null;
  requestedBudget?: VerificationBudget;
  retainedMemoryBytes?: number;
  priorWorkUnits?: number;
  meter?: SourceSemanticResourceLedger;
}>): FinalRecallDeliveryVerification {
  const { payload, companionWire, priorReceipt } = params;
  const isPassage = "response_view" in payload && payload.response_view === "passage";
  const priorWork = params.priorWorkUnits ?? priorReceipt?.resource_vector?.work_units_spent ?? 0;
  const pool = params.meter ?? createRecallVerificationMeter(params.requestedBudget, priorWork, params.retainedMemoryBytes);
  const verified = withRecallVerificationMeter(pool, (meter) => verifyDecodedDeliveryWithPlan({
    wire: isPassage ? payload : companionWire,
    ...(isPassage ? { companion_wire: companionWire } : {}),
    companion_projection_options: params.companionProjectionOptions,
    workspace_id: params.workspaceId,
    request_digest: priorReceipt?.request_digest ?? "final_delivery",
    snapshot_id: params.snapshotId,
    program_kind: priorReceipt?.program_kind ?? "native_query",
    selector_mode: priorReceipt?.selector_mode ?? params.taskEvidence.mode,
    ...(priorReceipt?.anytime_bounds === undefined ? {} : { anytime_bounds: priorReceipt.anytime_bounds }),
    candidate_count: priorReceipt?.candidate_count ?? companionWire.results.length,
    selected_roots: priorReceipt?.selected_roots ?? [],
    task_evidence: {
      ...params.taskEvidence,
      ...(params.verifiedScopeCertificate === undefined ? {} : { scope_certificate: params.verifiedScopeCertificate }),
      ...(params.verifiedSession === undefined ? {} : { session: params.verifiedSession })
    },
    navigation_gain_proof: params.verifiedNavigationGains,
    ...(params.verifiedScopeCertificate?.status === "exhausted_under_contract"
      && params.verifiedScopeCertificate.closure_basis === "complete_authorized_inventory"
      ? { container_manifest_verified: true }
      : {}),
    meter,
    envelope: payload,
    stage_timings_ms: priorReceipt?.stage_timings_ms ?? { compile_ms: 0, acquire_ms: 0, observe_ms: 0, select_ms: 0, encode_ms: 0, verify_ms: 0, total_ms: 0 },
    resource_vector: {
      wire_bytes: 0,
      max_encoded_bytes: params.maxEncodedBytes,
      max_total_tokens: params.maxTotalTokens,
      max_total_tokens_unit: "utf8_bytes",
      delivered_slot_count: "items" in payload ? payload.items.length : payload.results.length,
      page_budget: params.pageBudget,
      work_units_spent: priorWork + pool.spentWork,
      memory_bytes_spent: priorReceipt?.resource_vector?.memory_bytes_spent ?? 0,
      native_bytes_read: priorReceipt?.resource_vector?.native_bytes_read ?? 0,
      provider_calls: params.providerCalls,
      garden_enqueue: 0,
      open_actions_taken: params.verifiedSession?.steps_taken ?? priorReceipt?.resource_vector?.open_actions_taken ?? 0
    }
  }));
  const result = finalRecallDeliveryVerification(verified);
  params.captureVerifiedSession?.(result.status === "fit"
    ? verified.verified_session : revalidateObservationDelivery(verified.verified_session, undefined));
  return result;
}

/** Receipt-only facade for callers that do not make a delivery decision. */
export function verifyFinalRecallDeliveryReceipt(params: Parameters<typeof verifyFinalRecallDelivery>[0]): TaskDeliveryReceipt {
  return verifyFinalRecallDelivery(params).receipt;
}

export function queryContainerManifest(
  input: ConditionalFieldRecallRequest,
  task: RecallTaskEvidenceContext,
  cost: RequestCostLedger,
  finalizationReserve: number,
  releasedPreLoopNativeBytes = 0
): ContainerInventoryManifest | undefined {
  if (
    task.contract.declared_scope.scope_kind !== "frozen_authorized_subset"
    || input.readers.containerInventory === undefined
    || input.authorized_scopes === undefined
  ) {
    return undefined;
  }
  const available = availableLoopWork(input, cost, finalizationReserve);
  const availableBytes = remainingLoopMemoryBytes(input, cost, releasedPreLoopNativeBytes);
  if (available < 1 || availableBytes < 24) {
    return {
      status: "open",
      domainId: task.contract.declared_scope.domain_id,
      pins: [],
      pendingRoundCount: 0,
      rowsRead: 0,
      bytesRead: 0,
      reason: "resource_limited"
    };
  }
  const manifest = input.readers.containerInventory({
    workspaceId: input.workspace_id, domainId: task.contract.declared_scope.domain_id,
    authorizedScopes: input.authorized_scopes, proposedPins: task.contract.declared_scope.authorized_inventory_pins,
    workLimit: available, nativeByteLimit: availableBytes
  });
  const manifestWork = Math.min(available, Math.max(0, manifest.rowsRead));
  cost.add("payload", {
    budget_work: manifestWork,
    native_visits: manifest.rowsRead,
    native_rows: manifest.rowsRead,
    native_bytes: manifest.bytesRead
  });
  if (manifestWork > 0) cost.addFieldBudgetWork(manifestWork);
  return manifest;
}
