import { resolve } from "node:path";

const HELD_OUT_MARKERS = ["source-access", "recall-baseline-parity"] as const;

export function assertNotHeldOut(filePath: string): void {
  const resolved = resolve(filePath);
  for (const marker of HELD_OUT_MARKERS) {
    if (resolved.includes(marker)) {
      throw new Error(`held-out path refused (${marker}): ${resolved}`);
    }
  }
}
