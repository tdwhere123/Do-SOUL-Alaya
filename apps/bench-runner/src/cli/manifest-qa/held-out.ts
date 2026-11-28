import { lstatSync, readlinkSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, parse, resolve } from "node:path";
import { AlayaError } from "@do-soul/alaya-protocol";

const HELD_OUT_MARKERS = ["source-access", "recall-baseline-parity"] as const;
const MAX_SYMLINK_HOPS = 40;

function checkHeldOutString(candidate: string): void {
  for (const marker of HELD_OUT_MARKERS) {
    if (candidate.includes(marker)) {
      throw new Error(`held-out path refused (${marker}): ${candidate}`);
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
  for (const seg of splitPlatformSegments(rawPath)) {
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

/**
 * Resolves `filePath` left-to-right matching OS kernel traversal (expanding symlinks via
 * `readlinkSync` BEFORE applying subsequent `..` segments, and using `realpathSync.native`
 * rather than Node's lexical JS `realpathSync`). Preserves `\` in POSIX filenames.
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
    return walked;
  }
}

export function assertNotHeldOut(filePath: string): void {
  checkHeldOutString(filePath);
  checkHeldOutString(resolve(filePath));
  const physical = resolveKernelPath(filePath, checkHeldOutString);
  checkHeldOutString(physical);
}
