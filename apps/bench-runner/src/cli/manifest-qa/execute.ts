import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AlayaError } from "@do-soul/alaya-protocol";
import { executeProviderChatCompletion } from "@do-soul/alaya-engine-gateway";
import type { QaChatFn } from "../../runs/qa/qa-chat.js";
import { resolveQaChatConfig, resolveQaJudgeChatConfig } from "../../runs/qa/qa-chat.js";
import { scoreQaQuestion, type QaDeliveredCandidate } from "../../runs/qa/qa-harness.js";
import { normalizePublicQaPassages, publicRecallReaderExtras } from "../../runs/qa/qa-answer-context.js";
import { asPublicRecord, collectPublicRecallRows, publicRecallContentText } from "../../runs/qa/qa-public-recall.js";
import { runGroundedTaskEvidenceRecall } from "../../runs/qa/qa-task-evidence-grounding.js";
import {
  SemanticChainConfigSchema,
  withSemanticChainDaemon
} from "../../runs/recall-measurement/contract.js";
import { readCurrentExtractionAuthorityRevision } from "../../runs/extraction/authority/inspection.js";
import { copyRegularFileNoFollow, hashRegularFileNoFollow } from "../../runs/snapshot/bound-file.js";
import { canonicalPath, canonicalPathsOverlap } from "../../runs/fs/opened-contained-path.js";
import { callMcpTool } from "../../harness/daemon/runtime/daemon-mcp-support.js";
import type { BenchDaemonHandle } from "../../harness/daemon.js";
import type { ManifestQaArgs } from "./args.js";
import { openCompletionCache, type CompletionCache, type CompletionCacheKey } from "./cache.js";
import { assertNotHeldOut } from "./held-out.js";
import { loadManifestItems, type ManifestQaItem } from "./items.js";

export async function runManifestQa(args: ManifestQaArgs): Promise<number> {
  assertNotHeldOut(args.manifest);
  assertNotHeldOut(args.out);
  if (args.cacheSqlite !== undefined) assertNotHeldOut(args.cacheSqlite);
  const items = loadManifestItems(args);
  for (const item of items) {
    const raw = loadConfig(item);
    const snapshotPath = String(raw.snapshot_path);
    assertNotHeldOut(snapshotPath);
    refuseOverlap(args.out, snapshotPath);
  }
  mkdirSync(args.out, { recursive: true });
  const scratch = join(args.out, "_scratch_snapshots");
  const cache = openCompletionCache(args.cacheSqlite);
  const answer = cachedChat(resolveQaChatConfig(), cache, args.usdCap, false);
  const judge = cachedChat(resolveQaJudgeChatConfig(), cache, args.usdCap, false);
  const grounding = cachedChat(resolveQaChatConfig(), cache, args.usdCap, true);
  const verdicts: Record<string, unknown>[] = [];
  const receipts: Record<string, unknown>[] = [];
  try {
    for (const group of groupItems(items, args.out, scratch)) {
      await withSemanticChainDaemon(group.config, join(args.out, "_sessions"), async (daemon) => {
        for (const item of group.items) {
          const row = await evaluateItem(daemon, item, grounding, answer, judge, args.maxObservationSteps);
          verdicts.push(row.verdict);
          receipts.push(row.receipt);
        }
      });
    }
  } finally {
    writeOutputs(args.out, verdicts, receipts, cache.stats);
    cache.close();
    rmSync(scratch, { recursive: true, force: true });
  }
  return 0;
}

function cachedChat(
  config: ReturnType<typeof resolveQaChatConfig>,
  cache: CompletionCache,
  usdCap: number | undefined,
  jsonObject: boolean
): QaChatFn {
  return async (system, user) => {
    const key: CompletionCacheKey = {
      model: config.model,
      temperature: 0,
      maxTokens: 1600,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user }
      ]
    };
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    if (usdCap !== undefined && cache.stats.estimated_usd > usdCap) {
      throw new Error(`usd cap exceeded before call: ${cache.stats.estimated_usd} > ${usdCap}`);
    }
    const execution = await executeProviderChatCompletion({
      providerUrl: config.url,
      apiKey: config.apiKey,
      model: config.model,
      systemPrompt: system,
      userPrompt: user,
      temperature: 0,
      maxOutputTokens: 1600,
      mode: "json",
      jsonObject,
      env: process.env
    }, {
      maxRetries: 2,
      retryDelaysMs: [400, 800],
      retryHttpStatuses: [429, 500, 502, 503, 504],
      retryNetworkErrors: true
    });
    const usage = {
      prompt_tokens: execution.result.usage?.inputTokens ?? 0,
      completion_tokens: execution.result.usage?.outputTokens ?? 0
    };
    cache.addCost(usage);
    if (usdCap !== undefined && cache.stats.estimated_usd > usdCap) {
      throw new Error(`usd cap exceeded after call: ${cache.stats.estimated_usd} > ${usdCap}`);
    }
    cache.put(key, execution.result.text, usage);
    return execution.result.text;
  };
}

function groupItems(items: readonly ManifestQaItem[], out: string, scratch: string) {
  const groups = new Map<string, { config: ReturnType<typeof bindConfig>; items: ManifestQaItem[] }>();
  for (const item of items) {
    const config = bindConfig(item, out, scratch);
    const key = `${config.snapshot_path}\0${config.workspace_id}`;
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { config, items: [item] });
    else group.items.push(item);
  }
  return [...groups.values()];
}

function bindConfig(item: ManifestQaItem, out: string, scratch: string) {
  const raw = loadConfig(item);
  const snapshotPath = String(raw.snapshot_path);
  assertNotHeldOut(snapshotPath);
  refuseOverlap(out, snapshotPath);
  const sha256 = hashRegularFileNoFollow(snapshotPath);
  const copy = join(scratch, sha256, "source-index.sqlite");
  if (!existsSync(copy)) {
    copyRegularFileNoFollow({ sourcePath: snapshotPath, targetPath: copy, expectedSha256: sha256 });
  } else if (hashRegularFileNoFollow(copy) !== sha256) {
    throw new AlayaError("CONFLICT", "scratch snapshot digest drifted");
  }
  const current = readCurrentExtractionAuthorityRevision();
  const existing = typeof raw.consumer_revision === "string" ? raw.consumer_revision : undefined;
  if (existing !== undefined && existing !== current) {
    throw new AlayaError("CONFLICT", "snapshot already binds a different consumer revision");
  }
  return SemanticChainConfigSchema.parse({
    ...raw,
    consumer_revision: current,
    ...(raw.source_index === undefined ? { snapshot_path: copy, snapshot_sha256: sha256 } : {
      snapshot_path: snapshotPath,
      snapshot_sha256: sha256,
      consumer_snapshot_path: copy
    })
  });
}

function loadConfig(item: ManifestQaItem): Record<string, unknown> {
  if (item.chain_config_path !== undefined) {
    assertNotHeldOut(item.chain_config_path);
    return JSON.parse(readFileSync(item.chain_config_path, "utf8")) as Record<string, unknown>;
  }
  if (item.config !== undefined) return item.config;
  throw new Error(`${item.question_id} missing chain config`);
}

function refuseOverlap(out: string, snapshotPath: string): void {
  if (canonicalPathsOverlap(canonicalPath(out), canonicalPath(snapshotPath))) {
    throw new AlayaError("CONFLICT", "output directory overlaps a snapshot path");
  }
}

async function evaluateItem(
  daemon: BenchDaemonHandle,
  item: ManifestQaItem,
  groundingChat: QaChatFn,
  answerChat: QaChatFn,
  judgeChat: QaChatFn,
  maxObservationSteps: number
) {
  const clock = item.interpretation_clock ?? item.question_date;
  const initialRequest = recallArgs(item.question, clock, "full", 16);
  const initial = await callMcpTool(daemon.mcpClient, "soul.recall", initialRequest);
  const grounded = await runGroundedTaskEvidenceRecall({
    question: item.question,
    questionDate: clock,
    initialRecall: initial,
    chat: groundingChat,
    workspaceId: item.workspace_id ?? daemon.workspaceId,
    maxObservationSteps,
    runFollowupRecall: async (taskEvidence) => callMcpTool(daemon.mcpClient, "soul.recall", {
      ...recallArgs(item.question, clock, "passage", 10),
      task_evidence: taskEvidence
    })
  });
  const delivered = publicPassages(grounded.finalRecall);
  const extras = publicRecallReaderExtras(grounded.finalRecall);
  const verdict = await scoreQaQuestion({
    questionId: item.question_id,
    questionType: item.question_type,
    isAbstention: item.is_abstention,
    question: item.question,
    questionDate: item.question_date,
    goldAnswer: item.gold_answer,
    delivered,
    ...extras
  }, answerChat, judgeChat);
  const receipt = asPublicRecord(grounded.finalRecall);
  const taskReceipt = asPublicRecord(receipt?.task_delivery_receipt);
  return {
    verdict: { ...verdict, cohort: item.cohort, category: item.category },
    receipt: {
      question_id: item.question_id,
      cohort: item.cohort,
      task_delivery_receipt: taskReceipt !== undefined,
      scope_status: taskReceipt?.scope_status,
      execution_stop_reason: taskReceipt?.execution_stop_reason,
      groundingStats: grounded.groundingStats,
      delivered_count: delivered.length
    }
  };
}

function recallArgs(
  query: string,
  clock: string | undefined,
  responseView: "full" | "passage",
  maxResults: number
): Record<string, unknown> {
  return {
    query,
    ...(clock === undefined || clock.length === 0 ? {} : { source_observed_at: clock }),
    max_results: maxResults,
    scope_class: "project",
    enumeration_policy: "native_query",
    result_kind_view: "source_only",
    response_view: responseView,
    protocol_version: 1,
    supports_source_evidence: true
  };
}

function publicPassages(recall: unknown): QaDeliveredCandidate[] {
  return normalizePublicQaPassages(collectPublicRecallRows(recall).map((row, index) => ({
    objectId: typeof row.object_id === "string" && row.object_id.length > 0
      ? row.object_id
      : typeof row.label === "string" && row.label.length > 0
        ? row.label
        : `passage-${index + 1}`,
    content: publicRecallContentText(row),
    sourceRank: index + 1,
    ...(row.source_time === undefined ? {} : { source_time: row.source_time as QaDeliveredCandidate["source_time"] }),
    ...(row.source_disclosure === undefined ? {} : { source_disclosure: row.source_disclosure }),
    ...(row.recorded_at === undefined ? {} : { recorded_at: row.recorded_at as string | null })
  })));
}

function writeOutputs(
  out: string,
  verdicts: readonly Record<string, unknown>[],
  receipts: readonly Record<string, unknown>[],
  stats: CompletionCache["stats"]
): void {
  writeFileSync(join(out, "verdicts.jsonl"), verdicts.map((row) => JSON.stringify(row)).join("\n") + (verdicts.length > 0 ? "\n" : ""));
  writeFileSync(join(out, "receipts.jsonl"), receipts.map((row) => JSON.stringify(row)).join("\n") + (receipts.length > 0 ? "\n" : ""));
  writeFileSync(join(out, "summary.json"), `${JSON.stringify(buildSummary(verdicts, receipts, stats), null, 2)}\n`);
}

function buildSummary(
  verdicts: readonly Record<string, unknown>[],
  receipts: readonly Record<string, unknown>[],
  stats: CompletionCache["stats"]
) {
  const byCohort: Record<string, ReturnType<typeof emptyTally>> = {};
  for (const row of verdicts) {
    const cohort = String(row.cohort ?? "items");
    byCohort[cohort] = addTally(byCohort[cohort] ?? emptyTally(), row);
  }
  return {
    overall: tallyAll(verdicts),
    panel24: byCohort.panel24 ?? emptyTally(),
    lme60: byCohort.lme60 ?? emptyTally(),
    locomo60: byCohort.locomo60 ?? emptyTally(),
    answerable: tallyAll(verdicts.filter((row) => row.isAbstention !== true)),
    abstention: tallyAll(verdicts.filter((row) => row.isAbstention === true)),
    lme60_by_type: groupBy(verdicts.filter((row) => row.cohort === "lme60"), "questionType"),
    locomo60_by_cat: groupBy(verdicts.filter((row) => row.cohort === "locomo60"), "category"),
    audit: {
      task_receipt_attached: receipts.filter((row) => row.task_delivery_receipt === true).length,
      admitted_mentions: sum(receipts, (row) => Number(asPublicRecord(row.groundingStats)?.admittedMentions ?? 0)),
      rejected_mentions: sum(receipts, (row) => Number(asPublicRecord(row.groundingStats)?.rejectedMentions ?? 0)),
      false_certified_complete: receipts.filter((row) =>
        row.scope_status === "exhausted_under_contract" && row.execution_stop_reason !== undefined &&
        row.execution_stop_reason !== null && row.execution_stop_reason !== "complete").length
    },
    held_out_cases: 0,
    usd: stats
  };
}

interface CohortTally {
  total: number;
  correct: number;
  accuracy: number | null;
}

function emptyTally(): CohortTally {
  return { total: 0, correct: 0, accuracy: null };
}

function addTally(state: CohortTally, row: Record<string, unknown>): CohortTally {
  const total = state.total + 1;
  const correct = state.correct + (row.correct === true ? 1 : 0);
  return { total, correct, accuracy: total === 0 ? null : correct / total };
}

function tallyAll(rows: readonly Record<string, unknown>[]): CohortTally {
  let state = emptyTally();
  for (const row of rows) state = addTally(state, row);
  return state;
}

function groupBy(rows: readonly Record<string, unknown>[], key: string): Record<string, CohortTally> {
  const grouped: Record<string, CohortTally> = {};
  for (const row of rows) {
    const label = String(row[key] ?? "unknown");
    grouped[label] = addTally(Object.hasOwn(grouped, label) ? grouped[label]! : emptyTally(), row);
  }
  return grouped;
}

function sum(rows: readonly Record<string, unknown>[], read: (row: Record<string, unknown>) => number): number {
  return rows.reduce((total, row) => total + read(row), 0);
}
