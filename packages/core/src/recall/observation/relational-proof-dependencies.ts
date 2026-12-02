import {
  canonicalJson, type GroundedDifferenceEdge, type GroundedEqualityEdge, type GroundedObservation,
  type GuardConstraint, type ObservationIdentitySort, type RelationalJoinSummary,
  type SourceSemanticResourceLedger
} from "@do-soul/alaya-protocol";
import { collectEvidenceGuards, collectGuardVariables } from "./guard-model.js";
import {
  buildPairUnionFind, canCanonicalizeObservationKey, sortedIdentityKey, type BindingCanonicalizer
} from "./observation-identity-quotient.js";
import { readJoinDomainValue } from "./premise-bindings.js";

type Edge = GroundedEqualityEdge | GroundedDifferenceEdge;
type Alternative = NonNullable<RelationalJoinSummary["conditional_endpoint_alternatives"]>[number];
export type RelationalProofDependencies = (
  witnesses: readonly string[], meter: SourceSemanticResourceLedger
) => NonNullable<Alternative["proof_dependencies"]>;

type ProofInputs = Readonly<{
  observations: readonly GroundedObservation[];
  equality: readonly GroundedEqualityEdge[];
  differences: readonly GroundedDifferenceEdge[];
  aliasGroups: readonly (readonly GroundedObservation[])[];
  canonicalize: BindingCanonicalizer;
  identitySort: ObservationIdentitySort | undefined;
  constraints: readonly GuardConstraint[];
  receiptConstraints: readonly GuardConstraint[];
}>;

/** Take a closed slice of the tuple's equality, alias and guard dependencies.
 * Feasibility was already checked with one joint world. Disconnected constraints
 * restrict other coordinates of that world, while guards in this slice may
 * have made a referenced row or equality unconditional in the projection.
 */
export function attributeRelationalProof(input: ProofInputs): RelationalProofDependencies {
  let index: ReturnType<typeof buildDependencyIndex> | undefined;
  return (witnesses, meter) => {
    index ??= buildDependencyIndex(input, meter);
    const { componentOf, components, aliasTargets, aliasSources, guardIndices } = index;
    const pending = new Set(witnesses.map(componentOf));
    const witnessIds = new Set(witnesses), observationIds = new Set<string>(), edgeIds = new Set<string>();
    const variables = new Set<string>();
    for (const component of pending) {
      const { observations, edges, guardVars } = components.get(component)!;
      meter.charge(1 + observations.length + edges.length + guardVars.length, 32, "relational proof component");
      for (const obs of observations) {
        if (!witnessIds.has(obs.observation_id)) observationIds.add(obs.observation_id);
        for (const alias of aliasTargets.get(obs.observation_id) ?? []) {
          for (const source of aliasSources.get(alias) ?? []) {
            meter.charge(1, 8, "relational proof alias dependency");
            pending.add(source);
          }
        }
      }
      for (const edge of edges) edgeIds.add(edge.edge_id);
      for (const variable of guardVars) variables.add(variable);
    }
    return {
      observation_ids: [...observationIds].sort(), edge_ids: [...edgeIds].sort(),
      guard_condition_indices: guardIndices(variables, meter)
    };
  };
}

function buildDependencyIndex(input: ProofInputs, meter: SourceSemanticResourceLedger) {
  const { observations, equality, differences, identitySort } = input;
  meter.charge(observations.length + equality.length + differences.length, 64 * (observations.length + equality.length + differences.length),
    "relational proof graph");
  const ids = observations.map(({ observation_id }) => observation_id);
  const uf = buildPairUnionFind(ids, equality.map((edge) => [edge.left_observation_id, edge.right_observation_id]), meter);
  const firstOfIdentity = new Map<string, string>();
  for (const obs of observations) {
    const key = identitySort === undefined ? undefined : sortedIdentityKey(identitySort, obs);
    if (key === undefined) continue;
    const first = firstOfIdentity.get(key);
    if (first === undefined) firstOfIdentity.set(key, obs.observation_id);
    else uf.union(first, obs.observation_id);
  }
  const grouped = new Map<string, { observations: GroundedObservation[]; edges: Edge[] }>();
  for (const obs of observations) {
    const component = uf.find(obs.observation_id);
    const group = grouped.get(component) ?? { observations: [], edges: [] };
    group.observations.push(obs);
    grouped.set(component, group);
  }
  // A difference constrains join feasibility when its endpoints can contract.
  // Differences across separate components only enter whole-evidence bounds.
  for (const edge of [...equality, ...differences]) {
    const component = uf.find(edge.left_observation_id);
    if (component === uf.find(edge.right_observation_id)) grouped.get(component)!.edges.push(edge);
  }
  const components = new Map([...grouped].map(([id, group]) => [id, {
    ...group, guardVars: collectGuardVariables(collectEvidenceGuards(group.observations, group.edges), meter)
  }]));
  return {
    componentOf: uf.find, components, ...indexAliasDependencies(input, uf.find, meter),
    guardIndices: indexGuardDependencies(input.constraints, input.receiptConstraints, meter)
  };
}

function indexAliasDependencies(input: ProofInputs, componentOf: (id: string) => string, meter: SourceSemanticResourceLedger) {
  const aliasTargets = new Map<string, string[]>(), aliasSources = new Map<string, Set<string>>();
  for (const group of input.aliasGroups) {
    const values = new Map<string, string>();
    for (const obs of group) {
      for (const key of Object.keys(obs.bindings ?? {})) {
        meter.charge(1, 16, "relational proof alias index");
        const value = readJoinDomainValue(obs.bindings, key);
        if (value === undefined || !canCanonicalizeObservationKey(obs, key, input.identitySort)) continue;
        const canonical = input.canonicalize(key, value, obs);
        if (canonical === undefined) continue;
        const alias = canonicalJson([key, canonical]);
        if (canonical !== value) {
          const targets = aliasTargets.get(obs.observation_id) ?? [];
          targets.push(alias);
          aliasTargets.set(obs.observation_id, targets);
        }
        // A group establishes an alias union only if it contains distinct values.
        const previous = values.get(alias);
        if (previous !== undefined && previous !== value) {
          const sources = aliasSources.get(alias) ?? new Set<string>();
          sources.add(componentOf(obs.observation_id));
          aliasSources.set(alias, sources);
        }
        values.set(alias, value);
      }
    }
  }
  return { aliasTargets, aliasSources };
}

function indexGuardDependencies(
  constraints: readonly GuardConstraint[], receiptConstraints: readonly GuardConstraint[], meter: SourceSemanticResourceLedger
) {
  meter.charge(receiptConstraints.length, 24 * receiptConstraints.length, "relational proof guard references");
  const receiptIndex = new Map(receiptConstraints.map((constraint, index) => [constraint, index]));
  const byVariable = new Map<string, { variables: readonly string[]; sourceIndex?: number }[]>();
  for (const constraint of constraints) {
    const variables = collectGuardVariables([constraint.expr], meter);
    const sourceIndex = constraint.provenance.kind === "source_witness" ? receiptIndex.get(constraint)! : undefined;
    const entry = { variables, ...(sourceIndex === undefined ? {} : { sourceIndex }) };
    for (const variable of variables) {
      meter.charge(1, 16, "relational proof guard index");
      const list = byVariable.get(variable) ?? [];
      list.push(entry);
      byVariable.set(variable, list);
    }
  }
  return (variables: Set<string>, proofMeter: SourceSemanticResourceLedger): number[] => {
    const indices = new Set<number>(), visited = new Set<object>();
    for (const variable of variables) {
      for (const entry of byVariable.get(variable) ?? []) {
        proofMeter.charge(1, 0, "relational proof guard traversal");
        if (visited.has(entry)) continue;
        visited.add(entry);
        if (entry.sourceIndex !== undefined) indices.add(entry.sourceIndex);
        for (const next of entry.variables) variables.add(next);
      }
    }
    return [...indices].sort((a, b) => a - b);
  };
}
