/**
 * Live recall entry. `recall()` is the conditional-field route; do not add a
 * parallel flood or slice implementation beside this class.
 */
import { randomUUID } from "node:crypto";
import {
  type AssociationCapContract,
  type ClaimDemand,
  type Continuation,
  type EnumerationPolicy,
  type PayloadContinuationRequest,
  type QueryInterpretationProposal,
  type RecallPolicy,
  type RecallTargetKind,
  type RequestBudget,
  type ResultKindView
} from "@do-soul/alaya-protocol";
import { type NodeStrategy } from "../conversation/task-surface-builder.js";
import type {
  RecallServiceDependencies
} from "./runtime/recall-service-types.js";
import { buildDefaultPolicy } from "./runtime/orchestration.js";
import {
  executeRecall,
  runConditionalFieldRecall as runRecall,
  runConditionalFieldRecallWithReceipt as runRecallWithReceipt,
  type ConditionalFieldRecallPort,
  type ConditionalFieldRecallResult,
  type RecallExecutionParams
} from "./runtime/recall-service-runner.js";
import { withHostQuestion } from "./observation/task-question-context.js";
import type { ObserverReaders } from "./conditional-field/observers/observe.js";
import { SESSION_STRUCTURAL_GRADES } from "./runtime/conditional-field-observe-session.js";

export type RecallServiceFieldDeps = Readonly<{
  readonly observerReaders?: ObserverReaders;
  readonly conditionalFieldPort?: ConditionalFieldRecallPort;
}>;

export type ConditionalFieldRecallParams = RecallExecutionParams & Readonly<{
  readonly pageBudget?: number;
  readonly queryText?: string;
  readonly interpretationClock?: string;
  readonly since?: string;
  readonly until?: string;
  readonly continuation?: Continuation | null;
  readonly cancelled?: boolean;
  readonly budget?: RequestBudget;
  readonly enumeration_policy?: EnumerationPolicy;
  readonly result_kind_view?: ResultKindView;
  readonly interpretation_proposal?: QueryInterpretationProposal;
  readonly payload_continuation?: PayloadContinuationRequest;
  readonly cap_contracts?: readonly AssociationCapContract[];
  readonly claim_demands?: readonly ClaimDemand[];
  readonly protocol_version?: number;
  readonly supported_result_kinds?: readonly RecallTargetKind[];
  readonly supports_source_evidence?: boolean;
  readonly supports_product_updates?: boolean;
  readonly response_view?: "full" | "compact" | "passage";
}>;

export type { NativeSourceNomination, ObserverReaders, StoredEmbeddingVector, StoredPairMeasurement } from "./conditional-field/observers/observe.js";
export {
  applyUtf8HydrateToSourceRootPage,
  hasMeasurementProducer,
  toSourceObserverRow,
  toSourceRootObserverRow
} from "./conditional-field/observers/observe.js";
export {
  captureIndexPassageEnrichment,
  captureIndexPreviews,
  captureIndexSourceMetadata,
  encodeRecallResult,
  type ConditionalFieldRecallPort,
  type ConditionalFieldRecallPortResult,
  type ConditionalFieldRecallRequest,
  type ConditionalFieldRecallResult
} from "./runtime/recall-service-runner.js";
export const runConditionalFieldRecall: typeof runRecall = (input) => input.task_evidence?.observation_producer === "caller_proposed"
  ? runConditionalFieldRecallWithReceipt(input).index
  : runRecall(input);

export const runConditionalFieldRecallWithReceipt: typeof runRecallWithReceipt = (input, options) => {
  const task = input.task_evidence;
  return task?.observation_producer === "caller_proposed"
    ? withHostQuestion(task.contract, input.query_text, () => runRecallWithReceipt(input, options))
    : runRecallWithReceipt(input, options);
};
export { snapshotIdFromPin } from "./runtime/snapshot-pin-budget.js";
export {
  RECALL_CONSUMER_PROTOCOL_VERSION,
  RECALL_PRODUCT_UPDATES_INCOMPATIBLE_MESSAGE,
  RECALL_PROTOCOL_VERSION_INCOMPATIBLE_MESSAGE,
  RECALL_SOURCE_EVIDENCE_INCOMPATIBLE_MESSAGE,
  assertRecallConsumerCompatibility,
  assertRecallProductUpdateCompatibility,
  capableRecallConsumerDeclaration,
  consumerSupportsSourceEvidence,
  continuationConsumerIdentity,
  declaredRecallResultKinds,
  recallConsumerViewIdentity,
  type RecallConsumerCapability
} from "./runtime/recall-consumer-compatibility.js";
export {
  OFFSET_CURSOR,
  bindIssuedDeliveryId,
  continuationCapabilityMatches,
  issuedContinuationTampered,
  issuedDeliveryIdOf,
  preparedDeliveryId,
  sealIssuedContinuation
} from "./runtime/index-continuation.js";
export type {
  ConditionalFieldExecutionReceipt,
  RequestActualCost
} from "./runtime/conditional-field-execution-receipt.js";
export {
  compileConditionalFieldQuery,
  interpretationIdentity
} from "./conditional-field/query/compile-query.js";
export { bindCallerQueryCoordinates } from "./conditional-field/query/caller-query-coordinates.js";
export type {
  KeywordSearchBatchQuery,
  KeywordSearchLaneScope,
  KeywordSearchLaneId,
  KeywordSearchLaneStatus,
  KeywordSearchLaneObservation,
  KeywordSearchLaneReceipt,
  KeywordSearchResult,
  RecallMemoryListPageOptions,
  RecallTierWindowCursor,
  RecallTierWindowResult,
  RecallCandidate,
  RecallCandidateDropReason,
  RecallResult,
  RecallServiceActiveConstraintsPort,
  RecallServiceDependencies,
  RecallServiceEvidenceSearchPort,
  RecallServiceMemoryRepoPort,
  RecallServicePathExpansionPort,
  RecallServicePathPlasticityPort,
  RecallServiceSynthesisSearchPort,
  TokenEstimator
} from "./runtime/recall-service-types.js";
export { makeTokenEstimator } from "./runtime/recall-service-types.js";
export type { RecallDiagnosticCapture } from
  "./runtime/recall-service-runner-types.js";
export {
  withRecallReadSnapshot,
  type RecallReadSnapshotPort
} from "./runtime/recall-read-snapshot.js";

export class RecallService {
  public static readonly sessionStructuralGrades = SESSION_STRUCTURAL_GRADES;

  private readonly generateRuntimeId: () => string;
  private readonly now: () => string;

  public constructor(
    private readonly dependencies: RecallServiceDependencies &
      RecallServiceFieldDeps
  ) {
    this.generateRuntimeId = dependencies.generateRuntimeId ?? (() => randomUUID());
    this.now = dependencies.now ?? (() => new Date().toISOString());
  }

  public async recall(params: ConditionalFieldRecallParams): Promise<ConditionalFieldRecallResult> {
    const execute = () => executeRecall({
      dependencies: this.dependencies,
      now: this.now,
      buildDefaultPolicy: (strategy, taskSurfaceRef, capturedAt) =>
        this.buildDefaultPolicy(strategy, taskSurfaceRef, capturedAt),
      readSnapshot: this.dependencies.readSnapshot
    }, params);
    const task = params.task_evidence;
    return task?.observation_producer === "caller_proposed"
      ? withHostQuestion(task.contract, params.queryText, execute)
      : execute();
  }

  public buildDefaultPolicy(
    strategy: NodeStrategy,
    taskSurfaceRef: string,
    capturedAt?: string
  ): Readonly<RecallPolicy> {
    return buildDefaultPolicy({
      strategy,
      taskSurfaceRef,
      now: capturedAt === undefined ? this.now : () => capturedAt,
      generateRuntimeId: this.generateRuntimeId,
      defaultPolicyDecorator: this.dependencies.defaultPolicyDecorator
    });
  }

}
