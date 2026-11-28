import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const HELD_OUT_MARKERS = ["source-access", "recall-baseline-parity"] as const;

function resolvePhysicalPath(filePath: string): string {
  const lexical = resolve(filePath);
  const tail: string[] = [];
  let current = lexical;
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) return lexical;
    tail.unshift(basename(current));
    current = parent;
  }
  const realBase = realpathSync(current);
  return tail.length === 0 ? realBase : join(realBase, ...tail);
}

export function assertNotHeldOut(filePath: string): void {
  const lexical = resolve(filePath);
  const physical = resolvePhysicalPath(filePath);
  for (const candidate of [lexical, physical]) {
    for (const marker of HELD_OUT_MARKERS) {
      if (candidate.includes(marker)) {
        throw new Error(`held-out path refused (${marker}): ${candidate}`);
      }
    }
  }
}
