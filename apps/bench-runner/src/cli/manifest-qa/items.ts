import { createHash } from "node:crypto";
import {
  closeSync,
  constants as fsConstants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  rmSync,
  writeSync,
  type Stats
} from "node:fs";
import { dirname } from "node:path";
import { AlayaError } from "@do-soul/alaya-protocol";
import { asPublicRecord } from "../../runs/qa/qa-public-recall.js";
import { isAbstentionQuestionId } from "../../diagnostics/abstention.js";
import type { ManifestQaArgs } from "./args.js";
import { assertNotHeldOut, resolveKernelPath } from "./held-out.js";

export type AdmittedRegularFile = Readonly<{
  readonly realPath: string;
  readonly dev: number;
  readonly ino: number;
  readonly size: number;
  readonly mtimeMs: number;
  readonly ctimeMs: number;
}>;

export type OpenAdmittedRegularFile = AdmittedRegularFile & Readonly<{
  readonly fd: number;
  readonly sha256: string;
}>;

const MAX_TEXT_ARTIFACT_BYTES = 32 * 1024 * 1024;
const STREAM_CHUNK_BYTES = 64 * 1024;
const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true });

export function sameStatIdentity(st: Stats, ref: AdmittedRegularFile): boolean {
  return st.isFile() && st.nlink === 1 &&
    st.dev === ref.dev && st.ino === ref.ino &&
    st.size === ref.size && st.mtimeMs === ref.mtimeMs && st.ctimeMs === ref.ctimeMs;
}

function openAdmittedRegularDescriptor(rawPath: string, label: string): AdmittedRegularFile & Readonly<{ readonly fd: number }> {
  assertNotHeldOut(rawPath);
  const rawEntry = lstatSync(rawPath, { throwIfNoEntry: false });
  if (rawEntry === undefined) {
    throw new AlayaError("VALIDATION", `missing or unreadable ${label}: ${rawPath}`);
  }
  if (rawEntry.isSymbolicLink()) {
    throw new AlayaError("CONFLICT", `refusing symlink target for ${label}: ${rawPath}`);
  }
  if (!rawEntry.isFile()) {
    throw new AlayaError("VALIDATION", `${label} is not a regular file: ${rawPath}`);
  }
  if (rawEntry.nlink !== 1) {
    throw new AlayaError("CONFLICT", `refusing non-unique link count (${rawEntry.nlink}) for ${label}: ${rawPath}`);
  }
  const fd = openSync(rawPath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) {
      throw new AlayaError("VALIDATION", `${label} is not a regular file: ${rawPath}`);
    }
    if (st.nlink !== 1) {
      throw new AlayaError("CONFLICT", `refusing hard-linked or unlinked target (${st.nlink}) for ${label}: ${rawPath}`);
    }
    if (st.dev !== rawEntry.dev || st.ino !== rawEntry.ino) {
      throw new AlayaError("CONFLICT", `concurrent target replacement detected for ${label}: ${rawPath}`);
    }
    const nativeReal = realpathSync.native(rawPath);
    const fdPath = process.platform === "linux" ? realpathSync.native(`/proc/self/fd/${fd}`) : nativeReal;
    const walkedPath = resolveKernelPath(rawPath);
    if (fdPath !== nativeReal || walkedPath !== nativeReal) {
      throw new AlayaError("CONFLICT", `kernel path mismatch for ${label}: ${rawPath}`);
    }
    assertNotHeldOut(fdPath);
    const verifyStat = lstatSync(fdPath);
    if (verifyStat.isSymbolicLink() || !verifyStat.isFile() || verifyStat.nlink !== 1 || verifyStat.dev !== st.dev || verifyStat.ino !== st.ino) {
      throw new AlayaError("CONFLICT", `physical inode verification failed for ${label}: ${fdPath}`);
    }
    return {
      fd,
      realPath: fdPath,
      dev: st.dev,
      ino: st.ino,
      size: st.size,
      mtimeMs: st.mtimeMs,
      ctimeMs: st.ctimeMs
    };
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}

export function assertLiveAdmittedDescriptorPath(
  source: AdmittedRegularFile & Readonly<{ readonly fd: number }>,
  label: string,
  phase: string
): void {
  const st = fstatSync(source.fd);
  if (!sameStatIdentity(st, source)) {
    throw new AlayaError("CONFLICT", `${label} descriptor changed ${phase}: ${source.realPath}`);
  }
  if (process.platform === "linux") {
    const livePath = realpathSync.native(`/proc/self/fd/${source.fd}`);
    assertNotHeldOut(livePath);
    if (livePath !== source.realPath) {
      throw new AlayaError("CONFLICT", `${label} path drifted ${phase}: ${livePath}`);
    }
  }
  const pathStat = lstatSync(source.realPath, { throwIfNoEntry: false });
  if (pathStat === undefined || pathStat.isSymbolicLink() || !sameStatIdentity(pathStat, source)) {
    throw new AlayaError("CONFLICT", `${label} pathname no longer binds admitted inode ${phase}: ${source.realPath}`);
  }
}

function readAllBytesFromDescriptor(opened: AdmittedRegularFile & Readonly<{ readonly fd: number }>, label: string): Buffer {
  if (opened.size > MAX_TEXT_ARTIFACT_BYTES) {
    throw new AlayaError("VALIDATION", `${label} exceeds max size (${opened.size} > ${MAX_TEXT_ARTIFACT_BYTES})`);
  }
  assertLiveAdmittedDescriptorPath(opened, label, "before read");
  const buf = Buffer.allocUnsafe(opened.size);
  let offset = 0;
  while (offset < opened.size) {
    const n = readSync(opened.fd, buf, offset, opened.size - offset, offset);
    if (n <= 0) break;
    offset += n;
  }
  if (offset !== opened.size) {
    throw new AlayaError("CONFLICT", `${label} mutated or unlinked while reading: ${opened.realPath}`);
  }
  assertLiveAdmittedDescriptorPath(opened, label, "after read");
  return buf;
}

export function openAndHashAdmittedRegularFile(rawPath: string, label: string): OpenAdmittedRegularFile {
  const opened = openAdmittedRegularDescriptor(rawPath, label);
  try {
    assertLiveAdmittedDescriptorPath(opened, label, "before hash");
    const hash = createHash("sha256");
    const chunk = Buffer.allocUnsafe(STREAM_CHUNK_BYTES);
    let offset = 0;
    for (;;) {
      const n = readSync(opened.fd, chunk, 0, chunk.length, offset);
      if (n <= 0) break;
      hash.update(chunk.subarray(0, n));
      offset += n;
    }
    if (offset !== opened.size) {
      throw new AlayaError("CONFLICT", `${label} mutated or unlinked while hashing: ${opened.realPath}`);
    }
    assertLiveAdmittedDescriptorPath(opened, label, "after hash");
    return { ...opened, sha256: hash.digest("hex") };
  } catch (error) {
    closeSync(opened.fd);
    throw error;
  }
}

export function copyFromOpenAdmittedFile(source: OpenAdmittedRegularFile, targetPath: string, label: string): void {
  assertLiveAdmittedDescriptorPath(source, label, "before copy");
  mkdirSync(dirname(targetPath), { recursive: true });
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    rmSync(`${targetPath}${suffix}`, { force: true });
  }
  const targetFd = openSync(
    targetPath,
    fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_NOFOLLOW,
    0o600
  );
  let failed = false;
  try {
    const targetStat = fstatSync(targetFd);
    if (!targetStat.isFile() || targetStat.nlink !== 1) {
      throw new AlayaError("CONFLICT", `scratch copy target is not a unique regular file: ${targetPath}`);
    }
    const hash = createHash("sha256");
    const chunk = Buffer.allocUnsafe(STREAM_CHUNK_BYTES);
    let offset = 0;
    for (;;) {
      const n = readSync(source.fd, chunk, 0, chunk.length, offset);
      if (n <= 0) break;
      hash.update(chunk.subarray(0, n));
      let written = 0;
      while (written < n) {
        written += writeSync(targetFd, chunk, written, n - written);
      }
      offset += n;
    }
    const digest = hash.digest("hex");
    if (offset !== source.size || digest !== source.sha256) {
      throw new AlayaError("CONFLICT", `${label} digest drifted during descriptor copy`);
    }
    fsyncSync(targetFd);
    assertLiveAdmittedDescriptorPath(source, label, "after copy");
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    closeSync(targetFd);
    if (failed) rmSync(targetPath, { force: true });
  }
}

export function readAdmittedRegularUtf8File(
  rawPath: string,
  label: string
): AdmittedRegularFile & Readonly<{ readonly text: string; readonly sha256: string }> {
  const opened = openAdmittedRegularDescriptor(rawPath, label);
  try {
    const bytes = readAllBytesFromDescriptor(opened, label);
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      throw new AlayaError("VALIDATION", `${label} contains UTF-8 BOM`);
    }
    let text: string;
    try {
      text = STRICT_UTF8.decode(bytes);
    } catch {
      throw new AlayaError("VALIDATION", `${label} contains invalid UTF-8`);
    }
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    return {
      realPath: opened.realPath,
      dev: opened.dev,
      ino: opened.ino,
      size: opened.size,
      mtimeMs: opened.mtimeMs,
      ctimeMs: opened.ctimeMs,
      text,
      sha256
    };
  } finally {
    closeSync(opened.fd);
  }
}

export function admitExistingRegularInputFile(rawPath: string, label: string): AdmittedRegularFile {
  const opened = openAdmittedRegularDescriptor(rawPath, label);
  closeSync(opened.fd);
  return {
    realPath: opened.realPath,
    dev: opened.dev,
    ino: opened.ino,
    size: opened.size,
    mtimeMs: opened.mtimeMs,
    ctimeMs: opened.ctimeMs
  };
}

export const MANIFEST_COHORTS = ["panel24", "lme60", "locomo60"] as const;

export interface ManifestQaItem {
  readonly question_id: string;
  readonly cohort: string;
  readonly question: string;
  readonly gold_answer: string;
  readonly question_date: string;
  readonly question_type: string;
  readonly is_abstention: boolean;
  readonly category?: string | number;
  readonly interpretation_clock?: string;
  readonly snapshot_path?: string;
  readonly workspace_id?: string;
  readonly run_id?: string;
  readonly chain_config_path?: string;
  readonly config?: Record<string, unknown>;
}

export function parseManifestItemsFromText(args: ManifestQaArgs, text: string): ManifestQaItem[] {
  const parsed = JSON.parse(text) as unknown;
  const record = asPublicRecord(parsed);
  if (record === undefined) throw new AlayaError("VALIDATION", "manifest must be a JSON object");
  const selected = new Set(args.cohorts ?? presentCohorts(record));
  const items = collectCohortItems(record, selected);
  const filtered = args.questionIds === undefined
    ? items
    : items.filter((item) => args.questionIds!.includes(item.question_id));
  return args.limit === undefined ? filtered : filtered.slice(0, args.limit);
}

export function loadManifestItems(args: ManifestQaArgs): ManifestQaItem[] {
  const { text } = readAdmittedRegularUtf8File(args.manifest, "manifest");
  return parseManifestItemsFromText(args, text);
}

function presentCohorts(record: Record<string, unknown>): string[] {
  const named = MANIFEST_COHORTS.filter((cohort) => record[cohort] !== undefined);
  if (named.length > 0) return named;
  if (Array.isArray(record.items)) return ["items"];
  throw new AlayaError("VALIDATION", "manifest has no panel24, lme60, locomo60, or items");
}

function collectCohortItems(
  record: Record<string, unknown>,
  selected: ReadonlySet<string>
): ManifestQaItem[] {
  const items: ManifestQaItem[] = [];
  for (const cohort of selected) {
    if (cohort === "items") {
      items.push(...readItemList(record.items, "items"));
      continue;
    }
    items.push(...readItemList(cohortValue(record[cohort]), cohort));
  }
  return items;
}

function cohortValue(value: unknown): unknown {
  const record = asPublicRecord(value);
  if (record !== undefined && Array.isArray(record.items)) return record.items;
  return value;
}

function readItemList(value: unknown, cohort: string): ManifestQaItem[] {
  if (!Array.isArray(value)) throw new AlayaError("VALIDATION", `manifest cohort '${cohort}' is not an item list`);
  return value.map((item, index) => parseItem(item, cohort, index));
}

function parseItem(value: unknown, cohort: string, index: number): ManifestQaItem {
  const record = asPublicRecord(value);
  if (record === undefined) throw new AlayaError("VALIDATION", `${cohort}[${index}] is not an object`);
  const question = asString(record.question);
  if (question === undefined) throw new AlayaError("VALIDATION", `${cohort}[${index}] missing question`);
  const questionId = asString(record.question_id) ?? `${cohort}-${index + 1}`;
  const isAbstention = record.is_abstention === true || isAbstentionQuestionId(questionId);
  const rawGold = asGoldAnswer(record.gold_answer) ?? asGoldAnswer(record.answer);
  if (!isAbstention && (rawGold === undefined || rawGold.trim().length === 0)) {
    throw new AlayaError("VALIDATION", `${cohort}[${index}] (${questionId}) missing gold_answer for answerable question`);
  }
  const config = asPublicRecord(record.config) ?? asPublicRecord(record.chain_config);
  const workspaceId = asString(record.workspace_id) ?? asString(config?.workspace_id);
  return {
    question_id: questionId,
    cohort,
    question,
    gold_answer: rawGold ?? "The conversation does not provide sufficient information to answer this question.",
    question_date: asString(record.question_date) ?? asString(record.interpretation_clock) ?? "",
    question_type: asString(record.question_type) ?? "open-qa",
    is_abstention: isAbstention,
    ...(record.category === undefined ? {} : { category: record.category as string | number }),
    ...(asString(record.interpretation_clock) === undefined
      ? {}
      : { interpretation_clock: asString(record.interpretation_clock) }),
    ...(snapshotPathOf(record, config) === undefined ? {} : { snapshot_path: snapshotPathOf(record, config) }),
    ...(workspaceId === undefined ? {} : { workspace_id: workspaceId }),
    ...(asString(record.run_id) === undefined ? {} : { run_id: asString(record.run_id) }),
    ...(asString(record.chain_config_path) === undefined
      ? {}
      : { chain_config_path: asString(record.chain_config_path)! }),
    ...(config === undefined ? {} : { config })
  };
}

function snapshotPathOf(
  record: Record<string, unknown>,
  config: Record<string, unknown> | undefined
): string | undefined {
  return asString(record.snapshot_path) ?? asString(config?.snapshot_path);
}

function asGoldAnswer(value: unknown): string | undefined {
  if (typeof value === "string") return value.trim().length > 0 ? value : undefined;
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : undefined;
  if (typeof value === "boolean") return String(value);
  return undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}
