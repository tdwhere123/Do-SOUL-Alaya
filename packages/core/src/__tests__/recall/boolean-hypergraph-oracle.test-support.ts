export type BooleanHyperedge =
  | Readonly<{ kind: "unary"; from: string; to: string; strength: number }>
  | Readonly<{ kind: "and" | "or"; from: readonly string[]; to: string; strength: number }>
  | Readonly<{ kind: "identity"; from: string; to: string }>;

type BooleanHypergraphInput = Readonly<{
  nodeIds: readonly string[];
  seeds: ReadonlyMap<string, number>;
  edges: readonly BooleanHyperedge[];
  bottom: 0;
  top: number;
}>;

/** Solves Boolean reachability separately at each possible grade. */
export function evaluateBooleanHypergraph(input: BooleanHypergraphInput): ReadonlyMap<string, number> {
  const { bottom, top } = input;
  if (bottom !== 0 || !Number.isInteger(top) || top < 0) throw new RangeError("invalid oracle bounds");
  const nodes = new Set(input.nodeIds);
  const seeds = [...input.seeds].filter(([id]) => nodes.has(id))
    .map(([id, grade]) => ({ id, grade: validateGrade(grade, top) }));
  const rules = input.edges.flatMap((edge) => {
    const premises = typeof edge.from === "string" ? [edge.from] : edge.from;
    if (!nodes.has(edge.to) || premises.some((id) => !nodes.has(id))) return [];
    const grade = edge.kind === "identity" ? top : validateGrade(edge.strength, top);
    return [{ premises, to: edge.to, grade, disjunction: edge.kind === "or" }];
  });
  const grades = [...new Set([...seeds, ...rules].map(({ grade }) => grade))].sort((a, b) => b - a);
  const values = new Map<string, number>();
  for (const threshold of grades) {
    const reached = new Set(seeds.filter(({ grade }) => grade >= threshold).map(({ id }) => id));
    let changed: boolean;
    do {
      const priorSize = reached.size;
      for (const rule of rules) {
        if (rule.grade < threshold) continue;
        const hasPremise = (id: string) => reached.has(id);
        if (rule.disjunction ? rule.premises.some(hasPremise) : rule.premises.every(hasPremise)) reached.add(rule.to);
      }
      changed = reached.size > priorSize;
    } while (changed);
    for (const id of reached) if (!values.has(id)) values.set(id, threshold);
  }
  return values;
}

function validateGrade(grade: number, top: number): number {
  if (!Number.isFinite(grade) || grade < 0 || grade > top) throw new RangeError("invalid oracle grade");
  return Math.trunc(grade);
}
