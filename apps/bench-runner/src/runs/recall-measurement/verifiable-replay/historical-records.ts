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

function scoreFlag(row: Record<string, unknown>): boolean | null {
  const score = asRecord(row.score);
  if (score === null) return typeof row.score === "boolean" ? row.score : null;
  if (typeof score.ok === "boolean") return score.ok;
  if (typeof score.correct === "boolean") return score.correct;
  return null;
}

function readerFromArtifact(run: HistoricalRunId, stage: string, row: Record<string, unknown>): HistoricalPrediction {
  const caseId = stringField(row, "case_id") ?? "";
  const arm = stringField(row, "arm") ?? "";
  const prediction = stringField(row, "answer");
  return {
    run,
    stage,
    case_id: caseId,
    arm,
    record_kind: "reader_answer",
    prediction,
    prediction_available: prediction !== null,
    unavailable_reason: prediction === null ? "prediction_not_saved" : undefined,
    legacy_saved: scoreFlag(row)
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
    legacy_saved: scoreFlag(row)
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
    let current: unknown = root;
    for (const key of path) current = asRecord(current)?.[key];
    const reader = asRecord(current);
    const prediction = typeof reader?.answer === "string" ? reader.answer : null;
    return {
      run,
      stage: "4",
      case_id: DINNER_CASE_ID,
      arm,
      record_kind: "reader_answer" as const,
      prediction,
      prediction_available: prediction !== null,
      unavailable_reason: prediction === null ? "prediction_not_saved" : undefined,
      legacy_saved: reader === null ? null : scoreFlag(reader)
    };
  });
}

function summaryReaderAnswers(summary: unknown): Map<string, string> {
  const answers = asRecord(asRecord(summary)?.answers);
  const out = new Map<string, string>();
  if (answers !== null) {
    for (const [caseId, arms] of Object.entries(answers)) {
      const record = asRecord(arms);
      if (record === null) continue;
      for (const [arm, answer] of Object.entries(record)) {
        if (typeof answer === "string") out.set(`${caseId}\0${arm}`, answer);
      }
    }
  }
  const stage4 = asRecord(asRecord(summary)?.stage4);
  if (stage4 !== null) {
    const guided = nestedString(stage4, ["arm_gap_guided", "reader", "answer"]);
    const control = nestedString(stage4, ["arm_unguided_control", "reader", "answer"]);
    if (guided !== null) out.set(`${DINNER_CASE_ID}\0gap_guided_reader`, guided);
    if (control !== null) out.set(`${DINNER_CASE_ID}\0unguided_control`, control);
  }
  return out;
}

function summarySelectorFlags(summary: unknown): Map<string, boolean> {
  const gates = asRecord(asRecord(summary)?.gates);
  const out = new Map<string, boolean>();
  if (gates === null) return out;
  for (const [caseId, raw] of Object.entries(gates)) {
    const record = asRecord(raw);
    if (record === null) continue;
    for (const [key, value] of Object.entries(record)) {
      if (!key.endsWith("_correct") || typeof value !== "boolean") continue;
      const arm = key.slice(0, -"_correct".length);
      out.set(`${caseId}\0${arm}`, value);
      if (arm === "natural_consumed") out.set(`${caseId}\0natural_grounded_consumed`, value);
    }
  }
  return out;
}

function assertFullJoin(rows: readonly HistoricalPrediction[], summary: unknown): void {
  const answers = summaryReaderAnswers(summary);
  const flags = summarySelectorFlags(summary);
  for (const row of rows) {
    const key = `${row.case_id}\0${row.arm}`;
    if (row.record_kind === "reader_answer") {
      const saved = answers.get(key);
      if (saved === undefined) {
        throw new AlayaError("NOT_REPLAYABLE", `missing summary answer ${row.run} ${row.case_id} ${row.arm}`);
      }
      if (row.prediction !== null && saved !== row.prediction) {
        throw new AlayaError("NOT_REPLAYABLE", `summary/artifacts answer mismatch ${row.run} ${row.case_id} ${row.arm}`);
      }
      continue;
    }
    const flag = flags.get(key);
    if (flag === undefined) {
      throw new AlayaError("NOT_REPLAYABLE", `missing summary selector flag ${row.run} ${row.case_id} ${row.arm}`);
    }
    if (row.legacy_saved !== null && row.legacy_saved !== flag) {
      throw new AlayaError("NOT_REPLAYABLE", `summary/artifacts selector mismatch ${row.run} ${row.case_id} ${row.arm}`);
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
  assertFullJoin(rows, input.summary);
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
