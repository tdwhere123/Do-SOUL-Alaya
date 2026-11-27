import {
  SourceSemanticResourceLedger, sourceIndexNativeRootKey,
  type QuestionTimePreference, type SourceIndexAcquisitionResult, type SourceIndexLexicalCandidate,
  type SourceIndexNominationAccounting, type SourceIndexQueryAdmission, type SourceIndexQueryRepository,
  type SourceIndexQueryResources, type SourceIndexRootNomination, type SourceIndexScopeAdmission,
  type SourceIndexTarget, type SourceIndexVectorBinding, type SourceIndexVectorCandidate,
  type SourceSemanticNominationOccurrence, type QualifiedTaskObservation
} from "@do-soul/alaya-protocol";
import { VECTOR_COST } from "./acquisition-prices.js";

/** The window dates the asked event. A past event is recorded at or after its start and never after the
 * question clock, so the recorded-time domain is [earliest start, clock date]; a window wholly after the
 * clock leaves no domain and no preference. */
export function recordedQuestionTime(preference: QuestionTimePreference): QuestionTimePreference | undefined {
  const clock = preference.interpretation_clock.slice(0, 10);
  const starts = preference.intervals.map(interval => interval.start).filter(start => start <= clock).sort();
  return starts.length === 0 ? undefined
    : { interpretation_clock: preference.interpretation_clock, intervals: [{ start: starts[0]!, end: clock }] };
}

/** Contiguous original-head keys that both unrestricted lanes still prefix inside H_0. Empty when a lane is absent. */
export function agreedQuestionTimeHeadPrefix(
  originalEntries: readonly (readonly [string, unknown])[],
  lexical: readonly { source: SourceIndexTarget }[],
  vector: readonly { source: SourceIndexTarget }[]): readonly string[] {
  const headKeys = originalEntries.slice(0, Math.min(5, originalEntries.length)).map(([key]) => key);
  const head = new Set(headKeys);
  const lanePrefix = (rows: readonly { source: SourceIndexTarget }[]) => {
    const prefix = new Set<string>(), seen = new Set<string>();
    for (const row of rows) {
      const key = sourceIndexNativeRootKey(row.source);
      if (seen.has(key)) continue;
      seen.add(key);
      if (!head.has(key)) break;
      prefix.add(key);
    }
    return prefix;
  };
  const lexicalPrefix = lanePrefix(lexical), vectorPrefix = lanePrefix(vector);
  const agreed: string[] = [];
  for (const key of headKeys) {
    if (!lexicalPrefix.has(key) || !vectorPrefix.has(key)) break;
    agreed.push(key);
  }
  return agreed;
}

/** Fund the incumbent before optional preference inspection; a changed capture is separately charged. */
export type SourcePreferenceRetention = Readonly<{
  retain: (capture: Readonly<{ result: SourceIndexAcquisitionResult; witness: readonly SourceSemanticNominationOccurrence[];
    question_time_order: readonly string[]; question_time_agreed_prefix?: readonly string[];
    task_observations?: readonly QualifiedTaskObservation[] }>,
    meter: SourceSemanticResourceLedger) => number;
  source_id?: string;
  readInterpretation?: import("./task-observation-binding.js").TaskInterpretationReader;
}>;

type MutableAccounting = { -readonly [K in keyof SourceIndexNominationAccounting]: SourceIndexNominationAccounting[K] };

/** Replace the bounded prefix only after preparation succeeds. Original admitted
 * roots remain fallback candidates, not an unbounded second acquisition route.
 * The caller owns admission, debit capture and the single attempt/root ledger. */
export function preferQuestionTime<N extends { source: SourceIndexTarget }>(input: Readonly<{
  repository: SourceIndexQueryRepository; workspace: string; navigation: string;
  preference: QuestionTimePreference; nominations: Map<string, N>; counts: MutableAccounting;
  maxRoots: number; maxAttempts: number; meter: SourceSemanticResourceLedger;
  absorb: (resources: SourceIndexQueryResources) => void;
  nominate: (candidates: readonly SourceIndexLexicalCandidate[], protectedHeadKeys: readonly string[],
    originalByKey: ReadonlyMap<string, N>) => void;
  refusals: SourceIndexAcquisitionResult["resource_refusals"][number][];
  occurrences?: SourceSemanticNominationOccurrence[];
  ordered: (rootKeys: readonly string[]) => void;
  observeInventory?: (original: readonly (readonly [string, N])[], restrictedComplete: boolean, reason?: string) => void;
  beforeFinalRetention?: (original: readonly (readonly [string, N])[], fallbackRestoredKeys: ReadonlySet<string>) => void;
}>): boolean {
  const { meter, absorb, nominations, counts } = input;
  const original = [...nominations.entries()];
  // Matching and this head are both subsets of original, so their union always fits maxRoots.
  const protectedHeadKeys = original.slice(0, Math.min(5, Math.floor(input.maxRoots / 3))).map(([key]) => key);
  meter.charge(original.length * 3, original.length * 24, "question time ordering and fallback");
  const domain = input.repository.readQuestionTimeDomain!(input.workspace, input.preference,
    [...new Set(original.map(([, row]) => row.source.root_key))], meter.remaining());
  absorb(domain.resources);
  if (domain.status !== "ready") {
    input.refusals.push({ stage: "nomination", phase: domain.reason });
    input.observeInventory?.(original, false, domain.reason);
    return true;
  }
  const matching = new Set(domain.matched_root_keys);
  const remaining = input.maxAttempts - counts.attempted;
  const lexical = remaining === 0 ? undefined : input.repository.readLexicalCandidates(
    input.workspace, input.navigation, remaining, meter.remaining(), input.preference);
  if (lexical !== undefined) {
    absorb(lexical.resources);
    if (lexical.resource_refusal !== null) input.refusals.push(lexical.resource_refusal);
  }
  const originalByKey = new Map(original);
  nominations.clear();
  for (const [key, row] of original) if (matching.has(row.source.root_key)) nominations.set(key, row);
  let completed = false;
  try {
    input.nominate(lexical?.candidates ?? [], protectedHeadKeys, originalByKey);
    completed = true;
  } finally {
    // Keys added only here were neither date-matched nor admitted by question-time lexical.
    const fallbackRestoredKeys = new Set<string>();
    for (const [key, row] of original) {
      if (nominations.size >= input.maxRoots) break;
      if (!nominations.has(key)) {
        nominations.set(key, row);
        fallbackRestoredKeys.add(key);
      }
    }
    // Counts describe final retained outcomes; paid attempts are never refunded.
    const displaced = original.filter(([key]) => !nominations.has(key)).length;
    counts.admitted -= displaced;
    counts.rejected += displaced;
    counts.nomination_limit += displaced;
    input.observeInventory?.(original, completed && (lexical === undefined || lexical.completion === "complete"));
    input.beforeFinalRetention?.(original, fallbackRestoredKeys);
    input.ordered([...nominations.keys()]);
    if (input.occurrences !== undefined) input.occurrences.splice(0, input.occurrences.length,
      ...input.occurrences.filter(row => nominations.has(sourceIndexNativeRootKey(row.source))));
  }
  return lexical !== undefined && lexical.completion !== "complete";
}

export type QuestionTimeIndexMemberPrefix = Readonly<{
  unrestrictedLexical: readonly { source: SourceIndexTarget }[];
  unrestrictedVector: readonly { source: SourceIndexTarget }[];
  unrestrictedRawVector?: readonly { source: SourceIndexTarget }[];
  unrestrictedStatementVector?: readonly { source: SourceIndexTarget }[];
  cursor: Readonly<{ lexicalIndex: number; vectorIndex: number; takeLexical: boolean }>;
  originalPrefix: readonly (readonly [string, SourceIndexTarget])[];
}>;

type QuestionTimeIndexMemberInput = QuestionTimeIndexMemberPrefix & Readonly<{
  targetCount: number;
  maxExtraAttempts: number;
  nominationKeys: Iterable<string>;
  indexMemberKeys: ReadonlySet<string>;
  indexMembers: readonly SourceIndexTarget[];
  retainIndexMember: (key: string, source: SourceIndexTarget) => void;
  repository: SourceIndexQueryRepository;
  vectorBinding: SourceIndexVectorBinding | null;
  unboundAdmissions: ReadonlyMap<string, SourceIndexQueryAdmission>;
  boundAdmissions: ReadonlyMap<string, SourceIndexQueryAdmission>;
  admitScope: SourceIndexScopeAdmission;
  listingMeter?: SourceSemanticResourceLedger;
}>;

export type ScoredVectorRoot = Readonly<{
  source: SourceIndexTarget; vector: NonNullable<SourceIndexRootNomination["vector"]>;
}>;

export type DualLaneVectorCursor = {
  vectorIndex: number;
  rawIndex: number;
  preferRaw: boolean;
  emittedRank: number;
  emittedKeys: Set<string>;
};

export function createDualLaneVectorCursor(vectorIndex = 0): DualLaneVectorCursor {
  return { vectorIndex, rawIndex: 0, preferRaw: false, emittedRank: 0, emittedKeys: new Set<string>() };
}

function advanceDualLaneCursors(
  mixed: readonly ScoredVectorRoot[],
  raw: readonly ScoredVectorRoot[],
  seenKeys: ReadonlyMap<string, unknown>,
  cursor: DualLaneVectorCursor
): void {
  while (cursor.vectorIndex < mixed.length && cursor.emittedKeys.has(sourceIndexNativeRootKey(mixed[cursor.vectorIndex]!.source))) {
    cursor.vectorIndex++;
  }
  while (cursor.rawIndex < raw.length) {
    const key = sourceIndexNativeRootKey(raw[cursor.rawIndex]!.source);
    if (!seenKeys.has(key) && !cursor.emittedKeys.has(key)) break;
    cursor.rawIndex++;
  }
}

function emitDualLaneVector(candidate: ScoredVectorRoot, cursor: DualLaneVectorCursor): ScoredVectorRoot {
  cursor.emittedKeys.add(sourceIndexNativeRootKey(candidate.source));
  const rank = ++cursor.emittedRank;
  return candidate.vector.rank === rank ? candidate : { source: candidate.source, vector: { ...candidate.vector, rank } };
}

/** Alternates mixed best-window vectors with unseen raw-window roots so auxiliary statements cannot starve raw dialogue turns. */
export function takeDualLaneVectorCandidate(
  mixed: readonly ScoredVectorRoot[],
  raw: readonly ScoredVectorRoot[],
  dualLaneActive: boolean,
  seenKeys: ReadonlyMap<string, unknown>,
  cursor: DualLaneVectorCursor
): ScoredVectorRoot | null {
  if (!dualLaneActive || raw.length === 0) {
    return cursor.vectorIndex < mixed.length ? mixed[cursor.vectorIndex++]! : null;
  }
  advanceDualLaneCursors(mixed, raw, seenKeys, cursor);
  if (cursor.preferRaw && cursor.rawIndex < raw.length) {
    cursor.preferRaw = false;
    return emitDualLaneVector(raw[cursor.rawIndex++]!, cursor);
  }
  cursor.preferRaw = false;
  if (cursor.vectorIndex < mixed.length) {
    cursor.preferRaw = true;
    return emitDualLaneVector(mixed[cursor.vectorIndex++]!, cursor);
  }
  if (cursor.rawIndex < raw.length) {
    return emitDualLaneVector(raw[cursor.rawIndex++]!, cursor);
  }
  return null;
}

export function hasPendingVectorCandidate(
  mixed: readonly ScoredVectorRoot[],
  raw: readonly ScoredVectorRoot[],
  dualLaneActive: boolean,
  seenKeys: ReadonlyMap<string, unknown>,
  cursor: DualLaneVectorCursor
): boolean {
  if (!dualLaneActive || raw.length === 0) return cursor.vectorIndex < mixed.length;
  advanceDualLaneCursors(mixed, raw, seenKeys, cursor);
  return cursor.vectorIndex < mixed.length || cursor.rawIndex < raw.length;
}

function compareVectorKey(left: string, right: string): number { return left < right ? -1 : left > right ? 1 : 0; }

export function recordOverflowVectorCandidate(
  best: Map<string, ScoredVectorRoot>,
  key: string,
  candidate: SourceIndexVectorCandidate,
  cosine: number,
  meter: SourceSemanticResourceLedger
): void {
  meter.charge(VECTOR_COST.lookup_work, 0, "source vector overflow lookup");
  const previous = best.get(key);
  if (previous !== undefined && (previous.vector.cosine > cosine || previous.vector.cosine === cosine &&
      compareVectorKey(previous.vector.window.window_id, candidate.window.window_id) <= 0)) return;
  meter.charge(VECTOR_COST.replacement_work, VECTOR_COST.replacement_bytes
    + VECTOR_COST.key_bytes_per_character * key.length, "source vector overflow best-window retention");
  best.set(key, { source: candidate.source, vector: { rank: 0, cosine, window: candidate.window } });
}

export function rankOverflowVectorCandidates(
  best: ReadonlyMap<string, ScoredVectorRoot>,
  meter: SourceSemanticResourceLedger
): ScoredVectorRoot[] {
  meter.charge(VECTOR_COST.ordering_work, VECTOR_COST.ordering_bytes
    + best.size * VECTOR_COST.ordering_reference_bytes, "source vector overflow ordering");
  const ranked = [...best.values()];
  ranked.sort((left, right) => {
    meter.charge(VECTOR_COST.comparison_work, 0, "source vector overflow comparison");
    return right.vector.cosine - left.vector.cosine
      || compareVectorKey(left.source.root_key, right.source.root_key)
      || compareVectorKey(left.vector.window.window_id, right.vector.window.window_id);
  });
  return ranked.map((candidate, index) => ({ ...candidate, vector: { ...candidate.vector, rank: index + 1 } }));
}

/** Use the saved native order and the final ranked set. Tail reads share the pinned snapshot
 * but only spend the listing allowance. */
export function collectQuestionTimeIndexMembers(input: QuestionTimeIndexMemberInput): void {
  const { unrestrictedLexical, unrestrictedVector, unrestrictedRawVector, unrestrictedStatementVector,
    indexMembers, targetCount, retainIndexMember } = input;
  const seen = new Set([...input.nominationKeys, ...input.indexMemberKeys]);
  for (const [key, source] of input.originalPrefix) {
    if (indexMembers.length >= targetCount) return;
    if (seen.has(key)) continue;
    seen.add(key);
    retainIndexMember(key, source);
  }
  if (indexMembers.length >= targetCount) return;
  const listingMeter = input.listingMeter
    ?? new SourceSemanticResourceLedger({ work_units: 524_288, memory_bytes: 8 * 1024 * 1024 });
  if (unrestrictedRawVector !== undefined && unrestrictedRawVector.length > 0
      && unrestrictedStatementVector !== undefined && unrestrictedStatementVector.length > 0) {
    interleaveThreeWayIndexMembers({
      lanes: [unrestrictedLexical, unrestrictedRawVector, unrestrictedStatementVector],
      startLane: input.cursor.takeLexical ? 0 : 1,
      targetCount, maxExtraAttempts: input.maxExtraAttempts, seen, indexMembers, retainIndexMember,
      repository: input.repository, vectorBinding: input.vectorBinding,
      unboundAdmissions: input.unboundAdmissions, boundAdmissions: input.boundAdmissions,
      admitScope: input.admitScope, listingMeter
    });
    return;
  }
  if (input.maxExtraAttempts === 0) return;
  let { lexicalIndex, vectorIndex, takeLexical } = input.cursor;
  try {
    for (let extraAttempts = 0; extraAttempts < input.maxExtraAttempts && indexMembers.length < targetCount
      && (lexicalIndex < unrestrictedLexical.length || vectorIndex < unrestrictedVector.length); extraAttempts++) {
      const lexicalTurn: boolean = lexicalIndex < unrestrictedLexical.length && (takeLexical || vectorIndex >= unrestrictedVector.length);
      takeLexical = !lexicalTurn;
      const { source } = lexicalTurn ? unrestrictedLexical[lexicalIndex++]! : unrestrictedVector[vectorIndex++]!;
      listingMeter.charge(1, 0, "index member tail attempt");
      const key = sourceIndexNativeRootKey(source);
      if (seen.has(key)) continue;
      const admissions = lexicalTurn ? input.unboundAdmissions : input.boundAdmissions;
      let admission = admissions.get(source.root_key);
      if (admission !== undefined) {
        listingMeter.charge(1, 0, "index member admission reuse");
      } else {
        admission = input.repository.admitQueryCandidate(source, lexicalTurn ? null : input.vectorBinding, listingMeter.remaining());
        listingMeter.charge(admission.resources.work, admission.resources.memory_bytes, "index member candidate admission");
      }
      if (admission.status === "resource_limited") break;
      if (admission.status !== "ready") continue;
      listingMeter.charge(1 + (admission.scope_class?.length ?? 0), 0, "index member scope admission");
      if (input.admitScope(admission.scope_class, source) !== "admitted") continue;
      seen.add(key);
      retainIndexMember(key, source);
    }
  } catch {
    // Optional tail listing failures never abort ranked nominations or observation completion.
  }
}

/** Interleave [lexical, rawVector, statementVector] off the acquisition ledger, reusing prior admissions. */
export function interleaveThreeWayIndexMembers(input: Readonly<{
  lanes: readonly [
    readonly { source: SourceIndexTarget }[],
    readonly { source: SourceIndexTarget }[],
    readonly { source: SourceIndexTarget }[]
  ];
  startLane?: number;
  targetCount: number;
  maxExtraAttempts: number;
  seen: Set<string>;
  indexMembers: readonly SourceIndexTarget[];
  retainIndexMember: (key: string, source: SourceIndexTarget) => void;
  repository: SourceIndexQueryRepository;
  vectorBinding: SourceIndexVectorBinding | null;
  unboundAdmissions: ReadonlyMap<string, SourceIndexQueryAdmission>;
  boundAdmissions: ReadonlyMap<string, SourceIndexQueryAdmission>;
  admitScope: SourceIndexScopeAdmission;
  listingMeter?: SourceSemanticResourceLedger;
}>): void {
  const listingMeter = input.listingMeter
    ?? new SourceSemanticResourceLedger({ work_units: 524_288, memory_bytes: 8 * 1024 * 1024 });
  const { lanes, seen } = input;
  const cursors = [0, 0, 0];
  const blocked = [false, false, false];
  let lane = input.startLane ?? 0;
  let extraAttempts = 0;
  try {
    while (input.indexMembers.length < input.targetCount && lanes.some((rows, i) => !blocked[i] && cursors[i]! < rows.length)) {
      const rows = lanes[lane]!;
      while (!blocked[lane] && cursors[lane]! < rows.length) {
        const { source } = rows[cursors[lane]!]!;
        const key = sourceIndexNativeRootKey(source);
        if (seen.has(key)) { cursors[lane]!++; continue; }
        const lexicalTurn = lane === 0;
        const admissions = lexicalTurn ? input.unboundAdmissions : input.boundAdmissions;
        let admission = admissions.get(source.root_key);
        if (admission !== undefined) {
          cursors[lane]!++;
          listingMeter.charge(1, 0, "index member tail attempt");
          listingMeter.charge(1, 0, "index member admission reuse");
        } else if (extraAttempts < input.maxExtraAttempts) {
          cursors[lane]!++;
          extraAttempts++;
          listingMeter.charge(1, 0, "index member tail attempt");
          admission = input.repository.admitQueryCandidate(source, lexicalTurn ? null : input.vectorBinding, listingMeter.remaining());
          listingMeter.charge(admission.resources.work, admission.resources.memory_bytes, "index member candidate admission");
        } else {
          blocked[lane] = true;
          break;
        }
        if (admission.status === "resource_limited") return;
        if (admission.status !== "ready") continue;
        listingMeter.charge(1 + (admission.scope_class?.length ?? 0), 0, "index member scope admission");
        if (input.admitScope(admission.scope_class, source) !== "admitted") continue;
        seen.add(key);
        input.retainIndexMember(key, source);
        break;
      }
      lane = (lane + 1) % 3;
    }
  } catch {
    // Optional tail listing failures never abort ranked nominations or observation completion.
  }
}
