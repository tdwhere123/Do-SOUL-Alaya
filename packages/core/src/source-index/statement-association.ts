import { calendarLiteralPattern, parseAbsoluteTemporalWindow } from "@do-soul/alaya-graph-algorithms";
import { EVIDENCE_CONDITION_LIMITS, sourceIndexNativeRootKey, type EvidenceCondition, type HostOccurrence,
  type QuestionTimePreference, type SourceIndexLexicalCandidate, type SourceIndexQueryVector, type SourceIndexStatementWitnessRead,
  type SourceIndexTarget, type SourceSemanticResourceBudget, type SourceSemanticResourceLedger } from "@do-soul/alaya-protocol";
import { sourceEmbeddingInputDigest } from "../embedding-recall/source-embedding-runtime.js";
import { openingRankWork } from "./statement-opening-rank.js";

/** A statement key reaches its raw root once per lexical lane, like a best vector window. */
export function collapseStatementCandidates(candidates: readonly SourceIndexLexicalCandidate[],
  meter: SourceSemanticResourceLedger): readonly SourceIndexLexicalCandidate[] {
  if (!candidates.some(row => row.source.auxiliary !== undefined)) return candidates;
  meter.charge(candidates.length, 0, "statement candidate collapse");
  const seen = new Set<string>();
  return candidates.filter(row => row.source.auxiliary === undefined ||
    seen.size < seen.add(`${row.lexical.lane}\0${sourceIndexNativeRootKey(row.source)}`).size);
}

export const STATEMENT_ASSOCIATION_KEYS_PER_ROOT = 16;
// The key target is the scanned page's object, kept by reference.
export type RetainedKey = Readonly<{
  cosine: number; embedding: Float32Array; key: SourceIndexTarget; scores?: readonly number[];
}>;

/** Evidence condition vectors bound to the admitted proposal. Not supplied and unavailable stay distinct. */
export type EvidenceDemands = Readonly<{ status: "ready"; vectors: readonly Float32Array[]; conditions: readonly EvidenceCondition[];
  derived?: boolean; profile_id?: string }>
  | Readonly<{ status: "not_supplied" | "unavailable"; reason: string }>;

/** Reads the host role and anchor tokens of one root's retained keys, charging the acquisition ledger. */
export type StatementWitnessReader = (root: string, keys: readonly SourceIndexTarget[], anchors: readonly string[]) => SourceIndexStatementWitnessRead | undefined;
/** Aligned overlay embeddings for statement-key roots. Undefined means the overlay port is absent. */
export type StatementRelationReader = (keys: readonly string[]) =>
  { status: "ready"; vectors: readonly (Float32Array | null)[] } | { status: "unknown"; reason: string } | undefined;

/** Question window as UTC civil-day bounds: alternatives starting on or before the question clock. */
export type EvidenceWindow = Readonly<{ intervals: readonly (readonly [number, number])[]; earliest: number }>;

export const civilDay = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));

export function evidenceWindow(preference: QuestionTimePreference | undefined): EvidenceWindow | undefined {
  if (preference === undefined) return undefined;
  const clock = preference.interpretation_clock.slice(0, 10);
  const intervals = preference.intervals.filter(window => window.start <= clock)
    .map(window => [civilDay(window.start), civilDay(window.end)] as const);
  return intervals.length === 0 ? undefined : { intervals, earliest: Math.min(...intervals.map(([start]) => start)) };
}

export function sessionInEvidenceWindow(session: number | null, window: EvidenceWindow | undefined): boolean {
  return window !== undefined && session !== null
    && window.intervals.some(([from, to]) => session >= from && session <= to);
}

/** Time dimension of one key: a stated event day inside the window satisfies, stated days all outside violate;
 * with none stated, a session before the window violates (a reported event precedes its session), else unknown. */
export function keyTime(statement: string, session: number | null, window: EvidenceWindow): "satisfied" | "violated" | "unknown" {
  if (session === null) return "unknown";
  const toUtcDay = (ms: number) => Math.floor(ms / 86_400_000) * 86_400_000;
  const days = [...statement.matchAll(calendarLiteralPattern())].flatMap(([literal]) => {
    const parsed = parseAbsoluteTemporalWindow(literal);
    return parsed === null ? [] : [{ startDay: toUtcDay(parsed.startMs), endDay: toUtcDay(parsed.endMs) }];
  });
  if (days.length > 0) return days.some(span => window.intervals.some(([from, to]) => span.startDay <= to && span.endDay >= from))
    ? "satisfied" : "violated";
  return session < window.earliest ? "violated" : "unknown";
}

/** Query/snapshot-owned witness matrix. Per root and condition, `coverage` is the best cosine over the
 * root's retained keys that necessarily witness it (every dimension satisfied; null: none); under a question
 * window, `possible` marks roots with a key whose only open dimension is time, or with no retained key.
 * Only the field ordering decision mutates `decision`. */
export type StatementAssociation = Readonly<{
  roots: readonly string[];
  statements: number;
  coverage: readonly (readonly (number | null)[])[];
  /** Derived relation under a question window: best statement-key cosine over speaker/anchor-matched
   * non-violating keys in sessions structurally inside the window (or the necessary value when present). */
  derived_coverage?: readonly (readonly (number | null)[])[];
  possible?: readonly (readonly boolean[])[];
  /** Same [root][condition] shape as coverage: relation cosine paired with the selected key, or null. */
  relations?: readonly (readonly (number | null)[])[];
  /** Derived relation only: per cell, the host-message span of the key behind the necessary value
   * (with the prompt an assistant witness answers). */
  spans?: readonly (readonly (readonly [number, number] | null)[])[];
  /** Derived relation only: dense per-root host container index when every container-bearing message of the root shares one HostOccurrence.container_ref; null when absent or mixed. */
  containers?: readonly (number | null)[];
  /** Per root, its delivery unit: the byte range of its necessary witness messages (with the prompt an
   * assistant witness answers) and its best condition, or its first admitted message (null: unavailable). */
  openings?: readonly (EvidenceOpening | null)[];
  /** A refused permutation never retries for free; an applied one is never silently undone on a later page.
   * Pareto is latched separately so a funded 1D page cannot be rewritten or rejected by a later budget. */
  decision: { refused: string | null; applied: boolean; pareto?: "not_run" | "applied" | "refused" };
}>;

/** `statement: null`: no witness; the root's first unit. */
type EvidenceOpening = Readonly<{ statement: number | null; span: readonly [number, number] }>;

/** Internal diagnostics, never part of the retained association graph or its resource quote. */
export type StatementAssociationAvailability = Readonly<{
  status: "not_requested" | "ready" | "unavailable"; reason: string | null; roots?: number; keys?: number; statements?: number;
}>;
export type StatementAssociationRetentionObservation = Readonly<{
  stage: "source_retention" | "field_admission"; status: "retained" | "discarded" | "absent";
  reason: string | null; required_bytes: number | null; available_bytes: number; retained_bytes: number | null;
}>;

export const retentionBytes = (dimensions: number) => dimensions * 4 + 56;

/** Includes key capture and a conservative retained-graph bound. Statement scoring is
 * charged on the same acquisition ledger when evidence statements are supplied. */
export function quoteStatementAssociation(roots: number, windows: number, dimensions: number): SourceSemanticResourceBudget {
  const retainedKeys = Math.min(windows, roots * STATEMENT_ASSOCIATION_KEYS_PER_ROOT);
  const statements = EVIDENCE_CONDITION_LIMITS.max_conditions;
  const relationWork = retainedKeys * dimensions * (statements + 1);
  return { work_units: windows * dimensions * (1 + statements) + retainedKeys * (dimensions * 3 + 16) + roots * roots + relationWork
      + openingRankWork(roots, statements) + roots * statements,
    memory_bytes: windows * retentionBytes(dimensions) + retainedKeys * (dimensions * 84 + 1088)
      + roots * roots * 128 + 4096 + retainedKeys * dimensions * 4 + roots * (80 + statements * 88) };
}

/** Exact statement scoring over retained keys plus the retained per-root coverage frame. */
// A retained span cell is one array node and two integers; each root keeps one opening.
export function coverageCost(keyDimensions: number, demandDimensions: number, roots: number, statements: number,
  spans = false, relations = false): SourceSemanticResourceBudget {
  const cells = statements * ((spans ? 3 : 1) + (relations ? 1 : 0)) + 1 + (spans ? 1 : 0);
  const finiteness = keyDimensions + demandDimensions;
  const relationDots = relations ? keyDimensions * statements : 0;
  return { work_units: keyDimensions * statements + demandDimensions + roots * cells + finiteness + relationDots
      + openingRankWork(roots, statements),
    memory_bytes: demandDimensions * 4 + (spans ? 64 : 0) + roots * (64 + 96 + statements * (spans ? 144 + 192 : 72)
      + (relations ? statements * 72 : 0) + (spans ? 128 : 0) + (spans ? 16 : 0) + 16 + statements * 16)
      + (relations ? keyDimensions * 4 : 0) };
}

/** Prepared statement vectors serve only the exact admitted condition texts under the query's profile. */
export function bindEvidenceDemands(conditions: readonly EvidenceCondition[] | undefined,
  prepared: readonly Readonly<{ vector: SourceIndexQueryVector }>[] | undefined, query: SourceIndexQueryVector,
  relation?: "derived"): EvidenceDemands {
  if (conditions === undefined) return { status: "not_supplied", reason: "evidence_conditions_not_supplied" };
  const statements = conditions.map(condition => condition.statement);
  if (prepared === undefined || prepared.length !== statements.length) {
    return { status: "unavailable", reason: "evidence_statement_preparation_absent" };
  }
  const vectors: Float32Array[] = [];
  let profileId = query.status === "available" ? query.profile_id : undefined;
  for (const [index, route] of prepared.entries()) {
    const vector = route.vector;
    if (vector.status !== "available") return { status: "unavailable", reason: vector.reason };
    if (vector.input_digest !== sourceEmbeddingInputDigest(statements[index]!)
      || profileId !== undefined && vector.profile_id !== profileId) {
      return { status: "unavailable", reason: "evidence_statement_preparation_mismatch" };
    }
    profileId = vector.profile_id;
    vectors.push(vector.embedding);
  }
  return { status: "ready", vectors, conditions, ...(profileId === undefined ? {} : { profile_id: profileId }),
    ...(relation === "derived" ? { derived: true } : {}) };
}

/** Left-to-right Float64 squared Euclidean norm over Float32 values, matching statementKeyCosine. */
export function statementVectorNormSq(vec: Float32Array): number {
  let s = 0;
  for (let i = 0; i < vec.length; i++) {
    const v = vec[i]!;
    s += v * v;
  }
  return s;
}

/** Cosine similarity using precomputed squared norms; bit-identical to statementKeyCosine when lengths match. */
export function statementKeyCosineWithNorms(
  key: Float32Array,
  keyNormSq: number,
  demand: Float32Array,
  demandNormSq: number
): number {
  let dot = 0;
  for (let i = 0; i < key.length; i++) dot += key[i]! * demand[i]!;
  return dot / Math.sqrt(keyNormSq * demandNormSq);
}

/** Same arithmetic as the declared offline rule: one left-to-right Float64 pass over Float32 values. */
export function statementKeyCosine(key: Float32Array, demand: Float32Array): number {
  let dot = 0, keyNorm = 0, demandNorm = 0;
  for (let i = 0; i < key.length; i++) {
    const a = key[i]!, b = demand[i]!;
    dot += a * b; keyNorm += a * a; demandNorm += b * b;
  }
  return dot / Math.sqrt(keyNorm * demandNorm);
}

export function conditionKeyCosines(embedding: Float32Array, vectors: readonly Float32Array[],
  meter: SourceSemanticResourceLedger): number[] {
  meter.charge(embedding.length * vectors.length, 0, "statement vector condition scoring");
  return vectors.map(vector => {
    if (vector.length !== embedding.length) return -Infinity;
    const cosine = statementKeyCosine(embedding, vector);
    return Number.isFinite(cosine) ? cosine : -Infinity;
  });
}

export function conditionKeyCosinesPrecomputed(
  embedding: Float32Array,
  vectors: readonly Float32Array[],
  vectorNormSqs: Float64Array,
  meter: SourceSemanticResourceLedger
): number[] {
  meter.charge(embedding.length * vectors.length, 0, "statement vector condition scoring");
  let embNormSq: number | undefined;
  return vectors.map((vector, index) => {
    if (vector.length !== embedding.length) return -Infinity;
    embNormSq ??= statementVectorNormSq(embedding);
    const cosine = statementKeyCosineWithNorms(embedding, embNormSq, vector, vectorNormSqs[index]!);
    return Number.isFinite(cosine) ? cosine : -Infinity;
  });
}

export type StatementWitnessFact = Extract<SourceIndexStatementWitnessRead, { status: "ready" }>["witnesses"][number];

/** A reply depends on the prompt it answers: an assistant witness takes the user message before it. */
function assistantPromptSpan(messages: readonly Pick<HostOccurrence, "role" | "utf8_span">[], start: number): readonly [number, number] | null {
  return messages.reduce<readonly [number, number] | null>((found, message) => {
    const at = message.utf8_span;
    return message.role === "user" && at[1] <= start && (found === null || at[1] > found[1]) ? at : found;
  }, null);
}

export function matchesCondition(fact: StatementWitnessFact, condition: EvidenceCondition, anchorIndex: ReadonlyMap<string, number>): boolean {
  return fact.role === condition.speaker && (condition.anchors.length === 0
    || condition.anchors.some(anchor => fact.anchors[anchorIndex.get(anchor)!] === true));
}

export function scoreRootStatements(
  kept: readonly RetainedKey[], facts: readonly StatementWitnessFact[],
  times: readonly ("satisfied" | "violated" | "unknown")[] | undefined,
  demands: Extract<EvidenceDemands, { status: "ready" }>,
  anchorIndex: ReadonlyMap<string, number>, messages: readonly Pick<HostOccurrence, "role" | "utf8_span">[],
  windowActive: boolean, overlays?: ReadonlyMap<string, Float32Array>, inWindowDerived = false
): { coverage: (number | null)[]; derivedCoverage: (number | null)[]; possible: boolean[];
  cells: ((readonly [number, number]) | null)[]; relations: (number | null)[] } {
  const open = Array<boolean>(demands.vectors.length).fill(windowActive && kept.length === 0);
  const derivedCoverage: (number | null)[] = [], cells: ((readonly [number, number]) | null)[] = [], relations: (number | null)[] = [];
  const demandNormSqs = Float64Array.from(demands.vectors, statementVectorNormSq);
  const keptNormSqs = Float64Array.from(kept, key => statementVectorNormSq(key.embedding));
  const overlayNormSqs = overlays === undefined ? undefined : new Array<number | undefined>(kept.length);
  const betterKey = (val: number, rel: number | null, cos: number, curVal: number | null, curRel: number | null, curWin: RetainedKey | undefined) =>
    val > (curVal ?? -Infinity) || val === curVal && ((rel ?? -Infinity) > (curRel ?? -Infinity) || rel === curRel && cos > curWin!.cosine);
  const coverage = demands.vectors.map((vector, index) => {
    const condition = demands.conditions[index]!;
    const demandNormSq = demandNormSqs[index]!;
    let best: number | null = null, bestRelation: number | null = null, winner: RetainedKey | undefined;
    let derivedBest: number | null = null, derivedBestRelation: number | null = null, derivedWinner: RetainedKey | undefined;
    for (let position = 0; position < kept.length; position++) {
      const key = kept[position]!, fact = facts[position]!, time = times?.[position] ?? "satisfied";
      if (!matchesCondition(fact, condition, anchorIndex) || time === "violated") continue;
      if (time === "unknown") open[index] = true;
      if (time === "unknown" && !inWindowDerived) continue;
      const value = key.embedding.length === vector.length
        ? statementKeyCosineWithNorms(key.embedding, keptNormSqs[position]!, vector, demandNormSq)
        : statementKeyCosine(key.embedding, vector);
      if (!Number.isFinite(value)) continue;
      const overlay = overlays?.get(key.key.root_key);
      let relation: number | null = null;
      if (overlay !== undefined) {
        if (overlay.length === vector.length) {
          const overlayNormSq = overlayNormSqs![position] ?? (overlayNormSqs![position] = statementVectorNormSq(overlay));
          relation = statementKeyCosineWithNorms(overlay, overlayNormSq, vector, demandNormSq);
        } else {
          relation = statementKeyCosine(overlay, vector);
        }
      }
      const relationScore = relation !== null && Number.isFinite(relation) ? relation : null;
      if (inWindowDerived && betterKey(value, relationScore, key.cosine, derivedBest, derivedBestRelation, derivedWinner)) {
        derivedBest = value; derivedBestRelation = relationScore; derivedWinner = key;
      }
      // Both cosines and the delivered span must come from one eligible key.
      if (time === "satisfied" && betterKey(value, relationScore, key.cosine, best, bestRelation, winner)) {
        best = value; bestRelation = relationScore; winner = key;
      }
    }
    const chosenWinner = best !== null ? winner : (inWindowDerived ? derivedWinner : undefined);
    derivedCoverage.push(best !== null ? best : (inWindowDerived ? derivedBest : null));
    relations.push(best !== null ? bestRelation : (inWindowDerived ? derivedBestRelation : null));
    const span = chosenWinner?.key.auxiliary?.source_span ?? null;
    if (span !== null && condition.speaker === "assistant") {
      const asked = assistantPromptSpan(messages, span[0]);
      cells.push(asked === null ? span : [asked[0], span[1]]);
    } else {
      cells.push(span);
    }
    return best;
  });
  return { coverage, derivedCoverage, possible: open, cells, relations };
}

/** Membership filtering keeps each retained root's coverage and the shared decision state. */
export function restrictStatementAssociation(association: StatementAssociation,
  keep: (root: string) => boolean): StatementAssociation {
  const indices = association.roots.flatMap((root, index) => keep(root) ? [index] : []);
  const slicedRelations = association.relations === undefined ? undefined : indices.map(i => association.relations![i]!);
  const slicedDerived = association.derived_coverage === undefined ? undefined : indices.map(i => association.derived_coverage![i]!);
  const slicedContainers = association.containers === undefined ? undefined : indices.map(i => association.containers![i]!);
  return { roots: indices.map(i => association.roots[i]!), statements: association.statements,
    coverage: indices.map(i => association.coverage[i]!),
    ...(slicedDerived?.some(row => row.some(value => value !== null)) === true ? { derived_coverage: slicedDerived } : {}),
    ...(slicedRelations?.some(row => row.some(value => value !== null)) === true ? { relations: slicedRelations } : {}),
    ...(association.possible === undefined ? {} : { possible: indices.map(i => association.possible![i]!) }),
    ...(association.spans === undefined ? {} : { spans: indices.map(i => association.spans![i]!) }),
    ...(slicedContainers?.some(value => value !== null) === true ? { containers: slicedContainers } : {}),
    ...(association.openings === undefined ? {} : { openings: indices.map(i => association.openings![i]!) }),
    decision: association.decision };
}

export { StatementKeyRetention } from "./statement-key-retention.js";
export { selectEvidenceWitnesses, type EvidenceCoverageInjection } from "./statement-witness-selection.js";
