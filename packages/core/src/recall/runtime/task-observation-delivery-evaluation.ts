import {
  SourceSemanticResourceExhausted, SourceSemanticResourceLedger, type InformationIndex, type RecallTaskEvidenceContext,
  type ScopeCertificate, type SoulMemorySearchResponseWire
} from "@do-soul/alaya-protocol";
import type { ObserverMemberIndexSurface } from "../conditional-field/observers/observe-ports.js";
import { verifyDecodedDeliveryWithPlan, type VerifiedDecodedDelivery } from "../observation/delivery-receipt-verifier.js";
import { issuedDeliveryIdOf, preparedDeliveryId } from "./index-continuation.js";
import type { PassageItemEnrichment } from "./passage-match-enrichment.js";
import { projectCompactRecallWithinAllowance, projectRecallPassageWithinAllowance } from "./recall-final-projection.js";
import { encodeRecallAssembly } from "./recall-page-encoding.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import type { RequestCostLedger } from "./request-cost-ledger.js";
import { buildResourceVector, buildStageTimings } from "./task-evidence-loop-repack.js";
import { createRecallVerificationMeter, withRecallVerificationMeter, type queryContainerManifest } from "./task-evidence-loop-verify.js";
import type { readSelectionDiagnostics } from "./task-evidence-page-selection.js";
import { buildProjectionOpts, wirePreservesPlannedEntries } from "./task-observation-page.js";
import { remainingLoopMemoryBytes, remainingRequestWorkUnits } from "./task-pinned-hydration.js";
import { buildVerifiedContainerScopeCertificate } from "../observation/task-observation-loop.js";

export type TaskObservationSession = NonNullable<RecallTaskEvidenceContext["session"]>;
export type TrialDelivery = (VerifiedDecodedDelivery & Readonly<{ certificate?: ScopeCertificate }>) | Readonly<{
  receipt?: never;
  certificate?: never;
  verification_refusal: SourceSemanticResourceExhausted;
  verification_interruption: "work" | "memory";
}>;

export function evaluateCandidateDelivery(params: Readonly<{
  input: ConditionalFieldRecallRequest;
  baseTask: RecallTaskEvidenceContext;
  initialIndex: InformationIndex;
  budget: Readonly<{ max_total_tokens: number; max_encoded_bytes: number }>;
  manifest: ReturnType<typeof queryContainerManifest>;
  cost: RequestCostLedger;
  releasedPreLoopNativeBytes: number;
  deliveryId: string;
  requestDigest: string;
  pendingRequestDigest?: string;
  idx: InformationIndex;
  previews: ReadonlyMap<string, string>;
  metadata: Readonly<Record<string, RecallSourceMetadata>>;
  enrichment?: Readonly<Record<string, PassageItemEnrichment>>;
  surface?: ObserverMemberIndexSurface;
  selectedRoots: readonly string[];
  candidateCount: number;
  diagnostics: ReturnType<typeof readSelectionDiagnostics>;
  verifiedCert?: ScopeCertificate;
  session: TaskObservationSession;
  acquiredRoots: ReadonlySet<string>;
  worstCaseOverhead?: Readonly<{ extraWorkUnits: number; extraMemoryBytes: number; minStageMs: number }>;
  trialMeter?: SourceSemanticResourceLedger;
  reservedWork: number;
  onVerifiedWork: (count: number) => void;
}>): TrialDelivery {
  const { input, baseTask, initialIndex, budget, manifest, cost, releasedPreLoopNativeBytes,
    deliveryId, requestDigest, pendingRequestDigest, idx, previews, metadata, enrichment, surface,
    selectedRoots: suppliedRoots, candidateCount, diagnostics: diag, verifiedCert, session: activeSession,
    acquiredRoots, worstCaseOverhead, trialMeter, reservedWork, onVerifiedWork } = params;
  const effectiveDeliveryIdFor = (index: InformationIndex): string =>
    (pendingRequestDigest !== undefined ? preparedDeliveryId(pendingRequestDigest, index) : issuedDeliveryIdOf(index)) ?? deliveryId;
  const actual = cost.snapshot();
  const baseTimings = buildStageTimings(actual, diag?.select_ms ?? 0);
  const stageTimings = worstCaseOverhead === undefined ? baseTimings : {
    compile_ms: Math.max(baseTimings.compile_ms, worstCaseOverhead.minStageMs),
    acquire_ms: Math.max(baseTimings.acquire_ms, worstCaseOverhead.minStageMs),
    observe_ms: Math.max(baseTimings.observe_ms, worstCaseOverhead.minStageMs),
    select_ms: Math.max(baseTimings.select_ms, worstCaseOverhead.minStageMs),
    encode_ms: Math.max(baseTimings.encode_ms, worstCaseOverhead.minStageMs),
    verify_ms: worstCaseOverhead.minStageMs,
    total_ms: worstCaseOverhead.minStageMs * 6
  };
  const baseVector = buildResourceVector(input, budget, cost, activeSession.steps_taken);
  const resourceVector = worstCaseOverhead === undefined ? baseVector : {
    ...baseVector,
    work_units_spent: baseVector.work_units_spent + worstCaseOverhead.extraWorkUnits,
    memory_bytes_spent: baseVector.memory_bytes_spent + worstCaseOverhead.extraMemoryBytes
  };
  const verifyPool = trialMeter === undefined
    ? createRecallVerificationMeter({
      work_units: Math.max(0, remainingRequestWorkUnits(input, cost) - reservedWork),
      memory_bytes: idx === initialIndex ? Math.max(0, input.budget.memory_bytes - actual.retained_bytes_current)
        : remainingLoopMemoryBytes(input, cost, releasedPreLoopNativeBytes)
    })
    : new SourceSemanticResourceLedger(trialMeter.remaining());
  let wire: SoulMemorySearchResponseWire | undefined;
  let passage: ReturnType<typeof projectRecallPassageWithinAllowance> | undefined;
  let deliveredPayload: SoulMemorySearchResponseWire | NonNullable<typeof passage> | ReturnType<typeof projectCompactRecallWithinAllowance> | undefined;
  let nextCertificate = verifiedCert;
  let selectedRoots = suppliedRoots;
  const projectionOpts = buildProjectionOpts(enrichment, surface);
  const buildVerifyInput = (
    cert: ScopeCertificate | undefined,
    manifestVerified: boolean | undefined,
    meter: SourceSemanticResourceLedger,
    rv: typeof resourceVector
  ) => ({
    wire: passage ?? wire!,
    ...(passage === undefined ? {} : { companion_wire: wire }),
    companion_projection_options: projectionOpts,
    workspace_id: input.workspace_id, request_digest: requestDigest, snapshot_id: idx.snapshot_id,
    program_kind: input.enumeration_policy ?? "native_query", selector_mode: baseTask.mode,
    ...(diag?.anytime_bounds === undefined ? {} : { anytime_bounds: diag.anytime_bounds }),
    candidate_count: candidateCount,
    selected_roots: selectedRoots,
    question_time: input.interpretation_proposal?.question_time,
    acquired_roots: acquiredRoots,
    workCounters: input.task_work_counters,
    task_evidence: { ...baseTask, session: activeSession, ...(cert === undefined ? {} : { scope_certificate: cert }) },
    ...(manifestVerified === undefined ? {} : { container_manifest_verified: manifestVerified }),
    stage_timings_ms: stageTimings,
    meter,
    ...(trialMeter === undefined ? {} : { sizing_only: true }),
    defer_seal: trialMeter === undefined,
    envelope: deliveredPayload,
    resource_vector: rv
  });
  try {
    try {
      wire = encodeRecallAssembly(idx, previews, metadata, budget.max_total_tokens,
        effectiveDeliveryIdFor(idx), input.governance, surface?.member_index, verifyPool);
      if (idx === initialIndex) {
        verifyPool.charge(1 + wire.results.length, 64 + wire.results.length * 32, "recall trial selected roots");
        selectedRoots = [...new Set(wire.results.flatMap(row =>
          row.payload_available === true && row.target.kind === "source_evidence" ? [row.target.root_id] : []))];
      }
      passage = input.response_view === "passage" ? projectRecallPassageWithinAllowance(wire, projectionOpts, verifyPool) : undefined;
      deliveredPayload = input.response_view === "compact" ? projectCompactRecallWithinAllowance(wire, verifyPool) : passage ?? wire;
    } catch (error) {
      if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
      return { verification_refusal: error, verification_interruption: error.constraints?.memory === undefined ? "work" : "memory" };
    }
    let rawEval = withRecallVerificationMeter(verifyPool, (meter) =>
      verifyDecodedDeliveryWithPlan(buildVerifyInput(verifiedCert, undefined, meter,
        { ...resourceVector, work_units_spent: resourceVector.work_units_spent + verifyPool.spentWork })));
    if (rawEval.verification_interruption === undefined &&
      baseTask.contract.declared_scope.scope_kind === "frozen_authorized_subset" && manifest !== undefined
      && rawEval.verified_intervals !== undefined) {
      const nextCert = buildVerifiedContainerScopeCertificate({
        contract: baseTask.contract, manifestStatus: manifest.status, manifestPins: manifest.pins,
        pendingRoundCount: manifest.pendingRoundCount, exposures: rawEval.exposures, observations: baseTask.observations, checkedThroughIso: input.as_of
      });
      rawEval = withRecallVerificationMeter(verifyPool, (meter) => verifyDecodedDeliveryWithPlan(buildVerifyInput(
        nextCert,
        manifest.status === "verified_complete",
        meter,
        {
          ...resourceVector,
          work_units_spent: resourceVector.work_units_spent + verifyPool.spentWork
        }
      )));
      if (rawEval.receipt.within_wire_budget) nextCertificate = nextCert;
    }
    let { receipt } = rawEval;
    if (idx !== initialIndex && wire !== undefined && !wirePreservesPlannedEntries(idx, wire)) {
      receipt = { ...receipt, within_wire_budget: false };
    }
    return { ...rawEval, receipt, certificate: nextCertificate };
  } finally {
    if (trialMeter !== undefined) {
      trialMeter.charge(verifyPool.spentWork, 0, "repack receipt verification");
      trialMeter.spentBytes += verifyPool.spentBytes;
    } else if (verifyPool.spentWork > 0 || verifyPool.spentBytes > 0) {
      onVerifiedWork(verifyPool.spentWork);
      cost.add("payload", { budget_work: verifyPool.spentWork, charged_retained_bytes: verifyPool.spentBytes });
      cost.addFieldBudgetWork(verifyPool.spentWork);
    }
  }
}
