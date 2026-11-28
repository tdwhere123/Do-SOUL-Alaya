const INTERROGATIVE_PUNCT_RE = /[?？¿؟]/u;
const COMPACT_UTTERANCE_BYTES = 360;
const MILLIGRADE_CEILING = 1000;
const DEFAULT_DISCOURSE_MAX_HOPS = 4;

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
  max_hops?: number;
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

/** Evaluates the bottleneck hypergraph one hop layer at a time, so both scores and provenance obey the same bound. */
export function rankDiscourseHypergraphNeighbors(input: RankDiscourseHypergraphInput): readonly RankedDiscourseNeighbor[] {
  const requestedHops = input.max_hops ?? DEFAULT_DISCOURSE_MAX_HOPS;
  if (input.limit <= 0 || !Number.isSafeInteger(requestedHops) || requestedHops <= 0) return [];
  const maxHops = Math.min(requestedHops, input.edges.length);
  const outgoing = new Map<string, ClassifiedRoundEdge[]>();
  for (const edge of input.edges) {
    if (edge.from_root_id === edge.to_root_id) continue;
    const classified = classifyDiscourseCoupling(edge, input.turns.get(edge.from_root_id), input.turns.get(edge.to_root_id));
    const edges = outgoing.get(edge.from_root_id) ?? [];
    edges.push({ ...classified, target: edge.to_root_id, strength: clampMilligrade(edge.grade + classified.bonus) });
    outgoing.set(edge.from_root_id, edges);
  }
  const reached = new Map<string, RankedDiscourseNeighbor>();
  for (const anchor of input.anchors) propagateAnchor(anchor, outgoing, maxHops, reached);
  const candidates = [...reached.values()].filter(({ root_id }) => !input.exclude.has(root_id));

  candidates.sort((left, right) =>
    right.grade - left.grade ||
    left.min_anchor_rank - right.min_anchor_rank ||
    left.min_hop_distance - right.min_hop_distance ||
    (left.root_id < right.root_id ? -1 : left.root_id > right.root_id ? 1 : 0)
  );
  return candidates.slice(0, input.limit);
}

type ClassifiedRoundEdge = ReturnType<typeof classifyDiscourseCoupling> & Readonly<{ target: string; strength: number }>;
type TurnActivation = Pick<RankedDiscourseNeighbor, "grade" | "coupling">;

function propagateAnchor(anchor: DiscourseAnchorSeed, outgoing: ReadonlyMap<string, readonly ClassifiedRoundEdge[]>,
  maxHops: number, reached: Map<string, RankedDiscourseNeighbor>): void {
  let frontier = new Map<string, TurnActivation>([[anchor.root_id, {
    grade: clampMilligrade(anchor.base_grade ?? 960), coupling: "session_round"
  }]]);
  for (let hops = 1; hops <= maxHops && frontier.size > 0; hops += 1) {
    const next = new Map<string, TurnActivation>();
    for (const [root, prior] of frontier) {
      for (const edge of outgoing.get(root) ?? []) {
        if (edge.target === anchor.root_id) continue;
        const grade = Math.min(prior.grade - (hops === 1 ? 0 : edge.decay), edge.premiseGrade,
          edge.strength - (hops === 1 ? 0 : 25));
        if (grade <= 0) continue;
        const old = next.get(edge.target);
        if (old === undefined || grade > old.grade ||
            (grade === old.grade && COUPLING_RANK[edge.coupling] > COUPLING_RANK[old.coupling])) {
          next.set(edge.target, { grade, coupling: edge.coupling });
        }
      }
    }
    for (const [root_id, candidate] of next) {
      const old = reached.get(root_id);
      const betterGrade = old === undefined || candidate.grade > old.grade ||
        (candidate.grade === old.grade && COUPLING_RANK[candidate.coupling] > COUPLING_RANK[old.coupling]);
      reached.set(root_id, {
        root_id,
        grade: betterGrade ? candidate.grade : old!.grade,
        coupling: betterGrade ? candidate.coupling : old!.coupling,
        min_anchor_rank: Math.min(anchor.anchor_rank, old?.min_anchor_rank ?? Infinity),
        min_hop_distance: Math.min(hops, old?.min_hop_distance ?? Infinity)
      });
    }
    frontier = next;
  }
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
