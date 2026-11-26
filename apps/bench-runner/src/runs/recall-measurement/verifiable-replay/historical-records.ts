import { AlayaError } from "@do-soul/alaya-protocol";
import {
  DINNER_CASE_ID,
  type HistoricalPrediction
} from "./historical-rescore.js";

export type HistoricalRunId = HistoricalPrediction["run"];

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function stringField(row: Record<string, unknown>, key: string): string | null {
  const value = row[key];
  return typeof value === "string" ? value : null;
}

function nestedString(value: unknown, path: readonly string[]): string | null {
  let current: unknown = value;
  for (const key of path) {
    const record = asRecord(current);
    if (record === null) return null;
    current = record[key];
  }
  return typeof current === "string" ? current : null;
}

function nestedBool(value: unknown, path: readonly string[]): boolean | null {
  let current: unknown = value;
  for (const key of path) {
    const record = asRecord(current);
    if (record === null) return null;
    current = record[key];
  }
  return typeof current === "boolean" ? current : null;
}

function readerFromArtifact(run: HistoricalRunId, stage: string, row: Record<string, unknown>): HistoricalPrediction {
  const caseId = stringField(row, "case_id") ?? "";
  const arm = stringField(row, "arm") ?? "";
  const prediction = stringField(row, "answer");
  const score = asRecord(row.score);
  return {
    run,
    stage,
    case_id: caseId,
    arm,
    record_kind: "reader_answer",
    prediction,
    prediction_available: prediction !== null,
    unavailable_reason: prediction === null ? "prediction_not_saved" : undefined,
    legacy_saved: typeof score?.correct === "boolean" ? score.correct : null
  };
}

function selectorFromArtifact(run: HistoricalRunId, stage: string, row: Record<string, unknown>): HistoricalPrediction {
  return {
    run,
    stage,
    case_id: stringField(row, "case_id") ?? DINNER_CASE_ID,
    arm: stringField(row, "arm") ?? "",
    record_kind: "selector_only",
    prediction: null,
    prediction_available: false,
    unavailable_reason: "selector_only_no_reader_answer",
    legacy_saved: nestedBool(row, ["score", "ok"]) ?? (typeof row.score === "boolean" ? row.score : null)
  };
}

function stage4Readers(run: HistoricalRunId, stage4: unknown): HistoricalPrediction[] {
  const root = asRecord(stage4);
  if (root === null) return [];
  const arms = [
    { arm: "gap_guided_reader", path: ["arm_gap_guided", "reader"] as const },
    { arm: "unguided_control", path: ["arm_unguided_control", "reader"] as const }
  ];
  return arms.map(({ arm, path }) => {
    const prediction = nestedString(root, [...path, "answer"]);
    return {
      run,
      stage: "4",
      case_id: DINNER_CASE_ID,
      arm,
      record_kind: "reader_answer" as const,
      prediction,
      prediction_available: prediction !== null,
      unavailable_reason: prediction === null ? "prediction_not_saved" : undefined,
      legacy_saved: nestedBool(root, [...path, "score", "ok"]) ?? nestedBool(root, [...path, "score", "correct"])
    };
  });
}

function summaryAnswers(summary: unknown): Map<string, string> {
  const answers = asRecord(asRecord(summary)?.answers);
  const out = new Map<string, string>();
  if (answers === null) return out;
  for (const [caseId, arms] of Object.entries(answers)) {
    const record = asRecord(arms);
    if (record === null) continue;
    for (const [arm, answer] of Object.entries(record)) {
      if (typeof answer === "string") out.set(`${caseId}\0${arm}`, answer);
    }
  }
  return out;
}

function assertAnswerAgreement(rows: readonly HistoricalPrediction[], summary: unknown): void {
  const expected = summaryAnswers(summary);
  for (const row of rows) {
    if (row.record_kind !== "reader_answer" || row.prediction === null) continue;
    const saved = expected.get(`${row.case_id}\0${row.arm}`);
    if (saved !== undefined && saved !== row.prediction) {
      throw new AlayaError("NOT_REPLAYABLE", `summary/artifacts answer mismatch ${row.run} ${row.case_id} ${row.arm}`);
    }
  }
}

export function joinHistoricalRun(input: {
  readonly run: HistoricalRunId;
  readonly stage: string;
  readonly summary: unknown;
  readonly artifacts: readonly unknown[];
}): HistoricalPrediction[] {
  const rows: HistoricalPrediction[] = [];
  for (const raw of input.artifacts) {
    const row = asRecord(raw);
    if (row === null) continue;
    if (row.record === "reader") rows.push(readerFromArtifact(input.run, input.stage, row));
    if (row.record === "selector") rows.push(selectorFromArtifact(input.run, input.stage, row));
    if (row.record === "stage4") rows.push(...stage4Readers(input.run, row));
  }
  assertAnswerAgreement(rows, input.summary);
  return rows;
}

export function historicalCoverage(rows: readonly HistoricalPrediction[]): {
  readonly reader_answers: number;
  readonly selector_only: number;
} {
  return {
    reader_answers: rows.filter((row) => row.record_kind === "reader_answer").length,
    selector_only: rows.filter((row) => row.record_kind === "selector_only").length
  };
}
