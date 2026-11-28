import { existsSync, lstatSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AlayaError, IsoDatetimeStringSchema } from "@do-soul/alaya-protocol";
import { executeProviderChatCompletion } from "@do-soul/alaya-engine-gateway";
import type { QaChatFn } from "../../runs/qa/qa-chat.js";
import { resolveQaChatConfig, resolveQaJudgeChatConfig } from "../../runs/qa/qa-chat.js";
import { scoreQaQuestion, type QaDeliveredCandidate } from "../../runs/qa/qa-harness.js";
import { normalizePublicQaPassages, publicRecallReaderExtras } from "../../runs/qa/qa-answer-context.js";
import { asPublicRecord, collectPublicRecallRows, publicRecallContentText } from "../../runs/qa/qa-public-recall.js";
import { runGroundedTaskEvidenceRecall } from "../../runs/qa/qa-task-evidence-grounding.js";
import {
  SemanticChainConfigSchema,
  chainIdentity,
  readChainArtifact,
  withSemanticChainDaemon
} from "../../runs/recall-measurement/contract.js";
import { semanticChainCacheInputPaths } from "../../runs/recall-measurement/inputs.js";
import { readCurrentExtractionAuthorityRevision } from "../../runs/extraction/authority/inspection.js";
import { copyRegularFileNoFollow, hashRegularFileNoFollow } from "../../runs/snapshot/bound-file.js";
import { canonicalPathsOverlap, isContainedPath, isPhysicalNamedPath } from "../../runs/fs/opened-contained-path.js";
import { callMcpTool } from "../../harness/daemon/runtime/daemon-mcp-support.js";
import type { BenchDaemonHandle } from "../../harness/daemon.js";
import type { ManifestQaArgs } from "./args.js";
import { openCompletionCache, type CompletionCache, type CompletionCacheKey } from "./cache.js";
import { assertNotHeldOut, resolveKernelPath } from "./held-out.js";
import {
  admitExistingRegularInputFile,
  loadManifestItems,
  readAdmittedRegularUtf8File,
  type AdmittedRegularFile,
  type ManifestQaItem
} from "./items.js";

const OUTPUT_ARTIFACT_NAMES = ["verdicts.jsonl", "receipts.jsonl", "summary.json", "_scratch_snapshots", "_sessions"] as const;

type PreflightedManifestItem = Readonly<{
  readonly item: ManifestQaItem;
  readonly rawConfig: Record<string, unknown>;
  readonly snapshot: AdmittedRegularFile & Readonly<{ readonly sha256: string }>;
  readonly preparation?: AdmittedRegularFile & Readonly<{ readonly sha256: string }>;
}>;

export async function runManifestQa(args: ManifestQaArgs): Promise<number> {
  preflightManifestQaPaths(args);
  const items = loadManifestItems(args);
  const preflighted = items.map((item) => preflightAndAdmitItemConfig(args, item));
  ensureContainedPhysicalDirectory(args.out, args.out, "out", false);
  const scratch = join(args.out, "_scratch_snapshots");
  const sessionsRoot = join(args.out, "_sessions");
  ensureContainedPhysicalDirectory(args.out, scratch, "_scratch_snapshots", true);
  ensureContainedPhysicalDirectory(args.out, sessionsRoot, "_sessions", true);
  const cache = openCompletionCache(args.cacheSqlite);
  const answer = cachedChat(resolveQaChatConfig(), cache, args.usdCap, false);
  const judge = cachedChat(resolveQaJudgeChatConfig(), cache, args.usdCap, false);
  const grounding = cachedChat(resolveQaChatConfig(), cache, args.usdCap, true);
  const verdicts: Record<string, unknown>[] = [];
  const receipts: Record<string, unknown>[] = [];
  try {
    for (const [groupIndex, group] of groupItems(preflighted, args.out, scratch).entries()) {
      const groupSessionRoot = join(
        sessionsRoot,
        `group-${String(groupIndex + 1).padStart(4, "0")}-${chainIdentity(group.config).slice(0, 16)}`
      );
      ensureContainedPhysicalDirectory(args.out, groupSessionRoot, "group session", true);
      await withSemanticChainDaemon(group.config, groupSessionRoot, async (daemon) => {
        for (const item of group.items) {
          const row = await evaluateItem(
            daemon, item, group.config.interpretation_clock, grounding, answer, judge, args.maxObservationSteps
          );
          verdicts.push(row.verdict);
          receipts.push(row.receipt);
        }
      });
    }
  } finally {
    writeOutputs(args.out, verdicts, receipts, cache.stats);
    cache.close();
    const scratchEntry = lstatSync(scratch, { throwIfNoEntry: false });
    if (scratchEntry !== undefined && !scratchEntry.isSymbolicLink() && isPhysicalNamedPath(scratch) && isContainedPath(args.out, scratch)) {
      rmSync(scratch, { recursive: true, force: true });
    }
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
    if (usdCap !== undefined && (usdCap <= 0 || cache.stats.estimated_usd >= usdCap)) {
      throw new Error(`usd cap exhausted before paid call: ${cache.stats.estimated_usd} >= ${usdCap}`);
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

function groupItems(preflighted: readonly PreflightedManifestItem[], out: string, scratch: string) {
  const groups = new Map<string, { config: ReturnType<typeof bindConfig>; items: ManifestQaItem[] }>();
  for (const entry of preflighted) {
    const config = bindConfig(entry, out, scratch);
    const key = chainIdentity(config);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { config, items: [entry.item] });
    else group.items.push(entry.item);
  }
  return [...groups.values()];
}

function verifySameAdmittedInode(admitted: AdmittedRegularFile, label: string): void {
  const current = admitExistingRegularInputFile(admitted.realPath, label);
  if (current.realPath !== admitted.realPath || current.dev !== admitted.dev || current.ino !== admitted.ino) {
    throw new AlayaError("CONFLICT", `inode changed after preflight for ${label}: ${admitted.realPath}`);
  }
}

function bindConfig(prepared: PreflightedManifestItem, out: string, scratch: string) {
  const { item, rawConfig: raw, snapshot, preparation } = prepared;
  const current = readCurrentExtractionAuthorityRevision();
  verifySameAdmittedInode(snapshot, "snapshot_path");
  refuseOverlap(out, snapshot.realPath);
  const { sha256 } = snapshot;
  const digestDir = join(scratch, sha256);
  ensureContainedPhysicalDirectory(out, digestDir, "scratch snapshot digest directory", true);
  const copy = join(digestDir, "source-index.sqlite");
  assertNotHeldOut(copy);
  assertNoSymlinkOrHardLinkTarget(copy, "scratch snapshot copy");
  if (!existsSync(copy)) {
    copyRegularFileNoFollow({ sourcePath: snapshot.realPath, targetPath: copy, expectedSha256: sha256 });
  } else if (hashRegularFileNoFollow(copy) !== sha256) {
    throw new AlayaError("CONFLICT", "scratch snapshot digest drifted");
  }
  if (!isPhysicalNamedPath(copy) || !isContainedPath(out, copy)) {
    throw new AlayaError("CONFLICT", `refusing uncontained scratch snapshot copy: ${copy}`);
  }

  const rawSourceIndex = asPublicRecord(raw.source_index);
  let boundSourceIndex = rawSourceIndex;
  if (rawSourceIndex !== undefined && preparation !== undefined) {
    verifySameAdmittedInode(preparation, "source_index.preparation_path");
    const prepCopy = join(digestDir, "source-index-preparation.json");
    assertNotHeldOut(prepCopy);
    assertNoSymlinkOrHardLinkTarget(prepCopy, "scratch preparation copy");
    if (!existsSync(prepCopy)) {
      copyRegularFileNoFollow({ sourcePath: preparation.realPath, targetPath: prepCopy, expectedSha256: preparation.sha256 });
    } else if (hashRegularFileNoFollow(prepCopy) !== preparation.sha256) {
      throw new AlayaError("CONFLICT", "scratch preparation digest drifted");
    }
    if (!isPhysicalNamedPath(prepCopy) || !isContainedPath(out, prepCopy)) {
      throw new AlayaError("CONFLICT", `refusing uncontained scratch preparation copy: ${prepCopy}`);
    }
    boundSourceIndex = { ...rawSourceIndex, preparation_path: prepCopy };
  }

  return SemanticChainConfigSchema.parse({
    ...raw,
    ...(boundSourceIndex === undefined ? {} : { source_index: boundSourceIndex }),
    ...(item.interpretation_clock === undefined ? {} : { interpretation_clock: item.interpretation_clock }),
    consumer_revision: current,
    ...(rawSourceIndex === undefined ? { snapshot_path: copy, snapshot_sha256: sha256 } : {
      snapshot_path: snapshot.realPath,
      snapshot_sha256: sha256,
      consumer_snapshot_path: copy
    })
  });
}

function validateSuppliedConfigRevisionAndSchema(
  item: ManifestQaItem,
  raw: Record<string, unknown>,
  currentRevision: string
): void {
  if (Object.hasOwn(raw, "consumer_revision") && raw.consumer_revision !== undefined) {
    if (typeof raw.consumer_revision !== "string" || raw.consumer_revision.trim().length === 0) {
      throw new AlayaError("VALIDATION", `${item.question_id} invalid consumer_revision`);
    }
    if (raw.consumer_revision !== currentRevision) {
      throw new AlayaError("CONFLICT", "snapshot already binds a different consumer revision");
    }
  }
  const hasExplicitDigest = Object.hasOwn(raw, "snapshot_sha256") && raw.snapshot_sha256 !== undefined;
  SemanticChainConfigSchema.parse({
    ...raw,
    ...(item.interpretation_clock === undefined ? {} : { interpretation_clock: item.interpretation_clock }),
    consumer_revision: currentRevision,
    ...(hasExplicitDigest ? {} : { snapshot_sha256: "0".repeat(64) })
  });
}

function inspectContainedTree(rootDir: string, dirPath: string, label: string): void {
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    const childPath = join(dirPath, entry.name);
    assertNotHeldOut(childPath);
    assertNoSymlinkOrHardLinkTarget(childPath, `${label}/${entry.name}`);
    if (!isPhysicalNamedPath(childPath) || !isContainedPath(rootDir, childPath)) {
      throw new AlayaError("CONFLICT", `refusing uncontained entry in ${label}: ${childPath}`);
    }
    if (entry.isDirectory()) {
      inspectContainedTree(rootDir, childPath, `${label}/${entry.name}`);
    }
  }
}

function ensureContainedPhysicalDirectory(
  rootDir: string,
  targetDir: string,
  label: string,
  inspectChildren: boolean
): void {
  assertNotHeldOut(targetDir);
  const existing = lstatSync(targetDir, { throwIfNoEntry: false });
  if (existing !== undefined && (existing.isSymbolicLink() || !existing.isDirectory())) {
    throw new AlayaError("CONFLICT", `refusing non-directory or symlink target for ${label}: ${targetDir}`);
  }
  if (inspectChildren && existing?.isDirectory() === true) {
    inspectContainedTree(rootDir, targetDir, label);
  }
  mkdirSync(targetDir, { recursive: true });
  if (!isPhysicalNamedPath(targetDir) || (targetDir !== rootDir && !isContainedPath(rootDir, targetDir))) {
    throw new AlayaError("CONFLICT", `refusing uncontained directory for ${label}: ${targetDir}`);
  }
}

function loadConfig(item: ManifestQaItem): Record<string, unknown> {
  if (item.chain_config_path !== undefined) {
    const { text } = readAdmittedRegularUtf8File(item.chain_config_path, "chain_config_path");
    return JSON.parse(text) as Record<string, unknown>;
  }
  if (item.config !== undefined) return item.config;
  throw new Error(`${item.question_id} missing chain config`);
}

function assertNoSymlinkOrHardLinkTarget(filePath: string, label: string): void {
  const entry = lstatSync(filePath, { throwIfNoEntry: false });
  if (entry?.isSymbolicLink() === true) {
    throw new AlayaError("CONFLICT", `refusing symlink target for ${label}: ${filePath}`);
  }
  if (entry !== undefined && !entry.isDirectory() && entry.nlink > 1) {
    throw new AlayaError("CONFLICT", `refusing hard-linked target for ${label}: ${filePath}`);
  }
}

function sameExistingInode(left: string, right: string): boolean {
  const a = lstatSync(resolveKernelPath(left), { throwIfNoEntry: false }) ?? lstatSync(left, { throwIfNoEntry: false });
  const b = lstatSync(resolveKernelPath(right), { throwIfNoEntry: false }) ?? lstatSync(right, { throwIfNoEntry: false });
  return a !== undefined && b !== undefined && a.dev === b.dev && a.ino === b.ino;
}

function cacheSidecarPaths(cacheSqlite: string): readonly string[] {
  return [cacheSqlite, `${cacheSqlite}-wal`, `${cacheSqlite}-shm`, `${cacheSqlite}-journal`];
}

function preflightManifestQaPaths(args: ManifestQaArgs): void {
  const boundManifest = admitExistingRegularInputFile(args.manifest, "manifest");
  assertNotHeldOut(args.out);
  if (lstatSync(args.out, { throwIfNoEntry: false })?.isSymbolicLink() === true) {
    throw new AlayaError("CONFLICT", `refusing symlink target for out directory: ${args.out}`);
  }
  refuseOverlap(args.out, boundManifest.realPath);
  for (const name of OUTPUT_ARTIFACT_NAMES) {
    const outChild = join(args.out, name);
    assertNotHeldOut(outChild);
    assertNoSymlinkOrHardLinkTarget(outChild, name);
    if (sameExistingInode(outChild, boundManifest.realPath)) {
      throw new AlayaError("CONFLICT", `output artifact ${name} shares inode with manifest`);
    }
    if (args.cacheSqlite !== undefined) {
      for (const cacheCandidate of cacheSidecarPaths(args.cacheSqlite)) {
        if (canonicalPathsOverlap(resolveKernelPath(cacheCandidate), resolveKernelPath(outChild)) || sameExistingInode(cacheCandidate, outChild)) {
          throw new AlayaError("CONFLICT", `completion cache overlaps output artifact ${name}`);
        }
      }
    }
  }
  if (args.cacheSqlite !== undefined) {
    for (const cacheCandidate of cacheSidecarPaths(args.cacheSqlite)) {
      assertNotHeldOut(cacheCandidate);
      assertNoSymlinkOrHardLinkTarget(cacheCandidate, "cache-sqlite");
      const resolvedCache = resolveKernelPath(cacheCandidate);
      assertNoSymlinkOrHardLinkTarget(resolvedCache, "cache-sqlite");
      if (canonicalPathsOverlap(resolvedCache, boundManifest.realPath) || sameExistingInode(cacheCandidate, boundManifest.realPath)) {
        throw new AlayaError("CONFLICT", "completion cache overlaps manifest path");
      }
    }
  }
}

function collectDeclaredConfigRootPaths(raw: Record<string, unknown>): string[] {
  const declared: string[] = [];
  const pushFileIfString = (v: unknown): void => {
    if (typeof v === "string" && v.length > 0) declared.push(v);
  };
  const pushCacheRootIfString = (v: unknown): void => {
    if (typeof v === "string" && v.length > 0) {
      declared.push(
        v,
        join(v, "provider-raw"),
        join(v, "provider-raw-continuations"),
        join(v, "proposals"),
        join(v, "attempt-ledger")
      );
    }
  };
  pushFileIfString(raw.snapshot_path);
  pushFileIfString(raw.consumer_snapshot_path);
  pushCacheRootIfString(raw.query_cache_root);
  pushCacheRootIfString(raw.correspondence_cache_root);
  const sourceIndex = asPublicRecord(raw.source_index);
  pushCacheRootIfString(sourceIndex?.cache_root);
  pushFileIfString(sourceIndex?.preparation_path);
  pushCacheRootIfString(asPublicRecord(sourceIndex?.memory)?.cache_root);
  pushCacheRootIfString(asPublicRecord(raw.query_workset)?.revision_parent_cache_root);
  pushCacheRootIfString(asPublicRecord(raw.correspondence_workset)?.revision_parent_cache_root);
  if (Array.isArray(raw.correspondence_cache_owners)) {
    for (const owner of raw.correspondence_cache_owners) {
      pushCacheRootIfString(asPublicRecord(owner)?.cache_root);
    }
  }
  return declared;
}

function collectRawConfigInputPaths(item: ManifestQaItem, raw: Record<string, unknown>): string[] {
  const paths = new Set<string>();
  if (item.chain_config_path !== undefined) {
    assertNotHeldOut(item.chain_config_path);
    paths.add(item.chain_config_path);
  }
  if (typeof raw.snapshot_path !== "string" || raw.snapshot_path.length === 0) {
    throw new AlayaError("VALIDATION", `${item.question_id} missing snapshot_path`);
  }
  // Validate every declared config root/file against Held-out BEFORE directory-scanning cache inventory.
  for (const declaredPath of collectDeclaredConfigRootPaths(raw)) {
    assertNotHeldOut(declaredPath);
    paths.add(declaredPath);
  }
  for (const p of semanticChainCacheInputPaths({ config: raw }, { noFollowDirectories: true, validatePath: assertNotHeldOut })) {
    assertNotHeldOut(p);
    paths.add(p);
  }
  return [...paths];
}

function validateAndAdmitPreparationPath(
  args: ManifestQaArgs,
  raw: Record<string, unknown>
): (AdmittedRegularFile & Readonly<{ readonly sha256: string }>) | undefined {
  const sourceIndex = asPublicRecord(raw.source_index);
  if (typeof sourceIndex?.preparation_path !== "string" || sourceIndex.preparation_path.length === 0) {
    return undefined;
  }
  const prepPath = sourceIndex.preparation_path;
  const boundPrep = admitExistingRegularInputFile(prepPath, "source_index.preparation_path");
  validateInputPathAgainstOutAndCache(args, boundPrep.realPath);
  const prepSha256 = hashRegularFileNoFollow(boundPrep.realPath);
  const prep = asPublicRecord(readChainArtifact(boundPrep.realPath));
  for (const nested of [prep?.snapshot_path, asPublicRecord(prep?.execution)?.cache_root]) {
    if (typeof nested === "string" && nested.length > 0) {
      validateInputPathAgainstOutAndCache(args, nested);
    }
  }
  return { ...boundPrep, sha256: prepSha256 };
}

function validateInputPathAgainstOutAndCache(args: ManifestQaArgs, inputPath: string): void {
  assertNotHeldOut(inputPath);
  const resolvedInput = resolveKernelPath(inputPath);
  assertNotHeldOut(resolvedInput);
  refuseOverlap(args.out, resolvedInput);
  for (const name of OUTPUT_ARTIFACT_NAMES) {
    if (sameExistingInode(join(args.out, name), resolvedInput)) {
      throw new AlayaError("CONFLICT", `output artifact ${name} shares inode with input path: ${inputPath}`);
    }
  }
  if (args.cacheSqlite !== undefined) {
    for (const cacheCandidate of cacheSidecarPaths(args.cacheSqlite)) {
      if (canonicalPathsOverlap(resolveKernelPath(cacheCandidate), resolvedInput) || sameExistingInode(cacheCandidate, resolvedInput)) {
        throw new AlayaError("CONFLICT", `completion cache overlaps input path: ${inputPath}`);
      }
    }
  }
}

function preflightAndAdmitItemConfig(args: ManifestQaArgs, item: ManifestQaItem): PreflightedManifestItem {
  const raw = loadConfig(item);
  for (const inputPath of collectRawConfigInputPaths(item, raw)) {
    validateInputPathAgainstOutAndCache(args, inputPath);
  }
  validateSuppliedConfigRevisionAndSchema(item, raw, readCurrentExtractionAuthorityRevision());
  const boundSnapshot = admitExistingRegularInputFile(String(raw.snapshot_path), "snapshot_path");
  validateInputPathAgainstOutAndCache(args, boundSnapshot.realPath);
  const snapshotSha256 = hashRegularFileNoFollow(boundSnapshot.realPath);
  if (Object.hasOwn(raw, "snapshot_sha256") && raw.snapshot_sha256 !== undefined && raw.snapshot_sha256 !== snapshotSha256) {
    throw new AlayaError("CONFLICT", "snapshot_sha256 does not match snapshot file");
  }
  const preparation = validateAndAdmitPreparationPath(args, raw);
  return {
    item,
    rawConfig: raw,
    snapshot: { ...boundSnapshot, sha256: snapshotSha256 },
    ...(preparation === undefined ? {} : { preparation })
  };
}

function refuseOverlap(out: string, targetPath: string): void {
  if (canonicalPathsOverlap(resolveKernelPath(out), resolveKernelPath(targetPath))) {
    throw new AlayaError("CONFLICT", "output directory overlaps an input or snapshot path");
  }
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
  const entries: readonly (readonly [string, string])[] = [
    ["verdicts.jsonl", verdicts.map((row) => JSON.stringify(row)).join("\n") + (verdicts.length > 0 ? "\n" : "")],
    ["receipts.jsonl", receipts.map((row) => JSON.stringify(row)).join("\n") + (receipts.length > 0 ? "\n" : "")],
    ["summary.json", `${JSON.stringify(buildSummary(verdicts, receipts, stats), null, 2)}\n`]
  ];
  for (const [name, content] of entries) {
    const target = join(out, name);
    assertNotHeldOut(target);
    assertNoSymlinkOrHardLinkTarget(target, name);
    writeFileSync(target, content);
  }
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
