import {
  closeSync,
  constants as fsConstants,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync
} from "node:fs";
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

/**
 * Mirrors `local-onnx-artifacts.ts` path resolution and rejects held-out names,
 * symlinks, hardlinks (`nlink !== 1`), non-regular entries, and cache escapes
 * before constructing `LocalOnnxEmbeddingClient`.
 */
export function validateModelArtifactTree(
  rawCacheRoot: string,
  modelId: string,
  admittedDevInos?: Set<string>
): string {
  assertNotHeldOut(modelId);
  const suffix = modelId.trim();
  const segments = suffix.split(/[\\/]/u);
  if (!suffix || isAbsolute(suffix) || segments.some((part) => !part || part === "." || part === "..")) {
    throw new AlayaError("VALIDATION", `local ONNX model id must stay within the cache root: ${modelId}`);
  }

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
    if (entry === undefined) return boundCacheRoot;
    if (entry.isSymbolicLink() || !entry.isDirectory()) {
      throw new AlayaError("CONFLICT", `refusing symlink or non-directory in model artifact path: ${current}`);
    }
    if (!isKernelPhysicalNamedPath(current)) {
      throw new AlayaError("CONFLICT", `refusing non-physical path in model artifact tree: ${current}`);
    }
  }

  const state = { entries: 0 };
  traverseModelArtifactDir(boundCacheRoot, current, 0, state, admittedDevInos);
  return boundCacheRoot;
}

function traverseModelArtifactDir(
  boundCacheRoot: string,
  dirPath: string,
  depth: number,
  state: { entries: number },
  admittedDevInos?: Set<string>
): void {
  if (depth > MAX_ARTIFACT_TREE_DEPTH) {
    throw new AlayaError("VALIDATION", `local ONNX artifact directory depth exceeded: ${dirPath}`);
  }
  const entries = readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    state.entries += 1;
    if (state.entries > MAX_ARTIFACT_TREE_ENTRIES) {
      throw new AlayaError("VALIDATION", `local ONNX artifact entry capacity exceeded in ${boundCacheRoot}`);
    }
    const entryPath = join(dirPath, entry.name);
    assertNotHeldOut(entryPath);
    if (!isKernelContainedPath(boundCacheRoot, entryPath)) {
      throw new AlayaError("CONFLICT", `local ONNX artifact escapes cache root: ${entryPath}`);
    }
    const st = lstatSync(entryPath);
    if (st.isSymbolicLink()) {
      throw new AlayaError("CONFLICT", `refusing symlink in local ONNX model cache: ${entryPath}`);
    }
    if (st.isDirectory()) {
      if (!isKernelPhysicalNamedPath(entryPath)) {
        throw new AlayaError("CONFLICT", `refusing non-physical directory in local ONNX model cache: ${entryPath}`);
      }
      traverseModelArtifactDir(boundCacheRoot, entryPath, depth + 1, state, admittedDevInos);
      continue;
    }
    if (!st.isFile()) {
      throw new AlayaError("CONFLICT", `refusing non-regular entry in local ONNX model cache: ${entryPath}`);
    }
    if (st.nlink !== 1) {
      throw new AlayaError("CONFLICT", `refusing hard-linked local ONNX model artifact (${st.nlink} links): ${entryPath}`);
    }
    admitModelArtifactRegularFile(entryPath, st.dev, st.ino, admittedDevInos);
  }
}

function admitModelArtifactRegularFile(
  filePath: string,
  expectedDev: number,
  expectedIno: number,
  admittedDevInos?: Set<string>
): void {
  if (!isKernelPhysicalNamedPath(filePath)) {
    throw new AlayaError("CONFLICT", `refusing non-physical local ONNX model artifact: ${filePath}`);
  }
  const fd = openSync(filePath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  try {
    const fdStat = fstatSync(fd);
    if (!fdStat.isFile() || fdStat.nlink !== 1 || fdStat.dev !== expectedDev || fdStat.ino !== expectedIno) {
      throw new AlayaError("CONFLICT", `local ONNX model artifact failed link/inode verification: ${filePath}`);
    }
    admittedDevInos?.add(`${fdStat.dev}:${fdStat.ino}`);
  } finally {
    closeSync(fd);
  }
}
