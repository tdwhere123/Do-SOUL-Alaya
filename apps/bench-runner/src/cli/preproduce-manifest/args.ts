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
}

export function parsePreproduceManifestArgs(args: ReadonlyArray<string>): PreproduceManifestArgs {
  let manifest: string | undefined;
  let outDir: string | undefined;
  let manifestOut: string | undefined;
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
    throw new AlayaError("VALIDATION", `unknown flag '${token}'`);
  }
  if (manifest === undefined || outDir === undefined || manifestOut === undefined) {
    throw new AlayaError(
      "VALIDATION",
      "preproduce-manifest requires --manifest <in.json>, --out-dir <derived-dir>, and --manifest-out <out.json>"
    );
  }
  return { manifest, outDir, manifestOut };
}
