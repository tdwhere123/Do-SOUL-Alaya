import process from "node:process";
import { parsePreproduceManifestArgs } from "./args.js";
import { runPreproduceManifest } from "./execute.js";

export async function runPreproduceManifestCommand(args: ReadonlyArray<string>): Promise<number> {
  try {
    const parsed = parsePreproduceManifestArgs(args);
    process.stdout.write(`preproduce-manifest out_dir=${parsed.outDir} manifest_out=${parsed.manifestOut}\n`);
    return await runPreproduceManifest(parsed);
  } catch (error) {
    process.stderr.write(
      `alaya-bench-runner preproduce-manifest: ${error instanceof Error ? error.message : String(error)}\n`
    );
    return 2;
  }
}
