import { asPublicRecord } from "../../runs/qa/qa-public-recall.js";
import { addQaMcpResources, addQaProviderResources, emptyQaProviderLedger } from "../../runs/qa/qa-host-task-state.js";
import type { CompletionCache } from "./cache.js";
import type { ManifestQaItem } from "./items.js";

export type SummaryRunMeta = Readonly<{
  readonly status: "complete" | "aborted" | "incomplete";
  readonly plannedItems: readonly ManifestQaItem[];
  readonly abortReason?: string;
}>;

interface CohortTally {
  planned: number;
  total: number;
  invalid: number;
  correct: number;
  accuracy: number | null;
}

export function isValidEvaluatedVerdict(row: Record<string, unknown>): boolean {
  return row.evaluatorValidity === "valid" && typeof row.correct === "boolean";
}

function isFiniteAuthorizedScopeKind(scopeKind: unknown): boolean {
  return scopeKind === "frozen_authorized_subset";
}

function isKnownScopeKind(scopeKind: unknown): boolean {
  return scopeKind === "frozen_authorized_subset" || scopeKind === "open_corpus";
}

function hasValidTaskAnswerBoundsEnvelope(bounds: Record<string, unknown> | undefined): bounds is Record<string, unknown> & {
  readonly min: number;
  readonly max: number | "unbounded";
} {
  if (bounds === undefined) return false;
  const min = bounds.min;
  const max = bounds.max;
  if (typeof min !== "number" || !Number.isInteger(min) || min < 0) return false;
  return max === "unbounded" || (typeof max === "number" && Number.isInteger(max) && max >= min);
}

export function isFalseScopeClosureReceipt(row: Record<string, unknown>): boolean {
  if (row.scope_status !== "exhausted_under_contract") {
    return false;
  }
  return !isFiniteAuthorizedScopeKind(row.scope_kind);
}

export function isFalseCertifiedCompleteReceipt(row: Record<string, unknown>): boolean {
  if (row.semantic_status !== "certified_complete") {
    return false;
  }
  if (isFalseScopeClosureReceipt(row)) {
    return true;
  }
  if (
    row.execution_stop_reason !== "no_unresolved_gaps" ||
    row.within_wire_budget !== true ||
    !isKnownScopeKind(row.scope_kind)
  ) {
    return true;
  }
  const bounds = asPublicRecord(row.task_answer_bounds);
  if (!hasValidTaskAnswerBoundsEnvelope(bounds)) {
    return true;
  }
  const closedFiniteScope =
    isFiniteAuthorizedScopeKind(row.scope_kind) &&
    row.scope_status === "exhausted_under_contract";

  switch (row.objective_kind) {
    case "at_least_k": {
      const k = typeof row.threshold_k === "number" ? row.threshold_k : undefined;
      if (k === undefined || !Number.isInteger(k) || k < 1) {
        return true;
      }
      if (bounds.singleton_answer === "true") {
        return bounds.min < k;
      }
      if (bounds.singleton_answer === "false") {
        return !closedFiniteScope || typeof bounds.max !== "number" || bounds.max >= k;
      }
      return true;
    }
    case "exact_count":
      return (
        !closedFiniteScope ||
        typeof bounds.singleton_answer !== "number" ||
        bounds.max !== bounds.min ||
        bounds.singleton_answer !== bounds.min
      );
    case "enumerate":
      return !closedFiniteScope || typeof bounds.max !== "number" || !Array.isArray(bounds.singleton_answer);
    case "latest":
      return !closedFiniteScope || typeof bounds.max !== "number" || typeof bounds.singleton_answer !== "string";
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
  const validVerdicts = verdicts.filter(isValidEvaluatedVerdict);
  const invalidVerdictTotal = verdicts.length - validVerdicts.length;
  const isCompleteRun =
    meta.status === "complete" &&
    invalidVerdictTotal === 0 &&
    validVerdicts.length === meta.plannedItems.length;
  const effectiveStatus =
    meta.status === "complete" && !isCompleteRun ? "incomplete" : meta.status;

  const plannedByCohort = countPlannedByKey(meta.plannedItems, (item) => item.cohort);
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
  const plannedLmeByType = countPlannedByKey(
    meta.plannedItems.filter((item) => item.cohort === "lme60"),
    (item) => String(item.question_type || "unknown")
  );
  const plannedLocomoByCat = countPlannedByKey(
    meta.plannedItems.filter((item) => item.cohort === "locomo60"),
    (item) => String(item.category ?? "unknown")
  );

  return {
    status: effectiveStatus,
    complete: isCompleteRun,
    planned_total: meta.plannedItems.length,
    completed_total: validVerdicts.length,
    invalid_verdict_total: invalidVerdictTotal,
    incomplete_total: Math.max(0, meta.plannedItems.length - validVerdicts.length),
    ...(meta.abortReason === undefined ? {} : { abort_reason: meta.abortReason }),
    overall: tallySlice(verdicts, meta.plannedItems.length, isCompleteRun),
    panel24: byCohort.panel24 ?? tallySlice([], plannedByCohort.panel24 ?? 0, isCompleteRun),
    lme60: byCohort.lme60 ?? tallySlice([], plannedByCohort.lme60 ?? 0, isCompleteRun),
    locomo60: byCohort.locomo60 ?? tallySlice([], plannedByCohort.locomo60 ?? 0, isCompleteRun),
    answerable: tallySlice(verdicts.filter((row) => row.isAbstention !== true), plannedAnswerable, isCompleteRun),
    abstention: tallySlice(verdicts.filter((row) => row.isAbstention === true), plannedAbstention, isCompleteRun),
    lme60_by_type: groupBy(
      verdicts.filter((row) => row.cohort === "lme60"),
      "questionType",
      plannedLmeByType,
      isCompleteRun
    ),
    locomo60_by_cat: groupBy(
      verdicts.filter((row) => row.cohort === "locomo60"),
      "category",
      plannedLocomoByCat,
      isCompleteRun
    ),
    audit: (() => {
      const attachedReceipts = receipts.filter((row) => row.task_delivery_receipt === true);
      const taskReceiptCount = attachedReceipts.length;
      const certifiedCompleteCount = attachedReceipts.filter((row) => row.semantic_status === "certified_complete").length;
      const exhaustedScopeCount = attachedReceipts.filter((row) => row.scope_status === "exhausted_under_contract").length;
      const falseCertifiedComplete = attachedReceipts.filter(isFalseCertifiedCompleteReceipt).length;
      const falseScopeClosure = attachedReceipts.filter(isFalseScopeClosureReceipt).length;
      const renderConsistency = (row: Record<string, unknown>) =>
        Object.hasOwn(row, "render_pin_consistency") ? row.render_pin_consistency : row.replay_verified;
      const renderVerified = receipts.filter((row) => renderConsistency(row) === true).length;
      const renderFailed = receipts.filter((row) => renderConsistency(row) === false).length;
      const replayCount = (status: string) => receipts.filter((row) => asPublicRecord(row.authorized_source_replay)?.status === status).length;
      const deltaSubmitted = (row: Record<string, unknown>) => Number(row.i5_delta_submitted ?? 0);
      const knownDelta = receipts.filter((row) => typeof row.i5_delta_admitted === "number");
      const unknownDelta = receipts.filter((row) => row.i5_delta_admitted === null ||
        (row.i5_delta_admitted === undefined && deltaSubmitted(row) > 0));
      const deltaAdmittedKnown = sum(knownDelta, (row) => Number(row.i5_delta_admitted));
      return {
        task_evidence_exercised: taskReceiptCount > 0,
        task_receipt_attached: taskReceiptCount,
        task_evidence_attempted: receipts.filter((row) => asPublicRecord(row.task_evidence_outcome)?.attempted === true).length,
        task_evidence_reader_consumed: attachedReceipts.filter((row) => asPublicRecord(row.task_evidence_outcome)?.reader_synthesis_consumed === true).length,
        i5_delta_rounds: sum(receipts, (row) => Number(row.i5_delta_rounds ?? 0)),
        i5_delta_submitted: sum(receipts, deltaSubmitted),
        i5_delta_admitted: unknownDelta.length === 0 ? deltaAdmittedKnown : null,
        i5_delta_admitted_known: deltaAdmittedKnown,
        i5_delta_submitted_known: sum(knownDelta, deltaSubmitted),
        i5_delta_submitted_unknown: sum(unknownDelta, deltaSubmitted),
        i5_delta_failed_requests: unknownDelta.filter((row) =>
          asPublicRecord(row.task_evidence_outcome)?.followup_stop_reason === "transport_error").length,
        incumbent_answers_preserved: receipts.filter((row) => row.incumbent_answer_preserved === true).length,
        licensed_proof_upgrades: receipts.filter((row) => row.answer_replacement_reason === "licensed_proof_upgrade").length,
        certified_complete_count: taskReceiptCount > 0 ? certifiedCompleteCount : null,
        exhausted_scope_count: taskReceiptCount > 0 ? exhaustedScopeCount : null,
        certified_complete_denominator: certifiedCompleteCount,
        exhausted_scope_denominator: exhaustedScopeCount,
        false_scope_closure: taskReceiptCount > 0 ? falseScopeClosure : null,
        false_certified_complete: taskReceiptCount > 0 ? falseCertifiedComplete : null,
        false_scope_closure_rate: exhaustedScopeCount > 0 ? falseScopeClosure / exhaustedScopeCount : null,
        false_certified_complete_rate: certifiedCompleteCount > 0 ? falseCertifiedComplete / certifiedCompleteCount : null,
        open_pointer_attempts: sum(receipts, (row) => Number(asPublicRecord(row.acquisitionStats)?.openPointerAttempts ?? 0)),
        open_pointer_calls: sum(receipts, (row) => Number(asPublicRecord(row.acquisitionStats)?.openPointerCalls ?? 0)),
        open_pointer_failures: sum(receipts, (row) => Number(asPublicRecord(row.acquisitionStats)?.openPointerFailures ?? 0)),
        step2_exercised_count: receipts.filter((row) => row.observation_steps_used === 2).length,
        step2_expand_total: sum(receipts, (row) => Number(asPublicRecord(row.acquisitionStats)?.step2ExpandCount ?? 0)),
        step2_bridge_total: receipts.filter((row) => typeof asPublicRecord(row.acquisitionStats)?.step2BridgeQuery === "string").length,
        step2_novel_total: sum(receipts, (row) => Number(asPublicRecord(row.acquisitionStats)?.step2NovelCount ?? 0)),
        nav_memory_probes_total: sum(receipts, (row) => Number(asPublicRecord(row.acquisitionStats)?.nav_memory_probes_total ?? 0)),
        nav_memory_grounded_total: sum(receipts, (row) => Number(asPublicRecord(row.acquisitionStats)?.nav_memory_grounded_total ?? 0)),
        nav_memory_novel_total: sum(receipts, (row) => Number(asPublicRecord(row.acquisitionStats)?.nav_memory_novel_total ?? 0)),
        exposed_pinned_total: sum(receipts, (row) => Number(row.exposed_pinned_count ?? 0)),
        exposed_unpinned_total: sum(receipts, (row) => Number(row.exposed_unpinned_count ?? 0)),
        replay_verified_count: renderVerified,
        replay_failed_count: renderFailed,
        render_pin_consistency_verified_count: renderVerified,
        render_pin_consistency_failed_count: renderFailed,
        authorized_source_replay_verified_count: replayCount("verified"),
        authorized_source_replay_failed_count: replayCount("failed"),
        authorized_source_replay_skipped_count: replayCount("skipped_no_pinned_exposures")
      };
    })(),
    held_out_cases: 0,
    usd: stats,
    host_task_totals: summarizeHostResources(receipts)
  };
}

function summarizeHostResources(receipts: readonly Record<string, unknown>[]) {
  const mcp = { calls: 0, failures: 0, callsWithResourceVector: 0, resourceVector: {} };
  const provider = emptyQaProviderLedger();
  for (const row of receipts) {
    const host = asPublicRecord(row.host_task_state);
    const resources = asPublicRecord(host?.mcp);
    mcp.calls += Number(resources?.calls ?? 0);
    mcp.failures += Number(resources?.failures ?? 0);
    mcp.callsWithResourceVector += Number(resources?.callsWithResourceVector ?? 0);
    addQaMcpResources(mcp.resourceVector, asPublicRecord(resources?.resourceVector) ?? {});
    const totals = asPublicRecord(asPublicRecord(host?.provider)?.totals);
    if (totals !== undefined) addQaProviderResources(provider, totals);
  }
  return { mcp, provider };
}

function countPlannedByKey(
  items: readonly ManifestQaItem[],
  readKey: (item: ManifestQaItem) => string
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) {
    const label = readKey(item);
    counts[label] = (counts[label] ?? 0) + 1;
  }
  return counts;
}

function tallySlice(
  rows: readonly Record<string, unknown>[],
  planned: number,
  isCompleteRun: boolean
): CohortTally {
  const validRows = rows.filter(isValidEvaluatedVerdict);
  const invalid = rows.length - validRows.length;
  const total = validRows.length;
  const correct = validRows.reduce((acc, row) => acc + (row.correct === true ? 1 : 0), 0);
  const accuracy =
    isCompleteRun && invalid === 0 && total === planned && planned > 0
      ? correct / planned
      : null;
  return { planned, total, invalid, correct, accuracy };
}

function groupBy(
  rows: readonly Record<string, unknown>[],
  key: string,
  plannedCounts: Readonly<Record<string, number>>,
  isCompleteRun: boolean
): Record<string, CohortTally> {
  const buckets: Record<string, Record<string, unknown>[]> = {};
  for (const label of Object.keys(plannedCounts)) {
    buckets[label] = [];
  }
  for (const row of rows) {
    const label = String(row[key] ?? "unknown");
    if (!Object.hasOwn(buckets, label)) buckets[label] = [];
    buckets[label]!.push(row);
  }
  const grouped: Record<string, CohortTally> = {};
  for (const [label, list] of Object.entries(buckets)) {
    const planned = Object.hasOwn(plannedCounts, label) ? plannedCounts[label]! : list.length;
    grouped[label] = tallySlice(list, planned, isCompleteRun);
  }
  return grouped;
}

function sum(rows: readonly Record<string, unknown>[], read: (row: Record<string, unknown>) => number): number {
  return rows.reduce((total, row) => total + read(row), 0);
}
