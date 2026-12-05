import { evaluateIsolated, type IsolatedEvaluation, type StructuredCountRubric } from "./isolated-evaluator.js";

export const PET_CASE_ID = "conv-26:53";
export const TANK_CASE_ID = "46a3abf7";
export const DINNER_CASE_ID = "60159905";

export const PET_RUBRIC: StructuredCountRubric = {
  task: "enumerate",
  required_entities: ["Oliver", "Luna", "Bailey"],
  forbidden_entities: ["Oscar"],
  required_count: 3,
  subject: "Melanie",
  count_units: ["pets", "names", "instances"]
};

export const TANK_RUBRIC: StructuredCountRubric = {
  task: "exact_count",
  required_entities: ["1-gallon", "5-gallon", "20-gallon"],
  entity_aliases: {
    "1-gallon": ["1-gallon", "1 gallon"],
    "5-gallon": ["5-gallon", "5 gallon"],
    "20-gallon": ["20-gallon", "20 gallon"]
  },
  required_count: 3,
  count_units: ["tanks"]
};

export const DINNER_RUBRIC: StructuredCountRubric = {
  task: "exact_count",
  required_entities: ["Alex", "Sarah", "Mike"],
  required_count: 3,
  time_bindings: [
    { entity: "Alex", time: "yesterday", aliases: ["yesterday", "may 20", "may 20, 2023", "2023-05-20", "may 29", "may 29, 2023", "2023-05-29"] },
    { entity: "Sarah", time: "last week", aliases: ["last week", "may 15", "may 15, 2023", "2023-05-15", "may 14", "may 16"] },
    { entity: "Mike", time: "two weeks ago", aliases: ["two weeks ago", "may 7", "may 7, 2023", "2023-05-07"] }
  ],
  count_units: ["dinner parties", "parties", "events", "instances"]
};

export type LegacyLooseScore = {
  readonly correct: boolean;
  readonly scorer: "legacy_pets_names" | "legacy_tanks_three_and_ids" | "legacy_dinner_three_names";
};

export function legacyScorePets(answer: string): LegacyLooseScore {
  const text = answer.toLowerCase();
  return {
    correct: text.includes("oliver") && text.includes("luna") && text.includes("bailey"),
    scorer: "legacy_pets_names"
  };
}

export function legacyScoreTanks(answer: string): LegacyLooseScore {
  const text = answer.toLowerCase();
  const hasThree = /\b(?:3|three)\b/u.test(text);
  const id1 = text.includes("1-gallon") || text.includes("1 gallon") || text.includes("friend's kid")
    || text.includes("friend’s kid");
  const id5 = text.includes("5-gallon") || text.includes("5 gallon") || text.includes("finley");
  const id20 = text.includes("20-gallon") || text.includes("20 gallon") || text.includes("amazonia");
  return { correct: Boolean(hasThree && id1 && id5 && id20), scorer: "legacy_tanks_three_and_ids" };
}

export function legacyScoreDinner(answer: string): LegacyLooseScore {
  const text = answer.toLowerCase();
  return {
    correct: Boolean(/\b(?:3|three)\b/u.test(text) && text.includes("alex") && text.includes("sarah")
      && text.includes("mike")),
    scorer: "legacy_dinner_three_names"
  };
}

export type HistoricalPrediction = {
  readonly run: "c54-stage2b-exp2" | "c54-cf2-complete-go";
  readonly stage: string;
  readonly case_id: string;
  readonly arm: string;
  readonly record_kind: "reader_answer" | "selector_only";
  readonly prediction: string | null;
  readonly prediction_available: boolean;
  readonly unavailable_reason?: string;
  readonly legacy_saved: boolean | null;
};

export type HistoricalRescoreRow = {
  readonly run: HistoricalPrediction["run"];
  readonly stage: string;
  readonly case_id: string;
  readonly arm: string;
  readonly record_kind: HistoricalPrediction["record_kind"];
  readonly prediction_available: boolean;
  readonly unavailable_reason?: string;
  readonly legacy_saved: boolean | null;
  readonly legacy: LegacyLooseScore | null;
  readonly isolated: IsolatedEvaluation | null;
  readonly oscar_four_pets_false_positive_rejected: boolean;
};

function rubricFor(caseId: string): StructuredCountRubric {
  if (caseId === PET_CASE_ID) return PET_RUBRIC;
  if (caseId === TANK_CASE_ID) return TANK_RUBRIC;
  return DINNER_RUBRIC;
}

function legacyFor(caseId: string, prediction: string): LegacyLooseScore {
  if (caseId === PET_CASE_ID) return legacyScorePets(prediction);
  if (caseId === TANK_CASE_ID) return legacyScoreTanks(prediction);
  return legacyScoreDinner(prediction);
}

export function rescoreHistoricalPrediction(row: HistoricalPrediction): HistoricalRescoreRow {
  if (!row.prediction_available || row.prediction === null) {
    return {
      run: row.run, stage: row.stage, case_id: row.case_id, arm: row.arm, record_kind: row.record_kind,
      prediction_available: false, unavailable_reason: row.unavailable_reason ?? "prediction_not_saved",
      legacy_saved: row.legacy_saved, legacy: null, isolated: null,
      oscar_four_pets_false_positive_rejected: false
    };
  }
  const isolated = evaluateIsolated({ gold: rubricFor(row.case_id), prediction: row.prediction });
  const legacy = legacyFor(row.case_id, row.prediction);
  const oscarFour = row.case_id === PET_CASE_ID
    && /oscar/i.test(row.prediction)
    && /\b(?:4|four)\b/i.test(row.prediction);
  return {
    run: row.run, stage: row.stage, case_id: row.case_id, arm: row.arm, record_kind: row.record_kind,
    prediction_available: true, legacy_saved: row.legacy_saved, legacy, isolated,
    oscar_four_pets_false_positive_rejected: oscarFour && (legacy.correct || row.legacy_saved === true)
      && isolated.structured_set_count_verdict === "fail"
  };
}

const STAGE4_MARKERS = [
  "member.opening",
  "openedText",
  "pageJobs",
  "dinner.members",
  "policyFor(caseId)"
] as const;

export type Cf2CausalHit = {
  readonly marker: typeof STAGE4_MARKERS[number];
  readonly line: number;
  readonly excerpt: string;
};

export type Cf2CausalProvenance = {
  readonly stage_3: "diagnostic_fixture";
  readonly stage_4: {
    readonly classification: "contaminated_by_frozen_shadowing";
    readonly arms: readonly ["gap_guided_reader", "unguided_control"];
    readonly original_files_overwritten: false;
    readonly hits: readonly Cf2CausalHit[];
  };
};

export function classifyCf2CausalProvenance(sourceText: string): Cf2CausalProvenance {
  const hits: Cf2CausalHit[] = [];
  const lines = sourceText.split("\n");
  lines.forEach((line, index) => {
    for (const marker of STAGE4_MARKERS) {
      if (line.includes(marker)) {
        hits.push({ marker, line: index + 1, excerpt: line.trim().slice(0, 180) });
      }
    }
  });
  return {
    stage_3: "diagnostic_fixture",
    stage_4: {
      classification: "contaminated_by_frozen_shadowing",
      arms: ["gap_guided_reader", "unguided_control"],
      original_files_overwritten: false,
      hits
    }
  };
}
