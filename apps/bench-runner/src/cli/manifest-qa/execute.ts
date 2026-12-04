import { closeSync, constants as fsConstants, fstatSync, fsyncSync, lstatSync, openSync, rmSync, writeSync } from "node:fs";
import { join } from "node:path";
import { AlayaError, IsoDatetimeStringSchema } from "@do-soul/alaya-protocol";
import type { QaChatFn } from "../../runs/qa/qa-chat.js";
import { resolveQaChatConfig, resolveQaJudgeChatConfig } from "../../runs/qa/qa-chat.js";
import { QA_READER_MAX_TOKENS, scoreQaQuestion, type QaQuestionInput } from "../../runs/qa/qa-harness.js";
import { runPublicQaNavigation } from "../../runs/qa/qa-public-navigator.js";
import { navigationDelta } from "../../runs/qa/qa-navigation-observer.js";
import { asPublicRecord, novelQaPassages } from "../../runs/qa/qa-public-recall.js";
import { verifyAuthorizedSourceReplay } from "../../runs/qa/qa-authoritative-replay.js";
import { optionalQaStep, QaExitReserveProtected, QaHostTaskState } from "../../runs/qa/qa-host-task-state.js";
import { prepareQaTaskReaderContext } from "../../runs/qa/qa-task-evidence-render.js";
import { qaTaskEvidenceOutcome, runQaTaskEvidence } from "../../runs/qa/qa-task-evidence.js";
import { chainIdentity, withSemanticChainDaemon } from "../../runs/recall-measurement/contract.js";
import { callMcpTool } from "../../harness/daemon/runtime/daemon-mcp-support.js";
import type { BenchDaemonHandle } from "../../harness/daemon.js";
import type { ManifestQaArgs } from "./args.js";
import {
  addCompletionCacheStats,
  openCompletionCache,
  requireQaModelPricing,
  resolveQaModelPricing,
  type CompletionCache
} from "./cache.js";
import { cachedChat, estimateQaExitUsd, JUDGE_MAX_OUTPUT_TOKENS } from "./provider-chat.js";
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

const SELECTOR_MODEL = "gpt-4o-mini";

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
    const selectorCfg = { ...answerCfg, model: SELECTOR_MODEL };
    const answerPricing = rawArgs.usdCap !== undefined && rawArgs.usdCap > 0
      ? requireQaModelPricing(answerCfg.url, answerCfg.model)
      : resolveQaModelPricing(answerCfg.url, answerCfg.model);
    const judgePricing = rawArgs.usdCap !== undefined && rawArgs.usdCap > 0
      ? requireQaModelPricing(judgeCfg.url, judgeCfg.model)
      : resolveQaModelPricing(judgeCfg.url, judgeCfg.model);
    const selectorPricing = rawArgs.usdCap !== undefined && rawArgs.usdCap > 0
      ? requireQaModelPricing(selectorCfg.url, selectorCfg.model)
      : resolveQaModelPricing(selectorCfg.url, selectorCfg.model);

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
      const answer = cachedChat(answerCfg, answerPricing, cache, rawArgs.usdCap, QA_READER_MAX_TOKENS, true);
      const selector = cachedChat(selectorCfg, selectorPricing, cache, rawArgs.usdCap, QA_READER_MAX_TOKENS, true);
      const judge = cachedChat(judgeCfg, judgePricing, cache, rawArgs.usdCap, JUDGE_MAX_OUTPUT_TOKENS, false);
      for (const [groupIndex, group] of grouped.entries()) {
        const groupSessionRoot = join(
          sessionsRoot,
          `group-${String(groupIndex + 1).padStart(4, "0")}-${chainIdentity(group.config).slice(0, 16)}`
        );
        ensureContainedPhysicalDirectory(boundOut, groupSessionRoot, "group session", true);
        await withSemanticChainDaemon(group.config, groupSessionRoot, async (daemon) => {
          for (const item of group.items) {
            const { usdCap } = rawArgs;
            const ledger = cache!;
            const host = new QaHostTaskState(usdCap === undefined ? undefined : {
              remainingRunUsdCap: () => usdCap - ledger.stats.estimated_usd,
              estimateReaderExitReserveUsd: () => usdCap === 0 ? 0 : estimateQaExitUsd({
                ...questionClock(item, group.config.interpretation_clock),
                question: item.question, questionType: item.question_type, isAbstention: item.is_abstention,
                goldAnswer: item.gold_answer
              }, answerPricing!, judgePricing!),
              tryHoldExit: (hold, headroom) => ledger.tryHoldExitUsd?.(hold, headroom) ?? "exit_and_action_available",
              releaseExit: (hold) => ledger.releaseExitUsd?.(hold)
            });
            try {
              verdicts.push(await evaluateItem(
                daemon, item, group.config.interpretation_clock, host, selector, answer, judge,
                rawArgs, (receiptRow) => receipts.push(receiptRow)
              ));
            } finally {
              host.releaseExit();
            }
          }
        }, { sourceSemanticObservations: true });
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

function questionClock(item: ManifestQaItem, configClock: string | undefined) {
  const isoCandidate = item.interpretation_clock ?? configClock ?? item.question_date;
  const isoClock = IsoDatetimeStringSchema.safeParse(isoCandidate).success ? isoCandidate : undefined;
  const questionDate = item.question_date.length > 0 ? item.question_date : (isoClock ?? "");
  return { questionDate, isoClock };
}

async function evaluateItem(
  daemon: BenchDaemonHandle,
  item: ManifestQaItem,
  configClock: string | undefined,
  host: QaHostTaskState,
  selector: ReturnType<typeof cachedChat>,
  answer: ReturnType<typeof cachedChat>,
  judge: ReturnType<typeof cachedChat>,
  rawArgs: Pick<ManifestQaArgs, "taskObservationSteps" | "qaNavigator">,
  onReceipt: (receiptRow: Record<string, unknown>) => void
) {
  const { questionDate, isoClock } = questionClock(item, configClock);
  const taskObservationSteps = rawArgs.taskObservationSteps ?? 0;
  const qaNavigator = rawArgs.qaNavigator ?? "legacy";
  const runRecall = observedRecall(daemon);
  const runOpenPointer = (args: Record<string, unknown>, observe?: (vector: Record<string, unknown>) => void) =>
    callMcpTool(daemon.mcpClient, "soul.open_pointer", args, undefined, (meta) => {
      const vector = asPublicRecord(meta?.alaya_pointer_resources);
      if (vector !== undefined) observe?.(vector);
    });
  const receiptRow: Record<string, unknown> = {
    question_id: item.question_id, cohort: item.cohort, task_delivery_receipt: false,
    resource_vector: host.mcp.resourceVector, host_task_state: { mcp: host.mcp, provider: host.provider },
    task_observation_steps_requested: taskObservationSteps, qa_navigator_mode: qaNavigator,
    task_passages_returned: 0, task_novel_passages_returned: 0, task_novel_passages_reader_visible: 0, task_open_actions_taken: 0,
    exposed_pinned_count: 0, exposed_unpinned_count: 0, replay_verified: null, render_pin_consistency: null, scored: false
  };
  onReceipt(receiptRow);
  const nav = await runPublicQaNavigation({
    question: item.question,
    questionDate,
    navigatorMode: qaNavigator,
    ...(isoClock === undefined ? {} : { isoClock }),
    selectorChat: selector(host, "selector"),
    curatorChat: selector(host, "curator"),
    finalCuratorChat: selector(host, "final_curator"),
    budgetGuard: optionalQaStep,
    trackMcp: host.call,
    runRecall,
    runOpenPointer
  });
  const primary = asPublicRecord(nav.primaryRecall);
  const acquisitionStats = { ...nav.stats, stepDeltas: [...nav.stats.stepDeltas] };
  const timings = { ...nav.stats.timings, task_evidence_ms: 0, reader_ms: 0, judge_ms: 0, replay_ms: 0 };
  const timeChat = (phase: "reader_ms" | "judge_ms", chat: QaChatFn): QaChatFn => async (system, prompt, options) => {
    const start = performance.now();
    try { return await chat(system, prompt, options); }
    finally { timings[phase] += performance.now() - start; }
  };
  Object.assign(receiptRow, {
    execution_stop_reason: nav.stats.executionStopReason,
    navigation_stop_reason: nav.stats.executionStopReason,
    observation_steps_used: nav.stats.observationStepsUsed,
    stage_timings_ms: primary?.stage_timings_ms,
    primary_resource_vector: primary?.resource_vector ?? host.primaryResourceVector,
    resource_vector: host.mcp.callsWithResourceVector > 0 ? host.mcp.resourceVector : primary?.resource_vector,
    candidate_count: primary?.candidate_count,
    timings,
    acquisitionStats,
    delivered_count: nav.delivered.length
  });
  const taskStart = performance.now();
  let readerContext: Pick<QaQuestionInput, "delivered" | "verifiedReductionBlock" | "bundleDelivery"> = nav;
  const taskRecall = host.call("task_evidence", runRecall);
  let novelTaskPassagePins: readonly (readonly string[])[] = [];
  let taskOutcome;
  try {
    const { outcome, attached } = nav.stats.executionStopReason === "budget_exhausted"
      ? { outcome: qaTaskEvidenceOutcome("budget_exhausted"), attached: undefined }
      : await runQaTaskEvidence({
        question: item.question, questionDate, isoClock, chat: selector(host, "task_contract"),
        proposalChat: selector(host, "task_proposal"), budgetGuard: optionalQaStep, delivered: nav.delivered,
        maxObservationSteps: taskObservationSteps,
        runRecall: async (args) => {
          if (!host.canAffordOptionalStep(0).allowed) throw new QaExitReserveProtected();
          return taskRecall(args);
        }
      });
    taskOutcome = outcome;
    receiptRow.task_evidence_outcome = outcome;
    if (outcome.status === "budget_exhausted") receiptRow.execution_stop_reason = "budget_exhausted";
    if (outcome.attempted || outcome.rejected_before_transport > 0) {
      acquisitionStats.stepDeltas.push({
        ...navigationDelta(nav.stats.observationStepsUsed + 1, "task_evidence", nav.delivered,
          attached?.passages ?? [], nav.stats.candidateObligations),
        proposalsSubmitted: outcome.proposals_submitted,
        admittedCount: outcome.accepted_observations,
        rejectedCount: outcome.accepted_observations === null && outcome.attempted ? null
          : outcome.rejected_before_transport + outcome.proposals_submitted - (outcome.accepted_observations ?? 0)
      });
    }
    if (attached !== undefined) {
      const { receipt, contract, passages } = attached;
      const slicePins = ({ fragments }: typeof passages[number]) => fragments?.flatMap(({ slicePin }) => slicePin === undefined ? [] : [slicePin]) ?? [];
      const navigationPins = new Set(nav.delivered.filter(({ pinned }) => pinned === true).flatMap(slicePins));
      const novelPassages = novelQaPassages(nav.delivered, passages.filter(({ pinned }) => pinned === true));
      novelTaskPassagePins = novelPassages.map((passage) => slicePins(passage).filter((pin) => !navigationPins.has(pin)));
      Object.assign(receiptRow, {
        task_delivery_receipt: true,
        task_passages_returned: passages.length,
        task_novel_passages_returned: novelPassages.length,
        task_open_actions_taken: receipt.resource_vector.open_actions_taken ?? 0,
        task_receipt: receipt,
        execution_stop_reason: receipt.execution_stop_reason,
        semantic_status: receipt.semantic_status,
        execution_status: receipt.execution_status,
        within_wire_budget: receipt.within_wire_budget,
        scope_status: receipt.scope_status,
        task_answer_bounds: receipt.task_answer_bounds,
        observed_count_bounds: receipt.observed_count_bounds,
        scope_kind: contract.declared_scope.scope_kind,
        objective_kind: contract.objective.kind,
        threshold_k: contract.objective.kind === "at_least_k" ? contract.objective.threshold_k : undefined,
        task_receipt_digest: receipt.receipt_digest
      });
      const prepared = prepareQaTaskReaderContext(contract, receipt, passages, nav.delivered);
      readerContext = prepared;
      outcome.withheld_reason = prepared.withheldReason;
      if (prepared.withheldDependencyVerification !== undefined) {
        receiptRow.withheldDependencyVerification = prepared.withheldDependencyVerification;
      }
    }
  } catch (error) {
    receiptRow.task_evidence_outcome ??= qaTaskEvidenceOutcome("chat_error", {
      error: error instanceof Error ? error.message : String(error)
    });
    throw error;
  } finally {
    timings.task_evidence_ms = performance.now() - taskStart;
    receiptRow.task_evidence_work = host.taskEvidenceWork;
  }
  receiptRow.delivered_count = readerContext.delivered.length;
  let deliveredTexts: readonly string[] = [];
  const verdict = await scoreQaQuestion({
    questionId: item.question_id, questionType: item.question_type, isAbstention: item.is_abstention,
    question: item.question, questionDate, goldAnswer: item.gold_answer,
    ...readerContext,
    onReaderAnswered: (exposures, replayVerified, delivery) => {
      const visiblePins = new Set(exposures.filter(({ includedContentChars }) => includedContentChars > 0).flatMap(({ slicePins }) => slicePins));
      receiptRow.task_novel_passages_reader_visible = novelTaskPassagePins.filter((pins) => pins.some((pin) => visiblePins.has(pin))).length;
      taskOutcome.reader_synthesis_consumed = delivery.reductionConsumed;
      acquisitionStats.dependencyVerification = delivery.dependencyVerification;
      acquisitionStats.usedPartialFallback = delivery.usedPartialFallback;
      receiptRow.dependencyVerification = delivery.dependencyVerification;
      receiptRow.usedPartialFallback = delivery.usedPartialFallback;
      receiptRow.exposed_pinned_count = exposures.filter((entry) => entry.includedContentChars > 0 && entry.pinned).length;
      receiptRow.exposed_unpinned_count = exposures.filter((entry) => entry.includedContentChars > 0 && !entry.pinned).length;
      receiptRow.replay_verified = replayVerified;
      receiptRow.render_pin_consistency = replayVerified;
      receiptRow.contextExposure = exposures;
      deliveredTexts = delivery.deliveredTexts;
    }
  }, timeChat("reader_ms", answer(host, "reader")), timeChat("judge_ms", judge(host, "judge")));
  const replayStart = performance.now();
  const contextExposure = [...verdict.contextExposure];
  receiptRow.authorized_source_replay = await verifyAuthorizedSourceReplay({
    exposures: verdict.contextExposure, deliveredTexts, runOpenPointer: host.call("authorized_source_replay", runOpenPointer),
    onVerifiedSourceTarget: (index, sourceTarget) => {
      contextExposure[index] = {
        ...contextExposure[index]!, sourceTarget, rootId: sourceTarget.root_id,
        sourceVersion: sourceTarget.source_version, contentDigest: sourceTarget.content_digest
      };
    }
  });
  timings.replay_ms = performance.now() - replayStart;
  receiptRow.contextExposure = contextExposure;
  if (host.mcp.callsWithResourceVector > 0) receiptRow.resource_vector = host.mcp.resourceVector;
  const verdictRow = { ...verdict, contextExposure, cohort: item.cohort, category: item.category };
  receiptRow.scored = isValidEvaluatedVerdict(verdictRow);
  return verdictRow;
}

function observedRecall(daemon: BenchDaemonHandle) {
  return async (args: Record<string, unknown>, observe?: (vector: Record<string, unknown>) => void) => {
    const run = () => callMcpTool(daemon.mcpClient, "soul.recall", args);
    if (daemon.observeSourceSemantics === undefined) return run();
    const measured = await daemon.observeSourceSemantics({
      max_events: 2048, max_bytes: 524288, capture_execution_resources: true
    }, run);
    for (const frame of measured.observations) {
      const resources = frame.events.find(({ kind }) => kind === "field_execution_resources");
      const vector = asPublicRecord(resources?.data);
      if (vector !== undefined) observe?.(vector);
    }
    if (measured.outcome.status === "failure") throw measured.outcome.error;
    return measured.outcome.value;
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
