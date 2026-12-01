import {
  chmodSync,
  closeSync,
  constants as fsConstants,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readSync,
  rmSync,
  writeSync
} from "node:fs";
import os from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { AlayaError } from "@do-soul/alaya-protocol";
import {
  assertNotHeldOut,
  isKernelContainedPath,
  isKernelPhysicalNamedPath,
  resolveKernelPath
} from "../manifest-qa/held-out.js";
import {
  assertDirectoryTargetNotSymlink,
  validateOutputNonOverlap
} from "./io.js";

const MAX_ARTIFACT_TREE_DEPTH = 16;
const MAX_ARTIFACT_TREE_ENTRIES = 512;
export const MAX_STAGED_ARTIFACT_FILES = 128;
export const MAX_STAGED_ARTIFACT_BYTES = 1024 * 1024 * 1024;

export function validateAdmittedModelCacheDir(rawCacheRoot: string, label: string): string {
  assertNotHeldOut(rawCacheRoot);
  assertDirectoryTargetNotSymlink(rawCacheRoot, label);
  const resolved = resolveKernelPath(rawCacheRoot);
  assertNotHeldOut(resolved);
  assertDirectoryTargetNotSymlink(resolved, label);
  const entry = lstatSync(resolved, { throwIfNoEntry: false });
  if (entry !== undefined && !isKernelPhysicalNamedPath(resolved)) {
    throw new AlayaError("CONFLICT", `refusing non-physical directory target for ${label}: ${resolved}`);
  }
  return resolved;
}

export function inspectPreparationCacheRoot(input: Readonly<{
  readonly rawCacheRoot: string | undefined;
  readonly completeStatementRelations: boolean;
  readonly boundOutDir: string;
  readonly boundManifestOut: string;
  readonly snapshotSha256: string;
  readonly workspaceId: string;
  readonly cacheRootBySnapshotWorkspace: Map<string, string>;
}>): void {
  if (input.rawCacheRoot === undefined) return;
  assertNotHeldOut(input.rawCacheRoot);
  if (!input.completeStatementRelations) return;

  const resolvedCacheRoot = validateAdmittedModelCacheDir(input.rawCacheRoot, "execution.cache_root");
  validateOutputNonOverlap(input.boundOutDir, input.boundManifestOut, [resolvedCacheRoot]);
  const key = `${input.snapshotSha256}\u0000${input.workspaceId}`;
  const existing = input.cacheRootBySnapshotWorkspace.get(key);
  if (existing !== undefined && existing !== resolvedCacheRoot) {
    throw new AlayaError(
      "CONFLICT",
      `conflicting source_index execution.cache_root for workspace '${input.workspaceId}'`
    );
  }
  input.cacheRootBySnapshotWorkspace.set(key, resolvedCacheRoot);
}

export function extractWorkspaceCacheRootsForSnapshot(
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

export interface StagedModelArtifactCache {
  readonly sourceCacheRoot: string;
  readonly stagedCacheRoot: string;
}

export function validatePosixModelIdSegments(modelId: string): readonly string[] {
  assertNotHeldOut(modelId);
  const suffix = modelId.trim();
  if (suffix.includes("\\")) {
    throw new AlayaError("VALIDATION", `local ONNX model id must use POSIX '/' separators without '\\': ${modelId}`);
  }
  const segments = suffix.split("/");
  if (!suffix || isAbsolute(suffix) || segments.some((part) => !part || part === "." || part === "..")) {
    throw new AlayaError("VALIDATION", `local ONNX model id must stay within the cache root: ${modelId}`);
  }
  return segments;
}

export interface StageArtifactLimits {
  readonly maxFiles?: number;
  readonly maxBytes?: number;
}

interface StagingCounters {
  entries: number;
  files: number;
  bytes: number;
  readonly maxFiles: number;
  readonly maxBytes: number;
}

/**
 * Validates model artifact paths inside `rawCacheRoot` (strictly POSIX `/`,
 * no symlinks, no hardlinks, no held-out paths, no cache escapes) and copies
 * bytes directly from `O_RDONLY | O_NOFOLLOW` file descriptors into an
 * exclusive `0o700` staging root so ONNX never reopens external paths.
 */
export function stageVerifiedModelArtifactCache(
  rawCacheRoot: string,
  modelId: string,
  admittedDevInos?: Set<string>,
  limits: StageArtifactLimits = {}
): StagedModelArtifactCache {
  const segments = validatePosixModelIdSegments(modelId);
  const boundCacheRoot = validateAdmittedModelCacheDir(rawCacheRoot, "model-cache");
  const modelRoot = resolve(boundCacheRoot, ...segments);
  assertNotHeldOut(modelRoot);
  if (!isKernelContainedPath(boundCacheRoot, modelRoot)) {
    throw new AlayaError("CONFLICT", `local ONNX model root escapes cache root: ${modelRoot}`);
  }

  let current = boundCacheRoot;
  for (const segment of segments) {
    current = join(current, segment);
    assertNotHeldOut(current);
    if (!isKernelContainedPath(boundCacheRoot, current)) {
      throw new AlayaError("CONFLICT", `local ONNX model path escapes cache root: ${current}`);
    }
    const entry = lstatSync(current, { throwIfNoEntry: false });
    if (entry === undefined) {
      throw new AlayaError("UNAVAILABLE", `local ONNX model directory does not exist in cache root: ${current}`);
    }
    if (entry.isSymbolicLink() || !entry.isDirectory()) {
      throw new AlayaError("CONFLICT", `refusing symlink or non-directory in model artifact path: ${current}`);
    }
    if (!isKernelPhysicalNamedPath(current)) {
      throw new AlayaError("CONFLICT", `refusing non-physical path in model artifact tree: ${current}`);
    }
  }

  const tmpParent = validateAdmittedModelCacheDir(os.tmpdir(), "tmpdir");
  const stagedCacheRoot = mkdtempSync(join(tmpParent, "alaya-preproduce-onnx-"));
  try {
    assertNotHeldOut(stagedCacheRoot);
    if (!isKernelContainedPath(tmpParent, stagedCacheRoot)) {
      throw new AlayaError("CONFLICT", `staged ONNX cache root escapes tmpdir: ${stagedCacheRoot}`);
    }
    chmodSync(stagedCacheRoot, 0o700);
    let stagedModelRoot = stagedCacheRoot;
    for (const segment of segments) {
      stagedModelRoot = join(stagedModelRoot, segment);
      mkdirSync(stagedModelRoot, { mode: 0o700 });
      chmodSync(stagedModelRoot, 0o700);
    }
    const state: StagingCounters = {
      entries: 0,
      files: 0,
      bytes: 0,
      maxFiles: limits.maxFiles ?? MAX_STAGED_ARTIFACT_FILES,
      maxBytes: limits.maxBytes ?? MAX_STAGED_ARTIFACT_BYTES
    };
    traverseAndStageModelDir(boundCacheRoot, current, stagedModelRoot, 0, state, admittedDevInos);
    return { sourceCacheRoot: boundCacheRoot, stagedCacheRoot };
  } catch (error) {
    rmSync(stagedCacheRoot, { recursive: true, force: true });
    throw error;
  }
}

function traverseAndStageModelDir(
  boundCacheRoot: string,
  sourceDirPath: string,
  destDirPath: string,
  depth: number,
  state: StagingCounters,
  admittedDevInos?: Set<string>
): void {
  if (depth > MAX_ARTIFACT_TREE_DEPTH) {
    throw new AlayaError("VALIDATION", `local ONNX artifact directory depth exceeded: ${sourceDirPath}`);
  }
  const entries = readdirSync(sourceDirPath, { withFileTypes: true });
  for (const entry of entries) {
    state.entries += 1;
    if (state.entries > MAX_ARTIFACT_TREE_ENTRIES) {
      throw new AlayaError("VALIDATION", `local ONNX artifact entry capacity exceeded in ${boundCacheRoot}`);
    }
    const sourceEntryPath = join(sourceDirPath, entry.name);
    const destEntryPath = join(destDirPath, entry.name);
    assertNotHeldOut(sourceEntryPath);
    if (!isKernelContainedPath(boundCacheRoot, sourceEntryPath)) {
      throw new AlayaError("CONFLICT", `local ONNX artifact escapes cache root: ${sourceEntryPath}`);
    }
    const st = lstatSync(sourceEntryPath);
    if (st.isSymbolicLink()) {
      throw new AlayaError("CONFLICT", `refusing symlink in local ONNX model cache: ${sourceEntryPath}`);
    }
    if (st.isDirectory()) {
      if (!isKernelPhysicalNamedPath(sourceEntryPath)) {
        throw new AlayaError("CONFLICT", `refusing non-physical directory in local ONNX model cache: ${sourceEntryPath}`);
      }
      mkdirSync(destEntryPath, { mode: 0o700 });
      chmodSync(destEntryPath, 0o700);
      traverseAndStageModelDir(boundCacheRoot, sourceEntryPath, destEntryPath, depth + 1, state, admittedDevInos);
      continue;
    }
    if (!st.isFile()) {
      throw new AlayaError("CONFLICT", `refusing non-regular entry in local ONNX model cache: ${sourceEntryPath}`);
    }
    if (st.nlink !== 1) {
      throw new AlayaError("CONFLICT", `refusing hard-linked local ONNX model artifact (${st.nlink} links): ${sourceEntryPath}`);
    }
    state.files += 1;
    if (state.files > state.maxFiles) {
      throw new AlayaError("VALIDATION", `local ONNX artifact file capacity exceeded (>${state.maxFiles} files)`);
    }
    stageVerifiedModelArtifactFile(sourceEntryPath, destEntryPath, st.dev, st.ino, state, admittedDevInos);
  }
}

function stageVerifiedModelArtifactFile(
  sourcePath: string,
  destPath: string,
  expectedDev: number,
  expectedIno: number,
  state: StagingCounters,
  admittedDevInos?: Set<string>
): void {
  if (!isKernelPhysicalNamedPath(sourcePath)) {
    throw new AlayaError("CONFLICT", `refusing non-physical local ONNX model artifact: ${sourcePath}`);
  }
  const readFd = openSync(sourcePath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  try {
    const beforeStat = fstatSync(readFd);
    if (!beforeStat.isFile() || beforeStat.nlink !== 1 || beforeStat.dev !== expectedDev || beforeStat.ino !== expectedIno) {
      throw new AlayaError("CONFLICT", `local ONNX model artifact failed link/inode verification: ${sourcePath}`);
    }
    if (state.bytes + beforeStat.size > state.maxBytes) {
      throw new AlayaError("VALIDATION", `local ONNX staged artifact byte limit exceeded (>${state.maxBytes} bytes)`);
    }
    const writeFd = openSync(
      destPath,
      fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW,
      0o600
    );
    try {
      copyFdBytes(readFd, writeFd, state);
    } finally {
      closeSync(writeFd);
    }
    const afterStat = fstatSync(readFd);
    if (
      !afterStat.isFile() ||
      afterStat.nlink !== 1 ||
      afterStat.dev !== beforeStat.dev ||
      afterStat.ino !== beforeStat.ino ||
      afterStat.size !== beforeStat.size ||
      afterStat.mtimeMs !== beforeStat.mtimeMs ||
      afterStat.ctimeMs !== beforeStat.ctimeMs
    ) {
      throw new AlayaError("CONFLICT", `local ONNX model artifact changed during verified read: ${sourcePath}`);
    }
    admittedDevInos?.add(`${beforeStat.dev}:${beforeStat.ino}`);
  } finally {
    closeSync(readFd);
  }
}

function copyFdBytes(readFd: number, writeFd: number, state: StagingCounters): void {
  const buffer = Buffer.allocUnsafe(65_536);
  for (;;) {
    const bytesRead = readSync(readFd, buffer, 0, buffer.length, null);
    if (bytesRead === 0) break;
    state.bytes += bytesRead;
    if (state.bytes > state.maxBytes) {
      throw new AlayaError("VALIDATION", `local ONNX staged artifact byte limit exceeded (>${state.maxBytes} bytes)`);
    }
    let offset = 0;
    while (offset < bytesRead) {
      offset += writeSync(writeFd, buffer, offset, bytesRead - offset);
    }
  }
}
