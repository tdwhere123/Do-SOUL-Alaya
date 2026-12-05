export { SqliteSourceIndexRepository } from "./repos/source-index/source-index-repo.js";
export {
  readSourceIndexRootQualification,
  readSourceIndexSnapshotFact,
  type SourceIndexRootQualification,
  type SourceIndexSnapshotFact
} from "./repos/source-index/source-index-qualification.js";
export { putSourceStatementArtifact } from "./repos/source-index/statement-artifact.js";
export { putSourceStatementMemoryBinding } from "./repos/source-index/statement-dependencies.js";
export { isLexicalDomainTable, isLexicalDomainTrigger, rebuildSourceIndexLexicalDomains } from "./repos/source-index/lexical-domain.js";
export { StorageError, isDuplicateKeyError, type StorageErrorCode } from "./shared/index.js";
export {
  initDatabase,
  resolveTemporalResourcePath,
  closeCachedDatabase,
  StorageDatabase,
  getCurrentSchemaSummary,
  configureSqliteWriteQueuePort,
  getSqliteWriteQueuePort,
  openReadOnlyDatabase,
  EMBEDDING_OVERLAY_ALIAS,
  EMBEDDING_OVERLAY_BIND_FILENAME,
  bindEmbeddingOverlay,
  bindEmbeddingOverlayIfPresent,
  detachEmbeddingOverlay,
  embeddingOverlayBindPath,
  hasEmbeddingOverlayBind,
  writeEmbeddingOverlayBind,
  type EmbeddingOverlayBindConnection,
  createInMemorySqliteWriteQueuePort,
  createSerialSqliteWriteQueuePort,
  createWorkerThreadSqliteWriteQueuePort,
  resolveSqliteWriteQueueWorkerUrl,
  configureSqliteWriteQueueSessionPragmas,
  getSqliteWriteQueueSessionPragmas,
  ALAYA_SQLITE_WRITE_QUEUE_ENV,
  TEMPORAL_OFFLINE_MIGRATION_VERSION,
  installDefaultSqliteWriteQueue,
  isSqliteWriteQueueDisabled,
  prepareTemporalCandidate,
  inspectTemporalProjectionSelection,
  isTemporalProjectionSelected,
  selectTemporalProjection,
  rollbackTemporalProjection,
  verifyTemporalProjectionRollbackSource,
  type InitDatabaseOptions,
  type EmbeddingOverlayBindDocument,
  type SqliteWriteJob,
  type SqliteWriteJobKind,
  type SqliteWriteQueuePort,
  type SqliteWriteStatement,
  type WorkerThreadSqliteWriteQueueOptions,
  type SqliteWriteQueueSessionPragmas,
  type TemporalCandidateFileDigest,
  type TemporalCandidatePreparation,
  acquireTemporalMaintenanceLease,
  type TemporalMaintenanceLease,
  type RollbackTemporalProjectionInput,
  type SelectTemporalProjectionInput,
  type TemporalProjectionSelectionAuditEntry,
  type TemporalProjectionSelectionState
} from "./sqlite/index.js";
export {
  readSchemaMigrationLedger,
  selectRows
} from "./sqlite/db.js";
export {
  SqliteWorkspaceRepo,
  type WorkspaceCreateInput,
  type WorkspaceRepo
} from "./repos/runtime/index.js";
export { SqliteRunRepo, type RunCreateInput, type RunRepo } from "./repos/runtime/index.js";
export {
  SqliteEngineBindingRepo,
  type EngineBindingRecordCreateInput,
  type EngineBindingRepo
} from "./repos/control/index.js";
export {
  SqliteEventLogRepo,
  type EventLogAppendInput,
  type EventLogPageOptions,
  type EventLogRepo,
  type EventLogTypePage
} from "./repos/runtime/index.js";
export {
  SqliteSignalRepo,
  type SignalRepo
} from "./repos/signal/index.js";
export {
  RecallQualifiedEvidenceReader,
  SqliteEvidenceCapsuleRepo,
  SqliteEvidenceRecallEmbeddingRepo,
  readObjectKeyEvidenceSources,
  scanObjectKeyRetrofitSources,
  type EvidenceCapsuleRepo,
  type EvidenceCapsuleListPageOptions,
  type EvidenceCapsuleRootPage,
  type EvidenceCapsuleRootPageOptions,
  type EvidenceCapsuleKeywordHit,
  type EvidenceRecallEmbeddingRecord,
  type EvidenceRecallEmbeddingRef,
  type EvidenceRecallEmbeddingSource,
  type EvidenceSearchMatch,
  type EvidenceSearchProjectionIdentity,
  type RecallQualifiedEvidence,
  type StoredObjectKeyEvidenceSource,
  type ObjectKeyRetrofitOwnerRow,
  type ObjectKeyRetrofitScan,
  type VerifiedAssertionLocatorResolutionInput,
  type VerifiedAssertionLocatorResolver,
  type EvidenceSourceAnchor
} from "./repos/capsules/index.js";
export {
  SqliteMemoryEntryRepo,
  SqliteMemoryObjectKeyRepo,
  type MemoryEntryRepo,
  type MemoryEntryRepoDynamicsUpdateFields,
  type MemoryEntryRepoTierUpdateInput,
  type MemoryEntryRepoUpdateFields,
  type MemoryObjectKeyRepo,
  type RecallActivationTopKQuery
} from "./repos/memory-entry/index.js";
export { SqliteGovernancePathReader } from "./repos/path/reads/governance-path-reader.js";
export {
  DEFAULT_ACTIVE_CONSTRAINTS_CAP,
  MAX_ACTIVE_CONSTRAINTS_CAP,
  findActiveConstraints,
  normalizeActiveConstraintsCap,
  type ActiveConstraintQueryResult,
  type ActiveConstraintRecord,
  type ActiveConstraintSourceChannel
} from "./repos/governance/index.js";
export {
  SqliteGlobalMemoryRepo,
  type GlobalMemoryRepo,
  type GlobalMemoryRepoListFilters,
  type GlobalMemoryRepoListPageOptions
} from "./repos/memory/index.js";
export {
  SqliteKarmaEventRepo,
  type KarmaEvent,
  type KarmaEventKind,
  type KarmaEventListPageOptions,
  type KarmaEventRepo
} from "./repos/signal/index.js";
export {
  SqliteGreenStatusRepo,
  type GreenStatusRepo
} from "./repos/health/index.js";
export {
  SqliteSynthesisCapsuleRepo,
  type SynthesisCapsuleRepo,
  type SynthesisCapsuleKeywordHit
} from "./repos/capsules/index.js";
export {
  SqliteEdgeProposalRepo,
  type EdgeProposalCreateInput,
  type EdgeProposalRepo,
  type EdgeProposalReviewInput
} from "./repos/path/index.js";
export {
  SqliteOrphanRadarRepo,
  type OrphanRadarRepo
} from "./repos/health/index.js";
export {
  SqliteClaimFormRepo,
  type ClaimFormRepo
} from "./repos/governance/index.js";
export {
  SqliteProposalRepo,
  isRetiredProposalDossier,
  isSynthesisCreateProposalDossier,
  type AcceptedMemoryUpdateInput,
  type AcceptedPathRelationGovernanceInput,
  type CreateProposalWithEventsIfAbsentResult,
  type PathRelationProposalPayload,
  type PendingProposalDedupeKey,
  type ProposalCreateInput,
  type ProposalResolutionEventInput,
  type ProposalRepo
} from "./repos/proposal/index.js";
export {
  SqliteHealthJournalRepo,
  type HealthJournalCreateInput,
  type HealthJournalQueryParams,
  type HealthJournalRepo
} from "./repos/health/index.js";

export {
  SqliteSlotRepo,
  type SlotRepo
} from "./repos/governance/index.js";

export {
  SqliteToolSpecRepo,
  type ToolSpecRepo
} from "./repos/tooling/index.js";
export {
  SqliteToolExecutionRecordRepo,
  type ToolExecutionRecordRepo
} from "./repos/tooling/index.js";
export {
  SqliteStrongRefRepo,
  type StrongRefRepo
} from "./repos/memory/index.js";
export {
  SqlitePathRelationRepo,
  PATH_RELATION_ACTIVE_LIST_HARD_CAP,
  type PathRelationListResult,
  type PathRelationPageOptions,
  type PathRelationRepo
} from "./repos/path/index.js";
export {
  SqliteSoftAssociationPathRepo,
  type SoftAssociationPathReadOptions
} from "./repos/path/index.js";
export {
  ADJACENT_PROBE_MIN_BYTES,
  SqliteFieldCausalUsageRepo,
  SqliteFieldDerivationJobRepo,
  SqliteFieldEraseBarrierRepo,
  SqliteFieldProjectionGenerationRepo,
  SqliteFieldProofEffectRepo,
  SqliteFieldSourceRecordRepo,
  SqliteFieldSourceSpanRepo,
  SqliteSourceHintReader,
  SqliteSourceRootRecallReader,
  generationFromRow,
  generationToRow,
  jobFromRow,
  resolveAnchorScopeClass,
  sourceRecordFromRow,
  sourceSpanFromRow,
  verifyEligibleAdjacentTarget,
  type FieldCausalUsageRepo,
  type FieldCausalUsageRow,
  type FieldDerivationJobRepo,
  type FieldDerivationJobRow,
  type FieldEraseBarrierRepo,
  type FieldEraseBarrierInput,
  type FieldEraseBarrierRow,
  type FieldProjectionPinRow,
  type FieldProjectionPointerRow,
  type FieldProjectionGenerationRepo,
  type FieldProjectionGenerationRow,
  type FieldProofEffectRepo,
  type FieldProofEffectRow,
  type FieldSourceRecordPage,
  type FieldSourceRecordPageOptions,
  type FieldSourceRecordRepo,
  type FieldSourceRecordRow,
  type FieldSourceSpanRepo,
  type FieldSourceSpanRow,
  type ContentCursor,
  type SourceRootHydratePage,
  type SourceRootKind,
  type SourceRootPage,
  type SourceRootPageInput,
  type SourceRootRow
} from "./repos/field/index.js";
export {
  assertRelationProjectionCurrent,
  digestRelationFormationEventSource,
  isLegacyPathIndexUnbound,
  isRelationProjectionReadable,
  SqliteRelationAssertionRepo,
  type RelationAssertionProjectionGeneration,
  type RelationAssertionRepo,
  type RelationFormationEventSource
} from "./repos/path/index.js";
export {
  SqliteTemporalPathProjectionReader,
  TemporalProjectionGenerationMissingError,
  type TemporalProjectionReadOptions
} from "./repos/path/index.js";
export {
  SqliteCoUsageCounterRepo,
  type CoUsageCounterIncrementInput,
  type CoUsageCounterRepo
} from "./repos/path/index.js";
export {
  SqliteEnrichPendingRepo,
  type EnrichPendingClaim,
  type EnrichPendingEnqueueInput,
  type EnrichPendingRepo
} from "./repos/garden/index.js";
export {
  SqliteSourceGroundingDeferQueueRepo,
  SOURCE_GROUNDING_DEFER_QUEUE_CAP,
  type SourceGroundingDeferEntry,
  type SourceGroundingDeferEnqueueResult,
  type SourceGroundingDeferQueueRepo,
  type SourceGroundingDeferStats
} from "./repos/garden/index.js";
export {
  SqlitePathPlasticityWatermarkRepo,
  type PathPlasticityWatermarkRecord,
  type PathPlasticityWatermarkRepo
} from "./repos/path/index.js";
export {
  SqliteBootstrappingRecordRepo,
  type BootstrappingRecordRepo
} from "./repos/runtime/index.js";
export {
  SqlitePathGraphSnapshotRepo,
  type PathGraphSnapshotRepo
} from "./repos/path/index.js";
export {
  SqliteExtensionDescriptorRepo,
  type ExtensionDescriptorRepo
} from "./repos/tooling/index.js";
export {
  SqliteWorkerRunRepo,
  type WorkerRunRepo
} from "./repos/runtime/index.js";
export {
  SqliteDeferredObligationRepo,
  type DeferredObligationRepo
} from "./repos/governance/index.js";
export {
  SqliteDirtyStateDossierRepo,
  type DirtyStateDossierRepo
} from "./repos/health/index.js";
export {
  SqliteConflictMatrixRepo,
  type ConflictMatrixRepo
} from "./repos/governance/index.js";

export {
  SqliteSurfaceIdentityRepo,
  type SurfaceIdentityRepo
} from "./repos/surface/index.js";

export {
  SqliteHealthIssueGroupRepo,
  type HealthIssueGroupRepo
} from "./repos/health/index.js";

export {
  SqliteSurfaceAnchorRepo,
  type SurfaceAnchorRepo
} from "./repos/surface/index.js";

export {
  SqliteSurfaceBindingRepo,
  type SurfaceBindingRecord,
  type SurfaceBindingRepo
} from "./repos/surface/index.js";

export {
  SqliteDriftLeaseRepo,
  type DriftLeaseRepo
} from "./repos/lease/index.js";

export {
  SqliteReconciliationLeaseRepo,
  SqliteClaimElectionLeaseRepo,
  type ReconciliationLease,
  type ReconciliationLeaseRepo
} from "./repos/lease/index.js";

export {
  SqliteCrossCuttingPermissionRepo,
  type CrossCuttingPermissionRecord,
  type CrossCuttingPermissionRepo
} from "./repos/surface/index.js";

export {
  SqliteProjectMappingAnchorRepo,
  type AcceptedBy,
  type ProjectMappingAnchorRecord,
  type ProjectMappingAnchorRepo
} from "./repos/surface/index.js";
export {
  SqliteGlobalMemoryRecallCacheRepo,
  type GlobalMemoryRecallCacheRecord,
  type GlobalMemoryRecallCacheRepo,
  type GlobalMemoryRecallClassification
} from "./repos/memory/index.js";
export { readBoundedEmbeddingIds, readBoundedEmbeddings, readUniqueEmbeddingProfile
} from "./repos/memory/reads/memory-embedding-bounded-read.js";
export {
  SqliteMemoryEmbeddingRepo,
  type MemoryEmbeddingRecord,
  type MemoryEmbeddingMetadata,
  type MemoryEmbeddingRepo
} from "./repos/memory/index.js";
export {
  SqliteMemoryHqRepo,
  type MemoryHqEvidenceRecord,
  type MemoryHqObservationRecord,
  type MemoryHqRecord,
  type MemoryHqRepo
} from "./repos/memory/index.js";
export {
  SqliteFileRepo,
  type FileRepo
} from "./repos/runtime/index.js";
export {
  SqliteConfigRepo,
  type ConfigRepo
} from "./repos/control/index.js";
export {
  SqliteTrustStateRepo,
  type TrustStateRepo
} from "./repos/control/index.js";
export { SqliteHandoffGapRepo } from "./repos/runtime/index.js";
export {
  createGardenBackgroundDataPorts,
  type GardenBackgroundDataPorts,
  type GardenDataPortFactoryOptions
} from "./repos/garden/index.js";
export {
  SqliteGardenTaskRepo,
  type GardenTaskBacklogCount,
  type GardenTaskKindBacklogCount,
  type GardenTaskClaimResult,
  type GardenTaskCompletionResult,
  type GardenTaskEnqueueInput,
  type GardenTaskEventInput,
  type GardenTaskEventPublisherPort,
  type GardenTaskExpiryInput,
  type GardenTaskReclaimInput,
  type GardenTaskRepoPort,
  type GardenTaskRow,
  type GardenTaskStatus,
  type GardenStatementSessionSources,
  type StatementSessionRoot,
  type HostSessionLedger,
  type HostSessionLedgerMessage,
  type HostSessionRound
} from "./repos/garden/index.js";

export { SqliteSemanticArtifactRepo } from "./repos/garden/semantic-artifact-repo.js";
export { initializeSemanticArtifactCandidateSchema, SEMANTIC_ARTIFACT_CANDIDATE_SCHEMA_REVISION } from "./repos/garden/semantic-artifact-schema.js";
export {
  SqliteIndexedRecallProjection,
  prepareIndexedRecallProjection
} from "./repos/garden/indexed-recall-projection.js";

export { SqliteRelationRecallReader, type RecallAssertionObservation, type RelationReadResult, RELATION_RECALL_INDEX_SQL } from "./repos/path/reads/relation-assertion/bounded-reader.js";

export { SqliteMemoryRecallReader } from "./repos/memory-entry/reads/bounded-recall-reader.js";
export { readBoundedActiveConstraints, type BoundedGovernancePathReader } from "./repos/governance/reads/bounded-active-constraints.js";

export { parseStoredCandidateMemorySignal } from "./repos/signal/signal-repo.js";

export { RETAINED_SOURCE_READ_RESERVATION } from "./repos/field/retained-source-chunks.js";
