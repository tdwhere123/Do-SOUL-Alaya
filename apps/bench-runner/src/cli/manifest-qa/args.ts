import { AlayaError } from "@do-soul/alaya-protocol";
import {
  matchFlagToken,
  nextIndex,
  parsePositiveInt,
  readFlagValue,
  readRequiredFlagValue
} from "../options/flag-values.js";

export interface ManifestQaArgs {
  readonly manifest: string;
  readonly out: string;
  readonly cohorts?: readonly string[];
  readonly questionIds?: readonly string[];
  readonly limit?: number;
  readonly cacheSqlite?: string;
  readonly usdCap?: number;
  readonly jobs?: number;
  readonly taskObservationSteps?: number;
  readonly qaNavigator?: "legacy" | "thin";
  readonly shardBudgetSqlite?: string;
}

export function parseManifestQaArgs(args: ReadonlyArray<string>): ManifestQaArgs {
  let manifest: string | undefined;
  let out: string | undefined;
  let cohorts: string[] | undefined;
  let questionIds: string[] | undefined;
  let limit: number | undefined;
  let cacheSqlite: string | undefined;
  let usdCap: number | undefined;
  let jobs: number | undefined;
  let taskObservationSteps = 0;
  let qaNavigator: ManifestQaArgs["qaNavigator"] = "legacy";
  let shardBudgetSqlite: string | undefined;
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index]!;
    if (matchFlagToken(token, "--manifest")) {
      manifest = readRequiredFlagValue(args, index, token, "--manifest", "--manifest requires a path");
      index = nextIndex(index, token);
      continue;
    }
    if (matchFlagToken(token, "--out")) {
      out = readRequiredFlagValue(args, index, token, "--out", "--out requires a directory");
      index = nextIndex(index, token);
      continue;
    }
    if (matchFlagToken(token, "--cohorts")) {
      cohorts = splitCsv(readRequiredFlagValue(args, index, token, "--cohorts", "--cohorts requires a csv"));
      index = nextIndex(index, token);
      continue;
    }
    if (matchFlagToken(token, "--question-ids")) {
      questionIds = splitCsv(readRequiredFlagValue(args, index, token, "--question-ids", "--question-ids requires a csv"));
      index = nextIndex(index, token);
      continue;
    }
    if (matchFlagToken(token, "--limit")) {
      limit = parsePositiveInt(
        readRequiredFlagValue(args, index, token, "--limit", "--limit requires a positive integer"),
        "--limit"
      );
      index = nextIndex(index, token);
      continue;
    }
    if (matchFlagToken(token, "--cache-sqlite")) {
      cacheSqlite = readRequiredFlagValue(args, index, token, "--cache-sqlite", "--cache-sqlite requires a path");
      index = nextIndex(index, token);
      continue;
    }
    if (matchFlagToken(token, "--usd-cap")) {
      usdCap = parseUsdCap(readRequiredFlagValue(args, index, token, "--usd-cap", "--usd-cap requires a number"));
      index = nextIndex(index, token);
      continue;
    }
    if (matchFlagToken(token, "--jobs")) {
      jobs = parsePositiveInt(
        readRequiredFlagValue(args, index, token, "--jobs", "--jobs requires a positive integer"),
        "--jobs"
      );
      index = nextIndex(index, token);
      continue;
    }
    if (matchFlagToken(token, "--task-observation-steps")) {
      const message = "--task-observation-steps requires an integer from 0 to 4";
      const value = readFlagValue(args, index, token, "--task-observation-steps");
      if (value === undefined || !/^[0-4]$/u.test(value)) throw new AlayaError("VALIDATION", message);
      taskObservationSteps = Number(value);
      index = nextIndex(index, token);
      continue;
    }
    if (matchFlagToken(token, "--qa-navigator")) {
      const message = "--qa-navigator requires legacy or thin";
      const value = readFlagValue(args, index, token, "--qa-navigator");
      if (value !== "legacy" && value !== "thin") throw new AlayaError("VALIDATION", message);
      qaNavigator = value;
      index = nextIndex(index, token);
      continue;
    }
    if (matchFlagToken(token, "--shard-budget-sqlite")) {
      shardBudgetSqlite = readRequiredFlagValue(
        args, index, token, "--shard-budget-sqlite", "--shard-budget-sqlite requires a path"
      );
      index = nextIndex(index, token);
      continue;
    }
    throw new AlayaError("VALIDATION", `unknown flag '${token}'`);
  }
  if (manifest === undefined || out === undefined) {
    throw new AlayaError("VALIDATION", "manifest-qa requires --manifest <path> and --out <dir>");
  }
  return {
    manifest,
    out,
    taskObservationSteps,
    qaNavigator,
    ...(cohorts === undefined ? {} : { cohorts }),
    ...(questionIds === undefined ? {} : { questionIds }),
    ...(limit === undefined ? {} : { limit }),
    ...(cacheSqlite === undefined ? {} : { cacheSqlite }),
    ...(usdCap === undefined ? {} : { usdCap }),
    ...(jobs === undefined ? {} : { jobs }),
    ...(shardBudgetSqlite === undefined ? {} : { shardBudgetSqlite })
  };
}

function splitCsv(value: string): string[] {
  return value.split(",").map((item) => item.trim()).filter((item) => item.length > 0);
}

function parseUsdCap(raw: string): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new AlayaError("VALIDATION", "--usd-cap must be a non-negative number");
  }
  return parsed;
}
