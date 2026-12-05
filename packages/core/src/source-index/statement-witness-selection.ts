import type { SourceSemanticResourceLedger } from "@do-soul/alaya-protocol";
import type { StatementAssociation } from "./statement-association.js";

/** Another instance of a placed condition, delivered as its witness message after the first five. */
type EvidenceWitnessVariant = Readonly<{ root: string; statement: number; root_position: number;
  support_span: Readonly<{ start_byte: number; end_byte: number }> }>;

export type EvidenceCoverageInjection = Readonly<{ statement: number; root_position: number }
  & ({ status: "injected"; slot: number } | { status: "no_free_slot" })>;

/** One selection over the witness matrix, lexicographic over conditions: first the conditions whose top
 * (best-scoring necessary witness; ties to the earlier position) is in the first five, then the conditions
 * with any necessary or possible witness there, then source order. Each condition in order whose top lies
 * outside the first five replaces the slot 5..2 that maximizes that pair (ties: the lowest slot), only if it
 * strictly improves. Slot 1 and membership are fixed; each promoted tail root exchanges with the displaced head root in
 * source order, so unaffected intermediate tail slots stay unshifted.
 * Under a derived relation, each placed top's condition then brings its rank 2-5 witnesses from roots outside the first
 * five, in condition and rank order, delivered as their witness messages immediately after the first five; nothing in the
 * first five moves. Remaining tail slots still use that exchange.
 * A selection over observed witnesses, not proof that the injected root answers the condition. */
export function selectEvidenceWitnesses(order: readonly string[], association: StatementAssociation,
  meter: SourceSemanticResourceLedger) {
  const statements = association.statements, head = Math.min(5, order.length);
  meter.charge(order.length * (statements + 2) + 4 * statements * statements * head,
    order.length * 16 + statements * 128, "evidence witness selection");
  const index = new Map(association.roots.map((root, i) => [root, i]));
  const necessary = (root: string, statement: number) => {
    const row = index.get(root); return row === undefined ? null : association.coverage[row]![statement]!;
  };
  const witnessed = (root: string, statement: number) => necessary(root, statement) !== null
    || association.possible?.[index.get(root) ?? -1]?.[statement] === true;
  const tops = Array.from({ length: statements }, (_, statement) => {
    let top: number | null = null, best = -Infinity;
    order.forEach((root, position) => {
      const value = necessary(root, statement);
      if (value !== null && value > best) { top = position; best = value; }
    });
    return top;
  });
  const topRoots = tops.flatMap(top => top === null ? [] : [order[top]!]);
  const objective = (first: readonly string[]) => [topRoots.filter(root => first.includes(root)).length,
    Array.from({ length: statements }, (_, statement) => first.some(root => witnessed(root, statement))).filter(Boolean).length] as const;
  const better = (a: readonly number[], b: readonly number[]) => a[0]! > b[0]! || a[0] === b[0] && a[1]! > b[1]!;
  const out = order.slice(0, head), injections: EvidenceCoverageInjection[] = [];
  tops.forEach((top, statement) => {
    if (top === null) return;
    const root = order[top]!;
    if (out.includes(root)) return;
    let best: { slot: number; value: readonly number[] } | undefined;
    for (let slot = head - 1; slot >= 1; slot--) {
      const trial = out.slice(); trial[slot] = root;
      const value = objective(trial);
      if (best === undefined || better(value, best.value)) best = { slot, value };
    }
    if (best === undefined || !better(best.value, objective(out))) {
      injections.push({ statement, root_position: top + 1, status: "no_free_slot" }); return;
    }
    out[best.slot] = root;
    injections.push({ statement, root_position: top + 1, status: "injected", slot: best.slot + 1 });
  });
  const chosen = new Set(out), variants: EvidenceWitnessVariant[] = [];
  // Derived relation: each placed top's condition brings its rank 2-5 witnesses from outside the first five.
  if (association.spans !== undefined) {
    meter.charge(statements * order.length * 4, statements * 5 * 64, "evidence witness variants");
    collectStatementVariants(order, tops, association, index, necessary, chosen, variants);
  }
  const origHead = order.slice(0, head);
  const bySource = (a: string, b: string) => order.indexOf(a) - order.indexOf(b);
  const promoted = out.filter(root => !origHead.includes(root)).sort(bySource);
  const evicted = origHead.filter(root => !out.includes(root)).sort(bySource);
  const tail = order.slice(head);
  for (let k = 0; k < promoted.length; k++) tail[tail.indexOf(promoted[k]!)] = evicted[k]!;
  const moved = variants.map(row => row.root);
  const base_order = [...out, ...tail];
  return { order: [...out, ...moved, ...tail.filter(root => !chosen.has(root))], base_order,
    top_positions: tops.map(top => top === null ? null : top + 1), injections, variants };
}

/** Under a derived relation, variants promote at most two rounds from any single host container so repeated rounds
 * of one conversation cannot crowd out independent sessions in tail, while preserving opening + follow-up matches. */
const MAX_VARIANTS_PER_CONTAINER = 2;

function collectStatementVariants(
  order: readonly string[], tops: readonly (number | null)[], association: StatementAssociation,
  index: ReadonlyMap<string, number>, necessary: (root: string, statement: number) => number | null,
  chosen: Set<string>, variants: EvidenceWitnessVariant[]
): void {
  const variantContainers = new Map<number, number>();
  const pushRanked = (statement: number, topPos: number | null, scoreOf: (root: string) => number | null) => {
    if (topPos === null || !chosen.has(order[topPos]!)) return;
    const ranked = order.map((root, position) => ({ root, position, value: scoreOf(root) }))
      .filter((row): row is { root: string; position: number; value: number } => row.value !== null)
      .sort((a, b) => b.value - a.value || a.position - b.position).slice(1, 5);
    for (const { root, position } of ranked) {
      const row = index.get(root)!;
      const span = association.spans![row]![statement];
      const container = association.containers?.[row] ?? null;
      const priorInContainer = container === null ? 0 : (variantContainers.get(container) ?? 0);
      if (chosen.has(root) || span == null || priorInContainer >= MAX_VARIANTS_PER_CONTAINER) continue;
      chosen.add(root);
      if (container !== null) variantContainers.set(container, priorInContainer + 1);
      variants.push({ root, statement, root_position: position + 1, support_span: { start_byte: span[0], end_byte: span[1] } });
    }
  };
  tops.forEach((top, statement) => {
    if (top !== null) {
      pushRanked(statement, top, root => necessary(root, statement));
    } else if (association.derived_coverage !== undefined) {
      const derivedVal = (root: string) => { const r = index.get(root); return r === undefined ? null : association.derived_coverage![r]![statement]!; };
      let dTop: number | null = null, best = -Infinity;
      order.forEach((root, position) => { const v = derivedVal(root); if (v !== null && v > best) { dTop = position; best = v; } });
      pushRanked(statement, dTop, derivedVal);
    }
  });
}
