import { createHash } from "node:crypto";
import {
  existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync
} from "node:fs";
import os, { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LocalOnnxEmbeddingClient, SourceIndexLifecycle, fieldContractSha256,
  type SourceEmbeddingInput, type SourceEmbeddingResult
} from "@do-soul/alaya-core";
import {
  hashContentDigest, sourceIndexProfileId,
  type SourceIndexConfiguration, type SourceIndexProfile
} from "@do-soul/alaya-protocol";
import {
  SqliteFieldSourceRecordRepo, SqliteSourceIndexRepository, initDatabase, prepareIndexedRecallProjection
} from "@do-soul/alaya-storage";
import { publishMessages, publishStatement } from "../../../../../packages/storage/src/__tests__/repos/source-index/source-template-fixture.js";
import { runPreproduceManifestCommand } from "../../cli/preproduce-manifest/command.js";
import {
  MAX_STAGED_ARTIFACT_BYTES, MAX_STAGED_ARTIFACT_FILES, stageVerifiedModelArtifactCache
} from "../../cli/preproduce-manifest/model-cache.js";
import { readCurrentExtractionAuthorityRevision } from "../../runs/extraction/authority/inspection.js";
import { SemanticChainConfigSchema, chainIdentity, writeChainArtifact } from "../../runs/recall-measurement/contract.js";

const roots: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const CAPTURE_BUDGET = { work: 1_000_000, native_bytes: 16 * 1024 * 1024 };
const WORK_BUDGET = { work: 10_000, native_bytes: 1_048_576 };
const CLOCK = "2026-09-20T00:00:00.000Z";
const MODEL_ID = "Xenova/bge-m3";
const ARTIFACT_DIGEST = `sha256:${"a".repeat(64)}`;
const PAIRED_REPRESENTATION = { kind: "paired-prefix.v1" as const, query_prefix: "query: ", passage_prefix: "passage: " };

function makeProfile(modelId = MODEL_ID): SourceIndexProfile {
  return {
    provider_kind: "local_onnx",
    model_id: modelId,
    model_revision: `sha256:${"b".repeat(64)}`,
    artifact_digest: ARTIFACT_DIGEST,
    tokenizer_revision: ARTIFACT_DIGEST,
    dimensions: 4,
    preprocessing: "paired-prefix.special-tokens.no-truncation.v1;transformers-4.3.1.ort-1.30.0.cpu",
    representation: PAIRED_REPRESENTATION,
    normalization: "cls.l2.q8.v1",
    max_input_tokens: 512,
    windowing: "recorded-message-windows.v1",
    window_bytes: 4096
  };
}

function deterministicVector(text: string, dims: number): Float32Array {
  const hash = createHash("sha256").update(text, "utf8").digest();
  const vec = new Float32Array(dims);
  let normSq = 0;
  for (let i = 0; i < dims; i += 1) {
    const val = (hash[i]! + 1) / 256;
    vec[i] = val;
    normSq += val * val;
  }
  const norm = Math.sqrt(normSq);
  for (let i = 0; i < dims; i += 1) vec[i] = vec[i]! / norm;
  return vec;
}

function embedMockResult(input: SourceEmbeddingInput, profile: SourceIndexProfile): SourceEmbeddingResult {
  const preparedText = `${input.role === "query" ? PAIRED_REPRESENTATION.query_prefix : PAIRED_REPRESENTATION.passage_prefix}${input.text}`;
  return {
    status: "embedded",
    input_id: input.input_id,
    input_digest: hashContentDigest(input.text, fieldContractSha256),
    role: input.role,
    prepared_input_digest: hashContentDigest(preparedText, fieldContractSha256),
    vector: deterministicVector(input.text, profile.dimensions),
    token_count: Math.max(2, Math.min(profile.max_input_tokens, input.text.length)),
    truncated: false
  };
}

function createReadySnapshotWithPendingRelations(input: Readonly<{
  readonly dbPath: string;
  readonly workspaceId: string;
  readonly relations: readonly string[];
  readonly modelId?: string;
}>) {
  const profile = makeProfile(input.modelId);
  const configuration: SourceIndexConfiguration = { revision: "v1", profile };
  const database = initDatabase({ filename: input.dbPath });
  prepareIndexedRecallProjection(database);
  const repository = new SqliteSourceIndexRepository(database, fieldContractSha256);
  const lifecycle = new SourceIndexLifecycle(repository, fieldContractSha256);
  try {
    database.connection.prepare(
      "INSERT OR IGNORE INTO workspaces (workspace_id, name, root_path, workspace_kind, created_at, workspace_state) VALUES (?, ?, '/tmp/ws', 'local', ?, 'active')"
    ).run(input.workspaceId, input.workspaceId, CLOCK);
    database.connection.prepare(
      "INSERT OR IGNORE INTO runs (run_id, workspace_id, title, run_mode, run_state, created_at, last_active_at) VALUES (?, ?, 'Run 1', 'interactive', 'idle', ?, ?)"
    ).run("run-statements", input.workspaceId, CLOCK, CLOCK);

    const recordEnv = { database, records: new SqliteFieldSourceRecordRepo(database, fieldContractSha256) };
    const published = publishMessages(
      recordEnv,
      input.relations.map((relation, idx) => ({ role: "user", text: `Fact ${idx}: ${relation}` })),
      `source-${input.workspaceId}`,
      input.workspaceId,
      "2026-09-15T10:00:00.000Z",
      "project"
    );
    for (let idx = 0; idx < input.relations.length; idx += 1) {
      const relation = input.relations[idx]!;
      publishStatement(recordEnv, published, `${input.workspaceId}-stmt-${idx}`, idx, {
        statement: { text: `Fact ${idx}: ${relation}`, relation }
      });
    }

    const selection = lifecycle.select(input.workspaceId, configuration);
    let generation = lifecycle.begin(selection);
    while (!generation.enumeration_complete) {
      generation = lifecycle.capture(input.workspaceId, generation.generation_id, 128, CAPTURE_BUDGET).generation;
    }
    for (let after: string | null = null; ;) {
      const page = repository.listTargets(input.workspaceId, generation.generation_id, after, 128);
      if (page.length === 0) break;
      for (const target of page) {
        const prep = lifecycle.prepare(input.workspaceId, generation.generation_id, target.root_key, CAPTURE_BUDGET, 131072, selection);
        if (prep.status !== "ready") throw new Error(`prepare failed: ${prep.status} (${prep.reason})`);
        for (const win of prep.document.windows) {
          const res = lifecycle.acceptVector(input.workspaceId, generation.generation_id, {
            window_id: win.window_id,
            input_digest: hashContentDigest(win.text, fieldContractSha256),
            embedding: deterministicVector(win.text, profile.dimensions),
            token_count: 8,
            truncated: false
          }, WORK_BUDGET);
          if (res.status !== "accepted") throw new Error(`acceptVector failed: ${res.reason}`);
        }
        after = target.root_key;
      }
    }
    const pub = lifecycle.publish(input.workspaceId, generation.generation_id);
    if (pub.status !== "accepted") throw new Error(`publish failed: ${pub.reason}`);
    const activeGen = repository.generation(input.workspaceId, generation.generation_id)!;
    database.connection.pragma("wal_checkpoint(TRUNCATE)");
    database.connection.pragma("journal_mode = DELETE");
    const sha256 = createHash("sha256").update(readFileSync(input.dbPath)).digest("hex");
    return { sha256, profile, selection, generation: activeGen };
  } finally {
    database.close({ optimize: false });
  }
}

function seedModelCacheFixture(cacheRoot: string, modelId = MODEL_ID): string {
  const modelDir = join(cacheRoot, ...modelId.split("/"));
  mkdirSync(modelDir, { recursive: true });
  writeFileSync(join(modelDir, "config.json"), "{\"model_type\":\"bert\",\"verified\":true}");
  return modelDir;
}

function writeChainFixture(input: Readonly<{
  readonly root: string; readonly suffix: string; readonly snapPath: string;
  readonly seeded: ReturnType<typeof createReadySnapshotWithPendingRelations>;
  readonly workspaceId: string; readonly cacheRoot: string;
}>): string {
  const execution = {
    cache_root: input.cacheRoot, model_id: input.seeded.profile.model_id,
    artifact_digest: ARTIFACT_DIGEST, representation: PAIRED_REPRESENTATION, windowing: "recorded-message-windows.v1" as const
  };
  const indexBinding = {
    configuration: input.seeded.selection.configuration, config_id: input.seeded.selection.config_id,
    profile_id: input.seeded.selection.profile_id, selection_revision: input.seeded.selection.selection_revision,
    generation_id: input.seeded.generation.generation_id, source_epoch: input.seeded.generation.source_epoch,
    status: "ready" as const, enumeration_complete: input.seeded.generation.enumeration_complete,
    target_count: input.seeded.generation.target_count, completed_count: input.seeded.generation.completed_count
  };
  const prepPayload = {
    contract: "semantic-chain-source-preparation-v1", execution, snapshot_path: input.snapPath,
    snapshot_sha256: input.seeded.sha256, workspace_id: input.workspaceId, index: indexBinding,
    memory_profile: { status: "ready", profile_id: input.seeded.selection.profile_id, profile: input.seeded.profile },
    setup: { status: "settled", binding: { status: "ready", profile_id: input.seeded.selection.profile_id, profile: input.seeded.profile } }
  };
  const prepPath = join(input.root, `prep-${input.suffix}.json`);
  writeChainArtifact(prepPath, prepPayload);
  const chainConfig = SemanticChainConfigSchema.parse({
    snapshot_path: input.snapPath, snapshot_sha256: input.seeded.sha256,
    implementation_revision: readCurrentExtractionAuthorityRevision(), interpretation_clock: "2026-09-22T00:00:00.000Z",
    workspace_id: input.workspaceId, run_id: "run-statements",
    query_workset: {
      contract: "source-semantic-proposal-workset-v3", kind: "query", model: "gemini-2.5-flash-lite",
      request_profile: "gemini-2.5-nonthinking-v1", provider_url: "http://127.0.0.1:9", items: [{ original_query: "rent budget" }]
    },
    query_cache_root: join(input.root, `query-cache-${input.suffix}`), correspondence_cache_root: join(input.root, `corr-cache-${input.suffix}`),
    max_output_tokens: 4096, discovery_page_cap: 1, correspondence_pair_cap: 0,
    access_policy: "query-conditioned-v1", authorized_scopes: { mode: "named", scopes: ["project"] },
    budget: { schema_version: 1, work_units: 10_000_000, memory_bytes: 60_000_000, page_budget: 10_000, finalization_reserve: 50_000, min_envelope: 10 },
    output_byte_limit: 1_000_000,
    source_index: { ...execution, kind: "cached_local", index: indexBinding, preparation_path: prepPath, preparation_identity: chainIdentity(prepPayload) }
  });
  const chainPath = join(input.root, `chain-${input.suffix}.json`);
  writeFileSync(chainPath, JSON.stringify(chainConfig, null, 2));
  return chainPath;
}

async function runWithCapturedStderr(args: readonly string[]): Promise<{ code: number; stderr: string }> {
  let stderr = "";
  const prevErr = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => {
    stderr += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
    return true;
  }) as typeof process.stderr.write;
  try {
    return { code: await runPreproduceManifestCommand(args), stderr };
  } finally {
    process.stderr.write = prevErr;
  }
}

describe("preproduce-manifest overlay security and publication boundaries", () => {
  it("rejects held-out artifacts, symlinks, hardlinks, and held-out model_id before bindSourceEmbedding", async () => {
    const cases: Array<{
      name: string;
      modelId?: string;
      skipModelDir?: boolean;
      setupModelDir?: (root: string, modelDir: string) => void;
      expectedText: string;
    }> = [
      {
        name: "held-out filename inside model cache",
        setupModelDir: (_root, modelDir) => {
          writeFileSync(join(modelDir, "heldout-extra.txt"), "secret");
        },
        expectedText: "held-out path refused"
      },
      {
        name: "internal symlink descendant inside model cache",
        setupModelDir: (_root, modelDir) => {
          const target = join(modelDir, "inside-target.bin");
          writeFileSync(target, "internal");
          symlinkSync(target, join(modelDir, "weights-alias.bin"));
        },
        expectedText: "refusing symlink in local ONNX model cache"
      },
      {
        name: "escaping symlink descendant inside model cache",
        setupModelDir: (root, modelDir) => {
          const target = join(root, "outside-target.bin");
          writeFileSync(target, "external");
          symlinkSync(target, join(modelDir, "weights.bin"));
        },
        expectedText: "escapes cache root"
      },
      {
        name: "hardlink descendant (nlink > 1) inside model cache",
        setupModelDir: (root, modelDir) => {
          const source = join(root, "hardlink-source.bin");
          writeFileSync(source, "shared-inode");
          linkSync(source, join(modelDir, "model.bin"));
        },
        expectedText: "refusing hard-linked local ONNX model artifact"
      },
      {
        name: "held-out profile model_id",
        modelId: "Xenova/held_out-bge-m3",
        expectedText: "held-out path refused"
      },
      {
        name: "backslash separator in profile model_id",
        modelId: "Xenova\\bge-small",
        expectedText: "POSIX '/' separators"
      },
      {
        name: "missing modelRoot directory in model cache",
        skipModelDir: true,
        expectedText: "local ONNX model directory does not exist"
      }
    ];

    for (const testCase of cases) {
      const root = mkdtempSync(join(tmpdir(), "preproduce-model-sec-"));
      roots.push(root);
      const modelCacheDir = join(root, "onnx-cache");
      const modelDir = join(modelCacheDir, "Xenova", "bge-m3");
      mkdirSync(testCase.skipModelDir ? modelCacheDir : modelDir, { recursive: true });
      testCase.setupModelDir?.(root, modelDir);

      const snapPath = join(root, "snap.sqlite");
      const seeded = createReadySnapshotWithPendingRelations({
        dbPath: snapPath,
        workspaceId: "ws-sec",
        relations: ["apartment rent budget"],
        ...(testCase.modelId === undefined ? {} : { modelId: testCase.modelId })
      });
      const manifestIn = join(root, "manifest_in.json");
      writeFileSync(manifestIn, JSON.stringify({
        schema_version: 1,
        lme60: [{ question_id: "q-sec", snapshot_path: snapPath, snapshot_sha256: seeded.sha256, workspace_id: "ws-sec" }]
      }, null, 2));

      const bindSpy = vi.spyOn(LocalOnnxEmbeddingClient.prototype, "bindSourceEmbedding").mockImplementation(async () => {
        throw new Error(`${testCase.name}: bindSourceEmbedding should not be called`);
      });

      const res = await runWithCapturedStderr([
        "--manifest", manifestIn,
        "--out-dir", join(root, "out"),
        "--manifest-out", join(root, "manifest_out.json"),
        "--complete-statement-relations",
        "--model-cache", modelCacheDir
      ]);
      expect(res.code, testCase.name).toBe(2);
      expect(res.stderr, testCase.name).toContain(testCase.expectedText);
      expect(bindSpy, testCase.name).not.toHaveBeenCalled();
      bindSpy.mockRestore();
    }
  });

  it("rejects out-dir or manifest-out overlapping execution.cache_root when completing statement relations", async () => {
    const root = mkdtempSync(join(tmpdir(), "preproduce-cache-overlap-"));
    roots.push(root);
    const execCacheRoot = join(root, "exec-model-cache");
    mkdirSync(execCacheRoot, { recursive: true });

    const snapPath = join(root, "snap.sqlite");
    const seeded = createReadySnapshotWithPendingRelations({
      dbPath: snapPath,
      workspaceId: "ws-overlap",
      relations: ["lease renewal month"]
    });
    const chainPath = writeChainFixture({
      root, suffix: "overlap", snapPath, seeded, workspaceId: "ws-overlap", cacheRoot: execCacheRoot
    });
    const manifestIn = join(root, "manifest_in.json");
    writeFileSync(manifestIn, JSON.stringify({
      schema_version: 1,
      lme60: [{ question_id: "q-overlap", snapshot_path: snapPath, snapshot_sha256: seeded.sha256, workspace_id: "ws-overlap", chain_config_path: chainPath }]
    }));

    const outOverlap = await runWithCapturedStderr([
      "--manifest", manifestIn, "--out-dir", join(execCacheRoot, "nested-out"),
      "--manifest-out", join(root, "manifest_out_a.json"), "--complete-statement-relations"
    ]);
    expect(outOverlap.code).toBe(2);
    expect(outOverlap.stderr).toContain("overlaps");

    const manifestOverlap = await runWithCapturedStderr([
      "--manifest", manifestIn, "--out-dir", join(root, "clean-out"),
      "--manifest-out", join(execCacheRoot, "manifest_out.json"), "--complete-statement-relations"
    ]);
    expect(manifestOverlap.code).toBe(2);
    expect(manifestOverlap.stderr).toContain("overlaps");
  });

  it("allows differing non-held-out execution.cache_root values by default but rejects the conflict with --complete-statement-relations", async () => {
    const root = mkdtempSync(join(tmpdir(), "preproduce-cache-conflict-"));
    roots.push(root);
    const cacheA = join(root, "cache-a"), cacheB = join(root, "cache-b");
    mkdirSync(cacheA, { recursive: true });
    mkdirSync(cacheB, { recursive: true });

    const snapPath = join(root, "snap.sqlite");
    const seeded = createReadySnapshotWithPendingRelations({
      dbPath: snapPath, workspaceId: "ws-shared", relations: ["security deposit amount"]
    });
    const chainA = writeChainFixture({ root, suffix: "a", snapPath, seeded, workspaceId: "ws-shared", cacheRoot: cacheA });
    const chainB = writeChainFixture({ root, suffix: "b", snapPath, seeded, workspaceId: "ws-shared", cacheRoot: cacheB });
    const manifestIn = join(root, "manifest_in.json");
    writeFileSync(manifestIn, JSON.stringify({
      schema_version: 1,
      lme60: [
        { question_id: "q-1", snapshot_path: snapPath, snapshot_sha256: seeded.sha256, workspace_id: "ws-shared", chain_config_path: chainA },
        { question_id: "q-2", snapshot_path: snapPath, snapshot_sha256: seeded.sha256, workspace_id: "ws-shared", chain_config_path: chainB }
      ]
    }));

    const defaultOutDir = join(root, "default-out"), defaultManifestOut = join(root, "default_manifest_out.json");
    const defaultRes = await runWithCapturedStderr([
      "--manifest", manifestIn, "--out-dir", defaultOutDir, "--manifest-out", defaultManifestOut
    ]);
    expect(defaultRes.code).toBe(0);
    expect(existsSync(defaultManifestOut)).toBe(true);
    expect(existsSync(join(defaultOutDir, "preproduction_receipt.json"))).toBe(true);

    const completeRes = await runWithCapturedStderr([
      "--manifest", manifestIn, "--out-dir", join(root, "complete-out"),
      "--manifest-out", join(root, "complete_manifest_out.json"), "--complete-statement-relations"
    ]);
    expect(completeRes.code).toBe(2);
    expect(completeRes.stderr).toContain("conflicting source_index execution.cache_root");
  });

  it("rejects held-out tmpdir before creating staging dirs and enforces staging byte/file caps with cleanup", async () => {
    expect(MAX_STAGED_ARTIFACT_BYTES).toBe(1024 * 1024 * 1024);
    expect(MAX_STAGED_ARTIFACT_FILES).toBe(128);
    const root = mkdtempSync(join(tmpdir(), "preproduce-tmpdir-cap-"));
    roots.push(root);
    const modelCacheDir = join(root, "onnx-cache");
    const modelDir = seedModelCacheFixture(modelCacheDir);
    const heldOutTmp = join(root, "held_out_tmp");
    mkdirSync(heldOutTmp, { recursive: true });
    const snapPath = join(root, "snap.sqlite");
    const seeded = createReadySnapshotWithPendingRelations({
      dbPath: snapPath, workspaceId: "ws-tmp", relations: ["apartment rent budget"]
    });
    const manifestIn = join(root, "manifest_in.json");
    writeFileSync(manifestIn, JSON.stringify({
      schema_version: 1,
      lme60: [{ question_id: "q-tmp", snapshot_path: snapPath, snapshot_sha256: seeded.sha256, workspace_id: "ws-tmp" }]
    }));

    const tmpSpy = vi.spyOn(os, "tmpdir").mockReturnValue(heldOutTmp);
    const heldOutRes = await runWithCapturedStderr([
      "--manifest", manifestIn, "--out-dir", join(root, "out-tmp"),
      "--manifest-out", join(root, "manifest_tmp.json"), "--complete-statement-relations", "--model-cache", modelCacheDir
    ]);
    expect(heldOutRes.code).toBe(2);
    expect(heldOutRes.stderr).toContain("held-out path refused");
    expect(readdirSync(heldOutTmp)).toEqual([]);
    tmpSpy.mockRestore();

    const stageParent = join(root, "stage-parent");
    mkdirSync(stageParent, { recursive: true });
    writeFileSync(join(modelDir, "part-a.bin"), Buffer.alloc(1024, 0x61));
    writeFileSync(join(modelDir, "part-b.bin"), Buffer.alloc(1024, 0x62));
    const stageTmpSpy = vi.spyOn(os, "tmpdir").mockReturnValue(stageParent);
    expect(() => stageVerifiedModelArtifactCache(modelCacheDir, MODEL_ID, undefined, { maxBytes: 1500 })).toThrow("byte limit exceeded");
    expect(readdirSync(stageParent)).toEqual([]);
    expect(() => stageVerifiedModelArtifactCache(modelCacheDir, MODEL_ID, undefined, { maxFiles: 1 })).toThrow("file capacity exceeded");
    expect(readdirSync(stageParent)).toEqual([]);
    stageTmpSpy.mockRestore();
  });

  it("stages private 0o700 cacheDir from descriptor bytes, removes it on close, and aborts without publishing if close fails", async () => {
    const runScenario = async (failClose: boolean) => {
      const root = mkdtempSync(join(tmpdir(), failClose ? "preproduce-close-fail-" : "preproduce-staged-ok-"));
      roots.push(root);
      const modelCacheDir = join(root, "onnx-cache");
      seedModelCacheFixture(modelCacheDir);
      const snapPath = join(root, "snap.sqlite");
      const seeded = createReadySnapshotWithPendingRelations({
        dbPath: snapPath, workspaceId: "ws-staged", relations: ["apartment rent budget"]
      });
      const manifestIn = join(root, "manifest_in.json");
      const outDir = join(root, "derived-out");
      const manifestOut = join(root, "manifest_out.json");
      writeFileSync(manifestIn, JSON.stringify({
        schema_version: 1,
        lme60: [{ question_id: "q-staged", snapshot_path: snapPath, snapshot_sha256: seeded.sha256, workspace_id: "ws-staged" }]
      }));

      let seenCacheDir: string | null = null;
      vi.spyOn(LocalOnnxEmbeddingClient.prototype, "bindSourceEmbedding").mockImplementation(async function (this: LocalOnnxEmbeddingClient) {
        seenCacheDir = (this as unknown as { cacheDir: string | null }).cacheDir;
        const stagedConfig = join(seenCacheDir!, "Xenova", "bge-m3", "config.json");
        expect(seenCacheDir).not.toBe(modelCacheDir);
        if (process.platform !== "win32") {
          expect(lstatSync(seenCacheDir!).mode & 0o777).toBe(0o700);
          expect(lstatSync(stagedConfig).mode & 0o777).toBe(0o600);
        }
        expect(lstatSync(stagedConfig).nlink).toBe(1);
        expect(readFileSync(stagedConfig, "utf8")).toBe("{\"model_type\":\"bert\",\"verified\":true}");
        return {
          status: "ready", profile: seeded.profile, profile_id: sourceIndexProfileId(seeded.profile, fieldContractSha256),
          embedInputs: async (inputs) => inputs.map((input) => embedMockResult(input, seeded.profile))
        };
      });
      if (failClose) {
        vi.spyOn(LocalOnnxEmbeddingClient.prototype, "close").mockRejectedValue(new Error("simulated close failure"));
      }
      const res = await runWithCapturedStderr([
        "--manifest", manifestIn, "--out-dir", outDir, "--manifest-out", manifestOut,
        "--complete-statement-relations", "--model-cache", modelCacheDir
      ]);
      expect(seenCacheDir).toBeTruthy();
      expect(existsSync(seenCacheDir!)).toBe(false);
      return { res, outDir, manifestOut };
    };

    const okRun = await runScenario(false);
    expect(okRun.res.code).toBe(0);
    expect(existsSync(okRun.manifestOut)).toBe(true);
    expect(existsSync(join(okRun.outDir, "preproduction_receipt.json"))).toBe(true);
    vi.restoreAllMocks();

    const failRun = await runScenario(true);
    expect(failRun.res.code).toBe(2);
    expect(failRun.res.stderr).toContain("simulated close failure");
    expect(existsSync(failRun.manifestOut)).toBe(false);
    expect(existsSync(join(failRun.outDir, "preproduction_receipt.json"))).toBe(false);
    const snapshotsDir = join(failRun.outDir, "snapshots");
    if (existsSync(snapshotsDir)) expect(readdirSync(snapshotsDir)).toEqual([]);
    if (existsSync(failRun.outDir)) expect(readdirSync(failRun.outDir).filter((name) => name !== "snapshots")).toEqual([]);
  });
});
