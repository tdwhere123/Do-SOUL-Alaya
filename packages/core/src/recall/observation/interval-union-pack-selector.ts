import {
  PackCandidatePassageSchema,
  SourceSemanticResourceExhausted,
  type IssuedSpanEntry,
  type MentionEvaluationPolicy,
  type PackCandidatePassage,
  type PackSelectionResult,
  type SourceSemanticResourceLedger
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import {
  collectActiveSpansById,
  evaluateMentionRelationGraph,
  type MentionObservationStore
} from "./mention-relation-graph.js";
import { isMentionPhysicallyCovered, mergeVersionedPhysicalIntervals } from "./physical-interval-coverage.js";

export type PackRelationContext = Readonly<{
  store: MentionObservationStore;
  policy: MentionEvaluationPolicy;
  candidate_mention_ids: ReadonlyMap<string, readonly string[]>;
}>;

export type SelectIntervalUnionPackInput = Readonly<{
  candidates: readonly PackCandidatePassage[];
  max_slots: number;
  max_source_bytes: number;
  incumbent_candidate_ids?: readonly string[];
  relation_context?: PackRelationContext;
  meter: SourceSemanticResourceLedger;
}>;

type PackScore = Readonly<{
  min_distinct: number;
  max_distinct: number;
  obligation_count: number;
  slot_count: number;
  interval_union_bytes: number;
  access_position_sum: number;
  covered_obligations: readonly string[];
}>;

/** Computes exact union byte size over version-consistent physical intervals plus candidate framing bytes. */
export function computeVersionedIntervalUnionBytes(selected: readonly PackCandidatePassage[]): number {
  let framing = 0;
  const intervals = [];
  for (const candidate of selected) {
    framing += candidate.framing_bytes ?? 0;
    intervals.push(...candidate.intervals);
  }
  const merged = mergeVersionedPhysicalIntervals(intervals);
  let intervalBytes = 0;
  for (const ranges of merged.values()) {
    for (const range of ranges) intervalBytes += range.end_byte - range.start_byte;
  }
  return intervalBytes + framing;
}

/** Bounded Algorithm D branch-and-bound joint selector over interval-union packs with incumbent retention. */
export function selectJointIntervalUnionPack(input: SelectIntervalUnionPackInput): PackSelectionResult {
  const candidates = input.candidates.map((c) => PackCandidatePassageSchema.parse(c));
  const byId = new Map<string, PackCandidatePassage>();
  for (const candidate of candidates) {
    if (byId.has(candidate.candidate_id)) {
      throw new CoreError("VALIDATION", `duplicate pack candidate_id ${candidate.candidate_id}`);
    }
    byId.set(candidate.candidate_id, candidate);
  }
  const incumbent = resolveIncumbent(input.incumbent_candidate_ids, byId, input.max_slots, input.max_source_bytes);
  let bestSelected: PackCandidatePassage[] = incumbent;
  let bestScore: PackScore | null = incumbent.length === 0 ? emptyPackScore() : null;
  let nodesVisited = 0;
  let exhausted = false;

  try {
    input.meter.retain(candidates, "interval-union pack candidates");
    input.meter.charge(1, 64, "interval-union pack admission");
    if (incumbent.length > 0) {
      const incumbentScore = evaluatePack(incumbent, input.relation_context, undefined, input.meter);
      if (incumbentScore === null) {
        throw new CoreError("VALIDATION", "incumbent pack contains conflicting mention evidence");
      }
      bestScore = incumbentScore;
    }

    const activeSpansById = input.relation_context === undefined ? undefined : collectActiveSpansById(input.relation_context.store);
    const potentialByCandidate = new Map<string, number>();
    for (const candidate of candidates) {
      potentialByCandidate.set(candidate.candidate_id, upperGainForCandidate(candidate, input.relation_context, activeSpansById));
    }
    const ordered = [...candidates].sort(
      (a, b) => (potentialByCandidate.get(b.candidate_id)! - potentialByCandidate.get(a.candidate_id)!)
        || a.access_position - b.access_position
    );

    const search = (index: number, current: PackCandidatePassage[], usedRoots: Set<string>): void => {
      nodesVisited += 1;
      input.meter.charge(1, 32, "algorithm-d branch node");
      if (current.length > 0) {
        const bytes = computeVersionedIntervalUnionBytes(current);
        if (bytes > input.max_source_bytes) return;
        const score = evaluatePack(current, input.relation_context, bytes, input.meter);
        if (score !== null && isStrictlyBetter(score, bestScore)) {
          bestSelected = [...current];
          bestScore = score;
        }
      }
      if (current.length >= input.max_slots || index >= ordered.length) return;
      if (!canBeatBest(current, ordered, index, input.max_slots, bestScore, input.relation_context, potentialByCandidate, input.meter)) {
        return;
      }
      const candidate = ordered[index]!;
      if (!usedRoots.has(candidate.root_id)) {
        usedRoots.add(candidate.root_id);
        current.push(candidate);
        search(index + 1, current, usedRoots);
        current.pop();
        usedRoots.delete(candidate.root_id);
      }
      search(index + 1, current, usedRoots);
    };

    search(0, [], new Set());
  } catch (error) {
    if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
    if (bestSelected.length > 0 && bestScore === null) throw error;
    exhausted = true;
  }

  const finalScore = bestScore ?? emptyPackScore();
  return {
    status: exhausted ? "incumbent_retained_on_exhaustion" : "optimal",
    selected_candidate_ids: bestSelected.map((c) => c.candidate_id),
    selected_roots: [...new Set(bestSelected.map((c) => c.root_id))],
    total_slots: bestSelected.length,
    total_interval_union_bytes: finalScore.interval_union_bytes,
    covered_obligations: finalScore.covered_obligations,
    certified_min_distinct: finalScore.min_distinct,
    certified_max_distinct: finalScore.max_distinct,
    search_nodes_visited: nodesVisited,
    used_incumbent_fallback: exhausted
  };
}

function emptyPackScore(): PackScore {
  return {
    min_distinct: 0,
    max_distinct: 0,
    obligation_count: 0,
    slot_count: 0,
    interval_union_bytes: 0,
    access_position_sum: 0,
    covered_obligations: []
  };
}

function resolveIncumbent(
  incumbentIds: readonly string[] | undefined,
  byId: ReadonlyMap<string, PackCandidatePassage>,
  maxSlots: number,
  maxSourceBytes: number
): PackCandidatePassage[] {
  if (incumbentIds === undefined || incumbentIds.length === 0) return [];
  const resolved = incumbentIds.map((id) => {
    const item = byId.get(id);
    if (item === undefined) throw new CoreError("NOT_FOUND", `incumbent candidate ${id} is absent`);
    return item;
  });
  const uniqueRoots = new Set(resolved.map((c) => c.root_id));
  if (resolved.length > maxSlots || uniqueRoots.size !== resolved.length) {
    throw new CoreError("VALIDATION", "incumbent exceeds slot limit or repeats a source root");
  }
  if (computeVersionedIntervalUnionBytes(resolved) > maxSourceBytes) {
    throw new CoreError("VALIDATION", "incumbent exceeds max_source_bytes");
  }
  return resolved;
}

function evaluatePack(
  selected: readonly PackCandidatePassage[],
  relationContext: PackRelationContext | undefined,
  precomputedBytes?: number,
  meter?: SourceSemanticResourceLedger
): PackScore | null {
  const obligations = new Set<string>();
  let accessSum = 0;
  for (const item of selected) {
    accessSum += item.access_position;
    for (const ob of item.obligation_ids) obligations.add(ob);
  }
  const covered = [...obligations].sort();
  const intervalBytes = precomputedBytes ?? computeVersionedIntervalUnionBytes(selected);

  if (relationContext === undefined) {
    const unlocked = new Set(selected.flatMap((c) => c.unlocked_component_ids));
    return {
      min_distinct: unlocked.size,
      max_distinct: unlocked.size,
      obligation_count: covered.length,
      slot_count: selected.length,
      interval_union_bytes: intervalBytes,
      access_position_sum: accessSum,
      covered_obligations: covered
    };
  }

  const mentionIds = new Set<string>();
  for (const item of selected) {
    for (const id of relationContext.candidate_mention_ids.get(item.candidate_id) ?? []) mentionIds.add(id);
  }
  const deliveredIntervals = selected.flatMap((item) => item.intervals);
  const cert = evaluateMentionRelationGraph(relationContext.store, relationContext.policy, {
    mention_ids: mentionIds,
    delivered_intervals: deliveredIntervals,
    ...(meter === undefined ? {} : { meter })
  });
  if (cert.status === "conflict") return null;
  return {
    min_distinct: cert.min_distinct,
    max_distinct: cert.max_distinct,
    obligation_count: covered.length,
    slot_count: selected.length,
    interval_union_bytes: intervalBytes,
    access_position_sum: accessSum,
    covered_obligations: covered
  };
}

function upperGainForCandidate(
  candidate: PackCandidatePassage,
  relationContext: PackRelationContext | undefined,
  activeSpansById?: ReadonlyMap<string, IssuedSpanEntry>
): number {
  if (relationContext === undefined) return candidate.unlocked_component_ids.length;
  const ids = relationContext.candidate_mention_ids.get(candidate.candidate_id) ?? [];
  const allowedStates = new Set(relationContext.policy.allowed_realization_states);
  const merged = mergeVersionedPhysicalIntervals(candidate.intervals);
  const spanMap = activeSpansById ?? collectActiveSpansById(relationContext.store);
  let potential = 0;
  for (const id of ids) {
    const m = relationContext.store.mentionsById.get(id);
    if (m === undefined) continue;
    if (m.holder_role.status === "attributed" && !m.holder_role.target_matches_question_subject) continue;
    if (!allowedStates.has(m.realization_state)) continue;
    if (
      relationContext.policy.temporal_requirement === "within_window" &&
      m.temporal_qualification.status === "qualified" &&
      m.temporal_qualification.compatibility === "outside_window"
    ) {
      continue;
    }
    if (!isMentionPhysicallyCovered(m, spanMap, merged)) continue;
    potential += 1;
  }
  return potential;
}

function canBeatBest(
  current: readonly PackCandidatePassage[],
  ordered: readonly PackCandidatePassage[],
  startIndex: number,
  maxSlots: number,
  best: PackScore | null,
  relationContext: PackRelationContext | undefined,
  potentialByCandidate: ReadonlyMap<string, number>,
  meter?: SourceSemanticResourceLedger
): boolean {
  if (best === null) return true;
  const remainingSlots = maxSlots - current.length;
  if (remainingSlots <= 0) return false;
  const currentScore = evaluatePack(current, relationContext, undefined, meter);
  const baseUpper = currentScore === null ? 0 : currentScore.max_distinct + currentUndatedBridgeCount(current, relationContext, meter);
  const topGains: number[] = [];
  const unionObligations = new Set(current.flatMap((c) => c.obligation_ids));
  for (let i = startIndex; i < ordered.length; i += 1) {
    const item = ordered[i]!;
    topGains.push(potentialByCandidate.get(item.candidate_id) ?? 0);
    for (const ob of item.obligation_ids) unionObligations.add(ob);
  }
  topGains.sort((a, b) => b - a);
  const maxPossibleDistinct = baseUpper + topGains.slice(0, remainingSlots).reduce((sum, v) => sum + v, 0);
  if (maxPossibleDistinct > best.min_distinct) return true;
  if (maxPossibleDistinct < best.min_distinct) return false;
  if (maxPossibleDistinct > best.max_distinct) return true;
  if (maxPossibleDistinct < best.max_distinct) return false;
  return unionObligations.size >= best.obligation_count;
}

function currentUndatedBridgeCount(
  current: readonly PackCandidatePassage[],
  relationContext: PackRelationContext | undefined,
  meter?: SourceSemanticResourceLedger
): number {
  if (relationContext === undefined || relationContext.policy.temporal_requirement !== "within_window") return 0;
  const mentionIds = new Set<string>();
  for (const item of current) {
    for (const id of relationContext.candidate_mention_ids.get(item.candidate_id) ?? []) mentionIds.add(id);
  }
  const undated = evaluateMentionRelationGraph(relationContext.store, {
    ...relationContext.policy,
    temporal_requirement: "any"
  }, {
    mention_ids: mentionIds,
    delivered_intervals: current.flatMap((item) => item.intervals),
    ...(meter === undefined ? {} : { meter })
  });
  return undated.components.filter(
    (c) => !c.has_internal_difference_conflict && !c.has_qualifier_conflict && c.holder_matches_subject && c.temporal.status === "undated"
  ).length;
}

function isStrictlyBetter(candidate: PackScore, incumbent: PackScore | null): boolean {
  if (incumbent === null) return true;
  if (candidate.min_distinct !== incumbent.min_distinct) return candidate.min_distinct > incumbent.min_distinct;
  if (candidate.max_distinct !== incumbent.max_distinct) return candidate.max_distinct > incumbent.max_distinct;
  if (candidate.obligation_count !== incumbent.obligation_count) return candidate.obligation_count > incumbent.obligation_count;
  if (
    candidate.min_distinct === 0 &&
    incumbent.min_distinct === 0 &&
    candidate.max_distinct === 0 &&
    incumbent.max_distinct === 0 &&
    candidate.obligation_count === 0 &&
    incumbent.obligation_count === 0 &&
    candidate.slot_count !== incumbent.slot_count
  ) {
    return candidate.slot_count > incumbent.slot_count;
  }
  if (candidate.access_position_sum !== incumbent.access_position_sum) {
    return candidate.access_position_sum < incumbent.access_position_sum;
  }
  return candidate.interval_union_bytes < incumbent.interval_union_bytes;
}
