import { solveBottleneckHypergraph, type BottleneckHyperedge } from "@do-soul/alaya-graph-algorithms";

const INTERROGATIVE_PUNCT_RE = /[?？¿؟]/u;
const COMPACT_UTTERANCE_BYTES = 360;
const MILLIGRADE_CEILING = 1000;

export type DiscourseAnchorSeed = Readonly<{
  root_id: string;
  anchor_rank: number;
  base_grade?: number;
}>;

export type DiscourseTurnSignals = Readonly<{
  root_id: string;
  speaker?: string | null;
  is_interrogative: boolean;
  body_bytes: number;
}>;

export type DiscourseRoundEdge = Readonly<{
  from_root_id: string;
  to_root_id: string;
  relation_kind: "prev_round_in_session" | "next_round_in_session";
  grade: number;
}>;

export type RankDiscourseHypergraphInput = Readonly<{
  anchors: readonly DiscourseAnchorSeed[];
  turns: ReadonlyMap<string, DiscourseTurnSignals>;
  edges: readonly DiscourseRoundEdge[];
  exclude: ReadonlySet<string>;
  limit: number;
}>;

export type RankedDiscourseNeighbor = Readonly<{
  root_id: string;
  grade: number;
  min_anchor_rank: number;
  min_hop_distance: number;
  coupling: "qa_prompt_reply" | "anaphoric_antecedent" | "speaker_turn" | "session_round";
}>;

/** Extracts language-agnostic structural turn signals from a raw source snippet without word lists. */
export function extractDiscourseTurnSignals(
  rootId: string,
  bodySnippet: string,
  bodyBytes: number,
  recordedSpeaker?: string | null
): DiscourseTurnSignals {
  const speaker = resolveSpeakerToken(bodySnippet, recordedSpeaker);
  return {
    root_id: rootId,
    speaker,
    is_interrogative: INTERROGATIVE_PUNCT_RE.test(bodySnippet),
    body_bytes: Math.max(0, bodyBytes)
  };
}

/**
 * Propagates seed activation across multi-premise discourse hyperedges via exact BottleneckHypergraph
 * fixed-point iteration (Lemma 1.1). Each transition requires both an active anchor/predecessor turn
 * and a satisfied discourse-coupling premise, promoting Q&A prompt/reply and short anaphoric turns
 * while preserving deterministic equal-grade anchor-rank ordering.
 */
export function rankDiscourseHypergraphNeighbors(input: RankDiscourseHypergraphInput): readonly RankedDiscourseNeighbor[] {
  if (input.limit <= 0 || input.anchors.length === 0 || input.edges.length === 0) return [];
  const nodeIds = new Set<string>();
  const seeds = new Map<string, number>();
  const anchorRankByRoot = new Map<string, number>();

  for (const anchor of input.anchors) {
    nodeIds.add(anchor.root_id);
    const prevGrade = seeds.get(anchor.root_id) ?? 0;
    const nextGrade = clampMilligrade(anchor.base_grade ?? 960);
    if (nextGrade > prevGrade) seeds.set(anchor.root_id, nextGrade);
    const prevRank = anchorRankByRoot.get(anchor.root_id);
    if (prevRank === undefined || anchor.anchor_rank < prevRank) {
      anchorRankByRoot.set(anchor.root_id, anchor.anchor_rank);
    }
  }

  const hyperedges: BottleneckHyperedge[] = [];
  const bestCoupling = new Map<string, RankedDiscourseNeighbor["coupling"]>();
  const outgoing = new Map<string, string[]>();

  input.edges.forEach((edge, idx) => {
    if (edge.from_root_id === edge.to_root_id) return;
    nodeIds.add(edge.from_root_id);
    nodeIds.add(edge.to_root_id);
    const list = outgoing.get(edge.from_root_id) ?? [];
    list.push(edge.to_root_id);
    outgoing.set(edge.from_root_id, list);

    const fromTurn = input.turns.get(edge.from_root_id);
    const toTurn = input.turns.get(edge.to_root_id);
    const classified = classifyDiscourseCoupling(edge, fromTurn, toTurn);
    const premiseId = `discourse:${idx}:${classified.coupling}`;
    nodeIds.add(premiseId);
    seeds.set(premiseId, classified.premiseGrade);
    recordCoupling(bestCoupling, edge.to_root_id, classified.coupling);

    const isDirectAnchor = anchorRankByRoot.has(edge.from_root_id);
    const strength = clampMilligrade(edge.grade + classified.bonus - (isDirectAnchor ? 0 : 25));
    hyperedges.push({
      id: `he:${idx}`,
      kind: "and",
      from: [edge.from_root_id, premiseId],
      to: edge.to_root_id,
      strength
    });
  });

  if (hyperedges.length === 0) return [];
  const solved = solveBottleneckHypergraph({
    nodeIds: [...nodeIds],
    seeds,
    edges: hyperedges,
    bottom: 0,
    top: MILLIGRADE_CEILING
  });

  const provenance = computeAnchorReachProvenance(anchorRankByRoot, outgoing);
  const candidates: RankedDiscourseNeighbor[] = [];
  for (const [nodeId, grade] of solved.values) {
    if (grade <= 0 || nodeId.startsWith("discourse:") || input.exclude.has(nodeId)) continue;
    const reach = provenance.get(nodeId);
    if (reach === undefined) continue;
    candidates.push({
      root_id: nodeId,
      grade,
      min_anchor_rank: reach.minRank,
      min_hop_distance: reach.minHops,
      coupling: bestCoupling.get(nodeId) ?? "session_round"
    });
  }

  candidates.sort((left, right) =>
    right.grade - left.grade ||
    left.min_anchor_rank - right.min_anchor_rank ||
    left.min_hop_distance - right.min_hop_distance ||
    (left.root_id < right.root_id ? -1 : left.root_id > right.root_id ? 1 : 0)
  );
  return candidates.slice(0, input.limit);
}

function classifyDiscourseCoupling(
  edge: DiscourseRoundEdge,
  fromTurn: DiscourseTurnSignals | undefined,
  toTurn: DiscourseTurnSignals | undefined
): Readonly<{ coupling: RankedDiscourseNeighbor["coupling"]; premiseGrade: number; bonus: number; decay: number }> {
  const speakerSwitched =
    fromTurn?.speaker != null && toTurn?.speaker != null && fromTurn.speaker !== toTurn.speaker;
  if (edge.relation_kind === "next_round_in_session" && fromTurn?.is_interrogative === true) {
    return { coupling: "qa_prompt_reply", premiseGrade: 990, bonus: 45, decay: 10 };
  }
  if (
    edge.relation_kind === "prev_round_in_session" &&
    (toTurn?.is_interrogative === true || (fromTurn !== undefined && fromTurn.body_bytes <= COMPACT_UTTERANCE_BYTES && speakerSwitched))
  ) {
    return { coupling: "anaphoric_antecedent", premiseGrade: 980, bonus: 35, decay: 15 };
  }
  if (speakerSwitched) {
    return { coupling: "speaker_turn", premiseGrade: 950, bonus: 15, decay: 20 };
  }
  return { coupling: "session_round", premiseGrade: 920, bonus: 0, decay: 30 };
}

const COUPLING_RANK: Readonly<Record<RankedDiscourseNeighbor["coupling"], number>> = {
  qa_prompt_reply: 4,
  anaphoric_antecedent: 3,
  speaker_turn: 2,
  session_round: 1
};

function recordCoupling(
  map: Map<string, RankedDiscourseNeighbor["coupling"]>,
  rootId: string,
  coupling: RankedDiscourseNeighbor["coupling"]
): void {
  const prev = map.get(rootId);
  if (prev === undefined || COUPLING_RANK[coupling] > COUPLING_RANK[prev]) {
    map.set(rootId, coupling);
  }
}

function computeAnchorReachProvenance(
  anchorRankByRoot: ReadonlyMap<string, number>,
  outgoing: ReadonlyMap<string, readonly string[]>
): ReadonlyMap<string, Readonly<{ minRank: number; minHops: number }>> {
  const best = new Map<string, { minRank: number; minHops: number }>();
  const queue: Array<{ id: string; rank: number; hops: number }> = [];
  for (const [rootId, rank] of anchorRankByRoot) {
    best.set(rootId, { minRank: rank, minHops: 0 });
    queue.push({ id: rootId, rank, hops: 0 });
  }
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++]!;
    if (cur.hops >= 2) continue;
    for (const nextId of outgoing.get(cur.id) ?? []) {
      const nextHops = cur.hops + 1;
      const prev = best.get(nextId);
      if (prev === undefined || cur.rank < prev.minRank || (cur.rank === prev.minRank && nextHops < prev.minHops)) {
        best.set(nextId, { minRank: cur.rank, minHops: nextHops });
        queue.push({ id: nextId, rank: cur.rank, hops: nextHops });
      }
    }
  }
  return best;
}

function resolveSpeakerToken(snippet: string, recordedSpeaker?: string | null): string | null {
  let rest = snippet.normalize("NFKC");
  let candidate: string | null = null;
  for (let depth = 0; depth < 2; depth += 1) {
    const match = /^\s*([^\s:\n][^:\n]{0,40}):\s+/u.exec(rest);
    if (match === null) break;
    const label = match[1]!.trim().toLowerCase();
    rest = rest.slice(match[0].length);
    if (label !== "user" && label !== "system" && label !== "assistant") {
      return label;
    }
    candidate = label;
  }
  if (recordedSpeaker != null && recordedSpeaker.trim().length > 0) {
    return recordedSpeaker.trim().toLowerCase();
  }
  return candidate;
}

function clampMilligrade(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(MILLIGRADE_CEILING, Math.trunc(value)));
}
