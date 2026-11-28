import { closeSync, lstatSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { AlayaError } from "@do-soul/alaya-protocol";
import { asPublicRecord } from "../../runs/qa/qa-public-recall.js";
import {
  SemanticChainConfigSchema,
  chainIdentity,
  writeChainArtifact,
  type SemanticChainConfig
} from "../../runs/recall-measurement/contract.js";
import { verifySemanticChainSourceIndexReport } from "../../runs/recall-measurement/source-index-binding.js";
import { semanticChainCacheInputPaths } from "../../runs/recall-measurement/inputs.js";
import { readCurrentExtractionAuthorityRevision } from "../../runs/extraction/authority/inspection.js";
import type { ManifestQaArgs } from "./args.js";
import {
  assertNotHeldOut,
  isKernelContainedPath,
  isKernelPhysicalNamedPath,
  kernelPathsOverlap,
  resolveKernelPath
} from "./held-out.js";
import {
  assertLiveAdmittedDescriptorPath,
  copyFromOpenAdmittedFile,
  openAndHashAdmittedRegularFile,
  parseManifestItemsFromText,
  readAdmittedRegularUtf8File,
  sameStatIdentity,
  type AdmittedRegularFile,
  type ManifestQaItem,
  type OpenAdmittedRegularFile
} from "./items.js";

export const OUTPUT_ARTIFACT_NAMES = [
  "verdicts.jsonl",
  "receipts.jsonl",
  "summary.json",
  "_scratch_snapshots",
  "_sessions",
  ".manifest-qa.lock"
] as const;

type AdmittedPreparationArtifact = AdmittedRegularFile & Readonly<{
  readonly sha256: string;
  readonly payload: Record<string, unknown>;
}>;

export type PreflightedManifestItem = Readonly<{
  readonly item: ManifestQaItem;
  readonly rawConfig: Record<string, unknown>;
  readonly snapshot: OpenAdmittedRegularFile;
  readonly preparation?: AdmittedPreparationArtifact;
}>;

export type ManifestQaGroup = Readonly<{
  readonly config: SemanticChainConfig;
  readonly items: readonly ManifestQaItem[];
}>;

export function preflightManifestQaRun(
  rawArgs: ManifestQaArgs,
  openSnapshots: Map<string, OpenAdmittedRegularFile>
): Readonly<{
  readonly boundOut: string;
  readonly boundCacheSqlite?: string;
  readonly preflighted: readonly PreflightedManifestItem[];
}> {
  const configCache = new Map<string, Record<string, unknown>>();
  const prepCache = new Map<string, AdmittedPreparationArtifact>();
  const manifestLoaded = preflightManifestQaPathsAndLoad(rawArgs);
  const args: ManifestQaArgs = {
    ...rawArgs,
    manifest: manifestLoaded.manifestRealPath,
    out: manifestLoaded.boundOut,
    ...(manifestLoaded.boundCacheSqlite === undefined ? {} : { cacheSqlite: manifestLoaded.boundCacheSqlite })
  };
  const items = parseManifestItemsFromText(args, manifestLoaded.manifestText);
  const preflighted = items.map((item) =>
    preflightAndAdmitItemConfig(args, item, openSnapshots, configCache, prepCache)
  );
  return {
    boundOut: manifestLoaded.boundOut,
    ...(manifestLoaded.boundCacheSqlite === undefined ? {} : { boundCacheSqlite: manifestLoaded.boundCacheSqlite }),
    preflighted
  };
}

export function closeAllOpenSnapshots(openSnapshots: Map<string, OpenAdmittedRegularFile>): void {
  for (const snap of openSnapshots.values()) {
    try { closeSync(snap.fd); } catch { /* Already closed */ }
  }
  openSnapshots.clear();
}

export function prepareContainedScratchDirectory(boundOut: string, scratch: string): void {
  assertNotHeldOut(scratch);
  const preExisting = lstatSync(scratch, { throwIfNoEntry: false });
  if (preExisting !== undefined) {
    throw new AlayaError("CONFLICT", `refusing pre-existing _scratch_snapshots entry: ${scratch}`);
  }
  try {
    mkdirSync(scratch, { recursive: false, mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "EEXIST") {
      throw new AlayaError("CONFLICT", `concurrent or pre-existing _scratch_snapshots claim refused: ${scratch}`);
    }
    throw error;
  }
  if (!isKernelPhysicalNamedPath(scratch) || !isKernelContainedPath(boundOut, scratch)) {
    throw new AlayaError("CONFLICT", `refusing uncontained directory for _scratch_snapshots: ${scratch}`);
  }
}

export function bindManifestQaGroups(
  preflighted: readonly PreflightedManifestItem[],
  out: string,
  scratch: string
): ManifestQaGroup[] {
  const copiedSnapshots = new Set<string>();
  const writtenPreparations = new Set<string>();
  const groups = new Map<string, { config: SemanticChainConfig; items: ManifestQaItem[] }>();
  for (const entry of preflighted) {
    const config = bindConfig(entry, out, scratch, copiedSnapshots, writtenPreparations);
    const key = chainIdentity(config);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { config, items: [entry.item] });
    else group.items.push(entry.item);
  }
  return [...groups.values()];
}

export function ensureContainedPhysicalDirectory(
  rootDir: string,
  targetDir: string,
  label: string,
  inspectChildren: boolean
): void {
  assertNotHeldOut(targetDir);
  const existing = lstatSync(targetDir, { throwIfNoEntry: false });
  if (existing !== undefined && (existing.isSymbolicLink() || !existing.isDirectory())) {
    throw new AlayaError("CONFLICT", `refusing non-directory or symlink target for ${label}: ${targetDir}`);
  }
  if (inspectChildren && existing?.isDirectory() === true) {
    inspectContainedTree(rootDir, targetDir, label);
  }
  mkdirSync(targetDir, { recursive: true });
  if (!isKernelPhysicalNamedPath(targetDir) || (targetDir !== rootDir && !isKernelContainedPath(rootDir, targetDir))) {
    throw new AlayaError("CONFLICT", `refusing uncontained directory for ${label}: ${targetDir}`);
  }
}

export function assertNoSymlinkOrHardLinkTarget(filePath: string, label: string): void {
  const entry = lstatSync(filePath, { throwIfNoEntry: false });
  if (entry?.isSymbolicLink() === true) {
    throw new AlayaError("CONFLICT", `refusing symlink target for ${label}: ${filePath}`);
  }
  if (entry !== undefined && !entry.isDirectory() && entry.nlink !== 1) {
    throw new AlayaError("CONFLICT", `refusing hard-linked target for ${label}: ${filePath}`);
  }
}

function bindConfig(
  prepared: PreflightedManifestItem,
  out: string,
  scratch: string,
  copiedSnapshots: Set<string>,
  writtenPreparations: Set<string>
): SemanticChainConfig {
  const { item, rawConfig: raw, snapshot, preparation } = prepared;
  const current = readCurrentExtractionAuthorityRevision();
  refuseOverlap(out, snapshot.realPath);
  const { sha256 } = snapshot;
  const digestDir = join(scratch, sha256);
  ensureContainedPhysicalDirectory(out, digestDir, "scratch snapshot digest directory", true);
  const copy = join(digestDir, "source-index.sqlite");
  assertNotHeldOut(copy);
  assertNoSymlinkOrHardLinkTarget(copy, "scratch snapshot copy");
  if (!copiedSnapshots.has(sha256)) {
    copyFromOpenAdmittedFile(snapshot, copy, "snapshot_path");
    copiedSnapshots.add(sha256);
  }
  if (!isKernelPhysicalNamedPath(copy) || !isKernelContainedPath(out, copy)) {
    throw new AlayaError("CONFLICT", `refusing uncontained scratch snapshot copy: ${copy}`);
  }

  const rawSourceIndex = asPublicRecord(raw.source_index);
  let boundSourceIndex = rawSourceIndex;
  if (rawSourceIndex !== undefined && preparation !== undefined) {
    // Validate the ORIGINAL config-to-receipt and SQLite generation bindings BEFORE rebinding paths to scratch.
    const originalConfigForVerification = SemanticChainConfigSchema.parse({
      ...raw,
      ...(item.interpretation_clock === undefined ? {} : { interpretation_clock: item.interpretation_clock }),
      consumer_revision: current,
      snapshot_sha256: sha256,
      consumer_snapshot_path: copy
    });
    verifySemanticChainSourceIndexReport(originalConfigForVerification, preparation.payload, copy);

    const prepCopy = join(digestDir, `source-index-preparation-${preparation.sha256}.json`);
    assertNotHeldOut(prepCopy);
    assertNoSymlinkOrHardLinkTarget(prepCopy, "scratch preparation copy");
    const reboundPayload = { ...preparation.payload, snapshot_path: copy };
    if (!writtenPreparations.has(prepCopy)) {
      writeChainArtifact(prepCopy, reboundPayload);
      writtenPreparations.add(prepCopy);
    }
    if (!isKernelPhysicalNamedPath(prepCopy) || !isKernelContainedPath(out, prepCopy)) {
      throw new AlayaError("CONFLICT", `refusing uncontained scratch preparation copy: ${prepCopy}`);
    }
    boundSourceIndex = {
      ...rawSourceIndex,
      preparation_path: prepCopy,
      preparation_identity: chainIdentity(reboundPayload)
    };
  }

  return SemanticChainConfigSchema.parse({
    ...raw,
    ...(boundSourceIndex === undefined ? {} : { source_index: boundSourceIndex }),
    ...(item.interpretation_clock === undefined ? {} : { interpretation_clock: item.interpretation_clock }),
    consumer_revision: current,
    snapshot_path: copy,
    snapshot_sha256: sha256,
    ...(rawSourceIndex === undefined ? {} : { consumer_snapshot_path: copy })
  });
}

function inspectContainedTree(rootDir: string, dirPath: string, label: string): void {
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    const childPath = join(dirPath, entry.name);
    assertNotHeldOut(childPath);
    assertNoSymlinkOrHardLinkTarget(childPath, `${label}/${entry.name}`);
    if (!isKernelPhysicalNamedPath(childPath) || !isKernelContainedPath(rootDir, childPath)) {
      throw new AlayaError("CONFLICT", `refusing uncontained entry in ${label}: ${childPath}`);
    }
    if (entry.isDirectory()) {
      inspectContainedTree(rootDir, childPath, `${label}/${entry.name}`);
    }
  }
}

function preflightManifestQaPathsAndLoad(rawArgs: ManifestQaArgs): Readonly<{
  readonly manifestRealPath: string;
  readonly manifestText: string;
  readonly boundOut: string;
  readonly boundCacheSqlite?: string;
}> {
  const boundManifest = readAdmittedRegularUtf8File(rawArgs.manifest, "manifest");
  assertNotHeldOut(rawArgs.out);
  if (lstatSync(rawArgs.out, { throwIfNoEntry: false })?.isSymbolicLink() === true) {
    throw new AlayaError("CONFLICT", `refusing symlink target for out directory: ${rawArgs.out}`);
  }
  const boundOut = resolveKernelPath(rawArgs.out);
  assertNotHeldOut(boundOut);
  if (lstatSync(boundOut, { throwIfNoEntry: false })?.isSymbolicLink() === true) {
    throw new AlayaError("CONFLICT", `refusing symlink target for out directory: ${boundOut}`);
  }
  const boundCacheSqlite = rawArgs.cacheSqlite === undefined ? undefined : (() => {
    assertNotHeldOut(rawArgs.cacheSqlite);
    const resolved = resolveKernelPath(rawArgs.cacheSqlite);
    assertNotHeldOut(resolved);
    return resolved;
  })();

  refuseOverlap(boundOut, boundManifest.realPath);
  for (const name of OUTPUT_ARTIFACT_NAMES) {
    const outChild = join(boundOut, name);
    assertNotHeldOut(outChild);
    assertNoSymlinkOrHardLinkTarget(outChild, name);
    if (name === "_scratch_snapshots" || name === "_sessions") {
      const childEntry = lstatSync(outChild, { throwIfNoEntry: false });
      if (childEntry !== undefined && !childEntry.isDirectory()) {
        throw new AlayaError("CONFLICT", `refusing non-directory target for ${name}: ${outChild}`);
      }
    }
    if (sameExistingInode(outChild, boundManifest.realPath)) {
      throw new AlayaError("CONFLICT", `output artifact ${name} shares inode with manifest`);
    }
    if (rawArgs.cacheSqlite !== undefined) {
      for (const cacheCandidate of [...cacheSidecarPaths(rawArgs.cacheSqlite), ...cacheSidecarPaths(boundCacheSqlite!)]) {
        if (kernelPathsOverlap(cacheCandidate, outChild) || sameExistingInode(cacheCandidate, outChild)) {
          throw new AlayaError("CONFLICT", `completion cache overlaps output artifact ${name}`);
        }
      }
    }
  }
  if (rawArgs.cacheSqlite !== undefined) {
    for (const cacheCandidate of [...cacheSidecarPaths(rawArgs.cacheSqlite), ...cacheSidecarPaths(boundCacheSqlite!)]) {
      assertNotHeldOut(cacheCandidate);
      assertNoSymlinkOrHardLinkTarget(cacheCandidate, "cache-sqlite");
      const resolvedCache = resolveKernelPath(cacheCandidate);
      assertNoSymlinkOrHardLinkTarget(resolvedCache, "cache-sqlite");
      if (kernelPathsOverlap(resolvedCache, boundManifest.realPath) || sameExistingInode(cacheCandidate, boundManifest.realPath)) {
        throw new AlayaError("CONFLICT", "completion cache overlaps manifest path");
      }
    }
  }
  return {
    manifestRealPath: boundManifest.realPath,
    manifestText: boundManifest.text,
    boundOut,
    ...(boundCacheSqlite === undefined ? {} : { boundCacheSqlite })
  };
}

function preflightAndAdmitItemConfig(
  args: ManifestQaArgs,
  item: ManifestQaItem,
  openSnapshots: Map<string, OpenAdmittedRegularFile>,
  configCache: Map<string, Record<string, unknown>>,
  prepCache: Map<string, AdmittedPreparationArtifact>
): PreflightedManifestItem {
  const raw = loadConfigOnce(item, configCache);
  for (const inputPath of collectRawConfigInputPaths(item, raw)) {
    validateInputPathAgainstOutAndCache(args, inputPath);
  }
  validateSuppliedConfigRevisionAndSchema(item, raw, readCurrentExtractionAuthorityRevision());
  const rawSnapshotPath = String(raw.snapshot_path);
  assertNotHeldOut(rawSnapshotPath);
  assertNoSymlinkOrHardLinkTarget(rawSnapshotPath, "snapshot_path");
  const snapKey = resolveKernelPath(rawSnapshotPath);
  let boundSnapshot = openSnapshots.get(snapKey);
  if (boundSnapshot === undefined) {
    boundSnapshot = openAndHashAdmittedRegularFile(rawSnapshotPath, "snapshot_path");
    openSnapshots.set(boundSnapshot.realPath, boundSnapshot);
  } else {
    assertLiveAdmittedDescriptorPath(boundSnapshot, "snapshot_path", "during preflight reuse");
    const st = lstatSync(snapKey);
    if (st.isSymbolicLink() || !sameStatIdentity(st, boundSnapshot)) {
      throw new AlayaError("CONFLICT", `snapshot_path inode changed: ${snapKey}`);
    }
  }
  validateInputPathAgainstOutAndCache(args, boundSnapshot.realPath);
  if (Object.hasOwn(raw, "snapshot_sha256") && raw.snapshot_sha256 !== undefined && raw.snapshot_sha256 !== boundSnapshot.sha256) {
    throw new AlayaError("CONFLICT", "snapshot_sha256 does not match snapshot file");
  }
  const preparation = validateAndAdmitPreparationPath(args, raw, boundSnapshot, prepCache);
  return {
    item,
    rawConfig: raw,
    snapshot: boundSnapshot,
    ...(preparation === undefined ? {} : { preparation })
  };
}

function loadConfigOnce(item: ManifestQaItem, configCache: Map<string, Record<string, unknown>>): Record<string, unknown> {
  if (item.chain_config_path !== undefined) {
    assertNotHeldOut(item.chain_config_path);
    const key = resolveKernelPath(item.chain_config_path);
    const cached = configCache.get(key);
    if (cached !== undefined) {
      assertNoSymlinkOrHardLinkTarget(item.chain_config_path, "chain_config_path");
      assertNoSymlinkOrHardLinkTarget(key, "chain_config_path");
      return cached;
    }
    const { realPath, text } = readAdmittedRegularUtf8File(item.chain_config_path, "chain_config_path");
    const parsed = JSON.parse(text) as Record<string, unknown>;
    configCache.set(realPath, parsed);
    return parsed;
  }
  if (item.config !== undefined) return item.config;
  throw new AlayaError("VALIDATION", `${item.question_id} missing chain config`);
}

function validateSuppliedConfigRevisionAndSchema(
  item: ManifestQaItem,
  raw: Record<string, unknown>,
  currentRevision: string
): void {
  if (Object.hasOwn(raw, "consumer_revision") && raw.consumer_revision !== undefined) {
    if (typeof raw.consumer_revision !== "string" || raw.consumer_revision.trim().length === 0) {
      throw new AlayaError("VALIDATION", `${item.question_id} invalid consumer_revision`);
    }
    if (raw.consumer_revision !== currentRevision) {
      throw new AlayaError("CONFLICT", "snapshot already binds a different consumer revision");
    }
  }
  const hasExplicitDigest = Object.hasOwn(raw, "snapshot_sha256") && raw.snapshot_sha256 !== undefined;
  SemanticChainConfigSchema.parse({
    ...raw,
    ...(item.interpretation_clock === undefined ? {} : { interpretation_clock: item.interpretation_clock }),
    consumer_revision: currentRevision,
    ...(hasExplicitDigest ? {} : { snapshot_sha256: "0".repeat(64) })
  });
}

function validateAndAdmitPreparationPath(
  args: ManifestQaArgs,
  raw: Record<string, unknown>,
  snapshot: OpenAdmittedRegularFile,
  prepCache: Map<string, AdmittedPreparationArtifact>
): AdmittedPreparationArtifact | undefined {
  const sourceIndex = asPublicRecord(raw.source_index);
  if (typeof sourceIndex?.preparation_path !== "string" || sourceIndex.preparation_path.length === 0) {
    return undefined;
  }
  const prepPath = sourceIndex.preparation_path;
  assertNotHeldOut(prepPath);
  assertNoSymlinkOrHardLinkTarget(prepPath, "source_index.preparation_path");
  const key = resolveKernelPath(prepPath);
  let admitted = prepCache.get(key);
  if (admitted !== undefined) {
    assertNoSymlinkOrHardLinkTarget(key, "source_index.preparation_path");
    const st = lstatSync(key);
    if (!sameStatIdentity(st, admitted)) {
      throw new AlayaError("CONFLICT", `preparation_path inode changed: ${key}`);
    }
  } else {
    const readPrep = readAdmittedRegularUtf8File(prepPath, "source_index.preparation_path");
    validateInputPathAgainstOutAndCache(args, readPrep.realPath);
    const payload = parseChainArtifactEnvelope(readPrep.text);
    for (const nested of [payload.snapshot_path, asPublicRecord(payload.execution)?.cache_root]) {
      if (typeof nested === "string" && nested.length > 0) {
        validateInputPathAgainstOutAndCache(args, nested);
      }
    }
    admitted = {
      realPath: readPrep.realPath,
      dev: readPrep.dev,
      ino: readPrep.ino,
      size: readPrep.size,
      mtimeMs: readPrep.mtimeMs,
      ctimeMs: readPrep.ctimeMs,
      sha256: readPrep.sha256,
      payload
    };
    prepCache.set(readPrep.realPath, admitted);
  }
  // Enforce original config-to-receipt binding before creating out or cache directories.
  if (chainIdentity(admitted.payload) !== sourceIndex.preparation_identity) {
    throw new AlayaError("CONFLICT", "Source preparation receipt changed");
  }
  if (admitted.payload.snapshot_path !== raw.snapshot_path ||
      admitted.payload.snapshot_sha256 !== snapshot.sha256 ||
      admitted.payload.workspace_id !== raw.workspace_id) {
    throw new AlayaError("CONFLICT", "Source execution does not bind the sealed active generation");
  }
  return admitted;
}

function parseChainArtifactEnvelope(text: string): Record<string, unknown> {
  const envelope = asPublicRecord(JSON.parse(text));
  if (envelope === undefined || typeof envelope.identity !== "string" || !/^[0-9a-f]{64}$/u.test(envelope.identity) || !Object.hasOwn(envelope, "payload")) {
    throw new AlayaError("VALIDATION", "invalid semantic chain artifact envelope");
  }
  if (chainIdentity(envelope.payload) !== envelope.identity) {
    throw new AlayaError("CONFLICT", "semantic chain artifact identity mismatch");
  }
  const payload = asPublicRecord(envelope.payload);
  if (payload === undefined) {
    throw new AlayaError("VALIDATION", "semantic chain artifact payload must be an object");
  }
  return payload;
}

function collectDeclaredConfigRootPaths(raw: Record<string, unknown>): string[] {
  const declared: string[] = [];
  const pushFileIfString = (v: unknown): void => {
    if (typeof v === "string" && v.length > 0) declared.push(v);
  };
  const pushCacheRootIfString = (v: unknown): void => {
    if (typeof v === "string" && v.length > 0) {
      declared.push(
        v,
        join(v, "provider-raw"),
        join(v, "provider-raw-continuations"),
        join(v, "proposals"),
        join(v, "attempt-ledger")
      );
    }
  };
  pushFileIfString(raw.snapshot_path);
  pushFileIfString(raw.consumer_snapshot_path);
  pushCacheRootIfString(raw.query_cache_root);
  pushCacheRootIfString(raw.correspondence_cache_root);
  const sourceIndex = asPublicRecord(raw.source_index);
  pushCacheRootIfString(sourceIndex?.cache_root);
  pushFileIfString(sourceIndex?.preparation_path);
  pushCacheRootIfString(asPublicRecord(sourceIndex?.memory)?.cache_root);
  pushCacheRootIfString(asPublicRecord(raw.query_workset)?.revision_parent_cache_root);
  pushCacheRootIfString(asPublicRecord(raw.correspondence_workset)?.revision_parent_cache_root);
  if (Array.isArray(raw.correspondence_cache_owners)) {
    for (const owner of raw.correspondence_cache_owners) {
      pushCacheRootIfString(asPublicRecord(owner)?.cache_root);
    }
  }
  return declared;
}

function collectRawConfigInputPaths(item: ManifestQaItem, raw: Record<string, unknown>): string[] {
  const paths = new Set<string>();
  if (item.chain_config_path !== undefined) {
    assertNotHeldOut(item.chain_config_path);
    paths.add(item.chain_config_path);
  }
  if (typeof raw.snapshot_path !== "string" || raw.snapshot_path.length === 0) {
    throw new AlayaError("VALIDATION", `${item.question_id} missing snapshot_path`);
  }
  for (const declaredPath of collectDeclaredConfigRootPaths(raw)) {
    assertNotHeldOut(declaredPath);
    paths.add(declaredPath);
  }
  for (const p of semanticChainCacheInputPaths({ config: raw }, { noFollowDirectories: true, validatePath: assertNotHeldOut })) {
    assertNotHeldOut(p);
    paths.add(p);
  }
  return [...paths];
}

function validateInputPathAgainstOutAndCache(args: ManifestQaArgs, inputPath: string): void {
  assertNotHeldOut(inputPath);
  const resolvedInput = resolveKernelPath(inputPath);
  assertNotHeldOut(resolvedInput);
  refuseOverlap(args.out, resolvedInput);
  for (const name of OUTPUT_ARTIFACT_NAMES) {
    if (sameExistingInode(join(args.out, name), resolvedInput)) {
      throw new AlayaError("CONFLICT", `output artifact ${name} shares inode with input path: ${inputPath}`);
    }
  }
  if (args.cacheSqlite !== undefined) {
    for (const cacheCandidate of cacheSidecarPaths(args.cacheSqlite)) {
      if (kernelPathsOverlap(cacheCandidate, resolvedInput) || sameExistingInode(cacheCandidate, resolvedInput)) {
        throw new AlayaError("CONFLICT", `completion cache overlaps input path: ${inputPath}`);
      }
    }
  }
}

function sameExistingInode(left: string, right: string): boolean {
  const a = lstatSync(resolveKernelPath(left), { throwIfNoEntry: false }) ?? lstatSync(left, { throwIfNoEntry: false });
  const b = lstatSync(resolveKernelPath(right), { throwIfNoEntry: false }) ?? lstatSync(right, { throwIfNoEntry: false });
  return a !== undefined && b !== undefined && a.dev === b.dev && a.ino === b.ino;
}

function cacheSidecarPaths(cacheSqlite: string): readonly string[] {
  return [cacheSqlite, `${cacheSqlite}-wal`, `${cacheSqlite}-shm`, `${cacheSqlite}-journal`];
}

function refuseOverlap(out: string, targetPath: string): void {
  if (kernelPathsOverlap(out, targetPath)) {
    throw new AlayaError("CONFLICT", "output directory overlaps an input or snapshot path");
  }
}
