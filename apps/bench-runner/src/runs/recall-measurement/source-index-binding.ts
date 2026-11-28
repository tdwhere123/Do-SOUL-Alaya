import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import BetterSqlite3 from "better-sqlite3";
import { sqliteHostFilename } from "@do-soul/alaya-storage/sqlite/open-sqlite-connection";
import { z } from "zod";
import { AlayaError, canonicalJson,
  sourceIndexConfigurationId, sourceIndexGenerationId, sourceIndexProfileId, sourceIndexGenerationCanServeQueries,
  SourceIndexProfileSchema,
  type SourceSemanticResourceBudget } from "@do-soul/alaya-protocol";
import { fieldContractSha256 } from "@do-soul/alaya-core";
import { StorageDatabase, SqliteSourceIndexRepository } from "@do-soul/alaya-storage";
import { startBenchDaemon, type BenchDaemonHandle } from "../../harness/daemon.js";
import { runBenchDaemonOperation, refuseBenchWorkAfterCancel, currentBenchScope,
  trackBenchBody, removeDataDirWhenBenchDaemonCancelled } from "../../harness/daemon-task.js";
import { canonicalPath, canonicalPathsOverlap } from "../fs/opened-contained-path.js";
import { restoreSnapshotToDataDir, checkpointAndCopyBenchDb } from "../snapshot/materialize.js";
import { hashRegularFileNoFollow } from "../snapshot/bound-file.js";
import { SemanticChainConfigSchema, assertChainSnapshot, chainIdentity, readChainArtifact,
  writeChainArtifact, writeChainJson, type SemanticChainConfig } from "./contract.js";
import { CachedLocalSourceExecutionSchema, IndexBindingSchema } from "./source-index-binding-schema.js";
import { MemoryEmbeddingProfileSchema, captureMemoryEmbeddingProfile, matchesMemoryEmbeddingProfile, memorySelection,
  type MemoryEmbeddingProfile } from "./memory-embedding-profile.js";
import { semanticChainCacheInputPaths } from "./inputs.js";
import { idleSetupReceipt, parseSetupAllowance, runBoundedSourceIndexPasses, SETUP_RESOURCE_ZERO, SETUP_DIAGNOSTIC_ZERO,
  type CapturedAllowance, type SemanticChainSourceSetupAllowance, type SourceIndexSetupReceipt, type SourceIndexSetupRun } from
  "./source-index-preparation-passes.js";
import { runSourceIndexLexicalPreparation, type SourceIndexLexicalPreparationReport } from "./source-index-lexical-preparation.js";

const Digest = z.string().regex(/^[a-f0-9]{64}$/u);

/** Metadata alone is diagnostic. With a budget, the query reader owns epoch/active eligibility;
 * this chain additionally requires complete captured coverage, not the product's partial-index mode. */
export function inspectSemanticChainSourceIndex(filename: string, workspace: string, budget?: SourceSemanticResourceBudget) {
  const connection = new BetterSqlite3(sqliteHostFilename(filename), { readonly: true, fileMustExist: true });
  try {
    const repository = new SqliteSourceIndexRepository(new StorageDatabase(filename, connection), fieldContractSha256);
    return connection.transaction(() => {
      const state = repository.state(workspace);
      const generation = "selection" in state && state.active_generation_id !== null
        ? repository.generation(workspace, state.active_generation_id) : null;
      const query = budget === undefined ? null : repository.readVectorCandidates(workspace, null, 1, budget);
      const inspection = query === null ? null : { state: query.state, resources: query.resources };
      if (!("selection" in state) || state.active_generation_id === null || generation === null ||
          !sourceIndexGenerationCanServeQueries(generation.status)) {
        return { status: state.status, index: null, inspection, complete: false };
      }
      const selection = state.selection, profile = selection.configuration.profile;
      const index = IndexBindingSchema.parse({ configuration: selection.configuration, config_id: selection.config_id,
        profile_id: selection.profile_id, selection_revision: selection.selection_revision,
        generation_id: generation.generation_id, source_epoch: generation.source_epoch, status: generation.status,
        enumeration_complete: generation.enumeration_complete, target_count: generation.target_count,
        completed_count: generation.completed_count });
      const eligible = query?.state;
      const complete = eligible !== undefined && (eligible.status === "ready" || eligible.status === "valid_empty") &&
        eligible.binding.generation_id === generation.generation_id && eligible.binding.source_epoch === generation.source_epoch &&
        eligible.binding.config_id === selection.config_id && eligible.binding.profile_id === selection.profile_id &&
        eligible.binding.selection_revision === selection.selection_revision && eligible.binding.dimensions === profile.dimensions &&
        canonicalJson(generation.selection) === canonicalJson(selection) && generation.status === eligible.status &&
        sourceIndexProfileId(profile, fieldContractSha256) === selection.profile_id &&
        sourceIndexConfigurationId(selection.configuration, fieldContractSha256) === selection.config_id &&
        sourceIndexGenerationId(selection, generation.source_epoch, fieldContractSha256) === generation.generation_id &&
        generation.enumeration_complete && generation.completed_count === generation.target_count &&
        (eligible.status === "valid_empty" ? generation.target_count === 0 : generation.target_count > 0);
      return { status: state.status, index, inspection, complete };
    })();
  } finally { connection.close(); }
}

export function assertSemanticChainSourceIndex(config: SemanticChainConfig, filename = config.consumer_snapshot_path ?? config.snapshot_path): void {
  const binding = config.source_index;
  if (binding === undefined) return;
  verifySemanticChainSourceIndexReport(config, readChainArtifact(binding.preparation_path), filename);
}

export function verifySemanticChainSourceIndexReport(
  config: SemanticChainConfig,
  report: unknown,
  filename = config.consumer_snapshot_path ?? config.snapshot_path
): void {
  const binding = config.source_index;
  if (binding === undefined) return;
  if (report === undefined || chainIdentity(report) !== binding.preparation_identity) {
    throw new AlayaError("CONFLICT", "Source preparation receipt changed");
  }
  const observed = inspectSemanticChainSourceIndex(filename, config.workspace_id, config.budget);
  const retained = z.object({ contract: z.literal("semantic-chain-source-preparation-v1"),
    execution: CachedLocalSourceExecutionSchema, snapshot_path: z.string(), snapshot_sha256: Digest,
    workspace_id: z.string(), index: IndexBindingSchema.nullable(),
    memory_readiness: z.object({ status: z.enum(["ready", "failed", "not_requested"]), dimensions: z.number().int().positive().nullable() }).optional(),
    memory_profile: MemoryEmbeddingProfileSchema.optional(),
    setup: z.object({ status: z.literal("settled"), binding: z.object({ status: z.literal("ready"),
      profile_id: z.string(), profile: SourceIndexProfileSchema }).passthrough() }).passthrough()
  }).passthrough().parse(report);
  const selectedMemory = memorySelection(binding);
  if (retained.snapshot_path !== config.snapshot_path || retained.snapshot_sha256 !== config.snapshot_sha256 ||
      retained.workspace_id !== config.workspace_id || canonicalJson(retained.execution) !== canonicalJson({
        cache_root: binding.cache_root, model_id: binding.model_id,
        ...(binding.source_scope === undefined ? {} : { source_scope: binding.source_scope }),
        ...(binding.artifact_digest === undefined ? {} : { artifact_digest: binding.artifact_digest }),
        ...(binding.memory === undefined ? {} : { memory: binding.memory }),
        ...(binding.memory_warmup === undefined ? {} : { memory_warmup: binding.memory_warmup }),
        ...(binding.representation === undefined ? {} : { representation: binding.representation }),
        ...(binding.windowing === undefined ? {} : { windowing: binding.windowing }),
        ...(binding.lexical === undefined ? {} : { lexical: binding.lexical }) }) ||
      (binding.windowing ?? "utf8-byte-windows.v1") !== binding.index.configuration.profile.windowing ||
      canonicalJson(binding.representation ?? null) !== canonicalJson(binding.index.configuration.profile.representation ?? null) ||
      canonicalJson(retained.index) !== canonicalJson(binding.index) || !observed.complete ||
      retained.setup.binding.profile_id !== binding.index.profile_id ||
      canonicalJson(retained.setup.binding.profile) !== canonicalJson(binding.index.configuration.profile) ||
      (binding.memory_warmup === "eager" && (retained.memory_readiness?.status !== "ready" || retained.memory_readiness.dimensions === null)) ||
      (selectedMemory !== undefined && (retained.memory_profile === undefined ||
        !matchesMemoryEmbeddingProfile(retained.memory_profile, selectedMemory, retained.memory_readiness?.dimensions ?? null))) ||
      (binding.artifact_digest !== undefined && binding.index.configuration.profile.artifact_digest !== binding.artifact_digest) ||
      binding.index.configuration.profile.provider_kind !== "local_onnx" ||
      binding.index.configuration.profile.model_id !== binding.model_id ||
      canonicalJson(observed.index) !== canonicalJson(binding.index)) {
    throw new AlayaError("CONFLICT", "Source execution does not bind the sealed active generation");
  }
}

type SourceIndexPreparationBase = {
  execution: z.infer<typeof CachedLocalSourceExecutionSchema>;
  memory_readiness?: { status: "ready" | "failed" | "not_requested"; dimensions: number | null };
  memory_profile?: MemoryEmbeddingProfile;
  lexical_preparation?: SourceIndexLexicalPreparationReport;
  setup: SourceIndexSetupReceipt;
  setup_passes: number;
  setup_resources: { work: number; native_bytes: number; model_inputs: number; input_bytes: number };
  setup_diagnostics: typeof SETUP_DIAGNOSTIC_ZERO;
  setup_stop_reason: string;
  setup_allowance: CapturedAllowance;
  setup_history: SourceIndexSetupRun["history"];
  setup_elapsed_ms: number;
  setup_clock: "monotonic_entry_through_awaited_cleanup_before_publication";
};
type SourceIndexPreparationFailure = {
  config: null;
  report: SourceIndexPreparationBase & { contract: "semantic-chain-source-preparation-failure-v1"; reason: string };
};
type SourceIndexPreparationSuccess = {
  config: SemanticChainConfig;
  report: SourceIndexPreparationBase & {
    contract: "semantic-chain-source-preparation-v1";
    label: "explicit_normal_producer_diagnostic";
    input_snapshot_path: string;
    input_snapshot_sha256: string;
    implementation_revision: string;
    workspace_id: string;
    index_status: ReturnType<typeof inspectSemanticChainSourceIndex>["status"];
    index: ReturnType<typeof inspectSemanticChainSourceIndex>["index"];
    inspection: ReturnType<typeof inspectSemanticChainSourceIndex>["inspection"];
    before_inspection: ReturnType<typeof inspectSemanticChainSourceIndex>["inspection"];
    admission: "reused_complete" | "prepared_complete";
    snapshot_path: string;
    snapshot_sha256: string;
  };
};

/** Explicit diagnostic setup using the normal producer, not a benchmark index implementation.
 * Default/omitted setup allowance is one constructor-capped pass. An explicit allowance may repeat
 * runSourceIndexPass in-call on the same daemon/producer/DB. Failed/partial setup is retained without
 * an enabled config. The optional live consumer shares the same client; it cannot change the sealed snapshot.
 */
export async function prepareSemanticChainSourceIndex(value: unknown, executionValue: unknown, rootValue: string,
  consume?: (config: SemanticChainConfig, daemon: BenchDaemonHandle) => Promise<void>,
  setupAllowance?: SemanticChainSourceSetupAllowance
): Promise<SourceIndexPreparationFailure | SourceIndexPreparationSuccess> {
  // Capture the mutable caller allocation synchronously, before any await or native startup.
  const allowance = parseSetupAllowance(setupAllowance);
  const started = performance.now();
  const expired = () => allowance.softElapsedMs !== undefined && performance.now() - started >= allowance.softElapsedMs;
  const config = SemanticChainConfigSchema.parse(value);
  const execution = CachedLocalSourceExecutionSchema.parse(executionValue);
  if (allowance.lexicalPreparation !== undefined && execution.lexical === undefined) {
    throw new AlayaError("VALIDATION", "Source lexical allocation requires an explicit lexical representation");
  }
  if (config.source_index !== undefined) throw new AlayaError("CONFLICT", "Source setup requires an unbound input snapshot");
  if (config.consumer_revision !== undefined) throw new AlayaError("CONFLICT", "Source setup cannot run as a recall-only consumer");
  assertChainSnapshot(config);
  const root = resolve(rootValue);
  // Setup also protects the configured default C root when per-key C owners are present.
  const inputs = [config.snapshot_path, ...semanticChainCacheInputPaths({ config: { ...config, source_index: execution } }),
    ...(config.correspondence_cache_owners === undefined ? [] : [config.correspondence_cache_root])];
  for (const input of inputs) {
    if (canonicalPathsOverlap(canonicalPath(root), canonicalPath(input))) {
      throw new AlayaError("CONFLICT", "Source setup output overlaps an input or model cache");
    }
  }
  if (existsSync(root)) throw new AlayaError("CONFLICT", "Source setup requires a fresh execution root");
  let owningSignal: AbortSignal | undefined;
  const result = await runBenchDaemonOperation<SourceIndexPreparationFailure | SourceIndexPreparationSuccess>(async () => {
    mkdirSync(root, { recursive: true });
    if (expired()) return retainedSoftDeadline(execution, idleDeadlineRun(), allowance, performance.now() - started);
    const directory = mkdtempSync(join(root, "source-runtime-"));
    let daemon: BenchDaemonHandle | undefined;
    try {
      restoreSnapshotToDataDir({ snapshotDbPath: config.snapshot_path, expectedSha256: config.snapshot_sha256, dataDirRoot: directory });
      if (expired()) return retainedSoftDeadline(execution, idleDeadlineRun(), allowance, performance.now() - started);
      daemon = await startBenchDaemon({ dataDirRoot: directory, workspaceId: config.workspace_id, runId: config.run_id,
        embeddingMode: "env", embeddingProviderKind: "local_onnx",
        cachedLocalEmbedding: execution.source_scope === "separate" ? execution.memory! : execution,
        ...(execution.source_scope === "separate" ? { cachedLocalSourceEmbedding: execution } : {}),
        embeddingStartupProbe: execution.memory_warmup ?? "omit",
        ...(allowance.producerPassLimits === undefined ? {} : { sourceIndexProducerLimits: allowance.producerPassLimits }),
        sourceSemanticInterpretationClock: config.interpretation_clock, fieldProjectionAdmissionMode: "explicit_checkpoint" });
      removeDataDirWhenBenchDaemonCancelled(directory);
      const scope = currentBenchScope();
      if (scope === undefined) throw new AlayaError("CANCELLED", "Source setup has no owning scope");
      owningSignal = scope.signal;
      const live = daemon;
      return await trackBenchBody(scope, () => prepareLiveSourceIndex({ live, config, execution, allowance,
        filename: join(directory, "alaya.db"), root, expired, started, consume }));
    } finally {
      await daemon?.shutdown();
      rmSync(directory, { recursive: true, force: true });
    }
  });
  refuseBenchWorkAfterCancel();
  if (owningSignal?.aborted) throw new AlayaError("CANCELLED", "Source setup was cancelled before publication");
  if (expired()) {
    const report = retainedSoftDeadline(execution, setupRunFrom(result.report), allowance, performance.now() - started,
      result.report.memory_readiness, result.report.memory_profile, result.report.lexical_preparation).report;
    writeChainArtifact(join(root, "preparation.json"), report);
    return { config: null, report };
  }
  result.report.setup_elapsed_ms = performance.now() - started;
  writeChainArtifact(join(root, "preparation.json"), result.report);
  if (result.config === null) return result;
  const prepared = bindPreparation(config, result.report, join(root, "preparation.json"));
  assertChainSnapshot(prepared);
  refuseBenchWorkAfterCancel();
  // Publication is synchronous; a frozen success receipt is not rewritten if the clock expires here.
  if (expired()) return retainedSoftDeadline(execution, setupRunFrom(result.report), allowance, performance.now() - started,
    result.report.memory_readiness, result.report.memory_profile, result.report.lexical_preparation);
  writeChainJson(join(root, "chain-config.json"), prepared);
  return { config: prepared, report: result.report };
}

async function prepareLiveSourceIndex(input: {
  live: BenchDaemonHandle; config: SemanticChainConfig; execution: z.infer<typeof CachedLocalSourceExecutionSchema>;
  allowance: CapturedAllowance; filename: string; root: string; expired: () => boolean; started: number;
  consume?: (config: SemanticChainConfig, daemon: BenchDaemonHandle) => Promise<void>;
}): Promise<SourceIndexPreparationFailure | SourceIndexPreparationSuccess> {
  const { live, config, execution, allowance, filename, root, expired, started, consume } = input;
  if (live.runtime.runSourceIndexPass === undefined) throw new AlayaError("UNAVAILABLE", "Source producer preparation is unwired");
  const memoryReadiness = execution.memory_warmup === "eager" ? { status: await live.runtime.services.embeddingProviderWarmup,
    dimensions: live.runtime.services.getEmbeddingProviderDimensions() } : undefined;
  if (memoryReadiness !== undefined && (memoryReadiness.status !== "ready" || memoryReadiness.dimensions === null)) {
    return { config: null, report: { contract: "semantic-chain-source-preparation-failure-v1", execution,
      reason: "memory_provider_not_ready", memory_readiness: memoryReadiness,
      ...setupReport({ ...idleDeadlineRun(), setup: idleSetupReceipt("memory_provider_not_ready"), stop_reason: "memory_provider_not_ready" }, allowance, performance.now() - started) } };
  }
  const selectedMemory = memorySelection(execution);
  const memoryProfile = selectedMemory === undefined ? undefined : await captureMemoryEmbeddingProfile(live);
  if (memoryProfile !== undefined && selectedMemory !== undefined && !matchesMemoryEmbeddingProfile(memoryProfile, selectedMemory, memoryReadiness?.dimensions ?? null)) {
    const reason = memoryProfile.status === "ready" ? "memory_artifact_mismatch" : "memory_profile_unavailable";
    return { config: null, report: { contract: "semantic-chain-source-preparation-failure-v1", execution,
      reason, memory_profile: memoryProfile,
      ...(memoryReadiness === undefined ? {} : { memory_readiness: memoryReadiness }),
      ...setupReport({ ...idleDeadlineRun(), setup: idleSetupReceipt(reason), stop_reason: reason }, allowance, performance.now() - started) } };
  }
  const before = inspectSemanticChainSourceIndex(filename, config.workspace_id, config.budget);
  const run = await runBoundedSourceIndexPasses(live, allowance, filename, config.workspace_id, root, expired, execution.representation, execution.windowing, execution.artifact_digest);
  refuseBenchWorkAfterCancel();
  let lexical: SourceIndexLexicalPreparationReport | undefined;
  const failure = (reason: string): SourceIndexPreparationFailure => ({ config: null, report: {
    contract: "semantic-chain-source-preparation-failure-v1", execution, reason,
    ...(lexical === undefined ? {} : { lexical_preparation: lexical }),
    ...(memoryReadiness === undefined ? {} : { memory_readiness: memoryReadiness }),
    ...(memoryProfile === undefined ? {} : { memory_profile: memoryProfile }),
    ...setupReport(run, allowance, performance.now() - started) } });
  // No scheduling was started. Refused/incomplete work and native uncertainty cannot authorize a checkpoint.
  const setup = run.setup, binding = setup.binding;
  if (expired()) return failure("setup_soft_deadline");
  if (run.stop_reason === "source_artifact_mismatch") return failure(run.stop_reason);
  if (setup.status !== "settled" || binding.status !== "ready") return failure(setup.reason);
  if (run.stop_reason !== "settled") return failure(run.stop_reason);
  if (execution.lexical !== undefined) {
    lexical = await runSourceIndexLexicalPreparation({ live, workspace: config.workspace_id, representation: execution.lexical,
      maxPasses: allowance.maxPasses, expired, root, allocation: allowance.lexicalPreparation });
    refuseBenchWorkAfterCancel();
    if (lexical.stop_reason !== "ready") return failure(lexical.stop_reason);
  }
  const usable = (observed: ReturnType<typeof inspectSemanticChainSourceIndex>) =>
    observed.complete && observed.index !== null && binding.profile_id === observed.index.profile_id &&
    binding.profile.provider_kind === "local_onnx" && binding.profile.model_id === execution.model_id &&
    (execution.artifact_digest === undefined || binding.profile.artifact_digest === execution.artifact_digest) &&
    canonicalJson(binding.profile.representation ?? null) === canonicalJson(execution.representation ?? null) &&
    (execution.windowing === undefined || binding.profile.windowing === execution.windowing) &&
    canonicalJson(binding.profile) === canonicalJson(observed.index.configuration.profile);
  const candidate = inspectSemanticChainSourceIndex(filename, config.workspace_id, config.budget);
  if (!usable(candidate)) return failure(candidate.complete ? "source_profile_mismatch" : "source_index_incomplete");
  if (expired()) return failure("setup_soft_deadline");
  await live.checkpointFieldProjection();
  refuseBenchWorkAfterCancel();
  if (expired()) return failure("setup_soft_deadline");
  const snapshotPath = join(root, "source-index.sqlite");
  checkpointAndCopyBenchDb(filename, snapshotPath, { keepLiveConnection: true });
  const observed = inspectSemanticChainSourceIndex(snapshotPath, config.workspace_id, config.budget);
  if (!usable(observed)) return failure("sealed_source_index_changed");
  if (expired()) return failure("setup_soft_deadline");
  const reuse = before.complete && canonicalJson(before.index) === canonicalJson(observed.index);
  const report: SourceIndexPreparationSuccess["report"] = {
    contract: "semantic-chain-source-preparation-v1", label: "explicit_normal_producer_diagnostic",
    input_snapshot_path: config.snapshot_path, input_snapshot_sha256: config.snapshot_sha256,
    implementation_revision: config.implementation_revision, workspace_id: config.workspace_id,
    // Persist the producer's resolved choice. Omission on archived bindings still
    // means their historical raw windows; new receipts never depend on a default.
    execution: { ...execution, windowing: binding.profile.windowing },
    ...(lexical === undefined ? {} : { lexical_preparation: lexical }),
    ...(memoryReadiness === undefined ? {} : { memory_readiness: memoryReadiness }),
    ...(memoryProfile === undefined ? {} : { memory_profile: memoryProfile }),
    ...setupReport(run, allowance, performance.now() - started), index_status: observed.status, index: observed.index,
    inspection: observed.inspection, before_inspection: before.inspection, admission: reuse ? "reused_complete" : "prepared_complete",
    snapshot_path: snapshotPath, snapshot_sha256: hashRegularFileNoFollow(snapshotPath) };
  // The optional live consumer gets a separate provisional receipt. External publication follows cleanup.
  if (consume !== undefined) {
    const path = join(root, "live-preparation.json"), provisional = { ...report, preparation_state: "live_before_cleanup" };
    writeChainArtifact(path, provisional);
    const liveConfig = bindPreparation(config, provisional, path);
    assertChainSnapshot(liveConfig);
    await consume(liveConfig, live);
    refuseBenchWorkAfterCancel();
  }
  return { config: bindPreparation(config, report, join(root, "preparation.json")), report };
}

function bindPreparation(config: SemanticChainConfig,
  report: SourceIndexPreparationSuccess["report"] | (SourceIndexPreparationSuccess["report"] & { preparation_state: string }), path: string) {
  return SemanticChainConfigSchema.parse({ ...config, snapshot_path: report.snapshot_path,
    snapshot_sha256: report.snapshot_sha256, source_index: { ...report.execution, kind: "cached_local", index: report.index,
      preparation_path: path, preparation_identity: chainIdentity(report) } });
}

function setupReport(run: SourceIndexSetupRun, allowance: CapturedAllowance, elapsed: number): Omit<SourceIndexPreparationBase, "execution"> {
  return { setup: run.setup, setup_passes: run.passes, setup_resources: run.resources, setup_diagnostics: run.diagnostics,
    setup_history: run.history,
    setup_stop_reason: run.stop_reason, setup_allowance: allowance, setup_elapsed_ms: elapsed,
    setup_clock: "monotonic_entry_through_awaited_cleanup_before_publication" };
}

function setupRunFrom(report: SourceIndexPreparationBase): Omit<SourceIndexSetupRun, "stop_reason"> {
  return { setup: report.setup, passes: report.setup_passes, resources: report.setup_resources,
    diagnostics: report.setup_diagnostics, history: report.setup_history };
}

function idleDeadlineRun(): Omit<SourceIndexSetupRun, "stop_reason"> {
  return { setup: idleSetupReceipt("setup_soft_deadline"), passes: 0, resources: { ...SETUP_RESOURCE_ZERO },
    diagnostics: { ...SETUP_DIAGNOSTIC_ZERO }, history: [] };
}

function retainedSoftDeadline(
  execution: z.infer<typeof CachedLocalSourceExecutionSchema>,
  run: Omit<SourceIndexSetupRun, "stop_reason">,
  allowance: CapturedAllowance,
  elapsed: number,
  memoryReadiness?: SourceIndexPreparationBase["memory_readiness"],
  memoryProfile?: SourceIndexPreparationBase["memory_profile"],
  lexicalPreparation?: SourceIndexLexicalPreparationReport
): SourceIndexPreparationFailure {
  return { config: null, report: { contract: "semantic-chain-source-preparation-failure-v1", execution,
    ...(memoryReadiness === undefined ? {} : { memory_readiness: memoryReadiness }),
    ...(memoryProfile === undefined ? {} : { memory_profile: memoryProfile }),
    ...(lexicalPreparation === undefined ? {} : { lexical_preparation: lexicalPreparation }),
    reason: "setup_soft_deadline", ...setupReport({ ...run, stop_reason: "setup_soft_deadline" }, allowance, elapsed) } };
}
