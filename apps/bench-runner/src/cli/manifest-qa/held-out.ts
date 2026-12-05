import { lstatSync, readlinkSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from "node:path";
import { AlayaError } from "@do-soul/alaya-protocol";

const HELD_OUT_MARKERS = ["recall-baseline-parity", "heldout", "held-out", "held_out"] as const;
const MAX_SYMLINK_HOPS = 40;

function checkHeldOutString(candidate: string): void {
  const lower = candidate.toLowerCase();
  for (const marker of HELD_OUT_MARKERS) {
    if (lower.includes(marker)) {
      throw new AlayaError("CONFLICT", `held-out path refused (${marker}): ${candidate}`);
    }
  }
}

function splitPlatformSegments(rawPath: string): string[] {
  return process.platform === "win32" ? rawPath.split(/[\\/]+/u) : rawPath.split(/\/+/u);
}

function rootOf(rawPath: string): string {
  return process.platform === "win32" ? parse(rawPath).root : "/";
}

function walkKernelSegments(
  baseDir: string,
  rawPath: string,
  onStep: ((resolvedStep: string) => void) | undefined,
  state: { hops: number }
): string {
  let current = baseDir;
  onStep?.(current);
  // Absolute Win32 paths put the drive in both rootOf() and the first split
  // segment (`C:`). Re-joining that segment onto `C:\` yields `C:\C:\...`.
  const toWalk = isAbsolute(rawPath) ? rawPath.slice(rootOf(rawPath).length) : rawPath;
  for (const seg of splitPlatformSegments(toWalk)) {
    if (seg.length === 0 || seg === ".") continue;
    if (seg === "..") {
      current = dirname(current);
      onStep?.(current);
      continue;
    }
    const candidate = join(current, seg);
    onStep?.(candidate);
    const entry = lstatSync(candidate, { throwIfNoEntry: false });
    if (entry === undefined) {
      current = candidate;
      continue;
    }
    if (entry.isSymbolicLink()) {
      if (state.hops >= MAX_SYMLINK_HOPS) {
        throw new AlayaError("CONFLICT", `symlink loop limit exceeded while resolving: ${rawPath}`);
      }
      state.hops += 1;
      const target = readlinkSync(candidate);
      onStep?.(target);
      const nextBase = isAbsolute(target) ? rootOf(target) : dirname(candidate);
      current = walkKernelSegments(nextBase, target, onStep, state);
      onStep?.(current);
    } else {
      current = candidate;
    }
  }
  return current;
}

function canonicalizeExistingPrefix(
  walked: string,
  onStep: ((resolvedStep: string) => void) | undefined
): string {
  const missing: string[] = [];
  let current = walked;
  while (true) {
    try {
      const nativePrefix = realpathSync.native(current);
      onStep?.(nativePrefix);
      return missing.reduce((acc, seg) => join(acc, seg), nativePrefix);
    } catch {
      const parent = dirname(current);
      if (parent === current) return walked;
      const name = basename(current);
      if (name.length > 0) missing.unshift(name);
      current = parent;
    }
  }
}

/**
 * Resolves `filePath` left-to-right matching OS kernel traversal (expanding symlinks via
 * `readlinkSync` BEFORE applying subsequent `..` segments, and using `realpathSync.native`
 * rather than Node's lexical JS `realpathSync`). Preserves `\` in POSIX filenames.
 * Missing tails keep the native realpath of the longest existing prefix so Win32 8.3
 * names and macOS `/var` → `/private/var` match an existing sibling path.
 */
export function resolveKernelPath(filePath: string, onStep?: (resolvedStep: string) => void): string {
  onStep?.(filePath);
  const startBase = isAbsolute(filePath) ? rootOf(filePath) : realpathSync.native(process.cwd());
  const walked = walkKernelSegments(startBase, filePath, onStep, { hops: 0 });
  try {
    const nativeResolved = realpathSync.native(filePath);
    onStep?.(nativeResolved);
    return nativeResolved;
  } catch {
    return canonicalizeExistingPrefix(walked, onStep);
  }
}

export function assertNotHeldOut(filePath: string): void {
  checkHeldOutString(filePath);
  checkHeldOutString(resolve(filePath));
  const physical = resolveKernelPath(filePath, checkHeldOutString);
  checkHeldOutString(physical);
}

export function isKernelPhysicalNamedPath(input: string): boolean {
  if (input.includes("\0")) return false;
  try {
    const named = lstatSync(input);
    if (named.isSymbolicLink()) return false;
    const physical = lstatSync(realpathSync.native(input));
    return named.dev === physical.dev && named.ino === physical.ino;
  } catch {
    return false;
  }
}

export function isKernelContainedPath(rootDir: string, candidate: string): boolean {
  if (rootDir.includes("\0") || candidate.includes("\0")) return false;
  const realRoot = resolveKernelPath(rootDir);
  const realCandidate = resolveKernelPath(candidate);
  const rel = relative(realRoot, realCandidate);
  return rel.length > 0 && !isAbsolute(rel) && !rel.split(sep).includes("..");
}

export function kernelPathsOverlap(left: string, right: string): boolean {
  const realLeft = resolveKernelPath(left);
  const realRight = resolveKernelPath(right);
  const rel = relative(realLeft, realRight);
  if (rel === "") return true;
  const rev = relative(realRight, realLeft);
  return [rel, rev].some((value) => value !== "" && !isAbsolute(value) && !value.split(sep).includes(".."));
}
