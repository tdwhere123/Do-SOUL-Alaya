import { lstatSync, readlinkSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";

const HELD_OUT_MARKERS = ["source-access", "recall-baseline-parity"] as const;

function checkHeldOutString(candidate: string): void {
  for (const marker of HELD_OUT_MARKERS) {
    if (candidate.includes(marker)) {
      throw new Error(`held-out path refused (${marker}): ${candidate}`);
    }
  }
}

/**
 * Resolves `filePath` left-to-right matching OS kernel traversal (resolving symlinks
 * BEFORE applying subsequent `..` segments, unlike lexical `path.resolve`).
 * Optionally invokes `onStep` at every intermediate resolved prefix.
 */
export function resolveKernelPath(filePath: string, onStep?: (resolvedStep: string) => void): string {
  onStep?.(filePath);
  try {
    const direct = realpathSync(filePath);
    onStep?.(direct);
  } catch {
    // Fall through to component-by-component traversal so intermediate prefixes and missing tails are checked too.
  }
  const rawSegments = filePath.split(/[\\/]+/u);
  let current = isAbsolute(filePath) ? sep : realpathSync(process.cwd());
  onStep?.(current);
  for (const seg of rawSegments) {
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
    try {
      current = realpathSync(candidate);
      onStep?.(current);
    } catch {
      if (entry.isSymbolicLink()) {
        const target = readlinkSync(candidate);
        onStep?.(target);
        current = isAbsolute(target) ? target : join(dirname(candidate), target);
        onStep?.(current);
      } else {
        current = candidate;
      }
    }
  }
  return current;
}

export function assertNotHeldOut(filePath: string): void {
  checkHeldOutString(filePath);
  checkHeldOutString(resolve(filePath));
  const physical = resolveKernelPath(filePath, checkHeldOutString);
  checkHeldOutString(physical);
}
