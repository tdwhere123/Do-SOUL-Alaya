import type { SoulMemorySearchResponse } from "@do-soul/alaya-protocol";
import type { StatementSessionRoot } from "@do-soul/alaya-storage";
import { percentile } from "../../../runs/kpi/recall-eval-aggregates.js";
import { clipDeliveredSlotsByBudget, spanIsCoveredByIntervals } from "../../../runs/longmemeval-semantic/recall-visibility-diagnostics.js";
import { ORDINARY_VISIBILITY_BYTE_BUDGETS } from "../../../runs/recall-measurement/ordinary/ordinary-byte-visibility.js";
import { endContinuationReading } from "../../../runs/recall-measurement/ordinary/ordinary-end-continuation.js";
import { ORDINARY_RECALL_OBSERVED_SLOT_TARGET, type OrdinaryRecallQueryRow } from "../../../runs/recall-measurement/ordinary/ordinary-entry-contract.js";
import type { LocomoQa } from "../dataset.js";

type Interval = OrdinaryRecallQueryRow["source_intervals"][number];
type Hits = Readonly<{ any: boolean; all: boolean }>;
const METRICS = ["msg5", "msg10", "b2048", "b4096", "b8192", "uncont5", "page1", "page1_complete", "R16", "R32"] as const;
type Metric = typeof METRICS[number];

export function scoreLocomoRetrieval(qa: LocomoQa, row: OrdinaryRecallQueryRow,
  roots: ReadonlyMap<string, StatementSessionRoot>) {
  const gold = [...new Set(qa.evidence)];
  const found = gold.flatMap(id => {
    const root = roots.get(id);
    return root === undefined ? [] : [root];
  });
  const first = row.pages[0];
  const page = first?.observation === "observed" ? first.output : null;
  const metrics = Object.fromEntries(METRICS.map(metric => [metric, null])) as Record<Metric, Hits | null>;
  if (gold.length > 0 && page !== null) {
    const evaluate = (ids: ReadonlySet<string>) => {
      const n = found.filter(root => ids.has(root.root_id)).length;
      return { any: n > 0, all: n === gold.length };
    };
    const delivered = (intervals: readonly Interval[], slots: number = ORDINARY_RECALL_OBSERVED_SLOT_TARGET, bytes = Infinity) =>
      evaluate(completeMessages(found, intervals.filter(interval => interval.slot_index < slots), bytes));
    const base = row.source_intervals;
    const ends = new Map([...roots.values()].map(root => [root.root_id, [root.occurrences[0]!.utf8_span[1]]]));
    const read = row.end_continuation === undefined ? base :
      endContinuationReading(base, row.end_continuation, id => ends.get(id) ?? []).intervals;
    metrics.msg5 = delivered(read, 5);
    metrics.msg10 = delivered(read);
    metrics.uncont5 = delivered(base, 5);
    for (const budget of ORDINARY_VISIBILITY_BYTE_BUDGETS) {
      metrics[`b${budget}`] = delivered(read, ORDINARY_RECALL_OBSERVED_SLOT_TARGET, budget);
    }
    const lists = membership(page);
    metrics.page1 = evaluate(lists.page1);
    metrics.page1_complete = delivered(first!.source_intervals, Infinity);
    metrics.R16 = evaluate(lists.R16);
    metrics.R32 = evaluate(lists.R32);
  }
  return { category: qa.category, gold_status: gold.length === 0 ? "gold_zero" as const : "gold_evidence" as const,
    evidence: gold, missing_dia_ids: gold.filter(id => !roots.has(id)), recall_status: row.status,
    stop_cause: row.stop_cause, end_continuation: row.end_continuation === undefined ? null : {
      cut_slots: row.end_continuation.cut_slots, completed_slots: row.end_continuation.completed_slots,
      payload_calls: row.end_continuation.payload_calls, issues: row.end_continuation.issues
    },
    first_page_ms: page === null ? null : first?.client_elapsed_ms ?? null, metrics };
}

function membership(page: SoulMemorySearchResponse) {
  const ids = page.results.flatMap(({ target }) => target.kind === "source_evidence" ? [target.root_id] : []);
  const lines = page.member_index ?? [];
  return { page1: new Set(ids),
    R16: new Set([...ids, ...lines.filter(line => line.in_pool).map(line => line.root_id)]),
    R32: new Set([...ids, ...lines.map(line => line.root_id)]) };
}

function completeMessages(gold: readonly StatementSessionRoot[], intervals: readonly Interval[], budget: number) {
  const slots = intervals.flatMap(({ slot_index, target, span }) =>
    target.kind === "source_evidence" && span !== null ? [{ slot: slot_index, target, span }] : []);
  const visible = clipDeliveredSlotsByBudget(slots, budget);
  return new Set(gold.flatMap(root => {
    const [start, end] = root.occurrences[0]!.utf8_span;
    const target = { workspace_id: root.workspace_id, root_kind: "source_record" as const, root_id: root.root_id,
      source_version: root.source_version, content_digest: root.content_digest };
    return spanIsCoveredByIntervals(visible, { target, start, end, source_id: root.source_id,
      session_index: 0, message_index: 0 }) ? [root.root_id] : [];
  }));
}

type Score = ReturnType<typeof scoreLocomoRetrieval>;
export function aggregateLocomoRetrieval(rows: readonly Score[]) {
  const categories = [1, 2, 3, 4, 5].map(category => [`cat_${category}`, rows.filter(row => row.category === category)] as const);
  return Object.fromEntries([...categories, ["cat_1_4", rows.filter(row => row.category < 5)] as const, ["full", rows] as const]
    .map(([name, group]) => [name, summarize(group)]));
}

function summarize(rows: readonly Score[]) {
  const retrieval = rows.filter(row => row.gold_status !== "gold_zero");
  const elapsed = rows.flatMap(row => row.first_page_ms === null ? [] : [row.first_page_ms]);
  return {
    qa_n: rows.length, retrieval_n: retrieval.length, gold_zero_n: rows.length - retrieval.length,
    missing_evidence_n: retrieval.filter(row => row.missing_dia_ids.length > 0).length,
    complete_n: rows.filter(row => row.recall_status === "complete").length,
    partial_n: rows.filter(row => row.recall_status === "partial").length,
    unavailable_n: rows.filter(row => row.recall_status !== "complete" && row.recall_status !== "partial").length,
    warm_first_page_ms: { n: elapsed.length, p50: elapsed.length === 0 ? null : percentile(elapsed, 50),
      p95: elapsed.length === 0 ? null : percentile(elapsed, 95) },
    metrics: Object.fromEntries(METRICS.map(metric => [metric, { n: retrieval.length,
      observed: retrieval.filter(row => row.metrics[metric] !== null).length,
      any: retrieval.filter(row => row.metrics[metric]?.any).length, all: retrieval.filter(row => row.metrics[metric]?.all).length }]))
  };
}
