import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
import Database from "better-sqlite3";
import { AlayaError, canonicalJson } from "@do-soul/alaya-protocol";
import { assertNotHeldOut, resolveKernelPath } from "./held-out.js";

export interface CompletionCacheUsage {
  prompt_tokens: number;
  completion_tokens: number;
}

export interface CompletionCacheStats {
  api_calls: number;
  cache_hits: number;
  prompt_tokens: number;
  completion_tokens: number;
  estimated_usd: number;
}

export interface CompletionCache {
  readonly stats: CompletionCacheStats;
  get(input: CompletionCacheKey): string | undefined;
  put(input: CompletionCacheKey, content: string, usage: CompletionCacheUsage): void;
  addCost(usage: CompletionCacheUsage): void;
  close(): void;
}

export interface CompletionCacheKey {
  readonly model: string;
  readonly temperature: number;
  readonly maxTokens: number;
  readonly messages: readonly { readonly role: string; readonly content: string }[];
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
    api_calls: 0, cache_hits: 0, prompt_tokens: 0, completion_tokens: 0, estimated_usd: 0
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
  const db = new Database(resolveKernelPath(path));
  db.exec(CREATE_SQL);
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
        prompt_tokens: usage.prompt_tokens,
        completion_tokens: usage.completion_tokens,
        created_at: new Date().toISOString()
      });
    },
    addCost(usage) {
      addUsage(stats, usage);
    },
    close() {
      db.close();
    }
  };
}

export function estimateCompletionUsd(usage: CompletionCacheUsage): number {
  const inputPrice = envPrice("ALAYA_QA_INPUT_PRICE_USD_PER_MILLION", 0.15);
  const outputPrice = envPrice("ALAYA_QA_OUTPUT_PRICE_USD_PER_MILLION", 0.6);
  return (usage.prompt_tokens * inputPrice + usage.completion_tokens * outputPrice) / 1_000_000;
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
    addCost(usage) {
      addUsage(stats, usage);
    },
    close() {}
  };
}

function addUsage(stats: CompletionCacheStats, usage: CompletionCacheUsage): void {
  stats.api_calls += 1;
  stats.prompt_tokens += usage.prompt_tokens;
  stats.completion_tokens += usage.completion_tokens;
  stats.estimated_usd += estimateCompletionUsd(usage);
}

function cacheKey(input: CompletionCacheKey): string {
  return createHash("sha256").update(canonicalJson({
    model: input.model,
    temperature: input.temperature,
    maxTokens: input.maxTokens,
    messages: input.messages
  }), "utf8").digest("hex");
}

function envPrice(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw >= 0 ? raw : fallback;
}
