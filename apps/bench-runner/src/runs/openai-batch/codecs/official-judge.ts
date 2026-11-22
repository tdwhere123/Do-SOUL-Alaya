import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { AlayaError } from "@do-soul/alaya-protocol";
import {
  aggregateQaVerdicts,
  buildJudgePrompt,
  parseJudgeVerdict,
  type QaAggregate,
  type QaQuestionVerdict
} from "../../qa/qa-harness.js";
import type {
  OpenAiBatchHttp,
  OpenAiBatchLimits,
  OpenAiBatchLine,
  OpenAiBatchOperation,
  OpenAiBatchPlan,
  OpenAiBatchState,
  OpenAiBatchUsage
} from "../contract.js";
import { runOpenAiBatchOperation } from "../executor.js";
import { openAiBatchDigest } from "../plan.js";

export const JudgeInputRowSchema = z
  .object({
    question_id: z.string().min(1),
    question_type: z.string().min(1),
    is_abstention: z.boolean().default(false),
    question: z.string().min(1),
    gold_answer: z.string(),
    model_answer: z.string(),
    context_chars: z.number().int().nonnegative().optional(),
    context_clipped: z.boolean().optional(),
    cohort: z.string().optional(),
    caller_capability_profile: z.string().optional(),
    category: z.union([z.number().int(), z.string()]).optional(),
    status: z.string().optional()
  })
  .passthrough();

export interface JudgeInputRow {
  readonly question_id: string;
  readonly question_type: string;
  readonly is_abstention: boolean;
  readonly question: string;
  readonly gold_answer: string;
  readonly model_answer: string;
  readonly context_chars?: number;
  readonly context_clipped?: boolean;
  readonly cohort?: string;
  readonly caller_capability_profile?: string;
  readonly category?: number | string;
  readonly status?: string;
}

export interface JudgedQaVerdictRow extends QaQuestionVerdict {
  readonly custom_id: string;
  readonly cohort?: string;
  readonly category?: number | string;
  readonly usage?: OpenAiBatchUsage;
  readonly usd?: number;
}

export interface OfficialJudgeSummary {
  readonly overall: QaAggregate;
  readonly by_cohort: Readonly<Record<string, QaAggregate>>;
  readonly by_category: Readonly<Record<string, QaAggregate>>;
  readonly total_usage: OpenAiBatchUsage;
  readonly total_usd: number;
}

export interface PreparedOfficialJudgeWorkset {
  readonly plan: OpenAiBatchPlan;
  readonly rowsByCustomId: ReadonlyMap<string, JudgeInputRow>;
}

export function parseJudgeInputJsonl(jsonl: string): JudgeInputRow[] {
  const rows: JudgeInputRow[] = [];
  for (const line of jsonl.split("\n")) {
    if (line.trim() === "") continue;
    rows.push(JudgeInputRowSchema.parse(JSON.parse(line)));
  }
  return rows;
}

export function prepareOfficialJudgeBatchWorkset(input: {
  readonly rows: readonly JudgeInputRow[];
  readonly model?: string;
  readonly limits: OpenAiBatchLimits;
  readonly window?: string;
  readonly offset?: number;
  readonly requestLimit?: number;
}): PreparedOfficialJudgeWorkset {
  const model = input.model ?? "gpt-4o";
  const start = input.offset ?? 0;
  const sliced = input.requestLimit === undefined ? input.rows.slice(start) : input.rows.slice(start, start + input.requestLimit);
  const rowsByCustomId = new Map<string, JudgeInputRow>();
  const lines: OpenAiBatchLine[] = [];

  for (const row of sliced) {
    const prompt = buildJudgePrompt({
      questionType: row.question_type,
      isAbstention: row.is_abstention,
      question: row.question,
      goldAnswer: row.gold_answer,
      modelAnswer: row.model_answer
    });
    const profileTag = row.caller_capability_profile ? `${row.caller_capability_profile}:` : "";
    const customId = `judge_${openAiBatchDigest(`${row.cohort ?? ""}:${profileTag}${row.question_id}`).slice(0, 48)}`;
    if (rowsByCustomId.has(customId)) {
      throw new AlayaError("VALIDATION", `duplicate official-judge question_id ${row.question_id}`);
    }
    rowsByCustomId.set(customId, row);
    const body = {
      model,
      temperature: 0,
      max_completion_tokens: input.limits.maxOutputTokens,
      messages: [
        { role: "system" as const, content: prompt.system },
        { role: "user" as const, content: prompt.user }
      ]
    };
    lines.push({
      customId,
      unitKeys: [`judge:${row.cohort ?? "default"}:${profileTag}${row.question_id}`],
      requestSha256: openAiBatchDigest(JSON.stringify(body)),
      body
    });
  }

  const identity = openAiBatchDigest(
    JSON.stringify({
      workload: "official-judge",
      window: input.window ?? "default",
      model,
      limits: input.limits,
      requests: lines.map((l) => [l.customId, l.requestSha256])
    })
  );
  return {
    plan: { identity, workload: "official-judge", model, lines, limits: input.limits },
    rowsByCustomId
  };
}

export async function executeOfficialJudgeBatch(input: {
  readonly operation: OpenAiBatchOperation;
  readonly workRoot: string;
  readonly workset: PreparedOfficialJudgeWorkset;
  readonly http: OpenAiBatchHttp;
  readonly verdictsPath?: string;
  readonly summaryPath?: string;
  readonly reconcile?: { readonly localJob: string; readonly remoteJob: string };
  readonly signal?: AbortSignal;
}): Promise<{
  readonly state: OpenAiBatchState;
  readonly verdictsPath: string;
  readonly summaryPath: string;
  readonly verdicts: readonly JudgedQaVerdictRow[];
  readonly summary: OfficialJudgeSummary;
}> {
  mkdirSync(input.workRoot, { recursive: true });
  const verdictsPath = input.verdictsPath ?? join(input.workRoot, "verdicts.jsonl");
  const summaryPath = input.summaryPath ?? join(input.workRoot, "summary.json");
  const freshByCustomId = new Map<string, JudgedQaVerdictRow>();

  const state = await runOpenAiBatchOperation({
    operation: input.operation,
    root: input.workRoot,
    plan: input.workset.plan,
    http: input.http,
    ...(input.reconcile === undefined ? {} : { reconcile: input.reconcile }),
    ...(input.signal === undefined ? {} : { signal: input.signal }),
    importLine: async ({ line, content, provenance }) => {
      const row = input.workset.rowsByCustomId.get(line.customId);
      if (row === undefined) {
        throw new AlayaError("CONFLICT", `official-judge import lost row ${line.customId}`);
      }
      const parsed = parseJudgeVerdict(content);
      freshByCustomId.set(line.customId, {
        custom_id: line.customId,
        questionId: row.question_id,
        questionType: row.question_type,
        isAbstention: row.is_abstention,
        correct: parsed.correct,
        evaluatorValidity: parsed.evaluatorValidity,
        modelAnswer: row.model_answer,
        judgeVerdict: content.trim(),
        contextChars: row.context_chars ?? 0,
        contextExposure: [],
        contextClipped: row.context_clipped ?? false,
        ...(row.cohort === undefined ? {} : { cohort: row.cohort }),
        ...(row.category === undefined ? {} : { category: row.category }),
        ...(provenance.usage === undefined ? {} : { usage: provenance.usage }),
        ...(provenance.usd === undefined ? {} : { usd: provenance.usd })
      });
    }
  });

  const verdicts = mergeVerdictRows(state, input.workset, freshByCustomId, verdictsPath);
  const summary = summarizeOfficialJudgeVerdicts(verdicts);
  if (input.operation === "import" || input.operation === "resume") {
    writeFileSync(
      verdictsPath,
      verdicts.map((v) => JSON.stringify(v)).join("\n") + (verdicts.length > 0 ? "\n" : ""),
      "utf8"
    );
    writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + "\n", "utf8");
  }
  return { state, verdictsPath, summaryPath, verdicts, summary };
}

function mergeVerdictRows(
  state: OpenAiBatchState,
  workset: PreparedOfficialJudgeWorkset,
  freshByCustomId: ReadonlyMap<string, JudgedQaVerdictRow>,
  verdictsPath: string
): JudgedQaVerdictRow[] {
  const existing = loadExistingVerdicts(verdictsPath);
  const rows: JudgedQaVerdictRow[] = [];
  for (const line of workset.plan.lines) {
    const fresh = freshByCustomId.get(line.customId);
    if (fresh !== undefined) {
      rows.push(fresh);
      continue;
    }
    const prev = existing.get(line.customId);
    if (prev !== undefined) {
      rows.push(prev);
      continue;
    }
    const outcome = state.jobs.flatMap((j) => (j.outcomes[line.customId] ? [j.outcomes[line.customId]!] : []))[0];
    if (outcome !== undefined && outcome.status !== "admitted") {
      const row = workset.rowsByCustomId.get(line.customId)!;
      rows.push({
        custom_id: line.customId,
        questionId: row.question_id,
        questionType: row.question_type,
        isAbstention: row.is_abstention,
        correct: null,
        evaluatorValidity: "empty",
        modelAnswer: row.model_answer,
        judgeVerdict: "",
        contextChars: row.context_chars ?? 0,
        contextExposure: [],
        contextClipped: row.context_clipped ?? false,
        ...(row.cohort === undefined ? {} : { cohort: row.cohort }),
        ...(row.category === undefined ? {} : { category: row.category })
      });
    }
  }
  return rows;
}

export function summarizeOfficialJudgeVerdicts(
  verdicts: readonly JudgedQaVerdictRow[]
): OfficialJudgeSummary {
  const byCohortMap = new Map<string, JudgedQaVerdictRow[]>();
  const byCategoryMap = new Map<string, JudgedQaVerdictRow[]>();
  let promptTokens = 0;
  let cachedTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  let totalUsd = 0;

  for (const row of verdicts) {
    const cohort = row.cohort ?? "default";
    const cohortList = byCohortMap.get(cohort) ?? [];
    cohortList.push(row);
    byCohortMap.set(cohort, cohortList);

    if (row.category !== undefined) {
      const catKey = String(row.category);
      const catList = byCategoryMap.get(catKey) ?? [];
      catList.push(row);
      byCategoryMap.set(catKey, catList);
    }

    if (row.usage !== undefined) {
      promptTokens += row.usage.promptTokens;
      cachedTokens += row.usage.cachedTokens;
      completionTokens += row.usage.completionTokens;
      totalTokens += row.usage.totalTokens;
    }
    if (row.usd !== undefined) totalUsd += row.usd;
  }

  return {
    overall: aggregateQaVerdicts(verdicts),
    by_cohort: Object.fromEntries(
      [...byCohortMap.entries()].map(([key, rows]) => [key, aggregateQaVerdicts(rows)])
    ),
    by_category: Object.fromEntries(
      [...byCategoryMap.entries()].map(([key, rows]) => [key, aggregateQaVerdicts(rows)])
    ),
    total_usage: { promptTokens, cachedTokens, completionTokens, totalTokens },
    total_usd: totalUsd
  };
}

function loadExistingVerdicts(path: string): Map<string, JudgedQaVerdictRow> {
  const out = new Map<string, JudgedQaVerdictRow>();
  try {
    const raw = readFileSync(path, "utf8");
    for (const line of raw.split("\n")) {
      if (line.trim() === "") continue;
      const parsed = JSON.parse(line) as JudgedQaVerdictRow;
      if (typeof parsed.custom_id === "string") out.set(parsed.custom_id, parsed);
    }
  } catch {
    // Missing verdicts file on first run is normal.
  }
  return out;
}
