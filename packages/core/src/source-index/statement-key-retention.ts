import {
  hostOccurrenceIsMessage, SourceSemanticResourceExhausted,
  type HostOccurrence, type SourceIndexTarget, type SourceSemanticResourceBudget, type SourceSemanticResourceLedger
} from "@do-soul/alaya-protocol";
import { evidenceOpening, openingStatements } from "./statement-opening-rank.js";
import {
  civilDay, coverageCost, keyTime, matchesCondition, quoteStatementAssociation, retentionBytes, scoreRootStatements,
  sessionInEvidenceWindow, STATEMENT_ASSOCIATION_KEYS_PER_ROOT, statementKeyCosine, type EvidenceDemands, type EvidenceWindow,
  type RetainedKey, type StatementAssociation, type StatementAssociationAvailability,
  type StatementRelationReader, type StatementWitnessFact, type StatementWitnessReader
} from "./statement-association.js";

const PENDING_CONDITION_KEYS_PER_ROOT = 64;
type PendingConditionKey = RetainedKey & Readonly<{ scores: readonly number[] }>;
type ContainerInternTable = { byScope: Map<string, Map<string, number>>; nextId: number };

function internRootContainer(
  messages: readonly Pick<HostOccurrence, "container_ref">[],
  table: ContainerInternTable
): number | null {
  let shared: NonNullable<HostOccurrence["container_ref"]> | null = null;
  for (const message of messages) {
    const ref = message.container_ref;
    if (ref === null) continue;
    if (shared === null) { shared = ref; continue; }
    if (ref.scope !== shared.scope || ref.id !== shared.id) return null;
  }
  if (shared === null) return null;
  let byId = table.byScope.get(shared.scope);
  if (byId === undefined) { byId = new Map(); table.byScope.set(shared.scope, byId); }
  const existing = byId.get(shared.id);
  if (existing !== undefined) return existing;
  const allocated = table.nextId++;
  byId.set(shared.id, allocated);
  return allocated;
}

function normalizeScores(conditionScore: number | readonly number[] | undefined, demands: EvidenceDemands): readonly number[] | undefined {
  if (conditionScore === undefined) return undefined;
  if (typeof conditionScore === "number") {
    const count = demands.status === "ready" ? Math.max(1, demands.vectors.length) : 1;
    return Array.from({ length: count }, () => conditionScore);
  }
  return conditionScore;
}

function sanitizeScores(scores: readonly number[]): readonly number[] {
  return scores.map(score => (Number.isFinite(score) ? score : -Infinity));
}

function hasPositiveScore(scores: readonly number[] | undefined): scores is readonly number[] {
  return scores !== undefined && scores.some(score => Number.isFinite(score) && score > 0);
}

function maxFiniteScore(scores: readonly number[]): number {
  let best = -Infinity;
  for (const score of scores) if (Number.isFinite(score) && score > best) best = score;
  return best;
}

function mergeScores(existing: readonly number[] | undefined, incoming: readonly number[]): readonly number[] {
  const len = Math.max(existing?.length ?? 0, incoming.length);
  return Array.from({ length: len }, (_, index) => {
    const left = existing?.[index] ?? -Infinity;
    const right = incoming[index] ?? -Infinity;
    return Math.max(Number.isFinite(left) ? left : -Infinity, Number.isFinite(right) ? right : -Infinity);
  });
}

function selectPendingVictim(candidates: readonly PendingConditionKey[]): number {
  const protectedIndices = new Set<number>();
  const conditionCount = candidates.reduce((max, row) => Math.max(max, row.scores.length), 0);
  for (let c = 0; c < conditionCount; c++) {
    let bestIdx = -1;
    for (let i = 0; i < candidates.length; i++) {
      const score = candidates[i]!.scores[c] ?? -Infinity;
      if (!Number.isFinite(score) || score <= 0) continue;
      if (bestIdx === -1) {
        bestIdx = i;
        continue;
      }
      const bestScore = candidates[bestIdx]!.scores[c] ?? -Infinity;
      if (score > bestScore || (score === bestScore && candidates[i]!.cosine > candidates[bestIdx]!.cosine)) {
        bestIdx = i;
      }
    }
    if (bestIdx !== -1) protectedIndices.add(bestIdx);
  }
  const pickWeakest = (indices: readonly number[]): number => {
    let victimIdx = indices[0]!;
    let victimRank = maxFiniteScore(candidates[victimIdx]!.scores);
    let victimCos = candidates[victimIdx]!.cosine;
    for (let k = 1; k < indices.length; k++) {
      const i = indices[k]!;
      const rank = maxFiniteScore(candidates[i]!.scores);
      const cos = candidates[i]!.cosine;
      if (rank < victimRank || (rank === victimRank && (cos < victimCos || (cos === victimCos && i > victimIdx)))) {
        victimIdx = i;
        victimRank = rank;
        victimCos = cos;
      }
    }
    return victimIdx;
  };
  const unprotected: number[] = [];
  for (let i = 0; i < candidates.length; i++) {
    if (!protectedIndices.has(i)) unprotected.push(i);
  }
  return unprotected.length > 0
    ? pickWeakest(unprotected)
    : pickWeakest(candidates.map((_, i) => i));
}

function selectVerifiedKeys(
  combined: readonly RetainedKey[],
  facts: readonly StatementWitnessFact[],
  times: readonly ("satisfied" | "violated" | "unknown")[] | undefined,
  demands: Extract<EvidenceDemands, { status: "ready" }>,
  anchorIndex: ReadonlyMap<string, number>,
  windowActive: boolean,
  inWindowDerived = false
): { kept: readonly RetainedKey[]; facts: readonly StatementWitnessFact[]; times?: readonly ("satisfied" | "violated" | "unknown")[]; possible: readonly boolean[] } {
  const possible = demands.conditions.map((condition) =>
    windowActive && (combined.length === 0 || combined.some((_, i) => matchesCondition(facts[i]!, condition, anchorIndex) && times?.[i] === "unknown"))
  );
  const protectedIndices = new Set<number>();
  for (let c = 0; c < demands.vectors.length; c++) {
    const condition = demands.conditions[c]!, vector = demands.vectors[c]!;
    const pickWinners = (allowUnknown: boolean) => {
      let covWinner = -1, bestCov = -Infinity, covWinnerCond = -Infinity, covWinnerCos = -Infinity;
      let condWinner = -1, bestCond = -Infinity, condWinnerCos = -Infinity;
      for (let i = 0; i < combined.length; i++) {
        const t = times?.[i] ?? "satisfied";
        if (!matchesCondition(facts[i]!, condition, anchorIndex) || (allowUnknown ? t === "violated" : t !== "satisfied")) continue;
        const cand = combined[i]!, condScore = cand.scores?.[c] ?? -Infinity, cov = statementKeyCosine(cand.embedding, vector);
        if (Number.isFinite(cov) && (cov > bestCov
          || (cov === bestCov && (condScore > covWinnerCond || (condScore === covWinnerCond && cand.cosine > covWinnerCos))))) {
          covWinner = i; bestCov = cov; covWinnerCond = condScore; covWinnerCos = cand.cosine;
        }
        if (condScore > bestCond || (condScore === bestCond && cand.cosine > condWinnerCos)) {
          condWinner = i; bestCond = condScore; condWinnerCos = cand.cosine;
        }
      }
      return { covWinner, condWinner };
    };
    const sat = pickWinners(false);
    if (sat.covWinner !== -1) protectedIndices.add(sat.covWinner);
    if (sat.condWinner !== -1) protectedIndices.add(sat.condWinner);
    if (inWindowDerived && sat.covWinner === -1) {
      const der = pickWinners(true);
      if (der.covWinner !== -1) protectedIndices.add(der.covWinner);
      if (der.condWinner !== -1) protectedIndices.add(der.condWinner);
    }
  }
  const remaining = combined.map((_, index) => index)
    .filter(index => !protectedIndices.has(index))
    .sort((a, b) => combined[b]!.cosine - combined[a]!.cosine || a - b);
  const selected = [...protectedIndices, ...remaining.slice(0, Math.max(0, STATEMENT_ASSOCIATION_KEYS_PER_ROOT - protectedIndices.size))];
  return {
    kept: selected.map(index => combined[index]!),
    facts: selected.map(index => facts[index]!),
    ...(times === undefined ? {} : { times: selected.map(index => times[index]!) }),
    possible
  };
}

/** Optional retention cannot cancel the underlying scan or nomination. */
export class StatementKeyRetention {
  private readonly byRoot = new Map<string, RetainedKey[]>();
  private readonly pendingConditionByRoot = new Map<string, PendingConditionKey[]>();
  private abandoned = false;
  private dimensions: number | undefined;
  private retainedKeyCount = 0;
  private pendingConditionKeyCount = 0;
  private observed: StatementAssociationAvailability = { status: "unavailable", reason: "association_capture_not_reached" };

  public availability(): StatementAssociationAvailability { return { ...this.observed }; }

  public constructor(private readonly meter: SourceSemanticResourceLedger,
    private readonly refused: (phase: string) => void, private readonly demands: EvidenceDemands) {}

  public consider(root: string, cosine: number, embedding: Float32Array, key: SourceIndexTarget,
    conditionScore?: number | readonly number[]): void {
    if (this.abandoned) return;
    if (!Number.isFinite(cosine) || this.dimensions !== undefined && embedding.length !== this.dimensions) {
      this.abandon("statement key association incompatible dimensions"); return;
    }
    const scores = normalizeScores(conditionScore, this.demands);
    const positive = hasPositiveScore(scores);
    const kept = this.byRoot.get(root) ?? [];
    const duplicate = kept.findIndex(row => row.key.root_key === key.root_key);
    if (duplicate !== -1) {
      const existing = kept[duplicate]!;
      if (positive) {
        const nextCosine = Math.max(existing.cosine, cosine);
        kept[duplicate] = { ...existing, cosine: nextCosine, scores: mergeScores(existing.scores, scores) };
        if (nextCosine !== existing.cosine) kept.sort((a, b) => b.cosine - a.cosine);
        this.byRoot.set(root, kept);
        this.removePendingKey(root, key.root_key);
        return;
      }
      if (existing.cosine >= cosine) return;
    }
    const entersPrimary = duplicate !== -1 || kept.length < STATEMENT_ASSOCIATION_KEYS_PER_ROOT
      || cosine > kept[kept.length - 1]!.cosine;
    if (!entersPrimary) {
      if (positive) this.retainPendingCondition(root, cosine, embedding, key, scores, false);
      return;
    }
    if (!this.fund(embedding.length, retentionBytes(embedding.length), "statement key association retention")) return;
    if (!this.validateEmbedding(embedding)) return;
    let preservedScores = positive ? sanitizeScores(scores) : undefined;
    if (duplicate !== -1) {
      const removed = kept.splice(duplicate, 1)[0]!;
      if (removed.scores !== undefined) {
        preservedScores = preservedScores === undefined ? removed.scores : mergeScores(removed.scores, preservedScores);
      }
    } else {
      const priorPending = this.removePendingKey(root, key.root_key);
      if (priorPending !== undefined) {
        preservedScores = preservedScores === undefined ? priorPending.scores : mergeScores(priorPending.scores, preservedScores);
      }
      if (kept.length === STATEMENT_ASSOCIATION_KEYS_PER_ROOT) {
        const evicted = kept.pop()!;
        if (hasPositiveScore(evicted.scores)) {
          this.retainPendingCondition(root, evicted.cosine, evicted.embedding, evicted.key, evicted.scores, true);
        }
      } else {
        this.retainedKeyCount++;
      }
    }
    kept.push({ cosine, embedding: embedding.slice(), key, ...(preservedScores === undefined ? {} : { scores: preservedScores }) });
    kept.sort((a, b) => b.cosine - a.cosine);
    this.byRoot.set(root, kept);
  }

  /** Numeric conservative protection for any final root membership, before optional reads.
   * It includes key capture, statement scoring and retained coverage without traversing vectors. */
  public finalizationProtection(roots: number, rootCharacters: number): SourceSemanticResourceBudget {
    if (this.abandoned) return { work_units: 0, memory_bytes: 0 };
    const keys = this.pendingConditionByRoot.size > 0
      ? this.retainedKeyCount + this.pendingConditionKeyCount
      : Math.min(this.retainedKeyCount, roots * STATEMENT_ASSOCIATION_KEYS_PER_ROOT);
    const dimensions = this.dimensions ?? 0;
    const cost = quoteStatementAssociation(roots, keys, dimensions);
    const vectors = this.demands.status === "ready" ? this.demands.vectors : [];
    const scoringKeyDimensions = this.pendingConditionByRoot.size > 0 ? 2 * keys * dimensions : keys * dimensions;
    const scoring = coverageCost(scoringKeyDimensions, vectors.reduce((sum, vector) => sum + vector.length, 0), roots, vectors.length,
      this.demands.status === "ready" && this.demands.derived === true, true);
    return { work_units: cost.work_units + scoring.work_units, memory_bytes: cost.memory_bytes + scoring.memory_bytes + rootCharacters * 4 };
  }

  /** Keys are consumed here: only the per-root witness matrix leaves acquisition. */
  public associate(roots: readonly string[], witnesses: StatementWitnessReader | undefined,
    window?: EvidenceWindow, relationReader?: StatementRelationReader): StatementAssociation | undefined {
    if (this.abandoned) return undefined;
    let totalDimensions = 0, overflowSelectionDimensions = 0, baseKeyCount = 0;
    for (const root of roots) {
      const baseKept = this.byRoot.get(root) ?? [];
      const overflow = this.pendingOverflowForRoot(root, baseKept);
      baseKeyCount += baseKept.length;
      let rootDimensions = 0;
      for (const row of baseKept) rootDimensions += row.embedding.length;
      for (const row of overflow) rootDimensions += row.embedding.length;
      totalDimensions += rootDimensions;
      if (overflow.length > 0) overflowSelectionDimensions += rootDimensions;
    }
    const demands = this.demands;
    if (demands.status !== "ready" || demands.vectors.length === 0) {
      this.observed = demands.status === "ready"
        ? { status: "unavailable", reason: "evidence_statements_empty", roots: roots.length, keys: baseKeyCount }
        : { status: demands.status === "not_supplied" ? "not_requested" : "unavailable", reason: demands.reason, roots: roots.length, keys: baseKeyCount };
      this.clearRetained();
      return undefined;
    }
    const statements = demands.vectors.length;
    const demandDimensions = demands.vectors.reduce((sum, vector) => sum + vector.length, 0);
    const cost = coverageCost(totalDimensions + overflowSelectionDimensions, demandDimensions, roots.length, statements, demands.derived === true,
      relationReader !== undefined);
    if (!this.fund(cost.work_units, cost.memory_bytes, "statement key evidence coverage")) return undefined;
    if (demands.vectors.some(vector => vector.length !== (this.dimensions ?? vector.length) || vector.some(v => !Number.isFinite(v)))) {
      this.abandon("statement key association incompatible dimensions"); return undefined;
    }
    const anchors = [...new Set(demands.conditions.flatMap(condition => condition.anchors))];
    const anchorIndex = new Map(anchors.map((anchor, index) => [anchor, index]));
    const coverage: (number | null)[][] = [], derivedCoverage: (number | null)[][] = [];
    const possible: boolean[][] = [], spans: ((readonly [number, number]) | null)[][] = [];
    const firstMessageEnds: (number | undefined)[] = [], relations: (number | null)[][] = [];
    const containers: (number | null)[] = [], containerTable: ContainerInternTable = { byScope: new Map(), nextId: 0 };
    let finalKeyCount = 0;
    for (const root of roots) {
      const baseKept = this.byRoot.get(root) ?? [], overflow = this.pendingOverflowForRoot(root, baseKept);
      const combined = overflow.length === 0 ? baseKept : [...baseKept, ...overflow];
      const loaded = this.loadRootWitness(root, combined, anchors, statements, witnesses, window);
      if (loaded === undefined) return undefined;
      const inWindowDerived = demands.derived === true && window !== undefined && loaded.sessionInWindow;
      const resolved = overflow.length === 0
        ? { kept: baseKept, facts: loaded.facts, times: loaded.times, possible: Array<boolean>(statements).fill(false) }
        : selectVerifiedKeys(combined, loaded.facts, loaded.times, demands, anchorIndex, window !== undefined, inWindowDerived);
      finalKeyCount += resolved.kept.length;
      const eligible = relationReader === undefined ? [] : resolved.kept.flatMap((row, index) => {
        const t = resolved.times?.[index] ?? "satisfied";
        return (t === "satisfied" || (inWindowDerived && t !== "violated"))
          && demands.conditions.some(condition => matchesCondition(resolved.facts[index]!, condition, anchorIndex))
          ? [row.key.root_key] : [];
      });
      const overlays = this.readRootRelations(eligible, relationReader);
      if (overlays === "unavailable") return undefined;
      const scored = scoreRootStatements(resolved.kept, resolved.facts, resolved.times, demands, anchorIndex,
        loaded.messages, window !== undefined, overlays, inWindowDerived);
      coverage.push(scored.coverage); derivedCoverage.push(scored.derivedCoverage);
      possible.push(scored.possible.map((flag, c) => flag || resolved.possible[c]!));
      spans.push(scored.cells); firstMessageEnds.push(loaded.messages[0]?.utf8_span[1]); relations.push(scored.relations);
      if (demands.derived === true) containers.push(internRootContainer(loaded.messages, containerTable));
    }
    const hasDerivedCoverage = demands.derived === true && window !== undefined
      && derivedCoverage.some(row => row.some(value => value !== null));
    const openings = openingStatementsProxy(hasDerivedCoverage ? derivedCoverage : coverage, spans, statements, firstMessageEnds);
    this.observed = { status: "ready", reason: null, roots: roots.length, keys: finalKeyCount, statements };
    this.clearRetained();
    const hasFiniteRelation = relations.some(row => row.some(value => value !== null));
    return { roots: [...roots], statements, coverage,
      ...(hasDerivedCoverage ? { derived_coverage: derivedCoverage } : {}),
      ...(window === undefined ? {} : { possible }),
      ...(hasFiniteRelation ? { relations } : {}),
      ...(demands.derived === true ? { spans } : {}),
      ...(demands.derived === true && containers.some(value => value !== null) ? { containers } : {}),
      openings, decision: { refused: null, applied: false, pareto: "not_run" } };
  }

  private pendingOverflowForRoot(root: string, baseKept: readonly RetainedKey[]): readonly PendingConditionKey[] {
    const pending = this.pendingConditionByRoot.get(root);
    if (pending === undefined || pending.length === 0) return [];
    const baseKeys = new Set(baseKept.map(row => row.key.root_key));
    return pending.filter(row => !baseKeys.has(row.key.root_key));
  }

  private removePendingKey(root: string, rootKey: string): PendingConditionKey | undefined {
    const pending = this.pendingConditionByRoot.get(root);
    if (pending === undefined) return undefined;
    const index = pending.findIndex(row => row.key.root_key === rootKey);
    if (index === -1) return undefined;
    const removed = pending.splice(index, 1)[0]!;
    this.pendingConditionKeyCount--;
    if (pending.length === 0) this.pendingConditionByRoot.delete(root);
    return removed;
  }

  private retainPendingCondition(root: string, cosine: number, embedding: Float32Array, key: SourceIndexTarget,
    scores: readonly number[], alreadyFunded: boolean): void {
    const pending = this.pendingConditionByRoot.get(root) ?? [];
    const dupIdx = pending.findIndex(row => row.key.root_key === key.root_key);
    if (dupIdx !== -1) {
      const existing = pending[dupIdx]!;
      pending[dupIdx] = { ...existing, cosine: Math.max(existing.cosine, cosine), scores: mergeScores(existing.scores, scores) };
      pending.sort((a, b) => maxFiniteScore(b.scores) - maxFiniteScore(a.scores) || b.cosine - a.cosine);
      this.pendingConditionByRoot.set(root, pending);
      return;
    }
    const cleanScores = sanitizeScores(scores);
    let victimIdx = -1;
    if (pending.length >= PENDING_CONDITION_KEYS_PER_ROOT) {
      const incomingIdx = pending.length;
      const incomingCandidate: PendingConditionKey = { cosine, embedding, key, scores: cleanScores };
      victimIdx = selectPendingVictim([...pending, incomingCandidate]);
      if (victimIdx === incomingIdx) return;
    }
    if (!alreadyFunded) {
      if (!this.fund(embedding.length, retentionBytes(embedding.length), "statement condition candidate retention")) return;
      if (!this.validateEmbedding(embedding)) return;
    }
    if (victimIdx !== -1) pending.splice(victimIdx, 1);
    else this.pendingConditionKeyCount++;
    pending.push({ cosine, embedding: alreadyFunded ? embedding : embedding.slice(), key, scores: cleanScores });
    pending.sort((a, b) => maxFiniteScore(b.scores) - maxFiniteScore(a.scores) || b.cosine - a.cosine);
    this.pendingConditionByRoot.set(root, pending);
  }

  private validateEmbedding(embedding: Float32Array): boolean {
    let norm = 0;
    for (const value of embedding) norm += value * value;
    if (!Number.isFinite(norm)) { this.abandon("statement key association invalid vector"); return false; }
    this.dimensions ??= embedding.length;
    return true;
  }

  private clearRetained(): void {
    this.byRoot.clear();
    this.pendingConditionByRoot.clear();
    this.retainedKeyCount = 0;
    this.pendingConditionKeyCount = 0;
  }

  private abandon(phase: string, refusal = true): void {
    if (this.abandoned) return;
    this.observed = { status: "unavailable", reason: phase };
    this.abandoned = true;
    this.clearRetained();
    if (refusal) this.refused(phase);
  }

  private fund(work: number, bytes: number, phase: string): boolean {
    try { this.meter.charge(work, bytes, phase); return true; }
    catch (error) {
      if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
      this.abandon(phase); return false;
    }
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
    root: string, kept: readonly RetainedKey[], anchors: readonly string[], statements: number,
    witnesses: StatementWitnessReader | undefined, window: EvidenceWindow | undefined
  ): { facts: readonly StatementWitnessFact[]; messages: readonly HostOccurrence[];
    times?: readonly ("satisfied" | "violated" | "unknown")[]; sessionInWindow: boolean } | undefined {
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
    return { facts, messages, times, sessionInWindow: sessionInEvidenceWindow(session, window) };
  }
}

function openingStatementsProxy(
  coverage: readonly (readonly (number | null)[])[],
  spans: readonly (readonly ((readonly [number, number]) | null)[])[],
  statements: number,
  firstMessageEnds: readonly (number | undefined)[]
) {
  return openingStatements(coverage, spans, statements)
    .map((statement, row) => evidenceOpening(statement, spans[row]!, firstMessageEnds[row]));
}
