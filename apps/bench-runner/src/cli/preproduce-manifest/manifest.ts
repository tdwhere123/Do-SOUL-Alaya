import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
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

export interface LoadedManifestDocument {
  readonly manifestRealPath: string;
  readonly document: Record<string, unknown>;
  readonly cohortKeys: readonly string[];
  readonly items: readonly ParsedPreproduceItem[];
  readonly inputPaths: readonly string[];
}

export function asObjectRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function asNonEmptyString(value: unknown): string | undefined {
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

function validatePreparationPath(config: Record<string, unknown> | undefined, inputPaths: Set<string>): void {
  const sourceIndex = asObjectRecord(config?.source_index);
  const prepPath = asNonEmptyString(sourceIndex?.preparation_path);
  if (prepPath === undefined) return;
  assertNotHeldOut(prepPath);
  assertNoSymlinkOrHardLinkTarget(prepPath, "source_index.preparation_path");
  inputPaths.add(resolveKernelPath(prepPath));
}

function loadChainConfigOnce(
  chainConfigPath: string,
  cache: Map<string, Readonly<{ realPath: string; parsed: Record<string, unknown> }>>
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
  const parsed = asObjectRecord(JSON.parse(admitted.text));
  if (parsed === undefined) {
    throw new AlayaError("VALIDATION", `chain_config_path is not a JSON object: ${chainConfigPath}`);
  }
  const entry = { realPath: admitted.realPath, parsed };
  cache.set(admitted.realPath, entry);
  return entry;
}

function parsePreproduceItem(
  rawItem: unknown,
  cohort: string,
  index: number,
  configCache: Map<string, Readonly<{ realPath: string; parsed: Record<string, unknown> }>>,
  inputPaths: Set<string>
): ParsedPreproduceItem {
  const item = asObjectRecord(rawItem);
  if (item === undefined) throw new AlayaError("VALIDATION", `${cohort}[${index}] is not an object`);
  const questionId = asNonEmptyString(item.question_id) ?? `${cohort}-${index + 1}`;
  const inlineConfig = asObjectRecord(item.config) ?? asObjectRecord(item.chain_config);
  const chainConfigPath = asNonEmptyString(item.chain_config_path);
  const loadedCfg = chainConfigPath === undefined ? undefined : loadChainConfigOnce(chainConfigPath, configCache);
  if (loadedCfg !== undefined) inputPaths.add(loadedCfg.realPath);

  const effectiveCfg = loadedCfg?.parsed ?? inlineConfig;
  const snapshotPath = asNonEmptyString(item.snapshot_path) ?? asNonEmptyString(effectiveCfg?.snapshot_path);
  if (snapshotPath === undefined) {
    throw new AlayaError("VALIDATION", `${cohort}[${index}] (${questionId}) missing snapshot_path`);
  }
  assertNotHeldOut(snapshotPath);
  const consumerSnap = asNonEmptyString(effectiveCfg?.consumer_snapshot_path);
  if (consumerSnap !== undefined) assertNotHeldOut(consumerSnap);
  validatePreparationPath(inlineConfig, inputPaths);
  validatePreparationPath(loadedCfg?.parsed, inputPaths);

  const expectedSnapshotSha256 =
    asNonEmptyString(item.snapshot_sha256) ?? asNonEmptyString(effectiveCfg?.snapshot_sha256);
  const workspaceId = asNonEmptyString(item.workspace_id) ?? asNonEmptyString(effectiveCfg?.workspace_id);
  return {
    cohort,
    index,
    questionId,
    snapshotPath,
    ...(expectedSnapshotSha256 === undefined ? {} : { expectedSnapshotSha256 }),
    ...(workspaceId === undefined ? {} : { workspaceId }),
    ...(chainConfigPath === undefined ? {} : { chainConfigPath }),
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
  const items: ParsedPreproduceItem[] = [];
  for (const cohort of cohortKeys) {
    const rawList = extractCohortArray(document[cohort], cohort);
    for (let index = 0; index < rawList.length; index += 1) {
      items.push(parsePreproduceItem(rawList[index], cohort, index, configCache, inputPaths));
    }
  }
  return {
    manifestRealPath: admitted.realPath,
    document,
    cohortKeys,
    items,
    inputPaths: [...inputPaths]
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

export function rewriteManifestItem(
  rawItem: Record<string, unknown>,
  target: RewrittenSnapshotTarget,
  options: Readonly<{
    readonly derivedChainConfigPath?: string;
    readonly rewritePreparation: (sourceIndex: Record<string, unknown>) => Record<string, unknown>;
  }>
): Record<string, unknown> {
  const next: Record<string, unknown> = {
    ...rawItem,
    snapshot_path: target.derivedPath,
    snapshot_sha256: target.derivedSha256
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
  rewritePreparation: (sourceIndex: Record<string, unknown>) => Record<string, unknown>
): Record<string, unknown> {
  const updated: Record<string, unknown> = {
    ...config,
    snapshot_path: target.derivedPath,
    snapshot_sha256: target.derivedSha256
  };
  if (typeof updated.consumer_snapshot_path === "string") {
    updated.consumer_snapshot_path = target.derivedPath;
  }
  const sourceIndex = asObjectRecord(updated.source_index);
  if (sourceIndex !== undefined) {
    updated.source_index = rewritePreparation(sourceIndex);
  }
  return updated;
}

export function buildDerivedPreparationEnvelope(
  rawText: string,
  derivedPath: string,
  derivedSha256: string
): Readonly<{ readonly text: string; readonly identity: string }> {
  const parsed = asObjectRecord(JSON.parse(rawText));
  if (parsed === undefined || !Object.hasOwn(parsed, "payload")) {
    throw new AlayaError("VALIDATION", "invalid source_index preparation envelope");
  }
  const payload = asObjectRecord(parsed.payload);
  if (payload === undefined) {
    throw new AlayaError("VALIDATION", "source_index preparation payload must be an object");
  }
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
