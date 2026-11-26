import process from "node:process";
import { join } from "node:path";
import { AlayaError } from "@do-soul/alaya-protocol";
import {
  emitWp1MeasurementClosure,
  WP1_HISTORICAL_ALAYA_ROOT,
  WP1_MEASUREMENT_CLOSURE_REL
} from "./wp1-measurement-closure.js";

function readFlag(argv: readonly string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  if (index < 0) return undefined;
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) {
    throw new AlayaError("VALIDATION", `${name} requires a path`);
  }
  return value;
}

export function runWp1MeasurementClosureCli(argv: readonly string[]): number {
  try {
    const alayaRoot = readFlag(argv, "--alaya-root") ?? WP1_HISTORICAL_ALAYA_ROOT;
    const worktreeRoot = readFlag(argv, "--worktree-root") ?? process.cwd();
    const outputDir = readFlag(argv, "--output-dir") ?? join(alayaRoot, WP1_MEASUREMENT_CLOSURE_REL);
    const result = emitWp1MeasurementClosure({ alayaRoot, worktreeRoot, outputDir });
    process.stdout.write(`${outputDir}\nreader_answers=${result.coverage.reader_answers}\nselector_only=${result.coverage.selector_only}\n`);
    return 0;
  } catch (error) {
    process.stderr.write(`alaya-bench-runner c54-wp1-measurement-closure: ${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
}
