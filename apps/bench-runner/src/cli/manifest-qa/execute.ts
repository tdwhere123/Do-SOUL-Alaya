import { closeSync, constants as fsConstants, fstatSync, fsyncSync, lstatSync, openSync, rmSync, writeSync } from "node:fs";
import { join } from "node:path";
import { AlayaError, IsoDatetimeStringSchema, ftsSurfaceTokens } from "@do-soul/alaya-protocol";
import { executeProviderChatCompletion, ProviderChatCompletionError } from "@do-soul/alaya-engine-gateway";
import type { QaChatFn } from "../../runs/qa/qa-chat.js";
import { resolveQaChatConfig, resolveQaJudgeChatConfig } from "../../runs/qa/qa-chat.js";
import { scoreQaQuestion } from "../../runs/qa/qa-harness.js";
import { publicRecallReaderExtras, selectReaderCalculationDisclosure, type QaMemberIndexLine } from "../../runs/qa/qa-answer-context.js";
import { runPublicQaNavigation } from "../../runs/qa/qa-public-navigator.js";
import { hasSubjectMismatchOnly, readReaderTaskReceipt } from "../../runs/qa/qa-visible-calculation.js";
import { asPublicRecord } from "../../runs/qa/qa-public-recall.js";
import { chainIdentity, withSemanticChainDaemon } from "../../runs/recall-measurement/contract.js";
import { callMcpTool } from "../../harness/daemon/runtime/daemon-mcp-support.js";
import type { BenchDaemonHandle } from "../../harness/daemon.js";
import type { ManifestQaArgs } from "./args.js";
import {
  addCompletionCacheStats,
  estimateCompletionUsd,
  openCompletionCache,
  requireQaModelPricing,
  resolveQaModelPricing,
  type CompletionCache,
  type CompletionCacheKey,
  type QaModelPricing
} from "./cache.js";
import { runManifestQaParallelShards } from "./parallel-shards.js";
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
import { buildSummary, isValidEvaluatedVerdict, type SummaryRunMeta } from "./summary.js";

const MAX_PAID_RETRIES = 3;
const RETRY_DELAYS_MS = [800, 2000, 4000] as const;
const ANSWER_MAX_OUTPUT_TOKENS = 2800;
const JUDGE_MAX_OUTPUT_TOKENS = 1600;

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
  let plannedItems: readonly ManifestQaItem[] = [];
  let runStatus: "complete" | "aborted" = "aborted";
  let abortReason: string | undefined;
  const verdicts: Record<string, unknown>[] = [];
  const receipts: Record<string, unknown>[] = [];
  try {
    const admitted = preflightManifestQaRun(rawArgs, openSnapshots);
    plannedItems = admitted.preflighted.map((entry) => entry.item);
    const answerCfg = resolveQaChatConfig();
    const judgeCfg = resolveQaJudgeChatConfig();
    const answerPricing = rawArgs.usdCap !== undefined && rawArgs.usdCap > 0
      ? requireQaModelPricing(answerCfg.url, answerCfg.model)
      : resolveQaModelPricing(answerCfg.url, answerCfg.model);
    const judgePricing = rawArgs.usdCap !== undefined && rawArgs.usdCap > 0
      ? requireQaModelPricing(judgeCfg.url, judgeCfg.model)
      : resolveQaModelPricing(judgeCfg.url, judgeCfg.model);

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

    cache = openCompletionCache(
      admitted.boundCacheSqlite,
      rawArgs.shardBudgetSqlite !== undefined && rawArgs.usdCap !== undefined
        ? { path: rawArgs.shardBudgetSqlite, usdCap: rawArgs.usdCap }
        : undefined
    );
    outputsReady = true;
    if ((rawArgs.jobs ?? 1) >= 2 && grouped.length >= 2) {
      const merged = await runManifestQaParallelShards({
        rawArgs, boundOut, grouped, plannedItems,
        ...(admitted.boundCacheSqlite === undefined ? {} : { boundCacheSqlite: admitted.boundCacheSqlite })
      });
      verdicts.push(...merged.verdicts);
      receipts.push(...merged.receipts);
      addCompletionCacheStats(cache.stats, merged.stats);
      if (merged.failed !== undefined) throw new AlayaError("CONFLICT", merged.failed);
    } else {
      const answer = cachedChat(answerCfg, answerPricing, cache, rawArgs.usdCap, ANSWER_MAX_OUTPUT_TOKENS, true);
      const judge = cachedChat(judgeCfg, judgePricing, cache, rawArgs.usdCap, JUDGE_MAX_OUTPUT_TOKENS, false);
      for (const [groupIndex, group] of grouped.entries()) {
        const groupSessionRoot = join(
          sessionsRoot,
          `group-${String(groupIndex + 1).padStart(4, "0")}-${chainIdentity(group.config).slice(0, 16)}`
        );
        ensureContainedPhysicalDirectory(boundOut, groupSessionRoot, "group session", true);
        await withSemanticChainDaemon(group.config, groupSessionRoot, async (daemon) => {
          for (const item of group.items) {
            const verdict = await evaluateItem(
              daemon, item, group.config.interpretation_clock, answer, judge,
              (receiptRow) => receipts.push(receiptRow)
            );
            verdicts.push(verdict);
          }
        });
      }
    }
    if (verdicts.some((row) => !isValidEvaluatedVerdict(row))) {
      throw new AlayaError("CONFLICT", "manifest-qa encountered malformed or empty judge verdicts");
    }
    runStatus = "complete";
  } catch (error) {
    abortReason = error instanceof Error ? error.message : String(error);
    throw error;
  } finally {
    closeAllOpenSnapshots(openSnapshots);
    try {
      if (outputsReady && boundOut !== undefined && cache !== undefined) {
        writeOutputs(boundOut, verdicts, receipts, cache.stats, {
          status: runStatus,
          plannedItems,
          ...(abortReason === undefined ? {} : { abortReason })
        });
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

function acquireExclusiveOutLock(boundOut: string): Readonly<{ readonly lockPath: string; readonly fd: number; readonly dev: number; readonly ino: number }> {
  const lockPath = join(boundOut, ".manifest-qa.lock");
  assertNotHeldOut(lockPath);
  assertNoSymlinkOrHardLinkTarget(lockPath, ".manifest-qa.lock");
  let fd: number;
  try {
    fd = openSync(lockPath, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW, 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "EEXIST") throw new AlayaError("CONFLICT", `output directory is already claimed by another manifest-qa run: ${boundOut}`);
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
  boundOut: string | undefined, lockPath: string | undefined, lockFd: number | undefined, lockIno: { readonly dev: number; readonly ino: number } | undefined
): void {
  if (lockFd !== undefined) try { closeSync(lockFd); } catch { /* Already closed */ }
  if (boundOut === undefined || lockPath === undefined || lockIno === undefined) return;
  const st = lstatSync(lockPath, { throwIfNoEntry: false });
  if (st !== undefined && !st.isSymbolicLink() && st.isFile() && st.nlink === 1 &&
      st.dev === lockIno.dev && st.ino === lockIno.ino && isKernelPhysicalNamedPath(lockPath) && isKernelContainedPath(boundOut, lockPath)) {
    rmSync(lockPath, { force: true });
  }
}

function isRetryableAttemptError(error: unknown): boolean {
  if (error instanceof ProviderChatCompletionError) {
    if (error.kind === "aborted") return false;
    if (error.kind === "timeout" || error.kind === "network_error" || error.kind === "body_read_error") return true;
    if (error.kind === "http_error" && error.httpStatus !== null) return error.httpStatus === 408 || error.httpStatus === 429 || (error.httpStatus >= 500 && error.httpStatus <= 504);
  }
  const msg = error instanceof Error ? error.message : String(error);
  const causeMsg = error instanceof Error && error.cause !== undefined ? (error.cause instanceof Error ? error.cause.message : String(error.cause)) : "";
  return /(?:408|429|500|502|503|504|ECONNRESET|ETIMEDOUT|UND_ERR_|timed out|timeout|fetch failed|network)/iu.test(`${msg}\n${causeMsg}`);
}

function delayMs(ms: number): Promise<void> { return new Promise((resolve) => setTimeout(resolve, ms)); }

function cachedChat(
  config: ReturnType<typeof resolveQaChatConfig>, resolvedPricing: QaModelPricing | undefined, cache: CompletionCache,
  usdCap: number | undefined, maxOutputTokens: number, jsonObject: boolean
): QaChatFn {
  return async (system, user) => {
    const key: CompletionCacheKey = {
      providerUrl: config.url, model: config.model, temperature: 0, maxTokens: maxOutputTokens, mode: "json", jsonObject,
      messages: [{ role: "system", content: system }, { role: "user", content: user }]
    };
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    if (usdCap !== undefined && usdCap <= 0) throw new AlayaError("CONFLICT", `usd cap exhausted before paid call: ${cache.stats.estimated_usd} >= ${usdCap}`);
    const pricing = resolvedPricing ?? requireQaModelPricing(config.url, config.model);
    const upperInputTokens = Buffer.byteLength(JSON.stringify(key.messages), "utf8") + 256;
    const upperAttemptUsd = estimateCompletionUsd({ prompt_tokens: upperInputTokens, completion_tokens: maxOutputTokens }, pricing);
    let lastError: unknown;
    for (let attempt = 0; attempt <= MAX_PAID_RETRIES; attempt += 1) {
      if (usdCap !== undefined && cache.stats.estimated_usd + upperAttemptUsd > usdCap) {
        throw new AlayaError("CONFLICT", `usd cap cannot fund paid attempt (${config.model}): ${cache.stats.estimated_usd} + ${upperAttemptUsd} > ${usdCap}`);
      }
      cache.reserveAttemptUsd(upperAttemptUsd);
      try {
        const execution = await executeProviderChatCompletion({
          providerUrl: config.url, apiKey: config.apiKey, model: config.model,
          systemPrompt: system, userPrompt: user, temperature: 0, maxOutputTokens,
          timeoutMs: 90_000, mode: "json", jsonObject, env: process.env
        }, { maxRetries: 0, retryDelaysMs: [], retryHttpStatuses: [], retryNetworkErrors: false });
        const providerUsage = execution.result.usage;
        if (providerUsage !== undefined) {
          const billedUsage = {
            prompt_tokens: providerUsage.inputTokens,
            completion_tokens: Math.max(providerUsage.outputTokens, providerUsage.totalTokens - providerUsage.inputTokens)
          };
          const actualUsd = estimateCompletionUsd(billedUsage, pricing);
          cache.settleReservedAttempt(upperAttemptUsd, billedUsage, actualUsd);
          if (usdCap !== undefined && cache.stats.estimated_usd > usdCap) {
            throw new AlayaError("CONFLICT", `usd cap exceeded after call: ${cache.stats.estimated_usd} > ${usdCap}`);
          }
          cache.put(key, execution.result.text, billedUsage);
        } else {
          // Without validated provider usage, retain the full worst-case attempt reservation without refund.
          cache.settleUnmeteredAttempt();
          if (usdCap !== undefined && cache.stats.estimated_usd > usdCap) {
            throw new AlayaError("CONFLICT", `usd cap exceeded after unmetered call: ${cache.stats.estimated_usd} > ${usdCap}`);
          }
          cache.put(key, execution.result.text);
        }
        return execution.result.text;
      } catch (error) {
        // Keep the worst-case reservation debited on failed provider attempts so retries remain strictly bounded.
        cache.failReservedAttempt();
        lastError = error;
        if (attempt >= MAX_PAID_RETRIES || !isRetryableAttemptError(error)) throw error;
        await delayMs(RETRY_DELAYS_MS[attempt] ?? 800);
      }
    }
    throw lastError;
  };
}

async function evaluateItem(
  daemon: BenchDaemonHandle,
  item: ManifestQaItem,
  configClock: string | undefined,
  answerChat: QaChatFn,
  judgeChat: QaChatFn,
  onReceipt: (receiptRow: Record<string, unknown>) => void
) {
  const isoCandidate = item.interpretation_clock ?? configClock ?? item.question_date;
  const isoClock = IsoDatetimeStringSchema.safeParse(isoCandidate).success ? isoCandidate : undefined;
  const questionDate = item.question_date.length > 0 ? item.question_date : (isoClock ?? "");
  const workspaceId = item.workspace_id ?? daemon.workspaceId;
  const nav = await runPublicQaNavigation({
    question: item.question,
    questionDate,
    ...(isoClock === undefined ? {} : { isoClock }),
    workspaceId,
    chat: answerChat,
    runRecall: async (args) => callMcpTool(daemon.mcpClient, "soul.recall", args),
    runOpenPointer: async (args) => callMcpTool(daemon.mcpClient, "soul.open_pointer", args)
  });
  const readerCalculation = selectReaderCalculationDisclosure(nav.finalRecall);
  const receipt = asPublicRecord(nav.finalRecall);
  const taskReceipt = readReaderTaskReceipt(nav.finalRecall);
  const bounds = asPublicRecord(taskReceipt?.task_answer_bounds);
  const timings = { ...nav.stats.timings, reader_ms: 0, judge_ms: 0 };
  const timeChat = (phase: "reader_ms" | "judge_ms", chat: QaChatFn): QaChatFn => async (system, prompt) => {
    const start = performance.now();
    try { return await chat(system, prompt); }
    finally { timings[phase] += performance.now() - start; }
  };
  const scopeKind = nav.taskEvidence.contract.declared_scope?.scope_kind ?? "open_corpus";
  const objective = nav.taskEvidence.contract.objective;
  const receiptRow: Record<string, unknown> = {
    question_id: item.question_id,
    cohort: item.cohort,
    task_delivery_receipt: taskReceipt !== undefined,
    scope_kind: scopeKind,
    objective_kind: objective.kind,
    ...(objective.kind === "at_least_k" ? { threshold_k: objective.threshold_k } : {}),
    semantic_status: taskReceipt?.semantic_status,
    scope_status: taskReceipt?.scope_status,
    execution_stop_reason: taskReceipt?.execution_stop_reason,
    within_wire_budget: taskReceipt?.within_wire_budget,
    ...(bounds === undefined ? {} : { task_answer_bounds: bounds }),
    recoverable_observation_ids: taskReceipt?.recoverable_observation_ids,
    recoverable_edge_ids: taskReceipt?.recoverable_edge_ids,
    dropped_or_stale_observation_ids: taskReceipt?.dropped_or_stale_observation_ids,
    selected_roots: taskReceipt?.selected_roots,
    anytime_bounds: taskReceipt?.anytime_bounds,
    stage_timings_ms: taskReceipt?.stage_timings_ms ?? receipt?.stage_timings_ms,
    resource_vector: taskReceipt?.resource_vector ?? receipt?.resource_vector,
    candidate_count: taskReceipt?.candidate_count ?? receipt?.candidate_count,
    timings,
    round2_skipped: nav.stats.round2Skipped,
    packed_dropped_count: nav.stats.packedDroppedCount,
    packed_dropped_root_ids: nav.stats.packedDroppedRootIds,
    reader_calculation_disclosed: false,
    acquisitionStats: nav.stats,
    delivered_count: nav.distilledPassages.length,
    exposed_pinned_count: 0,
    exposed_unpinned_count: 0,
    scored: false
  };
  onReceipt(receiptRow);
  const mergedMemberIndex = mergeMemberIndex(
    [nav.finalRecall, nav.initialRecall, ...nav.bridgeResponses, ...(nav.priorEvidenceRecalls ?? [])],
    item.question,
    nav.distilledPassages.map((c) => c.content)
  );
  const extras = {
    ...(mergedMemberIndex.length === 0 ? {} : { memberIndex: mergedMemberIndex }),
    ...(readerCalculation === undefined ? {} : { calculation: readerCalculation }),
    ...(nav.taskEvidence.contract.target_subject === undefined ? {} : { targetSubject: nav.taskEvidence.contract.target_subject }),
    subjectMismatchOnly: hasSubjectMismatchOnly(taskReceipt),
    verifiedExcerpts: nav.verifiedExcerpts
  };
  const verdict = await scoreQaQuestion({
    questionId: item.question_id, questionType: item.question_type, isAbstention: item.is_abstention,
    question: item.question, questionDate, goldAnswer: item.gold_answer, delivered: nav.distilledPassages, ...extras,
    onReaderAnswered: ({ calculationDisclosed }) => {
      receiptRow.reader_calculation_disclosed = calculationDisclosed;
    }
  }, timeChat("reader_ms", answerChat), timeChat("judge_ms", judgeChat));
  receiptRow.reader_calculation_disclosed = verdict.calculationDisclosed ?? receiptRow.reader_calculation_disclosed;
  const verdictRow = { ...verdict, cohort: item.cohort, category: item.category };
  const exposed = verdict.contextExposure.filter((entry) => entry.includedContentChars > 0);
  const exposedPinnedCount = exposed.filter((entry) => nav.pinnedObjectIds.has(entry.objectId)).length;
  receiptRow.exposed_pinned_count = exposedPinnedCount;
  receiptRow.exposed_unpinned_count = exposed.length - exposedPinnedCount;
  receiptRow.scored = isValidEvaluatedVerdict(verdictRow);
  return verdictRow;
}

const SUB_RUN_RE = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]+|[^\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]+/gu;
const CJK_SCRIPT_RE = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]/u;
const HAN_CHAR_RE = /\p{scx=Han}/u;

export function mergeMemberIndex(
  recalls: readonly unknown[], question: string, candidateTexts: readonly string[]
): readonly QaMemberIndexLine[] {
  const seen = new Set<string>();
  const entries: QaMemberIndexLine[] = [];
  for (const recall of recalls) {
    for (const entry of publicRecallReaderExtras(recall).memberIndex ?? []) {
      const key = entry.deliveryId !== undefined && entry.label !== undefined
        ? JSON.stringify(["slot", entry.deliveryId, entry.label])
        : JSON.stringify(["details", entry.deliveryId ?? null, entry.label ?? null, entry.date ?? null, entry.line]);
      if (!seen.has(key)) { seen.add(key); entries.push(entry); }
    }
  }
  if (entries.length <= 24) return entries;
  const toks = (s: string): ReadonlySet<string> => {
    const out = new Set<string>();
    for (const tok of ftsSurfaceTokens(s.normalize("NFKC").toLowerCase())) {
      for (const sub of tok.text.match(SUB_RUN_RE) ?? []) {
        if (CJK_SCRIPT_RE.test(sub)) {
          const chars = [...sub];
          if (chars.length === 1) out.add(chars[0]!);
          else {
            for (let i = 0; i < chars.length - 1; i += 1) out.add(`${chars[i]!}${chars[i + 1]!}`);
            for (const ch of chars) if (HAN_CHAR_RE.test(ch)) out.add(ch);
          }
        } else if ([...sub].length >= 2) out.add(sub);
      }
    }
    return out;
  };
  const qToks = toks(question);
  const cToks = toks(candidateTexts.join(" "));
  return entries.map((entry, idx) => {
    const lToks = toks(entry.line);
    let score = 0;
    for (const t of lToks) if (qToks.has(t)) score += 3; else if (cToks.has(t)) score += 1;
    return { entry, idx, score };
  }).sort((a, b) => b.score - a.score || a.idx - b.idx).slice(0, 24).map((x) => x.entry);
}

function writeOutputs(
  out: string,
  verdicts: readonly Record<string, unknown>[],
  receipts: readonly Record<string, unknown>[],
  stats: CompletionCache["stats"],
  meta: SummaryRunMeta
): void {
  const entries: readonly (readonly [string, string])[] = [
    ["verdicts.jsonl", verdicts.map((row) => JSON.stringify(row)).join("\n") + (verdicts.length > 0 ? "\n" : "")],
    ["receipts.jsonl", receipts.map((row) => JSON.stringify(row)).join("\n") + (receipts.length > 0 ? "\n" : "")],
    ["summary.json", `${JSON.stringify(buildSummary(verdicts, receipts, stats, meta), null, 2)}\n`]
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
