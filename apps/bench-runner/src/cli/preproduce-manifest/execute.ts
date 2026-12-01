import { lstatSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import BetterSqlite3 from "better-sqlite3";
import { AlayaError } from "@do-soul/alaya-protocol";
import {
  assertNotHeldOut,
  resolveKernelPath
} from "../manifest-qa/held-out.js";
import {
  assertLiveAdmittedDescriptorPath,
  openAndHashAdmittedRegularFile,
  readAdmittedRegularUtf8File,
  sameStatIdentity,
  type OpenAdmittedRegularFile
} from "../manifest-qa/items.js";
import {
  assertNoSymlinkOrHardLinkTarget,
  closeAllOpenSnapshots,
  ensureContainedPhysicalDirectory
} from "../manifest-qa/preflight.js";
import type { PreproduceManifestArgs } from "./args.js";
import {
  assertDerivedTargetSafe,
  assertDirectoryTargetNotSymlink,
  assertParentDirectoryWritableIfExists,
  commitStagedOutputs,
  queueStagedWrite,
  sha256Utf8,
  validateOutputNonOverlap,
  validateWritableOutputTarget,
  writeTempAndRenameNoFollow,
  type StagedOutputFile
} from "./io.js";
import {
  asNonEmptyString,
  asObjectRecord,
  assertAdmittedSnapshotDigests,
  buildDerivedPreparationEnvelope,
  buildExpectedPreparationBinding,
  loadManifestForPreproduction,
  parseAndVerifyPreparationEnvelope,
  rewriteConfigObject,
  rewriteManifestItem,
  type DerivedPreparationRewrite,
  type LoadedManifestDocument,
  type ParsedPreproduceItem,
  type RewrittenSnapshotTarget
} from "./manifest.js";
import {
  assertQuiescentSourceSqlite,
  materializeDerivedSnapshot,
  type DerivedSnapshotReceipt,
  type MaterializeSnapshotResult
} from "./materialize.js";
import {
  createStatementRelationOverlaySession,
  type StatementRelationOverlaySession
} from "./statement-relation-overlay.js";

type AdmittedPrepFile = ReturnType<typeof readAdmittedRegularUtf8File>;

interface PreflightResult {
  readonly boundOutDir: string;
  readonly boundManifestOut: string;
  readonly boundModelCache?: string;
  readonly loaded: LoadedManifestDocument;
  readonly snapshotShaByKey: ReadonlyMap<string, string>;
  readonly cacheRootBySnapshotWorkspace: ReadonlyMap<string, string>;
  readonly admittedInputDevInos: ReadonlySet<string>;
}

export async function runPreproduceManifest(args: PreproduceManifestArgs): Promise<number> {
  const openSnapshots = new Map<string, OpenAdmittedRegularFile>();
  const pendingStagedSnapshots: MaterializeSnapshotResult[] = [];
  const overlaySession = args.completeStatementRelations ? createStatementRelationOverlaySession() : undefined;
  try {
    const preflight = preflightPreproduceInputs(args, openSnapshots);
    ensureContainedPhysicalDirectory(preflight.boundOutDir, preflight.boundOutDir, "out-dir", false);
    ensureContainedPhysicalDirectory(preflight.boundOutDir, join(preflight.boundOutDir, "snapshots"), "snapshots", false);
    const materialized = await materializeUniqueSnapshots(
      preflight.boundOutDir,
      preflight.loaded.items,
      openSnapshots,
      pendingStagedSnapshots,
      {
        completeStatementRelations: args.completeStatementRelations,
        cacheRootBySnapshotWorkspace: preflight.cacheRootBySnapshotWorkspace,
        ...(preflight.boundModelCache === undefined ? {} : { fallbackModelCache: preflight.boundModelCache }),
        ...(overlaySession === undefined ? {} : { overlaySession })
      }
    );
    closeAllOpenSnapshots(openSnapshots);

    const stagedWrites: StagedOutputFile[] = [];
    const rewrittenManifest = buildRewrittenManifest(preflight, materialized, stagedWrites);
    const receiptPath = join(preflight.boundOutDir, "preproduction_receipt.json");
    validateWritableOutputTarget(receiptPath, "preproduction_receipt.json", preflight.admittedInputDevInos);
    assertParentDirectoryWritableIfExists(preflight.boundOutDir, "out-dir");
    validateWritableOutputTarget(preflight.boundManifestOut, "manifest-out", preflight.admittedInputDevInos);

    const receipt = buildPreproductionReceipt(preflight, materialized);
    commitStagedOutputs(
      preflight.boundOutDir,
      preflight.admittedInputDevInos,
      pendingStagedSnapshots,
      stagedWrites
    );
    writeTempAndRenameNoFollow(
      preflight.boundManifestOut,
      `${JSON.stringify(rewrittenManifest, null, 2)}\n`,
      "manifest-out",
      preflight.admittedInputDevInos
    );
    writeTempAndRenameNoFollow(
      receiptPath,
      `${JSON.stringify(receipt, null, 2)}\n`,
      "preproduction_receipt.json",
      preflight.admittedInputDevInos
    );
    return 0;
  } finally {
    try {
      await overlaySession?.close();
    } finally {
      for (const mat of pendingStagedSnapshots) {
        rmSync(mat.stageDir, { recursive: true, force: true });
      }
      closeAllOpenSnapshots(openSnapshots);
    }
  }
}

function preflightPreproduceInputs(
  args: PreproduceManifestArgs,
  openSnapshots: Map<string, OpenAdmittedRegularFile>
): PreflightResult {
  assertNotHeldOut(args.manifest);
  assertNotHeldOut(args.outDir);
  assertNotHeldOut(args.manifestOut);
  assertDirectoryTargetNotSymlink(args.outDir, "out-dir");
  const boundOutDir = resolveKernelPath(args.outDir);
  assertNotHeldOut(boundOutDir);
  assertDirectoryTargetNotSymlink(boundOutDir, "out-dir");

  assertDerivedTargetSafe(args.manifestOut, "manifest-out");
  const boundManifestOut = resolveKernelPath(args.manifestOut);
  assertDerivedTargetSafe(boundManifestOut, "manifest-out");
  assertDirectoryTargetNotSymlink(dirname(boundManifestOut), "manifest-out parent");

  let boundModelCache: string | undefined;
  if (args.modelCache !== undefined) {
    assertNotHeldOut(args.modelCache);
    assertDirectoryTargetNotSymlink(args.modelCache, "model-cache");
    boundModelCache = resolveKernelPath(args.modelCache);
    assertNotHeldOut(boundModelCache);
    assertDirectoryTargetNotSymlink(boundModelCache, "model-cache");
  }

  const loaded = loadManifestForPreproduction(args.manifest);
  const admittedInputDevInos = new Set<string>(loaded.inputDevInos);
  validateOutputNonOverlap(
    boundOutDir,
    boundManifestOut,
    boundModelCache === undefined ? loaded.inputPaths : [...loaded.inputPaths, boundModelCache]
  );

  const snapshotShaByKey = admitAndCheckSnapshots(loaded.items, boundOutDir, boundManifestOut, openSnapshots, admittedInputDevInos);
  assertAdmittedSnapshotDigests(loaded.items, openSnapshots);
  const cacheRootBySnapshotWorkspace = verifyItemPreparations(
    loaded.items,
    openSnapshots,
    boundOutDir,
    boundManifestOut,
    admittedInputDevInos
  );
  return {
    boundOutDir,
    boundManifestOut,
    ...(boundModelCache === undefined ? {} : { boundModelCache }),
    loaded,
    snapshotShaByKey,
    cacheRootBySnapshotWorkspace,
    admittedInputDevInos
  };
}

function admitAndCheckSnapshots(
  items: readonly ParsedPreproduceItem[],
  boundOutDir: string,
  boundManifestOut: string,
  openSnapshots: Map<string, OpenAdmittedRegularFile>,
  admittedInputDevInos: Set<string>
): Map<string, string> {
  const snapshotShaByKey = new Map<string, string>();
  for (const item of items) {
    const key = resolveKernelPath(item.snapshotPath);
    let opened = openSnapshots.get(key);
    if (opened === undefined) {
      opened = openAndHashAdmittedRegularFile(item.snapshotPath, "snapshot_path");
      openSnapshots.set(key, opened);
      admittedInputDevInos.add(`${opened.dev}:${opened.ino}`);
      validateOutputNonOverlap(boundOutDir, boundManifestOut, [opened.realPath]);
      assertQuiescentSourceSqlite(opened.realPath, "snapshot");
    }
    snapshotShaByKey.set(key, opened.sha256);
  }
  return snapshotShaByKey;
}

function readSingleWorkspaceIdFromAdmittedSource(
  opened: OpenAdmittedRegularFile,
  cache: Map<string, string>
): string {
  const cached = cache.get(opened.realPath);
  if (cached !== undefined) return cached;
  assertLiveAdmittedDescriptorPath(opened, "snapshot_path", "before workspace read");
  const db = new BetterSqlite3(opened.realPath, { readonly: true, fileMustExist: true });
  try {
    const rows = db.prepare(
      "SELECT workspace_id FROM workspaces ORDER BY workspace_id ASC"
    ).all() as Array<{ readonly workspace_id: string }>;
    if (rows.length !== 1 || typeof rows[0]?.workspace_id !== "string" || rows[0].workspace_id.length === 0) {
      throw new AlayaError(
        "VALIDATION",
        `snapshot must have a unique workspace_id when manifest omits workspace_id (found ${rows.length})`
      );
    }
    cache.set(opened.realPath, rows[0].workspace_id);
    return rows[0].workspace_id;
  } finally {
    db.close();
  }
}

function verifyItemPreparations(
  items: readonly ParsedPreproduceItem[],
  openSnapshots: ReadonlyMap<string, OpenAdmittedRegularFile>,
  boundOutDir: string,
  boundManifestOut: string,
  admittedInputDevInos: Set<string>
): ReadonlyMap<string, string> {
  const prepFileCache = new Map<string, AdmittedPrepFile>();
  const singleWorkspaceCache = new Map<string, string>();
  const cacheRootBySnapshotWorkspace = new Map<string, string>();
  for (const item of items) {
    const opened = openSnapshots.get(resolveKernelPath(item.snapshotPath))!;
    for (const cfg of [item.inlineConfig, item.inlineChainConfig, item.chainConfigObject]) {
      if (cfg === undefined) continue;
      const sourceIndex = asObjectRecord(cfg.source_index);
      const prepPath = asNonEmptyString(sourceIndex?.preparation_path);
      if (sourceIndex === undefined || prepPath === undefined) continue;
      const admitted = readPreparationOnce(prepPath, prepFileCache, admittedInputDevInos);
      validateOutputNonOverlap(boundOutDir, boundManifestOut, [admitted.realPath]);
      const resolvedWorkspaceId = asNonEmptyString(cfg.workspace_id) ?? item.workspaceId ??
        readSingleWorkspaceIdFromAdmittedSource(opened, singleWorkspaceCache);
      const binding = buildExpectedPreparationBinding(cfg, item, sourceIndex, opened.sha256, resolvedWorkspaceId);
      const payload = parseAndVerifyPreparationEnvelope(admitted.text, binding);
      const rawCacheRoot = asNonEmptyString(asObjectRecord(payload.execution)?.cache_root);
      for (const nested of [payload.snapshot_path, rawCacheRoot]) {
        if (typeof nested === "string" && nested.length > 0) assertNotHeldOut(nested);
      }
      if (rawCacheRoot !== undefined) {
        const resolvedCacheRoot = resolveKernelPath(rawCacheRoot);
        assertNotHeldOut(resolvedCacheRoot);
        const key = `${opened.sha256}\u0000${resolvedWorkspaceId}`;
        const existing = cacheRootBySnapshotWorkspace.get(key);
        if (existing !== undefined && existing !== resolvedCacheRoot) {
          throw new AlayaError(
            "CONFLICT",
            `conflicting source_index execution.cache_root for workspace '${resolvedWorkspaceId}'`
          );
        }
        cacheRootBySnapshotWorkspace.set(key, resolvedCacheRoot);
      }
    }
  }
  return cacheRootBySnapshotWorkspace;
}

function readPreparationOnce(
  prepPath: string,
  cache: Map<string, AdmittedPrepFile>,
  admittedInputDevInos: Set<string>
): AdmittedPrepFile {
  assertNotHeldOut(prepPath);
  assertNoSymlinkOrHardLinkTarget(prepPath, "source_index.preparation_path");
  const key = resolveKernelPath(prepPath);
  const cached = cache.get(key);
  if (cached !== undefined) {
    assertNoSymlinkOrHardLinkTarget(key, "source_index.preparation_path");
    const st = lstatSync(key);
    if (!sameStatIdentity(st, cached)) {
      throw new AlayaError("CONFLICT", `preparation_path inode changed: ${key}`);
    }
    return cached;
  }
  const admitted = readAdmittedRegularUtf8File(prepPath, "source_index.preparation_path");
  admittedInputDevInos.add(`${admitted.dev}:${admitted.ino}`);
  cache.set(admitted.realPath, admitted);
  return admitted;
}

async function materializeUniqueSnapshots(
  boundOutDir: string,
  items: readonly ParsedPreproduceItem[],
  openSnapshots: ReadonlyMap<string, OpenAdmittedRegularFile>,
  pendingStagedSnapshots: MaterializeSnapshotResult[],
  overlayOptions: Readonly<{
    readonly completeStatementRelations: boolean;
    readonly cacheRootBySnapshotWorkspace: ReadonlyMap<string, string>;
    readonly fallbackModelCache?: string;
    readonly overlaySession?: StatementRelationOverlaySession;
  }>
): Promise<ReadonlyMap<string, MaterializeSnapshotResult>> {
  const bySha256 = new Map<string, {
    source: OpenAdmittedRegularFile;
    workspaces: (string | undefined)[];
    seenWorkspaces: Set<string>;
  }>();
  for (const item of items) {
    const source = openSnapshots.get(resolveKernelPath(item.snapshotPath))!;
    const shaKey = source.sha256;
    const wsKey = item.workspaceId ?? "\u0000";
    let entry = bySha256.get(shaKey);
    if (entry === undefined) {
      entry = { source, workspaces: [], seenWorkspaces: new Set() };
      bySha256.set(shaKey, entry);
    }
    if (!entry.seenWorkspaces.has(wsKey)) {
      entry.seenWorkspaces.add(wsKey);
      entry.workspaces.push(item.workspaceId);
    }
  }
  const results = new Map<string, MaterializeSnapshotResult>();
  for (const [shaKey, entry] of bySha256) {
    const cacheRootByWorkspace = extractWorkspaceCacheRootsForSnapshot(
      shaKey,
      overlayOptions.cacheRootBySnapshotWorkspace
    );
    const mat = await materializeDerivedSnapshot({
      boundOutDir,
      source: entry.source,
      requestedWorkspaceIds: entry.workspaces,
      completeStatementRelations: overlayOptions.completeStatementRelations,
      cacheRootByWorkspace,
      ...(overlayOptions.fallbackModelCache === undefined ? {} : { fallbackModelCache: overlayOptions.fallbackModelCache }),
      ...(overlayOptions.overlaySession === undefined ? {} : { overlaySession: overlayOptions.overlaySession })
    });
    results.set(shaKey, mat);
    pendingStagedSnapshots.push(mat);
  }
  return results;
}

function extractWorkspaceCacheRootsForSnapshot(
  snapshotSha256: string,
  cacheRootBySnapshotWorkspace: ReadonlyMap<string, string>
): ReadonlyMap<string, string> {
  const prefix = `${snapshotSha256}\u0000`;
  const byWorkspace = new Map<string, string>();
  for (const [key, cacheRoot] of cacheRootBySnapshotWorkspace) {
    if (key.startsWith(prefix)) {
      byWorkspace.set(key.slice(prefix.length), cacheRoot);
    }
  }
  return byWorkspace;
}

function buildRewrittenManifest(
  preflight: PreflightResult,
  materialized: ReadonlyMap<string, MaterializeSnapshotResult>,
  stagedWrites: StagedOutputFile[]
): Record<string, unknown> {
  const prepCache = new Map<string, DerivedPreparationRewrite>();
  const configCache = new Map<string, string>();
  const itemLookup = new Map<string, ParsedPreproduceItem>(
    preflight.loaded.items.map((item) => [`${item.cohort}\u0000${item.index}`, item])
  );
  const nextDoc: Record<string, unknown> = { ...preflight.loaded.document };
  for (const cohort of preflight.loaded.cohortKeys) {
    const rawValue = preflight.loaded.document[cohort];
    const rewriteEntry = (rawEntry: unknown, index: number): unknown => {
      const parsed = itemLookup.get(`${cohort}\u0000${index}`)!;
      const sourceSha = preflight.snapshotShaByKey.get(resolveKernelPath(parsed.snapshotPath))!;
      const mat = materialized.get(sourceSha)!;
      const target: RewrittenSnapshotTarget = {
        derivedPath: mat.derivedPath,
        derivedSha256: mat.derivedSha256,
        workspaceId: parsed.workspaceId ?? mat.singleWorkspaceId ?? mat.resolvedWorkspaces[0] ?? ""
      };
      const rewritePreparation = (ownerConfig: Record<string, unknown>, sourceIndex: Record<string, unknown>) =>
        rewriteSourceIndexPreparation(
          preflight.boundOutDir, ownerConfig, parsed, sourceIndex, sourceSha, target, prepCache, stagedWrites
        );
      const derivedChainConfigPath = parsed.chainConfigPath === undefined
        ? undefined
        : stageDerivedChainConfig(preflight.boundOutDir, parsed, target, rewritePreparation, configCache, stagedWrites);
      return rewriteManifestItem(asObjectRecord(rawEntry)!, target, {
        ...(derivedChainConfigPath === undefined ? {} : { derivedChainConfigPath }),
        rewritePreparation
      });
    };
    if (Array.isArray(rawValue)) {
      nextDoc[cohort] = rawValue.map(rewriteEntry);
    } else {
      const wrapped = asObjectRecord(rawValue)!;
      nextDoc[cohort] = { ...wrapped, items: (wrapped.items as unknown[]).map(rewriteEntry) };
    }
  }
  return nextDoc;
}

function rewriteSourceIndexPreparation(
  boundOutDir: string,
  ownerConfig: Record<string, unknown>,
  parsed: ParsedPreproduceItem,
  sourceIndex: Record<string, unknown>,
  sourceSha: string,
  target: RewrittenSnapshotTarget,
  prepCache: Map<string, DerivedPreparationRewrite>,
  stagedWrites: StagedOutputFile[]
): Record<string, unknown> {
  if (typeof sourceIndex.preparation_path !== "string" || sourceIndex.preparation_path.length === 0) {
    return sourceIndex;
  }
  const cacheKey = `${resolveKernelPath(sourceIndex.preparation_path)}\u0000${target.derivedSha256}\u0000${target.workspaceId}`;
  let rewritten = prepCache.get(cacheKey);
  if (rewritten === undefined) {
    const admitted = readAdmittedRegularUtf8File(sourceIndex.preparation_path, "source_index.preparation_path");
    const binding = buildExpectedPreparationBinding(ownerConfig, parsed, sourceIndex, sourceSha, target.workspaceId);
    const envelope = buildDerivedPreparationEnvelope(admitted.text, target.derivedPath, target.derivedSha256, binding);
    const derivedPath = join(
      boundOutDir,
      "snapshots",
      target.derivedSha256,
      `source-index-preparation-${envelope.identity.slice(0, 24)}.json`
    );
    assertDerivedTargetSafe(derivedPath, "derived preparation");
    queueStagedWrite(stagedWrites, {
      targetPath: derivedPath,
      content: envelope.text,
      expectedSha256: sha256Utf8(envelope.text),
      label: "derived preparation",
      dirLabel: "derived snapshot directory"
    });
    rewritten = { derivedPath, derivedIdentity: envelope.identity };
    prepCache.set(cacheKey, rewritten);
  }
  return { ...sourceIndex, preparation_path: rewritten.derivedPath, preparation_identity: rewritten.derivedIdentity };
}

function stageDerivedChainConfig(
  boundOutDir: string,
  parsed: ParsedPreproduceItem,
  target: RewrittenSnapshotTarget,
  rewritePreparation: (ownerConfig: Record<string, unknown>, sourceIndex: Record<string, unknown>) => Record<string, unknown>,
  configCache: Map<string, string>,
  stagedWrites: StagedOutputFile[]
): string {
  const cacheKey = `${parsed.chainConfigRealPath!}\u0000${target.derivedSha256}\u0000${target.workspaceId}`;
  const existing = configCache.get(cacheKey);
  if (existing !== undefined) return existing;
  const configsDir = join(boundOutDir, "configs");
  assertDirectoryTargetNotSymlink(configsDir, "configs");
  const updated = rewriteConfigObject(parsed.chainConfigObject!, target, rewritePreparation);
  const content = `${JSON.stringify(updated, null, 2)}\n`;
  const contentSha256 = sha256Utf8(content);
  const derivedPath = join(configsDir, `${contentSha256.slice(0, 24)}-chain-config.json`);
  assertDerivedTargetSafe(derivedPath, "derived chain_config_path");
  queueStagedWrite(stagedWrites, {
    targetPath: derivedPath,
    content,
    expectedSha256: contentSha256,
    label: "derived chain_config_path",
    dirLabel: "configs"
  });
  configCache.set(cacheKey, derivedPath);
  return derivedPath;
}

function buildPreproductionReceipt(
  preflight: PreflightResult,
  materialized: ReadonlyMap<string, MaterializeSnapshotResult>
): Record<string, unknown> {
  const snapshots: DerivedSnapshotReceipt[] = [...materialized.values()].map((entry) => entry.receipt);
  return {
    schema_version: 1,
    kind: "alaya.bench.preproduce_manifest_receipt",
    input_manifest_path: preflight.loaded.manifestRealPath,
    output_manifest_path: preflight.boundManifestOut,
    out_dir: preflight.boundOutDir,
    cohorts: preflight.loaded.cohortKeys,
    item_count: preflight.loaded.items.length,
    unique_snapshot_count: snapshots.length,
    held_out_snapshot_dbs_opened: 0,
    snapshots
  };
}
