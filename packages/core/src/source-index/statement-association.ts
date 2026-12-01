import { calendarLiteralPattern, parseAbsoluteTemporalWindow } from "@do-soul/alaya-graph-algorithms";
import { EVIDENCE_CONDITION_LIMITS, hostOccurrenceIsMessage, sourceIndexNativeRootKey, SourceSemanticResourceExhausted, type EvidenceCondition, type HostOccurrence,
  type QuestionTimePreference, type SourceIndexLexicalCandidate, type SourceIndexQueryVector, type SourceIndexStatementWitnessRead,
  type SourceIndexTarget, type SourceSemanticResourceBudget, type SourceSemanticResourceLedger } from "@do-soul/alaya-protocol";
import { sourceEmbeddingInputDigest } from "../embedding-recall/source-embedding-runtime.js";
import { evidenceOpening, openingRankWork, openingStatements } from "./statement-opening-rank.js";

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
export const STATEMENT_CONDITION_WITNESS_RESERVE = Math.min(4, EVIDENCE_CONDITION_LIMITS.max_conditions);
// The key target is the scanned page's object, kept by reference.
type Retained = Readonly<{
  score: number; cosine: number; embedding: Float32Array; key: SourceIndexTarget;
  conditioned?: boolean; conditionScore?: number;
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

const civilDay = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));

export function evidenceWindow(preference: QuestionTimePreference | undefined): EvidenceWindow | undefined {
  if (preference === undefined) return undefined;
  const clock = preference.interpretation_clock.slice(0, 10);
  const intervals = preference.intervals.filter(window => window.start <= clock)
    .map(window => [civilDay(window.start), civilDay(window.end)] as const);
  return intervals.length === 0 ? undefined : { intervals, earliest: Math.min(...intervals.map(([start]) => start)) };
}

/** Time dimension of one key: a stated event day inside the window satisfies, stated days all outside violate;
 * with none stated, a session before the window violates (a reported event precedes its session), else unknown. */
function keyTime(statement: string, session: number | null, window: EvidenceWindow): "satisfied" | "violated" | "unknown" {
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
  possible?: readonly (readonly boolean[])[];
  /** Same [root][condition] shape as coverage: relation cosine paired with the selected key, or null. */
  relations?: readonly (readonly (number | null)[])[];
  /** Derived relation only: per cell, the host-message span of the key behind the necessary value
   * (with the prompt an assistant witness answers). */
  spans?: readonly (readonly (readonly [number, number] | null)[])[];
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

const retentionBytes = (dimensions: number) => dimensions * 4 + 56;

/** Includes key capture and a conservative retained-graph bound. Statement scoring is
 * charged on the same acquisition ledger when evidence statements are supplied. */
export function quoteStatementAssociation(roots: number, windows: number, dimensions: number): SourceSemanticResourceBudget {
  const retainedKeys = Math.min(windows, roots * STATEMENT_ASSOCIATION_KEYS_PER_ROOT);
  const statements = EVIDENCE_CONDITION_LIMITS.max_conditions;
  const relationWork = retainedKeys * dimensions * (statements + 1);
  return { work_units: windows * dimensions * (1 + statements) + retainedKeys * (dimensions * 3 + 16) + roots * roots + relationWork
      + openingRankWork(roots, statements),
    memory_bytes: windows * retentionBytes(dimensions) + retainedKeys * (dimensions * 84 + 1088)
      + roots * roots * 128 + 4096 + retainedKeys * dimensions * 4 + roots * (16 + statements * 16) };
}

/** Exact statement scoring over retained keys plus the retained per-root coverage frame. */
// A retained span cell is one array node and two integers; each root keeps one opening.
function coverageCost(keyDimensions: number, demandDimensions: number, roots: number, statements: number,
  spans = false, relations = false): SourceSemanticResourceBudget {
  const cells = statements * ((spans ? 2 : 1) + (relations ? 1 : 0)) + 1;
  const finiteness = keyDimensions + demandDimensions;
  const relationDots = relations ? keyDimensions * statements : 0;
  return { work_units: keyDimensions * statements + demandDimensions + roots * cells + finiteness + relationDots
      + openingRankWork(roots, statements),
    memory_bytes: demandDimensions * 4 + roots * (64 + 96 + statements * (spans ? 72 + 192 : 72)
      + (relations ? statements * 72 : 0) + (spans ? 64 : 0) + 16 + statements * 16)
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

/** Same arithmetic as the declared offline rule: one left-to-right Float64 pass over Float32 values. */
export function statementKeyCosine(key: Float32Array, demand: Float32Array): number {
  let dot = 0, keyNorm = 0, demandNorm = 0;
  for (let i = 0; i < key.length; i++) {
    const a = key[i]!, b = demand[i]!;
    dot += a * b; keyNorm += a * a; demandNorm += b * b;
  }
  return dot / Math.sqrt(keyNorm * demandNorm);
}

export function maxConditionKeyCosine(embedding: Float32Array, vectors: readonly Float32Array[],
  meter: SourceSemanticResourceLedger): number {
  meter.charge(embedding.length * vectors.length, 0, "statement vector condition scoring");
  let max = -Infinity;
  for (const vector of vectors) {
    if (vector.length !== embedding.length) continue;
    const cosine = statementKeyCosine(embedding, vector);
    if (Number.isFinite(cosine)) max = Math.max(max, cosine);
  }
  return max;
}

type StatementWitnessFact = Extract<SourceIndexStatementWitnessRead, { status: "ready" }>["witnesses"][number];

/** A reply depends on the prompt it answers: an assistant witness takes the user message before it. */
function assistantPromptSpan(messages: readonly Pick<HostOccurrence, "role" | "utf8_span">[], start: number): readonly [number, number] | null {
  return messages.reduce<readonly [number, number] | null>((found, message) => {
    const at = message.utf8_span;
    return message.role === "user" && at[1] <= start && (found === null || at[1] > found[1]) ? at : found;
  }, null);
}

function matchesCondition(fact: StatementWitnessFact, condition: EvidenceCondition, anchorIndex: ReadonlyMap<string, number>): boolean {
  return fact.role === condition.speaker && (condition.anchors.length === 0
    || condition.anchors.some(anchor => fact.anchors[anchorIndex.get(anchor)!] === true));
}

function scoreRootStatements(
  kept: readonly Retained[], facts: readonly StatementWitnessFact[],
  times: readonly ("satisfied" | "violated" | "unknown")[] | undefined,
  demands: Extract<EvidenceDemands, { status: "ready" }>,
  anchorIndex: ReadonlyMap<string, number>, messages: readonly Pick<HostOccurrence, "role" | "utf8_span">[],
  windowActive: boolean, overlays?: ReadonlyMap<string, Float32Array>
): { coverage: (number | null)[]; possible: boolean[]; cells: ((readonly [number, number]) | null)[];
  relations: (number | null)[] } {
  const open = Array<boolean>(demands.vectors.length).fill(windowActive && kept.length === 0);
  const cells: ((readonly [number, number]) | null)[] = [];
  const relations: (number | null)[] = [];
  const coverage = demands.vectors.map((vector, index) => {
    const condition = demands.conditions[index]!;
    let best: number | null = null;
    let bestRelation: number | null = null;
    let winner: Retained | undefined;
    for (let position = 0; position < kept.length; position++) {
      const key = kept[position]!;
      const fact = facts[position]!;
      const time = times?.[position] ?? "satisfied";
      if (!matchesCondition(fact, condition, anchorIndex) || time === "violated") {
        continue;
      }
      if (time === "unknown") { open[index] = true; continue; }
      const value = statementKeyCosine(key.embedding, vector);
      if (!Number.isFinite(value)) continue;
      const overlay = overlays?.get(key.key.root_key);
      const relation = overlay === undefined ? null : statementKeyCosine(overlay, vector);
      const relationScore = relation !== null && Number.isFinite(relation) ? relation : null;
      // Both cosines and the delivered span must come from one eligible key.
      if (value > (best ?? -Infinity)
        || value === best && ((relationScore ?? -Infinity) > (bestRelation ?? -Infinity)
          || relationScore === bestRelation && key.cosine > winner!.cosine)) {
        best = value;
        bestRelation = relationScore;
        winner = key;
      }
    }
    relations.push(bestRelation);
    const span = winner?.key.auxiliary?.source_span ?? null;
    if (span !== null && condition.speaker === "assistant") {
      const asked = assistantPromptSpan(messages, span[0]);
      cells.push(asked === null ? span : [asked[0], span[1]]);
    } else {
      cells.push(span);
    }
    return best;
  });
  return { coverage, possible: open, cells, relations };
}

/** Optional retention cannot cancel the underlying scan or nomination. */
export class StatementKeyRetention {
  private readonly byRoot = new Map<string, Retained[]>();
  private abandoned = false;
  private dimensions: number | undefined;
  private retainedKeyCount = 0;
  private observed: StatementAssociationAvailability = { status: "unavailable", reason: "association_capture_not_reached" };

  public availability(): StatementAssociationAvailability { return { ...this.observed }; }

  public constructor(private readonly meter: SourceSemanticResourceLedger,
    private readonly refused: (phase: string) => void, private readonly demands: EvidenceDemands) {}

  public consider(root: string, cosine: number, embedding: Float32Array, key: SourceIndexTarget,
    conditionScore?: number): void {
    if (this.abandoned) return;
    if (!Number.isFinite(cosine) || this.dimensions !== undefined && embedding.length !== this.dimensions) {
      this.abandon("statement key association incompatible dimensions"); return;
    }
    const isConditioned = conditionScore !== undefined && Number.isFinite(conditionScore) && conditionScore > 0;
    const condition = isConditioned ? conditionScore : -Infinity;
    const kept = this.byRoot.get(root) ?? [];
    const score = Math.max(cosine, condition);
    const duplicate = kept.findIndex(row => row.key.root_key === key.root_key);
    if (duplicate !== -1) {
      const existing = kept[duplicate]!;
      if (isConditioned) {
        const nextConditionScore = Math.max(existing.conditionScore ?? -Infinity, conditionScore);
        const nextCosine = Math.max(existing.cosine, cosine);
        const nextScore = Math.max(nextCosine, nextConditionScore);
        if (existing.conditioned === true && existing.conditionScore === nextConditionScore
          && existing.score === nextScore && existing.cosine >= cosine) return;
        kept[duplicate] = { ...existing, score: nextScore, cosine: nextCosine, conditioned: true, conditionScore: nextConditionScore };
        kept.sort((a, b) => b.score - a.score || b.cosine - a.cosine);
        this.byRoot.set(root, kept);
        return;
      }
      if (existing.score > score || existing.score === score && existing.cosine >= cosine) return;
    }
    let evictIdx = -1;
    if (duplicate === -1 && kept.length === STATEMENT_ASSOCIATION_KEYS_PER_ROOT) {
      evictIdx = selectConditionEvictionIndex(kept, score, cosine, isConditioned, condition);
      if (evictIdx === -1) return;
    }
    if (!this.fund(embedding.length, retentionBytes(embedding.length), "statement key association retention")) return;
    let norm = 0;
    for (const value of embedding) norm += value * value;
    if (!Number.isFinite(norm)) { this.abandon("statement key association invalid vector"); return; }
    this.dimensions ??= embedding.length;
    let preservedCondition: { conditioned: true; conditionScore: number } | undefined;
    if (duplicate !== -1) {
      const removed = kept.splice(duplicate, 1)[0]!;
      if (removed.conditioned === true && removed.conditionScore !== undefined) {
        preservedCondition = { conditioned: true, conditionScore: removed.conditionScore };
      }
    } else if (evictIdx !== -1) {
      kept.splice(evictIdx, 1);
    } else if (kept.length < STATEMENT_ASSOCIATION_KEYS_PER_ROOT) {
      this.retainedKeyCount++;
    }
    const entryCondition = isConditioned ? { conditioned: true as const, conditionScore } : preservedCondition;
    const finalScore = entryCondition !== undefined ? Math.max(cosine, entryCondition.conditionScore) : score;
    kept.push({ score: finalScore, cosine, embedding: embedding.slice(), key, ...(entryCondition ?? {}) });
    kept.sort((a, b) => b.score - a.score || b.cosine - a.cosine);
    this.byRoot.set(root, kept);
  }

  /** Numeric conservative protection for any final root membership, before optional reads.
   * It includes key capture, statement scoring and retained coverage without traversing vectors. */
  public finalizationProtection(roots: number, rootCharacters: number): SourceSemanticResourceBudget {
    if (this.abandoned) return { work_units: 0, memory_bytes: 0 };
    const keys = Math.min(this.retainedKeyCount, roots * STATEMENT_ASSOCIATION_KEYS_PER_ROOT), dimensions = this.dimensions ?? 0;
    const cost = quoteStatementAssociation(roots, keys, dimensions);
    const vectors = this.demands.status === "ready" ? this.demands.vectors : [];
    const scoring = coverageCost(keys * dimensions, vectors.reduce((sum, vector) => sum + vector.length, 0), roots, vectors.length,
      this.demands.status === "ready" && this.demands.derived === true, true);
    return { work_units: cost.work_units + scoring.work_units, memory_bytes: cost.memory_bytes + scoring.memory_bytes + rootCharacters * 4 };
  }

  private abandon(phase: string, refusal = true): void {
    if (this.abandoned) return;
    this.observed = { status: "unavailable", reason: phase };
    this.abandoned = true; this.byRoot.clear();
    if (refusal) this.refused(phase);
  }

  private fund(work: number, bytes: number, phase: string): boolean {
    try { this.meter.charge(work, bytes, phase); return true; }
    catch (error) {
      if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
      this.abandon(phase); return false;
    }
  }

  /** Keys are consumed here: only the per-root witness matrix leaves acquisition. A key witnesses a
   * condition only if its message has the condition's speaker and, when anchors exist, one anchor's
   * tokens all occur in it; under a window its time dimension must hold (unknown: possible). Any
   * unknown witness read leaves the whole association unavailable. */
  public associate(roots: readonly string[], witnesses: StatementWitnessReader | undefined,
    window?: EvidenceWindow, relationReader?: StatementRelationReader): StatementAssociation | undefined {
    if (this.abandoned) return undefined;
    let dimensions = 0, keyCount = 0;
    for (const root of roots) for (const row of this.byRoot.get(root) ?? []) { dimensions += row.embedding.length; keyCount++; }
    const counts = { roots: roots.length, keys: keyCount };
    const demands = this.demands;
    if (demands.status !== "ready" || demands.vectors.length === 0) {
      this.observed = demands.status === "ready" ? { status: "unavailable", reason: "evidence_statements_empty", ...counts }
        : { status: demands.status === "not_supplied" ? "not_requested" : "unavailable", reason: demands.reason, ...counts };
      this.byRoot.clear(); return undefined;
    }
    const statements = demands.vectors.length;
    const demandDimensions = demands.vectors.reduce((sum, vector) => sum + vector.length, 0);
    const cost = coverageCost(dimensions, demandDimensions, roots.length, statements, demands.derived === true,
      relationReader !== undefined);
    if (!this.fund(cost.work_units, cost.memory_bytes, "statement key evidence coverage")) return undefined;
    if (demands.vectors.some(vector => vector.length !== (this.dimensions ?? vector.length) || vector.some(v => !Number.isFinite(v)))) {
      this.abandon("statement key association incompatible dimensions"); return undefined;
    }
    const anchors = [...new Set(demands.conditions.flatMap(condition => condition.anchors))];
    const anchorIndex = new Map(anchors.map((anchor, index) => [anchor, index]));
    const coverage: (number | null)[][] = [], possible: boolean[][] = [], spans: ((readonly [number, number]) | null)[][] = [];
    const firstMessageEnds: (number | undefined)[] = [];
    const relations: (number | null)[][] = [];
    for (const root of roots) {
      const kept = this.byRoot.get(root) ?? [];
      const loaded = this.loadRootWitness(root, kept, anchors, statements, witnesses, window);
      if (loaded === undefined) return undefined;
      const eligible = relationReader === undefined ? [] : kept.flatMap((row, index) =>
        (loaded.times?.[index] ?? "satisfied") === "satisfied"
          && demands.conditions.some(condition => matchesCondition(loaded.facts[index]!, condition, anchorIndex))
          ? [row.key.root_key] : []);
      const overlays = this.readRootRelations(eligible, relationReader);
      if (overlays === "unavailable") return undefined;
      const scored = scoreRootStatements(kept, loaded.facts, loaded.times, demands, anchorIndex,
        loaded.messages, window !== undefined, overlays);
      coverage.push(scored.coverage);
      possible.push(scored.possible);
      spans.push(scored.cells);
      firstMessageEnds.push(loaded.messages[0]?.utf8_span[1]);
      relations.push(scored.relations);
    }
    const openings = openingStatements(coverage, spans, statements)
      .map((statement, row) => evidenceOpening(statement, spans[row]!, firstMessageEnds[row]));
    this.observed = { status: "ready", reason: null, ...counts, statements };
    this.byRoot.clear();
    const hasFiniteRelation = relations.some(row => row.some(value => value !== null));
    return { roots: [...roots], statements, coverage, ...(window === undefined ? {} : { possible }),
      ...(hasFiniteRelation ? { relations } : {}),
      ...(demands.derived === true ? { spans } : {}), openings,
      decision: { refused: null, applied: false, pareto: "not_run" } };
  }

  private readRootRelations(keys: readonly string[], relationReader: StatementRelationReader | undefined):
    ReadonlyMap<string, Float32Array> | undefined | "unavailable" {
    if (keys.length === 0 || relationReader === undefined) return undefined;
    const read = relationReader(keys);
    if (read === undefined) return undefined;
    if (read.status !== "ready" || read.vectors.length !== keys.length) {
      this.abandon(read.status === "unknown" ? read.reason : "statement_relation_read_misaligned"); return "unavailable";
    }
    const byKey = new Map<string, Float32Array>();
    for (const [index, embedding] of read.vectors.entries()) {
      if (embedding == null) continue;
      if (embedding.length !== this.dimensions || embedding.some(value => !Number.isFinite(value))) {
        this.abandon("statement relation association incompatible dimensions"); return "unavailable";
      }
      byKey.set(keys[index]!, embedding);
    }
    return byKey;
  }

  private loadRootWitness(
    root: string, kept: readonly Retained[], anchors: readonly string[], statements: number,
    witnesses: StatementWitnessReader | undefined, window: EvidenceWindow | undefined
  ): { facts: readonly StatementWitnessFact[]; messages: readonly HostOccurrence[];
    times?: readonly ("satisfied" | "violated" | "unknown")[] } | undefined {
    const read = witnesses?.(root, kept.map(row => row.key), anchors);
    if (kept.length > 0 && (read === undefined || read.status !== "ready" || read.witnesses.length !== kept.length)) {
      const reason = read === undefined ? "statement_witness_reader_absent" : read.status === "ready" ? "statement_witness_misaligned" : read.reason;
      this.abandon(reason, reason.startsWith("statement_witness_read_budget")); return undefined;
    }
    const facts = read?.status === "ready" ? read.witnesses : [];
    const inventory = read?.status === "ready" && read.inventory.status === "captured" ? read.inventory.inventory : undefined;
    const occurrences = inventory?.occurrences ?? [];
    if (!this.fund(occurrences.length * (statements + 1), occurrences.length * 8, "statement witness physical inventory")) return undefined;
    const messages = occurrences.filter(hostOccurrenceIsMessage);
    const session = read?.status === "ready" && read.session_time !== null ? civilDay(read.session_time) : null;
    let times: readonly ("satisfied" | "violated" | "unknown")[] | undefined;
    if (window !== undefined) {
      const characters = facts.reduce((sum, fact) => sum + fact.statement.length, 0);
      if (!this.fund(characters + facts.length, 8 * characters + 64, "statement key event time")) return undefined;
      times = facts.map(fact => keyTime(fact.statement, session, window));
    }
    return { facts, messages, times };
  }
}

/** Membership filtering keeps each retained root's coverage and the shared decision state. */
export function restrictStatementAssociation(association: StatementAssociation,
  keep: (root: string) => boolean): StatementAssociation {
  const indices = association.roots.flatMap((root, index) => keep(root) ? [index] : []);
  const slicedRelations = association.relations === undefined ? undefined : indices.map(i => association.relations![i]!);
  return { roots: indices.map(i => association.roots[i]!), statements: association.statements,
    coverage: indices.map(i => association.coverage[i]!),
    ...(slicedRelations?.some(row => row.some(value => value !== null)) === true ? { relations: slicedRelations } : {}),
    ...(association.possible === undefined ? {} : { possible: indices.map(i => association.possible![i]!) }),
    ...(association.spans === undefined ? {} : { spans: indices.map(i => association.spans![i]!) }),
    ...(association.openings === undefined ? {} : { openings: indices.map(i => association.openings![i]!) }),
    decision: association.decision };
}

function selectConditionEvictionIndex(
  kept: readonly Retained[], score: number, cosine: number, isConditioned: boolean, conditionScore: number
): number {
  const conditioned = kept.flatMap((row, index) => row.conditioned === true ? [index] : []);
  const nonConditioned = kept.flatMap((row, index) => row.conditioned !== true ? [index] : []);
  if (!isConditioned) {
    const protectedSet = new Set(
      [...conditioned].sort((a, b) => (kept[b]!.conditionScore ?? -Infinity) - (kept[a]!.conditionScore ?? -Infinity)
        || kept[b]!.score - kept[a]!.score || kept[b]!.cosine - kept[a]!.cosine).slice(0, STATEMENT_CONDITION_WITNESS_RESERVE)
    );
    let evictIdx = -1;
    for (let i = kept.length - 1; i >= 0; i--) {
      if (!protectedSet.has(i)) { evictIdx = i; break; }
    }
    if (evictIdx === -1) return -1;
    return kept[evictIdx]!.score < cosine ? evictIdx : -1;
  }
  if (conditioned.length < STATEMENT_CONDITION_WITNESS_RESERVE && nonConditioned.length > 0) {
    return nonConditioned.at(-1)!;
  }
  const weakestCondIdx = [...conditioned].sort((a, b) =>
    (kept[a]!.conditionScore ?? -Infinity) - (kept[b]!.conditionScore ?? -Infinity)
    || kept[a]!.score - kept[b]!.score || kept[a]!.cosine - kept[b]!.cosine)[0];
  const weakestNonCondIdx = nonConditioned.at(-1);
  if (weakestCondIdx === undefined) {
    if (weakestNonCondIdx === undefined) return -1;
    const victim = kept[weakestNonCondIdx]!;
    return score > victim.score || score === victim.score && cosine > victim.cosine ? weakestNonCondIdx : -1;
  }
  const weakestCond = kept[weakestCondIdx]!;
  const weakestCondRank = weakestCond.conditionScore ?? weakestCond.score;
  if (weakestNonCondIdx === undefined || weakestCondRank < kept[weakestNonCondIdx]!.score) {
    const condPrev = weakestCond.conditionScore ?? -Infinity;
    return conditionScore > condPrev || conditionScore === condPrev && (score > weakestCond.score || score === weakestCond.score && cosine > weakestCond.cosine)
      ? weakestCondIdx : -1;
  }
  const victim = kept[weakestNonCondIdx]!;
  return score > victim.score || score === victim.score && cosine > victim.cosine ? weakestNonCondIdx : -1;
}

export { selectEvidenceWitnesses, type EvidenceCoverageInjection } from "./statement-witness-selection.js";
