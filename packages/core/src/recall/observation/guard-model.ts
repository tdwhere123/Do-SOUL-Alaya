import type { PremiseGuardExpr, QualificationTruth } from "@do-soul/alaya-protocol";

const EXACT_GUARD_VARIABLE_LIMIT = 6;

export type ThreeValuedTruth = "true" | "false" | "unknown";

export type GuardWorldModel =
  | Readonly<{
      mode: "exact_under_guard_model";
      variables: readonly string[];
      worlds: readonly ReadonlyMap<string, boolean>[];
    }>
  | Readonly<{
      mode: "sound_interval_only";
      variables: readonly string[];
      forcedLiterals: ReadonlyMap<string, boolean>;
      constraintsSatisfiable: boolean;
      allConstraintsForcedTrue: boolean;
    }>;

/** Collects all distinct Boolean var_id names referenced across a set of PremiseGuardExpr trees. */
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
      if (inner === "unknown") return "unknown";
      return inner === "true" ? "false" : "true";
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
    return { mode: "exact_under_guard_model", variables, worlds };
  }

  const forced = extractForcedLiterals(constraints);
  if (forced === null) {
    return {
      mode: "sound_interval_only",
      variables,
      forcedLiterals: new Map(),
      constraintsSatisfiable: false,
      allConstraintsForcedTrue: false
    };
  }
  const constraintValues = constraints.map((c) => evalGuard3(c, forced));
  const constraintsSatisfiable = !constraintValues.includes("false");
  const allConstraintsForcedTrue = constraintValues.every((v) => v === "true");
  return {
    mode: "sound_interval_only",
    variables,
    forcedLiterals: forced,
    constraintsSatisfiable,
    allConstraintsForcedTrue
  };
}

/** Evaluates a QualificationTruth in one concrete Boolean world. */
export function resolveTruthInWorld(
  truth: QualificationTruth,
  assignment: ReadonlyMap<string, boolean>
): ThreeValuedTruth {
  if (typeof truth === "string") return truth;
  return evalGuard(truth.guard, assignment) ? "true" : "false";
}

/** Evaluates a QualificationTruth conservatively under partial forced literals. */
export function resolveTruthConservative(
  truth: QualificationTruth,
  forcedLiterals: ReadonlyMap<string, boolean>
): ThreeValuedTruth {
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
