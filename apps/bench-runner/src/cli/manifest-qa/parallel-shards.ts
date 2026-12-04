import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, lstatSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { AlayaError } from "@do-soul/alaya-protocol";
import type { ManifestQaArgs } from "./args.js";
import {
  addCompletionCacheStats,
  emptyCompletionCacheStats,
  openSharedBudgetLedger,
  type CompletionCacheStats
} from "./cache.js";
import { assertNotHeldOut, isKernelContainedPath, isKernelPhysicalNamedPath } from "./held-out.js";
import type { ManifestQaItem } from "./items.js";
import { ensureContainedPhysicalDirectory, type ManifestQaGroup } from "./preflight.js";

const MAX_SHARD_WORKERS = 6;

export function assignGroupsToShards<T extends { readonly items: readonly unknown[] }>(
  grouped: readonly T[],
  jobs: number
): T[][] {
  const workerCount = Math.min(Math.max(jobs, 1), grouped.length, MAX_SHARD_WORKERS);
  const ordered = grouped.map((group, index) => ({ group, index }))
    .sort((left, right) => right.group.items.length - left.group.items.length || left.index - right.index);
  const shards: T[][] = Array.from({ length: workerCount }, () => []);
  const loads = new Array<number>(workerCount).fill(0);
  for (const { group } of ordered) {
    let best = 0;
    for (let index = 1; index < workerCount; index += 1) {
      if (loads[index]! < loads[best]!) best = index;
    }
    shards[best]!.push(group);
    loads[best]! += group.items.length;
  }
  return shards.filter((shard) => shard.length > 0);
}

function resolveManifestQaChildArgv(cliArgs: readonly string[]): string[] {
  const binCandidates = [
    fileURLToPath(new URL("../../../bin/alaya-bench-runner.mjs", import.meta.url)),
    join(process.cwd(), "apps/bench-runner/bin/alaya-bench-runner.mjs"),
    join(process.cwd(), "bin/alaya-bench-runner.mjs")
  ];
  for (const binPath of binCandidates) {
    if (!existsSync(binPath)) continue;
    const distCli = join(dirname(binPath), "..", "dist", "cli", "index.js");
    if (existsSync(distCli)) return [binPath, ...cliArgs];
  }
  throw new AlayaError("UNAVAILABLE", "manifest-qa parallel shards cannot resolve CLI entrypoint");
}

export interface ManifestQaShardMerge {
  readonly verdicts: Record<string, unknown>[];
  readonly receipts: Record<string, unknown>[];
  readonly stats: CompletionCacheStats;
  readonly failed?: string;
}

export async function runManifestQaParallelShards(input: {
  readonly rawArgs: ManifestQaArgs;
  readonly boundOut: string;
  readonly grouped: readonly ManifestQaGroup[];
  readonly plannedItems: readonly ManifestQaItem[];
  readonly boundCacheSqlite?: string;
}): Promise<ManifestQaShardMerge> {
  const shards = assignGroupsToShards(input.grouped, input.rawArgs.jobs ?? 1);
  const shardsRoot = join(input.boundOut, "_shards");
  const budgetSqlitePath = input.rawArgs.usdCap === undefined ? undefined : join(input.boundOut, "_shared_budget.sqlite");
  removeContainedPath(input.boundOut, shardsRoot);
  if (budgetSqlitePath !== undefined) removeSqliteSidecars(input.boundOut, budgetSqlitePath);
  ensureContainedPhysicalDirectory(input.boundOut, shardsRoot, "_shards", true);
  let budget: ReturnType<typeof openSharedBudgetLedger> | undefined;
  if (budgetSqlitePath !== undefined) {
    budget = openSharedBudgetLedger(budgetSqlitePath, input.rawArgs.usdCap!);
  }
  const children: ChildProcess[] = [];
  try {
    for (const [index, shard] of shards.entries()) {
      const shardOut = join(shardsRoot, `shard-${index}`);
      ensureContainedPhysicalDirectory(input.boundOut, shardOut, "shard out", false);
      children.push(spawn(process.execPath, resolveManifestQaChildArgv(buildChildArgs(input, shard, shardOut, budgetSqlitePath)), {
        stdio: ["ignore", "inherit", "inherit"],
        env: process.env
      }));
    }
    let failed: string | undefined;
    try {
      const exitCodes = await waitForShardChildren(children);
      const bad = exitCodes.find((code) => code !== 0);
      if (bad !== undefined) failed = `manifest-qa shard worker exited ${bad}`;
    } catch (error) {
      failed = error instanceof Error ? error.message : String(error);
    }
    const merged = collectShardOutputs(shardsRoot, shards.length, input.plannedItems);
    return { ...merged, ...(failed === undefined ? {} : { failed }) };
  } finally {
    budget?.close();
    removeContainedPath(input.boundOut, shardsRoot);
    if (budgetSqlitePath !== undefined) removeSqliteSidecars(input.boundOut, budgetSqlitePath);
  }
}

function buildChildArgs(
  input: {
    readonly rawArgs: ManifestQaArgs;
    readonly boundCacheSqlite?: string;
  },
  shard: readonly ManifestQaGroup[],
  shardOut: string,
  budgetSqlitePath: string | undefined
): string[] {
  const questionIds = [...new Set(shard.flatMap((group) => group.items.map((item) => item.question_id)))];
  return [
    "manifest-qa",
    "--manifest", input.rawArgs.manifest,
    "--out", shardOut,
    "--question-ids", questionIds.join(","),
    "--jobs", "1",
    ...(input.rawArgs.taskObservationSteps === undefined ? [] : ["--task-observation-steps", String(input.rawArgs.taskObservationSteps)]),
    ...(input.rawArgs.qaNavigator === undefined ? [] : ["--qa-navigator", input.rawArgs.qaNavigator]),
    ...(input.rawArgs.cohorts === undefined ? [] : ["--cohorts", input.rawArgs.cohorts.join(",")]),
    ...(input.boundCacheSqlite === undefined ? [] : ["--cache-sqlite", input.boundCacheSqlite]),
    ...(input.rawArgs.usdCap === undefined || budgetSqlitePath === undefined
      ? []
      : ["--usd-cap", String(input.rawArgs.usdCap), "--shard-budget-sqlite", budgetSqlitePath])
  ];
}

function waitForShardChildren(children: readonly ChildProcess[]): Promise<number[]> {
  const codes = new Array<number>(children.length).fill(1);
  return new Promise((resolve) => {
    let remaining = children.length;
    let failed = false;
    const settleOne = (): void => {
      remaining -= 1;
      if (remaining === 0) resolve(codes);
    };
    for (const [index, child] of children.entries()) {
      let done = false;
      const finish = (code: number): void => {
        if (done) return;
        done = true;
        codes[index] = code;
        if (code !== 0 && !failed) {
          failed = true;
          killLiveChildren(children);
        }
        settleOne();
      };
      child.once("error", () => finish(1));
      child.once("exit", (code, signal) => finish(code ?? (signal === null ? 0 : 1)));
    }
  });
}

function killLiveChildren(children: readonly ChildProcess[]): void {
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
  }
}

function collectShardOutputs(
  shardsRoot: string, shardCount: number, plannedItems: readonly ManifestQaItem[]
): ManifestQaShardMerge {
  const verdicts: Record<string, unknown>[] = [];
  const receipts: Record<string, unknown>[] = [];
  const stats = emptyCompletionCacheStats();
  for (let index = 0; index < shardCount; index += 1) {
    const shardOut = join(shardsRoot, `shard-${index}`);
    verdicts.push(...readJsonl(join(shardOut, "verdicts.jsonl")));
    receipts.push(...readJsonl(join(shardOut, "receipts.jsonl")));
    addCompletionCacheStats(stats, readShardUsdStats(join(shardOut, "summary.json")));
  }
  return {
    verdicts: orderRowsByPlanned(verdicts, plannedItems),
    receipts: orderRowsByPlanned(receipts, plannedItems),
    stats
  };
}

function orderRowsByPlanned(
  rows: readonly Record<string, unknown>[], plannedItems: readonly ManifestQaItem[]
): Record<string, unknown>[] {
  const buckets = new Map<string, Record<string, unknown>[]>();
  for (const row of rows) {
    const key = rowKey(row);
    const list = buckets.get(key) ?? [];
    list.push(row);
    buckets.set(key, list);
  }
  const ordered: Record<string, unknown>[] = [];
  for (const item of plannedItems) {
    const list = buckets.get(`${item.question_id}\0${item.cohort}`);
    if (list !== undefined && list.length > 0) ordered.push(list.shift()!);
  }
  for (const rest of buckets.values()) ordered.push(...rest);
  return ordered;
}

function rowKey(row: Record<string, unknown>): string {
  const questionId = typeof row.question_id === "string" ? row.question_id : String(row.questionId ?? "");
  return `${questionId}\0${String(row.cohort ?? "")}`;
}

function readJsonl(path: string): Record<string, unknown>[] {
  if (!existsSync(path)) return [];
  const rows: Record<string, unknown>[] = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    try { rows.push(JSON.parse(trimmed) as Record<string, unknown>); } catch { /* partial shard line */ }
  }
  return rows;
}

function readShardUsdStats(path: string): CompletionCacheStats {
  const empty = emptyCompletionCacheStats();
  if (!existsSync(path)) return empty;
  try {
    const usd = (JSON.parse(readFileSync(path, "utf8")) as { usd?: Record<string, unknown> }).usd;
    if (usd === undefined) return empty;
    return {
      api_calls: Number(usd.api_calls ?? 0),
      unmetered_calls: Number(usd.unmetered_calls ?? 0),
      failed_attempts: Number(usd.failed_attempts ?? 0),
      cache_hits: Number(usd.cache_hits ?? 0),
      prompt_tokens: Number(usd.prompt_tokens ?? 0),
      completion_tokens: Number(usd.completion_tokens ?? 0),
      estimated_usd: Number(usd.estimated_usd ?? 0)
    };
  } catch {
    return empty;
  }
}

function removeContainedPath(boundOut: string, target: string): void {
  assertNotHeldOut(target);
  const entry = lstatSync(target, { throwIfNoEntry: false });
  if (entry === undefined || entry.isSymbolicLink()) return;
  if (!isKernelPhysicalNamedPath(target) || !isKernelContainedPath(boundOut, target)) return;
  rmSync(target, { recursive: true, force: true });
}

function removeSqliteSidecars(boundOut: string, path: string): void {
  for (const candidate of [path, `${path}-wal`, `${path}-shm`, `${path}-journal`]) {
    const entry = lstatSync(candidate, { throwIfNoEntry: false });
    if (entry === undefined || entry.isSymbolicLink() || entry.isDirectory()) continue;
    if (!isKernelPhysicalNamedPath(candidate) || !isKernelContainedPath(boundOut, candidate)) continue;
    rmSync(candidate, { force: true });
  }
}
