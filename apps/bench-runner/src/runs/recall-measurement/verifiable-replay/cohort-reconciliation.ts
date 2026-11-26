import { AlayaError } from "@do-soul/alaya-protocol";

export const LME_S_QUESTION_COUNT = 500;
export const LME_S_ANSWERABLE_COUNT = 470;
export const LME_S_ABSTENTION_COUNT = 30;
export const C50_CACHE_COUNT = 488;
export const HISTORICAL_467_COUNT = 467;
export const HISTORICAL_467_ANSWERABLE_COUNT = 458;
export const HISTORICAL_467_ABS_COUNT = 9;
export const UNCACHED_ANSWERABLE_COUNT = 12;
export const NON_SCORED_ABS_COUNT = 21;
export const LOCOMO_QA_COUNT = 1986;
export const LOCOMO_RETRIEVAL_COUNT = 1982;
export const LOCOMO_GOLD_ZERO_COUNT = 4;
export const LOCOMO_BAD_ANNOTATION_COUNT = 5;
export const D23_RETRIEVAL_ARM = "time+end-continuation";
export const D23_UNCONT_ARM = "time";

export type LmeCohort = "o100" | "dev2" | "heldout" | "uncached";
export type AnyAllMetric = { readonly n: number; readonly any: number; readonly all: number };
export type D23MetricName = "msg5" | "msg10" | "b2048" | "b4096" | "b8192";
export type D23JoinStatus = "scored" | "zero_gold" | "missing" | "failed";

export type LmeScoreRow = {
  readonly question_id: string;
  readonly question_type?: string;
  readonly arm: string;
  readonly scored: boolean;
  readonly gold: number;
  readonly status?: string;
  readonly msg5: { readonly any: boolean; readonly all: boolean };
  readonly msg10: { readonly any: boolean; readonly all: boolean };
  readonly b2048: { readonly any: boolean; readonly all: boolean };
  readonly b4096: { readonly any: boolean; readonly all: boolean };
  readonly b8192: { readonly any: boolean; readonly all: boolean };
  readonly root5?: { readonly any: boolean; readonly all: boolean };
  readonly root10?: { readonly any: boolean; readonly all: boolean };
  readonly read5?: { readonly any: boolean; readonly all: boolean };
  readonly read10?: { readonly any: boolean; readonly all: boolean };
  readonly read_gold?: unknown;
};

export type LmeReconciledRow = {
  readonly question_id: string;
  readonly question_type: string | null;
  readonly status: "answerable" | "abstention";
  readonly cohort: LmeCohort;
  readonly d23_join: D23JoinStatus;
  readonly in_c50_488_cache: boolean;
  readonly in_historical_467: boolean;
  readonly historical_467_partition: "answerable" | "abstention" | "not_in_467";
  readonly uncached_reason: "absent_from_c50_488_cache" | null;
  readonly non_scored_abs_reason: "gold_zero_abstention_not_in_retrieval_denominator" | null;
  readonly continuation_msg5: { readonly any: boolean; readonly all: boolean } | null;
  readonly uncont5_msg5: { readonly any: boolean; readonly all: boolean } | null;
  readonly root5: { readonly any: boolean; readonly all: boolean } | null;
  readonly root10: { readonly any: boolean; readonly all: boolean } | null;
  readonly read5: { readonly any: boolean; readonly all: boolean } | null;
  readonly read10: { readonly any: boolean; readonly all: boolean } | null;
  readonly read_gold: unknown;
};

export type LocomoReconciledRow = {
  readonly question_id: string;
  readonly sample_id: string;
  readonly qa_index_1based: number;
  readonly category: 1 | 2 | 3 | 4 | 5;
  readonly status: "retrieval_annotated" | "gold_zero";
  readonly gold_zero: boolean;
  readonly bad_annotation: boolean;
  readonly bad_annotation_missing: readonly string[] | null;
};

export type D23SplitMetrics = {
  readonly arm: typeof D23_RETRIEVAL_ARM | typeof D23_UNCONT_ARM;
  readonly mixed_467: Record<D23MetricName, AnyAllMetric>;
  readonly answerable_458: Record<D23MetricName, AnyAllMetric>;
  readonly abstention_9: Record<D23MetricName, AnyAllMetric>;
};

export type LocomoBreakdownCell = {
  readonly total_qa: number;
  readonly retrieval_annotated: number;
  readonly gold_zero: number;
  readonly bad_annotation: number;
};

const METRICS: readonly D23MetricName[] = ["msg5", "msg10", "b2048", "b4096", "b8192"];

export function isAbstentionId(questionId: string): boolean {
  return questionId.endsWith("_abs");
}

export function aggregateAnyAll(rows: readonly LmeScoreRow[]): Record<D23MetricName, AnyAllMetric> {
  const out = {} as Record<D23MetricName, AnyAllMetric>;
  for (const name of METRICS) {
    out[name] = {
      n: rows.length,
      any: rows.filter((row) => row[name].any).length,
      all: rows.filter((row) => row[name].all).length
    };
  }
  return out;
}

function cohortOf(questionId: string, cohorts: {
  readonly o100: ReadonlySet<string>;
  readonly dev2: ReadonlySet<string>;
  readonly heldout: ReadonlySet<string>;
}): LmeCohort {
  if (cohorts.o100.has(questionId)) return "o100";
  if (cohorts.dev2.has(questionId)) return "dev2";
  if (cohorts.heldout.has(questionId)) return "heldout";
  return "uncached";
}

function failJoin(message: string): never {
  throw new AlayaError("NOT_REPLAYABLE", message);
}

export function validateLme500Join(input: {
  readonly datasetQuestionIds: readonly string[];
  readonly o100: readonly string[];
  readonly dev2: readonly string[];
  readonly heldout: readonly string[];
  readonly scores: readonly LmeScoreRow[];
}): void {
  const dataset = new Set(input.datasetQuestionIds);
  if (dataset.size !== input.datasetQuestionIds.length) failJoin("duplicate dataset question ids");
  if (dataset.size !== LME_S_QUESTION_COUNT) failJoin("dataset is not 500 questions");
  const seen = new Set<string>();
  for (const id of [...input.o100, ...input.dev2, ...input.heldout]) {
    if (!dataset.has(id)) failJoin(`foreign cohort id ${id}`);
    if (seen.has(id)) failJoin(`overlapping cohort id ${id}`);
    seen.add(id);
  }
  if (seen.size !== C50_CACHE_COUNT) failJoin("o100/dev2/heldout are not a disjoint 488 cache");
  validateScoreArm(input.scores, D23_RETRIEVAL_ARM, dataset);
  validateScoreArm(input.scores, D23_UNCONT_ARM, dataset);
}

function validateScoreArm(
  scores: readonly LmeScoreRow[],
  arm: string,
  dataset: ReadonlySet<string>
): void {
  const scoredIds = new Set<string>();
  for (const row of scores) {
    if (row.arm !== arm) continue;
    if (!dataset.has(row.question_id)) failJoin(`foreign score id ${row.question_id} (${arm})`);
    if (scoredIds.has(row.question_id)) failJoin(`duplicate score id ${row.question_id} (${arm})`);
    scoredIds.add(row.question_id);
  }
}

function joinStatus(score: LmeScoreRow | undefined): D23JoinStatus {
  if (score === undefined) return "missing";
  if (score.status !== undefined && score.status !== "complete") return "failed";
  if (score.gold === 0) return "zero_gold";
  if (score.scored === true) return "scored";
  return "failed";
}

function indexArm(scores: readonly LmeScoreRow[], arm: string): Map<string, LmeScoreRow> {
  const out = new Map<string, LmeScoreRow>();
  for (const row of scores) {
    if (row.arm === arm) out.set(row.question_id, row);
  }
  return out;
}

export function reconcileLme500(input: {
  readonly datasetQuestionIds: readonly string[];
  readonly o100: readonly string[];
  readonly dev2: readonly string[];
  readonly heldout: readonly string[];
  readonly scores: readonly LmeScoreRow[];
}): {
  readonly rows: readonly LmeReconciledRow[];
  readonly d23: {
    readonly overall: D23SplitMetrics;
    readonly uncont5: D23SplitMetrics;
    readonly by_cohort: { readonly o100: D23SplitMetrics; readonly dev2: D23SplitMetrics; readonly heldout: D23SplitMetrics };
  };
} {
  validateLme500Join(input);
  const o100 = new Set(input.o100);
  const dev2 = new Set(input.dev2);
  const heldout = new Set(input.heldout);
  const continuation = indexArm(input.scores, D23_RETRIEVAL_ARM);
  const uncont = indexArm(input.scores, D23_UNCONT_ARM);
  const rows = input.datasetQuestionIds.map((questionId) => {
    const score = continuation.get(questionId);
    const time = uncont.get(questionId);
    const abstention = isAbstentionId(questionId);
    const cohort = cohortOf(questionId, { o100, dev2, heldout });
    const inCache = cohort !== "uncached";
    const in467 = score?.scored === true;
    const partition = !in467 ? "not_in_467" as const : abstention ? "abstention" as const : "answerable" as const;
    return {
      question_id: questionId,
      question_type: score?.question_type ?? time?.question_type ?? null,
      status: abstention ? "abstention" as const : "answerable" as const,
      cohort,
      d23_join: joinStatus(score),
      in_c50_488_cache: inCache,
      in_historical_467: in467,
      historical_467_partition: partition,
      uncached_reason: !inCache && !abstention ? "absent_from_c50_488_cache" as const : null,
      non_scored_abs_reason: abstention && inCache && !in467
        ? "gold_zero_abstention_not_in_retrieval_denominator" as const
        : null,
      continuation_msg5: score === undefined ? null : { any: score.msg5.any, all: score.msg5.all },
      uncont5_msg5: time === undefined ? null : { any: time.msg5.any, all: time.msg5.all },
      root5: score?.root5 ?? time?.root5 ?? null,
      root10: score?.root10 ?? time?.root10 ?? null,
      read5: score?.read5 ?? time?.read5 ?? null,
      read10: score?.read10 ?? time?.read10 ?? null,
      read_gold: score?.read_gold ?? time?.read_gold ?? null
    };
  });
  return { rows, d23: splitD23(input.scores, { o100, dev2, heldout }) };
}

function splitOne(rows: readonly LmeScoreRow[], arm: D23SplitMetrics["arm"]): D23SplitMetrics {
  const mixed = rows.filter((row) => row.scored);
  return {
    arm,
    mixed_467: aggregateAnyAll(mixed),
    answerable_458: aggregateAnyAll(mixed.filter((row) => !isAbstentionId(row.question_id))),
    abstention_9: aggregateAnyAll(mixed.filter((row) => isAbstentionId(row.question_id)))
  };
}

function splitD23(scores: readonly LmeScoreRow[], cohorts: {
  readonly o100: ReadonlySet<string>;
  readonly dev2: ReadonlySet<string>;
  readonly heldout: ReadonlySet<string>;
}): {
  readonly overall: D23SplitMetrics;
  readonly uncont5: D23SplitMetrics;
  readonly by_cohort: { readonly o100: D23SplitMetrics; readonly dev2: D23SplitMetrics; readonly heldout: D23SplitMetrics };
} {
  const continuation = scores.filter((row) => row.arm === D23_RETRIEVAL_ARM);
  const time = scores.filter((row) => row.arm === D23_UNCONT_ARM);
  const inCohort = (set: ReadonlySet<string>) => continuation.filter((row) => set.has(row.question_id));
  return {
    overall: splitOne(continuation, D23_RETRIEVAL_ARM),
    uncont5: splitOne(time, D23_UNCONT_ARM),
    by_cohort: {
      o100: splitOne(inCohort(cohorts.o100), D23_RETRIEVAL_ARM),
      dev2: splitOne(inCohort(cohorts.dev2), D23_RETRIEVAL_ARM),
      heldout: splitOne(inCohort(cohorts.heldout), D23_RETRIEVAL_ARM)
    }
  };
}

export function locomoDiaIds(conversation: unknown): ReadonlySet<string> {
  const ids = new Set<string>();
  if (conversation === null || typeof conversation !== "object") return ids;
  for (const [key, value] of Object.entries(conversation as Record<string, unknown>)) {
    if (!key.startsWith("session_") || key.endsWith("date_time") || !Array.isArray(value)) continue;
    for (const turn of value) {
      if (turn !== null && typeof turn === "object" && "dia_id" in turn) {
        const diaId = (turn as { dia_id: unknown }).dia_id;
        if (typeof diaId === "string") ids.add(diaId);
      }
    }
  }
  return ids;
}

export function evidenceTokens(evidence: unknown): readonly string[] {
  if (!Array.isArray(evidence)) return [];
  const tokens: string[] = [];
  for (const item of evidence) {
    if (typeof item !== "string") continue;
    for (const token of item.split(/[;,\s]+/u)) {
      const trimmed = token.trim();
      if (trimmed.length > 0) tokens.push(trimmed);
    }
  }
  return tokens;
}

export function reconcileLocomo1986(input: {
  readonly conversations: readonly {
    readonly sample_id: string;
    readonly qa: readonly { readonly category: unknown; readonly evidence: unknown }[];
    readonly conversation?: unknown;
  }[];
}): { readonly rows: readonly LocomoReconciledRow[] } {
  const rows: LocomoReconciledRow[] = [];
  for (const conversation of input.conversations) {
    const diaIds = locomoDiaIds(conversation.conversation);
    conversation.qa.forEach((item, index) => {
      const qaIndex = index + 1;
      const tokens = evidenceTokens(item.evidence);
      const missing = tokens.filter((token) => !diaIds.has(token));
      const isZero = tokens.length === 0;
      rows.push({
        question_id: `${conversation.sample_id}:${qaIndex}`,
        sample_id: conversation.sample_id,
        qa_index_1based: qaIndex,
        category: Number(item.category) as 1 | 2 | 3 | 4 | 5,
        status: isZero ? "gold_zero" : "retrieval_annotated",
        gold_zero: isZero,
        bad_annotation: !isZero && missing.length > 0,
        bad_annotation_missing: !isZero && missing.length > 0 ? missing : null
      });
    });
  }
  return { rows };
}

function breakdown(rows: readonly LocomoReconciledRow[]): LocomoBreakdownCell {
  return {
    total_qa: rows.length,
    retrieval_annotated: rows.filter((row) => row.status === "retrieval_annotated").length,
    gold_zero: rows.filter((row) => row.gold_zero).length,
    bad_annotation: rows.filter((row) => row.bad_annotation).length
  };
}

export function lmeAccounting(rows: readonly LmeReconciledRow[]) {
  return {
    total: rows.length,
    answerable: rows.filter((row) => row.status === "answerable").length,
    abstention: rows.filter((row) => row.status === "abstention").length,
    c50_488: rows.filter((row) => row.in_c50_488_cache).length,
    historical_467: rows.filter((row) => row.in_historical_467).length,
    historical_467_answerable: rows.filter((row) => row.historical_467_partition === "answerable").length,
    historical_467_abs: rows.filter((row) => row.historical_467_partition === "abstention").length,
    uncached_answerable: rows.filter((row) => row.uncached_reason !== null).length,
    non_scored_abs: rows.filter((row) => row.non_scored_abs_reason !== null).length,
    uncached_ids: rows.filter((row) => row.uncached_reason !== null).map((row) => row.question_id),
    non_scored_abs_ids: rows.filter((row) => row.non_scored_abs_reason !== null).map((row) => row.question_id),
    d23_join: {
      scored: rows.filter((row) => row.d23_join === "scored").length,
      zero_gold: rows.filter((row) => row.d23_join === "zero_gold").length,
      missing: rows.filter((row) => row.d23_join === "missing").length,
      failed: rows.filter((row) => row.d23_join === "failed").length
    }
  };
}

export function locomoAccounting(rows: readonly LocomoReconciledRow[]) {
  const samples = [...new Set(rows.map((row) => row.sample_id))];
  const by_sample: Record<string, LocomoBreakdownCell> = {};
  for (const sample of samples) by_sample[sample] = breakdown(rows.filter((row) => row.sample_id === sample));
  const by_category: Record<string, LocomoBreakdownCell> = {};
  for (const category of ["1", "2", "3", "4", "5"]) {
    by_category[category] = breakdown(rows.filter((row) => String(row.category) === category));
  }
  const totals = breakdown(rows);
  return {
    total: totals.total_qa,
    retrieval_annotated: totals.retrieval_annotated,
    gold_zero: totals.gold_zero,
    bad_annotation: totals.bad_annotation,
    gold_zero_ids: rows.filter((row) => row.gold_zero).map((row) => row.question_id),
    bad_annotation_ids: rows.filter((row) => row.bad_annotation).map((row) => row.question_id),
    by_sample,
    by_category
  };
}
