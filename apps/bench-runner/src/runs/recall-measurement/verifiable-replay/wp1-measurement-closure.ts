import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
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
import {
  classifyCf2CausalProvenance,
  DINNER_CASE_ID,
  PET_CASE_ID,
  TANK_CASE_ID,
  rescoreHistoricalPrediction,
  type HistoricalPrediction,
  type HistoricalRescoreRow
} from "./historical-rescore.js";

export const WP1_HISTORICAL_ALAYA_ROOT = "/home/tdwhere/vibe/Do-SOUL-Alaya";
export const WP1_MEASUREMENT_CLOSURE_REL = ".do-it/bench-runs/openai-gpt-4o-mini/c54-wp1-measurement-closure";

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
  const readIds = (name: string) => {
    const parsed = readJson(join(dir, name)) as { question_ids: string[] };
    return parsed.question_ids;
  };
  return {
    o100: readIds("longmemeval_s.stratified-100.v1.json"),
    dev2: readIds("longmemeval_s.dev2-288.v1.json"),
    heldout: readIds("longmemeval_s.heldout-100.v1.json")
  };
}

export function loadLmeQuestionIds(datasetPath: string): string[] {
  const parsed = readJson(datasetPath) as { question_id: string }[];
  return parsed.map((row) => row.question_id);
}

function asScoreRow(raw: unknown): LmeScoreRow {
  const row = raw as LmeScoreRow;
  return {
    question_id: row.question_id, question_type: row.question_type, arm: row.arm, scored: row.scored, gold: row.gold,
    msg5: row.msg5, msg10: row.msg10, b2048: row.b2048, b4096: row.b4096, b8192: row.b8192
  };
}

export function loadD23Scores(alayaRoot: string): LmeScoreRow[] {
  const base = join(alayaRoot, ".do-it/bench-runs/source-delivery/quantile-pareto-delta-d23-01");
  return ["cand-o100", "cand-dev2", "cand-heldout"].flatMap((cohort) =>
    readJsonl(join(base, cohort, "scores.jsonl")).map(asScoreRow)
  );
}

export function loadLocomoConversations(alayaRoot: string) {
  return readJson(join(alayaRoot, "apps/bench-runner/data/locomo/locomo10.json")) as {
    sample_id: string;
    qa: { category: unknown; evidence: unknown }[];
  }[];
}

export function loadLocomoFlags(alayaRoot: string) {
  const ledger = readJson(join(alayaRoot, ".do-it/bench-runs/openai-gpt-4o-mini/c54-loss-ledger/summary.json")) as {
    locomo10: {
      gold_zero_ids: string[];
      missing_evidence: { question_id: string; missing: string[] }[];
    };
  };
  return {
    goldZeroIds: ledger.locomo10.gold_zero_ids,
    badAnnotations: ledger.locomo10.missing_evidence.map((row) => ({
      question_id: row.question_id, missing: row.missing
    }))
  };
}

function stringAt(value: unknown, path: readonly string[]): string | null {
  let current: unknown = value;
  for (const key of path) {
    if (current === null || typeof current !== "object") return null;
    current = (current as Record<string, unknown>)[key];
  }
  return typeof current === "string" ? current : null;
}

export function loadHistoricalPredictions(alayaRoot: string): HistoricalPrediction[] {
  const exp2 = readJson(join(alayaRoot, ".do-it/bench-runs/openai-gpt-4o-mini/c54-stage2b-exp2/summary.json"));
  const cf2 = readJson(join(alayaRoot, ".do-it/bench-runs/openai-gpt-4o-mini/c54-cf2-complete-go/summary.json"));
  const consumed = (run: HistoricalPrediction["run"], summary: unknown, caseId: string, arm: string, path: readonly string[]): HistoricalPrediction => {
    const prediction = stringAt(summary, path);
    return {
      run, case_id: caseId, arm, prediction, prediction_available: prediction !== null,
      unavailable_reason: prediction === null ? "prediction_not_saved" : undefined
    };
  };
  return [
    consumed("c54-stage2b-exp2", exp2, PET_CASE_ID, "natural_consumed", ["answers", PET_CASE_ID, "natural_consumed"]),
    consumed("c54-stage2b-exp2", exp2, TANK_CASE_ID, "natural_consumed", ["answers", TANK_CASE_ID, "natural_consumed"]),
    consumed("c54-stage2b-exp2", exp2, DINNER_CASE_ID, "natural_consumed", ["answers", DINNER_CASE_ID, "natural_consumed"]),
    consumed("c54-cf2-complete-go", cf2, PET_CASE_ID, "natural_grounded_consumed",
      ["answers", PET_CASE_ID, "natural_grounded_consumed"]),
    consumed("c54-cf2-complete-go", cf2, TANK_CASE_ID, "natural_grounded_consumed",
      ["answers", TANK_CASE_ID, "natural_grounded_consumed"]),
    consumed("c54-cf2-complete-go", cf2, DINNER_CASE_ID, "gap_guided_reader",
      ["stage4", "arm_gap_guided", "reader", "answer"])
  ];
}

function metricLine(label: string, metric: { n: number; any: number; all: number }): string {
  return `| ${label} | ${metric.any}/${metric.n} | ${metric.all}/${metric.n} |`;
}

function renderReport(input: {
  readonly lme: ReturnType<typeof lmeAccounting>;
  readonly locomo: ReturnType<typeof locomoAccounting>;
  readonly d23: ReturnType<typeof reconcileLme500>["d23"];
  readonly rescores: readonly HistoricalRescoreRow[];
  readonly provenance: ReturnType<typeof classifyCf2CausalProvenance>;
}): string {
  const oscar = input.rescores.find((row) => row.oscar_four_pets_false_positive_rejected);
  const d23 = input.d23.overall;
  return [
    "# WP1 Measurement Closure",
    "",
    "Offline `$0` audit. Original EXP2/CF2/D23 files were not overwritten.",
    "",
    "## LongMemEval-S 500",
    "",
    "| Stratum | Count |",
    "| --- | --- |",
    `| Total | ${input.lme.total} |`,
    `| Answerable | ${input.lme.answerable} |`,
    `| Abstention (\`_abs\`) | ${input.lme.abstention} |`,
    `| C50 cache | ${input.lme.c50_488} |`,
    `| Historical 467 | ${input.lme.historical_467} |`,
    `| 467 answerable | ${input.lme.historical_467_answerable} |`,
    `| 467 abstention | ${input.lme.historical_467_abs} |`,
    `| Uncached answerable | ${input.lme.uncached_answerable} |`,
    `| Non-scored \`_abs\` | ${input.lme.non_scored_abs} |`,
    "",
    "Uncached answerable IDs: `" + input.lme.uncached_ids.join("`, `") + "`",
    "",
    "Non-scored `_abs` IDs: `" + input.lme.non_scored_abs_ids.join("`, `") + "`",
    "",
    "## D23 retrieval re-aggregation (`time+end-continuation`)",
    "",
    "| Slice | Any msg5 | All msg5 |",
    "| --- | --- | --- |",
    metricLine("Mixed 467", d23.mixed_467.msg5),
    metricLine("Answerable 458", d23.answerable_458.msg5),
    metricLine("Abstention 9", d23.abstention_9.msg5),
    "",
    "## LoCoMo-10 1,986",
    "",
    "| Stratum | Count |",
    "| --- | --- |",
    `| Total QA | ${input.locomo.total} |`,
    `| Retrieval-annotated | ${input.locomo.retrieval_annotated} |`,
    `| gold_zero | ${input.locomo.gold_zero} |`,
    `| Bad/malformed evidence | ${input.locomo.bad_annotation} |`,
    "",
    "gold_zero: `" + input.locomo.gold_zero_ids.join("`, `") + "`",
    "",
    "Bad annotations: `" + input.locomo.bad_annotation_ids.join("`, `") + "`",
    "",
    "## Historical re-score",
    "",
    "| Run | Case | Arm | Legacy | Structured | Oscar/4 rejected |",
    "| --- | --- | --- | --- | --- | --- |",
    ...input.rescores.map((row) =>
      `| ${row.run} | ${row.case_id} | ${row.arm} | ${row.legacy?.correct ?? "n/a"} | ${row.isolated?.structured_set_count_verdict ?? row.unavailable_reason} | ${row.oscar_four_pets_false_positive_rejected} |`
    ),
    "",
    oscar
      ? "CF2 pet `natural_grounded_consumed` (Oscar / 4 pets) is a legacy true that the structured scorer now rejects."
      : "Oscar/4 false positive was not observed in the saved consumed arms.",
    "",
    "## CF2 causal provenance (read-only)",
    "",
    `- Stage 3: \`${input.provenance.stage_3}\``,
    `- Stage 4: \`${input.provenance.stage_4}\``,
    ...Object.entries(input.provenance.citations).map(([needle, cite]) =>
      `- \`${needle}\` in \`${cite.file}\`: ${cite.occurrences} occurrence(s)`
    ),
    ""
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
  const locomoFlags = loadLocomoFlags(paths.alayaRoot);
  const locomo = reconcileLocomo1986({
    conversations: loadLocomoConversations(paths.alayaRoot),
    goldZeroIds: locomoFlags.goldZeroIds,
    badAnnotations: locomoFlags.badAnnotations
  });
  const lmeCounts = lmeAccounting(lme.rows);
  const locomoCounts = locomoAccounting(locomo.rows);
  if (lmeCounts.total !== LME_S_QUESTION_COUNT || locomoCounts.total !== LOCOMO_QA_COUNT) {
    throw new AlayaError("NOT_REPLAYABLE", "cohort manifests are not fully accounted");
  }
  const rescores = loadHistoricalPredictions(paths.alayaRoot).map(rescoreHistoricalPrediction);
  const provenance = classifyCf2CausalProvenance(readFileSync(join(paths.alayaRoot,
    ".do-it/bench-runs/openai-gpt-4o-mini/c54-cf2-complete-go/run_cf2i_go.mjs"), "utf8"));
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
    }, observed: lmeCounts, d23: lme.d23 },
    locomo: { expected: {
      total: LOCOMO_QA_COUNT, retrieval_annotated: LOCOMO_RETRIEVAL_COUNT,
      gold_zero: LOCOMO_GOLD_ZERO_COUNT, bad_annotation: LOCOMO_BAD_ANNOTATION_COUNT
    }, observed: locomoCounts }
  });
  writeJson(join(paths.outputDir, "historical_rescore_audit.json"), {
    contract: "c54-wp1-historical-rescore-v1", spent_usd: 0, api_calls: 0,
    original_files_overwritten: false, cases: rescores, cf2_causal_provenance: provenance
  });
  mkdirSync(paths.outputDir, { recursive: true });
  writeFileSync(join(paths.outputDir, "WP1_MEASUREMENT_CLOSURE_REPORT.md"),
    renderReport({ lme: lmeCounts, locomo: locomoCounts, d23: lme.d23, rescores, provenance }));
  return { lme: lmeCounts, locomo: locomoCounts, d23: lme.d23, rescores, provenance };
}
