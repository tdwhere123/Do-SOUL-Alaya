import { closeSync, constants as fsConstants, fstatSync, fsyncSync, lstatSync, openSync, rmSync, writeSync } from "node:fs";
import { join } from "node:path";
import { reduceTaskEvidence } from "@do-soul/alaya-core";
import { AlayaError, IsoDatetimeStringSchema, ftsSurfaceTokens } from "@do-soul/alaya-protocol";
import { executeProviderChatCompletion, ProviderChatCompletionError } from "@do-soul/alaya-engine-gateway";
import type { QaChatFn } from "../../runs/qa/qa-chat.js";
import { resolveQaChatConfig, resolveQaJudgeChatConfig } from "../../runs/qa/qa-chat.js";
import { scoreQaQuestion } from "../../runs/qa/qa-harness.js";
import { publicRecallReaderExtras, type QaMemberIndexLine } from "../../runs/qa/qa-answer-context.js";
import { convergeQaCandidates } from "../../runs/qa/qa-chunked-reader.js";
import { asPublicRecord } from "../../runs/qa/qa-public-recall.js";
import { packDeliveredPassagesForReader } from "../../runs/qa/qa-session-passage-pack.js";
import { runFocusedTaskEvidenceExtraction } from "../../runs/qa/qa-focused-chunk-extraction.js";
import { runGroundedTaskEvidenceRecall } from "../../runs/qa/qa-task-evidence-grounding.js";
import { chainIdentity, withSemanticChainDaemon } from "../../runs/recall-measurement/contract.js";
import { callMcpTool } from "../../harness/daemon/runtime/daemon-mcp-support.js";
import type { BenchDaemonHandle } from "../../harness/daemon.js";
import type { ManifestQaArgs } from "./args.js";
import {
  estimateCompletionUsd,
  openCompletionCache,
  requireQaModelPricing,
  resolveQaModelPricing,
  type CompletionCache,
  type CompletionCacheKey,
  type QaModelPricing
} from "./cache.js";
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
const GROUNDING_MAX_OUTPUT_TOKENS = 4096;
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

    cache = openCompletionCache(admitted.boundCacheSqlite);
    outputsReady = true;
    const answer = cachedChat(answerCfg, answerPricing, cache, rawArgs.usdCap, ANSWER_MAX_OUTPUT_TOKENS, true);
    const judge = cachedChat(judgeCfg, judgePricing, cache, rawArgs.usdCap, JUDGE_MAX_OUTPUT_TOKENS, false);
    const grounding = cachedChat(answerCfg, answerPricing, cache, rawArgs.usdCap, GROUNDING_MAX_OUTPUT_TOKENS, true);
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
    runBridgeRecall: async ({ query, questionTimeIntervals }) => callMcpTool(daemon.mcpClient, "soul.recall", {
      ...recallArgs(query, isoClock, "full", 16),
      ...(questionTimeIntervals !== undefined && questionTimeIntervals.length > 0
        ? { query_coordinates: { question_time: { intervals: questionTimeIntervals } } }
        : {})
    }),
    runOpenPointer: async (args) => callMcpTool(daemon.mcpClient, "soul.open_pointer", {
      ...args,
      response_view: "full"
    }),
    runFollowupRecall: async (taskEvidence, extras) => callMcpTool(daemon.mcpClient, "soul.recall", {
      ...recallArgs(item.question, isoClock, "full", 16),
      ...(extras?.questionTimeIntervals !== undefined && extras.questionTimeIntervals.length > 0
        ? { query_coordinates: { question_time: { intervals: extras.questionTimeIntervals } } }
        : {}),
      task_evidence: taskEvidence
    })
  });
  const workspaceId = item.workspace_id ?? daemon.workspaceId;
  const admittedRootIds = new Set(grounded.admittedObservations.map((obs) => obs.root_id));
  const packed = packDeliveredPassagesForReader({
    finalRecall: grounded.finalRecall,
    initialRecall: grounded.roundBreakdown.initialRecall,
    pointerResponses: grounded.roundBreakdown.pointerResponses,
    bridgeResponses: grounded.roundBreakdown.bridgeResponses,
    admittedRootIds,
    workspaceId,
    passageCharBudget: 46_000
  });
  const questionDate = item.question_date.length > 0 ? item.question_date : (isoClock ?? "");
  const converged = await convergeQaCandidates({ delivered: packed.passages, question: item.question, questionDate, chat: answerChat });
  const focused = await runFocusedTaskEvidenceExtraction({
    question: item.question,
    questionDate: isoClock ?? item.question_date,
    responses: [grounded.finalRecall, ...grounded.accumulatedRecalls],
    convergedRootIds: new Set(converged.candidates.map((c) => c.objectId)),
    workspaceId,
    chat: groundingChat
  });
  const baseExtras = publicRecallReaderExtras(grounded.finalRecall);
  const mergedMemberIndex = mergeMemberIndex(
    [grounded.finalRecall, grounded.roundBreakdown.initialRecall, ...grounded.roundBreakdown.bridgeResponses],
    item.question,
    converged.candidates.map((c) => c.content)
  );
  const calculation = mergeCumulativeCalculation(baseExtras.calculation, grounded, focused, packed.deliveredIntervals);
  const confirmedCount = (asPublicRecord(calculation?.evidence_synthesis)?.confirmed_component_count as number | undefined) ?? 0;
  const readerCalculation = calculation?.scope_status === "exhausted_under_contract"
    ? calculation
    : calculation?.evidence_synthesis !== undefined
      ? {
          scope_status: calculation.scope_status ?? "open",
          semantic_status: calculation.semantic_status ?? "partial_with_bounds",
          conditional_on_extraction: true,
          ...(calculation.observed_count_bounds !== undefined && confirmedCount > 0
            ? { observed_count_bounds: calculation.observed_count_bounds }
            : {}),
          evidence_synthesis: calculation.evidence_synthesis
        }
      : undefined;
  const extras = {
    ...(mergedMemberIndex.length === 0 ? {} : { memberIndex: mergedMemberIndex }),
    ...(readerCalculation === undefined ? {} : { calculation: readerCalculation }),
    ...(converged.pinnedExcerpts.length === 0 ? {} : { pinnedExcerpts: converged.pinnedExcerpts }),
    alreadyConverged: true
  };
  const verdict = await scoreQaQuestion({
    questionId: item.question_id, questionType: item.question_type, isAbstention: item.is_abstention,
    question: item.question, questionDate, goldAnswer: item.gold_answer, delivered: converged.candidates, ...extras
  }, answerChat, judgeChat);
  const receipt = asPublicRecord(grounded.finalRecall);
  const taskReceipt = asPublicRecord(receipt?.task_delivery_receipt);
  const scopeKind = grounded.taskEvidence?.contract.declared_scope.scope_kind;
  const objective = grounded.taskEvidence?.contract.objective;
  const bounds = asPublicRecord(taskReceipt?.task_answer_bounds);
  const focusedSynthesis = asPublicRecord(calculation?.evidence_synthesis);
  return {
    verdict: { ...verdict, cohort: item.cohort, category: item.category },
    receipt: {
      question_id: item.question_id, cohort: item.cohort, task_delivery_receipt: taskReceipt !== undefined,
      ...(scopeKind === undefined ? {} : { scope_kind: scopeKind }),
      ...(objective === undefined ? {} : { objective_kind: objective.kind, ...(objective.kind === "at_least_k" ? { threshold_k: objective.threshold_k } : {}) }),
      semantic_status: taskReceipt?.semantic_status, scope_status: taskReceipt?.scope_status,
      execution_stop_reason: taskReceipt?.execution_stop_reason, within_wire_budget: taskReceipt?.within_wire_budget,
      ...(bounds === undefined ? {} : { task_answer_bounds: bounds }),
      groundingStats: grounded.groundingStats,
      focusedExtraction: {
        parseStatus: focused.parseStatus, issuedSpans: focused.issuedSpans, admittedMentions: focused.admission.observations.length,
        ...(focusedSynthesis?.confirmed_component_count === undefined ? {} : { confirmedComponentCount: focusedSynthesis.confirmed_component_count }),
        ...(focusedSynthesis?.numeric_component_sum === undefined ? {} : { numericComponentSum: focusedSynthesis.numeric_component_sum }),
        ...(focusedSynthesis?.abstention_guard === undefined ? {} : { abstentionGuard: focusedSynthesis.abstention_guard })
      },
      delivered_count: converged.candidates.length
    }
  };
}

function mergeMemberIndex(
  recalls: readonly unknown[], question: string, candidateTexts: readonly string[]
): readonly QaMemberIndexLine[] {
  const seen = new Set<string>();
  const entries: QaMemberIndexLine[] = [];
  for (const recall of recalls) {
    for (const entry of publicRecallReaderExtras(recall).memberIndex ?? []) {
      if (!seen.has(entry.line)) { seen.add(entry.line); entries.push(entry); }
    }
  }
  if (entries.length <= 24) return entries;
  const toks = (s: string) => new Set(ftsSurfaceTokens(s.normalize("NFKC").toLowerCase()).map((t) => t.text).filter((t) => t.length >= 2));
  const qToks = toks(question), cToks = toks(candidateTexts.join(" "));
  return entries.map((entry, idx) => {
    const lToks = toks(entry.line);
    let score = 0;
    for (const t of lToks) if (qToks.has(t)) score += 3; else if (cToks.has(t)) score += 1;
    return { entry, idx, score };
  }).sort((a, b) => b.score - a.score || a.idx - b.idx).slice(0, 24).map((x) => x.entry);
}

function mergeCumulativeCalculation(
  base: ReturnType<typeof publicRecallReaderExtras>["calculation"],
  grounded: Awaited<ReturnType<typeof runGroundedTaskEvidenceRecall>>,
  focused: Awaited<ReturnType<typeof runFocusedTaskEvidenceExtraction>>,
  deliveredIntervals: ReturnType<typeof packDeliveredPassagesForReader>["deliveredIntervals"]
) {
  const useFocused = focused.parseStatus === "ok" && focused.admission.contract !== undefined &&
    (focused.admission.observations.length > 0 || grounded.admittedObservations.length === 0);
  if (!useFocused && (grounded.taskEvidence === undefined || grounded.admittedObservations.length === 0)) return base;
  const cumulative = useFocused
    ? reduceTaskEvidence({
        contract: focused.admission.contract!,
        observations: focused.admission.observations,
        equality_edges: focused.admission.equality_edges,
        difference_edges: focused.admission.difference_edges,
        guard_constraints: [],
        delivered_intervals: deliveredIntervals,
        exposures: focused.exposures
      })
    : reduceTaskEvidence({
        contract: grounded.taskEvidence!.contract,
        observations: grounded.admittedObservations,
        equality_edges: grounded.taskEvidence!.equality_edges ?? [],
        difference_edges: grounded.taskEvidence!.difference_edges ?? [],
        guard_constraints: [],
        delivered_intervals: deliveredIntervals,
        exposures: grounded.admittedExposures
      });
  return {
    ...(base ?? {
      scope_status: cumulative.scope_status,
      semantic_status: cumulative.semantic_status,
      conditional_on_extraction: true,
      has_informative_bound: cumulative.has_informative_bound
    }),
    observed_count_bounds: cumulative.observed_count_bounds,
    task_answer_bounds: cumulative.task_answer_bounds,
    evidence_synthesis: cumulative.evidence_synthesis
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
