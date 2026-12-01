import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import BetterSqlite3 from "better-sqlite3";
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
  SqliteFieldSourceRecordRepo, SqliteSourceIndexRepository, StorageDatabase,
  initDatabase, prepareIndexedRecallProjection
} from "@do-soul/alaya-storage";
import { publishMessages, publishStatement } from "../../../../../packages/storage/src/__tests__/repos/source-index/source-template-fixture.js";
import { parsePreproduceManifestArgs } from "../../cli/preproduce-manifest/args.js";
import { runPreproduceManifestCommand } from "../../cli/preproduce-manifest/command.js";
import { preflightManifestQaRun, closeAllOpenSnapshots } from "../../cli/manifest-qa/preflight.js";
import type { OpenAdmittedRegularFile } from "../../cli/manifest-qa/items.js";
import { readCurrentExtractionAuthorityRevision } from "../../runs/extraction/authority/inspection.js";
import { SemanticChainConfigSchema, chainIdentity, writeChainArtifact } from "../../runs/recall-measurement/contract.js";
import { assertSemanticChainSourceIndex, inspectSemanticChainSourceIndex } from "../../runs/recall-measurement/source-index-binding.js";
import { hashRegularFileNoFollow } from "../../runs/snapshot/bound-file.js";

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

function sha256File(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function seedModelCacheFixture(cacheRoot: string): void {
  const modelDir = join(cacheRoot, ...MODEL_ID.split("/"));
  mkdirSync(modelDir, { recursive: true });
  writeFileSync(join(modelDir, "config.json"), "{\"model_type\":\"bert\"}");
}

function makeProfile(options: Readonly<{ dimensions?: number; withRepresentation?: boolean }> = {}): SourceIndexProfile {
  return {
    provider_kind: "local_onnx",
    model_id: MODEL_ID,
    model_revision: `sha256:${"b".repeat(64)}`,
    artifact_digest: ARTIFACT_DIGEST,
    tokenizer_revision: ARTIFACT_DIGEST,
    dimensions: options.dimensions ?? 4,
    preprocessing: "paired-prefix.special-tokens.no-truncation.v1;transformers-4.3.1.ort-1.30.0.cpu",
    ...(options.withRepresentation === false ? {} : { representation: PAIRED_REPRESENTATION }),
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

function prepareEmbeddedResult(input: SourceEmbeddingInput, profile: SourceIndexProfile): SourceEmbeddingResult {
  const inputDigest = hashContentDigest(input.text, fieldContractSha256);
  const preparedText = profile.representation === undefined
    ? input.text
    : `${input.role === "query" ? profile.representation.query_prefix : profile.representation.passage_prefix}${input.text}`;
  return {
    status: "embedded",
    input_id: input.input_id,
    input_digest: inputDigest,
    ...(profile.representation === undefined ? {} : {
      role: input.role,
      prepared_input_digest: hashContentDigest(preparedText, fieldContractSha256)
    }),
    vector: deterministicVector(input.text, profile.dimensions),
    token_count: Math.max(2, Math.min(profile.max_input_tokens, input.text.length)),
    truncated: false
  };
}

function createReadySnapshotWithPendingRelations(input: Readonly<{
  readonly dbPath: string;
  readonly workspaceId: string;
  readonly relations: readonly string[];
  readonly profile?: SourceIndexProfile;
  readonly retireFirstCapsule?: boolean;
}>) {
  const profile = input.profile ?? makeProfile();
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
    const statementRootKeys: string[] = [];
    const statementArtifacts: string[] = [];
    for (let idx = 0; idx < input.relations.length; idx += 1) {
      const relation = input.relations[idx]!;
      const stmt = publishStatement(recordEnv, published, `${input.workspaceId}-stmt-${idx}`, idx, {
        statement: { text: `Fact ${idx}: ${relation}`, relation }
      });
      statementRootKeys.push(stmt.source.root_key);
      statementArtifacts.push(stmt.source.auxiliary!.artifact_id);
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

    if (input.retireFirstCapsule === true) {
      database.connection.prepare(
        "INSERT OR IGNORE INTO source_statement_relation_pending (workspace_id, generation_id, root_key) VALUES (?, ?, ?)"
      ).run(input.workspaceId, generation.generation_id, "missing-target-root");
    }
    const activeGen = repository.generation(input.workspaceId, generation.generation_id)!;
    database.connection.pragma("wal_checkpoint(TRUNCATE)");
    database.connection.pragma("journal_mode = DELETE");
    return { sha256: sha256File(input.dbPath), selection, generation: activeGen, statementRootKeys };
  } finally {
    database.close({ optimize: false });
  }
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

describe("preproduce-manifest WP-2a statement-relation overlay drain", () => {
  it("parses --complete-statement-relations and --model-cache flags and rejects held-out --model-cache", async () => {
    expect(parsePreproduceManifestArgs(["--manifest", "in.json", "--out-dir", "out", "--manifest-out", "out.json"])).toEqual({
      manifest: "in.json", outDir: "out", manifestOut: "out.json", completeStatementRelations: false
    });
    expect(parsePreproduceManifestArgs([
      "--manifest", "in.json", "--out-dir", "out", "--manifest-out", "out.json",
      "--complete-statement-relations", "--model-cache", "/tmp/onnx-cache"
    ])).toEqual({
      manifest: "in.json", outDir: "out", manifestOut: "out.json", completeStatementRelations: true, modelCache: "/tmp/onnx-cache"
    });
    expect(parsePreproduceManifestArgs([
      "--manifest", "in.json", "--out-dir", "out", "--manifest-out", "out.json", "--complete-statement-relations=false"
    ]).completeStatementRelations).toBe(false);
    expect(() => parsePreproduceManifestArgs([
      "--manifest", "in.json", "--out-dir", "out", "--manifest-out", "out.json", "--complete-statement-relations=invalid"
    ])).toThrow("true or false");

    const root = mkdtempSync(join(tmpdir(), "preproduce-model-cache-heldout-"));
    roots.push(root);
    const heldOutTarget = join(root, "held_out_models");
    mkdirSync(heldOutTarget, { recursive: true });
    const benignLink = join(root, "cache-alias");
    symlinkSync(heldOutTarget, benignLink);

    const outDir = join(root, "never-out");
    const res = await runWithCapturedStderr([
      "--manifest", join(root, "missing.json"), "--out-dir", outDir, "--manifest-out", join(root, "out.json"),
      "--complete-statement-relations", "--model-cache", benignLink
    ]);
    expect(res.code).toBe(2);
    expect(res.stderr).toContain("held-out path refused");
    expect(existsSync(outDir)).toBe(false);
  });

  it("drains statement_relation_pending across snapshots with memoization, runtime reuse, WAL sealing, and preparation rebinding", async () => {
    const root = mkdtempSync(join(tmpdir(), "preproduce-overlay-e2e-"));
    roots.push(root);
    const modelCacheDir = join(root, "onnx-cache");
    seedModelCacheFixture(modelCacheDir);
    const profile = makeProfile();
    const snapA = join(root, "snap-a.sqlite"), snapB = join(root, "snap-b.sqlite");
    const seededA = createReadySnapshotWithPendingRelations({
      dbPath: snapA, workspaceId: "ws-alpha",
      relations: ["user apartment rent budget", "lease renewal month", "user apartment rent budget"], profile
    });
    const seededB = createReadySnapshotWithPendingRelations({
      dbPath: snapB, workspaceId: "ws-beta",
      relations: ["user apartment rent budget", "security deposit amount"], profile
    });

    const execution = {
      cache_root: modelCacheDir, model_id: MODEL_ID, artifact_digest: ARTIFACT_DIGEST,
      representation: PAIRED_REPRESENTATION, windowing: "recorded-message-windows.v1" as const
    };
    const indexBinding = {
      configuration: seededA.selection.configuration, config_id: seededA.selection.config_id,
      profile_id: seededA.selection.profile_id, selection_revision: seededA.selection.selection_revision,
      generation_id: seededA.generation.generation_id, source_epoch: seededA.generation.source_epoch,
      status: "ready" as const, enumeration_complete: seededA.generation.enumeration_complete,
      target_count: seededA.generation.target_count, completed_count: seededA.generation.completed_count
    };
    const prepPayloadA = {
      contract: "semantic-chain-source-preparation-v1", execution, snapshot_path: snapA,
      snapshot_sha256: seededA.sha256, workspace_id: "ws-alpha", index: indexBinding,
      memory_profile: { status: "ready", profile_id: seededA.selection.profile_id, profile },
      setup: { status: "settled", binding: { status: "ready", profile_id: seededA.selection.profile_id, profile } }
    };
    const prepPathA = join(root, "prep-a.json");
    writeChainArtifact(prepPathA, prepPayloadA);
    const chainConfigA = SemanticChainConfigSchema.parse({
      snapshot_path: snapA, snapshot_sha256: seededA.sha256,
      implementation_revision: readCurrentExtractionAuthorityRevision(), interpretation_clock: "2026-09-22T00:00:00.000Z",
      workspace_id: "ws-alpha", run_id: "run-statements",
      query_workset: {
        contract: "source-semantic-proposal-workset-v3", kind: "query", model: "gemini-2.5-flash-lite",
        request_profile: "gemini-2.5-nonthinking-v1", provider_url: "http://127.0.0.1:9", items: [{ original_query: "rent budget" }]
      },
      query_cache_root: join(root, "query-cache"), correspondence_cache_root: join(root, "corr-cache"),
      max_output_tokens: 4096, discovery_page_cap: 1, correspondence_pair_cap: 0,
      access_policy: "query-conditioned-v1", authorized_scopes: { mode: "named", scopes: ["project"] },
      budget: { schema_version: 1, work_units: 10_000_000, memory_bytes: 60_000_000, page_budget: 10_000, finalization_reserve: 50_000, min_envelope: 10 },
      output_byte_limit: 1_000_000,
      source_index: { ...execution, kind: "cached_local", index: indexBinding, preparation_path: prepPathA, preparation_identity: chainIdentity(prepPayloadA) }
    });
    const chainConfigAPath = join(root, "chain-a.json");
    writeFileSync(chainConfigAPath, JSON.stringify(chainConfigA, null, 2));

    const manifestIn = join(root, "manifest_in.json"), outDir = join(root, "derived-out"), manifestOut = join(root, "manifest_out.json");
    writeFileSync(manifestIn, JSON.stringify({
      schema_version: 1,
      lme60: [
        { question_id: "q-alpha", snapshot_path: snapA, snapshot_sha256: seededA.sha256, workspace_id: "ws-alpha", chain_config_path: chainConfigAPath },
        { question_id: "q-beta", snapshot_path: snapB, snapshot_sha256: seededB.sha256, workspace_id: "ws-beta" }
      ]
    }, null, 2));

    let bindCalls = 0, closeCalls = 0;
    const embeddedTexts: string[] = [];
    const embeddedRoles: Array<string | undefined> = [];
    vi.spyOn(LocalOnnxEmbeddingClient.prototype, "bindSourceEmbedding").mockImplementation(async (options) => {
      bindCalls += 1;
      expect(options.windowing).toBe("recorded-message-windows.v1");
      expect(options.representation).toEqual(PAIRED_REPRESENTATION);
      return {
        status: "ready", profile, profile_id: sourceIndexProfileId(profile, fieldContractSha256),
        embedInputs: async (inputs) => inputs.map((input) => {
          embeddedTexts.push(input.text);
          embeddedRoles.push(input.role);
          return prepareEmbeddedResult(input, profile);
        })
      };
    });
    vi.spyOn(LocalOnnxEmbeddingClient.prototype, "close").mockImplementation(async () => { closeCalls += 1; });

    expect(await runPreproduceManifestCommand([
      "--manifest", manifestIn, "--out-dir", outDir, "--manifest-out", manifestOut,
      "--complete-statement-relations", "--model-cache", modelCacheDir
    ])).toBe(0);
    expect(sha256File(snapA)).toBe(seededA.sha256);
    expect(sha256File(snapB)).toBe(seededB.sha256);
    expect(bindCalls).toBe(1);
    expect(closeCalls).toBe(1);
    expect(embeddedTexts.sort()).toEqual(["lease renewal month", "security deposit amount", "user apartment rent budget"]);
    expect(embeddedRoles).toEqual(["passage", "passage", "passage"]);

    const rewritten = JSON.parse(readFileSync(manifestOut, "utf8")) as {
      lme60: Array<{ snapshot_path: string; snapshot_sha256: string; chain_config_path?: string }>;
    };
    for (const [itemOut, expectedVectors, workspaceId, rootKeys] of [
      [rewritten.lme60[0]!, 3, "ws-alpha", seededA.statementRootKeys],
      [rewritten.lme60[1]!, 2, "ws-beta", seededB.statementRootKeys]
    ] as const) {
      expect(hashRegularFileNoFollow(itemOut.snapshot_path)).toBe(itemOut.snapshot_sha256);
      expect(existsSync(`${itemOut.snapshot_path}-wal`)).toBe(false);
      expect(existsSync(`${itemOut.snapshot_path}-shm`)).toBe(false);
      const db = new BetterSqlite3(itemOut.snapshot_path, { readonly: true, fileMustExist: true });
      try {
        expect(db.prepare("SELECT COUNT(*) AS n FROM source_statement_relation_pending WHERE workspace_id = ?").get(workspaceId)).toEqual({ n: 0 });
        expect(db.prepare("SELECT COUNT(*) AS n FROM source_statement_relation_vectors WHERE workspace_id = ?").get(workspaceId)).toEqual({ n: expectedVectors });
        const repo = new SqliteSourceIndexRepository(new StorageDatabase(itemOut.snapshot_path, db), fieldContractSha256);
        const vecRead = repo.readStatementRelationVectors(workspaceId, rootKeys, {
          work_units: 100_000, memory_bytes: 1_000_000
        });
        expect(vecRead.status).toBe("ready");
        if (vecRead.status === "ready") expect(vecRead.vectors.every((v) => v instanceof Float32Array && v.length === 4)).toBe(true);
      } finally { db.close(); }
    }

    const receipt = JSON.parse(readFileSync(join(outDir, "preproduction_receipt.json"), "utf8")) as {
      snapshots: Array<{
        before: { source_statement_relation_vectors: number; source_statement_relation_pending: number };
        after: { source_statement_relation_vectors: number; source_statement_relation_pending: number };
      }>;
    };
    expect(receipt.snapshots[0]!.before).toMatchObject({ source_statement_relation_vectors: 0, source_statement_relation_pending: 3 });
    expect(receipt.snapshots[0]!.after).toMatchObject({ source_statement_relation_vectors: 3, source_statement_relation_pending: 0 });
    expect(receipt.snapshots[1]!.before).toMatchObject({ source_statement_relation_vectors: 0, source_statement_relation_pending: 2 });
    expect(receipt.snapshots[1]!.after).toMatchObject({ source_statement_relation_vectors: 2, source_statement_relation_pending: 0 });

    const outA = rewritten.lme60[0]!;
    const rewrittenChainA = SemanticChainConfigSchema.parse(JSON.parse(readFileSync(outA.chain_config_path!, "utf8")));
    expect(inspectSemanticChainSourceIndex(outA.snapshot_path, "ws-alpha", rewrittenChainA.budget).complete).toBe(true);
    expect(() => assertSemanticChainSourceIndex(rewrittenChainA)).not.toThrow();

    const qaManifest = join(root, "qa_manifest.json");
    writeFileSync(qaManifest, JSON.stringify({
      lme60: [{ question_id: "q-alpha", question: "Rent?", gold_answer: "1200", chain_config_path: outA.chain_config_path }]
    }));
    const openSnaps = new Map<string, OpenAdmittedRegularFile>();
    try {
      const preflight = preflightManifestQaRun({ manifest: qaManifest, out: join(root, "qa-out") }, openSnaps);
      expect(preflight.preflighted[0]!.snapshot.sha256).toBe(outA.snapshot_sha256);
    } finally { closeAllOpenSnapshots(openSnaps); }
  });

  it("keeps statement_relation_pending untouched by default when --complete-statement-relations is omitted", async () => {
    const root = mkdtempSync(join(tmpdir(), "preproduce-overlay-default-off-"));
    roots.push(root);
    const snap = join(root, "snap.sqlite");
    const seeded = createReadySnapshotWithPendingRelations({ dbPath: snap, workspaceId: "ws-off", relations: ["alpha relation", "beta relation"] });
    const bindSpy = vi.spyOn(LocalOnnxEmbeddingClient.prototype, "bindSourceEmbedding");
    const manifestIn = join(root, "in.json"), outDir = join(root, "out"), manifestOut = join(root, "out.json");
    writeFileSync(manifestIn, JSON.stringify({ panel24: [{ question_id: "q1", snapshot_path: snap, snapshot_sha256: seeded.sha256, workspace_id: "ws-off" }] }));

    expect(await runPreproduceManifestCommand(["--manifest", manifestIn, "--out-dir", outDir, "--manifest-out", manifestOut])).toBe(0);
    expect(bindSpy).not.toHaveBeenCalled();
    const receipt = JSON.parse(readFileSync(join(outDir, "preproduction_receipt.json"), "utf8")) as {
      snapshots: Array<{
        before: { source_statement_relation_vectors: number; source_statement_relation_pending: number };
        after: { source_statement_relation_vectors: number; source_statement_relation_pending: number };
      }>;
    };
    expect(receipt.snapshots[0]!.before).toMatchObject({ source_statement_relation_vectors: 0, source_statement_relation_pending: 2 });
    expect(receipt.snapshots[0]!.after).toMatchObject({ source_statement_relation_vectors: 0, source_statement_relation_pending: 2 });
  });

  it("handles >64 pending targets, unavailable targets, and input_token_limit relations without infinite looping", async () => {
    const root = mkdtempSync(join(tmpdir(), "preproduce-overlay-batches-"));
    roots.push(root);
    const modelCacheDir = join(root, "model-cache");
    seedModelCacheFixture(modelCacheDir);
    const profile = makeProfile({ withRepresentation: false });
    const relations = ["overlong-token-limit-relation", ...Array.from({ length: 68 }, (_, i) => `relation-${String(i).padStart(3, "0")}`)];
    const snap = join(root, "snap-many.sqlite");
    const seeded = createReadySnapshotWithPendingRelations({ dbPath: snap, workspaceId: "ws-many", relations, profile, retireFirstCapsule: true });

    const batchSizes: number[] = [];
    vi.spyOn(LocalOnnxEmbeddingClient.prototype, "bindSourceEmbedding").mockResolvedValue({
      status: "ready", profile, profile_id: sourceIndexProfileId(profile, fieldContractSha256),
      embedInputs: async (inputs) => {
        batchSizes.push(inputs.length);
        return inputs.map((input) => input.text === "overlong-token-limit-relation"
          ? { status: "not_embedded", input_id: input.input_id, input_digest: hashContentDigest(input.text, fieldContractSha256), reason: "input_token_limit", token_count: 9000 }
          : prepareEmbeddedResult(input, profile));
      }
    });

    const manifestIn = join(root, "in.json"), outDir = join(root, "out"), manifestOut = join(root, "out.json");
    writeFileSync(manifestIn, JSON.stringify({ lme60: [{ question_id: "q-many", snapshot_path: snap, snapshot_sha256: seeded.sha256, workspace_id: "ws-many" }] }));
    expect(await runPreproduceManifestCommand([
      "--manifest", manifestIn, "--out-dir", outDir, "--manifest-out", manifestOut,
      "--complete-statement-relations", "--model-cache", modelCacheDir
    ])).toBe(0);

    expect(batchSizes).toEqual([64, 5]);
    const rewritten = JSON.parse(readFileSync(manifestOut, "utf8")) as { lme60: Array<{ snapshot_path: string }> };
    const db = new BetterSqlite3(rewritten.lme60[0]!.snapshot_path, { readonly: true, fileMustExist: true });
    try {
      expect(db.prepare("SELECT COUNT(*) AS n FROM source_statement_relation_vectors WHERE workspace_id = 'ws-many'").get()).toEqual({ n: 68 });
      expect(db.prepare("SELECT COUNT(*) AS n FROM source_statement_relation_pending WHERE workspace_id = 'ws-many'").get()).toEqual({ n: 1 });
    } finally { db.close(); }
  });

  it("fails closed on missing model cache, profile mismatch, or runtime error while closing ONNX clients in finally", async () => {
    const root = mkdtempSync(join(tmpdir(), "preproduce-overlay-fail-closed-"));
    roots.push(root);
    const snap = join(root, "snap.sqlite");
    const seeded = createReadySnapshotWithPendingRelations({ dbPath: snap, workspaceId: "ws-fail", relations: ["some relation"] });
    const manifestIn = join(root, "in.json");
    writeFileSync(manifestIn, JSON.stringify({ panel24: [{ question_id: "q-fail", snapshot_path: snap, snapshot_sha256: seeded.sha256, workspace_id: "ws-fail" }] }));

    const res1 = await runWithCapturedStderr([
      "--manifest", manifestIn, "--out-dir", join(root, "out-1"), "--manifest-out", join(root, "m1.json"), "--complete-statement-relations"
    ]);
    expect(res1.code).toBe(2);
    expect(res1.stderr).toContain("no local model cache_root or --model-cache");

    const cacheDir = join(root, "cache");
    seedModelCacheFixture(cacheDir);
    const mismatchedProfile = makeProfile({ dimensions: 384 });
    let closedCount = 0;
    vi.spyOn(LocalOnnxEmbeddingClient.prototype, "bindSourceEmbedding").mockResolvedValue({
      status: "ready", profile: mismatchedProfile, profile_id: sourceIndexProfileId(mismatchedProfile, fieldContractSha256), embedInputs: async () => []
    });
    vi.spyOn(LocalOnnxEmbeddingClient.prototype, "close").mockImplementation(async () => { closedCount += 1; });
    const res2 = await runWithCapturedStderr([
      "--manifest", manifestIn, "--out-dir", join(root, "out-2"), "--manifest-out", join(root, "m2.json"),
      "--complete-statement-relations", "--model-cache", cacheDir
    ]);
    expect(res2.code).toBe(2);
    expect(res2.stderr).toContain("profile mismatch");
    expect(closedCount).toBe(1);

    const validProfile = makeProfile();
    vi.spyOn(LocalOnnxEmbeddingClient.prototype, "bindSourceEmbedding").mockResolvedValue({
      status: "ready", profile: validProfile, profile_id: sourceIndexProfileId(validProfile, fieldContractSha256),
      embedInputs: async (inputs) => inputs.map((input) => ({
        status: "not_embedded", input_id: input.input_id, input_digest: hashContentDigest(input.text, fieldContractSha256),
        reason: "inference_failed", token_count: null
      }))
    });
    const res3 = await runWithCapturedStderr([
      "--manifest", manifestIn, "--out-dir", join(root, "out-3"), "--manifest-out", join(root, "m3.json"),
      "--complete-statement-relations", "--model-cache", cacheDir
    ]);
    expect(res3.code).toBe(2);
    expect(res3.stderr).toContain("inference_failed");
    expect(closedCount).toBe(2);
  });
});
