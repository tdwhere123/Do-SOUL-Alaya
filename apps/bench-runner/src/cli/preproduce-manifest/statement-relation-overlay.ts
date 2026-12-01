import { rmSync } from "node:fs";
import process from "node:process";
import {
  LocalOnnxEmbeddingClient, SourceIndexLifecycle, fieldContractSha256,
  type SourceEmbeddingBinding, type SourceEmbeddingInput
} from "@do-soul/alaya-core";
import {
  AlayaError, canonicalJson, hashContentDigest, sourceIndexProfileId, type SourceIndexSelection
} from "@do-soul/alaya-protocol";
import { SqliteSourceIndexRepository, type StorageDatabase } from "@do-soul/alaya-storage";
import {
  SOURCE_EMBEDDING_MAX_BATCH_INPUTS, captureSourceEmbeddingInputs,
  sourceEmbeddingSha256, validateSourceEmbeddingResults
} from "../../../../../packages/core/dist/embedding-recall/source-embedding-runtime.js";
import { SOURCE_INDEX_STANDALONE_BUDGET } from "../../../../../packages/storage/dist/repos/source-index/native-source.js";
import {
  stageVerifiedModelArtifactCache,
  validateAdmittedModelCacheDir,
  validatePosixModelIdSegments
} from "./model-cache.js";

const OVERLAY_DRAIN_BATCH_SIZE = SOURCE_EMBEDDING_MAX_BATCH_INPUTS;
const MAX_EMBED_BATCH_UTF8_BYTES = 4 * 1024 * 1024;
const OVERLAY_EMBED_TIMEOUT_MS = 120_000;

export type MemoizedRelationEmbedding =
  | Readonly<{ readonly vector: Float32Array; readonly token_count: number }>
  | Readonly<{ readonly status: "not_embedded" }>;

export interface StatementRelationOverlayStats {
  readonly drainedRoots: number;
  readonly embeddedVectors: number;
  readonly memoHits: number;
  readonly skippedUnavailable: number;
  readonly skippedTokenLimit: number;
}

interface PendingBatchTarget {
  readonly rootKey: string;
  readonly inputDigest: string;
  readonly memoKey: string;
}

interface UnseenRelationInput {
  readonly memoKey: string;
  readonly inputDigest: string;
  readonly relation: string;
  readonly utf8Bytes: number;
}

interface BoundOverlayRuntime {
  readonly client: LocalOnnxEmbeddingClient;
  readonly binding: SourceEmbeddingBinding;
}

/**
 * Owns local ONNX runtime reuse and cross-snapshot relation memoization while
 * draining `source_statement_relation_pending` for ready SourceIndex workspaces.
 */
export class StatementRelationOverlaySession {
  private readonly memo = new Map<string, MemoizedRelationEmbedding>();
  private readonly runtimes = new Map<string, BoundOverlayRuntime>();
  private readonly stagedCacheRoots = new Set<string>();
  private readonly admittedDevInos: Set<string>;
  private closed = false;
  private closePromise: Promise<void> | undefined;

  public constructor(admittedDevInos: Set<string> = new Set()) {
    this.admittedDevInos = admittedDevInos;
  }

  public async completeWorkspace(input: Readonly<{
    readonly database: StorageDatabase;
    readonly workspaceId: string;
    readonly cacheRoot?: string;
  }>): Promise<StatementRelationOverlayStats> {
    if (this.closed) {
      throw new AlayaError("CONFLICT", "statement-relation overlay session is already closed");
    }
    const repository = new SqliteSourceIndexRepository(input.database, fieldContractSha256);
    const lifecycle = new SourceIndexLifecycle(repository, fieldContractSha256);
    const state = repository.state(input.workspaceId);
    if (state.status !== "ready" || !("selection" in state) || state.active_generation_id === null) {
      return { drainedRoots: 0, embeddedVectors: 0, memoHits: 0, skippedUnavailable: 0, skippedTokenLimit: 0 };
    }
    const generationId = state.active_generation_id;
    const initialSeek = lifecycle.nextStatementRelationOverlayTarget(
      input.workspaceId, generationId, null, SOURCE_INDEX_STANDALONE_BUDGET
    );
    if (initialSeek.status !== "ready") {
      throw new AlayaError("CONFLICT", `cannot inspect statement-relation overlay targets for '${input.workspaceId}': ${initialSeek.status} (${initialSeek.reason})`);
    }
    if (initialSeek.root_key === null) {
      return { drainedRoots: 0, embeddedVectors: 0, memoHits: 0, skippedUnavailable: 0, skippedTokenLimit: 0 };
    }
    const binding = await this.resolveBinding(state.selection, input.workspaceId, input.cacheRoot);
    return drainWorkspaceOverlay(input.database, lifecycle, input.workspaceId, generationId, binding, this.memo);
  }

  public close(): Promise<void> {
    this.closed = true;
    return this.closePromise ??= this.closeRuntimes();
  }

  private async closeRuntimes(): Promise<void> {
    const entries = [...this.runtimes.values()];
    this.runtimes.clear();
    try {
      const results = await Promise.allSettled(entries.map((entry) => entry.client.close()));
      const rejected = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
      if (rejected !== undefined) throw rejected.reason;
    } finally {
      for (const stagedRoot of this.stagedCacheRoots) {
        rmSync(stagedRoot, { recursive: true, force: true });
      }
      this.stagedCacheRoots.clear();
    }
  }

  private async resolveBinding(
    selection: SourceIndexSelection,
    workspaceId: string,
    rawCacheRoot: string | undefined
  ): Promise<SourceEmbeddingBinding> {
    const profile = selection.configuration.profile;
    if (profile.provider_kind !== "local_onnx") {
      throw new AlayaError("VALIDATION", `statement-relation overlay requires local_onnx profile for '${workspaceId}' (got '${profile.provider_kind}')`);
    }
    if (rawCacheRoot === undefined || rawCacheRoot.trim().length === 0) {
      throw new AlayaError("VALIDATION", `pending statement-relation overlay targets exist for '${workspaceId}', but no local model cache_root or --model-cache is available`);
    }
    validatePosixModelIdSegments(profile.model_id);
    const boundCacheRoot = validateAdmittedModelCacheDir(rawCacheRoot, "model-cache");
    const runtimeKey = `${boundCacheRoot}\u0000${selection.profile_id}`;
    const existing = this.runtimes.get(runtimeKey);
    if (existing !== undefined) return existing.binding;
    const staged = stageVerifiedModelArtifactCache(boundCacheRoot, profile.model_id, this.admittedDevInos);
    this.stagedCacheRoots.add(staged.stagedCacheRoot);
    try {
      const runtime = await openAndVerifyLocalOnnxBinding(staged.stagedCacheRoot, selection);
      this.runtimes.set(runtimeKey, runtime);
      return runtime.binding;
    } catch (error) {
      this.stagedCacheRoots.delete(staged.stagedCacheRoot);
      rmSync(staged.stagedCacheRoot, { recursive: true, force: true });
      throw error;
    }
  }
}

export function createStatementRelationOverlaySession(admittedDevInos?: Set<string>): StatementRelationOverlaySession {
  return new StatementRelationOverlaySession(admittedDevInos);
}

async function openAndVerifyLocalOnnxBinding(
  boundCacheRoot: string,
  selection: SourceIndexSelection
): Promise<BoundOverlayRuntime> {
  const expected = selection.configuration.profile;
  const client = new LocalOnnxEmbeddingClient({ env: process.env, cacheDir: boundCacheRoot, modelId: expected.model_id });
  try {
    const bound = await client.bindSourceEmbedding({
      window_bytes: expected.window_bytes,
      max_input_tokens: expected.max_input_tokens,
      windowing: expected.windowing,
      ...(expected.representation === undefined ? {} : { representation: expected.representation })
    });
    if (bound.status !== "ready") {
      throw new AlayaError("UNAVAILABLE", `local ONNX source embedding binding unavailable (${bound.reason})`);
    }
    assertMatchingSourceProfile(selection, bound);
    return { client, binding: bound };
  } catch (error) {
    await client.close().catch(() => undefined);
    if (error instanceof AlayaError) throw error;
    const msg = error instanceof Error ? error.message : String(error);
    throw new AlayaError("UNAVAILABLE", `failed to bind local ONNX model '${expected.model_id}' from '${boundCacheRoot}': ${msg}`, { cause: error });
  }
}

function assertMatchingSourceProfile(selection: SourceIndexSelection, binding: SourceEmbeddingBinding): void {
  const expected = selection.configuration.profile;
  const actual = binding.profile;
  const checks: ReadonlyArray<readonly [string, boolean]> = [
    ["provider_kind", actual.provider_kind === expected.provider_kind],
    ["model_id", actual.model_id === expected.model_id],
    ["artifact_digest", actual.artifact_digest === expected.artifact_digest],
    ["dimensions", actual.dimensions === expected.dimensions],
    ["max_input_tokens", actual.max_input_tokens === expected.max_input_tokens],
    ["representation", canonicalJson(actual.representation ?? null) === canonicalJson(expected.representation ?? null)],
    ["windowing", actual.windowing === expected.windowing],
    ["window_bytes", actual.window_bytes === expected.window_bytes],
    ["profile_id", binding.profile_id === selection.profile_id],
    ["profile_digest", sourceIndexProfileId(actual, sourceEmbeddingSha256) === binding.profile_id]
  ];
  const mismatches = checks.filter(([, ok]) => !ok).map(([name]) => name);
  if (mismatches.length > 0) {
    throw new AlayaError("VALIDATION", `local ONNX source embedding profile mismatch (${mismatches.join(", ")}) for '${selection.workspace_id}'`);
  }
}

async function drainWorkspaceOverlay(
  database: StorageDatabase,
  lifecycle: SourceIndexLifecycle,
  workspaceId: string,
  generationId: string,
  binding: SourceEmbeddingBinding,
  memo: Map<string, MemoizedRelationEmbedding>
): Promise<StatementRelationOverlayStats> {
  const skippedTokenLimitRoots = new Set<string>();
  let afterRootKey: string | null = null;
  let drainedRoots = 0, embeddedVectors = 0, memoHits = 0, skippedUnavailable = 0;

  for (;;) {
    const batch = collectBatchTargets(lifecycle, workspaceId, generationId, afterRootKey, binding.profile_id, memo);
    afterRootKey = batch.afterRootKey;
    skippedUnavailable += batch.skippedUnavailable;
    memoHits += batch.memoHits;
    if (batch.targets.length === 0) break;
    if (batch.unseen.length > 0) await embedAndMemoizeUnseen(batch.unseen, binding, memo);
    embeddedVectors += persistBatchVectors(database, lifecycle, workspaceId, generationId, batch.targets, memo, skippedTokenLimitRoots);
    drainedRoots += batch.targets.length;
    if (batch.reachedEnd) break;
  }

  verifyOverlayCompletion(lifecycle, workspaceId, generationId, skippedTokenLimitRoots);
  return { drainedRoots, embeddedVectors, memoHits, skippedUnavailable, skippedTokenLimit: skippedTokenLimitRoots.size };
}

function collectBatchTargets(
  lifecycle: SourceIndexLifecycle,
  workspaceId: string,
  generationId: string,
  afterRootKey: string | null,
  profileId: string,
  memo: ReadonlyMap<string, MemoizedRelationEmbedding>
) {
  const targets: PendingBatchTarget[] = [];
  const unseenByMemoKey = new Map<string, UnseenRelationInput>();
  let cursor = afterRootKey, skippedUnavailable = 0, memoHits = 0, reachedEnd = false;

  while (targets.length < OVERLAY_DRAIN_BATCH_SIZE) {
    const seek = lifecycle.nextStatementRelationOverlayTarget(workspaceId, generationId, cursor, SOURCE_INDEX_STANDALONE_BUDGET);
    if (seek.status !== "ready") {
      throw new AlayaError("CONFLICT", `statement-relation overlay seek failed for '${workspaceId}': ${seek.status} (${seek.reason})`);
    }
    if (seek.root_key === null) { reachedEnd = true; break; }
    cursor = seek.root_key;
    const textRead = lifecycle.statementRelationText(workspaceId, generationId, seek.root_key, SOURCE_INDEX_STANDALONE_BUDGET);
    if (textRead.status === "unavailable") { skippedUnavailable += 1; continue; }
    if (textRead.status !== "ready") {
      throw new AlayaError("UNAVAILABLE", `statement-relation text read failed for '${seek.root_key}': ${textRead.reason}`);
    }
    const inputDigest = hashContentDigest(textRead.relation, fieldContractSha256);
    const memoKey = `${profileId}\u0000${inputDigest}`;
    targets.push({ rootKey: seek.root_key, inputDigest, memoKey });
    if (memo.has(memoKey)) {
      memoHits += 1;
    } else if (!unseenByMemoKey.has(memoKey)) {
      unseenByMemoKey.set(memoKey, {
        memoKey, inputDigest, relation: textRead.relation, utf8Bytes: Buffer.byteLength(textRead.relation, "utf8")
      });
    }
  }
  return { targets, unseen: [...unseenByMemoKey.values()], afterRootKey: cursor, skippedUnavailable, memoHits, reachedEnd };
}

async function embedAndMemoizeUnseen(
  unseen: readonly UnseenRelationInput[],
  binding: SourceEmbeddingBinding,
  memo: Map<string, MemoizedRelationEmbedding>
): Promise<void> {
  for (const chunk of chunkByCountAndBytes(unseen)) {
    const rawInputs: SourceEmbeddingInput[] = chunk.map((entry) => ({
      input_id: entry.inputDigest, text: entry.relation, role: "passage"
    }));
    const capturedInputs = captureSourceEmbeddingInputs(rawInputs);
    const rawResults = await binding.embedInputs(capturedInputs, { profile_id: binding.profile_id, timeoutMs: OVERLAY_EMBED_TIMEOUT_MS });
    const validated = validateSourceEmbeddingResults(capturedInputs, rawResults, binding.profile);
    for (let index = 0; index < chunk.length; index += 1) {
      const entry = chunk[index]!;
      const observed = validated[index]!;
      if (observed.status === "embedded") {
        if (!observed.vector.some((value) => value !== 0)) {
          throw new AlayaError("CONFLICT", `local ONNX returned zero vector for relation ${entry.inputDigest}`);
        }
        memo.set(entry.memoKey, { vector: new Float32Array(observed.vector), token_count: observed.token_count });
      } else if (observed.reason === "input_token_limit") {
        memo.set(entry.memoKey, { status: "not_embedded" });
      } else {
        throw new AlayaError("UNAVAILABLE", `statement-relation ONNX embedding failed (${observed.reason})`);
      }
    }
  }
}

function chunkByCountAndBytes(items: readonly UnseenRelationInput[]): UnseenRelationInput[][] {
  const chunks: UnseenRelationInput[][] = [];
  let current: UnseenRelationInput[] = [];
  let currentBytes = 0;
  for (const item of items) {
    if (item.utf8Bytes > MAX_EMBED_BATCH_UTF8_BYTES) {
      throw new AlayaError("VALIDATION", `statement relation exceeds 4 MiB embedding input ceiling (${item.utf8Bytes} B)`);
    }
    if (current.length > 0 && (current.length >= OVERLAY_DRAIN_BATCH_SIZE || currentBytes + item.utf8Bytes > MAX_EMBED_BATCH_UTF8_BYTES)) {
      chunks.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(item);
    currentBytes += item.utf8Bytes;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

function persistBatchVectors(
  database: StorageDatabase,
  lifecycle: SourceIndexLifecycle,
  workspaceId: string,
  generationId: string,
  targets: readonly PendingBatchTarget[],
  memo: ReadonlyMap<string, MemoizedRelationEmbedding>,
  skippedTokenLimitRoots: Set<string>
): number {
  let embeddedCount = 0;
  database.connection.transaction(() => {
    for (const target of targets) {
      const entry = memo.get(target.memoKey);
      if (entry === undefined) throw new AlayaError("CONFLICT", `missing memoized statement-relation embedding for ${target.memoKey}`);
      if ("status" in entry) { skippedTokenLimitRoots.add(target.rootKey); continue; }
      const written = lifecycle.acceptRelationVector(
        workspaceId, generationId,
        { root_key: target.rootKey, input_digest: target.inputDigest, embedding: entry.vector, token_count: entry.token_count },
        SOURCE_INDEX_STANDALONE_BUDGET
      );
      if (written.status !== "accepted") {
        throw new AlayaError("CONFLICT", `statement-relation vector write rejected for '${target.rootKey}': ${written.reason}`);
      }
      embeddedCount += 1;
    }
  }).immediate();
  return embeddedCount;
}

function verifyOverlayCompletion(
  lifecycle: SourceIndexLifecycle,
  workspaceId: string,
  generationId: string,
  skippedTokenLimitRoots: ReadonlySet<string>
): void {
  let cursor: string | null = null;
  let seen = 0;
  for (;;) {
    const next = lifecycle.nextStatementRelationOverlayTarget(workspaceId, generationId, cursor, SOURCE_INDEX_STANDALONE_BUDGET);
    if (next.status !== "ready") {
      throw new AlayaError("CONFLICT", `statement-relation overlay completion check failed for '${workspaceId}': ${next.status} (${next.reason})`);
    }
    if (next.root_key === null) break;
    if (!skippedTokenLimitRoots.has(next.root_key)) {
      throw new AlayaError("CONFLICT", `statement-relation overlay incomplete for '${workspaceId}': pending root '${next.root_key}'`);
    }
    cursor = next.root_key;
    seen += 1;
  }
  if (seen !== skippedTokenLimitRoots.size) {
    throw new AlayaError("CONFLICT", `statement-relation overlay completion count mismatch for '${workspaceId}'`);
  }
}
