import {
  SourceSemanticResourceLedger,
  SourceSemanticResourceExhausted,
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
import { spentRecallRequestWork, type RequestCostLedger } from "./request-cost-ledger.js";
import { recordRecallFinalizationCost, type ConditionalFieldExecutionReceipt } from "./conditional-field-execution-receipt.js";
import { availableLoopWork, remainingLoopMemoryBytes } from "./task-pinned-hydration.js";
import { hasSealedRecallPassage, matchingRecallPassageProof, sameRecallProjectionData, sealRecallPassageReceipt } from "./recall-projection-proof.js";
import { reconcileAttachedReceiptWireBudget, verificationRefusal } from "../observation/delivery-receipt-framing.js";
import { RecallEnvelopeFraming, withRecallScratch } from "./recall-envelope-framing.js";
import { materializeRecallWire } from "./recall-final-projection.js";
import { captureRecallData } from "./captured-recall-request.js";
import { admitTaskDeliveryRetention } from "./task-delivery-retention.js";

type TaskObservationSession = NonNullable<RecallTaskEvidenceContext["session"]>;

type VerificationBudget = Readonly<{ work_units: number; memory_bytes: number }>;
export type RecallTaskDeliveryPrior = Pick<TaskDeliveryReceipt, "request_digest" | "program_kind" | "selector_mode" |
  "candidate_count" | "selected_roots" | "anytime_bounds" | "stage_timings_ms" | "resource_vector">;

export function createRecallVerificationMeter(budget: VerificationBudget | undefined, spentWork = 0, retainedBytes = 0): SourceSemanticResourceLedger {
  return new SourceSemanticResourceLedger({
    work_units: budget === undefined ? 65_536 : Math.max(0, Math.trunc(budget.work_units - spentWork)),
    memory_bytes: Math.max(0, Math.trunc((budget?.memory_bytes ?? 16_777_216) - retainedBytes))
  });
}

export function resumeRecallFinalization(receipt: ConditionalFieldExecutionReceipt | undefined, governed?: VerificationBudget,
  options?: Readonly<{ takeTaskPrior: boolean }>) {
  const priorWork = spentRecallRequestWork(receipt?.actual, receipt?.task_delivery_receipt?.resource_vector.work_units_spent);
  const effective = governed ?? receipt?.effective_budget ?? receipt?.compile_input?.budget;
  const budget = effective === undefined ? undefined : {
    work_units: Math.min(effective.work_units, receipt?.requested_budget?.work_units ?? Infinity) - (receipt?.reserved_delivery_work ?? 0),
    memory_bytes: Math.min(effective.memory_bytes, receipt?.requested_budget?.memory_bytes ?? Infinity)
  };
  const meter = createRecallVerificationMeter(budget, priorWork, receipt?.actual?.retained_bytes_current);
  const taskPrior = options?.takeTaskPrior === true ? takeTaskDeliveryPrior(receipt, priorWork, meter) : undefined;
  return { priorWork, meter, taskPrior };
}

/** The next verifier uses selection authority and the session. Taking those
 * references retires the earlier receipt's evidence and wire data. */
function takeTaskDeliveryPrior(execution: ConditionalFieldExecutionReceipt | undefined, priorWork: number,
  meter: SourceSemanticResourceLedger) {
  const previous = execution?.task_delivery_receipt;
  const owned = execution?.task_delivery_retained_bytes;
  if (execution === undefined || previous === undefined || owned === undefined) return previous;
  const { delivery_id, request_digest, program_kind, selector_mode, candidate_count, selected_roots,
    anytime_bounds, stage_timings_ms, resource_vector } = previous;
  const prior = { delivery_id, request_digest, program_kind, selector_mode, candidate_count, selected_roots,
    anytime_bounds, stage_timings_ms, resource_vector };
  const retention = (() => {
    try {
      return admitTaskDeliveryRetention(meter, {
        task_delivery_receipt: prior, verified_session: execution.verified_session
      }, execution);
    } catch (error) {
      if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
      return undefined;
    }
  })();
  if (retention === undefined) return previous;
  meter.bytes += owned - retention.shared;
  recordRecallFinalizationCost(execution, priorWork, 0, 0, retention.retained - owned);
  Object.assign(execution, { task_delivery_receipt: undefined, task_delivery_retained_bytes: retention.retained });
  return prior;
}

/** Work carries across attempts. Each synchronous attempt releases its verification scratch. */
export function withRecallVerificationMeter<T>(pool: SourceSemanticResourceLedger, run: (attempt: SourceSemanticResourceLedger) => T): T {
  const attempt = new SourceSemanticResourceLedger(pool.remaining());
  try { return run(attempt); }
  finally {
    pool.charge(attempt.spentWork, 0, "recall receipt verification");
    pool.spentBytes += attempt.spentBytes;
  }
}

export type FinalRecallDeliveryVerification =
  | Readonly<{ status: "fit"; receipt: TaskDeliveryReceipt }>
  | Readonly<{ status: "overflow"; receipt: TaskDeliveryReceipt }>
  | Readonly<{ status: "interrupted"; resource: "work" | "memory"; receipt: TaskDeliveryReceipt; cause?: SourceSemanticResourceExhausted }>;

export function finalRecallDeliveryVerification(verified: VerifiedDecodedDelivery): FinalRecallDeliveryVerification {
  const { receipt, verification_interruption } = verified;
  return verification_interruption === undefined
    ? { status: receipt.within_wire_budget ? "fit" : "overflow", receipt }
    : { status: "interrupted", resource: verification_interruption, receipt, cause: verified.verification_refusal };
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
  expectIssuedSpanOverlay?: boolean;
}>): FinalRecallDeliveryVerification {
  const { payload, companionWire, priorReceipt } = params;
  const isPassage = "response_view" in payload && payload.response_view === "passage";
  const priorWork = params.priorWorkUnits ?? priorReceipt?.resource_vector?.work_units_spent ?? 0;
  const pool = params.meter ?? createRecallVerificationMeter(params.requestedBudget, priorWork, params.retainedMemoryBytes);
  if (isPassage) {
    const amended = verifyIssuedOverlay(params, payload, pool, priorWork);
    if (amended !== undefined) return amended;
  }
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
  if (result.status === "fit") {
    const framing = new RecallEnvelopeFraming(pool);
    try {
      framing.measure(result.receipt);
      pool.charge(0, 160 + framing.structuralCopyBytes, "recall retained verified receipt");
    } catch (error) {
      if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
      return { status: "interrupted", resource: error.constraints?.memory === undefined ? "work" : "memory",
        receipt: verificationRefusal(result.receipt, params.taskEvidence.observations.length,
          priorWork + pool.spentWork, (priorReceipt?.resource_vector?.memory_bytes_spent ?? 0) + pool.spentBytes),
        cause: error };
    }
  }
  if (result.status === "fit" && isPassage && params.expectIssuedSpanOverlay === true && hasSealedRecallPassage(payload)) {
    const available = pool.bytes;
    try {
      sealRecallPassageReceipt(result.receipt, pool);
      pool.charge(1, 256, "recall verified passage checkpoint");
      const checkpoint = { authority: verificationAuthority(params), session: verified.verified_session };
      const saved = materializeRecallWire(checkpoint, pool, () => captureRecallData(checkpoint));
      VERIFIED_PASSAGE_BASES.set(payload, { meter: pool, receipt: result.receipt, ...saved });
    } catch (error) {
      pool.bytes = available;
      if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
      // Base delivery stays fitted. Optional overlays can still verify independently.
    }
  }
  params.captureVerifiedSession?.(result.status === "fit"
    ? verified.verified_session : revalidateObservationDelivery(verified.verified_session, undefined));
  return result;
}

const VERIFIED_PASSAGE_BASES = new WeakMap<SoulRecallPassageResponse, Readonly<{
  meter: SourceSemanticResourceLedger;
  authority: ReturnType<typeof verificationAuthority>;
  receipt: TaskDeliveryReceipt;
  session: TaskObservationSession | undefined;
}>>();

function verificationAuthority(params: Parameters<typeof verifyFinalRecallDelivery>[0]) {
  const prior = params.priorReceipt;
  return {
    task: params.taskEvidence, workspace: params.workspaceId, snapshot: params.snapshotId,
    ...(prior === undefined ? {} : { prior: {
      request_digest: prior.request_digest, program_kind: prior.program_kind, selector_mode: prior.selector_mode,
      candidate_count: prior.candidate_count, selected_roots: prior.selected_roots, anytime_bounds: prior.anytime_bounds,
      stage_timings_ms: prior.stage_timings_ms, resource_vector: prior.resource_vector
    } }),
    certificate: params.verifiedScopeCertificate, session: params.verifiedSession, navigation: params.verifiedNavigationGains,
    maxEncodedBytes: params.maxEncodedBytes, maxTotalTokens: params.maxTotalTokens, pageBudget: params.pageBudget,
    providerCalls: params.providerCalls, priorWorkUnits: params.priorWorkUnits
  };
}

function verifyIssuedOverlay(params: Parameters<typeof verifyFinalRecallDelivery>[0], passage: SoulRecallPassageResponse,
  meter: SourceSemanticResourceLedger, priorWork: number): FinalRecallDeliveryVerification | undefined {
  const proof = matchingRecallPassageProof(passage, params.companionWire, params.companionProjectionOptions, meter);
  if (proof?.base === undefined) return undefined;
  const previous = VERIFIED_PASSAGE_BASES.get(proof.base);
  if (previous?.meter !== meter) return undefined;
  const equal = withRecallScratch(meter, () => {
    meter.charge(1, 256, "recall passage checkpoint comparison");
    return sameRecallProjectionData(previous.authority, verificationAuthority(params), new RecallEnvelopeFraming(meter));
  });
  if (!equal) return undefined;
  try {
    const receipt = withRecallVerificationMeter(meter, attempt => reconcileAttachedReceiptWireBudget(passage, {
      ...previous.receipt, resource_vector: {
        ...previous.receipt.resource_vector,
        work_units_spent: priorWork + meter.spentWork,
        memory_bytes_spent: (params.priorReceipt?.resource_vector?.memory_bytes_spent ?? 0) + meter.spentBytes
      }
    }, params.maxEncodedBytes, attempt, false));
    params.captureVerifiedSession?.(receipt.within_wire_budget ? previous.session : undefined);
    return { status: receipt.within_wire_budget ? "fit" : "overflow", receipt };
  } catch (error) {
    if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
    return { status: "interrupted", resource: error.constraints?.memory === undefined ? "work" : "memory",
      cause: error, receipt: verificationRefusal(previous.receipt, params.taskEvidence.observations.length,
        priorWork + meter.spentWork, (params.priorReceipt?.resource_vector?.memory_bytes_spent ?? 0) + meter.spentBytes) };
  }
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
