import { solveMaxMinField, type MaxMinTransition } from "@do-soul/alaya-graph-algorithms";
import { canonicalJson, type SourceSemanticResourceLedger } from "@do-soul/alaya-protocol";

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

export type FieldSessionNavigationInput = Readonly<{
  anchors: readonly DiscourseAnchorSeed[];
  turns: ReadonlyMap<string, DiscourseTurnSignals>;
  edges: readonly DiscourseRoundEdge[];
  exclude: ReadonlySet<string>;
  limit: number;
  max_hops?: number;
  meter?: SourceSemanticResourceLedger;
}>;

export type FieldSessionNeighbor = Readonly<{
  root_id: string;
  grade: number;
  min_anchor_rank: number;
  min_hop_distance: number;
  coupling: "qa_prompt_reply" | "previous_turn_candidate" | "speaker_turn" | "session_round";
}>;

/** Extracts language-agnostic structural turn signals from a raw source snippet without word lists. */
export function extractDiscourseTurnSignals(
  rootId: string,
  bodySnippet: string,
  bodyBytes: number,
  recordedSpeaker?: string | null
): DiscourseTurnSignals {
  const speaker = recordedSpeaker?.normalize("NFKC").trim().toLowerCase() || null;
  return {
    root_id: rootId,
    speaker,
    is_interrogative: INTERROGATIVE_PUNCT_RE.test(bodySnippet),
    body_bytes: Math.max(0, bodyBytes)
  };
}

/** Project navigation-only turn edges to a bounded product and solve it through the field kernel. */
export function rankFieldSessionNeighbors(input: FieldSessionNavigationInput): readonly FieldSessionNeighbor[] {
  const requested = input.max_hops ?? DEFAULT_DISCOURSE_MAX_HOPS;
  if (input.limit <= 0 || !Number.isSafeInteger(requested) || requested <= 0) return [];
  const maxHops = Math.min(requested, input.edges.length);
  const outgoing = new Map<string, ClassifiedRoundEdge[]>();
  for (const edge of input.edges) {
    if (edge.from_root_id === edge.to_root_id) continue;
    const coupling = classifyDiscourseCoupling(edge, input.turns.get(edge.from_root_id), input.turns.get(edge.to_root_id));
    const list = outgoing.get(edge.from_root_id) ?? [];
    list.push({ ...coupling, target: edge.to_root_id, strength: clampMilligrade(edge.grade + coupling.bonus) });
    outgoing.set(edge.from_root_id, list);
  }
  const reached = new Map<string, FieldSessionNeighbor>();
  for (const anchor of input.anchors) {
    const product = sessionNavigationProduct(anchor.root_id, outgoing, maxHops, input.meter);
    const values = solveMaxMinField({
      nodeIds: [...product.nodes.keys()], transitions: product.transitions,
      seeds: new Map([[product.seed, clampMilligrade(anchor.base_grade ?? 960)]]), bottom: 0, top: MILLIGRADE_CEILING + 30 * maxHops
    }).values;
    for (const transition of product.transitions) {
      const parentGrade = values.get(transition.from);
      if (parentGrade === undefined) continue;
      const node = product.nodes.get(transition.to)!;
      const grade = Math.min(parentGrade, transition.strength) - node.decay;
      if (grade <= 0 || input.exclude.has(node.root)) continue;
      recordNavigationRank(reached, node, grade, transition.coupling, anchor.anchor_rank);
    }
  }
  return [...reached.values()].sort((a, b) => b.grade - a.grade || a.min_anchor_rank - b.min_anchor_rank ||
    a.min_hop_distance - b.min_hop_distance || a.root_id.localeCompare(b.root_id)).slice(0, input.limit);
}

type ClassifiedRoundEdge = ReturnType<typeof classifyDiscourseCoupling> & Readonly<{ target: string; strength: number }>;
type NavigationNode = Readonly<{ root: string; hops: number; decay: number }>;
type NavigationTransition = MaxMinTransition & Readonly<{ coupling: FieldSessionNeighbor["coupling"] }>;

function sessionNavigationProduct(root: string, outgoing: ReadonlyMap<string, readonly ClassifiedRoundEdge[]>,
  maxHops: number, meter: SourceSemanticResourceLedger | undefined) {
  const seed = canonicalJson([root, 0, 0]);
  const nodes = new Map<string, NavigationNode>([[seed, { root, hops: 0, decay: 0 }]]);
  const transitions: NavigationTransition[] = [];
  // Store an offset potential alongside each product node. Adding the accumulated hop penalty
  // back to its grade turns an attenuated step into an ordinary max-min transition.
  for (const [from, node] of nodes) {
    if (node.hops === maxHops) continue;
    for (const edge of outgoing.get(node.root) ?? []) {
      if (edge.target === root) continue;
      if (meter !== undefined && (meter.work < 3 || meter.bytes < 144)) return { seed, nodes, transitions };
      meter?.charge(3, 144, "field session navigation edge");
      const hops = node.hops + 1, decay = node.decay + (hops === 1 ? 0 : edge.decay);
      const to = canonicalJson([edge.target, hops, decay]);
      const strength = Math.min(edge.premiseGrade, edge.strength - (hops === 1 ? 0 : 25)) + decay;
      if (strength <= decay) continue;
      nodes.set(to, { root: edge.target, hops, decay });
      transitions.push({ from, to, strength, coupling: edge.coupling });
    }
  }
  return { seed, nodes, transitions };
}

function recordNavigationRank(reached: Map<string, FieldSessionNeighbor>, node: NavigationNode, grade: number,
  coupling: FieldSessionNeighbor["coupling"], anchorRank: number): void {
  const existing = reached.get(node.root);
  const preferred = existing === undefined || grade > existing.grade ||
    (grade === existing.grade && COUPLING_RANK[coupling] > COUPLING_RANK[existing.coupling]);
  reached.set(node.root, {
    root_id: node.root, grade: preferred ? grade : existing.grade, coupling: preferred ? coupling : existing.coupling,
    min_hop_distance: Math.min(node.hops, existing?.min_hop_distance ?? Infinity),
    min_anchor_rank: Math.min(anchorRank, existing?.min_anchor_rank ?? Infinity)
  });
}

function classifyDiscourseCoupling(
  edge: DiscourseRoundEdge,
  fromTurn: DiscourseTurnSignals | undefined,
  toTurn: DiscourseTurnSignals | undefined
): Readonly<{ coupling: FieldSessionNeighbor["coupling"]; premiseGrade: number; bonus: number; decay: number }> {
  const speakerSwitched =
    fromTurn?.speaker != null && toTurn?.speaker != null && fromTurn.speaker !== toTurn.speaker;
  if (edge.relation_kind === "next_round_in_session" && fromTurn?.is_interrogative === true) {
    return { coupling: "qa_prompt_reply", premiseGrade: 990, bonus: 45, decay: 10 };
  }
  if (
    edge.relation_kind === "prev_round_in_session" &&
    (toTurn?.is_interrogative === true || (fromTurn !== undefined && fromTurn.body_bytes <= COMPACT_UTTERANCE_BYTES && speakerSwitched))
  ) {
    return { coupling: "previous_turn_candidate", premiseGrade: 980, bonus: 35, decay: 15 };
  }
  if (speakerSwitched) {
    return { coupling: "speaker_turn", premiseGrade: 950, bonus: 15, decay: 20 };
  }
  return { coupling: "session_round", premiseGrade: 920, bonus: 0, decay: 30 };
}

const COUPLING_RANK: Readonly<Record<FieldSessionNeighbor["coupling"], number>> = {
  qa_prompt_reply: 4,
  previous_turn_candidate: 3,
  speaker_turn: 2,
  session_round: 1
};

function clampMilligrade(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(MILLIGRADE_CEILING, Math.trunc(value)));
}
