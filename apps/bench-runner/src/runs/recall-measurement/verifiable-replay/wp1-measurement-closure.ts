import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AlayaError } from "@do-soul/alaya-protocol";
import {
  C50_CACHE_COUNT,
  HISTORICAL_467_ABS_COUNT,
  HISTORICAL_467_ANSWERABLE_COUNT,
  HISTORICAL_467_COUNT,
  LME_S_ABSTENTION_COUNT,
  LME_S_ANSWERABLE_COUNT,
  LME_S_QUESTION_COUNT,
  LOCOMO_BAD_ANNOTATION_COUNT,
  LOCOMO_GOLD_ZERO_COUNT,
  LOCOMO_QA_COUNT,
  LOCOMO_RETRIEVAL_COUNT,
  NON_SCORED_ABS_COUNT,
  UNCACHED_ANSWERABLE_COUNT,
  lmeAccounting,
  locomoAccounting,
  reconcileLme500,
  reconcileLocomo1986,
  type LmeScoreRow
} from "./cohort-reconciliation.js";
import { historicalCoverage, joinHistoricalRun } from "./historical-records.js";
import {
  classifyCf2CausalProvenance,
  rescoreHistoricalPrediction,
  type HistoricalPrediction,
  type HistoricalRescoreRow
} from "./historical-rescore.js";

export const WP1_HISTORICAL_ALAYA_ROOT = resolve(fileURLToPath(new URL("../../../../../../", import.meta.url)));
export const WP1_MEASUREMENT_CLOSURE_REL = ".do-it/bench-runs/openai-gpt-4o-mini/c54-wp1-measurement-closure";
export const WP1_READER_ANSWER_COUNT = 18;
export const WP1_SELECTOR_ONLY_COUNT = 8;

export type Wp1ClosurePaths = {
  readonly alayaRoot: string;
  readonly worktreeRoot: string;
  readonly outputDir: string;
};

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

function readJsonl(path: string): unknown[] {
  return readFileSync(path, "utf8").split("\n").filter((line) => line.length > 0).map((line) => JSON.parse(line));
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function writeJsonl(path: string, rows: readonly unknown[]): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`);
}

export function loadCohortQuestionIds(worktreeRoot: string) {
  const dir = join(worktreeRoot, "docs/bench-history/datasets");
  const readIds = (name: string) => (readJson(join(dir, name)) as { question_ids: string[] }).question_ids;
  return {
    o100: readIds("longmemeval_s.stratified-100.v1.json"),
    dev2: readIds("longmemeval_s.dev2-288.v1.json"),
    heldout: readIds("longmemeval_s.heldout-100.v1.json")
  };
}

export function loadLmeQuestionIds(datasetPath: string): string[] {
  return (readJson(datasetPath) as { question_id: string }[]).map((row) => row.question_id);
}

function asScoreRow(raw: unknown): LmeScoreRow {
  const row = raw as LmeScoreRow;
  return {
    question_id: row.question_id, question_type: row.question_type, arm: row.arm, scored: row.scored, gold: row.gold,
    status: row.status, msg5: row.msg5, msg10: row.msg10, b2048: row.b2048, b4096: row.b4096, b8192: row.b8192,
    root5: row.root5, root10: row.root10, read5: row.read5, read10: row.read10, read_gold: row.read_gold
  };
}

export function loadD23Scores(alayaRoot: string): LmeScoreRow[] {
  const base = join(alayaRoot, ".do-it/bench-runs/source-delivery/quantile-pareto-delta-d23-01");
  return ["cand-o100", "cand-dev2", "cand-heldout"].flatMap((cohort) =>
    readJsonl(join(base, cohort, "scores.jsonl")).map(asScoreRow)
  );
}

function loadD23ArchivedAggregates(alayaRoot: string) {
  const summary = readJson(join(alayaRoot, ".do-it/bench-runs/source-delivery/quantile-pareto-delta-d23-01/summary.json")) as {
    raw: { combined_467: Record<string, unknown>; heldout_95: Record<string, unknown> };
  };
  const pick = (block: Record<string, unknown>, key: string) => block[key] ?? null;
  return {
    granularity: "archived_cohort_aggregate_only" as const,
    combined_467: {
      page1: pick(summary.raw.combined_467, "page1"),
      page1_complete: pick(summary.raw.combined_467, "page1_complete"),
      R16: pick(summary.raw.combined_467, "R16"),
      R32: pick(summary.raw.combined_467, "R32")
    },
    heldout_95: {
      page1: pick(summary.raw.heldout_95, "page1"),
      page1_complete: pick(summary.raw.heldout_95, "page1_complete"),
      R16: pick(summary.raw.heldout_95, "R16"),
      R32: pick(summary.raw.heldout_95, "R32")
    }
  };
}

function loadLocomoConversations(alayaRoot: string) {
  return readJson(join(alayaRoot, "apps/bench-runner/data/locomo/locomo10.json")) as {
    sample_id: string;
    qa: { category: unknown; evidence: unknown }[];
    conversation: unknown;
  }[];
}

export function loadHistoricalPredictions(alayaRoot: string): HistoricalPrediction[] {
  const exp2Root = join(alayaRoot, ".do-it/bench-runs/openai-gpt-4o-mini/c54-stage2b-exp2");
  const cf2Root = join(alayaRoot, ".do-it/bench-runs/openai-gpt-4o-mini/c54-cf2-complete-go");
  return [
    ...joinHistoricalRun({
      run: "c54-stage2b-exp2",
      stage: "2b",
      summary: readJson(join(exp2Root, "summary.json")),
      artifacts: readJsonl(join(exp2Root, "artifacts.jsonl"))
    }),
    ...joinHistoricalRun({
      run: "c54-cf2-complete-go",
      stage: "3",
      summary: readJson(join(cf2Root, "summary.json")),
      artifacts: readJsonl(join(cf2Root, "artifacts.jsonl"))
    })
  ];
}

function metricLine(label: string, metric: { n: number; any: number; all: number }): string {
  return `| ${label} | ${metric.any}/${metric.n} | ${metric.all}/${metric.n} |`;
}

function locomoTable(
  title: string,
  cells: Record<string, { total_qa: number; retrieval_annotated: number; gold_zero: number; bad_annotation: number }>
): string[] {
  return [
    `### ${title}`,
    "",
    "| Key | total_qa | retrieval_annotated | gold_zero | bad_annotation |",
    "| --- | --- | --- | --- | --- |",
    ...Object.entries(cells).map(([key, cell]) =>
      `| ${key} | ${cell.total_qa} | ${cell.retrieval_annotated} | ${cell.gold_zero} | ${cell.bad_annotation} |`
    ),
    ""
  ];
}

function renderLme(input: {
  readonly lme: ReturnType<typeof lmeAccounting>;
  readonly d23: ReturnType<typeof reconcileLme500>["d23"];
  readonly archived: ReturnType<typeof loadD23ArchivedAggregates>;
}): string[] {
  const d23 = input.d23.overall;
  const uncont = input.d23.uncont5;
  return [
    "## LongMemEval-S 500", "",
    "| Stratum | Count |", "| --- | --- |",
    `| Total | ${input.lme.total} |`, `| Answerable | ${input.lme.answerable} |`,
    `| Abstention (\`_abs\`) | ${input.lme.abstention} |`, `| C50 cache | ${input.lme.c50_488} |`,
    `| Historical 467 | ${input.lme.historical_467} |`,
    `| 467 answerable | ${input.lme.historical_467_answerable} |`,
    `| 467 abstention | ${input.lme.historical_467_abs} |`,
    `| Uncached answerable | ${input.lme.uncached_answerable} |`,
    `| Non-scored \`_abs\` | ${input.lme.non_scored_abs} |`,
    `| D23 join scored | ${input.lme.d23_join.scored} |`,
    `| D23 join zero_gold | ${input.lme.d23_join.zero_gold} |`,
    `| D23 join missing | ${input.lme.d23_join.missing} |`,
    `| D23 join failed | ${input.lme.d23_join.failed} |`, "",
    "Uncached answerable IDs: `" + input.lme.uncached_ids.join("` , `") + "`", "",
    "Non-scored `_abs` IDs: `" + input.lme.non_scored_abs_ids.join("` , `") + "`", "",
    "## D23 retrieval re-aggregation", "",
    "| Slice | Any msg5 | All msg5 |", "| --- | --- | --- |",
    metricLine("Continuation mixed 467", d23.mixed_467.msg5),
    metricLine("Continuation answerable 458", d23.answerable_458.msg5),
    metricLine("Continuation abstention 9", d23.abstention_9.msg5),
    metricLine("uncont5 mixed 467", uncont.mixed_467.msg5),
    metricLine("uncont5 answerable 458", uncont.answerable_458.msg5),
    metricLine("uncont5 abstention 9", uncont.abstention_9.msg5), "",
    `Archived page1/R32 granularity: \`${input.archived.granularity}\`.`, ""
  ];
}

function renderLocomo(locomo: ReturnType<typeof locomoAccounting>): string[] {
  return [
    "## LoCoMo-10 1,986", "",
    "| Stratum | Count |", "| --- | --- |",
    `| Total QA | ${locomo.total} |`, `| Retrieval-annotated | ${locomo.retrieval_annotated} |`,
    `| gold_zero | ${locomo.gold_zero} |`, `| Bad/malformed evidence | ${locomo.bad_annotation} |`, "",
    ...locomoTable("Per conversation", locomo.by_sample),
    ...locomoTable("Per category", locomo.by_category),
    "gold_zero: `" + locomo.gold_zero_ids.join("` , `") + "`", "",
    "Bad annotations: `" + locomo.bad_annotation_ids.join("` , `") + "`", ""
  ];
}

function renderHistorical(input: {
  readonly rescores: readonly HistoricalRescoreRow[];
  readonly coverage: ReturnType<typeof historicalCoverage>;
  readonly provenance: ReturnType<typeof classifyCf2CausalProvenance>;
}): string[] {
  const oscar = input.rescores.find((row) => row.oscar_four_pets_false_positive_rejected);
  return [
    "## Historical re-score", "",
    `| Coverage | ${input.coverage.reader_answers} reader answers / ${input.coverage.selector_only} selector-only |`, "",
    "| Run | Stage | Case | Arm | Kind | Legacy saved | Legacy | Structured | Oscar/4 rejected |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...input.rescores.map((row) =>
      `| ${row.run} | ${row.stage} | ${row.case_id} | ${row.arm} | ${row.record_kind} | ${row.legacy_saved} | ${row.legacy?.correct ?? "n/a"} | ${row.isolated?.structured_set_count_verdict ?? row.unavailable_reason} | ${row.oscar_four_pets_false_positive_rejected} |`
    ), "",
    oscar
      ? "CF2 pet consumed (Oscar / 4 pets) is a legacy true that the structured scorer now rejects."
      : "Oscar/4 false positive was not observed in the saved consumed arms.", "",
    "## CF2 causal provenance (read-only)", "",
    `- Stage 3: \`${input.provenance.stage_3}\``,
    `- Stage 4: \`${input.provenance.stage_4.classification}\` on ${input.provenance.stage_4.arms.join(" and ")}`,
    ...input.provenance.stage_4.hits.slice(0, 12).map((hit) => `- L${hit.line} \`${hit.marker}\`: ${hit.excerpt}`), ""
  ];
}

function renderReport(input: {
  readonly lme: ReturnType<typeof lmeAccounting>;
  readonly locomo: ReturnType<typeof locomoAccounting>;
  readonly d23: ReturnType<typeof reconcileLme500>["d23"];
  readonly archived: ReturnType<typeof loadD23ArchivedAggregates>;
  readonly rescores: readonly HistoricalRescoreRow[];
  readonly coverage: ReturnType<typeof historicalCoverage>;
  readonly provenance: ReturnType<typeof classifyCf2CausalProvenance>;
}): string {
  return [
    "# WP1 Measurement Closure",
    "",
    "Offline `$0` audit. Original EXP2/CF2/D23 files were not overwritten.",
    "",
    ...renderLme(input),
    ...renderLocomo(input.locomo),
    ...renderHistorical(input)
  ].join("\n");
}

export function emitWp1MeasurementClosure(paths: Wp1ClosurePaths) {
  const cohorts = loadCohortQuestionIds(paths.worktreeRoot);
  const datasetPath = join(paths.alayaRoot, "apps/bench-runner/data/longmemeval/longmemeval_s.json");
  const lme = reconcileLme500({
    datasetQuestionIds: loadLmeQuestionIds(datasetPath),
    o100: cohorts.o100, dev2: cohorts.dev2, heldout: cohorts.heldout,
    scores: loadD23Scores(paths.alayaRoot)
  });
  const locomo = reconcileLocomo1986({ conversations: loadLocomoConversations(paths.alayaRoot) });
  const lmeCounts = lmeAccounting(lme.rows);
  const locomoCounts = locomoAccounting(locomo.rows);
  if (lmeCounts.total !== LME_S_QUESTION_COUNT || locomoCounts.total !== LOCOMO_QA_COUNT) {
    throw new AlayaError("NOT_REPLAYABLE", "cohort manifests are not fully accounted");
  }
  const predictions = loadHistoricalPredictions(paths.alayaRoot);
  const coverage = historicalCoverage(predictions);
  if (coverage.reader_answers !== WP1_READER_ANSWER_COUNT || coverage.selector_only !== WP1_SELECTOR_ONLY_COUNT) {
    throw new AlayaError("NOT_REPLAYABLE",
      `historical coverage ${coverage.reader_answers}/${coverage.selector_only} is not 18/8`);
  }
  const rescores = predictions.map(rescoreHistoricalPrediction);
  const provenance = classifyCf2CausalProvenance(readFileSync(join(paths.alayaRoot,
    ".do-it/bench-runs/openai-gpt-4o-mini/c54-cf2-complete-go/run_cf2i_go.mjs"), "utf8"));
  const archived = loadD23ArchivedAggregates(paths.alayaRoot);
  writeJsonl(join(paths.outputDir, "lme500_reconciled_manifest.jsonl"), lme.rows);
  writeJsonl(join(paths.outputDir, "locomo1986_reconciled_manifest.jsonl"), locomo.rows);
  writeJson(join(paths.outputDir, "summary.json"), {
    contract: "c54-wp1-measurement-closure-v1", spent_usd: 0, api_calls: 0,
    original_files_overwritten: false,
    lme: { expected: {
      total: LME_S_QUESTION_COUNT, answerable: LME_S_ANSWERABLE_COUNT, abstention: LME_S_ABSTENTION_COUNT,
      c50_488: C50_CACHE_COUNT, historical_467: HISTORICAL_467_COUNT,
      historical_467_answerable: HISTORICAL_467_ANSWERABLE_COUNT, historical_467_abs: HISTORICAL_467_ABS_COUNT,
      uncached_answerable: UNCACHED_ANSWERABLE_COUNT, non_scored_abs: NON_SCORED_ABS_COUNT
    }, observed: lmeCounts, d23: lme.d23, archived_aggregates: archived },
    locomo: { expected: {
      total: LOCOMO_QA_COUNT, retrieval_annotated: LOCOMO_RETRIEVAL_COUNT,
      gold_zero: LOCOMO_GOLD_ZERO_COUNT, bad_annotation: LOCOMO_BAD_ANNOTATION_COUNT
    }, observed: locomoCounts },
    historical_coverage: coverage
  });
  writeJson(join(paths.outputDir, "historical_rescore_audit.json"), {
    contract: "c54-wp1-historical-rescore-v1", spent_usd: 0, api_calls: 0,
    original_files_overwritten: false, cases: rescores, cf2_causal_provenance: provenance,
    coverage
  });
  mkdirSync(paths.outputDir, { recursive: true });
  writeFileSync(join(paths.outputDir, "WP1_MEASUREMENT_CLOSURE_REPORT.md"),
    renderReport({ lme: lmeCounts, locomo: locomoCounts, d23: lme.d23, archived, rescores, coverage, provenance }));
  return { lme: lmeCounts, locomo: locomoCounts, d23: lme.d23, archived, rescores, coverage, provenance };
}
