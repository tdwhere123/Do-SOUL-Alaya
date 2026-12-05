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

function failJoin(message: string): never {
  throw new AlayaError("NOT_REPLAYABLE", message);
}

function canonicalSelectorArm(arm: string): string {
  return arm === "natural_grounded_consumed" ? "natural_consumed" : arm;
}

function putUnique<T>(map: Map<string, T>, key: string, value: T, label: string): void {
  if (map.has(key)) failJoin(`duplicate summary ${label} ${key}`);
  map.set(key, value);
}

function summaryReaderAnswers(summary: unknown, requireStage4: boolean): Map<string, string> {
  const answers = asRecord(asRecord(summary)?.answers);
  const out = new Map<string, string>();
  if (answers !== null) {
    for (const [caseId, arms] of Object.entries(answers)) {
      const record = asRecord(arms);
      if (record === null) continue;
      for (const [arm, answer] of Object.entries(record)) {
        if (typeof answer !== "string") failJoin(`non-string summary answer ${caseId} ${arm}`);
        putUnique(out, `${caseId}\0${arm}`, answer, "answer");
      }
    }
  }
  const stage4 = asRecord(asRecord(summary)?.stage4);
  if (requireStage4 || stage4 !== null) {
    const guided = nestedString(stage4, ["arm_gap_guided", "reader", "answer"]);
    const control = nestedString(stage4, ["arm_unguided_control", "reader", "answer"]);
    if (guided === null || control === null) failJoin("missing stage4 summary reader answer");
    putUnique(out, `${DINNER_CASE_ID}\0gap_guided_reader`, guided, "answer");
    putUnique(out, `${DINNER_CASE_ID}\0unguided_control`, control, "answer");
  }
  return out;
}

function summarySelectorFlags(summary: unknown): Map<string, boolean> {
  const dinner = asRecord(asRecord(asRecord(summary)?.gates)?.[DINNER_CASE_ID]);
  const out = new Map<string, boolean>();
  if (dinner === null) return out;
  for (const [key, value] of Object.entries(dinner)) {
    if (!key.endsWith("_correct") || typeof value !== "boolean") continue;
    const arm = canonicalSelectorArm(key.slice(0, -"_correct".length));
    putUnique(out, `${DINNER_CASE_ID}\0${arm}`, value, "selector");
  }
  return out;
}

function assertFullJoin(
  rows: readonly HistoricalPrediction[],
  summary: unknown,
  requireStage4: boolean
): void {
  const answers = summaryReaderAnswers(summary, requireStage4);
  const flags = summarySelectorFlags(summary);
  const seenReaders = new Set<string>();
  const seenSelectors = new Set<string>();
  for (const row of rows) {
    if (row.case_id.length === 0 || row.arm.length === 0) {
      failJoin(`empty ${row.record_kind} identity ${row.run}`);
    }
    if (row.record_kind === "reader_answer") {
      if (row.prediction === null || typeof row.legacy_saved !== "boolean") {
        failJoin(`missing reader payload ${row.run} ${row.case_id} ${row.arm}`);
      }
      const key = `${row.case_id}\0${row.arm}`;
      if (seenReaders.has(key)) failJoin(`duplicate reader ${row.run} ${row.case_id} ${row.arm}`);
      seenReaders.add(key);
      const saved = answers.get(key);
      if (saved === undefined) failJoin(`missing summary answer ${row.run} ${row.case_id} ${row.arm}`);
      if (saved !== row.prediction) failJoin(`summary/artifacts answer mismatch ${row.run} ${row.case_id} ${row.arm}`);
      continue;
    }
    if (typeof row.legacy_saved !== "boolean") {
      failJoin(`missing selector score ${row.run} ${row.case_id} ${row.arm}`);
    }
    const key = `${row.case_id}\0${canonicalSelectorArm(row.arm)}`;
    if (seenSelectors.has(key)) failJoin(`duplicate selector ${row.run} ${row.case_id} ${row.arm}`);
    seenSelectors.add(key);
    const flag = flags.get(key);
    if (flag === undefined) failJoin(`missing summary selector flag ${row.run} ${row.case_id} ${row.arm}`);
    if (row.legacy_saved !== flag) failJoin(`summary/artifacts selector mismatch ${row.run} ${row.case_id} ${row.arm}`);
  }
  if (seenReaders.size !== answers.size) failJoin("reader artifacts/summary are not 1-to-1");
  if (seenSelectors.size !== flags.size) failJoin("selector artifacts/summary are not 1-to-1");
  for (const key of answers.keys()) {
    if (!seenReaders.has(key)) failJoin(`unmatched summary answer ${key}`);
  }
  for (const key of flags.keys()) {
    if (!seenSelectors.has(key)) failJoin(`unmatched summary selector ${key}`);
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
  const requireStage4 = input.artifacts.some((raw) => asRecord(raw)?.record === "stage4")
    || asRecord(asRecord(input.summary)?.stage4) !== null;
  assertFullJoin(rows, input.summary, requireStage4);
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
