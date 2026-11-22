import { createSourceSemanticPublication } from "../../field/source-semantic-publication.js";
import { createSourceReplacementAdmissionIntents, withSourceReplacementAdmissionRecovery } from "../../field/admission-checkpoint.js";
import type { AlayaDaemonRuntime } from "./daemon-runtime-types.js";
import { SqliteRelationRecallReader, SqliteSourceRootRecallReader } from "@do-soul/alaya-storage";
import type { MemoryEntry } from "@do-soul/alaya-protocol";
import { finalizeAlayaDaemonRuntime } from "./daemon-runtime-finalization.js";
import { createOptionalMemoryHqRepo } from "./daemon-runtime-support.js";
import { createReviewerIdentityBindingFromEnv } from "../../../mcp-memory/tool/daemon-handler.js";
import {
  createAuditedSourceAdmission,
  createAuditedSourceReplacement,
  fieldContractSha256,
  HqAnswerOverlapPairSource
} from "@do-soul/alaya-core";
import type { FinalizeDaemonRuntimeWiringInput } from "../../../index.js";
import { createDaemonHostSessionCapture, type HostSessionCapture } from "../../../garden/host-session/host-session-capture.js";
import { admitStatementSessionStructuralRelations } from "../../garden-wiring/session-structural-relations.js";
import { createStatementSessionExtractionReceipts } from "../../../garden/statement-session/statement-session-extraction-receipts.js";
import { createPrivacyEffectLookup } from "../../../mcp-memory/proposal/phases/privacy-hard-effect.js";

export async function finalizeDaemonRuntimeFromWiring(
  input: FinalizeDaemonRuntimeWiringInput
): Promise<AlayaDaemonRuntime> {
  const receiptTime = input.hostSessionReceiptTime;
  const hostSessionCapture = input.gardenTaskRepo === undefined ? undefined : createDaemonHostSessionCapture({
    stores: input.fieldComposition.stores, eventLogRepo: input.eventLogRepo, runtimeNotifier: input.runtimeNotifier,
    gardenTaskRepo: input.gardenTaskRepo, relationAssertionService: input.relationAssertionService,
    warn: input.warnLogger.warn,
    now: receiptTime === undefined ? () => new Date().toISOString() : () => receiptTime });
  const serviceExports = createDaemonServiceExports(input, hostSessionCapture);
  await serviceExports.fieldProjectionCheckpoint.refresh();
  return await finalizeAlayaDaemonRuntime({
    startupConfig: input.startupConfig,
    requestProtection: input.requestProtection,
    runtimeNotifier: input.runtimeNotifier,
    startupSteps: input.startupSteps,
    bootstrapMcpToolingInput: createBootstrapMcpToolingInput(input),
    attachSurfaceRegistrarInput: createAttachSurfaceRegistrarInput(input),
    mcpMemoryToolHandlerInput: createMcpMemoryToolHandlerInput(input, hostSessionCapture),
    appInput: createDaemonAppInput(input),
    lifecycleControlsInput: createLifecycleControlsInput(input),
    serviceExports
  });
}

function createBootstrapMcpToolingInput(input: FinalizeDaemonRuntimeWiringInput) {
  return {
    eventLogRepo: input.eventLogRepo,
    eventPublisher: input.eventPublisher,
    extensionDescriptorRepo: input.extensionDescriptorRepo,
    now: () => new Date().toISOString(),
    runtimeNotifier: input.runtimeNotifier,
    toolSpecService: input.toolSpecService,
    warnLogger: input.warnLogger
  };
}

function createAttachSurfaceRegistrarInput(input: FinalizeDaemonRuntimeWiringInput) {
  return {
    surfaceService: input.surfaceService,
    warn: input.warnLogger.warn
  };
}

function createMcpMemoryToolHandlerInput(input: FinalizeDaemonRuntimeWiringInput,
  hostSessionCapture: HostSessionCapture | undefined) {
  return {
    ...(input.sourceSemanticInterpretationClock === undefined ? {} : { sourceSemanticInterpretationClock: input.sourceSemanticInterpretationClock }),
    reviewerIdentityBinding: createReviewerIdentityBindingFromEnv(input.effectiveEnv),
    zeroDayToolAccess: input.zeroDaySecurityLayer,
    recallService: input.recallService,
    memoryService: input.memoryService,
    dynamicsService: {
      emitKarmaEvent: (emitInput: Parameters<typeof input.dynamicsService.emitKarmaEvent>[0]) =>
        input.dynamicsService.emitKarmaEvent(emitInput),
      emitKarmaEventInCurrentTransaction: (
        emitInput: Parameters<typeof input.dynamicsService.emitKarmaEventInCurrentTransaction>[0]
      ) => input.dynamicsService.emitKarmaEventInCurrentTransaction(emitInput)
    },
    memoryEntryRepo: input.memoryEntryRepo,
    evidenceService: input.evidenceService,
    fieldSource: new SqliteSourceRootRecallReader(input.fieldComposition.fieldRepos.records, input.evidenceCapsuleRepo,
      new SqliteRelationRecallReader(input.eventLogRepo.getStorageConnectionIdentity())),
    ...(hostSessionCapture === undefined ? {} : { hostSessionCapture }),
    objectAnchorGate: input.pathRelationProposalService,
    synthesisEvidenceReader: createSynthesisEvidenceReader(input),
    synthesisMemberResolver: createSynthesisMemberResolver(input),
    signalService: input.signalService,
    postTurnSignalReceiver: input.signalService,
    statementSessionCompletion: {
      receipts: createStatementSessionExtractionReceipts(input.eventLogRepo, input.eventPublisher),
      admitRelations: (evt: Readonly<{ workspaceId: string; runId: string }>) => admitStatementSessionStructuralRelations({
        database: input.eventLogRepo.getStorageConnectionIdentity(),
        assertionService: input.relationAssertionService,
        ...evt,
        ...(input.hostSessionReceiptTime === undefined ? {} : { admittedAt: input.hostSessionReceiptTime }),
        warn: input.warnLogger.warn
      })
    },
    graphExploreService: input.graphExploreService,
    edgeProposalService: input.edgeProposalService,
    graphEdgePort: input.graphEdgePort,
    sessionOverrideService: input.sessionOverrideService,
    trustStateRecorder: input.trustStateRecorder,
    eventPublisher: input.eventPublisher,
    asyncSideEffectAudit: { eventLogRepo: input.eventLogRepo, runtimeNotifier: input.runtimeNotifier },
    ...(input.gardenTaskRepo === undefined ? {} : { gardenTaskRepo: input.gardenTaskRepo }),
    edgeVerdictApplier: {
      applyVerdict: (verdictInput: Parameters<typeof input.edgeAutoProducerService.applyVerdict>[0]) =>
        input.edgeAutoProducerService.applyVerdict(verdictInput)
    },
    eventLogRepo: input.eventLogRepo,
    proposalRepo: input.proposalRepo,
    privacyErasePort: input.fieldComposition.fieldRepos.erase,
    privacyEffectDecisionStore: {
      transactionScope: input.fieldComposition.fieldRepos.erase.transactionScope,
      store: input.fieldComposition.effectDecisionStore,
      lookup: createPrivacyEffectLookup(input.fieldComposition.fieldRepos.erase)
    },
    runtimeNotifier: input.runtimeNotifier,
    resolutionService: input.resolutionService,
    claimSourceReader: createClaimSourceReader(input),
    causalUsagePort: input.fieldComposition.usagePort,
    ...(input.recallReadWorkerClient?.sourceSemanticsPort === undefined
      ? {}
      : { sourceSemanticsPort: input.recallReadWorkerClient.sourceSemanticsPort }),
    sourceSemanticPublication: createSourceSemanticPublication(input)
  };
}

function createSynthesisEvidenceReader(input: FinalizeDaemonRuntimeWiringInput) {
  return {
    findGistById: async (evidenceId: string, scopedWorkspaceId: string) => {
      const evidence = await input.evidenceService.findByIdScoped(evidenceId, scopedWorkspaceId);
      return evidence === null ? null : evidence.gist;
    }
  };
}

export function createSynthesisMemberResolver(input: {
  readonly memoryEntryRepo: {
    findByEvidenceRefs(workspaceId: string, evidenceRefs: readonly string[]):
      Promise<readonly Readonly<Pick<MemoryEntry, "object_id" | "evidence_refs">>[]>;
  };
}) {
  return {
    findMemberObjectIdsByEvidenceRefs: async (
      scopedWorkspaceId: string,
      evidenceRefs: readonly string[]
    ) => {
      const capsuleEvidence = new Set(evidenceRefs);
      const members = await input.memoryEntryRepo.findByEvidenceRefs(scopedWorkspaceId, evidenceRefs);
      return members
        .filter((member: { readonly evidence_refs: readonly string[] }) =>
          member.evidence_refs.every((ref: string) => capsuleEvidence.has(ref))
        )
        .map((member: { readonly object_id: string }) => member.object_id);
    }
  };
}

function createClaimSourceReader(input: FinalizeDaemonRuntimeWiringInput) {
  return {
    findSourceObjectRefs: async (targetObjectId: string, workspaceId: string) => {
      const claim = await input.claimService.findByIdScoped(targetObjectId, workspaceId);
      return claim === null ? null : claim.source_object_refs;
    }
  };
}

function createDaemonAppInput(input: FinalizeDaemonRuntimeWiringInput) {
  return {
    ...createDaemonAppEnvironmentInput(input),
    ...createDaemonAppServiceInput(input)
  };
}

function createDaemonAppEnvironmentInput(input: FinalizeDaemonRuntimeWiringInput) {
  return {
    requestProtection: input.requestProtection,
    remoteDaemonOptInEnabled: input.remoteDaemonOptInEnabled,
    principalCodingEngineAvailable: input.principalCodingAvailability.available,
    repoRoot: input.repoRoot,
    filesDirectory: input.filesDirectory,
    env: input.effectiveEnv,
    listServerHardConstraints: input.listServerHardConstraints,
    warn: input.warnLogger.warn,
    probeDatabase: () => {
      try {
        input.database.connection.prepare("SELECT 1").get();
        return true;
      } catch {
        return false;
      }
    }
  };
}

function createDaemonAppServiceInput(input: FinalizeDaemonRuntimeWiringInput) {
  return {
    workspaceService: input.securedWorkspaceService,
    engineBindingService: input.engineBindingService,
    workspaceGitBindingRepo: input.workspaceRepo,
    runService: input.runService,
    workerRunRepo: input.workerRunRepo,
    toolExecutionRecordRepo: input.toolExecutionRecordRepo,
    securityStatusService: input.securityStatusService,
    embeddingStatusService: input.embeddingStatusService,
    conversationService: input.conversationService,
    runHotStateService: input.runHotStateService,
    eventLogRepo: input.eventLogRepo,
    governanceLeaseService: input.governanceLeaseService,
    sessionOverrideService: input.sessionOverrideService,
    budgetBankruptcyService: input.budgetBankruptcyService,
    signalService: input.signalService,
    evidenceService: input.evidenceService,
    gardenBacklogTelemetryService: input.gardenBacklogTelemetryService,
    memoryService: input.memoryService,
    greenService: input.greenService,
    healthJournalService: input.healthJournalService,
    configService: input.configService,
    environmentStatusService: input.environmentStatusService,
    slotService: input.slotService,
    arbitrationService: input.arbitrationService,
    recallService: input.recallService,
    recallUtilizationService: input.recallUtilizationService,
    singleUsedAnchorEmitter: input.singleUsedAnchorEmitter,
    deliveryAnchorReader: input.deliveryAnchorReader,
    taskSurfaceBuilder: input.taskSurfaceBuilder,
    synthesisService: input.synthesisService,
    claimService: input.claimService,
    proposalService: input.proposalService,
    proposalRepo: input.proposalRepo,
    healthIssueGroupRepo: input.healthIssueGroupRepo,
    fileRepo: input.fileRepo,
    runtimeNotifier: input.runtimeNotifier,
    topologyAuditService: input.topologyAuditService,
    graphExploreService: input.graphExploreService,
    topologyService: input.topologyService,
    soulApprovalService: input.soulApprovalService,
    soulGraphService: input.soulGraphService,
    graphContractService: input.graphContractService,
    projectMappingService: input.projectMappingService,
    globalMemoryService: input.globalMemoryService
  };
}

function createLifecycleControlsInput(input: FinalizeDaemonRuntimeWiringInput) {
  return {
    env: input.effectiveEnv,
    warnLogger: input.warnLogger,
    gardenBacklogTelemetryService: input.gardenBacklogTelemetryService,
    gardenRuntime: input.gardenRuntime,
    securityStatusService: input.securityStatusService,
    requestProtection: input.requestProtection,
    database: input.database,
    temporalRuntimeLease: input.temporalRuntimeLease,
    recallReadWorkerClient: input.recallReadWorkerClient,
    closeEmbeddingProvider: input.closeEmbeddingProvider,
    closeSignalService: () => input.signalService.close(),
    sourceIndexProducer: input.sourceIndexProducer,
    intervalsToClear: [input.pathRelationEvictionTimer]
  };
}

function createMemoryHqExports(input: FinalizeDaemonRuntimeWiringInput) {
  const hqRepo = createOptionalMemoryHqRepo(input.database);
  return hqRepo === null ? {} : {
    answersWithPairSource: new HqAnswerOverlapPairSource(hqRepo),
    memoryHqWriter: hqRepo
  };
}

function createDaemonServiceExports(input: FinalizeDaemonRuntimeWiringInput,
  hostSessionCapture: HostSessionCapture | undefined) {
  const admissionIntents = createSourceReplacementAdmissionIntents(input.eventLogRepo.getStorageConnectionIdentity());
  const sourceRecordReplacement = createAuditedSourceReplacement({
    sha256: fieldContractSha256, stores: input.fieldComposition.stores,
    auditHistory: input.eventLogRepo, runtimeNotifier: input.runtimeNotifier, admissionIntents
  });
  return {
    ...(hostSessionCapture === undefined ? {} : { hostSessionCapture }),
    sourceRecordAdmission: createAuditedSourceAdmission({
      sha256: fieldContractSha256,
      stores: input.fieldComposition.stores,
      eventLogRepo: input.eventLogRepo,
      runtimeNotifier: input.runtimeNotifier
    }),
    sourceRecordReplacement,
    environmentStatusService: input.environmentStatusService,
    embeddingStatusService: input.embeddingStatusService,
    embeddingProviderWarmup: input.embeddingProviderWarmup,
    getEmbeddingProviderDimensions: input.getEmbeddingProviderDimensions,
    bindMemoryEmbeddingProfile: input.bindMemoryEmbeddingProfile,
    ...(input.embeddingRecallService === undefined
      ? {}
      : { embeddingRecallService: input.embeddingRecallService }),
    ...createMemoryHqExports(input),
    graphHealthService: input.graphHealthService,
    configService: input.configService,
    recallService: input.recallService,
    signalService: input.signalService,
    synthesisService: input.synthesisService,
    pathRelationProposalService: input.pathRelationProposalService,
    relationAssertionService: input.relationAssertionService,
    relationAssertionAdmissionPort: input.relationAssertionAdmissionPort,
    relationProjectionCheckpoint: input.relationProjectionCheckpoint,
    fieldProjectionCheckpoint: withSourceReplacementAdmissionRecovery(
      input.fieldComposition.fieldProjectionCheckpoint, sourceRecordReplacement, admissionIntents),
    recallUtilizationService: input.recallUtilizationService,
    reconciliationBasisStatus: input.reconciliationBasisStatus,
    runService: input.runService,
    trustStateRecorder: input.trustStateRecorder,
    workspaceService: input.securedWorkspaceService,
    principalCodingEngineAvailable: input.principalCodingAvailability.available,
    gardenRuntime: input.gardenRuntime,
    initialGardenLastPassAt: input.initialGardenLastPassAt,
    gardenTaskRepo: input.gardenTaskRepo
  };
}
