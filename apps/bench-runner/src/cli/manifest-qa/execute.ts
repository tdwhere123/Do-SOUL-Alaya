import { closeSync, constants as fsConstants, fstatSync, fsyncSync, lstatSync, openSync, rmSync, writeSync } from "node:fs";
import { join } from "node:path";
import { AlayaError, IsoDatetimeStringSchema } from "@do-soul/alaya-protocol";
import { executeProviderChatCompletion } from "@do-soul/alaya-engine-gateway";
import type { QaChatFn } from "../../runs/qa/qa-chat.js";
import { resolveQaChatConfig, resolveQaJudgeChatConfig } from "../../runs/qa/qa-chat.js";
import { scoreQaQuestion, type QaDeliveredCandidate } from "../../runs/qa/qa-harness.js";
import { normalizePublicQaPassages, publicRecallReaderExtras } from "../../runs/qa/qa-answer-context.js";
import { asPublicRecord, collectPublicRecallRows, publicRecallContentText } from "../../runs/qa/qa-public-recall.js";
import { runGroundedTaskEvidenceRecall } from "../../runs/qa/qa-task-evidence-grounding.js";
import { chainIdentity, withSemanticChainDaemon } from "../../runs/recall-measurement/contract.js";
import { callMcpTool } from "../../harness/daemon/runtime/daemon-mcp-support.js";
import type { BenchDaemonHandle } from "../../harness/daemon.js";
import type { ManifestQaArgs } from "./args.js";
import { openCompletionCache, type CompletionCache, type CompletionCacheKey } from "./cache.js";
import { assertNotHeldOut, isKernelContainedPath, isKernelPhysicalNamedPath } from "./held-out.js";
import type { ManifestQaItem, OpenAdmittedRegularFile } from "./items.js";
import {
  assertNoSymlinkOrHardLinkTarget,
  bindManifestQaGroups,
  closeAllOpenSnapshots,
  ensureContainedPhysicalDirectory,
  preflightManifestQaRun,
  prepareContainedScratchDirectory
} from "./preflight.js";

export async function runManifestQa(rawArgs: ManifestQaArgs): Promise<number> {
  const openSnapshots = new Map<string, OpenAdmittedRegularFile>();
  let cache: CompletionCache | undefined;
  let boundOut: string | undefined;
  let lockPath: string | undefined;
  let lockFd: number | undefined;
  let lockIno: { readonly dev: number; readonly ino: number } | undefined;
  let scratch: string | undefined;
  let scratchOwned = false;
  let outputsReady = false;
  const verdicts: Record<string, unknown>[] = [];
  const receipts: Record<string, unknown>[] = [];
  try {
    const admitted = preflightManifestQaRun(rawArgs, openSnapshots);
    const answerCfg = resolveQaChatConfig();
    const judgeCfg = resolveQaJudgeChatConfig();
    boundOut = admitted.boundOut;
    ensureContainedPhysicalDirectory(boundOut, boundOut, "out", false);
    const claimed = acquireExclusiveOutLock(boundOut);
    lockPath = claimed.lockPath;
    lockFd = claimed.fd;
    lockIno = { dev: claimed.dev, ino: claimed.ino };
    const scratchPath = join(boundOut, "_scratch_snapshots");
    const sessionsRoot = join(boundOut, "_sessions");
    prepareContainedScratchDirectory(boundOut, scratchPath);
    scratch = scratchPath;
    scratchOwned = true;
    ensureContainedPhysicalDirectory(boundOut, sessionsRoot, "_sessions", true);
    const grouped = bindManifestQaGroups(admitted.preflighted, boundOut, scratch);
    closeAllOpenSnapshots(openSnapshots);

    cache = openCompletionCache(admitted.boundCacheSqlite);
    outputsReady = true;
    const answer = cachedChat(answerCfg, cache, rawArgs.usdCap, false);
    const judge = cachedChat(judgeCfg, cache, rawArgs.usdCap, false);
    const grounding = cachedChat(answerCfg, cache, rawArgs.usdCap, true);
    for (const [groupIndex, group] of grouped.entries()) {
      const groupSessionRoot = join(
        sessionsRoot,
        `group-${String(groupIndex + 1).padStart(4, "0")}-${chainIdentity(group.config).slice(0, 16)}`
      );
      ensureContainedPhysicalDirectory(boundOut, groupSessionRoot, "group session", true);
      await withSemanticChainDaemon(group.config, groupSessionRoot, async (daemon) => {
        for (const item of group.items) {
          const row = await evaluateItem(
            daemon, item, group.config.interpretation_clock, grounding, answer, judge, rawArgs.maxObservationSteps
          );
          verdicts.push(row.verdict);
          receipts.push(row.receipt);
        }
      });
    }
  } finally {
    closeAllOpenSnapshots(openSnapshots);
    try {
      if (outputsReady && boundOut !== undefined && cache !== undefined) {
        writeOutputs(boundOut, verdicts, receipts, cache.stats);
      }
    } finally {
      cache?.close();
      try {
        if (scratchOwned && boundOut !== undefined && scratch !== undefined) {
          const scratchEntry = lstatSync(scratch, { throwIfNoEntry: false });
          if (scratchEntry?.isDirectory() === true && !scratchEntry.isSymbolicLink() &&
              isKernelPhysicalNamedPath(scratch) && isKernelContainedPath(boundOut, scratch)) {
            rmSync(scratch, { recursive: true, force: true });
          }
        }
      } finally {
        releaseExclusiveOutLock(boundOut, lockPath, lockFd, lockIno);
      }
    }
  }
  return 0;
}

function acquireExclusiveOutLock(boundOut: string): Readonly<{
  readonly lockPath: string;
  readonly fd: number;
  readonly dev: number;
  readonly ino: number;
}> {
  const lockPath = join(boundOut, ".manifest-qa.lock");
  assertNotHeldOut(lockPath);
  assertNoSymlinkOrHardLinkTarget(lockPath, ".manifest-qa.lock");
  let fd: number;
  try {
    fd = openSync(
      lockPath,
      fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW,
      0o600
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "EEXIST") {
      throw new AlayaError("CONFLICT", `output directory is already claimed by another manifest-qa run: ${boundOut}`);
    }
    throw error;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1 || !isKernelPhysicalNamedPath(lockPath) || !isKernelContainedPath(boundOut, lockPath)) {
      throw new AlayaError("CONFLICT", `output lock is not a unique contained regular file: ${lockPath}`);
    }
    return { lockPath, fd, dev: st.dev, ino: st.ino };
  } catch (error) {
    try { closeSync(fd); } catch { /* Closed */ }
    rmSync(lockPath, { force: true });
    throw error;
  }
}

function releaseExclusiveOutLock(
  boundOut: string | undefined,
  lockPath: string | undefined,
  lockFd: number | undefined,
  lockIno: { readonly dev: number; readonly ino: number } | undefined
): void {
  if (lockFd !== undefined) {
    try { closeSync(lockFd); } catch { /* Already closed */ }
  }
  if (boundOut === undefined || lockPath === undefined || lockIno === undefined) return;
  const st = lstatSync(lockPath, { throwIfNoEntry: false });
  if (st !== undefined && !st.isSymbolicLink() && st.isFile() && st.nlink === 1 &&
      st.dev === lockIno.dev && st.ino === lockIno.ino &&
      isKernelPhysicalNamedPath(lockPath) && isKernelContainedPath(boundOut, lockPath)) {
    rmSync(lockPath, { force: true });
  }
}

function cachedChat(
  config: ReturnType<typeof resolveQaChatConfig>,
  cache: CompletionCache,
  usdCap: number | undefined,
  jsonObject: boolean
): QaChatFn {
  return async (system, user) => {
    const key: CompletionCacheKey = {
      providerUrl: config.url,
      model: config.model,
      temperature: 0,
      maxTokens: 1600,
      mode: "json",
      jsonObject,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user }
      ]
    };
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    if (usdCap !== undefined && (usdCap <= 0 || cache.stats.estimated_usd >= usdCap)) {
      throw new AlayaError("CONFLICT", `usd cap exhausted before paid call: ${cache.stats.estimated_usd} >= ${usdCap}`);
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
      throw new AlayaError("CONFLICT", `usd cap exceeded after call: ${cache.stats.estimated_usd} > ${usdCap}`);
    }
    cache.put(key, execution.result.text, usage);
    return execution.result.text;
  };
}

async function evaluateItem(
  daemon: BenchDaemonHandle,
  item: ManifestQaItem,
  configClock: string | undefined,
  groundingChat: QaChatFn,
  answerChat: QaChatFn,
  judgeChat: QaChatFn,
  maxObservationSteps: number
) {
  const isoCandidate = item.interpretation_clock ?? configClock ?? item.question_date;
  const isoClock = IsoDatetimeStringSchema.safeParse(isoCandidate).success ? isoCandidate : undefined;
  const initialRequest = recallArgs(item.question, isoClock, "full", 16);
  const initial = await callMcpTool(daemon.mcpClient, "soul.recall", initialRequest);
  const grounded = await runGroundedTaskEvidenceRecall({
    question: item.question,
    questionDate: isoClock ?? item.question_date,
    initialRecall: initial,
    chat: groundingChat,
    workspaceId: item.workspace_id ?? daemon.workspaceId,
    maxObservationSteps,
    runFollowupRecall: async (taskEvidence) => callMcpTool(daemon.mcpClient, "soul.recall", {
      ...recallArgs(item.question, isoClock, "passage", 10),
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
    questionDate: item.question_date.length > 0 ? item.question_date : (isoClock ?? ""),
    goldAnswer: item.gold_answer,
    delivered,
    ...extras
  }, answerChat, judgeChat);
  const receipt = asPublicRecord(grounded.finalRecall);
  const taskReceipt = asPublicRecord(receipt?.task_delivery_receipt);
  const scopeKind = grounded.taskEvidence?.contract.declared_scope.scope_kind;
  return {
    verdict: { ...verdict, cohort: item.cohort, category: item.category },
    receipt: {
      question_id: item.question_id,
      cohort: item.cohort,
      task_delivery_receipt: taskReceipt !== undefined,
      ...(scopeKind === undefined ? {} : { scope_kind: scopeKind }),
      semantic_status: taskReceipt?.semantic_status,
      scope_status: taskReceipt?.scope_status,
      execution_stop_reason: taskReceipt?.execution_stop_reason,
      within_wire_budget: taskReceipt?.within_wire_budget,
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
  const entries: readonly (readonly [string, string])[] = [
    ["verdicts.jsonl", verdicts.map((row) => JSON.stringify(row)).join("\n") + (verdicts.length > 0 ? "\n" : "")],
    ["receipts.jsonl", receipts.map((row) => JSON.stringify(row)).join("\n") + (receipts.length > 0 ? "\n" : "")],
    ["summary.json", `${JSON.stringify(buildSummary(verdicts, receipts, stats), null, 2)}\n`]
  ];
  for (const [name, content] of entries) {
    const target = join(out, name);
    assertNotHeldOut(target);
    assertNoSymlinkOrHardLinkTarget(target, name);
    writeRegularOutputNoFollow(target, content, name);
  }
}

function writeRegularOutputNoFollow(target: string, content: string, label: string): void {
  const bytes = Buffer.from(content, "utf8");
  const fd = openSync(
    target,
    fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_TRUNC | fsConstants.O_NOFOLLOW,
    0o600
  );
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1) {
      throw new AlayaError("CONFLICT", `output target is not a unique regular file (${label}): ${target}`);
    }
    let written = 0;
    while (written < bytes.length) {
      written += writeSync(fd, bytes, written, bytes.length - written);
    }
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function isFalseCertifiedCompleteReceipt(row: Record<string, unknown>): boolean {
  if (row.scope_kind === "open_corpus" &&
      (row.semantic_status === "certified_complete" || row.scope_status === "exhausted_under_contract")) {
    return true;
  }
  if (row.semantic_status !== "certified_complete") {
    return false;
  }
  return row.scope_status !== "exhausted_under_contract" ||
    row.execution_stop_reason !== "no_unresolved_gaps" ||
    row.within_wire_budget !== true;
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
      false_certified_complete: receipts.filter(isFalseCertifiedCompleteReceipt).length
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
