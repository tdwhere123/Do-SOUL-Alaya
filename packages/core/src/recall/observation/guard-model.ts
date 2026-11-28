import type {
  GroundedDifferenceEdge, GroundedEqualityEdge, GroundedObservation, PremiseGuardExpr, QualificationTruth
} from "@do-soul/alaya-protocol";

const EXACT_GUARD_VARIABLE_LIMIT = 6;

export type ThreeValuedTruth = "true" | "false" | "unknown";
type ConstraintSatisfiability = "proven_satisfiable" | "proven_unsatisfiable" | "unknown";

export type GuardWorldModel =
  | Readonly<{
      mode: "exact_under_guard_model";
      variables: readonly string[];
      worlds: readonly ReadonlyMap<string, boolean>[];
      constraints?: readonly PremiseGuardExpr[];
    }>
  | Readonly<{
      mode: "sound_interval_only";
      variables: readonly string[];
      forcedLiterals: ReadonlyMap<string, boolean>;
      constraintSatisfiability: ConstraintSatisfiability;
      constraints?: readonly PremiseGuardExpr[];
    }>;

function collectGuardVariables(exprs: readonly PremiseGuardExpr[]): readonly string[] {
  const vars = new Set<string>();
  const visit = (expr: PremiseGuardExpr): void => {
    switch (expr.op) {
      case "const":
        return;
      case "var":
        vars.add(expr.var_id);
        return;
      case "not":
        visit(expr.arg);
        return;
      case "and":
      case "or":
        for (const child of expr.args) visit(child);
    }
  };
  for (const expr of exprs) visit(expr);
  return [...vars].sort();
}

export function collectEvidenceGuards(
  observations: readonly GroundedObservation[],
  edges: readonly (GroundedEqualityEdge | GroundedDifferenceEdge)[]
): PremiseGuardExpr[] {
  const guards: PremiseGuardExpr[] = [];
  for (const obs of observations) {
    if (typeof obs.subject_match !== "string") guards.push(obs.subject_match.guard);
    if (typeof obs.category_match !== "string") guards.push(obs.category_match.guard);
    if (obs.realization_guard !== undefined) guards.push(obs.realization_guard);
  }
  for (const edge of edges) if (edge.guard !== undefined) guards.push(edge.guard);
  return guards;
}

/** Gives each visible hypothesis a private switch outside the caller's guard namespace. */
export function addRelationRetractionGuards(
  equality: readonly GroundedEqualityEdge[],
  difference: readonly GroundedDifferenceEdge[],
  callerGuards: () => readonly PremiseGuardExpr[]
): Readonly<{ eqEdges: readonly GroundedEqualityEdge[]; diffEdges: readonly GroundedDifferenceEdge[] }> {
  let used: Set<string> | undefined;
  const makeRetractable = <T extends GroundedEqualityEdge | GroundedDifferenceEdge>(edge: T, kind: "eq" | "diff"): T => {
    if (edge.epistemic_status === "structural_exact") return edge;
    used ??= new Set(collectGuardVariables(callerGuards()));
    let id = `__hyp_edge:${kind}:${edge.edge_id}`;
    while (used.has(id)) id += ":";
    used.add(id);
    const toggle: PremiseGuardExpr = { op: "var", var_id: id };
    const guard: PremiseGuardExpr = edge.guard === undefined ? toggle : { op: "and", args: [edge.guard, toggle] };
    return { ...edge, guard };
  };
  return {
    eqEdges: equality.map((edge) => makeRetractable(edge, "eq")),
    diffEdges: difference.map((edge) => makeRetractable(edge, "diff"))
  };
}

/** Evaluates a PremiseGuardExpr under a total Boolean assignment. */
export function evalGuard(expr: PremiseGuardExpr, assignment: ReadonlyMap<string, boolean>): boolean {
  switch (expr.op) {
    case "const":
      return expr.value;
    case "var":
      return assignment.get(expr.var_id) ?? false;
    case "not":
      return !evalGuard(expr.arg, assignment);
    case "and":
      return expr.args.every((arg) => evalGuard(arg, assignment));
    case "or":
      return expr.args.some((arg) => evalGuard(arg, assignment));
  }
}

/** Evaluates a PremiseGuardExpr in 3-valued Kleene logic under partial forced literals. */
export function evalGuard3(expr: PremiseGuardExpr, forcedLiterals: ReadonlyMap<string, boolean>): ThreeValuedTruth {
  switch (expr.op) {
    case "const":
      return expr.value ? "true" : "false";
    case "var": {
      const bound = forcedLiterals.get(expr.var_id);
      return bound === undefined ? "unknown" : bound ? "true" : "false";
    }
    case "not": {
      const inner = evalGuard3(expr.arg, forcedLiterals);
      return inner === "unknown" ? "unknown" : inner === "true" ? "false" : "true";
    }
    case "and": {
      let hasUnknown = false;
      for (const arg of expr.args) {
        const val = evalGuard3(arg, forcedLiterals);
        if (val === "false") return "false";
        if (val === "unknown") hasUnknown = true;
      }
      return hasUnknown ? "unknown" : "true";
    }
    case "or": {
      let hasUnknown = false;
      for (const arg of expr.args) {
        const val = evalGuard3(arg, forcedLiterals);
        if (val === "true") return "true";
        if (val === "unknown") hasUnknown = true;
      }
      return hasUnknown ? "unknown" : "false";
    }
  }
}

/** Builds either an exact <=64-world guard model or a conservative 3-valued interval model (>6 vars). */
export function prepareGuardWorldModel(
  constraints: readonly PremiseGuardExpr[],
  allGuardExprs: readonly PremiseGuardExpr[]
): GuardWorldModel {
  const variables = collectGuardVariables([...constraints, ...allGuardExprs]);
  if (variables.length <= EXACT_GUARD_VARIABLE_LIMIT) {
    const worldCount = 1 << variables.length;
    const worlds: ReadonlyMap<string, boolean>[] = [];
    for (let mask = 0; mask < worldCount; mask += 1) {
      const assignment = new Map<string, boolean>();
      for (let i = 0; i < variables.length; i += 1) {
        assignment.set(variables[i]!, ((mask >> i) & 1) === 1);
      }
      if (constraints.every((c) => evalGuard(c, assignment))) {
        worlds.push(assignment);
      }
    }
    return { mode: "exact_under_guard_model", variables, worlds, constraints };
  }

  const forced = extractForcedLiterals(constraints);
  if (forced === null) {
    return {
      mode: "sound_interval_only",
      variables,
      forcedLiterals: new Map(),
      constraintSatisfiability: "proven_unsatisfiable",
      constraints
    };
  }
  const constraintValues = constraints.map((c) => evalGuard3(c, forced));
  const constraintSatisfiability: ConstraintSatisfiability = constraintValues.includes("false")
    ? "proven_unsatisfiable"
    : constraintValues.every((v) => v === "true")
      ? "proven_satisfiable"
      : "unknown";
  return {
    mode: "sound_interval_only",
    variables,
    forcedLiterals: forced,
    constraintSatisfiability,
    constraints
  };
}

/** Checks whether a joint tuple of guard expressions is simultaneously satisfiable under the guard model. */
export function areGuardsJointlySatisfiable(
  guards: readonly PremiseGuardExpr[],
  model?: GuardWorldModel
): boolean {
  if (model?.mode === "exact_under_guard_model") {
    const modelVars = new Set(model.variables);
    const guardVars = collectGuardVariables(guards);
    if (guardVars.every((v) => modelVars.has(v))) {
      return model.worlds.some((world) => guards.every((g) => evalGuard(g, world)));
    }
  }
  if (model?.mode === "sound_interval_only" && model.constraintSatisfiability === "proven_unsatisfiable") {
    return false;
  }
  const allFormulas = [...(model?.constraints ?? []), ...guards];
  if (allFormulas.length === 0) return true;
  const baseAssignment = new Map<string, boolean>(
    model?.mode === "sound_interval_only" ? model.forcedLiterals : []
  );
  if (!propagateFormulaUnits(allFormulas, baseAssignment)) return false;

  const activeFormulas: PremiseGuardExpr[] = [];
  const formulaVars: string[][] = [];
  for (const expr of allFormulas) {
    const tri = evalGuard3(expr, baseAssignment);
    if (tri === "false") return false;
    if (tri === "true") continue;
    const freeVars = collectGuardVariables([expr]).filter((v) => !baseAssignment.has(v));
    if (freeVars.length === 0) {
      if (!evalGuard(expr, baseAssignment)) return false;
      continue;
    }
    activeFormulas.push(expr);
    formulaVars.push(freeVars);
  }
  if (activeFormulas.length === 0) return true;

  // Partition coupled formulas into independent connected variable components so disjoint guards never multiply exponentially.
  const varToFormulas = new Map<string, number[]>();
  formulaVars.forEach((vars, idx) => {
    for (const v of vars) {
      const list = varToFormulas.get(v) ?? [];
      list.push(idx);
      varToFormulas.set(v, list);
    }
  });
  const visitedFormula = new Set<number>();
  const visitedVar = new Set<string>();
  for (let i = 0; i < activeFormulas.length; i += 1) {
    if (visitedFormula.has(i)) continue;
    const compFormulaIndices: number[] = [];
    const compVars: string[] = [];
    const queue = [i];
    visitedFormula.add(i);
    while (queue.length > 0) {
      const fIdx = queue.pop()!;
      compFormulaIndices.push(fIdx);
      for (const v of formulaVars[fIdx]!) {
        if (visitedVar.has(v)) continue;
        visitedVar.add(v);
        compVars.push(v);
        for (const neighborIdx of varToFormulas.get(v) ?? []) {
          if (!visitedFormula.has(neighborIdx)) {
            visitedFormula.add(neighborIdx);
            queue.push(neighborIdx);
          }
        }
      }
    }
    compVars.sort((a, b) => (varToFormulas.get(b)!.length - varToFormulas.get(a)!.length) || a.localeCompare(b));
    const compFormulas = compFormulaIndices.map((idx) => activeFormulas[idx]!);
    if (!solveGuardComponent(compFormulas, compVars, baseAssignment)) return false;
  }
  return true;
}

function propagateFormulaUnits(formulas: readonly PremiseGuardExpr[], state: Map<string, boolean>): boolean {
  let changed = true;
  while (changed) {
    changed = false;
    for (const expr of formulas) {
      const val = evalGuard3(expr, state);
      if (val === "false") return false;
      if (val === "true") continue;
      if (expr.op === "var" && !state.has(expr.var_id)) {
        state.set(expr.var_id, true);
        changed = true;
      } else if (expr.op === "not" && expr.arg.op === "var" && !state.has(expr.arg.var_id)) {
        state.set(expr.arg.var_id, false);
        changed = true;
      } else if (expr.op === "and") {
        for (const child of expr.args) {
          if (child.op === "var" && !state.has(child.var_id)) {
            state.set(child.var_id, true);
            changed = true;
          } else if (child.op === "not" && child.arg.op === "var" && !state.has(child.arg.var_id)) {
            state.set(child.arg.var_id, false);
            changed = true;
          }
        }
      } else if (expr.op === "or") {
        const unknownArgs = expr.args.filter((child) => evalGuard3(child, state) === "unknown");
        if (unknownArgs.length === 1) {
          const unit = unknownArgs[0]!;
          if (unit.op === "var" && !state.has(unit.var_id)) {
            state.set(unit.var_id, true);
            changed = true;
          } else if (unit.op === "not" && unit.arg.op === "var" && !state.has(unit.arg.var_id)) {
            state.set(unit.arg.var_id, false);
            changed = true;
          }
        }
      }
    }
  }
  return true;
}

function collectPolarities(expr: PremiseGuardExpr, polarity: boolean, state: ReadonlyMap<string, boolean>, pos: Set<string>, neg: Set<string>): void {
  switch (expr.op) {
    case "const":
      return;
    case "var":
      if (state.has(expr.var_id)) return;
      if (polarity) pos.add(expr.var_id);
      else neg.add(expr.var_id);
      return;
    case "not":
      collectPolarities(expr.arg, !polarity, state, pos, neg);
      return;
    case "and":
    case "or":
      for (const child of expr.args) collectPolarities(child, polarity, state, pos, neg);
  }
}

function solveGuardComponent(
  formulas: readonly PremiseGuardExpr[],
  orderedVars: readonly string[],
  baseState: ReadonlyMap<string, boolean>
): boolean {
  let remainingNodes = 65_536;
  const search = (current: Map<string, boolean>): boolean => {
    if (remainingNodes <= 0) {
      // Conservative soundness for unproven guarded candidate retention: never falsify satisfiability when search cap hits.
      return true;
    }
    remainingNodes -= 1;
    if (!propagateFormulaUnits(formulas, current)) return false;
    const unresolved = formulas.filter((expr) => evalGuard3(expr, current) !== "true");
    if (unresolved.length === 0) return true;

    const pos = new Set<string>(), neg = new Set<string>();
    for (const expr of unresolved) collectPolarities(expr, true, current, pos, neg);
    let assignedPure = false;
    for (const v of orderedVars) {
      if (current.has(v)) continue;
      const hasPos = pos.has(v), hasNeg = neg.has(v);
      if (hasPos && !hasNeg) { current.set(v, true); assignedPure = true; }
      else if (hasNeg && !hasPos) { current.set(v, false); assignedPure = true; }
    }
    if (assignedPure) return search(current);

    const nextVar = orderedVars.find((v) => !current.has(v) && (pos.has(v) || neg.has(v)))
      ?? orderedVars.find((v) => !current.has(v));
    if (nextVar === undefined) {
      return unresolved.every((expr) => evalGuard(expr, current));
    }
    const branchTrue = new Map(current);
    branchTrue.set(nextVar, true);
    if (search(branchTrue)) return true;
    const branchFalse = new Map(current);
    branchFalse.set(nextVar, false);
    return search(branchFalse);
  };
  return search(new Map(baseState));
}

/** Evaluates a QualificationTruth in one concrete Boolean world. */
export function resolveTruthInWorld(truth: QualificationTruth, assignment: ReadonlyMap<string, boolean>): ThreeValuedTruth {
  if (typeof truth === "string") return truth;
  return evalGuard(truth.guard, assignment) ? "true" : "false";
}

/** Evaluates a QualificationTruth conservatively under partial forced literals. */
export function resolveTruthConservative(truth: QualificationTruth, forcedLiterals: ReadonlyMap<string, boolean>): ThreeValuedTruth {
  if (typeof truth === "string") return truth;
  return evalGuard3(truth.guard, forcedLiterals);
}

function extractForcedLiterals(constraints: readonly PremiseGuardExpr[]): Map<string, boolean> | null {
  const forced = new Map<string, boolean>();
  let contradiction = false;
  const assignUnit = (expr: PremiseGuardExpr): void => {
    if (contradiction) return;
    if (expr.op === "const") {
      if (!expr.value) contradiction = true;
      return;
    }
    if (expr.op === "var") {
      const prev = forced.get(expr.var_id);
      if (prev === false) contradiction = true;
      else forced.set(expr.var_id, true);
      return;
    }
    if (expr.op === "not" && expr.arg.op === "var") {
      const prev = forced.get(expr.arg.var_id);
      if (prev === true) contradiction = true;
      else forced.set(expr.arg.var_id, false);
      return;
    }
    if (expr.op === "and") {
      for (const child of expr.args) assignUnit(child);
    }
  };
  for (const constraint of constraints) assignUnit(constraint);
  return contradiction ? null : forced;
}
