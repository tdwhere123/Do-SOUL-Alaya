import { createHash } from "node:crypto";
import {
  closeSync, constants as fsConstants, fstatSync, fsyncSync, lstatSync,
  mkdirSync, openSync, renameSync, rmSync, writeSync
} from "node:fs";
import { dirname } from "node:path";
import { AlayaError } from "@do-soul/alaya-protocol";
import { chainIdentity } from "../../runs/recall-measurement/contract.js";
import { assertNotHeldOut, resolveKernelPath } from "../manifest-qa/held-out.js";
import {
  readAdmittedRegularUtf8File,
  type OpenAdmittedRegularFile
} from "../manifest-qa/items.js";
import { assertNoSymlinkOrHardLinkTarget } from "../manifest-qa/preflight.js";

export const PREPRODUCE_COHORTS = ["panel24", "lme60", "locomo60", "preflight12"] as const;

export interface ParsedPreproduceItem {
  readonly cohort: string;
  readonly index: number;
  readonly questionId: string;
  readonly snapshotPath: string;
  readonly expectedSnapshotSha256?: string;
  readonly workspaceId?: string;
  readonly chainConfigPath?: string;
  readonly chainConfigRealPath?: string;
  readonly chainConfigObject?: Record<string, unknown>;
  readonly inlineConfig?: Record<string, unknown>;
  readonly inlineChainConfig?: Record<string, unknown>;
}

export interface RewrittenSnapshotTarget {
  readonly derivedPath: string;
  readonly derivedSha256: string;
  readonly workspaceId: string;
  readonly prefix12: string;
}

export interface DerivedPreparationRewrite {
  readonly derivedPath: string;
  readonly derivedIdentity: string;
}

export interface ExpectedPreparationBinding {
  readonly expectedIdentity?: string;
  readonly originalSnapshotPath?: string;
  readonly originalSnapshotSha256?: string;
  readonly workspaceId?: string;
}

export interface LoadedManifestDocument {
  readonly manifestRealPath: string;
  readonly document: Record<string, unknown>;
  readonly cohortKeys: readonly string[];
  readonly items: readonly ParsedPreproduceItem[];
  readonly inputPaths: readonly string[];
  readonly inputDevInos: readonly string[];
}

export function asObjectRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function resolveCohortKeys(doc: Record<string, unknown>): string[] {
  const keys: string[] = PREPRODUCE_COHORTS.filter((cohort) => doc[cohort] !== undefined);
  if (doc.items !== undefined) keys.push("items");
  if (keys.length === 0) {
    throw new AlayaError("VALIDATION", "manifest has no panel24, lme60, locomo60, preflight12, or items");
  }
  return keys;
}

function extractCohortArray(value: unknown, cohort: string): unknown[] {
  if (Array.isArray(value)) return value;
  const wrapped = asObjectRecord(value);
  if (wrapped !== undefined && Array.isArray(wrapped.items)) return wrapped.items;
  throw new AlayaError("VALIDATION", `manifest cohort '${cohort}' is not an item list`);
}

function registerDeclaredInputPath(
  rawValue: unknown,
  label: string,
  inputPaths: Set<string>,
  inputDevInos: Set<string>
): void {
  const candidate = asNonEmptyString(rawValue);
  if (candidate === undefined) return;
  assertNotHeldOut(candidate);
  assertNoSymlinkOrHardLinkTarget(candidate, label);
  const resolved = resolveKernelPath(candidate);
  assertNotHeldOut(resolved);
  assertNoSymlinkOrHardLinkTarget(resolved, label);
  inputPaths.add(resolved);
  const st = lstatSync(resolved, { throwIfNoEntry: false });
  if (st !== undefined && !st.isDirectory()) {
    inputDevInos.add(`${st.dev}:${st.ino}`);
  }
}

function registerCarrierInputPaths(
  carrier: Record<string, unknown> | undefined,
  inputPaths: Set<string>,
  inputDevInos: Set<string>
): void {
  if (carrier === undefined) return;
  registerDeclaredInputPath(carrier.snapshot_path, "snapshot_path", inputPaths, inputDevInos);
  registerDeclaredInputPath(carrier.consumer_snapshot_path, "consumer_snapshot_path", inputPaths, inputDevInos);
  registerDeclaredInputPath(carrier.chain_config_path, "chain_config_path", inputPaths, inputDevInos);
  const sourceIndex = asObjectRecord(carrier.source_index);
  registerDeclaredInputPath(sourceIndex?.preparation_path, "source_index.preparation_path", inputPaths, inputDevInos);
}

function loadChainConfigOnce(
  chainConfigPath: string,
  cache: Map<string, Readonly<{ realPath: string; parsed: Record<string, unknown> }>>,
  inputPaths: Set<string>,
  inputDevInos: Set<string>
): Readonly<{ realPath: string; parsed: Record<string, unknown> }> {
  assertNotHeldOut(chainConfigPath);
  const key = resolveKernelPath(chainConfigPath);
  const cached = cache.get(key);
  if (cached !== undefined) {
    assertNoSymlinkOrHardLinkTarget(chainConfigPath, "chain_config_path");
    assertNoSymlinkOrHardLinkTarget(key, "chain_config_path");
    return cached;
  }
  const admitted = readAdmittedRegularUtf8File(chainConfigPath, "chain_config_path");
  inputPaths.add(admitted.realPath);
  inputDevInos.add(`${admitted.dev}:${admitted.ino}`);
  const parsed = asObjectRecord(JSON.parse(admitted.text));
  if (parsed === undefined) {
    throw new AlayaError("VALIDATION", `chain_config_path is not a JSON object: ${chainConfigPath}`);
  }
  const entry = { realPath: admitted.realPath, parsed };
  cache.set(admitted.realPath, entry);
  return entry;
}

function firstCarrierString(
  carriers: ReadonlyArray<Record<string, unknown> | undefined>,
  key: string
): string | undefined {
  for (const carrier of carriers) {
    const value = asNonEmptyString(carrier?.[key]);
    if (value !== undefined) return value;
  }
  return undefined;
}

function parsePreproduceItem(
  rawItem: unknown,
  cohort: string,
  index: number,
  configCache: Map<string, Readonly<{ realPath: string; parsed: Record<string, unknown> }>>,
  inputPaths: Set<string>,
  inputDevInos: Set<string>
): ParsedPreproduceItem {
  const item = asObjectRecord(rawItem);
  if (item === undefined) throw new AlayaError("VALIDATION", `${cohort}[${index}] is not an object`);
  const questionId = asNonEmptyString(item.question_id) ?? `${cohort}-${index + 1}`;
  const inlineConfig = asObjectRecord(item.config);
  const inlineChainConfig = asObjectRecord(item.chain_config);
  const chainConfigPath = asNonEmptyString(item.chain_config_path);
  const loadedCfg = chainConfigPath === undefined
    ? undefined
    : loadChainConfigOnce(chainConfigPath, configCache, inputPaths, inputDevInos);

  for (const carrier of [item, inlineConfig, inlineChainConfig, loadedCfg?.parsed]) {
    registerCarrierInputPaths(carrier, inputPaths, inputDevInos);
  }

  const carriers = [item, loadedCfg?.parsed, inlineConfig, inlineChainConfig];
  const snapshotPath = firstCarrierString(carriers, "snapshot_path");
  if (snapshotPath === undefined) {
    throw new AlayaError("VALIDATION", `${cohort}[${index}] (${questionId}) missing snapshot_path`);
  }
  const expectedSnapshotSha256 = firstCarrierString(carriers, "snapshot_sha256");
  const workspaceId = firstCarrierString(carriers, "workspace_id");
  return {
    cohort,
    index,
    questionId,
    snapshotPath,
    ...(expectedSnapshotSha256 === undefined ? {} : { expectedSnapshotSha256 }),
    ...(workspaceId === undefined ? {} : { workspaceId }),
    ...(chainConfigPath === undefined ? {} : { chainConfigPath }),
    ...(inlineConfig === undefined ? {} : { inlineConfig }),
    ...(inlineChainConfig === undefined ? {} : { inlineChainConfig }),
    ...(loadedCfg === undefined ? {} : { chainConfigRealPath: loadedCfg.realPath, chainConfigObject: loadedCfg.parsed })
  };
}

export function loadManifestForPreproduction(manifestPath: string): LoadedManifestDocument {
  assertNotHeldOut(manifestPath);
  const admitted = readAdmittedRegularUtf8File(manifestPath, "manifest");
  const document = asObjectRecord(JSON.parse(admitted.text));
  if (document === undefined) throw new AlayaError("VALIDATION", "manifest must be a JSON object");
  const cohortKeys = resolveCohortKeys(document);
  const configCache = new Map<string, Readonly<{ realPath: string; parsed: Record<string, unknown> }>>();
  const inputPaths = new Set<string>([admitted.realPath]);
  const inputDevInos = new Set<string>([`${admitted.dev}:${admitted.ino}`]);
  const items: ParsedPreproduceItem[] = [];
  for (const cohort of cohortKeys) {
    const rawList = extractCohortArray(document[cohort], cohort);
    for (let index = 0; index < rawList.length; index += 1) {
      items.push(parsePreproduceItem(rawList[index], cohort, index, configCache, inputPaths, inputDevInos));
    }
  }
  return {
    manifestRealPath: admitted.realPath,
    document,
    cohortKeys,
    items,
    inputPaths: [...inputPaths],
    inputDevInos: [...inputDevInos]
  };
}

export function assertAdmittedSnapshotDigests(
  items: readonly ParsedPreproduceItem[],
  openedByKey: ReadonlyMap<string, OpenAdmittedRegularFile>
): void {
  for (const item of items) {
    const snap = openedByKey.get(resolveKernelPath(item.snapshotPath));
    if (snap === undefined) {
      throw new AlayaError("CONFLICT", `missing admitted snapshot handle for ${item.questionId}`);
    }
    if (item.expectedSnapshotSha256 !== undefined && item.expectedSnapshotSha256 !== snap.sha256) {
      throw new AlayaError(
        "CONFLICT",
        `${item.cohort}[${item.index}] (${item.questionId}) snapshot_sha256 does not match ${item.snapshotPath}`
      );
    }
  }
}

export function buildExpectedPreparationBinding(
  config: Record<string, unknown>,
  item: ParsedPreproduceItem,
  sourceIndex: Record<string, unknown>,
  openedSnapshotSha256: string,
  resolvedWorkspaceId?: string
): ExpectedPreparationBinding {
  if (
    typeof sourceIndex.preparation_identity !== "string" ||
    !/^[0-9a-f]{64}$/u.test(sourceIndex.preparation_identity)
  ) {
    throw new AlayaError("VALIDATION", "source_index with preparation_path requires a valid 64-hex preparation_identity");
  }
  const originalSnapshotPath = asNonEmptyString(config.snapshot_path) ?? item.snapshotPath;
  const workspaceId = asNonEmptyString(config.workspace_id) ?? item.workspaceId ?? resolvedWorkspaceId;
  return {
    expectedIdentity: sourceIndex.preparation_identity,
    originalSnapshotPath,
    originalSnapshotSha256: openedSnapshotSha256,
    ...(workspaceId === undefined ? {} : { workspaceId })
  };
}

export function parseAndVerifyPreparationEnvelope(
  rawText: string,
  binding: ExpectedPreparationBinding
): Record<string, unknown> {
  if (typeof binding.expectedIdentity !== "string" || !/^[0-9a-f]{64}$/u.test(binding.expectedIdentity)) {
    throw new AlayaError("VALIDATION", "source_index with preparation_path requires a valid 64-hex preparation_identity");
  }
  const envelope = asObjectRecord(JSON.parse(rawText));
  if (
    envelope === undefined ||
    typeof envelope.identity !== "string" ||
    !/^[0-9a-f]{64}$/u.test(envelope.identity) ||
    !Object.hasOwn(envelope, "payload")
  ) {
    throw new AlayaError("VALIDATION", "invalid source_index preparation envelope");
  }
  const payload = asObjectRecord(envelope.payload);
  if (payload === undefined) {
    throw new AlayaError("VALIDATION", "source_index preparation payload must be an object");
  }
  const actualIdentity = chainIdentity(payload);
  if (actualIdentity !== envelope.identity) {
    throw new AlayaError("CONFLICT", "semantic chain artifact identity mismatch");
  }
  if (actualIdentity !== binding.expectedIdentity) {
    throw new AlayaError("CONFLICT", "Source preparation receipt changed");
  }
  if (
    (binding.originalSnapshotPath !== undefined && payload.snapshot_path !== binding.originalSnapshotPath) ||
    (binding.originalSnapshotSha256 !== undefined && payload.snapshot_sha256 !== binding.originalSnapshotSha256) ||
    (binding.workspaceId !== undefined && payload.workspace_id !== binding.workspaceId)
  ) {
    throw new AlayaError("CONFLICT", "Source execution does not bind the sealed active generation");
  }
  return payload;
}

export function rewriteManifestItem(
  rawItem: Record<string, unknown>,
  target: RewrittenSnapshotTarget,
  options: Readonly<{
    readonly derivedChainConfigPath?: string;
    readonly rewritePreparation: (
      config: Record<string, unknown>,
      sourceIndex: Record<string, unknown>
    ) => Record<string, unknown>;
  }>
): Record<string, unknown> {
  const workspaceId = asNonEmptyString(rawItem.workspace_id) ??
    (target.workspaceId.length > 0 ? target.workspaceId : undefined);
  const next: Record<string, unknown> = {
    ...rawItem,
    snapshot_path: target.derivedPath,
    snapshot_sha256: target.derivedSha256,
    ...(workspaceId === undefined ? {} : { workspace_id: workspaceId })
  };
  if (options.derivedChainConfigPath !== undefined) {
    next.chain_config_path = options.derivedChainConfigPath;
  }
  const inlineConfig = asObjectRecord(next.config);
  if (inlineConfig !== undefined) {
    next.config = rewriteConfigObject(inlineConfig, target, options.rewritePreparation);
  }
  const inlineChainConfig = asObjectRecord(next.chain_config);
  if (inlineChainConfig !== undefined) {
    next.chain_config = rewriteConfigObject(inlineChainConfig, target, options.rewritePreparation);
  }
  return next;
}

export function rewriteConfigObject(
  config: Record<string, unknown>,
  target: RewrittenSnapshotTarget,
  rewritePreparation: (
    ownerConfig: Record<string, unknown>,
    sourceIndex: Record<string, unknown>
  ) => Record<string, unknown>
): Record<string, unknown> {
  const workspaceId = asNonEmptyString(config.workspace_id) ??
    (target.workspaceId.length > 0 ? target.workspaceId : undefined);
  const updated: Record<string, unknown> = {
    ...config,
    snapshot_path: target.derivedPath,
    snapshot_sha256: target.derivedSha256,
    ...(workspaceId === undefined ? {} : { workspace_id: workspaceId })
  };
  if (typeof updated.consumer_snapshot_path === "string") {
    updated.consumer_snapshot_path = target.derivedPath;
  }
  const sourceIndex = asObjectRecord(updated.source_index);
  if (sourceIndex !== undefined) {
    updated.source_index = rewritePreparation(config, sourceIndex);
  }
  return updated;
}

export function buildDerivedPreparationEnvelope(
  rawText: string,
  derivedPath: string,
  derivedSha256: string,
  binding: ExpectedPreparationBinding
): Readonly<{ readonly text: string; readonly identity: string }> {
  const payload = parseAndVerifyPreparationEnvelope(rawText, binding);
  const nextPayload = {
    ...payload,
    snapshot_path: derivedPath,
    snapshot_sha256: derivedSha256
  };
  const nextIdentity = chainIdentity(nextPayload);
  return {
    identity: nextIdentity,
    text: `${JSON.stringify({ identity: nextIdentity, payload: nextPayload })}\n`
  };
}

export function assertDerivedTargetSafe(targetPath: string, label: string): void {
  assertNotHeldOut(targetPath);
  assertNoSymlinkOrHardLinkTarget(targetPath, label);
  const st = lstatSync(targetPath, { throwIfNoEntry: false });
  if (st !== undefined && st.isDirectory()) {
    throw new AlayaError("CONFLICT", `refusing directory target for ${label}: ${targetPath}`);
  }
}

export function shortKeyHash(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex").slice(0, 12);
}

export function writeTempAndRenameNoFollow(
  target: string,
  content: string,
  label: string,
  admittedInputDevInos: ReadonlySet<string>
): void {
  assertDerivedTargetSafe(target, label);
  const existing = lstatSync(target, { throwIfNoEntry: false });
  if (existing !== undefined) {
    if (!existing.isFile() || existing.nlink !== 1) {
      throw new AlayaError("CONFLICT", `output target is not a unique regular file (${label}): ${target}`);
    }
    if (admittedInputDevInos.has(`${existing.dev}:${existing.ino}`)) {
      throw new AlayaError("CONFLICT", `output target shares inode with admitted input (${label}): ${target}`);
    }
  }
  const tempPath = `${target}.tmp-${process.pid}`;
  assertDerivedTargetSafe(tempPath, `${label} temp`);
  mkdirSync(dirname(target), { recursive: true });
  rmSync(tempPath, { force: true });
  const bytes = Buffer.from(content, "utf8");
  const fd = openSync(tempPath, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW, 0o600);
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.nlink !== 1) {
      throw new AlayaError("CONFLICT", `staged output target is not a unique regular file (${label}): ${tempPath}`);
    }
    let written = 0;
    while (written < bytes.length) {
      written += writeSync(fd, bytes, written, bytes.length - written);
    }
    fsyncSync(fd);
  } catch (error) {
    closeSync(fd);
    rmSync(tempPath, { force: true });
    throw error;
  }
  closeSync(fd);
  try {
    assertDerivedTargetSafe(target, label);
    renameSync(tempPath, target);
  } catch (error) {
    rmSync(tempPath, { force: true });
    throw error;
  }
}
