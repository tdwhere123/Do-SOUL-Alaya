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
import { verifyDecodedDeliveryWithPlan } from "../observation/delivery-receipt-verifier.js";
import { reconcileAttachedReceiptWireBudget } from "../observation/task-observation-loop.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import type { RequestCostLedger } from "./request-cost-ledger.js";
import { availableLoopWork } from "./task-pinned-hydration.js";

type TaskObservationSession = NonNullable<RecallTaskEvidenceContext["session"]>;

/** Re-runs verifyDecodedDeliveryEvidence against the final delivered payload (wire, passage, or compact) with verified Core session & certificate. */
export function verifyFinalRecallDeliveryReceipt(params: Readonly<{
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
  maxEncodedBytes: number;
  maxTotalTokens: number;
  pageBudget: number;
  providerCalls: number | null;
  requestedBudget?: Readonly<{ work_units: number; memory_bytes: number }>;
  retainedMemoryBytes?: number;
  meter?: SourceSemanticResourceLedger;
}>): TaskDeliveryReceipt {
  const { payload, companionWire, priorReceipt } = params;
  const isPassage = "response_view" in payload && payload.response_view === "passage";
  const alreadySpentWork = priorReceipt?.resource_vector?.work_units_spent ?? 0;
  const retainedBytes = params.retainedMemoryBytes ?? 0;
  const meter = params.meter ?? new SourceSemanticResourceLedger({
    work_units: params.requestedBudget !== undefined
      ? Math.max(0, Math.min(65_536, Math.trunc(params.requestedBudget.work_units - alreadySpentWork)))
      : 65_536,
    memory_bytes: params.requestedBudget !== undefined
      ? Math.max(0, Math.min(16_777_216, Math.trunc(params.requestedBudget.memory_bytes - retainedBytes)))
      : 16_777_216
  });
  // Evaluate base row/span budget first with wire_bytes=0 so initial.within_wire_budget captures extracted.within_budget_rows.
  const baseReceipt = verifyDecodedDeliveryWithPlan({
    wire: isPassage ? payload : companionWire,
    ...(isPassage ? { companion_wire: companionWire, companion_projection_options: params.companionProjectionOptions } : {}),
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
    ...(params.verifiedScopeCertificate?.status === "exhausted_under_contract"
      && params.verifiedScopeCertificate.closure_basis === "complete_authorized_inventory"
      ? { container_manifest_verified: true }
      : {}),
    meter,
    stage_timings_ms: priorReceipt?.stage_timings_ms ?? { compile_ms: 0, acquire_ms: 0, observe_ms: 0, select_ms: 0, encode_ms: 0, verify_ms: 0, total_ms: 0 },
    resource_vector: {
      wire_bytes: 0,
      max_encoded_bytes: params.maxEncodedBytes,
      max_total_tokens: params.maxTotalTokens,
      max_total_tokens_unit: "utf8_bytes",
      delivered_slot_count: "items" in payload ? payload.items.length : payload.results.length,
      page_budget: params.pageBudget,
      work_units_spent: priorReceipt?.resource_vector?.work_units_spent ?? 0,
      memory_bytes_spent: priorReceipt?.resource_vector?.memory_bytes_spent ?? 0,
      native_bytes_read: priorReceipt?.resource_vector?.native_bytes_read ?? 0,
      provider_calls: params.providerCalls,
      garden_enqueue: 0,
      open_actions_taken: params.verifiedSession?.steps_taken ?? priorReceipt?.resource_vector?.open_actions_taken ?? 0
    }
  }).receipt;
  return reconcileAttachedReceiptWireBudget(payload, baseReceipt, params.maxEncodedBytes);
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
  const snap = cost.snapshot();
  const availableBytes = Math.max(
    0,
    input.budget.memory_bytes - Math.max(0, snap.native_bytes - releasedPreLoopNativeBytes) - snap.charged_retained_bytes
  );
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
