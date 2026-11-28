import process from "node:process";
import { parseManifestQaArgs } from "./args.js";
import { runManifestQa } from "./execute.js";

export async function runManifestQaCommand(args: ReadonlyArray<string>): Promise<number> {
  try {
    const parsed = parseManifestQaArgs(args);
    process.stdout.write(`manifest-qa out=${parsed.out}\n`);
    return await runManifestQa(parsed);
  } catch (error) {
    process.stderr.write(
      `alaya-bench-runner manifest-qa: ${error instanceof Error ? error.message : String(error)}\n`
    );
    return 2;
  }
}
