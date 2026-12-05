export * from "./runtime/config/index.js";
export { SourceIndexLifecycle } from "./source-index/source-index-lifecycle.js";
export { SourceIndexBackfill } from "./source-index/source-index-backfill.js";
export { orderNativeRouteAccess } from "./recall/runtime/native-route-opportunity.js";
export { recallExecutionRetention, recallRetentionBytes, RECALL_RETENTION_TTL_MS } from "./recall/runtime/recall-execution-retention.js";
export type { NativeRouteLane } from "./recall/runtime/native-route-opportunity.js";
export { acquireProfiledSourceIndex } from "./source-index/source-index-profiled-acquisition.js";
export { SourceIndexAcquisition } from "./source-index/source-index-acquisition.js";
export type { TaskInterpretationReader } from "./source-index/task-observation-binding.js";
export { bindEvidenceDemands, restrictStatementAssociation, statementKeyCosine, type StatementAssociation } from "./source-index/statement-association.js";
export * from "./governance/proposals/arbitration-service.js";
export * from "./governance/policy/auditor-scheduling-advisor.js";
export * from "./governance/bankruptcy/budget-bankruptcy-service.js";
export * from "./governance/claims/canonical-alias-service.js";
export * from "./governance/claims/claim-service.js";
export * from "./relations/producers/coherence-edge-producer-service.js";
export * from "./relations/producers/answers-with-edge-producer-service.js";
export * from "./relations/producers/hq-answer-overlap.js";
export * from "./governance/policy/constitutional-fragment-service.js";
export * from "./governance/security/constraint-proxy.js";
export * from "./conversation/context-lens-assembler.js";
export * from "./conversation/conversation-service.js";
export * from "./governance/security/cross-cutting-permission-service.js";
export * from "./governance/reconciliation/conflict-detection-service.js";
export * from "./memory/consolidation-executor.js";
export * from "./memory/consolidation-planner.js";
export * from "./manifestation/importance-gate.js";
export * from "./governance/policy/deferred-obligation-service.js";
export * from "./relations/edge-proposals/path-relation-proposal-service.js";
export * from "./relations/relation-assertions/relation-assertion-service.js";
export * from "./relations/relation-assertions/relation-assertion-service-types.js";
export * from "./relations/relation-assertions/relation-projection-policy.js";
export * from "./relations/producers/path-candidate-sink.js";
export * from "./relations/path-relations/path-failure-health-inbox.js";
export * from "./recall/embedding-mcp-degradation.js";
export { projectSourceDisclosure } from "./recall/runtime/source-disclosure.js";
export { projectEvidenceRead } from "./memory/evidence-read-projection.js";
export {
  openWorkspaceSourceTarget,
  type SourceTargetOpenPort
} from "./memory/source-target-open.js";
export * from "./runtime/dirty-state-panic-service.js";
export * from "./dynamics/dynamics-constants-runtime.js";
export * from "./dynamics/dynamics-service.js";
export * from "./relations/producers/edge-auto-producer-llm-port.js";
export * from "./relations/producers/edge-auto-producer-service.js";
export * from "./relations/producers/session-structural-relation-service.js";
export * from "./embedding-recall/embedding-backfill-handler.js";
export * from "./relations/edge-proposals/edge-proposal-service.js";
export * from "./embedding-recall/embedding-recall-service.js";
export { assertValidEmbeddingBatch, hashMemoryContent } from "./embedding-recall/helpers.js";
export {
  EMBEDDING_INJECTION_SIMILARITY_FLOOR,
  EMBEDDING_MAX_INJECTED_DELIVERY,
  EVIDENCE_DOCUMENT_MAX_OPERATOR_ID
} from "./embedding-recall/constants.js";
export * from "./embedding-recall/embed-text-resolver.js";
export * from "./embedding-recall/local-onnx-embedding-client.js";
export { resolveLocalArtifactTreeSha256 } from "./embedding-recall/local-onnx-artifacts.js";
export type {
  SourceEmbeddingInput, SourceEmbeddingOptions, SourceEmbeddingBindingOptions,
  SourceEmbeddingResult, SourceEmbeddingBinding, SourceEmbeddingBindingResult,
} from "./embedding-recall/source-embedding-runtime.js";
export * from "./embedding-recall/local-onnx-host-single-flight.js";
export {
  probeLocalOnnxTransformersPackage,
  type LocalOnnxTransformersAvailability,
  type LocalOnnxTransformersProbe
} from "./embedding-recall/local-onnx.js";
export * from "./runtime/runs/engine-binding-service.js";
export * from "./shared/errors.js";
export { fieldContractSha256, fieldContractSha256Chunks, quoteFieldContractSha256Chunks } from "./shared/field-hash.js";
export {
  createInMemoryFieldStores,
  type FieldFormationStores
} from "./memory/evidence-create/field-stores.js";
export {
  createSourceAdmissionPort,
  retainedSourceSpeaker
} from "./memory/evidence-create/source-admission.js";
export { appendSourceRecordAdmitted } from "./memory/evidence-create/source-admission-audit.js";
export { createAuditedSourceAdmission, type AuditedSourceAdmission } from "./memory/evidence-create/audited-source-admission.js";
export {
  createAuditedSourceReplacement,
  type AuditedSourceReplacement,
  type SourceReplacementOutcome
} from "./memory/evidence-create/audited-source-replacement.js";
export { runFieldAtomicWithOutcome, type FieldAtomicOutcome } from "./memory/evidence-create/field-stores.js";
export { newerSourceRecord, resolveCurrentSource } from "./memory/evidence-create/source-observation-currentness.js";
export { resolveSourceSemanticComparisonProfile, authorizeSemanticScope, authorizeSourceIndexScope, createSourceSemanticAccessPolicy, sourceSemanticAccessInputIdentity } from "./recall/runtime/source-semantic-access.js";
export { readSourceDependencyDelivery } from "./recall/runtime/source-dependency-delivery.js";
export {
  createSourceObservationPublication,
  verifySourceObservationPublication
} from "./memory/evidence-create/source-observation-publication.js";
export { deriveAddressableSpanViews } from "./memory/evidence-create/source-span-views.js";
export { hydrateUtf8Chunk } from "./memory/evidence-create/source-utf8-hydrate.js";
export * from "./recall/field/retrieval/projection/generation-lifecycle.js";
export * from "./recall/field/retrieval/projection/source-projection.js";
export * from "./runtime/async-side-effect-auditor.js";
export * from "./runtime/event-publisher.js";
export * from "./memory/evidence-service.js";
export * from "./memory/evidence-fact-frame-formation.js";
export * from "./memory/object-keys/mint/mint.js";
export * from "./memory/object-keys/write-service.js";
export * from "./memory/object-keys/retrofit/retrofit.js";
export * from "./semantic/open-semantic-factor-formation.js";
export * from "./tooling/extension-registry-service.js";
export * from "./shared/file-path.js";
export * from "./recall/runtime/global-memory-recall-port.js";
export * from "./recall/runtime/global-memory-recall-service.js";
export * from "./health/garden-backlog-telemetry-service.js";
export * from "./relations/path-relations/graph-contract-service.js";
export * from "./governance/policy/governance-lease-service.js";
export * from "./governance/policy/governance-policy.js";
export * from "./relations/path-relations/graph-explore-service.js";
export * from "./health/green-service.js";
export * from "./health/health-journal-service.js";
export * from "./governance/security/integration-gate.js";
export * from "./dynamics/karma-event-store.js";
export * from "./manifestation/manifestation-resolver.js";
export * from "./relations/producers/path-activation-candidate-producer.js";
export * from "./relations/path-relations/path-manifestation-policy.js";
export * from "./tooling/mcp-tool-discovery-service.js";
export * from "./memory/memory-service.js";
export {
  SemanticEnrichmentWorker,
  type SemanticEnrichmentWorkerDependencies
} from "./conversation/semantic-enrichment-worker.js";
export * from "./conversation/message-history.js";
export * from "./conversation/narrative-budget-service.js";
export * from "./tooling/node-template-resolver.js";
export * from "./conversation/output-shaping-service.js";
export * from "./governance/permission-policy/index.js";
export * from "./ports/tool-governance-client.js";
export * from "./relations/path-plasticity/index.js";
export * from "./runtime/runs/project-mapping-service.js";
export * from "./tooling/prompt-asset-registry.js";
export * from "./governance/proposals/proposal-service.js";
export * from "./governance/proposals/garden-proposal-writer.js";
export * from "./governance/proposals/resolution-service.js";
export * from "./governance/proposals/resolution-service-effects.js";
export * from "./governance/effects/proof-effect-policy.js";
export { buildEraseBarrierEventInput } from "./governance/effects/erase-barrier.js";
export { redactSourceDerivedClaimEvent } from "./governance/effects/erase-audit-redaction.js";
export { createProjectionEraseBarrier } from
  "./recall/field/retrieval/projection/generation-erase.js";
export * from "./governance/reconciliation/reconciliation-service.js";
export * from "./recall/recall-service.js";
export {
  encodeAuthorizedScopesAdmission,
  authorizedScopesFromAdmission,
  sourceObservationRowEligible
} from "./recall/conditional-field/observers/observation-admission.js";
export { sourceFactsSatisfyFilters, type OrdinarySourceFilters } from "./recall/conditional-field/query/ordinary-language.js";
export { reserveSnapshotPinWork } from "./recall/runtime/snapshot-pin-budget.js";
export * from "./recall/field/field-identity.js";
export * from "./shared/query-fact-frame-extraction-port.js";
export * from "./shared/query-fact-frame-extraction-rules.js";
export {
  captureRecallQueryFactFrames,
  verifyRecallQueryFactFrameExtractionCapture,
  type RecallQueryFactFrameExtractionCapture
} from "./recall/field/query-attribution/query-fact-frame-attribution-producer.js";
export {
  assertRecallZeroLiveExtraction,
  refuseRecallCampaignLiveExtraction,
  withRecallZeroLiveCampaign
} from "./recall/runtime/zero-live-extraction.js";
export * from "./runtime/runs/run-hot-state-service.js";
export * from "./runtime/runs/run-service.js";
export * from "./runtime/runtime-event-normalizer-state.js";
export * from "./runtime/runtime-event-normalizer.js";
export * from "./governance/security/security-status-service.js";
export * from "./runtime/serial-delegation-event-intake.js";
export * from "./runtime/serial-delegation-recovery.js";
export * from "./runtime/serial-delegation-service.js";
export * from "./governance/proposals/session-override-service.js";
export * from "./shared/actors.js";
export * from "./shared/clamp.js";
export * from "./shared/event-utils.js";
export * from "./tooling/extension-descriptor-parsers.js";
export * from "./manifestation/load-or-default-with-workspace-guard.js";
export {
  RECALL_TOTAL_CANDIDATE_CAP,
  applyRecallPolicyEmbeddingState,
  buildMemorySearchRecallPolicy,
  buildRecallPolicy,
  parseRecallPolicy,
  resolveRecallPolicyFiltersFromSearchRequest,
  type MemorySearchRecallPolicyInput,
  type RecallPolicyBuilderInput,
  type RecallPolicyEmbeddingStateInput,
  type RecallPolicyFilterSpec
} from "./shared/recall-policy.js";
export * from "./manifestation/product-formation/defaults.js";
export * from "./shared/stable-stringify.js";
export * from "./shared/surface-uri.js";
export * from "./shared/time.js";
export * from "./manifestation/validated-activation-candidates.js";
export * from "./shared/validators.js";
export * from "./memory/signal-service.js";
export * from "./memory/signal-emission-writer.js";
export * from "./surfaces/slot-service.js";
export * from "./memory/strong-ref-service.js";
export * from "./surfaces/surface-binding-service.js";
export * from "./surfaces/surface-drift-service.js";
export * from "./surfaces/surface-service.js";
export * from "./memory/synthesis-service.js";
export * from "./surfaces/target-revalidate-service.js";
export * from "./conversation/task-surface-builder.js";
export * from "./tooling/tool-spec-service.js";
export * from "./governance/proposals/trust-state-service.js";
export * from "./runtime/worker-run-lifecycle-service.js";
export * from "./runtime/worker-run-state-machine.js";
export * from "./governance/security/worker-safety-gate.js";
export * from "./governance/security/worker-trust-assessor.js";
export * from "./runtime/runs/workspace-service.js";
export * from "./governance/security/zero-day-security-layer.js";

export {
  createSourceSemanticInterpretationPublication, verifyPublishedSourceSemanticInterpretation
} from "./memory/evidence-create/source-interpretation-packet-publication.js";
export { semanticInterpretationEvidenceId } from "./memory/evidence-create/source-semantic-capsule.js";
export { admitSourceSemanticQuery, sourceSemanticQueryStatus } from "./recall/conditional-field/query/source-semantic-query-admission.js";
export {
  SOURCE_SEMANTIC_QUERY_CORE_PRODUCER_ID, SOURCE_SEMANTIC_QUERY_SOUL_PRODUCER_ID
} from "./recall/conditional-field/query/source-semantic-query-producer-registry.js";
export {
  admitSourceSemanticCorrespondence
} from "./recall/conditional-field/query/source-semantic-correspondence-admission.js";
export {
  SOURCE_SEMANTIC_CORRESPONDENCE_CORE_PRODUCER_ID, SOURCE_SEMANTIC_CORRESPONDENCE_SOUL_PRODUCER_ID,
  SOURCE_SEMANTIC_CORRESPONDENCE_SOUL_PRODUCER_VERSION
} from "./recall/conditional-field/query/source-semantic-correspondence-producer-registry.js";
export { executeSourceSemanticInterpretation } from "./recall/runtime/source-semantic-reasoning.js";
export { createSourceFeedbackSession, captureSourceFeedbackTerminalCause, type SourceFeedbackSessionInput } from "./recall/runtime/source-feedback-session.js";
// Named private Node consumers: daemon source-feedback execution and bench cache-only preparation.
export type { SourceFeedbackCorrespondenceAction, SourceFeedbackCorrespondenceResult,
  SourceFeedbackCorrespondenceHost } from "./recall/runtime/source-feedback-correspondence.js";
export { deliveredSourceSemanticLibraryProof } from "./recall/runtime/source-semantic-library-proof.js";
export type { SourceSemanticLibraryPackage } from "./recall/runtime/source-semantic-library-selection.js";
export { projectSourceSemanticQuerySupport } from "@do-soul/alaya-protocol";
export { sourceSemanticSupportExtent } from "./memory/evidence-create/source-semantic-support-window.js";
export { encodeIndexResults, encodeRecallPageResponse, frameEncodedIndex, type RecallPageSourceMetadata } from "./recall/runtime/recall-page-encoding.js";
export { passageEnrichmentRowCharge } from "./recall/runtime/passage-match-budget.js";
export { RecallEnvelopeFraming } from "./recall/runtime/recall-envelope-framing.js";
export { framingInterruption as recallFramingInterruption, isRecallFramingResourceInterruption,
  pageResourceRefusal as recallPageResourceRefusal } from "./recall/runtime/recall-page-fit.js";
export {
  SOURCE_SEMANTIC_LIBRARY_ORDER, assembleSourceSemanticLibraryIndex, encodeSourceSemanticLibraryResults,
  proofEntriesFromBranch, proofForLibraryEntry, slotQualifiersFor, sourceGoldRootIdentity, sourceSemanticLibrarySourceEntry,
  encodeSourceSemanticLibraryResponse, sourceSemanticLibraryQueryIdentity, sourceSemanticLibraryRequestIdentity,
  scopeSourceSemanticLibraryBranch, sourceSemanticLibraryRawPreview
} from "./recall/runtime/source-semantic-library-recall.js";
export {
  computeUtilizationBuckets,
  listSingleUsedAnchorDeliveries,
  rollUpUtilizationBucketsByCohort,
  type UtilizationBucketDelivery,
  type UtilizationBucketReport
} from "./recall/recall-utilization-buckets.js";
export {
  admitGroundedObservation,
  admitGroundedObservations,
  isBareCountNumeral,
  type ObservationAdmissionOptions
} from "./recall/observation/grounded-observation-admission.js";
export { hasTaskGroundingEof } from "./recall/observation/task-grounding-eof.js";
export {
  exactNumericMatch,
  extractCompleteNumericTokens,
  findUnsplitQuoteText,
  type NumericSpanToken
} from "./recall/observation/numeric-quote-grounding.js";
export { findMatchingNumericQuoteText } from "./recall/observation/state-value-grounding.js";
export {
  computeExposureSlicePin,
  issueHostSpanCatalog,
  issuePublicSpansForSlice,
  parsePinnedPublicSpanPin,
  prepareVerifiedEdgeCatalogIndex,
  requireHostSpan,
  resolveDeliveredFragmentAttribution,
  resolveIssuedPublicSliceSource,
  verifyCatalogBoundToExposure,
  type EdgeAdmissionOptions,
  type SpanCatalogOptions,
  type VerifiedEdgeCatalogIndex
} from "./recall/observation/span-catalog.js";
export {
  admitGroundedDifferenceEdge,
  admitGroundedEqualityEdge,
  admitSamePinSlice,
  computeExtractionCoverageDigest,
  computeInventoryManifestDigest,
  replacePinSlice,
  replaceRootSnapshot,
  retractRootObservations,
  validateScopeCertificate,
  type GroundedDifferenceEdgeInput,
  type GroundedEdgeInputBase,
  type GroundedEqualityEdgeInput,
  type ObservationEvidenceSet,
  type ScopeValidation
} from "./recall/observation/dred-evidence-revision.js";
export {
  reduceTaskEvidence,
  type ReduceTaskEvidenceInput
} from "./recall/observation/task-evidence-reducer.js";
export {
  advanceTaskObservationSession,
  buildExhaustedScopeCertificate,
  checkObservationReservation,
  computeActionKey,
  createTaskObservationSession,
  findUnopenedMatchingDirectoryClues,
  planTaskObservations,
  thresholdCountingStateCount,
  type BridgeRecallHint,
  type DirectoryClueEntry,
  type PlanTaskObservationsInput,
  type TaskObservationPlan,
  type TaskObservationSessionInput,
  type TaskObservationSessionStep,
  type UnreadSpanHint
} from "./recall/observation/task-gap-operator.js";
export { resolveEffectiveObservationInstant } from "./recall/observation/mention-component-contraction.js";
export {
  extractDiscourseTurnSignals,
  rankFieldSessionNeighbors,
  type DiscourseAnchorSeed,
  type DiscourseRoundEdge,
  type DiscourseTurnSignals,
  type FieldSessionNavigationInput,
  type FieldSessionNeighbor
} from "./recall/conditional-field/engine/field-session-navigation.js";
export { computeUtcCalendarDayDiff } from "./recall/observation/verifiable-relational-algebra.js";
export {
  computeVersionedIntervalUnionBytes,
  selectJointIntervalUnionPack,
  type PackTaskContext,
  type SelectIntervalUnionPackInput
} from "./recall/observation/interval-union-pack-selector.js";
export {
  deliveryExposureDigest,
  verifyDecodedDeliveryEvidence,
  type VerifyDecodedDeliveryEvidenceInput
} from "./recall/observation/delivery-receipt-verifier.js";
export { bindCallerTaskEvidence, bindCallerTaskEvidenceEdges } from "./recall/observation/task-observation-loop.js";
export { sameStateRevisionDomain, resolveStateHolderKey } from "./recall/observation/task-state-reduction.js";
export { normalizeBindingValue } from "./recall/observation/premise-bindings.js";
export {
  isSpanPhysicallyCovered,
  mergeVersionedPhysicalIntervals,
  observationOperandSpans,
  versionedPinKey,
  type MergedVersionedIntervalMap
} from "./recall/observation/physical-interval-coverage.js";
export {
  planBridgePreflightQueries,
  planBridgePreflightWithBudget,
  type BridgePreflightPlanResult
} from "./recall/observation/bridge-preflight-queries.js";
export { verifyFinalRecallDeliveryReceipt } from "./recall/runtime/task-evidence-observation-loop.js";
export { createRecallVerificationMeter, resumeRecallFinalization, verifyFinalRecallDelivery,
  type FinalRecallDeliveryVerification } from "./recall/runtime/task-evidence-loop-verify.js";
export { spentRecallRequestWork } from "./recall/runtime/request-cost-ledger.js";
export { materializeRecallWire, measurePassageEnrichmentWithinAllowance, measureRecallResidentBytes, measureRecallSurfaceEnvelope, projectCompactRecallWithinAllowance,
  projectRecallPassageWithinAllowance } from "./recall/runtime/recall-final-projection.js";
export { attachIncurredExecutionReceipt, recordRecallFinalizationCost } from "./recall/runtime/conditional-field-execution-receipt.js";
export { recallWireWithoutDirectory } from "./recall/runtime/recall-projection-proof.js";
export { DEFAULT_RECALL_REQUEST_ALLOWANCE } from "./recall/runtime/recall-service-runner.js";
