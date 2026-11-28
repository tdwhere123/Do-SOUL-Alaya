import { createHash } from "node:crypto";
import { lstatSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import { AlayaError, canonicalJson } from "@do-soul/alaya-protocol";
import { assertNotHeldOut, resolveKernelPath } from "./held-out.js";

export interface CompletionCacheUsage {
  prompt_tokens: number;
  completion_tokens: number;
}

export interface QaModelPricing {
  readonly inputUsdPerMillion: number;
  readonly outputUsdPerMillion: number;
}

export interface CompletionCacheStats {
  api_calls: number;
  unmetered_calls: number;
  failed_attempts: number;
  cache_hits: number;
  prompt_tokens: number;
  completion_tokens: number;
  estimated_usd: number;
}

export interface CompletionCache {
  readonly stats: CompletionCacheStats;
  get(input: CompletionCacheKey): string | undefined;
  put(input: CompletionCacheKey, content: string, usage?: CompletionCacheUsage): void;
  reserveAttemptUsd(upperUsd: number): void;
  settleReservedAttempt(reservedUsd: number, usage: CompletionCacheUsage, actualUsd: number): void;
  settleUnmeteredAttempt(): void;
  failReservedAttempt(): void;
  close(): void;
}

export interface CompletionCacheKey {
  readonly providerUrl: string;
  readonly model: string;
  readonly temperature: number;
  readonly maxTokens: number;
  readonly mode: string;
  readonly jsonObject: boolean;
  readonly messages: readonly { readonly role: string; readonly content: string }[];
}

const KNOWN_OPENAI_V1_MODEL_PRICING: Readonly<Record<string, QaModelPricing>> = Object.freeze({
  "gpt-4o-mini": { inputUsdPerMillion: 0.15, outputUsdPerMillion: 0.60 },
  "gpt-4o-mini-2024-07-18": { inputUsdPerMillion: 0.15, outputUsdPerMillion: 0.60 },
  "gpt-4o": { inputUsdPerMillion: 2.50, outputUsdPerMillion: 10.00 },
  "gpt-4o-2024-08-06": { inputUsdPerMillion: 2.50, outputUsdPerMillion: 10.00 },
  "gpt-4o-2024-11-20": { inputUsdPerMillion: 2.50, outputUsdPerMillion: 10.00 },
  "gpt-4o-2024-05-13": { inputUsdPerMillion: 5.00, outputUsdPerMillion: 15.00 },
  "gpt-4.1-nano": { inputUsdPerMillion: 0.10, outputUsdPerMillion: 0.40 },
  "gpt-4.1-nano-2025-04-14": { inputUsdPerMillion: 0.10, outputUsdPerMillion: 0.40 },
  "gpt-4.1-mini": { inputUsdPerMillion: 0.40, outputUsdPerMillion: 1.60 },
  "gpt-4.1-mini-2025-04-14": { inputUsdPerMillion: 0.40, outputUsdPerMillion: 1.60 },
  "gpt-4.1": { inputUsdPerMillion: 2.00, outputUsdPerMillion: 8.00 },
  "gpt-4.1-2025-04-14": { inputUsdPerMillion: 2.00, outputUsdPerMillion: 8.00 }
});

export function normalizePricedProviderRoute(providerUrl: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(providerUrl.trim());
  } catch {
    return undefined;
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.username.length > 0 ||
    parsed.password.length > 0 ||
    parsed.search.length > 0 ||
    parsed.hash.length > 0
  ) {
    return undefined;
  }
  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname.replace(/\/+$/u, "");
  if (host === "api.openai.com" && (parsed.port === "" || parsed.port === "443") && path === "/v1") {
    return "https://api.openai.com/v1";
  }
  return undefined;
}

export function resolveQaModelPricing(providerUrl: string, model: string): QaModelPricing | undefined {
  if (normalizePricedProviderRoute(providerUrl) !== "https://api.openai.com/v1") {
    return undefined;
  }
  const normalizedModel = model.trim();
  return Object.hasOwn(KNOWN_OPENAI_V1_MODEL_PRICING, normalizedModel)
    ? KNOWN_OPENAI_V1_MODEL_PRICING[normalizedModel]
    : undefined;
}

export function requireQaModelPricing(providerUrl: string, model: string): QaModelPricing {
  const pricing = resolveQaModelPricing(providerUrl, model);
  if (pricing === undefined) {
    throw new AlayaError(
      "VALIDATION",
      `unpriced QA provider/model combination ('${providerUrl}', '${model}'); configure a verified priced provider route and exact model/snapshot`
    );
  }
  return pricing;
}

const CREATE_SQL = `CREATE TABLE IF NOT EXISTS bench_qa_completion_cache (
  cache_key TEXT PRIMARY KEY,
  model TEXT NOT NULL,
  temperature REAL NOT NULL,
  max_tokens INTEGER NOT NULL,
  messages_json TEXT NOT NULL,
  content TEXT NOT NULL,
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  created_at TEXT NOT NULL
)`;

export function openCompletionCache(path: string | undefined): CompletionCache {
  const stats: CompletionCacheStats = {
    api_calls: 0,
    unmetered_calls: 0,
    failed_attempts: 0,
    cache_hits: 0,
    prompt_tokens: 0,
    completion_tokens: 0,
    estimated_usd: 0
  };
  if (path === undefined) return memoryCache(stats);
  for (const candidate of [path, `${path}-wal`, `${path}-shm`, `${path}-journal`]) {
    assertNotHeldOut(candidate);
    for (const target of [candidate, resolveKernelPath(candidate)]) {
      const entry = lstatSync(target, { throwIfNoEntry: false });
      if (entry?.isSymbolicLink() === true) {
        throw new AlayaError("CONFLICT", `refusing symlink completion cache path: ${target}`);
      }
      if (entry !== undefined && !entry.isDirectory() && entry.nlink !== 1) {
        throw new AlayaError("CONFLICT", `refusing hard-linked completion cache path: ${target}`);
      }
    }
  }
  const resolvedPath = resolveKernelPath(path);
  const beforeStat = lstatSync(resolvedPath, { throwIfNoEntry: false });
  assertNotHeldOut(dirname(resolvedPath));
  mkdirSync(dirname(resolvedPath), { recursive: true });
  const db = new Database(resolvedPath);
  try {
    const afterStat = lstatSync(resolvedPath);
    if (afterStat.isSymbolicLink() || !afterStat.isFile() || afterStat.nlink !== 1 ||
        (beforeStat !== undefined && (afterStat.dev !== beforeStat.dev || afterStat.ino !== beforeStat.ino))) {
      throw new AlayaError("CONFLICT", `completion cache inode verification failed: ${resolvedPath}`);
    }
    db.exec(CREATE_SQL);
  } catch (error) {
    db.close();
    throw error;
  }
  const select = db.prepare(
    "SELECT content FROM bench_qa_completion_cache WHERE cache_key = ?"
  );
  const insert = db.prepare(
    `INSERT OR REPLACE INTO bench_qa_completion_cache
      (cache_key, model, temperature, max_tokens, messages_json, content, prompt_tokens, completion_tokens, created_at)
      VALUES (@cache_key, @model, @temperature, @max_tokens, @messages_json, @content, @prompt_tokens, @completion_tokens, @created_at)`
  );
  return {
    stats,
    get(input) {
      const row = select.get(cacheKey(input)) as { content?: string } | undefined;
      if (row?.content === undefined) return undefined;
      stats.cache_hits += 1;
      return row.content;
    },
    put(input, content, usage) {
      insert.run({
        cache_key: cacheKey(input),
        model: input.model,
        temperature: input.temperature,
        max_tokens: input.maxTokens,
        messages_json: canonicalJson(input.messages),
        content,
        prompt_tokens: usage?.prompt_tokens ?? null,
        completion_tokens: usage?.completion_tokens ?? null,
        created_at: new Date().toISOString()
      });
    },
    reserveAttemptUsd(upperUsd) {
      stats.estimated_usd += upperUsd;
    },
    settleReservedAttempt(reservedUsd, usage, actualUsd) {
      stats.api_calls += 1;
      stats.prompt_tokens += usage.prompt_tokens;
      stats.completion_tokens += usage.completion_tokens;
      stats.estimated_usd = Math.max(0, stats.estimated_usd - reservedUsd) + actualUsd;
    },
    settleUnmeteredAttempt() {
      stats.api_calls += 1;
      stats.unmetered_calls += 1;
    },
    failReservedAttempt() {
      stats.failed_attempts += 1;
    },
    close() {
      db.close();
    }
  };
}

export function estimateCompletionUsd(usage: CompletionCacheUsage, pricing: QaModelPricing): number {
  return (
    usage.prompt_tokens * pricing.inputUsdPerMillion +
    usage.completion_tokens * pricing.outputUsdPerMillion
  ) / 1_000_000;
}

function memoryCache(stats: CompletionCacheStats): CompletionCache {
  const rows = new Map<string, string>();
  return {
    stats,
    get(input) {
      const hit = rows.get(cacheKey(input));
      if (hit === undefined) return undefined;
      stats.cache_hits += 1;
      return hit;
    },
    put(input, content) {
      rows.set(cacheKey(input), content);
    },
    reserveAttemptUsd(upperUsd) {
      stats.estimated_usd += upperUsd;
    },
    settleReservedAttempt(reservedUsd, usage, actualUsd) {
      stats.api_calls += 1;
      stats.prompt_tokens += usage.prompt_tokens;
      stats.completion_tokens += usage.completion_tokens;
      stats.estimated_usd = Math.max(0, stats.estimated_usd - reservedUsd) + actualUsd;
    },
    settleUnmeteredAttempt() {
      stats.api_calls += 1;
      stats.unmetered_calls += 1;
    },
    failReservedAttempt() {
      stats.failed_attempts += 1;
    },
    close() {}
  };
}

function cacheKey(input: CompletionCacheKey): string {
  return createHash("sha256").update(canonicalJson({
    providerUrl: input.providerUrl,
    model: input.model,
    temperature: input.temperature,
    maxTokens: input.maxTokens,
    mode: input.mode,
    jsonObject: input.jsonObject,
    messages: input.messages
  }), "utf8").digest("hex");
}
