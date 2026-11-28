import { asPublicRecord } from "../../runs/qa/qa-public-recall.js";
import type { CompletionCache } from "./cache.js";
import type { ManifestQaItem } from "./items.js";

export type SummaryRunMeta = Readonly<{
  readonly status: "complete" | "aborted";
  readonly plannedItems: readonly ManifestQaItem[];
  readonly abortReason?: string;
}>;

interface CohortTally {
  planned: number;
  total: number;
  correct: number;
  accuracy: number | null;
}

function isFiniteAuthorizedScopeKind(scopeKind: unknown): boolean {
  return scopeKind === "frozen_authorized_subset";
}

function isKnownScopeKind(scopeKind: unknown): boolean {
  return scopeKind === "frozen_authorized_subset" || scopeKind === "open_corpus";
}

export function isFalseScopeClosureReceipt(row: Record<string, unknown>): boolean {
  if (row.scope_status !== "exhausted_under_contract") {
    return false;
  }
  return !isFiniteAuthorizedScopeKind(row.scope_kind);
}

export function isFalseCertifiedCompleteReceipt(row: Record<string, unknown>): boolean {
  if (isFalseScopeClosureReceipt(row)) {
    return true;
  }
  if (row.semantic_status !== "certified_complete") {
    return false;
  }
  if (
    row.execution_stop_reason !== "no_unresolved_gaps" ||
    row.within_wire_budget !== true ||
    !isKnownScopeKind(row.scope_kind)
  ) {
    return true;
  }
  const bounds = asPublicRecord(row.task_answer_bounds);
  const closedFiniteScope =
    isFiniteAuthorizedScopeKind(row.scope_kind) &&
    row.scope_status === "exhausted_under_contract";

  switch (row.objective_kind) {
    case "at_least_k": {
      const k = typeof row.threshold_k === "number" ? row.threshold_k : undefined;
      const min = typeof bounds?.min === "number" ? bounds.min : undefined;
      const max = bounds?.max;
      if (k === undefined || !Number.isInteger(k) || k < 1 || min === undefined) {
        return true;
      }
      if (bounds?.singleton_answer === "true") {
        return min < k;
      }
      if (bounds?.singleton_answer === "false") {
        return !closedFiniteScope || typeof max !== "number" || max >= k;
      }
      return true;
    }
    case "exact_count":
      return (
        !closedFiniteScope ||
        typeof bounds?.singleton_answer !== "number" ||
        typeof bounds.min !== "number" ||
        bounds.max !== bounds.min ||
        bounds.singleton_answer !== bounds.min
      );
    case "enumerate":
      return !closedFiniteScope || !Array.isArray(bounds?.singleton_answer);
    case "latest":
      return !closedFiniteScope || typeof bounds?.singleton_answer !== "string";
    case "open_qa":
    default:
      return true;
  }
}

export function buildSummary(
  verdicts: readonly Record<string, unknown>[],
  receipts: readonly Record<string, unknown>[],
  stats: CompletionCache["stats"],
  meta: SummaryRunMeta
) {
  const isCompleteRun = meta.status === "complete" && verdicts.length === meta.plannedItems.length;
  const plannedByCohort = countPlannedByCohort(meta.plannedItems);
  const byCohort: Record<string, CohortTally> = {};
  for (const [cohort, plannedCount] of Object.entries(plannedByCohort)) {
    const cohortRows = verdicts.filter((row) => String(row.cohort ?? "items") === cohort);
    byCohort[cohort] = tallySlice(cohortRows, plannedCount, isCompleteRun);
  }
  for (const row of verdicts) {
    const cohort = String(row.cohort ?? "items");
    if (!Object.hasOwn(byCohort, cohort)) {
      const cohortRows = verdicts.filter((r) => String(r.cohort ?? "items") === cohort);
      byCohort[cohort] = tallySlice(cohortRows, cohortRows.length, isCompleteRun);
    }
  }
  const plannedAnswerable = meta.plannedItems.filter((item) => !item.is_abstention).length;
  const plannedAbstention = meta.plannedItems.filter((item) => item.is_abstention).length;
  return {
    status: meta.status,
    complete: isCompleteRun,
    planned_total: meta.plannedItems.length,
    completed_total: verdicts.length,
    incomplete_total: Math.max(0, meta.plannedItems.length - verdicts.length),
    ...(meta.abortReason === undefined ? {} : { abort_reason: meta.abortReason }),
    overall: tallySlice(verdicts, meta.plannedItems.length, isCompleteRun),
    panel24: byCohort.panel24 ?? tallySlice([], plannedByCohort.panel24 ?? 0, isCompleteRun),
    lme60: byCohort.lme60 ?? tallySlice([], plannedByCohort.lme60 ?? 0, isCompleteRun),
    locomo60: byCohort.locomo60 ?? tallySlice([], plannedByCohort.locomo60 ?? 0, isCompleteRun),
    answerable: tallySlice(verdicts.filter((row) => row.isAbstention !== true), plannedAnswerable, isCompleteRun),
    abstention: tallySlice(verdicts.filter((row) => row.isAbstention === true), plannedAbstention, isCompleteRun),
    lme60_by_type: groupBy(verdicts.filter((row) => row.cohort === "lme60"), "questionType", isCompleteRun),
    locomo60_by_cat: groupBy(verdicts.filter((row) => row.cohort === "locomo60"), "category", isCompleteRun),
    audit: {
      task_receipt_attached: receipts.filter((row) => row.task_delivery_receipt === true).length,
      certified_complete_count: receipts.filter((row) => row.semantic_status === "certified_complete").length,
      exhausted_scope_count: receipts.filter((row) => row.scope_status === "exhausted_under_contract").length,
      admitted_mentions: sum(receipts, (row) => Number(asPublicRecord(row.groundingStats)?.admittedMentions ?? 0)),
      rejected_mentions: sum(receipts, (row) => Number(asPublicRecord(row.groundingStats)?.rejectedMentions ?? 0)),
      false_scope_closure: receipts.filter(isFalseScopeClosureReceipt).length,
      false_certified_complete: receipts.filter(isFalseCertifiedCompleteReceipt).length
    },
    held_out_cases: 0,
    usd: stats
  };
}

function countPlannedByCohort(items: readonly ManifestQaItem[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) {
    counts[item.cohort] = (counts[item.cohort] ?? 0) + 1;
  }
  return counts;
}

function tallySlice(
  rows: readonly Record<string, unknown>[],
  planned: number,
  isCompleteRun: boolean
): CohortTally {
  const total = rows.length;
  const correct = rows.reduce((acc, row) => acc + (row.correct === true ? 1 : 0), 0);
  const accuracy = isCompleteRun && total === planned && planned > 0 ? correct / planned : null;
  return { planned, total, correct, accuracy };
}

function groupBy(
  rows: readonly Record<string, unknown>[],
  key: string,
  isCompleteRun: boolean
): Record<string, CohortTally> {
  const buckets: Record<string, Record<string, unknown>[]> = {};
  for (const row of rows) {
    const label = String(row[key] ?? "unknown");
    if (!Object.hasOwn(buckets, label)) buckets[label] = [];
    buckets[label]!.push(row);
  }
  const grouped: Record<string, CohortTally> = {};
  for (const [label, list] of Object.entries(buckets)) {
    grouped[label] = tallySlice(list, list.length, isCompleteRun);
  }
  return grouped;
}

function sum(rows: readonly Record<string, unknown>[], read: (row: Record<string, unknown>) => number): number {
  return rows.reduce((total, row) => total + read(row), 0);
}
