import { createHash, randomUUID } from "node:crypto";
import {
  accessSync,
  closeSync,
  constants as fsConstants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  renameSync,
  rmSync,
  writeSync
} from "node:fs";
import { dirname, join } from "node:path";
import { AlayaError } from "@do-soul/alaya-protocol";
import {
  assertNotHeldOut,
  isKernelContainedPath,
  isKernelPhysicalNamedPath,
  kernelPathsOverlap
} from "../manifest-qa/held-out.js";
import {
  assertLiveAdmittedDescriptorPath,
  openAndHashAdmittedRegularFile,
  type OpenAdmittedRegularFile
} from "../manifest-qa/items.js";
import { assertNoSymlinkOrHardLinkTarget, ensureContainedPhysicalDirectory } from "../manifest-qa/preflight.js";

const COPY_CHUNK_BYTES = 64 * 1024;

export function sha256Utf8(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function assertDirectoryTargetNotSymlink(dirPath: string, label: string): void {
  const entry = lstatSync(dirPath, { throwIfNoEntry: false });
  if (entry === undefined) return;
  if (entry.isSymbolicLink() || !entry.isDirectory()) {
    throw new AlayaError("CONFLICT", `refusing non-directory or symlink target for ${label}: ${dirPath}`);
  }
}

export function validateOutputNonOverlap(boundOutDir: string, boundManifestOut: string, inputPaths: readonly string[]): void {
  const snapshotsDir = join(boundOutDir, "snapshots");
  const configsDir = join(boundOutDir, "configs");
  const receiptPath = join(boundOutDir, "preproduction_receipt.json");
  assertNotHeldOut(snapshotsDir);
  assertDirectoryTargetNotSymlink(snapshotsDir, "snapshots");
  assertNotHeldOut(configsDir);
  assertDirectoryTargetNotSymlink(configsDir, "configs");
  assertDerivedTargetSafe(receiptPath, "preproduction_receipt.json");
  if (
    kernelPathsOverlap(boundManifestOut, snapshotsDir) ||
    kernelPathsOverlap(boundManifestOut, configsDir) ||
    kernelPathsOverlap(boundManifestOut, receiptPath)
  ) {
    throw new AlayaError("CONFLICT", "manifest-out overlaps snapshots directory, configs directory, or preproduction_receipt.json");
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

export function assertDerivedTargetSafe(targetPath: string, label: string): void {
  assertNotHeldOut(targetPath);
  assertNoSymlinkOrHardLinkTarget(targetPath, label);
  const st = lstatSync(targetPath, { throwIfNoEntry: false });
  if (st !== undefined && st.isDirectory()) {
    throw new AlayaError("CONFLICT", `refusing directory target for ${label}: ${targetPath}`);
  }
}

export function assertDerivedSqliteTargetClean(derivedPath: string): void {
  assertNotHeldOut(derivedPath);
  assertNoSymlinkOrHardLinkTarget(derivedPath, "derived snapshot");
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    const candidate = `${derivedPath}${suffix}`;
    assertNotHeldOut(candidate);
    assertNoSymlinkOrHardLinkTarget(candidate, `derived snapshot${suffix}`);
    if (lstatSync(candidate, { throwIfNoEntry: false }) !== undefined) {
      throw new AlayaError("CONFLICT", `refusing pre-existing SQLite sidecar (${candidate})`);
    }
  }
  assertNotHeldOut(dirname(derivedPath));
}

export function cleanupSqliteSidecars(dbPath: string): void {
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    rmSync(`${dbPath}${suffix}`, { force: true });
  }
}

export function validateWritableOutputTarget(
  target: string,
  label: string,
  admittedInputDevInos: ReadonlySet<string>
): void {
  assertDerivedTargetSafe(target, label);
  assertDirectoryTargetNotSymlink(dirname(target), `${label} parent`);
  const existing = lstatSync(target, { throwIfNoEntry: false });
  if (existing !== undefined) {
    if (!existing.isFile() || existing.nlink !== 1) {
      throw new AlayaError("CONFLICT", `output target is not a unique regular file (${label}): ${target}`);
    }
    if (admittedInputDevInos.has(`${existing.dev}:${existing.ino}`)) {
      throw new AlayaError("CONFLICT", `output target shares inode with admitted input (${label}): ${target}`);
    }
  }
}

export function assertParentDirectoryWritableIfExists(dirPath: string, label: string): void {
  assertDirectoryTargetNotSymlink(dirPath, label);
  if (lstatSync(dirPath, { throwIfNoEntry: false }) !== undefined) {
    accessSync(dirPath, fsConstants.W_OK | fsConstants.X_OK);
  }
}

export function verifyExistingContentAddressedFile(
  targetPath: string,
  expectedSha256: string,
  label: string,
  admittedInputDevInos: ReadonlySet<string>
): boolean {
  assertDerivedTargetSafe(targetPath, label);
  const existing = lstatSync(targetPath, { throwIfNoEntry: false });
  if (existing === undefined) return false;
  if (!existing.isFile() || existing.nlink !== 1) {
    throw new AlayaError("CONFLICT", `output target is not a unique regular file (${label}): ${targetPath}`);
  }
  if (admittedInputDevInos.has(`${existing.dev}:${existing.ino}`)) {
    throw new AlayaError("CONFLICT", `output target shares inode with admitted input (${label}): ${targetPath}`);
  }
  const opened = openAndHashAdmittedRegularFile(targetPath, label);
  closeSync(opened.fd);
  if (opened.sha256 !== expectedSha256) {
    throw new AlayaError("CONFLICT", `content-addressed ${label} digest mismatch at ${targetPath}`);
  }
  return true;
}

export function copyAdmittedFdToExclusiveTemp(
  source: OpenAdmittedRegularFile,
  stagedPath: string
): void {
  assertLiveAdmittedDescriptorPath(source, "snapshot_path", "before copy");
  assertDerivedSqliteTargetClean(stagedPath);
  assertDerivedTargetSafe(stagedPath, "staged derived snapshot");
  mkdirSync(dirname(stagedPath), { recursive: true });

  let created = false;
  let outFd: number | undefined;
  try {
    outFd = openSync(
      stagedPath,
      fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW,
      0o600
    );
    created = true;
    const st = fstatSync(outFd);
    if (!st.isFile() || st.nlink !== 1) {
      throw new AlayaError("CONFLICT", `staged copy target is not a unique regular file: ${stagedPath}`);
    }
    const hash = createHash("sha256");
    const chunk = Buffer.allocUnsafe(COPY_CHUNK_BYTES);
    let offset = 0;
    for (;;) {
      const n = readSync(source.fd, chunk, 0, chunk.length, offset);
      if (n <= 0) break;
      hash.update(chunk.subarray(0, n));
      let written = 0;
      while (written < n) {
        written += writeSync(outFd, chunk, written, n - written);
      }
      offset += n;
    }
    const digest = hash.digest("hex");
    if (offset !== source.size || digest !== source.sha256) {
      throw new AlayaError("CONFLICT", "snapshot_path digest drifted during descriptor copy");
    }
    fsyncSync(outFd);
    assertLiveAdmittedDescriptorPath(source, "snapshot_path", "after copy");
    closeSync(outFd);
    outFd = undefined;
  } catch (error) {
    if (outFd !== undefined) {
      try { closeSync(outFd); } catch { /* Already closed */ }
    }
    if (created) {
      rmSync(stagedPath, { force: true });
    }
    throw error;
  }
}

export function writeTempAndRenameNoFollow(
  target: string,
  content: string,
  label: string,
  admittedInputDevInos: ReadonlySet<string>
): void {
  validateWritableOutputTarget(target, label, admittedInputDevInos);
  const tempPath = `${target}.tmp-${randomUUID()}`;
  assertDerivedTargetSafe(tempPath, `${label} temp`);
  mkdirSync(dirname(target), { recursive: true });
  const bytes = Buffer.from(content, "utf8");

  let created = false;
  let fd: number | undefined;
  try {
    fd = openSync(
      tempPath,
      fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW,
      0o600
    );
    created = true;
    const st = fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1) {
      throw new AlayaError("CONFLICT", `staged output target is not a unique regular file (${label}): ${tempPath}`);
    }
    let written = 0;
    while (written < bytes.length) {
      written += writeSync(fd, bytes, written, bytes.length - written);
    }
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    assertDerivedTargetSafe(target, label);
    renameSync(tempPath, target);
  } catch (error) {
    if (fd !== undefined) {
      try { closeSync(fd); } catch { /* Already closed */ }
    }
    if (created) {
      rmSync(tempPath, { force: true });
    }
    throw error;
  }
}

export interface StagedDerivedSnapshot {
  readonly stageDir: string;
  readonly stagedPath: string;
  readonly derivedPath: string;
  readonly derivedSha256: string;
}

export interface StagedOutputFile {
  readonly targetPath: string;
  readonly content: string;
  readonly expectedSha256: string;
  readonly label: string;
  readonly dirLabel: string;
}

export function queueStagedWrite(stagedWrites: StagedOutputFile[], entry: StagedOutputFile): void {
  const existing = stagedWrites.find((item) => item.targetPath === entry.targetPath);
  if (existing !== undefined) {
    if (existing.content !== entry.content) {
      throw new AlayaError("CONFLICT", `content-addressed ${entry.label} collision at ${entry.targetPath}`);
    }
    return;
  }
  stagedWrites.push(entry);
}

export function commitStagedOutputs(
  boundOutDir: string,
  admittedInputDevInos: ReadonlySet<string>,
  pendingStagedSnapshots: StagedDerivedSnapshot[],
  stagedWrites: readonly StagedOutputFile[]
): void {
  for (const mat of pendingStagedSnapshots) {
    assertDerivedSqliteTargetClean(mat.derivedPath);
    verifyExistingContentAddressedFile(mat.derivedPath, mat.derivedSha256, "derived snapshot", admittedInputDevInos);
  }
  for (const write of stagedWrites) {
    verifyExistingContentAddressedFile(write.targetPath, write.expectedSha256, write.label, admittedInputDevInos);
  }
  while (pendingStagedSnapshots.length > 0) {
    const mat = pendingStagedSnapshots[0]!;
    ensureContainedPhysicalDirectory(boundOutDir, dirname(mat.derivedPath), "derived snapshot directory", false);
    assertDerivedSqliteTargetClean(mat.derivedPath);
    const alreadyExists = verifyExistingContentAddressedFile(
      mat.derivedPath,
      mat.derivedSha256,
      "derived snapshot",
      admittedInputDevInos
    );
    if (!alreadyExists) {
      renameSync(mat.stagedPath, mat.derivedPath);
    }
    rmSync(mat.stageDir, { recursive: true, force: true });
    if (!isKernelPhysicalNamedPath(mat.derivedPath) || !isKernelContainedPath(boundOutDir, mat.derivedPath)) {
      throw new AlayaError("CONFLICT", `refusing uncontained derived snapshot copy: ${mat.derivedPath}`);
    }
    pendingStagedSnapshots.shift();
  }
  for (const write of stagedWrites) {
    ensureContainedPhysicalDirectory(boundOutDir, dirname(write.targetPath), write.dirLabel, false);
    const alreadyExists = verifyExistingContentAddressedFile(
      write.targetPath,
      write.expectedSha256,
      write.label,
      admittedInputDevInos
    );
    if (!alreadyExists) {
      writeTempAndRenameNoFollow(write.targetPath, write.content, write.label, admittedInputDevInos);
    }
    if (!isKernelPhysicalNamedPath(write.targetPath) || !isKernelContainedPath(boundOutDir, write.targetPath)) {
      throw new AlayaError("CONFLICT", `refusing uncontained ${write.label}: ${write.targetPath}`);
    }
  }
}
