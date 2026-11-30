import {
  closeSync,
  constants as fsConstants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  writeSync
} from "node:fs";
import { dirname, join } from "node:path";
import { AlayaError } from "@do-soul/alaya-protocol";
import {
  assertNotHeldOut,
  isKernelContainedPath,
  isKernelPhysicalNamedPath,
  kernelPathsOverlap,
  resolveKernelPath
} from "../manifest-qa/held-out.js";
import {
  openAndHashAdmittedRegularFile,
  readAdmittedRegularUtf8File,
  type OpenAdmittedRegularFile
} from "../manifest-qa/items.js";
import {
  assertNoSymlinkOrHardLinkTarget,
  closeAllOpenSnapshots,
  ensureContainedPhysicalDirectory
} from "../manifest-qa/preflight.js";
import type { PreproduceManifestArgs } from "./args.js";
import {
  asObjectRecord,
  assertAdmittedSnapshotDigests,
  assertDerivedTargetSafe,
  buildDerivedPreparationEnvelope,
  loadManifestForPreproduction,
  rewriteConfigObject,
  rewriteManifestItem,
  shortKeyHash,
  type DerivedPreparationRewrite,
  type LoadedManifestDocument,
  type ParsedPreproduceItem,
  type RewrittenSnapshotTarget
} from "./manifest.js";
import {
  materializeDerivedSnapshot,
  type DerivedSnapshotReceipt,
  type MaterializeSnapshotResult
} from "./materialize.js";

export async function runPreproduceManifest(args: PreproduceManifestArgs): Promise<number> {
  const openSnapshots = new Map<string, OpenAdmittedRegularFile>();
  try {
    const preflight = preflightPreproduceInputs(args, openSnapshots);
    ensureContainedPhysicalDirectory(preflight.boundOutDir, preflight.boundOutDir, "out-dir", false);
    ensureContainedPhysicalDirectory(
      preflight.boundOutDir,
      join(preflight.boundOutDir, "snapshots"),
      "snapshots",
      false
    );
    const materialized = await materializeUniqueSnapshots(preflight.boundOutDir, preflight.loaded.items, openSnapshots);
    closeAllOpenSnapshots(openSnapshots);

    const rewrittenManifest = buildRewrittenManifest(preflight.boundOutDir, preflight.loaded, materialized);
    const receiptPath = join(preflight.boundOutDir, "preproduction_receipt.json");
    assertDerivedTargetSafe(receiptPath, "preproduction_receipt.json");
    assertDerivedTargetSafe(preflight.boundManifestOut, "manifest-out");

    const receipt = buildPreproductionReceipt(preflight, materialized);
    writeRegularOutputNoFollow(preflight.boundManifestOut, `${JSON.stringify(rewrittenManifest, null, 2)}\n`, "manifest-out");
    writeRegularOutputNoFollow(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, "preproduction_receipt.json");
    return 0;
  } finally {
    closeAllOpenSnapshots(openSnapshots);
  }
}

function preflightPreproduceInputs(
  args: PreproduceManifestArgs,
  openSnapshots: Map<string, OpenAdmittedRegularFile>
): Readonly<{
  readonly boundOutDir: string;
  readonly boundManifestOut: string;
  readonly loaded: LoadedManifestDocument;
}> {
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

  const loaded = loadManifestForPreproduction(args.manifest);
  validateOutputNonOverlap(boundOutDir, boundManifestOut, loaded.inputPaths);

  const prefixCheck = new Map<string, string>();
  for (const item of loaded.items) {
    const key = resolveKernelPath(item.snapshotPath);
    if (!openSnapshots.has(key)) {
      const opened = openAndHashAdmittedRegularFile(item.snapshotPath, "snapshot_path");
      validateOutputNonOverlap(boundOutDir, boundManifestOut, [opened.realPath]);
      const prefix12 = opened.sha256.slice(0, 12);
      const priorSha = prefixCheck.get(prefix12);
      if (priorSha !== undefined && priorSha !== opened.sha256) {
        throw new AlayaError("CONFLICT", `snapshot sha256 prefix12 collision (${prefix12})`);
      }
      prefixCheck.set(prefix12, opened.sha256);
      openSnapshots.set(key, opened);
    }
  }
  assertAdmittedSnapshotDigests(loaded.items, openSnapshots);
  return { boundOutDir, boundManifestOut, loaded };
}

function assertDirectoryTargetNotSymlink(dirPath: string, label: string): void {
  const entry = lstatSync(dirPath, { throwIfNoEntry: false });
  if (entry === undefined) return;
  if (entry.isSymbolicLink() || !entry.isDirectory()) {
    throw new AlayaError("CONFLICT", `refusing non-directory or symlink target for ${label}: ${dirPath}`);
  }
}

function validateOutputNonOverlap(
  boundOutDir: string,
  boundManifestOut: string,
  inputPaths: readonly string[]
): void {
  const snapshotsDir = join(boundOutDir, "snapshots");
  const receiptPath = join(boundOutDir, "preproduction_receipt.json");
  assertDerivedTargetSafe(snapshotsDir, "snapshots");
  assertDerivedTargetSafe(receiptPath, "preproduction_receipt.json");
  if (kernelPathsOverlap(boundManifestOut, snapshotsDir) || kernelPathsOverlap(boundManifestOut, receiptPath)) {
    throw new AlayaError("CONFLICT", "manifest-out overlaps snapshots directory or preproduction_receipt.json");
  }
  for (const inputPath of inputPaths) {
    assertNotHeldOut(inputPath);
    if (kernelPathsOverlap(boundOutDir, inputPath)) {
      throw new AlayaError("CONFLICT", `out-dir overlaps input path: ${inputPath}`);
    }
    if (kernelPathsOverlap(boundManifestOut, inputPath)) {
      throw new AlayaError("CONFLICT", `manifest-out overlaps input path: ${inputPath}`);
    }
  }
}

async function materializeUniqueSnapshots(
  boundOutDir: string,
  items: readonly ParsedPreproduceItem[],
  openSnapshots: ReadonlyMap<string, OpenAdmittedRegularFile>
): Promise<ReadonlyMap<string, MaterializeSnapshotResult>> {
  const bySnapshot = new Map<string, { source: OpenAdmittedRegularFile; workspaces: (string | undefined)[]; dedupKeys: Set<string> }>();
  for (const item of items) {
    const key = resolveKernelPath(item.snapshotPath);
    const source = openSnapshots.get(key)!;
    const dedupKey = `${key}\u0000${item.workspaceId ?? ""}`;
    let entry = bySnapshot.get(key);
    if (entry === undefined) {
      entry = { source, workspaces: [], dedupKeys: new Set() };
      bySnapshot.set(key, entry);
    }
    if (!entry.dedupKeys.has(dedupKey)) {
      entry.dedupKeys.add(dedupKey);
      entry.workspaces.push(item.workspaceId);
    }
  }
  const results = new Map<string, MaterializeSnapshotResult>();
  for (const [key, entry] of bySnapshot) {
    results.set(key, await materializeDerivedSnapshot({
      boundOutDir,
      source: entry.source,
      requestedWorkspaceIds: entry.workspaces
    }));
  }
  return results;
}

function buildRewrittenManifest(
  boundOutDir: string,
  loaded: LoadedManifestDocument,
  materialized: ReadonlyMap<string, MaterializeSnapshotResult>
): Record<string, unknown> {
  const prepCache = new Map<string, DerivedPreparationRewrite>();
  const configCache = new Map<string, string>();
  const itemLookup = new Map<string, ParsedPreproduceItem>(
    loaded.items.map((item) => [`${item.cohort}\u0000${item.index}`, item])
  );
  const nextDoc: Record<string, unknown> = { ...loaded.document };
  for (const cohort of loaded.cohortKeys) {
    const rawValue = loaded.document[cohort];
    const rewriteEntry = (rawEntry: unknown, index: number): unknown => {
      const parsed = itemLookup.get(`${cohort}\u0000${index}`)!;
      const mat = materialized.get(resolveKernelPath(parsed.snapshotPath))!;
      const target: RewrittenSnapshotTarget = {
        derivedPath: mat.derivedPath,
        derivedSha256: mat.derivedSha256,
        workspaceId: parsed.workspaceId ?? mat.resolvedWorkspaces[0] ?? "",
        prefix12: mat.prefix12
      };
      const rewritePreparation = (sourceIndex: Record<string, unknown>) =>
        rewriteSourceIndexPreparation(boundOutDir, sourceIndex, target, prepCache);
      const derivedChainConfigPath = parsed.chainConfigPath === undefined
        ? undefined
        : writeDerivedChainConfig(boundOutDir, parsed, target, rewritePreparation, configCache);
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
  sourceIndex: Record<string, unknown>,
  target: RewrittenSnapshotTarget,
  prepCache: Map<string, DerivedPreparationRewrite>
): Record<string, unknown> {
  if (typeof sourceIndex.preparation_path !== "string" || sourceIndex.preparation_path.length === 0) {
    return sourceIndex;
  }
  const cacheKey = `${resolveKernelPath(sourceIndex.preparation_path)}\u0000${target.derivedSha256}`;
  let rewritten = prepCache.get(cacheKey);
  if (rewritten === undefined) {
    const admitted = readAdmittedRegularUtf8File(sourceIndex.preparation_path, "source_index.preparation_path");
    const envelope = buildDerivedPreparationEnvelope(admitted.text, target.derivedPath, target.derivedSha256);
    const derivedPath = join(boundOutDir, "snapshots", target.prefix12, `source-index-preparation-${shortKeyHash(cacheKey)}.json`);
    assertDerivedTargetSafe(derivedPath, "derived preparation");
    writeRegularOutputNoFollow(derivedPath, envelope.text, "derived preparation");
    rewritten = { derivedPath, derivedIdentity: envelope.identity };
    prepCache.set(cacheKey, rewritten);
  }
  return {
    ...sourceIndex,
    preparation_path: rewritten.derivedPath,
    preparation_identity: rewritten.derivedIdentity
  };
}

function writeDerivedChainConfig(
  boundOutDir: string,
  parsed: ParsedPreproduceItem,
  target: RewrittenSnapshotTarget,
  rewritePreparation: (sourceIndex: Record<string, unknown>) => Record<string, unknown>,
  configCache: Map<string, string>
): string {
  const cacheKey = `${parsed.chainConfigRealPath!}\u0000${target.derivedSha256}`;
  const existing = configCache.get(cacheKey);
  if (existing !== undefined) return existing;
  const configsDir = join(boundOutDir, "configs");
  ensureContainedPhysicalDirectory(boundOutDir, configsDir, "configs", false);
  const derivedPath = join(configsDir, `${shortKeyHash(cacheKey)}-chain-config.json`);
  assertDerivedTargetSafe(derivedPath, "derived chain_config_path");
  const updated = rewriteConfigObject(parsed.chainConfigObject!, target, rewritePreparation);
  writeRegularOutputNoFollow(derivedPath, `${JSON.stringify(updated, null, 2)}\n`, "derived chain_config_path");
  if (!isKernelPhysicalNamedPath(derivedPath) || !isKernelContainedPath(boundOutDir, derivedPath)) {
    throw new AlayaError("CONFLICT", `refusing uncontained derived chain_config_path: ${derivedPath}`);
  }
  configCache.set(cacheKey, derivedPath);
  return derivedPath;
}

function buildPreproductionReceipt(
  preflight: Readonly<{ readonly boundOutDir: string; readonly boundManifestOut: string; readonly loaded: LoadedManifestDocument }>,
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

function writeRegularOutputNoFollow(target: string, content: string, label: string): void {
  mkdirSync(dirname(target), { recursive: true });
  const bytes = Buffer.from(content, "utf8");
  const fd = openSync(
    target,
    fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_TRUNC | fsConstants.O_NOFOLLOW,
    0o600
  );
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1) {
      throw new AlayaError("CONFLICT", `output target is not a unique regular file (${label}): ${target}`);
    }
    let written = 0;
    while (written < bytes.length) {
      written += writeSync(fd, bytes, written, bytes.length - written);
    }
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}
