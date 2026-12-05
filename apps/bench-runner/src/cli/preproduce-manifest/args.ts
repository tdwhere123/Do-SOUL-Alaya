import { AlayaError } from "@do-soul/alaya-protocol";
import {
  matchFlagToken,
  nextIndex,
  readRequiredFlagValue
} from "../options/flag-values.js";

export interface PreproduceManifestArgs {
  readonly manifest: string;
  readonly outDir: string;
  readonly manifestOut: string;
  readonly completeStatementRelations: boolean;
  readonly modelCache?: string;
}

export function parsePreproduceManifestArgs(args: ReadonlyArray<string>): PreproduceManifestArgs {
  let manifest: string | undefined;
  let outDir: string | undefined;
  let manifestOut: string | undefined;
  let completeStatementRelations = false;
  let modelCache: string | undefined;
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index]!;
    if (matchFlagToken(token, "--manifest")) {
      manifest = readRequiredFlagValue(args, index, token, "--manifest", "--manifest requires a path");
      index = nextIndex(index, token);
      continue;
    }
    if (matchFlagToken(token, "--out-dir")) {
      outDir = readRequiredFlagValue(args, index, token, "--out-dir", "--out-dir requires a directory");
      index = nextIndex(index, token);
      continue;
    }
    if (matchFlagToken(token, "--manifest-out")) {
      manifestOut = readRequiredFlagValue(args, index, token, "--manifest-out", "--manifest-out requires a path");
      index = nextIndex(index, token);
      continue;
    }
    if (token === "--complete-statement-relations") {
      completeStatementRelations = true;
      continue;
    }
    if (token.startsWith("--complete-statement-relations=")) {
      const raw = token.slice("--complete-statement-relations=".length);
      if (raw === "true") completeStatementRelations = true;
      else if (raw === "false") completeStatementRelations = false;
      else throw new AlayaError("VALIDATION", "--complete-statement-relations must be true or false");
      continue;
    }
    if (matchFlagToken(token, "--model-cache")) {
      modelCache = readRequiredFlagValue(args, index, token, "--model-cache", "--model-cache requires a directory");
      index = nextIndex(index, token);
      continue;
    }
    throw new AlayaError("VALIDATION", `unknown flag '${token}'`);
  }
  if (manifest === undefined || outDir === undefined || manifestOut === undefined) {
    throw new AlayaError(
      "VALIDATION",
      "preproduce-manifest requires --manifest <in.json>, --out-dir <derived-dir>, and --manifest-out <out.json>"
    );
  }
  return {
    manifest,
    outDir,
    manifestOut,
    completeStatementRelations,
    ...(modelCache === undefined ? {} : { modelCache })
  };
}
