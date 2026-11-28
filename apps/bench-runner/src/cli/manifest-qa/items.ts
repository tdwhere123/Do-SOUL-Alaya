import { closeSync, constants as fsConstants, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { AlayaError } from "@do-soul/alaya-protocol";
import { asPublicRecord } from "../../runs/qa/qa-public-recall.js";
import { isAbstentionQuestionId } from "../../diagnostics/abstention.js";
import type { ManifestQaArgs } from "./args.js";
import { assertNotHeldOut } from "./held-out.js";

export function readAdmittedRegularUtf8File(rawPath: string, label: string): Readonly<{ realPath: string; text: string }> {
  assertNotHeldOut(rawPath);
  const rawEntry = lstatSync(rawPath, { throwIfNoEntry: false });
  if (rawEntry?.isSymbolicLink() === true) {
    throw new AlayaError("CONFLICT", `refusing symlink target for ${label}: ${rawPath}`);
  }
  if (rawEntry !== undefined && !rawEntry.isDirectory() && rawEntry.nlink > 1) {
    throw new AlayaError("CONFLICT", `refusing hard-linked target for ${label}: ${rawPath}`);
  }
  let realPath: string;
  try {
    realPath = realpathSync(rawPath);
  } catch {
    throw new AlayaError("VALIDATION", `missing or unreadable ${label}: ${rawPath}`);
  }
  assertNotHeldOut(realPath);
  const fd = openSync(realPath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) {
      throw new AlayaError("VALIDATION", `${label} is not a regular file: ${realPath}`);
    }
    if (st.nlink > 1) {
      throw new AlayaError("CONFLICT", `refusing hard-linked target for ${label}: ${realPath}`);
    }
    return { realPath, text: readFileSync(fd, "utf8") };
  } finally {
    closeSync(fd);
  }
}

export function admitExistingRegularInputFile(rawPath: string, label: string): string {
  assertNotHeldOut(rawPath);
  const rawEntry = lstatSync(rawPath, { throwIfNoEntry: false });
  if (rawEntry?.isSymbolicLink() === true) {
    throw new AlayaError("CONFLICT", `refusing symlink target for ${label}: ${rawPath}`);
  }
  if (rawEntry !== undefined && !rawEntry.isDirectory() && rawEntry.nlink > 1) {
    throw new AlayaError("CONFLICT", `refusing hard-linked target for ${label}: ${rawPath}`);
  }
  let realPath: string;
  try {
    realPath = realpathSync(rawPath);
  } catch {
    throw new AlayaError("VALIDATION", `missing or unreadable ${label}: ${rawPath}`);
  }
  assertNotHeldOut(realPath);
  const fd = openSync(realPath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) {
      throw new AlayaError("VALIDATION", `${label} is not a regular file: ${realPath}`);
    }
    if (st.nlink > 1) {
      throw new AlayaError("CONFLICT", `refusing hard-linked target for ${label}: ${realPath}`);
    }
    return realPath;
  } finally {
    closeSync(fd);
  }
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

export function loadManifestItems(args: ManifestQaArgs): ManifestQaItem[] {
  const { text } = readAdmittedRegularUtf8File(args.manifest, "manifest");
  const parsed = JSON.parse(text) as unknown;
  const record = asPublicRecord(parsed);
  if (record === undefined) throw new Error("manifest must be a JSON object");
  const selected = new Set(args.cohorts ?? presentCohorts(record));
  const items = collectCohortItems(record, selected);
  const filtered = args.questionIds === undefined
    ? items
    : items.filter((item) => args.questionIds!.includes(item.question_id));
  return args.limit === undefined ? filtered : filtered.slice(0, args.limit);
}

function presentCohorts(record: Record<string, unknown>): string[] {
  const named = MANIFEST_COHORTS.filter((cohort) => record[cohort] !== undefined);
  if (named.length > 0) return named;
  if (Array.isArray(record.items)) return ["items"];
  throw new Error("manifest has no panel24, lme60, locomo60, or items");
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
  if (!Array.isArray(value)) throw new Error(`manifest cohort '${cohort}' is not an item list`);
  return value.map((item, index) => parseItem(item, cohort, index));
}

function parseItem(value: unknown, cohort: string, index: number): ManifestQaItem {
  const record = asPublicRecord(value);
  if (record === undefined) throw new Error(`${cohort}[${index}] is not an object`);
  const question = asString(record.question);
  if (question === undefined) throw new Error(`${cohort}[${index}] missing question`);
  const questionId = asString(record.question_id) ?? `${cohort}-${index + 1}`;
  const config = asPublicRecord(record.config) ?? asPublicRecord(record.chain_config);
  const workspaceId = asString(record.workspace_id) ?? asString(config?.workspace_id);
  return {
    question_id: questionId,
    cohort,
    question,
    gold_answer: asString(record.gold_answer) ?? asString(record.answer) ?? "",
    question_date: asString(record.question_date) ?? asString(record.interpretation_clock) ?? "",
    question_type: asString(record.question_type) ?? "open-qa",
    is_abstention: record.is_abstention === true || isAbstentionQuestionId(questionId),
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

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}
