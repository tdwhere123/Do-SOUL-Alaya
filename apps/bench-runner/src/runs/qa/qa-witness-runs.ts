import { deduplicateQaPassages, qaAnchorPositions, qaVerifiedWitnessKeys, type QaDeliveredCandidate } from "./qa-public-recall.js";

export interface QaWitnessRun {
  readonly passages: readonly QaDeliveredCandidate[];
  readonly focalIndex: number;
}

function addPosition(
  coordinates: Map<string, Map<number, number[]>>, key: readonly string[], position: number, index: number
): void {
  if (!Number.isSafeInteger(position)) return;
  const namespace = JSON.stringify(key);
  const positions = coordinates.get(namespace) ?? new Map<number, number[]>();
  const witnesses = positions.get(position) ?? [];
  witnesses.push(index);
  positions.set(position, witnesses);
  coordinates.set(namespace, positions);
}

// Connected components use only consecutive positions and verified witness identity.
// Dates and labels by themselves carry no continuity.
export function groupQaWitnessRuns(passages: readonly QaDeliveredCandidate[]): QaWitnessRun[] {
  const coordinates = new Map<string, Map<number, number[]>>();
  const witnesses = new Map<string, number>();
  const parents = passages.map((_, index) => index);
  const representative = (index: number) => {
    while (parents[index] !== index) index = parents[index]!;
    return index;
  };
  const join = (left: number, right: number) => {
    const a = representative(left);
    const b = representative(right);
    parents[Math.max(a, b)] = Math.min(a, b);
  };
  const nodes = passages.map(() => ({ members: [] as number[], neighbors: new Set<number>(), before: new Set<number>() }));
  const connect = (left: number, right: number) => {
    if (left === right) return;
    nodes[left]!.neighbors.add(right);
    nodes[right]!.neighbors.add(left);
    nodes[right]!.before.add(left);
  };
  for (const [index, passage] of passages.entries()) {
    const { sessionId, turnIndex } = passage;
    if (sessionId != null && turnIndex !== undefined) addPosition(coordinates, ["session", sessionId], turnIndex, index);
    for (const { anchorDeliveryId, anchorLabel, turnOffset } of qaAnchorPositions(passage)) {
      addPosition(coordinates, ["anchor", anchorDeliveryId, anchorLabel], turnOffset, index);
    }
    for (const key of qaVerifiedWitnessKeys(passage)) {
      const earlier = witnesses.get(key);
      if (earlier === undefined) witnesses.set(key, index);
      else join(earlier, index);
    }
  }
  for (const positions of coordinates.values()) {
    for (const atTurn of positions.values()) for (const index of atTurn) join(atTurn[0]!, index);
  }
  for (const index of passages.keys()) nodes[representative(index)]!.members.push(index);
  for (const positions of coordinates.values()) {
    for (const [position, [index]] of positions) {
      const next = positions.get(position + 1)?.[0];
      if (next !== undefined) connect(representative(index!), representative(next));
    }
  }

  const visited = new Set<number>();
  const runs: QaWitnessRun[] = [];
  for (const index of passages.keys()) {
    if (visited.has(index) || nodes[index]!.members.length === 0) continue;
    const component = new Set([index]);
    for (const member of component) for (const neighbor of nodes[member]!.neighbors) component.add(neighbor);
    const priority = [...component].sort((a, b) => a - b);
    const ordered = new Set<number>();
    for (const member of priority) visited.add(member);
    while (ordered.size < priority.length) {
      const ready = priority.find((member) => !ordered.has(member) && [...nodes[member]!.before].every((prev) => ordered.has(prev)));
      if (ready === undefined) break;
      ordered.add(ready);
    }
    if (ordered.size !== priority.length) {
      const members = priority.flatMap((member) => nodes[member]!.members).sort((a, b) => a - b);
      for (const member of members) runs.push({ passages: [passages[member]!], focalIndex: 0 });
      continue;
    }
    const members = [...ordered].flatMap((member) => nodes[member]!.members);
    const anchors = members.filter((member) => qaAnchorPositions(passages[member]!).some(({ turnOffset }) => turnOffset === 0));
    const focal = anchors.length > 0 ? Math.min(...anchors) : index;
    runs.push({ passages: members.map((member) => passages[member]!), focalIndex: members.indexOf(focal) });
  }
  return runs;
}

export function collectImmediateDialogueNeighbors(
  selected: readonly QaDeliveredCandidate[], pool: readonly QaDeliveredCandidate[]
): QaDeliveredCandidate[] {
  const neighborsByTurn = new Map<QaDeliveredCandidate, readonly (QaDeliveredCandidate | undefined)[]>();
  for (const { passages } of groupQaWitnessRuns(pool)) {
    passages.forEach((passage, index) => neighborsByTurn.set(passage, [passages[index - 1], passages[index + 1]]));
  }
  const neighbors: QaDeliveredCandidate[] = [];
  for (const witness of selected) {
    const turn = neighborsByTurn.has(witness) ? witness : [...neighborsByTurn.keys()].find((candidate) =>
      deduplicateQaPassages([candidate, witness]).length === 1);
    if (turn === undefined) continue;
    for (const neighbor of neighborsByTurn.get(turn)!) {
      if (neighbor !== undefined && !selected.some((passage) =>
        passage === neighbor || deduplicateQaPassages([passage, neighbor]).length === 1)) neighbors.push(neighbor);
    }
  }
  return deduplicateQaPassages(neighbors);
}

export function extractRunFocals(passages: readonly QaDeliveredCandidate[]): QaDeliveredCandidate[] {
  return groupQaWitnessRuns(passages).map(({ passages: turns, focalIndex }) => turns[focalIndex]!);
}
