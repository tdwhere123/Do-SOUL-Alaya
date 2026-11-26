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

export type LmeCohort = "o100" | "dev2" | "heldout" | "uncached";
export type AnyAllMetric = { readonly n: number; readonly any: number; readonly all: number };
export type D23MetricName = "msg5" | "msg10" | "b2048" | "b4096" | "b8192";

export type LmeScoreRow = {
  readonly question_id: string;
  readonly question_type?: string;
  readonly arm: string;
  readonly scored: boolean;
  readonly gold: number;
  readonly msg5: { readonly any: boolean; readonly all: boolean };
  readonly msg10: { readonly any: boolean; readonly all: boolean };
  readonly b2048: { readonly any: boolean; readonly all: boolean };
  readonly b4096: { readonly any: boolean; readonly all: boolean };
  readonly b8192: { readonly any: boolean; readonly all: boolean };
};

export type LmeReconciledRow = {
  readonly question_id: string;
  readonly question_type: string | null;
  readonly status: "answerable" | "abstention";
  readonly cohort: LmeCohort;
  readonly in_c50_488_cache: boolean;
  readonly in_historical_467: boolean;
  readonly historical_467_partition: "answerable" | "abstention" | "not_in_467";
  readonly uncached_reason: "absent_from_c50_488_cache" | null;
  readonly non_scored_abs_reason: "gold_zero_abstention_not_in_retrieval_denominator" | null;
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
  readonly arm: typeof D23_RETRIEVAL_ARM;
  readonly mixed_467: Record<D23MetricName, AnyAllMetric>;
  readonly answerable_458: Record<D23MetricName, AnyAllMetric>;
  readonly abstention_9: Record<D23MetricName, AnyAllMetric>;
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
    readonly by_cohort: { readonly o100: D23SplitMetrics; readonly dev2: D23SplitMetrics; readonly heldout: D23SplitMetrics };
  };
} {
  const o100 = new Set(input.o100);
  const dev2 = new Set(input.dev2);
  const heldout = new Set(input.heldout);
  const scoredById = new Map<string, LmeScoreRow>();
  for (const row of input.scores) {
    if (row.arm === D23_RETRIEVAL_ARM) scoredById.set(row.question_id, row);
  }
  const rows = input.datasetQuestionIds.map((questionId) => {
    const score = scoredById.get(questionId);
    const abstention = isAbstentionId(questionId);
    const cohort = cohortOf(questionId, { o100, dev2, heldout });
    const inCache = cohort !== "uncached";
    const in467 = score?.scored === true;
    const partition = !in467 ? "not_in_467" as const : abstention ? "abstention" as const : "answerable" as const;
    return {
      question_id: questionId,
      question_type: score?.question_type ?? null,
      status: abstention ? "abstention" as const : "answerable" as const,
      cohort,
      in_c50_488_cache: inCache,
      in_historical_467: in467,
      historical_467_partition: partition,
      uncached_reason: !inCache && !abstention ? "absent_from_c50_488_cache" as const : null,
      non_scored_abs_reason: abstention && inCache && !in467
        ? "gold_zero_abstention_not_in_retrieval_denominator" as const
        : null
    };
  });
  return { rows, d23: splitD23(input.scores, { o100, dev2, heldout }) };
}

function splitOne(rows: readonly LmeScoreRow[]): D23SplitMetrics {
  const mixed = rows.filter((row) => row.scored);
  return {
    arm: D23_RETRIEVAL_ARM,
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
  readonly by_cohort: { readonly o100: D23SplitMetrics; readonly dev2: D23SplitMetrics; readonly heldout: D23SplitMetrics };
} {
  const arm = scores.filter((row) => row.arm === D23_RETRIEVAL_ARM);
  const inCohort = (set: ReadonlySet<string>) => arm.filter((row) => set.has(row.question_id));
  return {
    overall: splitOne(arm),
    by_cohort: {
      o100: splitOne(inCohort(cohorts.o100)),
      dev2: splitOne(inCohort(cohorts.dev2)),
      heldout: splitOne(inCohort(cohorts.heldout))
    }
  };
}

export type LocomoBadAnnotation = {
  readonly question_id: string;
  readonly missing: readonly string[];
};

export function reconcileLocomo1986(input: {
  readonly conversations: readonly {
    readonly sample_id: string;
    readonly qa: readonly { readonly category: unknown; readonly evidence: unknown }[];
  }[];
  readonly goldZeroIds: readonly string[];
  readonly badAnnotations: readonly LocomoBadAnnotation[];
}): { readonly rows: readonly LocomoReconciledRow[] } {
  const goldZero = new Set(input.goldZeroIds);
  const bad = new Map(input.badAnnotations.map((row) => [row.question_id, row.missing]));
  const rows: LocomoReconciledRow[] = [];
  for (const conversation of input.conversations) {
    conversation.qa.forEach((item, index) => {
      const qaIndex = index + 1;
      const questionId = `${conversation.sample_id}:${qaIndex}`;
      const category = Number(item.category) as 1 | 2 | 3 | 4 | 5;
      const isZero = goldZero.has(questionId);
      const missing = bad.get(questionId) ?? null;
      rows.push({
        question_id: questionId,
        sample_id: conversation.sample_id,
        qa_index_1based: qaIndex,
        category,
        status: isZero ? "gold_zero" : "retrieval_annotated",
        gold_zero: isZero,
        bad_annotation: missing !== null,
        bad_annotation_missing: missing
      });
    });
  }
  return { rows };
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
    non_scored_abs_ids: rows.filter((row) => row.non_scored_abs_reason !== null).map((row) => row.question_id)
  };
}

export function locomoAccounting(rows: readonly LocomoReconciledRow[]) {
  return {
    total: rows.length,
    retrieval_annotated: rows.filter((row) => row.status === "retrieval_annotated").length,
    gold_zero: rows.filter((row) => row.gold_zero).length,
    bad_annotation: rows.filter((row) => row.bad_annotation).length,
    gold_zero_ids: rows.filter((row) => row.gold_zero).map((row) => row.question_id),
    bad_annotation_ids: rows.filter((row) => row.bad_annotation).map((row) => row.question_id),
    by_sample: countBy(rows, (row) => row.sample_id),
    by_category: countBy(rows, (row) => String(row.category))
  };
}

function countBy<T>(rows: readonly T[], key: (row: T) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of rows) {
    const id = key(row);
    out[id] = (out[id] ?? 0) + 1;
  }
  return out;
}
